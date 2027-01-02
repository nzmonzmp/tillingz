// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// Tests de l'arbre des zones, sans GNOME Shell :
//   gjs -m tests/zone-tree.js
// Il découpe les écrans (zones) et la place de devant des carrousels
// (groupes). Sortie non nulle à la première erreur.

import GLib from 'gi://GLib';
import System from 'system';

import {ancestorSplit, applyPreset, bandTree, cloneTree, collapseSplit, equalizeRun, equalizeTree, fitTree, focusShare, focusShareOf,
    focusTree, groupRects, leafOrder, isPortrait, isMainStack, onlyBands, pathCounts, rowsFit, sharedLayout, stackCount, treeLeaves, monitorCycle, neighborIndex, presetTree, rotateTree, withNode,
    withPreset} from '../zone-tree.js';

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

// Zone active agrandie (`focus-width` 0,6, `focus-height` 0,7) : la zone
// active a ces parts de la largeur et de la hauteur, les autres se
// partagent le reste.
{
    const land = {x: 0, y: 0, width: 1920, height: 1080};
    const port = {x: 0, y: 0, width: 1200, height: 1920};
    const sh = {v: 0.6, h: 0.7};
    const leaf = (t, p, a = land) => treeLeaves(t, a).find(l => l.path === p).raw;
    const near = (v, w, eps = 1.5) => Math.abs(v - w) <= eps;

    check('fenêtre seule : arbre inchangé', same(focusTree({}, '', sh), {}), focusTree({}, '', sh));

    // Écran paysage, deux colonnes : 60 % / 40 % de la largeur.
    const two = cut({}, '', 'v');
    const t2 = focusTree(two, 'a', sh);
    check('deux colonnes, focus à gauche : 60 % de la largeur',
        leaf(t2, 'a').width === 1152 && leaf(t2, 'b').width === 768, [leaf(t2, 'a'), leaf(t2, 'b')]);
    check('deux colonnes, focus à droite : 60 % à droite', leaf(focusTree(two, 'b', sh), 'b').width === 1152, null);
    check('arbre d\'origine non modifié', two.ratio === 0.5, two);

    // Écran portrait, deux rangées : 70 % / 30 % de la hauteur.
    const rows = cut({}, '', 'h');
    const tr = focusTree(rows, 'b', sh);
    check('deux rangées, focus en bas : 70 % de la hauteur',
        leaf(tr, 'b', port).height === 1344 && leaf(tr, 'a', port).height === 576, [leaf(tr, 'a', port), leaf(tr, 'b', port)]);

    // Trois colonnes [A | (B | C)] : 60 % de la largeur pour chacune.
    const three = cut(two, 'b', 'v');
    for (const p of ['a', 'ba', 'bb']) {
        const t = focusTree(three, p, sh);
        check(`trois colonnes, focus ${p} : 60 % de la largeur`, near(leaf(t, p).width, 1152), leaf(t, p));
        const rest = ['a', 'ba', 'bb'].filter(q => q !== p).reduce((x, q) => x + leaf(t, q).width, 0);
        check(`trois colonnes, focus ${p} : les autres se partagent 40 %`, near(rest, 768), rest);
    }
    const t3a = focusTree(three, 'a', sh);
    check('trois colonnes, focus à gauche : les deux autres gardent leurs proportions',
        near(leaf(t3a, 'ba').width, leaf(t3a, 'bb').width, 1), [leaf(t3a, 'ba'), leaf(t3a, 'bb')]);

    // Grille 2 × 2 : 60 % de la largeur et 70 % de la hauteur.
    const grid = cut(cut(cut({}, '', 'v'), 'a', 'h'), 'b', 'h');
    check('séparateurs du chemin par sens', same(pathCounts(grid, 'ab'), {v: 1, h: 1}), pathCounts(grid, 'ab'));
    const g = leaf(focusTree(grid, 'ab', sh), 'ab');
    check('grille 2 × 2 : 60 % de la largeur, 70 % de la hauteur',
        g.width === 1152 && near(g.height, 756), g);

    // Un sens coupé (0) : ses coupures réglées restent.
    const half = focusTree(grid, 'ab', {v: 0, h: 0.7});
    check('largeur coupée : séparateur vertical inchangé, hauteur à 70 %',
        half.ratio === 0.5 && near(leaf(half, 'ab').height, 756), half);
    check('les deux coupés : arbre inchangé', same(focusTree(three, 'ba', {v: 0, h: 0}), three), null);

    // Part de chaque séparateur et geste inverse.
    check('part d\'un séparateur : 0,6 seul, racine carrée à deux',
        Math.abs(focusShare(0.6, 1) - 0.6) < 1e-9 && Math.abs(focusShare(0.6, 2) - Math.sqrt(0.6)) < 1e-9, null);
    check('geste : part retrouvée', Math.abs(focusShareOf(focusShare(0.7, 3), 3) - 0.7) < 1e-9, null);

    // Tailles minimales avant la part (fitTree après focusTree).
    const tm = focusTree(two, 'a', sh);
    fitTree(tm, '', land, new Map([['a', {width: 100, height: 100}], ['b', {width: 1000, height: 100}]]));
    check('taille minimale de la voisine : elle passe avant', leaf(tm, 'b').width >= 1000, leaf(tm, 'b'));
}

