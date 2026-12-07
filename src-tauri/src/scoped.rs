//! Commande ponctuelle (Ctrl+M) : exécute une commande PowerShell
//! confinée au projet du fichier ouvert dans l'éditeur.

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const PROJECT_MARKERS: &[&str] = &[
    "Cargo.toml",
    "package.json",
    "pyproject.toml",
    "go.mod",
    "pom.xml",
    "build.gradle",
    "composer.json",
    "Gemfile",
    "deno.json",
    "CMakeLists.txt",
];

/// Script PowerShell fixe : la commande, la racine et le marqueur
/// passent par variables d'environnement → aucun problème d'échappement.
const WRAPPER: &str = r#"
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$__utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $__utf8
$OutputEncoding = $__utf8
if ($PSStyle) { $PSStyle.OutputRendering = 'PlainText' }

$global:__MatrixRoot = $env:MATRIX_SCOPE_ROOT.TrimEnd('\')
$__marker = $env:MATRIX_SCOPE_MARKER
$__userCmd = $env:MATRIX_SCOPE_CMD
Remove-Item -Path 'Env:MATRIX_SCOPE_ROOT', 'Env:MATRIX_SCOPE_MARKER', 'Env:MATRIX_SCOPE_CMD' -ErrorAction SilentlyContinue

function global:__Matrix-Inside {
    param([System.Management.Automation.PathInfo]$Info)
    if ($null -eq $Info) { return $false }
    if ($Info.Provider.Name -ne 'FileSystem') { return $false }
    $full = [System.IO.Path]::GetFullPath($Info.ProviderPath).TrimEnd('\')
    $root = $global:__MatrixRoot
    if ($full -ieq $root) { return $true }
    return $full.StartsWith($root + '\', [System.StringComparison]::OrdinalIgnoreCase)
}

function global:__Matrix-Assert {
    param([string]$Target, [switch]$Literal)
    $info = $null
    try {
        if ($Literal) {
            $info = Resolve-Path -LiteralPath $Target -ErrorAction Stop
        } else {
            $info = Resolve-Path -Path $Target -ErrorAction Stop | Select-Object -First 1
        }
    } catch { return }
    if (-not (__Matrix-Inside $info)) {
        throw ('matrix : deplacement hors du projet refuse -> ' + $info.Path)
    }
}

function global:Set-Location {
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0)]
        [string]$Path,
        [Parameter(ParameterSetName = 'LiteralPath', Mandatory = $true)]
        [Alias('PSPath', 'LP')] [string]$LiteralPath,
        [switch]$PassThru
    )
    if ($PSCmdlet.ParameterSetName -eq 'LiteralPath') {
        __Matrix-Assert -Target $LiteralPath -Literal
    } elseif ($Path) {
        __Matrix-Assert -Target $Path
    } else {
        __Matrix-Assert -Target $HOME -Literal
    }
    Microsoft.PowerShell.Management\Set-Location @PSBoundParameters
}

function global:Push-Location {
    [CmdletBinding(DefaultParameterSetName = 'Path')]
    param(
        [Parameter(ParameterSetName = 'Path', Position = 0)]
        [string]$Path,
        [Parameter(ParameterSetName = 'LiteralPath', Mandatory = $true)]
        [Alias('PSPath', 'LP')] [string]$LiteralPath,
        [switch]$PassThru,
        [string]$StackName
    )
    if ($PSCmdlet.ParameterSetName -eq 'LiteralPath') {
        __Matrix-Assert -Target $LiteralPath -Literal
    } elseif ($Path) {
        __Matrix-Assert -Target $Path
    }
    Microsoft.PowerShell.Management\Push-Location @PSBoundParameters
}

# Filet de securite : tout deplacement qui contourne les proxys est annule.
$ExecutionContext.SessionState.InvokeCommand.LocationChangedAction = {
    param($s, $e)
    if (-not (__Matrix-Inside $e.NewPath)) {
        Microsoft.PowerShell.Management\Set-Location -LiteralPath $e.OldPath.ProviderPath
        [Console]::Error.WriteLine('matrix : deplacement hors du projet annule -> ' + $e.NewPath.Path)
    }
}

