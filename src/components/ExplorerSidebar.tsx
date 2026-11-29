import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ExplorerEntry } from "../types/explorer";
import ExplorerIcon from '../ExplorerIcon';
import { Icon } from "@iconify/react";

export default function ExplorerSidebar({ cwd }: { cwd: string | null }) {
  return (
    <aside aria-label="Explorateur de fichiers" className="min-h-0 overflow-auto border-r border-slate-700 bg-slate-900 text-sm text-slate-200">
      <div className="flex items-center gap-2 border-b border-slate-700 p-1.5">
        <ExplorerIcon name={cwd ?? "Aucun dossier local signalé"} isDir={true} />
        <p className="truncate text-xs text-slate-400" title={cwd ?? undefined}>{cwd ?? "Aucun dossier local signalé"}</p>
      </div>

      {cwd && <DirectoryList key={cwd} path={cwd} />}
    </aside >
  )
}

function DirectoryList({ path }: { path: string }) {
  const [entries, setEntries] = useState<ExplorerEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    invoke<ExplorerEntry[]>('list_project_entries', { path })
      .then(result => { if (active) setEntries(result); })
      .catch(err => { if (active) setError(String(err)); });

    return () => { active = false; };
  }, [path]);

  if (error !== null) return <p role="alert">Lecture impossible : {error}</p>;
  if (entries === null) return <p className="text-slate-400">Chargement…</p>;
  if (entries.length === 0) return <p className="text-slate-400">Dossier vide.</p>;

  return (
    <ul>
      {entries.map(entry => (
        <EntryRow key={entry.name} entry={entry} parent={path} />
      ))}
    </ul>
  );
}

function EntryRow({ entry, parent }: { entry: ExplorerEntry; parent: string }) {
  const [open, setOpen] = useState(false);

  const label = (
    <>
      <ExplorerIcon name={entry.name} isDir={entry.isDir} />
      <span className="truncate" title={entry.name}>{entry.name}</span>
    </>
  );

  if (!entry.isDir) {
    return <li className="flex items-center gap-2 py-0.5 pl-5">{label}</li>;
  }

  const childPath = `${parent.replace(/[\\/]+$/, '')}\\${entry.name}`;

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-slate-800"
      >
        <span aria-hidden="true" className="w-3 shrink-0">{open ? <Icon icon="akar-icons:chevron-down" width="13" height="13" /> : <Icon icon="akar-icons:chevron-right" width="13" height="13" />}</span>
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
