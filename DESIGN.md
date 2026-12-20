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
  déplacée à la souris redevient libre. Lâchée contre un **bord** d'écran (à 16 px près),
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
| `Super+Alt+flèches` | `org.gnome.desktop.wm.keybindings switch-to-workspace-left/right` (←/→), `org.gnome.shell.keybindings shift-overview-up/down` (↑/↓) | **Retirés par `install.sh`** : le focus de tillingz les utilise. Les espaces de travail restent sur `Super+PgPréc/PgSuiv` et `Ctrl+Alt+←/→` ; la vue d'ensemble garde `Super` et `Super+A`. |

Libres sur la machine : `Super+Maj+O/K/L/M` (vérifié le 2026-12-11), `Super+U`, `Super+J`, `Super+K`, et `Super+L` depuis le déplacement du verrouillage. `Super+Y` affiche la grille.

`install.sh` sauvegarde les valeurs d'origine dans `~/.config/tillingz/gsettings-backup`
(il complète ce fichier sans l'écraser) avant de les changer, et `uninstall.sh` les
restaure.

### Séparateurs multiples (ajout ultérieur)

Chaque zone peut être recoupée : `Super+I` en gauche / droite, `Super+P` en haut / bas ;
`Super+Maj+I` / `Super+Maj+P` retirent le séparateur vertical / horizontal le plus proche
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
  Mutter range les écrans virtuels côte à côte, alignés en haut.
- **Installation de développement** : lien symbolique du dépôt vers
  `~/.local/share/gnome-shell/extensions/tillingz@nzmonzmp.github.io`. Sous Wayland, une
  nouvelle extension n'est chargée qu'**après une déconnexion puis une reconnexion**.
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

---

© 2026 nzmonzmp — ce document est sous licence
[CC BY-SA 4.0](LICENSE-DOCS).
