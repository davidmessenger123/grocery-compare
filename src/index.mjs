/**
 * Core comparison engine.
 */
import { parseList } from './list.mjs';
import { matchItem, multipackAlternatives, rankByUnitPrice } from './match.mjs';
import { deriveUnitPrice } from './product.mjs';
import { STORES, DEFAULT_STORE_IDS } from './stores.mjs';
import { WoolworthsClient } from './stores/woolworths.mjs';
import { FoodstuffsClient } from './stores/foodstuffs.mjs';
import { CATEGORY_FACETS } from './match.mjs';
import { storeSummary, nearestStore, locateByIp, geocodePlace } from './location.mjs';

/** Foodstuffs store ids are UUIDs; anything else is refused before it reaches a query. */
export const STORE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * @typedef {object} CompareOptions
 * @property {string[]} [storeIds]      which stores to query
 * @property {string}   [storeName]     pin Foodstuffs stores by (partial) name; a chain
 *                                      with no match uses its store nearest the match
 * @property {string}   [storeId]       pin a Foodstuffs store by id
 * @property {Object<string,string>} [storeIdByChain]  store id per chain, e.g. { pns: '…', nw: '…' }
 * @property {string|{lat:number,lon:number}} [near] place or point to find the nearest stores to
 * @property {boolean}  [verbose]
 * @property {'price'|'unit'} [rankBy]  ranking mode
 */

/**
 * Compare a shopping list across stores.
 *
 * @param {string|string[]} input shopping list lines
 * @param {CompareOptions} opts
 */
export async function compare(input, opts = {}) {
  const {
    storeIds = DEFAULT_STORE_IDS,
    storeName = null,
    storeId = null,
    storeIdByChain = {},
    near = null,
    verbose = false,
    rankBy = 'price',
  } = opts;

  const items = parseList(input);
  if (!items.length) throw new Error('Shopping list is empty');
  for (const id of storeIds) {
    if (!STORES[id]) throw new Error(`Unknown store "${id}". Known: ${Object.keys(STORES).join(', ')}`);
  }

  const results = {};
  const notices = [];
  // Each Foodstuffs session starts a headless browser only if it has no
  // cached token, and closes it again below.
  const fsClients = {};
  for (const id of storeIds) {
    if (STORES[id].family === 'foodstuffs') fsClients[id] = new FoodstuffsClient(STORES[id], { verbose });
  }

  try {
    if (Object.keys(fsClients).length) {
      const picks = await pickFoodstuffsStores(fsClients, { storeName, storeId, storeIdByChain, near, notices, verbose });
      for (const [id, client] of Object.entries(fsClients)) await client.init({ storeId: picks[id] });
    }

    for (const id of storeIds) {
      const store = STORES[id];
      const client = fsClients[id] || new WoolworthsClient({ verbose });

      const label = client.storeName
        ? (client.storeName.toLowerCase().includes(store.name.toLowerCase())
          ? client.storeName
          : `${store.name} (${client.storeName})`)
        : store.name;
      results[id] = {
        store: store,
        label,
        storeName: client.storeName || null,
        items: {},
      };

      for (const item of items) {
        const pool = await gatherCandidates(client, item, verbose);
        const { matches, excluded, best, sizeAlternatives } = matchItem(item, pool);
        const ranked = rankBy === 'unit' ? rankByUnitPrice(matches) : matches;
        const byScore = [...matches].sort((a, b) => (b.score - a.score) || (a.product.price - b.product.price));
        results[id].items[item.raw] = {
          item,
          matches: ranked,
          matchesByScore: byScore,
          best: ranked[0] || null,
          excluded: excluded.slice(0, 5),
          sizeAlternatives: (sizeAlternatives || []).slice(0, 25),
          multipacks: multipackAlternatives(item, pool),
          poolSize: pool.length,
        };
      }
    }
  } finally {
    for (const client of Object.values(fsClients)) await client.session.close();
  }

  return { items, results, rankBy, notices, generatedAt: new Date().toISOString() };
}

/**
 * Decide which store each Foodstuffs chain should use, in this order:
 * an explicit id, a name match, then the store nearest to `near`, to a store
 * already chosen for the other chain, or to the connection's IP location.
 *
 * @returns {Promise<Object<string,string>>} chain id -> store id
 */
