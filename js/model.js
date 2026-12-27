/**
 * Le modele d'un groove : une grille par mesure, un caractere par pas et par piste.
 * Les caracteres sont ceux des liens Groove Scribe (H=x-x-, S=----O---...), ce qui
 * rend l'import et l'export directs. Aucun acces au DOM ici.
 */

/** Une noire vaut 24 tics : assez fin pour les triples croches et les triolets. */
export const TICKS = 24;
export const WHOLE = TICKS * 4;
export const MAX_MEASURES = 16;
export const MIN_TEMPO = 20;
export const MAX_TEMPO = 400;

/**
 * Pistes, de haut en bas. `brush` : frappe posee par defaut ; `marks` : frappes
 * possibles, [caractere, nom].
 */
export const LANES = [
  {
    id: 'st', name: 'Doigté', short: 'D/G', brush: 'R', optional: true, silent: true,
    marks: [
      ['R', 'Droite'],
      ['L', 'Gauche'],
      ['B', 'Les deux'],
      ['c', 'Compte'],
    ],
  },
  {
    id: 'hh', name: 'Charley et cymbales', short: 'Charley', brush: 'x',
    marks: [
      ['x', 'Fermé'],
      ['X', 'Accent'],
      ['o', 'Ouvert'],
      ['+', 'Refermé'],
      ['r', 'Ride'],
      ['b', 'Cloche de ride'],
      ['c', 'Crash'],
      ['s', 'Stacker ou china'],
      ['m', 'Cloche'],
      ['n', 'Clic'],
      ['N', 'Clic accentué'],
    ],
  },
  { id: 't1', name: 'Tom aigu', short: 'Tom 1', brush: 'o', optional: true, marks: [['o', 'Frappe']] },
  { id: 't2', name: 'Tom médium', short: 'Tom 2', brush: 'o', optional: true, marks: [['o', 'Frappe']] },
  { id: 't3', name: 'Tom grave', short: 'Tom 3', brush: 'o', optional: true, marks: [['o', 'Frappe']] },
  {
    id: 's', name: 'Caisse claire', short: 'Caisse', brush: 'o',
    marks: [
      ['o', 'Normal'],
      ['O', 'Accent'],
      ['g', 'Ghost'],
      ['x', 'Cross-stick'],
      ['f', 'Fla'],
      ['d', 'Ra'],
      ['b', 'Buzz'],
    ],
  },
  { id: 't4', name: 'Tom basse', short: 'Basse', brush: 'o', optional: true, marks: [['o', 'Frappe']] },
  {
    id: 'k', name: 'Grosse caisse', short: 'Grosse c.', brush: 'o',
    marks: [
      ['o', 'Grosse caisse'],
      ['x', 'Charley au pied'],
      ['X', 'Les deux'],
    ],
  },
];

export const LANE = Object.fromEntries(LANES.map((lane) => [lane.id, lane]));
export const markOf = (laneId, char) => LANE[laneId].marks.find((m) => m[0] === char);

/** Decoupages proposes : valeur Div de Groove Scribe et nom. */
export const DIVISIONS = [
  [8, 'Croches'],
  [16, 'Doubles croches'],
  [32, 'Triples croches'],
  [12, 'Triolets de croches'],
  [24, 'Sextolets'],
  [48, 'Mixte (binaire + ternaire)'],
];

export const isTriplet = (div) => div % 12 === 0;
export const measureTicks = (g) => (WHOLE / g.unit) * g.beats;
export const stepTicks = (g) => WHOLE / g.div;
export const stepsPerMeasure = (g) => measureTicks(g) / stepTicks(g);

/** Un decoupage tombe-t-il juste dans cette mesure ? */
export function divisionFits(div, beats, unit) {
  if (isTriplet(div) && unit > 4) return false;
  return Number.isInteger((div / unit) * beats);
}

/**
 * Groupes de ligatures d'une mesure, en tics : [[debut, duree], ...].
 * 6/8 se lit par noires pointees, 7/8 en 2+2+3, le reste a la noire.
 */
