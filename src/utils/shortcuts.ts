import { useEffect, useRef } from 'react';

import { useTextSetting } from './settings';

/** Sections de l'onglet Raccourcis des paramètres. */
export const SHORTCUT_CATEGORIES = [
  { id: 'general', label: 'Général' },
  { id: 'tabs', label: 'Onglets' },
  { id: 'panes', label: 'Volets' },
  { id: 'terminal', label: 'Terminal' },
  { id: 'view', label: 'Affichage' },
  { id: 'editor', label: 'Éditeur' },
  { id: 'tasks', label: 'Gestionnaire de tâches (dans le modal)' },
] as const;

/** Raccourcis de l'application, par section. */
export const SHORTCUTS = [
  { id: 'commandPalette', category: 'general', label: 'Ouvrir la palette de commandes', fallback: 'Ctrl+P' },
  { id: 'findInFiles', category: 'general', label: 'Rechercher dans les fichiers', fallback: 'Ctrl+Shift+P' },
  { id: 'showProblems', category: 'general', label: 'Afficher les problèmes du projet', fallback: 'Ctrl+Shift+M' },
  { id: 'goToFileSymbol', category: 'general', label: 'Aller à un symbole du fichier', fallback: 'Ctrl+Shift+O' },
  { id: 'goToProjectSymbol', category: 'general', label: 'Aller à un symbole du projet', fallback: 'Ctrl+Shift+S' },
  { id: 'openSettings', category: 'general', label: 'Ouvrir les paramètres', fallback: 'Ctrl+,' },
  { id: 'toggleSourcePanel', category: 'general', label: 'Afficher / masquer le panneau Git', fallback: 'Ctrl+G' },
  { id: 'newTab', category: 'tabs', label: 'Nouvel onglet de terminal', fallback: 'Ctrl+T' },
  { id: 'newEditorTab', category: 'tabs', label: "Nouvel onglet d'éditeur", fallback: 'Ctrl+E' },
  { id: 'newFileAtPath', category: 'tabs', label: 'Créer un fichier à partir de son chemin', fallback: 'Ctrl+N' },
  { id: 'closeTab', category: 'tabs', label: "Fermer l'onglet ou le volet", fallback: 'Ctrl+W' },
  { id: 'reopenClosedTab', category: 'tabs', label: "Rouvrir l'onglet fermé", fallback: 'Ctrl+Shift+T' },
  { id: 'nextTab', category: 'tabs', label: 'Onglet suivant', fallback: 'Ctrl+Shift+K' },
  { id: 'previousTab', category: 'tabs', label: 'Onglet précédent', fallback: 'Ctrl+Shift+J' },
  { id: 'moveTabLeft', category: 'tabs', label: "Déplacer l'onglet à gauche", fallback: 'Ctrl+Shift+PageUp' },
  { id: 'moveTabRight', category: 'tabs', label: "Déplacer l'onglet à droite", fallback: 'Ctrl+Shift+PageDown' },
  { id: 'splitPaneRight', category: 'panes', label: 'Diviser le terminal à droite', fallback: 'Alt+Shift+D' },
  { id: 'splitPaneDown', category: 'panes', label: 'Diviser le terminal en bas', fallback: 'Ctrl+Shift+D' },
  { id: 'focusPaneLeft', category: 'panes', label: 'Volet de gauche', fallback: 'Alt+ArrowLeft' },
  { id: 'focusPaneRight', category: 'panes', label: 'Volet de droite', fallback: 'Alt+ArrowRight' },
  { id: 'swapPaneLeft', category: 'panes', label: 'Échanger avec le volet de gauche', fallback: 'Ctrl+Alt+ArrowLeft' },
  { id: 'swapPaneRight', category: 'panes', label: 'Échanger avec le volet de droite', fallback: 'Ctrl+Alt+ArrowRight' },
  { id: 'swapPaneUp', category: 'panes', label: 'Échanger avec le volet du haut', fallback: 'Ctrl+Alt+ArrowUp' },
  { id: 'swapPaneDown', category: 'panes', label: 'Échanger avec le volet du bas', fallback: 'Ctrl+Alt+ArrowDown' },
  { id: 'clearTerminal', category: 'terminal', label: 'Effacer le terminal', fallback: 'Ctrl+Shift+R' },
  { id: 'zoomIn', category: 'view', label: 'Zoom avant', fallback: 'Ctrl+=' },
  { id: 'zoomOut', category: 'view', label: 'Zoom arrière', fallback: 'Ctrl+-' },
  { id: 'resetZoom', category: 'view', label: 'Réinitialiser le zoom', fallback: 'Ctrl+0' },
  { id: 'toggleExplorer', category: 'view', label: "Afficher / masquer l'explorateur", fallback: 'Ctrl+B' },
  { id: 'toggleHiddenFiles', category: 'view', label: 'Afficher / masquer les fichiers cachés', fallback: 'Ctrl+Shift+.' },
  { id: 'toggleSideBySide', category: 'view', label: "Garder l'onglet à droite, à côté d'un autre / revenir à un seul", fallback: 'Ctrl+Alt+D' },
  { id: 'undo', category: 'editor', label: 'Annuler', fallback: 'Ctrl+Z' },
  { id: 'redo', category: 'editor', label: 'Rétablir', fallback: 'Ctrl+Y' },
  { id: 'saveFile', category: 'editor', label: 'Enregistrer le fichier', fallback: 'Ctrl+S' },
  { id: 'find', category: 'editor', label: 'Rechercher (éditeur et terminal)', fallback: 'Ctrl+F' },
  { id: 'triggerCompletion', category: 'editor', label: 'Proposer la complétion', fallback: 'Ctrl+Space' },
  // Pas Ctrl+. : en AZERTY, le point demande Shift et donnerait Ctrl+Shift+. (fichiers cachés).
  { id: 'codeActions', category: 'editor', label: 'Proposer des corrections', fallback: 'Alt+Enter' },
  { id: 'renameSymbol', category: 'editor', label: 'Renommer le symbole dans le projet', fallback: 'F2' },
  { id: 'findReferences', category: 'editor', label: 'Trouver les références dans le projet', fallback: 'Shift+F12' },
  // Pas Alt+← (VS Code) : pris par « Volet de gauche ».
  { id: 'goBack', category: 'editor', label: "Revenir à l'endroit d'avant « aller à la définition »", fallback: 'Ctrl+F12' },
  // Ctrl+Shift+P est pris par « Rechercher dans les fichiers ».
  { id: 'nextEditorMode', category: 'editor', label: "Changer le mode de l'éditeur (Code / Visualiser…)", fallback: 'Ctrl+Shift+V' },
  { id: 'scopedCommand', category: 'editor', label: 'Ouvrir le terminal express (projet du fichier)', fallback: 'Ctrl+M' },
  { id: 'toggleExplorerFocus', category: 'view', label: "Aller à l'explorateur / revenir", fallback: 'Ctrl+Shift+E' },
  // Pas Ctrl+Shift+T (rouvrir un onglet), et jamais converti en Cmd+Shift+Q (ferme la session macOS).
  { id: 'openTasks', category: 'general', label: 'Ouvrir le gestionnaire de tâches', fallback: 'Ctrl+Shift+Q' },
  // Portée du modal des tâches : actives seulement quand il est ouvert, sans effet ailleurs.
  { id: 'taskDown', category: 'tasks', label: 'Tâche suivante', fallback: 'ArrowDown' },
  { id: 'taskDownAlt', category: 'tasks', label: 'Tâche suivante (bis)', fallback: 'J' },
  { id: 'taskUp', category: 'tasks', label: 'Tâche précédente', fallback: 'ArrowUp' },
  { id: 'taskUpAlt', category: 'tasks', label: 'Tâche précédente (bis)', fallback: 'K' },
  { id: 'taskNew', category: 'tasks', label: 'Nouvelle tâche (saisie rapide)', fallback: 'N' },
  { id: 'taskEdit', category: 'tasks', label: 'Modifier la tâche', fallback: 'Enter' },
  { id: 'taskEditAlt', category: 'tasks', label: 'Modifier la tâche (bis)', fallback: 'E' },
  { id: 'taskToggle', category: 'tasks', label: 'Basculer à faire / terminée', fallback: 'Space' },
  { id: 'taskHigh', category: 'tasks', label: 'Priorité haute', fallback: '1' },
  { id: 'taskMedium', category: 'tasks', label: 'Priorité moyenne', fallback: '2' },
  { id: 'taskLow', category: 'tasks', label: 'Priorité basse', fallback: '3' },
  { id: 'taskVisibility', category: 'tasks', label: 'Basculer privée / partagée', fallback: 'P' },
  { id: 'taskVisibilityFilter', category: 'tasks', label: 'Filtre de visibilité suivant', fallback: 'V' },
  { id: 'taskStatusFilter', category: 'tasks', label: 'Filtre de statut suivant', fallback: 'S' },
  { id: 'taskSearch', category: 'tasks', label: 'Rechercher', fallback: '/' },
  { id: 'taskArchive', category: 'tasks', label: 'Archiver / désarchiver', fallback: 'A' },
  { id: 'taskDelete', category: 'tasks', label: 'Supprimer', fallback: 'D' },
  { id: 'taskUndo', category: 'tasks', label: 'Annuler la dernière action', fallback: 'U' },
  { id: 'taskClaude', category: 'tasks', label: 'Envoyer la tâche à Claude', fallback: 'C' },
  { id: 'taskProject', category: 'tasks', label: 'Changer de projet', fallback: 'Tab' },
] as const;

