import { useEffect, useState, useRef, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';

import CodeMirror from '@uiw/react-codemirror';
import { javascript } from "@codemirror/lang-javascript";
import { rust } from '@codemirror/lang-rust';

type Preview =
  | { status: 'loading' }
  | { status: 'ready'; text: string }
  | { status: 'error'; message: string };

const languageExtensions = {
  ts: [javascript({ typescript: true })],
  tsx: [javascript({ typescript: true, jsx: true })],
  js: [javascript()],
  jsx: [javascript({ jsx: true })],
  rs: [rust()],
};

function extensionsFor(path: string) {
  const extension = /\.([^.\\/]+)$/.exec(path)?.[1].toLowerCase();

  switch (extension) {
    case 'ts':
    case 'tsx':
    case 'js':
    case 'jsx':
    case 'rs':
      return languageExtensions[extension];
    default:
      return undefined;
  }
}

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

type FilePreviewProps = {
  path: string;
  onDirtyChange: (dirty: boolean) => void;
}

export default function FilePreview({ path, onDirtyChange }: FilePreviewProps) {
  const [preview, setPreview] = useState<Preview>({ status: 'loading' });
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);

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

      onDirtyChange(latestDraft.current !== submitted);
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

  useEffect(() => {
    if (!dirty || saving || saveError !== null) return;

    const timer = window.setTimeout(() => {
      void save();
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [dirty, saving, saveError, save]);

  return (
    <section aria-label="Aperçu du fichier" className="flex min-h-0 flex-col border-b border-slate-700" onKeyDownCapture={event => {
      if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void save();
      }
    }}>
      <h2 className="truncate bg-slate-900 px-3 py-1 text-xs text-slate-300" title={path}>
        {path} — {saving
          ? 'Enregistrement…'
          : saveError !== null
            ? 'Sauvegarde automatique suspendue'
            : dirty
              ? '● Modifié · sauvegarde en attente'
              : 'Non modifié'}
      </h2>
      {preview.status === 'loading' && <p className="p-3">Lecture…</p>}
      {preview.status === 'error' && <p role="alert" className="p-3">{preview.message}</p>}
      {preview.status === 'ready' && (
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <CodeMirror
            value={draft ?? original}
            onChange={value => {
              latestDraft.current = value;
              setDraft(value);
              onDirtyChange(value !== original);
            }}
            extensions={extensionsFor(path)}
            theme="dark"
            height="100%"
            className="h-full"
          />
        </div>
      )}
    </section>
  );
}
