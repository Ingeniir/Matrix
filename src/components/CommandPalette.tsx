import { invoke } from '@tauri-apps/api/core';
import { useEffect, useMemo, useState } from 'react';

import ExplorerIcon from '../ExplorerIcon';
import { Modal } from '../ui/Modal';
import { fuzzyScore } from '../utils/fuzzy';
import { SHORTCUTS, SHORTCUT_CATEGORIES, useShortcutMap, type ShortcutId } from '../utils/shortcuts';

// Hors palette : actions propres au texte de l'éditeur (raccourcis CodeMirror), commande sans
// action pour l'instant, et la palette elle-même.
const EXCLUDED = new Set<ShortcutId>(['commandPalette', 'findInFiles', 'undo', 'redo', 'saveFile', 'triggerCompletion', 'codeActions', 'renameSymbol']);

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
  | { kind: 'file'; id: string; relative: string; positions: number[] };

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
  /** Dossier courant du terminal suivi : la recherche part de la racine de son dépôt Git. */
  root: string | null;
  /** Ferme la palette ; `command` est lancée une fois le focus rendu à l'onglet. */
  onClose: (command?: ShortcutId) => void;
  onOpenFile: (path: string) => void;
};

// Comme VS Code : un nom cherche un fichier du projet (recherche floue), « > » en tête une commande.
export default function CommandPalette({ root, onClose, onOpenFile }: CommandPaletteProps) {
  const shortcuts = useShortcutMap();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const commandMode = query.startsWith('>');
  const { project, error } = useProjectFiles(root);

  const files = useMemo(() => {
    if (commandMode || !project) return [];
    return project.files
      .map(relative => ({ relative, hit: fuzzyScore(query, relative) }))
      .filter((file): file is { relative: string; hit: NonNullable<ReturnType<typeof fuzzyScore>> } => file.hit !== null)
      .sort((a, b) => b.hit.score - a.hit.score)
      .slice(0, MAX_FILES);
  }, [commandMode, project, query]);

  const results: Item[] = commandMode
    ? COMMANDS
      .filter(command => matches(`${command.section} ${command.label}`, query.slice(1)))
      .map(command => ({ kind: 'command', id: command.id, label: command.label, section: command.section, keys: shortcuts[command.id] }))
    : files.map(({ relative, hit }) => ({ kind: 'file', id: relative, relative, positions: hit.positions }));
  const current = Math.min(selected, results.length - 1);

  function pick(item: Item) {
    if (item.kind === 'command') {
      onClose(item.id);
    } else if (project) {
      onClose();
      onOpenFile(`${project.root}\\${item.relative}`);
    }
  }

  const empty = commandMode
    ? 'Aucune commande trouvée.'
    : !root ? 'Aucun dossier courant : tape « > » pour les commandes.'
    : error ? `Recherche impossible : ${error}`
    : !project ? 'Lecture des fichiers du projet…'
    : query.trim() ? 'Aucun fichier trouvé.'
    : 'Tape un nom de fichier, ou « > » pour les commandes.';

  return (
    <Modal labelledBy="command-palette-title" onClose={() => onClose()} className="w-[min(36rem,90vw)] self-start mt-[12vh] p-2">
      <h2 id="command-palette-title" className="sr-only">Palette de commandes</h2>
      <input
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="command-palette-list"
        aria-activedescendant={results[current] ? `command-${current}` : undefined}
        aria-label="Rechercher un fichier, ou une commande après « > »"
        placeholder="Rechercher un fichier (> pour les commandes)"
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
      <ul id="command-palette-list" role="listbox" aria-label={commandMode ? 'Commandes' : 'Fichiers'} className="mt-2 flex max-h-[50vh] flex-col gap-0.5 overflow-auto">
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
      {!commandMode && project?.truncated && (
        <p className="px-3 pt-2 text-xs text-slate-500">Projet trop grand : seuls les {project.files.length} premiers fichiers sont cherchés.</p>
      )}
    </Modal>
  );
}
