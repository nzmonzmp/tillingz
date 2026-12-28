// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// Tests de la géométrie du carrousel, sans GNOME Shell :
//   gjs -m tests/carousel-geometry.js
// Écran paysage 1920 × 1080, écran portrait de 1200 px de large, réglages
// par défaut (hauteur 0,7, voisines 0,36). Sortie non nulle à la première
// erreur.

import System from 'system';

import {carouselGeometry, splitGeometry, splitRatioFrom} from '../carousel-geometry.js';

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

// Vue à deux fenêtres : séparateur vertical à `ratio`, `gap` comme les zones.
{
    const s = splitGeometry(wa, 0.5);
    check('deux moitiés sans espace', JSON.stringify(s.left) ===
        JSON.stringify({x: 0, y: 0, width: 960, height: 1080}) &&
        JSON.stringify(s.right) === JSON.stringify({x: 960, y: 0, width: 960, height: 1080}), s);
    const g = splitGeometry({x: 100, y: 30, width: 1920, height: 1050}, 0.6, 10);
    check('espace : 10 au bord, 5 + 5 au séparateur',
        g.cut === 1252 && g.left.x === 110 && g.left.x + g.left.width === 1247 &&
        g.right.x === 1257 && g.right.x + g.right.width === 2010 && g.left.y === 40 &&
        g.left.height === 1030, g);
    check('part bornée à 0,1 – 0,9', splitGeometry(wa, 0.99).cut === 1728 &&
        splitGeometry(wa, 0).cut === 192, [splitGeometry(wa, 0.99).cut, splitGeometry(wa, 0).cut]);
    // Redimensionnement à la souris par le bord du séparateur.
    const L = s.left, R = s.right;
    check('gauche élargie à droite : le séparateur suit',
        splitRatioFrom(wa, 0, 0, L, {...L, width: 1152}) === 0.6, null);
    check('droite élargie à gauche : le séparateur suit',
        splitRatioFrom(wa, 0, 1, R, {...R, x: 768, width: 1152}) === 0.4, null);
    check('fenêtre déplacée sans changer de taille : rien',
        splitRatioFrom(wa, 0, 0, L, {...L, x: 40}) === null, null);
    check('gauche redimensionnée par son bord gauche : rien',
        splitRatioFrom(wa, 0, 0, L, {...L, x: 100, width: 860}) === null, null);
}

if (failed) {
    printerr(`${failed} échec(s)`);
    System.exit(1);
}
print('tous les tests passent');
