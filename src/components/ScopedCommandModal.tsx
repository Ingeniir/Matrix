import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { shortcutFromEvent, useShortcut } from '../utils/shortcuts';
import { Icon } from '@iconify/react';
import { Modal } from '../ui/Modal';
import {
  cancelScoped,
  getScopedContext,
  runScoped,
  type ScopedContext,
  type ScopedExit,
  type ScopedOutput,
} from '../api/scopedCommand';
import { FONT_SIZES, TERMINAL_FONT_FAMILY, TERMINAL_FONT_SIZE, useChoiceSetting, useTextSetting } from '../utils/settings';
import { fontStack } from './TerminalView';

type LineKind = 'cmd' | 'stdout' | 'stderr' | 'info';
type Line = { id: number; kind: LineKind; text: string; prompt?: string };

type ScopedCommandModalProps = {
  /** Modal affiché. Le composant reste monté : sortie, historique et commande en cours survivent à la fermeture. */
  open: boolean;
  /** Fichier actif de l'éditeur : fixe le dossier de départ et la limite du projet. */
  filePath: string | null;
  onClose: () => void;
};

const MAX_LINES = 5000;
const MAX_HISTORY = 200;
let lineSeq = 0;

// Couleurs ANSI du schéma du terminal (TerminalView.tsx) : rouge pour stderr, jaune pour les infos.
const KIND_CLASS: Record<Exclude<LineKind, 'cmd'>, string> = {
  stdout: 'text-slate-200',
  stderr: 'text-[#E06C75]',
  info: 'italic text-[#E5C07B]',
};

/** Invite façon PowerShell, relative à la racine du projet : « PS matrix\src-tauri> ». */
function promptFor(ctx: ScopedContext | null, cwd: string) {
  if (!ctx || !cwd) return 'PS >';
  const rootName = ctx.root.split(/[\\/]/).filter(Boolean).pop() ?? ctx.root;
  const rest = cwd.length > ctx.root.length ? cwd.slice(ctx.root.length) : '';
  return `PS ${rootName}${rest}>`;
}

