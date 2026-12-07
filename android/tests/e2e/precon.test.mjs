// Ajouter un deck préconstruit à la collection : liste collée (ou liste ouverte),
// extension proposée d'après les cartes, brouillon d'import prérempli.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, close, place, texts, toast, stock, openFabrary } from '../helpers/app.mjs';

after(close);

const LIST = `Name: Deck Kayo
Hero: Kayo, Armed and Dangerous

Deck cards
3x Pummel (red)
2x Pummel (blue)
3x Beast Mode (red)
3x Sink Below (red)
1x Carte Inconnue (blue)

Made with ❤️ at the FaBrary`;

async function openImport(page) {
  await page.click('[data-tab="tools"]');
  await page.click('#tool-import');
  await page.waitForFunction(() => !document.querySelector('#import-expansion').disabled);
}

test('liste collée : extension proposée, impressions choisies, ajoutées au brouillon puis à la collection', async () => {
  const { page, context, errors } = await openApp({ inv: [], locations: [place('Classeur')] });
  await openImport(page);
  await page.click('#import-paste summary');
  await page.fill('#import-paste-text', LIST);
  await page.click('#import-paste-run');
  await page.waitForSelector('#import-paste-result:not([hidden])');

  // Heavy Hitters contient 4 des 6 cartes : proposée ; l'Armory Deck Kayo en contient une.
  assert.deepEqual(await page.$$eval('#import-paste-expansion option', (o) => o.map((x) => x.textContent)), [
    'Heavy Hitters — 4 cartes de la liste', 'Armory Deck: Kayo — 1 carte de la liste',
  ]);
  assert.equal(await page.textContent('#import-paste-summary'), "13 cartes (6 différentes) · 4 prises dans Heavy Hitters · 1 dans d'autres extensions · 1 introuvable");
  assert.deepEqual(await texts(page, '#import-paste-issues li'), [
    "1x Carte Inconnue (bleu) : absente du catalogue CardNexus (carte récente ?), non ajoutée. Si elle apparaît dans la liste de l'extension, touchez-la pour l'ajouter.",
    '3x Sink Below (rouge) : pas dans cette extension, prise dans Armory Deck: Kayo (AKO008)',
  ]);

  // Au brouillon : l'extension s'ouvre, ses cartes comptées ; rien n'est encore envoyé.
  await page.click('#import-paste-add');
  await toast(page, /12 cartes au brouillon/);
  await page.waitForSelector('#import-body:not([hidden]) .import-card');
  assert.equal(await page.textContent('#import-expansion'), 'Heavy Hitters');
  assert.equal(await page.textContent('#import-total'), '12 cartes · 5 différentes');
  assert.equal(await page.isVisible('#import-paste-result'), false);
  assert.deepEqual(await stock(page), {});

  await page.selectOption('#import-destination', 'Classeur');
  await page.click('#import-apply');
  await toast(page, /ajoutées/);
  assert.deepEqual(await stock(page), {
    'Classeur:e1': 3, 'Classeur:e2': 2, 'Classeur:e3': 3, 'Classeur:e5': 1, 'Classeur:e8': 3,
  });
  // Kayo n'existe qu'en Cold Foil : l'impression est ajoutée dans sa finition.
  assert.equal(await page.evaluate(() => window.__inv.find((l) => l.productId === 'e5').finish), 'Cold Foil');
  assert.deepEqual(errors, []);
  await context.close();
});

test('changer d’extension : les cartes qu’elle contient y sont prises', async () => {
  const { page, context, errors } = await openApp({ inv: [], locations: [place('Classeur')] });
  await openImport(page);
  await page.click('#import-paste summary');
  await page.fill('#import-paste-text', LIST);
  await page.click('#import-paste-run');
  await page.waitForSelector('#import-paste-result:not([hidden])');
  await page.selectOption('#import-paste-expansion', '8');
  await page.waitForFunction(() => /1 prise dans Armory Deck: Kayo/.test(document.querySelector('#import-paste-summary').textContent));
  assert.match(await page.textContent('#import-paste-summary'), /4 dans d'autres extensions/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('depuis une liste ouverte : « Ajouter à ma collection » prépare l’import', async () => {
  const { page, context, errors } = await openApp({ inv: [], locations: [place('Classeur')] });
  await openFabrary(page);
  await page.click('#more-btn');
  await page.click('#collect-btn');
  await page.waitForSelector('#import-paste-result:not([hidden])');
  assert.equal(await page.textContent('#app-title'), 'Importer');
  // Liste test : Dorinthea, 3 + 2 Buckwild, 2 Sink Below.
  assert.match(await page.textContent('#import-paste-summary'), /^8 cartes \(4 différentes\)/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('nom prolongé chez CardNexus (« … - Rainbow Foil », « Pitch … ») : rapproché et signalé', async () => {
  const { page, context, errors } = await openApp({ inv: [], locations: [place('Classeur')], globals: { __mockLooseProduct: true } });
  await openImport(page);
  await page.click('#import-paste summary');
  await page.fill('#import-paste-text', '3x Pummel (red)\n1x Surgical Gloves\n1x Plague Mask');
  await page.click('#import-paste-run');
  await page.waitForSelector('#import-paste-result:not([hidden])');
  assert.doesNotMatch(await page.textContent('#import-paste-summary'), /introuvable/);
  const issues = await texts(page, '#import-paste-issues li');
  assert.ok(issues.includes('1x Surgical Gloves : rapprochée de « Surgical Gloves - Rainbow Foil » (KYO005), à vérifier'), issues.join(' | '));
  assert.ok(issues.includes('1x Plague Mask : rapprochée de « Pitch Plague Mask » (KYO006), à vérifier'), issues.join(' | '));
  await page.click('#import-paste-add');
  await toast(page, /5 cartes au brouillon/);
  assert.deepEqual(errors, []);
  await context.close();
});
