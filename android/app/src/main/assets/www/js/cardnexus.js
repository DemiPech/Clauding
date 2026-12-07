/**
 * Client CardNexus (https://docs.cardnexus.com).
 *
 * Un "deck" ici est une location d'inventaire dont l'icone est `deck`.
 * On lit ses lignes (GET /inventory?location=...), on resout les produits en
 * lot (POST /products/search avec productIds), puis on normalise le tout dans
 * la meme forme que fabrary.js pour que l'interface affiche les deux sources
 * avec le meme rendu.
 *
 * Portage navigateur de lib/cardnexus.js : la cle d'API vient des reglages de
 * l'app (localStorage) au lieu de api_key.txt.
 *
 * Les appels passent par un client minimal (js/cardnexus-api.js) qui
 * construit les requetes et emprunte le pont natif ; regulation, reprises,
 * idempotence et messages d'erreur sont ici.
 */
import { ApiError, createClient } from './cardnexus-api.js';
import { cardImageUrl, fabraryIdentifier } from './fabrary.js';
import { completionRows, productPriceInfo, TIERS } from './completion.js';
import { vaultCardClasses, vaultCatalog } from './cardvault.js';
import { storeGet, storeSet } from './store.js';
import { uuid } from './http.js';
import { silent, pauseFor, formatCount } from './progress.js';

const BASE = 'https://public-api.cardnexus.com/v1';
const DECK_ICON = 'deck';
const PRODUCT_BATCH = 200;
const KEY_STORAGE = 'cardnexus_api_key';

export class CardnexusError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'CardnexusError';
    this.status = status;
  }
}

// --- Cle d'API -------------------------------------------------------------

export function getApiKey() {
  try {
    return localStorage.getItem(KEY_STORAGE)?.trim() || null;
  } catch {
    return null;
  }
}

export function setApiKey(value) {
  const key = String(value || '').trim();
  if (key) localStorage.setItem(KEY_STORAGE, key);
  else localStorage.removeItem(KEY_STORAGE);
}

export const isConfigured = () => Boolean(getApiKey());

// --- Appels ----------------------------------------------------------------

// CardNexus autorise 60 requetes/minute et par compte. Monter un deck en
// consomme une par nom de carte : sans regulation on prend un 429 en plein
// milieu d'un plan. On s'auto-limite un cran en dessous et on attend plutot que
// d'echouer.
const RATE_LIMIT = 55;
const RATE_WINDOW_MS = 60_000;
const recentCalls = [];

// Le quota tel que l'API le dit (en-tetes X-RateLimit-* de chaque reponse) :
// la limite la plus pressante, par minute (60) ou par heure (600 recherches
// d'inventaire). A zero, on attend la remise a zero plutot que de prendre un 429.
const quota = { remaining: null, limit: null, resetAt: 0 };

function readQuota(status, headers) {
  const number = (name) => {
    const value = Number(headers?.get?.(name));
    return headers?.get?.(name) != null && Number.isFinite(value) ? value : null;
  };
  const remaining = number('x-ratelimit-remaining');
  if (remaining == null) return;
  quota.remaining = remaining;
  quota.limit = number('x-ratelimit-limit');
  const reset = number('x-ratelimit-reset');
  quota.resetAt = reset ? reset * 1000 : Date.now() + RATE_WINDOW_MS;
}

/** Attend la remise a zero du quota de l'API s'il est epuise. */
async function waitForQuota() {
  if (quota.remaining == null || quota.remaining > 0) return;
  const waitMs = quota.resetAt - Date.now();
  if (waitMs <= 0) {
    quota.remaining = null;
    return;
  }
  const hourly = (quota.limit || 0) > 60;
  pauseFor(waitMs + 500, hourly ? 'Quota horaire CardNexus atteint' : 'Quota CardNexus atteint');
  await new Promise((resolve) => setTimeout(resolve, waitMs + 500));
  quota.remaining = null;
}

async function throttle() {
  await waitForQuota();
  for (;;) {
    const now = Date.now();
    while (recentCalls.length && now - recentCalls[0] > RATE_WINDOW_MS) recentCalls.shift();
    if (recentCalls.length < RATE_LIMIT) {
      recentCalls.push(now);
      return;
    }
    const waitMs = RATE_WINDOW_MS - (now - recentCalls[0]) + 50;
    pauseFor(waitMs, 'CardNexus accepte 60 requêtes par minute');
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}

// Un 429 n'est pas une erreur a remonter : l'API dit combien attendre
// (Retry-After), on patiente et on rejoue. Au-dela, on abandonne.
const MAX_RATE_RETRIES = 3;

// Deux 409 sont des attentes, pas des refus : l'inventaire est occupe par une
// autre mise a jour (import, modification en masse, prix), ou la meme requete
// (meme Idempotency-Key) tourne encore. L'API dit combien attendre ; on rejoue
// la requete a l'identique (meme cle), elle ne s'appliquera qu'une fois.
const WAIT_CODES = {
  INVENTORY_BUSY: 'Inventaire CardNexus occupé par une autre mise à jour',
  IDEMPOTENCY_IN_PROGRESS: 'Requête précédente encore en cours chez CardNexus',
};
const MAX_WAIT_RETRIES = 6;
const MAX_WAIT_SECONDS = 120;

const BUSY_OPERATIONS = { import: 'un import', edit: 'une modification en masse', reprice: 'une mise à jour des prix' };

let client = null;
let clientKey = null;

/** Le client de l'API, recree si la cle d'API change. */
function api() {
  const key = getApiKey();
  if (!key) {
    throw new CardnexusError("Aucune clé d'API CardNexus : ajoutez-la dans les réglages (⚙).", 503);
  }
  if (!client || clientKey !== key) {
    client = createClient({ apiKey: key, baseURL: BASE, onResponse: readQuota });
    clientKey = key;
  }
  return client;
}

/**
 * Options d'une ecriture rejouable : l'en-tete Idempotency-Key, la meme cle a
 * chaque reprise, pour qu'elle ne s'applique qu'une fois.
 */
const idempotent = (key) => ({ headers: { 'Idempotency-Key': key } });

/**
 * Le corps d'erreur de l'API : { code, status, message, data } (le code est
 * stable, c'est lui qu'on regarde ; le message est pour les journaux).
 */
function errorBody(err) {
  const body = err.error;
  if (!body || typeof body !== 'object') return {};
  return body.code ? body : body.error && typeof body.error === 'object' ? body.error : body;
}

/** Secondes a attendre d'apres l'erreur : data.retryAfter, sinon l'en-tete Retry-After. */
function retryAfterSeconds(err, fallback = 10) {
  const fromBody = Number(errorBody(err).data?.retryAfter);
  const fromHeader = Number(err.headers?.get?.('retry-after'));
  return fromBody > 0 ? fromBody : fromHeader > 0 ? fromHeader : fallback;
}

/** Le detail d'une erreur de l'API, tel que CardNexus le renvoie. */
function errorDetail(err) {
  const body = err.error;
  if (!body) return '';
  if (typeof body === 'string') return body.slice(0, 200);
  return String(body.message || body.error?.message || JSON.stringify(body)).slice(0, 200);
}

/** Un 409 qu'on ne rejoue pas, traduit d'apres son code. */
function conflictError(code, data, err) {
  if (code === 'INVENTORY_BUSY' || code === 'IDEMPOTENCY_IN_PROGRESS') {
    return new CardnexusError(
      `${WAIT_CODES[code]} depuis trop longtemps : rien n'a été modifié, réessayez dans quelques minutes.`,
      409,
    );
  }
  if (code === 'CLIENT_REQUEST_ID_REUSED') {
    return new CardnexusError("CardNexus a refusé une requête rejouée avec un contenu différent : rien n'a été modifié.", 409);
  }
  // Un nom deja pris (emplacement, tag) : CONFLICT, ou une ancienne reponse sans code.
  if (!code || code === 'CONFLICT') return new CardnexusError('Ce nom est déjà utilisé par un autre emplacement.', 409);
  return new CardnexusError(`CardNexus a refusé l'opération (${code}). ${errorDetail(err)}`.trim(), 409);
}

/**
 * Un appel a l'API : `run(client)` renvoie la promesse d'une operation. On
 * regule le debit, on rejoue apres un 429 en suivant Retry-After, et on
 * traduit les erreurs de l'API en CardnexusError lisibles.
 */
async function call(run) {
  const cn = api();
  let waits = 0;
  for (let attempt = 0; ; attempt += 1) {
    await throttle();
    try {
      return await run(cn);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.status === undefined) {
        const reason = err.cause?.message || err.message;
        throw new CardnexusError(`Connexion à CardNexus impossible (${reason}).`, 502);
      }
      if (err.status === 401) throw new CardnexusError("Clé d'API CardNexus refusée (401).", 401);
      if (err.status === 429) {
        const retry = Number(err.headers?.get('retry-after')) || 10;
        if (attempt < MAX_RATE_RETRIES) {
          pauseFor((retry + 1) * 1000, 'Quota CardNexus atteint');
          await new Promise((resolve) => setTimeout(resolve, (retry + 1) * 1000));
          continue;
        }
        throw new CardnexusError(`Quota CardNexus atteint. Reessayez dans ${retry} secondes.`, 429);
      }
      if (err.status === 409) {
        const { code, data } = errorBody(err);
        if (WAIT_CODES[code] && waits < MAX_WAIT_RETRIES) {
          const seconds = Math.min(MAX_WAIT_SECONDS, retryAfterSeconds(err));
          const what = code === 'INVENTORY_BUSY' && BUSY_OPERATIONS[data?.operation]
            ? `Inventaire CardNexus occupé par ${BUSY_OPERATIONS[data.operation]}`
            : WAIT_CODES[code];
          waits += 1;
          pauseFor((seconds + 1) * 1000, what);
          await new Promise((resolve) => setTimeout(resolve, (seconds + 1) * 1000));
          continue;
        }
        throw conflictError(code, data, err);
      }
      if (err.status === 403 && errorBody(err).code === 'DATA_PERMISSION_REQUIRED') {
        const permission = errorBody(err).data?.permission || '?';
        throw new CardnexusError(`Votre clé CardNexus n'a pas la permission de données « ${permission} ».`, 403);
      }
      throw new CardnexusError(`CardNexus a repondu ${err.status}. ${errorDetail(err)}`, 502);
    }
  }
}

// POST /inventory/search rend 200 lignes par page (contre 100 pour
// GET /inventory) et filtre plusieurs endroits a la fois : deux fois moins de
// requetes pour lire un endroit. Il pagine par position, jusqu'a 10 000 lignes.
const LINES_PAGE = 200;

// L'app ne s'occupe que de Flesh and Blood : toute lecture de l'inventaire est
// filtree sur ce jeu, les cartes des autres jeux restent invisibles et intactes.
const GAME = 'fab';
const FAB_ONLY = { game: GAME };
// Sans curseur, la pagination par position s'arrete a 10 000 resultats.
const SEARCH_WINDOW = 10_000;
// Garde-fou : 2 000 pages de 200, soit 400 000 lignes.
const MAX_PAGES = 2000;
const LOCATIONS_PER_QUERY = 50;

/** Où en est une lecture de lignes : « 400 / 1 234 lignes ». */
function reportLines(progress, read, total) {
  if (total) progress.report(read / total, `${formatCount(read)} / ${formatCount(total)} lignes`);
  else progress.detail(`${formatCount(read)} lignes lues`);
}

/**
 * Toutes les pages d'une recherche (lignes ou catalogue), au curseur :
 * `pagination.nextCursor` renvoye tel quel, avec les memes filtres et le meme
 * tri, sans limite de profondeur. Une reponse sans curseur mais avec
 * `hasMore` (ancienne pagination) continue par position, jusqu'a 10 000.
 * `search(cn, page)` lance une page (`page` : { cursor } ou { offset }) ;
 * `onPage(items, total)` recoit chaque page et le total annonce par la
 * premiere. Rend tous les elements.
 */
