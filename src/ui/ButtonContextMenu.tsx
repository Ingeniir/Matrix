import * as ContextMenu from "@radix-ui/react-context-menu";
import type { ReactElement } from "react";

export type MenuAction =
  // `event.preventDefault()` dans onSelect garde le menu ouvert.
  | { type: "item"; label: string; shortcut?: string; danger?: boolean; disabled?: boolean; onSelect: (event: Event) => void }
  | { type: "separator" };

type Props = {
  /** Élément déclencheur (le bouton existant) : il garde son style et ses props.
      Radix lui ajoute `data-state="open"` tant que le menu est ouvert. */
  children: ReactElement;
  actions: MenuAction[];
  onOpenChange?: (open: boolean) => void;
};

// Menu au clic droit sur un élément existant.
export function ButtonContextMenu({ children, actions, onOpenChange }: Props) {
  return (
    <ContextMenu.Root onOpenChange={onOpenChange}>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          // Ne pas rendre le focus au déclencheur : une action (renommer) peut ouvrir une saisie.
          onCloseAutoFocus={event => event.preventDefault()}
          className="z-50 min-w-48 overflow-hidden rounded-md border border-slate-700
                     bg-(--matrix-popover) p-1 text-[13px] text-slate-200 shadow-xl"
        >
          {actions.map((action, i) =>
            action.type === "separator" ? (
              <ContextMenu.Separator key={i} className="my-1 h-px bg-slate-700" />
            ) : (
              <ContextMenu.Item
                key={i}
                disabled={action.disabled}
                onSelect={action.onSelect}
                className={`flex cursor-default select-none items-center justify-between gap-4
                            rounded px-2 py-1 outline-none
                            data-[highlighted]:bg-slate-800
                            data-[disabled]:pointer-events-none data-[disabled]:opacity-40
                            ${action.danger ? "text-red-300 data-[highlighted]:bg-red-500/20" : ""}`}
              >
                {action.label}
                {action.shortcut && <span className="text-xs text-slate-500">{action.shortcut}</span>}
              </ContextMenu.Item>
            )
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
