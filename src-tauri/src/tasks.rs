use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::hash::{BuildHasher, Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const MATRIX_DIR: &str = ".matrix";
const SHARED_DIR: &str = "tasks";
const PRIVATE_DIR: &str = "private";
const ARCHIVE_DIR: &str = "archive";
const MAX_TITLE_CHARS: usize = 200;
const MAX_BODY_BYTES: usize = 64 * 1024;
const MAX_TAGS: usize = 20;
const MAX_TAG_CHARS: usize = 40;
const ID_ALPHABET: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";

/// Les quatre dossiers de tâches : (visibilité, archivée).
const PLACES: [(Visibility, bool); 4] = [
    (Visibility::Shared, false),
    (Visibility::Private, false),
    (Visibility::Shared, true),
    (Visibility::Private, true),
];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Status {
    #[default]
    Todo,
    Done,
}

/// Ordre de déclaration = ordre d'affichage : la plus urgente d'abord.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Priority {
    High,
    #[default]
    Medium,
    Low,
}

/// Déduite du dossier du fichier, jamais écrite dedans : une seule source de vérité.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Visibility {
    #[default]
    Shared,
    Private,
}

/// Filtre de statut du modal : « À faire », « Tout » (hors archives) ou « Archivées ».
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum StatusView {
    #[default]
    Todo,
    All,
    Archived,
}

impl Status {
    fn as_str(self) -> &'static str {
        match self {
            Status::Todo => "todo",
            Status::Done => "done",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value {
            "todo" => Some(Status::Todo),
            "done" => Some(Status::Done),
            _ => None,
        }
    }
}

