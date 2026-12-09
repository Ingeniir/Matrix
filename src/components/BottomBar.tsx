import { homeDir } from '@tauri-apps/api/path';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Icon } from "@iconify/react";

import { getCurrentGitBranch, initGitRepository } from "../api/git";
import { GitBranch } from "../types/git";
import { notify } from "../ui/Toaster";
import { SHORTCUTS, useShortcutMap, type ShortcutId } from "../utils/shortcuts";

type BottomBarProps = {
  /** Fichier affiché dans l'éditeur, sinon dossier courant du terminal suivi ; null si inconnu ou terminé. */
  path: string | null;
  /** Change à chaque prompt : relit la branche après un `git checkout` dans le terminal. */
  revision: number;
  onNavigate: (path: string) => void;
  /** Où se trouve l'utilisateur : choisit les astuces de raccourcis proposées. */
  context: 'terminal' | 'editor' | null;
};

// Raccourcis proposés en astuce selon l'onglet affiché, puis partout.
const TIPS: Record<'terminal' | 'editor' | 'anywhere', ShortcutId[]> = {
  terminal: ['splitPaneRight', 'splitPaneDown', 'focusPaneLeft', 'swapPaneRight', 'clearTerminal', 'find', 'newTab', 'reopenClosedTab'],
  editor: ['saveFile', 'find', 'triggerCompletion', 'redo', 'newEditorTab', 'toggleSourcePanel'],
  anywhere: ['openSettings', 'nextTab', 'closeTab', 'toggleExplorer', 'toggleExplorerFocus', 'toggleHiddenFiles', 'zoomIn', 'resetZoom'],
};
const TIP_FIRST_MS = 45_000;
const TIP_SHOWN_MS = 8_000;
const random = (min: number, max: number) => min + Math.random() * (max - min);

// Astuce de temps en temps (toutes les 2 à 4 minutes, 8 s à l'écran), jamais un raccourci supprimé.
function ShortcutTip({ context }: { context: BottomBarProps['context'] }) {
  const shortcuts = useShortcutMap();
  const [tip, setTip] = useState<{ label: string; keys: string } | null>(null);
  const [visible, setVisible] = useState(false);
  // Lus au moment d'afficher, sans relancer les minuteries.
  const latest = useRef({ shortcuts, context });
  useEffect(() => {
    latest.current = { shortcuts, context };
  });

  useEffect(() => {
    let timer = window.setTimeout(show, TIP_FIRST_MS);
    function show() {
      const { shortcuts, context } = latest.current;
      const ids = [...(context ? TIPS[context] : []), ...TIPS.anywhere].filter(id => shortcuts[id]);
      const id = ids[Math.floor(Math.random() * ids.length)];
      if (id) {
        setTip({ label: SHORTCUTS.find(shortcut => shortcut.id === id)?.label ?? id, keys: shortcuts[id] });
        setVisible(true);
      }
      timer = window.setTimeout(() => {
        setVisible(false);
        timer = window.setTimeout(show, random(120_000, 240_000));
      }, TIP_SHOWN_MS);
    }
    return () => window.clearTimeout(timer);
  }, []);

  if (!tip) return null;
  return (
    <p
      aria-hidden={!visible}
      className={`flex min-w-0 items-center gap-1.5 truncate transition-opacity duration-500 motion-reduce:transition-none ${visible ? 'opacity-100' : 'opacity-0'}`}
    >
      <Icon icon="hugeicons:idea-01" aria-hidden="true" className="size-3.5 shrink-0 text-amber-300" />
      <span className="truncate">{tip.label}</span>
      <kbd className="shrink-0 rounded border border-slate-700 px-1 font-mono text-[11px] text-slate-300">{tip.keys}</kbd>
    </p>
  );
}

type Crumb = { name: string; path: string };

// Durée de chaque moitié du fondu, alignée sur duration-150.
const FADE_MS = 150;

// Étapes du chemin après le dossier personnel s'il le contient, sinon depuis le lecteur.
// Windows ignore la casse : C:\users\hoare est bien sous C:\Users\hoare.
export function crumbsOf(cwd: string, home: string): Crumb[] {
  const lowerCwd = cwd.toLowerCase();
  const lowerHome = home.toLowerCase().replace(/\\$/, '');
  const under = lowerCwd === lowerHome || lowerCwd.startsWith(`${lowerHome}\\`);

  let path = under ? home.replace(/\\$/, '') : '';
  return (under ? cwd.slice(lowerHome.length) : cwd)
    .split('\\')
    .filter(Boolean)
    .map(name => {
      // Le lecteur seul (« C: ») désigne son dossier courant : viser la racine « C:\ ».
      path = path ? `${path.replace(/\\$/, '')}\\${name}` : `${name}\\`;
      return { name, path };
    });
}

