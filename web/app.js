/* Grocery Compare GUI */

/* ───────────────────────────── DOM helpers ───────────────────────────── */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Create an element: h('div', { class: 'x', onclick: fn }, child, 'text'). */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `icon ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

const storeDot = (id) => h('span', { class: 'store-dot', dataset: { store: id || '' } });

const money = (n) => (n == null ? '—' : `$${n.toFixed(2)}`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/* ───────────────────────────── elements ───────────────────────────── */

const els = {
  run: $('#run'), runLabel: $('#run-label'),
  items: $('#items'), count: $('#item-count'), listEmpty: $('#list-empty'),
  addForm: $('#add-form'), addInput: $('#add-input'),
  importBtn: $('#import-btn'), pasteBtn: $('#paste-btn'), clear: $('#clear'), example: $('#example'),
  file: $('#file'), importStatus: $('#import-status'),
  pasteDialog: $('#paste-dialog'), paste: $('#paste'), pasteReplace: $('#paste-replace'),
  storesField: $('#stores-field'), storeHint: $('#store-hint'),
  locLabel: $('#loc-label'), locChange: $('#loc-change'), locPanel: $('#loc-panel'),
  locForm: $('#loc-form'), locInput: $('#loc-input'), locResults: $('#loc-results'), locAuto: $('#loc-auto'),
  pick: { pns: $('#pick-pns'), nw: $('#pick-nw') },
  empty: $('#empty'), loading: $('#loading'), loadingText: $('#loading-text'), elapsed: $('#elapsed'),
  error: $('#error'), errorText: $('#error-text'), retry: $('#retry'),
  results: $('#results'), heroTotal: $('#hero-total'), heroSub: $('#hero-sub'), bars: $('#store-bars'),
  resultList: $('#result-list'), storeGroups: $('#store-groups'), generated: $('#generated'),
  tabItems: $('#tab-items'), tabStores: $('#tab-stores'), viewItems: $('#view-items'), viewStores: $('#view-stores'),
  dropOverlay: $('#drop-overlay'), toast: $('#toast'),
};

/* ───────────────────────────── state ───────────────────────────── */

const STORAGE = { list: 'gc.list', settings: 'gc.settings', result: 'gc.result', theme: 'gc.theme', location: 'gc.location' };
const FOODSTUFFS = ['pns', 'nw'];

const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const save = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
};

let nextId = 1;
const state = {
  items: load(STORAGE.list, []).map((i) => ({ ...i, id: nextId++ })),
  result: load(STORAGE.result, null),
  busy: false,
  location: load(STORAGE.location, null), // { lat, lon, label, source: 'ip' | 'place' }
  chains: null,                            // { pns: [stores], nw: [stores] } from /api/stores
  picks: { pns: null, nw: null },          // chosen store id; null = nearest
};

/* ───────────────────────────── list parsing ───────────────────────────── */

const SIZE_RE = /^(\d+(?:[.,]\d+)?\s*(?:kg|g|mg|l|ml|pk|packs?|ea|each|dozen))\s+/i;

/** Parse one typed or pasted line into { text, qty, size }. */
function parseLine(line) {
  let text = line.trim();
  if (!text || text.startsWith('#')) return null;
  let qty = 1;
  const q = text.match(/\s*(?:x|×|\*)\s*(\d+)\s*$/i);
  if (q) {
    qty = Math.max(1, Number(q[1]));
    text = text.slice(0, q.index).trim();
  }
  if (!text) return null;
  return { text, qty, size: sizeOf(text) };
}

function sizeOf(text) {
  const m = text.match(SIZE_RE);
  return m ? m[1].replace(/\s+/g, '').toLowerCase() : null;
}

const rawOf = (item) => (item.qty > 1 ? `${item.text} x${item.qty}` : item.text);

function addLines(text, { replace = false } = {}) {
  const parsed = text.split(/\r?\n/).map(parseLine).filter(Boolean);
  if (replace) state.items = [];
  for (const p of parsed) state.items.push({ ...p, id: nextId++ });
  saveList();
  renderItems();
  return parsed.length;
}

function saveList() {
  save(STORAGE.list, state.items.map(({ text, qty, size }) => ({ text, qty, size })));
}

/* ───────────────────────────── list rendering ───────────────────────────── */

function renderItems() {
  els.items.replaceChildren(...state.items.map(itemRow));
  const n = state.items.length;
  els.count.textContent = plural(n, 'item');
  els.listEmpty.hidden = n > 0;
  els.clear.hidden = n === 0;
  updateRunButton();
}

function itemRow(item) {
  const find = () => state.items.findIndex((i) => i.id === item.id);

  const name = h('input', {
    class: 'item-name', value: item.text, 'aria-label': 'Item', spellcheck: 'false',
    onchange: (e) => {
      const text = e.target.value.trim();
      if (!text) { remove(); return; }
      item.text = text;
      item.size = sizeOf(text);
      saveList();
      renderItems();
    },
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
  });

  const qty = h('output', {}, item.qty);
  const minus = h('button', {
    type: 'button', 'aria-label': `Fewer ${item.text}`, disabled: item.qty <= 1,
    onclick: () => setQty(item.qty - 1),
  }, icon('minus'));
  const plus = h('button', {
    type: 'button', 'aria-label': `More ${item.text}`,
    onclick: () => setQty(item.qty + 1),
  }, icon('plus'));

  function setQty(n) {
    item.qty = Math.max(1, Math.min(99, n));
    qty.textContent = item.qty;
    minus.disabled = item.qty <= 1;
    saveList();
  }
  function remove() {
    const i = find();
    if (i >= 0) state.items.splice(i, 1);
    saveList();
    renderItems();
  }

  return h('li', { class: 'item' },
    h('div', { class: 'item-main' }, name),
    h('div', { class: 'stepper', role: 'group', 'aria-label': 'Quantity' }, minus, qty, plus),
    h('button', { class: 'icon-btn', type: 'button', title: 'Remove', 'aria-label': `Remove ${item.text}`, onclick: remove }, icon('x')),
  );
}

function updateRunButton() {
  els.run.disabled = state.busy || state.items.length === 0;
  els.runLabel.textContent = state.busy ? 'Comparing…' : state.result ? 'Compare again' : 'Compare prices';
}

/* ───────────────────────────── settings ───────────────────────────── */

function readSettings() {
  return {
    stores: $$('input[name="store"]:checked').map((i) => i.value),
    picks: { ...state.picks },
    rankBy: $('input[name="rank"]:checked').value,
  };
}

function applySettings(s) {
  if (!s) return;
  if (Array.isArray(s.stores)) {
    for (const i of $$('input[name="store"]')) i.checked = s.stores.includes(i.value);
  }
  if (s.picks) for (const id of FOODSTUFFS) state.picks[id] = s.picks[id] || null;
  const r = $(`input[name="rank"][value="${s.rankBy === 'unit' ? 'unit' : 'price'}"]`);
  if (r) r.checked = true;
}

/* ───────────────────────────── theme ───────────────────────────── */

function setTheme(choice) {
  if (choice === 'light' || choice === 'dark') document.documentElement.dataset.theme = choice;
  else delete document.documentElement.dataset.theme;
  for (const b of $$('[data-theme-choice]')) {
    b.setAttribute('aria-checked', String(b.dataset.themeChoice === choice));
  }
  try { localStorage.setItem(STORAGE.theme, choice); } catch { /* ignore */ }
}

/* ───────────────────────────── feedback ───────────────────────────── */

let toastTimer;
function toast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2800);
}

function showPane(name) {
  for (const [key, el] of Object.entries({ empty: els.empty, loading: els.loading, error: els.error, results: els.results })) {
    el.hidden = key !== name;
  }
}

function banner(text, isError = false) {
  els.importStatus.textContent = text;
  els.importStatus.className = `banner${isError ? ' err' : ''}`;
  els.importStatus.hidden = false;
  clearTimeout(banner.timer);
  banner.timer = setTimeout(() => { els.importStatus.hidden = true; }, 8000);
}

/* ───────────────────────────── API ───────────────────────────── */

async function api(path, options) {
  const res = await fetch(path, options);
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { error: text.slice(0, 300) }; }
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

/* ───────────────────────────── importing ───────────────────────────── */

async function importFile(file) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const data = await api('/api/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filename: file.name, content: btoa(binary) }),
    });
    const items = data.items.map((i) => {
      const qty = Math.max(1, i.qty || 1);
      const text = i.raw.replace(/\s*(?:x|×|\*)\s*\d+\s*$/i, '').trim();
      return { id: nextId++, text, qty, size: sizeOf(text) };
    });
    if (!items.length) {
      banner(`No items found in ${file.name}.`, true);
      return;
    }
    state.items.push(...items);
    saveList();
    renderItems();
    let msg = `Added ${plural(items.length, 'item')} from ${file.name}.`;
    if (data.skipped?.length) msg += ` Skipped ${plural(data.skipped.length, 'row')}.`;
    banner(msg);
  } catch (err) {
    banner(`Couldn't read ${file.name}: ${err.message}`, true);
  }
}

