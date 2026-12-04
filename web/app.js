/* grocery-compare GUI */

const $ = (sel) => document.querySelector(sel);
const els = {
  status: $('#status'),
  run: $('#run'),
  items: $('#items'),
  count: $('#item-count'),
  dropzone: $('#dropzone'),
  file: $('#file'),
  importStatus: $('#import-status'),
  paste: $('#paste'),
  addForm: $('#add-form'),
  addInput: $('#add-input'),
  example: $('#example'),
  clear: $('#clear'),
  storeSelect: $('#store-select'),
  rank: $('#rank'),
  empty: $('#empty'),
  results: $('#results'),
  summary: $('#summary'),
  tableBody: $('#result-table tbody'),
  notes: $('#notes'),
  toast: $('#toast'),
};

const state = {
  items: [],          // [{ raw, name?, qty?, size? }]
  result: null,
  storeChains: [],
};

/* ───────────────────────────── helpers ───────────────────────────── */

const money = (n) => (n == null ? '—' : `$${n.toFixed(2)}`);

function setStatus(text, kind = '') {
  els.status.textContent = text;
  els.status.className = `status ${kind}`;
}

let toastTimer;
function toast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2600);
}

function selectedStores() {
  return [...document.querySelectorAll('input[name="store"]:checked')].map((i) => i.value);
}

async function api(path, options) {
  const res = await fetch(path, options);
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { error: text.slice(0, 300) }; }
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

/* ─────────────────────────── list rendering ─────────────────────────── */

