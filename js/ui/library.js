/** L'ecran "Mes grooves" : chercher, ecouter, ouvrir, ranger, sauvegarder. */
import { LANES, newGroove, newId, stepsPerMeasure } from '../model.js';
import { PRESETS, fromPreset, starter } from '../presets.js';
import { parseGrooveUrl } from '../gs-url.js';
import { openDocument } from '../bridge.js';
import { $, closeSheet, h, icon, openMenu, openSheet, toast } from './dom.js';
import { session, store } from './session.js';
import { saveBackup, shareMenu } from './share.js';

let player;
let tab = 'mine';
let tag = null; // tag choisi, '★' pour les favoris
let listening = null; // id du groove ecoute
const presets = PRESETS.map(fromPreset);
const COLORS = { hh: 'hh', s: 's', k: 'k', st: 'st' };

// --- Quitter le groove ouvert --------------------------------------------------

/** Execute `next`, en proposant d'abord d'enregistrer si le groove ouvert a change. */
export function guard(next) {
  if (!session.dirty()) return next();
  const title = session.groove.title ? `« ${session.groove.title} »` : 'Ce groove';
  openMenu(`${title} n'est pas enregistré`, [
    ['Enregistrer', () => saveGroove(next), { id: 'guard-save' }],
    ['Continuer sans enregistrer', next, { danger: true, id: 'guard-discard' }],
  ]);
}

/** Enregistre ; demande un titre la premiere fois. */
export function saveGroove(after = () => {}) {
  if (store.get(session.groove.id)) return finishSave(after);
  detailsSheet(session.groove, 'Enregistrer le groove', 'Enregistrer', (fields) => {
    session.edit((g) => Object.assign(g, fields));
    finishSave(after);
  });
}

function finishSave(after) {
  if (!session.save()) return toast("Échec de l'enregistrement : mémoire du téléphone pleine ?");
  toast(`« ${session.groove.title} » enregistré`);
  after();
}

export function saveCopy() {
  detailsSheet({ ...session.groove, title: session.groove.title && `${session.groove.title} (variante)` }, 'Enregistrer une copie', 'Enregistrer', (fields) => {
    session.edit((g) => {
      delete g.created;
      Object.assign(g, fields, { id: newId(), fav: false });
    });
    finishSave(() => {});
  });
}

const parseTags = (text) => [...new Set(text.split(',').map((t) => t.trim()).filter(Boolean))];

/** Titre, auteur, tags, notes. */
export function detailsSheet(g, heading, action, done) {
  const title = h('input', { id: 'field-title', type: 'text', placeholder: `Groove ${store.grooves.length + 1}`, autocomplete: 'off', maxlength: 120 });
  const author = h('input', { id: 'field-author', type: 'text', autocomplete: 'off', maxlength: 120 });
  const tags = h('input', { id: 'field-tags', type: 'text', placeholder: 'funk, échauffement', autocomplete: 'off', autocapitalize: 'off' });
  const comments = h('textarea', { id: 'field-comments', rows: 3 });
  title.value = g.title;
  author.value = g.author;
  tags.value = g.tags.join(', ');
  comments.value = g.comments;
  const known = allTags().filter((t) => !g.tags.includes(t));
  const form = h(
    'form',
    {
      class: 'form',
      onsubmit: (event) => {
        event.preventDefault();
        closeSheet({ chosen: true });
        done({
          title: title.value.trim() || title.placeholder,
          author: author.value.trim(),
          tags: parseTags(tags.value),
          comments: comments.value.trim(),
        });
      },
    },
    h('label', {}, 'Titre', title),
    h('label', {}, 'Tags, séparés par des virgules', tags),
    known.length > 0 &&
      h('div', { class: 'pills' }, known.slice(0, 12).map((t) => h('button', {
        type: 'button',
        class: 'pill',
        onclick: (event) => {
          tags.value = [...parseTags(tags.value), t].join(', ');
          event.currentTarget.remove();
        },
      }, `+ ${t}`))),
    h('label', {}, 'Auteur', author),
    h('label', {}, 'Notes', comments),
    h('button', { class: 'primary', type: 'submit', id: 'details-submit' }, action),
  );
  openSheet(heading, [form]);
  if (!g.title) title.focus();
}

// --- Liste --------------------------------------------------------------------

const allTags = () => [...new Set(store.grooves.flatMap((g) => g.tags))].sort((a, b) => a.localeCompare(b, 'fr'));
const fold = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function visibleGrooves() {
  const source = tab === 'mine' ? store.grooves : presets;
  const words = fold($('#search').value).split(/\s+/).filter(Boolean);
  const list = source.filter((g) => {
    if (tab === 'mine' && tag === '★' && !g.fav) return false;
    if (tab === 'mine' && tag && tag !== '★' && !g.tags.includes(tag)) return false;
    const text = fold([g.title, g.author, g.comments, ...g.tags].join(' '));
    return words.every((w) => text.includes(w));
  });
  const sort = $('#sort').value;
  if (sort === 'title') list.sort((a, b) => a.title.localeCompare(b.title, 'fr', { numeric: true }));
  else if (sort === 'tempo') list.sort((a, b) => a.tempo - b.tempo);
  else if (tab === 'mine') list.sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
  return list;
}

