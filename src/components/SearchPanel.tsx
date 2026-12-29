import { invoke } from '@tauri-apps/api/core';
import { useEffect, useMemo, useRef, useState } from 'react';

import LocationList, { type LocationGroup } from './LocationList';
import { getActiveEditor } from '../utils/activeEditor';
import type { OpenLocation } from '../utils/editorNavigation';

/** Résultat de `search_project_text` (miroir du struct Rust). */
type ProjectMatches = {
  root: string;
  files: { path: string; matches: { line: number; character: number; text: string; from: number; to: number }[] }[];
  truncated: boolean;
};

/** Pause dans la frappe avant de chercher. */
const DELAY = 250;
const MIN_LENGTH = 2;

const OPTIONS = [
  { id: 'caseSensitive', label: 'Respecter la casse', text: 'Aa' },
  { id: 'wholeWord', label: 'Mot entier', text: 'ab|' },
  { id: 'regex', label: 'Expression régulière', text: '.*' },
] as const;

type SearchPanelProps = {
  /** Dossier courant du terminal suivi : la recherche part de la racine de son dépôt Git. */
  cwd: string | null;
  visible: boolean;
  /** Change à chaque demande d'affichage : reprendre le clavier. */
  request: number;
  onOpen: OpenLocation;
};

export default function SearchPanel({ cwd, visible, request, onOpen }: SearchPanelProps) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState({ caseSensitive: false, wholeWord: false, regex: false });
  // Entrée relance la même recherche, le disque ayant pu changer.
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<ProjectMatches | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);

  // Une sélection sur une seule ligne de l'éditeur devient la recherche, comme VS Code.
  useEffect(() => {
    if (!visible) return;
    const view = getActiveEditor()?.view;
    if (view) {
      const { from, to } = view.state.selection.main;
      const selected = view.state.sliceDoc(from, Math.min(to, from + 200));
      if (selected.trim() && !selected.includes('\n')) setQuery(selected);
    }
    input.current?.focus();
    // Après le rendu de la nouvelle recherche : elle est sélectionnée en entier.
    requestAnimationFrame(() => input.current?.select());
  }, [visible, request]);

  useEffect(() => {
    if (!cwd || query.trim().length < MIN_LENGTH) {
      setResult(null);
      setError(null);
      setSearching(false);
      return;
    }
    let active = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      invoke<ProjectMatches>('search_project_text', { path: cwd, query, options })
        .then(found => {
          if (!active) return;
          setResult(found);
          setError(null);
        })
        .catch(err => {
          if (!active) return;
          setResult(null);
          setError(String(err));
        })
        .finally(() => { if (active) setSearching(false); });
    }, DELAY);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [cwd, query, options, attempt]);

  const groups = useMemo((): LocationGroup[] => (result?.files ?? []).map(({ path, matches }) => ({
    path,
    locations: matches.map(({ line, character, text, from, to }) => ({ position: { line, character }, text, from, to })),
  })), [result]);
  const count = groups.reduce((total, group) => total + group.locations.length, 0);

  const status = !cwd ? 'Aucun dossier courant.'
    : error ?? (query.trim().length < MIN_LENGTH ? 'Tape au moins deux caractères.'
      : searching ? 'Recherche…'
      : count === 0 ? 'Aucun résultat.'
      : `${count} résultat${count > 1 ? 's' : ''} dans ${groups.length} fichier${groups.length > 1 ? 's' : ''}`
        + (result?.truncated ? ' (liste incomplète : précise la recherche)' : ''));

  return (
    <div className={visible ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
      <div className="flex shrink-0 items-center gap-1 px-2 pb-1">
        <input
          ref={input}
          type="text"
          aria-label="Rechercher dans les fichiers du projet"
          aria-invalid={error !== null}
          placeholder="Rechercher dans les fichiers du projet"
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              setAttempt(value => value + 1);
            } else if (event.key === 'ArrowDown') {
              event.preventDefault();
              event.currentTarget.closest('[data-results-panel]')
                ?.querySelector<HTMLElement>('[data-location-list] button')?.focus();
            }
          }}
          className={`w-80 min-w-0 rounded-md border bg-slate-900 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none ${error ? 'border-red-400' : 'border-slate-700'}`}
        />
        {OPTIONS.map(({ id, label, text }) => (
          <button
            key={id}
            type="button"
            aria-label={label}
            title={label}
            aria-pressed={options[id]}
            onClick={() => setOptions(current => ({ ...current, [id]: !current[id] }))}
            className={`h-6 min-w-7 shrink-0 rounded px-1 font-mono text-xs ${options[id] ? 'bg-sky-700 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
          >
            {text}
          </button>
        ))}
        <p role="status" className={`ml-2 truncate text-xs ${error ? 'text-red-300' : 'text-slate-400'}`}>{status}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <LocationList label="Résultats de la recherche" groups={groups} root={result?.root ?? null} onOpen={onOpen} />
      </div>
    </div>
  );
}
