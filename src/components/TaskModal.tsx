import { Icon } from '@iconify/react';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';

import {
  addTaskInstructions, addWorkspace, createTask, deleteTask, getWorkspaces, listTasks, listWorkspaceProjects,
  removeWorkspace, restoreTask, setActiveWorkspace, setLastProject, unwatchTasks, updateTask, watchTasks,
} from '../api/tasks';
import type { Project, StatusView, Task, TaskPatch, TaskPriority, TaskVisibility, WorkspaceConfig } from '../types/tasks';
import { Modal } from '../ui/Modal';
import { notify } from '../ui/Toaster';
import { parseQuickAdd, quickAddCompletion, quickAddTokens, type QuickAddToken } from '../utils/quickAdd';
import { EXCLUSIVE_KEYBOARD_ATTRIBUTE, shortcutFromEvent, useShortcutMap, type ShortcutId } from '../utils/shortcuts';

type Mode =
  | { kind: 'navigation' }
  | { kind: 'create'; text: string }
  | { kind: 'edit'; id: string; title: string; tags: string; body: string; priority: TaskPriority; visibility: TaskVisibility }
  | { kind: 'search' }
  | { kind: 'projects'; selected: number }
  | { kind: 'workspaces'; selected: number }
  | { kind: 'addWorkspace'; path: string; create: boolean };

type Filters = { status: StatusView; visibility: TaskVisibility | null };

/** Action annulable : ce qui la défait. */
type Undo = { label: string; run: () => Promise<unknown> };

const FILTERS_KEY = 'matrix.tasks.filters';
const STATUS_VIEWS: StatusView[] = ['todo', 'all', 'archived'];
const STATUS_LABELS: Record<StatusView, string> = { todo: 'À faire', all: 'Tout', archived: 'Archivées' };
const VISIBILITIES: (TaskVisibility | null)[] = [null, 'shared', 'private'];
const VISIBILITY_LABELS = { all: 'Toutes', shared: 'Partagées', private: 'Privées' };
const PRIORITY_LABELS: Record<TaskPriority, string> = { high: 'Haute', medium: 'Moyenne', low: 'Basse' };

/** Dernier filtre utilisé, mémorisé par projet. */
function readFilters(project: string): Filters {
  try {
    const saved = JSON.parse(localStorage.getItem(FILTERS_KEY) || '{}')[project.toLowerCase()];
    return {
      status: STATUS_VIEWS.includes(saved?.status) ? saved.status : 'todo',
      visibility: VISIBILITIES.includes(saved?.visibility) ? saved.visibility : null,
    };
  } catch {
    return { status: 'todo', visibility: null };
  }
}

function saveFilters(project: string, filters: Filters) {
  let all: Record<string, Filters> = {};
  try {
    all = JSON.parse(localStorage.getItem(FILTERS_KEY) || '{}');
  } catch { /* valeur corrompue : on repart de zéro */ }
  localStorage.setItem(FILTERS_KEY, JSON.stringify({ ...all, [project.toLowerCase()]: filters }));
}

const following = <T,>(list: T[], value: T) => list[(list.indexOf(value) + 1) % list.length];

/**
 * Touche du modal : la combinaison exacte, ou sans Shift pour un symbole (« / » demande
 * Shift en AZERTY). Les chiffres sont déjà lus sur la touche physique.
 */
function pressed(event: KeyboardEvent, combo: string): boolean {
  const typed = shortcutFromEvent(event);
  if (!combo || !typed) return false;
  if (typed === combo) return true;
  const unshifted = typed.startsWith('Shift+') ? typed.slice(6) : null;
  return unshifted === combo && !/^[A-Z]$/.test(unshifted);
}

