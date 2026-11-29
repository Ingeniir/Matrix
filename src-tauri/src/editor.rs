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
}
