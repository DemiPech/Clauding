/**
 * Ce que l'app demande a Android (window.AndroidApp, voir MainActivity.java).
 * Dans un navigateur, les fichiers vont dans localStorage. Il est commun a tous les sites
 * de la meme adresse (utilisateur.github.io) : d'ou le prefixe.
 */
const PREFIX = 'grooves/';
const native = () => window.AndroidApp;

export function readFile(name) {
  if (native()) return native().readFile(name) ?? null;
  return localStorage.getItem(PREFIX + name);
}

/** @returns {boolean} vrai si le fichier est bien ecrit. */
export function writeFile(name, content) {
  if (native()) return native().writeFile(name, content);
  try {
    localStorage.setItem(PREFIX + name, content);
    return true;
  } catch {
    return false;
  }
}

export function copyText(text) {
  if (native()) native().copyText(text);
  else navigator.clipboard?.writeText(text);
}

export const isAndroid = () => !!native();
export const canShare = () => !!native();
export const shareText = (title, text) => native()?.shareText(title, text);
export const keepAwake = (on) => native()?.keepAwake(on);

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Demande ou enregistrer le fichier. Android repond par window.__fileSaved(ok). */
export function saveDocument(name, mime, bytes) {
  if (native()) return native().saveDocument(name, mime, toBase64(bytes));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes], { type: mime }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  window.__fileSaved?.(true);
}

/** Fait choisir un fichier texte ; null si l'utilisateur renonce. */
export function openDocument() {
  return new Promise((resolve) => {
    if (native()) {
      window.__fileOpened = resolve;
      native().openDocument();
      return;
    }
    const input = Object.assign(document.createElement('input'), { type: 'file' });
    input.onchange = () => input.files[0]?.text().then(resolve);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export function print(title) {
  if (native()) native().print(title);
  else window.print();
}

/** Texte partage vers l'app depuis une autre (un lien de groove), une seule fois. */
export const takeSharedText = () => native()?.takeSharedText() || null;
