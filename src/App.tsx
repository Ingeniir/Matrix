import { useRef, useState } from 'react';

import ExplorerSidebar from './components/ExplorerSidebar';
import FilePreview from './components/FilePreview';
import TerminalTabs, { type TerminalTab } from './components/TerminalTabs';
import TerminalView from './components/TerminalView';
import { OpenFileContext } from './context/openFileContext';

import './App.css';

export default function App() {
  const nextKey = useRef(2);

  const [tabs, setTabs] = useState<TerminalTab[]>([{ key: 1, cwd: null, exited: false }]);
  const [activeKey, setActiveKey] = useState<number | null>(1);
  const [revision, setRevision] = useState(0);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [dirty, setDirty] = useState<boolean>(false);
  const [pendingPath, setPendingPath] = useState<string | null>(null);

  // L'explorateur suit le dossier du terminal affiché.
  const cwd = tabs.find(tab => tab.key === activeKey)?.cwd ?? null;

  function requestOpen(path: string) {
    if (path === openPath) {
      setPendingPath(null);
      return;
    }

    if (dirty) {
      setPendingPath(path);
      return;
    }

    setPendingPath(null)
    setOpenPath(path);
  }

  function updateTab(key: number, patch: Partial<TerminalTab>) {
    setTabs(current => current.map(tab => (tab.key === key ? { ...tab, ...patch } : tab)));
  }

  function addTerminal() {
    const key = nextKey.current++;
    setTabs(current => [...current, { key, cwd: null, exited: false }]);
    setActiveKey(key);
  }

  function closeTerminal(key: number) {
    const index = tabs.findIndex(tab => tab.key === key);
    const rest = tabs.filter(tab => tab.key !== key);

    setTabs(rest);
    if (key === activeKey) {
      // Comme VS Code : l'onglet voisin prend le relais.
      setActiveKey(rest[Math.min(index, rest.length - 1)]?.key ?? null);
    }
  }

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-[#101418] text-slate-100">
      <TerminalTabs
        tabs={tabs}
        activeKey={activeKey}
        onSelect={setActiveKey}
        onClose={closeTerminal}
        onAdd={addTerminal}
      />

      {pendingPath && (
        <div className="flex flex-wrap items-center gap-3 bg-amber-950 px-3 py-2 text-sm text-amber-100">
          <p>
            Ouvrir {pendingPath.split(/[\\/]/).pop()} et abandonner
            les modifications du fichier actuel ?
          </p>

          <button
            type="button"
            className="rounded bg-slate-700 px-2 py-1"
            onClick={() => setPendingPath(null)}
          >
            Rester sur le fichier
          </button>

          <button
            type="button"
            className="rounded border border-amber-400 px-2 py-1"
            onClick={() => {
              setDirty(false);
              setOpenPath(pendingPath);
              setPendingPath(null);
            }}
          >
            Abandonner et ouvrir
          </button>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(9rem,22%)_minmax(0,1fr)]">
        <OpenFileContext.Provider value={requestOpen}>
          <ExplorerSidebar
            key={cwd ?? ''}
            cwd={cwd}
            revision={revision}
            onRefresh={() => setRevision(value => value + 1)}
          />
        </OpenFileContext.Provider>

        <div className="flex min-h-0 min-w-0 flex-col gap-2 p-2">
          <div className={openPath ? 'grid min-h-0 flex-1' : 'hidden'}>
            {openPath && <FilePreview key={openPath} path={openPath} onDirtyChange={setDirty} />}
          </div>

          {/* Tous les terminaux restent montés : changer d'onglet ou ouvrir un
              fichier ne recrée pas xterm.js ni PowerShell. */}
          <div className="grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)] overflow-hidden rounded-lg border border-slate-700 bg-[#001B26]">
            {tabs.map(tab => (
              <TerminalView
                key={tab.key}
                active={tab.key === activeKey}
                onCwd={path => {
                  updateTab(tab.key, { cwd: path });
                  setRevision(value => value + 1);
                }}
                onExit={() => updateTab(tab.key, { exited: true })}
              />
            ))}

            {tabs.length === 0 && (
              <p className="place-self-center text-sm text-slate-400">
                Aucun terminal ouvert. Utilise « + » pour en créer un.
              </p>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
