/** Le groove ouvert : modifications, annulation, brouillon, enregistrement. */
import { Store, contentKey } from '../store.js';
import { starter } from '../presets.js';

const HISTORY = 100;

export const store = new Store();

const listeners = [];
let draftTimer;

export const session = {
  groove: null,
  /** Empreinte du dernier etat enregistre (ou ouvert tel quel) ; '' : jamais enregistre. */
  base: '',
  measure: 0,
  past: [],
  future: [],

  onChange(fn) {
    listeners.push(fn);
  },

  notify() {
    for (const fn of listeners) fn();
  },

  dirty() {
    return contentKey(this.groove) !== this.base;
  },

  /** Ouvre un groove. `saved` : son etat actuel ne merite pas d'etre enregistre. */
  open(groove, { saved }) {
    this.groove = structuredClone(groove);
    this.base = saved ? contentKey(this.groove) : '';
    this.measure = 0;
    this.past = [];
    this.future = [];
    this.flushDraft();
    this.notify();
  },

  /**
   * Modifie le groove. `merge` : cle commune a une rafale de changements (un curseur
   * qu'on glisse, un trait sur la grille), annulee en une fois.
   */
  edit(change, merge = null) {
    const before = JSON.stringify(this.groove);
    change(this.groove);
    if (JSON.stringify(this.groove) === before) return;
    if (!merge || merge !== this.merging) {
      this.past.push(before);
      if (this.past.length > HISTORY) this.past.shift();
    }
    this.merging = merge;
    this.future = [];
    this.changed();
  },

  endMerge() {
    this.merging = null;
  },

  step(from, to) {
    if (!from.length) return;
    const { id, fav } = this.groove;
    to.push(JSON.stringify(this.groove));
    // Annuler ne change que le contenu, pas l'identite prise a l'enregistrement.
    this.groove = { ...JSON.parse(from.pop()), id, fav };
    this.merging = null;
    this.changed();
  },
  undo() {
    this.step(this.past, this.future);
  },
  redo() {
    this.step(this.future, this.past);
  },

  changed() {
    this.measure = Math.min(this.measure, this.groove.measures.length - 1);
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => this.flushDraft(), 300);
    this.notify();
  },

  flushDraft() {
    clearTimeout(draftTimer);
    store.saveDraft(this.groove, this.base);
  },

  save() {
    if (!store.save(this.groove)) return false;
    this.base = contentKey(this.groove);
    this.flushDraft();
    this.notify();
    return true;
  },

  restore() {
    const draft = store.loadDraft();
    if (draft) {
      this.groove = draft.groove;
      this.base = draft.base;
      this.notify();
    } else this.open(starter(), { saved: true });
  },
};
