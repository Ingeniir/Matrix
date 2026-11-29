import { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import ExplorerSidebar from './components/ExplorerSidebar';
import './App.css';

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const start = useRef<(() => void) | null>(null);
  const [phase, setPhase] = useState<'prêt' | 'démarrage' | 'actif' | 'terminé'>('prêt');
  const [cwd, setCwd] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!host.current) return;
    const term = new Terminal({
      cursorBlink: true, fontFamily: 'Consolas, monospace',
      fontSize: 15, theme: { background: '#101418', foreground: '#e6edf3' }
    });
    const prefix = "Matrix:CWD:";

    const cwdListener = term.onTitleChange(title => {
      const signal = /^Matrix:CWD:\d+:(.*)$/.exec(title);
      if (!signal) return;

      setCwd(signal[1] || null);
      setRevision(value => value + 1);
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current);
    fit.fit();
    let mounted = true;
    let started = false;
    let finished = false;
    let pending = Promise.resolve();
    const report = (err: unknown) => {
      if (mounted) term.writeln(`\r\n[Matrix] ${String(err)}`);
    };
    const output = new Channel<number[]>();
    output.onmessage = bytes => {
      if (!mounted) return;
      if (bytes.length) term.write(Uint8Array.from(bytes));
      else {
        finished = true;
        setPhase('terminé');
        term.writeln('\r\n[Matrix] Session terminée.');
      }
    };
    const input = term.onData(data => {
      if (!started || finished) return;
      // Une écriture après l’autre : une frappe ne doit pas dépasser la précédente.
      pending = pending.then(() => invoke<void>('write_terminal', { data })).catch(report);
    });
    const resize = term.onResize(({ cols, rows }) => {
      if (started && !finished) void invoke('resize_terminal', { cols, rows }).catch(report);
    });
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host.current);
    start.current = async () => {
      if (started) return;
      started = true;
      setPhase('démarrage');
      try {
        await invoke('start_terminal', { cols: term.cols, rows: term.rows, output });
        if (mounted && !finished) { setPhase('actif'); term.focus(); }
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

  return <main className="flex h-dvh flex-col overflow-hidden bg-[#101418] text-slate-100">
    <header>
      <button disabled={phase !== 'prêt'} onClick={() => start.current?.()}>
        Démarrer PowerShell
      </button>
      <span aria-live="polite">
        {phase} - Dossier: {cwd ?? "en attente de PowerShell"}
      </span>
      <button
        type="button"
        onClick={async () => {
          try {
            const entries = await invoke<{ name: string, isDir: boolean }[]>(
              'list_project_entries'
            );
            console.table(entries);
          } catch (err) {
            console.error('[Matrix] Lecture du dossier impossible :', err);
          }
        }}
      >
        Test l'explorateur
      </button>
    </header>
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(9rem,22%)_minmax(0,1fr)]">
      <ExplorerSidebar
        key={cwd ?? ''}
        cwd={cwd}
        revision={revision}
        onRefresh={() => setRevsion(value => value + 1)}
      />
      <div
        ref={host}
        className="min-h-0 min-w-0 overflow-hidden bg-[#101418] p-3"
        aria-label="Terminal Matrix"
      />
    </div>
  </main>;
}