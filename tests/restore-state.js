// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// Tests de l'état des carrousels gardé d'une session à l'autre, sans GNOME
// Shell :
//   gjs -m tests/restore-state.js
// Sortie non nulle à la première erreur.

import System from 'system';

import {matchEntry, mergeGroups, mergeList, packCarousel, parseState, progName, pruneGroup,
    rankInsert} from '../restore-state.js';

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

// Programme d'une ligne de commande (autostart ↔ application).
{
    check('programme simple', progName('terminator -u -T Orgue') === 'terminator', null);
    check('snap par env', progName('env BAMF_DESKTOP_FILE_HINT=/var/lib/snapd/desktop/applications/firefox_firefox.desktop /snap/bin/firefox %u') === 'firefox',
        progName('env BAMF_DESKTOP_FILE_HINT=/x /snap/bin/firefox %u'));
    check('chemin absolu', progName('/usr/bin/signal-desktop --no-sandbox') === 'signal-desktop', null);
    check('flatpak : id de l\'application', progName('/usr/bin/flatpak run --branch=stable org.gnome.Maps') === 'org.gnome.Maps',
        progName('/usr/bin/flatpak run --branch=stable org.gnome.Maps'));
    check('ligne vide', progName('') === null && progName(undefined) === null, null);
}

// Lecture du fichier.
const tree = {split: 'v', ratio: 0.5, a: {}, b: {split: 'h', ratio: 0.5, a: {}, b: {}}};
const file = {
    version: 1,
    carousels: {
        main: {
            connector: 'HDMI-2',
            windows: [{app: 'terminator.desktop', title: 'h1'}, {app: 'org.gnome.Nautilus.desktop', title: 'h2', full: true},
                {app: 'terminator.desktop', title: 'h3'}, {app: 'x.desktop', title: 'h4'}],
            front: 1,
            focused: true,
            groups: [{members: [0, 2, 3], paths: ['a', 'ba', 'bb'], tree, focus: 2}],
        },
        vertical: {connector: 'DP-1', windows: [{app: 'firefox_firefox.desktop', title: 'h5'}], front: 0},
    },
};
{
    const st = parseState(JSON.stringify(file));
    check('lecture : deux carrousels', st && st.main.windows.length === 4 && st.vertical.windows.length === 1, st);
    check('lecture : devant, focus, plein écran', st.main.front === 1 && st.main.focused && !st.vertical.focused &&
        st.main.windows[1].full && !st.main.windows[0].full, st.main);
    check('lecture : groupe gardé', st.main.groups.length === 1 && st.main.groups[0].focus === 2, st.main.groups);
    check('lecture : illisible', parseState('{') === null && parseState('{"version":2,"carousels":{}}') === null, null);
    const bad = JSON.parse(JSON.stringify(file));
    bad.carousels.main.groups[0].paths = ['a', 'b', 'c'];
    bad.carousels.main.groups.push({members: [1, 9], paths: ['a', 'b'], tree: {split: 'v', ratio: 0.5, a: {}, b: {}}});
    check('lecture : groupes invalides écartés', parseState(JSON.stringify(bad)).main.groups.length === 0,
        parseState(JSON.stringify(bad)).main.groups);
    const badWin = JSON.parse(JSON.stringify(file));
    badWin.carousels.main.windows[2] = {title: 'sans app'};
    const sb = parseState(JSON.stringify(badWin));
    check('lecture : entrée sans application, carrousel écarté', !sb.main && sb.vertical, sb);
}

// Une fenêtre qui revient retrouve son entrée.
{
    const cands = [{key: 'a', app: 'terminator.desktop', title: 'h1'}, {key: 'b', app: 'terminator.desktop', title: 'h3'},
        {key: 'c', app: 'firefox_firefox.desktop', title: 'h5'}];
    check('même titre d\'abord', matchEntry(cands, 'terminator.desktop', 'h3') === 'b', null);
    check('sinon la première de l\'application', matchEntry(cands, 'terminator.desktop', 'autre') === 'a', null);
    check('application inconnue', matchEntry(cands, 'gimp.desktop', 'h1') === null, null);
}

