import { Types } from 'mongoose';
import { z } from 'zod';
import { allows, authorityFor } from '../access/authority.js';
import { objectId } from '../auth/schemas.js';
import { User } from '../auth/models.js';
import type { Config } from '../config.js';
import type { Identity } from '../resident/service.js';
import { notify } from '../core/events.js';
import { conflict, define, notFound, type Limiter } from '../core/routes.js';
import { audit, Gate, SecurityGuard, VisitorInvitation, VisitorInvitationPhoto, VisitorPass } from '../platform/models.js';
import { readMedia, withMedia } from '../media.js';
import { Society, Visitor, visitorStatuses, type VisitorRecord } from '../resident/models.js';
import { rulesOf } from '../society-settings/rules.js';
import { dayBounds } from '../security/routes.js';
import { flatLabels, mobile, onDutyGuardIds, passDigest, phrase, requireVisitorsModule, residentFlat, vehicle, visitorView } from './common.js';
import { addInvitation, cancelInvitation, issuePass, loadInvitation, passFor } from './invitations.js';

/*
 * Resident App visitor management: /resident/visitors/*.
 * It works on the same invitations, passes and visits as /visitors/* and the Guard API; nothing is stored twice.
 * Society, block and flat always come from the caller's active membership. A resident sees the visits of that flat only.
 * States and transitions: backend/docs/VISITOR_MANAGEMENT.md.
 */
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const tag = 'Resident visitors';
const roles = 'Approved resident of the active flat';

/** API visitor type -> the category stored on invitations and visits. */
export const visitorTypeCategories = {
  GUEST: 'Guest', FAMILY: 'Family', FRIEND: 'Friend', DELIVERY: 'Delivery', CAB_DRIVER: 'Cab',
  SERVICE_PROVIDER: 'Service provider', MAINTENANCE: 'Maintenance', OTHER: 'Other',
} as const;
type VisitorTypeCode = keyof typeof visitorTypeCategories;
const typeCodes = Object.keys(visitorTypeCategories) as [VisitorTypeCode, ...VisitorTypeCode[]];
const typeOf = (category?: string | null) => typeCodes.find(code => visitorTypeCategories[code].toLowerCase() === (category ?? '').toLowerCase()) ?? 'OTHER';
/** Categories are stored with different capitals by the two APIs ("Service provider" and "Service Provider"). */
const categoryIs = (code: VisitorTypeCode) => new RegExp('^' + visitorTypeCategories[code] + '$', 'i');

const instant = z.iso.datetime({ offset: true });
const internationalMobile = z.string().trim().regex(/^\+/, 'Include the country code, for example +919876543210').pipe(mobile);
const createInput = z.strictObject({
  visitorName: phrase(80), mobileNumber: internationalMobile, visitorType: z.enum(typeCodes), purpose: phrase(120),
  expectedArrivalAt: instant, expectedDepartureAt: instant.optional(),
  visitorCount: z.number().int().min(1).max(20).default(1), vehicleNumber: vehicle.optional(), company: phrase(80).optional(),
  additionalInstructions: phrase(300).optional(),
});
const invitationStates = ['APPROVED', 'ACTIVE', 'CHECKED_IN', 'COMPLETED', 'EXPIRED', 'CANCELLED'] as const;
type InvitationState = typeof invitationStates[number];
const paging = { cursor: z.string().regex(/^\d{1,15}_[a-f0-9]{24}$/).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) };
const range = { from: instant.optional(), to: instant.optional(), visitorType: z.enum(typeCodes).optional() };
const invitationQuery = z.strictObject({ ...paging, ...range, status: z.enum([...invitationStates, 'UPCOMING']).optional() });
const visitQuery = z.strictObject({ ...paging, ...range, status: z.enum([...visitorStatuses, 'EXPIRED', 'INSIDE', 'HISTORY']).optional() });
const preCheckoutInput = z.strictObject({ expectedDepartureAt: instant, note: phrase(200).optional() });

type Scope = Awaited<ReturnType<typeof residentFlat>>;
type Filter = Record<string, unknown>;
type Invitation = NonNullable<Awaited<ReturnType<typeof loadInvitation>>>;
type Visit = VisitorRecord & { _id: Types.ObjectId };

