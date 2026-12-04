#!/usr/bin/env node
/**
 * grocery-compare — compare NZ grocery prices and build the cheapest basket.
 *
 *   grocery-compare -f list.txt
 *   grocery-compare "3L milk" "500g butter"
 *   grocery-compare -f list.txt --stores pns,nw --markdown
 */
import { readFile } from 'node:fs/promises';
import { startServer } from '../src/server.mjs';
import { compare, buildBasket } from '../src/index.mjs';
import { renderText, renderMarkdown, renderJson } from '../src/report.mjs';
import { STORE_IDS } from '../src/stores.mjs';

const USAGE = `
grocery-compare — compare Woolworths NZ, New World and PAK'nSAVE prices

Usage:
  grocery-compare [options] [item ...]

Options:
  -f, --file <path>       read the shopping list from a file ("-" for stdin)
      --gui               start the browser GUI instead of printing a report
      --port <n>          port for the GUI (default 4173)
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
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '-h': case '--help': opts.help = true; break;
      case '-v': case '--verbose': opts.verbose = true; break;
      case '--gui': opts.gui = true; break;
      case '--port': opts.port = Number(argv[++i]); break;
      case '--no-open': opts.noOpen = true; break;
      case '-f': case '--file': opts.file = argv[++i]; break;
      case '--stores': opts.stores = argv[++i].split(',').map((s) => s.trim()).filter(Boolean); break;
      case '--store': opts.storeName = argv[++i]; break;
      case '--by': opts.by = argv[++i]; break;
      case '--format': opts.format = argv[++i]; break;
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

  if (opts.gui) {
    const { url } = await startServer({ port: opts.port || 4173, open: !opts.noOpen });
    console.log(`grocery-compare GUI running at ${url}`);
    console.log('Press Ctrl+C to stop.');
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