impl Priority {
    fn as_str(self) -> &'static str {
        match self {
            Priority::High => "high",
            Priority::Medium => "medium",
            Priority::Low => "low",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value {
            "high" => Some(Priority::High),
            "medium" => Some(Priority::Medium),
            "low" => Some(Priority::Low),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Task {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) status: Status,
    pub(crate) priority: Priority,
    pub(crate) visibility: Visibility,
    pub(crate) archived: bool,
    pub(crate) tags: Vec<String>,
    /// Horodatages UTC ISO 8601 à la milliseconde : l'ordre alphabétique est l'ordre chronologique.
    pub(crate) created: String,
    pub(crate) updated: String,
    pub(crate) body: String,
    /// Chemin relatif au projet, séparateurs `/` : à donner tel quel à Claude.
    pub(crate) file: String,
    /// Empreinte du fichier lu : une modification passe seulement si le disque n'a pas changé depuis.
    pub(crate) revision: String,
    /// Fichier illisible, mal formé ou id en double : la tâche s'affiche avec ⚠️ et ne peut être que supprimée.
    pub(crate) problem: Option<String>,
    /// Lignes d'en-tête inconnues (ajoutées par Claude ou à la main), réécrites telles quelles.
    #[serde(skip)]
    extra: Vec<String>,
    #[serde(skip)]
    path: PathBuf,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NewTask {
    pub(crate) title: String,
    #[serde(default)]
    pub(crate) priority: Priority,
    #[serde(default)]
    pub(crate) visibility: Visibility,
    #[serde(default)]
    pub(crate) tags: Vec<String>,
    #[serde(default)]
    pub(crate) body: String,
}

/// Champs à changer ; `None` = inchangé. Archiver = `archived: Some(true)`.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TaskPatch {
    pub(crate) title: Option<String>,
    pub(crate) status: Option<Status>,
    pub(crate) priority: Option<Priority>,
    pub(crate) visibility: Option<Visibility>,
    pub(crate) archived: Option<bool>,
    pub(crate) tags: Option<Vec<String>>,
    pub(crate) body: Option<String>,
}

/// Tâche supprimée : de quoi la remettre à l'identique (annulation).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Removed {
    pub(crate) file: String,
    /// `None` si le fichier était illisible : la suppression ne s'annule pas.
    pub(crate) text: Option<String>,
}

/* Interface du module */

/// Toutes les tâches du projet : à faire avant terminées, puis priorité, puis la plus ancienne d'abord.
/// Deux fichiers au même id sont marqués ⚠️ tous les deux.
pub(crate) fn list(project: &Path, include_archived: bool) -> Result<Vec<Task>, String> {
    let mut tasks = Vec::new();
    for (visibility, archived) in PLACES {
        if archived && !include_archived {
            continue;
        }
        tasks.extend(read_dir_tasks(project, visibility, archived)?);
    }
    tasks.sort_by(|a, b| {
        a.status
            .cmp(&b.status)
            .then(a.priority.cmp(&b.priority))
            .then_with(|| a.created.cmp(&b.created))
            .then_with(|| a.id.cmp(&b.id))
    });

    let mut counts = HashMap::new();
    for task in &tasks {
        *counts.entry(task.id.clone()).or_insert(0) += 1;
    }
    for task in &mut tasks {
        if counts[&task.id] > 1 && task.problem.is_none() {
            task.problem = Some(format!(
                "Id « {} » en double : change l'id de l'un des fichiers.",
                task.id
            ));
        }
    }
    Ok(tasks)
}

/// Tâches affichées par le modal, selon ses deux filtres (statut, visibilité).
pub(crate) fn view(
    project: &Path,
    status: StatusView,
    visibility: Option<Visibility>,
) -> Result<Vec<Task>, String> {
    Ok(list(project, true)?
        .into_iter()
        .filter(|task| match status {
            StatusView::Todo => !task.archived && task.status == Status::Todo,
            StatusView::All => !task.archived,
            StatusView::Archived => task.archived,
        })
        .filter(|task| visibility.is_none_or(|visibility| task.visibility == visibility))
        .collect())
}

pub(crate) fn create(project: &Path, new: NewTask) -> Result<Task, String> {
    let title = clean_title(&new.title)?;
    let body = clean_body(&new.body)?;
    let tags = clean_tags(&new.tags)?;
    let taken: HashSet<String> = list(project, true)?
        .into_iter()
        .map(|task| task.id)
        .collect();
    let now = now();
    let mut task = Task {
        id: fresh_id(&taken),
        title,
        priority: new.priority,
        visibility: new.visibility,
        tags,
        created: now.clone(),
        updated: now,
        body,
        ..Task::default()
    };

    let path = ensure_dir(project, task.visibility, false)?.join(file_name(&task));
    let text = render(&task);
    write_atomic(&path, &text, false)?;
    task.revision = revision_of(&text);
    task.file = relative(project, &path);
    task.path = path;
    Ok(task)
}

/// Applique `patch` si le fichier n'a pas changé depuis la lecture qui a donné `revision`.
/// Changer la visibilité ou l'archivage déplace le fichier dans le bon dossier.
pub(crate) fn update(
    project: &Path,
    id: &str,
    revision: &str,
    patch: TaskPatch,
) -> Result<Task, String> {
    let current = find(project, id)?;
    if let Some(problem) = &current.problem {
        return Err(format!(
            "Tâche illisible, corrige d'abord son fichier : {problem}"
        ));
    }
    if current.revision != revision {
        return Err("Conflit : la tâche a changé sur disque depuis son affichage.".into());
    }

    let mut next = current.clone();
    if let Some(title) = patch.title {
        next.title = clean_title(&title)?;
    }
    if let Some(body) = patch.body {
        next.body = clean_body(&body)?;
    }
    if let Some(tags) = patch.tags {
        next.tags = clean_tags(&tags)?;
    }
    next.status = patch.status.unwrap_or(next.status);
    next.priority = patch.priority.unwrap_or(next.priority);
    next.visibility = patch.visibility.unwrap_or(next.visibility);
    next.archived = patch.archived.unwrap_or(next.archived);
    next.updated = now();

    let name = current
        .path
        .file_name()
        .ok_or("Nom de fichier de tâche invalide.")?
        .to_owned();
    let target = ensure_dir(project, next.visibility, next.archived)?.join(name);
    let text = render(&next);
    if target == current.path {
        write_atomic(&target, &text, true)?;
    } else {
        // Écrire la nouvelle place avant d'effacer l'ancienne : au pire un doublon, jamais une perte.
        write_atomic(&target, &text, false)?;
        fs::remove_file(&current.path)
            .map_err(|e| format!("Déplacement de la tâche inachevé : {e}"))?;
    }
    next.revision = revision_of(&text);
    next.file = relative(project, &target);
    next.path = target;
    Ok(next)
}

/// Supprime aussi une tâche illisible : c'est le seul moyen de s'en débarrasser depuis Matrix.
pub(crate) fn delete(project: &Path, id: &str) -> Result<Removed, String> {
    let task = find(project, id)?;
    let text = fs::read_to_string(&task.path).ok();
    fs::remove_file(&task.path).map_err(|e| format!("Suppression de la tâche impossible : {e}"))?;
    Ok(Removed {
        file: task.file,
        text,
    })
}

/// Annule une suppression : réécrit `text` à `file`, s'il désigne un dossier de tâches et n'existe plus.
pub(crate) fn restore(project: &Path, file: &str, text: &str) -> Result<(), String> {
    let path = project.join(file);
    let place = PLACES.into_iter().find(|&(visibility, archived)| {
        path.parent() == Some(&dir_of(project, visibility, archived))
    });
    let valid_name = path.extension().is_some_and(|ext| ext == "md");
    let Some((visibility, archived)) = place.filter(|_| valid_name) else {
        return Err("Seul un fichier de tâche peut être restauré.".into());
    };
    if text.len() > 2 * MAX_BODY_BYTES || text.contains('\0') {
        return Err("Tâche à restaurer invalide.".into());
    }
    ensure_dir(project, visibility, archived)?;
    write_atomic(&path, text, false)
}

const CLAUDE_FILE: &str = "CLAUDE.md";
const CLAUDE_HEADING: &str = "## Tâches (Matrix)";
const CLAUDE_INSTRUCTIONS: &str = r#"## Tâches (Matrix)

- Tâches actives : `.matrix/tasks/` (partagées, versionnées) et `.matrix/private/` (privées, ignorées par Git).
  Ignore les dossiers `archive/` sauf demande explicite.
- Un fichier Markdown par tâche, nommé `{id}-{slug-du-titre}.md` : un en-tête YAML, puis la description.

