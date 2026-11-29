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
}
