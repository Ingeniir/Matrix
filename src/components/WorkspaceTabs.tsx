import { Icon } from "@iconify/react";
import { Fragment, useEffect, useRef, useState, type DragEvent } from "react";

import ExplorerIcon from "../ExplorerIcon";
import WindowControls from "./WindowControls";
import SettingsDialog from "./SettingsDialog";
import CommandPalette from "./CommandPalette";
import NewPathFileModal from "./NewPathFileModal";
import { Modal } from "../ui/Modal";
import { FILE_DRAG_TYPE } from "../context/openFileContext";
import { runCommand, useShortcutAction, type ShortcutId } from "../utils/shortcuts";
import type { OpenLocation } from "../utils/editorNavigation";
import type { TabCommand } from "../utils/settings";

export type TerminalAgent = 'claude' | 'codex';

export type TerminalPane = {
  key: number;
  cwd: string | null;
  exited: boolean;
  agent?: TerminalAgent;
}
/** Colonne de volets empilés, de haut en bas. */
export type PaneColumn = { panes: TerminalPane[] };
type TerminalTab = Extract<WorkspaceTab, { kind: 'terminal' }>;

/** Volets d'un onglet de terminal, colonne par colonne, de haut en bas. */
export function panesOf(tab: TerminalTab): TerminalPane[] {
  return tab.columns.flatMap(column => column.panes);
}

/** Volet actif d'un onglet de terminal : son dossier nomme l'onglet et guide l'explorateur. */
export function paneOf(tab: TerminalTab): TerminalPane {
  const panes = panesOf(tab);
  return panes.find(pane => pane.key === tab.focus) ?? panes[0];
}

export type WorkspaceTab =
  /** Colonnes de volets (une session chacun) ; `focus` = clé du volet actif. */
  | { kind: 'terminal'; key: number; columns: PaneColumn[]; focus: number }
  /** `asleep` : repris du lancement précédent, chargé seulement à son premier affichage. */
  | { kind: 'editor'; key: number; path: string; dirty: boolean; preview: boolean; asleep?: boolean }
  /** Différences d'un fichier du dépôt `root` ; `file` relatif, séparé par `/`. */
  | { kind: 'diff'; key: number; root: string; file: string; staged: boolean; commit?: string; preview: boolean };

type WorkspaceTabsProps = {
  tabs: WorkspaceTab[];
  activeKey: number | null;
  /** Onglet gardé à droite, à côté de celui de gauche ; null si un seul est affiché. */
  sideKey: number | null;
  onSelect: (key: number) => void;
  onClose: (key: number) => void;
  onAddTerminal: () => void;
  /** Nouveau terminal qui lance la commande d'agent des paramètres. */
  onAddAgent: () => void;
  /** Commandes enregistrées dans les paramètres (sous-menu « Commandes »). */
  commands: TabCommand[];
  /** Nouveau terminal qui lance `command`. */
  onRunCommand: (command: string) => void;
  /** Fichier glissé depuis l'explorateur, à insérer avant l'onglet n° `index`. */
  onDropFile: (path: string, index: number) => void;
  /** Onglet glissé dans la barre, à déplacer avant l'onglet n° `index`. */
  onMoveTab: (key: number, index: number) => void;
  /** Dossier courant, où « Éditeur » crée le fichier. */
  cwd: string | null;
  /** Crée le fichier `name` dans `parent` puis l'ouvre (ou le dossier si `isDir`) ; rejette avec un message à afficher. */
  onNewFile: (parent: string, name: string, isDir?: boolean) => Promise<void>;
  /** Ouvre un fichier choisi dans la palette. */
  onOpenFile: (path: string) => void;
  /** Va à un symbole choisi dans la palette. */
  onOpenLocation: OpenLocation;
  /** Cherche dans l'onglet affiché ; false si rien ne correspond. */
  onFind: (query: string, backwards: boolean, incremental: boolean) => boolean;
  /** Fin de recherche (Échap) : le clavier revient à l'onglet affiché. */
  onFindDone: () => void;
};

const MENU_ID = 'new-tab-menu';
const COMMANDS_MENU_ID = 'new-tab-commands-menu';
/** Glisser-déposer d'un onglet dans la barre : porte sa clé. */
const TAB_DRAG_TYPE = 'application/x-matrix-tab';


