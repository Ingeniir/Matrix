use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::Manager;

const CONFIG_FILE: &str = "workspaces.json";
const MARKER_FILE: &str = ".projet";

/// Un dossier dont les sous-dossiers directs sont des projets. Identifié par son chemin.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Workspace {
    pub(crate) name: String,
    pub(crate) path: String,
    /// Dernier projet ouvert dans ce workspace : le modal des tâches s'y rouvre.
    #[serde(default)]
    pub(crate) last_project: Option<String>,
}

/// `app_config_dir/workspaces.json` : rien n'est écrit dans les projets.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct WorkspaceConfig {
    pub(crate) workspaces: Vec<Workspace>,
    pub(crate) active_workspace: Option<String>,
    /// Sous-dossiers qui ne sont jamais des projets (en plus des dossiers cachés « .xxx »).
    pub(crate) ignored: Vec<String>,
}

impl Default for WorkspaceConfig {
    fn default() -> Self {
        Self {
            workspaces: Vec::new(),
            active_workspace: None,
            ignored: ["node_modules", "target", "dist"]
                .map(String::from)
                .to_vec(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Project {
    pub(crate) name: String,
    pub(crate) path: String,
    /// Dépôt Git : sinon une tâche « partagée » ne l'est avec personne.
    pub(crate) git: bool,
    pub(crate) icon: Option<String>,
}

/// `.projet` facultatif, en JSON (`{ "name": …, "icon": …, "ignore": true }`)
/// ou en TOML simple (`name = "…"` ligne par ligne).
#[derive(Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
struct Marker {
    name: Option<String>,
    icon: Option<String>,
    ignore: bool,
}

/* Logique */

fn load(file: &Path) -> Result<WorkspaceConfig, String> {
    match fs::read_to_string(file) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| {
            format!(
                "Fichier des workspaces illisible ({}) : {e}",
                file.display()
            )
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(WorkspaceConfig::default()),
        Err(e) => Err(format!("Lecture des workspaces impossible : {e}")),
    }
}

fn save(file: &Path, config: &WorkspaceConfig) -> Result<(), String> {
    let error =
        |e: &dyn std::fmt::Display| format!("Enregistrement des workspaces impossible : {e}");
    let dir = file
        .parent()
        .ok_or("Dossier de configuration introuvable.")?;
    fs::create_dir_all(dir).map_err(|e| error(&e))?;
    let text = serde_json::to_string_pretty(config).map_err(|e| error(&e))?;
    let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|e| error(&e))?;
    temp.write_all(text.as_bytes()).map_err(|e| error(&e))?;
    temp.persist(file).map(|_| ()).map_err(|e| error(&e.error))
}

/// Ajoute (ou réactive) le workspace `path` et en fait le workspace actif.
fn add(config: &mut WorkspaceConfig, path: &str) {
    if !config.workspaces.iter().any(|ws| same_path(&ws.path, path)) {
        let name = Path::new(path)
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string());
        config.workspaces.push(Workspace {
            name,
            path: path.to_string(),
            last_project: None,
        });
    }
    config.active_workspace = config
        .workspaces
        .iter()
        .find(|ws| same_path(&ws.path, path))
        .map(|ws| ws.path.clone());
}

/// Retire le workspace de la liste ; son dossier n'est pas touché.
fn remove(config: &mut WorkspaceConfig, path: &str) {
    config.workspaces.retain(|ws| !same_path(&ws.path, path));
    if config
        .active_workspace
        .as_deref()
        .is_some_and(|active| same_path(active, path))
    {
        config.active_workspace = config.workspaces.first().map(|ws| ws.path.clone());
    }
}

/// Windows : chemins comparés sans casse ni séparateur final.
fn same_path(a: &str, b: &str) -> bool {
    let normal = |path: &str| path.trim_end_matches(['\\', '/']).to_lowercase();
    normal(a) == normal(b)
}

/// Sous-dossiers directs de `dir` (un seul niveau : instantané même sur un gros workspace),
/// triés par nom affiché.
fn scan(dir: &Path, ignored: &[String]) -> Result<Vec<Project>, String> {
    let entries =
        fs::read_dir(dir).map_err(|e| format!("Lecture du workspace impossible : {e}"))?;
    let mut projects: Vec<Project> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| {
            let folder = entry.file_name().to_string_lossy().into_owned();
            if folder.starts_with('.')
                || ignored
                    .iter()
                    .any(|name| name.eq_ignore_ascii_case(&folder))
            {
                return None;
            }
            let path = entry.path();
            let marker = read_marker(&path.join(MARKER_FILE));
            if marker.ignore {
                return None;
            }
            Some(Project {
                name: marker
                    .name
                    .filter(|name| !name.trim().is_empty())
                    .unwrap_or(folder),
                git: path.join(".git").exists(),
                icon: marker.icon,
                path: path.to_string_lossy().into_owned(),
            })
        })
        .collect();
    projects.sort_by_key(|project| project.name.to_lowercase());
    Ok(projects)
}

/// Marqueur absent ou illisible : sans effet (il enrichit, il n'est jamais obligatoire).
fn read_marker(file: &Path) -> Marker {
    let Ok(text) = fs::read_to_string(file) else {
        return Marker::default();
    };
    if text.trim_start().starts_with('{') {
        return serde_json::from_str(&text).unwrap_or_default();
    }
    let mut marker = Marker::default();
    for line in text.lines() {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value
            .trim()
            .trim_matches(|c| c == '"' || c == '\'')
            .to_string();
        match key.trim() {
            "name" => marker.name = Some(value),
            "icon" => marker.icon = Some(value),
            "ignore" => marker.ignore = value == "true",
            _ => {}
        }
    }
    marker
}

/* Commandes IPC */

fn config_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join(CONFIG_FILE))
        .map_err(|e| format!("Dossier de configuration introuvable : {e}"))
}

