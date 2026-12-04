/**
 * Local web server for the GUI.
 *
 * Serves the single-page app from ./web and exposes a small JSON API for
 * importing files and running comparisons.
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { extname, posix } from 'node:path';
import { readAsset } from './assets.mjs';
import { compare, buildBasket, STORE_ID_RE } from './index.mjs';
import { storeSummary, locateByIp, geocodePlace } from './location.mjs';
import { buildPayload } from './report.mjs';
import { importFile, importText } from './import.mjs';
import { FoodstuffsSession } from './auth.mjs';
import { STORES } from './stores.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

// Store lists change rarely; keep them for the life of the process (6 h max).
const STORE_TTL_MS = 6 * 60 * 60 * 1000;
let storeCache = null;

async function storeChains() {
  if (storeCache && Date.now() - storeCache.at < STORE_TTL_MS) return storeCache.chains;
  const chains = [];
  for (const [id, store] of Object.entries(STORES)) {
    if (store.family !== 'foodstuffs') continue;
    const session = new FoodstuffsSession(store);
    try {
      const creds = await session.ensure({});
      const list = (await session.listStores(creds.token)).map(storeSummary).filter((s) => s.online);
      chains.push({ id, chain: store.name, stores: list.sort((a, b) => a.name.localeCompare(b.name)) });
    } catch (e) {
      chains.push({ id, chain: store.name, stores: [], error: e.message });
    } finally {
      // Never leave a headless browser running behind a request.
      await session.close();
    }
  }
  if (chains.every((c) => c.stores.length)) storeCache = { at: Date.now(), chains };
  return chains;
}

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  res.end(text);
}

async function readBody(req, limit = 32 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Map a URL path to an asset name inside web/, refusing to escape it. */
function webAsset(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.includes('\\') || p.includes('\0')) return null;
  const clean = posix.normalize(p === '/' ? '/index.html' : p);
  if (!clean.startsWith('/') || clean.split('/').includes('..')) return null;
  return `web${clean}`;
}

export function createApp() {
  return createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const path = url.pathname;

    try {
      // ---------------------------------------------------------------- API
      if (path === '/api/import' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8'));
        const filename = body.filename || '';
        const buffer = Buffer.from(body.content || '', 'base64');

        let result;
        if (body.kind === 'text') {
          result = importText(buffer.toString('utf8'));
        } else {
          result = importFile(buffer, filename);
        }
        return json(res, 200, {
          format: result.format,
          headers: result.headers,
          items: result.items.map((i) => ({ raw: i.raw, name: i.name, qty: i.qty, size: i.size })),
          skipped: result.skipped,
        });
      }

      if (path === '/api/compare' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8'));
        const items = Array.isArray(body.items) ? body.items : [];
        if (!items.length) return json(res, 400, { error: 'No items to compare.' });

        const stores = (body.stores && body.stores.length ? body.stores : Object.keys(STORES))
          .filter((s) => STORES[s]);
        // Store ids per chain, e.g. { pns: '…', nw: '…' }; only UUIDs are accepted.
        const storeIdByChain = {};
        for (const [chain, sid] of Object.entries(body.storeIds || {})) {
          if (STORES[chain] && typeof sid === 'string' && STORE_ID_RE.test(sid)) storeIdByChain[chain] = sid;
        }
        const near = body.near && Number.isFinite(body.near.lat) && Number.isFinite(body.near.lon)
          ? { lat: body.near.lat, lon: body.near.lon, label: String(body.near.label || 'your location').slice(0, 80) }
          : null;
        const comparison = await compare(items.join('\n'), {
          storeIds: stores,
          storeIdByChain,
          near,
          storeName: body.storeName || null,
          rankBy: body.rankBy === 'unit' ? 'unit' : 'price',
          verbose: !!body.verbose,
        });
        const basket = buildBasket(comparison, body.rankBy === 'unit' ? 'unit' : 'price');
        return json(res, 200, { ...buildPayload(comparison, basket), notices: comparison.notices || [] });
      }

      if (path === '/api/stores' && req.method === 'GET') {
        return json(res, 200, { chains: await storeChains() });
      }

      // Approximate location from the internet connection.
      if (path === '/api/locate' && req.method === 'GET') {
        try {
          return json(res, 200, await locateByIp());
        } catch (e) {
          return json(res, 502, { error: e.message });
        }
      }

      // Look up a place the user typed (suburb, town, postcode).
      if (path === '/api/geocode' && req.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
        if (!q) return json(res, 400, { error: 'Type a suburb, town or postcode.' });
        try {
          return json(res, 200, { results: await geocodePlace(q) });
        } catch (e) {
          return json(res, 502, { error: `Could not look up "${q}": ${e.message}` });
        }
      }

      if (path.startsWith('/api/')) {
        return json(res, 404, { error: 'Unknown endpoint' });
      }

      // ------------------------------------------------------------- static
      const name = webAsset(path);
      if (!name) { res.writeHead(403); return res.end('Forbidden'); }
      const content = readAsset(name);
      if (!content) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        return res.end('Not found');
      }
      res.writeHead(200, {
        'content-type': MIME[extname(name)] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(content);
    } catch (err) {
      json(res, 500, { error: err.message });
    }
  });
}

/**
 * Start the GUI server.
 *
 * @param {{port?:number, host?:string, open?:boolean}} opts
 */
export async function startServer({ port = 4173, host = '127.0.0.1', open = true } = {}) {
  const server = createApp();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const actual = server.address().port;
  const url = `http://${host}:${actual}`;
  if (open) openBrowser(url);
  return { server, url, port: actual };
}

/** Try to open a URL in the user's default browser. */
export function openBrowser(url) {
  // "start" is a cmd.exe builtin, not a program, so Windows uses
  // url.dll's protocol handler, which needs no shell quoting.
  const [cmd, args] = process.platform === 'win32'
    ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    // Spawn failures arrive as an event. Non-fatal: the URL is printed anyway.
    child.on('error', () => {});
    child.unref();
  } catch {
    // As above.
  }
}
