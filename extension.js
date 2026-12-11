// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// tillingz : deux zones par écran, séparateurs ajustables au clavier.
// Voir README.md pour l'usage et DESIGN.md pour le fonctionnement détaillé.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const HALVES = ['first', 'second'];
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
        for (const key of ['gap', 'orientation-overrides', 'ratios',
            'ratio-limit-vertical', 'ratio-limit-horizontal']) {
            this._connect(this._settings, `changed::${key}`,
                () => this._reapplyAll());
        }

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

    // ---------------------------------------------------------------- ratios

    _ratios() {
        return this._settings.get_value('ratios').deep_unpack();
    }

    // Bornes du ratio : [limite, 1 - limite], la limite dépendant du sens de
    // la coupure de l'écran (réglages ratio-limit-vertical / -horizontal).
    _ratioBounds(connector) {
        const index = this._indexOf(connector);
        const cut = index >= 0 ? this._monitor(index).cut : 'vertical';
        const limit = this._settings.get_double(`ratio-limit-${cut}`);
        return [limit, 1 - limit];
    }

    _ratio(connector) {
        const r = this._ratios()[connector];
        const [lo, hi] = this._ratioBounds(connector);
        return typeof r === 'number' ? clamp(r, lo, hi) : 0.5;
    }

    // `user` : changement demandé par l'utilisateur. On retient d'où venait
    // le séparateur, pour pouvoir y revenir si une fenêtre refuse sa taille
    // (voir _onRefused).
    _setRatio(connector, ratio, user = true) {
        const ratios = this._ratios();
        const [lo, hi] = this._ratioBounds(connector);
        const value = Math.round(clamp(ratio, lo, hi) * 1000) / 1000;
        if (user)
            this._lastMove = {connector, from: this._ratio(connector)};
        // Ratio inchangé (butée) : pas de changed::ratios, on replace quand
        // même les fenêtres (l'une a pu être redimensionnée à la souris).
        if (ratios[connector] === value) {
            this._reapplyAll();
            return;
        }
        ratios[connector] = value;
        // changed::ratios replace les fenêtres (_reapplyAll).
        this._settings.set_value('ratios', new GLib.Variant('a{sd}', ratios));
    }

    // Déplace le séparateur de l'écran courant dans la direction `dir`.
    // Seules les directions perpendiculaires à la coupure agissent : ← → pour
    // une coupure verticale, ↑ ↓ pour une coupure horizontale.
    _moveSeparator(dir) {
        const mon = this._currentMonitor();
        const {axis, sign} = DIRECTIONS[dir];
        if ((mon.cut === 'vertical') !== (axis === 'x'))
            return;
        const step = this._settings.get_double('step');
        this._setRatio(mon.connector, this._ratio(mon.connector) + sign * step);
    }

    _resetRatio() {
        this._setRatio(this._currentMonitor().connector, 0.5);
    }

    // ----------------------------------------------------------------- zones

    _halfRect(mon, half) {
        const gap = this._settings.get_int('gap');
        const wa = mon.workArea;
        const ratio = this._ratio(mon.connector);
        const [pos, size] = mon.cut === 'vertical' ? ['x', 'width'] : ['y', 'height'];
        const [ppos, psize] = mon.cut === 'vertical' ? ['y', 'height'] : ['x', 'width'];

        const split = wa[pos] + Math.round(wa[size] * ratio);
        let start, end;
        if (half === 'first') {
            start = wa[pos] + gap;
            end = split - Math.floor(gap / 2);
        } else {
            start = split + Math.ceil(gap / 2);
            end = wa[pos] + wa[size] - gap;
        }
        const r = {};
        r[pos] = start;
        r[size] = Math.max(1, end - start);
        r[ppos] = wa[ppos] + gap;
        r[psize] = Math.max(1, wa[psize] - 2 * gap);
        return r;
    }

    _allHalves() {
        const list = [];
        for (const mon of this._monitors()) {
            for (const half of HALVES)
                list.push({mon, half, rect: this._halfRect(mon, half)});
        }
        return list;
    }

    // Demi-zone de `mon` qui contient le point `p` (ou la plus proche).
    _halfAt(mon, p) {
        const first = this._halfRect(mon, 'first');
        if (mon.cut === 'vertical')
            return p.x < first.x + first.width ? 'first' : 'second';
        return p.y < first.y + first.height ? 'first' : 'second';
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

    // La fenêtre est restée plus grande que sa zone le long de la coupure :
    // l'application refuse d'être plus petite. Le séparateur recule jusqu'à
    // la taille qu'elle accepte, sans dépasser sa position d'avant le dernier
    // déplacement demandé (pas d'aller-retour si deux fenêtres voisines sont
    // trop grandes toutes les deux).
    _onRefused(win, entry, rect) {
        if (entry.zone === 'full' || win.minimized ||
            !win.located_on_workspace(global.workspace_manager.get_active_workspace()))
            return;
        const index = this._indexOf(entry.connector);
        const move = this._lastMove;
        if (index < 0 || move?.connector !== entry.connector)
            return;
        const mon = this._monitor(index);
        const [pos, size] = mon.cut === 'vertical' ? ['x', 'width'] : ['y', 'height'];
        const f = win.get_frame_rect();
        if (f[size] <= rect[size] + REFUSE_TOLERANCE)
            return;
        const gap = this._settings.get_int('gap');
        const wa = mon.workArea;
        const ratio = this._ratio(mon.connector);
        let target;
        if (entry.zone === 'first') {
            const need = (2 * gap + f[size] - Math.ceil(gap / 2)) / wa[size];
            target = Math.min(Math.ceil(need * 1000) / 1000, Math.max(move.from, ratio));
            if (target <= ratio)
                return;
        } else {
            const need = (wa[size] - 2 * gap - f[size] + Math.floor(gap / 2)) / wa[size];
            target = Math.max(Math.floor(need * 1000) / 1000, Math.min(move.from, ratio));
            if (target >= ratio)
                return;
        }
        this._setRatio(mon.connector, target, false);
    }

    _maximizeOn(win, mon) {
        this._settle(win);
        if (win.get_monitor() !== mon.index)
            win.move_to_monitor(mon.index);
        win.maximize(Meta.MaximizeFlags.BOTH);
    }

    _placeHalf(win, mon, half, prev = null) {
        this._track(win, mon.connector, half, prev);
        this._place(win, this._halfRect(mon, half));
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
            this._place(win, this._halfRect(this._monitor(index), entry.zone));
        }
    }

    // Reprend les fenêtres déjà posées dans une demi-zone (après un
    // verrouillage d'écran, qui désactive les extensions, par exemple).
    _adoptWindows() {
        const halves = this._allHalves();
        for (const actor of global.get_window_actors()) {
            const win = actor.get_meta_window();
            if (!this._isManageable(win) || this._tracked.has(win) || win.get_maximized())
                continue;
            const frame = win.get_frame_rect();
            const match = halves.find(h => sameRect(frame, h.rect, ADOPT_TOLERANCE));
            if (match)
                this._track(win, match.mon.connector, match.half);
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
        if (Array.isArray(v)) // ancien format : liste seule
            return {slots: v, last: 0};
        if (v && Array.isArray(v.slots))
            return {slots: v.slots, last: Number.isInteger(v.last) ? v.last : 0};
        return {slots: [], last: 0};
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
        const usable = s => s && this._indexOf(s.connector) >= 0 &&
            (s.zone === 'full' || HALVES.includes(s.zone));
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
            this._placeHalf(win, mon, slot.zone);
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
        const rect = this._halfRect(mon, entry.zone);
        if (win.get_maximized() || win.is_fullscreen() ||
            !sameRect(win.get_frame_rect(), rect, ADOPT_TOLERANCE))
            this._place(win, rect);
    }

    // -------------------------------------------------------------- actions

    // Une demi-zone passe en plein écran quand on la pousse vers l'extérieur
    // de son écran sur l'axe perpendiculaire aux zones gauche/droite :
    // ↑ depuis HAUT, ↓ depuis BAS, ↑ ou ↓ depuis GAUCHE ou DROITE.
    _expands(mon, half, dir) {
        if (mon.cut === 'vertical')
            return dir === 'up' || dir === 'down';
        return half === 'first' ? dir === 'up' : dir === 'down';
    }

    // Demi-zone où revient une fenêtre plein écran pour la direction `dir`,
    // ou null si la direction sort de l'écran (← ou → sur un écran coupé
    // horizontalement).
    _collapseHalf(mon, dir, prev, ref) {
        if (mon.cut === 'vertical') {
            if (dir === 'left' || dir === 'right')
                return dir === 'left' ? 'first' : 'second';
            return prev ?? this._halfAt(mon, ref);
        }
        if (dir === 'up' || dir === 'down')
            return dir === 'up' ? 'first' : 'second';
        return null;
    }

    _expand(win, mon, half) {
        this._track(win, mon.connector, 'full', half);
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

    _moveFocused(dir) {
        const win = this._focused();
        if (!win)
            return;
        const gap = this._settings.get_int('gap');
        const tol = 2 * gap + 2;
        const ref = center(win.get_frame_rect());
        let entry = this._entry(win);

        if (!entry) {
            const mon = this._monitor(win.get_monitor());
            if (this._isMaximized(win)) {
                // Maximisée hors de tillingz : on la traite comme plein écran.
                entry = this._track(win, mon.connector, 'full', null);
            } else {
                // Première flèche : demi-zone de son écran dans la direction
                // voulue, ou plein écran si la direction y mène.
                let half;
                if (mon.cut === 'vertical' && (dir === 'left' || dir === 'right'))
                    half = dir === 'left' ? 'first' : 'second';
                else if (mon.cut === 'horizontal' && (dir === 'up' || dir === 'down'))
                    half = dir === 'up' ? 'first' : 'second';
                else
                    half = this._halfAt(mon, ref);
                if (mon.cut === 'vertical' && this._expands(mon, half, dir))
                    this._expand(win, mon, half);
                else
                    this._placeHalf(win, mon, half);
                return;
            }
        }

        const index = this._indexOf(entry.connector);
        const mon = this._monitor(index);

        if (entry.zone === 'full') {
            const half = this._collapseHalf(mon, dir, entry.prev, ref);
            if (half) {
                this._placeHalf(win, mon, half);
                return;
            }
            // ← ou → sur un écran coupé horizontalement : demi-zone la plus
            // proche de l'écran voisin, sinon retour à la demi-zone d'avant.
            const candidates = this._allHalves().filter(h => h.mon.index !== index);
            const target = nearestInDirection(mon.workArea, candidates, dir, ref, tol);
            if (target)
                this._placeHalf(win, target.mon, target.half);
            else
                this._placeHalf(win, mon, entry.prev ?? this._halfAt(mon, ref));
            return;
        }

        if (this._expands(mon, entry.zone, dir)) {
            this._expand(win, mon, entry.zone);
            return;
        }

        const src = this._halfRect(mon, entry.zone);
        const candidates = this._allHalves()
            .filter(h => !(h.mon.index === index && h.half === entry.zone));
        const target = nearestInDirection(src, candidates, dir, ref, tol);
        if (target)
            this._placeHalf(win, target.mon, target.half);
    }

    _toggleFocused() {
        const win = this._focused();
        if (!win)
            return;
        const entry = this._entry(win);

        if (entry?.zone === 'full') {
            const mon = this._monitor(this._indexOf(entry.connector));
            const half = entry.prev ?? this._halfAt(mon, center(win.get_frame_rect()));
            this._placeHalf(win, mon, half);
        } else if (entry) {
            const mon = this._monitor(this._indexOf(entry.connector));
            this._track(win, mon.connector, 'full', entry.zone);
            this._maximizeOn(win, mon);
        } else {
            const mon = this._monitor(win.get_monitor());
            const half = this._halfAt(mon, center(win.get_frame_rect()));
            if (win.get_maximized()) {
                this._placeHalf(win, mon, half);
            } else {
                this._track(win, mon.connector, 'full', half);
                this._maximizeOn(win, mon);
            }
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
                        if (drop.half === 'full')
                            this._expand(win, drop.mon, null);
                        else
                            this._placeHalf(win, drop.mon, drop.half);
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
    // - coupure verticale : ← GAUCHE, → DROITE, ↑ plein écran ;
    // - coupure horizontale : ↑ HAUT, ↓ BAS, ← ou → demi-zone sous le pointeur.
    _edgeDrop() {
        const [x, y] = global.get_pointer();
        const index = global.display.get_current_monitor();
        if (index < 0)
            return null;
        const mon = this._monitor(index);
        const g = mon.geometry;
        const edges = {
            left: x < g.x + EDGE_PX,
            right: x >= g.x + g.width - EDGE_PX,
            up: y < g.y + EDGE_PX,
            down: y >= g.y + g.height - EDGE_PX,
        };
        let half = null;
        if (mon.cut === 'vertical') {
            if (edges.left)
                half = 'first';
            else if (edges.right)
                half = 'second';
            else if (edges.up)
                half = 'full';
        } else if (edges.up) {
            half = 'first';
        } else if (edges.down) {
            half = 'second';
        } else if (edges.left || edges.right) {
            half = this._halfAt(mon, {x, y});
        }
        return half ? {mon, half} : null;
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
        const key = `${drop.mon.index}:${drop.half}`;
        if (key === this._previewKey)
            return;
        const rect = drop.half === 'full'
            ? drop.mon.workArea
            : this._halfRect(drop.mon, drop.half);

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

    // Une fenêtre en demi-zone redimensionnée à la souris le long du
    // séparateur fait suivre le ratio (et donc sa voisine).
    _onResized(win, entry, grab, f) {
        const index = this._indexOf(entry.connector);
        if (index < 0 || win.get_monitor() !== index ||
            (f.width === grab.rect.width && f.height === grab.rect.height)) {
            this._release(win);
            return;
        }

        const mon = this._monitor(index);
        const gap = this._settings.get_int('gap');
        const wa = mon.workArea;
        const [pos, size] = mon.cut === 'vertical' ? ['x', 'width'] : ['y', 'height'];
        const split = entry.zone === 'first'
            ? f[pos] + f[size] + Math.floor(gap / 2)
            : f[pos] - Math.ceil(gap / 2);
        const oldSplit = entry.zone === 'first'
            ? grab.rect[pos] + grab.rect[size] + Math.floor(gap / 2)
            : grab.rect[pos] - Math.ceil(gap / 2);
        if (split !== oldSplit)
            this._setRatio(mon.connector, (split - wa[pos]) / wa[size]);
        else
            this._place(win, this._halfRect(mon, entry.zone));
    }
}