export function beatGroups(beats, unit) {
  const beat = WHOLE / unit;
  const groups = [];
  let at = 0;
  const push = (length) => {
    groups.push([at, length]);
    at += length;
  };
  if (unit <= 4) {
    for (let i = 0; i < beats * (4 / unit); i++) push(TICKS);
  } else if (unit === 8 && beats % 3 === 0) {
    for (let i = 0; i < beats / 3; i++) push(beat * 3);
  } else {
    const per = TICKS / beat; // croches (2) ou doubles (4) par noire
    let left = beats;
    // Le reste va dans le dernier groupe, sauf s'il le rendrait trop long.
    while (left >= per * 2) {
      push(TICKS);
      left -= per;
    }
    if (left > per * 1.5) {
      push(TICKS);
      left -= per;
    }
    if (left > 0) push(left * beat);
  }
  return groups;
}

export const blankLine = (g) => '-'.repeat(stepsPerMeasure(g));

export function blankMeasure(g) {
  return Object.fromEntries(LANES.map((lane) => [lane.id, blankLine(g)]));
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function newGroove(fields = {}) {
  const g = {
    id: newId(),
    title: '',
    author: '',
    comments: '',
    tags: [],
    fav: false,
    tempo: 90,
    swing: 0,
    beats: 4,
    unit: 4,
    div: 16,
    lanes: [], // pistes facultatives affichees
    measures: [],
    ...fields,
  };
  if (!g.measures.length) g.measures = [blankMeasure(g)];
  return g;
}

/** Remet d'aplomb un groove venu d'un fichier : null s'il est irrecuperable. */
export function normalize(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.measures)) return null;
  const int = (v, min, max, def) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.min(max, Math.max(min, Math.round(+v))) : def);
  const text = (v) => (typeof v === 'string' ? v : '');
  const g = {
    id: text(raw.id) || newId(),
    title: text(raw.title),
    author: text(raw.author),
    comments: text(raw.comments),
    tags: Array.isArray(raw.tags) ? raw.tags.filter((t) => typeof t === 'string' && t.trim()) : [],
    fav: !!raw.fav,
    tempo: int(raw.tempo, MIN_TEMPO, MAX_TEMPO, 90),
    swing: int(raw.swing, 0, 90, 0),
    beats: int(raw.beats, 1, 15, 4),
    unit: [2, 4, 8, 16].includes(+raw.unit) ? +raw.unit : 4,
    div: DIVISIONS.some(([d]) => d === +raw.div) ? +raw.div : 16,
    lanes: [],
  };
  if (Number.isFinite(raw.created)) g.created = raw.created;
  if (Number.isFinite(raw.updated)) g.updated = raw.updated;
  if (!divisionFits(g.div, g.beats, g.unit)) return null;
  const steps = stepsPerMeasure(g);
  g.measures = raw.measures.slice(0, MAX_MEASURES).map((m) =>
    Object.fromEntries(
      LANES.map((lane) => {
        const line = text(m?.[lane.id]).slice(0, steps).padEnd(steps, '-');
        return [lane.id, [...line].map((c) => (markOf(lane.id, c) ? c : '-')).join('')];
      }),
    ),
  );
  if (!g.measures.length) g.measures = [blankMeasure(g)];
  g.lanes = LANES.filter((l) => l.optional && (raw.lanes?.includes?.(l.id) || laneUsed(g, l.id))).map((l) => l.id);
  return g;
}

export const laneUsed = (g, id) => g.measures.some((m) => /[^-]/.test(m[id]));
export const visibleLanes = (g) => LANES.filter((l) => !l.optional || g.lanes.includes(l.id));
export const isEmpty = (g) => LANES.every((l) => !laneUsed(g, l.id));

export function setStep(g, measure, laneId, step, char) {
  const line = g.measures[measure][laneId];
  g.measures[measure][laneId] = line.slice(0, step) + char + line.slice(step + 1);
}

