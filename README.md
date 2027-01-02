# tillingz

Extension GNOME Shell minimaliste : **chaque écran est découpé en zones par des
séparateurs** que l'on ajoute, retire et déplace au clavier, et les fenêtres passent d'une
zone à l'autre, et d'un écran à l'autre, au clavier ou à la souris.

Rien d'autre : pas de tiling automatique, pas de lanceur. Une fenêtre que vous ne rangez
pas reste une fenêtre GNOME ordinaire.

- **Deux zones par écran au départ** : un écran paysage est coupé verticalement (gauche /
  droite), un écran portrait horizontalement (haut / bas). Chaque zone peut être recoupée,
  et chaque écran a aussi une position plein écran.
- **Séparateurs réglables au clavier**, avec une disposition mémorisée par écran. Les
  fenêtres de part et d'autre se redimensionnent ensemble.
- **Déplacement au clavier** de zone en zone, à travers les écrans, et **focus
  directionnel**.
- **Glisser-déposer contre un bord** d'écran, avec un aperçu de la zone visée.
- **Mémoire des fenêtres** : une fenêtre qui s'ouvre (terminal, Firefox et sa session…)
  reprend la zone où son application était rangée, même après une reconnexion.
- **Carrousel**, en option, sur un écran paysage : une fenêtre devant, les autres en
  arrière-plan sur un cercle en perspective, que l'on fait tourner au clavier. Et, si on
  le règle, un **carrousel vertical** sur un écran portrait.

## Compatibilité

| | |
|---|---|
| GNOME Shell | **46 à 50** (déclarées dans `metadata.json`) ; essayée sur 46 seulement |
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
| Changer de configuration d'écrans (`Super+P`) | `Super+P` retiré ; la touche `XF86Display` reste |
| Changer d'application (`Super+Tab` / `Super+Maj+Tab`) | retirés (ils font tourner le carrousel) ; `Alt+Tab` reste |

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

Au départ, chaque écran est coupé en deux zones. La coupure suit la plus grande dimension
de l'écran :

- écran **paysage** : coupure verticale, zones **GAUCHE** et **DROITE** ;
- écran **portrait** : coupure horizontale, zones **HAUT** et **BAS**.

Le sens de cette première coupure se choisit écran par écran dans les préférences (section
« Coupure des écrans ») : un écran paysage peut ainsi être coupé en haut / bas.

Chaque zone peut ensuite être **recoupée** : `Super+I` coupe la zone de la fenêtre active
en gauche / droite, `Super+P` en haut / bas. Par exemple, sur un écran GAUCHE | DROITE,
`Super+P` depuis DROITE donne trois zones : GAUCHE, et DROITE coupée en haut / bas. La
fenêtre active va dans la première moitié (gauche ou haut). Une coupure ajoutée à côté
d'autres de même sens leur donne des parts égales : trois zones côte à côte font un tiers
chacune. Une zone n'est pas recoupée si
les fenêtres de l'écran n'y tiendraient plus à leur taille minimale connue (100 px pour une
fenêtre dont on ne connaît pas la taille minimale) ; les séparateurs voisins bougent au
besoin pour leur faire de la place.

`Super+Maj+I` retire le séparateur vertical le plus proche de la zone active, `Super+Maj+P`
le séparateur horizontal : la zone active s'étend sur la place libérée, et les fenêtres de
l'autre côté vont dans la zone qui recouvre leur ancien emplacement. On peut retirer tous
les séparateurs d'un écran : il n'a plus alors qu'une zone.

S'y ajoute une position **plein écran** (fenêtre maximisée) par écran. Les zones suivent la
zone de travail de l'écran : la barre du haut et le dock ne sont pas recouverts. La
disposition de chaque écran est mémorisée.

### Raccourcis

Les raccourcis principaux utilisent les lettres `O K L M`, disposées comme des flèches
(↑ ← ↓ →) sur un clavier AZERTY, et sur la couche de navigation de nombreux claviers
split. Les flèches marchent aussi.

| Action | Raccourci | Autre raccourci |
|---|---|---|
| Fenêtre vers la zone ↑ / ← / ↓ / → | `Super + O / K / L / M` | `Super + ↑ / ← / ↓ / →` |
| Séparateur vers ↑ / ← / ↓ / → | `Super + Maj + O / K / L / M` | — |
| Couper la zone en gauche / droite | `Super + I` | — |
| Couper la zone en haut / bas | `Super + P` | — |
| Retirer le séparateur vertical / horizontal le plus proche | `Super + Maj + I` / `Super + Maj + P` | `Super + Maj + U` (horizontal) |
| Fenêtre vers la zone ↑ / ← / ↓ / → ; dans un groupe du carrousel, échange avec elle | `Super + Ctrl + O / K / L / M` | — |
| Uniformiser les zones de l'écran | `Super + U` | — |
| Focus vers la fenêtre ↑ / ← / ↓ / → | `Super + Alt + O / K / L / M` | `Super + Alt + ↑ / ← / ↓ / →` |
| Focus vers l'écran suivant / précédent (de gauche à droite, en boucle) | `Super + Ctrl + Tab` / `Super + Ctrl + Maj + Tab` | — |
| Bascule plein écran / position précédente | `Super + J` | — |
| Activer / couper le carrousel | `Super + C` | — |
| Focus sur la fenêtre suivante / précédente de l'espace, puis le carrousel de l'écran qui a le focus tourne ; sur un écran à zones, la fenêtre suivante / précédente des zones | `Super + Tab` / `Super + Maj + Tab` | — |

