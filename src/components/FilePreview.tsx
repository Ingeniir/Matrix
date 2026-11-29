import { useEffect, useState } from 'react';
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
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <CodeMirror
            value={preview.text}
            extensions={extensionsFor(path)}
            theme="dark"
            height="100%"
            className="h-full"
            readOnly
          />
        </div>
      )}
    </section>
  );
}