function normalize(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Projet du workspace qui contient `cwd` (sans casse : Windows). */
function projectOf(projects: Project[], cwd: string | null) {
  if (!cwd) return undefined;
  const folder = `${cwd.toLowerCase().replace(/[\\/]+$/, '')}\\`;
  return projects.find(project => folder.startsWith(`${project.path.toLowerCase()}\\`));
}

function shortDate(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
}

function tagsFromText(text: string) {
  return text.split(/[\s,]+/).map(tag => tag.replace(/^#/, '')).filter(Boolean);
}

type TaskModalProps = {
  /** Dossier courant du terminal suivi : le modal s'ouvre sur son projet s'il est dans le workspace. */
  cwd: string | null;
  onClose: () => void;
  /** Ouvre un terminal dans `project` et y lance Claude sur la tâche. */
  onSendToClaude: (project: string, task: Task) => void;
};

// Gestionnaire de tâches (Ctrl+Shift+Q) : tout au clavier, en deux temps comme lazygit. En
// navigation, chaque touche est une action ; en saisie, seuls Échap et (Ctrl+)Entrée en sont.
// Tant qu'il est ouvert, il prend tout le clavier : ni raccourci de l'app ni terminal.
export default function TaskModal({ cwd, onClose, onSendToClaude }: TaskModalProps) {
  const keys = useShortcutMap();
  const [config, setConfig] = useState<WorkspaceConfig | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [project, setProject] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({ status: 'todo', visibility: null });
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<Mode>({ kind: 'navigation' });
  // Sélection par id, et sa position pour retomber sur la voisine si elle sort de la liste.
  const [selection, setSelection] = useState<{ id: string | null; index: number }>({ id: null, index: 0 });
  const undoStack = useRef<Undo[]>([]);
  const root = useRef<HTMLDivElement>(null);

  const activePath = config?.activeWorkspace ?? null;
  const activeWorkspace = config?.workspaces.find(ws => ws.path === activePath) ?? null;
  const currentProject = projects?.find(other => other.path === project) ?? null;

  // Workspaces enregistrés (app_config_dir), lus à l'ouverture.
  useEffect(() => {
    let active = true;
    getWorkspaces()
      .then(result => {
        if (!active) return;
        setConfig(result);
        if (!result.activeWorkspace) setMode({ kind: 'workspaces', selected: 0 });
      })
      .catch(err => active && setLoadError(String(err)));
    return () => { active = false; };
  }, []);

  // Projets du workspace actif ; à l'ouverture : celui du terminal, sinon le dernier ouvert.
  const lastProject = activeWorkspace?.lastProject ?? null;
  const lastProjectRef = useRef(lastProject);
  useEffect(() => {
    lastProjectRef.current = lastProject;
  });
  useEffect(() => {
    if (!activePath) return;
    let active = true;
    listWorkspaceProjects(activePath)
      .then(list => {
        if (!active) return;
        setProjects(list);
        const start = projectOf(list, cwd) ?? list.find(other => other.path === lastProjectRef.current);
        setProject(start?.path ?? null);
        if (!start) setMode({ kind: 'projects', selected: 0 });
      })
      .catch(err => active && setLoadError(String(err)));
    return () => { active = false; };
    // Relu au changement de workspace seulement : le cwd ne compte qu'à l'ouverture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath]);

  // Projet affiché : filtres mémorisés, dernier projet, surveillance de son dossier .matrix.
  useEffect(() => {
    if (!project) return;
    setFilters(readFilters(project));
    setQuery('');
    undoStack.current = [];
    setLastProject(project).catch(() => {});
    watchTasks(project, () => setRevision(value => value + 1))
      .catch(err => notify.error(`Les modifications externes ne seront pas suivies : ${String(err)}`));
  }, [project]);
  useEffect(() => () => { void unwatchTasks().catch(() => {}); }, []);

  useEffect(() => {
    if (!project) return;
    let active = true;
    listTasks(project, filters.status, filters.visibility)
      .then(list => {
        if (!active) return;
        setTasks(list);
        setLoadError(null);
      })
      .catch(err => active && setLoadError(String(err)));
    return () => { active = false; };
  }, [project, filters, revision]);

  const visible = query.trim()
    ? tasks.filter(task => normalize(`${task.id} ${task.title} ${task.tags.join(' ')}`).includes(normalize(query.trim())))
    : tasks;
  const found = visible.findIndex(task => task.id === selection.id);
  const index = found >= 0 ? found : Math.max(0, Math.min(selection.index, visible.length - 1));
  const current: Task | undefined = visible[index];

  function select(position: number) {
    const clamped = Math.max(0, Math.min(position, visible.length - 1));
    setSelection({ id: visible[clamped]?.id ?? null, index: clamped });
  }

  function changeFilters(patch: Partial<Filters>) {
    if (!project) return;
    const nextFilters = { ...filters, ...patch };
    setFilters(nextFilters);
    saveFilters(project, nextFilters);
  }

  /** Lance une action, signale son échec, et relit la liste. */
  async function run(action: () => Promise<void>) {
    try {
      await action();
    } catch (err) {
      notify.error(String(err));
    }
    setRevision(value => value + 1);
  }

  /** Révision actuelle de la tâche, où qu'elle soit (une annulation peut viser une tâche hors filtre). */
  async function freshRevision(where: string, id: string) {
    const [open, archived] = await Promise.all([listTasks(where, 'all', null), listTasks(where, 'archived', null)]);
    return [...open, ...archived].find(task => task.id === id)?.revision ?? null;
  }

  /** Modifie `task` ; l'annulation remet les champs changés comme avant. */
  function patch(task: Task, change: TaskPatch, label: string) {
    if (!project) return;
    const where = project;
    const inverse = Object.fromEntries(Object.keys(change).map(key => [key, task[key as keyof TaskPatch]])) as TaskPatch;
    void run(async () => {
      await updateTask(where, task.id, task.revision, change);
      undoStack.current.push({
        label,
        run: async () => {
          const rev = await freshRevision(where, task.id);
          if (!rev) throw new Error(`Tâche « ${task.id} » introuvable.`);
          await updateTask(where, task.id, rev, inverse);
        },
      });
    });
  }

  function undo() {
    const last = undoStack.current.pop();
    if (!last) {
      notify.info('Rien à annuler.');
      return;
    }
    void run(async () => {
      await last.run();
      notify.success(`Annulé : ${last.label}`);
    });
  }

  function submitCreate(text: string) {
    if (!project) return;
    const where = project;
    const draft = parseQuickAdd(text);
    void run(async () => {
      const task = await createTask(where, draft);
      undoStack.current.push({ label: `création de ${task.id}`, run: () => deleteTask(where, task.id) });
      setSelection({ id: task.id, index });
      setMode({ kind: 'navigation' });
    });
  }

  function submitEdit(edit: Extract<Mode, { kind: 'edit' }>) {
    const task = tasks.find(other => other.id === edit.id);
    if (!task) return;
    if (edit.visibility !== task.visibility) warnVisibility(edit.visibility);
    patch(task, {
      title: edit.title, tags: tagsFromText(edit.tags), body: edit.body, priority: edit.priority, visibility: edit.visibility,
    }, `modification de ${task.id}`);
    setMode({ kind: 'navigation' });
  }

  function remove(task: Task) {
    if (!project) return;
    const where = project;
    void run(async () => {
      const removed = await deleteTask(where, task.id);
      const text = removed.text;
      if (text === null) {
        notify.info('Fichier illisible supprimé : pas d’annulation possible.');
        return;
      }
      undoStack.current.push({ label: `suppression de ${task.id}`, run: () => restoreTask(where, removed.file, text) });
      notify.success(`Tâche ${task.id} supprimée (${keys.taskUndo || 'U'} pour annuler)`);
    });
  }

  /** Prévient des limites du changement de visibilité (historique Git, projet sans Git). */
  function warnVisibility(visibility: TaskVisibility) {
    if (visibility === 'private' && currentProject?.git) {
      notify.info('Si elle était déjà commitée, elle reste dans l’historique Git.');
    }
    if (visibility === 'shared' && currentProject && !currentProject.git) {
      notify.info('Projet sans Git : une tâche partagée ne l’est avec personne.');
    }
  }

  function toggleVisibility(task: Task) {
    const visibility: TaskVisibility = task.visibility === 'shared' ? 'private' : 'shared';
    warnVisibility(visibility);
    patch(task, { visibility }, `visibilité de ${task.id}`);
  }

  function pickProject(path: string) {
    setProject(path);
    setMode({ kind: 'navigation' });
  }

  function changeWorkspace(change: Promise<WorkspaceConfig>) {
    change
      .then(result => {
        setConfig(result);
        setProject(null);
        setProjects(null);
        setTasks([]);
        setMode(result.activeWorkspace ? { kind: 'projects', selected: 0 } : { kind: 'workspaces', selected: 0 });
      })
      .catch(err => notify.error(String(err)));
  }

  /** Dossier parent du terminal : la proposition la plus probable pour un workspace. */
  const suggestedWorkspace = cwd ? cwd.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '') : '';

  /** Navigation : une touche, une action (raccourcis modifiables, portée « tasks »). */
  function navigationKey(event: KeyboardEvent) {
    const is = (id: ShortcutId) => pressed(event, keys[id]);
    if (is('taskDown') || is('taskDownAlt')) select(index + 1);
    else if (is('taskUp') || is('taskUpAlt')) select(index - 1);
    else if (is('taskProject')) {
      setMode({ kind: 'projects', selected: Math.max(0, projects?.findIndex(other => other.path === project) ?? 0) });
    } else if (!project) return;
    else if (is('taskNew')) setMode({ kind: 'create', text: '' });
    else if (is('taskSearch')) setMode({ kind: 'search' });
    else if (is('taskVisibilityFilter')) changeFilters({ visibility: following(VISIBILITIES, filters.visibility) });
    else if (is('taskStatusFilter')) changeFilters({ status: following(STATUS_VIEWS, filters.status) });
    else if (is('taskUndo')) undo();
    else if (!current) return;
    else if (is('taskDelete')) remove(current);
    else if (current.problem && isTaskAction(event)) {
      notify.error(`Tâche illisible, corrige son fichier (${current.file}) : ${current.problem}`);
    } else if (is('taskEdit') || is('taskEditAlt')) {
      setMode({
        kind: 'edit', id: current.id, title: current.title, tags: current.tags.join(', '), body: current.body,
        priority: current.priority, visibility: current.visibility,
      });
    } else if (is('taskToggle')) {
      patch(current, { status: current.status === 'todo' ? 'done' : 'todo' }, `statut de ${current.id}`);
    } else if (is('taskHigh')) patch(current, { priority: 'high' }, `priorité de ${current.id}`);
    else if (is('taskMedium')) patch(current, { priority: 'medium' }, `priorité de ${current.id}`);
    else if (is('taskLow')) patch(current, { priority: 'low' }, `priorité de ${current.id}`);
    else if (is('taskVisibility')) toggleVisibility(current);
    else if (is('taskArchive')) patch(current, { archived: !current.archived }, `archivage de ${current.id}`);
    else if (is('taskClaude')) {
      onSendToClaude(project, current);
      onClose();
    }
  }

  /** Touche d'une action sur la tâche sélectionnée (refusée sur une tâche illisible). */
  function isTaskAction(event: KeyboardEvent) {
    const actions: ShortcutId[] = [
      'taskEdit', 'taskEditAlt', 'taskToggle', 'taskHigh', 'taskMedium', 'taskLow', 'taskVisibility', 'taskArchive', 'taskClaude',
    ];
    return actions.some(id => pressed(event, keys[id]));
  }

  /** Listes de projets et de workspaces : mêmes touches de déplacement, Entrée choisit. */
  function listKey(event: KeyboardEvent, selected: number, count: number, move: (to: number) => void) {
    if (pressed(event, keys.taskDown) || pressed(event, keys.taskDownAlt)) move(Math.min(selected + 1, count - 1));
    else if (pressed(event, keys.taskUp) || pressed(event, keys.taskUpAlt)) move(Math.max(selected - 1, 0));
  }

  function onKey(event: KeyboardEvent) {
    const field = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
      || event.target instanceof HTMLSelectElement;
    if (event.key === 'Escape' || event.key === 'q') {
      event.preventDefault();
      event.stopPropagation();
      if (mode.kind === 'navigation') onClose();
      else if (mode.kind === 'search') {
        setQuery('');
        setMode({ kind: 'navigation' });
      } else if (mode.kind === 'addWorkspace') setMode({ kind: 'workspaces', selected: 0 });
      else if (mode.kind === 'workspaces') setMode(activePath ? { kind: 'projects', selected: 0 } : { kind: 'navigation' });
      else if (mode.kind === 'projects' && !project) onClose();
      else setMode({ kind: 'navigation' });
      return;
    }

    // Saisie : le texte reste au champ ; Entrée (champ d'une ligne) ou Ctrl+Entrée valide.
    if (field) {
      const submit = event.key === 'Enter' && (event.ctrlKey || event.target instanceof HTMLInputElement);
      if (!submit) return;
      event.preventDefault();
      if (mode.kind === 'create') submitCreate(mode.text);
      else if (mode.kind === 'edit') submitEdit(mode);
      else if (mode.kind === 'search') setMode({ kind: 'navigation' });
      else if (mode.kind === 'addWorkspace') changeWorkspace(addWorkspace(mode.path.trim(), mode.create));
      return;
    }

    // Hors champ, aucune frappe ne ressort du modal.
    event.preventDefault();
    event.stopPropagation();
    if (pressed(event, keys.openTasks)) onClose();
    else if (mode.kind === 'navigation') navigationKey(event);
    else if (mode.kind === 'projects') {
      const list = projects ?? [];
      listKey(event, mode.selected, list.length, selected => setMode({ kind: 'projects', selected }));
      if (event.key === 'Enter' && list[mode.selected]) pickProject(list[mode.selected].path);
      else if (event.key.toLowerCase() === 'w') setMode({ kind: 'workspaces', selected: 0 });
    } else if (mode.kind === 'workspaces') {
      const list = config?.workspaces ?? [];
      const target = list[mode.selected];
      listKey(event, mode.selected, list.length, selected => setMode({ kind: 'workspaces', selected }));
      const key = event.key.toLowerCase();
      if (event.key === 'Enter' && target) changeWorkspace(setActiveWorkspace(target.path));
      else if (key === 'o') setMode({ kind: 'addWorkspace', path: suggestedWorkspace, create: false });
      else if (key === 'n') setMode({ kind: 'addWorkspace', path: suggestedWorkspace ? `${suggestedWorkspace}\\` : '', create: true });
      else if ((key === 'x' || event.key === 'Delete') && target) changeWorkspace(removeWorkspace(target.path));
    }
  }

  // Écoute en capture sur la fenêtre : passe avant xterm, CodeMirror et le Échap du Modal.
  const latestKey = useRef(onKey);
  useEffect(() => {
    latestKey.current = onKey;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => latestKey.current(event);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, []);

  // Retour en navigation : le clavier revient au modal (le champ vient de disparaître).
  useEffect(() => {
    if (mode.kind === 'navigation' || mode.kind === 'projects' || mode.kind === 'workspaces') root.current?.focus();
  }, [mode.kind]);

  function addInstructions() {
    if (!project) return;
    addTaskInstructions(project)
      .then(added => notify.success(added ? 'Convention des tâches ajoutée au CLAUDE.md du projet.' : 'Le CLAUDE.md du projet la contient déjà.'))
      .catch(err => notify.error(String(err)));
  }

  const help: [string, string][] = mode.kind === 'navigation'
    ? [
      [keys.taskNew, 'nouvelle'], [keys.taskEdit, 'modifier'], [keys.taskToggle, 'terminer'], ['1-3', 'priorité'],
      [keys.taskVisibility, 'privée'], [keys.taskArchive, 'archiver'], [keys.taskDelete, 'supprimer'], [keys.taskUndo, 'annuler'],
      [keys.taskClaude, 'Claude'], [keys.taskSearch, 'chercher'], [`${keys.taskVisibilityFilter} ${keys.taskStatusFilter}`, 'filtres'],
      [keys.taskProject, 'projet'], ['Échap q', 'fermer'],
    ]
    : mode.kind === 'projects' ? [['Entrée', 'ouvrir'], ['W', 'workspaces'], ['Échap', 'retour']]
    : mode.kind === 'workspaces' ? [['Entrée', 'activer'], ['O', 'ajouter un dossier'], ['N', 'créer'], ['X', 'retirer de la liste'], ['Échap', 'retour']]
    : mode.kind === 'edit' ? [['Ctrl+Entrée', 'enregistrer'], ['Échap q', 'annuler']]
    : [['Entrée', 'valider'], ['Échap q', 'annuler']];

  return (
    <Modal labelledBy="tasks-title" onClose={onClose} className="mt-[8vh] flex h-[200vh] max-h-[80vh] w-[min(52rem,92vw)] flex-col self-start">
      <div ref={root} tabIndex={-1} {...{ [EXCLUSIVE_KEYBOARD_ATTRIBUTE]: '' }} className="flex min-h-0 flex-1 flex-col outline-none">
        <header className="flex flex-wrap items-center gap-2 border-b border-slate-700 px-4 py-3">
          <Icon icon="hugeicons:task-01" aria-hidden="true" className="size-5 text-sky-300" />
          <h2 id="tasks-title" className="font-medium">
            {currentProject ? `${currentProject.icon ? `${currentProject.icon} ` : ''}${currentProject.name}` : 'Tâches'}
          </h2>
          {activeWorkspace && <span className="text-xs text-slate-400">· {activeWorkspace.name}</span>}
          {currentProject && !currentProject.git && (
            <span className="flex items-center gap-1 text-xs text-amber-300" title="Les tâches partagées ne le sont avec personne">
              <Icon icon="hugeicons:alert-02" aria-hidden="true" className="size-3.5" />
              sans Git
            </span>
          )}
          <span className="ml-auto flex items-center gap-1.5 text-xs">
            <Chip label="Visibilité" value={VISIBILITY_LABELS[filters.visibility ?? 'all']} />
            <Chip label="Statut" value={STATUS_LABELS[filters.status]} />
            {project && (
              <button
                type="button"
                onClick={addInstructions}
                title="Ajouter la convention des tâches au CLAUDE.md du projet"
                className="flex items-center gap-1 rounded-md border border-slate-600 px-2 py-0.5 text-slate-300 hover:border-sky-500 hover:text-sky-200"
              >
                <Icon icon="hugeicons:claude" aria-hidden="true" className="size-3.5" />
                CLAUDE.md
              </button>
            )}
          </span>
        </header>

        <div className="min-h-0 flex-1 overflow-auto p-2">
          {loadError && <p role="alert" className="px-2 py-1 text-red-300">{loadError}</p>}
          {mode.kind === 'projects' ? (
            <Picker
              label="Projets"
              items={(projects ?? []).map(item => ({
                key: item.path,
                content: <>{item.icon && <span>{item.icon}</span>}<span>{item.name}</span>{!item.git && <span className="text-xs opacity-60">sans Git</span>}</>,
              }))}
              selected={mode.selected}
              empty={activePath ? 'Aucun projet dans ce workspace.' : 'Aucun workspace : W pour en ajouter un.'}
              onPick={position => { if (projects?.[position]) pickProject(projects[position].path); }}
            />
          ) : mode.kind === 'workspaces' ? (
            <Picker
              label="Workspaces"
              items={(config?.workspaces ?? []).map(item => ({
                key: item.path,
                content: <>
                  <Icon icon="hugeicons:folder-01" aria-hidden="true" className="size-4 shrink-0" />
                  <span>{item.name}</span>
                  <span className="truncate text-xs opacity-60">{item.path}</span>
                  {item.path === activePath && <span className="ml-auto text-xs text-sky-300">actif</span>}
                </>,
              }))}
              selected={mode.selected}
              empty="Aucun workspace. O : ajouter un dossier existant · N : en créer un."
              onPick={position => {
                const target = config?.workspaces[position];
                if (target) changeWorkspace(setActiveWorkspace(target.path));
              }}
            />
          ) : mode.kind === 'addWorkspace' ? (
            <label className="flex flex-col gap-1 px-2 py-1">
              <span className="text-slate-300">{mode.create ? 'Dossier du workspace à créer' : 'Dossier existant à ajouter comme workspace'}</span>
              <input
                autoFocus
                value={mode.path}
                onChange={event => setMode({ ...mode, path: event.target.value })}
                spellCheck={false}
                placeholder="C:\Users\moi\dev"
                className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </label>
          ) : (
            <>
              {mode.kind === 'create' && (
                <QuickAddInput
                  value={mode.text}
                  tags={[...new Set(tasks.flatMap(task => task.tags))].sort()}
                  onChange={text => setMode({ kind: 'create', text })}
                />
              )}
              {(mode.kind === 'search' || query) && (
                <input
                  autoFocus={mode.kind === 'search'}
                  readOnly={mode.kind !== 'search'}
                  aria-label="Rechercher une tâche"
                  placeholder="Rechercher (id, titre, tag)"
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  spellCheck={false}
                  className="mb-2 w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              )}
              {mode.kind === 'edit' ? (
                <EditForm edit={mode} onChange={setMode} />
              ) : (
                <TaskList tasks={visible} selected={index} onSelect={select} empty={
                  !project ? `Choisis un projet (${keys.taskProject || 'Tab'}).`
                  : query ? 'Aucune tâche ne correspond.'
                  : `Aucune tâche (${STATUS_LABELS[filters.status].toLowerCase()}). ${keys.taskNew || 'N'} pour en créer une.`
                } />
              )}
            </>
          )}
        </div>

        {current && (mode.kind === 'navigation' || mode.kind === 'search') && (
          <section aria-label="Détail de la tâche" className="border-t border-slate-700 px-4 py-2 text-xs">
            <p className="font-mono text-slate-400">{current.file}</p>
            {current.problem && <p role="alert" className="mt-1 text-red-300">⚠️ {current.problem}</p>}
            {current.body && <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-slate-300">{current.body}</p>}
          </section>
        )}

        <footer className="border-t border-slate-700 px-4 py-2 text-xs text-slate-400">
          {help.filter(([key]) => key.trim()).map(([key, label]) => (
            <span key={label} className="mr-3 inline-block">
              <kbd className="rounded border border-slate-600 px-1 font-mono text-[11px] text-slate-300">{key}</kbd> {label}
            </span>
          ))}
        </footer>
      </div>
    </Modal>
  );
}

function Chip({ label, value }: { label: string; value: string }) {
  return (
    <span aria-label={`${label} : ${value}`} className="rounded-md border border-slate-600 px-2 py-0.5 text-slate-300">
      [{value} ▾]
    </span>
  );
}

/** Liste triée par Rust (statut, priorité, ancienneté) : un séparateur par groupe. */
function TaskList({ tasks, selected, onSelect, empty }: {
  tasks: Task[]; selected: number; onSelect: (index: number) => void; empty: string;
}) {
  const groupOf = (task: Task) => (task.status === 'done' ? 'done' : task.priority);
  const doneCount = tasks.filter(task => task.status === 'done').length;
  if (tasks.length === 0) return <p className="px-2 py-1 text-slate-400">{empty}</p>;
  return (
    <ul role="listbox" aria-label="Tâches" className="flex flex-col">
      {tasks.map((task, position) => {
        const group = groupOf(task);
        const header = position === 0 || groupOf(tasks[position - 1]) !== group;
        const done = task.status === 'done';
        return (
          <li key={`${task.id}-${task.file}`} role="presentation">
            {header && (
              <p className={`px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 ${position > 0 ? 'mt-2' : ''}`}>
                {group === 'done' ? `Terminées (${doneCount})` : PRIORITY_LABELS[group]}
              </p>
            )}
            <div
              role="option"
              aria-selected={position === selected}
              ref={element => { if (position === selected) element?.scrollIntoView({ block: 'nearest' }); }}
              onClick={() => onSelect(position)}
              className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-1.5 ${
                position === selected ? 'bg-sky-700 text-white' : done ? 'text-slate-500' : 'text-slate-200'
              }`}
            >
              <span aria-label={task.problem ? 'illisible' : done ? 'terminée' : 'à faire'} className="w-4 shrink-0 text-center">
                {task.problem ? '⚠️' : done ? '✓' : '○'}
              </span>
              <span className="w-12 shrink-0 font-mono text-xs opacity-70">{task.id}</span>
              <span className={`truncate ${done ? 'line-through' : ''}`}>{task.title}</span>
              {task.visibility === 'private' && (
                <Icon icon="hugeicons:lock" aria-label="privée" className="size-3.5 shrink-0 opacity-80" />
              )}
              {task.archived && <Icon icon="hugeicons:archive" aria-label="archivée" className="size-3.5 shrink-0 opacity-80" />}
              <span className="ml-auto flex shrink-0 items-center gap-2 text-xs opacity-75">
                {task.tags.map(tag => <span key={tag}>#{tag}</span>)}
                <span className="w-10 text-right">{shortDate(task.created)}</span>
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Picker({ label, items, selected, empty, onPick }: {
  label: string; items: { key: string; content: ReactNode }[]; selected: number; empty: string; onPick: (index: number) => void;
}) {
  if (items.length === 0) return <p className="px-2 py-1 text-slate-400">{empty}</p>;
  return (
    <ul role="listbox" aria-label={label} className="flex flex-col gap-0.5">
      {items.map((item, position) => (
        <li
          key={item.key}
          role="option"
          aria-selected={position === selected}
          ref={element => { if (position === selected) element?.scrollIntoView({ block: 'nearest' }); }}
          onClick={() => onPick(position)}
          className={`flex cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 ${position === selected ? 'bg-sky-700 text-white' : 'text-slate-200'}`}
        >
          {item.content}
        </li>
      ))}
    </ul>
  );
}

const PRIORITY_COLORS: Record<TaskPriority, string> = { high: 'text-red-300', medium: 'text-amber-300', low: 'text-emerald-300' };

function tokenColor(token: QuickAddToken) {
  if (token.kind === 'priority') return `${PRIORITY_COLORS[token.priority]} font-semibold`;
  if (token.kind === 'tag') return 'text-sky-300';
  if (token.kind === 'visibility') return 'text-violet-300';
  return 'text-slate-100';
}

/**
 * Saisie rapide colorée : le texte du champ est transparent (curseur et sélection restent
 * natifs), un miroir aux mêmes dimensions affiche dessous les mots-clés reconnus en couleur.
 */
function QuickAddInput({ value, tags, onChange }: { value: string; tags: string[]; onChange: (text: string) => void }) {
  const mirror = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(value.length);
  const [selected, setSelected] = useState(0);
  const completion = quickAddCompletion(value, caret, tags);
  const choice = completion ? Math.min(selected, completion.options.length - 1) : 0;
  const box = 'w-full whitespace-pre rounded-md border px-3 py-2 font-[inherit]';

  function follow(target: HTMLInputElement) {
    if (mirror.current) mirror.current.scrollLeft = target.scrollLeft;
    setCaret(target.selectionStart ?? target.value.length);
  }

  // Tab complète le mot sous le curseur ; ↑/↓ choisissent parmi les propositions.
  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (!completion) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const count = completion.options.length;
      setSelected((choice + (event.key === 'ArrowDown' ? 1 : count - 1)) % count);
    } else if (event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      const rest = value.slice(completion.end);
      const inserted = completion.options[choice] + (rest.startsWith(' ') ? '' : ' ');
      const next = completion.start + inserted.length;
      onChange(value.slice(0, completion.start) + inserted + rest);
      setCaret(next);
      setSelected(0);
      requestAnimationFrame(() => input.current?.setSelectionRange(next, next));
    }
  }

  return (
    <div className="relative mb-2">
      <div ref={mirror} aria-hidden="true" className={`${box} pointer-events-none absolute inset-0 overflow-hidden border-transparent`}>
        {quickAddTokens(value).map((token, position) => (
          <span key={position} className={tokenColor(token)}>{token.text}</span>
        ))}
      </div>
      <input
        autoFocus
        aria-label="Nouvelle tâche : titre, !high / !medium / !low, #tag, @private"
        placeholder="Titre !high #tag @private"
        ref={input}
        value={value}
        onChange={event => { onChange(event.target.value); setSelected(0); }}
        onKeyDown={onKeyDown}
        onScroll={event => follow(event.currentTarget)}
        onSelect={event => follow(event.currentTarget)}
        spellCheck={false}
        aria-autocomplete="list"
        aria-controls="quick-add-completion"
        aria-expanded={!!completion}
        className={`${box} relative border-sky-600 bg-transparent text-transparent caret-slate-100 selection:bg-sky-700/60 placeholder:text-slate-500 focus:outline-none`}
      />
      {completion && (
        <ul id="quick-add-completion" role="listbox" aria-label="Complétions (Tab)" className="absolute left-0 top-full z-10 mt-1 max-h-48 min-w-40 overflow-auto rounded-md border border-slate-700 bg-slate-900 py-1 shadow-lg">
          {completion.options.map((option, position) => (
            <li
              key={option}
              role="option"
              aria-selected={position === choice}
              className={`flex justify-between gap-4 px-3 py-0.5 ${position === choice ? 'bg-sky-900/60' : ''}`}
            >
              <span className={tokenColor(quickAddTokens(option)[0])}>{option}</span>
              {position === choice && <span className="text-xs text-slate-500">Tab</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EditForm({ edit, onChange }: {
  edit: Extract<Mode, { kind: 'edit' }>; onChange: (mode: Mode) => void;
}) {
  const field = 'rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 focus:border-sky-500 focus:outline-none';
  return (
    <form className="flex flex-col gap-2 px-1" onSubmit={event => event.preventDefault()}>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-slate-400">Titre ({edit.id})</span>
        <input autoFocus value={edit.title} onChange={event => onChange({ ...edit, title: event.target.value })} className={field} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-slate-400">Priorité</span>
          <select
            value={edit.priority}
            onChange={event => onChange({ ...edit, priority: event.target.value as TaskPriority })}
            className={`${field} ${PRIORITY_COLORS[edit.priority]}`}
          >
            {(Object.keys(PRIORITY_LABELS) as TaskPriority[]).map(priority => (
              <option key={priority} value={priority} className="text-slate-100">{PRIORITY_LABELS[priority]}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-slate-400">Visibilité</span>
          <select
            value={edit.visibility}
            onChange={event => onChange({ ...edit, visibility: event.target.value as TaskVisibility })}
            className={field}
          >
            <option value="shared">Partagée (versionnée avec Git)</option>
            <option value="private">Privée (ignorée par Git)</option>
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-slate-400">Tags (séparés par des virgules)</span>
        <input value={edit.tags} onChange={event => onChange({ ...edit, tags: event.target.value })} spellCheck={false} className={field} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-slate-400">Description (Markdown)</span>
        <textarea
          value={edit.body}
          rows={10}
          onChange={event => onChange({ ...edit, body: event.target.value })}
          className={`${field} font-mono text-xs`}
        />
      </label>
    </form>
  );
}
