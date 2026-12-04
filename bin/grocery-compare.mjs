#!/usr/bin/env node
/**
 * grocery-compare — compare NZ grocery prices and build the cheapest basket.
 *
 *   grocery-compare -f list.txt
 *   grocery-compare "3L milk" "500g butter"
 *   grocery-compare -f list.txt --stores pns,nw --markdown
 */
import { readFile } from 'node:fs/promises';
import { fstatSync } from 'node:fs';
import { startServer, openBrowser } from '../src/server.mjs';
import { compare, buildBasket } from '../src/index.mjs';
import { renderText, renderMarkdown, renderJson } from '../src/report.mjs';
import { STORE_IDS } from '../src/stores.mjs';

const USAGE = `
grocery-compare — compare Woolworths NZ, New World and PAK'nSAVE prices

Usage:
  grocery-compare [options] [item ...]

Options:
  -f, --file <path>       read the shopping list from a file ("-" for stdin)
      --gui               start the browser GUI (the default when run with no list)
      --port <n>          port for the GUI (default 4173)
      --no-open           with --gui, do not open a browser window
      --stores <ids>      comma-separated stores: pns, nw, ww  (default: all)
      --store <name>      pin a Foodstuffs store by name (e.g. "Lower Hutt")
      --by <price|unit>   rank by absolute price (default) or unit price
      --format <fmt>      text (default), markdown, json
  -v, --verbose           show scraping progress
  -h, --help              show this help

Examples:
  grocery-compare -f examples/shopping-list.txt
  grocery-compare --stores pns --format json "1kg sugar" "3L milk"
`.trim();

function parseArgs(argv) {
  const opts = {
    file: null, items: [], stores: null, storeName: null,
    by: 'price', format: 'text', verbose: false,
  };
  const value = (flag, i) => {
    const v = argv[i];
    if (v === undefined || (v.startsWith('-') && v !== '-')) {
      throw new Error(`${flag} needs a value`);
    }
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '-h': case '--help': opts.help = true; break;
      case '-v': case '--verbose': opts.verbose = true; break;
      case '--gui': opts.gui = true; break;
      case '--port': {
        opts.port = Number(value(a, ++i));
        if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) {
          throw new Error('--port must be an integer between 1 and 65535');
        }
        break;
      }
      case '--no-open': opts.noOpen = true; break;
      case '-f': case '--file': opts.file = value(a, ++i); break;
      case '--stores': opts.stores = value(a, ++i).split(',').map((s) => s.trim()).filter(Boolean); break;
      case '--store': opts.storeName = value(a, ++i); break;
      case '--by': opts.by = value(a, ++i); break;
      case '--format': opts.format = value(a, ++i); break;
      default:
        if (a.startsWith('-')) throw new Error(`Unknown option: ${a}`);
        opts.items.push(a);
    }
  }
  if (opts.stores) {
    for (const s of opts.stores) {
      if (!STORE_IDS.includes(s)) {
        throw new Error(`Unknown store "${s}". Known: ${STORE_IDS.join(', ')}`);
      }
    }
  }
  if (!['price', 'unit'].includes(opts.by)) throw new Error('--by must be "price" or "unit"');
  if (!['text', 'markdown', 'json'].includes(opts.format)) {
    throw new Error('--format must be text, markdown or json');
  }
  return opts;
}

async function readInput(opts) {
  if (opts.file) {
    if (opts.file === '-') return readFile(0, 'utf8');
    return readFile(opts.file, 'utf8');
  }
  if (opts.items.length) return opts.items.join('\n');
  throw new Error('Nothing to compare. Pass a shopping list with -f <file> or as arguments.');
}

/** True when stdin is a pipe or a file, i.e. something was fed to the program. */
function stdinHasData() {
  try {
    const st = fstatSync(0);
    return st.isFIFO() || st.isFile();
  } catch {
    return false;
  }
}

/** True when a grocery-compare GUI is already answering on the port. */
async function isOurServer(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/unknown`, { signal: AbortSignal.timeout(2000) });
    const body = await res.json();
    return res.status === 404 && body.error === 'Unknown endpoint';
  } catch {
    return false;
  }
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`error: ${e.message}\n`);
    console.error(USAGE);
    process.exit(2);
  }
  if (opts.help) { console.log(USAGE); return; }

  // Started with no shopping list, e.g. from a terminal or by double-clicking
  // it in a file manager (which gives no terminal at all): open the GUI.
  // Piped or redirected input still gets the usual CLI error, so scripts
  // never start a server by accident.
  if (!opts.file && !opts.items.length && !stdinHasData()) opts.gui = true;

  if (opts.gui) {
    const port = opts.port || 4173;
    let url;
    try {
      ({ url } = await startServer({ port, open: !opts.noOpen }));
    } catch (err) {
      // Already running (e.g. launched twice): reuse it instead of failing.
      if (err.code === 'EADDRINUSE' && (await isOurServer(port))) {
        url = `http://127.0.0.1:${port}`;
        if (!opts.noOpen) openBrowser(url);
        console.log(`grocery-compare GUI is already running at ${url}`);
        return;
      }
      if (err.code === 'EADDRINUSE') {
        throw new Error(`Port ${port} is in use by another program. Try --port ${port + 1}.`);
      }
      throw err;
    }
    console.log(`grocery-compare GUI running at ${url}`);
    console.log('Press Ctrl+C (or close this window) to stop.');
    return;
  }

  const input = await readInput(opts);
  if (opts.verbose) console.error('Scraping prices…');

  const comparison = await compare(input, {
    storeIds: opts.stores || undefined,
    storeName: opts.storeName,
    rankBy: opts.by,
    verbose: opts.verbose,
  });
  const basket = buildBasket(comparison, opts.by);

  if (opts.format === 'json') console.log(renderJson(comparison, basket));
  else if (opts.format === 'markdown') console.log(renderMarkdown(comparison, basket));
  else console.log(renderText(comparison, basket));
}

main().catch((e) => {
  console.error(`error: ${e.message}`);
  if (process.env.DEBUG) console.error(e.stack);
  process.exit(1);
});
