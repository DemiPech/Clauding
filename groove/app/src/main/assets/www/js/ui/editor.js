/** L'ecran d'edition : partition, mesures, grille tactile, type de frappe. */
import {
  DIVISIONS, LANE, LANES, MAX_MEASURES, blankLine, blankMeasure, changeDivision, changeSignature, divisionFits, fill,
  insertMeasure, laneUsed, markOf, rotate, setStep, stepLabel, stepTicks, stepsPerMeasure, visibleLanes, TICKS, WHOLE,
} from '../model.js';
import { engrave } from '../notation.js';
import { $, closeSheet, h, icon, markSvg, openMenu, openSheet, toast } from './dom.js';
import { kickSheet } from './kick.js';
import { session, store } from './session.js';

const LONG_PRESS = 420;
const MIN_CELL = 32; // largeur minimale d'une case, en px : en dessous, on passe a la ligne
const LABEL_WIDTH = 62;

/** Frappe que pose un toucher, par piste. */
const brushes = Object.fromEntries(LANES.map((l) => [l.id, l.brush]));
let activeLane = 'hh';
let cells = []; // cells[pas] : cases de ce pas, toutes pistes
let player;
let followPlayback = true;

export const isFollowing = () => followPlayback;
export function setFollowing(on) {
  followPlayback = on;
}

// --- Partition ----------------------------------------------------------------

let scoreKey = '';
function renderScore() {
  const width = $('#score').clientWidth - 24;
  if (width <= 0) return;
  const key = JSON.stringify([width, session.groove]);
  if (key !== scoreKey) {
    scoreKey = key;
    const score = $('#score');
    const work = $('#work');
    const height = score.offsetHeight;
    const scroll = work.scrollTop;
    score.innerHTML = engrave(session.groove, { width: width / 0.86 }).svg;
    // Un accent ou une ligne de plus agrandit la partition : la grille reste sous le doigt.
    // Position absolue : en bout de course, le navigateur a deja recale la page.
    work.scrollTop = scroll + score.offsetHeight - height;
  }
  markCurrentMeasure();
}

function markCurrentMeasure({ scroll = true } = {}) {
  const score = $('#score');
  score.querySelectorAll('.area').forEach((a) => a.classList.toggle('current', +a.dataset.m === session.measure && session.groove.measures.length > 1));
  const area = score.querySelector('.area.current');
  if (!area || !scroll) return;
  const a = area.getBoundingClientRect();
  const s = score.getBoundingClientRect();
  if (a.top < s.top || a.bottom > s.bottom) score.scrollTop += a.top - s.top - (s.height - a.height) / 2;
}

// --- Mesures ------------------------------------------------------------------

export function goToMeasure(index, { byPlayer = false } = {}) {
  if (!byPlayer) followPlayback = false;
  if (index === session.measure) return;
  session.measure = index;
  renderMeasures();
  renderGrid();
  markCurrentMeasure();
}

