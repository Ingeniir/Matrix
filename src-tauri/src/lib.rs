mod content_search;
mod editor;
mod explorer;
mod formatter;
mod git;
mod lsp;
mod scoped;
mod tasks;
mod terminal;
mod updater;
mod watcher;
mod workspace;
use tauri::Manager;
use tauri_plugin_autostart::ManagerExt;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // Lancement à l'ouverture de session (clé Run du registre de l'utilisateur).
        // Piloté par les deux commandes ci-dessous : aucune permission du plugin
        // n'est donnée au webview.
        .plugin(tauri_plugin_autostart::Builder::new().build())
        // Mises à jour : pilotées par updater::check_update / install_update, sans permission webview.
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Sélecteur de dossier natif : piloté par pick_folder, sans permission webview.
        .plugin(tauri_plugin_dialog::init())
        .manage(terminal::TerminalState::default())
        .manage(lsp::LanguageServerState::default())
        .manage(DirectoryWatch::default())
        .manage(scoped::ScopedState::default())
        .manage(tasks::TaskWatch::default())
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<terminal::TerminalState>().close();
                window.state::<lsp::LanguageServerState>().close();
                window.state::<scoped::ScopedState>().close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            terminal::start_terminal,
            terminal::write_terminal,
            terminal::resize_terminal,
            terminal::close_terminal,
            terminal::list_shells,
            get_launch_at_login,
            set_window_mica,
            list_formatters,
            format_with_formatter,
            format_with_command,
            set_launch_at_login,
            pick_folder,
            updater::check_update,
            updater::install_update,
            lsp::language_server_root,
            lsp::start_language_server,
            lsp::write_language_server,
            lsp::stop_language_server,
            lsp::list_language_servers,
            lsp::locate_program,
            lsp::install_language_server,
            lsp::start_custom_language_server,
            init_git_repository,
            clone_git_repository,
            get_current_git_branch,
            get_is_git_repository,
            get_git_changes,
            stage_git_paths,
            unstage_git_paths,
            commit_git,
            get_last_git_commit,
            uncommit_git,
            get_unpushed_git_commits,
            push_git_commit,
            get_git_history,
            get_git_commit_files,
            get_git_commit_diff,
            get_git_file_diff,
            get_git_line_changes,
            get_git_line_blame,
            watch_directory,
            pull_git,
            push_git,
            list_git_branches,
            switch_git_branch,
            create_git_branch,
            list_project_entries,
            read_project_file,
            save_project_file,
            create_project_file,
            create_project_directory,
            create_project_path,
            rename_project_entry,
            delete_project_entry,
            search_project_entries,
            list_project_files,
            search_project_text,
            scoped::scoped_context,
            scoped::scoped_run,
            scoped::scoped_cancel,
            tasks::list_tasks,
            tasks::create_task,
            tasks::update_task,
            tasks::delete_task,
            tasks::restore_task,
            tasks::watch_tasks,
            tasks::unwatch_tasks,
            tasks::add_task_instructions,
            workspace::get_workspaces,
            workspace::add_workspace,
            workspace::remove_workspace,
            workspace::set_active_workspace,
            workspace::set_last_project,
            workspace::list_workspace_projects,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Valide un chemin venu du webview : chemin Windows local absolu, sans `..`,
/// puis résolu (liens compris). Tout le disque local est accessible, comme
/// depuis le PowerShell de l'utilisateur ; les chemins réseau restent refusés.
pub(crate) fn resolve_local_path(path: String) -> Result<std::path::PathBuf, String> {
    let requested = std::path::Path::new(&path);
    check_local_path(requested)?;
    requested.canonicalize().map_err(|err| err.to_string())
}

/// Refuse les chemins relatifs, réseau ou spéciaux, et les `..`, avant tout accès disque.
fn check_local_path(requested: &std::path::Path) -> Result<(), String> {
    use std::path::{Component, Prefix};

    let local_drive = matches!(
        requested.components().next(),
        Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_))
    );
    if !local_drive || !requested.is_absolute() {
        return Err("Matrix attend un chemin local Windows absolu.".into());
    }
    if requested
        .components()
        .any(|part| part == Component::ParentDir)
    {
        return Err("Un chemin ne peut pas contenir « .. ».".into());
    }
    Ok(())
}

