import { invoke } from "@tauri-apps/api/core";
import { GitBranch } from "../types/git";

export async function getCurrentGitBranch(path: string): Promise<GitBranch> {
  return invoke<GitBranch>("get_current_git_branch", { path });
}