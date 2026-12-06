import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { Types, type Model } from 'mongoose';
import { z } from 'zod';
import { User } from '../../../backend/src/auth/models';
import { normalizeMobile, objectId, schemas } from '../../../backend/src/auth/schemas';
import { normalizeUsername, usernameProblem } from '../../../backend/src/credentials/core';
import { HttpError } from '../../../backend/src/http';
import {
  Block, Delivery, Flat, MaintenanceRequest, Notice, Notification, roles as residentRoles, SocietyMembership, Visitor,
} from '../../../backend/src/resident/models';
import { forbidden, requireActiveSociety, type Permission } from './access';
import { AmenityBooking } from './dashboard.models';
import { localDay, shiftDay } from './dashboard.service';
import { Amenity, AuditLog, Gate } from './setup/models';

/*
 * Write actions behind the dashboard quick actions. Each one:
 * - derives the society from the caller's session, never from the request body,
 * - checks the caller's permission in that society,
 * - checks that every referenced flat, gate, amenity or resident belongs to the same society,
 * - writes to the shared collections the resident app and guard app already read,
 * - is idempotent on submissionId, and
 * - writes an audit entry.
 */

type Identity = { claims: { sub: string }; adminActiveSocietyId?: string; platform?: boolean };
type Context = Awaited<ReturnType<typeof requireActiveSociety>>;
type Actor = { userId: string; context: Context };

const phrase = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]+$/u, 'Remove control characters');
const longText = (max: number) => z.string().trim().min(1).max(max).regex(/^(?:[^\p{Cc}]|[\t\n\r])+$/u, 'Remove control characters');
const submissionId = z.uuid();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
export const visitorCategories = ['Guest', 'Delivery', 'Cab', 'Domestic staff', 'Service provider', 'Contractor', 'Vehicle', 'Other'] as const;
export const maintenanceCategories = ['Plumbing', 'Electrical', 'Carpentry', 'Cleaning', 'Lift', 'Security', 'Common area', 'Other'] as const;
export const maintenancePriorities = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export const noticeCategories = ['General', 'Maintenance', 'Security', 'Event', 'Billing', 'Emergency'] as const;

export const inputs = {
  resident: z.strictObject({
    fullName: phrase(100), countryCode: schemas.send.shape.countryCode, mobileNumber: schemas.send.shape.mobileNumber,
    email: z.email().max(254).optional(), flatId: objectId, residentType: z.enum(['OWNER', 'TENANT']), moveInDate: z.iso.date().optional(),
    /** Optional sign-in username (never a password: the resident activates the account and sets their own). */
    username: z.string().trim().min(1).max(64).optional(),
  }),
  visitor: z.strictObject({
    submissionId, flatId: objectId, gateId: objectId, fullName: phrase(80), purpose: phrase(120), category: z.enum(visitorCategories),
    vehicleNumber: z.string().trim().toUpperCase().regex(/^[A-Z0-9 -]{4,16}$/).optional(), expectedDate: z.iso.date(),
  }).refine(row => !['Cab', 'Vehicle'].includes(row.category) || Boolean(row.vehicleNumber), { path: ['vehicleNumber'], message: 'Vehicle number required' }),
  delivery: z.strictObject({ submissionId, flatId: objectId, carrier: phrase(60) }),
  maintenance: z.strictObject({
    submissionId, flatId: objectId, title: phrase(120), category: z.enum(maintenanceCategories), priority: z.enum(maintenancePriorities),
  }),
  notice: z.strictObject({
    submissionId, title: phrase(150), category: z.enum(noticeCategories), body: longText(5000),
    blockId: objectId.optional(), expiresOn: z.iso.date().optional(),
  }),
  booking: z.strictObject({
    submissionId, amenityId: objectId, flatId: objectId, userId: objectId, date: z.iso.date(), startTime: time, endTime: time,
  }).refine(row => row.endTime > row.startTime, { path: ['endTime'], message: 'End time must be after the start time' }),
};
const flatLookup = z.strictObject({ q: z.string().trim().max(24).regex(/^[\w -]*$/).optional() });

const created = z.object({ id: objectId, status: z.string() });
const option = z.object({ id: objectId, label: z.string() });

