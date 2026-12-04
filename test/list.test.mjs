import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSize, sizesMatch, parseListItem, parseList } from '../src/list.mjs';
import { matchItem } from '../src/match.mjs';
import { makeProduct, deriveUnitPrice } from '../src/product.mjs';

const prod = (over = {}) => makeProduct({
  id: 'x1', brand: '', name: '', title: '', sizeText: '', price: 1,
  available: true, categories: [], ...over,
});

test('parseSize handles weights, volumes and packs', () => {
  assert.deepEqual(parseSize('500g'), { kind: 'weight', value: 500, unit: 'g', raw: '500g' });
  assert.deepEqual(parseSize('1kg'), { kind: 'weight', value: 1000, unit: 'g', raw: '1kg' });
  assert.deepEqual(parseSize('1.5kg'), { kind: 'weight', value: 1500, unit: 'g', raw: '1.5kg' });
  assert.deepEqual(parseSize('3L'), { kind: 'volume', value: 3000, unit: 'ml', raw: '3l' });
  assert.deepEqual(parseSize('3 l'), { kind: 'volume', value: 3000, unit: 'ml', raw: '3 l' });
  assert.deepEqual(parseSize('6pk'), { kind: 'pack', value: 6, unit: 'pk', raw: '6pk' });
  assert.deepEqual(parseSize('500ml'), { kind: 'volume', value: 500, unit: 'ml', raw: '500ml' });
  assert.equal(parseSize('500'), null);
  assert.equal(parseSize(''), null);
});

test('sizesMatch compares like with like', () => {
  assert.ok(sizesMatch(parseSize('1kg'), parseSize('1000g')));
  assert.ok(sizesMatch(parseSize('1.5kg'), parseSize('1500g')));
  assert.ok(!sizesMatch(parseSize('1kg'), parseSize('500g')));
  assert.ok(!sizesMatch(parseSize('1kg'), parseSize('1L')));
});

test('parseListItem pulls the pack size out of the name', () => {
  const milk = parseListItem('3L Milk');
  assert.equal(milk.name, 'Milk');
  assert.equal(milk.size.kind, 'volume');
  assert.equal(milk.size.value, 3000);

  const eggs = parseListItem('6 Eggs');
  assert.equal(eggs.size.kind, 'pack');
  assert.equal(eggs.size.value, 6);

  const cocoa = parseListItem('Cocoa Powder');
  assert.equal(cocoa.size, null);
  assert.deepEqual(cocoa.words, ['cocoa', 'powder']);
});

test('parseListItem supports a trailing quantity', () => {
  const item = parseListItem('500g Butter x2');
  assert.equal(item.qty, 2);
  assert.equal(item.name, 'Butter');
});

test('parseList skips comments and blank lines', () => {
  const items = parseList('# a comment\n\n1kg Sugar\n\n# another\n500g Butter');
  assert.equal(items.length, 2);
  assert.equal(items[0].raw, '1kg Sugar');
});

test('a 500g request does not match a 250g product', () => {
  const item = parseListItem('500g Butter');
  const pool = [prod({ title: 'Anchor Butter', name: 'Butter', sizeText: '250g' })];
  assert.equal(matchItem(item, pool).matches.length, 0);
});

test('a 500g request matches a 500g product', () => {
  const item = parseListItem('500g Butter');
  const pool = [prod({ title: 'Anchor Butter', name: 'Butter', sizeText: '500g', price: 9.29 })];
  const { matches } = matchItem(item, pool);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].product.price, 9.29);
});

test('spreads are excluded from a butter request', () => {
  const item = parseListItem('500g Butter');
  const pool = [
    prod({ title: 'Pams Buttery Spread', name: 'Buttery Spread', sizeText: '500g', price: 4.19, categories: ['Margarine & Spreads'] }),
    prod({ title: 'Pams Pure Butter', name: 'Pure Butter', sizeText: '500g', price: 7.29, categories: ['Butter'] }),
  ];
  const { matches, excluded } = matchItem(item, pool);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].product.title, 'Pams Pure Butter');
  assert.equal(excluded[0].product.title, 'Pams Buttery Spread');
});

test('peanut butter does not win a butter request', () => {
  const item = parseListItem('500g Butter');
  const pool = [
    prod({ title: 'Nut Brothers Peanut Butter', name: 'Peanut Butter', sizeText: '500g', price: 6.49, categories: ['Nut Butters'] }),
    prod({ title: 'Anchor Butter', name: 'Butter', sizeText: '500g', price: 9.70, categories: ['Butter'] }),
  ];
  const { matches } = matchItem(item, pool);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].product.title, 'Anchor Butter');
});

test('chocolate milk does not match a milk request', () => {
  const item = parseListItem('3L Milk');
  const pool = [
    prod({ title: 'Nippy’s Chocolate Flavoured Milk', name: 'Chocolate Flavoured Milk', sizeText: '375ml', price: 3.49 }),
    prod({ title: 'Pams Value Standard Milk', name: 'Standard Milk', sizeText: '3l', price: 6.97, categories: ['Fresh Milk'] }),
  ];
  const { matches } = matchItem(item, pool);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].product.title, 'Pams Value Standard Milk');
});

test('a 6-pack request matches 6pk and not 12pk', () => {
  const item = parseListItem('6 Eggs');
  const pool = [
    prod({ title: 'Woodland Free Range Grade 6 Eggs', name: 'Free Range Grade 6 Eggs', sizeText: '6pk', price: 4.69, categories: ['Free Range Eggs'] }),
    prod({ title: 'Rise N Shine Pack Colony Caged Eggs Size 7', name: 'Pack Colony Caged Eggs Size 7', sizeText: '12pk', price: 5.69, categories: ['Barn Eggs'] }),
  ];
  const { matches } = matchItem(item, pool);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].product.sizeText, '6pk');
});

test('cocoa powder does not match chocolate chips', () => {
  const item = parseListItem('Cocoa Powder');
  const pool = [
    prod({ title: 'Pams Dark Compound Chocolate Chips', name: 'Dark Compound Chocolate Chips', sizeText: '400g', price: 4.39, categories: ['Cocoa & Cooking Chocolate'] }),
    prod({ title: 'Pams Cocoa Powder', name: 'Cocoa Powder', sizeText: '250g', price: 6.29, categories: ['Cocoa & Cooking Chocolate'] }),
  ];
  const { matches } = matchItem(item, pool);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].product.title, 'Pams Cocoa Powder');
});

test('deriveUnitPrice works from a size', () => {
  const p = prod({ title: 'Pams Raw Sugar', name: 'Raw Sugar', sizeText: '1kg', price: 1.99 });
  assert.deepEqual(deriveUnitPrice(p), { value: 0.2, unit: '100g' });
});
