/**
 * Remplace server.js dans l'app Android.
 *
 * L'interface appelle toujours les memes routes `/api/...` : on intercepte ces
 * appels a fetch et on y repond localement, avec les memes handlers et le meme
 * cache que le serveur de bureau. app.js reste ainsi quasi identique a la
 * version PC. Tout autre fetch part normalement.
 */
import { fetchDeck, parseDeckId, FabraryError } from './fabrary.js';
import { fetchFabtcgDeck, parseFabtcgUrl } from './fabtcg.js';
import { DecklistError, fetchPastedDeck, isPastedRef, parseDecklistText } from './decklist.js';
import { CardVaultError, vaultPrintings, vaultVocabulary } from './cardvault.js';
import { computeTracker } from './trackers.js';
import {
  listDeckLocations,
  listLocations,
  fetchDeckFromLocation,
  searchInventoryLines,
  moveLines,
  planDeckBuild,
  ensureLocation,
  linesInPlaces,
  countByLocation,
  renameLocation,
  deleteLocation,
  deleteCards,
  clearTags,
  recentLines,
  otherGameLines,
  allCollectionLines,
  productNames,
  listExpansions,
  expansionCards,
  addCards,
  completionAll,
  matchDecklist,
  completionExpansion,
  isConfigured as cardnexusConfigured,
  CardnexusError,
  UNPLACED,
  UNPLACED_LABEL,
} from './cardnexus.js';
import { startTask } from './progress.js';
import { planTidy, TIDY_MODES } from './tidy.js';
import { countLines } from './snapshots.js';

// Un deck change rarement : on evite de retaper les API a chaque affichage.
const CACHE_TTL_MS = 5 * 60 * 1000;
const deckCache = new Map();

/** Sert depuis le cache, sinon appelle `load` et memorise le resultat. */
async function cached(key, load) {
  const hit = deckCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const value = await load();
  deckCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

/**
 * Apres un deplacement, le contenu des locations touchees a change. On ne sait
 * pas d'ou partait chaque ligne, donc on vide tous les decks CardNexus plutot
 * que de servir un etat perime.
 */
function invalidateCardnexusDecks() {
  for (const key of deckCache.keys()) {
    if (key.startsWith('cardnexus:deck:')) deckCache.delete(key);
  }
}

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });

/** Renvoie le resultat de `load`, en traduisant les erreurs connues en JSON. */
async function respond(load, fallback) {
  try {
    return json(200, await load());
  } catch (err) {
    if (err instanceof FabraryError || err instanceof CardnexusError || err instanceof DecklistError) {
      return json(err.status || 502, { error: err.message });
    }
    if (err instanceof CardVaultError) {
      return json(502, { error: `${err.message} Les fiches des cartes viennent de Card Vault : réessayez dans un moment.` });
    }
    console.error('[api]', err);
    return json(502, { error: err?.message ? `${fallback} (${err.message})` : fallback });
  }
}

