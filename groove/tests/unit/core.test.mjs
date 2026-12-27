import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = '../../app/src/main/assets/www/js';
const M = await import(`${js}/model.js`);
const { parseGrooveUrl, grooveToUrl } = await import(`${js}/gs-url.js`);
const { rhythm, engrave } = await import(`${js}/notation.js`);
const { tickStretch, clickAt } = await import(`${js}/timing.js`);
const { grooveToMidi } = await import(`${js}/midi.js`);
const { KITS } = await import(`${js}/kit.js`);
const { PRESETS, fromPreset, starter } = await import(`${js}/presets.js`);
const { CLICKS, KIT_CHOICES, SOUND_NAMES, VOICES } = await import(`${js}/sounds.js`);

const make = (fields, ...measures) => {
  const g = M.newGroove(fields);
  g.measures = measures.map((m) => ({ ...M.blankMeasure(g), ...m }));
  return g;
};
const values = (g) => rhythm(g, g.measures[0]).map((group) => group.items.map((i) => (i.rest ? -i.value : i.value)));

test('lit un lien Groove Scribe', () => {
  const g = parseGrooveUrl(
    'Regarde : https://www.mikeslessons.com/groove/?TimeSig=4/4&Div=16&Title=Mon%20Groove&Author=Jo&Tempo=95&Swing=20&Measures=2&H=|x-x-x-x-x-x-x-x-|xXo+rbcsmnN-----|&S=|----O--g----O---|fdbx------------|&K=|o-------o-o-----|xX--------------|&T1=|----------------|--------------o-|',
  );
  assert.equal(g.title, 'Mon Groove');
  assert.deepEqual([g.author, g.tempo, g.swing, g.measures.length], ['Jo', 95, 20, 2]);
  assert.equal(g.measures[1].hh, 'xXo+rbcsmnN-----');
  assert.equal(g.measures[0].s, '----O--g----O---');
  assert.equal(g.measures[1].k, 'xX--------------');
  assert.deepEqual(g.lanes, ['t1']);
});

test('lit les barres encodees et remet a l’echelle une ligne plus fine', () => {
  const g = parseGrooveUrl('?TimeSig=4/4&Div=8&H=%7Cx-x-x-x-x-x-x-x-%7C&S=|--o---o-|&K=|o-o-|');
  assert.equal(g.measures[0].hh, 'xxxxxxxx');
  assert.equal(g.measures[0].k, 'o---o---');
});

test('refuse un texte sans groove, survit a un lien abime', () => {
  for (const bad of ['', null, 'bonjour', 'https://exemple.fr/?a=b']) assert.equal(parseGrooveUrl(bad), null);
  const g = parseGrooveUrl('?TimeSig=99/3&Div=7&Tempo=abc&Measures=-4&Title=%E0%A4%A&H=|zz??|');
  assert.ok(M.normalize(g));
});

test('ecrit puis relit chaque modele sans perte', () => {
  for (const p of PRESETS) {
    const g = fromPreset(p);
    const back = parseGrooveUrl(grooveToUrl(g));
    for (const key of ['title', 'tempo', 'swing', 'beats', 'unit', 'div', 'lanes', 'measures']) assert.deepEqual(back[key], g[key], `${p.title} : ${key}`);
  }
});

test('chaque modele est bien forme et se dessine', () => {
  for (const g of [...PRESETS.map(fromPreset), starter()]) {
    const { created, updated, ...clean } = M.normalize(g);
    assert.deepEqual(clean.measures, g.measures, g.title);
    assert.doesNotMatch(engrave(g, { width: 400, title: true }).svg, /NaN|undefined/);
  }
});

test('les temps couvrent toute la mesure, pour toutes les signatures', () => {
  for (const unit of [2, 4, 8, 16]) {
    for (let beats = 1; beats <= 15; beats++) {
      let at = 0;
      for (const [start, length] of M.beatGroups(beats, unit)) {
        assert.equal(start, at);
        at += length;
      }
      assert.equal(at, M.measureTicks({ beats, unit }), `${beats}/${unit}`);
      for (const [div] of M.DIVISIONS) {
        if (!M.divisionFits(div, beats, unit)) continue;
        const g = M.newGroove({ beats, unit, div });
        g.measures[0].k = `o${M.blankLine(g).slice(1)}`;
        assert.doesNotMatch(engrave(g, { width: 400 }).svg, /NaN|undefined/);
      }
    }
  }
  assert.deepEqual(M.beatGroups(7, 8), [[0, 24], [24, 24], [48, 36]]);
});

