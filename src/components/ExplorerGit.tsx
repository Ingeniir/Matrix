import { useContext, useEffect, useState, type DragEvent } from "react";
import { Icon } from "@iconify/react";

import ExplorerIcon from "../ExplorerIcon";
import { commitGit, getCurrentGitBranch, getGitChanges, getLastGitCommit, getUnpushedGitCommits, pullGit, pushGit, pushGitCommit, stageGitPaths, uncommitGit, unstageGitPaths } from "../api/git";
import { Modal } from "../ui/Modal";
import { notify } from "../ui/Toaster";
import GitHistory, { CommitSummary } from "./GitHistory";
import { GitBranch, GitChangedFile, GitChanges, LastCommit } from "../types/git";
import { KIND_BADGE } from "../utils/gitDecorations";
import { OpenDiffContext } from "../context/openFileContext";

type ExplorerGitProps = {
  /** Dossier courant du terminal suivi, dans un dépôt Git. */
  path: string | null;
  /** Change à chaque prompt : relit la branche après un `git checkout` dans le terminal. */
  revision: number;
  onRefresh: () => void;
  /** Classes ajoutées au conteneur, pour le coller aux onglets du dessous. */
  className?: string;
};

// Types MIME privés, un par zone d'origine : chaque zone n'accepte que les chemins de l'autre.
const STAGED_DRAG_TYPE = "application/x-matrix-git-staged";
const UNSTAGED_DRAG_TYPE = "application/x-matrix-git-unstaged";

/** Action d'une ligne : bouton à droite, et aussi exécutée au dépôt dans l'autre zone. */
type RowAction = {
  icon: string;
  label: string;
  /** Bouton à droite du titre de la zone : même action sur toute la liste. */
  allIcon: string;
  allLabel: string;
  run: (paths: string[]) => void;
};

