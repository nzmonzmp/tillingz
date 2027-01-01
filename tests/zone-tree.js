// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// Tests de l'arbre des zones, sans GNOME Shell :
//   gjs -m tests/zone-tree.js
// Il découpe les écrans (zones) et la place de devant des carrousels
// (groupes). Sortie non nulle à la première erreur.

import System from 'system';

import {ancestorSplit, cloneTree, collapseSplit, equalizeRun, equalizeTree, fitTree, groupRects, leafOrder,
    isPortrait, monitorCycle, neighborIndex, rotateTree, withNode} from '../zone-tree.js';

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

// Séparateur retiré (Super+Maj+I, Super+Maj+U, ou Super+Maj+P hors carrousel) : le côté de la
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

// Zone voisine (Super+Ctrl+O/K/L/M dans un groupe) : une colonne à gauche
// (a), deux rangées à droite (ba, bb), la rangée du haut recoupée (baa, bab).
{
    const t = cut(cut(cut({}, '', 'v'), 'b', 'h'), 'ba', 'v');
    const paths = ['a', 'baa', 'bab', 'bb'];
    const r = groupRects(t, paths, front, 10);
    const at = (k, dir) => neighborIndex(r, k, dir, 22);
    check('depuis a, → : baa (la plus proche, à sa hauteur, puis la plus haute)',
        at(0, 'right') === 1, at(0, 'right'));
    check('depuis baa, → : bab ; ↓ : bb ; ← : a ; ↑ : rien',
        at(1, 'right') === 2 && at(1, 'down') === 3 && at(1, 'left') === 0 && at(1, 'up') === -1,
        [at(1, 'right'), at(1, 'down'), at(1, 'left'), at(1, 'up')]);
    check('depuis bb, ↑ : baa ou bab (au-dessus) ; ← : a ; → : rien',
        [1, 2].includes(at(3, 'up')) && at(3, 'left') === 0 && at(3, 'right') === -1,
        [at(3, 'up'), at(3, 'left'), at(3, 'right')]);
    check('depuis a, ↑ et ↓ : rien (colonne seule)',
        at(0, 'up') === -1 && at(0, 'down') === -1, null);
    // Échanger a et bb : l'arbre ne change pas, seules les zones des fenêtres.
    const swapped = [...paths];
    [swapped[0], swapped[3]] = [swapped[3], swapped[0]];
    const after = groupRects(t, swapped, front, 10);
    check('après l\'échange, la fenêtre de a est en bas à droite et celle de bb à gauche',
        same(after[0], r[3]) && same(after[3], r[0]), after);
    // Jumeaux : ← / → échangent les deux, ↑ / ↓ ne font rien.
    const twins = groupRects(cut({}, '', 'v'), ['a', 'b'], front, 10);
    check('jumeaux : a → b, b ← a, a ↑ rien',
        neighborIndex(twins, 0, 'right', 22) === 1 && neighborIndex(twins, 1, 'left', 22) === 0 &&
        neighborIndex(twins, 0, 'up', 22) === -1, null);
}

// Groupe envoyé d'un écran paysage à un écran portrait (Super+M / Super+←) :
// l'arbre pivote, avec les mêmes parts.
{
    const t = cut(cut(cut({}, '', 'v', 0.6), 'b', 'h', 0.3), 'ba', 'v', 0.25);
    const r = rotateTree(t);
    check('chaque séparation change de sens, mêmes parts',
        same(r, {split: 'h', ratio: 0.6, a: {}, b: {split: 'v', ratio: 0.3,
            a: {split: 'h', ratio: 0.25, a: {}, b: {}}, b: {}}}), r);
    check('pivoter deux fois rend l\'arbre de départ', same(rotateTree(r), t), null);
    check('l\'arbre donné ne change pas', t.split === 'v' && t.b.split === 'h', t);
    check('une zone seule reste une zone', same(rotateTree({}), {}), null);
    check('mêmes chemins, même ordre de lecture',
        leafOrder(r).join(',') === leafOrder(t).join(','), leafOrder(r));
    // Jumeaux 0,6 | 0,4 dans la place de devant paysage (1680 × 895), puis
    // dans celle du carrousel vertical (1134 × 944) : haut 0,6, bas 0,4.
    const portrait = {x: 0, y: 488, width: 1134, height: 944};
    const [a, b] = groupRects(rotateTree(cut({}, '', 'v', 0.6)), ['a', 'b'], portrait);
    check('jumeaux pivotés : la gauche en haut (60 %), la droite en bas',
        a.y === 488 && a.height === 566 && b.y === 1054 && a.width === 1134, [a, b]);
    check('isPortrait : 1200 × 1920 oui, 1920 × 1080 non',
        isPortrait({width: 1200, height: 1920}) && !isPortrait({width: 1920, height: 1080}), null);
}

