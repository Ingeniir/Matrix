import { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

import ExplorerSidebar from './components/ExplorerSidebar';
import FilePreview from './components/FilePreview';
import { OpenFileContext } from './context/openFileContext';

import '@xterm/xterm/css/xterm.css';
import './App.css';

const TERMINAL_THEME = {
  background: '#001B26',
  foreground: '#DCDFE4',
  cursor: '#FFFFFF',
  selectionBackground: '#FFFFFF55',
  black: '#282C34',
  red: '#E06C75',
  green: '#98C379',
  yellow: '#E5C07B',
  blue: '#61AFEF',
  magenta: '#C678DD',
  cyan: '#56B6C2',
  white: '#DCDFE4',
  brightBlack: '#5A6374',
  brightRed: '#E06C75',
  brightGreen: '#98C379',
  brightYellow: '#E5C07B',
  brightBlue: '#61AFEF',
  brightMagenta: '#C678DD',
  brightCyan: '#56B6C2',
  brightWhite: '#DCDFE4',
};

type TerminalPhase ='démarrage' | 'actif' | 'terminé' | 'échec';

export default function App() {
  const host = useRef<HTMLDivElement>(null);

  const [phase, setPhase] = useState<TerminalPhase>('démarrage');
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

    // Reprend le profil PowerShell de Windows Terminal (police Nerd Font pour
    // oh-my-posh/starship et Terminal-Icons, schéma « One Half Dark (modded) »).
    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: 'bar',
      fontFamily: '"CaskaydiaMono Nerd Font Mono", "CaskaydiaMono Nerd Font", Consolas, monospace',
      fontSize: 14,
      theme: TERMINAL_THEME,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element);
    fit.fit();

    // Comme Windows Terminal : Ctrl+C copie s'il y a une sélection, Ctrl+V colle.
    term.attachCustomKeyEventHandler(event => {
      if (event.type !== 'keydown' || !event.ctrlKey || event.shiftKey || event.altKey) return true;

      const key = event.key.toLowerCase();
      if (key === 'c' && term.hasSelection()) {
        void navigator.clipboard.writeText(term.getSelection());
        term.clearSelection();
        return false;
      }
      // false : xterm n'envoie pas ^V, le navigateur déclenche le collage.
      return key !== 'v';
    });

    let mounted = true;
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
      if (finished) return;

      pending = pending
        .then(() => invoke<void>('write_terminal', { data }))
        .catch(report);
    });

    const resize = term.onResize(({ cols, rows }) => {
      if (finished) return;
      void invoke<void>('resize_terminal', { cols, rows }).catch(report);
    });

    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(element);

    // Démarrage automatique ; les entrées tapées entre-temps attendent dans `pending`.
    const started = invoke<void>('start_terminal', {
      cols: term.cols,
      rows: term.rows,
      output,
    }).then(
      () => {
        if (mounted && !finished) {
          setPhase('actif');
          term.focus();
        }
      },
      err => {
        finished = true;
        if (mounted) setPhase('échec');
        report(err);
      },
    );
    pending = started;

    return () => {
      mounted = false;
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
            className="min-h-0 min-w-0 flex-1 overflow-hidden bg-[#001B26] p-3"
            aria-label="Terminal Matrix"
          />
        </div>
      </div>
    </main>
  );
}
