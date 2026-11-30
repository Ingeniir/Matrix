import { createContext, useContext, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import ExplorerIcon from '../ExplorerIcon';
import { Icon } from "@iconify/react";
import { OpenFileContext } from '../context/openFileContext';
import type { ExplorerEntry } from '../types/explorer';

type ExplorerSidebarProps = {
  cwd: string | null;
  revision: number;
  onRefresh: () => void;
};

// Chaque liste montée se recharge quand la révision change.
// Un dossier fermé n’a pas de DirectoryList montée.
const RefreshContext = createContext(0);

// Texte recherché, en minuscules ; vide = aucun filtre.
const FilterContext = createContext('');

export default function ExplorerSidebar({
  cwd,
  revision,
  onRefresh,
}: ExplorerSidebarProps) {
  const folderName = cwd?.split(/[\\/]/).filter(Boolean).pop();
  const [creating, setCreating] = useState<NewEntryKind | null>(null);
  // null : recherche fermée.
  const [search, setSearch] = useState<string | null>(null);

  const toolButton = 'rounded p-1 text-lg text-slate-300 hover:bg-slate-800 disabled:opacity-40';

  return (
    <aside
      aria-label="Explorateur de fichiers"
      className="m-2 mr-0 min-h-0 min-w-0 overflow-auto rounded-lg border border-slate-700 bg-[#001B26] p-3 font-['Segoe_UI_Variable_Text','Segoe_UI',system-ui,sans-serif] text-[13px] text-slate-200"
    >
      {/* Reste en haut au défilement ; le fond masque les entrées qui passent dessous.
          -top-3 compense le p-3 de l'aside, à partir duquel Chromium mesure `top`. */}
      <div className="sticky -top-3 z-10 -mx-3 -mt-3 mb-3 border-b border-slate-700 bg-[#001B26] px-3 pt-3 pb-1">
      <div className="flex items-center justify-between gap-2">
        {/* Nom du dossier courant (après le dernier \) ; « C:\ » donne « C: ». */}
        <h2 className="flex min-w-0 items-center gap-2 font-semibold text-sky-300">
          {folderName && <ExplorerIcon name={folderName} isDir />}
          <span className="truncate">{folderName ?? 'Aucun dossier'}</span>
        </h2>

        <div className="flex shrink-0 items-center">
          <button
            type="button"
            disabled={!cwd}
            onClick={() => setSearch(value => (value === null ? '' : null))}
            aria-label="Rechercher"
            aria-pressed={search !== null}
            title="Rechercher"
            className={`${toolButton} ${search !== null ? 'bg-slate-800 text-sky-300' : ''}`}
          >
            <Icon icon="hugeicons:search-01" />
          </button>

          <button
            type="button"
            disabled={!cwd}
            onClick={() => setCreating('file')}
            aria-label="Nouveau fichier"
            title="Nouveau fichier"
            className={toolButton}
          >
            <Icon icon="hugeicons:file-add" />
          </button>

          <button
            type="button"
            disabled={!cwd}
            onClick={() => setCreating('dir')}
            aria-label="Nouveau dossier"
            title="Nouveau dossier"
            className={toolButton}
          >
            <Icon icon="hugeicons:folder-add" />
          </button>

          <button
            type="button"
            disabled={!cwd}
            onClick={onRefresh}
            aria-label="Actualiser"
            title="Actualiser"
            className={toolButton}
          >
            <Icon icon="hugeicons:refresh-01" />
          </button>
        </div>
      </div>

      {search !== null && (
        <div className="mt-1 flex items-center gap-2 rounded bg-slate-800 px-2 py-1">
          <Icon icon="hugeicons:search-01" aria-hidden="true" className="shrink-0 text-slate-400" />
          <input
            autoFocus
            type="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') setSearch(null);
            }}
            placeholder="Filtrer par nom"
            aria-label="Filtrer les fichiers et dossiers par nom"
            spellCheck={false}
            className="min-w-0 flex-1 border-none bg-transparent text-slate-100 outline-none placeholder:text-slate-500"
          />
        </div>
      )}
      </div>

      {cwd && creating && (
        <NewEntryRow
          key={creating}
          kind={creating}
          parent={cwd}
          onDone={() => setCreating(null)}
          onCreated={onRefresh}
        />
      )}

      <RefreshContext.Provider value={revision}>
        <FilterContext.Provider value={search?.trim().toLowerCase() ?? ''}>
          {cwd && <DirectoryList key={cwd} path={cwd} />}
        </FilterContext.Provider>
      </RefreshContext.Provider>
    </aside>
  );
}

type NewEntryKind = 'file' | 'dir';

function joinPath(parent: string, name: string) {
  return `${parent.replace(/[\\/]+$/, '')}\\${name}`;
}

