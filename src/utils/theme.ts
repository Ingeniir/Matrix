import { useLayoutEffect, useMemo } from 'react';

import { useTextSetting } from './settings';

/** Couleurs de l'interface d'un fichier de thème Matrix (`variants.dark.colors`). */
export const COLOR_KEYS = [
  'accent', 'accentForeground', 'background', 'border', 'card', 'cardForeground', 'foreground',
  'input', 'muted', 'mutedForeground', 'popover', 'popoverForeground', 'primary', 'primaryForeground',
  'ring', 'sidebar', 'sidebarAccent', 'sidebarBorder', 'sidebarForeground', 'sidebarPrimary', 'sidebarRing',
] as const;
const TERMINAL_KEYS = ['background', 'cursor', 'cursorAccent', 'foreground', 'selection'] as const;

export type ThemeColors = Record<(typeof COLOR_KEYS)[number], string>;
export type TerminalColors = Record<(typeof TERMINAL_KEYS)[number], string> & {
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: string;
};
type Variant = { colors: ThemeColors; terminal: TerminalColors };

/** Fichier de thème Matrix. Seule la variante sombre est utilisée (l'interface est sombre). */
export type MatrixTheme = {
  id: string;
  name: string;
  description?: string;
  variants: { dark: Variant };
};

/** Couleurs de base d'un thème ; les autres en sont déduites. */
type Palette = {
  background: string;
  /** Panneaux : explorateur, éditeur, terminal. */
  card: string;
  foreground: string;
  /** Survols, onglet actif, fond des modals. */
  muted: string;
  mutedForeground: string;
  border: string;
  primary: string;
  input?: string;
  popover?: string;
};

export function themeFrom(id: string, name: string, description: string, palette: Palette): MatrixTheme {
  const { background, card, foreground, muted, mutedForeground, border, primary } = palette;
  const popover = palette.popover ?? card;
  return {
    id,
    name,
    description,
    variants: {
      dark: {
        colors: {
          accent: muted, accentForeground: foreground,
          background, border, card, cardForeground: foreground, foreground,
          input: palette.input ?? `color-mix(in srgb, ${foreground} 22%, ${background})`,
          muted, mutedForeground,
          popover, popoverForeground: foreground,
          primary, primaryForeground: background, ring: primary,
          sidebar: card, sidebarAccent: muted, sidebarBorder: border,
          sidebarForeground: foreground, sidebarPrimary: primary, sidebarRing: primary,
        },
        terminal: {
          background: card,
          foreground,
          cursor: foreground,
          cursorAccent: background,
          selection: `${primary}4d`, // 30 % d'opacité ; xterm ne lit pas color-mix()
        },
      },
    },
  };
}

/** Thème d'origine : l'application telle qu'elle est sans thème (palette Tailwind, App.css). */
export const DEFAULT_THEME_ID = 'matrix';

