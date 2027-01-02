// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// Carrousel : sur un écran paysage, une fenêtre au premier plan et les
// autres en arrière-plan, plus petites, sur un cercle vu en perspective qui
// fuit vers un point placé au milieu du bord haut de l'écran. Variante
// verticale, pour un écran portrait : la fenêtre de devant sur toute la
// largeur, au milieu, et les miniatures au-dessus et au-dessous.
// Voir DESIGN.md, « Carrousel » et « Carrousel vertical ».
//
// Les fenêtres de fond sont de vraies fenêtres, posées exactement derrière
// celle de devant (même cadre) et cachées ; on en montre des
// clones (Clutter.Clone) mis à l'échelle et placés sur le cercle. Un clone
// est vivant (il suit le contenu de sa fenêtre) et réagit au clic : la
// fenêtre cliquée passe devant.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {carouselGeometry, cycleTarget, moveUnit, ringUnits, verticalGeometry} from './carousel-geometry.js';
import {ancestorSplit, applyPreset, bandTree, cloneTree, rowsFit, sharedLayout, stackCount, collapseSplit, dragSeparators, fitTree, focusTree,
    equalizeRun, groupRects, isPortrait, leafOrder, neighborIndex, nodeAt, onlyBands, presetTree, rotateTree, validTree,
    withNode, withPreset} from './zone-tree.js';

// Durée (ms) d'une rotation.
const MOVE_MS = 250;
// Vérification après une rotation : sous Wayland, une application peut
// ignorer le premier changement de taille.
const RECHECK_MS = 400;
// Au-delà (µs), un cadre demandé et jamais obtenu n'est plus redemandé.
const ASK_GIVE_UP_US = 5e6;
// Après un changement d'écrans (µs), les fenêtres qui arrivent dans le
// cercle n'y sont pas retenues par la mémoire des fenêtres.
const MONITORS_SETTLE_US = 3e6;
// Délai (µs) laissé aux fenêtres d'un groupe envoyé depuis un autre écran
// pour y arriver, avant que le groupe ne perde celles qui n'y sont pas.
const ARRIVE_US = 2e6;

// Taille minimale (px) d'une zone de la place de devant, comme ZONE_FLOOR_PX
// des zones d'un écran.
const ZONE_FLOOR_PX = 100;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const sameRect = (p, q) => Math.abs(p.x - q.x) <= 1 && Math.abs(p.y - q.y) <= 1 &&
    Math.abs(p.width - q.width) <= 1 && Math.abs(p.height - q.height) <= 1;

class Carousel {
    // ext : l'extension (réglages, écrans, table de suivi des zones).
    // helpers : {isMaximized, isMaximizedAny, maximize, unmaximize}.
    // vertical : faux, le carrousel de l'écran paysage (carousel-monitor) ;
    // vrai, celui de l'écran portrait (carousel-vertical-monitor).
    // other : l'autre carrousel, dont l'écran n'est jamais pris.
    constructor(ext, helpers, vertical = false, other = null) {
        this._ext = ext;
        this._h = helpers;
        this.vertical = vertical;
        this._other = other;
    }

    enable() {
        this._settings = this._ext._settings;
        this._order = []; // ordre du cercle (toutes les fenêtres vues)
        this._lastFront = new Map(); // espace de travail → fenêtre de devant
        this._clones = new Map(); // fenêtre → Clutter.Clone
        this._watched = new Map(); // fenêtre → ids de signaux
        this._actorSignals = new Map(); // fenêtre → [acteur, id]
        this._hidden = new Set(); // fenêtres rendues transparentes
        this._seen = new Map(); // fenêtre du cercle → écran au dernier placement
        this._dragged = new Set(); // fenêtres déplacées à la souris
        this._mins = new Map(); // fenêtre → taille minimale apprise ici
        this._asked = new Map(); // fenêtre → {rect, at} : dernier cadre demandé
        this._givenUp = new Map(); // fenêtre → cadre demandé en vain (ASK_GIVE_UP_US)
        this._memEntries = new Map(); // fenêtre → place dans la mémoire des fenêtres
        this._snaps = new Map(); // fenêtre en plein écran du cercle → image fixe
        this._unfulled = new Set(); // sorties du plein écran par Super+J
        this._signals = [];
        // Fenêtres (ou jumeaux) mises en plein écran par Super+J : un état par
        // fenêtre, repris quand elle revient devant.
        this._fullSet = new Set();
        // Fenêtre du cercle → maximisée ou non, comme tillingz l'a posée la
        // dernière fois (_placeReal). Un écart vient de l'utilisateur (bouton
        // agrandir, double-clic sur la barre de titre, glisser) : _userMaximize.
        this._wantMax = new Map();
        // Groupes de la place de devant : des fenêtres rangées dans les zones
        // d'un arbre (celui des zones d'un écran), un seul membre du cercle.
        // Chaque groupe est le tableau de ses fenêtres dans l'ordre de ses
        // zones, avec `tree` (l'arbre), `paths` (la zone de chaque fenêtre)
        // et `focus` (la dernière active). Deux fenêtres côte à côte : des
        // jumeaux.
        this._twins = [];
        this._grabbing = false;
        this._syncId = 0;
        this._recheckId = 0;
        this._container = null;
        this._index = -1;

        const on = (obj, sig, fn) => this._signals.push([obj, obj.connect(sig, fn)]);
        const queue = () => this.queueSync();
        on(global.display, 'notify::focus-window', queue);
        on(global.display, 'window-entered-monitor', queue);
        on(global.display, 'window-left-monitor', queue);
        on(global.display, 'workareas-changed', queue);
        on(global.display, 'restacked', () => this._restack());
        on(global.display, 'grab-op-begin', (display, win) => {
            this._grabbing = true;
            if (win)
                this._dragged.add(win);
        });
        on(global.display, 'grab-op-end', (display, win) => {
            this._grabbing = false;
            this._learnSplit(win);
            this.queueSync();
        });
        on(global.workspace_manager, 'active-workspace-changed', queue);
        this._monitorsChangedAt = 0;
        on(global.backend.get_monitor_manager(), 'monitors-changed', () => {
            this._monitorsChangedAt = GLib.get_monotonic_time();
            queue();
        });
        for (const key of ['carousel-enabled', 'carousel-monitor', 'carousel-front-height',
            'carousel-front-scale', 'carousel-neighbor-width', 'carousel-split-ratio', 'gap',
            'carousel-vertical-monitor', 'carousel-vertical-front-height',
            'carousel-vertical-vanish', 'focus-width', 'focus-height', 'prefer-rows',
            'prefer-rows-min-height'])
            on(this._settings, `changed::${key}`, queue);
        // Découpage changé (préférences, ou séparateur déplacé dans un
        // groupe de ce carrousel ou de l'autre) : les groupes découpés le
        // reprennent.
        on(this._settings, 'changed::shared-layouts', () => {
            if (this._index >= 0)
                this._twins?.filter(g => g.preset).forEach(g => this._refreshRows(g));
            queue();
        });
        this.queueSync();
    }

    disable() {
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        for (const id of [this._syncId, this._recheckId]) {
            if (id)
                GLib.source_remove(id);
        }
        this._syncId = this._recheckId = 0;
        this._teardown();
        this._order = [];
        this._lastFront = null;
        this._seen = null;
        this._dragged = null;
        this._mins = null;
        this._asked = null;
        this._givenUp = null;
        this._memEntries = null;
        this._snaps = null;
        this._unfulled = null;
        this._wantMax = null;
        this._twins = null;
        this._settings = null;
    }

    // ------------------------------------------------------------ état

    get enabled() {
        return this._settings?.get_boolean('carousel-enabled') ?? false;
    }

    // Écran du carrousel : celui du réglage (connecteur), sinon l'écran
    // paysage le plus à gauche. -1 si le carrousel est coupé ou sans écran.
    monitorIndex() {
        if (!this.enabled)
            return -1;
        // Carrousel vertical : seulement sur l'écran réglé, et jamais sur
        // celui du carrousel paysage.
        if (this.vertical) {
            const wanted = this._settings.get_string('carousel-vertical-monitor');
            const index = wanted ? this._ext._indexOf(wanted) : -1;
            return index >= 0 && index !== this._other?.monitorIndex() ? index : -1;
        }
        const wanted = this._settings.get_string('carousel-monitor');
        if (wanted)
            return this._ext._indexOf(wanted);
        let best = -1, bestX = Infinity;
        for (let i = 0; i < global.display.get_n_monitors(); i++) {
            const g = global.display.get_monitor_geometry(i);
            if (g.width >= g.height && g.x < bestX) {
                best = i;
                bestX = g.x;
            }
        }
        return best;
    }

    owns(index) {
        return index >= 0 && index === this.monitorIndex();
    }

