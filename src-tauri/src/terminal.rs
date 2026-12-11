use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{State, ipc::Channel};

struct Session {
    child: Box<dyn Child + Send + Sync>,
    // Verrou propre à l'entrée : une écriture bloquée (PowerShell occupé) ne retient pas
    // le verrou global, les autres onglets et la fermeture restent possibles.
    input: Arc<Mutex<Box<dyn Write + Send>>>,
    master: Box<dyn MasterPty + Send>,
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
struct Sessions {
    next_id: u32,
    open: HashMap<u32, Session>,
}

/// Un terminal par onglet, identifié par un numéro attribué au démarrage.
#[derive(Default)]
pub struct TerminalState(Mutex<Sessions>);

impl TerminalState {
    pub fn close(&self) {
        if let Ok(mut sessions) = self.0.lock() {
            sessions.open.clear();
        }
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.max(1),
        rows: rows.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

// S'exécute après le profil de l'utilisateur : le prompt existant (oh-my-posh,
// starship…) est appelé en premier, pour qu'il lise encore $? et $LASTEXITCODE,
// puis le titre signale le dossier courant à Matrix.
const MATRIX_INIT: &str = r#"
  $global:MatrixPromptId = 0
  $global:MatrixUserPrompt = $function:prompt
  function global:prompt {
      $text = & $global:MatrixUserPrompt
      $location = Get-Location
      $path = if ($location.Provider.Name -eq 'FileSystem') {
          $location.ProviderPath
      } else {
          ''
      }

      $global:MatrixPromptId += 1
      $Host.UI.RawUI.WindowTitle = 'Matrix:CWD:' + $global:MatrixPromptId + ':' + $path
      $text
  }

  # Ligne validée qui lance Claude Code ou Codex : Matrix change l'icône de l'onglet.
  # Le prompt suivant (fin de l'agent) renvoie Matrix:CWD, qui l'efface.
  if (Test-Path function:PSConsoleHostReadLine) {
      $global:MatrixUserReadLine = $function:PSConsoleHostReadLine
      function global:PSConsoleHostReadLine {
          $line = & $global:MatrixUserReadLine
          if ($line -match '^\s*(claude|codex)(\s|$)') {
              $Host.UI.RawUI.WindowTitle = 'Matrix:Agent:' + $Matches[1].ToLower()
          }
          $line
      }
  }
  "#;

// Invite de commandes : même titre, sans compteur (le prompt de cmd n'en a pas).
const CMD_INIT: &str = r"prompt $E]0;Matrix:CWD:0:$P$E\$P$G";

// Git Bash : exécuté avant chaque prompt ; `pwd -W` donne le chemin Windows (C:/…).
const BASH_INIT: &str = r#"__matrix_id=$((__matrix_id + 1)); __matrix_cwd=$(pwd -W); printf '\e]0;Matrix:CWD:%s:%s\a' "$__matrix_id" "${__matrix_cwd//\//\\}""#;

/// Terminaux proposés. Le webview n'envoie qu'une de ces clés, jamais un programme.
const SHELLS: &[(&str, &str)] = &[
    ("pwsh", "PowerShell 7"),
    ("powershell", "Windows PowerShell"),
    ("cmd", "Invite de commandes"),
    ("bash", "Git Bash"),
];

#[derive(Serialize)]
pub struct ShellInfo {
    key: &'static str,
    label: &'static str,
}

/// Programme d'un terminal sur cet ordinateur, s'il est installé.
fn locate(key: &str) -> Option<PathBuf> {
    match key {
        "pwsh" | "powershell" | "cmd" => in_path(key),
        "bash" => git_bash(),
        _ => None,
    }
}

fn in_path(name: &str) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    std::env::split_paths(&paths)
        .map(|dir| dir.join(name).with_extension("exe"))
        // symlink_metadata : l'alias d'exécution du Microsoft Store (pwsh.exe)
        // est un point d'analyse que `is_file` ne sait pas suivre.
        .find(|path| path.symlink_metadata().is_ok())
}

// bin\bash.exe à la racine de Git (il prépare l'environnement MSYS), retrouvé depuis
// git.exe (Git\cmd ou Git\mingw64\bin), sinon à l'emplacement d'installation par défaut.
fn git_bash() -> Option<PathBuf> {
    let git = in_path("git");
    let default = std::env::var_os("ProgramFiles").map(|dir| PathBuf::from(dir).join("Git"));
    git.iter()
        .flat_map(|path| path.ancestors())
        .map(Path::to_path_buf)
        .chain(default)
        .map(|dir| dir.join("bin").join("bash.exe"))
        .find(|path| path.is_file())
}

/// Dossier de départ demandé par le webview, s'il est valide et existe encore ; sinon None
/// (dossier de l'utilisateur). Chemin validé tel quel : les shells gèrent mal la forme \\?\.
fn start_dir(cwd: Option<String>) -> Option<PathBuf> {
    let cwd = cwd?;
    crate::resolve_local_path(cwd.clone())
        .ok()
        .filter(|dir| dir.is_dir())
        .map(|_| PathBuf::from(cwd))
}

fn shell_command(key: &str, program: &Path, dir: Option<&Path>) -> CommandBuilder {
    let mut cmd = CommandBuilder::new(program);
    if let Some(dir) = dir {
        cmd.cwd(dir);
    }
    match key {
        "cmd" => cmd.args(["/K", CMD_INIT]),
        "bash" => {
            cmd.args(["--login", "-i"]);
            cmd.env("PROMPT_COMMAND", BASH_INIT);
        }
        _ => cmd.args(["-NoLogo", "-NoExit", "-Command", MATRIX_INIT]),
    }
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "Matrix");
    cmd
}

#[tauri::command]
pub fn list_shells() -> Vec<ShellInfo> {
    SHELLS
        .iter()
        .filter(|(key, _)| locate(key).is_some())
        .map(|&(key, label)| ShellInfo { key, label })
        .collect()
}

#[tauri::command]
pub fn start_terminal(
    state: State<'_, TerminalState>,
    cols: u16,
    rows: u16,
    shell: Option<String>,
    cwd: Option<String>,
    output: Channel<Vec<u8>>,
) -> Result<u32, String> {
    let dir = start_dir(cwd);
    let dir = dir.as_deref();
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| e.to_string())?;
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let input = pair.master.take_writer().map_err(|e| e.to_string())?;

