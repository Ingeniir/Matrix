use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{State, ipc::Channel};

/// Serveur de langage connu. Le webview ne choisit qu'une clé de cette liste :
/// il ne peut jamais lancer un programme arbitraire.
struct Server {
    key: &'static str,
    /// Langages servis, affichés dans les paramètres.
    label: &'static str,
    /// Essayés dans l'ordre : le premier présent dans le PATH de l'utilisateur.
    commands: &'static [(&'static str, &'static [&'static str])],
    /// Fichiers qui marquent la racine du projet, cherchés en remontant depuis le fichier.
    markers: &'static [&'static str],
    install: &'static str,
}

const SERVERS: &[Server] = &[
    Server {
        key: "typescript",
        label: "TypeScript / JavaScript",
        commands: &[("typescript-language-server", &["--stdio"])],
        markers: &["tsconfig.json", "jsconfig.json", "package.json"],
        install: "npm install -g typescript-language-server typescript",
    },
    Server {
        key: "rust",
        label: "Rust",
        commands: &[("rust-analyzer", &[])],
        markers: &["Cargo.toml"],
        install: "rustup component add rust-analyzer",
    },
    Server {
        key: "python",
        label: "Python",
        commands: &[
            ("basedpyright-langserver", &["--stdio"]),
            ("pyright-langserver", &["--stdio"]),
            ("pylsp", &[]),
        ],
        markers: &[
            "pyproject.toml",
            "pyrightconfig.json",
            "setup.py",
            "setup.cfg",
            "requirements.txt",
        ],
        install: "pip install basedpyright",
    },
    Server {
        key: "ruff",
        label: "Ruff (Python)",
        commands: &[("ruff", &["server"])],
        markers: &["pyproject.toml", "ruff.toml", ".ruff.toml"],
        // Diagnostics et formatage Python ; pris si aucun serveur Python complet ne répond.
        install: "pip install ruff",
    },
    Server {
        key: "go",
        label: "Go",
        commands: &[("gopls", &[])],
        markers: &["go.mod"],
        install: "go install golang.org/x/tools/gopls@latest",
    },
    Server {
        key: "c",
        label: "C / C++",
        commands: &[("clangd", &[])],
        markers: &["compile_commands.json", "CMakeLists.txt", ".clangd"],
        // Sans les accords : winget attendrait une réponse qu'aucune console ne peut donner.
        install: "winget install -e --id LLVM.LLVM --accept-source-agreements --accept-package-agreements",
    },
    Server {
        key: "zig",
        label: "Zig",
        commands: &[("zls", &[])],
        markers: &["build.zig", "build.zig.zon"],
        install: "winget install -e --id zigtools.zls --accept-source-agreements --accept-package-agreements",
    },
    Server {
        key: "lua",
        label: "Lua",
        commands: &[("lua-language-server", &[])],
        markers: &[".luarc.json", ".luarc.jsonc", ".stylua.toml"],
        install: "winget install -e --id LuaLS.lua-language-server --accept-source-agreements --accept-package-agreements",
    },
    Server {
        key: "ruby",
        label: "Ruby",
        commands: &[("ruby-lsp", &[]), ("solargraph", &["stdio"])],
        markers: &["Gemfile", ".ruby-version"],
        install: "gem install ruby-lsp",
    },
    Server {
        key: "php",
        label: "PHP",
        commands: &[
            ("intelephense", &["--stdio"]),
            ("phpactor", &["language-server"]),
        ],
        markers: &["composer.json"],
        install: "npm install -g intelephense",
    },
    Server {
        key: "yaml",
        label: "YAML",
        commands: &[("yaml-language-server", &["--stdio"])],
        markers: &[],
        install: "npm install -g yaml-language-server",
    },
    Server {
        key: "shell",
        label: "Shell",
        commands: &[("bash-language-server", &["start"])],
        markers: &[],
        install: "npm install -g bash-language-server",
    },
    Server {
        key: "json",
        label: "JSON",
        commands: &[("vscode-json-language-server", &["--stdio"])],
        markers: &["package.json"],
        install: "npm install -g vscode-langservers-extracted",
    },
    Server {
        key: "css",
        label: "CSS",
        commands: &[("vscode-css-language-server", &["--stdio"])],
        markers: &["package.json"],
        install: "npm install -g vscode-langservers-extracted",
    },
    Server {
        key: "html",
        label: "HTML",
        commands: &[("vscode-html-language-server", &["--stdio"])],
        markers: &["package.json"],
        install: "npm install -g vscode-langservers-extracted",
    },
    Server {
        key: "svelte",
        label: "Svelte",
        commands: &[("svelteserver", &["--stdio"])],
        markers: &["svelte.config.js", "package.json"],
        install: "npm install -g svelte-language-server",
    },
    Server {
        key: "vue",
        label: "Vue",
        commands: &[("vue-language-server", &["--stdio"])],
        markers: &["package.json"],
        install: "npm install -g @vue/language-server",
    },
    Server {
        key: "swift",
        label: "Swift",
        commands: &[("sourcekit-lsp", &[])],
        markers: &["Package.swift"],
        // sourcekit-lsp est livré avec la chaîne d'outils Swift.
        install: "winget install -e --id Swift.Toolchain --accept-source-agreements --accept-package-agreements",
    },
];

