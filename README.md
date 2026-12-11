# tillingz

Extension GNOME Shell minimaliste : **chaque écran est coupé en deux zones**, le séparateur se
règle au clavier, et les fenêtres passent d'une zone à l'autre, et d'un écran à l'autre, au
clavier ou à la souris.

Rien d'autre : pas de tiling automatique, pas d'arbre de conteneurs, pas de lanceur. Une
fenêtre que vous ne rangez pas reste une fenêtre GNOME ordinaire.

- **Deux zones par écran** : un écran paysage est coupé verticalement (gauche / droite), un
  écran portrait horizontalement (haut / bas). Chaque écran a aussi une position plein écran.
- **Séparateur réglable au clavier**, écran par écran, avec un ratio mémorisé. Les deux
  fenêtres de part et d'autre se redimensionnent ensemble.
- **Déplacement au clavier** de zone en zone, à travers les écrans, et **focus
  directionnel**.
- **Glisser-déposer contre un bord** d'écran, avec un aperçu de la zone visée.
- **Mémoire des fenêtres** : une fenêtre qui s'ouvre (terminal, Firefox et sa session…)
  reprend la zone où son application était rangée, même après une reconnexion.

## Compatibilité

| | |
|---|---|
| GNOME Shell | **46** (seule version déclarée dans `metadata.json`) |
| Session | testée sous **Wayland** (Ubuntu 24.04) ; X11 non testé |
| Écrans | un ou plusieurs, de n'importe quelle taille ou orientation |

## Installation

```sh
git clone https://github.com/nzmonzmp/tillingz.git
cd tillingz
./install.sh
```

