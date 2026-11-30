import { homeDir } from '@tauri-apps/api/path';
import { Fragment, useEffect, useState } from 'react';
import { Icon } from "@iconify/react";

type BottomBarProps = {
  /** Fichier affiché dans l'éditeur, sinon dossier courant du terminal suivi ; null si inconnu ou terminé. */
  path: string | null;
  onNavigate: (path: string) => void;
};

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
export default function BottomBar({ path, onNavigate }: BottomBarProps) {
  const [home, setHome] = useState<string | null>(null);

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

  const crumbs = shown && home ? crumbsOf(shown, home) : [];
  const button = 'flex items-center gap-1 rounded-xl border border-slate-700 h-5 px-2 leading-none hover:text-slate-300 transition-colors font-semibold cursor-pointer';

  return (
    <footer className="flex h-7 shrink-0 items-center bg-slate-900 px-2 pb-1 text-xs text-slate-400 select-none">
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
    </footer>
  );
}
