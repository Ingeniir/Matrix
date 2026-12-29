use std::{fs, io, path::Path};

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExplorerEntry {
    pub name: String,
    pub is_dir: bool,
    /// Caché pour Windows (attribut) ou par convention (nom commençant par un point).
    pub hidden: bool,
}

const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;

pub(crate) fn list_directory(path: &Path) -> io::Result<Vec<ExplorerEntry>> {
    use std::os::windows::fs::MetadataExt;

    let mut entries = Vec::new();

    for item in fs::read_dir(path)? {
        let item = item?;
        let name = item.file_name().to_string_lossy().into_owned();
        let attributes = item.metadata()?.file_attributes();
        entries.push(ExplorerEntry {
            hidden: name.starts_with('.') || attributes & FILE_ATTRIBUTE_HIDDEN != 0,
            is_dir: item.file_type()?.is_dir(),
            name,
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

/// Crée `parent\names[0]\…\names[n]` : dossiers intermédiaires manquants, puis le fichier
/// (ou le dossier si `is_dir`) final, qui ne doit pas exister. Tous les noms sont validés
/// avant la moindre écriture.
pub(crate) fn create_nested(parent: &Path, names: &[&str], is_dir: bool) -> Result<(), String> {
    let Some((last, folders)) = names.split_last() else {
        return Err("Indique un nom.".into());
    };
    for name in names {
        validate_name(name)?;
    }

    let mut directory = parent.to_path_buf();
    for folder in folders {
        directory.push(folder);
        match fs::create_dir(&directory) {
            Ok(()) => {}
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists && directory.is_dir() => {}
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                return Err(format!("« {folder} » existe déjà et n'est pas un dossier."));
            }
            Err(err) => return Err(format!("Création impossible : {err}")),
        }
    }

    if is_dir {
        create_directory(&directory, last)
    } else {
        create_file(&directory, last)
    }
}

/// Renomme `from` en `to` dans `parent`, sans jamais écraser une entrée existante.
pub(crate) fn rename_entry(parent: &Path, from: &str, to: &str) -> Result<(), String> {
    validate_name(from)?;
    validate_name(to)?;
    if from == to {
        return Ok(());
    }

    let target = parent.join(to);
    // Windows ignore la casse : « a.txt » → « A.txt » vise la même entrée.
    // ponytail: vérification puis renommage, pas atomique ; une course reste possible.
    if !from.eq_ignore_ascii_case(to) && target.symlink_metadata().is_ok() {
        return Err("Un fichier ou dossier porte déjà ce nom.".into());
    }
    fs::rename(parent.join(from), target).map_err(|err| format!("Renommage impossible : {err}"))
}

/// Envoie un fichier ou un dossier à la corbeille (récupérable), jamais une racine de lecteur.
pub(crate) fn delete_entry(path: &Path) -> Result<(), String> {
    if path.parent().is_none() {
        return Err("Impossible de supprimer la racine d'un lecteur.".into());
    }
    trash::delete(path).map_err(|err| format!("Suppression impossible : {err}"))
}

// Dossiers lourds et rarement cherchés : jamais parcourus par la recherche.
const SKIPPED_DIRS: [&str; 3] = [".git", "node_modules", "target"];
const MAX_HITS: usize = 200;
// ponytail: borne fixe pour qu'une recherche depuis C:\ reste rapide ;
// un index ou une annulation côté Rust si cela ne suffit plus.
const MAX_VISITED: usize = 100_000;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SearchHit {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug, serde::Serialize)]
pub(crate) struct SearchOutcome {
    pub hits: Vec<SearchHit>,
    /// Vrai si la recherche s'est arrêtée sur une limite avant la fin.
    pub truncated: bool,
}

/// Cherche les entrées dont le nom contient `query` (sans tenir compte de la casse),
/// en largeur d'abord : les résultats proches de `root` arrivent en premier.
/// Les liens ne sont pas suivis et les dossiers illisibles sont ignorés.
pub(crate) fn search(root: &Path, query: &str) -> SearchOutcome {
    let needle = query.trim().to_lowercase();
    let mut hits = Vec::new();
    if needle.is_empty() {
        return SearchOutcome {
            hits,
            truncated: false,
        };
    }

    let mut visited = 0;
    let mut pending = std::collections::VecDeque::from([root.to_path_buf()]);

    while let Some(dir) = pending.pop_front() {
        let Ok(items) = fs::read_dir(&dir) else {
            continue;
        };

        for item in items.flatten() {
            visited += 1;
            if visited > MAX_VISITED {
                return SearchOutcome {
                    hits,
                    truncated: true,
                };
            }

            let Ok(kind) = item.file_type() else {
                continue;
            };
            let name = item.file_name().to_string_lossy().into_owned();
            let is_dir = kind.is_dir();

            if is_dir && !SKIPPED_DIRS.contains(&name.as_str()) {
                pending.push_back(item.path());
            }

            if name.to_lowercase().contains(&needle) {
                hits.push(SearchHit {
                    path: item.path().to_string_lossy().into_owned(),
                    name,
                    is_dir,
                });
                if hits.len() == MAX_HITS {
                    return SearchOutcome {
                        hits,
                        truncated: true,
                    };
                }
            }
        }
    }

    SearchOutcome {
        hits,
        truncated: false,
    }
}

const MAX_FILES: usize = 20_000;

#[derive(Debug, serde::Serialize)]
pub(crate) struct FileList {
    /// Chemins relatifs à la racine, séparateurs Windows.
    pub files: Vec<String>,
    /// Vrai si la liste s'est arrêtée sur une limite avant la fin.
    pub truncated: bool,
}

/// Tous les fichiers sous `root` (mêmes dossiers ignorés que `search`), pour la
/// recherche floue de la palette. En largeur d'abord : les fichiers proches d'abord.
pub(crate) fn list_files(root: &Path) -> FileList {
    list_files_except(root, |_| false)
}

/// `list_files` sans les fichiers et dossiers (relatifs à `root`) que `skip` écarte.
pub(crate) fn list_files_except(root: &Path, skip: impl Fn(&Path) -> bool) -> FileList {
    let mut files = Vec::new();
    let mut visited = 0;
    let mut pending = std::collections::VecDeque::from([root.to_path_buf()]);

    while let Some(dir) = pending.pop_front() {
        let Ok(items) = fs::read_dir(&dir) else {
            continue;
        };
        for item in items.flatten() {
            visited += 1;
            if visited > MAX_VISITED || files.len() == MAX_FILES {
                return FileList {
                    files,
                    truncated: true,
                };
            }
            let Ok(kind) = item.file_type() else {
                continue;
            };
            let path = item.path();
            let Ok(relative) = path.strip_prefix(root) else {
                continue;
            };
            if kind.is_dir() {
                if !SKIPPED_DIRS.contains(&item.file_name().to_string_lossy().as_ref())
                    && !skip(relative)
                {
                    pending.push_back(path);
                }
            } else if !skip(relative) {
                files.push(relative.to_string_lossy().into_owned());
            }
        }
    }

    FileList {
        files,
        truncated: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_missing_folders_then_the_file() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("src")).unwrap();

        create_nested(dir.path(), &["src", "nouveau", "profond", "a.ts"], false).unwrap();
        assert!(dir.path().join(r"src\nouveau\profond\a.ts").is_file());

        create_nested(dir.path(), &["src", "nouveau", "Makefile"], false).unwrap();
        assert!(dir.path().join(r"src\nouveau\Makefile").is_file());

        create_nested(dir.path(), &["src", "autre", "utils"], true).unwrap();
        assert!(dir.path().join(r"src\autre\utils").is_dir());
    }

    #[test]
    fn nested_creation_refuses_existing_targets_and_bad_names() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("fichier"), "").unwrap();

        // La cible existe déjà : jamais écrasée.
        assert!(create_nested(dir.path(), &["fichier"], false).is_err());
        // Un fichier à la place d'un dossier intermédiaire.
        assert!(create_nested(dir.path(), &["fichier", "a.ts"], false).is_err());
        // Un nom invalide n'importe où : rien n'est créé.
        assert!(create_nested(dir.path(), &["neuf", "a?.ts"], false).is_err());
        assert!(!dir.path().join("neuf").exists());
        assert!(create_nested(dir.path(), &["neuf", "..", "a.ts"], false).is_err());
        assert!(!dir.path().join("neuf").exists());
    }

    #[test]
    fn lists_files_relative_to_the_root_without_skipped_folders() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src").join("utils")).unwrap();
        fs::create_dir_all(dir.path().join("node_modules").join("pkg")).unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();
        fs::write(dir.path().join("src").join("utils").join("theme.ts"), "").unwrap();
        fs::write(
            dir.path().join("node_modules").join("pkg").join("index.js"),
            "",
        )
        .unwrap();

        let mut list = list_files(dir.path());
        list.files.sort();
        assert_eq!(list.files, ["README.md", r"src\utils\theme.ts"]);
        assert!(!list.truncated);
    }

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
    fn marks_dotfiles_and_windows_hidden_entries() {
        let dir = tempfile::tempdir().unwrap();
        for name in [".env", "secret.txt", "visible.txt"] {
            fs::write(dir.path().join(name), "").unwrap();
        }
        let status = std::process::Command::new("attrib")
            .arg("+h")
            .arg(dir.path().join("secret.txt"))
            .status()
            .unwrap();
        assert!(status.success());

        let hidden: Vec<_> = list_directory(dir.path())
            .unwrap()
            .into_iter()
            .filter(|entry| entry.hidden)
            .map(|entry| entry.name)
            .collect();
        assert_eq!(hidden, [".env", "secret.txt"]);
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
    fn renames_without_overwriting() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.txt"), "a").unwrap();
        fs::write(dir.path().join("b.txt"), "b").unwrap();

        assert!(
            rename_entry(dir.path(), "a.txt", "b.txt")
                .unwrap_err()
                .contains("déjà")
        );
        assert_eq!(fs::read_to_string(dir.path().join("b.txt")).unwrap(), "b");
        assert!(rename_entry(dir.path(), "a.txt", "../x").is_err());

        rename_entry(dir.path(), "a.txt", "c.txt").unwrap();
        assert!(dir.path().join("c.txt").is_file());
        assert!(!dir.path().join("a.txt").exists());

        // Changement de casse seul : autorisé.
        rename_entry(dir.path(), "c.txt", "C.txt").unwrap();
        let names: Vec<_> = list_directory(dir.path())
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert!(names.contains(&"C.txt".to_string()));
    }

    #[test]
    fn never_deletes_a_drive_root() {
        assert!(
            delete_entry(Path::new(r"C:\"))
                .unwrap_err()
                .contains("racine")
        );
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

    #[test]
    fn searches_the_whole_tree_except_heavy_folders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("src/components")).unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::write(root.join("src/components/Button.tsx"), "").unwrap();
        fs::write(root.join("node_modules/pkg/button.js"), "").unwrap();
        fs::create_dir(root.join("buttons")).unwrap();

        let outcome = search(root, "BUTTON");
        let names: Vec<_> = outcome.hits.iter().map(|hit| hit.name.as_str()).collect();

        // Largeur d'abord : le dossier de la racine avant le fichier profond.
        assert_eq!(names, ["buttons", "Button.tsx"]);
        assert!(outcome.hits[0].is_dir);
        assert!(outcome.hits[1].path.ends_with(r"src\components\Button.tsx"));
        assert!(!outcome.truncated);
        assert!(search(root, "  ").hits.is_empty());
    }
}
