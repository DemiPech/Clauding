import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { calls, cell, close, library, line, openApp, saveAs } from '../helpers/app.mjs';

after(close);

/** Un test sur sa propre page, qui ne doit lever aucune erreur JavaScript. */
const app = (name, run, options) =>
  test(name, async () => {
    const { page, context, errors } = await openApp(options);
    try {
      await run(page);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });

const LINK = 'https://www.mikeslessons.com/gscribe?TimeSig=4/4&Div=8&Title=Recu&Tempo=77&Measures=1&H=|xxxxxxxx|&S=|--O---O-|&K=|o---o---|';

app('toucher pose, retoucher efface, annuler revient', async (page) => {
  await page.tap(cell('k', 3));
  assert.equal(await line(page, 'k'), 'o--o----o-------');
  await page.tap(cell('k', 3));
  await page.click('#undo-btn');
  assert.equal(await line(page, 'k'), 'o--o----o-------');
  await page.click('#undo-btn');
  assert.equal(await line(page, 'k'), 'o-------o-------');
  await page.click('#redo-btn');
  assert.equal(await line(page, 'k'), 'o--o----o-------');
});

app('glisser peint plusieurs cases, annulees en une fois', async (page) => {
  const a = await page.locator(cell('hh', 1)).boundingBox();
  const b = await page.locator(cell('hh', 5)).boundingBox();
  await page.mouse.move(a.x + 10, a.y + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + 10, b.y + 10, { steps: 12 });
  await page.mouse.up();
  assert.equal(await line(page, 'hh'), 'xxxxxxx-x-x-x-x-');
  await page.click('#undo-btn');
  assert.equal(await line(page, 'hh'), 'x-x-x-x-x-x-x-x-');
});

app('type de frappe : la barre, puis l’appui long pour une seule case', async (page) => {
  await page.tap(cell('s', 7));
  await page.click('#brushes [data-char="g"]');
  await page.tap(cell('s', 9));
  assert.equal(await line(page, 's'), '----O--o-g--O---');
  await page.click(cell('hh', 14), { delay: 600 });
  await page.click('.mark[data-char="o"]');
  assert.equal(await line(page, 'hh'), 'x-x-x-x-x-x-x-o-');
});

app('mesures : ajouter une copie, supprimer', async (page) => {
  await page.click('#measure-add');
  await page.tap(cell('k', 6));
  await page.click('[data-measure="0"]');
  assert.equal(await line(page, 'k'), 'o-------o-------');
  await page.click('[data-measure="1"]');
  assert.equal(await line(page, 'k'), 'o-----o-o-------');
  await page.click('#measure-menu');
  await page.click('#measure-delete');
  assert.equal(await page.locator('[data-measure]').count(), 1);
});

app('signature, decoupage et pistes', async (page) => {
  await page.click('#signature-btn');
  await page.click('#sig-common [data-value="7/8"]');
  await page.click('#sheet-close');
  assert.equal((await line(page, 'hh')).length, 14);
  await page.click('#undo-btn');
  await page.click('#division-btn');
  await page.click('#div-12');
  assert.equal(await line(page, 's'), '---O-----O--');
  await page.click('#lanes-btn');
  await page.click('[data-lane-toggle="t1"]');
  await page.click('#sheet-close');
  await page.tap(cell('t1', 2));
  assert.equal(await line(page, 't1'), '--o---------');
});

app('enregistrer, relancer l’app, rouvrir', async (page) => {
  await page.tap(cell('k', 3));
  await saveAs(page, 'Mon funk', 'funk, lent');
  const [saved] = await library(page);
  assert.equal(saved.title, 'Mon funk');
  assert.deepEqual(saved.tags, ['funk', 'lent']);
  await page.tap(cell('k', 5));
  assert.match(await page.textContent('#subtitle'), /Modifié/);
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector('.cell');
  assert.equal(await line(page, 'k'), 'o--o-o--o-------', 'le brouillon survit');
  assert.match(await page.textContent('#subtitle'), /Modifié/);
  assert.equal((await library(page))[0].measures[0].k, 'o--o----o-------');
  await page.click('#save-btn');
  assert.equal((await library(page)).length, 1);
  assert.equal((await library(page))[0].measures[0].k, 'o--o-o--o-------');
});

app('changer de groove propose d’enregistrer', async (page) => {
  await page.tap(cell('k', 3));
  await page.click('#library-btn');
  await page.click('#new-btn');
  await page.click('#new-empty');
  await page.click('#guard-save');
  await page.fill('#field-title', 'Gardé');
  await page.click('#details-submit');
  await page.waitForSelector('#library', { state: 'hidden' });
  assert.equal(await line(page, 'hh'), '-'.repeat(16));
  assert.equal((await library(page))[0].title, 'Gardé');
});

app('bibliotheque : chercher, favori, dupliquer, supprimer et annuler', async (page) => {
  await saveAs(page, 'Été funk');
  await page.click('#library-btn');
  const act = async (id) => {
    await page.click('.item .icon-btn:last-child');
    await page.click(id);
  };
  await act('#item-fav');
  assert.equal((await library(page))[0].fav, true);
  await act('#item-duplicate');
  assert.equal(await page.locator('.item').count(), 2);
  await page.fill('#search', 'ete copie');
  assert.equal(await page.locator('.item').count(), 1);
  await act('#item-delete');
  assert.equal((await library(page)).length, 1);
  await page.click('#toast button');
  assert.equal((await library(page)).length, 2);
});

app('sauvegarde dans un fichier, puis restauration', async (page) => {
  await saveAs(page, 'Précieux');
  await page.click('#library-btn');
  await page.click('#library-more');
  await page.click('#lib-backup');
  const [[, , , base64]] = await calls(page, 'saveDocument');
  await page.click('.item .icon-btn:last-child');
  await page.click('#item-delete');
  assert.equal((await library(page)).length, 0);
  await page.evaluate((text) => (window.__backup = text), Buffer.from(base64, 'base64').toString());
  await page.click('#library-more');
  await page.click('#lib-restore');
  await page.waitForSelector('.item');
  assert.equal((await library(page))[0].title, 'Précieux');
});

app('lien partage depuis une autre app, puis copie du lien', async (page) => {
  assert.equal(await page.textContent('#title'), 'Recu');
  assert.equal(await page.textContent('#tempo'), '77');
  assert.equal(await line(page, 's'), '--O---O-');
  await page.click('#more-btn');
  await page.click('#menu-share');
  await page.click('#share-copy');
  assert.equal((await calls(page, 'copyText'))[0][1], LINK);
}, { shared: `Écoute ça ${LINK}` });

app('exports : MIDI, image, impression', async (page) => {
  const share = async (id) => {
    await page.click('#more-btn');
    await page.click('#menu-share');
    await page.click(id);
  };
  await share('#share-midi');
  await share('#share-png');
  await page.waitForFunction(() => window.__calls.filter((c) => c[0] === 'saveDocument').length === 2);
  const [midi, png] = await calls(page, 'saveDocument');
  assert.equal(Buffer.from(midi[3], 'base64').toString('latin1', 0, 4), 'MThd');
  assert.equal(Buffer.from(png[3], 'base64').toString('latin1', 1, 4), 'PNG');
  await share('#share-print');
  assert.equal((await calls(page, 'print')).length, 1);
  await page.emulateMedia({ media: 'print' });
  assert.ok(await page.isVisible('#print svg'));
  assert.ok(!(await page.isVisible('#editor')));
});

app('lecture : avance, change de mesure, s’arrete', async (page) => {
  await page.click('#practice-btn');
  await page.click('#practice-countIn');
  await page.click('#sheet-close');
  await page.click('#measure-add');
  await page.click('[data-measure="0"]');
  await page.click('#play-btn');
  await page.waitForSelector('.cell.now');
  await page.waitForSelector('[data-measure="1"][aria-selected="true"]', { timeout: 6000 });
  await page.click('#play-btn');
  assert.equal(await page.locator('.now').count(), 0);
  assert.deepEqual((await calls(page, 'keepAwake')).map((c) => c[1]), [true, false]);
});

app('retour Android : feuille, bibliotheque, puis quitter', async (page) => {
  const back = () => page.evaluate(() => !!window.__appBack());
  await page.click('#library-btn');
  await page.click('#new-btn');
  assert.equal(await back(), true);
  assert.equal(await back(), true);
  assert.ok(await page.isVisible('#editor'));
  assert.equal(await back(), false);
});

app('memoire pleine : le dit et ne pretend pas avoir enregistre', async (page) => {
  await page.evaluate(() => (window.__diskFull = true));
  await saveAs(page, 'Perdu');
  assert.match(await page.textContent('#toast'), /Échec/);
  assert.doesNotMatch(await page.textContent('#subtitle'), /^Enregistré/);
});

app('bibliotheque illisible : mise de cote, pas ecrasee', async (page) => {
  assert.match(await page.textContent('#toast'), /illisible/);
  assert.ok(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('library-illisible') && localStorage[k] === '{cassé')));
}, { files: { 'library.json': '{cassé' } });

