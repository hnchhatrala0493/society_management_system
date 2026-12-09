import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Types } from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { processExpiredRequests } from '../src/jobs/expiry-watcher.job';
import { DeviceToken, GuardDevice, OtpChallenge } from '../src/models/guard';
import { createServices } from '../src/services';
import {
  AdminGrant, BackgroundJob, DomesticStaff, Notification, SecurityGuard, SocietySettings, User, Vehicle, Visitor, VisitorInvitation, VisitorPass,
} from '../src/models/shared';
import { notify } from '../src/services/notification.service';
import { entryCodeFor } from '../src/services/pass.service';
import { configurePush, flushPushes, processPushRetries } from '../src/services/push.service';
import { publish, setPublisher } from '../src/sockets/publisher';
import { sha256 } from '../src/utils/crypto';
import { createGuard, createSociety, device, OTP, residentDecides, setupApp, teardown, uniqueMobile, visitorBody } from './helpers';

const INTERNAL = 'internal-service-token-0123456789abcdef-xyz';
const DEMO_NUMBER = '+919000000001';
const uploadDir = mkdtempSync(path.join(os.tmpdir(), 'guard-uploads-'));
let ctx: Awaited<ReturnType<typeof setupApp>>;
let soc: Awaited<ReturnType<typeof createSociety>>;
let other: Awaited<ReturnType<typeof createSociety>>;
let auth: { Authorization: string };
let otherAuth: { Authorization: string };
const V1 = '/api/v1/guard';
const api = () => ctx.api();

/** OTP sign-in through the v1 prefix. */
async function loginV1(mobile: string, otp = OTP, deviceInfo = device()) {
  // Tests sign the same number in repeatedly; age earlier challenges past the resend cooldown instead of weakening config.
  await OtpChallenge.updateMany({ mobileNumber: mobile }, { $set: { lastSentAt: new Date(Date.now() - 3_600_000) } });
  const send = await api().post(V1 + '/auth/send-otp').send({ countryCode: '+91', mobileNumber: mobile.slice(3) });
  if (send.status !== 200) throw new Error('send-otp failed: ' + JSON.stringify(send.body));
  const verify = await api().post(V1 + '/auth/verify-otp').send({ challengeId: send.body.data.challengeId, otp, device: deviceInfo });
  return { send, verify, auth: { Authorization: 'Bearer ' + verify.body.data?.accessToken }, device: deviceInfo };
}

beforeAll(async () => {
  ctx = await setupApp({ INTERNAL_SERVICE_TOKEN: INTERNAL, ESCALATION_AFTER_SECONDS: '0', STORAGE_PROVIDER: 'local', UPLOAD_DIR: uploadDir,
    DEMO_MODE: '1', DEMO_OTP_ENABLED: '1', DEMO_OTP: '246810', DEMO_OTP_ALLOWLIST: DEMO_NUMBER });
  soc = await createSociety({ name: 'Green Valley Residency' });
  other = await createSociety({ name: 'Silver Oak Heights' });
  auth = (await loginV1(soc.mobile)).auth;
  otherAuth = (await loginV1(other.mobile)).auth;
});
afterAll(async () => {
  await teardown();
  rmSync(uploadDir, { recursive: true, force: true });
});

