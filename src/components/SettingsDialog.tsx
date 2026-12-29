import { Icon } from '@iconify/react';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState, type SubmitEvent, type KeyboardEvent, type ReactNode } from 'react';

import { Modal } from '../ui/Modal';
import { notify } from '../ui/Toaster';
import {
  AUTO_SAVE_DELAY_MAX,
  AUTO_SAVE_DELAY_MIN,
  autoSaveDelay,
  CONFIRM_KILL,
  CURSOR_BLINK,
  CURSOR_STYLE,
  CURSOR_STYLES,
  CUSTOM_FORMATTER,
  CUSTOM_LANGUAGE_SERVERS,
  customServerKey,
  EDITOR_AUTO_SAVE,
  EDITOR_AUTO_SAVE_DELAY,
  EDITOR_FONT_SIZE,
  EDITOR_FONT_SIZES,
  EDITOR_THEME,
  PANEL_OPACITIES,
  PANEL_OPACITY,
  EDITOR_FORMAT_ON_SAVE,
  EDITOR_FORMATTERS,
  EDITOR_VIM_MODE,
  EDITOR_INDENT_GUIDES,
  EDITOR_INLAY_HINTS,
  EDITOR_LINE_BLAME,
  EDITOR_WORD_WRAP,
  FONT_SIZES,
  FONT_WEIGHTS,
  GIT_DECORATIONS,
  HIDE_HIDDEN_FILES,
  languageServerSetting,
  LANGUAGE_SERVER_FORMATTER,
  LETTER_SPACINGS,
  NO_FORMATTER,
  parseCustomServers,
  parseFormatters,
  SCREEN_READER_MODE,
  SCROLLBACKS,
  TERMINAL_FONT_FAMILY,
  TERMINAL_FONT_SIZE,
  TERMINAL_FONT_WEIGHT,
  TERMINAL_LETTER_SPACING,
  TERMINAL_SCROLLBACK,
  TERMINAL_SHELL,
  AGENT_COMMAND,
  DEFAULT_AGENT_COMMAND,
  TAB_COMMANDS,
  FAVORITE_FOLDER,
  parseTabCommands,
  type TabCommand,
  useBooleanSetting,
  useChoiceSetting,
  useTextSetting,
  type CursorStyle,
  type CustomLanguageServer,
  type FontWeight,
} from '../utils/settings';
import { readBackgroundImage, setBackgroundImage } from '../utils/backgroundImage';
import { DEFAULT_EDITOR_THEME, EDITOR_THEMES, EDITOR_THEME_KEYS } from '../utils/editorThemes';
import { applyMica, readMica } from '../utils/mica';
import { RECORDING_ATTRIBUTE, SHORTCUTS, SHORTCUT_CATEGORIES, conflictOf, shortcutFromEvent, useShortcut, useShortcutMap, type ShortcutId } from '../utils/shortcuts';
import {
  BUILTIN_THEMES,
  CUSTOM_THEMES,
  DEFAULT_THEME_ID,
  THEME_ID,
  parseCustomThemes,
  parseTheme,
  themeFrom,
  useActiveTheme,
  type MatrixTheme,
} from '../utils/theme';
import { ZOOM_EVENT, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, applyZoom, readZoom } from '../utils/zoom';

