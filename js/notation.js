/**
 * Gravure de la partition : groove -> SVG. Fonctions pures (aucun acces au DOM),
 * partagees par l'editeur, l'export image et l'impression.
 *
 * Unites : 1 interligne = 10. La ligne du haut de la portee est a y = 0, celle du
 * bas a y = 40. Une seule voix, hampes vers le haut, comme sur Groove Scribe.
 */
import { GLYPHS } from './glyphs.js';
import { LANES, TICKS, beatGroups, isTriplet, measureTicks, stepLabel, stepTicks } from './model.js';

const BEAM_Y = -42;
const HEAD_W = 11.8;
const STICKING_Y = 66;

/** [hauteur, tete] de chaque frappe ; `over` : signe au-dessus. */
const HEADS = {
  hh: {
    x: [-5, 'headX'],
    X: [-5, 'headX', 'accent'],
    o: [-5, 'headX', 'open'],
    '+': [-5, 'headX', 'closed'],
    r: [0, 'headX'],
    b: [0, 'headDiamond'],
    c: [-10, 'headX'],
    s: [-10, 'headCircleX'],
    m: [-5, 'headTriangle'],
    n: [-15, 'headX'],
    N: [-15, 'headX', 'accent'],
  },
  t1: { o: [5, 'head'] },
  t2: { o: [10, 'head'] },
  t3: { o: [20, 'head'] },
  s: {
    o: [15, 'head'],
    O: [15, 'head', 'accent'],
    g: [15, 'head'],
    x: [15, 'headX'],
    f: [15, 'head', 'accent'],
    d: [15, 'head'],
    b: [15, 'head'],
  },
  t4: { o: [25, 'head'] },
  k: { o: [35, 'head'], x: [45, 'headX'], X: [35, 'head'] },
};
const STICKING = { R: 'D', L: 'G', B: 'D/G' };

const r = (v) => Math.round(v * 100) / 100;
const escapeXml = (text) => text.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

function glyph(name, x, y, scale = 1) {
  return `<path d="${GLYPHS[name][0]}" transform="translate(${r(x)} ${r(y)})${scale === 1 ? '' : ` scale(${scale})`}"/>`;
}
const box = (x, y, w, h) => `<path d="M${r(x)} ${r(y)}h${r(w)}v${r(h)}h${r(-w)}z"/>`;

// --- Rythme : des pas aux figures --------------------------------------------

const NOTE_VALUES = [36, 24, 18, 12, 9, 6, 3];
const REST_VALUES = [24, 12, 6, 3];
const isDotted = (value) => value % 9 === 0;
/** Nombre de crochets : croche 1, double 2, triple 3. */
const flagsOf = (value) => (value >= 24 ? 0 : value >= 12 ? 1 : value >= 6 ? 2 : 3);

/** Remplit un vide par des silences, chacun aligne sur sa propre valeur. */
function rests(from, to, out) {
  let at = from;
  while (at < to) {
    const value = REST_VALUES.find((v) => v <= to - at && at % v === 0) ?? 3;
    out.push({ at, value, rest: true });
    at += value;
  }
}

/**
 * Figures d'une mesure, groupees par temps :
 * [{ start, length, tuplet: 0|3|6, items: [{ tick, value, rest, step }] }].
 * `value` est la duree ecrite, en tics (noire = 24).
 */
export function rhythm(g, measure) {
  const per = stepTicks(g);
  const onsets = [];
  const total = measureTicks(g) / per;
  for (let i = 0; i < total; i++) {
    if (LANES.some((l) => !l.silent && measure[l.id][i] !== '-')) onsets.push(i * per);
  }
  if (!onsets.length) {
    return [{ start: 0, length: measureTicks(g), tuplet: 0, items: [{ tick: 0, value: 'measure', rest: true }] }];
  }

  const groups = [];
  for (const [start, length] of beatGroups(g.beats, g.unit)) {
    const inside = onsets.filter((t) => t >= start && t < start + length).map((t) => t - start);
    const ternary = isTriplet(g.div) && inside.some((t) => t % 3 !== 0);
    // En ternaire, trois croches ecrites (36) tiennent dans une noire (24).
    const stretch = ternary ? 1.5 : 1;
    const figures = [];
    const end = length * stretch;
    if (!inside.length && length === 36) figures.push({ at: 0, value: 36, rest: true });
    else rests(0, inside.length ? inside[0] * stretch : end, figures);
    inside.forEach((t, i) => {
      const at = t * stretch;
      const next = i + 1 < inside.length ? inside[i + 1] * stretch : end;
      const value = NOTE_VALUES.find((v) => v <= next - at) ?? 3;
      figures.push({ at, value, step: (start + t) / per });
      rests(at + value, next, figures);
    });
    groups.push({
      start,
      length,
      tuplet: ternary ? (inside.every((t) => t % 8 === 0) ? 3 : 6) : 0,
      items: figures.map(({ at, ...f }) => ({ ...f, tick: start + at / stretch })),
    });
  }

  // Deux temps vides de suite, alignes sur la blanche : une demi-pause.
  if (g.unit <= 4) {
    for (let i = 0; i + 1 < groups.length; i++) {
      const empty = (group) => group.items.length === 1 && group.items[0].rest && group.length === TICKS;
      if (groups[i].start % 48 === 0 && empty(groups[i]) && empty(groups[i + 1])) {
        groups[i].items[0].value = 48;
        groups[i].length = 48;
        groups.splice(i + 1, 1);
      }
    }
  }
  return groups;
}

