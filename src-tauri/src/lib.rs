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
fn list_project_entries() -> Result<Vec<explorer::ExplorerEntry>, String> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    explorer::list_directory(root).map_err(|err| err.to_string())
}
