#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 nzmonzmp
# SPDX-License-Identifier: GPL-2.0-or-later
# Installe tillingz (lien symbolique de développement) et libère les raccourcis
# GNOME qui entrent en conflit. Les valeurs d'origine sont ajoutées à
# ~/.config/tillingz/gsettings-backup (jamais écrasées) pour uninstall.sh.
#
# N'active PAS l'extension : sous Wayland, il faut d'abord se déconnecter puis
# se reconnecter, puis lancer « gnome-extensions enable tillingz@nzmonzmp.github.io ».
set -euo pipefail

UUID="tillingz@nzmonzmp.github.io"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
BACKUP_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/tillingz"
BACKUP="$BACKUP_DIR/gsettings-backup"

mkdir -p "$BACKUP_DIR"
touch "$BACKUP"

# Une ligne par réglage : « schéma clé valeur ». Les lignes « @extension uuid
# enabled » notent les extensions désactivées par ce script.
backed_up() { grep -q "^$1 $2 " "$BACKUP"; }

backup() {
    local schema="$1" key="$2"
    if ! backed_up "$schema" "$key"; then
        printf '%s %s %s\n' "$schema" "$key" "$(gsettings get "$schema" "$key")" >> "$BACKUP"
    fi
}

# Retire le raccourci $3 de la clé $1 $2, en gardant les autres.
remove_binding() {
    local schema="$1" key="$2" binding="$3" current new
    gsettings list-keys "$schema" 2>/dev/null | grep -qx "$key" || return 0
    current="$(gsettings get "$schema" "$key")"
    new="$(python3 - "$current" "$binding" <<'EOF'
import sys, ast
value, binding = sys.argv[1], sys.argv[2].lower()
if value.startswith('@as '):
    value = value[4:]
items = ast.literal_eval(value)
kept = [i for i in items if i.lower() != binding]
if len(kept) == len(items):
    sys.exit(1)
print('[' + ', '.join(repr(i) for i in kept) + ']')
EOF
)" || return 0
    backup "$schema" "$key"
    gsettings set "$schema" "$key" "$new"
    echo "  $schema $key : $current → $new"
}

echo "• Compilation du schéma"
glib-compile-schemas "$SRC/schemas"

echo "• Lien $DEST → $SRC"
mkdir -p "$(dirname "$DEST")"
if [ -e "$DEST" ] && [ ! -L "$DEST" ]; then
    echo "  $DEST existe déjà et n'est pas un lien : abandon." >&2
    exit 1
fi
ln -sfn "$SRC" "$DEST"

echo "• Extension tiling-assistant"
TA="tiling-assistant@ubuntu.com"
ta_enabled() {
    gnome-extensions list --enabled 2>/dev/null | grep -qx "$TA" && return 0
    gsettings get org.gnome.shell enabled-extensions | grep -q "'$TA'" &&
        ! gsettings get org.gnome.shell disabled-extensions | grep -q "'$TA'"
}
if ta_enabled; then
    grep -q "^@extension $TA " "$BACKUP" || echo "@extension $TA enabled" >> "$BACKUP"
    gnome-extensions disable "$TA"
    echo "  désactivée"
    # À sa désactivation, tiling-assistant rend leurs raccourcis à mutter :
    # on attend qu'il l'ait fait avant de les relire.
    sleep 2
else
    echo "  déjà inactive"
fi

echo "• Raccourcis GNOME en conflit"
remove_binding org.gnome.settings-daemon.plugins.media-keys screensaver '<Super>l'
remove_binding org.gnome.mutter.wayland.keybindings restore-shortcuts '<Super>Escape'
remove_binding org.gnome.shell.keybindings toggle-message-tray '<Super>m'
remove_binding org.gnome.settings-daemon.plugins.media-keys rotate-video-lock-static '<Super>o'
remove_binding org.gnome.desktop.wm.keybindings maximize '<Super>Up'
remove_binding org.gnome.desktop.wm.keybindings unmaximize '<Super>Down'
remove_binding org.gnome.mutter.keybindings toggle-tiled-left '<Super>Left'
remove_binding org.gnome.mutter.keybindings toggle-tiled-right '<Super>Right'
remove_binding org.gnome.desktop.wm.keybindings switch-to-workspace-left '<Super><Alt>Left'
remove_binding org.gnome.desktop.wm.keybindings switch-to-workspace-right '<Super><Alt>Right'
remove_binding org.gnome.shell.keybindings shift-overview-up '<Super><Alt>Up'
remove_binding org.gnome.shell.keybindings shift-overview-down '<Super><Alt>Down'
remove_binding org.gnome.mutter.keybindings switch-monitor '<Super>p'
# Super+Tab / Super+Maj+Tab font tourner le carrousel (carousel-next / -previous) ;
# le changement d'application garde Alt+Tab s'il l'a.
remove_binding org.gnome.desktop.wm.keybindings switch-applications '<Super>Tab'
remove_binding org.gnome.desktop.wm.keybindings switch-applications-backward '<Shift><Super>Tab'
remove_binding org.gnome.desktop.wm.keybindings switch-applications-backward '<Super><Shift>Tab'

# Le verrouillage doit garder un raccourci.
if [ "$(gsettings get org.gnome.settings-daemon.plugins.media-keys screensaver)" = "@as []" ]; then
    gsettings set org.gnome.settings-daemon.plugins.media-keys screensaver "['<Super>Escape']"
fi

echo
echo "Sauvegarde : $BACKUP"
if [ "$(gsettings get org.gnome.shell disable-user-extensions)" = "true" ]; then
    echo
    echo "ATTENTION : les extensions utilisateur sont désactivées globalement"
    echo "(org.gnome.shell disable-user-extensions = true) : tillingz ne"
    echo "démarrera pas. Pour les réautoriser :"
    echo "  gsettings set org.gnome.shell disable-user-extensions false"
fi
echo "Il reste à se déconnecter, se reconnecter, puis :"
echo "  gnome-extensions enable $UUID"