// --- Dessin ------------------------------------------------------------------

function drawRest(item, x) {
  if (item.value === 48) return glyph('rest2', x, 20);
  const base = isDotted(item.value) ? (item.value / 3) * 2 : item.value;
  const name = { 24: 'rest4', 12: 'rest8', 6: 'rest16', 3: 'rest32' }[base];
  const dot = isDotted(item.value) ? glyph('dot', x + GLYPHS[name][2] + 3, 15) : '';
  return glyph(name, x, 20) + dot;
}

/** Tetes, hampe et signes d'un instant. Rend aussi le haut occupe par les signes. */
function drawNote(measure, item, x, stemTop) {
  const out = [];
  const signs = new Set();
  const heads = [];
  const { step, value } = item;
  for (const { id, silent } of LANES) {
    const char = measure[id][step];
    if (silent || char === '-') continue;
    const [y, name, sign] = HEADS[id][char];
    heads.push({ y, name, id, char });
    if (id === 'k' && char === 'X') heads.push({ y: 45, name: 'headX', id, char: 'x' });
    if (sign) signs.add(sign);
  }
  heads.sort((a, b) => b.y - a.y);

  const stemX = x + HEAD_W - 0.6;
  let previous = null;
  for (const head of heads) {
    // Deux tetes a un degre d'ecart ne tiennent pas du meme cote de la hampe.
    head.shifted = !!previous && !previous.shifted && previous.y - head.y <= 5;
    previous = head;
    const hx = head.shifted ? stemX : x + (HEAD_W - GLYPHS[head.name][2]) / 2;
    out.push(glyph(head.name, hx, head.y));
    if (head.y <= -10) out.push(box(hx - 3, -10.6, HEAD_W + 6, 1.2)); // ligne supplementaire
    if (isDotted(value)) {
      const dy = head.y % 10 === 0 ? head.y - 5 : head.y;
      out.push(glyph('dot', stemX + (heads.some((h) => h.shifted) ? HEAD_W : 0) + 3.5, dy));
    }
    if (head.id === 's') {
      if (head.char === 'g') out.push(glyph('parenL', x - 5.4, 15), glyph('parenR', x + HEAD_W + 2.4, 15));
      if (head.char === 'b') out.push(glyph('tremolo', stemX, -17, 0.75));
      if (head.char === 'f') out.push(grace(x - 11, 1));
      if (head.char === 'd') out.push(grace(x - 18, 2));
    }
  }
  out.push(box(stemX - 0.6, stemTop, 1.2, heads[0].y - stemTop - (heads[0].name === 'head' ? 1.5 : 4)));

  let top = Math.min(stemTop, BEAM_Y) - 5;
  for (const sign of ['closed', 'open', 'accent']) {
    if (!signs.has(sign)) continue;
    const [, x0, x1, y0] = GLYPHS[sign];
    out.push(glyph(sign, x + HEAD_W / 2 - (x0 + x1) / 2 + 2, top));
    top += y0 - 3;
  }
  return { svg: out.join(''), top };
}

/** Petites notes : une barree (fla) ou deux ligaturees (ra). */
function grace(x, count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(glyph('head', x + i * 8.5, 15, 0.6), box(x + i * 8.5 + 6.4, -8, 0.8, 22));
  }
  if (count === 1) out.push(glyph('flag8', x + 6.4, -8, 0.5), `<path d="M${r(x + 2)} 3.5l11 -8 .6 .8 -11 8z"/>`);
  else out.push(box(x + 6.4, -8, 9.3, 3), box(x + 6.4, -3.6, 9.3, 3));
  return out.join('');
}

