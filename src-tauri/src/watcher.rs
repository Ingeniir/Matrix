use git2::Repository;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

// Une rafale (build, checkout, commit) donne un seul signal : 150 ms de calme,
// ou 1 s au plus pendant une rafale continue.
const QUIET: Duration = Duration::from_millis(150);
const MAX_WAIT: Duration = Duration::from_secs(1);

/// Surveille le dépôt qui contient `path` (tout le dépôt), sinon `path` seul (sans
/// ses sous-dossiers : un dossier comme `C:\` produirait un flot sans fin).
/// `notify` est appelé après chaque rafale de changements utiles ; il renvoie
/// `false` quand plus personne n'écoute. Lâcher le `RecommendedWatcher` arrête tout.
pub(crate) fn watch(
    path: &Path,
    notify: impl Fn() -> bool + Send + 'static,
) -> Result<RecommendedWatcher, String> {
    let repo_root = crate::git::work_root(path).map(PathBuf::from);
    let (root, mode) = match &repo_root {
        Some(root) => (root.clone(), RecursiveMode::Recursive),
        None => (path.to_path_buf(), RecursiveMode::NonRecursive),
    };
    let repo = repo_root.and_then(|root| Repository::open(root).ok());
    start(
        &root,
        mode,
        move |event| matters(repo.as_ref(), event),
        notify,
    )
}

/// Surveille `dir` et ses sous-dossiers, sans filtre Git : le dossier `.matrix` des tâches,
/// dont les tâches privées sont justement ignorées par Git.
pub(crate) fn watch_tree(
    dir: &Path,
    notify: impl Fn() -> bool + Send + 'static,
) -> Result<RecommendedWatcher, String> {
    start(
        dir,
        RecursiveMode::Recursive,
        |event| !matches!(event.kind, EventKind::Access(_)),
        notify,
    )
}

fn start(
    root: &Path,
    mode: RecursiveMode,
    matters: impl Fn(&Event) -> bool + Send + 'static,
    notify: impl Fn() -> bool + Send + 'static,
) -> Result<RecommendedWatcher, String> {
    let error = |e: notify::Error| format!("Impossible de surveiller le dossier : {e}");
    let (tx, rx) = mpsc::channel::<Event>();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
        if let Ok(event) = result {
            let _ = tx.send(event);
        }
    })
    .map_err(error)?;
    watcher.watch(root, mode).map_err(error)?;

    // Le fil s'arrête quand le watcher est lâché (son émetteur `tx` disparaît).
    std::thread::spawn(move || {
        while let Ok(event) = rx.recv() {
            if !matters(&event) {
                continue;
            }
            let start = Instant::now();
            while start.elapsed() < MAX_WAIT && rx.recv_timeout(QUIET).is_ok() {}
            if !notify() {
                break;
            }
        }
    });
    Ok(watcher)
}

/// Vrai si l'événement change ce qu'affichent l'explorateur ou le panneau Git.
fn matters(repo: Option<&Repository>, event: &Event) -> bool {
    if matches!(event.kind, EventKind::Access(_)) {
        return false;
    }
    let Some(repo) = repo else {
        return true;
    };
    event.paths.iter().any(|path| {
        // Dans .git : seuls l'index, HEAD et les branches changent le statut
        // (pas les objets ni les verrous écrits pendant un commit).
        if let Ok(inner) = path.strip_prefix(repo.path()) {
            return inner == Path::new("index")
                || inner == Path::new("HEAD")
                || inner == Path::new("packed-refs")
                || inner.starts_with("refs");
        }
        // Fichiers ignorés par Git (target, node_modules…) : un build ne rafraîchit rien.
        let Some(relative) = repo.workdir().and_then(|root| path.strip_prefix(root).ok()) else {
            return false;
        };
        !repo.is_path_ignored(relative).unwrap_or(false)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn wait_for(count: &AtomicUsize, at_least: usize) -> bool {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(5) {
            if count.load(Ordering::SeqCst) >= at_least {
                return true;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }

    #[test]
    fn signals_repository_changes_but_not_ignored_files() {
        let dir = tempfile::tempdir().unwrap();
        Repository::init(dir.path()).unwrap();
        std::fs::write(dir.path().join(".gitignore"), "target/\n").unwrap();
        std::fs::create_dir_all(dir.path().join("target").join("debug")).unwrap();
        std::fs::create_dir(dir.path().join("src")).unwrap();

        let count = Arc::new(AtomicUsize::new(0));
        let seen = count.clone();
        let _watcher = watch(&dir.path().join("src"), move || {
            seen.fetch_add(1, Ordering::SeqCst);
            true
        })
        .unwrap();

        // Fichier ignoré : aucun signal.
        std::fs::write(dir.path().join("target").join("debug").join("a.o"), "x").unwrap();
        std::thread::sleep(Duration::from_millis(600));
        assert_eq!(count.load(Ordering::SeqCst), 0);

        // Fichier suivi hors du dossier demandé : tout le dépôt est surveillé.
        std::fs::write(dir.path().join("README.md"), "x").unwrap();
        assert!(wait_for(&count, 1), "aucun signal pour README.md");
    }
}
