import { useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { LSPPlugin, type LSPClient } from '@codemirror/lsp-client';

// Type seulement : editorDiagnostics dépend indirectement de ce fichier.
import type { Position } from './editorDiagnostics';
import { pathFromUri } from './languageServer';

export type TextEdit = { range: { start: Position; end: Position }; newText: string };
export type WorkspaceEdit = {
  changes?: Record<string, TextEdit[]>;
  // Sans `textDocument` : création, renommage ou suppression de fichier.
  documentChanges?: { textDocument?: { uri: string }; edits?: TextEdit[] }[];
};

/** Fichier touché, tel que présenté à l'utilisateur. */
export type EditedFile = { path: string; count: number; open: boolean };

/* Confirmation : une promesse, résolue par WorkspaceEditModal. */

type PendingEdit = {
  title: string;
  button: string;
  files: EditedFile[];
  answer: (accepted: boolean) => void;
};

let pending: PendingEdit | null = null;
const listeners = new Set<() => void>();

function setPending(next: PendingEdit | null) {
  pending = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function usePendingEdit() {
  return useSyncExternalStore(subscribe, () => pending);
}

function askConfirmation(title: string, button: string, files: EditedFile[]): Promise<boolean> {
  pending?.answer(false);
  return new Promise(resolve => {
    setPending({
      title,
      button,
      files,
      answer(accepted) {
        setPending(null);
        resolve(accepted);
      },
    });
  });
}

/* Application */

// `file:///c%3A/…` et `file:///C:/…` désignent le même fichier.
function uriKey(uri: string) {
  try {
    return decodeURIComponent(uri).toLowerCase();
  } catch {
    return uri.toLowerCase();
  }
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Applique des modifications LSP au texte brut du disque, sans toucher à ses fins de ligne. */
export function editText(
  text: string,
  edits: TextEdit[],
  accepts: (replaced: string) => boolean = () => true,
): string {
  // Le serveur ne compte pas la marque d'ordre des octets (BOM).
  const starts = [text.startsWith('\uFEFF') ? 1 : 0];
  const ends: number[] = [];
  for (const match of text.matchAll(/\r\n?|\n/g)) {
    ends.push(match.index);
    starts.push(match.index + match[0].length);
  }
  ends.push(text.length);
  const separator = /\r\n?|\n/.exec(text)?.[0] ?? '\n';

  const at = ({ line, character }: Position) =>
    line < starts.length ? Math.min(starts[line] + character, ends[line]) : text.length;

  const sorted = edits
    .map(({ range, newText }) => ({ from: at(range.start), to: at(range.end), newText }))
    .sort((a, b) => a.from - b.from || a.to - b.to);

  let result = '';
  let position = 0;
  for (const { from, to, newText } of sorted) {
    if (from < position || to < from) throw new Error('le serveur a envoyé des modifications qui se chevauchent.');
    if (!accepts(text.slice(from, to))) throw new Error('le serveur connaît une ancienne version de ce fichier.');
    result += text.slice(position, from) + newText.replace(/\r\n?|\n/g, separator);
    position = to;
  }
  return result + text.slice(position);
}

type ApplyOptions = {
  userEvent: string;
  /** Demande confirmation si plusieurs fichiers, ou un fichier fermé, sont touchés. */
  confirm?: { title: string; button: string };
  /** Contrôle du texte remplacé dans les fichiers fermés. */
  accepts?: (replaced: string) => boolean;
};

type ClosedFile = { uri: string; path: string; before: string; after: string };

const save = (path: string, expected: string, replacement: string) =>
  invoke<void>('save_project_file', { path, expected, replacement });

/**
 * Applique les modifications d'un serveur : toutes, ou aucune (erreur levée).
 * Fichiers ouverts : dans l'éditeur, annulables. Fichiers fermés : sur le disque.
 * Renvoie les fichiers touchés, null si l'utilisateur a refusé.
 */
export async function applyWorkspaceEdit(
  client: LSPClient,
  edit: WorkspaceEdit,
  { userEvent, confirm, accepts }: ApplyOptions,
): Promise<EditedFile[] | null> {
  const changes = edit.documentChanges?.map(({ textDocument, edits }) => {
    if (!textDocument || !edits) throw new Error('le serveur veut créer, renommer ou supprimer un fichier.');
    return { uri: textDocument.uri, edits };
  }) ?? Object.entries(edit.changes ?? {}).map(([uri, edits]) => ({ uri, edits }));

  const byFile = new Map<string, { uri: string; edits: TextEdit[] }>();
  for (const { uri, edits } of changes) {
    if (edits.length === 0) continue;
    const known = byFile.get(uriKey(uri));
    byFile.set(uriKey(uri), { uri, edits: [...(known?.edits ?? []), ...edits] });
  }

  // Tout est converti et vérifié avant la première modification. Les fichiers ouverts
  // d'abord, sans attente : leurs positions correspondent au texte de cet instant.
  const files: EditedFile[] = [];
  const toRead: { uri: string; path: string; edits: TextEdit[] }[] = [];
  const opened = [...byFile].flatMap(([key, { uri, edits }]) => {
    const path = pathFromUri(uri);
    if (!path) throw new Error("un des fichiers à modifier n'est pas local.");
    const view = client.workspace.files.find(file => uriKey(file.uri) === key)?.getView();
    const plugin = view && LSPPlugin.get(view);
    files.push({ path, count: edits.length, open: !!plugin });
    if (!view || !plugin) {
      toRead.push({ uri, path, edits });
      return [];
    }
    const at = (position: Position) =>
      plugin.unsyncedChanges.mapPos(plugin.fromPosition(position, plugin.syncedDoc));
    return [{
      view,
      path,
      doc: view.state.doc,
      changes: edits.map(({ range, newText }) => ({
        from: at(range.start), to: at(range.end), insert: newText,
      })),
    }];
  });

  const closed = await Promise.all(toRead.map(async ({ uri, path, edits }): Promise<ClosedFile> => {
    try {
      const before = await invoke<string>('read_project_file', { path });
      return { uri, path, before, after: editText(before, edits, accepts) };
    } catch (err) {
      throw new Error(`« ${fileName(path)} » : ${(err as Error | null)?.message ?? err}`);
    }
  }));

  if (confirm && (files.length > 1 || closed.length > 0)) {
    if (!await askConfirmation(confirm.title, confirm.button, files)) return null;
  }

  const checkOpened = () => {
    for (const { view, doc, path } of opened) {
      if (!view.dom.isConnected || view.state.doc !== doc) {
        throw new Error(`« ${fileName(path)} » a changé entre-temps.`);
      }
    }
  };
  checkOpened();

  // Le disque d'abord : c'est la seule étape qui peut échouer. En cas d'échec, les
  // fichiers déjà écrits retrouvent leur contenu.
  const written: ClosedFile[] = [];
  try {
    for (const file of closed) {
      try {
        await save(file.path, file.before, file.after);
      } catch (err) {
        throw new Error(`« ${fileName(file.path)} » : ${err}`);
      }
      written.push(file);
    }
    checkOpened();
  } catch (err) {
    const stuck: string[] = [];
    for (const { path, before, after } of written) {
      await save(path, after, before).catch(() => { stuck.push(fileName(path)); });
    }
    const reason = (err as Error).message;
    throw new Error(stuck.length > 0 ? `${reason} Restés modifiés : ${stuck.join(', ')}.` : reason);
  }

  for (const { view, changes } of opened) view.dispatch({ changes, userEvent });

  // Certains serveurs (gopls…) comptent sur l'éditeur pour apprendre ces changements.
  if (closed.length > 0) {
    client.notification('workspace/didChangeWatchedFiles', {
      changes: closed.map(({ uri }) => ({ uri, type: 2 })),
    });
  }
  return files;
}
