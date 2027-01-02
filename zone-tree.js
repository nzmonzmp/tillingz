// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// Arbre des zones, sans dépendance à GNOME : testable seul
// (`gjs -m tests/zone-tree.js`). Il sert aux zones des écrans (extension.js)
// et aux groupes de la place de devant des carrousels (carousel.js).
// Voir DESIGN.md, « Séparateurs multiples » et « Zones dans la place de devant ».

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function center(r) {
    return {x: r.x + r.width / 2, y: r.y + r.height / 2};
}

// Distance d'un point à un intervalle [lo, hi] (0 s'il est dedans).
export function distToInterval(v, lo, hi) {
    if (v < lo)
        return lo - v;
    if (v > hi)
        return v - hi;
    return 0;
}

export const DIRECTIONS = {
    left: {axis: 'x', sign: -1},
    right: {axis: 'x', sign: 1},
    up: {axis: 'y', sign: -1},
    down: {axis: 'y', sign: 1},
};

// Choisit parmi `candidates` ({rect, ...}) le plus proche de `src` dans la
// direction `dir`. Un candidat n'est retenu que s'il est entièrement au-delà
// du bord de `src` (à `tol` près). On classe par distance entre bords, puis
// par distance perpendiculaire au point `ref` (le centre de la fenêtre).
export function nearestInDirection(src, candidates, dir, ref, tol) {
    const {axis, sign} = DIRECTIONS[dir];
    const size = axis === 'x' ? 'width' : 'height';
    const perp = axis === 'x' ? 'y' : 'x';
    const perpSize = axis === 'x' ? 'height' : 'width';

    let best = null;
    let bestScore = null;
    for (const c of candidates) {
        const r = c.rect;
        let edgeDist;
        if (sign > 0)
            edgeDist = r[axis] - (src[axis] + src[size]);
        else
            edgeDist = src[axis] - (r[axis] + r[size]);
        if (edgeDist < -tol)
            continue;
        edgeDist = Math.max(0, edgeDist);
        const perpDist = distToInterval(ref[perp], r[perp], r[perp] + r[perpSize]);
        const centerDist = Math.abs(ref[perp] - center(r)[perp]);
        const score = [edgeDist, perpDist, centerDist];
        if (!bestScore || score[0] < bestScore[0] ||
            (score[0] === bestScore[0] && (score[1] < bestScore[1] ||
             (score[1] === bestScore[1] && score[2] < bestScore[2])))) {
            best = c;
            bestScore = score;
        }
    }
    return best;
}

// Indice, dans `rects`, du rectangle voisin de `rects[k]` dans la direction
// `dir` (le plus proche, comme nearestInDirection), ou -1. Sert à
// Super+Ctrl+O/K/L/M dans un groupe de la place de devant.
export function neighborIndex(rects, k, dir, tol = 0) {
    const src = rects[k];
    const candidates = rects.map((rect, i) => ({rect, i})).filter(c => c.i !== k);
    return nearestInDirection(src, candidates, dir, center(src), tol)?.i ?? -1;
}

// ------------------------------------------------------------------ dispositions
//
// La disposition d'un écran est un arbre binaire. Un nœud interne est un
// séparateur {split: 'v' | 'h', ratio, a, b} : 'v' coupe en gauche (a) /
// droite (b), 'h' en haut (a) / bas (b), et `ratio` est la part de `a`. Une
// feuille ({}) est une zone. Une zone est désignée par son chemin depuis la
// racine, fait de 'a' et de 'b' ('' si l'écran n'a aucun séparateur).

export const isLeaf = n => !n || !n.split;

export function cloneTree(n) {
    return isLeaf(n) ? {} : {split: n.split, ratio: n.ratio, a: cloneTree(n.a), b: cloneTree(n.b)};
}

export function validTree(n, depth = 0) {
    if (!n || typeof n !== 'object' || Array.isArray(n) || depth > 12)
        return false;
    if (!n.split)
        return true;
    return (n.split === 'v' || n.split === 'h') && typeof n.ratio === 'number' &&
        validTree(n.a, depth + 1) && validTree(n.b, depth + 1);
}