function renderItems() {
  els.items.innerHTML = '';
  state.items.forEach((item, index) => {
    const li = document.createElement('li');
    if (item.specialist) li.classList.add('specialist');

    const text = document.createElement('span');
    text.className = 'item-text';
    text.textContent = item.raw;
    text.title = item.raw;
    li.appendChild(text);

    if (item.size) {
      const size = document.createElement('span');
      size.className = 'item-size';
      size.textContent = item.size.raw;
      li.appendChild(size);
    }
    if (item.qty > 1) {
      const qty = document.createElement('span');
      qty.className = 'item-qty';
      qty.textContent = `×${item.qty}`;
      li.appendChild(qty);
    }

    const remove = document.createElement('button');
    remove.className = 'icon-btn';
    remove.type = 'button';
    remove.title = 'Remove';
    remove.setAttribute('aria-label', `Remove ${item.raw}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      state.items.splice(index, 1);
      renderItems();
    });
    li.appendChild(remove);

    els.items.appendChild(li);
  });

  const n = state.items.length;
  els.count.textContent = `${n} item${n === 1 ? '' : 's'}`;
  els.run.disabled = n === 0;
}

/* ───────────────────────────── importing ───────────────────────────── */

async function importFile(file) {
  setStatus(`Reading ${file.name}…`);
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const data = await api('/api/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filename: file.name, content: btoa(binary) }),
    });

    state.items = data.items.map((i) => ({ raw: i.raw, size: i.size, qty: i.qty }));
    renderItems();

    const label = { xlsx: 'spreadsheet', csv: 'CSV', tsv: 'TSV', text: 'text file' }[data.format] || data.format;
    let msg = `Imported ${data.items.length} item${data.items.length === 1 ? '' : 's'} from ${label}.`;
    if (data.headers?.length) msg += ` Columns: ${data.headers.join(', ')}.`;
    if (data.skipped?.length) msg += ` Skipped ${data.skipped.length} row(s).`;
    els.importStatus.textContent = msg;
    els.importStatus.className = 'import-status ok';
    els.importStatus.hidden = false;
    setStatus('');
  } catch (err) {
    els.importStatus.textContent = `Could not read ${file.name}: ${err.message}`;
    els.importStatus.className = 'import-status err';
    els.importStatus.hidden = false;
    setStatus(err.message, 'error');
  }
}

function parsePasted(text) {
  const items = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const qtyMatch = trimmed.match(/\s*(?:x|×)\s*(\d+)\s*$/i);
    let raw = trimmed;
    let qty = 1;
    if (qtyMatch) {
      qty = Number(qtyMatch[1]);
      raw = trimmed.slice(0, qtyMatch.index).trim();
    }
    const sizeMatch = raw.match(/^(\d+(?:\.\d+)?\s*(?:kg|g|mg|l|ml|pk|packs?|pack|ea|dozen))\s+/i);
    const size = sizeMatch ? { raw: sizeMatch[1].replace(/\s+/g, '').toLowerCase() } : null;
    items.push({ raw: qty > 1 ? `${raw} x${qty}` : raw, qty, size });
  }
  return items;
}

/* ───────────────────────────── comparing ───────────────────────────── */

async function runComparison() {
  const stores = selectedStores();
  if (!state.items.length) return;
  if (!stores.length) { toast('Pick at least one store'); return; }

  els.run.disabled = true;
  setStatus('Scraping prices…', 'busy');
  try {
    const data = await api('/api/compare', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: state.items.map((i) => i.raw),
        stores,
        storeName: els.storeSelect.value || null,
        rankBy: els.rank.value,
      }),
    });
    state.result = data;
    renderResults(data);
    setStatus('');
  } catch (err) {
    setStatus(err.message, 'error');
    toast(err.message);
  } finally {
    els.run.disabled = state.items.length === 0;
  }
}

function renderResults(data) {
  els.empty.hidden = true;
  els.results.hidden = false;

  /* summary cards */
  const cheapest = [...data.storeTotals].filter((t) => t.missing === 0).sort((a, b) => a.total - b.total)[0];
  els.summary.innerHTML = '';

  const cards = [];
  cards.push({
    label: 'Cheapest basket',
    value: money(data.mixedTotal),
    sub: 'best price per item, any store',
    cls: 'best',
  });
  if (cheapest) {
    cards.push({
      label: 'Cheapest single store',
      value: money(cheapest.total),
      sub: `${cheapest.label} — everything from one place`,
    });
  }
  cards.push({
    label: 'Items priced',
    value: `${data.items.filter((i) => i.price != null).length}/${data.items.length}`,
    sub: data.rankBy === 'unit' ? 'ranked by unit price' : 'ranked by total price',
  });

  for (const c of cards) {
    const div = document.createElement('div');
    div.className = `card ${c.cls || ''}`;
    div.innerHTML = `
      <div class="card-label">${escapeHtml(c.label)}</div>
      <div class="card-value ${c.cls === 'best' ? 'good' : ''}">${escapeHtml(String(c.value))}</div>
      <div class="card-sub">${escapeHtml(c.sub)}</div>`;
    els.summary.appendChild(div);
  }

  /* table */
  els.tableBody.innerHTML = '';
  for (const item of data.items) {
    const tr = document.createElement('tr');

    const name = document.createElement('td');
    name.textContent = item.item;
    // Only show the quantity when the item name does not already carry it.
    if (item.quantity > 1 && !/\s+x\d+\s*$/i.test(item.item)) {
      const q = document.createElement('span');
      q.className = 'item-qty';
      q.textContent = ` ×${item.quantity}`;
      name.appendChild(q);
    }
    tr.appendChild(name);

    const price = document.createElement('td');
    price.className = 'num price';
    if (item.product?.wasPrice && item.product.wasPrice > item.price) {
      const was = document.createElement('span');
      was.className = 'price was';
      was.textContent = money(item.product.wasPrice);
      price.appendChild(was);
    }
    price.appendChild(document.createTextNode(money(item.price)));
    tr.appendChild(price);

    const unit = document.createElement('td');
    unit.className = 'num unit';
    unit.textContent = item.unitPrice != null ? `${money(item.unitPrice)}/${item.unitLabel}` : '';
    tr.appendChild(unit);

    const store = document.createElement('td');
    const tag = document.createElement('span');
    tag.className = 'store-tag';
    tag.textContent = item.store || 'no match';
    store.appendChild(tag);
    tr.appendChild(store);

    const product = document.createElement('td');
    product.className = 'product';
    if (item.product) {
      const a = document.createElement('a');
      a.href = item.product.url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = item.product.title + (item.product.size ? ` ${item.product.size}` : '');
      product.appendChild(a);
      if (item.specialist) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = 'specialist';
        product.appendChild(badge);
      }
    } else {
      const span = document.createElement('span');
      span.className = 'miss';
      span.textContent = 'not found';
      product.appendChild(span);
    }
    tr.appendChild(product);

    const actions = document.createElement('td');
    const hasOptions = Object.values(item.options || {}).some((o) => o.matches.length);
    if (hasOptions) {
      const btn = document.createElement('button');
      btn.className = 'expand-btn';
      btn.type = 'button';
      btn.textContent = 'Options';
      btn.addEventListener('click', () => toggleDetail(tr, item, btn));
      actions.appendChild(btn);
    }
    tr.appendChild(actions);

    els.tableBody.appendChild(tr);
  }

  /* notes */
  els.notes.innerHTML = '';
  const allNotes = data.items.flatMap((i) => (i.notes || []).map((n) => ({ item: i.item, note: n })));
  if (allNotes.length) {
    const h = document.createElement('h3');
    h.textContent = 'Notes';
    els.notes.appendChild(h);
    for (const n of allNotes) {
      const div = document.createElement('div');
      div.className = 'note';
      div.innerHTML = `<strong>${escapeHtml(n.item)}</strong> — ${escapeHtml(n.note)}`;
      els.notes.appendChild(div);
    }
  }
}

function toggleDetail(tr, item, btn) {
  const existing = tr.nextElementSibling;
  if (existing?.classList.contains('detail')) {
    existing.remove();
    btn.textContent = 'Options';
    return;
  }
  const detail = document.createElement('tr');
  detail.className = 'detail';
  const td = document.createElement('td');
  td.colSpan = 6;
  const inner = document.createElement('div');
  inner.className = 'detail-inner';

  for (const [storeId, group] of Object.entries(item.options || {})) {
    if (!group.matches?.length) continue;
    const div = document.createElement('div');
    div.className = 'detail-group';
    const h = document.createElement('h4');
    h.textContent = group.store;
    div.appendChild(h);
    const ul = document.createElement('ul');
    for (const m of group.matches) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'd-name';
      name.textContent = `${m.title}${m.size ? ' ' + m.size : ''}`;
      const price = document.createElement('span');
      price.className = 'd-price';
      price.textContent = money(m.price) + (m.unitPrice != null ? ` · ${money(m.unitPrice)}/${m.unit}` : '');
      li.append(name, price);
      ul.appendChild(li);
    }
    div.appendChild(ul);
    inner.appendChild(div);
  }

  td.appendChild(inner);
  detail.appendChild(td);
  tr.after(detail);
  btn.textContent = 'Hide';
}

/* ───────────────────────────── exports ───────────────────────────── */

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function toMarkdown(data) {
  const lines = ['# Grocery price comparison', ''];
  lines.push(`_${new Date(data.generatedAt).toLocaleString()}_`, '');
  lines.push('| Item | Price | Unit price | Store | Product |');
  lines.push('| --- | ---: | ---: | --- | --- |');
  for (const i of data.items) {
    const product = i.product ? `${i.product.title}${i.product.size ? ' ' + i.product.size : ''}` : '—';
    lines.push(`| ${i.item} | ${money(i.price)} | ${i.unitPrice != null ? money(i.unitPrice) + '/' + i.unitLabel : '—'} | ${i.store || '—'} | ${product} |`);
  }
  lines.push('');
  lines.push(`**Mixed basket total: ${money(data.mixedTotal)}**`, '');
  for (const t of data.storeTotals) {
    lines.push(`- All from ${t.label}: ${money(t.total)}${t.missing ? ` (${t.missing} not found)` : ''}`);
  }
  const notes = data.items.flatMap((i) => (i.notes || []).map((n) => `- **${i.item}** — ${n}`));
  if (notes.length) { lines.push('', '## Notes', '', ...notes); }
  return lines.join('\n');
}

function toCsv(data) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['Item', 'Qty', 'Price', 'Unit price', 'Store', 'Product', 'Size', 'URL']];
  for (const i of data.items) {
    rows.push([
      i.item, i.quantity, i.price, i.unitPrice, i.store,
      i.product?.title || '', i.product?.size || '', i.product?.url || '',
    ]);
  }
  return rows.map((r) => r.map(esc).join(',')).join('\n');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/* ───────────────────────────── wiring ───────────────────────────── */

els.dropzone.addEventListener('click', () => els.file.click());
els.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.file.click(); }
});
els.file.addEventListener('change', () => {
  if (els.file.files[0]) importFile(els.file.files[0]);
  els.file.value = '';
});

for (const type of ['dragenter', 'dragover']) {
  els.dropzone.addEventListener(type, (e) => { e.preventDefault(); els.dropzone.classList.add('dragover'); });
}
for (const type of ['dragleave', 'drop']) {
  els.dropzone.addEventListener(type, (e) => { e.preventDefault(); els.dropzone.classList.remove('dragover'); });
}
els.dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) importFile(file);
});
// Stop the browser opening the dropped file anywhere else on the page.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

els.paste.addEventListener('input', () => {
  state.items = parsePasted(els.paste.value);
  renderItems();
});

els.addForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const value = els.addInput.value.trim();
  if (!value) return;
  const [item] = parsePasted(value);
  if (item) state.items.push(item);
  els.addInput.value = '';
  renderItems();
});

els.run.addEventListener('click', runComparison);

els.example.addEventListener('click', () => {
  els.paste.value = '3L Milk\n6 Eggs\n500g Butter\nCocoa Powder\n1kg Sugar\n1kg Flour';
  els.paste.dispatchEvent(new Event('input'));
});

els.clear.addEventListener('click', () => {
  state.items = [];
  els.paste.value = '';
  els.importStatus.hidden = true;
  renderItems();
});

els.rank.addEventListener('change', () => { if (state.result) runComparison(); });
document.querySelectorAll('input[name="store"]').forEach((input) => {
  input.addEventListener('change', () => { if (state.result) runComparison(); });
});
els.storeSelect.addEventListener('change', () => { if (state.result) runComparison(); });

$('#export-md').addEventListener('click', () => {
  if (!state.result) return;
  download('grocery-comparison.md', toMarkdown(state.result), 'text/markdown');
});
$('#export-json').addEventListener('click', () => {
  if (!state.result) return;
  download('grocery-comparison.json', JSON.stringify(state.result, null, 2), 'application/json');
});
$('#export-csv').addEventListener('click', () => {
  if (!state.result) return;
  download('grocery-comparison.csv', toCsv(state.result), 'text/csv');
});
$('#copy').addEventListener('click', async () => {
  if (!state.result) return;
  try {
    await navigator.clipboard.writeText(toMarkdown(state.result));
    toast('Copied to clipboard');
  } catch {
    toast('Clipboard blocked by the browser');
  }
});

/* load the store list in the background */
(async () => {
  try {
    const data = await api('/api/stores');
    state.storeChains = data.chains;
    const groups = new Map();
    for (const chain of data.chains) {
      for (const s of chain.stores || []) {
        if (!groups.has(s.name)) groups.set(s.name, []);
        groups.get(s.name).push(chain.id);
      }
    }
    const names = [...groups.keys()].sort();
    for (const name of names) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      els.storeSelect.appendChild(opt);
    }
    if (!names.length) {
      const opt = document.createElement('option');
      opt.textContent = '(no stores listed)';
      opt.disabled = true;
      els.storeSelect.appendChild(opt);
    }
  } catch {
    /* store list is a nicety, not essential */
  }
})();

renderItems();