/** Vignette : la premiere mesure, un point par frappe. */
function thumbnail(g) {
  const steps = stepsPerMeasure(g);
  const m = g.measures[0];
  const rows = LANES.filter((l) => !l.silent && (!l.optional || g.lanes.includes(l.id)));
  const w = 120 / steps;
  const dot = Math.min(4.2, w * 0.42);
  const rowHeight = 36 / rows.length;
  const dots = rows.flatMap((lane, y) =>
    [...m[lane.id]].map((c, x) =>
      c === '-' ? '' : `<circle class="lane-${COLORS[lane.id] ?? 't'}" cx="${(x + 0.5) * w}" cy="${(y + 0.5) * rowHeight}" r="${c === 'g' ? dot * 0.55 : dot}"/>`,
    ),
  );
  return `<svg viewBox="0 0 120 36" aria-hidden="true">${dots.join('')}</svg>`;
}

function row(g) {
  const mine = tab === 'mine';
  const open = () => {
    stopListening();
    if (mine && g.id === session.groove.id) return hideLibrary();
    guard(() => {
      session.open(mine ? store.get(g.id) : { ...structuredClone(g), id: newId() }, { saved: true });
      hideLibrary();
    });
  };
  const playing = listening === g.id;
  return h(
    'div',
    { class: 'item', 'data-id': g.id },
    h('button', { class: 'icon-btn listen', 'aria-label': playing ? 'Arrêter' : `Écouter ${g.title}`, onclick: () => listen(g), html: icon(playing ? 'stop' : 'play') }),
    h(
      'button',
      { class: 'open', onclick: open },
      h('span', { class: 'name' }, g.fav && mine ? '★ ' : '', g.title || 'Sans titre'),
      h('span', { class: 'meta' }, [`${g.beats}/${g.unit}`, `${g.tempo} BPM`, g.measures.length > 1 && `${g.measures.length} mesures`, ...g.tags].filter(Boolean).join(' · ')),
      h('span', { class: 'thumb', html: thumbnail(g) }),
    ),
    mine && h('button', { class: 'icon-btn', 'aria-label': `Actions sur ${g.title}`, onclick: () => itemMenu(g), html: icon('more') }),
  );
}

function itemMenu(g) {
  const write = (ok) => (ok ? renderLibrary() : toast("Échec de l'enregistrement"));
  openMenu(g.title || 'Sans titre', [
    [g.fav ? 'Retirer des favoris' : 'Ajouter aux favoris', () => {
      write(store.patch(g.id, { fav: !g.fav }));
      if (session.groove.id === g.id) session.groove.fav = !g.fav;
    }, { id: 'item-fav' }],
    ['Titre, tags et notes', () =>
      detailsSheet(g, 'Titre, tags et notes', 'Enregistrer', (fields) => {
        // Le groove ouvert garde ses autres changements en cours.
        const clean = session.groove.id === g.id && !session.dirty();
        write(store.patch(g.id, fields));
        if (session.groove.id !== g.id) return;
        session.edit((draft) => Object.assign(draft, fields));
        if (clean) session.save();
        renderLibrary();
      }), { id: 'item-details' }],
    ['Dupliquer', () => {
      const { created, ...copy } = structuredClone(g);
      write(store.save({ ...copy, id: newId(), title: `${g.title} (copie)`, fav: false }));
    }, { id: 'item-duplicate' }],
    ['Partager ou exporter', () => shareMenu(g), { id: 'item-share' }],
    ['Supprimer', () => {
      const undo = store.remove(g.id);
      if (!undo) return toast('Échec de la suppression');
      // Encore ouvert dans l'editeur : il redevient un groove a enregistrer.
      const base = session.base;
      const wasOpen = session.groove.id === g.id;
      if (wasOpen) session.base = '';
      session.flushDraft();
      session.notify();
      renderLibrary();
      toast(`« ${g.title} » supprimé`, ['Annuler', () => {
        undo();
        if (wasOpen && session.groove.id === g.id) session.base = base;
        session.flushDraft();
        session.notify();
        renderLibrary();
      }]);
    }, { danger: true, id: 'item-delete' }],
  ]);
}

function listen(g) {
  const same = listening === g.id;
  stopListening();
  if (!same) {
    player.start(() => g, { plain: true });
    listening = g.id;
  }
  renderList();
}

function stopListening() {
  if (listening) player.stop();
  listening = null;
}

