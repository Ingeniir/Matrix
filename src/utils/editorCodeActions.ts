import { forEachDiagnostic, type Action } from '@codemirror/lint';
import { LSPPlugin, type LSPClient } from '@codemirror/lsp-client';
import {
  EditorView, StateEffect, StateField, closeHoverTooltips, showTooltip,
  type EditorState, type Extension, type Text, type Tooltip,
} from '@uiw/react-codemirror';

import { notify } from '../ui/Toaster';
// Types seulement : editorDiagnostics importe ce fichier.
import type { LspDiagnostic, Position, ServerDiagnostic } from './editorDiagnostics';

type TextEdit = { range: { start: Position; end: Position }; newText: string };
type WorkspaceEdit = {
  changes?: Record<string, TextEdit[]>;
  // Sans `textDocument` : création, renommage ou suppression de fichier.
  documentChanges?: { textDocument?: { uri: string }; edits?: TextEdit[] }[];
};
type Command = { title: string; command: string; arguments?: unknown[] };
type CodeAction = {
  title: string;
  kind?: string;
  isPreferred?: boolean;
  disabled?: { reason: string };
  edit?: WorkspaceEdit;
  command?: Command;
  data?: unknown;
};

export const codeActionCapabilities = {
  textDocument: {
    codeAction: {
      codeActionLiteralSupport: {
        codeActionKind: {
          valueSet: [
            '', 'quickfix', 'refactor', 'refactor.extract', 'refactor.inline', 'refactor.rewrite',
            'source', 'source.organizeImports',
          ],
        },
      },
      isPreferredSupport: true,
      disabledSupport: true,
      dataSupport: true,
      resolveSupport: { properties: ['edit'] },
    },
    // Certains serveurs (Ruff…) joignent la correction au diagnostic.
    publishDiagnostics: { dataSupport: true },
  },
  workspace: { applyEdit: true, workspaceEdit: { documentChanges: true } },
};

const messageOf = (err: unknown) => (err as Error | null)?.message ?? String(err);

// `file:///c%3A/…` et `file:///C:/…` désignent le même fichier.
function uriKey(uri: string) {
  try {
    return decodeURIComponent(uri).toLowerCase();
  } catch {
    return uri.toLowerCase();
  }
}

/** Applique les modifications d'un serveur : toutes, ou aucune (erreur levée). */
// ponytail: fichiers ouverts seulement ; écrire les autres viendra avec le renommage de projet.
function applyWorkspaceEdit(client: LSPClient, edit: WorkspaceEdit) {
  const changes = edit.documentChanges?.map(({ textDocument, edits }) => {
    if (!textDocument || !edits) throw new Error('elle crée, renomme ou supprime un fichier.');
    return [textDocument.uri, edits] as const;
  }) ?? Object.entries(edit.changes ?? {});

  const byFile = new Map<string, TextEdit[]>();
  for (const [uri, edits] of changes) {
    if (edits.length > 0) byFile.set(uriKey(uri), [...(byFile.get(uriKey(uri)) ?? []), ...edits]);
  }

  // Tout est vérifié et converti avant la première modification.
  const updates = [...byFile].map(([key, edits]) => {
    const view = client.workspace.files.find(file => uriKey(file.uri) === key)?.getView();
    const plugin = view && LSPPlugin.get(view);
    if (!view || !plugin) {
      throw new Error(`elle modifie aussi « ${key.split('/').pop()} ». Ouvre ce fichier, puis réessaie.`);
    }
    const at = (position: Position) =>
      plugin.unsyncedChanges.mapPos(plugin.fromPosition(position, plugin.syncedDoc));
    return {
      view,
      changes: edits.map(({ range, newText }) => ({
        from: at(range.start), to: at(range.end), insert: newText,
      })),
    };
  });
  for (const { view, changes } of updates) view.dispatch({ changes, userEvent: 'input.codeaction' });
}

/** Réponse à `workspace/applyEdit` : le serveur envoie ainsi le résultat d'une commande. */
export function answerApplyEdit(client: LSPClient, params: { edit: WorkspaceEdit }) {
  try {
    applyWorkspaceEdit(client, params.edit);
    return { applied: true };
  } catch (err) {
    notify.error(`Correction impossible : ${messageOf(err)}`);
    return { applied: false, failureReason: messageOf(err) };
  }
}

