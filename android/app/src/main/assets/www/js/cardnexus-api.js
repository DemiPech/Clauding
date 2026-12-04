/**
 * Client minimal de l'API CardNexus (https://docs.cardnexus.com), sans SDK.
 *
 * Il ne fait que construire les requêtes (adresse, clé, JSON) et rendre le
 * corps de la réponse ; tout le reste est dans cardnexus.js : régulation du
 * débit, reprises (429, 409 d'attente), Idempotency-Key, messages d'erreur.
 * Les requêtes passent par le pont natif (httpFetch) : pas de CORS, et un
 * DELETE part sans corps (la pile HTTP de certains Android le refuse).
 *
 * Les méthodes nommées gardent la forme de l'ancien SDK officiel
 * (`cn.lines.search(corps, options)`) ; `cn.request` atteint n'importe quel
 * endpoint de la documentation, y compris ceux qu'aucun SDK ne couvre encore.
 */
import { httpFetch } from './http.js';

/** Une erreur de l'API : `status` (absent si la connexion a échoué), `error` = corps { code, status, message, data }. */
export class ApiError extends Error {
  constructor(status, body, headers, cause) {
    const message = body && typeof body === 'object' ? body.message || body.code : body;
    super(status ? `${status} ${message || ''}`.trim() : `Connexion impossible : ${cause?.message || cause}`);
    this.name = 'ApiError';
    this.status = status;
    this.error = body;
    this.headers = headers;
    this.cause = cause;
  }
}

const encode = encodeURIComponent;

/** Une chaîne de requête, sans les valeurs absentes. */
function queryString(query) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query || {})) {
    if (value === undefined || value === null) continue;
    for (const item of Array.isArray(value) ? value : [value]) params.append(key, String(item));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/**
 * Le client : `apiKey` (Bearer), `baseURL` (https://public-api.cardnexus.com/v1),
 * `onResponse(status, headers)` : appelé à chaque réponse (quotas restants…).
 * Chaque appel rend le corps JSON de la réponse (null pour un 204).
 */
export function createClient({ apiKey, baseURL, onResponse = () => {} }) {
  async function request(method, path, { body, query, headers } = {}) {
    const verb = method.toUpperCase();
    const withBody = body !== undefined && body !== null && verb !== 'GET' && verb !== 'DELETE';
    // Noms d'en-têtes en minuscules (HTTP ne distingue pas la casse) : un seul exemplaire de chacun.
    const all = {
      authorization: `Bearer ${apiKey}`,
      accept: 'application/json',
      ...(withBody ? { 'content-type': 'application/json' } : {}),
    };
    for (const [name, value] of Object.entries(headers || {})) all[name.toLowerCase()] = value;
    const init = { method: verb, headers: all, ...(withBody ? { body: JSON.stringify(body) } : {}) };
    let res;
    try {
      res = await httpFetch(`${baseURL}${path}${queryString(query)}`, init);
    } catch (err) {
      throw new ApiError(undefined, null, null, err);
    }
    onResponse(res.status, res.headers);
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (res.status < 200 || res.status >= 300) throw new ApiError(res.status, data, res.headers);
    return data;
  }

  const post = (path) => (body, options) => request('POST', path, { ...options, body });
  return {
    request,
    lines: {
      search: post('/inventory/search'),
      create: post('/inventory'),
      delete: (inventoryId, _body, options) => request('DELETE', `/inventory/${encode(inventoryId)}`, options),
    },
    products: {
      search: post('/products/search'),
      listGameExpansions: (game, query, options) => request('GET', `/games/${encode(game)}/expansions`, { ...options, query }),
    },
    locations: {
      list: (options) => request('GET', '/inventory/locations', options),
      create: post('/inventory/locations'),
      update: (name, body, options) => request('PATCH', `/inventory/locations/${encode(name)}`, { ...options, body }),
      delete: (name, _body, options) => request('DELETE', `/inventory/locations/${encode(name)}`, options),
    },
    bulkOperations: {
      update: post('/inventory/bulk/update'),
      delete: post('/inventory/bulk/delete'),
      editPreview: post('/inventory/bulk/edit/preview'),
      editApply: post('/inventory/bulk/edit/apply'),
      retrieveJob: (jobId, options) => request('GET', `/inventory/bulk/jobs/${encode(jobId)}`, options),
    },
  };
}
