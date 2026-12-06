// Image de fond de l'application, gardée telle quelle dans IndexedDB (localStorage
// plafonne vers 5 Mo, trop peu pour une photo). Aucune par défaut.
const DATABASE = 'matrix';
const STORE = 'files';
const KEY = 'background-image';

function request<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => { resolve(req.result); db.close(); };
      req.onerror = () => { reject(req.error); db.close(); };
    };
  });
}

let shownUrl: string | null = null;

/**
 * Affiche l'image derrière l'interface : `html` la porte, et les zones `mica-clear`
 * (fond général, barre d'onglets, barre d'état) deviennent transparentes (App.css).
 */
function show(image: Blob | undefined) {
  const root = document.documentElement;
  if (shownUrl) URL.revokeObjectURL(shownUrl);
  shownUrl = image ? URL.createObjectURL(image) : null;
  if (shownUrl) {
    root.style.backgroundImage = `url("${shownUrl}")`;
    root.setAttribute('data-background-image', '');
  } else {
    root.style.removeProperty('background-image');
    root.removeAttribute('data-background-image');
  }
}

/** Image enregistrée, undefined s'il n'y en a pas. */
export function readBackgroundImage(): Promise<Blob | undefined> {
  return request<Blob | undefined>('readonly', store => store.get(KEY));
}

/** Réaffiche l'image enregistrée (démarrage). */
export async function restoreBackgroundImage(): Promise<void> {
  show(await readBackgroundImage());
}

/** Enregistre et affiche une image ; null la retire. */
export async function setBackgroundImage(image: Blob | null): Promise<void> {
  if (image) await request('readwrite', store => store.put(image, KEY));
  else await request('readwrite', store => store.delete(KEY));
  show(image ?? undefined);
}