const SECTIONS = [
  { id: 'general', label: 'Général', icon: 'hugeicons:settings-02' },
  { id: 'editor', label: 'Éditeur', icon: 'hugeicons:source-code' },
  { id: 'theme', label: 'Thème', icon: 'hugeicons:paint-board' },
  { id: 'shortcuts', label: 'Raccourcis', icon: 'hugeicons:keyboard' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

// Grand modal des paramètres : une section par onglet, vides pour l'instant.
export default function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState<SectionId>('general');
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const section = SECTIONS.find(item => item.id === current) ?? SECTIONS[0];

  // Flèches, Début et Fin d'un onglet à l'autre (motif ARIA des onglets).
  function onTabKeyDown(event: KeyboardEvent, index: number) {
    const last = SECTIONS.length - 1;
    const next = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setCurrent(SECTIONS[next].id);
    tabs.current[next]?.focus();
  }

  return (
    <Modal
      labelledBy="settings-title"
      onClose={onClose}
      className="flex h-[min(40rem,80vh)] w-[min(56rem,90vw)] flex-col"
    >
      <header className="flex shrink-0 items-center gap-2 px-4 pt-3 pb-2">
        <h2 id="settings-title" className="flex flex-1 items-center gap-2 text-base font-semibold">
          <Icon icon="hugeicons:settings-01" aria-hidden="true" className="size-5 text-sky-400" />
          Paramètres
        </h2>
        <button
          type="button"
          aria-label="Fermer les paramètres"
          onClick={onClose}
          className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-slate-100"
        >
          <Icon icon="hugeicons:cancel-01" aria-hidden="true" className="size-4" />
        </button>
      </header>

      <div role="tablist" aria-label="Sections des paramètres" className="flex shrink-0 gap-1 border-b border-slate-700 px-3">
        {SECTIONS.map((item, index) => {
          const selected = item.id === current;
          return (
            <button
              key={item.id}
              ref={element => { tabs.current[index] = element; }}
              type="button"
              role="tab"
              id={`settings-tab-${item.id}`}
              aria-selected={selected}
              aria-controls="settings-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => setCurrent(item.id)}
              onKeyDown={event => onTabKeyDown(event, index)}
              // Onglet actif souligné en bleu, collé à la bordure du bas.
              className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2 ${selected
                ? 'border-sky-400 text-slate-100'
                : 'border-transparent text-slate-400 hover:text-slate-200'}`}
            >
              <Icon icon={item.icon} aria-hidden="true" className="size-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      <div
        id="settings-panel"
        role="tabpanel"
        aria-labelledby={`settings-tab-${section.id}`}
        className="flex min-h-0 flex-1 flex-col gap-8 overflow-auto p-4"
      >
        {current === 'general' ? (
          <>
            <ZoomSetting />
            <ExplorerSetting />
            <TerminalSetting />
            <TabCommandsSetting />
            <StartupSetting />
          </>
        ) : current === 'theme' ? (
          <>
            <ThemeSetting />
            <EditorThemeSetting />
            <BackgroundImageSetting />
            <MicaSetting />
          </>
        ) : current === 'editor' ? (
          <>
            <EditorAppearanceSetting />
            <EditorEditingSetting />
            <EditorSavingSetting />
            <LanguageServersSetting />
          </>
        ) : current === 'shortcuts' ? (
          <ShortcutsSetting />
        ) : (
          <p className="m-auto text-slate-400">Aucun paramètre « {section.label} » pour l'instant.</p>
        )}
      </div>
    </Modal>
  );
}

function ZoomSetting() {
  const [zoom, setZoom] = useState(readZoom);
  const [error, setError] = useState<string | null>(null);
  const slider = useRef<HTMLInputElement>(null);

  function commit(value: number) {
    setError(null);
    applyZoom(value)
      .then(setZoom)
      .catch(err => setError(`Zoom impossible : ${err}`));
  }

  // Zoom appliqué au relâchement (événement natif `change`, souris ou clavier) :
  // zoomer pendant le glissement redimensionnerait le curseur sous la souris.
  useEffect(() => {
    const input = slider.current;
    if (!input) return;
    const onCommit = () => commit(Number(input.value));
    input.addEventListener('change', onCommit);
    return () => input.removeEventListener('change', onCommit);
  }, []);

  // Zoom changé au clavier (Ctrl+= / Ctrl+-) pendant que les paramètres sont ouverts.
  useEffect(() => {
    const onZoom = (event: Event) => setZoom((event as CustomEvent<number>).detail);
    window.addEventListener(ZOOM_EVENT, onZoom);
    return () => window.removeEventListener(ZOOM_EVENT, onZoom);
  }, []);

  const percent = Math.round(zoom * 100);

  return (
    <section aria-labelledby="zoom-title">
      <h3 id="zoom-title" className="font-medium text-slate-100">Zoom</h3>
      <p id="zoom-hint" className="mt-1 text-slate-400">
        Agrandit ou réduit toute l'application : terminal, explorateur et éditeur.
      </p>

      <div className="mt-3 flex items-center gap-3">
        <input
          ref={slider}
          type="range"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step={ZOOM_STEP}
          value={zoom}
          // Affichage seulement ; le zoom s'applique au relâchement.
          onChange={event => setZoom(Number(event.target.value))}
          aria-labelledby="zoom-title"
          aria-describedby="zoom-hint"
          aria-valuetext={`${percent} %`}
          className="min-w-0 flex-1 accent-sky-500"
        />
        {/* Police du terminal, chiffres à chasse fixe : la valeur ne bouge pas en glissant. */}
        <output
          aria-hidden="true"
          className="w-16 text-right font-['JetBrainsMono_Nerd_Font_Mono','CaskaydiaMono_Nerd_Font_Mono',Consolas,monospace] text-base font-semibold tabular-nums text-sky-300"
        >
          {percent} %
        </output>
        <button
          type="button"
          aria-label="Réinitialiser le zoom à 100 %"
          title="Réinitialiser (100 %)"
          disabled={zoom === 1}
          onClick={() => commit(1)}
          className="grid size-8 place-items-center rounded-full text-slate-300 hover:bg-slate-700 hover:text-slate-100 disabled:pointer-events-none disabled:opacity-40"
        >
          <Icon icon="hugeicons:arrow-reload-horizontal" aria-hidden="true" className="size-4" />
        </button>
      </div>

      {error && (
        <p role="alert" className="mt-2 break-words text-xs text-red-300">{error}</p>
      )}
    </section>
  );
}

function ExplorerSetting() {
  const [hideHidden, setHideHidden] = useBooleanSetting(HIDE_HIDDEN_FILES, false);
  const [gitDecorations, setGitDecorations] = useBooleanSetting(GIT_DECORATIONS, true);

  return (
    <section aria-labelledby="explorer-title">
      <h3 id="explorer-title" className="font-medium text-slate-100">Explorateur</h3>

      <div className="mt-3 flex flex-col gap-4">
        <SwitchRow
          id="hide-hidden"
          label="Masquer les fichiers cachés"
          hint="Fichiers et dossiers commençant par un point (.git, .env…) ou marqués cachés par Windows."
          checked={hideHidden}
          onChange={setHideHidden}
        />
        <SwitchRow
          id="git-decorations"
          label="Décorations Git"
          hint="Colore les fichiers modifiés et ajoute leur lettre d'état (M, U, A…) ; un point marque les dossiers qui en contiennent."
          checked={gitDecorations}
          onChange={setGitDecorations}
        />
      </div>
    </section>
  );
}

function TerminalSetting() {
  const [screenReader, setScreenReader] = useBooleanSetting(SCREEN_READER_MODE, false);
  const [cursorBlink, setCursorBlink] = useBooleanSetting(CURSOR_BLINK, true);

  return (
    <section aria-labelledby="terminal-title">
      <h3 id="terminal-title" className="font-medium text-slate-100">Terminal</h3>

      <div className="mt-3 flex flex-col gap-4">
        <ShellRow />
        <AgentCommandRow />
        <FavoriteFolderRow />
        <SwitchRow
          id="screen-reader"
          label="Prise en charge des lecteurs d'écran"
          hint="Rend la sortie du terminal lisible par NVDA, le Narrateur ou JAWS. Légèrement plus lent : à activer seulement si vous en utilisez un."
          checked={screenReader}
          onChange={setScreenReader}
        />
        <SwitchRow
          id="cursor-blink"
          label="Curseur clignotant"
          hint="Fait clignoter le curseur du terminal ; désactivé, il reste fixe."
          checked={cursorBlink}
          onChange={setCursorBlink}
        />
        <CursorStyleRow />
        <FontFamilyRow />
        <FontWeightRow />
        <LetterSpacingRow />
        <FontSizeRow />
        <ScrollbackRow />
        <ConfirmKillRow />
      </div>
    </section>
  );
}

const CURSOR_LABELS: Record<CursorStyle, string> = { bar: 'Barre', block: 'Bloc', underline: 'Souligné' };

// Aperçu de chaque forme, posé au bas d'une cellule de caractère.
const CURSOR_PREVIEWS: Record<CursorStyle, string> = {
  bar: 'h-3.5 w-0.5',
  block: 'h-3.5 w-2',
  underline: 'h-0.5 w-2',
};

function CursorStyleRow() {
  const [cursorStyle, setCursorStyle] = useChoiceSetting(CURSOR_STYLE, CURSOR_STYLES, 'bar');

  return (
    <div className="flex items-center justify-between gap-4">
      <span>
        <span id="cursor-style-label" className="text-slate-200">Style du curseur</span>
        <span id="cursor-style-hint" className="mt-1 block text-slate-400">Forme du curseur dans le terminal.</span>
      </span>
      {/* Boutons radio natifs (flèches au clavier, lecteurs d'écran) dessinés en contrôle segmenté. */}
      <div
        role="radiogroup"
        aria-labelledby="cursor-style-label"
        aria-describedby="cursor-style-hint"
        className="flex shrink-0 gap-0.5 rounded-md border border-slate-700 bg-slate-900 p-0.5"
      >
        {CURSOR_STYLES.map(value => (
          <label
            key={value}
            className="flex cursor-pointer items-center gap-2 rounded px-3 py-1 text-slate-400 transition-colors hover:text-slate-200 has-checked:bg-slate-700 has-checked:text-slate-100 has-focus-visible:outline-2 has-focus-visible:outline-sky-400 motion-reduce:transition-none"
          >
            <input
              type="radio"
              name="cursor-style"
              value={value}
              checked={cursorStyle === value}
              onChange={() => setCursorStyle(value)}
              className="sr-only"
            />
            <span aria-hidden="true" className="flex h-3.5 w-2 items-end">
              <span className={`${CURSOR_PREVIEWS[value]} bg-sky-400`} />
            </span>
            {CURSOR_LABELS[value]}
          </label>
        ))}
      </div>
    </div>
  );
}

function FontFamilyRow() {
  const [fontFamily, setFontFamily] = useTextSetting(TERMINAL_FONT_FAMILY);

  // Enregistré en quittant le champ ou avec Entrée : pas de nouvelle police à chaque lettre.
  function commit(value: string) {
    if (value.trim() !== fontFamily) setFontFamily(value.trim());
  }

  return (
    <label className="flex items-center justify-between gap-4">
      <span>
        <span className="text-slate-200">Police</span>
        <span id="font-family-hint" className="mt-1 block text-slate-400">
          Police installée, ou plusieurs séparées par des virgules. Vide : première Nerd Font trouvée (JetBrainsMono, Caskaydia), sinon Consolas.
        </span>
      </span>
      <input
        type="text"
        defaultValue={fontFamily}
        placeholder="Détection automatique"
        spellCheck={false}
        autoComplete="off"
        aria-describedby="font-family-hint"
        onBlur={event => commit(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') commit(event.currentTarget.value); }}
        className="w-64 shrink-0 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
      />
    </label>
  );
}

function AgentCommandRow() {
  const [command, setCommand] = useTextSetting(AGENT_COMMAND);

  function commit(value: string) {
    if (value.trim() !== command) setCommand(value.trim());
  }

  return (
    <label className="flex items-center justify-between gap-4">
      <span>
        <span className="text-slate-200">Commande de l'agent</span>
        <span id="agent-command-hint" className="mt-1 block text-slate-400">
          Lancée dans le dossier courant par « + » › Agent : claude, codex, ou toute autre commande. Vide : {DEFAULT_AGENT_COMMAND}.
        </span>
      </span>
      <input
        type="text"
        defaultValue={command}
        placeholder={DEFAULT_AGENT_COMMAND}
        spellCheck={false}
        autoComplete="off"
        aria-describedby="agent-command-hint"
        onBlur={event => commit(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') commit(event.currentTarget.value); }}
        className="w-64 shrink-0 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
      />
    </label>
  );
}

function FavoriteFolderRow() {
  const [folder, setFolder] = useTextSetting(FAVORITE_FOLDER);
  const [error, setError] = useState<string | null>(null);

  // Sélecteur natif de Windows ; annuler garde le réglage tel quel.
  function pick() {
    setError(null);
    invoke<string | null>('pick_folder')
      .then(picked => { if (picked) setFolder(picked); })
      .catch(err => setError(String(err)));
  }

  return (
    <div className="flex items-center justify-between gap-4">
      <span>
        <span className="text-slate-200">Dossier favori</span>
        <span id="favorite-folder-hint" className="mt-1 block text-slate-400">
          Dossier des nouveaux onglets de terminal ; au lancement, Matrix reprend le dernier dossier. Aussi depuis le clic droit de l'explorateur.
        </span>
        {error && <span role="alert" className="mt-1 block text-xs text-red-300">{error}</span>}
      </span>
      {folder ? (
        <span className="flex w-64 shrink-0 items-center gap-1 rounded-md border border-slate-700 bg-slate-900 py-1 pr-1 pl-2.5">
          <span title={folder} className="min-w-0 flex-1 truncate text-slate-100" aria-describedby="favorite-folder-hint">
            {folder}
          </span>
          <button
            type="button"
            aria-label="Retirer le dossier favori"
            title="Retirer"
            onClick={() => setFolder('')}
            className="grid size-6 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-slate-700 hover:text-slate-100"
          >
            <Icon icon="hugeicons:cancel-01" aria-hidden="true" className="size-4" />
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={pick}
          aria-describedby="favorite-folder-hint"
          className="flex w-64 shrink-0 items-center justify-center gap-1.5 rounded-md border border-slate-600 px-2.5 py-1.5 text-slate-200 hover:border-sky-500 hover:text-sky-200"
        >
          <Icon icon="hugeicons:folder-open" aria-hidden="true" className="size-4" />
          Choisir un dossier…
        </button>
      )}
    </div>
  );
}

// Commandes proposées par « + » › Commandes, chacune dans un nouveau terminal du dossier courant.
function TabCommandsSetting() {
  const [stored, setStored] = useTextSetting(TAB_COMMANDS);
  const commands = parseTabCommands(stored);
  const [error, setError] = useState<string | null>(null);

  function save(next: TabCommand[]) {
    setStored(JSON.stringify(next));
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const title = String(data.get('title') ?? '').trim();
    const command = String(data.get('command') ?? '').trim();
    if (!title || !command) {
      setError('Le titre et la commande sont obligatoires.');
      return;
    }
    save([...commands, { id: crypto.randomUUID(), title, command }]);
    setError(null);
    form.reset();
    form.querySelector<HTMLInputElement>('input[name="title"]')?.focus();
  }

  const field = 'min-w-0 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none';

  return (
    <section aria-labelledby="tab-commands-title">
      <h3 id="tab-commands-title" className="font-medium text-slate-100">Commandes</h3>
      <p className="mt-1 text-slate-400">
        Proposées dans « + » › Commandes : chacune s'ouvre dans un nouveau terminal, dans le dossier courant.
      </p>

      {commands.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2">
          {commands.map(item => (
            <li key={item.id} className="flex items-center gap-3 rounded-md border border-slate-700 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-slate-200">{item.title}</span>
                <code className="block truncate text-xs text-slate-400">{item.command}</code>
              </span>
              <button
                type="button"
                aria-label={`Retirer la commande ${item.title}`}
                title="Retirer"
                onClick={() => save(commands.filter(other => other.id !== item.id))}
                className="grid size-7 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-slate-700 hover:text-slate-100"
              >
                <Icon icon="hugeicons:cancel-01" aria-hidden="true" className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={submit} noValidate className="mt-3 flex items-center gap-2">
        <input name="title" type="text" placeholder="Titre (ex. Serveur de dev)" aria-label="Titre de la commande" spellCheck={false} autoComplete="off" className={`${field} w-48`} />
        <input name="command" type="text" placeholder="Commande (ex. pnpm tauri dev)" aria-label="Commande à lancer" spellCheck={false} autoComplete="off" className={`${field} flex-1`} />
        <button
          type="submit"
          className="flex shrink-0 items-center gap-1.5 rounded-md border border-slate-600 px-2.5 py-1.5 text-slate-200 hover:border-sky-500 hover:text-sky-200"
        >
          <Icon icon="hugeicons:add-01" aria-hidden="true" className="size-4" />
          Ajouter
        </button>
      </form>
      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
    </section>
  );
}

type ShellInfo = { key: string; label: string };

function ShellRow() {
  const [shell, setShell] = useTextSetting(TERMINAL_SHELL);
  const [shells, setShells] = useState<ShellInfo[]>([]);

  // Terminaux installés sur cet ordinateur, cherchés par le backend.
  useEffect(() => {
    let active = true;
    invoke<ShellInfo[]>('list_shells')
      .then(found => { if (active) setShells(found); })
      .catch(() => { /* liste vide : seul « Automatique » reste proposé */ });
    return () => { active = false; };
  }, []);

  // Choix enregistré mais plus détecté (désinstallé) : le garder visible.
  const missing = shell !== '' && shells.length > 0 && !shells.some(item => item.key === shell);

  return (
    <label className="flex items-center justify-between gap-4">
      <span>
        <span className="text-slate-200">Terminal intégré</span>
        <span id="shell-hint" className="mt-1 block text-slate-400">
          Shell lancé dans les nouveaux onglets. Automatique : PowerShell 7, sinon Windows PowerShell.
        </span>
      </span>
      <select
        value={shell}
        onChange={event => setShell(event.target.value)}
        aria-describedby="shell-hint"
        className="w-64 shrink-0 cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 [color-scheme:dark] focus:border-sky-500 focus:outline-none"
      >
        <option value="">Automatique</option>
        {shells.map(item => (
          <option key={item.key} value={item.key}>{item.label}</option>
        ))}
        {missing && <option value={shell}>{shell} (introuvable)</option>}
      </select>
    </label>
  );
}

const FONT_WEIGHT_LABELS: Record<FontWeight, string> = {
  100: 'Très fin',
  200: 'Extra-fin',
  300: 'Fin',
  400: 'Normal',
  500: 'Moyen',
  600: 'Demi-gras',
  700: 'Gras',
  800: 'Extra-gras',
  900: 'Noir',
};

function FontWeightRow() {
  const [fontWeight, setFontWeight] = useChoiceSetting(TERMINAL_FONT_WEIGHT, FONT_WEIGHTS, '400');

  return (
    <label className="flex items-center justify-between gap-4">
      <span>
        <span className="text-slate-200">Graisse de la police</span>
        <span id="font-weight-hint" className="mt-1 block text-slate-400">
          Épaisseur du texte ; sans effet si la police n'existe pas dans cette graisse.
        </span>
      </span>
      {/* Liste native : clavier et lecteurs d'écran ; color-scheme sombre pour le menu déroulant. */}
      <select
        value={fontWeight}
        onChange={event => setFontWeight(event.target.value as FontWeight)}
        aria-describedby="font-weight-hint"
        className="w-64 shrink-0 cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 [color-scheme:dark] focus:border-sky-500 focus:outline-none"
      >
        {FONT_WEIGHTS.map(value => (
          <option key={value} value={value}>{value} · {FONT_WEIGHT_LABELS[value]}</option>
        ))}
      </select>
    </label>
  );
}

function LetterSpacingRow() {
  const [spacing, setSpacing] = useChoiceSetting(TERMINAL_LETTER_SPACING, LETTER_SPACINGS, '0');

  return (
    <SliderRow
      id="letter-spacing"
      label="Espacement des lettres"
      hint="Écart ajouté entre les caractères, de -4 à +4 pixels."
      choices={LETTER_SPACINGS}
      value={spacing}
      fallback="0"
      format={value => `${Number(value) > 0 ? '+' : ''}${value} px`}
      onChange={setSpacing}
    />
  );
}

function FontSizeRow() {
  const [size, setSize] = useChoiceSetting(TERMINAL_FONT_SIZE, FONT_SIZES, '14');

  return (
    <SliderRow
      id="font-size"
      label="Taille de la police"
      hint="Taille du texte du terminal, de 8 à 32 pixels."
      choices={FONT_SIZES}
      value={size}
      fallback="14"
      format={value => `${value} px`}
      onChange={setSize}
    />
  );
}

function ConfirmKillRow() {
  const [confirmKill, setConfirmKill] = useBooleanSetting(CONFIRM_KILL, true);

  return (
    <SwitchRow
      id="confirm-kill"
      label="Confirmer avant d'arrêter un processus"
      hint="Demande confirmation avant de fermer un onglet terminal dont une commande est encore en cours."
      checked={confirmKill}
      onChange={setConfirmKill}
    />
  );
}

function ScrollbackRow() {
  const [lines, setLines] = useChoiceSetting(TERMINAL_SCROLLBACK, SCROLLBACKS, '1000');

  return (
    <SliderRow
      id="scrollback"
      label="Historique"
      hint="Lignes gardées par terminal, de 500 à 25 000. Plus il y en a, plus la mémoire utilisée augmente (~3 Ko par ligne)."
      choices={SCROLLBACKS}
      value={lines}
      fallback="1000"
      format={value => `${Number(value).toLocaleString('fr-FR')} lignes`}
      onChange={setLines}
    />
  );
}

type SliderRowProps<T extends string> = {
  id: string;
  label: string;
  hint: string;
  /** Valeurs entières à pas régulier, de la plus petite à la plus grande. */
  choices: readonly T[];
  value: T;
  fallback: T;
  format: (value: T) => string;
  onChange: (value: T) => void;
};

// Curseur appliqué tout de suite au terminal, valeur affichée et bouton de réinitialisation.
function SliderRow<T extends string>({ id, label, hint, choices, value, fallback, format, onChange }: SliderRowProps<T>) {
  const text = format(value);

  return (
    <div className="flex items-center justify-between gap-4">
      <span>
        <span id={`${id}-label`} className="text-slate-200">{label}</span>
        <span id={`${id}-hint`} className="mt-1 block text-slate-400">{hint}</span>
      </span>
      <div className="flex w-64 shrink-0 items-center gap-3">
        <input
          type="range"
          min={choices[0]}
          max={choices[choices.length - 1]}
          step={Number(choices[1]) - Number(choices[0])}
          value={value}
          onChange={event => onChange(event.target.value as T)}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
          aria-valuetext={text}
          className="min-w-0 flex-1 accent-sky-500"
        />
        <output
          aria-hidden="true"
          className="min-w-12 whitespace-nowrap text-right font-['JetBrainsMono_Nerd_Font_Mono','CaskaydiaMono_Nerd_Font_Mono',Consolas,monospace] tabular-nums text-sky-300"
        >
          {text}
        </output>
        <button
          type="button"
          aria-label={`Réinitialiser « ${label} » à ${format(fallback)}`}
          title={`Réinitialiser (${format(fallback)})`}
          disabled={value === fallback}
          onClick={() => onChange(fallback)}
          className="grid size-7 place-items-center rounded-full text-slate-300 hover:bg-slate-700 hover:text-slate-100 disabled:pointer-events-none disabled:opacity-40"
        >
          <Icon icon="hugeicons:arrow-reload-horizontal" aria-hidden="true" className="size-4" />
        </button>
      </div>
    </div>
  );
}

function EditorAppearanceSetting() {
  const [size, setSize] = useChoiceSetting(EDITOR_FONT_SIZE, EDITOR_FONT_SIZES, '14');

  return (
    <section aria-labelledby="editor-appearance-title">
      <h3 id="editor-appearance-title" className="font-medium text-slate-100">Apparence</h3>

      <div className="mt-3 flex flex-col gap-4">
        <SliderRow
          id="editor-font-size"
          label="Taille de la police"
          hint="Taille du texte de l'éditeur, de 10 à 24 pixels."
          choices={EDITOR_FONT_SIZES}
          value={size}
          fallback="14"
          format={value => `${value} px`}
          onChange={setSize}
        />
      </div>
    </section>
  );
}

function EditorEditingSetting() {
  const [vimMode, setVimMode] = useBooleanSetting(EDITOR_VIM_MODE, false);
  const [wordWrap, setWordWrap] = useBooleanSetting(EDITOR_WORD_WRAP, false);
  const [blame, setBlame] = useBooleanSetting(EDITOR_LINE_BLAME, true);
  const [hints, setHints] = useBooleanSetting(EDITOR_INLAY_HINTS, true);
  const [guides, setGuides] = useBooleanSetting(EDITOR_INDENT_GUIDES, true);

  return (
    <section aria-labelledby="editor-editing-title">
      <h3 id="editor-editing-title" className="font-medium text-slate-100">Édition</h3>

      <div className="mt-3 flex flex-col gap-4">
        <SwitchRow
          id="vim-mode"
          label="Mode Vim"
          hint="Modes normal, insertion et visuel de Vim dans l'éditeur (Échap pour revenir au mode normal)."
          checked={vimMode}
          onChange={setVimMode}
        />
        <SwitchRow
          id="word-wrap"
          label="Retour à la ligne automatique"
          hint="Coupe à l'affichage les lignes plus larges que l'éditeur, sans modifier le fichier."
          checked={wordWrap}
          onChange={setWordWrap}
        />
        <SwitchRow
          id="line-blame"
          label="Dernier commit de la ligne"
          hint="Affiche au bout de la ligne du curseur l'auteur, la date et le message de son dernier commit."
          checked={blame}
          onChange={setBlame}
        />
        <SwitchRow
          id="inlay-hints"
          label="Types dans le code"
          hint="Affiche les types déduits et les noms de paramètres, si le serveur de langage les donne. Le fichier n'est pas modifié."
          checked={hints}
          onChange={setHints}
        />
        <SwitchRow
          id="indent-guides"
          label="Guides d'indentation"
          hint="Trace un trait vertical à chaque niveau d'indentation."
          checked={guides}
          onChange={setGuides}
        />
      </div>
    </section>
  );
}

function EditorSavingSetting() {
  const [autoSave, setAutoSave] = useBooleanSetting(EDITOR_AUTO_SAVE, true);
  const [formatOnSave, setFormatOnSave] = useBooleanSetting(EDITOR_FORMAT_ON_SAVE, false);

  return (
    <section aria-labelledby="editor-saving-title">
      <h3 id="editor-saving-title" className="font-medium text-slate-100">Enregistrement</h3>

      <div className="mt-3 flex flex-col gap-4">
        <SwitchRow
          id="auto-save"
          label="Enregistrement automatique"
          hint="Enregistre le fichier après le délai ci-dessous sans modification. Désactivé : Ctrl+S (ou :w en mode Vim)."
          checked={autoSave}
          onChange={setAutoSave}
        />
        <AutoSaveDelayRow disabled={!autoSave} />
        <SwitchRow
          id="format-on-save"
          label="Formater à l'enregistrement"
          hint="Met en forme le fichier avant chaque enregistrement, si son serveur de langage sait formater (rust-analyzer, typescript-language-server…). Sans serveur, le fichier est enregistré tel quel."
          checked={formatOnSave}
          onChange={setFormatOnSave}
        />
        <LanguageOverrides />
      </div>
    </section>
  );
}

function AutoSaveDelayRow({ disabled }: { disabled: boolean }) {
  const [stored, setStored] = useTextSetting(EDITOR_AUTO_SAVE_DELAY);
  const delay = autoSaveDelay(stored);
  const [text, setText] = useState(String(delay));

  // Enregistré en quittant le champ ou avec Entrée, ramené entre les bornes et réaffiché.
  function commit() {
    const next = autoSaveDelay(text);
    setText(String(next));
    if (next !== delay || stored === '') setStored(String(next));
  }

  return (
    <label className="flex items-center justify-between gap-4">
      <span>
        <span className="text-slate-200">Délai d'enregistrement</span>
        <span id="auto-save-delay-hint" className="mt-1 block text-slate-400">
          Temps sans frappe avant l'enregistrement automatique, de {AUTO_SAVE_DELAY_MIN} à {AUTO_SAVE_DELAY_MAX.toLocaleString('fr-FR')} ms.
        </span>
      </span>
      <span className="flex w-40 shrink-0 items-center gap-2">
        <input
          type="number"
          inputMode="numeric"
          min={AUTO_SAVE_DELAY_MIN}
          max={AUTO_SAVE_DELAY_MAX}
          step={100}
          value={text}
          disabled={disabled}
          onChange={event => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={event => { if (event.key === 'Enter') commit(); }}
          aria-describedby="auto-save-delay-hint"
          className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-right tabular-nums text-slate-100 [color-scheme:dark] focus:border-sky-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span aria-hidden="true" className="text-slate-400">ms</span>
      </span>
    </label>
  );
}

// Langages dont un formateur externe existe (identifiants LSP, comme `languageIdOf`).
const FORMATTABLE_LANGUAGES = [
  ['typescript', 'TypeScript'],
  ['typescriptreact', 'TypeScript React'],
  ['javascript', 'JavaScript'],
  ['javascriptreact', 'JavaScript React'],
  ['json', 'JSON'],
  ['jsonc', 'JSON avec commentaires'],
  ['css', 'CSS'],
  ['scss', 'SCSS'],
  ['less', 'Less'],
  ['html', 'HTML'],
  ['vue', 'Vue'],
  ['python', 'Python'],
  ['rust', 'Rust'],
  ['go', 'Go'],
  ['c', 'C'],
  ['cpp', 'C++'],
] as const;

type FormatterInfo = { key: string; label: string };

const SELECT_CLASS = 'min-w-0 flex-1 cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 [color-scheme:dark] focus:border-sky-500 focus:outline-none';

function LanguageOverrides() {
  const [open, setOpen] = useState(false);
  const [stored, setStored] = useTextSetting(EDITOR_FORMATTERS);
  const choices = parseFormatters(stored);
  const rows = Object.entries(choices);
  const unused = FORMATTABLE_LANGUAGES.filter(([id]) => !(id in choices));

  // Une ligne par langage, dans l'ordre d'ajout ; changer de langage garde la place de la ligne.
  function update(language: string, next: [language: string, key: string] | null) {
    const entries = rows.flatMap(entry => entry[0] !== language ? [entry] : next ? [next] : []);
    setStored(JSON.stringify(Object.fromEntries(entries)));
  }

  function add() {
    const language = unused[0]?.[0];
    if (language) setStored(JSON.stringify({ ...choices, [language]: LANGUAGE_SERVER_FORMATTER }));
  }

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="language-overrides"
        onClick={() => setOpen(value => !value)}
        className="flex items-center gap-1.5 rounded-md px-2 py-1 -ml-2 text-sky-300 hover:bg-slate-700 hover:text-sky-200"
      >
        <Icon
          icon="hugeicons:chevron-right"
          aria-hidden="true"
          className={`size-4 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
        />
        Formateur par langage
      </button>

      {open && (
        <div id="language-overrides" className="mt-2 rounded-md border border-slate-700 bg-slate-900/50 p-3">
          <p id="language-overrides-hint" className="text-slate-400">
            Remplace le serveur de langage pour formater à l'enregistrement. Seuls les formateurs installés (dans le PATH) sont proposés.
            Commande personnalisée : <code className="text-slate-300">{'{file}'}</code> désigne le fichier
            (une copie, dans son dossier) ; sans <code className="text-slate-300">{'{file}'}</code>, le texte passe par l'entrée standard.
          </p>

          {rows.length > 0 && (
            <ul className="mt-3 flex flex-col gap-2">
              {rows.map(([language, key]) => (
                <FormatterRow
                  key={language}
                  language={language}
                  formatter={key}
                  // Langages libres, plus celui de la ligne : deux lignes n'ont jamais le même.
                  languages={FORMATTABLE_LANGUAGES.filter(([id]) => id === language || !(id in choices))}
                  onLanguage={next => update(language, [next, key])}
                  onFormatter={next => update(language, [language, next])}
                  onRemove={() => update(language, null)}
                />
              ))}
            </ul>
          )}

          <button
            type="button"
            onClick={add}
            disabled={unused.length === 0}
            className="mt-3 flex items-center gap-1.5 rounded-md border border-dashed border-slate-600 px-2.5 py-1.5 text-slate-300 hover:border-sky-500 hover:text-sky-200 disabled:pointer-events-none disabled:opacity-40"
          >
            <Icon icon="hugeicons:add-01" aria-hidden="true" className="size-4" />
            Ajouter un langage
          </button>
        </div>
      )}
    </div>
  );
}

type FormatterRowProps = {
  language: string;
  formatter: string;
  languages: readonly (typeof FORMATTABLE_LANGUAGES)[number][];
  onLanguage: (language: string) => void;
  onFormatter: (key: string) => void;
  onRemove: () => void;
};

function FormatterRow({ language, formatter, languages, onLanguage, onFormatter, onRemove }: FormatterRowProps) {
  // Formateurs installés pour ce langage ; null pendant la recherche.
  const [found, setFound] = useState<FormatterInfo[] | null>(null);
  const label = FORMATTABLE_LANGUAGES.find(([id]) => id === language)?.[1] ?? language;

  useEffect(() => {
    let active = true;
    setFound(null);
    invoke<FormatterInfo[]>('list_formatters', { language })
      .then(list => { if (active) setFound(list); })
      .catch(() => { if (active) setFound([]); });
    return () => { active = false; };
  }, [language]);

  const custom = formatter.startsWith(CUSTOM_FORMATTER);
  // Choix enregistré mais plus installé : le garder visible.
  const missing = found !== null && !custom && formatter !== LANGUAGE_SERVER_FORMATTER && formatter !== NO_FORMATTER
    && !found.some(item => item.key === formatter);

  return (
    <li className="flex items-center gap-3">
      <select
        value={language}
        onChange={event => onLanguage(event.target.value)}
        aria-label="Langage"
        aria-describedby="language-overrides-hint"
        className={SELECT_CLASS}
      >
        {languages.map(([id, name]) => (
          <option key={id} value={id}>{name}</option>
        ))}
      </select>
      <span aria-hidden="true" className="shrink-0 text-slate-500">→</span>
      {custom ? (
        <CustomCommand
          label={label}
          command={formatter.slice(CUSTOM_FORMATTER.length)}
          onCommand={command => onFormatter(CUSTOM_FORMATTER + command)}
          onList={() => onFormatter(LANGUAGE_SERVER_FORMATTER)}
        />
      ) : (
      <select
        value={formatter}
        onChange={event => onFormatter(event.target.value)}
        disabled={found === null}
        aria-label={`Formateur pour ${label}`}
        aria-describedby="language-overrides-hint"
        className={`${SELECT_CLASS} disabled:cursor-wait disabled:opacity-60`}
      >
        <option value={LANGUAGE_SERVER_FORMATTER}>Serveur de langage</option>
        {found?.map(item => (
          <option key={item.key} value={item.key}>{item.label}</option>
        ))}
        {missing && <option value={formatter}>{formatter} (introuvable)</option>}
        <option value={NO_FORMATTER}>Aucun</option>
        <option value={CUSTOM_FORMATTER}>Commande personnalisée…</option>
      </select>
      )}
      <button
        type="button"
        aria-label={`Retirer ${label}`}
        title="Retirer"
        onClick={onRemove}
        className="grid size-7 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-slate-700 hover:text-slate-100"
      >
        <Icon icon="hugeicons:cancel-01" aria-hidden="true" className="size-4" />
      </button>
    </li>
  );
}

type CustomCommandProps = {
  label: string;
  command: string;
  onCommand: (command: string) => void;
  onList: () => void;
};

// Remplace la liste des formateurs : la commande est enregistrée en quittant le champ ou avec Entrée.
function CustomCommand({ label, command, onCommand, onList }: CustomCommandProps) {
  const [text, setText] = useState(command);

  function commit() {
    if (text.trim() !== command) onCommand(text.trim());
  }

  return (
    <span className="flex min-w-0 flex-1 items-center gap-1">
      <input
        type="text"
        value={text}
        // Saisie demandée juste après le choix « Commande personnalisée… ».
        autoFocus={command === ''}
        placeholder="ruff format {file}"
        spellCheck={false}
        autoComplete="off"
        onChange={event => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={event => { if (event.key === 'Enter') commit(); }}
        aria-label={`Commande de formatage pour ${label}`}
        aria-describedby="language-overrides-hint"
        className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-['JetBrainsMono_Nerd_Font_Mono','CaskaydiaMono_Nerd_Font_Mono',Consolas,monospace] text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
      />
      <button
        type="button"
        aria-label={`Revenir à la liste des formateurs pour ${label}`}
        title="Revenir à la liste"
        onClick={onList}
        className="grid size-7 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-slate-700 hover:text-slate-100"
      >
        <Icon icon="hugeicons:arrow-reload-horizontal" aria-hidden="true" className="size-4" />
      </button>
    </span>
  );
}

type LanguageServerInfo = {
  key: string;
  label: string;
  program: string | null;
  path: string | null;
  candidates: string[];
  install: string;
};

function LanguageServersSetting() {
  // null pendant la recherche dans le PATH.
  const [servers, setServers] = useState<LanguageServerInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stored, setStored] = useTextSetting(CUSTOM_LANGUAGE_SERVERS);
  const custom = parseCustomServers(stored);
  const [adding, setAdding] = useState(false);

  function save(next: CustomLanguageServer[]) {
    setStored(JSON.stringify(next));
  }

  // Relu après une installation : le serveur installé doit passer au vert.
  const [detection, setDetection] = useState(0);
  useEffect(() => {
    let active = true;
    invoke<LanguageServerInfo[]>('list_language_servers')
      .then(list => { if (active) setServers(list); })
      .catch(err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [detection]);

  return (
    <section aria-labelledby="language-servers-title">
      <div className="flex items-center justify-between gap-4">
        <h3 id="language-servers-title" className="font-medium text-slate-100">Serveurs de langage</h3>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="flex items-center gap-1.5 rounded-md border border-slate-600 px-2.5 py-1 text-slate-200 hover:border-sky-500 hover:text-sky-200"
        >
          <Icon icon="hugeicons:add-01" aria-hidden="true" className="size-4" />
          Ajouter
        </button>
      </div>
      <p id="language-servers-hint" className="mt-1 text-slate-400">
        Complétion, survol, diagnostics et formatage. Cherchés dans le PATH ; un changement s'applique aux fichiers ouverts ensuite.
      </p>

      {servers === null && !error && <p className="mt-3 text-slate-400" role="status">Recherche des serveurs installés…</p>}
      {error && <p role="alert" className="mt-3 break-words text-xs text-red-300">{error}</p>}
      {servers && (
        <ul className="mt-3 flex flex-col gap-2">
          {servers.map(server => (
            <LanguageServerRow
              key={server.key}
              settingKey={server.key}
              name={server.label}
              program={server.program ?? server.candidates.join(', ')}
              path={server.path}
              missing="Introuvable dans le PATH."
              install={server.install}
              onInstall={() => invoke<void>('install_language_server', { language: server.key })
                .finally(() => setDetection(value => value + 1))}
            />
          ))}
          {custom.map(server => (
            <CustomServerRow
              key={server.id}
              server={server}
              onRemove={() => save(custom.filter(item => item.id !== server.id))}
            />
          ))}
        </ul>
      )}

      {adding && (
        <AddLanguageServerDialog
          onAdd={server => { save([...custom, server]); setAdding(false); }}
          onClose={() => setAdding(false)}
        />
      )}
    </section>
  );
}

// Serveur ajouté : chemin cherché dans le PATH, comme au lancement.
function CustomServerRow({ server, onRemove }: { server: CustomLanguageServer; onRemove: () => void }) {
  const [path, setPath] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    invoke<string | null>('locate_program', { name: server.command })
      .then(found => { if (active) setPath(found); })
      .catch(() => { if (active) setPath(null); });
    return () => { active = false; };
  }, [server.command]);

  const extensions = server.extensions.map(extension => `.${extension}`).join(', ');

  return (
    <LanguageServerRow
      settingKey={customServerKey(server)}
      name={`${server.name} (${extensions})`}
      program={[server.command, server.args].filter(Boolean).join(' ')}
      path={path}
      missing={`${server.command} est introuvable dans le PATH.`}
    >
      <button
        type="button"
        aria-label={`Retirer le serveur ${server.name}`}
        title="Retirer"
        onClick={onRemove}
        className="grid size-7 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-slate-700 hover:text-slate-100"
      >
        <Icon icon="hugeicons:cancel-01" aria-hidden="true" className="size-4" />
      </button>
    </LanguageServerRow>
  );
}

// Liste saisie « zig, .zon build.zig » → ["zig", "zon", …] (séparateurs : virgules et espaces).
function splitList(text: string, dropDots = false) {
  return text.split(/[\s,]+/).map(item => (dropDots ? item.replace(/^\.+/, '') : item).trim()).filter(Boolean);
}

const SERVER_FIELDS = [
  { name: 'name', label: 'Nom', placeholder: 'Zig', required: true },
  { name: 'command', label: 'Commande', placeholder: 'zls', required: true },
  { name: 'args', label: 'Arguments', placeholder: '--stdio', required: false },
  { name: 'extensions', label: 'Extensions de fichier', placeholder: 'zig, zon', required: true },
  { name: 'languageId', label: 'Identifiant de langage LSP', placeholder: 'zig', required: true },
  { name: 'rootMarkers', label: 'Marqueurs de racine', placeholder: 'build.zig', required: false },
] as const;

type AddLanguageServerDialogProps = {
  onAdd: (server: CustomLanguageServer) => void;
  onClose: () => void;
};

function AddLanguageServerDialog({ onAdd, onClose }: AddLanguageServerDialogProps) {
  const [error, setError] = useState<string | null>(null);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const extensions = splitList(text('extensions').toLowerCase(), true);
    if (!text('name') || !text('command') || !text('languageId') || extensions.length === 0) {
      setError('Nom, commande, extensions et identifiant de langage sont obligatoires.');
      return;
    }
    onAdd({
      id: crypto.randomUUID(),
      name: text('name'),
      command: text('command'),
      args: text('args'),
      extensions,
      languageId: text('languageId'),
      rootMarkers: splitList(text('rootMarkers')),
    });
  }

  return (
    <Modal labelledBy="add-server-title" describedBy="add-server-hint" onClose={onClose} className="w-[min(32rem,90vw)] p-4">
      <h3 id="add-server-title" className="text-base font-semibold">Ajouter un serveur de langage</h3>
      <p id="add-server-hint" className="mt-1 text-slate-400">
        Le serveur doit parler LSP sur son entrée et sa sortie standard. Il remplace celui prévu pour ces extensions.
      </p>

      <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-3">
        {SERVER_FIELDS.map((field, index) => (
          <label key={field.name} className="flex flex-col gap-1">
            <span className="text-slate-200">
              {field.label}
              {!field.required && <span className="text-slate-500"> (facultatif)</span>}
            </span>
            <input
              name={field.name}
              type="text"
              placeholder={field.placeholder}
              required={field.required}
              autoFocus={index === 0}
              spellCheck={false}
              autoComplete="off"
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </label>
        ))}

        {error && <p role="alert" className="text-xs text-red-300">{error}</p>}

        <div className="mt-2 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-slate-300 hover:bg-slate-700 hover:text-slate-100"
          >
            Annuler
          </button>
          <button type="submit" className="rounded-md bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500">
            Ajouter
          </button>
        </div>
      </form>
    </Modal>
  );
}

type LanguageServerRowProps = {
  settingKey: string;
  name: string;
  /** Programme lancé (ou candidats si rien n'est installé). */
  program: string;
  path: string | null;
  /** Texte affiché à la place du chemin quand le programme est introuvable. */
  missing: string;
  /** Commande d'installation, proposée tant que le programme est introuvable. */
  install?: string;
  onInstall?: () => Promise<void>;
  children?: ReactNode;
};

function LanguageServerRow({ settingKey, name, program, path, missing, install, onInstall, children }: LanguageServerRowProps) {
  const [enabled, setEnabled] = useBooleanSetting(languageServerSetting(settingKey), true);
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  function runInstall() {
    if (!onInstall) return;
    setInstalling(true);
    setInstallError(null);
    onInstall()
      .then(() => {
        setInstalled(true);
        notify.success(`${name} installé`);
      })
      .catch(err => {
        setInstallError(String(err));
        notify.error(`Installation de ${name} impossible : ${err}`);
      })
      .finally(() => setInstalling(false));
  }

  const id = `language-server-${settingKey.replace(/[^\w-]/g, '-')}`;
  const status = !path ? 'introuvable' : enabled ? 'détecté et actif' : 'désactivé';

  return (
    // Un encadré par serveur : nom et voyant à gauche, interrupteur tout à droite, détails dessous.
    <li className="rounded-md border border-slate-700 bg-slate-900/40 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span id={`${id}-name`} className="min-w-0 truncate text-slate-200">{name}</span>
        <span
          role="img"
          aria-label={status}
          title={status}
          className={`size-2 shrink-0 rounded-full ${!path ? 'bg-amber-400' : enabled ? 'bg-emerald-400' : 'bg-slate-500'}`}
        />
        <span className="flex-1" />
        {children}
        <input
          type="checkbox"
          role="switch"
          checked={enabled}
          onChange={event => setEnabled(event.target.checked)}
          aria-labelledby={`${id}-name`}
          aria-describedby={`${id}-details`}
          className={SWITCH_CLASS}
        />
      </div>
      <div id={`${id}-details`} className="mt-1 text-xs">
        <span className="block text-slate-300">{program}</span>
        <span className="block break-all font-['JetBrainsMono_Nerd_Font_Mono','CaskaydiaMono_Nerd_Font_Mono',Consolas,monospace] text-slate-500">
          {path ?? missing}
        </span>
      </div>

      {!path && install && onInstall && (
        <div className="mt-2 flex items-center gap-3 border-t border-slate-700/60 pt-2 text-xs">
          <p id={`${id}-install`} className="min-w-0 flex-1 text-slate-400">
            Installation :{' '}
            <code className="break-all font-['JetBrainsMono_Nerd_Font_Mono','CaskaydiaMono_Nerd_Font_Mono',Consolas,monospace] text-slate-300">
              {install}
            </code>
            {installed && !installing && (
              // Le PATH de Matrix date de son lancement : un nouveau dossier n'y est pas encore.
              <span role="status" className="mt-1 block text-amber-300">
                Installé, mais pas encore trouvé : redémarre Matrix pour relire le PATH.
              </span>
            )}
          </p>
          <button
            type="button"
            onClick={runInstall}
            disabled={installing}
            aria-describedby={`${id}-install`}
            className="flex shrink-0 items-center gap-1.5 rounded-md bg-sky-600 px-2.5 py-1 font-medium text-white hover:bg-sky-500 disabled:cursor-wait disabled:opacity-70"
          >
            {installing ? (
              <span
                aria-hidden="true"
                className="size-3 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none"
              />
            ) : (
              <Icon icon="hugeicons:add-01" aria-hidden="true" className="size-3.5" />
            )}
            {installing ? 'Installation…' : 'Installer'}
          </button>
        </div>
      )}
      {installError && (
        <p role="alert" className="mt-2 break-words text-xs text-red-300">{installError}</p>
      )}
    </li>
  );
}

function ThemeSetting() {
  const active = useActiveTheme();
  const [, setThemeId] = useTextSetting(THEME_ID);
  const [customRaw, setCustomRaw] = useTextSetting(CUSTOM_THEMES);
  const custom = parseCustomThemes(customRaw);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // Un thème personnel de même id est remplacé (réimport d'une version modifiée).
  function addTheme(theme: MatrixTheme) {
    setCustomRaw(JSON.stringify([...custom.filter(other => other.id !== theme.id), theme]));
    setThemeId(theme.id);
  }

  function removeTheme(id: string) {
    setCustomRaw(JSON.stringify(custom.filter(theme => theme.id !== id)));
    if (active.id === id) setThemeId(DEFAULT_THEME_ID);
  }

  async function importTheme(file: File) {
    setError(null);
    if (file.size > 256 * 1024) {
      setError('Fichier trop volumineux pour un thème (256 Kio au plus).');
      return;
    }
    let theme: MatrixTheme | string;
    try {
      theme = parseTheme(JSON.parse(await file.text()));
    } catch {
      theme = "Ce fichier n'est pas du JSON valide.";
    }
    if (typeof theme === 'string') setError(`Import impossible : ${theme}`);
    else if (BUILTIN_THEMES.some(builtin => builtin.id === theme.id)) setError(`Import impossible : l'id « ${theme.id} » est celui d'un thème intégré.`);
    else {
      addTheme(theme);
      notify.success(`Thème « ${theme.name} » importé`);
    }
  }

  return (
    <section aria-labelledby="theme-title">
      <div className="flex items-center justify-between gap-4">
        <h3 id="theme-title" className="font-medium text-slate-100">Thème</h3>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="flex items-center gap-1.5 rounded-md border border-slate-600 px-2.5 py-1 text-slate-200 hover:border-sky-500 hover:text-sky-200"
          >
            <Icon icon="hugeicons:file-import" aria-hidden="true" className="size-4" />
            Importer un thème Matrix
          </button>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="flex items-center gap-1.5 rounded-md border border-slate-600 px-2.5 py-1 text-slate-200 hover:border-sky-500 hover:text-sky-200"
          >
            <Icon icon="hugeicons:add-01" aria-hidden="true" className="size-4" />
            Créer
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = ''; // le même fichier pourra être réimporté
            if (file) void importTheme(file);
          }}
        />
      </div>
      <p className="mt-1 text-slate-400">Couleurs de l'interface, de l'éditeur et du terminal.</p>
      {error && <p role="alert" className="mt-2 break-words text-xs text-red-300">{error}</p>}

      <div role="radiogroup" aria-labelledby="theme-title" className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2">
        {[...BUILTIN_THEMES, ...custom].map(theme => (
          <ThemeCard
            key={theme.id}
            theme={theme}
            selected={theme.id === active.id}
            onSelect={() => setThemeId(theme.id)}
            onRemove={custom.includes(theme) ? () => removeTheme(theme.id) : undefined}
          />
        ))}
      </div>

      {creating && (
        <CreateThemeDialog
          base={active}
          onCreate={theme => { addTheme(theme); setCreating(false); }}
          onClose={() => setCreating(false)}
        />
      )}
    </section>
  );
}

type ThemeCardProps = { theme: MatrixTheme; selected: boolean; onSelect: () => void; onRemove?: () => void };

function ThemeCard({ theme, selected, onSelect, onRemove }: ThemeCardProps) {
  // Couleurs en style direct : l'aperçu montre le thème, pas celui qui est appliqué.
  const { background, card, primary, foreground, border } = theme.variants.dark.colors;
  return (
    <div className={`group relative rounded-md border-2 ${selected ? 'border-sky-500' : 'border-transparent hover:border-slate-600'}`}>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        title={theme.description}
        onClick={onSelect}
        className="block w-full overflow-hidden rounded text-left focus-visible:outline-2 focus-visible:outline-sky-400"
        style={{ background, color: foreground }}
      >
        <span aria-hidden="true" className="flex h-10 gap-1.5 p-2">
          <span className="flex-1 rounded-sm" style={{ background: card, border: `1px solid ${border}` }} />
          <span className="w-3 rounded-full" style={{ background: primary }} />
        </span>
        <span className="block truncate px-2 pb-1.5 text-xs font-medium">{theme.name}</span>
      </button>
      {onRemove && (
        <button
          type="button"
          aria-label={`Supprimer le thème ${theme.name}`}
          onClick={onRemove}
          className="absolute top-1 right-1 rounded bg-black/50 p-0.5 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
        >
          <Icon icon="hugeicons:cancel-01" aria-hidden="true" className="size-3.5" />
        </button>
      )}
    </div>
  );
}

// Couleurs de base demandées à la création ; les autres en sont déduites (`themeFrom`).
const PALETTE_FIELDS = [
  { name: 'background', label: 'Fond' },
  { name: 'card', label: 'Panneaux' },
  { name: 'muted', label: 'Survol' },
  { name: 'border', label: 'Bordures' },
  { name: 'foreground', label: 'Texte' },
  { name: 'mutedForeground', label: 'Texte secondaire' },
  { name: 'primary', label: 'Accent' },
] as const;

type CreateThemeDialogProps = { base: MatrixTheme; onCreate: (theme: MatrixTheme) => void; onClose: () => void };

function CreateThemeDialog({ base, onCreate, onClose }: CreateThemeDialogProps) {
  const [error, setError] = useState<string | null>(null);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    if (!text('name')) {
      setError('Donne un nom au thème.');
      return;
    }
    const [background, card, muted, border, foreground, mutedForeground, primary] = PALETTE_FIELDS.map(field => text(field.name));
    onCreate(themeFrom(`custom-${crypto.randomUUID().slice(0, 8)}`, text('name'), 'Thème personnel.', {
      background, card, muted, border, foreground, mutedForeground, primary,
    }));
  }

  // <input type="color"> n'accepte que #rrggbb : rgba() ou color-mix() repartent du noir.
  const initial = (name: (typeof PALETTE_FIELDS)[number]['name']) => {
    const value = base.variants.dark.colors[name];
    return /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000';
  };

  return (
    <Modal labelledBy="create-theme-title" describedBy="create-theme-hint" onClose={onClose} className="w-[min(28rem,90vw)] p-4">
      <h3 id="create-theme-title" className="text-base font-semibold">Créer un thème</h3>
      <p id="create-theme-hint" className="mt-1 text-slate-400">Part des couleurs du thème actuel ({base.name}).</p>

      <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-slate-200">Nom</span>
          <input
            name="name"
            type="text"
            placeholder="Mon thème"
            autoFocus
            autoComplete="off"
            className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          {PALETTE_FIELDS.map(field => (
            <label key={field.name} className="flex items-center gap-2">
              <input
                name={field.name}
                type="color"
                defaultValue={initial(field.name)}
                className="h-7 w-9 shrink-0 cursor-pointer rounded border border-slate-700 bg-transparent"
              />
              <span className="text-slate-200">{field.label}</span>
            </label>
          ))}
        </div>

        {error && <p role="alert" className="text-xs text-red-300">{error}</p>}

        <div className="mt-2 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-slate-300 hover:bg-slate-700 hover:text-slate-100"
          >
            Annuler
          </button>
          <button type="submit" className="rounded-md bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500">
            Créer
          </button>
        </div>
      </form>
    </Modal>
  );
}

function EditorThemeSetting() {
  const [theme, setTheme] = useChoiceSetting(EDITOR_THEME, EDITOR_THEME_KEYS, DEFAULT_EDITOR_THEME);
  const group = (dark: boolean) => EDITOR_THEMES.filter(option => option.dark === dark).map(option => (
    <option key={option.key} value={option.key}>{option.label}</option>
  ));

  return (
    <section aria-labelledby="editor-theme-title">
      <h3 id="editor-theme-title" className="font-medium text-slate-100">Thème de l'éditeur</h3>
      <div className="mt-3 flex items-center justify-between gap-4">
        <span>
          <span id="editor-theme-label" className="text-slate-200">Coloration syntaxique</span>
          <span id="editor-theme-hint" className="mt-1 block text-slate-400">
            Couleurs du code dans l'éditeur. Seul le thème par défaut reprend le fond de Matrix.
          </span>
        </span>
        <select
          aria-labelledby="editor-theme-label"
          aria-describedby="editor-theme-hint"
          value={theme}
          onChange={event => setTheme(event.target.value)}
          className={`${SELECT_CLASS} max-w-64`}
        >
          <optgroup label="Sombres">{group(true)}</optgroup>
          <optgroup label="Clairs">{group(false)}</optgroup>
        </select>
      </div>
    </section>
  );
}

function BackgroundImageSetting() {
  const [opacity, setOpacity] = useChoiceSetting(PANEL_OPACITY, PANEL_OPACITIES, '100');
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  function showPreview(image: Blob | undefined) {
    setPreview(old => {
      if (old) URL.revokeObjectURL(old);
      return image ? URL.createObjectURL(image) : null;
    });
  }

  useEffect(() => {
    let active = true;
    readBackgroundImage().then(image => { if (active) showPreview(image); }).catch(() => {});
    return () => {
      active = false;
      showPreview(undefined);
    };
  }, []);

  function change(image: File | null) {
    setError(null);
    if (image && !image.type.startsWith('image/')) {
      setError("Ce fichier n'est pas une image.");
      return;
    }
    setBackgroundImage(image)
      .then(() => showPreview(image ?? undefined))
      .catch(err => setError(`Impossible d'enregistrer l'image : ${String(err)}`));
  }

  return (
    <section aria-labelledby="background-image-title">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 id="background-image-title" className="font-medium text-slate-100">Image de fond</h3>
          <p className="mt-1 text-slate-400">
            Visible derrière la barre d'onglets, la barre d'état et les marges. Passe devant le fond Mica.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {preview && (
            <button
              type="button"
              onClick={() => change(null)}
              className="flex items-center gap-1.5 rounded-md border border-slate-600 px-2.5 py-1 text-slate-200 hover:border-red-400 hover:text-red-300"
            >
              <Icon icon="hugeicons:delete-02" aria-hidden="true" className="size-4" />
              Retirer
            </button>
          )}
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="flex items-center gap-1.5 rounded-md border border-slate-600 px-2.5 py-1 text-slate-200 hover:border-sky-500 hover:text-sky-200"
          >
            <Icon icon="hugeicons:image-add-01" aria-hidden="true" className="size-4" />
            {preview ? 'Changer' : 'Ajouter une image'}
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          hidden
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) change(file);
          }}
        />
      </div>
      {error && <p role="alert" className="mt-2 break-words text-xs text-red-300">{error}</p>}
      {preview && (
        <img src={preview} alt="Image de fond actuelle" className="mt-3 h-28 w-full rounded-md border border-slate-700 object-cover" />
      )}
      <div className="mt-4">
        <SliderRow
          id="panel-opacity"
          label="Opacité des panneaux"
          hint="Terminal, éditeur et explorateur, avec une image de fond ou le fond Mica."
          choices={PANEL_OPACITIES}
          value={opacity}
          fallback="100"
          format={value => `${value} %`}
          onChange={setOpacity}
        />
      </div>
    </section>
  );
}

