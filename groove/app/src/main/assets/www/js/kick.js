/**
 * Generateur de grosse caisse. On ne tire pas des notes au hasard : on tire des figures
 * propres au genre, organisees en motif sur la mesure, puis on les accorde a ce qui est
 * deja ecrit (caisse claire, crashs) et a ce que des pieds peuvent jouer a ce tempo.
 *
 * Une idee tient dans une graine : la meme graine avec une autre densite donne le meme
 * dessin, plus aere ou plus charge.
 */
import { TICKS, beatGroups, isTriplet, measureTicks, stepTicks } from './model.js';

/**
 * Un genre :
 * - `cells` : figures d'un temps, [tics apres le temps, poids]. 6 = une double croche, 8 = un triolet ;
 * - `target` : notes par temps visees, de la densite 0 a la densite 1 ;
 * - `groups` : groupes qui se decalent contre la pulsation, en doubles croches ; `share` : part
 *   des tirages qui les emploient ; `fill` : part de chaque groupe jouee a la densite 1 ;
 *   `across` : les groupes traversent les barres de mesure au lieu de repartir sur le 1 ;
 *   `reset` : mais ils y reviennent toutes les 1, 2, 4 ou 8 mesures ; `riff` : longueurs de riff
 *   decoupees au hasard en groupes ;
 *   `closed` : la boucle se referme sur la longueur demandee ; `digits` : rafales et silences de longueurs quelconques ;
 *   `solid` : les coups d'un groupe se suivent sans trou, en roulement ; `doubled` : densite ou les triples croches arrivent ;
 * - `families` : plusieurs facons de jouer le genre, une par tirage, chacune avec ces champs ;
 * - `rolling` : densite a partir de laquelle la double pedale passe sous la caisse claire ;
 * - `dodge` : un coup qui tombe sur la caisse claire est joue une double croche plus tot ;
 * - `feet` : ce que les pieds suivent, en secondes. `gap` : ecart minimal entre deux coups ;
 *   au-dela de `run` coups d'affilee, l'ecart doit etre d'au moins `steady`.
 */
