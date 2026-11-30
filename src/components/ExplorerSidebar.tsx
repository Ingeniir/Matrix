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

export default function ExplorerSidebar({
  cwd,
  revision,
  onRefresh,
}: ExplorerSidebarProps) {
  const folderName = cwd?.split(/[\\/]/).filter(Boolean).pop();

  return (
    <aside
      aria-label="Explorateur de fichiers"
      className="m-2 mr-0 min-h-0 min-w-0 overflow-auto rounded-lg border border-slate-700 bg-[#001B26] p-3 text-sm text-slate-200"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        {/* Nom du dossier courant (après le dernier \) ; « C:\ » donne « C: ». */}
        <h2 className="flex min-w-0 items-center gap-2 font-semibold text-sky-300">
          {folderName && <ExplorerIcon name={folderName} isDir />}
          <span className="truncate">{folderName ?? 'Aucun dossier'}</span>
        </h2>

        <button
          type="button"
          disabled={!cwd}
          onClick={onRefresh}
          className="rounded p-1 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          <Icon icon="akar-icons:arrow-counter-clockwise" />
        </button>
      </div>

      <p
        className="mb-2 truncate text-xs text-slate-400"
        title={cwd ?? undefined}
      >
        {cwd ?? 'Aucun dossier local signalé'}
      </p>

      <RefreshContext.Provider value={revision}>
        {cwd && <DirectoryList key={cwd} path={cwd} />}
      </RefreshContext.Provider>
    </aside>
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
        <span aria-hidden="true" className="w-3 shrink-0">
          {open ? '▾' : '▸'}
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