async function searchPages(search, onPage = () => {}) {
  const items = [];
  let total = null;
  let page = {};
  for (let n = 0; n < MAX_PAGES; n += 1) {
    const res = await call((cn) => search(cn, page));
    const data = res.data || [];
    items.push(...data);
    total ??= res.pagination?.total ?? null;
    onPage(items, total);
    const cursor = res.pagination?.nextCursor;
    if (cursor) page = { cursor };
    else if (res.pagination?.hasMore && data.length && items.length < SEARCH_WINDOW) page = { offset: items.length };
    else return items;
  }
  return items;
}

/** Toutes les lignes repondant a ce filtre de recherche, page apres page. */
function searchAllLines(filters, progress = silent) {
  return searchPages(
    (cn, page) => cn.lines.search({ ...filters, gameFilters: FAB_ONLY, limit: LINES_PAGE, sortBy: 'name', ...page }),
    // L'API donne le nombre total de lignes : de quoi afficher un vrai pourcentage.
    (lines, total) => reportLines(progress, lines.length, total),
  );
}

/** Les lignes rangees dans ces endroits (par lots de 50 noms, limite de l'API). */
async function linesAtLocations(names, progress = silent) {
  const lines = [];
  const chunks = Math.max(1, Math.ceil(names.length / LOCATIONS_PER_QUERY));
  for (let i = 0; i < names.length; i += LOCATIONS_PER_QUERY) {
    const values = names.slice(i, i + LOCATIONS_PER_QUERY);
    const part = i / LOCATIONS_PER_QUERY;
    const found = await searchAllLines({ location: { op: 'or', values } }, progress.sub(part / chunks, (part + 1) / chunks));
    // La recherche de CardNexus renvoie parfois, pour « sans emplacement »
    // (null), des lignes qui en ont un : on ne garde que ce que chaque ligne
    // dit d'elle-même.
    const wanted = new Set(values.map(placeKey));
    lines.push(...found.filter((line) => wanted.has(placeKey(line.location))));
  }
  return lines;
}

/** Nom d'emplacement comparable : la casse ne compte pas, « aucun » vaut null. */
const placeKey = (name) => (name == null || name === '' ? null : String(name).toLowerCase());

// --- Copie locale de la collection --------------------------------------------
//
// Relire toute la collection coute une recherche par 200 lignes, et la
// recherche d'inventaire est plafonnee a 600 requetes par heure : une
// collection de 10 000 lignes epuiserait ce quota en une douzaine de
// lectures (comptage, recensements, suivis). On garde donc toutes les lignes
// sur le telephone (IndexedDB) et on ne relit que ce qui a change :
//
// - les lignes modifiees depuis la derniere lecture (`updatedSince`, avec une
//   marge de 10 minutes : la recherche peut avoir quelques secondes de retard) ;
// - le nombre total de lignes (une requete d'une ligne) : s'il ne correspond
//   plus (une ligne supprimee ne remonte pas par `updatedSince`), on relit tout ;
// - et tout, de toute facon, une fois par jour.
//
// Les ecritures de l'app tiennent la copie a jour : lignes supprimees retirees,
// lignes deplacees ou ajoutees relues par leur identifiant, emplacements
// renommes ou supprimes reportes.

const COLLECTION_STORAGE = 'cardnexus_collection';
const SYNC_MARGIN_MS = 10 * 60 * 1000;
const FULL_READ_MS = 24 * 3600 * 1000;

/** Empreinte de la cle (pas la cle) : la copie d'un compte ne sert pas a un autre. */
function keyPrint(key) {
  let hash = 5381;
  for (const char of key || '') hash = ((hash * 33) ^ char.charCodeAt(0)) >>> 0;
  return hash.toString(36);
}

const collectionKey = () => `${COLLECTION_STORAGE}:${keyPrint(getApiKey())}`;

// La copie en memoire : { key, lines: Map(id -> ligne), syncedAt, fullAt }.
let localCollection = null;
let syncing = null;

async function loadLocalCollection() {
  const key = collectionKey();
  if (localCollection?.key === key) return localCollection;
  const stored = await storeGet(key);
  localCollection = stored?.v === 1
    ? {
        key,
        lines: new Map(stored.lines.map((line) => [line.id, line])),
        syncedAt: stored.syncedAt,
        fullAt: stored.fullAt,
        touched: new Set(stored.touched || []),
      }
    : null;
  return localCollection;
}

async function saveLocalCollection() {
  const local = localCollection;
  if (!local) return;
  await storeSet(local.key, {
    v: 1,
    syncedAt: local.syncedAt,
    fullAt: local.fullAt,
    touched: [...local.touched],
    lines: [...local.lines.values()],
  });
}

/** Relit toute la collection et en fait la copie locale. */
async function readWholeCollection(progress) {
  const startedAt = Date.now();
  const lines = await searchAllLines({}, progress);
  localCollection = {
    key: collectionKey(),
    lines: new Map(lines.map((line) => [line.id, line])),
    syncedAt: startedAt,
    fullAt: startedAt,
    touched: new Set(),
  };
  await saveLocalCollection();
}

/** Met la copie locale a jour : ce qui a change, ou tout si elle est perimee. */
async function syncCollection(progress = silent) {
  const local = await loadLocalCollection();
  if (!local || Date.now() - local.fullAt > FULL_READ_MS) return readWholeCollection(progress);

  const startedAt = Date.now();
  const since = new Date(local.syncedAt - SYNC_MARGIN_MS).toISOString();
  const changed = await searchAllLines({ updatedSince: since }, progress.sub(0, 0.5));
  for (const line of changed) local.lines.set(line.id, line);
  // Les lignes que l'app a touchees (deplacees, fusionnees, entamees) : relues
  // par leur identifiant, une disparue est retiree, sans tout relire.
  if (local.touched.size) await refreshLocalLines([...local.touched], progress.sub(0.5, 0.6));

  // Une ligne supprimee ne remonte pas : le total le trahit.
  const head = await call((cn) => cn.lines.search({ gameFilters: FAB_ONLY, limit: 1 }));
  const total = head.pagination?.total;
  if (total != null && total !== local.lines.size) return readWholeCollection(progress.sub(0.6, 1));

  local.syncedAt = startedAt;
  await saveLocalCollection();
  progress.report(1);
}

/**
 * Toute la collection (lignes de quantite non nulle), depuis la copie locale
 * mise a jour (`syncCollection`) : quelques requetes au lieu d'une par 200
 * lignes. Deux lectures simultanees partagent la meme mise a jour.
 */
export async function allCollectionLines(progress = silent) {
  syncing ||= syncCollection(progress).finally(() => {
    syncing = null;
  });
  await syncing;
  return [...localCollection.lines.values()].filter((line) => line.quantity > 0);
}

/** Retire ces lignes de la copie locale (supprimees par l'app). */
function forgetLocalLines(ids) {
  if (!localCollection || !ids.length) return;
  for (const id of ids) localCollection.lines.delete(id);
  saveLocalCollection();
}

/**
 * Relit ces lignes par leur identifiant (200 par requete) et les reporte dans
 * la copie locale. Une ligne qui ne revient pas (fusionnee dans une autre,
 * supprimee) est retiree.
 */
async function refreshLocalLines(ids, progress = silent) {
  const local = localCollection;
  const unique = [...new Set(ids.filter(Boolean))];
  const found = [];
  for (let i = 0; i < unique.length; i += 200) {
    found.push(...(await searchAllLines({ inventoryIds: unique.slice(i, i + 200) })));
    progress.report(Math.min(1, (i + 200) / unique.length));
  }
  const back = new Set(found.map((line) => line.id));
  for (const line of found) local.lines.set(line.id, line);
  for (const id of unique) if (!back.has(id)) local.lines.delete(id);
  local.touched.clear();
}

/**
 * Note les lignes qu'une ecriture vient de toucher : elles seront relues par
 * leur identifiant a la prochaine mise a jour de la copie locale (rien n'est
 * relu tout de suite : le quota de recherche est compte).
 */
function noteTouchedLines(ids) {
  if (!localCollection) return;
  for (const id of ids) if (id) localCollection.touched.add(id);
  saveLocalCollection();
}

/** Reporte dans la copie locale un emplacement renomme (`to`) ou supprime (`to` = null). */
function relabelLocalLines(from, to) {
  if (!localCollection) return;
  const key = placeKey(from);
  for (const line of localCollection.lines.values()) if (placeKey(line.location) === key) line.location = to;
  saveLocalCollection();
}

/** Nom et pitch de ces produits, pour decrire des changements. */
export async function productNames(productIds, progress = silent) {
  const products = await resolveProducts(productIds, progress);
  return Object.fromEntries(
    [...products].map(([id, product]) => [
      id,
      { name: cleanName(product.name), pitch: product.attributes?.pitch ?? null, printNumber: product.printNumber || null },
    ]),
  );
}

/**
 * Nombre de cartes par endroit, pour toute la collection (copie locale mise a
 * jour). Les lignes sans endroit sont comptees sous la cle `null`.
 */
export async function countByLocation(progress = silent) {
  const counts = new Map();
  for (const line of await allCollectionLines(progress)) {
    const place = line.location ?? null;
    counts.set(place, (counts.get(place) || 0) + line.quantity);
  }
  return counts;
}

// Le catalogue ne bouge quasiment jamais et les decks partagent des cartes :
// on garde les fiches produit en memoire, et sur le telephone (IndexedDB) un
// mois, sans leurs prix (ils bougent, et viennent toujours d'une lecture fraiche).
const productCache = new Map();
const PRODUCTS_STORAGE = 'cardnexus_products';
const PRODUCTS_TTL_MS = 30 * 24 * 3600 * 1000;
let productsLoaded = null;

function loadStoredProducts() {
  productsLoaded ||= storeGet(PRODUCTS_STORAGE).then((stored) => {
    if (stored?.v !== 1 || Date.now() - stored.at > PRODUCTS_TTL_MS) return;
    for (const product of stored.products) if (!productCache.has(product.id)) productCache.set(product.id, product);
  });
  return productsLoaded;
}

let productsSaveTimer = null;

/** Garde les fiches produit (sans prix ni disponibilite) ; ecriture regroupee. */
function saveProducts() {
  clearTimeout(productsSaveTimer);
  productsSaveTimer = setTimeout(() => {
    const products = [...productCache.values()].map(({ pricesByFinish, availability, ...product }) => product);
    storeSet(PRODUCTS_STORAGE, { v: 1, at: Date.now(), products });
  }, 1000);
}

async function resolveProducts(productIds, progress = silent) {
  await loadStoredProducts();
  const missing = [...new Set(productIds)].filter((id) => !productCache.has(id));
  const catalogue = progress.sub(0, 0.85);

  for (let i = 0; i < missing.length; i += PRODUCT_BATCH) {
    catalogue.report(i / missing.length, `Catalogue : ${formatCount(i)} / ${formatCount(missing.length)} cartes`);
    const res = await call((cn) =>
      cn.products.search({ productIds: missing.slice(i, i + PRODUCT_BATCH), limit: PRODUCT_BATCH }),
    );
    for (const product of res.data || []) productCache.set(product.id, product);
  }
  if (missing.length) saveProducts();

  const products = new Map(productIds.map((id) => [id, productCache.get(id)]).filter(([, p]) => p));
  await completeClasses([...products.values()], progress.sub(0.85, 1));
  progress.report(1);
  return products;
}