$global:LASTEXITCODE = 0
$__exit = 0
try {
    $__sb = [ScriptBlock]::Create($__userCmd)
    . $__sb | Out-Default
    if ($LASTEXITCODE) { $__exit = $LASTEXITCODE }
} catch {
    [Console]::Error.WriteLine($_.ToString())
    $__exit = 1
}
[Console]::Out.Flush()
[Console]::Out.WriteLine($__marker + (Get-Location).ProviderPath)
exit $__exit
"#;

#[derive(Default)]
pub struct ScopedState {
    running: Mutex<HashMap<String, u32>>,
}

impl ScopedState {
    /// Fermeture de la fenêtre : aucune commande ne survit à Matrix.
    pub fn close(&self) {
        let pids: Vec<u32> = match self.running.lock() {
            Ok(mut running) => running.drain().map(|(_, pid)| pid).collect(),
            Err(_) => return,
        };
        pids.into_iter().for_each(kill_tree);
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScopedContext {
    root: String,
    start_dir: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct OutputEvent<'a> {
    run_id: &'a str,
    stream: &'a str,
    line: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExitEvent {
    run_id: String,
    code: Option<i32>,
    cwd: String,
    cancelled: bool,
}

// ---------- Logique pure (testée) ----------

fn display(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

fn strip_verbatim(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy().into_owned();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    p
}

fn canonical(p: &Path) -> Result<PathBuf, String> {
    std::fs::canonicalize(p)
        .map(strip_verbatim)
        .map_err(|e| format!("Chemin invalide « {} » : {e}", p.display()))
}

fn has_marker(dir: &Path) -> bool {
    PROJECT_MARKERS.iter().any(|m| dir.join(m).is_file())
}

fn is_inside(path: &Path, root: &Path) -> bool {
    path.starts_with(root) // comparaison par composants : « matrix2 » n'est pas dans « matrix »
}

/// Limite : dossier contenant `.git`, sinon le dossier projet le plus proche, sinon le parent.
fn project_root(file: &Path) -> PathBuf {
    let dirs = || file.ancestors().skip(1);
    if let Some(git) = dirs().find(|d| d.join(".git").exists()) {
        return git.to_path_buf();
    }
    if let Some(proj) = dirs().find(|d| has_marker(d)) {
        return proj.to_path_buf();
    }
    file.parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| file.to_path_buf())
}

/// Départ : dossier projet le plus proche du fichier, sans dépasser la limite.
fn start_dir(file: &Path, root: &Path) -> PathBuf {
    file.ancestors()
        .skip(1)
        .take_while(|d| is_inside(d, root))
        .find(|d| has_marker(d))
        .map(Path::to_path_buf)
        .unwrap_or_else(|| root.to_path_buf())
}

fn resolve_context(file_path: &str) -> Result<(PathBuf, PathBuf), String> {
    // Même garde-fou que les autres commandes disque (local, absolu, sans « .. »).
    let file = strip_verbatim(crate::resolve_local_path(file_path.to_owned())?);
    if !file.is_file() {
        return Err("Aucun fichier valide n'est ouvert dans l'éditeur.".into());
    }
    let root = project_root(&file);
    let start = start_dir(&file, &root);
    Ok((root, start))
}

fn encode_ps(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    STANDARD.encode(bytes)
}

// ---------- Processus ----------

fn spawn_shell(cwd: &Path, envs: &[(&str, String)]) -> io::Result<Child> {
    let encoded = encode_ps(WRAPPER);
    let mut last_err = None;
    for exe in ["pwsh.exe", "powershell.exe"] {
        let mut cmd = Command::new(exe);
        cmd.args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
            &encoded,
        ])
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
        for (k, v) in envs {
            cmd.env(k, v);
        }
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        match cmd.spawn() {
            Ok(child) => return Ok(child),
            Err(e) if e.kind() == ErrorKind::NotFound => last_err = Some(e),
            Err(e) => return Err(e),
        }
    }
    Err(last_err.unwrap_or_else(|| io::Error::new(ErrorKind::NotFound, "PowerShell introuvable")))
}

fn emit_line(app: &AppHandle, run_id: &str, stream: &str, line: String) {
    let _ = app.emit(
        "scoped://output",
        OutputEvent {
            run_id,
            stream,
            line,
        },
    );
}

/// Relaie un flux ligne par ligne ; renvoie le dossier final si le marqueur est trouvé.
fn pump<R: Read>(
    app: &AppHandle,
    run_id: &str,
    stream: &str,
    reader: R,
    marker: Option<&str>,
) -> Option<String> {
    let mut reader = BufReader::new(reader);
    let mut buf = Vec::new();
    let mut cwd = None;
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let line = String::from_utf8_lossy(&buf)
                    .trim_end_matches(['\r', '\n'])
                    .to_string();
                if let Some(m) = marker
                    && let Some(pos) = line.find(m)
                {
                    if pos > 0 {
                        emit_line(app, run_id, stream, line[..pos].to_string());
                    }
                    cwd = Some(line[pos + m.len()..].to_string());
                    continue;
                }
                emit_line(app, run_id, stream, line);
            }
        }
    }
    cwd
}

