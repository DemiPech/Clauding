// Les appels a CardNexus passent par le client de l'app (js/cardnexus-api.js),
// puis par le pont natif : en-tetes, cle d'API, idempotence et reprises.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, close, line, place, toast, openPlace } from '../helpers/app.mjs';

after(close);

const requests = (page, filter) =>
  page.evaluate((source) => window.__requests.filter((r) => new RegExp(source).test(`${r.method} ${r.url}`)), filter);

test('requêtes CardNexus : clé, en-têtes, idempotence stable après un 429, suppression en masse', async () => {
  const { page, context, errors } = await openApp({
    inv: [line('a', 'p1', 5, 'Vrac 1'), line('t', 'p3', 2, 'Corbeille')],
    locations: [place('Vrac 1'), place('Vrac 2'), place('Corbeille', 'box', 'black')],
  });

  await openPlace(page, 'Vrac 1');
  const [search] = await requests(page, '^POST .*/v1/inventory/search');
  assert.equal(search.headers.authorization, 'Bearer cnk_test');
  assert.equal(search.headers.accept, 'application/json');
  assert.equal(search.url, 'https://public-api.cardnexus.com/v1/inventory/search');
  assert.match(search.headers['content-type'], /application\/json/);

  // Un déplacement, rejoué après un 429 : la même clé d'idempotence.
  await page.click('#excess-btn');
  await toast(page, /en main/);
  await page.selectOption('#destination', 'Vrac 2');
  await page.evaluate(() => { window.__mock429 = 1; });
  await page.click('#apply-move');
  await toast(page, /Vrac 2/);
  const updates = await requests(page, '^POST .*/v1/inventory/bulk/update');
  assert.equal(updates.length, 2, 'un 429 puis la reprise');
  assert.ok(updates[0].headers['idempotency-key']);
  assert.equal(updates[0].headers['idempotency-key'], updates[1].headers['idempotency-key']);

  // Une suppression de lignes entières : en masse (bulk/delete, 200 par requête), rejouable.
  await page.evaluate(() => window.__appBack());
  await openPlace(page, 'Corbeille');
  await page.click('#select-all');
  await page.click('#delete-cards');
  await page.click('#confirm-ok');
  await toast(page, /supprimée/);
  const [del] = await requests(page, '^POST .*/v1/inventory/bulk/delete$');
  assert.deepEqual(JSON.parse(del.body), { items: [{ inventoryId: 't' }] });
  assert.ok(del.headers['idempotency-key']);
  assert.equal((await requests(page, '^DELETE ')).length, 0, 'plus une requête par ligne');
  assert.deepEqual(errors, []);
  await context.close();
});

test('une erreur de l’API devient un message lisible', async () => {
  const { page, context, errors } = await openApp({ inv: [line('a', 'p1', 1, 'Vrac 1')], locations: [place('Vrac 1')] });
  await page.waitForSelector('[data-place="Vrac 1"]');
  // Renommer vers un emplacement inconnu du faux serveur : 500 avec un message.
  await page.evaluate(() => { window.__mockLocations.length = 0; });
  await openPlace(page, 'Vrac 1');
  await page.click('#more-btn');
  await page.click('#rename-btn');
  await page.fill('#rename-input', 'Vrac 1 bis');
  await page.click('#rename-submit');
  await page.waitForFunction(() => /CardNexus a repondu 500\. 404 location/.test(document.querySelector('#rename-note').textContent));
  assert.deepEqual(errors, []);
  await context.close();
});

