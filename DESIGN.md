# tillingz — conception

Ce document est le cahier des charges d'origine de tillingz, tenu à jour avec ce qui a été
implémenté. Il s'adresse à qui veut modifier l'extension. Pour l'installer et s'en servir,
voir le [README](README.md).

Il décrit la machine pour laquelle l'extension a été conçue (deux écrans, un paysage à
gauche et un portrait à droite, un clavier split) : le code, lui, déduit tout de la
géométrie des écrans et ne dépend pas de cette configuration.

## 1. Environnement cible (relevé sur la machine)

| Élément | Valeur |
|---|---|
| Distribution | Ubuntu 24.04 |
| Shell | **GNOME Shell 46.0**, session **Wayland** |
| Versions prises en charge | GNOME Shell 46 à 50 (Ubuntu 26.04) : un seul code, voir « Compatibilité 46 à 50 » au §4 |
| Clavier système | xkb `fr` (AZERTY) |
| Extensions actives | `ding@rastersoft.com`, `tiling-assistant@ubuntu.com`, `ubuntu-appindicators@ubuntu.com`, `ubuntu-dock@ubuntu.com` |
| `org.gnome.mutter edge-tiling` | `false` |
| `org.gnome.mutter workspaces-only-on-primary` | `false` (les espaces de travail couvrent les deux écrans) |

Écrans (`xrandr --listmonitors`) :

| Connecteur | Résolution | Position | Orientation | Rôle |
|---|---|---|---|---|
| `HDMI-2` | 1920×1080 | x=0, y=384 | paysage | **écran de gauche** |
| `DP-1` | 1200×1920 | x=1920, y=0 | portrait, **primaire** | **écran de droite** |

## 2. Fonctionnement voulu

### Zones

- **Écran de gauche** (paysage) : **une coupure verticale** → zones `GAUCHE` et `DROITE`.
- **Écran de droite** (portrait) : **une coupure horizontale** → zones `HAUT` et `BAS`.
- **Une zone « plein écran » par écran**, qui couvre toute la zone de travail de cet écran
  (soit 6 positions au total : 2 demi-zones + 1 plein écran, par écran).

Règle de découpe par défaut, sans configuration : écran paysage → coupure verticale,
écran portrait → coupure horizontale. Exactement le cas actuel. La config par connecteur
(`HDMI-2`, `DP-1`) permet de forcer une orientation.

Les zones se calculent sur la **zone de travail** de l'écran
(`workspace.get_work_area_for_monitor(i)`), pour respecter la barre du haut et le dock Ubuntu.
L'espace entre fenêtres vaut 0 par défaut et doit rester configurable.

### Séparateurs

- **Un ratio par écran**, de 0.5 par défaut. Il n'a pas de bornes fixes : il est limité
  par la taille minimale des fenêtres (voir « Zone trop petite ») et, pour une zone sans
  fenêtre de taille connue, par un plancher de 100 px. (Les anciennes clés
  `ratio-limit-vertical` / `ratio-limit-horizontal` ont été retirées.)
- Il est réglé au clavier par pas de **1 %**, valeur configurable.
- **Il agit sur l'écran courant**, c'est-à-dire l'écran de la fenêtre active. S'il n'y a pas
  de fenêtre active, c'est l'écran sous le pointeur.
- Quand le ratio change, **toutes les fenêtres placées dans les demi-zones de cet écran sont
  redimensionnées tout de suite**, sur l'espace de travail concerné (voir « Une disposition
  par espace de travail »). Le séparateur bouge pour
  les deux fenêtres à la fois.
- Le ratio est **gardé** dans les GSettings et survit au redémarrage.
- *Bonus, pas indispensable* : si l'utilisateur redimensionne à la souris une fenêtre placée
  le long du séparateur, le ratio suit et la fenêtre voisine s'ajuste.

### Déplacer une fenêtre

Les déplacements se font de demi-zone en demi-zone, **à travers les écrans**, selon la
géométrie :

| Depuis | ← | → | ↑ | ↓ |
|---|---|---|---|---|
| G-`GAUCHE` | — | G-`DROITE` | G-plein | G-plein |
| G-`DROITE` | G-`GAUCHE` | D-`HAUT`* | G-plein | G-plein |
| G-plein | G-`GAUCHE` | G-`DROITE` | demi-zone d'avant | demi-zone d'avant |
| D-`HAUT` | G-`DROITE` | — | D-plein | D-`BAS` |
| D-`BAS` | G-`DROITE` | — | D-`HAUT` | D-plein |
| D-plein | G-`DROITE` | demi-zone d'avant | D-`HAUT` | D-`BAS` |

\* De G-`DROITE` vers la droite, choisir la demi-zone de l'écran de droite **la plus proche
verticalement** du centre de la fenêtre. Ne pas coder les cas en dur : déduire les voisins
de la géométrie des zones (la zone la plus proche dans la direction demandée), pour que tout
continue de marcher si les écrans changent.

- **Fenêtre pas encore placée** : la première flèche la met dans la demi-zone de son écran
  qui est dans la direction demandée.
