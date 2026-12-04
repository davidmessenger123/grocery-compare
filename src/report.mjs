/**
 * Report rendering: plain text, markdown and JSON.
 */
import { deriveUnitPrice } from './product.mjs';
import { SPECIALTY } from './match.mjs';

const MONEY = (n) => (n == null ? '—' : `$${n.toFixed(2)}`);

function pad(s, width) {
  s = String(s);
  return s.length >= width ? s.slice(0, width) : s + ' '.repeat(width - s.length);
}
function padLeft(s, width) {
  s = String(s);
  return s.length >= width ? s : ' '.repeat(width - s.length) + s;
}

function productLine(p) {
  if (!p) return '\u2014';
  if (!p.sizeText) return p.title;
  // Some titles already end with the size ("... Butter 500g").
  return p.title.toLowerCase().endsWith(p.sizeText.toLowerCase())
    ? p.title
    : `${p.title} ${p.sizeText}`;
}

function storeShort(label) {
  return String(label)
    .replace(/^PAK'nSAVE Lower Hutt$/, "PAK'nSAVE")
    .replace(/^New World Hutt City$/, 'New World')
    .replace(/^Woolworths.*$/, 'Woolworths');
}

/** Per-item, per-store price grid. */
function grid(comparison, basket) {
  const ids = Object.keys(comparison.results);
  const head = ['ITEM', ...ids.map((id) => storeShort(comparison.results[id].label))];
  const rows = basket.perItem.map((entry) => {
    const cells = ids.map((id) => {
      const e = entry.byStore[id];
      const cand = e?.best;
      return cand ? MONEY(cand.product.price) : '—';
    });
    return [entry.item.raw, ...cells];
  });
  return { head, rows };
}

export function isSpecialty(product, head) {
  if (!product) return false;
  const terms = SPECIALTY[head] || [];
  return terms.some((t) => product.haystack.includes(t));
}

/** The closest alternative that looks like the standard version of the item. */
function standardAlternative(alts, head) {
  return alts.find((a) => !a.penalised && !isSpecialty(a.product, head))
    || alts.find((a) => !isSpecialty(a.product, head))
    || null;
}

function notesFor(comparison, basket) {
  const notes = [];
  for (const entry of basket.perItem) {
    for (const n of notesForItem(comparison, entry)) notes.push(n);
  }
  return notes;
}

/** Notes for a single list item, without repeating the item name. */
function notesForItem(comparison, entry) {
  const notes = [];
  const { item } = entry;
  const win = entry.storeId ? entry.byStore[entry.storeId] : null;

  if (!entry.product) {
    const anyMatch = Object.values(entry.byStore).some((e) => e?.matches?.length);
    notes.push(anyMatch
      ? 'no product in the requested size at any store.'
      : 'no product found at any store.');
    return notes;
  }

  // Other options in the same pack size at the winning store.
  const sameSize = (win?.matches || []).filter(
    (m) => m.product.sizeText === entry.product.sizeText && m.product.id !== entry.product.id,
  );
  if (item.size && sameSize.length) {
    const others = sameSize.slice(0, 2)
      .map((m) => `${m.product.title} ${MONEY(m.product.price)}`).join(', ');
    notes.push(`other ${entry.product.sizeText} options at ${storeShort(entry.storeLabel)} — ${others}.`);
  }

  // A specialist product was the only thing in the requested size.
  const alts = win?.sizeAlternatives || [];
  if (item.size && isSpecialty(entry.product, item.head)) {
    const std = standardAlternative(alts, item.head);
    const head = `only a specialist ${entry.product.sizeText} is stocked ` +
      `(${entry.product.title} ${MONEY(entry.product.price)})`;
    notes.push(std
      ? `${head}. The standard version comes as ${std.product.title} ${std.product.sizeText} ${MONEY(std.product.price)}.`
      : `${head}.`);
  }

  // Multipack alternatives.
  const mp = win?.multipacks || [];
  if (mp.length && mp[0].effective < entry.product.price) {
    notes.push(
      `a bigger pack may work out cheaper — ${mp[0].product.title} ${mp[0].product.sizeText} ` +
      `at ${MONEY(mp[0].product.price)} is ${MONEY(mp[0].effective)} per ${item.size.value}-pack ` +
      `(a single ${item.size.value}-pack is ${MONEY(entry.product.price)}).`,
    );
  }

  // Cheaper lookalikes that were excluded as a different variant.
  for (const [id, res] of Object.entries(comparison.results)) {
    const ex = (res.items[item.raw]?.excluded || []).filter(
      (e) => e.product.price < entry.product.price && e.product.sizeText === entry.product.sizeText,
    );
    if (ex.length) {
      notes.push(
        `cheaper lookalikes excluded as a different variant at ${storeShort(res.label)} — ` +
        `${ex[0].product.title} ${ex[0].product.sizeText} at ${MONEY(ex[0].product.price)}.`,
      );
      break;
    }
  }
  return notes;
}

/** Plain-text report. */
export function renderText(comparison, basket) {
  const lines = [];
  const when = new Date(comparison.generatedAt).toLocaleString('en-NZ', {
    dateStyle: 'medium', timeStyle: 'short',
  });
  lines.push('Grocery price comparison');
  lines.push(`Scraped ${when}`);
  if (comparison.rankBy === 'unit') lines.push('Ranked by unit price');
  lines.push('');

  lines.push('CHEAPEST PER ITEM');
  lines.push('─'.repeat(78));
  for (const entry of basket.perItem) {
    const price = entry.product ? MONEY(entry.product.price * entry.item.qty) : '—';
    const unit = entry.unit ? `${MONEY(entry.unit.value)}/${entry.unit.unit}` : '';
    const store = entry.storeLabel ? storeShort(entry.storeLabel) : 'no match';
    const prod = entry.product ? productLine(entry.product) : '';
    lines.push(`${pad(entry.item.raw, 20)} ${padLeft(price, 8)} ${padLeft(unit, 12)}  ${pad(store, 12)}  ${prod}`);
  }
  lines.push('');

  lines.push('BASKET TOTALS');
  lines.push('─'.repeat(78));
  const mixedLabel = 'Mixed basket (cheapest per item, any store)';
  lines.push(`${pad(mixedLabel, 56)} ${padLeft(MONEY(basket.mixedTotal), 9)}`);
  for (const t of basket.storeTotals) {
    const suffix = t.complete ? '' : `  (${t.missing} item${t.missing === 1 ? '' : 's'} not found)`;
    lines.push(`${pad(`All from ${t.label}`, 56)} ${padLeft(MONEY(t.total), 9)}${suffix}`);
  }
  lines.push('');

  const g = grid(comparison, basket);
  lines.push('PRICE GRID (cheapest matching product per store)');
  lines.push('─'.repeat(78));
  lines.push(g.head.map((h, i) => (i === 0 ? pad(h, 22) : padLeft(h, 14))).join(' '));
  for (const row of g.rows) {
    lines.push(row.map((c, i) => (i === 0 ? pad(c, 22) : padLeft(c, 14))).join(' '));
  }
  lines.push('');

  const notes = notesFor(comparison, basket);
  if (notes.length) {
    lines.push('NOTES');
    lines.push('─'.repeat(78));
    for (const n of notes) lines.push(`- ${n}`);
    lines.push('');
  }
  return lines.join('\n');
}

/** Markdown report (handy for pasting into notes). */
export function renderMarkdown(comparison, basket) {
  const lines = [];
  lines.push('# Grocery price comparison');
  lines.push('');
  lines.push(`_Scraped ${new Date(comparison.generatedAt).toLocaleString('en-NZ', { dateStyle: 'medium', timeStyle: 'short' })}_`);
  if (comparison.rankBy === 'unit') lines.push('');
  lines.push('_Ranked by unit price_');
  lines.push('');
  lines.push('## Cheapest per item');
  lines.push('');
  lines.push('| Item | Price | Unit price | Store | Product |');
  lines.push('| --- | ---: | ---: | --- | --- |');
  for (const entry of basket.perItem) {
    lines.push(
      `| ${entry.item.raw} | ${entry.product ? MONEY(entry.product.price * entry.item.qty) : '—'} | ` +
      `${entry.unit ? `${MONEY(entry.unit.value)}/${entry.unit.unit}` : '—'} | ` +
      `${entry.storeLabel ? storeShort(entry.storeLabel) : 'no match'} | ${entry.product ? productLine(entry.product) : ''} |`,
    );
  }
  lines.push('');
  lines.push('## Basket totals');
  lines.push('');
  lines.push('| Basket | Total |');
  lines.push('| --- | ---: |');
  lines.push(`| Mixed (cheapest per item) | ${MONEY(basket.mixedTotal)} |`);
  for (const t of basket.storeTotals) {
    lines.push(`| All from ${t.label} | ${MONEY(t.total)}${t.complete ? '' : ` (${t.missing} not found)`} |`);
  }
  lines.push('');
  lines.push('## Price grid');
  lines.push('');
  const g = grid(comparison, basket);
  lines.push(`| ${g.head.join(' | ')} |`);
  lines.push(`| ${g.head.map(() => '---').join(' | ')} |`);
  for (const row of g.rows) lines.push(`| ${row.join(' | ')} |`);
  lines.push('');
  const notes = notesFor(comparison, basket);
  if (notes.length) {
    lines.push('## Notes');
    lines.push('');
    for (const n of notes) lines.push(`- ${n}`);
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * Structured payload for the GUI and for programmatic use.
 */
export function buildPayload(comparison, basket) {
  return {
    generatedAt: comparison.generatedAt,
    rankBy: comparison.rankBy,
    items: basket.perItem.map((entry) => ({
      item: entry.item.raw,
      name: entry.item.name,
      quantity: entry.item.qty,
      requestedSize: entry.item.size ? entry.item.size.raw : null,
      price: entry.product ? entry.product.price : null,
      lineTotal: entry.lineTotal,
      unitPrice: entry.unit ? entry.unit.value : null,
      unitLabel: entry.unit ? entry.unit.unit : null,
      store: entry.storeLabel,
      storeId: entry.storeId,
      specialist: isSpecialty(entry.product, entry.item.head),
      product: entry.product
        ? {
            title: entry.product.title,
            size: entry.product.sizeText,
            price: entry.product.price,
            unitPrice: entry.product.unitPrice,
            unit: entry.product.unitLabel,
            wasPrice: entry.product.wasPrice,
            isClub: entry.product.isClub,
            url: entry.product.url,
          }
        : null,
      notes: notesForItem(comparison, entry),
      options: Object.fromEntries(
        Object.entries(entry.byStore).map(([id, e]) => [
          id,
          {
            store: comparison.results[id].label,
            matches: (e?.matches || []).slice(0, 8).map((m) => ({
              title: m.product.title,
              size: m.product.sizeText,
              price: m.product.price,
              unitPrice: m.product.unitPrice,
              unit: m.product.unitLabel,
              wasPrice: m.product.wasPrice,
              url: m.product.url,
            })),
          },
        ]),
      ),
    })),
    storeTotals: basket.storeTotals,
    mixedTotal: basket.mixedTotal,
  };
}

/** JSON report for programmatic use. */
export function renderJson(comparison, basket) {
  return JSON.stringify(buildPayload(comparison, basket), null, 2);
}