/** Converts a wall-clock time in the society timezone into an instant. */
export function zonedInstant(date: string, clock: string, timezone: string) {
  const guess = Date.parse(date + 'T' + clock + ':00Z');
  const offset = (at: number) => {
    const parts = new Intl.DateTimeFormat('en', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at));
    const value = (type: string) => Number(parts.find(part => part.type === type)?.value);
    return Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second')) - at;
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first));
}

/** Deterministic id per actor, society and submission, so retries return the first record instead of creating another. */
const recordId = (kind: string, actor: Actor, submission: string) =>
  new Types.ObjectId(createHash('sha256').update(JSON.stringify(['admin-action', kind, actor.context.id, actor.userId, submission])).digest('hex').slice(0, 24));
const duplicateKey = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;

type StatusLookup = (filter: { _id: Types.ObjectId; societyId: string }) => Promise<{ status?: string | null } | null>;
const statusOf = (model: Model<never>): StatusLookup => filter =>
  (model as unknown as Model<{ status?: string }>).findOne(filter).select('status').lean<{ status?: string | null }>().exec();

async function idempotent(kind: string, actor: Actor, submission: string, model: Model<never>, create: (id: Types.ObjectId) => Promise<{ status: string }>) {
  const id = recordId(kind, actor, submission);
  try {
    const row = await create(id);
    await record(actor, kind + '.created', kind, id);
    return { id: String(id), status: row.status, created: true };
  } catch (error) {
    if (!duplicateKey(error)) throw error;
    const existing = await statusOf(model)({ _id: id, societyId: actor.context.id });
    if (!existing?.status) throw new HttpError(409, 'SUBMISSION_CONFLICT', 'This submission was already used. Reload the form and try again.');
    return { id: String(id), status: existing.status, created: false };
  }
}

async function record(actor: Actor, action: string, resourceType: string, resourceId: Types.ObjectId | string) {
  await AuditLog.create({ actorId: actor.userId, actorRole: actor.context.role, societyId: actor.context.id, action, resourceType, resourceId });
}

/** An active flat in an active block of the actor's society. */
async function societyFlat(context: Context, flatId: string) {
  const flat = await Flat.findOne({ _id: flatId, societyId: context.id, status: 'ACTIVE' }).select('blockId flatNumber').lean();
  if (!flat || !await Block.exists({ _id: flat.blockId, societyId: context.id, status: 'ACTIVE' })) {
    throw new HttpError(404, 'FLAT_NOT_FOUND', 'Flat unavailable in this society');
  }
  return flat;
}

const liveMembership = (now = new Date()) => ({ status: 'APPROVED' as const, $or: [{ moveOutDate: null }, { moveOutDate: { $gt: now } }] });

async function notifyFlat(context: Context, flatId: string, title: string, message: string, type: string) {
  const members = await SocietyMembership.find({ societyId: context.id, flatId, ...liveMembership() }).select('userId').limit(50).lean();
  if (members.length) {
    await Notification.insertMany(members.map(member => ({ userId: member.userId, societyId: context.id, title, message, type })));
  }
}

function dateWindow(context: Context, date: string, days: number, label: string) {
  const today = localDay(context.timezone);
  if (date < today || date > shiftDay(today, days)) {
    throw new HttpError(400, 'INVALID_DATE', label + ' must be between today and ' + days + ' days ahead');
  }
}

function flatLabel(flatNumber: string, blockCode?: string) {
  return blockCode && !flatNumber.startsWith(blockCode + '-') ? blockCode + '-' + flatNumber : flatNumber;
}
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Route = {
  method: 'get' | 'post'; path: string; permission: Permission; anyOf?: Permission[]; body?: z.ZodType; output: z.ZodType; id?: boolean;
  run: (actor: Actor, req: Request) => Promise<unknown>;
};