function renderMeasures() {
  const g = session.groove;
  $('#measures').replaceChildren(
    ...g.measures.map((_, i) =>
      h(
        'button',
        {
          role: 'tab',
          class: 'measure',
          'data-measure': i,
          'aria-selected': String(i === session.measure),
          'aria-label': `Mesure ${i + 1}`,
          onclick: () => (i === session.measure ? measureMenu() : goToMeasure(i)),
        },
        String(i + 1),
      ),
    ),
    h('button', { class: 'measure add', id: 'measure-add', 'aria-label': 'Ajouter une mesure', onclick: addMeasure, html: icon('plus') }),
    h('button', { class: 'measure add', id: 'measure-menu', 'aria-label': 'Actions sur la mesure', onclick: measureMenu, html: icon('more') }),
  );
  // Defiler la barre seule : scrollIntoView ferait aussi remonter la grille.
  const bar = $('#measures');
  const tab = bar.querySelector('[aria-selected="true"]');
  const left = tab.offsetLeft - bar.offsetLeft;
  if (left < bar.scrollLeft) bar.scrollLeft = left;
  else if (left + tab.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = left + tab.offsetWidth - bar.clientWidth;
}

const full = () => toast(`${MAX_MEASURES} mesures au maximum`);

/** "+" recopie la mesure affichee : on part presque toujours d'une variante. */
function addMeasure() {
  const at = session.measure + 1;
  if (session.groove.measures.length >= MAX_MEASURES) return full();
  session.edit((g) => {
    insertMeasure(g, at, g.measures[at - 1]);
    session.measure = at;
  });
  followPlayback = false;
}

let clipboard = null;

function measureMenu() {
  const g = session.groove;
  const i = session.measure;
  const many = g.measures.length > 1;
  const move = (to) =>
    session.edit((draft) => {
      const [m] = draft.measures.splice(i, 1);
      draft.measures.splice(to, 0, m);
      session.measure = to;
    });
  const fits = clipboard && clipboard.hh.length === stepsPerMeasure(g) && clipboard.div === g.div;
  openMenu(`Mesure ${i + 1}`, [
    ['Dupliquer', addMeasure, { id: 'measure-duplicate' }],
    ['Insérer une mesure vide après', () => {
      if (g.measures.length >= MAX_MEASURES) return full();
      session.edit((draft) => {
        insertMeasure(draft, i + 1);
        session.measure = i + 1;
      });
    }, { id: 'measure-insert' }],
    ['Copier', () => ((clipboard = { ...g.measures[i], div: g.div }), toast('Mesure copiée'))],
    fits && ['Coller à la place', () => session.edit((draft) => {
      const { div, ...measure } = clipboard;
      draft.measures[i] = measure;
    })],
    i > 0 && ['Déplacer à gauche', () => move(i - 1)],
    i < g.measures.length - 1 && ['Déplacer à droite', () => move(i + 1)],
    ['Vider', () => session.edit((draft) => (draft.measures[i] = blankMeasure(draft))), { danger: true, id: 'measure-clear' }],
    many && ['Supprimer', () => session.edit((draft) => draft.measures.splice(i, 1)), { danger: true, id: 'measure-delete' }],
  ]);
}

// --- Grille -------------------------------------------------------------------

/** Pas par ligne : la mesure entiere si les cases restent assez larges, sinon des temps entiers. */
function stepsPerRow(g, width) {
  const steps = stepsPerMeasure(g);
  const beatTicks = g.unit <= 4 ? TICKS : g.unit === 8 && g.beats % 3 === 0 ? 36 : WHOLE / g.unit;
  const beat = Math.max(1, beatTicks / stepTicks(g));
  const beats = steps / beat;
  if (!Number.isInteger(beats)) return steps;
  for (let rows = 1; rows <= beats; rows++) {
    const perRow = Math.ceil(beats / rows) * beat;
    if (width / perRow >= MIN_CELL) return perRow;
  }
  return beat;
}

/** Met une case a jour sur place : la remplacer sous le doigt couperait le geste en cours. */
function paintCell(cell, lane, step, char) {
  if ((cell.dataset.mark ?? '-') !== char) {
    if (char === '-') delete cell.dataset.mark;
    else cell.dataset.mark = char;
    cell.innerHTML = char === '-' ? '' : markSvg(lane.id, char);
  }
  cell.setAttribute('aria-label', `${lane.name}, pas ${step + 1}${char === '-' ? '' : ` : ${markOf(lane.id, char)[1]}`}`);
}

let gridKey = '';
function renderGrid() {
  const g = session.groove;
  const grid = $('#grid');
  const lanes = visibleLanes(g);
  if (!lanes.some((l) => l.id === activeLane)) activeLane = 'hh';
  const steps = stepsPerMeasure(g);
  const perRow = stepsPerRow(g, grid.clientWidth - LABEL_WIDTH - 12);
  const measure = g.measures[session.measure];
  const beat = g.unit <= 4 ? TICKS : WHOLE / g.unit;

  const key = JSON.stringify([g.beats, g.unit, g.div, perRow, lanes.map((l) => [l.id, player.muted.has(l.id)])]);
  if (key === gridKey) {
    cells.forEach((column, i) => column.forEach((cell, n) => paintCell(cell, lanes[n], i, measure[lanes[n].id][i])));
    return;
  }
  gridKey = key;
  // Beaucoup de lignes : des cases moins hautes, pour garder la mesure entiere a l'ecran.
  grid.classList.toggle('dense', lanes.length * Math.ceil(steps / perRow) > 8);
  cells = Array.from({ length: steps }, () => []);

  const blocks = [];
  for (let from = 0; from < steps; from += perRow) {
    const block = h('div', { class: 'block', style: `--steps:${perRow}` });
    block.append(h('span', {}));
    for (let i = from; i < from + perRow; i++) {
      const strong = i < steps && (i * stepTicks(g)) % beat === 0;
      block.append(h('span', { class: strong ? 'count strong' : 'count' }, i < steps ? stepLabel(g, i) : ''));
    }
    for (const lane of lanes) {
      block.append(
        h(
          'button',
          {
            class: 'lane-label',
            'data-lane': lane.id,
            'data-muted': player.muted.has(lane.id) || null,
            'aria-label': `${lane.name} : options`,
            onclick: () => laneSheet(lane),
          },
          lane.short,
        ),
      );
      for (let i = from; i < Math.min(from + perRow, steps); i++) {
        const cell = h('button', { class: 'cell', 'data-lane': lane.id, 'data-step': i, 'data-beat': (i * stepTicks(g)) % beat === 0 || null });
        paintCell(cell, lane, i, measure[lane.id][i]);
        cells[i].push(cell);
        block.append(cell);
      }
      if (from + perRow > steps) block.append(...Array.from({ length: from + perRow - steps }, () => h('span')));
    }
    blocks.push(block);
  }
  grid.replaceChildren(...blocks);
}

/** Ecrit une case sans tout redessiner autour du doigt. */
function put(lane, step, char, merge) {
  if (session.groove.measures[session.measure][lane][step] === char) return;
  session.edit((g) => setStep(g, session.measure, lane, step, char), merge);
  if (char !== '-') player.preview(lane, char);
}

let gesture = null;
let rightClick = false;

function cellAt(x, y) {
  return document.elementFromPoint(x, y)?.closest?.('.cell');
}

function setupGestures() {
  const grid = $('#grid');
  grid.addEventListener('pointerdown', (event) => {
    const cell = event.target.closest('.cell');
    rightClick = event.pointerType === 'mouse' && event.button === 2;
    if (!cell || gesture || event.button > 0) return;
    const { lane, step } = cell.dataset;
    const current = session.groove.measures[session.measure][lane][+step];
    // Meme frappe : on efface. Autre frappe ou case vide : on pose la frappe choisie.
    const char = current === brushes[lane] ? '-' : brushes[lane];
    gesture = { id: event.pointerId, lane, first: +step, char, painted: false, merge: `trait-${event.timeStamp}` };
    gesture.timer = setTimeout(() => {
      gesture = null;
      setActiveLane(lane);
      pickMark(lane, +step);
    }, LONG_PRESS);
  });
  grid.addEventListener('pointermove', (event) => {
    if (!gesture || event.pointerId !== gesture.id) return;
    const cell = cellAt(event.clientX, event.clientY);
    if (!cell || cell.dataset.lane !== gesture.lane) return;
    const step = +cell.dataset.step;
    if (step === gesture.first && !gesture.painted) return;
    clearTimeout(gesture.timer);
    if (!gesture.painted) {
      gesture.painted = true;
      setActiveLane(gesture.lane);
      put(gesture.lane, gesture.first, gesture.char, gesture.merge);
    }
    put(gesture.lane, step, gesture.char, gesture.merge);
  });
  const end = (event, cancelled) => {
    if (!gesture || event.pointerId !== gesture.id) return;
    const { lane, first, char, painted, timer, merge } = gesture;
    clearTimeout(timer);
    gesture = null;
    if (!painted && !cancelled) {
      setActiveLane(lane);
      put(lane, first, char, merge);
    }
    session.endMerge();
  };
  // Le doigt peut finir hors de la grille, qui est redessinee pendant le trait.
  window.addEventListener('pointerup', (event) => end(event, false));
  window.addEventListener('pointercancel', (event) => end(event, true));
  // Clic droit : le choix de frappe de l'appui long. Le menu du doigt, lui, est ignore.
  grid.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const cell = rightClick && !gesture && event.target.closest('.cell');
    rightClick = false;
    if (!cell) return;
    setActiveLane(cell.dataset.lane);
    pickMark(cell.dataset.lane, +cell.dataset.step);
  });
  // Clavier et lecteurs d'ecran : un clic sans pointeur.
  grid.addEventListener('click', (event) => {
    const cell = event.target.closest('.cell');
    if (!cell || event.detail !== 0) return;
    const { lane, step } = cell.dataset;
    const current = session.groove.measures[session.measure][lane][+step];
    setActiveLane(lane);
    put(lane, +step, current === brushes[lane] ? '-' : brushes[lane]);
  });
}