    // Nom du carrousel dans l'état gardé d'une session à l'autre (restore.js).
    get role() {
        return this.vertical ? 'vertical' : 'main';
    }

    // Geste de l'utilisateur dans ce carrousel : la fenêtre de devant
    // retenue par la restauration ne l'est plus.
    _unpin() {
        this._ext._restorer?.unpin(this);
    }

    // Fenêtre qui fait (ou va faire) partie du cercle.
    isMember(win) {
        return this._inRing(win) && !win.is_fullscreen();
    }

    // Fenêtre du cercle, plein écran compris (raccourcis du carrousel).
    inRing(win) {
        return this._signals?.length > 0 && this._inRing(win);
    }

    // Fenêtre du cercle, plein écran compris : une fenêtre en plein écran
    // (jeu, F11) y prend sa place comme les autres ; derrière, elle n'est
    // qu'un aperçu réduit, et elle n'est jamais redimensionnée.
    _inRing(win) {
        if (!win || !this.owns(win.get_monitor()))
            return false;
        // Comme _isManageable, sans exiger qu'elle soit redimensionnable ou
        // maximisable : une fenêtre en plein écran ne l'est pas, ni une
        // fenêtre plus grande que l'écran.
        return win.get_window_type() === Meta.WindowType.NORMAL && !win.get_transient_for() &&
            !win.is_attached_dialog() && !win.is_skip_taskbar();
    }

    // Taille minimale connue d'une fenêtre : mesurée à l'ouverture par
    // tillingz, retenue pour son application, ou apprise ici (la fenêtre a
    // refusé le cadre demandé).
    _minOf(win) {
        const ext = this._ext;
        const key = ext._appKey(win);
        let mem = {};
        try {
            mem = key ? ext._appMemory(ext._memory(), key).min ?? {} : {};
        } catch {}
        const all = [mem, ext._probed?.get(win) ?? {}, this._mins.get(win) ?? {}];
        return {
            width: Math.max(0, ...all.map(m => m.width ?? 0)),
            height: Math.max(0, ...all.map(m => m.height ?? 0)),
        };
    }

    // Cadre réel d'une fenêtre pour la place de devant : la place, agrandie
    // à sa taille minimale (centrée sur la place, dans la zone de travail :
    // posée en bas pour le carrousel paysage, dont la place est en bas).
    // Une taille minimale plus grande que la zone de travail ne peut pas y
    // tenir : la fenêtre part alors du bord haut (ou gauche) et dépasse le
    // moins possible. Elle n'est pas maximisée : mutter la dirait alors ni
    // redimensionnable ni maximisable, et elle ne reviendrait plus à sa place.
    _fit(win, rect, wa) {
        const min = this._minOf(win);
        const width = Math.max(Math.min(wa.width, Math.max(rect.width, min.width)), min.width);
        const height = Math.max(Math.min(wa.height, Math.max(rect.height, min.height)), min.height);
        return {
            x: width > wa.width ? wa.x : Math.round(clamp(rect.x + (rect.width - width) / 2,
                wa.x, wa.x + wa.width - width)),
            y: height > wa.height ? wa.y : Math.round(clamp(rect.y + (rect.height - height) / 2,
                wa.y, wa.y + wa.height - height)),
            width,
            height,
        };
    }

    // Largeur de la fenêtre de devant : celle de l'écran portrait (le plus
    // large s'il y en a plusieurs), sinon 5/8 de la zone de travail.
    _frontWidth(index, wa) {
        let w = 0;
        for (let i = 0; i < global.display.get_n_monitors(); i++) {
            const g = global.display.get_monitor_geometry(i);
            if (i !== index && g.height > g.width)
                w = Math.max(w, g.width);
        }
        return w || Math.round(wa.width * 5 / 8);
    }

    // Géométrie du cercle de n fenêtres, selon les réglages.
    _geometry(index, wa, n) {
        if (this.vertical) {
            return verticalGeometry(wa,
                this._settings.get_double('carousel-vertical-front-height'), n,
                this._settings.get_double('carousel-vertical-vanish'));
        }
        return carouselGeometry(wa, this._frontWidth(index, wa),
            this._settings.get_double('carousel-front-height'),
            this._settings.get_double('carousel-neighbor-width'), n,
            this._settings.get_double('carousel-front-scale'));
    }

    // --------------------------------------------------------- actions

    // Fait tourner le cercle : `step` = 1, la suivante passe devant ; -1, la
    // précédente. Des jumeaux tournent ensemble, comme un seul membre.
    rotate(step) {
        const {members, front} = this._members();
        this._unpin();
        const units = this._units(members);
        if (units.length < 2)
            return;
        const i = units.findIndex(u => u.includes(front));
        const n = units.length;
        units[((i + step) % n + n) % n].lead.activate(global.get_current_time());
    }

    // Super+Tab (`step` 1) / Super+Maj+Tab (-1), demande de nzmonzmp du
    // 2027-01-02 (« que ça cycle en déplaçant le focus aussi sur les
    // fenêtres dans un même espace ») : dans un groupe de la place de devant
    // (plein écran de Super+J compris), le focus passe à la fenêtre suivante
    // du groupe, dans l'ordre de ses zones, sans que rien ne bouge ; après
    // la dernière, le cercle tourne et le focus va à la première fenêtre du
    // membre qui passe devant (la dernière, en arrière). Une fenêtre seule :
    // comme rotate. Super+O / Super+L gardent rotate (un groupe entier).
    cycle(step) {
        const {members, front} = this._members();
        this._unpin();
        cycleTarget(this._units(members), front, step)?.win.activate(global.get_current_time());
    }

    // Bascule plein écran ↔ cercle, pour la fenêtre de devant seule (ou ses
    // jumeaux) : chaque fenêtre garde son état, repris quand elle revient
    // devant. Une fenêtre de devant en plein écran applicatif (jeu, F11) en
    // sort et prend la place de devant ; Super+J l'y remet.
    toggleFull() {
        const {front} = this._members();
        this._unpin();
        if (!front)
            return;
        const key = this._twinOf(front) ?? front;
        if (front.is_fullscreen() || (this._unfulled.has(front) && !this._fullSet.has(key))) {
            this._fullSet.delete(key);
            if (front.is_fullscreen()) {
                this._unfulled.add(front);
                front.unmake_fullscreen();
            } else {
                this._unfulled.delete(front);
                front.make_fullscreen();
            }
            this._safeSync();
            return;
        }
        if (!this._fullSet.delete(key))
            this._fullSet.add(key);
        this._refreshRows(key);
        this._safeSync();
    }

    // Groupe dont la place change (plein écran de Super+J) : les bandeaux
    // préférés sont revus pour la nouvelle place (_setGroup). Rien pour une
    // fenêtre seule.
    _refreshRows(g) {
        if (Array.isArray(g) && g.tree)
            this._setGroup(g, g.tree, g.map((w, k) => ({win: w, path: g.paths[k]})));
    }

    // Jumeaux des fenêtres f et g, ou undefined.
    _twinOf(win) {
        return this._twins?.find(p => p.includes(win));
    }

    // Membres du cercle : chaque fenêtre seule, ou des jumeaux ensemble.
    // `lead` est la fenêtre qui passe devant (la dernière active des
    // jumeaux).
    _units(members) {
        return ringUnits(members, this._twins).map(u => {
            u.lead = u.length > 1 ? this._twinOf(u[0]).focus ?? u[0] : u[0];
            return u;
        });
    }

    // Fenêtre active et son groupe, pour les gestes de la place de devant.
    _frontCell() {
        const {members, front} = this._members();
        if (!front)
            return null;
        const g = this._twinOf(front);
        return {members, front, g, path: g ? g.paths[g.indexOf(front)] : ''};
    }

