import { languages } from '@codemirror/language-data';

// Tous les langages connus de CodeMirror (~150) ; chacun n'est téléchargé
// qu'à l'ouverture d'un fichier qui en a besoin (import dynamique).
export function loadLanguage(path: string) {
  const name = path.split(/[\\/]/).pop() ?? path;
  const extension = /\.([^.]+)$/.exec(name)?.[1].toLowerCase();

  const description = languages.find(language =>
    language.filename?.test(name) || (extension !== undefined && language.extensions.includes(extension)));

  // Fichier inconnu : éditable en texte brut.
  return description ? description.load() : Promise.resolve(null);
}