describe('API v1 prefix and system endpoints', () => {
  test('health, version and languages are public; v1 and original prefixes share one router', async () => {
    expect((await api().get(V1 + '/health')).body.data).toMatchObject({ status: 'ok', apiVersion: 'v1' });
    expect((await api().get(V1 + '/ready')).body.data).toMatchObject({ status: 'ready', checks: { mongodb: 'ok' } });
    const version = (await api().get(V1 + '/app/version?current=0.9.0')).body.data;
    expect(version).toMatchObject({ updateRequired: true, minimumVersion: '1.0.0', maintenanceMode: false });
    expect((await api().get(V1 + '/settings/languages')).body.data.items.map((item: { code: string }) => item.code)).toEqual(['en', 'hi', 'gu']);
    const viaV1 = await api().get(V1 + '/profile').set(auth);
    const viaOriginal = await api().get('/api/guard/profile').set(auth);
    expect(viaV1.status).toBe(200);
    expect(viaV1.body.data.guardId).toBe(viaOriginal.body.data.guardId);
  });

  test('responses never leak stack traces or secrets', async () => {
    const res = await api().get(V1 + '/visitors/not-an-id').set(auth);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    expect(JSON.stringify(res.body)).not.toMatch(/stack|at \w+ \(|mongodb:\/\//);
  });
});

describe('Maintenance mode', () => {
  test('blocks operations but keeps health and version reachable', async () => {
    const env = loadEnv({ ...process.env, MAINTENANCE_MODE: '1' });
    const app = createApp(env, createServices(env, { otpCode: () => OTP }), { connect: async () => undefined, ready: async () => true }, createLogger('silent'));
    expect((await request(app).get(V1 + '/profile').set(auth)).body.error.code).toBe('MAINTENANCE_MODE');
    expect((await request(app).get(V1 + '/app/version')).body.data.maintenanceMode).toBe(true);
    expect((await request(app).get(V1 + '/health')).status).toBe(200);
  });
});

describe('Passwordless authentication', () => {
  test('demo OTP works only for allowlisted synthetic numbers and never sends SMS to them', async () => {
    const guard = await createGuard(soc.society._id, soc.gate._id, { mobile: DEMO_NUMBER });
    const demo = await loginV1(DEMO_NUMBER, '246810');
    expect(demo.send.body.data).not.toHaveProperty('demoAccount');
    expect(demo.verify.status).toBe(200);
    // A non-allowlisted guard cannot use the demo code.
    const normal = await createGuard(soc.society._id, soc.gate._id);
    const attempt = await loginV1(normal.mobile, '246810');
    expect(attempt.verify.status).toBe(400);
    expect(attempt.verify.body.error.code).toBe('INVALID_OTP');
    expect(guard.guardUser.mobileNumber).toBe(DEMO_NUMBER);
  });

  test('demo OTP configuration is refused in production', () => {
    expect(() => loadEnv({ ...process.env, NODE_ENV: 'production', OTP_PROVIDER: 'fast2sms', OTP_PROVIDER_API_KEY: 'x', DEMO_MODE: '1', DEMO_OTP_ENABLED: '1',
      DEMO_OTP: '123456', DEMO_OTP_ALLOWLIST: DEMO_NUMBER })).toThrow(/DEMO_OTP_ENABLED/);
    expect(() => loadEnv({ ...process.env, DEMO_MODE: '1', DEMO_OTP_ENABLED: '1', DEMO_OTP: '123456' })).toThrow(/DEMO_OTP_ALLOWLIST/);
  });

  test('unregistered numbers cannot sign in; refresh alias rotates tokens', async () => {
    const unknown = await api().post(V1 + '/auth/send-otp').send({ mobileNumber: uniqueMobile().slice(3) });
    expect(unknown.status).toBe(403);
    expect(unknown.body.error.code).toBe('GUARD_NOT_AUTHORIZED');
    const login = await loginV1(soc.mobile);
    const rotated = await api().post(V1 + '/auth/refresh').send({ refreshToken: login.verify.body.data.refreshToken });
    expect(rotated.status).toBe(200);
    expect((await api().post(V1 + '/auth/refresh').send({ refreshToken: login.verify.body.data.refreshToken })).status).toBe(401);
  });

  test('me, session list and revoking another session', async () => {
    const first = await loginV1(soc.mobile);
    const second = await loginV1(soc.mobile);
    const me = await api().get(V1 + '/auth/me').set(first.auth);
    expect(me.body.data).toMatchObject({ roles: ['SECURITY_GUARD'], profile: { assignedGate: { name: 'Main Gate' } } });
    const list = (await api().get(V1 + '/auth/sessions').set(first.auth)).body.data.items as { id: string; current: boolean }[];
    expect(list.filter(row => row.current)).toHaveLength(1);
    const target = second.verify.body.data.sessionId;
    expect(list.some(row => row.id === target)).toBe(true);
    expect((await api().delete(V1 + '/auth/sessions/' + target).set(first.auth)).status).toBe(200);
    expect((await api().get(V1 + '/profile').set(second.auth)).status).toBe(401);
    // Cannot revoke someone else's session.
    expect((await api().delete(V1 + '/auth/sessions/' + new Types.ObjectId()).set(first.auth)).status).toBe(404);
  });

  test('invalid tokens, suspended accounts and deactivated guards are refused', async () => {
    expect((await api().get(V1 + '/profile').set({ Authorization: 'Bearer not.a.valid.token.at.all' })).status).toBe(401);
    const guard = await createGuard(soc.society._id, soc.gate._id);
    const login = await loginV1(guard.mobile);
    await SecurityGuard.updateOne({ _id: guard.guard._id }, { $set: { status: 'INACTIVE' } });
    expect((await api().get(V1 + '/dashboard/summary').set(login.auth)).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
    const suspended = await createGuard(soc.society._id, soc.gate._id);
    const suspendedLogin = await loginV1(suspended.mobile);
    await User.updateOne({ _id: suspended.guardUser._id }, { $set: { status: 'suspended' } });
    expect((await api().get(V1 + '/profile').set(suspendedLogin.auth)).status).toBe(401);
  });
});

describe('Device authorization', () => {
  test('devices bind on sign-in; a revoked device is locked out everywhere', async () => {
    const guard = await createGuard(soc.society._id, soc.gate._id);
    const login = await loginV1(guard.mobile);
    const current = await api().get(V1 + '/devices/current').set(login.auth);
    expect(current.body.data).toMatchObject({ deviceId: login.device.deviceId, authorized: true, status: 'ACTIVE' });
    const beat = await api().post(V1 + '/devices/heartbeat').set(login.auth).send({ appVersion: '1.0.1', pendingSyncCount: 3 });
    expect(beat.body.data).toMatchObject({ appVersion: '1.0.1', societyId: soc.societyId });
    const reg = await api().post(V1 + '/devices/register').set(login.auth).send({ deviceId: 'some-other-device-123', platform: 'android', model: 'Pixel' });
    expect(reg.status).toBe(201);
    // The body cannot register a different device: the session's device is authoritative.
    expect(reg.body.data.deviceId).toBe(login.device.deviceId);

    expect((await api().get(`${V1}/internal/societies/${soc.societyId}/devices`)).status).toBe(401);
    const list = await api().get(`${V1}/internal/societies/${soc.societyId}/devices`).set({ Authorization: 'Bearer ' + INTERNAL });
    const record = (list.body.data.items as { id: string; deviceId: string }[]).find(row => row.deviceId === login.device.deviceId)!;
    // Another society's admin portal call cannot revoke it.
    expect((await api().post(`${V1}/internal/societies/${other.societyId}/devices/${record.id}/revoke`).set({ Authorization: 'Bearer ' + INTERNAL })
      .send({ actorUserId: String(new Types.ObjectId()) })).status).toBe(404);
    const revoked = await api().post(`${V1}/internal/societies/${soc.societyId}/devices/${record.id}/revoke`).set({ Authorization: 'Bearer ' + INTERNAL })
      .send({ actorUserId: String(new Types.ObjectId()), reason: 'Lost phone' });
    expect(revoked.body.data.status).toBe('REVOKED');
    const blocked = await api().get(V1 + '/profile').set(login.auth);
    expect(blocked.status).toBe(401);
    const again = await loginV1(guard.mobile, OTP, login.device);
    expect(again.verify.status).toBe(403);
    expect(again.verify.body.error.code).toBe('DEVICE_REVOKED');
    // A new, different device can still sign in (the admin decides about the guard separately).
    expect((await loginV1(guard.mobile)).verify.status).toBe(200);
  });
});

describe('Society, gates and directory', () => {
  test('society, gates, settings, categories, permissions, companies and emergency contacts', async () => {
    expect((await api().get(V1 + '/society').set(auth)).body.data).toMatchObject({ name: 'Green Valley Residency', timezone: 'Asia/Kolkata' });
    const gates = (await api().get(V1 + '/gates').set(auth)).body.data.items as { name: string; current: boolean; operations: string[] }[];
    expect(gates.find(gate => gate.current)).toMatchObject({ name: 'Main Gate', gateType: 'MAIN' });
    expect(gates.find(gate => gate.name === 'Back Gate')?.operations).toEqual(['check-out']);
    expect((await api().get(V1 + '/gates/current').set(auth)).body.data).toMatchObject({ name: 'Main Gate', operations: ['register', 'check-in', 'check-out'] });
    expect((await api().get(V1 + '/society/settings').set(auth)).body.data.visitorPolicy).toMatchObject({ approvalRequired: true, autoApproveOnTimeout: false });
    const categories = (await api().get(V1 + '/society/visitor-categories').set(auth)).body.data.items as { code: string; requiredFields: string[] }[];
    expect(categories.map(item => item.code)).toEqual(['GUEST', 'DELIVERY', 'CAB', 'SERVICE_PROVIDER', 'DAILY_HELP', 'CONTRACTOR', 'STAFF', 'EVENT_GUEST', 'FAMILY', 'FRIEND', 'MAINTENANCE', 'OTHER']);
    expect(categories.find(item => item.code === 'CAB')?.requiredFields).toContain('vehicleNumber');
    const permissions = (await api().get(V1 + '/profile/permissions').set(auth)).body.data;
    expect(permissions.denied).toContain('visitors:approve');
    expect(permissions.allowed).not.toContain('visitors:approve');
    expect((await api().get(V1 + '/delivery-companies').set(auth)).body.data.source).toBe('DEFAULT');
    const emergency = (await api().get(V1 + '/emergency/contacts').set(auth)).body.data;
    expect(emergency.national.map((item: { phone: string }) => item.phone)).toContain('112');
    expect((await api().patch(V1 + '/profile/language').set(auth).send({ language: 'gu' })).body.data.language).toBe('gu');
    expect((await api().patch(V1 + '/profile/language').set(auth).send({ language: 'fr' })).status).toBe(400);
  });

  test('towers, floors, unit search and residents expose display names only', async () => {
    const towers = (await api().get(V1 + '/towers').set(auth)).body.data.items;
    expect(towers[0]).toMatchObject({ code: 'A', unitCount: 4 });
    const floors = (await api().get(`${V1}/towers/${towers[0].id}/floors`).set(auth)).body.data.items;
    expect(floors.map((row: { floorNumber: number }) => row.floorNumber)).toEqual([1, 2, 3]);
    const byTower = (await api().get(V1 + '/units/search?tower=A&number=101').set(auth)).body.data.items;
    expect(byTower).toHaveLength(1);
    expect(byTower[0]).toMatchObject({ label: 'A-101', occupied: true });
    expect((await api().get(V1 + '/units/search?q=A-102').set(auth)).body.data.items[0].label).toBe('A-102');
    expect((await api().get(V1 + '/units/search?tower=Z&number=101').set(auth)).body.data.items).toHaveLength(0);
    const residents = await api().get(`${V1}/units/${soc.flats[0]!._id}/residents`).set(auth);
    expect(residents.body.data.items[0]).toMatchObject({ displayName: 'Resident 1.' });
    expect(JSON.stringify(residents.body)).not.toContain(soc.residents[0]!.mobileNumber);
    // Cross-society unit access is a 404.
    expect((await api().get(`${V1}/units/${other.flats[0]!._id}`).set(auth)).status).toBe(404);
  });
});

describe('Visitor lifecycle through API v1', () => {
  test('category codes, conditional validation, lifecycle status and search', async () => {
    const missing = await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id, { category: 'SERVICE_PROVIDER' }));
    expect(missing.status).toBe(400);
    const created = await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id, { category: 'SERVICE_PROVIDER', name: 'Mahesh Plumber', mobileNumber: '9876512345' }));
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ category: 'Service Provider', categoryCode: 'SERVICE_PROVIDER', status: 'PENDING', lifecycleStatus: 'PENDING' });
    // Client-supplied scope or status is rejected (strict bodies), never trusted.
    expect((await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id, { societyId: other.societyId }))).status).toBe(400);
    expect((await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id, { status: 'APPROVED' }))).status).toBe(400);
    const found = await api().get(V1 + '/visitors/search?q=mahesh').set(auth);
    expect(found.body.data.items.map((row: { id: string }) => row.id)).toContain(created.body.data.id);
    expect((await api().get(V1 + '/visitors/search?q=512345').set(auth)).body.data.items.map((row: { id: string }) => row.id)).toContain(created.body.data.id);
    expect((await api().get(`${V1}/visitors/${created.body.data.id}/status`).set(auth)).body.data).toMatchObject({ approvalStatus: 'PENDING', canCheckIn: false });
    expect((await api().post(`${V1}/visitors/${created.body.data.id}/resend-request`).set(auth)).status).toBe(429);
    const filtered = await api().get(V1 + '/visitors?category=SERVICE_PROVIDER&lifecycleStatus=PENDING').set(auth);
    expect(filtered.body.data.items.every((row: { categoryCode: string }) => row.categoryCode === 'SERVICE_PROVIDER')).toBe(true);
  });

  test('full approval workflow, exit through another gate and a complete timeline', async () => {
    const created = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[1]!._id, { name: 'Neha Joshi' }))).body.data;
    expect((await api().get(V1 + '/approvals/pending').set(auth)).body.data.items.map((row: { id: string }) => row.id)).toContain(created.id);
    // Guards cannot approve: there is no such endpoint on the guard API.
    expect((await api().post(`${V1}/visitors/${created.id}/approve`).set(auth)).status).toBe(404);
    expect((await api().post(`${V1}/visitors/${created.id}/check-in`).set(auth)).body.error.code).toBe('APPROVAL_PENDING');
    await residentDecides(created.id, soc.residents[1]!._id, 'APPROVED');
    expect((await api().get(V1 + '/approvals/approved').set(auth)).body.data.items.map((row: { id: string }) => row.id)).toContain(created.id);
    expect((await api().get(`${V1}/approvals/${created.id}`).set(auth)).body.data).toMatchObject({ approvalStatus: 'APPROVED', canCheckIn: true, visitor: { name: 'Neha Joshi' } });
    expect((await api().post(`${V1}/visitors/${created.id}/check-out`).set(auth)).body.error.code).toBe('NOT_CHECKED_IN');
    expect((await api().post(`${V1}/visitors/${created.id}/check-in`).set(auth)).body.data.lifecycleStatus).toBe('CHECKED_IN');
    expect((await api().post(`${V1}/visitors/${created.id}/check-in`).set(auth)).body.error.code).toBe('ALREADY_CHECKED_IN');
    // A guard at the society's other gate checks the visitor out; another society cannot.
    const backGuard = await createGuard(soc.society._id, soc.otherGate._id);
    const backAuth = (await loginV1(backGuard.mobile)).auth;
    expect((await api().post(`${V1}/visitors/${created.id}/check-out`).set(otherAuth)).status).toBe(404);
    const out = await api().post(`${V1}/visitors/${created.id}/check-out`).set(backAuth);
    expect(out.body.data).toMatchObject({ lifecycleStatus: 'CHECKED_OUT', checkOutGateId: String(soc.otherGate._id), checkInGateId: String(soc.gate._id) });
    expect((await api().post(`${V1}/visitors/${created.id}/check-out`).set(backAuth)).body.error.code).toBe('ALREADY_CHECKED_OUT');
    expect((await api().get(V1 + '/visitors/checked-out').set(auth)).body.data.items.map((row: { id: string }) => row.id)).toContain(created.id);
    const timeline = (await api().get(`${V1}/visitors/${created.id}/timeline`).set(auth)).body.data;
    expect(timeline.events.map((event: { type: string }) => event.type)).toEqual(expect.arrayContaining(['CREATED', 'APPROVED', 'CHECKED_IN', 'CHECKED_OUT']));
    expect(timeline.events.find((event: { type: string }) => event.type === 'APPROVED').actor).toMatchObject({ role: 'RESIDENT', name: 'Resident 1.' });
    expect(timeline.events.find((event: { type: string }) => event.type === 'CHECKED_OUT').gate).toBe('Back Gate');
    // The Society Admin portal reads the same timeline through the internal API.
    const admin = await api().get(`${V1}/internal/societies/${soc.societyId}/visitors/${created.id}/timeline`).set({ Authorization: 'Bearer ' + INTERNAL });
    expect(admin.body.data.events).toHaveLength(timeline.events.length);
    expect((await api().get(`${V1}/internal/societies/${other.societyId}/visitors/${created.id}/timeline`).set({ Authorization: 'Bearer ' + INTERNAL })).status).toBe(404);
  });

  test('rejection is final for the guard', async () => {
    const created = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[2]!._id))).body.data;
    await residentDecides(created.id, soc.residents[2]!._id, 'REJECTED');
    expect((await api().get(V1 + '/approvals/rejected').set(auth)).body.data.items.map((row: { id: string }) => row.id)).toContain(created.id);
    expect((await api().post(`${V1}/visitors/${created.id}/check-in`).set(auth)).body.error.code).toBe('VISITOR_REJECTED');
    expect((await api().post(`${V1}/approvals/${created.id}/escalate`).set(auth)).body.error.code).toBe('NOT_ESCALATABLE');
  });

  test('a gate cannot check in a visitor registered at another gate', async () => {
    const backGuard = await createGuard(soc.society._id, soc.otherGate._id);
    const backAuth = (await loginV1(backGuard.mobile)).auth;
    const created = (await api().post(V1 + '/visitors').set(backAuth).send(visitorBody(soc.flats[0]!._id))).body.data;
    await residentDecides(created.id, soc.residents[0]!._id, 'APPROVED');
    expect((await api().post(`${V1}/visitors/${created.id}/check-in`).set(auth)).status).toBe(404);
    expect((await api().post(`${V1}/visitors/${created.id}/check-in`).set(backAuth)).status).toBe(200);
  });

  test('escalation notifies admins once per request and never approves', async () => {
    const admin = await User.create({ mobileNumber: uniqueMobile(), countryCode: '+91', fullName: 'Admin User', profileCompleted: true });
    await AdminGrant.create({ userId: admin._id, societyId: soc.society._id, role: 'SOCIETY_ADMIN', status: 'APPROVED' });
    const created = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id))).body.data;
    const escalated = await api().post(`${V1}/approvals/${created.id}/escalate`).set(auth).send({ reason: 'Guest waiting 10 minutes' });
    expect(escalated.status).toBe(200);
    expect(escalated.body.data.notified.supervisors).toBeGreaterThanOrEqual(1);
    expect(escalated.body.data.visitor).toMatchObject({ status: 'PENDING', lifecycleStatus: 'PENDING' });
    expect(await Notification.countDocuments({ userId: admin._id, type: 'VISITOR_APPROVAL_ESCALATED' })).toBe(1);
    expect((await api().post(`${V1}/approvals/${created.id}/escalate`).set(auth)).body.error.code).toBe('ALREADY_ESCALATED');
    expect((await api().post(`${V1}/visitors/${created.id}/check-in`).set(auth)).body.error.code).toBe('APPROVAL_PENDING');
  });

  test('expired requests are announced once, never auto-approved, and block check-in', async () => {
    const created = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id, { name: 'Late Larry' }))).body.data;
    await Visitor.updateOne({ _id: created.id }, { $set: { approvalExpiresAt: new Date(Date.now() - 1000) } });
    expect(await processExpiredRequests()).toBeGreaterThanOrEqual(1);
    expect(await processExpiredRequests()).toBe(0);
    const row = (await api().get(`${V1}/visitors/${created.id}`).set(auth)).body.data;
    expect(row).toMatchObject({ status: 'PENDING', lifecycleStatus: 'EXPIRED', approvalStatus: 'EXPIRED' });
    expect((await api().post(`${V1}/visitors/${created.id}/check-in`).set(auth)).body.error.code).toBe('APPROVAL_EXPIRED');
    const guardId = soc.guardUser._id;
    expect(await Notification.countDocuments({ userId: guardId, type: 'VISITOR_REQUEST_EXPIRED', 'data.resourceId': created.id })).toBe(1);
    // Even a late "approval" written after expiry cannot be checked in.
    expect((await residentDecides(created.id, soc.residents[0]!._id, 'APPROVED')).modifiedCount).toBe(0);
  });

  test('overstay lists visitors inside beyond the limit', async () => {
    const created = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id, { name: 'Long Stay' }))).body.data;
    await Visitor.updateOne({ _id: created.id }, { $set: { status: 'CHECKED_IN', checkedInAt: new Date(Date.now() - 5 * 3_600_000) } });
    const list = (await api().get(V1 + '/visitors/overstay').set(auth)).body.data.items;
    const row = list.find((item: { id: string }) => item.id === created.id);
    expect(row.insideMinutes).toBeGreaterThanOrEqual(299);
    expect((await api().get(V1 + '/dashboard/inside').set(auth)).body.data.items.map((item: { id: string }) => item.id)).toContain(created.id);
  });

  // Contracts the Guard app's Overstay screen and dashboard card rely on.
  test('overstay: count, server threshold, masked mobile, society isolation, recent entries excluded', async () => {
    const long = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[1]!._id, { name: 'Overstay Owen', mobileNumber: '9876501234' }))).body.data;
    const recent = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[1]!._id, { name: 'Recent Rita' }))).body.data;
    const foreign = (await api().post(V1 + '/visitors').set(otherAuth).send(visitorBody(other.flats[0]!._id, { name: 'Foreign Fred' }))).body.data;
    await Visitor.updateOne({ _id: long.id }, { $set: { status: 'CHECKED_IN', checkedInAt: new Date(Date.now() - 6 * 3_600_000) } });
    await Visitor.updateOne({ _id: recent.id }, { $set: { status: 'CHECKED_IN', checkedInAt: new Date(Date.now() - 10 * 60_000) } });
    await Visitor.updateOne({ _id: foreign.id }, { $set: { status: 'CHECKED_IN', checkedInAt: new Date(Date.now() - 6 * 3_600_000) } });
    const card = (await api().get(V1 + '/visitors/overstay?limit=1&page=1').set(auth)).body.data;
    expect(card.items).toHaveLength(1);
    const page = (await api().get(V1 + '/visitors/overstay?limit=100&page=1').set(auth)).body.data;
    expect(card.pagination.total).toBe(page.pagination.total);
    const ids = page.items.map((item: { id: string }) => item.id);
    expect(ids).toContain(long.id);
    expect(ids).not.toContain(recent.id);
    expect(ids).not.toContain(foreign.id);
    const row = page.items.find((item: { id: string }) => item.id === long.id);
    expect(row).toMatchObject({ name: 'Overstay Owen', lifecycleStatus: 'CHECKED_IN', overstayThresholdMinutes: 240, flat: { id: String(soc.flats[1]!._id) } });
    expect(row.mobileNumber).toMatch(/\*/);
    expect(row.insideMinutes).toBeGreaterThanOrEqual(359);
    expect(row.entryTime).toBeTruthy();
    // Longest stay first.
    const minutes = page.items.map((item: { insideMinutes: number }) => item.insideMinutes);
    expect([...minutes].sort((a, b) => b - a)).toEqual(minutes);
    expect((await api().get(V1 + '/visitors/overstay?minutes=5').set(auth)).status).toBe(400);
  });
});

