import {
  EditorView, GutterMarker, RangeSet, StateEffect, StateField, ViewPlugin, gutter,
  type Extension, type Range, type Text,
} from '@uiw/react-codemirror';

import { getGitLineChanges } from '../api/git';
import type { GitLineChange } from '../types/git';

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
const refresh = StateEffect.define<null>();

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

const triangle = (direction: string, position: string) => ({
  backgroundImage: `linear-gradient(${direction}, #f87171 50%, transparent 50%)`,
  backgroundPosition: position,
  backgroundSize: '6px 6px',
  backgroundRepeat: 'no-repeat',
});

const gitTheme = EditorView.theme({
  '.cm-git-gutter': { width: '6px' },
  '.cm-git-added': { borderLeft: '3px solid #4ade80' },
  '.cm-git-modified': { borderLeft: '3px solid #38bdf8' },
  '.cm-git-deleted-below': triangle('to top right', 'left bottom'),
  '.cm-git-deleted-above': triangle('to bottom right', 'left top'),
});

/** Relit les marques : l'index a pu changer sans que le texte bouge (indexation, commit…). */
export function refreshGitGutter(view: EditorView) {
  view.dispatch({ effects: refresh.of(null) });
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
        const asked = update.transactions.some(tr => tr.effects.some(effect => effect.is(refresh)));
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
    gutter({ class: 'cm-git-gutter', markers: view => view.state.field(marksField) }),
    gitTheme,
  ];
}