/* ───────────────────────────── comparing ───────────────────────────── */

let elapsedTimer;

async function runComparison() {
  if (state.busy || !state.items.length) return;
  const settings = readSettings();
  if (!settings.stores.length) { toast('Choose at least one store'); return; }

  state.busy = true;
  updateRunButton();
  showPane('loading');
  const started = Date.now();
  const tick = () => {
    const s = Math.round((Date.now() - started) / 1000);
    els.elapsed.textContent = `${s} s`;
    els.loadingText.textContent = s < 6
      ? `Searching ${plural(state.items.length, 'item')} across ${plural(settings.stores.length, 'store')}.`
      : settings.stores.some((id) => id !== 'ww')
        ? 'Connecting to New World and PAK\'nSAVE. The first search after a while can take 20–40 seconds.'
        : 'Still searching…';
  };
  tick();
  elapsedTimer = setInterval(tick, 500);

  try {
    const data = await api('/api/compare', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: state.items.map(rawOf),
        stores: settings.stores,
        storeIds: resolvedStoreIds(),
        near: state.location ? { lat: state.location.lat, lon: state.location.lon, label: state.location.label } : null,
        rankBy: settings.rankBy,
      }),
    });
    state.result = data;
    save(STORAGE.result, data);
    renderResults(data);
    showPane('results');
  } catch (err) {
    els.errorText.textContent = friendlyError(err.message);
    showPane('error');
  } finally {
    clearInterval(elapsedTimer);
    state.busy = false;
    updateRunButton();
  }
}

