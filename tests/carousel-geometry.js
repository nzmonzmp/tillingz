// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// Tests de la géométrie du carrousel, sans GNOME Shell :
//   gjs -m tests/carousel-geometry.js
// Écran paysage 1920 × 1080, écran portrait de 1200 px de large, réglages
// par défaut (hauteur 0,7, voisines 0,36). Sortie non nulle à la première
// erreur.

import System from 'system';

import {carouselGeometry, cycleTarget, moveUnit, ringUnits, verticalGeometry} from '../carousel-geometry.js';
import {dragSeparators, groupRects} from '../zone-tree.js';

// Jumeaux : un groupe de deux zones, coupure verticale à `ratio`.
const twins = (area, ratio, gap = 0) => {
    const [left, right] = groupRects({split: 'v', ratio, a: {}, b: {}}, ['a', 'b'], area, gap);
    return {left, right};
};

const wa = {x: 0, y: 0, width: 1920, height: 1080};
let failed = 0;
const check = (name, ok, got) => {
    if (!ok) {
        failed++;
        printerr(`ÉCHEC ${name} : ${JSON.stringify(got)}`);
    } else {
        print(`ok   ${name}`);
    }
};
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;
const rect = r => ({x: Math.round(r.x), y: Math.round(r.y),
    width: Math.round(r.width), height: Math.round(r.height)});

// Sans agrandissement : la géométrie d'avant (critère 1 de DESIGN.md).
{
    const g = carouselGeometry(wa, 1200, 0.7, 0.36, 9);
    const g1 = carouselGeometry(wa, 1200, 0.7, 0.36, 9, 1);
    check('défaut = agrandissement 1', JSON.stringify(g) === JSON.stringify(g1), g1.front);
    check('devant 1200 × 756, centrée, en bas',
        g.front.width === 1200 && g.front.height === 756 && g.front.x === 360 &&
        g.front.y === 324, g.front);
    const n = rect(g.slots[0].rect);
    check('voisine de droite 691 px, moitié au-dessus',
        near(n.width, 691) && near(n.y + n.height / 2, g.front.y), n);
    check('fenêtre générique 230 px, en haut', near(g.more.rect.width, 230) &&
        near(g.more.rect.y, 0), rect(g.more.rect));
}

// Agrandissement 1,4 : largeur × 1,4 ; hauteur agrandie, mais arrêtée là où
// les voisines restent visibles à moitié au-dessus de la fenêtre de devant.
{
    const g = carouselGeometry(wa, 1200, 0.7, 0.36, 9, 1.4);
    const f = g.front;
    check('devant 1680 px de large, centrée, en bas',
        f.width === 1680 && f.x === 120 && f.y + f.height === 1080, f);
    check('devant plus haute qu\'à 1, moins que × 1,4 (895 px)',
        f.height > 756 && f.height < 756 * 1.4 && near(f.height, 895), f);
    for (const k of [1, 8]) {
        const n = rect(g.slots[k - 1].rect);
        check(`voisine ${k} : 691 px, centre au haut de devant, tout entière dans l'écran en hauteur`,
            near(n.width, 691) && near(n.y + n.height / 2, f.y) && n.y >= 0, n);
        check(`voisine ${k} : dépasse sur le côté de la fenêtre de devant`,
            k === 1 ? n.x + n.width > f.x + f.width : n.x < f.x, n);
    }
    for (const k of [2, 7]) {
        const r = rect(g.slots[k - 1].rect);
        check(`intermédiaire ${k} : plus de la moitié au-dessus de devant`,
            f.y - r.y > r.height / 2, r);
    }
    const m = rect(g.more.rect);
    check('fenêtre générique entièrement au-dessus de devant', m.y >= 0 &&
        m.y + m.height <= f.y, m);
}

// Bornes : jamais plus large que l'écran ; une hauteur réglée plus grande que
// la borne n'est pas réduite ; un agrandissement sous 1 est ignoré.
{
    const g = carouselGeometry(wa, 1200, 0.7, 0.36, 3, 2);
    check('agrandissement 2 : largeur de l\'écran', g.front.width === 1920 && g.front.x === 0,
        g.front);
    const full = carouselGeometry(wa, 1200, 1, 0.36, 3, 1.4);
    check('hauteur réglée à 1 gardée', full.front.height === 1080, full.front);
    const small = carouselGeometry(wa, 1200, 0.7, 0.36, 3, 0.5);
    check('agrandissement sous 1 ignoré', small.front.width === 1200 &&
        small.front.height === 756, small.front);
}

