import { useEffect, useRef, useState } from 'react';

import SymbolBadge from './SymbolBadge';
import { useActiveEditor, useEditorActivity } from '../utils/activeEditor';
import { positionOf } from '../utils/editorDiagnostics';
import { revealPosition } from '../utils/editorNavigation';
import { fileSymbols, symbolAt, symbolPlugin, type FileSymbol } from '../utils/editorSymbols';

// Frappe en cours : attendre une pause avant d'interroger le serveur.
const REFRESH_MS = 300;

/** Plan du fichier affiché : ses fonctions, classes… et le symbole où se trouve le curseur. */
export default function OutlinePanel({ className = '' }: { className?: string }) {
  const editor = useActiveEditor();
  const view = editor?.view ?? null;
  // Change aussi quand le serveur se connecte, après l'ouverture du fichier.
  const activity = useEditorActivity();
  const doc = activity?.view === view ? activity?.state.doc : undefined;
  const plugin = view && symbolPlugin(view);
  const [outline, setOutline] = useState<{ view: unknown; symbols: FileSymbol[]; error: string | null } | null>(null);
  const shown = outline?.view === view ? outline : null;

  useEffect(() => {
    if (!view || !plugin) return;
    let active = true;
    const timer = window.setTimeout(() => {
      fileSymbols(plugin).then(
        symbols => active && setOutline({ view, symbols, error: null }),
        err => active && setOutline({ view, symbols: [], error: String((err as Error | null)?.message ?? err) }),
      );
    }, REFRESH_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [view, plugin, doc]);

  const symbols = shown?.symbols ?? [];
  const current = view ? symbolAt(symbols, positionOf(view.state.doc, view.state.selection.main.head)) : -1;
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.children[current]?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const message = !view ? 'Affiche un fichier pour voir son plan.'
    : !plugin ? 'Aucun serveur de langage ne donne le plan de ce fichier.'
    : !shown ? 'Lecture du plan…'
    : shown.error ? `Plan indisponible : ${shown.error}`
    : symbols.length === 0 ? 'Aucun symbole dans ce fichier.'
    : null;

  return (
    <section
      id="sidebar-panel-outline"
      aria-label="Plan du fichier"
      className={`m-2 mr-0 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-700 bg-(--matrix-panel) text-[13px] text-slate-300 ${className}`}
    >
      <h2 className="shrink-0 truncate border-b border-slate-700 px-3 py-2 font-semibold text-sky-300">
        {editor ? editor.path.slice(editor.path.lastIndexOf('\\') + 1) : 'Plan'}
      </h2>
      {message && <p role="status" className="px-3 py-2 text-slate-400">{message}</p>}
      <ul ref={list} className="min-h-0 flex-1 overflow-auto py-1">
        {symbols.map(({ name, kind, depth, position }, index) => (
          <li key={index}>
            <button
              type="button"
              aria-current={index === current ? 'location' : undefined}
              title={`${name} (ligne ${position.line + 1})`}
              onClick={() => { if (view) revealPosition(view, position); }}
              style={{ paddingLeft: `${0.75 + depth}rem` }}
              className={`flex w-full min-w-0 cursor-pointer items-center gap-2 py-0.5 pr-2 text-left hover:bg-slate-800 ${index === current ? 'bg-slate-800 text-sky-300' : ''}`}
            >
              <SymbolBadge kind={kind} />
              <span className="truncate">{name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
