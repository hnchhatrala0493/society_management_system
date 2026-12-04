/**
 * Backfills independent guard assignments from existing guard shifts. Never deletes or rewrites shift times.
 *
 *   npm run migrate:assignments              # dry run: prints what would change
 *   npm run migrate:assignments -- --apply   # writes
 *
 * For every SecurityGuard that has NO GuardAssignment document yet:
 *   - creates one PERMANENT assignment (source MIGRATION) authorizing the gates of the guard's own
 *     non-cancelled shifts in the same society; the primary gate is the gate with the most shifts;
 *     effectiveFrom = the earliest such shift (or the guard record's creation time);
 *     status ACTIVE for ACTIVE guards, ENDED (effectiveUntil = now) for INACTIVE guards.
 *   - guards without any shift get no assignment and are listed: a Society Admin must assign gates.
 * Then links every shift without an assignmentId to the guard's assignment when the shift's gate is authorized
 * (shifts at unauthorized gates are only reported).
 *
 * Re-running is safe: guards that already have an assignment and shifts that already have an assignmentId are skipped.
 */
import mongoose, { Types } from 'mongoose';
import { loadEnv } from '../config/env';
import { ensureIndexes, mongoClientOptions } from '../config/database';
import { GuardAssignment, GuardShift, SecurityGuard } from '../models/shared';

export async function migrateGuardAssignments(options: { apply: boolean; now?: Date; log?: (line: string) => void }) {
  const now = options.now ?? new Date();
  const log = options.log ?? (() => undefined);
  const report = { guards: 0, alreadyAssigned: 0, created: 0, withoutShifts: [] as string[], shiftsLinked: 0, shiftsAtUnauthorizedGates: [] as string[] };
  const assigned = new Set((await GuardAssignment.distinct('guardId')).map(String));
  for await (const guard of SecurityGuard.find().select('_id societyId userId status createdAt').lean().cursor()) {
    report.guards++;
    if (assigned.has(String(guard._id))) { report.alreadyAssigned++; continue; }
    const usage = await GuardShift.aggregate<{ _id: Types.ObjectId; shifts: number; first: Date }>([
      { $match: { guardId: guard._id, societyId: guard.societyId, status: { $ne: 'CANCELLED' } } },
      { $group: { _id: '$gateId', shifts: { $sum: 1 }, first: { $min: '$startsAt' } } }, { $sort: { shifts: -1, _id: 1 } },
    ]);
    if (!usage.length) { report.withoutShifts.push(String(guard._id)); continue; }
    const doc = {
      societyId: guard.societyId, guardId: guard._id, userId: guard.userId, authorizedGateIds: usage.map(row => row._id), primaryGateId: usage[0]!._id,
      assignmentType: 'PERMANENT', effectiveFrom: new Date(Math.min(...usage.map(row => row.first.getTime()), (guard as { createdAt?: Date }).createdAt?.getTime() ?? Infinity)),
      ...(guard.status === 'ACTIVE' ? { status: 'ACTIVE' } : { status: 'ENDED', effectiveUntil: now }), source: 'MIGRATION',
      notes: 'Created from existing guard shifts',
    };
    log(`${options.apply ? 'create' : 'would create'} assignment guard=${guard._id} gates=${usage.length} status=${doc.status}`);
    if (options.apply) {
      // Upsert keyed on the guard and source so a concurrent or repeated run cannot create a duplicate.
      await GuardAssignment.updateOne({ guardId: guard._id, source: 'MIGRATION' }, { $setOnInsert: doc }, { upsert: true });
    }
    report.created++;
  }

  const assignments = options.apply ? await GuardAssignment.find().select('guardId authorizedGateIds status effectiveFrom').sort({ effectiveFrom: 1 }).lean() : [];
  for await (const shift of GuardShift.find({ assignmentId: { $exists: false } }).select('_id guardId gateId').lean().cursor()) {
    if (!options.apply) { report.shiftsLinked++; continue; }
    const match = assignments.find(row => row.guardId.equals(shift.guardId) && row.authorizedGateIds.some(gate => gate.equals(shift.gateId)));
    if (!match) { report.shiftsAtUnauthorizedGates.push(String(shift._id)); continue; }
    const result = await GuardShift.updateOne({ _id: shift._id, assignmentId: { $exists: false } }, { $set: { assignmentId: match._id } });
    report.shiftsLinked += result.modifiedCount;
  }
  return report;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const env = loadEnv();
  await mongoose.connect(env.MONGODB_URI, mongoClientOptions({ dbName: env.MONGODB_DB_NAME, autoIndex: false }));
  if (apply) await ensureIndexes();
  const report = await migrateGuardAssignments({ apply, log: line => console.log(line) });
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...report, withoutShifts: report.withoutShifts.length, guardsNeedingAdminAssignment: report.withoutShifts,
    shiftsAtUnauthorizedGates: report.shiftsAtUnauthorizedGates }, null, 2));
  if (!apply) console.log('Dry run only. Re-run with --apply to write. Nothing is ever deleted.');
  await mongoose.disconnect();
}

if (require.main === module) main().catch(async error => { console.error(error instanceof Error ? error.message : error); await mongoose.disconnect(); process.exit(1); });
