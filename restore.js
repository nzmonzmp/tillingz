// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

// Restauration des carrousels d'une session à l'autre (réglage
// carousel-restore). Pendant la session, l'état des carrousels (applications,
// écran, place dans le cercle, fenêtre de devant, groupes et plein écran de
// Super+J) est écrit dans un fichier, peu après chaque changement. À
// l'ouverture de la session, chaque application est relancée une fois, et
// chaque fenêtre qui apparaît retrouve sa place. Sous Wayland, seule
// l'application est relancée, jamais le contenu d'une fenêtre (onglets,
// dossier d'un terminal) : c'est l'application qui le rouvre, ou non.
// Voir DESIGN.md, « Restauration des carrousels ».

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {ROLES, STATE_VERSION, matchEntry, mergeGroups, mergeList, packCarousel, parseState,
    progName, pruneGroup, rankInsert} from './restore-state.js';

// Écriture (ms) après un changement : les changements rapprochés n'en font
// qu'une.
const WRITE_MS = 2000;
// Une fenêtre fermée reste dans l'état pendant ce délai (µs) : en fin de
// session, les fenêtres se ferment une à une avant que le Shell ne s'arrête,
// et l'état d'avant doit rester entier.
const GHOST_US = 30e6;
// Attente maximale (µs) des fenêtres à l'ouverture de la session ; après un
// déverrouillage, les fenêtres sont déjà là.
const WAIT_LOGIN_US = 60e6;
const WAIT_UNLOCK_US = 5e6;
// Relance des applications (ms) après l'activation de l'extension.
const RELAUNCH_MS = 1500;
// Une fenêtre reçoit le focus d'elle-même en s'ouvrant : un focus donné à
// une fenêtre ouverte depuis moins de ce délai (µs) ne vient pas de
// l'utilisateur.
const YOUNG_US = 5e6;
// Délai (µs) laissé à une fenêtre revenue pour gagner l'écran de son
// carrousel : sous Wayland, elle ne change d'écran qu'une fois le nouveau
// cadre accepté par l'application ; l'autre carrousel ne la prend pas
// entre-temps. Elle est renvoyée au plus toutes les BRING_US.
const ARRIVE_US = 3e6;
const BRING_US = 5e5;
// Titre d'une fenêtre suivie après son retour (ms) : une application pose
// souvent un titre générique avant le vrai (Firefox).
const TITLE_WAIT_MS = 20000;

// Fichier d'état : TILLINGZ_ETAT, sinon $XDG_STATE_HOME/tillingz/etat.json
// (~/.local/state/tillingz/etat.json), hors de tout dépôt.
export function statePath() {
    return GLib.getenv('TILLINGZ_ETAT') ||
        GLib.build_filenamev([GLib.get_user_state_dir(), 'tillingz', 'etat.json']);
}

// Empreinte d'un titre : l'état ne garde pas les titres (ils disent ce que
// montre la fenêtre), seulement de quoi reconnaître une fenêtre au même titre.
function titleHash(win) {
    const t = win.get_title() ?? '';
    return t ? GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, t, -1).slice(0, 16) : '';
}

export class Restorer {
    // atLogin : première activation au démarrage du Shell (ouverture de la
    // session) ; seules les applications sont alors relancées.
    constructor(ext, carousels, atLogin) {
        this._ext = ext;
        this._carousels = carousels;
        this._atLogin = atLogin;
    }

