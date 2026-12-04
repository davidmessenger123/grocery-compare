/**
 * Core comparison engine.
 */
import { parseList } from './list.mjs';
import { matchItem, multipackAlternatives, rankByUnitPrice } from './match.mjs';
import { deriveUnitPrice } from './product.mjs';
import { STORES, DEFAULT_STORE_IDS } from './stores.mjs';
import { WoolworthsClient } from './stores/woolworths.mjs';
import { FoodstuffsClient } from './stores/foodstuffs.mjs';
import { Browser } from './cdp.mjs';
import { join } from 'node:path';
import { cacheDir } from './auth.mjs';
import { CATEGORY_FACETS } from './match.mjs';

/**
 * @typedef {object} CompareOptions
 * @property {string[]} [storeIds]      which stores to query
 * @property {string}   [storeName]     pin a Foodstuffs store by name
 * @property {string}   [storeId]       pin a Foodstuffs store by id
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
    verbose = false,
    rankBy = 'price',
  } = opts;

  const items = parseList(input);
  if (!items.length) throw new Error('Shopping list is empty');

  const results = {};
  let browser = null;

  try {
    for (const id of storeIds) {
      const store = STORES[id];
      if (!store) throw new Error(`Unknown store "${id}". Known: ${Object.keys(STORES).join(', ')}`);

      let client;
      if (store.family === 'woolworths') {
        client = new WoolworthsClient({ verbose });
      } else {
        if (!browser) {
          browser = await new Browser({
            port: 9400 + Math.floor(Math.random() * 400),
            profileDir: join(cacheDir(), 'chrome-profile'),
          }).launch();
        }
        client = new FoodstuffsClient(store, { browser, verbose });
        await client.init({ storeName, storeId });
      }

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
    if (browser) await browser.close();
  }

  return { items, results, rankBy, generatedAt: new Date().toISOString() };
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