const DOUBLE_PEDAL = { gap: 0.052, run: 4, steady: 0.07 };
export const STYLES = {
  rock: {
    name: 'Rock',
    hint: '« Et-un » et contretemps, au pied simple',
    target: [0.2, 3],
    share: 0,
    rolling: Infinity,
    feet: { gap: 0.105, run: 2, steady: 0.165 },
    cells: {
      binary: [
        [[], 2], [[0], 5], [[12], 4], [[0, 12], 5], [[0, 18], 4], [[18], 2], [[12, 18], 4], [[0, 12, 18], 3], [[6, 12], 1], [[0, 6], 1], [[6, 18], 1],
      ],
      ternary: [[[], 2], [[0], 5], [[16], 4], [[0, 16], 5], [[8, 16], 1], [[0, 8], 1]],
    },
  },
  metal: {
    name: 'Métal',
    hint: 'Un peu de tout : galops, hertas, décalages, double pédale',
    target: [0.6, 5.2],
    share: 0.4,
    groups: [[3, 3, 2], [3, 3, 3, 3, 4], [5, 5, 6], [3, 5, 3, 5], [3, 3, 4, 3, 3], [5, 3], [7, 5, 4]],
    fill: 1,
    rolling: 0.75,
    feet: DOUBLE_PEDAL,
    cells: {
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
  },
  thrash: {
    name: 'Thrash',
    hint: 'Croches droites et galops, collés au riff',
    target: [0.8, 4],
    share: 0,
    rolling: 0.85,
    feet: { gap: 0.065, run: 3, steady: 0.075 },
    forms: ['AAAA', 'AAAB', 'ABAB', 'AABB', 'AABC'],
    cells: {
      binary: [
        [[0], 4], [[12], 2], [[0, 12], 6], [[12, 18], 2], [[0, 18], 2], [[0, 6], 2],
        [[0, 12, 18], 7], [[0, 6, 12], 5], [[0, 6, 18], 2], [[6, 12, 18], 2], [[0, 6, 12, 18], 3],
      ],
      ternary: [[[0], 3], [[16], 2], [[0, 16], 7], [[0, 8], 3], [[8, 16], 2], [[0, 8, 16], 4]],
    },
  },
  metalcore: {
    name: 'Metalcore',
    hint: 'Breakdowns : rafales serrées, puis des trous',
    target: [0.4, 4],
    share: 0.55,
    groups: [[3, 3, 2], [3, 3, 3, 3, 4], [6, 6, 4], [3, 3, 4, 6], [4, 3, 3, 6], [6, 3, 3, 4]],
    fill: 0.75,
    rolling: Infinity,
    feet: DOUBLE_PEDAL,
    forms: ['ABAC', 'ABCB', 'AABC', 'ABCA'],
    cells: {
      binary: [
        [[], 5], [[0], 3], [[18], 2], [[12, 18], 4], [[0, 6], 5], [[0, 18], 3], [[0, 6, 12], 6], [[6, 12, 18], 4], [[0, 6, 18], 3],
        [[0, 6, 12, 18], 3], [[0, 3, 6], 4], [[0, 3, 6, 12], 4], [[12, 15, 18, 21], 3], [[0, 3, 6, 9], 2],
      ],
      ternary: [[[], 5], [[0], 3], [[8, 16], 4], [[0, 8], 5], [[0, 8, 16], 5], [[0, 4, 8], 4], [[0, 4, 8, 12], 2], [[16, 20], 2]],
    },
  },
  hardcore: {
    name: 'Hardcore',
    hint: 'Two-step et D-beat, peu de coups, au pied simple',
    target: [0.3, 2.4],
    share: 0,
    rolling: Infinity,
    feet: { gap: 0.09, run: 2, steady: 0.14 },
    forms: ['ABAB', 'ABAC', 'ABCB'],
    cells: {
      binary: [[[], 4], [[0], 7], [[12], 6], [[0, 12], 6], [[18], 2], [[0, 18], 3], [[12, 18], 3], [[0, 12, 18], 1]],
      ternary: [[[], 4], [[0], 7], [[16], 6], [[0, 16], 6]],
    },
  },
  djent: {
    name: 'Djent',
    hint: 'Boucles, longs riffs impairs, roulements, grooves troués, breakdowns',
    rolling: Infinity,
    dodge: true,
    feet: DOUBLE_PEDAL,
    families: [
      // La boucle fait un nombre entier de tours sur les mesures choisies ; sinon seul le dernier change.
      {
        name: 'Boucle parfaite', weight: 6, fill: 0.75, across: true, closed: true,
        groups: [
          [3], [5], [6], [7], [4, 3], [9], [5, 4], [10], [3, 7], [3, 3, 4], [11], [6, 5], [5, 7], [7, 5], [9, 3], [3, 5, 4], [13], [3, 5, 5],
          [5, 5, 4], [9, 5], [3, 5, 7], [5, 5, 7], [7, 5, 6], [7, 11], [7, 4, 8], [5, 7, 8], [7, 6, 7], [9, 11], [5, 7, 9], [9, 6, 7], [7, 7, 9],
          [7, 9, 8], [5, 7, 5, 7], [11, 13], [7, 5, 4, 6, 3], [9, 4, 13], [9, 7, 5, 7], [11, 17],
        ],
      },
      { name: 'Boucle décalée', weight: 7, fill: 0.75, across: true, groups: [[5], [7], [4, 3], [9], [11], [5, 7], [7, 7, 9], [5, 5, 7], [3, 5, 7], [3, 5], [3, 5, 5], [9, 7]] },
      // Un riff plus long que la mesure, sous des mains qui restent a 4/4, coupe pour retomber
      // sur le 1. Meshuggah : 25 doubles croches (Rational Gaze), 17 croches (Do Not Look Down),
      // 23 (Lethargica) ; Periphery : une mesure de 7/8, donc 14 (Atropos).
      { name: 'Riff impair', weight: 5, fill: 0.8, across: true, reset: [2, 4, 8], riff: [11, 13, 14, 14, 15, 17, 19, 21, 23, 25, 25, 34, 34] },
      // Un roulement court, un long, un trou entre les deux, sans respecter la barre (Monuments, Regenerate).
      { name: 'Roulements', weight: 4, fill: 0.8, across: true, reset: [1, 2, 4], solid: true },
      // Coups et silences sans repetition, comme si on lisait une suite de chiffres (After The Burial, Pi).
      { name: 'Breakdown imprévisible', weight: 4, fill: 1, across: true, reset: [4], digits: true },
      // La caisse claire tient le temps, la grosse caisse suit la guitare et laisse des trous.
      {
        name: 'Groove troué', weight: 6, target: [0.3, 3.4], forms: ['ABAC', 'ABCB', 'ABCA', 'AABC', 'ABCC'],
        cells: {
          binary: [
            [[], 5], [[0], 2], [[6], 3], [[18], 3], [[0, 6], 5], [[0, 18], 4], [[6, 12], 3], [[6, 18], 4], [[12, 18], 3],
            [[0, 6, 18], 5], [[0, 12, 18], 2], [[6, 12, 18], 3], [[0, 6, 12], 2], [[0, 3, 6], 4], [[0, 3, 6, 18], 3], [[0, 6, 18, 21], 2], [[12, 15, 18], 3],
          ],
          ternary: [[[], 5], [[0], 2], [[8], 3], [[16], 3], [[0, 8], 4], [[8, 16], 4], [[0, 16], 2], [[0, 4, 8], 3], [[8, 12, 16], 3]],
        },
      },
      // "Ta-ka, ta-ka" en trois contre quatre ; en triples croches, une herta continue.
      { name: 'Rafales par trois', weight: 4, fill: 0.7, across: true, reset: [1, 2, 4], doubled: 0.3, groups: [[3], [3, 3, 3, 3, 4], [3, 3, 3, 3, 2, 2], [6, 3, 3, 4], [3, 3, 6, 4], [3, 3, 5]] },
    ],
  },
  death: {
    name: 'Death',
    hint: 'Double pédale en nappe, rafales de triples',
    target: [1.2, 6],
    share: 0,
    rolling: 0.35,
    feet: { gap: 0.045, run: 8, steady: 0.062 },
    forms: ['AAAA', 'AAAB', 'AABB', 'ABAB', 'AABC', 'ABAC'],
    cells: {
      binary: [
        [[0], 2], [[0, 12], 5], [[0, 6], 3], [[12, 18], 2], [[0, 6, 12], 4], [[0, 12, 18], 5], [[0, 6, 18], 3], [[6, 12, 18], 3], [[0, 6, 12, 18], 9],
        [[0, 3, 6, 12, 18], 3], [[0, 6, 12, 15, 18], 3], [[0, 3, 6, 9, 12], 2], [[0, 6, 12, 15, 18, 21], 4], [[0, 3, 6, 9, 12, 18], 3], [[0, 3, 6, 9, 12, 15, 18, 21], 3],
      ],
      ternary: [[[0], 2], [[0, 16], 4], [[0, 8], 3], [[8, 16], 2], [[0, 8, 16], 9], [[0, 4, 8, 16], 3], [[0, 8, 16, 20], 3], [[0, 4, 8, 12, 16, 20], 5]],
    },
  },
};
export const KICK_STYLES = Object.entries(STYLES).map(([id, { name, hint }]) => [id, name, hint]);

/** Retour des figures d'un temps a l'autre. */
const FORMS = ['AABA', 'ABAB', 'AAAB', 'ABAC', 'ABCB'];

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
function drawCell(g, spec, random) {
  const per = stepTicks(g);
  const ternary = isTriplet(g.div) && g.div !== 48;
  const { cells: figures, target: range } = spec;
  const cells = figures[ternary ? 'ternary' : 'binary']
    .map(([ticks, weight]) => [ticks, Math.log(weight) - Math.log(-Math.log(random() || 1e-9))])
    .filter(([ticks]) => ticks.every((t) => t % per === 0));
  // Tout le curseur sert, meme quand la grille ne permet que quelques notes par temps.
  const [low, high] = [range[0], Math.min(range[1], Math.max(...cells.map(([ticks]) => ticks.length)))];
  return (density) => {
    const target = low + (high - low) * density;
    const score = ([ticks, luck]) => luck - 3 * Math.abs(ticks.length - target);
    return cells.reduce((best, cell) => (score(cell) > score(best) ? cell : best))[0];
  };
}

/** Figures en motif : chaque temps recoit A, B ou C. Un temps long est complete par la suite de la figure. */
function motif(g, spec, random) {
  const form = choose(random, spec.forms ?? FORMS);
  const cells = { A: drawCell(g, spec, random), B: drawCell(g, spec, random), C: drawCell(g, spec, random) };
  return (density) =>
    beatGroups(g.beats, g.unit).flatMap(([start, length], i) => {
      const cell = cells[form[i % 4]](density);
      return [...cell, ...cell.map((t) => t + TICKS)].filter((t) => t < length).map((t) => start + t);
    });
}

/** Decoupe un riff en groupes de 2 a 7, surtout de 3 et 4. */
function split(length, random) {
  const out = [];
  for (let left = length; left > 0; left -= out.at(-1)) {
    const size = choose(random, [2, 3, 3, 3, 4, 4, 5, 6]);
    out.push(left - size === 1 ? size + 1 : Math.min(size, left));
  }
  return out;
}

/** Deux a quatre groupes, trou compris : des roulements courts et un plus long. */
function rolls(random) {
  const short = choose(random, [4, 4, 5, 5, 6]);
  const long = short + choose(random, [2, 3, 3, 4]);
  return choose(random, [[short, long], [long, short], [short, short, long], [long, short, short], [short, long, long], [short, long, long, short]]);
}

/** Rafales de 1 a 7 coups et silences de 1 a 3 pas, tires un par un sur toute la longueur. */
function digits(steps, random) {
  const out = [];
  for (let at = 0; at < steps; at += out.at(-1).size) {
    const hits = choose(random, [1, 1, 2, 3, 3, 4, 5, 6, 7]);
    out.push({ size: hits + choose(random, [1, 1, 1, 2, 3]), order: Array.from({ length: hits }, (_, i) => i) });
  }
  return out;
}

/** Groupes d'un genre ; ceux de meme longueur partagent le meme dessin. */
function grouped(spec, random) {
  const sizes = spec.riff ? split(choose(random, spec.riff), random) : spec.solid ? rolls(random) : choose(random, spec.groups);
  const orders = new Map();
  for (const size of sizes) {
    if (orders.has(size)) continue;
    // Le coup voisin du premier sort souvent en tete : "ta-ka" plutot que des notes isolees.
    const rest = Array.from({ length: size - 1 }, (_, i) => [i + 1, spec.solid ? -i : random() * (i ? 1 : 2)]);
    orders.set(size, [0, ...rest.sort((a, b) => b[1] - a[1]).map(([i]) => i)]);
  }
  return sizes.map((size) => ({ size, order: orders.get(size) }));
}

/** Au-dela de ce reste, on commence un tour de plus, coupe ; en dessous, on rallonge le dernier. */
const STRETCH = 3;

/**
 * Une boucle qui se referme sur `steps` pas sans tomber juste sur la mesure. Toujours une
 * longueur qui divise le total s'il y en a (5 sur 5 mesures de 16, 12 sur 3...) ; sinon le
 * dernier tour absorbe le reste, comme Rational Gaze : cinq fois 25 et 3 de plus sur 8 mesures.
 */
function closedLoop(steps, measure, spec, random) {
  const sum = (sizes) => sizes.reduce((a, b) => a + b, 0);
  const possible = spec.groups
    .map((sizes) => [sizes, sum(sizes)])
    .filter(([, size]) => steps >= 2 * size && (steps === measure || measure % size));
  const within = (most) => possible.filter(([, size]) => Math.min(steps % size, size - (steps % size)) <= most);
  const options = [within(0), within(STRETCH), possible].find((list) => list.length) ?? [];
  if (!options.length) return { groups: grouped({ groups: [[Math.ceil(steps)]] }, random), size: steps, turns: 1, rest: 0 };
  const [sizes, size] = choose(random, options);
  const loop = grouped({ groups: [sizes] }, random);
  const turns = Math.floor(steps / size);
  const rest = steps % size;
  const groups = Array.from({ length: turns }, () => loop).flat();
  const stretch = (by) => {
    const { size: from, order } = groups.pop();
    groups.push({ size: from + by, order: [...order, ...Array.from({ length: Math.ceil(by) }, (_, i) => from + i)] });
  };
  if (rest <= STRETCH) {
    if (rest) stretch(rest);
  } else {
    let left = rest;
    for (let i = 0; left > 0; i++) {
      const group = loop[i];
      if (left < 2) stretch(left);
      else groups.push(group.size <= left ? group : { size: left, order: group.order.filter((step) => step < left) });
      left -= group.size;
    }
  }
  return { groups, size, turns: rest > STRETCH ? turns + 1 : turns, rest };
}

/**
 * Groupes decales. Chaque longueur de groupe a son dessin, repris a chaque retour : le premier
 * coup d'abord, puis les autres dans un ordre tire une fois, que la densite devoile peu a peu.
 */
function syncopated(g, spec, random, count) {
  const { fill, across } = spec;
  const ternary = isTriplet(g.div) && g.div !== 48;
  const unit = Math.max(ternary ? 8 : 6, stepTicks(g));
  const length = measureTicks(g);
  const reset = spec.closed ? count : spec.reset ? choose(random, spec.reset) : Infinity;
  const loop = spec.closed && closedLoop((count * length) / unit, length / unit, spec, random);
  const groups = loop ? loop.groups : spec.digits ? digits((reset * length) / unit, random) : grouped(spec, random);
  // En triples croches, le premier coup de chaque groupe finit par se doubler.
  const doubledFrom = (unit / 2) % stepTicks(g) ? Infinity : (spec.doubled ?? 0.55) + 0.35 * random();
  const at = (density, index = 0) => {
    const from = across ? (index % reset) * length : 0;
    const out = [];
    for (let start = 0, i = 0; start < from + length; start += groups[i++ % groups.length].size * unit) {
      const { order } = groups[i % groups.length];
      const hits = 1 + Math.round((order.length - 1) * fill * density);
      if (density >= doubledFrom) out.push(start + unit / 2);
      for (const step of order.slice(0, hits)) out.push(start + step * unit);
    }
    return out.filter((t) => t >= from && t < from + length).map((t) => t - from);
  };
  return { at, loop: loop && { ...loop, unit } };
}

/**
 * Un dessin complet pour `count` mesures : `at(densite, rang de la mesure)` donne les tics
 * dans la mesure. `wanted` : nom de la famille voulue, au hasard sinon.
 */
function design(g, style, random, count, wanted) {
  const spec = family(style, random, wanted);
  if (random() < (spec.share ?? (spec.cells ? 0 : 1))) return { name: spec.name, across: !!spec.across, ...syncopated(g, spec, random, count) };
  return { name: spec.name, across: false, at: motif(g, spec, random) };
}

function family(style, random, wanted) {
  const { families = [] } = STYLES[style];
  let left = random() * families.reduce((sum, f) => sum + f.weight, 0);
  return families.find((f) => f.name === wanted) ?? families.find((f) => (left -= f.weight) < 0) ?? STYLES[style];
}

/** Familles d'un genre, vide s'il n'en a qu'une. */
export const familyNames = (style) => (STYLES[style].families ?? []).map((f) => f.name);

const UNIT_NAMES = { 6: 'doubles croches', 8: 'notes de triolet', 12: 'croches', 24: 'noires' };

/** Ce qu'une graine a tire : { name, loop }, ou null pour un genre sans familles. */
export function describeDraw(g, count, { style, family: wanted }, seed) {
  if (!STYLES[style].families) return null;
  const { name, loop } = design(g, style, seeded(seed), count, wanted);
  if (!loop) return { name };
  const { size, turns, rest, unit } = loop;
  const last = rest === 0 ? '' : rest <= STRETCH ? ', le dernier rallongé' : ', le dernier raccourci';
  return { name, loop: { size, turns, rest }, detail: `${size} ${UNIT_NAMES[unit] ?? 'pas'}, ${turns} tour${turns > 1 ? 's' : ''}${last}` };
}

const strength = (tick) => (tick % TICKS === 0 ? 3 : tick % 12 === 0 ? 2 : tick % 6 === 0 || tick % 8 === 0 ? 1 : 0);

/** Retire ce qui irait trop vite pour les pieds, en gardant de preference les temps forts. */
function playable(ticks, g, style) {
  const { gap, run, steady } = STYLES[style].feet;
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
function fit(g, measure, ticks, style, density, first) {
  const per = stepTicks(g);
  const snare = (tick) => /[oOfdbx]/.test(measure.s[tick / per]);
  const crash = (tick) => /[cs]/.test(measure.hh[tick / per]);
  const free = (tick) => density >= STYLES[style].rolling || !snare(tick);
  const early = isTriplet(g.div) && g.div !== 48 ? 8 : 6;
  const dodge = (tick) => (STYLES[style].dodge && !free(tick) && tick >= early ? tick - early : tick);
  const wanted = new Set(ticks.map(dodge));
  if (first) wanted.add(0);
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
 * @param {{ style: string, density: number, family?: string }} options cle de STYLES ; densite de 0 (aere) a 1 (charge) ;
 * `family` : nom d'une famille du genre, au hasard sinon
 */
export function kickLines(g, indices, { style, density, family: wanted }, seed) {
  const random = seeded(seed);
  const { across, at } = design(g, style, random, indices.length, wanted);
  const groups = beatGroups(g.beats, g.unit);
  const turn = groups.at(-1)[0];
  return indices.map((index, i) => {
    // Sur plusieurs mesures : meme dessin, avec une relance au dernier temps une fois sur deux.
    const other = design(g, style, random, indices.length, wanted).at(density);
    const varied = !across && i % 2 === 1 && groups.length > 1;
    const own = at(density, i);
    const ticks = varied ? [...own.filter((t) => t < turn), ...other.filter((t) => t >= turn)] : own;
    const measure = g.measures[index];
    return write(measure.k, fit(g, measure, ticks, style, density, i === 0 || !across), stepTicks(g));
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