// Saisie en ligne façon VS Code : Entrée ou perte du focus crée l'entrée,
// Échap (ou un nom vide) annule. Un fichier créé s'ouvre dans l'éditeur.
function NewEntryRow({
  kind,
  parent,
  onDone,
  onCreated,
}: {
  kind: NewEntryKind;
  parent: string;
  onDone: () => void;
  onCreated: () => void;
}) {
  const openFile = useContext(OpenFileContext);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    if (name.trim() === '') {
      onDone();
      return;
    }

    setBusy(true);
    try {
      await invoke<void>(kind === 'file' ? 'create_project_file' : 'create_project_directory', {
        parent,
        name,
      });
      onCreated();
      if (kind === 'file') openFile?.(joinPath(parent, name));
      onDone();
    } catch (err) {
      setError(String(err));
      setBusy(false);
    }
  }

  return (
    <div className="mb-1">
      <div className="flex min-w-0 items-center gap-2 rounded bg-slate-800 py-0.5 pl-5 pr-1">
        <ExplorerIcon name={name || (kind === 'file' ? 'fichier' : 'dossier')} isDir={kind === 'dir'} />
        <input
          autoFocus
          value={name}
          disabled={busy}
          placeholder={kind === 'file' ? 'Nouveau fichier' : 'Nouveau dossier'}
          onChange={event => {
            setName(event.target.value);
            setError(null);
          }}
          onKeyDown={event => {
            if (event.key === 'Enter') void submit();
            if (event.key === 'Escape') onDone();
          }}
          // Une erreur affichée garde la saisie ouverte pour corriger le nom.
          onBlur={() => {
            if (error === null) void submit();
          }}
          aria-label={kind === 'file' ? 'Nom du nouveau fichier' : 'Nom du nouveau dossier'}
          aria-invalid={error !== null}
          spellCheck={false}
          className="min-w-0 flex-1 border-none bg-transparent text-slate-100 outline-none"
        />
      </div>

      {error && (
        <p role="alert" className="break-words py-1 pl-5 text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

function DirectoryList({ path }: { path: string }) {
  const revision = useContext(RefreshContext);
  const [entries, setEntries] = useState<ExplorerEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    invoke<ExplorerEntry[]>('list_project_entries', { path })
      .then(result => {
        if (!active) return;

        setError(null);
        setEntries(result);
      })
      .catch(err => {
        if (active) setError(String(err));
      });

    // Ignorer une ancienne réponse si le dossier a changé ou a été replié.
    return () => {
      active = false;
    };
  }, [path, revision]);

  if (error !== null) {
    return (
      <p role="alert" className="break-words py-1 text-red-300">
        Lecture impossible : {error}
      </p>
    );
  }

  if (entries === null) {
    return <p className="py-1 text-slate-400">Chargement…</p>;
  }

  if (entries.length === 0) {
    return <p className="py-1 text-slate-400">Dossier vide.</p>;
  }

  return (
    <ul>
      {entries.map(entry => (
        <EntryRow key={entry.name} entry={entry} parent={path} />
      ))}
    </ul>
  );
}

function EntryRow({
  entry,
  parent,
}: {
  entry: ExplorerEntry;
  parent: string;
}) {
  const [open, setOpen] = useState(false);
  const openFile = useContext(OpenFileContext);
  const filter = useContext(FilterContext);

  // Filtre : nom qui contient le texte. Un dossier déplié reste visible pour
  // montrer ses résultats ; masqué, la ligne garde son état (pas de démontage).
  if (filter && !entry.name.toLowerCase().includes(filter) && !(entry.isDir && open)) {
    return null;
  }

  const childPath = `${parent.replace(/[\\/]+$/, '')}\\${entry.name}`;

  const label = (
    <>
      <ExplorerIcon name={entry.name} isDir={entry.isDir} />
      <span className="truncate" title={entry.name}>
        {entry.name}
      </span>
    </>
  );

  if (!entry.isDir) {
    return (
      <li>
        <button
          type="button"
          onClick={() => openFile?.(childPath)}
          className="flex w-full min-w-0 items-center gap-2 rounded py-0.5 pl-5 text-left hover:bg-slate-800"
        >
          {label}
        </button>
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="flex w-full min-w-0 items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-slate-800"
      >
        {/* Le chevron pivote vers le bas à l'ouverture. */}
        <span
          aria-hidden="true"
          className={`flex w-3 shrink-0 items-center justify-center transition-transform duration-300 ease-out motion-reduce:transition-none ${open ? 'rotate-90' : ''
            }`}
        >
          <Icon icon="hugeicons:chevron-right" />
        </span>
        {label}
      </button>

      {open && (
        <div className="ml-2 border-l border-slate-700 pl-3">
          <DirectoryList path={childPath} />
        </div>
      )}
    </li>
  );
}
