import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { avatarColor, avatarColors, avatarInitials } from './avatar';

describe('initial avatars', () => {
  test.each([['Himanshu', 'H'], ['Rahul Patel', 'RP'], ['  rahul   kumar patel ', 'RP'], ['(Asha) Rao', 'AR'], ['हिमांशु पटेल', 'हप'], ['', '?'], ['  ', '?'], [null, '?'], [undefined, '?'], ['—', '?']])('%s → %s', (name, expected) => expect(avatarInitials(name)).toBe(expected));
  test.each([['Vehicle entry', 'V'], ['Maintenance', 'M'], ['Notice', 'N'], ['Visitor', 'V'], ['GJ 01 AB 1234', 'G']])('a record: %s → %s', (name, expected) => expect(avatarInitials(name, true)).toBe(expected));
  test('the same record always has the same colour, whatever its case or spacing', () => {
    expect(avatarColor('Rahul Patel')).toBe(avatarColor(' rahul  PATEL '));
    expect(new Set(['Asha', 'Bela', 'Chet', 'Dev', 'Esha', 'Farah', 'Gita', 'Hari'].map(avatarColor)).size).toBeGreaterThan(4);
    expect(avatarColor(null)).toBe(avatarColor(''));
  });
  test('white text is readable on every colour', () => {
    const light = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(value => value <= .03928 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0);
    for (const color of [...avatarColors, avatarColor('')]) expect(1.05 / (light(color) + .05), color).toBeGreaterThanOrEqual(4.5);
  });
  test('the Resident App uses the same rules', () => {
    const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
    expect(read('../app/src/avatar.ts')).toBe(read('src/avatar.ts'));
  });
});
