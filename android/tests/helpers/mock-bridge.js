// Faux pont Android pour les tests : remplace window.AndroidApp et simule
// Cognito, FaBrary (une liste « Liste test ») et l'API CardNexus sur un
// inventaire en memoire. Les tests le parametrent avant chargement via
// window.__mockInv, __mockLocations, __mockClasses, __mockTalents, __mockExp,
// __mock429 (nombre de 429 a renvoyer), __mockNullFilterBug, __mockDelay (latence de chaque
// requete, en ms), et l'inspectent via window.__inv.
(() => {
  localStorage.setItem('cardnexus_api_key', 'cnk_test');
  const P = (id, name, nameSlug, fabId, pitch, types, subTypes = []) =>
    ({ id, name, nameSlug, printNumber: 'X' + id, imageUrl: null, productType: 'card', rarity: (window.__mockRarity || {})[id],
      // __mockPrices[id] = prix Cardmarket (euros) en finition Standard.
      // __mockCnPrices[id] = annonce la moins chère sur CardNexus (sans prix Cardmarket : clé sans market-values).
      pricesByFinish: (window.__mockPrices || {})[id] != null
        ? { Standard: { cardmarket: { currency: 'EUR', marketValue: window.__mockPrices[id] } } }
        : (window.__mockCnPrices || {})[id] != null
          ? { Standard: { cardnexus: { low: { amount: window.__mockCnPrices[id], currency: 'EUR' }, listingCount: 2, availableQuantity: 3, regions: {} } } }
          : {}, expansion: { name: (window.__mockExp || {})[id] || 'HNT' }, attributes: { fabId, pitch, types, subTypes, classes: (window.__mockClasses || {})[id] || ['Generic'], talents: (window.__mockTalents || {})[id] || [], cost: 1, attack: 3, defense: 3 } });
  const products = [
    P('p1', 'Buckwild (Red)', 'buckwild', 'buckwild-1', 1, ['Action'], ['Attack']),
    P('p2', 'Buckwild (Blue)', 'buckwild', 'buckwild-3', 3, ['Action'], ['Attack']),
    P('p3', 'Sink Below (Red)', 'sink-below', 'sink-below-1', 1, ['Defense Reaction']),
    P('p4', 'Dorinthea Ironsong', 'dorinthea-ironsong', 'dorinthea-ironsong', null, ['Hero']),
    P('p5', 'Enlightened Strike (Red)', 'enlightened-strike', 'enlightened-strike-1', 1, ['Action'], ['Attack']),
    P('pk1', 'Pikachu', 'pikachu', null, null, ['Pokemon']),
    // Nom ponctué : slug et fabId CardNexus différents des nôtres (« what-happens-next »).
    P('q3', 'What Happens Next? (Blue)', 'what-happens-next-', 'what-happens-next?-3', 3, ['Action']),
  ];
  // Une extension a importer : « Heavy Hitters » (id 7), raretes et finitions variees.
  const E = (id, name, slug, pitch, rarity, printNumber, finishes, attrs = {}) => {
    const base = P(id, name, slug, `${slug}-${pitch}`, pitch, ['Action']);
    return {
      ...base,
      attributes: { ...base.attributes, ...attrs },
      expansion: { id: 7, name: 'Heavy Hitters', code: 'HVY' },
      rarity, printNumber, finishes, languages: ['en', 'fr'], imageUrl: null,
    };
  };
  products.push(
    E('e1', 'Pummel (Red)', 'pummel', 1, 'Common', 'HVY001', ['Standard', 'Rainbow Foil']),
    E('e2', 'Pummel (Blue)', 'pummel', 3, 'Common', 'HVY002', ['Standard', 'Rainbow Foil']),
    E('e3', 'Beast Mode (Red)', 'beast-mode', 1, 'Rare', 'HVY003', ['Standard', 'Rainbow Foil']),
    E('e4', 'Ancestral Empowerment (Red)', 'ancestral-empowerment', 1, 'S', 'HVY004', ['Standard', 'Rainbow Foil', 'Cold Foil']),
    E('e5', 'Kayo, Armed and Dangerous', 'kayo', null, 'Majestic', 'HVY005', ['Cold Foil']),
    // CardNexus classe tokens et basiques en « Common » : le type et les attributs les trahissent.
    E('e6', 'Might', 'might', null, 'Common', 'HVY006', ['Standard'], { types: ['Token', 'Aura'] }),
    E('e7', 'Cracked Bauble', 'cracked-bauble', 2, 'Common', 'HVY007', ['Standard'], { rarity: 'Basic', types: ['Resource'] }),
    // Sink Below réimprimée dans un Armory Deck : même carte (fabId) que p3.
    { ...E('e8', 'Sink Below (Red)', 'sink-below', 1, 'Common', 'AKO008', ['Standard'], { types: ['Defense Reaction'] }), expansion: { id: 8, name: 'Armory Deck: Kayo', code: 'AKO' } },
  );
  // Sur demande (__mockLooseProduct) : une carte que CardNexus nomme avec sa finition
  // (« … - Rainbow Foil ») ou d'un préfixe (« Pitch … »), rapprochée par son nom.
  if (window.__mockLooseProduct) products.push(
    { ...E('e9', 'Surgical Gloves - Rainbow Foil', 'surgical-gloves-rainbow-foil', null, 'Rare', 'KYO005', ['Rainbow Foil'], { types: ['Equipment'] }), expansion: { id: 9, name: 'Kayo Blitz Deck', code: 'KYO' } },
    { ...E('e10', 'Pitch Plague Mask', 'pitch-plague-mask', null, 'Rare', 'KYO006', ['Standard'], { types: ['Equipment'] }), expansion: { id: 9, name: 'Kayo Blitz Deck', code: 'KYO' } },
  );
  const expansions = [
    { id: 7, name: 'Heavy Hitters', code: 'HVY', releaseDate: '2023-11-03T00:00:00.000Z', cardCount: 5, languages: ['en', 'fr'] },
    { id: 3, name: 'Welcome to Rathe', code: 'WTR', releaseDate: '2019-10-11T00:00:00.000Z', cardCount: 0, languages: ['en'] },
    { id: 8, name: 'Armory Deck: Kayo', code: 'AKO', releaseDate: '2024-01-01T00:00:00.000Z', cardCount: 40, languages: ['en'] },
    { id: 9, name: 'Kayo Blitz Deck', code: 'KYO', releaseDate: '2023-11-03T00:00:00.000Z', cardCount: 40, languages: ['en'] },
  ];
  const L = (id, productId, quantity, location, extra = {}) =>
    ({ id, productId, quantity, location, finish: 'Standard', condition: 'NM', language: 'en', forSale: false, updatedAt: '2026-09-01', ...extra });
  const inv = window.__mockInv || [
    L('l1', 'p4', 1, 'Deck A'),
    L('l2', 'p1', 2, 'Deck A'),
    L('l3', 'p1', 3, 'Binder'),
    L('l4', 'p5', 2, 'Deck A'),
    L('l5', 'p2', 3, 'Deck A'),
    L('l6', 'p3', 2, 'Binder'),
  ];
  const locations = window.__mockLocations || [{ name: 'Deck A', color: 'red', icon: 'deck' }, { name: 'Binder', color: 'blue', icon: 'box' }];
  window.__inv = inv;
  let seq = 100;

  const card = (name, pitch, types, subtypes = []) => ({ cardIdentifier: name, name, defaultImage: null, pitch, cost: 1, power: 3, defense: 3, types, subtypes, talents: [], classes: [], keywords: [] });
  const fabDeck = {
    deckId: '01ABCDEFGH', name: 'Liste test', format: 'Classic Constructed', notes: null, tags: [], proxyAuthor: 'moi',
    hero: { cardIdentifier: 'dorinthea', name: 'Dorinthea Ironsong', defaultImage: null, intellect: 4, life: 40, types: ['Hero'], classes: [], talents: [] },
    deckCards: [
      { cardIdentifier: 'buckwild-red', quantity: 3, sideboardQuantity: 0, card: card('Buckwild', 1, ['Action'], ['Attack']) },
      { cardIdentifier: 'buckwild-blue', quantity: 2, sideboardQuantity: 0, card: card('Buckwild', 3, ['Action'], ['Attack']) },
      { cardIdentifier: 'sink-below-red', quantity: 2, sideboardQuantity: 0, card: card('Sink Below', 1, ['Defense Reaction']) },
    ],
  };

  // Pagination comme l'API : par position (offset) ou au curseur ; `nextCursor` tant
  // qu'il reste des résultats, `total` sur la première page seulement (sans curseur).
  function paged(all, body) {
    const offset = body.cursor ? Number(body.cursor) : body.offset || 0;
    const limit = body.limit || 50;
    const hasMore = offset + limit < all.length;
    return {
      data: all.slice(offset, offset + limit),
      pagination: { offset, limit, total: body.cursor && !body.includeTotal ? null : all.length, hasMore, nextCursor: hasMore ? String(offset + limit) : null },
    };
  }

  function handle(method, url, body) {
    const u = new URL(url);
    if (u.host.startsWith('cognito')) {
      // __mockFabraryGone : FaBrary a supprimé son accès invité.
      if (window.__mockFabraryGone) throw new Error(`{"__type":"ResourceNotFoundException","message":"IdentityPool not found."}`);
      return body.IdentityPoolId ? { IdentityId: 'id' } : { Credentials: { AccessKeyId: 'A', SecretKey: 'S', SessionToken: 'T', Expiration: Date.now() / 1000 + 3600 } };
    }
    // Decklists fabtcg.com : __mockFabtcgPages[chemin] = HTML de la page.
    if (u.host === 'fabtcg.com') {
      const page = (window.__mockFabtcgPages || {})[u.pathname];
      window.__fabtcgCalls = (window.__fabtcgCalls || 0) + 1;
      return page ? { __html: page } : { __status: 404, __html: '<h1>Not found</h1>' };
    }
    // Card Vault : __mockCardVault[rarete] = cartes de la recherche par rareté ;
    // __mockVaultCards = toutes les cartes (recherche par nom, index complet).
    // Sans l'un ni l'autre (ou avec __mockVaultDown), Card Vault est injoignable.
    if (u.host === 'api.cardvault.fabtcg.com') {
      window.__cardVaultCalls = (window.__cardVaultCalls || 0) + 1;
      const vault = window.__mockCardVault;
      const all = window.__mockVaultCards;
      if (window.__mockVaultDown || (!vault && !all)) throw new Error('Card Vault indisponible');
      const list = (names) => ({ count: names.length, next: null, results: names.map((name, id) => ({ id, name, name_en: name })) });
      if (u.pathname.endsWith('/core-classes/')) return list(['Generic', 'Brute', 'Ninja', 'Pirate', 'Necromancer', 'Warrior', 'Guardian']);
      if (u.pathname.endsWith('/core-talents/')) return list(['Shadow', 'Light', 'Lightning', 'Draconic', 'Revered', 'Reviled', 'Royal']);
      if (u.pathname.endsWith('/core-types/')) return list(['Action', 'Attack Reaction', 'Defense Reaction', 'Block', 'Instant', 'Hero', 'Weapon', 'Equipment', 'Token']);
      // Produits : __mockVaultProducts = [{ name, slug, language, date, cards: [identifiants] }].
      const products = window.__mockVaultProducts || [];
      if (u.pathname.endsWith('/product-groups-products/')) {
        window.__vaultProductCalls = (window.__vaultProductCalls || 0) + 1;
        const group = { group_name: 'Tout', products: products.map((p) => ({ product_name: p.name, slug: p.slug, printed_language: p.language, release_date: p.date })) };
        return { count: 1, next: null, results: [group] };
      }
      const productCards = u.pathname.match(/\/product-cards\/([^/]+)\/$/);
      if (productCards) {
        const product = products.find((p) => p.slug === decodeURIComponent(productCards[1]));
        if (!product) throw new Error('404 produit');
        return { product_name: product.name, release_date: product.date, cards: product.cards.map((id) => ({ card_id: id })) };
      }
      // Fiche d'une carte : __mockVaultCores[identifiant] = { types, classes, talents, textbox }.
      const detail = u.pathname.match(/\/card_id\/([^/]+)\/$/);
      if (detail) {
        const core = (window.__mockVaultCores || {})[decodeURIComponent(detail[1])];
        const named = (names = []) => names.map((name) => ({ name, name_en: name }));
        // __mockVaultPrints[identifiant] = impressions (card_prints) de la carte.
        const prints = (window.__mockVaultPrints || {})[decodeURIComponent(detail[1])] || [];
        if (!core && !prints.length) return { count: 0, results: [] };
        return {
          count: 1,
          results: [{
            cores: core ? [{ core_types: named(core.types), core_classes: named(core.classes), core_talents: named(core.talents), textbox: core.textbox || '' }] : [],
            card_prints: prints,
          }],
        };
      }
      if (u.pathname.endsWith('/advanced-search/')) {
        const name = u.searchParams.get('name');
        const rarity = u.searchParams.get('rarities');
        let found;
        if (name) {
          window.__vaultNameCalls = (window.__vaultNameCalls || 0) + 1;
          // Comme le vrai : recherche plein texte (l'app garde les noms exacts),
          // qui ne trouve pas « Hunt’s End » écrit avec l'apostrophe courbe.
          found = (all || []).filter((c) => c.printed_name.toLowerCase().includes(name.toLowerCase()));
        } else if (u.searchParams.get('language') && u.searchParams.get('language') !== 'en') {
          // __mockVaultLanguages[langue] = identifiants des cartes imprimées dans cette langue.
          window.__vaultLanguageCalls = (window.__vaultLanguageCalls || 0) + 1;
          const ids = (window.__mockVaultLanguages || {})[u.searchParams.get('language')] || [];
          const klass = u.searchParams.get('classes');
          // Comme le vrai, le filtre de classe suit les classes de la carte, pas la ligne de type.
          const classesOf = (c) => (window.__mockVaultCores || {})[c.card_id]?.classes || c.printed_typebox.split(/\s+/);
          // __mockVaultRarities[identifiant] = raretés de ses impressions dans cette langue.
          const rarityOf = (c) => (window.__mockVaultRarities || {})[c.card_id] || [];
          found = (all || []).filter((c) => ids.includes(c.card_id) && (!klass || classesOf(c).includes(klass)) && (!rarity || rarityOf(c).includes(rarity)));
        } else if (rarity) {
          if (!vault) throw new Error('Card Vault indisponible');
          found = vault[rarity] || [];
        } else {
          window.__vaultIndexCalls = (window.__vaultIndexCalls || 0) + 1;
          found = all || [];
        }
        const size = Number(u.searchParams.get('page_size')), page = Number(u.searchParams.get('page'));
        const results = found.slice((page - 1) * size, page * size);
        return { count: found.length, next: page * size < found.length ? 'next' : null, previous: null, results };
      }
    }
    if (u.host.includes('appsync')) {
      // Cartes demandees par lot (alias c0, c1…) : __mockFabraryCards[identifiant].
      if (body.query.includes('getCard')) {
        window.__fabraryCardCalls = (window.__fabraryCardCalls || 0) + 1;
        if (window.__mockFabraryDown) throw new Error('FaBrary indisponible');
        const known = window.__mockFabraryCards || {};
        const data = {};
        const errors = [];
        for (const [alias, id] of Object.entries(body.variables)) {
          data[alias] = known[id] ? { cardIdentifier: id, ...known[id] } : null;
          if (!known[id]) {
            errors.push({ message: "Cannot return null for non-nullable type: 'Card' within parent 'Query' (/" + alias + ')', path: [alias] });
          }
        }
        // Comme le vrai FaBrary : getCard est non nul, une carte inconnue annule tout le lot.
        return errors.length ? { data: null, errors } : { data };
      }
      // __mockExtraDeck : [nom, pitch, quantité] ajoutés à la liste.
      const extra = (window.__mockExtraDeck || []).map(([name, pitch, quantity]) => ({ cardIdentifier: name, quantity, sideboardQuantity: 0, card: card(name, pitch, ['Action']) }));
      return { data: { getDeck: { ...fabDeck, deckCards: [...fabDeck.deckCards, ...extra] } } };
    }
    const path = u.pathname.replace('/v1', '');
    if (path.startsWith('/inventory/locations/')) {
      const name = decodeURIComponent(path.slice('/inventory/locations/'.length));
      const loc = locations.find((l) => l.name === name);
      if (!loc) throw new Error('404 location');
      if (method === 'PATCH') {
        for (const l of inv) if (l.location === name) l.location = body.name;
        loc.name = body.name;
        return loc;
      }
      if (method === 'DELETE') {
        for (const l of inv) if (l.location === name) l.location = null;
        locations.splice(locations.indexOf(loc), 1);
        return null;
      }
    }
    if (path === '/inventory/locations' && method === 'GET') return locations;
    if (path === '/inventory/locations') { if (!locations.some((l) => l.name === body.name)) locations.push({ name: body.name, color: body.color, icon: body.icon }); return { name: body.name }; }
    if (path === '/games/fab/expansions') return { data: expansions, pagination: { offset: 0, limit: 200, total: expansions.length, hasMore: false } };
    if (path === '/inventory' && method === 'POST') {
      const created = [];
      const errors = [];
      body.lines.forEach((req, index) => {
        const product = products.find((p) => p.id === String(req.productId) || p.id === req.productId);
        if (!product) return errors.push({ index, code: 'PRODUCT_NOT_FOUND' });
        if (product.finishes && !product.finishes.includes(req.finish)) return errors.push({ index, code: 'INVALID_FINISH' });
        if (req.location && !locations.some((l) => l.name === req.location)) return errors.push({ index, code: 'LOCATION_NOT_FOUND' });
        const same = inv.find((l) => l.quantity > 0 && l.productId === product.id && l.finish === req.finish && l.condition === req.condition && l.language === req.language && (l.location ?? null) === (req.location ?? null));
        if (same) {
          same.quantity += req.quantity;
          created.push({ ...same });
        } else {
          const line = { id: 'n' + (seq += 1), productId: product.id, finish: req.finish, condition: req.condition, language: req.language, quantity: req.quantity, location: req.location ?? null, forSale: false, tags: [], updatedAt: new Date().toISOString() };
          inv.push(line);
          created.push({ ...line });
        }
      });
      window.__addCalls = (window.__addCalls || 0) + 1;
      return { created, errors };
    }
    if (path === '/inventory') {
      const g = u.searchParams.get('game');
      return { data: inv.filter((l) => l.quantity > 0 && (!u.searchParams.has('location') || l.location === u.searchParams.get('location')) && (!g || (l.game || 'fab') === g)), pagination: {} };
    }
    if (path === '/products/search') {
      // Filtre de rareté (gameFilters.filters.rarity) : catalogue des communes et rares.
      const rarities = body.gameFilters?.filters?.rarity?.values;
      if (rarities) {
        const all = products.filter((p) => p.productType === 'card'
          && rarities.some((r) => String(p.rarity || '').toLowerCase() === r.toLowerCase())
          && (!body.expansionId || body.expansionId.includes(p.expansion?.id)));
        window.__catalogCalls = (window.__catalogCalls || 0) + 1;
        return paged(all, body);
      }
      if (body.expansionId) {
        const all = products.filter((p) => body.expansionId.includes(p.expansion?.id));
        return paged(all, body);
      }
      // nameSlugs (1 à 200) : toutes les impressions de ces cartes, comme l'API (0.26.0).
      if (body.nameSlugs) {
        window.__nameSlugCalls = (window.__nameSlugCalls || 0) + 1;
        const wanted = body.nameSlugs.map((slug) => slug.toLowerCase());
        return paged(products.filter((p) => p.nameSlug && wanted.includes(p.nameSlug.toLowerCase())), body);
      }
      // name : recherche plein texte (l'app garde les noms exacts).
      if (body.name) {
        window.__nameSearches = (window.__nameSearches || 0) + 1;
        return paged(products.filter((p) => p.name.toLowerCase().includes(body.name.toLowerCase())), body);
      }
      return { data: products.filter((p) => body.productIds.includes(p.id)) };
    }
    if (path === '/inventory/search') {
      window.__searchCalls = (window.__searchCalls || 0) + 1;
      const hit = (p) => (body.nameSlug ? p.nameSlug === body.nameSlug : body.name ? p.name.toLowerCase().includes(body.name.toLowerCase()) : true);
      // __mockNullFilterBug : le filtre « sans emplacement » laisse passer des lignes rangees.
      const unplaced = (l) => l.location == null || (window.__mockNullFilterBug && l.id.startsWith('bug'));
      const where = (l) => !body.location || body.location.values.some((v) => (v === null ? unplaced(l) : (l.location || '').toLowerCase() === v.toLowerCase()));
      const game = (l) => !body.gameFilters?.game || (l.game || 'fab') === body.gameFilters.game;
      const inExpansion = (l) => !body.expansionId || body.expansionId.includes(products.find((p) => p.id === l.productId)?.expansion?.id);
      const ofProducts = (l) => !body.productIds || body.productIds.map(String).includes(String(l.productId));
      // inventoryIds (200 au plus) et updatedSince : relectures ciblées de la copie locale.
      const ofIds = (l) => !body.inventoryIds || body.inventoryIds.includes(l.id);
      const since = (l) => !body.updatedSince || new Date(l.updatedAt) >= new Date(body.updatedSince);
      if (body.inventoryIds) window.__idSearches = (window.__idSearches || 0) + 1;
      if (body.updatedSince) window.__deltaSearches = (window.__deltaSearches || 0) + 1;
      const all = inv.filter((l) => l.quantity > 0 && where(l) && game(l) && inExpansion(l) && ofProducts(l) && ofIds(l) && since(l) && (!body.name && !body.nameSlug ? true : hit(products.find((p) => p.id === l.productId) || { name: '', nameSlug: '' })));
      return paged(all, body);
    }
    if (path.startsWith('/inventory/') && method === 'DELETE' && !path.startsWith('/inventory/locations')) {
      const id = decodeURIComponent(path.slice('/inventory/'.length));
      const line = inv.find((l) => l.id === id && l.quantity > 0);
      if (!line) throw new Error('404 NOT_FOUND');
      line.quantity = 0;
      window.__deleteCalls = (window.__deleteCalls || 0) + 1;
      return { deleted: true };
    }
    // Suppression en masse (200 lignes au plus) : une ligne déjà partie compte comme supprimée.
    if (path === '/inventory/bulk/delete') {
      window.__bulkDeleteCalls = (window.__bulkDeleteCalls || 0) + 1;
      const seenIds = new Set();
      return {
        results: body.items.map((item, index) => {
          if (seenIds.has(item.inventoryId)) return { index, status: 'error', inventoryId: item.inventoryId, alreadyGone: false, code: 'INVALID_ITEM', data: { reason: 'twice' } };
          seenIds.add(item.inventoryId);
          const line = inv.find((l) => l.id === item.inventoryId && l.quantity > 0);
          if (line) {
            line.quantity = 0;
            window.__deleteCalls = (window.__deleteCalls || 0) + 1;
          }
          return { index, status: 'ok', inventoryId: item.inventoryId, alreadyGone: !line, code: null, data: null };
        }),
      };
    }
    if (path === '/inventory/bulk/update') {
      return {
        results: body.items.map((item, index) => {
          const line = inv.find((l) => l.id === item.inventoryId);
          if (!line) return { index, status: 'error', code: 'NOT_FOUND' };
          if (item.tags) { line.tags = item.tags.set; return { index, status: 'ok', inventoryId: line.id }; }
          if (item.quantity) {
            if (line.quantity + item.quantity.adjust <= 0) return { index, status: 'error', code: 'INSUFFICIENT_QUANTITY' };
            line.quantity += item.quantity.adjust;
            line.updatedAt = new Date().toISOString();
            return { index, status: 'ok', inventoryId: line.id };
          }
          if (item.count > line.quantity) return { index, status: 'error', code: 'INSUFFICIENT_QUANTITY' };
          if (item.count === line.quantity) { line.location = item.location; line.updatedAt = new Date().toISOString(); return { index, status: 'ok', inventoryId: line.id }; }
          line.quantity -= item.count;
          line.updatedAt = new Date().toISOString();
          const split = { ...line, id: 'l' + (seq += 1), quantity: item.count, location: item.location, updatedAt: line.updatedAt };
          inv.push(split);
          return { index, status: 'ok', inventoryId: split.id };
        }),
      };
    }
    throw new Error('route non simulee ' + method + ' ' + url);
  }

  // Comme la vraie API (et le pont natif, qui transmet les en-tetes en minuscules).
  const JSON_TYPE = { 'content-type': 'application/json; charset=utf-8' };
  window.__requests = [];

  window.AndroidApp = {
    request(id, method, url, headersJson, hasBody, body) {
      window.__requests.push({ method, url, headers: JSON.parse(headersJson || '{}'), body: hasBody ? body : null });
      setTimeout(() => {
        // __mock409 = [{ code, data }…] : réponses 409 à renvoyer aux prochaines écritures d'inventaire.
        const write = method !== 'GET' && /\/v1\/inventory(\/|$)/.test(url) && !/\/inventory\/search$/.test(url);
        if (write && window.__mock409?.length) {
          const { code, data = {} } = window.__mock409.shift();
          const headers = data.retryAfter ? { 'retry-after': String(data.retryAfter), ...JSON_TYPE } : JSON_TYPE;
          window.__androidHttpDone(id, 409, JSON.stringify(headers), JSON.stringify({ code, status: 409, message: code, data }), '');
          return;
        }
        if (window.__mock429 > 0) {
          window.__mock429 -= 1;
          window.__androidHttpDone(id, 429, JSON.stringify({ 'retry-after': '1', ...JSON_TYPE }), '{"code":"TOO_MANY_REQUESTS"}', '');
          return;
        }
        try {
          const res = handle(method, url, hasBody ? JSON.parse(body) : null);
          if (res && res.__html !== undefined) {
            window.__androidHttpDone(id, res.__status || 200, JSON.stringify({ 'content-type': 'text/html; charset=utf-8' }), res.__html, '');
            return;
          }
          // __mockQuota = { remaining, limit, resetInMs } : en-têtes X-RateLimit-* de la prochaine réponse.
          const quota = window.__mockQuota;
          window.__mockQuota = null;
          const headers = quota
            ? { ...JSON_TYPE, 'x-ratelimit-limit': String(quota.limit || 60), 'x-ratelimit-remaining': String(quota.remaining), 'x-ratelimit-reset': String(Math.ceil((Date.now() + quota.resetInMs) / 1000)) }
            : JSON_TYPE;
          window.__androidHttpDone(id, res === null ? 204 : 200, JSON.stringify(headers), res === null ? '' : JSON.stringify(res), '');
        } catch (e) {
          window.__androidHttpDone(id, 500, JSON.stringify(JSON_TYPE), JSON.stringify({ message: String(e.message) }), '');
        }
      }, window.__mockDelay ?? 5);
    },
    copyText: () => true,
    openExternal: () => {},
  };
})();
