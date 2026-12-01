use git2::{ErrorCode, Repository, Status, StatusOptions};
use serde::Serialize;
use std::path::Path;

/// Vrai si `path` est dans un dépôt Git, y compris dans un de ses sous-dossiers.
pub(crate) fn is_git_repository(path: &Path) -> Result<bool, String> {
    match Repository::discover(path) {
        Ok(_) => Ok(true),
        Err(e) if e.code() == ErrorCode::NotFound => Ok(false),
        Err(e) => Err(format!("Erreur Git : {e}")),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitBranch {
    /// Nom de la branche, ou identifiant court du commit si HEAD est détaché.
    pub branch: Option<String>,
    pub is_detached: bool,
    pub is_unborn: bool,
}

#[derive(Serialize, Debug, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub(crate) enum UnstagedKind {
    Untracked,
    Modified,
    Deleted,
    Renamed,
    TypeChanged,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UnstagedFile {
    pub path: String,
    pub kind: UnstagedKind,
}

/// Branche du dépôt qui contient `path` (dossier ou fichier), en remontant les parents.
pub(crate) fn current_branch(path: &Path) -> Result<GitBranch, String> {
    let start = if path.is_file() {
        path.parent().unwrap_or(path)
    } else {
        path
    };
    let repo = Repository::discover(start)
        .map_err(|e| format!("Impossible d'ouvrir le dépôt Git : {e}"))?;

    match repo.head() {
        Ok(head) if head.is_branch() => Ok(GitBranch {
            branch: head.shorthand().ok().map(str::to_string),
            is_detached: false,
            is_unborn: false,
        }),

        // HEAD détaché : afficher le commit, « HEAD » n'apprend rien.
        Ok(head) => Ok(GitBranch {
            branch: head
                .target()
                .map(|oid| oid.to_string().chars().take(7).collect()),
            is_detached: true,
            is_unborn: false,
        }),

        // Dépôt sans commit : HEAD pointe déjà vers la future branche.
        Err(error) if error.code() == ErrorCode::UnbornBranch => Ok(GitBranch {
            branch: repo
                .find_reference("HEAD")
                .ok()
                .and_then(|head| head.symbolic_target().ok().flatten().map(str::to_string))
                .map(|target| target.trim_start_matches("refs/heads/").to_string()),
            is_detached: false,
            is_unborn: true,
        }),

        Err(error) => Err(format!("Erreur Git : {error}")),
    }
}

fn unstaged_kind(status: Status) -> Option<UnstagedKind> {
    if status.intersects(Status::WT_NEW) {
        Some(UnstagedKind::Untracked)
    } else if status.intersects(Status::WT_MODIFIED) {
        Some(UnstagedKind::Modified)
    } else if status.intersects(Status::WT_DELETED) {
        Some(UnstagedKind::Deleted)
    } else if status.intersects(Status::WT_RENAMED) {
        Some(UnstagedKind::Renamed)
    } else if status.intersects(Status::WT_TYPECHANGE) {
        Some(UnstagedKind::TypeChanged)
    } else {
        // Le fichier n'a aucun changement dans le répertoire de travail
        // (il est peut-être seulement indexé, ou ignoré)
        None
    }
}

/// Fichiers modifiés ou non suivis du répertoire de travail (pas encore indexés),
/// chemins relatifs à la racine du dépôt, séparés par `/`, triés.
pub(crate) fn unstaged_files(path: &Path) -> Result<Vec<UnstagedFile>, String> {
    let repo = Repository::discover(path)
        .map_err(|e| format!("Impossible d'ouvrir le dépôt Git : {e}"))?;

    let mut options = StatusOptions::new();
    options
        .include_untracked(true) // fichiers jamais ajoutés
        .recurse_untracked_dirs(true) // détaille le contenu des nouveaux dossiers
        .include_ignored(false)
        .exclude_submodules(true);

    let statuses = repo
        .statuses(Some(&mut options))
        .map_err(|e| format!("Impossible de lire l'état du dépôt : {e}"))?;

    let mut files: Vec<UnstagedFile> = statuses
        .iter()
        .filter_map(|entry| {
            let kind = unstaged_kind(entry.status())?;
            let path = entry.path().ok()?.to_string();
            Some(UnstagedFile { path, kind })
        })
        .collect();

    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_unborn_branch_from_a_subfolder() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        repo.set_head("refs/heads/essai").unwrap();
        let sub = dir.path().join("src");
        std::fs::create_dir(&sub).unwrap();

        let result = current_branch(&sub).unwrap();

        assert!(is_git_repository(&sub).unwrap());
        assert!(result.is_unborn);
        assert_eq!(result.branch.as_deref(), Some("essai"));
    }

    #[test]
    fn reads_branch_and_detached_head_from_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        repo.set_head("refs/heads/feat").unwrap();
        let file = dir.path().join("a.txt");
        std::fs::write(&file, "a").unwrap();
        let tree = repo
            .find_tree(repo.index().unwrap().write_tree().unwrap())
            .unwrap();
        let sig = git2::Signature::now("test", "test@example.com").unwrap();
        let oid = repo
            .commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
            .unwrap();

        let result = current_branch(&file).unwrap();
        assert_eq!(result.branch.as_deref(), Some("feat"));
        assert!(!result.is_detached);

        repo.set_head_detached(oid).unwrap();
        let result = current_branch(&file).unwrap();
        assert!(result.is_detached);
        assert_eq!(result.branch, Some(oid.to_string()[..7].to_string()));
    }

    #[test]
    fn lists_unstaged_files_from_a_subfolder() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        std::fs::write(dir.path().join("suivi.txt"), "a").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("suivi.txt")).unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let sig = git2::Signature::now("test", "test@example.com").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
            .unwrap();

        std::fs::write(dir.path().join("suivi.txt"), "b").unwrap();
        let sub = dir.path().join("src").join("neuf");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("a.rs"), "").unwrap();

        let files = unstaged_files(&sub).unwrap();
        let summary: Vec<_> = files
            .iter()
            .map(|f| (f.path.as_str(), format!("{:?}", f.kind)))
            .collect();
        assert_eq!(
            summary,
            [
                ("src/neuf/a.rs", "Untracked".to_string()),
                ("suivi.txt", "Modified".to_string()),
            ]
        );
    }

    #[test]
    fn rejects_a_folder_outside_any_repository() {
        let dir = tempfile::tempdir().unwrap();
        // Un dossier temporaire peut se trouver dans un dépôt parent : ne tester que s'il n'y en a pas.
        if Repository::discover(dir.path()).is_err() {
            assert!(current_branch(dir.path()).is_err());
            assert!(!is_git_repository(dir.path()).unwrap());
        }
    }
}
