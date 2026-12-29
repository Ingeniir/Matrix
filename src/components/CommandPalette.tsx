import { invoke } from '@tauri-apps/api/core';
import { useEffect, useMemo, useState } from 'react';

import ExplorerIcon from '../ExplorerIcon';
import { Modal } from '../ui/Modal';
import SymbolBadge from './SymbolBadge';
import { getActiveEditor } from '../utils/activeEditor';
import type { Position } from '../utils/editorDiagnostics';
import type { OpenLocation } from '../utils/editorNavigation';
import { fileSymbols, projectSymbols, symbolPlugin } from '../utils/editorSymbols';
import { fuzzyScore } from '../utils/fuzzy';
import { clientRoot, languageIdOf } from '../utils/languageServer';
import { SHORTCUTS, SHORTCUT_CATEGORIES, useShortcutMap, type ShortcutId } from '../utils/shortcuts';

// Hors palette : actions propres au texte de l'éditeur (raccourcis CodeMirror), et la palette elle-même.
const EXCLUDED = new Set<ShortcutId>(['commandPalette', 'goToFileSymbol', 'goToProjectSymbol', 'undo', 'redo', 'saveFile', 'triggerCompletion', 'codeActions', 'renameSymbol', 'findReferences']);

// Les touches du modal des tâches n'ont de sens que dans le modal.
const COMMANDS = SHORTCUTS.filter(command => !EXCLUDED.has(command.id) && command.category !== 'tasks').map(command => ({
  ...command,
  section: SHORTCUT_CATEGORIES.find(category => category.id === command.category)?.label ?? '',
}));

/** Tous les mots de la recherche apparaissent dans le nom ou la section (casse et accents ignorés). */
function matches(text: string, query: string) {
  const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const haystack = normalize(text);
  return normalize(query).split(/\s+/).filter(Boolean).every(word => haystack.includes(word));
}

type Item =
  | { kind: 'command'; id: ShortcutId; label: string; section: string; keys: string }
  | { kind: 'file'; id: string; relative: string; positions: number[] }
  | { kind: 'symbol'; id: string; symbol: SymbolItem };

type SymbolItem = { name: string; kind: number; path: string; position: Position; detail: string; depth: number };

const MAX_FILES = 50;

type ProjectFiles = { root: string; files: string[]; truncated: boolean };

/** Fichiers du projet (depuis la racine du dépôt Git), lus une fois à l'ouverture de la palette. */
function useProjectFiles(cwd: string | null) {
  const [project, setProject] = useState<ProjectFiles | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!cwd) return;
    let active = true;
    invoke<ProjectFiles>('list_project_files', { path: cwd })
      .then(result => active && setProject(result))
      .catch(err => active && setError(String(err)));
    return () => {
      active = false;
    };
  }, [cwd]);

  return { project, error };
}

/** Symboles du fichier affiché, ou du projet si `search` est donné. Erreur lisible si aucun serveur ne les connaît. */
async function readSymbols(search: string | null): Promise<SymbolItem[]> {
  const editor = getActiveEditor();
  if (!editor) throw new Error('affiche un fichier du projet pour chercher ses symboles.');
  const plugin = symbolPlugin(editor.view);
  if (!plugin) throw new Error('aucun serveur de langage ne connaît les symboles de ce fichier.');

  if (search === null) {
    const symbols = await fileSymbols(plugin);
    return symbols.map(symbol => ({ ...symbol, path: editor.path, detail: `ligne ${symbol.position.line + 1}` }));
  }
  const root = clientRoot(plugin.client);
  const symbols = await projectSymbols(plugin.client, search, languageIdOf(editor.path) === 'rust');
  return symbols.map(symbol => ({
    ...symbol,
    depth: 0,
    detail: [symbol.container, root ? symbol.path.slice(root.length + 1) : symbol.path].filter(Boolean).join(' · '),
  }));
}

const SYMBOL_DELAY_MS = 200;
type Symbols = { symbols: SymbolItem[] | null; error: string | null };
const NO_SYMBOLS: Symbols = { symbols: null, error: null };

