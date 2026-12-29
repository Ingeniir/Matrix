import { Icon } from '@iconify/react';

import SearchPanel from './SearchPanel';
import type { OpenLocation } from '../utils/editorNavigation';
import { hideResults, showResults, useResultsPanel, type ResultsTab } from '../utils/resultsPanel';

const TABS: { id: ResultsTab; label: string }[] = [
  { id: 'search', label: 'Recherche' },
];

type ResultsPanelProps = {
  cwd: string | null;
  onOpen: OpenLocation;
  /** Panneau fermé : le clavier revient à l'onglet affiché. */
  onClosed: () => void;
};

/** Panneau sous les onglets. Masqué mais monté : la dernière recherche est conservée. */
export default function ResultsPanel({ cwd, onOpen, onClosed }: ResultsPanelProps) {
  const { open, tab, request } = useResultsPanel();

  function close() {
    hideResults();
    onClosed();
  }

  return (
    <section
      data-results-panel
      aria-label="Résultats"
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        close();
      }}
      className={open ? 'mt-2 flex h-[38%] min-h-32 shrink-0 flex-col rounded-lg border border-slate-700 bg-(--matrix-panel)' : 'hidden'}
    >
      <div className="flex shrink-0 items-center gap-1 px-2 py-1">
        <div role="tablist" aria-label="Type de résultats" className="flex gap-1">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => showResults(id)}
              className={`rounded-md px-2 py-1 text-xs font-semibold ${tab === id ? 'bg-slate-800 text-sky-300' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Fermer le panneau"
          title="Fermer le panneau (Échap)"
          onClick={close}
          className="ml-auto grid size-6 place-items-center rounded text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <Icon icon="hugeicons:cancel-01" aria-hidden="true" className="size-3.5" />
        </button>
      </div>

      <SearchPanel cwd={cwd} visible={open && tab === 'search'} request={request} onOpen={onOpen} />
    </section>
  );
}
