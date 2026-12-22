import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { revealItemInDir } from '@tauri-apps/plugin-opener';

import ExplorerIcon from '../ExplorerIcon';
import CloneRepositoryModal from './CloneRepositoryModal';
import { Icon } from "@iconify/react";
import { CloseFilesContext, OpenFileContext, fileDragProps } from '../context/openFileContext';
import type { ExplorerEntry, SearchOutcome } from '../types/explorer';
import { ButtonContextMenu, type MenuAction } from '../ui/ButtonContextMenu';
import { notify } from '../ui/Toaster';
import { FAVORITE_FOLDER, GIT_DECORATIONS, HIDE_HIDDEN_FILES, samePath, useBooleanSetting, useTextSetting } from '../utils/settings';
import { KIND_BADGE, buildDecorations, pathKey, type GitDecorations } from '../utils/gitDecorations';
import { getGitChanges } from '../api/git';

type ExplorerSidebarProps = {
  cwd: string | null;
  revision: number;
  onRefresh: () => void;
  /** Classes ajoutées au conteneur, pour le coller aux onglets du dessous. */
  className?: string;
};

// Chaque liste montée se recharge quand la révision change ; `refresh` la fait avancer.
// Un dossier fermé n’a pas de DirectoryList montée.
const RefreshContext = createContext({ revision: 0, refresh: () => { } });

// État Git des entrées, null hors dépôt ou si les décorations sont désactivées.
const GitDecorationsContext = createContext<GitDecorations | null>(null);