function readJsonBody(init) {
  const raw = init?.body;
  if (!raw) return {};
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

/**
 * Une liste a afficher ou a monter : lien (ou identifiant) FaBrary, lien de
 * decklist fabtcg.com, ou liste collee (« paste:… »). Rend une fonction de
 * chargement (mise en cache), ou null.
 */
function listLoader(raw) {
  if (isPastedRef(raw)) return (progress) => cached(`paste:${raw}`, () => fetchPastedDeck(raw, progress));
  const fabtcgUrl = parseFabtcgUrl(raw);
  if (fabtcgUrl) return (progress) => cached(`fabtcg:${fabtcgUrl}`, () => fetchFabtcgDeck(fabtcgUrl, progress));
  const deckId = parseDeckId(raw);
  if (deckId) return (progress) => cached(`fabrary:${deckId}`, () => fetchDeck(deckId, progress));
  return null;
}

const INVALID_LIST = 'Lien de liste invalide. Collez un lien fabtcg.com/decklists/…, ou le texte d’une liste avec « Coller une liste ».';

function handleListDeck(raw, progress) {
  const load = listLoader(raw);
  if (!load) return json(400, { error: INVALID_LIST });
  return respond(() => load(progress), 'Impossible de récupérer cette liste pour le moment.');
}

function handleCardnexusDeck(locationName, progress) {
  if (!locationName) return json(400, { error: 'Nom de location manquant.' });
  return respond(
    () => cached(`cardnexus:deck:${locationName}`, () => fetchDeckFromLocation(locationName, progress)),
    'Impossible de contacter CardNexus pour le moment.',
  );
}

/**
 * Transforme une liste FaBrary en liste de cartes voulues. Le heros, les armes
 * et l'equipement font partie du deck physique ; la reserve est optionnelle.
 */
function wantedFromDeck(deck, { includeSideboard }) {
  const hero = deck.hero
    ? [{ name: deck.hero.name, pitch: null, quantity: 1, types: ['Hero'], imageUrl: deck.hero.imageUrl }]
    : [];

  return [...hero, ...deck.weapons, ...deck.equipment, ...deck.deck, ...(includeSideboard ? deck.sideboard : [])]
    .map((card) => ({
      name: card.name,
      pitch: card.pitch ?? null,
      quantity: card.quantity,
      types: card.types || [],
      imageUrl: card.imageUrl || null,
    }));
}

/** Calcule le plan de montage d'une liste FaBrary vers une location. */
function handlePlan(body, progress) {
  const load = listLoader(body.deckId);
  if (!load) return json(400, { error: INVALID_LIST });
  if (!body.destination) return json(400, { error: 'Destination manquante.' });

  return respond(async () => {
    const deck = await load(progress.sub(0, 0.1));
    const wanted = wantedFromDeck(deck, { includeSideboard: Boolean(body.includeSideboard) });
    const plan = await planDeckBuild(wanted, body.destination, {
      existing: Boolean(body.existing),
      protectDecks: body.protectDecks !== false,
      progress: progress.sub(0.1, 1),
    });
    return { ...plan, deck: { name: deck.name, hero: deck.hero?.name || null, format: deck.format } };
  }, 'Impossible de calculer le plan pour le moment.');
}

/** Cree (ou retrouve) une location de deck. */
function handleCreateLocation(body) {
  return respond(async () => {
    const location = await ensureLocation(body.name, {
      color: body.color || 'blue',
      ...(body.icon ? { icon: body.icon } : {}),
    });
    deckCache.delete('cardnexus:locations');
    deckCache.delete('cardnexus:locations:all');
    return location;
  }, 'Impossible de creer la location pour le moment.');
}

/** Applique un lot de deplacements, puis invalide les decks en cache. */
function handleMove(body) {
  const { moves, destination } = body;
  if (destination !== null && typeof destination !== 'string') {
    return json(400, { error: 'Destination manquante (nom de location, ou null).' });
  }

  return respond(async () => {
    const result = await moveLines(moves, destination);
    if (result.applied.length) invalidateCardnexusDecks();
    return result;
  }, "Impossible d'appliquer les deplacements pour le moment.");
}

function handleDeleteCards(body, progress) {
  return respond(async () => {
    const result = await deleteCards(body.items, progress);
    invalidateCardnexusDecks();
    return result;
  }, 'Impossible de supprimer ces cartes pour le moment.');
}

function handleClearTags(body, progress) {
  return respond(async () => {
    const result = await clearTags(body.ids, progress);
    invalidateCardnexusDecks();
    return result;
  }, 'Impossible de retirer les tags pour le moment.');
}

/** Un emplacement a change de nom ou disparu : tout ce qui est en cache peut le citer. */
function forgetCardnexusCache() {
  for (const key of deckCache.keys()) {
    if (key.startsWith('cardnexus:')) deckCache.delete(key);
  }
}

function handleRenameLocation(body) {
  if (!body.from) return json(400, { error: 'Emplacement à renommer manquant.' });
  return respond(async () => {
    const location = await renameLocation(body.from, body.to);
    forgetCardnexusCache();
    return location;
  }, "Impossible de renommer l'emplacement pour le moment.");
}

function handleDeleteLocation(body) {
  if (!body.name) return json(400, { error: 'Emplacement à supprimer manquant.' });
  return respond(async () => {
    const result = await deleteLocation(body.name);
    forgetCardnexusCache();
    return result;
  }, "Impossible de supprimer l'emplacement pour le moment.");
}

/** Plan de rangement des endroits choisis (lecture seule : rien ne bouge ici). */
function handleTidy(body, progress) {
  const places = Array.isArray(body.places) ? body.places.filter((p) => typeof p === 'string' && p) : [];
  if (places.length < 2) return json(400, { error: 'Choisissez au moins deux endroits à ranger.' });
  const mode = TIDY_MODES.includes(body.mode) ? body.mode : 'name';

  return respond(async () => {
    const lines = await linesInPlaces(places, progress);
    return planTidy(lines, places, mode);
  }, 'Impossible de calculer le rangement pour le moment.');
}

/** Ajoute des cartes (page d'import) ; les decks en cache ne sont plus à jour. */
function handleAddCards(body, progress) {
  return respond(async () => {
    const result = await addCards(body, progress);
    invalidateCardnexusDecks();
    return result;
  }, "Impossible d'ajouter ces cartes pour le moment.");
}

const WRITE_ROUTES = {
  '/api/cardnexus/cards/add': handleAddCards,
  '/api/cardnexus/move': handleMove,
  '/api/cardnexus/plan': handlePlan,
  '/api/cardnexus/tidy': handleTidy,
  '/api/cardnexus/locations/rename': handleRenameLocation,
  '/api/cardnexus/locations/delete': handleDeleteLocation,
  '/api/cardnexus/cards/delete': handleDeleteCards,
  '/api/cardnexus/cards/untag': handleClearTags,
  '/api/cardnexus/products/names': (body, progress) =>
    respond(
      () => productNames((body.ids || []).slice(0, 5000), progress),
      'Impossible de lire le catalogue pour le moment.',
    ),
  '/api/cardnexus/locations/create': handleCreateLocation,
  // Une liste (texte collé, ou entrées d'une liste ouverte) rapprochée du catalogue, pour l'import.
  '/api/cardnexus/match-list': (body, progress) =>
    respond(async () => {
      const parsed = typeof body.text === 'string' ? parseDecklistText(body.text) : null;
      const entries = parsed ? parsed.entries : Array.isArray(body.entries) ? body.entries : [];
      if (!entries.length) throw new DecklistError('Aucune carte reconnue : il faut des lignes « 3x Nom (red) ».', 422);
      const match = await matchDecklist(entries, { expansionId: body.expansionId ?? null }, progress);
      return { ...match, name: parsed?.name || body.name || null };
    }, 'Impossible de rapprocher cette liste du catalogue pour le moment.'),
  // Calcul d'un suivi de collection (le suivi voyage dans le corps).
  '/api/trackers/compute': (body, progress) =>
    respond(() => computeTracker(body.tracker || {}, progress), 'Impossible de calculer ce suivi pour le moment.'),
};

async function route(url, init, progress) {
  const method = (init.method || 'GET').toUpperCase();
  const params = url.searchParams;

  const writeRoute = WRITE_ROUTES[url.pathname];
  if (writeRoute) {
    if (method !== 'POST') return json(405, { error: 'Methode non autorisee' });
    let body;
    try {
      body = readJsonBody(init);
    } catch {
      return json(400, { error: 'Corps de requete JSON invalide.' });
    }
    return writeRoute(body, progress);
  }

  if (method !== 'GET') return json(405, { error: 'Methode non autorisee' });

  switch (url.pathname) {
    case '/api/cardvault/printings': {
      const ids = (params.get('ids') || '').split(',').filter(Boolean).slice(0, 10);
      const language = params.get('language') || null;
      if (!ids.length) return json(400, { error: 'Carte manquante.' });
      return respond(
        () => cached(`cardvault:printings:${ids.join(',')}:${language}`, () => vaultPrintings(ids, language)),
        'Impossible de lire les impressions sur Card Vault pour le moment.',
      );
    }

    case '/api/cardvault/vocabulary':
      return respond(() => cached('cardvault:vocabulary', vaultVocabulary), 'Impossible de lire Card Vault pour le moment.');

    case '/api/cardnexus/locations':
      return respond(
        () => cached('cardnexus:locations:all', listLocations),
        'Impossible de contacter CardNexus pour le moment.',
      );

    case '/api/cardnexus/expansions':
      return respond(
        () => cached('cardnexus:expansions', listExpansions),
        'Impossible de lire les extensions pour le moment.',
      );

    case '/api/cardnexus/expansion-cards': {
      const id = params.get('id');
      return respond(
        () => cached(`cardnexus:expansion:${id}`, () => expansionCards(id, progress)),
        "Impossible de lire les cartes de l'extension pour le moment.",
      );
    }

    case '/api/cardnexus/completion': {
      const options = {
        tier: params.get('tier') === 'ml' ? 'ml' : 'cr',
        target: Math.min(4, Math.max(1, Number(params.get('target')) || 3)),
        includeGear: params.get('gear') !== '0',
        refresh: params.get('refresh') === '1',
      };
      const expansion = params.get('expansion');
      return respond(
        () => (expansion ? completionExpansion(expansion, options, progress) : completionAll(options, progress)),
        'Impossible de recenser les cartes pour le moment.',
      );
    }

    case '/api/cardnexus/recent':
      return respond(
        () => recentLines(Math.max(0, Number(params.get('offset')) || 0), progress),
        'Impossible de lire les dernières modifications pour le moment.',
      );

    case '/api/cardnexus/snapshot':
      return respond(async () => {
        const lines = await allCollectionLines(progress);
        return { at: new Date().toISOString(), lines: lines.length, counts: countLines(lines) };
      }, 'Impossible de photographier la collection pour le moment.');

    case '/api/cardnexus/other-games':
      return respond(
        async () => ({ lines: await otherGameLines(params.get('location') || '') }),
        'Impossible de vérifier les autres jeux pour le moment.',
      );

    case '/api/cardnexus/refresh':
      // Tirer pour actualiser : on oublie emplacements et decks mémorisés.
      forgetCardnexusCache();
      return json(200, { ok: true });

    case '/api/cardnexus/counts':
      return respond(
        async () => [...(await countByLocation(progress)).entries()].map(([name, count]) => ({ name, count })),
        'Impossible de compter les cartes pour le moment.',
      );

    case '/api/cardnexus/search':
      return respond(
        () => searchInventoryLines(params.get('q'), { progress }),
        'Impossible de contacter CardNexus pour le moment.',
      );

    case '/api/deck':
      return handleListDeck(params.get('id') || params.get('url'), progress);

    case '/api/cardnexus/decks':
      if (!cardnexusConfigured()) return json(200, { configured: false, decks: [] });
      return respond(
        async () => ({ configured: true, decks: await cached('cardnexus:locations', listDeckLocations) }),
        'Impossible de contacter CardNexus pour le moment.',
      );

    case '/api/cardnexus/deck':
      return handleCardnexusDeck(params.get('location'), progress);

    default:
      return json(404, { error: 'Route inconnue' });
  }
}

// --- Interception de fetch -------------------------------------------------

// Ce que l'écran affiche pendant chaque appel (barre de progression en haut).
const STATIC_LABELS = {
  '/api/cardnexus/match-list': 'Recherche des cartes de la liste',
  '/api/trackers/compute': 'Calcul du suivi de collection',
  '/api/cardvault/vocabulary': 'Lecture des classes et types',
  '/api/cardvault/printings': 'Lecture des impressions',
  '/api/deck': 'Lecture de la liste',
  '/api/cardnexus/decks': 'Lecture des emplacements',
  '/api/cardnexus/locations': 'Lecture des emplacements',
  '/api/cardnexus/counts': 'Comptage des cartes',
  '/api/cardnexus/search': "Recherche dans l'inventaire",
  '/api/cardnexus/recent': 'Lecture des dernières modifications',
  '/api/cardnexus/snapshot': 'Photo de la collection',
  '/api/cardnexus/other-games': 'Vérification des autres jeux',
  '/api/cardnexus/move': 'Déplacement des cartes',
  '/api/cardnexus/plan': 'Calcul du plan de montage',
  '/api/cardnexus/tidy': 'Calcul du rangement',
  '/api/cardnexus/locations/create': "Création de l'emplacement",
  '/api/cardnexus/locations/rename': "Renommage de l'emplacement",
  '/api/cardnexus/locations/delete': "Suppression de l'emplacement",
  '/api/cardnexus/cards/delete': 'Suppression des cartes',
  '/api/cardnexus/cards/untag': 'Retrait des tags',
  '/api/cardnexus/products/names': 'Lecture du catalogue',
  '/api/cardnexus/expansions': 'Lecture des extensions',
  '/api/cardnexus/expansion-cards': "Lecture des cartes de l'extension",
  '/api/cardnexus/cards/add': 'Ajout des cartes',
  '/api/cardnexus/completion': 'Recensement des cartes à compléter',
};

function progressLabel(url) {
  if (url.pathname === '/api/cardnexus/deck') {
    const name = url.searchParams.get('location');
    return `Lecture de « ${name === UNPLACED ? UNPLACED_LABEL : name} »`;
  }
  return STATIC_LABELS[url.pathname] || 'Chargement';
}

const nativeFetch = window.fetch.bind(window);

/**
 * `init.progress` : un rapporteur fourni par l'appelant (une étape d'une tâche
 * plus large) ; sinon l'appel a sa propre tâche. `init.background` : la tâche
 * ne s'affiche que si rien d'autre n'est en cours.
 */
window.fetch = async (input, init = {}) => {
  const raw = typeof input === 'string' ? input : input?.url;
  if (typeof raw !== 'string' || !raw.startsWith('/api/')) return nativeFetch(input, init);

  const url = new URL(raw, 'https://app.local');
  const own = init.progress ? null : startTask(progressLabel(url), { background: Boolean(init.background) });
  try {
    return await route(url, init, init.progress || own);
  } finally {
    own?.end();
  }
};