function ShortcutsSetting() {
  return SHORTCUT_CATEGORIES.map(category => (
    <section key={category.id} aria-labelledby={`shortcuts-${category.id}-title`}>
      <h3 id={`shortcuts-${category.id}-title`} className="font-medium text-slate-100">{category.label}</h3>
      <ul className="mt-3 flex flex-col gap-1">
        {SHORTCUTS.filter(shortcut => shortcut.category === category.id).map(shortcut => (
          <ShortcutRow key={shortcut.id} id={shortcut.id} label={shortcut.label} />
        ))}
      </ul>
    </section>
  ));
}

function ShortcutRow({ id, label }: { id: ShortcutId; label: string }) {
  const [shortcut, setShortcut] = useShortcut(id);
  const shortcuts = useShortcutMap();
  const [recording, setRecording] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);

  // Enregistrement : la prochaine combinaison complète remplace le raccourci, Échap annule.
  // stopPropagation : Échap ne ferme pas le modal, et rien d'autre ne reçoit la frappe.
  function record(event: KeyboardEvent<HTMLButtonElement>) {
    if (!recording) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      setRecording(false);
      return;
    }
    const next = shortcutFromEvent(event);
    if (!next) return; // touche de modification seule : on attend la suite
    // Même portée (application, ou modal des tâches) : une combinaison, une seule action.
    const taken = conflictOf(shortcuts, id, next);
    setConflict(taken ? `${next} sert déjà à « ${taken.label} ».` : null);
    if (!taken) setShortcut(next);
    setRecording(false);
  }

  return (
    <li className="group flex items-center justify-between gap-4 rounded-md px-2 py-1.5 hover:bg-slate-800/60">
      <span className="flex flex-col">
        <span id={`shortcut-${id}`} className="text-slate-200">{label}</span>
        {conflict && <span role="alert" className="text-xs text-red-300">{conflict}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          aria-labelledby={`shortcut-${id}`}
          aria-describedby={`shortcut-${id}-value`}
          onClick={() => setRecording(true)}
          onKeyDown={record}
          {...{ [RECORDING_ATTRIBUTE]: recording ? '' : undefined }}
          onBlur={() => setRecording(false)}
          className={`min-w-28 rounded-md border px-2.5 py-1 text-center font-mono text-xs ${
            recording ? 'border-sky-500 text-sky-200' : 'border-slate-700 text-slate-300 hover:border-slate-500'
          }`}
        >
          <span id={`shortcut-${id}-value`} aria-live="polite">
            {recording ? 'Appuie sur les touches… (Échap : annuler)' : shortcut || 'Aucun'}
          </span>
        </button>
        <button
          type="button"
          aria-label={`Supprimer le raccourci « ${label} »`}
          title="Supprimer le raccourci"
          disabled={!shortcut}
          onClick={() => setShortcut('')}
          className="rounded p-1 text-slate-400 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:text-red-300 disabled:invisible motion-reduce:transition-none"
        >
          <Icon icon="hugeicons:delete-02" aria-hidden="true" className="size-4" />
        </button>
      </span>
    </li>
  );
}

