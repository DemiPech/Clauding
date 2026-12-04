// Copie locale de la collection : une lecture complète, puis seulement ce qui
// a changé (updatedSince), le total trahissant une suppression ; les lignes
// touchées par l'app relues par identifiant ; gardée au redémarrage.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, close, line, place } from '../helpers/app.mjs';

after(close);

/** Les recherches d'inventaire envoyées depuis `from`, résumées. */
const searches = (page, from = 0) =>
  page.evaluate(
    (start) =>
      window.__requests
        .slice(start)
        .filter((r) => /inventory\/search$/.test(r.url))
        .map((r) => JSON.parse(r.body))
        .filter((b) => !b.location && !b.nameSlug && !b.name)
        .map((b) => (b.updatedSince ? 'depuis' : b.inventoryIds ? `ids:${b.inventoryIds.length}` : b.limit === 1 ? 'total' : b.cursor ? 'suite' : 'tout')),
    from,
  );
const mark = (page) => page.evaluate(() => window.__requests.length);

async function count(page) {
  await page.evaluate(() => { document.querySelector('#places-note').textContent = ''; });
  await page.click('#places-count');
  await page.waitForFunction(() => /au total/.test(document.querySelector('#places-note').textContent));
  return page.textContent('#places-note');
}

test('copie locale : lecture complète, puis différences, suppression détectée, redémarrage', async () => {
  const inv = Array.from({ length: 450 }, (_, i) => line(`c${i}`, 'p1', 1, 'Vrac 1'));
  const { page, context, errors } = await openApp({ inv, locations: [place('Vrac 1'), place('Vrac 2')] });
  await page.waitForSelector('[data-place="Vrac 1"]');

  // 1. Première fois : toute la collection (200 + 200 + 50).
  let from = await mark(page);
  assert.match(await count(page), /^450 cartes au total/);
  assert.deepEqual(await searches(page, from), ['tout', 'suite', 'suite']);

  // 2. Une carte ajoutée sur le site : seulement les lignes modifiées, et le total.
  await page.evaluate(() => {
    window.__mockInv.push({ id: 'neuf', productId: 'p3', quantity: 2, location: 'Vrac 2', finish: 'Standard', condition: 'NM', language: 'en', forSale: false, updatedAt: new Date().toISOString() });
  });
  from = await mark(page);
  assert.match(await count(page), /^452 cartes au total/);
  assert.deepEqual(await searches(page, from), ['depuis', 'total']);

  // 3. Une ligne supprimée sur le site : le total ne colle plus, relecture complète.
  await page.evaluate(() => { window.__mockInv.find((l) => l.id === 'c0').quantity = 0; });
  from = await mark(page);
  assert.match(await count(page), /^451 cartes au total/);
  assert.deepEqual(await searches(page, from), ['depuis', 'total', 'tout', 'suite', 'suite']);

  // 4. Redémarrage : la copie est sur le téléphone, rien à relire en entier.
  await page.reload();
  await page.waitForSelector('[data-place="Vrac 1"]');
  from = await mark(page);
  assert.match(await count(page), /^451 cartes au total/);
  assert.deepEqual(await searches(page, from), ['depuis', 'total']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('copie locale : les lignes déplacées par l’app sont relues par identifiant', async () => {
  const { page, context, errors } = await openApp({
    inv: [line('a', 'p1', 5, 'Vrac 1'), line('b', 'p3', 2, 'Vrac 2')],
    locations: [place('Vrac 1'), place('Vrac 2')],
  });
  await page.waitForSelector('[data-place="Vrac 1"]');
  assert.match(await count(page), /^7 cartes au total/);

  // Un déplacement (2 cartes au-delà de 3, découpées en une nouvelle ligne).
  await page.click('[data-place="Vrac 1"]');
  await page.waitForSelector('#deck:not([hidden])');
  await page.click('#excess-btn');
  await page.selectOption('#destination', 'Vrac 2');
  await page.click('#apply-move');
  await page.waitForFunction(() => /Vrac 2/.test(document.querySelector('#toast-message').textContent));
  await page.evaluate(() => window.__appBack());

  const from = await mark(page);
  assert.match(await count(page), /^7 cartes au total/);
  const sent = await searches(page, from);
  assert.ok(sent.includes('ids:2'), `ligne d'origine et ligne découpée relues : ${sent}`);
  assert.ok(!sent.includes('tout'), 'pas de relecture complète');
  const counts = await page.$$eval('[data-place]', (nodes) => nodes.map((n) => n.textContent.replace(/\s+/g, ' ').trim()));
  assert.ok(counts.some((t) => /Vrac 1.*\b3\b/.test(t)) && counts.some((t) => /Vrac 2.*\b4\b/.test(t)), counts.join(' | '));
  assert.deepEqual(errors, []);
  await context.close();
});
