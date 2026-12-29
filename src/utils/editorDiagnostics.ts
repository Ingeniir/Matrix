import { forEachDiagnostic, setDiagnostics, setDiagnosticsEffect, type Diagnostic } from '@codemirror/lint';
import { LSPPlugin, type LSPClient } from '@codemirror/lsp-client';
import {
    Decoration,
    EditorView,
    ViewPlugin,
    WidgetType,
    hoverTooltip,
    type DecorationSet,
    type EditorState,
    type Extension,
    type Range,
    type Text,
    type ViewUpdate,
} from '@uiw/react-codemirror';
import { fixAction } from './editorCodeActions';
import { openedFile } from './languageServer';
import { recordProblems } from './projectProblems';

export type Position = { line: number; character: number };
type LspRange = { start: Position; end: Position };
export type LspDiagnostic = {
    range: LspRange;
    severity?: number;
    message: string;
    source?: string;
    code?: number | string;
    tags?: number[];
    relatedInformation?: { 
        location: { 
            uri: string, 
            range: LspRange
        };
        message: string
    }[];
}
/** Diagnostic affiché, avec l'original que le serveur attend pour proposer une correction. */
export type ServerDiagnostic = Diagnostic & { lsp: LspDiagnostic };
type PublishParams = {
    uri: string;
    version?: number | null;
    diagnostics: LspDiagnostic[];
}

const SEVERITIES = ['error', 'warning', 'info', 'hint'] as const;
const WEIGHT = {
    error: 3,
    warning: 2,
    info: 1,
    hint: 0,
};
const TAG_CLASSES: Record<number, string> = {
    1: 'cm-diagnostic-unused',
    2: 'cm-diagnostic-deprecated',
};

export const diagnosticCapabilities = {
    textDocument: {
        publishDiagnostics: {
            relatedInformation: true,
            tagSupport: {
                valueSet: [1, 2],
            },
        },
    },
};

// Position bornée au document : un serveur en retard peut viser une ligne disparue.
export function offsetOf(doc: Text, { line, character }: Position) {
    const target = doc.line(Math.min(line + 1, doc.lines));
    return Math.min(target.from + character, target.to);
}

export function positionOf(doc: Text, offset: number): Position {
    const line = doc.lineAt(offset);
    return { line: line.number - 1, character: offset - line.from };
}

function uriFileName(uri: string) {
    const name = uri.split('/').pop() ?? uri;
    try {
        return decodeURIComponent(name);
    } catch {
        return name;
    }
}

/** Remplace le traitement de lsp-client, qui perde source, code, tags et emplacements lié. */
export function publishDiagnostics(client: LSPClient, params: PublishParams): boolean {
    recordProblems(client, params.uri, params.diagnostics);
    const file = openedFile(client, params.uri);
    if (!file || (params.version != null && params.version !== file.version)) return false;
    const view = file.getView();
    const plugin = view && LSPPlugin.get(view);
    if (!view || !plugin) return false;

    const at = (position: Position) =>
        plugin.unsyncedChanges.mapPos(offsetOf(plugin.syncedDoc, position));
    const actions = plugin.client.serverCapabilities?.codeActionProvider ? [fixAction] : undefined;
    const diagnostics = params.diagnostics.map((item): ServerDiagnostic => {
        const related = (item.relatedInformation ?? []).map(({ location, message }) =>
      `\n↳ ${uriFileName(location.uri)}:${location.range.start.line + 1} ${message}`);
        return {
            from: at(item.range.start),
            to: at(item.range.end),
            severity: SEVERITIES[(item.severity ?? 1) - 1] ?? 'error',
            message: item.message + related.join(''),
            source: [item.source, item.code].filter(part => part != null && part !== '').join(' · ') || undefined,
            markClass: item.tags?.map(tag => TAG_CLASSES[tag]).filter(Boolean).join(' ') || undefined,
            actions,
            lsp: item,
        };
    });
    view.dispatch(setDiagnostics(view.state, diagnostics));
    return true;
}

export function diagnosticsChanged(update: ViewUpdate) {
    return update.transactions.some(tr => tr.effects.some(effect => effect.is(setDiagnosticsEffect)));
}

