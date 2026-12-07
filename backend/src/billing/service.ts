import { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { addMonths, localDay, shiftDay, societyZone } from '../core/zoned.js';
import { notify } from '../core/events.js';
import { Flat, Society, SocietyMembership } from '../resident/models.js';
import { bad, conflict, duplicate, flatLabels, flatResidents, iso, missing, ownerOf, pageOf, searchedFlats, tellFlat, type Actor } from '../vehicles/service.js';
import { frequencies, MaintenanceInvoice, MaintenanceSetting, paymentMethods, type Frequency } from './models.js';
import { textPdf } from './pdf.js';

/*
 * Maintenance billing. Callers pass the society (and flat) taken from the session; every query here is scoped by it.
 *  - An invoice copies the amounts and terms it was made from, so changing the settings never changes it.
 *  - The invoice of the period in progress is issued when somebody looks; older periods only when an administrator asks.
 *  - An invoice is paid only by payments the society office has received and recorded.
 */
const months: Record<Frequency, number> = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 };
const text = (max: number) => z.string().trim().max(max).regex(/^(?:[^\p{Cc}<>]|[\n\r\t])*$/u);
const word = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
const money = z.number().int().min(0).max(100_000_000);
const paging = { page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };
const day = z.iso.date();
const submissionId = z.uuid();
const statuses = ['PENDING', 'OVERDUE', 'PAID', 'CANCELLED'] as const;
export const billingSchemas = {
  settings: z.strictObject({
    enabled: z.boolean(), frequency: z.enum(frequencies), amountMinor: money, charges: z.array(z.strictObject({ name: word(60), amountMinor: money.min(1) })).max(15).default([]),
    billingStart: day.refine(value => Number(value.slice(8)) <= 28, 'Choose a start day from 1 to 28'), dueDays: z.number().int().min(0).max(90), instructions: text(1000).default(''),
    lateFeeEnabled: z.boolean(), lateFeeMinor: money.default(0), graceDays: z.number().int().min(0).max(90).default(0),
    appliesTo: z.enum(['ALL', 'SELECTED']), flatIds: z.array(objectId).max(5000).default([]), overrides: z.array(z.strictObject({ flatId: objectId, amountMinor: money })).max(5000).default([]),
    /** The version that was edited (0 for the first save), so two administrators cannot overwrite each other. */
    version: z.number().int().min(0),
  }).refine(row => !row.enabled || row.amountMinor + row.charges.reduce((sum, item) => sum + item.amountMinor, 0) > 0, { path: ['amountMinor'], message: 'Enter an amount to bill' })
    .refine(row => !row.lateFeeEnabled || row.lateFeeMinor > 0, { path: ['lateFeeMinor'], message: 'Enter the late fee' })
    .refine(row => row.appliesTo === 'ALL' || row.flatIds.length > 0, { path: ['flatIds'], message: 'Select at least one flat' })
    .refine(row => new Set(row.overrides.map(item => item.flatId)).size === row.overrides.length, { path: ['overrides'], message: 'A flat can have one own amount' })
    .refine(row => row.appliesTo === 'ALL' || row.overrides.every(item => row.flatIds.includes(item.flatId)), { path: ['overrides'], message: 'A flat with its own amount must be selected too' }),
  issue: z.strictObject({ periodStart: day }),
  adminList: z.strictObject({ ...paging, status: z.enum(statuses).optional(), periodStart: day.optional(), search: z.string().trim().max(60).optional() }),
  residentList: z.strictObject({ ...paging, view: z.enum(['CURRENT', 'PENDING', 'PAID', 'HISTORY']).default('HISTORY') }),
  payment: z.strictObject({ submissionId, amountMinor: money.min(1), method: z.enum(paymentMethods), reference: word(80).optional(), receivedOn: day, remarks: text(300).optional() })
    .refine(row => row.method === 'CASH' || Boolean(row.reference), { path: ['reference'], message: 'Enter the transaction or cheque number' }),
  reason: z.strictObject({ reason: word(300) }),
};
type SettingsInput = z.infer<typeof billingSchemas.settings>;

