import { createHash } from 'node:crypto';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import { authorityFor, allows } from '../access/authority.js';
import { conflict, define, notFound, type Limiter } from '../core/routes.js';
import { HttpError, unauthorized } from '../http.js';
import { audit, Avatar, SocietySettings } from '../platform/models.js';
import { Block, Flat, roles, Society, SocietyMembership } from '../resident/models.js';
import { profile, updateProfile } from '../resident/service.js';
import { describeMemberships, formatFlat } from './views.js';

const name = z.string().trim().min(1).max(100).regex(/^[^\p{Cc}<>]+$/u);
const completion = z.strictObject({ fullName: name, email: z.email().max(254).optional() });
const search = z.strictObject({ q: z.string().trim().min(2).max(60), city: z.string().trim().min(2).max(60).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(10) });
const joinInput = z.strictObject({ societyId: objectId, flatId: objectId, residentType: z.enum(['OWNER', 'TENANT']) });
const cancelInput = z.strictObject({ reason: z.string().trim().max(500).optional() }).optional();
const reopenable = ['REJECTED', 'CANCELLED', 'INACTIVE'] as ('REJECTED' | 'CANCELLED' | 'INACTIVE')[];
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MAX_OPEN_REQUESTS = 3;

/** A society accepts self-service join requests when it is active and registration has not been switched off. */
async function discoverable(societyId: string) {
  const [society, settings] = await Promise.all([
    Society.findOne({ _id: societyId, status: 'ACTIVE' }).select('name').lean(),
    SocietySettings.findOne({ societyId }).select('residentRegistrationEnabled').lean<{ residentRegistrationEnabled?: boolean }>(),
  ]);
  if (!society || settings?.residentRegistrationEnabled === false) throw notFound('Society');
  return society;
}

async function joinableBlocks(societyId: string) {
  await discoverable(societyId);
  const rows = await Block.find({ societyId, status: 'ACTIVE' }).select('blockName blockCode totalFloors').sort({ blockCode: 1 }).lean();
  return { items: rows.map(row => ({ id: String(row._id), name: row.blockName, code: row.blockCode, totalFloors: row.totalFloors })) };
}
/** With a societyId, the block must be one of that society's. */
async function joinableFlats(blockId: string, societyId?: string) {
  const block = await Block.findOne({ _id: blockId, status: 'ACTIVE', ...(societyId && { societyId }) }).select('societyId blockCode').lean();
  if (!block) throw notFound('Block');
  await discoverable(String(block.societyId));
  const rows = await Flat.find({ societyId: block.societyId, blockId: block._id, status: 'ACTIVE' })
    .select('flatNumber floorNumber').sort({ floorNumber: 1, flatNumber: 1 }).limit(1000).lean();
  return { items: rows.map(row => ({ id: String(row._id), number: row.flatNumber, formattedNumber: formatFlat(block.blockCode, row.flatNumber), floorNumber: row.floorNumber })) };
}

export function sniffImage(buffer: Buffer) {
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return undefined;
}

