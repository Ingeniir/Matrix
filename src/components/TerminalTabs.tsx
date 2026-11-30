import { Icon } from "@iconify/react";

export type TerminalTab = {
  key: number;
  cwd: string | null;
  exited: boolean;
};

type TerminalTabsProps = {
  tabs: TerminalTab[];
  activeKey: number | null;
  onSelect: (key: number) => void;
  onClose: (key: number) => void;
  onAdd: () => void;
};

const MENU_ID = 'new-terminal-menu';

function TerminalIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="4 17 10 11 4 5" />
      <line x1="12" y1="19" x2="20" y2="19" />
    </svg>
  );
}

function labelOf(tab: TerminalTab) {
  return tab.cwd?.split(/[\\/]/).filter(Boolean).pop() ?? 'pwsh';
}

// Barre d'onglets façon VS Code : un onglet par terminal, une croix pour le
// fermer, et « + » qui ouvre un menu (popover natif, ancré au bouton).
export default function TerminalTabs({ tabs, activeKey, onSelect, onClose, onAdd }: TerminalTabsProps) {
  return (
    <nav className="px-1 flex shrink-0 items-stretch border-b border-slate-700 bg-slate-900 text-sm">
      <div role="tablist" aria-label="Terminaux" className="flex min-w-0 overflow-x-auto">
        {tabs.map(tab => {
          const active = tab.key === activeKey;
          const label = labelOf(tab);

          return (
            <div
              key={tab.key}
              className={`group flex shrink-0 items-center gap-1 border-x rounded-t-md border-slate-700 pl-3 pr-1 ${active
                ? 'bg-[#001B26] text-slate-100 shadow-[inset_0_1px_0_#61AFEF]'
                : 'text-slate-400 hover:bg-slate-800'
                }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                title={tab.cwd ?? undefined}
                onClick={() => onSelect(tab.key)}
                className="flex items-center gap-2 py-1.5"
              >
                <TerminalIcon />
                <span className={tab.exited ? 'italic text-slate-500' : undefined}>
                  {label}
                  {tab.exited && ' (terminé)'}
                </span>
              </button>

              <button
                type="button"
                aria-label={`Fermer le terminal ${label}`}
                onClick={() => onClose(tab.key)}
                className={`rounded p-1 leading-none hover:bg-slate-700 focus:opacity-100 group-hover:opacity-100 ${active ? '' : 'opacity-0'
                  }`}
              >
                <Icon icon="ci:close-md" />
              </button>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        popoverTarget={MENU_ID}
        aria-label="Nouveau…"
        title="Nouveau…"
        style={{ anchorName: '--new-terminal' }}
        className="px-3 text-base text-slate-300 hover:bg-slate-800"
      >
        +
      </button>

      <div
        id={MENU_ID}
        popover="auto"
        role="menu"
        style={{
          positionAnchor: '--new-terminal',
          inset: 'auto',
          top: 'anchor(bottom)',
          left: 'anchor(left)',
          margin: '2px 0 0',
        }}
        className="min-w-40 rounded border border-slate-700 bg-slate-800 p-1 text-sm text-slate-100 shadow-lg"
      >
        <button
          type="button"
          role="menuitem"
          popoverTarget={MENU_ID}
          popoverTargetAction="hide"
          onClick={onAdd}
          className="flex w-full items-center gap-2 rounded px-3 py-1.5 text-left hover:bg-sky-700"
        >
          <TerminalIcon />
          Terminal
        </button>
      </div>
    </nav>
  );
}