type Line = { name: string; amountMinor: number };
type SettingRow = Omit<SettingsInput, 'flatIds' | 'overrides'> & { _id: Types.ObjectId; societyId: Types.ObjectId; currency: string; flatIds: Types.ObjectId[]; overrides: { flatId: Types.ObjectId; amountMinor: number }[]; updatedAt?: Date };
type PaymentRow = { _id: Types.ObjectId; amountMinor: number; method: string; reference?: string | null; receivedOn: string; remarks?: string | null; receiptNumber: string; submissionId: string; recordedAt: Date; reversedAt?: Date | null; reversalReason?: string | null };
type InvoiceRow = { _id: Types.ObjectId; societyId: Types.ObjectId; flatId: Types.ObjectId; number: string; periodStart: string; periodEnd: string; frequency: Frequency; currency: string; lines: Line[]; amountMinor: number;
  dueDate: string; instructions?: string | null; lateAfter?: string | null; lateFeeMinor?: number | null; status: string; settled: boolean; payments: PaymentRow[]; cancelReason?: string | null; createdAt?: Date };

/* ------------------------------------------------------------------ periods and amounts */

/** The billing period a day falls in, or null before billing starts. */
export function periodOf(setting: { billingStart: string; frequency: Frequency }, date: string) {
  if (date < setting.billingStart) return null;
  const [fromYear, fromMonth] = setting.billingStart.split('-').map(Number) as [number, number];
  const [year, month] = date.split('-').map(Number) as [number, number];
  const step = months[setting.frequency];
  let index = Math.floor(((year - fromYear) * 12 + month - fromMonth) / step);
  if (addMonths(setting.billingStart, index * step) > date) index--;
  return { start: addMonths(setting.billingStart, index * step), end: shiftDay(addMonths(setting.billingStart, (index + 1) * step), -1) };
}
/** Started periods, newest first. */
export function periodsUntil(setting: { billingStart: string; frequency: Frequency }, today: string, max = 24) {
  const list: { start: string; end: string }[] = [];
  for (let date = today; list.length < max;) {
    const period = periodOf(setting, date);
    if (!period) break;
    list.push(period);
    date = shiftDay(period.start, -1);
  }
  return list;
}
export function periodLabel(start: string, frequency: Frequency) {
  const name = (date: string, year = true) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'short', ...(year && { year: 'numeric' }) }).format(new Date(date + 'T00:00:00Z'));
  const last = addMonths(start, months[frequency] - 1);
  // A period that starts mid-month reaches into the next one, so it is named by its exact dates.
  if (!start.endsWith('-01')) {
    const exact = (date: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(date + 'T00:00:00Z'));
    return exact(start) + ' – ' + exact(shiftDay(addMonths(start, months[frequency]), -1));
  }
  return frequency === 'MONTHLY' ? name(start) : name(start, start.slice(0, 4) !== last.slice(0, 4)) + ' – ' + name(last);
}
/** What an invoice is worth on a day. All figures people see come from here. */
export function amountsOf(row: Pick<InvoiceRow, 'amountMinor' | 'lateAfter' | 'lateFeeMinor' | 'payments' | 'dueDate' | 'status'>, today: string) {
  const valid = row.payments.filter(item => !item.reversedAt);
  const sum = (list: PaymentRow[]) => list.reduce((total, item) => total + item.amountMinor, 0);
  const paidMinor = sum(valid);
  const late = Boolean(row.lateAfter && row.lateFeeMinor) && today > row.lateAfter! && sum(valid.filter(item => item.receivedOn <= row.lateAfter!)) < row.amountMinor;
  const lateFeeMinor = late ? row.lateFeeMinor! : 0, totalMinor = row.amountMinor + lateFeeMinor;
  const pendingMinor = row.status === 'CANCELLED' ? 0 : Math.max(0, totalMinor - paidMinor);
  const status = row.status === 'CANCELLED' ? 'CANCELLED' : pendingMinor === 0 ? 'PAID' : today > row.dueDate ? 'OVERDUE' : paidMinor ? 'PARTIALLY_PAID' : 'PENDING';
  return { lateFeeMinor, totalMinor, paidMinor, pendingMinor, status };
}

