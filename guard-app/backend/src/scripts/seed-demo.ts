/**
 * Idempotent demo data for the Guard App: "Green Valley Residency" (towers A/B/C,
 * 5 floors x 4 flats = 60 flats, Main and Service gates) plus "Silver Oak
 * Heights", a second society used to demonstrate tenant isolation.
 *
 * Every identity is synthetic (+91 90000 xxxxx). Every record has a
 * deterministic id derived from a stable key, so re-running updates in place
 * (and refreshes time-relative data such as today's shifts and pending
 * request expiry) instead of creating duplicates.
 *
 *   npm run seed:demo        # create / refresh demo data
 *   npm run demo:reset       # delete ONLY the demo societies' data, then re-seed
 *
 * Safety: refuses NODE_ENV=production, Vercel, and any database whose name
 * does not contain "demo". It never touches data outside the two demo societies.
 */
import { createHash } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import { ensureIndexes, mongoClientOptions } from '../config/database';
import { loadEnv } from '../config/env';
import {
  DeviceToken, GuardDevice, GuardPreference, OtpChallenge, ShiftHandover, SyncRecord, Upload, VehicleVisit,
} from '../models/guard';
import {
  AdminGrant, AuditLog, Block, DomesticStaff, Flat, Floor, Gate, GuardAssignment, GuardAttendance, GuardShift, Notification, Parcel, SecurityGuard, SecurityIncident,
  Session, Society, SocietyMembership, SocietySettings, StaffAttendance, User, Vehicle, Visitor, VisitorInvitation, VisitorPass,
} from '../models/shared';
import { sha256 } from '../utils/crypto';
import { entryCodeFor } from '../services/pass.service';

/** Deterministic ObjectId for a stable demo key. */
const id = (key: string) => new Types.ObjectId(createHash('sha256').update('myegate-demo:' + key).digest('hex').slice(0, 24));
const upsert = async (model: mongoose.Model<any>, key: string, doc: Record<string, unknown>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const _id = id(key);
  await model.updateOne({ _id }, { $set: doc, $setOnInsert: { _id } }, { upsert: true });
  return _id;
};

const MIN = 60_000, HOUR = 3_600_000;
const IST_OFFSET = 330 * MIN;

/** Synthetic numbers; listed in DEMO_OTP_ALLOWLIST by the docs. */
export const DEMO_NUMBERS = {
  admin: '+919000000001',
  secondAdmin: '+919000000002',
  guards: { mainDay: '+919000000011', mainNight: '+919000000012', serviceDay: '+919000000013', serviceNight: '+919000000014', inactive: '+919000000015' },
  secondGuard: '+919000000021',
  resident: (n: number) => '+9190000001' + String(n).padStart(2, '0'),
  pendingResident: (n: number) => '+9190000002' + String(n).padStart(2, '0'),
  secondResident: '+919000000301',
};

export const DEMO_SOCIETY_CODES = ['DEMOGVR', 'DEMOSOH'] as const;

function assertSafe(env: ReturnType<typeof loadEnv>) {
  if (env.NODE_ENV === 'production' || process.env.VERCEL) throw new Error('Refusing to run demo seed/reset in production');
  const dbName = env.MONGODB_DB_NAME ?? mongoose.connection.db?.databaseName ?? '';
  if (!/demo/i.test(dbName)) throw new Error(`Refusing to use database "${dbName}": demo data may only go into a database whose name contains "demo"`);
}

/** Midnight IST of the day containing `at`, as a UTC Date. */
const istMidnight = (at: number) => new Date(Math.floor((at + IST_OFFSET) / (24 * HOUR)) * 24 * HOUR - IST_OFFSET);

async function user(key: string, mobile: string, fullName: string) {
  // Users are matched by mobile (unique in the shared users collection), so an existing synthetic user is reused.
  const existing = await User.findOne({ mobileNumber: mobile }).select('_id').lean();
  if (existing) {
    await User.updateOne({ _id: existing._id }, { $set: { fullName, profileCompleted: true, status: 'active' } });
    return existing._id;
  }
  return upsert(User, 'user:' + key, { mobileNumber: mobile, countryCode: '+91', fullName, profileCompleted: true, status: 'active', authVersion: 0 });
}