/** « @ » : symboles du fichier, lus une fois ; « # » : ceux du projet, redemandés au serveur à chaque pause. */
function useSymbols(query: string): Symbols {
  const scope = query[0];
  const search = scope === '#' ? query.slice(1).trim() : null;
  const [result, setResult] = useState(NO_SYMBOLS);

  useEffect(() => {
    setResult(NO_SYMBOLS);
    if (scope !== '@' && !search) return;
    let active = true;
    const timer = window.setTimeout(() => {
      readSymbols(search).then(
        symbols => active && setResult({ symbols, error: null }),
        err => active && setResult({ symbols: null, error: (err as Error | null)?.message ?? String(err) }),
      );
    }, scope === '@' ? 0 : SYMBOL_DELAY_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [scope, search]);

  return result;
}

/** Nom du fichier, lettres trouvées en gras ; dossier à part. */
function FileLabel({ relative, positions }: { relative: string; positions: number[] }) {
  const nameStart = Math.max(relative.lastIndexOf('\\'), relative.lastIndexOf('/')) + 1;
  const found = new Set(positions);
  const name = [...relative.slice(nameStart)].map((char, index) => (
    found.has(nameStart + index)
      ? <strong key={index} className="font-semibold text-sky-200">{char}</strong>
      : char
  ));
  return (
    <>
      <span className="shrink-0">{name}</span>
      <span className="truncate text-xs opacity-60">{relative.slice(0, Math.max(0, nameStart - 1))}</span>
    </>
  );
}

type CommandPaletteProps = {
  /** Début de la saisie : « @ » pour les symboles du fichier, « # » pour ceux du projet. */
  start: string;
  /** Dossier courant du terminal suivi : la recherche part de la racine de son dépôt Git. */
  root: string | null;
  /** Ferme la palette ; `command` est lancée une fois le focus rendu à l'onglet. */
  onClose: (command?: ShortcutId) => void;
  onOpenFile: (path: string) => void;
  onOpenLocation: OpenLocation;
};

// Comme VS Code : un nom cherche un fichier du projet (recherche floue) ; en tête, « > » cherche une
// commande, « @ » un symbole du fichier affiché, « # » un symbole du projet.
export default function CommandPalette({ start, root, onClose, onOpenFile, onOpenLocation }: CommandPaletteProps) {
  const shortcuts = useShortcutMap();
  const [query, setQuery] = useState(start);
  const [selected, setSelected] = useState(0);
  const commandMode = query.startsWith('>');
  const symbolMode = /^[@#]/.test(query);
  const { symbols, error: symbolError } = useSymbols(query);
  const { project, error } = useProjectFiles(root);

  const files = useMemo(() => {
    if (commandMode || symbolMode || !project) return [];
    return project.files
      .map(relative => ({ relative, hit: fuzzyScore(query, relative) }))
      .filter((file): file is { relative: string; hit: NonNullable<ReturnType<typeof fuzzyScore>> } => file.hit !== null)
      .sort((a, b) => b.hit.score - a.hit.score)
      .slice(0, MAX_FILES);
  }, [commandMode, symbolMode, project, query]);

  // Sans saisie, l'ordre du fichier ; sinon les noms les plus ressemblants d'abord.
  const symbolItems = useMemo(() => {
    const search = query.slice(1).trim();
    if (!symbolMode || !symbols || !search) return (symbolMode && symbols) || [];
    return symbols
      .map(symbol => ({ symbol, score: fuzzyScore(search, symbol.name)?.score }))
      .filter((item): item is { symbol: SymbolItem; score: number } => item.score !== undefined)
      .sort((a, b) => b.score - a.score)
      .map(({ symbol }) => ({ ...symbol, depth: 0 }));
  }, [symbolMode, symbols, query]);

  const results: Item[] = symbolMode
    ? symbolItems.map((symbol, index) => ({ kind: 'symbol', id: String(index), symbol }))
    : commandMode
    ? COMMANDS
      .filter(command => matches(`${command.section} ${command.label}`, query.slice(1)))
      .map(command => ({ kind: 'command', id: command.id, label: command.label, section: command.section, keys: shortcuts[command.id] }))
    : files.map(({ relative, hit }) => ({ kind: 'file', id: relative, relative, positions: hit.positions }));
  const current = Math.min(selected, results.length - 1);

  function pick(item: Item) {
    if (item.kind === 'command') {
      onClose(item.id);
    } else if (item.kind === 'symbol') {
      onClose();
      onOpenLocation(item.symbol.path, item.symbol.position);
    } else if (project) {
      onClose();
      onOpenFile(`${project.root}\\${item.relative}`);
    }
  }

  const symbolStatus = symbolError ? `Symboles indisponibles : ${symbolError}`
    : symbols ? 'Aucun symbole trouvé.'
    : query.trim() === '#' ? "Tape le nom d'un symbole du projet."
    : 'Recherche des symboles…';
  const empty = symbolMode
    ? symbolStatus
    : commandMode
    ? 'Aucune commande trouvée.'
    : !root ? 'Aucun dossier courant : tape « > » pour les commandes.'
    : error ? `Recherche impossible : ${error}`
    : !project ? 'Lecture des fichiers du projet…'
    : query.trim() ? 'Aucun fichier trouvé.'
    : 'Tape un nom de fichier ; « > » pour les commandes, « @ » ou « # » pour les symboles.';

  return (
    <Modal labelledBy="command-palette-title" onClose={() => onClose()} className="w-[min(36rem,90vw)] self-start mt-[12vh] p-2">
      <h2 id="command-palette-title" className="sr-only">Palette de commandes</h2>
      <input
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="command-palette-list"
        aria-activedescendant={results[current] ? `command-${current}` : undefined}
        aria-label="Rechercher un fichier, une commande après « > », un symbole du fichier après « @ » ou du projet après « # »"
        placeholder="Rechercher un fichier (> commandes, @ symboles, # symboles du projet)"
        spellCheck={false}
        autoComplete="off"
        value={query}
        onChange={event => {
          setQuery(event.target.value);
          setSelected(0);
        }}
        onKeyDown={event => {
          const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
          if (step && results.length > 0) {
            event.preventDefault();
            setSelected((current + step + results.length) % results.length);
          } else if (event.key === 'Enter' && results[current]) {
            event.preventDefault();
            pick(results[current]);
          }
        }}
        className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
      />
      <ul id="command-palette-list" role="listbox" aria-label={symbolMode ? 'Symboles' : commandMode ? 'Commandes' : 'Fichiers'} className="mt-2 flex max-h-[50vh] flex-col gap-0.5 overflow-auto">
        {results.map((item, index) => (
          <li
            key={item.id}
            id={`command-${index}`}
            role="option"
            aria-selected={index === current}
            ref={element => { if (index === current) element?.scrollIntoView({ block: 'nearest' }); }}
            onMouseMove={() => setSelected(index)}
            onClick={() => pick(item)}
            className={`flex cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 ${index === current ? 'bg-sky-700 text-white' : 'text-slate-300'}`}
          >
            {item.kind === 'command' ? (
              <>
                <span className="shrink-0 opacity-60">{item.section} :</span>
                <span className="truncate">{item.label}</span>
                {item.keys && (
                  <kbd className="ml-auto shrink-0 rounded border border-current/30 px-1.5 font-mono text-[11px] opacity-80">
                    {item.keys}
                  </kbd>
                )}
              </>
            ) : item.kind === 'symbol' ? (
              <>
                <span style={{ marginLeft: `${item.symbol.depth}rem` }} className="flex"><SymbolBadge kind={item.symbol.kind} /></span>
                <span className="shrink-0">{item.symbol.name}</span>
                <span className="truncate text-xs opacity-60">{item.symbol.detail}</span>
              </>
            ) : (
              <>
                <ExplorerIcon name={item.relative.split(/[\\/]/).pop() ?? item.relative} isDir={false} className="size-4 shrink-0" />
                <FileLabel relative={item.relative} positions={item.positions} />
              </>
            )}
          </li>
        ))}
        {results.length === 0 && <li className="px-3 py-1.5 text-slate-400">{empty}</li>}
      </ul>
      {!commandMode && !symbolMode && project?.truncated && (
        <p className="px-3 pt-2 text-xs text-slate-500">Projet trop grand : seuls les {project.files.length} premiers fichiers sont cherchés.</p>
      )}
    </Modal>
  );
}
