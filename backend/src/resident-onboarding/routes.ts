import { randomInt } from 'node:crypto';
import mongoose, { type Types } from 'mongoose';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import { conflict, define, notFound, type Limiter } from '../core/routes.js';
import { HttpError } from '../http.js';
import { AdminGrant, audit, SocietySettings } from '../platform/models.js';
import { Block, Flat, Notification, openRequestStatuses, roles, Society, SocietyMembership } from '../resident/models.js';
import { memberships, profile, updateProfile, type Identity } from '../resident/service.js';
import { formatFlat } from '../residents/views.js';
import { keepCurrentHome, transactional } from './review.js';

/*
 * First-time resident onboarding: find a society by location, pick block and flat, submit a request, follow its status,
 * answer the society office, and complete the profile after approval.
 *
 * Reuses, unchanged:
 *  - mobile verification and the restricted session: POST /auth/otp/send and /auth/otp/verify
 *    (a verified, previously unknown number becomes an account with no roles and no society access),
 *  - block and flat lists: GET /onboarding/societies/:id/blocks and /onboarding/blocks/:id/flats,
 *  - the join-request record: a PENDING SocietyMembership, which every existing approval queue already reads.
 * A request grants nothing until the society office approves it; resident-only APIs read APPROVED memberships only.
 */

const TAG = 'Resident Onboarding';
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^(?:[^\p{Cc}<>]|[\n\r\t])+$/u, 'Remove control characters and angle brackets');
const part = z.string().trim().min(1).max(80).regex(/^[^:\p{Cc}]+$/u);
const countryId = z.string().regex(/^[A-Z]{2}$/);
const stateId = z.string().regex(/^[A-Z]{2}:[^:\p{Cc}]{1,80}$/u);
const cityId = z.string().regex(/^[A-Z]{2}:[^:\p{Cc}]{1,80}:[^:\p{Cc}]{1,80}$/u);
const requestKey = z.union([objectId, z.string().trim().toUpperCase().regex(/^MEG-[A-Z0-9]{4}-[A-Z0-9]{4}$/)]);
const residentType = z.enum(['OWNER', 'TENANT']);

const schemas = {
  states: z.strictObject({ countryId }),
  cities: z.strictObject({ stateId }),
  societies: z.strictObject({ cityId, countryId: countryId.optional(), stateId: stateId.optional(), search: z.string().trim().max(60).optional() }),
  submit: z.strictObject({ societyId: objectId, blockId: objectId, flatId: objectId, residentType }),
  /** Another society or flat for an existing resident. The office confirms the type, so leaving it out asks for the lesser one. */
  another: z.strictObject({ societyId: objectId, blockId: objectId, flatId: objectId, residentType: residentType.default('TENANT') }),
  provide: z.strictObject({ response: text(1000) }),
  cancel: z.strictObject({ reason: text(500).optional() }),
  profile: z.strictObject({ fullName: text(100), email: z.email().max(254).optional() }),
};

const option = z.object({ id: z.string(), name: z.string(), societyCount: z.number() });
const society = z.object({ id: objectId, name: z.string(), address: z.string().nullable(), city: z.string(), state: z.string(),
  country: z.string(), postalCode: z.string().nullable(), logo: z.string().nullable(),
  contact: z.object({ phone: z.string().nullable(), email: z.string().nullable() }).nullable() });
const requestStatus = z.enum(['PENDING', 'NEEDS_INFORMATION', 'APPROVED', 'REJECTED', 'CANCELLED', 'SUSPENDED', 'INACTIVE']);
const requestView = z.object({
  id: objectId, reference: z.string().nullable(), status: requestStatus, statusMessage: z.string(), residentType: z.string(),
  verifiedMobile: z.string(),
  society: z.object({ id: objectId, name: z.string().nullable(), city: z.string().nullable(), state: z.string().nullable(), country: z.string().nullable() }),
  block: z.object({ id: objectId, name: z.string(), code: z.string() }).nullable(),
  flat: z.object({ id: objectId, number: z.string(), formattedNumber: z.string() }).nullable(),
  submittedAt: z.iso.datetime().nullable(), reviewedAt: z.iso.datetime().nullable(),
  decisionReason: z.string().nullable(), requestedInformation: z.string().nullable(), informationResponse: z.string().nullable(),
  history: z.array(z.object({ status: z.string(), at: z.iso.datetime(), note: z.string().nullable() })),
});
const completion = z.object({
  onboardingStatus: z.enum(['NOT_STARTED', 'PENDING', 'NEEDS_INFORMATION', 'REJECTED', 'APPROVED', 'COMPLETED']),
  request: requestView.nullable(),
  profileCompleted: z.boolean(),
  missingFields: z.array(z.enum(['fullName'])),
  optionalFields: z.array(z.enum(['email'])),
  values: z.object({ fullName: z.string().nullable(), email: z.string().nullable() }),
  verified: z.object({ mobileNumber: z.string(), mobileVerified: z.boolean() }),
  passwordConfigured: z.boolean(),
});