export function countDiagnostics(state: EditorState) {
    const count = { errors: 0, warnings: 0 };
    forEachDiagnostic(state, ({ severity }) => {
        if (severity === 'error') count.errors++;
        else if (severity === 'warning') count.warnings++;
    });
    return count;
}

class InlineMessage extends WidgetType {
    readonly severity: Diagnostic['severity'];
    readonly text: string;

    constructor(severity: Diagnostic['severity'], text: string) {
        super();
        this.severity = severity;
        this.text = text;
    }

    eq(other: InlineMessage) {
        return other.severity === this.severity && other.text === this.text;
    }

    toDOM() {
        const element = document.createElement('span');
        element.className = `cm-inline-diagnostic cm-inline-${this.severity}`;
        element.textContent = this.text;
        return element;
    }

    // Un clic sur le message place le curseur en fin de ligne, comme à côté du texte.
    ignoreEvent() {
        return false;
    }
}

// En bout de ligne: le problème le plus grave, et le nombre des autres.
function inlineDecorations(state: EditorState): DecorationSet {
    const lines = new Map<number, { worst: Diagnostic; count: number }>();
    forEachDiagnostic(state, (diagnostic, from) => {
        if (diagnostic.severity === 'hint') return;
        const { number } = state.doc.lineAt(from);
        const known = lines.get(number);
        if (!known) {
            lines.set(number, { worst: diagnostic, count: 1 });
            return;
        }
        known.count++;
        if (WEIGHT[diagnostic.severity] > WEIGHT[known.worst.severity]) known.worst = diagnostic;
    });

    const ranges: Range<Decoration>[] = [];
    for (const [number, { worst, count }] of lines) {
        const line = state.doc.line(number);
        const text = worst.message.split('\n')[0] + (count > 1 ? `  (+${count - 1})` : '');
        ranges.push(
            Decoration.line({ class: `cm-line-${worst.severity}` }).range(line.from),
            Decoration.widget({ widget: new InlineMessage(worst.severity, text), side: 1 }).range(line.to),
        );
    }
    return Decoration.set(ranges, true);
}

const inlineDiagnostics = ViewPlugin.fromClass(class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
        this.decorations = inlineDecorations(view.state);
    }

    update(update: ViewUpdate) {
        if (update.docChanged || diagnosticsChanged(update)) this.decorations = inlineDecorations(update.state);
    }
}, { decorations: plugin => plugin.decorations });

type Located = { diagnostic: Diagnostic; from: number; to: number };

// Même structure que la bulle de @codemirror/lint : un seul style pour les deux.
function diagnosticList(view: EditorView, problems: Located[]) {
    const list = document.createElement('ul');
    list.className = 'cm-tooltip-lint';
    for (const { diagnostic, from, to } of problems) {
        const item = list.appendChild(document.createElement('li'));
        item.className = `cm-diagnostic cm-diagnostic-${diagnostic.severity}`;
        const text = item.appendChild(document.createElement('span'));
        text.className = 'cm-diagnosticText';
        text.textContent = diagnostic.message;
        for (const action of diagnostic.actions ?? []) {
            const button = item.appendChild(document.createElement('button'));
            button.type = 'button';
            button.className = 'cm-diagnosticAction';
            button.textContent = action.name;
            button.addEventListener('click', () => action.apply(view, from, to));
        }
        if (diagnostic.source) {
            const source = item.appendChild(document.createElement('div'));
            source.className = 'cm-diagnosticSource';
            source.textContent = diagnostic.source;
        }
    }
    return list;
}

