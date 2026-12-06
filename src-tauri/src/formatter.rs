use serde::Serialize;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::lsp::find_program;

/// Formateur en ligne de commande : lit le texte sur stdin, écrit le résultat sur stdout.
struct Formatter {
    key: &'static str,
    label: &'static str,
    program: &'static str,
    /// Identifiants de langage LSP (`languageIdOf` côté TypeScript).
    languages: &'static [&'static str],
    /// Arguments selon le chemin du fichier (recherche de la configuration du projet).
    args: fn(&Path) -> Vec<OsString>,
}

/// Formateurs proposés. Le webview n'envoie qu'une clé, jamais un programme ni des arguments.
const FORMATTERS: &[Formatter] = &[
    Formatter {
        key: "prettier",
        label: "Prettier",
        program: "prettier",
        languages: &[
            "typescript",
            "typescriptreact",
            "javascript",
            "javascriptreact",
            "json",
            "jsonc",
            "css",
            "scss",
            "less",
            "html",
            "vue",
        ],
        args: |path| vec!["--stdin-filepath".into(), path.into()],
    },
    Formatter {
        key: "rustfmt",
        label: "rustfmt",
        program: "rustfmt",
        languages: &["rust"],
        // ponytail: édition fixe ; lire celle de Cargo.toml si un projet en 2015/2018 se plaint.
        args: |_| vec!["--edition".into(), "2021".into()],
    },
    Formatter {
        key: "ruff",
        label: "Ruff",
        program: "ruff",
        languages: &["python"],
        args: |path| {
            let name = OsString::from(path);
            vec!["format".into(), "--stdin-filename".into(), name, "-".into()]
        },
    },
    Formatter {
        key: "black",
        label: "Black",
        program: "black",
        languages: &["python"],
        args: |path| {
            let name = OsString::from(path);
            vec!["-q".into(), "--stdin-filename".into(), name, "-".into()]
        },
    },
    Formatter {
        key: "gofmt",
        label: "gofmt",
        program: "gofmt",
        languages: &["go"],
        args: |_| Vec::new(),
    },
    Formatter {
        key: "clang-format",
        label: "clang-format",
        program: "clang-format",
        languages: &["c", "cpp"],
        args: |path| {
            let mut flag = OsString::from("--assume-filename=");
            flag.push(path);
            vec![flag]
        },
    },
];

// Un formateur bloqué ne doit pas retenir l'enregistrement indéfiniment.
const TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Serialize)]
pub struct FormatterInfo {
    key: &'static str,
    label: &'static str,
}

/// Formateurs installés (dans le PATH) qui savent traiter ce langage.
pub(crate) fn available(language: &str) -> Vec<FormatterInfo> {
    FORMATTERS
        .iter()
        .filter(|f| f.languages.contains(&language) && find_program(f.program).is_some())
        .map(|f| FormatterInfo {
            key: f.key,
            label: f.label,
        })
        .collect()
}

/// Formate `text` comme le contenu du fichier `path`, depuis son dossier.
pub(crate) fn format(key: &str, path: &Path, text: &str) -> Result<String, String> {
    let formatter = FORMATTERS
        .iter()
        .find(|f| f.key == key)
        .ok_or("Formateur inconnu.")?;
    let program = find_program(formatter.program)
        .ok_or_else(|| format!("{} est introuvable dans le PATH.", formatter.label))?;
    let dir = path.parent().ok_or("Dossier du fichier introuvable.")?;

    let output = run(
        formatter.label,
        &program,
        (formatter.args)(path),
        dir,
        Some(text),
    )?;
    to_text(formatter.label, output)
}

/// Commande saisie par l'utilisateur, sans shell : programme (cherché dans le PATH) et
/// arguments. Avec `{file}`, elle reçoit une copie du texte posée dans le dossier du
/// fichier (même extension, même configuration de projet) et la modifie sur place ;
/// sans, elle lit le texte sur stdin et écrit le résultat sur stdout.
pub(crate) fn format_custom(command: &str, path: &Path, text: &str) -> Result<String, String> {
    let words = split_command(command)?;
    let (name, args) = words.split_first().ok_or("La commande est vide.")?;
    let program = if name.contains(['\\', '/']) {
        PathBuf::from(name)
    } else {
        find_program(name).ok_or_else(|| format!("{name} est introuvable dans le PATH."))?
    };
    let dir = path.parent().ok_or("Dossier du fichier introuvable.")?;

    if !args.iter().any(|arg| arg.contains(FILE)) {
        let output = run(
            name,
            &program,
            args.iter().map(Into::into).collect(),
            dir,
            Some(text),
        )?;
        return to_text(name, output);
    }

    // Copie cachée, supprimée à la fin : le vrai fichier n'est écrit que par l'enregistrement.
    let extension = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()));
    let mut copy = tempfile::Builder::new()
        .prefix(".matrix-format-")
        .suffix(extension.as_deref().unwrap_or(""))
        .tempfile_in(dir)
        .map_err(|e| format!("Copie temporaire impossible : {e}"))?;
    copy.write_all(text.as_bytes())
        .and_then(|_| copy.flush())
        .map_err(|e| format!("Copie temporaire impossible : {e}"))?;
    let target = copy.path().to_string_lossy().into_owned();
    let args = args
        .iter()
        .map(|arg| arg.replace(FILE, &target).into())
        .collect();

    run(name, &program, args, dir, None)?;
    let formatted =
        std::fs::read(copy.path()).map_err(|e| format!("Relecture impossible : {e}"))?;
    to_text(name, formatted)
}

