// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// Géométrie du carrousel, sans dépendance à GNOME : testable seule
// (`gjs -m tests/carousel-geometry.js`). Voir DESIGN.md, « Carrousel ».

// Angle, sur le cercle, des deux intermédiaires (0 : devant, π : au fond).
const INTER_ANGLE = 140 * Math.PI / 180;
// Largeur des intermédiaires et de la place du fond, en part de la largeur
// de l'écran.
const INTER_WIDTH = 0.16;
const BACK_WIDTH = 0.12;
// Écart minimal (px) entre une intermédiaire et la voisine de son côté,
// avant le décalage ci-dessous.
const INTER_GAP = 12;
// Les intermédiaires sont ensuite décalées vers l'extérieur d'une part de
// leur largeur : elles passent un peu derrière les voisines, et le cercle
// s'élargit en haut.
const INTER_OUT = 0.25;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Géométrie du carrousel, sans dépendance à GNOME (testable seule).
// - wa : zone de travail de l'écran {x, y, width, height} ;
// - frontWidth : largeur voulue de la fenêtre de devant (celle de l'écran
//   portrait) ;
// - heightRatio : hauteur de la fenêtre de devant, en part de la zone de
//   travail ; elle est posée en bas ;
// - neighborWidth : largeur des deux voisines, en part de la largeur de
//   l'écran (au moins un tiers) ;
// - n : nombre de fenêtres ;
// - frontScale : agrandissement de la fenêtre de devant (1 par défaut), en
//   largeur et en hauteur, borné à la zone de travail. En hauteur, il
//   s'arrête là où les voisines ne se verraient plus à moitié au-dessus
//   d'elle : la hauteur réglée (heightRatio) n'est jamais réduite, mais
//   l'agrandissement ne la porte pas plus haut que wa.height / (1 + s1 / 2),
//   s1 étant l'échelle des voisines.
// Six places au plus, dont les centres sont sur une ellipse : devant (en
// bas), deux voisines, deux intermédiaires et, en haut au centre sous le
// point de fuite, la place du fond.
// Renvoie {front, vanish, slots, more} :
// - slots[k - 1] est la place de la k-ième fenêtre après celle de devant,
//   dans l'ordre du cercle ({k, side, phi, scale, rect}), ou null si elle
//   n'est pas dessinée. Les suivantes (k = 1, 2) partent à droite, les
//   précédentes à gauche (k = n - 1 est la voisine de gauche) ;
// - more : à partir de 7 fenêtres, la fenêtre générique du centre, qui
//   tient lieu des fenêtres k = 3 à n - 3 : {rect, scale, first: 3, count}.
export function carouselGeometry(wa, frontWidth, heightRatio, neighborWidth, n, frontScale = 1) {
    const scale = Math.max(1, frontScale);
    const fw = Math.round(Math.min(frontWidth * scale, wa.width));
    // Échelle des voisines (au moins un tiers de la largeur de l'écran).
    const s1 = Math.min(1, Math.max(1 / 3, neighborWidth) * wa.width / fw);
    const baseH = clamp(heightRatio, 0.3, 1) * wa.height;
    const fh = Math.round(scale > 1
        ? Math.max(baseH, Math.min(baseH * scale, Math.floor(wa.height / (1 + s1 / 2))))
        : baseH);
    const front = {
        x: Math.round(wa.x + (wa.width - fw) / 2),
        y: wa.y + wa.height - fh,
        width: fw,
        height: fh,
    };
    // Point de fuite : milieu du bord haut de la zone de travail.
    const vanish = {x: wa.x + wa.width / 2, y: wa.y};
    // Échelles, de devant vers le fond : voisines (s1, plus haut),
    // intermédiaires, place du fond.
    const s2 = Math.min(s1, INTER_WIDTH * wa.width / fw);
    const sB = Math.min(s2, BACK_WIDTH * wa.width / fw);
    // Le cercle vu en perspective est une ellipse : les centres des six
    // places sont dessus. En bas (angle 0), le centre de la fenêtre de
    // devant ; en haut (angle π), celui de la place du fond, qui touche le
    // bord haut, sous le point de fuite.
    const c0y = front.y + fh / 2;
    const topY = wa.y + fh * sB / 2;
    const ey = (c0y + topY) / 2;
    const b = Math.max(1, (c0y - topY) / 2);
    // Voisines : à l'angle où leur centre est à la hauteur du haut de la
    // fenêtre de devant ; la moitié de leur hauteur se voit au-dessus d'elle.
    const phi1 = Math.acos(clamp((front.y - ey) / b, -1, 1));
    const phi2 = Math.max(phi1, INTER_ANGLE);
    // En perspective, l'écart horizontal au milieu diminue avec l'échelle :
    // x = milieu ± a × sin φ × s / s1. La demi-largeur a est juste assez
    // grande pour que les intermédiaires, plus haut et plus près du milieu,
    // ne passent pas derrière les voisines ; les voisines sortent alors un
    // peu de l'écran sur les côtés.
    const hn = fw * s1 / 2, hi = fw * s2 / 2;
    const spread = Math.sin(phi1) - Math.sin(phi2) * s2 / s1;
    const a = spread > 0.05
        ? (hn + hi + INTER_GAP) / spread
        : (wa.width / 2 - hn) / Math.max(0.1, Math.sin(phi1));
    const onCircle = (k, side, phi, sc, out = 0) => {
        const cx = vanish.x + side * (a * Math.sin(phi) * sc / s1 + out * fw * sc);
        const cy = ey + b * Math.cos(phi);
        return {
            k, side, phi, scale: sc,
            rect: {x: cx - fw * sc / 2, y: cy - fh * sc / 2, width: fw * sc, height: fh * sc},
        };
    };

    const m = Math.max(0, n - 1);
    const slots = new Array(m).fill(null);
    const set = (k, slot) => {
        slots[k - 1] = slot;
    };
    if (m >= 1)
        set(1, onCircle(1, 1, phi1, s1));
    if (m >= 2)
        set(m, onCircle(m, -1, phi1, s1));
    if (m >= 3)
        set(2, onCircle(2, 1, phi2, s2, INTER_OUT));
    if (m >= 4)
        set(m - 1, onCircle(m - 1, -1, phi2, s2, INTER_OUT));
    let more = null;
    if (m === 5) {
        set(3, onCircle(3, 0, Math.PI, sB));
    } else if (m > 5) {
        const c = onCircle(3, 0, Math.PI, sB);
        more = {rect: c.rect, scale: c.scale, first: 3, count: m - 4};
    }
    return {front, vanish, slots, more};
}