fn kill_tree(pid: u32) {
    let mut cmd = Command::new("taskkill");
    cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.status();
}

// ---------- Commandes Tauri ----------

#[tauri::command]
pub fn scoped_context(file_path: String) -> Result<ScopedContext, String> {
    let (root, start) = resolve_context(&file_path)?;
    Ok(ScopedContext {
        root: display(&root),
        start_dir: display(&start),
    })
}

#[tauri::command]
pub async fn scoped_run(
    app: AppHandle,
    state: State<'_, ScopedState>,
    run_id: String,
    file_path: String,
    cwd: Option<String>,
    command: String,
) -> Result<(), String> {
    if command.trim().is_empty() {
        return Err("La commande est vide.".into());
    }
    let (root, start) = resolve_context(&file_path)?;

    // Le cwd envoyé par l'interface n'est accepté que s'il est dans la limite.
    let cwd = cwd
        .and_then(|c| crate::resolve_local_path(c).ok())
        .map(strip_verbatim)
        .filter(|p| p.is_dir() && is_inside(p, &root))
        .unwrap_or(start);

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let marker = format!("__MATRIX_CWD_{nonce}__:");

    let mut child = spawn_shell(
        &cwd,
        &[
            ("MATRIX_SCOPE_ROOT", display(&root)),
            ("MATRIX_SCOPE_CMD", command),
            ("MATRIX_SCOPE_MARKER", marker.clone()),
        ],
    )
    .map_err(|e| format!("Impossible de lancer PowerShell : {e}"))?;

    state
        .running
        .lock()
        .map_err(|_| "État des commandes indisponible.")?
        .insert(run_id.clone(), child.id());

    let stdout = child
        .stdout
        .take()
        .ok_or("Sortie de PowerShell indisponible.")?;
    let stderr = child
        .stderr
        .take()
        .ok_or("Sortie d'erreur de PowerShell indisponible.")?;

    let (app_err, id_err) = (app.clone(), run_id.clone());
    let err_thread = std::thread::spawn(move || {
        pump(&app_err, &id_err, "stderr", stderr, None);
    });

    std::thread::spawn(move || {
        let reported = pump(&app, &run_id, "stdout", stdout, Some(&marker));
        let _ = err_thread.join();
        let code = child.wait().ok().and_then(|s| s.code());

        // Absent de la table = retiré par scoped_cancel.
        let cancelled = app
            .state::<ScopedState>()
            .running
            .lock()
            .map(|mut m| m.remove(&run_id).is_none())
            .unwrap_or(false);

        let next = match reported.as_deref() {
            None => cwd.clone(),
            Some(raw) => match canonical(Path::new(raw)) {
                Ok(p) if p.is_dir() && is_inside(&p, &root) => p,
                _ => {
                    emit_line(
                        &app,
                        &run_id,
                        "stderr",
                        format!(
                            "matrix : « {raw} » est hors du projet, retour à {}",
                            cwd.display()
                        ),
                    );
                    cwd.clone()
                }
            },
        };

        let _ = app.emit(
            "scoped://exit",
            ExitEvent {
                run_id,
                code,
                cwd: display(&next),
                cancelled,
            },
        );
    });

    Ok(())
}

