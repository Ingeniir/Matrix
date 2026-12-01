import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";

import { getCurrentGitBranch } from "../api/git";
import { GitBranch } from "../types/git";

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

  useEffect(() => {
    if (!path) {
      setGit(null);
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
    </section>
  );
}
