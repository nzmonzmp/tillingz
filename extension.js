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

import {Carousels} from './carousel.js';
import {cycleTarget} from './carousel-geometry.js';
import {Restorer} from './restore.js';
import {DIRECTIONS, ancestorSplit, center, cloneTree, collapseSplit, closestTo, containsPoint,
    dragSeparators, equalizeRun, equalizeTree, fitTree, focusShareOf, focusTree, insetRect, isLeaf, leafAt,
    isPortrait, leafOrder, monitorCycle, nearestInDirection, nodeArea, nodeAt, normalizePath, pathCounts, rotateTree, round3, treeLeaves, validTree, withNode}
    from './zone-tree.js';

// Taille minimale (px) d'une zone sans fenêtre de taille minimale connue.
const ZONE_FLOOR_PX = 100;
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
// Pointeur bougé de moins que cela entre la prise et la relâche : un clic,
// pas un geste (voir _endGrab).
const CLICK_PX = 4;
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
// Durée (ms) pendant laquelle le titre d'une fenêtre qui s'ouvre est suivi :
// une application pose souvent un titre provisoire (« Mozilla Firefox »)
// avant celui de la page, qu'une règle de placement peut attendre.
const TITLE_WAIT_MS = 20000;
// Délai (ms) après l'ouverture au bout duquel l'écran d'une fenêtre suivie
// pour son titre est retenu : un changement d'écran ensuite vient de
// l'utilisateur, et arrête le suivi.
const TITLE_SETTLE_MS = 1500;

// Début de la session, pris au premier enable() de ce processus GNOME Shell :
// un verrouillage d'écran désactive puis réactive l'extension, sans rouvrir
// la fenêtre de temps des règles de placement (le module reste chargé).
let sessionStart = 0;
// Règles de placement qui ont servi (texte JSON de la règle), et fenêtre des
// règles close : propres au processus, comme sessionStart.
const rulesServed = new Set();
let rulesClosed = false;
// Applications dont une fenêtre s'est déjà ouverte pendant la fenêtre des
// règles : seules leurs fenêtres suivantes voient leur titre suivi.
const rulesApps = new Set();
// Restauration des carrousels : les applications ne sont relancées qu'à la
// première activation, pendant le démarrage du Shell (ouverture de la
// session), jamais après un verrouillage.
let restoreStarted = false;
// Une fenêtre qui reste plus grande que sa zone de plus que ça (en pixels),
// après les réessais, a refusé la taille : c'est sa taille minimale.
const REFUSE_TOLERANCE = 4;
// Mesure de la taille minimale d'une fenêtre qui s'ouvre (_probeMinSize) :
// intervalle (ms) entre deux relevés du cadre, nombre de relevés identiques
// qui concluent, durée minimale et durée maximale (ms) de la mesure.
const PROBE_POLL_MS = 40;
const PROBE_STABLE = 4;
const PROBE_MIN_MS = 200;
const PROBE_MAX_MS = 1500;
// Fondu d'apparition (ms) de la fenêtre après la mesure.
const PROBE_FADE_MS = 150;
// Redimensionnements progressifs : durée (ms) et intervalle entre deux
// étapes (ms). Le mouvement ralentit en arrivant (ease-out cubique).
const ANIM_MS = 500;
const ANIM_FRAME_MS = 16;
// Ligne affichée sur un séparateur qui se déplace : largeur (px), temps
// d'affichage après la fin du mouvement et durée du fondu (ms).
const LINE_PX = 20;
// Attente maximale (ms) de la première image d'une fenêtre qui s'ouvre.
const FIRST_FRAME_MAX_MS = 1500;
// Fenêtre ouverte par un raccourci de lancement (gsd-media-keys : Super+E,
// Ctrl+Alt+T, calculatrice, raccourcis personnels) : la première fenêtre
// qui s'ouvre dans ce délai (µs) après le raccourci, sans le focus, le
// reçoit (_focusLaunched).
const LAUNCH_FOCUS_US = 10e6;
const LAUNCH_FOCUS_TRIES_MS = [150, 600];
const LINE_HOLD_MS = 400;
const LINE_FADE_MS = 300;
// Couleur des lignes : le violet d'accent de GNOME (#9141ac).
const LINE_COLOR = [145, 65, 172];