`O K L M` veulent dire haut, gauche, bas, droite partout, avec ou sans `Maj` et `Ctrl`.
Sur l'écran d'un carrousel, `Super + O` / `Super + L` font tourner le cercle (il n'y a rien
au-dessus ni au-dessous), `Super + K` / `Super + M` envoient la fenêtre de devant, ou son
groupe, sur l'écran de gauche / de droite ; `Super + J`
bascule plein écran ↔ cercle, `Super + I` / `Super + U` découpent la place de devant,
`Super + Ctrl + O / K / L / M` y échangent deux fenêtres, et `Super + P` / `Super + Maj + P`
font remonter / descendre la fenêtre de devant dans le cercle (voir [Carrousel](#carrousel)). Tous les raccourcis se changent
dans les préférences.

**Déplacer une fenêtre**

- Une fenêtre pas encore rangée va dans la zone de son écran qui est dans la direction
  demandée (ou en plein écran : `↑` / `↓` quand toutes les zones touchent le haut et le
  bas, comme sur un écran coupé en gauche / droite).
- Une fenêtre rangée passe à la zone voisine dans cette direction, **y compris sur l'écran
  d'à côté**. Les voisines sont déduites de la position réelle des zones et des écrans.
- Une zone sans voisine au-dessus (ou au-dessous) sur son écran passe **en plein écran**
  avec `↑` (ou `↓`) : `↑` depuis HAUT, `↓` depuis BAS, `↑` ou `↓` depuis GAUCHE ou DROITE.
  Depuis le plein écran, une flèche ramène dans la zone qui est de ce côté de l'écran, ou
  dans la zone d'avant si toutes en sont. Si toutes les zones sont de ce côté et qu'il y a un
  écran voisin (`Super + K` / `Super + M` sur un écran coupé en haut / bas), la fenêtre y
  passe **en restant en plein écran**.
- Une fenêtre maximisée autrement (double-clic sur la barre de titre…) compte comme plein
  écran.
- Une fenêtre en **plein écran applicatif** (un jeu, une vidéo, `F11`) ne passe pas par
  la grille : chaque direction l'envoie sur l'écran voisin, où elle reste en plein écran.
  Cela vaut aussi pour les jeux dont la fenêtre n'est pas redimensionnable. Une fenêtre qui
  s'ouvre en plein écran, ou y passe d'elle-même juste après, n'est ni mesurée ni rangée :
  elle reste en plein écran et sa place retenue est oubliée.
- `Super + J` passe la fenêtre en plein écran, puis la ramène à sa position précédente :
  dans sa zone si elle était rangée, à sa place et à sa taille d'avant si elle était libre.

**Séparateur** : `Super+Maj+K` / `M` déplacent le séparateur vertical le plus proche de la
zone de la fenêtre active, `Super+Maj+O` / `L` le séparateur horizontal le plus proche. S'il
n'y en a pas dans ce sens, rien ne se passe. Les fenêtres des zones concernées se
redimensionnent ensemble. Le séparateur n'a pas de limite fixe : il s'arrête quand une
fenêtre atteindrait sa taille minimale. `Super+U` uniformise les zones de l'écran : les
zones côte à côte prennent la même largeur, celles empilées la même hauteur (par exemple
trois colonnes à un tiers chacune).

**Animations** : les fenêtres que tillingz range ou redimensionne y vont progressivement,
en une demi-seconde environ. Quand un séparateur bouge, toute la grille de l'écran
s'affiche : une ligne lumineuse de 20 px, en dégradé, sur chaque séparateur ; celles qui
bougent suivent les fenêtres, puis toutes s'effacent. Elles sont violettes ; le réglage
`show-separators` (préférences, « Afficher les séparateurs ») les supprime toutes. Après un
raccourci de tillingz, ou une fenêtre lâchée à la souris avec `Super`, la grille de l'écran
de la fenêtre active reste affichée tant que `Super` est enfoncé : on voit les zones
changer au fil des raccourcis, et la grille s'efface quand on relâche `Super`. Quand la
fenêtre du dessus prend tout l'écran (maximisée ou en plein écran), la grille n'est pas
affichée. `Super+Y`
affiche la grille sans rien changer : par exemple, `Super+Y` puis, sans lâcher `Super`,
`Maj+P` pour voir quel séparateur on va retirer. Les
fenêtres cachées (autre espace de travail, réduites) sont placées directement, et rien
n'est animé si les animations de GNOME sont coupées.

**Espaces de travail** : chaque espace de travail a sa propre disposition, sur chaque écran.
Séparateurs, coupures et uniformisation ne changent que l'espace affiché. Un nouvel espace
reprend la disposition de celui où l'on est. Une fenêtre envoyée sur un autre espace y
prend la même zone, ou la plus proche si cette zone n'y existe pas. Une fenêtre présente
sur tous les espaces suit la disposition de l'espace affiché.

**Fenêtre trop grande pour sa zone** : si une application refuse d'être aussi petite que
sa zone (taille minimale qu'elle impose), toutes les zones de l'écran, sur cet espace de
travail, se réagencent pour que chacune de ses fenêtres tienne dans la sienne, en bougeant les séparateurs le moins
possible. Si l'écran n'y suffit pas, une fenêtre part sur un autre écran, dans une zone où
elle tient (vide de préférence) : de préférence celle qui vient d'arriver, sinon la plus
grande. Sans place nulle part, elle reste et déborde de sa zone. Cela vaut quelle que soit
la façon dont la zone est devenue trop petite : séparateur déplacé, fenêtre rangée au
clavier ou à la souris, rouverte par la mémoire, zone coupée en deux, fenêtre envoyée sur
un autre espace de travail. La taille minimale est retenue (voir Mémoire des fenêtres) : la fois suivante,
le séparateur s'arrête directement à la bonne place, et une fenêtre rangée dans une zone
trop petite l'agrandit avant même d'y être posée.

**Focus** : il passe à la fenêtre visible la plus proche dans la direction demandée, tous
écrans confondus. À égalité, la plus récemment utilisée gagne.

**Focus d'écran en écran** : `Super + Ctrl + Tab` donne le focus à l'écran suivant, de gauche à
droite, et revient au premier après le dernier ; `Super + Ctrl + Maj + Tab` va dans l'autre
sens. Sur l'écran d'un carrousel, le focus va à sa fenêtre de devant ; sur un écran à zones, à
la dernière fenêtre active de l'écran. Aucune fenêtre ne bouge, et un écran sans fenêtre est
sauté.

**Fenêtre lancée par un raccourci de GNOME** : une application lancée par un raccourci des
réglages du clavier de GNOME (dossier personnel `Super + E`, terminal `Ctrl + Alt + T`,
calculatrice, raccourcis personnels) l'est par `gsd-media-keys`, souvent sans jeton
d'activation : sous Wayland, GNOME peut alors lui refuser le focus (« … est prêt »), et dans un
carrousel elle restait cachée derrière la fenêtre de devant. La première fenêtre qui s'ouvre
dans les 10 s après un tel raccourci reçoit le focus, une fois rangée, sauf si vous l'avez
donné ailleurs entre-temps. Une fenêtre qui s'ouvre d'elle-même, sans raccourci, ne prend pas
le focus.

### Carrousel

Un mode pour un écran, qui y remplace les zones ; les autres écrans gardent les leurs. Il
est coupé par défaut, et s'active par `Super + C` ou dans les préférences.

- **Écran du carrousel** : réglage `carousel-monitor`, le connecteur de l'écran (`HDMI-2`,
  `DP-1`… ; liste dans les préférences). Vide (défaut) :
  l'écran paysage le plus à gauche. Un connecteur absent coupe le carrousel.
  ```sh
  gsettings --schemadir ~/.local/share/gnome-shell/extensions/tillingz@nzmonzmp.github.io/schemas \
    set org.gnome.shell.extensions.tillingz carousel-monitor 'HDMI-2'
  ```
- **D'un écran à l'autre** : une fenêtre envoyée sur l'écran du carrousel (raccourci de
  tillingz ou de GNOME, souris, mémoire des fenêtres) entre dans le cercle, devant. Une
  fenêtre qui en sort au clavier va dans une zone de l'écran voisin ; par le raccourci de
  GNOME `Super + Maj + ← / →`, dans la zone sous son centre ; à la souris, elle reste libre,
  sauf lâchée contre un bord.


- **Devant** : la fenêtre active de l'écran, de la largeur de l'écran portrait (1200 px pour
  un écran portrait de 1200 × 1920), centrée et posée en bas. Sa hauteur est 70 % de l'écran
  par défaut (réglable) : la place du dessus laisse voir le fond du cercle. Elle peut être
  agrandie (`carousel-front-scale`, 1 par défaut ; 1,4 = 40 % de plus en largeur et en
  hauteur) : la hauteur s'arrête là où les deux voisines restent visibles à moitié
  au-dessus d'elle.
- **Derrière** : les autres fenêtres de l'écran, plus petites, sur un cercle vu en
  perspective qui fuit vers le milieu du bord haut de l'écran : leurs centres décrivent une
  ellipse. Les deux voisines (la suivante à droite, la précédente à gauche) sont grandes :
  36 % de la largeur de l'écran par défaut (réglable, au moins un tiers), la moitié de leur
  hauteur au-dessus de la fenêtre de devant, un peu hors de l'écran sur les côtés. Plus haut
  et plus près du milieu, une intermédiaire de chaque côté, un peu derrière la voisine ; en
  haut au centre, contre le bord, la place du fond. Les places se remplissent dans cet
  ordre : avec 2 fenêtres, seule la voisine de droite ; avec 3, les deux voisines ; puis les
  intermédiaires, puis le fond. Elles restent vivantes : leur contenu se met à jour.
- **Six fenêtres au plus** sont dessinées. À partir de 7, la place du centre montre une
  fenêtre générique avec trois points translucides : elle tient lieu de toutes les autres.
  Le cercle tourne quand même par toutes les fenêtres, dans l'ordre : elles sortent de la
  fenêtre générique quand elles approchent. Un clic sur elle amène devant la première
  qu'elle contient.

| Action | Raccourci |
|---|---|
| La suivante passe devant | `Super + L` (↓) |
| La précédente passe devant | `Super + O` (↑) |
| Focus sur la fenêtre suivante / précédente du groupe de devant, puis la suivante / précédente passe devant | `Super + Tab` / `Super + Maj + Tab` |
| Plein écran ↔ cercle (fenêtre de devant) | `Super + J` |
| Sortir la fenêtre de devant (ou son groupe) vers l'écran voisin | `Super + K` (`Super + ←`) / `Super + M` (`Super + →`) |
| Faire entrer une fenêtre d'un autre écran | `Super + K` / `Super + M` vers l'écran du carrousel |
| Couper la zone de devant en gauche / droite (la suivante y entre) ; sur une fenêtre seule : jumeaux | `Super + I` |
| Couper la zone de devant en haut / bas (la suivante y entre) | `Super + U` |
| Retirer la séparation verticale / horizontale la plus proche | `Super + Maj + I` / `Super + Maj + U` (ou `Super + Maj + P`) |
| Déplacer un séparateur de la place de devant | `Super + Maj + K / M` (vertical), `Super + Maj + O / L` (horizontal) |
| Remonter la fenêtre de devant d'une place (échange avec la précédente) | `Super + P` |
| Activer / couper le carrousel | `Super + C` |

`Super + Tab` / `Super + Maj + Tab` visent le carrousel de l'écran qui a le focus, même
quand la fenêtre active n'est pas dans le cercle (une boîte de dialogue, une fenêtre en
plein écran d'application) : le focus reste sur cet écran. Quand plusieurs fenêtres
partagent la place de devant (un groupe, plein écran de `Super + J` compris), `Super + Tab`
donne d'abord le focus à la suivante du groupe, dans l'ordre de lecture (la fenêtre
principale, puis la pile de haut en bas), sans que rien ne bouge (hors découpage, la part
de la fenêtre active suit) ; après la dernière, le cercle tourne et le focus va à la première fenêtre de
ce qui passe devant. `Super + Maj + Tab` fait l'inverse (avant la première, le cercle tourne
en arrière, focus sur la dernière fenêtre). Une fenêtre seule : le cercle tourne, comme
`Super + L` / `Super + O`, qui font toujours tourner le groupe entier. Sur un écran à zones,
le focus passe à la fenêtre suivante (précédente) des zones de l'écran, dans l'ordre de
lecture, et boucle ; rien pour une fenêtre en plein écran ou libre. Sans fenêtre active,
c'est l'écran du pointeur qui compte.
`install.sh` les retire au changement d'application de GNOME, qui les a par défaut.

