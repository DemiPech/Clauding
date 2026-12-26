/** Lance l'interface dans Chromium, avec un faux pont Android en memoire. */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WWW = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../app/src/main/assets/www');
const ORIGIN = 'https://appassets.androidplatform.net';
const MIME = { html: 'text/html', css: 'text/css', js: 'text/javascript', ogg: 'audio/ogg' };
let browser;

/** `files` : fichiers deja presents dans l'app ; `shared` : texte partage au lancement. */
export async function openApp({ files = {}, shared = null, viewport = { width: 390, height: 844 } } = {}) {
  browser ??= await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await context.route(`${ORIGIN}/**`, (route) => {
    const file = path.join(WWW, new URL(route.request().url()).pathname);
    if (!file.startsWith(WWW) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: MIME[file.split('.').pop()], body: fs.readFileSync(file) });
  });
  await context.addInitScript(
    ({ files, shared }) => {
      const read = (name) => localStorage.getItem(name);
      if (!read('__ready')) {
        for (const [name, content] of Object.entries(files)) localStorage.setItem(name, content);
        localStorage.setItem('__ready', '1');
      }
      window.__calls = [];
      const log = (name) => (...args) => void window.__calls.push([name, ...args]);
      window.AndroidApp = {
        readFile: read,
        writeFile: (name, content) => !window.__diskFull && (localStorage.setItem(name, content), true),
        takeSharedText: () => ([shared, shared] = [null, shared])[1],
        saveDocument: (...args) => (window.__calls.push(['saveDocument', ...args]), window.__fileSaved(true)),
        openDocument: () => window.__fileOpened(window.__backup),
        copyText: log('copyText'), shareText: log('shareText'), print: log('print'), keepAwake: log('keepAwake'),
      };
    },
    { files, shared },
  );
  await page.goto(`${ORIGIN}/index.html`);
  await page.waitForSelector('.cell');
  return { page, context, errors };
}

export const close = () => browser?.close();
export const cell = (lane, step) => `.cell[data-lane="${lane}"][data-step="${step}"]`;
/** La ligne d'une piste telle qu'affichee : "x-x-..." */
export const line = (page, lane) => page.$$eval(`.cell[data-lane="${lane}"]`, (cells) => cells.map((c) => c.dataset.mark ?? '-').join(''));
export const library = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('library.json') ?? '{"grooves":[]}').grooves);
export const calls = (page, name) => page.evaluate((n) => window.__calls.filter((c) => c[0] === n), name);

export async function saveAs(page, title, tags = '') {
  await page.click('#save-btn');
  await page.fill('#field-title', title);
  await page.fill('#field-tags', tags);
  await page.click('#details-submit');
}