export function onboardingRoutes(limit: Limiter) {
  return [
    define({ method: 'patch', path: '/profile/complete', tag: 'Profile', summary: 'Complete the basic profile after first OTP login',
      body: completion, run: ({ identity, body }) => updateProfile(identity, body) }),

    define({ method: 'post', path: '/profile/avatar', tag: 'Profile', summary: 'Upload a profile photo (JPEG, PNG or WebP, up to 512 KB, raw image body)',
      upload: { types: ['image/jpeg', 'image/png', 'image/webp'], limit: '512kb' },
      run: async ({ identity, body }) => {
        const content = body as unknown as Buffer;
        const mime = sniffImage(content);
        if (!mime) throw new HttpError(415, 'UNSUPPORTED_IMAGE', 'Upload a JPEG, PNG or WebP image');
        await Avatar.updateOne({ userId: identity.claims.sub }, { $set: { mime, bytes: content.length, content } }, { upsert: true });
        const version = createHash('sha256').update(content).digest('hex').slice(0, 12);
        const user = await User.findOneAndUpdate({ _id: identity.claims.sub, status: 'active' },
          { $set: { avatar: '/api/v1/avatars/' + identity.claims.sub + '?v=' + version } }, { returnDocument: 'after' });
        if (!user) throw unauthorized();
        return profile(user);
      } }),

    define({ method: 'delete', path: '/profile/avatar', tag: 'Profile', summary: 'Remove the profile photo',
      run: async ({ identity }) => {
        await Avatar.deleteOne({ userId: identity.claims.sub });
        const user = await User.findOneAndUpdate({ _id: identity.claims.sub, status: 'active' }, { $unset: { avatar: '' } }, { returnDocument: 'after' });
        if (!user) throw unauthorized();
        return profile(user);
      } }),

    define({ method: 'get', path: '/avatars/:id', tag: 'Profile', summary: 'Fetch a profile photo (self, or a member visible to you)',
      run: async ({ identity, params, res }) => {
        const userId = objectId.parse(params.id);
        if (userId !== identity.claims.sub) {
          // Visible to staff who can read residents, and to members of the same flat.
          const shared = await SocietyMembership.find({ userId, status: 'APPROVED' }).select('societyId flatId').lean();
          let visible = false;
          for (const row of shared) {
            const authority = await authorityFor(identity.claims.sub, String(row.societyId));
            if (allows(authority, 'residents:read') || allows(authority, 'flat-members:read', String(row.flatId))) { visible = true; break; }
          }
          if (!visible) throw notFound('Avatar');
        }
        const avatar = await Avatar.findOne({ userId }).select('+content mime').lean();
        if (!avatar) throw notFound('Avatar');
        res.set({ 'Content-Type': avatar.mime, 'Cache-Control': 'private, max-age=86400', 'Content-Disposition': 'inline' });
        res.send(Buffer.from(avatar.content.buffer));
      } }),

    define({ method: 'get', path: '/societies/search', tag: 'Onboarding', summary: 'Find a society to join (restricted public fields only)',
      query: search, run: async ({ identity, query }) => {
        await limit('society-search', identity.claims.sub, 30, 60);
        const pattern = new RegExp('^' + escape(query.q), 'i');
        const rows = await Society.find({ status: 'ACTIVE', $or: [{ name: pattern }, { name: new RegExp('\\b' + escape(query.q), 'i') }, { societyCode: query.q.toUpperCase() }],
          ...(query.city && { city: new RegExp('^' + escape(query.city) + '$', 'i') }) })
          .select('name city state logo').sort({ name: 1 }).limit(query.limit * 2).lean();
        const closed = new Set((await SocietySettings.find({ societyId: { $in: rows.map(row => row._id) }, residentRegistrationEnabled: false })
          .select('societyId').lean()).map(row => String(row.societyId)));
        return { items: rows.filter(row => !closed.has(String(row._id))).slice(0, query.limit).map(row => ({
          id: String(row._id), name: row.name, city: row.city ?? null, state: row.state ?? null, logo: row.logo ?? null })) };
      } }),

    define({ method: 'get', path: '/onboarding/societies/:id/blocks', tag: 'Onboarding', summary: 'Blocks or wings of a society that accepts join requests',
      run: ({ params }) => joinableBlocks(objectId.parse(params.id)) }),
    define({ method: 'get', path: '/societies/:societyId/blocks', tag: 'Onboarding', summary: 'Blocks or wings of a society that accepts join requests',
      run: ({ params }) => joinableBlocks(objectId.parse(params.societyId)) }),
    define({ method: 'get', path: '/societies/:societyId/blocks/:blockId/flats', tag: 'Onboarding', summary: 'Flats of a block of this society. No occupancy or resident data is returned',
      run: ({ params }) => joinableFlats(objectId.parse(params.blockId), objectId.parse(params.societyId)) }),

    define({ method: 'get', path: '/onboarding/blocks/:id/flats', tag: 'Onboarding', summary: 'Flat numbers of a block. No occupancy or resident data is returned',
      run: ({ params }) => joinableFlats(objectId.parse(params.id)) }),

    define({ method: 'post', path: '/residents/join-request', tag: 'Onboarding', summary: 'Request to join a society flat as OWNER or TENANT',
      body: joinInput, status: 201, message: 'Join request submitted',
      run: async ({ identity, body }) => {
        await limit('join-request', identity.claims.sub, 10, 3600);
        if (!profile(identity.user).profileCompleted) throw conflict('PROFILE_INCOMPLETE', 'Complete your profile first');
        await discoverable(body.societyId);
        const flat = await Flat.findOne({ _id: body.flatId, societyId: body.societyId, status: 'ACTIVE' }).select('blockId').lean();
        if (!flat || !await Block.exists({ _id: flat.blockId, societyId: body.societyId, status: 'ACTIVE' })) throw notFound('Flat');
        if (await SocietyMembership.countDocuments({ userId: identity.claims.sub, status: 'PENDING' }) >= MAX_OPEN_REQUESTS) {
          throw conflict('TOO_MANY_REQUESTS', 'Cancel an open join request before submitting another');
        }
        const now = new Date();
        const key = { userId: identity.claims.sub, societyId: body.societyId, flatId: body.flatId };
        const entry = { status: 'PENDING' as const, at: now, by: identity.claims.sub };
        const fields = { residentType: body.residentType, role: roles[body.residentType], status: 'PENDING' as const, requestedAt: now };
        let row = await SocietyMembership.findOneAndUpdate({ ...key, status: { $in: reopenable } },
          { $set: fields, $unset: { decisionReason: '', approvedAt: '', approvedBy: '', moveOutDate: '' }, $push: { statusHistory: entry } },
          { returnDocument: 'after', runValidators: true }).lean();
        if (!row) {
          if (await SocietyMembership.exists(key)) throw conflict('ALREADY_REQUESTED', 'You already have a request or membership for this flat');
          try {
            row = (await SocietyMembership.create({ ...key, ...fields, statusHistory: [entry] })).toObject();
          } catch (error) {
            if (typeof error === 'object' && error && 'code' in error && error.code === 11000) throw conflict('ALREADY_REQUESTED', 'You already have a request or membership for this flat');
            throw error;
          }
        }
        await audit({ societyId: body.societyId, actorId: identity.claims.sub, action: 'resident.join_requested', resourceType: 'SocietyMembership', resourceId: String(row._id) });
        return (await describeMemberships([row]))[0];
      } }),

    define({ method: 'get', path: '/residents/join-requests/me', tag: 'Onboarding', summary: 'My join requests and their decisions',
      run: async ({ identity }) => {
        const rows = await SocietyMembership.find({ userId: identity.claims.sub, requestedAt: { $exists: true } }).sort({ requestedAt: -1 }).limit(50).lean();
        return { items: await describeMemberships(rows) };
      } }),

    define({ method: 'post', path: '/residents/join-requests/:id/cancel', tag: 'Onboarding', summary: 'Withdraw my pending join request',
      body: cancelInput, run: async ({ identity, params, body }) => {
        const id = objectId.parse(params.id);
        const row = await SocietyMembership.findOneAndUpdate({ _id: id, userId: identity.claims.sub, status: 'PENDING' },
          { $set: { status: 'CANCELLED' }, $push: { statusHistory: { status: 'CANCELLED', at: new Date(), by: identity.claims.sub, reason: body?.reason } } },
          { returnDocument: 'after' }).lean();
        if (!row) {
          if (!await SocietyMembership.exists({ _id: id, userId: identity.claims.sub })) throw notFound('Join request');
          throw conflict('INVALID_STATUS', 'Only a pending request can be cancelled');
        }
        await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'resident.join_cancelled', resourceType: 'SocietyMembership', resourceId: id });
        return (await describeMemberships([row]))[0];
      } }),
  ];
}
