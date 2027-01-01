// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// Tests de l'arbre des zones, sans GNOME Shell :
//   gjs -m tests/zone-tree.js
// Il découpe les écrans (zones) et la place de devant des carrousels
// (groupes). Sortie non nulle à la première erreur.

import System from 'system';

import {ancestorSplit, cloneTree, collapseSplit, equalizeTree, fitTree, groupRects, leafOrder,
    withNode} from '../zone-tree.js';

let failed = 0;
const check = (name, ok, got) => {
    if (!ok) {
        failed++;
        printerr(`ÉCHEC ${name} : ${JSON.stringify(got)}`);
    } else {
        print(`ok   ${name}`);
    }
};
const same = (p, q) => JSON.stringify(p) === JSON.stringify(q);
const cut = (tree, path, split, ratio = 0.5) =>
    withNode(cloneTree(tree), path, {split, ratio, a: {}, b: {}});

// Place de devant du carrousel paysage agrandi (1680 × 895, en bas d'un écran
// 1920 × 1080).
const front = {x: 120, y: 185, width: 1680, height: 895};

// Jumeaux (Super+I), puis la zone de droite coupée en haut / bas (Super+P) :
// trois fenêtres, une colonne à gauche, deux rangées à droite.
{
    const t1 = cut({}, '', 'v');
    const t2 = cut(t1, 'b', 'h');
    check('ordre des zones : a, ba, bb', leafOrder(t2).join(',') === 'a,ba,bb', leafOrder(t2));
    const [a, ba, bb] = groupRects(t2, ['a', 'ba', 'bb'], front);
    check('gauche : moitié de la largeur, toute la hauteur',
        same(a, {x: 120, y: 185, width: 840, height: 895}), a);
    check('droite en haut / en bas', same(ba, {x: 960, y: 185, width: 840, height: 448}) &&
        same(bb, {x: 960, y: 633, width: 840, height: 447}), [ba, bb]);
    // Quatre fenêtres : le haut de droite recoupé en gauche / droite.
    const t3 = cut(t2, 'ba', 'v');
    const r = groupRects(t3, ['a', 'baa', 'bab', 'bb'], front, 10);
    check('quatre zones, espace 10 au bord, 5 + 5 aux séparateurs',
        r[0].x === 130 && r[0].x + r[0].width === 955 && r[1].x === 965 &&
        r[2].x + r[2].width === 1790 && r[3].y + r[3].height === 1070 && r[1].y === 195, r);
}

// Séparateur retiré (Super+Maj+I, Super+Maj+P ou Super+Maj+U) : le côté de la
// zone active s'étend, l'autre côté disparaît (ses fenêtres reviennent au
// cercle).
{
    const t = cut(cut({}, '', 'v'), 'b', 'h');
    // Depuis 'ba', la séparation horizontale la plus proche est 'b'.
    const h = ancestorSplit(t, 'ba', 'h');
    const {tree, remap} = collapseSplit(t, h, 'a');
    check('horizontale retirée : deux zones côte à côte',
        same(tree, {split: 'v', ratio: 0.5, a: {}, b: {}}), tree);
    check('ba devient b, bb disparaît, a inchangée',
        remap('ba') === 'b' && remap('bb') === null && remap('a') === 'a', null);
    // Depuis 'ba', la séparation verticale la plus proche est la racine.
    const v = collapseSplit(t, ancestorSplit(t, 'ba', 'v'), 'b');
    check('verticale retirée : la colonne de droite prend toute la place',
        same(v.tree, {split: 'h', ratio: 0.5, a: {}, b: {}}) && v.remap('a') === null &&
        v.remap('ba') === 'a' && v.remap('bb') === 'b', v.tree);
    check('pas de séparation verticale au-dessus d\'une zone de la colonne seule',
        ancestorSplit(cut({}, '', 'h'), 'a', 'v') === null, null);
}

// Tailles minimales : les séparateurs de la place de devant leur cèdent.
{
    const t = cut({}, '', 'v', 0.2);
    const mins = new Map([['a', {width: 600, height: 100}], ['b', {width: 100, height: 100}]]);
    const [a] = groupRects(t, ['a', 'b'], front, 0, mins);
    check('gauche agrandie à sa taille minimale (600 px)', a.width >= 600 && a.width < 610, a);
    check('l\'arbre donné ne change pas', t.ratio === 0.2, t);
    const tight = new Map([['a', {width: 1000, height: 100}], ['b', {width: 1000, height: 100}]]);
    check('deux fenêtres de 1000 px ne tiennent pas dans 1680',
        !fitTree(cloneTree(t), '', front, tight), null);
}

// Uniformiser (Super+U) : trois colonnes à un tiers.
{
    const t = equalizeTree(cut(cut({}, '', 'v', 0.7), 'b', 'v', 0.2));
    check('trois colonnes égales', t.ratio === 0.333 && t.b.ratio === 0.5, t);
}

if (failed) {
    printerr(`${failed} échec(s)`);
    System.exit(1);
}
print('tous les tests passent');
