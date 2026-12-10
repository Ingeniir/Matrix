//! Mises à jour depuis les releases GitHub (`latest.json`, voir `tauri.conf.json`).
//! Piloté uniquement par ces commandes : aucune permission du plugin n'est donnée au webview,
//! et le téléchargement passe par Rust (la CSP du webview reste limitée à l'IPC).

use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

async fn find_update(app: &AppHandle) -> Result<Option<Update>, String> {
    app.updater()
        .map_err(|e| format!("Impossible de préparer la recherche de mise à jour : {e}"))?
        .check()
        .await
        .map_err(|e| format!("Impossible de vérifier les mises à jour : {e}"))
}

/// Version disponible plus récente que celle installée, sinon `None`.
#[tauri::command]
pub(crate) async fn check_update(app: AppHandle) -> Result<Option<String>, String> {
    Ok(find_update(&app).await?.map(|update| update.version))
}

/// Télécharge, vérifie la signature puis lance l'installateur ; l'application redémarre.
// ponytail: revérifie au lieu de garder l'`Update` de check_update en état, un appel réseau de plus.
#[tauri::command]
pub(crate) async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = find_update(&app)
        .await?
        .ok_or("Aucune mise à jour disponible.")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| format!("Impossible d'installer la mise à jour : {e}"))?;
    // Sous Windows, l'installateur ferme déjà l'application ; ailleurs, on relance.
    app.restart()
}
