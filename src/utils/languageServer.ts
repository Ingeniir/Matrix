import { Channel, invoke } from '@tauri-apps/api/core';
import { LanguageDescription, getIndentUnit, indentUnit } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import {
  LSPClient, LSPPlugin, formatKeymap, hoverTooltips, serverDiagnostics, signatureHelp, type Transport,
} from '@codemirror/lsp-client';
import { keymap, type EditorView, type Extension } from '@uiw/react-codemirror';

import { completionCapabilities, completionExtensions } from './editorCompletion';
import { diagnosticCapabilities, diagnosticExtensions, publishDiagnostics } from './editorDiagnostics';
import { answerApplyEdit, codeActionCapabilities, codeActionExtensions } from './editorCodeActions';

import { renameCapabilities, renameExtensions } from './editorRename';
import { inlayHintCapabilities, refreshInlayHints, typescriptHintPreferences } from './editorInlayHints';
import { symbolCapabilities } from './editorSymbols';
import { forgetProblems } from './projectProblems';

import {
  CUSTOM_LANGUAGE_SERVERS,
  customServerKey,
  isLanguageServerEnabled,
  parseCustomServers,
} from './settings';

// Extension → identifiant de langage LSP.
const LANGUAGE_IDS: Record<string, string> = {
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescriptreact',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascriptreact',
  vue: 'vue',
  py: 'python', pyi: 'python',
  rs: 'rust',
  go: 'go',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp',
  css: 'css', scss: 'scss', less: 'less',
  html: 'html', htm: 'html',
  json: 'json', jsonc: 'jsonc',
  zig: 'zig', zon: 'zig',
  lua: 'lua',
  rb: 'ruby', rake: 'ruby', gemspec: 'ruby',
  php: 'php',
  yaml: 'yaml', yml: 'yaml',
  sh: 'shellscript', bash: 'shellscript',
  svelte: 'svelte',
  swift: 'swift',
};

// Identifiant de langage → clés des serveurs côté Rust (`SERVERS` dans lsp.rs),
// essayées dans l'ordre : Ruff ne sert Python que si aucun serveur complet ne démarre.
const SERVERS: Record<string, string[]> = {
  typescript: ['typescript'], typescriptreact: ['typescript'],
  javascript: ['typescript'], javascriptreact: ['typescript'],
  vue: ['vue'], svelte: ['svelte'], python: ['python', 'ruff'], rust: ['rust'], go: ['go'],
  c: ['c'], cpp: ['c'], zig: ['zig'], lua: ['lua'], ruby: ['ruby'], php: ['php'],
  yaml: ['yaml'], shellscript: ['shell'], swift: ['swift'],
  css: ['css'], scss: ['css'], less: ['css'], html: ['html'], json: ['json'], jsonc: ['json'],
};

export function languageIdOf(path: string): string | undefined {
  const extension = /\.([^.\\/]+)$/.exec(path)?.[1].toLowerCase();
  return extension === undefined ? undefined : LANGUAGE_IDS[extension];
}

/** URI au format de VS Code (`file:///c%3A/dossier/f.ts`), celui qu'attendent les serveurs. */
export function fileUri(path: string): string {
  const [drive, ...rest] = path.split(/[\\/]/).filter(Boolean);
  return 'file:///' + [drive.toLowerCase(), ...rest].map(encodeURIComponent).join('/');
}

/** Chemin Windows d'une URI `file:` locale ; null pour le reste (réseau, fichier virtuel…). */
export function pathFromUri(uri: string): string | null {
  const match = /^file:\/\/\/([a-z])(?::|%3a)\/(.*)$/i.exec(uri);
  if (!match) return null;
  try {
    return `${match[1].toUpperCase()}:\\${decodeURIComponent(match[2]).replace(/\//g, '\\')}`;
  } catch {
    return null;
  }
}

// `file:///c%3A/…` et `file:///C:/…` désignent le même fichier (rust-analyzer répond sous la seconde forme).
export function uriKey(uri: string) {
  try {
    return decodeURIComponent(uri).toLowerCase();
  } catch {
    return uri.toLowerCase();
  }
}

/** Fichier ouvert dans un éditeur relié à `client`, quelle que soit l'écriture de son URI. */
export function openedFile(client: LSPClient, uri: string) {
  return client.workspace.files.find(file => uriKey(file.uri) === uriKey(uri));
}

const CONTENT_MODIFIED = -32801;
const MAX_ATTEMPTS = 20;

/**
 * Demande de lecture, refaite si le serveur l'abandonne parce que son analyse vient de changer :
 * rust-analyzer répond ainsi tant qu'il charge le projet.
 */
export async function requestStable<T>(client: LSPClient, method: string, params: unknown): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await client.request<unknown, T>(method, params);
    } catch (err) {
      if ((err as { code?: number } | null)?.code !== CONTENT_MODIFIED || attempt === MAX_ATTEMPTS) throw err;
      await new Promise(resolve => window.setTimeout(resolve, 300));
    }
  }
}

