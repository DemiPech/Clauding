/** Point d'entree : relie l'editeur, la lecture, la bibliotheque et Android. */
import { PRACTICE_DEFAULTS, Player } from '../player.js';
import { isAndroid, keepAwake, takeSharedText } from '../bridge.js';
import { isEmpty, newGroove } from '../model.js';
import { KIT_CHOICES } from '../sounds.js';
import { $, closeSheet, icon, openMenu, toast } from './dom.js';
import { goToMeasure, highlight, isFollowing, renderEditor, setFollowing, setupEditor } from './editor.js';
import { detailsSheet, guard, hideLibrary, openFromText, saveCopy, saveGroove, setupLibrary, showLibrary } from './library.js';
import { practiceSheet, setTempo, tempoSheet } from './practice.js';
import { session, store } from './session.js';
import { shareMenu } from './share.js';
import { hasKeyboard, setupShortcuts, shortcutsSheet } from './shortcuts.js';

const player = new Player();
const { settings } = store;
Object.assign(player.practice, PRACTICE_DEFAULTS, settings.practice);
Object.assign(player.volumes, settings.volumes);
for (const lane of settings.muted ?? []) player.muted.add(lane);
let loopMeasure = false;

// --- Lecture ------------------------------------------------------------------

function togglePlay() {
  if (player.playing) return player.stop();
  if (isEmpty(session.groove) && !player.practice.metronome) return toast('Le groove est vide : pose une première note');
  setFollowing(true);
  player.start(() => session.groove, { measure: session.measure, loop: () => (loopMeasure ? session.measure : null) });
  keepAwake(true);
  renderTransport();
  requestAnimationFrame(follow);
}

/** Suit la lecture : colonne eclairee, mesure affichee, decompte. */
function follow() {
  if (!player.playing) return;
  const now = player.poll();
  if (now?.count) {
    $('#count').textContent = now.count;
    $('#count').hidden = false;
  } else if (now) {
    $('#count').hidden = true;
    if (isFollowing() && !loopMeasure && now.measure !== session.measure) goToMeasure(now.measure, { byPlayer: true });
    highlight(now);
  }
  requestAnimationFrame(follow);
}

player.onStop = () => {
  keepAwake(false);
  highlight(null);
  $('#count').hidden = true;
  renderTransport();
};
player.onTempo = () => renderTransport();

function renderTransport() {
  const live = player.playing && !player.plain;
  $('#tempo').textContent = live ? player.tempo() : session.groove.tempo;
  $('#play-btn').innerHTML = icon(live ? 'stop' : 'play');
  $('#play-btn').setAttribute('aria-label', live ? 'Arrêter' : 'Lire');
  if ($('#kick-listen')) $('#kick-listen').textContent = live ? 'Arrêter' : 'Écouter';
  const p = player.practice;
  $('#metronome-btn').setAttribute('aria-pressed', String(p.metronome));
  $('#loop-btn').setAttribute('aria-pressed', String(loopMeasure));
  $('#practice-btn').dataset.on = p.speedUp || p.gap || (p.metronome && p.solo);
}

// --- Barre du haut --------------------------------------------------------------

function renderHeader() {
  const g = session.groove;
  const saved = !!store.get(g.id);
  const dirty = session.dirty();
  $('#title').textContent = g.title || 'Nouveau groove';
  $('#subtitle').textContent = !saved ? 'Pas encore enregistré' : dirty ? 'Modifié, à enregistrer' : 'Enregistré';
  $('#undo-btn').disabled = !session.past.length;
  $('#redo-btn').disabled = !session.future.length;
  $('#save-btn').dataset.dirty = dirty;
  $('#save-btn').dataset.saved = saved && !dirty;
}

function render() {
  if ($('#editor').hidden) return;
  renderHeader();
  renderEditor();
  renderTransport();
}

/** Le kit choisi, ou l'acoustique si le reglage ne correspond plus a rien. */
const kitName = () => (KIT_CHOICES.find(([id]) => id === settings.kit) ?? KIT_CHOICES[0])[0];

async function loadKit(id) {
  if (!(await player.load(id))) toast("Certains sons de batterie n'ont pas pu être chargés");
}

function kitMenu() {
  openMenu(
    'Sons de batterie',
    KIT_CHOICES.map(([id, name, detail]) => [name, async () => {
      store.saveSettings({ kit: id });
      await loadKit(id);
      player.preview('s', 'O');
    }, { detail, current: id === kitName(), id: `kit-${id}` }]),
  );
}