#[tauri::command]
fn list_project_entries(path: String) -> Result<Vec<explorer::ExplorerEntry>, String> {
    let directory = resolve_local_path(path)?;
    explorer::list_directory(&directory).map_err(|err| err.to_string())
}

#[tauri::command]
fn read_project_file(path: String) -> Result<String, String> {
    let file = resolve_local_path(path)?;
    editor::read_text_file(&file)
}

#[tauri::command]
fn save_project_file(path: String, expected: String, replacement: String) -> Result<(), String> {
    let file = resolve_local_path(path)?;
    editor::save_text_file(&file, &expected, &replacement)
}

#[tauri::command]
fn create_project_file(parent: String, name: String) -> Result<(), String> {
    let directory = resolve_local_path(parent)?;
    explorer::create_file(&directory, &name)
}

#[tauri::command]
fn create_project_directory(parent: String, name: String) -> Result<(), String> {
    let directory = resolve_local_path(parent)?;
    explorer::create_directory(&directory, &name)
}

/// Crée le fichier (ou le dossier) `path` et ses dossiers parents manquants.
#[tauri::command]
fn create_project_path(path: String, is_dir: bool) -> Result<(), String> {
    use std::path::{Component, Path};

    let requested = Path::new(&path);
    check_local_path(requested)?;
    // Dossier existant le plus proche : validé comme tout chemin ; le reste est à créer.
    let existing = requested
        .ancestors()
        .skip(1)
        .find(|ancestor| ancestor.is_dir())
        .ok_or("Matrix attend un chemin local Windows absolu.")?;
    let base = resolve_local_path(existing.to_string_lossy().into_owned())?;
    let names = requested
        .strip_prefix(existing)
        .map_err(|err| err.to_string())?
        .components()
        .map(|part| match part {
            Component::Normal(name) => name.to_str().ok_or("Nom de fichier illisible."),
            _ => Err("Chemin invalide."),
        })
        .collect::<Result<Vec<_>, _>>()?;
    explorer::create_nested(&base, &names, is_dir)
}

#[tauri::command]
fn rename_project_entry(parent: String, from: String, to: String) -> Result<(), String> {
    let directory = resolve_local_path(parent)?;
    explorer::rename_entry(&directory, &from, &to)
}

#[tauri::command]
fn delete_project_entry(path: String) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    // Chemin validé tel quel : la corbeille Windows gère mal la forme \\?\ canonique.
    explorer::delete_entry(std::path::Path::new(&path))
}

/* Git Command */

#[tauri::command]
fn init_git_repository(path: String) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    // Chemin validé tel quel : libgit2 gère mal la forme \\?\ canonique.
    git::init_repository(std::path::Path::new(&path))
}

