/**
 * Le deroulement d'un groove dans le temps, tic par tic. Fonctions pures, communes
 * a la lecture et a l'export MIDI : les deux jouent donc exactement la meme chose.
 */
import { LANES, TICKS, WHOLE, beatGroups, isTriplet, stepTicks } from './model.js';

export const canSwing = (g) => !isTriplet(g.div);

/**
 * Duree relative d'un tic (1 = sans swing). Le swing allonge la premiere moitie de
 * chaque paire (croches si le decoupage est en croches, doubles sinon) et raccourcit
 * la seconde d'autant : le temps, lui, ne bouge pas.
 */
export function tickStretch(g, tick) {
  if (!g.swing || !canSwing(g)) return 1;
  const half = g.div === 8 ? TICKS / 2 : TICKS / 4;
  return Math.floor(tick / half) % 2 === 0 ? 1 + g.swing / 100 : 1 - g.swing / 100;
}

/** Duree d'un tic en secondes ; le tempo est a la noire. */
export const tickSeconds = (g, tick, tempo = g.tempo) => (60 / tempo / TICKS) * tickStretch(g, tick);

/** Frappes d'un tic : [[piste, caractere], ...], ou null entre deux pas. */
export function notesAt(g, measure, tick) {
  const per = stepTicks(g);
  if (tick % per) return null;
  const step = tick / per;
  const notes = [];
  for (const { id, silent } of LANES) {
    const char = g.measures[measure][id][step];
    if (!silent && char !== '-') notes.push([id, char]);
  }
  return notes;
}

/** Decalages proposes pour le clic : nom -> tics apres le temps. */
export const CLICK_OFFSETS = [
  ['0', 'Sur le temps', 0],
  ['e', 'Sur le « e »', 6],
  ['&', 'Sur le « & »', 12],
  ['a', 'Sur le « a »', 18],
  ['t2', 'Sur la 2e du triolet', 8],
  ['t3', 'Sur la 3e du triolet', 16],
];

/**
 * Clic du metronome a ce tic : 'accent' (premier temps), 'beat', 'sub' ou null.
 * `rate` : 4 (temps), 8 ou 16.
 */
export function clickAt(g, tick, rate = 4, offset = 0) {
  if (rate === 4) {
    const groups = beatGroups(g.beats, g.unit);
    const hit = groups.findIndex(([start]) => start + offset === tick);
    if (hit < 0) return null;
    return hit === 0 && !offset ? 'accent' : 'beat';
  }
  if (tick === 0) return 'accent';
  if (beatGroups(g.beats, g.unit).some(([start]) => start === tick)) return 'beat';
  return tick % (WHOLE / rate) === 0 ? 'sub' : null;
}
