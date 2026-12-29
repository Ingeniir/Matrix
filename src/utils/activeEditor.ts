import type { EditorView } from '@uiw/react-codemirror';

import { createStore } from './store';

/** Éditeur affiché, null si aucun fichier ne l'est. */
const active = createStore<{ path: string; view: EditorView } | null>(null);

export const getActiveEditor = active.get;
export const setActiveEditor = active.set;

/** Oublie `view` si c'est encore l'éditeur affiché (onglet masqué ou fermé). */
export function clearActiveEditor(view: EditorView) {
  if (active.get()?.view === view) active.set(null);
}
