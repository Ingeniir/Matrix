import {
  EditorView, GutterMarker, RangeSet, StateEffect, StateField, ViewPlugin, gutter, showTooltip,
  type BlockInfo, type Extension, type Range, type Text, type Tooltip,
} from '@uiw/react-codemirror';

import { getGitLineChanges } from '../api/git';
import type { GitLineChange } from '../types/git';
import { notify } from '../ui/Toaster';

/** Pause dans la frappe avant de comparer à nouveau avec Git. */
const DELAY = 250;

class GitMarker extends GutterMarker {
  elementClass: string;

  constructor(elementClass: string) {
    super();
    this.elementClass = elementClass;
  }
}

const ADDED = new GitMarker('cm-git-added');
const MODIFIED = new GitMarker('cm-git-modified');
const DELETED_BELOW = new GitMarker('cm-git-deleted-below');
const DELETED_ABOVE = new GitMarker('cm-git-deleted-above');

const setMarks = StateEffect.define<RangeSet<GutterMarker>>();
/** Index ou commit changé : à relire même si le texte n'a pas bougé. */
export const gitRefreshed = StateEffect.define<null>();

// Entre deux comparaisons, les marques suivent le texte.
const marksField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(marks, tr) {
    for (const effect of tr.effects) if (effect.is(setMarks)) return effect.value;
    return tr.docChanged ? marks.map(tr.changes) : marks;
  },
});

function toMarks(doc: Text, changes: GitLineChange[]): RangeSet<GutterMarker> {
  const marks: Range<GutterMarker>[] = [];
  const mark = (line: number, marker: GutterMarker) => {
    if (line <= doc.lines) marks.push(marker.range(doc.line(line).from));
  };
  for (const { kind, line, count } of changes) {
    if (kind === 'deleted') {
      // Lignes supprimées en tête de fichier : rien au-dessus où les signaler.
      if (line === 0) mark(1, DELETED_ABOVE);
      else mark(line, DELETED_BELOW);
      continue;
    }
    const marker = kind === 'added' ? ADDED : MODIFIED;
    for (let i = 0; i < count; i++) mark(line + i, marker);
  }
  return RangeSet.of(marks, true);
}

/** Étendue du bloc dans le texte, fins de ligne comprises : la remplacer par `old` le rétablit. */
export function blockRange(doc: Text, { line, count }: GitLineChange) {
  const startOf = (n: number) => (n <= doc.lines ? doc.line(n).from : doc.length);
  // Suppression : `line` est la ligne qui précède.
  const first = count === 0 ? line + 1 : line;
  return { from: startOf(first), to: startOf(first + count) };
}

const setPopup = StateEffect.define<Tooltip | null>();

const popupField = StateField.define<Tooltip | null>({
  create: () => null,
  update(popup, tr) {
    for (const effect of tr.effects) if (effect.is(setPopup)) return effect.value;
    // Texte modifié : les positions du bloc ne sont plus sûres.
    return tr.docChanged ? null : popup;
  },
  provide: field => showTooltip.from(field),
});

const TITLES = {
  added: 'Lignes ajoutées',
  modified: 'Version précédente',
  deleted: 'Lignes supprimées',
};

function changePopup(pos: number, change: GitLineChange): Tooltip {
  const tooltip: Tooltip = {
    pos,
    create(view) {
      const dom = document.createElement('div');
      dom.className = 'cm-git-popup';
      dom.setAttribute('role', 'dialog');
      dom.setAttribute('aria-label', TITLES[change.kind]);
      // Focalisable : sélectionner l'ancien texte à la souris ne ferme pas la bulle.
      dom.tabIndex = -1;

      const header = dom.appendChild(document.createElement('div'));
      header.appendChild(document.createElement('span')).textContent = TITLES[change.kind];
      const button = (label: string, run: () => void) => {
        const element = header.appendChild(document.createElement('button'));
        element.type = 'button';
        element.textContent = label;
        element.addEventListener('click', run);
        return element;
      };
      const close = () => {
        view.focus();
        view.dispatch({ effects: setPopup.of(null) });
      };
      const restore = button(change.kind === 'added' ? 'Retirer' : 'Rétablir', () => {
        view.focus();
        view.dispatch({
          changes: { ...blockRange(view.state.doc, change), insert: change.old },
          userEvent: 'input.revert',
        });
      });
      button('Fermer', close);

      if (change.kind !== 'added') {
        dom.appendChild(document.createElement('pre')).textContent = change.old.replace(/\n$/, '');
      }

      dom.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      });
      dom.addEventListener('focusout', event => {
        if (dom.contains(event.relatedTarget as Node | null)) return;
        // Différé : le focus peut partir pendant une mise à jour de l'éditeur.
        window.setTimeout(() => {
          if (view.state.field(popupField, false) === tooltip) {
            view.dispatch({ effects: setPopup.of(null) });
          }
        });
      });

      return { dom, mount: () => restore.focus({ preventScroll: true }) };
    },
  };
  return tooltip;
}