/** Repose une ligne sur une autre resolution, a tics egaux (les pas sans equivalent tombent). */
function resample(line, from, to, steps) {
  const out = Array(steps).fill('-');
  [...line].forEach((char, i) => {
    const at = (i * from) / to;
    if (char !== '-' && Number.isInteger(at) && at < steps) out[at] = char;
  });
  return out.join('');
}

/**
 * Binaire -> ternaire : les frappes gardent leur temps, et celles entre les temps
 * vont sur le pas le plus proche libre. "Convertir" un rock en triolets reste ainsi
 * un point de depart utile au lieu de perdre ses contretemps.
 */
function requantize(line, from, to, steps) {
  const out = Array(steps).fill('-');
  const loose = [];
  [...line].forEach((char, i) => {
    if (char === '-') return;
    const at = (i * from) / to;
    if (Number.isInteger(at)) {
      if (at < steps) out[at] = char;
    } else loose.push([at, char]);
  });
  for (const [at, char] of loose) {
    const near = Math.round(at);
    if (near < steps && out[near] === '-') out[near] = char;
  }
  return out.join('');
}

export function changeDivision(g, div) {
  const from = stepTicks(g);
  const convert = isTriplet(div) !== isTriplet(g.div) && div !== 48 ? requantize : resample;
  g.div = div;
  const to = stepTicks(g);
  const steps = stepsPerMeasure(g);
  for (const m of g.measures) for (const { id } of LANES) m[id] = convert(m[id], from, to, steps);
}

/** Change la mesure ; le decoupage suit s'il ne tombe plus juste. */
export function changeSignature(g, beats, unit) {
  if (!divisionFits(g.div, beats, unit)) {
    const div = isTriplet(g.div) && divisionFits(16, g.beats, g.unit) ? 16 : 32;
    changeDivision(g, divisionFits(div, beats, unit) ? div : 32);
  }
  g.beats = beats;
  g.unit = unit;
  const steps = stepsPerMeasure(g);
  for (const m of g.measures) for (const { id } of LANES) m[id] = m[id].slice(0, steps).padEnd(steps, '-');
}

export function insertMeasure(g, at, measure = blankMeasure(g)) {
  if (g.measures.length >= MAX_MEASURES) return false;
  g.measures.splice(at, 0, { ...measure });
  return true;
}

/** Decale une piste d'un pas, en boucle sur la mesure. */
export function rotate(line, by) {
  const n = line.length;
  const shift = ((by % n) + n) % n;
  return line.slice(n - shift) + line.slice(0, n - shift);
}

/** Remplissages rapides d'une piste : tout, croches, sur les temps, a contretemps, alternance. */
export function fill(g, laneId, kind, char) {
  const beat = TICKS / stepTicks(g);
  const ternary = isTriplet(g.div) && g.div !== 48;
  const eighth = ternary ? beat / 3 : beat / 2;
  const steps = stepsPerMeasure(g);
  return Array.from({ length: steps }, (_, i) => {
    if (kind === 'all') return char;
    if (kind === 'beats') return i % beat === 0 ? char : '-';
    if (kind === 'eighths') return i % eighth === 0 ? char : '-';
    if (kind === 'offbeats') return i % beat === (ternary ? eighth * 2 : eighth) ? char : '-';
    if (kind === 'alternate') return i % 2 ? 'L' : 'R';
    return '-';
  }).join('');
}

/** Nom d'un pas dans son temps : 1 e & a, 1 & a pour les triolets. */
export function stepLabel(g, step) {
  const tick = step * stepTicks(g);
  const beat = g.unit >= 8 ? WHOLE / g.unit : TICKS;
  const inside = tick % beat;
  if (inside === 0) return String(tick / beat + 1);
  if (g.unit >= 8) return inside * 2 === beat ? '&' : '';
  if (isTriplet(g.div) && g.div !== 48) return { 8: '&', 16: 'a' }[inside] ?? '';
  return { 6: 'e', 12: '&', 18: 'a' }[inside] ?? '';
}