async function pickFoodstuffsStores(clients, { storeName, storeId, storeIdByChain, near, notices, verbose }) {
  const lists = {};
  for (const [id, client] of Object.entries(clients)) {
    const creds = await client.session.ensure({});
    lists[id] = (await client.session.listStores(creds.token)).map(storeSummary);
    if (!lists[id].length) throw new Error(`Could not load the ${client.store.name} store list.`);
  }

  const picks = {};
  for (const id of Object.keys(clients)) {
    const explicit = storeIdByChain?.[id] || (storeId && lists[id].some((s) => s.id === storeId) ? storeId : null);
    if (explicit) {
      if (!STORE_ID_RE.test(explicit)) throw new Error(`Invalid store id for ${clients[id].store.name}.`);
      picks[id] = explicit;
    }
  }

  if (storeName) {
    const want = storeName.toLowerCase();
    let matched = 0;
    for (const id of Object.keys(clients)) {
      if (picks[id]) continue;
      const hit = lists[id].find((s) => s.name.toLowerCase().includes(want));
      if (hit) { picks[id] = hit.id; matched++; }
    }
    if (!matched && !Object.keys(picks).length) {
      const names = Object.values(lists).flat().map((s) => s.name).sort();
      throw new Error(`No store matches "${storeName}". Examples: ${names.slice(0, 12).join(', ')}.`);
    }
  }

  const missing = Object.keys(clients).filter((id) => !picks[id]);
  if (!missing.length) return picks;

  // Where to measure "nearest" from.
  let anchor = null;
  if (typeof near === 'string' && near.trim()) {
    const [place] = await geocodePlace(near);
    if (!place) throw new Error(`Could not find "${near}" in New Zealand.`);
    anchor = place;
  } else if (near && typeof near.lat === 'number' && typeof near.lon === 'number') {
    anchor = { label: 'the chosen location', ...near };
  }
  if (!anchor) {
    for (const [id, storeIdPicked] of Object.entries(picks)) {
      const s = lists[id].find((x) => x.id === storeIdPicked);
      if (s?.lat != null) { anchor = { lat: s.lat, lon: s.lon, label: s.name, source: 'store' }; break; }
    }
  }
  if (!anchor) {
    try {
      anchor = await locateByIp();
      notices.push(`Using the stores nearest ${anchor.label}, estimated from your internet connection. `
        + 'If that is wrong, set your location (CLI: --near "suburb or town").');
    } catch (e) {
      throw new Error(`${e.message} Choose your stores, or set your location (CLI: --near "suburb or town").`);
    }
  }

  for (const id of missing) {
    const nearest = nearestStore(lists[id], anchor);
    if (!nearest) throw new Error(`Could not find a ${clients[id].store.name} store near ${anchor.label}.`);
    picks[id] = nearest.id;
    if (verbose) console.error(`  [${id}] nearest to ${anchor.label}: ${nearest.name} (${nearest.distanceKm.toFixed(1)} km)`);
  }
  return picks;
}

/**
 * Collect candidate products for an item.
 *
 * Foodstuffs gets a category-filtered query (precise and complete within the
 * category) plus a free-text query; Woolworths gets a keyword search.
 */
async function gatherCandidates(client, item, verbose) {
  const head = item.head;
  const seen = new Map();

  const add = (products) => {
    for (const p of products) seen.set(`${p.id}|${p.sizeText}`, p);
  };

  if (client.store.family === 'foodstuffs') {
    // Precise and complete: query the shop's own category, then widen.
    for (const facet of CATEGORY_FACETS[head] || []) {
      try {
        add(await client.search(head, { pages: 3, filters: [`category2NI:"${facet}"`] }));
      } catch (e) {
        if (verbose) console.error(`  [${client.store.id}] category filter failed: ${e.message}`);
      }
    }
    try {
      add(await client.search(head, { pages: 2 }));
    } catch (e) {
      if (verbose) console.error(`  [${client.store.id}] text search failed: ${e.message}`);
    }
  } else {
    try {
      add(await client.search(head, { pages: 3, pageSize: 60 }));
    } catch (e) {
      if (verbose) console.error(`  [${client.store.id}] search failed: ${e.message}`);
    }
  }

  if (verbose) console.error(`  [${client.store.id}] ${item.raw}: ${seen.size} candidates`);
  return [...seen.values()];
}

/**
 * Build the shopping list from the comparison results.
 *
 * @param {object} comparison output of compare()
 * @param {'price'|'unit'} mode
 */
export function buildBasket(comparison, mode = comparison.rankBy || 'price') {
  const perItem = [];
  let mixedTotal = 0;

  for (const item of comparison.items) {
    const byStore = {};
    for (const [id, res] of Object.entries(comparison.results)) {
      const entry = res.items[item.raw];
      byStore[id] = entry;
    }

    let winner = null;
    for (const [id, entry] of Object.entries(byStore)) {
      const cand = mode === 'unit' ? entry.matches[0] : entry.best;
      if (!cand) continue;
      const unit = deriveUnitPrice(cand.product);
      const key = mode === 'unit' && unit ? unit.value : cand.product.price;
      if (!winner || key < winner.key) {
        winner = { storeId: id, label: comparison.results[id].label, cand, key };
      }
    }

    if (winner) {
      const line = winner.cand.product.price * item.qty;
      mixedTotal += line;
      perItem.push({
        item,
        storeId: winner.storeId,
        storeLabel: winner.label,
        product: winner.cand.product,
        penalised: !!winner.cand.penalised,
        unit: deriveUnitPrice(winner.cand.product),
        lineTotal: line,
        byStore,
      });
    } else {
      perItem.push({ item, storeId: null, storeLabel: null, product: null, lineTotal: null, byStore });
    }
  }

  const storeTotals = [];
  for (const [id, res] of Object.entries(comparison.results)) {
    let total = 0;
    let missing = 0;
    for (const item of comparison.items) {
      const entry = res.items[item.raw];
      const cand = mode === 'unit' ? entry.matches[0] : entry.best;
      if (!cand) { missing++; continue; }
      total += cand.product.price * item.qty;
    }
    storeTotals.push({
      storeId: id,
      label: res.label,
      total,
      missing,
      complete: missing === 0,
    });
  }
  storeTotals.sort((a, b) => (a.missing - b.missing) || (a.total - b.total));

  return { perItem, mixedTotal, storeTotals };
}