async function seedGreenValley(now: number) {
  const code = 'DEMOGVR';
  const societyId = await upsert(Society, 'society:' + code, { name: 'Green Valley Residency', societyCode: code, city: 'Ahmedabad', state: 'Gujarat', country: 'IN',
    timezone: 'Asia/Kolkata', status: 'ACTIVE', moduleConfig: { visitors: true, deliveries: true, dailyHelp: true, parking: true } });
  await upsert(SocietySettings, 'settings:' + code, { societyId, visitorApprovalRequired: true, deliveryApprovalRequired: true, qrVisitorPassEnabled: true,
    dailyHelpEnabled: true, parkingEnabled: true, notificationsEnabled: true, defaultLanguage: 'en', timezone: 'Asia/Kolkata',
    parcelHandoverPolicy: 'ANY', dailyHelpNotifications: true,
    emergencyContacts: [{ name: 'Society Manager Desk', phone: '+919000000901', type: 'SOCIETY' }, { name: 'Satellite Police Station', phone: '100', type: 'POLICE' }] });

  // Structure: 3 towers x 5 floors x 4 flats.
  const flats: { _id: Types.ObjectId; label: string }[] = [];
  for (const tower of ['A', 'B', 'C']) {
    const blockId = await upsert(Block, `block:${code}:${tower}`, { societyId, blockName: 'Tower ' + tower, blockCode: tower, totalFloors: 5, status: 'ACTIVE' });
    for (let floor = 1; floor <= 5; floor++) {
      await upsert(Floor, `floor:${code}:${tower}:${floor}`, { societyId, blockId, floorNumber: floor, label: 'Floor ' + floor, status: 'ACTIVE' });
      for (let unit = 1; unit <= 4; unit++) {
        const flatNumber = `${floor}0${unit}`;
        const flatId = await upsert(Flat, `flat:${code}:${tower}:${flatNumber}`, { societyId, blockId, flatNumber, floorNumber: floor,
          flatType: unit <= 2 ? '2BHK' : '3BHK', status: 'ACTIVE' });
        flats.push({ _id: flatId, label: `${tower}-${flatNumber}` });
      }
    }
  }
  const mainGate = await upsert(Gate, `gate:${code}:main`, { societyId, name: 'Main Gate', direction: 'BOTH', status: 'ACTIVE', gateType: 'MAIN' });
  const serviceGate = await upsert(Gate, `gate:${code}:service`, { societyId, name: 'Service Gate', direction: 'BOTH', status: 'ACTIVE', gateType: 'SERVICE' });

  // Admin (Society Admin portal user; receives escalations and incident alerts).
  const adminId = await user('gvr-admin', DEMO_NUMBERS.admin, 'Priya Mehta');
  await upsert(AdminGrant, `grant:${code}:admin`, { userId: adminId, societyId, role: 'SOCIETY_ADMIN', status: 'APPROVED' });

  // Residents: 40 approved (A and B towers), 4 pending approval (tower C).
  const firstNames = ['Aarav', 'Diya', 'Kabir', 'Ananya', 'Rohan', 'Isha', 'Vivaan', 'Meera', 'Arjun', 'Saanvi'];
  const lastNames = ['Shah', 'Patel', 'Desai', 'Iyer', 'Kapoor', 'Nair', 'Joshi', 'Reddy'];
  const residents: Types.ObjectId[] = [];
  for (let n = 0; n < 40; n++) {
    const flat = flats[n]!;
    const userId = await user(`gvr-res-${n}`, DEMO_NUMBERS.resident(n), `${firstNames[n % 10]} ${lastNames[n % 8]}`);
    const tenant = n % 5 === 4;
    await upsert(SocietyMembership, `membership:${code}:${n}`, { userId, societyId, flatId: flat._id, residentType: tenant ? 'TENANT' : 'OWNER',
      role: tenant ? 'RESIDENT_TENANT' : 'RESIDENT_OWNER', status: 'APPROVED', approvedBy: adminId, approvedAt: new Date(now - 30 * 24 * HOUR) });
    residents.push(userId);
  }
  for (let n = 0; n < 4; n++) {
    const userId = await user(`gvr-pending-${n}`, DEMO_NUMBERS.pendingResident(n), `Pending Resident ${n + 1}`);
    await upsert(SocietyMembership, `membership:${code}:pending:${n}`, { userId, societyId, flatId: flats[40 + n]!._id, residentType: 'OWNER',
      role: 'RESIDENT_OWNER', status: 'PENDING' });
  }

  // Guards: day and night shifts at each gate, plus one deactivated guard.
  const guardSpecs = [
    { key: 'mainDay', name: 'Ramesh Yadav', gate: mainGate, night: false },
    { key: 'mainNight', name: 'Suresh Pal', gate: mainGate, night: true },
    { key: 'serviceDay', name: 'Mohan Singh', gate: serviceGate, night: false },
    { key: 'serviceNight', name: 'Imran Shaikh', gate: serviceGate, night: true },
  ] as const;
  const guards: Record<string, { guardId: Types.ObjectId; userId: Types.ObjectId }> = {};
  for (const spec of guardSpecs) {
    const userId = await user('gvr-guard-' + spec.key, DEMO_NUMBERS.guards[spec.key], spec.name);
    const guardId = await upsert(SecurityGuard, `guard:${code}:${spec.key}`, { societyId, userId, status: 'ACTIVE', agencyName: 'Shield Demo Security',
      supervisorUserId: adminId, employeeCode: 'GVR-' + spec.key.toUpperCase() });
    guards[spec.key] = { guardId, userId };
    // Independent assignment: each guard is authorized for both gates, primary = their usual gate.
    const assignmentId = await upsert(GuardAssignment, `assignment:${code}:${spec.key}`, { societyId, guardId, userId, authorizedGateIds: [mainGate, serviceGate],
      primaryGateId: spec.gate, assignmentType: 'PERMANENT', effectiveFrom: new Date(now - 30 * 24 * HOUR), status: 'ACTIVE', assignedBy: adminId, source: 'ADMIN' });
    // Shifts for yesterday, today and tomorrow (IST): day 06:00-18:00, night 18:00-06:00.
    for (const dayOffset of [-1, 0, 1]) {
      const midnight = istMidnight(now).getTime() + dayOffset * 24 * HOUR;
      const startsAt = new Date(midnight + (spec.night ? 18 : 6) * HOUR);
      const endsAt = new Date(startsAt.getTime() + 12 * HOUR);
      const dayKey = new Date(midnight + IST_OFFSET).toISOString().slice(0, 10);
      await upsert(GuardShift, `shift:${code}:${spec.key}:${dayKey}`, { societyId, guardId, gateId: spec.gate, startsAt, endsAt,
        status: endsAt.getTime() < now ? 'COMPLETED' : 'SCHEDULED', name: spec.night ? 'Night shift' : 'Day shift', assignmentId,
        shiftType: spec.night ? 'NIGHT' : 'MORNING', createdBy: adminId });
    }
  }
  const inactiveUser = await user('gvr-guard-inactive', DEMO_NUMBERS.guards.inactive, 'Former Guard');
  await upsert(SecurityGuard, `guard:${code}:inactive`, { societyId, userId: inactiveUser, status: 'INACTIVE', agencyName: 'Shield Demo Security' });

  // The guard on duty at the main gate right now (used as the actor of seeded visits).
  const istHour = new Date(now + IST_OFFSET).getUTCHours();
  const onDuty = istHour >= 6 && istHour < 18 ? guards.mainDay! : guards.mainNight!;

  // Visitors in every lifecycle state.
  const v = (key: string, doc: Record<string, unknown>) => upsert(Visitor, `visitor:${code}:${key}`, {
    societyId, gateId: mainGate, guardId: onDuty.guardId, createdBy: onDuty.userId, source: 'GATE', visitorCount: 1, approvalRequestCount: 1, ...doc });
  const pending = (minutesAgo: number) => ({ status: 'PENDING', approvalRequestedAt: new Date(now - minutesAgo * MIN), approvalExpiresAt: new Date(now + (15 - minutesAgo) * MIN) });
  await v('pending-guest', { flatId: flats[0]!._id, fullName: 'Rahul Verma', mobileNumber: '+919000000501', purpose: 'Family visit', category: 'Guest', ...pending(2) });
  await v('pending-delivery', { flatId: flats[5]!._id, fullName: 'Swiggy Partner', mobileNumber: '+919000000502', purpose: 'Food delivery', category: 'Delivery',
    deliveryCategory: 'Food', company: 'Swiggy', ...pending(1) });
  await v('pending-plumber', { flatId: flats[9]!._id, fullName: 'Mahesh Plumber', mobileNumber: '+919000000503', purpose: 'Kitchen tap repair',
    category: 'Service Provider', serviceType: 'Plumber', company: 'QuickFix Services', ...pending(4) });
  await v('approved-guest', { flatId: flats[1]!._id, fullName: 'Neha Joshi', mobileNumber: '+919000000504', purpose: 'Birthday', category: 'Guest',
    status: 'APPROVED', approvalRequestedAt: new Date(now - 5 * MIN), decisionBy: residents[1], decidedAt: new Date(now - 3 * MIN), approvalExpiresAt: new Date(now + 10 * MIN) });
  await v('approved-cab', { flatId: flats[12]!._id, fullName: 'Ola Driver', mobileNumber: '+919000000505', purpose: 'Pickup', category: 'Cab', company: 'Ola',
    vehicleNumber: 'GJ01CB4321', vehicleType: 'Car', status: 'APPROVED', approvalRequestedAt: new Date(now - 4 * MIN), decisionBy: residents[12],
    decidedAt: new Date(now - 2 * MIN), approvalExpiresAt: new Date(now + 11 * MIN) });
  await v('rejected-sales', { flatId: flats[3]!._id, fullName: 'Door-to-door Sales', mobileNumber: '+919000000506', purpose: 'Product demo', category: 'Other',
    status: 'REJECTED', approvalRequestedAt: new Date(now - 40 * MIN), decisionBy: residents[3], decidedAt: new Date(now - 38 * MIN), approvalExpiresAt: new Date(now - 25 * MIN) });
  await v('inside-guest', { flatId: flats[2]!._id, fullName: 'Karan Malhotra', mobileNumber: '+919000000507', purpose: 'Meeting', category: 'Guest',
    status: 'CHECKED_IN', approvalRequestedAt: new Date(now - 70 * MIN), decisionBy: residents[2], decidedAt: new Date(now - 68 * MIN),
    approvalExpiresAt: new Date(now - 53 * MIN), checkedInAt: new Date(now - 65 * MIN), checkInGateId: mainGate, lastGateActorId: onDuty.userId });
  await v('overstay-contractor', { flatId: flats[20]!._id, fullName: 'Interior Works Crew', mobileNumber: '+919000000508', purpose: 'Interior work',
    category: 'Contractor', company: 'BuildRight Interiors', visitorCount: 3, status: 'CHECKED_IN', approvalRequestedAt: new Date(now - 6 * HOUR),
    decisionBy: residents[20], decidedAt: new Date(now - 6 * HOUR + 2 * MIN), approvalExpiresAt: new Date(now - 6 * HOUR + 15 * MIN),
    checkedInAt: new Date(now - 6 * HOUR + 5 * MIN), checkInGateId: serviceGate, gateId: serviceGate, lastGateActorId: onDuty.userId });
  for (let n = 0; n < 5; n++) {
    const start = now - (n + 3) * HOUR;
    await v('completed-' + n, { flatId: flats[n * 7]!._id, fullName: ['Anil Kumar', 'Pooja Sharma', 'Amazon Courier', 'Electrician Ravi', 'Uber Driver'][n],
      mobileNumber: '+91900000060' + n, purpose: 'Completed visit', category: ['Guest', 'Guest', 'Delivery', 'Service Provider', 'Cab'][n],
      ...(n === 2 ? { deliveryCategory: 'E-commerce', company: 'Amazon' } : {}), status: 'CHECKED_OUT', approvalRequestedAt: new Date(start),
      decisionBy: residents[n * 7], decidedAt: new Date(start + 2 * MIN), approvalExpiresAt: new Date(start + 15 * MIN), checkedInAt: new Date(start + 4 * MIN),
      checkInGateId: mainGate, checkedOutAt: new Date(start + 90 * MIN), checkOutGateId: n % 2 ? serviceGate : mainGate, lastGateActorId: onDuty.userId });
  }

  // Expected visitors: resident-issued invitations with QR passes. The QR token is the only secret; the pass holds no personal data.
  const expected: { guest: string; token: string; code: string }[] = [];
  for (const [n, guest] of ['Kavya Rao', 'Dev Banerjee', 'Wedding Caterers'].entries()) {
    const invitationId = await upsert(VisitorInvitation, `invitation:${code}:${n}`, { societyId, flatId: flats[n + 4]!._id, invitedBy: residents[n + 4],
      validFrom: new Date(now - HOUR), expiresAt: new Date(now + 24 * HOUR), status: 'PENDING', guestName: guest, guestCount: n === 2 ? 4 : 1,
      purpose: n === 2 ? 'Event' : 'Visit', category: n === 2 ? 'Event Guest' : 'Guest' });
    const token = 'MEG1.demo-' + createHash('sha256').update(`pass:${code}:${n}`).digest('base64url').slice(0, 32);
    await upsert(VisitorPass, `pass:${code}:${n}`, { societyId, invitationId, tokenDigest: sha256(token), expiresAt: new Date(now + 24 * HOUR),
      maxUses: n === 2 ? 4 : 1, useCount: 0, consumedAt: null, revokedAt: null });
    expected.push({ guest, token, code: entryCodeFor(token) });
  }

  // Daily help assigned to flats.
  const staff = [['Sunita Bai', 'Maid'], ['Lakshmi Amma', 'Cook'], ['Raju Driver', 'Driver'], ['Geeta Nanny', 'Nanny'], ['Vijay Cleaner', 'Cleaner']] as const;
  for (const [n, [name, category]] of staff.entries()) {
    await upsert(DomesticStaff, `staff:${code}:${n}`, { societyId, name, category, status: 'ACTIVE', flatIds: [flats[n]!._id, flats[n + 10]!._id],
      mobileNumber: '+91900000070' + n });
  }
  await upsert(StaffAttendance, `staffatt:${code}:0`, { societyId, staffId: id(`staff:${code}:0`), gateId: serviceGate, inAt: new Date(now - 2 * HOUR),
    guardId: onDuty.guardId, checkedInBy: onDuty.userId, open: true });

  // Resident vehicles and one inside right now.
  const plates = ['GJ01AB1234', 'GJ01CD5678', 'GJ05EF9012', 'GJ18GH3456', 'MH12IJ7890', 'GJ01KL2468'];
  for (const [n, plate] of plates.entries()) await upsert(Vehicle, `vehicle:${code}:${n}`, { societyId, flatId: flats[n * 3]!._id, registrationNumber: plate, status: 'ACTIVE' });
  await upsert(VehicleVisit, `vehiclevisit:${code}:0`, { societyId, vehicleNumber: plates[0], vehicleType: 'Car', residentVehicleId: id(`vehicle:${code}:0`),
    flatId: flats[0]!._id, gateId: mainGate, guardId: onDuty.guardId, createdBy: onDuty.userId, authorization: 'RESIDENT_VEHICLE', approvalStatus: 'APPROVED',
    status: 'INSIDE', entryAt: new Date(now - 30 * MIN), clientRequestId: 'demo-vehicle-0' });

  // Parcels at the gate and incidents.
  await upsert(Parcel, `parcel:${code}:0`, { societyId, flatId: flats[6]!._id, status: 'PENDING', carrier: 'Flipkart', deliveryCategory: 'E-commerce',
    packageCount: 2, gateId: mainGate, guardId: onDuty.guardId, receivedBy: onDuty.userId, description: 'Two boxes' });
  await upsert(SecurityIncident, `incident:${code}:0`, { societyId, reportedBy: guards.mainNight!.userId, guardId: guards.mainNight!.guardId, gateId: mainGate,
    title: 'Unidentified person loitering near Tower C', incidentAt: new Date(now - 10 * HOUR), severity: 'MEDIUM', status: 'RESOLVED',
    details: 'Person left when asked. Supervisor informed.', category: 'SUSPICIOUS_ACTIVITY', location: 'Tower C parking' });
  await upsert(SecurityIncident, `incident:${code}:1`, { societyId, reportedBy: onDuty.userId, guardId: onDuty.guardId, gateId: serviceGate,
    title: 'Service gate boom barrier stuck', incidentAt: new Date(now - HOUR), severity: 'HIGH', status: 'OPEN',
    details: 'Barrier not lifting; manual operation in place.', category: 'EQUIPMENT_FAILURE', location: 'Service Gate' });

  return { societyId, expected };
}

