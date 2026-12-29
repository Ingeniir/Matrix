import {
  autocompletion, insertCompletionText, pickedCompletion, snippet,
  type Completion, type CompletionSource,
} from '@codemirror/autocomplete';
import { LSPPlugin } from '@codemirror/lsp-client';
import { EditorState, type EditorView, type Extension } from '@uiw/react-codemirror';

type Position = { line: number; character: number };
type LspRange = { start: Position; end: Position };
type EditRange = LspRange | { insert: LspRange; replace: LspRange };
type Item = {
  label: string;
  kind?: number;
  detail?: string;
  labelDetails?: { detail?: string; description?: string };
  documentation?: string | { kind: 'plaintext' | 'markdown'; value: string };
  sortText?: string;
  filterText?: string;
  insertText?: string;
  insertTextFormat?: number;
  textEdit?: { newText: string; range?: LspRange; insert?: LspRange };
  textEditText?: string;
  additionalTextEdits?: { range: LspRange; newText: string }[];
  commitCharacters?: string[];
  tags?: number[];
  deprecated?: boolean;
  preselect?: boolean;
};
type ItemList = {
  items: Item[];
  isIncomplete?: boolean;
  itemDefaults?: { commitCharacters?: string[]; editRange?: EditRange; insertTextFormat?: number };
};
type LspCompletion = Completion & { deprecated?: boolean };

// CompletionItemKind du protocole (à partir de 1) → badge de l'éditeur.
const KINDS = [
  '', 'text', 'method', 'function', 'class', 'property', 'variable', 'class', 'interface',
  'namespace', 'property', 'constant', 'constant', 'enum', 'keyword', 'snippet', 'color', 'file',
  'text', 'folder', 'constant', 'constant', 'class', 'event', 'keyword', 'type',
];

export const completionCapabilities = {
  textDocument: {
    completion: {
      completionItem: {
        resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
        labelDetailsSupport: true,
        deprecatedSupport: true,
        tagSupport: { valueSet: [1] },
      },
    },
  },
};

function rangeOf(item: Item, defaults: ItemList['itemDefaults']): LspRange | undefined {
  if (item.textEdit) return item.textEdit.range ?? item.textEdit.insert;
  const range = defaults?.editRange;
  return range && ('insert' in range ? range.insert : range);
}

// Snippet LSP → modèle CodeMirror. `$0` (position finale) passe en dernier ; d'une liste de
// choix, on garde le premier.
// ponytail: champs imbriqués `${1:a(${2:b})}` non gérés, CodeMirror ne les connaît pas.
function toTemplate(text: string) {
  return text
    .replace(/\$\{(\d+)\|([^,|}]*)[^}]*\|\}/g, '${$1:$2}')
    .replace(/(?<!\\)\$(\d+)/g, '${$1}')
    .replace(/\$\{0(?=[:}])/g, '${999')
    .replace(/\\([$\\])/g, '$1');
}