test('les figures remplissent exactement chaque temps', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [div] of M.DIVISIONS) {
    for (const [beats, unit] of [[4, 4], [6, 8], [7, 8], [5, 16]]) {
      if (!M.divisionFits(div, beats, unit)) continue;
      for (let n = 0; n < 60; n++) {
        const g = M.newGroove({ beats, unit, div });
        // Le decoupage mixte ne melange pas binaire et ternaire dans un meme temps.
        const keep = div === 48 ? (i) => i % (n % 2 ? 3 : 2) === 0 : () => true;
        g.measures[0].hh = [...M.blankLine(g)].map((_, i) => (keep(i) && random() < 0.4 ? 'x' : '-')).join('');
        for (const group of rhythm(g, g.measures[0])) {
          if (group.items[0].value === 'measure') continue;
          const written = group.items.reduce((sum, i) => sum + i.value, 0);
          assert.equal(written, group.length * (group.tuplet ? 1.5 : 1), `${div} ${beats}/${unit} ${g.measures[0].hh}`);
        }
      }
    }
  }
});

test('ecrit les bonnes figures', () => {
  assert.deepEqual(values(make({}, { hh: 'x--xx-----------' })), [[18, 6], [24], [-48]]);
  assert.deepEqual(values(make({}, { hh: '--x-------------' })), [[-12, 12], [-24], [-48]]);
  assert.deepEqual(values(make({ div: 12 }, { hh: 'x-xxxxx-----' })), [[24, 12], [12, 12, 12], [24], [-24]]);
  const [silent] = rhythm(M.newGroove(), M.newGroove().measures[0]);
  assert.equal(silent.items[0].value, 'measure');
});

test('changer de decoupage garde les temps, dans les deux sens', () => {
  const g = make({}, { hh: 'x-x-x-x-x-x-x-x-', s: '----O-------O---' });
  M.changeDivision(g, 32);
  assert.equal(g.measures[0].s.indexOf('O'), 8);
  M.changeDivision(g, 16);
  assert.equal(g.measures[0].hh, 'x-x-x-x-x-x-x-x-');
  M.changeDivision(g, 12);
  assert.equal(g.measures[0].s, '---O-----O--');
  assert.equal(g.measures[0].hh.replace(/-/g, '').length, 8);
});

test('changer de signature rend toujours un groove valide', () => {
  for (const [div] of M.DIVISIONS) {
    for (const [beats, unit] of [[3, 4], [7, 8], [5, 16], [3, 16], [3, 2]]) {
      const g = M.newGroove({ div });
      M.changeSignature(g, beats, unit);
      assert.ok(M.divisionFits(g.div, beats, unit), `${div} -> ${beats}/${unit} : ${g.div}`);
      assert.equal(g.measures[0].hh.length, M.stepsPerMeasure(g));
    }
  }
});

test('le swing deplace les contretemps, pas les temps', () => {
  for (const div of [8, 16, 32]) {
    const g = M.newGroove({ div, swing: 33 });
    let beat = 0;
    for (let t = 0; t < 24; t++) beat += tickStretch(g, t);
    assert.ok(Math.abs(beat - 24) < 1e-9);
  }
  assert.equal(tickStretch(M.newGroove({ div: 12, swing: 50 }), 0), 1);
});

test('le metronome suit les temps', () => {
  const clicks = (g, rate, offset) => Array.from({ length: M.measureTicks(g) }, (_, t) => clickAt(g, t, rate, offset)).filter(Boolean);
  assert.deepEqual(clicks(M.newGroove(), 4), ['accent', 'beat', 'beat', 'beat']);
  assert.deepEqual(clicks(M.newGroove({ beats: 6, unit: 8 }), 4), ['accent', 'beat']);
  assert.equal(clicks(M.newGroove(), 8).length, 8);
  assert.equal(clicks(M.newGroove(), 4, 12).length, 4);
});

test('MIDI : en-tete, longueur de piste et nombre de notes', () => {
  const midi = Buffer.from(grooveToMidi(make({ title: 'Été' }, { hh: 'x---------------', s: 'f---------------', k: 'X---------------' })));
  assert.equal(midi.toString('latin1', 0, 4), 'MThd');
  assert.equal(midi.readUInt32BE(18), midi.length - 22);
  assert.equal([...midi].filter((b) => b === 0x99).length, 5);
});

test('chaque frappe a un son, chaque son a ses fichiers', () => {
  for (const lane of M.LANES) if (!lane.silent) for (const [char] of lane.marks) for (const [name] of VOICES[lane.id][char]) assert.ok(SOUND_NAMES.includes(name));
  assert.deepEqual(KIT_CHOICES.map(([id]) => id).sort(), Object.keys(KITS).sort());
  for (const [kit, sounds] of Object.entries(KITS)) {
    const expected = Object.entries(sounds).flatMap(([name, takes]) => takes.map((_, i) => `${name}${i + 1}.ogg`));
    assert.deepEqual(fs.readdirSync(new URL(`../../app/src/main/assets/www/kit/${kit}`, import.meta.url)).sort(), expected.sort());
  }
  for (const make of Object.values(CLICKS)) assert.ok(make(48000).every((v) => Math.abs(v) <= 1));
});