// Jumeaux (groupe de deux zones) : séparateur vertical à `ratio`, `gap`
// comme les zones ; mêmes cadres que l'ancienne splitGeometry.
{
    const s = twins(wa, 0.5);
    check('deux moitiés sans espace', JSON.stringify(s.left) ===
        JSON.stringify({x: 0, y: 0, width: 960, height: 1080}) &&
        JSON.stringify(s.right) === JSON.stringify({x: 960, y: 0, width: 960, height: 1080}), s);
    const g = twins({x: 100, y: 30, width: 1920, height: 1050}, 0.6, 10);
    check('espace : 10 au bord, 5 + 5 au séparateur',
        g.left.x === 110 && g.left.x + g.left.width === 1247 &&
        g.right.x === 1257 && g.right.x + g.right.width === 2010 && g.left.y === 40 &&
        g.left.height === 1030, g);
    // Redimensionnement à la souris par le bord du séparateur.
    const L = s.left, R = s.right;
    const drag = (path, placed, frame) => {
        const t = {split: 'v', ratio: 0.5, a: {}, b: {}};
        return dragSeparators(t, path, wa, 0, placed, frame, 1) ? t.ratio : null;
    };
    check('gauche élargie à droite : le séparateur suit',
        drag('a', L, {...L, width: 1152}) === 0.6, null);
    check('droite élargie à gauche : le séparateur suit',
        drag('b', R, {...R, x: 768, width: 1152}) === 0.4, null);
    check('gauche redimensionnée par son bord gauche : rien',
        drag('a', L, {...L, x: 100, width: 860}) === null, null);
}

// Jumeaux : un seul membre du cercle, à la place du premier des deux.
{
    const j = u => u.map(x => x.join('+')).join(' ');
    check('sans jumeaux : une fenêtre par membre',
        j(ringUnits(['a', 'b', 'c'])) === 'a b c', ringUnits(['a', 'b', 'c']));
    check('jumeaux b+c regroupés', j(ringUnits(['a', 'b', 'c', 'd'], [['b', 'c']])) === 'a b+c d',
        ringUnits(['a', 'b', 'c', 'd'], [['b', 'c']]));
    check('ordre de la paire gardé (gauche, droite)',
        j(ringUnits(['a', 'c', 'b'], [['b', 'c']])) === 'a b+c', null);
    check('deux paires', j(ringUnits(['a', 'b', 'c', 'd', 'e'], [['a', 'b'], ['d', 'e']])) ===
        'a+b c d+e', null);
    check('paire incomplète non regroupée (autre espace de travail)',
        j(ringUnits(['a', 'b'], [['b', 'z']])) === 'a b', null);
    // Les jumeaux dans la place de devant agrandie (1680 × 895, en bas).
    const g = carouselGeometry(wa, 1200, 0.7, 0.36, 4, 1.4);
    const t = twins(g.front, 0.5);
    check('jumeaux dans la place de devant : 840 + 840 × 895',
        t.left.x === 120 && t.left.width === 840 && t.right.x === 960 &&
        t.right.x + t.right.width === 1800 && t.left.y === g.front.y && t.left.height === 895, t);
}

// Échange de places (Super+Ctrl+O / Super+Ctrl+L) : la fenêtre de devant
// (ou son groupe) passe avant la précédente, ou après la suivante.
{
    const o = ['a', 'b', 'c', 'd', 'e'];
    check('c remonte : a c b d e', moveUnit(o, ['c'], ['b'], true).join(' ') === 'a c b d e',
        moveUnit(o, ['c'], ['b'], true));
    check('c descend : a b d c e', moveUnit(o, ['c'], ['d'], false).join(' ') === 'a b d c e',
        moveUnit(o, ['c'], ['d'], false));
    // Cercle refermé : a remonte après e (sa précédente) ; vu du cercle, a
    // est entre d et e.
    check('a remonte au bout du cercle : b c d a e',
        moveUnit(o, ['a'], ['e'], true).join(' ') === 'b c d a e', moveUnit(o, ['a'], ['e'], true));
    check('un groupe remonte d\'un bloc : a c+d b e',
        moveUnit(o, ['c', 'd'], ['b'], true).join(' ') === 'a c d b e', null);
    check('échange avec un groupe : c passe avant a+b',
        moveUnit(o, ['c'], ['a', 'b'], true).join(' ') === 'c a b d e', null);
    check('une fenêtre hors du cercle (autre espace) garde sa place',
        moveUnit(['a', 'x', 'b', 'c'], ['c'], ['b'], true).join(' ') === 'a x c b', null);
}

