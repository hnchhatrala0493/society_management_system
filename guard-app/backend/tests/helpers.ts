import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { ensureIndexes, mongoClientOptions } from '../src/config/database';
import { loadEnv, type Env } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import {
  Block, Flat, Gate, GuardAssignment, GuardShift, SecurityGuard, Session, Society, SocietyMembership, User, Visitor,
} from '../src/models/shared';
import { createServices } from '../src/services';
import { TokenService } from '../src/services/token.service';

export const OTP = '123456';
export const device = (id = 'test-device-' + randomUUID().slice(0, 8)) => ({ deviceId: id, platform: 'android' as const, appVersion: '1.0.0' });
let counter = 0;
export const uniqueMobile = () => '+9198' + String(76000000 + (++counter * 7919 + Math.floor(Math.random() * 1000)) % 9999999).padStart(8, '0');

/** Connects to a fresh database for the calling test file and builds the app. */
export async function setupApp(overrides: Partial<Record<string, string>> = {}) {
  const env: Env = loadEnv({ ...process.env, ...overrides });
  const dbName = 'guard_test_' + randomUUID().replace(/-/g, '').slice(0, 12);
  await mongoose.connect(process.env.GUARD_TEST_MONGO_URI!, mongoClientOptions({ dbName, autoIndex: false }));
  await ensureIndexes();
  const services = createServices(env, { otpCode: () => OTP });
  const database = { connect: async () => undefined, ready: async () => mongoose.connection.readyState === 1 };
  const app = createApp(env, services, database, createLogger('silent'));
  return { env, services, app, api: () => request(app) };
}

export async function teardown() {
  await mongoose.connection.dropDatabase().catch(() => undefined);
  await mongoose.disconnect();
}

/** A society with a block, three occupied flats, a gate and a guard on a current shift. */
export async function createSociety(options: { modules?: Record<string, boolean>; name?: string } = {}) {
  const society = await Society.create({ name: options.name ?? 'Society ' + randomUUID().slice(0, 6), societyCode: 'S' + randomUUID().slice(0, 8).toUpperCase(),
    status: 'ACTIVE', timezone: 'Asia/Kolkata', moduleConfig: options.modules ?? { visitors: true, deliveries: true, dailyHelp: true } });
  const societyId = society._id;
  const block = await Block.create({ societyId, blockName: 'Tower A', blockCode: 'A', totalFloors: 5, status: 'ACTIVE' });
  const gate = await Gate.create({ societyId, name: 'Main Gate', direction: 'BOTH', status: 'ACTIVE' });
  const otherGate = await Gate.create({ societyId, name: 'Back Gate', direction: 'BOTH', status: 'ACTIVE' });
  const flats = [];
  const residents = [];
  for (const number of ['101', '102', '201']) {
    const flat = await Flat.create({ societyId, blockId: block._id, flatNumber: number, floorNumber: Number(number[0]), status: 'ACTIVE' });
    const resident = await User.create({ mobileNumber: uniqueMobile(), countryCode: '+91', fullName: 'Resident ' + number, profileCompleted: true });
    await SocietyMembership.create({ userId: resident._id, societyId, flatId: flat._id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });
    flats.push(flat); residents.push(resident);
  }
  const emptyFlat = await Flat.create({ societyId, blockId: block._id, flatNumber: '301', floorNumber: 3, status: 'ACTIVE' });
  const guard = await createGuard(societyId, gate._id);
  return { society, societyId: String(societyId), block, gate, otherGate, flats, emptyFlat, residents, ...guard };
}

/**
 * An enrolled guard with an ACTIVE assignment authorizing every gate of the society (primary: `gateId`) and,
 * unless `shift: false`, a current shift. `assignment: false` creates a legacy guard (no assignment document).
 */
