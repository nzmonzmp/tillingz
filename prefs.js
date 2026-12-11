// SPDX-FileCopyrightText: 2026 nzmonzmp
// SPDX-License-Identifier: GPL-2.0-or-later

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SHORTCUTS = [
    ['move-up', 'Fenêtre vers la zone du haut'],
    ['move-left', 'Fenêtre vers la zone de gauche'],
    ['move-down', 'Fenêtre vers la zone du bas'],
    ['move-right', 'Fenêtre vers la zone de droite'],
    ['toggle-full', 'Bascule plein écran / demi-zone'],
    ['separator-up', 'Séparateur vers le haut (écran coupé horizontalement)'],
    ['separator-left', 'Séparateur vers la gauche (écran coupé verticalement)'],
    ['separator-down', 'Séparateur vers le bas (écran coupé horizontalement)'],
    ['separator-right', 'Séparateur vers la droite (écran coupé verticalement)'],
    ['ratio-reset', 'Uniformiser les zones de l\'écran'],
    ['split-vertical', 'Couper la zone en gauche / droite'],
    ['split-horizontal', 'Couper la zone en haut / bas'],
    ['unsplit-vertical', 'Retirer le séparateur vertical le plus proche'],
    ['unsplit-horizontal', 'Retirer le séparateur horizontal le plus proche'],
    ['focus-up', 'Focus sur la fenêtre du haut'],
    ['focus-left', 'Focus sur la fenêtre de gauche'],
    ['focus-down', 'Focus sur la fenêtre du bas'],
    ['focus-right', 'Focus sur la fenêtre de droite'],
];

// Écrans branchés, lus comme le fait l'extension sur l'interface D-Bus de
// mutter : connecteur, nom affiché, et orientation réelle (rotation comprise).
function listMonitors() {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(
            'org.gnome.Mutter.DisplayConfig',
            '/org/gnome/Mutter/DisplayConfig',
            'org.gnome.Mutter.DisplayConfig',
            'GetCurrentState',
            null, null, Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    const [, monitors, logical] = conn.call_finish(res).recursiveUnpack();
                    // Rotation de 90° ou 270° (transformations 1, 3, 5, 7).
                    const rotated = new Set();
                    for (const [, , , transform, , specs] of logical) {
                        if (transform % 2 === 1)
                            specs.forEach(spec => rotated.add(spec[0]));
                    }
                    resolve(monitors.map(([spec, modes, props]) => {
                        const current = modes.find(mode => mode[6]['is-current']);
                        let landscape = null;
                        if (current) {
                            landscape = current[1] >= current[2];
                            if (rotated.has(spec[0]))
                                landscape = !landscape;
                        }
                        return {
                            connector: spec[0],
                            name: props['display-name'] ?? '',
                            landscape,
                        };
                    }));
                } catch (e) {
                    reject(e);
                }
            });
    });
}

