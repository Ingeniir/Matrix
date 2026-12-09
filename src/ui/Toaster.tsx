import { Icon } from '@iconify/react';
import toast, { Toaster } from 'react-hot-toast';

type Kind = 'success' | 'error' | 'info';

// Noms écrits en toutes lettres : virtual:hugeicons n'embarque que ceux-là (vite.config.ts).
const ICONS: Record<Kind, { icon: string; color: string }> = {
  success: { icon: 'hugeicons:checkmark-circle-02', color: 'text-emerald-400' },
  error: { icon: 'hugeicons:alert-circle', color: 'text-red-400' },
  info: { icon: 'hugeicons:information-circle', color: 'text-sky-400' },
};

function show(kind: Kind, message: string) {
  const { icon, color } = ICONS[kind];
  // toast.custom : rendu entièrement en classes Tailwind, donc aux couleurs du thème actif.
  toast.custom(
    t => (
      <div
        role={kind === 'error' ? 'alert' : 'status'}
        className={`pointer-events-auto flex max-w-sm items-start gap-2 rounded-lg border border-slate-700 bg-(--matrix-popover) px-3 py-2 text-sm text-slate-100 shadow-xl transition-all duration-200 ${t.visible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'}`}
      >
        <Icon icon={icon} aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${color}`} />
        <p className="min-w-0 flex-1 break-words">{message}</p>
        <button
          type="button"
          aria-label="Fermer la notification"
          onClick={() => toast.dismiss(t.id)}
          className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <Icon icon="hugeicons:cancel-01" className="size-3.5" />
        </button>
      </div>
    ),
    // Une erreur reste plus longtemps : elle demande souvent une action.
    { duration: kind === 'error' ? 6000 : 3000 },
  );
}

/** Notifications de l'application (succès, erreur, information). */
export const notify = {
  success: (message: string) => show('success', message),
  error: (message: string) => show('error', message),
  info: (message: string) => show('info', message),
};

/** Conteneur des notifications, en bas à droite au-dessus de la barre d'état. */
export function AppToaster() {
  return <Toaster position="bottom-right" containerStyle={{ bottom: 32, right: 12 }} />;
}
