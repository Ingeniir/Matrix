import type { GitChangeKind, GitChanges } from '../types/git';

// Lettre et couleur façon VS Code pour chaque état.
export const KIND_BADGE: Record<GitChangeKind, { letter: string; label: string; color: string }> = {
  added: { letter: 'A', label: 'Ajouté', color: 'text-emerald-400' },
  untracked: { letter: 'U', label: 'Non suivi', color: 'text-emerald-400' },
  modified: { letter: 'M', label: 'Modifié', color: 'text-amber-300' },
  deleted: { letter: 'D', label: 'Supprimé', color: 'text-red-400' },
  renamed: { letter: 'R', label: 'Renommé', color: 'text-sky-300' },
  typeChanged: { letter: 'T', label: 'Type modifié', color: 'text-violet-300' },
};

// Un dossier prend la couleur de son changement le plus marquant.
const PRIORITY: GitChangeKind[] = ['untracked', 'added', 'typeChanged', 'renamed', 'deleted', 'modified'];

export type GitDecorations = {
  files: Map<string, GitChangeKind>;
  folders: Map<string, GitChangeKind>;
};

/** Clé de comparaison : séparateurs `/`, sans `/` final, sans casse (Windows). */
export function pathKey(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** État Git de chaque fichier modifié et de chaque dossier qui en contient, par chemin absolu. */
export function buildDecorations({ root, staged, unstaged }: GitChanges): GitDecorations {
  const files = new Map<string, GitChangeKind>();
  const folders = new Map<string, GitChangeKind>();
  const base = pathKey(root);

  // Le dossier de travail prime sur l'index : on décrit ce qui est sur le disque.
  for (const { path, kind } of [...staged, ...unstaged]) {
    files.set(`${base}/${pathKey(path)}`, kind);
  }

  for (const [file, kind] of files) {
    for (let end = file.lastIndexOf('/'); end > base.length; end = file.lastIndexOf('/', end - 1)) {
      const folder = file.slice(0, end);
      const current = folders.get(folder);
      if (current === undefined || PRIORITY.indexOf(kind) > PRIORITY.indexOf(current)) {
        folders.set(folder, kind);
      }
    }
  }

  return { files, folders };
}
