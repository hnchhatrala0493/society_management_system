/**
 * Seeds a self-contained demo society for local Guard App testing:
 * a guard account, gate, today's shift, flats with approved residents, a
 * domestic staff member and a QR pass. Refuses to run in production.
 *
 *   SEED_GUARD_MOBILE=+919876543210 npm run seed:dev
 */
import mongoose, { Types } from 'mongoose';
import { loadEnv } from '../config/env';
import { ensureIndexes, mongoClientOptions } from '../config/database';
import {
  Block, DomesticStaff, Flat, Gate, GuardAssignment, GuardShift, SecurityGuard, Society, SocietyMembership, User, Vehicle, VisitorInvitation, VisitorPass,
} from '../models/shared';
import { randomToken, sha256 } from '../utils/crypto';

async function main() {
  const env = loadEnv();
  if (env.NODE_ENV === 'production' || process.env.VERCEL) throw new Error('Refusing to seed in production');
  const guardMobile = process.env.SEED_GUARD_MOBILE ?? '+919876500001';
  if (!/^\+[1-9]\d{7,14}$/.test(guardMobile)) throw new Error('SEED_GUARD_MOBILE must be E.164');
  await mongoose.connect(env.MONGODB_URI, mongoClientOptions({ dbName: env.MONGODB_DB_NAME, autoIndex: false }));
  await ensureIndexes();
  const code = 'GUARDDEMO';
  const society = await Society.findOneAndUpdate({ societyCode: code }, { $setOnInsert: { name: 'Guard Demo Society', societyCode: code, status: 'ACTIVE',
    timezone: 'Asia/Kolkata', country: 'IN', moduleConfig: { visitors: true, deliveries: true, dailyHelp: true, parking: true } } }, { upsert: true, returnDocument: 'after' });
  const societyId = society!._id;
  const block = await Block.findOneAndUpdate({ societyId, blockCode: 'A' }, { $setOnInsert: { societyId, blockCode: 'A', blockName: 'Tower A', totalFloors: 10, status: 'ACTIVE' } },
    { upsert: true, returnDocument: 'after' });
  const gate = await Gate.findOneAndUpdate({ societyId, name: 'Main Gate' }, { $setOnInsert: { societyId, name: 'Main Gate', direction: 'BOTH', status: 'ACTIVE' } },
    { upsert: true, returnDocument: 'after' });
  const user = await User.findOneAndUpdate({ mobileNumber: guardMobile }, { $setOnInsert: { mobileNumber: guardMobile, countryCode: '+91', fullName: 'Demo Guard',
    profileCompleted: true, status: 'active', authVersion: 0 } }, { upsert: true, returnDocument: 'after' });
  const guard = await SecurityGuard.findOneAndUpdate({ societyId, userId: user!._id }, { $set: { status: 'ACTIVE', agencyName: 'Demo Security Agency' } },
    { upsert: true, returnDocument: 'after' });
  const now = new Date();
  await GuardAssignment.updateOne({ societyId, guardId: guard!._id, source: 'ADMIN' }, { $setOnInsert: { societyId, guardId: guard!._id, userId: user!._id,
    authorizedGateIds: [gate!._id], primaryGateId: gate!._id, assignmentType: 'PERMANENT', effectiveFrom: now, status: 'ACTIVE', source: 'ADMIN' } }, { upsert: true });
  await GuardShift.updateOne({ societyId, guardId: guard!._id, startsAt: { $lte: now }, endsAt: { $gt: now }, status: 'SCHEDULED' },
    { $setOnInsert: { societyId, guardId: guard!._id, gateId: gate!._id, startsAt: new Date(now.getTime() - 3_600_000), endsAt: new Date(now.getTime() + 11 * 3_600_000), status: 'SCHEDULED', name: 'Day shift' } },
    { upsert: true });
  const flats = [];
  for (const [index, number] of ['101', '102', '201'].entries()) {
    const flat = await Flat.findOneAndUpdate({ societyId, blockId: block!._id, flatNumber: number }, { $setOnInsert: { societyId, blockId: block!._id, flatNumber: number,
      floorNumber: Number(number[0]), status: 'ACTIVE' } }, { upsert: true, returnDocument: 'after' });
    flats.push(flat!);
    const mobile = '+9198765100' + String(index + 10);
    const resident = await User.findOneAndUpdate({ mobileNumber: mobile }, { $setOnInsert: { mobileNumber: mobile, countryCode: '+91', fullName: `Resident ${number}`,
      profileCompleted: true, status: 'active', authVersion: 0 } }, { upsert: true, returnDocument: 'after' });
    await SocietyMembership.updateOne({ userId: resident!._id, societyId, flatId: flat!._id }, { $setOnInsert: { userId: resident!._id, societyId, flatId: flat!._id,
      residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: now } }, { upsert: true });
  }
  await Vehicle.updateOne({ societyId, registrationNumber: 'GJ01AB1234' }, { $setOnInsert: { societyId, flatId: flats[0]!._id, registrationNumber: 'GJ01AB1234', status: 'ACTIVE' } }, { upsert: true });
  await DomesticStaff.updateOne({ societyId, name: 'Sunita Demo' }, { $setOnInsert: { societyId, name: 'Sunita Demo', category: 'Maid', status: 'ACTIVE', flatIds: [flats[0]!._id, flats[1]!._id] } }, { upsert: true });
  const resident = await SocietyMembership.findOne({ societyId, flatId: flats[0]!._id, status: 'APPROVED' }).lean();
  const invitation = await VisitorInvitation.create({ societyId, flatId: flats[0]!._id, invitedBy: resident!.userId, validFrom: new Date(now.getTime() - 60_000),
    expiresAt: new Date(now.getTime() + 86_400_000), status: 'PENDING', guestName: 'Demo Pass Guest', guestCount: 1, purpose: 'Dinner', category: 'Guest' });
  const token = 'MEG1.' + randomToken(32);
  await VisitorPass.create({ _id: new Types.ObjectId(), societyId, invitationId: invitation._id, tokenDigest: sha256(token), expiresAt: invitation.expiresAt, maxUses: 1, useCount: 0 });
  process.stdout.write(`Seeded society ${code}. Guard mobile: ${guardMobile}\nDemo QR pass token (single use, 24h): ${token}\n`);
  await mongoose.disconnect();
}

main().catch(async error => { process.stderr.write(String((error as Error).message) + '\n'); await mongoose.disconnect(); process.exitCode = 1; });