  ```markdown
  ---
  id: k3f9
  title: "Corriger le login OAuth"
  status: todo        # todo | done
  priority: high      # high | medium | low
  tags: [auth, bug]
  created: 2026-12-10T14:32:00.000Z
  updated: 2026-12-10T14:32:00.000Z
  ---
  Le token n'est pas rafraîchi après expiration.
  ```

- Nouvelle tâche : id de 4 caractères `[a-z0-9]` absent de tous ces dossiers, dates ISO 8601 en UTC,
  tâche partagée sauf si l'on te demande une tâche privée.
- À chaque modification, mets à jour `updated`. Tâche terminée : passe `status` à `done`.
- Ne supprime jamais un fichier de tâche ; ne le déplace dans `archive/` que sur demande.
"#;

/// Ajoute au `CLAUDE.md` du projet (créé au besoin) la convention des tâches.
/// `false` si elle y est déjà.
pub(crate) fn add_claude_instructions(project: &Path) -> Result<bool, String> {
    let file = project.join(CLAUDE_FILE);
    let current = match fs::read_to_string(&file) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Lecture de {CLAUDE_FILE} impossible : {e}")),
    };
    if current.contains(CLAUDE_HEADING) {
        return Ok(false);
    }
    let separator = match current.trim_end() {
        "" => "",
        _ => "\n\n",
    };
    let text = format!("{}{separator}{CLAUDE_INSTRUCTIONS}", current.trim_end());
    write_atomic(&file, &text, true)?;
    Ok(true)
}

/* Commandes IPC (minces : validation du chemin, puis le module) */

#[tauri::command]
pub(crate) fn add_task_instructions(project: String) -> Result<bool, String> {
    add_claude_instructions(&project_dir(project)?)
}

fn project_dir(project: String) -> Result<PathBuf, String> {
    let dir = crate::resolve_local_path(project)?;
    if !dir.is_dir() {
        return Err("Le projet des tâches doit être un dossier.".into());
    }
    Ok(dir)
}

/// Thread dédié : des centaines de fichiers à lire ne figent pas l'interface.
#[tauri::command]
pub(crate) async fn list_tasks(
    project: String,
    status: StatusView,
    visibility: Option<Visibility>,
) -> Result<Vec<Task>, String> {
    let project = project_dir(project)?;
    tauri::async_runtime::spawn_blocking(move || view(&project, status, visibility))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) fn create_task(project: String, task: NewTask) -> Result<Task, String> {
    create(&project_dir(project)?, task)
}

#[tauri::command]
pub(crate) fn update_task(
    project: String,
    id: String,
    revision: String,
    patch: TaskPatch,
) -> Result<Task, String> {
    update(&project_dir(project)?, &id, &revision, patch)
}

#[tauri::command]
pub(crate) fn delete_task(project: String, id: String) -> Result<Removed, String> {
    delete(&project_dir(project)?, &id)
}

#[tauri::command]
pub(crate) fn restore_task(project: String, file: String, text: String) -> Result<(), String> {
    restore(&project_dir(project)?, &file, &text)
}

/// Surveillance du dossier `.matrix` du projet affiché ; la suivante remplace la précédente.
#[derive(Default)]
pub(crate) struct TaskWatch(Mutex<Option<notify::RecommendedWatcher>>);

/// Message `null` sur `on_change` après chaque rafale de changements des tâches
/// (Claude, un éditeur, Matrix lui-même) : le modal se relit.
#[tauri::command]
pub(crate) fn watch_tasks(
    project: String,
    on_change: tauri::ipc::Channel<()>,
    state: tauri::State<TaskWatch>,
) -> Result<(), String> {
    let dir = project_dir(project)?.join(MATRIX_DIR);
    // Créé pour pouvoir le surveiller : vide, il n'apparaît pas dans `git status`.
    fs::create_dir_all(&dir).map_err(|e| format!("Surveillance des tâches impossible : {e}"))?;
    let watcher = crate::watcher::watch_tree(&dir, move || on_change.send(()).is_ok())?;
    let mut current = state
        .0
        .lock()
        .map_err(|_| "Surveillance des tâches indisponible.".to_string())?;
    *current = Some(watcher);
    Ok(())
}

/// Arrête la surveillance (modal fermé).
#[tauri::command]
pub(crate) fn unwatch_tasks(state: tauri::State<TaskWatch>) -> Result<(), String> {
    let mut current = state
        .0
        .lock()
        .map_err(|_| "Surveillance des tâches indisponible.".to_string())?;
    *current = None;
    Ok(())
}

/* Dossiers et fichiers */

