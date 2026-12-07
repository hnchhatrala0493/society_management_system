import { model, Schema } from 'mongoose';

/* Society events and their RSVPs. Shared by the Resident and Admin APIs; the Guard API mirrors both collections. */
const oid = Schema.Types.ObjectId;
const societyId = { type: oid, ref: 'Society', required: true };
const user = { type: oid, ref: 'User' };
const count = { type: Number, min: 0, validate: Number.isSafeInteger };
const opts = { timestamps: true, strict: 'throw' } as const;

export const eventTypes = ['LUNCH', 'DINNER', 'FESTIVAL', 'BIRTHDAY', 'GATHERING', 'CULTURAL', 'MEETING', 'SPORTS', 'OTHER'] as const;
export const eventStatuses = ['DRAFT', 'PUBLISHED', 'CANCELLED', 'COMPLETED'] as const;

/** Existed before RSVPs with only title, venue, image, startsAt and status; every other field is optional. An event without rsvpClosesAt takes no RSVPs. */
export const CommunityEvent = model('CommunityEvent', new Schema({
  societyId, title: { type: String, required: true, trim: true }, venue: String, image: String, startsAt: { type: Date, required: true },
  status: { type: String, enum: eventStatuses, required: true },
  description: String, eventType: { type: String, enum: eventTypes }, endsAt: Date, rsvpOpensAt: Date, rsvpClosesAt: Date, capacity: count, maxPerFlat: count, guestsAllowed: Boolean,
  tokensEnabled: Boolean, /** One scan admits the whole flat; otherwise people of a flat may arrive separately. */ singleEntry: Boolean,
  feeMinor: count, instructions: String, /** Places taken. Changed only together with the capacity check, so it can never exceed capacity. */ reserved: count,
  /** Hours before the start until which an RSVP can be cancelled: the society's setting when the event was made. */ rsvpCancelHours: count,
  createdBy: user, publishedAt: Date, cancelledAt: Date, cancelReason: String, completedAt: Date,
}, opts).index({ societyId: 1, status: 1, startsAt: 1 }));

const checkIn = new Schema({ at: { type: Date, required: true }, by: user, gateId: { type: oid, ref: 'Gate' }, persons: { ...count, required: true }, requestId: String }, { _id: false, strict: 'throw' });
/** The RSVP of one flat. The token belongs to exactly this society, event, flat, resident and RSVP. */
export const EventRsvp = model('EventRsvp', new Schema({
  societyId, eventId: { type: oid, ref: 'CommunityEvent', required: true }, flatId: { type: oid, ref: 'Flat', required: true }, userId: { ...user, required: true },
  adults: { ...count, required: true }, children: { ...count, required: true }, guests: { ...count, required: true }, guestNames: { type: [String], default: undefined }, total: { ...count, required: true, min: 1 }, notes: String,
  status: { type: String, enum: ['CONFIRMED', 'CANCELLED'], required: true }, amountMinor: { ...count, required: true },
  paymentStatus: { type: String, enum: ['NOT_REQUIRED', 'DUE', 'PAID'], required: true }, paymentReference: String, paidRecordedBy: user, paidRecordedAt: Date,
  token: String, tokenStatus: { type: String, enum: ['ACTIVE', 'INVALID'] }, checkedIn: { ...count, required: true }, checkIns: { type: [checkIn], default: [] }, cancelledAt: Date, cancelReason: String,
}, { ...opts, collection: 'eventrsvps' })
  .index({ eventId: 1, flatId: 1 }, { unique: true, name: 'rsvp_active_flat', partialFilterExpression: { status: 'CONFIRMED' } })
  .index({ token: 1 }, { unique: true, name: 'rsvp_token', partialFilterExpression: { token: { $exists: true } } })
  .index({ societyId: 1, eventId: 1, status: 1 }).index({ societyId: 1, flatId: 1 }));

export const eventModels = [CommunityEvent, EventRsvp];
