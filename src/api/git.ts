import { invoke } from "@tauri-apps/api/core";
import { GitBranch, GitUnstagedFile } from "../types/git";

export async function getIsGitRepository(path: string): Promise<boolean> {
  return invoke<boolean>("get_is_git_repository", { path });
}

export async function getCurrentGitBranch(path: string): Promise<GitBranch> {
  return invoke<GitBranch>("get_current_git_branch", { path });
}

/** Chemins relatifs à la racine du dépôt qui contient `path`, séparés par `/`. */
export async function getUnstagedFiles(path: string): Promise<GitUnstagedFile[]> {
  return invoke<GitUnstagedFile[]>("get_unstaged_git_files", { path });
}