export const BUILTIN_THEMES: MatrixTheme[] = [
  themeFrom(DEFAULT_THEME_ID, 'Matrix', "Thème d'origine de Matrix.", {
    background: '#0f172a', card: '#001b26', foreground: '#f1f5f9', muted: '#1e293b',
    mutedForeground: '#94a3b8', border: '#334155', primary: '#38bdf8', input: '#475569', popover: '#101418',
  }),
  themeFrom('xcode', 'Xcode', 'Inspiré du thème sombre par défaut de Xcode.', {
    background: '#1f1f24', card: '#292a30', foreground: '#dfdfe0', muted: '#2f3037',
    mutedForeground: '#9a9ba3', border: '#3a3b42', primary: '#4eb0cc',
  }),
  themeFrom('claude', 'Claude', 'Tons chauds et accent argile.', {
    background: '#262624', card: '#1f1e1d', foreground: '#f5f4ef', muted: '#30302e',
    mutedForeground: '#a6a39a', border: '#3e3e3a', primary: '#d97757',
  }),
  themeFrom('kanagawa', 'Kanagawa', 'Kanagawa Wave, inspiré de la Grande Vague.', {
    background: '#1f1f28', card: '#16161d', foreground: '#dcd7ba', muted: '#2a2a37',
    mutedForeground: '#a6a69c', border: '#363646', primary: '#7e9cd8',
  }),
  themeFrom('kanagawa-dragon', 'Kanagawa Dragon', 'Variante sombre et terreuse de Kanagawa.', {
    background: '#181616', card: '#0d0c0c', foreground: '#c5c9c5', muted: '#282727',
    mutedForeground: '#9e9b93', border: '#393836', primary: '#8ba4b0',
  }),
  themeFrom('tokyo-night', 'Tokyo Night', 'Les lumières de Tokyo la nuit.', {
    background: '#1a1b26', card: '#16161e', foreground: '#c0caf5', muted: '#292e42',
    mutedForeground: '#9aa5ce', border: '#3b4261', primary: '#7aa2f7',
  }),
  themeFrom('catppuccin', 'Catppuccin', 'Catppuccin Mocha.', {
    background: '#1e1e2e', card: '#181825', foreground: '#cdd6f4', muted: '#313244',
    mutedForeground: '#a6adc8', border: '#45475a', primary: '#89b4fa',
  }),
  themeFrom('rose-pine', 'Rosé Pine', 'Tons doux, pin et rose.', {
    background: '#191724', card: '#1f1d2e', foreground: '#e0def4', muted: '#26233a',
    mutedForeground: '#908caa', border: '#403d52', primary: '#c4a7e7',
  }),
  themeFrom('everforest', 'Everforest', 'Verts boisés, faible contraste.', {
    background: '#2d353b', card: '#272e33', foreground: '#d3c6aa', muted: '#343f44',
    mutedForeground: '#9da9a0', border: '#475258', primary: '#a7c080',
  }),
  themeFrom('nord', 'Nord', 'Palette arctique, bleus froids.', {
    background: '#2e3440', card: '#272c36', foreground: '#eceff4', muted: '#3b4252',
    mutedForeground: '#a3adc0', border: '#434c5e', primary: '#88c0d0',
  }),
  themeFrom('gruvbox', 'Gruvbox', 'Gruvbox Dark, tons rétro.', {
    background: '#282828', card: '#1d2021', foreground: '#ebdbb2', muted: '#3c3836',
    mutedForeground: '#a89984', border: '#504945', primary: '#fabd2f',
  }),
  themeFrom('dracula', 'Dracula', 'Le thème sombre aux accents violets.', {
    background: '#282a36', card: '#21222c', foreground: '#f8f8f2', muted: '#343746',
    mutedForeground: '#a4acc8', border: '#44475a', primary: '#bd93f9',
  }),
  themeFrom('solarized', 'Solarized', 'Solarized Dark.', {
    background: '#002b36', card: '#00212b', foreground: '#eee8d5', muted: '#073642',
    mutedForeground: '#93a1a1', border: '#0d4655', primary: '#268bd2',
  }),
  themeFrom('tide', 'Tide', 'Bleus profonds et accent turquoise.', {
    background: '#0b1a24', card: '#08141c', foreground: '#d6e7ee', muted: '#12293a',
    mutedForeground: '#8fa9b6', border: '#1d3a4d', primary: '#2dd4bf',
  }),
  themeFrom('sage', 'Sage', 'Verts sauge, calme et mat.', {
    background: '#1b211d', card: '#151a17', foreground: '#dfe6df', muted: '#252d27',
    mutedForeground: '#96a69a', border: '#333d35', primary: '#9ccfa0',
  }),
  themeFrom('caffeine', 'Caffeine', 'Bruns torréfiés et accent caramel.', {
    background: '#1e1915', card: '#171310', foreground: '#ede0d4', muted: '#2a231d',
    mutedForeground: '#ab9c8d', border: '#3b3129', primary: '#d4a373',
  }),
];

export const THEME_ID = 'matrix.theme.id';
export const CUSTOM_THEMES = 'matrix.theme.custom';

/** Une couleur CSS valide (hex, rgb(a), color-mix…) ; rien d'autre n'entre dans le style. */
function isColor(value: unknown): value is string {
  return typeof value === 'string' && CSS.supports('color', value);
}

/**
 * Lit un fichier de thème Matrix (variante `dark`) : toutes les couleurs de l'interface et
 * du terminal sont exigées. Renvoie un message d'erreur lisible sinon.
 */
