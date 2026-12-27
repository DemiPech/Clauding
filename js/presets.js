/** Modeles de depart, ecrits pour l'app. Une mesure = [charley, caisse, grosse caisse, extras]. */
import { LANES, blankMeasure, laneUsed, newGroove } from './model.js';

const preset = (title, tags, fields, ...measures) => ({ title, tags, fields, measures });

export const PRESETS = [
  preset('Rock de base', ['Rock'], { tempo: 90, div: 8 }, ['xxxxxxxx', '--o---o-', 'o---o---']),
  preset('Rock, grosse caisse syncopée', ['Rock'], { tempo: 100 }, ['x-x-x-x-x-x-x-x-', '----O-------O---', 'o------oo-o-----']),
  preset('Rock ouvert en noires', ['Rock'], { tempo: 132, div: 8 }, ['c-r-r-r-', '--O---O-', 'o--oo---'], ['r-r-r-r-', '--O---O-', 'o--oo--o']),
  preset('Pop, charley ouvert', ['Pop'], { tempo: 112 }, ['x-x-x-x-x-x-x-o-', '----O-------O---', 'o-----o-o-------']),
  preset('Disco', ['Pop'], { tempo: 118, div: 8 }, ['xoxoxoxo', '--o---o-', 'o-o-o-o-']),
  preset('Funk en doubles, ghosts', ['Funk'], { tempo: 94 }, ['x-x-x-x-x-x-x-x-', '----O--g-g--O--g', 'o-o-----o-o-----']),
  preset('Funk linéaire', ['Funk'], { tempo: 88 }, ['x-xx--x-x-xx--x-', '----O--g----O--g', 'o----o---o---o--']),
  preset('Hip-hop swing', ['Hip-hop'], { tempo: 86, swing: 25 }, ['x-x-x-x-x-x-x-x-', '----O-------O---', 'o--o---o--o-----']),
  preset('Shuffle', ['Blues'], { tempo: 110, div: 12 }, ['x-xx-xx-xx-x', '---O-----O--', 'o-----o-----']),
  preset('Half-time shuffle', ['Blues', 'Funk'], { tempo: 96, div: 12 }, ['x-xx-xx-xx-x', '-g--g-Og--g-', 'o----o---o--']),
  preset('Blues ternaire 12/8', ['Blues'], { tempo: 90, div: 8, beats: 12, unit: 8 }, ['xxxxxxxxxxxx', '---O-----O--', 'o----oo-----']),
  preset('Swing jazz', ['Jazz'], { tempo: 140, div: 12 }, ['r--r-rr--r-r', '------------', '---x-----x--']),
  preset('Bossa nova', ['Latin'], { tempo: 130, div: 8 }, ['xxxxxxxx', 'x--x--x-', 'o--oo--o'], ['xxxxxxxx', '--x--x--', 'o--oo--o']),
  preset('Samba', ['Latin'], { tempo: 100 }, ['r-rrr-rrr-rrr-rr', 'x-x--x-x-x--x-x-', 'o-xoo-xoo-xoo-xo']),
  preset('Reggae one drop', ['Reggae'], { tempo: 76, div: 12 }, ['x-xx-xx-xx-x', '------x-----', '------o-----']),
  preset('6/8 lent', ['Ballade'], { tempo: 66, beats: 6, unit: 8 }, ['x-x-x-x-x-x-', '------O-----', 'o---------o-']),
  preset('7/8 en 2+2+3', ['Impair'], { tempo: 130, div: 8, beats: 7, unit: 8 }, ['xxxxxxx', '--O---O', 'o---o--']),
  preset('Métal, double pédale', ['Métal'], { tempo: 150 }, ['c---r---r---r---', '----O-------O---', 'oooooooooooooooo'], ['r---r---r---r---', '----O-------O---', 'oooooooooooooooo']),
  preset('Blast beat', ['Métal'], { tempo: 190 }, ['r-r-r-r-r-r-r-r-', '-O-O-O-O-O-O-O-O', 'o-o-o-o-o-o-o-o-']),
  preset('D-beat', ['Métal', 'Punk'], { tempo: 180, div: 8 }, ['oooooooo', '--O---O-', 'o--o-o--']),
  preset('Tom groove', ['Rock'], { tempo: 104 }, ['----------------', '----O-------O---', 'o-----o-o-----o-', { t4: 'o-oo--o-o-oo--o-', t1: '-----o-------o--' }]),
];

/** Un groove neuf a partir d'un modele. */
export function fromPreset({ title, tags, fields, measures }) {
  const g = newGroove({ ...fields, title, tags: [...tags] });
  g.measures = measures.map(([hh, s, k, extra]) => ({ ...blankMeasure(g), hh, s, k, ...extra }));
  g.lanes = LANES.filter((l) => l.optional && laneUsed(g, l.id)).map((l) => l.id);
  return g;
}

/** Le groove d'accueil : un rock de base, note en doubles pour laisser de la place. */
export const starter = () => fromPreset(preset('', [], {}, ['x-x-x-x-x-x-x-x-', '----O-------O---', 'o-------o-------']));