#[tauri::command]
async fn clone_git_repository(path: String, url: String) -> Result<String, String> {
    resolve_local_path(path.clone())?;
    tauri::async_runtime::spawn_blocking(move || {
        git::clone_repository(std::path::Path::new(&path), &url)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
fn get_current_git_branch(path: String) -> Result<git::GitBranch, String> {
    resolve_local_path(path.clone())?;
    // Chemin validé tel quel : libgit2 gère mal la forme \\?\ canonique.
    git::current_branch(std::path::Path::new(&path))
}

/// Formateurs installés pour un langage (recherche dans le PATH, hors du fil principal).
#[tauri::command]
async fn list_formatters(language: String) -> Result<Vec<formatter::FormatterInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || formatter::available(&language))
        .await
        .map_err(|err| err.to_string())
}

/// Texte de `path` passé par le formateur choisi ; le disque n'est pas modifié.
#[tauri::command]
async fn format_with_formatter(key: String, path: String, text: String) -> Result<String, String> {
    resolve_local_path(path.clone())?;
    // Chemin validé tel quel (pas sa forme \\?\ canonique) : les formateurs y cherchent leur configuration.
    tauri::async_runtime::spawn_blocking(move || {
        formatter::format(&key, std::path::Path::new(&path), &text)
    })
    .await
    .map_err(|err| err.to_string())?
}

/// Texte de `path` passé par une commande saisie par l'utilisateur ; le disque n'est pas modifié.
/// Pas de nouveau pouvoir pour le webview : `write_terminal` exécute déjà ce qu'il veut.
#[tauri::command]
async fn format_with_command(
    command: String,
    path: String,
    text: String,
) -> Result<String, String> {
    resolve_local_path(path.clone())?;
    tauri::async_runtime::spawn_blocking(move || {
        formatter::format_custom(&command, std::path::Path::new(&path), &text)
    })
    .await
    .map_err(|err| err.to_string())?
}

/// Fond Mica sombre derrière les zones transparentes de l'interface (barre d'onglets,
/// barre d'état, marges). Refusé avant Windows 11 : sans l'effet, ces zones laisseraient
/// voir le bureau à nu.
#[tauri::command]
fn set_window_mica(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    use tauri::window::{Effect, EffectsBuilder};

    if enabled && windows_build().is_none_or(|build| build < 22_000) {
        return Err("Le fond Mica demande Windows 11.".into());
    }
    let effects = enabled.then(|| EffectsBuilder::new().effect(Effect::MicaDark).build());
    window
        .set_effects(effects)
        .map_err(|err| format!("Impossible d'appliquer le fond Mica : {err}"))
}

/// Numéro de build de Windows (22000 = première version de Windows 11).
fn windows_build() -> Option<u32> {
    windows_registry::LOCAL_MACHINE
        .open(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .ok()?
        .get_string("CurrentBuildNumber")
        .ok()?
        .parse()
        .ok()
}

#[tauri::command]
fn get_launch_at_login(app: tauri::AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| format!("Impossible de lire le lancement au démarrage : {e}"))
}

/// Sélecteur de dossier natif de Windows ; `None` si l'utilisateur annule.
/// Asynchrone : le dialogue bloquant ne doit pas tourner sur le fil principal.
#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let Some(picked) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    picked
        .into_path()
        .map(|path| Some(path.to_string_lossy().into_owned()))
        .map_err(|e| format!("Dossier choisi illisible : {e}"))
}

#[tauri::command]
fn set_launch_at_login(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    if enabled {
        launcher.enable()
    } else {
        launcher.disable()
    }
    .map_err(|e| format!("Impossible de modifier le lancement au démarrage : {e}"))
}

#[tauri::command]
fn get_is_git_repository(path: String) -> Result<bool, String> {
    resolve_local_path(path.clone())?;
    git::is_git_repository(std::path::Path::new(&path))
}

#[tauri::command]
fn get_git_changes(path: String) -> Result<git::GitChanges, String> {
    resolve_local_path(path.clone())?;
    git::changes(std::path::Path::new(&path))
}

/// `paths` : relatifs à la racine du dépôt, revalidés par `git::stage`.
#[tauri::command]
fn stage_git_paths(path: String, paths: Vec<String>) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    git::stage(std::path::Path::new(&path), &paths)
}

/// `paths` : relatifs à la racine du dépôt, revalidés par `git::unstage`.
#[tauri::command]
fn unstage_git_paths(path: String, paths: Vec<String>) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    git::unstage(std::path::Path::new(&path), &paths)
}

#[tauri::command]
fn commit_git(path: String, message: String) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    git::commit(std::path::Path::new(&path), &message)
}

#[tauri::command]
fn get_last_git_commit(path: String) -> Result<Option<git::LastCommit>, String> {
    resolve_local_path(path.clone())?;
    git::last_commit(std::path::Path::new(&path))
}

#[tauri::command]
fn uncommit_git(path: String) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    git::uncommit(std::path::Path::new(&path))
}