export function nodeAt(tree, path) {
    let n = tree;
    for (const c of path) {
        if (isLeaf(n))
            return null;
        n = n[c];
    }
    return n;
}

// Arbre où le nœud `path` est remplacé par `node`.
export function withNode(tree, path, node) {
    if (path === '')
        return node;
    const parent = nodeAt(tree, path.slice(0, -1));
    parent[path.at(-1)] = node;
    return tree;
}

// Chemin de zone valide le plus proche de `path` : la zone qui le contient
// si des séparateurs ont été retirés, sa première sous-zone si la zone a été
// coupée depuis.
export function normalizePath(tree, path) {
    let n = tree;
    let out = '';
    for (const c of path ?? '') {
        if (isLeaf(n) || (c !== 'a' && c !== 'b'))
            break;
        n = n[c];
        out += c;
    }
    while (!isLeaf(n)) {
        n = n.a;
        out += 'a';
    }
    return out;
}

export function splitArea(node, area) {
    const [pos, size] = node.split === 'v' ? ['x', 'width'] : ['y', 'height'];
    const s = area[pos] + Math.round(area[size] * node.ratio);
    const a = {...area};
    const b = {...area};
    a[size] = s - area[pos];
    b[pos] = s;
    b[size] = area[pos] + area[size] - s;
    return [a, b];
}

// Zones de l'arbre : [{path, raw}], `raw` étant le rectangle sans espaces.
export function treeLeaves(node, area, path = '', out = []) {
    if (isLeaf(node)) {
        out.push({path, raw: area});
    } else {
        const [a, b] = splitArea(node, area);
        treeLeaves(node.a, a, `${path}a`, out);
        treeLeaves(node.b, b, `${path}b`, out);
    }
    return out;
}

// Rectangle (sans espaces) du nœud `path`.
export function nodeArea(tree, path, area) {
    let n = tree;
    let r = area;
    for (const c of path) {
        const [a, b] = splitArea(n, r);
        r = c === 'a' ? a : b;
        n = n[c];
    }
    return r;
}

// Séparateur d'orientation `orient` le plus proche au-dessus de la zone
// `path` (et dont la zone est du côté `side`, si donné), ou null.
export function ancestorSplit(tree, path, orient, side = null) {
    for (let i = path.length - 1; i >= 0; i--) {
        const p = path.slice(0, i);
        const n = nodeAt(tree, p);
        if (n?.split === orient && (side === null || path[i] === side))
            return p;
    }
    return null;
}

// Écran suivant (`step` 1) ou précédent (-1) de `current`, de gauche à
// droite (à égalité, de haut en bas), en revenant au premier après le
// dernier. `rects` : la géométrie de chaque écran, par indice. Renvoie
// l'ordre de parcours à partir de l'écran suivant, tous les autres écrans
// compris (le premier qui a une fenêtre prend le focus).
export function monitorCycle(rects, current, step) {
    const order = rects.map((r, i) => i)
        .sort((p, q) => rects[p].x - rects[q].x || rects[p].y - rects[q].y || p - q);
    const n = order.length;
    const at = order.indexOf(current);
    // Sans écran courant : tous, depuis le premier dans ce sens.
    const start = at >= 0 ? at : step > 0 ? -1 : n;
    const out = [];
    for (let k = 1; k <= n; k++) {
        const i = order[((start + step * k) % n + n) % n];
        if (i !== current && !out.includes(i))
            out.push(i);
    }
    return out;
}

export function containsPoint(r, p) {
    return p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
}

// Distance d'un point à un rectangle, puis à son centre (pour départager).
export function pointScore(r, p) {
    const c = center(r);
    return [
        distToInterval(p.x, r.x, r.x + r.width) + distToInterval(p.y, r.y, r.y + r.height),
        Math.abs(p.x - c.x) + Math.abs(p.y - c.y),
    ];
}

export function closestTo(items, p, rectOfItem) {
    let best = null;
    let bestScore = null;
    for (const item of items) {
        const score = pointScore(rectOfItem(item), p);
        if (!bestScore || score[0] < bestScore[0] ||
            (score[0] === bestScore[0] && score[1] < bestScore[1])) {
            best = item;
            bestScore = score;
        }
    }
    return best;
}