// Relit les différences au clic : les marques affichées peuvent dater d'avant la dernière frappe.
async function openPopup(view: EditorView, path: string, block: BlockInfo, lowerHalf: boolean) {
  const { doc } = view.state;
  const clicked = doc.lineAt(block.from).number;
  try {
    const found = (await getGitLineChanges(path, doc.toString())).filter(({ line, count }) =>
      count === 0 ? Math.max(line, 1) === clicked : clicked >= line && clicked < line + count);
    // Onglet fermé ou masqué, ou texte modifié pendant la lecture.
    if (view.dom.offsetParent === null || view.state.doc !== doc) return;
    // Première ligne : suppressions possibles au-dessus et au-dessous.
    const change = lowerHalf ? found[found.length - 1] : found[0];
    if (change) view.dispatch({ effects: setPopup.of(changePopup(block.from, change)) });
  } catch (err) {
    notify.error(`Ancienne version illisible : ${err}`);
  }
}

const triangle = (direction: string, position: string) => ({
  backgroundImage: `linear-gradient(${direction}, #f87171 50%, transparent 50%)`,
  backgroundPosition: position,
  backgroundSize: '6px 6px',
  backgroundRepeat: 'no-repeat',
});

const gitTheme = EditorView.theme({
  '.cm-git-gutter': { width: '10px' },
  '.cm-git-gutter [class*="cm-git-"]': { cursor: 'pointer' },
  '.cm-git-added': { borderLeft: '3px solid #4ade80' },
  '.cm-git-modified': { borderLeft: '3px solid #38bdf8' },
  '.cm-git-deleted-below': triangle('to top right', 'left bottom'),
  '.cm-git-deleted-above': triangle('to bottom right', 'left top'),
  '.cm-tooltip.cm-git-popup': { maxWidth: '50rem', padding: '6px', fontSize: '13px', outline: 'none' },
  '.cm-git-popup > div': {
    display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'system-ui, sans-serif',
  },
  '.cm-git-popup span': { marginRight: 'auto', paddingRight: '16px', color: '#94a3b8' },
  '.cm-git-popup button': { padding: '1px 8px', borderRadius: '4px', cursor: 'pointer' },
  '.cm-git-popup button:hover, .cm-git-popup button:focus-visible': {
    backgroundColor: 'rgb(3 105 161 / 0.45)', color: '#f1f5f9', outline: 'none',
  },
  '.cm-git-popup pre': {
    margin: '6px 0 0',
    padding: '6px 8px',
    maxHeight: '16rem',
    overflow: 'auto',
    borderLeft: '3px solid #f87171',
    backgroundColor: 'rgb(248 113 113 / 0.1)',
    userSelect: 'text',
  },
});

/** Relit les marques : l'index a pu changer sans que le texte bouge (indexation, commit…). */
export function refreshGitGutter(view: EditorView) {
  view.dispatch({ effects: gitRefreshed.of(null) });
}

/** Lignes ajoutées, modifiées ou supprimées de `path` depuis l'index, en marge. */
export function gitGutter(path: string): Extension {
  const tracker = ViewPlugin.define(view => {
    let latest = 0;
    let timer: number | undefined;

    function schedule() {
      // Rend obsolète toute réponse encore attendue.
      const request = ++latest;
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        let changes: GitLineChange[] = [];
        try {
          changes = await getGitLineChanges(path, view.state.doc.toString());
        } catch (err) {
          // Fichier supprimé, dépôt illisible… : l'éditeur reste utilisable, sans marques.
          console.warn('[git] marge', err);
        }
        if (request === latest) {
          view.dispatch({ effects: setMarks.of(toMarks(view.state.doc, changes)) });
        }
      }, DELAY);
    }

    schedule();
    return {
      update(update) {
        const asked = update.transactions.some(tr => tr.effects.some(effect => effect.is(gitRefreshed)));
        if (update.docChanged || asked) schedule();
      },
      destroy() {
        latest++;
        window.clearTimeout(timer);
      },
    };
  });

  return [
    marksField,
    tracker,
    popupField,
    gutter({
      class: 'cm-git-gutter',
      markers: view => view.state.field(marksField),
      domEventHandlers: {
        mousedown(view, block, event) {
          let marked = false;
          view.state.field(marksField).between(block.from, block.from, () => { marked = true; });
          if (!marked || (event as MouseEvent).button !== 0) return false;
          const middle = view.documentTop + (block.top + block.bottom) / 2;
          void openPopup(view, path, block, (event as MouseEvent).clientY > middle);
          return true;
        },
      },
    }),
    gitTheme,
  ];
}