- **Plein écran par les flèches**, sans raccourci dédié. Une demi-zone poussée vers
  l'extérieur de son écran, en haut ou en bas, passe en plein écran : ↑ depuis `HAUT`,
  ↓ depuis `BAS`, ↑ ou ↓ depuis `GAUCHE` ou `DROITE`. Depuis le plein écran, une flèche
  ramène dans la demi-zone qui est dans cette direction. Si la direction ne désigne
  aucune demi-zone de l'écran (↑/↓ sur l'écran de gauche), la fenêtre revient dans sa
  demi-zone d'avant. Si elle sort de l'écran (← sur l'écran de droite), la fenêtre va
  dans la demi-zone la plus proche de l'écran voisin. Une fenêtre maximisée hors de
  tillingz (double-clic sur la barre de titre…) compte comme plein écran. Il s'agit
  d'une **maximisation** (`Meta.MaximizeFlags.BOTH`), pas du plein écran applicatif.
- **Plein écran applicatif** (`is_fullscreen()` : jeu, vidéo, `F11`) : les flèches de
  déplacement envoient la fenêtre sur l'écran voisin dans la direction
  (`get_monitor_neighbor_index`, puis `move_to_monitor`), sans zone ni grille affichée ;
  elle reste en plein écran et sort de la table de suivi. Cela vaut même pour une fenêtre
  non gérable (taille fixe d'un jeu). Sans écran voisin, rien ne change. Une fenêtre en
  plein écran à son ouverture n'est ni mesurée ni rangée (`_probeMinSize`, `_restore`) ;
  celle qui y passe pendant la mesure l'arrête (sans retour à sa taille d'avant), et celle
  qui y passe pendant les vérifications d'après ouverture (`_enforce`) est libérée
  (`_release`) au lieu de perdre son plein écran.
- **Bascule plein écran / position précédente** (`toggle-full`, **Super + J**) : une
  fenêtre rangée passe en plein écran puis revient dans sa zone ; une fenêtre libre passe
  en plein écran puis revient libre, à la place et à la taille qu'elle avait (rectangle
  gardé dans l'entrée de suivi, `freeRect`) ; une fenêtre maximisée hors de tillingz est
  démaximisée.
- **Remise à 50 %** du séparateur de l'écran courant.
- **Fenêtres ignorées** : dialogues, fenêtres transitoires ou modales, fenêtres non
  redimensionnables, fenêtres hors barre des tâches (`skip_taskbar` : bureau DING, docks),
  et tout ce qui n'est pas `Meta.WindowType.NORMAL`.
- **Mémoire des fenêtres** : chaque application (identifiée par son fichier `.desktop`, à
  défaut par sa classe WM) garde une liste ordonnée de places (écran + zone), une par
  fenêtre rangée en même temps, jusqu'à 8. Déplacer une fenêtre au clavier met à jour sa
  place sans changer l'ordre. Une fenêtre qui s'ouvre, y compris après une reconnexion,
  prend la première place qu'aucune autre fenêtre ouverte de l'application ne tient : les
  fenêtres rouvertes ensemble (session Firefox) retrouvent chacune la leur, dans l'ordre où
  elles s'ouvrent. Une fenêtre qui s'ouvre déjà maximisée (état restauré par l'application)
  prend de préférence une place plein écran, et inversement. Pendant 4 s après l'ouverture,
  tillingz la remet dans sa zone si l'application l'en sort (Firefox réapplique la taille
  et l'état maximisé de sa session après la première image). Si toutes les places sont tenues, elle va à la dernière place utilisée
  par l'application ; une application jamais rangée reste où GNOME la met. Fermer une
  fenêtre ne fait rien oublier ; la déplacer à la souris hors de sa zone vide sa place.
  **Première image** : tout ce qui suit l'ouverture (rangement, mesure, entrée dans le
  carrousel) attend le signal `first-frame` de la fenêtre. Il peut être émis avant que la
  fenêtre soit annoncée (`window-created`) : la fenêtre restait alors en attente pour
  toujours, ni rangée ni dans le carrousel (vu le 2026-12-29 dans le Shell sans écran, toutes
  les fenêtres d'une application à la fois). Au bout de 1,5 s (`FIRST_FRAME_MAX_MS`), on
  n'attend plus. Critère : quatre fenêtres ouvertes ensemble sont toutes rangées.
  Chaque application retient aussi sa **taille minimale** (`min: {width, height}`), mesurée
  à l'ouverture (`_probeMinSize`) : à la première image d'une fenêtre dont l'application
  n'a pas de largeur et de hauteur minimales retenues (rien n'est mesuré si la mémoire des
  fenêtres est désactivée), son
  contenu est caché (opacité 0 sur les enfants de l'acteur, l'animation d'ouverture de
  GNOME agissant sur l'acteur lui-même), le focus rendu à la fenêtre d'avant, et on lui
  demande 1 × 1 px. Le cadre est relu toutes les 40 ms ; la mesure conclut quand il a
  changé et reste stable 4 relevés, au bout d'au moins 200 ms (environ 200 ms en pratique
  pour GTK : Calculatrice 349 × 491, Éditeur de texte 376 × 100, mesurés dans le Shell sans
  écran). Sans réponse au bout de 1,5 s, rien n'est retenu. La fenêtre reprend ensuite sa
  taille et son état (maximisée, plein écran), réapparaît en fondu (150 ms), reçoit le
  focus si elle l'avait et si l'utilisateur ne l'a pas donné ailleurs, puis va à sa place
  (`_restore`). Un cadre final plus grand que celui de départ (application qui reprend
  la taille de sa session pendant la mesure, comme Firefox) n'est pas retenu. La taille
  reste aussi apprise au refus : la taille d'une fenêtre restée plus grande que sa zone
  après les réessais. La fenêtre la retient pour elle-même (`entry.min`, même sans
  mémoire). Toute taille prise par une fenêtre rangée hors maximisation et plein écran
  (signal `size-changed`, `_observeSize`) est au moins sa taille minimale : la plus petite
  vue est gardée (`entry.seen`), et une taille minimale retenue plus grande est effacée
  pour cet axe, dans la fenêtre comme dans la mémoire de l'application ; elle est
  remesurée à la prochaine ouverture. La taille apprise au refus ne dépasse jamais
  `entry.seen` : une fenêtre qui a ignoré les demandes (Firefox qui reprend sa taille
  après une démaximisation) au lieu de les refuser ne s'interdit pas une zone où elle a
  tenu. Ce refus démenti replace la fenêtre une fois ; s'il se répète, il est tenu pour
  réel (la fenêtre a grandi, police d'un terminal agrandie) et `entry.seen` est oublié.
- **Zone trop petite** : toute disposition enregistrée passe d'abord par `_fitLayout`
  (appelé par `_saveLayout`). La taille minimale de chaque zone est la plus grande taille
  minimale connue de ses fenêtres sur cet espace de travail (réduites comprises), plus
  l'espace que la zone retire réellement à ses fenêtres (`insetRect` : l'espace entier
  contre un bord de la zone de travail, la moitié contre un séparateur), et au moins
  100 px. Ce retrait ne dépend que de la place de la zone dans l'arbre : une fenêtre à sa
  taille minimale tient exactement dans la zone qui la contenait, et peut y revenir. `fitTree` parcourt l'arbre de la
  racine vers les zones : chaque séparateur reste où il est s'il laisse à chaque côté sa
  taille minimale (somme des besoins dans le sens du séparateur, maximum dans l'autre),
  sinon il se déplace juste assez. Toutes les zones de l'écran peuvent donc bouger, pas
  seulement les voisines. Si l'écran n'y suffit pas, des fenêtres partent sur un autre
  écran : d'abord une dont le départ suffit, en commençant par celle qui vient d'arriver
  ou de refuser sa taille, puis les plus grandes. Elle va dans une zone de l'autre écran
  où elle tient sans écraser les autres, une zone vide de préférence, puis la plus
  grande (`_findRoom`). Sans place nulle part, elle reste et déborde. Le réagencement a
  lieu quand une fenêtre refuse sa taille (`_onRefused`), quand une fenêtre est rangée
  (`_placeZone` : la zone est agrandie avant de la poser), à chaque déplacement de
  séparateur, coupure ou uniformisation, et quand une fenêtre change d'espace de travail.
  Clés `remember-windows` (activé par défaut) et `window-memory` (JSON), réglables et
  effaçables dans les préférences.
- **La souris garde son comportement d'origine** : un clic donne le focus, et une fenêtre
  déplacée à la souris redevient libre. Certaines applications (Firefox) commencent le
  déplacement dès la pression : une prise relâchée sans que le pointeur ait bougé de 4 px
  (`CLICK_PX`) est un clic, et la fenêtre reprend sa zone à la taille que lui donne le focus
  (`focus-width` / `focus-height`, anciennement `focus-ratio`). Sans cela, la prise arrêtait l'agrandissement commencé par le focus, et la
  fenêtre restait à sa petite taille pendant que les autres lui cédaient la place. Lâchée contre un **bord** d'écran (à 16 px près),
  elle est rangée dans une zone de tillingz, au ratio courant. Le bord partagé avec l'écran
  voisin compte aussi : le pointeur ne s'y arrête pas, il faut lâcher dans la bande de 16 px
  (par exemple le bord droit de l'écran de gauche pour `DROITE`). Selon l'écran : sur un écran coupé verticalement, ← `GAUCHE`, → `DROITE`, ↑ plein écran ; sur un
  écran coupé horizontalement, ↑ `HAUT`, ↓ `BAS`, ← ou → la demi-zone sous le pointeur.
  Pendant le glissement, un **aperçu** (style `tile-preview` du thème GNOME) montre la zone
  visée. La grille de l'écran sous le pointeur (mêmes lignes qu'au redimensionnement) reste
  affichée pendant tout le déplacement, même loin des bords ; elle suit le pointeur d'un écran
  à l'autre et s'efface au lâcher. Le collage natif de mutter (`org.gnome.mutter edge-tiling`) est coupé tant que
  tillingz est actif, puis rétabli à sa désactivation s'il était activé avant (drapeau
  interne `edge-tiling-disabled`).

## 3. Raccourcis clavier

### Le clavier de l'utilisateur

L'utilisateur va utiliser un **Corne Choc Pro BT** : un split de 36 touches (3×6 + 3 pouces
par main), sous firmware ZMK. Ce qui compte pour les raccourcis :

- **Pouces gauches**, de l'extérieur vers l'intérieur : `Ctrl`, `Super` (Tux), `Espace`.
  **Pouces droits**, de l'intérieur vers l'extérieur : `Sym`, `Nav`, `Alt`.
- **Les flèches sont sur la couche Nav** (pouce droit tenu), en T inversé décalé :
  `O` = ↑, `K` = ←, `L` = ↓, `M` = →.
  Sur la même couche : `U` = Début, `I` = PgPréc, `P` = PgSuiv, `J` = Fin, `Y` = Calc.
- **Piège** : sur la couche Nav, le pouce Super envoie **Alt**. Pour faire Super + flèche,
  il faut appuyer sur Super **avant** Nav. Super + flèche coûte donc 3 touches, à faire
  dans le bon ordre.
- **`Super + Alt + flèche` est un cauchemar** sur ce clavier : il faut les deux pouces,
  plus Alt qui est aussi sous le pouce droit, plus une flèche qui demande déjà la couche
  Nav. Il n'est donc proposé qu'en secondaire (focus), pour les claviers classiques. Il
  faut aussi éviter toute combinaison avec Maj + flèche.
- **Bonne pratique** : **Super (pouce gauche) + une lettre de la couche de base**. Ça fait
  2 touches, un pouce et un doigt de la main opposée, sans changer de couche. Les lettres
  reprennent les positions des flèches de Nav, pour garder les mêmes réflexes.

### Raccourcis par défaut proposés

| Action | Raccourci principal | Secondaire (claviers classiques) |
|---|---|---|
| Fenêtre vers la zone ↑ | **Super + O** | Super + ↑ |
| Fenêtre vers la zone ← | **Super + K** | Super + ← |
| Fenêtre vers la zone ↓ | **Super + L** | Super + ↓ |
| Fenêtre vers la zone → | **Super + M** | Super + → |
| Bascule plein écran / position précédente | **Super + J** | — |
| Séparateur de l'écran courant vers le haut | **Super + Maj + O** | — |
| Séparateur de l'écran courant vers la gauche | **Super + Maj + K** | — |
| Séparateur de l'écran courant vers le bas | **Super + Maj + L** | — |
| Séparateur de l'écran courant vers la droite | **Super + Maj + M** | — |
| Séparateur de l'écran courant à 50 % | **Super + I** | — |
| Focus sur la fenêtre ↑ | **Super + Alt + O** | Super + Alt + ↑ |
| Focus sur la fenêtre ← | **Super + Alt + K** | Super + Alt + ← |
| Focus sur la fenêtre ↓ | **Super + Alt + L** | Super + Alt + ↓ |
| Focus sur la fenêtre → | **Super + Alt + M** | Super + Alt + → |

Logique : `O K L M` sont les positions des flèches de la couche Nav. Super seul déplace la
fenêtre, Super + Maj déplace le séparateur dans la même direction, Super + Alt donne le focus à la
fenêtre visible la plus proche dans cette direction, tous écrans confondus (à égalité, la plus
récemment utilisée). Seules les directions qui
croisent la coupure agissent : `K`/`M` sur l'écran coupé verticalement, `O`/`L` sur l'écran
coupé horizontalement. Les autres ne font rien. Maj + lettre reste acceptable, contrairement
à Maj + flèche (une seule couche, pas de Nav). Les secondaires `Super+Maj+flèches` ne sont
pas proposés : GNOME les utilise déjà pour `move-to-monitor-*`.
Le plein écran passe aussi par `O` et `L` (§2) ; `J`, libre, sert à la bascule. Tous ces raccourcis
doivent être des clés GSettings (`as`) modifiables.

### Conflits avec GNOME 46 (relevés sur la machine)

| Raccourci | Utilisé par | Action proposée |
|---|---|---|
| `Super+L` | `org.gnome.settings-daemon.plugins.media-keys screensaver` (verrouillage) | ✅ **Fait le 2026-12-11** : verrouillage déplacé sur `['<Super>Escape']`. Super+L est libre. |
| `Super+Échap` | `org.gnome.mutter.wayland.keybindings restore-shortcuts` | **Retiré par `install.sh`** : Super+Échap est libéré, l'action n'a plus de raccourci. Sur la machine, il avait été déplacé à la main le 2026-12-11 sur `['<Super><Shift>Escape']`. |
| `Super+M` | `org.gnome.shell.keybindings toggle-message-tray` (`['<Super>v','<Super>m']`) | Garder seulement `['<Super>v']` |
| `Super+O` | `org.gnome.settings-daemon.plugins.media-keys rotate-video-lock-static` | Garder seulement `['XF86RotationLockToggle']` (inutile sur un poste fixe) |
| `Super+H` | `org.gnome.desktop.wm.keybindings minimize` | Pas utilisé par tillingz, à laisser |
| `Super+←/→/↑/↓` | extension `tiling-assistant` (`tile-left-half`, `tile-right-half`, `tile-maximize`, `restore-window`) | **Désactiver tiling-assistant** : `gnome-extensions disable tiling-assistant@ubuntu.com` |
| `Super+Maj+flèches` | `move-to-monitor-*` | Pas touché |
| `Super+Tab`, `Super+Maj+Tab` | `org.gnome.desktop.wm.keybindings switch-applications` (`['<Super>Tab']`), `switch-applications-backward` (`['<Shift><Super>Tab']`) | **Retirés par `install.sh`** (2027-01-01) : ils font tourner le carrousel. `Alt+Tab` reste (`switch-windows` sur la machine). |
| `Super+Alt+flèches` | `org.gnome.desktop.wm.keybindings switch-to-workspace-left/right` (←/→), `org.gnome.shell.keybindings shift-overview-up/down` (↑/↓) | **Retirés par `install.sh`** : le focus de tillingz les utilise. Les espaces de travail restent sur `Super+PgPréc/PgSuiv` et `Ctrl+Alt+←/→` ; la vue d'ensemble garde `Super` et `Super+A`. |

Libres sur la machine : `Super+Maj+O/K/L/M` (vérifié le 2026-12-11), `Super+U`, `Super+J`, `Super+K`, et `Super+L` depuis le déplacement du verrouillage. `Super+Y` affiche la grille. `Super+Ctrl+O/K/L/M` (échange dans un groupe du carrousel) et `Super+Maj+P` (hors de tillingz) sont libres aussi (lu le 2027-01-01 : `gsettings list-recursively`, raccourcis personnels, paintz, Solaar ; `Super+Ctrl` n'y sert qu'avec des chiffres).

`install.sh` sauvegarde les valeurs d'origine dans `~/.config/tillingz/gsettings-backup`
(il complète ce fichier sans l'écraser) avant de les changer, et `uninstall.sh` les
restaure.

### Séparateurs multiples (ajout ultérieur)

Chaque zone peut être recoupée : `Super+I` en gauche / droite, `Super+P` en haut / bas ;
`Super+Maj+I` / `Super+Maj+P` (ou `Super+Maj+U`, ajouté le 2027-01-01) retirent le séparateur vertical / horizontal le plus proche
de la zone active (la zone active s'étend sur toute la place du séparateur retiré). La remise
à 50 % devient « uniformiser » sur `Super+U` : chaque séparateur de l'écran partage sa place
au prorata du nombre de colonnes (ou de rangées) de chaque côté, pour des zones de même
taille (puis ajustées aux tailles minimales des fenêtres).
Une coupure n'est refusée que si les fenêtres de l'écran n'y tiendraient plus à leur taille
minimale connue (`ZONE_FLOOR_PX`, 100 px, sans taille connue) : les séparateurs voisins
bougent au besoin, mais aucune fenêtre ne part sur un autre écran. L'ancien seuil fixe
(moitiés d'au moins 300 px) empêchait de couper une zone de moins de 600 px, même pour un
terminal capable de descendre bien plus bas.

- **Modèle** : la disposition d'un écran est un arbre binaire, enregistré en JSON dans la
  clé `layouts` (par espace de travail, connecteur → arbre). Un séparateur est `{split: 'v' | 'h', ratio, a, b}`
  (`v` : `a` à gauche, `b` à droite ; `h` : `a` en haut, `b` en bas), une zone est `{}`. Une
  zone est désignée par son chemin depuis la racine (`'a'`, `'ba'`…, `''` sans séparateur) :
  c'est ce que retiennent la table de suivi et la mémoire des fenêtres. Les anciennes
  demi-zones `first` / `second` deviennent `a` / `b`, et l'ancienne clé `ratios` donne le
  ratio de la racine tant qu'un écran n'a pas de disposition enregistrée.
- **Animations** : `_place` mène une fenêtre visible à sa zone en 500 ms (`ANIM_MS`), par
  une suite de `move_resize_frame` toutes les 16 ms (ease-out cubique, `_animate`). Les
  vérifications (`_scheduleRetry`) ne commencent qu'à l'arrivée ; un nouveau placement
  repart de la position courante ; une prise à la souris arrête l'animation. Les fenêtres
  cachées, celles qui sortent du plein écran ou de la maximisation (mutter anime déjà) et
  le cas `enable-animations = false` ne sont pas animés. `_saveLayout` compare l'ancienne et
  la nouvelle disposition de l'espace affiché : dès qu'un ratio change, toute la grille
  s'affiche, une ligne de 20 px (`LINE_PX`) sur chaque séparateur de l'écran, deux
  demi-largeurs en dégradé transparent → couleur → transparent, dans le violet d'accent de
  GNOME (`LINE_COLOR`, #9141ac). Les lignes qui bougent glissent au même rythme que les fenêtres ; toutes restent
  400 ms puis s'effacent en 300 ms. Aucune ligne n'est affichée (séparateur déplacé, grille
  tenue) si la fenêtre du dessus de l'écran est maximisée ou en plein écran
  (`_screenCovered`) ; la grille tenue s'efface dès qu'une fenêtre prend tout l'écran.
  **Réglage `show-separators`** (vrai par défaut ; demande du 2026-12-29 : « sur l'écran de
  droite, supprime l'affichage avec les barres violettes ») : faux, aucune ligne n'est
  dessinée (`_showLine` ne fait rien, celles affichées sont retirées au changement), ni au
  déplacement d'un séparateur (raccourci, souris, zone active agrandie qui suit le focus),
  ni pour la grille tenue ou `Super+Y`. Les zones et les séparateurs fonctionnent de même.
  Critère : `Super+Maj+O` sur un écran coupé haut / bas dessine une ligne (réglage vrai),
  aucune (réglage faux).
- **Redimensionnement à la souris en direct** : pendant la prise (`grab-op-begin` sans
  déplacement), `_updateLiveResize` relit le cadre de la fenêtre toutes les 16 ms, déplace
  les séparateurs de ses bords dans une copie de la disposition (`_dragSeparators`, partagé
  avec `_onResized`), l'ajuste aux tailles minimales (`fitTree`, besoins lus une fois par
  prise) et place les voisines directement (`move_resize_frame`, sans animation ni
  vérification). La grille entière est affichée sans effacement (`_showGridLive`). Rien
  n'est enregistré avant le lâcher : `_onResized` enregistre comme avant, les lignes
  repartent de leur position courante puis s'effacent (`_fadeLines`), et une voisine que
  rien n'a replacée (fenêtre libérée, disposition inchangée) retourne dans sa zone
  (`_resettleLive`).
- **Grille tenue par Super** : chaque raccourci de tillingz appelle `_holdGrid` après son
  action, comme `_onGrabEnd` après un geste à la souris sur une fenêtre gérée. Si Super est
  enfoncé (`MOD4_MASK` dans les modificateurs de `global.get_pointer()`), la grille de
  l'écran de la fenêtre active (à défaut, celui du pointeur) s'affiche et un relevé toutes
  les 30 ms suit Super. Tant qu'il est enfoncé, `_showLine` n'efface aucune ligne
  (`_gridHold`). `_refreshHeldGrid` compare une signature (écran, espace, zone de travail,
  disposition) : à chaque changement, les lignes glissent à leur nouvelle place, les
  nouvelles apparaissent et celles qui ne sont plus de la grille s'effacent. Au relâchement,
  `_releaseGrid` efface tout (`_fadeLines`), sauf pendant un geste à la souris, qui affiche
  et efface sa propre grille. Super seul (vue d'ensemble) n'affiche rien.
- **Une disposition par espace de travail** : `layouts` est un tableau indexé par le rang de
  l'espace (`[{connecteur: arbre}, …]`). L'ancien format (un seul objet) est copié sur chaque
  espace au premier lancement. Les dispositions suivent les espaces (`workspace-added`,
  `workspace-removed`, `workspaces-reordered`, `_syncWorkspaces`) : un espace supprimé
  emporte la sienne, un espace déplacé garde la sienne, un nouvel espace reprend celle de
  l'espace actif. La fin du tableau peut garder les dispositions d'espaces qui n'existent
  plus : après une reconnexion, GNOME recrée les espaces un à un, et un espace ajouté en fin
  de liste reprend celle de son rang. Chaque fenêtre suit la disposition de son espace
  (`_wsOf` ; l'espace affiché pour une fenêtre présente sur tous). Envoyée sur un autre
  espace (`workspace-changed`), elle y prend la même zone (`normalizePath`). Raccourcis de
  séparateur et coupures agissent sur l'espace de la fenêtre active. Les places de la
  mémoire retiennent le rang de l'espace (`ws`) : à l'ouverture, celles de l'espace de la
  fenêtre passent en premier, mais la fenêtre n'est jamais envoyée sur un autre espace.
- **Chemins devenus invalides** : une zone coupée depuis renvoie à sa première moitié, une
  zone fusionnée à la zone qui la contient (`normalizePath`).
- **Séparateur visé** par `Super+Maj+flèche` et `Super+Maj+P/I` : l'ancêtre le plus proche de
  la zone active ayant le bon sens.
- **Déplacements** : la règle « ↑ ↓ vers l'extérieur → plein écran » devient « pas de zone
  voisine dans cette direction sur le même écran ». Depuis le plein écran, la flèche ramène
  dans la zone de ce côté de l'écran ; si toutes les zones touchent ce côté, ← → passent à
  l'écran voisin et ↑ ↓ ramènent à la zone d'avant. Ces règles redonnent exactement le
  tableau du §2 avec deux zones par écran.
- **Coupure de l'écran** (`orientation-overrides`) : elle fixe le sens de la racine.

### Carrousel (ajout du 2026-12-21)

**Demande** (mot pour mot) : « fait une UI pour l'écran de gauche (paysage). Je veux une
fenetre au premier plan qui prend la largeur de l'écran portrait. les fenetres suivantes
sont visibles en plus petit, en arriere plan. Leurs positions sont placés autour d'un
cerles en perspective du point de fuite premier placé au trois quart haut du milieu de
l'écran. avec ctr+tab ou ctrl+shift+tab on circule dans le cercle. Les suivantes doivent
être visibles avec une taille minimale d'un tiers de l'écran de large. ensuite on suit le
cercle deformé au point de fuite. Avec un raccourci habilement choisi et simple a faire sur
le corne, je veux passer en plein écran. Le meme raccourci revien au mode circulaire. »
Précisions ensuite : `Ctrl+Tab` n'était pas un bon choix (trouver mieux) ; rien ne doit
exiger la souris (elle reste pour le navigateur) ; cliquer une fenêtre du cercle l'amène
devant. Puis, après un premier essai : le point de fuite passe au **milieu du bord haut**
de l'écran (au lieu du quart de la hauteur). Puis : « la fenetre 2 et 6 doivent etres
encore plus grosses et on voit la moitié de leur hauteur en les placant plus loin sur le
cercle » (2 et 6 étaient les deux voisines). Puis : « fais en sorte qu'au maximum, il y
ait 6 fenetres maximum affichées. Celle au dessus de fenetre 1, au centre, affiche trois
point translucides dans une fenetre un peu générique, qui contient les 6émes et + restantes. »
Puis, le 2026-12-28 : « Quand je redemarre, je voudrais que tu lances des fenetres sur un
carrousel qui prend la place du vieux tillingz sur l'ecran de gauche. pour l'écran de droite,
conserve le tillingz horizontal de d'habitude ». Puis : « penses au taillle minhimales de
fvenetres, pour les fenetresd trop grandes écran utilise un snapshot de lappli (plein ecran
en particulier) », des fenêtres ouvertes au login à des places fixes, et « sur l'écran de
droite, quand je change le focus la fenetre occupe 70% de lecran, la modification est
dynamique ».

**Lecture retenue**

- Un mode propre à **un écran paysage**, l'écran du carrousel : réglage `carousel-monitor`
  (connecteur), par défaut l'écran paysage le plus à gauche. Il remplace les zones de cet
  écran ; les autres écrans gardent les leurs, et leurs dispositions mémorisées ne sont pas
  touchées (celles de l'écran du carrousel non plus : elles reviennent quand on le coupe).
  Un connecteur absent (écran débranché, faute de frappe) coupe le carrousel : tous les
  écrans ont leurs zones, plutôt qu'un carrousel posé sur un écran que l'on n'a pas choisi.
  Activé par `carousel-enabled` (préférences, ou `Super+C`), coupé par défaut : un tiers qui
  installe tillingz garde les zones partout.
  Un second carrousel, vertical, peut prendre un écran portrait (`carousel-vertical-monitor`,
  vide par défaut) : voir « Carrousel vertical ».
- **Fenêtre de devant** : la fenêtre active de l'écran (la plus récemment utilisée, à
  défaut). Largeur = largeur de l'écran portrait, lue à chaque fois (le plus large s'il y en
  a plusieurs, 5/8 de la zone de travail sans écran portrait), centrée.
  **Écart avec la lecture proposée (hauteur pleine)** : elle est posée en bas, à 70 % de la
  hauteur (`carousel-front-height`, de 0.3 à 1). Avec une hauteur pleine, tout le fond du
  cercle tomberait derrière elle : on ne verrait que deux bandes de 360 px sur les côtés.
  À 70 %, le fond du cercle se voit au-dessus d'elle. À 1, on retrouve la hauteur pleine.
- **Fenêtre de devant agrandie** (demande du 2026-12-29 : « la fenêtre active grossit de
  40 % ») : `carousel-front-scale`, de 1 (défaut) à 2, multiplie sa largeur et sa hauteur,
  bornées à la zone de travail. **Écart avec la demande** : à 1,4 en hauteur aussi
  (0,98 de l'écran), la fenêtre de devant couvrirait tout le cercle : les voisines
  passeraient entièrement derrière elle, il ne resterait que 21 px au-dessus. La hauteur
  agrandie s'arrête donc là où les voisines restent visibles à moitié au-dessus d'elle :
  au plus `hauteur / (1 + s1 / 2)`, s1 étant l'échelle des voisines (691 / largeur de
  devant). Sur un écran 1920 × 1080 avec un écran portrait de 1200 px : 1680 × 895 px au
  lieu de 1200 × 756 (largeur × 1,4, hauteur × 1,18, surface × 1,66) ; voisines de 691 ×
  368 px, moitié au-dessus, 120 px visibles sur les côtés ; intermédiaires et fenêtre
  générique au-dessus. Une hauteur réglée plus grande (`carousel-front-height` à 1) n'est
  jamais réduite. La géométrie est dans `carousel-geometry.js`, sans GNOME, testée par
  `gjs -m tests/carousel-geometry.js`.
- **Point de fuite** V : milieu du bord haut de la zone de travail (d'abord au quart de la
  hauteur, déplacé à la demande de FMG le 2026-12-21). Le conteneur des clones les coupe au
  bord de la zone de travail.
- **Six places au plus**, dont **les centres sont sur un cercle vu en perspective** :
  une ellipse qui passe en bas par le centre de la fenêtre de devant (angle 0) et en haut
  par celui de la place du fond (angle π), sous V. Une place à l'angle φ et à l'échelle s a
  son centre en y = ey + b cos φ et en x = milieu ± a sin φ × s / s1 : en perspective,
  l'écart au milieu diminue avec l'éloignement. La taille diminue de devant vers le fond :
  1200, 691, 307, 230 px ici. Les suivantes partent à droite, les précédentes à gauche.
  - **Voisines** (la suivante, la précédente) : largeur `carousel-neighbor-width` de
    l'écran, 0,36 par défaut (691 px ici), jamais moins d'un tiers. Angle où leur centre est
    à la hauteur du haut de la fenêtre de devant (≈ 102° ici) : **la moitié de leur hauteur
    se voit au-dessus d'elle**.
  - **Intermédiaires** (la 2ᵉ suivante, la 2ᵉ précédente) : à 140°, 16 % de la largeur de
    l'écran (307 px), plus haut et plus près du milieu. La demi-largeur a de l'ellipse est
    juste assez grande pour qu'elles ne passent pas derrière les voisines ; puis, à la
    demande de FMG (« les écarter un peu »), elles sont décalées vers l'extérieur d'un quart
    de leur largeur (77 px) : elles passent un peu derrière les voisines (65 px de large sur
    leur bas), et la fenêtre générique est entièrement dégagée entre elles.
  - **Fond** : en haut au centre, 12 % de la largeur (230 × 145 px), touchant le bord haut
    sous V. Avec 6 fenêtres, la 6ᵉ y est dessinée. À partir de 7, elle accueille une
    **fenêtre générique** : un cadre neutre (fond gris sombre, barre de titre vide, coins
    arrondis) avec trois points translucides, toujours visibles entre les deux
    intermédiaires. Elle tient lieu de toutes les fenêtres qui ne sont pas dessinées, de la
    3ᵉ suivante à la 3ᵉ précédente, dans l'ordre du cercle. Un clic l'amène sur la première
    d'entre elles (la 3ᵉ suivante), qui passe devant. En tournant, une fenêtre qui devient
    intermédiaire sort de la fenêtre générique (son clone part de là, en fondu), et celle qui
    n'est plus dessinée y rentre ; avec 6 fenêtres ou moins, sortie et rentrée se font au
    point de fuite.
  - **Pourquoi les voisines sortent un peu de l'écran** (« je me demande si le cercle existe
    encore », FMG) : la version précédente gardait les voisines contre les bords, à 768 px ;
    il ne restait pour le fond que des bandes dans les coins et une boîte au centre, et
    l'ensemble se lisait comme une grille. Pour que les centres décrivent une ellipse, les
    intermédiaires doivent être plus hautes et plus près du milieu que les voisines, sans
    passer derrière elles : il faut écarter les voisines. Elles passent à 36 % (691 px) et
    sortent de l'écran de 107 px chacune (85 % visibles) ; leur moitié haute reste entière
    au-dessus de la fenêtre de devant.
  - Les plus proches sont dessinées au-dessus des plus lointaines. Calcul seul, sans GNOME :
    `carouselGeometry()` de `carousel.js`.
- **Tourner** : la suivante (à droite) ou la précédente (à gauche) passe devant ; elle reçoit
  le focus. Toute fenêtre qui reçoit le focus autrement (`Alt+Tab`, dock, clic) passe aussi
  devant. Une fenêtre qui s'ouvre sur l'écran, ou y arrive, entre dans le cercle juste après
  celle de devant et passe devant.
- **Plein écran ↔ cercle** : la fenêtre de devant est maximisée sur l'écran, le cercle
  disparaît ; le même raccourci la ramène devant le cercle. L'état est propre à chaque fenêtre
  (ou à chaque paire de jumeaux), et non au carrousel : tourner amène la suivante dans son
  propre état, et une fenêtre qui revient devant reprend le sien. Un seul drapeau pour tout le
  carrousel mettait en plein écran toute fenêtre qui passait devant.
  **Le bouton agrandir de la barre de titre fait de même** (demande du 2026-12-30 : « les clic
  agrandir d'une fenêtre devrait me les passer en plein écran, actuellement ces boutons sont
  sans effets ») : agrandir la fenêtre de devant (bouton, double-clic sur la barre de titre,
  glisser vers le haut) la met dans ce plein écran ; restaurer (bouton, glisser) la rend au
  cercle. Sur des jumeaux, agrandir l'un des deux bascule la paire. Avant, tillingz
  démaximisait à la synchronisation suivante toute fenêtre de devant hors de ce plein écran
  (le bouton semblait sans effet) et remaximisait une fenêtre restaurée par le bouton après
  `Super+J` (elle restait en plein écran, hors du cercle). `_wantMax` retient, par fenêtre,
  l'état de maximisation que tillingz a obtenu en la posant (`_placeReal`) ; un écart vu à
  la synchronisation suivante vient de l'utilisateur (`_userMaximize`). Une fenêtre derrière
  qui se maximise d'elle-même est remise à sa place, et une fenêtre qui entre déjà maximisée
  dans le cercle (rien de retenu) est démaximisée comme avant.

**Technique : vraies fenêtres pour devant, clones pour le fond**

| Solution | Pour | Contre |
|---|---|---|
| Déplacer et redimensionner les vraies fenêtres (`move_resize_frame`) | fenêtres vivantes et cliquables | une fenêtre ne descend pas sous sa taille minimale (Firefox ≈ 450 px : le fond à 330 px est impossible) ; chaque rotation redimensionne toutes les fenêtres (l'application se redessine, Wayland peut ignorer une demande) ; pas d'animation fluide |
| Transformer les acteurs des vraies fenêtres (échelle, translation) | vraie perspective, vivantes | sous Xwayland, le serveur X ne connaît pas la transformation : les clics tombent ailleurs ; GNOME anime lui-même ces acteurs |
| **Mixte, retenue** : devant, la vraie fenêtre ; au fond, des `Clutter.Clone` mis à l'échelle | vraie perspective et toute petite taille ; les clones sont vivants (ils suivent le contenu) ; une rotation ne redimensionne rien | un clone ne reçoit pas le clavier : il faut faire passer la fenêtre devant pour l'utiliser, ce que veut justement le carrousel |

- Toutes les fenêtres du cercle ont **le même cadre** : celui de devant. Une rotation ne
  change donc la taille d'aucune fenêtre : celle qui passe devant est déjà à la bonne
  taille. La fenêtre de devant est montrée ; celles du fond sont **cachées**
  (`actor.hide()`), et leurs clones sont posés sur le cercle.
- Pourquoi cacher plutôt que rendre transparent : mutter ne peint pas la partie d'une
  fenêtre recouverte par une autre (culling de `MetaWindowGroup`), et un clone placé parmi
  les fenêtres hérite de ce découpage : il ne montrait que l'ombre de la fenêtre. Un acteur
  masqué est exclu du découpage, et un clone peint quand même sa source masquée. Masquée,
  une fenêtre de fond ne reçoit pas non plus la souris. Si mutter la remontre (changement
  d'espace de travail), elle est recachée.
- Les clones sont dans un conteneur de `global.window_group`, découpé à la zone de travail
  de l'écran (rien ne déborde sur l'écran voisin), placé **juste sous la fenêtre de devant**.
  mutter réordonne les fenêtres à chaque changement d'empilement et ferait passer le
  conteneur au-dessus d'elles : il est replacé à chaque signal `restacked`.
- Animations (250 ms, `ease`) : les clones glissent vers leur nouvelle place ; celle qui
  passe devant part de la place de son clone (translation et échelle de son acteur, ramenées
  à zéro) ; celle qui quitte le devant part de sa place réelle.
- **Clic** : un clone est réactif ; un clic active sa fenêtre, qui passe devant (le cercle
  tourne jusqu'à elle). Rien ne l'exige : tout se fait au clavier.
- **Avec les zones** : l'écran du carrousel n'a plus de zones. Ses fenêtres rangées sortent
  de la table de suivi ; `_placeZone` et `_expand` vers cet écran (déplacement au clavier,
  mémoire des fenêtres, `_findRoom`, lâcher contre un bord) font entrer la fenêtre dans le
  cercle (`Carousel.adopt`). La grille n'y est jamais affichée (`_screenCovered`), et les
  raccourcis de séparateurs et de coupure n'y font rien. Une fenêtre en cours de mesure
  (`_probeMinSize`) n'entre dans le cercle qu'après (`_restore` relance la mise en place).
  Les dialogues restent hors du cercle. Les fenêtres en plein écran applicatif (jeu, `F11`)
  y sont (`_inRing`, qui n'exige pas, comme `_isManageable`, une fenêtre redimensionnable ou
  maximisable) : derrière, un aperçu ; devant, laissées telles quelles.
- **Plein écran dans le cercle : une image fixe** (demande du 2026-12-29 : « quand on a
  une fenêtre qui est plein écran, on puisse en afficher un png dans une minifenêtre »).
  **Ce qui gênait** (reproduit dans le Shell sans écran, `e0dfa84` à `0653de7`) : derrière,
  l'aperçu était un clone vivant d'une fenêtre de la taille de l'écran (un jeu qui dessine
  sans cesse) ; devant, la fenêtre couvrait tout l'écran et **aucun raccourci du carrousel
  n'agissait** : `Super+O` / `Super+L` passaient par le plein écran applicatif (changer
  d'écran vers le haut ou le bas : rien), `Super+J` ne la voyait pas (`isMember` écarte le
  plein écran), et seuls `Super+K` / `Super+M` agissaient, en l'envoyant en plein écran sur
  l'autre écran. Le cas qui l'a montré : un jeu Godot (client X11, par XWayland, réglé en
  plein écran sur un écran cible), qui passait d'un écran à l'autre en plein écran sans
  jamais entrer dans le cercle.
  **Maintenant** :
  - derrière, une fenêtre en plein écran est une **image fixe** de son contenu, prise
    (`Meta.WindowActor.paint_to_content`) quand elle entre dans le cercle, le plus souvent en
    quittant le devant, et reprise chaque fois qu'elle le quitte de nouveau ; pas de
    rafraîchissement entre-temps : cachée, la fenêtre ne change pas à l'écran, et une image
    reprise à intervalles réveillerait le jeu pour rien. L'image est une texture en mémoire,
    jamais écrite sur le disque : rien dans le dépôt ni dans un cache, rien à effacer.
    Faute d'image, le clone vivant reste. Les fenêtres seulement trop grandes gardent leur
    clone vivant : elles ne dessinent pas sans cesse, et leur aperçu reste juste ;
  - un clic sur l'image, ou une rotation, la ramène devant, en plein écran comme avant ;
  - devant, `Super+O` / `Super+L` font tourner le cercle ; `Super+J` la fait sortir du
    plein écran (`unmake_fullscreen`) : elle prend la place de devant et le cercle
    réapparaît ; `Super+J` de nouveau la remet en plein écran. `Super+←` / `Super+M`
    l'envoient toujours en plein écran sur l'écran voisin. Une application qui refuse de
    quitter le plein écran y reste : régler le jeu en mode fenêtré le fait entrer dans le
    cercle comme une fenêtre ordinaire.
- **Tailles minimales** : `_fit` agrandit la place de devant à la taille minimale connue de
  la fenêtre (mesurée à l'ouverture, retenue pour l'application, ou apprise : même cadre
  demandé depuis 400 ms et refusé). Plus grande que la zone de travail, elle part du bord
  haut et dépasse : **pas de maximisation**, car mutter dit alors la fenêtre ni
  redimensionnable ni maximisable, et elle sortirait du cercle sans revenir à sa place. Les
  clones sont réduits par `min(largeur, hauteur)` et centrés dans leur place : ni tronqués
  ni débordants. Un aperçu est un `Clutter.Clone` vivant, pas une image figée.
- **Règles de placement** (`placement-rules`, `_placementRule`, `_placeByRule`) : appliquées
  dans `_restore`, avant la mémoire des fenêtres, et seulement aux fenêtres ouvertes dans
  les `placement-rules-window` secondes après le premier `enable()` du processus
  (`sessionStart`, au niveau du module : le verrouillage d'écran désactive et réactive
  l'extension sans la relancer). Une fenêtre de temps, et non « la première fenêtre de
  chaque règle », parce qu'une application rouvre parfois plusieurs fenêtres (session de
  Firefox) et qu'une fenêtre fermée puis rouverte dans la journée doit suivre la mémoire,
  pas la règle. Demande de nzmonzmp : « je veux pouvoir conserver les deplacement de
  fenetre vers l'autre écran (firefox en particulier) ». Après relecture par un critique,
  validée par nzmonzmp, meta-agents et l'agent : la fenêtre se ferme dès que chaque règle
  a servi une fois (`rulesServed`), au plus tard à 120 s (et non 180 s, qui prolongeait
  le temps où une fenêtre ouverte à la main suit encore une règle) ; le journal dit
  laquelle des deux l'a fermée. La première fenêtre d'une application pendant cette
  fenêtre de temps (`rulesApps`) n'est pas suivie pour son titre : le Firefox principal ne
  part pas dans le carrousel si un onglet Google Agenda est restauré. Titre provisoire : `_watchTitle` suit
  `notify::title` 20 s (`TITLE_WAIT_MS`) quand une règle à titre peut encore valoir ; à la
  première correspondance, un seul placement, puis plus rien. Le suivi s'arrête à tout geste
  de l'utilisateur : `grab-op-begin` sur la fenêtre, un raccourci de tillingz sur la fenêtre
  active, ou un changement d'écran après `TITLE_SETTLE_MS` (1,5 s, le temps de la mise en
  place).
- **Déplacements gardés et mémoire** : une fenêtre rangée qui change d'écran par un
  raccourci de GNOME sort de la table (`_leaveZone`), y compris quand le changement d'écran
  change aussi son espace de travail (espaces sur l'écran principal seulement :
  `_onWorkspaceChanged` la ramenait sinon dans sa zone). Le carrousel retient ses fenêtres
  dans la mémoire des fenêtres (écran du carrousel, zone `''`) ; une fenêtre qui passe des
  zones au cercle ou l'inverse emporte sa place (`_carrySlot`, `takeSlot`), si bien que la
  mémoire garde le dernier écran choisi, sans doublon. Les arrivées dans le cercle juste
  après un changement d'écrans (3 s, écran débranché) ne sont pas retenues.
- **Zone active agrandie** (`focus-width`, `focus-height`, `_focusTree`, `focusTree` de
  `zone-tree.js`) : les ratios du chemin de la zone active sont remplacés au calcul des zones
  (`_zones`) seulement, puis `fitTree` fait passer les tailles minimales avant ; la disposition
  enregistrée ne change pas, d'où le retour exact à la coupure réglée quand l'option revient à
  0. La zone active est celle de la dernière fenêtre active rangée de chaque écran
  (`_focusZones`) : donner le focus au carrousel, à une fenêtre flottante ou en plein écran ne
  change rien ailleurs. Demande de nzmonzmp du 2027-01-01 : « prends 60 % de la largeur pour
  l'écran gauche (70 % de la hauteur pour l'écran de droite) pour la fenêtre active ». Une part
  **par sens de séparateur** (`v` → `focus-width`, `h` → `focus-height`), et non par
  orientation d'écran ni par connecteur : c'est la règle la plus simple qui donne exactement la
  demande sur poseidon (paysage à gauche, coupé en colonnes ; portrait à droite, coupé en
  rangées), sans nommer d'écran. La largeur d'une zone est le produit des parts de ses
  séparateurs `v` : chacun des `k` séparateurs `v` du chemin donne `focus-width^(1/k)`
  (`focusShare`), de même pour `h`, et trois colonnes donnent bien 60 %. ~~`focus-area`, part de
  la surface (0,8), du 2027-01-01~~ : remplacée le même jour par cette demande, avant tout essai.
  ~~`focus-ratio`, même part sur chaque séparateur~~ : retirée, sous un autre nom pour que le
  0,7 posé sur poseidon ne soit pas relu. Un geste de séparateur sur ce chemin
  (`_moveSeparator`, `_onResized`, le redimensionnement en direct, qui part de l'arbre affiché)
  règle la part de son sens par l'inverse (`focusShareOf` : part^`k`), enregistrée ; un sens
  coupé (0) laisse régler son séparateur comme d'habitude. Les séparateurs hors du chemin sont
  recopiés dans la disposition enregistrée (`_splitFocusGesture`). `ratio-reset` agit sur la
  disposition enregistrée seulement. Sans zone active retenue (déverrouillage), la fenêtre
  rangée la plus récemment utilisée de l'écran (`get_tab_list`). Dans les carrousels, les
  groupes de la place de devant suivent la même règle sur leur place (`_shownTree`, zone de
  `g.focus`) ; un geste sur leur séparateur (`_learnSplit`) passe par `_splitFocusGesture` ; la
  fenêtre de devant seule n'est pas touchée. Un groupe découpé (`shared-layouts`, ci-dessous)
  n'a pas de zone active agrandie (`_focusPath` rend null).
- **Bandeaux du carrousel vertical** (demande de nzmonzmp du 2027-01-02 : « sur l'écran de
  droite, que des fenêtres en bandeau possible ») : gardés dans `Carousel._setGroup`, par où
  passe tout arbre de groupe (coupure, arrivée d'un autre écran, restauration, retrait
  d'une fenêtre), qui le remplace par `bandTree` s'il a une colonne ; et `cut` y prend toujours
  le sens `h`. `Super+I` donne une rangée, et non rien : le geste garde son sens (« une
  fenêtre de plus dans le groupe »), seule la forme change. Pile de rangées égales dans
  l'ordre de lecture plutôt qu'un pivot de l'arbre, qui laisserait des colonnes dans une
  grille.
- **Espace partagé** (`prefer-rows`, `prefer-rows-min-height`, `sharedLayout`) : demandes de
  nzmonzmp du 2027-01-02 (« on privilégie les grandes largeurs de fenêtres » ; trois terminaux, dont Orgue
  et Tierce, en colonnes étroites dans un groupe du carrousel de gauche mis en plein écran,
  arbre `v` 0,747 puis `v` 0,546, fait par deux `Super+I`). Reprise de procédés plus anciens
  plutôt qu'une règle neuve : le sens de coupure choisi selon la forme (première coupure d'un
  écran selon son orientation, `a5884f9`, toujours en place ; pivot d'un groupe entre paysage
  et portrait, `3a58a3a`), le seuil de 300 px par moitié (`a5a5d83`, retiré par `dbc1b49`
  parce qu'il empêchait de couper une zone de moins de 600 px même pour un terminal qui
  descend plus bas) et les tailles minimales apprises qui passent avant (`fitTree`,
  `885a3aa`). Aucun des deux premiers ne suffit : sur un écran paysage, la forme donne des
  colonnes. Le seuil revient donc, non comme refus de couper, mais comme limite des bandeaux :
  hauteur de la place du groupe / nombre de fenêtres ≥ le seuil (`rowsFit`), et les tailles
  minimales doivent tenir (`fitTree` sur les bandeaux) ; sinon, les colonnes, donc la coupure
  demandée, restent permises. Seuil en pixels plutôt qu'un nombre de fenêtres : il suit la
  place (devant ou plein écran) et l'écran. 300 px, environ quinze lignes de terminal, pour que
  trois terminaux tiennent en plein écran sur 1080 px. Même garde que le carrousel vertical
  (`_setGroup`, et `cut` qui prend `h`). La place change au plein écran de `Super+J` :
  `_refreshRows` revoit le groupe (bascule, arrivée, restauration) ; dans l'autre sens, des
  bandeaux restent des bandeaux (pas de retour automatique aux colonnes, qui ferait sauter les
  fenêtres). Les écrans à zones gardent `Super+I` en colonnes : leur arbre est réglé à la main,
  coupure par coupure.
  Forme précisée le même jour (« la fenêtre principale garde sa hauteur avec un split
  vertical, Orgue et Tierce se partagent l'espace restant avec un horizontal ») : trois
  fenêtres et plus, principale + pile (`isMainStack`), et non tout en bandeaux (~~`8bfdd13`,
  toutes les fenêtres en bandeaux~~) ; deux fenêtres restent en bandeaux. Principale = la
  première dans l'ordre de lecture (celle qui était devant quand le groupe s'est formé, ou
  la colonne de gauche), et non une application nommée : rien n'y dépend d'un titre. Changer
  de principale = échanger (`swapZone`, `Super+Ctrl+K/M`), l'arbre ne change pas. Le seuil
  compte les bandeaux de la pile (`stackCount` : n − 1 dès trois). Une forme déjà en place
  garde ses séparateurs, réglés à la main ou appris. Depuis les découpages (ci-dessous),
  `prefer-rows` ne décide plus que pour un groupe sans découpage (plus de quatre fenêtres,
  découpage absent, ou où une fenêtre ne tient pas).
- **Découpages des espaces partagés** (`shared-layouts`, `presetTree`, `applyPreset`,
  `withPreset` de `zone-tree.js`, `Carousel._presetCells`) : demande de nzmonzmp du 2027-01-02
  (« pour le decoupage en fonction du nombre de fenetres j'aimerai que l'outil s'en souvienne
  au demarrage », puis les parts ; le premier « ecran portrait » de la demande est lu
  « paysage », puisque le second dit « separateur horizontal uniquement »). Un arbre par
  orientation de l'écran (`isPortrait` de la zone de travail, et non le connecteur ni
  `this.vertical` : la règle suit l'écran) et par nombre de fenêtres (2 à 4), dans une clé
  JSON, et non des parts fixes dans le code : la forme de `layouts`, déjà connue, et une
  mémoire dans dconf, sauvegardée par la machine avec le reste. Gardé dans `_setGroup`, par où
  passe tout arbre de groupe, avant les bandeaux et `sharedLayout` : coupure (`Super+I`,
  `Super+U`), retrait (`Super+Maj+I/U`, fenêtre fermée), arrivée d'un autre écran, plein
  écran (`_refreshRows`), restauration à l'ouverture de session. Les fenêtres vont dans
  l'ordre de lecture (`applyPreset` : k-ième zone → k-ième zone), d'où la principale
  d'abord et `Super+Ctrl+O/K/L/M` qui garde l'échange (l'arbre a déjà la forme du
  découpage, la correspondance est l'identité). Refusé, au profit de l'ancienne règle, si
  une fenêtre n'y tient pas à sa taille minimale (`fitTree`), ou si le découpage a des
  colonnes dans le carrousel vertical (bandeaux seulement, `onlyBands`) ; les défauts
  portrait n'ont que des `h`, donc s'y appliquent tels quels. Un séparateur déplacé dans un
  groupe découpé (`_storeTree` : souris, `Super+Maj+O/K/L/M`) réécrit le découpage de ce
  nombre et de cette orientation (`withPreset`, millièmes), au lieu de
  `carousel-split-ratio` ; `changed::shared-layouts` refait les groupes découpés des deux
  carrousels (`_refreshRows`). Conflit avec `focus-width` / `focus-height` : choix de
  meta-agents du 2027-01-02, le découpage l'emporte, la fenêtre active d'un groupe découpé ne
  grandit pas (`g.preset`, `_focusPath`) ; ailleurs, l'agrandissement reste. Les écrans à
  zones ne sont pas concernés : leur arbre est réglé à la main, coupure par coupure, avec des
  zones qui peuvent être vides ; leur imposer une forme selon le nombre de fenêtres
  changerait ce geste (sur poseidon, les deux écrans sont des carrousels).
- **Robustesse du carrousel** : `_safeSync` entoure chaque `_sync` (file d'attente,
  `toggleFull`) ; une erreur est journalisée et tout est rendu (`_teardown`, sinon les
  acteurs cachés remontrés un à un), pour qu'aucune fenêtre ne reste cachée. La
  revérification de 400 ms n'est réarmée que tant qu'un cadre demandé n'est pas obtenu
  (`_asked`) ; un cadre jamais obtenu est oublié au bout de 5 s (`ASK_GIVE_UP_US`).
- **Entrer dans le cercle depuis un autre écran** : `adopt` pose d'abord la fenêtre à la
  place de devant, puis l'envoie sur l'écran si besoin. `move_to_monitor` seul ne suffit
  pas : mutter laisse sur son écran une fenêtre plus haute que la zone de travail du
  carrousel (une zone de l'écran portrait, 1551 px de haut).
- ~~**`Super+K` fait comme `Super+↑`** sur l'écran du carrousel (demande du 2026-12-29)~~ :
  remplacé le 2027-01-01, voir « Directions O / K / L / M » plus bas (`Super+K` = gauche
  partout).
- **Sortir du cercle vers un autre écran** : au clavier (`Super+←` / `Super+M`), la fenêtre
  va dans la zone la plus proche de l'écran voisin (`_moveCarousel`). Sortie autrement
  (raccourci de GNOME `Super+Maj+←/→`, application qui se déplace), elle entre dans la zone
  de son nouvel écran sous son centre (`_releaseLeavers`, qui retient l'écran de chaque
  fenêtre du cercle au dernier placement). Déplacée à la souris (`grab-op-begin`), elle
  reste libre, comme toute fenêtre déplacée à la souris, sauf lâchée contre un bord.
- Couper le carrousel (ou l'extension) rend tout : fenêtres montrées, transformations
  remises à zéro, clones détruits ; les fenêtres restent au cadre de devant.

**Raccourcis et clavier Corne**

- **`Ctrl+Tab` écarté**. Un raccourci global de mutter prend la touche partout et
  définitivement : un gestionnaire de `Main.wm.addKeybinding` ne peut pas rendre la touche à
  l'application. On ne pourrait que l'ajouter et le retirer selon la fenêtre active ; même
  ainsi, la fenêtre de devant (Firefox, VS Code, un terminal) perdrait son changement
  d'onglet, justement là où on travaille.
- **Tourner : `Super+L` (↓, la suivante) et `Super+O` (↑, la précédente)** (sens inversé
  le 2026-12-29 à la demande de nzmonzmp : « je voudrais inverser super+o/l » ; d'abord
  `Super+O` la suivante), les raccourcis
  « fenêtre vers la zone du haut / du bas » de tillingz. L'écran du carrousel n'a pas de
  zones : ↑ ↓ y sont libres et font tourner le cercle (↓ la suivante, ↑ la précédente) ; ← → gardent leur
  sens, passer d'un écran à l'autre (sortir la fenêtre de devant du cercle, ou y faire
  entrer une fenêtre). Sur le Corne : pouce gauche sur Super, annulaire droit sur `O`
  (rangée du haut) ou `L` (rangée de repos), sur la couche de base, sans changer de couche :
  le geste « Super + lettre » recommandé au §3, avec les réflexes des flèches de la couche
  Nav. Super est réservé au gestionnaire de fenêtres : aucune application ne le perd.
- **Tourner depuis l'écran : `Super+Tab` / `Super+Maj+Tab`** (demande du 2027-01-01 :
  « je voudrais que nav+tab et nav+shift tab fasse tourner les carroussels, plus pratiques
  que double tap, nav+tab fait changer le focus sur lautre ecran », puis « je ne veux plus
  utiliser les vrai alt+tab » ; le Corne envoyait alors Super+Tab pour Nav + Tab, puis pour
  Sym + Tab, Nav + Tab passant au changement d'écran ci-dessous). Défauts de
  `carousel-next` (la suivante, comme `Super+L`) et `carousel-previous` (la précédente,
  comme `Super+O`). Ils visent le carrousel de **l'écran qui a le focus** : celui de la
  fenêtre active, même hors du cercle ; sans fenêtre active, celui du pointeur. Une fenêtre
  active sur un écran à zones ne donne aucun carrousel : le raccourci y parcourt les zones de
  l'écran depuis le 2027-01-02 (ci-dessous), et il ne faisait rien avant (et non le carrousel du
  pointeur : avant, la façade `Carousels` y retombait, et le focus sautait
  sur l'autre écran). GNOME les prend pour `switch-applications(-backward)` :
  `install.sh` les en retire ; `Alt+Tab` reste au changement de fenêtre. Le saut de focus
  d'`Alt+Tab` vers l'autre écran vient de GNOME, pas de tillingz : le sélecteur suit l'ordre
  d'usage de tout l'espace de travail, tous écrans confondus.
- **Parcourir l'espace avant de tourner** (demande de nzmonzmp du 2027-01-02 : « quand je
  fais sym+tab, je veux que ça cycle en déplaçant le focus aussi sur les fenêtres dans un
  même espace »). `carousel-next` / `carousel-previous` (`Carousel.cycle`, `cycleTarget` de
  `carousel-geometry.js`, testé sans GNOME) : si la fenêtre active est dans un groupe de la
  place de devant (plein écran de `Super+J` compris), le focus passe à la fenêtre suivante
  (précédente) du groupe, dans l'ordre de ses zones (`leafOrder` : ordre de lecture ; pour
  principale + pile, la principale puis la pile de haut en bas). Aucune fenêtre ne bouge, sauf
  par les parts de la fenêtre active (`focus-width`, `focus-height` : voulu). Après la
  dernière (avant la première), le cercle tourne et le focus va à la **première** (dernière)
  fenêtre du membre qui passe devant, et non à la dernière active de ce groupe comme avec
  `Super+L` / `Super+O`, qui gardent la rotation d'un groupe entier. Un seul membre dans le
  cercle : le focus boucle dans son groupe. Une fenêtre seule : rotation, comme avant. Sur un
  écran à zones (`_cycleZones`), où `Super+Tab` ne faisait rien, l'espace est l'écran : le
  focus parcourt ses fenêtres rangées en zones, dans l'ordre de lecture des zones (plusieurs
  fenêtres d'une zone : par ordre d'ouverture, `get_stable_sequence`), et boucle ; l'écran
  est l'équivalent de la place de devant, découpée en zones comme lui. Rien pour une
  fenêtre en plein écran (`full`), libre ou réduite.
- **Changer d'écran : `Super+Ctrl+Tab` / `Super+Ctrl+Maj+Tab`** (demande du 2027-01-01, mot
  pour mot : « sym+tab fait tourner le carroussel (comme super+o/l sur ecran gauche) nav+tab
  fait changer le focus pour l'ecran suivant gauche-droite »). Le Corne envoie Super+Tab pour
  Sym + Tab (la rotation ci-dessus, inchangée) et Super+Ctrl+Tab pour Nav + Tab (zmk-config).
  Raccourcis `focus-monitor-next` / `focus-monitor-previous` : le focus passe à l'écran
  suivant (précédent) **de gauche à droite**, par la position des écrans et non par leur
  numéro chez mutter, et revient au premier après le dernier (`monitorCycle` de
  `zone-tree.js`, testé sans GNOME). Sur l'écran d'un carrousel, il va à sa fenêtre de devant
  (celle que montre le cercle) ; sur un écran à zones, à la dernière fenêtre active de
  l'écran. Aucune fenêtre ne bouge. Un écran sans fenêtre visible est sauté (et non un focus
  perdu sur le bureau). Sans fenêtre active, l'écran de départ est celui du pointeur. Libres
  dans GNOME 46 sur la machine (lu le 2027-01-01 : `switch-panels` est `Ctrl+Alt+Tab`,
  aucun raccourci personnel ni de paintz ou Solaar sur Tab) : rien à libérer.
- **Plein écran ↔ cercle : `Super+J`**, la bascule plein écran déjà connue de tillingz :
  index droit sur la rangée de repos, et le même raccourci revient au cercle, comme demandé.
- **Jumeaux : `Super+I`** (demandes du 2026-12-29 : « un raccourci clavier permet de mettre
  un affichage avec deux fenêtres avec un séparateur vertical », puis « on affiche les deux
  dans un affichage jumeaux ; le carrousel conserve son comportement de défilement »).
  `Super+I` coupe une zone en gauche / droite ; l'écran du carrousel n'a pas de zones, le
  geste y garde son sens : la fenêtre de devant et la suivante du cercle deviennent
  **jumeaux**, un seul membre du cercle. Devant, ils sont côte à côte dans la place de
  devant (agrandie par `carousel-front-scale` comme une fenêtre seule), séparés par un
  séparateur vertical ; les voisines et le reste du cercle restent autour. `Super+O` /
  `Super+L` font tourner le cercle comme d'habitude : les jumeaux tournent ensemble, et aux
  autres places ils sont une miniature des deux côte à côte (deux clones vivants dans un
  cadre à la taille de la place de devant, réduit comme les autres aperçus). Un clic sur
  elle, ou une rotation, les ramène devant ; la fenêtre active est celle des deux qui
  l'était en dernier. `Super+I` sur des jumeaux devant les sépare (deux membres côte à côte
  dans l'ordre du cercle) ; `Super+Maj+I` aussi.
  Depuis le 2027-01-01, les jumeaux sont le cas à deux fenêtres des **zones de la place de
  devant** (voir « Zones dans la place de devant ») : `Super+I` sur des jumeaux ne les sépare
  plus, il recoupe la zone active ; `Super+Maj+I` les sépare. Leur séparateur se règle comme
  ceux des zones (`Super+Maj+K` / `Super+Maj+M`, la souris) ; sa place de départ est
  `carousel-split-ratio` (0,5 par défaut, de 0,1 à 0,9), retenue chaque fois que l'on déplace
  le séparateur de jumeaux, et non plus une valeur partagée par toutes les paires : chaque
  groupe a ses séparateurs. Elle n'est pas dans `layouts`, qui garde les zones de cet écran
  pour quand le carrousel est coupé.
  **Plusieurs groupes** peuvent coexister ; une fenêtre n'est que dans un groupe,
  et `Super+I` prend la suivante qui est seule (pas une fenêtre en plein écran). Une fenêtre
  quitte son groupe quand elle se ferme, quitte l'écran du carrousel ou passe en plein
  écran (sa zone est retirée, la voisine prend sa place) ; un groupe réduit à une fenêtre est
  défait ; sur un autre espace de travail, il attend. **`Super+J` sur des jumeaux** (demande
  du 2026-12-29 : « quand je fais super+j de jumeaux, c'est les jumeaux qui passent en plein
  écran ») : le groupe entier sur toute la zone de travail de l'écran, avec ses séparateurs,
  le cercle caché ; `Super+J`
  les rend à la place de devant. Ce n'est pas le plein écran applicatif (`make_fullscreen`)
  mais un agencement de la paire.
  Aucun raccourci nouveau pour les jumeaux : `Super+I` et `Super+Maj+I` sont déjà ceux de
  tillingz, sans conflit dans GNOME ni avec paintz (`Super+Alt+D`, `Super+Alt+Maj+Q`).
  Alternative écartée : une touche propre (`Super+B`, libre), qui serait un raccourci de plus
  à apprendre pour le même geste.
  *Abandonné* : la première version (`0653de7`) quittait le cercle pour une vue à deux
  fenêtres, où `Super+O` / `Super+L` remplaçaient la fenêtre active ; nzmonzmp veut garder
  le défilement du cercle.
- **Le pointeur suit la fenêtre active** (`carousel-pointer-follows`, faux par défaut ;
  demande du 2026-12-29 : « l'encodeur de scroll n'est pas sur la fenêtre active »).
  L'encodeur du clavier envoie des événements de molette, qui vont, sous Wayland, à la
  fenêtre sous le pointeur ; dans le carrousel, le pointeur reste souvent sur un aperçu ou
  une autre place. Réglage vrai : quand la fenêtre active change (rotation, jumeaux,
  `Super+J`, clic sur un aperçu), si le pointeur est sur l'écran du carrousel et hors d'elle,
  il saute en son centre (`warp_pointer`). **Compromis** : le pointeur saute ; il ne bouge
  pas s'il est déjà sur la fenêtre active ou sur un autre écran. Écarté : envoyer la molette
  à la fenêtre active quelle que soit la position du pointeur, ce que GNOME ne permet pas à
  une extension sans intercepter tous les événements de la souris.
- **Activer / couper : `Super+C`** (C comme carrousel), libre dans GNOME 46 (vérifié sur
  la machine : `Super+A/D/H/N/S/V` et `Super+1..3` sont pris, pas `Super+C`). Main gauche
  seule : pouce sur Super, majeur sur `C`.
- **Pistes écartées** : la molette ou un bouton de la souris (FMG veut le clavier seul) ;
  un mode modal (une touche ouvre le cercle, des touches simples le font tourner) : un état
  de plus à garder en tête, pour le même nombre de touches que `Super+O`. Une touche dédiée
  sur le Corne n'est pas nécessaire ; si le besoin vient, une combinaison ZMK (deux touches
  pressées ensemble) qui envoie `Super+O` est la piste à proposer à zmk-config.

**Critères d'acceptation** (vérifiés dans le Shell sans écran, deux écrans virtuels
1920 × 1080 et 1200 × 1920, fenêtres GTK de test, raccourcis tapés par un clavier virtuel)

1. Carrousel actif, fenêtres envoyées sur l'écran paysage : celle qui a le focus est
   devant, 1200 × 756 px, centrée, posée en bas ; les autres sont cachées, à son cadre, et
   leurs clones sont sur le cercle. Avec 9 fenêtres : voisines de 691 px (36 %), de 106 à
   541 px de haut, la moitié au-dessus de la fenêtre de devant, sortant de 107 px de chaque
   côté ; intermédiaires de 307 px, de 49 à 243 px de haut, un peu derrière les voisines
   (65 px) ; fenêtre générique de 230 × 145 px en haut au centre, touchant le bord haut,
   entièrement visible. Avec 6 fenêtres, la 6ᵉ est au fond, sans fenêtre générique.
   Petits nombres : 2 fenêtres, devant et la voisine de droite ; 3, devant et les deux
   voisines ; 4, plus l'intermédiaire de droite ; 5, plus celle de gauche.
2. `Super+L` fait passer la suivante devant, `Super+O` la précédente ; le cercle tourne.
3. `Super+J` maximise la fenêtre de devant et retire le cercle ; `Super+L` amène la
   suivante dans son propre état (au cercle si elle n'a jamais eu `Super+J`) ; `Super+O`
   ramène la première, de nouveau en plein écran ; `Super+J` sur elle revient au cercle.
4. Un clic sur un clone (voisine ou fond) fait passer sa fenêtre devant. Un clic sur la
   fenêtre générique fait passer devant la première fenêtre qu'elle contient ; après
   `Super+L` puis `Super+O`, elle contient de nouveau les mêmes fenêtres. Fermer des
   fenêtres jusqu'à 6 retire la fenêtre générique et dessine les 6.
5. `Super+M` (ou `Super+←`, selon le côté) vers l'écran portrait sort la fenêtre de devant du cercle et la
   range dans une zone ; la direction opposée l'y fait revenir, devant, même quand elle
   est plus haute que l'écran du carrousel.
6. Une fenêtre qui s'ouvre sur l'écran du carrousel, mesurée ou non, arrive devant.
7. Changer d'espace de travail et revenir garde le cercle.
8. `Super+C` coupe le carrousel : toutes les fenêtres sont visibles, sans clone ; `Super+C`
   le rétablit. Désactiver l'extension ne laisse ni clone, ni fenêtre cachée, ni
   transformation.
9. Les zones des autres écrans ne changent pas.
10. Écrans rangés comme sur poseidon (paysage à gauche, x = 0, y = 384 ; portrait à droite,
    x = 1920), dispositions mémorisées de l'utilisateur : le carrousel prend l'écran de
    gauche, l'écran de droite garde sa coupure haut / bas (0,808).
11. Une fenêtre du cercle envoyée sur l'écran portrait par `move_to_monitor` (comme le fait
    `Super+Maj+→` de GNOME) y entre dans la zone sous son centre.
12. `carousel-monitor` réglé sur l'écran portrait y déplace le carrousel ; un connecteur
    absent le coupe ; vide, il revient à l'écran paysage. Désactiver puis réactiver
    l'extension ne laisse aucune erreur dans le journal.
13. Fenêtre à grande taille minimale (1500 × 900) et fenêtre en plein écran dans le
    cercle : aperçus entiers dans leur place ; devant, la première est agrandie à
    1500 × 937, la seconde reste en plein écran. Une fenêtre plus haute que l'écran
    (1137 px) reste dans le cercle.
14. Règles : deux fenêtres d'une même application ouvertes avec le titre « Mozilla
    Firefox » vont à droite (zone `a`) ; celle dont le titre devient « Google Agenda… »
    2 s après passe dans le cercle ; une fenêtre « Signal » va dans la zone `b`.
15. `focus-ratio` à 0,7 : le focus sur la fenêtre du bas lui donne 1344 px sur 1920, celui
    sur la fenêtre du haut les lui rend ; la disposition enregistrée reste à 0,808.
16. Règles : une fenêtre envoyée sur l'autre écran puis ramenée avant que son titre change
    n'est plus suivie ; son titre change ensuite sans qu'elle bouge, alors que sa jumelle
    non déplacée est rangée par la règle à titre. La mémoire des fenêtres garde un seul
    emplacement par fenêtre, dont le carrousel. Une fenêtre ouverte après la fenêtre de
    temps suit la mémoire, pas la règle.
17. Règles closes dès que chacune a servi (journal : « chaque règle a servi ») ; la première
    fenêtre d'une application reste à la place de sa règle sans titre quand son titre
    devient « Google Agenda », la suivante passe dans le carrousel.
18. `focus-ratio` à 0,7, disposition `h` 0,6 dont le haut est coupé `v` 0,3 : focus en bas,
    le séparateur monté au clavier fait passer la part à 0,71 (bas : 1363 px) ; la coupure
    hors chemin (fenêtre du haut à gauche : 360 px de large) et la disposition enregistrée
    (0,6 et 0,3) ne changent pas ; deux pas vers le bas donnent 0,69.
19. Erreur provoquée dans `_sync` : journalisée, aucune fenêtre ne reste cachée ; la
    synchronisation suivante rebâtit le cercle. Au repos, aucun minuteur ne tourne.
20. `carousel-front-scale` à 1,4, 9 fenêtres : devant 1680 × 895 px, centrée, en bas ;
    voisines visibles à moitié au-dessus et sur 120 px de chaque côté, intermédiaires et
    fenêtre générique au-dessus. Remis à 1 sans recharger : 1200 × 756 tout de suite.
    `gjs -m tests/carousel-geometry.js` passe (géométrie seule, sans GNOME Shell).
21. Jumeaux, 6 fenêtres dont une en plein écran, agrandissement 1,4 : `Super+I` met la
    fenêtre de devant et la suivante côte à côte dans la place de devant (840 + 840 × 895) ;
    `Super+L` fait passer la suivante devant, les jumeaux sont une miniature des deux en
    voisine de gauche ; `Super+O` les ramène devant ; cinq `Super+Maj+M` portent le
    séparateur à 0,55 (924 | 756) ; `Super+J` les met côte à côte sur toute
    la zone de travail (960 + 960 × 1080, sans aperçu), où deux `Super+Maj+M` portent le
    séparateur à 0,52 (998 | 922), puis les rend à la place de devant avec ce séparateur
    (874 | 806) ; `Super+Maj+I` les sépare (depuis le 2027-01-01, `Super+U` et `Super+I` y
    coupent : critère 29). Journal sans erreur. Géométrie et regroupement testés par `gjs -m tests/carousel-geometry.js`.
22. Fenêtre en plein écran (un compteur qui change chaque seconde) dans le cercle de 5
    fenêtres : devant, `Super+L` la fait passer en voisine, où elle est une image fixe (le
    compteur ne bouge plus, les autres restent des clones vivants) ; un clic sur l'image la
    ramène devant, en plein écran ; `Super+O` aussi ; `Super+J` la sort du plein écran à la
    place de devant (1680 × 895), `Super+J` l'y remet. Journal sans erreur.
23. ~~Sur l'écran du carrousel, `Super+K`~~ (remplacé le 2027-01-01 : `Super+K` = gauche,
    critère 32) `Super+↑` fait comme `Super+O` (la précédente
    devant), `Super+↓` comme `Super+L` (la suivante). Hors du cercle, `Super+K` n'est pas
    détourné (seulement si la fenêtre active est dans le cercle). (`Super+←` n'a pas pu être essayé dans le Shell sans
    écran, où GNOME garde ce raccourci ; appelé directement, il sort la fenêtre vers l'écran
    voisin.)
