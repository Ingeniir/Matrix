import { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

import ExplorerSidebar from './components/ExplorerSidebar';
import FilePreview from './components/FilePreview';
import { OpenFileContext } from './context/openFileContext';

import '@xterm/xterm/css/xterm.css';
import './App.css';

type TerminalPhase = 'prêt' | 'démarrage' | 'actif' | 'terminé';

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const start = useRef<(() => Promise<void>) | null>(null);

  const [phase, setPhase] = useState<TerminalPhase>('prêt');
  const [cwd, setCwd] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [dirty, setDirty] = useState<boolean>(false);
  const [pendingPath, setPendingPath] = useState<string | null>(null);

  function requestOpen(path: string) {
    if (path === openPath) {
      setPendingPath(null);
      return;
    }

    if (dirty) {
      setPendingPath(path);
      return;
    }

    setPendingPath(null)
    setOpenPath(path);
  }

  useEffect(() => {
    const element = host.current;
    if (!element) return;

    const term = new Terminal({
      cursorBlink: true,
      fontFamily: 'Consolas, monospace',
      fontSize: 15,
      theme: {
        background: '#101418',
        foreground: '#e6edf3',
      },
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element);
    fit.fit();

    let mounted = true;
    let started = false;
    let finished = false;
    let pending = Promise.resolve();

    function report(err: unknown) {
      if (mounted) term.writeln(`\r\n[Matrix] ${String(err)}`);
    }

    // Signal envoyé par la fonction prompt de PowerShell :
    // Matrix:CWD:<numéro de l’invite>:<chemin>
    const cwdListener = term.onTitleChange(title => {
      const signal = /^Matrix:CWD:\d+:(.*)$/.exec(title);
      if (!mounted || !signal) return;

      setCwd(signal[1] || null);
      setRevision(value => value + 1);
    });

    // PowerShell → xterm.js. Le backend envoie [] en fin de session.
    const output = new Channel<number[]>();

    output.onmessage = bytes => {
      if (!mounted) return;

      if (bytes.length > 0) {
        term.write(Uint8Array.from(bytes));
        return;
      }

      finished = true;
      setPhase('terminé');
      term.writeln('\r\n[Matrix] Session terminée.');
    };

    // xterm.js → PowerShell. Préserver l’ordre des écritures.
    const input = term.onData(data => {
      if (!started || finished) return;

      pending = pending
        .then(() => invoke<void>('write_terminal', { data }))
        .catch(report);
    });

    const resize = term.onResize(({ cols, rows }) => {
      if (!started || finished) return;
      void invoke<void>('resize_terminal', { cols, rows }).catch(report);
    });

    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(element);

    start.current = async () => {
      if (started) return;

      started = true;
      setPhase('démarrage');

      try {
        await invoke<void>('start_terminal', {
          cols: term.cols,
          rows: term.rows,
          output,
        });

        if (mounted && !finished) {
          setPhase('actif');
          term.focus();
        }
      } catch (err) {
        started = false;
        if (mounted) setPhase('prêt');
        report(err);
      }
    };

    return () => {
      mounted = false;
      start.current = null;
      observer.disconnect();
      resize.dispose();
      input.dispose();
      cwdListener.dispose();
      term.dispose();
    };
  }, []);

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-[#101418] text-slate-100">
      <header className="flex shrink-0 items-center gap-3 border-b border-slate-700 bg-slate-900 px-3 py-2 text-sm">
        <button
          type="button"
          disabled={phase !== 'prêt'}
          onClick={() => void start.current?.()}
          className="shrink-0 rounded bg-slate-700 px-3 py-1 hover:bg-slate-600 disabled:opacity-50"
        >
          Démarrer PowerShell
        </button>

        <span aria-live="polite" className="shrink-0 text-slate-300">
          {phase}
        </span>

        <span className="truncate text-slate-400" title={cwd ?? undefined}>
          Dossier : {cwd ?? 'en attente de PowerShell'}
        </span>
      </header>

      {pendingPath && (
        <div className="flex flex-wrap items-center gap-3 bg-amber-950 px-3 py-2 text-sm text-amber-100">
          <p>
            Ouvrir {pendingPath.split(/[\\/]/).pop()} et abandonner
            les modifications du fichier actuel ?
          </p>

          <button
            type="button"
            className="rounded bg-slate-700 px-2 py-1"
            onClick={() => setPendingPath(null)}
          >
            Rester sur le fichier
          </button>

          <button
            type="button"
            className="rounded border border-amber-400 px-2 py-1"
            onClick={() => {
              setDirty(false);
              setOpenPath(pendingPath);
              setPendingPath(null);
            }}
          >
            Abandonner et ouvrir
          </button>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(9rem,22%)_minmax(0,1fr)]">
        <OpenFileContext.Provider value={requestOpen}>
          <ExplorerSidebar
            key={cwd ?? ''}
            cwd={cwd}
            revision={revision}
            onRefresh={() => setRevision(value => value + 1)}
          />
        </OpenFileContext.Provider>

        <div className="flex min-h-0 min-w-0 flex-col">
          <div className={openPath ? 'grid min-h-0 flex-1' : 'hidden'}>
            {openPath && <FilePreview key={openPath} path={openPath} onDirtyChange={setDirty} />}
          </div>

          {/* Toujours monté : ouvrir un fichier ne recrée pas xterm.js. */}
          <div
            ref={host}
            className="min-h-0 min-w-0 flex-1 overflow-hidden bg-[#101418] p-3"
            aria-label="Terminal Matrix"
          />
        </div>
      </div>
    </main>
  );
}
