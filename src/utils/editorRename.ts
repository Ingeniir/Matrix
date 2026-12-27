import { LSPPlugin } from '@codemirror/lsp-client';
import {
  EditorView, StateEffect, StateField, showTooltip,
  type Extension, type Text, type Tooltip,
} from '@uiw/react-codemirror';

import { notify } from '../ui/Toaster';
import { offsetOf, type Position } from './editorDiagnostics';
import { applyWorkspaceEdit, type WorkspaceEdit } from './workspaceEdit';

type LspRange = { start: Position; end: Position };
type PrepareResult = LspRange | { range: LspRange; placeholder?: string };
type Target = { from: number; name: string; doc: Text };

export const renameCapabilities = {
  textDocument: { rename: { prepareSupport: true } },
};

const messageOf = (err: unknown) => (err as Error | null)?.message ?? String(err);

const setPrompt = StateEffect.define<Tooltip | null>();

const promptField = StateField.define<Tooltip | null>({
  create: () => null,
  update(prompt, tr) {
    for (const effect of tr.effects) if (effect.is(setPrompt)) return effect.value;
    return tr.docChanged ? null : prompt;
  },
  provide: field => showTooltip.from(field),
});

// Comparaison souple : `my-comp` et `MyComp` désignent le même composant Vue.
const simplify = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

async function rename(view: EditorView, plugin: LSPPlugin, { from, name, doc }: Target, newName: string) {
  const { client } = plugin;
  try {
    client.sync();
    const edit = await client.request<unknown, WorkspaceEdit | null>('textDocument/rename', {
      textDocument: { uri: plugin.uri }, position: plugin.toPosition(from), newName,
    });
    if (!view.dom.isConnected || view.state.doc !== doc) throw new Error('le texte a changé entre-temps.');

    const old = simplify(name);
    const files = await applyWorkspaceEdit(client, edit ?? {}, {
      userEvent: 'input.rename',
      confirm: { title: `Renommer « ${name} » en « ${newName} » ?`, button: 'Renommer' },
      // Un fichier fermé dont le serveur a une version périmée serait abîmé sans ce contrôle.
      accepts(replaced) {
        const text = simplify(replaced);
        return text.includes(old) || old.includes(text);
      },
    });
    if (files?.length === 0) {
      notify.info('Rien à renommer ici.');
    } else if (files) {
      const count = files.reduce((total, file) => total + file.count, 0);
      notify.success(
        `« ${name} » renommé en « ${newName} » : ${count} occurrence${count > 1 ? 's' : ''}, `
        + `${files.length} fichier${files.length > 1 ? 's' : ''}`,
      );
    }
  } catch (err) {
    notify.error(`Renommage impossible : ${messageOf(err)}`);
  }
  if (view.dom.offsetParent !== null) view.focus();
}

function renamePrompt(plugin: LSPPlugin, target: Target): Tooltip {
  const tooltip: Tooltip = {
    pos: target.from,
    create(view) {
      const dom = document.createElement('div');
      dom.className = 'cm-rename';
      const input = dom.appendChild(document.createElement('input'));
      input.value = target.name;
      input.spellcheck = false;
      input.autocomplete = 'off';
      input.style.width = `${Math.min(Math.max(target.name.length + 6, 24), 60)}ch`;
      input.setAttribute('aria-label', `Nouveau nom de « ${target.name} »`);
      const hint = dom.appendChild(document.createElement('div'));
      hint.textContent = 'Entrée pour renommer, Échap pour annuler';

      const close = () => {
        view.focus();
        view.dispatch({ effects: setPrompt.of(null) });
      };
      input.addEventListener('keydown', event => {
        event.stopPropagation(); // ni l'éditeur ni Vim
        if (event.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          if (event.repeat) return;
          const newName = input.value.trim();
          close();
          if (newName && newName !== target.name) void rename(view, plugin, target, newName);
        }
      });
      input.addEventListener('blur', () => {
        // Différé : le focus peut partir pendant une mise à jour de l'éditeur.
        window.setTimeout(() => {
          if (view.state.field(promptField, false) === tooltip) {
            view.dispatch({ effects: setPrompt.of(null) });
          }
        });
      });

      return {
        dom,
        mount() {
          input.focus({ preventScroll: true });
          input.select();
        },
      };
    },
  };
  return tooltip;
}

async function openPrompt(view: EditorView, plugin: LSPPlugin) {
  const { client } = plugin;
  client.sync();
  const { doc } = view.state;
  const { head } = view.state.selection.main;
  const word = view.state.wordAt(head);
  let target: Target | null = word && { from: word.from, name: doc.sliceString(word.from, word.to), doc };

  // Le serveur connaît les limites exactes du symbole, et refuse mots-clés et bibliothèques.
  const provider = client.serverCapabilities?.renameProvider;
  if (typeof provider === 'object' && provider.prepareProvider) {
    try {
      const result = await client.request<unknown, PrepareResult | null>('textDocument/prepareRename', {
        textDocument: { uri: plugin.uri }, position: plugin.toPosition(head),
      });
      if (!result) {
        target = null;
      } else {
        const range = 'range' in result ? result.range : result;
        const from = offsetOf(doc, range.start);
        const placeholder = 'range' in result ? result.placeholder : undefined;
        target = { from, name: placeholder ?? doc.sliceString(from, offsetOf(doc, range.end)), doc };
      }
    } catch (err) {
      notify.error(`Renommage impossible : ${messageOf(err)}`);
      return;
    }
  }
  // Onglet fermé ou masqué, ou texte modifié pendant la recherche.
  if (view.dom.offsetParent === null || view.state.doc !== doc) return;
  if (!target?.name) {
    notify.info('Aucun symbole à renommer ici.');
    return;
  }
  view.dispatch({ effects: setPrompt.of(renamePrompt(plugin, target)) });
}

/** Commande : renommer le symbole sous le curseur dans tout le projet. */
export function renameSymbol(view: EditorView): boolean {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.serverCapabilities?.renameProvider) {
    notify.info('Aucun serveur de langage ne sait renommer dans ce fichier.');
    return false;
  }
  void openPrompt(view, plugin);
  return true;
}

const renameTheme = EditorView.theme({
  '.cm-tooltip.cm-rename': { padding: '6px' },
  '.cm-rename input': {
    boxSizing: 'border-box',
    maxWidth: '100%',
    padding: '3px 8px',
    border: '1px solid #0284c7',
    borderRadius: '4px',
    backgroundColor: '#0f172a',
    color: '#f1f5f9',
    fontSize: '13px',
    outline: 'none',
  },
  '.cm-rename div': {
    marginTop: '4px',
    fontFamily: 'system-ui, sans-serif',
    fontSize: '11px',
    color: '#94a3b8',
  },
});

export const renameExtensions: Extension[] = [promptField, renameTheme];