app('telephone couche : la mesure tient sur une ligne', async (page) => {
  assert.equal(await page.locator('.block').count(), 1);
  assert.ok(await page.isVisible('#play-btn'));
}, { viewport: { width: 844, height: 390 } });

/** Rejoue un groove dans un contexte hors ligne : la vraie chaine sonore, sans haut-parleur. */
for (const kit of ['acoustic', 'metal']) app(`le kit ${kit} se charge et sonne : cale sur les temps, sans saturer`, async (page) => {
  const result = await page.evaluate(async (kit) => {
    const { Player } = await import('/js/player.js');
    const { fromPreset, PRESETS } = await import('/js/presets.js');
    const player = new Player();
    const complete = await player.load(kit);
    const g = fromPreset(PRESETS.find((p) => p.title.startsWith('Rock, grosse')));
    const ctx = new OfflineAudioContext(2, 48000 * 3, 48000);
    player.connect(ctx);
    Object.assign(player, { groove: () => g, loop: () => null, plain: true, playing: true, time: 0.1, tick: 0, measure: 0, played: 0, loops: 0, boost: 0 });
    while (player.time < 2.4) player.advance();
    const data = (await ctx.startRendering()).getChannelData(0);
    const level = (from, to) => data.subarray(from * 48000, to * 48000).reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    return { complete, before: level(0, 0.09), beat: level(0.099, 0.13), snare: level(0.699, 0.73), peak: level(0, 3) };
  }, kit);
  assert.equal(result.complete, true);
  assert.ok(result.before < 0.02, `silence avant le temps : ${result.before}`);
  assert.ok(result.beat > 0.2 && result.snare > 0.2, JSON.stringify(result));
  assert.ok(result.peak < 1, `crete : ${result.peak}`);
});