const FILE: &str = "{file}";

/// Découpe une ligne de commande : espaces entre les mots, guillemets doubles pour les grouper.
pub(crate) fn split_command(command: &str) -> Result<Vec<String>, String> {
    let mut words = Vec::new();
    let mut word: Option<String> = None;
    let mut quoted = false;
    for c in command.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                word.get_or_insert_with(String::new);
            }
            c if c.is_whitespace() && !quoted => words.extend(word.take()),
            c => word.get_or_insert_with(String::new).push(c),
        }
    }
    if quoted {
        return Err("Guillemet non fermé dans la commande.".into());
    }
    words.extend(word);
    Ok(words)
}

/// Lance le formateur depuis `dir`, avec `input` sur stdin s'il y en a, et rend sa sortie.
fn run(
    label: &str,
    program: &Path,
    args: Vec<OsString>,
    dir: &Path,
    input: Option<&str>,
) -> Result<Vec<u8>, String> {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut child = Command::new(program)
        .args(args)
        .current_dir(dir)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Impossible de lancer {label} : {e}"))?;

    // Écriture et lectures dans des threads : un tube plein ne bloque personne.
    if let (Some(mut stdin), Some(input)) = (child.stdin.take(), input) {
        let input = input.to_owned();
        std::thread::spawn(move || {
            let _ = stdin.write_all(input.as_bytes());
        });
    }
    let stdout = read_all(child.stdout.take());
    let stderr = read_all(child.stderr.take());

    let deadline = Instant::now() + TIMEOUT;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{label} ne répond pas (plus de 10 s)."));
        }
        std::thread::sleep(Duration::from_millis(20));
    };

    let output = stdout.join().unwrap_or_default();
    if !status.success() {
        let message = String::from_utf8_lossy(&stderr.join().unwrap_or_default())
            .lines()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("erreur inconnue")
            .to_owned();
        return Err(format!("{label} a échoué : {message}"));
    }
    Ok(output)
}

// Fins de ligne de l'éditeur (LF) ; celles du fichier sont rétablies à l'écriture.
fn to_text(label: &str, bytes: Vec<u8>) -> Result<String, String> {
    String::from_utf8(bytes)
        .map(|text| text.replace("\r\n", "\n"))
        .map_err(|_| format!("{label} a renvoyé un texte non UTF-8."))
}

fn read_all(pipe: Option<impl Read + Send + 'static>) -> std::thread::JoinHandle<Vec<u8>> {
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        bytes
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_formatters_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let error = format("calc", &dir.path().join("a.rs"), "").unwrap_err();
        assert_eq!(error, "Formateur inconnu.");
    }

    #[test]
    fn formatters_are_listed_only_for_their_language() {
        assert!(available("brainfuck").is_empty());
        assert!(available("rust").iter().all(|f| f.key == "rustfmt"));
    }

    // Dépend de rustfmt installé (rustup) : `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn rustfmt_formats_through_stdin() {
        let dir = tempfile::tempdir().unwrap();
        let formatted = format("rustfmt", &dir.path().join("main.rs"), "fn  main( ){}").unwrap();
        assert_eq!(formatted, "fn main() {}\n");
    }

    #[test]
    fn commands_split_on_spaces_and_keep_quoted_words() {
        let words = split_command(r#"ruff  format "C:\Mes projets\{file}" """#).unwrap();
        assert_eq!(words, ["ruff", "format", r"C:\Mes projets\{file}", ""]);
        assert!(split_command("ruff \"format").is_err());
        assert!(format_custom("   ", Path::new(r"C:\a.py"), "").is_err());
    }

    // Dépend de rustfmt installé (rustup) : `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn custom_commands_format_through_stdin_or_a_copy() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("main.rs");
        let stdin = format_custom("rustfmt --edition 2021", &file, "fn  main( ){}").unwrap();
        assert_eq!(stdin, "fn main() {}\n");
        let copy = format_custom("rustfmt --edition 2021 {file}", &file, "fn  main( ){}").unwrap();
        assert_eq!(copy, "fn main() {}\n");
        // La copie temporaire ne reste pas, le vrai fichier n'est pas créé.
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }
}