/** Appui long : choisir la frappe de cette case, sans changer la frappe par defaut. */
function pickMark(lane, step) {
  const current = session.groove.measures[session.measure][lane][step];
  openSheet(LANE[lane].name, [
    h(
      'div',
      { class: 'marks' },
      [...LANE[lane].marks, ['-', 'Rien']].map(([char, name]) =>
        h(
          'button',
          {
            class: 'mark',
            'data-lane': lane,
            'data-char': char,
            'aria-pressed': String(char === current),
            onclick: () => {
              closeSheet({ chosen: true });
              put(lane, step, char);
            },
          },
          h('span', { class: 'swatch', html: char === '-' ? '' : markSvg(lane, char) }),
          name,
        ),
      ),
    ),
  ]);
}

// --- Type de frappe -----------------------------------------------------------

function setActiveLane(id) {
  if (activeLane === id) return;
  activeLane = id;
  renderBrushes();
}

function renderBrushes() {
  const lane = LANE[activeLane];
  const bar = $('#brushes');
  bar.dataset.lane = lane.id;
  bar.replaceChildren(
    h('span', { class: 'brush-lane' }, lane.short),
    ...lane.marks.map(([char, name]) =>
      h(
        'button',
        {
          class: 'brush',
          'data-char': char,
          'aria-pressed': String(brushes[lane.id] === char),
          onclick: () => {
            brushes[lane.id] = char;
            renderBrushes();
            player.preview(lane.id, char);
          },
        },
        h('span', { class: 'swatch', html: markSvg(lane.id, char) }),
        name,
      ),
    ),
  );
  bar.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// --- Pistes -------------------------------------------------------------------

function laneSheet(lane) {
  setActiveLane(lane.id);
  const i = session.measure;
  const brush = brushes[lane.id];
  const write = (make) => session.edit((g) => (g.measures[i][lane.id] = make(g)));
  const quick = lane.id === 'st'
    ? [['Alterner D G D G', 'alternate'], ['Tout à droite', 'all', 'R'], ['Tout à gauche', 'all', 'L'], ['Compter', 'all', 'c']]
    : [['Tous les pas', 'all'], ['Croches', 'eighths'], ['Sur les temps', 'beats'], ['Contretemps', 'offbeats']];
  const button = (label, action, props = {}) => h('button', { class: 'pill', onclick: action, ...props }, label);

  const body = [
    lane.id === 'k' && h('div', { class: 'pills' }, button('Générer selon un genre', () => kickSheet(player), { id: 'lane-generate' })),
    h('h3', {}, `Remplir la mesure ${i + 1}`),
    h('div', { class: 'pills' }, quick.map(([label, kind, char]) => button(label, () => write((g) => fill(g, lane.id, kind, char ?? brush)), { 'data-fill': kind }))),
    h('h3', {}, 'Décaler et vider'),
    h(
      'div',
      { class: 'pills' },
      button('← Un pas', () => write((g) => rotate(g.measures[i][lane.id], -1))),
      button('Un pas →', () => write((g) => rotate(g.measures[i][lane.id], 1)), { id: 'lane-shift' }),
      button('Vider', () => write(blankLine), { id: 'lane-clear' }),
      session.groove.measures.length > 1 &&
        button('Copier sur toutes les mesures', () => {
          session.edit((g) => g.measures.forEach((m) => (m[lane.id] = g.measures[i][lane.id])));
          toast(`${lane.name} : copié sur toutes les mesures`);
        }),
      lane.id === 'st' &&
        button('Inverser D et G', () => write((g) => g.measures[i].st.replace(/[RL]/g, (c) => (c === 'R' ? 'L' : 'R')))),
    ),
  ];
  if (!lane.silent) {
    const mute = h('input', { type: 'checkbox', id: 'lane-mute' });
    mute.checked = player.muted.has(lane.id);
    mute.onchange = () => {
      if (mute.checked) player.muted.add(lane.id);
      else player.muted.delete(lane.id);
      store.saveSettings({ muted: [...player.muted] });
      renderGrid();
    };
    const volume = h('input', { type: 'range', min: 0, max: 150, step: 5, id: 'lane-volume' });
    volume.value = player.volumes[lane.id] ?? 100;
    volume.oninput = () => (player.volumes[lane.id] = +volume.value);
    volume.onchange = () => {
      store.saveSettings({ volumes: player.volumes });
      player.preview(lane.id, brush);
    };
    body.push(
      h('h3', {}, 'Son'),
      h('label', { class: 'row' }, h('span', {}, 'Volume'), volume),
      h('label', { class: 'row' }, h('span', {}, 'Couper cette piste'), mute),
    );
  }
  openSheet(lane.name, body);
}

function lanesSheet() {
  openSheet(
    'Pistes affichées',
    LANES.filter((l) => l.optional).map((lane) => {
      const box = h('input', { type: 'checkbox', 'data-lane-toggle': lane.id });
      box.checked = session.groove.lanes.includes(lane.id);
      box.onchange = () => {
        const used = laneUsed(session.groove, lane.id);
        session.edit((g) => {
          if (box.checked) g.lanes.push(lane.id);
          else {
            g.lanes = g.lanes.filter((id) => id !== lane.id);
            for (const m of g.measures) m[lane.id] = blankLine(g);
          }
        });
        if (box.checked) setActiveLane(lane.id);
        else if (used) toast(`${lane.name} : piste retirée avec ses notes`, ['Annuler', () => session.undo()]);
      };
      return h('label', { class: 'row' }, h('span', {}, lane.name), box);
    }),
  );
}

// --- Mesure et decoupage --------------------------------------------------------

function signatureSheet() {
  const g = session.groove;
  let { beats, unit } = g;
  const apply = () => {
    session.edit((draft) => changeSignature(draft, beats, unit), 'signature');
    draw();
  };
  const body = h('div');
  const draw = () => {
    const option = (label, on, pick) =>
      h('button', { class: 'pill', 'aria-pressed': String(on), 'data-value': label, onclick: () => (pick(), apply()) }, label);
    body.replaceChildren(
      h('h3', {}, 'Courantes'),
      h(
        'div',
        { class: 'pills', id: 'sig-common' },
        ['4/4', '3/4', '2/4', '5/4', '6/8', '7/8', '12/8'].map((s) => {
          const [b, u] = s.split('/').map(Number);
          return option(s, b === beats && u === unit, () => ([beats, unit] = [b, u]));
        }),
      ),
      h('h3', {}, 'Temps par mesure'),
      h('div', { class: 'pills' }, Array.from({ length: 15 }, (_, i) => option(String(i + 1), i + 1 === beats, () => (beats = i + 1)))),
      h('h3', {}, 'Unité'),
      h('div', { class: 'pills' }, [[2, 'Blanche'], [4, 'Noire'], [8, 'Croche'], [16, 'Double']].map(([u, name]) => option(`${u} · ${name}`, u === unit, () => (unit = u)))),
    );
  };
  draw();
  openSheet('Mesure', [body], {});
}

function divisionSheet() {
  const g = session.groove;
  openMenu(
    'Découpage',
    DIVISIONS.map(([div, name]) => {
      const fits = divisionFits(div, g.beats, g.unit);
      return fits && [name, () => {
        const before = countNotes(g);
        session.edit((draft) => changeDivision(draft, div));
        const lost = before - countNotes(session.groove);
        if (lost > 0) toast(lost > 1 ? `${lost} notes ne tombent pas sur ce découpage` : 'Une note ne tombe pas sur ce découpage', ['Annuler', () => session.undo()]);
      }, { current: div === g.div, id: `div-${div}`, detail: `${(div / g.unit) * g.beats} pas par mesure` }];
    }),
  );
}

const countNotes = (g) => g.measures.reduce((sum, m) => sum + LANES.reduce((n, l) => n + m[l.id].replace(/-/g, '').length, 0), 0);

// --- Lecture ------------------------------------------------------------------

let lit = [];
export function highlight(position) {
  for (const node of lit) node.classList.remove('now');
  lit = [];
  if (!position) return;
  if (position.measure === session.measure) lit.push(...(cells[position.step] ?? []));
  const note = $(`#score .note[data-m="${position.measure}"][data-s="${position.step}"]`);
  if (note) lit.push(note);
  for (const node of lit) node.classList.add('now');
}

// --- Ensemble -----------------------------------------------------------------

export function renderEditor() {
  const g = session.groove;
  $('#signature-btn').textContent = `${g.beats}/${g.unit}`;
  $('#division-btn').textContent = DIVISIONS.find(([d]) => d === g.div)[1];
  renderMeasures();
  renderGrid();
  renderBrushes();
  renderScore();
}

export function setupEditor(p) {
  player = p;
  $('#signature-btn').onclick = signatureSheet;
  $('#division-btn').onclick = divisionSheet;
  $('#lanes-btn').onclick = lanesSheet;
  $('#kick-btn').onclick = () => kickSheet(player);
  $('#score').addEventListener('click', (event) => {
    const box = $('#score').getBoundingClientRect();
    const hit = [...$('#score').querySelectorAll('.area')].find((a) => {
      const r = a.getBoundingClientRect();
      return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
    });
    if (hit && event.clientY <= box.bottom) goToMeasure(+hit.dataset.m);
  });
  setupGestures();
  new ResizeObserver(() => {
    if (!session.groove || $('#editor').hidden) return;
    renderGrid();
    renderScore();
  }).observe($('#work'));
}