// --- Classes et talents manquants : Card Vault en renfort -----------------------
//
// CardNexus ne connait pas encore certaines classes (Pirate, Necromancer…) ni
// certains talents (Revered, Reviled…) : ces cartes arrivent sans. Card Vault,
// la base officielle, les connait. Pour chaque carte sans classe ou sans
// talent, on cherche les siens dans l'index Card Vault (toutes les cartes,
// garde une semaine), et on garde la reponse sur le telephone : une carte ne
// change pas de classe. Une carte vraiment sans talent n'est cherchee qu'une
// fois, puis la reponse gardee suffit.

const CLASS_CACHE_STORAGE = 'fabrary_classes';
// Une carte que Card Vault ne connait pas encore (extension toute neuve) est
// recherchee le lendemain.
const CLASS_RETRY_MS = 24 * 3600 * 1000;
const classChecked = new WeakSet();

const hasClasses = (product) => (product.attributes?.classes || []).some((c) => c && c !== 'NotClassed');
const hasTalents = (product) => (product.attributes?.talents || []).some(Boolean);

function readClassCache() {
  try {
    return JSON.parse(localStorage.getItem(CLASS_CACHE_STORAGE)) || {};
  } catch {
    return {};
  }
}

function writeClassCache(cache) {
  try {
    localStorage.setItem(CLASS_CACHE_STORAGE, JSON.stringify(cache));
  } catch {
    // Memoire pleine : FaBrary sera simplement redemande la prochaine fois.
  }
}

/** Cle d'une carte dans le cache des classes (nom + couleur de pitch). */
const fabraryIdOf = (product) => fabraryIdentifier(cleanName(product.name), product.attributes?.pitch);

/**
 * Cherche dans Card Vault les classes et talents de ces cartes
 * (`cards` : [{ id, name, pitch }]) et les note dans le cache.
 */
async function lookUpClasses(cards, cache, now, progress) {
  const found = await vaultCardClasses(cards, progress);
  for (const { id } of cards) cache[id] = found[id] ? { ...found[id], at: now } : { missing: true, at: now };
  writeClassCache(cache);
}

/** Complete, d'apres Card Vault, les classes et talents des cartes qui n'en ont pas. */
async function completeClasses(products, progress = silent) {
  const todo = products.filter(
    (product) =>
      !classChecked.has(product) && product.productType !== 'sealed' && (!hasClasses(product) || !hasTalents(product)),
  );
  if (!todo.length) return;

  const cache = readClassCache();
  const now = Date.now();
  const unknown = [
    ...new Map(
      todo.map((product) => [
        fabraryIdOf(product),
        { id: fabraryIdOf(product), name: cleanName(product.name), pitch: product.attributes?.pitch ?? null },
      ]),
    ).values(),
  ].filter(({ id }) => {
    const hit = cache[id];
    return !hit || (hit.missing && now - hit.at > CLASS_RETRY_MS);
  });
  if (unknown.length) {
    progress.detail(`Classes et talents : ${formatCount(unknown.length)} carte${unknown.length > 1 ? 's' : ''} sur Card Vault`);
    try {
      await lookUpClasses(unknown, cache, now, progress);
    } catch {
      // Card Vault injoignable : on s'en tient a ce que dit CardNexus, et on
      // reessaiera au prochain affichage.
      return;
    }
  }

  for (const product of todo) {
    classChecked.add(product);
    const hit = cache[fabraryIdOf(product)];
    if (!hit || hit.missing) continue;
    // Ce que CardNexus sait deja l'emporte ; Card Vault ne fait que combler.
    const attrs = product.attributes || {};
    product.attributes = {
      ...attrs,
      ...(!hasClasses(product) && hit.classes?.length ? { classes: hit.classes } : {}),
      ...(!hasTalents(product) && hit.talents?.length ? { talents: hit.talents } : {}),
    };
  }
}

// --- Locations -------------------------------------------------------------

const byName = (a, b) => a.name.localeCompare(b.name, 'fr');

/** Toutes les locations, avec leur icone — les destinations possibles d'un deplacement. */
export async function listLocations() {
  const locations = await call((cn) => cn.locations.list());
  return locations.map(({ name, color, icon }) => ({ name, color, icon })).sort(byName);
}

export async function listDeckLocations() {
  const locations = await listLocations();
  return locations.filter((loc) => loc.icon === DECK_ICON).map(({ name, color }) => ({ name, color }));
}

// --- Normalisation ---------------------------------------------------------

const PITCH_NAMES = { 1: 'Red', 2: 'Yellow', 3: 'Blue' };

/**
 * Cle de regroupement d'une carte : `fabId` (slug + pitch) rassemble les
 * reimpressions et les finitions d'une meme carte, ce qu'attend une decklist.
 */
const mergeKey = (product) =>
  product.attributes?.fabId ||
  [product.nameSlug, product.attributes?.pitch].filter(Boolean).join('-') ||
  String(product.id);

/** Nom de carte sans le suffixe de pitch que CardNexus ajoute, ex. "Buckwild (Blue)". */
const cleanName = (name) => name.replace(/\s*\((Red|Yellow|Blue)\)\s*$/i, '');

/**
 * La cle d'un produit parmi celles d'une liste (`keys`) : son fabId, sinon
 * son nom + pitch. Le fabId de CardNexus ne suit pas toujours notre slug
 * (ponctuation, carte renommee) ; le nom, lui, est le meme des deux cotes.
 */
function keyAmong(product, keys) {
  const key = mergeKey(product);
  if (keys.has(key)) return key;
  const byName = fabKey(cleanName(product.name), product.attributes?.pitch);
  return keys.has(byName) ? byName : key;
}

/**
 * Une ligne d'inventaire telle que l'interface la manipule. `inventoryId` est
 * ce qui identifie la ligne a deplacer : c'est la vraie granularite de l'API,
 * plus fine que la carte affichee.
 */
function describeLine(line, product) {
  return {
    inventoryId: line.id,
    printNumber: product.printNumber || null,
    expansion: product.expansion?.name || null,
    finish: line.finish,
    condition: line.condition,
    language: line.language,
    quantity: line.quantity,
    location: line.location || null,
    forSale: Boolean(line.forSale),
    tags: line.tags || [],
    updatedAt: line.updatedAt || null,
  };
}

function zoneOf(types) {
  if (types.includes('Hero')) return 'hero';
  if (types.includes('Weapon')) return 'weapons';
  if (types.includes('Equipment')) return 'equipment';
  return 'deck';
}

function buildCard(group) {
  const { product, quantity, printings } = group;
  const attrs = product.attributes || {};

  // CardNexus renvoie 0 la ou la carte n'imprime simplement aucune valeur.
  // Heros, armes et equipements n'ont jamais de cout, et n'affichent attaque ou
  // defense que si la valeur est non nulle ; les cartes de deck, elles, peuvent
  // vraiment couter 0 ou defendre 0, on ne touche donc qu'a leur attaque.
  const types = attrs.types || [];
  const permanent = ['Hero', 'Weapon', 'Equipment'].some((t) => types.includes(t));
  const isAttack = (attrs.subTypes || []).includes('Attack') || types.includes('Weapon');

  const drop = (value, whenZero) => (value === 0 && whenZero ? null : value ?? null);
  const cost = drop(attrs.cost, permanent);
  const power = drop(attrs.attack, permanent || !isAttack);
  const defense = drop(attrs.defense, permanent);

  return {
    id: mergeKey(product),
    name: cleanName(product.name),
    quantity,
    image: product.printNumber || null,
    // Quelques produits n'ont pas d'illustration chez CardNexus ; les codes
    // d'impression sont les memes que ceux de FaBrary, qui sert de repli.
    imageUrl: product.imageUrl || cardImageUrl(product.printNumber),
    pitch: attrs.pitch ?? null,
    pitchName: attrs.pitch ? PITCH_NAMES[attrs.pitch] : null,
    cost,
    power,
    defense,
    types: attrs.types || [],
    subtypes: attrs.subTypes || [],
    talents: attrs.talents || [],
    classes: attrs.classes || [],
    expansion: product.expansion?.name || null,
    keywords: [],
    rarity: product.rarity || attrs.rarity || null,
    typeText: [(attrs.classes || []).join(' '), (attrs.types || []).join(' ')]
      .filter(Boolean)
      .join(' '),
    text: attrs.description || '',
    intellect: attrs.intellect ?? null,
    life: attrs.life ?? null,
    printings,
    foil: printings.some((p) => p.finish && p.finish !== 'Standard'),
  };
}

const byNameThenPitch = (a, b) => a.name.localeCompare(b.name) || (a.pitch ?? 0) - (b.pitch ?? 0);

/**
 * Pseudo-emplacement des cartes qui n'en ont aucun : il s'ouvre comme un
 * emplacement (deckId = UNPLACED), mais se lit et s'adresse avec `null`.
 */
export const UNPLACED = '__sans_emplacement__';
export const UNPLACED_LABEL = 'Sans emplacement';

export async function fetchDeckFromLocation(locationName, progress = silent) {
  const unplaced = locationName === UNPLACED;
  const lines = await linesAtLocations([unplaced ? null : locationName], progress.sub(0, 0.8));
  if (!lines.length) {
    throw new CardnexusError(
      unplaced ? 'Toutes vos cartes ont un emplacement.' : `Aucune carte dans la location "${locationName}".`,
      404,
    );
  }

  const products = await resolveProducts(lines.map((l) => l.productId), progress.sub(0.8, 1));

  // Une carte = plusieurs lignes possibles (finitions, editions, etats).
  const groups = new Map();
  for (const line of lines) {
    const product = products.get(line.productId);
    if (!product) continue;

    const key = mergeKey(product);
    if (!groups.has(key)) groups.set(key, { product, quantity: 0, printings: [] });
    const group = groups.get(key);
    group.quantity += line.quantity;
    group.printings.push(describeLine(line, product));
    // On affiche l'illustration de l'edition la plus representee.
    if (line.quantity > (group.topQuantity || 0)) {
      group.topQuantity = line.quantity;
      group.product = product;
    }
  }

  const unresolved = lines.filter((l) => !products.has(l.productId)).length;

  const zones = { hero: [], weapons: [], equipment: [], deck: [] };
  for (const group of groups.values()) {
    const card = buildCard(group);
    zones[zoneOf(card.types)].push(card);
  }

  [zones.weapons, zones.equipment, zones.deck].forEach((list) => list.sort(byNameThenPitch));

  // Une location ne contient normalement qu'un heros ; s'il y en a plusieurs on
  // prend le premier et on laisse les autres dans le deck.
  const [heroCard, ...extraHeroes] = zones.hero.sort(byNameThenPitch);
  zones.deck.push(...extraHeroes);
  zones.deck.sort(byNameThenPitch);

  const hero = heroCard
    ? {
        // Toute la carte : sur un simple emplacement, le heros s'affiche et se
        // groupe comme les autres (type, classe, extension...).
        ...heroCard,
        id: heroCard.id,
        name: heroCard.name,
        image: heroCard.image,
        imageUrl: heroCard.imageUrl,
        intellect: heroCard.intellect,
        life: heroCard.life,
        classes: heroCard.classes,
        talents: heroCard.talents,
        typeText: heroCard.typeText,
        text: heroCard.text,
        // Le heros est une carte comme une autre cote inventaire : il porte ses
        // lignes, sinon "tout prendre" le laisserait derriere.
        pitch: heroCard.pitch,
        quantity: heroCard.quantity,
        printings: heroCard.printings,
      }
    : null;

  const total = (list) => list.reduce((sum, c) => sum + c.quantity, 0);

  return {
    source: 'cardnexus',
    deckId: locationName,
    unplaced,
    url: null,
    name: unplaced ? UNPLACED_LABEL : locationName,
    format: 'Inventaire CardNexus',
    notes: unresolved
      ? `${unresolved} ligne(s) d'inventaire n'ont pas pu etre resolues dans le catalogue CardNexus.`
      : null,
    tags: [],
    tournament: null,
    createdAt: null,
    updatedAt: lines.reduce((latest, l) => (l.updatedAt > latest ? l.updatedAt : latest), ''),
    author: null,
    hero,
    weapons: zones.weapons,
    equipment: zones.equipment,
    deck: zones.deck,
    sideboard: [],
    counts: {
      deck: total(zones.deck),
      weapons: total(zones.weapons),
      equipment: total(zones.equipment),
      sideboard: 0,
      unique: zones.deck.length,
    },
  };
}

