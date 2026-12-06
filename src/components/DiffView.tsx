import { useEffect, useState } from "react";

import { getGitCommitDiff, getGitFileDiff } from "../api/git";
import type { DiffLine, FileDiff } from "../types/git";
import { EDITOR_FONT_SIZE, EDITOR_FONT_SIZES, useChoiceSetting } from "../utils/settings";
import { EDITOR_FONT } from "./FilePreview";

type DiffViewProps = {
  /** Racine du dépôt. */
  root: string;
  /** Relatif à la racine, séparé par `/`. */
  file: string;
  /** HEAD → index si vrai, sinon index → disque. */
  staged: boolean;
  /** Identifiant complet : différences de ce commit avec son parent (`staged` ignoré). */
  commit?: string;
  /** Change à chaque prompt et après chaque action Git : relit les différences. */
  revision: number;
};

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; diff: FileDiff };

// Fonds teintés et translucides : ils prennent la couleur du thème en dessous.
const ROW: Record<DiffLine["kind"], string> = {
  context: "",
  added: "bg-emerald-500/15",
  removed: "bg-red-500/15",
};
const SIGN: Record<DiffLine["kind"], { char: string; color: string }> = {
  context: { char: " ", color: "" },
  added: { char: "+", color: "text-emerald-400" },
  removed: { char: "-", color: "text-red-400" },
};

// Différences unifiées (sans division) d'un fichier, en lecture seule.
export default function DiffView({ root, file, staged, commit, revision }: DiffViewProps) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [fontSize] = useChoiceSetting(EDITOR_FONT_SIZE, EDITOR_FONT_SIZES, "14");

  useEffect(() => {
    let active = true;
    (commit ? getGitCommitDiff(root, commit, file) : getGitFileDiff(root, file, staged)).then(
      diff => active && setState({ status: "ready", diff }),
      err => active && setState({ status: "error", message: String(err) }),
    );
    return () => {
      active = false;
    };
  }, [root, file, staged, commit, revision]);

  const lines = state.status === "ready" ? state.diff.hunks.flatMap(hunk => hunk.lines) : [];
  const added = lines.filter(line => line.kind === "added").length;
  const removed = lines.filter(line => line.kind === "removed").length;

  return (
    <section aria-label={`Différences : ${file}`} className="flex min-h-0 flex-col bg-(--matrix-panel)">
      <header className="flex shrink-0 items-center gap-3 border-b border-slate-700 px-3 py-1.5 text-xs text-slate-400">
        <span className="min-w-0 truncate text-slate-200" title={file}>{file}</span>
        <span className="shrink-0">{commit ? `commit ${commit.slice(0, 7)}` : staged ? "HEAD → index" : "index → disque"}</span>
        {state.status === "ready" && (
          <span className="ml-auto shrink-0 font-semibold">
            <span className="text-emerald-400">+{added}</span> <span className="text-red-400">−{removed}</span>
          </span>
        )}
      </header>

      {state.status === "loading" && <p className="p-3 text-sm text-slate-400">Calcul des différences…</p>}
      {state.status === "error" && <p role="alert" className="p-3 text-sm text-red-300">{state.message}</p>}
      {state.status === "ready" && (
        <div className="min-h-0 flex-1 overflow-auto" style={{ fontFamily: EDITOR_FONT, fontSize: `${fontSize}px` }}>
          {state.diff.binary && <p className="p-3 text-slate-400">Fichier binaire : différences non affichées.</p>}
          {!state.diff.binary && state.diff.hunks.length === 0 && (
            <p className="p-3 text-slate-400">Aucune différence.</p>
          )}
          {state.diff.hunks.length > 0 && (
            <table className="min-w-full border-collapse leading-[1.43] text-slate-200">
              {state.diff.hunks.map((hunk, h) => (
                <tbody key={h}>
                  <tr className="bg-sky-950/60 text-sky-300">
                    <td colSpan={4} className="whitespace-pre px-3 py-0.5 select-none">{hunk.header}</td>
                  </tr>
                  {hunk.lines.map((line, l) => (
                    <tr key={l} className={ROW[line.kind]}>
                      <td className="w-px select-none px-2 text-right text-slate-500">{line.old ?? ""}</td>
                      <td className="w-px select-none border-r border-slate-700 px-2 text-right text-slate-500">
                        {line.new ?? ""}
                      </td>
                      <td className={`w-px select-none pl-2 ${SIGN[line.kind].color}`}>{SIGN[line.kind].char}</td>
                      <td className="whitespace-pre pr-4 pl-1">{line.text}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          )}
          {state.diff.truncated && (
            <p role="status" className="p-3 text-amber-300">
              Différences tronquées : utilise `git diff` dans le terminal pour la suite.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