/** Newest first by creation time. Visit ids are derived from idempotency keys, so they carry no order of their own. */
const before = (cursor?: string): Filter => {
  if (!cursor) return {};
  const [time, id] = cursor.split('_') as [string, string];
  return { $or: [{ createdAt: { $lt: new Date(Number(time)) } }, { createdAt: new Date(Number(time)), _id: { $lt: new Types.ObjectId(id) } }] };
};
const paged = <R extends { _id: Types.ObjectId; createdAt: Date }, V>(rows: R[], limit: number, view: (row: R) => V) => {
  const last = rows.length > limit ? rows[limit - 1] : undefined;
  return { items: rows.slice(0, limit).map(view), nextCursor: last ? last.createdAt.getTime() + '_' + String(last._id) : null };
};
const between = (query: { from?: string; to?: string }) => ({ ...(query.from && { $gte: new Date(query.from) }), ...(query.to && { $lt: new Date(query.to) }) });

/** Which invitations of the flat have a guest inside, have been visited, or have a fully used pass. */
async function facts(scope: Scope) {
  const flat = { societyId: scope.societyId, flatId: scope.flatId, invitationId: { $type: 'objectId' } };
  const [inside, visited] = await Promise.all([
    Visitor.distinct('invitationId', { ...flat, status: 'CHECKED_IN' } as never), Visitor.distinct('invitationId', { ...flat, status: 'CHECKED_OUT' } as never),
  ]);
  const used = await VisitorPass.distinct('invitationId', { societyId: scope.societyId, invitationId: { $in: visited }, consumedAt: { $type: 'date' }, revokedAt: { $exists: false } } as never);
  return { inside, visited, used };
}
type Facts = Awaited<ReturnType<typeof facts>>;

/**
 * The invitation's public state, derived from stored records and the clock so it can never disagree with them.
 * A resident's own invitation is its approval: APPROVED before its window opens, ACTIVE while the QR can be used.
 */
function stateOf(row: { _id: Types.ObjectId; status: string; validFrom: Date; expiresAt: Date }, known: Facts, now = new Date()): InvitationState {
  const has = (list: unknown[]) => list.some(id => String(id) === String(row._id));
  if (has(known.inside)) return 'CHECKED_IN';
  if (has(known.used)) return 'COMPLETED';
  if (row.status === 'REVOKED') return 'CANCELLED';
  if (row.status === 'EXPIRED' || row.expiresAt <= now) return has(known.visited) ? 'COMPLETED' : 'EXPIRED';
  return row.validFrom > now ? 'APPROVED' : 'ACTIVE';
}

/** The stateOf rules as a database filter. */
function stateFilter(state: InvitationState | 'UPCOMING', known: Facts, now: Date): Filter {
  const closed = [...known.inside, ...known.used];
  const open = { _id: { $nin: closed }, status: { $in: ['PENDING', 'ACCEPTED'] }, expiresAt: { $gt: now } };
  const ended = { $or: [{ status: 'EXPIRED' }, { status: { $in: ['PENDING', 'ACCEPTED'] }, expiresAt: { $lte: now } }] };
  const filters: Record<InvitationState | 'UPCOMING', Filter> = {
    UPCOMING: open, APPROVED: { ...open, validFrom: { $gt: now } }, ACTIVE: { ...open, validFrom: { $lte: now } },
    CHECKED_IN: { _id: { $in: known.inside } },
    COMPLETED: { $and: [{ _id: { $nin: known.inside } }, { $or: [{ _id: { $in: known.used } }, { _id: { $in: known.visited }, ...ended }] }] },
    EXPIRED: { _id: { $nin: [...closed, ...known.visited] }, ...ended }, CANCELLED: { _id: { $nin: closed }, status: 'REVOKED' },
  };
  return filters[state];
}

function invitationOut(row: Invitation, scope: Scope, known: Facts, hasPhoto = false) {
  const status = stateOf(row, known);
  return {
    id: String(row._id), status, visitorName: row.guestName ?? 'Guest', mobileNumber: row.guestMobile ?? null, visitorType: typeOf(row.category),
    purpose: row.purpose ?? null, visitorCount: row.guestCount ?? 1, vehicleNumber: row.vehicleNumber ?? null, company: row.company ?? null,
    additionalInstructions: row.instructions ?? null, flat: scope.flat,
    expectedArrivalAt: (row.expectedArrivalAt ?? row.validFrom).toISOString(), expectedDepartureAt: row.expectedDepartureAt?.toISOString() ?? null,
    validFrom: row.validFrom.toISOString(), expiresAt: row.expiresAt.toISOString(), entryPolicy: (row.maxUses ?? 1) > 1 ? 'REUSABLE' : 'SINGLE_ENTRY',
    canCancel: status === 'APPROVED' || status === 'ACTIVE', hasQr: status === 'APPROVED' || status === 'ACTIVE' || status === 'CHECKED_IN',
    photoUrl: hasPhoto ? '/api/v1/visitors/invitations/' + String(row._id) + '/photo' : null, createdAt: row.createdAt.toISOString(),
  };
}

