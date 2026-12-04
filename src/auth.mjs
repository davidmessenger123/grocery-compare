/**
 * Authentication for the Foodstuffs edge API (New World + PAK'nSAVE).
 *
 * The API is gated by an anonymous JWT that the website issues in the
 * `fs-user-token` cookie. Direct HTTP requests to the site are behind
 * Cloudflare, so we use a real headless browser to collect the cookie and
 * cache it on disk until it expires.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { Browser } from './cdp.mjs';

const TOKEN_COOKIE = 'fs-user-token';
const STORE_COOKIE = 'eCom_STORE_ID';
const STORE_COOKIE_V2 = 'STORE_ID_V2';

export function cacheDir() {
  if (process.env.GROCERY_COMPARE_CACHE) return process.env.GROCERY_COMPARE_CACHE;
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
    return join(base, 'grocery-compare', 'Cache');
  }
  const base = process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
  return join(base, 'grocery-compare');
}

function decodeJwtExp(token) {
  try {
    const payload = token.split('.')[1];
    const json = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof json.exp === 'number' ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

function decodeJwt(token) {
  try {
    const payload = token.split('.')[1];
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

/**
 * A session holds credentials for one or more Foodstuffs banners.
 */
export class FoodstuffsSession {
  constructor(store, { browser = null, verbose = false } = {}) {
    this.store = store;
    this.browser = browser;
    this.verbose = verbose;
    this.tokens = new Map(); // banner -> { token, storeId, expiresAt }
  }

  _cachePath(banner) {
    return join(cacheDir(), `${banner}.json`);
  }

  async _readCache(banner) {
    const p = this._cachePath(banner);
    if (!existsSync(p)) return null;
    try {
      const data = JSON.parse(await readFile(p, 'utf8'));
      if (!data.token) return null;
      const exp = decodeJwtExp(data.token);
      if (exp && exp - Date.now() < 60_000) return null; // expired / about to expire
      return data;
    } catch {
      return null;
    }
  }

  async _writeCache(banner, data) {
    const dir = cacheDir();
    await mkdir(dir, { recursive: true });
    await writeFile(this._cachePath(banner), JSON.stringify(data, null, 2));
  }

  /**
   * Resolve credentials for a banner, refreshing the cached token if needed.
   *
   * @param {object} opts
   * @param {string} [opts.storeId]   pin a specific store id
   * @param {string} [opts.storeName] pin a store by (partial) name
   */
  async ensure({ storeId, storeName } = {}) {
    const banner = this.store.banner;
    let cached = await this._readCache(banner);

    if (!cached) {
      const fresh = await this._fetchFromBrowser({});
      cached = {
        token: fresh.token,
        expiresAt: fresh.expiresAt,
        geoStoreId: fresh.storeId,
        geoStoreName: fresh.storeName,
      };
      await this._writeCache(banner, cached);
    }

    // The token is not store-scoped, so a pinned store can be applied on top
    // of a cached token without paying for another browser start. A pinned
    // store never replaces the remembered default.
    let finalStoreId = cached.geoStoreId;
    let finalStoreName = cached.geoStoreName;

    if (storeName) {
      const list = await this.listStores(cached.token);
      const hit = list.find((s) => s.name.toLowerCase().includes(storeName.toLowerCase()));
      if (!hit) {
        throw new Error(
          `No ${this.store.name} store matches "${storeName}". ` +
          `Available: ${list.slice(0, 20).map((s) => s.name).join(', ') || '(none returned)'}`,
        );
      }
      finalStoreId = hit.id;
      finalStoreName = hit.name;
    } else if (storeId) {
      finalStoreId = storeId;
      const list = await this.listStores(cached.token, storeId);
      finalStoreName = list.find((s) => s.id === storeId)?.name || finalStoreName;
    }

    const session = { ...cached, storeId: finalStoreId, storeName: finalStoreName };
    this.tokens.set(banner, session);
    return session;
  }

