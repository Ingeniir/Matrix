import { addCollection } from "@iconify/react";
import { icons as hugeicons } from "@iconify-json/hugeicons";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { restoreBackgroundImage } from "./utils/backgroundImage";
import { applyMica, readMica } from "./utils/mica";
import { applyZoom, readZoom } from "./utils/zoom";

// Icônes de l'interface embarquées : sans cela, Iconify les télécharge depuis son API, ce que
// la CSP interdit (aucun contenu distant).
// ponytail: tout le jeu (3,4 Mo, lu une fois au lancement) pour ~25 icônes ; extraire
// celles utilisées au build si le démarrage en pâtit.
addCollection(hugeicons);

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