    let child = match shell.as_deref() {
        // Automatique : PowerShell 7 comme Windows Terminal, sinon Windows PowerShell 5.1.
        None => pair
            .slave
            .spawn_command(shell_command("pwsh", Path::new("pwsh.exe"), dir))
            .or_else(|_| {
                let program = Path::new("powershell.exe");
                pair.slave.spawn_command(shell_command("powershell", program, dir))
            }),
        Some(key) => {
            let (_, label) = SHELLS
                .iter()
                .find(|(known, _)| *known == key)
                .ok_or("Terminal inconnu.")?;
            let program = locate(key).ok_or_else(|| {
                format!("{label} est introuvable sur cet ordinateur : choisissez un autre terminal dans les paramètres.")
            })?;
            pair.slave.spawn_command(shell_command(key, &program, dir))
        }
    }
    .map_err(|e| e.to_string())?;
    drop(pair.slave);

    // ponytail: un rechargement du webview laisse ses sessions ouvertes jusqu'à la
    // fermeture de la fenêtre ; les rattacher demanderait de garder les Channel.
    let id = {
        let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
        sessions.next_id += 1;
        let id = sessions.next_id;
        sessions.open.insert(
            id,
            Session {
                child,
                input: Arc::new(Mutex::new(input)),
                master: pair.master,
            },
        );
        id
    };

    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if output.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        // Une lecture utile n’est jamais vide : [] signale la fin du flux.
        let _ = output.send(Vec::new());
    });
    Ok(id)
}

/// Hors du thread principal : un tube plein (collage énorme, PowerShell occupé) bloquerait la fenêtre.
#[tauri::command]
pub async fn write_terminal(
    state: State<'_, TerminalState>,
    id: u32,
    data: String,
) -> Result<(), String> {
    let input = state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .open
        .get(&id)
        .ok_or("Ce terminal est fermé.")?
        .input
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut input = input
            .lock()
            .map_err(|_| "Ce terminal est fermé.".to_string())?;
        input
            .write_all(data.as_bytes())
            .and_then(|_| input.flush())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("Écriture dans le terminal interrompue : {e}"))?
}

