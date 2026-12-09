import { useRef, useState, type ToggleEvent } from "react";
import { Icon } from "@iconify/react";

import { createGitBranch, listGitBranches, switchGitBranch } from "../api/git";
import type { GitBranch } from "../types/git";
import { notify } from "../ui/Toaster";

const MENU_ID = "git-branch-menu";

type GitBranchMenuProps = {
  path: string | null;
  git: GitBranch | null;
  /** Branche changée ou créée : relire l'état Git. */
  onChanged: () => void;
};

// Nom de la branche dans l'en-tête du panneau Git : un clic ouvre la liste des branches
// locales (popover natif ancré au bouton), avec « Nouvelle branche » en bas.
export default function GitBranchMenu({ path, git, onChanged }: GitBranchMenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const [branches, setBranches] = useState<string[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Réponses d'une ouverture précédente ignorées.
  const opening = useRef(0);

  function onToggle(event: ToggleEvent<HTMLDivElement>) {
    if (event.newState !== "open" || !path) return;
    const current = ++opening.current;
    setBranches(null);
    setCreating(false);
    setName("");
    setError(null);
    listGitBranches(path).then(
      list => current === opening.current && setBranches(list),
      err => current === opening.current && setError(String(err)),
    );
  }

  function run(action: Promise<void>, success: string) {
    setBusy(true);
    setError(null);
    action
      .then(() => {
        menu.current?.hidePopover();
        notify.success(success);
        onChanged();
      }, err => setError(String(err)))
      .finally(() => setBusy(false));
  }

  function create() {
    const branch = name.trim();
    if (!path || !branch || busy) return;
    run(createGitBranch(path, branch), `Branche « ${branch} » créée`);
  }

  const item = "flex w-full min-w-0 items-center gap-2 rounded px-2 py-1 text-left hover:bg-slate-800 disabled:opacity-40";

  return (
    <>
      <h2 className="min-w-0">
        <button
          type="button"
          popoverTarget={MENU_ID}
          disabled={!path}
          aria-haspopup="menu"
          aria-label={`Branche ${git?.branch ?? ""} : changer de branche`}
          title={git?.isDetached ? `HEAD détaché sur ${git.branch}` : git?.isUnborn ? "Aucun commit" : "Changer de branche"}
          style={{ anchorName: "--git-branch" }}
          className="flex min-w-0 items-center gap-2 rounded px-1 py-0.5 font-semibold text-sky-300 hover:bg-slate-800"
        >
          <Icon
            icon={git?.isDetached ? "hugeicons:git-commit" : "hugeicons:git-branch"}
            aria-hidden="true"
            className="size-4 shrink-0 text-sky-400"
          />
          <span className="truncate">{git?.branch ?? "…"}</span>
          <Icon icon="hugeicons:arrow-down-01" aria-hidden="true" className="size-3.5 shrink-0 text-slate-400" />
        </button>
      </h2>

      <div
        ref={menu}
        id={MENU_ID}
        popover="auto"
        role="menu"
        aria-label="Branches"
        onToggle={onToggle}
        style={{
          positionAnchor: "--git-branch",
          inset: "auto",
          top: "anchor(bottom)",
          left: "anchor(left)",
          margin: "2px 0 0",
        }}
        className="w-60 rounded-md border border-slate-700 bg-(--matrix-popover) p-1 text-[13px] text-slate-200 shadow-xl"
      >
        <ul className="max-h-64 overflow-y-auto" aria-busy={branches === null}>
          {branches === null && !error && <li className="px-2 py-1 text-slate-500">Chargement…</li>}
          {branches?.length === 0 && <li className="px-2 py-1 text-slate-500">Aucune branche</li>}
          {branches?.map(branch => {
            const current = branch === git?.branch && !git.isDetached;
            return (
              <li key={branch}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  disabled={busy || current}
                  onClick={() => path && run(switchGitBranch(path, branch), `Branche « ${branch} » active`)}
                  className={`${item} ${current ? "text-sky-300 disabled:opacity-100" : ""}`}
                >
                  <Icon icon="hugeicons:git-branch" aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">{branch}</span>
                  {current && <Icon icon="hugeicons:tick-02" aria-hidden="true" className="ml-auto size-3.5 shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>

        {error && (
          <p role="alert" className="break-words px-2 py-1 text-red-300">
            {error}
          </p>
        )}

        <div className="mt-1 border-t border-slate-700 pt-1">
          {creating ? (
            <form
              onSubmit={event => {
                event.preventDefault();
                create();
              }}
              className="flex items-center gap-1"
            >
              <input
                autoFocus
                value={name}
                onChange={event => setName(event.target.value)}
                onKeyDown={event => {
                  // Échap annule la saisie sans fermer le menu.
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setCreating(false);
                  }
                }}
                placeholder="Nom de la branche"
                aria-label="Nom de la nouvelle branche"
                spellCheck={false}
                className="min-w-0 flex-1 rounded border border-slate-600 bg-slate-900 px-2 py-1 text-slate-100 outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={busy || !name.trim()}
                aria-label="Créer la branche"
                title="Créer la branche"
                className="shrink-0 rounded p-1 text-emerald-400 hover:bg-slate-800 disabled:opacity-40"
              >
                <Icon icon={busy ? "hugeicons:loading-03" : "hugeicons:tick-02"} className={`size-4 ${busy ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={() => setCreating(false)}
                aria-label="Annuler"
                title="Annuler"
                className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <Icon icon="hugeicons:cancel-01" className="size-4" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => {
                setName("");
                setError(null);
                setCreating(true);
              }}
              className={item}
            >
              <Icon icon="hugeicons:add-01" aria-hidden="true" className="size-3.5 shrink-0" />
              Nouvelle branche
            </button>
          )}
        </div>
      </div>
    </>
  );
}
