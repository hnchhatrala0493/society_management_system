import { model, Schema } from 'mongoose';

/*
 * Maintenance billing. Shared by the Resident and Admin APIs. Amounts are in minor units (paise) and dates are
 * YYYY-MM-DD in the society's timezone. Complaints are a different record: MaintenanceRequest (resident/models.ts).
 */
const oid = Schema.Types.ObjectId;
const societyId = { type: oid, ref: 'Society', required: true };
const user = { type: oid, ref: 'User' };
const day = { type: String, match: /^\d{4}-\d{2}-\d{2}$/ };
const minor = { type: Number, min: 0, validate: Number.isSafeInteger };
const opts = { timestamps: true, strict: 'throw' } as const;
const part = { _id: false, strict: 'throw' } as const;

export const frequencies = ['MONTHLY', 'QUARTERLY', 'YEARLY'] as const;
export type Frequency = typeof frequencies[number];
export const paymentMethods = ['CASH', 'CHEQUE', 'UPI', 'BANK_TRANSFER', 'OTHER'] as const;
const line = new Schema({ name: { type: String, required: true }, amountMinor: { ...minor, required: true } }, part);

/** One per society. Changing it only affects invoices issued afterwards: an invoice keeps a copy of everything it was made from. */
export const MaintenanceSetting = model('MaintenanceSetting', new Schema({
  societyId, enabled: { type: Boolean, required: true }, frequency: { type: String, enum: frequencies, required: true }, currency: { type: String, required: true },
  amountMinor: { ...minor, required: true }, charges: { type: [line], default: [] },
  /** The first day of the first period. Later periods start on the same day of the month. */
  billingStart: { ...day, required: true }, dueDays: { type: Number, min: 0, max: 90, required: true }, instructions: String,
  lateFeeEnabled: { type: Boolean, required: true }, lateFeeMinor: minor, graceDays: { type: Number, min: 0, max: 90 },
  appliesTo: { type: String, enum: ['ALL', 'SELECTED'], required: true }, flatIds: { type: [{ type: oid, ref: 'Flat' }], default: [] },
  overrides: { type: [new Schema({ flatId: { type: oid, ref: 'Flat', required: true }, amountMinor: { ...minor, required: true } }, part)], default: [] },
  version: { type: Number, required: true }, updatedBy: user,
}, { ...opts, collection: 'maintenancebillingsettings' }).index({ societyId: 1 }, { unique: true }));

const payment = new Schema({
  amountMinor: { ...minor, required: true }, method: { type: String, enum: paymentMethods, required: true }, reference: String, receivedOn: { ...day, required: true }, remarks: String,
  receiptNumber: { type: String, required: true }, submissionId: { type: String, required: true }, recordedBy: user, recordedAt: { type: Date, required: true },
  reversedAt: Date, reversedBy: user, reversalReason: String,
}, { strict: 'throw' });

/** `settled` becomes true only when payments recorded by the society office cover the whole amount. */
export const MaintenanceInvoice = model('MaintenanceInvoice', new Schema({
  societyId, flatId: { type: oid, ref: 'Flat', required: true }, number: { type: String, required: true },
  periodStart: { ...day, required: true }, periodEnd: { ...day, required: true }, frequency: { type: String, enum: frequencies, required: true }, currency: { type: String, required: true },
  lines: { type: [line], required: true }, amountMinor: { ...minor, required: true }, dueDate: { ...day, required: true }, instructions: String,
  /** The late fee is added once when the amount was not fully received by this day. */
  lateAfter: day, lateFeeMinor: minor,
  status: { type: String, enum: ['ISSUED', 'CANCELLED'], required: true }, settled: { type: Boolean, required: true }, payments: { type: [payment], default: [] },
  settingVersion: Number, cancelledAt: Date, cancelledBy: user, cancelReason: String,
}, { ...opts, collection: 'maintenanceinvoices' })
  .index({ societyId: 1, flatId: 1, periodStart: 1 }, { unique: true, name: 'invoice_flat_period', partialFilterExpression: { status: 'ISSUED' } })
  .index({ societyId: 1, periodStart: -1, settled: 1 }).index({ societyId: 1, flatId: 1, settled: 1 }));

export const billingModels = [MaintenanceSetting, MaintenanceInvoice];