24. `carousel-pointer-follows` vrai, pointeur en haut à gauche de l'écran du carrousel :
    `Super+L` le porte au centre de la nouvelle fenêtre de devant (2160, 633) ; `Super+I`
    au centre du jumeau actif ; faux, il ne bouge pas.
25. Cinq fenêtres, `Super+J` sur F1 : F1 sur toute la zone de travail. `Super+L` : la
    suivante devant, à sa taille de devant, cercle visible. `Super+O` : F1 de nouveau sur toute
    la zone. Des jumeaux mis en plein écran par `Super+J`, quittés par `Super+L`, reprennent
    toute la zone au retour (`Super+O`) ; la fenêtre seule entre les deux reste au cercle.
26. `focus-ratio` à 0,7, deux fenêtres en haut et en bas de l'écran portrait, focus en bas ;
    un clic sur celle du haut, qui commence un déplacement dès la pression, la porte à
    1322 px de haut et ramène celle du bas à 566 px (avant : elle restait à 566 px, les deux
    à 566 px). Un vrai glisser la libère toujours.
27. Trois fenêtres dans le cercle, agrandies par l'application (`gtk_window_maximize`, comme
    le bouton) ou par mutter : la fenêtre de devant passe sur toute la zone de travail
    (1920 × 1080) ; `Super+L` puis `Super+O` la retrouvent en plein écran ; restaurée, elle
    revient à la place de devant (1470 × 874). Après `Super+J`, restaurer la rend au cercle
    (avant : remaximisée). Agrandir l'un des jumeaux les met côte à côte sur toute la zone
    (960 + 960), une seconde fois les rend. Une fenêtre derrière qui se maximise reste au
    cercle. Sur un écran à zones, le bouton agrandit et restaure comme avant.