// Ctrl+M depuis l'éditeur : une commande PowerShell ponctuelle, lancée dans le dossier projet
// du fichier ouvert et confinée au dépôt (le backend Rust revérifie tout, voir scoped.rs).
export default function ScopedCommandModal({ open, filePath, onClose }: ScopedCommandModalProps) {
  const [ctx, setCtx] = useState<ScopedContext | null>(null);
  const [cwd, setCwd] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState('');
  const [runId, setRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [toggleKeys] = useShortcut('scopedCommand');

  // Même police et même taille que le terminal (Paramètres > Terminal).
  const [fontFamily] = useTextSetting(TERMINAL_FONT_FAMILY);
  const [fontSize] = useChoiceSetting(TERMINAL_FONT_SIZE, FONT_SIZES, '14');

  const runIdRef = useRef<string | null>(null);
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef(-1);
  const draftRef = useRef('');
  const pendingRef = useRef<Line[]>([]);
  const frameRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const outputRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // Lignes regroupées par frame : un `cargo build` bavard ne provoque pas un rendu par ligne.
  const flush = useCallback(() => {
    frameRef.current = null;
    const batch = pendingRef.current;
    pendingRef.current = [];
    if (batch.length === 0) return;
    setLines(prev => {
      const next = prev.concat(batch);
      return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next;
    });
  }, []);

  const push = useCallback((kind: LineKind, text: string, prompt?: string) => {
    pendingRef.current.push({ id: ++lineSeq, kind, text, prompt });
    if (frameRef.current === null) frameRef.current = requestAnimationFrame(flush);
  }, [flush]);

  const clear = useCallback(() => {
    pendingRef.current = [];
    setLines([]);
  }, []);

  const focusInput = () => requestAnimationFrame(() => inputRef.current?.focus());

  // Événements du backend, écoutés tant que le composant est monté (modal fermé compris).
  useEffect(() => {
    let disposed = false;
    const unlisten: UnlistenFn[] = [];

    (async () => {
      const offOutput = await listen<ScopedOutput>('scoped://output', ({ payload }) => {
        if (payload.runId === runIdRef.current) push(payload.stream, payload.line);
      });
      const offExit = await listen<ScopedExit>('scoped://exit', ({ payload }) => {
        if (payload.runId !== runIdRef.current) return;
        runIdRef.current = null;
        setRunId(null);
        setCwd(payload.cwd);
        if (payload.cancelled) push('info', '^C · commande interrompue');
        else if (payload.code !== null && payload.code !== 0) push('info', `Code de sortie : ${payload.code}`);
        focusInput();
      });
      if (disposed) {
        offOutput();
        offExit();
      } else {
        unlisten.push(offOutput, offExit);
      }
    })();

    return () => {
      disposed = true;
      unlisten.forEach(off => off());
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    };
  }, [push]);

  // Ouverture : contexte du fichier actif. Le dossier courant n'est remis au départ
  // que si aucune commande ne tourne (sinon scoped://exit le fixera).
  useEffect(() => {
    if (!open || !filePath) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    let alive = true;
    setError(null);
    getScopedContext(filePath)
      .then(context => {
        if (!alive) return;
        setCtx(prev => {
          // Autre projet : l'ancien dossier courant n'a plus de sens.
          if (!runIdRef.current && (prev?.root !== context.root || !cwd)) setCwd(context.startDir);
          return context;
        });
      })
      .catch(err => alive && setError(String(err)));
    focusInput();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cwd lu à l'ouverture seulement.
  }, [open, filePath]);

  // Fermeture : Modal ne rend pas le focus, on le rend à l'éditeur.
  useEffect(() => {
    if (!open && returnFocusRef.current) {
      returnFocusRef.current.focus();
      returnFocusRef.current = null;
    }
  }, [open]);

  useLayoutEffect(() => {
    const element = outputRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [lines, open]);

  async function submit() {
    if (!filePath || !ctx || runIdRef.current) return;
    const command = input.trim();
    const prompt = promptFor(ctx, cwd);
    setInput('');
    historyIndexRef.current = -1;
    draftRef.current = '';

    if (!command) {
      push('cmd', '', prompt);
      return;
    }

    const history = historyRef.current;
    if (history[history.length - 1] !== command) {
      history.push(command);
      if (history.length > MAX_HISTORY) history.shift();
    }

    if (/^(cls|clear|clear-host)$/i.test(command)) {
      clear();
      return;
    }
    if (/^exit$/i.test(command)) {
      onClose();
      return;
    }

    pendingRef.current = [];
    setLines([{ id: ++lineSeq, kind: 'cmd', text: command, prompt }]);
    setError(null);
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    runIdRef.current = id;
    setRunId(id);
    try {
      await runScoped({ runId: id, filePath, cwd: cwd || null, command });
    } catch (err) {
      runIdRef.current = null;
      setRunId(null);
      push('stderr', String(err));
    }
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    const key = event.key.toLowerCase();
    const plainCtrl = event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;

    // Échap est géré par Modal ; le raccourci d'ouverture (modifiable) referme.
    if (toggleKeys && shortcutFromEvent(event.nativeEvent) === toggleKeys) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      void submit();
      return;
    }
    if (plainCtrl && key === 'l') {
      event.preventDefault();
      clear();
      return;
    }

    // Comme le terminal : Ctrl+C copie s'il y a une sélection, interrompt sinon.
    if (plainCtrl && key === 'c') {
      const field = event.currentTarget;
      if (field.selectionStart !== field.selectionEnd) return;
      event.preventDefault();
      if (runIdRef.current) {
        void cancelScoped(runIdRef.current);
      } else {
        push('cmd', `${input}^C`, promptFor(ctx, cwd));
        setInput('');
      }
      return;
    }

    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const history = historyRef.current;
      if (history.length === 0) return;
      event.preventDefault();
      let index = historyIndexRef.current;
      if (event.key === 'ArrowUp') {
        if (index === -1) {
          draftRef.current = input;
          index = history.length - 1;
        } else {
          index = Math.max(0, index - 1);
        }
      } else {
        if (index === -1) return;
        index = index + 1 >= history.length ? -1 : index + 1;
      }
      historyIndexRef.current = index;
      setInput(index === -1 ? draftRef.current : history[index]);
    }
  }

  if (!open) return null;
  const prompt = promptFor(ctx, cwd);
  const mono = { fontFamily: fontStack(fontFamily), fontSize: `${Number(fontSize) - 1}px` };

  return (
    <Modal
      labelledBy="scoped-command-title"
      describedBy="scoped-command-hint"
      onClose={onClose}
      className="mt-[12vh] flex max-h-[70vh] w-[min(48rem,92vw)] flex-col self-start overflow-hidden motion-safe:animate-[scoped-pop_140ms_ease-out]"
    >
      <header className="flex items-center gap-2.5 border-b border-slate-700 px-3 py-2 text-xs">
        <h2 id="scoped-command-title" className="shrink-0 font-semibold uppercase tracking-wider text-sky-400">
          Commande
        </h2>
        {/* rtl : la fin du chemin (le dossier courant) reste visible quand il est tronqué. */}
        <span className="min-w-0 flex-1 truncate text-left text-slate-400 [direction:rtl]" title={cwd}>
          {cwd || '…'}
        </span>
        {runId && (
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-sky-950 px-2 py-0.5 text-sky-300">
            <span
              aria-hidden="true"
              className="size-3 animate-spin rounded-full border-2 border-slate-600 border-t-sky-400 motion-reduce:animate-none"
            />
            en cours
          </span>
        )}
        <button
          type="button"
          aria-label="Fermer le terminal express"
          title={toggleKeys ? `Fermer (Échap, ${toggleKeys})` : 'Fermer (Échap)'}
          className="cursor-pointer text-[15px] text-slate-500 transition-colors duration-200 hover:text-slate-200"
          onClick={onClose}
        >
          <Icon icon="hugeicons:cancel-01" />
        </button>
      </header>

      <div
        ref={outputRef}
        role="log"
        aria-live="polite"
        style={mono}
        onMouseUp={() => {
          if (!window.getSelection()?.toString()) inputRef.current?.focus();
        }}
        className="min-h-32 flex-1 select-text overflow-y-auto bg-(--matrix-terminal) px-3 py-2.5 leading-relaxed"
      >
        {lines.length === 0 && !error && (
          <p id="scoped-command-hint" className="font-sans text-xs text-slate-400">
            Limité à <span className="text-slate-200">{ctx?.root ?? '…'}</span>
            {' · '}↑↓ historique · Ctrl+C interrompre · Ctrl+L effacer · Échap fermer
          </p>
        )}
        {lines.map(line =>
          line.kind === 'cmd' ? (
            <div key={line.id} className="whitespace-pre-wrap break-words text-slate-100">
              <span className="text-sky-400">{line.prompt}</span> {line.text}
            </div>
          ) : (
            <div key={line.id} className={`whitespace-pre-wrap break-words ${KIND_CLASS[line.kind]}`}>
              {line.text || '\u00a0'}
            </div>
          ),
        )}
        {error && <div className={`whitespace-pre-wrap ${KIND_CLASS.stderr}`}>{error}</div>}
      </div>

      <label
        style={mono}
        className="flex cursor-text items-center gap-2 border-t border-slate-700 bg-(--matrix-terminal) px-3 py-2 focus-within:border-sky-500"
      >
        <span className="shrink-0 whitespace-nowrap text-sky-400">{prompt}</span>
        <input
          ref={inputRef}
          autoFocus
          aria-label="Commande PowerShell"
          value={input}
          onChange={event => setInput(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={runId ? 'Ctrl+C pour interrompre' : ''}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          className="min-w-0 flex-1 bg-transparent text-slate-100 caret-sky-400 outline-none placeholder:text-slate-500"
        />
      </label>
    </Modal>
  );
}