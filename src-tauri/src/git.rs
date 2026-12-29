use git2::{
    Branch, BranchType, Commit, DiffOptions, ErrorCode, IndexAddOption, ObjectType, Patch,
    Repository, RepositoryInitOptions, RepositoryState, Status, StatusOptions,
};
use serde::Serialize;
use std::path::{Component, Path, PathBuf};

/// Crée un dépôt Git (branche `main`) dans le dossier de `path`, ou dans le dossier du fichier.
/// Refus si ce dossier est déjà dans un dépôt.
pub(crate) fn init_repository(path: &Path) -> Result<(), String> {
    let dir = if path.is_file() {
        path.parent().unwrap_or(path)
    } else {
        path
    };
    if Repository::discover(dir).is_ok() {
        return Err("Ce dossier est déjà dans un dépôt Git.".into());
    }
    let mut opts = RepositoryInitOptions::new();
    opts.initial_head("main");
    Repository::init_opts(dir, &opts)
        .map_err(|e| format!("Impossible d'initialiser le dépôt Git : {e}"))?;
    Ok(())
}

/// Vrai si `path` est dans un dépôt Git, y compris dans un de ses sous-dossiers.
pub(crate) fn is_git_repository(path: &Path) -> Result<bool, String> {
    match Repository::discover(path) {
        Ok(_) => Ok(true),
        Err(e) if e.code() == ErrorCode::NotFound => Ok(false),
        Err(e) => Err(format!("Erreur Git : {e}")),
    }
}

/// Racine du dépôt (dossier de travail) contenant `path`, None hors dépôt ou dépôt nu.
/// Séparateurs Windows, sans barre finale : comparable aux chemins de l'explorateur.
pub(crate) fn work_root(path: &Path) -> Option<String> {
    let repo = Repository::discover(path).ok()?;
    let root = repo.workdir()?.to_string_lossy().replace('/', "\\");
    Some(root.trim_end_matches('\\').to_string())
}