test('un fichier abime est redresse ou refuse', () => {
  assert.equal(M.normalize(null), null);
  assert.equal(M.normalize({ measures: 'x' }), null);
  const g = M.normalize({ tempo: 'vite', measures: [{ hh: 'x<script>', s: 5 }, null] });
  assert.equal(g.tempo, 90);
  assert.equal(g.measures[0].hh.length, 16);
  assert.doesNotMatch(g.measures[0].hh, /</);
});

const { KICK_STYLES, STYLES, describeDraw, kickLines, newSeed } = await import(new URL('../../app/src/main/assets/www/js/kick.js', import.meta.url));
const kickModel = await import(new URL('../../app/src/main/assets/www/js/model.js', import.meta.url));
const DENSITIES = [0, 0.25, 0.5, 0.75, 1];

test('grosse caisse generee : valide partout, jouable, hors de la caisse claire', () => {
  const { DIVISIONS, divisionFits, newGroove, stepTicks, stepsPerMeasure, TICKS } = kickModel;
  for (const [beats, unit] of [[4, 4], [3, 4], [6, 8], [7, 8], [5, 4], [2, 2], [1, 4]]) {
    for (const [div] of DIVISIONS.filter(([d]) => divisionFits(d, beats, unit))) {
      for (const tempo of [60, 120, 220]) {
        const g = newGroove({ beats, unit, div, tempo });
        const steps = stepsPerMeasure(g);
        const middle = steps >> 1;
        g.measures[0].s = [...g.measures[0].s].map((_, i) => (i === middle && i ? 'O' : '-')).join('');
        for (const [style] of KICK_STYLES) {
          for (const density of DENSITIES) {
            for (let seed = 0; seed < 8; seed++) {
              const [line] = kickLines(g, [0], { style, density }, seed);
              const where = `${beats}/${unit} ${div} ${tempo} ${style} ${density} ${seed} ${line}`;
              assert.equal(line.length, steps, where);
              assert.equal(line[0], 'o', where);
              if (middle && density < STYLES[style].rolling) assert.equal(line[middle], '-', where);
              const hits = [...line].flatMap((c, i) => (c === 'o' ? [i] : []));
              const gaps = hits.map((h, i) => (((hits[i + 1] ?? steps) - h) * stepTicks(g) * 60) / tempo / TICKS);
              if (hits.length > 1) assert.ok(Math.min(...gaps) >= STYLES[style].feet.gap - 1e-6, where);
            }
          }
        }
      }
    }
  }
});

test('grosse caisse generee : la densite etoffe le meme motif, le pied de charley reste', () => {
  const g = kickModel.newGroove({ tempo: 110 });
  g.measures[0].s = '----O-------O---';
  g.measures[0].k = '--x-------------';
  for (const [style] of KICK_STYLES) {
    const mean = DENSITIES.map(() => 0);
    for (let seed = 0; seed < 300; seed++) {
      DENSITIES.forEach((density, i) => {
        const [line] = kickLines(g, [0], { style, density }, seed);
        assert.match(line[2], /[xX]/);
        assert.deepEqual(kickLines(g, [0], { style, density }, seed), [line]);
        mean[i] += line.replace(/[^oX]/g, '').length / 300;
      });
    }
    const seen = new Set(Array.from({ length: 300 }, (_, seed) => kickLines(g, [0], { style, density: 0.5 }, seed)[0]));
    assert.ok(seen.size >= 40, `${style} : ${seen.size} motifs`);
    assert.ok(mean.every((m, i) => !i || m > mean[i - 1]) && mean[4] > mean[0] * 2, `${style} ${mean}`);
  }
  g.measures[0].s = 'OOOOOOOOOOOOOOOO';
  assert.equal(newSeed(g, [0], { style: 'rock', density: 0.5 }), null);
});

const DJENT = STYLES.djent.families;
const seedsOf = (name) => Array.from({ length: 200 }, (_, seed) => seed).filter((seed) => describeDraw(empty(1), 1, { style: 'djent' }, seed).name === name);
const empty = (count, fields = { tempo: 120 }) => {
  const g = kickModel.newGroove(fields);
  g.measures[0].s = '-'.repeat(g.measures[0].s.length);
  while (g.measures.length < count) g.measures.push(structuredClone(g.measures[0]));
  return g;
};

