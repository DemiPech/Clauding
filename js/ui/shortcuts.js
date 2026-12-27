/** Raccourcis clavier et bulles d'aide, pour l'usage sur ordinateur. */
import { $, closeSheet, h, openSheet } from './dom.js';
import { goToMeasure } from './editor.js';
import { hideLibrary } from './library.js';
import { setTempo } from './practice.js';
import { session } from './session.js';

/** Vrai avec une souris ou un pave tactile : il y a alors presque toujours un clavier. */
export const hasKeyboard = () => matchMedia('(hover: hover) and (pointer: fine)').matches;

const SHORTCUTS = [
  ['Espace', 'Lire ou arrêter'],
  ['← →', 'Mesure précédente ou suivante'],
  ['↑ ↓', 'Tempo, de 1 en 1 (de 10 en 10 avec Maj)'],
  ['L', 'Répéter la mesure affichée'],
  ['M', 'Métronome'],
  ['G', 'Générer la grosse caisse'],
  ['Ctrl + Z', 'Annuler'],
  ['Ctrl + Y', 'Rétablir'],
  ['Ctrl + S', 'Enregistrer'],
  ['Échap', 'Fermer ou revenir'],
  ['Clic droit sur une case', 'Choisir la frappe'],
];

export function shortcutsSheet() {
  openSheet('Raccourcis clavier', SHORTCUTS.map(([keys, what]) => h('div', { class: 'row' }, h('span', {}, what), h('kbd', {}, keys))));
}

const click = (id) => $(`#${id}`).click();
const step = (by) => {
  const to = session.measure + by;
  if (to >= 0 && to < session.groove.measures.length) goToMeasure(to);
};
const tempo = (by) => (event) => setTempo(session.groove.tempo + by * (event.shiftKey ? 10 : 1));

const KEYS = {
  ' ': () => click('play-btn'),
  ArrowLeft: () => step(-1),
  ArrowRight: () => step(1),
  ArrowUp: tempo(1),
  ArrowDown: tempo(-1),
  l: () => click('loop-btn'),
  m: () => click('metronome-btn'),
  g: () => click('kick-btn'),
};
const CTRL_KEYS = {
  z: (event) => (event.shiftKey ? session.redo() : session.undo()),
  y: () => session.redo(),
  s: () => click('save-btn'),
};

const typing = (node) => node.matches?.('textarea, select, input:not([type=range], [type=checkbox])');

function onKey(event) {
  if (event.isComposing || event.altKey) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === 'Escape') {
    if (closeSheet() || hideLibrary()) event.preventDefault();
    return;
  }
  if (typing(event.target) || $('#editor').hidden) return;
  const ctrl = event.ctrlKey || event.metaKey;
  // Une feuille ouverte garde ses touches ; seul Ctrl + Z ou Y y a un sens.
  if (!$('#sheet').hidden && !(ctrl && key !== 's')) return;
  const run = (ctrl ? CTRL_KEYS : KEYS)[key];
  if (!run) return;
  event.preventDefault();
  if (event.repeat && !key.startsWith('Arrow') && !ctrl) return;
  // Sinon l'espace relache activerait aussi le dernier bouton clique.
  if (key === ' ') document.activeElement?.blur();
  run(event);
}

export function setupShortcuts() {
  window.addEventListener('keydown', onKey);
  if (!hasKeyboard()) return;
  const keys = { 'play-btn': 'Espace', 'undo-btn': 'Ctrl + Z', 'redo-btn': 'Ctrl + Y', 'save-btn': 'Ctrl + S', 'metronome-btn': 'M', 'loop-btn': 'L', 'tempo-up': '↑', 'tempo-down': '↓' };
  for (const button of document.querySelectorAll('.icon-btn, #play-btn')) {
    const label = button.id === 'play-btn' ? 'Lire ou arrêter' : button.getAttribute('aria-label');
    button.title = keys[button.id] ? `${label} (${keys[button.id]})` : label;
  }
}
