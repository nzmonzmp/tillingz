#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 nzmonzmp
# SPDX-License-Identifier: GPL-2.0-or-later
# Désactive et retire tillingz, puis restaure les réglages GNOME notés dans
# ~/.config/tillingz/gsettings-backup (y compris ceux modifiés à la main avant
# install.sh) et réactive les extensions désactivées par install.sh.
set -euo pipefail

UUID="tillingz@nzmonzmp.github.io"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
BACKUP="${XDG_CONFIG_HOME:-$HOME/.config}/tillingz/gsettings-backup"

echo "• Désactivation de $UUID"
gnome-extensions disable "$UUID" 2>/dev/null || true

if [ -f "$BACKUP" ]; then
    echo "• Restauration des réglages"
    extensions=()
    while read -r schema key value; do
        [ -z "${schema:-}" ] && continue
        if [ "$schema" = "@extension" ]; then
            extensions+=("$key")
            continue
        fi
        gsettings set "$schema" "$key" "$value"
        echo "  $schema $key = $value"
    done < "$BACKUP"

    # Après les réglages : tiling-assistant relit les raccourcis de mutter à
    # son activation.
    for ext in "${extensions[@]}"; do
        gnome-extensions enable "$ext" && echo "  extension $ext réactivée"
    done

    mv "$BACKUP" "$BACKUP.restored-$(date +%Y%m%d-%H%M%S)"
else
    echo "• Pas de sauvegarde trouvée ($BACKUP) : rien à restaurer"
fi

if [ -L "$DEST" ]; then
    rm "$DEST"
    echo "• Lien $DEST retiré"
elif [ -e "$DEST" ]; then
    echo "• $DEST n'est pas un lien : laissé en place" >&2
fi
