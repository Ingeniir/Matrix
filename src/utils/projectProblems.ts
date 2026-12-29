import type { LSPClient } from '@codemirror/lsp-client';

import type { LspDiagnostic } from './editorDiagnostics';
import { isLibraryPath, pathFromUri, runningServers, uriKey } from './languageServer';
import { resultsShown } from './resultsPanel';
import { createStore } from './store';

export type FileProblems = { path: string; diagnostics: LspDiagnostic[] };

// Tout ce que chaque serveur a signalé, fichiers fermés compris.
const byClient = new Map<LSPClient, Map<string, FileProblems>>();
const store = createStore<FileProblems[]>([]);
export const useProjectProblems = store.use;

const HINT = 4;
const PUBLISH_MS = 100;
let timer: number | null = null;

// Un serveur envoie une notification par fichier : une seule mise à jour par rafale.
function publish() {
  timer ??= window.setTimeout(() => {
    timer = null;
    store.set([...byClient.values()].flatMap(files => [...files.values()]));
  }, PUBLISH_MS);
}

/** Retient les problèmes d'un fichier, ouvert ou non ; bibliothèques et simples suggestions écartées. */
export function recordProblems(client: LSPClient, uri: string, diagnostics: LspDiagnostic[]) {
  const path = pathFromUri(uri);
  if (!path || isLibraryPath(path)) return;
  const files = byClient.get(client) ?? new Map<string, FileProblems>();
  byClient.set(client, files);
  const kept = diagnostics.filter(({ severity }) => severity !== HINT);
  if (kept.length === 0) {
    if (!files.delete(uriKey(uri))) return;
  } else {
    files.set(uriKey(uri), { path, diagnostics: kept });
  }
  publish();
}

/** Serveur arrêté : ce qu'il signalait n'est plus suivi. */
export function forgetProblems(client: LSPClient) {
  if (byClient.delete(client)) publish();
}

const wholeWorkspace = new WeakSet<LSPClient>();

/**
 * Demande les problèmes de tout le projet aux serveurs qui ne signalent d'eux-mêmes que les
 * fichiers ouverts. Sans effet si l'onglet « Problèmes » n'est pas affiché : l'analyse a un coût.
 * ponytail: TypeScript et Pyright seulement ; rust-analyzer signale déjà tout, et le protocole
 * n'a pas de demande commune que les autres serveurs suivent.
 */
export function refreshProjectProblems() {
  if (!resultsShown('problems')) return;
  for (const { client, server } of runningServers()) {
    if (server === 'typescript') {
      // Le projet TypeScript se désigne par un de ses fichiers ouverts.
      const file = client.workspace.files.find(({ uri }) => !isLibraryPath(pathFromUri(uri) ?? ''))?.uri;
      if (!file) continue;
      client.sync();
      client.request('workspace/executeCommand', {
        command: 'typescript.tsserverRequest',
        arguments: ['geterrForProject', { file, delay: 0 }],
      }).catch(() => { }); // Serveur trop ancien : restent les problèmes des fichiers ouverts.
    } else if (server === 'python' && !wholeWorkspace.has(client)) {
      wholeWorkspace.add(client);
      client.notification('workspace/didChangeConfiguration', {
        settings: { python: { analysis: { diagnosticMode: 'workspace' } } },
      });
    }
  }
}
