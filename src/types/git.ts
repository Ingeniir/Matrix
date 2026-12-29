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

export interface DiffLine {
  kind: "context" | "added" | "removed";
  /** Numéro dans l'ancienne version, null pour une ligne ajoutée. */
  old: number | null;
  /** Numéro dans la nouvelle version, null pour une ligne supprimée. */
  new: number | null;
  text: string;
}

export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}

/** Différences unifiées d'un fichier (miroir de `git::FileDiff`). */
export interface FileDiff {
  binary: boolean;
  hunks: DiffHunk[];
  truncated: boolean;
}

/** Un fichier modifié après son indexation apparaît dans les deux listes. */
export interface GitChanges {
  /** Dossier de travail du dépôt (séparateurs `/` ou `\`). */
  root: string;
  staged: GitChangedFile[];
  unstaged: GitChangedFile[];
}

/** Commit pointé par HEAD (miroir de `git::LastCommit`). */
export interface LastCommit {
  /** Identifiant complet (40 caractères). */
  id: string;
  summary: string;
  author: string;
  /** Secondes depuis l'époque Unix. */
  time: number;
  /** Déjà sur la branche suivie : annulation refusée. */
  pushed: boolean;
}

/** Bloc de lignes qui diffère de l'index (miroir du struct Rust). */
export type GitLineChange = {
  kind: "added" | "modified" | "deleted";
  /** À partir de 1. Suppression : ligne qui la précède, 0 en tête de fichier. */
  line: number;
  count: number;
  /** Lignes indexées remplacées par le bloc, fins de ligne comprises ; vide pour un ajout. */
  old: string;
};

/** Dernier commit d'une ligne (miroir du struct Rust) ; `time` en secondes Unix. */
export type GitLineBlame = { id: string; author: string; time: number; summary: string };