export default class TillingzPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;

        const page = new Adw.PreferencesPage({title: 'tillingz', icon_name: 'view-grid-symbolic'});
        window.add(page);

        // Séparateurs et espace
        const layout = new Adw.PreferencesGroup({title: 'Disposition'});
        page.add(layout);

        const step = new Adw.SpinRow({
            title: 'Pas du séparateur',
            subtitle: 'Fraction de l\'écran déplacée à chaque pression',
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 0.01, upper: 0.25, step_increment: 0.01}),
        });
        settings.bind('step', step, 'value', Gio.SettingsBindFlags.DEFAULT);
        layout.add(step);

        const gap = new Adw.SpinRow({
            title: 'Espace entre les fenêtres',
            subtitle: 'En pixels',
            adjustment: new Gtk.Adjustment({lower: 0, upper: 64, step_increment: 1}),
        });
        settings.bind('gap', gap, 'value', Gio.SettingsBindFlags.DEFAULT);
        layout.add(gap);

        // Limites du séparateur, affichées en pour cent.
        for (const [cut, title] of [
            ['vertical', 'Limite du séparateur gauche / droite'],
            ['horizontal', 'Limite du séparateur haut / bas'],
        ]) {
            const key = `ratio-limit-${cut}`;
            const row = new Adw.SpinRow({
                title,
                subtitle: 'Taille minimale de chaque zone, en % de l\'écran',
                adjustment: new Gtk.Adjustment({lower: 5, upper: 45, step_increment: 1}),
            });
            row.value = Math.round(settings.get_double(key) * 100);
            row.connect('notify::value', () =>
                settings.set_double(key, row.value / 100));
            layout.add(row);
        }

        // Coupure de chaque écran
        const cuts = new Adw.PreferencesGroup({
            title: 'Coupure des écrans',
            description: 'Sens du séparateur de chaque écran. Automatique : gauche / droite pour un écran paysage, haut / bas pour un écran portrait.',
        });
        page.add(cuts);
        const cutRows = [];
        const fillCuts = monitors => {
            for (const row of cutRows.splice(0))
                cuts.remove(row);
            const overrides = settings.get_value('orientation-overrides').deep_unpack();
            // Écrans branchés, puis écrans réglés mais absents.
            const list = [...monitors];
            for (const connector of Object.keys(overrides)) {
                if (!list.some(m => m.connector === connector))
                    list.push({connector, name: 'Non branché', landscape: null});
            }
            if (list.length === 0) {
                const row = new Adw.ActionRow({title: 'Aucun écran trouvé'});
                cutRows.push(row);
                cuts.add(row);
                return;
            }
            for (const m of list) {
                const auto = m.landscape === null
                    ? 'Automatique'
                    : `Automatique (${m.landscape ? 'gauche / droite' : 'haut / bas'})`;
                const values = [null, 'vertical', 'horizontal'];
                const row = new Adw.ComboRow({
                    title: m.connector,
                    subtitle: m.name,
                    model: Gtk.StringList.new([auto, 'Gauche / droite', 'Haut / bas']),
                    selected: Math.max(0, values.indexOf(overrides[m.connector] ?? null)),
                });
                row.connect('notify::selected', () => {
                    const current = settings.get_value('orientation-overrides').deep_unpack();
                    const value = values[row.selected];
                    if (value)
                        current[m.connector] = value;
                    else
                        delete current[m.connector];
                    settings.set_value('orientation-overrides',
                        new GLib.Variant('a{ss}', current));
                });
                cutRows.push(row);
                cuts.add(row);
            }
        };
        fillCuts([]);
        listMonitors().then(fillCuts).catch(e => console.warn(`tillingz: écrans introuvables : ${e.message}`));

        // Mémoire des fenêtres
        const memory = new Adw.PreferencesGroup({
            title: 'Mémoire des fenêtres',
            description: 'Une nouvelle fenêtre (terminal, Firefox…) reprend la zone où son application était rangée, même après une reconnexion.',
        });
        page.add(memory);
        const remember = new Adw.SwitchRow({title: 'Ranger les nouvelles fenêtres'});
        settings.bind('remember-windows', remember, 'active', Gio.SettingsBindFlags.DEFAULT);
        memory.add(remember);
        const forgetRow = new Adw.ActionRow({title: 'Zones mémorisées'});
        const forget = new Gtk.Button({label: 'Tout oublier', valign: Gtk.Align.CENTER});
        forget.connect('clicked', () => settings.set_string('window-memory', '{}'));
        forgetRow.add_suffix(forget);
        memory.add(forgetRow);
        const fillMemory = () => {
            let n = 0;
            try {
                n = Object.keys(JSON.parse(settings.get_string('window-memory'))).length;
            } catch {}
            forgetRow.subtitle = n === 0 ? 'Aucune application' : `${n} application${n > 1 ? 's' : ''}`;
            forget.sensitive = n > 0;
        };
        fillMemory();
        const memoryId = settings.connect('changed::window-memory', fillMemory);
        window.connect('close-request', () => settings.disconnect(memoryId));

        // Dispositions mémorisées
        const layoutsGroup = new Adw.PreferencesGroup({
            title: 'Dispositions mémorisées',
            description: 'Zones et séparateurs de chaque écran.',
        });
        page.add(layoutsGroup);
        const resetAll = new Gtk.Button({label: 'Tout réinitialiser', valign: Gtk.Align.CENTER});
        resetAll.connect('clicked', () => {
            settings.set_value('ratios', new GLib.Variant('a{sd}', {}));
            settings.set_string('layouts', '{}');
        });
        layoutsGroup.set_header_suffix(resetAll);

        const layoutRows = [];
        const describe = tree => {
            let zones = 0;
            const ratios = [];
            const walk = (n, depth) => {
                if (!n || !n.split) {
                    zones++;
                    return;
                }
                if (depth === 0)
                    ratios.push(`${n.split === 'v' ? 'gauche / droite' : 'haut / bas'} à ${Math.round(n.ratio * 100)} %`);
                walk(n.a, depth + 1);
                walk(n.b, depth + 1);
            };
            walk(tree, 0);
            return `${zones} zone${zones > 1 ? 's' : ''}${ratios.length ? `, coupure ${ratios[0]}` : ''}`;
        };
        const fillLayouts = () => {
            for (const row of layoutRows.splice(0))
                layoutsGroup.remove(row);
            let layouts = {};
            try {
                layouts = JSON.parse(settings.get_string('layouts')) ?? {};
            } catch {}
            const entries = Object.entries(layouts);
            if (entries.length === 0)
                entries.push(['Disposition par défaut sur tous les écrans', null]);
            for (const [connector, tree] of entries) {
                const row = new Adw.ActionRow({
                    title: connector,
                    subtitle: tree === null ? '' : describe(tree),
                });
                if (tree !== null) {
                    const reset = new Gtk.Button({
                        icon_name: 'edit-undo-symbolic',
                        tooltip_text: 'Revenir à la disposition par défaut',
                        valign: Gtk.Align.CENTER,
                        css_classes: ['flat'],
                    });
                    reset.connect('clicked', () => {
                        const current = JSON.parse(settings.get_string('layouts'));
                        delete current[connector];
                        settings.set_string('layouts', JSON.stringify(current));
                        const ratios = settings.get_value('ratios').deep_unpack();
                        delete ratios[connector];
                        settings.set_value('ratios', new GLib.Variant('a{sd}', ratios));
                    });
                    row.add_suffix(reset);
                }
                layoutRows.push(row);
                layoutsGroup.add(row);
            }
        };
        fillLayouts();
        const layoutsId = settings.connect('changed::layouts', fillLayouts);
        window.connect('close-request', () => settings.disconnect(layoutsId));

        // Raccourcis (texte libre, plusieurs séparés par des virgules)
        const keys = new Adw.PreferencesGroup({
            title: 'Raccourcis',
            description: 'Format GTK, séparés par des virgules. Exemple : &lt;Super&gt;o, &lt;Super&gt;Up',
        });
        page.add(keys);
        for (const [key, label] of SHORTCUTS) {
            const row = new Adw.EntryRow({
                title: label,
                text: settings.get_strv(key).join(', '),
                show_apply_button: true,
            });
            row.connect('apply', () => {
                const accels = row.text.split(',').map(s => s.trim()).filter(Boolean);
                if (accels.every(a => Gtk.accelerator_parse(a)[0]))
                    settings.set_strv(key, accels);
                else
                    row.text = settings.get_strv(key).join(', ');
            });
            keys.add(row);
        }
    }
}
