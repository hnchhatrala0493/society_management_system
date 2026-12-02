import mongoose from 'mongoose';
import { connectDatabase } from '../database';
import { seedRoleRegistry } from '../role-registry';
import { seedSocietyRoleBaselines } from '../society-role-policy';

async function run() {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--dry-run') || !process.env.MONGODB_URI) {
    throw new Error('Set MONGODB_URI and pass --dry-run to preview the migration.');
  }
  const dryRun = args.includes('--dry-run');
  if (dryRun) mongoose.set('autoCreate', false);
  await connectDatabase(process.env.MONGODB_URI);
  try {
    const registry = await seedRoleRegistry(dryRun);
    const societies = await seedSocietyRoleBaselines(dryRun);
    console.log(JSON.stringify({ dryRun, ...registry, societies }));
  } finally {
    await mongoose.disconnect();
  }
}

void run().catch(() => {
  console.error('Portal role registry migration failed. Check MongoDB connectivity and indexes.');
  process.exitCode = 1;
});
