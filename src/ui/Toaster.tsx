import { Icon as IconifyIcon } from '@iconify/react';
import { memo, useState } from 'react';
import toast, { Toaster } from 'react-hot-toast';

// Iconify recrée le SVG (objet Trusted Types neuf) à chaque rendu, donc React réécrit son
// innerHTML. Or react-hot-toast remesure le toast à chaque mutation de son contenu puis le
// re-rend : boucle sans fin de reflows forcés, qui gèle l'app quand l'éditeur est monté.
// Mémoïsée, l'icône n'est rendue qu'une fois et la boucle s'arrête.
const Icon = memo(IconifyIcon);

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

function UpdateToast({ id, visible, version, install }: {
  id: string;
  visible: boolean;
  version: string;
  install: () => Promise<unknown>;
}) {
  const [installing, setInstalling] = useState(false);

  async function start() {
    setInstalling(true);
    try {
      // En cas de succès, l'installateur ferme l'application : rien d'autre à faire.
      await install();
    } catch (error) {
      setInstalling(false);
      show('error', String(error));
    }
  }

  return (
    <div
      role="status"
      className={`pointer-events-auto flex max-w-sm items-start gap-2 rounded-lg border border-slate-700 bg-(--matrix-popover) px-3 py-2 text-sm text-slate-100 shadow-xl transition-all duration-200 ${visible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'}`}
    >
      <Icon icon="hugeicons:download-04" aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-sky-400" />
      <div className="min-w-0 flex-1">
        <p>
          Matrix <span className="font-semibold text-sky-300">{version}</span> est disponible.
        </p>
        <button
          type="button"
          onClick={start}
          disabled={installing}
          className="mt-1.5 inline-flex items-center gap-1.5 rounded bg-sky-500 px-2 py-0.5 text-xs font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-70"
        >
          {installing && <Icon icon="hugeicons:loading-03" aria-hidden="true" className="size-3.5 animate-spin" />}
          {installing ? 'Téléchargement…' : 'Mettre à jour'}
        </button>
      </div>
      <button
        type="button"
        aria-label="Plus tard"
        onClick={() => toast.dismiss(id)}
        disabled={installing}
        className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
      >
        <Icon icon="hugeicons:cancel-01" className="size-3.5" />
      </button>
    </div>
  );
}

/** Notifications de l'application (succès, erreur, information, mise à jour). */
export const notify = {
  success: (message: string) => show('success', message),
  error: (message: string) => show('error', message),
  info: (message: string) => show('info', message),
  /** Reste affichée jusqu'à « Mettre à jour » ou « Plus tard » ; `install` lance la mise à jour. */
  update: (version: string, install: () => Promise<unknown>) =>
    toast.custom(t => <UpdateToast id={t.id} visible={t.visible} version={version} install={install} />, {
      id: 'update',
      duration: Infinity,
    }),
};

/** Conteneur des notifications, en bas à droite au-dessus de la barre d'état. */
export function AppToaster() {
  return <Toaster position="bottom-right" containerStyle={{ bottom: 32, right: 12 }} />;
}