Ce sont les raccourcis habituels de tillingz, qui changent de sens sur cet écran sans
zones : ↑ ↓ font tourner le cercle, ← → passent d'un écran à l'autre. Aucun raccourci
d'application n'est pris : `Ctrl + Tab` reste aux onglets. En plein écran (`Super + J`, ou
une application en plein écran), `Super + O` / `Super + L` font aussi tourner. Le plein écran
de `Super + J` est propre à chaque fenêtre (ou paire de jumeaux) : la suivante arrive dans son
propre état, et une fenêtre qui revient devant reprend le sien. Il suit la fenêtre (ou son
groupe) quand elle change d'écran par `Super + K / ←` ou `Super + M / →` : plein écran de
l'autre carrousel, ou de l'écran à zones. Une application en plein écran (`F11`) le reste
aussi. Le bouton **agrandir** de la
barre de titre (ou un double-clic sur elle) fait comme `Super + J` : la fenêtre de devant passe
en plein écran, et **restaurer** la rend au cercle.

Cliquer une fenêtre du cercle la fait passer devant, mais rien ne l'exige : le clavier suffit.
Une fenêtre qui reçoit le focus autrement (`Alt + Tab`, le dock) passe aussi devant, et une
fenêtre qui s'ouvre sur cet écran arrive devant, juste après l'ancienne : `Super + O` y ramène.
Couper le carrousel rend toutes les fenêtres visibles, à leur place de devant.