// --- Recherche dans l'inventaire ------------------------------------------

const SEARCH_LIMIT = 60;

/**
 * Cherche des lignes d'inventaire par nom de carte, toutes locations confondues.
 * C'est le sens "ramener une carte dans le deck" : on voit ou sont les
 * exemplaires avant d'en prendre.
 */
export async function searchInventoryLines(query, { game = 'fab', progress = silent } = {}) {
  const term = String(query || '').trim();
  if (term.length < 2) {
    throw new CardnexusError('Tapez au moins deux caracteres.', 400);
  }

  const res = await call((cn) => cn.lines.search({ name: term, limit: SEARCH_LIMIT, gameFilters: { game } }));

  const lines = res.data || [];
  progress.report(0.5);
  const products = await resolveProducts(lines.map((l) => l.productId), progress.sub(0.5, 1));

  // Une entree par carte, ses lignes en dessous : meme lecture que dans un deck.
  const groups = new Map();
  for (const line of lines) {
    const product = products.get(line.productId);
    if (!product) continue;

    const key = mergeKey(product);
    if (!groups.has(key)) {
      groups.set(key, {
        id: key,
        name: cleanName(product.name),
        pitch: product.attributes?.pitch ?? null,
        pitchName: product.attributes?.pitch ? PITCH_NAMES[product.attributes.pitch] : null,
        imageUrl: product.imageUrl || cardImageUrl(product.printNumber),
        types: product.attributes?.types || [],
        lines: [],
      });
    }
    groups.get(key).lines.push(describeLine(line, product));
  }

  for (const group of groups.values()) {
    group.lines.sort((a, b) => (a.location || '').localeCompare(b.location || '', 'fr'));
    group.quantity = group.lines.reduce((sum, l) => sum + l.quantity, 0);
  }

  return {
    total: res.pagination?.total ?? lines.length,
    truncated: Boolean(res.pagination?.hasMore),
    // L'API classe par pertinence : la carte cherchee arrive en premier. On
    // garde cet ordre (les Map preservent l'insertion) au lieu de re-trier.
    cards: [...groups.values()],
  };
}

// --- Deplacements ----------------------------------------------------------

const MOVE_BATCH = 200;

const ERROR_LABELS = {
  NOT_FOUND: "cette ligne d'inventaire n'existe plus",
  INSUFFICIENT_QUANTITY: 'quantite insuffisante sur la ligne',
  INVALID_COUNT: 'quantite demandee superieure a la ligne',
  INVALID_ITEM: 'la ligne est citee deux fois dans le meme envoi',
  LOCATION_NOT_FOUND: 'cette location n existe pas',
  TAG_NOT_FOUND: 'tag inconnu',
};

/**
 * Deplace des fractions de lignes vers une location.
 *
 * `moves` : [{ inventoryId, count }]. `destination` est un nom de location
 * existante, ou null pour retirer les cartes de toute location. L'API decoupe
 * la ligne toute seule quand `count` est inferieur a sa quantite, et fusionne
 * a l'arrivee avec une ligne identique s'il y en a une.
 */
export async function moveLines(moves, destination) {
  if (!Array.isArray(moves) || !moves.length) {
    throw new CardnexusError('Aucun deplacement a appliquer.', 400);
  }
  if (moves.length > MOVE_BATCH) {
    throw new CardnexusError(`Maximum ${MOVE_BATCH} deplacements par envoi.`, 400);
  }

  // L'API rejette l'envoi entier si une ligne y figure deux fois.
  const seen = new Set();
  const items = moves.map(({ inventoryId, count }) => {
    if (!inventoryId || !Number.isInteger(count) || count < 1) {
      throw new CardnexusError('Deplacement invalide : inventoryId et count requis.', 400);
    }
    if (seen.has(inventoryId)) {
      throw new CardnexusError('La meme ligne apparait deux fois dans la selection.', 400);
    }
    seen.add(inventoryId);
    return { inventoryId, count, location: destination };
  });

  // La meme cle a chaque reprise : un envoi rejoue ne s'applique qu'une fois.
  const idempotencyKey = uuid();
  const res = await call((cn) => cn.bulkOperations.update({ items }, idempotent(idempotencyKey)));

  // Le stock a bouge : les recherches memorisees ne valent plus rien.
  forgetInventorySearches();

  const results = res.results || [];
  noteTouchedLines([...items.map((item) => item.inventoryId), ...results.map((result) => result.inventoryId)]);
  const applied = [];
  const failed = [];

  for (const result of results) {
    const move = moves[result.index];
    if (result.status === 'ok') {
      applied.push({ ...move, survivingId: result.inventoryId });
    } else {
      failed.push({ ...move, code: result.code, reason: ERROR_LABELS[result.code] || result.code });
    }
  }

  return { applied, failed, destination };
}

// --- Montage d'un deck a partir d'une liste ---------------------------------

/**
 * Cle de jointure entre une carte FaBrary et un produit CardNexus.
 *
 * CardNexus expose `attributes.fabId` = slug du nom + numero de pitch
 * ("buckwild-1"). FaBrary donne le nom et le pitch : on reconstruit donc la
 * meme cle des deux cotes, sans dependre du format d'identifiant de FaBrary.
 */
export const slugifyName = (name) =>
  String(name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const fabKey = (name, pitch) =>
  pitch ? `${slugifyName(name)}-${pitch}` : slugifyName(name);

const SEARCH_PAGE = 200;
const SLUG_CACHE_TTL_MS = 2 * 60 * 1000;

// Deux plans d'affilee partagent beaucoup de cartes. On garde les resultats un court moment — assez pour replanifier ou
// enchainer deux decks, assez peu pour ne pas travailler sur un stock perime.
const slugCache = new Map();

/** Vide le cache des recherches : l'inventaire vient de changer. */
export function forgetInventorySearches() {
  slugCache.clear();
}

/**
 * Toutes les lignes de l'inventaire pour ce slug, pitchs confondus. Le slug
 * de CardNexus peut differer du notre sur un nom ponctue (« What Happens
 * Next? ») : sans resultat, on cherche le nom en texte libre (`name`). Les
 * lignes d'autres cartes que cette recherche ramene sont ecartees ensuite,
 * au rapprochement par cle.
 */
async function linesForSlug(nameSlug, name = null) {
  const hit = slugCache.get(nameSlug);
  if (hit && hit.expiresAt > Date.now()) return hit.lines;

  const searchAll = (filter) =>
    searchPages((cn, page) => cn.lines.search({ ...filter, limit: SEARCH_PAGE, gameFilters: FAB_ONLY, ...page }));
  let lines = await searchAll({ nameSlug });
  if (!lines.length && name) lines = await searchAll({ name });

  slugCache.set(nameSlug, { lines, expiresAt: Date.now() + SLUG_CACHE_TTL_MS });
  return lines;
}

// products.search et lines.search prennent 200 noms ou produits par requete.
const BATCH_200 = 200;

/**
 * Les lignes de l'inventaire de ces cartes (`cards` : [[slug, nom]…]), toutes
 * impressions et tous pitchs, rangees par slug. Au lieu d'une recherche par
 * nom de carte : le catalogue de toutes les cartes en une requete (`nameSlugs`,
 * 200 noms), puis les lignes de leurs impressions (`productIds`, 200 par
 * requete). Une carte que le catalogue ne trouve pas sous notre slug (nom
 * ponctue) est cherchee seule, par slug puis par nom (linesForSlug).
 */
async function linesForCards(cards, progress = silent) {
  const bySlug = new Map();
  const todo = [];
  for (const [slug, name] of cards) {
    const hit = slugCache.get(slug);
    if (hit && hit.expiresAt > Date.now()) bySlug.set(slug, hit.lines);
    else todo.push([slug, name]);
  }
  if (todo.length) {
    // 1. Le catalogue : toutes les impressions de ces cartes.
    const products = [];
    for (let i = 0; i < todo.length; i += BATCH_200) {
      const nameSlugs = todo.slice(i, i + BATCH_200).map(([slug]) => slug);
      products.push(...(await searchPages((cn, page) => cn.products.search({ nameSlugs, gameFilters: FAB_ONLY, limit: PRODUCT_BATCH, ...page }))));
      progress.report(0.3 * Math.min(1, (i + BATCH_200) / todo.length), `Catalogue : ${Math.min(todo.length, i + BATCH_200)} / ${todo.length} cartes`);
    }
    const slugOf = new Map();
    for (const product of products) {
      productCache.set(product.id, product);
      slugOf.set(String(product.id), String(product.nameSlug || '').toLowerCase());
    }
    // 2. Les lignes de ces impressions.
    const ids = [...slugOf.keys()];
    const lines = [];
    for (let i = 0; i < ids.length; i += BATCH_200) {
      lines.push(...(await searchAllLines({ productIds: ids.slice(i, i + BATCH_200) })));
      progress.report(0.3 + 0.5 * Math.min(1, (i + BATCH_200) / ids.length), `${formatCount(lines.length)} exemplaires trouvés`);
    }
    const found = new Set(slugOf.values());
    for (const [slug] of todo) bySlug.set(slug, []);
    for (const line of lines) bySlug.get(slugOf.get(String(line.productId)))?.push(line);
    for (const [slug] of todo) if (found.has(slug)) slugCache.set(slug, { lines: bySlug.get(slug), expiresAt: Date.now() + SLUG_CACHE_TTL_MS });
    // 3. Introuvables au catalogue sous ce slug : recherche par slug puis par nom.
    const missing = todo.filter(([slug]) => !found.has(slug));
    let done = 0;
    await mapWithConcurrency(missing, 3, async ([slug, name]) => {
      bySlug.set(slug, await linesForSlug(slug, name));
      done += 1;
      progress.report(0.8 + 0.2 * (done / missing.length), `${done} / ${missing.length} cartes cherchées par leur nom`);
    });
  }
  progress.report(1);
  return bySlug;
}

/** Execute `task` sur chaque element, `size` en parallele au plus. */
async function mapWithConcurrency(items, size, task) {
  const results = new Array(items.length);
  const queue = items.map((item, index) => ({ item, index }));

  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      results[next.index] = await task(next.item);
    }
  };

  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return results;
}

const CONDITION_RANK = { NM: 0, LP: 1, MP: 2, HP: 3, DMG: 4 };

/**
 * Ordre dans lequel on pioche automatiquement les exemplaires. On evite
 * d'abord ce qui couterait cher a deplacer : une carte en vente (elle porte une
 * annonce), puis une carte prise a un autre deck (on le demonterait).
 */
function allocationOrder(deckLocations) {
  return (a, b) =>
    Number(a.forSale) - Number(b.forSale) ||
    Number(deckLocations.has(a.location)) - Number(deckLocations.has(b.location)) ||
    Number(a.finish !== 'Standard') - Number(b.finish !== 'Standard') ||
    (CONDITION_RANK[a.condition] ?? 9) - (CONDITION_RANK[b.condition] ?? 9) ||
    b.quantity - a.quantity;
}

// --- Repartition sur le moins d'endroits possible ----------------------------

