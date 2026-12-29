import { useCallback, useSyncExternalStore } from 'react';

/** Masquer dans l'explorateur les entrées cachées (.git, .env, attribut Windows). */
export const HIDE_HIDDEN_FILES = 'matrix.explorer.hideHidden';

/** Colorer et marquer dans l'explorateur les fichiers modifiés selon Git. */
export const GIT_DECORATIONS = 'matrix.explorer.gitDecorations';

/** Exposer le contenu du terminal aux lecteurs d'écran (NVDA, Narrateur…). */
export const SCREEN_READER_MODE = 'matrix.terminal.screenReaderMode';

/** Faire clignoter le curseur du terminal. */
export const CURSOR_BLINK = 'matrix.terminal.cursorBlink';

/** Forme du curseur du terminal. */
export const CURSOR_STYLE = 'matrix.terminal.cursorStyle';
export const CURSOR_STYLES = ['bar', 'block', 'underline'] as const;
export type CursorStyle = (typeof CURSOR_STYLES)[number];

/** Police du terminal saisie par l'utilisateur ; vide = police par défaut. */
export const TERMINAL_FONT_FAMILY = 'matrix.terminal.fontFamily';

/** Graisse du texte du terminal (CSS font-weight). */
export const TERMINAL_FONT_WEIGHT = 'matrix.terminal.fontWeight';
export const FONT_WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'] as const;
export type FontWeight = (typeof FONT_WEIGHTS)[number];

/** Espacement entre les caractères du terminal, en pixels entiers de -4 à +4. */
export const TERMINAL_LETTER_SPACING = 'matrix.terminal.letterSpacing';
export const LETTER_SPACINGS = ['-4', '-3', '-2', '-1', '0', '1', '2', '3', '4'] as const;

/** Taille du texte du terminal, en pixels entiers de 8 à 32. */
export const TERMINAL_FONT_SIZE = 'matrix.terminal.fontSize';
export const FONT_SIZES = Array.from({ length: 25 }, (_, index) => String(8 + index));

/** Lignes d'historique gardées par terminal, de 500 à 25 000 par pas de 500. */
export const TERMINAL_SCROLLBACK = 'matrix.terminal.scrollback';
export const SCROLLBACKS = Array.from({ length: 50 }, (_, index) => String(500 * (index + 1)));

/** Demander confirmation avant de fermer un terminal dont une commande tourne encore. */
export const CONFIRM_KILL = 'matrix.terminal.confirmKill';

/** Clé du terminal intégré (liste `list_shells`) ; vide = automatique. */
export const TERMINAL_SHELL = 'matrix.terminal.shell';

/** Commande tapée dans un nouvel onglet « Agent » (claude, codex…) ; vide = DEFAULT_AGENT_COMMAND. */
export const AGENT_COMMAND = 'matrix.terminal.agentCommand';
export const DEFAULT_AGENT_COMMAND = 'claude';

/** Dossier où démarrent les nouveaux onglets de terminal ; vide = comportement par défaut. */
export const FAVORITE_FOLDER = 'matrix.terminal.favoriteFolder';

/** Windows : chemins comparés sans casse ni séparateur final. */
export function samePath(a: string, b: string) {
  const normal = (path: string) => path.trim().replace(/[\\/]+$/, '').toLowerCase();
  return normal(a) === normal(b);
}

/** Commande enregistrée : « + » › Commandes l'ouvre dans un nouveau terminal. */
export type TabCommand = { id: string; title: string; command: string };

export const TAB_COMMANDS = 'matrix.terminal.commands';

/** Commandes enregistrées ; les entrées illisibles ou incomplètes sont ignorées. */
export function parseTabCommands(raw: string): TabCommand[] {
  try {
    const value: unknown = JSON.parse(raw || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is TabCommand =>
      typeof item === 'object' && item !== null
      && ['id', 'title', 'command'].every(field => typeof item[field] === 'string'));
  } catch {
    return [];
  }
}

/** Taille du texte de l'éditeur, en pixels entiers de 10 à 24. */
export const EDITOR_FONT_SIZE = 'matrix.editor.fontSize';
export const EDITOR_THEME = 'matrix.editor.theme';
export const PANEL_OPACITY = 'matrix.theme.panelOpacity';
export const PANEL_OPACITIES = Array.from({ length: 17 }, (_, index) => String(20 + index * 5));
export const EDITOR_FONT_SIZES = Array.from({ length: 15 }, (_, index) => String(10 + index));

/** Raccourcis et modes de Vim dans l'éditeur. */
export const EDITOR_VIM_MODE = 'matrix.editor.vimMode';

/** Retour à la ligne automatique des lignes trop longues dans l'éditeur. */
export const EDITOR_WORD_WRAP = 'matrix.editor.wordWrap';

/** Au bout de la ligne du curseur : son dernier commit. */
export const EDITOR_LINE_BLAME = 'matrix.editor.lineBlame';

/** Types déduits et noms de paramètres affichés dans le code. */
export const EDITOR_INLAY_HINTS = 'matrix.editor.inlayHints';