// Contracts the Guard app's Edit Visitor sheet and Visitor Timeline rely on.
describe('Edit visitor details (PATCH /visitors/:id)', () => {
  test('all fields while pending; protected fields refused; notes only after the decision; nothing after check-out', async () => {
    const created = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[2]!._id, { name: 'Edit Ed' }))).body.data;
    const changed = await api().patch(`${V1}/visitors/${created.id}`).set(auth)
      .send({ name: 'Edward Edits', purpose: 'Plumbing', mobileNumber: '+919812345678', visitorCount: 3, company: 'FixIt', vehicleNumber: 'gj01 ab 1234', vehicleType: 'Car', notes: 'Carrying tools' });
    expect(changed.status).toBe(200);
    expect(changed.body.data).toMatchObject({ id: created.id, name: 'Edward Edits', purpose: 'Plumbing', visitorCount: 3, company: 'FixIt', vehicleNumber: 'GJ01 AB 1234',
      vehicleType: 'Car', notes: 'Carrying tools', status: 'PENDING', approvalStatus: 'PENDING' });
    expect((await api().get(`${V1}/visitors/${created.id}`).set(auth)).body.data.mobileNumber).toBe('+919812345678');
    // Fields the app never sends are refused by the server, never silently applied.
    for (const body of [{ status: 'APPROVED' }, { societyId: other.societyId }, { flatId: String(soc.flats[0]!._id) }, { approvalStatus: 'APPROVED' },
      { entryTime: new Date().toISOString() }, { checkedInAt: new Date().toISOString() }, { escalatedAt: new Date().toISOString() }, {}, { name: '' }, { visitorCount: 0 }]) {
      expect([JSON.stringify(body), (await api().patch(`${V1}/visitors/${created.id}`).set(auth).send(body)).status]).toEqual([JSON.stringify(body), 400]);
    }
    expect((await api().patch(`${V1}/visitors/${created.id}`).set(auth).send({ mobileNumber: '12345' })).status).toBe(400);
    // Another gate of the same society and another society cannot edit.
    const backGuard = await createGuard(soc.society._id, soc.otherGate._id);
    const backAuth = (await loginV1(backGuard.mobile)).auth;
    expect((await api().patch(`${V1}/visitors/${created.id}`).set(backAuth).send({ name: 'Hijack' })).status).toBe(404);
    expect((await api().patch(`${V1}/visitors/${created.id}`).set(otherAuth).send({ name: 'Hijack' })).status).toBe(404);
    expect((await api().patch(`${V1}/visitors/${created.id}`).send({ name: 'Anonymous' })).status).toBe(401);

    await residentDecides(created.id, soc.residents[2]!._id, 'APPROVED');
    const locked = await api().patch(`${V1}/visitors/${created.id}`).set(auth).send({ name: 'Too Late' });
    expect([locked.status, locked.body.error.code]).toEqual([409, 'VISITOR_LOCKED']);
    const notes = await api().patch(`${V1}/visitors/${created.id}`).set(auth).send({ notes: 'Waiting near the lobby' });
    expect(notes.body.data).toMatchObject({ notes: 'Waiting near the lobby', status: 'APPROVED', name: 'Edward Edits' });

    const timeline = (await api().get(`${V1}/visitors/${created.id}/timeline`).set(auth)).body.data;
    expect(timeline).toMatchObject({ visitorId: created.id, lifecycleStatus: 'APPROVED' });
    const updates = timeline.events.filter((event: { type: string }) => event.type === 'DETAILS_UPDATED');
    expect(updates).toHaveLength(2);
    expect(updates[0].actor).toMatchObject({ role: expect.any(String) });
    const times = timeline.events.map((event: { at: string }) => new Date(event.at).getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect((await api().get(`${V1}/visitors/${created.id}/timeline`).set(otherAuth)).status).toBe(404);

    await api().post(`${V1}/visitors/${created.id}/check-in`).set(auth).expect(200);
    await api().post(`${V1}/visitors/${created.id}/check-out`).set(auth).expect(200);
    expect((await api().patch(`${V1}/visitors/${created.id}`).set(auth).send({ notes: 'After exit' })).body.error.code).toBe('VISITOR_LOCKED');
  });

  test('escalation: response carries escalatedAt for the current request; other gates and expired, answered requests are refused', async () => {
    const created = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id, { name: 'Escalate Ella' }))).body.data;
    const backGuard = await createGuard(soc.society._id, soc.otherGate._id);
    const backAuth = (await loginV1(backGuard.mobile)).auth;
    expect((await api().post(`${V1}/approvals/${created.id}/escalate`).set(backAuth)).status).toBe(404);
    expect((await api().post(`${V1}/approvals/${created.id}/escalate`).set(otherAuth)).status).toBe(404);
    const escalated = (await api().post(`${V1}/approvals/${created.id}/escalate`).set(auth)).body.data;
    expect(new Date(escalated.visitor.escalatedAt).getTime()).toBeGreaterThanOrEqual(new Date(escalated.visitor.approvalRequestedAt ?? escalated.visitor.createdAt).getTime());
    expect(escalated.visitor.approvalStatus).toBe('PENDING');
    expect((await api().get(`${V1}/visitors/${created.id}`).set(auth)).body.data.escalatedAt).toBe(escalated.visitor.escalatedAt);
    const timeline = (await api().get(`${V1}/visitors/${created.id}/timeline`).set(auth)).body.data;
    expect(timeline.events.map((event: { type: string }) => event.type)).toContain('ESCALATED');
    // The resident answered: the app shows the server's refusal.
    const answered = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id))).body.data;
    await residentDecides(answered.id, soc.residents[0]!._id, 'APPROVED');
    expect((await api().post(`${V1}/approvals/${answered.id}/escalate`).set(auth)).body.error.code).toBe('NOT_ESCALATABLE');
    // The settings the app reads for the escalation countdown.
    expect((await api().get(V1 + '/society/settings').set(auth)).body.data.visitorPolicy).toMatchObject({ escalationAfterSeconds: 0 });
  });
});

