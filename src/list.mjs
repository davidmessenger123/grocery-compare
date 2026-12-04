/**
 * Shopping-list parsing and pack-size parsing.
 *
 * A list item looks like "3L Milk", "500g Butter", "6 Eggs", "Cocoa Powder".
 * An optional trailing quantity ("... x2") multiplies the item in the totals.
 */

const PACKABLE_NOUNS = new Set([
  'eggs', 'egg', 'apples', 'apple', 'bananas', 'banana', 'oranges', 'orange',
  'pears', 'pear', 'kiwifruit', 'potatoes', 'potato', 'tomatoes', 'tomato',
  'onions', 'onion', 'carrots', 'carrot', 'cans', 'can', 'bags', 'bag',
  'bars', 'bar', 'packs', 'pack', 'rolls', 'roll', 'cakes', 'cake',
  'muffins', 'muffin', 'loaves', 'loaf', 'yoghurts', 'yoghurt', 'cups', 'cup',
  'tins', 'tin', 'jars', 'jar', 'boxes', 'box', 'cartons', 'carton',
]);

const WEIGHT = { kg: 1000, g: 1, mg: 0.001 };
const VOLUME = { l: 1000, ml: 1 };

/**
 * Parse a size token such as "500g", "1.5kg", "3l", "6pk", "12 pack".
 * Returns null when the text is not a size.
 *
 * @returns {{kind:'weight'|'volume'|'pack'|'count', value:number, unit:string, raw:string}|null}
 */
export function parseSize(text) {
  if (!text) return null;
  const t = String(text).trim().toLowerCase();

  let m = t.match(/^(\d+(?:[.,]\d+)?)\s*(kg|g|mg)\b/);
  if (m) {
    return { kind: 'weight', value: Math.round(parseFloat(m[1].replace(',', '.')) * WEIGHT[m[2]]), unit: 'g', raw: t };
  }
  m = t.match(/^(\d+(?:[.,]\d+)?)\s*(l|ml)\b/);
  if (m) {
    return { kind: 'volume', value: Math.round(parseFloat(m[1].replace(',', '.')) * VOLUME[m[2]]), unit: 'ml', raw: t };
  }
  m = t.match(/^(\d+)\s*(pk|packs?|pack)\b/);
  if (m) return { kind: 'pack', value: parseInt(m[1], 10), unit: 'pk', raw: t };
  m = t.match(/^(\d+)\s*(ea|each|ct)\b/);
  if (m) return { kind: 'count', value: parseInt(m[1], 10), unit: 'ea', raw: t };
  m = t.match(/^(\d+)\s*(dozen)\b/);
  if (m) return { kind: 'pack', value: parseInt(m[1], 10) * 12, unit: 'pk', raw: t };
  return null;
}

/** True when two parsed sizes denote the same amount. */
export function sizesMatch(a, b, tolerance = 0.03) {
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'pack' || a.kind === 'count') return a.value === b.value;
  const rel = Math.abs(a.value - b.value) / Math.max(a.value, b.value);
  return rel <= tolerance;
}

/** Extract a trailing "x2" / "×2" / "* 2" quantity from a list line. */
function splitQuantity(line) {
  const m = line.match(/\s*(?:x|×|\*)\s*(\d+)\s*$/i);
  if (!m) return { line, qty: 1 };
  return { line: line.slice(0, m.index).trim(), qty: parseInt(m[1], 10) };
}

/**
 * Parse one shopping-list line.
 *
 * "3L Milk"        -> name "Milk", size {weight|volume 3L}
 * "6 Eggs"        -> name "Eggs", size {pack 6}
 * "500g Butter"   -> name "Butter", size {weight 500g}
 * "Cocoa Powder"  -> name "Cocoa Powder", size null
 */
export function parseListItem(rawLine) {
  const raw = rawLine.trim();
  const { line, qty } = splitQuantity(raw);
  if (!line) return null;

  // Leading size token, e.g. "3L Milk", "500g Butter", "6 Eggs".
  let rest = line;
  let size = null;

  const sizeMatch = line.match(/^(\d+(?:[.,]\d+)?\s*(?:kg|g|mg|l|ml|pk|packs?|pack|ea|each|ct|dozen))\s+(.*)$/i);
  if (sizeMatch) {
    size = parseSize(sizeMatch[1]);
    rest = sizeMatch[2].trim();
  } else {
    // Bare leading number: "6 Eggs" -> a pack of 6; "2 Bananas" -> 2 units.
    const bare = line.match(/^(\d+)\s+([a-z].*)$/i);
    if (bare) {
      const head = bare[2].trim().toLowerCase();
      const headWord = head.split(/\s+/)[0].replace(/[^a-z]/g, '');
      const isPack = PACKABLE_NOUNS.has(headWord);
      size = { kind: isPack ? 'pack' : 'count', value: parseInt(bare[1], 10), unit: isPack ? 'pk' : 'ea', raw: bare[1] };
      rest = bare[2].trim();
    }
  }

  const name = rest.replace(/\s+/g, ' ').trim();
  if (!name) return null;

  const words = name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));

  return {
    raw,
    name,
    qty,
    size,
    words,
    head: words[0] || name.toLowerCase(),
  };
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'of', 'and', 'or', 'with', 'in', 'for', 'to', 'x',
  'new', 'pack', 'packed', 'size', 'sized', 'approx', 'each', 'ea',
]);

/**
 * Parse a whole shopping list. Accepts an array of lines or a blob of text.
 * Lines starting with '#' are comments; blank lines are ignored.
 */
export function parseList(input) {
  const lines = Array.isArray(input)
    ? input
    : String(input).split(/\r?\n/);
  const items = [];
  for (const line of lines) {
    const trimmed = String(line).trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const item = parseListItem(trimmed);
    if (item) items.push(item);
  }
  return items;
}