export function leafAt(tree, area, p) {
    const leaves = treeLeaves(tree, area);
    return (leaves.find(l => containsPoint(l.raw, p)) ?? closestTo(leaves, p, l => l.raw)).path;
}

// Retire l'espace entre les fenêtres : `gap` au bord de la zone de travail,
// la moitié de chaque côté d'un séparateur.
export function insetRect(raw, wa, gap) {
    const x1 = raw.x === wa.x ? raw.x + gap : raw.x + Math.ceil(gap / 2);
    const y1 = raw.y === wa.y ? raw.y + gap : raw.y + Math.ceil(gap / 2);
    const right = raw.x + raw.width;
    const bottom = raw.y + raw.height;
    const x2 = right === wa.x + wa.width ? right - gap : right - Math.floor(gap / 2);
    const y2 = bottom === wa.y + wa.height ? bottom - gap : bottom - Math.floor(gap / 2);
    return {x: x1, y: y1, width: Math.max(1, x2 - x1), height: Math.max(1, y2 - y1)};
}

export const round3 = v => Math.round(v * 1000) / 1000;

// Taille minimale du nœud `node` (chemin `path`) selon l'axe `size`, d'après
// celle de chaque zone (`mins` : chemin → {width, height}).
export function nodeNeed(node, path, mins, size) {
    if (isLeaf(node))
        return mins.get(path)[size];
    const a = nodeNeed(node.a, `${path}a`, mins, size);
    const b = nodeNeed(node.b, `${path}b`, mins, size);
    return node.split === (size === 'width' ? 'v' : 'h') ? a + b : Math.max(a, b);
}

// Ajuste les séparateurs de l'arbre, de la racine vers les zones, pour que
// chaque zone ait au moins sa taille minimale. Un séparateur ne bouge que
// s'il le faut, et le moins possible. Renvoie faux si la place manque (les
// séparateurs partagent alors au prorata des besoins).
export function fitTree(node, path, area, mins) {
    if (isLeaf(node))
        return area.width >= mins.get(path).width && area.height >= mins.get(path).height;
    const size = node.split === 'v' ? 'width' : 'height';
    const total = area[size];
    const na = nodeNeed(node.a, `${path}a`, mins, size);
    const nb = nodeNeed(node.b, `${path}b`, mins, size);
    const lo = Math.ceil(na / total * 1000) / 1000;
    const hi = Math.floor((total - nb) / total * 1000) / 1000;
    const room = lo <= hi;
    node.ratio = room ? clamp(node.ratio, lo, hi) : round3(na / (na + nb));
    const [a, b] = splitArea(node, area);
    const okA = fitTree(node.a, `${path}a`, a, mins);
    const okB = fitTree(node.b, `${path}b`, b, mins);
    return room && okA && okB;
}

// Uniformise l'arbre (Super+U) : chaque séparateur partage sa place au
// prorata du nombre de colonnes (ou de rangées) de chaque côté, pour que
// les zones d'une même rangée aient la même largeur et celles d'une même
// colonne la même hauteur. Modifie l'arbre et le renvoie.
export function equalizeTree(tree) {
    const span = (n, o) => {
        if (isLeaf(n))
            return 1;
        return n.split === o
            ? span(n.a, o) + span(n.b, o)
            : Math.max(span(n.a, o), span(n.b, o));
    };
    const equalize = n => {
        if (isLeaf(n))
            return;
        const sa = span(n.a, n.split);
        n.ratio = round3(sa / (sa + span(n.b, n.split)));
        equalize(n.a);
        equalize(n.b);
    };
    equalize(tree);
    return tree;
}