// Jumeaux du carrousel : deux fenêtres côte à côte dans le rectangle `wa`
// (la place de devant), de part et d'autre d'un séparateur vertical placé à
// `ratio` de la largeur (borné de 0,1 à 0,9). `gap` comme pour les zones :
// entier contre le bord du rectangle, moitié de chaque côté du
// séparateur. Renvoie {left, right, cut}, cut étant l'abscisse du séparateur.
export function splitGeometry(wa, ratio, gap = 0) {
    const g = Math.max(0, gap);
    const cut = Math.round(wa.x + wa.width * clamp(ratio, 0.1, 0.9));
    const y = wa.y + g, height = wa.height - 2 * g;
    return {
        cut,
        left: {x: wa.x + g, y, width: cut - Math.floor(g / 2) - wa.x - g, height},
        right: {x: cut + Math.ceil(g / 2), y,
            width: wa.x + wa.width - g - cut - Math.ceil(g / 2), height},
    };
}

// Part du séparateur déduite d'un cadre redimensionné à la souris :
// fenêtre de gauche (`side` 0) dont le bord droit a bougé, ou de droite
// (`side` 1) dont le bord gauche a bougé. null si ce n'est pas le bord du
// séparateur qui a bougé (fenêtre déplacée, ou redimensionnée par un autre
// bord). Arrondie au millième, bornée de 0,1 à 0,9.
export function splitRatioFrom(wa, gap, side, placed, frame) {
    const g = Math.max(0, gap);
    const near = (a, b) => Math.abs(a - b) <= 1;
    if (near(frame.width, placed.width))
        return null;
    let cut;
    if (side === 0 && near(frame.x, placed.x))
        cut = frame.x + frame.width + Math.floor(g / 2);
    else if (side === 1 && near(frame.x + frame.width, placed.x + placed.width))
        cut = frame.x - Math.ceil(g / 2);
    else
        return null;
    return Math.round(clamp((cut - wa.x) / wa.width, 0.1, 0.9) * 1000) / 1000;
}

// Membres du cercle : les fenêtres `members` dans l'ordre du cercle, des
// jumeaux (`twins`, paires [gauche, droite]) regroupés en un seul membre,
// à la place du premier des deux, dans l'ordre de la paire. Une paire dont
// une fenêtre manque n'est pas regroupée. Renvoie un tableau de tableaux.
export function ringUnits(members, twins = []) {
    const units = [];
    const done = new Set();
    for (const w of members) {
        if (done.has(w))
            continue;
        const pair = twins.find(p => p.includes(w) && p.every(x => members.includes(x)));
        const unit = pair ? [...pair] : [w];
        unit.forEach(x => done.add(x));
        units.push(unit);
    }
    return units;
}
