/**
 * Importing shopping lists from files.
 *
 * Handles plain text, CSV/TSV (any delimiter) and XLSX. XLSX is a zip of XML,
 * so it is read with Node's built-in zlib — no dependencies.
 */
import { inflateRawSync } from 'node:zlib';
import { parseListItem } from './list.mjs';

const DELIMITERS = [',', ';', '\t', '|'];

/**
 * Parse a CSV/TSV blob into an array of rows (arrays of strings).
 * Handles quoted fields, escaped quotes and embedded newlines.
 */
export function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  const src = text.replace(/^\uFEFF/, ''); // strip BOM
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"') { inQuotes = true; i++; continue; }
    if (ch === delimiter) { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += ch; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Guess the delimiter by counting candidates in the first few lines. */
export function sniffDelimiter(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  let best = ',';
  let bestScore = -1;
  for (const d of DELIMITERS) {
    const counts = lines.map((l) => l.split(d).length - 1);
    const total = counts.reduce((a, b) => a + b, 0);
    if (total === 0) continue;
    // Favour a delimiter that appears the same number of times on every line.
    const consistent = counts.every((c) => c === counts[0]) ? 2 : 1;
    const score = total * consistent;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

/** Minimal zip reader: returns a map of entry name -> Buffer. */
export function readZip(buffer) {
  const entries = new Map();
  // End of central directory record.
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0 && i > buffer.length - 22 - 65536; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip file (no end-of-central-directory record).');

  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);

  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLen);

    // Local header: the payload starts after its own name and extra fields.
    const lNameLen = buffer.readUInt16LE(localOffset + 26);
    const lExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);

    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`Unsupported zip compression method ${method} for ${name}`);

    entries.set(name, data);
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Pull every <t> text run out of an XML fragment. */
function xmlText(xml) {
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m;
  while ((m = re.exec(xml))) {
    if (m[1] !== undefined) out += m[1];
  }
  return decodeXml(out);
}

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

/** Column index -> letters (0 -> A, 26 -> AA). */
function colName(index) {
  let name = '';
  let n = index;
  while (n >= 0) {
    name = String.fromCharCode(65 + (n % 26)) + name;
    n = Math.floor(n / 26) - 1;
  }
  return name;
}

/**
 * Read an XLSX workbook into rows of strings.
 *
 * @param {Buffer} buffer
 * @param {number} [sheetIndex] which sheet to read (0 = first)
 */