export const statusMessages: Record<string, string> = {
  PENDING: 'Your request is with your society office for review.',
  NEEDS_INFORMATION: 'Your society office needs more information. Reply below to continue.',
  APPROVED: 'Approved. Welcome home! Complete your profile to start using MyEgate.',
  REJECTED: 'Your society office could not approve this request.',
  CANCELLED: 'You withdrew this request.',
  SUSPENDED: 'This membership is suspended. Contact your society office.',
  INACTIVE: 'This membership is no longer active.',
};

// ---------- Location ----------
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (code: string) => { try { return regionNames.of(code) ?? code; } catch { return code; } };
const fold = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
type Located = { _id: Types.ObjectId; name: string; country: string; state: string | null; city: string | null };

/** Active societies that accept self-service registration, with their country, state and city. */
async function listedSocieties(filter: Record<string, unknown> = {}) {
  const closed = (await SocietySettings.find({ residentRegistrationEnabled: false }).select('societyId').lean()).map(row => row.societyId);
  return Society.aggregate<Located>([
    // $and: a filter on _id must not replace the exclusion.
    { $match: { $and: [{ status: 'ACTIVE', _id: { $nin: closed } }, filter] } },
    { $project: { name: 1, country: { $toUpper: { $ifNull: ['$country', { $ifNull: ['$addressDetails.country', 'IN'] }] } },
      state: { $trim: { input: { $ifNull: ['$state', { $ifNull: ['$addressDetails.state', ''] }] } } },
      city: { $trim: { input: { $ifNull: ['$city', { $ifNull: ['$addressDetails.city', ''] }] } } } } },
  ]);
}

/** Groups societies by a key, keeping the first spelling as the display name. */
function group(rows: Located[], key: (row: Located) => string | undefined, label: (row: Located) => string) {
  const map = new Map<string, { id: string; name: string; societyCount: number }>();
  for (const row of rows) {
    const id = key(row);
    if (!id) continue;
    const entry = map.get(id) ?? { id, name: label(row), societyCount: 0 };
    entry.societyCount++;
    map.set(id, entry);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}
const valid = (value: string | null) => Boolean(value && part.safeParse(value).success);
const stateKey = (row: Located) => valid(row.state) ? row.country + ':' + fold(row.state!) : undefined;
const cityKey = (row: Located) => valid(row.state) && valid(row.city) ? stateKey(row) + ':' + fold(row.city!) : undefined;

// ---------- Requests ----------
const REFERENCE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const reference = () => 'MEG-' + Array.from({ length: 8 }, () => REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)]).join('').replace(/(.{4})(.{4})/, '$1-$2');
const isDuplicate = (error: unknown, field?: string) => typeof error === 'object' && error !== null && 'code' in error && error.code === 11000 &&
  (!field || JSON.stringify((error as { keyPattern?: object }).keyPattern ?? {}).includes(field));

type MembershipRow = {
  _id: Types.ObjectId; userId: Types.ObjectId; societyId: Types.ObjectId; flatId: Types.ObjectId; residentType: string; status: string;
  requestReference?: string | null; requestedAt?: Date | null; reviewedAt?: Date | null; approvedAt?: Date | null; createdAt?: Date;
  decisionReason?: string | null; requestedInformation?: string | null; informationResponse?: string | null; onboardingCompletedAt?: Date | null;
  statusHistory?: { status: string; at: Date; reason?: string | null }[] | null;
};