### Zones dans la place de devant et échange de places (ajout du 2027-01-01)

**Demandes** (mot pour mot) : « je voudrais que l on puisse faire des zones verticale ou
horizontale dans la fenetre porincipale, pour linstant on peut faire uniquement une verticale
a gauche (avec super+i) a droite il y a encore les vieux truc de tillingz, je voudrais que la
fenetre principale puisse se faire decouper comme avant, pas limité à des jumeaux » ; puis
« super+maj+i eneleve une sepoaration verticale, super+maj+u eneleve une horizontale » ; puis
« pour les carrousel, il faut un raccourci clavier pour faire remonter une fenetre dans la
chaine (echanger avec celle de gauche) », et le raccourci : « super+p me parait bien pour le
switch ».

**Lecture retenue**

- La place de devant des deux carrousels se découpe comme un écran à zones : **le même arbre**
  (`{split: 'v' | 'h', ratio, a, b}`), les mêmes fonctions, rangées dans `zone-tree.js`, sans
  GNOME (`gjs -m tests/zone-tree.js`), et appelées par `extension.js` pour les écrans comme
  par `carousel.js` pour la place de devant. Un **groupe** est un membre du cercle : ses
  fenêtres, une par zone (jamais de zone vide : une coupure prend toujours une fenêtre), son
  arbre et sa dernière fenêtre active. Les jumeaux en sont le cas à deux fenêtres, coupure
  verticale. Un groupe vit le temps de la session, comme les jumeaux avant lui.