/// Serveur prévu et ce qui en est installé sur cet ordinateur.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    key: &'static str,
    label: &'static str,
    /// Programme trouvé (le premier des candidats présent dans le PATH).
    program: Option<&'static str>,
    /// Son chemin absolu.
    path: Option<String>,
    candidates: Vec<&'static str>,
    install: &'static str,
}

/// Serveurs de langage prévus, avec celui que `start_language_server` lancerait.
#[tauri::command]
pub fn list_language_servers() -> Vec<ServerInfo> {
    SERVERS
        .iter()
        .map(|server| {
            let found = server
                .commands
                .iter()
                .find_map(|(name, _)| find_program(name).map(|path| (*name, path)));
            ServerInfo {
                key: server.key,
                label: server.label,
                program: found.as_ref().map(|(name, _)| *name),
                path: found.map(|(_, path)| path.to_string_lossy().into_owned()),
                candidates: server.commands.iter().map(|(name, _)| *name).collect(),
                install: server.install,
            }
        })
        .collect()
}

/// Lance la commande d'installation prévue pour ce serveur (npm, pip, rustup, go, winget),
/// sans shell. Le webview n'envoie qu'une clé de `SERVERS`.
#[tauri::command]
pub async fn install_language_server(language: String) -> Result<(), String> {
    let server = server(&language)?;
    tauri::async_runtime::spawn_blocking(move || install(server.install))
        .await
        .map_err(|err| err.to_string())?
}

fn install(command: &str) -> Result<(), String> {
    let words = crate::formatter::split_command(command)?;
    let (name, args) = words.split_first().ok_or("Commande d'installation vide.")?;
    let program = find_program(name)
        .ok_or_else(|| format!("{name} est introuvable dans le PATH : installe-le d'abord."))?;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // ponytail: pas de délai maximal (winget télécharge LLVM, plusieurs minutes) ni de progression.
    let output = Command::new(&program)
        .args(args)
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("Impossible de lancer {name} : {err}"))?;
    if output.status.success() {
        return Ok(());
    }
    // Dernière ligne utile de l'erreur (ou de la sortie, winget n'écrit que là).
    let text = [output.stderr, output.stdout]
        .iter()
        .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
        .collect::<Vec<_>>()
        .join("\n");
    let reason = text
        .lines()
        .map(str::trim)
        .rfind(|line| !line.is_empty())
        .unwrap_or("erreur inconnue");
    Err(format!("L'installation a échoué ({command}) : {reason}"))
}

/// Chemin absolu d'un programme du PATH (serveur ajouté par l'utilisateur), s'il existe.
#[tauri::command]
pub fn locate_program(name: String) -> Option<String> {
    find_program(&name).map(|path| path.to_string_lossy().into_owned())
}

fn server(key: &str) -> Result<&'static Server, String> {
    SERVERS
        .iter()
        .find(|server| server.key == key)
        .ok_or_else(|| format!("Aucun serveur de langage prévu pour « {key} »."))
}

/// Dossier du projet d'un fichier : le plus proche contenant un marqueur du langage,
/// sinon un dépôt Git, sinon le dossier du fichier.
pub(crate) fn project_root(key: &str, file: &Path) -> Result<PathBuf, String> {
    root_with(server(key)?.markers, file)
}

