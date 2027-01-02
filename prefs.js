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
    ['toggle-full', 'Bascule plein écran / position précédente'],
    ['separator-up', 'Séparateur vers le haut (écran coupé horizontalement)'],
    ['separator-left', 'Séparateur vers la gauche (écran coupé verticalement)'],
    ['separator-down', 'Séparateur vers le bas (écran coupé horizontalement)'],
    ['separator-right', 'Séparateur vers la droite (écran coupé verticalement)'],
    ['ratio-reset', 'Uniformiser les zones de l\'écran'],
    ['show-grid', 'Afficher la grille (tant que Super est enfoncé)'],
    ['split-vertical', 'Couper la zone en gauche / droite'],
    ['split-horizontal', 'Couper la zone en haut / bas'],
    ['unsplit-vertical', 'Retirer le séparateur vertical le plus proche'],
    ['unsplit-horizontal', 'Retirer le séparateur horizontal le plus proche'],
    ['zone-swap-up', 'Échanger avec la zone du haut (groupe d\'un carrousel ; ailleurs, vers la zone)'],
    ['zone-swap-left', 'Échanger avec la zone de gauche (groupe d\'un carrousel ; ailleurs, vers la zone)'],
    ['zone-swap-down', 'Échanger avec la zone du bas (groupe d\'un carrousel ; ailleurs, vers la zone)'],
    ['zone-swap-right', 'Échanger avec la zone de droite (groupe d\'un carrousel ; ailleurs, vers la zone)'],
    ['focus-up', 'Focus sur la fenêtre du haut'],
    ['focus-left', 'Focus sur la fenêtre de gauche'],
    ['focus-down', 'Focus sur la fenêtre du bas'],
    ['focus-right', 'Focus sur la fenêtre de droite'],
    ['focus-monitor-next', 'Focus sur l\'écran suivant (de gauche à droite, en boucle)'],
    ['focus-monitor-previous', 'Focus sur l\'écran précédent'],
    ['carousel-toggle', 'Activer / couper le carrousel'],
    ['carousel-next', 'Focus : la suivante de l\'espace, puis le carrousel tourne (sur un écran à zones : la zone suivante)'],
    ['carousel-previous', 'Focus : la précédente de l\'espace, puis le carrousel tourne (sur un écran à zones : la zone précédente)'],
    ['carousel-swap-previous', 'Carrousel : la fenêtre de devant remonte (en plus de Super+P)'],
    ['carousel-swap-next', 'Carrousel : la fenêtre de devant descend (en plus de Super+Maj+P)'],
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
        const lines = new Adw.SwitchRow({
            title: 'Afficher les séparateurs',
            subtitle: 'Ligne violette quand un séparateur bouge, grille tenue avec Super',
        });
        settings.bind('show-separators', lines, 'active', Gio.SettingsBindFlags.DEFAULT);
        layout.add(gap);
        layout.add(lines);
        for (const [key, title, share] of [
            ['focus-width', 'Largeur de la zone active', '0,6'],
            ['focus-height', 'Hauteur de la zone active', '0,7'],
        ]) {
            const row = new Adw.SpinRow({
                title,
                subtitle: `Part prise par la zone de la fenêtre active, en direct au changement de focus (${share} par défaut ; 0 : coupé, coupures réglées à la main ; écrans à zones et groupes du carrousel)`,
                digits: 2,
                adjustment: new Gtk.Adjustment({lower: 0, upper: 0.95, step_increment: 0.05}),
            });
            settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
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
        // Carrousel
        const carousel = new Adw.PreferencesGroup({
            title: 'Carrousel',
            description: 'Sur un écran paysage : une fenêtre devant, de la largeur de l\'écran portrait, et les autres en arrière-plan sur un cercle en perspective. Super+O / Super+L font tourner le cercle, Super+J bascule plein écran ↔ cercle.',
        });
        const carouselOn = new Adw.SwitchRow({title: 'Carrousel actif'});
        settings.bind('carousel-enabled', carouselOn, 'active', Gio.SettingsBindFlags.DEFAULT);
        carousel.add(carouselOn);
        const frontHeight = new Adw.SpinRow({
            title: 'Hauteur de la fenêtre de devant',
            subtitle: 'Part de la hauteur de l\'écran ; au-dessus, le fond du cercle',
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 0.3, upper: 1, step_increment: 0.05}),
        });
        settings.bind('carousel-front-height', frontHeight, 'value', Gio.SettingsBindFlags.DEFAULT);
        carousel.add(frontHeight);
        const frontScale = new Adw.SpinRow({
            title: 'Agrandissement de la fenêtre de devant',
            subtitle: 'En largeur et en hauteur (1,4 : 40 % de plus), borné pour que les voisines restent visibles à moitié au-dessus',
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 1, upper: 2, step_increment: 0.05}),
        });
        settings.bind('carousel-front-scale', frontScale, 'value', Gio.SettingsBindFlags.DEFAULT);
        carousel.add(frontScale);
        const pointerFollows = new Adw.SwitchRow({
            title: 'Le pointeur suit la fenêtre active',
            subtitle: 'Il saute au centre de la fenêtre qui passe devant, pour que la molette agisse sur elle',
        });
        settings.bind('carousel-pointer-follows', pointerFollows, 'active', Gio.SettingsBindFlags.DEFAULT);
        carousel.add(pointerFollows);
        const neighborWidth = new Adw.SpinRow({
            title: 'Largeur des deux voisines',
            subtitle: 'Part de la largeur de l\'écran (au moins un tiers) ; la moitié de leur hauteur dépasse au-dessus de la fenêtre de devant',
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 0.34, upper: 0.5, step_increment: 0.02}),
        });
        settings.bind('carousel-neighbor-width', neighborWidth, 'value', Gio.SettingsBindFlags.DEFAULT);
        carousel.add(neighborWidth);
        const layoutsRow = new Adw.ActionRow({
            title: 'Découpages des groupes de 2 à 4 fenêtres',
            subtitle: 'Paysage : 70 / 30 ; 60 / 40, la droite 50 / 50 ; 70 / 30, la gauche 70 / 30, la droite 50 / 50. Portrait, bandeaux : 50 / 50 ; 50 / 25 / 25 ; quatre quarts. Un séparateur déplacé est retenu ; la fenêtre active n\'y grandit pas (clé shared-layouts)',
        });
        const layoutsReset = new Gtk.Button({label: 'Rétablir', valign: Gtk.Align.CENTER});
        layoutsReset.connect('clicked', () => settings.reset('shared-layouts'));
        layoutsRow.add_suffix(layoutsReset);
        carousel.add(layoutsRow);
        const preferRows = new Adw.SwitchRow({
            title: 'Espace partagé : grandes largeurs',
            subtitle: 'Sans découpage (plus de quatre fenêtres, ou fenêtres qui n\'y tiennent pas) : deux fenêtres d\'un groupe l\'une au-dessus de l\'autre ; trois et plus, la principale à gauche et les autres empilées à droite',
        });
        settings.bind('prefer-rows', preferRows, 'active', Gio.SettingsBindFlags.DEFAULT);
        carousel.add(preferRows);
        const rowsMin = new Adw.SpinRow({
            title: 'Hauteur minimale d\'un bandeau (px)',
            subtitle: 'En dessous, des colonnes',
            adjustment: new Gtk.Adjustment({lower: 50, upper: 4000, step_increment: 10}),
        });
        settings.bind('prefer-rows-min-height', rowsMin, 'value', Gio.SettingsBindFlags.DEFAULT);
        carousel.add(rowsMin);
        const restore = new Adw.SwitchRow({
            title: 'Rouvrir les fenêtres des carrousels à l\'ouverture de la session',
            subtitle: 'Relance chaque application une fois, puis remet ses fenêtres à leur place. Seule l\'application est relancée, pas le contenu des fenêtres. État dans ~/.local/state/tillingz/etat.json',
        });
        settings.bind('carousel-restore', restore, 'active', Gio.SettingsBindFlags.DEFAULT);
        carousel.add(restore);
        const restoreExclude = new Adw.EntryRow({
            title: 'Jamais relancées (id d\'application ou programme, séparés par des virgules)',
            show_apply_button: true,
            text: settings.get_strv('carousel-restore-exclude').join(', '),
        });
        restoreExclude.connect('apply', () => settings.set_strv('carousel-restore-exclude',
            restoreExclude.text.split(',').map(x => x.trim()).filter(Boolean)));
        carousel.add(restoreExclude);
        let carouselMonitor = null;
        const fillCarouselMonitor = monitors => {
            if (carouselMonitor)
                carousel.remove(carouselMonitor);
            const current = settings.get_string('carousel-monitor');
            const values = ['', ...monitors.map(m => m.connector)];
            if (current && !values.includes(current))
                values.push(current);
            carouselMonitor = new Adw.ComboRow({
                title: 'Écran du carrousel',
                subtitle: 'Les autres écrans gardent leurs zones. Un écran absent coupe le carrousel.',
                model: Gtk.StringList.new(values.map(v => v === ''
                    ? 'Automatique (écran paysage le plus à gauche)'
                    : v)),
                selected: Math.max(0, values.indexOf(current)),
            });
            carouselMonitor.connect('notify::selected', () =>
                settings.set_string('carousel-monitor', values[carouselMonitor.selected] ?? ''));
            carousel.add(carouselMonitor);
        };
        page.add(carousel);

        // Carrousel vertical (écran portrait)
        const vertical = new Adw.PreferencesGroup({
            title: 'Carrousel vertical',
            description: 'Sur un écran portrait, avec le carrousel actif : la fenêtre de devant sur toute la largeur, au milieu, et les autres en miniatures au-dessus (les précédentes) et au-dessous (les suivantes). Mêmes raccourcis.',
        });
        const verticalHeight = new Adw.SpinRow({
            title: 'Hauteur de la fenêtre de devant',
            subtitle: 'Part de la hauteur de l\'écran ; au-dessus et au-dessous, les miniatures',
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 0.3, upper: 0.9, step_increment: 0.05}),
        });
        settings.bind('carousel-vertical-front-height', verticalHeight, 'value', Gio.SettingsBindFlags.DEFAULT);
        vertical.add(verticalHeight);
        const verticalVanish = new Adw.SpinRow({
            title: 'Décalage du point de fuite',
            subtitle: 'Vers la droite, en part de la largeur de l\'écran (0 : au milieu ; négatif : vers la gauche)',
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: -0.5, upper: 0.5, step_increment: 0.05}),
        });
        settings.bind('carousel-vertical-vanish', verticalVanish, 'value', Gio.SettingsBindFlags.DEFAULT);
        vertical.add(verticalVanish);
        let verticalMonitor = null;
        const fillVerticalMonitor = monitors => {
            if (verticalMonitor)
                vertical.remove(verticalMonitor);
            const current = settings.get_string('carousel-vertical-monitor');
            const values = ['', ...monitors.map(m => m.connector)];
            if (current && !values.includes(current))
                values.push(current);
            verticalMonitor = new Adw.ComboRow({
                title: 'Écran du carrousel vertical',
                subtitle: 'Aucun : cet écran garde ses zones. Un écran absent, ou celui du carrousel, n\'a pas de carrousel vertical.',
                model: Gtk.StringList.new(values.map(v => v === '' ? 'Aucun' : v)),
                selected: Math.max(0, values.indexOf(current)),
            });
            verticalMonitor.connect('notify::selected', () =>
                settings.set_string('carousel-vertical-monitor', values[verticalMonitor.selected] ?? ''));
            vertical.add(verticalMonitor);
        };
        page.add(vertical);

        fillCuts([]);
        fillCarouselMonitor([]);
        fillVerticalMonitor([]);
        listMonitors().then(monitors => {
            fillCuts(monitors);
            fillCarouselMonitor(monitors);
            fillVerticalMonitor(monitors);
        }).catch(e => console.warn(`tillingz: écrans introuvables : ${e.message}`));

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

        // Règles de placement
        const rulesGroup = new Adw.PreferencesGroup({
            title: 'Règles de placement',
            description: 'Liste JSON, essayée avant la mémoire des fenêtres, pour chaque fenêtre qui s\'ouvre : [{"app": "terminator", "title": "^Orgue$", "target": "carousel"}, {"app": "firefox_firefox", "target": "DP-1/a"}]. target : carousel, ou CONNECTEUR/zone (a, b, ab…, full). Elles ne valent qu\'au début de la session ; la première fenêtre d\'une application prend la règle sans titre (limite : avec une session Firefox restaurée, une fenêtre restaurée sur Google Agenda peut suivre la règle à titre).',
        });
        page.add(rulesGroup);
        const rules = new Adw.EntryRow({
            title: 'Règles (JSON)',
            text: settings.get_string('placement-rules'),
            show_apply_button: true,
        });
        rules.connect('apply', () => {
            try {
                if (!Array.isArray(JSON.parse(rules.text)))
                    throw new Error('une liste est attendue');
                settings.set_string('placement-rules', rules.text);
                rules.remove_css_class('error');
            } catch {
                rules.add_css_class('error');
            }
        });
        rulesGroup.add(rules);

        // Dispositions mémorisées
        const layoutsGroup = new Adw.PreferencesGroup({
            title: 'Dispositions mémorisées',
            description: 'Zones et séparateurs de chaque écran, sur chaque espace de travail.',
        });
        page.add(layoutsGroup);
        const resetAll = new Gtk.Button({label: 'Tout réinitialiser', valign: Gtk.Align.CENTER});
        resetAll.connect('clicked', () => {
            settings.set_value('ratios', new GLib.Variant('a{sd}', {}));
            settings.set_string('layouts', '[]');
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
        // Une disposition par espace de travail ; l'ancien format (un seul
        // objet connecteur → arbre) vaut pour tous les espaces.
        const readLayouts = () => {
            try {
                const l = JSON.parse(settings.get_string('layouts'));
                if (Array.isArray(l))
                    return l.map(v => v && typeof v === 'object' && !Array.isArray(v) ? v : {});
                if (l && typeof l === 'object')
                    return [l];
            } catch {}
            return [];
        };
        const fillLayouts = () => {
            for (const row of layoutRows.splice(0))
                layoutsGroup.remove(row);
            const entries = [];
            readLayouts().forEach((l, ws) => {
                for (const [connector, tree] of Object.entries(l))
                    entries.push({ws, connector, tree});
            });
            if (entries.length === 0)
                entries.push({title: 'Disposition par défaut partout', tree: null});
            for (const {ws, connector, tree, title} of entries) {
                const row = new Adw.ActionRow({
                    title: title ?? `Espace ${ws + 1} · ${connector}`,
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
                        const current = readLayouts();
                        if (current[ws])
                            delete current[ws][connector];
                        settings.set_string('layouts', JSON.stringify(current));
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
