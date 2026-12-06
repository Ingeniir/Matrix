import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { readFileSync, readdirSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import type { Plugin } from "vite";
const host = process.env.TAURI_DEV_HOST;

/**
 * `virtual:hugeicons` : seulement les icônes hugeicons citées dans `src` (« hugeicons:nom »),
 * au lieu des 3,4 Mo du jeu complet. Relu quand un fichier de `src` change.
 */
// Collections chargées par addCollection (main.tsx, ExplorerIcon.tsx) ; `virtual` : ce module.
const EMBEDDED_PREFIXES = ["hugeicons", "catppuccin", "virtual"];

function hugeicons(): Plugin {
  const id = "virtual:hugeicons";
  // Chemins absolus : en dev, un chemin relatif passé à addWatchFile est pris pour un import.
  let root = "";
  return {
    name: "matrix-hugeicons",
    configResolved: config => {
      root = config.root;
    },
    resolveId: source => (source === id ? `\0${id}` : null),
    load(resolved) {
      if (resolved !== `\0${id}`) return null;
      const set = JSON.parse(readFileSync(`${root}/node_modules/@iconify-json/hugeicons/icons.json`, "utf8"));
      const names = new Set<string>();
      // Toute icône absente du bundle serait demandée à l'API Iconify, bloquée par la CSP :
      // le build échoue plutôt que de livrer une icône vide (fermeture d'onglet en 1.0.0).
      const problems: string[] = [];
      for (const file of readdirSync(`${root}/src`, { recursive: true }) as string[]) {
        if (!/\.tsx?$/.test(file)) continue;
        const path = `${root}/src/${file.replaceAll("\\", "/")}`;
        this.addWatchFile(path);
        const text = readFileSync(path, "utf8");
        for (const [, name] of text.matchAll(/hugeicons:([a-z0-9-]+)/g)) names.add(name);
        // « préfixe:nom » entre guillemets : seules hugeicons et catppuccin sont embarquées.
        for (const [, prefix, name] of text.matchAll(/["'`]([a-z0-9]+(?:-[a-z0-9]+)*):([a-z0-9]+(?:-[a-z0-9]+)*)["'`]/g)) {
          if (!EMBEDDED_PREFIXES.includes(prefix)) problems.push(`${file} : « ${prefix}:${name} » n'est pas embarquée`);
        }
      }
      const icons: Record<string, unknown> = {};
      const aliases: Record<string, { parent: string }> = {};
      for (const name of names) {
        const alias = set.aliases?.[name];
        if (alias) aliases[name] = alias;
        const parent = alias?.parent ?? name;
        if (set.icons[parent]) icons[parent] = set.icons[parent];
        else problems.push(`« hugeicons:${name} » n'existe pas`);
      }
      if (problems.length > 0) this.error(`Icônes indisponibles hors ligne :\n${problems.join("\n")}`);
      const subset = { prefix: set.prefix, width: set.width, height: set.height, icons, aliases };
      return `export const icons = ${JSON.stringify(subset)};`;
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), tailwindcss(), hugeicons()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // Application de bureau : le bundle est lu sur le disque local, pas téléchargé.
  // Découper en morceaux n'y gagnerait rien ; avertir seulement au-delà de 4 Mo.
  build: { chunkSizeWarningLimit: 4096 },
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
        protocol: "ws",
        host,
        port: 1421,
      }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
