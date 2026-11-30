use std::{fs::File, io::Read, path::Path};

const MAX_BYTES: u64 = 2 * 1024 * 1024;

pub(crate) fn read_text_file(path: &Path) -> Result<String, String> {
    if !path.is_file() {
        return Err("Ce chemin ne désigne pas un fichier accessible.".into());
    }

    let file = File::open(path).map_err(|e| format!("Ouverture impossible : {e}"))?;
    let mut bytes = Vec::new();

    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Lecture impossible : {e}"))?;

    if bytes.len() as u64 > MAX_BYTES {
        return Err("Ce fichier dépasse la limite de 2 Mio".into());
    }
    if bytes.contains(&0) {
        return Err("Ce fichier contient des octets nuls : ouverture en texte refusée.".into());
    }

    String::from_utf8(bytes).map_err(|_| "Ce fichier n'est pas en UTF-8.".to_string())
}

pub(crate) fn save_text_file(path: &Path, expected: &str, replacement: &str) -> Result<(), String> {
    use std::io::Write;

    if replacement.len() as u64 > MAX_BYTES || replacement.contains("\0") {
        return Err("Le nouveau contenu dépasse 2 Mio ou contient un octet nul.".into());
    }

    let metadata = path.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.permissions().readonly() {
        return Err("La sauvegarde exige un fichier existant et modifiable.".into());
    }

    let parent = path.parent().ok_or("Dossier parent introuvable.")?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;

    temp.write_all(replacement.as_bytes())
        .map_err(|e| e.to_string())?;
    temp.as_file().sync_all().map_err(|e| e.to_string())?;

    if read_text_file(path)? != expected {
        return Err("Conflit : le fichier a changé sur disque depuis son ouverture.".into());
    }

    temp.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_manifest_without_changing_its_contents() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        let actual = read_text_file(&path).expect("Cargo.toml devrait être lisible");

        assert_eq!(actual, include_str!("../Cargo.toml"));
    }

    #[test]
    fn rejects_a_directory() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        assert!(read_text_file(&path).is_err());
    }

    #[test]
    fn saves_the_replacement_without_changing_its_line_endings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.txt");
        std::fs::write(&path, "avant\r\n").unwrap();

        save_text_file(&path, "avant\r\n", "après\r\n").unwrap();

        assert_eq!(std::fs::read(&path).unwrap(), "après\r\n".as_bytes());
    }

    #[test]
    fn refuses_to_overwrite_an_external_change() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.txt");
        std::fs::write(&path, "version initiale").unwrap();
        let opened = read_text_file(&path).unwrap();

        // Simule une modification depuis PowerShell après l’ouverture dans Matrix.
        std::fs::write(&path, "version PowerShell").unwrap();

        let error = save_text_file(&path, &opened, "brouillon Matrix").unwrap_err();

        assert!(error.contains("Conflit"));
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "version PowerShell"
        );
    }
}