function TerminalAgentIcon({ agent }: { agent?: TerminalAgent }) {
  if (!agent) {
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="size-4 shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <polyline points="4 17 10 11 4 5" />
        <line x1="12" y1="19" x2="20" y2="19" />
      </svg>
    );
  }

  const isClaude = agent === 'claude';
  const label = isClaude ? 'Claude code' : 'Codex';

  return (
    <Icon
      aria-label={label}
      icon={isClaude ? "hugeicons:claude" : "hugeicons:chat-gpt"}
      className={`size-4 shrink-0 ${isClaude ? 'text-[#D97757]' : ''}`}
    />
  )
}

function baseName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function labelOf(tab: WorkspaceTab) {
  if (tab.kind === 'editor') return baseName(tab.path);
  if (tab.kind === 'diff') return `${baseName(tab.file)} (${tab.commit ? tab.commit.slice(0, 7) : tab.staged ? 'indexé' : 'modifications'})`;
  const { cwd } = paneOf(tab);
  return cwd ? baseName(cwd) : 'pwsh';
}

/** Chemin complet : infobulle de l'onglet et colonne de droite du sélecteur. */
function pathOf(tab: WorkspaceTab) {
  if (tab.kind === 'editor') return tab.path;
  if (tab.kind === 'diff') return `${tab.root}\\${tab.file.replace(/\//g, '\\')}`;
  return paneOf(tab).cwd ?? '';
}

function TabIcon({ tab }: { tab: WorkspaceTab }) {
  if (tab.kind === 'terminal') return <TerminalAgentIcon agent={paneOf(tab).agent} />;
  const name = baseName(tab.kind === 'editor' ? tab.path : tab.file);
  return <ExplorerIcon name={name} isDir={false} className="size-4 shrink-0" />;
}