function moreMenu() {
  openMenu(session.groove.title || 'Nouveau groove', [
    ['Partager ou exporter', () => shareMenu(session.groove), { id: 'menu-share' }],
    ['Sons de batterie', kitMenu, { id: 'menu-kit', detail: KIT_CHOICES.find(([id]) => id === kitName())[1] }],
    ['Titre, tags et notes', () => detailsSheet(session.groove, 'Titre, tags et notes', 'Valider', (fields) => session.edit((g) => Object.assign(g, fields))), { id: 'menu-details' }],
    ['Enregistrer une copie', saveCopy, { id: 'menu-copy' }],
    hasKeyboard() && ['Raccourcis clavier', shortcutsSheet, { id: 'menu-shortcuts' }],
    ['Nouveau groove vide', () => guard(() => (player.stop(), session.open(newGroove(), { saved: true }))), { id: 'menu-new' }],
  ]);
}

// --- Appui prolonge sur - et + --------------------------------------------------

function holdable(button, by) {
  let timer;
  const stop = () => {
    clearTimeout(timer);
    session.endMerge();
  };
  const bump = () => setTempo(session.groove.tempo + by);
  button.addEventListener('pointerdown', (event) => {
    if (event.button > 0) return;
    let delay = 400;
    const again = () => {
      bump();
      timer = setTimeout(again, delay);
      delay = 70;
    };
    again();
  });
  for (const name of ['pointerup', 'pointerleave', 'pointercancel']) button.addEventListener(name, stop);
  button.addEventListener('click', (event) => event.detail === 0 && bump());
}

// --- Demarrage ------------------------------------------------------------------

for (const [id, name] of Object.entries({
  'library-btn': 'library', 'undo-btn': 'undo', 'redo-btn': 'redo', 'save-btn': 'save', 'more-btn': 'more',
  'metronome-btn': 'metronome', 'tempo-down': 'minus', 'tempo-up': 'plus', 'loop-btn': 'loop', 'practice-btn': 'practice',
})) $(`#${id}`).innerHTML = icon(name);

$('#library-btn').onclick = showLibrary;
$('#title-btn').onclick = () => detailsSheet(session.groove, 'Titre, tags et notes', 'Valider', (fields) => session.edit((g) => Object.assign(g, fields)));
$('#undo-btn').onclick = () => session.undo();
$('#redo-btn').onclick = () => session.redo();
$('#save-btn').onclick = () => (session.dirty() || !store.get(session.groove.id) ? saveGroove() : toast('Déjà enregistré'));
$('#more-btn').onclick = moreMenu;
$('#play-btn').onclick = togglePlay;
$('#tempo-btn').onclick = tempoSheet;
holdable($('#tempo-down'), -1);
holdable($('#tempo-up'), 1);
$('#metronome-btn').onclick = () => {
  player.practice.metronome = !player.practice.metronome;
  store.saveSettings({ practice: player.practice });
  renderTransport();
};
$('#loop-btn').onclick = () => {
  loopMeasure = !loopMeasure;
  if (!loopMeasure) setFollowing(true);
  renderTransport();
  toast(loopMeasure ? 'Répète la mesure affichée' : 'Joue toutes les mesures');
};
$('#practice-btn').onclick = () => practiceSheet(player, renderTransport);

setupEditor(player);
setupLibrary(player);
setupShortcuts();
session.onChange(render);
session.restore();
if (store.recovered) toast('Une partie de la bibliothèque était illisible. Une copie du fichier a été mise de côté.');

/** Bouton retour d'Android : ferme ce qui est ouvert ; faux quand il n'y a plus rien a fermer. */
window.__appBack = () => closeSheet() || hideLibrary();
window.__fileSaved = (ok) => toast(ok ? 'Fichier enregistré' : "Le fichier n'a pas pu être enregistré");
/** Un texte vient d'etre partage vers l'app. */
window.__androidShared = () => {
  const text = takeSharedText();
  if (text) openFromText(text);
};
window.__androidShared();
loadKit(kitName());

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  session.flushDraft();
  // Sur ordinateur, on peut jouer avec le groove depuis une autre fenetre.
  if (isAndroid() || !hasKeyboard()) player.stop();
});
