/**
 * La batterie, synthetisee : aucun echantillon a embarquer ni a licencier.
 * Chaque son est calcule une fois en memoire (Float32Array), puis rejoue tel quel.
 */

/** Bruit reproductible : le meme son a chaque lancement. */
function noiseSource(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2147483648 - 1;
  };
}

/** Filtre biquad (formules RBJ), applique sur place. */
function filter(data, rate, type, freq, q = 0.707) {
  const w = (2 * Math.PI * Math.min(freq, rate * 0.45)) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const [b0, b1, b2] = {
    low: [(1 - cos) / 2, 1 - cos, (1 - cos) / 2],
    high: [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2],
    band: [alpha, 0, -alpha],
  }[type];
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x = data[i];
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    data[i] = y;
  }
  return data;
}

const make = (rate, seconds, fn) => {
  const data = new Float32Array(Math.ceil(rate * seconds));
  for (let i = 0; i < data.length; i++) data[i] = fn(i / rate, i);
  return data;
};

const noise = (rate, seconds, seed, decay) => {
  const next = noiseSource(seed);
  return make(rate, seconds, (t) => next() * Math.exp(-t * decay));
};

function mix(...layers) {
  const out = new Float32Array(Math.max(...layers.map(([d]) => d.length)));
  for (const [data, gain] of layers) for (let i = 0; i < data.length; i++) out[i] += data[i] * gain;
  return out;
}

/** Amene la crete a `peak` et adoucit la toute fin pour eviter un clic. */
function finish(data, rate, peak) {
  let max = 0;
  for (const v of data) max = Math.max(max, Math.abs(v));
  const tail = Math.min(data.length, Math.floor(rate * 0.02));
  for (let i = 0; i < data.length; i++) {
    const left = data.length - i;
    data[i] *= (peak / (max || 1)) * (left < tail ? left / tail : 1);
  }
  return data;
}

/** Son de peau : une sinusoide dont la hauteur retombe apres l'impact. */
function drum(rate, seconds, base, drop, dropDecay, decay) {
  let phase = 0;
  return make(rate, seconds, (t) => {
    phase += (2 * Math.PI * base * (1 + drop * Math.exp(-t * dropDecay))) / rate;
    return Math.sin(phase) * Math.exp(-t * decay) * Math.min(1, t * 1500);
  });
}

/** Son de metal : des partiels inharmoniques, chacun avec sa decroissance. */
function metal(rate, seconds, seed, count, low, high, decay) {
  const next = noiseSource(seed);
  const out = new Float32Array(Math.ceil(rate * seconds));
  for (let p = 0; p < count; p++) {
    const freq = low * (high / low) ** ((next() + 1) / 2);
    const w = (2 * Math.PI * freq) / rate;
    const damp = Math.exp(-(decay * (0.6 + (next() + 1) * 0.5)) / rate);
    // Oscillateur recursif amorti : bien moins couteux qu'un sinus par echantillon.
    const k = 2 * damp * Math.cos(w);
    const d2 = damp * damp;
    let y1 = Math.sin(w * -1 + p), y2 = Math.sin(w * -2 + p);
    for (let i = 0; i < out.length; i++) {
      const y = k * y1 - d2 * y2;
      y2 = y1; y1 = y;
      out[i] += y;
    }
  }
  return out;
}

function snare(rate, { bright = 1, wires = 1, decay = 17, peak }) {
  const wire = filter(filter(noise(rate, 0.4, 11, decay), rate, 'high', 1400), rate, 'low', 9500 * bright);
  const snap = filter(noise(rate, 0.05, 12, 160), rate, 'band', 3200, 0.8);
  return finish(
    mix([drum(rate, 0.4, 188, 0.5, 60, 21), 0.75], [drum(rate, 0.3, 331, 0.2, 60, 30), 0.35], [wire, 0.9 * wires], [snap, 1.1 * bright]),
    rate,
    peak,
  );
}

function hihat(rate, seconds, decay, peak, cut = 6500) {
  const body = metal(rate, seconds, 21, 26, 3200, 13000, decay);
  const air = noise(rate, seconds, 22, decay * 1.1);
  return finish(filter(filter(mix([body, 0.09], [air, 0.55]), rate, 'high', cut), rate, 'high', cut * 0.7), rate, peak);
}