// Barre d'onglets façon VS Code : terminaux et fichiers ouverts, une croix pour
// fermer, et « + » qui ouvre un menu (popover natif, ancré au bouton).
export default function WorkspaceTabs({ tabs, activeKey, sideKey, onSelect, onClose, onAddTerminal, onAddAgent, commands, onRunCommand, onDropFile, onMoveTab, cwd, onNewFile, onOpenFile, onOpenLocation, onFind, onFindDone }: WorkspaceTabsProps) {
  // Position d'insertion affichée pendant un glisser-déposer, null sinon.
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Palette de commandes : retient le focus d'avant pour le rendre avant de lancer la commande
  // (« Effacer le terminal », « Aller à l'explorateur »… dépendent de lui).
  /** Début de la saisie (« @ » : symboles du fichier, « # » : du projet) ; null si fermée. */
  const [palette, setPalette] = useState<string | null>(null);
  const focusBeforePalette = useRef<Element | null>(null);
  function openPalette(start: string) {
    if (palette === null) focusBeforePalette.current = document.activeElement;
    setPalette(start);
  }
  useShortcutAction('commandPalette', () => openPalette(''));
  useShortcutAction('goToFileSymbol', () => openPalette('@'));
  useShortcutAction('goToProjectSymbol', () => openPalette('#'));
  function closePalette(command?: ShortcutId) {
    setPalette(null);
    const previous = focusBeforePalette.current;
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    if (command) requestAnimationFrame(() => runCommand(command));
  }

  // Recherche dans l'onglet affiché : Ctrl+F place le clavier dans le champ.
  const findInput = useRef<HTMLInputElement>(null);
  const [notFound, setNotFound] = useState(false);
  const [hasQuery, setHasQuery] = useState(false);
  function clearFind() {
    if (!findInput.current) return;
    findInput.current.value = '';
    setHasQuery(false);
    find(false, true);
    findInput.current.focus();
  }
  useShortcutAction('find', () => {
    findInput.current?.focus();
    findInput.current?.select();
  });
  function find(backwards: boolean, incremental: boolean) {
    const query = findInput.current?.value ?? '';
    setNotFound(!onFind(query, backwards, incremental));
  }
  useShortcutAction('openSettings', () => setSettingsOpen(true));
  // Comme « + » › Éditeur : demande le nom du fichier à créer.
  useShortcutAction('newEditorTab', () => setNewFileOpen(true));
  // Ctrl+N : créer un fichier n'importe où, à partir de son chemin.
  const [pathFileOpen, setPathFileOpen] = useState(false);
  useShortcutAction('newFileAtPath', () => setPathFileOpen(true));

  // Sélecteur d'onglets (façon Ctrl+Tab) : index surligné, null = fermé.
  const [switcher, setSwitcher] = useState<number | null>(null);
  function moveSwitcher(step: number) {
    setSwitcher(index => {
      if (tabs.length === 0) return null;
      const start = index ?? Math.max(0, tabs.findIndex(tab => tab.key === activeKey));
      return (start + step + tabs.length) % tabs.length;
    });
  }
  useShortcutAction('nextTab', () => moveSwitcher(1));
  useShortcutAction('previousTab', () => moveSwitcher(-1));
  const [newFileError, setNewFileError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  function closeNewFileDialog() {
    setNewFileOpen(false);
    setNewFileError(null);
  }

  async function submitNewFile() {
    const name = nameRef.current?.value.trim() ?? '';
    if (!name) return;
    try {
      if (!cwd) throw new Error('Aucun dossier courant : attends que le terminal soit prêt.');
      await onNewFile(cwd, name);
      closeNewFileDialog();
    } catch (err) {
      setNewFileError(err instanceof Error ? err.message : String(err));
    }
  }

  // Avant le premier onglet dont le milieu est à droite du pointeur, sinon à la fin.
  function dropIndexAt(event: DragEvent<HTMLElement>) {
    const index = [...event.currentTarget.querySelectorAll('[data-tab]')].findIndex(element => {
      const rect = element.getBoundingClientRect();
      return event.clientX < rect.left + rect.width / 2;
    });
    return index === -1 ? tabs.length : index;
  }

  const marker = <div aria-hidden="true" className="my-1 w-0.5 shrink-0 rounded bg-sky-400" />;
  const menuItem = 'flex w-full items-center gap-2 rounded px-3 py-1.5 text-left hover:bg-sky-700';

  return (
    <>
    <nav
      data-tauri-drag-region
      // Au-dessus du voile du modal : la barre reste utilisable pour déplacer la fenêtre.
      className="mica-clear relative z-50 pl-1 flex shrink-0 items-stretch bg-slate-900 text-sm select-none"
      onDragOver={event => {
        const { types } = event.dataTransfer;
        const movingTab = types.includes(TAB_DRAG_TYPE);
        if (!movingTab && !types.includes(FILE_DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = movingTab ? 'move' : 'copy';
        setDropIndex(dropIndexAt(event));
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropIndex(null);
      }}
      onDrop={event => {
        const tabKey = event.dataTransfer.getData(TAB_DRAG_TYPE);
        const path = event.dataTransfer.getData(FILE_DRAG_TYPE);
        setDropIndex(null);
        if (tabKey) {
          event.preventDefault();
          onMoveTab(Number(tabKey), dropIndexAt(event));
        } else if (path) {
          event.preventDefault();
          onDropFile(path, dropIndexAt(event));
        }
      }}
    >
      <div role="tablist" aria-label="Onglets" className="flex min-w-0 translate-y-1 overflow-x-auto">
        {tabs.map((tab, index) => {
          const active = tab.key === activeKey;
          const label = labelOf(tab);
          const exited = tab.kind === 'terminal' && panesOf(tab).every(pane => pane.exited);
          const preview = tab.kind !== 'terminal' && tab.preview;

          return (
            <Fragment key={tab.key}>
              {dropIndex === index && marker}
              <div
                data-tab
                draggable
                onDragStart={event => {
                  event.dataTransfer.setData(TAB_DRAG_TYPE, String(tab.key));
                  event.dataTransfer.effectAllowed = 'move';
                }}
                // Lâché hors de la barre : effacer le repère.
                onDragEnd={() => setDropIndex(null)}
                // Clic molette : fermer, comme dans VS Code (mousedown évite le défilement auto).
                onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
                onAuxClick={event => { if (event.button === 1) onClose(tab.key); }}
                className={`group flex shrink-0 items-center gap-1 rounded-md pl-3 pr-1 mx-0.5 ${active
                  ? 'text-slate-100 bg-slate-700/20'
                  : 'text-slate-400 hover:bg-slate-800'
                  }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  title={pathOf(tab) || undefined}
                  onClick={() => onSelect(tab.key)}
                  className="flex items-center gap-2 py-1.5"
                >
                  <TabIcon tab={tab} />
                  {tab.key === sideKey && (
                    <Icon icon="hugeicons:panel-right" aria-label="affiché à droite" className="size-3.5 shrink-0 text-sky-400" />
                  )}
                  <span className={exited ? 'italic text-slate-500' : preview ? 'italic' : undefined}>
                    {label}
                    {exited && ' (terminé)'}
                  </span>
                  {tab.kind === 'editor' && tab.dirty && (
                    <span aria-label="modifié" className="text-slate-300">●</span>
                  )}
                </button>

                <button
                  type="button"
                  aria-label={`Fermer ${label}`}
                  onClick={() => onClose(tab.key)}
                  // Apparaît en fondu et grossit au survol de l'onglet (CSS seul, par onglet) ;
                  // onglet actif compris ; reste visible au clavier.
                  className="scale-75 rounded p-1 leading-none opacity-0 transition duration-150 ease-out hover:bg-slate-700 focus-visible:scale-100 focus-visible:opacity-100 group-hover:scale-100 group-hover:opacity-100"
                >
                  <Icon icon="hugeicons:cancel-01" />
                </button>
              </div>
            </Fragment>
          );
        })}
        {dropIndex === tabs.length && marker}
      </div>

      <button
        type="button"
        popoverTarget={MENU_ID}
        aria-label="Nouveau…"
        title="Nouveau…"
        style={{ anchorName: '--new-tab' }}
        // Rond, centré dans la barre et descendu comme les onglets.
        className="mx-2 grid size-7 translate-y-1 place-items-center self-center rounded-full text-slate-300 hover:bg-slate-800"
      >
        <Icon icon="hugeicons:add-01" aria-hidden="true" />
      </button>

      {/* Zone vide : déplacer la fenêtre, double-clic pour agrandir. */}
      <div data-tauri-drag-region className="min-w-8 flex-1" />
      <label className={`relative flex w-52 shrink-0 translate-y-1 items-center self-center rounded-md border bg-slate-800/60 focus-within:border-sky-500 ${notFound ? 'border-red-400' : 'border-slate-700'}`}>
        <Icon icon="hugeicons:search-01" aria-hidden="true" className="pointer-events-none absolute left-2 size-3.5 text-slate-400" />
        <input
          ref={findInput}
          type="search"
          aria-label="Rechercher dans l'onglet affiché"
          aria-invalid={notFound}
          placeholder="Rechercher"
          spellCheck={false}
          autoComplete="off"
          onChange={event => {
            setHasQuery(event.currentTarget.value !== '');
            find(false, true);
          }}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              find(event.shiftKey, false);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              onFindDone();
            }
          }}
          className="w-full bg-transparent py-1 pr-6 pl-7 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {hasQuery && (
          <button
            type="button"
            aria-label="Effacer la recherche"
            title="Effacer la recherche"
            onClick={clearFind}
            className="absolute right-1 grid size-5 place-items-center rounded text-slate-400 hover:bg-slate-700 hover:text-slate-100"
          >
            <Icon icon="hugeicons:cancel-01" aria-hidden="true" className="size-3.5" />
          </button>
        )}
      </label>
      <button
        type="button"
        aria-label="Gestionnaire de tâches"
        title="Gestionnaire de tâches"
        aria-haspopup="dialog"
        onClick={() => runCommand('openTasks')}
        className="ml-1 grid size-8 translate-y-1 place-items-center self-center rounded-full text-slate-300 hover:bg-slate-800"
      >
        <Icon icon="hugeicons:task-01" aria-hidden="true" className="size-5" />
      </button>
      <button
        type="button"
        aria-label="Paramètres"
        title="Paramètres"
        aria-haspopup="dialog"
        aria-expanded={settingsOpen}
        onClick={() => setSettingsOpen(open => !open)}
        // Descendu comme les contrôles de la fenêtre (translate-y-1) pour rester aligné.
        className={`mx-1 grid size-8 translate-y-1 place-items-center self-center rounded-full hover:bg-slate-800 ${settingsOpen ? 'bg-slate-800 text-slate-100' : 'text-slate-300'}`}
      >
        <Icon icon="hugeicons:settings-01" aria-hidden="true" className="size-5" />
      </button>
      <WindowControls />

      <div
        id={MENU_ID}
        popover="auto"
        role="menu"
        style={{
          positionAnchor: '--new-tab',
          inset: 'auto',
          top: 'anchor(bottom)',
          left: 'anchor(left)',
          margin: '2px 0 0',
        }}
        className="min-w-40 rounded border border-slate-700 bg-slate-800 p-1 text-sm text-slate-100 shadow-lg"
      >
        <button
          type="button"
          role="menuitem"
          popoverTarget={MENU_ID}
          popoverTargetAction="hide"
          onClick={onAddTerminal}
          className={menuItem}
        >
          <TerminalAgentIcon />
          Terminal
        </button>

        <button
          type="button"
          role="menuitem"
          popoverTarget={MENU_ID}
          popoverTargetAction="hide"
          onClick={onAddAgent}
          className={menuItem}
        >
          <Icon icon="hugeicons:robot-01" aria-hidden="true" className="size-4 shrink-0" />
          Agent
        </button>

        {/* Sous-menu : popover imbriqué (son déclencheur est dans le menu, qui reste ouvert). */}
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          popoverTarget={COMMANDS_MENU_ID}
          style={{ anchorName: '--new-tab-commands' }}
          className={menuItem}
        >
          <Icon icon="hugeicons:command-line" aria-hidden="true" className="size-4 shrink-0" />
          Commandes
          <Icon icon="hugeicons:arrow-right-01" aria-hidden="true" className="ml-auto size-4 shrink-0" />
        </button>

        <div
          id={COMMANDS_MENU_ID}
          popover="auto"
          role="menu"
          aria-label="Commandes"
          style={{
            positionAnchor: '--new-tab-commands',
            inset: 'auto',
            top: 'anchor(top)',
            left: 'anchor(right)',
            margin: '0 0 0 6px',
          }}
          className="min-w-48 max-w-80 rounded border border-slate-700 bg-slate-800 p-1 text-sm text-slate-100 shadow-lg"
        >
          {commands.map(item => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              // Fermer le menu parent ferme aussi le sous-menu.
              popoverTarget={MENU_ID}
              popoverTargetAction="hide"
              onClick={() => onRunCommand(item.command)}
              title={item.command}
              className={menuItem}
            >
              <span className="truncate">{item.title}</span>
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            popoverTarget={MENU_ID}
            popoverTargetAction="hide"
            onClick={() => setSettingsOpen(true)}
            className={`${menuItem} text-slate-400 ${commands.length > 0 ? 'mt-1 border-t border-slate-700' : ''}`}
          >
            {commands.length === 0 ? 'Aucune commande : en ajouter…' : 'Gérer les commandes…'}
          </button>
        </div>

        <button
          type="button"
          role="menuitem"
          popoverTarget={MENU_ID}
          popoverTargetAction="hide"
          onClick={() => setNewFileOpen(true)}
          className={menuItem}
        >
          <Icon icon="hugeicons:source-code" aria-hidden="true" className="size-4 shrink-0" />
          Éditeur
        </button>
      </div>

    </nav>

    {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
    {palette !== null && (
      <CommandPalette key={palette} start={palette} root={cwd} onClose={closePalette} onOpenFile={onOpenFile} onOpenLocation={onOpenLocation} />
    )}
    {switcher !== null && (
      <TabSwitcher
        tabs={tabs}
        selected={switcher}
        onMove={moveSwitcher}
        onPick={index => {
          setSwitcher(null);
          const tab = tabs[index];
          if (tab) onSelect(tab.key);
        }}
        onClose={() => setSwitcher(null)}
      />
    )}

    {newFileOpen && (
      <Modal
        labelledBy="new-file-title"
        describedBy="new-file-hint"
        onClose={closeNewFileDialog}
        className="w-96 p-4"
      >
        <form
          onSubmit={event => {
            event.preventDefault();
            void submitNewFile();
          }}
        >
          <h2 id="new-file-title" className="flex items-center gap-2 text-base font-semibold">
            <Icon icon="hugeicons:file-add" aria-hidden="true" className="size-5 text-sky-400" />
            Nouveau fichier
          </h2>
          <p id="new-file-hint" className="mt-2 text-slate-400">
            Ce fichier sera créé à la racine du projet
            {cwd && <> : <span className="break-all text-slate-300">{cwd}</span></>}.
          </p>

          <input
            ref={nameRef}
            autoFocus
            defaultValue="Document.txt"
            // Tout sélectionné à l'ouverture : la frappe remplace le nom proposé.
            onFocus={event => event.currentTarget.select()}
            aria-label="Nom du nouveau fichier"
            aria-invalid={newFileError !== null}
            spellCheck={false}
            onChange={() => setNewFileError(null)}
            className="mt-3 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 outline-none focus:border-sky-500"
          />
          {newFileError && (
            <p role="alert" className="mt-2 break-words text-xs text-red-300">{newFileError}</p>
          )}

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={closeNewFileDialog}
              className="rounded px-3 py-1.5 text-slate-300 hover:bg-slate-700"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500"
            >
              Confirmer
            </button>
          </div>
        </form>
      </Modal>
    )}

    {pathFileOpen && (
      <NewPathFileModal cwd={cwd} onCreate={onNewFile} onClose={() => setPathFileOpen(false)} />
    )}
    </>
  );
}

type TabSwitcherProps = {
  tabs: WorkspaceTab[];
  selected: number;
  onMove: (step: number) => void;
  onPick: (index: number) => void;
  onClose: () => void;
};

// Liste des onglets ouverts. Relâcher toutes les touches de modification (ou Entrée, ou un
// clic) ouvre l'onglet surligné ; les flèches déplacent ; Échap ferme (Modal).
function TabSwitcher({ tabs, selected, onMove, onPick, onClose }: TabSwitcherProps) {
  const latest = useRef({ selected, onMove, onPick });
  useEffect(() => {
    latest.current = { selected, onMove, onPick };
  });

  useEffect(() => {
    function onKeyUp(event: KeyboardEvent) {
      // Dernière touche de modification relâchée : fin du geste. Pas sur une flèche relâchée.
      const modifier = ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key);
      if (modifier && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey) {
        latest.current.onPick(latest.current.selected);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (step) latest.current.onMove(step);
      else if (event.key === 'Enter') latest.current.onPick(latest.current.selected);
      else return;
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  return (
    <Modal labelledBy="tab-switcher-title" onClose={onClose} className="w-[min(26rem,90vw)] p-2">
      <h2 id="tab-switcher-title" className="px-2 pt-1 pb-2 text-xs font-medium text-slate-400">Onglets ouverts</h2>
      <ul role="listbox" aria-labelledby="tab-switcher-title" aria-activedescendant={`tab-switcher-${selected}`} className="flex max-h-[60vh] flex-col gap-0.5 overflow-auto">
        {tabs.map((tab, index) => {
          const label = labelOf(tab);
          return (
            <li
              key={tab.key}
              id={`tab-switcher-${index}`}
              role="option"
              aria-selected={index === selected}
              ref={element => { if (index === selected) element?.scrollIntoView({ block: 'nearest' }); }}
              onClick={() => onPick(index)}
              className={`flex cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 ${
                index === selected ? 'bg-sky-700 text-white' : 'text-slate-300 hover:bg-slate-700'
              }`}
            >
              <TabIcon tab={tab} />
              <span className="truncate">{label}</span>
              <span className="ml-auto truncate text-xs opacity-60">{pathOf(tab)}</span>
            </li>
          );
        })}
      </ul>
      <p className="px-2 pt-2 text-xs text-slate-500">Relâche les touches pour ouvrir · ↑↓ pour choisir · Échap pour annuler</p>
    </Modal>
  );
}
