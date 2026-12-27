/** Partager et exporter : lien Groove Scribe, image, PDF, MIDI, sauvegarde. */
import { grooveToUrl } from '../gs-url.js';
import { grooveToMidi } from '../midi.js';
import { engrave } from '../notation.js';
import * as bridge from '../bridge.js';
import { $, openMenu, toast } from './dom.js';

const fileName = (g, ext) => `${(g.title || 'groove').replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 60) || 'groove'}.${ext}`;

async function toPng(g) {
  const SCALE = 2;
  const MARGIN = 24;
  const { svg, width, height } = engrave(g, { width: 760, title: true });
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace('fill="currentColor"', 'fill="#111"'))}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = (width + MARGIN * 2) * SCALE;
  canvas.height = (height + MARGIN * 2) * SCALE;
  const draw = canvas.getContext('2d');
  draw.fillStyle = '#fff';
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(image, MARGIN * SCALE, MARGIN * SCALE, width * SCALE, height * SCALE);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

export function shareMenu(g) {
  const title = g.title || 'Groove';
  openMenu(`Partager « ${title} »`, [
    bridge.canShare() && ['Envoyer le lien', () => bridge.shareText(title, grooveToUrl(g)), { detail: "S'ouvre dans Groove Scribe ou dans cette app" }],
    ['Copier le lien', () => (bridge.copyText(grooveToUrl(g)), toast('Lien copié')), { id: 'share-copy', detail: 'Lien Groove Scribe' }],
    ['Imprimer ou enregistrer en PDF', () => {
      $('#print').innerHTML = engrave(g, { width: 760, title: true }).svg;
      bridge.print(title);
    }, { id: 'share-print' }],
    ['Image de la partition', async () => {
      try {
        bridge.saveDocument(fileName(g, 'png'), 'image/png', await toPng(g));
      } catch {
        toast("L'image n'a pas pu être créée");
      }
    }, { id: 'share-png', detail: 'PNG' }],
    ['Fichier MIDI', () => bridge.saveDocument(fileName(g, 'mid'), 'audio/midi', grooveToMidi(g)), { id: 'share-midi' }],
  ]);
}

export function saveBackup(text) {
  const day = new Date().toLocaleDateString('sv-SE');
  bridge.saveDocument(`grooves-${day}.json`, 'application/json', new TextEncoder().encode(text));
}
