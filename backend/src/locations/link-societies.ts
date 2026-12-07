/*
 * Migration: link existing societies to the location master.
 *
 *   npm run locations:link-societies            report only (default, writes nothing)
 *   npm run locations:link-societies -- --apply  store the links
 *
 * A society is linked only when its country code, state name and city name each match exactly one active master
 * record (case, accents and punctuation ignored), and its postal code, when it has one, passes the same checks as
 * the Admin Portal (resolveSocietyLocation). Already linked societies are left alone. Everything else is listed
 * with the reason, for an administrator to fix in the Admin Portal (Location Master → Societies).
 * The existing text fields are kept; linking only adds the references and aligns the spelling.
 */
import { isEntryPoint } from './entry.js';
import { parseArgs } from 'node:util';
import mongoose, { type Types } from 'mongoose';
import { HttpError } from '../http.js';
import { Society } from '../resident/models.js';
import { City, Country, fold, State } from './models.js';
import { resolveSocietyLocation } from './service.js';

type Row = {
  _id: Types.ObjectId; name: string; status: string; country?: string | null; state?: string | null; city?: string | null; postalCode?: string | null;
  addressDetails?: { country?: string | null; state?: string | null; city?: string | null; postalCode?: string | null } | null;
};

export async function linkSocieties(apply: boolean) {
  const rows = await Society.find({ cityId: { $exists: false }, status: { $ne: 'ARCHIVED' } })
    .select('name status country state city postalCode addressDetails').lean<Row[]>();
  const results: { id: string; name: string; outcome: 'LINKED' | 'WOULD_LINK' | 'SKIPPED'; reason?: string }[] = [];
  for (const row of rows) {
    const country = (row.country ?? row.addressDetails?.country ?? '').toUpperCase();
    const stateName = row.state ?? row.addressDetails?.state ?? '', cityName = row.city ?? row.addressDetails?.city ?? '';
    const postalCode = (row.postalCode ?? row.addressDetails?.postalCode ?? '').trim() || undefined;
    const skip = (reason: string) => results.push({ id: String(row._id), name: row.name, outcome: 'SKIPPED', reason });
    if (!country || !fold(stateName) || !fold(cityName)) { skip('Country, state or city missing'); continue; }
    const countryRow = await Country.findOne({ iso2: country, isActive: true }).select('_id').lean();
    if (!countryRow) { skip('Country ' + country + ' is not in the master'); continue; }
    const states = await State.find({ countryId: countryRow._id, normalizedName: fold(stateName), isActive: true }).select('_id').lean();
    if (states.length !== 1) { skip('State "' + stateName + '" is not in the master'); continue; }
    const cities = await City.find({ stateId: states[0]!._id, normalizedName: fold(cityName), isActive: true }).select('_id').lean();
    if (cities.length !== 1) { skip('City "' + cityName + '" is not in the master'); continue; }
    try {
      const resolved = await resolveSocietyLocation({ countryId: String(countryRow._id), stateId: String(states[0]!._id), cityId: String(cities[0]!._id), postalCode });
      if (apply) {
        const { country: _country, state: _state, city: _city, postalCode: _postal, ...links } = resolved.set as Record<string, unknown>;
        void _country; void _state; void _city; void _postal;
        // Only the references are added here; the stored text is kept exactly as it was.
        const references = Object.fromEntries(Object.entries(links).filter(([key]) => key.endsWith('Id')));
        await Society.updateOne({ _id: row._id, cityId: { $exists: false } }, { $set: references });
      }
      results.push({ id: String(row._id), name: row.name, outcome: apply ? 'LINKED' : 'WOULD_LINK' });
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      skip(error.message);
    }
  }
  return { apply, checked: rows.length, linked: results.filter(row => row.outcome !== 'SKIPPED').length, results };
}

if (isEntryPoint(import.meta.url)) {
  const { values } = parseArgs({ options: { apply: { type: 'boolean' } } });
  const uri = process.env.MONGODB_URI;
  if (!uri) { process.stderr.write('MONGODB_URI is not set\n'); process.exit(1); }
  mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })
    .then(() => linkSocieties(Boolean(values.apply)))
    .then(result => process.stdout.write(JSON.stringify(result, null, 2) + '\n'))
    .catch(error => { process.stderr.write((error instanceof Error ? error.message : 'Migration failed') + '\n'); process.exitCode = 1; })
    .finally(() => mongoose.disconnect());
}