/* ------------------------------------------------------------------ settings */

const settingOf = (societyId: string) => MaintenanceSetting.findOne({ societyId }).lean() as unknown as Promise<SettingRow | null>;
const settingView = (row: SettingRow) => ({ enabled: row.enabled, frequency: row.frequency, currency: row.currency, amountMinor: row.amountMinor, charges: row.charges.map(item => ({ name: item.name, amountMinor: item.amountMinor })), billingStart: row.billingStart,
  dueDays: row.dueDays, instructions: row.instructions ?? '', lateFeeEnabled: row.lateFeeEnabled, lateFeeMinor: row.lateFeeMinor ?? 0, graceDays: row.graceDays ?? 0, appliesTo: row.appliesTo, version: row.version });
async function setupOf(societyId: string) {
  const row = await Society.findById(societyId).select('setup').lean();
  return row?.setup as { billing?: { cycle?: Frequency; chargeMinor?: number; lateFeeMinor?: number; currency?: string; invoicePrefix?: string; receiptPrefix?: string; dueDay?: number } } | undefined;
}
export async function adminSettings(societyId: string) {
  const [row, setup, zone] = await Promise.all([settingOf(societyId), setupOf(societyId), societyZone(societyId)]);
  const today = localDay(zone), suggested = setup?.billing;
  // Before the first save the form starts from what was entered in Society Setup. Nothing is billed until it is saved and enabled.
  const base = row ? settingView(row) : { enabled: false, frequency: suggested?.cycle ?? 'MONTHLY', currency: suggested?.currency ?? 'INR', amountMinor: suggested?.chargeMinor ?? 0, charges: [], billingStart: today.slice(0, 8) + '01', dueDays: suggested?.dueDay ? suggested.dueDay - 1 : 10,
    instructions: '', lateFeeEnabled: Boolean(suggested?.lateFeeMinor), lateFeeMinor: suggested?.lateFeeMinor ?? 0, graceDays: 0, appliesTo: 'ALL', version: 0 };
  const flatIds = row?.flatIds.map(String) ?? [], overrides = row?.overrides.map(item => ({ flatId: String(item.flatId), amountMinor: item.amountMinor })) ?? [];
  const labels = await flatLabels([...flatIds, ...overrides.map(item => item.flatId)]);
  const periods = row ? periodsUntil(row, today) : [];
  const counts = periods.length ? await MaintenanceInvoice.aggregate<{ _id: string; count: number }>([{ $match: { societyId: new Types.ObjectId(societyId), status: 'ISSUED', periodStart: { $in: periods.map(item => item.start) } } }, { $group: { _id: '$periodStart', count: { $sum: 1 } } }]) : [];
  return { ...base, saved: Boolean(row), today, flatIds, overrides, flats: Object.fromEntries(labels), updatedAt: iso(row?.updatedAt),
    periods: periods.map(item => ({ ...item, label: periodLabel(item.start, row!.frequency), invoices: counts.find(found => found._id === item.start)?.count ?? 0 })) };
}

