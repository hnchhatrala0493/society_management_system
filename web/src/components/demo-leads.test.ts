import { describe, expect, test } from 'vitest';
import { blobErrorMessage, deliveryLabel, emptyFilters, filterParams, filtersValid, leadStatuses, statusLabel } from './demo-leads';

describe('demo lead helpers', () => {
  test('labels match the product pipeline', () => {
    expect(leadStatuses.map(statusLabel)).toEqual(['New', 'Contacted', 'Demo Scheduled', 'Demo Completed', 'Trial', 'Converted', 'Not Interested', 'Closed']);
    expect(statusLabel('UNKNOWN')).toBe('UNKNOWN');
  });
  test('filter parameters omit empty values and trim text', () => {
    expect(filterParams(emptyFilters)).toEqual({});
    expect(filterParams({ ...emptyFilters, q: '  Green ', status: 'NEW', assigned: 'me' })).toEqual({ q: 'Green', status: 'NEW', assigned: 'me' });
  });
  test('date ranges must be ordered', () => {
    expect(filtersValid({ ...emptyFilters, from: '2026-12-01', to: '2026-12-10' })).toBe(true);
    expect(filtersValid({ ...emptyFilters, from: '2026-12-10', to: '2026-12-01' })).toBe(false);
    expect(filtersValid({ ...emptyFilters, from: '2026-12-10' })).toBe(true);
  });
  test('email delivery and blob error messages are readable', async () => {
    expect(deliveryLabel({ status: 'SKIPPED' })).toBe('Not sent');
    expect(deliveryLabel(undefined)).toBe('—');
    expect(await blobErrorMessage(new Blob([JSON.stringify({ message: 'Narrow the filters' })]))).toBe('Narrow the filters');
    expect(await blobErrorMessage(new Blob(['not json']))).toBeUndefined();
    expect(await blobErrorMessage('text')).toBeUndefined();
  });
});
