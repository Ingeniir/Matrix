import { Icon } from '@iconify/react';
import { useRef, useState, type KeyboardEvent } from 'react';

import { Modal } from '../ui/Modal';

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
        className="grid flex-1 place-items-center overflow-auto p-4 text-slate-400"
      >
        Aucun paramètre « {section.label} » pour l'instant.
      </div>
    </Modal>
  );
}
