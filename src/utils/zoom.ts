import { getCurrentWebview } from '@tauri-apps/api/webview';

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2;
export const ZOOM_STEP = 0.1;

const STORAGE_KEY = 'matrix.zoom';
/** Émis avec le nouveau niveau à chaque zoom appliqué (paramètres ou raccourci). */
export const ZOOM_EVENT = 'matrix-zoom';

function clamp(value: number) {
  // Arrondi au pas : 1.1000000001 ne doit pas s'afficher « 110,0000001 % ».
  const rounded = Math.round(value / ZOOM_STEP) * ZOOM_STEP;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(rounded.toFixed(2))));
}

/** Niveau enregistré (1 = 100 %), 1 si absent ou invalide. */
export function readZoom(): number {
  const stored = Number(localStorage.getItem(STORAGE_KEY));
  return Number.isFinite(stored) && stored > 0 ? clamp(stored) : 1;
}

/**
 * Zoom natif du webview (comme Ctrl + dans un navigateur) : xterm et CodeMirror
 * suivent, contrairement à la propriété CSS `zoom` qui fausse leurs mesures.
 */
export async function applyZoom(value: number): Promise<number> {
  const zoom = clamp(value);
  await getCurrentWebview().setZoom(zoom);
  localStorage.setItem(STORAGE_KEY, String(zoom));
  window.dispatchEvent(new CustomEvent(ZOOM_EVENT, { detail: zoom }));
  return zoom;
}
