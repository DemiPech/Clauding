/** Feuille du generateur de grosse caisse : genre, densite, tirage. */
import { stepTicks } from '../model.js';
import { KICK_STYLES, describeDraw, familyNames, hasKick, kickLines, newSeed } from '../kick.js';
import { $, h, openSheet, toast } from './dom.js';
import { session, store } from './session.js';

/** Dernier tirage : { seed, indices, lines }. Il n'est retouche que s'il est encore dans la piste. */
let drawn = null;

const written = (indices) => indices.map((i) => session.groove.measures[i]?.k).join();

export function kickSheet(player) {
  // La lecture peut changer de mesure pendant que la feuille est ouverte.
  const measure = session.measure;
  const count = session.groove.measures.length;
  const saved = store.settings.kick ?? {};
  const options = {
    style: KICK_STYLES.some(([id]) => id === saved.style) ? saved.style : 'rock',
    density: Number.isFinite(saved.density) ? Math.min(1, Math.max(0, saved.density)) : 0.5,
    family: saved.family ?? null,
  };
  const closes = () => options.family === 'Boucle parfaite' && familyNames(options.style).includes(options.family);
  // Une boucle parfaite se referme sur tout le groove.
  let all = count > 1 && closes();
  const indices = () => (all ? session.groove.measures.map((_, i) => i) : [measure]);

  const apply = (seed, merge) => {
    const where = indices();
    const lines = kickLines(session.groove, where, options, seed);
    if (!hasKick(lines)) return;
    session.edit((g) => where.forEach((index, i) => (g.measures[index].k = lines[i])), merge);
    describe(seed);
    drawn = { seed, indices: where.join(), lines: lines.join() };
  };
  const generate = () => {
    const seed = newSeed(session.groove, indices(), options);
    if (seed == null) return toast('Pas de place pour la grosse caisse : la caisse claire occupe tout');
    session.endMerge();
    apply(seed);
  };
  /** Genre ou densite : le tirage en place evolue ; des coups ecrits a la main ne bougent pas. */
  const adjust = (merge) => {
    const where = indices();
    if (drawn && drawn.indices === where.join() && drawn.lines === written(where)) apply(drawn.seed, merge);
  };
  const remember = () => store.saveSettings({ kick: { ...options } });

  const choice = (entries, current, pick) => {
    const row = h('div', { class: 'pills' });
    row.append(
      ...entries.map(([value, label, id]) =>
        h('button', {
          class: 'pill', id, 'aria-pressed': String(value === current),
          onclick: (event) => {
            for (const pill of row.children) pill.setAttribute('aria-pressed', String(pill === event.currentTarget));
            pick(value);
          },
        }, label),
      ),
    );
    return row;
  };
  const hint = h('p', { class: 'hint', id: 'kick-hint' });
  /** Le genre, ou la famille du motif tire quand le genre en a plusieurs. */
  const describe = (seed) => {
    const draw = seed != null && describeDraw(session.groove, indices().length, options, seed);
    hint.textContent = draw ? `Motif tiré : ${draw.name.toLowerCase()}${draw.detail ? ` (${draw.detail})` : ''}` : KICK_STYLES.find(([id]) => id === options.style)[2];
  };
  describe();
  const styles = choice(KICK_STYLES.map(([id, name]) => [id, name, `kick-${id}`]), options.style, (style) => {
    options.style = style;
    describe();
    showFamilies();
    remember();
    adjust();
  });
  const scope = count > 1 && choice([[false, `Mesure ${measure + 1}`, 'kick-one'], [true, `Les ${count} mesures`, 'kick-all']], all, (value) => (all = value));

  const families = h('select', { id: 'kick-family' });
  const familyRow = h('label', { class: 'row' }, h('span', {}, 'Type de motif'), families);
  const showFamilies = () => {
    const names = familyNames(options.style);
    familyRow.hidden = !names.length;
    families.replaceChildren(h('option', { value: '' }, 'Au hasard'), ...names.map((name) => h('option', { value: name }, name)));
    families.value = names.includes(options.family) ? options.family : '';
    if (closes()) coverAll();
  };
  const coverAll = () => scope && !all && scope.querySelector('#kick-all').click();
  families.onchange = () => {
    options.family = families.value || null;
    remember();
    describe();
    if (closes()) coverAll();
    adjust();
  };
  showFamilies();

  const density = h('input', { type: 'range', id: 'kick-density', min: 0, max: 100, step: 5, 'aria-label': 'Densité de la grosse caisse' });
  density.value = options.density * 100;
  density.oninput = () => {
    options.density = density.value / 100;
    adjust('densite');
  };
  density.onchange = () => {
    session.endMerge();
    remember();
  };

  openSheet('Générer la grosse caisse', [
    styles,
    hint,
    familyRow,
    h('div', { class: 'ends' }, h('span', {}, 'Aéré'), h('span', {}, 'Dense')),
    density,
    scope && h('div', { class: 'scope' }, scope),
    h('div', { class: 'actions' },
      h('button', { class: 'pill', id: 'kick-listen', onclick: () => $('#play-btn').click() }, player.playing ? 'Arrêter' : 'Écouter'),
      h('button', { class: 'pill main', id: 'kick-generate', onclick: generate }, 'Générer')),
    stepTicks(session.groove) > 8 && h('p', { class: 'hint' }, 'En croches ou en noires, le choix est limité. Le découpage en doubles ouvre plus de motifs.'),
  ], { dismissed: () => session.endMerge(), clear: true });
}