describe('Dashboard', () => {
  test('summary counts come from the database for this society only', async () => {
    const before = (await api().get(V1 + '/dashboard/summary').set(auth)).body.data;
    await api().post(V1 + '/cabs').set(auth).send(visitorBody(soc.flats[0]!._id, { category: undefined, vehicleNumber: 'GJ01AB1234' }));
    await api().post(V1 + '/visitors').set(otherAuth).send(visitorBody(other.flats[0]!._id));
    const after = (await api().get(V1 + '/dashboard/summary').set(auth)).body.data;
    expect(after.cabEntries).toBe(before.cabEntries + 1);
    expect(after.todaysVisitors).toBe(before.todaysVisitors + 1);
    expect(after).toHaveProperty('dailyHelpEntries');
    expect(after).toHaveProperty('expectedVisitors');
    const today = (await api().get(V1 + '/dashboard/today').set(auth)).body.data;
    expect(today.timezone).toBe('Asia/Kolkata');
    expect(today.items.every((item: { societyId: string }) => item.societyId === soc.societyId)).toBe(true);
  });
});

describe('QR passes (v1)', () => {
  async function issuePass(maxUses?: number) {
    const token = randomBytes(24).toString('base64url');
    const invitation = await VisitorInvitation.create({ societyId: soc.society._id, flatId: soc.flats[0]!._id, invitedBy: soc.residents[0]!._id,
      validFrom: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() + 3_600_000), status: 'PENDING', guestName: 'Kavya Rao', guestCount: 1 });
    const pass = await VisitorPass.create({ societyId: soc.society._id, invitationId: invitation._id, tokenDigest: sha256(token), expiresAt: invitation.expiresAt,
      ...(maxUses ? { maxUses } : {}) });
    return { token, passId: String(pass._id) };
  }

  test('verify by code does not consume; redeem is atomic, idempotent and single-use', async () => {
    const { token, passId } = await issuePass();
    const code = entryCodeFor(token);
    expect((await api().post(V1 + '/passes/verify-code').set(auth).send({ code })).body.data).toMatchObject({ valid: true, passId, usesRemaining: 1 });
    expect((await api().post(V1 + '/passes/verify-qr').set(auth).send({ token })).body.data.usesRemaining).toBe(1);
    expect((await api().get(`${V1}/passes/${passId}/status`).set(auth)).body.data).toMatchObject({ status: 'ACTIVE', singleUse: true });
    const requestId = randomUUID();
    const first = await api().post(`${V1}/passes/${passId}/redeem`).set(auth).send({ code, clientRequestId: requestId });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ status: 'CHECKED_IN', source: 'PASS' });
    const retry = await api().post(`${V1}/passes/${passId}/redeem`).set(auth).send({ code, clientRequestId: requestId });
    expect(retry.status).toBe(200);
    expect(retry.body.data.id).toBe(first.body.data.id);
    const replay = await api().post(`${V1}/passes/${passId}/redeem`).set(auth).send({ token, clientRequestId: randomUUID() });
    expect(replay.body.error.code).toBe('PASS_ALREADY_USED');
    expect((await api().get(`${V1}/passes/${passId}/status`).set(auth)).body.data.status).toBe('USED');
  });

  test('a pass id alone is not enough, and other societies cannot use it', async () => {
    const a = await issuePass(), b = await issuePass();
    expect((await api().post(`${V1}/passes/${a.passId}/redeem`).set(auth).send({ token: b.token, clientRequestId: randomUUID() })).status).toBe(404);
    expect((await api().post(`${V1}/passes/${a.passId}/redeem`).set(auth).send({ clientRequestId: randomUUID() })).status).toBe(400);
    expect((await api().post(V1 + '/passes/verify-qr').set(otherAuth).send({ token: a.token })).status).toBe(404);
    expect((await api().get(`${V1}/passes/${a.passId}/status`).set(otherAuth)).status).toBe(404);
  });

  test('multi-use passes allow exactly maxUses redemptions', async () => {
    const { token, passId } = await issuePass(2);
    expect((await api().post(`${V1}/passes/${passId}/redeem`).set(auth).send({ token, clientRequestId: randomUUID() })).status).toBe(201);
    expect((await api().get(`${V1}/passes/${passId}/status`).set(auth)).body.data).toMatchObject({ status: 'ACTIVE', usesRemaining: 1 });
    expect((await api().post(`${V1}/passes/${passId}/redeem`).set(auth).send({ token, clientRequestId: randomUUID() })).status).toBe(201);
    expect((await api().post(`${V1}/passes/${passId}/redeem`).set(auth).send({ token, clientRequestId: randomUUID() })).body.error.code).toBe('PASS_ALREADY_USED');
  });
});

