import { useContext, useEffect, useState } from "react";
import { Icon } from "@iconify/react";

import ExplorerIcon from "../ExplorerIcon";
import { getGitCommitFiles, getGitHistory } from "../api/git";
import type { GitChangedFile, LastCommit } from "../types/git";
import { KIND_BADGE } from "../utils/gitDecorations";
import { OpenDiffContext } from "../context/openFileContext";

const RELATIVE = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });

// « il y a 5 minutes », « hier »… à partir de secondes Unix.
function relativeTime(seconds: number): string {
  const delta = seconds - Date.now() / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(delta) >= size) return RELATIVE.format(Math.round(delta / size), unit);
  }
  return "à l'instant";
}

/** Message, puis auteur, date relative et identifiant court d'un commit. */
export function CommitSummary({ commit }: { commit: LastCommit }) {
  const date = new Date(commit.time * 1000);
  const short = commit.id.slice(0, 7);
  return (
    <div className="min-w-0 flex-1" title={`${short} — ${commit.summary}`}>
      <p className="truncate text-slate-200">{commit.summary || short}</p>
      <p className="truncate text-xs text-slate-500">
        {commit.author}
        {" · "}
        <time dateTime={date.toISOString()} title={date.toLocaleString("fr")}>{relativeTime(commit.time)}</time>
        {" · "}
        {short}
      </p>
    </div>
  );
}

type GitHistoryProps = {
  /** Dossier dans le dépôt. */
  path: string;
  /** Racine du dépôt, pour ouvrir les différences. */
  root: string;
  revision: number;
  onBack: () => void;
};

// Historique de la branche courante, à la place du panneau Git ; chaque commit se déroule sur ses fichiers.
export default function GitHistory({ path, root, revision, onBack }: GitHistoryProps) {
  const [commits, setCommits] = useState<LastCommit[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getGitHistory(path).then(
      result => {
        if (!active) return;
        setError(null);
        setCommits(result);
      },
      err => active && setError(String(err)),
    );
    return () => {
      active = false;
    };
  }, [path, revision]);

  return (
    <>
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 px-3 py-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Retour aux modifications"
          title="Retour aux modifications"
          className="shrink-0 cursor-pointer rounded p-1 text-lg text-slate-300 hover:bg-slate-800"
        >
          <Icon icon="hugeicons:arrow-left-01" />
        </button>
        <h2 className="truncate font-semibold text-sky-300">Historique</h2>
        {commits && commits.length > 0 && (
          <span className="shrink-0 text-xs text-slate-500">{commits.length === 200 ? "200 derniers" : commits.length}</span>
        )}
      </header>

      {error !== null && (
        <p role="alert" className="shrink-0 break-words border-b border-slate-700 px-3 py-1 text-red-300">
          {error}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-auto p-2">
        {commits === null ? (
          error === null && <p className="px-1 py-1 text-slate-400">Chargement…</p>
        ) : commits.length === 0 ? (
          <p className="px-1 py-1 text-slate-500">Aucun commit.</p>
        ) : (
          <ul>
            {commits.map(commit => (
              <HistoryRow key={commit.id} commit={commit} path={path} root={root} />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function HistoryRow({ commit, path, root }: { commit: LastCommit; path: string; root: string }) {
  const [open, setOpen] = useState(false);
  // Lus au premier déroulé seulement.
  const [files, setFiles] = useState<GitChangedFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openDiff = useContext(OpenDiffContext);

  function toggle() {
    setOpen(value => !value);
    if (files || error) return;
    getGitCommitFiles(path, commit.id).then(setFiles, err => setError(String(err)));
  }

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded px-1 py-1 text-left hover:bg-slate-800"
      >
        <span
          aria-hidden="true"
          className={`flex w-3 shrink-0 items-center justify-center transition-transform duration-300 ease-out motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
        >
          <Icon icon="hugeicons:chevron-right" />
        </span>
        <CommitSummary commit={commit} />
        {!commit.pushed && (
          <span title="Non poussé" aria-label="Non poussé" className="shrink-0 text-amber-300">
            <Icon icon="hugeicons:upload-01" />
          </span>
        )}
      </button>

      {open && (
        <div className="ml-2.5 border-l border-slate-700 pl-3">
          {error !== null ? (
            <p role="alert" className="py-1 text-red-300">{error}</p>
          ) : files === null ? (
            <p className="py-1 text-slate-400">Chargement…</p>
          ) : files.length === 0 ? (
            <p className="py-1 text-slate-500">Aucun fichier modifié.</p>
          ) : (
            <ul>
              {files.map(file => {
                const badge = KIND_BADGE[file.kind];
                const slash = file.path.lastIndexOf("/");
                return (
                  <li key={file.path}>
                    <button
                      type="button"
                      onClick={() => openDiff?.(root, file.path, false, commit.id)}
                      aria-label={`Voir les différences : ${file.path}`}
                      title={`${file.path} — ${badge.label}`}
                      className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-slate-800"
                    >
                      <ExplorerIcon name={file.path.slice(slash + 1)} isDir={false} />
                      <span className={`min-w-0 truncate ${badge.color} ${file.kind === "deleted" ? "line-through" : ""}`}>
                        {file.path.slice(slash + 1)}
                      </span>
                      {slash > 0 && <span className="min-w-0 flex-1 truncate text-xs text-slate-500">{file.path.slice(0, slash)}</span>}
                      <span aria-hidden="true" className={`ml-auto shrink-0 text-xs font-semibold ${badge.color}`}>
                        {badge.letter}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
