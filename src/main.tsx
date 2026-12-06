import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { applyZoom, readZoom } from "./utils/zoom";

// Zoom choisi dans les paramètres, conservé d'un lancement à l'autre.
void applyZoom(readZoom()).catch(() => {});

if (import.meta.env.PROD) {
  document.addEventListener("contextmenu", (e) => e.preventDefault());
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
