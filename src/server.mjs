/**
 * Local web server for the GUI.
 *
 * Serves the single-page app from ./web and exposes a small JSON API for
 * importing files and running comparisons.
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare, buildBasket } from './index.mjs';
import { buildPayload } from './report.mjs';
import { importFile, importText } from './import.mjs';
import { FoodstuffsSession } from './auth.mjs';
import { STORES } from './stores.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, '..', 'web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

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

/** Resolve a URL path to a file inside ./web, refusing to escape it. */
function safePath(urlPath) {
  const clean = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, '');
  const target = join(WEB, clean === '/' || clean === '\\' ? 'index.html' : clean);
  if (!target.startsWith(WEB)) return null;
  return target;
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
        const comparison = await compare(items.join('\n'), {
          storeIds: stores,
          storeName: body.storeName || null,
          rankBy: body.rankBy === 'unit' ? 'unit' : 'price',
          verbose: !!body.verbose,
        });
        const basket = buildBasket(comparison, body.rankBy === 'unit' ? 'unit' : 'price');
        return json(res, 200, buildPayload(comparison, basket));
      }

      if (path === '/api/stores' && req.method === 'GET') {
        const out = [];
        for (const [id, store] of Object.entries(STORES)) {
          if (store.family !== 'foodstuffs') continue;
          const session = new FoodstuffsSession(store);
          try {
            const creds = await session.ensure({});
            const list = await session.listStores(creds.token);
            out.push({
              id,
              chain: store.name,
              current: creds.storeName,
              stores: list.map((s) => ({ id: s.id, name: s.name })),
            });
          } catch (e) {
            out.push({ id, chain: store.name, current: null, stores: [], error: e.message });
          } finally {
            // Never leave a headless browser running behind a request.
            await session.close();
          }
        }
        return json(res, 200, { chains: out });
      }

      if (path.startsWith('/api/')) {
        return json(res, 404, { error: 'Unknown endpoint' });
      }

      // ------------------------------------------------------------- static
      const file = safePath(path);
      if (!file) { res.writeHead(403); return res.end('Forbidden'); }
      try {
        const content = await readFile(file);
        res.writeHead(200, {
          'content-type': MIME[extname(file)] || 'application/octet-stream',
          'cache-control': 'no-store',
        });
        res.end(content);
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not found');
      }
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
  const cmd = process.platform === 'darwin' ? 'open'
    : process.platform === 'win32' ? 'start'
      : 'xdg-open';
  try {
    spawn(cmd, [url], { stdio: 'ignore', detached: true }).unref();
  } catch {
    // Non-fatal: the URL is printed to the console anyway.
  }
}