async function visitsOut(rows: Visit[], scope: Scope) {
  const gates = await Gate.find({ _id: { $in: rows.flatMap(row => [row.checkInGateId, row.checkOutGateId].filter(id => id !== undefined)) } }).select('name').lean();
  const gateName = (id?: Types.ObjectId | null) => gates.find(gate => id && gate._id.equals(id))?.name ?? null;
  const labels = new Map([[scope.flatId, scope.flat]]);
  return new Map(rows.map(row => {
    const view = visitorView(row, labels);
    return [String(row._id), { ...view, visitorType: typeOf(row.category), entryType: row.invitationId ? 'INVITATION' : 'WALK_IN',
      visitStatus: ['PENDING', 'APPROVED'].includes(view.status) ? 'EXPECTED' : view.status,
      checkInGate: gateName(row.checkInGateId), checkOutGate: gateName(row.checkOutGateId),
      canRequestPreCheckout: row.status === 'CHECKED_IN' && row.preCheckoutStatus !== 'CONFIRMED_BY_GUARD',
      canCancelPreCheckout: row.status === 'CHECKED_IN' && row.preCheckoutStatus === 'REQUESTED' }] as const;
  }));
}

async function loadVisit(id: string, scope: Scope) {
  const row = await Visitor.findOne({ _id: objectId.parse(id), societyId: scope.societyId, flatId: scope.flatId }).lean<Visit>();
  if (!row) throw notFound('Visit');
  return row;
}
const visitOut = async (row: Visit, scope: Scope) => (await visitsOut([row], scope)).get(String(row._id))!;

/** A gate request for any flat the caller belongs to: a push may concern a flat other than the active one. Anything else is "not found". */
async function loadRequest(identity: Identity, id: string) {
  const row = await Visitor.findById(objectId.parse(id)).lean<Visit>();
  if (!row) throw notFound('Visit');
  const flatId = String(row.flatId), authority = await authorityFor(identity.claims.sub, String(row.societyId));
  if (!authority.flatIds.includes(flatId) || !allows(authority, 'visitors:read', flatId)) throw notFound('Visit');
  await requireVisitorsModule(String(row.societyId));
  return { row, mayDecide: allows(authority, 'visitors:approve', flatId) };
}

const qrOut = (pass: NonNullable<Awaited<ReturnType<typeof passFor>>>) => {
  const code = pass.token ? passDigest(pass.token).slice(0, 10).toUpperCase() : null;
  return { qrData: pass.qrData, entryCode: code && code.slice(0, 5) + '-' + code.slice(5), expiresAt: pass.expiresAt, used: pass.consumed };
};