La molette (et l'encodeur d'un clavier, qui envoie des événements de molette) agit sur la
fenêtre sous le pointeur. Avec le réglage `carousel-pointer-follows` (préférences, « Le
pointeur suit la fenêtre active »), le pointeur saute au centre de la fenêtre qui passe
devant, s'il était ailleurs sur l'écran du carrousel.

**Carrousel vertical** (écran portrait) : réglage `carousel-vertical-monitor`, le connecteur
de l'écran ; vide par défaut (l'écran garde ses zones). Il suit le même interrupteur que le
carrousel (`Super + C`).
```sh
gsettings --schemadir ~/.local/share/gnome-shell/extensions/tillingz@nzmonzmp.github.io/schemas \
  set org.gnome.shell.extensions.tillingz carousel-vertical-monitor 'DP-1'
```
- **Devant** : sur toute la largeur de l'écran, centrée en hauteur, à 80 % de la hauteur de la
  zone de travail par défaut (`carousel-vertical-front-height`, de 0,3 à 0,9 : assez pour une
  page A4 à 100 % dans un lecteur de PDF sur un écran de 1920 px à 90 ppp) ; les miniatures
  tiennent dans les 10 % de chaque côté.
- **Miniatures** : les précédentes au-dessus, les suivantes au-dessous (`Super + O` ↑,
  `Super + L` ↓), de plus en plus petites vers les bords ; la voisine dépasse de la moitié de
  sa hauteur. Trois étages de chaque côté quand la place le permet (sept fenêtres dessinées au
  plus, fenêtre générique à trois points au fond du bas à partir de 8) ; deux seulement quand
  la fenêtre de devant prend presque toute la hauteur, comme à 80 % (cinq fenêtres au plus,
  fenêtre générique à partir de 6).
- **Point de fuite** : un peu à droite du milieu (`carousel-vertical-vanish`, 0,1 de la largeur
  par défaut ; 0 au milieu, négatif à gauche) : plus une miniature est petite, plus elle s'en
  approche.
- **Bandeaux seulement** : dans la place de devant, les fenêtres d'un groupe sont des rangées
  sur toute la largeur, l'une au-dessus de l'autre, jamais côte à côte. `Super + I` y coupe en
  haut / bas, comme `Super + U` ; un groupe qui arrive de l'autre écran ou de la session
  d'avant avec des colonnes y devient une pile de rangées égales, dans l'ordre de lecture. La
  fenêtre active du groupe y prend 70 % de la hauteur (`focus-height`).
- Mêmes raccourcis et mêmes gestes que le carrousel (plein écran `Super + J`, jumeaux
  `Super + I` en bandeaux, clic, bouton agrandir). `Super + K / ←` et `Super + M / →` passent d'un
  carrousel à l'autre : la fenêtre entre, devant, dans le cercle de l'autre écran.