- **Couper** : `Super+I` (gauche / droite) et `Super+U` (haut / bas) coupent la zone de la
  fenêtre active ; elle garde la première moitié, et la suivante du cercle qui est seule y
  entre (jamais une fenêtre en plein écran). Sur une fenêtre seule, `Super+I` fait donc les
  jumeaux, comme avant. Refusé si les fenêtres du groupe n'y tiendraient plus à leur taille
  minimale (comme `_splitZone`, 100 px au moins par zone).
- **Retirer** : `Super+Maj+I` retire la séparation verticale la plus proche de la zone active,
  `Super+Maj+U` l'horizontale (`Super+Maj+P`, qui la retire sur un écran à zones, fait ici
  l'échange avec la suivante) ; le côté de la zone active s'étend sur toute
  la place, et les fenêtres de l'autre côté reviennent au cercle, juste après le groupe (sur un
  écran à zones, elles vont dans la zone qui recouvre leur ancienne place : `collapseSplit`
  sert aux deux).
- **Déplacer un séparateur** : `Super+Maj+K` / `Super+Maj+M` (vertical), `Super+Maj+O` /
  `Super+Maj+L` (horizontal) d'un pas (`step`), le plus proche de la zone active ; à la souris,
  en redimensionnant une fenêtre du groupe par un bord (`dragSeparators`, comme sur un écran).
  Les séparateurs cèdent aux tailles minimales (`fitTree`).
