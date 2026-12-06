export type GitBranch = {
  branch: string | null;
  isDetached: boolean;
  isUnborn: boolean;
};

export type GitChangeKind =
  | "added"
  | "untracked"
  | "modified"
  | "deleted"
  | "renamed"
  | "typeChanged";

export interface GitChangedFile {
  /** Relatif à la racine du dépôt, séparé par `/`. */
  path: string;
  kind: GitChangeKind;
}

/** Un fichier modifié après son indexation apparaît dans les deux listes. */
export interface GitChanges {
  /** Dossier de travail du dépôt (séparateurs `/` ou `\`). */
  root: string;
  staged: GitChangedFile[];
  unstaged: GitChangedFile[];
}