async function seedSilverOak(now: number) {
  const code = 'DEMOSOH';
  const societyId = await upsert(Society, 'society:' + code, { name: 'Silver Oak Heights', societyCode: code, city: 'Pune', state: 'Maharashtra', country: 'IN',
    timezone: 'Asia/Kolkata', status: 'ACTIVE', moduleConfig: { visitors: true, deliveries: true, dailyHelp: true, parking: false } });
  const blockId = await upsert(Block, `block:${code}:T1`, { societyId, blockName: 'Tower 1', blockCode: 'T1', totalFloors: 2, status: 'ACTIVE' });
  const flatIds: Types.ObjectId[] = [];
  for (const number of ['101', '102', '201', '202']) {
    flatIds.push(await upsert(Flat, `flat:${code}:${number}`, { societyId, blockId, flatNumber: number, floorNumber: Number(number[0]), status: 'ACTIVE' }));
  }
  const gate = await upsert(Gate, `gate:${code}:main`, { societyId, name: 'Main Gate', direction: 'BOTH', status: 'ACTIVE', gateType: 'MAIN' });
  const adminId = await user('soh-admin', DEMO_NUMBERS.secondAdmin, 'Silver Oak Admin');
  await upsert(AdminGrant, `grant:${code}:admin`, { userId: adminId, societyId, role: 'SOCIETY_ADMIN', status: 'APPROVED' });
  const residentId = await user('soh-res-0', DEMO_NUMBERS.secondResident, 'Nikhil Kulkarni');
  await upsert(SocietyMembership, `membership:${code}:0`, { userId: residentId, societyId, flatId: flatIds[0], residentType: 'OWNER', role: 'RESIDENT_OWNER',
    status: 'APPROVED', approvedAt: new Date(now - 10 * 24 * HOUR) });
  const guardUser = await user('soh-guard', DEMO_NUMBERS.secondGuard, 'Ganesh Pawar');
  const guardId = await upsert(SecurityGuard, `guard:${code}:0`, { societyId, userId: guardUser, status: 'ACTIVE', agencyName: 'Shield Demo Security' });
  await upsert(GuardAssignment, `assignment:${code}:0`, { societyId, guardId, userId: guardUser, authorizedGateIds: [gate], primaryGateId: gate,
    assignmentType: 'PERMANENT', effectiveFrom: new Date(now - 30 * 24 * HOUR), status: 'ACTIVE', source: 'ADMIN' });
  const midnight = istMidnight(now).getTime();
  await upsert(GuardShift, `shift:${code}:0:${new Date(midnight + IST_OFFSET).toISOString().slice(0, 10)}`, { societyId, guardId, gateId: gate,
    startsAt: new Date(midnight), endsAt: new Date(midnight + 24 * HOUR), status: 'SCHEDULED', name: 'All day' });
  await upsert(Visitor, `visitor:${code}:pending`, { societyId, flatId: flatIds[0], gateId: gate, guardId, createdBy: guardUser, source: 'GATE',
    fullName: 'Isolation Test Visitor', purpose: 'Visit', category: 'Guest', status: 'PENDING', visitorCount: 1, approvalRequestCount: 1,
    approvalRequestedAt: new Date(now - MIN), approvalExpiresAt: new Date(now + 14 * MIN) });
  return { societyId };
}