// Carrousel vertical : écran portrait 1200 × 1920 à droite de l'écran
// paysage, réglages par défaut (hauteur 0,5, point de fuite à +0,1).
{
    const pa = {x: 1920, y: 0, width: 1200, height: 1920};
    const g = verticalGeometry(pa, 0.5, 10, 0.1);
    const f = g.front;
    check('vertical : devant sur toute la largeur, 1200 × 960, centrée en hauteur',
        f.x === 1920 && f.width === 1200 && f.height === 960 && f.y === 480, f);
    check('vertical : point de fuite à droite du milieu (2640, 960)',
        near(g.vanish.x, 2640) && near(g.vanish.y, 960), g.vanish);
    const below = rect(g.slots[0].rect), above = rect(g.slots[8].rect);
    check('vertical : la suivante au-dessous, moitié visible sous devant',
        near(below.y + below.height / 2, f.y + f.height) && below.width < 1200 * 0.6, below);
    check('vertical : la précédente au-dessus, moitié visible au-dessus de devant',
        near(above.y + above.height / 2, f.y) && near(above.width, below.width), above);
    const cxs = [0, 1].map(k => g.slots[k].rect.x + g.slots[k].rect.width / 2);
    check('vertical : les miniatures approchent le point de fuite (vers la droite)',
        cxs[0] > 2520 && cxs[1] > cxs[0] && cxs[1] < 2640, cxs);
    const inter = rect(g.slots[1].rect);
    check('vertical : l\'intermédiaire du dessous, plus petite, plus bas, dépasse de la voisine',
        inter.width < below.width && inter.y + inter.height > below.y + below.height, inter);
    check('vertical : fenêtre générique au fond du bas, contre le bord',
        g.more && g.more.first === 3 && g.more.count === 4 &&
        near(g.more.rect.y + g.more.rect.height, 1920), g.more);
    const top = rect(g.slots[6].rect);
    check('vertical : fond du haut contre le bord haut', near(top.y, 0) && near(top.width, g.more.rect.width), top);
    const drawn = n => verticalGeometry(pa, 0.5, n, 0.1).slots
        .map((sl, i) => sl ? i + 1 : 0).filter(Boolean).join(',');
    check('vertical : 2 fenêtres, la suivante au-dessous', drawn(2) === '1', drawn(2));
    check('vertical : 3, les deux voisines', drawn(3) === '1,2', drawn(3));
    check('vertical : 6, cinq miniatures dont le fond du bas', drawn(6) === '1,2,3,4,5', drawn(6));
    check('vertical : 7, six miniatures sans fenêtre générique',
        drawn(7) === '1,2,3,4,5,6' && !verticalGeometry(pa, 0.5, 7, 0.1).more, drawn(7));
    check('vertical : 8, fenêtre générique pour 3 et 4', drawn(8) === '1,2,5,6,7', drawn(8));
    const c = verticalGeometry(pa, 0.5, 4, 0);
    check('vertical : décalage 0, miniatures centrées',
        near(c.slots[0].rect.x + c.slots[0].rect.width / 2, 2520), c.slots[0].rect);
    // Défaut depuis le 2027-01-01 : 70 % de la hauteur (zone de travail
    // 1200 × 1888 sous la barre du haut). Les trois étages tiennent dans les
    // 283 px de chaque côté, et chacun reste visible.
    const wa7 = {x: 1920, y: 32, width: 1200, height: 1888};
    const d7 = verticalGeometry(wa7, 0.7, 9, 0.1);
    check('vertical 0,7 : devant 1200 × 1322, centrée', d7.front.height === 1322 &&
        d7.front.y === 32 + 283 && d7.front.width === 1200, d7.front);
    const all7 = d7.slots.filter(Boolean).map(sl => sl.rect).concat(d7.more ? [d7.more.rect] : []);
    check('vertical 0,7 : toutes les miniatures dans la zone de travail',
        all7.every(r => r.y >= 31 && r.y + r.height <= 1921), all7.map(rect));
    const [n1, n2, n3] = [0, 1, 2].map(k => rect(d7.slots[k]?.rect ?? d7.more.rect));
    check('vertical 0,7 : voisine d\'au moins 200 px de large, étages décroissants',
        n1.width >= 200 && n2.width < n1.width && n3.width < n2.width, [n1, n2, n3]);
    check('vertical 0,7 : chaque étage dépasse du précédent, le fond contre le bord',
        n2.y + n2.height > n1.y + n1.height && near(n3.y + n3.height, 1920), [n1, n2, n3]);
    // Défaut depuis le 2027-01-01 (deuxième demande) : 80 %. Trois étages y
    // seraient trop petits : deux de chaque côté, plus grands.
    const d8 = verticalGeometry(wa7, 0.8, 9, 0.1);
    check('vertical 0,8 : devant 1200 × 1510, centrée', d8.front.height === 1510 &&
        d8.front.y === 32 + 189, d8.front);
    const v1 = rect(d8.slots[0].rect), v2 = rect(d8.more.rect);
    check('vertical 0,8 : deux étages, voisine de 161 px, fond de 100 px contre le bord',
        d8.slots.filter(Boolean).every(sl => sl.phi <= 1) && near(v1.width, 161) &&
        near(v2.width, 100) && near(v2.y + v2.height, 1920), [v1, v2]);
    const at8 = n => verticalGeometry(wa7, 0.8, n, 0.1);
    const drawn8 = n => at8(n).slots.map((sl, i) => sl ? i + 1 : 0).filter(Boolean).join(',');
    check('vertical 0,8 : 5 fenêtres, quatre miniatures sans fenêtre générique',
        drawn8(5) === '1,2,3,4' && !at8(5).more, drawn8(5));
    check('vertical 0,8 : 6 fenêtres, fenêtre générique pour 2 et 3',
        drawn8(6) === '1,4,5' && at8(6).more.first === 2 && at8(6).more.count === 2, drawn8(6));
    check('vertical 0,7 : trois étages gardés', d7.slots.some(sl => sl?.phi === 2), null);
    for (const h of [0.3, 0.9]) {
        const e = verticalGeometry(pa, h, 9, 0.1);
        const all = e.slots.filter(Boolean).map(sl => sl.rect).concat(e.more ? [e.more.rect] : []);
        check(`vertical : hauteur ${h}, tout tient dans l'écran`,
            all.every(r => r.y >= -1 && r.y + r.height <= 1921 && r.x >= 1919 &&
                r.x + r.width <= 3121), all.map(rect));
    }
}

