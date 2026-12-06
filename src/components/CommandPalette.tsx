import { useState } from 'react';

import { Modal } from '../ui/Modal';
import { SHORTCUTS, SHORTCUT_CATEGORIES, useShortcutMap, type ShortcutId } from '../utils/shortcuts';

// Hors palette : actions propres au texte de l'éditeur (raccourcis CodeMirror), commande sans
// action pour l'instant, et la palette elle-même.
const EXCLUDED = new Set<ShortcutId>(['commandPalette', 'findInFiles', 'undo', 'redo', 'saveFile', 'triggerCompletion']);

const COMMANDS = SHORTCUTS.filter(command => !EXCLUDED.has(command.id)).map(command => ({
  ...command,
  section: SHORTCUT_CATEGORIES.find(category => category.id === command.category)?.label ?? '',
}));

/** Tous les mots de la recherche apparaissent dans le nom ou la section (casse et accents ignorés). */
function matches(text: string, query: string) {
  const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const haystack = normalize(text);
  return normalize(query).split(/\s+/).filter(Boolean).every(word => haystack.includes(word));
}

type CommandPaletteProps = {
  /** Ferme la palette ; `command` est lancée une fois le focus rendu à l'onglet. */
  onClose: (command?: ShortcutId) => void;
};

export default function CommandPalette({ onClose }: CommandPaletteProps) {
  const shortcuts = useShortcutMap();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const results = COMMANDS.filter(command => matches(`${command.section} ${command.label}`, query));
  const current = Math.min(selected, results.length - 1);

  return (
    <Modal labelledBy="command-palette-title" onClose={() => onClose()} className="w-[min(36rem,90vw)] self-start mt-[12vh] p-2">
      <h2 id="command-palette-title" className="sr-only">Palette de commandes</h2>
      <input
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="command-palette-list"
        aria-activedescendant={results[current] ? `command-${results[current].id}` : undefined}
        aria-label="Rechercher une commande"
        placeholder="Rechercher une commande…"
        spellCheck={false}
        autoComplete="off"
        value={query}
        onChange={event => {
          setQuery(event.target.value);
          setSelected(0);
        }}
        onKeyDown={event => {
          const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
          if (step && results.length > 0) {
            event.preventDefault();
            setSelected((current + step + results.length) % results.length);
          } else if (event.key === 'Enter' && results[current]) {
            event.preventDefault();
            onClose(results[current].id);
          }
        }}
        className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
      />
      <ul id="command-palette-list" role="listbox" aria-label="Commandes" className="mt-2 flex max-h-[50vh] flex-col gap-0.5 overflow-auto">
        {results.map((command, index) => (
          <li
            key={command.id}
            id={`command-${command.id}`}
            role="option"
            aria-selected={index === current}
            ref={element => { if (index === current) element?.scrollIntoView({ block: 'nearest' }); }}
            onMouseMove={() => setSelected(index)}
            onClick={() => onClose(command.id)}
            className={`flex cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 ${index === current ? 'bg-sky-700 text-white' : 'text-slate-300'}`}
          >
            <span className="shrink-0 opacity-60">{command.section} :</span>
            <span className="truncate">{command.label}</span>
            {shortcuts[command.id] && (
              <kbd className="ml-auto shrink-0 rounded border border-current/30 px-1.5 font-mono text-[11px] opacity-80">
                {shortcuts[command.id]}
              </kbd>
            )}
          </li>
        ))}
        {results.length === 0 && <li className="px-3 py-1.5 text-slate-400">Aucune commande trouvée.</li>}
      </ul>
    </Modal>
  );
}