#[tauri::command]
pub fn resize_terminal(
    state: State<'_, TerminalState>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(s) = sessions.open.get(&id) {
        s.master
            .resize(size(cols, rows))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn close_terminal(state: State<'_, TerminalState>, id: u32) -> Result<(), String> {
    let session = state.0.lock().map_err(|e| e.to_string())?.open.remove(&id);
    // Arrêt de PowerShell (Drop : kill, wait, ClosePseudoConsole) hors du verrou et du
    // thread principal : il peut attendre que la console se vide.
    tauri::async_runtime::spawn_blocking(move || drop(session))
        .await
        .map_err(|e| format!("Fermeture du terminal interrompue : {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starts_in_the_last_folder_only_if_it_still_exists() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_string_lossy().into_owned();
        assert_eq!(start_dir(Some(path.clone())), Some(PathBuf::from(&path)));

        let file = dir.path().join("notes.txt");
        std::fs::write(&file, "").unwrap();
        assert_eq!(start_dir(Some(file.to_string_lossy().into_owned())), None);
        assert_eq!(
            start_dir(Some(
                dir.path().join("supprimé").to_string_lossy().into_owned()
            )),
            None
        );
        assert_eq!(start_dir(Some(r"\\serveur\partage".into())), None);
        assert_eq!(start_dir(None), None);
    }

    // Attend `expected` dans la sortie du terminal, en 30 s au plus ; `input` est
    // tapé dès le premier prompt (titre Matrix:CWD).
    fn first_signal(key: &str, program: &Path, input: &'static [u8], expected: &'static [u8]) {
        let pair = native_pty_system().openpty(size(120, 30)).unwrap();
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut writer = pair.master.take_writer().unwrap();
        let mut child = pair
            .slave
            .spawn_command(shell_command(key, program, None))
            .unwrap();

        let (found, seen) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut all = Vec::new();
            let mut typed = input.is_empty();
            let mut buf = [0u8; 4096];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                all.extend_from_slice(&buf[..n]);
                // PSReadLine demande la position du curseur ; sans réponse il attend.
                if buf[..n].windows(4).any(|w| w == b"\x1b[6n") {
                    let _ = writer.write_all(b"\x1b[1;1R");
                }
                if !typed && all.windows(11).any(|w| w == b"Matrix:CWD:") {
                    typed = true;
                    let _ = writer.write_all(input);
                }
                if all.windows(expected.len()).any(|w| w == expected) {
                    let _ = found.send(());
                    break;
                }
            }
        });

        let result = seen.recv_timeout(std::time::Duration::from_secs(30));
        let _ = child.kill();
        result.expect("Le titre attendu n'est jamais arrivé");
    }

    // Dépend du profil PowerShell local : `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn the_cwd_signal_survives_the_user_profile_prompt() {
        first_signal("pwsh", Path::new("pwsh.exe"), b"", b"Matrix:CWD:1:");
    }

    // Dépend du profil PowerShell local : `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn launching_an_agent_reports_it() {
        first_signal(
            "pwsh",
            Path::new("pwsh.exe"),
            b"codex --version\r",
            b"Matrix:Agent:codex",
        );
    }

    #[test]
    fn cmd_reports_its_directory() {
        let program = locate("cmd").expect("cmd.exe absent du PATH");
        first_signal("cmd", &program, b"", b"Matrix:CWD:0:");
    }

    // Dépend de Git for Windows : `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn git_bash_reports_its_windows_directory() {
        let program = locate("bash").expect("Git Bash introuvable");
        // Chemin Windows à barres obliques inverses (C:\…), comme PowerShell.
        first_signal("bash", &program, b"", br"Matrix:CWD:1:C:\");
    }

    #[test]
    fn only_known_shells_are_located() {
        assert!(locate("cmd").is_some());
        assert!(locate("calc").is_none());
        assert!(list_shells().iter().any(|shell| shell.key == "cmd"));
    }
}