export async function saveSettings(actor: Actor, input: SettingsInput) {
  const { societyId } = actor;
  const [previous, setup, zone] = await Promise.all([settingOf(societyId), setupOf(societyId), societyZone(societyId)]);
  if ((previous?.version ?? 0) !== input.version) throw conflict('SETTINGS_CHANGED', 'Somebody else changed these settings. Reload and try again');
  const today = localDay(zone);
  if (input.billingStart < addMonths(today.slice(0, 8) + '01', -12) || input.billingStart > addMonths(today.slice(0, 8) + '01', 12)) throw bad('INVALID_BILLING_START', 'billingStart', 'Start billing within 12 months of today');
  const flatIds = [...new Set(input.flatIds)], wanted = [...new Set([...flatIds, ...input.overrides.map(item => item.flatId)])];
  if (wanted.length && await Flat.countDocuments({ _id: { $in: wanted }, societyId, status: 'ACTIVE' }) !== wanted.length) throw bad('INVALID_FLAT', 'flatIds', 'Select active flats of your society');
  if (previous && (previous.frequency !== input.frequency || previous.billingStart !== input.billingStart)) {
    // Invoices that exist are never changed, so a new cycle has to begin after the last period already billed.
    const last = await MaintenanceInvoice.findOne({ societyId, status: 'ISSUED' }).sort({ periodEnd: -1 }).select('periodEnd').lean();
    if (last && input.billingStart <= last.periodEnd) throw conflict('PERIOD_ALREADY_BILLED', 'Flats are already billed until ' + last.periodEnd + '. Start the new cycle on ' + shiftDay(last.periodEnd, 1) + ' or later');
  }
  const { version, ...values } = input;
  const next = { ...values, flatIds: input.appliesTo === 'SELECTED' ? flatIds : [], currency: previous?.currency ?? setup?.billing?.currency ?? 'INR', version: version + 1, updatedBy: actor.id };
  try {
    const done = await MaintenanceSetting.updateOne({ societyId, version }, { $set: next }, { upsert: version === 0, runValidators: true });
    if (!done.matchedCount && !done.upsertedCount) throw conflict('SETTINGS_CHANGED', 'Somebody else changed these settings. Reload and try again');
  } catch (error) { throw duplicate(error) ? conflict('SETTINGS_CHANGED', 'Somebody else changed these settings. Reload and try again') : error; }
  const changed = previous ? Object.keys(values).filter(key => JSON.stringify((previous as unknown as Record<string, unknown>)[key]) !== JSON.stringify((next as Record<string, unknown>)[key])) : Object.keys(values);
  await actor.audit('billing.settings.saved', 'MaintenanceSetting', String((await settingOf(societyId))!._id), changed);
  return adminSettings(societyId);
}

/* ------------------------------------------------------------------ issuing */

