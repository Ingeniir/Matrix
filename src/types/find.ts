/** Recherche dans un onglet (fichier) ou un volet de terminal, pilotée par le champ de la barre d'onglets. */
export type Finder = {
  /**
   * Sélectionne et fait défiler jusqu'au résultat suivant (ou précédent). `incremental` :
   * la saisie continue, le résultat courant reste retenu s'il correspond encore.
   * Renvoie false si rien ne correspond ; une recherche vide efface la sélection.
   */
  find: (query: string, backwards: boolean, incremental: boolean) => boolean;
  /** Rend le clavier au terminal ou à l'éditeur. */
  focus: () => void;
};
