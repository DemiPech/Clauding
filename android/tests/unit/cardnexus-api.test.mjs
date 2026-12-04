// Client minimal de l'API CardNexus : requêtes construites, erreurs rendues telles quelles.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
const sent = [];
let reply = { status: 200, body: '{"data":[]}', headers: {} };
// Le pont natif, simulé : il note la requête et répond.
window.AndroidApp = {
  request(id, method, url, headersJson, hasBody, body) {
    sent.push({ method, url, headers: JSON.parse(headersJson), hasBody, body });
    setTimeout(() => window.__androidHttpDone(id, reply.status, JSON.stringify(reply.headers), reply.body, ''), 0);
  },
};
const { createClient, ApiError } = await import('../../app/src/main/assets/www/js/cardnexus-api.js');
const cn = createClient({ apiKey: 'cnk_x', baseURL: 'https://public-api.cardnexus.com/v1' });

test('requêtes : adresse, clé, JSON, en-têtes en minuscules', async () => {
  sent.length = 0;
  await cn.lines.search({ limit: 200, cursor: 'c2' }, { headers: { 'Idempotency-Key': 'k1' } });
  assert.deepEqual(sent[0], {
    method: 'POST',
    url: 'https://public-api.cardnexus.com/v1/inventory/search',
    headers: { authorization: 'Bearer cnk_x', accept: 'application/json', 'content-type': 'application/json', 'idempotency-key': 'k1' },
    hasBody: true,
    body: '{"limit":200,"cursor":"c2"}',
  });
  await cn.products.listGameExpansions('fab', { limit: 200, offset: 0, skip: undefined });
  assert.equal(sent[1].url, 'https://public-api.cardnexus.com/v1/games/fab/expansions?limit=200&offset=0');
  assert.equal(sent[1].hasBody, false);
  // DELETE sans corps (refusé par certaines piles HTTP Android), nom encodé.
  reply = { status: 204, body: '', headers: {} };
  assert.equal(await cn.locations.delete('Vrac 1/A', null), null);
  assert.deepEqual([sent[2].method, sent[2].url, sent[2].hasBody], ['DELETE', 'https://public-api.cardnexus.com/v1/inventory/locations/Vrac%201%2FA', false]);
  // N'importe quel endpoint de la documentation.
  reply = { status: 200, body: '{"total":12}', headers: {} };
  assert.deepEqual(await cn.request('GET', '/inventory/summary', { query: { game: 'fab' } }), { total: 12 });
  assert.equal(sent[3].url, 'https://public-api.cardnexus.com/v1/inventory/summary?game=fab');
});

test('erreurs : statut, corps { code, data } et en-têtes de l’API', async () => {
  reply = { status: 409, body: '{"code":"INVENTORY_BUSY","status":409,"message":"busy","data":{"retryAfter":30}}', headers: { 'retry-after': '30' } };
  const err = await cn.bulkOperations.update({ items: [] }).catch((e) => e);
  assert.ok(err instanceof ApiError);
  assert.equal(err.status, 409);
  assert.deepEqual(err.error, { code: 'INVENTORY_BUSY', status: 409, message: 'busy', data: { retryAfter: 30 } });
  assert.equal(err.headers.get('retry-after'), '30');
});
