import { Types } from 'mongoose';
import { CommunityEvent, EventRsvp } from '../models/shared';
import { errors } from '../utils/http';
import { filter as q } from '../utils/query';
import { audit } from './audit.service';
import { flatLabels, type GuardContext } from './visitor.service';

/*
 * Event entry. A token only identifies an RSVP: every scan is answered from the live event and RSVP of the guard's own
 * society. Visitor passes and vehicle tags have other formats and are never accepted here (and event tokens never there).
 */
type EventRow = { _id: Types.ObjectId; title: string; venue?: string; startsAt: Date; endsAt?: Date; status: string; singleEntry?: boolean };
type RsvpRow = { _id: Types.ObjectId; eventId: Types.ObjectId; flatId: Types.ObjectId; adults: number; children: number; guests: number; total: number; status: string; tokenStatus?: string; paymentStatus: string; checkedIn: number; checkIns: { at: Date; requestId?: string }[] };
const HOUR = 3600_000;
const OPENS_BEFORE = 3 * HOUR;

export class EventService {
  private async load(ctx: GuardContext, raw: string) {
    const code = raw.trim().toUpperCase();
    if (!/^EVT(-[A-Z0-9]{4}){3}$/.test(code)) throw errors.invalid('NOT_EVENT_TOKEN', 'This is not an event token. Scan visitor passes under Scan QR.');
    const { societyId } = ctx.assignment;
    const rsvp = await EventRsvp.findOne(q({ societyId, token: code })).lean() as unknown as RsvpRow | null;
    const event = rsvp && await CommunityEvent.findOne(q({ _id: rsvp.eventId, societyId })).lean() as unknown as EventRow | null;
    if (!rsvp || !event) throw errors.notFound('Event token');
    return { rsvp, event };
  }
  /** Why the token does not admit anybody now; null when it does. */
  private problem(rsvp: RsvpRow, event: EventRow, now = Date.now()): { code: string; message: string } | null {
    const single = event.singleEntry ?? true, ends = event.endsAt ? +event.endsAt : +event.startsAt + 12 * HOUR;
    if (event.status === 'CANCELLED') return { code: 'EVENT_CANCELLED', message: 'This event was cancelled' };
    if (rsvp.status !== 'CONFIRMED') return { code: 'RSVP_CANCELLED', message: 'This RSVP was cancelled' };
    if (rsvp.checkedIn > 0 && (single || rsvp.checkedIn >= rsvp.total)) return { code: 'TOKEN_ALREADY_USED', message: 'This token was already used' };
    if (event.status !== 'PUBLISHED' || now > ends) return { code: 'TOKEN_EXPIRED', message: 'This event is over' };
    if (rsvp.tokenStatus !== 'ACTIVE') return { code: 'TOKEN_INVALID', message: 'This token is not valid' };
    if (now < +event.startsAt - OPENS_BEFORE) return { code: 'EVENT_NOT_OPEN', message: 'Entry opens 3 hours before the event' };
    return null;
  }
  private async view(rsvp: RsvpRow, event: EventRow) {
    const [labels, [sums]] = await Promise.all([flatLabels([rsvp.flatId]),
      EventRsvp.aggregate<{ registered: number; checkedIn: number }>([{ $match: { eventId: event._id, status: 'CONFIRMED' } }, { $group: { _id: null, registered: { $sum: '$total' }, checkedIn: { $sum: '$checkedIn' } } }])]);
    const problem = this.problem(rsvp, event), single = event.singleEntry ?? true;
    return { eventId: String(event._id), event: event.title, venue: event.venue ?? null, startsAt: event.startsAt, flat: labels.get(String(rsvp.flatId)) ?? null, adults: rsvp.adults, children: rsvp.children, guests: rsvp.guests, total: rsvp.total, checkedIn: rsvp.checkedIn,
      remaining: problem ? 0 : rsvp.total - rsvp.checkedIn, singleEntry: single, feeDue: rsvp.paymentStatus === 'DUE', firstEntryAt: rsvp.checkIns[0]?.at ?? null, valid: !problem, problem, registered: sums?.registered ?? 0, eventCheckedIn: sums?.checkedIn ?? 0 };
  }

  async verify(ctx: GuardContext, code: string) {
    const { rsvp, event } = await this.load(ctx, code);
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.event.token_scanned', resourceType: 'event_rsvp', resourceId: rsvp._id });
    return this.view(rsvp, event);
  }

  async checkIn(ctx: GuardContext, input: { code: string; persons?: number; clientRequestId: string }) {
    const { rsvp, event } = await this.load(ctx, input.code);
    // The same request sent again after a lost answer is the same entry.
    if (rsvp.checkIns.some(item => item.requestId === input.clientRequestId)) return { ...await this.view(rsvp, event), duplicate: true };
    const problem = this.problem(rsvp, event);
    if (problem) throw errors.conflict(problem.code, problem.message);
    const left = rsvp.total - rsvp.checkedIn, persons = input.persons ?? left;
    if (persons > left) throw errors.conflict('TOO_MANY_PERSONS', 'Only ' + left + ' of this RSVP can still enter');
    // Matching the number already inside makes a second guard's simultaneous scan fail instead of admitting twice.
    const saved = await EventRsvp.findOneAndUpdate(q({ _id: rsvp._id, status: 'CONFIRMED', tokenStatus: 'ACTIVE', checkedIn: rsvp.checkedIn }),
      { $inc: { checkedIn: persons }, $push: { checkIns: { at: new Date(), by: new Types.ObjectId(ctx.userId), gateId: new Types.ObjectId(String(ctx.assignment.gateId)), persons, requestId: input.clientRequestId } } } as never, { returnDocument: 'after' }).lean() as unknown as RsvpRow | null;
    if (!saved) throw errors.conflict('TOKEN_ALREADY_USED', 'This token was just used or cancelled');
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.event.checked_in', resourceType: 'event_rsvp', resourceId: rsvp._id });
    return { ...await this.view(saved, event), duplicate: false };
  }
}