/** Trait vertical à chaque niveau d'indentation. */
export const EDITOR_INDENT_GUIDES = 'matrix.editor.indentGuides';

/** Enregistrer un fichier modifié après une seconde d'inactivité. */
export const EDITOR_AUTO_SAVE = 'matrix.editor.autoSave';

/** Délai d'inactivité avant l'enregistrement automatique, en millisecondes. */
export const EDITOR_AUTO_SAVE_DELAY = 'matrix.editor.autoSaveDelay';
export const AUTO_SAVE_DELAY_MIN = 100;
export const AUTO_SAVE_DELAY_MAX = 60_000;
export const AUTO_SAVE_DELAY_DEFAULT = 1000;

/** Délai saisi ramené entre les bornes ; vide ou illisible : délai par défaut. */
export function autoSaveDelay(raw: string) {
  const value = Math.round(Number(raw));
  if (raw.trim() === '' || !Number.isFinite(value)) return AUTO_SAVE_DELAY_DEFAULT;
  return Math.min(AUTO_SAVE_DELAY_MAX, Math.max(AUTO_SAVE_DELAY_MIN, value));
}

/** Formater le fichier par son serveur de langage avant chaque enregistrement. */
export const EDITOR_FORMAT_ON_SAVE = 'matrix.editor.formatOnSave';

/** Formateur choisi par langage (identifiant LSP → clé de `list_formatters`), en JSON. */
export const EDITOR_FORMATTERS = 'matrix.editor.formatters';
/** Sans choix pour un langage : son serveur de langage formate. */
export const LANGUAGE_SERVER_FORMATTER = 'lsp';
export const NO_FORMATTER = 'none';
/** Préfixe d'une commande saisie par l'utilisateur (`custom:ruff format {file}`). */
export const CUSTOM_FORMATTER = 'custom:';

/** Choix enregistrés ; un JSON illisible ou mal formé ne donne aucun choix. */
export function parseFormatters(raw: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(raw || '{}');
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, key]) => typeof key === 'string'));
  } catch {
    return {};
  }
}

/** Interrupteur d'un serveur de langage (`list_language_servers` ou ajouté), actif par défaut. */
export function languageServerSetting(key: string) {
  return `matrix.editor.languageServer.${key}`;
}

export function isLanguageServerEnabled(key: string) {
  return localStorage.getItem(languageServerSetting(key)) !== 'false';
}

/** Serveur de langage ajouté par l'utilisateur (commande lancée par `start_custom_language_server`). */
export type CustomLanguageServer = {
  id: string;
  name: string;
  command: string;
  args: string;
  /** Sans point, en minuscules. */
  extensions: string[];
  languageId: string;
  rootMarkers: string[];
};

export const CUSTOM_LANGUAGE_SERVERS = 'matrix.editor.customLanguageServers';

/** Clé de l'interrupteur d'un serveur ajouté (voir `languageServerSetting`). */
export function customServerKey(server: CustomLanguageServer) {
  return `custom-${server.id}`;
}

/** Serveurs ajoutés ; les entrées illisibles ou incomplètes sont ignorées. */
export function parseCustomServers(raw: string): CustomLanguageServer[] {
  const strings = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every(item => typeof item === 'string');
  try {
    const value: unknown = JSON.parse(raw || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is CustomLanguageServer =>
      typeof item === 'object' && item !== null
      && ['id', 'name', 'command', 'args', 'languageId'].every(field => typeof item[field] === 'string')
      && strings(item.extensions) && strings(item.rootMarkers));
  } catch {
    return [];
  }
}

// Prévenir les composants qui lisent un réglage quand un autre le modifie.
const CHANGE_EVENT = 'matrix-setting-change';

function subscribe(notify: () => void) {
  window.addEventListener(CHANGE_EVENT, notify);
  return () => window.removeEventListener(CHANGE_EVENT, notify);
}

/** Réglage booléen mémorisé dans localStorage, partagé entre composants. */
export function useBooleanSetting(key: string, fallback: boolean) {
  const value = useSyncExternalStore(subscribe, () => {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : stored === 'true';
  });

  const set = useCallback((next: boolean) => store(key, String(next)), [key]);

  return [value, set] as const;
}

/** Réglage à choix fermé ; une valeur stockée inconnue retombe sur `fallback`. */
export function useChoiceSetting<T extends string>(key: string, choices: readonly T[], fallback: T) {
  const value = useSyncExternalStore(subscribe, () => {
    const stored = localStorage.getItem(key);
    return choices.find(choice => choice === stored) ?? fallback;
  });

  const set = useCallback((next: T) => store(key, next), [key]);

  return [value, set] as const;
}

/** Réglage texte libre, vide par défaut. */
export function useTextSetting(key: string) {
  const value = useSyncExternalStore(subscribe, () => localStorage.getItem(key) ?? '');
  const set = useCallback((next: string) => store(key, next), [key]);

  return [value, set] as const;
}

function store(key: string, value: string) {
  localStorage.setItem(key, value);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