/** Au-dela, l'enumeration exacte des combinaisons coute trop : on passe au glouton. */
const EXACT_COVER_MAX_PLACES = 16;

const placeOf = (line) => line.location ?? '';

/** Copies obtenues pour chaque carte si l'on va chercher dans ces endroits. */
function coverage(places, offers, need) {
  let total = 0;
  for (let i = 0; i < need.length; i += 1) {
    let got = 0;
    for (const place of places) got += offers.get(place)[i];
    total += Math.min(need[i], got);
  }
  return total;
}

/** Toutes les combinaisons de `size` elements, dans l'ordre du tableau. */
function* combinations(items, size, start = 0, prefix = []) {
  if (prefix.length === size) {
    yield prefix;
    return;
  }
  for (let i = start; i <= items.length - (size - prefix.length); i += 1) {
    yield* combinations(items, size, i + 1, [...prefix, items[i]]);
  }
}

/**
 * Le plus petit ensemble d'endroits qui fournit autant de copies que tous les
 * endroits reunis. Exact jusqu'a EXACT_COVER_MAX_PLACES endroits (on essaie
 * les ensembles de 1, puis 2, ... endroits), glouton au-dela.
 *
 * `offers` : Map(endroit → copies disponibles par carte). `need` : copies
 * encore voulues par carte.
 */
function fewestPlaces(offers, need) {
  // Les endroits qui fournissent le plus d'abord : a taille egale, la premiere
  // combinaison trouvee prefere les gros stocks.
  const places = [...offers.keys()].sort(
    (a, b) => coverage([b], offers, need) - coverage([a], offers, need) || a.localeCompare(b, 'fr'),
  );
  const target = coverage(places, offers, need);
  if (target === 0) return [];

  // Un endroit sans lequel on n'atteint pas la cible (seul a avoir une carte,
  // par exemple) est de toute facon retenu : on ne cherche que parmi les autres.
  const required = places.filter(
    (place) => coverage(places.filter((p) => p !== place), offers, need) < target,
  );
  const optional = places.filter((place) => !required.includes(place));
  if (coverage(required, offers, need) === target) return required;

  if (optional.length <= EXACT_COVER_MAX_PLACES) {
    for (let size = 1; size <= optional.length; size += 1) {
      for (const combo of combinations(optional, size)) {
        const candidate = [...required, ...combo];
        if (coverage(candidate, offers, need) === target) return candidate;
      }
    }
  }

  const chosen = [...required];
  let covered = coverage(chosen, offers, need);
  while (covered < target) {
    let best = null;
    let bestGain = 0;
    for (const place of places) {
      if (chosen.includes(place)) continue;
      const gain = coverage([...chosen, place], offers, need) - covered;
      if (gain > bestGain) {
        best = place;
        bestGain = gain;
      }
    }
    if (!best) break;
    chosen.push(best);
    covered += bestGain;
  }
  return chosen;
}

/**
 * Repartit les copies a prendre en visitant le moins d'endroits possible.
 *
 * `rows` : [{ need, candidates }], les candidates deja triees par preference
 * (allocationOrder). Les regles de prudence passent avant le nombre
 * d'endroits : on ne pioche dans un autre deck, puis dans une carte en vente,
 * que si le reste de la collection ne suffit pas. A chaque palier, les endroits
 * deja retenus sont gratuits ; on n'en ajoute que pour ce qu'ils ne couvrent pas.
 *
 * Une fois les endroits choisis, chaque carte est prise dans le plus fourni
 * d'entre eux, et seulement ce qui y manque ailleurs : la tournee se concentre
 * sur les gros stocks au lieu de s'eparpiller au gre de la taille des lignes.
 *
 * Renvoie, par carte, Map(inventoryId → copies prises).
 */
export function allocateFewestPlaces(rows, deckLocations, { protectDecks = true } = {}) {
  // Sans protection, un autre deck est un endroit comme un autre : utile pour
  // reprendre en bloc un deck qui contient deja la liste.
  const tiers = protectDecks
    ? [(line) => !line.forSale && !deckLocations.has(line.location), (line) => !line.forSale, () => true]
    : [(line) => !line.forSale, () => true];

  const taken = rows.map(() => new Map());
  const remaining = rows.map((row) => row.need);
  // Endroits retenus, du plus fourni au moins fourni : c'est l'ordre de pioche.
  const chosen = [];
  const rankOf = (line) => chosen.indexOf(placeOf(line));

  // Pioche dans les endroits retenus. Une carte vient d'un seul endroit quand
  // l'un d'eux suffit (le mieux classe) ; sinon, du mieux classe d'abord. Dans
  // un meme endroit, l'ordre de preference des lignes (Standard, etat...).
  const takeFrom = (allowed) => {
    rows.forEach((row, i) => {
      if (remaining[i] === 0) return;
      const left = (line) => line.quantity - (taken[i].get(line.inventoryId) || 0);
      const usable = row.candidates
        .map((line, order) => ({ line, order, rank: rankOf(line) }))
        .filter(({ line, rank }) => rank !== -1 && allowed(line));

      const stock = new Map();
      for (const { line, rank } of usable) stock.set(rank, (stock.get(rank) || 0) + left(line));
      const single = [...stock.entries()]
        .filter(([, count]) => count >= remaining[i])
        .map(([rank]) => rank)
        .sort((a, b) => a - b)[0];

      const lines = usable
        .filter(({ rank }) => single === undefined || rank === single)
        .sort((a, b) => a.rank - b.rank || a.order - b.order);

      for (const { line } of lines) {
        if (remaining[i] === 0) break;
        const take = Math.min(remaining[i], left(line));
        if (take <= 0) continue;
        taken[i].set(line.inventoryId, (taken[i].get(line.inventoryId) || 0) + take);
        remaining[i] -= take;
      }
    });
  };

  for (const allowed of tiers) {
    takeFrom(allowed);
    if (remaining.every((n) => n === 0)) break;

    const offers = new Map();
    rows.forEach((row, i) => {
      if (remaining[i] === 0) return;
      for (const line of row.candidates) {
        const place = placeOf(line);
        if (!allowed(line) || chosen.includes(place)) continue;
        if (!offers.has(place)) offers.set(place, rows.map(() => 0));
        offers.get(place)[i] += line.quantity;
      }
    });

    // Les nouveaux endroits, du plus fourni au moins fourni pour ce qui reste.
    const added = fewestPlaces(offers, remaining).sort(
      (a, b) => coverage([b], offers, remaining) - coverage([a], offers, remaining),
    );
    chosen.push(...added);
    takeFrom(allowed);
  }

  return taken;
}

/**
 * Ordre dans lequel on propose de sortir les exemplaires en trop d'un deck :
 * d'abord ce qui n'a rien a y faire (une carte en vente), puis le plus abime,
 * puis les petites lignes — le deck garde ses meilleurs exemplaires.
 */
function removalOrder(a, b) {
  return (
    Number(b.forSale) - Number(a.forSale) ||
    (CONDITION_RANK[b.condition] ?? 9) - (CONDITION_RANK[a.condition] ?? 9) ||
    a.quantity - b.quantity
  );
}

/**
 * Ce que la location contient en plus de la liste : cartes absentes de la
 * liste, ou presentes en plus grand nombre. C'est l'autre moitie d'une
 * comparaison — le plan dit quoi faire entrer, ceci dit quoi faire sortir.
 */
async function surplusInLocation(wanted, destination, progress = silent) {
  const lines = await linesAtLocations([destination], progress.sub(0, 0.6));
  const products = await resolveProducts(lines.map((l) => l.productId), progress.sub(0.6, 1));

  const wantedByKey = new Map(wanted.map((card) => [fabKey(card.name, card.pitch), card.quantity]));
  const wantedKeys = new Set(wantedByKey.keys());

  const groups = new Map();
  for (const line of lines) {
    const product = products.get(line.productId);
    if (!product) continue;

    const key = keyAmong(product, wantedKeys);
    if (!groups.has(key)) groups.set(key, { product, lines: [] });
    groups.get(key).lines.push(describeLine(line, product));
  }

  const rows = [];
  for (const [key, { product, lines: held }] of groups) {
    const have = held.reduce((sum, line) => sum + line.quantity, 0);
    const want = wantedByKey.get(key) || 0;
    const extra = have - want;
    if (extra <= 0) continue;

    const sorted = held.slice().sort(removalOrder);
    const picks = [];
    let remaining = extra;
    for (const line of sorted) {
      if (remaining === 0) break;
      const take = Math.min(remaining, line.quantity);
      picks.push({ ...line, take });
      remaining -= take;
    }

    const pitch = product.attributes?.pitch ?? null;
    rows.push({
      key,
      name: cleanName(product.name),
      pitch,
      pitchName: pitch ? PITCH_NAMES[pitch] : null,
      types: product.attributes?.types || [],
      imageUrl: product.imageUrl || cardImageUrl(product.printNumber),
      have,
      wanted: want,
      extra,
      lines: sorted,
      picks,
    });
  }

  return rows.sort(byNameThenPitch);
}

/**
 * Une meme carte peut figurer deux fois dans une liste (deck et reserve). Le
 * plan raisonne par carte : on additionne, sinon deux lignes du plan se
 * disputeraient les memes exemplaires.
 */
function mergeWanted(wanted) {
  const byKey = new Map();
  for (const card of wanted) {
    const key = fabKey(card.name, card.pitch);
    const hit = byKey.get(key);
    if (hit) hit.quantity += card.quantity;
    else byKey.set(key, { ...card });
  }
  return [...byKey.values()];
}

/**
 * Construit le plan de montage : pour chaque carte voulue, ce qui est deja sur
 * place, ce qu'on propose de deplacer, et ce qui manque. Avec `existing`, la
 * destination est un deck deja monte : le plan liste aussi ce qu'il contient en
 * trop par rapport a la liste (`surplus`), pour qu'il devienne exactement elle.
 *
 * `wanted` : [{ name, pitch, quantity, imageUrl, types }] — issu d'une liste
 * FaBrary. `destination` : la location ou le deck doit finir.
 */
