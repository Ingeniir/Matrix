import { LSPPlugin, type LSPClient } from '@codemirror/lsp-client';
import type { EditorView } from '@uiw/react-codemirror';

import type { Position } from './editorDiagnostics';
import { isLibraryPath, pathFromUri, requestStable } from './languageServer';

type LspRange = { start: Position; end: Position };
// Les deux formes du protocole : arbre, ou liste à plat des anciens serveurs.
type DocumentSymbol = { name: string; kind: number; range: LspRange; selectionRange: LspRange; children?: DocumentSymbol[] };
type SymbolInformation = { name: string; kind: number; location: { uri: string; range?: LspRange }; containerName?: string };

/** Symbole d'un fichier ; `range` : tout son corps, `position` : son nom. */
export type FileSymbol = { name: string; kind: number; depth: number; position: Position; range: LspRange };
export type ProjectSymbol = { name: string; kind: number; path: string; position: Position; container: string };

export const symbolCapabilities = {
  textDocument: { documentSymbol: { hierarchicalDocumentSymbolSupport: true } },
  workspace: { symbol: {} },
};

const before = (a: Position, b: Position) => a.line - b.line || a.character - b.character;

function flatten(symbols: (DocumentSymbol | SymbolInformation)[], depth = 0): FileSymbol[] {
  return symbols
    .flatMap((symbol): DocumentSymbol[] => {
      if (!('location' in symbol)) return [symbol];
      const { name, kind, location: { range } } = symbol;
      return range ? [{ name, kind, range, selectionRange: range }] : [];
    })
    .sort((a, b) => before(a.range.start, b.range.start))
    .flatMap(({ name, kind, range, selectionRange, children }) => [
      { name, kind, depth, range, position: selectionRange.start },
      ...flatten(children ?? [], depth + 1),
    ]);
}

/** Serveur de l'éditeur s'il connaît les symboles d'un fichier, sinon null. */
export function symbolPlugin(view: EditorView): LSPPlugin | null {
  const plugin = LSPPlugin.get(view);
  return plugin?.client.serverCapabilities?.documentSymbolProvider ? plugin : null;
}

/** Symboles du fichier, dans l'ordre du texte, chacun suivi de ceux qu'il contient. */
export async function fileSymbols(plugin: LSPPlugin): Promise<FileSymbol[]> {
  plugin.client.sync();
  const symbols = await requestStable<(DocumentSymbol | SymbolInformation)[] | null>(
    plugin.client, 'textDocument/documentSymbol', { textDocument: { uri: plugin.uri } },
  );
  return flatten(symbols ?? []);
}

/** Symbole le plus précis autour de `position` ; -1 si elle n'est dans aucun. */
export function symbolAt(symbols: FileSymbol[], position: Position): number {
  // Le dernier qui la contient : un symbole suit toujours celui qui l'englobe.
  return symbols.reduce((found, { range }, index) =>
    (before(range.start, position) <= 0 && before(position, range.end) <= 0 ? index : found), -1);
}

const MAX_PROJECT_SYMBOLS = 100;

/** Symboles du projet dont le nom ressemble à `query`, sans ceux des bibliothèques. */
export async function projectSymbols(client: LSPClient, query: string, rust: boolean): Promise<ProjectSymbol[]> {
  client.sync();
  const symbols = await requestStable<SymbolInformation[] | null>(client, 'workspace/symbol', {
    // rust-analyzer ne cherche que les types, sauf si la recherche contient « # ».
    query: rust ? `${query}#` : query,
  });
  return (symbols ?? []).flatMap(({ name, kind, location, containerName }) => {
    const path = pathFromUri(location.uri);
    if (!path || !location.range || isLibraryPath(path)) return [];
    return [{ name, kind, path, position: location.range.start, container: containerName ?? '' }];
  }).slice(0, MAX_PROJECT_SYMBOLS);
}