/// Fichiers du projet `root` sans ceux que Git ignore (tous, hors dépôt).
pub(crate) fn list_unignored_files(root: &Path) -> crate::explorer::FileList {
    let repo = Repository::open(root).ok();
    crate::explorer::list_files_except(root, |relative| {
        repo.as_ref()
            .is_some_and(|repo| repo.is_path_ignored(relative).unwrap_or(false))
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitBranch {
    /// Nom de la branche, ou identifiant court du commit si HEAD est détaché.
    pub branch: Option<String>,
    pub is_detached: bool,
    pub is_unborn: bool,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ChangeKind {
    Added,
    Untracked,
    Modified,
    Deleted,
    Renamed,
    TypeChanged,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChangedFile {
    pub path: String,
    pub kind: ChangeKind,
}

/// Un fichier modifié après son indexation apparaît dans les deux listes.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitChanges {
    /// Dossier de travail du dépôt, pour situer les chemins relatifs sur le disque.
    pub root: String,
    pub staged: Vec<ChangedFile>,
    pub unstaged: Vec<ChangedFile>,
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

fn staged_kind(status: Status) -> Option<ChangeKind> {
    if status.intersects(Status::INDEX_NEW) {
        Some(ChangeKind::Added)
    } else if status.intersects(Status::INDEX_MODIFIED) {
        Some(ChangeKind::Modified)
    } else if status.intersects(Status::INDEX_DELETED) {
        Some(ChangeKind::Deleted)
    } else if status.intersects(Status::INDEX_RENAMED) {
        Some(ChangeKind::Renamed)
    } else if status.intersects(Status::INDEX_TYPECHANGE) {
        Some(ChangeKind::TypeChanged)
    } else {
        None
    }
}

fn unstaged_kind(status: Status) -> Option<ChangeKind> {
    if status.intersects(Status::WT_NEW) {
        Some(ChangeKind::Untracked)
    } else if status.intersects(Status::WT_MODIFIED) {
        Some(ChangeKind::Modified)
    } else if status.intersects(Status::WT_DELETED) {
        Some(ChangeKind::Deleted)
    } else if status.intersects(Status::WT_RENAMED) {
        Some(ChangeKind::Renamed)
    } else if status.intersects(Status::WT_TYPECHANGE) {
        Some(ChangeKind::TypeChanged)
    } else {
        None
    }
}

fn open_repository(path: &Path) -> Result<Repository, String> {
    Repository::discover(path).map_err(|e| format!("Impossible d'ouvrir le dépôt Git : {e}"))
}

/// Branches locales du dépôt qui contient `path`, triées par nom.
pub(crate) fn local_branches(path: &Path) -> Result<Vec<String>, String> {
    let repo = open_repository(path)?;
    let branches = repo
        .branches(Some(BranchType::Local))
        .map_err(|e| format!("Impossible de lister les branches : {e}"))?;
    let mut names: Vec<String> = branches
        .filter_map(|branch| Some(branch.ok()?.0.name().ok()??.to_string()))
        .collect();
    names.sort();
    Ok(names)
}

/// `git switch <nom>` : les modifications en cours suivent, sauf conflit (Git refuse alors).
pub(crate) fn switch_branch(path: &Path, name: &str) -> Result<(), String> {
    if !local_branches(path)?.iter().any(|branch| branch == name) {
        return Err(format!("La branche « {name} » n'existe pas."));
    }
    run_git(path, &["switch", name])
}

/// `git switch -c <nom>` : crée la branche sur HEAD et s'y place.
pub(crate) fn create_branch(path: &Path, name: &str) -> Result<(), String> {
    // Un nom commençant par « - » serait lu comme une option de git.
    if name.starts_with('-') || !Branch::name_is_valid(name).unwrap_or(false) {
        return Err(format!("« {name} » n'est pas un nom de branche valide."));
    }
    if local_branches(path)?.iter().any(|branch| branch == name) {
        return Err(format!("La branche « {name} » existe déjà."));
    }
    run_git(path, &["switch", "-c", name])
}

/// Fichiers indexés et non indexés du dépôt qui contient `path`,
/// chemins relatifs à sa racine, séparés par `/`, triés.
pub(crate) fn changes(path: &Path) -> Result<GitChanges, String> {
    let repo = open_repository(path)?;

    let mut options = StatusOptions::new();
    options
        .include_untracked(true) // fichiers jamais ajoutés
        .recurse_untracked_dirs(true) // détaille le contenu des nouveaux dossiers
        .include_ignored(false)
        .exclude_submodules(true);

    let statuses = repo
        .statuses(Some(&mut options))
        .map_err(|e| format!("Impossible de lire l'état du dépôt : {e}"))?;

    let root = repo
        .workdir()
        .ok_or("Ce dépôt Git n'a pas de dossier de travail.")?
        .to_string_lossy()
        .into_owned();
    let mut changes = GitChanges {
        root,
        staged: Vec::new(),
        unstaged: Vec::new(),
    };
    for entry in statuses.iter() {
        let Ok(path) = entry.path() else { continue };
        let status = entry.status();
        if let Some(kind) = staged_kind(status) {
            changes.staged.push(ChangedFile {
                path: path.to_string(),
                kind,
            });
        }
        if let Some(kind) = unstaged_kind(status) {
            changes.unstaged.push(ChangedFile {
                path: path.to_string(),
                kind,
            });
        }
    }
    changes.staged.sort_by(|a, b| a.path.cmp(&b.path));
    changes.unstaged.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(changes)
}

/// Chemin relatif sous la racine du dépôt : ni absolu, ni `..`, ni vide.
fn is_repo_relative(path: &str) -> bool {
    !path.is_empty()
        && Path::new(path)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
}

/// Indexe des fichiers ou dossiers entiers (chemins relatifs à la racine du dépôt),
/// suppressions comprises, comme `git add -- <chemins>`.
pub(crate) fn stage(path: &Path, paths: &[String]) -> Result<(), String> {
    check_paths(paths)?;
    let repo = open_repository(path)?;
    let error = |e: git2::Error| format!("Impossible d'indexer : {e}");

    let mut index = repo.index().map_err(error)?;
    // Nouveaux fichiers et modifications ; chemins pris à la lettre, sans motif glob.
    index
        .add_all(paths, IndexAddOption::DISABLE_PATHSPEC_MATCH, None)
        .map_err(error)?;
    // Fichiers suivis supprimés du disque.
    // ponytail: update_all interprète les motifs glob ; un nom avec `*` ou `[` peut en indexer d'autres.
    index.update_all(paths, None).map_err(error)?;
    index.write().map_err(error)
}

/// Retire de l'index des fichiers ou dossiers, comme `git reset -- <chemins>` :
/// le répertoire de travail n'est pas touché.
pub(crate) fn unstage(path: &Path, paths: &[String]) -> Result<(), String> {
    check_paths(paths)?;
    let repo = open_repository(path)?;
    let error = |e: git2::Error| format!("Impossible de retirer de l'index : {e}");

    // Sans commit, il n'y a pas de HEAD : les chemins redeviennent « non suivis ».
    let head = match repo.head() {
        Ok(head) => Some(head.peel(ObjectType::Commit).map_err(error)?),
        Err(e) if e.code() == ErrorCode::UnbornBranch => None,
        Err(e) => return Err(error(e)),
    };
    repo.reset_default(head.as_ref(), paths).map_err(error)
}

/// Committe l'index sur HEAD, comme `git commit -m <message>`.
/// Refus si le message est vide, si rien n'est indexé ou si une fusion/un rebase est en cours.
// ponytail: via libgit2, les hooks (pre-commit, commit-msg) et la signature GPG ne s'exécutent pas ; passer par git.exe s'ils deviennent nécessaires.
pub(crate) fn commit(path: &Path, message: &str) -> Result<(), String> {
    // Supprime espaces de fin et lignes vides superflues, ajoute le saut de ligne final.
    let message = git2::message_prettify(message, None).unwrap_or_default();
    if message.trim().is_empty() {
        return Err("Le message de commit est vide.".into());
    }
    let repo = open_repository(path)?;
    if repo.state() != RepositoryState::Clean {
        return Err(
            "Opération Git en cours (fusion, rebase…) : termine-la dans le terminal.".into(),
        );
    }
    let error = |e: git2::Error| format!("Impossible de committer : {e}");

    let parent: Option<Commit> = match repo.head() {
        Ok(head) => Some(head.peel_to_commit().map_err(error)?),
        Err(e) if e.code() == ErrorCode::UnbornBranch => None,
        Err(e) => return Err(error(e)),
    };
    let mut index = repo.index().map_err(error)?;
    let tree_id = index.write_tree().map_err(error)?;
    let nothing_staged = match &parent {
        Some(parent) => parent.tree_id() == tree_id,
        None => index.is_empty(),
    };
    if nothing_staged {
        return Err("Aucun fichier indexé à committer.".into());
    }

    let tree = repo.find_tree(tree_id).map_err(error)?;
    let signature = repo
        .signature()
        .map_err(|_| "Identité Git manquante : configure user.name et user.email.".to_string())?;
    let parents: Vec<&Commit> = parent.iter().collect();
    repo.commit(
        Some("HEAD"),
        &signature,
        &signature,
        &message,
        &tree,
        &parents,
    )
    .map_err(error)?;
    Ok(())
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LastCommit {
    /// Identifiant complet (40 caractères hexadécimaux).
    pub id: String,
    /// Première ligne du message.
    pub summary: String,
    pub author: String,
    /// Secondes depuis l'époque Unix.
    pub time: i64,
    /// Déjà sur la branche suivie : l'annuler réécrirait l'historique distant.
    pub pushed: bool,
}

/// Commit pointé par HEAD, None sans commit.
pub(crate) fn last_commit(path: &Path) -> Result<Option<LastCommit>, String> {
    let repo = open_repository(path)?;
    let error = |e: git2::Error| format!("Impossible de lire le dernier commit : {e}");
    let head = match repo.head() {
        Ok(head) => head,
        Err(e) if e.code() == ErrorCode::UnbornBranch => return Ok(None),
        Err(e) => return Err(error(e)),
    };
    let commit = head.peel_to_commit().map_err(error)?;
    let pushed = is_pushed(&repo, &head, commit.id());
    Ok(Some(commit_info(&commit, pushed)))
}

fn commit_info(commit: &Commit, pushed: bool) -> LastCommit {
    LastCommit {
        id: commit.id().to_string(),
        summary: commit.summary().ok().flatten().unwrap_or("").to_string(),
        author: String::from_utf8_lossy(commit.author().name_bytes()).into_owned(),
        time: commit.time().seconds(),
        pushed,
    }
}

/// Commit de la branche amont de HEAD, None sans amont.
fn upstream_id(repo: &Repository, head: &git2::Reference) -> Option<git2::Oid> {
    let name = repo.branch_upstream_name(head.name().ok()?).ok()?;
    repo.refname_to_id(name.as_str().ok()?).ok()
}

/// Vrai si `id` est atteignable depuis la branche amont de HEAD.
fn is_pushed(repo: &Repository, head: &git2::Reference, id: git2::Oid) -> bool {
    upstream_id(repo, head)
        .is_some_and(|up| up == id || repo.graph_descendant_of(up, id).unwrap_or(false))
}

/// Au plus ce nombre de commits listés : une branche jamais publiée peut en avoir des milliers.
const MAX_UNPUSHED: usize = 200;

/// Commits de HEAD absents de l'amont (sans amont : d'aucune branche distante),
/// du plus récent au plus ancien.
pub(crate) fn unpushed_commits(path: &Path) -> Result<Vec<LastCommit>, String> {
    let repo = open_repository(path)?;
    let error = |e: git2::Error| format!("Impossible de lister les commits non poussés : {e}");
    let head = match repo.head() {
        Ok(head) => head,
        Err(e) if e.code() == ErrorCode::UnbornBranch => return Ok(Vec::new()),
        Err(e) => return Err(error(e)),
    };
    let mut walk = repo.revwalk().map_err(error)?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL).map_err(error)?;
    walk.push_head().map_err(error)?;
    match upstream_id(&repo, &head) {
        Some(up) => walk.hide(up).map_err(error)?,
        None => walk.hide_glob("refs/remotes/*").map_err(error)?,
    }
    walk.take(MAX_UNPUSHED)
        .map(|oid| {
            let commit = repo.find_commit(oid.map_err(error)?).map_err(error)?;
            Ok(commit_info(&commit, false))
        })
        .collect()
}

/// Identifiant complet uniquement : jamais d'option ni de nom de référence passé à git.exe.
fn parse_oid(id: &str) -> Result<git2::Oid, String> {
    Some(id)
        .filter(|id| id.len() == 40 && id.bytes().all(|b| b.is_ascii_hexdigit()))
        .and_then(|id| git2::Oid::from_str(id).ok())
        .ok_or_else(|| "Identifiant de commit invalide.".to_string())
}

/// Commits de HEAD, du plus récent au plus ancien (200 au plus), `pushed` renseigné.
pub(crate) fn history(path: &Path) -> Result<Vec<LastCommit>, String> {
    let unpushed: std::collections::HashSet<String> =
        unpushed_commits(path)?.into_iter().map(|c| c.id).collect();
    let repo = open_repository(path)?;
    let error = |e: git2::Error| format!("Impossible de lire l'historique : {e}");
    if repo
        .head()
        .is_err_and(|e| e.code() == ErrorCode::UnbornBranch)
    {
        return Ok(Vec::new());
    }
    let mut walk = repo.revwalk().map_err(error)?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)
        .map_err(error)?;
    walk.push_head().map_err(error)?;
    walk.take(MAX_UNPUSHED)
        .map(|oid| {
            let commit = repo.find_commit(oid.map_err(error)?).map_err(error)?;
            let pushed = !unpushed.contains(&commit.id().to_string());
            Ok(commit_info(&commit, pushed))
        })
        .collect()
}

/// Différences d'un commit avec son premier parent (avec l'arbre vide pour le premier commit).
fn commit_diff<'r>(
    repo: &'r Repository,
    id: &str,
    options: &mut DiffOptions,
) -> Result<git2::Diff<'r>, String> {
    let oid = parse_oid(id)?;
    let error = |e: git2::Error| format!("Impossible de lire le commit : {e}");
    let commit = repo.find_commit(oid).map_err(error)?;
    let parent = match commit.parent(0) {
        Ok(parent) => Some(parent.tree().map_err(error)?),
        Err(_) => None,
    };
    let tree = commit.tree().map_err(error)?;
    repo.diff_tree_to_tree(parent.as_ref(), Some(&tree), Some(options))
        .map_err(error)
}

/// Fichiers touchés par le commit `id`, triés.
pub(crate) fn commit_files(path: &Path, id: &str) -> Result<Vec<ChangedFile>, String> {
    let repo = open_repository(path)?;
    let diff = commit_diff(&repo, id, &mut DiffOptions::new())?;
    let mut files: Vec<ChangedFile> = diff
        .deltas()
        .filter_map(|delta| {
            let kind = match delta.status() {
                git2::Delta::Added => ChangeKind::Added,
                git2::Delta::Deleted => ChangeKind::Deleted,
                git2::Delta::Renamed => ChangeKind::Renamed,
                git2::Delta::Typechange => ChangeKind::TypeChanged,
                _ => ChangeKind::Modified,
            };
            let file = delta.new_file().path().or(delta.old_file().path())?;
            Some(ChangedFile {
                path: file.to_string_lossy().replace('\\', "/"),
                kind,
            })
        })
        .collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

/// Différences unifiées de `file` (relatif à la racine) dans le commit `id`.
pub(crate) fn commit_file_diff(path: &Path, id: &str, file: &str) -> Result<FileDiff, String> {
    if !is_repo_relative(file) {
        return Err("Chemin invalide dans le dépôt.".into());
    }
    let repo = open_repository(path)?;
    let mut options = DiffOptions::new();
    options.pathspec(file).disable_pathspec_match(true);
    let diff = commit_diff(&repo, id, &mut options)?;
    to_file_diff(&diff)
}

/// Pousse la branche courante jusqu'à `id` inclus (`git push <distant> <id>:<branche>`) :
/// les commits plus anciens partent avec lui, les plus récents restent locaux.
/// Sans amont, la branche est publiée sur `origin` et la suit ensuite.
pub(crate) fn push_commit(path: &Path, id: &str) -> Result<(), String> {
    let oid = parse_oid(id)?;
    let repo = open_repository(path)?;
    let error = |e: git2::Error| format!("Impossible de pousser : {e}");
    let head = repo.head().map_err(error)?;
    if !head.is_branch() {
        return Err("HEAD détaché : pousse depuis le terminal.".into());
    }
    let head_id = head.target().ok_or("HEAD ne pointe sur aucun commit.")?;
    if head_id != oid && !repo.graph_descendant_of(head_id, oid).map_err(error)? {
        return Err("Ce commit n'est pas sur la branche courante.".into());
    }
    let refname = head.name().map_err(error)?.to_string();
    let branch = head.shorthand().map_err(error)?.to_string();
    let upstream = repo
        .branch_upstream_remote(&refname)
        .ok()
        .and_then(|remote| remote.as_str().ok().map(str::to_string))
        .zip(
            repo.branch_upstream_merge(&refname)
                .ok()
                .and_then(|merge| merge.as_str().ok().map(str::to_string)),
        );
    let (remote, dest) = upstream
        .clone()
        .unwrap_or_else(|| ("origin".into(), format!("refs/heads/{branch}")));
    run_git(path, &["push", &remote, &format!("{oid}:{dest}")])?;
    if upstream.is_none() {
        // Comme `push --set-upstream` (inutilisable avec un identifiant pour source).
        let mut config = repo.config().map_err(error)?;
        config
            .set_str(&format!("branch.{branch}.remote"), &remote)
            .map_err(error)?;
        config
            .set_str(&format!("branch.{branch}.merge"), &dest)
            .map_err(error)?;
    }
    Ok(())
}

/// Annule le dernier commit, comme `git reset --soft HEAD~1` : ses fichiers repassent
/// dans l'index, le disque n'est pas touché. Refus si le commit est déjà poussé.
pub(crate) fn uncommit(path: &Path) -> Result<(), String> {
    let repo = open_repository(path)?;
    if repo.state() != RepositoryState::Clean {
        return Err(
            "Opération Git en cours (fusion, rebase…) : termine-la dans le terminal.".into(),
        );
    }
    let error = |e: git2::Error| format!("Impossible d'annuler le commit : {e}");
    let mut head = match repo.head() {
        Ok(head) => head,
        Err(e) if e.code() == ErrorCode::UnbornBranch => {
            return Err("Aucun commit à annuler.".into());
        }
        Err(e) => return Err(error(e)),
    };
    let commit = head.peel_to_commit().map_err(error)?;
    if is_pushed(&repo, &head, commit.id()) {
        return Err(
            "Ce commit est déjà poussé : l'annuler réécrirait l'historique distant.".into(),
        );
    }
    match commit.parent(0) {
        Ok(parent) => repo
            .reset(parent.as_object(), git2::ResetType::Soft, None)
            .map_err(error),
        // Premier commit : la branche redevient « sans commit », l'index reste tel quel.
        Err(_) if head.is_branch() => head.delete().map_err(error),
        Err(_) => Err("Premier commit sur un HEAD détaché : annule-le dans le terminal.".into()),
    }
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum DiffLineKind {
    Context,
    Added,
    Removed,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DiffLine {
    pub kind: DiffLineKind,
    /// Numéro dans l'ancienne version (absent pour une ligne ajoutée).
    pub old: Option<u32>,
    /// Numéro dans la nouvelle version (absent pour une ligne supprimée).
    pub new: Option<u32>,
    pub text: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DiffHunk {
    /// `@@ -a,b +c,d @@ contexte`
    pub header: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileDiff {
    pub binary: bool,
    pub hunks: Vec<DiffHunk>,
    /// Vrai si des lignes ont été coupées au-delà de `MAX_DIFF_LINES`.
    pub truncated: bool,
}

// Au-delà, l'affichage d'un tableau HTML devient lent ; le terminal reste là pour le reste.
const MAX_DIFF_LINES: usize = 20_000;

/// Différences unifiées d'un fichier (chemin relatif à la racine du dépôt) :
/// HEAD → index si `staged`, sinon index → disque (fichiers non suivis compris).
pub(crate) fn file_diff(path: &Path, file: &str, staged: bool) -> Result<FileDiff, String> {
    if !is_repo_relative(file) {
        return Err("Chemin invalide dans le dépôt.".into());
    }
    let repo = open_repository(path)?;
    let error = |e: git2::Error| format!("Impossible de calculer les différences : {e}");

    let mut options = DiffOptions::new();
    options.pathspec(file).disable_pathspec_match(true);
    let diff = if staged {
        let head = match repo.head() {
            Ok(head) => Some(head.peel_to_tree().map_err(error)?),
            Err(e) if e.code() == ErrorCode::UnbornBranch => None,
            Err(e) => return Err(error(e)),
        };
        repo.diff_tree_to_index(head.as_ref(), None, Some(&mut options))
    } else {
        options
            .include_untracked(true)
            .recurse_untracked_dirs(true)
            .show_untracked_content(true);
        repo.diff_index_to_workdir(None, Some(&mut options))
    }
    .map_err(error)?;
    to_file_diff(&diff)
}

/// Lignes de toutes les différences de `diff` (une seule entrée attendue), `MAX_DIFF_LINES` au plus.
fn to_file_diff(diff: &git2::Diff) -> Result<FileDiff, String> {
    let error = |e: git2::Error| format!("Impossible de calculer les différences : {e}");
    let mut result = FileDiff {
        binary: false,
        hunks: Vec::new(),
        truncated: false,
    };
    let mut count = 0;
    for index in 0..diff.deltas().len() {
        let Some(patch) = Patch::from_diff(diff, index).map_err(error)? else {
            continue;
        };
        if patch.delta().flags().is_binary() {
            result.binary = true;
            continue;
        }
        for h in 0..patch.num_hunks() {
            let (hunk, lines) = patch.hunk(h).map_err(error)?;
            let mut out = DiffHunk {
                header: text_of(hunk.header()),
                lines: Vec::with_capacity(lines),
            };
            for l in 0..lines {
                let line = patch.line_in_hunk(h, l).map_err(error)?;
                // Les marqueurs « pas de saut de ligne final » ('=', '>', '<') sont ignorés.
                let kind = match line.origin() {
                    ' ' => DiffLineKind::Context,
                    '+' => DiffLineKind::Added,
                    '-' => DiffLineKind::Removed,
                    _ => continue,
                };
                if count == MAX_DIFF_LINES {
                    result.truncated = true;
                    break;
                }
                count += 1;
                out.lines.push(DiffLine {
                    kind,
                    old: line.old_lineno(),
                    new: line.new_lineno(),
                    text: text_of(line.content()),
                });
            }
            result.hunks.push(out);
            if result.truncated {
                return Ok(result);
            }
        }
    }
    Ok(result)
}

fn text_of(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .trim_end_matches(['\n', '\r'])
        .to_string()
}

/// Bloc de lignes qui diffère de l'index, pour la marge de l'éditeur.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LineChange {
    /// `Added`, `Modified` ou `Deleted`
    pub kind: ChangeKind,
    /// Première ligne du bloc (à partir de 1). Suppression : ligne qui la précède, 0 en tête.
    pub line: u32,
    /// Nombre de lignes du bloc, 0 pour une suppression.
    pub count: u32,
    /// Lignes indexées que le bloc remplace, fins de ligne (LF) comprises ; vide pour un ajout.
    pub old: String,
}

fn compare_error(e: git2::Error) -> String {
    format!("Impossible de comparer avec Git: {e}")
}

/// Dépôt de `file` et chemin du fichier dans ce dépôt ; None hors dépôt.
fn locate(file: &Path) -> Result<Option<(Repository, PathBuf)>, String> {
    let repo = match Repository::discover(file.parent().unwrap_or(file)) {
        Ok(repo) => repo,
        Err(e) if e.code() == ErrorCode::NotFound => return Ok(None),
        Err(e) => return Err(compare_error(e)),
    };
    let Some(root) = repo.workdir() else {
        return Ok(None);
    };
    // Casse réelle du disque : `cd c:\users\…` suffit sinon à perdre les marques.
    let real = |path: &Path| {
        path.canonicalize()
            .map_err(|e| format!("Impossible de lire le chemin du fichier: {e}"))
    };
    let (root, file) = (real(root)?, real(file)?);
    let relative = file.strip_prefix(&root).ok().map(Path::to_path_buf);
    Ok(relative.map(|relative| (repo, relative)))
}

/// Texte d'une version enregistrée par Git, None s'il est binaire. Fins de ligne normalisées
/// comme dans l'éditeur, sinon tout un fichier CRLF serait modifié.
fn blob_text(repo: &Repository, id: git2::Oid) -> Result<Option<String>, String> {
    let blob = repo.find_blob(id).map_err(compare_error)?;
    if blob.is_binary() {
        return Ok(None);
    }
    let text = String::from_utf8_lossy(blob.content());
    Ok(Some(text.replace("\r\n", "\n").replace('\r', "\n")))
}

/// Différences entre la version indexée de `file` et `text`, le contenu de l'éditeur (en LF).
/// Vide hors dépôt ou si le fichier n'est pas suivi.
pub(crate) fn line_changes(file: &Path, text: &str) -> Result<Vec<LineChange>, String> {
    let error = compare_error;
    let Some((repo, relative)) = locate(file)? else {
        return Ok(Vec::new());
    };
    let index = repo.index().map_err(error)?;
    let Some(entry) = index.get_path(&relative, 0) else {
        return Ok(Vec::new());
    };
    let Some(old) = blob_text(&repo, entry.id)? else {
        return Ok(Vec::new());
    };
    if old == text {
        return Ok(Vec::new());
    }

    let mut options = DiffOptions::new();
    options.context_lines(0);
    let patch = Patch::from_buffers(
        old.as_bytes(),
        None,
        text.as_bytes(),
        None,
        Some(&mut options),
    )
    .map_err(error)?;
    let old_lines: Vec<&str> = old.split_inclusive('\n').collect();
    (0..patch.num_hunks())
        .map(|h| {
            let (hunk, _) = patch.hunk(h).map_err(error)?;
            let kind = match (hunk.old_lines(), hunk.new_lines()) {
                (0, _) => ChangeKind::Added,
                (_, 0) => ChangeKind::Deleted,
                _ => ChangeKind::Modified,
            };
            Ok(LineChange {
                kind,
                line: hunk.new_start(),
                count: hunk.new_lines(),
                old: old_lines
                    .iter()
                    .skip(hunk.old_start().saturating_sub(1) as usize)
                    .take(hunk.old_lines() as usize)
                    .copied()
                    .collect(),
            })
        })
        .collect()
}

/// `git pull --ff-only` : jamais de fusion implicite ; une divergence se règle dans le terminal.
pub(crate) fn pull(path: &Path) -> Result<(), String> {
    run_git(path, &["pull", "--ff-only"])
}

/// `git push` ; une branche sans amont est publiée sur `origin` et la suit ensuite.
pub(crate) fn push(path: &Path) -> Result<(), String> {
    if has_upstream(path) {
        run_git(path, &["push"])
    } else {
        run_git(path, &["push", "--set-upstream", "origin", "HEAD"])
    }
}

fn has_upstream(path: &Path) -> bool {
    let upstream = || {
        let repo = Repository::discover(path).ok()?;
        let head = repo.head().ok()?;
        repo.branch_upstream_name(head.name().ok()?).ok()
    };
    upstream().is_some()
}

/// Clone `url` dans un sous-dossier de `parent` portant le nom du dépôt ; renvoie ce nom.
pub(crate) fn clone_repository(parent: &Path, url: &str) -> Result<String, String> {
    let url = url.trim();
    let name = repository_name(url)
        .ok_or("URL de dépôt invalide : attendu https://hôte/projet.git ou git@hôte:projet.git.")?;
    clone_into(parent, url, name)?;
    Ok(name.to_string())
}

fn clone_into(parent: &Path, url: &str, name: &str) -> Result<(), String> {
    if parent.join(name).exists() {
        return Err(format!("« {name} » existe déjà dans ce dossier."));
    }

    run_git_in(parent, &["clone", "--", url, name])
}

/// Nom du dépôt d'une URL distante (https, http, ssh, ou `git@hôte:chemin`).
/// None pour tout le reste : chemin local, `file://`, `ext::`...
fn repository_name(url: &str) -> Option<&str> {
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let path = match url.split_once("://") {
        Some(("https" | "http" | "ssh", rest)) => rest.split_once('/')?.1,
        Some(_) => return None,
        None => {
            let (host, path) = url.split_once(':')?;
            if !host.contains('@')
                || host.starts_with('-')
                || host.contains(['/', '\\'])
                || path.starts_with(':')
            {
                return None;
            }
            path
        }
    };
    let path = path.trim_end_matches('/');
    let name = path
        .strip_suffix(".git")
        .unwrap_or(path)
        .rsplit('/')
        .next()?;
    // Un seul nom de dossier valide sous Windows, jamais « . » ni « .. ».
    let valid = !name.is_empty()
        && !name.ends_with('.')
        && !name.contains(['\\', ':', '*', '"', '<', '>', '|']);
    valid.then_some(name)
}

/// Lance git à la racine du dépôt qui contient `path`.
fn run_git(path: &Path, args: &[&str]) -> Result<(), String> {
    let root = work_root(path).ok_or("Ce dossier n'est pas dans un dépôt Git.")?;
    run_git_in(Path::new(&root), args)
}

// Réseau via git.exe et non libgit2 : identifiants (Credential Manager,
// `gh auth setup-git`), SSH et hooks fonctionnnent comme dans le terminal.
fn run_git_in(dir: &Path, args: &[&str]) -> Result<(), String> {
    git_output(dir, args, &[]).map(|_| ())
}

fn git_output(dir: &Path, args: &[&str], env: &[(&str, &str)]) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let git = crate::lsp::find_program("git").ok_or("Git est introuvable dans le PATH.")?;
    // ponytail : pas de délai maximal ; un serveur muet bloque ce thread (dédié) jusqu'à sa coupure.
    let output = Command::new(git)
        .arg("-C")
        .arg(dir)
        .args(args)
        // Sans terminal, Git échoue au lieu d'attendre un identifiant au clavier.
        .env("GIT_TERMINAL_PROMPT", "0")
        .envs(env.iter().copied())
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Impossible de lancer Git : {e}"))?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    // Ligne « fatal: » si elle existe (en SSH, Git ajoute des conseils après), sinon dernière
    // ligne utile, sans les « hint: » ni le « Aborting » final de `git switch`.
    let text = String::from_utf8_lossy(&output.stderr);
    let lines = || text.lines().map(str::trim);
    let reason = lines()
        .rfind(|line| line.starts_with("fatal:"))
        .or_else(|| {
            lines()
                .rfind(|line| !line.is_empty() && !line.starts_with("hint:") && *line != "Aborting")
        })
        .unwrap_or("erreur inconnue");
    Err(format!("git {} a échoué : {reason}", args[0]))
}

/// Dernier commit qui a touché une ligne, affiché au bout de celle-ci.
#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct LineBlame {
    pub id: String,
    pub author: String,
    /// Secondes Unix.
    pub time: i64,
    pub summary: String,
}

/// Ligne de la version de HEAD qui correspond à la ligne `line` (à partir de 1) de `text` ;
/// None si elle a été ajoutée ou modifiée depuis.
fn line_in_head(head: &str, text: &str, line: u32) -> Result<Option<u32>, String> {
    let mut options = DiffOptions::new();
    options.context_lines(0);
    let patch = Patch::from_buffers(
        head.as_bytes(),
        None,
        text.as_bytes(),
        None,
        Some(&mut options),
    )
    .map_err(compare_error)?;
    let mut found = i64::from(line);
    for index in 0..patch.num_hunks() {
        let (hunk, _) = patch.hunk(index).map_err(compare_error)?;
        // Suppression : `new_start` est la ligne qui précède.
        let start = hunk.new_start() + u32::from(hunk.new_lines() == 0);
        if line < start {
            break;
        }
        if line < start + hunk.new_lines() {
            return Ok(None);
        }
        found += i64::from(hunk.old_lines()) - i64::from(hunk.new_lines());
    }
    // La dernière ligne vide de l'éditeur n'existe pas pour Git.
    Ok(u32::try_from(found)
        .ok()
        .filter(|n| (1..=head.lines().count()).contains(&(*n as usize))))
}

/// Dernier commit de la ligne `line` (à partir de 1) de `text`, le contenu de l'éditeur (en LF).
/// None hors dépôt, si le fichier n'est pas dans HEAD ou si la ligne n'est pas committée.
///
/// git.exe et non libgit2, très lent sur un long historique. Il ne lit que des commits, jamais le
/// fichier de travail : se déplacer dans un fichier ne doit pas exécuter un filtre ou une commande
/// déclarés dans la configuration du dépôt.
pub(crate) fn blame_line(file: &Path, text: &str, line: u32) -> Result<Option<LineBlame>, String> {
    let Some((repo, relative)) = locate(file)? else {
        return Ok(None);
    };
    // Dépôt sans commit, ou fichier pas encore committé.
    let Some(entry) = repo
        .head()
        .and_then(|head| head.peel_to_tree())
        .and_then(|tree| tree.get_path(&relative))
        .ok()
    else {
        return Ok(None);
    };
    let Some(head) = blob_text(&repo, entry.id())? else {
        return Ok(None);
    };
    let (Some(line), Some(root)) = (line_in_head(&head, text, line)?, repo.workdir()) else {
        return Ok(None);
    };
    let range = format!("{line},{line}");
    let path = relative.to_string_lossy().replace('\\', "/");
    let output = git_output(
        root,
        &[
            "-c",
            "core.fsmonitor=false",
            "blame",
            "--porcelain",
            "--no-textconv",
            "-L",
            &range,
            "HEAD",
            "--",
            &path,
        ],
        // Clone partiel : pas d'accès réseau pour un simple déplacement du curseur.
        &[("GIT_NO_LAZY_FETCH", "1")],
    )?;
    Ok(parse_blame(&output))
}

fn parse_blame(porcelain: &str) -> Option<LineBlame> {
    let field = |name: &str| porcelain.lines().find_map(|line| line.strip_prefix(name));
    Some(LineBlame {
        id: porcelain.split(' ').next()?.to_string(),
        author: field("author ")?.to_string(),
        time: field("author-time ")?.parse().ok()?,
        summary: field("summary ").unwrap_or_default().to_string(),
    })
}

fn check_paths(paths: &[String]) -> Result<(), String> {
    if paths.is_empty() || !paths.iter().all(|p| is_repo_relative(p)) {
        return Err("Chemin invalide dans le dépôt.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_project_files_without_ignored_ones() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("dist")).unwrap();
        for name in ["a.ts", "secret.log", r"dist\b.js"] {
            std::fs::write(dir.path().join(name), "").unwrap();
        }
        // Hors dépôt, .gitignore n'a pas d'effet.
        std::fs::write(dir.path().join(".gitignore"), "dist/\n*.log\n").unwrap();
        assert_eq!(list_unignored_files(dir.path()).files.len(), 4);

        Repository::init(dir.path()).unwrap();
        let mut files = list_unignored_files(dir.path()).files;
        files.sort();
        assert_eq!(files, [".gitignore", "a.ts"]);
    }

    #[test]
    fn blames_the_committed_line_behind_unsaved_changes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        std::fs::write(&file, "un\r\ndeux\r\ntrois\r\n").unwrap();
        assert_eq!(blame_line(&file, "un\n", 1).unwrap(), None); // hors dépôt

        let repo = Repository::init(dir.path()).unwrap();
        assert_eq!(blame_line(&file, "un\n", 1).unwrap(), None); // aucun commit
        let commit = |time: i64, summary: &str| {
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("a.txt")).unwrap();
            let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
            let when = git2::Time::new(time, 0);
            let sig = git2::Signature::new("Zoé", "test@example.com", &when).unwrap();
            let parent = repo.head().ok().map(|head| head.peel_to_commit().unwrap());
            let parents: Vec<_> = parent.iter().collect();
            repo.commit(Some("HEAD"), &sig, &sig, summary, &tree, &parents)
                .unwrap()
        };
        commit(1_000_000_000, "premier");
        std::fs::write(&file, "un\r\ndeux\r\n3\r\n").unwrap();
        let second = commit(1_100_000_000, "second");

        // Éditeur : une ligne ajoutée en tête, « deux » supprimée, le tout non enregistré.
        let text = "zéro\nun\n3\n";
        let summary = |line| blame_line(&file, text, line).unwrap().map(|b| b.summary);
        assert_eq!(summary(1), None);
        assert_eq!(summary(2).as_deref(), Some("premier"));
        assert_eq!(
            blame_line(&file, text, 3).unwrap(),
            Some(LineBlame {
                id: second.to_string(),
                author: "Zoé".into(),
                time: 1_100_000_000,
                summary: "second".into(),
            })
        );
        assert_eq!(summary(4), None); // ligne vide après la dernière fin de ligne
    }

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
    fn init_repository_creates_main_then_refuses_twice() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("sous");
        std::fs::create_dir(&sub).unwrap();
        init_repository(dir.path()).unwrap();
        assert_eq!(
            current_branch(dir.path()).unwrap().branch.as_deref(),
            Some("main")
        );
        assert!(init_repository(dir.path()).is_err());
        assert!(init_repository(&sub).is_err());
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
    fn pushes_a_new_branch_then_pulls_from_its_upstream() {
        let remote = tempfile::tempdir().unwrap();
        Repository::init_bare(remote.path()).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        repo.set_head("refs/heads/essai").unwrap();
        repo.remote("origin", &remote.path().to_string_lossy())
            .unwrap();
        let tree = repo
            .find_tree(repo.index().unwrap().write_tree().unwrap())
            .unwrap();
        let sig = git2::Signature::now("test", "test@example.com").unwrap();
        let oid = repo
            .commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
            .unwrap();

        assert!(!has_upstream(dir.path()));
        push(dir.path()).unwrap();

        let published = Repository::open_bare(remote.path()).unwrap();
        assert_eq!(published.refname_to_id("refs/heads/essai").unwrap(), oid);
        assert!(has_upstream(dir.path()));
        pull(dir.path()).unwrap();
    }

    #[test]
    fn lists_creates_and_switches_branches() {
        let dir = tempfile::tempdir().unwrap();
        init_repository(dir.path()).unwrap();
        let repo = Repository::open(dir.path()).unwrap();
        let tree = repo
            .find_tree(repo.index().unwrap().write_tree().unwrap())
            .unwrap();
        let sig = git2::Signature::now("test", "test@example.com").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
            .unwrap();
        let branch = || current_branch(dir.path()).unwrap().branch.unwrap();

        create_branch(dir.path(), "feat/essai").unwrap();
        assert_eq!(branch(), "feat/essai");
        assert_eq!(local_branches(dir.path()).unwrap(), ["feat/essai", "main"]);

        switch_branch(dir.path(), "main").unwrap();
        assert_eq!(branch(), "main");

        assert!(create_branch(dir.path(), "main").is_err());
        assert!(create_branch(dir.path(), "-f").is_err());
        assert!(create_branch(dir.path(), "a..b").is_err());
        assert!(switch_branch(dir.path(), "absente").is_err());
        assert_eq!(branch(), "main");
    }

    #[test]
    fn diffs_a_file_against_index_and_head() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        std::fs::write(dir.path().join("a.txt"), "un\ndeux\n").unwrap();
        stage(dir.path(), &["a.txt".into()]).unwrap();
        let tree = repo
            .find_tree(repo.index().unwrap().write_tree().unwrap())
            .unwrap();
        let sig = git2::Signature::now("test", "test@example.com").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
            .unwrap();
        std::fs::write(dir.path().join("a.txt"), "un\n2\n").unwrap();

        let lines = |diff: FileDiff| -> Vec<(DiffLineKind, Option<u32>, Option<u32>, String)> {
            assert!(!diff.binary && !diff.truncated);
            diff.hunks
                .into_iter()
                .flat_map(|hunk| hunk.lines)
                .map(|l| (l.kind, l.old, l.new, l.text))
                .collect()
        };
        let expected = vec![
            (DiffLineKind::Context, Some(1), Some(1), "un".to_string()),
            (DiffLineKind::Removed, Some(2), None, "deux".to_string()),
            (DiffLineKind::Added, None, Some(2), "2".to_string()),
        ];

        assert_eq!(
            lines(file_diff(dir.path(), "a.txt", false).unwrap()),
            expected
        );
        assert!(lines(file_diff(dir.path(), "a.txt", true).unwrap()).is_empty());

        stage(dir.path(), &["a.txt".into()]).unwrap();
        assert_eq!(
            lines(file_diff(dir.path(), "a.txt", true).unwrap()),
            expected
        );
        assert!(lines(file_diff(dir.path(), "a.txt", false).unwrap()).is_empty());

        // Fichier non suivi : tout son contenu est ajouté.
        std::fs::write(dir.path().join("b.txt"), "x\n").unwrap();
        assert_eq!(
            lines(file_diff(dir.path(), "b.txt", false).unwrap()),
            vec![(DiffLineKind::Added, None, Some(1), "x".to_string())]
        );
        assert!(file_diff(dir.path(), "../a.txt", false).is_err());
    }

    #[test]
    fn pushes_up_to_a_commit_and_keeps_newer_ones_local() {
        let remote = tempfile::tempdir().unwrap();
        Repository::init_bare(remote.path()).unwrap();
        let dir = tempfile::tempdir().unwrap();
        init_repository(dir.path()).unwrap();
        let repo = Repository::open(dir.path()).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "test").unwrap();
        config.set_str("user.email", "test@example.com").unwrap();
        repo.remote("origin", remote.path().to_str().unwrap())
            .unwrap();
        for name in ["a", "b", "c"] {
            std::fs::write(dir.path().join(name), name).unwrap();
            stage(dir.path(), &[name.into()]).unwrap();
            commit(dir.path(), name).unwrap();
        }
        let all = unpushed_commits(dir.path()).unwrap();
        let summaries: Vec<_> = all.iter().map(|c| c.summary.as_str()).collect();
        assert_eq!(summaries, ["c", "b", "a"]);

        assert!(push_commit(dir.path(), "--force").is_err());
        assert!(push_commit(dir.path(), &"0".repeat(40)).is_err());

        // « b » part avec « a » ; « c » reste à pousser, la branche suit désormais origin/main.
        push_commit(dir.path(), &all[1].id).unwrap();
        let left = unpushed_commits(dir.path()).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].summary, "c");
        assert!(!last_commit(dir.path()).unwrap().unwrap().pushed);
        assert!(uncommit(dir.path()).is_ok());
        let pushed = last_commit(dir.path()).unwrap().unwrap();
        assert!(pushed.pushed);
        assert!(uncommit(dir.path()).is_err());
    }

    #[test]
    fn lists_history_files_and_diff_of_a_commit() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "Ada").unwrap();
        config.set_str("user.email", "ada@example.com").unwrap();
        assert!(history(dir.path()).unwrap().is_empty());

        std::fs::write(dir.path().join("a.txt"), "un\n").unwrap();
        stage(dir.path(), &["a.txt".into()]).unwrap();
        commit(dir.path(), "premier").unwrap();
        std::fs::write(dir.path().join("a.txt"), "deux\n").unwrap();
        std::fs::create_dir(dir.path().join("src")).unwrap();
        std::fs::write(dir.path().join("src").join("b.rs"), "").unwrap();
        stage(dir.path(), &["a.txt".into(), "src".into()]).unwrap();
        commit(dir.path(), "second").unwrap();

        let log = history(dir.path()).unwrap();
        let summaries: Vec<_> = log.iter().map(|c| c.summary.as_str()).collect();
        assert_eq!(summaries, ["second", "premier"]);
        assert_eq!(log[0].author, "Ada");
        assert!(!log[0].pushed);

        assert_eq!(
            summary(&commit_files(dir.path(), &log[0].id).unwrap()),
            [
                ("a.txt", ChangeKind::Modified),
                ("src/b.rs", ChangeKind::Added)
            ]
        );
        // Premier commit : comparé à l'arbre vide.
        assert_eq!(
            summary(&commit_files(dir.path(), &log[1].id).unwrap()),
            [("a.txt", ChangeKind::Added)]
        );

        let diff = commit_file_diff(dir.path(), &log[0].id, "a.txt").unwrap();
        let lines: Vec<_> = diff.hunks[0]
            .lines
            .iter()
            .map(|l| (&l.kind, l.text.as_str()))
            .collect();
        assert_eq!(
            lines,
            [
                (&DiffLineKind::Removed, "un"),
                (&DiffLineKind::Added, "deux")
            ]
        );
        assert!(commit_file_diff(dir.path(), &log[0].id, "../x").is_err());
        assert!(commit_files(dir.path(), "HEAD").is_err());
    }

    #[test]
    fn pull_without_remote_reports_git_error() {
        let dir = tempfile::tempdir().unwrap();
        Repository::init(dir.path()).unwrap();

        let error = pull(dir.path()).unwrap_err();
        assert!(error.starts_with("git pull a échoué : "), "{error}");
    }

    fn summary(files: &[ChangedFile]) -> Vec<(&str, ChangeKind)> {
        files.iter().map(|f| (f.path.as_str(), f.kind)).collect()
    }

    #[test]
    fn stages_a_folder_and_a_deletion_from_a_subfolder() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        std::fs::write(dir.path().join("suivi.txt"), "a").unwrap();
        std::fs::write(dir.path().join("supprime.txt"), "a").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("suivi.txt")).unwrap();
        index.add_path(Path::new("supprime.txt")).unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let sig = git2::Signature::now("test", "test@example.com").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
            .unwrap();

        std::fs::write(dir.path().join("suivi.txt"), "b").unwrap();
        std::fs::remove_file(dir.path().join("supprime.txt")).unwrap();
        let sub = dir.path().join("src").join("neuf");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("a.rs"), "").unwrap();

        let before = changes(&sub).unwrap();
        // Racine du dépôt, même interrogé depuis un sous-dossier.
        assert_eq!(Path::new(&before.root), dir.path());
        assert!(before.staged.is_empty());
        assert_eq!(
            summary(&before.unstaged),
            [
                ("src/neuf/a.rs", ChangeKind::Untracked),
                ("suivi.txt", ChangeKind::Modified),
                ("supprime.txt", ChangeKind::Deleted),
            ]
        );

        stage(&sub, &["src/neuf".into(), "supprime.txt".into()]).unwrap();

        let after = changes(&sub).unwrap();
        assert_eq!(
            summary(&after.staged),
            [
                ("src/neuf/a.rs", ChangeKind::Added),
                ("supprime.txt", ChangeKind::Deleted),
            ]
        );
        assert_eq!(
            summary(&after.unstaged),
            [("suivi.txt", ChangeKind::Modified)]
        );

        // Retour arrière : le dossier et la suppression repartent dans « Modifications ».
        unstage(&sub, &["src/neuf".into(), "supprime.txt".into()]).unwrap();
        let reverted = changes(&sub).unwrap();
        assert!(reverted.staged.is_empty());
        assert_eq!(summary(&reverted.unstaged), summary(&before.unstaged));
    }

    #[test]
    fn unstages_a_file_in_a_repository_without_commit() {
        let dir = tempfile::tempdir().unwrap();
        Repository::init(dir.path()).unwrap();
        std::fs::write(dir.path().join("a.txt"), "a").unwrap();

        stage(dir.path(), &["a.txt".into()]).unwrap();
        assert_eq!(
            summary(&changes(dir.path()).unwrap().staged),
            [("a.txt", ChangeKind::Added)]
        );

        unstage(dir.path(), &["a.txt".into()]).unwrap();
        let after = changes(dir.path()).unwrap();
        assert!(after.staged.is_empty());
        assert_eq!(summary(&after.unstaged), [("a.txt", ChangeKind::Untracked)]);
    }

    #[test]
    fn commits_staged_files_and_refuses_empty_commits() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "test").unwrap();
        config.set_str("user.email", "test@example.com").unwrap();
        std::fs::write(dir.path().join("a.txt"), "a").unwrap();

        // Dépôt sans commit et index vide.
        assert!(commit(dir.path(), "init").is_err());

        stage(dir.path(), &["a.txt".into()]).unwrap();
        assert!(commit(dir.path(), "  \n\n ").is_err());
        commit(dir.path(), "init\n\ndescription").unwrap();

        let head = repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.message().unwrap(), "init\n\ndescription\n");
        assert!(changes(dir.path()).unwrap().staged.is_empty());

        // Rien de neuf dans l'index depuis HEAD.
        assert!(commit(dir.path(), "vide").is_err());
    }

    #[test]
    fn uncommit_puts_files_back_in_the_index() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "test").unwrap();
        config.set_str("user.email", "test@example.com").unwrap();
        assert!(last_commit(dir.path()).unwrap().is_none());
        assert!(uncommit(dir.path()).is_err());

        std::fs::write(dir.path().join("a.txt"), "a").unwrap();
        stage(dir.path(), &["a.txt".into()]).unwrap();
        commit(dir.path(), "premier").unwrap();
        std::fs::write(dir.path().join("b.txt"), "b").unwrap();
        stage(dir.path(), &["b.txt".into()]).unwrap();
        commit(dir.path(), "second\n\ndétails").unwrap();

        let last = last_commit(dir.path()).unwrap().unwrap();
        assert_eq!(
            (last.summary.as_str(), last.id.len(), last.pushed),
            ("second", 40, false)
        );

        uncommit(dir.path()).unwrap();
        assert_eq!(last_commit(dir.path()).unwrap().unwrap().summary, "premier");
        assert_eq!(
            summary(&changes(dir.path()).unwrap().staged),
            [("b.txt", ChangeKind::Added)]
        );

        // Premier commit : la branche redevient vide, les deux fichiers restent indexés.
        uncommit(dir.path()).unwrap();
        assert!(last_commit(dir.path()).unwrap().is_none());
        assert_eq!(changes(dir.path()).unwrap().staged.len(), 2);
    }

    #[test]
    fn refuses_paths_outside_the_repository() {
        let dir = tempfile::tempdir().unwrap();
        Repository::init(dir.path()).unwrap();
        for bad in ["", "../x", r"C:\x", "/x"] {
            assert!(
                stage(dir.path(), &[bad.into()]).is_err(),
                "{bad} devrait être refusé"
            );
            assert!(
                unstage(dir.path(), &[bad.into()]).is_err(),
                "{bad} devrait être refusé"
            );
        }
    }

    #[test]
    fn finds_the_repository_root_from_a_subfolder() {
        let dir = tempfile::tempdir().unwrap();
        Repository::init(dir.path()).unwrap();
        let sub = dir.path().join("src").join("deep");
        std::fs::create_dir_all(&sub).unwrap();

        let root = work_root(&sub).expect("racine du dépôt");
        assert!(!root.ends_with('\\') && !root.contains('/'), "{root}");
        assert_eq!(
            Path::new(&root).canonicalize().unwrap(),
            dir.path().canonicalize().unwrap()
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

    #[test]
    fn reads_the_repository_name_from_remote_urls_only() {
        for (url, name) in [
            ("https://github.com/Ingeniir/Matrix.git", "Matrix"),
            ("https://github.com/Ingeniir/Matrix/", "Matrix"),
            ("ssh://git@github.com/Ingeniir/Matrix.git", "Matrix"),
            ("git@github.com:Ingeniir/Matrix.git", "Matrix"),
            ("https://github.com/org/.github", ".github"),
        ] {
            assert_eq!(repository_name(url), Some(name), "{url}");
        }
        for url in [
            "",
            "--upload-pack=calc",
            "ext::sh -c calc",
            "file:///C:/depot",
            r"C:\depot",
            "https://github.com",
            "https://github.com/a/..",
        ] {
            assert_eq!(repository_name(url), None, "{url} devrait être refusé");
        }
    }

    #[test]
    fn clones_into_a_subfolder_and_refuses_an_existing_one() {
        let source = tempfile::tempdir().unwrap();
        init_repository(source.path()).unwrap();
        let repo = Repository::open(source.path()).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "test").unwrap();
        config.set_str("user.email", "test@example.com").unwrap();
        std::fs::write(source.path().join("a.txt"), "a").unwrap();
        stage(source.path(), &["a.txt".into()]).unwrap();
        commit(source.path(), "init").unwrap();

        let parent = tempfile::tempdir().unwrap();
        let url = source.path().to_string_lossy();
        clone_into(parent.path(), &url, "copie").unwrap();

        assert!(parent.path().join("copie").join("a.txt").is_file());
        assert!(clone_into(parent.path(), &url, "copie").is_err());
    }

    #[test]
    fn lists_line_changes_against_the_index() {
        let dir = tempfile::tempdir().unwrap();
        Repository::init(dir.path()).unwrap();
        let file = dir.path().join("a.txt");
        std::fs::write(&file, "un\r\ndeux\r\ntrois\r\nquatre\r\n").unwrap();

        // Pas encore suivi : aucune marque.
        assert!(line_changes(&file, "autre\n").unwrap().is_empty());

        stage(dir.path(), &["a.txt".into()]).unwrap();
        // Les fins de ligne seules ne comptent pas.
        assert!(
            line_changes(&file, "un\ndeux\ntrois\nquatre\n")
                .unwrap()
                .is_empty()
        );

        let change = |kind, line, count, old: &str| LineChange {
            kind,
            line,
            count,
            old: old.into(),
        };
        assert_eq!(
            line_changes(&file, "zéro\nun\n2\ntrois\n").unwrap(),
            [
                change(ChangeKind::Added, 1, 1, ""),
                change(ChangeKind::Modified, 3, 1, "deux\n"),
                change(ChangeKind::Deleted, 4, 0, "quatre\n"),
            ]
        );
        assert_eq!(
            line_changes(&file, "deux\ntrois\nquatre\n").unwrap(),
            [change(ChangeKind::Deleted, 0, 0, "un\n")]
        );

        // Windows ignore la casse du chemin, la comparaison avec l'index aussi.
        #[cfg(windows)]
        {
            let shouted = std::path::PathBuf::from(file.to_str().unwrap().to_uppercase());
            assert_eq!(line_changes(&shouted, "un\n").unwrap().len(), 1);
        }
    }
}