export async function planDeckBuild(
  rawWanted,
  destination,
  { existing = false, protectDecks = true, progress = silent } = {},
) {
  if (!Array.isArray(rawWanted) || !rawWanted.length) {
    throw new CardnexusError('Liste de cartes vide.', 400);
  }
  const wanted = mergeWanted(rawWanted);

  const slugs = [...new Map(wanted.map((card) => [slugifyName(card.name), card.name])).entries()];
  // Le catalogue de toutes les cartes, puis leurs exemplaires : quelques requetes.
  const allLines = [...(await linesForCards(slugs, progress.sub(0, 0.8))).values()].flat();

  const products = await resolveProducts(allLines.map((l) => l.productId), progress.sub(0.8, 0.9));
  const deckLocations = new Set((await listDeckLocations()).map((l) => l.name));
  progress.report(0.92);

  // Lignes disponibles, rangees par cle de carte (une ligne ramenee deux fois
  // par deux recherches ne compte qu'une fois).
  const wantedKeys = new Set(wanted.map((card) => fabKey(card.name, card.pitch)));
  const byKey = new Map();
  const seen = new Set();
  for (const line of allLines) {
    const product = products.get(line.productId);
    if (!product || seen.has(line.id)) continue;
    seen.add(line.id);

    const key = keyAmong(product, wantedKeys);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({ ...describeLine(line, product), imageUrl: product.imageUrl });
  }

  const sortForAllocation = allocationOrder(deckLocations);
  const rows = wanted.map((card) => {
    const key = fabKey(card.name, card.pitch);
    const candidates = (byKey.get(key) || []).slice().sort(sortForAllocation);

    const onSite = candidates.filter((line) => line.location === destination);
    const elsewhere = candidates.filter((line) => line.location !== destination);
    const already = onSite.reduce((sum, line) => sum + line.quantity, 0);

    return {
      key,
      name: card.name,
      pitch: card.pitch ?? null,
      pitchName: card.pitch ? PITCH_NAMES[card.pitch] : null,
      types: card.types || [],
      imageUrl: card.imageUrl || candidates[0]?.imageUrl || null,
      needed: card.quantity,
      already,
      available: elsewhere.reduce((sum, line) => sum + line.quantity, 0),
      candidates: elsewhere,
      onSite,
    };
  });

  // Repartition proposee : le moins d'endroits possible ou aller chercher.
  const needs = rows.map((row) => ({ need: Math.max(0, row.needed - row.already), candidates: row.candidates }));
  const allocation = allocateFewestPlaces(needs, deckLocations, { protectDecks });

  // Ce que chaque autre deck pourrait fournir a lui seul : de quoi suggerer de
  // le reprendre en bloc plutot que de courir la collection.
  const deckSources = [...deckLocations]
    .filter((name) => name !== destination)
    .map((name) => ({
      name,
      cards: needs.reduce((sum, { need, candidates }) => {
        const here = candidates
          .filter((line) => line.location === name && !line.forSale)
          .reduce((total, line) => total + line.quantity, 0);
        return sum + Math.min(need, here);
      }, 0),
    }))
    .filter((source) => source.cards > 0)
    .sort((a, b) => b.cards - a.cards);
  rows.forEach((row, i) => {
    row.picks = row.candidates
      .filter((line) => allocation[i].has(line.inventoryId))
      .map((line) => ({ ...line, take: allocation[i].get(line.inventoryId) }));
    row.picked = row.picks.reduce((sum, pick) => sum + pick.take, 0);
    row.missing = Math.max(0, row.needed - row.already - row.picked);
  });

  const surplus = existing ? await surplusInLocation(wanted, destination, progress.sub(0.92, 1)) : [];
  progress.report(1);

  const sum = (field) => rows.reduce((total, row) => total + row[field], 0);
  return {
    destination,
    rows,
    surplus,
    deckSources,
    totals: {
      extra: surplus.reduce((total, row) => total + row.extra, 0),
      needed: sum('needed'),
      already: sum('already'),
      toMove: sum('picked'),
      missing: sum('missing'),
      cardsMissing: rows.filter((row) => row.missing > 0).length,
      fromDecks: rows
        .flatMap((row) => row.picks)
        .filter((pick) => deckLocations.has(pick.location)).length,
    },
  };
}

// --- Rangement des vracs ----------------------------------------------------

/**
 * Toutes les lignes de ces endroits, chacune avec la carte qu'elle porte (nom,
 * classes, extension) : la matiere premiere d'un plan de rangement.
 */
export async function linesInPlaces(places, progress = silent) {
  const lines = await linesAtLocations(places, progress.sub(0, 0.8));
  const products = await resolveProducts(lines.map((line) => line.productId), progress.sub(0.8, 1));

  return lines
    .filter((line) => products.has(line.productId))
    .map((line) => {
      const product = products.get(line.productId);
      const attrs = product.attributes || {};
      return {
        ...describeLine(line, product),
        card: {
          slug: product.nameSlug || slugifyName(cleanName(product.name)),
          name: cleanName(product.name),
          pitch: attrs.pitch ?? null,
          classes: (attrs.classes || []).filter((c) => c && c !== 'NotClassed'),
          talents: attrs.talents || [],
          expansion: product.expansion?.name || null,
        },
      };
    });
}

// --- Modifie recemment -------------------------------------------------------

const RECENT_PAGE = 100;

/**
 * Les lignes de la collection, de la plus recemment modifiee a la plus
 * ancienne. L'API ne dit pas ce qui a change, seulement quand : c'est le seul
 * historique qu'elle expose, et il couvre aussi ce qui est fait sur le site.
 */
export async function recentLines(offset = 0, progress = silent) {
  const res = await call((cn) =>
    cn.lines.search({ limit: RECENT_PAGE, offset, sortBy: 'lastModified', sortDirection: 'desc', gameFilters: FAB_ONLY }),
  );
  const lines = res.data || [];
  progress.report(0.5);
  const products = await resolveProducts(lines.map((line) => line.productId), progress.sub(0.5, 1));

  return {
    total: res.pagination?.total ?? lines.length,
    hasMore: Boolean(res.pagination?.hasMore),
    next: offset + lines.length,
    lines: lines
      .filter((line) => products.has(line.productId))
      .map((line) => {
        const product = products.get(line.productId);
        const pitch = product.attributes?.pitch ?? null;
        return {
          ...describeLine(line, product),
          card: { name: cleanName(product.name), pitch, imageUrl: product.imageUrl || cardImageUrl(product.printNumber) },
        };
      }),
  };
}

// --- Suppression de cartes, retrait des tags --------------------------------

const UPDATE_BATCH = 200;

/** Applique des modifications par lots de 200 (plafond de bulk/update). */
async function bulkUpdate(items, progress = silent) {
  const results = [];
  for (let i = 0; i < items.length; i += UPDATE_BATCH) {
    progress.report(i / items.length, `${formatCount(i)} / ${formatCount(items.length)} lignes`);
    const batch = items.slice(i, i + UPDATE_BATCH);
    const idempotencyKey = uuid();
    const res = await call((cn) => cn.bulkOperations.update({ items: batch }, idempotent(idempotencyKey)));
    for (const result of res.results || []) results.push({ ...result, item: batch[result.index] });
    noteTouchedLines([...batch.map((item) => item.inventoryId), ...(res.results || []).map((result) => result.inventoryId)]);
  }
  progress.report(1);
  return results;
}

/**
 * Supprime des cartes de la collection. `items` : [{ inventoryId, count, max }].
 * Une partie d'une ligne s'enleve en baissant sa quantite, une ligne entiere
 * se supprime (POST /inventory/bulk/delete) : les deux par lots de 200.
 * C'est definitif ; une ligne en vente perd son annonce.
 */
export async function deleteCards(items, progress = silent) {
  if (!Array.isArray(items) || !items.length) throw new CardnexusError('Aucune carte a supprimer.', 400);

  const partial = items.filter((item) => item.count < item.max);
  const whole = items.filter((item) => item.count >= item.max);
  let removed = 0;
  const failed = [];

  // Une requete par lot de lignes entamees, puis par lot de lignes entieres.
  const steps = Math.ceil(partial.length / UPDATE_BATCH) + Math.ceil(whole.length / UPDATE_BATCH);
  const share = steps ? Math.ceil(partial.length / UPDATE_BATCH) / steps : 0;
  const adjusted = await bulkUpdate(
    partial.map(({ inventoryId, count }) => ({ inventoryId, quantity: { adjust: -count } })),
    progress.sub(0, share),
  );
  for (const result of adjusted) {
    const item = partial.find((p) => p.inventoryId === result.item.inventoryId);
    if (result.status === 'ok') removed += item.count;
    else failed.push({ ...item, reason: ERROR_LABELS[result.code] || result.code });
  }

  const deleting = progress.sub(share, 1);
  for (let i = 0; i < whole.length; i += UPDATE_BATCH) {
    deleting.report(i / whole.length, `${formatCount(i)} / ${formatCount(whole.length)} lignes supprimées`);
    const batch = whole.slice(i, i + UPDATE_BATCH);
    const idempotencyKey = uuid();
    try {
      const res = await call((cn) =>
        cn.bulkOperations.delete({ items: batch.map(({ inventoryId }) => ({ inventoryId })) }, idempotent(idempotencyKey)),
      );
      for (const result of res.results || []) {
        const item = batch[result.index];
        // Une ligne deja disparue compte comme supprimee (alreadyGone).
        if (result.status === 'ok') removed += item.count;
        else failed.push({ ...item, reason: ERROR_LABELS[result.code] || result.data?.reason || result.code });
      }
    } catch (err) {
      for (const item of batch) failed.push({ ...item, reason: err.message });
    }
  }

  forgetInventorySearches();
  forgetLocalLines(whole.map((item) => item.inventoryId));
  return { removed, failed };
}

/** Retire tous les tags de ces lignes (elles restent ou elles sont). */
export async function clearTags(inventoryIds, progress = silent) {
  if (!Array.isArray(inventoryIds) || !inventoryIds.length) throw new CardnexusError('Aucune ligne.', 400);
  const results = await bulkUpdate(
    inventoryIds.map((inventoryId) => ({ inventoryId, tags: { set: [] } })),
    progress,
  );
  forgetInventorySearches();
  return {
    cleared: results.filter((r) => r.status === 'ok').length,
    failed: results.filter((r) => r.status !== 'ok').map((r) => ({ ...r.item, reason: ERROR_LABELS[r.code] || r.code })),
  };
}

/** Renomme un emplacement ; ses cartes restent en place. */
export async function renameLocation(from, to) {
  const name = String(to || '').trim();
  if (!name) throw new CardnexusError('Nouveau nom manquant.', 400);
  if (name.length > 100) throw new CardnexusError('Nom trop long (100 caracteres max).', 400);
  const renamed = await call((cn) => cn.locations.update(from, { name }));
  relabelLocalLines(from, name);
  return renamed;
}

/**
 * Lignes d'autres jeux encore dans un emplacement : l'app ne les voit pas, mais
 * supprimer l'emplacement les laisserait sans emplacement.
 */
export async function otherGameLines(name) {
  const res = await call((cn) => cn.lines.search({ location: { op: 'or', values: [name] }, limit: 1 }));
  const all = res.pagination?.total ?? 0;
  const fab = await call((cn) =>
    cn.lines.search({ location: { op: 'or', values: [name] }, gameFilters: FAB_ONLY, limit: 1 }),
  );
  return Math.max(0, all - (fab.pagination?.total ?? 0));
}

/** Supprime un emplacement ; les cartes qui y restaient n'ont plus d'emplacement. */
export async function deleteLocation(name) {
  await call((cn) => cn.locations.delete(name, null));
  relabelLocalLines(name, null);
  return { deleted: name };
}

/** Cree la location (ou la renvoie telle quelle si elle existe deja). */
export async function ensureLocation(name, { color = 'blue', icon = DECK_ICON } = {}) {
  const trimmed = String(name || '').trim();
  if (!trimmed) throw new CardnexusError('Nom de location manquant.', 400);
  if (trimmed.length > 100) throw new CardnexusError('Nom de location trop long (100 max).', 400);

  const idempotencyKey = uuid();
  return call((cn) => cn.locations.create({ name: trimmed, color, icon, upsert: true }, idempotent(idempotencyKey)));
}

// --- Import d'une extension -----------------------------------------------

const EXPANSIONS_PAGE = 200;
const IMPORT_BATCH = 1000;

/** Raretés Flesh and Blood, dans l'ordre d'un booster : des communes aux plus rares. */
export const RARITIES = [
  { key: 'common', label: 'Common', code: 'C' },
  { key: 'rare', label: 'Rare', code: 'R' },
  { key: 'super rare', label: 'Super Rare', code: 'S' },
  { key: 'majestic', label: 'Majestic', code: 'M' },
  { key: 'legendary', label: 'Legendary', code: 'L' },
  { key: 'fabled', label: 'Fabled', code: 'F' },
  { key: 'marvel', label: 'Marvel', code: 'V' },
  { key: 'promo', label: 'Promo', code: 'P' },
  { key: 'basic', label: 'Basic', code: 'B' },
  { key: 'token', label: 'Token', code: 'T' },
];

// Ni les tokens ni les basiques ne sont des cartes de booster : on les met à part.
const APART = ['token', 'basic'];

