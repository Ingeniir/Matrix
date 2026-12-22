import { Icon } from '@iconify/react';
import { useEffect, useRef, useState } from 'react';

import { cloneGitRepository } from '../api/git';
import { Modal } from '../ui/Modal';
import { notify } from '../ui/Toaster';

type CloneRepositoryModalProps = {
  /** Dossier courant : le dépôt est cloné dans un de ses sous-dossiers. */
  parent: string;
  onCloned: () => void;
  onClose: () => void;
};

// Fermer pendant le clonage ne l'interrompt pas : le résultat arrive par notification.
export default function CloneRepositoryModal({ parent, onCloned, onClose }: CloneRepositoryModalProps) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function submit() {
    if (busy || url.trim() === '') return;
    setBusy(true);
    setError(null);
    try {
      const name = await cloneGitRepository(parent, url.trim());
      notify.success(`Dépôt « ${name} » cloné`);
      onCloned();
      if (mounted.current) onClose();
    } catch (err) {
      if (mounted.current) {
        setError(String(err));
        setBusy(false);
      } else {
        notify.error(`Clonage impossible : ${err}`);
      }
    }
  }

  return (
    <Modal
      labelledBy="clone-title"
      describedBy="clone-target"
      onClose={onClose}
      className="w-[min(32rem,90vw)] p-4"
    >
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <h2 id="clone-title" className="font-semibold text-slate-100">Cloner un dépôt</h2>
        <p id="clone-target" className="mb-3 break-all text-xs text-slate-400">Dans {parent}</p>

        <input
          autoFocus
          value={url}
          disabled={busy}
          onChange={event => {
            setUrl(event.target.value);
            setError(null);
          }}
          placeholder="https://github.com/utilisateur/projet.git"
          aria-label="URL du dépôt distant"
          aria-invalid={error !== null}
          spellCheck={false}
          autoComplete="off"
          className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1.5 text-slate-100 outline-none placeholder:text-slate-500 focus:border-sky-500 disabled:opacity-60"
        />

        {error && <p role="alert" className="mt-2 break-words text-xs text-red-300">{error}</p>}

        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded px-3 py-1 text-slate-300 hover:bg-slate-700"
          >
            {busy ? 'Continuer en arrière-plan' : 'Annuler'}
          </button>
          <button
            type="submit"
            disabled={busy || url.trim() === ''}
            aria-busy={busy}
            className="flex cursor-pointer items-center gap-2 rounded bg-sky-600 px-3 py-1 font-semibold text-white hover:bg-sky-500 disabled:cursor-default disabled:opacity-40"
          >
            {busy && <Icon icon="hugeicons:loading-03" aria-hidden="true" className="animate-spin" />}
            {busy ? 'Clonage…' : 'Cloner'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
