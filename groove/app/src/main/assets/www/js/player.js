/**
 * Lecture en boucle. Un minuteur programme les sons un peu a l'avance sur l'horloge
 * audio ; le groove est relu a chaque tic, donc une modification faite pendant la
 * lecture s'entend aussitot.
 */
import { MAX_TEMPO, measureTicks, stepTicks } from './model.js';
import { CLICK_OFFSETS, clickAt, notesAt, tickSeconds } from './timing.js';
import { VOICES, chokes, loadSounds } from './sounds.js';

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
    this.sounds = new Map(); // son -> prises
    this.turns = {}; // son -> nombre de fois joue
    this.queue = [];
    this.onStop = () => {};
    this.onTempo = () => {};
  }

  /**
   * Charge un kit, une seule fois ; l'ancien joue jusqu'a ce que le nouveau soit pret.
   * @returns {Promise<boolean>} faux s'il manque un son.
   */
  load(kit = this.kit ?? 'acoustic') {
    if (kit === this.kit) return this.loading;
    this.kit = kit;
    const loading = loadSounds(kit).then((sounds) => {
      if (this.loading !== loading) return this.loading; // un autre kit a ete choisi entre-temps
      this.sounds = sounds;
      return [...sounds.values()].every((takes) => takes.length);
    });
    this.loading = loading;
    return loading;
  }

  /** Branche la sortie : un limiteur doux, puis de la marge (il remonte lui-meme le niveau). */
  connect(ctx) {
    this.ctx = ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.12;
    const level = ctx.createGain();
    level.gain.value = 0.54;
    limiter.connect(level).connect(ctx.destination);
    this.out = limiter;
  }

  /** Le contexte audio n'est cree qu'au premier geste, comme l'exige le navigateur. */
  context() {
    if (!this.ctx) this.connect(new AudioContext({ latencyHint: 'interactive' }));
    if (this.ctx.state !== 'running') this.ctx.resume();
    return this.ctx;
  }

  /** Joue un son ; `at` est l'instant de l'attaque. Les prises alternent d'un coup a l'autre. */
  sound(name, gain, at) {
    const takes = this.sounds.get(name);
    if (!takes?.length) return null;
    const turn = (this.turns[name] = (this.turns[name] ?? -1) + 1);
    const { buffer, attack } = takes[turn % takes.length];
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const level = this.ctx.createGain();
    level.gain.value = gain;
    source.connect(level).connect(this.bus ?? this.out);
    const from = at - attack;
    const late = Math.max(0, this.ctx.currentTime - from);
    source.start(from + late, late);
    return level;
  }

  strike(lane, char, at, ignoreMute = false) {
    if (!VOICES[lane] || (!ignoreMute && this.muted.has(lane))) return;
    if (chokes(lane, char) && this.openHat) {
      this.openHat.gain.setTargetAtTime(0, Math.max(at, this.ctx.currentTime), 0.02);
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
    this.strike(lane, char, ctx.currentTime + 0.055, true);
  }

  /**
   * @param {() => object} groove rend le groove courant (relu en continu)
   * @param {{ measure?: number, loop?: () => number|null, plain?: boolean }} options
   *   `loop` : indice de la seule mesure a repeter, ou null pour tout le groove ;
   *   `plain` : ecoute simple, sans metronome ni exercices.
   */
  start(groove, { measure = 0, loop = () => null, plain = false } = {}) {
    this.stop();
    this.context();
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
    const run = (this.run = {});
    // Les sons sont prets bien avant le premier appui, sauf juste apres le lancement.
    this.load().then(() => {
      if (this.run !== run) return;
      this.time = this.ctx.currentTime + 0.12;
      this.timer = setInterval(() => this.pump(), PERIOD);
      this.pump();
    });
  }

  stop() {
    if (!this.playing) return;
    clearInterval(this.timer);
    this.run = null;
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
