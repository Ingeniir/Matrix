import type { EditorState, EditorView } from '@uiw/react-codemirror';

import { createStore } from './store';

/** Éditeur affiché, null si aucun fichier ne l'est. */
const active = createStore<{ path: string; view: EditorView } | null>(null);

export const getActiveEditor = active.get;
export const setActiveEditor = active.set;
export const useActiveEditor = active.use;

/** Dernier changement dans l'éditeur affiché : texte, curseur, serveur connecté. */
const activity = createStore<{ view: EditorView; state: EditorState } | null>(null);
export const useEditorActivity = activity.use;

export function noteEditorActivity(view: EditorView) {
  if (active.get()?.view === view) activity.set({ view, state: view.state });
}

/** Oublie `view` si c'est encore l'éditeur affiché (onglet masqué ou fermé). */
export function clearActiveEditor(view: EditorView) {
  if (active.get()?.view === view) active.set(null);
}
