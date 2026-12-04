import { describe, expect, test } from 'vitest';
import { comparison } from './Analytics';
import { availableActions, forms, payload, quickActions } from './quick-actions';

describe('dashboard quick actions', () => {
  test('only actions backed by a granted write permission are offered', () => {
    expect(availableActions(['dashboard:read', 'visitors:read'])).toEqual([]);
    expect(availableActions(['visitors:create', 'deliveries:create']).map(action => action.key)).toEqual(['visitor', 'delivery']);
    expect(availableActions(quickActions.map(action => action.permission)).map(action => action.label)).toEqual([
      'Add Resident', 'Invite Visitor', 'Log Delivery', 'Create Notice', 'Raise Maintenance Request', 'Book Amenity']);
  });

  test('forms validate before anything is sent', () => {
    const flatId = 'a'.repeat(24);
    expect(forms.visitor.safeParse({ flatId, gateId: 'b'.repeat(24), fullName: 'Guest', purpose: 'Visit', category: 'Cab', vehicleNumber: '', expectedDate: '2026-12-20' }).success).toBe(false);
    expect(forms.visitor.safeParse({ flatId, gateId: 'b'.repeat(24), fullName: 'Guest', purpose: 'Visit', category: 'Cab', vehicleNumber: 'gj05ab1234', expectedDate: '2026-12-20' }).success).toBe(true);
    expect(forms.booking.safeParse({ amenityId: flatId, flatId, userId: flatId, date: '2026-12-20', startTime: '11:00', endTime: '10:00' }).success).toBe(false);
    expect(forms.delivery.safeParse({ flatId: '', carrier: 'Courier' }).success).toBe(false);
    expect(forms.notice.safeParse({ title: 'Update', category: 'General', body: '   ', expiresOn: '' }).success).toBe(false);
    const resident = forms.resident.safeParse({ fullName: 'Resident', countryCode: '+91', mobileNumber: '98765 43210', email: '', flatId, residentType: 'OWNER', moveInDate: '' });
    expect(resident.success).toBe(true);
    expect(Object.keys(forms.resident.shape).some(key => /pass|pin|otp/i.test(key))).toBe(false);
  });

  test('payloads drop empty optional fields and carry one idempotency key', () => {
    expect(payload('notice', { title: 'T', body: 'B', category: 'General', expiresOn: '' }, 'key-1')).toEqual({ title: 'T', body: 'B', category: 'General', submissionId: 'key-1' });
    expect(payload('resident', { fullName: 'R', email: '', moveInDate: '' }, 'key-1')).toEqual({ fullName: 'R' });
  });

  test('trend comparisons never invent a percentage', () => {
    expect(comparison({ total: 0, previousTotal: 0, percentChange: null })).toBe('No records in this period');
    expect(comparison({ total: 4, previousTotal: 0, percentChange: null })).toBe('No earlier period to compare');
    expect(comparison({ total: 6, previousTotal: 4, percentChange: 50 })).toBe('+50% vs the previous 30 days');
    expect(comparison({ total: 2, previousTotal: 4, percentChange: -50 })).toBe('-50% vs the previous 30 days');
  });
});