#[tauri::command]
fn get_unpushed_git_commits(path: String) -> Result<Vec<git::LastCommit>, String> {
    resolve_local_path(path.clone())?;
    git::unpushed_commits(std::path::Path::new(&path))
}

#[tauri::command]
fn get_git_history(path: String) -> Result<Vec<git::LastCommit>, String> {
    resolve_local_path(path.clone())?;
    git::history(std::path::Path::new(&path))
}

/// `id` : identifiant complet, revalidé par `git::commit_files`.
#[tauri::command]
fn get_git_commit_files(path: String, id: String) -> Result<Vec<git::ChangedFile>, String> {
    resolve_local_path(path.clone())?;
    git::commit_files(std::path::Path::new(&path), &id)
}

/// `file` : relatif à la racine du dépôt, revalidé par `git::commit_file_diff`.
#[tauri::command]
fn get_git_commit_diff(path: String, id: String, file: String) -> Result<git::FileDiff, String> {
    resolve_local_path(path.clone())?;
    git::commit_file_diff(std::path::Path::new(&path), &id, &file)
}

/// `id` : identifiant complet, revalidé par `git::push_commit`.
#[tauri::command]
async fn push_git_commit(path: String, id: String) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    tauri::async_runtime::spawn_blocking(move || git::push_commit(std::path::Path::new(&path), &id))
        .await
        .map_err(|e| format!("Push interrompu : {e}"))?
}

/// Surveillance du dossier suivi ; une seule à la fois, la suivante remplace la précédente.
#[derive(Default)]
struct DirectoryWatch(std::sync::Mutex<Option<notify::RecommendedWatcher>>);

/// Message `null` sur `on_change` après chaque rafale de changements du dépôt
/// (ou du dossier hors dépôt) : l'explorateur et le panneau Git se relisent.
#[tauri::command]
fn watch_directory(
    path: String,
    on_change: tauri::ipc::Channel<()>,
    state: tauri::State<DirectoryWatch>,
) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    let watcher = watcher::watch(std::path::Path::new(&path), move || {
        on_change.send(()).is_ok()
    })?;
    let mut current = state
        .0
        .lock()
        .map_err(|_| "Surveillance du dossier indisponible.".to_string())?;
    *current = Some(watcher);
    Ok(())
}

/// `file` : relatif à la racine du dépôt, revalidé par `git::file_diff`.
#[tauri::command]
fn get_git_file_diff(path: String, file: String, staged: bool) -> Result<git::FileDiff, String> {
    resolve_local_path(path.clone())?;
    git::file_diff(std::path::Path::new(&path), &file, staged)
}

/// `text` : contenu de l'éditeur, pas forcément enregistré.
/// Thread dédié : appelée pendant la frappe, elle ne doit pas figer l'interface.
#[tauri::command]
async fn get_git_line_changes(path: String, text: String) -> Result<Vec<git::LineChange>, String> {
    resolve_local_path(path.clone())?;
    tauri::async_runtime::spawn_blocking(move || {
        git::line_changes(std::path::Path::new(&path), &text)
    })
    .await
    .map_err(|err| err.to_string())?
}

/// `text` : contenu de l'éditeur, pas forcément enregistré ; `line` à partir de 1.
#[tauri::command]
async fn get_git_line_blame(
    path: String,
    text: String,
    line: u32,
) -> Result<Option<git::LineBlame>, String> {
    resolve_local_path(path.clone())?;
    tauri::async_runtime::spawn_blocking(move || {
        git::blame_line(std::path::Path::new(&path), &text, line)
    })
    .await
    .map_err(|err| err.to_string())?
}

/// Thread dédié : l'échange réseau ne fige pas l'interface.
#[tauri::command]
async fn pull_git(path: String) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    tauri::async_runtime::spawn_blocking(move || git::pull(std::path::Path::new(&path)))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn push_git(path: String) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    tauri::async_runtime::spawn_blocking(move || git::push(std::path::Path::new(&path)))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
fn list_git_branches(path: String) -> Result<Vec<String>, String> {
    resolve_local_path(path.clone())?;
    git::local_branches(std::path::Path::new(&path))
}