// Bandeaux du carrousel vertical : jamais côte à côte.
{
    const port = {x: 0, y: 0, width: 1200, height: 1920};
    const rows = cut(cut({}, '', 'h'), 'b', 'h');
    check('rangées : déjà des bandeaux', onlyBands(rows) && onlyBands({}), rows);
    const same1 = bandTree(rows);
    check('rangées : arbre et chemins gardés', same1.tree === rows && same1.remap.get('ba') === 'ba', null);

    const twins = cut({}, '', 'v');
    check('jumeaux : pas des bandeaux', !onlyBands(twins), twins);
    const b2 = bandTree(twins);
    check('jumeaux : deux rangées, gauche en haut', onlyBands(b2.tree) && b2.remap.get('a') === 'a' &&
        b2.remap.get('b') === 'b', b2);

    const grid = cut(cut(cut({}, '', 'v'), 'a', 'h'), 'b', 'h');
    const b4 = bandTree(grid);
    const leaves = treeLeaves(b4.tree, port);
    check('grille 2 × 2 : quatre bandeaux sur toute la largeur',
        onlyBands(b4.tree) && leaves.length === 4 && leaves.every(l => l.raw.width === 1200), leaves);
    const order = ['aa', 'ab', 'ba', 'bb'].map(p => treeLeaves(b4.tree, port).find(l => l.path === b4.remap.get(p)).raw.y);
    check('grille 2 × 2 : dans l\'ordre de lecture, de haut en bas', order.every((y, k) => k === 0 || y > order[k - 1]), order);
    check('grille 2 × 2 : rangées égales', leaves.every(l => Math.abs(l.raw.height - 480) <= 2), leaves.map(l => l.raw.height));

    // Bandeaux et zone active à 70 % de la hauteur.
    const f = focusTree(b4.tree, b4.remap.get('ba'), {v: 0.6, h: 0.7});
    const act = treeLeaves(f, port).find(l => l.path === b4.remap.get('ba')).raw;
    check('quatre bandeaux : la fenêtre active a 70 % de la hauteur', Math.abs(act.height - 1344) <= 2, act);
}

