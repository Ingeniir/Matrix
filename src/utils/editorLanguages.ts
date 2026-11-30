import { languages } from '@codemirror/language-data';

// Tous les langages connus de CodeMirror (~150) ; chacun n'est téléchargé
// qu'à l'ouverture d'un fichier qui en a besoin (import dynamique, `.load()`).
// undefined : fichier inconnu, éditable en texte brut.
export function findLanguage(path: string) {
  const name = path.split(/[\\/]/).pop() ?? path;
  const extension = /\.([^.]+)$/.exec(name)?.[1].toLowerCase();

  return languages.find(language =>
    language.filename?.test(name) || (extension !== undefined && language.extensions.includes(extension)));
}

/**
 * Indentation dominante d'un fichier : tabulation, ou le pas d'espaces le plus
 * fréquent entre deux lignes (2 à 8). 4 espaces si rien ne ressort.
 */
export function detectIndent(text: string): string {
  const steps = new Map<number, number>();
  let tabs = 0;
  let previous = 0;

  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.trim() === '') continue;
    const indent = /^[ \t]*/.exec(line)![0];
    if (indent.startsWith('\t')) {
      tabs++;
      continue;
    }
    const step = Math.abs(indent.length - previous);
    if (step >= 2 && step <= 8) steps.set(step, (steps.get(step) ?? 0) + 1);
    previous = indent.length;
  }

  let best = 4;
  let bestCount = 0;
  let spaced = 0;
  for (const [step, count] of steps) {
    spaced += count;
    if (count > bestCount) [best, bestCount] = [step, count];
  }

  return tabs > spaced ? '\t' : ' '.repeat(best);
}
