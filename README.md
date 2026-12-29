# Matrix

Application de bureau **centrée sur le terminal** : un PowerShell occupe la fenêtre, l'explorateur
suit chacun de vos `cd` et un éditeur intégré ouvre les fichiers d'un clic. Construite avec
Tauri 2 (Rust) et React.

> Cible actuelle : **Windows uniquement** (PowerShell, chemins `C:\…`).

## Fonctionnalités

### Terminal
- PowerShell 7 (repli sur Windows PowerShell) **avec votre profil** : oh-my-posh, starship, PSReadLine…
- Autres terminaux au choix dans les paramètres : Invite de commandes, Git Bash.
- Onglets, volets divisés à droite ou en bas, échange et navigation entre volets.
- Police Nerd Font et couleurs reprises de Windows Terminal, recherche dans la sortie (`Ctrl+F`).
- Au lancement, le premier terminal rouvre le dernier dossier où vous étiez, et les fichiers
  ouverts dans l'éditeur sont repris.

### Explorateur
- Arborescence du **dossier courant du terminal**, rechargée à chaque prompt.
- Création de fichiers et de dossiers, recherche par nom, fichiers cachés affichables.
- Badges Git (ajouté, modifié, supprimé…) sur les fichiers et les dossiers.
- Panneau Git : indexer, désindexer et committer sans quitter l'application ; changer de branche
  ou en créer une depuis le nom de la branche.

### Éditeur
- CodeMirror avec ~140 langages chargés à la demande et de nombreux thèmes.
- Sauvegarde automatique après une seconde d'inactivité, `Ctrl+S`, détection des conflits
  (fichier modifié sur le disque entre-temps) et fins de ligne d'origine conservées.
- Serveurs de langage (LSP) installés sur votre machine : complétion, survol, diagnostics,
  signatures. Serveurs personnalisés ajoutables dans les paramètres.
- Formatage via Prettier, rustfmt, Ruff, Black, gofmt, clang-format ou une commande personnalisée.

### Plan et symboles
- L'onglet **Plan** de la barre latérale liste les fonctions et classes du fichier affiché.
- `Ctrl+Shift+O` va à un symbole du fichier, `Ctrl+Shift+S` à un symbole du projet (« @ » et « # »
  dans la palette). Un serveur de langage est nécessaire.

### Problèmes du projet
- `Ctrl+Shift+M` ou le compteur du pied de l'éditeur liste les erreurs et avertissements de tout le
  projet pour TypeScript, Python (Pyright) et Rust. Les autres serveurs de langage ne signalent en
  général que les fichiers ouverts.

### Aides dans le code
- Au bout de la ligne du curseur : l'auteur, la date et le message de son dernier commit.
- Types déduits et noms de paramètres dans le code, si le serveur de langage les donne
  (TypeScript, Rust…), et guides d'indentation.
- Les trois se désactivent dans Paramètres, section Édition.

### Deux onglets côte à côte
- `Ctrl+Alt+D` ou le bouton du pied de l'éditeur garde l'onglet affiché à droite ; les autres
  (fichiers, terminaux) s'ouvrent à gauche. Même raccourci pour revenir à un seul.

### Recherche dans les fichiers
- `Ctrl+Shift+P` : cherche un texte dans tout le projet (casse, mot entier, expression régulière),
  sans les fichiers ignorés par Git.

### Palette de commandes
- `Ctrl+P` : recherche floue des fichiers du projet, depuis la racine du dépôt Git
  (`cmdpal` trouve `CommandPalette.tsx`).
- Tapez `>` en tête pour lancer n'importe quelle commande de l'application.

### Personnalisation
- 16 thèmes intégrés (Catppuccin, Tokyo Night, Kanagawa, Rosé Pine, Nord, Gruvbox, Dracula…),
  création et import de thèmes au format JSON Matrix.
- Fond Mica (Windows 11), image de fond, opacité des panneaux, zoom.
- Tous les raccourcis sont modifiables ou supprimables dans les paramètres.
- Lancement à l'ouverture de session.
- Mise à jour proposée au lancement quand une nouvelle version sort sur GitHub, installée en un clic.
- Notifications discrètes (toasts) aux couleurs du thème pour les actions importantes.

## Prérequis

