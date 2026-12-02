import { describe, expect, it } from 'vitest';
import { dayPart } from './format';

describe('society-local welcome greeting', () => {
  it.each([['04:59', 'Good Night'], ['05:00', 'Good Morning'], ['12:00', 'Good Afternoon'], ['17:00', 'Good Evening'], ['21:00', 'Good Night']])('%s shows %s', (time, expected) => {
    expect(dayPart('Asia/Kolkata', new Date('2026-07-18T' + time + ':00+05:30'))).toBe(expected);
  });
});