    // Donne au groupe `g` l'arbre `tree` et les fenêtres `cells` ([{win,
    // path}]), rangées dans l'ordre des zones. Le tableau reste le même
    // (c'est la clé de son plein écran, _fullSet).
    _setGroup(g, tree, cells) {
        // Découpage retenu pour ce nombre de fenêtres et l'orientation de
        // l'écran (`shared-layouts`, demande de nzmonzmp du 2027-01-02) : il
        // passe avant tout le reste, si les fenêtres y tiennent.
        const preset = this._presetCells(g, tree, cells);
        g.preset = preset ? {portrait: preset.portrait, n: cells.length} : null;
        // Carrousel vertical : des bandeaux seulement, jamais côte à côte
        // (demande de nzmonzmp du 2027-01-02). Un groupe arrivé d'ailleurs
        // ou restauré y devient une pile de rangées, dans l'ordre de lecture.
        // Ailleurs, espace partagé (`prefer-rows`, sharedLayout) : deux
        // bandeaux, ou la fenêtre principale à gauche et la pile de
        // bandeaux à droite, tant que chaque bandeau garde
        // `prefer-rows-min-height` px : de grandes largeurs (terminaux).
        let bands = preset ? preset.layout : this.vertical ? bandTree(tree)
            : this._preferRows() && this._index >= 0
                ? sharedLayout(tree, this._groupArea(g).height, this._settings.get_int('prefer-rows-min-height'))
                : null;
        // Comme pour toute coupure, les tailles minimales connues des
        // fenêtres passent avant (fitTree) : des bandeaux où l'une ne
        // tiendrait pas en hauteur laissent les colonnes.
        if (bands && !preset && !this.vertical && bands.tree !== tree) {
            const trial = Object.assign(cells.map(c => c.win),
                {paths: cells.map(c => bands.remap.get(c.path) ?? c.path)});
            if (!fitTree(cloneTree(bands.tree), '', this._groupArea(g), this._groupMins(trial)))
                bands = null;
        }
        if (bands) {
            tree = bands.tree;
            cells = cells.map(c => ({win: c.win, path: bands.remap.get(c.path) ?? c.path}));
        }
        const order = leafOrder(tree);
        cells.sort((p, q) => order.indexOf(p.path) - order.indexOf(q.path));
        g.splice(0, g.length, ...cells.map(c => c.win));
        g.tree = tree;
        g.paths = cells.map(c => c.path);
        if (!g.includes(g.focus))
            g.focus = g[0];
    }

    _preferRows() {
        return this._settings.get_boolean('prefer-rows');
    }

    // Vrai si l'écran du carrousel est en portrait (zone de travail).
    _portrait() {
        return isPortrait(this._ext._monitor(this._index).workArea);
    }

    // Découpage du groupe `g` à venir (fenêtres `cells` dans l'arbre
    // `tree`) : {layout: {tree, remap}, portrait}, ou null s'il n'y en a pas
    // pour ce nombre de fenêtres, si une fenêtre n'y tiendrait pas à sa
    // taille minimale, ou s'il a des colonnes dans le carrousel vertical.
    _presetCells(g, tree, cells) {
        if (this._index < 0 || cells.length < 2)
            return null;
        const portrait = this._portrait();
        const preset = presetTree(this._settings.get_string('shared-layouts'), portrait, cells.length);
        if (!preset || (this.vertical && !onlyBands(preset)))
            return null;
        const layout = applyPreset(tree, preset);
        if (!layout)
            return null;
        const trial = Object.assign(cells.map(c => c.win),
            {paths: cells.map(c => layout.remap.get(c.path) ?? c.path)});
        if (!fitTree(cloneTree(layout.tree), '', this._groupArea(g), this._groupMins(trial)))
            return null;
        return {layout, portrait};
    }

    // Place du groupe : la place de devant, ou toute la zone de travail en
    // plein écran (Super+J).
    _groupArea(g) {
        const wa = this._ext._monitor(this._index).workArea;
        return g && this._fullSet.has(g) ? wa : this._geometry(this._index, wa, 1).front;
    }

    // Tailles minimales des zones d'un groupe (ZONE_FLOOR_PX au moins).
    _groupMins(g) {
        const gap = this._ext._settings.get_int('gap');
        return new Map(g.paths.map((p, k) => {
            const m = this._minOf(g[k]);
            return [p, {width: Math.max(ZONE_FLOOR_PX, m.width) + gap,
                height: Math.max(ZONE_FLOOR_PX, m.height) + gap}];
        }));
    }

    // Zone de la dernière fenêtre active du groupe (`focus-width` ou
    // `focus-height` > 0), ou null : comme sur un écran à zones, elle a ces
    // parts de la largeur et de la hauteur de la place du groupe (focusTree).
    // Un groupe découpé (`shared-layouts`) garde son découpage : sa fenêtre
    // active ne grandit pas (choix de meta-agents du 2027-01-02).
    _focusPath(g) {
        const k = g.indexOf(g.focus);
        return this._ext._focusOn() && k >= 0 && !g.preset ? g.paths[k] : null;
    }

    // Arbre affiché du groupe : g.tree, zone active agrandie comprise.
    _shownTree(g) {
        const path = this._focusPath(g);
        return path === null ? g.tree : focusTree(g.tree, path, this._ext._focusShares());
    }

    // Cadre de chaque fenêtre du groupe posé sur `area` : Map fenêtre → cadre.
    _groupGeometry(g, area) {
        const rects = groupRects(this._shownTree(g), g.paths, area, this._ext._settings.get_int('gap'),
            this._groupMins(g));
        return new Map(g.map((w, k) => [w, rects[k]]));
    }

    // Super+I (`orient` 'v') / Super+U ('h'), comme Super+I / Super+P pour
    // les zones d'un écran : la zone de la fenêtre de devant est coupée en deux ; elle en
    // garde la première moitié (gauche ou haut), et la suivante du cercle
    // qui est seule (jamais une fenêtre en plein écran) entre dans l'autre.
    // Une fenêtre seule devient ainsi un groupe de deux (des jumeaux, avec
    // Super+I), un groupe une fenêtre de plus. Refusé si les fenêtres du
    // groupe n'y tiendraient plus à leur taille minimale.
    cut(orient) {
        const c = this._frontCell();
        this._unpin();
        if (!c || c.front.is_fullscreen())
            return;
        // Carrousel vertical : Super+I coupe aussi en haut / bas (bandeaux).
        // Ailleurs aussi, bandeaux préférés, tant que le groupe agrandi tient
        // en rangées assez hautes (`prefer-rows`) ; au-delà, des colonnes.
        // Espace partagé (`prefer-rows`) : la fenêtre ajoutée va dans les
        // bandeaux (jumeaux l'un au-dessus de l'autre, puis la pile à côté
        // de la fenêtre principale) ; _setGroup range l'arbre.
        const n = (c.g?.length ?? 1) + 1;
        if (this.vertical || (orient === 'v' && this._preferRows() &&
            rowsFit(this._groupArea(c.g).height, stackCount(n), this._settings.get_int('prefer-rows-min-height'))))
            orient = 'h';
        const {members, front} = c;
        const units = this._units(members);
        const i = units.findIndex(u => u.includes(front));
        const next = units.slice(i + 1).concat(units.slice(0, i))
            .find(u => u.length === 1 && !u[0].is_fullscreen());
        if (!next)
            return;
        const w = next[0];
        const g = c.g ?? Object.assign([front], {tree: {}, paths: [''], focus: front});
        const ratio = !c.g && orient === 'v'
            ? this._settings.get_double('carousel-split-ratio') : 0.5;
        const tree = withNode(cloneTree(g.tree), c.path, {split: orient, ratio, a: {}, b: {}});
        // Parts égales avec les coupures voisines de même sens (une
        // première coupure garde carousel-split-ratio ou 0,5).
        equalizeRun(tree, c.path);
        const cells = g.map((x, k) => ({win: x, path: g.paths[k] === c.path ? `${c.path}a` : g.paths[k]}));
        cells.push({win: w, path: `${c.path}b`});
        const trial = Object.assign(cells.map(x => x.win), {paths: cells.map(x => x.path)});
        if (!fitTree(cloneTree(tree), '', this._groupArea(c.g), this._groupMins(trial)))
            return;
        this._setGroup(g, tree, cells);
        g.focus = front;
        if (!c.g)
            this._twins.push(g);
        // Côte à côte dans l'ordre du cercle aussi : la nouvelle après le
        // dernier du groupe.
        this._order = this._order.filter(x => x !== w);
        const last = Math.max(...g.filter(x => x !== w).map(x => this._order.indexOf(x)));
        this._order.splice(last + 1, 0, w);
        this._fullSet.delete(w);
        if (!c.g)
            this._fullSet.delete(front);
        this._safeSync();
    }

    // Super+Maj+I (`orient` 'v') / Super+Maj+U ('h') : le
    // séparateur de ce sens le plus proche de la zone de la fenêtre de devant
    // est retiré ; son côté s'étend sur toute la place, et les fenêtres de
    // l'autre côté reviennent au cercle, juste après le groupe. Un groupe
    // réduit à une fenêtre est défait.
    unsplit(orient) {
        const c = this._frontCell();
        this._unpin();
        if (!c?.g)
            return;
        const {g, path} = c;
        const nodePath = ancestorSplit(g.tree, path, orient);
        if (nodePath === null)
            return;
        const {tree, remap} = collapseSplit(g.tree, nodePath, path[nodePath.length]);
        const cells = g.map((x, k) => ({win: x, path: remap(g.paths[k])})).filter(x => x.path !== null);
        this._regroup(g, tree, cells);
        this._safeSync();
    }

    // Groupe `g` réduit à `cells` : défait s'il ne reste qu'une fenêtre.
    _regroup(g, tree, cells) {
        if (cells.length < 2) {
            this._twins = this._twins.filter(p => p !== g);
            this._fullSet.delete(g);
            return;
        }
        this._setGroup(g, tree, cells);
    }