export default function ExplorerSidebar({
  cwd,
  revision,
  onRefresh,
  className = "",
}: ExplorerSidebarProps) {
  const folderName = cwd?.split(/[\\/]/).filter(Boolean).pop();
  const [creating, setCreating] = useState<NewEntryKind | null>(null);
  // null : recherche fermée.
  const [search, setSearch] = useState<string | null>(null);
  const query = search?.trim() ?? '';
  const [cloning, setCloning] = useState(false);

  // Un seul appel Git par révision pour tout l'arbre ; hors dépôt, l'appel échoue : pas de décoration.
  const [showGit] = useBooleanSetting(GIT_DECORATIONS, true);
  const [decorations, setDecorations] = useState<GitDecorations | null>(null);
  useEffect(() => {
    if (!cwd || !showGit) {
      setDecorations(null);
      return;
    }
    let active = true;
    getGitChanges(cwd).then(
      changes => { if (active) setDecorations(buildDecorations(changes)); },
      () => { if (active) setDecorations(null); },
    );
    return () => { active = false; };
  }, [cwd, revision, showGit]);

  // Dossier des nouveaux onglets de terminal (paramètres) : étoile à côté du nom.
  const [favoriteFolder, setFavoriteFolder] = useTextSetting(FAVORITE_FOLDER);
  const isFavorite = !!cwd && !!favoriteFolder && samePath(cwd, favoriteFolder);

  const toolButton = 'rounded p-1 text-lg text-slate-300 hover:bg-slate-800 disabled:opacity-40';

  // Clic droit hors d'une entrée : actions sur le dossier courant.
  // Le menu d'une entrée a la priorité (Radix ignore un clic droit déjà traité).
  const backgroundActions: MenuAction[] = cwd
    ? [
        { type: 'item', label: 'Nouveau fichier', onSelect: () => setCreating('file') },
        { type: 'item', label: 'Nouveau dossier', onSelect: () => setCreating('dir') },
        { type: 'separator' },
        {
          type: 'item',
          label: "Afficher dans l'explorateur",
          onSelect: () => {
            revealItemInDir(cwd).catch(err => notify.error(`Affichage impossible : ${err}`));
          },
        },
        {
          type: 'item',
          label: 'Copier le chemin',
          onSelect: () => {
            navigator.clipboard
              .writeText(cwd)
              .then(() => notify.info('Chemin copié dans le presse-papiers'))
              .catch(err => notify.error(`Copie impossible : ${err}`));
          },
        },
        {
          type: 'item',
          label: isFavorite ? 'Retirer le dossier favori' : 'Définir comme dossier favori',
          onSelect: () => setFavoriteFolder(isFavorite ? '' : cwd),
        },
        { type: 'separator' },
        { type: 'item', label: 'Rechercher', onSelect: () => setSearch('') },
        { type: 'item', label: 'Actualiser', onSelect: onRefresh },
      ]
    : [];

  return (
    <>
    <ButtonContextMenu actions={backgroundActions}>
      <aside
        id="sidebar-panel-files"
        aria-label="Explorateur de fichiers"
        className={`m-2 mr-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-auto rounded-lg border border-slate-700 bg-(--matrix-panel) p-3 font-['Segoe_UI_Variable_Text','Segoe_UI',system-ui,sans-serif] text-[13px] text-slate-200 ${className}`}
      >
        {/* Reste en haut au défilement ; le fond masque les entrées qui passent dessous.
            -top-3 compense le p-3 de l'aside, à partir duquel Chromium mesure `top`. */}
        <div className="sticky -top-3 z-10 -mx-3 -mt-3 mb-3 border-b border-slate-700 bg-(--matrix-panel) px-3 pt-3 pb-1">
          <div className="flex items-center justify-between gap-2">
            {/* Nom du dossier courant (après le dernier \) ; « C:\ » donne « C: ». */}
            <h2 className="flex min-w-0 items-center gap-2 font-semibold text-sky-300">
              {folderName && <ExplorerIcon name={folderName} isDir />}
              <span className="truncate">{folderName ?? 'Aucun dossier'}</span>
            {isFavorite && (
              <Icon icon="hugeicons:star" role="img" aria-label="Dossier favori" className="shrink-0 text-amber-300" />
            )}
            </h2>

            <div className="flex shrink-0 items-center">
              <button
                type="button"
                disabled={!cwd}
                onClick={() => setSearch(value => (value === null ? '' : null))}
                aria-label="Rechercher"
                aria-pressed={search !== null}
                title="Rechercher"
                className={`${toolButton} ${search !== null ? 'bg-slate-800 text-sky-300' : ''}`}
              >
                <Icon icon="hugeicons:search-01" />
              </button>

              <button
                type="button"
                disabled={!cwd}
                onMouseDown={event => event.preventDefault()}
                onClick={() => setCreating('file')}
                aria-label="Nouveau fichier"
                title="Nouveau fichier"
                className={toolButton}
              >
                <Icon icon="hugeicons:file-add" />
              </button>

              <button
                type="button"
                disabled={!cwd}
                onMouseDown={event => event.preventDefault()}
                onClick={() => setCreating('dir')}
                aria-label="Nouveau dossier"
                title="Nouveau dossier"
                className={toolButton}
              >
                <Icon icon="hugeicons:folder-add" />
              </button>

              <button
                type="button"
                disabled={!cwd}
                onClick={onRefresh}
                aria-label="Actualiser"
                title="Actualiser"
                className={toolButton}
              >
                <Icon icon="hugeicons:refresh-01" />
              </button>
            </div>
          </div>

          {search !== null && (
            <div className="mt-1 flex items-center gap-2 rounded bg-slate-800 px-2 py-1">
              <Icon icon="hugeicons:search-01" aria-hidden="true" className="shrink-0 text-slate-400" />
              <input
                autoFocus
                type="search"
                value={search}
                onChange={event => setSearch(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Escape') setSearch(null);
                }}
                placeholder="Rechercher dans l'arborescence"
                aria-label="Rechercher un fichier ou un dossier par nom"
                spellCheck={false}
                className="min-w-0 flex-1 border-none bg-transparent text-slate-100 outline-none placeholder:text-slate-500"
              />
            </div>
          )}
        </div>

        {cwd && creating && (
          <NewEntryRow
            key={creating}
            kind={creating}
            parent={cwd}
            onDone={() => setCreating(null)}
            onCreated={onRefresh}
          />
        )}

        <RefreshContext.Provider value={{ revision, refresh: onRefresh }}>
          <GitDecorationsContext.Provider value={decorations}>
            {/* L'arbre reste monté pendant la recherche : ses dossiers dépliés sont conservés. */}
            <div className={query ? 'hidden' : undefined}>
              {cwd && <DirectoryList key={cwd} path={cwd} />}
            </div>

            {cwd && query && <SearchResults root={cwd} query={query} />}
          </GitDecorationsContext.Provider>
        </RefreshContext.Provider>

        {/* En bas du panneau (mt-auto), visible au défilement ; -bottom-3 compense le p-3. */}
        <div className="sticky -bottom-3 z-10 -mx-3 -mb-3 mt-auto border-t border-slate-700 bg-(--matrix-panel) p-1">
          <button
            type="button"
            disabled={!cwd}
            onClick={() => setCloning(true)}
            title={cwd ? `Cloner un dépôt dans ${cwd}` : 'Aucun dossier'}
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1 font-semibold text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-200 disabled:cursor-default disabled:opacity-40"
          >
            <Icon icon="hugeicons:download-01" aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate">Cloner un dépôt</span>
          </button>
        </div>
      </aside>
    </ButtonContextMenu>

    {cwd && cloning && (
      <CloneRepositoryModal parent={cwd} onCloned={onRefresh} onClose={() => setCloning(false)} />
    )}
    </>
  );
}

