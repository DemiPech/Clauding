# Grooves — carnet de rythmes pour batterie

Une app Android pour écrire, écouter, travailler et garder des grooves, dans l'esprit de
[Groove Scribe](https://www.mikeslessons.com/groove) mais pensée pour le doigt. Elle
fonctionne hors ligne et ne demande aucune permission.

## Installer sur le téléphone

1. Ouvrir la release `groove-apk-latest` du dépôt.
2. Télécharger `groove.apk` et l'ouvrir (Android demande d'autoriser l'installation la
   première fois).

Chaque push qui touche `groove/` relance les tests, recompile l'APK (workflow `APK Grooves`)
et remplace le fichier de la release. La clé de signature est versionnée : une mise à jour
s'installe par-dessus l'ancienne et garde les grooves.

## Écrire

- **Toucher** une case pose la frappe choisie dans la barre du bas ; retoucher l'efface.
- **Glisser** le long d'une piste peint ou efface plusieurs cases.
- **Appui long** sur une case : choisir une autre frappe pour elle seule.
- **Toucher le nom d'une piste** : remplir, décaler, vider, régler le volume, couper le son.
- **+** recopie la mesure affichée ; toucher la mesure active ouvre ses actions.
- **Pistes** affiche les toms et le doigté.

## Travailler

Métronome (temps, croches, doubles, clic décalé, clic seul), décompte, boucle sur une
mesure, accélération progressive, mesures muettes, swing, tempo tapé.

## Garder et partager

- **Mes grooves** : recherche, tags, favoris, tri, écoute sans ouvrir. Le travail en cours
  survit à la fermeture de l'app même sans être enregistré.
- Sauvegarde et restauration de toute la bibliothèque dans un fichier.
- Import d'un lien Groove Scribe, collé ou partagé vers l'app ; export en lien, PDF, image, MIDI.

## Code

WebView et JavaScript sans dépendance, dans `app/src/main/assets/www/js` :

| Fichier | Rôle |
| --- | --- |
| `model.js` | le groove et ses transformations |
| `gs-url.js` | liens Groove Scribe |
| `notation.js` | gravure de la partition en SVG |
| `timing.js`, `player.js` | déroulement et lecture |
| `sounds.js`, `kit.js` | sons de batterie |
| `midi.js`, `store.js`, `bridge.js` | MIDI, fichiers, Android |
| `ui/` | écrans |

Le code est original ; seul le format des liens vient de Groove Scribe. Les glyphes de la
partition sont extraits de la police Bravura (SIL OFL 1.1, `www/OFL.txt`) par
`tools/extract_glyphs.py`.

La batterie vient de [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums)
(Versilian Studios, CC0), jouée par Austin McMahon. `tools/build_kit.py` choisit les prises,
mélange les micros et règle les niveaux. Tom médium, tom grave et stacker sont dérivés
d'autres éléments du kit, qui n'en a pas.

```bash
cd tests && npm ci && npm test
```
