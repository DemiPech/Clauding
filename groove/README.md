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
- **Générer** propose une grosse caisse dans le style choisi (rock, métal, thrash, metalcore,
  hardcore, djent, death), accordée à la caisse claire, aux crashs et au tempo. Le curseur
  aéré / dense étoffe ou allège le motif proposé. En djent, la « boucle parfaite » se décale
  contre la mesure et retombe sur le 1 à la fin du groove.

## Travailler

Métronome (temps, croches, doubles, clic décalé, clic seul), décompte, boucle sur une
mesure, accélération progressive, mesures muettes, swing, tempo tapé.

## Garder et partager

- **Mes grooves** : recherche, tags, favoris, tri, écoute sans ouvrir. Le travail en cours
  survit à la fermeture de l'app même sans être enregistré.
- Sauvegarde et restauration de toute la bibliothèque dans un fichier.
- Import d'un lien Groove Scribe, collé ou partagé vers l'app ; export en lien, PDF, image, MIDI.

## Sur ordinateur

La même app dans un navigateur : <https://demipech.github.io/Clauding/>. Elle s'installe depuis
Chrome ou Edge et marche hors ligne. Raccourcis clavier dans le menu ⋯ ; clic droit sur une
case pour choisir la frappe.

Les grooves restent dans le navigateur, à part de ceux du téléphone : pour les passer de l'un
à l'autre, sauvegarder la bibliothèque dans un fichier et la restaurer.

Le workflow publie le site sur la branche `gh-pages`, fabriquée par `tools/build_site.mjs` ;
rien ne s'y modifie à la main. Dans *Settings > Pages* : *Deploy from a branch*, `gh-pages`, `/ (root)`.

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

Deux kits au choix (menu ⋯, Sons de batterie), assemblés par `tools/build_kit.py` :

- **Acoustique** : [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums),
  Versilian Studios, joué par Austin McMahon (CC0).
- **Métal** : d'après [MuldjordKit](https://github.com/sfzinstruments/DrumGizmo.MuldjordKit),
  Lars Muldjord ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), mixé pour l'app.
  Deux grosses caisses alternées, china à la place du stacker. Le cross-stick, le charley au
  pied et la cloche viennent du kit acoustique.

```bash
cd tests && npm ci && npm test
```