// Panneau Git de la barre latérale : statut, indexation et commit du dépôt courant.
export default function ExplorerGit({ path, revision, onRefresh, className = "" }: ExplorerGitProps) {
  const [git, setGit] = useState<GitBranch | null>(null);
  const [changes, setChanges] = useState<GitChanges | null>(null);
  const [last, setLast] = useState<LastCommit | null>(null);
  // Clic droit sur le dernier commit : l'historique remplace tout le panneau.
  const [history, setHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stageError, setStageError] = useState<string | null>(null);
  const openDiff = useContext(OpenDiffContext);
  // Clic sur un fichier : ses différences, côté index (HEAD → index) ou disque (index → disque).
  const opener = (staged: boolean) => (file: string) => changes && openDiff?.(changes.root, file, staged);

  useEffect(() => {
    if (!path) {
      setGit(null);
      setChanges(null);
      setLast(null);
      return;
    }
    let active = true;
    getCurrentGitBranch(path).then(
      result => active && setGit(result),
      () => active && setGit(null),
    );
    getLastGitCommit(path).then(
      result => active && setLast(result),
      () => active && setLast(null),
    );
    getGitChanges(path).then(
      result => {
        if (!active) return;
        setError(null);
        setChanges(result);
      },
      err => active && setError(String(err)),
    );
    return () => {
      active = false;
    };
  }, [path, revision]);

  // Fichier ou dossier entier ; la révision suivante relit les deux listes.
  function apply(command: typeof stageGitPaths, targets: string[]) {
    if (!path || targets.length === 0) return;
    command(path, targets).then(
      () => {
        setStageError(null);
        onRefresh();
      },
      err => setStageError(String(err)),
    );
  }

  // Pull ou push en cours : un seul échange réseau à la fois.
  const [syncing, setSyncing] = useState<"pull" | "push" | null>(null);

  // `commitId` : pousse jusqu'à ce commit seulement, les plus récents restent locaux.
  function sync(kind: "pull" | "push", commitId?: string) {
    if (!path || syncing) return;
    setSyncing(kind);
    const run = kind === "pull" ? pullGit(path) : commitId ? pushGitCommit(path, commitId) : pushGit(path);
    run
      .then(
        () => {
          setStageError(null);
          notify.success(kind === "pull" ? "Modifications récupérées (pull)" : "Commits poussés (push)");
          onRefresh();
        },
        err => {
          setStageError(String(err));
          notify.error(`${kind === "pull" ? "Pull" : "Push"} impossible : ${err}`);
        },
      )
      .finally(() => setSyncing(null));
  }

  // Annulation en cours : un seul clic pris en compte.
  const [uncommitting, setUncommitting] = useState(false);

  function uncommit() {
    if (!path || uncommitting) return;
    setUncommitting(true);
    uncommitGit(path)
      .then(
        () => {
          setStageError(null);
          notify.info("Dernier commit annulé, modifications conservées");
          onRefresh();
        },
        err => setStageError(String(err)),
      )
      .finally(() => setUncommitting(false));
  }

  // Plusieurs commits à pousser : le modal laisse choisir jusqu'où.
  const [unpushed, setUnpushed] = useState<LastCommit[] | null>(null);

  function pushLast() {
    if (!path || syncing) return;
    getUnpushedGitCommits(path).then(
      list => (list.length > 1 ? setUnpushed(list) : sync("push")),
      err => setStageError(String(err)),
    );
  }

  // Le formulaire de commit n'apparaît que s'il y a quelque chose à committer.
  const hasStaged = (changes?.staged.length ?? 0) > 0;

  return (
    <section
      id="sidebar-panel-git"
      role="tabpanel"
      aria-label="Git"
      className={`m-2 mr-0 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-700 bg-(--matrix-panel) text-[13px] text-slate-400 ${className}`}
    >
      {history && path ? (
        <GitHistory path={path} root={changes?.root ?? path} revision={revision} onBack={() => setHistory(false)} />
      ) : (
      <>
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 px-3 py-2">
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
          disabled={!path || syncing !== null || git?.isUnborn}
          onClick={() => sync("pull")}
          aria-label="Pull"
          aria-busy={syncing === "pull"}
          title="Pull (avance rapide uniquement)"
          className="ml-auto shrink-0 rounded p-1 text-lg text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          <Icon
            icon={syncing === "pull" ? "hugeicons:loading-03" : "hugeicons:download-01"}
            className={syncing === "pull" ? "animate-spin" : undefined}
          />
        </button>
        <button
          type="button"
          disabled={!path || syncing !== null || git?.isUnborn || git?.isDetached}
          onClick={() => sync("push")}
          aria-label="Push"
          aria-busy={syncing === "push"}
          title="Push"
          className="shrink-0 rounded p-1 text-lg text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          <Icon
            icon={syncing === "push" ? "hugeicons:loading-03" : "hugeicons:upload-01"}
            className={syncing === "push" ? "animate-spin" : undefined}
          />
        </button>
        <button
          type="button"
          disabled={!path}
          onClick={onRefresh}
          aria-label="Actualiser"
          title="Actualiser"
          className="shrink-0 rounded p-1 text-lg text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          <Icon icon="hugeicons:refresh-01" />
        </button>
      </header>

      {(error ?? stageError) !== null && (
        <p role="alert" className="shrink-0 break-words border-b border-slate-700 px-3 py-1 text-red-300">
          {error !== null ? `Lecture impossible : ${error}` : stageError}
        </p>
      )}

      {/* Deux moitiés qui défilent chacune : indexés en haut, modifications en bas. */}
      <ChangesZone
        title="Indexés"
        files={changes?.staged ?? null}
        empty="Glisse un fichier ou un dossier ici pour l'indexer."
        dragType={STAGED_DRAG_TYPE}
        acceptType={UNSTAGED_DRAG_TYPE}
        onDropPath={target => apply(stageGitPaths, [target])}
        onOpen={opener(true)}
        action={{
          icon: "hugeicons:minus-sign",
          label: "Retirer de l'index",
          allIcon: "hugeicons:minus-sign-square",
          allLabel: "Tout retirer de l'index",
          run: targets => apply(unstageGitPaths, targets),
        }}
        className="border-b border-slate-700"
      />
      {/* Moitié du bas coupée en deux : modifications, puis formulaire de commit. */}
      <div className="flex min-h-0 flex-1 flex-col">
        <ChangesZone
          title="Modifications"
          files={changes?.unstaged ?? null}
          empty="Aucune modification."
          dragType={UNSTAGED_DRAG_TYPE}
          acceptType={STAGED_DRAG_TYPE}
          onDropPath={target => apply(unstageGitPaths, [target])}
          onOpen={opener(false)}
          action={{
            icon: "hugeicons:add-01",
            label: "Indexer",
            allIcon: "hugeicons:add-square",
            allLabel: "Tout indexer",
            run: targets => apply(stageGitPaths, targets),
          }}
          className={hasStaged ? "border-b border-slate-700" : ""}
        />
        {/* Le formulaire de commit prend la place du dernier commit. */}
        {!hasStaged && last && (
          <LastCommitBar
            commit={last}
            busy={uncommitting}
            pushing={syncing === "push"}
            onUncommit={uncommit}
            onPush={pushLast}
            onOpenHistory={() => setHistory(true)}
          />
        )}
        {unpushed && (
          <UnpushedDialog
            commits={unpushed}
            onClose={() => setUnpushed(null)}
            onPush={id => {
              setUnpushed(null);
              sync("push", id);
            }}
          />
        )}
        {hasStaged && (
          <CommitForm
            path={path}
            onCommitted={() => {
              setStageError(null);
              onRefresh();
            }}
            onError={setStageError}
          />
        )}
      </div>
      </>
      )}
    </section>
  );
}