/// `.matrix/tasks/` (partagées) ou `.matrix/private/` (privées), plus `archive/` au besoin.
fn dir_of(project: &Path, visibility: Visibility, archived: bool) -> PathBuf {
    let mut dir = project.join(MATRIX_DIR);
    dir.push(match visibility {
        Visibility::Shared => SHARED_DIR,
        Visibility::Private => PRIVATE_DIR,
    });
    if archived {
        dir.push(ARCHIVE_DIR);
    }
    dir
}

/// Crée le dossier au besoin ; le dossier privé reçoit un `.gitignore` « * »
/// (rien à modifier dans le `.gitignore` du projet).
fn ensure_dir(project: &Path, visibility: Visibility, archived: bool) -> Result<PathBuf, String> {
    let dir = dir_of(project, visibility, archived);
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Création du dossier des tâches impossible : {e}"))?;
    if visibility == Visibility::Private {
        let ignore = dir_of(project, Visibility::Private, false).join(".gitignore");
        if !ignore.exists() {
            fs::write(&ignore, "*\n")
                .map_err(|e| format!("Impossible de rendre les tâches privées : {e}"))?;
        }
    }
    Ok(dir)
}

fn read_dir_tasks(
    project: &Path,
    visibility: Visibility,
    archived: bool,
) -> Result<Vec<Task>, String> {
    let entries = match fs::read_dir(dir_of(project, visibility, archived)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("Lecture des tâches impossible : {e}")),
    };
    Ok(entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_file() && path.extension().is_some_and(|ext| ext == "md"))
        .map(|path| load(project, path, visibility, archived))
        .collect())
}

/// La tâche `id`, refusée si deux fichiers la revendiquent (on ne sait pas lequel modifier).
fn find(project: &Path, id: &str) -> Result<Task, String> {
    let mut found = Vec::new();
    for (visibility, archived) in PLACES {
        found.extend(
            read_dir_tasks(project, visibility, archived)?
                .into_iter()
                .filter(|task| task.id == id),
        );
    }
    match found.len() {
        0 => Err(format!(
            "Tâche « {id} » introuvable : supprimée ou déplacée ?"
        )),
        1 => Ok(found.remove(0)),
        _ => Err(format!(
            "Id « {id} » en double : change l'id de l'un des fichiers."
        )),
    }
}

fn load(project: &Path, path: PathBuf, visibility: Visibility, archived: bool) -> Task {
    let (parsed, revision) = match crate::editor::read_text_file(&path) {
        Ok(text) => (parse(&text), revision_of(&text)),
        Err(problem) => (Err(problem), String::new()),
    };
    let mut task = parsed.unwrap_or_else(|problem| broken(&path, problem));
    // Tâche écrite sans dates (par Claude, à la main) : la date du fichier en tient lieu.
    if task.created.is_empty() {
        task.created = modified_at(&path);
    }
    if task.updated.is_empty() {
        task.updated = task.created.clone();
    }
    task.visibility = visibility;
    task.archived = archived;
    task.revision = revision;
    task.file = relative(project, &path);
    task.path = path;
    task
}

/// Tâche de remplacement d'un fichier illisible : identifiée par le début de son nom.
fn broken(path: &Path, problem: String) -> Task {
    let stem = path
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    Task {
        id: stem.split('-').next().unwrap_or_default().to_string(),
        title: stem,
        problem: Some(problem),
        ..Task::default()
    }
}

/// Écrit dans un fichier temporaire du même dossier puis le renomme : jamais de tâche à moitié écrite.
fn write_atomic(path: &Path, text: &str, overwrite: bool) -> Result<(), String> {
    let error = |e: &dyn std::fmt::Display| format!("Écriture de la tâche impossible : {e}");
    let dir = path.parent().ok_or("Dossier des tâches introuvable.")?;
    let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|e| error(&e))?;
    temp.write_all(text.as_bytes()).map_err(|e| error(&e))?;
    temp.as_file().sync_all().map_err(|e| error(&e))?;
    let persisted = if overwrite {
        temp.persist(path)
    } else {
        temp.persist_noclobber(path)
    };
    persisted.map(|_| ()).map_err(|e| error(&e.error))
}

