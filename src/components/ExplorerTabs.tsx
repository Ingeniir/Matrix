import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";

import ExplorerSidebar from "./ExplorerSidebar";
import { getIsGitRepository } from "../api/git";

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
  // Panneau collé aux onglets : la ligne de séparation est le border-t des onglets.
  const attached = isRepo ? "mb-0 rounded-b-none border-b-0" : "";

  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      {shown === "files" ? (
        <ExplorerSidebar key={cwd ?? ""} cwd={cwd} revision={revision} onRefresh={onRefresh} className={attached} />
      ) : (
        <section
          id="sidebar-panel-git"
          role="tabpanel"
          aria-label="Git"
          className={`m-2 mr-0 min-h-0 flex-1 overflow-auto rounded-lg border border-slate-700 bg-[#001B26] p-3 text-[13px] text-slate-400 ${attached}`}
        >
          Zone Git à venir.
        </section>
      )}

      {isRepo && (
        <div
          role="tablist"
          aria-label="Panneau de la barre latérale"
          className="m-2 mt-0 mr-0 flex gap-1 rounded-b-lg border border-slate-700 bg-[#001B26] p-1 text-[13px]"
        >
          {PANELS.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={shown === id}
              aria-controls={`sidebar-panel-${id}`}
              onClick={() => setPanel(id)}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 font-semibold transition-colors ${
                shown === id ? "bg-slate-800 text-sky-300" : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
              }`}
            >
              <Icon icon={icon} className="size-4 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