function friendlyError(message) {
  if (/No .* store matches/i.test(message)) {
    return `${message.split('. Available')[0]}. Check the store name, or clear it to use the nearest store.`;
  }
  if (/No Chrome, Chromium or Edge/i.test(message)) {
    return 'New World and PAK\'nSAVE need Chrome, Chromium, Edge or Brave installed. Install one, or untick those stores.';
  }
  if (/Failed to fetch|NetworkError/i.test(message)) {
    return 'Lost contact with Grocery Compare. If you closed it, start it again.';
  }
  return message;
}

/* ───────────────────────────── results ───────────────────────────── */

function renderResults(data) {
  renderHero(data);
  renderByItem(data);
  renderByStore(data);
  const when = new Date(data.generatedAt);
  els.generated.textContent = `Checked ${when.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;
  els.generated.title = when.toLocaleString();
}

function renderHero(data) {
  els.heroTotal.textContent = money(data.mixedTotal);

  const complete = data.storeTotals.filter((t) => t.missing === 0).sort((a, b) => a.total - b.total);
  const best = complete[0];
  const missing = data.items.filter((i) => i.price == null).length;
  const sub = [];
  if (best && best.total - data.mixedTotal > 0.005) {
    sub.push('Save ', h('strong', {}, money(best.total - data.mixedTotal)),
      ` compared with doing it all at ${best.label} (${money(best.total)}).`);
  } else if (best) {
    sub.push('Everything is cheapest at ', h('strong', {}, best.label), '.');
  } else {
    sub.push('No single store has everything on your list.');
  }
  if (missing) sub.push(` ${plural(missing, 'item')} not found.`);
  for (const n of data.notices || []) sub.push(h('span', { class: 'hero-notice' }, n));
  els.heroSub.replaceChildren(...sub.map((s) => (typeof s === 'string' ? document.createTextNode(s) : s)));

  const rows = [
    { label: 'Best mix', total: data.mixedTotal, cls: 'mixed', storeId: null, missing },
    ...data.storeTotals.map((t) => ({ label: t.label, total: t.total, storeId: t.storeId, missing: t.missing, cls: t === best ? 'best' : '' })),
  ];
  const max = Math.max(...rows.map((r) => r.total), 0.01);
  els.bars.replaceChildren(...rows.map((r) => h('div', { class: `bar-row ${r.cls}` },
    h('span', { class: 'bar-label', title: r.label }, r.storeId ? storeDot(r.storeId) : icon('sparkle'), r.label),
    h('span', { class: 'bar-track' },
      h('span', { class: 'bar-fill', dataset: { store: r.storeId || '' }, style: `width:${(r.total / max) * 100}%` })),
    h('span', { class: 'bar-value' }, money(r.total),
      r.storeId && r.missing ? h('span', { class: 'bar-note' }, `${r.missing} missing`) : null),
  )));
}

function renderByItem(data) {
  els.resultList.replaceChildren(...data.items.map((item) => {
    const alternatives = Object.entries(item.options || {});
    const hasDetail = alternatives.some(([, g]) => g.matches.length) || item.notes?.length;
    const p = item.product;

    const detail = h('div', { class: 'result-detail', hidden: true });
    const row = h('button', {
      class: 'result-row', type: 'button', disabled: !hasDetail, 'aria-expanded': 'false',
      onclick: () => {
        const open = detail.hidden;
        if (open && !detail.childElementCount) detail.append(...itemDetail(item));
        detail.hidden = !open;
        li.classList.toggle('open', open);
        row.setAttribute('aria-expanded', String(open));
      },
    },
      h('div', { class: 'r-item' },
        h('div', { class: 'r-name' }, item.item.replace(/\s+x\d+$/i, ''),
          item.quantity > 1 && h('span', { class: 'r-qty' }, `×${item.quantity}`),
          item.specialist && h('span', { class: 'r-badge', title: 'A specialty product. Check it is what you want.' }, 'Specialty')),
        h('div', { class: 'r-product' },
          p ? [storeDot(item.storeId), h('span', {}, `${p.title}${p.size ? ` · ${p.size}` : ''}`)]
            : h('span', { class: 'r-miss' }, 'Not found at any store')),
      ),
      p ? h('span', { class: 'r-store' }, storeDot(item.storeId), shortStore(item.store)) : h('span'),
      h('div', { class: 'r-price' },
        h('strong', {},
          p?.wasPrice && p.wasPrice > item.price ? h('span', { class: 'was' }, money(p.wasPrice)) : null,
          money(item.price)),
        h('span', { class: 'r-unit' },
          item.quantity > 1 && item.lineTotal != null ? `${money(item.lineTotal)} total`
            : item.unitPrice != null ? `${money(item.unitPrice)}/${item.unitLabel}` : ''),
      ),
    );
    row.append(icon('chevron', 'r-chevron'));
    const li = h('li', { class: 'result' }, row, detail);
    return li;
  }));
}

function itemDetail(item) {
  const out = [];
  if (item.notes?.length) {
    out.push(h('div', { class: 'notes' }, item.notes.map((n) => h('div', { class: 'note' }, icon('info'), h('span', {}, n)))));
  }
  const groups = Object.entries(item.options || {});
  if (groups.length) {
    out.push(h('div', { class: 'alt-grid' }, groups.map(([id, g]) => h('div', { class: 'alt-col' },
      h('h4', {}, storeDot(id), g.store),
      g.matches.length
        ? h('ul', {}, g.matches.slice(0, 6).map((m) => {
          const chosen = id === item.storeId && item.product && m.title === item.product.title && m.price === item.price;
          const label = `${m.title}${m.size ? ` · ${m.size}` : ''}`;
          return h('li', { class: chosen ? 'chosen' : '' },
            m.url ? h('a', { class: 'alt-name', href: m.url, target: '_blank', rel: 'noopener', title: label }, label)
              : h('span', { class: 'alt-name', title: label }, label),
            h('span', { class: 'alt-price' }, money(m.price),
              m.unitPrice != null ? h('small', {}, `${money(m.unitPrice)}/${m.unit}`) : null));
        }))
        : h('div', { class: 'alt-none' }, 'No matching product')))));
  }
  if (item.product?.url) {
    out.push(h('a', { class: 'product-link', href: item.product.url, target: '_blank', rel: 'noopener' },
      `View at ${shortStore(item.store)}`, icon('external')));
  }
  return out;
}

/** "PAK'nSAVE Lower Hutt" stays; "New World (Thorndon)" -> "New World Thorndon". */
const shortStore = (label) => (label || '').replace(/\s*\((.*)\)\s*$/, ' $1');

function renderByStore(data) {
  const groups = new Map();
  for (const item of data.items) {
    const key = item.storeId || '_missing';
    if (!groups.has(key)) groups.set(key, { label: item.store || 'Not found', items: [], total: 0 });
    const g = groups.get(key);
    g.items.push(item);
    g.total += item.lineTotal || 0;
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => (a === '_missing') - (b === '_missing'));
  els.storeGroups.replaceChildren(...ordered.map(([id, g]) => h('section', { class: `store-group${id === '_missing' ? ' missing' : ''}` },
    h('header', {},
      id === '_missing' ? icon('alert') : storeDot(id),
      h('h3', { title: g.label }, shortStore(g.label)),
      id !== '_missing' && h('span', { class: 'sub' }, money(g.total))),
    h('ul', {}, g.items.map((item) => h('li', {},
      h('label', {},
        id !== '_missing' && h('input', { type: 'checkbox', 'aria-label': `Got ${item.item}` }),
        h('span', { class: 'g-name' },
          `${item.item.replace(/\s+x\d+$/i, '')}${item.quantity > 1 ? ` ×${item.quantity}` : ''}`,
          item.product && h('small', {}, `${item.product.title}${item.product.size ? ` · ${item.product.size}` : ''}`))),
      id !== '_missing' && h('span', { class: 'g-price' }, money(item.lineTotal))))),
  )));
}

/* ───────────────────────────── exports ───────────────────────────── */

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toMarkdown(data) {
  const lines = ['# Grocery price comparison', '', `_${new Date(data.generatedAt).toLocaleString()}_`, ''];
  lines.push('| Item | Price | Unit price | Store | Product |', '| --- | ---: | ---: | --- | --- |');
  for (const i of data.items) {
    const product = i.product ? `${i.product.title}${i.product.size ? ` ${i.product.size}` : ''}` : '—';
    const unit = i.unitPrice != null ? `${money(i.unitPrice)}/${i.unitLabel}` : '—';
    lines.push(`| ${i.item} | ${money(i.price)} | ${unit} | ${i.store || '—'} | ${product} |`);
  }
  lines.push('', `**Best mix: ${money(data.mixedTotal)}**`, '');
  for (const t of data.storeTotals) {
    lines.push(`- All from ${t.label}: ${money(t.total)}${t.missing ? ` (${t.missing} not found)` : ''}`);
  }
  const notes = data.items.flatMap((i) => (i.notes || []).map((n) => `- **${i.item}**: ${n}`));
  if (notes.length) lines.push('', '## Notes', '', ...notes);
  return lines.join('\n');
}

function toText(data) {
  const lines = [`Grocery Compare: best mix ${money(data.mixedTotal)}`, ''];
  for (const i of data.items) {
    lines.push(`${i.item}: ${money(i.price)} at ${i.store || '—'}${i.product ? ` (${i.product.title})` : ''}`);
  }
  return lines.join('\n');
}

function toCsv(data) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['Item', 'Qty', 'Price', 'Line total', 'Unit price', 'Store', 'Product', 'Size', 'URL']];
  for (const i of data.items) {
    rows.push([i.item, i.quantity, i.price, i.lineTotal, i.unitPrice, i.store,
      i.product?.title || '', i.product?.size || '', i.product?.url || '']);
  }
  // BOM so Excel opens it as UTF-8.
  return `\uFEFF${rows.map((r) => r.map(esc).join(',')).join('\r\n')}`;
}

async function exportAs(kind) {
  const data = state.result;
  if (!data) return;
  if (kind === 'copy') {
    try { await navigator.clipboard.writeText(toText(data)); toast('Copied to clipboard'); } catch { toast('Couldn\'t copy. Try Save instead.'); }
  } else if (kind === 'csv') download('grocery-comparison.csv', toCsv(data), 'text/csv');
  else if (kind === 'md') download('grocery-comparison.md', toMarkdown(data), 'text/markdown');
  else if (kind === 'json') download('grocery-comparison.json', JSON.stringify(data, null, 2), 'application/json');
}

/* ───────────────────────────── wiring ───────────────────────────── */

els.addForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (addLines(els.addInput.value)) els.addInput.value = '';
  els.addInput.focus();
});
// Pasting several lines into the add box adds them all.
els.addInput.addEventListener('paste', (e) => {
  const text = e.clipboardData?.getData('text') || '';
  if (!/\r?\n/.test(text.trim())) return;
  e.preventDefault();
  toast(`Added ${plural(addLines(text), 'item')}`);
});

els.example.addEventListener('click', () => addLines('3L milk\n6 eggs\n500g butter\ncocoa powder\n1kg sugar\n1kg flour'));
els.clear.addEventListener('click', () => {
  const previous = state.items;
  state.items = [];
  saveList();
  renderItems();
  toast(`Cleared ${plural(previous.length, 'item')}`);
});

els.importBtn.addEventListener('click', () => els.file.click());
els.file.addEventListener('change', () => {
  if (els.file.files[0]) importFile(els.file.files[0]);
  els.file.value = '';
});

els.pasteBtn.addEventListener('click', () => {
  els.paste.value = '';
  els.pasteReplace.checked = false;
  els.pasteDialog.showModal();
  els.paste.focus();
});
els.pasteDialog.addEventListener('close', () => {
  if (els.pasteDialog.returnValue !== 'add') return;
  const n = addLines(els.paste.value, { replace: els.pasteReplace.checked });
  if (n) toast(`Added ${plural(n, 'item')}`);
});

// Drop a file anywhere in the window.
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  els.dropOverlay.hidden = false;
});
window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) els.dropOverlay.hidden = true;
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.dropOverlay.hidden = true;
  const file = e.dataTransfer?.files?.[0];
  if (file) importFile(file);
});

els.run.addEventListener('click', runComparison);
els.retry.addEventListener('click', runComparison);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runComparison(); }
});

const persistSettings = () => save(STORAGE.settings, readSettings());
for (const el of $$('input[name="store"], input[name="rank"]')) el.addEventListener('change', persistSettings);

for (const b of $$('[data-theme-choice]')) b.addEventListener('click', () => setTheme(b.dataset.themeChoice));

for (const [tab, view, other, otherView] of [
  [els.tabItems, els.viewItems, els.tabStores, els.viewStores],
  [els.tabStores, els.viewStores, els.tabItems, els.viewItems],
]) {
  tab.addEventListener('click', () => {
    tab.setAttribute('aria-selected', 'true');
    other.setAttribute('aria-selected', 'false');
    view.hidden = false;
    otherView.hidden = true;
  });
}

for (const b of $$('[data-export]')) {
  b.addEventListener('click', () => {
    b.closest('details').open = false;
    exportAs(b.dataset.export);
  });
}
document.addEventListener('click', (e) => {
  for (const d of $$('details.menu[open]')) if (!d.contains(e.target)) d.open = false;
});

/* ─────────────────────────── stores & location ─────────────────────────── */

const RAD = Math.PI / 180;
function distanceKm(a, b) {
  const h1 = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2
    + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h1));
}
const km = (d) => (d < 10 ? `${d.toFixed(1)} km` : `${Math.round(d)} km`);

/** Stores of a chain, nearest first when the location is known. */
function sortedStores(chain) {
  const list = state.chains?.[chain] || [];
  if (!state.location) return list.map((s) => ({ ...s, d: null }));
  return list
    .filter((s) => s.lat != null)
    .map((s) => ({ ...s, d: distanceKm(state.location, s) }))
    .sort((a, b) => a.d - b.d);
}

/** The store each chain will use: the user's pick, otherwise the nearest. */
function resolvedStoreIds() {
  const out = {};
  for (const id of FOODSTUFFS) {
    const list = state.chains?.[id] || [];
    const pick = state.picks[id];
    if (pick && list.some((s) => s.id === pick)) out[id] = pick;
    else if (state.location && list.length) out[id] = sortedStores(id)[0]?.id;
  }
  return out;
}

function renderLocation() {
  const loc = state.location;
  if (!loc) {
    els.locLabel.replaceChildren('Location not set');
    els.locChange.textContent = 'Set location';
    return;
  }
  els.locLabel.replaceChildren('Near ', h('strong', {}, loc.label),
    ...(loc.source === 'ip' ? [h('small', {}, ' · estimated')] : []));
  els.locLabel.title = loc.source === 'ip'
    ? 'Estimated from your internet connection. This can be wrong by tens of kilometres.'
    : loc.detail || loc.label;
  els.locChange.textContent = 'Change';
}

function renderPickers() {
  const active = new Set($$('input[name="store"]:checked').map((i) => i.value));
  els.storesField.hidden = !FOODSTUFFS.some((id) => active.has(id));

  for (const id of FOODSTUFFS) {
    const select = els.pick[id];
    select.closest('.store-pick').hidden = !active.has(id);
    if (!state.chains) continue;

    const stores = sortedStores(id);
    const label = (s) => (s.d != null ? `${s.name} · ${km(s.d)}` : s.name);
    const options = [];
    if (stores.length && state.location) {
      options.push(h('option', { value: '' }, `Nearest: ${label(stores[0])}`));
    } else {
      options.push(h('option', { value: '' }, stores.length ? 'Choose a store…' : 'No stores available'));
    }
    for (const s of stores) options.push(h('option', { value: s.id }, label(s)));
    select.replaceChildren(...options);
    select.value = stores.some((s) => s.id === state.picks[id]) ? state.picks[id] : '';
  }

  const ids = resolvedStoreIds();
  const unresolved = FOODSTUFFS.filter((id) => active.has(id) && !ids[id]);
  els.storeHint.textContent = !state.chains
    ? 'Loading the store list. The first time can take about 20 seconds.'
    : unresolved.length ? 'Set your location or choose a store for each chain.' : '';
}

function setLocation(loc, { resetPicks = true } = {}) {
  state.location = loc;
  save(STORAGE.location, loc);
  if (resetPicks) {
    state.picks = { pns: null, nw: null };
    persistSettings();
  }
  els.locPanel.hidden = true;
  renderLocation();
  renderPickers();
}

async function estimateLocation({ quiet = false } = {}) {
  els.locLabel.textContent = 'Finding your location…';
  try {
    const loc = await api('/api/locate');
    setLocation({ lat: loc.lat, lon: loc.lon, label: loc.label, source: 'ip' });
    if (!quiet) toast(`Using stores near ${loc.label}`);
  } catch {
    state.location = null;
    renderLocation();
    els.locPanel.hidden = false;
    els.locInput.focus();
    if (!quiet) toast('Couldn\'t estimate your location. Type your suburb instead.');
  }
}

els.locChange.addEventListener('click', () => {
  els.locPanel.hidden = !els.locPanel.hidden;
  if (!els.locPanel.hidden) els.locInput.focus();
});
els.locAuto.addEventListener('click', () => estimateLocation());

els.locForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = els.locInput.value.trim();
  if (!q) return;
  els.locResults.replaceChildren(h('li', { class: 'none' }, 'Searching…'));
  try {
    const { results } = await api(`/api/geocode?q=${encodeURIComponent(q)}`);
    if (!results.length) {
      els.locResults.replaceChildren(h('li', { class: 'none' }, `No New Zealand place called "${q}". Try a suburb, town or postcode.`));
      return;
    }
    els.locResults.replaceChildren(...results.map((r) => h('li', {},
      h('button', {
        type: 'button',
        onclick: () => {
          setLocation({ lat: r.lat, lon: r.lon, label: r.label, detail: r.detail, source: 'place' });
          els.locResults.replaceChildren();
          els.locInput.value = '';
          const ids = resolvedStoreIds();
          const names = FOODSTUFFS.map((id) => state.chains?.[id]?.find((s) => s.id === ids[id])?.name).filter(Boolean);
          toast(names.length ? `Nearest: ${names.join(' and ')}` : `Location set to ${r.label}`);
        },
      }, r.label, h('small', {}, r.detail)))));
  } catch (err) {
    els.locResults.replaceChildren(h('li', { class: 'none' }, err.message));
  }
});

for (const id of FOODSTUFFS) {
  els.pick[id].addEventListener('change', () => {
    state.picks[id] = els.pick[id].value || null;
    persistSettings();
  });
}
for (const el of $$('input[name="store"]')) el.addEventListener('change', renderPickers);

async function loadStores() {
  renderPickers();
  try {
    const data = await api('/api/stores');
    const chains = {};
    for (const c of data.chains) chains[c.id] = c.stores || [];
    state.chains = chains;
    const failed = data.chains.filter((c) => !c.stores?.length).map((c) => c.chain);
    renderPickers();
    if (failed.length) els.storeHint.textContent = `Couldn't load the ${failed.join(' and ')} store list. Comparing will try again.`;
  } catch (err) {
    els.storeHint.textContent = `Couldn't load the store list: ${err.message}`;
  }
}

/* ───────────────────────────── start ───────────────────────────── */

let savedTheme = 'system';
try { savedTheme = localStorage.getItem(STORAGE.theme) || 'system'; } catch { /* storage blocked */ }
setTheme(savedTheme);
applySettings(load(STORAGE.settings, null));
renderItems();
renderLocation();
loadStores();
if (!state.location) estimateLocation({ quiet: true });
if (state.result?.items) {
  renderResults(state.result);
  showPane('results');
} else {
  showPane('empty');
}