// Super+Tab : le focus parcourt l'espace de la fenêtre active, puis le
// cercle tourne (demande du 2027-01-02).
{
    // Cercle : a seule, groupe p (principale) + q, r (pile), d seule.
    const units = ringUnits(['a', 'p', 'q', 'r', 'd'], [['p', 'q', 'r']]);
    const t = (front, step) => {
        const r = cycleTarget(units, front, step);
        return r ? `${r.win}${r.rotate ? '*' : ''}` : 'null';
    };
    check('Tab : fenêtre seule, le cercle tourne', t('a', 1) === 'p*', t('a', 1));
    check('Tab : dans le groupe, la suivante sans rotation', t('p', 1) === 'q' && t('q', 1) === 'r',
        [t('p', 1), t('q', 1)]);
    check('Tab : après la dernière du groupe, rotation', t('r', 1) === 'd*', t('r', 1));
    check('Tab : boucle du dernier membre au premier', t('d', 1) === 'a*', t('d', 1));
    check('Maj+Tab : dans le groupe, la précédente', t('r', -1) === 'q' && t('q', -1) === 'p',
        [t('r', -1), t('q', -1)]);
    check('Maj+Tab : avant la première, rotation inverse', t('p', -1) === 'a*', t('p', -1));
    check('Maj+Tab : vers un groupe, sa dernière fenêtre', t('d', -1) === 'r*', t('d', -1));
    check('fenêtre absente : rien', t('z', 1) === 'null', t('z', 1));
    check('fenêtre seule dans le cercle : rien', cycleTarget([['a']], 'a', 1) === null, null);
    const solo = [['x', 'y', 'z']];
    check('un seul espace : boucle', cycleTarget(solo, 'z', 1)?.win === 'x' &&
        cycleTarget(solo, 'x', -1)?.win === 'z' && !cycleTarget(solo, 'z', 1).rotate, null);
    check('deux fenêtres seules : comme la rotation', cycleTarget([['a'], ['b']], 'a', -1)?.win === 'b', null);
}

if (failed) {
    printerr(`${failed} échec(s)`);
    System.exit(1);
}
print('tous les tests passent');