export type ShortcutId = (typeof SHORTCUTS)[number]['id'];

const STORAGE_KEY = 'matrix.shortcuts';
const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph']);

/**
 * Touche d'une frappe, indépendante de Shift pour les chiffres :
 * - chiffres (rangée du haut, pavé numérique) : touche physique, `Ctrl+0` marche en AZERTY
 *   où la touche du 0 donne « à » sans Shift ;
 * - lettres : lettre de la disposition (W reste W en AZERTY), sinon celle de la touche
 *   quand Ctrl+Alt (AltGr) produit autre chose (« € ») ;
 * - le reste (ponctuation, flèches, F1…) : le caractère ou le nom de la touche. Sans Alt,
 *   la ponctuation garde son caractère : en AZERTY, « , » est sur la touche KeyM et
 *   Ctrl+, ne doit pas devenir Ctrl+M.
 */
function keyOf({ key, code, altKey }: Pick<KeyboardEvent, 'key' | 'code' | 'altKey'>): string {
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  if (digit) return digit[1];
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  if (altKey && /^Key[A-Z]$/.test(code)) return code.slice(3);
  if (key === ' ') return 'Space';
  return key.length === 1 ? key.toUpperCase() : key;
}

/**
 * Combinaison d'une frappe, au format « Ctrl+Shift+P ». null si seule une touche
 * de modification est enfoncée (la combinaison n'est pas finie).
 */