const RECIPES = {
  kick: (r) => finish(mix([drum(r, 0.45, 48, 2.6, 42, 9.5), 1], [filter(noise(r, 0.03, 1, 220), r, 'low', 3500), 0.5]), r, 0.95),
  snare: (r) => snare(r, { peak: 0.62 }),
  accent: (r) => snare(r, { bright: 1.35, decay: 14, peak: 0.95 }),
  ghost: (r) => snare(r, { bright: 0.55, wires: 0.8, decay: 26, peak: 0.17 }),
  xstick: (r) =>
    finish(mix([drum(r, 0.12, 1720, 0, 1, 75), 0.8], [drum(r, 0.12, 2560, 0, 1, 95), 0.4], [filter(noise(r, 0.05, 13, 180), r, 'band', 2200, 1.2), 1]), r, 0.5),
  hat: (r) => hihat(r, 0.16, 42, 0.3),
  hatAccent: (r) => hihat(r, 0.26, 24, 0.52, 5600),
  hatOpen: (r) => hihat(r, 1.1, 4.6, 0.38, 5600),
  hatFoot: (r) => hihat(r, 0.11, 60, 0.24, 4200),
  ride: (r) => finish(mix([metal(r, 1.8, 31, 34, 420, 9500, 2.6), 0.05], [drum(r, 0.5, 3150, 0, 1, 14), 0.4], [filter(noise(r, 0.03, 32, 200), r, 'high', 5000), 0.7]), r, 0.34),
  bell: (r) => {
    const partials = [588, 884, 1392, 2061, 2714, 3630].map((f, i) => [drum(r, 1.3, f, 0, 1, 3.4 + i), 1 / (1 + i * 0.35)]);
    return finish(mix(...partials, [filter(noise(r, 0.02, 33, 260), r, 'high', 4000), 0.8]), r, 0.38);
  },
  crash: (r) =>
    finish(mix([metal(r, 2.4, 41, 60, 320, 12000, 1.9), 0.06], [filter(noise(r, 2.4, 42, 2.6), r, 'high', 2600), 0.7]), r, 0.6),
  stacker: (r) => finish(mix([metal(r, 0.35, 43, 40, 700, 11000, 15), 0.08], [filter(noise(r, 0.35, 44, 17), r, 'high', 2800), 0.8]), r, 0.5),
  cowbell: (r) => {
    const square = (f) => make(r, 0.35, (t) => (Math.sin(2 * Math.PI * f * t) > 0 ? 1 : -1) * Math.exp(-t * 13));
    return finish(filter(mix([square(562), 0.6], [square(845), 0.5]), r, 'band', 1500, 0.7), r, 0.42);
  },
  tom1: (r) => tom(r, 172),
  tom2: (r) => tom(r, 136),
  tom3: (r) => tom(r, 108),
  tom4: (r) => tom(r, 80),
  click: (r) => finish(drum(r, 0.05, 1080, 0.25, 260, 85), r, 0.5),
  clickAccent: (r) => finish(drum(r, 0.06, 1720, 0.25, 260, 75), r, 0.7),
};

function tom(rate, freq) {
  return finish(mix([drum(rate, 0.7, freq, 0.55, 26, 6.2), 1], [filter(noise(rate, 0.04, 51, 150), rate, 'band', 1800, 0.7), 0.6]), rate, 0.8);
}

export const SOUND_NAMES = Object.keys(RECIPES);
export const synthesize = (name, rate) => RECIPES[name](rate);

/**
 * Ce qu'on entend pour chaque frappe : [[son, gain, decalage en secondes], ...].
 * `choke` : la frappe coupe le charley ouvert.
 */
const hit = (sound, gain = 1, at = 0) => [sound, gain, at];
export const VOICES = {
  hh: {
    x: [hit('hat')], X: [hit('hatAccent')], o: [hit('hatOpen')], '+': [hit('hat')], r: [hit('ride')], b: [hit('bell')],
    c: [hit('crash')], s: [hit('stacker')], m: [hit('cowbell')], n: [hit('click')], N: [hit('clickAccent')],
  },
  t1: { o: [hit('tom1')] },
  t2: { o: [hit('tom2')] },
  t3: { o: [hit('tom3')] },
  t4: { o: [hit('tom4')] },
  s: {
    o: [hit('snare')], O: [hit('accent')], g: [hit('ghost')], x: [hit('xstick')],
    f: [hit('ghost', 1.7, -0.03), hit('accent', 0.95)],
    d: [hit('ghost', 1.4, -0.058), hit('ghost', 1.6, -0.029), hit('snare')],
    b: [0, 1, 2, 3, 4, 5, 6].map((i) => hit('ghost', 2.6 * 0.8 ** i, i * 0.021)),
  },
  k: { o: [hit('kick')], x: [hit('hatFoot')], X: [hit('kick'), hit('hatFoot')] },
};
export const chokes = (lane, char) => (lane === 'hh' ? 'xXo+'.includes(char) : lane === 'k' && char !== 'o');
