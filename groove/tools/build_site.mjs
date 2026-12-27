/**
 * Fabrique la version navigateur : l'interface de l'app, plus ce que contient web/
 * (installation et mode hors ligne).
 *
 * Usage : node tools/build_site.mjs <dossier de sortie>
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEAD = `
    <meta name="description" content="Écrire, écouter, travailler et garder des rythmes de batterie." />
    <meta name="theme-color" content="#17191c" />
    <link rel="manifest" href="manifest.webmanifest" />
    <link rel="icon" href="icon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="icon-192.png" />
    <script>
      navigator.serviceWorker?.register('sw.js');
      // Demande au navigateur de ne pas effacer les grooves quand la place manque.
      navigator.storage?.persist?.();
    </script>
  </head>`;

export function buildSite(out) {
  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error(`${out} n'est pas vide`);
  fs.cpSync(path.join(ROOT, 'app/src/main/assets/www'), out, { recursive: true });
  for (const name of fs.readdirSync(path.join(ROOT, 'web'))) fs.copyFileSync(path.join(ROOT, 'web', name), path.join(out, name));
  const index = path.join(out, 'index.html');
  const html = fs.readFileSync(index, 'utf8');
  if (!html.includes('\n  </head>')) throw new Error('index.html : </head> introuvable');
  fs.writeFileSync(index, html.replace('\n  </head>', HEAD));

  const files = fs
    .readdirSync(out, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(out, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter((name) => name !== 'sw.js')
    .sort();
  const hash = createHash('sha256');
  for (const name of files) hash.update(name).update(fs.readFileSync(path.join(out, name)));
  const worker = path.join(out, 'sw.js');
  fs.writeFileSync(
    worker,
    fs
      .readFileSync(worker, 'utf8')
      .replace('__VERSION__', () => hash.digest('hex').slice(0, 12))
      .replace('__FILES__', () => JSON.stringify(['./', ...files])),
  );
  // Sans ce fichier, GitHub Pages passerait le site dans Jekyll.
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('Usage : node tools/build_site.mjs <dossier de sortie>');
  buildSite(path.resolve(process.argv[2]));
}
