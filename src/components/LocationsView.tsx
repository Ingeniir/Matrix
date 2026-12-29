import { useEffect, useRef } from 'react';

import LocationList, { type LocationGroup } from './LocationList';
import type { OpenLocation } from '../utils/editorNavigation';

type LocationsViewProps = {
  label: string;
  status: string;
  groups: LocationGroup[];
  root: string | null;
  /** Change à chaque demande d'affichage : la première ligne prend le clavier. */
  request: number;
  onOpen: OpenLocation;
};

/** Onglet du panneau sans saisie : un résumé, puis les emplacements. */
export default function LocationsView({ label, status, groups, root, request, onOpen }: LocationsViewProps) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Liste encore vide : elle prend quand même le clavier (↓, Échap).
    const target = list.current?.querySelector<HTMLElement>('button')
      ?? list.current?.querySelector<HTMLElement>('[data-location-list]');
    target?.focus();
  }, [request]);

  return (
    <>
      <p role="status" className="shrink-0 truncate px-3 pb-1 text-xs text-slate-400">{status}</p>
      <div ref={list} className="min-h-0 flex-1 overflow-auto">
        <LocationList label={label} groups={groups} root={root} onOpen={onOpen} />
      </div>
    </>
  );
}

export const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`;
export const countOf = (groups: LocationGroup[]) => groups.reduce((total, group) => total + group.locations.length, 0);