/** The resident's own view of a request: no staff identities, no other residents. */
async function describe(row: MembershipRow, mobileNumber: string) {
  const [societyRow, flat] = await Promise.all([
    Society.findById(row.societyId).select('name city state country addressDetails').lean(),
    Flat.findById(row.flatId).select('blockId flatNumber').lean(),
  ]);
  const block = flat ? await Block.findById(flat.blockId).select('blockName blockCode').lean() : null;
  const reviewed = row.reviewedAt ?? row.approvedAt ?? null;
  return {
    id: String(row._id), reference: row.requestReference ?? null, status: row.status as z.infer<typeof requestStatus>,
    statusMessage: statusMessages[row.status] ?? 'Contact your society office.', residentType: row.residentType, verifiedMobile: mobileNumber,
    society: { id: String(row.societyId), name: societyRow?.name ?? null, city: societyRow?.city ?? societyRow?.addressDetails?.city ?? null,
      state: societyRow?.state ?? societyRow?.addressDetails?.state ?? null, country: societyRow?.country ? countryName(societyRow.country) : null },
    block: block ? { id: String(block._id), name: block.blockName, code: block.blockCode } : null,
    flat: flat ? { id: String(flat._id), number: flat.flatNumber, formattedNumber: block ? formatFlat(block.blockCode, flat.flatNumber) : flat.flatNumber } : null,
    submittedAt: (row.requestedAt ?? row.createdAt ?? null)?.toISOString() ?? null, reviewedAt: reviewed?.toISOString() ?? null,
    decisionReason: row.status === 'REJECTED' ? row.decisionReason ?? null : null,
    requestedInformation: row.requestedInformation ?? null, informationResponse: row.informationResponse ?? null,
    history: (row.statusHistory ?? []).map(item => ({ status: item.status, at: item.at.toISOString(), note: item.reason ?? null })),
  };
}

/** The resident's most relevant request: an open one first, otherwise the latest. */
async function latestRequest(userId: string) {
  return await SocietyMembership.findOne({ userId, status: { $in: [...openRequestStatuses] } }).sort({ requestedAt: -1, _id: -1 }).lean<MembershipRow>() ??
    await SocietyMembership.findOne({ userId, requestedAt: { $exists: true } }).sort({ requestedAt: -1, _id: -1 }).lean<MembershipRow>();
}

async function ownRequest(userId: string, key: string) {
  const id = requestKey.parse(key);
  const row = await SocietyMembership.findOne({ userId, ...(id.startsWith('MEG-') ? { requestReference: id } : { _id: id }) }).lean<MembershipRow>();
  // Someone else's request answers exactly like a missing one.
  if (!row) throw notFound('Request');
  return row;
}

async function notifyAdmins(societyId: Types.ObjectId | string, title: string, message: string, type: string, resourceId: string) {
  const grants = await AdminGrant.find({ societyId, status: 'APPROVED', role: 'SOCIETY_ADMIN' }).select('userId').lean();
  if (grants.length) await Notification.insertMany(grants.map(grant => ({ userId: grant.userId, societyId, title, message, type,
    data: { resourceType: 'SocietyMembership', resourceId, app: 'ADMIN' } })));
}

const MAX_OPEN_REQUESTS = 3;
/**
 * Creates (or reopens) a PENDING membership for the signed-in account. Someone new to MyEgate has one open request at a time;
 * with `another`, a resident who already has a home may have a few, one per flat.
 */
