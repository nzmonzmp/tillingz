# tillingz

Extension GNOME Shell minimaliste : **4 zones fixes sur 2 écrans**, des séparateurs
ajustables au clavier, et des fenêtres qui passent d'une zone à l'autre au clavier.
Rien d'autre : pas de tiling automatique, pas de lanceur, pas d'arbre de conteneurs.

> Ce README est le cahier des charges complet. Il a été rédigé pour une nouvelle
> instance de Claude Code qui implémentera l'extension. Tout ce qui est marqué
> **À confirmer** doit être validé avec l'utilisateur avant d'être figé.

## Installation

1. **Lancer le script d'installation** depuis le dépôt :
   ```sh
   ./install.sh
   ```
   Il compile le schéma et crée le lien
   `~/.local/share/gnome-shell/extensions/tillingz@nzmonzmp.github.io` → dépôt. Il
   désactive aussi tiling-assistant et libère les raccourcis en conflit (§3). Le
   verrouillage passe sur `Super+Échap`.
2. **Se déconnecter puis se reconnecter.** Sous Wayland, GNOME Shell ne voit une
   nouvelle extension qu'au démarrage de la session.
3. **Autoriser les extensions utilisateur**, si elles sont coupées globalement :
   ```sh
   gsettings get org.gnome.shell disable-user-extensions   # doit afficher false
   gsettings set org.gnome.shell disable-user-extensions false
   ```
   Quand ce réglage vaut `true`, GNOME ne lance aucune extension installée dans
   `~/.local/share`. `gnome-extensions enable` l'inscrit alors bien dans la liste
   des extensions activées, mais elle ne démarre pas. L'interrupteur général
   « Extensions » de l'application Extensions (ou d'Extension Manager) met ce réglage à
   `true`. `install.sh` affiche un avertissement s'il le trouve à `true`. Ce
   changement prend effet tout de suite, sans reconnexion.
4. **Activer l'extension** :
   ```sh
   gnome-extensions enable tillingz@nzmonzmp.github.io
   ```
5. **Vérifier** :
   ```sh
   gnome-extensions info tillingz@nzmonzmp.github.io   # Enabled: Yes, State: ACTIVE
   ```
   Si l'état n'est pas `ACTIVE`, voici ce que veulent dire les autres valeurs :
   - `INITIALIZED` avec `Enabled: No` : les extensions utilisateur sont coupées
     (étape 3).
   - `ERROR` : lire le journal avec `journalctl --user -b -o cat | grep -iE 'tillingz|JS ERROR'`.
   - Extension introuvable : l'étape 2 n'a pas été faite.

`install.sh` n'active pas l'extension. Il ajoute les valeurs d'origine de tout ce qu'il
modifie à `~/.config/tillingz/gsettings-backup`, sans écraser ce qui s'y trouve déjà.
`./uninstall.sh` désactive l'extension, restaure toutes les valeurs de ce fichier (y compris
le verrouillage sur `Super+L`), réactive tiling-assistant et retire le lien. Réglages :
`gnome-extensions prefs tillingz@nzmonzmp.github.io` (pas, espace entre fenêtres, ratios,
raccourcis).

| Fichier | Rôle |
|---|---|
| `metadata.json`, `extension.js` | l'extension (ESM, GNOME 46) |
| `schemas/…gschema.xml` | raccourcis, `ratios`, `step`, `gap`, `orientation-overrides` |
| `prefs.js` | préférences libadwaita |
| `install.sh`, `uninstall.sh` | installation, conflits de raccourcis, restauration |

---

## 1. Environnement cible (relevé sur la machine)

| Élément | Valeur |
|---|---|
| Distribution | Ubuntu 24.04 |
| Shell | **GNOME Shell 46.0**, session **Wayland** |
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

- **Un ratio par écran**, de 0.5 par défaut, borné entre 0.15 et 0.85.
- Il est réglé au clavier par pas de **1 %**, valeur configurable.
- **Il agit sur l'écran courant**, c'est-à-dire l'écran de la fenêtre active. S'il n'y a pas
  de fenêtre active, c'est l'écran sous le pointeur.
- Quand le ratio change, **toutes les fenêtres placées dans les demi-zones de cet écran sont
  redimensionnées tout de suite**, sur tous les espaces de travail. Le séparateur bouge pour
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
- **Bascule plein écran / demi-zone** : action encore disponible, mais **sans raccourci
  par défaut** (`toggle-full = []`). On peut lui en donner un dans les préférences.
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
  Clés `remember-windows` (activé par défaut) et `window-memory` (JSON), réglables et
  effaçables dans les préférences.
