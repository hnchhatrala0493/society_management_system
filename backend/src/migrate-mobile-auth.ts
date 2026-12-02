import mongoose from 'mongoose';
import { prepareMobileSchema, purgeLegacySecrets } from './mobile-migration.js';

async function main() {
  const args = process.argv.slice(2).join(' ');
  if (!['--prepare', '--purge-legacy-fields --otp-verified'].includes(args)) {
    throw new Error('Use --prepare or --purge-legacy-fields --otp-verified');
  }
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required');
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false });
    const affected = args === '--prepare' ? await prepareMobileSchema() : await purgeLegacySecrets();
    console.log(JSON.stringify({ event: 'auth.mobile-migration', operation: args, affected }));
  } finally {
    await mongoose.disconnect();
  }
}

void main().catch(error => {
  const message = error instanceof Error ? error.message : '';
  const safe = ['Use --prepare', 'MONGODB_URI is required', 'A legacy account', 'Multiple accounts', 'Verify a migrated account', 'User data requires']
    .some(prefix => message.startsWith(prefix));
  console.error(safe ? message : 'Mobile auth migration failed. Check the database and index permissions.');
  process.exitCode = 1;
});
