/** Miroirs des structs de `tasks.rs` et `workspace.rs`. */

export type TaskStatus = 'todo' | 'done';
export type TaskPriority = 'high' | 'medium' | 'low';
export type TaskVisibility = 'shared' | 'private';
/** Filtre de statut : à faire, tout (hors archives) ou archivées. */
export type StatusView = 'todo' | 'all' | 'archived';

export type Task = {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  visibility: TaskVisibility;
  archived: boolean;
  tags: string[];
  /** ISO 8601 UTC. */
  created: string;
  updated: string;
  body: string;
  /** Relatif au projet, séparé par `/`. */
  file: string;
  revision: string;
  /** Fichier illisible ou id en double : affichée avec ⚠️, seulement supprimable. */
  problem: string | null;
};

export type NewTask = {
  title: string;
  priority: TaskPriority;
  visibility: TaskVisibility;
  tags: string[];
  body: string;
};

export type TaskPatch = Partial<Pick<Task, 'title' | 'status' | 'priority' | 'visibility' | 'archived' | 'tags' | 'body'>>;

/** Tâche supprimée : `text` null si le fichier était illisible (pas d'annulation). */
export type RemovedTask = { file: string; text: string | null };

export type Workspace = { name: string; path: string; lastProject: string | null };

export type WorkspaceConfig = {
  workspaces: Workspace[];
  activeWorkspace: string | null;
  ignored: string[];
};

export type Project = { name: string; path: string; git: boolean; icon: string | null };