// Problèmes sous le curseur ou la sélection ; à défaut, le plus proche sur la ligne.
function targetOf(state: EditorState) {
  const { from, to, empty } = state.selection.main;
  const line = state.doc.lineAt(from);
  const touching: { lsp: LspDiagnostic; from: number; to: number }[] = [];
  let nearest: (typeof touching)[number] | undefined;
  let distance = Infinity;

  forEachDiagnostic(state, (diagnostic, start, end) => {
    const { lsp } = diagnostic as Partial<ServerDiagnostic>;
    if (!lsp) return;
    const found = { lsp, from: start, to: end };
    if (start <= to && end >= from) {
      touching.push(found);
    } else if (empty && start <= line.to && end >= line.from) {
      const gap = start > from ? start - from : from - end;
      if (gap < distance) {
        distance = gap;
        nearest = found;
      }
    }
  });

  return touching.length === 0 && nearest
    ? { from: nearest.from, to: nearest.to, problems: [nearest] }
    : { from, to, problems: touching };
}

const rankOf = ({ isPreferred, kind }: CodeAction) =>
  isPreferred ? 0 : kind?.startsWith('quickfix') ? 1 : 2;

async function requestActions(view: EditorView, plugin: LSPPlugin) {
  plugin.client.sync();
  const { doc } = view.state;
  const { from, to, problems } = targetOf(view.state);
  const rangeOf = (start: number, end: number) =>
    ({ start: plugin.toPosition(start), end: plugin.toPosition(end) });

  let response: (CodeAction | Command)[] | null;
  try {
    response = await plugin.client.request<unknown, (CodeAction | Command)[] | null>(
      'textDocument/codeAction',
      {
        textDocument: { uri: plugin.uri },
        range: rangeOf(from, to),
        context: {
          // Position actuelle : le texte a pu bouger depuis l'envoi du diagnostic.
          diagnostics: problems.map(({ lsp, from, to }) => ({ ...lsp, range: rangeOf(from, to) })),
          triggerKind: 1,
        },
      },
    );
  } catch (err) {
    notify.error(`Recherche de corrections impossible : ${messageOf(err)}`);
    return;
  }
  // Onglet fermé ou masqué, ou texte modifié pendant la recherche.
  if (view.dom.offsetParent === null || view.state.doc !== doc) return;

  const actions = (response ?? [])
    .map((item): CodeAction =>
      typeof item.command === 'string' ? { title: item.title, command: item as Command } : item as CodeAction)
    // Déplacer vers un autre fichier : le serveur TypeScript le créerait vide avant notre refus.
    .filter(({ disabled, kind }) => !disabled && !kind?.startsWith('refactor.move'))
    .sort((a, b) => rankOf(a) - rankOf(b));

  if (actions.length === 0) {
    notify.info('Aucune correction proposée ici.');
    return;
  }
  view.dispatch({ effects: setMenu.of(actionMenu(from, plugin, actions, doc)) });
}

async function runAction(view: EditorView, { client }: LSPPlugin, action: CodeAction, doc: Text) {
  try {
    const provider = client.serverCapabilities?.codeActionProvider;
    let { edit, command } = action;
    if (
      !edit && (action.data !== undefined || !command)
      && typeof provider === 'object' && provider.resolveProvider
    ) {
      const full = await client.request<CodeAction, CodeAction | null>('codeAction/resolve', action);
      edit = full?.edit;
      command = full?.command ?? command;
    }
    if (edit) {
      if (view.state.doc !== doc) throw new Error('le texte a changé entre-temps.');
      applyWorkspaceEdit(client, edit);
    }
    if (command) {
      client.sync();
      await client.request('workspace/executeCommand', {
        command: command.command, arguments: command.arguments,
      });
    }
  } catch (err) {
    notify.error(`Correction impossible : ${messageOf(err)}`);
  }
}

const setMenu = StateEffect.define<Tooltip | null>();

const menuField = StateField.define<Tooltip | null>({
  create: () => null,
  update(menu, tr) {
    for (const effect of tr.effects) if (effect.is(setMenu)) return effect.value;
    return tr.docChanged ? null : menu;
  },
  provide: field => showTooltip.from(field),
});