function drawBeams(run, stems) {
  if (run.length === 1) {
    const [item] = run;
    const name = ['', 'flag8', 'flag16', 'flag32'][flagsOf(item.value)];
    return name ? glyph(name, stems.get(item) - 0.6, BEAM_Y) : '';
  }
  const out = [];
  for (let level = 1; level <= 3; level++) {
    const y = BEAM_Y + (level - 1) * 7.5;
    for (let i = 0; i < run.length; i++) {
      if (flagsOf(run[i].value) < level) continue;
      let j = i;
      while (j + 1 < run.length && flagsOf(run[j + 1].value) >= level) j++;
      const x0 = stems.get(run[i]) - 0.6;
      if (j > i) out.push(box(x0, y, stems.get(run[j]) - x0 + 0.6, 5));
      else out.push(i === 0 ? box(x0, y, 8, 5) : box(x0 - 6.8, y, 8, 5)); // barre partielle
      i = j;
    }
  }
  return out.join('');
}

/** Dessine une mesure entre x0 et x0 + width. */
function drawMeasure(g, index, x0, width) {
  const measure = g.measures[index];
  const pad = 12;
  const perTick = (width - pad - 5) / measureTicks(g);
  const xAt = (tick) => x0 + pad + tick * perTick;
  const out = [];
  let top = BEAM_Y - 5;

  for (const group of rhythm(g, measure)) {
    const stems = new Map();
    const tops = new Map();
    const run = [];
    const flush = () => {
      if (run.length) out.push(drawBeams(run, stems));
      run.length = 0;
    };
    for (const item of group.items) {
      const x = xAt(item.tick);
      if (item.value === 'measure') {
        out.push(glyph('rest1', x0 + width / 2 - 5.6, 10));
      } else if (item.rest) {
        out.push(drawRest(item, x));
      } else {
        const note = drawNote(measure, item, x, BEAM_Y);
        stems.set(item, x + HEAD_W - 0.6);
        tops.set(item, note.top);
        top = Math.min(top, note.top);
        out.push(`<g class="note" data-m="${index}" data-s="${item.step}">${note.svg}</g>`);
        if (item.value >= 24) flush();
        else run.push(item);
      }
    }
    const beamedAll = run.length > 1 && run.length === group.items.length;
    flush();

    if (group.tuplet) {
      const y = Math.min(...tops.values(), BEAM_Y - 5) - 3;
      const name = `tuplet${group.tuplet}`;
      const from = xAt(group.items[0].tick) + (beamedAll ? HEAD_W : 0);
      const to = xAt(group.items.at(-1).tick) + HEAD_W;
      const mid = (from + to) / 2;
      const scale = 0.75;
      out.push(glyph(name, mid - 5, y, scale));
      if (!beamedAll) {
        const by = y - 5;
        out.push(box(from, by, mid - 9 - from, 1), box(from, by, 1, 5), box(mid + 9, by, to - mid - 9, 1), box(to - 1, by, 1, 5));
      }
      top = Math.min(top, y - 13);
    }
  }

  let bottom = 52;
  const letters = [...measure.st];
  if (letters.some((c) => c !== '-')) {
    bottom = STICKING_Y + 4;
    const per = stepTicks(g);
    letters.forEach((c, i) => {
      if (c === '-') return;
      const label = c === 'c' ? stepLabel(g, i) : STICKING[c];
      if (label) out.push(`<text x="${r(xAt(i * per) + HEAD_W / 2)}" y="${STICKING_Y}" text-anchor="middle" font-size="${label.length > 2 ? 9 : 12}" font-weight="600">${escapeXml(label)}</text>`);
    });
  }
  return { svg: out.join(''), top, bottom };
}

/** Largeur sans serrer : la plus petite distance entre deux notes doit rester lisible. */
function naturalWidth(g, measure) {
  const ticks = rhythm(g, measure).flatMap((group) => group.items.map((i) => i.tick));
  let gap = TICKS;
  for (let i = 1; i < ticks.length; i++) gap = Math.min(gap, ticks[i] - ticks[i - 1]);
  const room = /[fd]/.test(measure.s) ? 30 : /g/.test(measure.s) ? 21 : 17;
  return Math.max(110, 12 + measureTicks(g) * Math.max(room / gap, 1.3));
}