describe('Deliveries, daily help and vehicles', () => {
  test('delivery handover follows the society parcel policy', async () => {
    const delivery = (await api().post(V1 + '/deliveries').set(auth).send(visitorBody(soc.flats[0]!._id, { category: undefined, deliveryCategory: 'E-commerce', company: 'ShopFast' }))).body.data;
    const door = await api().post(`${V1}/deliveries/${delivery.id}/handover`).set(auth).send({ clientRequestId: randomUUID(), mode: 'DELIVERED_TO_DOOR' });
    expect(door.body.error.code).toBe('NOT_CHECKED_IN');
    const gate = await api().post(`${V1}/deliveries/${delivery.id}/handover`).set(auth).send({ clientRequestId: randomUUID(), mode: 'LEFT_AT_GATE', packageCount: 2 });
    expect(gate.status).toBe(201);
    expect(gate.body.data.parcel).toMatchObject({ status: 'PENDING', packageCount: 2, carrier: 'ShopFast', flatId: String(soc.flats[0]!._id) });
    const handed = await api().post(`${V1}/deliveries/${delivery.id}/handover`).set(auth).send({ clientRequestId: randomUUID(), mode: 'HANDED_TO_RESIDENT' });
    expect(handed.status).toBe(400);
    await SocietySettings.collection.insertOne({ societyId: soc.society._id, parcelHandoverPolicy: 'GATE_ONLY' });
    await residentDecides(delivery.id, soc.residents[0]!._id, 'APPROVED');
    await api().post(`${V1}/deliveries/${delivery.id}/check-in`).set(auth);
    const blocked = await api().post(`${V1}/deliveries/${delivery.id}/handover`).set(auth).send({ clientRequestId: randomUUID(), mode: 'DELIVERED_TO_DOOR' });
    expect(blocked.body.error.code).toBe('HANDOVER_POLICY');
    await SocietySettings.deleteOne({ societyId: soc.society._id });
    expect((await api().get(V1 + '/delivery-companies').set(auth)).body.data.items.length).toBeGreaterThan(5);
  });

  test('daily help entry and exit notify the flat and are searchable', async () => {
    const staff = await DomesticStaff.create({ societyId: soc.society._id, name: 'Sunita Bai', category: 'Maid', status: 'ACTIVE', flatIds: [soc.flats[0]!._id], mobileNumber: '+919811122233' });
    const found = (await api().get(V1 + '/daily-help/search?q=sunita').set(auth)).body.data.items;
    expect(found[0]).toMatchObject({ name: 'Sunita Bai', mobileNumber: expect.not.stringContaining('9811122233') });
    expect((await api().post(`${V1}/daily-help/${staff._id}/check-in`).set(auth).send({})).status).toBe(201);
    expect((await api().post(`${V1}/daily-help/${staff._id}/check-in`).set(auth).send({})).body.error.code).toBe('STAFF_ALREADY_INSIDE');
    expect((await api().get(V1 + '/daily-help/inside').set(auth)).body.data.items.map((row: { id: string }) => row.id)).toContain(String(staff._id));
    expect(await Notification.countDocuments({ userId: soc.residents[0]!._id, type: 'DAILY_HELP_ENTRY' })).toBe(1);
    expect((await api().post(`${V1}/daily-help/${staff._id}/check-out`).set(auth).send({})).status).toBe(200);
    expect((await api().post(`${V1}/daily-help/${staff._id}/check-out`).set(auth).send({})).body.error.code).toBe('STAFF_NOT_INSIDE');
    expect(await Notification.countDocuments({ userId: soc.residents[0]!._id, type: 'DAILY_HELP_EXIT' })).toBe(1);
    expect((await api().get(V1 + '/daily-help/attendance').set(auth)).body.data.items.some((row: { staffId: string }) => row.staffId === String(staff._id))).toBe(true);
    expect((await api().get(`${V1}/daily-help/${staff._id}`).set(otherAuth)).status).toBe(404);
  });

  test('vehicle entry, search and exit by number', async () => {
    await Vehicle.create({ societyId: soc.society._id, flatId: soc.flats[0]!._id, registrationNumber: 'GJ05XY9876', status: 'ACTIVE' });
    const entry = await api().post(V1 + '/vehicles/entry').set(auth).send({ clientRequestId: randomUUID(), vehicleNumber: 'GJ05XY9876', vehicleType: 'Car' });
    expect(entry.status).toBe(201);
    expect(entry.body.data).toMatchObject({ vehicleCategory: 'RESIDENT', status: 'INSIDE' });
    const search = (await api().get(V1 + '/vehicles/search?q=xy98').set(auth)).body.data;
    expect(search.registered[0]).toMatchObject({ registrationNumber: 'GJ05XY9876', insideVisitId: entry.body.data.id });
    expect((await api().get(`${V1}/vehicles/${entry.body.data.id}`).set(auth)).body.data.kind).toBe('VISIT');
    const unknown = await api().post(V1 + '/vehicles/entry').set(auth).send({ clientRequestId: randomUUID(), vehicleNumber: 'MH01ZZ0001', vehicleType: 'Car' });
    expect(unknown.body.error.code).toBe('VEHICLE_NOT_AUTHORIZED');
    expect((await api().post(V1 + '/vehicles/exit').set(auth).send({ vehicleNumber: 'GJ05XY9876' })).body.data.status).toBe('EXITED');
    expect((await api().post(V1 + '/vehicles/exit').set(auth).send({ vehicleNumber: 'GJ05XY9876' })).body.error.code).toBe('VEHICLE_NOT_INSIDE');
  });
});