#[tauri::command]
pub async fn scoped_cancel(state: State<'_, ScopedState>, run_id: String) -> Result<(), String> {
    let pid = state
        .running
        .lock()
        .map_err(|_| "État des commandes indisponible.")?
        .remove(&run_id);
    if let Some(pid) = pid {
        tauri::async_runtime::spawn_blocking(move || kill_tree(pid))
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ---------- Tests ----------

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::{TempDir, tempdir};

    fn base() -> TempDir {
        tempdir().unwrap()
    }

    fn touch(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "").unwrap();
    }

    fn matrix() -> (TempDir, PathBuf) {
        let f = base();
        let m = f.path().join("matrix");
        fs::create_dir_all(m.join(".git")).unwrap();
        touch(&m.join("package.json"));
        touch(&m.join("src-tauri").join("Cargo.toml"));
        touch(&m.join("src-tauri").join("src").join("git.rs"));
        touch(&m.join("src").join("components").join("Test.tsx"));
        fs::create_dir_all(f.path().join("matrix2")).unwrap();
        let m = canonical(&m).unwrap();
        (f, m)
    }

    #[test]
    fn rust_file_starts_in_src_tauri() {
        let (_f, m) = matrix();
        let file = m.join("src-tauri").join("src").join("git.rs");
        let (root, start) = resolve_context(&display(&file)).unwrap();
        assert_eq!(root, m);
        assert_eq!(start, m.join("src-tauri"));
    }

    #[test]
    fn tsx_file_starts_in_project_root() {
        let (_f, m) = matrix();
        let file = m.join("src").join("components").join("Test.tsx");
        let (root, start) = resolve_context(&display(&file)).unwrap();
        assert_eq!(root, m);
        assert_eq!(start, m);
    }

    #[test]
    fn sibling_with_same_prefix_is_outside() {
        let (_f, m) = matrix();
        assert!(is_inside(&m.join("src"), &m));
        assert!(is_inside(&m, &m));
        assert!(!is_inside(&m.with_file_name("matrix2"), &m));
        assert!(!is_inside(m.parent().unwrap(), &m));
    }

    #[test]
    fn without_git_root_is_nearest_project() {
        let f = base();
        let lib = f.path().join("lib");
        touch(&lib.join("Cargo.toml"));
        touch(&lib.join("src").join("a.rs"));
        let lib = canonical(&lib).unwrap();
        let (root, start) = resolve_context(&display(&lib.join("src").join("a.rs"))).unwrap();
        assert_eq!(root, lib);
        assert_eq!(start, lib);
    }

    #[test]
    fn directory_is_not_an_open_file() {
        let (_f, m) = matrix();
        assert!(resolve_context(&display(&m)).is_err());
    }

    #[test]
    fn strips_verbatim_prefixes() {
        assert_eq!(
            strip_verbatim(PathBuf::from(r"\\?\C:\x")),
            PathBuf::from(r"C:\x")
        );
        assert_eq!(
            strip_verbatim(PathBuf::from(r"\\?\UNC\srv\share")),
            PathBuf::from(r"\\srv\share")
        );
    }

    #[test]
    fn encodes_utf16le_base64() {
        assert_eq!(encode_ps("A"), "QQA=");
    }
}
