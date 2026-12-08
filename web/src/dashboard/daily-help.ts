import { csv } from '../csv';
import { localTime } from '../format';

/* Types, wording and rules of the Daily Help page that need no React. */
export type HelperStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'INACTIVE';
export type Helper = { id: string; fullName: string; category: string; helperType: string | null; otherWorkType: string | null; maskedMobile: string | null; flat: string | null; resident: string | null; status: HelperStatus;
  approvalStatus: Exclude<HelperStatus, 'INACTIVE'>; isActive: boolean; rejectionReason: string | null; hasPhoto: boolean; inside: boolean; lastEntryAt: string | null; suspensionRequestedAt: string | null; createdAt: string | null };
export type HelperDetail = Helper & { mobileNumber: string | null; verificationStatus: string; address: string | null; identityType: string | null; identityLast4: string | null; emergencyContact: { name: string; mobileNumber: string } | null; workingDays: string[];
  preferredArrivalTime: string | null; preferredDepartureTime: string | null; lastExitAt: string | null; suspendedElsewhere: boolean; suspensionRequest: { at: string; reason: string | null } | null;
  otherFlats: { id: string; flat: string | null; status: HelperStatus }[]; history: { action: string; at: string; by: string | null; reason: string | null }[] };
export type Visit = { id: string; helperId: string; name: string; category: string; maskedMobile: string | null; flat: string | null; inAt: string; outAt: string | null; durationMinutes: number | null; status: 'INSIDE' | 'COMPLETED';
  entryGate: string | null; exitGate: string | null; entryMethod: string | null; exitMethod: string | null; checkedInBy: string | null; checkedOutBy: string | null };

export const helperTypes = [['HOUSE_MAID', 'House maid'], ['COOK', 'Cook'], ['DRIVER', 'Driver'], ['CLEANER', 'Cleaner'], ['BABYSITTER', 'Babysitter'], ['LAUNDRY', 'Laundry'], ['GARDENER', 'Gardener'], ['CARETAKER', 'Caretaker'], ['OTHER', 'Other']] as const;
export const workOf = (row: Pick<Helper, 'helperType' | 'otherWorkType' | 'category'>) => row.otherWorkType ?? helperTypes.find(([type]) => type === row.helperType)?.[1] ?? row.category;
export const stay = (minutes: number | null) => minutes === null ? '' : minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h ' + minutes % 60 + ' min';

export type Decision = 'approve' | 'reject' | 'suspend' | 'reactivate';
/** What this administrator may do with a helper now. The API checks it again. */
export function decisionsFor(row: Pick<Helper, 'status' | 'approvalStatus'>, permissions: readonly string[]): Decision[] {
  const approve = permissions.includes('dailyHelp:approve'), manage = permissions.includes('dailyHelp:manage');
  if (row.approvalStatus === 'PENDING') return !approve ? [] : row.status === 'PENDING' ? ['approve', 'reject'] : ['reject'];
  if (row.approvalStatus === 'APPROVED') return manage ? ['suspend'] : [];
  return row.approvalStatus === 'SUSPENDED' && manage ? ['reactivate'] : [];
}

export const reportColumns = ['Name', 'Work', 'Mobile', 'Flat', 'Status', 'In', 'In gate', 'In by', 'Out', 'Out gate', 'Out by', 'Duration', 'Method'];
export const reportCells = (row: Visit, timezone: string) => [row.name, row.category, row.maskedMobile ?? '', row.flat ?? '', row.status === 'INSIDE' ? 'Inside' : 'Completed', localTime(row.inAt, timezone), row.entryGate ?? '', row.checkedInBy ?? '',
  row.outAt ? localTime(row.outAt, timezone) : '', row.exitGate ?? '', row.checkedOutBy ?? '', stay(row.durationMinutes), row.entryMethod === 'QR' ? 'QR' : 'Manual'];
export const reportCsv = (rows: Visit[], timezone: string) => '﻿' + [reportColumns, ...rows.map(row => reportCells(row, timezone))].map(row => row.map(csv).join(',')).join('\r\n');
