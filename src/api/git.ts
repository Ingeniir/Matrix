import { invoke } from "@tauri-apps/api/core";
import { FileDiff, GitBranch, GitChangedFile, GitChanges, GitLineBlame, GitLineChange, LastCommit } from "../types/git";

export async function initGitRepository(path: string): Promise<void> {
  return invoke<void>("init_git_repository", { path });
}

export async function getIsGitRepository(path: string): Promise<boolean> {
  return invoke<boolean>("get_is_git_repository", { path });
}

export async function getCurrentGitBranch(path: string): Promise<GitBranch> {
  return invoke<GitBranch>("get_current_git_branch", { path });
}

/** Fichiers indexés et non indexés du dépôt qui contient `path`. */
export async function getGitChanges(path: string): Promise<GitChanges> {
  return invoke<GitChanges>("get_git_changes", { path });
}

/** Indexe des fichiers ou dossiers, `paths` relatifs à la racine du dépôt. */
export async function stageGitPaths(path: string, paths: string[]): Promise<void> {
  return invoke<void>("stage_git_paths", { path, paths });
}

/** Retire de l'index des fichiers ou dossiers, sans toucher au disque. */
export async function unstageGitPaths(path: string, paths: string[]): Promise<void> {
  return invoke<void>("unstage_git_paths", { path, paths });
}

/** Committe l'index ; `message` = résumé, ligne vide, description. */
export async function commitGit(path: string, message: string): Promise<void> {
  return invoke<void>("commit_git", { path, message });
}

/** Commit pointé par HEAD, null sans commit. */
export async function getLastGitCommit(path: string): Promise<LastCommit | null> {
  return invoke<LastCommit | null>("get_last_git_commit", { path });
}

/** `git reset --soft HEAD~1` : refusé si le commit est déjà poussé. */
export async function uncommitGit(path: string): Promise<void> {
  return invoke<void>("uncommit_git", { path });
}

/** Commits non poussés de la branche courante, du plus récent au plus ancien. */
export async function getUnpushedGitCommits(path: string): Promise<LastCommit[]> {
  return invoke<LastCommit[]>("get_unpushed_git_commits", { path });
}

/** Pousse la branche jusqu'au commit `id` inclus ; les plus récents restent locaux. */
export async function pushGitCommit(path: string, id: string): Promise<void> {
  return invoke<void>("push_git_commit", { path, id });
}

/** Commits de la branche courante, du plus récent au plus ancien (200 au plus). */
export async function getGitHistory(path: string): Promise<LastCommit[]> {
  return invoke<LastCommit[]>("get_git_history", { path });
}

/** Fichiers touchés par le commit `id` (comparé à son premier parent). */
export async function getGitCommitFiles(path: string, id: string): Promise<GitChangedFile[]> {
  return invoke<GitChangedFile[]>("get_git_commit_files", { path, id });
}

/** Différences de `file` (relatif à la racine) dans le commit `id`. */
export async function getGitCommitDiff(path: string, id: string, file: string): Promise<FileDiff> {
  return invoke<FileDiff>("get_git_commit_diff", { path, id, file });
}

/** Différences de `file` (relatif à la racine) : HEAD → index si `staged`, sinon index → disque. */
export async function getGitFileDiff(path: string, file: string, staged: boolean): Promise<FileDiff> {
  return invoke<FileDiff>("get_git_file_diff", { path, file, staged });
}

/** `git pull --ff-only` du dépôt qui contient `path`. */
export async function pullGit(path: string): Promise<void> {
  return invoke<void>("pull_git", { path });
}

/** `git push` ; une branche sans amont est publiée sur `origin`. */
export async function pushGit(path: string): Promise<void> {
  return invoke<void>("push_git", { path });
}

/** Branches locales du dépôt, triées par nom. */
export async function listGitBranches(path: string): Promise<string[]> {
  return invoke<string[]>("list_git_branches", { path });
}

/** `git switch <nom>` vers une branche locale existante. */
export async function switchGitBranch(path: string, name: string): Promise<void> {
  return invoke<void>("switch_git_branch", { path, name });
}

/** `git switch -c <nom>` : crée la branche sur HEAD et s'y place. */
export async function createGitBranch(path: string, name: string): Promise<void> {
  return invoke<void>("create_git_branch", { path, name });
}

/** Clone `url` dans un sous-dossier de `path` ; renvoie le nom du dossier créé. */
export async function cloneGitRepository(path: string, url: string): Promise<string> {
  return invoke<string>("clone_git_repository", { path, url });
}

/** Lignes de `text` (contenu de l'éditeur) qui diffèrent de la version indexée de `path`. */
export async function getGitLineChanges(path: string, text: string): Promise<GitLineChange[]> {
  return invoke<GitLineChange[]>("get_git_line_changes", { path, text });
}

/** Dernier commit de la ligne `line` (à partir de 1) de `text` ; null si elle n'est pas committée. */
export async function getGitLineBlame(path: string, text: string, line: number): Promise<GitLineBlame | null> {
  return invoke<GitLineBlame | null>("get_git_line_blame", { path, text, line });
}