// Espace partagé (`prefer-rows`, 300 px) dans les groupes du carrousel
// paysage : écran 1920 × 1080, zone de travail de 1050 px de haut.
{
    const full = {x: 0, y: 30, width: 1920, height: 1050};
    const at = (r, p) => treeLeaves(r.tree, full).find(l => l.path === r.remap.get(p)).raw;
    check('bandeaux de la pile : 2 pour 2 fenêtres, 2 pour 3, 3 pour 4',
        stackCount(2) === 2 && stackCount(3) === 2 && stackCount(4) === 3, null);
    check('aucune fenêtre : rien', !rowsFit(1050, 0, 300), null);

    // Deux fenêtres côte à côte : l'une au-dessus de l'autre.
    const r2 = sharedLayout(cut({}, '', 'v'), full.height, 300);
    check('deux fenêtres : deux bandeaux de toute la largeur, la gauche en haut',
        onlyBands(r2.tree) && at(r2, 'a').width === 1920 && at(r2, 'a').y === 30, r2);

    // Le groupe de trois terminaux en colonnes (v 0,747 puis v 0,546).
    const cols = {split: 'v', ratio: 0.747, a: {split: 'v', ratio: 0.546, a: {}, b: {}}, b: {}};
    const r = sharedLayout(cols, full.height, 300);
    check('trois colonnes : principale + pile', isMainStack(r.tree), r.tree);
    const main = at(r, 'aa'), o = at(r, 'ab'), t = at(r, 'b');
    check('principale : la première, à gauche, toute la hauteur',
        main.x === 0 && main.height === 1050 && main.width === 960, main);
    check('les deux autres : empilées à droite, même largeur, l\'une au-dessus de l\'autre',
        o.x === 960 && t.x === 960 && o.width === 960 && o.y < t.y && o.height === 525, [o, t]);

    // Parts : 60 % de la largeur pour la colonne active, 70 % de la hauteur
    // pour le bandeau actif de la pile.
    const sh = {v: 0.6, h: 0.7};
    const leafOf = (tree, p) => treeLeaves(tree, full).find(l => l.path === p).raw;
    const fm = focusTree(r.tree, r.remap.get('aa'), sh);
    check('principale active : 60 % de la largeur', leafOf(fm, r.remap.get('aa')).width === 1152, leafOf(fm, r.remap.get('aa')));
    const fo = focusTree(r.tree, r.remap.get('b'), sh);
    const act = leafOf(fo, r.remap.get('b'));
    check('bandeau actif de la pile : 60 % de la largeur, 70 % de la hauteur',
        act.width === 1152 && Math.abs(act.height - 735) <= 1, act);

    check('déjà principale + pile : gardé tel quel (séparateurs réglés)',
        sharedLayout({split: 'v', ratio: 0.55, a: {}, b: {split: 'h', ratio: 0.4, a: {}, b: {}}}, 1050, 300).tree.ratio === 0.55, null);

    // Quatre fenêtres : pile de trois (350 px) en plein écran, rien devant (848 px : 282 px).
    const four = cut(cut(cut({}, '', 'v'), 'a', 'v'), 'b', 'v');
    const r4 = sharedLayout(four, full.height, 300);
    check('quatre fenêtres en plein écran : principale + trois bandeaux',
        isMainStack(r4.tree) && treeLeaves(r4.tree.b, full).length === 3, r4.tree);
    const r4f = sharedLayout(four, 848, 300);
    check('quatre fenêtres devant : colonnes gardées (bandeaux trop bas)', r4f.tree === four, r4f);
}

