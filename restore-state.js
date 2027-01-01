// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// État des carrousels gardé d'une session à l'autre, sans dépendance à
// GNOME : testable seul (`gjs -m tests/restore-state.js`). La lecture des
// fenêtres, l'écriture du fichier et la relance des applications sont dans
// restore.js. Voir DESIGN.md, « Restauration des carrousels ».

import {cloneTree, collapseSplit, leafOrder, validTree} from './zone-tree.js';

export const STATE_VERSION = 1;
export const ROLES = ['main', 'vertical'];

// Programme lancé par une ligne de commande de fichier .desktop : le nom du
// premier exécutable, sans son dossier, après `env` et ses VAR=valeur ;
// pour `flatpak run`, l'id de l'application. null si illisible.
export function progName(cmdline) {
    if (typeof cmdline !== 'string')
        return null;
    const words = cmdline.trim().split(/\s+/).filter(Boolean);
    let i = 0;
    if (words[i]?.split('/').pop() === 'env') {
        i++;
        while (i < words.length && (words[i].includes('=') || words[i].startsWith('-')))
            i++;
    }
    const prog = words[i]?.split('/').pop()?.replace(/^["']|["']$/g, '');
    if (!prog)
        return null;
    if (prog === 'flatpak' && words[i + 1] === 'run')
        return words.slice(i + 2).find(w => !w.startsWith('-')) ?? prog;
    return prog;
}

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

// Texte du fichier d'état → {main, vertical}, chacun {connector, windows:
// [{app, title, full, fullscreen}], front, focused, groups: [{members, paths, tree,
// focus, full}]} (indices dans windows), ou null s'il est illisible. Un
// groupe invalide est écarté.
export function parseState(text) {
    let raw;
    try {
        raw = JSON.parse(text);
    } catch {
        return null;
    }
    if (!isObj(raw) || raw.version !== STATE_VERSION || !isObj(raw.carousels))
        return null;
    const out = {};
    for (const role of ROLES) {
        const c = raw.carousels[role];
        if (!isObj(c) || !Array.isArray(c.windows))
            continue;
        // Une entrée illisible : tout le carrousel est écarté (les indices
        // des groupes et de la fenêtre de devant n'y auraient plus de sens).
        if (!c.windows.every(w => isObj(w) && typeof w.app === 'string' && w.app))
            continue;
        const windows = c.windows.map(w => ({
            app: w.app,
            title: typeof w.title === 'string' ? w.title : '',
            full: w.full === true,
            fullscreen: w.fullscreen === true,
        }));
        const n = windows.length;
        const index = v => Number.isInteger(v) && v >= 0 && v < n;
        const groups = (Array.isArray(c.groups) ? c.groups : []).filter(g => isObj(g) &&
            Array.isArray(g.members) && g.members.length >= 2 && g.members.every(index) &&
            new Set(g.members).size === g.members.length &&
            Array.isArray(g.paths) && g.paths.length === g.members.length &&
            validTree(g.tree) && sameSet(leafOrder(g.tree), g.paths))
            .map(g => ({
                members: [...g.members],
                paths: [...g.paths],
                tree: cloneTree(g.tree),
                focus: index(g.focus) && g.members.includes(g.focus) ? g.focus : g.members[0],
                full: g.full === true,
            }));
        // Une fenêtre n'est que dans un groupe : le premier qui la cite.
        const used = new Set();
        const kept = groups.filter(g => {
            if (g.members.some(m => used.has(m)))
                return false;
            g.members.forEach(m => used.add(m));
            return true;
        });
        out[role] = {
            connector: typeof c.connector === 'string' ? c.connector : '',
            windows,
            front: index(c.front) ? c.front : -1,
            focused: c.focused === true,
            groups: kept,
        };
    }
    return out;
}

function sameSet(p, q) {
    return p.length === q.length && p.every(x => q.includes(x));
}

// Entrée attendue qui revient à une fenêtre de l'application `app` au
// titre haché `title` : parmi `cands` ({key, app, title}, dans l'ordre de
// préférence), la première au même titre, sinon la première de
// l'application. Renvoie sa clé, ou null.
export function matchEntry(cands, app, title) {
    const same = cands.filter(c => c.app === app);
    return (same.find(c => title && c.title === title) ?? same[0])?.key ?? null;
}

// Place d'insertion d'une fenêtre de rang enregistré `rank` dans un ordre
// dont `ranks` donne le rang de chaque fenêtre (-1 : fenêtre sans rang) :
// juste avant la première de rang plus grand, sinon juste après la dernière
// de rang plus petit, sinon à la fin.
export function rankInsert(ranks, rank) {
    const after = ranks.findIndex(r => r > rank);
    if (after >= 0)
        return after;
    let last = -1;
    ranks.forEach((r, i) => {
        if (r >= 0 && r < rank)
            last = i;
    });
    return last >= 0 ? last + 1 : ranks.length;
}

// Groupe dont seules les fenêtres `present` (booléens, dans l'ordre de
// `paths`) sont revenues : la zone de chaque absente est retirée, la voisine
// prend sa place. Renvoie {tree, paths, keep} (indices gardés), ou null s'il
// reste moins de deux fenêtres.
export function pruneGroup(tree, paths, present) {
    let t = cloneTree(tree);
    let ps = [...paths];
    const keep = paths.map((p, k) => k).filter(k => present[k]);
    if (keep.length < 2)
        return null;
    for (let k = 0; k < paths.length; k++) {
        if (present[k])
            continue;
        const path = ps[k];
        const parent = path.slice(0, -1);
        const other = path.at(-1) === 'a' ? 'b' : 'a';
        const {tree: nt, remap} = collapseSplit(t, parent, other);
        t = nt;
        ps = ps.map((p, j) => j === k || p === null ? null : remap(p));
    }
    return {tree: t, paths: keep.map(k => ps[k]), keep};
}

// Liste d'un carrousel mise à jour : `current` (les fenêtres présentes,
// dans l'ordre du cercle, [{key, data}]), plus les entrées de `prev` encore
// retenues (`kept(key)` vrai : fenêtre fermée depuis peu, ou attendue au
// démarrage), chacune juste après l'entrée qui la précédait dans `prev`.
// Une fermeture de session ferme les fenêtres une à une : l'état d'avant
// reste ainsi entier.
export function mergeList(prev, current, kept) {
    const out = [...current];
    const here = new Set(current.map(e => e.key));
    let anchor = null; // clé de la dernière entrée de prev déjà placée
    for (const e of prev) {
        if (here.has(e.key)) {
            anchor = e.key;
            continue;
        }
        if (!kept(e.key))
            continue;
        const at = anchor === null ? 0 : out.findIndex(x => x.key === anchor) + 1;
        out.splice(at, 0, e);
        here.add(e.key);
        anchor = e.key;
    }
    return out;
}

// Groupes d'un carrousel mis à jour : ceux du carrousel (`current`, par
// clés), plus ceux de `prev` qui gardent une fenêtre retenue (`kept`, comme
// mergeList) et dont aucune fenêtre présente n'est dans un groupe actuel ;
// toutes leurs fenêtres doivent être dans la liste (`keys`).
export function mergeGroups(prev, current, keys, kept) {
    const inCurrent = new Set(current.flatMap(g => g.keys));
    const out = [...current];
    for (const g of prev) {
        if (!g.keys.every(k => keys.has(k)) || !g.keys.some(kept) ||
            g.keys.some(k => inCurrent.has(k)))
            continue;
        out.push(g);
        g.keys.forEach(k => inCurrent.add(k));
    }
    return out;
}

// Forme écrite d'un carrousel : ses entrées ({key, data: {app, title,
// full, fullscreen}}), ses groupes (par clés), sa fenêtre de devant (clé) ; les clés
// deviennent des indices.
export function packCarousel(connector, list, groups, front, focused) {
    const at = new Map(list.map((e, i) => [e.key, i]));
    return {
        connector,
        windows: list.map(e => ({app: e.data.app, title: e.data.title, full: !!e.data.full,
            fullscreen: !!e.data.fullscreen})),
        front: at.get(front) ?? -1,
        focused: !!focused,
        groups: groups.map(g => ({
            members: g.keys.map(k => at.get(k)),
            paths: [...g.paths],
            tree: cloneTree(g.tree),
            focus: at.get(g.focus) ?? at.get(g.keys[0]),
            full: !!g.full,
        })),
    };
}
