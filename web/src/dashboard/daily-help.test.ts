import { describe, expect, it } from 'vitest';
import { decisionsFor, reportColumns, reportCsv, stay, workOf, type Visit } from './daily-help';

const all = ['dailyHelp:read', 'dailyHelp:approve', 'dailyHelp:manage'];
describe('daily help decisions', () => {
  it('follow the status', () => {
    expect(decisionsFor({ status: 'PENDING', approvalStatus: 'PENDING' }, all)).toEqual(['approve', 'reject']);
    expect(decisionsFor({ status: 'INACTIVE', approvalStatus: 'PENDING' }, all)).toEqual(['reject']);
    expect(decisionsFor({ status: 'APPROVED', approvalStatus: 'APPROVED' }, all)).toEqual(['suspend']);
    expect(decisionsFor({ status: 'SUSPENDED', approvalStatus: 'SUSPENDED' }, all)).toEqual(['reactivate']);
    expect(decisionsFor({ status: 'REJECTED', approvalStatus: 'REJECTED' }, all)).toEqual([]);
  });
  it('need the permission', () => {
    expect(decisionsFor({ status: 'PENDING', approvalStatus: 'PENDING' }, ['dailyHelp:read', 'dailyHelp:manage'])).toEqual([]);
    expect(decisionsFor({ status: 'APPROVED', approvalStatus: 'APPROVED' }, ['dailyHelp:read', 'dailyHelp:approve'])).toEqual([]);
  });
});

describe('daily help report', () => {
  const visit: Visit = { id: '1', helperId: '2', name: '=Formula', category: 'Cook', maskedMobile: '+91******0001', flat: 'A-101', inAt: '2026-05-01T03:00:00Z', outAt: null, durationMinutes: null, status: 'INSIDE', entryGate: 'Main', exitGate: null,
    entryMethod: 'QR', exitMethod: null, checkedInBy: 'Guard', checkedOutBy: null };
  it('exports one row per visit and never a spreadsheet formula', () => {
    const [head, row] = reportCsv([visit], 'Asia/Kolkata').slice(1).split('\r\n');
    expect(head!.split(',')).toHaveLength(reportColumns.length);
    expect(row).toContain('"\'=Formula"');
    expect(row).toContain('8:30');
  });
  it('words durations and work', () => {
    expect([stay(null), stay(5), stay(65)]).toEqual(['', '5 min', '1 h 5 min']);
    expect(workOf({ helperType: 'HOUSE_MAID', otherWorkType: null, category: 'Maid' })).toBe('House maid');
    expect(workOf({ helperType: null, otherWorkType: null, category: 'Vendor' })).toBe('Vendor');
  });
});
