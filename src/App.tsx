import { Channel, invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import BottomBar from './components/BottomBar';
import { joinPath } from './components/ExplorerSidebar';
import ExplorerTabs from './components/ExplorerTabs';
import FilePreview from './components/FilePreview';
import ResultsPanel from './components/ResultsPanel';
import ScopedCommandModal from './components/ScopedCommandModal';
import TaskModal from './components/TaskModal';
import TerminalView from './components/TerminalView';
import WorkspaceTabs, { paneOf, panesOf, type TerminalPane, type WorkspaceTab } from './components/WorkspaceTabs';
import { CloseFilesContext, OpenDiffContext, OpenFileContext } from './context/openFileContext';
import DiffView from './components/DiffView';
import type { Finder } from './types/find';
import { AppToaster, notify } from './ui/Toaster';
import { AGENT_COMMAND, CONFIRM_KILL, DEFAULT_AGENT_COMMAND, FAVORITE_FOLDER, HIDE_HIDDEN_FILES, PANEL_OPACITIES, PANEL_OPACITY, TAB_COMMANDS, parseTabCommands, useBooleanSetting, useChoiceSetting, useTextSetting } from './utils/settings';
import { exclusiveKeyboard, useShortcutAction } from './utils/shortcuts';
import type { Task } from './types/tasks';
import { useActiveTheme, useApplyTheme } from './utils/theme';
import { ZOOM_STEP, applyZoom, readZoom } from './utils/zoom';

import type { Position } from './utils/editorDiagnostics';
import { popOrigin, pushOrigin } from './utils/editorNavigation';
import { toggleResults, type ResultsTab } from './utils/resultsPanel';

import WorkspaceEditModal from './components/WorkspaceEditModal';

import './App.css';

/** Position de chaque volet (colonne x, rang y, tailles en %), dans l'ordre de leur clé. */
function paneLayout(tab: Extract<WorkspaceTab, { kind: 'terminal' }>) {
  return tab.columns
    .flatMap((column, x) => column.panes.map((pane, y) => ({
      pane, x, y, width: 100 / tab.columns.length, height: 100 / column.panes.length,
    })))
    .sort((a, b) => a.pane.key - b.pane.key);
}

/** Dernier dossier courant d'un terminal, repris au prochain lancement. */
const LAST_CWD = 'matrix.lastCwd';

/** Fichiers ouverts, repris au prochain lancement. */
const OPEN_FILES = 'matrix.openFiles';
/** `active` : fichier affiché (à gauche s'il y en a deux), null pour un terminal ; `side` : fichier de droite. */
type OpenFiles = { files: { path: string; preview: boolean }[]; active: string | null; side: string | null };

function readOpenFiles(): OpenFiles {
  try {
    const { files, active, side }: Partial<OpenFiles> = JSON.parse(localStorage.getItem(OPEN_FILES) ?? '{}') ?? {};
    return {
      files: (Array.isArray(files) ? files : []).filter(file => typeof file?.path === 'string'),
      active: active ?? null,
      side: side ?? null,
    };
  } catch {
    return { files: [], active: null, side: null };
  }
}

/** Au lancement : un terminal dans le dernier dossier, puis les fichiers de la session précédente. */
function firstTabs() {
  const { files, active, side } = readOpenFiles();
  const tabs: WorkspaceTab[] = [
    { kind: 'terminal', key: 1, columns: [{ panes: [{ key: 1, cwd: localStorage.getItem(LAST_CWD), exited: false }] }], focus: 1 },
    ...files.map(({ path, preview }, index): WorkspaceTab => ({
      kind: 'editor', key: index + 2, path, dirty: false, preview: preview === true, asleep: true,
    })),
  ];
  const keyOf = (path: string | null) => tabs.find(tab => tab.kind === 'editor' && tab.path === path)?.key;
  const activeKey = keyOf(active) ?? 1;
  const sideKey = keyOf(side) ?? null;
  return { tabs, activeKey, sideKey: sideKey === activeKey ? null : sideKey };
}

export default function App() {
  useApplyTheme(useActiveTheme());
  const [panelOpacity] = useChoiceSetting(PANEL_OPACITY, PANEL_OPACITIES, '100');
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--matrix-panel-opacity', `${panelOpacity}%`);
  }, [panelOpacity]);

  const [initial] = useState(firstTabs);
  const nextKey = useRef(initial.tabs.length + 1);
  const [tabs, setTabs] = useState(initial.tabs);
  /** Onglet qui a le clavier : celui de gauche (ou le seul affiché), ou celui de droite. */
  const [activeKey, setActiveKey] = useState<number | null>(initial.activeKey);
  // Deux onglets côte à côte : `sideKey` reste à droite, les autres s'affichent à gauche (`mainKey`).
  const [mainKey, setMainKey] = useState<number | null>(initial.activeKey);
  const [sideKey, setSideKey] = useState<number | null>(initial.sideKey);
  const isShown = (key: number) => key === mainKey || key === sideKey;
  const [lastTerminalKey, setLastTerminalKey] = useState<number | null>(1);
  const [revision, setRevision] = useState(0);
  const [explorerVisible, setExplorerVisible] = useState(true);
  useShortcutAction('toggleExplorer', () => setExplorerVisible(visible => !visible));
  // Même zoom natif que les paramètres, d'un pas (10 %), borné à 50–200 %.
  useShortcutAction('zoomIn', () => void applyZoom(readZoom() + ZOOM_STEP).catch(() => { }));
  useShortcutAction('zoomOut', () => void applyZoom(readZoom() - ZOOM_STEP).catch(() => { }));
  useShortcutAction('resetZoom', () => void applyZoom(1).catch(() => { }));
  // Même réglage que « Masquer les fichiers cachés » des paramètres.
  const [hideHidden, setHideHidden] = useBooleanSetting(HIDE_HIDDEN_FILES, false);
  useShortcutAction('toggleHiddenFiles', () => setHideHidden(!hideHidden));

  // Focus dans l'explorateur (affiché au besoin) sur sa première entrée, puis retour à
  // l'élément qui l'avait avant (terminal, éditeur).
  const explorer = useRef<HTMLDivElement>(null);
  const focusBeforeExplorer = useRef<Element | null>(null);
  useShortcutAction('toggleExplorerFocus', () => {
    const container = explorer.current;
    if (!container) return;
    if (container.contains(document.activeElement)) {
      const previous = focusBeforeExplorer.current;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
      return;
    }
    focusBeforeExplorer.current = document.activeElement;
    setExplorerVisible(true);
    // Après l'affichage : un élément masqué (display: none) ne peut pas prendre le focus.
    requestAnimationFrame(() => {
      const entry = container.querySelector<HTMLElement>('ul button')
        ?? container.querySelector<HTMLElement>('button:not(:disabled)');
      entry?.focus();
    });
  });
  const [confirmKill] = useBooleanSetting(CONFIRM_KILL, true);
  // Terminaux dont une commande tourne : lus seulement à la fermeture, pas d'affichage.
  const busyTerminals = useRef(new Set<number>());

  useEffect(() => {
    const files = tabs.flatMap(tab => (tab.kind === 'editor' ? [{ path: tab.path, preview: tab.preview }] : []));
    const pathOf = (key: number | null) => {
      const tab = tabs.find(other => other.key === key);
      return tab?.kind === 'editor' ? tab.path : null;
    };
    const open: OpenFiles = { files, active: pathOf(mainKey), side: pathOf(sideKey) };
    localStorage.setItem(OPEN_FILES, JSON.stringify(open));
  }, [tabs, mainKey, sideKey]);

  // Fichier rouvert au lancement et affiché : il reste chargé ensuite, même masqué.
  useEffect(() => {
    const wakes = (tab: WorkspaceTab) =>
      tab.kind === 'editor' && !!tab.asleep && (tab.key === mainKey || tab.key === sideKey);
    setTabs(current => (
      current.some(wakes) ? current.map(tab => (wakes(tab) ? { ...tab, asleep: false } : tab)) : current
    ));
  }, [mainKey, sideKey]);

  // Fermer l'application avec un fichier non enregistré (attente d'autosave ou
  // sauvegarde suspendue) demande confirmation. Les onglets sont lus via une ref
  // pour n'enregistrer l'écouteur qu'une fois.
  const tabsRef = useRef(tabs);
  useEffect(() => {
    tabsRef.current = tabs;
  });

  // Mise à jour publiée sur GitHub : proposée au lancement. Un échec (hors ligne,
  // pas encore de latest.json) reste silencieux, ce n'est pas une action de l'utilisateur.
  useEffect(() => {
    let active = true;
    invoke<string | null>('check_update')
      .then(version => {
        if (active && version) notify.update(version, () => invoke('install_update'));
      })
      .catch(error => console.warn(error));
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    getCurrentWindow()
      .onCloseRequested(event => {
        const unsaved = tabsRef.current.filter(tab => tab.kind === 'editor' && tab.dirty).length;
        if (unsaved > 0 && !window.confirm(
          `${unsaved} fichier${unsaved > 1 ? 's ne sont' : " n'est"} pas enregistré${unsaved > 1 ? 's' : ''}. Quitter quand même ?`,
        )) {
          event.preventDefault();
        }
      })
      .then(stop => {
        if (cancelled) stop();
        else unlisten = stop;
      })
      .catch(() => { });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // L'explorateur suit le dernier terminal affiché, même quand un fichier est au premier plan.
  const terminals = tabs.filter(tab => tab.kind === 'terminal');
  const followed = terminals.find(tab => tab.key === lastTerminalKey) ?? terminals[0];
  const followedPane = followed && paneOf(followed);
  const cwd = followedPane?.cwd ?? null;
  const activeTab = tabs.find(tab => tab.key === activeKey);
  const activeFilePath = activeTab?.kind === 'editor' ? activeTab.path : null;

  // Terminal express (Ctrl+M) : commande ponctuelle dans le projet du fichier actif.
  const [scopedOpen, setScopedOpen] = useState(false);
  const [scopedFile, setScopedFile] = useState<string | null>(null);
  useShortcutAction(
    'scopedCommand',
    () => {
      if (!activeFilePath) return;
      setScopedFile(activeFilePath);
      setScopedOpen(true);
    },
    () => activeFilePath !== null && !!document.activeElement?.closest('[data-editor-pane]'),
  );

  // Changements faits hors de Matrix (autre éditeur, autre terminal, commit…) :
  // le dépôt (ou le dossier) est surveillé, explorateur et panneau Git se relisent.
  // La surveillance suivante remplace la précédente côté Rust.
  useEffect(() => {
    if (!cwd) return;
    let active = true;
    const onChange = new Channel<null>();
    onChange.onmessage = () => { if (active) setRevision(value => value + 1); };
    invoke('watch_directory', { path: cwd, onChange }).catch(() => {
      // Dossier impossible à surveiller : le prompt et « Actualiser » restent disponibles.
    });
    return () => { active = false; };
  }, [cwd]);

  // Écriture vers le PowerShell de chaque onglet terminal, enregistrée par TerminalView.
  const terminalInputs = useRef(new Map<number, (data: string) => void>());
  // Commande à taper au premier prompt d'un nouveau volet (profil chargé), par clé de volet.
  const pendingCommands = useRef(new Map<number, string>());

  // Gestionnaire de tâches (Ctrl+Shift+Q ou bouton de la barre d'onglets).
  const [tasksOpen, setTasksOpen] = useState(false);
  useShortcutAction('openTasks', () => setTasksOpen(true));

  // « Envoyer à Claude » : nouveau terminal dans le projet, qui lance claude sur la tâche.
  // Guillemets doubles PowerShell : ` " et $ sont échappés par un accent grave.
  function sendTaskToClaude(project: string, task: Task) {
    const prompt = `Réalise la tâche ${task.id} (${task.file}). Passe-la en done quand c'est fini.`;
    const tab = newTerminalTab(project);
    pendingCommands.current.set(tab.key, `claude "${prompt.replace(/[`"$]/g, '`$&')}"\r`);
    addTab(tab);
  }
  // Recherche par volet de terminal (clé du volet) et par fichier (clé de l'onglet) ;
  // les clés viennent du même compteur, donc ne se chevauchent pas.
  const finders = useRef(new Map<number, Finder>());
  const finderOfActiveTab = () => {
    if (!activeTab) return undefined;
    return finders.current.get(activeTab.kind === 'terminal' ? paneOf(activeTab).key : activeTab.key);
  };

  // Fil d'Ariane : envoie un Set-Location au terminal suivi et l'affiche.
  // Échap vide la ligne en cours (PSReadLine) ; les apostrophes, droites ou
  // typographiques, sont doublées pour rester dans la chaîne littérale.
  function navigateTo(path: string) {
    if (!followed || !followedPane || followedPane.exited) return;
    const literal = path.replace(/['‘’‚‛]/g, '$&$&');
    terminalInputs.current.get(followedPane.key)?.(`\x1bSet-Location -LiteralPath '${literal}'\r`);
    selectTab(followed.key);
  }

  function selectTab(key: number | null, list = tabs) {
    setActiveKey(key);
    if (key !== sideKey) setMainKey(key);
    if (list.find(tab => tab.key === key)?.kind === 'terminal') setLastTerminalKey(key);
  }

  /** Onglets fermés : le voisin prend la place de celui qui était affiché, comme VS Code. */
  function settle(rest: WorkspaceTab[]) {
    const left = (list: WorkspaceTab[]) => list.filter(tab => tab.key !== sideKey);
    const index = left(tabs).findIndex(tab => tab.key === mainKey);
    const side = rest.find(tab => tab.key === sideKey);
    const others = left(rest);
    // Plus rien à gauche : l'onglet de droite reste seul.
    const main = others.find(tab => tab.key === mainKey) ?? others[Math.min(index, others.length - 1)] ?? side;
    if (!side || side === main) setSideKey(null);
    setMainKey(main?.key ?? null);
    const next = side && activeKey === sideKey ? side : main;
    setActiveKey(next?.key ?? null);
    if (next?.kind === 'terminal') setLastTerminalKey(next.key);
  }

  // Garde l'onglet affiché à droite, à côté du fichier le plus proche dans la barre (sinon
  // d'un terminal) ; déjà côte à côte, l'onglet qui a le clavier reste seul.
  function toggleSideBySide() {
    if (sideKey !== null) {
      setSideKey(null);
      setMainKey(activeKey);
      return;
    }
    const index = tabs.findIndex(tab => tab.key === activeKey);
    if (index === -1) return;
    const near = [...tabs.slice(0, index).reverse(), ...tabs.slice(index + 1)];
    const main = near.find(tab => tab.kind !== 'terminal') ?? near[0];
    if (!main) {
      notify.info('Ouvre un second onglet pour en afficher deux côte à côte.');
      return;
    }
    // Hors aperçu : le prochain fichier ouvert ne doit pas prendre sa place.
    setTabs(current => current.map(tab => (tab.key === activeKey && tab.kind !== 'terminal' ? { ...tab, preview: false } : tab)));
    setSideKey(activeKey);
    setMainKey(main.key);
  }
  useShortcutAction('toggleSideBySide', toggleSideBySide);

  function addTab(tab: WorkspaceTab) {
    setTabs(current => [...current, tab]);
    selectTab(tab.key, [tab]);
  }

  // Nouveau terminal à droite des onglets, comme « + » › Terminal.
  // Nouvel onglet : dossier favori des paramètres s'il y en a un (introuvable : ignoré par Rust).
  const [favoriteFolder] = useTextSetting(FAVORITE_FOLDER);
  const addTerminal = () => addTab(newTerminalTab(favoriteFolder.trim() || null));

  // « + » › Agent ou Commandes : terminal dans le dossier courant, qui lance `command`.
  function addCommandTerminal(command: string) {
    const tab = newTerminalTab(cwd);
    pendingCommands.current.set(tab.key, `${command}\r`);
    addTab(tab);
  }
  const [agentCommand] = useTextSetting(AGENT_COMMAND);
  const addAgent = () => addCommandTerminal(agentCommand.trim() || DEFAULT_AGENT_COMMAND);
  const [tabCommandsSetting] = useTextSetting(TAB_COMMANDS);
  const tabCommands = useMemo(() => parseTabCommands(tabCommandsSetting), [tabCommandsSetting]);

  function newTerminalTab(cwd: string | null = null): WorkspaceTab {
    const key = nextKey.current++;
    return { kind: 'terminal', key, columns: [{ panes: [{ key, cwd, exited: false }] }], focus: key };
  }

  // Nouveau volet à droite (nouvelle colonne) ou en bas (même colonne) du volet actif,
  // seulement quand un terminal est affiché.
  // ponytail: colonnes de volets empilés, pas d'arbre de divisions comme Windows Terminal ;
  // diviser à droite un volet empilé ajoute une colonne entière.
  function splitPane(direction: 'right' | 'down') {
    if (activeTab?.kind !== 'terminal') return;
    const pane: TerminalPane = { key: nextKey.current++, cwd: null, exited: false };
    setTabs(current => current.map(tab => {
      if (tab.key !== activeTab.key || tab.kind !== 'terminal') return tab;
      const at = tab.columns.findIndex(column => column.panes.some(other => other.key === tab.focus));
      const columns = [...tab.columns];
      if (direction === 'right') {
        columns.splice(at + 1, 0, { panes: [pane] });
      } else {
        const panes = [...columns[at].panes];
        panes.splice(panes.findIndex(other => other.key === tab.focus) + 1, 0, pane);
        columns[at] = { ...columns[at], panes };
      }
      return { ...tab, columns, focus: pane.key };
    }));
  }
  useShortcutAction('splitPaneRight', () => splitPane('right'));
  useShortcutAction('splitPaneDown', () => splitPane('down'));

  // Volet de la colonne voisine, à la même hauteur (ou le plus proche) ; rien au bord.
  function focusColumn(step: number) {
    if (activeTab?.kind !== 'terminal') return;
    const { columns, focus } = activeTab;
    const at = columns.findIndex(column => column.panes.some(pane => pane.key === focus));
    const target = columns[at + step];
    if (!target) return;
    const row = columns[at].panes.findIndex(pane => pane.key === focus);
    updatePane(activeTab.key, target.panes[Math.min(row, target.panes.length - 1)].key, { focus: true });
  }
  useShortcutAction('focusPaneLeft', () => focusColumn(-1));
  useShortcutAction('focusPaneRight', () => focusColumn(1));

  // Échange le volet actif avec son voisin (colonne voisine à la même hauteur, ou volet
  // au-dessus / en dessous) ; il garde le focus. Rien au bord.
  function swapPane(dx: number, dy: number) {
    if (activeTab?.kind !== 'terminal') return;
    const { focus } = activeTab;
    const columns = activeTab.columns.map(column => [...column.panes]);
    const x = columns.findIndex(panes => panes.some(pane => pane.key === focus));
    const y = columns[x].findIndex(pane => pane.key === focus);
    const tx = x + dx;
    if (!columns[tx]) return;
    const ty = dx ? Math.min(y, columns[tx].length - 1) : y + dy;
    if (!columns[tx][ty]) return;
    [columns[x][y], columns[tx][ty]] = [columns[tx][ty], columns[x][y]];
    setTabs(current => current.map(tab => (
      tab.key === activeTab.key && tab.kind === 'terminal'
        ? { ...tab, columns: columns.map(panes => ({ panes })) }
        : tab
    )));
  }
  useShortcutAction('swapPaneLeft', () => swapPane(-1, 0));
  useShortcutAction('swapPaneRight', () => swapPane(1, 0));
  useShortcutAction('swapPaneUp', () => swapPane(0, -1));
  useShortcutAction('swapPaneDown', () => swapPane(0, 1));

  // Fonctionnel (setTabs(prev => …)) : TerminalView ne lit ses rappels qu'au montage.
  function updatePane(tabKey: number, paneKey: number, patch: Partial<TerminalPane> & { focus?: true }) {
    setTabs(current => current.map(tab => {
      if (tab.key !== tabKey || tab.kind !== 'terminal') return tab;
      const { focus, ...rest } = patch;
      return {
        ...tab,
        focus: focus ? paneKey : tab.focus,
        columns: tab.columns.map(column => ({
          ...column,
          panes: column.panes.map(pane => (pane.key === paneKey ? { ...pane, ...rest } : pane)),
        })),
      };
    }));
  }
  useShortcutAction('newTab', addTerminal);

  // Stable : FilePreview s'en sert dans ses dépendances de sauvegarde automatique.
  const markDirty = useCallback((path: string, dirty: boolean) => {
    setTabs(current => current.map(tab =>
      // Modifier un fichier le sort de l'aperçu.
      tab.kind === 'editor' && tab.path === path ? { ...tab, dirty, preview: tab.preview && !dirty } : tab));
  }, []);

  // Sans la casse, comme Windows : un serveur de langage peut écrire un chemin autrement.
  const findEditor = (path: string) =>
    tabs.find(tab => tab.kind === 'editor' && tab.path.toLowerCase() === path.toLowerCase());

  // Aller à la définition : position à montrer dans l'onglet `key`, une fois son éditeur prêt.
  const [reveal, setReveal] = useState<{ key: number; position: Position } | null>(null);
  const clearReveal = useCallback(() => setReveal(null), []);

  // Le fichier s'ouvre en aperçu ; celui d'où l'on vient est gardé, pour pouvoir y revenir.
  function openLocation(path: string, position: Position) {
    const existing = findEditor(path);
    const key = existing?.key ?? nextKey.current++;
    if (!existing) {
      const opened: WorkspaceTab = { kind: 'editor', key, path, dirty: false, preview: true };
      setTabs(current => [
        ...current
          .filter(tab => tab.kind === 'terminal' || tab.key === activeKey || !tab.preview)
          .map(tab => (tab.kind !== 'terminal' && tab.key === activeKey ? { ...tab, preview: false } : tab)),
        opened,
      ]);
    }
    setReveal({ key, position });
    selectTab(key);
  }

  // Résultat de recherche, référence, problème… : en aperçu, chaque choix remplace le précédent.
  // Ctrl+F12 revient à l'endroit où était le curseur.
  function openResult(path: string, position: Position) {
    pushOrigin();
    const existing = findEditor(path);
    const key = existing?.key ?? nextKey.current++;
    if (existing) selectTab(key);
    else showPreview({ kind: 'editor', key, path, dirty: false, preview: true });
    setReveal({ key, position });
  }
  // Refermé par son raccourci, le panneau rend le clavier à l'onglet affiché.
  const toggleResultsTab = (tab: ResultsTab) => { if (!toggleResults(tab)) finderOfActiveTab()?.focus(); };
  useShortcutAction('findInFiles', () => toggleResultsTab('search'));
  useShortcutAction('showProblems', () => toggleResultsTab('problems'));

  // Un saut par appui ; le fichier d'origine est rouvert s'il a été fermé.
  useShortcutAction('goBack', event => {
    if (event?.repeat) return;
    const origin = popOrigin();
    if (origin) openLocation(origin.path, origin.position);
    else notify.info('Aucun endroit où revenir.');
  });

  function openFile(path: string) {
    const existing = findEditor(path);
    if (existing) {
      // Recliquer sur un fichier en aperçu le garde ouvert.
      setTabs(current => current.map(tab => (tab.key === existing.key ? { ...tab, preview: false } : tab)));
      selectTab(existing.key);
      return;
    }

    showPreview({ kind: 'editor', key: nextKey.current++, path, dirty: false, preview: true });
  }

  // Clic dans le panneau Git : différences du fichier, en aperçu comme un fichier.
  function openDiff(root: string, file: string, staged: boolean, commit?: string) {
    const existing = tabs.find(
      tab => tab.kind === 'diff' && tab.root === root && tab.file === file && tab.staged === staged && tab.commit === commit,
    );
    if (existing) {
      setTabs(current => current.map(tab => (tab.key === existing.key ? { ...tab, preview: false } : tab)));
      selectTab(existing.key);
      return;
    }
    showPreview({ kind: 'diff', key: nextKey.current++, root, file, staged, commit, preview: true });
  }

  // Comme VS Code : un seul aperçu à la fois (fichier ou différences), le nouveau prend sa place.
  function showPreview(tab: WorkspaceTab) {
    const previous = tabs.find(other => other.kind !== 'terminal' && other.preview);
    if (!previous) {
      addTab(tab);
      return;
    }
    setTabs(current => current.map(other => (other.key === previous.key ? tab : other)));
    selectTab(tab.key, [tab]);
  }

  // Glisser-déposer depuis l'explorateur : ouvre (ou déplace) le fichier à la place
  // choisie, hors aperçu puisque le geste est délibéré.
  function dropFile(path: string, index: number) {
    const existing = tabs.find(tab => tab.kind === 'editor' && tab.path === path);
    const tab: WorkspaceTab = existing?.kind === 'editor'
      ? { ...existing, preview: false }
      : { kind: 'editor', key: nextKey.current++, path, dirty: false, preview: false };
    placeTab(tab, index);
  }

  // Onglet glissé dans la barre : déplacé avant l'onglet n° `index`.
  function moveTab(key: number, index: number) {
    const tab = tabs.find(other => other.key === key);
    if (tab) placeTab(tab, index);
  }

  // Échange l'onglet affiché avec son voisin ; rien au bord de la barre.
  function shiftActiveTab(step: number) {
    const index = tabs.findIndex(tab => tab.key === activeKey);
    const target = index + step;
    if (index === -1 || target < 0 || target >= tabs.length) return;
    const next = [...tabs];
    [next[index], next[target]] = [next[target], next[index]];
    setTabs(next);
  }
  useShortcutAction('moveTabLeft', () => shiftActiveTab(-1));
  useShortcutAction('moveTabRight', () => shiftActiveTab(1));

  /** Place `tab` (nouveau ou déjà ouvert) avant l'onglet n° `index` et l'affiche. */
  function placeTab(tab: WorkspaceTab, index: number) {
    const others = (part: WorkspaceTab[]) => part.filter(other => other.key !== tab.key);

    setTabs([...others(tabs.slice(0, index)), tab, ...others(tabs.slice(index))]);
    selectTab(tab.key, [tab]);
  }

  // Onglet affiché, avec les mêmes confirmations que sa croix (fichier modifié, processus en cours).
  // Onglet divisé : seul le volet actif se ferme (son voisin de gauche, sinon de droite, prend le focus).
  useShortcutAction('closeTab', () => {
    if (activeTab?.kind === 'terminal' && panesOf(activeTab).length > 1) closePane(activeTab, activeTab.focus);
    else if (activeKey !== null) closeTab(activeKey);
  });

  function closePane(tab: Extract<WorkspaceTab, { kind: 'terminal' }>, paneKey: number) {
    const all = panesOf(tab);
    const pane = all.find(other => other.key === paneKey);
    if (
      pane && !pane.exited && confirmKill && busyTerminals.current.has(paneKey) &&
      !window.confirm('Une commande est en cours dans ce volet. Fermer et arrêter le processus ?')
    ) {
      return;
    }
    busyTerminals.current.delete(paneKey);
    // Le volet précédent (au-dessus, sinon colonne de gauche) prend le focus, sinon le suivant.
    const index = all.findIndex(other => other.key === paneKey);
    const focus = (all[index - 1] ?? all[index + 1]).key;
    const columns = tab.columns
      .map(column => ({ ...column, panes: column.panes.filter(other => other.key !== paneKey) }))
      .filter(column => column.panes.length > 0);
    setTabs(current => current.map(other => (other.key === tab.key ? { ...tab, columns, focus } : other)));
  }

  // Onglets fermés, le plus récent en dernier, avec leur position.
  // ponytail: pile sans limite ni persistance ; borner si une session ferme des milliers d'onglets.
  const closedTabs = useRef<{ tab: WorkspaceTab; index: number }[]>([]);

  // Un fichier se rouvre (sélectionné s'il est déjà ouvert) ; un terminal repart en
  // nouvelle session PowerShell, l'ancienne étant arrêtée à la fermeture.
  useShortcutAction('reopenClosedTab', () => {
    const closed = closedTabs.current.pop();
    if (!closed) return;
    const { tab, index } = closed;
    if (tab.kind === 'editor') {
      const open = tabs.find(other => other.kind === 'editor' && other.path === tab.path);
      if (open) {
        selectTab(open.key);
        return;
      }
    }
    const reopened: WorkspaceTab = tab.kind === 'editor'
      ? { ...tab, key: nextKey.current++, dirty: false, preview: false }
      : tab.kind === 'diff'
        ? { ...tab, key: nextKey.current++, preview: false }
        : newTerminalTab();
    const next = [...tabs.slice(0, index), reopened, ...tabs.slice(index)];
    setTabs(next);
    selectTab(reopened.key, next);
  });

  function closeTab(key: number, force = false) {
    const closing = tabs.find(tab => tab.key === key);
    if (
      !force && closing?.kind === 'editor' && closing.dirty &&
      !window.confirm(`Fermer ${closing.path.split(/[\\/]/).pop()} et abandonner ses modifications ?`)
    ) {
      return;
    }
    if (
      closing?.kind === 'terminal' && confirmKill &&
      panesOf(closing).some(pane => !pane.exited && busyTerminals.current.has(pane.key)) &&
      !window.confirm('Une commande est en cours dans ce terminal. Fermer et arrêter le processus ?')
    ) {
      return;
    }
    if (closing?.kind === 'terminal') for (const pane of panesOf(closing)) busyTerminals.current.delete(pane.key);

    const index = tabs.findIndex(tab => tab.key === key);
    const rest = tabs.filter(tab => tab.key !== key);

    if (closing) closedTabs.current.push({ tab: closing, index });
    setTabs(rest);
    settle(rest);
  }

  // Avant une suppression : ferme sans confirmation les onglets du fichier, ou
  // de tout fichier du dossier supprimé (comparaison insensible à la casse, Windows).
  function closeFilesUnder(path: string) {
    const target = path.toLowerCase();
    const removed = (tab: WorkspaceTab) => {
      if (tab.kind !== 'editor') return false;
      const tabPath = tab.path.toLowerCase();
      return tabPath === target || tabPath.startsWith(`${target}\\`);
    };
    if (!tabs.some(removed)) return;

    const rest = tabs.filter(tab => !removed(tab));
    setTabs(rest);
    settle(rest);
  }

  // Ctrl+Tab, en capture pour passer avant xterm et CodeMirror. Ctrl+W : raccourci `closeTab`.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || exclusiveKeyboard()) return;
      const index = tabs.findIndex(tab => tab.key === activeKey);

      if (event.key === 'Tab' && tabs.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? -1 : 1;
        selectTab(tabs[(index + step + tabs.length) % tabs.length].key);
      }
    }

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  // Colonne d'un onglet affiché. Chacun garde sa place dans le DOM : passer de l'une à l'autre
  // ne recrée ni terminal ni éditeur.
  const columnClass = (key: number) => `row-start-1 min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] ${key === sideKey ? 'col-start-2 border-l border-slate-700' : 'col-start-1'}`;
  // Cliquer ou entrer dans une colonne en fait l'onglet actif.
  function columnProps(key: number) {
    const activate = () => { if (key !== activeKey) selectTab(key); };
    return { onFocus: activate, onMouseDown: activate };
  }

  return (
    <main className="mica-clear flex h-dvh flex-col overflow-hidden bg-slate-900 text-slate-100">
      <WorkspaceTabs
        tabs={tabs}
        activeKey={activeKey}
        sideKey={sideKey}
        onSelect={key => selectTab(key)}
        onClose={closeTab}
        onAddTerminal={addTerminal}
        onAddAgent={addAgent}
        commands={tabCommands}
        onRunCommand={addCommandTerminal}
        onDropFile={dropFile}
        onMoveTab={moveTab}
        cwd={cwd}
        onFind={(query, backwards, incremental) => finderOfActiveTab()?.find(query, backwards, incremental) ?? false}
        onFindDone={() => finderOfActiveTab()?.focus()}
        onOpenFile={openFile}
        onOpenLocation={openResult}
        onNewFile={async (parent, name, isDir = false) => {
          // Dossiers parents manquants créés au passage.
          const path = joinPath(parent, name);
          await invoke('create_project_path', { path, isDir });
          notify.success(`${isDir ? 'Dossier' : 'Fichier'} « ${name} » créé`);
          setRevision(value => value + 1);
          if (!isDir) openFile(path);
        }}
      />

      <div className={`grid min-h-0 flex-1 ${explorerVisible ? 'grid-cols-[minmax(9rem,22%)_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]'}`}>
        {/* Masqué mais monté : dossiers dépliés et panneau Git choisi sont conservés. */}
        <div ref={explorer} className={explorerVisible ? 'contents' : 'hidden'}>
          <OpenFileContext.Provider value={openFile}>
            <OpenDiffContext.Provider value={openDiff}>
              <CloseFilesContext.Provider value={closeFilesUnder}>
                <ExplorerTabs
                  cwd={cwd}
                  revision={revision}
                  onRefresh={() => setRevision(value => value + 1)}
                />
              </CloseFilesContext.Provider>
            </OpenDiffContext.Provider>
          </OpenFileContext.Provider>
        </div>

        <div className="flex min-h-0 min-w-0 flex-col p-2">
          {/* Tous les onglets restent montés : changer d'onglet ne recrée ni
              xterm.js ni PowerShell, et ne perd pas un brouillon non enregistré. */}
          <div className={`grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)] overflow-hidden rounded-lg border border-slate-700 bg-(--matrix-frame) ${sideKey === null ? 'grid-cols-[minmax(0,1fr)]' : 'grid-cols-2'}`}>
            {tabs.map(tab => tab.kind === 'terminal' ? (
              // Colonnes de largeurs égales, volets empilés de hauteurs égales ; le volet cliqué
              // devient le volet actif. Volets frères, dans l'ordre de leur clé, placés en absolu :
              // diviser ou échanger ne change ni leur parent ni leur ordre, donc ne recrée jamais
              // un xterm et sa session.
              <div key={tab.key} {...columnProps(tab.key)} className={isShown(tab.key) ? `relative ${columnClass(tab.key)}` : 'hidden'}>
                {paneLayout(tab).map(({ pane, x, y, width, height }) => (
                  <div
                    key={pane.key}
                    className={`absolute grid grid-rows-[minmax(0,1fr)] border-slate-700 ${x > 0 ? 'border-l' : ''} ${y > 0 ? 'border-t' : ''}`}
                    style={{ left: `${x * width}%`, top: `${y * height}%`, width: `${width}%`, height: `${height}%` }}
                    onFocus={() => { if (pane.key !== tab.focus) updatePane(tab.key, pane.key, { focus: true }); }}
                  >
                    <TerminalView
                      active={isShown(tab.key)}
                      focused={tab.key === activeKey && pane.key === tab.focus}
                      startCwd={pane.cwd}
                      onCwd={path => {
                        const command = pendingCommands.current.get(pane.key);
                        if (command) {
                          pendingCommands.current.delete(pane.key);
                          terminalInputs.current.get(pane.key)?.(command);
                        }
                        updatePane(tab.key, pane.key, { cwd: path, agent: undefined });
                        if (path) localStorage.setItem(LAST_CWD, path);
                        setRevision(value => value + 1);
                      }}
                      onAgentChange={agent => updatePane(tab.key, pane.key, { agent })}
                      onExit={() => updatePane(tab.key, pane.key, { exited: true, agent: undefined })}
                      onBusy={busy => {
                        if (busy) busyTerminals.current.add(pane.key);
                        else busyTerminals.current.delete(pane.key);
                      }}
                      registerInput={send => {
                        if (send) terminalInputs.current.set(pane.key, send);
                        else terminalInputs.current.delete(pane.key);
                      }}
                      registerFinder={finder => {
                        if (finder) finders.current.set(pane.key, finder);
                        else finders.current.delete(pane.key);
                      }}
                    />
                  </div>
                ))}
              </div>
            ) : tab.kind === 'diff' ? (
              <div key={tab.key} {...columnProps(tab.key)} className={isShown(tab.key) ? `grid ${columnClass(tab.key)}` : 'hidden'}>
                <DiffView root={tab.root} file={tab.file} staged={tab.staged} commit={tab.commit} revision={revision} />
              </div>
            ) : tab.asleep ? null : (
              <div key={tab.key} data-editor-pane {...columnProps(tab.key)} className={isShown(tab.key) ? `grid ${columnClass(tab.key)}` : 'hidden'}>
                <FilePreview path={tab.path} active={isShown(tab.key)} focused={tab.key === activeKey} side={tab.key === sideKey} onToggleSide={toggleSideBySide} revision={revision} onDirtyChange={markDirty} onClose={force => closeTab(tab.key, force)}
                  registerFinder={finder => {
                    if (finder) finders.current.set(tab.key, finder);
                    else finders.current.delete(tab.key);
                  }}
                  reveal={reveal?.key === tab.key ? reveal.position : null}
                  onRevealed={clearReveal}
                  onOpenLocation={openLocation}
                />
              </div>
            ))}

            {tabs.length === 0 && (
              <p className="place-self-center text-sm text-slate-400">
                Aucun onglet ouvert. Utilise « + » pour créer un terminal.
              </p>
            )}
          </div>
          <ResultsPanel cwd={cwd} onOpen={openResult} onClosed={() => finderOfActiveTab()?.focus()} />
        </div>
      </div>

      <BottomBar path={activeTab?.kind === 'editor' ? activeTab.path : followedPane?.exited ? null : cwd} revision={revision} onNavigate={navigateTo} context={activeTab?.kind === 'editor' ? 'editor' : activeTab ? 'terminal' : null} />

      <ScopedCommandModal open={scopedOpen} filePath={scopedFile} onClose={() => setScopedOpen(false)} />
      {tasksOpen && <TaskModal cwd={cwd} onClose={() => setTasksOpen(false)} onSendToClaude={sendTaskToClaude} />}
      <AppToaster />
      <WorkspaceEditModal />
    </main>
  );
}
