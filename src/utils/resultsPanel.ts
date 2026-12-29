import { createStore } from './store';

/** Onglets du panneau sous l'éditeur. */
export type ResultsTab = 'search' | 'references' | 'problems';

/** `request` change à chaque demande d'affichage : le panneau reprend alors le clavier. */
const panel = createStore<{ open: boolean; tab: ResultsTab; request: number }>({
  open: false, tab: 'search', request: 0,
});

export const useResultsPanel = panel.use;

export function showResults(tab: ResultsTab) {
  panel.set({ open: true, tab, request: panel.get().request + 1 });
}

/** true si cet onglet est à l'écran. */
export function resultsShown(tab: ResultsTab) {
  return panel.get().open && panel.get().tab === tab;
}

export function hideResults() {
  panel.set({ ...panel.get(), open: false });
}

/**
 * Raccourci d'un onglet : l'affiche, ou ferme le panneau si cet onglet a déjà le clavier.
 * Renvoie true si le panneau est affiché.
 */
export function toggleResults(tab: ResultsTab): boolean {
  const { open, tab: shown } = panel.get();
  if (open && shown === tab && document.activeElement?.closest('[data-results-panel]')) {
    hideResults();
    return false;
  }
  showResults(tab);
  return true;
}