const ICON_BUTTON =
  "shrink-0 cursor-pointer rounded p-1 text-base text-slate-300 hover:bg-slate-800 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

// Dernier commit sous les modifications : annulation (au survol) et push.
function LastCommitBar({
  commit,
  busy,
  pushing,
  onUncommit,
  onPush,
  onOpenHistory,
}: {
  commit: LastCommit;
  busy: boolean;
  pushing: boolean;
  onUncommit: () => void;
  onPush: () => void;
  onOpenHistory: () => void;
}) {
  return (
    // Clic (gauche ou droit), Entrée ou Espace hors des deux boutons : historique.
    <div
      role="button"
      tabIndex={0}
      aria-label={`Dernier commit : ${commit.summary}. Ouvrir l'historique`}
      title="Ouvrir l'historique"
      onClick={event => {
        if ((event.target as Element).closest("button")) return;
        onOpenHistory();
      }}
      onContextMenu={event => {
        if ((event.target as Element).closest("button")) return;
        event.preventDefault();
        onOpenHistory();
      }}
      onKeyDown={event => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        onOpenHistory();
      }}
      className="group flex shrink-0 cursor-pointer items-center gap-2 border-t border-slate-700 px-3 py-2 outline-none hover:bg-slate-800/60 focus-visible:bg-slate-800"
    >
      <Icon icon="hugeicons:git-commit" className="size-4 shrink-0 text-sky-400" />
      <CommitSummary commit={commit} />
      {!commit.pushed && (
        <button
          type="button"
          disabled={busy}
          onClick={onUncommit}
          aria-busy={busy}
          aria-label="Annuler le commit"
          title="Annuler le commit (les fichiers repassent dans l'index)"
          className={`${ICON_BUTTON} opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100`}
        >
          <Icon icon={busy ? "hugeicons:loading-03" : "hugeicons:arrow-turn-backward"} className={busy ? "animate-spin" : undefined} />
        </button>
      )}
      <button
        type="button"
        disabled={pushing || commit.pushed}
        onClick={onPush}
        aria-busy={pushing}
        aria-label="Push"
        title={commit.pushed ? "Déjà poussé" : "Push"}
        className={ICON_BUTTON}
      >
        <Icon icon={pushing ? "hugeicons:loading-03" : "hugeicons:upload-01"} className={pushing ? "animate-spin" : undefined} />
      </button>
    </div>
  );
}

