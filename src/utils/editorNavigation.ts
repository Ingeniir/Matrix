import { LSPPlugin } from '@codemirror/lsp-client';
import { EditorView, Prec, keymap, type Extension } from '@uiw/react-codemirror';

import { notify } from '../ui/Toaster';
import { offsetOf, type Position } from './editorDiagnostics';
import { keepClientForLibrary, pathFromUri } from './languageServer';

export type OpenLocation = (path: string, position: Position) => void;

type LspRange = { start: Position; end: Position };
type Location = { uri: string; range: LspRange };
type LocationLink = { targetUri: string; targetSelectionRange: LspRange };
type Definition = Location | LocationLink;

/** Place le curseur à `position`, au centre de l'éditeur, et lui donne le clavier. */
export function revealPosition(view: EditorView, position: Position) {
  const anchor = offsetOf(view.state.doc, position);
  view.dispatch({
    selection: { anchor },
    effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
    userEvent: 'select.definition',
  });
  view.focus();
}

async function goToDefinition(view: EditorView, plugin: LSPPlugin, pos: number, open: OpenLocation) {
  plugin.client.sync();
  let response: Definition | Definition[] | null;
  try {
    response = await plugin.client.request<unknown, Definition | Definition[] | null>(
      'textDocument/definition',
      { textDocument: { uri: plugin.uri }, position: plugin.toPosition(pos) },
    );
  } catch (err) {
    notify.error(`Recherche de la définition impossible : ${(err as Error)?.message ?? err}`);
    return;
  }
  // Onglet fermé pendant la recherche.
  if (!view.dom.isConnected) return;

  // ponytail: plusieurs définitions possibles → la première ; une liste de choix viendra au besoin.
  const target = Array.isArray(response) ? response[0] : response;
  if (!target) {
    notify.error('Aucune définition trouvée.');
    return;
  }
  const [uri, range] = 'targetUri' in target
    ? [target.targetUri, target.targetSelectionRange]
    : [target.uri, target.range];

  const path = pathFromUri(uri);
  if (!path) {
    notify.error("Cette définition n'est pas dans un fichier local.");
  } else if (path.toLowerCase() === pathFromUri(plugin.uri)?.toLowerCase()) {
    revealPosition(view, range.start);
  } else {
    keepClientForLibrary(path, plugin.client);
    open(path, range.start);
  }
}

function definitionPlugin(view: EditorView) {
  const plugin = LSPPlugin.get(view);
  return plugin?.client.serverCapabilities?.definitionProvider ? plugin : null;
}

/** F12 et Ctrl+clic : aller à la définition, dans ce fichier ou un autre. */
export function definitionNavigation(open: OpenLocation): Extension {
  return Prec.highest([
    keymap.of([{
      key: 'F12',
      preventDefault: true,
      run(view) {
        const plugin = definitionPlugin(view);
        if (!plugin) return false;
        void goToDefinition(view, plugin, view.state.selection.main.head, open);
        return true;
      },
    }]),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (event.button !== 0 || !event.ctrlKey || event.altKey || event.shiftKey) return false;
        const plugin = definitionPlugin(view);
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        // Hors d'un mot : comportement habituel de l'éditeur.
        if (!plugin || pos === null || !view.state.wordAt(pos)) return false;
        event.preventDefault();
        void goToDefinition(view, plugin, pos, open);
        return true;
      },
    }),
  ]);
}