// Égalise la suite de séparateurs de même sens qui contient le nœud
// `path` (demande du 2027-01-01 : « que je rajoute un split on met les
// proportions egales ») : on remonte tant que le parent coupe dans le même
// sens, puis chaque séparateur de cette suite partage sa place au prorata
// du nombre de parts de chaque côté. Un sous-arbre coupé dans l'autre sens
// compte pour une part et garde ses séparateurs. Trois colonnes donnent
// ainsi un tiers chacune, que la nouvelle coupure soit imbriquée à gauche
// ou à droite. Rien ne change si la suite n'a qu'un séparateur (la
// coupure n'a pas de voisine de même sens) : renvoie faux. Modifie l'arbre.
export function equalizeRun(tree, path) {
    const node = nodeAt(tree, path);
    if (isLeaf(node))
        return false;
    const o = node.split;
    let top = path;
    while (top.length && nodeAt(tree, top.slice(0, -1))?.split === o)
        top = top.slice(0, -1);
    const parts = n => isLeaf(n) || n.split !== o ? 1 : parts(n.a) + parts(n.b);
    const root = nodeAt(tree, top);
    if (parts(root) < 3)
        return false;
    const walk = n => {
        if (isLeaf(n) || n.split !== o)
            return;
        const pa = parts(n.a);
        n.ratio = round3(pa / (pa + parts(n.b)));
        walk(n.a);
        walk(n.b);
    };
    walk(root);
    return true;
}

// Retire le séparateur `nodePath` en gardant son côté `keep` ('a' ou 'b'),
// qui s'étend sur toute sa place (Super+Maj+I / Super+Maj+P). Renvoie
// {tree, remap} : `tree` est un nouvel arbre ; `remap(p)` donne le nouveau
// chemin de la zone `p`, inchangé hors du séparateur, ou null pour une zone
// de l'autre côté, qui disparaît (à l'appelant de dire où vont ses fenêtres).
export function collapseSplit(tree, nodePath, keep) {
    const out = withNode(cloneTree(tree), nodePath, cloneTree(nodeAt(tree, nodePath)[keep]));
    const n = nodePath.length;
    const remap = p => {
        if (typeof p !== 'string' || p.length <= n || !p.startsWith(nodePath))
            return p;
        return p[n] === keep ? nodePath + p.slice(n + 1) : null;
    };
    return {tree: out, remap};
}

// Déplace dans `tree` les séparateurs des bords de la zone `path` qu'une
// fenêtre, de cadre `g` au départ, a bougés (cadre `f`), pour un arbre posé
// sur `area`. Un bord ne compte pour bougé qu'au-delà de `tol` px. Renvoie
// vrai si un séparateur a bougé.
export function dragSeparators(tree, path, area, gap, g, f, tol = 0) {
    const moved = (p, q) => Math.abs(p - q) > tol;
    // [axe, taille, sens du séparateur, côté de la zone, bord bougé, position]
    const edges = [
        ['x', 'width', 'v', 'a', moved(f.x + f.width, g.x + g.width), f.x + f.width + Math.floor(gap / 2)],
        ['x', 'width', 'v', 'b', moved(f.x, g.x), f.x - Math.ceil(gap / 2)],
        ['y', 'height', 'h', 'a', moved(f.y + f.height, g.y + g.height), f.y + f.height + Math.floor(gap / 2)],
        ['y', 'height', 'h', 'b', moved(f.y, g.y), f.y - Math.ceil(gap / 2)],
    ];
    let any = false;
    for (const [pos, size, orient, side, changed, at] of edges) {
        if (!changed)
            continue;
        const nodePath = ancestorSplit(tree, path, orient, side);
        if (nodePath === null)
            continue;
        const node = nodeAt(tree, nodePath);
        const r = nodeArea(tree, nodePath, area);
        any = true;
        node.ratio = round3(clamp((at - r[pos]) / r[size], 0.001, 0.999));
    }
    return any;
}

// Arbre pivoté, pour une place qui passe d'un écran paysage à un écran
// portrait ou l'inverse (un groupe envoyé par Super+M / Super+←) : chaque
// séparation verticale devient horizontale et l'inverse, avec la même part
// (`ratio`) ; gauche devient haut, droite devient bas. Les chemins des
// zones ne changent pas, et pivoter deux fois rend l'arbre de départ.
export function rotateTree(n) {
    return isLeaf(n) ? {} : {split: n.split === 'v' ? 'h' : 'v', ratio: n.ratio,
        a: rotateTree(n.a), b: rotateTree(n.b)};
}

// Vrai si la zone de travail `wa` est plus haute que large.
export const isPortrait = wa => wa.height > wa.width;