// Place dans le cercle selon le rang enregistré.
{
    check('avant le premier rang plus grand', rankInsert([0, 2, -1, 4], 3) === 3, rankInsert([0, 2, -1, 4], 3));
    check('après le dernier rang plus petit', rankInsert([-1, 0, 1, -1], 5) === 3, rankInsert([-1, 0, 1, -1], 5));
    check('sans rang : à la fin', rankInsert([-1, -1], 2) === 2, null);
    check('cercle vide', rankInsert([], 0) === 0, null);
}

// Groupe dont une fenêtre ne revient pas.
{
    const p = pruneGroup(tree, ['a', 'ba', 'bb'], [true, false, true]);
    check('fenêtre absente : sa zone est retirée', p && same(p.paths, ['a', 'b']) && p.tree.split === 'v' &&
        !p.tree.b.split && same(p.keep, [0, 2]), p);
    check('une seule fenêtre revenue : pas de groupe', pruneGroup(tree, ['a', 'ba', 'bb'], [false, false, true]) === null, null);
    const all = pruneGroup(tree, ['a', 'ba', 'bb'], [true, true, true]);
    check('toutes revenues : arbre inchangé', same(all.tree, tree) && same(all.paths, ['a', 'ba', 'bb']), all);
    const first = pruneGroup(tree, ['a', 'ba', 'bb'], [false, true, true]);
    check('première absente : l\'autre côté prend la place', same(first.paths, ['a', 'b']) && first.tree.split === 'h', first);
}

// Fermeture de session : les fenêtres se ferment une à une, l'état d'avant reste.
{
    const e = k => ({key: k, data: {app: `${k}.desktop`, title: k}});
    const prev = [e('A'), e('B'), e('C'), e('D')];
    const dead = new Set(['B', 'C']);
    const m = mergeList(prev, [e('A'), e('D')], k => dead.has(k));
    check('fenêtres fermées gardées à leur place', same(m.map(x => x.key), ['A', 'B', 'C', 'D']), m.map(x => x.key));
    const gone = mergeList(prev, [e('A'), e('D')], () => false);
    check('fenêtres partie ailleurs : retirées', same(gone.map(x => x.key), ['A', 'D']), gone.map(x => x.key));
    const fresh = mergeList(prev, [e('N'), e('D')], k => k !== 'D');
    check('tout fermé sauf D, une nouvelle devant', same(fresh.map(x => x.key), ['A', 'B', 'C', 'N', 'D']) ||
        same(fresh.map(x => x.key), ['N', 'A', 'B', 'C', 'D']), fresh.map(x => x.key));
    const keys = new Set(m.map(x => x.key));
    const g = {keys: ['A', 'B'], paths: ['a', 'b'], tree: {split: 'v', ratio: 0.5, a: {}, b: {}}};
    check('groupe défait par une fermeture : gardé', mergeGroups([g], [], keys, k => dead.has(k)).length === 1, null);
    check('groupe défait par l\'utilisateur : oublié', mergeGroups([g], [], keys, () => false).length === 0, null);
    const g2 = {keys: ['A', 'D'], paths: ['a', 'b'], tree: g.tree};
    check('fenêtre reprise dans un autre groupe : l\'ancien est oublié',
        mergeGroups([g], [g2], keys, k => dead.has(k)).length === 1, null);
    const packed = packCarousel('HDMI-2', m, [g], 'C', true);
    check('écriture : indices', same(packed.groups[0].members, [0, 1]) && packed.front === 2 &&
        packed.windows.length === 4 && packed.focused, packed);
    const back = parseState(JSON.stringify({version: 1, carousels: {main: packed}}));
    check('écriture puis lecture', back.main.groups.length === 1 && back.main.front === 2, back);
}

if (failed) {
    printerr(`${failed} échec(s)`);
    System.exit(1);
}
print('tous les tests passent');
