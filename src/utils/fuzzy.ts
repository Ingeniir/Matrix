// Recherche floue de fichiers, façon VS Code : les lettres tapées apparaissent dans l'ordre,
// pas forcément côte à côte (« cmdpal » trouve « CommandPalette.tsx »).

const SEPARATORS = new Set(['\\', '/', '.', '-', '_', ' ']);

/** Début de mot : début du texte, après un séparateur, ou majuscule après une minuscule. */
function isWordStart(text: string, index: number) {
  if (index === 0) return true;
  const previous = text[index - 1];
  const current = text[index];
  return SEPARATORS.has(previous) || (previous === previous.toLowerCase() && current !== current.toLowerCase());
}

/**
 * Score de `query` dans `text` (null si les lettres n'y sont pas toutes, dans l'ordre) et
 * positions des lettres trouvées. Chaque lettre préfère un début de mot, sinon la suite de la
 * précédente : points pour les débuts de mot et les lettres consécutives.
 */
function match(query: string, text: string): { score: number; positions: number[] } | null {
  const lowerText = text.toLowerCase();
  const positions: number[] = [];
  let score = 0;
  let from = 0;

  for (const char of query.toLowerCase()) {
    let at = lowerText.indexOf(char, from);
    if (at === -1) return null;
    // ponytail: choix glouton (début de mot proche, sinon première occurrence), pas
    // d'alignement optimal ; suffit pour des noms de fichiers.
    const previous = positions[positions.length - 1];
    if (previous === undefined || at !== previous + 1) {
      for (let next = at; next !== -1; next = lowerText.indexOf(char, next + 1)) {
        if (isWordStart(text, next)) {
          at = next;
          break;
        }
      }
    }
    score += isWordStart(text, at) ? 10 : 1;
    if (previous !== undefined && at === previous + 1) score += 5;
    positions.push(at);
    from = at + 1;
  }
  return { score, positions };
}

/**
 * Score d'un chemin relatif (`src\components\Palette.tsx`) : le nom du fichier compte
 * d'abord ; sinon le chemin entier, moins bien noté. Les chemins courts passent devant.
 * `positions` : lettres trouvées dans le chemin, pour les surligner.
 */
export function fuzzyScore(query: string, path: string): { score: number; positions: number[] } | null {
  const needle = query.replace(/\s+/g, '');
  if (!needle) return null;
  const nameStart = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1;

  const inName = match(needle, path.slice(nameStart));
  if (inName) {
    return {
      score: inName.score + 100 - path.length / 100,
      positions: inName.positions.map(position => position + nameStart),
    };
  }
  const inPath = match(needle, path);
  return inPath && { score: inPath.score - path.length / 100, positions: inPath.positions };
}