/// Thread dédié : git.exe (hooks post-checkout compris) ne fige pas l'interface.
#[tauri::command]
async fn switch_git_branch(path: String, name: String) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    tauri::async_runtime::spawn_blocking(move || {
        git::switch_branch(std::path::Path::new(&path), &name)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn create_git_branch(path: String, name: String) -> Result<(), String> {
    resolve_local_path(path.clone())?;
    tauri::async_runtime::spawn_blocking(move || {
        git::create_branch(std::path::Path::new(&path), &name)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn search_project_entries(
    root: String,
    query: String,
) -> Result<explorer::SearchOutcome, String> {
    resolve_local_path(root.clone())?;
    // Parcours depuis le chemin validé tel quel (pas sa forme \?\ canonique),
    // pour renvoyer des chemins que les autres commandes acceptent.
    // Thread dédié : un long parcours ne fige pas l'interface.
    tauri::async_runtime::spawn_blocking(move || {
        explorer::search(std::path::Path::new(&root), &query)
    })
    .await
    .map_err(|err| err.to_string())
}

#[derive(serde::Serialize)]
struct ProjectFiles {
    /// Racine du dépôt Git contenant `path`, sinon `path` lui-même.
    root: String,
    #[serde(flatten)]
    list: explorer::FileList,
}

/// Fichiers du projet de `path`, depuis la racine de son dépôt Git, pour la palette.
#[tauri::command]
async fn list_project_files(path: String) -> Result<ProjectFiles, String> {
    resolve_local_path(path.clone())?;
    // Chemin validé tel quel (pas sa forme \?\ canonique) : il est renvoyé au webview.
    tauri::async_runtime::spawn_blocking(move || {
        let root = git::work_root(std::path::Path::new(&path)).unwrap_or(path);
        let list = explorer::list_files(std::path::Path::new(&root));
        ProjectFiles { root, list }
    })
    .await
    .map_err(|err| err.to_string())
}

#[derive(serde::Serialize)]
struct ProjectMatches {
    /// Racine du dépôt Git contenant `path`, sinon `path` lui-même.
    root: String,
    #[serde(flatten)]
    outcome: content_search::Outcome,
}

/// Texte cherché dans les fichiers du projet de `path`, sans ceux que Git ignore.
/// Une seule recherche à la fois : la suivante (frappe en cours) arrête la précédente.
#[tauri::command]
async fn search_project_text(
    path: String,
    query: String,
    options: content_search::Options,
) -> Result<ProjectMatches, String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static LATEST: AtomicU64 = AtomicU64::new(0);

    resolve_local_path(path.clone())?;
    let pattern = content_search::pattern(&query, &options)?;
    let request = LATEST.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let root = git::work_root(std::path::Path::new(&path)).unwrap_or(path);
        let directory = std::path::Path::new(&root);
        let list = git::list_unignored_files(directory);
        let mut outcome = content_search::search(directory, &list.files, &pattern, &|| {
            LATEST.load(Ordering::Relaxed) != request
        });
        outcome.truncated |= list.truncated;
        ProjectMatches { root, outcome }
    })
    .await
    .map_err(|err| err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_windows_build_is_read_from_the_registry() {
        // Toute version de Windows encore prise en charge dépasse le build 10240.
        assert!(windows_build().is_some_and(|build| build >= 10_240));
    }

    #[test]
    fn accepts_any_local_folder_outside_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_string_lossy().into_owned();

        assert!(resolve_local_path(path).unwrap().is_dir());
    }

    #[test]
    fn rejects_relative_network_and_parent_paths() {
        for path in ["src", r"\serveur\partage", r"C:\Windows\..\Users", "C:"] {
            assert!(
                resolve_local_path(path.into()).is_err(),
                "{path} devrait être refusé"
            );
        }
    }
}
