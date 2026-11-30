import { Icon } from "@iconify/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

const appWindow = getCurrentWindow();

// Boutons de la fenêtre sans cadre natif (decorations: false), à droite de la barre d'onglets.
// Fermer passe par close() : onCloseRequested (App.tsx) demande encore confirmation.
export default function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    const sync = () => appWindow.isMaximized().then(value => { if (active) setMaximized(value); });

    void sync();
    appWindow.onResized(() => void sync())
      .then(stop => { if (active) unlisten = stop; else stop(); })
      .catch(() => { });

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Boutons arrondis, centrés verticalement : ils ne touchent ni le haut ni le bas de la barre.
  const button = 'rounded-md p-1.5 text-slate-300 hover:bg-slate-700 hover:text-slate-100';

  return (
    <div className="flex shrink-0 translate-y-1 items-center gap-1 px-1.5 relative before:absolute before:inset-y-1.5 before:left-0 before:w-px before:bg-slate-700">
      <button type="button" aria-label="Réduire" title="Réduire" onClick={() => void appWindow.minimize()} className={button}>
        <Icon icon="hugeicons:minus-sign" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={maximized ? 'Restaurer' : 'Agrandir'}
        title={maximized ? 'Restaurer' : 'Agrandir'}
        onClick={() => void appWindow.toggleMaximize()}
        className={button}
      >
        <Icon icon="hugeicons:square" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="Fermer la fenêtre"
        title="Fermer"
        onClick={() => void appWindow.close()}
        className="rounded-md p-1.5 text-slate-300 hover:bg-red-400/20 hover:text-red-200"
      >
        <Icon icon="hugeicons:cancel-01" aria-hidden="true" />
      </button>
    </div>
  );
}
