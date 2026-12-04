import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDelimited, sniffDelimiter, parseXlsx, readZip,
  rowsToItems, importFile, importText,
} from '../src/import.mjs';
import { SAMPLE_XLSX_BASE64 } from './fixture-xlsx.mjs';

const xlsxBuffer = () => Buffer.from(SAMPLE_XLSX_BASE64, 'base64');

test('parseDelimited handles quotes and embedded separators', () => {
  const rows = parseDelimited('a,b\n"x,1",y\n"he said ""hi""",z', ',');
  assert.deepEqual(rows, [
    ['a', 'b'],
    ['x,1', 'y'],
    ['he said "hi"', 'z'],
  ]);
});

test('parseDelimited handles embedded newlines in quotes', () => {
  const rows = parseDelimited('a,b\n"line1\nline2",c', ',');
  assert.deepEqual(rows[1], ['line1\nline2', 'c']);
});

test('sniffDelimiter finds tabs and semicolons', () => {
  assert.equal(sniffDelimiter('Item\tQty\nMilk\t2'), '\t');
  assert.equal(sniffDelimiter('Item;Qty\nMilk;2'), ';');
  assert.equal(sniffDelimiter('Item,Qty\nMilk,2'), ',');
});

test('rowsToItems reads an Item/Quantity header', () => {
  const { items, itemColumn, qtyColumn } = rowsToItems([
    ['Item', 'Quantity', 'Notes'],
    ['3L Milk', '2', 'tip'],
    ['500g Butter', '1', ''],
  ]);
  assert.equal(itemColumn, 0);
  assert.equal(qtyColumn, 1);
  assert.equal(items.length, 2);
  assert.equal(items[0].qty, 2);
  assert.equal(items[0].raw, '3L Milk x2');
  assert.equal(items[1].qty, 1);
});

test('rowsToItems falls back to the first column without a header', () => {
  const { items } = rowsToItems([
    ['3L Milk'],
    ['500g Butter'],
  ]);
  assert.equal(items.length, 2);
  assert.equal(items[0].name, 'Milk');
});

test('rowsToItems skips comments and total rows', () => {
  const { items, skipped } = rowsToItems([
    ['Item', 'Qty'],
    ['# a note', ''],
    ['3L Milk', '1'],
    ['Total', ''],
  ]);
  assert.equal(items.length, 1);
  assert.equal(skipped.length, 2);
});

test('rowsToItems keeps the quantity suffix when there is no quantity column', () => {
  const { items } = rowsToItems([
    ['3L Milk'],
    ['500g Butter x2'],
  ]);
  assert.equal(items[1].qty, 2);
  assert.equal(items[1].raw, '500g Butter x2');
});

test('readZip lists xlsx entries', () => {
  const zip = readZip(xlsxBuffer());
  assert.ok(zip.has('xl/workbook.xml'));
  assert.ok(zip.has('xl/worksheets/sheet1.xml'));
  assert.ok(zip.has('xl/sharedStrings.xml'));
});

test('parseXlsx reads the sheet into rows', () => {
  const rows = parseXlsx(xlsxBuffer());
  assert.deepEqual(rows[0], ['Item', 'Quantity', 'Notes']);
  assert.deepEqual(rows[1], ['3L Milk', '2', 'tiptoe']);
  assert.ok(rows.some((r) => r[0] === '500g Butter'));
});

test('importFile reads an xlsx workbook end to end', () => {
  const result = importFile(xlsxBuffer(), 'list.xlsx');
  assert.equal(result.format, 'xlsx');
  assert.deepEqual(result.headers, ['Item', 'Quantity', 'Notes']);
  assert.deepEqual(result.items.map((i) => i.name), ['Milk', 'Eggs', 'Butter', 'Sugar']);
  assert.equal(result.items[0].qty, 2);
  assert.equal(result.items[2].qty, 3);
});

test('importFile reads a csv file', () => {
  const csv = Buffer.from('Item,Quantity\n3L Milk,2\n500g Butter,1\n');
  const result = importFile(csv, 'list.csv');
  assert.equal(result.format, 'csv');
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].qty, 2);
});

test('importFile reads a tsv file', () => {
  const tsv = Buffer.from('Item\tQty\n3L Milk\t2\n');
  const result = importFile(tsv, 'list.tsv');
  assert.equal(result.format, 'tsv');
  assert.equal(result.items[0].qty, 2);
});

test('importFile rejects legacy xls with a clear message', () => {
  assert.throws(
    () => importFile(Buffer.from('dummy'), 'list.xls'),
    /Legacy .xls files are not supported/,
  );
});

test('importText reads one item per line and skips comments', () => {
  const result = importText('# my list\n3L Milk\n\n500g Butter x2\n');
  assert.equal(result.items.length, 2);
  assert.equal(result.items[1].qty, 2);
  assert.equal(result.skipped.length, 1);
});