/**
 * Partition complete.
 * @param {object} g groove
 * @param {{ width: number, title?: boolean }} options `width` : largeur visee, en unites.
 * @returns {{ svg: string, width: number, height: number }}
 */
export function engrave(g, { width, title = false } = {}) {
  const signature = `${g.beats}`.length > 1 ? 34 : 20;
  const lead = (first) => (first ? 24 + signature : 4);
  const natural = g.measures.map((m) => naturalWidth(g, m));
  const total = Math.max(width, natural[0] + lead(true) + 2, ...natural.map((w) => w + lead(false) + 2));

  const lines = [];
  natural.forEach((w, i) => {
    const line = lines.at(-1);
    if (line && line.used + w + 2 <= total) {
      line.items.push(i);
      line.used += w;
    } else lines.push({ items: [i], used: lead(i === 0) + w });
  });

  const out = [];
  let y = 0;
  if (title && (g.title || g.author)) {
    if (g.title) out.push(`<text x="${total / 2}" y="20" text-anchor="middle" font-size="20" font-weight="700">${escapeXml(g.title)}</text>`);
    if (g.author) out.push(`<text x="${total - 2}" y="${g.title ? 38 : 20}" text-anchor="end" font-size="11">${escapeXml(g.author)}</text>`);
    y = 40;
  }
  if (title) {
    out.push(
      `<g transform="translate(2 ${y})">${glyph('head', 0, 14, 0.7)}${box(7.6, -5, 0.9, 18.5)}</g>` +
        `<text x="15" y="${y + 18}" font-size="13" font-weight="600">= ${g.tempo}${g.swing ? `  (swing ${g.swing} %)` : ''}</text>`,
    );
    y += 26;
  }

  lines.forEach((line, n) => {
    const start = lead(n === 0);
    const free = total - 1 - line.used;
    const last = n === lines.length - 1 && n > 0;
    // La derniere ligne n'est etiree que si elle est deja presque pleine.
    const stretch = last && line.used < total * 0.65 ? 1 : 1 + free / (line.used - start);
    let x = start;
    let top = BEAM_Y - 5;
    let bottom = 52;
    const body = [];
    const areas = [];
    for (const i of line.items) {
      const w = natural[i] * stretch;
      const drawn = drawMeasure(g, i, x, w);
      top = Math.min(top, drawn.top);
      bottom = Math.max(bottom, drawn.bottom);
      const end = i === g.measures.length - 1;
      areas.push([i, x, w]);
      body.push(drawn.svg, end ? box(x + w - 7, 0, 1.2, 40) + box(x + w - 4, 0, 4, 40) : box(x + w - 1.2, 0, 1.2, 40));
      x += w;
    }
    const staff = [0, 10, 20, 30, 40].map((ly) => box(0, ly - 0.45, x, 0.9)).join('');
    let head = '';
    if (n === 0) {
      const digits = (value, dy) => {
        const names = [...String(value)].map((d) => `time${d}`);
        const w = names.reduce((sum, name) => sum + GLYPHS[name][2], 0);
        let dx = 22 + (signature - 2 - w) / 2;
        return names
          .map((name) => {
            const part = glyph(name, dx, dy);
            dx += GLYPHS[name][2];
            return part;
          })
          .join('');
      };
      head = glyph('clef', 3, 20) + digits(g.beats, 10) + digits(g.unit, 30);
    }
    const height = bottom - top + 8;
    const hits = areas
      .map(([i, ax, w]) => `<rect class="area" data-m="${i}" x="${r(ax)}" y="${r(top)}" width="${r(w)}" height="${r(height)}" rx="4" fill="none"/>`)
      .join('');
    out.push(`<g transform="translate(0 ${r(y - top + 2)})">${hits}${staff}${head}${body.join('')}</g>`);
    y += height;
  });

  if (title && g.comments) {
    y += 14;
    for (const text of g.comments.split('\n')) {
      out.push(`<text x="2" y="${r(y)}" font-size="11">${escapeXml(text)}</text>`);
      y += 15;
    }
  }

  const height = Math.ceil(y + 4);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r(total)} ${height}" width="${r(total)}" height="${height}" ` +
    `fill="currentColor" font-family="sans-serif" role="img" aria-label="Partition">${out.join('')}</svg>`;
  return { svg, width: total, height };
}
