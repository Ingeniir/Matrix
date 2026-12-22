import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";

import ExplorerGit from "./ExplorerGit";
import ExplorerSidebar from "./ExplorerSidebar";
import CloneRepositoryModal from "./CloneRepositoryModal";
import { getIsGitRepository } from "../api/git";
import { useShortcutAction } from "../utils/shortcuts";

type ExplorerTabsProps = {
  cwd: string | null;
  revision: number;
  onRefresh: () => void;
};

type Panel = "files" | "git";

const PANELS: { id: Panel; label: string; icon: string }[] = [
  { id: "files", label: "Fichiers", icon: "hugeicons:folder-01" },
  { id: "git", label: "Git", icon: "hugeicons:git-branch" },
];

// Barre latérale : explorateur, plus un onglet Git quand le dossier courant est dans un dépôt.
export default function ExplorerTabs({ cwd, revision, onRefresh }: ExplorerTabsProps) {
  const [panel, setPanel] = useState<Panel>("files");
  const [isRepo, setIsRepo] = useState(false);
  const [cloneParent, setCloneParent] = useState<string | null>(null);
  // Bascule Fichiers ↔ Git ; hors d'un dépôt, l'onglet Git n'existe pas et rien ne change.
  useShortcutAction("toggleSourcePanel", () => {
    if (isRepo) setPanel(current => (current === "git" ? "files" : "git"));
  });

  // Relu à chaque prompt : un `git init` ou un `cd` hors du dépôt dans le terminal est suivi.
  useEffect(() => {
    if (!cwd) {
      setIsRepo(false);
      return;
    }
    let active = true;
    getIsGitRepository(cwd).then(
      result => active && setIsRepo(result),
      () => active && setIsRepo(false),
    );
    return () => {
      active = false;
    };
  }, [cwd, revision]);

  const shown = isRepo ? panel : "files";
  // Panneau collé à ce qui le suit (barre de clonage, onglets) : la séparation est leur border-t.
  const attached = "mb-0 rounded-b-none border-b-0";

  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      {shown === "files" ? (
        <>
          <ExplorerSidebar key={cwd ?? ""} cwd={cwd} revision={revision} onRefresh={onRefresh} className={attached} />
          {/* Au-dessus des onglets dans un dépôt, sinon termine la barre latérale. */}
          <div
            className={`ml-2 shrink-0 border border-slate-700 bg-(--matrix-panel) p-1 text-[13px] ${isRepo ? "border-b-0" : "mb-2 rounded-b-lg"}`}
          >
            <button
              type="button"
              disabled={!cwd}
              onClick={() => setCloneParent(cwd)}
              title={cwd ? `Cloner un dépôt dans ${cwd}` : "Aucun dossier"}
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1 font-semibold text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-200 disabled:cursor-default disabled:opacity-40"
            >
              <Icon icon="hugeicons:download-01" aria-hidden="true" className="size-4 shrink-0" />
              <span className="truncate">Cloner un dépôt</span>
            </button>
          </div>
        </>
      ) : (
        <ExplorerGit path={cwd} revision={revision} onRefresh={onRefresh} className={attached} />
      )}

      {isRepo && (
        <div
          role="tablist"
          aria-label="Panneau de la barre latérale"
          className="m-2 mt-0 mr-0 flex gap-1 rounded-b-lg border border-slate-700 bg-(--matrix-panel) p-1 text-[13px]"
        >
          {PANELS.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={shown === id}
              aria-controls={`sidebar-panel-${id}`}
              onClick={() => setPanel(id)}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 font-semibold transition-colors ${shown === id ? "bg-slate-800 text-sky-300" : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                }`}
            >
              <Icon icon={icon} className="size-4 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
      )}

      {cloneParent && (
        <CloneRepositoryModal
          parent={cloneParent}
          onCloned={onRefresh}
          onClose={() => setCloneParent(null)}
        />
      )}
    </div>
  );
}