type NewEntryKind = 'file' | 'dir';

export function joinPath(parent: string, name: string) {
  return `${parent.replace(/[\\/]+$/, '')}\\${name}`;
}

// Un fichier créé s'ouvre dans l'éditeur.
function NewEntryRow({
  kind,
  parent,
  onDone,
  onCreated,
}: {
  kind: NewEntryKind;
  parent: string;
  onDone: () => void;
  onCreated: () => void;
}) {
  const openFile = useContext(OpenFileContext);

  return (
    <NameInputRow
      isDir={kind === 'dir'}
      placeholder={kind === 'file' ? 'Nouveau fichier' : 'Nouveau dossier'}
      label={kind === 'file' ? 'Nom du nouveau fichier' : 'Nom du nouveau dossier'}
      onDone={onDone}
      onSubmit={async name => {
        await invoke<void>(kind === 'file' ? 'create_project_file' : 'create_project_directory', {
          parent,
          name,
        });
        notify.success(`${kind === 'file' ? 'Fichier' : 'Dossier'} « ${name} » créé`);
        onCreated();
        if (kind === 'file') openFile?.(joinPath(parent, name));
      }}
    />
  );
}

// Saisie de nom en ligne façon VS Code : Entrée ou perte du focus valide,
// Échap (ou un nom vide ou inchangé) annule. Une erreur garde la saisie ouverte.
function NameInputRow({
  initial = '',
  isDir,
  placeholder,
  label,
  onSubmit,
  onDone,
}: {
  initial?: string;
  isDir: boolean;
  placeholder: string;
  label: string;
  onSubmit: (name: string) => Promise<void>;
  onDone: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();

      if (initial) {
        const dot = isDir ? -1 : initial.lastIndexOf('.');
        input.setSelectionRange(0, dot > 0 ? dot : initial.length);
      }
    });
    return () => cancelAnimationFrame(id);
  }, []);

  async function submit() {
    if (busy) return;
    if (name.trim() === '' || name === initial) {
      onDone();
      return;
    }

    setBusy(true);
    try {
      await onSubmit(name);
      onDone();
    } catch (err) {
      setError(String(err));
      setBusy(false);
    }
  }

  return (
    <div className="mb-1">
      <div className="flex min-w-0 items-center gap-2 rounded bg-slate-800 py-0.5 pl-5 pr-1">
        <ExplorerIcon name={name || (isDir ? 'dossier' : 'fichier')} isDir={isDir} />
        <input
          ref={inputRef}
          value={name}
          disabled={busy}
          placeholder={placeholder}
          onChange={event => {
            setName(event.target.value);
            setError(null);
          }}
          onKeyDown={event => {
            if (event.key === 'Enter') void submit();
            if (event.key === 'Escape') onDone();
          }}
          // Une erreur affichée garde la saisie ouverte pour corriger le nom.
          onBlur={() => {
            if (error === null) void submit();
          }}
          aria-label={label}
          aria-invalid={error !== null}
          spellCheck={false}
          className="min-w-0 flex-1 border-none bg-transparent text-slate-100 outline-none"
        />
      </div>

      {error && (
        <p role="alert" className="break-words py-1 pl-5 text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

function DirectoryList({ path }: { path: string }) {
  const { revision } = useContext(RefreshContext);
  const [entries, setEntries] = useState<ExplorerEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hideHidden] = useBooleanSetting(HIDE_HIDDEN_FILES, false);

  useEffect(() => {
    let active = true;

    invoke<ExplorerEntry[]>('list_project_entries', { path })
      .then(result => {
        if (!active) return;

        setError(null);
        setEntries(result);
      })
      .catch(err => {
        if (active) setError(String(err));
      });

    // Ignorer une ancienne réponse si le dossier a changé ou a été replié.
    return () => {
      active = false;
    };
  }, [path, revision]);

  if (error !== null) {
    return (
      <p role="alert" className="break-words py-1 text-red-300">
        Lecture impossible : {error}
      </p>
    );
  }

  if (entries === null) {
    return <p className="py-1 text-slate-400">Chargement…</p>;
  }

  if (entries.length === 0) {
    return <p className="py-1 text-slate-400">Dossier vide.</p>;
  }

  const visible = hideHidden ? entries.filter(entry => !entry.hidden) : entries;
  if (visible.length === 0) {
    return <p className="py-1 text-slate-400">Ce dossier ne contient que des fichiers cachés.</p>;
  }

  return (
    <ul>
      {visible.map(entry => (
        <EntryRow key={entry.name} entry={entry} parent={path} />
      ))}
    </ul>
  );
}

function EntryRow({
  entry,
  parent,
}: {
  entry: ExplorerEntry;
  parent: string;
}) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [creating, setCreating] = useState<NewEntryKind | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const openFile = useContext(OpenFileContext);
  const closeFiles = useContext(CloseFilesContext);
  const decorations = useContext(GitDecorationsContext);
  const { refresh } = useContext(RefreshContext);

  const childPath = joinPath(parent, entry.name);

  if (renaming) {
    return (
      <li>
        <NameInputRow
          initial={entry.name}
          isDir={entry.isDir}
          placeholder="Nouveau nom"
          label={`Renommer ${entry.name}`}
          onDone={() => setRenaming(false)}
          onSubmit={async name => {
            await invoke<void>('rename_project_entry', { parent, from: entry.name, to: name });
            notify.success(`« ${entry.name} » renommé en « ${name} »`);
            refresh();
          }}
        />
      </li>
    );
  }

  // Créer dans un dossier le déplie pour afficher la saisie à l'intérieur.
  const create = (kind: NewEntryKind) => {
    setOpen(true);
    setCreating(kind);
  };

  const actions: MenuAction[] = [
    ...(entry.isDir
      ? ([
          { type: 'item', label: 'Nouveau fichier', onSelect: () => create('file') },
          { type: 'item', label: 'Nouveau dossier', onSelect: () => create('dir') },
          { type: 'separator' },
        ] as const)
      : // « Ouvrir » vise l'éditeur : réservé aux fichiers.
        ([{ type: 'item', label: 'Ouvrir', onSelect: () => openFile?.(childPath) }] as const)),
    {
      type: 'item',
      label: "Afficher dans l'explorateur",
      onSelect: () => {
        setActionError(null);
        revealItemInDir(childPath).catch(err => setActionError(`Affichage impossible : ${err}`));
      },
    },
    {
      type: 'item',
      label: 'Copier le chemin',
      onSelect: () => {
        setActionError(null);
        navigator.clipboard
          .writeText(childPath)
          .then(() => notify.info('Chemin copié dans le presse-papiers'))
          .catch(err => setActionError(`Copie impossible : ${err}`));
      },
    },
    { type: 'separator' },
    { type: 'item', label: 'Renommer', shortcut: 'F2', onSelect: () => setRenaming(true) },
    { type: 'separator' },
    {
      type: 'item',
      label: confirmingDelete ? 'Confirmer la suppression' : 'Supprimer',
      danger: true,
      // Premier clic : le menu reste ouvert et demande confirmation.
      // Second clic : ferme les onglets concernés (évite qu'une sauvegarde auto
      // ne recrée le fichier) puis supprime.
      onSelect: event => {
        if (!confirmingDelete) {
          event.preventDefault();
          setConfirmingDelete(true);
          return;
        }
        setActionError(null);
        closeFiles?.(childPath);
        invoke<void>('delete_project_entry', { path: childPath })
          .then(() => {
            notify.success(`« ${entry.name} » supprimé`);
            refresh();
          })
          .catch(err => setActionError(String(err)));
      },
    },
  ];
  const actionAlert = actionError && (
    <p role="alert" className="break-words py-1 pl-5 text-xs text-red-300">
      {actionError}
    </p>
  );
  // F2 comme dans VS Code, quand la ligne a le focus.
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'F2') setRenaming(true);
  };
  // Fond gardé pendant que le menu de la ligne est ouvert.
  const rowClass = 'flex w-full min-w-0 items-center gap-2 rounded py-0.5 text-left hover:bg-slate-800 data-[state=open]:bg-slate-800';

  // Façon VS Code : nom coloré, lettre d'état pour un fichier, point pour un dossier qui en contient.
  const gitKind = entry.isDir ? decorations?.folders.get(pathKey(childPath)) : decorations?.files.get(pathKey(childPath));
  const badge = gitKind && KIND_BADGE[gitKind];

  const label = (
    <>
      <ExplorerIcon name={entry.name} isDir={entry.isDir} />
      <span className={`truncate ${badge?.color ?? ''}`} title={badge ? `${entry.name} — ${badge.label}` : entry.name}>
        {entry.name}
      </span>
      {badge && (
        <span
          aria-label={entry.isDir ? 'Contient des changements Git' : badge.label}
          className={`ml-auto shrink-0 pr-1 text-xs font-semibold ${badge.color}`}
        >
          {entry.isDir ? '•' : badge.letter}
        </span>
      )}
    </>
  );

  // Rouvrir le menu repart de « Supprimer ».
  const onMenuOpenChange = (menuOpen: boolean) => {
    if (!menuOpen) setConfirmingDelete(false);
  };

  if (!entry.isDir) {
    return (
      <li>
        <ButtonContextMenu actions={actions} onOpenChange={onMenuOpenChange}>
          <button
            type="button"
            onClick={() => openFile?.(childPath)}
            onKeyDown={onKeyDown}
            {...fileDragProps(childPath)}
            className={`${rowClass} pl-5`}
          >
            {label}
          </button>
        </ButtonContextMenu>
        {actionAlert}
      </li>
    );
  }

  return (
    <li>
      <ButtonContextMenu actions={actions} onOpenChange={onMenuOpenChange}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(value => !value)}
          onKeyDown={onKeyDown}
          className={`${rowClass} px-1`}
        >
          {/* Le chevron pivote vers le bas à l'ouverture. */}
          <span
            aria-hidden="true"
            className={`flex w-3 shrink-0 items-center justify-center transition-transform duration-300 ease-out motion-reduce:transition-none ${open ? 'rotate-90' : ''
              }`}
          >
            <Icon icon="hugeicons:chevron-right" />
          </span>
          {label}
        </button>
      </ButtonContextMenu>
      {actionAlert}

      {open && (
        <div className="ml-2 border-l border-slate-700 pl-3">
          {creating && (
            <NewEntryRow
              key={creating}
              kind={creating}
              parent={childPath}
              onDone={() => setCreating(null)}
              onCreated={refresh}
            />
          )}
          <DirectoryList path={childPath} />
        </div>
      )}
    </li>
  );
}

