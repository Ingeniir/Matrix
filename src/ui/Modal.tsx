import { useEffect, useRef, type ReactNode } from 'react';

type ModalProps = {
  /** id du titre du modal (aria-labelledby). */
  labelledBy: string;
  describedBy?: string;
  onClose: () => void;
  /** Classes du panneau : taille, marges internes… */
  className: string;
  children: ReactNode;
};

// Modal centré. Pas de <dialog>.showModal() : il rendrait la barre de titre
// inerte et empêcherait de déplacer la fenêtre. Le voile passe donc sous la
// barre d'onglets (z-40 < z-50) ; Échap ou un clic sur le voile ferme.
export function Modal({ labelledBy, describedBy, onClose, className, children }: ModalProps) {
  const panel = useRef<HTMLDivElement>(null);
  // Dernier onClose, lu par l'écouteur enregistré une seule fois.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    // Le focus entre dans le modal, sauf si un champ (autoFocus) l'a déjà pris.
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();

    // Modal ouvert dans un autre : seul le dernier du document (le plus haut) se ferme.
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] === panel.current) close.current();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      className="fixed inset-0 z-40 grid place-items-center bg-black/40"
      onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={`rounded-lg border border-slate-700 bg-slate-800 text-sm text-slate-100 shadow-xl outline-none ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