// Nouvelle coupure à côté d'autres de même sens : parts égales.
{
    // Jumeaux 0,6 | 0,4, puis la droite recoupée en gauche / droite : trois
    // colonnes d'un tiers.
    const t = cut(cut({}, '', 'v', 0.6), 'b', 'v');
    check('imbriquée à droite : un tiers chacune',
        equalizeRun(t, 'b') && t.ratio === 0.333 && t.b.ratio === 0.5, t);
    const l = cut(cut({}, '', 'v', 0.6), 'a', 'v');
    check('imbriquée à gauche : un tiers chacune',
        equalizeRun(l, 'a') && l.ratio === 0.667 && l.a.ratio === 0.5, l);
    const r = groupRects(t, ['a', 'ba', 'bb'], front);
    check('trois colonnes de 560 px', r.every(x => Math.abs(x.width - 560) <= 1), r.map(x => x.width));
    // Quatrième colonne, coupée depuis la première : un quart chacune.
    const q = cut(t, 'a', 'v');
    equalizeRun(q, 'a');
    const rq = groupRects(q, leafOrder(q), front);
    check('quatre colonnes de 420 px', rq.every(x => Math.abs(x.width - 420) <= 1), rq.map(x => x.width));
    // Une colonne coupée en haut / bas compte pour une part, et garde sa coupure.
    const m = cut(cut(cut({}, '', 'v', 0.7), 'b', 'h', 0.3), 'a', 'v');
    equalizeRun(m, 'a');
    check('colonne coupée en haut / bas : une part, coupure gardée',
        m.ratio === 0.667 && m.a.ratio === 0.5 && m.b.ratio === 0.3, m);
    // Coupure de l'autre sens, ou première coupure : rien ne change.
    const x = cut(cut({}, '', 'v', 0.6), 'b', 'h', 0.5);
    check('coupure de l\'autre sens : parts gardées', !equalizeRun(x, 'b') && x.ratio === 0.6, x);
    const one = cut({}, '', 'v', 0.6);
    check('première coupure : part gardée (jumeaux)', !equalizeRun(one, '') && one.ratio === 0.6, one);
    // Des rangées hors de la suite (sous une coupure de l'autre sens) gardent leurs parts.
    const h = cut(cut(cut({}, '', 'h', 0.8), 'a', 'v', 0.7), 'aa', 'v');
    equalizeRun(h, 'aa');
    check('suite sous une coupure de l\'autre sens : seule elle est égalisée',
        h.ratio === 0.8 && h.a.ratio === 0.667 && h.a.a.ratio === 0.5, h);
}

// Focus d'écran en écran (Super+Ctrl+Tab), de gauche à droite : poseidon a
// le paysage (HDMI-2) à gauche et le portrait (DP-1) à droite ; les indices
// de mutter ne suivent pas forcément cet ordre.
{
    const land = {x: 0, y: 0, width: 1920, height: 1080};
    const port = {x: 1920, y: 0, width: 1200, height: 1920};
    check('deux écrans : suivant depuis la gauche', same(monitorCycle([port, land], 1, 1), [0]), monitorCycle([port, land], 1, 1));
    check('deux écrans : suivant depuis la droite revient à gauche', same(monitorCycle([port, land], 0, 1), [1]), null);
    const three = [{x: 3000, y: 0, width: 10, height: 10}, {x: 0, y: 0, width: 10, height: 10},
        {x: 1000, y: 0, width: 10, height: 10}];
    check('trois écrans : suivants dans l\'ordre, en boucle', same(monitorCycle(three, 2, 1), [0, 1]), monitorCycle(three, 2, 1));
    check('trois écrans : précédents', same(monitorCycle(three, 2, -1), [1, 0]), monitorCycle(three, 2, -1));
    check('dernier écran : suivant = premier', same(monitorCycle(three, 0, 1), [1, 2]), monitorCycle(three, 0, 1));
    check('sans écran courant : depuis le premier', same(monitorCycle(three, -1, 1), [1, 2, 0]), monitorCycle(three, -1, 1));
    check('sans écran courant, à rebours : depuis le dernier', same(monitorCycle(three, -1, -1), [0, 2, 1]), monitorCycle(three, -1, -1));
    check('un seul écran : rien', same(monitorCycle([land], 0, 1), []), null);
}

if (failed) {
    printerr(`${failed} échec(s)`);
    System.exit(1);
}
print('tous les tests passent');