/// Applique `change` à la configuration enregistrée et renvoie le résultat.
fn edit(
    app: &tauri::AppHandle,
    change: impl FnOnce(&mut WorkspaceConfig) -> Result<(), String>,
) -> Result<WorkspaceConfig, String> {
    let file = config_file(app)?;
    let mut config = load(&file)?;
    change(&mut config)?;
    save(&file, &config)?;
    Ok(config)
}

/// Chemin validé tel quel (pas sa forme \\?\ canonique) : affiché, et donné aux terminaux.
fn checked_dir(path: String) -> Result<String, String> {
    if !crate::resolve_local_path(path.clone())?.is_dir() {
        return Err("Un workspace doit être un dossier.".into());
    }
    Ok(path.trim_end_matches(['\\', '/']).to_string())
}

#[tauri::command]
pub(crate) fn get_workspaces(app: tauri::AppHandle) -> Result<WorkspaceConfig, String> {
    load(&config_file(&app)?)
}

/// Ajoute un dossier existant, ou le crée d'abord (`create`) : son parent doit exister.
#[tauri::command]
pub(crate) fn add_workspace(
    app: tauri::AppHandle,
    path: String,
    create: bool,
) -> Result<WorkspaceConfig, String> {
    if create {
        let requested = Path::new(&path);
        let parent = requested
            .parent()
            .ok_or("Choisis le dossier qui contiendra le workspace.")?;
        crate::resolve_local_path(parent.to_string_lossy().into_owned())?;
        let name = requested.file_name().ok_or("Nom de workspace invalide.")?;
        fs::create_dir(parent.join(name))
            .map_err(|e| format!("Création du workspace impossible : {e}"))?;
    }
    let path = checked_dir(path)?;
    edit(&app, |config| {
        add(config, &path);
        Ok(())
    })
}

#[tauri::command]
pub(crate) fn remove_workspace(
    app: tauri::AppHandle,
    path: String,
) -> Result<WorkspaceConfig, String> {
    edit(&app, |config| {
        remove(config, &path);
        Ok(())
    })
}

#[tauri::command]
pub(crate) fn set_active_workspace(
    app: tauri::AppHandle,
    path: String,
) -> Result<WorkspaceConfig, String> {
    edit(&app, |config| {
        if !config
            .workspaces
            .iter()
            .any(|ws| same_path(&ws.path, &path))
        {
            return Err("Workspace inconnu : ajoute-le d'abord.".into());
        }
        add(config, &path);
        Ok(())
    })
}

/// Mémorise le dernier projet ouvert du workspace actif.
#[tauri::command]
pub(crate) fn set_last_project(
    app: tauri::AppHandle,
    project: String,
) -> Result<WorkspaceConfig, String> {
    edit(&app, |config| {
        let active = config.active_workspace.clone();
        if let Some(ws) = config.workspaces.iter_mut().find(|ws| {
            active
                .as_deref()
                .is_some_and(|active| same_path(&ws.path, active))
        }) {
            ws.last_project = Some(project);
        }
        Ok(())
    })
}

/// Thread dédié : un workspace sur un disque lent ne fige pas l'interface.
#[tauri::command]
pub(crate) async fn list_workspace_projects(
    app: tauri::AppHandle,
    path: String,
) -> Result<Vec<Project>, String> {
    let path = checked_dir(path)?;
    let ignored = load(&config_file(&app)?)?.ignored;
    tauri::async_runtime::spawn_blocking(move || scan(Path::new(&path), &ignored))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projects_are_the_direct_subfolders_minus_ignored_ones() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["api", "web", ".cache", "node_modules", "secret"] {
            fs::create_dir(dir.path().join(name)).unwrap();
        }
        fs::create_dir_all(dir.path().join("api").join(".git")).unwrap();
        fs::create_dir_all(dir.path().join("api").join("nested")).unwrap();
        fs::write(
            dir.path().join("web").join(MARKER_FILE),
            "name = \"Site\"\nicon = \"🌐\"\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("secret").join(MARKER_FILE),
            r#"{ "ignore": true }"#,
        )
        .unwrap();
        fs::write(dir.path().join("notes.md"), "pas un dossier").unwrap();

        let projects = scan(dir.path(), &WorkspaceConfig::default().ignored).unwrap();

        let names: Vec<_> = projects.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(names, ["api", "Site"]);
        assert!(projects[0].git);
        assert!(!projects[1].git);
        assert_eq!(projects[1].icon.as_deref(), Some("🌐"));
    }

    #[test]
    fn config_round_trips_and_removing_keeps_a_valid_active_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("conf").join(CONFIG_FILE);
        let mut config = load(&file).unwrap();
        assert!(config.workspaces.is_empty());

        add(&mut config, r"C:\dev");
        add(&mut config, r"C:\work");
        add(&mut config, r"c:\DEV\");
        assert_eq!(config.workspaces.len(), 2);
        assert_eq!(config.active_workspace.as_deref(), Some(r"C:\dev"));

        remove(&mut config, r"C:\dev");
        assert_eq!(config.active_workspace.as_deref(), Some(r"C:\work"));

        save(&file, &config).unwrap();
        assert_eq!(load(&file).unwrap(), config);
    }
}