    // Fenêtre `win` sortie de son groupe (fermée, partie, en plein écran) :
    // sa zone est retirée, la zone voisine prend sa place.
    _dropFromGroup(win) {
        const g = this._twinOf(win);
        if (!g)
            return;
        const path = g.paths[g.indexOf(win)];
        const parent = path.slice(0, -1);
        const keep = path.at(-1) === 'a' ? 'b' : 'a';
        const {tree, remap} = collapseSplit(g.tree, parent, keep);
        this._regroup(g, tree, g.map((x, k) => ({win: x, path: x === win ? null : remap(g.paths[k])}))
            .filter(x => x.path !== null));
    }

    // Super+Maj+O/K/L/M : le séparateur de la place de devant le plus
    // proche de la zone active, dans ce sens, bouge d'un pas (`step`).
    // Renvoie faux s'il n'y en a pas.
    moveSeparator(dir) {
        const c = this._frontCell();
        if (!c?.g)
            return false;
        const {g, path} = c;
        const orient = dir === 'left' || dir === 'right' ? 'v' : 'h';
        const sign = dir === 'left' || dir === 'up' ? -1 : 1;
        const nodePath = ancestorSplit(g.tree, path, orient);
        if (nodePath === null)
            return false;
        const tree = cloneTree(g.tree);
        const node = nodeAt(tree, nodePath);
        node.ratio = Math.round(clamp(node.ratio + sign * this._settings.get_double('step'),
            0.05, 0.95) * 1000) / 1000;
        this._storeTree(g, tree);
        return true;
    }

    // Super+Ctrl+O/K/L/M (zone-swap-*) : la fenêtre active d'un groupe
    // échange sa zone avec celle de la zone voisine dans cette direction ;
    // l'arbre ne change pas, le cercle ne tourne pas, elle reste active.
    // Refusé si l'une des deux ne tiendrait pas dans sa nouvelle zone à sa
    // taille minimale ; rien hors d'un groupe ni sans voisine.
    swapZone(dir) {
        const c = this._frontCell();
        this._unpin();
        if (!c?.g)
            return;
        const {g, front} = c;
        const k = g.indexOf(front);
        const area = this._groupArea(g);
        const gap = this._ext._settings.get_int('gap');
        const rects = groupRects(g.tree, g.paths, area, gap, this._groupMins(g));
        const j = neighborIndex(rects, k, dir, 2 * gap + 2);
        if (j < 0)
            return;
        const paths = [...g.paths];
        [paths[k], paths[j]] = [paths[j], paths[k]];
        const trial = Object.assign([...g], {paths});
        if (!fitTree(cloneTree(g.tree), '', area, this._groupMins(trial)))
            return;
        this._setGroup(g, g.tree, g.map((w, i) => ({win: w, path: paths[i]})));
        g.focus = front;
        this._safeSync();
    }

    // Nouvel arbre du groupe, ajusté aux tailles minimales. Pour des
    // jumeaux (deux fenêtres, coupure verticale), la place du séparateur est
    // retenue (carousel-split-ratio) : les jumeaux suivants la reprennent.
    // (Pas d'uniformisation dans la place de devant : Super+U y coupe en
    // haut / bas.)
    _storeTree(g, tree) {
        fitTree(tree, '', this._groupArea(g), this._groupMins(g));
        g.tree = tree;
        // Groupe découpé : la nouvelle part est retenue pour ce nombre de
        // fenêtres et cette orientation, y compris d'une session à l'autre.
        if (g.preset) {
            const json = this._settings.get_string('shared-layouts');
            const next = withPreset(json, g.preset.portrait, g.preset.n, tree);
            if (next !== json)
                this._settings.set_string('shared-layouts', next);
        } else if (g.length === 2 && tree.split === 'v') {
            this._settings.set_double('carousel-split-ratio', clamp(tree.ratio, 0.1, 0.9));
        }
        this._safeSync();
    }

    // Vrai si la fenêtre (ou son groupe) est en plein écran de Super+J.
    isFull(win) {
        return this._fullSet.has(this._twinOf(win) ?? win);
    }

    // Vrai si la fenêtre active fait partie d'un groupe.
    get twinned() {
        return !!this._twinOf(global.display.focus_window);
    }

    // Super+P (`step` -1 ; carousel-swap-previous) / Super+Maj+P (1 ;
    // carousel-swap-next) : la fenêtre de devant (ou
    // son groupe) échange sa place dans le cercle avec la précédente (à
    // gauche, ou au-dessus dans le carrousel vertical) ou la suivante, et
    // reste devant. Ce n'est pas une rotation.
    swap(step) {
        const {members, front} = this._members();
        this._unpin();
        const units = this._units(members);
        if (!front || units.length < 2)
            return;
        const i = units.findIndex(u => u.includes(front));
        const n = units.length;
        this._order = moveUnit(this._order, units[i], units[((i + step) % n + n) % n], step < 0);
        this._safeSync();
    }

    // Une fenêtre d'un groupe redimensionnée à la souris par le bord d'un
    // séparateur : le séparateur suit, et les autres fenêtres avec lui.
    _learnSplit(win) {
        const g = this._twinOf(win);
        if (!g || this._index < 0)
            return;
        const area = this._groupArea(g);
        const placed = this._groupGeometry(g, area).get(win);
        const f = win.get_frame_rect();
        if (Math.abs(f.width - placed.width) <= 1 && Math.abs(f.height - placed.height) <= 1)
            return; // déplacée, pas redimensionnée
        // Zone active agrandie : le geste part de l'arbre affiché ; les
        // séparateurs de son chemin règlent `focus-width` / `focus-height`, les autres sont
        // recopiés dans l'arbre gardé (comme sur un écran à zones).
        const fpath = this._focusPath(g);
        const before = cloneTree(this._shownTree(g));
        fitTree(before, '', area, this._groupMins(g));
        const tree = cloneTree(before);
        if (dragSeparators(tree, g.paths[g.indexOf(win)], area,
            this._ext._settings.get_int('gap'), placed, f, 1)) {
            this._asked.delete(win);
            if (fpath === null) {
                this._storeTree(g, tree);
            } else {
                const stored = cloneTree(g.tree);
                this._ext._splitFocusGesture(stored, before, tree, fpath);
                this._storeTree(g, stored);
            }
        }
    }

    // _sync sous garde : une erreur (fenêtre en cours de destruction…) ne
    // doit jamais laisser de fenêtre cachée. Elle est journalisée et tout
    // est rendu (_teardown) ; si cela échoue aussi, les fenêtres cachées
    // sont remontrées une à une.
    _safeSync() {
        try {
            this._sync();
        } catch (e) {
            console.error(`tillingz: carrousel : ${e}\n${e.stack ?? ''}`);
            try {
                this._teardown();
            } catch (e2) {
                console.error(`tillingz: carrousel, remise à zéro : ${e2}`);
                for (const w of [...this._hidden ?? []]) {
                    try {
                        w.get_compositor_private()?.show();
                    } catch {}
                }
                this._hidden?.clear();
            }
        }
    }

    // Fenêtre envoyée sur l'écran du carrousel (par un raccourci de
    // déplacement ou la mémoire des fenêtres) : elle passe devant.
    // `full` : elle arrive en plein écran de Super+J (elle l'était ailleurs).
    adopt(win, full = false) {
        if (this.monitorIndex() < 0)
            return;
        this._unpin();
        this._bring(win);
        if (full)
            this._fullSet.add(win);
        else
            this._fullSet.delete(win);
        win.activate(global.get_current_time());
        this.queueSync();
    }

    // Groupe `grp` ({wins, paths, tree, focus}, rendu par takeGroup de
    // l'autre carrousel) envoyé ici par Super+M / Super+← : ses fenêtres
    // entrent ensemble dans le cercle, devant, toujours groupées, avec leur
    // arbre pivoté si `rotate` (écran paysage ↔ portrait).
    adoptGroup(grp, rotate) {
        if (this.monitorIndex() < 0)
            return;
        this._unpin();
        grp.wins.forEach(w => this._bring(w));
        const tree = rotate ? rotateTree(grp.tree) : cloneTree(grp.tree);
        const g = [];
        this._setGroup(g, tree, grp.wins.map((w, k) => ({win: w, path: grp.paths[k]})));
        g.focus = grp.focus;
        g.arriving = GLib.get_monotonic_time() + ARRIVE_US;
        this._twins.push(g);
        if (grp.full) {
            this._fullSet.add(g);
            this._refreshRows(g);
        }
        const ws = global.workspace_manager.get_active_workspace();
        this._order = this._order.filter(w => !g.includes(w));
        const at = this._order.indexOf(this._lastFront.get(ws));
        this._order.splice(at < 0 ? this._order.length : at + 1, 0, ...g);
        grp.focus.activate(global.get_current_time());
        this.queueSync();
    }

