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

// Super+Tab (`step` 1) / Super+Maj+Tab (-1) : fenêtre qui reçoit le focus.
// `units` : les membres du cercle (ringUnits), chacun dans l'ordre de
// lecture de son espace ; `front` : la fenêtre active. Dans un espace à
// plusieurs fenêtres, le focus passe à la suivante (précédente) ; après la
// dernière (avant la première), au membre voisin du cercle, sur sa première
// (dernière) fenêtre. Un seul membre : le focus boucle dans son espace.
// Renvoie {win, rotate} (rotate vrai si le cercle tourne), ou null si rien
// ne change (fenêtre seule, ou absente).
export function cycleTarget(units, front, step) {
    const i = units.findIndex(u => u.includes(front));
    if (i < 0)
        return null;
    const unit = units[i];
    const k = unit.indexOf(front) + step;
    if (k >= 0 && k < unit.length)
        return {win: unit[k], rotate: false};
    const n = units.length;
    const next = units[((i + step) % n + n) % n];
    const win = step > 0 ? next[0] : next[next.length - 1];
    return win === front ? null : {win, rotate: next !== unit};
}

// Échange de places dans le cercle (Super+P / Super+Maj+P) : dans
// l'ordre `order` (toutes les fenêtres du carrousel), les fenêtres du membre
// `unit` passent juste avant (`before` vrai) ou juste après celles du membre
// `ref`. Le cercle étant refermé sur lui-même, cela échange `unit` avec sa
// voisine `ref`, y compris du premier au dernier. Renvoie un nouvel ordre.
export function moveUnit(order, unit, ref, before) {
    if (unit === ref || unit.some(w => ref.includes(w)))
        return [...order];
    const out = order.filter(w => !unit.includes(w));
    const at = out.map((w, i) => ref.includes(w) ? i : -1).filter(i => i >= 0);
    if (!at.length)
        return [...order];
    out.splice(before ? Math.min(...at) : Math.max(...at) + 1, 0,
        ...order.filter(w => unit.includes(w)));
    return out;
}

// Carrousel vertical (écran portrait) : la fenêtre de devant sur toute la
// largeur, centrée en hauteur ; au-dessus et au-dessous, des miniatures
// comme celles du carrousel horizontal, de plus en plus petites vers les
// bords, qui fuient vers un point légèrement à droite du milieu.
// - wa : zone de travail de l'écran ;
// - heightRatio : hauteur de la fenêtre de devant, en part de la zone de
//   travail (de 0,3 à 0,9) ;
// - n : nombre de fenêtres ;
// - vanishShift : décalage du point de fuite vers la droite, en part de la
//   largeur de l'écran (de -0,5 à 0,5 ; 0 : au milieu).
// Trois étages de chaque côté : voisine (la moitié de sa hauteur dépasse de
// la fenêtre de devant), intermédiaire, fond (contre le bord de l'écran) ;
// deux (voisine, fond) quand la place manque (VERT_MIN_SCALE).
// Chaque étage dépasse du précédent de VERT_VISIBLE de sa hauteur. Les
// suivantes sont au-dessous (Super+L, ↓), les précédentes au-dessus
// (Super+O, ↑). En perspective, le centre d'une miniature d'échelle s est
// en x = fuite + (milieu - fuite) × s : plus elle est petite, plus elle
// approche le point de fuite.
// Renvoie {front, vanish, slots, more}, comme carouselGeometry : slots[k - 1]
// pour la k-ième suivante ; more, à partir de 8 fenêtres (6 sur deux
// étages), la fenêtre générique à la place du fond du bas, qui tient lieu
// des fenêtres cachées à partir de k = first : {rect, scale, first, count}.
const VERT_RATIO = 0.62; // échelle d'un étage par rapport au précédent
const VERT_VISIBLE = 0.7; // part de sa hauteur qu'un étage montre au-delà du précédent
const VERT_MAX_SCALE = 0.6; // échelle maximale des voisines
const VERT_MIN_SCALE = 0.15; // en dessous, deux étages de chaque côté au lieu de trois
export function verticalGeometry(wa, heightRatio, n, vanishShift = 0) {
    const fw = wa.width;
    const fh = Math.round(clamp(heightRatio, 0.3, 0.9) * wa.height);
    const front = {x: wa.x, y: wa.y + Math.round((wa.height - fh) / 2), width: fw, height: fh};
    const vanish = {
        x: wa.x + wa.width * (0.5 + clamp(vanishShift, -0.5, 0.5)),
        y: front.y + fh / 2,
    };
    // Place d'un côté : la moitié de la voisine, puis les étages suivants,
    // VERT_VISIBLE de leur hauteur chacun. Trois étages de chaque côté,
    // ou deux seulement si trois y seraient trop petits (voisine sous
    // VERT_MIN_SCALE, quand la fenêtre de devant prend presque toute la
    // hauteur) : moins de miniatures, mais plus grandes.
    const room = Math.min(front.y - wa.y, wa.y + wa.height - front.y - fh);
    const fit = tiers => {
        const rs = [1, VERT_RATIO, VERT_RATIO * VERT_RATIO].slice(0, tiers);
        const s1 = Math.min(VERT_MAX_SCALE,
            room / (fh * (0.5 + VERT_VISIBLE * rs.slice(1).reduce((a, b) => a + b, 0))));
        return rs.map(r => s1 * r);
    };
    let scales = fit(3);
    if (scales[0] < VERT_MIN_SCALE)
        scales = fit(2);
    const tiers = scales.length;
    // Bord extérieur de chaque étage, compté depuis le bord de devant.
    const edges = [];
    let reach = fh * scales[0] / 2;
    edges.push(reach);
    for (const s of scales.slice(1)) {
        reach += VERT_VISIBLE * fh * s;
        edges.push(reach);
    }
    const midX = wa.x + wa.width / 2;
    const place = (k, side, tier) => {
        const s = scales[tier];
        const w = fw * s, h = fh * s;
        const cx = vanish.x + (midX - vanish.x) * s;
        const outer = side > 0 ? front.y + fh + edges[tier] : front.y - edges[tier];
        const y = side > 0 ? outer - h : outer;
        return {k, side, phi: tier, scale: s, rect: {x: cx - w / 2, y, width: w, height: h}};
    };

    const m = Math.max(0, n - 1);
    const slots = new Array(m).fill(null);
    const set = (k, slot) => {
        slots[k - 1] = slot;
    };
    // Ordre de remplissage : voisines, intermédiaires, fonds ; le dessous
    // d'abord (les suivantes). Le fond du bas devient la fenêtre générique
    // quand les fenêtres ne tiennent plus toutes.
    const cap = 2 * tiers; // miniatures dessinées au plus
    const last = tiers - 1; // étage du fond
    if (m >= 1)
        set(1, place(1, 1, 0));
    if (m >= 2)
        set(m, place(m, -1, 0));
    if (tiers === 3) {
        if (m >= 3)
            set(2, place(2, 1, 1));
        if (m >= 4)
            set(m - 1, place(m - 1, -1, 1));
    }
    let more = null;
    if (m >= cap)
        set(m - last, place(m - last, -1, last));
    if (m === cap - 1 || m === cap) {
        set(last + 1, place(last + 1, 1, last));
    } else if (m > cap) {
        const c = place(last + 1, 1, last);
        more = {rect: c.rect, scale: c.scale, first: last + 1, count: m - 2 * last - 1};
    }
    return {front, vanish, slots, more};
}
