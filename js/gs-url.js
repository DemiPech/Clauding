/**
 * Liens Groove Scribe (mikeslessons.com/groove, /gscribe) : lecture et ecriture.
 * Memes parametres que le site : TimeSig, Div, Tempo, Swing, Measures, H, S, K, T1-T4...
 */
import {
  DIVISIONS, LANES, MAX_MEASURES, blankMeasure, divisionFits, laneUsed, markOf, newGroove, stepsPerMeasure,
} from './model.js';

const BASE = 'https://www.mikeslessons.com/gscribe';
const PARAM = { hh: 'H', s: 'S', k: 'K', t1: 'T1', t2: 'T2', t3: 'T3', t4: 'T4', st: 'Stickings' };

/** Ces grafies du site valent une des notres. */
const ALIAS = { hh: { R: 'r', B: 'b' }, st: { r: 'R', l: 'L', b: 'B' }, t1: { x: 'o' }, t2: { x: 'o' }, t3: { x: 'o' }, t4: { x: 'o' } };

const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

function params(text) {
  const map = new Map();
  const query = text.slice(text.indexOf('?') + 1).split('#')[0];
  for (const pair of query.split('&')) {
    const cut = pair.indexOf('=');
    if (cut > 0) map.set(pair.slice(0, cut).toLowerCase(), pair.slice(cut + 1));
  }
  return map;
}

/** Trouve un lien de groove dans un texte quelconque (message partage, page collee). */
export function findGrooveLink(text) {
  const candidates = String(text ?? '').match(/\S*\?\S*(?:TimeSig|Div|Measures|H|S|K)=\S+/gi);
  return candidates?.find((c) => /[?&](h|s|k)=/i.test(c)) ?? null;
}

/** @returns {object|null} un groove, ou null si le texte ne contient pas de lien exploitable. */
export function parseGrooveUrl(text) {
  const link = findGrooveLink(text);
  if (!link) return null;
  const q = params(link);
  const int = (name, def) => {
    const value = parseInt(q.get(name), 10);
    return Number.isNaN(value) ? def : value;
  };

  let [beats, unit] = decode(q.get('timesig') ?? '4/4').split('/').map((n) => parseInt(n, 10));
  if (!(beats >= 1 && beats <= 15)) beats = 4;
  if (![2, 4, 8, 16].includes(unit)) unit = 4;

  let div = int('div', 16);
  // Les noires du site n'ont pas d'equivalent ici : elles tiennent dans des croches.
  if (!DIVISIONS.some(([d]) => d === div)) div = div === 4 ? 8 : 16;
  if (!divisionFits(div, beats, unit)) div = divisionFits(16, beats, unit) ? 16 : 32;

  const tempo = int('tempo', 80);
  const swing = int('swing', 0);
  const g = newGroove({
    title: decode((q.get('title') ?? '').replace(/\+/g, ' ')),
    author: decode((q.get('author') ?? '').replace(/\+/g, ' ')),
    comments: decode((q.get('comments') ?? '').replace(/\+/g, ' ')),
    tempo: tempo >= 20 && tempo <= 400 ? tempo : 80,
    swing: swing >= 0 && swing <= 90 ? swing : 0,
    beats,
    unit,
    div,
  });
  const count = Math.min(MAX_MEASURES, Math.max(1, int('measures', 1)));
  g.measures = Array.from({ length: count }, () => blankMeasure(g));

  const steps = stepsPerMeasure(g);
  const total = steps * count;
  for (const { id } of LANES) {
    const raw = q.get(PARAM[id].toLowerCase()) ?? (id === 'k' ? q.get('b') : undefined);
    if (!raw) continue;
    const notes = decode(raw).replace(/[^A-Za-z+-]/g, '');
    // Une ligne notee plus (ou moins) finement que le decoupage est remise a l'echelle.
    let skip = 1;
    let spread = 1;
    if (notes.length >= total * 2) skip = Math.ceil(notes.length / total);
    else if (notes.length && total >= notes.length * 2) spread = Math.ceil(total / notes.length);
    const line = Array(total).fill('-');
    for (let from = 0, to = 0; from < notes.length && to < total; from += skip, to += spread) {
      const char = ALIAS[id]?.[notes[from]] ?? notes[from];
      if (markOf(id, char)) line[to] = char;
    }
    g.measures.forEach((m, i) => (m[id] = line.slice(i * steps, (i + 1) * steps).join('')));
  }
  g.lanes = LANES.filter((l) => l.optional && laneUsed(g, l.id)).map((l) => l.id);
  return g;
}

export function grooveToUrl(g) {
  const parts = [`TimeSig=${g.beats}/${g.unit}`, `Div=${g.div}`];
  if (g.title) parts.push(`Title=${encodeURIComponent(g.title)}`);
  if (g.author) parts.push(`Author=${encodeURIComponent(g.author)}`);
  if (g.comments) parts.push(`Comments=${encodeURIComponent(g.comments)}`);
  parts.push(`Tempo=${g.tempo}`);
  if (g.swing) parts.push(`Swing=${g.swing}`);
  parts.push(`Measures=${g.measures.length}`);
  const line = (id) => `${PARAM[id]}=|${g.measures.map((m) => m[id]).join('|')}|`;
  // H, S et K toujours : absents, le site les remplacerait par son motif par defaut.
  parts.push(line('hh'), line('s'), line('k'));
  for (const id of ['t1', 't2', 't3', 't4', 'st']) if (laneUsed(g, id)) parts.push(line(id));
  return `${BASE}?${parts.join('&')}`;
}
