import { useCallback, useSyncExternalStore } from 'react';

/** Masquer dans l'explorateur les entrées cachées (.git, .env, attribut Windows). */
export const HIDE_HIDDEN_FILES = 'matrix.explorer.hideHidden';

/** Colorer et marquer dans l'explorateur les fichiers modifiés selon Git. */
export const GIT_DECORATIONS = 'matrix.explorer.gitDecorations';

/** Exposer le contenu du terminal aux lecteurs d'écran (NVDA, Narrateur…). */
export const SCREEN_READER_MODE = 'matrix.terminal.screenReaderMode';

/** Faire clignoter le curseur du terminal. */
export const CURSOR_BLINK = 'matrix.terminal.cursorBlink';

// Prévenir les composants qui lisent un réglage quand un autre le modifie.
const CHANGE_EVENT = 'matrix-setting-change';

function subscribe(notify: () => void) {
  window.addEventListener(CHANGE_EVENT, notify);
  return () => window.removeEventListener(CHANGE_EVENT, notify);
}

/** Réglage booléen mémorisé dans localStorage, partagé entre composants. */
export function useBooleanSetting(key: string, fallback: boolean) {
  const value = useSyncExternalStore(subscribe, () => {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : stored === 'true';
  });

  const set = useCallback((next: boolean) => {
    localStorage.setItem(key, String(next));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, [key]);

  return [value, set] as const;
}
