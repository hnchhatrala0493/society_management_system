import mongoose from 'mongoose';
import { Session, User } from './auth/models.js';
import { CredentialCode, DeviceCredential } from './credentials/models.js';

/**
 * Credential sign-in migration (password, username, trusted-device MPIN).
 *   --report   read-only counts; changes nothing
 *   --prepare  idempotent: builds the new indexes and marks accounts without a password as needing first-time setup.
 * It never creates, assigns or resets a password or MPIN, never deletes users, and leaves the OTP routes in place.
 * Re-running --prepare changes nothing further.
 */
async function report() {
  const [users, configured, pending, usernames, devices, mpinDevices, openCodes] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ passwordConfigured: true }),
    User.countDocuments({ passwordConfigured: { $ne: true } }),
    User.countDocuments({ normalizedUsername: { $type: 'string' } }),
    DeviceCredential.countDocuments({ status: 'ACTIVE' }),
    DeviceCredential.countDocuments({ status: 'ACTIVE', mpinEnabled: true }),
    CredentialCode.countDocuments({ usedAt: { $exists: false }, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } }),
  ]);
  return { users, passwordConfigured: configured, setupRequired: pending, usernames, trustedDevices: devices, mpinDevices, openCodes };
}

async function prepare() {
  // A duplicate normalized username would make the partial unique index fail half-way: stop before any write.
  const duplicates = await User.aggregate([
    { $match: { normalizedUsername: { $type: 'string' } } },
    { $group: { _id: '$normalizedUsername', count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $limit: 1 },
  ]);
  if (duplicates.length) throw new Error('Two accounts share a username. Rename one before retrying.');
  await Promise.all([User.createIndexes(), Session.createIndexes(), DeviceCredential.createIndexes(), CredentialCode.createIndexes()]);
  const marked = await User.updateMany({ passwordConfigured: { $ne: true }, credentialSetupRequired: { $exists: false } },
    { $set: { credentialSetupRequired: true } });
  return { markedSetupRequired: marked.modifiedCount, ...await report() };
}

async function main() {
  const args = process.argv.slice(2).join(' ');
  if (!['--report', '--prepare'].includes(args)) throw new Error('Use --report or --prepare');
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required');
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false });
    const result = args === '--prepare' ? await prepare() : await report();
    console.log(JSON.stringify({ event: 'auth.credential-migration', operation: args, ...result }));
  } finally {
    await mongoose.disconnect();
  }
}

void main().catch(error => {
  const message = error instanceof Error ? error.message : '';
  const safe = ['Use --report', 'MONGODB_URI is required', 'Two accounts share'].some(prefix => message.startsWith(prefix));
  console.error(safe ? message : 'Credential migration failed. Check the database and index permissions.');
  process.exitCode = 1;
});