describe('Shifts and handover', () => {
  test('current shift, schedule, handover with pending visitors and acknowledgement by the next guard', async () => {
    const guard = await createGuard(soc.society._id, soc.gate._id);
    const guardAuth = (await loginV1(guard.mobile)).auth;
    expect((await api().get(V1 + '/shifts/current').set(guardAuth)).body.data).toMatchObject({ gateName: 'Main Gate', attendance: { state: 'NOT_STARTED' } });
    expect((await api().post(V1 + '/shifts/start').set(guardAuth).send({})).status).toBe(201);
    expect((await api().post(V1 + '/shifts/start').set(guardAuth).send({})).status).toBe(409);
    expect((await api().get(V1 + '/shifts/schedule').set(guardAuth)).body.data.shifts.length).toBeGreaterThanOrEqual(1);
    const pending = (await api().post(V1 + '/visitors').set(guardAuth).send(visitorBody(soc.flats[0]!._id, { name: 'Handover Harry' }))).body.data;
    const handover = await api().post(V1 + '/shifts/handover').set(guardAuth).send({ notes: 'Gate keys with supervisor', keysHandedOver: true });
    expect(handover.status).toBe(201);
    expect(handover.body.data.pendingVisitors.map((row: { id: string }) => row.id)).toContain(pending.id);
    expect((await api().post(`${V1}/shifts/handover/${handover.body.data.id}/acknowledge`).set(guardAuth)).body.error.code).toBe('OWN_HANDOVER');
    const next = await api().post(`${V1}/shifts/handover/${handover.body.data.id}/acknowledge`).set(auth);
    expect(next.body.data.status).toBe('ACKNOWLEDGED');
    // The pending request is still visible to the next guard at the gate.
    expect((await api().get(V1 + '/approvals/pending').set(auth)).body.data.items.map((row: { id: string }) => row.id)).toContain(pending.id);
    expect((await api().post(V1 + '/shifts/end').set(guardAuth).send({})).status).toBe(200);
    expect((await api().get(V1 + '/shifts/history').set(guardAuth)).body.data.items[0]).toMatchObject({ state: 'COMPLETED' });
  });
});

