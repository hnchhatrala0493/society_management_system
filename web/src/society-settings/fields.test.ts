import { expect, test } from 'vitest';
import { display, grouped, isDirty, readDraft, readField, toDraft, type Category, type Field } from './fields';

const field = (more: Partial<Field>): Field => ({ key: 'x', label: 'X', type: 'text', help: null, group: null, min: null, max: null, options: null, optional: false, confirm: null, locked: false, ...more });
const category: Category = { key: 'visitors', path: 'visitors', title: 'Visitors', description: '', icon: 'people', revision: 'r', updatedAt: null, updatedBy: null,
  fields: [field({ key: 'on', type: 'boolean', confirm: { text: 'Stops.', when: 'off' } }), field({ key: 'cap', type: 'integer', min: 1, max: 20, optional: true, group: 'Limits' }), field({ key: 'fee', type: 'money', min: 0, max: 1000, group: 'Limits' })],
  values: { on: true, cap: null, fee: 150 } };

test('a draft round-trips without being dirty', () => {
  const draft = toDraft(category);
  expect(draft).toEqual({ on: true, cap: '', fee: '1.5' });
  expect(isDirty(category, draft)).toBe(false);
  expect(readDraft(category, draft)).toEqual({ values: category.values, errors: {}, warnings: [] });
  expect(grouped(category.fields).map(group => group.fields.length)).toEqual([1, 2]);
});
test('turning a sensitive switch off asks first; turning it on does not', () => {
  expect(readDraft(category, { ...toDraft(category), on: false }).warnings).toHaveLength(1);
  const off = { ...category, values: { ...category.values, on: false } };
  expect(readDraft(off, { ...toDraft(off), on: true }).warnings).toEqual([]);
});
test('inputs are checked', () => {
  const integer = field({ type: 'integer', min: 1, max: 20, optional: true });
  expect(readField(integer, '')).toEqual({ value: null });
  for (const bad of ['0', '21', '-1', '1.5', 'a']) expect(readField(integer, bad).error).toBeTruthy();
  const money = field({ type: 'money', min: 0, max: 100_000 });
  expect(readField(money, '19.99').value).toBe(1999);
  for (const bad of ['', '1.234', '-1', '1001']) expect(readField(money, bad).error).toBeTruthy();
  expect(readField(field({ type: 'phone', optional: true }), '98765 43210').error).toBeUndefined();
  expect(readField(field({ type: 'phone' }), '123').error).toBeTruthy();
  expect(readField(field({ type: 'url' }), 'http://a.example').error).toBeTruthy();
  expect(readField(field({}), '  ').error).toBe('X is required.');
  expect(readField(field({ type: 'list', max: 3 }), 'B1\n\n b2 ').value).toEqual(['B1', 'b2']);
  expect(readField(field({ type: 'list', max: 3 }), 'B1\nb1').error).toBeTruthy();
});
test('history values read as words', () => {
  expect(display({ type: 'choices', options: [['A', 'Alpha']] }, ['A'], 'INR')).toBe('Alpha');
  expect(display({ type: 'integer', options: null }, null, 'INR')).toBe('None');
  expect(display({ type: 'money', options: null }, 150000, 'INR')).toContain('1,500');
});
