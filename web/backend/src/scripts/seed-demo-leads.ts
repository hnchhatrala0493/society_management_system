/**
 * Seeds fictional demo requests for local testing of the Super Admin Demo Requests screen.
 * Every record uses reserved example.test addresses and 90000 000xx numbers, and is tagged
 * utm_source=seed so it can be removed with `--cleanup`. Refuses to run in production.
 *
 *   npm run seed:demo-leads            # insert 30 fictional leads (idempotent)
 *   npm run seed:demo-leads -- --cleanup
 */
import mongoose from 'mongoose';
import { loadPortalConfig } from '../config';
import { connectDatabase } from '../database';
import { DemoRequest, leadStatuses, dedupeKey } from '../demo-requests';

const societies = ['Green Valley Residency', 'Silver Oak Apartments', 'Lakeview Towers', 'Palm Grove Society', 'Sunrise Heights',
  'Maple Court', 'Riverside Enclave', 'Harmony Homes', 'Orchid Park', 'Skyline Residency'];
const cities: [string, string][] = [['Surat', 'Gujarat'], ['Ahmedabad', 'Gujarat'], ['Pune', 'Maharashtra'], ['Bengaluru', 'Karnataka'], ['Hyderabad', 'Telangana']];
const designations = ['Society committee member', 'Society administrator', 'Property manager', 'Builder or developer'];
const modules = ['Visitor Management', 'Society Notices', 'Maintenance Billing', 'Amenity Booking', 'AI Assistant'];

async function main() {
  const config = loadPortalConfig(process.env);
  if (config.NODE_ENV === 'production') throw new Error('Refusing to seed demo leads in production');
  await connectDatabase(config.MONGODB_URI);
  await DemoRequest.createIndexes();
  if (process.argv.includes('--cleanup')) {
    const { deletedCount } = await DemoRequest.deleteMany({ 'source.utm_source': 'seed', email: /@example\.test$/ });
    process.stdout.write(`Removed ${deletedCount} seeded demo requests\n`);
    return;
  }
  let created = 0;
  for (let index = 0; index < 30; index++) {
    const organizationName = societies[index % societies.length]! + (index >= societies.length ? ' Phase ' + (Math.floor(index / societies.length) + 1) : '');
    const [city, state] = cities[index % cities.length]!;
    const email = `lead${String(index + 1).padStart(2, '0')}@example.test`;
    const status = leadStatuses[index % leadStatuses.length]!;
    const createdAt = new Date(Date.now() - index * 2.5 * 86_400_000);
    const submissionId = `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
    const result = await DemoRequest.updateOne({ submissionId }, { $setOnInsert: {
      submissionId, referenceNumber: 'MYE-SEED' + String(index + 1).padStart(8, '0'), dedupeKey: dedupeKey(email, organizationName),
      fullName: `Fictional Contact ${index + 1}`, email, phone: '+91 90000 000' + String(index + 10).slice(-2),
      designation: designations[index % designations.length], organizationName, organizationType: 'Residential Societies', city, state,
      totalFlats: 40 + index * 12, interestedModules: modules.slice(0, 1 + (index % modules.length)),
      ...(index % 3 === 0 ? { preferredDate: new Date(Date.now() + (index + 2) * 86_400_000).toISOString().slice(0, 10), preferredTime: '11:00' } : {}),
      requirements: index % 2 ? 'Interested in visitor approvals and maintenance billing.' : undefined, consent: true,
      source: { utm_source: 'seed', utm_campaign: 'local-testing' }, status,
      ...(status === 'DEMO_SCHEDULED' ? { followUpDate: new Date(Date.now() + (index + 1) * 86_400_000) } : {}),
      emailDelivery: { team: { status: 'SKIPPED', at: createdAt }, requester: { status: 'SKIPPED', at: createdAt } },
      createdAt, updatedAt: createdAt,
    } }, { upsert: true, timestamps: false });
    created += result.upsertedCount;
  }
  process.stdout.write(`Seeded ${created} fictional demo requests (${30 - created} already present)\n`);
}

main().catch(error => { process.stderr.write((error as Error).message + '\n'); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
