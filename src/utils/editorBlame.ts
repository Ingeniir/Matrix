import {
  Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type Extension, type ViewUpdate,
} from '@uiw/react-codemirror';

import { getGitLineBlame } from '../api/git';
import type { GitLineBlame } from '../types/git';
import { gitRefreshed } from './editorGitGutter';
import { relativeTime } from './relativeTime';

/** Pause du curseur avant d'interroger Git : parcourir le fichier ne lance rien. */
const DELAY = 400;

class BlameNote extends WidgetType {
  readonly blame: GitLineBlame;

  constructor(blame: GitLineBlame) {
    super();
    this.blame = blame;
  }

  eq(other: BlameNote) {
    return other.blame.id === this.blame.id;
  }

  toDOM() {
    const { id, author, time, summary } = this.blame;
    const element = document.createElement('span');
    element.className = 'cm-line-blame';
    element.textContent = `${author}, ${relativeTime(time)} · ${summary}`;
    element.title = `${id.slice(0, 7)} — ${new Date(time * 1000).toLocaleString('fr')}`;
    return element;
  }

  // Un clic sur la note place le curseur en fin de ligne, comme à côté du texte.
  ignoreEvent() {
    return false;
  }
}

const blameTheme = EditorView.theme({
  '.cm-line-blame': { marginLeft: '3em', opacity: '0.45', fontStyle: 'italic', fontSize: '0.9em' },
});

/** Au bout de la ligne du curseur : auteur, date et message de son dernier commit. Rien si elle n'est pas committée. */
export function lineBlame(path: string): Extension {
  const plugin = ViewPlugin.define(view => {
    let latest = 0;
    let timer: number | undefined;
    const lineOf = () => view.state.doc.lineAt(view.state.selection.main.head);
    let line = lineOf().number;

    function schedule() {
      // Rend obsolète toute réponse encore attendue.
      const request = ++latest;
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        // Fichier supprimé, Git absent… : pas de note, la marge Git le signale déjà.
        const blame = await getGitLineBlame(path, view.state.doc.toString(), line).catch(() => null);
        if (request !== latest) return;
        value.decorations = blame
          ? Decoration.set(Decoration.widget({ widget: new BlameNote(blame), side: 2 }).range(lineOf().to))
          : Decoration.none;
        view.dispatch({}); // redessine
      }, DELAY);
    }

    const value = {
      decorations: Decoration.none as DecorationSet,
      update(update: ViewUpdate) {
        const asked = update.transactions.some(tr => tr.effects.some(effect => effect.is(gitRefreshed)));
        const moved = lineOf().number !== line;
        if (!update.docChanged && !moved && !asked) return;
        line = lineOf().number;
        // Indexation, commit… : la note affichée reste en place jusqu'à la réponse.
        if (update.docChanged || moved) value.decorations = Decoration.none;
        schedule();
      },
      destroy() {
        latest++;
        window.clearTimeout(timer);
      },
    };
    schedule();
    return value;
  }, { decorations: value => value.decorations });

  return [plugin, blameTheme];
}