**Zones dans la place de devant** : elle se découpe comme un écran à zones, mais chaque
coupure y fait entrer une fenêtre. `Super + I` coupe la zone de la fenêtre active en gauche /
droite, `Super + U` en haut / bas : elle garde la gauche (ou le haut), et la suivante du cercle
qui est seule prend l'autre moitié. Sur une fenêtre seule, `Super + I` fait des **jumeaux**
côte à côte ; on peut continuer à couper, dans les deux sens, avec autant de fenêtres qu'il
en tient à leur taille minimale ; les zones côte à côte (ou l'une sous l'autre) se partagent
alors la place à parts égales. `Super + Maj + I` retire la séparation verticale la plus
proche de la zone active, `Super + Maj + U` l'horizontale : la zone active prend la place, et
les fenêtres de l'autre côté reviennent au cercle. Les séparateurs se déplacent au clavier
(`Super + Maj + O / K / L / M`) ou à la souris, en redimensionnant une fenêtre par ce bord.
`Super + Ctrl + O / K / L / M` échange la fenêtre active avec celle de la zone voisine dans
cette direction : les zones restent, les fenêtres changent de place. Il n'y a pas de raccourci
pour uniformiser les zones de la place de devant (`Super + U` y coupe).
`Super + K / ←` ou `Super + M / →` sur une fenêtre d'un groupe envoient **tout le groupe** sur
l'écran voisin. Entre un écran paysage et un écran portrait, il pivote : les séparations
verticales deviennent horizontales et l'inverse, aux mêmes proportions (la gauche passe en
haut). Dans un carrousel, il entre devant ; sur un écran à zones, la zone visée se découpe
comme le groupe, une fenêtre par zone.
Un groupe de fenêtres ainsi découpé est **un seul membre du cercle** : il tourne d'un bloc
(`Super + O` / `Super + L`) et, ailleurs dans le cercle, c'est une miniature du groupe entier ;
un clic sur elle le ramène devant. `Super + J` le met entier sur tout l'écran, et le rend. La
place du premier séparateur de jumeaux est retenue (`carousel-split-ratio`) pour les suivants ;
les groupes, eux, durent le temps de la session. Plusieurs groupes peuvent coexister.

**Découpages** (`shared-layouts`) : un groupe de **deux à quatre fenêtres** (jumeaux, groupe en
plein écran de `Super + J`) prend le découpage retenu pour son nombre de fenêtres et
l'orientation de son écran. Les fenêtres y vont dans l'ordre de lecture, la principale d'abord.

| Fenêtres | Écran paysage | Écran portrait (bandeaux seulement) |
|---|---|---|
| 2 | vertical 70 / 30 | 50 / 50 |
| 3 | vertical 60 / 40, la droite coupée 50 / 50 | 50 / 25 / 25, de haut en bas |
| 4 | vertical 70 / 30, la gauche coupée 70 / 30, la droite 50 / 50 | quatre quarts |

Déplacer un séparateur d'un tel groupe (souris, `Super + Maj + O / K / L / M`) retient la
nouvelle part pour ce nombre de fenêtres et cette orientation, dans dconf : elle revient à la
session suivante, et vaut pour les groupes suivants. Dans un groupe découpé, la fenêtre active
**ne grandit pas** (`focus-width`, `focus-height`) : le découpage l'emporte. Un groupe qui
change de nombre de fenêtres (`Super + I`, `Super + Maj + I`, fenêtre fermée) ou d'écran
(`Super + M`) prend le découpage de sa nouvelle forme. Au-delà de quatre fenêtres, ou si une
fenêtre n'y tient pas à sa taille minimale, l'espace partagé ci-dessous décide. Le bouton
« Rétablir » des préférences remet les défauts ; pour n'en avoir aucun :

```sh
gsettings --schemadir schemas set org.gnome.shell.extensions.tillingz shared-layouts '{}'
```

Chaque découpage est un arbre comme ceux de `layouts` (`{"split": "v", "ratio": 0.7, "a": {},
"b": {}}`), rangé par `landscape` ou `portrait`, puis par nombre de fenêtres (`"2"`, `"3"`,
`"4"`) ; un découpage avec des colonnes est ignoré dans le carrousel vertical. Les écrans à
zones ne sont pas concernés : leur arbre est réglé à la main.

**Espace partagé** (`prefer-rows`, vrai par défaut), pour un groupe sans découpage : les fenêtres gardent de
grandes largeurs (terminaux, pages). **Deux fenêtres** s'empilent l'une au-dessus de l'autre,
sur toute la largeur. **Trois et plus** : la fenêtre principale (la première du groupe, en
haut à gauche dans l'ordre de lecture) garde toute la hauteur à gauche, coupure verticale, et
les autres s'empilent à droite en bandeaux, séparés à l'horizontale. Les parts suivent le
focus : la colonne de la fenêtre active prend 60 % de la largeur (`focus-width`), le bandeau
actif de la pile 70 % de sa hauteur (`focus-height`). `Super + Ctrl + K / M` échange la
fenêtre active avec sa voisine de gauche ou de droite : c'est ainsi qu'une fenêtre de la pile
devient la principale ; `Super + Ctrl + O / L` échange dans la pile. `Super + I` ajoute la
fenêtre suivante du cercle dans les bandeaux (la pile, sous la fenêtre active si elle y est,
en haut sinon). Tout cela tant que chaque bandeau garde `prefer-rows-min-height` px (300 par
défaut : hauteur de la place du groupe divisée par le nombre de bandeaux) et que chaque
fenêtre y tient à sa taille minimale ; au-delà, l'arbre reste tel quel, et `Super + I`
coupe en gauche / droite. Un groupe en colonnes (restauré, venu de l'autre écran, ou mis en
plein écran par `Super + J`, où la place grandit) prend cette forme ; revenir du plein écran ne
la défait pas. Sur un écran 1920 × 1080 avec `carousel-front-scale` à 1,225, la place de
devant (848 px de haut) la tient jusqu'à trois fenêtres, le plein écran (1048 px) jusqu'à
quatre. Le carrousel vertical n'a que des bandeaux, quel que soit ce réglage ; les écrans à
zones ne sont pas concernés.

**Remonter ou descendre une fenêtre dans le cercle** : `Super + P` échange la fenêtre de devant
(ou son groupe) avec la précédente, à gauche dans le carrousel, au-dessus dans le carrousel
vertical ; `Super + Maj + P` avec la suivante. Elle reste devant ; répété, elle avance d'une
place à chaque fois. Sur un écran à zones, `Super + P` et `Super + Maj + P` gardent leur sens
(couper en haut / bas, retirer la coupure horizontale). D'autres touches s'ajoutent dans les
préférences (`carousel-swap-previous`, `carousel-swap-next`).

**Fenêtres trop grandes et plein écran.** Seule la fenêtre de devant est montrée telle
quelle ; les autres sont des aperçus vivants, réduits pour tenir entiers dans leur place,
centrés, quelles que soient leurs proportions. Une fenêtre dont la taille minimale dépasse
la place de devant y est agrandie juste à cette taille (centrée, posée en bas) ; plus
grande que l'écran, elle part du bord haut et dépasse le moins possible. Une fenêtre en
plein écran (jeu, vidéo, `F11`) prend sa place dans le cercle comme les autres : derrière,
c'est une **image fixe**, prise quand elle quitte le devant (en mémoire, jamais sur le
disque), et non un aperçu vivant ; devant, elle reste en plein écran, sans être
redimensionnée. `Super + O` / `Super + L` font tourner le cercle depuis elle, `Super + J` la
sort du plein écran à la place de devant (et l'y remet), `Super + ←` / `Super + M`
l'envoient en plein écran sur l'écran voisin. Un jeu qui refuse de quitter le plein écran
entre dans le cercle comme une fenêtre ordinaire si on le règle en mode fenêtré.

### Souris

La souris garde son comportement habituel : un clic donne le focus, et une fenêtre déplacée
à la souris redevient libre.

- **Glisser contre un bord** : lâchée à moins de 16 px d'un bord d'écran, une fenêtre est
  rangée dans une zone. Pendant tout le glissement, la grille de l'écran (les lignes des
  séparateurs) est affichée ; contre un bord, un aperçu montre en plus où ira la fenêtre.
  - bord gauche ou droit : la zone qui touche ce bord sous le pointeur ;
  - bord du haut : la zone du haut sous le pointeur, ou le plein écran si cette zone occupe
    toute la hauteur (écran coupé en gauche / droite) ;
  - bord du bas : la zone du bas sous le pointeur, sauf si elle occupe toute la hauteur.

  Le bord commun à deux écrans compte aussi. Comme le pointeur le traverse, il faut lâcher
  la fenêtre dans la bande de 16 px.