app('choisir un kit : retenu au lancement suivant', async (page) => {
  const asked = [];
  page.on('request', (r) => r.url().includes('/kit/') && asked.push(r.url()));
  await page.click('#more-btn');
  await page.click('#menu-kit');
  await page.click('#kit-metal');
  await page.reload();
  await page.waitForSelector('.cell');
  await page.click('#more-btn');
  assert.match(await page.textContent('#menu-kit'), /Métal/);
  assert.ok(asked.some((url) => url.includes('/kit/metal/kick1.ogg')));
});

app('poser une note en bas de la grille ne fait pas bouger la page', async (page) => {
  await page.click('#division-btn');
  await page.click('#div-32');
  await page.click('#measure-add');
  // Assez bas pour cacher les onglets de mesure.
  await page.$eval('#work', (work) => (work.scrollTop = 170));
  const target = cell('k', 21);
  const top = async () => (await page.locator(target).boundingBox()).y;
  const before = await top();
  for (const mark of ['o', '-']) {
    await page.tap(target);
    assert.equal((await line(page, 'k'))[21], mark);
    assert.ok(Math.abs((await top()) - before) <= 1, `${before} -> ${await top()}`);
  }
});

app('la partition qui grandit ne deplace pas la case touchee', async (page) => {
  await page.click('#lanes-btn');
  for (const lane of ['t1', 't2', 't3', 't4']) await page.click(`[data-lane-toggle="${lane}"]`);
  await page.click('#sheet-close');
  for (const step of [4, 12]) await page.tap(cell('s', step)), await page.tap(cell('s', step));
  await page.$eval('#work', (work) => (work.scrollTop = 60));
  await page.tap(cell('s', 9));
  await page.click('#brushes [data-char="O"]');
  const height = () => page.$eval('#score', (score) => score.offsetHeight);
  const top = async () => (await page.locator(cell('s', 9)).boundingBox()).y;
  const before = [await height(), await top()];
  await page.tap(cell('s', 9));
  assert.notEqual(await height(), before[0]);
  assert.ok(Math.abs((await top()) - before[1]) <= 1, `${before[1]} -> ${await top()}`);
});

