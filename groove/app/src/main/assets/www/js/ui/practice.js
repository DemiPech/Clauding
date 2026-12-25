/** Feuilles Tempo et Exercice : swing, metronome, acceleration, mesures muettes. */
import { MAX_TEMPO, MIN_TEMPO } from '../model.js';
import { CLICK_OFFSETS, canSwing } from '../timing.js';
import { h, openSheet } from './dom.js';
import { session, store } from './session.js';

export const clampTempo = (v) => Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, Math.round(v)));
export const setTempo = (value) => session.edit((g) => (g.tempo = clampTempo(value)), 'tempo');

/** Tempo moyen des derniers touchers ; une pause de 2 s recommence le compte. */
export function tapTempo(taps, now) {
  if (taps.length && now - taps.at(-1) > 2000) taps.length = 0;
  taps.push(now);
  if (taps.length > 8) taps.shift();
  return taps.length < 3 ? null : clampTempo(60000 / ((taps.at(-1) - taps[0]) / (taps.length - 1)));
}

export function tempoSheet() {
  const g = session.groove;
  const number = h('input', { type: 'number', id: 'tempo-number', min: MIN_TEMPO, max: MAX_TEMPO, inputmode: 'numeric' });
  const slider = h('input', { type: 'range', id: 'tempo-slider', min: 40, max: 240, 'aria-label': 'Tempo' });
  const show = () => (number.value = slider.value = session.groove.tempo);
  show();
  slider.oninput = () => (setTempo(+slider.value), show());
  number.onchange = () => (number.value && setTempo(+number.value), show());
  const taps = [];
  const tap = h('button', {
    class: 'tap',
    id: 'tap-tempo',
    onpointerdown: (event) => {
      const tempo = tapTempo(taps, event.timeStamp);
      if (tempo) setTempo(tempo), show();
    },
  }, 'Taper le tempo ici');

  const swingOut = h('output', {}, `${g.swing} %`);
  const swing = h('input', { type: 'range', id: 'swing-slider', min: 0, max: 60, 'aria-label': 'Swing' });
  swing.value = g.swing;
  swing.disabled = !canSwing(g);
  swing.oninput = () => {
    session.edit((draft) => (draft.swing = +swing.value), 'swing');
    swingOut.textContent = `${swing.value} %`;
  };
  openSheet('Tempo et swing', [
    h('div', { class: 'tempo-row' }, number, h('span', {}, 'BPM à la noire')),
    slider,
    tap,
    h('label', { class: 'row' }, h('span', {}, 'Swing'), swingOut),
    swing,
    h('p', { class: 'hint' }, canSwing(g) ? '33 % donne un ternaire exact.' : 'Le découpage est déjà ternaire : le swing ne s’applique pas.'),
  ], { dismissed: () => session.endMerge() });
}

export function practiceSheet(player, changed) {
  const p = player.practice;
  const set = (fields) => {
    Object.assign(p, fields);
    store.saveSettings({ practice: p });
    changed();
  };
  const toggle = (label, key, hint, details) => {
    const box = h('input', { type: 'checkbox', id: `practice-${key}` });
    box.checked = p[key];
    if (details) details.hidden = !p[key];
    box.onchange = () => {
      set({ [key]: box.checked });
      if (details) details.hidden = !box.checked;
    };
    return h('div', { class: 'option' }, h('label', { class: 'row' }, h('span', {}, label, hint && h('small', {}, hint)), box), details);
  };
  const stepper = (key, min, max, step, unit) => {
    const out = h('output', { id: `value-${key}` }, `${p[key]} ${unit}`);
    const move = (by) => {
      set({ [key]: Math.min(max, Math.max(min, p[key] + by)) });
      out.textContent = `${p[key]} ${unit}`;
    };
    return h('span', { class: 'stepper' }, h('button', { 'aria-label': 'Moins', onclick: () => move(-step) }, '−'), out, h('button', { 'aria-label': 'Plus', onclick: () => move(step) }, '+'));
  };
  const line = (label, control) => h('div', { class: 'row' }, h('span', {}, label), control);
  const select = (key, options, parse = String) => {
    const node = h('select', { id: `select-${key}` }, options.map(([value, name]) => h('option', { value }, name)));
    node.value = p[key];
    node.onchange = () => set({ [key]: parse(node.value) });
    return node;
  };
  const volume = h('input', { type: 'range', min: 10, max: 160, step: 5, 'aria-label': 'Volume du clic' });
  volume.value = p.metroVolume;
  volume.oninput = () => set({ metroVolume: +volume.value });

  const offset = line('Décalage du clic', select('offset', CLICK_OFFSETS));
  const rate = select('rate', [[4, 'À chaque temps'], [8, 'À la croche'], [16, 'À la double']], Number);
  const showOffset = () => (offset.hidden = p.rate !== 4);
  rate.addEventListener('change', showOffset);
  showOffset();

  openSheet('Exercice', [
    toggle('Métronome', 'metronome', null, h('div', {}, line('Clic', rate), offset, line('Volume', volume), toggle('Clic seul', 'solo', 'Le groove se tait, à toi de le jouer'))),
    toggle('Décompte', 'countIn', 'Une mesure de clic avant de partir'),
    toggle('Accélérer peu à peu', 'speedUp', null, h('div', {},
      line('Ajouter', stepper('speedStep', 1, 30, 1, 'BPM')),
      line('Toutes les', stepper('speedEvery', 1, 32, 1, 'boucles')),
      line('Jusqu’à', stepper('speedMax', 40, 300, 5, 'BPM')))),
    toggle('Mesures muettes', 'gap', 'Pour vérifier que tu gardes le tempo', h('div', {},
      line('Son pendant', stepper('gapPlay', 1, 16, 1, 'mes.')),
      line('Silence pendant', stepper('gapRest', 1, 16, 1, 'mes.')))),
  ]);
}