1. `install.sh` compile le schéma et crée le lien
   `~/.local/share/gnome-shell/extensions/tillingz@nzmonzmp.github.io` vers le dépôt. Il
   libère aussi les raccourcis GNOME en conflit (voir
   [Ce que change install.sh](#ce-que-change-installsh)). Il n'active pas l'extension.
2. **Déconnectez-vous puis reconnectez-vous.** Sous Wayland, GNOME Shell ne découvre une
   nouvelle extension qu'au démarrage de la session.
3. Activez l'extension :
   ```sh
   gnome-extensions enable tillingz@nzmonzmp.github.io
   ```
4. Vérifiez :
   ```sh
   gnome-extensions info tillingz@nzmonzmp.github.io   # Enabled: Yes, State: ACTIVE
   ```

Le dépôt est lié, pas copié : après un `git pull`, une déconnexion / reconnexion suffit pour
charger la nouvelle version.

### Ce que change install.sh

Avant toute modification, la valeur d'origine est ajoutée à
`~/.config/tillingz/gsettings-backup`. Un réglage déjà sauvegardé n'est jamais écrasé.

| Réglage GNOME | Changement |
|---|---|
| Extension `tiling-assistant@ubuntu.com` (Ubuntu) | désactivée, si elle était active |
| Verrouillage de l'écran (`Super+L`) | déplacé sur **`Super+Échap`** |
| Restaurer les raccourcis (`Super+Échap`, Wayland) | `Super+Échap` retiré |
| Liste des notifications (`Super+M`) | `Super+M` retiré, `Super+V` reste |
| Verrouillage de la rotation (`Super+O`) | `Super+O` retiré |
| Maximiser / restaurer (`Super+↑` / `Super+↓`) | retirés |
| Moitié gauche / droite (`Super+←` / `Super+→`) | retirés |
| Espace de travail précédent / suivant (`Super+Alt+←` / `→`) | retirés ; `Super+PgPréc/PgSuiv` et `Ctrl+Alt+←/→` restent |
| Vue d'ensemble haut / bas (`Super+Alt+↑` / `↓`) | retirés ; `Super` et `Super+A` restent |

Par ailleurs, **tant que l'extension est active**, le collage natif de GNOME aux bords de
l'écran (`org.gnome.mutter edge-tiling`) est coupé, car tillingz le remplace. Il est
rétabli quand l'extension est désactivée.

### Désinstallation

```sh
./uninstall.sh
```

Le script désactive l'extension, restaure toutes les valeurs de
`~/.config/tillingz/gsettings-backup`, réactive tiling-assistant si `install.sh` l'avait
coupée, et retire le lien.

## Utilisation

### Zones

Chaque écran est coupé en deux **demi-zones**. Par défaut, la coupure suit la plus grande
dimension de l'écran :

- écran **paysage** : coupure verticale, zones **GAUCHE** et **DROITE** ;
- écran **portrait** : coupure horizontale, zones **HAUT** et **BAS**.

Le sens de la coupure se choisit écran par écran dans les préférences (section « Coupure
des écrans ») : un écran paysage peut ainsi être coupé en haut / bas.

S'y ajoute une position **plein écran** (fenêtre maximisée) par écran. Les zones suivent la
zone de travail de l'écran : la barre du haut et le dock ne sont pas recouverts.

### Raccourcis

Les raccourcis principaux utilisent les lettres `O K L M`, disposées comme des flèches
(↑ ← ↓ →) sur un clavier AZERTY, et sur la couche de navigation de nombreux claviers
split. Les flèches marchent aussi.

| Action | Raccourci | Autre raccourci |
|---|---|---|
| Fenêtre vers la zone ↑ / ← / ↓ / → | `Super + O / K / L / M` | `Super + ↑ / ← / ↓ / →` |
| Séparateur vers ↑ / ← / ↓ / → | `Super + Maj + O / K / L / M` | — |
| Séparateur à 50 % | `Super + I` | — |
| Focus vers la fenêtre ↑ / ← / ↓ / → | `Super + Alt + O / K / L / M` | `Super + Alt + ↑ / ← / ↓ / →` |
| Bascule plein écran / demi-zone | aucun par défaut | à définir dans les préférences |

Tous les raccourcis se changent dans les préférences.

**Déplacer une fenêtre**

- Une fenêtre pas encore rangée va dans la demi-zone de son écran qui est dans la
  direction demandée (ou en plein écran : `↑` / `↓` sur un écran coupé verticalement).
- Une fenêtre rangée passe à la demi-zone voisine dans cette direction, **y compris sur
  l'écran d'à côté**. Les voisins sont déduits de la position réelle des écrans.
- Pousser une demi-zone vers l'extérieur de son écran, en haut ou en bas, la met **en plein
  écran** : `↑` depuis HAUT, `↓` depuis BAS, `↑` ou `↓` depuis GAUCHE ou DROITE. Depuis le
  plein écran, une flèche la ramène dans la demi-zone de cette direction, ou dans sa
  demi-zone d'avant.
- Une fenêtre maximisée autrement (double-clic sur la barre de titre…) compte comme plein
  écran.

**Séparateur** : il agit sur l'écran de la fenêtre active. Seules les directions qui
croisent la coupure ont un effet : `←` / `→` sur un écran coupé verticalement, `↑` / `↓` sur
un écran coupé horizontalement. Les fenêtres des deux zones, sur tous les espaces de
travail, se redimensionnent ensemble. Le ratio est mémorisé par écran. Il reste entre 25 % et 75 % par défaut ; cette limite se
règle dans les préférences, séparément pour les coupures gauche / droite et haut / bas.
Le séparateur s'arrête plus tôt si une fenêtre visible refuse d'être plus petite (taille
minimale imposée par l'application) : il recule jusqu'à la taille qu'elle accepte.

**Focus** : il passe à la fenêtre visible la plus proche dans la direction demandée, tous
écrans confondus. À égalité, la plus récemment utilisée gagne.

### Souris

La souris garde son comportement habituel : un clic donne le focus, et une fenêtre déplacée
à la souris redevient libre.

- **Glisser contre un bord** : lâchée à moins de 16 px d'un bord d'écran, une fenêtre est
  rangée dans une zone. Pendant le glissement, un aperçu montre où elle ira.
  - écran coupé verticalement : bord gauche → GAUCHE, bord droit → DROITE, bord du haut →
    plein écran ;
  - écran coupé horizontalement : bord du haut → HAUT, bord du bas → BAS, bords gauche et
    droit → la demi-zone sous le pointeur.

  Le bord commun à deux écrans compte aussi. Comme le pointeur le traverse, il faut lâcher
  la fenêtre dans la bande de 16 px.
- **Redimensionner** une fenêtre rangée le long du séparateur déplace le séparateur, et la
  fenêtre voisine suit.

### Mémoire des fenêtres

Chaque application retient les zones où ses fenêtres ont été rangées, jusqu'à 8. Quand une
de ses fenêtres s'ouvre, y compris après une reconnexion, elle reprend une de ces zones :

- la première qu'aucune autre fenêtre ouverte de l'application n'occupe. Les fenêtres
  rouvertes ensemble, comme une session Firefox, retrouvent ainsi chacune la leur, dans
  l'ordre où l'application les rouvre ;
- si toutes sont occupées, la dernière zone utilisée par l'application.

Une application jamais rangée garde le placement de GNOME. Fermer une fenêtre ne fait rien
oublier. La sortir de sa zone à la souris, ou la maximiser autrement, libère sa place.

tillingz retient l'application et la zone, jamais le titre ni le contenu des fenêtres.

### Ce qui est ignoré

Les dialogues, les fenêtres transitoires ou modales, les fenêtres non redimensionnables, les
fenêtres absentes de la barre des tâches (bureau, docks) et tout ce qui n'est pas une
fenêtre normale.

## Préférences

```sh
gnome-extensions prefs tillingz@nzmonzmp.github.io
```

On y trouve aussi la roue dentée de tillingz dans l'application Extensions. Réglages
disponibles :

- **Disposition** : pas du séparateur (1 % par défaut), espace entre les fenêtres (0 px par
  défaut), limite du séparateur pour chaque sens de coupure (25 % par défaut) ;
- **Coupure des écrans** : pour chaque écran, automatique, gauche / droite ou haut / bas.
  Les fenêtres rangées sur cet écran sont replacées tout de suite ;
- **Mémoire des fenêtres** : activer ou couper la fonction, tout oublier ;
- **Ratios mémorisés** : le ratio de chaque écran, et une remise à 50 % ;
- **Raccourcis** : tous, au format GTK (`<Super>o`), plusieurs séparés par des virgules.

Les réglages sont aussi accessibles en ligne de commande, depuis le dossier du dépôt. Par
exemple, pour forcer la coupure de l'écran `DP-1` en gauche / droite (`vertical`) :

```sh
gsettings --schemadir schemas set org.gnome.shell.extensions.tillingz \
    orientation-overrides "{'DP-1': 'vertical'}"
```

## Dépannage

| Symptôme | Cause et solution |
|---|---|
| `gnome-extensions info` ne trouve pas l'extension | Pas de reconnexion depuis `install.sh`. |
| `Enabled: No` et `State: INITIALIZED` après `enable` | Les extensions utilisateur sont coupées globalement (interrupteur général de l'application Extensions). `gsettings set org.gnome.shell disable-user-extensions false`, sans reconnexion. |
| `State: ERROR` | Lire le journal : `journalctl --user -b -o cat \| grep -iE 'tillingz\|JS ERROR'`. |
| Un changement du code ne prend pas effet | Sous Wayland, il faut se reconnecter : désactiver / réactiver ne recharge pas le code. |
| Une fenêtre ne réagit pas aux raccourcis | Elle fait partie des fenêtres ignorées (dialogue, fenêtre de taille fixe…). |
| Un raccourci ne fait rien | Il est peut-être pris par une autre extension ou un autre réglage GNOME. Le changer dans les préférences. |

## Limites connues

- Les fenêtres d'une même application sont reconnues **par leur ordre d'ouverture**. Si une
  application rouvre ses fenêtres dans un autre ordre que la fois précédente, leurs places
  peuvent s'échanger.
- Les zones ne dépendent pas de l'espace de travail : le ratio d'un écran vaut pour tous
  ses espaces de travail.
- Une seule coupure par écran : pas de trois colonnes ni de grille.

## Développement

Le fonctionnement détaillé, les choix de conception et la méthode pour tester l'extension
dans un GNOME Shell sans écran, sans toucher à la session en cours, sont dans
[DESIGN.md](DESIGN.md).

| Fichier | Rôle |
|---|---|
| `metadata.json`, `extension.js` | l'extension (module ESM, GNOME 46) |
| `prefs.js` | fenêtre de préférences (libadwaita) |
| `schemas/…gschema.xml` | réglages et raccourcis |
| `install.sh`, `uninstall.sh` | installation, raccourcis en conflit, restauration |

## Licence

- **Code** (`extension.js`, `prefs.js`, `schemas/`, `install.sh`, `uninstall.sh`,
  `metadata.json`) : [GNU GPL version 2 ou ultérieure](LICENSE) (`GPL-2.0-or-later`), comme
  GNOME Shell.
- **Documentation** (`README.md`, `DESIGN.md`) : [Creative Commons Attribution - Partage dans
  les mêmes conditions 4.0 International](LICENSE-DOCS) (`CC-BY-SA-4.0`).

© 2026 nzmonzmp
