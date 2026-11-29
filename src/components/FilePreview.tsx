import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

type Preview =
  | { status: 'loading' }
  | { status: 'ready'; text: string }
  | { status: 'error'; message: string };

export default function FilePreview({ path }: { path: string }) {
  const [preview, setPreview] = useState<Preview>({ status: 'loading' });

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

  return (
    <section aria-label="Aperçu du fichier" className="flex min-h-0 flex-col border-b border-slate-700">
      <h2 className="truncate bg-slate-900 px-3 py-1 text-xs text-slate-300" title={path}>
        {path} — lecture seule
      </h2>
      {preview.status === 'loading' && <p className="p-3">Lecture…</p>}
      {preview.status === 'error' && <p role="alert" className="p-3">{preview.message}</p>}
      {preview.status === 'ready' && (
        <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-sm">
          <code>{preview.text}</code>
        </pre>
      )}
    </section>
  );
}