function toOption(
  plugin: LSPPlugin, item: Item, defaults: ItemList['itemDefaults'], from: number, pos: number,
): LspCompletion {
  const { client, uri } = plugin;
  const range = rangeOf(item, defaults);
  // Texte à remplacer avant `from` et après le curseur (ex. le « . » changé en « ?. »).
  const lineStart = plugin.view.state.doc.lineAt(pos).from;
  const before = range ? Math.max(0, from - lineStart - range.start.character) : 0;
  const after = range ? Math.max(0, lineStart + range.end.character - pos) : 0;

  // Détails demandés une seule fois, quand la suggestion est sélectionnée ou acceptée.
  let request: Promise<Item> | undefined;
  const resolved = () => request ??= client.serverCapabilities?.completionProvider?.resolveProvider
    ? client.request<Item, Item | null>('completionItem/resolve', item).then(full => full ?? item, () => item)
    : Promise.resolve(item);

  const label = item.filterText ?? item.label;
  const display = item.label.trim();
  const { labelDetails } = item;

  return {
    label,
    displayLabel: display === label ? undefined : display,
    detail: (labelDetails
      ? [labelDetails.detail, labelDetails.description].filter(Boolean).join(' ')
      : item.detail) || undefined,
    type: KINDS[item.kind ?? 0] || undefined,
    sortText: item.sortText,
    boost: item.preselect ? 10 : 0,
    commitCharacters: item.commitCharacters,
    deprecated: item.deprecated || item.tags?.includes(1),

    async info() {
      const { detail, documentation } = await resolved();
      if (!detail && !documentation) return null;
      const dom = document.createElement('div');
      dom.className = 'cm-completion-doc';
      if (detail) {
        const signature = dom.appendChild(document.createElement('div'));
        signature.className = 'cm-completion-signature';
        signature.textContent = detail;
      }
      if (documentation) {
        const content = dom.appendChild(document.createElement('div'));
        content.className = 'cm-lsp-documentation';
        content.innerHTML = plugin.docToHTML(documentation); // assaini par sanitizeHTML
      }
      return dom;
    },

    apply(view: EditorView, completion: Completion, start: number, end: number) {
      client.sync();
      // Le mapping suit les frappes faites pendant que le serveur renvoie les imports.
      void client.withMapping(async mapping => {
        const text = item.textEdit?.newText ?? item.textEditText ?? item.insertText ?? item.label;
        const insertFrom = Math.max(0, start - before);
        const insertTo = Math.min(view.state.doc.length, end + after);
        if ((item.insertTextFormat ?? defaults?.insertTextFormat) === 2) {
          snippet(toTemplate(text))(view, completion, insertFrom, insertTo);
        } else {
          view.dispatch({
            ...insertCompletionText(view.state, text, insertFrom, insertTo),
            annotations: pickedCompletion.of(completion),
          });
        }

        const edits = (await resolved()).additionalTextEdits;
        if (!edits?.length || !view.dom.isConnected) return;
        view.dispatch({
          changes: edits.map(edit => ({
            from: mapping.mapPosition(uri, edit.range.start),
            to: mapping.mapPosition(uri, edit.range.end),
            insert: edit.newText,
          })),
          userEvent: 'input.complete',
        });
      }).catch(err => console.warn('[lsp] complétion', err));
    },
  };
}

const completionSource: CompletionSource = async context => {
  const plugin = context.view && LSPPlugin.get(context.view);
  const provider = plugin?.client.serverCapabilities?.completionProvider;
  if (!plugin || !provider) return null;

  const { state, pos } = context;
  const typed = state.sliceDoc(Math.max(0, pos - 1), pos);
  const triggered = !context.explicit && !!provider.triggerCharacters?.includes(typed);
  if (!context.explicit && !triggered && !/[\p{L}_$]/u.test(typed)) return null;

  plugin.client.sync();
  const params = {
    textDocument: { uri: plugin.uri },
    position: plugin.toPosition(pos),
    context: triggered ? { triggerKind: 2, triggerCharacter: typed } : { triggerKind: 1 },
  };
  context.addEventListener('abort', () => plugin.client.cancelRequest(params));
  const response = await plugin.client
    .request<typeof params, Item[] | ItemList | null>('textDocument/completion', params)
    .catch(() => null);
  if (!response || context.aborted) return null;

  const list: ItemList = Array.isArray(response) ? { items: response } : response;
  if (list.items.length === 0) return null;

  // Début du mot : la plage du serveur la plus proche du curseur, sinon le mot tapé.
  const lineStart = state.doc.lineAt(pos).from;
  const serverStart = list.items.reduce((start, item) => {
    const range = rangeOf(item, list.itemDefaults);
    return range ? Math.max(start, lineStart + range.start.character) : start;
  }, -1);
  const from = serverStart >= 0
    ? Math.min(serverStart, pos)
    : context.matchBefore(/[\p{L}\p{N}_$]+/u)?.from ?? pos;

  const dashed = list.items.some(item => item.label.includes('-'));
  return {
    from,
    options: list.items.map(item => toOption(plugin, item, list.itemDefaults, from, pos)),
    commitCharacters: list.itemDefaults?.commitCharacters,
    // Liste partielle : redemandée au serveur à chaque frappe.
    validFor: list.isIncomplete ? undefined : dashed ? /^[\p{L}\p{N}_$-]*$/u : /^[\p{L}\p{N}_$]*$/u,
  };
};

export const completionExtensions: Extension[] = [
  autocompletion({
    optionClass: completion => (completion as LspCompletion).deprecated ? 'cm-completion-deprecated' : '',
  }),
  EditorState.languageData.of(() => [{ autocomplete: completionSource }]),
];