function closeMenu(view: EditorView) {
  view.focus();
  view.dispatch({ effects: setMenu.of(null) });
}

function kindLabel(kind = '') {
  if (kind.startsWith('quickfix')) return 'Correction';
  if (kind.startsWith('refactor')) return 'Refactorisation';
  return kind.startsWith('source') ? 'Fichier' : '';
}

// Le menu prend le focus : ses touches ne passent ni par l'éditeur ni par Vim.
function actionMenu(pos: number, plugin: LSPPlugin, actions: CodeAction[], doc: Text): Tooltip {
  const tooltip: Tooltip = {
    pos,
    create(view) {
      const dom = document.createElement('div');
      dom.className = 'cm-code-actions';
      dom.setAttribute('role', 'menu');
      dom.setAttribute('aria-label', 'Corrections proposées');

      const buttons = actions.map(action => {
        const button = dom.appendChild(document.createElement('button'));
        button.type = 'button';
        button.setAttribute('role', 'menuitem');
        button.appendChild(document.createElement('span')).textContent = action.title;
        const kind = button.appendChild(document.createElement('span'));
        kind.className = 'cm-code-action-kind';
        kind.textContent = kindLabel(action.kind);
        button.addEventListener('click', () => {
          closeMenu(view);
          void runAction(view, plugin, action, doc);
        });
        return button;
      });

      dom.addEventListener('keydown', event => {
        const index = buttons.findIndex(button => button === document.activeElement);
        const last = buttons.length - 1;
        const targets: Record<string, number> = {
          ArrowDown: index === last ? 0 : index + 1,
          ArrowUp: index <= 0 ? last : index - 1,
          Home: 0,
          End: last,
        };
        if (event.key in targets) buttons[targets[event.key]].focus();
        else if (event.key === 'Escape' || event.key === 'Tab') closeMenu(view);
        else if (event.key === 'Enter') {
          // Alt+Entrée resté enfoncé ne doit pas valider le premier choix.
          if (!event.repeat) buttons[index]?.click();
        } else return;
        event.preventDefault();
        event.stopPropagation();
      });

      dom.addEventListener('focusout', event => {
        if (dom.contains(event.relatedTarget as Node | null)) return;
        // Différé : le focus peut partir pendant une mise à jour de l'éditeur.
        window.setTimeout(() => {
          if (view.state.field(menuField, false) === tooltip) {
            view.dispatch({ effects: setMenu.of(null) });
          }
        });
      });

      return { dom, mount: () => buttons[0].focus({ preventScroll: true }) };
    },
  };
  return tooltip;
}

/** Commande : corrections et refactorisations possibles à l'endroit du curseur. */
export function showCodeActions(view: EditorView): boolean {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.serverCapabilities?.codeActionProvider) return false;
  void requestActions(view, plugin);
  return true;
}

/** Bouton affiché dans la bulle et le panneau des problèmes. */
export const fixAction: Action = {
  name: 'Corriger…',
  apply(view, from) {
    view.dispatch({ selection: { anchor: from }, effects: closeHoverTooltips });
    showCodeActions(view);
  },
};

const codeActionTheme = EditorView.theme({
  '.cm-tooltip.cm-code-actions': {
    padding: '4px',
    maxWidth: '40rem',
    maxHeight: '18rem',
    overflow: 'auto',
    fontSize: '13px',
  },
  '.cm-code-actions button': {
    display: 'flex',
    justifyContent: 'space-between',
    gap: '2em',
    width: '100%',
    padding: '4px 8px',
    borderRadius: '4px',
    textAlign: 'left',
    cursor: 'pointer',
  },
  '.cm-code-actions button:hover': { backgroundColor: 'rgb(51 65 85 / 0.5)' },
  '.cm-code-actions button:focus': { backgroundColor: 'rgb(3 105 161 / 0.45)', outline: 'none' },
  '.cm-code-action-kind': { flex: 'none', color: '#64748b' },
  '.cm-diagnosticAction': { backgroundColor: '#0369a1', padding: '1px 8px' },
});

export const codeActionExtensions: Extension[] = [menuField, codeActionTheme];