- **Redimensionner** une fenêtre rangée le long d'un séparateur déplace ce séparateur, et
  les fenêtres voisines suivent. Elles le font en direct, pendant le glissement, et la grille
  de l'écran reste affichée jusqu'au lâcher. Le séparateur s'arrête à la taille minimale des
  fenêtres voisines.

### Mémoire des fenêtres

Chaque application retient les zones où ses fenêtres ont été rangées, jusqu'à 8. Quand une
de ses fenêtres s'ouvre, y compris après une reconnexion, elle reprend une de ces zones :

- la première qu'aucune autre fenêtre ouverte de l'application n'occupe. Les fenêtres
  rouvertes ensemble, comme une session Firefox, retrouvent ainsi chacune la leur, dans
  l'ordre où l'application les rouvre ;
- si toutes sont occupées, la dernière zone utilisée par l'application.

Les zones de l'espace de travail où la fenêtre s'ouvre passent avant les autres. La fenêtre
reste sur cet espace : tillingz ne l'envoie pas sur un autre.

Une application jamais rangée garde le placement de GNOME. Fermer une fenêtre ne fait rien
oublier. La sortir de sa zone à la souris, ou la maximiser autrement, libère sa place.

Chaque application retient aussi sa **taille minimale**. Quand une fenêtre s'ouvre et que
tillingz ne la connaît pas encore, il la mesure (si la mémoire des fenêtres est activée) avant de montrer la fenêtre et de lui donner
le focus : la fenêtre reste invisible le temps de la mesure (environ 0,2 s, au plus 1,5 s
pour une application lente), puis apparaît à sa place. La taille est aussi apprise quand
une fenêtre refuse d'être plus petite que sa zone. Le séparateur, au clavier comme à la
souris, ne rend alors plus ses fenêtres visibles plus petites que cette taille (voir
Fenêtre trop grande pour sa zone). Si une
fenêtre accepte plus tard une taille plus petite (police du terminal réduite…), ou prend
une taille plus petite d'elle-même, la valeur retenue est effacée et réapprise au besoin.
Une fenêtre qui a déjà tenu dans une zone peut toujours y revenir : une application qui
ignore un moment les demandes de taille (Firefox qui reprend sa taille après avoir été
maximisé) n'est pas prise pour une application qui refuse.

tillingz retient l'application, la zone et la taille minimale, jamais le titre ni le
contenu des fenêtres (la restauration des carrousels garde seulement une empreinte des
titres).

### Règles de placement

Pour poser l'agencement de départ d'une session, des règles rangent les fenêtres qui
s'ouvrent au début de la session : jusqu'à ce que chaque règle ait servi une fois, et au plus
tard `placement-rules-window` secondes (120 par défaut) après le démarrage de GNOME Shell ;
un verrouillage d'écran ne les relance pas. Le journal dit laquelle des deux conditions les a
closes (`journalctl -o cat /usr/bin/gnome-shell | grep 'règles de placement'`). Elles
passent alors avant la mémoire des fenêtres. Une fenêtre ouverte plus tard suit la mémoire
des fenêtres, sans règle. Réglage `placement-rules` : une liste JSON, essayée dans l'ordre ;
la première qui vaut range la fenêtre.

```json
[
  {"app": "terminator", "title": "^Orgue$", "target": "carousel"},
  {"app": "firefox_firefox", "title": "Google (Agenda|Calendar)", "target": "carousel"},
  {"app": "firefox_firefox", "target": "DP-1/a"}
]
```

- `app` : id de l'application (avec ou sans `.desktop`) ou classe de la fenêtre, sans tenir
  compte de la casse ; `title` : expression régulière sur le titre ; au moins l'un des deux.
- `target` : `carousel`, ou `CONNECTEUR/zone` (zone : `a`, `b`, `ab`… ou `full` ; sans zone,
  celle sous la fenêtre). Une cible absente (écran débranché, carrousel coupé) laisse la
  mémoire des fenêtres décider.
