mod editor;
mod explorer;
mod terminal;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(terminal::TerminalState::default())
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<terminal::TerminalState>().close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            terminal::start_terminal,
            terminal::write_terminal,
            terminal::resize_terminal,
            list_project_entries,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[tauri::command]
fn list_project_entries(path: String) -> Result<Vec<explorer::ExplorerEntry>, String> {
    use std::path::Path;

    // CARGO_MANIFEST_DIR désigne matrix/src-tauri ; on autorise son parent, matrix.
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or("Racine de Matrix introuvable")?
        .canonicalize()
        .map_err(|err| err.to_string())?;

    let requested = Path::new(&path);

    // Refuser les chemins relatifs, réseau ou spéciaux avant tout accès disque.
    use std::path::{Component, Prefix};
    let local_drive = matches!(
        requested.components().next(),
        Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_))
    );
    if !local_drive || !requested.is_absolute() {
        return Err("Le suivi attend un chemin local Windows absolu.".into());
    }

    // Contrôle lexical, puis contrôle du chemin réel (y compris les liens).
    if !requested.starts_with(Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap())
        || requested
            .components()
            .any(|part| part == Component::ParentDir)
    {
        return Err("Ce dossier est en dehors du projet Matrix.".into());
    }

    let directory = requested.canonicalize().map_err(|err| err.to_string())?;
    if !directory.starts_with(&root) {
        return Err("Ce dossier pointe en dehors du projet Matrix.".into());
    }

    explorer::list_directory(&directory).map_err(|err| err.to_string())
}