- **Windows 10 ou 11** (Mica : Windows 11 uniquement).
- [Rust](https://rustup.rs/) stable, 1.85 ou plus récent (édition 2024).
- [Node.js](https://nodejs.org/) et [pnpm](https://pnpm.io/).
- Les [prérequis Tauri pour Windows](https://tauri.app/start/prerequisites/) : outils de build
  C++ de Visual Studio et WebView2 (déjà présent sur Windows 11).
- Recommandé : [PowerShell 7](https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-windows)
  et une [Nerd Font](https://www.nerdfonts.com/).
- Optionnel : les serveurs de langage et formateurs de vos langages, accessibles dans le `PATH`.

## Installation et lancement

```bash
pnpm install
pnpm tauri dev        # lance Vite (port 1420) et l'application
```

## Build et tests

```bash
pnpm build                                # vérifie les types (tsc) et construit le frontend
pnpm tauri build                          # installateur : src-tauri/target/release/bundle/nsis/Matrix_<version>_x64-setup.exe
cd src-tauri && cargo test                # tests unitaires + test d'intégration PowerShell
cd src-tauri && cargo test -- --ignored   # tests qui chargent votre profil PowerShell (lents)
cd src-tauri && cargo clippy              # lint Rust
```

## Raccourcis par défaut

| Section | Action | Raccourci |
|---|---|---|
| Général | Ouvrir la palette de commandes | `Ctrl+P` |
| Général | Rechercher dans les fichiers | `Ctrl+Shift+P` |
| Général | Afficher les problèmes du projet | `Ctrl+Shift+M` |
| Général | Aller à un symbole du fichier | `Ctrl+Shift+O` |
| Général | Aller à un symbole du projet | `Ctrl+Shift+S` |
| Général | Ouvrir les paramètres | `Ctrl+,` |
| Général | Afficher / masquer le panneau Git | `Ctrl+G` |
| Onglets | Nouvel onglet de terminal | `Ctrl+T` |
| Onglets | Nouvel onglet d'éditeur | `Ctrl+E` |
| Onglets | Fermer l'onglet ou le volet | `Ctrl+W` |
| Onglets | Rouvrir l'onglet fermé | `Ctrl+Shift+T` |
| Onglets | Onglet suivant / précédent | `Ctrl+Shift+K` / `Ctrl+Shift+J` |
| Volets | Diviser le terminal à droite | `Alt+Shift+D` |
| Volets | Diviser le terminal en bas | `Ctrl+Shift+D` |
| Volets | Volet de gauche / de droite | `Alt+←` / `Alt+→` |
| Volets | Échanger avec le volet voisin | `Ctrl+Alt+←↑→↓` |
| Terminal | Effacer le terminal | `Ctrl+Shift+R` |
| Affichage | Zoom avant / arrière / réinitialiser | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` |
| Affichage | Afficher / masquer l'explorateur | `Ctrl+B` |
| Affichage | Aller à l'explorateur / revenir | `Ctrl+Shift+E` |
| Affichage | Afficher / masquer les fichiers cachés | `Ctrl+Shift+.` |
| Éditeur | Annuler / Rétablir | `Ctrl+Z` / `Ctrl+Y` |
| Éditeur | Enregistrer le fichier | `Ctrl+S` |
| Éditeur | Rechercher (éditeur et terminal) | `Ctrl+F` |
| Éditeur | Proposer la complétion | `Ctrl+Space` |
| Affichage | Garder l'onglet à droite / revenir à un seul | `Ctrl+Alt+D` |
| Éditeur | Trouver les références dans le projet | `Shift+F12` |
| Éditeur | Aller à la définition / revenir | `F12` / `Ctrl+F12` |

## Architecture

```
src-tauri/src/          Backend Rust : seule autorité sur le disque et les processus
  lib.rs                Commandes Tauri, garde-fou des chemins (resolve_local_path)
  terminal.rs           Sessions PTY (une par volet), suivi du dossier courant
  content_search.rs     Recherche dans le contenu des fichiers
  explorer.rs           Listage, recherche et liste des fichiers du projet
  editor.rs             Lecture / écriture atomique des fichiers texte
  git.rs                État Git, indexation, commit
  lsp.rs, formatter.rs  Serveurs de langage et formateurs (liste fermée, cherchés dans le PATH)

src/                    Frontend React (webview, non fiable)
  App.tsx               Onglets, volets, dossier courant suivi
  components/           Terminal (xterm.js), explorateur, éditeur, palette, paramètres
  utils/                Thèmes, raccourcis, recherche floue, réglages, LSP
```

Le dossier courant est suivi grâce au prompt : Matrix enveloppe le `prompt` de votre shell pour
écrire un titre `Matrix:CWD:<n°>:<chemin>` que le frontend écoute.

**Sécurité** : tout chemin venant du webview est validé côté Rust (chemin local absolu, sans `..`,
sans chemin réseau) ; le webview ne peut lancer qu'un serveur de langage d'une liste fermée.

## Contribuer

- Une branche par fonctionnalité (`feat/…`, `fix/…`, `docs/…`), fusion par PR vers `main`.
- Commits [Conventional Commits](https://www.conventionalcommits.org/fr/) en français, à
  l'infinitif : `feat: enregistrer automatiquement après une seconde d'inactivité`.
- Avant une PR : `pnpm build`, `cargo test` et `cargo clippy` passent.
