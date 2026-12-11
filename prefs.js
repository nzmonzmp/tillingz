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
    ['ratio-reset', 'Séparateur à 50 %'],
    ['focus-up', 'Focus sur la fenêtre du haut'],
    ['focus-left', 'Focus sur la fenêtre de gauche'],
    ['focus-down', 'Focus sur la fenêtre du bas'],
    ['focus-right', 'Focus sur la fenêtre de droite'],
];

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

        // Ratios mémorisés
        const ratios = new Adw.PreferencesGroup({
            title: 'Ratios mémorisés',
            description: 'Part de la première zone (gauche ou haut), par écran.',
        });
        page.add(ratios);
        const resetAll = new Gtk.Button({label: 'Tout remettre à 50 %', valign: Gtk.Align.CENTER});
        resetAll.connect('clicked', () =>
            settings.set_value('ratios', new GLib.Variant('a{sd}', {})));
        ratios.set_header_suffix(resetAll);

        const rows = [];
        const fillRatios = () => {
            for (const row of rows.splice(0))
                ratios.remove(row);
            const entries = Object.entries(settings.get_value('ratios').deep_unpack());
            if (entries.length === 0)
                entries.push(['Aucun écran réglé', null]);
            for (const [connector, value] of entries) {
                const row = new Adw.ActionRow({
                    title: connector,
                    subtitle: value === null ? '' : `${Math.round(value * 100)} %`,
                });
                rows.push(row);
                ratios.add(row);
            }
        };
        fillRatios();
        const ratiosId = settings.connect('changed::ratios', fillRatios);
        window.connect('close-request', () => settings.disconnect(ratiosId));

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
