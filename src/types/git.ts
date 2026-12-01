export type GitBranch = {
  branch: string | null;
  isDetached: boolean;
  isUnborn: boolean;
};

export type GitUnstagedKind =
  | "untracked"
  | "modified"
  | "deleted"
  | "renamed"
  | "typeChanged";

export interface GitUnstagedFile {
  path: string;
  kind: GitUnstagedKind;
}