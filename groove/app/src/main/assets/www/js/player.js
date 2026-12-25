/**
 * Lecture en boucle. Un minuteur programme les sons un peu a l'avance sur l'horloge
 * audio ; le groove est relu a chaque tic, donc une modification faite pendant la
 * lecture s'entend aussitot.
 */
import { MAX_TEMPO, measureTicks, stepTicks } from './model.js';
import { CLICK_OFFSETS, clickAt, notesAt, tickSeconds } from './timing.js';
import { SOUND_NAMES, VOICES, chokes, synthesize } from './sounds.js';

const AHEAD = 0.16; // secondes programmees d'avance
const PERIOD = 25; // ms entre deux passages

export const PRACTICE_DEFAULTS = {
  metronome: false,
  rate: 4, // clic a la noire, a la croche, a la double
  offset: '0',
  solo: false, // le clic seul, sans le groove
  countIn: true,
  speedUp: false,
  speedStep: 5,
  speedEvery: 4, // boucles
  speedMax: 140,
  gap: false,
  gapPlay: 3,
  gapRest: 1,
  metroVolume: 80,
};

export class Player {
  constructor() {
    this.playing = false;
    this.practice = { ...PRACTICE_DEFAULTS };
    this.volumes = {}; // piste -> 0..100
    this.muted = new Set();
    this.buffers = new Map();
    this.queue = [];
    this.onStop = () => {};
    this.onTempo = () => {};
  }