- **Tourner** : un groupe tourne d'un bloc. Derrière, il est **une miniature de tout le
  groupe** (un clone vivant par fenêtre, à sa place dans le cadre de la place de devant, réduit
  comme les autres aperçus), et un clic sur elle le ramène devant, sur sa dernière fenêtre
  active. `Super+J` le met entier sur toute la zone de travail, avec ses séparateurs.
- **Remonter ou descendre dans le cercle** : `Super+P` échange la fenêtre de devant (ou son
  groupe, d'un bloc) avec la précédente : à gauche dans le carrousel paysage, au-dessus dans le
  vertical ; `Super+Maj+P` avec la suivante (choix de nzmonzmp, 2027-01-01, ci-dessous). Elle
  reste devant ; c'est l'ordre du cercle qui change (`moveUnit`), pas une rotation.
  `carousel-swap-previous` et `carousel-swap-next` (vides par défaut) permettent d'ajouter
  d'autres touches à `Super+P` et `Super+Maj+P`.
- **Échanger deux fenêtres du groupe** : `Super+Ctrl+O/K/L/M` (`zone-swap-*`) échange la
  fenêtre active avec celle de la zone voisine dans cette direction (la plus proche, comme
  `nearestInDirection` entre les zones d'écrans, partagée dans `zone-tree.js` avec
  `neighborIndex`). L'arbre ne change pas, le cercle ne tourne pas, la fenêtre reste active.
  Sans voisine, ou hors d'un groupe, rien ; refusé si l'une des deux fenêtres ne tiendrait
  pas dans sa nouvelle zone à sa taille minimale (comme une coupure).
- **Ce qui change pour les touches, et seulement sur l'écran d'un carrousel** : `Super+U`
  (uniformiser ailleurs) y coupe en haut / bas, `Super+P` (couper en haut / bas ailleurs) y
  fait l'échange, `Super+I` sur des jumeaux recoupe au lieu de séparer (`Super+Maj+I` les
  sépare). Les écrans à zones gardent leurs touches ; `Super+Maj+U`, libre (vérifié le
  2027-01-01 : ni GNOME, ni paintz, ni Solaar), y retire aussi une séparation horizontale, pour
  que la paire U / Maj+U ait le même sens partout où elle agit. **`Super+Maj+P` garde son
  ancien usage sur les écrans à zones** (retirer l'horizontale, pendant de `Super+P` qui y
  coupe en haut / bas) : les deux gestes sont portés par le même raccourci,
  `unsplit-horizontal` (`['<Super><Shift>p', '<Super><Shift>u']`), et dans un carrousel la
  touche P de l'événement fait l'échange, U le retrait (lue dans l'événement en cours, `_eventKeyIs`).
  Ainsi la paire P / Maj+P a partout des sens opposés (couper / retirer sur un écran,
  remonter / descendre dans un carrousel), sans raccourci en double. `Super+Ctrl+O/K/L/M`
  sur un écran à zones font comme `Super+O/K/L/M` (la fenêtre va dans la zone voisine) :
  un même geste, « vers la zone voisine », partout où il y a des zones ; ces quatre
  touches étaient libres (lu le 2027-01-01 : ni GNOME, ni le dock, ni paintz, qui prend
  `Super+Alt`, ni Solaar). `Super+P` de GNOME
  (`switch-monitor`) est déjà retiré par `install.sh` ; sur la machine de l'utilisateur, la
  clé vaut `['XF86Display']` (lu le 2027-01-01, `gsettings get org.gnome.mutter.keybindings
  switch-monitor`) : rien d'autre à libérer.
- **Envoyer un groupe sur un autre écran** (demande du 2027-01-01, mot pour mot : « quand on
  deplace une fenetre super+m ... qui a des separateurs on depace tout, les sepparateur
  verticaux deviennet horizintaux et vice versa », puis « super+m deplace une fenetre vers la
  droite ») : `Super+M` / `Super+→` et `Super+←`, qui font quitter le carrousel, emmènent
  **tout le groupe** de la fenêtre active (avant : elle partait seule, et sa zone disparaissait
  du groupe). Si l'un des deux écrans est paysage et l'autre portrait (zone de travail plus
  haute que large), l'arbre **pivote** (`rotateTree`) : chaque séparation verticale devient
  horizontale et l'inverse, avec la même part ; gauche devient haut, droite devient bas, et
  l'aller-retour rend l'arbre de départ. Dans un carrousel, le groupe entre devant, entier ;
  ses fenêtres ont deux secondes pour changer d'écran (sous Wayland, le changement attend
  l'application) avant que le groupe ne perde celles qui ne sont pas arrivées. Sur un écran à
  zones, l'arbre du groupe **remplace la zone visée**, qui se découpe comme le groupe, chaque
  fenêtre dans sa zone ; les fenêtres déjà dans cette zone vont dans sa première sous-zone, et
  les séparateurs cèdent aux tailles minimales comme après une coupure. Dans un même
  carrousel, il n'y a pas de déplacement vers la gauche ou la droite : `Super+O/L` y font
  tourner le cercle, et le groupe tourne déjà d'un bloc. Une fenêtre d'un
  écran à zones part seule, comme avant (ses zones ne sont pas un groupe).
- **Le plein écran suit la fenêtre d'un écran à l'autre** (demande du 2027-01-01, mot pour
  mot : « quand une fenetre plein ecran change decran je veux conserver le plein ecran »). Ce
  n'était pas mutter : c'était tillingz. Le plein écran de `Super+J` d'un carrousel partait
  vers une zone (`_placeZone`) ou devant l'autre carrousel sans son état, et une fenêtre
  maximisée d'un écran coupé en haut / bas allait dans une zone de l'écran voisin. Désormais,
  par `Super+K / ←` et `Super+M / →`, elle arrive en plein écran : celui de `Super+J` dans un
  carrousel (`adopt(win, full)`, et `_expand` vers un carrousel), maximisée sur un écran à
  zones, avec pour zone d'avant celle par où elle est arrivée. Un groupe en plein écran le
  reste dans l'autre carrousel. Le plein écran applicatif (`F11`) était déjà gardé par
  `move_to_monitor` (mutter). Corrigé au passage : une fenêtre maximisée qui sortait vers
  une zone pendant que la disposition changeait restait maximisée (`_reapplyAll` laisse les
  fenêtres maximisées) ; `_placeZone` la place alors lui-même.
- **Parts égales à chaque coupure** (demande du 2027-01-01, mot pour mot : « que je rajoute
  un split on met les proportions egales ») : une coupure (`Super+I` / `Super+U` dans la place
  de devant, `Super+I` / `Super+P` sur un écran à zones) ajoutée à côté d'autres coupures de
  même sens égalise toute la suite (`equalizeRun`) : trois colonnes font un tiers chacune,
  quatre un quart, que la nouvelle soit imbriquée à gauche ou à droite. Un sous-arbre coupé
  dans l'autre sens compte pour une part et garde ses coupures ; les autres suites ne
  bougent pas (ce n'est pas `Super+U` des écrans à zones, qui égalise tout l'écran). Une
  première coupure, sans voisine de même sens, garde sa part (`carousel-split-ratio` pour
  des jumeaux, 0,5 ailleurs). Sur un écran à zones, c'est la disposition enregistrée qui est
  égalisée : avec `focus-width` / `focus-height`, la zone active reste agrandie par-dessus.
- **Directions O / K / L / M** (demande du 2027-01-01, mot pour mot : « super + oklm doit
  correspondre a haut gauche bas droite. super+k depuis l'ecran de droite deplace sur
  gauche ») : partout, `O` = haut, `K` = gauche, `L` = bas, `M` = droite, avec `Super`,
  `Super+Maj` (séparateurs), `Super+Ctrl` (échange de zones) et `Super+Alt` (focus).
  `Super+K` ne fait donc plus comme `Super+↑` dans un carrousel : comme `Super+←`, il envoie
  la fenêtre de devant, ou son groupe entier (pivoté si besoin), sur l'écran de gauche. Dans
  les deux carrousels, `Super+O` / `Super+L` font tourner le cercle, et non `Super+K` /
  `Super+M` dans le carrousel paysage : ceux-ci y gardent la sortie vers l'écran voisin,
  que nzmonzmp a demandée pour `Super+M` le même jour (« super+m deplace une fenetre vers la
  droite »), et il n'y a ni écran ni zone au-dessus ou au-dessous d'un carrousel.
- **Choix de nzmonzmp** (2027-01-01, « je suis tes reco ») : déplacer une fenêtre d'une zone à
  l'autre par `Super+Ctrl+O/K/L/M`, et non par `Super+O/K/L/M`, qui gardent la rotation ;
  l'échange avec la suivante sur `Super+Maj+P` ; **pas de raccourci pour uniformiser** les zones
  du groupe (`Super+U` y coupe ; les séparateurs se règlent au clavier et à la souris) ; les
  règles de placement de l'écran de droite inchangées (Firefox et Signal entrent devant dans
  le carrousel vertical). Le focus directionnel (`Super+Alt+O/K/L/M`) passe d'une
  fenêtre du groupe à l'autre, comme entre des zones.

**Critère d'acceptation** (vérifié le 2027-01-01 dans le Shell 46 sans écran, écrans virtuels
1200 × 1920 et 1920 × 1080, carrousel vertical sur l'écran portrait, cinq fenêtres GTK)

29. Carrousel vertical, devant 1134 × 944 : `Super+I` met F1 | F2 (567 + 567) ; `Super+U` sur
    F1 la coupe en haut / bas (F1 et F3, 472 px chacune) ; `Super+I` sur F2 donne F2 | F4
    (284 + 283) : quatre fenêtres dans la place. `Super+Maj+L` sur F2 ne fait rien (pas de
    séparation horizontale au-dessus d'elle), sur F1 descend la séparation (481 | 463).
    `Super+Maj+U` sur F1 la retire : F3 revient au cercle. `Super+L` : la suivante (F3) passe
    devant, le groupe est une miniature de ses trois fenêtres au-dessus ; `Super+O` le ramène.
    `Super+J` : le groupe sur toute la hauteur (1888 px), `Super+J` le rend. `Super+P` : le
    groupe passe avant F5 dans l'ordre (la précédente au-dessus devient F3, la suivante F5), le
    groupe reste devant. F1 élargie à la souris à 700 px : séparateur à 0,617, F2 suit (434 px),
    `carousel-split-ratio` retenu ; `Super+Maj+I` défait le groupe. Dans le carrousel paysage,
    `Super+I` puis `Super+U` : trois fenêtres dans la place de devant (1680 × 895). Sur l'écran
    portrait rendu aux zones, `Super+P` coupe, `Super+Maj+U` retire l'horizontale, `Super+U`
    uniformise, comme avant. Désactiver puis réactiver l'extension : aucune fenêtre cachée,
    journal sans erreur. `gjs -m tests/zone-tree.js` et `gjs -m tests/carousel-geometry.js`
    passent. Dans ce Shell, `Super+P` était pris par GNOME (réglages par défaut) : libéré dans
    ses réglages isolés, comme le fait `install.sh`. Non vérifiés : un vrai glisser à la souris
    (le redimensionnement y est simulé), un vrai écran, de vraies applications.

30. Même Shell, cinq fenêtres GTK. Carrousel vertical : `Super+I` puis `Super+U` sur F5 donnent
    F5 (haut gauche), F2 (bas gauche), F4 (droite). `Super+Ctrl+M` : F5 passe à droite, F4 en
    haut à gauche ; `Super+Ctrl+K` les rend ; `Super+Ctrl+L` : F5 et F2 échangent ;
    `Super+Ctrl+L` de nouveau ne fait rien (pas de voisine en bas) ; `Super+Ctrl+O` les rend.
    F5 reste active, le cercle ne tourne pas. `Super+Maj+P` : le groupe descend d'une place
    (ordre F1, F3, groupe → F1, groupe, F3 : en cercle, il passe après F1), une seconde fois il
    revient ; `Super+P` le fait remonter ; `Super+Maj+U` retire l'horizontale (F2 revient au
    cercle). Carrousel paysage : jumeaux F3 | F1, `Super+Ctrl+M` les inverse, `Super+Ctrl+K`
    les rend, `Super+Maj+P` descend la paire. Écran portrait rendu aux zones
    (`carousel-vertical-monitor` vide) : `Super+P` coupe en haut / bas, `Super+Maj+P` retire la
    coupure, `Super+Maj+U` la dernière ; `Super+Ctrl+L` / `Super+Ctrl+O` envoient la fenêtre
    dans la zone du bas / du haut, comme `Super+L` / `Super+O`. Désactiver puis réactiver :
    aucune fenêtre cachée, journal sans erreur. `gjs -m tests/zone-tree.js` (zone voisine,
    échange) et `gjs -m tests/carousel-geometry.js` passent. Non vérifiés : un vrai clavier
    (touches envoyées par un clavier virtuel), un vrai écran, de vraies applications.