// Serveurs connectés : leur clé (celle de `SERVERS`) et le dossier annoncé à leur démarrage.
const running = new Map<LSPClient, { server: string; root: string }>();
export const clientRoot = (client: LSPClient) => running.get(client)?.root ?? null;
export const runningServers = () => [...running].map(([client, info]) => ({ client, ...info }));

// lsp-client n'annonce que `rootUri`, que Pyright ignore : sans dossier, il ne voit que les fichiers ouverts.
function withWorkspaceFolder(message: string, root: string) {
  if (!message.includes('"method":"initialize"')) return message;
  const request = JSON.parse(message);
  request.params.workspaceFolders = [{ uri: fileUri(root), name: root.split(/[\\/]/).filter(Boolean).pop() ?? root }];
  return JSON.stringify(request);
}

// Le Markdown des survols devient du HTML : on ne garde que des balises de mise en
// forme, sans aucun attribut sauf `class` (coloration). Liens et images retirés.
const ALLOWED = new Set([
  'P', 'BR', 'HR', 'PRE', 'CODE', 'SPAN', 'DIV', 'EM', 'STRONG', 'B', 'I', 'DEL', 'BLOCKQUOTE',
  'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD',
]);
const DROPPED = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'SVG', 'MATH']);

export function sanitizeHTML(html: string): string {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  for (const element of [...body.querySelectorAll('*')].reverse()) {
    if (DROPPED.has(element.tagName)) {
      element.remove();
    } else if (!ALLOWED.has(element.tagName)) {
      element.replaceWith(...element.childNodes); // garde le texte
    } else {
      for (const { name } of [...element.attributes]) {
        if (name !== 'class') element.removeAttribute(name);
      }
    }
  }
  return body.innerHTML;
}

// Un serveur par (langage, projet), partagé par tous les onglets de ce projet.
// ponytail: un serveur reste lancé jusqu'à la fermeture de la fenêtre ; l'arrêter
// quand son dernier onglet se ferme demanderait de compter les fichiers ouverts.
const clients = new Map<string, Promise<LSPClient>>();

// Un fichier de bibliothèque garde le serveur du projet d'où l'on vient : sinon chaque
// paquet (son propre package.json ou Cargo.toml) lancerait un serveur de plus.
const LIBRARY = /[\\/](node_modules|site-packages|\.cargo|\.rustup|go[\\/]pkg[\\/]mod|go[\\/]src)[\\/]/i;
export const isLibraryPath = (path: string) => LIBRARY.test(path);
const libraryClients = new Map<string, LSPClient>();

export function keepClientForLibrary(path: string, client: LSPClient) {
  if (LIBRARY.test(path)) libraryClients.set(path.toLowerCase(), client);
}

// Coloration des blocs de code de la documentation ; un langage pas encore chargé
// s'affiche en texte brut, puis en couleur au survol suivant.
function highlightLanguage(name: string) {
  const description = LanguageDescription.matchLanguageName(languages, name);
  if (description && !description.support) void description.load().catch(() => { });
  return description?.support?.language ?? null;
}

async function connect(
  key: string,
  server: string,
  root: string,
  start: (output: Channel<string>) => Promise<number>,
): Promise<LSPClient> {
  const handlers = new Set<(message: string) => void>();
  const output = new Channel<string>();
  let client: LSPClient | undefined;

  output.onmessage = message => {
    if (message === '') {
      // Serveur arrêté : le prochain fichier ouvert le relancera.
      clients.delete(key);
      client?.disconnect();
      if (client) {
        running.delete(client);
        forgetProblems(client);
      }
      return;
    }
    if (answerServer(message)) return;
    for (const handler of handlers) handler(message);
  };

  const id = await start(output);

  // Écritures chaînées : l'ordre des messages JSON-RPC doit être préservé.
  let pending = Promise.resolve();
  const transport: Transport = {
    send(message) {
      pending = pending
        .then(() => invoke<void>('write_language_server', { id, message: withWorkspaceFolder(message, root) }))
        .catch(() => { });
    },
    subscribe: handler => handlers.add(handler),
    unsubscribe: handler => handlers.delete(handler),
  };

  // lsp-client refuse toute requête venant du serveur. Deux sont nécessaires : `applyEdit` porte le
  // résultat des corrections lancées par une commande (TypeScript, Go…), `inlayHint/refresh` annonce
  // des types disponibles (rust-analyzer, une fois le projet indexé).
  function answerServer(message: string): boolean {
    // `\/` : certains serveurs échappent les barres obliques en JSON.
    if (!client || !/workspace\\?\/(applyEdit|inlayHint)/.test(message)) return false;
    const request = JSON.parse(message);
    if (request.method === 'workspace/inlayHint/refresh') {
      transport.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: null }));
      refreshInlayHints(client);
      return true;
    }
    if (request.method !== 'workspace/applyEdit') return false;
    void answerApplyEdit(client, request.params).then(result =>
      transport.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result })));
    return true;
  }

  client = new LSPClient({
    rootUri: fileUri(root),
    initializationOptions: server === 'typescript' ? { preferences: typescriptHintPreferences } : undefined,
    extensions: [
      completionExtensions,
      diagnosticExtensions,
      codeActionExtensions,
      renameExtensions,
      { clientCapabilities: completionCapabilities },
      { clientCapabilities: diagnosticCapabilities },
      { clientCapabilities: codeActionCapabilities },
      { clientCapabilities: renameCapabilities },
      { clientCapabilities: symbolCapabilities },
      { clientCapabilities: inlayHintCapabilities },
      hoverTooltips(),
      keymap.of([...formatKeymap]),
      signatureHelp(),
      serverDiagnostics(),
    ],
    notificationHandlers: { 'textDocument/publishDiagnostics': publishDiagnostics },
    highlightLanguage,
    sanitizeHTML,
    // rust-analyzer ou pyright indexent au démarrage : 3 s par défaut ne suffit pas.
    timeout: 10_000,
  });
  client.connect(transport);

  try {
    await client.initializing;
  } catch (err) {
    void invoke('stop_language_server', { id });
    throw err;
  }
  running.set(client, { server, root });
  return client;
}