/**
 * Rareté d'une carte du catalogue. Un token se reconnaît à son type, même
 * quand CardNexus lui donne la rareté « Common » ; un basique, à la rareté de
 * ses attributs quand elle diffère de celle du produit.
 */
export function cardRarity(product) {
  const attrs = product.attributes || {};
  if ((attrs.types || []).includes('Token')) return 'token';
  const keys = [attrs.rarity, product.rarity].map(rarityKey);
  return keys.find((key) => APART.includes(key)) || keys.find((key) => key !== 'other') || 'other';
}

/** « Super Rare », « super-rare », « S » : la même rareté, sous sa clé. */
export function rarityKey(value) {
  const text = String(value || '').trim().toLowerCase().replace(/[-_]/g, ' ');
  if (!text) return 'other';
  const found = RARITIES.find((r) => r.key === text || r.code.toLowerCase() === text);
  return found ? found.key : 'other';
}

/** Les extensions Flesh and Blood, des plus récentes aux plus anciennes. */
export async function listExpansions() {
  const all = [];
  for (let offset = 0; offset < 5000; offset += EXPANSIONS_PAGE) {
    const res = await call((cn) => cn.products.listGameExpansions(GAME, { limit: EXPANSIONS_PAGE, offset }));
    all.push(...(res.data || []));
    if (!res.pagination?.hasMore) break;
  }
  return all.map(({ id, name, code, releaseDate, cardCount, languages }) => ({
    id,
    name,
    code: code || null,
    releaseDate: releaseDate || null,
    cardCount: cardCount ?? null,
    languages: languages || [],
  }));
}

// --- Ajouter une liste a la collection (deck preconstruit) ---------------------

/**
 * Rapproche une liste de cartes ([{ name, pitch, quantity }]) du catalogue :
 * pour chaque carte, l'impression a ajouter a la collection.
 *
 * Toutes les impressions des cartes en une recherche (`nameSlugs`, 200 noms),
 * puis l'extension qui en contient le plus est proposee : celle d'un deck
 * preconstruit (Armory Deck, Blitz Deck…) contient presque toute sa liste.
 * Chaque carte prend son impression dans l'extension retenue (`expansionId`,
 * ou la proposee), sinon dans l'extension la plus recente qui l'a. Une carte
 * introuvable sous notre slug (nom ponctue) est cherchee par son nom.
 *
 * Rend { expansionId, expansions: [{ id, name, code, matched }], items:
 * [{ name, pitch, quantity, product | null, inExpansion }] }.
 */
export async function matchDecklist(entries, { expansionId = null } = {}, progress = silent) {
  const wanted = entries.filter((entry) => entry?.name && Number.isInteger(entry.quantity) && entry.quantity > 0);
  if (!wanted.length) throw new CardnexusError('Aucune carte dans cette liste.', 400);

  const slugs = [...new Set(wanted.map((entry) => slugifyName(entry.name)))];
  const products = [];
  for (let i = 0; i < slugs.length; i += BATCH_200) {
    const nameSlugs = slugs.slice(i, i + BATCH_200);
    products.push(
      ...(await searchPages((cn, page) => cn.products.search({ nameSlugs, ...CARDS_ONLY, gameFilters: FAB_ONLY, limit: PRODUCT_BATCH, ...page }))),
    );
    progress.report(0.5 * Math.min(1, (i + BATCH_200) / slugs.length), 'Recherche des cartes au catalogue');
  }
  const sameCard = (product, entry) =>
    fabKey(cleanName(product.name), product.attributes?.pitch) === fabKey(entry.name, entry.pitch);
  // Les noms ponctues que le slug ne trouve pas : une recherche par nom chacun.
  const missing = wanted.filter((entry) => !products.some((product) => sameCard(product, entry)));
  for (const entry of [...new Map(missing.map((e) => [slugifyName(e.name), e])).values()]) {
    const res = await call((cn) => cn.products.search({ name: entry.name, ...CARDS_ONLY, gameFilters: FAB_ONLY, limit: 50 }));
    products.push(...(res.data || []));
  }
  for (const product of products) productCache.set(product.id, product);
  progress.report(0.8);

  expansionsMemo ||= listExpansions().catch((err) => {
    expansionsMemo = null;
    throw err;
  });
  const expansions = new Map((await expansionsMemo).map((exp) => [exp.id, exp]));
  const expansionOf = (product) => product.expansion?.id ?? product.expansionId ?? null;
  const released = (product) => expansions.get(expansionOf(product))?.releaseDate || '';

  // A defaut du meme nom, un nom qui le contient en mots entiers, prolonge avant ou apres
  // (« Surgical Gloves - Rainbow Foil », « Pitch Surgical Gloves ») : rapproche et signale.
  const looseCard = (product, entry) => {
    const pitch = product.attributes?.pitch ?? null;
    return (
      `-${slugifyName(cleanName(product.name))}-`.includes(`-${slugifyName(entry.name)}-`) &&
      (!entry.pitch || Number(pitch) === Number(entry.pitch))
    );
  };
  const loose = new Set();
  const candidates = wanted.map((entry, index) => {
    const exact = products.filter((product) => sameCard(product, entry));
    if (exact.length) return exact;
    const near = products.filter((product) => looseCard(product, entry));
    if (near.length) loose.add(index);
    return near;
  });
  // Combien de cartes de la liste chaque extension contient.
  const coverage = new Map();
  candidates.forEach((list) => {
    for (const id of new Set(list.map(expansionOf).filter((x) => x != null))) coverage.set(id, (coverage.get(id) || 0) + 1);
  });
  const ranked = [...coverage]
    .map(([id, matched]) => {
      const exp = expansions.get(id) || products.find((product) => expansionOf(product) === id)?.expansion || {};
      return { id, name: exp.name || String(id), code: exp.code || null, releaseDate: exp.releaseDate || null, matched };
    })
    .sort((a, b) => b.matched - a.matched || String(b.releaseDate || '').localeCompare(String(a.releaseDate || '')));
  const chosen = expansionId != null && coverage.has(Number(expansionId)) ? Number(expansionId) : ranked[0]?.id ?? null;

  const items = wanted.map((entry, index) => {
    const list = candidates[index];
    const inChosen = list.filter((product) => expansionOf(product) === chosen);
    const pool = inChosen.length ? inChosen : list;
    // Dans l'extension : la commune d'abord (pas une Marvel) ; ailleurs, la plus recente.
    const byPrint = (a, b) => String(a.printNumber || '').localeCompare(String(b.printNumber || ''));
    const product = pool
      .slice()
      .sort((a, b) =>
        inChosen.length
          ? rarityRank(a) - rarityRank(b) || byPrint(a, b)
          : String(released(b)).localeCompare(String(released(a))) || rarityRank(a) - rarityRank(b) || byPrint(a, b),
      )[0];
    return {
      name: entry.name,
      pitch: entry.pitch ?? null,
      quantity: entry.quantity,
      inExpansion: Boolean(inChosen.length),
      loose: loose.has(index),
      product: product
        ? {
            productId: product.id,
            name: cleanName(product.name),
            pitch: product.attributes?.pitch ?? null,
            printNumber: product.printNumber || null,
            expansion: product.expansion?.code || product.expansion?.name || null,
            expansionName: product.expansion?.name || null,
            finishes: product.finishes || ['Standard'],
            rarity: cardRarity(product),
          }
        : null,
    };
  });
  progress.report(1);
  return { expansionId: chosen, expansions: ranked.slice(0, 8), items };
}

// Les extensions, lues une fois par session pour les rapprochements.
let expansionsMemo = null;

// La rarete la plus courante d'abord : un deck contient la version ordinaire.
const RARITY_RANK = ['common', 'rare', 'super rare', 'majestic', 'legendary', 'fabled', 'token', 'basic', 'marvel', 'promo'];
function rarityRank(product) {
  const index = RARITY_RANK.indexOf(cardRarity(product));
  return index < 0 ? RARITY_RANK.length : index;
}

/** Les cartes d'une extension, prêtes pour la page d'import. */
export async function expansionCards(expansionId, progress = silent) {
  const id = Number(expansionId);
  if (!Number.isInteger(id)) throw new CardnexusError('Extension invalide.', 400);

  const products = await searchPages(
    (cn, page) =>
      cn.products.search({
        expansionId: [id],
        productType: { op: 'or', values: ['card'] },
        gameFilters: FAB_ONLY,
        limit: PRODUCT_BATCH,
        ...page,
      }),
    (found, total) => {
      if (total) progress.report(found.length / total, `${formatCount(found.length)} / ${formatCount(total)} cartes`);
    },
  );

  return products.map((product) => {
    productCache.set(product.id, product);
    const attrs = product.attributes || {};
    return {
      productId: product.id,
      key: mergeKey(product),
      name: cleanName(product.name),
      pitch: attrs.pitch ?? null,
      printNumber: product.printNumber || null,
      expansion: product.expansion?.code || product.expansion?.name || null,
      classes: (attrs.classes || []).filter((c) => c && c !== 'NotClassed'),
      talents: attrs.talents || [],
      ...priceOf(product),
      rarity: cardRarity(product),
      finishes: product.finishes?.length ? product.finishes : ['Standard'],
      languages: product.languages || [],
      imageUrl: product.imageUrl || cardImageUrl(product.printNumber),
      types: attrs.types || [],
    };
  });
}

const IMPORT_ERRORS = {
  PRODUCT_NOT_FOUND: 'carte introuvable au catalogue',
  INVALID_LANGUAGE: 'carte non imprimée dans cette langue',
  INVALID_FINISH: 'carte non imprimée dans cette finition',
  INVALID_QUANTITY: 'quantité invalide',
  CONDITION_REQUIRED: 'état manquant',
  LOCATION_NOT_FOUND: "cet emplacement n'existe pas",
};

/**
 * Ajoute des cartes à la collection. `lines` : [{ productId, finish, quantity }],
 * avec `language`, `condition` et `location` communs à toutes. Une carte déjà
 * présente à l'identique (même état, langue, finition) voit sa ligne grossir.
 *
 * Renvoie `added` (cartes ajoutées), `failed`, et `undo` : de quoi retirer
 * exactement ce qui a été ajouté — une ligne créée se supprime, une ligne
 * existante perd seulement les exemplaires ajoutés.
 */
export async function addCards({ lines, language = 'en', condition = 'NM', location = null }, progress = silent) {
  if (!Array.isArray(lines) || !lines.length) throw new CardnexusError('Aucune carte à ajouter.', 400);

  const requests = lines.map(({ productId, finish, quantity }) => {
    if (!Number.isInteger(quantity) || quantity < 1) throw new CardnexusError('Quantité invalide.', 400);
    return {
      // L'API attend un nombre ; l'interface les manipule souvent en texte.
      productId: /^\d+$/.test(String(productId)) ? Number(productId) : productId,
      finish: finish || 'Standard',
      condition,
      language,
      quantity,
      ...(location ? { location } : {}),
    };
  });

  let added = 0;
  const failed = [];
  const undo = [];
  for (let i = 0; i < requests.length; i += IMPORT_BATCH) {
    progress.report(i / requests.length, `${formatCount(i)} / ${formatCount(requests.length)} cartes envoyées`);
    const batch = requests.slice(i, i + IMPORT_BATCH);
    const idempotencyKey = uuid();
    const res = await call((cn) => cn.lines.create({ lines: batch }, idempotent(idempotencyKey)));

    const rejected = new Map((res.errors || []).map((error) => [error.index, error.code]));
    for (const [index, code] of rejected) {
      failed.push({ ...batch[index], reason: IMPORT_ERRORS[code] || code });
    }
    // Chaque carte envoyée est unique (produit + finition) : on retrouve sa ligne.
    for (const line of res.created || []) {
      const sent = batch.find(
        (req, index) =>
          !rejected.has(index) && String(req.productId) === String(line.productId) && req.finish === line.finish,
      );
      if (!sent) continue;
      added += sent.quantity;
      undo.push({ inventoryId: line.id, count: sent.quantity, max: line.quantity, remove: true });
    }
  }
  progress.report(1);

  forgetInventorySearches();
  noteTouchedLines(undo.map((item) => item.inventoryId));
  return { added, failed, undo };
}

