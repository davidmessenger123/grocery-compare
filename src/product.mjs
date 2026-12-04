/**
 * Shared product shape and normalisation helpers.
 */
import { parseSize } from './list.mjs';

/**
 * Build a normalised product record.
 *
 * @param {object} p
 * @returns {object} product
 */
export function makeProduct(p) {
  const sizeText = (p.sizeText || '').trim();
  const size = p.size || parseSize(sizeText);
  const brand = (p.brand || '').trim();
  const name = (p.name || '').trim();
  const title = p.title || `${brand} ${name}`.trim();
  return {
    id: p.id,
    brand,
    name,
    title,
    // Searchable text: brand + name only. The category is deliberately left
    // out so that "chocolate sprinkles" sitting in the cocoa aisle cannot
    // match a request for cocoa powder.
    haystack: `${brand} ${name} ${title}`.toLowerCase(),
    sizeText,
    size,
    price: p.price,
    unitPrice: p.unitPrice ?? null,
    unitLabel: p.unitLabel || null,
    wasPrice: p.wasPrice ?? null,
    isClub: !!p.isClub,
    available: p.available !== false,
    url: p.url || null,
    category: p.category || null,
    categories: p.categories || (p.category ? [p.category] : []),
    storeId: p.storeId || null,
  };
}

/**
 * Compute a unit price (per 100 g / 100 ml / each) from a product.
 * Returns null when the product has no usable size information.
 */
export function deriveUnitPrice(product) {
  if (product.unitPrice != null && product.unitLabel) {
    return { value: product.unitPrice, unit: product.unitLabel };
  }
  const s = product.size;
  if (!s) return null;
  if (s.kind === 'weight') {
    return { value: round2((product.price / s.value) * 100), unit: '100g' };
  }
  if (s.kind === 'volume') {
    return { value: round2((product.price / s.value) * 100), unit: '100ml' };
  }
  if (s.kind === 'pack' || s.kind === 'count') {
    return { value: round2(product.price / s.value), unit: 'each' };
  }
  return null;
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}

/** Lowercase haystack for keyword matching (brand + name only). */
export function haystack(product) {
  return product.haystack ?? `${product.brand} ${product.name} ${product.title}`.toLowerCase();
}
