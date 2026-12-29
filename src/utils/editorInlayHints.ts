import { LSPPlugin, type LSPClient } from '@codemirror/lsp-client';
import {
  Decoration, EditorView, StateEffect, ViewPlugin, WidgetType,
  type DecorationSet, type Extension, type Range, type ViewUpdate,
} from '@uiw/react-codemirror';

import { offsetOf, type Position } from './editorDiagnostics';
import { requestStable } from './languageServer';

type InlayHint = {
  position: Position;
  label: string | { value: string }[];
  /** 1 : type, 2 : nom de paramètre. */
  kind?: number;
  paddingLeft?: boolean;
  paddingRight?: boolean;
};

export const inlayHintCapabilities = {
  textDocument: { inlayHint: {} },
  workspace: { inlayHint: { refreshSupport: true } },
};

/** typescript-language-server n'en envoie aucun par défaut. Noms de paramètres : devant les littéraux seulement. */
export const typescriptHintPreferences = {
  includeInlayParameterNameHints: 'literals',
  includeInlayVariableTypeHints: true,
  includeInlayFunctionParameterTypeHints: true,
  includeInlayFunctionLikeReturnTypeHints: true,
};

const DELAY = 250;
/** Lignes demandées au-delà de l'écran : un petit défilement ne redemande rien. */
const MARGIN = 50;

const refreshHints = StateEffect.define<null>();

/** Le serveur a fini d'indexer ou un autre fichier a changé : relire les types de tous ses éditeurs. */
export function refreshInlayHints(client: LSPClient) {
  for (const file of client.workspace.files) file.getView()?.dispatch({ effects: refreshHints.of(null) });
}

class HintWidget extends WidgetType {
  readonly text: string;
  readonly before: boolean;
  readonly after: boolean;

  constructor(text: string, before: boolean, after: boolean) {
    super();
    this.text = text;
    this.before = before;
    this.after = after;
  }

  eq(other: HintWidget) {
    return other.text === this.text && other.before === this.before && other.after === this.after;
  }

  toDOM() {
    const element = document.createElement('span');
    element.className = 'cm-inlay-hint';
    element.textContent = this.text;
    if (this.before) element.style.marginLeft = '0.5ch';
    if (this.after) element.style.marginRight = '0.5ch';
    return element;
  }

  // Un clic place le curseur à côté, comme sur le texte.
  ignoreEvent() {
    return false;
  }
}

const hints = ViewPlugin.define(view => {
  let latest = 0;
  let timer: number | undefined;
  /** Lignes couvertes par les types affichés ; null : à redemander. */
  let loaded: { from: number; to: number } | null = null;

  function visibleLines() {
    const { doc } = view.state;
    return { from: doc.lineAt(view.viewport.from).number, to: doc.lineAt(view.viewport.to).number };
  }

  function schedule() {
    // Rend obsolète toute réponse encore attendue.
    const request = ++latest;
    window.clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const plugin = LSPPlugin.get(view);
      if (!plugin?.client.serverCapabilities?.inlayHintProvider) return;
      const { doc } = view.state;
      const visible = visibleLines();
      const lines = { from: Math.max(1, visible.from - MARGIN), to: Math.min(doc.lines, visible.to + MARGIN) };
      const last = doc.line(lines.to);
      plugin.client.sync();
      // Aide de confort : un serveur occupé ou en erreur laisse le code sans types, sans message.
      const found = await requestStable<InlayHint[] | null>(plugin.client, 'textDocument/inlayHint', {
        textDocument: { uri: plugin.uri },
        range: { start: { line: lines.from - 1, character: 0 }, end: { line: lines.to - 1, character: last.length } },
      }).catch(() => null);
      // Toute frappe relance la demande : le texte est donc celui de la question.
      if (request !== latest || !found) return;
      loaded = lines;
      value.decorations = Decoration.set(found.map(({ position, label, kind, paddingLeft, paddingRight }): Range<Decoration> => {
        const text = typeof label === 'string' ? label : label.map(part => part.value).join('');
        const widget = new HintWidget(text, !!paddingLeft, !!paddingRight);
        // Un type suit le nom qu'il décrit, un nom de paramètre précède sa valeur.
        return Decoration.widget({ widget, side: kind === 1 ? 1 : -1 }).range(offsetOf(doc, position));
      }), true);
      view.dispatch({}); // redessine
    }, DELAY);
  }

  const value = {
    decorations: Decoration.none as DecorationSet,
    update(update: ViewUpdate) {
      // Entre deux réponses, les types suivent le texte.
      if (update.docChanged) value.decorations = value.decorations.map(update.changes);
      const asked = update.transactions.some(tr => tr.effects.some(effect => effect.is(refreshHints)));
      if (update.docChanged || asked) loaded = null;
      if (!update.docChanged && !asked && !update.viewportChanged) return;
      const { from, to } = visibleLines();
      if (!loaded || from < loaded.from || to > loaded.to) schedule();
    },
    destroy() {
      latest++;
      window.clearTimeout(timer);
    },
  };
  schedule();
  return value;
}, { decorations: value => value.decorations });

const hintTheme = EditorView.theme({
  '.cm-inlay-hint': {
    padding: '0 3px',
    borderRadius: '3px',
    backgroundColor: 'rgb(148 163 184 / 0.12)',
    color: '#94a3b8',
    fontSize: '0.85em',
  },
});

/** Types déduits et noms de paramètres, donnés par le serveur de langage et affichés dans le code. */
export const inlayHints: Extension = [hints, hintTheme];
