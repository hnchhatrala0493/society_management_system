/*
 * Service category maintenance. Connects to MONGODB_URI (loaded from .env by the npm script).
 *   npm run service-categories -- list
 *   npm run service-categories -- seed
 *   npm run service-categories -- add --name "Tailor" --slug tailor [--icon other-services] [--description "..."] [--order 125]
 *   npm run service-categories -- activate|deactivate --slug tailor
 */
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { prepareSocietyServices, ServiceCategory } from './models.js';

async function main() {
  const { positionals: [command], values } = parseArgs({ allowPositionals: true, options: {
    name: { type: 'string' }, slug: { type: 'string' }, icon: { type: 'string' }, description: { type: 'string' }, order: { type: 'string' } } });
  if (!['list', 'seed', 'add', 'activate', 'deactivate'].includes(command ?? '')) throw new Error('Use list, seed, add, activate or deactivate');
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000, autoIndex: false });
  try {
    if (command === 'seed') console.log('Categories added: ' + await prepareSocietyServices());
    if (command === 'add') await new ServiceCategory({ name: values.name, slug: values.slug, icon: values.icon, description: values.description,
      displayOrder: values.order === undefined ? undefined : Number(values.order) }).save();
    if (command === 'activate' || command === 'deactivate') {
      const result = await ServiceCategory.updateOne({ slug: values.slug ?? '' }, { $set: { isActive: command === 'activate' } });
      if (!result.matchedCount) throw new Error('No category has that slug');
    }
    for (const row of await ServiceCategory.find().sort({ displayOrder: 1 }).lean()) console.log([row.isActive ? 'active  ' : 'inactive', row.slug, row.name].join('  '));
  } finally { await mongoose.disconnect(); }
}

void main().catch(error => {
  console.error(error instanceof Error ? error.message.replace(/mongodb(\+srv)?:\/\/\S+/g, 'mongodb://…') : 'Failed');
  process.exitCode = 1;
});