    enable() {
        this._settings = this._ext._settings;
        this._path = statePath();
        this._lists = {main: [], vertical: []}; // [{key, data: {app, title, full}}]
        this._groups = {main: [], vertical: []}; // [{keys, paths, tree, focus, full}]
        this._front = {main: null, vertical: null}; // clé
        this._connector = {main: '', vertical: ''};
        this._focused = null; // rôle du carrousel qui avait le focus
        this._keys = new Map(); // fenêtre → clé
        this._until = new Map(); // clé retenue sans fenêtre → fin (µs)
        this._pending = new Map(); // clé attendue → {role, rank, app, title, full, fullscreen}
        this._saved = new Map(); // clé lue dans le fichier → {app, title, full, fullscreen}
        this._ranks = new Map(); // fenêtre revenue → {role, rank}
        this._arriving = new Map(); // fenêtre revenue → {until, sent} (µs)
        this._wanted = {main: [], vertical: []}; // groupes attendus
        this._pins = {main: null, vertical: null};
        this._born = new Map(); // fenêtre → ouverture (µs)
        this._titleWatch = new Map(); // fenêtre revenue sans son titre → ids
        this._unmanaged = new Map(); // fenêtre → id du signal
        this._autoFocused = null;
        this._writeId = 0;
        this._relaunchId = 0;
        this._finishId = 0;
        this._refocusId = 0;
        this._tickId = 0;
        this._selfFocus = false;
        this._lastText = null;
        this._warned = false;
        this._signals = [];
        const on = (obj, sig, fn) => this._signals.push([obj, obj.connect(sig, fn)]);
        on(global.display, 'window-created', (_d, win) => {
            const now = GLib.get_monotonic_time();
            for (const [w, t] of this._born) {
                if (now - t > YOUNG_US)
                    this._born.delete(w);
            }
            this._born.set(win, now);
        });
        on(global.display, 'notify::focus-window', () => this._onFocus());
        for (const key of ['carousel-restore', 'carousel-enabled'])
            on(this._settings, `changed::${key}`, () => this.touch());

        this._matching = false;
        if (this.active && this._load()) {
            this._matching = true;
            const wait = this._atLogin ? WAIT_LOGIN_US : WAIT_UNLOCK_US;
            this._deadline = GLib.get_monotonic_time() + wait;
            for (const key of this._pending.keys())
                this._until.set(key, this._deadline);
            this._finishId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, wait / 1000, () => {
                this._finishId = 0;
                this._finish();
                return GLib.SOURCE_REMOVE;
            });
            if (this._atLogin) {
                this._relaunchId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RELAUNCH_MS, () => {
                    this._relaunchId = 0;
                    this._relaunch();
                    return GLib.SOURCE_REMOVE;
                });
            }
        }
        this.touch();
    }

    // Verrouillage de l'écran ou arrêt de l'extension : l'état est écrit tout
    // de suite, tel qu'il est (les fenêtres sont encore là).
    disable() {
        if (this._writeId) {
            GLib.source_remove(this._writeId);
            this._writeId = 0;
            this._write();
        }
        for (const id of [this._relaunchId, this._finishId, this._refocusId, this._tickId]) {
            if (id)
                GLib.source_remove(id);
        }
        this._relaunchId = this._finishId = this._refocusId = this._tickId = 0;
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        for (const win of [...this._titleWatch.keys()])
            this._unwatchTitle(win);
        for (const [win, id] of this._unmanaged)
            win.disconnect(id);
        this._unmanaged.clear();
        this._keys.clear();
        this._ranks.clear();
        this._arriving.clear();
        this._born.clear();
        this._pins = null;
        this._settings = null;
    }

    // Restauration (et enregistrement) en service : réglage carousel-restore
    // et carrousel actif.
    get active() {
        return !!this._settings?.get_boolean('carousel-restore') &&
            this._settings.get_boolean('carousel-enabled');
    }

    _carousel(role) {
        return role === 'vertical' ? this._carousels.vertical : this._carousels.main;
    }

    // ---------------------------------------------------------- lecture

    _load() {
        let text;
        try {
            const [ok, bytes] = GLib.file_get_contents(this._path);
            if (!ok)
                return false;
            text = new TextDecoder().decode(bytes);
        } catch {
            return false; // pas encore d'état
        }
        const st = parseState(text);
        if (!st) {
            console.warn(`tillingz: état des carrousels illisible, ignoré : ${this._path}`);
            return false;
        }
        for (const role of ROLES) {
            const c = st[role];
            if (!c)
                continue;
            const key = i => `p:${role}:${i}`;
            this._lists[role] = c.windows.map((w, i) => ({key: key(i), data: w}));
            c.windows.forEach((w, i) => {
                this._pending.set(key(i), {role, rank: i, ...w});
                this._saved.set(key(i), w);
            });
            this._front[role] = c.front >= 0 ? key(c.front) : null;
            this._connector[role] = c.connector;
            if (c.focused)
                this._focused = role;
            this._groups[role] = c.groups.map(g => ({
                keys: g.members.map(key), paths: g.paths, tree: g.tree,
                focus: key(g.focus), full: g.full,
            }));
            this._wanted[role] = this._groups[role].map(g => ({...g}));
        }
        console.log(`tillingz: état des carrousels lu (${this._pending.size} fenêtres attendues)`);
        return this._pending.size > 0;
    }

    // ---------------------------------------------------------- relance

    // Chaque application attendue est relancée une fois, sauf si elle tourne
    // déjà, si elle est lancée à l'ouverture de la session (autostart), si
    // elle est exclue (carousel-restore-exclude), ou si sa fenêtre était en
    // plein écran applicatif (un jeu). Seules les applications qui ont un
    // fichier .desktop peuvent l'être.
    _relaunch() {
        if (!this._matching)
            return;
        const auto = this._autostart();
        const exclude = new Set(this._settings.get_strv('carousel-restore-exclude')
            .map(s => s.replace(/\.desktop$/, '')));
        const apps = new Map(); // id → raison de ne pas relancer, ou null
        for (const p of this._pending.values()) {
            if (this._carousel(p.role).monitorIndex() < 0)
                continue;
            if (!apps.has(p.app))
                apps.set(p.app, null);
            if (p.fullscreen)
                apps.set(p.app, 'plein écran applicatif');
        }
        const sys = Shell.AppSystem.get_default();
        for (const [id, why] of apps) {
            let reason = why;
            const app = id.startsWith('wm_class:') ? null : sys.lookup_app(id);
            const prog = progName(app?.get_app_info()?.get_commandline?.());
            if (!app)
                reason ??= 'sans fichier .desktop';
            else if (exclude.has(id.replace(/\.desktop$/, '')) || (prog && exclude.has(prog)))
                reason ??= 'exclue';
            else if (auto.ids.has(id) || (prog && auto.progs.has(prog)))
                reason ??= 'lancée par l\'ouverture de session';
            else if (app.get_state() !== Shell.AppState.STOPPED)
                reason ??= 'déjà lancée';
            if (reason) {
                console.log(`tillingz: restauration, ${id} non relancée (${reason})`);
                continue;
            }
            try {
                app.launch(0, -1, Shell.AppLaunchGpu?.APP_PREF ?? 0);
                console.log(`tillingz: restauration, ${id} relancée`);
            } catch (e) {
                console.warn(`tillingz: restauration, ${id} non relancée : ${e.message}`);
            }
        }
    }

    // Applications lancées à l'ouverture de la session : fichiers .desktop de
    // ~/.config/autostart et des dossiers autostart du système, par id et par
    // programme (Exec), sauf ceux qui sont coupés.
    _autostart() {
        const ids = new Set(), progs = new Set();
        const dirs = [GLib.get_user_config_dir(), ...GLib.get_system_config_dirs()]
            .map(d => GLib.build_filenamev([d, 'autostart']));
        const seen = new Set();
        for (const dir of dirs) {
            let en;
            try {
                en = Gio.File.new_for_path(dir).enumerate_children('standard::name',
                    Gio.FileQueryInfoFlags.NONE, null);
            } catch {
                continue;
            }
            let info;
            while ((info = en.next_file(null))) {
                const name = info.get_name();
                // Un fichier de l'utilisateur masque celui du système.
                if (!name.endsWith('.desktop') || seen.has(name))
                    continue;
                seen.add(name);
                let ai;
                try {
                    ai = Gio.DesktopAppInfo.new_from_filename(GLib.build_filenamev([dir, name]));
                } catch {
                    ai = null;
                }
                if (!ai || ai.get_is_hidden() ||
                    ai.get_string('X-GNOME-Autostart-enabled') === 'false' ||
                    !ai.get_show_in('GNOME'))
                    continue;
                ids.add(name);
                const prog = progName(ai.get_commandline());
                if (prog)
                    progs.add(prog);
            }
            en.close(null);
        }
        return {ids, progs};
    }

    // ------------------------------------------------- retour des fenêtres

    // Fenêtre qui s'ouvre (extension.js, _restore) : si elle revient à une
    // place attendue, elle est envoyée dans son carrousel, et ni les règles
    // de placement ni la mémoire des fenêtres ne la rangent. Renvoie vrai si
    // elle est prise.
    claimNew(win) {
        if (!this._matching || this._keys.has(win))
            return this._ranks.has(win);
        const key = this._match(win, ROLES);
        if (!key)
            return false;
        this._claim(win, key);
        return true;
    }

    // Rang enregistré de la fenêtre dans le carrousel `carousel` (place dans
    // le cercle), -1 sinon. Une fenêtre déjà là au réveil de l'extension
    // (déverrouillage) est reconnue ici.
    rank(carousel, win) {
        let r = this._ranks.get(win);
        if (!r && this._matching && !this._keys.has(win)) {
            const key = this._match(win, [carousel.role]);
            if (key) {
                this._claim(win, key);
                r = this._ranks.get(win);
            }
        }
        return r && r.role === carousel.role ? r.rank : -1;
    }

    // Vrai si la fenêtre, revenue pour un autre carrousel, est en route
    // vers son écran : ce carrousel ne la prend pas. Elle y est renvoyée si
    // elle n'y est pas encore.
    elsewhere(carousel, win) {
        const a = this._arriving.get(win);
        const r = this._ranks.get(win);
        if (!a || !r || r.role === carousel.role)
            return false;
        const now = GLib.get_monotonic_time();
        const target = this._carousel(r.role);
        if (now > a.until || win.get_monitor() === target.monitorIndex()) {
            this._arriving.delete(win);
            return false;
        }
        if (now - a.sent >= BRING_US) {
            a.sent = now;
            target._bring(win);
        }
        this._tick();
        return true;
    }

    // Revérification des fenêtres en route (elsewhere).
    _tick() {
        if (this._tickId)
            return;
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, BRING_US / 1000, () => {
            this._tickId = 0;
            if (this._arriving?.size)
                this._carousels.queueSync();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Place d'insertion d'une fenêtre revenue dans l'ordre `order` du
    // carrousel, ou -1 (place habituelle : après la fenêtre de devant).
    insertAt(carousel, order, win) {
        const rank = this.rank(carousel, win);
        if (rank < 0)
            return -1;
        return rankInsert(order.map(w => {
            const r = this._ranks.get(w);
            return r && r.role === carousel.role ? r.rank : -1;
        }), rank);
    }

    _match(win, roles) {
        const app = this._ext._appKey(win);
        if (!app)
            return null;
        const cands = [];
        for (const [key, p] of this._pending) {
            if (roles.includes(p.role) && this._carousel(p.role).monitorIndex() >= 0)
                cands.push({key, app: p.app, title: p.title, role: p.role, rank: p.rank});
        }
        // À titre égal, le carrousel de la fenêtre, puis l'ordre du cercle.
        const here = this._carousels.of(win)?.role;
        cands.sort((p, q) => (q.role === here) - (p.role === here) || p.rank - q.rank);
        return matchEntry(cands, app, titleHash(win));
    }

    _claim(win, key) {
        const p = this._pending.get(key);
        this._pending.delete(key);
        this._until.delete(key);
        this._keys.set(win, key);
        this._ranks.set(win, {role: p.role, rank: p.rank});
        this._track(win);
        const c = this._carousel(p.role);
        // Sur l'écran de l'autre carrousel, ou ailleurs : elle y va.
        if (win.get_monitor() !== c.monitorIndex()) {
            const now = GLib.get_monotonic_time();
            this._arriving.set(win, {until: now + ARRIVE_US, sent: now});
            c._bring(win);
        }
        if (p.full)
            c._fullSet.add(win);
        if (this._atLogin && this._front[p.role] === key)
            this._pins[p.role] = win;
        // Titre pas encore le bon (titre générique au démarrage) : suivi.
        if (p.title && titleHash(win) !== p.title)
            this._watchTitle(win);
        c.queueSync();
        if (!this._pending.size)
            this._finishSoon();
    }

    // Une fenêtre revenue sous un titre générique prend, quand son vrai titre
    // arrive, la place attendue à ce titre : libre, ou tenue par une autre
    // fenêtre de l'application revenue elle aussi sans son titre (elles
    // échangent).
    _watchTitle(win) {
        if (this._titleWatch.has(win))
            return;
        const ids = [win.connect('notify::title', () => this._retitle(win))];
        ids.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TITLE_WAIT_MS, () => {
            ids.timer = 0;
            this._unwatchTitle(win);
            return GLib.SOURCE_REMOVE;
        });
        this._titleWatch.set(win, ids);
    }

    _unwatchTitle(win) {
        const ids = this._titleWatch.get(win);
        if (!ids)
            return;
        this._titleWatch.delete(win);
        for (const id of ids)
            win.disconnect(id);
        if (ids.timer)
            GLib.source_remove(ids.timer);
    }

    _retitle(win) {
        const h = titleHash(win);
        const mine = this._keys.get(win);
        const data = this._saved.get(mine);
        if (!h || !data || data.title === h) {
            if (data?.title === h)
                this._unwatchTitle(win);
            return;
        }
        const app = this._ext._appKey(win);
        // Place attendue libre à ce titre.
        for (const [key, p] of this._pending) {
            if (p.app === app && p.title === h && this._carousel(p.role).monitorIndex() >= 0) {
                this._unwatchTitle(win);
                this._release(win);
                this._claim(win, key);
                this._replace(win);
                return;
            }
        }
        // Place tenue par une autre fenêtre revenue sans son titre.
        for (const [other, key] of this._keys) {
            const d = this._saved.get(key);
            if (other === win || !this._titleWatch.has(other) || !d || d.title !== h ||
                this._ext._appKey(other) !== app)
                continue;
            this._unwatchTitle(win);
            this._release(win);
            this._release(other);
            this._claim(win, key);
            this._claim(other, mine);
            this._replace(win);
            this._replace(other);
            return;
        }
    }

    // Fenêtre qui change de place attendue : elle sort de l'ordre des
    // cercles, et y rentre à son nouveau rang (_members, insertAt).
    _replace(win) {
        for (const role of ROLES) {
            const c = this._carousel(role);
            if (c._order)
                c._order = c._order.filter(w => w !== win);
            c.queueSync();
        }
    }

    // Fenêtre rendue à l'attente : sa place redevient attendue.
    _release(win) {
        const key = this._keys.get(win);
        const r = this._ranks.get(win);
        if (!key || !r)
            return;
        const d = this._saved.get(key);
        this._keys.delete(win);
        this._ranks.delete(win);
        this._pending.set(key, {role: r.role, rank: r.rank, ...d});
        this._until.set(key, this._deadline);
        for (const role of ROLES) {
            if (this._pins[role] === win)
                this._pins[role] = null;
        }
        this._carousel(r.role)._fullSet.delete(win);
    }

    // Groupes attendus dont les fenêtres sont toutes revenues, dans leur
    // carrousel : ils sont refaits. À la fin de l'attente, ceux à qui il en
    // manque sont refaits avec celles qui sont là (deux au moins).
    _rebuildGroups(final = false) {
        for (const role of ROLES) {
            const c = this._carousel(role);
            this._wanted[role] = this._wanted[role].filter(g => {
                const wins = g.keys.map(k => this._winOf(k));
                const present = wins.map(w => !!w && c._order?.includes(w));
                if (!present.every(Boolean) && !final)
                    return true;
                const p = pruneGroup(g.tree, g.paths, present);
                if (p) {
                    const ws = p.keep.map(k => wins[k]);
                    const focus = this._winOf(g.focus);
                    c.restoreGroup(ws, p.paths, p.tree, ws.includes(focus) ? focus : ws[0], g.full);
                }
                return false;
            });
        }
    }

    _winOf(key) {
        for (const [w, k] of this._keys) {
            if (k === key)
                return w;
        }
        return null;
    }

    _finishSoon() {
        if (this._finishId)
            GLib.source_remove(this._finishId);
        // Laisse aux dernières fenêtres le temps d'entrer dans leur cercle.
        this._finishId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            this._finishId = 0;
            this._finish();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Fin de l'attente : les fenêtres qui ne sont pas revenues sont
    // abandonnées (elles sortent de l'état à la prochaine écriture), et la
    // fenêtre de devant du carrousel qui avait le focus le reprend, si
    // l'utilisateur ne l'a pas déjà donné ailleurs.
    _finish() {
        if (!this._matching)
            return;
        this._rebuildGroups(true);
        this._matching = false;
        const left = this._pending.size;
        for (const key of this._pending.keys())
            this._until.delete(key);
        this._pending.clear();
        console.log(`tillingz: restauration finie (${left} fenêtre(s) non revenue(s))`);
        const pin = this._focused ? this._pins[this._focused] : null;
        const focus = global.display.focus_window;
        if (pin && (!focus || focus === this._autoFocused)) {
            this._selfFocus = true;
            pin.activate(global.get_current_time());
            this._selfFocus = false;
        }
        this.touch();
    }

    // ----------------------------------------------- fenêtre de devant

    // Fenêtre de devant retenue pour le carrousel pendant la restauration :
    // celle qui était devant, tant que l'utilisateur n'a pas choisi une
    // fenêtre de ce cercle. Les fenêtres qui reviennent prennent le focus
    // d'elles-mêmes en s'ouvrant : elles ne passent pas devant pour autant.
    pinned(carousel, members, focus) {
        const pin = this._pins?.[carousel.role];
        if (!pin || !members.includes(pin))
            return null;
        // Le focus pris d'elle-même par une fenêtre revenue, cachée derrière
        // celle de devant, est rendu à celle-ci : on ne tape pas dans une
        // fenêtre cachée.
        if (members.includes(focus) && focus !== pin && focus === this._autoFocused)
            this._refocus(pin);
        return !members.includes(focus) || focus === this._autoFocused || focus === pin ? pin : null;
    }

    _refocus(win) {
        if (this._refocusId)
            return;
        this._refocusId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._refocusId = 0;
            if (this._settings && win.get_compositor_private()) {
                this._selfFocus = true;
                win.activate(global.get_current_time());
                this._selfFocus = false;
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    unpin(carousel) {
        if (this._pins)
            this._pins[carousel.role] = null;
    }

    _onFocus() {
        const w = global.display.focus_window;
        if (!w)
            return;
        const young = this._selfFocus ||
            GLib.get_monotonic_time() - (this._born.get(w) ?? 0) < YOUNG_US;
        if (young) {
            this._autoFocused = w;
            return;
        }
        this._autoFocused = null;
        // Focus donné par l'utilisateur à une fenêtre d'un carrousel : ce
        // carrousel suit de nouveau le focus.
        const c = this._carousels.of(w);
        if (c && this._pins[c.role] !== w)
            this._pins[c.role] = null;
    }

    // ---------------------------------------------------------- écriture

    _track(win) {
        if (this._unmanaged.has(win))
            return;
        this._unmanaged.set(win, win.connect('unmanaging', () => {
            const key = this._keys.get(win);
            if (key)
                this._until.set(key, GLib.get_monotonic_time() + GHOST_US);
            win.disconnect(this._unmanaged.get(win));
            this._unmanaged.delete(win);
            this._unwatchTitle(win);
            this._keys.delete(win);
            this._ranks.delete(win);
            this._arriving.delete(win);
            this._born.delete(win);
            if (this._autoFocused === win)
                this._autoFocused = null;
            for (const role of ROLES) {
                if (this._pins[role] === win)
                    this._pins[role] = null;
            }
            this.touch();
        }));
    }

    _keyOf(win) {
        let key = this._keys.get(win);
        if (!key) {
            key = `w:${win.get_id()}`;
            this._keys.set(win, key);
            this._track(win);
        }
        return key;
    }

    // Un carrousel a changé (fin de _sync) : écriture différée.
    touch() {
        if (!this._settings)
            return;
        if (this._matching)
            this._rebuildGroups();
        if (this._writeId || !this.active)
            return;
        this._writeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, WRITE_MS, () => {
            this._writeId = 0;
            this._write();
            return GLib.SOURCE_REMOVE;
        });
    }

    // État des carrousels, fusionné avec le précédent : un carrousel sans
    // écran (écran débranché, réglage) garde son état d'avant.
    _snapshot() {
        const now = GLib.get_monotonic_time();
        for (const [key, until] of [...this._until]) {
            if (until <= now)
                this._until.delete(key);
        }
        const kept = key => this._until.has(key);
        const focusWin = global.display.focus_window;
        const focusC = focusWin ? this._carousels.of(focusWin) : null;
        if (focusWin)
            this._focused = focusC?.role ?? null;
        for (const role of ROLES) {
            const c = this._carousel(role);
            const index = c.monitorIndex();
            if (index < 0 || !c._order)
                continue;
            const wins = c._order.filter(w => w.get_compositor_private() && c.inRing(w) &&
                this._ext._appKey(w));
            const current = wins.map(w => ({
                key: this._keyOf(w),
                data: {
                    app: this._ext._appKey(w),
                    title: titleHash(w),
                    full: c._fullSet.has(w),
                    fullscreen: w.is_fullscreen(),
                },
            }));
            const list = mergeList(this._lists[role], current, kept);
            const keys = new Set(list.map(e => e.key));
            const groups = (c._twins ?? []).filter(g => g.every(w => wins.includes(w))).map(g => ({
                keys: g.map(w => this._keyOf(w)),
                paths: [...g.paths],
                tree: g.tree,
                focus: this._keyOf(g.focus ?? g[0]),
                full: c._fullSet.has(g),
            }));
            // Groupes attendus, pas encore refaits : gardés tels quels.
            const waiting = this._matching ? this._wanted[role] : [];
            this._groups[role] = mergeGroups([...this._groups[role], ...waiting], groups, keys,
                k => kept(k) || waiting.some(g => g.keys.includes(k)));
            const ws = global.workspace_manager.get_active_workspace();
            const front = c._lastFront?.get(ws);
            const prevFront = this._front[role];
            this._front[role] = prevFront && kept(prevFront) && keys.has(prevFront)
                ? prevFront : front && wins.includes(front) ? this._keyOf(front) : prevFront;
            this._lists[role] = list;
            this._connector[role] = this._ext._monitor(index)?.connector ?? this._connector[role];
        }
        const carousels = {};
        for (const role of ROLES) {
            if (!this._lists[role].length)
                continue;
            carousels[role] = packCarousel(this._connector[role], this._lists[role],
                this._groups[role], this._front[role], this._focused === role);
        }
        return {version: STATE_VERSION, carousels};
    }

    _write() {
        if (!this.active)
            return;
        let text;
        try {
            text = JSON.stringify(this._snapshot());
        } catch (e) {
            console.error(`tillingz: état des carrousels : ${e}\n${e.stack ?? ''}`);
            return;
        }
        if (text !== this._lastText) {
            try {
                GLib.mkdir_with_parents(GLib.path_get_dirname(this._path), 0o700);
                GLib.file_set_contents(this._path, text);
                this._lastText = text;
            } catch (e) {
                if (!this._warned)
                    console.warn(`tillingz: état des carrousels non écrit (${this._path}) : ${e.message}`);
                this._warned = true;
            }
        }
        // Une fenêtre fermée retenue sort de l'état à la fin de son délai.
        if (this._until.size && !this._writeId) {
            const next = Math.min(...this._until.values()) - GLib.get_monotonic_time();
            this._writeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
                Math.max(WRITE_MS, Math.ceil(next / 1000) + 100), () => {
                    this._writeId = 0;
                    this._write();
                    return GLib.SOURCE_REMOVE;
                });
        }
    }
}
