/** La version navigateur : vrai serveur, sous-dossier comme sur GitHub Pages, sans pont Android. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { buildSite } from '../../tools/build_site.mjs';
import { cell, line } from '../helpers/app.mjs';

const MIME = { html: 'text/html', css: 'text/css', js: 'text/javascript', ogg: 'audio/ogg', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/manifest+json' };
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'grooves-site-'));
let browser;
let server;
let url;

before(async () => {
  buildSite(out);
  server = http.createServer((request, response) => {
    let name = decodeURIComponent(new URL(request.url, 'http://x').pathname);
    if (name.endsWith('/')) name += 'index.html';
    const file = path.join(out, name.replace(/^\/Clauding\//, ''));
    if (!name.startsWith('/Clauding/') || !file.startsWith(out) || !fs.existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': MIME[file.split('.').pop()] ?? 'text/plain' }).end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}/Clauding/`;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
});
after(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
  fs.rmSync(out, { recursive: true, force: true });
});

const site = (name, run) =>
  test(name, async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 860 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    await page.waitForSelector('.cell');
    await run(page, context);
    assert.deepEqual(errors, []);
    await context.close();
  });

site('le site garde les grooves et marche hors ligne', async (page, context) => {
  await page.click(cell('k', 3));
  await page.keyboard.press('Control+s');
  await page.fill('#field-title', 'Depuis le PC');
  await page.click('#details-submit');
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((key) => !key.startsWith('grooves/'))), []);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('.cell');
  assert.equal(await page.textContent('#title'), 'Depuis le PC');
  assert.equal((await line(page, 'k'))[3], 'o');
  assert.equal(await page.evaluate(async () => (await import(new URL('js/sounds.js', location.href))).loadSounds('metal').then((all) => [...all.values()].every((takes) => takes.length))), true);
});

site('installable : manifeste et icones presents', async (page) => {
  const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel=manifest]').href)).json());
  for (const { src } of manifest.icons) assert.ok(fs.existsSync(path.join(out, src)), src);
});

site('raccourcis clavier et clic droit', async (page) => {
  const start = await line(page, 'k');
  await page.click(cell('k', 5));
  // Le dernier bouton clique garde le focus : l'espace doit lire, pas l'activer.
  await page.keyboard.press('Space');
  assert.equal(await page.getAttribute('#play-btn', 'aria-label'), 'Arrêter');
  assert.equal((await line(page, 'k'))[5], 'o');
  await page.keyboard.press('Space');
  assert.equal(await page.getAttribute('#play-btn', 'aria-label'), 'Lire');
  await page.keyboard.press('Control+z');
  assert.equal(await line(page, 'k'), start);
  await page.keyboard.press('Control+y');
  assert.equal((await line(page, 'k'))[5], 'o');
  const tempo = +(await page.textContent('#tempo'));
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  assert.equal(+(await page.textContent('#tempo')), tempo + 11);
  await page.click('#measure-add');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.getAttribute('[data-measure="0"]', 'aria-selected'), 'true');

  await page.click(cell('s', 2), { button: 'right' });
  await page.click('.mark[data-char="g"]');
  assert.equal((await line(page, 's'))[2], 'g');

  // Dans une feuille, les touches restent aux champs.
  await page.keyboard.press('g');
  await page.focus('#kick-density');
  await page.keyboard.press('ArrowUp');
  assert.equal(+(await page.textContent('#tempo')), tempo + 11);
  const grid = await page.locator('#grid').boundingBox();
  const panel = await page.locator('.panel').boundingBox();
  assert.ok(grid.x + grid.width <= panel.x, 'la grille reste visible a cote du generateur');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#sheet'), false);

  await page.click('#title-btn');
  await page.fill('#field-title', '');
  await page.keyboard.type('m g l');
  assert.equal(await page.inputValue('#field-title'), 'm g l');
});
