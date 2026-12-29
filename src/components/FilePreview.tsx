import { useEffect, useState, useRef, useCallback, useMemo, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { indentUnit } from '@codemirror/language';
import { startCompletion } from '@codemirror/autocomplete';
import { redo, undo } from '@codemirror/commands';
import { SearchQuery, findNext, findPrevious, search, setSearchQuery } from '@codemirror/search';
import CodeMirror, { EditorState, EditorView, Facet, Prec, type Extension } from '@uiw/react-codemirror';
import { DEFAULT_EDITOR_THEME, EDITOR_THEMES, EDITOR_THEME_KEYS } from '../utils/editorThemes';
import { Vim, vim } from '@replit/codemirror-vim';
import type { ExplorerEntry } from '../types/explorer';
import type { Finder } from '../types/find';
import { detectIndent, findLanguage } from '../utils/editorLanguages';
import { formatWithLanguageServer, languageIdOf, languageServerFor } from '../utils/languageServer';
import { shortcutFromEvent, useShortcut } from '../utils/shortcuts';
import { notify } from '../ui/Toaster';
import {
  autoSaveDelay,
  CUSTOM_FORMATTER,
  EDITOR_AUTO_SAVE,
  EDITOR_AUTO_SAVE_DELAY,
  EDITOR_FONT_SIZE,
  EDITOR_FONT_SIZES,
  EDITOR_THEME,
  EDITOR_FORMAT_ON_SAVE,
  EDITOR_FORMATTERS,
  LANGUAGE_SERVER_FORMATTER,
  NO_FORMATTER,
  parseFormatters,
  EDITOR_VIM_MODE,
  EDITOR_INDENT_GUIDES,
  EDITOR_INLAY_HINTS,
  EDITOR_LINE_BLAME,
  EDITOR_WORD_WRAP,
  useBooleanSetting,
  useChoiceSetting,
  useTextSetting,
} from '../utils/settings';
import { Icon } from '@iconify/react';
import { countDiagnostics, diagnosticsChanged } from '../utils/editorDiagnostics';
import type { Position } from '../utils/editorDiagnostics';
import { definitionNavigation, revealPosition, type OpenLocation } from '../utils/editorNavigation';
import { showCodeActions } from '../utils/editorCodeActions';
import { refreshProjectProblems } from '../utils/projectProblems';
import { showResults } from '../utils/resultsPanel';
import { SYMBOL_BADGES } from '../utils/symbolKinds';
import { clearActiveEditor, noteEditorActivity, setActiveEditor } from '../utils/activeEditor';
import { lineBlame } from '../utils/editorBlame';
import { indentGuides } from '../utils/editorIndentGuides';
import { inlayHints } from '../utils/editorInlayHints';
import { gitGutter, refreshGitGutter } from '../utils/editorGitGutter';

import { findReferences } from '../utils/editorReferences';
import { renameSymbol } from '../utils/editorRename';

import { LSPPlugin } from '@codemirror/lsp-client';

import MarkdownPreview from './MarkdownPreview';

/** Modes d'affichage d'un fichier. Nouveau mode : l'ajouter ici et le rendre dans FilePreview. */
type EditorMode = 'code' | 'preview';
const MARKDOWN_MODES: readonly { id: EditorMode; label: string }[] = [
  { id: 'code', label: 'Code' },
  { id: 'preview', label: 'Visualiser' },
];

/** Modes proposés selon le langage (nom de @codemirror/language-data) ; un seul mode = pas de switch. */
function editorModesFor(language: string | undefined): readonly { id: EditorMode; label: string }[] {
  return language === 'Markdown' ? MARKDOWN_MODES : [];
}

// Police du terminal. Posée dans le thème CodeMirror (et non en CSS externe) avec une
// hauteur de ligne entière : l'éditeur la mesure, numéros et lignes restent alignés.
export const EDITOR_FONT = '"JetBrainsMono Nerd Font Mono", "JetBrainsMono Nerd Font", "CaskaydiaMono Nerd Font Mono", Consolas, monospace';
// Taille réglable (14 px par défaut, comme le terminal) ; interligne ≈ 1,43 arrondi au pixel.
function fontTheme(size: number) {
  return EditorView.theme({
    '.cm-scroller': {
      fontFamily: EDITOR_FONT,
      fontSize: `${size}px`,
      lineHeight: `${Math.round(size * 20 / 14)}px`,
    },
    // Barre de Vim (mode courant, ligne de commande « : ») dans la police de l'éditeur.
    '.cm-panels': { fontFamily: EDITOR_FONT, fontSize: `${size}px` },
    // Pas de contour pointillé au focus : le curseur suffit à montrer l'éditeur actif.
    '&.cm-focused': { outline: 'none' },
  });
}

// Liste de suggestions, survols et diagnostics : palette sombre de l'app, police de l'éditeur.
const tooltipTheme = EditorView.theme({
  '.cm-tooltip': {
    backgroundColor: 'var(--matrix-popover)',
    border: '1px solid #334155', // slate-700
    borderRadius: '6px',
    color: '#e2e8f0', // slate-200
    boxShadow: '0 8px 24px rgb(0 0 0 / 0.45)',
    overflow: 'hidden',
    fontFamily: EDITOR_FONT, // hors de .cm-scroller : la police ne s'hérite pas
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: EDITOR_FONT,
    maxHeight: '16rem',
    minWidth: '18rem',
    padding: '4px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '2px 6px',
    borderRadius: '4px',
    lineHeight: '20px',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    backgroundColor: 'rgb(3 105 161 / 0.45)', // sky-700
    color: '#f1f5f9',
  },
  '.cm-completionMatchedText': { textDecoration: 'none', color: '#38bdf8', fontWeight: '600' }, // sky-400
  '.cm-completionDetail': { marginLeft: 'auto', paddingLeft: '1.5em', color: '#64748b', fontStyle: 'normal' }, // slate-500
  '.cm-completionIcon': {
    flex: 'none',
    boxSizing: 'border-box',
    minWidth: '1.6em',
    padding: '0 3px',
    opacity: '1',
    textAlign: 'center',
    fontSize: '11px',
    fontWeight: '700',
    lineHeight: '16px',
    borderRadius: '3px',
  },
  // Genre inconnu (snippet, fichier…) : badge neutre plutôt qu'un vide.
  '.cm-completionIcon:not([class*="cm-completionIcon-"])::after': { content: '"·"', color: '#64748b' },
  ...Object.fromEntries(Object.entries(SYMBOL_BADGES).map(([kind, [letter, color]]) => [
    `.cm-completionIcon-${kind}`,
    { color, backgroundColor: `${color}22`, '&::after': { content: `"${letter}"` } },
  ])),
  '.cm-tooltip.cm-tooltip-autocomplete': { overflow: 'visible' },
  '.cm-tooltip.cm-completionInfo': {
    padding: '8px 12px',
    margin: '0 6px',
    maxWidth: '30rem',
    maxHeight: '20rem',
    overflow: 'auto',
    whiteSpace: 'normal',
  },
  '.cm-completion-signature': {
    color: '#7dd3fc',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  '.cm-completion-signature + .cm-lsp-documentation': {
    marginTop: '6px',
    paddingTop: '6px',
    borderTop: '1px solid #334155',
  },
  '.cm-completion-doc .cm-lsp-documentation': { paddingLeft: '0', paddingRight: '0' },
  '.cm-completion-deprecated .cm-completionLabel': { textDecoration: 'line-through', opacity: '0.6' },
  '.cm-tooltip.cm-completionInfo, .cm-tooltip-hover': { fontSize: '13px', lineHeight: '1.5' },
  // Documentation (détail d'une suggestion, survol) : le code sur un fond plus sombre.
  '.cm-lsp-documentation pre': {
    backgroundColor: '#1b263b',
    border: '1px solid #1e293b', // slate-800
    borderRadius: '4px',
    padding: '6px 8px',
    margin: '6px 0',
    overflowX: 'auto',
  },
  '.cm-lsp-documentation :not(pre) > code': {
    backgroundColor: '#1b263b',
    borderRadius: '3px',
    padding: '0 4px',
  },
});

// Panneau Rechercher/Remplacer (Ctrl+F, fourni par la config de base) en français.
const frenchPhrases = EditorState.phrases.of({
  'Find': 'Rechercher',
  'Replace': 'Remplacer',
  'next': 'suivant',
  'previous': 'précédent',
  'all': 'tout',
  'match case': 'respecter la casse',
  'regexp': 'regex',
  'by word': 'mot entier',
  'replace': 'remplacer',
  'replace all': 'tout remplacer',
  'close': 'fermer',
  'current match': 'occurrence actuelle',
  'replaced $ matches': '$ occurrences remplacées',
  'replaced match on line $': 'occurrence remplacée ligne $',
  'on line': 'ligne',
  'Go to line': 'Aller à la ligne',
  'go': 'aller',
  'Diagnostics': 'Problèmes',
  'No diagnostics': 'Aucun problème',
});

// Une tabulation s'affiche sur 4 colonnes ; l'unité insérée suit le fichier (detectIndent).
// Raccourcis de l'éditeur réglés dans les paramètres (combinaison → commande CodeMirror).
// Les touches par défaut de CodeMirror qui ne sont plus assignées sont avalées : un raccourci
// changé ou supprimé ne reste pas actif sous son ancienne touche.
const CODEMIRROR_DEFAULTS = ['Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+Space'];

function editorShortcuts(bindings: [string, (view: EditorView) => boolean][]): Extension {
  return Prec.highest(EditorView.domEventHandlers({
    keydown(event, view) {
      const combo = shortcutFromEvent(event);
      if (!combo) return false;
      const command = bindings.find(([shortcut]) => shortcut === combo)?.[1];
      if (command) {
        command(view);
        event.preventDefault();
        return true;
      }
      if (CODEMIRROR_DEFAULTS.includes(combo)) {
        event.preventDefault();
        return true;
      }
      return false;
    },
  }));
}

// search() : état de recherche que lisent findNext / findPrevious (sans lui, ils ouvrent le panneau).
const baseExtensions = [search(), tooltipTheme, frenchPhrases, EditorState.tabSize.of(4)];

type Preview =
  | { status: 'loading' }
  | { status: 'ready'; text: string }
  | { status: 'error'; message: string };

function textForDisk(draft: string, previous: string): string {
  const endings = new Set(previous.match(/\r\n|\r|\n/g) ?? []);

  if (endings.size > 1) {
    throw new Error(
      'Ce fichier mélange plusieurs fins de ligne. ' +
      'Matrix préfère ne pas les convertir sans ton accord.'
    );
  }

  const separator = previous.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  return draft.replace(/\n/g, separator);
}

function parentOf(path: string) {
  return path.slice(0, Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')));
}

function fileName(path: string) {
  return path.slice(parentOf(path).length + 1);
}

// Commandes « : » de Vim, reliées à l'onglet dont l'éditeur les reçoit.
type VimActions = {
  /** true si le fichier est enregistré (ou n'avait rien à enregistrer). */
  save: () => Promise<boolean>;
  close: (force: boolean) => void;
};
const vimActions = Facet.define<RefObject<VimActions>, RefObject<VimActions> | undefined>({
  combine: values => values[0],
});

function actionsOf(cm: { cm6?: EditorView }) {
  return cm.cm6?.state.facet(vimActions)?.current;
}

function saveAndClose(cm: { cm6?: EditorView }) {
  const actions = actionsOf(cm);
  // Fermeture forcée : l'état « modifié » de l'onglet n'est pas encore à jour.
  void actions?.save().then(saved => { if (saved) actions.close(true); });
}

// :w enregistre, :q ferme (confirmation si modifié), :q! ferme sans confirmer, :wq et :x les deux.
Vim.defineEx('write', 'w', cm => { void actionsOf(cm)?.save(); });
Vim.defineEx('quit', 'q', (cm, params) => actionsOf(cm)?.close(params.argString?.trim() === '!'));
Vim.defineEx('wq', 'wq', saveAndClose);
Vim.defineEx('xit', 'x', saveAndClose);

// Formateur externe (Prettier, rustfmt, commande perso…) : seule la partie modifiée est
// remplacée, le curseur reste en place. Rien n'est appliqué si le texte a changé entre-temps.
async function formatWithCommand(view: EditorView, formatter: string, path: string) {
  const doc = view.state.doc;
  const before = doc.toString();
  const command = formatter.startsWith(CUSTOM_FORMATTER) ? formatter.slice(CUSTOM_FORMATTER.length).trim() : null;
  if (command === '') return;
  const after = command === null
    ? await invoke<string>('format_with_formatter', { key: formatter, path, text: before })
    : await invoke<string>('format_with_command', { command, path, text: before });
  if (after === before || view.state.doc !== doc) return;

  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start && end < after.length - start
    && before[before.length - 1 - end] === after[after.length - 1 - end]
  ) end++;

  view.dispatch({
    changes: { from: start, to: before.length - end, insert: after.slice(start, after.length - end) },
    userEvent: 'format',
  });
}

type FilePreviewProps = {
  path: string;
  /** Onglet affiché : c'est là qu'on vérifie le disque. */
  active: boolean;
  /** Onglet affiché qui a le clavier : un seul, même quand deux sont côte à côte. */
  focused: boolean;
  /** Onglet gardé à droite. */
  side: boolean;
  /** Garde l'onglet à droite à côté d'un autre, ou revient à un seul onglet affiché. */
  onToggleSide: () => void;
  /** Change à chaque prompt du terminal ou actualisation : relire le disque. */
  revision: number;
  onDirtyChange: (path: string, dirty: boolean) => void;
  /** Fermer l'onglet ; `force` saute la confirmation d'un fichier modifié. */
  onClose: (force: boolean) => void;
  /** Reçoit au montage de quoi chercher dans le fichier, null au démontage. */
  registerFinder: (finder: Finder | null) => void;
  /** Position à montrer dès que l'éditeur est prêt (aller à la définition). */
  reveal: Position | null;
  onRevealed: () => void;
  /** Ouvre un autre fichier à une position donnée. */
  onOpenLocation: OpenLocation;
}

export default function FilePreview({ path, active, focused, side, onToggleSide, revision, onDirtyChange, onClose, registerFinder, reveal, onRevealed, onOpenLocation }: FilePreviewProps) {
  const [preview, setPreview] = useState<Preview>({ status: 'loading' });
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Contenu du disque modifié hors de l'éditeur alors qu'un brouillon est en cours.
  const [external, setExternal] = useState<string | null>(null);
  // Fichier introuvable sur le disque (supprimé ou renommé) : le contenu reste dans l'éditeur.
  const [missing, setMissing] = useState(false);

  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [problems, setProblems] = useState({ errors: 0, warnings: 0 });
  const description = useMemo(() => findLanguage(path), [path]);

  const [language, setLanguage] = useState<Extension | null>(null);

  // Modes proposés pour ce fichier ; le raccourci nextEditorMode passe au suivant.
  const modes = editorModesFor(description?.name);
  const [mode, setMode] = useState<EditorMode>('code');
  const showPreview = mode === 'preview';
  // Changement au clavier : l'élément focalisé vient d'être masqué, on focalise le nouveau mode.
  const focusAfterModeChange = useRef(false);
  useEffect(() => {
    if (!focusAfterModeChange.current) return;
    focusAfterModeChange.current = false;
    if (mode === 'code') view.current?.focus();
  }, [mode]);

  useEffect(() => {
    let active = true;
    // Échec de chargement : on garde le texte brut, l'édition reste possible.
    description?.load()
      .then(support => { if (active) setLanguage(support); })
      .catch(() => { });
    return () => { active = false; };
  }, [description]);

  // Serveur de langage de l'utilisateur : complétion, survol, diagnostics…
  // Absent ou en échec, l'éditeur reste pleinement utilisable.
  const [lsp, setLsp] = useState<{ extension: Extension | null; error: string | null }>({ extension: null, error: null });
  useEffect(() => {
    let active = true;
    setLsp({ extension: null, error: null });
    languageServerFor(path)
      .then(extension => { if (active) setLsp({ extension, error: null }); })
      .catch(err => { if (active) setLsp({ extension: null, error: err instanceof Error ? err.message : String(err) }); });
    return () => { active = false; };
  }, [path]);

  const savingRef = useRef(false);
  const latestDraft = useRef<string | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const original = preview.status === 'ready'
    ? preview.text.replace(/\r\n?/g, '\n')
    : '';

  const dirty = draft !== null && draft !== original;

  // Tab et l'auto-indentation reprennent l'indentation du fichier (2 espaces, tabulation…).
  const indent = useMemo(() => detectIndent(original), [original]);
  const [fontSize] = useChoiceSetting(EDITOR_FONT_SIZE, EDITOR_FONT_SIZES, '14');
  const font = useMemo(() => fontTheme(Number(fontSize)), [fontSize]);
  const [themeKey] = useChoiceSetting(EDITOR_THEME, EDITOR_THEME_KEYS, DEFAULT_EDITOR_THEME);
  const editorTheme = EDITOR_THEMES.find(theme => theme.key === themeKey) ?? EDITOR_THEMES[0];
  const [vimMode] = useBooleanSetting(EDITOR_VIM_MODE, false);
  const [wordWrap] = useBooleanSetting(EDITOR_WORD_WRAP, false);
  const [showBlame] = useBooleanSetting(EDITOR_LINE_BLAME, true);
  const [showHints] = useBooleanSetting(EDITOR_INLAY_HINTS, true);
  const [showGuides] = useBooleanSetting(EDITOR_INDENT_GUIDES, true);
  const [autoSave] = useBooleanSetting(EDITOR_AUTO_SAVE, true);
  const [formatOnSave] = useBooleanSetting(EDITOR_FORMAT_ON_SAVE, false);
  const [formattersSetting] = useTextSetting(EDITOR_FORMATTERS);
  const formatter = parseFormatters(formattersSetting)[languageIdOf(path) ?? ''] ?? LANGUAGE_SERVER_FORMATTER;
  // Échec du formateur : l'enregistrement se fait quand même, l'erreur reste affichée en bas.
  const [formatError, setFormatError] = useState<string | null>(null);
  const view = useRef<EditorView | null>(null);
  // En plus de la ref : signale que l'éditeur existe, le fichier étant lu après le montage.
  const [editor, setEditor] = useState<EditorView | null>(null);
  useEffect(() => {
    if (!editor || !reveal) return;
    revealPosition(editor, reveal);
    onRevealed();
  }, [editor, reveal, onRevealed]);

  // Onglet qui a le clavier : la recherche, le retour en arrière… s'adressent à cet éditeur.
  useEffect(() => {
    if (!editor || !focused) return;
    setActiveEditor({ path, view: editor });
    return () => clearActiveEditor(editor);
  }, [editor, focused, path]);

  // Via une ref : l'extension reste stable, et la réponse du serveur voit les onglets à jour.
  const openLocationRef = useRef(onOpenLocation);
  useEffect(() => {
    openLocationRef.current = onOpenLocation;
  });
  const navigation = useMemo(
    () => definitionNavigation((target, position) => openLocationRef.current(target, position)),
    [],
  );
  const gitMarks = useMemo(() => [gitGutter(path), showBlame ? lineBlame(path) : []], [path, showBlame]);
  // Indexation, commit, changement de branche... : la référence change, pas forcément le texte.
  useEffect(() => {
    if (editor && active) refreshGitGutter(editor);
  }, [editor, active, revision]);
  const [delaySetting] = useTextSetting(EDITOR_AUTO_SAVE_DELAY);
  const delay = autoSaveDelay(delaySetting);
  // Rempli après la définition de `save` ; lu par les commandes « : » au moment de l'appel.
  // Recherche du champ de la barre d'onglets : sélectionne le résultat et le fait défiler.
  useEffect(() => {
    registerFinder({
      find(query, backwards, incremental) {
        const editor = view.current;
        if (!editor) return false;
        if (!query) return true;
        editor.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: query })) });
        // Saisie en cours : repartir du début du résultat courant pour le garder s'il correspond encore.
        if (incremental) editor.dispatch({ selection: { anchor: editor.state.selection.main.from } });
        return backwards ? findPrevious(editor) : findNext(editor);
      },
      focus: () => view.current?.focus(),
    });
    return () => registerFinder(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- enregistré une fois, comme TerminalView.
  }, []);

  const vimRef = useRef<VimActions>({ save: async () => false, close: () => { } });
  const [undoKey] = useShortcut('undo');
  const [redoKey] = useShortcut('redo');
  const [saveKey] = useShortcut('saveFile');
  const [modeKey] = useShortcut('nextEditorMode');
  const [completionKey] = useShortcut('triggerCompletion');
  const [codeActionsKey] = useShortcut('codeActions');
  const [renameKey] = useShortcut('renameSymbol');
  const [problemsKey] = useShortcut('showProblems');
  const [sideKey] = useShortcut('toggleSideBySide');
  const [referencesKey] = useShortcut('findReferences');
  const shortcuts = useMemo(
    () => editorShortcuts([[undoKey, undo], [redoKey, redo], [completionKey, startCompletion], [codeActionsKey, showCodeActions], [renameKey, renameSymbol], [referencesKey, findReferences]]),
    [undoKey, redoKey, completionKey, codeActionsKey, renameKey, referencesKey],
  );
  // Référence stable : un nouveau tableau à chaque rendu reconfigurerait l'éditeur à chaque frappe.
  const extensions = useMemo(
    () => [
      // Vim en tête : ses touches doivent passer avant les autres raccourcis.
      ...(vimMode ? [vim({ status: true }), vimActions.of(vimRef)] : []),
      ...baseExtensions,
      shortcuts,
      navigation,
      gitMarks,
      font,
      ...(wordWrap ? [EditorView.lineWrapping] : []),
      indentUnit.of(indent),
      ...(language ? [language] : []),
      ...(lsp.extension ? [lsp.extension, showHints ? inlayHints : []] : []),
      ...(showGuides ? [indentGuides] : []),
    ],
    [vimMode, shortcuts, navigation, gitMarks, font, wordWrap, indent, language, lsp.extension, showHints, showGuides],
  );

  // Dernier état connu, lu par la vérification du disque sans la relancer à chaque frappe.
  const known = useRef({ text: null as string | null, dirty: false });
  useEffect(() => {
    known.current = { text: preview.status === 'ready' ? preview.text : null, dirty };
  });

  function reload(text: string) {
    latestDraft.current = null;
    setDraft(null);
    setPreview({ status: 'ready', text });
    setExternal(null);
    setSaveError(null);
    onDirtyChange(path, false);
  }

  // Un git checkout, un formateur… : sans brouillon on recharge, sinon on demande.
  useEffect(() => {
    if (!active) return;
    let current = true;

    invoke<string>('read_project_file', { path })
      .then(text => {
        if (current) setMissing(false);
        const { text: base, dirty: hasDraft } = known.current;
        if (!current || savingRef.current || base === null || text === base) return;
        if (hasDraft) {
          setExternal(text);
        } else {
          reload(text);
        }
      })
      .catch(() => {
        // Un fichier verrouillé n'est pas « supprimé » : on vérifie son absence du dossier
        // (noms comparés sans la casse, comme Windows).
        const name = path.slice(parentOf(path).length + 1).toLowerCase();
        invoke<ExplorerEntry[]>('list_project_entries', { path: parentOf(path) })
          .then(entries => !entries.some(entry => entry.name.toLowerCase() === name))
          .catch(() => true) // dossier parent disparu lui aussi
          .then(gone => { if (current && gone) setMissing(true); });
      });

    return () => { current = false; };
    // Relancé seulement par ces signaux ; l'état courant est lu dans `known`.
  }, [active, revision, path]);

  // `manual` : Ctrl+S, bouton ou :w ; la sauvegarde automatique reste silencieuse si elle réussit.
  const save = useCallback(async (manual = false) => {
    if (preview.status !== 'ready') return false;
    if (!dirty || draft === null) return true;
    if (savingRef.current) return false;

    savingRef.current = true;
    setSaving(true);
    setSaveError(null);

    let submitted = draft;

    try {
      // Le formatage passe par l'éditeur (onChange) : le texte à écrire est relu dans la vue.
      if (formatOnSave && view.current && formatter !== NO_FORMATTER) {
        try {
          if (formatter === LANGUAGE_SERVER_FORMATTER) await formatWithLanguageServer(view.current);
          else await formatWithCommand(view.current, formatter, path);
          if (mounted.current) setFormatError(null);
        } catch (err) {
          if (mounted.current) setFormatError(String(err));
          if (manual) notify.error(`Formatage impossible : ${err}`);
        }
        submitted = view.current.state.doc.toString();
      }

      const expected = preview.text
      const replacement = textForDisk(submitted, expected);

      await invoke<void>('save_project_file', { path, expected, replacement });
      const plugin = view.current && LSPPlugin.get(view.current);
      if (plugin) {
        plugin.client.sync();
        plugin.client.notification('textDocument/didSave', { textDocument: { uri: plugin.uri } });
        refreshProjectProblems();
      }
      if (manual) notify.success(`« ${fileName(path)} » enregistré`);

      if (!mounted.current) return true;

      setPreview({ status: 'ready', text: replacement });

      onDirtyChange(path, latestDraft.current !== submitted);
      return true;
    } catch (err) {
      if (mounted.current) setSaveError(String(err));
      // Sauvegarde automatique suspendue après une erreur : la signaler même hors de l'onglet.
      notify.error(`Enregistrement de « ${fileName(path)} » impossible : ${err}`);
      return false;
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }, [preview, dirty, draft, path, onDirtyChange, formatOnSave, formatter])

  useEffect(() => {
    vimRef.current = { save: () => save(true), close: onClose };
  });

  useEffect(() => {
    let active = true;

    invoke<string>('read_project_file', { path })
      .then(text => {
        if (active) setPreview({ status: 'ready', text });
      })
      .catch(err => {
        if (active) setPreview({ status: 'error', message: String(err) });
      });

    return () => { active = false; };
  }, [path]);

  async function recreate() {
    const parent = parentOf(path);
    try {
      await invoke('create_project_file', { parent, name: path.slice(parent.length + 1) });
      // Fichier vide : le contenu de l'éditeur devient un brouillon que l'autosave écrit.
      const content = draft ?? original;
      latestDraft.current = content;
      setDraft(content);
      setPreview({ status: 'ready', text: '' });
      setMissing(false);
      setSaveError(null);
      onDirtyChange(path, content !== '');
    } catch (err) {
      setSaveError(String(err));
    }
  }

  useEffect(() => {
    if (!autoSave || !dirty || saving || saveError !== null || missing) return;

    const timer = window.setTimeout(() => {
      void save();
    }, delay);

    return () => window.clearTimeout(timer);
  }, [autoSave, delay, dirty, saving, saveError, missing, save]);

  return (
    <section aria-label="Aperçu du fichier" className="flex min-h-0 flex-col" onKeyDownCapture={event => {
      // Raccourci réglable ; en capture sur toute la section, même hors du texte.
      if (saveKey && shortcutFromEvent(event) === saveKey) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void save(true);
      } else if (modeKey && modes.length > 1 && shortcutFromEvent(event) === modeKey) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        const next = modes[(modes.findIndex(m => m.id === mode) + 1) % modes.length];
        focusAfterModeChange.current = true;
        setMode(next.id);
      }
    }}>
      {missing && (
        <div role="alert" className="flex items-center gap-3 border-b border-amber-900 bg-amber-950/60 px-3 py-1.5 text-xs text-amber-100">
          <p className="min-w-0 flex-1">
            Ce fichier n'existe plus sur le disque (supprimé ou renommé). Son contenu reste ici ;
            ferme l'onglet pour l'abandonner.
          </p>
          <button
            type="button"
            onClick={() => void recreate()}
            className="shrink-0 rounded border border-amber-400/60 px-2 py-0.5 hover:bg-amber-900"
          >
            Recréer avec ce contenu
          </button>
        </div>
      )}
      {!missing && external !== null && (
        <div role="alert" className="flex items-center gap-3 border-b border-sky-900 bg-sky-950/60 px-3 py-1.5 text-xs text-sky-100">
          <p className="min-w-0 flex-1">Ce fichier a été modifié hors de l'éditeur.</p>
          <button
            type="button"
            onClick={() => reload(external)}
            className="shrink-0 rounded border border-sky-400/60 px-2 py-0.5 hover:bg-sky-900"
          >
            Recharger (perdre mes modifications)
          </button>
          <button
            type="button"
            onClick={() => {
              // Le disque devient la base : la prochaine sauvegarde y écrit ma version.
              setPreview({ status: 'ready', text: external });
              setExternal(null);
              setSaveError(null);
            }}
            className="shrink-0 rounded border border-sky-400/60 px-2 py-0.5 hover:bg-sky-900"
          >
            Garder ma version
          </button>
        </div>
      )}
      {saveError !== null && external === null && !missing && (
        <div role="alert" className="flex items-center gap-3 border-b border-amber-900 bg-amber-950/60 px-3 py-1.5 text-xs text-amber-100">
          <p className="min-w-0 flex-1">
            Sauvegarde automatique suspendue : {saveError}
          </p>
          <button
            type="button"
            onClick={() => void save(true)}
            className="shrink-0 rounded border border-amber-400/60 px-2 py-0.5 hover:bg-amber-900"
          >
            Réessayer
          </button>
        </div>
      )}
      {preview.status === 'loading' && <p className="p-3">Lecture…</p>}
      {preview.status === 'error' && <p role="alert" className="p-3">{preview.message}</p>}
      {preview.status === 'ready' && (
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden p-3">
          {modes.length > 1 && (
            <div role="group" aria-label="Mode d'affichage" className="absolute top-4 right-5 z-10 flex overflow-hidden rounded border border-slate-700 bg-slate-900 text-xs">
              {modes.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={mode === id}
                  title={modeKey ? `${label} (${modeKey})` : label}
                  onClick={() => setMode(id)}
                  className={mode === id ? 'bg-sky-700 px-2 py-0.5 text-white' : 'px-2 py-0.5 text-slate-300 hover:bg-slate-800'}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {showPreview && <MarkdownPreview text={draft ?? original} />}
          {/* Masqué mais monté : historique d'annulation, curseur et vue (recherche, formatage) conservés. */}
          <CodeMirror
            value={draft ?? original}
            onChange={value => {
              latestDraft.current = value;
              setDraft(value);
              onDirtyChange(path, value !== original);
            }}
            extensions={extensions}
            onCreateEditor={created => {
              view.current = created;
              setEditor(created);
            }}
            onUpdate={update => {
              if (update.docChanged || diagnosticsChanged(update)) setProblems(countDiagnostics(update.state));
              if (update.docChanged || update.selectionSet || update.transactions.some(tr => tr.reconfigured)) noteEditorActivity(update.view);
              if (!update.selectionSet && !update.docChanged) return;
              const head = update.state.selection.main.head;
              const line = update.state.doc.lineAt(head);
              setCursor({ line: line.number, column: head - line.from + 1 });
            }}
            theme={editorTheme.extension}
            height="100%"
            // Thème par défaut sur le fond de la sidebar (`!` : les styles CodeMirror, hors layer,
            // priment sur Tailwind) ; les autres gardent leur propre fond.
            className={showPreview ? 'hidden' : editorTheme.key === DEFAULT_EDITOR_THEME
              ? 'h-full [&_.cm-editor]:bg-(--matrix-panel)! [&_.cm-gutters]:bg-(--matrix-panel)! [&_.cm-activeLineGutter]:bg-[#6699ff0b]! [&_.cm-panels]:bg-(--matrix-panel)! [&_.cm-panels]:border-slate-700!'
              : 'h-full'}
          />
        </div>
      )}
      {preview.status === 'ready' && (
        <footer className="flex shrink-0 flex-wrap justify-end gap-x-4 border-t border-slate-800 px-3 py-1 text-xs text-slate-400">
          {lsp.extension && (
            <button
              type="button"
              onClick={() => showResults('problems')}
              title={`Afficher les problèmes du projet${problemsKey ? ` (${problemsKey})` : ''}`}
              aria-label={`${problems.errors} erreurs, ${problems.warnings} avertissements dans ce fichier : afficher ceux du projet`}
              className="mr-auto flex cursor-pointer gap-3 hover:text-slate-200"
            >
              <span className={`flex items-center gap-1 ${problems.errors > 0 ? 'text-red-400' : ''}`}>
                <Icon icon="hugeicons:cancel-circle" aria-hidden="true" className="size-3.5" />
                {problems.errors}
              </span>
              <span className={`flex items-center gap-1 ${problems.warnings > 0 ? 'text-amber-300' : ''}`}>
                <Icon icon="hugeicons:alert-02" aria-hidden="true" className="size-3.5" />
                {problems.warnings}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleSide}
            aria-pressed={side}
            aria-label="Garder ce fichier à droite, à côté d'un autre"
            title={`${side ? 'Revenir à un seul onglet' : "Garder à droite, à côté d'un autre onglet"}${sideKey ? ` (${sideKey})` : ''}`}
            className={`cursor-pointer hover:text-slate-200 ${side ? 'text-sky-400' : ''}`}
          >
            <Icon icon="hugeicons:panel-right" aria-hidden="true" className="size-3.5" />
          </button>
          <span>Ligne {cursor.line}, colonne {cursor.column}</span>
          <span>{indent === '\t' ? 'Tabulations' : `Espaces : ${indent.length}`}</span>
          <span>{description?.name ?? 'Texte brut'}</span>
          {lsp.extension && <span className="text-sky-400" title="Serveur de langage connecté">LSP</span>}
          {lsp.error && (
            <span className="text-amber-300" title={lsp.error} aria-label={`Serveur de langage indisponible : ${lsp.error}`}>
              LSP indisponible
            </span>
          )}
          {formatError && (
            <span className="text-amber-300" title={formatError} aria-label={`Formatage impossible : ${formatError}`}>
              Formatage échoué
            </span>
          )}
        </footer>
      )}
    </section>
  );
}
