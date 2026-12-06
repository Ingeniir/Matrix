use serde::Serialize;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::path::Path;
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

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut child = Command::new(&program)
        .args((formatter.args)(path))
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Impossible de lancer {} : {e}", formatter.label))?;

    // Écriture et lectures dans des threads : un tube plein ne bloque personne.
    let mut stdin = child
        .stdin
        .take()
        .ok_or("Entrée du formateur indisponible.")?;
    let input = text.to_owned();
    std::thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });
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
            return Err(format!("{} ne répond pas (plus de 10 s).", formatter.label));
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
        return Err(format!("{} a échoué : {message}", formatter.label));
    }
    // Fins de ligne de l'éditeur (LF) ; celles du fichier sont rétablies à l'écriture.
    String::from_utf8(output)
        .map(|text| text.replace("\r\n", "\n"))
        .map_err(|_| format!("{} a renvoyé un texte non UTF-8.", formatter.label))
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
}
