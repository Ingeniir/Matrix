import { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import type { TerminalAgent } from './WorkspaceTabs';

import '@xterm/xterm/css/xterm.css';

import type { Finder } from '../types/find';

import {
  CURSOR_BLINK,
  CURSOR_STYLE,
  CURSOR_STYLES,
  FONT_SIZES,
  FONT_WEIGHTS,
  LETTER_SPACINGS,
  SCREEN_READER_MODE,
  SCROLLBACKS,
  TERMINAL_FONT_FAMILY,
  TERMINAL_FONT_SIZE,
  TERMINAL_FONT_WEIGHT,
  TERMINAL_LETTER_SPACING,
  TERMINAL_SCROLLBACK,
  TERMINAL_SHELL,
  useBooleanSetting,
  useChoiceSetting,
  useTextSetting,
} from '../utils/settings';
import { useShortcutAction } from '../utils/shortcuts';
import { DEFAULT_THEME_ID, useActiveTheme, type MatrixTheme } from '../utils/theme';

// Version Nerd Font : garde les icônes d'oh-my-posh/starship et Terminal-Icons.
const DEFAULT_FONT_FAMILY = '"JetBrainsMono Nerd Font Mono", "JetBrainsMono Nerd Font", "CaskaydiaMono Nerd Font Mono", Consolas, monospace';

// Police de l'utilisateur d'abord ; celle par défaut prend le relais si elle n'est pas installée.
export function fontStack(custom: string) {
  const name = custom.trim();
  return name ? `${name}, ${DEFAULT_FONT_FAMILY}` : DEFAULT_FONT_FAMILY;
}

// Schéma « One Half Dark (modded) » du profil PowerShell de Windows Terminal.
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

/** Couleurs du thème choisi ; les 16 couleurs ANSI restent celles du schéma ci-dessus. */
// Le fond du thème est porté par le conteneur (--matrix-terminal), xterm reste transparent.
function xtermTheme(theme: MatrixTheme) {
  if (theme.id === DEFAULT_THEME_ID) return { ...TERMINAL_THEME, background: '#00000000' };
  const { foreground, cursor, cursorAccent, selection } = theme.variants.dark.terminal;
  return { ...TERMINAL_THEME, background: '#00000000', foreground, cursor, cursorAccent, selectionBackground: selection };
}

type TerminalViewProps = {
  /** Onglet affiché : le terminal est visible. */
  active: boolean;
  /** Volet qui reçoit le clavier quand son onglet s'affiche (un seul par onglet). */
  focused: boolean;
  /** Dossier de départ de la session (lu au montage) ; null = dossier de l'utilisateur. */
  startCwd: string | null;
  onCwd: (cwd: string | null) => void;
  onExit: () => void;
  /** Une commande tourne (Entrée envoyée) ou le prompt est revenu. */
  onBusy: (busy: boolean) => void;
  /** Reçoit au montage de quoi écrire dans PowerShell comme au clavier, null au démontage. */
  registerInput: (send: ((data: string) => void) | null) => void;
  /** Reçoit au montage de quoi chercher dans le terminal, null au démontage. */
  registerFinder: (finder: Finder | null) => void;
  /** Regarde si on entre sur claude ou codex */
  onAgentChange: (agent: TerminalAgent ) => void;
};

// Une session PowerShell par instance, démarrée au montage et fermée au démontage.
// Les rappels ne sont lus qu'au montage : le parent ne passe que des mises à jour
// fonctionnelles (setState(prev => …)), donc une ancienne référence reste correcte.
export default function TerminalView({ active, focused, startCwd, onCwd, onAgentChange, onExit, onBusy, registerInput, registerFinder }: TerminalViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | null>(null);
  const fitter = useRef<FitAddon | null>(null);
  // Prêt au premier prompt, c'est-à-dire une fois le profil (oh-my-posh…) chargé.
  const [ready, setReady] = useState(false);
  const [screenReader] = useBooleanSetting(SCREEN_READER_MODE, false);
  const [cursorBlink] = useBooleanSetting(CURSOR_BLINK, true);
  const [cursorStyle] = useChoiceSetting(CURSOR_STYLE, CURSOR_STYLES, 'bar');
  const [fontFamily] = useTextSetting(TERMINAL_FONT_FAMILY);
  const [fontWeight] = useChoiceSetting(TERMINAL_FONT_WEIGHT, FONT_WEIGHTS, '400');
  const [letterSpacing] = useChoiceSetting(TERMINAL_LETTER_SPACING, LETTER_SPACINGS, '0');
  const [fontSize] = useChoiceSetting(TERMINAL_FONT_SIZE, FONT_SIZES, '14');
  const [scrollback] = useChoiceSetting(TERMINAL_SCROLLBACK, SCROLLBACKS, '1000');
  const theme = useActiveTheme();
  // Lu au montage seulement : changer de terminal ne touche pas aux onglets ouverts.
  const [shell] = useTextSetting(TERMINAL_SHELL);

  useEffect(() => {
    const element = host.current;
    if (!element) return;

    const term = new Terminal({
      cursorBlink,
      cursorStyle,
      fontFamily: fontStack(fontFamily),
      fontWeight,
      letterSpacing: Number(letterSpacing),
      fontSize: Number(fontSize),
      scrollback: Number(scrollback),
      theme: xtermTheme(theme),
      // Fond transparent : la couleur vient du conteneur (--matrix-terminal-panel), réglable en opacité.
      allowTransparency: true,
      screenReaderMode: screenReader,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element);
    // Masqué au lancement quand un fichier est rouvert devant lui : l'observateur l'ajustera.
    if (element.clientWidth > 0) fit.fit();
    terminal.current = term;
    fitter.current = fit;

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
    let id: number | null = null;
    let pending = Promise.resolve();

    function report(err: unknown) {
      if (mounted) term.writeln(`\r\n[Matrix] ${String(err)}`);
    }

    // Signal envoyé par la fonction prompt de PowerShell :
    // Matrix:CWD:<numéro de l’invite>:<chemin>
    const cwdListener = term.onTitleChange(title => {
      if (!mounted) return;

      if (title === 'Matrix:Agent:claude' || title === 'Matrix:Agent:codex') {
        onAgentChange(title === 'Matrix:Agent:claude' ? 'claude' : 'codex');
        return;
      }
      
      const signal = /^Matrix:CWD:\d+:(.*)$/.exec(title);
      if (!mounted || !signal) return;

      setReady(true);
      onBusy(false);
      onCwd(signal[1] || null);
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
      setReady(true);
      term.writeln('\r\n[Matrix] Session terminée.');
      onExit();
    };

    // xterm.js (ou la barre du bas) → PowerShell. Préserver l’ordre des écritures.
    function send(data: string) {
      if (id === null || finished) return;

      // ponytail: « occupé » d'Entrée jusqu'au prompt suivant ; une ligne de continuation
      // (bloc non fermé) passe pour une commande. Lister les processus enfants serait exact.
      if (data.includes('\r')) onBusy(true);

      const session = id;
      pending = pending
        .then(() => invoke<void>('write_terminal', { id: session, data }))
        .catch(report);
    }
    const input = term.onData(send);
    registerInput(send);

    // Recherche dans tout le tampon (historique compris) ; le résultat est sélectionné.
    const search = new SearchAddon();
    term.loadAddon(search);
    registerFinder({
      find(query, backwards, incremental) {
        if (!query) {
          term.clearSelection();
          return true;
        }
        return backwards ? search.findPrevious(query) : search.findNext(query, { incremental });
      },
      focus: () => term.focus(),
    });

    const resize = term.onResize(({ cols, rows }) => {
      if (id === null || finished) return;
      void invoke<void>('resize_terminal', { id, cols, rows }).catch(report);
    });

    // Un onglet caché mesure 0 px : ne pas réduire son PowerShell à 2 colonnes.
    const observer = new ResizeObserver(() => {
      if (element.clientWidth > 0) fit.fit();
    });
    observer.observe(element);

    invoke<number>('start_terminal', { cols: term.cols, rows: term.rows, shell: shell || null, cwd: startCwd, output }).then(
      value => {
        // Onglet fermé pendant le démarrage : arrêter la session aussitôt.
        if (!mounted) {
          void invoke<void>('close_terminal', { id: value });
          return;
        }
        id = value;
        // Les redimensionnements survenus pendant le démarrage ont été ignorés
        // (id inconnu) : aligner PowerShell sur la taille réelle d'xterm.
        void invoke<void>('resize_terminal', { id, cols: term.cols, rows: term.rows }).catch(report);
      },
      err => {
        finished = true;
        report(err);
        if (!mounted) return;
        setReady(true);
        onExit();
      },
    );

    return () => {
      mounted = false;
      registerInput(null);
      registerFinder(null);
      if (id !== null) void invoke<void>('close_terminal', { id }).catch(() => {});
      terminal.current = null;
      observer.disconnect();
      resize.dispose();
      input.dispose();
      cwdListener.dispose();
      term.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- voir le commentaire du composant.
  }, []);

  useEffect(() => {
    if (active && focused) terminal.current?.focus();
  }, [active, focused]);

  // Volet affiché et actif seulement : écran et historique effacés, la ligne du prompt reste.
  useShortcutAction('clearTerminal', () => {
    if (active && focused) terminal.current?.clear();
  });

  // Réglages modifiés dans les paramètres : appliqués à chaud, sans relancer PowerShell.
  // xterm ignore une option réaffectée à la même valeur.
  useEffect(() => {
    const term = terminal.current;
    if (!term) return;
    term.options.screenReaderMode = screenReader;
    term.options.cursorBlink = cursorBlink;
    term.options.cursorStyle = cursorStyle;
    // Réduire l'historique efface aussitôt les lignes les plus anciennes.
    term.options.scrollback = Number(scrollback);
  }, [screenReader, cursorBlink, cursorStyle, scrollback]);

  useEffect(() => {
    if (terminal.current) terminal.current.options.theme = xtermTheme(theme);
  }, [theme]);

  // Nouvelle police, taille, graisse ou espacement = cellule mesurée à nouveau : recalculer
  // colonnes et lignes, sauf onglet caché (0 px) ; le ResizeObserver s'en chargera à son affichage.
  useEffect(() => {
    const options = terminal.current?.options;
    const family = fontStack(fontFamily);
    const spacing = Number(letterSpacing);
    const size = Number(fontSize);
    if (!options) return;
    if (
      options.fontFamily === family
      && options.fontSize === size
      && options.fontWeight === fontWeight
      && options.letterSpacing === spacing
    ) return;
    options.fontFamily = family;
    options.fontSize = size;
    options.fontWeight = fontWeight;
    options.letterSpacing = spacing;
    if (host.current && host.current.clientWidth > 0) fitter.current?.fit();
  }, [fontFamily, fontSize, fontWeight, letterSpacing]);

  return (
    <div
      role="tabpanel"
      aria-label="Terminal"
      aria-busy={!ready}
      className={active ? 'relative grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)] bg-(--matrix-terminal-panel) p-3' : 'hidden'}
    >
      {/* Pas de padding ici : FitAddon mesure ce div sans retirer son padding,
          ce qui donnait des lignes en trop, coupées en bas. */}
      <div ref={host} className="min-h-0 min-w-0 overflow-hidden" />

      {!ready && (
        <div
          role="status"
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-(--matrix-terminal-panel) text-sm text-slate-400"
        >
          <span
            aria-hidden="true"
            className="size-6 animate-spin rounded-full border-2 border-slate-600 border-t-sky-400 motion-reduce:animate-none"
          />
          Chargement du terminal…
        </div>
      )}
    </div>
  );
}
