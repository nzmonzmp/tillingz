// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// tillingz : des zones par écran, découpées par des séparateurs ajustables
// au clavier.
// Voir README.md pour l'usage et DESIGN.md pour le fonctionnement détaillé.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

// Taille minimale (px) d'une zone créée par un nouveau séparateur.
const MIN_ZONE_PX = 300;
// Délais (ms) des vérifications après un placement. Ils s'allongent : une
// application qui a reçu une rafale de tailles (séparateur déplacé en
// répétition) peut mettre près d'une seconde à rattraper la dernière.
const RETRY_DELAYS_MS = [80, 160, 320, 640];
// Tolérance pour reconnaître une fenêtre déjà placée (applications à pas de
// redimensionnement, comme les terminaux).
const ADOPT_TOLERANCE = 24;
// Sous Wayland, une fenêtre n'arrive à sa place qu'une fois que le client a
// accepté la configuration : pendant ce délai, on ne conclut pas qu'elle a
// changé d'écran à la main.
const SETTLE_US = 1000 * 1000;
// Distance au bord d'un écran, en pixels, à laquelle une fenêtre lâchée à la
// souris est rangée dans une zone.
const EDGE_PX = 16;
// Rafraîchissement de l'aperçu pendant un déplacement à la souris.
const PREVIEW_POLL_MS = 30;
const PREVIEW_ANIM_MS = 150;
// Nombre de places retenues par application (une par fenêtre ouverte en même
// temps : deux terminaux côte à côte, plusieurs fenêtres Firefox…).
const MEMORY_SLOTS = 8;
// Après avoir rangé une fenêtre qui s'ouvre, on vérifie à ces instants (ms)
// qu'elle y est toujours : Firefox, par exemple, réapplique ensuite la taille
// et l'état maximisé de sa session.
const RESTORE_CHECKS_MS = [250, 600, 1200, 2500, 4000];
// Une fenêtre qui reste plus grande que sa zone de plus que ça (en pixels),
// après les réessais, a refusé la taille : c'est sa taille minimale.
const REFUSE_TOLERANCE = 4;

