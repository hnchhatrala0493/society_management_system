import mongoose from 'mongoose';
import { inventory, validateInventory } from './inventory';
import { registerPreparedModels } from './schemas';
import { referenceSeeds, seedOperation, testTarget, writeAuthorized } from './policy';

const commands = new Set(['inventory', 'validate', 'init:dry-run', 'init', 'migrate:status', 'migrate:dry-run',
  'migrate', 'seed:dry-run', 'seed', 'indexes:check']);
const history = 'databasemigrations';
const lock = '__database_plan_lock__';
const revision = '20261202-v1';
const version = (collection: string) => revision + ':' + collection;

async function main() {
  const command = process.argv[2] ?? '';
  if (!commands.has(command)) throw new Error('Unknown database plan command');
  if (command === 'inventory') { console.log(JSON.stringify(inventory(), null, 2)); return; }
  if (command === 'validate') { console.log(JSON.stringify(validateInventory())); return; }
  if (command === 'seed:dry-run') { console.log(JSON.stringify(referenceSeeds)); return; }
  const target = testTarget(process.env);
  const write = ['init', 'migrate', 'seed'].includes(command);
  if (write) writeAuthorized(process.env, target.database);
  const rows = inventory();
  const requested = new Set((process.env.DB_PLAN_COLLECTIONS ?? '').split(',').map(value => value.trim()).filter(Boolean));
  for (const name of requested) {
    if (name === history || !rows.some(row => row.collection === name && row.status === 'prepared')) throw new Error('Selection must contain prepared business collections only');
  }
  if (['init', 'migrate'].includes(command) && !requested.size) throw new Error('Select the approved prepared collections explicitly');
  const connection = mongoose.createConnection();
  try {
    await connection.openUri(target.uri, { dbName: target.database, directConnection: true, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 4000, maxPoolSize: 3 });
    const db = connection.db;
    if (!db || db.databaseName !== target.database) throw new Error('Test database identity mismatch');
    const names = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name));
    const migrations = db.collection<{ _id: string; appliedAt: Date; collectionName: string }>(history);
    const recorded = names.has(history) ? await migrations.find({ _id: { $ne: lock, $not: /^pending:/ } }).project({ _id: 1 }).toArray() : [];
    const applied = new Set(recorded.map(row => row._id));
    const selected = rows.filter(row => requested.has(row.collection));
    if (!write) {
      if (command === 'indexes:check') {
        console.log(JSON.stringify(await Promise.all(rows.map(async row => ({
          collection: row.collection, exists: names.has(row.collection),
          declared: row.indexes, observed: names.has(row.collection) ? await db.collection(row.collection).listIndexes().toArray() : [],
        }))), null, 2));
      } else {
        console.log(JSON.stringify({ database: target.database, existingCollections: [...names].sort(), locked: names.has(history) && Boolean(await migrations.findOne({ _id: lock })),
          selected: selected.map(row => ({ collection: row.collection, exists: names.has(row.collection),
            applied: applied.has(version(row.collection)), indexes: row.indexes })), migrations: [...applied] }, null, 2));
      }
      return;
    }
    if (command === 'seed' && (!names.has('referencecategories') || !applied.has(version('referencecategories')))) {
      throw new Error('Initialize referencecategories before seeding');
    }
    if (!names.has(history)) {
      try { await db.createCollection(history); }
      catch (error) { if (!(error && typeof error === 'object' && 'code' in error && error.code === 48)) throw error; }
    }
    try { await migrations.insertOne({ _id: lock, appliedAt: new Date(), collectionName: history }); }
    catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 11000) throw new Error('Database plan is locked', { cause: error });
      throw error;
    }
    try {
      if (command === 'seed') {
        const result = await db.collection('referencecategories').bulkWrite(referenceSeeds.map(row => seedOperation(row, new Date())));
        console.log(JSON.stringify({ inserted: result.upsertedCount, matched: result.matchedCount }));
        return;
      }
      const models = registerPreparedModels(connection);
      for (const row of selected) {
        if (await migrations.findOne({ _id: version(row.collection) })) {
          if (!await db.listCollections({ name: row.collection }, { nameOnly: true }).hasNext()) {
            throw new Error('Migration history differs from the observed collection');
          }
          continue;
        }
        const collection = db.collection(row.collection);
        const existing = await db.listCollections({ name: row.collection }, { nameOnly: true }).hasNext();
        if (existing && !await migrations.findOne({ _id: 'pending:' + version(row.collection) })) {
          throw new Error('Refusing to adopt untracked existing collection: ' + row.collection);
        }
        if (!existing) {
          await migrations.updateOne({ _id: 'pending:' + version(row.collection) },
            { $setOnInsert: { appliedAt: new Date(), collectionName: row.collection } }, { upsert: true });
          await db.createCollection(row.collection);
        }
        // Pending collections were created by the plan. Refuse indexing if someone wrote records before completion.
        if (await collection.findOne({}, { projection: { _id: 1 } })) {
          throw new Error('Pending collection is nonempty; inspect duplicates before creating unique indexes: ' + row.collection);
        }
        const model = models.find(candidate => candidate.collection.name === row.collection);
        if (!model) throw new Error('No model for selected collection');
        await model.createIndexes();
        await migrations.updateOne({ _id: version(row.collection) },
          { $setOnInsert: { appliedAt: new Date(), collectionName: row.collection } }, { upsert: true });
        await migrations.deleteOne({ _id: 'pending:' + version(row.collection) });
        console.log(JSON.stringify({ prepared: row.collection, indexes: row.indexes.length }));
      }
    } finally {
      await migrations.deleteOne({ _id: lock });
    }
  } finally {
    await connection.close();
  }
}
void main().catch(error => {
  // Driver errors may contain connection strings or document values.
  const safe = ['Unknown database plan command', 'TEST_MONGODB_URI is required', 'Database plan is locked',
    'Use an explicitly selected isolated local test database', 'Invalid test connection format', 'Use a dedicated loopback MongoDB endpoint and explicit test database',
    'Write requires DB_PLAN_CONFIRM to match DB_PLAN_NAME', 'Test database identity mismatch', 'Selection must contain prepared business collections only',
    'Select the approved prepared collections explicitly', 'Initialize referencecategories before seeding'];
  console.error(error instanceof Error && safe.includes(error.message) ? error.message : 'Database plan failed; check isolation, migration status, and database permissions.');
  process.exitCode = 1;
});