async function issue(setting: SettingRow, period: { start: string; end: string }, only?: string) {
  const societyId = String(setting.societyId);
  const selected = setting.appliesTo === 'SELECTED' ? setting.flatIds.map(String) : null;
  if (only && selected && !selected.includes(only)) return [];
  const flats = await Flat.find({ societyId, status: 'ACTIVE', ...(only ? { _id: only } : selected && { _id: { $in: selected } }) }).select('_id').lean();
  // Any invoice that overlaps the period counts, so a flat is never billed twice for the same days.
  const billed = new Set((await MaintenanceInvoice.find({ societyId, status: 'ISSUED', flatId: { $in: flats.map(row => row._id) }, periodStart: { $lte: period.end }, periodEnd: { $gte: period.start } }).select('flatId').lean()).map(row => String(row.flatId)));
  const prefix = ((await setupOf(societyId))?.billing?.invoicePrefix ?? 'INV').replace(/[^\w-]/g, '').slice(0, 12) || 'INV';
  const dueDate = shiftDay(period.start, setting.dueDays);
  const rows = flats.filter(flat => !billed.has(String(flat._id))).flatMap(flat => {
    const _id = new Types.ObjectId(), own = setting.overrides.find(item => item.flatId.equals(flat._id));
    const lines = [{ name: 'Maintenance', amountMinor: own?.amountMinor ?? setting.amountMinor }, ...setting.charges.map(item => ({ name: item.name, amountMinor: item.amountMinor }))].filter(item => item.amountMinor > 0);
    const amountMinor = lines.reduce((sum, item) => sum + item.amountMinor, 0);
    return amountMinor ? [{ _id, societyId, flatId: flat._id, number: prefix + '-' + period.start.replaceAll('-', '') + '-' + String(_id).slice(-8).toUpperCase(), periodStart: period.start, periodEnd: period.end, frequency: setting.frequency, currency: setting.currency,
      lines, amountMinor, dueDate, instructions: setting.instructions, ...(setting.lateFeeEnabled && { lateAfter: shiftDay(dueDate, setting.graceDays ?? 0), lateFeeMinor: setting.lateFeeMinor }), status: 'ISSUED', settled: false, payments: [], settingVersion: setting.version }] : [];
  });
  if (!rows.length) return [];
  try { await MaintenanceInvoice.insertMany(rows as never[], { ordered: false }); }
  catch (error) { if (!duplicate(error)) throw error; } // the same invoice was issued by another request
  const issued = await MaintenanceInvoice.find({ _id: { $in: rows.map(row => row._id) } }).select('flatId').lean();
  const people = await SocietyMembership.find({ societyId, flatId: { $in: issued.map(row => row.flatId) }, status: 'APPROVED', residentType: { $in: ['OWNER', 'TENANT'] }, $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] }).distinct('userId');
  await notify(people.map(String), societyId, { title: 'Maintenance bill', message: 'Your maintenance bill for ' + periodLabel(period.start, setting.frequency) + ' is ready. Due on ' + dueDate + '.', type: 'MAINTENANCE_BILL', resourceType: 'MaintenanceBilling', resourceId: String(setting._id) });
  return issued;
}
/** Issues the invoice(s) of the period in progress if they do not exist yet. */
async function issueCurrent(societyId: string, flatId?: string) {
  const [setting, zone] = await Promise.all([settingOf(societyId), societyZone(societyId)]);
  const today = localDay(zone);
  const period = setting && periodOf(setting, today);
  if (setting?.enabled && period) await issue(setting, period, flatId);
  return { setting, period, today };
}
export async function issuePeriod(actor: Actor, periodStart: string) {
  const [setting, zone] = await Promise.all([settingOf(actor.societyId), societyZone(actor.societyId)]);
  if (!setting?.enabled) throw conflict('BILLING_DISABLED', 'Switch maintenance billing on first');
  const period = periodsUntil(setting, localDay(zone)).find(item => item.start === periodStart);
  if (!period) throw bad('INVALID_PERIOD', 'periodStart', 'Choose a billing period that has started');
  const issued = await issue(setting, period);
  await actor.audit('billing.invoices.issued', 'MaintenanceSetting', String(setting._id), [periodStart]);
  return { periodStart, issued: issued.length };
}

/* ------------------------------------------------------------------ invoices */

