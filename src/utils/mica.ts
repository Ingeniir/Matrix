import { invoke } from '@tauri-apps/api/core';

const STORAGE_KEY = 'matrix.theme.mica';

/** Fond Mica choisi dans les paramètres (désactivé par défaut). */
export function readMica(): boolean {
  return localStorage.getItem(STORAGE_KEY) === 'true';
}

/**
 * Active ou retire le fond Mica : l'effet natif de la fenêtre, puis les zones marquées
 * `mica-clear` deviennent transparentes (`html[data-mica]`, App.css). Les zones ne
 * s'ouvrent qu'une fois l'effet posé, et se referment avant qu'il ne parte.
 */
export async function applyMica(enabled: boolean): Promise<void> {
  if (!enabled) document.documentElement.removeAttribute('data-mica');
  await invoke<void>('set_window_mica', { enabled });
  if (enabled) document.documentElement.setAttribute('data-mica', '');
  localStorage.setItem(STORAGE_KEY, String(enabled));
}
