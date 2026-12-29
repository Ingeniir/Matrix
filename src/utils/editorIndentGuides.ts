import { getIndentUnit } from '@codemirror/language';
import {
  Decoration, EditorView, RangeSetBuilder, ViewPlugin, countColumn,
  type DecorationSet, type EditorState, type Extension, type Line, type ViewUpdate,
} from '@uiw/react-codemirror';

// Ligne vide au milieu d'un très long blanc : inutile de chercher plus loin.
const MAX_BLANK_LINES = 100;

/** Colonne du premier caractère, null pour une ligne vide. */
function indentOf(state: EditorState, line: Line): number | null {
  const length = line.text.search(/\S/);
  return length === -1 ? null : countColumn(line.text, state.tabSize, length);
}

/** Première indentation trouvée depuis `number` dans le sens `step` ; 0 au bord du fichier. */
function nearestIndent(state: EditorState, number: number, step: 1 | -1): number {
  for (let i = 1; i <= MAX_BLANK_LINES; i++) {
    const next = number + i * step;
    if (next < 1 || next > state.doc.lines) return 0;
    const indent = indentOf(state, state.doc.line(next));
    if (indent !== null) return indent;
  }
  return 0;
}

/** Nombre de guides d'une ligne ; une ligne vide garde ceux que partagent ses voisines. */
export function guideCount(state: EditorState, line: Line): number {
  const indent = indentOf(state, line)
    ?? Math.min(nearestIndent(state, line.number, -1), nearestIndent(state, line.number, 1));
  return Math.ceil(indent / getIndentUnit(state));
}

function build(view: EditorView): DecorationSet {
  const { state } = view;
  const builder = new RangeSetBuilder<Decoration>();
  const unit = getIndentUnit(state);
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = state.doc.lineAt(pos);
      const count = guideCount(state, line);
      if (count > 0) {
        builder.add(line.from, line.from, Decoration.line({
          class: 'cm-indent-guides',
          attributes: { style: `--guides: ${count * unit}ch; --guide-step: ${unit}ch` },
        }));
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const guides = ViewPlugin.fromClass(class {
  decorations: DecorationSet;

  constructor(view: EditorView) {
    this.decorations = build(view);
  }

  update(update: ViewUpdate) {
    const reconfigured = update.transactions.some(tr => tr.reconfigured);
    if (update.docChanged || update.viewportChanged || reconfigured) this.decorations = build(update.view);
  }
}, { decorations: plugin => plugin.decorations });

const guideTheme = EditorView.theme({
  '.cm-indent-guides': {
    backgroundImage: 'repeating-linear-gradient(to right, rgb(148 163 184 / 0.22) 0 1px, transparent 1px var(--guide-step))',
    // Une seule rangée : la suite d'une ligne coupée à l'affichage part du bord, sous les guides.
    backgroundSize: 'var(--guides) 1lh',
    backgroundRepeat: 'no-repeat',
    backgroundOrigin: 'content-box',
  },
});

/** Trait vertical à chaque niveau d'indentation. */
export const indentGuides: Extension = [guides, guideTheme];