function MicaSetting() {
  const [mica, setMica] = useState(readMica);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function change(enabled: boolean) {
    setPending(true);
    setError(null);
    applyMica(enabled)
      .then(() => setMica(enabled))
      .catch(err => setError(String(err)))
      .finally(() => setPending(false));
  }

  return (
    <section aria-labelledby="mica-title" className="rounded-md border border-slate-700 bg-slate-900/40 px-3 py-2.5">
      <label className="flex cursor-pointer items-center justify-between gap-4">
        <span>
          <span id="mica-title" className="font-medium text-slate-100">Fond Mica</span>
          <span id="mica-hint" className="mt-1 block text-slate-400">
            Fond d'écran du bureau visible, flouté, à travers la barre d'onglets, la barre d'état et les marges. Windows 11 uniquement.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={mica}
          disabled={pending}
          onChange={event => change(event.target.checked)}
          aria-describedby="mica-hint"
          className={SWITCH_CLASS}
        />
      </label>
      {error && <p role="alert" className="mt-2 break-words text-xs text-red-300">{error}</p>}
    </section>
  );
}

function StartupSetting() {
  // État lu dans Windows (clé Run) : l'utilisateur peut aussi le changer ailleurs.
  const [launchAtLogin, setLaunchAtLogin] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    invoke<boolean>('get_launch_at_login')
      .then(enabled => { if (active) setLaunchAtLogin(enabled); })
      .catch(err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, []);

  function change(enabled: boolean) {
    setError(null);
    invoke<void>('set_launch_at_login', { enabled })
      .then(() => {
        setLaunchAtLogin(enabled);
        notify.success(enabled ? "Matrix se lancera à l'ouverture de session" : "Lancement à l'ouverture de session désactivé");
      })
      .catch(err => setError(String(err)));
  }

  return (
    <section aria-labelledby="startup-title">
      <h3 id="startup-title" className="font-medium text-slate-100">Démarrage</h3>

      <div className="mt-3 flex flex-col gap-4">
        <SwitchRow
          id="launch-at-login"
          label="Lancer à l'ouverture de session"
          hint="Ouvre Matrix automatiquement au démarrage de Windows."
          checked={launchAtLogin ?? false}
          disabled={launchAtLogin === null}
          onChange={change}
        />
      </div>

      {error && (
        <p role="alert" className="mt-2 break-words text-xs text-red-300">{error}</p>
      )}
    </section>
  );
}

// Case à cocher native dessinée en interrupteur.
const SWITCH_CLASS = 'relative h-5 w-9 shrink-0 cursor-pointer appearance-none disabled:cursor-not-allowed disabled:opacity-50 rounded-full bg-slate-600 transition-colors checked:bg-sky-500 before:absolute before:top-0.5 before:left-0.5 before:size-4 before:rounded-full before:bg-white before:transition-transform checked:before:translate-x-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 motion-reduce:transition-none motion-reduce:before:transition-none';

type SwitchRowProps = {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
};

function SwitchRow({ id, label, hint, checked, disabled, onChange }: SwitchRowProps) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4">
      <span>
        <span className="text-slate-200">{label}</span>
        <span id={`${id}-hint`} className="mt-1 block text-slate-400">{hint}</span>
      </span>
      {/* Case à cocher native (clavier, lecteurs d'écran) dessinée en interrupteur. */}
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={event => onChange(event.target.checked)}
        aria-describedby={`${id}-hint`}
        className={SWITCH_CLASS}
      />
    </label>
  );
}
