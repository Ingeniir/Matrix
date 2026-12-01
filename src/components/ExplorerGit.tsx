import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";

import ExplorerIcon from "../ExplorerIcon";
import { getCurrentGitBranch, getUnstagedFiles } from "../api/git";
import { GitBranch, GitUnstagedFile, GitUnstagedKind } from "../types/git";

type ExplorerGitProps = {
  /** Dossier courant du terminal suivi, dans un dépôt Git. */
  path: string | null;
  /** Change à chaque prompt : relit la branche après un `git checkout` dans le terminal. */
  revision: number;
  onRefresh: () => void;
  /** Classes ajoutées au conteneur, pour le coller aux onglets du dessous. */
  className?: string;
};

// Panneau Git de la barre latérale : statut, indexation et commit du dépôt courant.
export default function ExplorerGit({ path, revision, onRefresh, className = "" }: ExplorerGitProps) {
  const [git, setGit] = useState<GitBranch | null>(null);
  const [files, setFiles] = useState<GitUnstagedFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!path) {
      setGit(null);
      setFiles(null);
      return;
    }
    let active = true;
    getCurrentGitBranch(path).then(
      result => active && setGit(result),
      () => active && setGit(null),
    );
    getUnstagedFiles(path).then(
      result => {
        if (!active) return;
        setError(null);
        setFiles(result);
      },
      err => active && setError(String(err)),
    );
    return () => {
      active = false;
    };
  }, [path, revision]);

  return (
    <section
      id="sidebar-panel-git"
      role="tabpanel"
      aria-label="Git"
      className={`m-2 mr-0 min-h-0 flex-1 overflow-auto rounded-lg border border-slate-700 bg-[#001B26] text-[13px] text-slate-400 ${className}`}
    >
      {/* Reste en haut au défilement, comme l'en-tête de l'explorateur. */}
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-slate-700 bg-[#001B26] px-3 py-2">
        <Icon
          icon={git?.isDetached ? "hugeicons:git-commit" : "hugeicons:git-branch"}
          className="size-4 shrink-0 text-sky-400"
        />
        <h2
          className="truncate font-semibold text-sky-300"
          title={git?.isDetached ? `HEAD détaché sur ${git.branch}` : git?.isUnborn ? "Aucun commit" : undefined}
        >
          {git?.branch ?? "…"}
        </h2>
        {git?.isUnborn && <span className="shrink-0 text-xs text-slate-500">aucun commit</span>}
        <button
          type="button"
          disabled={!path}
          onClick={onRefresh}
          aria-label="Actualiser"
          title="Actualiser"
          className="ml-auto shrink-0 rounded p-1 text-lg text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          <Icon icon="hugeicons:refresh-01" />
        </button>
      </header>

      <div className="p-2 text-slate-200">
        <h3 className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
          Modifications{files && files.length > 0 ? ` (${files.length})` : ""}
        </h3>

        {error !== null ? (
          <p role="alert" className="break-words px-1 py-1 text-red-300">
            Lecture impossible : {error}
          </p>
        ) : files === null ? (
          <p className="px-1 py-1 text-slate-400">Chargement…</p>
        ) : files.length === 0 ? (
          <p className="px-1 py-1 text-slate-400">Aucune modification.</p>
        ) : (
          <GitTreeList nodes={buildTree(files)} />
        )}
      </div>
    </section>
  );
}

type GitTreeNode = {
  name: string;
  /** Chemin relatif à la racine du dépôt : clé stable entre deux rechargements. */
  path: string;
  /** Présent pour un fichier, absent pour un dossier. */
  file?: GitUnstagedFile;
  children: GitTreeNode[];
};

// Chemins « a/b/c.ts » → arbre de dossiers ; dossiers d'abord, puis tri par nom.
function buildTree(files: GitUnstagedFile[]): GitTreeNode[] {
  const root: GitTreeNode = { name: "", path: "", children: [] };
  for (const file of files) {
    let node = root;
    const parts = file.path.split("/");
    parts.forEach((name, i) => {
      // ponytail: recherche linéaire par niveau, une Map si les dépôts sales deviennent énormes.
      let child = node.children.find(c => c.name === name);
      if (!child) {
        child = { name, path: parts.slice(0, i + 1).join("/"), children: [] };
        node.children.push(child);
      }
      if (i === parts.length - 1) child.file = file;
      node = child;
    });
  }
  const sort = (nodes: GitTreeNode[]): GitTreeNode[] =>
    nodes
      .sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name))
      .map(node => ({ ...node, children: sort(node.children) }));
  return sort(root.children);
}

// Lettre et couleur façon VS Code pour chaque état.
const KIND_BADGE: Record<GitUnstagedKind, { letter: string; label: string; color: string }> = {
  untracked: { letter: "U", label: "Non suivi", color: "text-emerald-400" },
  modified: { letter: "M", label: "Modifié", color: "text-amber-300" },
  deleted: { letter: "D", label: "Supprimé", color: "text-red-400" },
  renamed: { letter: "R", label: "Renommé", color: "text-sky-300" },
  typeChanged: { letter: "T", label: "Type modifié", color: "text-violet-300" },
};

function GitTreeList({ nodes }: { nodes: GitTreeNode[] }) {
  return (
    <ul>
      {nodes.map(node => (
        <GitTreeRow key={node.path} node={node} />
      ))}
    </ul>
  );
}

function GitTreeRow({ node }: { node: GitTreeNode }) {
  // Dossiers dépliés par défaut : on veut voir les fichiers modifiés d'emblée.
  const [open, setOpen] = useState(true);

  if (node.file) {
    const badge = KIND_BADGE[node.file.kind];
    return (
      <li
        title={`${node.file.path} — ${badge.label}`}
        className="flex min-w-0 items-center gap-2 rounded py-0.5 pl-5 pr-1 hover:bg-slate-800"
      >
        <ExplorerIcon name={node.name} isDir={false} />
        <span
          className={`min-w-0 flex-1 truncate ${badge.color} ${node.file.kind === "deleted" ? "line-through" : ""}`}
        >
          {node.name}
        </span>
        <div className="flex items-center gap-1">
          <span aria-label={badge.label} className={`shrink-0 text-xs font-semibold ${badge.color}`}>
            {badge.letter}
          </span>
          <button
            type="button"
            title="Indexé le fichier"
            className="opacity-50 hover:opacity-100 transition-all cursor-pointer"
          >
            <Icon icon="hugeicons:add-01" />
          </button>
        </div>
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="flex w-full min-w-0 items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-slate-800"
      >
        <span
          aria-hidden="true"
          className={`flex w-3 shrink-0 items-center justify-center transition-transform duration-300 ease-out motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
        >
          <Icon icon="hugeicons:chevron-right" />
        </span>
        <ExplorerIcon name={node.name} isDir />
        <span className="truncate" title={node.path}>
          {node.name}
        </span>
      </button>

      {open && (
        <div className="ml-2 border-l border-slate-700 pl-3">
          <GitTreeList nodes={node.children} />
        </div>
      )}
    </li>
  );
}