/// Même recherche avec les marqueurs d'un serveur ajouté par l'utilisateur.
fn root_with<S: AsRef<str>>(markers: &[S], file: &Path) -> Result<PathBuf, String> {
    let start = file
        .parent()
        .ok_or("Ce fichier n'a pas de dossier parent.")?;
    // Un marqueur reste un nom de fichier : pas de chemin ni de remontée (`..`).
    let markers: Vec<&str> = markers
        .iter()
        .map(AsRef::as_ref)
        .filter(|marker| !marker.is_empty() && !marker.contains(['\\', '/']) && *marker != "..")
        .collect();
    for markers in [markers.as_slice(), &[".git"]] {
        if let Some(dir) = start
            .ancestors()
            .find(|dir| markers.iter().any(|marker| dir.join(marker).exists()))
        {
            return Ok(dir.to_path_buf());
        }
    }
    Ok(start.to_path_buf())
}

/// Cherche un programme dans le PATH comme le fait PowerShell, y compris les
/// scripts `.cmd` installés par npm (que `Command::new` seul ne trouve pas).
pub(crate) fn find_program(name: &str) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    std::env::split_paths(&paths).find_map(|dir| {
        ["exe", "cmd", "bat"]
            .iter()
            .map(|extension| dir.join(name).with_extension(extension))
            .find(|path| path.is_file())
    })
}

// Un message plus gros trahit un flux corrompu : on coupe plutôt que d'allouer.
const MAX_MESSAGE: usize = 64 * 1024 * 1024;

/// Lit un message JSON-RPC : en-têtes jusqu'à une ligne vide, puis `Content-Length` octets.
/// `None` : le serveur a fermé sa sortie.
pub(crate) fn read_message(reader: &mut impl BufRead) -> std::io::Result<Option<String>> {
    use std::io::{Error, ErrorKind};

    let mut length = None;
    let mut line = String::new();
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 {
            return Ok(None);
        }
        let header = line.trim_end();
        if header.is_empty() {
            if let Some(length) = length {
                if length > MAX_MESSAGE {
                    return Err(Error::new(ErrorKind::InvalidData, "message trop gros"));
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body)?;
                return String::from_utf8(body)
                    .map(Some)
                    .map_err(|err| Error::new(ErrorKind::InvalidData, err));
            }
            continue;
        }
        if let Some((name, value)) = header.split_once(':')
            && name.trim().eq_ignore_ascii_case("Content-Length")
        {
            length = value.trim().parse().ok();
        }
    }
}

/// Encadre un message pour le serveur (longueur en octets, pas en caractères).
pub(crate) fn frame(message: &str) -> Vec<u8> {
    format!("Content-Length: {}\r\n\r\n{message}", message.len()).into_bytes()
}

struct Session {
    child: Child,
    // Verrou propre à l'entrée : une écriture bloquée (serveur qui ne lit plus) ne
    // retient pas le verrou global, et `stop_language_server` peut toujours tuer le serveur.
    input: Arc<Mutex<ChildStdin>>,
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

/// Serveurs de langage lancés, identifiés par un numéro attribué au démarrage.
#[derive(Default)]
pub struct LanguageServerState(Mutex<Sessions>);

impl LanguageServerState {
    pub fn close(&self) {
        if let Ok(mut sessions) = self.0.lock() {
            sessions.open.clear();
        }
    }
}

/// `markers` : ceux d'un serveur ajouté par l'utilisateur, à la place de ceux du langage.
#[tauri::command]
pub fn language_server_root(
    language: String,
    path: String,
    markers: Option<Vec<String>>,
) -> Result<String, String> {
    crate::resolve_local_path(path.clone())?;
    // Chemin validé tel quel : la forme \\?\ canonique ferait des URI que les serveurs refusent.
    let file = Path::new(&path);
    match markers {
        Some(markers) => root_with(&markers, file),
        None => project_root(&language, file),
    }
    .map(|root| root.to_string_lossy().into_owned())
}

/// Lance le serveur du langage dans `root`. Chaque message reçu part dans `output` ;
/// une chaîne vide signale l'arrêt du serveur.
#[tauri::command]
pub fn start_language_server(
    state: State<'_, LanguageServerState>,
    language: String,
    root: String,
    output: Channel<String>,
) -> Result<u32, String> {
    crate::resolve_local_path(root.clone())?;
    let server = server(&language)?;
    let (program, args) = server
        .commands
        .iter()
        .find_map(|(name, args)| find_program(name).map(|path| (path, *args)))
        .ok_or_else(|| {
            format!(
                "Aucun serveur de langage {language} installé. Installe-le avec : {}",
                server.install
            )
        })?;
    spawn(&state, &program, args, &root, output)
}

/// Serveur ajouté par l'utilisateur dans les paramètres : commande et arguments saisis.
/// Pas de nouveau pouvoir pour le webview : `write_terminal` exécute déjà ce qu'il veut.
#[tauri::command]
pub fn start_custom_language_server(
    state: State<'_, LanguageServerState>,
    command: String,
    args: String,
    root: String,
    output: Channel<String>,
) -> Result<u32, String> {
    crate::resolve_local_path(root.clone())?;
    let command = command.trim();
    let program = if command.contains(['\\', '/']) {
        PathBuf::from(command)
    } else {
        find_program(command).ok_or_else(|| format!("{command} est introuvable dans le PATH."))?
    };
    let args = crate::formatter::split_command(&args)?;
    spawn(&state, &program, &args, &root, output)
}

fn spawn<S: AsRef<std::ffi::OsStr>>(
    state: &State<'_, LanguageServerState>,
    program: &Path,
    args: &[S],
    root: &str,
    output: Channel<String>,
) -> Result<u32, String> {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut child = Command::new(program)
        .args(args)
        .current_dir(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|err| format!("Impossible de lancer {} : {err}", program.display()))?;
    let input = child
        .stdin
        .take()
        .ok_or("Entrée du serveur indisponible.")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Sortie du serveur indisponible.")?;

    let id = {
        let mut sessions = state.0.lock().map_err(|err| err.to_string())?;
        sessions.next_id += 1;
        let id = sessions.next_id;
        sessions.open.insert(
            id,
            Session {
                child,
                input: Arc::new(Mutex::new(input)),
            },
        );
        id
    };

    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        while let Ok(Some(message)) = read_message(&mut reader) {
            if output.send(message).is_err() {
                break;
            }
        }
        // Un message JSON n'est jamais vide : "" signale la fin du serveur.
        let _ = output.send(String::new());
    });
    Ok(id)
}

