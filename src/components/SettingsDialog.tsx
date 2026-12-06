import { Icon } from '@iconify/react';

import { Modal } from '../ui/Modal';

// Grand modal des paramètres, vide pour l'instant.
export default function SettingsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      labelledBy="settings-title"
      onClose={onClose}
      className="flex h-[min(40rem,80vh)] w-[min(56rem,90vw)] flex-col"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 px-4 py-3">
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

      <div className="grid flex-1 place-items-center p-4 text-slate-400">
        Aucun paramètre pour l'instant.
      </div>
    </Modal>
  );
}