    // Groupe de la fenêtre `win`, retiré de ce carrousel pour partir
    // ailleurs : {wins, paths, tree, focus}, ou null hors d'un groupe.
    takeGroup(win) {
        const g = this._twinOf(win);
        if (!g)
            return null;
        const full = this._fullSet.has(g);
        this._twins = this._twins.filter(p => p !== g);
        this._fullSet.delete(g);
        return {wins: [...g], paths: [...g.paths], tree: cloneTree(g.tree), focus: win, full};
    }

    // Groupe rendu par la restauration (restore.js) : les fenêtres `wins`,
    // déjà dans le cercle, rangées dans les zones `paths` de l'arbre `tree`,
    // côte à côte dans l'ordre du cercle, sans rien activer. Refusé si l'une
    // n'est pas dans le cercle, est déjà dans un groupe ou en plein écran
    // applicatif, ou si l'arbre ne va pas avec les zones.
    restoreGroup(wins, paths, tree, focus, full) {
        if (wins.length < 2 || !validTree(tree) ||
            leafOrder(tree).length !== paths.length || !paths.every(p => leafOrder(tree).includes(p)) ||
            wins.some(w => !this._order.includes(w) || this._twinOf(w) || w.is_fullscreen()))
            return false;
        const g = [];
        this._setGroup(g, cloneTree(tree), wins.map((w, k) => ({win: w, path: paths[k]})));
        g.focus = g.includes(focus) ? focus : g[0];
        this._twins.push(g);
        g.forEach(w => this._fullSet.delete(w));
        if (full) {
            this._fullSet.add(g);
            this._refreshRows(g);
        }
        const first = Math.min(...g.map(w => this._order.indexOf(w)));
        const before = this._order.slice(0, first).filter(w => !g.includes(w)).length;
        const rest = this._order.filter(w => !g.includes(w));
        rest.splice(before, 0, ...g);
        this._order = rest;
        this.queueSync();
        return true;
    }

    // Fenêtre amenée sur l'écran de ce carrousel, sans l'activer.
    _bring(win) {
        const index = this.monitorIndex();
        if (this._ext._tracked?.has(win)) {
            this._carrySlot(win);
            this._ext._untrack(win);
        }
        if (win.is_fullscreen())
            win.unmake_fullscreen();
        if (win.get_monitor() !== index) {
            // Posée d'abord à la place de devant : move_to_monitor seul
            // laisse sur son écran une fenêtre plus haute que la zone de
            // travail du carrousel (une zone d'un écran portrait).
            const wa = this._ext._monitor(index).workArea;
            const {front} = this._geometry(index, wa, 1);
            if (this._h.isMaximizedAny(win))
                this._h.unmaximize(win);
            win.move_resize_frame(true, front.x, front.y, front.width, front.height);
            if (win.get_monitor() !== index)
                win.move_to_monitor(index);
        }
    }

