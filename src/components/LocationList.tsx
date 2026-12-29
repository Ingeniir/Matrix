import type { KeyboardEvent, ReactNode } from 'react';

import ExplorerIcon from '../ExplorerIcon';
import type { OpenLocation } from '../utils/editorNavigation';
import type { Position } from '../utils/editorDiagnostics';

/** Ligne d'un fichier ; `from` et `to` : partie de `text` mise en valeur. */
export type FileLocation = { position: Position; text: string; from: number; to: number; icon?: ReactNode };
export type LocationGroup = { path: string; locations: FileLocation[] };

type LocationListProps = {
  label: string;
  groups: LocationGroup[];
  /** Dossier retiré du début des chemins affichés. */
  root: string | null;
  onOpen: OpenLocation;
};

function splitPath(path: string, root: string | null) {
  const relative = root && path.toLowerCase().startsWith(`${root.toLowerCase()}\\`) ? path.slice(root.length + 1) : path;
  const at = relative.lastIndexOf('\\');
  return { name: relative.slice(at + 1), folder: relative.slice(0, Math.max(0, at)) };
}

// ↑ ↓ passent d'une ligne à l'autre ; Entrée ouvre une ligne ou replie un fichier (éléments natifs).
function onKeyDown(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  if (!step) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('summary, button')]
    .filter(row => row.checkVisibility());
  event.preventDefault();
  rows[rows.indexOf(document.activeElement as HTMLElement) + step]?.focus();
}

/** Emplacements groupés par fichier : résultats de recherche, références, problèmes. */
export default function LocationList({ label, groups, root, onOpen }: LocationListProps) {
  return (
    <div role="group" aria-label={label} data-location-list tabIndex={-1} onKeyDown={onKeyDown} className="min-h-full pb-2 text-[13px] outline-none">
      {groups.map(({ path, locations }) => {
        const { name, folder } = splitPath(path, root);
        return (
          <details key={path} open>
            <summary title={path} className="flex cursor-pointer items-center gap-2 rounded px-2 py-0.5 hover:bg-slate-800 focus-visible:bg-slate-800 focus-visible:outline-none">
              <ExplorerIcon name={name} isDir={false} className="size-4 shrink-0" />
              <span className="shrink-0 text-slate-200">{name}</span>
              <span className="truncate text-xs text-slate-500">{folder}</span>
              <span className="ml-auto shrink-0 rounded-full bg-slate-700 px-1.5 text-xs text-slate-300">{locations.length}</span>
            </summary>
            {locations.map(({ position, text, from, to, icon }, index) => (
              <button
                key={index}
                type="button"
                title={text}
                onClick={() => onOpen(path, position)}
                className="flex w-full cursor-pointer items-center gap-2 rounded py-0.5 pr-2 pl-8 text-left font-mono text-xs text-slate-400 hover:bg-slate-800 focus-visible:bg-sky-700 focus-visible:text-white focus-visible:outline-none"
              >
                {icon}
                <span className="w-10 shrink-0 text-right opacity-60">{position.line + 1}</span>
                <span className="truncate whitespace-pre">
                  {text.slice(0, from)}
                  <mark className="bg-transparent font-semibold text-sky-300">{text.slice(from, to)}</mark>
                  {text.slice(to)}
                </span>
              </button>
            ))}
          </details>
        );
      })}
    </div>
  );
}