describe('Notifications and push failure recovery', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; configurePush({ enabled: false }); });

  test('register and remove a push token', async () => {
    const token = 'ExponentPushToken[' + randomBytes(12).toString('hex') + ']';
    expect((await api().post(V1 + '/notifications/register-device').set(auth).send({ token, platform: 'android', deviceId: 'device-push-001' })).status).toBe(201);
    expect((await api().delete(V1 + '/notifications/device-token').set(auth).send({ token })).status).toBe(200);
    expect((await api().delete(V1 + '/notifications/device-token').set(auth).send({ token })).status).toBe(404);
  });

  test('a guard is pushed on the gate alert channel until signing out', async () => {
    const fresh = await loginV1((await createSociety()).mobile);
    const token = 'ExponentPushToken[' + randomBytes(12).toString('hex') + ']';
    const body = { token, platform: 'android', deviceId: 'device-push-002' };
    expect((await api().post(V1 + '/notifications/register-device').set(fresh.auth).send(body)).status).toBe(201);
    // Registering again, as after a token refresh, keeps one registration.
    expect((await api().post(V1 + '/notifications/register-device').set(fresh.auth).send(body)).status).toBe(201);
    const row = await DeviceToken.findOne({ token }).lean();
    expect(await DeviceToken.countDocuments({ token })).toBe(1);
    expect(String(row!.sessionId)).toBe(fresh.verify.body.data.sessionId);
    const sent: Record<string, unknown>[] = [];
    configurePush({ enabled: true });
    global.fetch = (async (_url: string, init: RequestInit) => { sent.push(...JSON.parse(String(init.body))); return new Response(JSON.stringify({ data: [{ status: 'ok' }] })); }) as unknown as typeof fetch;
    const push = async () => { await notify({ userIds: [row!.userId], societyId: soc.societyId, app: 'guard', type: 'VISITOR_APPROVED', title: 'Visitor approved', message: 'Approved', resourceType: 'visitor', resourceId: 'a'.repeat(24) }); await flushPushes(); };
    await push();
    expect(sent).toEqual([expect.objectContaining({ to: token, channelId: 'gate-alerts', data: { type: 'VISITOR_APPROVED', resourceType: 'visitor', resourceId: 'a'.repeat(24) } })]);
    expect((await api().post(V1 + '/auth/logout').set(fresh.auth)).status).toBe(200);
    await push();
    expect(sent).toHaveLength(1);
  });

  test('a failed push is kept in the inbox and retried until delivered', async () => {
    const user = soc.guardUser._id;
    await DeviceToken.create({ userId: user, app: 'guard', token: 'ExponentPushToken[' + randomBytes(12).toString('hex') + ']', platform: 'android', deviceId: 'device-retry-1', lastSeenAt: new Date() });
    configurePush({ enabled: true });
    global.fetch = (async () => { throw new Error('network down'); }) as typeof fetch;
    const [row] = await notify({ userIds: [user], societyId: soc.societyId, app: 'guard', type: 'SHIFT_REMINDER', title: 'Test', message: 'Push retry' });
    await flushPushes();
    expect(await Notification.exists({ _id: row!._id })).toBeTruthy();
    const job = await BackgroundJob.findOne({ referenceId: row!._id, kind: 'guard.push.retry' }).lean();
    expect(job).toMatchObject({ status: 'QUEUED' });
    global.fetch = (async () => new Response(JSON.stringify({ data: [{ status: 'ok' }] }), { status: 200 })) as typeof fetch;
    await BackgroundJob.updateOne({ _id: job!._id }, { $set: { nextRunAt: new Date(Date.now() - 1000) } });
    expect(await processPushRetries()).toBeGreaterThanOrEqual(1);
    expect((await BackgroundJob.findById(job!._id).lean())?.status).toBe('COMPLETE');
  });
});

