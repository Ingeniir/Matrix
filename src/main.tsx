import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { restoreBackgroundImage } from "./utils/backgroundImage";
import { applyMica, readMica } from "./utils/mica";
import { applyZoom, readZoom } from "./utils/zoom";

// Zoom et fond Mica choisis dans les paramètres, conservés d'un lancement à l'autre.
void applyZoom(readZoom()).catch(() => {});
if (readMica()) void applyMica(true).catch(() => {});
void restoreBackgroundImage().catch(() => {});

if (import.meta.env.PROD) {
  document.addEventListener("contextmenu", (e) => e.preventDefault());
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
