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

Started without a shopping list, the program opens the GUI in its own
window. This applies whether you run it from a terminal, double-click it or
start it from your app menu. Closing the window quits the program. The window
has no tabs or address bar and is drawn by the Chromium-based browser the tool
already needs (see below), using a separate profile, so it doesn't touch your
normal browser's tabs, history or logins. If no such browser is installed, the
GUI opens as a tab in your default browser instead. Use `--browser` to always
get a tab.

The GUI talks to a small server inside the program at
<http://127.0.0.1:4173>, which only accepts connections from your own
computer. Your shopping list is not sent anywhere except to the three stores'
websites.

### Linux

The Linux executables work on any distribution with glibc 2.28 or newer. That
covers current Ubuntu, Debian, Linux Mint, Fedora, Arch, Manjaro, openSUSE,
Pop!_OS and their derivatives. Alpine and other musl-based distributions are
not supported. To find out which file you need, run `uname -m` in a terminal:
`x86_64` means `grocery-compare-linux-x64` and `aarch64` means
`grocery-compare-linux-arm64`.

**1. Install a Chromium-based browser** if you don't have one. Firefox alone is
not enough: the tool uses Chrome, Chromium, Edge or Brave to draw its window
and, in the background, to get the New World and PAK'nSAVE price feeds. For
example:

```bash
sudo apt install chromium        # Debian, Mint (Ubuntu: sudo snap install chromium)
sudo dnf install chromium        # Fedora
sudo pacman -S chromium          # Arch, Manjaro
```

You can keep using Firefox, or any other browser, for everyday browsing.

**2. Install the executable.** In a terminal, from the folder you downloaded it
to:

```bash
mkdir -p ~/.local/bin
install -m 755 grocery-compare-linux-x64 ~/.local/bin/grocery-compare
```

`install -m 755` copies the file and marks it executable. If the
`grocery-compare` command is not found afterwards, `~/.local/bin` is not on your
`PATH`. Most distributions add it automatically after you log out and back in.

**3. Optional: verify the download** against `SHA256SUMS` from the same release:

```bash
sha256sum --check --ignore-missing SHA256SUMS
```

**4. Run it.**

```bash
grocery-compare                      # opens the Grocery Compare window
grocery-compare -f shopping-list.txt # prints a report in the terminal
grocery-compare --help               # all options
```

**5. Recommended: add it to your app menu**, so you can start it like any other
application:

```bash
grocery-compare --install-desktop
```

This works in any shell. It adds *Grocery Compare*, with an icon, to the
applications menu of GNOME, KDE, Xfce, Cinnamon, MATE and launchers such as
rofi, wofi, fuzzel and Walker. Most menus pick it up straight away; if yours
doesn't, log out and back in. Run the command again if you move the
executable. `grocery-compare --uninstall-desktop` removes the entry.

#### Double-clicking the file

Whether double-clicking works depends on your file manager:

- **Dolphin (KDE), Thunar (Xfce), Nemo (Cinnamon/Mint), Caja (MATE)**: it works
  once the file is executable. Run `chmod +x` on it, or tick *Allow executing
  file as program* in its *Properties*. Some of these ask whether to *Run* or
  *Display* the file.
- **GNOME Files (Nautilus)**, the default on Ubuntu, Fedora Workstation and
  Omarchy: it does not work. GNOME Files never runs a compiled program on
  double-click, even when it is executable. Use the app-menu entry from step 5
  or a terminal instead.

#### If nothing happens

Run it from a terminal to see the error:

```bash
~/.local/bin/grocery-compare
```

| Message | Fix |
| --- | --- |
| `Permission denied` | `chmod +x` the file. If it is on a USB drive or a partition mounted with `noexec`, copy it to `~/.local/bin` first. |
| `No Chrome, Chromium or Edge browser found` | Install one (step 1), or point to it: `CHROME_PATH=/path/to/chrome grocery-compare` |
| `` GLIBC_2.28' not found `` | Your distribution is too old (older than Ubuntu 18.10 / Debian 10). Run from source with Node.js 22 instead. |
| `cannot execute binary file: Exec format error` | You downloaded the wrong architecture. Check `uname -m`. |
| `Port 4173 is in use by another program` | `grocery-compare --port 4180` |
| Opens in a browser tab, not a window | No Chrome, Chromium, Edge or Brave was found. Install one (step 1), or set `CHROME_PATH`. |
| No window or tab appears | Open <http://127.0.0.1:4173> yourself. The tab fallback needs `xdg-open` (package `xdg-utils`). |