/**
 * Extension CodeMirror qui relie l'éditeur de `path` au serveur de langage installé
 * (complétion, survol, diagnostics, signature, aller à la définition…).
 * null : aucun serveur prévu pour ce type de fichier.
 */
export async function languageServerFor(path: string): Promise<Extension | null> {
  const libraryClient = libraryClients.get(path.toLowerCase());
  // Capacités absentes : ce serveur s'est arrêté, on suit le chemin normal.
  if (libraryClient?.serverCapabilities) return libraryClient.plugin(fileUri(path), languageIdOf(path));

  // Un serveur ajouté par l'utilisateur passe avant celui prévu pour l'extension.
  const extension = /\.([^.\\/]+)$/.exec(path)?.[1].toLowerCase() ?? '';
  const custom = parseCustomServers(localStorage.getItem(CUSTOM_LANGUAGE_SERVERS) ?? '')
    .find(server => server.extensions.includes(extension) && isLanguageServerEnabled(customServerKey(server)));

  if (custom) {
    const root = await invoke<string>('language_server_root', {
      language: custom.languageId, path, markers: custom.rootMarkers,
    });
    const { command, args } = custom;
    const client = await clientFor(customServerKey(custom), root,
      output => invoke<number>('start_custom_language_server', { command, args, root, output }));
    return client.plugin(fileUri(path), custom.languageId);
  }

  const languageId = languageIdOf(path);
  const servers = (languageId && SERVERS[languageId]?.filter(isLanguageServerEnabled)) || [];
  if (!languageId || servers.length === 0) return null;

  // Premier serveur qui démarre ; l'erreur du premier essayé si aucun ne démarre.
  let failure: unknown;
  for (const server of servers) {
    try {
      const root = await invoke<string>('language_server_root', { language: server, path });
      const client = await clientFor(server, root,
        output => invoke<number>('start_language_server', { language: server, root, output }));
      return client.plugin(fileUri(path), languageId);
    } catch (err) {
      failure ??= err;
    }
  }
  throw failure;
}

// Client partagé par (serveur, projet) ; un échec est oublié pour réessayer à la prochaine ouverture.
function clientFor(server: string, root: string, start: (output: Channel<string>) => Promise<number>) {
  const key = `${server}|${root.toLowerCase()}`;
  let client = clients.get(key);
  if (!client) {
    client = connect(key, server, root, start);
    clients.set(key, client);
    client.catch(() => clients.delete(key));
  }
  return client;

}

type Position = { line: number; character: number };
type TextEdit = { range: { start: Position; end: Position }; newText: string };

// Au-delà, on enregistre sans attendre un serveur bloqué : la sauvegarde prime.
const FORMAT_TIMEOUT_MS = 3000;

/**
 * Formate le document par son serveur de langage, s'il en a un qui sait formater.
 * Rien n'est appliqué si le texte a changé pendant la requête, ni en cas d'erreur.
 */
export async function formatWithLanguageServer(view: EditorView): Promise<void> {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.serverCapabilities?.documentFormattingProvider) return;

  plugin.client.sync();
  const doc = view.state.doc;
  const request = plugin.client.request<unknown, TextEdit[] | null>('textDocument/formatting', {
    textDocument: { uri: plugin.uri },
    options: {
      tabSize: getIndentUnit(view.state),
      insertSpaces: !view.state.facet(indentUnit).includes('\t'),
    },
  });
  const timeout = new Promise<null>(resolve => window.setTimeout(() => resolve(null), FORMAT_TIMEOUT_MS));
  const edits = await Promise.race([request, timeout]).catch(() => null);

  if (!edits?.length || view.state.doc !== doc) return;
  view.dispatch({
    changes: edits.map(edit => ({
      from: plugin.fromPosition(edit.range.start, doc),
      to: plugin.fromPosition(edit.range.end, doc),
      insert: edit.newText,
    })),
    userEvent: 'format',
  });
}
