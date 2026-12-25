/** Bibliotheque, brouillon et reglages : gardes en memoire, ecrits dans les fichiers de l'app. */
import { normalize } from './model.js';
import { readFile, writeFile } from './bridge.js';

const LIBRARY = 'library.json';
const DRAFT = 'draft.json';
const SETTINGS = 'settings.json';

export class Store {
  constructor() {
    /** Vrai si la bibliotheque etait illisible : elle a ete mise de cote, pas ecrasee. */
    this.recovered = false;
    this.grooves = this.loadLibrary();
    this.settings = this.parse(SETTINGS) ?? {};
  }

  parse(name) {
    try {
      return JSON.parse(readFile(name) || 'null');
    } catch {
      return null;
    }
  }

  loadLibrary() {
    const text = readFile(LIBRARY);
    if (!text) return [];
    try {
      const list = JSON.parse(text).grooves;
      const good = list.map(normalize).filter(Boolean);
      if (good.length === list.length) return good;
      this.setAside(text);
      return good;
    } catch {
      this.setAside(text);
      return [];
    }
  }

  setAside(text) {
    this.recovered = true;
    writeFile(`library-illisible-${Date.now()}.json`, text);
  }

  get(id) {
    return this.grooves.find((g) => g.id === id) ?? null;
  }

  /** Applique un changement a la liste ; en cas d'echec d'ecriture, rien ne change. */
  commit(grooves) {
    if (!writeFile(LIBRARY, serialize(grooves))) return false;
    this.grooves = grooves;
    return true;
  }

  save(groove) {
    const now = Date.now();
    const copy = structuredClone(groove);
    copy.created ??= this.get(copy.id)?.created ?? now;
    copy.updated = now;
    return this.commit([copy, ...this.grooves.filter((g) => g.id !== copy.id)]);
  }

  /** Change un champ de rangement (favori, titre, tags) sans toucher a la date. */
  patch(id, fields) {
    return this.commit(this.grooves.map((g) => (g.id === id ? { ...g, ...fields } : g)));
  }

  /** @returns {(() => boolean)|null} de quoi annuler la suppression. */
  remove(id) {
    const at = this.grooves.findIndex((g) => g.id === id);
    if (at < 0) return null;
    const groove = this.grooves[at];
    if (!this.commit(this.grooves.filter((g) => g.id !== id))) return null;
    return () => this.commit([...this.grooves.slice(0, at), groove, ...this.grooves.slice(at)]);
  }

  /**
   * Ajoute les grooves d'une sauvegarde. Un groove deja present n'est remplace que
   * par une version plus recente. @returns {{added, updated, skipped}|null}
   */
  importBackup(text) {
    let list;
    try {
      list = JSON.parse(text)?.grooves;
    } catch {
      return null;
    }
    if (!Array.isArray(list)) return null;
    const result = { added: 0, updated: 0, skipped: 0 };
    const merged = new Map(this.grooves.map((g) => [g.id, g]));
    for (const raw of list) {
      const g = normalize(raw);
      const mine = g && merged.get(g.id);
      if (!g || (mine && (mine.updated ?? 0) >= (g.updated ?? 0))) {
        result.skipped++;
        continue;
      }
      merged.set(g.id, g);
      result[mine ? 'updated' : 'added']++;
    }
    return this.commit([...merged.values()]) ? result : null;
  }

  backup() {
    return serialize(this.grooves);
  }

  loadDraft() {
    const raw = this.parse(DRAFT);
    const groove = normalize(raw?.groove);
    return groove && { groove, base: typeof raw.base === 'string' ? raw.base : '' };
  }

  saveDraft(groove, base) {
    return writeFile(DRAFT, JSON.stringify({ groove, base }));
  }

  saveSettings(fields) {
    Object.assign(this.settings, fields);
    writeFile(SETTINGS, JSON.stringify(this.settings));
  }
}

const serialize = (grooves) => JSON.stringify({ app: 'grooves', version: 1, grooves });

/** Empreinte du contenu musical et du titre : sert a savoir s'il reste a enregistrer. */
export function contentKey(g) {
  const { title, author, comments, tags, tempo, swing, beats, unit, div, lanes, measures } = g;
  return JSON.stringify([title, author, comments, tags, tempo, swing, beats, unit, div, [...lanes].sort(), measures]);
}
