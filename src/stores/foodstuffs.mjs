/**
 * New World / PAK'nSAVE client.
 *
 * Both banners are served by the Foodstuffs "edge" API, an Algolia-backed
 * search proxy. Requests need the anonymous JWT that the website hands out
 * in the `fs-user-token` cookie (see auth.mjs).
 */
import { makeProduct } from '../product.mjs';
import { parseSize } from '../list.mjs';
import { FoodstuffsSession } from '../auth.mjs';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';

export class FoodstuffsClient {
  constructor(store, { browser = null, verbose = false } = {}) {
    this.store = store;
    this.verbose = verbose;
    this.session = new FoodstuffsSession(store, { browser, verbose });
  }

  async init(opts = {}) {
    const creds = await this.session.ensure(opts);
    if (!creds.storeId) {
      throw new Error(`No ${this.store.name} store selected. Choose a store or set your location.`);
    }
    this.storeId = creds.storeId;
    this.storeName = creds.storeName;
    if (this.verbose) {
      console.error(`  [${this.store.id}] store ${this.storeName} (${this.storeId})`);
    }
    return creds;
  }

  /**
   * Free-text / filtered search over the store's catalogue.
   *
   * @param {string} term
   * @param {{pages?:number, hitsPerPage?:number, filters?:string[]}} opts
   */
  async search(term, { pages = 2, hitsPerPage = 50, filters = null } = {}) {
    const out = [];
    let totalHits = 0;
    for (let page = 0; page < pages; page++) {
      const algoliaQuery = {
        attributesToHighlight: [],
        attributesToRetrieve: ['productID', 'Type', 'sponsored', 'category0NI', 'category1NI', 'category2NI'],
        facets: ['brand', 'onPromotion', 'productFacets', 'tobacco'],
        query: term,
        highlightPostTag: '__/ais-highlight__',
        highlightPreTag: '__ais-highlight__',
        hitsPerPage,
        maxValuesPerFacet: 100,
        page,
        analyticsTags: ['fs#WEB:desktop'],
      };
      if (filters && filters.length) {
        algoliaQuery.filters = `stores:${this.storeId} AND ${filters.map((f) => `(${f})`).join(' AND ')}`;
      }
      const body = {
        algoliaQuery,
        algoliaFacetQueries: [],
        storeId: this.storeId,
        hitsPerPage,
        page,
        searchQuery: term,
        sortOrder: 'NI_POPULARITY_ASC',
        tobaccoQuery: false,
        precisionMedia: {
          adDomain: 'CATEGORY_PAGE',
          adPositions: [3, 6, 9],
          publishImpressionEvent: false,
          disableAds: true,
        },
      };
      const res = await fetch(`${this.store.api}/v1/edge/search/paginated/products`, {
        method: 'POST',
        headers: await this.session.headers(),
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`${this.store.name} API ${res.status}: ${text.slice(0, 200)}`);
      }
      const data = await res.json();
      totalHits = data.totalHits ?? totalHits;
      for (const p of data.products || []) {
        const prod = this.#normalise(p);
        if (prod) out.push(prod);
      }
      if ((data.totalPages ?? 1) <= page + 1) break;
    }
    if (this.verbose) console.error(`  [${this.store.id}] "${term}" -> ${out.length} products (of ${totalHits})`);
    return out;
  }

  #normalise(p) {
    const sp = p.singlePrice || {};
    const cp = sp.comparativePrice || {};
    const price = sp.price != null ? sp.price / 100 : null;
    if (price == null) return null;
    const trees = p.categoryTrees || [];
    const level2 = [...new Set(trees.map((t) => t.level2).filter(Boolean))];
    const level1 = [...new Set(trees.map((t) => t.level1).filter(Boolean))];
    const level0 = [...new Set(trees.map((t) => t.level0).filter(Boolean))];
    // Only the deepest level is used for family matching, so that a product
    // filed under "Butter & Margarine > Margarine & Spreads" is not treated
    // as butter.
    const category = trees.length
      ? [trees[0].level0, trees[0].level1, trees[0].level2].filter(Boolean).join(' > ')
      : null;
    const availability = p.availability || [];
    const sizeText = (p.displayName || '').trim();
    return makeProduct({
      id: p.productId,
      brand: p.brand || '',
      name: p.name || '',
      title: `${(p.brand || '').trim()} ${(p.name || '').trim()}`.trim(),
      sizeText,
      size: parseSize(sizeText),
      price,
      unitPrice: cp.pricePerUnit != null ? cp.pricePerUnit / 100 : null,
      unitLabel: cp.measureDescription || null,
      available: availability.includes('ONLINE'),
      url: `https://www.${this.store.id === 'pns' ? 'paknsave' : 'newworld'}.co.nz/shop/product/${p.productId}`,
      category,
      categories: level2,
      storeId: this.storeId,
    });
  }
}