/// Hors du thread principal : un tube plein (serveur occupé ou figé) bloquerait la fenêtre.
#[tauri::command]
pub async fn write_language_server(
    state: State<'_, LanguageServerState>,
    id: u32,
    message: String,
) -> Result<(), String> {
    let input = state
        .0
        .lock()
        .map_err(|err| err.to_string())?
        .open
        .get(&id)
        .ok_or("Ce serveur de langage est arrêté.")?
        .input
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut input = input
            .lock()
            .map_err(|_| "Ce serveur de langage est arrêté.".to_string())?;
        input
            .write_all(&frame(&message))
            .and_then(|_| input.flush())
            .map_err(|err| format!("Le serveur de langage ne répond plus : {err}"))
    })
    .await
    .map_err(|err| format!("Le serveur de langage ne répond plus : {err}"))?
}

/// Arrêt (kill puis wait) hors du thread principal ; tuer le serveur débloque une écriture en cours.
#[tauri::command]
pub async fn stop_language_server(
    state: State<'_, LanguageServerState>,
    id: u32,
) -> Result<(), String> {
    let session = state
        .0
        .lock()
        .map_err(|err| err.to_string())?
        .open
        .remove(&id);
    tauri::async_runtime::spawn_blocking(move || drop(session))
        .await
        .map_err(|err| format!("Arrêt du serveur de langage interrompu : {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stopping_a_server_unblocks_a_write_it_never_reads() {
        // ping ne lit jamais son entrée : le tube se remplit et l'écriture bloque.
        let mut child = Command::new("ping")
            .args(["-n", "30", "127.0.0.1"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .creation_flags(0x0800_0000)
            .spawn()
            .unwrap();
        let input = Arc::new(Mutex::new(child.stdin.take().unwrap()));
        let session = Session { child, input };

        let input = session.input.clone();
        let (done, finished) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let big = "x".repeat(4 * 1024 * 1024);
            let result = input.lock().unwrap().write_all(&frame(&big));
            let _ = done.send(result.is_err());
        });
        std::thread::sleep(std::time::Duration::from_millis(300));
        // Comme stop_language_server : le verrou de l'entrée est pris, l'arrêt passe quand même.
        drop(session);
        let failed = finished
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("l'écriture reste bloquée après l'arrêt du serveur");
        assert!(failed);
    }

    #[test]
    fn reads_framed_messages_in_order() {
        // Content-Type ignoré, casse de l'en-tête libre, longueur en octets (« é » = 2).
        let stream = "Content-Length: 7\r\nContent-Type: application/vscode-jsonrpc\r\n\r\n{\"a\":1}\
                      content-length: 10\r\n\r\n{\"b\":\"é\"}";
        let mut reader = stream.as_bytes();

        assert_eq!(
            read_message(&mut reader).unwrap().as_deref(),
            Some("{\"a\":1}")
        );
        assert_eq!(
            read_message(&mut reader).unwrap().as_deref(),
            Some("{\"b\":\"é\"}")
        );
        assert_eq!(read_message(&mut reader).unwrap(), None);
    }

    #[test]
    fn frame_is_read_back() {
        let message = "{\"texte\":\"àéî\"}";
        let framed = frame(message);
        assert_eq!(
            read_message(&mut framed.as_slice()).unwrap().as_deref(),
            Some(message)
        );
    }

    #[test]
    fn refuses_absurd_lengths() {
        let stream = format!("Content-Length: {}\r\n\r\n", MAX_MESSAGE + 1);
        assert!(read_message(&mut stream.as_bytes()).is_err());
    }

    #[test]
    fn root_is_the_nearest_marker_then_git_then_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("app");
        let src = project.join("src");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(project.join("package.json"), "{}").unwrap();
        let file = src.join("main.ts");

        assert_eq!(project_root("typescript", &file).unwrap(), project);
        // Pas de Cargo.toml ni de .git : le dossier du fichier.
        assert_eq!(project_root("rust", &file).unwrap(), src);

        std::fs::create_dir(dir.path().join(".git")).unwrap();
        assert_eq!(project_root("rust", &file).unwrap(), dir.path());
    }

    // Dépend des serveurs installés : `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn an_installed_server_answers_initialize() {
        let server = server("typescript").unwrap();
        let (name, args) = server.commands[0];
        let program = find_program(name).expect("typescript-language-server absent du PATH");
        // Racine du dépôt : son node_modules fournit TypeScript au serveur.
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let uri = format!("file:///{}", root.display()).replace('\\', "/");
        let mut child = Command::new(program)
            .args(args)
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();

        let mut input = child.stdin.take().unwrap();
        input
            .write_all(&frame(&format!(
                r#"{{"jsonrpc":"2.0","id":1,"method":"initialize","params":{{"processId":null,"rootUri":"{uri}","capabilities":{{}}}}}}"#
            )))
            .unwrap();
        input.flush().unwrap();

        let mut reader = BufReader::new(child.stdout.take().unwrap());
        // Le serveur peut journaliser (window/logMessage) avant de répondre.
        let reply = std::iter::from_fn(|| read_message(&mut reader).unwrap())
            .find(|message| message.contains(r#""id":1"#))
            .unwrap();
        let _ = child.kill();
        let _ = child.wait();
        assert!(reply.contains("completionProvider"), "{reply}");
    }

    #[test]
    fn custom_markers_find_the_root_but_never_leave_it() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("zig");
        let src = project.join("src");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(project.join("build.zig"), "").unwrap();
        let file = src.join("main.zig");

        assert_eq!(root_with(&["build.zig"], &file).unwrap(), project);
        // Chemins et `..` ignorés : sans marqueur valable, le dossier du fichier.
        assert_eq!(root_with(&["..", r"..\build.zig", ""], &file).unwrap(), src);
    }

    #[test]
    fn installers_must_be_in_the_path() {
        let error = install("matrix-introuvable install zls").unwrap_err();
        assert!(error.starts_with("matrix-introuvable est introuvable"));
        assert!(
            install("cmd /c exit 3")
                .unwrap_err()
                .starts_with("L'installation a échoué")
        );
        assert!(install("cmd /c exit 0").is_ok());
    }

    #[test]
    fn every_server_is_listed_with_what_would_be_launched() {
        let listed = list_language_servers();
        assert_eq!(listed.len(), SERVERS.len());
        for info in listed {
            // Trouvé = un des candidats, avec un chemin absolu ; sinon ni l'un ni l'autre.
            assert_eq!(info.program.is_some(), info.path.is_some());
            assert!(
                info.program
                    .is_none_or(|name| info.candidates.contains(&name))
            );
            assert!(info.path.is_none_or(|path| Path::new(&path).is_absolute()));
        }
        assert!(locate_program("cmd".into()).is_some());
        assert!(locate_program("matrix-introuvable".into()).is_none());
    }

    #[test]
    fn only_known_servers_can_be_started() {
        let file = Path::new(r"C:\projet\main.ts");
        assert!(project_root("powershell -c calc", file).is_err());
    }
}
