import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { indentUnit } from '@codemirror/language';
import CodeMirror, { EditorState, EditorView, type Extension } from '@uiw/react-codemirror';
import type { ExplorerEntry } from '../types/explorer';
import { detectIndent, findLanguage } from '../utils/editorLanguages';
import { languageServerFor } from '../utils/languageServer';

// Police du terminal. Posée dans le thème CodeMirror (et non en CSS externe) avec une
// hauteur de ligne entière : l'éditeur la mesure, numéros et lignes restent alignés.
const fontTheme = EditorView.theme({
  '.cm-scroller': {
    fontFamily: '"JetBrainsMono Nerd Font Mono", "JetBrainsMono Nerd Font", "CaskaydiaMono Nerd Font Mono", Consolas, monospace',
    fontSize: '14px', // comme le terminal
    lineHeight: '20px',
  },
  // Pas de contour pointillé au focus : le curseur suffit à montrer l'éditeur actif.
  '&.cm-focused': { outline: 'none' },
});

// Panneau Rechercher/Remplacer (Ctrl+F, fourni par la config de base) en français.
const frenchPhrases = EditorState.phrases.of({
  'Find': 'Rechercher',
  'Replace': 'Remplacer',
  'next': 'suivant',
  'previous': 'précédent',
  'all': 'tout',
  'match case': 'respecter la casse',
  'regexp': 'regex',
  'by word': 'mot entier',
  'replace': 'remplacer',
  'replace all': 'tout remplacer',
  'close': 'fermer',
  'current match': 'occurrence actuelle',
  'replaced $ matches': '$ occurrences remplacées',
  'replaced match on line $': 'occurrence remplacée ligne $',
  'on line': 'ligne',
  'Go to line': 'Aller à la ligne',
  'go': 'aller',
});

// Une tabulation s'affiche sur 4 colonnes ; l'unité insérée suit le fichier (detectIndent).
const baseExtensions = [fontTheme, frenchPhrases, EditorState.tabSize.of(4)];

type Preview =
  | { status: 'loading' }
  | { status: 'ready'; text: string }
  | { status: 'error'; message: string };

function textForDisk(draft: string, previous: string): string {
  const endings = new Set(previous.match(/\r\n|\r|\n/g) ?? []);

  if (endings.size > 1) {
    throw new Error(
      'Ce fichier mélange plusieurs fins de ligne. ' +
      'Matrix préfère ne pas les convertir sans ton accord.'
    );
  }

  const separator = previous.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  return draft.replace(/\n/g, separator);
}