test('409 : inventaire occupé → attente puis reprise (même clé) ; autre 409 → message exact', async () => {
  const { page, context, errors } = await openApp({
    inv: [line('a', 'p1', 5, 'Vrac 1')],
    locations: [place('Vrac 1'), place('Vrac 2')],
  });
  await openPlace(page, 'Vrac 1');
  await page.click('#excess-btn');
  await toast(page, /en main/);
  await page.selectOption('#destination', 'Vrac 2');
  // Un import tourne chez CardNexus : le déplacement attend, puis passe.
  await page.evaluate(() => { window.__mock409 = [{ code: 'INVENTORY_BUSY', data: { operation: 'import', jobId: 'j1', retryAfter: 1 } }]; });
  await page.click('#apply-move');
  await page.waitForFunction(
    () => /Inventaire CardNexus occupé par un import/.test(document.querySelector('#progress-detail').textContent),
    null,
    { timeout: 5000 },
  );
  await toast(page, /Vrac 2/);
  const updates = await requests(page, '^POST .*/v1/inventory/bulk/update');
  assert.equal(updates.length, 2, 'le refus, puis la reprise');
  assert.equal(updates[0].headers['idempotency-key'], updates[1].headers['idempotency-key']);
  assert.equal(updates[0].body, updates[1].body, 'même requête rejouée');

  // Un 409 qui n'est pas une attente : son vrai motif, pas « nom déjà utilisé ».
  await page.evaluate(() => window.__appBack());
  await openPlace(page, 'Vrac 2');
  await page.click('#select-all');
  await page.selectOption('#destination', 'Vrac 1');
  await page.evaluate(() => { window.__mock409 = [{ code: 'CLIENT_REQUEST_ID_REUSED' }]; });
  await page.click('#apply-move');
  await toast(page, /rejouée avec un contenu différent : rien n'a été modifié/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('lecture page après page au curseur (sans limite à 10 000)', async () => {
  const inv = Array.from({ length: 450 }, (_, i) => line(`c${i}`, i % 2 ? 'p1' : 'p3', 1, 'Vrac 1'));
  const { page, context, errors } = await openApp({ inv, locations: [place('Vrac 1')] });
  await openPlace(page, 'Vrac 1');
  const searches = (await requests(page, '^POST .*/v1/inventory/search$'))
    .map((r) => JSON.parse(r.body))
    .filter((b) => b.location);
  assert.equal(searches.length, 3, '200 + 200 + 50');
  assert.equal(searches[0].cursor, undefined);
  assert.deepEqual(searches.slice(1).map((b) => [b.cursor, b.offset]), [['200', undefined], ['400', undefined]]);
  assert.match(await page.textContent('#deck-stats'), /450 cartes/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('quota épuisé (en-têtes X-RateLimit) : attente annoncée, puis reprise, sans 429', async () => {
  const { page, context, errors } = await openApp({
    inv: [line('a', 'p1', 2, 'Vrac 1')],
    locations: [place('Vrac 1')],
  });
  await page.waitForSelector('[data-place="Vrac 1"]');
  // La prochaine réponse annonce le quota horaire de recherche épuisé pour 1,5 s.
  await page.evaluate(() => { window.__mockQuota = { remaining: 0, limit: 600, resetInMs: 2500 }; });
  await page.click('#places-count');
  await page.waitForFunction(() => /au total/.test(document.querySelector('#places-note').textContent));
  // La requête suivante attend la remise à zéro annoncée au lieu de prendre un 429.
  await page.evaluate(() => { document.querySelector('#places-note').textContent = ''; });
  await page.click('#places-count');
  await page.waitForFunction(
    () => /Quota horaire CardNexus atteint/.test(document.querySelector('#progress-detail').textContent),
    null,
    { timeout: 5000 },
  );
  await page.waitForFunction(() => /au total/.test(document.querySelector('#places-note').textContent), null, { timeout: 10000 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('fiches produit gardées sur le téléphone : pas relues au redémarrage', async () => {
  const { page, context, errors } = await openApp({
    inv: [line('a', 'p1', 2, 'Vrac 1'), line('b', 'p3', 1, 'Vrac 1')],
    locations: [place('Vrac 1')],
  });
  await openPlace(page, 'Vrac 1');
  assert.ok((await requests(page, '^POST .*/v1/products/search$')).length > 0, 'lues une première fois');
  await page.waitForTimeout(1500); // écriture regroupée des fiches
  await page.evaluate(() => window.__appBack());
  await page.reload();
  await page.waitForSelector('[data-place="Vrac 1"]');
  await openPlace(page, 'Vrac 1');
  const reads = (await requests(page, '^POST .*/v1/products/search$')).map((r) => JSON.parse(r.body)).filter((b) => b.productIds);
  assert.deepEqual(reads, [], 'aucune fiche relue');
  assert.deepEqual(errors, []);
  await context.close();
});
