/** Export MIDI : un fichier standard (format 0), percussions General MIDI sur le canal 10. */
import { measureTicks } from './model.js';
import { notesAt, tickStretch } from './timing.js';

const PPQ = 480;
const NORMAL = 88;
const ACCENT = 120;

/** piste + frappe -> [[note GM, velocite, decalage en tics MIDI], ...] */
const GM = {
  hh: {
    x: [[42, NORMAL]], X: [[42, ACCENT]], o: [[46, NORMAL]], '+': [[42, NORMAL]], r: [[51, NORMAL]], b: [[53, NORMAL]],
    c: [[49, ACCENT]], s: [[52, NORMAL]], m: [[56, NORMAL]], n: [[77, NORMAL]], N: [[76, ACCENT]],
  },
  t1: { o: [[48, NORMAL]] },
  t2: { o: [[47, NORMAL]] },
  t3: { o: [[45, NORMAL]] },
  t4: { o: [[43, NORMAL]] },
  s: {
    o: [[38, NORMAL]], O: [[38, ACCENT]], g: [[38, 32]], x: [[37, NORMAL]],
    f: [[38, 40, -30], [38, ACCENT]],
    d: [[38, 36, -60], [38, 40, -30], [38, NORMAL]],
    b: [[38, 80], [38, 60, 30], [38, 46, 60], [38, 34, 90]],
  },
  k: { o: [[36, NORMAL + 10]], x: [[44, NORMAL]], X: [[36, NORMAL + 10], [44, NORMAL]] },
};

function varLength(value) {
  const bytes = [value & 0x7f];
  while ((value >>= 7)) bytes.unshift((value & 0x7f) | 0x80);
  return bytes;
}

const u16 = (v) => [(v >> 8) & 255, v & 255];
const u32 = (v) => [...u16(v >>> 16), ...u16(v & 0xffff)];

/** @returns {Uint8Array} */
export function grooveToMidi(g) {
  const events = []; // [instant, ordre, octets]
  let now = 0;
  g.measures.forEach((_, m) => {
    for (let tick = 0; tick < measureTicks(g); tick++) {
      for (const [lane, char] of notesAt(g, m, tick) ?? []) {
        for (const [note, velocity, shift = 0] of GM[lane][char]) {
          const at = Math.max(0, Math.round(now + shift));
          events.push([at, 1, [0x99, note, velocity]], [at + 24, 0, [0x89, note, 0]]);
        }
      }
      now += (PPQ / 24) * tickStretch(g, tick);
    }
  });
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const name = [...new TextEncoder().encode(g.title || 'Groove')].slice(0, 120);
  const usPerQuarter = Math.round(60e6 / g.tempo);
  const track = [
    0, 0xff, 0x03, name.length, ...name,
    0, 0xff, 0x51, 3, ...u32(usPerQuarter).slice(1),
    0, 0xff, 0x58, 4, g.beats, Math.log2(g.unit), 24, 8,
  ];
  let last = 0;
  for (const [at, , bytes] of events) {
    track.push(...varLength(at - last), ...bytes);
    last = at;
  }
  track.push(...varLength(Math.max(0, Math.round(now) - last)), 0xff, 0x2f, 0);
  const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
  return new Uint8Array([
    ...ascii('MThd'), ...u32(6), ...u16(0), ...u16(1), ...u16(PPQ),
    ...ascii('MTrk'), ...u32(track.length), ...track,
  ]);
}