// Direction → voisin d'un écran (get_monitor_neighbor_index).
const MONITOR_DIRECTIONS = {
    left: Meta.DisplayDirection.LEFT,
    right: Meta.DisplayDirection.RIGHT,
    up: Meta.DisplayDirection.UP,
    down: Meta.DisplayDirection.DOWN,
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Maximisation, de GNOME 46 à 50. Mutter 49 a remplacé get_maximized() par
// is_maximized() (les deux sens) et get_maximize_flags() ; maximize() et
// unmaximize() n'y prennent plus d'argument. On suit la méthode présente, pas
// le numéro de version.
function isMaximized(win) {
    return typeof win.is_maximized === 'function'
        ? win.is_maximized()
        : win.get_maximized() === Meta.MaximizeFlags.BOTH;
}

// Maximisée dans au moins un sens (en hauteur seule, par exemple).
function isMaximizedAny(win) {
    return typeof win.get_maximize_flags === 'function'
        ? win.get_maximize_flags() !== 0
        : win.get_maximized() !== 0;
}

function maximize(win) {
    if (typeof win.is_maximized === 'function')
        win.maximize();
    else
        win.maximize(Meta.MaximizeFlags.BOTH);
}

function unmaximize(win) {
    if (typeof win.is_maximized === 'function')
        win.unmaximize();
    else
        win.unmaximize(Meta.MaximizeFlags.BOTH);
}

function rectOf(r) {
    return {x: r.x, y: r.y, width: r.width, height: r.height};
}

function sameRect(a, b, tol = 0) {
    return Math.abs(a.x - b.x) <= tol &&
        Math.abs(a.y - b.y) <= tol &&
        Math.abs(a.width - b.width) <= tol &&
        Math.abs(a.height - b.height) <= tol;
}

// Rectangle à la fraction `k` du chemin de `a` vers `b`.
function lerpRect(a, b, k) {
    const at = key => Math.round(a[key] + (b[key] - a[key]) * k);
    return {x: at('x'), y: at('y'), width: at('width'), height: at('height')};
}

const easeOutCubic = t => 1 - (1 - t) ** 3;

// Nom d'application ou classe de fenêtre, comparé sans casse ni suffixe.
function normName(v) {
    return String(v).toLowerCase().replace(/^wm_class:/, '').replace(/\.desktop$/, '');
}


export default class TillingzExtension extends Extension {
    enable() {
        sessionStart ||= GLib.get_monotonic_time();
        this._settings = this.getSettings();
        this._tracked = new Map(); // Meta.Window → {connector, zone, prev, signals, retry}
        this._connectors = new Map(); // index d'écran → connecteur
        this._signals = [];
        this._keys = [];
        this._grab = null;
        this._grabbing = null; // fenêtre en cours de déplacement / redimensionnement
        this._pendingFrames = new Map(); // acteur → id du signal first-frame
        this._probes = new Map(); // fenêtre en cours de mesure → état (_probeMinSize)
        this._titleWatch = new Map(); // fenêtre qui s'ouvre → suivi de son titre (_watchTitle)
        this._probed = new WeakMap(); // fenêtre → taille minimale mesurée
        this._lines = new Map(); // séparateur → {actor, timer} (voir _showLine)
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
        // Raccourcis de GNOME passés par le Shell (gsd-media-keys, raccourcis
        // personnels) : ils lancent souvent une application.
        this._launchAt = 0;
        this._launchTimers = new Set();
        this._connect(global.display, 'accelerator-activated',
            () => (this._launchAt = GLib.get_monotonic_time()));
        // Une disposition par espace de travail : elles suivent les espaces
        // créés, supprimés ou réordonnés.
        this._wsList = this._workspaces();
        this._migrateLayouts();
        for (const signal of ['workspace-added', 'workspace-removed', 'workspaces-reordered'])
            this._connect(global.workspace_manager, signal, () => this._syncWorkspaces());
        for (const key of ['gap', 'layouts', 'ratios']) {
            this._connect(this._settings, `changed::${key}`,
                () => this._reapplyAll());
        }
        this._connect(this._settings, 'changed::orientation-overrides',
            () => this._onOverridesChanged());
        this._focusZones = new Map(); // connecteur → zone de la dernière fenêtre active
        this._connect(global.display, 'notify::focus-window', () => this._onFocusZone());
        for (const key of ['focus-width', 'focus-height'])
            this._connect(this._settings, `changed::${key}`, () => this._reapplyAll());
        this._connect(this._settings, 'changed::show-separators', () => {
            for (const key of [...this._lines?.keys() ?? []])
                this._removeLine(key);
        });

        this._carousel = new Carousels(this, {isMaximized, isMaximizedAny, maximize, unmaximize});
        // Avant les carrousels : leur première mise en place reconnaît déjà
        // les fenêtres revenues.
        const atLogin = !restoreStarted && !!Main.layoutManager._startingUp;
        restoreStarted = true;
        this._restorer = new Restorer(this, this._carousel, atLogin);
        this._restorer.enable();
        this._carousel.enable();

        this._refreshConnectors();
    }

    disable() {
        // L'état des carrousels est écrit avant qu'ils ne s'arrêtent.
        this._restorer?.disable();
        this._restorer = null;
        this._carousel?.disable();
        this._carousel = null;

        for (const name of this._keys)
            Main.wm.removeKeybinding(name);
        this._keys = [];

        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];

        for (const [actor, ids] of this._pendingFrames) {
            for (const id of ids)
                actor.disconnect(id);
            if (ids.timer)
                GLib.source_remove(ids.timer);
        }
        this._pendingFrames = null;

        for (const win of [...this._probes.keys()])
            this._endProbe(win, 'stop');
        this._probes = null;
        this._probed = null;
        this._focusZones = null;
        if (this._focusIdle)
            GLib.source_remove(this._focusIdle);
        this._focusIdle = 0;
        for (const win of [...this._titleWatch.keys()])
            this._unwatchTitle(win);
        this._titleWatch = null;
        for (const id of this._launchTimers)
            GLib.source_remove(id);
        this._launchTimers = null;

        for (const win of [...this._tracked.keys()])
            this._untrack(win);
        this._tracked = null;

        this._releaseGrid();
        this._stopPreview();
        this._stopLiveResize(this._grab);
        for (const key of [...this._lines?.keys() ?? []])
            this._removeLine(key);
        this._lines = null;
        if (this._dropIdle) {
            GLib.source_remove(this._dropIdle);
            this._dropIdle = 0;
        }
        this._restoreEdgeTiling();

        this._cancellable.cancel();
        this._cancellable = null;
        this._connectors = null;
        this._stopLiveResize(this._grab);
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
            // O / K / L / M = haut / gauche / bas / droite partout
            // (demande du 2027-01-01, qui remplace celle du 2026-12-29 où
            // Super+K faisait comme Super+↑ dans le carrousel) : dans un
            // carrousel, haut / bas font tourner le cercle, gauche / droite
            // envoient vers l'écran voisin.
            'move-left': () => this._moveFocused('left'),
            'move-down': () => this._moveFocused('down'),
            'move-right': () => this._moveFocused('right'),
            'toggle-full': () => this._toggleFocused(),
            'separator-up': () => this._moveSeparator('up'),
            'separator-left': () => this._moveSeparator('left'),
            'separator-down': () => this._moveSeparator('down'),
            'separator-right': () => this._moveSeparator('right'),
            'ratio-reset': () => this._resetRatio(),
            // Rien à faire : la grille est tenue comme après tout raccourci.
            'show-grid': () => {},
            'split-vertical': () => this._splitZone('v'),
            'split-horizontal': () => this._splitZone('h'),
            'unsplit-vertical': () => this._unsplitZone('v'),
            'unsplit-horizontal': () => this._unsplitZone('h'),
            // Super+Ctrl+O/K/L/M : dans un groupe de la place de devant,
            // la fenêtre échange sa zone avec la voisine (choix de nzmonzmp,
            // 2027-01-01) ; sur un écran à zones, elle va dans la zone
            // voisine, comme Super+O/K/L/M.
            'zone-swap-up': () => this._moveFocused('up'),
            'zone-swap-left': () => this._moveFocused('left'),
            'zone-swap-down': () => this._moveFocused('down'),
            'zone-swap-right': () => this._moveFocused('right'),
            'focus-up': () => this._focusDirection('up'),
            'focus-left': () => this._focusDirection('left'),
            'focus-down': () => this._focusDirection('down'),
            'focus-right': () => this._focusDirection('right'),
            // Nav+Tab du clavier de nzmonzmp (demande du 2027-01-01) : le
            // focus passe à l'écran suivant, de gauche à droite.
            'focus-monitor-next': () => {
                this._focusMonitor(1);
                return false;
            },
            'focus-monitor-previous': () => {
                this._focusMonitor(-1);
                return false;
            },
            'carousel-toggle': () => {
                this._settings.set_boolean('carousel-enabled',
                    !this._settings.get_boolean('carousel-enabled'));
                return false;
            },
            // Sym+Tab du clavier de nzmonzmp : le focus parcourt les
            // fenêtres de l'espace de la fenêtre active, puis le cercle
            // tourne (demande du 2027-01-02, carousel.js, cycle) ; sur un
            // écran à zones, il parcourt ses zones (_cycleZones).
            'carousel-next': () => {
                if (!this._carousel?.cycle(1))
                    this._cycleZones(1);
                return false;
            },
            'carousel-previous': () => {
                if (!this._carousel?.cycle(-1))
                    this._cycleZones(-1);
                return false;
            },
            // En plus de Super+P (split-horizontal) et de Super+Maj+P
            // (unsplit-horizontal), dans un carrousel : la fenêtre de devant
            // change de place dans le cercle (demandes du 2027-01-01).
            'carousel-swap-previous': () => {
                this._carousel?.swap(-1);
                return false;
            },
            'carousel-swap-next': () => {
                this._carousel?.swap(1);
                return false;
            },
        };
        // Sur l'écran d'un carrousel, qui n'a pas de zones, ces raccourcis
        // découpent la place de devant (DESIGN.md, « Zones dans la place de
        // devant »), avec les touches choisies par nzmonzmp le 2027-01-01 :
        // Super+I / Super+Maj+I créent / retirent une séparation verticale,
        // Super+U / Super+Maj+U une horizontale ; Super+Maj+O/K/L/M déplacent
        // les séparateurs, Super+Ctrl+O/K/L/M échangent deux fenêtres du
        // groupe. Super+P / Super+Maj+P y font remonter / descendre la
        // fenêtre de devant d'une place dans le cercle (choix de nzmonzmp,
        // même jour). Super+Maj+P porte unsplit-horizontal, qu'il garde sur
        // les écrans à zones (pendant de Super+P, qui y coupe en haut /
        // bas) : dans un carrousel, la touche P fait l'échange, U retire.
        const gridOnly = new Set(['separator-up', 'separator-left', 'separator-down',
            'separator-right', 'ratio-reset', 'show-grid', 'split-vertical',
            'split-horizontal', 'unsplit-vertical', 'unsplit-horizontal',
            'zone-swap-up', 'zone-swap-left', 'zone-swap-down', 'zone-swap-right']);
        const inCarousel = {
            'split-vertical': c => c.cut('v'),
            'split-horizontal': c => c.swap(-1),
            'unsplit-vertical': c => c.unsplit('v'),
            'unsplit-horizontal': c => this._eventKeyIs(Clutter.KEY_p, Clutter.KEY_P)
                ? c.swap(1) : c.unsplit('h'),
            'zone-swap-up': c => c.swapZone('up'),
            'zone-swap-left': c => c.swapZone('left'),
            'zone-swap-down': c => c.swapZone('down'),
            'zone-swap-right': c => c.swapZone('right'),
            'separator-up': c => c.moveSeparator('up'),
            'separator-left': c => c.moveSeparator('left'),
            'separator-down': c => c.moveSeparator('down'),
            'separator-right': c => c.moveSeparator('right'),
            'ratio-reset': c => c.cut('h'),
        };
        for (const [name, handler] of Object.entries(actions)) {
            Main.wm.addKeybinding(name, this._settings,
                Meta.KeyBindingFlags.NONE, Shell.ActionMode.NORMAL, () => {
                    // Une fenêtre que l'utilisateur range lui-même n'est plus
                    // reprise par une règle de placement.
                    if (global.display.focus_window)
                        this._unwatchTitle(global.display.focus_window);
                    if (gridOnly.has(name) &&
                        this._carousel?.inRing(global.display.focus_window)) {
                        inCarousel[name]?.(this._carousel.of(global.display.focus_window));
                        return;
                    }
                    // false : action faite hors de la grille, qu'on n'affiche pas.
                    if (handler() !== false)
                        this._holdGrid();
                });
            this._keys.push(name);
        }
    }

    // Vrai si la touche de l'événement en cours est l'une de `syms`. Le
    // gestionnaire d'un raccourci ne reçoit pas la touche (unsplit-horizontal
    // porte P et U) : on la lit dans l'événement en cours de traitement.
    _eventKeyIs(...syms) {
        let sym = 0;
        try {
            sym = Clutter.get_current_event()?.get_key_symbol?.() ?? 0;
        } catch {}
        return syms.includes(sym);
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
                this._carousel?.queueSync();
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

    // Dispositions : une par espace de travail, chacune connecteur → arbre.
    // Le tableau peut être plus long que la liste des espaces : la fin garde
    // les dispositions des espaces qui n'existent plus (après une
    // reconnexion, GNOME recrée les espaces au fur et à mesure).
    _layouts() {
        let l;
        try {
            l = JSON.parse(this._settings.get_string('layouts'));
        } catch {
            return [];
        }
        const isMap = v => v && typeof v === 'object' && !Array.isArray(v);
        if (Array.isArray(l))
            return l.map(v => isMap(v) ? v : {});
        // Ancien format (une disposition pour tous les espaces) : copiée sur
        // chacun.
        if (isMap(l)) {
            const n = Math.max(1, global.workspace_manager.get_n_workspaces());
            return Array.from({length: n}, () => JSON.parse(JSON.stringify(l)));
        }
        return [];
    }

    _migrateLayouts() {
        try {
            if (Array.isArray(JSON.parse(this._settings.get_string('layouts'))))
                return;
        } catch {}
        this._settings.set_string('layouts', JSON.stringify(this._layouts()));
    }

    _workspaces() {
        const wm = global.workspace_manager;
        return Array.from({length: wm.get_n_workspaces()}, (_, i) => wm.get_workspace_by_index(i));
    }

    _activeWs() {
        return global.workspace_manager.get_active_workspace_index();
    }

    // Espace de travail d'une fenêtre ; l'espace actif pour une fenêtre
    // présente sur tous (elle suit la disposition de l'espace affiché).
    _wsOf(win) {
        if (!win || win.is_on_all_workspaces())
            return this._activeWs();
        return win.get_workspace()?.index() ?? this._activeWs();
    }

    // Les dispositions suivent les espaces : un espace supprimé emporte la
    // sienne, un espace déplacé garde la sienne. Un nouvel espace reprend
    // celle de l'espace actif, ou, ajouté en fin de liste, celle que
    // l'espace de même rang avait avant (fin du tableau).
    _syncWorkspaces() {
        const old = this._wsList ?? [];
        const cur = this._workspaces();
        this._wsList = cur;
        const all = this._layouts();
        const tail = all.slice(old.length);
        const active = global.workspace_manager.get_active_workspace();
        const source = all[old.indexOf(active)] ?? all[0] ?? {};
        const kept = cur.filter(w => old.includes(w)).length;
        const out = cur.map((ws, i) => {
            const j = old.indexOf(ws);
            if (j >= 0)
                return all[j] ?? {};
            if (i >= kept && tail.length)
                return tail.shift();
            return JSON.parse(JSON.stringify(source));
        });
        const text = JSON.stringify(out.concat(tail));
        if (text !== this._settings.get_string('layouts'))
            this._settings.set_string('layouts', text);
    }

    // Disposition de l'écran `mon` sur l'espace `ws` (copie modifiable). Par
    // défaut : un séparateur dans le sens de la coupure de l'écran, au ratio
    // de l'ancienne clé `ratios` s'il y en a un.
    _layout(mon, ws = this._activeWs()) {
        const stored = this._layouts()[ws]?.[mon.connector];
        if (validTree(stored))
            return cloneTree(stored);
        const split = mon.cut === 'vertical' ? 'v' : 'h';
        const old = this._settings.get_value('ratios').deep_unpack()[mon.connector];
        const ratio = typeof old === 'number' ? clamp(old, 0.05, 0.95) : 0.5;
        return {split, ratio, a: {}, b: {}};
    }

    // Enregistre la disposition de l'écran `mon` sur l'espace `ws`, ajustée
    // d'abord pour que chaque fenêtre de l'écran sur cet espace tienne dans
    // sa zone (voir _fitLayout) ; changed::layouts replace les fenêtres.
    // Renvoie faux si rien n'a changé (aucun signal émis).
    _saveLayout(mon, tree, ws = this._activeWs(), culprit = null) {
        const before = this._layout(mon, ws);
        this._fitLayout(mon, tree, ws, culprit);
        if (ws === this._activeWs())
            this._showMovedSeparators(mon, ws, before, tree);
        const layouts = this._layouts();
        while (layouts.length <= ws)
            layouts.push({});
        layouts[ws][mon.connector] = tree;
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
            const split = mon.cut === 'vertical' ? 'v' : 'h';
            for (const l of layouts) {
                const tree = l[mon.connector];
                if (validTree(tree) && tree.split && tree.split !== split) {
                    tree.split = split;
                    changed = true;
                }
            }
        }
        if (changed)
            this._settings.set_string('layouts', JSON.stringify(layouts));
        else
            this._reapplyAll();
    }

    _setNodeRatio(mon, tree, nodePath, ratio, ws) {
        const node = nodeAt(tree, nodePath);
        node.ratio = round3(clamp(ratio, 0.001, 0.999));
        // Ratio inchangé (butée) : pas de signal, on replace quand même les
        // fenêtres (l'une a pu être redimensionnée à la souris).
        if (!this._saveLayout(mon, tree, ws))
            this._reapplyAll();
    }

    // Taille minimale connue d'une fenêtre : celle qu'elle a refusée depuis
    // son ouverture, sinon celle retenue pour son application.
    _minSize(entry, m = this._memory()) {
        const mem = entry.app ? this._appMemory(m, entry.app).min : {};
        return {...mem, ...entry.min};
    }

    // Fenêtres rangées dans une zone de l'écran, sur l'espace `ws` (réduites
    // comprises : elles reviendront dans leur zone) : [[win, entry]].
    _windowsOn(mon, ws) {
        const workspace = global.workspace_manager.get_workspace_by_index(ws);
        if (!workspace)
            return [];
        return [...this._tracked ?? []].filter(([win, entry]) =>
            entry.connector === mon.connector && entry.zone !== 'full' &&
            win.located_on_workspace(workspace));
    }

    // Taille minimale de chaque zone de `tree` (espace `ws`) : la plus grande
    // taille minimale connue de ses fenêtres, plus l'espace que insetRect
    // retire à cette zone (`gap` contre un bord de la zone de travail, la
    // moitié contre un séparateur). Ce retrait ne dépend que de la place de
    // la zone dans l'arbre, pas des ratios : une fenêtre à sa taille
    // minimale tient donc exactement dans la zone qui la contenait.
    // `extra` ({path, min}) compte une fenêtre de plus, `skip` une de moins.
    _zoneMins(mon, tree, ws, extra = null, skip = null) {
        const gap = this._settings.get_int('gap');
        const wa = mon.workArea;
        const m = this._memory();
        const mins = new Map();
        const insets = new Map();
        for (const {path, raw} of treeLeaves(tree, wa)) {
            mins.set(path, {width: ZONE_FLOOR_PX, height: ZONE_FLOOR_PX});
            insets.set(path, {
                width: (raw.x === wa.x ? gap : Math.ceil(gap / 2)) +
                    (raw.x + raw.width === wa.x + wa.width ? gap : Math.floor(gap / 2)),
                height: (raw.y === wa.y ? gap : Math.ceil(gap / 2)) +
                    (raw.y + raw.height === wa.y + wa.height ? gap : Math.floor(gap / 2)),
            });
        }
        const add = (path, min) => {
            const z = mins.get(path);
            for (const size of ['width', 'height']) {
                if (min[size])
                    z[size] = Math.max(z[size], min[size] + insets.get(path)[size]);
            }
        };
        for (const [win, entry] of this._windowsOn(mon, ws)) {
            if (win !== skip)
                add(normalizePath(tree, entry.zone), this._minSize(entry, m));
        }
        if (extra)
            add(extra.path, extra.min);
        return mins;
    }

    // Réagence les zones de `tree` (espace `ws`) pour que chaque fenêtre de
    // l'écran sur cet espace tienne dans la sienne. Si l'écran n'y suffit
    // pas, des fenêtres partent sur un autre écran, là où elles tiennent. On
    // choisit d'abord une fenêtre dont le départ suffit, en commençant par
    // `culprit` (celle qui vient d'arriver ou de refuser sa taille), puis les
    // plus grandes.
    _fitLayout(mon, tree, ws, culprit = null) {
        if (!this._tracked)
            return;
        const wa = mon.workArea;
        const fitsWithout = win =>
            fitTree(cloneTree(tree), '', wa, this._zoneMins(mon, tree, ws, null, win));
        const m = this._memory();
        const area = ([win, entry]) => win === culprit ? Infinity
            : (this._minSize(entry, m).width ?? 0) * (this._minSize(entry, m).height ?? 0);
        const tried = new Set();
        while (!fitTree(tree, '', wa, this._zoneMins(mon, tree, ws))) {
            const candidates = this._windowsOn(mon, ws)
                .filter(([win]) => !tried.has(win))
                .sort((x, y) => area(y) - area(x));
            if (candidates.length === 0)
                return;
            const [win, entry] = candidates.find(([w]) => fitsWithout(w)) ?? candidates[0];
            tried.add(win);
            const room = this._findRoom(entry, mon, ws);
            if (!room)
                continue;
            this._track(win, room.mon.connector, room.path);
            if (!this._saveLayout(room.mon, room.tree, ws))
                this._place(win, this._zones(room.mon, room.tree).find(z => z.path === room.path).rect);
        }
    }

    // Zone d'un autre écran, sur l'espace `ws`, où la fenêtre tient sans
    // écraser les autres (une zone vide de préférence, puis la plus grande) :
    // {mon, tree, path}, `tree` étant déjà ajusté, ou null.
    _findRoom(entry, from, ws) {
        const min = this._minSize(entry);
        let best = null;
        for (const mon of this._monitors()) {
            if (mon.connector === from.connector)
                continue;
            const tree = this._layout(mon, ws);
            const used = new Set(this._windowsOn(mon, ws).map(([, e]) => normalizePath(tree, e.zone)));
            for (const leaf of treeLeaves(tree, mon.workArea)) {
                const test = cloneTree(tree);
                if (!fitTree(test, '', mon.workArea,
                    this._zoneMins(mon, test, ws, {path: leaf.path, min})))
                    continue;
                const score = [used.has(leaf.path) ? 0 : 1, leaf.raw.width * leaf.raw.height];
                if (!best || score[0] > best.score[0] ||
                    (score[0] === best.score[0] && score[1] > best.score[1]))
                    best = {mon, tree: test, path: leaf.path, score};
            }
        }
        return best;
    }

    // Zone de référence pour les raccourcis de séparateur : celle de la
    // fenêtre active, sinon celle sous le pointeur.
    _activeZone() {
        const win = this._focused();
        if (win) {
            const entry = this._entry(win);
            const index = entry ? this._indexOf(entry.connector) : win.get_monitor();
            const mon = this._monitor(index >= 0 ? index : 0);
            const ws = this._wsOf(win);
            const tree = this._layout(mon, ws);
            if (entry && entry.zone !== 'full')
                return {mon, ws, tree, path: normalizePath(tree, entry.zone)};
            if (entry?.prev != null)
                return {mon, ws, tree, path: normalizePath(tree, entry.prev)};
            return {mon, ws, tree, path: leafAt(tree, mon.workArea, center(win.get_frame_rect()))};
        }
        const mon = this._currentMonitor();
        const ws = this._activeWs();
        const tree = this._layout(mon, ws);
        const [x, y] = global.get_pointer();
        return {mon, ws, tree, path: leafAt(tree, mon.workArea, {x, y})};
    }

    // Déplace le séparateur le plus proche de la zone active dans la
    // direction `dir` : vertical pour ← →, horizontal pour ↑ ↓.
    _moveSeparator(dir) {
        const {axis, sign} = DIRECTIONS[dir];
        const {mon, ws, tree, path} = this._activeZone();
        const nodePath = ancestorSplit(tree, path, axis === 'x' ? 'v' : 'h');
        if (nodePath === null)
            return;
        const step = this._settings.get_double('step');
        // Sur le chemin de la zone active agrandie, le geste règle sa part.
        const side = this._focusSide(this._focusPath(mon, tree), nodePath);
        if (side !== null && this._focusShares()[nodeAt(tree, nodePath).split] > 0) {
            const shown = this._focusTree(mon, tree);
            const node = nodeAt(shown, nodePath);
            this._setFocusShare(node.ratio + sign * step, side, node.split,
                pathCounts(shown, this._focusPath(mon, tree)));
            return;
        }
        this._setNodeRatio(mon, tree, nodePath, nodeAt(tree, nodePath).ratio + sign * step, ws);
    }

    // Uniformise les zones de l'écran courant : chaque séparateur partage sa
    // place au prorata du nombre de colonnes (ou de rangées) de chaque côté,
    // pour que toutes les zones d'une même rangée aient la même largeur (et
    // celles d'une même colonne la même hauteur), puis ajusté aux tailles
    // minimales des fenêtres.
    _resetRatio() {
        const {mon, ws, tree} = this._activeZone();
        equalizeTree(tree);
        if (!this._saveLayout(mon, tree, ws))
            this._reapplyAll();
    }

    // Coupe la zone active en deux (`orient` : 'v' gauche / droite, 'h'
    // haut / bas). Ses fenêtres vont dans la première moitié. La coupure est
    // refusée seulement si les fenêtres de l'écran n'y tiendraient plus, à
    // leur taille minimale connue (ZONE_FLOOR_PX sans taille connue) : les
    // séparateurs peuvent bouger pour leur faire de la place, mais aucune ne
    // doit partir sur un autre écran.
    _splitZone(orient) {
        const {mon, ws, tree, path} = this._activeZone();
        const split = withNode(tree, path, {split: orient, ratio: 0.5, a: {}, b: {}});
        // Parts égales avec les coupures voisines de même sens.
        equalizeRun(split, path);
        if (!fitTree(cloneTree(split), '', mon.workArea, this._zoneMins(mon, split, ws)))
            return;
        this._saveLayout(mon, split, ws);
    }

    // Retire le séparateur d'orientation `orient` le plus proche de la zone
    // active : le côté de la zone active s'étend sur toute la place. Les
    // fenêtres de l'autre côté vont dans la zone qui recouvre maintenant
    // leur ancien emplacement.
    _unsplitZone(orient) {
        const {mon, ws, tree, path} = this._activeZone();
        const nodePath = ancestorSplit(tree, path, orient);
        if (nodePath === null)
            return;
        const wa = mon.workArea;
        const side = path[nodePath.length];
        const oldLeaves = treeLeaves(tree, wa);
        const collapsed = collapseSplit(tree, nodePath, side);
        const newTree = collapsed.tree;
        const remap = p => {
            const q = collapsed.remap(p);
            if (q !== null)
                return q;
            const old = oldLeaves.find(l => l.path === normalizePath(tree, p));
            return old ? leafAt(newTree, wa, center(old.raw)) : nodePath;
        };
        for (const [win, entry] of this._tracked) {
            if (entry.connector !== mon.connector || this._wsOf(win) !== ws)
                continue;
            if (entry.zone !== 'full')
                entry.zone = remap(entry.zone);
            entry.prev = remap(entry.prev);
        }
        const m = this._memory();
        for (const key of Object.keys(m)) {
            const mem = this._appMemory(m, key);
            mem.slots = mem.slots.map(s => s && s.connector === mon.connector &&
                s.zone !== 'full' && (s.ws ?? ws) === ws ? {...s, zone: remap(s.zone)} : s);
            m[key] = this._packMemory(mem);
        }
        this._saveMemory(m);
        this._saveLayout(mon, newTree, ws);
    }

    // ------------------------------------------------------------- lignes

    // Quand un séparateur se déplace, toute la grille s'affiche : une ligne
    // en dégradé (LINE_PX de large, transparente sur les bords) sur chaque
    // séparateur de l'écran. Celles qui bougent suivent les fenêtres, au même
    // rythme ; toutes s'effacent ensuite.
    _showMovedSeparators(mon, ws, before, after) {
        const moved = (a, b) => !isLeaf(a) && !isLeaf(b) && a.split === b.split &&
            (a.ratio !== b.ratio || moved(a.a, b.a) || moved(a.b, b.b));
        if (!moved(before, after) || this._screenCovered(mon, ws))
            return;
        const wa = mon.workArea;
        // `a` : le nœud de même chemin avant le changement, si la structure
        // est la même jusque-là ; sinon null (la ligne apparaît sur place).
        const walk = (a, b, path) => {
            if (isLeaf(b))
                return;
            const same = !isLeaf(a) && a.split === b.split;
            const to = this._separatorRect(b.split, b.ratio, nodeArea(after, path, wa));
            const from = same
                ? this._separatorRect(b.split, a.ratio, nodeArea(before, path, wa))
                : to;
            this._showLine(`${mon.connector}:${ws}:${path}`, b.split, from, to);
            walk(same ? a.a : null, b.a, `${path}a`);
            walk(same ? a.b : null, b.b, `${path}b`);
        };
        walk(before, after, '');
    }

    // Rectangle de la ligne d'un séparateur de sens `split`, au ratio
    // `ratio`, dans la zone `area` du nœud.
    _separatorRect(split, ratio, area) {
        const half = LINE_PX / 2;
        if (split === 'v') {
            const x = area.x + Math.round(area.width * ratio);
            return {x: x - half, y: area.y, width: LINE_PX, height: area.height};
        }
        const y = area.y + Math.round(area.height * ratio);
        return {x: area.x, y: y - half, width: area.width, height: LINE_PX};
    }

    // `live` : la ligne reste affichée (redimensionnement ou déplacement à la
    // souris en cours, Super enfoncé : voir _fadeLines). `animate` : elle
    // glisse jusqu'à `to` au lieu de s'y mettre tout de suite. Tant que la
    // grille est tenue (_holdGrid), toute ligne reste affichée.
    _showLine(key, split, from, to, live = false, animate = !live) {
        // Réglage show-separators : rien n'est dessiné.
        if (!this._settings.get_boolean('show-separators'))
            return;
        let line = this._lines.get(key);
        if (!line) {
            const [r, g, b] = LINE_COLOR;
            const dir = split === 'v' ? 'horizontal' : 'vertical';
            const half = (start, end) => new St.Widget({
                x_expand: true,
                y_expand: true,
                style: `background-gradient-direction: ${dir};
                    background-gradient-start: rgba(${r},${g},${b},${start});
                    background-gradient-end: rgba(${r},${g},${b},${end});`,
            });
            // Clutter.BoxLayout plutôt que St.BoxLayout : sa propriété
            // `vertical` est dépréciée depuis GNOME 48, et `orientation`
            // n'existe sur St.BoxLayout qu'à partir de 48.
            const actor = new St.Widget({
                reactive: false,
                layout_manager: new Clutter.BoxLayout({
                    orientation: split === 'h'
                        ? Clutter.Orientation.VERTICAL
                        : Clutter.Orientation.HORIZONTAL,
                }),
            });
            actor.add_child(half(0, 0.9));
            actor.add_child(half(0.9, 0));
            actor.set_position(from.x, from.y);
            actor.set_size(from.width, from.height);
            Main.layoutManager.uiGroup.add_child(actor);
            line = {actor, timer: 0};
            this._lines.set(key, line);
        }
        if (line.timer) {
            GLib.source_remove(line.timer);
            line.timer = 0;
        }
        const actor = line.actor;
        actor.remove_all_transitions();
        actor.opacity = 255;
        line.live = live || !!this._gridHold;
        if (!animate) {
            actor.set_position(to.x, to.y);
            actor.set_size(to.width, to.height);
            return;
        }
        actor.ease({
            x: to.x,
            y: to.y,
            width: to.width,
            height: to.height,
            duration: ANIM_MS,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
        if (!line.live)
            this._fadeLine(key, line, ANIM_MS + LINE_HOLD_MS);
    }

    // La ligne s'efface dans `delay` ms.
    _fadeLine(key, line, delay) {
        line.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            line.timer = 0;
            line.actor.ease({
                opacity: 0,
                duration: LINE_FADE_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                    if (this._lines?.get(key) === line)
                        this._removeLine(key);
                },
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    // Les lignes restées affichées (redimensionnement fini) s'effacent.
    _fadeLines() {
        for (const [key, line] of this._lines ?? []) {
            if (line.live) {
                line.live = false;
                this._fadeLine(key, line, LINE_HOLD_MS);
            }
        }
    }

    // Vrai si la fenêtre du dessus de l'écran `mon` sur l'espace `ws` prend
    // tout l'écran (maximisée ou en plein écran) : la grille, cachée
    // derrière elle, n'est pas affichée.
    _screenCovered(mon, ws) {
        // L'écran du carrousel n'a pas de grille.
        if (this._carousel?.owns(mon.index))
            return true;
        const space = global.workspace_manager.get_workspace_by_index(ws);
        if (!space)
            return false;
        const wins = global.display.sort_windows_by_stacking(space.list_windows())
            .filter(w => w.get_monitor() === mon.index && !w.minimized &&
                w.showing_on_its_workspace() &&
                w.get_window_type() === Meta.WindowType.NORMAL);
        const top = wins.at(-1);
        return !!top && (this._isMaximized(top) || top.is_fullscreen());
    }

    // Toute la grille de `tree`, lignes à leur place et sans effacement.
    _showGridLive(mon, ws, tree) {
        const walk = (node, path) => {
            if (isLeaf(node))
                return;
            const rect = this._separatorRect(node.split, node.ratio,
                nodeArea(tree, path, mon.workArea));
            this._showLine(`${mon.connector}:${ws}:${path}`, node.split, rect, rect, true);
            walk(node.a, `${path}a`);
            walk(node.b, `${path}b`);
        };
        walk(tree, '');
    }

    _removeLine(key) {
        const line = this._lines.get(key);
        if (!line)
            return;
        if (line.timer)
            GLib.source_remove(line.timer);
        line.actor.destroy();
        this._lines.delete(key);
    }

    // ------------------------------------------------------- grille tenue

    // Après un raccourci de tillingz, ou un déplacement ou redimensionnement
    // à la souris lâché avec Super enfoncé, la grille de l'écran de la
    // fenêtre active reste affichée tant que Super est enfoncé. Elle suit les
    // changements de disposition, d'écran et d'espace de travail, et
    // s'efface au relâchement.
    _superDown() {
        const [, , mods] = global.get_pointer();
        return (mods & Clutter.ModifierType.MOD4_MASK) !== 0;
    }

    _holdGrid() {
        if (!this._superDown())
            return;
        this._gridHold = true;
        this._holdSig = null;
        this._refreshHeldGrid();
        if (this._holdTimer)
            return;
        this._holdTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PREVIEW_POLL_MS, () => {
            if (!this._superDown()) {
                this._holdTimer = 0;
                this._releaseGrid();
                return GLib.SOURCE_REMOVE;
            }
            this._refreshHeldGrid();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _releaseGrid() {
        if (this._holdTimer) {
            GLib.source_remove(this._holdTimer);
            this._holdTimer = 0;
        }
        if (!this._gridHold)
            return;
        this._gridHold = false;
        this._holdSig = null;
        // Pendant un geste à la souris, c'est lui qui efface la grille.
        if (!this._previewTimer && !this._grab?.placed)
            this._fadeLines();
    }

    _refreshHeldGrid() {
        // Un geste à la souris en cours affiche déjà sa propre grille.
        if (this._previewTimer || this._grab?.placed)
            return;
        const focus = global.display.focus_window;
        const index = focus && this._isManageable(focus)
            ? focus.get_monitor()
            : global.display.get_current_monitor();
        if (index < 0)
            return;
        const mon = this._monitor(index);
        const ws = this._activeWs();
        const tree = this._layout(mon, ws);
        const wa = mon.workArea;
        const covered = this._screenCovered(mon, ws);
        const sig = JSON.stringify([mon.connector, ws, wa, tree, covered]);
        if (sig === this._holdSig)
            return;
        this._holdSig = sig;
        const wanted = new Map();
        const walk = (node, path) => {
            if (isLeaf(node))
                return;
            wanted.set(`${mon.connector}:${ws}:${path}`,
                [node.split, this._separatorRect(node.split, node.ratio,
                    nodeArea(tree, path, wa))]);
            walk(node.a, `${path}a`);
            walk(node.b, `${path}b`);
        };
        if (!covered)
            walk(tree, '');
        // Séparateurs disparus, autre écran ou autre espace : effacés.
        for (const [key, line] of this._lines) {
            if (line.live && !wanted.has(key)) {
                line.live = false;
                this._fadeLine(key, line, 0);
            }
        }
        for (const [key, [split, rect]] of wanted)
            this._showLine(key, split, rect, rect, true, true);
    }

    // ----------------------------------------------------------------- zones

    // Zones de l'écran : [{mon, path, raw, rect}], `rect` tenant compte de
    // l'espace entre les fenêtres.
    // `raw` : l'arbre est déjà celui affiché (redimensionnement en direct).
    _zones(mon, tree = this._layout(mon), raw = false) {
        const gap = this._settings.get_int('gap');
        return treeLeaves(raw ? tree : this._focusTree(mon, tree), mon.workArea).map(l =>
            ({mon, path: l.path, raw: l.raw, rect: insetRect(l.raw, mon.workArea, gap)}));
    }

    // Parts de la zone active (`focus-width`, `focus-height`) : {v, h}.
    _focusShares() {
        return {v: this._settings.get_double('focus-width'), h: this._settings.get_double('focus-height')};
    }

    _focusOn() {
        const {v, h} = this._focusShares();
        return v > 0 || h > 0;
    }

    // Zone qui suit le focus : la zone de la dernière fenêtre active de
    // l'écran a la part `focus-width` de la largeur et `focus-height` de la
    // hauteur ; les séparateurs de son chemin lui donnent cette part, sens
    // par sens (focusTree), l'autre côté garde ses proportions. Les tailles
    // minimales passent avant (fitTree). La disposition enregistrée n'est
    // pas touchée : à 0, la coupure réglée à la main revient telle quelle.
    // L'écran du carrousel n'est pas concerné (ses groupes le sont,
    // carousel.js).
    _focusTree(mon, tree) {
        const path = this._focusPath(mon, tree);
        if (path === null)
            return tree;
        const t = focusTree(tree, path, this._focusShares());
        fitTree(t, '', mon.workArea, this._zoneMins(mon, t, this._activeWs()));
        return t;
    }

    // Chemin de la zone active de l'écran (_focusOn), ou null. Sans
    // zone retenue (aucune fenêtre rangée n'y a eu le focus, comme après un
    // déverrouillage), celle de la fenêtre rangée la plus récemment utilisée.
    _focusPath(mon, tree = this._layout(mon)) {
        if (!this._focusOn() || isLeaf(tree) ||
            !this._focusZones || this._carousel?.owns(mon.index))
            return null;
        let zone = this._focusZones.get(mon.connector);
        if (zone == null) {
            const ws = global.workspace_manager.get_active_workspace();
            const recent = global.display.get_tab_list(Meta.TabList.NORMAL, ws).find(w => {
                const e = this._tracked?.get(w);
                return e && e.zone !== 'full' && e.connector === mon.connector;
            });
            if (!recent)
                return null;
            zone = this._tracked.get(recent).zone;
            this._focusZones.set(mon.connector, zone);
        }
        return normalizePath(tree, zone);
    }

    // Séparateur `nodePath` sur le chemin de la zone active `fpath` : le
    // côté de la zone active.
    _focusSide(fpath, nodePath) {
        return fpath !== null && fpath.length > nodePath.length && fpath.startsWith(nodePath)
            ? fpath[nodePath.length] : null;
    }

    // Un geste sur un séparateur du chemin de la zone active règle la part
    // de son sens (`focus-width` pour `v`, `focus-height` pour `h`,
    // enregistrée) : `ratio` est le nouveau ratio affiché du séparateur,
    // `side` le côté de la zone active, `counts` les séparateurs de chaque
    // sens de son chemin (focusShareOf). Un sens coupé (0) le reste : le
    // séparateur est alors réglé comme d'habitude (_splitFocusGesture).
    _setFocusShare(ratio, side, split, counts) {
        const key = split === 'v' ? 'focus-width' : 'focus-height';
        const part = clamp(side === 'a' ? ratio : 1 - ratio, 0.05, 0.95);
        const share = round3(clamp(focusShareOf(part, counts[split]), 0.05, 0.95));
        if (share !== this._settings.get_double(key))
            this._settings.set_double(key, share);
        else
            this._reapplyAll();
    }

    // Après un geste à la souris sur l'arbre affiché (`before` → `after`) :
    // les séparateurs du chemin de la zone active règlent sa part, les
    // autres sont recopiés dans la disposition enregistrée `stored`.
    _splitFocusGesture(stored, before, after, fpath, nodePath = '') {
        if (isLeaf(after) || isLeaf(stored))
            return;
        const side = this._focusSide(fpath, nodePath);
        if (side !== null && this._focusShares()[after.split] > 0) {
            if (after.ratio !== before.ratio)
                this._setFocusShare(after.ratio, side, after.split, pathCounts(before, fpath));
        } else {
            stored.ratio = after.ratio;
        }
        this._splitFocusGesture(stored.a, before.a, after.a, fpath, `${nodePath}a`);
        this._splitFocusGesture(stored.b, before.b, after.b, fpath, `${nodePath}b`);
    }

    // La fenêtre active, rangée dans une zone : sa zone suit le focus.
    _onFocusZone() {
        if (!this._focusOn())
            return;
        const entry = this._tracked?.get(global.display.focus_window);
        if (!entry || entry.zone === 'full' ||
            this._focusZones.get(entry.connector) === entry.zone)
            return;
        this._focusZones.set(entry.connector, entry.zone);
        this._reapplyAll();
    }

    _allZones(ws = this._activeWs()) {
        return this._monitors().flatMap(mon => this._zones(mon, this._layout(mon, ws)));
    }

    // Rectangle de la zone `path` (corrigé si la disposition a changé).
    _zoneRect(mon, path, ws = this._activeWs()) {
        const tree = this._layout(mon, ws);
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
        return isMaximized(win);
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
            // Fenêtre qui sort du carrousel : elle reprend sa place dans la
            // mémoire des fenêtres, qui retient ainsi son nouvel écran.
            const slot = this._carousel?.takeSlot(win);
            if (Number.isInteger(slot))
                entry.slot = slot;
            const probed = this._probed?.get(win);
            if (probed)
                entry.min = {...probed};
            entry.signals.push(win.connect('unmanaged', () => this._untrack(win)));
            entry.signals.push(win.connect('position-changed',
                () => this._onPositionChanged(win)));
            entry.signals.push(win.connect('workspace-changed',
                () => this._onWorkspaceChanged(win)));
            entry.signals.push(win.connect('size-changed',
                () => this._observeSize(win)));
            this._tracked.set(win, entry);
            this._observeSize(win);
        }
        entry.connector = connector;
        entry.zone = zone;
        entry.prev = prev;
        // Fenêtre active envoyée dans une autre zone : la part du focus la
        // suit (_focusTree).
        if (win === global.display.focus_window && zone !== 'full' && this._focusZones &&
            this._focusZones.get(connector) !== zone) {
            this._focusZones.set(connector, zone);
            // Les autres fenêtres de l'écran cèdent la place après coup.
            if (this._focusOn() && !this._focusIdle) {
                this._focusIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    this._focusIdle = 0;
                    this._reapplyAll();
                    return GLib.SOURCE_REMOVE;
                });
            }
        }
        entry.freeRect = null; // voir _toggleFocused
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
        this._stopAnim(entry);
        for (const id of entry.guards ?? [])
            GLib.source_remove(id);
        this._tracked.delete(win);
        if (this._grab?.win === win) {
            this._stopLiveResize(this._grab);
            this._grab = null;
        }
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
            this._leaveZone(win);
    }

    // Fenêtre sortie de sa zone vers un autre écran par l'utilisateur. Sur
    // l'écran du carrousel, elle y emporte sa place dans la mémoire des
    // fenêtres, qui retient ainsi ce nouvel écran.
    _leaveZone(win) {
        if (this._carousel?.owns(win.get_monitor()))
            this._carousel._carrySlot(win);
        this._untrack(win);
        this._carousel?.queueSync();
    }

    // Fenêtre envoyée sur un autre espace de travail : elle prend la même
    // zone (ou la plus proche) dans la disposition de cet espace.
    _onWorkspaceChanged(win) {
        const entry = this._tracked?.get(win);
        if (!entry || entry.zone === 'full' || !win.get_workspace())
            return;
        const index = this._indexOf(entry.connector);
        // Changement d'espace dû à un changement d'écran (espaces de travail
        // sur l'écran principal seulement : une fenêtre qui passe de l'écran
        // secondaire au principal change aussi d'espace) : l'utilisateur l'a
        // envoyée ailleurs, elle sort de la table au lieu de revenir dans sa
        // zone. Sur l'écran du carrousel, celui-ci la prend.
        if (index >= 0 && win.get_monitor() !== index) {
            this._leaveZone(win);
            return;
        }
        if (index >= 0)
            this._placeZone(win, this._monitor(index), entry.zone, entry.prev);
    }

    _settle(win) {
        const entry = this._tracked.get(win);
        if (entry)
            entry.settleUntil = GLib.get_monotonic_time() + SETTLE_US;
    }

    // La fenêtre va à sa place progressivement (ANIM_MS) si elle est
    // visible ; sinon, ou si elle sort du plein écran ou de la maximisation
    // (mutter anime déjà ce changement), directement.
    _place(win, rect) {
        this._settle(win);
        const entry = this._tracked.get(win);
        let animate = Boolean(entry) && St.Settings.get().enable_animations &&
            !win.minimized && win.showing_on_its_workspace() &&
            win.located_on_workspace(global.workspace_manager.get_active_workspace());
        if (win.is_fullscreen()) {
            win.unmake_fullscreen();
            animate = false;
        }
        if (isMaximizedAny(win)) {
            unmaximize(win);
            animate = false;
        }
        const from = rectOf(win.get_frame_rect());
        if (animate && !sameRect(from, rect)) {
            this._animate(win, entry, from, rect);
            return;
        }
        if (entry)
            this._stopAnim(entry);
        win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
        this._scheduleRetry(win, rect, 0);
    }

    // Redimensionnement progressif : la fenêtre reçoit une taille
    // intermédiaire toutes les ANIM_FRAME_MS ms. Les vérifications
    // (_scheduleRetry) commencent une fois arrivée.
    _animate(win, entry, from, to) {
        this._stopAnim(entry);
        if (entry.retry) {
            GLib.source_remove(entry.retry);
            entry.retry = 0;
        }
        const start = GLib.get_monotonic_time();
        entry.anim = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ANIM_FRAME_MS, () => {
            if (this._tracked?.get(win) !== entry)
                return GLib.SOURCE_REMOVE;
            const t = Math.min(1, (GLib.get_monotonic_time() - start) / (ANIM_MS * 1000));
            const r = t < 1 ? lerpRect(from, to, easeOutCubic(t)) : to;
            this._settle(win);
            win.move_resize_frame(true, r.x, r.y, r.width, r.height);
            if (t < 1)
                return GLib.SOURCE_CONTINUE;
            entry.anim = 0;
            this._scheduleRetry(win, to, 0);
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopAnim(entry) {
        if (entry?.anim) {
            GLib.source_remove(entry.anim);
            entry.anim = 0;
        }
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
            if (sameRect(frame, rect)) {
                entry.spurious = 0;
                this._learnMinSize(entry, rect, frame);
                return GLib.SOURCE_REMOVE;
            }
            if (attempt + 1 < RETRY_DELAYS_MS.length) {
                this._settle(win);
                if (isMaximizedAny(win))
                    unmaximize(win);
                win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
                this._scheduleRetry(win, rect, attempt + 1, frame);
            } else if (previous && sameRect(frame, previous)) {
                // Taille stable mais différente de la zone : l'application
                // refuse (taille minimale, ou pas de redimensionnement des
                // terminaux).
                const spurious = !win.minimized && this._learnMinSize(entry, rect, frame);
                this._onRefused(win, entry, rect, frame, spurious);
            } else {
                // Encore en mouvement : une dernière demande, sans suivi.
                this._settle(win);
                win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    // La fenêtre est restée plus grande que sa zone : l'application refuse
    // d'être plus petite. Sa taille est retenue (entry.min, _learnMinSize)
    // et les zones de l'écran se réagencent pour qu'elle tienne. Si le refus
    // n'en était pas un (`spurious` : la fenêtre a déjà été vue plus petite,
    // elle a seulement ignoré les demandes), on la replace une fois.
    _onRefused(win, entry, rect, frame, spurious = false) {
        if (entry.zone === 'full' || win.minimized)
            return;
        if (frame.width - rect.width <= REFUSE_TOLERANCE &&
            frame.height - rect.height <= REFUSE_TOLERANCE)
            return;
        const index = this._indexOf(entry.connector);
        if (index < 0)
            return;
        const mon = this._monitor(index);
        const ws = this._wsOf(win);
        // Refus répété après la nouvelle demande : il est réel (la fenêtre
        // a grandi depuis, police d'un terminal agrandie…), la taille vue
        // plus petite ne compte plus.
        if (spurious && entry.spurious) {
            entry.seen = null;
            entry.spurious = 0;
            this._learnMinSize(entry, rect, frame);
            spurious = false;
        }
        if (this._saveLayout(mon, this._layout(mon, ws), ws, win) || !spurious)
            return;
        entry.spurious = 1;
        this._place(win, this._zoneRect(mon, entry.zone, ws));
    }

    // Toute taille prise par une fenêtre hors maximisation et plein écran
    // est au moins sa taille minimale : la plus petite vue est retenue
    // (entry.seen), et une taille minimale retenue plus grande est effacée
    // (_learnMinSize). Une fenêtre peut donc toujours revenir dans une zone
    // où elle a tenu.
    _observeSize(win) {
        const entry = this._tracked?.get(win);
        if (!entry || this._probes?.has(win) || win.minimized ||
            isMaximizedAny(win) || win.is_fullscreen())
            return;
        const frame = rectOf(win.get_frame_rect());
        if (frame.width <= 1 || frame.height <= 1)
            return;
        entry.seen ??= {};
        for (const size of ['width', 'height'])
            entry.seen[size] = Math.min(entry.seen[size] ?? Infinity, frame[size]);
        const min = this._minSize(entry);
        if (['width', 'height'].some(size => min[size] > frame[size]))
            this._learnMinSize(entry, frame, frame);
    }

    // Taille minimale de l'application, retenue dans sa mémoire : la taille
    // d'une fenêtre restée plus grande que sa zone. Une fenêtre qui accepte
    // une taille plus petite que celle retenue l'efface (l'application a pu
    // changer, la police d'un terminal par exemple). La taille retenue au
    // refus ne dépasse jamais la plus petite où la fenêtre a été vue
    // (entry.seen) : une application qui ignore les demandes (Firefox qui
    // reprend la taille de sa session) ne s'interdit pas sa zone. Renvoie
    // vrai si le refus est ainsi démenti sur un axe.
    _learnMinSize(entry, rect, frame) {
        entry.min ??= {};
        let spurious = false;
        const learned = {};
        for (const size of ['width', 'height']) {
            if (frame[size] - rect[size] > REFUSE_TOLERANCE) {
                const seen = entry.seen?.[size] ?? Infinity;
                spurious ||= seen < frame[size] - REFUSE_TOLERANCE;
                learned[size] = Math.min(frame[size], seen);
                entry.min[size] = learned[size];
            } else if (entry.min[size] > frame[size]) {
                delete entry.min[size];
            }
        }
        if (!entry.app || !this._settings.get_boolean('remember-windows'))
            return spurious;
        const m = this._memory();
        const mem = this._appMemory(m, entry.app);
        let changed = false;
        for (const size of ['width', 'height']) {
            if (learned[size]) {
                changed ||= mem.min[size] !== learned[size];
                mem.min[size] = learned[size];
            } else if (mem.min[size] > frame[size]) {
                delete mem.min[size];
                changed = true;
            }
        }
        if (!changed)
            return spurious;
        if (mem.slots.length === 0 && Object.keys(mem.min).length === 0)
            delete m[entry.app];
        else
            m[entry.app] = this._packMemory(mem);
        this._saveMemory(m);
        return spurious;
    }

    _maximizeOn(win, mon) {
        this._settle(win);
        if (win.get_monitor() !== mon.index)
            win.move_to_monitor(mon.index);
        maximize(win);
    }

    // Si la zone est plus petite que la taille minimale connue de la
    // fenêtre, les zones se réagencent d'abord (changed::layouts replace
    // alors toutes les fenêtres, celle-ci comprise), ou la fenêtre part sur
    // un autre écran si celui-ci n'y suffit pas.
    _placeZone(win, mon, path, prev = null) {
        // L'écran du carrousel n'a pas de zones : la fenêtre entre dans le
        // cercle, devant.
        if (this._carousel?.owns(mon.index)) {
            this._carousel.adopt(win, mon.index);
            return;
        }
        const ws = this._wsOf(win);
        const tree = this._layout(mon, ws);
        const p = normalizePath(tree, path);
        const entry = this._track(win, mon.connector, p, prev);
        // Sortie du plein écran : si la disposition change, _reapplyAll,
        // qui replace les fenêtres, laisse les fenêtres maximisées où elles
        // sont ; celle-ci est donc placée ici, dans la nouvelle disposition.
        const wasFull = isMaximizedAny(win) || win.is_fullscreen();
        if (this._saveLayout(mon, tree, ws, win) || entry.connector !== mon.connector) {
            if (wasFull && entry.connector === mon.connector && this._tracked.get(win) === entry) {
                const t = this._layout(mon, ws);
                const q = normalizePath(t, entry.zone);
                this._place(win, this._zones(mon, t).find(z => z.path === q).rect);
            }
            return;
        }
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
            if (entry.zone === 'full' || isMaximizedAny(win) || win.is_fullscreen())
                continue;
            const mon = this._monitor(index);
            const tree = this._layout(mon, this._wsOf(win));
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
        for (const actor of global.get_window_actors()) {
            const win = actor.get_meta_window();
            if (!this._isManageable(win) || this._tracked.has(win) || isMaximizedAny(win) ||
                this._carousel?.owns(win.get_monitor()))
                continue;
            const zones = this._allZones(this._wsOf(win));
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
        // Taille minimale de l'application, si elle en a refusé une.
        mem.min = {};
        for (const size of ['width', 'height']) {
            const n = v?.min?.[size];
            if (Number.isInteger(n) && n > 0)
                mem.min[size] = n;
        }
        // Anciens noms des deux demi-zones.
        const zones = {first: 'a', second: 'b'};
        mem.slots = mem.slots.map(s => {
            if (!s || typeof s.zone !== 'string')
                return null;
            const slot = {connector: s.connector, zone: zones[s.zone] ?? s.zone};
            if (Number.isInteger(s.ws))
                slot.ws = s.ws;
            return slot;
        });
        return mem;
    }

    // Forme enregistrée : `min` seulement s'il est connu.
    _packMemory(mem) {
        const out = {slots: mem.slots, last: mem.last};
        if (Object.keys(mem.min).length)
            out.min = mem.min;
        return out;
    }

    // Indices des places tenues par les fenêtres ouvertes de `key`, sauf `except`.
    _claimed(key, except) {
        const claimed = new Set();
        for (const [win, entry] of this._tracked ?? []) {
            if (win !== except && entry.app === key && Number.isInteger(entry.slot))
                claimed.add(entry.slot);
        }
        // Les fenêtres du carrousel tiennent aussi leur place.
        for (const [win, entry] of this._carousel?._memEntries ?? []) {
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
        const slot = {connector: entry.connector, zone: entry.zone, ws: this._wsOf(win)};
        let i = entry.slot;
        if (!Number.isInteger(i) || i >= mem.slots.length) {
            // Pas encore de place : une place libre identique, sinon une
            // place vide, sinon une nouvelle, sinon la plus ancienne libre.
            const claimed = this._claimed(entry.app, win);
            const free = j => !claimed.has(j);
            i = mem.slots.findIndex((s, j) => free(j) && s &&
                s.connector === slot.connector && s.zone === slot.zone && s.ws === slot.ws);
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
        m[entry.app] = this._packMemory(mem);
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
        if (mem.slots.length === 0 && Object.keys(mem.min).length === 0) {
            delete m[entry.app];
        } else {
            if (mem.slots.length && !mem.slots[mem.last])
                mem.last = mem.slots.findIndex(Boolean);
            m[entry.app] = this._packMemory(mem);
        }
        this._saveMemory(m);
    }

    // On attend la première image : l'application est alors connue et la
    // fenêtre a sa taille initiale. Si `first-frame` n'arrive pas (il peut
    // être émis avant que la fenêtre nous soit annoncée), on n'attend pas
    // plus de FIRST_FRAME_MAX_MS : sans cela, la fenêtre ne serait jamais
    // rangée ni prise dans le carrousel (vu dans le Shell sans écran).
    _onWindowCreated(win) {
        const actor = win.get_compositor_private();
        if (!actor)
            return;
        const done = () => {
            const ids = this._pendingFrames?.get(actor);
            if (!ids)
                return false;
            for (const id of ids)
                actor.disconnect(id);
            if (ids.timer)
                GLib.source_remove(ids.timer);
            this._pendingFrames.delete(actor);
            return true;
        };
        const ready = () => {
            if (done() && !this._probeMinSize(win))
                this._restore(win);
        };
        const ids = [
            actor.connect('first-frame', ready),
            actor.connect('destroy', done),
        ];
        ids.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FIRST_FRAME_MAX_MS, () => {
            ids.timer = 0;
            ready();
            return GLib.SOURCE_REMOVE;
        });
        this._pendingFrames.set(actor, ids);
    }

    // ------------------------------------------------ taille minimale mesurée

    // Une fenêtre qui s'ouvre, dont l'application n'a pas de taille minimale
    // connue (largeur et hauteur), est mesurée, si la mémoire des fenêtres
    // est activée. Elle est mesurée avant d'être montrée : son
    // contenu est caché, le focus rendu à la fenêtre d'avant, et on lui
    // demande une taille de 1 × 1 px. L'application (ou mutter, d'après les
    // indications de taille) s'arrête à sa taille minimale : c'est elle,
    // une fois le cadre stable. La fenêtre reprend ensuite sa taille et son
    // état, réapparaît, reçoit le focus et va à sa place (_restore).
    // Renvoie faux si la fenêtre n'est pas mesurée.
    _probeMinSize(win) {
        if (!this._probes || this._probes.has(win) || !this._isManageable(win) ||
            win.is_fullscreen())
            return false;
        // Sans mémoire des fenêtres, rien n'est mesuré.
        if (!this._settings.get_boolean('remember-windows'))
            return false;
        const key = this._appKey(win);
        if (!key)
            return false;
        const min = this._appMemory(this._memory(), key).min;
        if (min.width && min.height)
            return false;
        const actor = win.get_compositor_private();
        if (!actor)
            return false;
        const time = global.get_current_time();
        const probe = {
            key,
            maximized: this._isMaximized(win),
            focused: global.display.focus_window === win,
            prevFocus: null,
            contents: actor.get_children().map(c => [c, c.opacity]),
            start: GLib.get_monotonic_time(),
            last: null,
            stable: 0,
            timer: 0,
            unmanaged: win.connect('unmanaged', () => this._endProbe(win, 'gone')),
        };
        for (const [child] of probe.contents)
            child.opacity = 0;
        if (isMaximizedAny(win))
            unmaximize(win);
        probe.orig = rectOf(win.get_frame_rect());
        if (probe.focused) {
            probe.prevFocus = global.display.get_tab_list(Meta.TabList.NORMAL, null)
                .find(w => w !== win && !w.minimized) ?? null;
            probe.prevFocus?.focus(time);
        }
        this._probes.set(win, probe);
        win.move_resize_frame(true, probe.orig.x, probe.orig.y, 1, 1);
        probe.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PROBE_POLL_MS, () => {
            // Contenu ajouté depuis (nouvelle surface) : caché aussi.
            for (const child of actor.get_children()) {
                if (!probe.contents.some(([c]) => c === child)) {
                    probe.contents.push([child, child.opacity]);
                    child.opacity = 0;
                }
            }
            // Passée en plein écran pendant la mesure (un jeu) : la mesure
            // s'arrête, la fenêtre est laissée à l'application.
            if (win.is_fullscreen()) {
                probe.timer = 0;
                this._endProbe(win, 'fullscreen');
                return GLib.SOURCE_REMOVE;
            }
            const frame = rectOf(win.get_frame_rect());
            probe.stable = probe.last && sameRect(frame, probe.last) ? probe.stable + 1 : 0;
            probe.last = frame;
            const elapsed = (GLib.get_monotonic_time() - probe.start) / 1000;
            // Cadre inchangé depuis le début : l'application n'a pas encore
            // répondu, on attend (jusqu'à PROBE_MAX_MS, sans conclure).
            const answered = !sameRect(frame, probe.orig);
            if (elapsed < PROBE_MAX_MS &&
                (elapsed < PROBE_MIN_MS || probe.stable < PROBE_STABLE || !answered))
                return GLib.SOURCE_CONTINUE;
            probe.timer = 0;
            // Une taille minimale ne dépasse pas la taille de départ : un
            // cadre plus grand (application qui reprend la taille de sa
            // session pendant la mesure, comme Firefox) n'est pas retenu.
            const shrunk = frame.width <= probe.orig.width && frame.height <= probe.orig.height;
            this._endProbe(win,
                answered && shrunk && probe.stable >= PROBE_STABLE ? frame : null);
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }

    // Fin de la mesure. `result` : le cadre stable (taille minimale), null
    // si la mesure n'a pas abouti, 'gone' si la fenêtre a disparu, 'stop' si
    // l'extension s'arrête (la fenêtre reprend sa taille sans être rangée),
    // 'fullscreen' si la fenêtre est passée en plein écran (elle n'est ni
    // redimensionnée ni rangée).
    _endProbe(win, result) {
        const probe = this._probes?.get(win);
        if (!probe)
            return;
        this._probes.delete(win);
        if (probe.timer)
            GLib.source_remove(probe.timer);
        win.disconnect(probe.unmanaged);
        if (result === 'gone')
            return;
        for (const [child, opacity] of probe.contents) {
            if (result === 'stop')
                child.opacity = opacity;
            else
                child.ease({opacity, duration: PROBE_FADE_MS,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
        if (result && result !== 'stop') {
            const min = {width: result.width, height: result.height};
            this._probed.set(win, min);
            const m = this._memory();
            const mem = this._appMemory(m, probe.key);
            mem.min = min;
            m[probe.key] = this._packMemory(mem);
            this._saveMemory(m);
        }
        if (result !== 'fullscreen') {
            const o = probe.orig;
            win.move_resize_frame(true, o.x, o.y, o.width, o.height);
            if (probe.maximized)
                maximize(win);
        }
        // Le focus revient à la fenêtre, sauf si l'utilisateur l'a donné
        // ailleurs pendant la mesure.
        const focus = global.display.focus_window;
        if (probe.focused && (!focus || focus === probe.prevFocus || focus === win))
            win.activate(global.get_current_time());
        if (result !== 'stop' && result !== 'fullscreen')
            this._restore(win);
    }

    // Une application lancée par un raccourci de GNOME (Super+E, Ctrl+Alt+T…)
    // l'est par gsd-media-keys, sans jeton d'activation : sous Wayland, mutter
    // refuse alors le focus à sa fenêtre si l'utilisateur vient de taper dans
    // une autre (prévention du vol de focus), et la fenêtre « demande
    // l'attention ». Dans un carrousel, elle restait même cachée derrière la
    // fenêtre de devant. La première fenêtre qui s'ouvre dans les
    // LAUNCH_FOCUS_US après un tel raccourci, sans le focus, le reçoit, une
    // fois rangée et montrée. Une fenêtre qui s'ouvre seule, sans raccourci, ne le vole
    // pas.
    _focusLaunched(win) {
        if (!this._launchAt || GLib.get_monotonic_time() - this._launchAt > LAUNCH_FOCUS_US)
            return;
        if (win.get_window_type() !== Meta.WindowType.NORMAL || win.get_transient_for() ||
            win.is_skip_taskbar())
            return;
        this._launchAt = 0;
        // Mutter décide du focus en montrant la fenêtre, parfois après sa
        // mise en place : deux essais, tant que l'utilisateur n'a pas donné
        // le focus à une autre fenêtre entre-temps.
        const before = global.display.focus_window === win ? null : global.display.focus_window;
        for (const ms of LAUNCH_FOCUS_TRIES_MS) {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                this._launchTimers?.delete(id);
                const focus = global.display.focus_window;
                if (this._tracked && win.get_compositor_private() && !win.has_focus() &&
                    (!focus || focus === before))
                    win.activate(global.get_current_time());
                return GLib.SOURCE_REMOVE;
            });
            this._launchTimers.add(id);
        }
    }

    _restore(win) {
        this._focusLaunched(win);
        // Fenêtre qui s'ouvre sur l'écran du carrousel : il la prend.
        this._carousel?.queueSync();
        if (!this._tracked)
            return;
        // Plein écran applicatif (un jeu) : laissé à l'application.
        if (!this._isManageable(win) || this._tracked.has(win) || win.is_fullscreen())
            return;
        // Une fenêtre qui revient à sa place dans un carrousel (restauration
        // de la session d'avant) y va, avant les règles de placement.
        if (this._restorer?.claimNew(win))
            return;
        // Une règle de placement passe avant la mémoire des fenêtres, mais
        // seulement pour les fenêtres ouvertes au début de la session.
        const rule = this._rulesActive() ? this._placementRule(win) : null;
        this._watchTitle(win, rule);
        if (rule && this._placeByRule(win, rule))
            return;
        if (!this._settings.get_boolean('remember-windows'))
            return;
        const key = this._appKey(win);
        if (!key)
            return;
        const mem = this._appMemory(this._memory(), key);
        const usable = s => s && this._indexOf(s.connector) >= 0;
        const claimed = this._claimed(key, win);
        const free = mem.slots.filter((s, j) => !claimed.has(j) && usable(s));
        // Préférences : une place de l'espace de travail où la fenêtre
        // s'ouvre, puis, pour une fenêtre qui s'ouvre déjà maximisée (état
        // restauré par l'application), une place plein écran, et
        // inversement. À égalité, l'ordre de la liste décide. La fenêtre
        // reste sur son espace de travail.
        const maximized = this._isMaximized(win);
        const ws = this._wsOf(win);
        const score = s => (s.ws === ws ? 2 : 0) + ((s.zone === 'full') === maximized ? 1 : 0);
        let slot = free.reduce((best, s) => !best || score(s) > score(best) ? s : best, null);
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

    // Les règles ne valent que pour les fenêtres ouvertes dans les
    // `placement-rules-window` premières secondes de la session : elles
    // posent l'agencement de départ ; ensuite, une fenêtre suit la mémoire
    // des fenêtres, et un déplacement fait par l'utilisateur est gardé.
    // La fenêtre se ferme dès que chaque règle a servi une fois, ou au plus
    // tard au bout du délai ; le journal dit laquelle des deux l'a fermée.
    _rulesActive() {
        if (rulesClosed)
            return false;
        const s = this._settings.get_int('placement-rules-window');
        const rules = this._rules();
        let why = null;
        if (s <= 0 || !rules.length)
            why = s <= 0 ? 'règles coupées' : 'aucune règle';
        else if (rules.every(r => rulesServed.has(JSON.stringify(r))))
            why = 'chaque règle a servi';
        else if (GLib.get_monotonic_time() - sessionStart >= s * 1e6)
            why = `délai de ${s} s écoulé`;
        if (why === null)
            return true;
        rulesClosed = true;
        console.log(`tillingz: règles de placement closes (${why})`);
        return false;
    }

    // Règles de placement lues dans les réglages ([] si illisibles).
    _rules() {
        try {
            const rules = JSON.parse(this._settings.get_string('placement-rules'));
            return Array.isArray(rules) ? rules : [];
        } catch {
            return [];
        }
    }

    // Noms d'une fenêtre comparés au champ app d'une règle.
    _ruleNames(win) {
        return [this._appKey(win), win.get_wm_class(), win.get_wm_class_instance()]
            .filter(Boolean).map(normName);
    }

    // Titre provisoire : une fenêtre qui s'ouvre est suivie TITLE_WAIT_MS
    // si une règle à titre peut encore lui valoir (même application, ou
    // sans app) et que la règle appliquée n'en a pas. Dès que son titre
    // correspond à une telle règle, elle est rangée selon elle, une seule
    // fois ; le suivi s'arrête aussi si l'utilisateur la déplace ou la
    // redimensionne à la souris.
    _watchTitle(win, applied) {
        if (this._titleWatch.has(win) || !this._rulesActive())
            return;
        // La première fenêtre d'une application (Firefox principal) prend la
        // règle sans titre et n'est pas suivie : un onglet restauré au titre
        // d'une règle ne l'emporte pas ailleurs.
        const key = this._appKey(win);
        const first = key && !rulesApps.has(key);
        if (key)
            rulesApps.add(key);
        if (first || applied?.title)
            return;
        const names = this._ruleNames(win);
        const waiting = this._rules().some(r => r && r.title && typeof r.target === 'string' &&
            (!r.app || names.includes(normName(r.app))));
        if (!waiting)
            return;
        const watch = {
            monitor: -1, // écran retenu après la mise en place
            ids: [
                win.connect('notify::title', () => {
                    if (watch.monitor >= 0 && win.get_monitor() !== watch.monitor) {
                        this._unwatchTitle(win);
                        return;
                    }
                    const rule = this._placementRule(win);
                    if (!rule?.title)
                        return;
                    this._unwatchTitle(win);
                    if (this._isManageable(win) && !win.is_fullscreen())
                        this._placeByRule(win, rule);
                }),
                win.connect('unmanaged', () => this._unwatchTitle(win)),
            ],
            grab: global.display.connect('grab-op-begin', (_d, w) => {
                if (w === win)
                    this._unwatchTitle(win);
            }),
            // Changement d'écran après la mise en place (raccourci de GNOME,
            // application) : il vient de l'utilisateur, il est gardé.
            entered: global.display.connect('window-entered-monitor', (_d, index, w) => {
                if (w === win && watch.monitor >= 0 && index !== watch.monitor)
                    this._unwatchTitle(win);
            }),
            settle: GLib.timeout_add(GLib.PRIORITY_DEFAULT, TITLE_SETTLE_MS, () => {
                watch.settle = 0;
                watch.monitor = win.get_monitor();
                return GLib.SOURCE_REMOVE;
            }),
            timer: GLib.timeout_add(GLib.PRIORITY_DEFAULT, TITLE_WAIT_MS, () => {
                watch.timer = 0;
                this._unwatchTitle(win);
                return GLib.SOURCE_REMOVE;
            }),
        };
        this._titleWatch.set(win, watch);
    }

    _unwatchTitle(win) {
        const watch = this._titleWatch?.get(win);
        if (!watch)
            return;
        this._titleWatch.delete(win);
        for (const id of watch.ids)
            win.disconnect(id);
        global.display.disconnect(watch.grab);
        global.display.disconnect(watch.entered);
        for (const id of [watch.timer, watch.settle]) {
            if (id)
                GLib.source_remove(id);
        }
    }

    // Première règle de `placement-rules` qui vaut pour la fenêtre, ou null.
    // Une règle : {app, title, target}. app : id de l'application (avec ou
    // sans « .desktop ») ou classe de la fenêtre, sans tenir compte de la
    // casse ; title : expression régulière sur le titre. Il en faut au moins
    // un, et tous ceux donnés doivent correspondre.
    _placementRule(win) {
        const names = this._ruleNames(win);
        const title = win.get_title() ?? '';
        for (const rule of this._rules()) {
            if (!rule || typeof rule.target !== 'string' || (!rule.app && !rule.title))
                continue;
            if (rule.app && !names.includes(normName(rule.app)))
                continue;
            if (rule.title) {
                let re;
                try {
                    re = new RegExp(rule.title);
                } catch {
                    continue;
                }
                if (!re.test(title))
                    continue;
            }
            return rule;
        }
        return null;
    }

    // Range une fenêtre qui s'ouvre selon sa règle. Cible : « carousel », ou
    // « CONNECTEUR/zone » (chemin de la zone : a, b, ab… ; full : plein
    // écran ; sans zone : la zone sous la fenêtre). Faux si aucune règle ne
    // vaut ou si sa cible n'existe pas (écran absent, carrousel coupé) : la
    // mémoire des fenêtres prend le relais.
    _placeByRule(win, rule) {
        rulesServed.add(JSON.stringify(rule));
        if (rule.target === 'carousel') {
            if (!this._carousel || this._carousel.monitorIndex() < 0)
                return false;
            this._carousel.adopt(win);
            return true;
        }
        const [connector, zone = ''] = rule.target.split('/');
        const index = this._indexOf(connector);
        if (index < 0)
            return false;
        const mon = this._monitor(index);
        if (zone === 'full')
            this._expand(win, mon, null);
        else
            this._placeZone(win, mon, zone || this._leafAt(mon, center(win.get_frame_rect())));
        this._guardRestore(win);
        return true;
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
        if (index < 0 || entry.anim)
            return;
        // Passée en plein écran d'elle-même juste après son ouverture (un
        // jeu) : elle sort de la table et sa place est oubliée, au lieu de
        // lui retirer le plein écran.
        if (win.is_fullscreen()) {
            this._release(win);
            return;
        }
        const mon = this._monitor(index);
        if (entry.zone === 'full') {
            if (!this._isMaximized(win) || win.get_monitor() !== index)
                this._maximizeOn(win, mon);
            return;
        }
        const rect = this._zoneRect(mon, entry.zone, this._wsOf(win));
        if (isMaximizedAny(win) || win.is_fullscreen() ||
            !sameRect(win.get_frame_rect(), rect, ADOPT_TOLERANCE))
            this._place(win, rect);
    }

    // -------------------------------------------------------------- actions

    // Plein écran sur l'écran `mon` ; sur l'écran d'un carrousel, celui de
    // Super+J (toute la zone de travail), devant.
    _expand(win, mon, prev) {
        if (this._carousel?.owns(mon.index)) {
            this._carousel.adopt(win, mon.index, true);
            return;
        }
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

    // Super+Tab (`step` 1) / Super+Maj+Tab (-1) sur un écran à zones : le
    // focus passe à la fenêtre suivante (précédente) des zones de l'écran de
    // la fenêtre active, dans l'ordre de lecture des zones (plusieurs
    // fenêtres d'une même zone : dans l'ordre de leur ouverture), et boucle.
    // Aucune fenêtre ne bouge, sinon par la part de la zone active
    // (focus-width, focus-height). Une fenêtre en plein écran, libre ou
    // seule : rien.
    _cycleZones(step) {
        const win = this._focused();
        const entry = win ? this._tracked?.get(win) : null;
        if (!entry || entry.zone === 'full')
            return;
        const index = this._indexOf(entry.connector);
        if (index < 0)
            return;
        const mon = this._monitor(index);
        const ws = this._wsOf(win);
        const tree = this._layout(mon, ws);
        const order = leafOrder(tree);
        const rank = e => order.indexOf(normalizePath(tree, e.zone));
        const wins = this._windowsOn(mon, ws).filter(([w]) => !w.minimized)
            .sort(([p, e], [q, f]) => rank(e) - rank(f) || p.get_stable_sequence() - q.get_stable_sequence())
            .map(([w]) => w);
        cycleTarget([wins], win, step)?.win.activate(global.get_current_time());
    }

    // Super+Ctrl+Tab (`step` 1) / Super+Ctrl+Maj+Tab (-1) : le focus passe à
    // l'écran suivant (précédent) de gauche à droite, et revient au premier
    // après le dernier. Sur l'écran d'un carrousel, il va à sa fenêtre de
    // devant ; ailleurs, à la dernière fenêtre active de l'écran. Aucune
    // fenêtre ne bouge. Un écran sans fenêtre est sauté.
    _focusMonitor(step) {
        const n = global.display.get_n_monitors();
        const rects = [];
        for (let i = 0; i < n; i++)
            rects.push(rectOf(global.display.get_monitor_geometry(i)));
        const win = global.display.focus_window;
        const current = win ? win.get_monitor() : global.display.get_current_monitor();
        const workspace = global.workspace_manager.get_active_workspace();
        const mru = global.display.get_tab_list(Meta.TabList.NORMAL, workspace)
            .filter(w => !w.minimized && w.showing_on_its_workspace());
        for (const index of monitorCycle(rects, current, step)) {
            const target = this._carousel?.frontOn(index) ??
                mru.find(w => w.get_monitor() === index);
            if (target) {
                target.activate(global.get_current_time());
                return;
            }
        }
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
        const fullscreen = global.display.focus_window;
        // Plein écran dans le carrousel : ↑ ↓ font tourner le cercle (elle
        // y passe en image fixe) ; ← → la font changer d'écran, comme ailleurs.
        if (fullscreen?.is_fullscreen() && this._carousel?.inRing(fullscreen) &&
            (dir === 'up' || dir === 'down'))
            return this._moveCarousel(fullscreen, dir);
        if (fullscreen?.is_fullscreen() &&
            fullscreen.get_window_type() === Meta.WindowType.NORMAL) {
            this._moveFullscreen(fullscreen, dir);
            return false;
        }
        if (this._carousel?.isMember(fullscreen))
            return this._moveCarousel(fullscreen, dir);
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
        const tree = this._layout(mon, this._wsOf(win));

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
                    // Elle change d'écran : elle y reste en plein écran
                    // (demande du 2027-01-01), et en sortira vers la zone
                    // par où elle est arrivée.
                    this._expand(win, target.mon, target.path);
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

    // Fenêtre du carrousel : ↓ (Super+L) fait passer la suivante devant, ↑
    // (Super+O) la précédente (sens inversé à la demande de l'utilisateur,
    // 2026-12-29) ; ← → (Super+← / Super+M) l'envoient dans la zone la
    // plus proche de l'écran voisin dans cette direction, où elle quitte le
    // cercle. Une fenêtre d'un groupe y part avec tout son groupe
    // (_moveGroup).
    _moveCarousel(win, dir) {
        if (dir === 'up' || dir === 'down') {
            this._carousel.rotate(dir === 'up' ? -1 : 1);
            return false;
        }
        const index = win.get_monitor();
        const mon = this._monitor(index);
        const tol = 2 * this._settings.get_int('gap') + 2;
        const candidates = this._allZones().filter(z => z.mon.index !== index);
        const target = nearestInDirection(mon.workArea, candidates, dir,
            center(win.get_frame_rect()), tol);
        // En plein écran de Super+J, elle le garde sur l'écran d'arrivée
        // (demande du 2027-01-01) : plein écran de l'autre carrousel, ou de
        // l'écran à zones.
        const full = !!target && this._carousel.isFull(win);
        const grp = target ? this._carousel.takeGroup(win) : null;
        if (target && !grp)
            this._carousel.release(win);
        if (grp)
            this._moveGroup(grp, mon, target);
        else if (target && full)
            this._expand(win, target.mon, target.path);
        else if (target)
            this._placeZone(win, target.mon, target.path);
        return target ? undefined : false;
    }

    // Groupe de la place de devant envoyé vers la zone `target` d'un autre
    // écran (demande du 2027-01-01 : « on déplace tout, les séparateurs
    // verticaux deviennent horizontaux et vice versa ») : toutes ses
    // fenêtres partent, et son arbre est pivoté (rotateTree, mêmes parts)
    // si l'un des écrans est paysage et l'autre portrait. Dans un
    // carrousel, le groupe entre devant, entier. Sur un écran à zones, son
    // arbre remplace la zone visée, qui se découpe comme le groupe, chaque
    // fenêtre dans sa zone ; les fenêtres déjà dans cette zone vont dans sa
    // première sous-zone (gauche ou haut), et les séparateurs cèdent aux
    // tailles minimales comme après une coupure.
    _moveGroup(grp, from, target) {
        const rotate = isPortrait(from.workArea) !== isPortrait(target.mon.workArea);
        if (this._carousel.owns(target.mon.index)) {
            // Un groupe en plein écran de Super+J le reste.
            this._carousel.adoptGroup(grp, target.mon.index, rotate);
            return;
        }
        const mon = target.mon;
        const ws = this._wsOf(grp.focus);
        const tree = this._layout(mon, ws);
        const p = normalizePath(tree, target.path);
        const sub = rotate ? rotateTree(grp.tree) : cloneTree(grp.tree);
        const newTree = withNode(tree, p, sub);
        grp.wins.forEach((w, k) => this._track(w, mon.connector, p + grp.paths[k]));
        if (!this._saveLayout(mon, newTree, ws))
            this._reapplyAll();
        grp.focus.activate(global.get_current_time());
    }

    // Une fenêtre en plein écran (un jeu, une vidéo) ne passe pas par la
    // grille : elle change d'écran, vers l'écran voisin dans la direction,
    // et reste en plein écran. Sans écran voisin, rien ne change. Elle n'est
    // pas toujours gérable (_isManageable) : un jeu a souvent une taille fixe.
    _moveFullscreen(win, dir) {
        const target = global.display.get_monitor_neighbor_index(
            win.get_monitor(), MONITOR_DIRECTIONS[dir]);
        if (target < 0)
            return;
        if (this._tracked.has(win))
            this._untrack(win);
        win.move_to_monitor(target);
    }

    // Bascule plein écran / position précédente :
    // - une fenêtre rangée passe en plein écran puis revient dans sa zone ;
    // - une fenêtre libre passe en plein écran puis revient libre, à la
    //   place et à la taille qu'elle avait (entry.freeRect) ;
    // - une fenêtre maximisée hors de tillingz est démaximisée (mutter lui
    //   rend sa taille d'avant).
    _toggleFocused() {
        // Carrousel : la fenêtre de devant passe en plein écran, et revient
        // au cercle ; une fenêtre en plein écran (jeu, F11) en sort et y
        // revient.
        if (this._carousel?.inRing(global.display.focus_window)) {
            this._carousel.toggleFull();
            return false;
        }
        const win = this._focused();
        if (!win)
            return;
        const entry = this._entry(win);
        const ref = center(win.get_frame_rect());

        if (entry?.zone === 'full') {
            const rect = entry.freeRect;
            if (entry.prev == null && rect) {
                this._release(win);
                unmaximize(win);
                win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
                return;
            }
            const mon = this._monitor(this._indexOf(entry.connector));
            this._placeZone(win, mon, entry.prev ?? this._leafAt(mon, ref));
        } else if (entry) {
            const mon = this._monitor(this._indexOf(entry.connector));
            this._expand(win, mon, entry.zone);
        } else if (this._isMaximized(win)) {
            unmaximize(win);
        } else {
            const rect = rectOf(win.get_frame_rect());
            if (isMaximizedAny(win))
                unmaximize(win);
            this._expand(win, this._monitor(win.get_monitor()), null);
            this._tracked.get(win).freeRect = rect;
        }
    }

    // ------------------------------------------------------ souris (bonus)

    _isMoveOp(op) {
        const base = op & ~(Meta.GrabOp.WINDOW_FLAG_UNCONSTRAINED ?? 0);
        return base === Meta.GrabOp.MOVING;
    }

    _onGrabBegin(win, op) {
        this._grabbing = win;
        // L'utilisateur prend la main : le redimensionnement en cours s'arrête.
        this._stopAnim(this._tracked?.get(win));
        if (this._isManageable(win) && this._isMoveOp(op))
            this._startPreview(win);
        const entry = this._isManageable(win) ? this._entry(win) : null;
        this._grab = entry && entry.zone !== 'full'
            ? {win, op, rect: rectOf(win.get_frame_rect()), pointer: global.get_pointer()}
            : null;
        if (this._grab && !this._isMoveOp(op))
            this._startLiveResize(this._grab);
    }

    _onGrabEnd(win, op) {
        this._grabbing = null;
        this._stopPreview();
        const grab = this._grab;
        this._grab = null;
        if (grab?.placed) {
            this._stopLiveResize(grab);
            this._fadeLines();
        }
        this._endGrab(win, op, grab);
        if (grab?.placed)
            this._resettleLive(grab);
        if (this._isManageable(win))
            this._holdGrid();
    }

    _endGrab(win, op, grab) {
        if (!this._isManageable(win))
            return;

        // Un clic, pas un geste : une application (Firefox) commence le
        // déplacement dès la pression, qui donne aussi le focus. La prise a
        // arrêté l'agrandissement de sa zone (focus-width, focus-height) : la fenêtre
        // reprend sa zone, à la taille que lui donne le focus.
        if (grab?.win === win && this._tracked.has(win)) {
            const [x, y] = global.get_pointer();
            const [x0, y0] = grab.pointer;
            if (Math.abs(x - x0) < CLICK_PX && Math.abs(y - y0) < CLICK_PX) {
                const entry = this._tracked.get(win);
                const index = this._indexOf(entry.connector);
                if (index >= 0 && !isMaximizedAny(win) && !win.is_fullscreen())
                    this._place(win, this._zoneRect(this._monitor(index), entry.zone, this._wsOf(win)));
                return;
            }
        }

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
    // zone où la fenêtre irait si elle était lâchée maintenant. La grille de
    // l'écran sous le pointeur (lignes des séparateurs) reste affichée
    // pendant tout le déplacement.
    _startPreview(win) {
        this._stopPreview();
        this._previewWin = win;
        this._previewKey = null;
        this._gridKey = null;
        this._updateGrid();
        this._previewTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PREVIEW_POLL_MS, () => {
            this._updateGrid();
            this._updatePreview();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // Grille de l'écran sous le pointeur ; celle de l'écran quitté s'efface.
    _updateGrid() {
        const index = global.display.get_current_monitor();
        if (index < 0)
            return;
        const mon = this._monitor(index);
        const ws = this._activeWs();
        const key = `${mon.connector}:${ws}`;
        if (key === this._gridKey)
            return;
        if (this._gridKey)
            this._fadeLines();
        this._gridKey = key;
        this._showGridLive(mon, ws, this._layout(mon, ws));
    }

    _stopPreview() {
        if (this._previewTimer) {
            GLib.source_remove(this._previewTimer);
            this._previewTimer = 0;
        }
        this._previewWin = null;
        if (this._gridKey)
            this._fadeLines();
        this._gridKey = null;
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
        const ws = this._wsOf(win);
        const tree = this._layout(mon, ws);
        const path = normalizePath(tree, entry.zone);
        // Zone active agrandie : le geste porte sur l'arbre affiché.
        const fpath = this._focusPath(mon, tree);
        let moved;
        if (fpath !== null) {
            const before = this._focusTree(mon, tree);
            const after = cloneTree(before);
            moved = this._dragSeparators(mon, after, path, grab.rect, f);
            if (moved)
                this._splitFocusGesture(tree, before, after, fpath);
        } else {
            moved = this._dragSeparators(mon, tree, path, grab.rect, f);
        }
        if (!moved || !this._saveLayout(mon, tree, ws))
            this._place(win, this._zones(mon, tree).find(z => z.path === path).rect);
    }

    // Déplace dans `tree` les séparateurs des bords de la zone `path` qu'une
    // fenêtre, de cadre `g` au début de la prise, a bougés (cadre `f`).
    // Renvoie vrai si un séparateur a bougé.
    _dragSeparators(mon, tree, path, g, f) {
        return dragSeparators(tree, path, mon.workArea, this._settings.get_int('gap'), g, f);
    }

    // ------------------------------------------- redimensionnement en direct

    // Pendant un redimensionnement à la souris, la grille suit le bord tiré :
    // les séparateurs bougent avec lui (sans descendre sous les tailles
    // minimales), les fenêtres voisines s'ajustent aussitôt et toutes les
    // lignes de la grille restent affichées. Rien n'est enregistré avant le
    // lâcher (_onResized).
    _startLiveResize(grab) {
        grab.placed = new Map(); // fenêtre voisine → dernier rectangle demandé
        grab.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ANIM_FRAME_MS, () => {
            this._updateLiveResize(grab);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopLiveResize(grab) {
        if (grab?.timer) {
            GLib.source_remove(grab.timer);
            grab.timer = 0;
        }
    }

    _updateLiveResize(grab) {
        const win = grab.win;
        const entry = this._tracked?.get(win);
        if (!entry || entry.zone === 'full')
            return;
        const index = this._indexOf(entry.connector);
        const f = rectOf(win.get_frame_rect());
        if (index < 0 || win.get_monitor() !== index || sameRect(f, grab.rect))
            return;
        const mon = this._monitor(index);
        const ws = this._wsOf(win);
        // Disposition et tailles minimales lues une fois par prise.
        if (grab.base?.connector !== mon.connector || grab.base.ws !== ws) {
            // L'arbre affiché (zone active agrandie comprise).
            const tree = this._focusTree(mon, this._layout(mon, ws));
            grab.base = {connector: mon.connector, ws, tree,
                mins: this._zoneMins(mon, tree, ws)};
        }
        const tree = cloneTree(grab.base.tree);
        const path = normalizePath(tree, entry.zone);
        this._dragSeparators(mon, tree, path, grab.rect, f);
        fitTree(tree, '', mon.workArea, grab.base.mins);
        if (ws === this._activeWs())
            this._showGridLive(mon, ws, tree);
        const zones = this._zones(mon, tree, true);
        for (const [w, e] of this._windowsOn(mon, ws)) {
            if (w === win || w.minimized || isMaximizedAny(w) || w.is_fullscreen())
                continue;
            const p = normalizePath(tree, e.zone);
            const rect = zones.find(z => z.path === p).rect;
            if (sameRect(grab.placed.get(w) ?? rectOf(w.get_frame_rect()), rect))
                continue;
            grab.placed.set(w, rect);
            this._stopAnim(e);
            if (e.retry) {
                GLib.source_remove(e.retry);
                e.retry = 0;
            }
            this._settle(w);
            w.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
        }
    }

    // Après le lâcher : une voisine déplacée en direct que la disposition
    // enregistrée n'a pas replacée (rien d'enregistré, fenêtre libérée…)
    // retourne dans sa zone.
    _resettleLive(grab) {
        for (const w of grab.placed.keys()) {
            const e = this._tracked?.get(w);
            if (!e || e.anim || e.zone === 'full')
                continue;
            const index = this._indexOf(e.connector);
            if (index < 0)
                continue;
            const rect = this._zoneRect(this._monitor(index), e.zone, this._wsOf(w));
            if (!sameRect(rectOf(w.get_frame_rect()), rect))
                this._place(w, rect);
        }
    }
}