// Commits non poussés, du plus récent au plus ancien : pousser l'un emporte ceux du dessous.
function UnpushedDialog({
  commits,
  onClose,
  onPush,
}: {
  commits: LastCommit[];
  onClose: () => void;
  onPush: (id: string) => void;
}) {
  // Ligne survolée : elle et celles du dessous partiront ensemble.
  const [hovered, setHovered] = useState<number | null>(null);
  return (
    <Modal labelledBy="unpushed-title" describedBy="unpushed-hint" onClose={onClose} className="flex max-h-[70vh] w-[min(32rem,90vw)] flex-col p-4">
      <h2 id="unpushed-title" className="font-semibold text-slate-100">
        Commits non poussés ({commits.length})
      </h2>
      <p id="unpushed-hint" className="mb-3 text-xs text-slate-400">
        Pousser un commit envoie aussi tous ceux du dessous.
      </p>
      <ul className="min-h-0 overflow-auto" onMouseLeave={() => setHovered(null)}>
        {commits.map((commit, index) => (
          <li
            key={commit.id}
            onMouseEnter={() => setHovered(index)}
            className={`flex items-center gap-2 rounded px-2 py-1.5 ${hovered !== null && index >= hovered ? "bg-sky-950/50" : ""}`}
          >
            <Icon icon="hugeicons:git-commit" className="size-4 shrink-0 text-sky-400" />
            <CommitSummary commit={commit} />
            <button
              type="button"
              onClick={() => onPush(commit.id)}
              onFocus={() => setHovered(index)}
              aria-label={`Pousser jusqu'à ${commit.summary || commit.id.slice(0, 7)}`}
              title={index === commits.length - 1 ? "Pousser ce commit" : `Pousser ce commit et les ${commits.length - 1 - index} du dessous`}
              className={ICON_BUTTON}
            >
              <Icon icon="hugeicons:upload-01" />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={onClose} className="cursor-pointer rounded px-3 py-1 text-slate-300 hover:bg-slate-700">
          Annuler
        </button>
      </div>
    </Modal>
  );
}

// Message (résumé) + description, comme `git commit -m <résumé> -m <description>`.
function CommitForm({
  path,
  onCommitted,
  onError,
}: {
  path: string | null;
  onCommitted: () => void;
  onError: (error: string) => void;
}) {
  const [message, setMessage] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);

  const ready = !!path && message.trim() !== "" && !busy;

  function reset() {
    setMessage("");
    setDescription("");
  }

  function commit() {
    if (!ready || !path) return;
    setBusy(true);
    const body = description.trim();
    commitGit(path, body ? `${message.trim()}\n\n${body}` : message.trim())
      .then(
        () => {
          notify.success(`Commit créé : ${message.trim()}`);
          reset();
          onCommitted();
        },
        err => onError(String(err)),
      )
      .finally(() => setBusy(false));
  }

  return (
    <form
      aria-label="Commit"
      onSubmit={event => {
        event.preventDefault();
        commit();
      }}
      className="flex min-h-0 flex-1 flex-col gap-2 p-2"
    >
      <input
        type="text"
        value={message}
        onChange={event => setMessage(event.target.value)}
        placeholder="Message du commit"
        aria-label="Message du commit"
        className="shrink-0 rounded border border-slate-700 bg-(--matrix-popover) px-2 py-1 text-slate-200 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none bg-transparent"
      />
      <textarea
        value={description}
        onChange={event => setDescription(event.target.value)}
        placeholder="Description (facultative)"
        aria-label="Description du commit"
        className="min-h-0 flex-1 resize-none rounded border border-slate-700 bg-(--matrix-popover) px-2 py-1 text-slate-200 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none bg-transparent"
      />
      <div className="flex shrink-0 justify-end gap-2">
        <button
          type="button"
          onClick={reset}
          disabled={busy || (message === "" && description === "")}
          className="cursor-pointer rounded px-3 py-1 text-slate-300 hover:bg-slate-800 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
        >
          Annuler
        </button>
        <button
          type="submit"
          disabled={!ready}          className="cursor-pointer rounded bg-sky-600 px-3 py-1 font-semibold text-white hover:bg-sky-500 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-sky-600"
        >
          {busy ? "Commit…" : "Commiter"}
        </button>
      </div>
    </form>
  );
}

function ChangesZone({
  title,
  files,
  empty,
  dragType,
  acceptType,
  onDropPath,
  onOpen,
  action,
  className = "",
}: {
  title: string;
  files: GitChangedFile[] | null;
  empty: string;
  /** Type posé sur les lignes glissées depuis cette zone. */
  dragType: string;
  /** Type accepté au dépôt : celui de l'autre zone. */
  acceptType: string;
  onDropPath: (path: string) => void;
  onOpen: (path: string) => void;
  action: RowAction;
  className?: string;
}) {
  const [dragOver, setDragOver] = useState(false);

  return (
    <div
      onDragOver={event => {
        if (!event.dataTransfer.types.includes(acceptType)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDragOver(true);
      }}
      // Ignorer les sorties vers un enfant de la zone.
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={event => {
        setDragOver(false);
        const dropped = event.dataTransfer.getData(acceptType);
        if (!dropped) return;
        event.preventDefault();
        onDropPath(dropped);
      }}
      aria-label={title}
      className={`min-h-0 flex-1 overflow-auto p-2 text-slate-200 transition-colors ${dragOver ? "bg-sky-950/40 outline outline-1 -outline-offset-2 outline-sky-500" : ""} ${className}`}
    >
      <div className="mb-1 flex items-center gap-2 px-1">
        <h3 className="min-w-0 flex-1 truncate text-xs font-semibold uppercase tracking-wide text-slate-400">
          {title}
          {files && files.length > 0 ? ` (${files.length})` : ""}
        </h3>
        <button
          type="button"
          disabled={!files || files.length === 0}
          onClick={() => files && action.run(files.map(file => file.path))}
          aria-label={action.allLabel}
          title={action.allLabel}
          className="shrink-0 cursor-pointer rounded p-0.5 text-base text-slate-300 opacity-60 transition-all hover:bg-slate-800 hover:opacity-100 disabled:cursor-default disabled:opacity-20 disabled:hover:bg-transparent"
        >
          <Icon icon={action.allIcon} />
        </button>
      </div>

      {files === null ? (
        <p className="px-1 py-1 text-slate-400">Chargement…</p>
      ) : files.length === 0 ? (
        <p className="px-1 py-1 text-slate-500">{empty}</p>
      ) : (
        <GitTreeList nodes={buildTree(files)} dragType={dragType} action={action} onOpen={onOpen} />
      )}
    </div>
  );
}

type GitTreeNode = {
  name: string;
  /** Chemin relatif à la racine du dépôt : clé stable entre deux rechargements. */
  path: string;
  /** Présent pour un fichier, absent pour un dossier. */
  file?: GitChangedFile;
  children: GitTreeNode[];
};

// Chemins « a/b/c.ts » → arbre de dossiers ; dossiers d'abord, puis tri par nom.
function buildTree(files: GitChangedFile[]): GitTreeNode[] {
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


function dragProps(path: string, dragType: string) {
  return {
    draggable: true,
    onDragStart: (event: DragEvent) => {
      event.dataTransfer.setData(dragType, path);
      event.dataTransfer.effectAllowed = "move";
    },
  };
}

type GitTreeProps = { dragType: string; action: RowAction; onOpen: (path: string) => void };

function GitTreeList({ nodes, ...props }: GitTreeProps & { nodes: GitTreeNode[] }) {
  return (
    <ul>
      {nodes.map(node => (
        <GitTreeRow key={node.path} node={node} {...props} />
      ))}
    </ul>
  );
}

function GitTreeRow({ node, dragType, action, onOpen }: GitTreeProps & { node: GitTreeNode }) {
  // Dossiers dépliés par défaut : on veut voir les fichiers modifiés d'emblée.
  const [open, setOpen] = useState(true);

  if (node.file) {
    const badge = KIND_BADGE[node.file.kind];
    return (
      <li
        {...dragProps(node.path, dragType)}
        title={`${node.file.path} — ${badge.label}`}
        className="group flex min-w-0 items-center gap-2 rounded py-0.5 pl-5 pr-1 hover:bg-slate-800"
      >
        <ExplorerIcon name={node.name} isDir={false} />
        <button
          type="button"
          onClick={() => onOpen(node.path)}
          aria-label={`Voir les différences : ${node.path}`}
          className={`min-w-0 flex-1 cursor-pointer truncate text-left ${badge.color} ${node.file.kind === "deleted" ? "line-through" : ""}`}
        >
          {node.name}
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <span aria-label={badge.label} className={`text-xs font-semibold ${badge.color}`}>
            {badge.letter}
          </span>
          <button
            type="button"
            onClick={() => action.run([node.path])}
            aria-label={`${action.label} : ${node.path}`}
            title={action.label}
            className="cursor-pointer opacity-50 transition-all hover:opacity-100"
          >
            <Icon icon={action.icon} />
          </button>
        </div>
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        {...dragProps(node.path, dragType)}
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
          <GitTreeList nodes={node.children} dragType={dragType} action={action} onOpen={onOpen} />
        </div>
      )}
    </li>
  );
}