// Barre du bas : fil d'Ariane du fichier ouvert ou du dossier courant, chaque dossier parent ramène le terminal à cet endroit.
export default function BottomBar({ path, revision, onNavigate, context }: BottomBarProps) {
  const [home, setHome] = useState<string | null>(null);
  // undefined : pas encore lu ; null : hors dépôt (bouton d'initialisation).
  const [git, setGit] = useState<GitBranch | null | undefined>(undefined);
  const [initError, setInitError] = useState<string | null>(null);

  function initRepository() {
    if (!path) return;
    const target = path;
    setInitError(null);
    initGitRepository(target)
      .then(() => {
        notify.success("Dépôt Git initialisé");
        return getCurrentGitBranch(target);
      })
      .then(setGit, error => setInitError(String(error)));
  }

  useEffect(() => {
    let active = true;
    homeDir().then(path => active && setHome(path), () => { });
    return () => {
      active = false;
    };
  }, []);

  // Fondu : l'ancien chemin s'efface, puis le nouveau apparaît à sa place.
  const [shown, setShown] = useState(path);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (path === shown) return;
    setVisible(false);
    const timer = setTimeout(() => {
      setShown(path);
      setVisible(true);
    }, FADE_MS);
    return () => clearTimeout(timer);
  }, [path, shown]);

  // Hors dépôt (ou chemin illisible) : null, le bouton « Initialiser Git » remplace la branche.
  useEffect(() => {
    setInitError(null);
    if (!path) {
      setGit(undefined);
      return;
    }
    let active = true;
    getCurrentGitBranch(path).then(
      result => active && setGit(result),
      () => active && setGit(null),
    );
    return () => {
      active = false;
    };
  }, [path, revision]);

  const crumbs = shown && home ? crumbsOf(shown, home) : [];
  const button = 'flex items-center gap-1 rounded-xl border border-slate-700 h-5 px-2 leading-none hover:text-slate-300 transition-colors font-semibold cursor-pointer';

  return (
    <footer className="mica-clear flex h-7 shrink-0 items-center gap-4 bg-slate-900 pl-2 pr-4 pb-1 text-xs text-slate-400 select-none">
      {home && shown && (
        <nav
          aria-label="Chemin du dossier courant"
          className={`flex min-w-0 items-center gap-0.5 overflow-hidden transition-opacity duration-150 motion-reduce:transition-none ${visible ? 'opacity-100' : 'opacity-0'}`}
        >
          <button type="button" className={button} title={home} onClick={() => onNavigate(home)}>
            <Icon icon="hugeicons:home-05" className="size-3.5" />
            <span>Home</span>
          </button>
          {crumbs.map((crumb, index) => (
            <Fragment key={crumb.path}>
              <span aria-hidden="true" className="text-slate-200">
                <Icon icon="hugeicons:chevron-right" className="size-3" />
              </span>
              {index === crumbs.length - 1 ? (
                <span aria-current="location" className="truncate px-1.5 text-slate-200">{crumb.name}</span>
              ) : (
                <button type="button" className={`${button} shrink-0`} title={crumb.path} onClick={() => onNavigate(crumb.path)}>
                  {crumb.name}
                </button>
              )}
            </Fragment>
          ))}
        </nav>
      )}
      <div className="ml-auto flex min-w-0 items-center gap-4">
      <ShortcutTip context={context} />
      {initError && (
        <span role="alert" className="max-w-60 truncate text-red-400" title={initError}>{initError}</span>
      )}
      {git?.branch ? (
        <div
          className="flex max-w-60 shrink-0 items-center gap-1.5 text-slate-300"
          title={git.isDetached ? `HEAD détaché sur ${git.branch}` : git.isUnborn ? `Branche ${git.branch} (aucun commit)` : `Branche ${git.branch}`}
          aria-label={git.isDetached ? `HEAD détaché sur ${git.branch}` : `Branche Git ${git.branch}`}
        >
          <Icon icon={git.isDetached ? 'hugeicons:git-commit' : 'hugeicons:git-branch'} className="size-3.5 shrink-0 text-sky-400" />
          <span className="truncate font-semibold">{git.branch}</span>
        </div>
      ) : git === null && (
        <button type="button" className={`${button} shrink-0`} title="Créer un dépôt Git dans ce dossier" onClick={initRepository}>
          <Icon icon="hugeicons:git-branch" className="size-3.5" />
          <span>Initialiser Git</span>
        </button>
      )}
      </div>
    </footer>
  );
}
