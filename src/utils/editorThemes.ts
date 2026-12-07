import { catppuccinFrappe, catppuccinLatte, catppuccinMacchiato, catppuccinMocha } from '@catppuccin/codemirror';
import * as themes from '@uiw/codemirror-themes-all';
import { EditorView, Prec, type Extension } from '@uiw/react-codemirror';

/** Thème par défaut : Catppuccin Mocha sur le fond de l'application. */
export const DEFAULT_EDITOR_THEME = 'catppuccin-mocha';

// Catppuccin peint la ligne active d'un fond opaque : la sélection, dessinée sous les lignes,
// y disparaît (et reste à peine visible ailleurs). Ligne active translucide, sélection plus nette.
const catppuccinSelection = Prec.highest(EditorView.theme({
  '.cm-activeLine': { backgroundColor: '#6699ff0b' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: '#6699ff4d',
  },
}));

/** Thèmes de coloration de l'éditeur : clé enregistrée, libellé, extension CodeMirror. */
export const EDITOR_THEMES: { key: string; label: string; dark: boolean; extension: Extension }[] = [
  { key: DEFAULT_EDITOR_THEME, label: 'Catppuccin Mocha (fond de Matrix)', dark: true, extension: [catppuccinMocha, catppuccinSelection] },
  { key: 'catppuccin-macchiato', label: 'Catppuccin Macchiato', dark: true, extension: [catppuccinMacchiato, catppuccinSelection] },
  { key: 'catppuccin-frappe', label: 'Catppuccin Frappé', dark: true, extension: [catppuccinFrappe, catppuccinSelection] },
  { key: 'abcdef', label: 'Abcdef', dark: true, extension: themes.abcdef },
  { key: 'abyss', label: 'Abyss', dark: true, extension: themes.abyss },
  { key: 'androidstudio', label: 'Android Studio', dark: true, extension: themes.androidstudio },
  { key: 'andromeda', label: 'Andromeda', dark: true, extension: themes.andromeda },
  { key: 'atomone', label: 'Atom One', dark: true, extension: themes.atomone },
  { key: 'aura', label: 'Aura', dark: true, extension: themes.aura },
  { key: 'basic-dark', label: 'Basic Dark', dark: true, extension: themes.basicDark },
  { key: 'bespin', label: 'Bespin', dark: true, extension: themes.bespin },
  { key: 'console-dark', label: 'Console Dark', dark: true, extension: themes.consoleDark },
  { key: 'copilot', label: 'Copilot', dark: true, extension: themes.copilot },
  { key: 'darcula', label: 'Darcula', dark: true, extension: themes.darcula },
  { key: 'dracula', label: 'Dracula', dark: true, extension: themes.dracula },
  { key: 'duotone-dark', label: 'Duotone Dark', dark: true, extension: themes.duotoneDark },
  { key: 'github-dark', label: 'GitHub Dark', dark: true, extension: themes.githubDark },
  { key: 'gruvbox-dark', label: 'Gruvbox Dark', dark: true, extension: themes.gruvboxDark },
  { key: 'kimbie', label: 'Kimbie', dark: true, extension: themes.kimbie },
  { key: 'material-dark', label: 'Material Dark', dark: true, extension: themes.materialDark },
  { key: 'monokai', label: 'Monokai', dark: true, extension: themes.monokai },
  { key: 'monokai-dimmed', label: 'Monokai Dimmed', dark: true, extension: themes.monokaiDimmed },
  { key: 'nord', label: 'Nord', dark: true, extension: themes.nord },
  { key: 'okaidia', label: 'Okaidia', dark: true, extension: themes.okaidia },
  { key: 'red', label: 'Red', dark: true, extension: themes.red },
  { key: 'solarized-dark', label: 'Solarized Dark', dark: true, extension: themes.solarizedDark },
  { key: 'sublime', label: 'Sublime', dark: true, extension: themes.sublime },
  { key: 'tokyo-night', label: 'Tokyo Night', dark: true, extension: themes.tokyoNight },
  { key: 'tokyo-night-storm', label: 'Tokyo Night Storm', dark: true, extension: themes.tokyoNightStorm },
  { key: 'tomorrow-night-blue', label: 'Tomorrow Night Blue', dark: true, extension: themes.tomorrowNightBlue },
  { key: 'vscode-dark', label: 'VS Code Dark', dark: true, extension: themes.vscodeDark },
  { key: 'white-dark', label: 'White Dark', dark: true, extension: themes.whiteDark },
  { key: 'xcode-dark', label: 'Xcode Dark', dark: true, extension: themes.xcodeDark },
  { key: 'catppuccin-latte', label: 'Catppuccin Latte', dark: false, extension: [catppuccinLatte, catppuccinSelection] },
  { key: 'basic-light', label: 'Basic Light', dark: false, extension: themes.basicLight },
  { key: 'bbedit', label: 'BBEdit', dark: false, extension: themes.bbedit },
  { key: 'console-light', label: 'Console Light', dark: false, extension: themes.consoleLight },
  { key: 'duotone-light', label: 'Duotone Light', dark: false, extension: themes.duotoneLight },
  { key: 'eclipse', label: 'Eclipse', dark: false, extension: themes.eclipse },
  { key: 'github-light', label: 'GitHub Light', dark: false, extension: themes.githubLight },
  { key: 'gruvbox-light', label: 'Gruvbox Light', dark: false, extension: themes.gruvboxLight },
  { key: 'material-light', label: 'Material Light', dark: false, extension: themes.materialLight },
  { key: 'noctis-lilac', label: 'Noctis Lilac', dark: false, extension: themes.noctisLilac },
  { key: 'quietlight', label: 'Quiet Light', dark: false, extension: themes.quietlight },
  { key: 'solarized-light', label: 'Solarized Light', dark: false, extension: themes.solarizedLight },
  { key: 'tokyo-night-day', label: 'Tokyo Night Day', dark: false, extension: themes.tokyoNightDay },
  { key: 'vscode-light', label: 'VS Code Light', dark: false, extension: themes.vscodeLight },
  { key: 'white-light', label: 'White Light', dark: false, extension: themes.whiteLight },
  { key: 'xcode-light', label: 'Xcode Light', dark: false, extension: themes.xcodeLight },
];

export const EDITOR_THEME_KEYS = EDITOR_THEMES.map(theme => theme.key);