31. Même Shell. Dans le carrousel paysage, groupe F3 (haut gauche), F2 (bas gauche), F1
    (droite), séparation verticale à 0,55. `Super+←` (appelé directement : dans ce Shell, la
    touche fléchée du clavier virtuel n'arrive pas) : les trois fenêtres passent ensemble dans
    le carrousel vertical, devant, arbre pivoté (horizontale à 0,55 : F3 | F2 en haut, 519 px
    sur 944, F1 en bas). `Super+M` (tapé) : le groupe revient, arbre identique au départ.
    Écran portrait rendu aux zones : `Super+←` depuis le carrousel paysage remplace sa zone du
    haut par l'arbre pivoté (F3 `aaa`, F2 `aab`, F1 `ab`). Désactiver puis réactiver : aucune
    fenêtre cachée, journal sans erreur. `gjs -m tests/zone-tree.js` (rotation de l'arbre)
    passe. Non vérifiés : un vrai écran, de vraies applications (Firefox peut tarder plus de
    deux secondes à changer d'écran).

32. Même Shell, carrousel vertical à son défaut (0,7) : devant 1200 × 1322 à y = 315.
    Carrousel vertical : `Super+L` / `Super+O` font tourner le cercle, `Super+K` ne fait
    rien (pas d'écran à gauche dans ce Shell), `Super+M` envoie la fenêtre dans le carrousel
    paysage. Carrousel paysage : `Super+L` / `Super+O` tournent, `Super+M` ne fait rien (pas
    d'écran à droite), `Super+I` puis `Super+K` envoient les jumeaux dans le carrousel
    vertical, pivotés (F4 en haut, F3 en bas, 661 px chacune) ; `Super+M` les ramène côte à
    côte. Dans ce Shell, l'écran portrait est à gauche (l'inverse de poseidon) : c'est donc
    `Super+K` qui y mène. Journal sans erreur ; `gjs -m tests/carousel-geometry.js`
    (défaut 0,7) passe.

33. Même Shell. Carrousel paysage : `Super+I` sur F3 donne F3 | F2 (840 + 840) ; `Super+I`
    sur F2 donne trois colonnes de 559, 561 et 560 px (avant : 840, 420, 420). Écran portrait
    rendu aux zones (`focus-ratio` à 0) : `Super+P` donne trois rangées égales (630, 630,
    629 px) ; `Super+I` deux fois dans la rangée du haut, trois colonnes de 400 px.
    Désactiver puis réactiver : journal sans erreur. `gjs -m tests/zone-tree.js` (suites
    égalisées, imbriquées à gauche ou à droite, sous-arbres de l'autre sens) passe.

34. Même Shell, six fenêtres, carrousel vertical au défaut 0,8 : devant 1200 × 1510 à
    y = 221 ; une voisine au-dessus et une au-dessous (≈ 165 × 206 px), le fond du haut
    (≈ 100 × 125 px) contre la barre, et la fenêtre générique au fond du bas (100 × 125 px).
    Journal sans erreur ; `gjs -m tests/carousel-geometry.js` (0,7 : trois étages ; 0,8 : deux)
    passe. Okular 23.08, même Shell, A4 de test à 100 % (100 ppp ici) : 92 px de barres
    au-dessus de la page, 4 au-dessous.

35. Même Shell. Carrousel paysage, `Super+J` sur F3 puis `Super+K` : F3 en plein écran
    dans le carrousel vertical (0, 32, 1200 × 1888) ; `Super+M` : plein écran du carrousel
    paysage (1920 × 1080). Jumeaux F3 | F1 en plein écran, `Super+K` : le groupe pivoté
    occupe tout l'écran portrait ; `Super+J` le rend à la place de devant. Écran portrait
    rendu aux zones : F2 en plein écran de `Super+J`, `Super+K` : maximisée sur l'écran à zones
    (zone `full`, zone d'avant `a`) ; `Super+L` : zone `b`, démaximisée (avant : zone `b` mais
    restée maximisée) ; `Super+O` deux fois puis `Super+M` : plein écran du carrousel. F3 en
    plein écran applicatif (`make_fullscreen`), `Super+K` puis `Super+M` : plein écran sur
    chaque écran (1200 × 1920, puis 1920 × 1080). Désactiver puis réactiver : journal sans
    erreur. Les deux tests gjs passent (rien de nouveau à y tester : tout est dans GNOME).

36. Même Shell, `switch-applications(-backward)` vidés comme par `install.sh`, cinq fenêtres
    dans le carrousel vertical, deux dans le paysage. `Super+Tab` : la suivante passe devant,
    `Super+Maj+Tab` : la précédente ; le focus reste sur l'écran. Focus dans le paysage,
    pointeur sur l'écran portrait : c'est le paysage qui tourne (et l'inverse). Carrousel
    vertical coupé, focus sur l'écran portrait rendu aux zones, pointeur sur le paysage :
    `Super+Tab` et `Super+Maj+Tab` ne font rien, le focus ne bouge pas (avant : le carrousel
    du pointeur tournait, et le focus sautait sur l'autre écran). Journal sans erreur ; les
    deux tests gjs passent (rien de nouveau à y tester : le choix de l'écran est dans GNOME).
    Depuis le 2027-01-02 (critère 43), `Super+Tab` y parcourt les fenêtres des zones de cet
    écran ; le focus ne quitte toujours pas l'écran.

37. (Vérifié le 2027-01-01 dans le Shell 46 sans écran, écran portrait à gauche, paysage à
    droite, touches tapées par un clavier virtuel.) Deux fenêtres dans le carrousel paysage,
    une dans une zone de l'autre écran.
    `Super+Ctrl+Tab` depuis le carrousel : le focus va à la fenêtre de l'autre écran ;
    encore : il revient à la fenêtre de devant du carrousel (pas à l'autre fenêtre du
    cercle). `Super+Ctrl+Maj+Tab` : même aller-retour. Aucune fenêtre ne change de place ni
    de taille. Fenêtre de l'autre écran réduite : `Super+Ctrl+Tab` ne fait rien. `Super+Tab`
    fait toujours tourner le carrousel. Journal sans erreur ; `gjs -m tests/zone-tree.js`
    passe (ordre de gauche à droite quel que soit le numéro des écrans, boucle, sans écran
    courant).

### Restauration des carrousels (ajout du 2027-01-01)

**Demande** (mot pour mot) : « quand je me relog, jaimerai que les carrousels relance les
fenetres ouvertes dans le dernier etat recuperable connu ».

**Ce qui est possible sous Wayland** : un compositeur ne peut pas recréer la fenêtre d'un
client, ni lui demander son contenu. tillingz relance donc **l'application**, et range les
fenêtres qu'elle ouvre. Ce qu'elles montrent (onglets, document, dossier et commande d'un
terminal) dépend de l'application seule. C'est dit dans le README et dans les préférences.

- **L'état** (`restore.js`, `_snapshot`) : pour chaque carrousel (`main`, `vertical`), son
  connecteur, ses fenêtres dans l'ordre du cercle (`_order`) avec l'id de l'application
  (`Shell.WindowTracker`, sinon `wm_class:…`), une empreinte du titre (SHA-256, 16 caractères :
  reconnaître une fenêtre sans garder ce qu'elle montre), le plein écran de `Super+J` et le
  plein écran applicatif ; la fenêtre de devant ; les groupes (fenêtres, zones, arbre, fenêtre
  active, plein écran) ; le carrousel qui avait le focus. Écrit 2 s après chaque `_sync` qui le
  change (écriture atomique, `GLib.file_set_contents`), et tout de suite quand l'extension
  s'arrête (verrouillage) : une déconnexion ou un plantage perd au plus 2 s.
- **Fin de session** : les fenêtres se ferment une à une avant que le Shell ne s'arrête ; écrire
  ce que l'on voit alors viderait l'état. Une fenêtre fermée reste donc 30 s dans l'état, à sa
  place, avec ses groupes et la fenêtre de devant (`mergeList`, `mergeGroups` de
  `restore-state.js`, testés sans GNOME). Aucun signal sûr de fin de session n'existe pour une
  extension (`gnome-session-quit --no-prompt` n'ouvre pas le dialogue du Shell) : ce délai est la
  garde, et non une écoute de la fin de session. Une fenêtre qui change d'écran ou de carrousel
  n'est pas retenue ; un carrousel sans écran garde son état d'avant.
- **Où** : `TILLINGZ_ETAT`, sinon `$XDG_STATE_HOME/tillingz/etat.json`
  (`~/.local/state/tillingz/etat.json`), hors de tout dépôt et hors de dconf (il change toutes
  les quelques secondes). Aucun secret, pas de titre.
- **Relance** (seulement à la première activation pendant le démarrage du Shell,
  `Main.layoutManager._startingUp`, 1,5 s après) : une fois par application attendue, par
  `Shell.App.launch`. Pas relancées : les applications de l'autostart (id du fichier, ou
  programme de la commande `Exec`, après `env VAR=…` et le dossier : `terminator`, `firefox`
  d'un snap, `signal-desktop`), celles qui tournent déjà, celles de `carousel-restore-exclude`
  (id ou programme ; défaut `steam`), celles dont une fenêtre était en plein écran applicatif
  (un jeu), celles sans `.desktop`. Le journal dit chaque choix.
- **Retour des fenêtres** : une fenêtre qui s'ouvre (`_restore`) prend, avant les règles de
  placement et la mémoire des fenêtres, la première place attendue de son application au même
  titre, sinon la première dans l'ordre (carrousel de son écran d'abord) ; elle est envoyée sur
  l'écran de son carrousel (`_bring`), que l'autre carrousel lui laisse 3 s (`elsewhere`). Elle
  entre dans le cercle à son rang (`rankInsert`). Une fenêtre revenue sous un titre générique
  est suivie 20 s : son vrai titre lui donne la place attendue à ce titre, libre ou tenue par
  une autre fenêtre revenue sans son titre (elles échangent ; Firefox : Gmail et l'Agenda). Un
  groupe se refait (`restoreGroup`) quand toutes ses fenêtres sont dans le cercle.
- **Fenêtre de devant** : les fenêtres qui reviennent prennent le focus d'elles-mêmes en
  s'ouvrant ; la fenêtre de devant enregistrée reste devant (`pinned`) jusqu'à un geste de
  l'utilisateur dans ce carrousel (rotation, clic, raccourci, focus donné à une fenêtre ouverte
  depuis plus de 5 s). Un focus pris d'elle-même par une fenêtre cachée lui est rendu. À la fin,
  la fenêtre de devant du carrousel qui avait le focus le reprend, si l'utilisateur ne l'a pas
  donné ailleurs.
- **Attente bornée** : 60 s à l'ouverture de la session, 5 s après un verrouillage ; fin plus
  tôt quand tout est revenu. Une fenêtre qui ne revient pas est abandonnée ; un groupe se refait
  avec celles qui sont là (deux au moins, `pruneGroup`).
- **Verrouillage** : l'extension est désactivée puis réactivée ; l'ordre des cercles et les
  groupes, perdus jusqu'ici, sont repris par le même chemin, sans rien relancer.
- **Réglages** : `carousel-restore` (vrai par défaut : sans effet tant que `carousel-enabled`
  est faux, qui l'est par défaut ; faux : rien n'est écrit ni relancé) et
  `carousel-restore-exclude`.

**Choix faits seul** (à confirmer par nzmonzmp, voir `.etat-agent.md`) : rien d'autre exclu que
Steam ; un terminal ouvert à la main ne revient pas (pas de relance de terminator, lancé par
l'autostart) ; les fenêtres des écrans à zones ne sont pas relancées (la demande parle des
carrousels).

**Critère d'acceptation** (vérifié le 2027-01-01 dans le Shell 46 sans écran, écrans virtuels
1200 × 1920 à gauche et 1920 × 1080, carrousel vertical sur l'écran portrait, deux sessions
de suite avec le même dossier d'état)

38. Session 1 : dans le carrousel paysage, P3, P2, P1 | Calculatrice (un groupe), P3 devant ;
    dans le vertical, P4 et l'Éditeur de texte, devant, en plein écran de `Super+J`, focus
    dessus. Le fichier d'état le dit en 2 s. Les quatre fenêtres P fermées : 4 s plus tard,
    l'état a toujours ses 6 fenêtres, son groupe et P3 devant. Shell arrêté d'un coup. Session 2,
    un fichier autostart pour la Calculatrice : le journal dit « Calculator non relancée (lancée
    par l'ouverture de session) », « TextEditor relancée », « win.py non relancée (sans fichier
    .desktop) ». P4, P2, la Calculatrice puis P3, P1 ouverts à la main (ouverts sur l'écran
    portrait) : au bout de 8 s, le paysage a P3, P2, P1 | Calculatrice (cadres 600 + 600), P3
    devant, le vertical P4 et l'Éditeur en plein écran, focus sur l'Éditeur ; « restauration
    finie (0 fenêtre(s) non revenue(s)) ». P2 et P4 ouverts sous le titre « Gen » puis
    renommés 2,5 s après : chacune reprend sa place. P3 et P1 jamais rouverts : restauration
    finie au bout de 60 s, « 2 fenêtre(s) non revenue(s) », pas de groupe, état réduit à ce
    qui est là. Extension désactivée puis réactivée : ordre, groupe et devant inchangés, rien
    relancé. `carousel-restore` faux : le fichier n'est plus écrit. Journal sans erreur ;
    `gjs -m tests/restore-state.js` passe. Non vérifiés : une vraie reconnexion sur poseidon
    (Firefox, Terminator, Signal, Nautilus lancés par gnome-session), la fenêtre des
    préférences.

### Focus d'une fenêtre lancée par un raccourci de GNOME (ajout du 2027-01-01)

**Demande** (mot pour mot, à propos de Nav + @, qui envoie `Super+E`, lié par nzmonzmp à
`media-keys home`) : « çafonctionne mais ca ne le met pas en focus ».

- **Cause** (relevée le 2027-01-01) : les raccourcis de `org.gnome.settings-daemon.plugins.media-keys`
  (dossier personnel, terminal, calculatrice, raccourcis personnels) sont saisis par le Shell
  puis exécutés par `gsd-media-keys`, qui tourne avec `DISPLAY=:0` et lance l'application sans
  jeton d'activation Wayland valable. Nautilus tourne déjà (service D-Bus ouvert par DING, les
  icônes du bureau) : la nouvelle fenêtre vient d'un processus qui n'a reçu aucun jeton, et la
  prévention du vol de focus de mutter peut la laisser sans focus. tillingz n'en est pas la
  cause (la mémoire des fenêtres, qui envoie Nautilus dans le carrousel, l'y active), mais il
  l'aggravait : dans un carrousel, une fenêtre sans focus entre dans le cercle derrière la
  fenêtre de devant, cachée. Non reproduit tel quel dans le Shell sans écran, où mutter donne
  le focus à ces fenêtres (ni gsd ni Xwayland) : le refus y est imité.
- **Correction** : le Shell émet `accelerator-activated` pour chacun de ces raccourcis.
  tillingz note l'instant ; la première fenêtre normale qui s'ouvre dans les 10 s
  (`LAUNCH_FOCUS_US`) est, une fois rangée (`_restore`), activée si elle n'a pas le focus, à
  150 et 600 ms (mutter décide du focus en montrant la fenêtre, parfois après sa mise en
  place), tant que l'utilisateur n'a pas donné le focus ailleurs. Dans un carrousel, elle
  passe donc devant. Une fenêtre qui s'ouvre sans raccourci n'est jamais activée par là. Un
  raccourci qui ne lance rien (volume, ou application déjà ouverte qui montre sa fenêtre)
  laisse la première fenêtre ouverte dans les 10 s prendre le focus : risque accepté, la
  fenêtre d'après le raccourci étant presque toujours celle qu'on attend.
- **Autre voie, non retenue** : un raccourci de tillingz qui lancerait Nautilus par
  `Shell.AppSystem` (`app.launch`, avec un vrai jeton) donnerait le focus sans deviner. Mais il
  faudrait un raccourci par application, en double de ceux de GNOME ; la correction ci-dessus
  vaut pour tous, raccourcis personnels compris.

**Critère d'acceptation** (vérifié le 2027-01-01 dans le Shell 46 sans écran, carrousel vertical
sur l'écran portrait, raccourcis saisis par `grab_accelerator` comme le fait gsd-media-keys, qui
lancent `nautilus --new-window`, un terminal et `gnome-calculator`)

39. Le refus de focus de mutter imité (le focus rendu à F2 dès que la nouvelle fenêtre le
    reçoit) : la Calculatrice lancée sans raccourci reste sans focus, cachée derrière F2 dans le
    cercle ; lancées par `Super+E`, `Ctrl+Alt+T` et un raccourci de la calculatrice, la fenêtre
    de Nautilus, le terminal et la Calculatrice passent devant, avec le focus. Sans refus
    imité, rien ne change (elles avaient déjà le focus). Journal sans erreur ; les trois tests
    gjs passent (rien de nouveau à y tester : tout est dans GNOME). Non vérifié : le vrai
    `Super+E` de poseidon par gsd-media-keys.
40. `focus-width` 0,6 et `focus-height` 0,7 (défauts, vérifié le 2027-01-02 par
    `gjs -m tests/zone-tree.js` seul, sans Shell, à la demande de meta-agents) : deux colonnes
    d'un écran 1920 × 1080, la fenêtre active a 1152 px ; deux rangées d'un écran portrait
    1200 × 1920, 1344 px ; trois colonnes, 60 % de la largeur pour chacune, les deux autres se
    partagent 40 % ; grille 2 × 2, 60 % de la largeur et 70 % de la hauteur ; un sens à 0 garde
    ses coupures ; une taille minimale de voisine passe avant. Non vérifié : le Shell, les
    groupes des carrousels, les gestes de séparateur qui règlent les parts.
41. Bandeaux du carrousel vertical (vérifié le 2027-01-02 par `gjs -m tests/zone-tree.js`
    seul, sans Shell) : des rangées restent telles quelles ; des jumeaux deviennent deux
    rangées, la gauche en haut ; une grille 2 × 2 devient quatre bandeaux égaux de toute la
    largeur, dans l'ordre de lecture ; la fenêtre active de quatre bandeaux a 70 % de la
    hauteur. Non vérifié : `Super+I` dans le Shell, un groupe envoyé depuis l'écran de gauche.
42. Espace partagé (`prefer-rows`, 300 px ; vérifié le 2027-01-02 par
    `gjs -m tests/zone-tree.js` seul, sans Shell), écran 1920 × 1080 (1050 px) : deux colonnes
    deviennent deux bandeaux ; les trois colonnes du groupe de terminaux (`v` 0,747 / `v`
    0,546) deviennent principale (960 × 1050, à gauche) + deux bandeaux de 525 px à droite ;
    principale active, 1152 px de large ; bandeau actif, 1152 × 735 ; une forme déjà en place
    garde ses séparateurs ; quatre fenêtres, principale + trois bandeaux en plein écran, colonnes
    gardées devant (282 px). Non vérifié : le Shell, les tailles minimales réelles, `Super+I`,
    `Super+Ctrl+K/M` et la restauration du groupe de poseidon.
43. Parcourir l'espace (vérifié le 2027-01-02 par `gjs -m tests/carousel-geometry.js` seul,
    sans Shell) : cercle a, groupe p | q / r (principale + pile), d. `Super+Tab` depuis a :
    p passe devant (rotation) ; depuis p : q, puis r, sans rotation ; depuis r : d (rotation) ;
    depuis d : a. `Super+Maj+Tab` depuis r : q, puis p ; depuis p : a (rotation inverse) ;
    depuis d : r, la dernière du groupe. Une fenêtre seule dans le cercle : rien ; un seul
    groupe : boucle sans rotation. Non vérifié : le Shell, le vrai clavier (Sym+Tab, Super
    tenu entre deux Tab), `_cycleZones` sur un écran à zones.
44. Découpages (`shared-layouts`, défauts lus dans le schéma ; vérifié le 2027-01-02 par
    `gjs -m tests/zone-tree.js` seul, sans Shell) : écran 1920 × 1080 (1050 px), deux
    fenêtres 1344 / 576 px ; trois, principale 1152 px de toute la hauteur, pile de deux
    bandeaux de 525 px ; quatre, à gauche 1344 × 735 et 1344 × 315, à droite deux de
    576 × 525, la principale en haut à gauche. Écran 1200 × 1920 : bandeaux seulement, 960 /
    960 ; 960 / 480 / 480 de haut en bas ; quatre de 480. Une ou cinq fenêtres, JSON illisible
    ou vide, arbre au mauvais nombre de zones : pas de découpage. Trois colonnes (`v` 0,747 /
    `v` 0,546) : la première devient la principale, les deux autres la pile, dans l'ordre. Un
    séparateur déplacé est retenu au millième pour ce nombre et cette orientation seulement.
    Non vérifié : le Shell (`_setGroup`, `_presetCells`, l'absence d'agrandissement, le geste
    à la souris qui écrit dans dconf, la reprise à l'ouverture de session).

### Carrousel vertical (ajout du 2026-12-31)

**Demande** (mot pour mot) : « sur l'écran de droite, je voudrais un carroussel vertical avec
la fenetre principale sur toute la largeur au centre, en haut et en bas des miniature commme
sur l'écran de gauche avec un point de fuite sur légeremlent sur le cote droit ».

**Lecture retenue**

- **Un second carrousel**, sur l'écran réglé par `carousel-vertical-monitor` (connecteur ;
  vide par défaut : pas de carrousel vertical, l'écran garde ses zones). Il suit le même
  interrupteur que l'autre (`carousel-enabled`, `Super+C`). Un connecteur absent, ou celui du
  carrousel paysage, le coupe : ses zones reviennent. Le défaut ne change donc rien pour qui
  ne pose pas la clé.
- **Devant** : toute la largeur de la zone de travail, centrée en hauteur, à
  `carousel-vertical-front-height` de la hauteur (0,8 par défaut : 0,7 le 2027-01-01, demande
  « sur le carroussel vertical utilise 70% de la hauteur totale », puis 0,8 le même jour après
  un essai d'Okular sur une page A4 portrait, « je voudrais que l'on prennes plus de place en
  hauteur encore » ; 0,5 avant ; de 0,3 à 0,9) : 1200 × 1510 sous la barre du haut d'un écran
  portrait 1200 × 1920 (zone de travail de 1888 px ; la part est celle de la zone de travail,
  pour ne pas passer sous la barre). Une page A4 à 100 % à 90 ppp (1056 px) et les barres
  d'Okular (~100 px, mesurées dans le Shell sans écran) y tiennent avec de la marge. `carousel-front-scale` ne s'y applique pas (la largeur
  est déjà pleine).
- **Miniatures** : les précédentes au-dessus, les suivantes au-dessous, comme le sens de
  `Super+O` (↑) et `Super+L` (↓). Trois étages de chaque côté : la voisine (la moitié de sa
  hauteur dépasse de la fenêtre de devant, comme les voisines du carrousel paysage),
  l'intermédiaire, le fond contre le bord de l'écran ; chaque étage est 0,62 fois le
  précédent et en montre 70 % au-delà de lui. Les échelles sont calculées pour que les trois
  étages tiennent dans la place libre : 214, 132 et 82 px de large à 0,7 (283 px de chaque
  côté ; 499, 309 et 192 px à 0,5 ; voisine au plus 0,6). **Deux étages seulement** quand la
  voisine passerait sous 0,15 de la fenêtre de devant avec trois (au-delà d'environ 0,75) :
  à 0,8 (189 px de chaque côté), voisine de 161 × 202 px (101 px visibles) et fond de
  100 × 125 px (88 px visibles), au lieu de 125, 77 et 48 px de large sur trois étages. On
  dessine alors cinq fenêtres au plus, et la fenêtre générique prend le fond du bas à partir
  de 6 (elle tient lieu de la 2ᵉ suivante et des suivantes).
  Ordre de remplissage : voisines (le dessous d'abord), intermédiaires, fond du bas, fond du
  haut ; **sept fenêtres au plus** sont dessinées (devant et six miniatures). À partir de 8,
  le fond du bas montre la **fenêtre générique** (trois points), qui tient lieu de la 3ᵉ
  suivante et des suivantes jusqu'à celle avant le fond du haut ; un clic amène la 3ᵉ
  suivante devant.
- **Point de fuite** : à la hauteur du milieu de la fenêtre de devant, décalé vers la droite
  de `carousel-vertical-vanish` de la largeur (0,1 par défaut, de -0,5 à 0,5). En
  perspective, le centre d'une miniature d'échelle s est en x = fuite + (milieu - fuite) × s :
  plus elle est petite, plus elle approche le point de fuite (+70, +88 et +101 px ici).
  **Écart avec une perspective stricte** : le point de fuite est derrière la fenêtre de
  devant ; les miniatures y convergeraient aussi en hauteur et disparaîtraient derrière elle.
  Elles ne suivent donc la perspective qu'en largeur et en position horizontale, et
  s'étagent vers les bords en hauteur.
- **Le reste est le carrousel** : même code (`Carousel`, `vertical` vrai), mêmes raccourcis
  et mêmes comportements (rotation, `Super+J` propre à chaque fenêtre, jumeaux `Super+I`
  côte à côte dans la place de devant, bouton agrandir, images fixes des fenêtres en plein
  écran, pointeur qui suit, mémoire des fenêtres). La place de devant est centrée : `_fit`
  centre une fenêtre trop grande sur la place (ce qui, pour le carrousel paysage dont la
  place est en bas, la pose toujours en bas). Une seule place de séparateur des jumeaux
  (`carousel-split-ratio`) pour les deux carrousels.
- **D'un carrousel à l'autre** : `Super+←` / `Super+M` (ou `Super+→`) envoient la fenêtre de
  devant vers l'écran voisin ; si c'est l'écran de l'autre carrousel, elle y entre, devant.
  Sortie par un raccourci de GNOME (`move_to_monitor`), elle entre dans l'autre cercle sans
  passer par une zone (`_releaseLeavers` la laisse à l'autre carrousel). La règle de
  placement `carousel` vise le carrousel paysage ; `CONNECTEUR/zone` sur l'écran du
  carrousel vertical y fait entrer la fenêtre (comme pour l'autre).
- **Technique** : `Carousels` (dans `carousel.js`) tient les deux `Carousel` et donne à
  l'extension la même interface qu'un seul : chaque appel va au carrousel de l'écran de la
  fenêtre (`of`, `at`). Chacun a son conteneur de clones, son ordre et ses jumeaux. La
  géométrie est `verticalGeometry()` de `carousel-geometry.js`, testée sans GNOME.

**Critère d'acceptation** (vérifié dans le Shell 46 sans écran, écrans virtuels 1920 × 1080
et 1200 × 1920, `carousel-vertical-monitor` sur l'écran portrait, neuf fenêtres GTK)

28. Les neuf fenêtres ouvertes sur l'écran portrait : devant sur toute la zone de travail en
    largeur (1134 × 944, dock de 66 px compris), centrée en hauteur ; trois miniatures
    au-dessus, deux au-dessous et la fenêtre générique au fond du bas, décalées vers la
    droite. `Super+L` amène celle du dessous, `Super+O` celle du dessus (`Super+K` comme
    `Super+O` jusqu'au 2027-01-01) ; `Super+J` met la fenêtre de devant sur toute la zone, `Super+L` puis
    `Super+O` la retrouvent ainsi, `Super+J` la rend au cercle. `Super+I` met côte à côte la
    fenêtre de devant et la suivante (567 + 567 × 944). Envoyée vers l'écran paysage, la
    fenêtre de devant y entre dans le carrousel horizontal (1200 × 756, en bas) ; renvoyée,
    elle revient devant le cercle vertical ; `move_to_monitor` aussi. Réglage vidé : plus de
    fenêtre cachée sur l'écran portrait ; `carousel-monitor` sur l'écran portrait : le
    carrousel paysage le prend, le vertical se coupe ; `carousel-enabled` faux : les deux
    se coupent. Désactiver l'extension ne laisse ni conteneur ni fenêtre cachée ; la
    fenêtre des préférences s'ouvre. Journal sans erreur. `gjs -m tests/carousel-geometry.js`
    passe (géométrie verticale comprise). Non vérifiés dans ce Shell, qui garde ces
    raccourcis pour GNOME : `Super+←`, `Super+M` et `Super+C` (appelés directement, ils
    font ce qui est dit).

## 4. Implémentation (GNOME 46)

- **Format** : extension ESM (GNOME ≥ 45). `metadata.json` avec `"shell-version": ["46"]`,
  `extension.js` qui exporte `default class extends Extension` avec `enable()` et `disable()`.
- **UUID proposé** : `tillingz@nzmonzmp.github.io`
- **Schéma** : `schemas/org.gnome.shell.extensions.tillingz.gschema.xml`, compilé avec
  `glib-compile-schemas schemas/`. Clés :
  - les raccourcis (`as`) ;
  - `ratios`, en `a{sd}` avec le connecteur comme clé ;
  - `step` (`d`, valeur 0.01) ;
  - `gap` (`i`, valeur 0) ;
  - `orientation-overrides`, en `a{ss}` (connecteur → `vertical`/`horizontal`).
- **Raccourcis** : `Main.wm.addKeybinding(name, settings, Meta.KeyBindingFlags.NONE,
  Shell.ActionMode.NORMAL, handler)` ; `Main.wm.removeKeybinding(name)` dans `disable()`.
- **Placement** :
  - `window.unmaximize(Meta.MaximizeFlags.BOTH)` si besoin, puis
    `window.move_resize_frame(true, x, y, w, h)` ;
  - sous Wayland, certaines applications ignorent le premier `move_resize_frame` juste après
    un démaximisage : réessayer en différé (`GLib.idle_add` / `GLib.timeout_add`), ou sur le
    signal `size-changed` ;
  - utiliser la géométrie du cadre (`get_frame_rect`), pas celle du buffer.
- **Suivi** : une table `window → {connector, zone}`, nettoyée sur `unmanaged`. Il faut
  aussi réagir à `monitors-changed` (`Main.layoutManager`) en recalculant les zones et les
  ratios, et quand une fenêtre change d'écran à la main, la retirer de la table.
- **Préférences** (facultatif) : `prefs.js` en libadwaita, pour les ratios, le pas, l'espace
  entre fenêtres et les raccourcis.
- **Hygiène** : `disable()` doit tout défaire (raccourcis, signaux, sources GLib), sinon
  l'extension sera refusée par extensions.gnome.org et laissera des fuites.

### Compatibilité 46 à 50

Un seul code pour toutes les versions : on teste la présence d'une méthode, pas le numéro
de GNOME.
- **Maximisation** (mutter 49) : `get_maximized()` est remplacé par `is_maximized()` (les
  deux sens) et `get_maximize_flags()`. `maximize()` et `unmaximize()` ne prennent plus de
  `Meta.MaximizeFlags`. Les fonctions `isMaximized`, `isMaximizedAny`, `maximize` et
  `unmaximize` d'`extension.js` choisissent l'appel selon que `is_maximized` existe.
- **`St.BoxLayout`** : `vertical` est déprécié depuis GNOME 48, et `orientation` n'existe
  qu'à partir de 48. Les lignes des séparateurs sont donc un `St.Widget` avec un
  `Clutter.BoxLayout`, qui a `orientation` dans toutes les versions.
- Le reste de l'API utilisée (`Meta.Display`, `Meta.Window`, `Shell.Global`, signaux
  `grab-op-*`, `get_monitor_for_connector`, `prefs.js` en libadwaita) n'a pas changé de 46
  à 50. tillingz n'utilise rien de propre à X11.
- **Essayé sur GNOME 46 seulement.** Sur GNOME 49 et 50, `--nested` n'existe plus : la
  session sans écran ci-dessous reste valable, ou `gnome-shell --devkit --wayland` dans
  une machine virtuelle Ubuntu 26.04.

### Tester sans casser la session

- **Shell sans écran** (vérifié sur GNOME 46.0) : deux écrans virtuels, réglages isolés
  dans un fichier (`GSETTINGS_BACKEND=keyfile`) pour ne pas toucher à la vraie session.
  ```sh
  T=$(mktemp -d); mkdir -p $T/run $T/data/gnome-shell/extensions $T/config/glib-2.0/settings
  chmod 700 $T/run
  ln -s "$PWD" $T/data/gnome-shell/extensions/tillingz@nzmonzmp.github.io
  printf "[org/gnome/shell]\nenabled-extensions=['tillingz@nzmonzmp.github.io']\n" \
    > $T/config/glib-2.0/settings/keyfile
  env -u DISPLAY -u WAYLAND_DISPLAY XDG_RUNTIME_DIR=$T/run XDG_DATA_HOME=$T/data \
    XDG_CONFIG_HOME=$T/config GSETTINGS_BACKEND=keyfile dbus-run-session -- \
    gnome-shell --headless --wayland --no-x11 --wayland-display tz-test \
    --virtual-monitor 1920x1080 --virtual-monitor 1200x1920
  ```
  Les clients se lancent avec `XDG_RUNTIME_DIR=$T/run WAYLAND_DISPLAY=tz-test`.
  Pour piloter ce Shell (lire l'état, taper des raccourcis par un clavier virtuel
  `Clutter.InputDeviceType.KEYBOARD_DEVICE`, faire une capture avec `Shell.Screenshot`),
  une petite extension de test, activée seulement dans ce Shell, expose sur son bus de
  session une méthode qui évalue du JavaScript ; `Eval` de GNOME Shell est refusé hors du
  mode non sécurisé.
  Mutter range les écrans virtuels côte à côte, alignés en haut.
- **Installation de développement** : lien symbolique du dépôt vers
  `~/.local/share/gnome-shell/extensions/tillingz@nzmonzmp.github.io`. Sous Wayland, une
  nouvelle extension n'est chargée qu'**après une déconnexion puis une reconnexion**.
- **Tests sans Shell** : `gjs -m tests/carousel-geometry.js` (géométrie du carrousel),
  `gjs -m tests/zone-tree.js` (arbre des zones, pour les écrans et la place de devant) et
  `gjs -m tests/restore-state.js` (état gardé des carrousels).
- **Clients du Shell sans écran** : les lancer avec un environnement entièrement exporté
  (`XDG_RUNTIME_DIR`, `WAYLAND_DISPLAY`, `DBUS_SESSION_BUS_ADDRESS`, `DISPLAY` retiré). Piège :
  sous zsh, `env $ENV cmd` ne découpe pas `$ENV`, et le client s'ouvre alors dans la **vraie
  session**. Arrêter aussi les démons que la session de test a lancés (gvfs, portails,
  evolution : même `XDG_RUNTIME_DIR`), sinon ils restent.
- **Journaux** : `journalctl -f -o cat /usr/bin/gnome-shell`.
- **Activer / désactiver** : `gnome-extensions enable|disable tillingz@nzmonzmp.github.io`.
  **Ne jamais activer dans la vraie session sans l'accord de l'utilisateur.**

## 5. Pourquoi pas une extension existante

| Extension | Ce qui manque |
|---|---|
| **Tiling Shell** | Dispositions par écran et déplacement entre zones avec Super + flèches, mais rien de documenté pour **déplacer un séparateur au clavier** ([OMG! Ubuntu](https://www.omgubuntu.co.uk/2024/06/tiling-shell-extension-adds-new-keyboard-shortcuts)). |
| **Tiling Assistant** (déjà installée) | Les fenêtres côte à côte forment un groupe : en redimensionner une redimensionne les autres. Mais au clavier, il faut entrer dans un « Tile Editing Mode », faire Super + direction, puis sortir avec Échap. Il faut en plus changer de bord pour redimensionner l'autre côté, et il n'y a pas de disposition par écran ([guide](https://sources.debian.org/src/gnome-shell-extension-tiling-assistant/39-1/GUIDE.md)). |
| **Pop Shell, Forge** | Tiling automatique en arbre : beaucoup plus que ce qui est voulu. |
| **PaperWM** | Fenêtres en ruban horizontal : ce n'est pas un modèle à zones fixes. |

Idées à reprendre de Tiling Assistant : les groupes qui se redimensionnent ensemble, et le
redimensionnement à la souris qui fait suivre la fenêtre voisine (le bonus du §2).

## 6. Critères d'acceptation

1. Avec deux fenêtres côte à côte sur l'écran de gauche, `Super+Maj+K` et `Super+Maj+M`
   déplacent le séparateur : les deux fenêtres se redimensionnent ensemble, sans trou ni chevauchement.
2. Sur l'écran de droite, `Super+Maj+O` et `Super+Maj+L` déplacent la coupure horizontale.
3. `Super+K/M/O/L` font
   passer une fenêtre de zone en zone, y compris d'un écran à l'autre.
4. `Super+O` depuis `HAUT` et `Super+L` depuis `BAS` passent en plein écran. Depuis le plein
   écran, `Super+K/M/O/L` ramènent dans la demi-zone correspondante. Sur l'écran de gauche,
   `Super+O` ou `Super+L` font l'aller-retour avec la demi-zone d'avant.
5. Les ratios sont conservés après une déconnexion puis une reconnexion.
6. Désactiver l'extension ne laisse ni raccourci ni signal actif, et `uninstall.sh`
   restaure les raccourcis GNOME d'origine.
7. Carrousel : les critères de la section « Carrousel » du §3.

---

© 2026 nzmonzmp — ce document est sous licence
[CC BY-SA 4.0](LICENSE-DOCS).
