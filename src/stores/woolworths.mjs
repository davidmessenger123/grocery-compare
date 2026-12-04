/**
 * Woolworths NZ client.
 *
 * The public site reads its catalogue through a GraphQL proxy at
 * /api/graphql?op-name=ProductSearch. No authentication is required.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeProduct } from '../product.mjs';
import { parseSize } from '../list.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const QUERY = await readFile(join(HERE, 'ww-query.graphql'), 'utf8');

const ENDPOINT = 'https://www.woolworths.co.nz/api/graphql?op-name=ProductSearch';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';

export class WoolworthsClient {
  constructor({ verbose = false } = {}) {
    this.verbose = verbose;
    this.store = {
      id: 'ww',
      name: 'Woolworths',
      website: 'https://www.woolworths.co.nz',
    };
  }

  async #run(variables) {
    const body = {
      operationName: 'ProductSearch',
      variables,
      extensions: { clientLibrary: { name: '@apollo/client', version: '4.2.12' } },
      query: QUERY,
    };
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        referer: 'https://www.woolworths.co.nz/',
        origin: 'https://www.woolworths.co.nz',
        'user-agent': UA,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Woolworths API ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = await res.json();
    if (json.errors?.length) throw new Error(`Woolworths API error: ${json.errors[0].message}`);
    return json.data.My.products;
  }

  /**
   * Keyword search across the whole catalogue.
   *
   * @param {string} term
   * @param {{pages?:number, pageSize?:number}} opts
   */
  async search(term, { pages = 2, pageSize = 60 } = {}) {
    const out = [];
    let totalCount = 0;
    for (let page = 0; page < pages; page++) {
      const keyword = {
        pageIndex: page,
        pageSize,
        facetFilters: [],
        staticFilters: [],
        value: term,
        sortBy: 'RELEVANCE',
      };
      const p = await this.#run({
        searchInput: { byKeyword: keyword },
        baselineSearchInput: { byKeyword: { pageIndex: page, pageSize, value: term, sortBy: 'RELEVANCE' } },
        skipBaseline: true,
      });
      totalCount = p.totalCount ?? totalCount;
      for (const r of p.results || []) {
        const prod = this.#normalise(r);
        if (prod) out.push(prod);
      }
      if ((p.totalPages ?? 1) <= page + 1) break;
    }
    if (this.verbose) console.error(`  [ww] "${term}" -> ${out.length} products (of ${totalCount})`);
    return out;
  }

  /** Search within a category key (e.g. "9-23C8EF66"). */
  async searchCategory(categoryKey, { pages = 2, pageSize = 60 } = {}) {
    const out = [];
    for (let page = 0; page < pages; page++) {
      const cat = { pageIndex: page, pageSize, facetFilters: [], staticFilters: [], value: categoryKey, sortBy: 'RELEVANCE' };
      const p = await this.#run({
        searchInput: { byCategoryKey: cat },
        baselineSearchInput: { byCategoryKey: { pageIndex: page, pageSize, value: categoryKey, sortBy: 'RELEVANCE' } },
        skipBaseline: true,
      });
      for (const r of p.results || []) {
        const prod = this.#normalise(r);
        if (prod) out.push(prod);
      }
      if ((p.totalPages ?? 1) <= page + 1) break;
    }
    return out;
  }

  #normalise(r) {
    if (!r?.productName) return null;
    const title = r.productName;
    const { sizeText, name } = splitTitle(title);
    const variant = r.variants?.[0];
    const vp = variant?.variantPrice || {};
    const price = vp.sellingPrice ?? null;
    if (price == null) return null;
    return makeProduct({
      id: r.sku,
      brand: r.brand || '',
      name,
      title,
      sizeText,
      size: parseSize(sizeText),
      price,
      unitPrice: vp.cupPrice ?? null,
      unitLabel: vp.cupUnit ?? null,
      wasPrice: vp.wasPrice ?? null,
      isClub: !!vp.isClubPrice,
      available: variant?.availabilityStatus === 'IN_STOCK',
      url: `https://www.woolworths.co.nz/shop/product-details/${r.sku}/${r.slug}`,
      category: r.categoryHierarchyNames?.lvl3?.join(' > ') || null,
      categories: r.categoryHierarchyNames?.lvl3 || [],
    });
  }
}

/**
 * Split a Woolworths product title into its name and its pack size.
 *
 * "Woodland Eggs Free Range Size 7 6 Pack" -> name "Woodland Eggs Free Range Size 7", size "6pk"
 * "Pams Pure Plain Flour 1.5kg"          -> name "Pams Pure Plain Flour", size "1.5kg"
 */
export function splitTitle(title) {
  const weight = title.match(/\b(\d+(?:\.\d+)?\s?(?:kg|g|mg|L|ml))\b/);
  if (weight) {
    const sizeText = weight[1].replace(/\s+/g, '');
    const name = title.replace(weight[0], '').replace(/\s+/g, ' ').trim();
    return { sizeText, name };
  }
  const pack = title.match(/\b(\d+)\s*Pack\b/i) || title.match(/\b(Dozen)\b/i);
  if (pack) {
    const sizeText = /^\d+$/.test(pack[1]) ? `${pack[1]}pk` : '12pk';
    const name = title.replace(pack[0], '').replace(/\s+/g, ' ').trim();
    return { sizeText, name };
  }
  return { sizeText: '', name: title.replace(/\s+/g, ' ').trim() };
}