// Chemins des zones de l'arbre, dans l'ordre de lecture (gauche avant
// droite, haut avant bas).
export function leafOrder(tree) {
    return treeLeaves(tree, {x: 0, y: 0, width: 1000, height: 1000}).map(l => l.path);
}

// Rectangles des zones `paths` d'un arbre posé sur `area` (la place de
// devant d'un carrousel), dans le même ordre : espace `gap` entier contre le
// bord de `area`, moitié de chaque côté d'un séparateur ; les séparateurs
// cèdent aux tailles minimales (`mins`, chemin → {width, height}, comme
// fitTree), sans que l'arbre donné change.
export function groupRects(tree, paths, area, gap = 0, mins = null) {
    const t = cloneTree(tree);
    if (mins)
        fitTree(t, '', area, mins);
    const leaves = treeLeaves(t, area);
    return paths.map(p => insetRect(leaves.find(l => l.path === p)?.raw ?? area, area, gap));
}

// Zone active agrandie (`focus-width`, `focus-height`) : nombre de
// séparateurs de chaque sens entre la racine et la zone `path` (chemin
// normalisé) : {v, h}.
export function pathCounts(tree, path) {
    const k = {v: 0, h: 0};
    let n = tree;
    for (const c of path) {
        if (isLeaf(n))
            break;
        k[n.split]++;
        n = n[c];
    }
    return k;
}

// Part donnée au côté de la zone active par chacun des `count` séparateurs
// d'un même sens de son chemin, pour que la zone ait la part `share` de la
// largeur (séparateurs `v`) ou de la hauteur (`h`) : la largeur d'une zone
// est le produit des parts de ses séparateurs `v`, d'où la racine
// `count`-ième (trois colonnes : 0,6 de la largeur pour chacune).
export const focusShare = (share, count) => count > 0 ? share ** (1 / count) : 1;

// Inverse de focusShare : part de la largeur (ou de la hauteur) quand chaque
// séparateur de ce sens donne `part` (un geste sur un séparateur règle la
// part de son sens).
export const focusShareOf = (part, count) => part ** count;

// Copie de l'arbre où la zone `path` (normalisé) a la part `shares.v` de la
// largeur et `shares.h` de la hauteur : chaque séparateur de son chemin
// donne focusShare de son sens à son côté, l'autre côté le reste, et les
// coupures de l'autre côté gardent leurs proportions. Un sens à 0 garde ses
// coupures réglées. Les tailles minimales sont à faire passer ensuite
// (fitTree).
export function focusTree(tree, path, shares) {
    const t = cloneTree(tree);
    const k = pathCounts(t, path);
    let n = t;
    for (const c of path) {
        if (isLeaf(n))
            break;
        const s = shares[n.split];
        if (s > 0) {
            const r = focusShare(s, k[n.split]);
            n.ratio = c === 'a' ? r : 1 - r;
        }
        n = n[c];
    }
    return t;
}

// Vrai si l'arbre n'a que des séparateurs horizontaux : des bandeaux, sur
// toute la largeur, l'un au-dessus de l'autre.
export function onlyBands(n) {
    return isLeaf(n) || (n.split === 'h' && onlyBands(n.a) && onlyBands(n.b));
}

// Bandeaux (carrousel vertical) : l'arbre `tree` devient une pile de rangées
// égales, une par zone, dans l'ordre de lecture (leafOrder). Renvoie
// {tree, remap} : le nouvel arbre et, pour chaque ancien chemin de zone, son
// nouveau chemin. Un arbre déjà en bandeaux est rendu tel quel.
export function bandTree(tree) {
    const order = leafOrder(tree);
    if (onlyBands(tree))
        return {tree, remap: new Map(order.map(p => [p, p]))};
    const build = n => n === 1 ? {} : {split: 'h', ratio: round3(1 / n), a: {}, b: build(n - 1)};
    const remap = new Map(order.map((p, k) =>
        [p, 'b'.repeat(k) + (k === order.length - 1 ? '' : 'a')]));
    return {tree: build(order.length), remap};
}

// Préférence pour les bandeaux (`prefer-rows`) : vrai si `n` rangées égales
// tiennent dans la hauteur `height`, chacune d'au moins `minHeight` px.
export const rowsFit = (height, n, minHeight) => n > 0 && height / n >= minHeight;

