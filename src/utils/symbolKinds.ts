// Genre (complétion, symbole) → lettre et couleur du badge, façon VS Code.
export const SYMBOL_BADGES: Record<string, [letter: string, color: string]> = {
  function: ['f', '#c586c0'],
  method: ['m', '#c586c0'],
  class: ['C', '#ee9d28'],
  enum: ['E', '#ee9d28'],
  interface: ['I', '#4fc1ff'],
  type: ['T', '#4ec9b0'],
  variable: ['v', '#75beff'],
  constant: ['c', '#4fc1ff'],
  property: ['p', '#9cdcfe'],
  namespace: ['{}', '#dcdcaa'],
  keyword: ['k', '#94a3b8'],
  text: ['abc', '#94a3b8'],
  snippet: ['<>', '#a3e635'],
  color: ['#', '#f472b6'],
  file: ['F', '#94a3b8'],
  folder: ['D', '#94a3b8'],
  event: ['e', '#fbbf24'],
};

// `SymbolKind` du protocole, à partir de 1 → [badge, nom lu à l'écran].
const KINDS: [badge: string, label: string][] = [
  ['file', 'fichier'], ['namespace', 'module'], ['namespace', 'espace de noms'], ['namespace', 'paquet'],
  ['class', 'classe'], ['method', 'méthode'], ['property', 'propriété'], ['property', 'champ'],
  ['method', 'constructeur'], ['enum', 'énumération'], ['interface', 'interface'], ['function', 'fonction'],
  ['variable', 'variable'], ['constant', 'constante'], ['text', 'chaîne'], ['constant', 'nombre'],
  ['constant', 'booléen'], ['variable', 'tableau'], ['namespace', 'objet'], ['property', 'clé'],
  ['constant', 'null'], ['constant', "valeur d'énumération"], ['class', 'structure'], ['event', 'événement'],
  ['function', 'opérateur'], ['type', 'paramètre de type'],
];

export function symbolKind(kind: number) {
  const [badge, label] = KINDS[kind - 1] ?? ['text', 'symbole'];
  const [letter, color] = SYMBOL_BADGES[badge];
  return { letter, color, label };
}