export async function createGuard(societyId: Types.ObjectId, gateId: Types.ObjectId,
  options: { shift?: boolean; status?: 'ACTIVE' | 'INACTIVE'; mobile?: string; assignment?: false | { gateIds?: Types.ObjectId[]; effectiveFrom?: Date; effectiveUntil?: Date; status?: 'ACTIVE' | 'SUSPENDED' | 'ENDED' } } = {}) {
  const user = await User.create({ mobileNumber: options.mobile ?? uniqueMobile(), countryCode: '+91', fullName: 'Guard ' + randomUUID().slice(0, 4), profileCompleted: true });
  const guard = await SecurityGuard.create({ societyId, userId: user._id, status: options.status ?? 'ACTIVE', agencyName: 'Shield Security' });
  const now = Date.now();
  const assignment = options.assignment === false ? null : await GuardAssignment.create({ societyId, guardId: guard._id, userId: user._id,
    authorizedGateIds: options.assignment?.gateIds ?? (await Gate.find({ societyId }).select('_id').lean()).map(row => row._id), primaryGateId: gateId,
    assignmentType: 'PERMANENT', effectiveFrom: options.assignment?.effectiveFrom ?? new Date(now - 86_400_000),
    effectiveUntil: options.assignment?.effectiveUntil, status: options.assignment?.status ?? 'ACTIVE' });
  const shift = options.shift === false ? null : await GuardShift.create({ societyId, guardId: guard._id, gateId, status: 'SCHEDULED',
    startsAt: new Date(now - 3_600_000), endsAt: new Date(now + 6 * 3_600_000), name: 'Day', ...(assignment ? { assignmentId: assignment._id } : {}) });
  return { guardUser: user, guard, shift, assignment, mobile: user.mobileNumber };
}

/** Runs the full OTP login flow and returns tokens. */
export async function login(api: () => request.Agent | ReturnType<typeof request>, mobile: string, deviceInfo = device()) {
  const send = await api().post('/api/guard/auth/send-otp').send({ mobileNumber: mobile.slice(3) });
  if (send.status !== 200) throw new Error('send-otp failed: ' + JSON.stringify(send.body));
  const verify = await api().post('/api/guard/auth/verify-otp').send({ challengeId: send.body.data.challengeId, otp: OTP, device: deviceInfo });
  if (verify.status !== 200) throw new Error('verify-otp failed: ' + JSON.stringify(verify.body));
  return { ...verify.body.data, auth: { Authorization: 'Bearer ' + verify.body.data.accessToken } } as {
    accessToken: string; refreshToken: string; sessionId: string; auth: { Authorization: string }; nextAction: string; assignment: { id: string } | null };
}

/** Simulates the Resident API decision (backend/src/guard/visitors.ts decideVisit). */
export async function residentDecides(visitorId: string, residentId: Types.ObjectId, decision: 'APPROVED' | 'REJECTED') {
  const now = new Date();
  return Visitor.updateOne({ _id: visitorId, status: 'PENDING', approvalExpiresAt: { $gt: now } }, { $set: { status: decision, decidedAt: now, decisionBy: residentId } });
}

/** A resident (mobile channel) session token, as issued by the Resident API. */
export async function residentToken(env: Env, userId: Types.ObjectId) {
  const tokens = new TokenService(env);
  const sid = new Types.ObjectId();
  const expiresAt = new Date(Date.now() + 3_600_000);
  const issued = tokens.issue({ sub: String(userId), sid: String(sid), v: 0 }, expiresAt);
  await Session.create({ _id: sid, userId, authVersion: 0, channel: 'mobile', expiresAt, device: device(), refreshHash: tokens.digest('refresh', issued.refreshToken) });
  return issued.accessToken;
}

export const visitorBody = (flatId: string | Types.ObjectId, extra: Record<string, unknown> = {}) => ({
  clientRequestId: randomUUID(), flatId: String(flatId), name: 'Ravi Kumar', purpose: 'Personal visit', category: 'Guest', ...extra,
});