/** Deletes every record that belongs to the demo societies (and their synthetic users' guard data). */
async function resetDemo() {
  const societies = await Society.find({ societyCode: { $in: DEMO_SOCIETY_CODES } }).select('_id').lean();
  const societyIds = societies.map(row => row._id);
  if (!societyIds.length) return { societies: 0 };
  const scoped = [Block, Floor, Flat, Gate, SocietyMembership, SocietySettings, AdminGrant, SecurityGuard, GuardShift, GuardAssignment, GuardAttendance, Visitor, VisitorInvitation,
    VisitorPass, Parcel, Vehicle, DomesticStaff, StaffAttendance, SecurityIncident, Notification, AuditLog, ShiftHandover, SyncRecord, VehicleVisit, Upload, GuardDevice];
  for (const model of scoped) await (model as mongoose.Model<unknown>).deleteMany({ societyId: { $in: societyIds } });
  const numbers = [DEMO_NUMBERS.admin, DEMO_NUMBERS.secondAdmin, ...Object.values(DEMO_NUMBERS.guards), DEMO_NUMBERS.secondGuard, DEMO_NUMBERS.secondResident,
    ...Array.from({ length: 40 }, (_, n) => DEMO_NUMBERS.resident(n)), ...Array.from({ length: 4 }, (_, n) => DEMO_NUMBERS.pendingResident(n))];
  const users = await User.find({ mobileNumber: { $in: numbers } }).select('_id').lean();
  const userIds = users.map(row => row._id);
  await Promise.all([Session.deleteMany({ userId: { $in: userIds } }), DeviceToken.deleteMany({ userId: { $in: userIds } }),
    GuardPreference.deleteMany({ userId: { $in: userIds } }), OtpChallenge.deleteMany({ mobileNumber: { $in: numbers } }),
    Notification.deleteMany({ userId: { $in: userIds } }), User.deleteMany({ _id: { $in: userIds } })]);
  await Society.deleteMany({ _id: { $in: societyIds } });
  return { societies: societyIds.length, users: userIds.length };
}