- **Titre provisoire** : beaucoup d'applications posent d'abord un titre générique
  (« Mozilla Firefox ») avant celui de la page. Une fenêtre rangée sans règle à titre est
  suivie 20 s : si son titre correspond alors à une règle à titre, elle est rangée selon
  elle, une seule fois. Le suivi s'arrête dès que l'utilisateur la range lui-même : souris,
  raccourci de tillingz, ou changement d'écran (raccourci de GNOME compris).
- **Déplacements gardés** : une fenêtre envoyée sur l'autre écran par l'utilisateur n'est
  jamais ramenée par une règle, et la mémoire des fenêtres retient ce nouvel écran (le
  carrousel compris) : c'est là qu'elle se rouvrira hors de la fenêtre de temps des règles.
  Au login suivant, les règles repassent avant la mémoire.
- **Première fenêtre d'une application** : pendant ce début de session, la première fenêtre
  d'une application prend la règle sans titre et son titre n'est pas suivi ; seules les
  suivantes peuvent changer de place quand leur titre change. Ainsi le Firefox principal
  reste où sa règle le met, même si un onglet restauré porte le titre d'une autre règle.
  **Limite** : si Firefox restaure une session de plusieurs fenêtres, la première affichée
  peut être une fenêtre restaurée ; une autre fenêtre restaurée dont l'onglet actif correspond
  à une règle à titre (Google Agenda) ira à la place de cette règle.
- Deux fenêtres d'une même application se distinguent par leur titre : pour un terminal,
  un titre fixé à son lancement (Terminator : `-T`, que les titres posés par le shell ne
  remplacent pas).

### Restauration des carrousels

Réglage `carousel-restore` (vrai par défaut ; sans effet tant que le carrousel est coupé).
Pendant la session, tillingz écrit l'état des carrousels dans un fichier, deux secondes
après chaque changement : pour chaque fenêtre du cercle, son application (son fichier
`.desktop`), son carrousel et son écran, sa place dans le cercle, son plein écran de
`Super + J` ; pour chaque carrousel, la fenêtre de devant, les groupes de la place de devant
et leurs séparateurs, et celui qui avait le focus. À l'ouverture de la session suivante :

- **chaque application est relancée une fois**, même si elle avait plusieurs fenêtres, sauf :
  celles qui sont déjà lancées à l'ouverture de la session (un fichier de
  `~/.config/autostart` ou des dossiers `autostart` du système, reconnu par son id ou par le
  programme de sa commande) ; celles qui tournent déjà ; celles de `carousel-restore-exclude`
  (défaut `['steam']`, les jeux lancés par Steam) ; une fenêtre qui était en plein écran
  applicatif (un jeu) ; une application sans fichier `.desktop` ;
- **chaque fenêtre qui apparaît reprend sa place**, dans le bon carrousel, avant les règles
  de placement et la mémoire des fenêtres : une fenêtre de la même application, reconnue par
  son titre s'il est le même qu'avant, sinon dans l'ordre d'apparition. Une application qui
  pose d'abord un titre générique (Firefox) change de place quand son vrai titre arrive,
  dans les 20 s. Les groupes se refont quand leurs fenêtres sont revenues ; la fenêtre de
  devant reste devant pendant que les autres arrivent ;
- **l'attente dure au plus une minute** : une fenêtre qui ne revient pas est abandonnée, sans
  rien bloquer ; un groupe se refait avec celles qui sont là.

**Sous Wayland, seule l'application est relancée, jamais le contenu d'une fenêtre** : ni les
onglets, ni le document, ni le dossier ou la commande d'un terminal. C'est l'application qui
rouvre (ou non) ce qu'elle avait ; une fenêtre qu'elle ne rouvre pas n'est pas recréée. Un
terminal lancé à l'ouverture de session avec un titre fixé (`terminator -T Orgue`) retrouve sa
place ; un terminal ouvert à la main ne revient pas.

Après un verrouillage de l'écran, l'ordre des cercles, la fenêtre de devant et les groupes
sont repris de la même façon, sans rien relancer.

Le fichier : `$TILLINGZ_ETAT` s'il est défini (dans l'environnement de GNOME Shell), sinon
`~/.local/state/tillingz/etat.json`. Il garde les ids d'applications et une empreinte
(SHA-256 tronquée) des titres, jamais les titres eux-mêmes. Une fenêtre fermée y reste 30 s :
en fin de session, les fenêtres se ferment une à une avant l'arrêt du Shell, et l'état d'avant
reste entier. Un carrousel sans écran (écran débranché) garde son état d'avant. Le journal dit
ce qui est relancé ou non :
`journalctl -o cat /usr/bin/gnome-shell | grep restauration`.

### Zone active agrandie

Réglages `focus-width` (0,6 par défaut) et `focus-height` (0,7 par défaut) ; 0 coupe chacun.
La fenêtre qui a le focus prend 60 % de la **largeur** sur les séparateurs verticaux (zones
gauche / droite), et 70 % de la **hauteur** sur les séparateurs horizontaux (zones haut /
bas) ; les autres fenêtres se partagent le reste en gardant leurs proportions. Au changement de
focus, la répartition bascule, en direct :

- **une fenêtre seule** : rien ne change, elle a déjà tout l'écran ;
- **deux fenêtres côte à côte** : 60 % et 40 % de la largeur ; **l'une sur l'autre** : 70 % et
  30 % de la hauteur ;
- **trois colonnes ou plus** : la fenêtre active a 60 % de la largeur (chaque séparateur de son
  chemin lui donne la même part, pour que le total fasse 60 %), les autres se partagent 40 % ;