const DIRECTIONS = {
    left: {axis: 'x', sign: -1},
    right: {axis: 'x', sign: 1},
    up: {axis: 'y', sign: -1},
    down: {axis: 'y', sign: 1},
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function rectOf(r) {
    return {x: r.x, y: r.y, width: r.width, height: r.height};
}

function sameRect(a, b, tol = 0) {
    return Math.abs(a.x - b.x) <= tol &&
        Math.abs(a.y - b.y) <= tol &&
        Math.abs(a.width - b.width) <= tol &&
        Math.abs(a.height - b.height) <= tol;
}

function center(r) {
    return {x: r.x + r.width / 2, y: r.y + r.height / 2};
}

// Distance d'un point à un intervalle [lo, hi] (0 s'il est dedans).
function distToInterval(v, lo, hi) {
    if (v < lo)
        return lo - v;
    if (v > hi)
        return v - hi;
    return 0;
}

// Choisit parmi `candidates` ({rect, ...}) le plus proche de `src` dans la
// direction `dir`. Un candidat n'est retenu que s'il est entièrement au-delà
// du bord de `src` (à `tol` près). On classe par distance entre bords, puis
// par distance perpendiculaire au point `ref` (le centre de la fenêtre).
function nearestInDirection(src, candidates, dir, ref, tol) {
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

// ------------------------------------------------------------------ dispositions
//
// La disposition d'un écran est un arbre binaire. Un nœud interne est un
// séparateur {split: 'v' | 'h', ratio, a, b} : 'v' coupe en gauche (a) /
// droite (b), 'h' en haut (a) / bas (b), et `ratio` est la part de `a`. Une
// feuille ({}) est une zone. Une zone est désignée par son chemin depuis la
// racine, fait de 'a' et de 'b' ('' si l'écran n'a aucun séparateur).

const isLeaf = n => !n || !n.split;

function cloneTree(n) {
    return isLeaf(n) ? {} : {split: n.split, ratio: n.ratio, a: cloneTree(n.a), b: cloneTree(n.b)};
}

function validTree(n, depth = 0) {
    if (!n || typeof n !== 'object' || Array.isArray(n) || depth > 12)
        return false;
    if (!n.split)
        return true;
    return (n.split === 'v' || n.split === 'h') && typeof n.ratio === 'number' &&
        validTree(n.a, depth + 1) && validTree(n.b, depth + 1);
}

function nodeAt(tree, path) {
    let n = tree;
    for (const c of path) {
        if (isLeaf(n))
            return null;
        n = n[c];
    }
    return n;
}

// Arbre où le nœud `path` est remplacé par `node`.
function withNode(tree, path, node) {
    if (path === '')
        return node;
    const parent = nodeAt(tree, path.slice(0, -1));
    parent[path.at(-1)] = node;
    return tree;
}

// Chemin de zone valide le plus proche de `path` : la zone qui le contient
// si des séparateurs ont été retirés, sa première sous-zone si la zone a été
// coupée depuis.
function normalizePath(tree, path) {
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

function splitArea(node, area) {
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
function treeLeaves(node, area, path = '', out = []) {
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
function nodeArea(tree, path, area) {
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
function ancestorSplit(tree, path, orient, side = null) {
    for (let i = path.length - 1; i >= 0; i--) {
        const p = path.slice(0, i);
        const n = nodeAt(tree, p);
        if (n?.split === orient && (side === null || path[i] === side))
            return p;
    }
    return null;
}

function containsPoint(r, p) {
    return p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
}

// Distance d'un point à un rectangle, puis à son centre (pour départager).
function pointScore(r, p) {
    const c = center(r);
    return [
        distToInterval(p.x, r.x, r.x + r.width) + distToInterval(p.y, r.y, r.y + r.height),
        Math.abs(p.x - c.x) + Math.abs(p.y - c.y),
    ];
}

function closestTo(items, p, rectOfItem) {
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

function leafAt(tree, area, p) {
    const leaves = treeLeaves(tree, area);
    return (leaves.find(l => containsPoint(l.raw, p)) ?? closestTo(leaves, p, l => l.raw)).path;
}

// Retire l'espace entre les fenêtres : `gap` au bord de la zone de travail,
// la moitié de chaque côté d'un séparateur.
function insetRect(raw, wa, gap) {
    const x1 = raw.x === wa.x ? raw.x + gap : raw.x + Math.ceil(gap / 2);
    const y1 = raw.y === wa.y ? raw.y + gap : raw.y + Math.ceil(gap / 2);
    const right = raw.x + raw.width;
    const bottom = raw.y + raw.height;
    const x2 = right === wa.x + wa.width ? right - gap : right - Math.floor(gap / 2);
    const y2 = bottom === wa.y + wa.height ? bottom - gap : bottom - Math.floor(gap / 2);
    return {x: x1, y: y1, width: Math.max(1, x2 - x1), height: Math.max(1, y2 - y1)};
}

const round3 = v => Math.round(v * 1000) / 1000;

export default class TillingzExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._tracked = new Map(); // Meta.Window → {connector, zone, prev, signals, retry}
        this._connectors = new Map(); // index d'écran → connecteur
        this._signals = [];
        this._keys = [];
        this._grab = null;
        this._grabbing = null; // fenêtre en cours de déplacement / redimensionnement
        this._pendingFrames = new Map(); // acteur → id du signal first-frame
        this._cancellable = new Gio.Cancellable();
        this._monitorManager = global.backend.get_monitor_manager();

        this._bindKeys();
        this._disableEdgeTiling();

        this._connect(Main.layoutManager, 'monitors-changed',
            () => this._refreshConnectors());
        this._connect(global.display, 'workareas-changed',
            () => this._reapplyAll());
        this._connect(global.display, 'grab-op-begin',
            (_d, win, op) => this._onGrabBegin(win, op));
        this._connect(global.display, 'grab-op-end',
            (_d, win, op) => this._onGrabEnd(win, op));
        this._connect(global.display, 'window-created',
            (_d, win) => this._onWindowCreated(win));
        for (const key of ['gap', 'layouts', 'ratios',
            'ratio-limit-vertical', 'ratio-limit-horizontal']) {
            this._connect(this._settings, `changed::${key}`,
                () => this._reapplyAll());
        }
        this._connect(this._settings, 'changed::orientation-overrides',
            () => this._onOverridesChanged());

        this._refreshConnectors();
    }

    disable() {
        for (const name of this._keys)
            Main.wm.removeKeybinding(name);
        this._keys = [];

        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];

        for (const [actor, ids] of this._pendingFrames) {
            for (const id of ids)
                actor.disconnect(id);
        }
        this._pendingFrames = null;

        for (const win of [...this._tracked.keys()])
            this._untrack(win);
        this._tracked = null;

        this._stopPreview();
        if (this._dropIdle) {
            GLib.source_remove(this._dropIdle);
            this._dropIdle = 0;
        }
        this._restoreEdgeTiling();

        this._cancellable.cancel();
        this._cancellable = null;
        this._connectors = null;
        this._grab = null;
        this._grabbing = null;
        this._monitorManager = null;
        this._settings = null;
    }

    // ---------------------------------------------------------------- outils

    _connect(obj, signal, handler) {
        this._signals.push([obj, obj.connect(signal, handler)]);
    }

    // Le collage natif de mutter (moitiés à 50 %, aperçu qui ne correspond
    // pas aux zones) est coupé tant que tillingz est actif. Le drapeau est
    // gardé dans nos réglages pour pouvoir le rétablir même après un plantage.
    _disableEdgeTiling() {
        this._mutterSettings = new Gio.Settings({schema_id: 'org.gnome.mutter'});
        if (this._mutterSettings.get_boolean('edge-tiling')) {
            this._settings.set_boolean('edge-tiling-disabled', true);
            this._mutterSettings.set_boolean('edge-tiling', false);
        }
    }

    _restoreEdgeTiling() {
        if (this._settings.get_boolean('edge-tiling-disabled')) {
            this._mutterSettings.set_boolean('edge-tiling', true);
            this._settings.set_boolean('edge-tiling-disabled', false);
        }
        this._mutterSettings = null;
    }

    _bindKeys() {
        const actions = {
            'move-up': () => this._moveFocused('up'),
            'move-left': () => this._moveFocused('left'),
            'move-down': () => this._moveFocused('down'),
            'move-right': () => this._moveFocused('right'),
            'toggle-full': () => this._toggleFocused(),
            'separator-up': () => this._moveSeparator('up'),
            'separator-left': () => this._moveSeparator('left'),
            'separator-down': () => this._moveSeparator('down'),
            'separator-right': () => this._moveSeparator('right'),
            'ratio-reset': () => this._resetRatio(),
            'split-vertical': () => this._splitZone('v'),
            'split-horizontal': () => this._splitZone('h'),
            'unsplit-vertical': () => this._unsplitZone('v'),
            'unsplit-horizontal': () => this._unsplitZone('h'),
            'focus-up': () => this._focusDirection('up'),
            'focus-left': () => this._focusDirection('left'),
            'focus-down': () => this._focusDirection('down'),
            'focus-right': () => this._focusDirection('right'),
        };
        for (const [name, handler] of Object.entries(actions)) {
            Main.wm.addKeybinding(name, this._settings,
                Meta.KeyBindingFlags.NONE, Shell.ActionMode.NORMAL, handler);
            this._keys.push(name);
        }
    }

    // --------------------------------------------------------------- écrans

    // Les connecteurs (HDMI-2, DP-1…) ne sont exposés que par l'interface
    // D-Bus DisplayConfig de mutter. L'appel est asynchrone : on ne doit
    // jamais attendre de manière synchrone un service du processus courant.
    _refreshConnectors() {
        Gio.DBus.session.call(
            'org.gnome.Mutter.DisplayConfig',
            '/org/gnome/Mutter/DisplayConfig',
            'org.gnome.Mutter.DisplayConfig',
            'GetCurrentState',
            null, null, Gio.DBusCallFlags.NONE, -1, this._cancellable,
            (conn, res) => {
                let connectors = [];
                try {
                    const reply = conn.call_finish(res);
                    const monitors = reply.get_child_value(1);
                    for (let i = 0; i < monitors.n_children(); i++) {
                        connectors.push(monitors.get_child_value(i)
                            .get_child_value(0).get_child_value(0)
                            .get_string()[0]);
                    }
                } catch (e) {
                    if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        return;
                    console.warn(`tillingz: connecteurs introuvables : ${e.message}`);
                }
                this._connectors.clear();
                for (const c of connectors) {
                    const index = this._monitorManager.get_monitor_for_connector(c);
                    if (index >= 0)
                        this._connectors.set(index, c);
                }
                this._reapplyAll();
                this._adoptWindows();
            });
    }

    _connectorOf(index) {
        return this._connectors.get(index) ?? `monitor-${index}`;
    }

    _indexOf(connector) {
        for (let i = 0; i < global.display.get_n_monitors(); i++) {
            if (this._connectorOf(i) === connector)
                return i;
        }
        return -1;
    }

    _monitor(index) {
        const connector = this._connectorOf(index);
        const geometry = global.display.get_monitor_geometry(index);
        const workArea = global.workspace_manager.get_active_workspace()
            .get_work_area_for_monitor(index);
        const override = this._settings.get_value('orientation-overrides')
            .deep_unpack()[connector];
        let cut;
        if (override === 'vertical' || override === 'horizontal')
            cut = override;
        else
            cut = geometry.width >= geometry.height ? 'vertical' : 'horizontal';
        return {index, connector, geometry: rectOf(geometry), workArea: rectOf(workArea), cut};
    }

    _monitors() {
        const list = [];
        for (let i = 0; i < global.display.get_n_monitors(); i++)
            list.push(this._monitor(i));
        return list;
    }

    // Écran de la fenêtre active, sinon écran sous le pointeur.
    _currentMonitor() {
        const win = global.display.focus_window;
        const index = win ? win.get_monitor() : global.display.get_current_monitor();
        return this._monitor(index >= 0 ? index : 0);
    }

    // ----------------------------------------------------------- dispositions

    _layouts() {
        try {
            const l = JSON.parse(this._settings.get_string('layouts'));
            return l && typeof l === 'object' && !Array.isArray(l) ? l : {};
        } catch {
            return {};
        }
    }

    // Disposition de l'écran `mon` (copie modifiable). Par défaut : un
    // séparateur dans le sens de la coupure de l'écran, au ratio de
    // l'ancienne clé `ratios` s'il y en a un.
    _layout(mon) {
        const stored = this._layouts()[mon.connector];
        if (validTree(stored))
            return cloneTree(stored);
        const split = mon.cut === 'vertical' ? 'v' : 'h';
        const old = this._settings.get_value('ratios').deep_unpack()[mon.connector];
        const [lo, hi] = this._ratioBounds(split);
        const ratio = typeof old === 'number' ? clamp(old, lo, hi) : 0.5;
        return {split, ratio, a: {}, b: {}};
    }

    // Enregistre la disposition ; changed::layouts replace les fenêtres.
    // Renvoie faux si rien n'a changé (aucun signal émis).
    _saveLayout(mon, tree) {
        const layouts = this._layouts();
        layouts[mon.connector] = tree;
        const text = JSON.stringify(layouts);
        if (text === this._settings.get_string('layouts'))
            return false;
        this._settings.set_string('layouts', text);
        return true;
    }

    // Le sens de la coupure principale suit le réglage de l'écran.
    _onOverridesChanged() {
        const layouts = this._layouts();
        let changed = false;
        for (const mon of this._monitors()) {
            const tree = layouts[mon.connector];
            const split = mon.cut === 'vertical' ? 'v' : 'h';
            if (validTree(tree) && tree.split && tree.split !== split) {
                tree.split = split;
                changed = true;
            }
        }
        if (changed)
            this._settings.set_string('layouts', JSON.stringify(layouts));
        else
            this._reapplyAll();
    }

    // Bornes du ratio d'un séparateur : [limite, 1 - limite], selon son sens.
    _ratioBounds(orient) {
        const limit = this._settings.get_double(
            `ratio-limit-${orient === 'v' ? 'vertical' : 'horizontal'}`);
        return [limit, 1 - limit];
    }

    // `user` : changement demandé par l'utilisateur. On retient d'où venait
    // le séparateur, pour pouvoir y revenir si une fenêtre refuse sa taille
    // (voir _onRefused).
    _setNodeRatio(mon, tree, nodePath, ratio, user = true) {
        const node = nodeAt(tree, nodePath);
        const [lo, hi] = this._ratioBounds(node.split);
        if (user)
            this._lastMove = {connector: mon.connector, path: nodePath, from: node.ratio};
        node.ratio = round3(clamp(ratio, lo, hi));
        // Ratio inchangé (butée) : pas de signal, on replace quand même les
        // fenêtres (l'une a pu être redimensionnée à la souris).
        if (!this._saveLayout(mon, tree))
            this._reapplyAll();
    }

    // Zone de référence pour les raccourcis de séparateur : celle de la
    // fenêtre active, sinon celle sous le pointeur.
    _activeZone() {
        const win = this._focused();
        if (win) {
            const entry = this._entry(win);
            const index = entry ? this._indexOf(entry.connector) : win.get_monitor();
            const mon = this._monitor(index >= 0 ? index : 0);
            const tree = this._layout(mon);
            if (entry && entry.zone !== 'full')
                return {mon, tree, path: normalizePath(tree, entry.zone)};
            if (entry?.prev != null)
                return {mon, tree, path: normalizePath(tree, entry.prev)};
            return {mon, tree, path: leafAt(tree, mon.workArea, center(win.get_frame_rect()))};
        }
        const mon = this._currentMonitor();
        const tree = this._layout(mon);
        const [x, y] = global.get_pointer();
        return {mon, tree, path: leafAt(tree, mon.workArea, {x, y})};
    }

    // Déplace le séparateur le plus proche de la zone active dans la
    // direction `dir` : vertical pour ← →, horizontal pour ↑ ↓.
    _moveSeparator(dir) {
        const {axis, sign} = DIRECTIONS[dir];
        const {mon, tree, path} = this._activeZone();
        const nodePath = ancestorSplit(tree, path, axis === 'x' ? 'v' : 'h');
        if (nodePath === null)
            return;
        const step = this._settings.get_double('step');
        this._setNodeRatio(mon, tree, nodePath, nodeAt(tree, nodePath).ratio + sign * step);
    }

    // Uniformise les zones de l'écran courant : chaque séparateur partage sa
    // place au prorata du nombre de colonnes (ou de rangées) de chaque côté,
    // pour que toutes les zones d'une même rangée aient la même largeur (et
    // celles d'une même colonne la même hauteur). Borné par les limites.
    _resetRatio() {
        const {mon, tree} = this._activeZone();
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
            const [lo, hi] = this._ratioBounds(n.split);
            n.ratio = round3(Math.min(hi, Math.max(lo, sa / (sa + span(n.b, n.split)))));
            equalize(n.a);
            equalize(n.b);
        };
        equalize(tree);
        if (!this._saveLayout(mon, tree))
            this._reapplyAll();
    }

    // Coupe la zone active en deux (`orient` : 'v' gauche / droite, 'h'
    // haut / bas). Ses fenêtres vont dans la première moitié.
    _splitZone(orient) {
        const {mon, tree, path} = this._activeZone();
        const area = nodeArea(tree, path, mon.workArea);
        if ((orient === 'v' ? area.width : area.height) < 2 * MIN_ZONE_PX)
            return;
        this._saveLayout(mon, withNode(tree, path, {split: orient, ratio: 0.5, a: {}, b: {}}));
    }

    // Retire le séparateur d'orientation `orient` le plus proche de la zone
    // active : le côté de la zone active s'étend sur toute la place. Les
    // fenêtres de l'autre côté vont dans la zone qui recouvre maintenant
    // leur ancien emplacement.
    _unsplitZone(orient) {
        const {mon, tree, path} = this._activeZone();
        const nodePath = ancestorSplit(tree, path, orient);
        if (nodePath === null)
            return;
        const wa = mon.workArea;
        const side = path[nodePath.length];
        const oldLeaves = treeLeaves(tree, wa);
        const newTree = withNode(cloneTree(tree), nodePath,
            cloneTree(nodeAt(tree, nodePath)[side]));
        const remap = p => {
            if (typeof p !== 'string' || p.length <= nodePath.length || !p.startsWith(nodePath))
                return p;
            if (p[nodePath.length] === side)
                return nodePath + p.slice(nodePath.length + 1);
            const old = oldLeaves.find(l => l.path === normalizePath(tree, p));
            return old ? leafAt(newTree, wa, center(old.raw)) : nodePath;
        };
        for (const entry of this._tracked.values()) {
            if (entry.connector !== mon.connector)
                continue;
            if (entry.zone !== 'full')
                entry.zone = remap(entry.zone);
            entry.prev = remap(entry.prev);
        }
        const m = this._memory();
        for (const key of Object.keys(m)) {
            const mem = this._appMemory(m, key);
            mem.slots = mem.slots.map(s => s && s.connector === mon.connector && s.zone !== 'full'
                ? {connector: s.connector, zone: remap(s.zone)} : s);
            m[key] = mem;
        }
        this._saveMemory(m);
        this._saveLayout(mon, newTree);
    }

    // ----------------------------------------------------------------- zones

    // Zones de l'écran : [{mon, path, raw, rect}], `rect` tenant compte de
    // l'espace entre les fenêtres.
    _zones(mon, tree = this._layout(mon)) {
        const gap = this._settings.get_int('gap');
        return treeLeaves(tree, mon.workArea).map(l =>
            ({mon, path: l.path, raw: l.raw, rect: insetRect(l.raw, mon.workArea, gap)}));
    }

    _allZones() {
        return this._monitors().flatMap(mon => this._zones(mon));
    }

    // Rectangle de la zone `path` (corrigé si la disposition a changé).
    _zoneRect(mon, path) {
        const tree = this._layout(mon);
        const p = normalizePath(tree, path);
        return this._zones(mon, tree).find(z => z.path === p).rect;
    }

    _leafAt(mon, p) {
        return leafAt(this._layout(mon), mon.workArea, p);
    }

    // Zones de l'écran qui touchent son bord dans la direction `dir`.
    _sideZones(mon, dir) {
        const wa = mon.workArea;
        return this._zones(mon).filter(({raw}) => {
            switch (dir) {
            case 'left': return raw.x === wa.x;
            case 'right': return raw.x + raw.width === wa.x + wa.width;
            case 'up': return raw.y === wa.y;
            default: return raw.y + raw.height === wa.y + wa.height;
            }
        });
    }

    // ------------------------------------------------------------ fenêtres

    _isManageable(win) {
        return win &&
            win.get_window_type() === Meta.WindowType.NORMAL &&
            !win.get_transient_for() &&
            !win.is_attached_dialog() &&
            // Bureau (DING), docks, etc. : sous Wayland, la fenêtre du bureau
            // est de type NORMAL, seul skip_taskbar la distingue.
            !win.is_skip_taskbar() &&
            // allows_resize() est faux pour une fenêtre maximisée.
            (win.allows_resize() || win.can_maximize());
    }

    _isMaximized(win) {
        return win.get_maximized() === Meta.MaximizeFlags.BOTH;
    }

    _focused() {
        const win = global.display.focus_window;
        return this._isManageable(win) ? win : null;
    }

    // Entrée de suivi, invalidée si l'utilisateur a changé l'état de la
    // fenêtre par d'autres moyens (maximisation à la souris, etc.).
    _entry(win) {
        const entry = this._tracked.get(win);
        if (!entry)
            return null;
        if (this._indexOf(entry.connector) < 0) {
            this._untrack(win);
            return null;
        }
        // Maximisée ou démaximisée hors de tillingz : sa place est vidée, pour
        // que la prochaine la réutilise au lieu d'en ajouter une.
        if ((entry.zone === 'full') !== this._isMaximized(win)) {
            this._release(win);
            return null;
        }
        return entry;
    }

    _track(win, connector, zone, prev = null) {
        let entry = this._tracked.get(win);
        if (!entry) {
            entry = {signals: [], retry: 0, settleUntil: 0, app: this._appKey(win)};
            entry.signals.push(win.connect('unmanaged', () => this._untrack(win)));
            entry.signals.push(win.connect('position-changed',
                () => this._onPositionChanged(win)));
            this._tracked.set(win, entry);
        }
        entry.connector = connector;
        entry.zone = zone;
        entry.prev = prev;
        this._remember(win, entry);
        return entry;
    }

    // Fenêtre libérée par l'utilisateur (déplacée à la souris) : elle sort de
    // la table et sa zone est oubliée pour son application.
    _release(win) {
        const entry = this._tracked.get(win);
        if (entry)
            this._forget(entry);
        this._untrack(win);
    }

    _untrack(win) {
        const entry = this._tracked.get(win);
        if (!entry)
            return;
        for (const id of entry.signals)
            win.disconnect(id);
        if (entry.retry)
            GLib.source_remove(entry.retry);
        for (const id of entry.guards ?? [])
            GLib.source_remove(id);
        this._tracked.delete(win);
        if (this._grab?.win === win)
            this._grab = null;
    }

    // Une fenêtre envoyée à la main sur un autre écran sort de la table.
    _onPositionChanged(win) {
        const entry = this._tracked.get(win);
        if (!entry || this._grab || GLib.get_monotonic_time() < entry.settleUntil)
            return;
        const index = this._indexOf(entry.connector);
        // Simple sortie de la table, sans oubli : un écran mis en veille ou
        // débranché déplace aussi les fenêtres.
        if (index >= 0 && win.get_monitor() !== index)
            this._untrack(win);
    }

    _settle(win) {
        const entry = this._tracked.get(win);
        if (entry)
            entry.settleUntil = GLib.get_monotonic_time() + SETTLE_US;
    }

    _place(win, rect) {
        this._settle(win);
        if (win.is_fullscreen())
            win.unmake_fullscreen();
        if (win.get_maximized())
            win.unmaximize(Meta.MaximizeFlags.BOTH);
        win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
        this._scheduleRetry(win, rect, 0);
    }

    // Sous Wayland, certaines applications ignorent le premier
    // move_resize_frame qui suit un démaximisage, ou en ratent un dans une
    // rafale : on vérifie, et on redemande la taille tant qu'elle n'y est pas.
    // `previous` est le cadre vu à la vérification précédente.
    _scheduleRetry(win, rect, attempt, previous = null) {
        const entry = this._tracked.get(win);
        if (!entry)
            return;
        if (entry.retry)
            GLib.source_remove(entry.retry);
        entry.retry = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RETRY_DELAYS_MS[attempt], () => {
            entry.retry = 0;
            if (this._tracked?.get(win) !== entry || entry.zone === 'full')
                return GLib.SOURCE_REMOVE;
            const frame = rectOf(win.get_frame_rect());
            if (sameRect(frame, rect))
                return GLib.SOURCE_REMOVE;
            if (attempt + 1 < RETRY_DELAYS_MS.length) {
                this._settle(win);
                if (win.get_maximized())
                    win.unmaximize(Meta.MaximizeFlags.BOTH);
                win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
                this._scheduleRetry(win, rect, attempt + 1, frame);
            } else if (previous && sameRect(frame, previous)) {
                // Taille stable mais différente de la zone : l'application
                // refuse (taille minimale, ou pas de redimensionnement des
                // terminaux).
                this._onRefused(win, entry, rect);
            } else {
                // Encore en mouvement : une dernière demande, sans suivi.
                this._settle(win);
                win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    // La fenêtre est restée plus grande que sa zone le long du dernier
    // séparateur déplacé : l'application refuse d'être plus petite. Le
    // séparateur recule d'autant, sans dépasser sa position d'avant ce
    // déplacement (pas d'aller-retour si deux fenêtres voisines sont trop
    // grandes toutes les deux).
    _onRefused(win, entry, rect) {
        if (entry.zone === 'full' || win.minimized ||
            !win.located_on_workspace(global.workspace_manager.get_active_workspace()))
            return;
        const index = this._indexOf(entry.connector);
        const move = this._lastMove;
        if (index < 0 || move?.connector !== entry.connector)
            return;
        const mon = this._monitor(index);
        const tree = this._layout(mon);
        const node = nodeAt(tree, move.path);
        const path = normalizePath(tree, entry.zone);
        if (isLeaf(node) || path.length <= move.path.length || !path.startsWith(move.path))
            return;
        const size = node.split === 'v' ? 'width' : 'height';
        const extra = win.get_frame_rect()[size] - rect[size];
        if (extra <= REFUSE_TOLERANCE)
            return;
        const delta = extra / nodeArea(tree, move.path, mon.workArea)[size];
        let target;
        if (path[move.path.length] === 'a') {
            target = Math.min(Math.ceil((node.ratio + delta) * 1000) / 1000,
                Math.max(move.from, node.ratio));
            if (target <= node.ratio)
                return;
        } else {
            target = Math.max(Math.floor((node.ratio - delta) * 1000) / 1000,
                Math.min(move.from, node.ratio));
            if (target >= node.ratio)
                return;
        }
        this._setNodeRatio(mon, tree, move.path, target, false);
    }

    _maximizeOn(win, mon) {
        this._settle(win);
        if (win.get_monitor() !== mon.index)
            win.move_to_monitor(mon.index);
        win.maximize(Meta.MaximizeFlags.BOTH);
    }

    _placeZone(win, mon, path, prev = null) {
        const tree = this._layout(mon);
        const p = normalizePath(tree, path);
        this._track(win, mon.connector, p, prev);
        this._place(win, this._zones(mon, tree).find(z => z.path === p).rect);
    }

    _reapplyAll() {
        if (!this._tracked)
            return;
        for (const [win, entry] of [...this._tracked]) {
            const index = this._indexOf(entry.connector);
            if (index < 0) {
                this._untrack(win);
                continue;
            }
            // Maximisée ou en plein écran par l'utilisateur depuis : on n'y
            // touche pas (_entry la libérera à la prochaine action).
            if (entry.zone === 'full' || win.get_maximized() || win.is_fullscreen())
                continue;
            const mon = this._monitor(index);
            const tree = this._layout(mon);
            const path = normalizePath(tree, entry.zone);
            if (path !== entry.zone) {
                // Zone coupée ou fusionnée : la fenêtre en change.
                entry.zone = path;
                this._remember(win, entry);
            }
            this._place(win, this._zones(mon, tree).find(z => z.path === path).rect);
        }
    }

    // Reprend les fenêtres déjà posées dans une zone (après un verrouillage
    // d'écran, qui désactive les extensions, par exemple).
    _adoptWindows() {
        const zones = this._allZones();
        for (const actor of global.get_window_actors()) {
            const win = actor.get_meta_window();
            if (!this._isManageable(win) || this._tracked.has(win) || win.get_maximized())
                continue;
            const frame = win.get_frame_rect();
            const match = zones.find(z => sameRect(frame, z.rect, ADOPT_TOLERANCE));
            if (match)
                this._track(win, match.mon.connector, match.path);
        }
    }

    // ------------------------------------------------------------- mémoire

    // Chaque application garde une liste ordonnée de places ({connector,
    // zone}), une par fenêtre qu'elle a eue rangée en même temps. Une fenêtre
    // suivie retient l'indice de sa place (entry.slot) : la déplacer au
    // clavier met à jour sa place sans changer l'ordre de la liste.
    //
    // À l'ouverture, une fenêtre prend la première place qu'aucune autre
    // fenêtre ouverte de l'application ne tient. Les fenêtres rouvertes
    // ensemble (session Firefox) retrouvent donc chacune la leur, dans
    // l'ordre où elles s'ouvrent. Si toutes les places sont tenues, elle va
    // à la dernière place utilisée par l'application.

    _appKey(win) {
        const app = Shell.WindowTracker.get_default().get_window_app(win);
        const id = app?.get_id();
        // Les applications sans fichier .desktop ont un id « window:N »
        // qui change à chaque lancement.
        if (id && !id.startsWith('window:'))
            return id;
        const cls = win.get_wm_class();
        return cls ? `wm_class:${cls}` : null;
    }

    _memory() {
        try {
            const m = JSON.parse(this._settings.get_string('window-memory'));
            return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
        } catch {
            return {};
        }
    }

    _saveMemory(m) {
        const text = JSON.stringify(m);
        if (text !== this._settings.get_string('window-memory'))
            this._settings.set_string('window-memory', text);
    }

    _appMemory(m, key) {
        const v = m[key];
        let mem = {slots: [], last: 0};
        if (Array.isArray(v)) // ancien format : liste seule
            mem = {slots: v, last: 0};
        else if (v && Array.isArray(v.slots))
            mem = {slots: v.slots, last: Number.isInteger(v.last) ? v.last : 0};
        // Anciens noms des deux demi-zones.
        const zones = {first: 'a', second: 'b'};
        mem.slots = mem.slots.map(s => s && typeof s.zone === 'string'
            ? {connector: s.connector, zone: zones[s.zone] ?? s.zone} : null);
        return mem;
    }

    // Indices des places tenues par les fenêtres ouvertes de `key`, sauf `except`.
    _claimed(key, except) {
        const claimed = new Set();
        for (const [win, entry] of this._tracked ?? []) {
            if (win !== except && entry.app === key && Number.isInteger(entry.slot))
                claimed.add(entry.slot);
        }
        return claimed;
    }

    _remember(win, entry) {
        if (!this._settings.get_boolean('remember-windows') || !entry.app)
            return;
        const m = this._memory();
        const mem = this._appMemory(m, entry.app);
        const slot = {connector: entry.connector, zone: entry.zone};
        let i = entry.slot;
        if (!Number.isInteger(i) || i >= mem.slots.length) {
            // Pas encore de place : une place libre identique, sinon une
            // place vide, sinon une nouvelle, sinon la plus ancienne libre.
            const claimed = this._claimed(entry.app, win);
            const free = j => !claimed.has(j);
            i = mem.slots.findIndex((s, j) => free(j) && s &&
                s.connector === slot.connector && s.zone === slot.zone);
            if (i < 0)
                i = mem.slots.findIndex((s, j) => free(j) && !s);
            if (i < 0 && mem.slots.length < MEMORY_SLOTS)
                i = mem.slots.length;
            if (i < 0)
                i = mem.slots.findIndex((_s, j) => free(j));
            if (i < 0)
                return;
        }
        mem.slots[i] = slot;
        mem.last = i;
        entry.slot = i;
        m[entry.app] = mem;
        this._saveMemory(m);
    }

    // La place de la fenêtre est vidée (sans décaler celles des autres).
    _forget(entry) {
        if (!entry.app || !Number.isInteger(entry.slot))
            return;
        const m = this._memory();
        const mem = this._appMemory(m, entry.app);
        if (entry.slot < mem.slots.length)
            mem.slots[entry.slot] = null;
        entry.slot = undefined;
        while (mem.slots.length && !mem.slots[mem.slots.length - 1])
            mem.slots.pop();
        if (mem.slots.length === 0) {
            delete m[entry.app];
        } else {
            if (!mem.slots[mem.last])
                mem.last = mem.slots.findIndex(Boolean);
            m[entry.app] = mem;
        }
        this._saveMemory(m);
    }

    // On attend la première image : l'application est alors connue et la
    // fenêtre a sa taille initiale.
    _onWindowCreated(win) {
        const actor = win.get_compositor_private();
        if (!actor)
            return;
        const done = () => {
            for (const id of this._pendingFrames?.get(actor) ?? [])
                actor.disconnect(id);
            this._pendingFrames?.delete(actor);
        };
        const ids = [
            actor.connect('first-frame', () => {
                done();
                this._restore(win);
            }),
            actor.connect('destroy', done),
        ];
        this._pendingFrames.set(actor, ids);
    }

    _restore(win) {
        if (!this._tracked || !this._settings.get_boolean('remember-windows'))
            return;
        if (!this._isManageable(win) || this._tracked.has(win))
            return;
        const key = this._appKey(win);
        if (!key)
            return;
        const mem = this._appMemory(this._memory(), key);
        const usable = s => s && this._indexOf(s.connector) >= 0;
        const claimed = this._claimed(key, win);
        const free = mem.slots.filter((s, j) => !claimed.has(j) && usable(s));
        // Indice : une fenêtre qui s'ouvre déjà maximisée (état restauré par
        // l'application) prend de préférence une place plein écran, et
        // inversement. Sinon, l'ordre de la liste décide.
        const maximized = this._isMaximized(win);
        let slot = free.find(s => (s.zone === 'full') === maximized) ?? free[0];
        if (!slot)
            slot = usable(mem.slots[mem.last]) ? mem.slots[mem.last] : mem.slots.find(usable);
        if (!slot)
            return;
        const mon = this._monitor(this._indexOf(slot.connector));
        if (slot.zone === 'full')
            this._expand(win, mon, null);
        else
            this._placeZone(win, mon, slot.zone);
        this._guardRestore(win);
    }

    _guardRestore(win) {
        const entry = this._tracked.get(win);
        if (!entry)
            return;
        entry.guards = RESTORE_CHECKS_MS.map(ms => {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                entry.guards = entry.guards.filter(g => g !== id);
                if (this._tracked?.get(win) === entry && this._grabbing !== win)
                    this._enforce(win, entry);
                return GLib.SOURCE_REMOVE;
            });
            return id;
        });
    }

    // Remet la fenêtre dans sa zone si l'application l'en a sortie.
    _enforce(win, entry) {
        const index = this._indexOf(entry.connector);
        if (index < 0)
            return;
        const mon = this._monitor(index);
        if (entry.zone === 'full') {
            if (!this._isMaximized(win) || win.get_monitor() !== index)
                this._maximizeOn(win, mon);
            return;
        }
        const rect = this._zoneRect(mon, entry.zone);
        if (win.get_maximized() || win.is_fullscreen() ||
            !sameRect(win.get_frame_rect(), rect, ADOPT_TOLERANCE))
            this._place(win, rect);
    }

    // -------------------------------------------------------------- actions

    _expand(win, mon, prev) {
        this._track(win, mon.connector, 'full', prev);
        this._maximizeOn(win, mon);
    }

    // Donne le focus à la fenêtre visible la plus proche dans la direction
    // `dir`, tous écrans confondus. Les candidats sont parcourus dans l'ordre
    // d'utilisation récente : à égalité, la plus récemment utilisée gagne.
    _focusDirection(dir) {
        const win = global.display.focus_window;
        if (!win)
            return;
        const workspace = global.workspace_manager.get_active_workspace();
        const candidates = global.display
            .get_tab_list(Meta.TabList.NORMAL, workspace)
            .filter(w => w !== win && !w.minimized && w.showing_on_its_workspace())
            .map(w => ({win: w, rect: rectOf(w.get_frame_rect())}));
        const src = rectOf(win.get_frame_rect());
        const tol = 2 * this._settings.get_int('gap') + 2;
        const target = nearestInDirection(src, candidates, dir, center(src), tol);
        target?.win.activate(global.get_current_time());
    }

    // Règles, déduites de la géométrie des zones :
    // - une zone va vers la zone voisine dans la direction, y compris sur
    //   l'écran d'à côté ; vers le haut ou le bas, sans voisine sur son
    //   écran, elle passe en plein écran ;
    // - depuis le plein écran, une flèche ramène dans la zone de l'écran qui
    //   est de ce côté. Si toutes les zones en sont (← → sur un écran coupé
    //   en haut / bas, ↑ ↓ sur un écran coupé en gauche / droite), ← → vont
    //   sur l'écran voisin, ↑ ↓ ramènent dans la zone d'avant ;
    // - une fenêtre libre va dans la zone de son écran qui est de ce côté, ou
    //   en plein écran pour ↑ ↓ si toutes les zones en sont.
    _moveFocused(dir) {
        const win = this._focused();
        if (!win)
            return;
        const tol = 2 * this._settings.get_int('gap') + 2;
        const ref = center(win.get_frame_rect());
        const horizontal = DIRECTIONS[dir].axis === 'x';
        let entry = this._entry(win);

        if (!entry) {
            const mon = this._monitor(win.get_monitor());
            if (this._isMaximized(win)) {
                // Maximisée hors de tillingz : on la traite comme plein écran.
                entry = this._track(win, mon.connector, 'full', null);
            } else {
                const zones = this._zones(mon);
                const side = this._sideZones(mon, dir);
                if (side.length < zones.length)
                    this._placeZone(win, mon, closestTo(side, ref, z => z.raw).path);
                else if (horizontal)
                    this._placeZone(win, mon, this._leafAt(mon, ref));
                else
                    this._expand(win, mon, this._leafAt(mon, ref));
                return;
            }
        }

        const index = this._indexOf(entry.connector);
        const mon = this._monitor(index);
        const tree = this._layout(mon);

        if (entry.zone === 'full') {
            const prev = entry.prev != null ? normalizePath(tree, entry.prev) : null;
            const zones = this._zones(mon, tree);
            const side = this._sideZones(mon, dir);
            if (side.length < zones.length) {
                const z = side.find(s => s.path === prev) ?? closestTo(side, ref, s => s.raw);
                this._placeZone(win, mon, z.path);
                return;
            }
            if (horizontal) {
                const candidates = this._allZones().filter(z => z.mon.index !== index);
                const target = nearestInDirection(mon.workArea, candidates, dir, ref, tol);
                if (target) {
                    this._placeZone(win, target.mon, target.path);
                    return;
                }
            }
            this._placeZone(win, mon, prev ?? this._leafAt(mon, ref));
            return;
        }

        const path = normalizePath(tree, entry.zone);
        const src = this._zones(mon, tree).find(z => z.path === path).rect;
        const others = this._allZones().filter(z => !(z.mon.index === index && z.path === path));
        if (!horizontal &&
            !nearestInDirection(src, others.filter(z => z.mon.index === index), dir, ref, tol)) {
            this._expand(win, mon, path);
            return;
        }
        const target = nearestInDirection(src, others, dir, ref, tol);
        if (target)
            this._placeZone(win, target.mon, target.path);
    }

    _toggleFocused() {
        const win = this._focused();
        if (!win)
            return;
        const entry = this._entry(win);
        const ref = center(win.get_frame_rect());

        if (entry?.zone === 'full') {
            const mon = this._monitor(this._indexOf(entry.connector));
            this._placeZone(win, mon, entry.prev ?? this._leafAt(mon, ref));
        } else if (entry) {
            const mon = this._monitor(this._indexOf(entry.connector));
            this._expand(win, mon, entry.zone);
        } else {
            const mon = this._monitor(win.get_monitor());
            const path = this._leafAt(mon, ref);
            if (win.get_maximized())
                this._placeZone(win, mon, path);
            else
                this._expand(win, mon, path);
        }
    }

    // ------------------------------------------------------ souris (bonus)

    _isMoveOp(op) {
        const base = op & ~(Meta.GrabOp.WINDOW_FLAG_UNCONSTRAINED ?? 0);
        return base === Meta.GrabOp.MOVING;
    }

    _onGrabBegin(win, op) {
        this._grabbing = win;
        if (this._isManageable(win) && this._isMoveOp(op))
            this._startPreview(win);
        const entry = this._isManageable(win) ? this._entry(win) : null;
        this._grab = entry && entry.zone !== 'full'
            ? {win, op, rect: rectOf(win.get_frame_rect())}
            : null;
    }

    _onGrabEnd(win, op) {
        this._grabbing = null;
        this._stopPreview();
        const grab = this._grab;
        this._grab = null;
        if (!this._isManageable(win))
            return;

        // Fenêtre lâchée contre un bord extérieur d'écran : on la range dans
        // la zone correspondante (après mutter, qui a pu la tuiler à 50 %).
        if (this._isMoveOp(op)) {
            const drop = this._edgeDrop();
            if (drop) {
                if (this._dropIdle)
                    GLib.source_remove(this._dropIdle);
                this._dropIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    this._dropIdle = 0;
                    if (this._tracked && win.get_compositor_private()) {
                        if (drop.zone === 'full')
                            this._expand(win, drop.mon, null);
                        else
                            this._placeZone(win, drop.mon, drop.zone);
                    }
                    return GLib.SOURCE_REMOVE;
                });
                return;
            }
        }

        if (!grab || grab.win !== win)
            return;
        const entry = this._tracked.get(win);
        if (!entry)
            return;
        const f = rectOf(win.get_frame_rect());
        if (sameRect(f, grab.rect))
            return;
        // Déplacée à la souris ailleurs que contre un bord : elle redevient
        // libre.
        if (this._isMoveOp(grab.op)) {
            this._release(win);
            return;
        }
        this._onResized(win, entry, grab, f);
    }

    // Zone désignée par le pointeur s'il est contre un bord de son écran. Un
    // bord partagé avec l'écran voisin compte aussi : le pointeur ne s'y
    // arrête pas, il faut le lâcher dans la bande de EDGE_PX pixels.
    // - bord gauche ou droit : la zone sous le pointeur ;
    // - bord du haut : la zone sous le pointeur, ou le plein écran si elle
    //   occupe toute la hauteur ;
    // - bord du bas : la zone sous le pointeur, sauf si elle occupe toute la
    //   hauteur.
    _edgeDrop() {
        const [x, y] = global.get_pointer();
        const index = global.display.get_current_monitor();
        if (index < 0)
            return null;
        const mon = this._monitor(index);
        const g = mon.geometry;
        const wa = mon.workArea;
        const left = x < g.x + EDGE_PX;
        const right = x >= g.x + g.width - EDGE_PX;
        const up = y < g.y + EDGE_PX;
        const down = y >= g.y + g.height - EDGE_PX;
        if (!left && !right && !up && !down)
            return null;
        const p = {
            x: clamp(x, wa.x, wa.x + wa.width - 1),
            y: clamp(y, wa.y, wa.y + wa.height - 1),
        };
        const zone = this._zones(mon).find(z => containsPoint(z.raw, p));
        if (!zone)
            return null;
        const fullHeight = zone.raw.y === wa.y && zone.raw.y + zone.raw.height === wa.y + wa.height;
        if (left || right)
            return {mon, zone: zone.path};
        if (up)
            return {mon, zone: fullHeight ? 'full' : zone.path};
        return fullHeight ? null : {mon, zone: zone.path};
    }

    // ------------------------------------------------------------- aperçu

    // Pendant un déplacement à la souris, on suit le pointeur et on montre la
    // zone où la fenêtre irait si elle était lâchée maintenant.
    _startPreview(win) {
        this._stopPreview();
        this._previewWin = win;
        this._previewKey = null;
        this._previewTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PREVIEW_POLL_MS, () => {
            this._updatePreview();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopPreview() {
        if (this._previewTimer) {
            GLib.source_remove(this._previewTimer);
            this._previewTimer = 0;
        }
        this._previewWin = null;
        this._previewKey = null;
        this._preview?.destroy();
        this._preview = null;
    }

    _updatePreview() {
        const drop = this._edgeDrop();
        if (!drop) {
            if (this._previewKey) {
                this._previewKey = null;
                this._preview.remove_all_transitions();
                this._preview.ease({
                    opacity: 0,
                    duration: PREVIEW_ANIM_MS,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onComplete: () => this._preview?.hide(),
                });
            }
            return;
        }
        const key = `${drop.mon.index}:${drop.zone}`;
        if (key === this._previewKey)
            return;
        const rect = drop.zone === 'full'
            ? drop.mon.workArea
            : this._zoneRect(drop.mon, drop.zone);

        if (!this._preview) {
            this._preview = new St.Widget({style_class: 'tile-preview', visible: false});
            global.window_group.add_child(this._preview);
        }
        const actor = this._previewWin?.get_compositor_private();
        if (actor?.get_parent() === global.window_group)
            global.window_group.set_child_below_sibling(this._preview, actor);

        const p = this._preview;
        p.remove_all_transitions();
        if (!this._previewKey) {
            // Apparition : part du pointeur et s'étend jusqu'à la zone.
            const [x, y] = global.get_pointer();
            p.set_position(x, y);
            p.set_size(0, 0);
            p.opacity = 0;
            p.show();
        }
        this._previewKey = key;
        p.ease({
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            opacity: 255,
            duration: PREVIEW_ANIM_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    // Une fenêtre rangée redimensionnée à la souris déplace les séparateurs
    // des bords qu'elle a bougés (et donc ses voisines).
    _onResized(win, entry, grab, f) {
        const index = this._indexOf(entry.connector);
        if (index < 0 || win.get_monitor() !== index ||
            (f.width === grab.rect.width && f.height === grab.rect.height)) {
            this._release(win);
            return;
        }

        const mon = this._monitor(index);
        const tree = this._layout(mon);
        const path = normalizePath(tree, entry.zone);
        const gap = this._settings.get_int('gap');
        const g = grab.rect;
        // [axe, taille, sens du séparateur, côté de la zone, bord bougé, position]
        const edges = [
            ['x', 'width', 'v', 'a', f.x + f.width !== g.x + g.width, f.x + f.width + Math.floor(gap / 2)],
            ['x', 'width', 'v', 'b', f.x !== g.x, f.x - Math.ceil(gap / 2)],
            ['y', 'height', 'h', 'a', f.y + f.height !== g.y + g.height, f.y + f.height + Math.floor(gap / 2)],
            ['y', 'height', 'h', 'b', f.y !== g.y, f.y - Math.ceil(gap / 2)],
        ];
        let moved = null;
        for (const [pos, size, orient, side, changed, at] of edges) {
            if (!changed)
                continue;
            const nodePath = ancestorSplit(tree, path, orient, side);
            if (nodePath === null)
                continue;
            const node = nodeAt(tree, nodePath);
            const area = nodeArea(tree, nodePath, mon.workArea);
            const [lo, hi] = this._ratioBounds(orient);
            moved ??= {connector: mon.connector, path: nodePath, from: node.ratio};
            node.ratio = round3(clamp((at - area[pos]) / area[size], lo, hi));
        }
        if (moved)
            this._lastMove = moved;
        if (!moved || !this._saveLayout(mon, tree))
            this._place(win, this._zones(mon, tree).find(z => z.path === path).rect);
    }
}