export function parseTheme(raw: unknown): MatrixTheme | string {
  if (typeof raw !== 'object' || raw === null) return "Ce fichier n'est pas un thème Matrix.";
  const theme = raw as Record<string, unknown>;
  if (typeof theme.id !== 'string' || !theme.id.trim()) return 'Le thème doit avoir un « id ».';
  if (typeof theme.name !== 'string' || !theme.name.trim()) return 'Le thème doit avoir un « name ».';

  const variant = (theme.variants as { dark?: Record<string, unknown> } | undefined)?.dark;
  if (typeof variant !== 'object' || variant === null) return 'Le thème doit avoir une variante « dark ».';

  const colors = (variant.colors ?? {}) as Record<string, unknown>;
  const terminal = (variant.terminal ?? {}) as Record<string, unknown>;
  const badColor = COLOR_KEYS.find(key => !isColor(colors[key]));
  if (badColor) return `Couleur « colors.${badColor} » absente ou invalide.`;
  const badTerminal = TERMINAL_KEYS.find(key => !isColor(terminal[key]));
  if (badTerminal) return `Couleur « terminal.${badTerminal} » absente ou invalide.`;

  return {
    id: theme.id.trim(),
    name: theme.name.trim(),
    description: typeof theme.description === 'string' ? theme.description : undefined,
    variants: {
      dark: {
        colors: Object.fromEntries(COLOR_KEYS.map(key => [key, colors[key]])) as ThemeColors,
        terminal: Object.fromEntries(TERMINAL_KEYS.map(key => [key, terminal[key]])) as TerminalColors,
      },
    },
  };
}

/** Thèmes créés ou importés ; les entrées invalides sont ignorées. */
export function parseCustomThemes(raw: string): MatrixTheme[] {
  try {
    const value: unknown = JSON.parse(raw || '[]');
    if (!Array.isArray(value)) return [];
    return value.map(parseTheme).filter((theme): theme is MatrixTheme => typeof theme !== 'string');
  } catch {
    return [];
  }
}

const mix = (a: string, percent: number, b: string) => `color-mix(in srgb, ${a} ${percent}%, ${b})`;

/**
 * Variables CSS d'un thème : la palette Tailwind (`slate`, `sky`) qu'emploient toutes les
 * classes de l'interface, plus les couleurs propres à Matrix (App.css).
 */
function cssVariables({ colors, terminal }: Variant): Record<string, string> {
  const { background, foreground, mutedForeground, primary } = colors;
  return {
    '--color-slate-50': foreground,
    '--color-slate-100': foreground,
    '--color-slate-200': mix(foreground, 88, mutedForeground),
    '--color-slate-300': mix(foreground, 65, mutedForeground),
    '--color-slate-400': mutedForeground,
    '--color-slate-500': mix(mutedForeground, 70, background),
    '--color-slate-600': colors.input,
    '--color-slate-700': colors.border,
    '--color-slate-800': colors.muted,
    '--color-slate-900': background,
    '--color-slate-950': colors.sidebar,
    '--color-sky-100': mix(primary, 40, foreground),
    '--color-sky-200': mix(primary, 60, foreground),
    '--color-sky-300': mix(primary, 80, foreground),
    '--color-sky-400': primary,
    '--color-sky-500': primary,
    '--color-sky-600': mix(primary, 82, 'black'),
    '--color-sky-700': mix(primary, 62, 'black'),
    '--color-sky-900': mix(primary, 30, background),
    '--color-sky-950': mix(primary, 18, background),
    '--matrix-card': colors.card,
    '--matrix-popover': colors.popover,
    '--matrix-terminal': terminal.background,
  };
}

const APPLIED = Object.keys(cssVariables(BUILTIN_THEMES[0].variants.dark));

/** Thème choisi (intégrés puis personnels), le thème d'origine sinon. */
export function useActiveTheme(): MatrixTheme {
  const [id] = useTextSetting(THEME_ID);
  const [custom] = useTextSetting(CUSTOM_THEMES);
  return useMemo(
    () => [...BUILTIN_THEMES, ...parseCustomThemes(custom)].find(theme => theme.id === id) ?? BUILTIN_THEMES[0],
    [id, custom],
  );
}

/** Pose les variables du thème sur la racine du document, avant l'affichage (pas d'éclair). */
export function useApplyTheme(theme: MatrixTheme) {
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    // Thème d'origine : on retire tout, la palette Tailwind et App.css reprennent la main.
    if (theme.id === DEFAULT_THEME_ID) {
      for (const name of APPLIED) style.removeProperty(name);
      return;
    }
    for (const [name, value] of Object.entries(cssVariables(theme.variants.dark))) style.setProperty(name, value);
  }, [theme]);
}
