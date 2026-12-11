import { Channel, invoke } from '@tauri-apps/api/core';

import type {
  NewTask, Project, RemovedTask, StatusView, Task, TaskPatch, TaskVisibility, WorkspaceConfig,
} from '../types/tasks';

export const listTasks = (project: string, status: StatusView, visibility: TaskVisibility | null) =>
  invoke<Task[]>('list_tasks', { project, status, visibility });

export const createTask = (project: string, task: NewTask) =>
  invoke<Task>('create_task', { project, task });

export const updateTask = (project: string, id: string, revision: string, patch: TaskPatch) =>
  invoke<Task>('update_task', { project, id, revision, patch });

export const deleteTask = (project: string, id: string) =>
  invoke<RemovedTask>('delete_task', { project, id });

export const restoreTask = (project: string, file: string, text: string) =>
  invoke<void>('restore_task', { project, file, text });

/** `onChange` après chaque rafale de changements dans `.matrix` (Claude, éditeur, Matrix). */
export function watchTasks(project: string, onChange: () => void) {
  const channel = new Channel<null>();
  channel.onmessage = onChange;
  return invoke<void>('watch_tasks', { project, onChange: channel });
}

export const unwatchTasks = () => invoke<void>('unwatch_tasks');

/** true si la convention a été ajoutée au CLAUDE.md, false si elle y était déjà. */
export const addTaskInstructions = (project: string) =>
  invoke<boolean>('add_task_instructions', { project });

export const getWorkspaces = () => invoke<WorkspaceConfig>('get_workspaces');

export const addWorkspace = (path: string, create: boolean) =>
  invoke<WorkspaceConfig>('add_workspace', { path, create });

export const removeWorkspace = (path: string) => invoke<WorkspaceConfig>('remove_workspace', { path });

export const setActiveWorkspace = (path: string) => invoke<WorkspaceConfig>('set_active_workspace', { path });

export const setLastProject = (project: string) => invoke<WorkspaceConfig>('set_last_project', { project });

export const listWorkspaceProjects = (path: string) => invoke<Project[]>('list_workspace_projects', { path });
