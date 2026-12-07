import { Icon } from '@iconify/react';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';

import ExplorerIcon from '../ExplorerIcon';
import type { ExplorerEntry } from '../types/explorer';
import { Modal } from '../ui/Modal';

const MAX_SUGGESTIONS = 10;

type NewPathFileModalProps = {
  /** Dossier de départ : le champ s'ouvre sur ce chemin. */
  cwd: string | null;
  /** Crée le fichier (ou le dossier) `name` dans `parent` ; rejette avec un message à afficher. */
  onCreate: (parent: string, name: string, isDir: boolean) => Promise<void>;
  onClose: () => void;
};

/** « C:\projet\sr » → dossier « C:\projet\ » (séparateur final gardé) et fragment « sr ». */
function splitPath(value: string) {
  const index = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/'));
  return { dir: value.slice(0, index + 1), fragment: value.slice(index + 1) };
}

/** Entrées dont le nom contient le fragment (casse ignorée), celles qui commencent par lui d'abord. */
function suggestionsFor(entries: ExplorerEntry[], fragment: string) {
  const needle = fragment.toLowerCase();
  const matches = entries.filter(entry => entry.name.toLowerCase().includes(needle));
  const starts = matches.filter(entry => entry.name.toLowerCase().startsWith(needle));
  const others = matches.filter(entry => !entry.name.toLowerCase().startsWith(needle));
  return [...starts, ...others].slice(0, MAX_SUGGESTIONS);
}

// Ctrl+N : un seul champ, chemin absolu du fichier à créer. Les entrées du dossier tapé
// sont proposées dessous ; Tab complète avec la suggestion surlignée (flèches pour changer).
export default function NewPathFileModal({ cwd, onCreate, onClose }: NewPathFileModalProps) {
  const [value, setValue] = useState(cwd ? `${cwd.replace(/[\\/]+$/, '')}\\` : '');
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Entrées du dossier tapé ; null = dossier introuvable.
  const [listing, setListing] = useState<{ dir: string; entries: ExplorerEntry[] | null }>({ dir: '', entries: [] });

  const { dir, fragment } = splitPath(value);

  useEffect(() => {
    if (!dir) return;
    let active = true;
    invoke<ExplorerEntry[]>('list_project_entries', { path: dir })
      .then(entries => { if (active) setListing({ dir, entries }); })
      .catch(() => { if (active) setListing({ dir, entries: null }); });
    return () => { active = false; };
  }, [dir]);

  const entries = listing.dir === dir ? listing.entries : [];
  const suggestions = entries ? suggestionsFor(entries, fragment) : [];
  const current = Math.min(selected, suggestions.length - 1);
  // Nom sans extension (aucun point) : un dossier, pas un fichier.
  const isDir = fragment !== '' && !fragment.includes('.');

  function change(next: string) {
    setValue(next);
    setSelected(0);
    setError(null);
  }

  function complete(entry: ExplorerEntry) {
    change(dir + entry.name + (entry.isDir ? '\\' : ''));
  }

  // forceFile (Maj+Entrée) : fichier même sans extension (Makefile, LICENSE…).
  async function submit(forceFile = false) {
    if (!dir) return setError('Indique un chemin absolu, par exemple C:\\projet\\fichier.txt.');
    if (!fragment) return setError('Indique un nom après le dossier.');
    try {
      await onCreate(dir, fragment, isDir && !forceFile);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <Modal labelledBy="new-path-file-title" onClose={onClose} className="w-[36rem] p-3">
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <h2 id="new-path-file-title" className="sr-only">Créer un fichier</h2>
        <label className="flex items-center gap-2 rounded border border-slate-600 bg-slate-900 px-2 focus-within:border-sky-500">
          {isDir
            ? <Icon icon="hugeicons:folder-add" aria-hidden="true" className="size-4 shrink-0 text-sky-400" />
            : <Icon icon="hugeicons:file-add" aria-hidden="true" className="size-4 shrink-0 text-sky-400" />}
          <input
            autoFocus
            value={value}
            role="combobox"
            aria-label="Chemin du fichier à créer"
            aria-expanded={suggestions.length > 0}
            aria-controls="new-path-file-suggestions"
            aria-activedescendant={suggestions.length > 0 ? `new-path-file-${current}` : undefined}
            aria-autocomplete="list"
            aria-invalid={error !== null}
            spellCheck={false}
            autoComplete="off"
            onChange={event => change(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && event.shiftKey) {
                event.preventDefault();
                void submit(true);
                return;
              }
              if (suggestions.length === 0) return;
              if (event.key === 'Tab' && !event.shiftKey) {
                event.preventDefault();
                complete(suggestions[current]);
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const step = event.key === 'ArrowDown' ? 1 : -1;
                setSelected((current + step + suggestions.length) % suggestions.length);
              }
            }}
            className="w-full bg-transparent py-1.5 text-slate-100 outline-none"
          />
        </label>

        <p aria-live="polite" className="mt-1 text-xs text-slate-400">
          {isDir ? 'Sans extension : un dossier sera créé (Maj+Entrée pour un fichier).' : fragment && 'Un fichier sera créé.'}
          {dir && entries === null && ' Les dossiers manquants seront créés.'}
        </p>
        {error && <p role="alert" className="mt-2 break-words text-xs text-red-300">{error}</p>}

        {suggestions.length > 0 && (
          <ul id="new-path-file-suggestions" role="listbox" aria-label="Suggestions" className="mt-2 max-h-72 overflow-y-auto">
            {suggestions.map((entry, index) => (
              <li
                key={entry.name}
                id={`new-path-file-${index}`}
                role="option"
                aria-selected={index === current}
                // mousedown : garder le focus dans le champ.
                onMouseDown={event => { event.preventDefault(); complete(entry); }}
                onMouseMove={() => setSelected(index)}
                className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1 ${index === current ? 'bg-sky-700 text-slate-100' : 'text-slate-300'}`}
              >
                <ExplorerIcon name={entry.name} isDir={entry.isDir} className="size-4 shrink-0" />
                <span className="truncate">{entry.name}{entry.isDir && '\\'}</span>
              </li>
            ))}
          </ul>
        )}
      </form>
    </Modal>
  );
}