test('djent : la boucle traverse les barres de mesure sans jamais se recaler', () => {
  const g = empty(5);
  const loops = DJENT.find((f) => f.name === 'Boucle décalée').groups;
  for (const seed of seedsOf('Boucle décalée')) {
    const text = kickLines(g, [0, 1, 2, 3, 4], { style: 'djent', density: 0 }, seed).join('');
    const starts = [...text].flatMap((c, i) => (c === 'o' ? [i] : []));
    const sizes = starts.slice(1).map((s, i) => s - starts[i]);
    assert.ok(loops.some((groups) => sizes.every((size, i) => size === groups[i % groups.length])), sizes.join());
  }
});

test('djent : toutes les familles sortent, et les riffs impairs retombent sur le 1', () => {
  for (const { name } of DJENT) assert.ok(seedsOf(name).length > 15, name);
  const g = empty(16);
  const all = g.measures.map((_, i) => i);
  for (const seed of seedsOf('Riff impair')) {
    const lines = kickLines(g, all, { style: 'djent', density: 0.5 }, seed);
    assert.deepEqual(lines.slice(8), lines.slice(0, 8));
    assert.notEqual(lines[0], lines[1], lines.join(' '));
  }
});

test('djent : les roulements restent soudes, avec un trou entre deux', () => {
  const g = empty(1);
  const kinds = new Set(seedsOf('Roulements').map((seed) => kickLines(g, [0], { style: 'djent', density: 0.8 }, seed)[0]));
  assert.ok(kinds.size >= 12, `${kinds.size} motifs`);
  for (const seed of seedsOf('Roulements')) {
    for (const density of DENSITIES) {
      const [text] = kickLines(g, [0], { style: 'djent', density }, seed);
      assert.match(text, /^o/);
      assert.match(text, /-/);
      // Au plus dense : des roulements d'au moins 3 coups, separes d'une ou deux cases.
      if (density === 1) assert.match(text, /^(o{3,}-{1,2})+o*$/);
    }
  }
});

test('djent : un coup sous la caisse claire est joue une double plus tot', () => {
  const g = empty(1);
  const bare = (seed) => kickLines(g, [0], { style: 'djent', density: 0.3 }, seed)[0];
  const hit = seedsOf('Boucle décalée').find((seed) => bare(seed)[10] === 'o' && bare(seed)[9] === '-');
  g.measures[0].s = '----------O-----';
  assert.equal(bare(hit).slice(9, 11), 'o-');
});

test('djent : le breakdown imprevisible ne se repete pas avant quatre mesures', () => {
  const g = empty(8);
  for (const seed of seedsOf('Breakdown imprévisible')) {
    const lines = kickLines(g, [0, 1, 2, 3, 4, 5, 6, 7], { style: 'djent', density: 0.8 }, seed);
    assert.deepEqual(lines.slice(4), lines.slice(0, 4));
    assert.ok(new Set(lines.slice(0, 4)).size >= 3, lines.join(' '));
  }
});

test('djent : la boucle parfaite se referme sur 1 a 16 mesures', () => {
  const options = { style: 'djent', density: 0.5, family: 'Boucle parfaite' };
  for (const fields of [{}, { beats: 3 }, { beats: 7, unit: 8 }, { beats: 5 }, { div: 12 }, { div: 8 }, { div: 32 }]) {
    for (let count = 1; count <= 16; count++) {
      const g = empty(count, { tempo: 90, ...fields });
      const all = g.measures.map((_, i) => i);
      const measure = kickModel.stepsPerMeasure(g);
      let exact = 0;
      for (let seed = 0; seed < 30; seed++) {
        const { loop, detail } = describeDraw(g, count, options, seed);
        const text = kickLines(g, all, options, seed).join('');
        const where = `${JSON.stringify(fields)} ${count} mesures, ${detail} : ${text}`;
        if (loop.turns < 2) continue;
        // Une case de la grille par pas de la boucle, ou deux en triples croches.
        const size = loop.size * (fields.div === 32 ? 2 : 1);
        const same = loop.rest ? (loop.turns - 1) * size : text.length;
        for (let i = 0; i < same; i++) assert.equal(text[i], text[i % size], where);
        if (loop.rest === 0) {
          assert.equal(text.length % size, 0, where);
          exact++;
        } else assert.notEqual(text.length % size, 0, where);
        if (count > 1) assert.notEqual(measure % size, 0, where);
      }
      if (!fields.div && !fields.beats && ![1, 2, 4, 8, 16].includes(count)) assert.equal(exact, 30, `${count} mesures : ${exact} justes`);
    }
  }
});
