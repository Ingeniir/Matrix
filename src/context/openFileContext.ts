import { createContext, type DragEvent } from "react";

export const OpenFileContext = createContext<((path: string) => void) | null>(null);

/** Ouvre les différences d'un fichier du dépôt `root` (`file` relatif) : indexé ou non, ou dans le commit `commit`. */
export const OpenDiffContext = createContext<((root: string, file: string, staged: boolean, commit?: string) => void) | null>(null);

/** Ferme sans confirmation les onglets du fichier `path` ou des fichiers qu'il contient. */
export const CloseFilesContext = createContext<((path: string) => void) | null>(null);

// Type MIME privé : la barre d'onglets n'accepte que les fichiers glissés depuis l'explorateur.
export const FILE_DRAG_TYPE = 'application/x-matrix-path';

export function fileDragProps(path: string) {
  return {
    draggable: true,
    onDragStart: (event: DragEvent) => {
      event.dataTransfer.setData(FILE_DRAG_TYPE, path);
      event.dataTransfer.effectAllowed = 'copy';
    },
  };
}
