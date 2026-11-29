import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ExplorerEntry } from "../types/explorer";
import ExplorerIcon from '../ExplorerIcon';

export default function ExplorerSidebar({ cwd }: { cwd: string | null }) {
  const [entries, setEntries] = useState<ExplorerEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!cwd) return;

    let active = true;

    invoke<ExplorerEntry[]>('list_project_entries', { path: cwd })
      .then(result => {
        if (active) setEntries(result);
      })
      .catch(err => {
        if (active) setError(String(err));
      });

    return () => { active = false; };
  }, []);

  return (
    <aside aria-label="Explorateur de fichiers" className="min-h-0 overflow-auto border-r border-slate-700 bg-slate-900 text-sm text-slate-200">
      <div className="flex items-center gap-2 border-b border-slate-700 p-1.5">
        <ExplorerIcon name={cwd ?? "Aucun dossier local signalé"} isDir={true} />
        <p className="truncate text-xs text-slate-400" title={cwd ?? undefined}>{cwd ?? "Aucun dossier local signalé"}</p>
      </div>

      {error !== null ? (
        <p role="alert">Lecture impossible : {error}</p>
      ) : entries === null ? (
        <p>Chargement...</p>
      ) : entries.length === 0 ? (
        <p>Dossier vide.</p>
      ) : (
        <ul className="p-1.5">
          {entries.map(entry => (
            <li key={entry.name} className="flex item-center gap-2 py-0.5 px-1 cursor-pointer hover:bg-slate-700 transition-colors rounded-md">
              <ExplorerIcon name={entry.name} isDir={entry.isDir} />
              <span className="truncate" title={entry.name}>{entry.name}</span>
            </li>
          ))}
        </ul>
      )
      }
    </aside >
  )
}