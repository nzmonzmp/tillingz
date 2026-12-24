# tillingz

Extension GNOME Shell de pavage des fenêtres par zones et séparateurs (GNOME 46, module ESM,
GPL-2.0-or-later ; documents en CC-BY-SA-4.0). Pas de test automatisé ni de lint dans le dépôt.

- **`extension.js`** (zones, séparateurs, déplacement, mémoire des fenêtres, souris) : avant d'y
  toucher, lire `DESIGN.md` (§2 le fonctionnement voulu, §4 l'implémentation). La méthode pour
  l'essayer sans toucher à la session est en §4, « Tester sans casser la session ».
- **`prefs.js`** (fenêtre de préférences, libadwaita) : lire la section « Préférences » de `README.md`.
- **`schemas/org.gnome.shell.extensions.tillingz.gschema.xml`** (réglages et raccourcis) : une clé
  ajoutée ou renommée se reporte dans `README.md` (raccourcis, préférences) et `DESIGN.md` §3. Le
  schéma est recompilé par `install.sh` ; `schemas/gschemas.compiled` n'est pas commité.
- **`install.sh`, `uninstall.sh`** (lien de l'extension, raccourcis GNOME libérés, sauvegarde et
  restauration dans `~/.config/tillingz/gsettings-backup`) : lire « Ce que change install.sh » dans
  `README.md` ; un réglage ajouté à l'un l'est à l'autre et à ce tableau.
- **`metadata.json`** : les versions de GNOME Shell déclarées doivent suivre la « Compatibilité » du
  `README.md`.
- **Doc** : `README.md` (usage) et `DESIGN.md` (conception) avancent dans le même commit que le code.

Pièges
- Sous Wayland, désactiver puis réactiver l'extension ne recharge pas son code : il faut une nouvelle
  session ou le GNOME Shell sans écran de `DESIGN.md` §4. Ne pas recharger dans la session en cours.
- `install.sh` change des réglages GNOME de l'utilisateur ; ne le lancer que pour l'essayer vraiment,
  et jamais en dehors d'une session GNOME.
