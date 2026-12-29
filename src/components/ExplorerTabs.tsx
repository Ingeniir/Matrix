import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";

import ExplorerGit from "./ExplorerGit";
import ExplorerSidebar from "./ExplorerSidebar";
import OutlinePanel from "./OutlinePanel";
import { getIsGitRepository } from "../api/git";
import { useShortcutAction } from "../utils/shortcuts";

type ExplorerTabsProps = {
  cwd: string | null;
  revision: number;
  onRefresh: () => void;
};

type Panel = "files" | "outline" | "git";

const PANELS: { id: Panel; label: string; icon: string }[] = [
  { id: "files", label: "Fichiers", icon: "hugeicons:folder-01" },
  { id: "outline", label: "Plan", icon: "hugeicons:list-tree" },
  { id: "git", label: "Git", icon: "hugeicons:git-branch" },
];

// Barre latérale : explorateur et plan du fichier affiché, plus un onglet Git quand le dossier courant est dans un dépôt.
export default function ExplorerTabs({ cwd, revision, onRefresh }: ExplorerTabsProps) {
  const [panel, setPanel] = useState<Panel>("files");
  const [isRepo, setIsRepo] = useState(false);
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

  const shown = panel === "git" && !isRepo ? "files" : panel;
  // Panneau collé aux onglets : la ligne de séparation est le border-t des onglets.
  const attached = "mb-0 rounded-b-none border-b-0";

  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      {shown === "files" ? (
        <ExplorerSidebar key={cwd ?? ""} cwd={cwd} revision={revision} onRefresh={onRefresh} className={attached} />
      ) : shown === "outline" ? (
        <OutlinePanel className={attached} />
      ) : (
        <ExplorerGit path={cwd} revision={revision} onRefresh={onRefresh} className={attached} />
      )}

      <div
        role="tablist"
        aria-label="Panneau de la barre latérale"
        className="m-2 mt-0 mr-0 flex gap-1 rounded-b-lg border border-slate-700 bg-(--matrix-panel) p-1 text-[13px]"
      >
        {PANELS.filter(({ id }) => id !== "git" || isRepo).map(({ id, label, icon }) => (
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
    </div>
  );
}