// Résultats de la recherche dans toute l'arborescence (parcours côté Rust).
// La requête part 250 ms après la dernière frappe ; une réponse dépassée est ignorée.
function SearchResults({ root, query }: { root: string; query: string }) {
  const openFile = useContext(OpenFileContext);
  const { revision } = useContext(RefreshContext);
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const timer = window.setTimeout(() => {
      invoke<SearchOutcome>('search_project_entries', { root, query })
        .then(result => {
          if (!active) return;
          setError(null);
          setOutcome(result);
        })
        .catch(err => {
          if (active) setError(String(err));
        });
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [root, query, revision]);

  if (error !== null) {
    return (
      <p role="alert" className="break-words py-1 text-red-300">
        Recherche impossible : {error}
      </p>
    );
  }

  if (outcome === null) {
    return <p className="py-1 text-slate-400">Recherche…</p>;
  }

  if (outcome.hits.length === 0) {
    return (
      <p className="py-1 text-slate-400">
        {outcome.truncated ? 'Aucun résultat dans la partie parcourue.' : 'Aucun résultat.'}
      </p>
    );
  }

  return (
    <>
      <ul aria-label="Résultats de la recherche">
        {outcome.hits.map(hit => {
          const folder = hit.path.slice(0, hit.path.length - hit.name.length).replace(/[\/]+$/, '');
          const row = (
            <>
              <ExplorerIcon name={hit.name} isDir={hit.isDir} />
              <span className="max-w-[60%] shrink-0 truncate">{hit.name}</span>
              {/* rtl : un chemin trop long est coupé à gauche, sa fin reste lisible. */}
              <span dir="rtl" className="min-w-0 flex-1 truncate text-left text-xs text-slate-500">
                <bdi>{folder}</bdi>
              </span>
            </>
          );

          return (
            <li key={hit.path} title={hit.path}>
              {hit.isDir ? (
                <div className="flex min-w-0 items-center gap-2 py-0.5 pl-1">{row}</div>
              ) : (
                <button
                  type="button"
                  onClick={() => openFile?.(hit.path)}
                  {...fileDragProps(hit.path)}
                  className="flex w-full min-w-0 items-center gap-2 rounded py-0.5 pl-1 text-left hover:bg-slate-800"
                >
                  {row}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {outcome.truncated && (
        <p className="py-1 text-xs text-slate-500">
          Recherche limitée : affine le nom pour voir d'autres résultats.
        </p>
      )}
    </>
  );
}