describe('Uploads and signed URLs', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);

  test('content-checked upload, short-lived signed URL, tamper and cross-society protection', async () => {
    expect((await api().post(V1 + '/uploads/visitor-photo').set(auth).attach('file', Buffer.from('not an image'), 'photo.png')).body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    const uploaded = await api().post(V1 + '/uploads/visitor-photo').set(auth).attach('file', png, 'photo.png');
    expect(uploaded.status).toBe(201);
    const signed = (await api().get(`${V1}/uploads/${uploaded.body.data.id}/url`).set(auth)).body.data;
    expect(new Date(signed.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 301_000);
    const file = await api().get(signed.url).buffer(true);
    expect(file.status).toBe(200);
    expect(file.headers['cache-control']).toContain('no-store');
    expect((await api().get(signed.url.replace(/signature=./, 'signature=0'))).status).toBe(403);
    expect((await api().get(`${V1}/uploads/${uploaded.body.data.id}/url`).set(otherAuth)).status).toBe(404);
    expect((await api().post(V1 + '/uploads/incident-attachment').set(auth).attach('file', Buffer.from('%PDF-1.4 test'), 'a.pdf')).status).toBe(201);
  });
});

describe('Offline sync', () => {
  test('bootstrap carries only authorized reference data and the cache policy', async () => {
    const data = (await api().get(V1 + '/sync/bootstrap').set(auth)).body.data;
    expect(data.cachePolicy).toMatchObject({ encryptAtRest: true, offlineCanApprove: false, offlineEntry: 'MANUAL_VERIFICATION_REQUIRED' });
    expect(data.units.length).toBe(4);
    expect(data.assignment.societyId).toBe(soc.societyId);
    const text = JSON.stringify(data);
    for (const resident of soc.residents) expect(text).not.toContain(resident.mobileNumber);
    expect(text).not.toMatch(/tokenDigest|token"/);
    expect(text).not.toContain(other.societyId);
  });

  test('queued events are re-validated: offline visitors start PENDING, duplicates are detected', async () => {
    const clientRecordId = randomUUID();
    const body = { records: [{ clientRecordId, operation: 'visitor.create', clientTimestamp: new Date(Date.now() - 60_000).toISOString(),
      payload: { flatId: String(soc.flats[0]!._id), name: 'Offline Olga', purpose: 'Visit', category: 'GUEST' } }] };
    const first = (await api().post(V1 + '/sync/events').set(auth).send(body)).body.data;
    expect(first.results[0]).toMatchObject({ status: 'APPLIED', data: { status: 'PENDING' } });
    expect((await api().post(V1 + '/sync/events').set(auth).send(body)).body.data.results[0].status).toBe('DUPLICATE');
    const checkIn = (await api().post(V1 + '/sync/events').set(auth).send({ records: [{ clientRecordId: randomUUID(), operation: 'visitor.check-in',
      payload: { visitorId: first.results[0].resourceId } }] })).body.data;
    expect(checkIn.results[0]).toMatchObject({ status: 'CONFLICT', error: { code: 'APPROVAL_PENDING' } });
  });
});

describe('Real-time events', () => {
  test('every event is published under its original name and the v1 alias, after persistence', () => {
    const seen: string[] = [];
    setPublisher({ emit: (_rooms, event) => { seen.push(event); } });
    publish(['gate:a:b'], 'visitor:checked-in', { visitor: { id: 'x' } });
    publish(['user:a'], 'notification:new', { id: 'n' });
    setPublisher(null);
    expect(seen).toEqual(['visitor:checked-in', 'visitor.checked_in', 'notification:new', 'notification.created']);
  });

  test('device registry records are tenant-scoped', async () => {
    const rows = await GuardDevice.find({ societyId: other.society._id }).lean();
    expect(rows.every(row => String(row.societyId) === other.societyId)).toBe(true);
  });
});