  async _fetchFromBrowser({ storeId, storeName }) {
    const browser = this.browser || (await new Browser({
      port: 9400 + Math.floor(Math.random() * 400),
      profileDir: join(cacheDir(), 'chrome-profile'),
      verbose: this.verbose,
    }).launch());
    this.browser = browser;

    // If the user asked for a specific store id, pin it via cookie before the
    // site issues its token.
    if (storeId) {
      await this._pinStore(browser, storeId);
    }

    await browser.navigate(this.store.website, { waitMs: 9000 });
    const token = await this._readToken(browser);
    let resolvedStoreId = storeId || (await this._readStoreId(browser));
    let resolvedStoreName = null;

    // Resolving a store by name needs the token, so it happens after we have one.
    if (storeName) {
      const list = await this.listStores(token);
      const hit = list.find((s) => s.name.toLowerCase().includes(storeName.toLowerCase()));
      if (!hit) {
        throw new Error(
          `No ${this.store.name} store matches "${storeName}". ` +
          `Available: ${list.slice(0, 20).map((s) => s.name).join(', ') || '(none returned)'}`,
        );
      }
      resolvedStoreId = hit.id;
      resolvedStoreName = hit.name;
    }

    if (resolvedStoreId) {
      const list = await this.listStores(token, resolvedStoreId);
      resolvedStoreName = list.find((s) => s.id === resolvedStoreId)?.name || resolvedStoreName;
    }

    const exp = decodeJwtExp(token);
    return {
      token,
      storeId: resolvedStoreId,
      storeName: resolvedStoreName || '(unknown)',
      expiresAt: exp,
    };
  }

  async _pinStore(browser, storeId) {
    const host = this.store.website.replace(/^https?:\/\//, '');
    await browser.setCookie(STORE_COOKIE, storeId, host);
    await browser.setCookie(STORE_COOKIE_V2, `${storeId}|False`, host);
  }

  async _readToken(browser) {
    const cookies = await browser.cookies();
    const host = this.store.website.replace(/^https?:\/\//, '');
    const find = (n) => cookies.find((c) => c.name === n && (c.domain === host || c.domain === `.${host}`));
    const tokenCookie = find(TOKEN_COOKIE);
    if (!tokenCookie) {
      throw new Error(
        `Could not obtain a session token from ${this.store.website}. ` +
        'The site may have changed, or the request was blocked by Cloudflare.',
      );
    }
    return decodeURIComponent(tokenCookie.value);
  }

  async _readStoreId(browser) {
    const cookies = await browser.cookies();
    const host = this.store.website.replace(/^https?:\/\//, '');
    const c = cookies.find((x) => x.name === STORE_COOKIE && (x.domain === host || x.domain === `.${host}`));
    return c ? decodeURIComponent(c.value) : '';
  }

  /** Fetch the list of stores the chain serves. */
  async listStores(token, storeId) {
    const bearer = token || this.tokens.get(this.store.banner)?.token;
    const res = await fetch(`${this.store.api}/v1/edge/store`, {
      headers: {
        accept: 'application/json',
        'user-agent': 'Mozilla/5.0',
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        referer: this.store.website,
        origin: this.store.website.replace(/\/$/, ''),
      },
    });
    if (!res.ok) return [];
    let data;
    try { data = await res.json(); } catch { return []; }
    const stores = Array.isArray(data) ? data : data.stores || [];
    if (storeId) {
      const only = stores.find((s) => s.id === storeId);
      if (only) return [only];
    }
    return stores;
  }

  /** Authorization headers for an API call. */
  async headers() {
    const creds = this.tokens.get(this.store.banner);
    if (!creds) throw new Error('Session not initialised; call ensure() first.');
    return {
      'content-type': 'application/json',
      accept: 'application/json',
      authorization: `Bearer ${creds.token}`,
      referer: this.store.website,
      origin: this.store.website.replace(/\/$/, ''),
      'user-agent': 'Mozilla/5.0',
    };
  }

  /** Close the browser this session started, if any. */
  async close() {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }

  get storeId() {
    return this.tokens.get(this.store.banner)?.storeId;
  }

  get storeName() {
    return this.tokens.get(this.store.banner)?.storeName;
  }
}