async function submitRequest(identity: Identity, body: z.infer<typeof schemas.submit>, another = false) {
  const listed = await listedSocieties({ _id: new mongoose.Types.ObjectId(body.societyId) });
  if (!listed.length) throw notFound('Society');
  const block = await Block.findOne({ _id: body.blockId, societyId: body.societyId, status: 'ACTIVE' }).select('_id').lean();
  if (!block) throw new HttpError(404, 'BLOCK_NOT_FOUND', 'This block is not part of the selected society');
  const flat = await Flat.findOne({ _id: body.flatId, societyId: body.societyId, blockId: body.blockId, status: 'ACTIVE' }).select('_id').lean();
  if (!flat) throw new HttpError(404, 'FLAT_NOT_FOUND', 'This flat is not part of the selected block. Contact your society office to add it.');
  const userId = identity.claims.sub;
  const allowed = await memberships(userId);
  if (allowed.some(row => row.flat.id === body.flatId)) throw conflict('ALREADY_MEMBER', 'You are already a resident of this flat');
  const several = another && allowed.length > 0;
  const open = await SocietyMembership.find({ userId, status: { $in: [...openRequestStatuses] } }).select('requestReference flatId').lean();
  if (several) {
    if (open.some(row => String(row.flatId) === body.flatId)) throw conflict('ALREADY_REQUESTED', 'You already have a request for this flat');
    if (open.length >= MAX_OPEN_REQUESTS) throw conflict('TOO_MANY_REQUESTS', 'You already have ' + open.length + ' requests waiting. Withdraw one before sending another.');
    await keepCurrentHome(userId);
  } else if (open[0]) throw conflict('REQUEST_ALREADY_OPEN', 'You already have a request in progress (' + (open[0].requestReference ?? 'see My request') + '). Check its status or withdraw it first.');
  // Open keys left on requests decided through other flows are released before claiming a new one.
  await SocietyMembership.updateMany({ onboardingOpenKey: userId, status: { $nin: [...openRequestStatuses] } }, { $unset: { onboardingOpenKey: '' } });

  const now = new Date();
  const key = { userId, societyId: body.societyId, flatId: body.flatId };
  const entry = { status: 'PENDING' as const, at: now, by: userId };
  let created: MembershipRow | null = null;
  for (let attempt = 0; attempt < 3 && !created; attempt++) {
    const fields = { residentType: body.residentType, requestedResidentType: body.residentType, role: roles[body.residentType], status: 'PENDING' as const, requestedAt: now,
      source: 'SELF_ONBOARDING' as const, requestReference: reference(), onboardingOpenKey: several ? userId + ':' + body.flatId : userId };
    try {
      created = await transactional(async session => {
        // A flat the resident left, or a declined or withdrawn request, is reopened in place (one record per resident and flat).
        const reopened = await SocietyMembership.findOneAndUpdate({ ...key, status: { $in: ['REJECTED', 'CANCELLED', 'INACTIVE'] } }, {
          $set: fields, $push: { statusHistory: entry },
          $unset: { decisionReason: '', approvedAt: '', approvedBy: '', moveOutDate: '', reviewedAt: '', reviewedBy: '',
            requestedInformation: '', informationRequestedAt: '', informationResponse: '', informationProvidedAt: '', onboardingCompletedAt: '' },
        }, { returnDocument: 'after', runValidators: true, session }).lean<MembershipRow>();
        if (reopened) return reopened;
        if (await SocietyMembership.exists(key).session(session ?? null)) throw conflict('ALREADY_REQUESTED', 'You already have a request or membership for this flat');
        const [row] = await SocietyMembership.create([{ ...key, ...fields, statusHistory: [entry] }], { session });
        return row!.toObject() as unknown as MembershipRow;
      });
    } catch (error) {
      if (isDuplicate(error, 'requestReference')) continue;
      if (isDuplicate(error, 'onboardingOpenKey')) throw conflict('REQUEST_ALREADY_OPEN', 'You already have a request in progress. Check its status or withdraw it first.');
      if (isDuplicate(error)) throw conflict('ALREADY_REQUESTED', 'You already have a request or membership for this flat');
      throw error;
    }
  }
  if (!created) throw new HttpError(503, 'TRY_AGAIN', 'Could not submit the request. Try again.');
  const id = String(created._id);
  await audit({ societyId: body.societyId, actorId: userId, action: 'resident.onboarding_submitted', resourceType: 'SocietyMembership', resourceId: id });
  await notifyAdmins(body.societyId, 'New resident request', 'A resident asked to join a flat (' + created.requestReference + '). Review it in Resident Requests.',
    'RESIDENT_REQUEST_SUBMITTED', id);
  return describe(created, identity.user.mobileNumber);
}

async function completionView(identity: Identity) {
  const user = await User.findById(identity.claims.sub);
  if (!user) throw notFound('Account');
  const [row, approved] = await Promise.all([latestRequest(identity.claims.sub), memberships(identity.claims.sub)]);
  const view = profile(user);
  const missing = view.profileCompleted ? [] : ['fullName' as const];
  const status = approved.length
    ? (view.profileCompleted ? 'COMPLETED' as const : 'APPROVED' as const)
    : !row ? 'NOT_STARTED' as const
      : row.status === 'NEEDS_INFORMATION' ? 'NEEDS_INFORMATION' as const
        : row.status === 'PENDING' ? 'PENDING' as const : row.status === 'APPROVED' ? 'APPROVED' as const : 'REJECTED' as const;
  return {
    onboardingStatus: status, request: row ? await describe(row, user.mobileNumber) : null, profileCompleted: view.profileCompleted,
    missingFields: missing, optionalFields: view.email ? [] : ['email' as const],
    values: { fullName: view.fullName, email: view.email },
    verified: { mobileNumber: user.mobileNumber, mobileVerified: Boolean(user.mobileVerifiedAt) },
    passwordConfigured: Boolean(user.passwordConfigured),
  };
}

