/**
 * Generateur de grosse caisse. On ne tire pas des notes au hasard : on tire des figures
 * propres au genre, organisees en motif sur la mesure, puis on les accorde a ce qui est
 * deja ecrit (caisse claire, crashs) et a ce que des pieds peuvent jouer a ce tempo.
 *
 * Une idee tient dans une graine : la meme graine avec une autre densite donne le meme
 * dessin, plus aere ou plus charge.
 */
import { TICKS, beatGroups, isTriplet, measureTicks, stepTicks } from './model.js';

export const KICK_STYLES = [
  ['rock', 'Rock'],
  ['metal', 'Métal'],
];

/** Figures d'un temps : [tics apres le temps, poids]. 6 = une double croche, 8 = un triolet. */
const CELLS = {
  rock: {
    binary: [
      [[], 2], [[0], 5], [[12], 4], [[0, 12], 5], [[0, 18], 4], [[18], 2], [[12, 18], 4], [[0, 12, 18], 3], [[6, 12], 1], [[0, 6], 1], [[6, 18], 1],
    ],
    ternary: [[[], 2], [[0], 5], [[16], 4], [[0, 16], 5], [[8, 16], 1], [[0, 8], 1]],
  },
  metal: {
    binary: [
      [[0], 2], [[0, 12], 3], [[0, 12, 18], 5], [[0, 6, 12], 4], [[0, 6], 3], [[0, 6, 18], 2], [[6, 12, 18], 2], [[0, 6, 12, 18], 5],
      // Avec des triples : hertas et rafales.
      [[0, 3, 6, 12], 3], [[0, 6, 9, 12, 18], 3], [[0, 3, 6, 12, 18], 3], [[0, 3, 6, 12, 18, 21], 2], [[0, 12, 15, 18, 21], 2],
    ],
    ternary: [
      [[0], 2], [[0, 16], 4], [[0, 8], 3], [[0, 8, 16], 5],
      [[0, 4, 8, 16], 2], [[0, 8, 12, 16, 20], 2], [[0, 4, 8, 12, 16, 20], 3],
    ],
  },
};

/** Notes par temps visees, de la densite 0 a la densite 1. */
const TARGET = { rock: [0.2, 3], metal: [0.6, 5.2] };

/** Metal : au-dela, la double pedale continue passe sous la caisse claire. */
const ROLLING = 0.75;

/** Retour des figures d'un temps a l'autre. */
const FORMS = ['AABA', 'ABAB', 'AAAB', 'ABAC', 'ABCB'];

/** Metal syncope : des groupes qui se decalent contre la pulsation, en doubles croches. */
const GROUPINGS = [[3, 3, 2], [3, 3, 3, 3, 4], [5, 5, 6], [3, 5, 3, 5], [3, 3, 4, 3, 3], [5, 3], [7, 5, 4]];

/**
 * Ce que les pieds suivent, en secondes. `gap` : ecart minimal entre deux coups ;
 * au-dela de `run` coups d'affilee, l'ecart doit etre d'au moins `steady`.
 */
const FEET = {
  rock: { gap: 0.105, run: 2, steady: 0.165 },
  metal: { gap: 0.052, run: 4, steady: 0.07 },
};

/** Hasard reproductible (mulberry32). */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const choose = (random, list) => list[Math.floor(random() * list.length)];

/**
 * Choisit une figure d'un temps, selon son poids et sa distance a la densite visee.
 * Le hasard de chaque figure (loi de Gumbel) est tire une fois : quand la densite monte,
 * la figure choisie ne peut que gagner des notes.
 */
function drawCell(g, style, random) {
  const per = stepTicks(g);
  const ternary = isTriplet(g.div) && g.div !== 48;
  const cells = CELLS[style][ternary ? 'ternary' : 'binary']
    .map(([ticks, weight]) => [ticks, Math.log(weight) - Math.log(-Math.log(random() || 1e-9))])
    .filter(([ticks]) => ticks.every((t) => t % per === 0));
  // Tout le curseur sert, meme quand la grille ne permet que quelques notes par temps.
  const [low, high] = [TARGET[style][0], Math.min(TARGET[style][1], Math.max(...cells.map(([ticks]) => ticks.length)))];
  return (density) => {
    const target = low + (high - low) * density;
    const score = ([ticks, luck]) => luck - 3 * Math.abs(ticks.length - target);
    return cells.reduce((best, cell) => (score(cell) > score(best) ? cell : best))[0];
  };
}

/** Figures en motif : chaque temps recoit A, B ou C. Un temps long est complete par la suite de la figure. */
function motif(g, style, random) {
  const form = choose(random, FORMS);
  const cells = { A: drawCell(g, style, random), B: drawCell(g, style, random), C: drawCell(g, style, random) };
  return (density) =>
    beatGroups(g.beats, g.unit).flatMap(([start, length], i) => {
      const cell = cells[form[i % 4]](density);
      return [...cell, ...cell.map((t) => t + TICKS)].filter((t) => t < length).map((t) => start + t);
    });
}