// --- Exemplaires possedes, par carte (suivis de collection) ----------------------

/**
 * Exemplaires possedes de chaque carte, toutes impressions, finitions et
 * emplacements confondus ; avec `language` (« ja »…), seulement ceux de cette
 * langue. Deux index, pour rattacher une carte d'ou qu'elle vienne :
 * `byId` par identifiant de carte (fabId, celui de Card Vault) et `byName` par
 * nom + pitch (fabKey).
 */
export async function collectionCounts({ language = null } = {}, progress = silent) {
  const lines = (await allCollectionLines(progress.sub(0, 0.8))).filter(
    (line) => !language || line.language === language,
  );
  const products = await resolveProducts([...new Set(lines.map((line) => line.productId))], progress.sub(0.8, 1));
  const byId = new Map();
  const byName = new Map();
  const add = (map, key, quantity) => map.set(key, (map.get(key) || 0) + quantity);
  for (const line of lines) {
    const product = products.get(line.productId);
    if (!product || product.productType === 'sealed') continue;
    add(byId, mergeKey(product), line.quantity);
    add(byName, fabKey(cleanName(product.name), product.attributes?.pitch), line.quantity);
  }
  return { byId, byName, lines: lines.length };
}

// --- Cartes a completer (communes et rares) ------------------------------------

// Une cle par palier : completion_catalog_cr, completion_catalog_ml.
const COMPLETION_CATALOG_STORAGE = 'completion_catalog';
// Le catalogue bouge a chaque extension : on le relit au bout d'une semaine.
const COMPLETION_CATALOG_TTL_MS = 7 * 24 * 3600 * 1000;

/** Prix et source du prix d'une impression : { price, priceSource }. */
const priceOf = (product) => {
  const { price, source } = productPriceInfo(product);
  return { price, priceSource: source };
};

/** Une impression du catalogue, reduite a ce qu'il faut pour completer. */
function completionCard(product) {
  const attrs = product.attributes || {};
  return {
    productId: product.id,
    key: mergeKey(product),
    name: cleanName(product.name),
    pitch: attrs.pitch ?? null,
    rarity: cardRarity(product),
    types: attrs.types || [],
    classes: (attrs.classes || []).filter((c) => c && c !== 'NotClassed'),
    talents: attrs.talents || [],
    expansion: product.expansion?.code || product.expansion?.name || null,
    printNumber: product.printNumber || null,
    ...priceOf(product),
  };
}

// Raretes demandees au catalogue CardNexus, par palier.
const TIER_RARITIES = { cr: ['Common', 'Rare'], ml: ['Majestic', 'Legendary'] };
const RARITY_LABELS = { Common: 'des communes', Rare: 'des rares', Majestic: 'des majestics', Legendary: 'des légendaires' };
const completionCatalogs = {};
const CARDS_ONLY = { productType: { op: 'or', values: ['card'] } };

/** Tous les produits d'une recherche du catalogue, 200 par page, au curseur. */
function allProducts(filters, progress, label) {
  return searchPages(
    (cn, page) => cn.products.search({ ...CARDS_ONLY, ...filters, limit: PRODUCT_BATCH, ...page }),
    (products, total) => {
      if (total) progress.report(products.length / total, `Catalogue ${label} : ${formatCount(products.length)} / ${formatCount(total)}`);
    },
  );
}

/**
 * Les cartes d'un palier de raretes au catalogue CardNexus, une recherche par
 * rarete, 200 par page : leurs impressions, avec leur prix.
 */
async function cardNexusCatalog(tier, progress = silent) {
  const cards = [];
  const rarities = TIER_RARITIES[tier];
  for (const [index, rarity] of rarities.entries()) {
    const step = progress.sub(index / rarities.length, (index + 1) / rarities.length);
    const label = RARITY_LABELS[rarity];
    const filters = { gameFilters: { game: GAME, filters: { rarity: { op: 'or', values: [rarity] } } } };
    cards.push(...(await allProducts(filters, step, label)).map(completionCard));
  }
  return cards;
}

/**
 * Le catalogue d'un palier : la liste des cartes vient de Card Vault (la base
 * officielle, complete), les prix et les impressions de CardNexus.
 *
 * Chaque carte CardNexus est rattachee a sa carte Card Vault par son
 * identifiant (fabId = card_id) ou, a defaut, par nom + pitch ; celles qui
 * ne s'y rattachent pas sont ignorees. Sans Card Vault, on se rabat sur le
 * seul catalogue CardNexus ; sans CardNexus, la liste est la, sans prix.
 * `aliases` : identifiant Card Vault -> cle de la carte, pour rattacher
 * l'inventaire.
 */
export function mergeCatalogs(vault, nexus) {
  const keys = new Set();
  const aliases = {};
  // L'identifiant et l'image ne servent plus : le catalogue garde ainsi sa place.
  const cards = vault.map(({ cardId, imageUrl, ...card }) => {
    const key = fabKey(card.name, card.pitch);
    keys.add(key);
    aliases[cardId] = key;
    return { ...card, productId: null, key, price: null };
  });
  const byKey = new Map();
  for (const card of cards) if (!byKey.has(card.key)) byKey.set(card.key, card);
  for (const card of nexus) {
    const key = aliases[card.key] || (keys.has(fabKey(card.name, card.pitch)) ? fabKey(card.name, card.pitch) : null);
    if (!key) continue;
    // Une ligne de type vide chez Card Vault (cela arrive) : celle de CardNexus.
    const first = byKey.get(key);
    if (!first.types.length && card.types.length) first.types = card.types;
    cards.push({ ...card, key });
  }
  return { cards, aliases };
}

/**
 * Toutes les cartes d'un palier de raretes (`cr` : communes et rares, `ml` :
 * majestics et legendaires). Gardees sur le telephone une semaine (avec les
 * prix du moment), dans IndexedDB. Rend { cards, aliases, source, priced }.
 */
async function tierCatalog(tier, progress = silent, { refresh = false } = {}) {
  const storage = `${COMPLETION_CATALOG_STORAGE}_${tier}`;
  if (!refresh && !completionCatalogs[tier]) {
    const stored = await storeGet(storage);
    if (stored?.v === 2 && Date.now() - stored.at < COMPLETION_CATALOG_TTL_MS) completionCatalogs[tier] = stored.catalog;
  }
  if (!refresh && completionCatalogs[tier]) return completionCatalogs[tier];

  let vault = null;
  try {
    vault = await vaultCatalog(TIERS[tier], progress.sub(0, 0.4));
  } catch {
    // Card Vault injoignable : le catalogue CardNexus seul.
  }
  let nexus = null;
  try {
    nexus = await cardNexusCatalog(tier, progress.sub(vault ? 0.4 : 0, 1));
  } catch (err) {
    if (!vault) throw err;
  }

  const catalog = vault
    ? { ...mergeCatalogs(vault, nexus || []), source: 'cardvault', priced: Boolean(nexus) }
    : { cards: nexus, aliases: {}, source: 'cardnexus', priced: true };
  completionCatalogs[tier] = catalog;
  // IndexedDB plutot que localStorage : le catalogue pese plusieurs Mo.
  await storeSet(storage, { v: 2, at: Date.now(), catalog });
  return catalog;
}

/**
 * Communes et rares a moins de `target` exemplaires, toutes editions
 * confondues : on compte, pour chaque carte (nom + pitch), les exemplaires de
 * toutes ses impressions, y compris celles d'autres raretes (Marvel, promo…).
 */
export async function completionAll(
  { tier = 'cr', target = 3, includeGear = true, refresh = false } = {},
  progress = silent,
) {
  const catalog = await tierCatalog(tier, progress.sub(0, 0.45), { refresh });
  const lines = await allCollectionLines(progress.sub(0.45, 0.85));

  // Chaque produit de l'inventaire rattache a la cle de sa carte au catalogue.
  const keys = new Set(catalog.cards.map((card) => card.key));
  const keyOf = (product) => {
    const byId = catalog.aliases[mergeKey(product)];
    if (byId) return byId;
    const byName = fabKey(cleanName(product.name), product.attributes?.pitch);
    return keys.has(byName) ? byName : mergeKey(product);
  };
  const keyByProduct = new Map(
    catalog.cards.filter((card) => card.productId != null).map((card) => [String(card.productId), card.key]),
  );
  const others = [...new Set(lines.map((line) => line.productId).filter((id) => !keyByProduct.has(String(id))))];
  const products = await resolveProducts(others, progress.sub(0.85, 1));
  for (const [id, product] of products) keyByProduct.set(String(id), keyOf(product));

  const owned = new Map();
  for (const line of lines) {
    const key = keyByProduct.get(String(line.productId));
    if (key) owned.set(key, (owned.get(key) || 0) + line.quantity);
  }
  const rows = completionRows(catalog.cards, owned, { target, includeGear, rarities: TIERS[tier] });
  // Card Vault donne deja classes et talents ; CardNexus seul, FaBrary complete.
  if (catalog.source !== 'cardvault') await fillRowClasses(rows, progress);
  return { rows, catalogSize: catalog.cards.length, source: catalog.source, priced: catalog.priced };
}

/**
 * Communes et rares d'une extension a moins de `target` exemplaires de cette
 * impression-la (les autres editions ne comptent pas).
 */
export async function completionExpansion(
  expansionId,
  { tier = 'cr', target = 3, includeGear = true } = {},
  progress = silent,
) {
  const cards = await expansionCards(expansionId, progress.sub(0, 0.5));
  const lines = await searchAllLines({ expansionId: [Number(expansionId)] }, progress.sub(0.5, 1));
  const owned = new Map();
  for (const line of lines) {
    const key = String(line.productId);
    owned.set(key, (owned.get(key) || 0) + line.quantity);
  }
  const rows = completionRows(cards, owned, { target, includeGear, by: 'printing', rarities: TIERS[tier] });
  await fillRowClasses(rows, progress);
  return { rows, catalogSize: cards.length, source: 'cardnexus', priced: true };
}

/**
 * Classes et talents des cartes a completer que CardNexus ne connait pas :
 * meme renfort Card Vault (et meme cache) que pour l'inventaire.
 */
async function fillRowClasses(rows, progress = silent) {
  const todo = rows.filter((row) => !row.classes.length || !row.talents.length);
  if (!todo.length) return;
  const cache = readClassCache();
  const now = Date.now();
  const idOf = (row) => fabraryIdentifier(row.name, row.pitch);
  const unknown = [
    ...new Map(todo.map((row) => [idOf(row), { id: idOf(row), name: row.name, pitch: row.pitch }])).values(),
  ].filter(({ id }) => {
    const hit = cache[id];
    return !hit || (hit.missing && now - hit.at > CLASS_RETRY_MS);
  });
  if (unknown.length) {
    progress.detail(`Classes et talents : ${formatCount(unknown.length)} carte${unknown.length > 1 ? 's' : ''} sur Card Vault`);
    try {
      await lookUpClasses(unknown, cache, now, progress);
    } catch {
      // Card Vault injoignable : les cartes restent comme CardNexus les donne.
    }
  }
  for (const row of todo) {
    const hit = cache[idOf(row)];
    if (!hit || hit.missing) continue;
    if (!row.classes.length && hit.classes?.length) row.classes = hit.classes;
    if (!row.talents.length && hit.talents?.length) row.talents = hit.talents;
  }
}
