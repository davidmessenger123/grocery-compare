# grocery-compare

Compare NZ grocery prices across **Woolworths**, **New World** and **PAK'nSAVE**, and
build the cheapest basket for a shopping list.

Give it a list of items; it scrapes all three stores, matches your requested pack
sizes against the live catalogues, and tells you which product is cheapest, where,
and what the whole basket costs.

```
$ grocery-compare -f examples/shopping-list.txt

CHEAPEST PER ITEM
──────────────────────────────────────────────────────────────────────────────
3L Milk                   $6.97  PAK'nSAVE       Pams Value Standard Milk 3l
6 Eggs                    $4.69  PAK'nSAVE       Woodland Free Range Grade 6 Eggs 6pk
500g Butter               $6.49  PAK'nSAVE       Burtfield's & Co Salted Butter 500g
Cocoa Powder              $6.29  PAK'nSAVE       Pams Cocoa Powder 250g
1kg Sugar                 $1.99  PAK'nSAVE       Pams Raw Sugar 1kg
1kg Flour                 $5.39  PAK'nSAVE       Urja Besan Chickpea Flour 1kg
```

## Requirements

- **A Chromium-based browser**: Chrome, Chromium, Edge or Brave. It is needed
  for the one step that uses a real browser (see [Authentication](#authentication)).
  Windows already has Edge. Set `CHROME_PATH` if yours is somewhere unusual.
- The GUI opens in whatever browser you already use.

The downloadable executables include their own Node.js runtime. Running from
source needs **Node.js 22 or newer**. There are no runtime npm dependencies.

## Install

Download the executable for your system from the
[Releases page](https://github.com/davidmessenger123/grocery-compare/releases):

| System | File |
| --- | --- |
| Linux (x86-64) | `grocery-compare-linux-x64` |
| Linux (ARM64, e.g. Raspberry Pi 4/5) | `grocery-compare-linux-arm64` |
| Windows 10/11 (x64) | `grocery-compare-win-x64.exe` |

`SHA256SUMS` lists each file's checksum.

**Linux** (any distribution with glibc 2.28 or newer, which covers current
Debian, Ubuntu, Fedora, Arch, openSUSE and their derivatives; Alpine and other
musl-based distributions are not supported):

```bash
install -m 755 grocery-compare-linux-x64 ~/.local/bin/grocery-compare
grocery-compare --help
```

**Windows**: rename the file to `grocery-compare.exe` and either double-click it
(this opens the GUI) or run it from PowerShell. The executable is not
code-signed, so SmartScreen may warn the first time; choose *More info* →
*Run anyway*.

Running `grocery-compare` with no shopping list from a terminal, or
double-clicking it, opens the GUI.

### From source

```bash
cd grocery-compare
npm link          # optional: puts `grocery-compare` and `grocery-compare-gui` on your PATH
node bin/grocery-compare.mjs -f examples/shopping-list.txt
```

### Building the executables

```bash
npm ci
npm run build                 # all targets, into dist/
npm run build -- win-x64      # or just some: linux-x64, linux-arm64, win-x64
```

The build bundles the CLI with esbuild and embeds it and the `web/` files in
official Node.js binaries ([single executable applications](https://nodejs.org/api/single-executable-applications.html)).
All targets build on any OS. The Node binaries are downloaded once into `.cache/`
and checked against nodejs.org's published SHA-256 sums. Pushing a `v*` tag
runs the same build in GitHub Actions and publishes a release.

## Usage

```
grocery-compare [options] [item ...]

  -f, --file <path>       read the shopping list from a file ("-" for stdin)
      --stores <ids>      comma-separated stores: pns, nw, ww  (default: all)
      --store <name>      pin a Foodstuffs store by name (e.g. "Lower Hutt")
      --by <price|unit>   rank by absolute price (default) or unit price
      --format <fmt>      text (default), markdown, json
  -v, --verbose           show scraping progress
  -h, --help              show this help
```

Examples:

```bash
# From a file
grocery-compare -f shopping-list.txt

# From arguments
grocery-compare "3L milk" "500g butter" "1kg sugar"

# From stdin
cat list.txt | grocery-compare -f -

# Only one chain, and pin the store
grocery-compare --stores pns --store "Lower Hutt" -f list.txt

# Machine-readable
grocery-compare -f list.txt --format json | jq '.storeTotals'
```

## Omarchy menu

A menu entry is installed at **Grocery Compare** in the Omarchy launcher
(`Super` → *Grocery Compare*):

| Entry | What it does |
| --- | --- |
| **Open in Browser** | Starts the local server and opens the GUI |
| **Report in Terminal** | Prints the comparison for the saved list |
| **Edit Shopping List** | Opens the saved list in your editor |

It is configured in `~/.config/omarchy/extensions/omarchy-menu.jsonc` and
hot-reloads on save.

The entries call two scripts in `~/.local/bin`:

- `grocery-compare-menu` — starts the server detached (so it survives the menu
  closing) and opens the browser. If the server is already running it reuses it.
- `grocery-compare-terminal` — runs the CLI against
  `~/.config/grocery-compare/shopping-list.txt`.

The CLI itself is symlinked into `~/.local/bin` as `grocery-compare` and
`grocery-compare-gui`, so it works from any shell.

## The GUI

```bash
grocery-compare-gui          # or: grocery-compare --gui
```

Starts a local server and opens the app in your browser (`http://127.0.0.1:4173`).
Use `--port <n>` to move it, or `--no-open` to just print the URL.

The GUI has:

- **A drop zone** — drag in a spreadsheet or text file, or click to browse.
- **An editable shopping list** — add and remove items, paste a list, load the example.
- **Store and ranking controls** — pick which chains to compare, pin a store, and
  switch between total-price and unit-price ranking.
- **Results** — summary cards, a price table with an *Options* expander showing
  every matching product at every store, and the notes about alternatives.
- **Export** — Markdown, JSON, CSV or copy to clipboard.

It is a plain HTML/CSS/JS page with no framework and no CDN, so it works offline
and there is nothing to build.

## Importing files

Drag a file onto the drop zone, or use it from the command line:

```bash
# Convert a spreadsheet into a plain list
node -e "import('./src/import.mjs').then(async m=>{
  const fs=await import('node:fs');
  const r=m.importFile(fs.readFileSync('shopping.xlsx'),'shopping.xlsx');
  console.log(r.items.map(i=>i.raw).join('\n'));
})"
```

| Format | How it is read |
| --- | --- |
| `.xlsx` | The workbook's first sheet, parsed directly (zip + XML, via `node:zlib`) |
| `.csv` | Delimiter auto-detected (`,` `;` tab `\|`), RFC 4180 quoting |
| `.tsv` | As above |
| `.txt` | One item per line; `#` starts a comment |
| `.xls` | Not supported — save as `.xlsx` or `.csv` |

**Columns.** If the first row has headers, the column named something like
*Item*, *Product* or *Description* becomes the item, and *Quantity*, *Qty* or
*Count* becomes the quantity. Without headers the first column is used.

```
Item,Quantity,Notes        3L Milk,2,tiptoe
3L Milk,2,tiptoe     ->     6 Eggs,1,
6 Eggs,1,                  500g Butter,3,
500g Butter,3,
```

becomes `3L Milk x2`, `6 Eggs`, `500g Butter x3`.

Comment rows and `Total` rows are skipped, and the GUI tells you how many rows
it skipped.

## Writing a shopping list

One item per line. A leading size sets the pack size; everything after it is the
product name.

| Line | Parsed as |
| --- | --- |
| `3L Milk` | name `Milk`, size 3 litres |
| `6 Eggs` | name `Eggs`, size a 6-pack |
| `500g Butter` | name `Butter`, size 500 g |
| `1kg Sugar` | name `Sugar`, size 1000 g |
| `Cocoa Powder` | name `Cocoa Powder`, no size (any pack size) |
| `500g Butter x2` | buy two |

Lines starting with `#` are comments. Blank lines are ignored.

If no size is given, the cheapest product in that family wins. If a size is given
and no store stocks it, the report says so and points at the nearest alternative.

## What the output contains

- **Cheapest per item** — the winning store, product and price for each line.
- **Basket totals** — the mixed basket (cheapest of each item, from any store) plus
  the cost of buying everything from one store, flagging items a store does not have.
- **Price grid** — every store's cheapest matching product for every item.
- **Notes** — other options in the same pack size, multipacks that work out cheaper
  per unit, specialist-only pack sizes, and cheaper lookalikes that were excluded
  because they are a different product (spreads for butter, chocolate milk for milk).

### `--by unit`

Ranks by unit price instead of total price. Useful for comparing a 250 g tin against
a 1 kg bag, or for picking the best value rather than the lowest ticket.

## How it works

Each chain is queried through the same API its own website uses, so the prices are
the real live online prices, not a scraped approximation.

| Store | Backend | Auth |
| --- | --- | --- |
| Woolworths | GraphQL proxy at `/api/graphql?op-name=ProductSearch` | none needed |
| New World | Foodstuffs edge API (`api-prod.newworld.co.nz`) | anonymous JWT |
| PAK'nSAVE | Foodstuffs edge API (`api-prod.paknsave.co.nz`) | anonymous JWT |

For each list item the tool:

1. Queries the shop's own category (Foodstuffs) or a keyword search (Woolworths),
   paging through the results.
2. Filters to products that are actually available for online purchase.
3. Matches the requested pack size, rejecting near-misses (a 250 g tin for a 500 g
   request, a 12-pack for a 6-pack request).
4. Requires the product name to contain the requested words.
5. Rejects different products that share a word — spreads for butter, chocolate milk
   for milk, chocolate chips for cocoa powder, nut butter for butter.
6. Ranks what is left by price (or unit price).

The rules live in `src/match.mjs` — `HARD_EXCLUSIONS`, `SOFT_PENALTIES`,
`SPECIALTY`, `CATEGORY_HINTS` and `CATEGORY_FACETS`. Adding a new food type is a
matter of adding a few words to those tables.

## Authentication

The Foodstuffs API requires an anonymous JWT, which the website issues in the
`fs-user-token` cookie. The site sits behind Cloudflare, so plain HTTP requests are
challenged — the tool therefore starts a headless browser once, reads the cookie,
and caches it until it expires (about an hour). Later runs reuse the cache and
start instantly. The cache lives in `~/.cache/grocery-compare/` on Linux
(`$XDG_CACHE_HOME` is honoured) and `%LOCALAPPDATA%\grocery-compare\Cache` on
Windows. Set `GROCERY_COMPARE_CACHE` to use another directory.

The tool looks for Chrome, Chromium, Edge and Brave in their usual install
locations and on your `PATH`. To use a specific browser, set `CHROME_PATH`:

```bash
CHROME_PATH=/usr/bin/chromium grocery-compare -f list.txt
```

```powershell
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
grocery-compare -f list.txt
```

### Choosing a store

New World and PAK'nSAVE pick a store from the request location, and the report
names the store it used. To pin a different one:

```bash
grocery-compare --store "Wellington" -f list.txt
```

Woolworths currently serves national pricing when no store is selected.

## Limitations

- Woolworths shows national prices; other stores show one specific store's prices.
- The Foodstuffs API only lists what that store stocks, so an item missing at one
  chain may simply not be carried there.
- Prices are online prices and move during the day; a promotion may expire.
- "Cheapest" is by ticket price by default. Unit-price ranking is `--by unit`.

## Layout

```
bin/grocery-compare.mjs   CLI entry point
bin/grocery-compare-gui.mjs  GUI launcher
web/index.html            the GUI (no framework, no build step)
web/app.js                GUI logic
web/styles.css            GUI styles
src/list.mjs              shopping-list and pack-size parsing
src/import.mjs            csv / tsv / xlsx / text import
src/server.mjs            local web server + JSON API
src/match.mjs             matching rules (size, keywords, categories, variants)
src/product.mjs           normalised product shape and unit prices
src/index.mjs             the comparison engine
src/report.mjs            text / markdown / json rendering
src/auth.mjs              token acquisition and caching
src/cdp.mjs               minimal Chrome DevTools Protocol client
src/assets.mjs            reads web/ and the GraphQL query (from disk or the executable)
scripts/build.mjs         builds the standalone executables
src/stores/woolworths.mjs Woolworths GraphQL client
src/stores/foodstuffs.mjs New World + PAK'nSAVE client
test/                     unit tests for parsing and matching
```

## Tests

```bash
npm test
```

The tests cover the parsing, matching and file-import rules and do not hit the network.
There is also a small XLSX fixture (`test/fixture-xlsx.mjs`) so the spreadsheet
reader is covered too.