// Survol d'une ligne colorée hors du texte souligné, qui a déjà la bulle de @codemirror/lint.
const lineHover = hoverTooltip((view, pos, side) => {
    const line = view.state.doc.lineAt(pos);
    const problems: Located[] = [];
    let underlined = false;
    // Zone sans soulignement autour du pointeur : en sortir ferme la bulle, jamais deux à la fois.
    let start = line.from;
    let end = line.to;
    forEachDiagnostic(view.state, (diagnostic, from, to) => {
        if (pos >= from && pos <= to && (from === to || ((pos > from || side > 0) && (pos < to || side < 0)))) {
            underlined = true;
        }
        if (to <= pos) start = Math.max(start, to);
        if (from >= pos) end = Math.min(end, from);
        if (diagnostic.severity !== 'hint' && from >= line.from && from <= line.to) {
            problems.push({ diagnostic, from, to });
        }
    });
    if (underlined || problems.length === 0) return null;
    return {
        pos: start,
        end,
        above: true,
        create: () => ({
            dom: diagnosticList(view, problems),
            // Près du pointeur plutôt qu'en début de ligne, pour pouvoir atteindre le bouton.
            getCoords: () => view.coordsAtPos(pos) ?? view.dom.getBoundingClientRect(),
        }),
    };
}, { hideOn: tr => tr.docChanged || tr.effects.some(effect => effect.is(setDiagnosticsEffect)) });

const COLORS = { error: '#f87171', warning: '#fbbf24', info: '#38bdf8', hint: '#94a3b8' };

const diagnosticTheme = EditorView.theme({
  ...Object.fromEntries(Object.entries(COLORS).flatMap(([severity, color]) => [
    [`.cm-lintRange-${severity}`, {
      backgroundImage: 'none',
      textDecoration: `underline ${severity === 'hint' ? 'dotted' : 'wavy'} ${color}`,
      textDecorationSkipInk: 'none',
      textUnderlineOffset: '3px',
    }],
    [`.cm-diagnostic-${severity}`, { borderLeft: `3px solid ${color}` }],
    [`.cm-inline-${severity}`, { color }],
  ])),
  '.cm-line-error': { backgroundColor: '#f8717114' },
  '.cm-line-warning': { backgroundColor: '#fbbf240f' },
  '.cm-inline-diagnostic': {
    marginLeft: '3em',
    opacity: '0.8',
    fontStyle: 'italic',
    fontSize: '0.9em',
  },
  '.cm-diagnostic-unused': { textDecoration: 'none', opacity: '0.55' },
  '.cm-diagnostic-deprecated': { textDecoration: 'line-through' },
  '.cm-diagnostic': { padding: '6px 12px', marginLeft: '0', maxWidth: '40rem', lineHeight: '1.5' },
  '.cm-diagnosticSource': { marginTop: '2px', fontSize: '11px', opacity: '0.6' },
  // Bulle : message, puis pied avec la source à gauche et le bouton à droite.
  '.cm-tooltip-lint': { fontFamily: 'system-ui, sans-serif', fontSize: '13px' },
  '.cm-tooltip-lint .cm-diagnostic': {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    padding: '0',
    borderLeft: 'none',
  },
  '.cm-tooltip-lint .cm-diagnostic + .cm-diagnostic': { borderTop: '1px solid #334155' },
  '.cm-tooltip-lint .cm-diagnosticText': {
    flex: '1 0 100%',
    boxSizing: 'border-box',
    maxWidth: '100%',
    padding: '8px 12px',
    overflowWrap: 'anywhere',
  },
  '.cm-tooltip-lint .cm-diagnosticSource': {
    order: '1',
    margin: '0 auto 0 0',
    padding: '0 12px 8px',
    fontSize: '12px',
    opacity: '1',
    color: '#94a3b8',
  },
  '.cm-tooltip-lint .cm-diagnosticAction': {
    order: '2',
    margin: '0 12px 8px auto',
    padding: '2px 10px',
    borderRadius: '4px',
    fontSize: '12px',
    lineHeight: '18px',
    color: '#f1f5f9',
  },
  '.cm-tooltip-lint .cm-diagnosticAction:hover': { backgroundColor: '#0284c7' },
  // Panneau de CodeMirror (problèmes du fichier seul), si Ctrl+Shift+M n'est plus un raccourci de Matrix.
  '.cm-panel.cm-panel-lint ul': { maxHeight: '12rem' },
  '.cm-panel.cm-panel-lint ul [aria-selected], .cm-panel.cm-panel-lint ul:focus [aria-selected]': {
    backgroundColor: 'rgb(3 105 161 / 0.45)',
    color: 'inherit',
  },
});

export const diagnosticExtensions: Extension[] = [lineHover, inlineDiagnostics, diagnosticTheme];
