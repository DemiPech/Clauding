/** Petites briques d'interface : elements, icones, feuille du bas, bandeau. */
import { GLYPHS } from '../glyphs.js';

export const $ = (selector) => document.querySelector(selector);

/** h('button', { class, onclick, ... }, ...enfants) */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'html') node.innerHTML = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

const ICONS = {
  library: '<path d="M5 4v16M9.5 4v16M14 4.5l5.5 15"/>',
  undo: '<path d="M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11H9"/>',
  redo: '<path d="m16 5 4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h5"/>',
  save: '<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></g>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  minus: '<path d="M6 12h12"/>',
  plus: '<path d="M12 6v12M6 12h12"/>',
  play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1" fill="currentColor"/>',
  metronome: '<path d="M9 4h6l3.5 16h-13zM12 15l6-9M7 15h10"/>',
  loop: '<path d="M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1"/><path d="M12 10v4"/>',
  practice: '<path d="M4 19 9 12l4 3 7-10M15 5h5v5"/>',
  star: '<path d="m12 4 2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z"/>',
};
export const icon = (name) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

/** Symboles des frappes dans la grille : les memes signes que sur la partition. */
const MARKS = {
  st: { R: 'D', L: 'G', B: 'DG', c: '1&' },
  hh: {
    x: ['headX'], X: ['headX', 'accent'], o: ['headX', 'open'], '+': ['headX', 'closed'], r: 'R', b: ['headDiamond'],
    c: 'Cr', s: ['headCircleX'], m: ['headTriangle'], n: 'tic', N: 'TIC',
  },
  t1: { o: ['head'] },
  t2: { o: ['head'] },
  t3: { o: ['head'] },
  t4: { o: ['head'] },
  s: { o: ['head'], O: ['head', 'accent'], g: ['head', 'parens'], x: ['headX'], f: 'Fla', d: 'Ra', b: 'Bz' },
  k: { o: ['head'], x: ['headX'], X: ['head', 'foot'] },
};

export function markSvg(lane, char) {
  const mark = MARKS[lane][char];
  let body;
  if (typeof mark === 'string') {
    body = `<text x="15" y="${15 + (mark.length > 2 ? 4 : 5)}" text-anchor="middle" font-size="${mark.length > 2 ? 11 : 14}" font-weight="700">${mark.replace('&', '&amp;')}</text>`;
  } else {
    const [name, extra] = mark;
    const [path, x0, x1] = GLYPHS[name];
    const put = (d, x, y, s) => `<path d="${d}" transform="translate(${x} ${y}) scale(${s})"/>`;
    const above = extra === 'accent' || extra === 'open' || extra === 'closed';
    const cy = above ? 19 : extra === 'foot' ? 10 : 15;
    body = put(path, 15 - ((x0 + x1) / 2) * 1.15, cy, 1.15);
    if (above) body += put(GLYPHS[extra][0], 15 - (GLYPHS[extra][1] + GLYPHS[extra][2]) / 2, 11, 1);
    if (extra === 'parens') body += put(GLYPHS.parenL[0], 2.2, 15, 1.15) + put(GLYPHS.parenR[0], 24.4, 15, 1.15);
    if (extra === 'foot') body += put(GLYPHS.headX[0], 9.6, 21.5, 0.95);
  }
  return `<svg viewBox="0 0 30 30" fill="currentColor" aria-hidden="true">${body}</svg>`;
}

// --- Feuille du bas -----------------------------------------------------------

let onDismiss = null;

/** Ouvre une feuille. `content` : noeuds ; `dismissed` : appele si on la ferme sans choisir ;
 * `clear` : la partition reste lisible au-dessus. */
export function openSheet(title, content, { dismissed, clear } = {}) {
  closeSheet();
  onDismiss = dismissed ?? null;
  const panel = h(
    'div',
    { class: 'panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'panel-head' }, h('h2', {}, title), h('button', { class: 'text-btn', id: 'sheet-close', onclick: () => closeSheet() }, 'Fermer')),
    h('div', { class: 'panel-body' }, content),
  );
  const sheet = $('#sheet');
  sheet.replaceChildren(h('div', { class: clear ? 'scrim clear' : 'scrim', onclick: () => closeSheet() }), panel);
  sheet.hidden = false;
}

export function closeSheet({ chosen = false } = {}) {
  const sheet = $('#sheet');
  if (sheet.hidden) return false;
  sheet.hidden = true;
  sheet.replaceChildren();
  const callback = onDismiss;
  onDismiss = null;
  if (!chosen) callback?.();
  return true;
}

/** Liste d'actions : [libelle, action, { detail, danger, current, id }] */
export function menuItems(items) {
  return h(
    'div',
    { class: 'menu' },
    items.filter(Boolean).map(([label, action, { detail, danger, current, id } = {}]) =>
      h(
        'button',
        {
          id,
          class: danger ? 'danger' : null,
          'aria-current': current ? 'true' : null,
          onclick: () => {
            closeSheet({ chosen: true });
            action();
          },
        },
        h('span', {}, label),
        detail && h('small', {}, detail),
      ),
    ),
  );
}

export const openMenu = (title, items, options) => openSheet(title, menuItems(items), options);

// --- Bandeau ------------------------------------------------------------------

let toastTimer;
export function toast(message, action) {
  const node = $('#toast');
  node.replaceChildren(h('span', {}, message));
  if (action) {
    const [label, run] = action;
    node.append(
      h('button', { class: 'text-btn', onclick: () => ((node.hidden = true), run()) }, label),
    );
  }
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), action ? 7000 : 3200);
}
