import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import "./App.css";

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const terminal = new Terminal({
      fontFamily: "Consolas, monospace",
      fontSize: 15,
      theme: { background: "#101418", foreground: "#e6edf3" },
    });

    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host);
    fit.fit();

    terminal.writeln("Matrix - affichage du terminal prêt.");
    terminal.writeln("PowerShell n'est pas encore connecté.");

    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host);

    return () => {
      observer.disconnect();
      terminal.dispose();
    };
  }, []);

  return <main ref={hostRef} className="terminal-host" aria-label="Terminal Matrix" />;
}