// Nombre de bandeaux d'un espace partagé de `n` fenêtres (sharedLayout) :
// deux fenêtres, deux bandeaux ; trois et plus, la pile à côté de la
// fenêtre principale en compte n - 1.
export const stackCount = n => n >= 3 ? n - 1 : n;

// Vrai si l'arbre est « principale + pile » : une coupure verticale, la
// fenêtre principale seule à gauche, des bandeaux à droite.
export function isMainStack(n) {
    return !isLeaf(n) && n.split === 'v' && isLeaf(n.a) && !isLeaf(n.b) && onlyBands(n.b);
}

// Espace partagé d'un groupe de la place de devant (`prefer-rows`), pour
// garder de grandes largeurs : deux fenêtres l'une au-dessus de l'autre ; trois
// et plus, la fenêtre principale (la première dans l'ordre de lecture) à
// gauche sur toute la hauteur, coupure verticale, et les autres empilées à
// droite en bandeaux égaux, dans l'ordre. Seulement si chaque bandeau garde
// `minHeight` px dans la hauteur `height` (rowsFit) ; sinon l'arbre tel
// quel. Un arbre déjà à cette forme est gardé (ses séparateurs réglés
// aussi). Renvoie {tree, remap} comme bandTree.
export function sharedLayout(tree, height, minHeight) {
    const order = leafOrder(tree);
    const n = order.length;
    const same = {tree, remap: new Map(order.map(p => [p, p]))};
    if (n < 2 || !rowsFit(height, stackCount(n), minHeight))
        return same;
    if (n === 2)
        return bandTree(tree);
    if (isMainStack(tree))
        return same;
    const chain = k => k === 1 ? {} : {split: 'h', ratio: round3(1 / k), a: {}, b: chain(k - 1)};
    const m = n - 1;
    const remap = new Map(order.map((p, k) => [p, k === 0 ? 'a'
        : 'b' + 'b'.repeat(k - 1) + (k === m ? '' : 'a')]));
    return {tree: {split: 'v', ratio: 0.5, a: {}, b: chain(m)}, remap};
}

// ------------------------------------------------------------------ découpages
//
// Découpages des espaces partagés (`shared-layouts`, demande de nzmonzmp du
// 2027-01-02) : pour chaque orientation d'écran ('landscape', 'portrait') et
// chaque nombre de fenêtres, l'arbre d'un groupe de la place de devant. JSON
// {landscape: {"2": arbre, …}, portrait: {…}}. Un nombre absent, ou un arbre
// qui n'a pas ce nombre de zones, n'a pas de découpage.

const orientKey = portrait => portrait ? 'portrait' : 'landscape';

function parseLayouts(json) {
    try {
        const o = JSON.parse(json);
        return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch {
        return {};
    }
}

// Arbre du découpage de `n` fenêtres pour cette orientation, ou null.
export function presetTree(json, portrait, n) {
    const t = parseLayouts(json)[orientKey(portrait)]?.[String(n)];
    return validTree(t) && leafOrder(t).length === n ? cloneTree(t) : null;
}

// JSON où le découpage de `n` fenêtres pour cette orientation devient
// `tree` (parts arrondies au millième) : un séparateur déplacé est retenu.
export function withPreset(json, portrait, n, tree) {
    const o = parseLayouts(json);
    const key = orientKey(portrait);
    const round = t => isLeaf(t) ? {} : {split: t.split, ratio: round3(t.ratio), a: round(t.a), b: round(t.b)};
    o[key] = {...o[key] ?? {}, [String(n)]: round(tree)};
    return JSON.stringify(o);
}

// Groupe `tree` posé sur le découpage `preset` : la k-ième zone dans l'ordre
// de lecture va dans la k-ième zone du découpage (la principale reste la
// première). Renvoie {tree, remap} comme bandTree, ou null si le nombre de
// zones diffère.
export function applyPreset(tree, preset) {
    const from = leafOrder(tree);
    const to = leafOrder(preset);
    if (from.length !== to.length)
        return null;
    return {tree: cloneTree(preset), remap: new Map(from.map((p, k) => [p, to[k]]))};
}