fn relative(project: &Path, path: &Path) -> String {
    path.strip_prefix(project)
        .unwrap_or(path)
        .components()
        .map(|part| part.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

fn modified_at(path: &Path) -> String {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|elapsed| format_utc(elapsed.as_millis() as u64))
        .unwrap_or_default()
}

/* Format du fichier */

/// En-tête façon YAML (sous-ensemble « clé: valeur ») puis la description en Markdown.
fn parse(text: &str) -> Result<Task, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines();
    if lines.next().map(str::trim_end) != Some("---") {
        return Err("La première ligne doit être « --- » (en-tête de la tâche).".into());
    }

    let mut task = Task::default();
    let (mut id, mut title, mut closed) = (None, None, false);
    // Vrai juste après « tags: » sans valeur : suivent des lignes « - tag ».
    let mut tag_list = false;
    for line in lines.by_ref() {
        if line.trim_end() == "---" {
            closed = true;
            break;
        }
        let indented = line.starts_with([' ', '\t']);
        if let Some(tag) = line
            .trim()
            .strip_prefix('-')
            .filter(|_| tag_list && indented)
        {
            task.tags.push(tag_of(&unquote(tag.trim())?)?);
            continue;
        }
        tag_list = false;
        // Ligne indentée (liste, objet) ou sans « : » : inconnue, conservée telle quelle.
        let Some((key, raw)) = line.split_once(':').filter(|_| !indented) else {
            task.extra.push(line.to_string());
            continue;
        };
        if key.trim() == "tags" {
            tag_list = raw.trim().is_empty();
            task.tags = parse_tags(raw.trim())?;
            continue;
        }
        let value = unquote(raw.trim())?;
        match key.trim() {
            "id" => id = Some(value),
            "title" => title = Some(value),
            "status" => {
                task.status = Status::parse(&value)
                    .ok_or_else(|| format!("Statut inconnu « {value} » : todo ou done."))?;
            }
            "priority" => {
                task.priority = Priority::parse(&value).ok_or_else(|| {
                    format!("Priorité inconnue « {value} » : high, medium ou low.")
                })?;
            }
            "created" => task.created = value,
            "updated" => task.updated = value,
            _ => task.extra.push(line.to_string()),
        }
    }
    if !closed {
        return Err("En-tête jamais fermé par une ligne « --- ».".into());
    }

    task.id = id.filter(|id| valid_id(id)).ok_or(
        "Champ « id » manquant ou invalide (lettres, chiffres, - ou _, 32 caractères au plus).",
    )?;
    task.title = title
        .filter(|title| !title.trim().is_empty())
        .ok_or("Champ « title » manquant ou vide.")?;
    let body = lines.collect::<Vec<_>>().join("\n");
    task.body = body.trim_start_matches('\n').trim_end().to_string();
    Ok(task)
}

/// `[auth, bug]`, `auth` ou rien (liste en lignes « - tag » à suivre).
fn parse_tags(raw: &str) -> Result<Vec<String>, String> {
    let raw = raw.split(" #").next().unwrap_or_default().trim();
    let inner = raw
        .strip_prefix('[')
        .map(|rest| {
            rest.strip_suffix(']')
                .ok_or("Liste de tags non fermée par « ] ».")
        })
        .transpose()?
        .unwrap_or(raw);
    inner
        .split(',')
        .map(str::trim)
        .filter(|tag| !tag.is_empty())
        .map(|tag| tag_of(&unquote(tag)?))
        .collect()
}

fn tag_of(raw: &str) -> Result<String, String> {
    let tag = raw.trim().trim_start_matches('#');
    let valid = !tag.is_empty()
        && tag.chars().count() <= MAX_TAG_CHARS
        && tag
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '/' | '.'));
    if !valid {
        return Err(format!(
            "Tag invalide « {raw} » : lettres, chiffres, - _ / ou . ({MAX_TAG_CHARS} caractères au plus)."
        ));
    }
    Ok(tag.to_string())
}

fn render(task: &Task) -> String {
    let mut text = format!(
        "---\nid: {}\ntitle: {}\nstatus: {}\npriority: {}\n",
        task.id,
        quote(&task.title),
        task.status.as_str(),
        task.priority.as_str(),
    );
    if !task.tags.is_empty() {
        text.push_str(&format!("tags: [{}]\n", task.tags.join(", ")));
    }
    text.push_str(&format!(
        "created: {}\nupdated: {}\n",
        task.created, task.updated
    ));
    for line in &task.extra {
        text.push_str(line);
        text.push('\n');
    }
    text.push_str("---\n");
    if !task.body.is_empty() {
        text.push('\n');
        text.push_str(&task.body);
        text.push('\n');
    }
    text
}

/// Chaîne JSON = scalaire YAML entre guillemets valide : un titre avec « : » ou « # » reste lisible.
fn quote(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".into())
}

fn unquote(value: &str) -> Result<String, String> {
    if value.starts_with('"') {
        return serde_json::from_str(value)
            .map_err(|_| format!("Valeur entre guillemets mal formée : {value}"));
    }
    if let Some(inner) = value
        .strip_prefix('\'')
        .and_then(|value| value.strip_suffix('\''))
    {
        return Ok(inner.replace("''", "'"));
    }
    // Comme en YAML : « # » précédé d'un espace commence un commentaire.
    Ok(value
        .split(" #")
        .next()
        .unwrap_or_default()
        .trim()
        .to_string())
}

fn clean_title(title: &str) -> Result<String, String> {
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() {
        return Err("Une tâche a besoin d'un titre.".into());
    }
    if title.chars().count() > MAX_TITLE_CHARS {
        return Err(format!(
            "Titre trop long : {MAX_TITLE_CHARS} caractères au plus."
        ));
    }
    Ok(title)
}

fn clean_body(body: &str) -> Result<String, String> {
    if body.len() > MAX_BODY_BYTES || body.contains('\0') {
        return Err("Description trop longue (64 Kio au plus) ou invalide.".into());
    }
    Ok(body
        .replace("\r\n", "\n")
        .trim_start_matches('\n')
        .trim_end()
        .to_string())
}