- **une grille 2 × 2** : 60 % de la largeur et 70 % de la hauteur, soit 42 % de la surface ;
- **le carrousel** : la fenêtre de devant seule garde sa place (`carousel-front-height`) ; un
  groupe de deux à quatre fenêtres garde son découpage (`shared-layouts`) ; dans un autre
  groupe de la place de devant, la même règle vaut sur la place du groupe : des jumeaux
  (`Super+I`) 60 % / 40 % de la largeur, deux fenêtres l'une sur l'autre (`Super+U`) 70 % /
  30 % de la hauteur ; le carrousel vertical n'a que des bandeaux, donc 70 % de la hauteur ;
- **une fenêtre flottante, maximisée ou en plein écran** (y compris `Super+J`) : elle n'est
  pas touchée, et lui donner le focus ne change rien aux zones, qui gardent la répartition de
  la dernière fenêtre rangée active.

Sans fenêtre active retenue sur l'écran (après un déverrouillage), c'est la fenêtre rangée la
plus récemment utilisée qui compte. Les tailles minimales des fenêtres passent avant. Un clic
sur une fenêtre lui donne aussi sa part, même dans une application qui commence un
déplacement dès la pression (Firefox). La disposition enregistrée n'est pas modifiée : à 0,
les coupures réglées à la main reviennent telles quelles. Pendant que l'option est active,
déplacer un séparateur entre le bord de l'écran et la zone active (clavier ou souris) règle la
part de son sens (`focus-width` ou `focus-height` est enregistré : 0,60 → 0,61…) ; les autres
séparateurs se règlent comme d'habitude. `Super + U` (uniformiser) agit sur les coupures
gardées, pas sur la part. Pour couper la fonction :

```sh
gsettings --schemadir schemas set org.gnome.shell.extensions.tillingz focus-width 0
gsettings --schemadir schemas set org.gnome.shell.extensions.tillingz focus-height 0
```

`focus-width` et `focus-height` remplacent `focus-ratio` (même part sur chaque séparateur, 0
par défaut), retirée le 2027-01-01 : une valeur déjà posée de `focus-ratio` n'est plus lue.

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
  défaut) ;
- **Coupure des écrans** : pour chaque écran, sens de la première coupure : automatique,
  gauche / droite ou haut / bas.
  Les fenêtres rangées sur cet écran sont replacées tout de suite ;
- **Carrousel** : l'activer, choisir son écran (automatique : l'écran paysage le plus à
  gauche), la hauteur et l'agrandissement de la fenêtre de devant, et la largeur des deux
  voisines ;
- **Carrousel** : aussi la restauration des carrousels à l'ouverture de la session
  (`carousel-restore`) et les applications jamais relancées (`carousel-restore-exclude`) ;
- **Carrousel vertical** : son écran (aucun par défaut), la hauteur de la fenêtre de devant et
  le décalage du point de fuite ;
- **Disposition** : aussi la zone active agrandie (`focus-width` 0,6 et `focus-height` 0,7 par
  défaut, 0 coupe chacune) ;
- **Mémoire des fenêtres** : activer ou couper la fonction, tout oublier ;
- **Règles de placement** : la liste JSON, vérifiée avant d'être enregistrée (sa durée,
  `placement-rules-window`, se règle en ligne de commande) ;
- **Dispositions mémorisées** : les zones de chaque écran sur chaque espace de travail, avec un retour à la disposition
  par défaut écran par écran ou pour tous ;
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
- Les dispositions suivent les espaces de travail par leur rang. Après une reconnexion,
  l'espace n° 3 reprend la disposition qu'avait l'espace n° 3, même si ce n'est plus le
  même travail. Les places mémorisées des fenêtres retiennent aussi ce rang.
- **Restauration des carrousels** : seules les applications sont relancées, pas le contenu
  de leurs fenêtres (Wayland). Deux fenêtres d'une même application au même titre (ou sans
  titre reconnaissable) reprennent les places dans l'ordre où elles s'ouvrent, et peuvent
  s'échanger. Seules les fenêtres de l'espace de travail actif retrouvent leur place. Une
  fermeture de session qui dure plus de 30 s après la fermeture des fenêtres peut en perdre
  dans l'état.
- Une zone se coupe toujours en deux : trois colonnes égales demandent d'ajuster un
  séparateur à la main.

## Développement

Le fonctionnement détaillé, les choix de conception et la méthode pour tester l'extension
dans un GNOME Shell sans écran, sans toucher à la session en cours, sont dans
[DESIGN.md](DESIGN.md).

| Fichier | Rôle |
|---|---|
| `metadata.json`, `extension.js` | l'extension (module ESM, GNOME 46 à 50) |
| `carousel.js` | les carrousels (paysage et vertical) |
| `carousel-geometry.js` | leur géométrie, sans GNOME (`gjs -m tests/carousel-geometry.js`) |
| `restore.js` | la restauration des carrousels (état écrit, applications relancées, fenêtres remises) |
| `restore-state.js` | l'état gardé et sa fusion, sans GNOME (`gjs -m tests/restore-state.js`) |
| `zone-tree.js` | l'arbre des zones, pour les écrans et la place de devant, sans GNOME (`gjs -m tests/zone-tree.js`) |
| `prefs.js` | fenêtre de préférences (libadwaita) |
| `schemas/…gschema.xml` | réglages et raccourcis |
| `install.sh`, `uninstall.sh` | installation, raccourcis en conflit, restauration |

## Licence

- **Code** (`extension.js`, `carousel.js`, `carousel-geometry.js`, `zone-tree.js`, `prefs.js`, `schemas/`, `install.sh`, `uninstall.sh`,
  `metadata.json`) : [GNU GPL version 2 ou ultérieure](LICENSE) (`GPL-2.0-or-later`), comme
  GNOME Shell.
- **Documentation** (`README.md`, `DESIGN.md`) : [Creative Commons Attribution - Partage dans
  les mêmes conditions 4.0 International](LICENSE-DOCS) (`CC-BY-SA-4.0`).

© 2026 nzmonzmp