app('generer la grosse caisse : tirage, densite, annulation, notes a la main respectees', async (page) => {
  const kicks = async () => (await line(page, 'k')).replace(/[^o]/g, '').length;
  const density = (value) => page.$eval('#kick-density', (input, v) => {
    input.value = v;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
  }, value);
  const others = [await line(page, 'hh'), await line(page, 's')];
  const start = await line(page, 'k');
  await page.click('#kick-btn');
  await page.click('#kick-metal');
  await density(100);
  assert.equal(await line(page, 'k'), start, 'rien ne change avant de generer');
  await page.click('#kick-generate');
  const dense = await kicks();
  const first = await line(page, 'k');
  assert.notEqual(first, start);
  await density(0);
  assert.ok((await kicks()) < dense, `${dense} -> ${await kicks()}`);
  await density(100);
  assert.equal(await line(page, 'k'), first, 'le meme motif revient');
  assert.deepEqual([await line(page, 'hh'), await line(page, 's')], others);
  await page.click('#kick-listen');
  assert.equal(await page.textContent('#kick-listen'), 'Arrêter');
  await page.click('#kick-listen');
  await page.click('#sheet-close');
  for (let i = 0; i < 3; i++) await page.click('#undo-btn');
  assert.equal(await line(page, 'k'), start);

  // Un coup ajoute a la main : le curseur ne l'ecrase pas.
  await page.click('#kick-btn');
  assert.equal(await page.getAttribute('#kick-metal', 'aria-pressed'), 'true');
  await density(0);
  await page.click('#kick-generate');
  await page.click('#sheet-close');
  await page.tap(cell('k', 15));
  const edited = await line(page, 'k');
  await page.click('#kick-btn');
  await density(100);
  assert.equal(await line(page, 'k'), edited);
});

app('boucle parfaite : choisie, etendue a toutes les mesures, retenue', async (page) => {
  await page.click('#measure-add');
  await page.click('#measure-add');
  await page.click('#kick-btn');
  await page.click('#kick-rock');
  assert.equal(await page.isVisible('#kick-family'), false);
  await page.click('#kick-djent');
  await page.selectOption('#kick-family', 'Boucle parfaite');
  assert.equal(await page.getAttribute('#kick-all', 'aria-pressed'), 'true');
  await page.click('#kick-generate');
  assert.match(await page.textContent('#kick-hint'), /boucle parfaite \(\d+ doubles croches, \d+ tours/);
  await page.click('#sheet-close');
  await page.click('#kick-btn');
  assert.equal(await page.inputValue('#kick-family'), 'Boucle parfaite');
  assert.equal(await page.getAttribute('#kick-all', 'aria-pressed'), 'true');
});