/** Groupes decales ; la meme frappe doublee sur chacun garde le dessin reconnaissable. */
function syncopated(g, random) {
  const ternary = isTriplet(g.div) && g.div !== 48;
  const unit = Math.max(ternary ? 8 : 6, stepTicks(g));
  const groups = choose(random, GROUPINGS);
  const second = random() < 0.65 ? 1 : 2;
  const doubledFrom = 0.2 + 0.2 * random();
  return (density) => {
    const out = [];
    for (let at = 0, i = 0; at < measureTicks(g); at += groups[i++ % groups.length] * unit) {
      out.push(at);
      if (density >= doubledFrom) out.push(at + second * unit);
    }
    return out;
  };
}

/** Un dessin complet : densite -> tics dans la mesure. */
function design(g, style, random) {
  const luck = random();
  const offbeat = syncopated(g, random);
  const regular = motif(g, style, random);
  return (density) => (style === 'metal' && luck < 0.7 - density ? offbeat : regular)(density);
}

const strength = (tick) => (tick % TICKS === 0 ? 3 : tick % 12 === 0 ? 2 : tick % 6 === 0 || tick % 8 === 0 ? 1 : 0);

/** Retire ce qui irait trop vite pour les pieds, en gardant de preference les temps forts. */
function playable(ticks, g, style) {
  const { gap, run, steady } = FEET[style];
  const seconds = (a, b) => ((b - a) * 60) / g.tempo / TICKS + 1e-9;
  const end = measureTicks(g); // le premier temps de la mesure suivante compte aussi
  const kept = [];
  let streak = 1;
  for (const tick of [...ticks, end]) {
    const strong = tick === end ? 4 : strength(tick);
    while (kept.length && seconds(kept.at(-1), tick) < gap && strong > strength(kept.at(-1))) {
      kept.pop();
      streak = Math.max(1, streak - 1);
    }
    const last = kept.at(-1);
    if (last != null && seconds(last, tick) < gap) continue;
    const next = last != null && seconds(last, tick) < steady ? streak + 1 : 1;
    if (next > run) {
      if (tick === end) kept.pop();
      continue;
    }
    streak = next;
    kept.push(tick);
  }
  return kept.filter((t) => t < end);
}

/** Accorde un dessin a une mesure : caisse claire, crashs, premier temps, vitesse. */
function fit(g, measure, ticks, style, density) {
  const per = stepTicks(g);
  const snare = (tick) => /[oOfdbx]/.test(measure.s[tick / per]);
  const crash = (tick) => /[cs]/.test(measure.hh[tick / per]);
  // Seule la double pedale continue passe sous la caisse claire.
  const free = (tick) => (style === 'metal' && density >= ROLLING) || !snare(tick);
  const wanted = new Set(ticks);
  wanted.add(0);
  for (let tick = 0; tick < measureTicks(g); tick += per) if (crash(tick)) wanted.add(tick);
  const usable = [...wanted].filter((t) => t < measureTicks(g) && t % per === 0 && free(t)).sort((a, b) => a - b);
  return playable(usable, g, style);
}

/** Ecrit les coups dans la piste ; le charley au pied deja note est conserve. */
function write(line, ticks, per) {
  const hits = new Set(ticks.map((t) => t / per));
  return [...line].map((c, i) => (c === 'x' || c === 'X' ? (hits.has(i) ? 'X' : 'x') : hits.has(i) ? 'o' : '-')).join('');
}

/**
 * Lignes de grosse caisse pour les mesures `indices`, une par mesure.
 * @param {{ style: 'rock'|'metal', density: number }} options densite de 0 (aere) a 1 (charge)
 */
export function kickLines(g, indices, { style, density }, seed) {
  const random = seeded(seed);
  const base = design(g, style, random)(density);
  const groups = beatGroups(g.beats, g.unit);
  const turn = groups.at(-1)[0];
  return indices.map((index, i) => {
    // Sur plusieurs mesures : meme dessin, avec une relance au dernier temps une fois sur deux.
    const other = design(g, style, random)(density);
    const varied = i % 2 === 1 && groups.length > 1;
    const ticks = varied ? [...base.filter((t) => t < turn), ...other.filter((t) => t >= turn)] : base;
    const measure = g.measures[index];
    return write(measure.k, fit(g, measure, ticks, style, density), stepTicks(g));
  });
}

export const hasKick = (lines) => lines.some((l) => /[oX]/.test(l));

/** Une graine dont le resultat change ce qui est ecrit ; null s'il n'y a pas de place pour un coup. */
export function newSeed(g, indices, options, random = Math.random) {
  const current = indices.map((i) => g.measures[i].k).join();
  let found = null;
  for (let i = 0; i < 40; i++) {
    const seed = Math.floor(random() * 2 ** 32);
    const lines = kickLines(g, indices, options, seed);
    if (!hasKick(lines)) continue;
    found = seed;
    if (lines.join() !== current) break;
  }
  return found;
}