async function main() {
  const env = loadEnv();
  if (env.NODE_ENV === 'production' || process.env.VERCEL) throw new Error('Refusing to run demo seed/reset in production');
  await mongoose.connect(env.MONGODB_URI, mongoClientOptions({ dbName: env.MONGODB_DB_NAME, autoIndex: false }));
  assertSafe(env);
  await ensureIndexes();
  if (process.argv.includes('--reset')) process.stdout.write(`Reset: ${JSON.stringify(await resetDemo())}\n`);
  const now = Date.now();
  const gvr = await seedGreenValley(now);
  await seedSilverOak(now);
  const lines = [
    'Demo data ready: Green Valley Residency (DEMOGVR, 60 flats) and Silver Oak Heights (DEMOSOH).',
    'Synthetic sign-in numbers (put them in DEMO_OTP_ALLOWLIST; demo OTP works only when DEMO_MODE=1 and DEMO_OTP_ENABLED=1, never in production):',
    `  Green Valley guards: Main day ${DEMO_NUMBERS.guards.mainDay}, Main night ${DEMO_NUMBERS.guards.mainNight}, Service day ${DEMO_NUMBERS.guards.serviceDay}, Service night ${DEMO_NUMBERS.guards.serviceNight}`,
    `  Deactivated guard (sign-in refused): ${DEMO_NUMBERS.guards.inactive}`,
    `  Silver Oak guard (isolation tests): ${DEMO_NUMBERS.secondGuard}`,
    `  Society admin: ${DEMO_NUMBERS.admin}; residents ${DEMO_NUMBERS.resident(0)}..${DEMO_NUMBERS.resident(39)}`,
    'Expected visitors (QR token / manual entry code):',
    ...gvr.expected.map(row => `  ${row.guest}: ${row.token}  /  ${row.code}`),
  ];
  process.stdout.write(lines.join('\n') + '\n');
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch(async error => { process.stderr.write(String((error as Error).message) + '\n'); await mongoose.disconnect(); process.exitCode = 1; });
}

export { resetDemo, seedGreenValley, seedSilverOak, assertSafe };