export function parseXlsx(buffer, sheetIndex = 0) {
  const zip = readZip(buffer);

  // Shared strings.
  const shared = [];
  const sharedXml = zip.get('xl/sharedStrings.xml');
  if (sharedXml) {
    const text = sharedXml.toString('utf8');
    const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = siRe.exec(text))) shared.push(xmlText(m[1]));
  }

  // Which sheet file is the one we want?
  const workbook = zip.get('xl/workbook.xml')?.toString('utf8') || '';
  const rels = zip.get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '';
  const sheets = [...workbook.matchAll(/<sheet[^>]*name="([^"]*)"[^>]*r:id="([^"]*)"/g)]
    .map((m) => ({ name: decodeXml(m[1]), rid: m[2] }));
  const relMap = new Map(
    [...rels.matchAll(/<Relationship[^>]*Id="([^"]*)"[^>]*Target="([^"]*)"/g)].map((m) => [m[1], m[2]]),
  );

  let sheetPath = null;
  let sheetName = `Sheet${sheetIndex + 1}`;
  if (sheets.length) {
    const sheet = sheets[Math.min(sheetIndex, sheets.length - 1)];
    sheetName = sheet.name;
    const target = relMap.get(sheet.rid) || '';
    sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  if (!sheetPath || !zip.get(sheetPath)) {
    const fallback = [...zip.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort();
    if (!fallback.length) throw new Error('This workbook has no readable worksheets.');
    sheetPath = fallback[Math.min(sheetIndex, fallback.length - 1)];
  }

  const sheetXml = zip.get(sheetPath).toString('utf8');
  const rows = [];
  const rowRe = /<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g;
  let rowMatch;
  while ((rowMatch = rowRe.exec(sheetXml))) {
    const cells = [];
    // Self-closing cells (<c r="A1" s="1"/>) must be matched before the
    // open/close form, or they swallow the following cell.
    const cellRe = /<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch;
    while ((cellMatch = cellRe.exec(rowMatch[1]))) {
      const attrs = cellMatch[1] || '';
      const inner = cellMatch[2] || '';
      const ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1];
      const type = (attrs.match(/t="([^"]+)"/) || [])[1];
      let value = '';
      if (type === 'inlineStr') {
        value = xmlText(inner);
      } else {
        const v = (inner.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/) || [])[1];
        if (v !== undefined) {
          if (type === 's') value = shared[Number(v)] ?? '';
          else value = decodeXml(v);
        }
      }
      let col = 0;
      if (ref) {
        for (const ch of ref) col = col * 26 + (ch.charCodeAt(0) - 64);
        col -= 1;
      } else {
        col = cells.length;
      }
      cells[col] = value;
    }
    for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = '';
    rows.push(cells.map((c) => String(c ?? '').trim()));
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/**
 * Read a file into rows of strings, whatever its format.
 *
 * @param {Buffer} buffer raw file contents
 * @param {string} filename used to pick the parser
 * @returns {{rows: string[][], format: string, sheets?: string[]}}
 */
export function readFileRows(buffer, filename = '') {
  const lower = filename.toLowerCase();

  if (lower.endsWith('.xlsx') || (buffer.length > 4 && buffer.readUInt32LE(0) === 0x04034b50)) {
    const rows = parseXlsx(buffer);
    return { rows, format: 'xlsx' };
  }
  if (lower.endsWith('.xls')) {
    throw new Error(
      'Legacy .xls files are not supported. Open it in Excel or Numbers and save as .xlsx or .csv.',
    );
  }
  const text = buffer.toString('utf8');
  const delimiter = sniffDelimiter(text);
  const rows = parseDelimited(text, delimiter);
  const multiLine = rows.length > 1 && rows.some((r) => r.length > 1);
  return { rows, format: multiLine ? (delimiter === '\t' ? 'tsv' : 'csv') : 'text' };
}

/** Column headers that identify the item column. */
const ITEM_HEADERS = ['item', 'items', 'product', 'productname', 'name', 'description', 'grocery', 'groceries', 'shoppinglist', 'thing', 'food'];
const QTY_HEADERS = ['qty', 'quantity', 'count', 'amount', 'number', 'num', 'no', 'howmany', 'packs', 'packcount'];

/**
 * Turn spreadsheet rows into shopping-list items.
 *
 * Understands a header row with columns such as "Item" and "Quantity", and
 * falls back to treating the first column as the item list.
 *
 * @param {string[][]} rows
 * @returns {{items: Array, headers: string[], itemColumn: number, qtyColumn: number, skipped: string[]}}
 */
export function rowsToItems(rows) {
  const skipped = [];
  if (!rows || !rows.length) return { items: [], headers: [], itemColumn: 0, qtyColumn: -1, skipped };

  const first = rows[0].map((c) => String(c || '').toLowerCase().replace(/[^a-z]/g, ''));
  const hasHeader = first.some((c) => ITEM_HEADERS.includes(c) || QTY_HEADERS.includes(c));

  let headers = [];
  let itemColumn = 0;
  let qtyColumn = -1;
  let body = rows;

  if (hasHeader) {
    headers = rows[0].map((c) => String(c || '').trim());
    const itemIdx = first.findIndex((c) => ITEM_HEADERS.includes(c));
    const qtyIdx = first.findIndex((c) => QTY_HEADERS.includes(c));
    itemColumn = itemIdx >= 0 ? itemIdx : 0;
    qtyColumn = qtyIdx >= 0 ? qtyIdx : -1;
    body = rows.slice(1);
  } else {
    headers = rows[0].map((c, i) => `Column ${colName(i)}`);
  }

  const items = [];
  for (const row of body) {
    const rawItem = String(row[itemColumn] ?? '').trim();
    if (!rawItem) continue;
    if (rawItem.startsWith('#')) { skipped.push(rawItem); continue; }
    if (/^(total|subtotal|sum|grand total)\b/i.test(rawItem)) { skipped.push(rawItem); continue; }
    if (/^[-=*_]{2,}$/.test(rawItem)) { skipped.push(rawItem); continue; }

    const parsed = parseListItem(rawItem);
    if (!parsed) { skipped.push(rawItem); continue; }

    // A quantity column wins; otherwise keep the "x2" suffix the item carried.
    let qty = parsed.qty;
    let raw = parsed.raw;
    if (qtyColumn >= 0) {
      const q = Number(String(row[qtyColumn] ?? '').replace(/[^\d.]/g, ''));
      if (Number.isFinite(q) && q > 0) {
        qty = Math.floor(q);
        raw = qty > 1 ? `${parsed.raw.replace(/\s+x\d+$/i, '')} x${qty}` : parsed.raw.replace(/\s+x\d+$/i, '');
      }
    }
    items.push({ ...parsed, qty, raw });
  }

  return { items, headers, itemColumn, qtyColumn, skipped };
}

/**
 * Import a file (text, csv, tsv or xlsx) into shopping-list items.
 */
export function importFile(buffer, filename) {
  const { rows, format } = readFileRows(buffer, filename);
  const result = rowsToItems(rows);
  return { ...result, format };
}

/** Import plain text: one item per line. */
export function importText(text) {
  const lines = String(text).split(/\r?\n/);
  const items = [];
  const skipped = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) { skipped.push(trimmed); continue; }
    const parsed = parseListItem(trimmed);
    if (parsed) items.push(parsed);
    else skipped.push(trimmed);
  }
  return { items, skipped, headers: [], itemColumn: 0, qtyColumn: -1, format: 'text' };
}
