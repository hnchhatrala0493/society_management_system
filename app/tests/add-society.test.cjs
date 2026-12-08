const { test } = require('node:test');
const assert = require('node:assert/strict');
const { choose, complete, levels, matching } = require('../src/utils/addSociety.ts');

const option = id => ({ id, label: id });
const full = Object.fromEntries(levels.map(level => [level, option(level)]));

test('changing the society clears the block and the flat; changing the block clears the flat', () => {
  assert.equal(complete(full), true);
  assert.deepEqual(Object.keys(choose(full, 'society', option('other'))), ['country', 'state', 'city', 'society']);
  assert.deepEqual(Object.keys(choose(full, 'block', option('other'))), ['country', 'state', 'city', 'society', 'block']);
  assert.deepEqual(Object.keys(choose(full, 'country', option('other'))), ['country']);
  assert.equal(choose(full, 'flat', option('other')).block.id, 'block');
  assert.equal(complete(choose(full, 'block', option('other'))), false);
});
test('choosing the same value again keeps the rest; a value can be removed', () => {
  assert.equal(choose(full, 'society', option('society')), full);
  assert.deepEqual(Object.keys(choose(full, 'flat', undefined)), ['country', 'state', 'city', 'society', 'block']);
});
test('search looks in the name and the location', () => {
  const items = [{ id: '1', label: 'Palm Residency', detail: 'Ring Road, Surat' }, { id: '2', label: 'A-101' }];
  assert.deepEqual([matching(items, 'surat palm').length, matching(items, 'a-10')[0].id, matching(items, ' ').length, matching(items, 'zzz').length], [1, '2', 2, 0]);
});