export function shortcutFromEvent(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>,
): string | null {
  if (MODIFIERS.has(event.key)) return null;
  return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Win', keyOf(event)]
    .filter(Boolean)
    .join('+');
}

/** Raccourcis modifiés : id → combinaison ('' = supprimé). Les autres gardent leur défaut. */
function parse(raw: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(raw || '{}');
    return typeof value === 'object' && value !== null ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Combinaison d'un raccourci ('' = aucun) et de quoi la changer. */
function valueOf(overrides: Record<string, string>, id: ShortcutId): string {
  const fallback = SHORTCUTS.find(shortcut => shortcut.id === id)?.fallback ?? '';
  return typeof overrides[id] === 'string' ? overrides[id] : fallback;
}

/** Combinaison actuelle de chaque raccourci ('' = supprimé). */
export function useShortcutMap(): Record<ShortcutId, string> {
  const [raw] = useTextSetting(STORAGE_KEY);
  const overrides = parse(raw);
  return Object.fromEntries(SHORTCUTS.map(({ id }) => [id, valueOf(overrides, id)])) as Record<ShortcutId, string>;
}

export function useShortcut(id: ShortcutId) {
  const [raw, setRaw] = useTextSetting(STORAGE_KEY);
  const overrides = parse(raw);
  const value = valueOf(overrides, id);
  const set = (next: string) => setRaw(JSON.stringify({ ...overrides, [id]: next }));
  return [value, set] as const;
}

/**
 * Portée d'un raccourci : deux actions d'une même portée ne partagent pas une combinaison ;
 * d'une portée à l'autre, si (N du modal des tâches n'empêche pas Ctrl+N ailleurs).
 */
export function scopeOf(id: ShortcutId): 'app' | 'tasks' {
  return SHORTCUTS.find(shortcut => shortcut.id === id)?.category === 'tasks' ? 'tasks' : 'app';
}

/** Raccourci de la même portée qui utilise déjà `combo`, s'il y en a un. */
export function conflictOf(map: Record<ShortcutId, string>, id: ShortcutId, combo: string) {
  return SHORTCUTS.find(other => other.id !== id && scopeOf(other.id) === scopeOf(id) && map[other.id] === combo);
}

/** Attribut posé sur le champ qui enregistre un raccourci : ses frappes ne déclenchent rien. */
export const RECORDING_ATTRIBUTE = 'data-recording-shortcut';

/**
 * Attribut d'un modal qui prend tout le clavier (gestionnaire de tâches) : tant qu'il est
 * affiché, aucun raccourci de l'application ne part et le terminal ne reçoit rien.
 */
export const EXCLUSIVE_KEYBOARD_ATTRIBUTE = 'data-exclusive-keyboard';

export function exclusiveKeyboard(): boolean {
  return document.querySelector(`[${EXCLUSIVE_KEYBOARD_ATTRIBUTE}]`) !== null;
}

const COMMAND_EVENT = 'matrix-command';

/** Lance une commande comme son raccourci (palette de commandes), même si le raccourci est supprimé. */
export function runCommand(id: ShortcutId) {
  window.dispatchEvent(new CustomEvent<ShortcutId>(COMMAND_EVENT, { detail: id }));
}

/**
 * Lance `action` quand le raccourci est tapé, où que soit le focus. Écoute en capture sur
 * la fenêtre : passe avant xterm et CodeMirror, qui ne reçoivent pas la frappe.
 * `when` (facultatif) : si faux, la frappe est laissée au reste de l'app.
 */
export function useShortcutAction(id: ShortcutId, action: (event?: KeyboardEvent) => void, when?: () => boolean) {
  const [shortcut] = useShortcut(id);
  const latest = useRef(action);
  const latestWhen = useRef(when);
  useEffect(() => {
    latest.current = action;
    latestWhen.current = when;
  });

  useEffect(() => {
    if (!shortcut) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.target instanceof Element && event.target.closest(`[${RECORDING_ATTRIBUTE}]`)) return;
      if (exclusiveKeyboard()) return;
      if (shortcutFromEvent(event) !== shortcut) return;
      if (latestWhen.current && !latestWhen.current()) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current(event);
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [shortcut]);

  useEffect(() => {
    function onCommand(event: Event) {
      if ((event as CustomEvent<ShortcutId>).detail === id) latest.current();
    }
    window.addEventListener(COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(COMMAND_EVENT, onCommand);
  }, [id]);
}