To uninstall:

```bash
grocery-compare --uninstall-desktop
rm ~/.local/bin/grocery-compare
rm -r ~/.cache/grocery-compare
```

### Windows

Rename the file to `grocery-compare.exe` and either double-click it (this opens
the Grocery Compare window, using Microsoft Edge, which every Windows 10/11 PC
has) or run it from PowerShell. The executable is not code-signed, so
SmartScreen may warn the first time; choose *More info* → *Run anyway*.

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
      --gui               open the GUI window (the default when run with no list)
      --browser           with --gui, use a tab in your default browser instead
      --port <n>          port for the GUI (default 4173)
      --no-open           with --gui, only start the server; open nothing
      --install-desktop   add Grocery Compare to your app menu (Linux)
      --uninstall-desktop remove it from the app menu (Linux)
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
grocery-compare              # or: grocery-compare --gui
```

Opens Grocery Compare in its own window (see [Install](#install)). `--browser`
uses a tab in your default browser instead, `--port <n>` moves the local server,
and `--no-open` starts the server without opening anything.

- **Your list**: type an item and press Enter. Start with a size (`500g butter`)
  to match pack sizes. Paste several lines into the box to add them all, or use
  *Paste list*. Click an item's name to edit it, and use − / + for quantity.
- **Import**: drop an Excel, CSV, TSV or text file anywhere in the window, or
  use *Import file*.
- **Stores**: choose which chains to compare, and optionally type your New
  World / PAK'nSAVE store. Rank by shelf price or unit price.
- **Results**: the cheapest basket and how much it saves against the cheapest
  single store, a bar chart of each store's total, and two views:
  - *By item*: the cheapest match for each item. Click a row to see the
    alternatives at every store and any notes.
  - *By store*: a shopping list for each shop, with subtotals and tick boxes.
- **Export**: copy as text, or save as CSV (opens in Excel), Markdown or JSON.
- **Light and dark mode**: follows your system setting by default. Use the
  switch in the top-right corner to pick light or dark instead.

Your list, settings, theme and last results are kept between sessions. Press
<kbd>Ctrl</kbd>+<kbd>Enter</kbd> to compare.

The GUI is plain HTML, CSS and JavaScript with no framework and no CDN, so it
works offline and there is nothing to build.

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

New World and PAK'nSAVE prices differ from store to store, and their websites
only pick a store once you choose one. Grocery Compare therefore picks the
store of each chain nearest to you, using each store's location from the
chains' own store lists.

**In the GUI**, *Your stores* shows where it thinks you are and the store it
will use for each chain, with distances:

- On first start, your location is estimated from your internet connection.
  This is only accurate to roughly the nearest city, and can be tens of
  kilometres out, so it is marked *estimated*.
- *Change* lets you type your suburb, town or postcode instead. Both chains then
  switch to their nearest stores.
- Each chain has its own store picker, sorted by distance, if you'd rather use a
  different store.

Your location and store choices are remembered.

**On the command line**, the nearest stores are used automatically:

```bash
grocery-compare -f list.txt                       # nearest to your estimated location
grocery-compare --near "Lower Hutt" -f list.txt   # nearest to a suburb, town or postcode
grocery-compare --store "Kilbirnie" -f list.txt   # a store by name
```

`--store` matches part of a store name. If it matches a store in only one
chain, the other chain uses its store nearest to that one. Add `-v` to see
which stores were chosen and how far away they are.

Location lookups use two outside services. The estimate sends a request to
[ipwho.is](https://ipwho.is), or to [ipapi.co](https://ipapi.co) if that fails,
which see your IP address. Typed places are looked up with
[OpenStreetMap Nominatim](https://nominatim.org), which sees only the text you
typed. Neither service gets your shopping list.

Woolworths currently serves national pricing when no store is selected.

## Limitations

- Woolworths shows national prices; New World and PAK'nSAVE show the prices of
  one specific store each.
- The Foodstuffs API only lists what that store stocks, so an item missing at one
  chain may simply not be carried there.
- Prices are online prices and move during the day; a promotion may expire.
- "Cheapest" is by ticket price by default. Unit-price ranking is `--by unit`.

## Layout

```
bin/grocery-compare.mjs   CLI entry point
bin/grocery-compare-gui.mjs  GUI launcher
web/index.html            the GUI (no framework, no build step)
web/icon.svg              app icon (GUI and app menu)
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
src/window.mjs            opens the GUI in its own app window
src/desktop.mjs           Linux app-menu entry (--install-desktop)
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