function invoiceView(row: InvoiceRow, today: string, flat: string | null) {
  return { id: String(row._id), number: row.number, flatId: String(row.flatId), flat, period: periodLabel(row.periodStart, row.frequency), periodStart: row.periodStart, periodEnd: row.periodEnd, frequency: row.frequency, currency: row.currency,
    lines: row.lines.map(item => ({ name: item.name, amountMinor: item.amountMinor })), amountMinor: row.amountMinor, dueDate: row.dueDate, instructions: row.instructions ?? '', ...amountsOf(row, today), cancelReason: row.cancelReason ?? null,
    payments: row.payments.map(item => ({ id: String(item._id), amountMinor: item.amountMinor, method: item.method, reference: item.reference ?? null, receivedOn: item.receivedOn, remarks: item.remarks ?? null, receiptNumber: item.receiptNumber, recordedAt: iso(item.recordedAt), reversed: Boolean(item.reversedAt), reversalReason: item.reversalReason ?? null })),
    issuedAt: iso(row.createdAt) };
}
export type InvoiceView = ReturnType<typeof invoiceView>;
async function load(scope: { societyId: string; flatId?: string }, id: string) {
  const row = objectId.safeParse(id).success ? await MaintenanceInvoice.findOne({ _id: id, ...scope }).lean() as unknown as InvoiceRow | null : null;
  if (!row) throw missing('Invoice');
  return row;
}
export async function invoiceDetail(scope: { societyId: string; flatId?: string }, id: string) {
  const [row, zone] = await Promise.all([load(scope, id), societyZone(scope.societyId)]);
  return invoiceView(row, localDay(zone), (await flatLabels([row.flatId])).get(String(row.flatId)) ?? null);
}
export async function adminInvoices(societyId: string, query: z.infer<typeof billingSchemas.adminList>) {
  const { today } = await issueCurrent(societyId);
  const scope = { societyId, ...(query.periodStart && { periodStart: query.periodStart }), ...(query.search && { flatId: { $in: await searchedFlats(societyId, query.search) } }) };
  const states = { PENDING: { status: 'ISSUED', settled: false }, OVERDUE: { status: 'ISSUED', settled: false, dueDate: { $lt: today } }, PAID: { status: 'ISSUED', settled: true }, CANCELLED: { status: 'CANCELLED' } };
  const filter = { ...scope, ...(query.status && states[query.status]) };
  const [rows, total, all] = await Promise.all([
    MaintenanceInvoice.find(filter as never).sort({ periodStart: -1, _id: 1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean() as unknown as Promise<InvoiceRow[]>, MaintenanceInvoice.countDocuments(filter as never),
    MaintenanceInvoice.find({ ...scope, status: 'ISSUED' } as never).select('amountMinor lateAfter lateFeeMinor payments dueDate status').lean() as unknown as Promise<InvoiceRow[]>]);
  const [labels, residents] = await Promise.all([flatLabels(rows.map(row => row.flatId)), flatResidents(societyId, rows.map(row => row.flatId))]);
  const totals = all.map(row => amountsOf(row, today));
  const sum = (key: 'totalMinor' | 'paidMinor' | 'pendingMinor' | 'lateFeeMinor') => totals.reduce((value, row) => value + row[key], 0);
  return { items: rows.map(row => ({ ...invoiceView(row, today, labels.get(String(row.flatId)) ?? null), resident: ownerOf(residents, row.flatId)?.name ?? null })), pagination: pageOf(query, total),
    summary: { invoices: all.length, billedMinor: sum('totalMinor'), receivedMinor: sum('paidMinor'), pendingMinor: sum('pendingMinor'), lateFeeMinor: sum('lateFeeMinor'), overdue: totals.filter(row => row.status === 'OVERDUE').length } };
}

/** Records money the society office has received. This is the only way an invoice becomes paid. */
export async function recordPayment(actor: Actor, id: string, input: z.infer<typeof billingSchemas.payment>) {
  const [row, zone, setup] = await Promise.all([load({ societyId: actor.societyId }, id), societyZone(actor.societyId), setupOf(actor.societyId)]);
  const today = localDay(zone);
  if (row.payments.some(item => item.submissionId === input.submissionId)) return invoiceDetail({ societyId: actor.societyId }, id);
  if (row.status !== 'ISSUED') throw conflict('INVOICE_CANCELLED', 'This invoice is cancelled');
  if (input.receivedOn > today) throw bad('INVALID_DATE', 'receivedOn', 'The payment date cannot be in the future');
  const prefix = setup?.billing?.receiptPrefix?.replace(/[^\w-]/g, '').slice(0, 12) || 'RCP';
  const remark = { amountMinor: input.amountMinor, method: input.method, reference: input.reference, receivedOn: input.receivedOn, remarks: input.remarks, submissionId: input.submissionId };
  const entry = { ...remark, _id: new Types.ObjectId(), receiptNumber: prefix + '-' + row.number + '-' + (row.payments.length + 1), recordedBy: new Types.ObjectId(actor.id), recordedAt: new Date() };
  const after = amountsOf({ ...row, payments: [...row.payments, entry] }, today);
  // What is owed is measured as of the day the money was received, not the day it is entered.
  if (after.paidMinor > after.totalMinor) throw bad('AMOUNT_TOO_HIGH', 'amountMinor', 'The payment is more than the amount pending');
  const saved = await MaintenanceInvoice.updateOne({ _id: row._id, societyId: actor.societyId, status: 'ISSUED', payments: { $size: row.payments.length }, 'payments.submissionId': { $ne: input.submissionId } },
    { $push: { payments: entry }, $set: { settled: after.pendingMinor === 0 } });
  if (!saved.modifiedCount) throw conflict('INVOICE_CHANGED', 'Another payment was just recorded. Reload and try again');
  await actor.audit('billing.payment.recorded', 'MaintenanceInvoice', id, ['payments']);
  await tellFlat(actor.societyId, row.flatId, 'Payment received', 'Your maintenance payment for ' + periodLabel(row.periodStart, row.frequency) + ' was recorded. Receipt ' + entry.receiptNumber + '.', 'MAINTENANCE_PAYMENT', 'MaintenanceInvoice', row._id);
  return invoiceDetail({ societyId: actor.societyId }, id);
}
/** Corrects a payment entered by mistake. The entry stays visible in the history. */
export async function reversePayment(actor: Actor, id: string, paymentId: string, reason: string) {
  const [row, zone] = await Promise.all([load({ societyId: actor.societyId }, id), societyZone(actor.societyId)]);
  const entry = row.payments.find(item => String(item._id) === paymentId && !item.reversedAt);
  if (!entry) throw missing('Payment');
  const payments = row.payments.map(item => item === entry ? { ...item, reversedAt: new Date() } : item);
  const saved = await MaintenanceInvoice.updateOne({ _id: row._id, societyId: actor.societyId, payments: { $size: row.payments.length, $elemMatch: { _id: entry._id, reversedAt: { $exists: false } } } },
    { $set: { 'payments.$[entry].reversedAt': new Date(), 'payments.$[entry].reversedBy': actor.id, 'payments.$[entry].reversalReason': reason, settled: amountsOf({ ...row, payments }, localDay(zone)).pendingMinor === 0 } }, { arrayFilters: [{ 'entry._id': entry._id }] });
  if (!saved.modifiedCount) throw conflict('INVOICE_CHANGED', 'This invoice just changed. Reload and try again');
  await actor.audit('billing.payment.reversed', 'MaintenanceInvoice', id, ['payments']);
  await tellFlat(actor.societyId, row.flatId, 'Payment entry corrected', 'Receipt ' + entry.receiptNumber + ' was reversed: ' + reason, 'MAINTENANCE_PAYMENT', 'MaintenanceInvoice', row._id);
  return invoiceDetail({ societyId: actor.societyId }, id);
}
export async function cancelInvoice(actor: Actor, id: string, reason: string) {
  const row = await load({ societyId: actor.societyId }, id);
  if (row.payments.some(item => !item.reversedAt)) throw conflict('INVOICE_HAS_PAYMENTS', 'An invoice with a payment cannot be cancelled');
  const saved = await MaintenanceInvoice.updateOne({ _id: row._id, societyId: actor.societyId, status: 'ISSUED', payments: { $size: row.payments.length } }, { $set: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: actor.id, cancelReason: reason } });
  if (!saved.modifiedCount) throw conflict('INVALID_STATUS', 'This invoice cannot be cancelled');
  await actor.audit('billing.invoice.cancelled', 'MaintenanceInvoice', id, ['status']);
  await tellFlat(actor.societyId, row.flatId, 'Maintenance bill cancelled', 'The bill for ' + periodLabel(row.periodStart, row.frequency) + ' was cancelled: ' + reason, 'MAINTENANCE_BILL', 'MaintenanceInvoice', row._id);
  return invoiceDetail({ societyId: actor.societyId }, id);
}

/* ------------------------------------------------------------------ residents */

export async function residentBilling(scope: { societyId: string; flatId: string }) {
  const { setting, period, today } = await issueCurrent(scope.societyId, scope.flatId);
  const rows = await MaintenanceInvoice.find({ ...scope, status: 'ISSUED' }).sort({ periodStart: -1 }).lean() as unknown as InvoiceRow[];
  const totals = rows.map(row => amountsOf(row, today));
  const sum = (key: 'paidMinor' | 'pendingMinor') => totals.reduce((value, row) => value + row[key], 0);
  const label = (await flatLabels([scope.flatId])).get(scope.flatId) ?? null;
  const current = rows.find(row => row.periodStart <= today && row.periodEnd >= today);
  const applies = Boolean(setting?.enabled && (setting.appliesTo === 'ALL' || setting.flatIds.some(id => String(id) === scope.flatId)));
  const own = setting?.overrides.find(item => String(item.flatId) === scope.flatId);
  return { enabled: Boolean(setting?.enabled), applies, today, currency: setting?.currency ?? rows[0]?.currency ?? 'INR',
    plan: setting && applies ? { frequency: setting.frequency, amountMinor: (own?.amountMinor ?? setting.amountMinor) + setting.charges.reduce((value, item) => value + item.amountMinor, 0), dueDays: setting.dueDays, instructions: setting.instructions ?? '',
      lateFeeMinor: setting.lateFeeEnabled ? setting.lateFeeMinor ?? 0 : 0, graceDays: setting.graceDays ?? 0, billingStart: setting.billingStart, currentPeriod: period ? periodLabel(period.start, setting.frequency) : null } : null,
    current: current ? invoiceView(current, today, label) : null,
    totals: { pendingMinor: sum('pendingMinor'), paidMinor: sum('paidMinor'), lateFeeMinor: rows.reduce((value, _, index) => value + (totals[index]!.pendingMinor ? totals[index]!.lateFeeMinor : 0), 0) } };
}
export async function residentInvoices(scope: { societyId: string; flatId: string }, query: z.infer<typeof billingSchemas.residentList>) {
  const { today } = await issueCurrent(scope.societyId, scope.flatId);
  const views = { CURRENT: { status: 'ISSUED', periodStart: { $lte: today }, periodEnd: { $gte: today } }, PENDING: { status: 'ISSUED', settled: false }, PAID: { status: 'ISSUED', settled: true }, HISTORY: {} };
  const filter = { ...scope, ...views[query.view] };
  const [rows, total, labels] = await Promise.all([MaintenanceInvoice.find(filter as never).sort({ periodStart: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean() as unknown as Promise<InvoiceRow[]>,
    MaintenanceInvoice.countDocuments(filter as never), flatLabels([scope.flatId])]);
  return { items: rows.map(row => invoiceView(row, today, labels.get(scope.flatId) ?? null)), pagination: pageOf(query, total) };
}
/** Receipt of one received payment, as a PDF. */
export async function receiptPdf(scope: { societyId: string; flatId?: string }, id: string, paymentId: string) {
  const row = await load(scope, id), entry = row.payments.find(item => String(item._id) === paymentId && !item.reversedAt);
  if (!entry) throw missing('Receipt');
  const [society, labels] = await Promise.all([Society.findById(scope.societyId).select('name').lean(), flatLabels([row.flatId])]);
  const money = (value: number) => row.currency + ' ' + (value / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
  return { mime: 'application/pdf', name: entry.receiptNumber + '.pdf', content: textPdf('Maintenance receipt', [society?.name ?? '', '', 'Receipt number: ' + entry.receiptNumber, 'Received on: ' + entry.receivedOn, 'Flat: ' + (labels.get(String(row.flatId)) ?? ''),
    'Invoice: ' + row.number, 'Period: ' + periodLabel(row.periodStart, row.frequency).replace('–', '-'), '', 'Amount received: ' + money(entry.amountMinor), 'Payment method: ' + entry.method.replace('_', ' ').toLowerCase(), ...(entry.reference ? ['Reference: ' + entry.reference] : []), '',
    'Bill amount: ' + money(row.amountMinor), '', 'This receipt was generated by the society office through MyEgate.']) };
}

const invoice = z.looseObject({ id: z.string(), number: z.string(), period: z.string(), periodStart: z.string(), periodEnd: z.string(), frequency: z.string(), amountMinor: z.number(), lateFeeMinor: z.number(), totalMinor: z.number(), paidMinor: z.number(), pendingMinor: z.number(), dueDate: z.string(), status: z.string() });
export const billingOutputs = { overview: z.looseObject({ enabled: z.boolean(), applies: z.boolean(), currency: z.string(), current: invoice.nullable(), totals: z.object({ pendingMinor: z.number(), paidMinor: z.number(), lateFeeMinor: z.number() }) }), invoice, list: z.object({ items: z.array(invoice), pagination: z.looseObject({}) }) };
