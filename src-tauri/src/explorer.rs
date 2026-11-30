use std::{fs, io, path::Path};

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExplorerEntry {
    pub name: String,
    pub is_dir: bool,
}

pub(crate) fn list_directory(path: &Path) -> io::Result<Vec<ExplorerEntry>> {
    let mut entries = Vec::new();

    for item in fs::read_dir(path)? {
        let item = item?;
        entries.push(ExplorerEntry {
            name: item.file_name().to_string_lossy().into_owned(),
            is_dir: item.file_type()?.is_dir(),
        });
    }

    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));

    Ok(entries)
}

/// Refuse tout ce qui n'est pas un simple nom d'entrée Windows valide.
fn validate_name(name: &str) -> Result<(), String> {
    const RESERVED: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];

    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = RESERVED.contains(&stem.as_str())
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit());

    if name.trim().is_empty() || name == "." || name == ".." {
        return Err("Indique un nom.".into());
    }
    if name
        .chars()
        .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
    {
        return Err(r#"Un nom ne peut pas contenir < > : " / \ | ? *"#.into());
    }
    if name.ends_with(['.', ' ']) {
        return Err("Un nom ne peut pas finir par un point ou une espace.".into());
    }
    if reserved {
        return Err(format!("« {name} » est un nom réservé par Windows."));
    }
    Ok(())
}

fn creation_error(err: io::Error) -> String {
    if err.kind() == io::ErrorKind::AlreadyExists {
        "Un fichier ou dossier porte déjà ce nom.".into()
    } else {
        format!("Création impossible : {err}")
    }
}

pub(crate) fn create_file(parent: &Path, name: &str) -> Result<(), String> {
    validate_name(name)?;
    fs::File::create_new(parent.join(name)).map_err(creation_error)?;
    Ok(())
}

pub(crate) fn create_directory(parent: &Path, name: &str) -> Result<(), String> {
    validate_name(name)?;
    fs::create_dir(parent.join(name)).map_err(creation_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_project_entries_with_directories_first() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let entries = list_directory(root).expect("Lecture de src-tauri impossible");

        assert!(entries.iter().any(|e| e.name == "src" && e.is_dir));
        assert!(entries.iter().any(|e| e.name == "Cargo.toml" && !e.is_dir));

        // Une fois les fichiers commencés, aucun dossier ne doit suivre.
        assert!(
            !entries
                .windows(2)
                .any(|pair| !pair[0].is_dir && pair[1].is_dir)
        );
    }

    #[test]
    fn creates_a_file_and_a_directory_once() {
        let dir = tempfile::tempdir().unwrap();

        create_file(dir.path(), "notes.md").unwrap();
        create_directory(dir.path(), "docs").unwrap();

        assert!(dir.path().join("notes.md").is_file());
        assert!(dir.path().join("docs").is_dir());
        // Jamais d'écrasement silencieux.
        assert!(
            create_file(dir.path(), "notes.md")
                .unwrap_err()
                .contains("déjà")
        );
        assert!(create_directory(dir.path(), "notes.md").is_err());
    }

    #[test]
    fn rejects_names_that_escape_or_break_windows() {
        for name in [
            "", " ", ".", "..", "../x", r"a\b", "a/b", "a:b", "x?", "fin.", "fin ", "CON",
            "nul.txt", "COM1", "lpt9.log",
        ] {
            assert!(validate_name(name).is_err(), "{name:?} devrait être refusé");
        }
        for name in [
            ".gitignore",
            "README.md",
            "CONTRIBUTING.md",
            "com10",
            "dossier",
        ] {
            assert!(validate_name(name).is_ok(), "{name:?} devrait être accepté");
        }
    }
}