export function residentVisitorRoutes(config: Config, limit: Limiter) {
  return [
    define({ method: 'get', path: '/resident/visitors/summary', tag, roles, summary: 'Visitor counts for the resident dashboard', query: z.strictObject({}),
      run: async ({ identity }) => {
        const scope = await residentFlat(identity, 'visitors:read');
        const day = await dayBounds(scope.societyId), { now } = day, today = { $gte: day.start, $lt: day.end };
        const flat = { societyId: scope.societyId, flatId: scope.flatId };
        const known = await facts(scope);
        const upcoming = stateFilter('UPCOMING', known, now);
        const [todaysVisitors, inside, completedToday, pendingApprovals, upcomingInvitations, expectedToday, cancelled] = await Promise.all([
          Visitor.countDocuments({ ...flat, checkedInAt: today }), Visitor.countDocuments({ ...flat, status: 'CHECKED_IN' }),
          Visitor.countDocuments({ ...flat, status: 'CHECKED_OUT', checkedOutAt: today }),
          Visitor.countDocuments({ ...flat, status: 'PENDING', approvalExpiresAt: { $gt: now } }),
          VisitorInvitation.countDocuments({ ...flat, ...upcoming } as never),
          VisitorInvitation.countDocuments({ ...flat, ...upcoming, validFrom: { $lt: day.end } } as never),
          VisitorInvitation.countDocuments({ ...flat, ...stateFilter('CANCELLED', known, now), revokedAt: { $gte: new Date(now.getTime() - 30 * DAY) } } as never),
        ]);
        return { todaysVisitors, expectedToday, inside, completedToday, upcomingInvitations, pendingApprovals, cancelledLast30Days: cancelled, flat: scope.flat, timezone: scope.timezone };
      } }),

    define({ method: 'post', path: '/resident/visitors/invitations', tag, roles, status: 201, body: createInput, message: 'Visitor invited',
      summary: 'Invite a visitor to your active flat. Single entry; returns the QR to share', run: async ({ identity, body }) => {
        await limit('visitor-invite', identity.claims.sub, 30, 3600);
        const scope = await residentFlat(identity, 'visitors:invite');
        const now = Date.now();
        const arrival = new Date(body.expectedArrivalAt), departure = body.expectedDepartureAt ? new Date(body.expectedDepartureAt) : undefined;
        if (arrival.getTime() < now - 5 * MINUTE) throw conflict('INVALID_WINDOW', 'The expected arrival cannot be in the past');
        if (departure && departure <= arrival) throw conflict('INVALID_WINDOW', 'The expected departure must be after the arrival');
        if (departure && departure.getTime() > arrival.getTime() + 30 * DAY) throw conflict('INVALID_WINDOW', 'The expected departure must be within 30 days of the arrival');
        const closes = arrival.getTime() + config.VISITOR_PASS_HOURS * HOUR;
        const row = await addInvitation(identity.claims.sub, scope, {
          validFrom: new Date(Math.max(now, arrival.getTime() - config.VISITOR_EARLY_ARRIVAL_MINUTES * MINUTE)),
          expiresAt: new Date(departure ? Math.min(closes, departure.getTime()) : closes), expectedArrivalAt: arrival, expectedDepartureAt: departure,
          guestName: body.visitorName, guestMobile: body.mobileNumber, guestCount: body.visitorCount, purpose: body.purpose,
          category: visitorTypeCategories[body.visitorType], vehicleNumber: body.vehicleNumber, company: body.company, instructions: body.additionalInstructions,
          // Entry policy is the server's decision: one entry per invitation. Reusable passes are issued through /visitors/invitations (FREQUENT).
          visitorType: 'ONE_TIME', maxUses: 1 });
        const pass = await issuePass(config, identity.claims.sub, scope, row).catch(error => {
          if (error instanceof Error && 'code' in error && (error.code === 'PASS_DISABLED' || error.code === 'GUEST_PHOTO_REQUIRED')) return null;
          throw error;
        });
        return { ...invitationOut(row, scope, { inside: [], visited: [], used: [] }), qr: pass && qrOut(pass) };
      } }),

    define({ method: 'get', path: '/resident/visitors/invitations', tag, roles, query: invitationQuery,
      summary: 'Invitations of your active flat, newest first. status=UPCOMING lists those that can still be used', run: async ({ identity, query }) => {
        const scope = await residentFlat(identity, 'visitors:read');
        const known = await facts(scope);
        const window = between(query);
        const rows = await VisitorInvitation.find({ $and: [{ societyId: scope.societyId, flatId: scope.flatId }, before(query.cursor),
          ...(query.status ? [stateFilter(query.status, known, new Date())] : []), ...(query.visitorType ? [{ category: categoryIs(query.visitorType) }] : []),
          ...(query.from || query.to ? [{ $or: [{ expectedArrivalAt: window }, { expectedArrivalAt: null, validFrom: window }] }] : [])] } as never)
          .sort({ createdAt: -1, _id: -1 }).limit(query.limit + 1).lean<Invitation[]>();
        return paged(rows, query.limit, row => invitationOut(row, scope, known));
      } }),

    define({ method: 'get', path: '/resident/visitors/invitations/:id', tag, roles, summary: 'One invitation of your flat with its visits', run: async ({ identity, params }) => {
      const scope = await residentFlat(identity, 'visitors:read');
      const row = await loadInvitation(params.id!, scope);
      const [known, photo, inviter, visits] = await Promise.all([facts(scope), VisitorInvitationPhoto.exists({ invitationId: row._id }),
        User.findById(row.invitedBy).select('fullName').lean(),
        Visitor.find({ societyId: scope.societyId, flatId: scope.flatId, invitationId: row._id }).sort({ createdAt: -1 }).limit(20).lean<Visit[]>()]);
      const views = await visitsOut(visits, scope);
      return { ...invitationOut(row, scope, known, Boolean(photo)), invitedBy: inviter?.fullName ?? null, visits: visits.map(visit => views.get(String(visit._id))!) };
    } }),

    define({ method: 'post', path: '/resident/visitors/invitations/:id/cancel', tag, roles, message: 'Invitation cancelled',
      summary: 'Cancel an unused invitation. Its QR stops working immediately', run: async ({ identity, params }) => {
        const scope = await residentFlat(identity, 'visitors:invite');
        const row = await loadInvitation(params.id!, scope);
        const state = stateOf(row, await facts(scope));
        if (state === 'CHECKED_IN') throw conflict('VISITOR_INSIDE', 'This visitor is already inside. Ask the gate to record the exit.');
        if (state !== 'APPROVED' && state !== 'ACTIVE') throw conflict('INVALID_STATUS', 'Only an open invitation can be cancelled');
        const updated = await cancelInvitation(identity.claims.sub, scope, row._id);
        return invitationOut(updated as Invitation, scope, await facts(scope));
      } }),

    define({ method: 'get', path: '/resident/visitors/invitations/:id/qr', tag, roles, summary: 'The invitation\'s QR. It holds only a random token; no personal data',
      run: async ({ identity, params, res }) => {
        const scope = await residentFlat(identity, 'visitors:invite');
        const row = await loadInvitation(params.id!, scope);
        const state = stateOf(row, await facts(scope));
        if (state === 'CANCELLED' || state === 'EXPIRED' || state === 'COMPLETED') throw conflict('INVITATION_CLOSED', 'This invitation can no longer be used');
        const pass = await passFor(config, row._id) ?? await issuePass(config, identity.claims.sub, scope, row);
        res.set('Cache-Control', 'private, no-store');
        return { invitationId: String(row._id), status: state, validFrom: row.validFrom.toISOString(), ...qrOut(pass) };
      } }),

    define({ method: 'get', path: '/resident/visitors/visits', tag, roles, query: visitQuery,
      summary: 'Visits to your active flat, newest first. status=INSIDE or HISTORY for the dashboard tabs', run: async ({ identity, query }) => {
        const scope = await residentFlat(identity, 'visitors:read');
        const now = new Date();
        const open = { status: { $in: ['PENDING', 'APPROVED'] } }, lapsed = { $or: [{ approvalExpiresAt: { $lte: now } }, { approvalExpiresAt: null }] };
        const status: Filter = !query.status ? {} : query.status === 'INSIDE' ? { status: 'CHECKED_IN' }
          : query.status === 'HISTORY' ? { $or: [{ status: { $in: ['CHECKED_OUT', 'REJECTED', 'CANCELLED'] } }, { ...open, approvalExpiresAt: { $lte: now } }] }
            : query.status === 'EXPIRED' ? { ...open, ...lapsed }
              : query.status === 'PENDING' || query.status === 'APPROVED' ? { status: query.status, approvalExpiresAt: { $gt: now } } : { status: query.status };
        const rows = await Visitor.find({ $and: [{ societyId: scope.societyId, flatId: scope.flatId }, status, before(query.cursor),
          ...(query.visitorType ? [{ category: categoryIs(query.visitorType) }] : []), ...(query.from || query.to ? [{ createdAt: between(query) }] : [])] } as never)
          .sort({ createdAt: -1, _id: -1 }).limit(query.limit + 1).lean<Visit[]>();
        const views = await visitsOut(rows, scope);
        return paged(rows, query.limit, row => views.get(String(row._id))!);
      } }),

    define({ method: 'get', path: '/resident/visitors/visits/:id', tag, roles, summary: 'One visit to your flat', run: async ({ identity, params }) => {
      const scope = await residentFlat(identity, 'visitors:read');
      return visitOut(await loadVisit(params.id!, scope), scope);
    } }),

    define({ method: 'get', path: '/resident/visitors/requests/:id', tag, roles: 'Approved resident of the visitor\'s flat',
      summary: 'A visitor asking to enter: who, why, which gate and guard. Decide with /visitors/{id}/approve or /reject', run: async ({ identity, params, res }) => {
        const { row, mayDecide } = await loadRequest(identity, params.id!);
        const [labels, society, gate, guard, photos] = await Promise.all([flatLabels([row.flatId]), Society.findById(row.societyId).select('name').lean(),
          row.gateId ? Gate.findById(row.gateId).select('name').lean() : null, row.guardId ? SecurityGuard.findById(row.guardId).select('userId').lean() : null, withMedia('VISITOR', [row._id])]);
        const guardUser = guard && await User.findById(guard.userId).select('fullName').lean();
        const view = visitorView(row, labels);
        res.set('Cache-Control', 'private, no-store');
        return { ...view, visitorType: typeOf(row.category), society: society?.name ?? null, gate: gate?.name ?? null, guardName: guardUser?.fullName ?? null,
          requestedAt: (row.approvalRequestedAt ?? row.createdAt).toISOString(), hasPhoto: photos.has(String(row._id)), canDecide: mayDecide && view.status === 'PENDING' };
      } }),

    define({ method: 'get', path: '/resident/visitors/requests/:id/photo', tag, roles: 'Approved resident of the visitor\'s flat', summary: 'The photo the guard took', run: async ({ identity, params, res }) => {
      const { row } = await loadRequest(identity, params.id!);
      const { mime, content } = await readMedia('VISITOR', String(row.societyId), String(row._id));
      res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).type(mime).send(content);
    } }),

    define({ method: 'post', path: '/resident/visitors/visits/:id/pre-checkout', tag, roles, body: preCheckoutInput, message: 'The gate has been told',
      summary: 'Tell the gate when a visitor inside will leave. The visit stays open until a guard records the exit', run: async ({ identity, params, body }) => {
        const scope = await residentFlat(identity, 'visitors:invite');
        await limit('visitor-pre-checkout', identity.claims.sub, 30, 3600);
        if (!(await rulesOf(scope.societyId)).visitors.preCheckoutEnabled) throw conflict('PRE_CHECKOUT_DISABLED', 'Your society has switched this off. Tell the guard at the gate');
        const existing = await loadVisit(params.id!, scope);
        const now = new Date(), departure = new Date(body.expectedDepartureAt);
        if (departure.getTime() < now.getTime() - MINUTE || departure.getTime() > now.getTime() + 30 * DAY) {
          throw conflict('INVALID_DEPARTURE', 'Choose an expected departure from now up to 30 days ahead');
        }
        const row = await Visitor.findOneAndUpdate({ _id: existing._id, societyId: scope.societyId, flatId: scope.flatId, status: 'CHECKED_IN', preCheckoutStatus: { $ne: 'CONFIRMED_BY_GUARD' } },
          { $set: { preCheckoutStatus: 'REQUESTED', expectedDepartureAt: departure, preCheckoutRequestedAt: now, preCheckoutRequestedBy: identity.claims.sub,
            ...(body.note && { preCheckoutNote: body.note }) }, ...(!body.note && { $unset: { preCheckoutNote: 1 } }) }, { returnDocument: 'after' }).lean<Visit>();
        if (!row) {
          throw (await loadVisit(params.id!, scope)).status === 'CHECKED_IN' ? conflict('PRE_CHECKOUT_CONFIRMED', 'The gate has already confirmed this departure')
            : conflict('VISITOR_NOT_INSIDE', 'This visitor is not inside');
        }
        await audit({ societyId: scope.societyId, actorId: identity.claims.sub, action: 'visitor.pre_checkout_requested', resourceType: 'Visitor', resourceId: String(row._id) });
        const time = departure.toLocaleTimeString('en-IN', { timeZone: scope.timezone || 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
        await notify(await onDutyGuardIds(scope.societyId), scope.societyId, { title: 'Visitor leaving soon', message: (row.fullName ?? 'A visitor') + ' (' + scope.flat + ') is expected to leave at ' + time,
          type: 'VISITOR_PRE_CHECKOUT', resourceType: 'visitor', resourceId: String(row._id) }, 'guard');
        return visitOut(row, scope);
      } }),

    define({ method: 'post', path: '/resident/visitors/visits/:id/cancel-pre-checkout', tag, roles, message: 'Departure notice withdrawn',
      summary: 'Withdraw a pre check-out the gate has not confirmed yet', run: async ({ identity, params }) => {
        const scope = await residentFlat(identity, 'visitors:invite');
        const existing = await loadVisit(params.id!, scope);
        const row = await Visitor.findOneAndUpdate({ _id: existing._id, societyId: scope.societyId, flatId: scope.flatId, status: 'CHECKED_IN', preCheckoutStatus: 'REQUESTED' },
          { $set: { preCheckoutStatus: 'CANCELLED' } }, { returnDocument: 'after' }).lean<Visit>();
        if (!row) throw conflict('PRE_CHECKOUT_NOT_REQUESTED', 'There is no open pre check-out to cancel');
        await audit({ societyId: scope.societyId, actorId: identity.claims.sub, action: 'visitor.pre_checkout_cancelled', resourceType: 'Visitor', resourceId: String(row._id) });
        return visitOut(row, scope);
      } }),
  ];
}
