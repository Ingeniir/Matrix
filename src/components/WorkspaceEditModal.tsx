import { Modal } from '../ui/Modal';
import { usePendingEdit } from '../utils/workspaceEdit';

/** Liste des fichiers qu'un renommage ou une correction va modifier, avant de l'appliquer. */
export default function WorkspaceEditModal() {
  const edit = usePendingEdit();
  if (!edit) return null;

  const { title, button, files, answer } = edit;
  const closed = files.filter(file => !file.open).length;

  return (
    <Modal
      labelledBy="workspace-edit-title"
      describedBy="workspace-edit-summary"
      onClose={() => answer(false)}
      className="w-[min(40rem,90vw)] p-4"
    >
      <h2 id="workspace-edit-title" className="break-words font-semibold">{title}</h2>
      <p id="workspace-edit-summary" className="mt-1 text-xs text-slate-400">
        {files.length} fichier{files.length > 1 ? 's' : ''} à modifier.
        {closed > 0 && ` Ctrl+Z n'annulera pas les changements dans les fichiers fermés (${closed}).`}
      </p>

      <ul className="mt-3 max-h-[50vh] overflow-auto rounded border border-slate-700 bg-slate-900 py-1">
        {files.map(({ path, count, open }) => {
          const cut = path.lastIndexOf('\\');
          return (
            <li key={path} title={path} className="flex items-baseline gap-2 px-3 py-1">
              <span className="shrink-0">{path.slice(cut + 1)}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-slate-500">{path.slice(0, cut)}</span>
              {!open && <span className="shrink-0 text-xs text-amber-300">fermé</span>}
              <span className="shrink-0 text-xs text-slate-400">{count}</span>
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          onClick={() => answer(false)}
          className="cursor-pointer rounded px-3 py-1 text-slate-300 hover:bg-slate-700"
        >
          Annuler
        </button>
        <button
          type="button"
          autoFocus
          // Entrée restée enfoncée depuis le champ ne doit pas valider.
          onKeyDown={event => { if (event.repeat) event.preventDefault(); }}
          onClick={() => answer(true)}
          className="cursor-pointer rounded bg-sky-600 px-3 py-1 font-semibold text-white hover:bg-sky-500"
        >
          {button}
        </button>
      </div>
    </Modal>
  );
}
