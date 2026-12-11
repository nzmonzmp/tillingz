// tillingz : 4 zones fixes sur 2 écrans, séparateurs ajustables au clavier.
// Voir README.md pour le cahier des charges.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const RATIO_MIN = 0.15;
const RATIO_MAX = 0.85;
const HALVES = ['first', 'second'];
const RETRY_DELAY_MS = 80;
const RETRY_COUNT = 3;
// Tolérance pour reconnaître une fenêtre déjà placée (applications à pas de
// redimensionnement, comme les terminaux).
const ADOPT_TOLERANCE = 24;
// Sous Wayland, une fenêtre n'arrive à sa place qu'une fois que le client a
// accepté la configuration : pendant ce délai, on ne conclut pas qu'elle a
// changé d'écran à la main.
const SETTLE_US = 1000 * 1000;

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
        this._cancellable = new Gio.Cancellable();
        this._monitorManager = global.backend.get_monitor_manager();

        this._bindKeys();

        this._connect(Main.layoutManager, 'monitors-changed',
            () => this._refreshConnectors());
        this._connect(global.display, 'workareas-changed',
            () => this._reapplyAll());
        this._connect(global.display, 'grab-op-begin',
            (_d, win, op) => this._onGrabBegin(win, op));
        this._connect(global.display, 'grab-op-end',
            (_d, win, op) => this._onGrabEnd(win, op));
        for (const key of ['gap', 'orientation-overrides', 'ratios']) {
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

        for (const win of [...this._tracked.keys()])
            this._untrack(win);
        this._tracked = null;

        this._cancellable.cancel();
        this._cancellable = null;
        this._connectors = null;
        this._grab = null;
        this._monitorManager = null;
        this._settings = null;
    }

    // ---------------------------------------------------------------- outils

    _connect(obj, signal, handler) {
        this._signals.push([obj, obj.connect(signal, handler)]);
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
        return {index, connector, workArea: rectOf(workArea), cut};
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

    _ratio(connector) {
        const r = this._ratios()[connector];
        return typeof r === 'number' ? clamp(r, RATIO_MIN, RATIO_MAX) : 0.5;
    }

    _setRatio(connector, ratio) {
        const ratios = this._ratios();
        ratios[connector] = Math.round(clamp(ratio, RATIO_MIN, RATIO_MAX) * 1000) / 1000;
        this._settings.set_value('ratios', new GLib.Variant('a{sd}', ratios));
        this._applyMonitor(connector);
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
        const full = entry.zone === 'full';
        if (full !== this._isMaximized(win) || this._indexOf(entry.connector) < 0) {
            this._untrack(win);
            return null;
        }
        return entry;
    }

    _track(win, connector, zone, prev = null) {
        let entry = this._tracked.get(win);
        if (!entry) {
            entry = {signals: [], retry: 0, settleUntil: 0};
            entry.signals.push(win.connect('unmanaged', () => this._untrack(win)));
            entry.signals.push(win.connect('position-changed',
                () => this._onPositionChanged(win)));
            this._tracked.set(win, entry);
        }
        entry.connector = connector;
        entry.zone = zone;
        entry.prev = prev;
        return entry;
    }

    _untrack(win) {
        const entry = this._tracked.get(win);
        if (!entry)
            return;
        for (const id of entry.signals)
            win.disconnect(id);
        if (entry.retry)
            GLib.source_remove(entry.retry);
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
    // move_resize_frame qui suit un démaximisage : on vérifie et on réessaie.
    _scheduleRetry(win, rect, attempt) {
        const entry = this._tracked.get(win);
        if (!entry)
            return;
        if (entry.retry)
            GLib.source_remove(entry.retry);
        entry.retry = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RETRY_DELAY_MS, () => {
            entry.retry = 0;
            if (this._tracked?.get(win) !== entry || entry.zone === 'full')
                return GLib.SOURCE_REMOVE;
            if (!sameRect(win.get_frame_rect(), rect) && attempt < RETRY_COUNT) {
                this._settle(win);
                if (win.get_maximized())
                    win.unmaximize(Meta.MaximizeFlags.BOTH);
                win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
                this._scheduleRetry(win, rect, attempt + 1);
            }
            return GLib.SOURCE_REMOVE;
        });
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

    _applyMonitor(connector) {
        const index = this._indexOf(connector);
        if (index < 0)
            return;
        const mon = this._monitor(index);
        for (const [win, entry] of this._tracked) {
            if (entry.connector === connector && entry.zone !== 'full')
                this._place(win, this._halfRect(mon, entry.zone));
        }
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
            if (entry.zone !== 'full')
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

    _onGrabBegin(win) {
        const entry = win ? this._entry(win) : null;
        this._grab = entry && entry.zone !== 'full'
            ? {win, rect: rectOf(win.get_frame_rect())}
            : null;
    }

    // Une fenêtre en demi-zone redimensionnée à la souris le long du
    // séparateur fait suivre le ratio (et donc sa voisine). Une fenêtre
    // déplacée à la souris sort de la table.
    _onGrabEnd(win) {
        const grab = this._grab;
        this._grab = null;
        if (!grab || grab.win !== win)
            return;
        const entry = this._tracked.get(win);
        if (!entry)
            return;
        const index = this._indexOf(entry.connector);
        const f = rectOf(win.get_frame_rect());
        if (sameRect(f, grab.rect))
            return;
        if (index < 0 || win.get_monitor() !== index ||
            (f.width === grab.rect.width && f.height === grab.rect.height)) {
            this._untrack(win);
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