/// Tags valides, sans doublon, dans l'ordre donné.
fn clean_tags(tags: &[String]) -> Result<Vec<String>, String> {
    let mut clean: Vec<String> = Vec::new();
    for tag in tags {
        let tag = tag_of(tag)?;
        if !clean.contains(&tag) {
            clean.push(tag);
        }
    }
    if clean.len() > MAX_TAGS {
        return Err(format!("{MAX_TAGS} tags au plus."));
    }
    Ok(clean)
}

fn valid_id(id: &str) -> bool {
    (1..=32).contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

/// 4 caractères aléatoires en base 36 (1,6 million de possibilités), sans collision avec `taken`.
/// Aléatoire plutôt que numéroté : deux créateurs simultanés (toi et Claude) ne prennent pas le même.
fn fresh_id(taken: &HashSet<String>) -> String {
    loop {
        let mut seed = std::collections::hash_map::RandomState::new().hash_one(SystemTime::now());
        let id: String = (0..4)
            .map(|_| {
                let char = ID_ALPHABET[(seed % 36) as usize] as char;
                seed /= 36;
                char
            })
            .collect();
        if !taken.contains(&id) {
            return id;
        }
    }
}

/// `k3f9-corriger-le-login.md` : l'id d'abord (tri et recherche), puis un rappel du titre.
fn file_name(task: &Task) -> String {
    let mut slug = String::new();
    for char in task
        .title
        .chars()
        .flat_map(char::to_lowercase)
        .map(fold_accent)
    {
        if slug.len() >= 40 {
            break;
        }
        if char.is_ascii_alphanumeric() {
            slug.push(char);
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let slug = slug.trim_end_matches('-');
    if slug.is_empty() {
        format!("{}.md", task.id)
    } else {
        format!("{}-{slug}.md", task.id)
    }
}

fn fold_accent(char: char) -> char {
    match char {
        'à' | 'â' | 'ä' => 'a',
        'ç' => 'c',
        'é' | 'è' | 'ê' | 'ë' => 'e',
        'î' | 'ï' => 'i',
        'ô' | 'ö' => 'o',
        'ù' | 'û' | 'ü' => 'u',
        'ÿ' => 'y',
        other => other,
    }
}

/// Empreinte du contenu (SipHash à clés fixes : stable d'une lecture à l'autre).
fn revision_of(text: &str) -> String {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    text.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

/* Dates (sans dépendance : quelques lignes suffisent) */

fn now() -> String {
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0);
    format_utc(elapsed)
}

/// Millisecondes depuis 1970 → « 2026-12-11T09:30:00.000Z ».
fn format_utc(millis: u64) -> String {
    let secs = millis / 1000;
    let (year, month, day) = civil_from_days((secs / 86_400) as i64);
    let rest = secs % 86_400;
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60,
        millis % 1000
    )
}

/// Jours depuis 1970 → (année, mois, jour), algorithme de Howard Hinnant.
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new_task(title: &str, visibility: Visibility) -> NewTask {
        NewTask {
            title: title.into(),
            priority: Priority::Medium,
            visibility,
            tags: Vec::new(),
            body: String::new(),
        }
    }

    /// Tâche écrite à la main (ou par Claude) dans le dossier partagé.
    fn write_by_hand(project: &Path, name: &str, text: &str) -> PathBuf {
        let dir = dir_of(project, Visibility::Shared, false);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        fs::write(&path, text).unwrap();
        path
    }

    fn ids(tasks: Vec<Task>) -> Vec<String> {
        tasks.into_iter().map(|task| task.id).collect()
    }

    #[test]
    fn a_created_task_is_a_readable_markdown_file() {
        let dir = tempfile::tempdir().unwrap();
        let mut new = new_task("Corriger le login : OAuth #12", Visibility::Shared);
        new.body = "Le token expire.\n\n- [ ] Test".into();
        new.tags = vec!["#auth".into(), "bug".into(), "auth".into()];

        let task = create(dir.path(), new).unwrap();
        let text = fs::read_to_string(dir.path().join(&task.file)).unwrap();

        assert!(task.file.starts_with(".matrix/tasks/"));
        assert!(text.contains("title: \"Corriger le login : OAuth #12\""));
        assert!(text.contains("status: todo"));
        assert!(text.contains("tags: [auth, bug]\n"));
        assert_eq!(list(dir.path(), false).unwrap(), vec![task]);
    }

    #[test]
    fn private_tasks_are_ignored_by_git_but_shared_ones_are_not() {
        let dir = tempfile::tempdir().unwrap();
        let repo = git2::Repository::init(dir.path()).unwrap();

        let private = create(dir.path(), new_task("Secret", Visibility::Private)).unwrap();
        let shared = create(dir.path(), new_task("Publique", Visibility::Shared)).unwrap();

        assert!(private.file.starts_with(".matrix/private/"));
        assert!(repo.is_path_ignored(Path::new(&private.file)).unwrap());
        assert!(!repo.is_path_ignored(Path::new(&shared.file)).unwrap());
    }

    #[test]
    fn lists_by_priority_then_oldest_first_and_done_last() {
        let dir = tempfile::tempdir().unwrap();
        let task = |id: &str, status: &str, priority: &str, created: &str| {
            format!(
                "---\nid: {id}\ntitle: {id}\nstatus: {status}\npriority: {priority}\ncreated: {created}\n---\n"
            )
        };
        write_by_hand(
            dir.path(),
            "a.md",
            &task("lowold", "todo", "low", "2026-01-01"),
        );
        write_by_hand(
            dir.path(),
            "b.md",
            &task("highnew", "todo", "high", "2026-06-01"),
        );
        write_by_hand(
            dir.path(),
            "c.md",
            &task("highold", "todo", "high", "2026-02-01"),
        );
        write_by_hand(
            dir.path(),
            "d.md",
            &task("donehigh", "done", "high", "2025-01-01"),
        );

        let all = ids(list(dir.path(), false).unwrap());

        assert_eq!(all, ["highold", "highnew", "lowold", "donehigh"]);
    }

    #[test]
    fn filters_by_status_view_and_visibility() {
        let dir = tempfile::tempdir().unwrap();
        let shared = create(dir.path(), new_task("Partagée", Visibility::Shared)).unwrap();
        let private = create(dir.path(), new_task("Privée", Visibility::Private)).unwrap();
        let done = create(dir.path(), new_task("Finie", Visibility::Shared)).unwrap();
        let done_patch = TaskPatch {
            status: Some(Status::Done),
            ..TaskPatch::default()
        };
        update(dir.path(), &done.id, &done.revision, done_patch).unwrap();
        let old = create(dir.path(), new_task("Vieille", Visibility::Shared)).unwrap();
        let archive = TaskPatch {
            archived: Some(true),
            ..TaskPatch::default()
        };
        update(dir.path(), &old.id, &old.revision, archive).unwrap();

        let todo = view(dir.path(), StatusView::Todo, None).unwrap();
        let mut todo_ids = ids(todo);
        todo_ids.sort();
        let mut expected = vec![shared.id.clone(), private.id.clone()];
        expected.sort();
        assert_eq!(todo_ids, expected);
        assert_eq!(view(dir.path(), StatusView::All, None).unwrap().len(), 3);
        assert_eq!(
            ids(view(dir.path(), StatusView::Archived, None).unwrap()),
            [old.id]
        );
        assert_eq!(
            ids(view(dir.path(), StatusView::Todo, Some(Visibility::Private)).unwrap()),
            [private.id]
        );
    }

    #[test]
    fn archiving_moves_the_file_out_of_the_default_list() {
        let dir = tempfile::tempdir().unwrap();
        let task = create(dir.path(), new_task("Ranger", Visibility::Shared)).unwrap();
        let patch = TaskPatch {
            archived: Some(true),
            ..TaskPatch::default()
        };

        let archived = update(dir.path(), &task.id, &task.revision, patch).unwrap();

        assert!(archived.file.starts_with(".matrix/tasks/archive/"));
        assert!(!dir.path().join(&task.file).exists());
        assert!(list(dir.path(), false).unwrap().is_empty());
        assert_eq!(list(dir.path(), true).unwrap(), vec![archived]);
    }

    #[test]
    fn making_a_task_private_moves_it_to_the_private_folder() {
        let dir = tempfile::tempdir().unwrap();
        let task = create(dir.path(), new_task("Perso", Visibility::Shared)).unwrap();
        let patch = TaskPatch {
            visibility: Some(Visibility::Private),
            ..TaskPatch::default()
        };

        let moved = update(dir.path(), &task.id, &task.revision, patch).unwrap();

        assert!(moved.file.starts_with(".matrix/private/"));
        assert_eq!(moved.id, task.id);
        assert!(dir.path().join(".matrix/private/.gitignore").exists());
    }

    #[test]
    fn refuses_to_overwrite_a_change_made_by_claude() {
        let dir = tempfile::tempdir().unwrap();
        let task = create(dir.path(), new_task("Partagée", Visibility::Shared)).unwrap();
        let path = dir.path().join(&task.file);

        // Claude complète la description sans toucher à « updated ».
        let edited = fs::read_to_string(&path).unwrap() + "\nNote de Claude.\n";
        fs::write(&path, edited).unwrap();
        let patch = TaskPatch {
            status: Some(Status::Done),
            ..TaskPatch::default()
        };

        let error = update(dir.path(), &task.id, &task.revision, patch).unwrap_err();

        assert!(error.contains("Conflit"));
        assert!(
            fs::read_to_string(&path)
                .unwrap()
                .contains("Note de Claude.")
        );
    }

    #[test]
    fn keeps_unknown_header_lines_written_by_claude() {
        let dir = tempfile::tempdir().unwrap();
        write_by_hand(
            dir.path(),
            "ab12.md",
            "---\nid: ab12\ntitle: Avec liens\nlinks:\n  - https://exemple.fr\nstatus: todo\ntags:\n  - auth\n  - \"bug\"\n---\nCorps\n",
        );
        let task = list(dir.path(), false).unwrap().remove(0);
        assert_eq!(task.tags, ["auth", "bug"]);
        let patch = TaskPatch {
            status: Some(Status::Done),
            ..TaskPatch::default()
        };

        let done = update(dir.path(), &task.id, &task.revision, patch).unwrap();
        let text = fs::read_to_string(dir.path().join(&done.file)).unwrap();

        assert!(text.contains("links:\n  - https://exemple.fr\n"));
        assert!(text.contains("tags: [auth, bug]\n"));
        assert!(text.contains("status: done"));
        assert_eq!(done.body, "Corps");
    }

    #[test]
    fn reads_quoted_values_and_yaml_comments() {
        let dir = tempfile::tempdir().unwrap();
        write_by_hand(
            dir.path(),
            "q1.md",
            "---\nid: q1\ntitle: 'L''erreur 500'\nstatus: done   # terminé\npriority: \"high\"\ntags: [a, 'b'] # deux\n---\n",
        );

        let task = list(dir.path(), false).unwrap().remove(0);

        assert_eq!(task.title, "L'erreur 500");
        assert_eq!(task.status, Status::Done);
        assert_eq!(task.priority, Priority::High);
        assert_eq!(task.tags, ["a", "b"]);
        assert!(
            !task.created.is_empty(),
            "date du fichier à défaut de « created »"
        );
    }

    #[test]
    fn a_malformed_file_is_listed_with_its_problem_and_can_be_deleted() {
        let dir = tempfile::tempdir().unwrap();
        write_by_hand(dir.path(), "zz99-cassee.md", "Pas d'en-tête ici.\n");
        write_by_hand(
            dir.path(),
            "zz98.md",
            "---\nid: zz98\ntitle: x\nstatus: doing\n---\n",
        );

        let tasks = list(dir.path(), false).unwrap();
        assert!(tasks.iter().all(|task| task.problem.is_some()));
        let broken = tasks.iter().find(|task| task.id == "zz99").unwrap();

        let patch = TaskPatch {
            status: Some(Status::Done),
            ..TaskPatch::default()
        };
        assert!(update(dir.path(), "zz99", &broken.revision, patch).is_err());
        delete(dir.path(), "zz99").unwrap();
        assert_eq!(list(dir.path(), false).unwrap().len(), 1);
    }

    #[test]
    fn duplicate_ids_are_flagged_and_left_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let text = "---\nid: dd11\ntitle: x\n---\n";
        write_by_hand(dir.path(), "dd11-a.md", text);
        write_by_hand(dir.path(), "dd11-b.md", text);

        let tasks = list(dir.path(), false).unwrap();

        assert!(tasks.iter().all(|task| task.problem.is_some()));
        assert!(delete(dir.path(), "dd11").is_err());
    }

    #[test]
    fn a_deleted_task_can_be_restored_identically() {
        let dir = tempfile::tempdir().unwrap();
        let task = create(dir.path(), new_task("Revenir", Visibility::Private)).unwrap();
        let before = fs::read_to_string(dir.path().join(&task.file)).unwrap();

        let removed = delete(dir.path(), &task.id).unwrap();
        restore(dir.path(), &removed.file, removed.text.as_deref().unwrap()).unwrap();

        assert_eq!(
            fs::read_to_string(dir.path().join(&task.file)).unwrap(),
            before
        );
        assert!(restore(dir.path(), "src/main.rs", "x").is_err());
        assert!(restore(dir.path(), ".matrix/tasks/../../evil.md", "x").is_err());
    }

    #[test]
    fn rejects_an_empty_title_and_invalid_tags() {
        let dir = tempfile::tempdir().unwrap();
        assert!(create(dir.path(), new_task("   ", Visibility::Shared)).is_err());
        let mut new = new_task("Tag", Visibility::Shared);
        new.tags = vec!["a, b".into()];
        assert!(create(dir.path(), new).is_err());
    }

    #[test]
    fn file_names_start_with_the_id_and_drop_accents() {
        let task = Task {
            id: "k3f9".into(),
            title: "Écrire l'aide : ça marche !".into(),
            ..Task::default()
        };
        assert_eq!(file_name(&task), "k3f9-ecrire-l-aide-ca-marche.md");
    }

    #[test]
    fn claude_instructions_are_appended_once() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(CLAUDE_FILE), "# Projet\n\nRègles.\n").unwrap();

        assert!(add_claude_instructions(dir.path()).unwrap());
        assert!(!add_claude_instructions(dir.path()).unwrap());

        let text = fs::read_to_string(dir.path().join(CLAUDE_FILE)).unwrap();
        assert!(text.starts_with("# Projet\n\nRègles.\n\n## Tâches (Matrix)"));
        assert_eq!(text.matches(CLAUDE_HEADING).count(), 1);
    }

    #[test]
    fn formats_utc_dates() {
        assert_eq!(format_utc(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(format_utc(951_782_400_123), "2000-02-29T00:00:00.123Z");
    }
}
