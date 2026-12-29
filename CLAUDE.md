# CLAUDE.md — Matrix

## Rôle

Tu travailles comme **ingénieur·e développeur·se d'applications desktop Tauri 2** (Rust + React/TypeScript).
Tu raisonnes en frontière de confiance : le webview est non fiable, le backend Rust est la seule
autorité sur le disque, les processus et le système. Tu privilégies le code court, lisible et testé,
et tu ne touches qu'à ce que la tâche exige.

## Le produit

Matrix est une application **centrée sur le terminal** :

- un terminal PowerShell (xterm.js ↔ pseudoconsole Rust) occupe la zone principale ;
- une **barre latérale** affiche l'arborescence du **dossier courant du terminal** et la suit à chaque `cd` ;
- un **éditeur intégré** (CodeMirror) ouvre, modifie et enregistre les fichiers cliqués dans l'explorateur.

Cible actuelle : **Windows uniquement** (PowerShell, chemins `C:\…`).

## Stack

| Couche | Outils |
|---|---|
| Shell desktop | Tauri 2, `tauri-plugin-opener`, `tauri-plugin-autostart`, `tauri-plugin-updater` et `tauri-plugin-dialog` (pilotés côté Rust, sans permission webview) |
| Backend | Rust édition 2024, `portable-pty`, `serde`, `tempfile`, `git2`, `regex` (recherche dans le contenu), `notify` (surveillance du dépôt : rien au repos, contrairement à un sondage) |
| Frontend | React 19, TypeScript 6, Vite 8 (port fixe 1420) |
| Style | Tailwind CSS v4 via `@tailwindcss/vite` (pas de `tailwind.config`, juste `@import "tailwindcss"` dans `App.css`) |
| Terminal | `@xterm/xterm` + `@xterm/addon-fit` |
| Éditeur | `@uiw/react-codemirror` + `@codemirror/language-data` (~140 langages chargés à la demande), thèmes `@catppuccin/codemirror` (Mocha par défaut, fond de l'app conservé) et `@uiw/codemirror-themes-all` (choix dans les paramètres, `utils/editorThemes.ts`) |
| LSP | `@codemirror/lsp-client` (complétion, survol, diagnostics, signature) ↔ serveurs installés par l'utilisateur |
| Icônes | `@iconify/react`, `@iconify-json/*`, `find-file-icon` |
| Notifications | `react-hot-toast` (`toast.custom` en classes Tailwind, icônes hugeicons) via `notify` de `ui/Toaster.tsx` |
| Paquets | **pnpm** |

## Commandes

```bash
pnpm install
pnpm tauri dev                 # lance Vite + l'app
pnpm build                     # tsc + vite build (vérifie les types)
cd src-tauri && cargo test     # tests unitaires + tests/powershell_pty.rs (Windows)
cd src-tauri && cargo test -- --ignored   # tests qui chargent le profil PowerShell local (lents)
cd src-tauri && cargo clippy   # lint Rust
```

Avant de déclarer une tâche finie : `pnpm build` et `cargo test` passent.

### Publier une version (mise à jour automatique)

1. Monter la version dans `package.json`, `src-tauri/Cargo.toml` et `src-tauri/tauri.conf.json`.
2. Construire signé (clé privée hors dépôt, `~/.tauri/matrix.key`, sans mot de passe) :
   `$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content -Raw ~/.tauri/matrix.key; $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''; pnpm tauri build`
3. `pnpm release:latest` → `src-tauri/target/release/bundle/nsis/latest.json`.
4. Release GitHub `v<version>` avec `Matrix_<version>_x64-setup.exe` **et** `latest.json` : les versions installées la proposent au lancement.

Perdre la clé privée = plus aucune mise à jour possible pour les versions installées (la clé publique est dans `tauri.conf.json`).

## Architecture

```
src-tauri/src/
  lib.rs        Builder Tauri, enregistrement des commandes, resolve_local_path (garde-fou des chemins)
  terminal.rs   Sessions PTY PowerShell par id (une par onglet) : start/write/resize/close_terminal, toutes fermées à la destruction de la fenêtre
  formatter.rs  Formateurs en ligne de commande (liste fermée, stdin → stdout, cherchés dans le PATH)
  lsp.rs        Serveurs de langage de l'utilisateur (liste fermée, cherchés dans le PATH), racine du projet, cadrage Content-Length
  content_search.rs  Recherche de texte dans le projet (sans les fichiers ignorés par Git, 8 fils, 2 000 résultats max, positions UTF-16)
  explorer.rs   list_directory : dossiers d'abord, puis tri par nom
  watcher.rs    Surveille le dépôt du cwd (ou le cwd seul hors dépôt), ignore les fichiers ignorés par Git et .git hors index/HEAD/refs, un signal par rafale → `revision` + 1
  scoped.rs     Terminal express (Ctrl+M) : commande PowerShell ponctuelle (-NoProfile) lancée dans le projet du fichier, `cd` bornés au dépôt
  editor.rs     read_text_file / save_text_file (limite 2 Mio, UTF-8, sans octet nul, écriture atomique)
  updater.rs    Mise à jour depuis la dernière release GitHub (latest.json signé), proposée par un toast au lancement
  tasks.rs      Tâches du projet : un .md par tâche (en-tête YAML) dans .matrix/tasks (partagées) ou .matrix/private (.gitignore « * »), archive/ dans chacun ; visibilité = dossier ; id aléatoire base36 ; écriture atomique + contrôle de révision ; fichier invalide ou id en double = ⚠️
  workspace.rs  Workspaces (app_config_dir/workspaces.json) : projets = sous-dossiers directs (cachés, node_modules, target, dist ignorés), marqueurs .git et .projet (nom, icône, ignore)
src-tauri/tests/powershell_pty.rs   test d'intégration PTY (Windows)

src/
  App.tsx                         Orchestration : onglets (terminaux divisés en volets, fichiers), cwd du volet actif du dernier terminal affiché, confirmation à la fermeture d'un fichier modifié
  components/WorkspaceTabs.tsx    Barre d'onglets façon VS Code (terminaux + fichiers ouverts, ×, « + » avec menu popover natif)
  components/CommandPalette.tsx   Palette (Ctrl+P) : recherche floue (utils/fuzzy.ts) des fichiers depuis la racine du dépôt (list_project_files), commandes après « > » (runCommand), symboles du fichier après « @ » (Ctrl+Shift+O) et du projet après « # » (Ctrl+Shift+S)
  components/OutlinePanel.tsx     Plan du fichier affiché (onglet « Plan » de la barre latérale), symbole du curseur suivi
  components/ResultsPanel.tsx     Panneau sous les onglets : recherche dans les fichiers (Ctrl+Shift+P), références (Shift+F12), problèmes (Ctrl+Shift+M) ; ouvert par `showResults` (utils/resultsPanel.ts), lignes groupées par fichier (LocationList.tsx)
  components/SettingsDialog.tsx   Grand modal des paramètres (bouton ⚙ de la barre de titre), vide pour l'instant
  components/WorkspaceEditModal.tsx  Confirmation listant les fichiers modifiés par un renommage ou une correction
  utils/store.ts                  Petit état partagé hors de React (`createStore`) ; utils/activeEditor.ts : éditeur affiché
  utils/workspaceEdit.ts          Modifications d'un serveur de langage : fichiers ouverts dans l'éditeur, fermés sur le disque (tout ou rien)
  utils/editorSymbols.ts          Symboles d'un fichier et du projet (serveur de langage) ; badges dans utils/symbolKinds.ts
  utils/projectProblems.ts        Diagnostics de tous les fichiers signalés par les serveurs ; demandés à TypeScript et Pyright quand l'onglet Problèmes est affiché (rust-analyzer signale tout seul)
  utils/editorReferences.ts       Références du symbole dans tout le projet (Shift+F12), fichiers fermés compris
  utils/editorRename.ts           Renommage du symbole dans tout le projet (F2)
  utils/gitDecorations.ts         Badges Git (A/U/M/D…) partagés, état Git de chaque fichier et dossier de l'arbre
  utils/settings.ts               Réglages booléens (localStorage + useSyncExternalStore), partagés entre paramètres et explorateur
  utils/theme.ts                  Thèmes (16 intégrés + créés/importés au format Matrix) → variables CSS slate/sky/--matrix-* et couleurs xterm
  utils/backgroundImage.ts        Image de fond (IndexedDB, aucune par défaut) portée par html, zones `mica-clear` transparentes
  utils/shortcuts.ts              Raccourcis (défauts + modifications dans localStorage, '' = supprimé), format « Ctrl+Shift+P »
  utils/mica.ts                   Fond Mica (Windows 11) : effet natif + zones `mica-clear` transparentes (html[data-mica])
  utils/zoom.ts                   Zoom natif du webview (setZoom), mémorisé dans localStorage et réappliqué au démarrage (main.tsx)
  ui/Toaster.tsx                  Toasts (`notify.success/error/info`) aux couleurs du thème ; `<AppToaster>` monté dans App
  ui/Modal.tsx                    Modal centré dont le voile passe sous la barre d'onglets : la fenêtre reste déplaçable
  components/WindowControls.tsx   Réduire / agrandir / fermer (fenêtre sans cadre natif, barre d'onglets = barre de titre)
  components/TerminalView.tsx     Un xterm + une session PowerShell par volet d'onglet (thème, copier/coller, signal CWD)
  components/GitBranchMenu.tsx    Nom de la branche (en-tête du panneau Git) : popover des branches locales, changement et « Nouvelle branche »
  components/ExplorerSidebar.tsx  Arborescence repliable, rechargée à chaque révision
  components/TaskModal.tsx        Gestionnaire de tâches (Ctrl+Shift+Q) : modes navigation / saisie / recherche / projets / workspaces, prend tout le clavier (EXCLUSIVE_KEYBOARD_ATTRIBUTE), annulation (u), saisie rapide (utils/quickAdd.ts : « titre !high #tag @private »), « Envoyer à Claude » (c)
  components/ScopedCommandModal.tsx  Terminal express : invite, historique, sortie ligne à ligne (événements scoped://output et scoped://exit)
  components/NewPathFileModal.tsx    Création par chemin (Ctrl+N) : champ ouvert sur le cwd, suggestions du dossier tapé (list_project_entries), Tab complète ; nom sans point = dossier (Maj+Entrée : fichier), dossiers parents manquants créés (create_project_path)
  components/FilePreview.tsx      Éditeur CodeMirror, sauvegarde auto (1 s) + Ctrl+S
  context/openFileContext.ts      Contexte pour demander l'ouverture d'un fichier
  utils/languageServer.ts         Fichier → serveur de langage (un par langage et projet), transport Channel, URI façon VS Code ; `requestStable` refait une lecture abandonnée pendant l'indexation (« content modified »)
  utils/editorGitGutter.ts        Marge Git de l'éditeur : lignes ajoutées, modifiées, supprimées depuis l'index (250 ms après la frappe, et à chaque révision) ; clic = ancienne version du bloc, « Rétablir »
  utils/editorBlame.ts            Dernier commit de la ligne du curseur, au bout de celle-ci (400 ms après son arrêt)
  utils/editorInlayHints.ts       Types et noms de paramètres dans le code (lignes visibles) ; utils/editorIndentGuides.ts : guides d'indentation
  utils/editorLanguages.ts        Nom de fichier → langage CodeMirror (importé à la demande), détection de l'indentation
  types/explorer.ts               Type ExplorerEntry (miroir du struct Rust)
  ExplorerIcon.tsx                Icône selon nom/type
```

### Commandes IPC (`invoke`)

| Commande | Arguments | Retour |
|---|---|---|
| `start_terminal` | `cols, rows, shell: string \| null, cwd: string \| null, output: Channel<Vec<u8>>` | `u32` (id de session ; `shell` null = automatique ; `cwd` ignoré s'il n'existe plus) |
| `list_shells` | — | `{ key, label }[]` (terminaux installés : pwsh, powershell, cmd, bash de Git) |
| `list_formatters` | `language` | `{ key, label }[]` (formateurs installés pour ce langage : Prettier, rustfmt, Ruff, Black, gofmt, clang-format) |
| `format_with_formatter` | `key, path, text` | `String` (texte formaté en LF, disque inchangé ; 10 s max) |
| `format_with_command` | `command, path, text` | `String` (commande de l'utilisateur sans shell ; `{file}` = copie temporaire dans le dossier, sinon stdin → stdout) |
| `set_window_mica` | `enabled` | `()` (effet Mica sombre de la fenêtre transparente ; refus avant Windows 11) |
| `get_launch_at_login` | — | `bool` (Matrix lancé à l'ouverture de session) |
| `set_launch_at_login` | `enabled` | `()` (clé Run du registre via `tauri-plugin-autostart`) |
| `pick_folder` | — | `string \| null` (sélecteur de dossier natif ; null si annulé) |
| `check_update` | — | `string \| null` (version plus récente publiée sur GitHub) |
| `install_update` | — | `()` (télécharge, vérifie la signature, lance l'installateur qui ferme l'app) |
| `write_terminal` | `id, data: String` | `()` |
| `resize_terminal` | `id, cols, rows` | `()` |
| `close_terminal` | `id` | `()` |
| `list_project_entries` | `path` | `ExplorerEntry[]` (`{ name, isDir, hidden }`) |
| `read_project_file` | `path` | `String` |
| `save_project_file` | `path, expected, replacement` | `()` |
| `create_project_file` | `parent, name` | `()` (refus si le nom existe) |
| `create_project_directory` | `parent, name` | `()` (refus si le nom existe) |
| `create_project_path` | `path, isDir` | `()` (crée aussi les dossiers parents manquants ; refus si la cible existe) |
| `language_server_root` | `language, path, markers?` | `String` (dossier du projet du fichier ; `markers` = ceux d'un serveur ajouté) |
| `start_language_server` | `language, root, output: Channel<String>` | `u32` (id ; message `""` = serveur arrêté) |
| `write_language_server` | `id, message` | `()` |
| `stop_language_server` | `id` | `()` |
| `list_language_servers` | — | `{ key, label, program, path, candidates, install }[]` (serveurs prévus, celui trouvé dans le PATH) |
| `start_custom_language_server` | `command, args, root, output: Channel<String>` | `u32` (serveur ajouté dans les paramètres, sans shell) |
| `install_language_server` | `language` | `()` (lance la commande d'installation prévue dans `SERVERS` : npm, pip, rustup, go, winget) |
| `locate_program` | `name` | `string \| null` (chemin absolu d'un programme du PATH) |
| `init_git_repository` | `path` | `()` (dépôt Git sur `main` dans le dossier, ou celui du fichier ; refus si déjà dans un dépôt) |
| `get_last_git_commit` | `path` | `{ id, summary, author, time, pushed } \| null` (commit pointé par HEAD) |
| `uncommit_git` | `path` | `()` (comme `git reset --soft HEAD~1` ; refus si déjà poussé) |
| `get_unpushed_git_commits` | `path` | `{ id, summary, author, time, pushed }[]` (commits absents de l'amont, récents d'abord, 200 max) |
| `push_git_commit` | `path, id` | `()` (`git push <distant> <id>:<branche>` : jusqu'à ce commit inclus ; sans amont, publie sur `origin`) |
| `list_git_branches` | `path` | `string[]` (branches locales, triées) |
| `switch_git_branch` | `path, name` | `()` (`git switch <name>` ; refus si la branche n'existe pas ou si Git refuse : conflit avec les modifications) |
| `create_git_branch` | `path, name` | `()` (`git switch -c <name>` ; refus si le nom est invalide, commence par `-` ou existe déjà) |
| `get_git_history` | `path` | `{ id, summary, author, time, pushed }[]` (commits de HEAD, récents d'abord, 200 max) |
| `get_git_commit_files` | `path, id` | `{ path, kind }[]` (fichiers du commit, comparé à son premier parent) |
| `get_git_commit_diff` | `path, id, file` | `FileDiff` (différences de `file` dans ce commit) |
| `get_git_line_changes` | `path, text` | `{ kind, line, count, old }[]` (lignes de `text`, contenu de l'éditeur, qui diffèrent de l'index ; vide hors dépôt ou si non suivi ; async) |
| `get_git_line_blame` | `path, text, line` | `{ id, author, time, summary } \| null` (dernier commit de la ligne de `text`, contenu de l'éditeur ; null si elle n'est pas committée ; `git blame HEAD`, sans lire le fichier de travail : aucun filtre du dépôt exécuté ; async) |
| `list_project_files` | `path` | `{ root, files, truncated }` (racine du dépôt Git sinon `path`, chemins relatifs, 20 000 max ; async) |
| `search_project_text` | `path, query, options: { caseSensitive, wholeWord, regex }` | `{ root, files: { path, matches: { line, character, text, from, to }[] }[], truncated }` (contenu des fichiers non ignorés par Git ; une nouvelle recherche arrête la précédente ; async) |
| `scoped_context` | `filePath` | `{ root, startDir }` (limite du projet : dépôt Git, sinon dossier à marqueur ; départ : projet le plus proche) |
| `scoped_run` | `runId, filePath, cwd, command` | `()` (sortie par événements `scoped://output` `{ runId, stream, line }` puis `scoped://exit` `{ runId, code, cwd, cancelled }`) |
| `scoped_cancel` | `runId` | `()` (tue l'arbre de processus) |
| `search_project_entries` | `root, query` | `{ hits: { name, path, isDir }[], truncated }` (async, thread dédié) |
| `list_tasks` | `project, status: 'todo' \| 'all' \| 'archived', visibility: 'shared' \| 'private' \| null` | `Task[]` (triées : statut, priorité, plus ancienne d'abord ; async) |
| `create_task` | `project, task: { title, priority, visibility, tags, body }` | `Task` |
| `update_task` | `project, id, revision, patch` | `Task` (refus si le fichier a changé depuis `revision` ; visibilité/archivage déplacent le fichier) |
| `delete_task` | `project, id` | `{ file, text \| null }` (de quoi annuler) |
| `restore_task` | `project, file, text` | `()` (seulement dans un dossier de tâches, sans écraser) |
| `watch_tasks` / `unwatch_tasks` | `project, onChange: Channel<()>` / — | `()` (rafale de changements dans `.matrix`) |
| `add_task_instructions` | `project` | `bool` (ajoute la convention des tâches au CLAUDE.md du projet ; false si déjà là) |
| `get_workspaces` | — | `{ workspaces: { name, path, lastProject }[], activeWorkspace, ignored }` |
| `add_workspace` | `path, create` | config (crée le dossier si `create` ; devient actif) |
| `remove_workspace` / `set_active_workspace` | `path` | config (retirer ne supprime pas le dossier) |
| `set_last_project` | `project` | config (dernier projet du workspace actif) |
| `list_workspace_projects` | `path` | `{ name, path, git, icon }[]` (async) |
| `clone_git_repository` | `path, url` | `string` (`git clone` dans un sous-dossier de `path`, nom renvoyé ; https, http ou ssh ; refus si le dossier existe) |


Toute nouvelle commande : déclarée dans `generate_handler!` de `lib.rs`, arguments en camelCase côté TS,
erreurs `Result<T, String>` avec un **message en français lisible par l'utilisateur**.

### Flux clés (ne pas casser)

- **Shell** : `pwsh.exe` (repli `powershell.exe`) **avec le profil de l'utilisateur** (oh-my-posh, starship,
  PSReadLine…). Le terminal xterm reprend la police Nerd Font et le schéma de couleurs de Windows Terminal.
- **Suivi du dossier courant** : `MATRIX_INIT` (dans `terminal.rs`) s'exécute après le profil et **enveloppe**
  le `prompt` existant (appelé en premier pour garder `$?`), puis écrit le titre
  `Matrix:CWD:<n°>:<chemin>`. `App.tsx` l'écoute via `term.onTitleChange`, met à jour `cwd` et incrémente
  `revision`, ce qui recharge toutes les `DirectoryList` montées. Le compteur garantit un changement de titre
  même si le chemin ne change pas.
- **Dernier dossier** : chaque `cd` est mémorisé (`matrix.lastCwd`, localStorage) ; au lancement, le premier terminal y démarre.
- **Fichiers rouverts** : onglets de fichiers et onglet affiché mémorisés (`matrix.openFiles`, localStorage) ; repris au lancement en `asleep`, montés (lecture, serveur de langage) à leur premier affichage. Un terminal peut donc naître masqué.
- **Sortie du terminal** : octets bruts via `Channel` ; un message **vide `[]` signale la fin de session**.
- **Entrées du terminal** : chaînées dans une promesse (`pending`) pour préserver l'ordre.
- **Chaque `TerminalView` reste monté** (caché si inactif) : changer d'onglet ou ouvrir un fichier ne recrée ni xterm
  ni PowerShell. Démontage = `close_terminal`. Un onglet caché mesure 0 px : ne jamais `fit()` à cette taille.
- **Côte à côte** (Ctrl+Alt+D) : `sideKey` reste dans la colonne de droite, les autres onglets s'affichent à gauche (`mainKey`), `activeKey` a le clavier. Simple placement CSS (`columnClass`) : rien n'est remonté.
- **Sauvegarde** : le frontend envoie le contenu `expected` lu à l'ouverture ; Rust écrit dans un fichier
  temporaire du même dossier, revérifie le disque (**détection de conflit**), puis `persist` (atomique).
  Les **fins de ligne d'origine** sont conservées (`textForDisk`) ; un fichier aux fins mixtes est refusé.
- **Sauvegarde automatique** suspendue après une erreur jusqu'à une action explicite.

## Sécurité (non négociable)

- Tout chemin venant du webview passe par **`resolve_local_path`** : chemin Windows local absolu (lecteur),
  pas de `..`, pas de chemin réseau, puis `canonicalize`. Ne jamais ajouter une commande disque qui le contourne.
- Périmètre : **tout le disque local**, comme le PowerShell de l'utilisateur (choix explicite pour suivre le `cd`).
  Conséquence : du code exécuté dans le webview peut lire/écrire n'importe quel fichier de l'utilisateur.
  D'où la CSP et l'interdiction de charger du contenu distant ou d'injecter du HTML non fiable.
- Serveurs de langage : le webview n'envoie qu'une **clé** de `SERVERS` (`lsp.rs`), jamais un programme ni des arguments.
  Exceptions assumées : `format_with_command` et `start_custom_language_server` exécutent une commande
  saisie dans les paramètres (sans shell) ; `scoped_run` (terminal express) passe la commande à PowerShell, le
  confinement des `cd` n'est qu'un confort, pas une frontière ; `write_terminal` donne déjà ce pouvoir au webview.
  Le Markdown des survols passe par `sanitizeHTML` (`languageServer.ts`) avant d'être affiché.
- Capabilities (`src-tauri/capabilities/default.json`) au strict minimum ; justifier toute permission ajoutée.
  `core:webview:allow-set-webview-zoom` : zoom natif des paramètres (le CSS `zoom` fausse les mesures de xterm et CodeMirror).
- CSP de production dans `tauri.conf.json` (`devCsp: null` en dev) : rien de distant, `connect-src` limité à l'IPC,
  `style-src 'unsafe-inline'` (styles React et CodeMirror, d'où `dangerousDisableAssetCspModification`), `img-src blob:`
  (image de fond). Les icônes Iconify doivent être embarquées (`addCollection`, cf. `main.tsx`) : sinon téléchargées, donc bloquées.
  `virtual:hugeicons` (`vite.config.ts`) n'embarque que les `hugeicons:nom` écrits en toutes lettres dans `src` : pas de nom construit dynamiquement.
- Pas de `unwrap()`/`expect()` sur des données venant du webview ou du disque dans les commandes.
- Un `Mutex` empoisonné ou une session absente renvoie une erreur, jamais un panic.

## Conventions

### Rust
- Modules par fonctionnalité, visibilité `pub(crate)` par défaut.
- Logique pure dans le module (`editor.rs`, `explorer.rs`), commandes `#[tauri::command]` minces dans `lib.rs`.
- Tests `#[cfg(test)]` dans le même fichier, `tempfile::tempdir()` pour tout ce qui écrit sur le disque.
- `cargo fmt` + `cargo clippy` propres.

### TypeScript / React
- Composants fonctionnels, hooks, pas de librairie d'état : `useState` + Context suffisent.
- Effets asynchrones protégés par un drapeau `active`/`mounted` pour ignorer les réponses obsolètes.
- Nettoyer dans le `return` des effets (listeners xterm, `ResizeObserver`, timers).
- Types partagés avec Rust dans `src/types/` (réutiliser `ExplorerEntry`, ne pas le redéclarer).
- Tailwind uniquement en classes utilitaires ; palette sombre `slate`/`sky`, fond `#101418` (terminal : `#001B26`).
- Accessibilité : `aria-label`, `aria-expanded`, `role="alert"`, `aria-live` comme dans le code existant.

### Langue
- Interface, messages d'erreur, commentaires et commits **en français**.
- Identifiants de code en anglais.

### Git
- Une branche par fonctionnalité (`feat/terminal`, `feat/explorer`, `feat/editor`…), fusion par PR vers `main`.
- Commits atomiques, Conventional Commits en français à l'infinitif :
  `feat: enregistrer automatiquement après une seconde d'inactivité`.
- Pas de push ni de PR sans demande explicite.

## Façon de travailler

1. Lire le flux complet (Rust ↔ IPC ↔ React) avant de modifier ; un changement de commande touche les deux côtés.
2. Réutiliser ce qui existe (garde-fou des chemins, `Channel`, contextes) avant d'ajouter.
3. Pas de nouvelle dépendance si quelques lignes suffisent ; justifier toute dépendance ajoutée.
4. Logique non triviale → un test Rust qui échoue si elle casse.
5. Vérifier dans l'app (`pnpm tauri dev`) tout changement d'interface ou de terminal.
