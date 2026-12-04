/**
 * Product matching.
 *
 * Turns a shopping-list item into a ranked set of candidate products at a
 * given store, using pack-size, keyword, category and variant rules.
 */
import { sizesMatch } from './list.mjs';
import { deriveUnitPrice } from './product.mjs';

/** Words that mean different things for different foods. */
const SYNONYMS = {
  cocoa: ['cocoa', 'cacao'],
  powder: ['powder', 'baking'],
  choc: ['choc', 'chocolate'],
};

/**
 * Category fragments that identify the right family of product.
 * Matched against the category path with word boundaries, so "Nut Butters"
 * does not count as "Butter".
 */
export const CATEGORY_HINTS = {
  milk: ['milk'],
  eggs: ['eggs'],
  butter: ['butter'],
  cocoa: ['cocoa'],
  sugar: ['sugar'],
  flour: ['flour'],
  bread: ['bread'],
  cheese: ['cheese'],
  yoghurt: ['yoghurt'],
  rice: ['rice'],
  pasta: ['pasta'],
  coffee: ['coffee'],
  tea: ['tea'],
};

/**
 * Exact category level-2 names to query on the Foodstuffs API.
 * These are the shop's own category names and are case-sensitive.
 */
export const CATEGORY_FACETS = {
  milk: ['Fresh Milk'],
  eggs: ['Free Range Eggs', 'Barn Eggs'],
  butter: ['Butter'],
  cocoa: ['Cocoa & Cooking Chocolate'],
  sugar: ['Sugar'],
  flour: ['Flour'],
  bread: ['Bread'],
  cheese: ['Cheese'],
};

/**
 * Variants that are a *different product* to what was asked for.
 * These are excluded outright (but still reported as excluded).
 */
const HARD_EXCLUSIONS = {
  milk: ['chocolate milk', 'flavoured milk', 'iced coffee', 'condensed milk', 'evaporated milk', 'milk powder', 'protein shake', 'muesli', 'almond milk', 'oat milk', 'soy milk', 'rice milk', 'nut milk', 'coconut milk', 'dairy free milk', 'lactose free milk'],
  butter: ['margarine', 'olive oil spread', 'dairy free spread', 'buttery spread', 'spread', 'peanut butter', 'nut butter', 'seed butter', 'almond butter', 'cashew butter', 'hazelnut spread', 'brazil nut butter', 'macadamia spread', 'chocolate spread', 'hazelnut spread'],
  cocoa: ['chocolate chips', 'chocolate buttons', 'chocolate drops', 'chocolate block', 'chocolate melting', 'choc chip', 'cocoa puffs', 'cocoa cereal'],
  sugar: ['golden syrup', 'brown sugar crystals', 'sugar cubes', 'coffee sugar'],
  flour: ['cake mix', 'pancake mix', 'muffin mix', 'scone mix', 'pastry mix'],
  eggs: ['egg white', 'liquid egg', 'pasteurised egg'],
};

/**
 * Products that are a different line entirely rather than the standard
 * version of what was asked for (gluten-free, organic, a different grain).
 * Used to flag when only a specialist product is available in a pack size.
 */
export const SPECIALTY = {
  flour: ['gluten free', 'organic', 'chickpea', 'besan', 'buckwheat', 'spelt', 'tapioca', 'rice flour', 'almond flour', 'coconut flour', 'semolina', 'polenta', 'rye', 'bran', 'germ', 'wholemeal', 'self raising', 'cornflour'],
  sugar: [],
  milk: ['organic', 'lactose free', 'dairy free', 'protein', 'flavoured', 'chocolate', 'condensed', 'evaporated'],
  cocoa: ['organic', 'raw', 'premium', 'dutch', 'equagold', 'fair trade'],
  butter: ['organic', 'garlic', 'parsley', 'sea salt', 'herb'],
  eggs: ['organic', 'quail'],
};

/**
 * Variants of the same product family that are merely less likely to be what
 * the user meant. These stay in the results but are ranked lower.
 */
const SOFT_PENALTIES = {
  butter: ['spread', 'spreadable', 'buttersoft', 'soft'],
  flour: ['self raising', 'wholemeal', 'cornflour', 'rice flour', 'almond flour', 'chickpea flour', 'besan', 'tapioca', 'buckwheat', 'spelt', 'rye', 'bran', 'germ', 'semolina', 'polenta', 'gluten free'],
  eggs: ['premium', 'organic', 'jumbo', 'size 8'],
  milk: ['organic', 'lite', 'trim'],
  cocoa: ['organic', 'raw', 'premium', 'dutch'],
  sugar: ['icing', 'caster', 'raw', 'soft brown', 'jam setting', 'raw cane'],
};

/** Request words that switch a variant exclusion off. */
function exclusionApplies(item, term) {
  const text = `${item.name} ${item.raw}`.toLowerCase();
  return !text.includes(term);
}

function wordMatches(word, hay) {
  const options = SYNONYMS[word] || [word];
  return options.some((o) => hay.includes(o));
}