export function residentOnboardingRoutes(limit: Limiter) {
  return [
    // ---------- Location ----------
    define({ method: 'get', path: '/resident-onboarding/countries', tag: TAG, summary: 'Countries with societies that accept registration',
      output: z.object({ items: z.array(option) }), run: async () => {
        const rows = await listedSocieties();
        return { items: group(rows, row => /^[A-Z]{2}$/.test(row.country) ? row.country : undefined, row => countryName(row.country)) };
      } }),
    define({ method: 'get', path: '/resident-onboarding/states', tag: TAG, summary: 'States of a country (ids look like IN:gujarat)',
      query: schemas.states, output: z.object({ items: z.array(option) }), run: async ({ query }) => {
        const rows = await listedSocieties();
        return { items: group(rows.filter(row => row.country === query.countryId), stateKey, row => row.state!) };
      } }),
    define({ method: 'get', path: '/resident-onboarding/cities', tag: TAG, summary: 'Cities of a state (ids look like IN:gujarat:ahmedabad)',
      query: schemas.cities, output: z.object({ items: z.array(option) }), run: async ({ query }) => {
        const rows = await listedSocieties();
        return { items: group(rows.filter(row => stateKey(row) === query.stateId.slice(0, 3) + fold(query.stateId.slice(3))), cityKey, row => row.city!) };
      } }),
    define({ method: 'get', path: '/resident-onboarding/societies', tag: TAG, summary: 'Societies in a city that accept registration, optionally searched by name',
      query: schemas.societies, output: z.object({ items: z.array(society), notListedMessage: z.string() }), run: async ({ identity, query }) => {
        await limit('onboarding-society-search', identity.claims.sub, 60, 60);
        const [country, state, city] = query.cityId.split(':') as [string, string, string];
        if ((query.countryId && query.countryId !== country) || (query.stateId && fold(query.stateId) !== fold(country + ':' + state))) {
          throw new HttpError(400, 'LOCATION_MISMATCH', 'The city does not belong to the selected state and country');
        }
        const named = query.search ? { name: new RegExp(escape(query.search), 'i') } : {};
        const rows = (await listedSocieties(named)).filter(row => cityKey(row) === country + ':' + fold(state) + ':' + fold(city));
        const details = await Society.find({ _id: { $in: rows.map(row => row._id) } })
          .select('name address addressDetails postalCode logo contact').sort({ name: 1 }).limit(50).lean();
        const byId = new Map(rows.map(row => [String(row._id), row]));
        return {
          items: details.map(row => {
            const located = byId.get(String(row._id))!;
            const street = row.address ?? [row.addressDetails?.addressLine1, row.addressDetails?.area].filter(Boolean).join(', ');
            const phone = row.contact?.officeMobile ?? null, email = row.contact?.officeEmail ?? null;
            return { id: String(row._id), name: row.name, address: street || null, city: located.city!, state: located.state!, country: countryName(located.country),
              postalCode: row.postalCode ?? row.addressDetails?.postalCode ?? null, logo: row.logo ?? null, contact: phone || email ? { phone, email } : null };
          }),
          notListedMessage: 'Not listed? Your society may not be on MyEgate yet, or may have closed new registrations. Ask your society office to add you or to register the society.',
        };
      } }),

    // ---------- Requests ----------
    define({ method: 'post', path: '/resident-onboarding/requests', tag: TAG, status: 201, message: 'Registration request submitted',
      summary: 'Submit a request to join a flat. The society, block and flat are checked against each other on the server',
      body: schemas.submit, output: requestView, run: async ({ identity, body }) => {
        await limit('onboarding-request', identity.claims.sub, 10, 3600);
        return submitRequest(identity, body);
      } }),

    define({ method: 'post', path: '/resident/memberships/request', tag: TAG, status: 201, message: 'Your request has been submitted successfully. Society Admin will review your request.',
      summary: 'Ask to join another society or flat with the account already signed in. The membership stays PENDING until the society office approves it',
      body: schemas.another, output: requestView, run: async ({ identity, body }) => {
        await limit('onboarding-request', identity.claims.sub, 10, 3600);
        return submitRequest(identity, body, true);
      } }),

    define({ method: 'get', path: '/resident-onboarding/my-request', tag: TAG, summary: 'My open request, or my latest one',
      output: z.object({ request: requestView.nullable() }), run: async ({ identity }) => {
        const row = await latestRequest(identity.claims.sub);
        return { request: row ? await describe(row, identity.user.mobileNumber) : null };
      } }),

    define({ method: 'get', path: '/resident-onboarding/requests/:id', tag: TAG, summary: 'One of my requests, by id or reference (MEG-XXXX-XXXX)',
      output: requestView, run: async ({ identity, params }) => describe(await ownRequest(identity.claims.sub, params.id!), identity.user.mobileNumber) }),

    define({ method: 'post', path: '/resident-onboarding/requests/:id/provide-information', tag: TAG, message: 'Information sent to your society office',
      summary: 'Answer the society office when a request needs more information; the request returns to PENDING',
      body: schemas.provide, output: requestView, run: async ({ identity, params, body }) => {
        const row = await ownRequest(identity.claims.sub, params.id!);
        const now = new Date();
        const updated = await SocietyMembership.findOneAndUpdate({ _id: row._id, userId: identity.claims.sub, status: 'NEEDS_INFORMATION' }, {
          $set: { status: 'PENDING', informationResponse: body.response, informationProvidedAt: now },
          $push: { statusHistory: { status: 'PENDING', at: now, by: identity.claims.sub, reason: 'Resident replied' } },
        }, { returnDocument: 'after', runValidators: true }).lean<MembershipRow>();
        if (!updated) throw conflict('INVALID_STATUS', 'This request is not waiting for information');
        await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'resident.onboarding_information_provided', resourceType: 'SocietyMembership', resourceId: String(row._id) });
        await notifyAdmins(row.societyId, 'Resident replied', 'A resident answered your question on request ' + (row.requestReference ?? '') + '.',
          'RESIDENT_REQUEST_UPDATED', String(row._id));
        return describe(updated, identity.user.mobileNumber);
      } }),

    define({ method: 'post', path: '/resident-onboarding/requests/:id/cancel', tag: TAG, message: 'Request withdrawn',
      summary: 'Withdraw my open request (PENDING or NEEDS_INFORMATION)', body: schemas.cancel, output: requestView,
      run: async ({ identity, params, body }) => {
        const row = await ownRequest(identity.claims.sub, params.id!);
        const updated = await SocietyMembership.findOneAndUpdate({ _id: row._id, userId: identity.claims.sub, status: { $in: [...openRequestStatuses] } }, {
          $set: { status: 'CANCELLED' }, $unset: { onboardingOpenKey: '' },
          $push: { statusHistory: { status: 'CANCELLED', at: new Date(), by: identity.claims.sub, reason: body.reason } },
        }, { returnDocument: 'after', runValidators: true }).lean<MembershipRow>();
        if (!updated) throw conflict('INVALID_STATUS', 'Only an open request can be withdrawn');
        await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'resident.join_cancelled', resourceType: 'SocietyMembership', resourceId: String(row._id) });
        return describe(updated, identity.user.mobileNumber);
      } }),

    // ---------- Profile completion ----------
    define({ method: 'get', path: '/resident-onboarding/profile-completion', tag: TAG,
      summary: 'Onboarding progress and the profile details still needed. Verified details are never asked again',
      output: completion, run: ({ identity }) => completionView(identity) }),

    define({ method: 'post', path: '/resident-onboarding/complete-profile', tag: TAG, message: 'Profile saved',
      summary: 'Save the missing profile details; marks onboarding COMPLETED once a membership is approved',
      body: schemas.profile, output: completion, run: async ({ identity, body }) => {
        await updateProfile(identity, body);
        await SocietyMembership.updateMany({ userId: identity.claims.sub, status: 'APPROVED', source: 'SELF_ONBOARDING', onboardingCompletedAt: { $exists: false } },
          { $set: { onboardingCompletedAt: new Date() } });
        return completionView(identity);
      } }),
  ];
}