// Découpages des espaces partagés (`shared-layouts`), défauts lus dans le
// schéma : demande de nzmonzmp du 2027-01-02.
{
    const file = GLib.build_filenamev([GLib.path_get_dirname(GLib.path_get_dirname(
        GLib.filename_from_uri(import.meta.url)[0])), 'schemas', 'org.gnome.shell.extensions.tillingz.gschema.xml']);
    const xml = new TextDecoder().decode(GLib.file_get_contents(file)[1]);
    const json = xml.match(/<key name="shared-layouts"[^]*?<default>'(.*?)'<\/default>/)[1];
    const land = {x: 0, y: 30, width: 1920, height: 1050};
    const port = {x: 1920, y: 0, width: 1200, height: 1920};
    const rects = (portrait, n, area) => {
        const t = presetTree(json, portrait, n);
        return leafOrder(t).map(p => treeLeaves(t, area).find(l => l.path === p).raw);
    };
    const near = (v, w) => Math.abs(v - w) <= 1;

    const [l2a, l2b] = rects(false, 2, land);
    check('paysage, 2 : vertical 70 / 30', near(l2a.width, 1344) && near(l2b.width, 576) &&
        l2a.height === 1050 && l2b.height === 1050, [l2a, l2b]);
    const [l3m, l3t, l3b] = rects(false, 3, land);
    check('paysage, 3 : vertical 60 / 40, la droite coupée 50 / 50',
        near(l3m.width, 1152) && l3m.height === 1050 && near(l3t.width, 768) && l3t.x === l3b.x &&
        near(l3t.height, 525) && l3t.y < l3b.y, [l3m, l3t, l3b]);
    const [l4a, l4b, l4c, l4d] = rects(false, 4, land);
    check('paysage, 4 : vertical 70 / 30, la gauche 70 / 30, la droite 50 / 50',
        near(l4a.width, 1344) && near(l4a.height, 735) && l4b.x === 0 && near(l4b.height, 315) &&
        near(l4c.width, 576) && near(l4c.height, 525) && l4d.x === l4c.x, [l4a, l4b, l4c, l4d]);
    check('paysage, 4 : ordre de lecture, la principale en haut à gauche',
        l4a.x === 0 && l4a.y === 30 && l4c.x > 0 && l4c.y === 30, null);

    for (const n of [2, 3, 4])
        check(`portrait, ${n} : bandeaux seulement`, onlyBands(presetTree(json, true, n)), n);
    const p2 = rects(true, 2, port), p3 = rects(true, 3, port), p4 = rects(true, 4, port);
    check('portrait, 2 : 50 / 50', p2.every(r => r.height === 960 && r.width === 1200), p2);
    check('portrait, 3 : 50 / 25 / 25, de haut en bas',
        p3[0].height === 960 && p3[1].height === 480 && p3[2].height === 480 && p3[0].y < p3[1].y && p3[1].y < p3[2].y, p3);
    check('portrait, 4 : quatre quarts', p4.every(r => r.height === 480), p4);

    check('1 fenêtre, 5 fenêtres : pas de découpage',
        presetTree(json, false, 1) === null && presetTree(json, false, 5) === null, null);
    check('JSON illisible ou vide : pas de découpage',
        presetTree('{', false, 2) === null && presetTree('{}', false, 2) === null, null);
    check('arbre au mauvais nombre de zones : ignoré',
        presetTree(JSON.stringify({landscape: {3: {split: 'v', ratio: 0.5, a: {}, b: {}}}}), false, 3) === null, null);

    // Les fenêtres vont dans l'ordre de lecture : trois colonnes → principale + pile.
    const cols = {split: 'v', ratio: 0.747, a: {split: 'v', ratio: 0.546, a: {}, b: {}}, b: {}};
    const r = applyPreset(cols, presetTree(json, false, 3));
    check('trois colonnes : la première devient la principale, les autres la pile dans l\'ordre',
        r.remap.get('aa') === 'a' && r.remap.get('ab') === 'ba' && r.remap.get('b') === 'bb', [...r.remap]);
    check('mauvais nombre de zones : refusé', applyPreset(cols, presetTree(json, false, 2)) === null, null);

    // Séparateur déplacé : retenu pour ce nombre et cette orientation seulement.
    const moved = withPreset(json, false, 2, {split: 'v', ratio: 0.6549, a: {}, b: {}});
    check('séparateur déplacé : nouvelle part retenue, arrondie', presetTree(moved, false, 2).ratio === 0.655, null);
    check('séparateur déplacé : les autres découpages gardés',
        same(presetTree(moved, false, 3), presetTree(json, false, 3)) &&
        same(presetTree(moved, true, 2), presetTree(json, true, 2)), null);
    check('retenu dans un JSON vide', presetTree(withPreset('', true, 2, {split: 'h', ratio: 0.4, a: {}, b: {}}), true, 2).ratio === 0.4, null);
}

if (failed) {
    printerr(`${failed} échec(s)`);
    System.exit(1);
}
print('tous les tests passent');