  /** Le contexte audio n'est cree qu'au premier geste, comme l'exige le navigateur. */
  context() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -8;
      limiter.ratio.value = 6;
      limiter.release.value = 0.12;
      limiter.connect(this.ctx.destination);
      this.out = limiter;
    }
    if (this.ctx.state !== 'running') this.ctx.resume();
    return this.ctx;
  }

  buffer(name) {
    if (!this.buffers.has(name)) {
      const data = synthesize(name, this.ctx.sampleRate);
      const buffer = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      buffer.copyToChannel(data, 0);
      this.buffers.set(name, buffer);
    }
    return this.buffers.get(name);
  }

  /** Prepare tous les sons avant de demarrer : pas d'a-coup au premier crash. */
  warm() {
    this.context();
    for (const name of SOUND_NAMES) this.buffer(name);
  }

  sound(name, gain, at) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.buffer(name);
    const level = this.ctx.createGain();
    level.gain.value = gain;
    source.connect(level).connect(this.bus ?? this.out);
    source.start(Math.max(at, this.ctx.currentTime));
    return level;
  }

  strike(lane, char, at, ignoreMute = false) {
    if (!VOICES[lane] || (!ignoreMute && this.muted.has(lane))) return;
    if (chokes(lane, char) && this.openHat) {
      this.openHat.gain.setTargetAtTime(0, Math.max(at, this.ctx.currentTime), 0.012);
      this.openHat = null;
    }
    const volume = (this.volumes[lane] ?? 100) / 100;
    for (const [name, gain, shift] of VOICES[lane][char]) {
      const level = this.sound(name, gain * volume, at + shift);
      if (name === 'hatOpen') this.openHat = level;
    }
  }

  /** Fait entendre une frappe qu'on vient de poser. */
  preview(lane, char) {
    if (this.playing || !VOICES[lane]) return;
    const ctx = this.context();
    this.bus = null;
    this.strike(lane, char, ctx.currentTime + 0.06, true);
  }

  /**
   * @param {() => object} groove rend le groove courant (relu en continu)
   * @param {{ measure?: number, loop?: () => number|null, plain?: boolean }} options
   *   `loop` : indice de la seule mesure a repeter, ou null pour tout le groove ;
   *   `plain` : ecoute simple, sans metronome ni exercices.
   */
  start(groove, { measure = 0, loop = () => null, plain = false } = {}) {
    this.stop();
    this.warm();
    this.groove = groove;
    this.loop = loop;
    this.plain = plain;
    this.playing = true;
    this.boost = 0;
    this.loops = 0;
    this.played = 0;
    this.queue = [];
    this.current = null;
    this.openHat = null;
    this.bus = this.ctx.createGain();
    this.bus.connect(this.out);
    this.tick = 0;
    this.measure = measure;
    this.counting = !plain && this.practice.countIn;
    this.time = this.ctx.currentTime + 0.12;
    this.timer = setInterval(() => this.pump(), PERIOD);
    this.pump();
  }

  stop() {
    if (!this.playing) return;
    clearInterval(this.timer);
    this.playing = false;
    this.queue = [];
    this.current = null;
    // Coupe aussi les sons deja programmes.
    const bus = this.bus;
    this.bus = null;
    bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.015);
    setTimeout(() => bus.disconnect(), 150);
    this.onStop();
  }

  /** Tempo entendu : celui du groove, plus l'acceleration de l'exercice. */
  tempo() {
    const g = this.groove();
    if (!this.boost) return g.tempo;
    return Math.min(MAX_TEMPO, Math.max(g.tempo, Math.min(this.practice.speedMax, g.tempo + this.boost)));
  }

  pump() {
    const now = this.ctx.currentTime;
    // Apres une suspension (appel, ecran eteint), repartir d'ici sans tout rattraper.
    if (this.time < now - 0.25) this.time = now + 0.05;
    while (this.playing && this.time < now + AHEAD) this.advance();
  }

  advance() {
    const g = this.groove();
    const p = this.practice;
    const length = measureTicks(g);
    if (this.tick >= length) this.nextMeasure(g);
    this.measure = Math.min(this.measure, g.measures.length - 1);
    const { tick, time } = this;

    if (this.counting) {
      const click = clickAt(g, tick);
      if (click) {
        this.sound(click === 'accent' ? 'clickAccent' : 'click', 1, time);
        this.countBeat = tick === 0 ? 1 : this.countBeat + 1;
        this.queue.push({ time, count: this.countBeat });
      }
    } else {
      const notes = notesAt(g, this.measure, tick);
      const silent = !this.plain && p.gap && this.played % (p.gapPlay + p.gapRest) >= p.gapPlay;
      if (notes) {
        this.queue.push({ time, measure: this.measure, step: tick / stepTicks(g), silent });
        if (!silent && !(p.solo && p.metronome && !this.plain)) for (const [lane, char] of notes) this.strike(lane, char, time);
      }
      if (!this.plain && p.metronome && !silent) {
        const offset = CLICK_OFFSETS.find(([id]) => id === p.offset)?.[2] ?? 0;
        const click = clickAt(g, tick, p.rate, p.rate === 4 ? offset : 0);
        if (click) this.sound(click === 'accent' ? 'clickAccent' : 'click', ((click === 'sub' ? 0.45 : 1) * p.metroVolume) / 80, time);
      }
    }
    this.time += tickSeconds(g, tick, this.tempo());
    this.tick++;
  }

  nextMeasure(g) {
    this.tick = 0;
    if (this.counting) {
      this.counting = false;
      return;
    }
    this.played++;
    const only = this.loop();
    const next = only ?? this.measure + 1;
    const wrapped = only != null || next >= g.measures.length;
    this.measure = wrapped && only == null ? 0 : next;
    if (wrapped) {
      this.loops++;
      const p = this.practice;
      if (!this.plain && p.speedUp && this.loops % p.speedEvery === 0 && g.tempo + this.boost < p.speedMax) {
        this.boost += p.speedStep;
        this.onTempo(this.tempo());
      }
    }
  }

  /** Ce qui s'entend maintenant : { measure, step } ou { count }, null si rien de nouveau. */
  poll() {
    if (!this.playing) return null;
    const latency = Math.min(0.3, this.ctx.outputLatency || this.ctx.baseLatency || 0);
    const heard = this.ctx.currentTime - latency;
    let latest = null;
    while (this.queue.length && this.queue[0].time <= heard) latest = this.queue.shift();
    if (latest) this.current = latest;
    return latest;
  }
}
