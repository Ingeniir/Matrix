import { invoke } from '@tauri-apps/api/core';
import { LSPPlugin, type LSPClient } from '@codemirror/lsp-client';
import type { EditorView } from '@uiw/react-codemirror';

import type { FileLocation, LocationGroup } from '../components/LocationList';
import { notify } from '../ui/Toaster';
import type { Position } from './editorDiagnostics';
import { clientRoot, keepClientForLibrary, openedFile, pathFromUri, requestStable } from './languageServer';
import { showResults } from './resultsPanel';
import { createStore } from './store';

type Location = { uri: string; range: { start: Position; end: Position } };
type References = { name: string; loading: boolean; root: string | null; groups: LocationGroup[] };

const store = createStore<References | null>(null);
export const useReferences = store.use;

const BEFORE = 60;
const LENGTH = 240;

/** Ligne sans son indentation, coupée autour de `start` si elle est longue. */
export function excerpt(line: string, position: Position, end: number): FileLocation {
  const { character } = position;
  const indent = line.length - line.trimStart().length;
  const start = Math.min(character, Math.max(indent, character - BEFORE));
  const text = line.slice(start, start + LENGTH);
  return { position, text, from: character - start, to: Math.min(end - start, text.length) };
}

/** Lignes d'un fichier : celles de l'éditeur s'il est ouvert, sinon celles du disque. */
async function linesOf(client: LSPClient, uri: string, path: string): Promise<string[]> {
  const view = openedFile(client, uri)?.getView();
  if (view) return view.state.doc.toString().split('\n');
  try {
    return (await invoke<string>('read_project_file', { path })).split(/\r\n?|\n/);
  } catch {
    return []; // Fichier trop gros ou disparu : l'emplacement reste listé, sans extrait.
  }
}

async function collect(client: LSPClient, locations: Location[], current: string | null): Promise<LocationGroup[]> {
  const byPath = new Map<string, { uri: string; path: string; ranges: Location['range'][] }>();
  for (const { uri, range } of locations) {
    const path = pathFromUri(uri);
    if (!path) continue;
    const file = byPath.get(path.toLowerCase()) ?? { uri, path, ranges: [] };
    byPath.set(path.toLowerCase(), file);
    const known = file.ranges.some(({ start }) =>
      start.line === range.start.line && start.character === range.start.character);
    if (!known) file.ranges.push(range);
  }

  const groups = await Promise.all([...byPath.values()].map(async ({ uri, path, ranges }) => {
    keepClientForLibrary(path, client);
    const lines = await linesOf(client, uri, path);
    ranges.sort((a, b) => a.start.line - b.start.line || a.start.character - b.start.character);
    return {
      path,
      locations: ranges.map(({ start, end }) => {
        const line = lines[start.line] ?? '';
        return excerpt(line, start, end.line === start.line ? end.character : line.length);
      }),
    };
  }));
  // Fichier affiché d'abord, puis l'ordre des chemins.
  const rank = ({ path }: LocationGroup) => (path.toLowerCase() === current?.toLowerCase() ? 0 : 1);
  return groups.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
}

async function search(view: EditorView, plugin: LSPPlugin) {
  const { client } = plugin;
  const { head } = view.state.selection.main;
  const word = view.state.wordAt(head);
  const pending: References = {
    name: word ? view.state.sliceDoc(word.from, word.to) : '', loading: true, root: clientRoot(client), groups: [],
  };
  store.set(pending);
  showResults('references');

  try {
    client.sync();
    const locations = await requestStable<Location[] | null>(client, 'textDocument/references', {
      textDocument: { uri: plugin.uri },
      position: plugin.toPosition(head),
      context: { includeDeclaration: true },
    });
    const groups = await collect(client, locations ?? [], pathFromUri(plugin.uri));
    // Une recherche plus récente a pris la place.
    if (store.get() !== pending) return;
    store.set({ ...pending, loading: false, groups });
    showResults('references'); // le clavier passe à la première référence
  } catch (err) {
    if (store.get() === pending) store.set({ ...pending, loading: false });
    notify.error(`Recherche des références impossible : ${(err as Error | null)?.message ?? err}`);
  }
}

/** Commande : lister les références du symbole sous le curseur dans tout le projet. */
export function findReferences(view: EditorView): boolean {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.serverCapabilities?.referencesProvider) {
    notify.info('Aucun serveur de langage ne sait chercher les références dans ce fichier.');
    return false;
  }
  void search(view, plugin);
  return true;
}