/** Word-boundary match of a hint against a category path segment. */
function segmentHasHint(segment, hint) {
  return new RegExp(`\\b${hint.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(segment);
}

/**
 * True when the candidate sits in the expected category family.
 * A product with no category information is given the benefit of the doubt.
 */
export function categoryOk(item, product) {
  const hints = CATEGORY_HINTS[item.head];
  if (!hints) return true;
  const segments = product.categories || [];
  if (!segments.length) return true;
  return hints.some((hint) => segments.some((seg) => segmentHasHint(seg, hint)));
}

/**
 * Does the candidate's pack size satisfy the request?
 *
 * @returns {{ok:boolean, exact:boolean}}
 */
function sizeOk(item, product) {
  const want = item.size;
  if (!want) return { ok: true, exact: false };
  const have = product.size;
  if (!have) return { ok: false, exact: false };
  if (want.kind === 'count') return { ok: true, exact: false };
  if (sizesMatch(want, have)) return { ok: true, exact: true };
  return { ok: false, exact: false };
}

/**
 * Score a candidate against an item. Higher is a better match.
 * Returns 0 when the candidate is not a plausible match at all.
 */
function score(item, product, strict) {
  return scoreDetail(item, product, strict).value;
}

function scoreDetail(item, product, strict) {
  const hay = product.haystack;
  if (!wordMatches(item.head, hay)) return { value: 0, penalised: false };
  let hits = 0;
  for (const w of item.words) if (wordMatches(w, hay)) hits++;
  if (strict && hits < item.words.length) return { value: 0, penalised: false };
  let value = hits / Math.max(item.words.length, 1);

  const s2 = sizeOk(item, product);
  if (s2.exact) value += 0.35;
  else if (!item.size) value += 0.1;

  // Mildly prefer products in the right category family.
  if (categoryOk(item, product)) value += 0.2;

  // Softly penalise neighbouring variants (self-raising flour, iced milk...).
  const soft = SOFT_PENALTIES[item.head] || [];
  let penalised = false;
  for (const term of soft) {
    if (hay.includes(term) && exclusionApplies(item, term)) {
      value -= 0.12;
      penalised = true;
    }
  }
  return { value, penalised };
}

/** How far a product's pack size sits from the requested one. */
function sizeDistance(item, product) {
  const want = item.size;
  const have = product.size;
  if (!want || !have || want.kind !== have.kind) return Infinity;
  if (want.kind === 'weight' || want.kind === 'volume') {
    return Math.abs(want.value - have.value) / Math.max(want.value, have.value);
  }
  return Math.abs(want.value - have.value);
}

/** Hard variant exclusion, e.g. spreads for a butter request. */
function isExcludedVariant(item, product) {
  const list = HARD_EXCLUSIONS[item.head];
  if (!list) return false;
  const hay = product.haystack;
  return list.some((term) => hay.includes(term) && exclusionApplies(item, term));
}

/**
 * Match one list item against a candidate pool.
 *
 * @param {object} item    parsed list item
 * @param {Array} products candidate products from one store
 * @returns {{matches:Array, excluded:Array, best:object|null}}
 */
export function matchItem(item, products) {
  // Two passes: first insist every word of the request appears in the
  // product name; if that finds nothing, fall back to a looser match.
  const strict = collectMatches(item, products, true);
  if (strict.matches.length) return strict;
  const relaxed = collectMatches(item, products, false);
  relaxed.sizeAlternatives = [
    ...strict.sizeAlternatives,
    ...relaxed.sizeAlternatives,
  ].sort((a, b) =>
    (a.distance - b.distance) || (b.score - a.score) || (a.product.price - b.product.price));
  return relaxed;
}

function collectMatches(item, products, strict) {
  const scored = [];
  const excluded = [];
  const sizeAlternatives = [];

  for (const product of products) {
    if (!product.available) continue;
    const detail = scoreDetail(item, product, strict);
    const s = detail.value;
    if (s <= 0) continue;
    const penalised = detail.penalised;
    const size = sizeOk(item, product);
    if (!size.ok) {
      // Right product family, wrong pack size - keep it as a fallback.
      if (categoryOk(item, product) && !isExcludedVariant(item, product)) {
        sizeAlternatives.push({ product, score: s, penalised, distance: sizeDistance(item, product) });
      }
      continue;
    }
    if (isExcludedVariant(item, product)) {
      excluded.push({ product, score: s });
      continue;
    }
    scored.push({ product, score: s, exactSize: size.exact, penalised });
  }

  // If anything landed in the expected category family, trust that signal
  // and drop the strays (e.g. peanut butter for a request for butter).
  const inCategory = scored.filter((m) => categoryOk(item, m.product));
  const pool = inCategory.length ? inCategory : scored;

  // Cheapest first; ties broken by match quality.
  pool.sort((a, b) => (a.product.price - b.product.price) || (b.score - a.score));
  excluded.sort((a, b) => (a.product.price - b.product.price));
  sizeAlternatives.sort((a, b) =>
    (a.distance - b.distance) || (b.score - a.score) || (a.product.price - b.product.price));

  return { matches: pool, excluded, sizeAlternatives, best: pool[0] || null };
}

/**
 * Find multipack alternatives for a pack-count request, e.g. a 12-pack of
 * eggs that works out cheaper per egg than two 6-packs.
 */
export function multipackAlternatives(item, products, limit = 3) {
  if (!item.size || item.size.kind !== 'pack') return [];
  const want = item.size.value;
  const out = [];
  for (const product of products) {
    if (!product.available) continue;
    const s = product.size;
    if (!s || s.kind !== 'pack' || s.value <= want || s.value % want !== 0) continue;
    if (!wordMatches(item.head, product.haystack)) continue;
    if (isExcludedVariant(item, product)) continue;
    const packs = s.value / want;
    out.push({
      product,
      packs,
      effective: product.price / packs,
      perUnit: product.price / s.value,
    });
  }
  out.sort((a, b) => a.effective - b.effective);
  return out.slice(0, limit);
}

/** Rank matches by unit price instead of absolute price. */
export function rankByUnitPrice(matches) {
  const withUnit = matches
    .map((m) => ({ ...m, unit: deriveUnitPrice(m.product) }))
    .filter((m) => m.unit && m.unit.unit);
  withUnit.sort((a, b) => (a.unit.value - b.unit.value) || (a.product.price - b.product.price));
  return withUnit;
}