    queueSync() {
        if (this._syncId || !this._signals.length)
            return;
        this._syncId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._syncId = 0;
            this._safeSync();
            return GLib.SOURCE_REMOVE;
        });
    }

    // ------------------------------------------------------- placement

    _members() {
        const index = this.monitorIndex();
        const ws = global.workspace_manager.get_active_workspace();
        if (index < 0)
            return {index, ws, members: [], front: null};
        const ext = this._ext;
        const pending = w => ext._probes?.has(w) ||
            ext._pendingFrames?.has(w.get_compositor_private());
        const wins = ws.list_windows().filter(w => this._inRing(w) && !w.minimized &&
            !pending(w) && !ext._tracked?.has(w) && !ext._restorer?.elsewhere(this, w));
        this._order = this._order.filter(w => w.get_compositor_private());
        const mru = global.display.get_tab_list(Meta.TabList.NORMAL, ws);
        // Les nouvelles fenêtres entrent dans le cercle juste après celle de
        // devant : la précédente les ramène à elle.
        const fresh = wins.filter(w => !this._order.includes(w))
            .sort((p, q) => mru.indexOf(q) - mru.indexOf(p));
        // Une fenêtre rendue par la restauration retrouve son rang (restore.js).
        for (const w of fresh) {
            const back = ext._restorer?.insertAt(this, this._order, w) ?? -1;
            const at = this._order.indexOf(this._lastFront.get(ws));
            this._order.splice(back >= 0 ? back : at < 0 ? this._order.length : at + 1, 0, w);
        }
        const members = this._order.filter(w => wins.includes(w));
        const focus = global.display.focus_window;
        // Pendant la restauration, la fenêtre qui était devant y reste tant
        // que l'utilisateur n'a pas choisi une fenêtre de ce cercle.
        const front = ext._restorer?.pinned(this, members, focus) ?? (members.includes(focus)
            ? focus
            : mru.find(w => members.includes(w)) ?? members[0] ?? null);
        return {index, ws, members, front};
    }

    _sync() {
        if (!this._signals.length)
            return;
        const index = this.monitorIndex();
        if (index < 0) {
            this._teardown();
            this._seen.clear();
            this._index = -1;
            return;
        }
        if (this._grabbing)
            return;
        const ext = this._ext;
        // Les fenêtres rangées dans des zones sur cet écran en sortent.
        for (const [win, entry] of [...ext._tracked ?? []]) {
            if (ext._indexOf(entry.connector) === index) {
                this._carrySlot(win);
                ext._untrack(win);
            }
        }
        if (index !== this._index) {
            this._teardown();
            this._seen.clear();
        }
        this._index = index;

        const {ws, members, front} = this._members();
        this._releaseLeavers(index, members);
        const prevFront = this._lastFront.get(ws);
        for (const w of [...this._watched.keys()]) {
            if (!members.includes(w))
                this._unwatch(w);
        }
        for (const w of [...this._wantMax.keys()]) {
            if (!members.includes(w))
                this._wantMax.delete(w);
        }
        for (const w of [...this._hidden]) {
            if (!members.includes(w))
                this._show(w);
        }
        if (!front) {
            this._clearClones();
            this._lastFront.delete(ws);
            return;
        }
        for (const w of members) {
            this._watch(w);
            this._remember(w, index);
        }

        const wa = ext._monitor(index).workArea;
        // Groupes : une fenêtre y reste tant qu'elle est dans le cercle (sur
        // un autre espace de travail aussi) et hors du plein écran.
        // Un groupe qui arrive d'un autre écran (adoptGroup) attend ses
        // fenêtres : sous Wayland, elles ne changent d'écran qu'une fois le
        // nouveau cadre accepté par l'application.
        const now = GLib.get_monotonic_time();
        for (const g of [...this._twins]) {
            if (g.arriving && (now > g.arriving || g.every(w => this._inRing(w))))
                delete g.arriving;
            for (const w of [...g]) {
                const away = !this._inRing(w) && !g.arriving;
                if (!w.get_compositor_private() || away || w.is_fullscreen())
                    this._dropFromGroup(w);
            }
        }
        const units = this._units(members);
        const fu = units.find(u => u.includes(front));
        const pair = fu.length > 1 ? this._twinOf(front) : null;
        if (pair)
            pair.focus = front;
        // Plein écran (Super+J) de la fenêtre de devant ou de ses jumeaux :
        // leur état à elles, pas celui du carrousel.
        for (const k of [...this._fullSet]) {
            if (Array.isArray(k) ? !this._twins.includes(k) : !k.get_compositor_private())
                this._fullSet.delete(k);
        }
        this._userMaximize(members, fu, pair);
        const full = this._fullSet.has(pair ?? front);
        const geo = this._geometry(index, wa, units.length);
        const i0 = units.indexOf(fu);
        const ring = units.slice(i0 + 1).concat(units.slice(0, i0));
        // Super+J sur un groupe : ses zones sur toute la zone de travail.
        const twinGeo = pair ? this._groupGeometry(pair, full ? wa : geo.front) : null;
        const twinRect = (p, w) => twinGeo.get(w);

        // Fenêtre de devant : réelle, visible, au premier plan. Si elle
        // arrive du cercle, elle part de la place de son clone. Des jumeaux
        // sont côte à côte dans la place de devant ; en plein écran
        // (Super+J), côte à côte sur toute la zone de travail, sans cercle.
        const clone = this._clones.get(front);
        this._show(front);
        if (front !== prevFront && !full && !pair && !clone?._kind?.startsWith?.('twin')) {
            const f = front.get_frame_rect();
            if (clone) {
                const [cx, cy] = clone.get_transformed_position();
                this._flyIn(front, cx, cy, clone.scale_x);
            } else if (this._more && this._inMore?.has(front)) {
                // Elle sort de la fenêtre générique.
                const [mx, my] = this._more.get_transformed_position();
                const sc = this._more.width / Math.max(1, f.width);
                const actor = front.get_compositor_private();
                if (actor)
                    this._flyIn(front, mx - (f.x - actor.x) * sc, my - (f.y - actor.y) * sc, sc);
            }
        }
        // En plein écran (jeu, F11), elle reste telle que l'application l'a
        // mise ; trop grande pour la place de devant, elle est agrandie à sa
        // taille minimale (_fit).
        // Où est la fenêtre active une fois posée (pour le pointeur).
        let frontRect;
        if (pair) {
            for (const w of pair) {
                this._show(w);
                this._placeReal(w, twinRect(pair, w), false);
            }
            frontRect = twinRect(pair, front);
        } else if (!front.is_fullscreen()) {
            frontRect = full ? wa : this._fit(front, geo.front, wa);
            this._placeReal(front, frontRect, full);
        } else {
            frontRect = front.get_frame_rect();
        }
        this._pointerFollows(front, frontRect, wa,
            `${front.get_id()}:${full}:${pair ? 'j' : ''}`);

        // Fenêtres de fond : derrière celle de devant, cachées ; leurs
        // clones, réduits pour tenir dans leur place, sont sur le cercle.
        // Une fenêtre en plein écran y est une image fixe, prise quand elle
        // entre dans le cercle (en quittant le devant, le plus souvent).
        // Des jumeaux y gardent leur place côte à côte, cachés.
        for (const w of ring.flat()) {
            const actor = w.get_compositor_private();
            const twin = this._twinOf(w);
            if (w.is_fullscreen()) {
                if (actor && (actor.visible || !this._snaps.has(w)))
                    this._snapshot(w, actor);
            } else {
                this._snaps.delete(w);
                this._placeReal(w, twin ? this._groupGeometry(twin, geo.front).get(w)
                    : this._fit(w, geo.front, wa), false);
            }
            this._hide(w);
            if (actor?.visible)
                actor.hide();
        }
        if (full)
            this._clearClones();
        else
            this._updateClones(ring, geo, wa);
        this._lastFront.set(ws, front);
        this._restack();
        this._queueRecheck();
        this._ext._restorer?.touch();
    }

    // Bouton agrandir / restaurer de la barre de titre (ou double-clic,
    // glisser vers le haut, glisser une fenêtre maximisée) : mutter
    // maximise ou démaximise la fenêtre sans passer par tillingz. Sur la
    // fenêtre de devant, c'est le plein écran du carrousel (Super+J) :
    // agrandie, elle y passe ; restaurée, elle revient au cercle. Sur des
    // jumeaux, agrandir l'un des deux bascule la paire. Ailleurs dans le
    // cercle (une application qui se maximise d'elle-même derrière), rien ne
    // change : _placeReal la remet à sa place.
    _userMaximize(members, fu, pair) {
        for (const w of members) {
            const want = this._wantMax.get(w);
            const now = this._h.isMaximized(w);
            if (want === undefined || now === want || w.is_fullscreen() || !fu.includes(w))
                continue;
            this._wantMax.set(w, now);
            if (pair) {
                if (now && !this._fullSet.delete(pair))
                    this._fullSet.add(pair);
            } else if (now) {
                this._fullSet.add(w);
            } else {
                this._fullSet.delete(w);
            }
        }
    }

    // Réglage carousel-pointer-follows : quand la fenêtre active du
    // carrousel change (rotation, jumeaux, Super+J, clic sur un aperçu), le
    // pointeur, s'il est sur l'écran du carrousel hors d'elle, va en son
    // centre : la molette (et l'encodeur d'un clavier, qui envoie des
    // événements de molette) agit sur la fenêtre sous le pointeur.
    _pointerFollows(front, rect, wa, key) {
        if (key === this._pointerKey)
            return;
        this._pointerKey = key;
        if (!this._settings.get_boolean('carousel-pointer-follows') || !rect)
            return;
        const [px, py] = global.get_pointer();
        const inside = (r, x, y) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
        if (!inside(wa, px, py) || inside(rect, px, py))
            return;
        Clutter.get_default_backend().get_default_seat().warp_pointer(
            Math.round(rect.x + rect.width / 2), Math.round(rect.y + rect.height / 2));
    }

    // Revérification tant qu'un cadre demandé n'est pas obtenu : sous
    // Wayland, une application peut ignorer le premier changement de
    // taille, et une taille minimale s'apprend ainsi (_placeReal). Le
    // reste passe par des signaux (taille, visibilité, focus, écran).
    _queueRecheck() {
        if (!this._recheckId && this._asked.size > 0) {
            this._recheckId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RECHECK_MS, () => {
                this._recheckId = 0;
                this.queueSync();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    // Mémoire des fenêtres : une fenêtre du cercle y est retenue sur l'écran
    // du carrousel (zone ''), à la place qu'elle avait dans une zone si elle
    // en vient. Elle s'y rouvrira donc ; et sortie vers une zone, elle y
    // emporte cette place (takeSlot), si bien que le dernier écran choisi par
    // l'utilisateur est celui qu'elle retrouve.
    _remember(win, index) {
        const ext = this._ext;
        const connector = ext._monitor(index)?.connector;
        let e = this._memEntries.get(win);
        if (!e) {
            const app = ext._appKey(win);
            if (!app)
                return;
            e = {app};
            this._memEntries.set(win, e);
        }
        if (!connector || e.connector === connector)
            return;
        e.connector = connector;
        e.zone = '';
        // Arrivée juste après un changement d'écrans (écran débranché) : ce
        // n'est pas un choix de l'utilisateur, la mémoire n'en garde rien.
        if (GLib.get_monotonic_time() - this._monitorsChangedAt < MONITORS_SETTLE_US)
            return;
        ext._remember(win, e);
    }

    _carrySlot(win) {
        const slot = this._ext._tracked?.get(win)?.slot;
        const app = this._ext._appKey(win);
        if (app && Number.isInteger(slot))
            this._memEntries?.set(win, {app, slot});
    }

    // Place de la fenêtre dans la mémoire, rendue quand elle entre dans une
    // zone (_track), ou undefined.
    takeSlot(win) {
        const e = this._memEntries?.get(win);
        this._memEntries?.delete(win);
        return e?.slot;
    }

    // Fenêtre sortie du cercle vers un autre écran sans passer par
    // tillingz (raccourci de GNOME, application) : elle entre dans la zone
    // de cet écran sous son centre. Déplacée à la souris, elle reste libre,
    // comme toute fenêtre que l'on déplace à la souris.
    _releaseLeavers(index, members) {
        const ext = this._ext;
        for (const [w, mon] of [...this._seen]) {
            if (members.includes(w))
                continue;
            const now = w.get_compositor_private() ? w.get_monitor() : -1;
            if (now === mon && !w.minimized && w.get_workspace() ===
                global.workspace_manager.get_active_workspace())
                continue; // encore là (fenêtre en attente, plein écran…)
            this._seen.delete(w);
            // Vers l'écran de l'autre carrousel : celui-ci la prend lui-même.
            if (now < 0 || now === index || this._dragged.has(w) || ext._tracked?.has(w) ||
                this._other?.owns(now) ||
                w.is_fullscreen() || this._h.isMaximizedAny(w) || !ext._isManageable(w))
                continue;
            const m = ext._monitor(now);
            const f = w.get_frame_rect();
            ext._placeZone(w, m, ext._leafAt(m, {x: f.x + f.width / 2, y: f.y + f.height / 2}));
        }
        this._dragged.clear();
        for (const w of members)
            this._seen.set(w, index);
    }

    _placeReal(win, rect, full) {
        const {isMaximized, isMaximizedAny, maximize, unmaximize} = this._h;
        // L'état retenu est celui obtenu : une fenêtre que mutter refuse de
        // maximiser ne passe pas pour restaurée par l'utilisateur.
        if (full) {
            if (!isMaximized(win))
                maximize(win);
            this._wantMax.set(win, isMaximized(win));
            return;
        }
        if (isMaximizedAny(win))
            unmaximize(win);
        this._wantMax.set(win, isMaximized(win));
        const f = win.get_frame_rect();
        // Même cadre demandé depuis RECHECK_MS, et la fenêtre reste plus
        // grande : c'est sa taille minimale, retenue pour la suite.
        let asked = this._asked.get(win);
        const now = GLib.get_monotonic_time();
        // Cadre jamais obtenu (taille maximale de l'application plus petite
        // que la place) : la demande est oubliée, la revérification cesse.
        if (asked && sameRect(asked.rect, rect) && now - asked.at > ASK_GIVE_UP_US) {
            if (!asked.done) {
                asked.done = true;
                this._asked.delete(win);
                this._givenUp.set(win, asked);
            }
            return;
        }
        if (!asked) {
            const gone = this._givenUp.get(win);
            if (gone && sameRect(gone.rect, rect))
                return;
            this._givenUp.delete(win);
        }
        if (asked && sameRect(asked.rect, rect) && now - asked.at >= RECHECK_MS * 1000 &&
            (f.width > rect.width + 1 || f.height > rect.height + 1)) {
            const m = this._mins.get(win) ?? {};
            this._mins.set(win, {
                width: Math.max(m.width ?? 0, f.width > rect.width + 1 ? f.width : 0),
                height: Math.max(m.height ?? 0, f.height > rect.height + 1 ? f.height : 0),
            });
            this._asked.delete(win);
            this.queueSync();
            return;
        }
        if (Math.abs(f.x - rect.x) > 1 || Math.abs(f.y - rect.y) > 1 ||
            Math.abs(f.width - rect.width) > 1 || Math.abs(f.height - rect.height) > 1) {
            if (!asked || !sameRect(asked.rect, rect))
                this._asked.set(win, {rect: {...rect}, at: now});
            win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
        } else {
            this._asked.delete(win);
        }
    }

    // Une fenêtre de fond est cachée (acteur masqué), pas seulement
    // transparente : mutter ne peint pas la partie d'une fenêtre recouverte
    // par une autre, même dans un clone placé parmi les fenêtres, sauf si
    // l'acteur est masqué. Masquée, elle ne reçoit pas non plus la souris.
    _hide(win) {
        const actor = win.get_compositor_private();
        if (!actor)
            return;
        this._hidden.add(win);
        if (actor.visible)
            actor.hide();
    }

    _show(win) {
        const actor = win.get_compositor_private();
        if (!this._hidden.delete(win) || !actor)
            return;
        if (!win.minimized)
            actor.show();
    }

    // La fenêtre qui passe devant part de la place de son clone.
    _flyIn(win, cx, cy, scale) {
        const actor = win.get_compositor_private();
        if (!actor || !this._container)
            return;
        for (const p of ['translation-x', 'translation-y', 'scale-x', 'scale-y'])
            actor.remove_transition(p);
        actor.set_pivot_point(0, 0);
        actor.translation_x = cx - actor.x;
        actor.translation_y = cy - actor.y;
        actor.scale_x = actor.scale_y = scale;
        actor.ease({
            translation_x: 0,
            translation_y: 0,
            scale_x: 1,
            scale_y: 1,
            duration: MOVE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }

    _updateClones(ring, geo, wa) {
        if (!this._container) {
            this._container = new Clutter.Actor({clip_to_allocation: true});
            global.window_group.add_child(this._container);
        }
        this._container.set_position(wa.x, wa.y);
        this._container.set_size(wa.width, wa.height);
        const ease = {duration: MOVE_MS, mode: Clutter.AnimationMode.EASE_OUT_CUBIC};
        const front = this._lastFront.get(global.workspace_manager.get_active_workspace());

        // Fenêtre générique du centre : à partir de 7 fenêtres, elle tient
        // lieu de la sixième et des suivantes, qui ne sont pas dessinées.
        const more = geo.more;
        this._inMore = new Set(ring.filter((u, i) => !geo.slots[i]).flat());
        if (more) {
            this._showMore(more.rect, wa, ring[more.first - 1].lead);
        } else if (this._more) {
            this._more.destroy();
            this._more = null;
        }
        // D'où sort une fenêtre qui apparaît, et où rentre celle qui
        // disparaît : la fenêtre générique, sinon le fond du cercle.
        const pit = more?.rect ?? {
            x: geo.vanish.x, y: geo.vanish.y, width: 0, height: 0,
        };

        // Du plus loin au plus proche : les plus proches dessus.
        const items = ring.map((u, i) => ({u, w: u[0], slot: geo.slots[i]}))
            .filter(it => it.slot)
            .sort((p, q) => p.slot.scale - q.slot.scale);
        const keep = new Set();
        for (const {u, w, slot} of items) {
            const actor = w.get_compositor_private();
            if (!actor)
                continue;
            keep.add(w);
            // Des jumeaux : une miniature des deux côte à côte, cadrée sur
            // la place de devant où ils sont posés.
            const twin = u.length > 1;
            const f = twin ? geo.front : w.get_frame_rect();
            const ox = twin ? f.x : actor.x, oy = twin ? f.y : actor.y;
            // Le clone reproduit l'acteur entier (ombres comprises) : on le
            // décale pour que le cadre de la fenêtre tombe sur sa place.
            // Réduit pour tenir entier dans sa place (une fenêtre plus
            // grande que la place de devant, ou en plein écran, a d'autres
            // proportions), centré dedans.
            const place = rect => {
                const sc = Math.min(rect.width / Math.max(1, f.width),
                    rect.height / Math.max(1, f.height));
                return {
                    x: rect.x + (rect.width - f.width * sc) / 2 - (f.x - ox) * sc - wa.x,
                    y: rect.y + (rect.height - f.height * sc) / 2 - (f.y - oy) * sc - wa.y,
                    scale_x: sc,
                    scale_y: sc,
                };
            };
            const to = place(slot.rect);
            // Plein écran : l'image fixe ; sinon le clone vivant. Une image
            // reprise (ou la fenêtre sortie du plein écran) remplace l'ancien.
            const snap = !twin && w.is_fullscreen() ? this._snaps.get(w) ?? null : null;
            const kind = twin ? `twin:${u.map(x => x.get_id()).join(',')}` : snap;
            let clone = this._clones.get(w);
            if (clone && clone._kind !== kind) {
                clone.destroy();
                this._clones.delete(w);
                clone = null;
            }
            if (!clone) {
                if (twin) {
                    clone = new Clutter.Actor({reactive: true, width: f.width, height: f.height});
                    for (const x of u) {
                        const a = x.get_compositor_private();
                        if (a)
                            clone.add_child(new Clutter.Clone({source: a}));
                    }
                } else if (snap) {
                    clone = new Clutter.Actor({content: snap, reactive: true,
                        width: actor.width, height: actor.height});
                } else {
                    clone = new Clutter.Clone({source: actor, reactive: true});
                }
                clone._kind = kind;
                clone.set_pivot_point(0, 0);
                clone.connect('button-press-event', () => {
                    this._unpin();
                    u.lead.activate(global.get_current_time());
                    return Clutter.EVENT_STOP;
                });
                if (u.includes(front)) {
                    // Elle quitte le devant : elle part de sa place réelle.
                    clone.set_position(ox - wa.x, oy - wa.y);
                } else if (this._index >= 0 && this._shownOnce) {
                    // Elle sort du fond (ou de la fenêtre générique).
                    const from = place(pit);
                    clone.set_position(from.x, from.y);
                    clone.set_scale(Math.max(from.scale_x, 0.01), Math.max(from.scale_y, 0.01));
                    clone.opacity = 0;
                } else {
                    clone.set_position(to.x, to.y);
                    clone.set_scale(to.scale_x, to.scale_y);
                }
                this._clones.set(w, clone);
                this._container.add_child(clone);
            }
            if (twin) {
                // Chaque jumeau à sa place réelle dans la place de devant.
                clone.get_children().forEach((c, k) => {
                    const a = u[k]?.get_compositor_private();
                    if (a)
                        c.set_position(a.x - f.x, a.y - f.y);
                });
            }
            this._container.set_child_above_sibling(clone, null);
            clone.ease({...to, opacity: 255, ...ease});
        }
        // Celles qui ne sont plus dessinées rentrent dans la fenêtre
        // générique (ou au fond), puis disparaissent.
        for (const [w, clone] of [...this._clones]) {
            if (keep.has(w))
                continue;
            this._clones.delete(w);
            const actor = w.get_compositor_private();
            if (!actor || !ring.some(u => u.includes(w)) || !St.Settings.get().enable_animations) {
                clone.destroy();
                continue;
            }
            const f = w.get_frame_rect();
            const sc = Math.max(0.01, pit.width / Math.max(1, f.width));
            clone.reactive = false;
            this._container.set_child_below_sibling(clone, null);
            clone.ease({
                x: pit.x - (f.x - actor.x) * sc - wa.x,
                y: pit.y - (f.y - actor.y) * sc - wa.y,
                scale_x: sc,
                scale_y: sc,
                opacity: 0,
                ...ease,
                onStopped: () => clone.destroy(),
            });
        }
        if (this._more)
            this._container.set_child_below_sibling(this._more, null);
        this._shownOnce = true;
    }

    // Fenêtre générique : un cadre neutre avec trois points translucides.
    // Un clic amène devant la première des fenêtres qu'elle contient.
    _showMore(rect, wa, first) {
        if (!this._more) {
            const more = new St.Widget({
                reactive: true,
                style: 'background-color: rgba(40, 40, 46, 0.92);' +
                    'border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 12px;',
            });
            more._bar = new St.Widget({
                style: 'background-color: rgba(255, 255, 255, 0.07);' +
                    'border-radius: 12px 12px 0 0;',
            });
            more.add_child(more._bar);
            more._dots = [0, 1, 2].map(() => {
                const dot = new St.Widget({
                    style: 'background-color: rgba(255, 255, 255, 0.4); border-radius: 999px;',
                });
                more.add_child(dot);
                return dot;
            });
            more.connect('button-press-event', () => {
                this._unpin();
                more._first?.activate(global.get_current_time());
                return Clutter.EVENT_STOP;
            });
            more.set_position(rect.x - wa.x, rect.y - wa.y);
            more.opacity = 0;
            this._container.add_child(more);
            this._more = more;
        }
        const more = this._more;
        more._first = first;
        const w = Math.round(rect.width), h = Math.round(rect.height);
        more.set_size(w, h);
        more._bar.set_position(0, 0);
        more._bar.set_size(w, Math.max(8, Math.round(h * 0.12)));
        const d = Math.max(6, Math.round(Math.min(w, h) * 0.09));
        more._dots.forEach((dot, i) => {
            dot.set_size(d, d);
            dot.set_position(Math.round(w / 2 + (i - 1) * d * 2.2 - d / 2),
                Math.round(h * 0.56 - d / 2));
        });
        more.ease({
            x: rect.x - wa.x,
            y: rect.y - wa.y,
            opacity: 255,
            duration: MOVE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }

    // Les clones restent juste sous la fenêtre de devant : mutter replace
    // les fenêtres à chaque changement d'empilement, et ce qui n'est pas une
    // fenêtre passerait au-dessus d'elles.
    _restack() {
        if (!this._container)
            return;
        const ws = global.workspace_manager.get_active_workspace();
        const front = this._lastFront?.get(ws);
        // Sous la fenêtre de devant, et sous ses deux jumeaux s'il y en a.
        const kids = global.window_group.get_children();
        const actor = this._twinOf(front)?.map(w => w.get_compositor_private())
            .filter(a => a && a.get_parent() === global.window_group)
            .sort((p, q) => kids.indexOf(p) - kids.indexOf(q))[0] ??
            front?.get_compositor_private();
        if (actor && actor.get_parent() === global.window_group)
            global.window_group.set_child_below_sibling(this._container, actor);
    }

    _clearClones() {
        for (const clone of this._clones?.values() ?? [])
            clone.destroy();
        this._clones?.clear();
        this._more = null; // détruite avec le conteneur
        this._container?.destroy();
        this._container = null;
        this._shownOnce = false;
    }

    _watch(win) {
        if (this._watched.has(win))
            return;
        const queue = () => this.queueSync();
        // mutter remontre un acteur caché (changement d'espace de travail…) :
        // il est recaché.
        const actor = win.get_compositor_private();
        if (!actor)
            return;
        const shown = actor.connect('notify::visible', () => {
            if (actor.visible && this._hidden.has(win))
                this.queueSync();
        });
        this._actorSignals.set(win, [actor, shown]);
        this._watched.set(win, [
            win.connect('unmanaging', () => {
                this._unwatch(win);
                this._hidden.delete(win);
                this._mins.delete(win);
                this._asked.delete(win);
                this._givenUp.delete(win);
                this._memEntries.delete(win);
                this._snaps.delete(win);
                this._unfulled.delete(win);
                this._wantMax.delete(win);
                this._dropFromGroup(win);
                const clone = this._clones.get(win);
                clone?.destroy();
                this._clones.delete(win);
                this.queueSync();
            }),
            win.connect('notify::minimized', queue),
            win.connect('notify::fullscreen', queue),
            win.connect('workspace-changed', queue),
            win.connect('size-changed', queue),
        ]);
    }

    _unwatch(win) {
        for (const id of this._watched.get(win) ?? [])
            win.disconnect(id);
        this._watched.delete(win);
        const [actor, id] = this._actorSignals.get(win) ?? [];
        if (actor)
            actor.disconnect(id);
        this._actorSignals.delete(win);
    }

    // Tout est rendu : fenêtres visibles, sans transformation, clones
    // retirés. Les fenêtres restent où elles sont.
    _teardown() {
        this._clearClones();
        for (const w of [...this._watched.keys()])
            this._unwatch(w);
        for (const w of [...this._hidden])
            this._show(w);
        for (const w of this._order ?? []) {
            const actor = w.get_compositor_private();
            if (actor && (actor.translation_x || actor.translation_y || actor.scale_x !== 1)) {
                actor.remove_transition('translation-x');
                actor.remove_transition('translation-y');
                actor.remove_transition('scale-x');
                actor.remove_transition('scale-y');
                actor.translation_x = actor.translation_y = 0;
                actor.scale_x = actor.scale_y = 1;
            }
        }
        this._fullSet?.clear();
        this._wantMax?.clear();
        this._snaps?.clear();
    }

    // Image fixe d'une fenêtre (Meta.WindowActor.paint_to_content) : une
    // texture en mémoire, jamais écrite sur le disque. Faute d'image, la
    // fenêtre garde son clone vivant.
    _snapshot(win, actor) {
        try {
            const content = actor.paint_to_content(null);
            if (content)
                this._snaps.set(win, content);
        } catch (e) {
            console.warn(`tillingz: carrousel, image de « ${win.get_title()} » : ${e.message}`);
        }
    }
}

// Les carrousels de l'extension : celui de l'écran paysage (carousel-monitor)
// et, si carousel-vertical-monitor est réglé, le carrousel vertical d'un
// écran portrait. Même interface qu'un carrousel seul : chaque appel va au
// carrousel de la fenêtre ou de l'écran concerné.
export class Carousels {
    constructor(ext, helpers) {
        this.main = new Carousel(ext, helpers);
        this.vertical = new Carousel(ext, helpers, true, this.main);
        this.main._other = this.vertical;
        this._all = [this.main, this.vertical];
    }

    enable() {
        this._all.forEach(c => c.enable());
    }

    disable() {
        this._all.forEach(c => c.disable());
    }

    // Carrousel de l'écran `index`, ou null.
    at(index) {
        return this._all.find(c => c.owns(index)) ?? null;
    }

    // Carrousel de la fenêtre (de son écran), ou null.
    of(win) {
        return win ? this.at(win.get_monitor()) : null;
    }

    // Carrousel de l'écran qui a le focus : celui de la fenêtre active, même
    // hors du cercle ; sans fenêtre active, celui du pointeur. Une fenêtre
    // active sur un écran à zones ne donne aucun carrousel (et non celui du
    // pointeur) : Super+Tab y ferait sauter le focus sur l'autre écran
    // (demande du 2027-01-01).
    _current() {
        const win = global.display.focus_window;
        return this.at(win ? win.get_monitor() : global.display.get_current_monitor());
    }

    // Fenêtre de devant du carrousel de l'écran `index`, ou null (pas de
    // carrousel, cercle vide). Pour focus-monitor-next / -previous.
    frontOn(index) {
        return this.at(index)?._members().front ?? null;
    }

    // Écran du carrousel paysage (cible « carousel » des règles de placement).
    monitorIndex() {
        return this.main.monitorIndex();
    }

    owns(index) {
        return !!this.at(index);
    }

    isMember(win) {
        return !!this.of(win)?.isMember(win);
    }

    inRing(win) {
        return !!this.of(win)?.inRing(win);
    }

    rotate(step) {
        this._current()?.rotate(step);
    }

    // Super+Tab : faux s'il n'y a pas de carrousel sur l'écran qui a le
    // focus (l'extension parcourt alors les zones de l'écran).
    cycle(step) {
        const c = this._current();
        c?.cycle(step);
        return !!c;
    }

    toggleFull() {
        this._current()?.toggleFull();
    }

    swap(step) {
        this._current()?.swap(step);
    }

    swapZone(dir) {
        this._current()?.swapZone(dir);
    }

    // Fenêtre envoyée sur l'écran `index` (par défaut celui du carrousel
    // paysage) : elle entre dans son cercle, devant.
    adopt(win, index = this.main.monitorIndex(), full = false) {
        this.at(index)?.adopt(win, full);
    }

    isFull(win) {
        return !!this.of(win)?.isFull(win);
    }

    // Fenêtre qui quitte son carrousel : il oublie son plein écran.
    release(win) {
        this.of(win)?._fullSet.delete(win);
    }

    adoptGroup(grp, index, rotate) {
        this.at(index)?.adoptGroup(grp, rotate);
    }

    takeGroup(win) {
        return this.of(win)?.takeGroup(win) ?? null;
    }

    queueSync() {
        this._all.forEach(c => c.queueSync());
    }

    _carrySlot(win) {
        this.of(win)?._carrySlot(win);
    }

    takeSlot(win) {
        // Chacun rend (et oublie) la sienne.
        return this._all.map(c => c.takeSlot(win)).find(s => s !== undefined);
    }

    // Places des fenêtres des carrousels dans la mémoire des fenêtres.
    get _memEntries() {
        return this._all.flatMap(c => [...c._memEntries ?? []]);
    }
}