function parentOf(path: string) {
  return path.slice(0, Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')));
}

type FilePreviewProps = {
  path: string;
  /** Onglet affiché : c'est là qu'on vérifie le disque. */
  active: boolean;
  /** Change à chaque prompt du terminal ou actualisation : relire le disque. */
  revision: number;
  onDirtyChange: (path: string, dirty: boolean) => void;
}

export default function FilePreview({ path, active, revision, onDirtyChange }: FilePreviewProps) {
  const [preview, setPreview] = useState<Preview>({ status: 'loading' });
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Contenu du disque modifié hors de l'éditeur alors qu'un brouillon est en cours.
  const [external, setExternal] = useState<string | null>(null);
  // Fichier introuvable sur le disque (supprimé ou renommé) : le contenu reste dans l'éditeur.
  const [missing, setMissing] = useState(false);

  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const description = useMemo(() => findLanguage(path), [path]);
  const [language, setLanguage] = useState<Extension | null>(null);

  useEffect(() => {
    let active = true;
    // Échec de chargement : on garde le texte brut, l'édition reste possible.
    description?.load()
      .then(support => { if (active) setLanguage(support); })
      .catch(() => {});
    return () => { active = false; };
  }, [description]);

  // Serveur de langage de l'utilisateur : complétion, survol, diagnostics…
  // Absent ou en échec, l'éditeur reste pleinement utilisable.
  const [lsp, setLsp] = useState<{ extension: Extension | null; error: string | null }>({ extension: null, error: null });
  useEffect(() => {
    let active = true;
    setLsp({ extension: null, error: null });
    languageServerFor(path)
      .then(extension => { if (active) setLsp({ extension, error: null }); })
      .catch(err => { if (active) setLsp({ extension: null, error: err instanceof Error ? err.message : String(err) }); });
    return () => { active = false; };
  }, [path]);

  const savingRef = useRef(false);
  const latestDraft = useRef<string | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const original = preview.status === 'ready'
    ? preview.text.replace(/\r\n?/g, '\n')
    : '';

  const dirty = draft !== null && draft !== original;

  // Tab et l'auto-indentation reprennent l'indentation du fichier (2 espaces, tabulation…).
  const indent = useMemo(() => detectIndent(original), [original]);
  // Référence stable : un nouveau tableau à chaque rendu reconfigurerait l'éditeur à chaque frappe.
  const extensions = useMemo(
    () => [
      ...baseExtensions,
      indentUnit.of(indent),
      ...(language ? [language] : []),
      ...(lsp.extension ? [lsp.extension] : []),
    ],
    [indent, language, lsp.extension],
  );

  // Dernier état connu, lu par la vérification du disque sans la relancer à chaque frappe.
  const known = useRef({ text: null as string | null, dirty: false });
  useEffect(() => {
    known.current = { text: preview.status === 'ready' ? preview.text : null, dirty };
  });

  function reload(text: string) {
    latestDraft.current = null;
    setDraft(null);
    setPreview({ status: 'ready', text });
    setExternal(null);
    setSaveError(null);
    onDirtyChange(path, false);
  }

  // Un git checkout, un formateur… : sans brouillon on recharge, sinon on demande.
  useEffect(() => {
    if (!active) return;
    let current = true;

    invoke<string>('read_project_file', { path })
      .then(text => {
        if (current) setMissing(false);
        const { text: base, dirty: hasDraft } = known.current;
        if (!current || savingRef.current || base === null || text === base) return;
        if (hasDraft) {
          setExternal(text);
        } else {
          reload(text);
        }
      })
      .catch(() => {
        // Un fichier verrouillé n'est pas « supprimé » : on vérifie son absence du dossier
        // (noms comparés sans la casse, comme Windows).
        const name = path.slice(parentOf(path).length + 1).toLowerCase();
        invoke<ExplorerEntry[]>('list_project_entries', { path: parentOf(path) })
          .then(entries => !entries.some(entry => entry.name.toLowerCase() === name))
          .catch(() => true) // dossier parent disparu lui aussi
          .then(gone => { if (current && gone) setMissing(true); });
      });

    return () => { current = false; };
    // Relancé seulement par ces signaux ; l'état courant est lu dans `known`.
  }, [active, revision, path]);

  const save = useCallback(async () => {
    if (preview.status !== 'ready' || !dirty || draft === null || savingRef.current) {
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setSaveError(null);

    const submitted = draft;

    try {
      const expected = preview.text
      const replacement = textForDisk(submitted, expected);

      await invoke<void>('save_project_file', { path, expected, replacement });

      if (!mounted.current) return;

      setPreview({ status: 'ready', text: replacement });

      onDirtyChange(path, latestDraft.current !== submitted);
    } catch (err) {
      if (mounted.current) setSaveError(String(err));
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }, [preview, dirty, draft, path, onDirtyChange])

  useEffect(() => {
    let active = true;

    invoke<string>('read_project_file', { path })
      .then(text => {
        if (active) setPreview({ status: 'ready', text });
      })
      .catch(err => {
        if (active) setPreview({ status: 'error', message: String(err) });
      });

    return () => { active = false; };
  }, [path]);

  async function recreate() {
    const parent = parentOf(path);
    try {
      await invoke('create_project_file', { parent, name: path.slice(parent.length + 1) });
      // Fichier vide : le contenu de l'éditeur devient un brouillon que l'autosave écrit.
      const content = draft ?? original;
      latestDraft.current = content;
      setDraft(content);
      setPreview({ status: 'ready', text: '' });
      setMissing(false);
      setSaveError(null);
      onDirtyChange(path, content !== '');
    } catch (err) {
      setSaveError(String(err));
    }
  }

  useEffect(() => {
    if (!dirty || saving || saveError !== null || missing) return;

    const timer = window.setTimeout(() => {
      void save();
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [dirty, saving, saveError, missing, save]);

  return (
    <section aria-label="Aperçu du fichier" className="flex min-h-0 flex-col" onKeyDownCapture={event => {
      if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void save();
      }
    }}>
      {missing && (
        <div role="alert" className="flex items-center gap-3 border-b border-amber-900 bg-amber-950/60 px-3 py-1.5 text-xs text-amber-100">
          <p className="min-w-0 flex-1">
            Ce fichier n'existe plus sur le disque (supprimé ou renommé). Son contenu reste ici ;
            ferme l'onglet pour l'abandonner.
          </p>
          <button
            type="button"
            onClick={() => void recreate()}
            className="shrink-0 rounded border border-amber-400/60 px-2 py-0.5 hover:bg-amber-900"
          >
            Recréer avec ce contenu
          </button>
        </div>
      )}
      {!missing && external !== null && (
        <div role="alert" className="flex items-center gap-3 border-b border-sky-900 bg-sky-950/60 px-3 py-1.5 text-xs text-sky-100">
          <p className="min-w-0 flex-1">Ce fichier a été modifié hors de l'éditeur.</p>
          <button
            type="button"
            onClick={() => reload(external)}
            className="shrink-0 rounded border border-sky-400/60 px-2 py-0.5 hover:bg-sky-900"
          >
            Recharger (perdre mes modifications)
          </button>
          <button
            type="button"
            onClick={() => {
              // Le disque devient la base : la prochaine sauvegarde y écrit ma version.
              setPreview({ status: 'ready', text: external });
              setExternal(null);
              setSaveError(null);
            }}
            className="shrink-0 rounded border border-sky-400/60 px-2 py-0.5 hover:bg-sky-900"
          >
            Garder ma version
          </button>
        </div>
      )}
      {saveError !== null && external === null && !missing && (
        <div role="alert" className="flex items-center gap-3 border-b border-amber-900 bg-amber-950/60 px-3 py-1.5 text-xs text-amber-100">
          <p className="min-w-0 flex-1">
            Sauvegarde automatique suspendue : {saveError}
          </p>
          <button
            type="button"
            onClick={() => void save()}
            className="shrink-0 rounded border border-amber-400/60 px-2 py-0.5 hover:bg-amber-900"
          >
            Réessayer
          </button>
        </div>
      )}
      {preview.status === 'loading' && <p className="p-3">Lecture…</p>}
      {preview.status === 'error' && <p role="alert" className="p-3">{preview.message}</p>}
      {preview.status === 'ready' && (
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden p-3">
          <CodeMirror
            value={draft ?? original}
            onChange={value => {
              latestDraft.current = value;
              setDraft(value);
              onDirtyChange(path, value !== original);
            }}
            extensions={extensions}
            onUpdate={update => {
              if (!update.selectionSet && !update.docChanged) return;
              const head = update.state.selection.main.head;
              const line = update.state.doc.lineAt(head);
              setCursor({ line: line.number, column: head - line.from + 1 });
            }}
            theme="dark"
            height="100%"
            // Fond de la sidebar ; `!` car les styles CodeMirror, hors layer, priment sur Tailwind.
            className="h-full [&_.cm-editor]:bg-[#001B26]! [&_.cm-gutters]:bg-[#001B26]! [&_.cm-activeLineGutter]:bg-[#6699ff0b]!"
          />
        </div>
      )}
      {preview.status === 'ready' && (
        <footer className="flex shrink-0 justify-end gap-4 border-t border-slate-800 px-3 py-1 text-xs text-slate-400">
          <span>Ligne {cursor.line}, colonne {cursor.column}</span>
          <span>{indent === '\t' ? 'Tabulations' : `Espaces : ${indent.length}`}</span>
          <span>{description?.name ?? 'Texte brut'}</span>
          {lsp.extension && <span className="text-sky-400" title="Serveur de langage connecté">LSP</span>}
          {lsp.error && (
            <span className="text-amber-300" title={lsp.error} aria-label={`Serveur de langage indisponible : ${lsp.error}`}>
              LSP indisponible
            </span>
          )}
        </footer>
      )}
    </section>
  );
}