export function adminActionRoutes(identity: (req: Request) => Promise<Identity>) {
  const entries: Route[] = [
    { method: 'get', path: '/admin/lookups/flats', permission: 'dashboard:read', output: z.array(option.extend({ blockId: objectId })),
      async run({ context }, req) {
        const { q } = flatLookup.parse(req.query);
        const term = q?.toUpperCase().replace(/\s+/g, '') ?? '';
        const [code, number] = term.includes('-') ? [term.slice(0, term.indexOf('-')), term.slice(term.indexOf('-') + 1)] : ['', term];
        const blocks = await Block.find({ societyId: context.id, status: 'ACTIVE' }).select('blockCode').lean();
        const codes = new Map(blocks.map(block => [String(block._id), block.blockCode]));
        const matchingBlocks = code ? blocks.filter(block => block.blockCode === code) : blocks;
        const wholeBlock = !code && term ? blocks.filter(block => block.blockCode === term).map(block => block._id) : [];
        const rows = await Flat.find({ societyId: context.id, status: 'ACTIVE', blockId: { $in: matchingBlocks.map(block => block._id) },
          ...(number && { $or: [{ flatNumber: { $regex: '^' + escapeRegex(number) } }, { flatNumber: { $regex: '^[A-Z0-9]+-' + escapeRegex(number) } },
            ...(wholeBlock.length ? [{ blockId: { $in: wholeBlock } }] : [])] }) })
          .select('blockId flatNumber').sort({ blockId: 1, flatNumber: 1 }).limit(20).lean();
        return rows.map(row => ({ id: String(row._id), blockId: String(row.blockId), label: flatLabel(row.flatNumber, codes.get(String(row.blockId))) }));
      } },
    { method: 'get', path: '/admin/flats/:id/members', id: true, permission: 'residents:read', anyOf: ['residents:read', 'amenities:book'],
      output: z.array(z.object({ userId: objectId, fullName: z.string().nullable(), residentType: z.string() })),
      async run({ context }, req) {
        const flat = await societyFlat(context, objectId.parse(req.params.id));
        const members = await SocietyMembership.find({ societyId: context.id, flatId: flat._id, ...liveMembership() })
          .select('userId residentType').sort({ residentType: 1, _id: 1 }).limit(50).lean();
        const users = await User.find({ _id: { $in: members.map(member => member.userId) }, status: 'active' }).select('fullName').lean();
        const names = new Map(users.map(user => [String(user._id), user.fullName ?? null]));
        return members.filter(member => names.has(String(member.userId)))
          .map(member => ({ userId: String(member.userId), fullName: names.get(String(member.userId)) ?? null, residentType: member.residentType }));
      } },
    { method: 'get', path: '/admin/gates', permission: 'visitors:read', anyOf: ['visitors:read', 'security:read'],
      output: z.array(option.extend({ direction: z.string() })),
      async run({ context }) {
        const rows = await Gate.find({ societyId: context.id, status: 'ACTIVE' }).select('name direction').sort({ name: 1 }).limit(100).lean();
        return rows.map(row => ({ id: String(row._id), label: row.name, direction: row.direction }));
      } },
    { method: 'get', path: '/admin/amenities', permission: 'amenities:read', output: z.array(option),
      async run({ context }) {
        const rows = await Amenity.find({ societyId: context.id, status: 'ACTIVE' }).select('name').sort({ name: 1 }).limit(100).lean();
        return rows.map(row => ({ id: String(row._id), label: row.name }));
      } },

    { method: 'post', path: '/admin/residents', permission: 'residents:create', body: inputs.resident, output: created.extend({ userId: objectId }),
      async run(actor, req) {
        const input = inputs.resident.parse(req.body);
        const { context } = actor;
        await societyFlat(context, input.flatId);
        if (input.moveInDate && input.moveInDate > shiftDay(localDay(context.timezone), 90)) {
          throw new HttpError(400, 'INVALID_DATE', 'Move-in date can be at most 90 days ahead');
        }
        const mobileNumber = normalizeMobile({ countryCode: input.countryCode, mobileNumber: input.mobileNumber });
        const usernameIssue = input.username ? usernameProblem(input.username) : undefined;
        if (usernameIssue) throw new HttpError(400, 'INVALID_USERNAME', usernameIssue);
        // An existing account keeps its own profile. The details entered here only seed a new account,
        // which still needs the resident's own OTP verification before it can sign in.
        const user = await User.findOneAndUpdate({ mobileNumber }, { $setOnInsert: {
          mobileNumber, countryCode: input.countryCode, fullName: input.fullName, ...(input.email && { email: input.email.toLowerCase() }),
        } }, { upsert: true, returnDocument: 'after', runValidators: true }).select('_id').lean();
        if (!user) throw new HttpError(503, 'NOT_READY', 'The resident account could not be prepared');
        if (input.username) {
          // Only an account without a username gets one here; an existing sign-in name is never changed silently.
          try {
            await User.updateOne({ _id: user._id, normalizedUsername: { $exists: false } },
              { $set: { username: input.username, normalizedUsername: normalizeUsername(input.username) } });
          } catch (error) {
            if (duplicateKey(error)) throw new HttpError(409, 'USERNAME_TAKEN', 'This username is taken');
            throw error;
          }
        }
        const approve = context.role === 'SOCIETY_ADMIN' && context.permissions.includes('residents:approve');
        const now = new Date();
        try {
          const membership = await new SocietyMembership({
            userId: user._id, societyId: context.id, flatId: input.flatId, residentType: input.residentType,
            role: residentRoles[input.residentType], status: approve ? 'APPROVED' : 'PENDING',
            ...(approve && { approvedBy: actor.userId, approvedAt: now }),
            ...(input.moveInDate && { moveInDate: zonedInstant(input.moveInDate, '00:00', context.timezone) }),
          }).save();
          await record(actor, 'resident.created', 'resident', membership._id);
          return { id: String(membership._id), status: membership.status, userId: String(user._id) };
        } catch (error) {
          if (duplicateKey(error)) throw new HttpError(409, 'RESIDENT_EXISTS', 'This mobile number already has a record for this flat');
          throw error;
        }
      } },

    { method: 'post', path: '/admin/visitors/invitations', permission: 'visitors:create', body: inputs.visitor, output: created,
      async run(actor, req) {
        const input = inputs.visitor.parse(req.body);
        const { context } = actor;
        dateWindow(context, input.expectedDate, 30, 'Visit date');
        await societyFlat(context, input.flatId);
        if (!await Gate.exists({ _id: input.gateId, societyId: context.id, status: 'ACTIVE', direction: { $in: ['ENTRY', 'BOTH'] } })) {
          throw new HttpError(404, 'GATE_NOT_FOUND', 'Entry gate unavailable in this society');
        }
        const now = new Date();
        // Pre-approved for the whole visit day at the chosen gate. Guards check in only APPROVED visits
        // with a decision maker, an unexpired approval and their own gate, so these fields mirror that rule.
        const result = await idempotent('visitor', actor, input.submissionId, Visitor as unknown as Model<never>, id => Visitor.create({
          _id: id, societyId: context.id, flatId: input.flatId, gateId: input.gateId, fullName: input.fullName, purpose: input.purpose,
          category: input.category, ...(input.vehicleNumber && { vehicleNumber: input.vehicleNumber }),
          expectedAt: zonedInstant(input.expectedDate, '00:00', context.timezone), status: 'APPROVED',
          decisionBy: actor.userId, decidedAt: now,
          approvalExpiresAt: zonedInstant(shiftDay(input.expectedDate, 1), '00:00', context.timezone),
        }));
        if (result.created) await notifyFlat(context, input.flatId, 'Visitor pass issued',
          'The society office issued a gate pass for ' + input.fullName + ' on ' + input.expectedDate + '.', 'VISITOR');
        return { id: result.id, status: result.status };
      } },

    { method: 'post', path: '/admin/deliveries', permission: 'deliveries:create', body: inputs.delivery, output: created,
      async run(actor, req) {
        const input = inputs.delivery.parse(req.body);
        await societyFlat(actor.context, input.flatId);
        const result = await idempotent('delivery', actor, input.submissionId, Delivery as unknown as Model<never>, id => Delivery.create({
          _id: id, societyId: actor.context.id, flatId: input.flatId, carrier: input.carrier, status: 'PENDING',
        }));
        if (result.created) await notifyFlat(actor.context, input.flatId, 'Delivery at the gate',
          'A delivery from ' + input.carrier + ' is waiting for collection.', 'DELIVERY');
        return { id: result.id, status: result.status };
      } },

    { method: 'post', path: '/admin/maintenance/requests', permission: 'maintenance:create', body: inputs.maintenance, output: created,
      async run(actor, req) {
        const input = inputs.maintenance.parse(req.body);
        await societyFlat(actor.context, input.flatId);
        const result = await idempotent('maintenance', actor, input.submissionId, MaintenanceRequest as unknown as Model<never>, id => MaintenanceRequest.create({
          _id: id, societyId: actor.context.id, flatId: input.flatId, title: input.title, category: input.category, priority: input.priority, status: 'OPEN',
        }));
        return { id: result.id, status: result.status };
      } },

    { method: 'post', path: '/admin/notices', permission: 'notices:create', body: inputs.notice, output: created,
      async run(actor, req) {
        const input = inputs.notice.parse(req.body);
        const { context } = actor;
        if (input.blockId && !await Block.exists({ _id: input.blockId, societyId: context.id, status: 'ACTIVE' })) {
          throw new HttpError(404, 'BLOCK_NOT_FOUND', 'Block unavailable in this society');
        }
        if (input.expiresOn && input.expiresOn <= localDay(context.timezone)) {
          throw new HttpError(400, 'INVALID_DATE', 'The expiry date must be after today');
        }
        const result = await idempotent('notice', actor, input.submissionId, Notice as unknown as Model<never>, async id => {
          await Notice.create({ _id: id, societyId: context.id, title: input.title, category: input.category, body: input.body,
            createdBy: actor.userId, publishedAt: new Date(), ...(input.blockId && { blockId: input.blockId }),
            ...(input.expiresOn && { expiresAt: zonedInstant(shiftDay(input.expiresOn, 1), '00:00', context.timezone) }) });
          return { status: 'PUBLISHED' };
        });
        return { id: result.id, status: 'PUBLISHED' };
      } },

    { method: 'post', path: '/admin/bookings', permission: 'amenities:book', body: inputs.booking, output: created,
      async run(actor, req) {
        const input = inputs.booking.parse(req.body);
        const { context } = actor;
        dateWindow(context, input.date, 90, 'Booking date');
        await societyFlat(context, input.flatId);
        if (!await Amenity.exists({ _id: input.amenityId, societyId: context.id, status: 'ACTIVE' })) {
          throw new HttpError(404, 'AMENITY_NOT_FOUND', 'Amenity unavailable in this society');
        }
        if (!await SocietyMembership.exists({ societyId: context.id, flatId: input.flatId, userId: input.userId, ...liveMembership() })) {
          throw new HttpError(404, 'RESIDENT_NOT_FOUND', 'Select an approved resident of this flat');
        }
        const startsAt = zonedInstant(input.date, input.startTime, context.timezone);
        const endsAt = zonedInstant(input.date, input.endTime, context.timezone);
        if (startsAt <= new Date()) throw new HttpError(400, 'INVALID_DATE', 'The booking must start in the future');
        const overlapping = (excludeId?: Types.ObjectId) => AmenityBooking.findOne({ societyId: context.id, amenityId: input.amenityId,
          status: { $in: ['PENDING', 'APPROVED'] }, startsAt: { $lt: endsAt }, endsAt: { $gt: startsAt }, ...(excludeId && { _id: { $ne: excludeId } }) })
          .select('_id').sort({ _id: 1 }).lean();
        const id = recordId('booking', actor, input.submissionId);
        if (await overlapping(id)) throw new HttpError(409, 'SLOT_UNAVAILABLE', 'The amenity is already booked for part of this time');
        const result = await idempotent('booking', actor, input.submissionId, AmenityBooking as unknown as Model<never>, bookingId => AmenityBooking.create({
          _id: bookingId, societyId: context.id, userId: input.userId, amenityId: input.amenityId, startsAt, endsAt, status: 'APPROVED',
        }));
        if (result.created) {
          // Two concurrent requests can both pass the check above. The earlier record wins; the later one withdraws.
          const rival = await overlapping(id);
          if (rival && rival._id < id) {
            await AmenityBooking.deleteOne({ _id: id, societyId: context.id });
            await record(actor, 'booking.withdrawn', 'booking', id);
            throw new HttpError(409, 'SLOT_UNAVAILABLE', 'The amenity was booked for this time by another request');
          }
        }
        return { id: result.id, status: result.status };
      } },
  ];

  return entries.map(entry => ({
    method: entry.method, path: entry.path, body: entry.body, output: entry.output, id: entry.id, authenticated: true,
    permission: entry.anyOf ? entry.anyOf.join(' or ') : entry.permission, queryParameters: entry.path === '/admin/lookups/flats'
      ? [{ name: 'q', in: 'query', required: false, schema: { type: 'string', maxLength: 24 } }] : [],
    async run(req: Request) {
      const { claims, adminActiveSocietyId } = await identity(req);
      const context = await requireActiveSociety(claims.sub, adminActiveSocietyId);
      const granted = entry.anyOf ?? [entry.permission];
      if (!granted.some(permission => context.permissions.includes(permission))) throw forbidden();
      if (entry.method === 'get' && entry.path !== '/admin/lookups/flats') z.strictObject({}).parse(req.query);
      return entry.run({ userId: claims.sub, context }, req);
    },
  }));
}