function renderList() {
  const list = visibleGrooves();
  const empty = store.grooves.length || tab !== 'mine'
    ? [h('p', {}, 'Aucun groove ne correspond.')]
    : [
        h('p', {}, 'Rien d’enregistré pour l’instant.'),
        h('p', {}, 'Les grooves que tu enregistres depuis l’éditeur arrivent ici. L’onglet Modèles en propose pour démarrer.'),
      ];
  $('#list').replaceChildren(...(list.length ? list.map(row) : [h('div', { class: 'empty' }, empty)]));
}

export function renderLibrary() {
  $('#tab-mine').setAttribute('aria-selected', String(tab === 'mine'));
  $('#tab-presets').setAttribute('aria-selected', String(tab === 'presets'));
  const tags = allTags();
  if (tag && tag !== '★' && !tags.includes(tag)) tag = null;
  const favs = store.grooves.some((g) => g.fav);
  if (tag === '★' && !favs) tag = null;
  const chips = tab === 'mine' ? [...(favs ? ['★'] : []), ...tags] : [];
  $('#tags').hidden = !chips.length;
  $('#tags').replaceChildren(
    ...chips.map((t) =>
      h('button', { class: 'chip', 'aria-pressed': String(t === tag), onclick: () => ((tag = t === tag ? null : t), renderLibrary()) }, t === '★' ? '★ Favoris' : t),
    ),
  );
  renderList();
}

// --- Entrees ------------------------------------------------------------------

/** Ouvre le groove contenu dans un texte (lien partage ou colle). */
export function openFromText(text) {
  const g = parseGrooveUrl(text);
  if (!g) {
    toast("Pas de lien Groove Scribe là-dedans. Un lien court ne marche pas : il faut le lien complet, avec « ?TimeSig=… »");
    return false;
  }
  guard(() => {
    stopListening();
    session.open(g, { saved: false });
    hideLibrary();
    toast(g.title ? `« ${g.title} » importé` : 'Groove importé');
  });
  return true;
}

function linkSheet() {
  const input = h('textarea', { id: 'field-link', rows: 4, placeholder: 'https://www.mikeslessons.com/groove/?TimeSig=4/4&…', autocapitalize: 'off', autocomplete: 'off' });
  openSheet('Importer un lien Groove Scribe', [
    h(
      'form',
      {
        class: 'form',
        onsubmit: (event) => {
          event.preventDefault();
          if (parseGrooveUrl(input.value)) closeSheet({ chosen: true });
          openFromText(input.value);
        },
      },
      h('label', {}, 'Colle le lien complet du groove', input),
      h('button', { class: 'primary', type: 'submit', id: 'link-submit' }, 'Ouvrir'),
    ),
  ]);
  input.focus();
}

async function restoreBackup() {
  const text = await openDocument();
  if (text == null) return;
  const result = store.importBackup(text);
  if (!result) return toast("Ce fichier n'est pas une sauvegarde de grooves");
  renderLibrary();
  toast(`${result.added} ajoutés, ${result.updated} mis à jour, ${result.skipped} déjà à jour`);
}

function newMenu() {
  const open = (g) => guard(() => {
    stopListening();
    session.open(g, { saved: true });
    hideLibrary();
  });
  openMenu('Nouveau groove', [
    ['Partir d’un rock de base', () => open(starter()), { id: 'new-starter' }],
    ['Partir d’une grille vide', () => open(newGroove()), { id: 'new-empty' }],
    ['Choisir un modèle', () => ((tab = 'presets'), renderLibrary()), { id: 'new-preset' }],
    ['Importer un lien Groove Scribe', linkSheet, { id: 'new-link' }],
  ]);
}

export function showLibrary() {
  player.stop();
  tab = 'mine';
  $('#editor').hidden = true;
  $('#library').hidden = false;
  renderLibrary();
}

export function hideLibrary() {
  if ($('#library').hidden) return false;
  stopListening();
  $('#library').hidden = true;
  $('#editor').hidden = false;
  session.notify();
  return true;
}

export function setupLibrary(p) {
  player = p;
  $('#library-back').innerHTML = icon('back');
  $('#library-more').innerHTML = icon('more');
  $('#library-back').onclick = hideLibrary;
  $('#library-more').onclick = () =>
    openMenu('Bibliothèque', [
      ['Importer un lien Groove Scribe', linkSheet, { id: 'lib-link' }],
      store.grooves.length && ['Sauvegarder dans un fichier', () => saveBackup(store.backup()), { id: 'lib-backup', detail: `${store.grooves.length} groove${store.grooves.length > 1 ? 's' : ''}` }],
      ['Restaurer une sauvegarde', restoreBackup, { id: 'lib-restore', detail: 'Complète la bibliothèque, sans rien effacer' }],
    ]);
  $('#tab-mine').onclick = () => ((tab = 'mine'), renderLibrary());
  $('#tab-presets').onclick = () => ((tab = 'presets'), renderLibrary());
  $('#search').oninput = renderList;
  $('#sort').value = store.settings.sort ?? 'recent';
  $('#sort').onchange = () => (store.saveSettings({ sort: $('#sort').value }), renderList());
  $('#new-btn').onclick = newMenu;
}