- **La souris garde son comportement d'origine** : un clic donne le focus, et une fenêtre
  déplacée à la souris redevient libre. Lâchée contre un **bord** d'écran (à 16 px près),
  elle est rangée dans une zone de tillingz, au ratio courant. Le bord partagé avec l'écran
  voisin compte aussi : le pointeur ne s'y arrête pas, il faut lâcher dans la bande de 16 px
  (par exemple le bord droit de l'écran de gauche pour `DROITE`). Selon l'écran : sur un écran coupé verticalement, ← `GAUCHE`, → `DROITE`, ↑ plein écran ; sur un
  écran coupé horizontalement, ↑ `HAUT`, ↓ `BAS`, ← ou → la demi-zone sous le pointeur.
  Pendant le glissement, un **aperçu** (style `tile-preview` du thème GNOME) montre la zone
  visée. Le collage natif de mutter (`org.gnome.mutter edge-tiling`) est coupé tant que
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
- **`Super + Alt + flèche` est un cauchemar** : il faut les deux pouces, plus Alt qui est
  aussi sous le pouce droit, plus une flèche qui demande déjà la couche Nav. **C'est à
  bannir.** Il faut aussi éviter toute combinaison avec Maj + flèche.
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
| Bascule plein écran / demi-zone | — (voir §2, les flèches suffisent) | — |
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
Le plein écran passe par `O` et `L` (§2), ce qui laisse `J` libre. Tous ces raccourcis
doivent être des clés GSettings (`as`) modifiables.

### Conflits avec GNOME 46 (relevés sur la machine)

| Raccourci | Utilisé par | Action proposée |
|---|---|---|
| `Super+L` | `org.gnome.settings-daemon.plugins.media-keys screensaver` (verrouillage) | ✅ **Fait le 2026-12-11** : verrouillage déplacé sur `['<Super>Escape']`. Super+L est libre. |
| `Super+Échap` | `org.gnome.mutter.wayland.keybindings restore-shortcuts` | ✅ **Fait le 2026-12-11** : déplacé sur `['<Super><Shift>Escape']` pour libérer Super+Échap. |
| `Super+M` | `org.gnome.shell.keybindings toggle-message-tray` (`['<Super>v','<Super>m']`) | Garder seulement `['<Super>v']` |
| `Super+O` | `org.gnome.settings-daemon.plugins.media-keys rotate-video-lock-static` | Garder seulement `['XF86RotationLockToggle']` (inutile sur un poste fixe) |
| `Super+H` | `org.gnome.desktop.wm.keybindings minimize` | Pas utilisé par tillingz, à laisser |
| `Super+←/→/↑/↓` | extension `tiling-assistant` (`tile-left-half`, `tile-right-half`, `tile-maximize`, `restore-window`) | **Désactiver tiling-assistant** : `gnome-extensions disable tiling-assistant@ubuntu.com` |
| `Super+Maj+flèches` | `move-to-monitor-*` | Pas touché |
| `Super+Alt+flèches` | `org.gnome.desktop.wm.keybindings switch-to-workspace-left/right` (←/→), `org.gnome.shell.keybindings shift-overview-up/down` (↑/↓) | **Retirés par `install.sh`** : le focus de tillingz les utilise. Les espaces de travail restent sur `Super+PgPréc/PgSuiv` et `Ctrl+Alt+←/→` ; la vue d'ensemble garde `Super` et `Super+A`. |

Libres sur la machine : `Super+Maj+O/K/L/M` (vérifié le 2026-12-11), `Super+U`, `Super+J`, `Super+K`, `Super+Y`, et `Super+L` depuis le déplacement du verrouillage.

Valeurs d'origine des deux réglages déjà modifiés à la main : `~/.config/tillingz/gsettings-backup`. `install.sh` doit compléter ce fichier, pas l'écraser, et `uninstall.sh` doit restaurer ces deux réglages aussi.

Prévoir un `install.sh` qui **sauvegarde les valeurs d'origine** (dans un fichier, par exemple
`~/.config/tillingz/gsettings-backup`) avant de les changer, et un `uninstall.sh` qui les
restaure.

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
gnome-extensions enable tillingz@nzmonzmp.github.io
