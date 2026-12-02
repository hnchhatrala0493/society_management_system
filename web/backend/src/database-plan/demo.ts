import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import mongoose, { Types } from 'mongoose';
import { User } from '../../../../backend/src/auth/models';
import { Block, Flat, Society, SocietyMembership, Visitor } from '../../../../backend/src/resident/models';
import { testTarget, writeAuthorized } from './policy';

class DemoError extends Error {}

function records(run: string) {
  const digest = createHash('sha256').update('myegate-demo:' + run).digest('hex');
  const id = (name: string) => new Types.ObjectId(createHash('sha256').update(digest + ':' + name).digest('hex').slice(0, 24));
  const societyId = id('society');
  const blockId = id('block');
  const flatId = id('flat');
  const userId = id('user');
  const phoneSuffix = String(parseInt(digest.slice(0, 8), 16) % 100).padStart(2, '0');
  return [
    new Society({ _id: societyId, name: 'MyEgate Test Residency ' + run, societyCode: 'MYE-TEST-' + digest.slice(0, 12).toUpperCase() }),
    new Block({ _id: blockId, societyId, blockName: 'Test Block A', blockCode: 'A', totalFloors: 1 }),
    new Flat({ _id: flatId, societyId, blockId, flatNumber: 'A-101', floorNumber: 1 }),
    new User({ _id: userId, mobileNumber: '+120255501' + phoneSuffix, countryCode: '+1', fullName: 'Demo Resident ' + run }),
    new SocietyMembership({ _id: id('membership'), societyId, flatId, userId, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED' }),
    new Visitor({ _id: id('visitor'), societyId, flatId, fullName: 'Demo Visitor', purpose: 'Synthetic fixture', status: 'EXPECTED' }),
  ];
}

async function main() {
  const action = process.argv[2];
  if (action !== 'connection' && action !== 'seed' && action !== 'verify' && action !== 'cleanup') throw new DemoError('Unknown demo database command.');
  if (!process.env.TEST_MONGODB_URI) throw new DemoError('TEST_MONGODB_URI is required in the process environment.');
  let target: ReturnType<typeof testTarget>;
  try { target = testTarget(process.env); }
  catch { throw new DemoError('Target rejected by the isolated database guard. Use an approved loopback test database.'); }
  const write = action === 'seed' || action === 'cleanup';
  const run = process.env.DB_DEMO_RUN_ID ?? '';
  if (action !== 'connection' && !/^[a-z0-9][a-z0-9-]{7,39}$/.test(run)) {
    throw new DemoError('Set DB_DEMO_RUN_ID to a unique 8-40 character lowercase run identifier.');
  }
  const docs = action === 'connection' ? [] : records(run);
  if (write) {
    try { writeAuthorized(process.env, target.database); }
    catch { throw new DemoError('Write requires DB_PLAN_CONFIRM to match DB_PLAN_NAME.'); }
    const approved = new Set(process.env.DB_PLAN_COLLECTIONS?.split(',').map(name => name.trim()));
    if (docs.some(doc => !approved.has(doc.collection.name))) throw new DemoError('All six canonical fixture collections require explicit DB_PLAN_COLLECTIONS approval.');
    if (action === 'cleanup' && process.env.DB_DEMO_CLEANUP_CONFIRM !== run) {
      throw new DemoError('Cleanup requires DB_DEMO_CLEANUP_CONFIRM to match DB_DEMO_RUN_ID.');
    }
  }

  // Membership save middleware uses the canonical Flat model, including its transaction.
  mongoose.set('transactionAsyncLocalStorage', true);
  const start = performance.now();
  try {
    await mongoose.connect(target.uri, {
      dbName: target.database, directConnection: true, autoIndex: false, autoCreate: false,
      serverSelectionTimeoutMS: 4000, connectTimeoutMS: 4000, maxPoolSize: 3,
    });
    const db = mongoose.connection.db;
    if (!db || db.databaseName !== target.database) throw new DemoError('Connected database identity did not match the approved test name.');
    await db.command({ ping: 1 }, { timeoutMS: 4000 });
    const responseMs = Math.round(performance.now() - start);
    const names = await db.listCollections({ type: 'collection' }, { nameOnly: true }).map(row => row.name).toArray();
    if (action === 'connection') {
      const hello = await db.command({ hello: 1 }, { timeoutMS: 4000 });
      const inventory = await Promise.all(names.sort().map(async name => ({
        collection: name,
        indexes: (await db.collection(name).listIndexes().toArray()).map(index => ({
          name: index.name, key: index.key, unique: Boolean(index.unique), ttlSeconds: index.expireAfterSeconds,
        })),
      })));
      console.log(JSON.stringify({ connection: 'SUCCESS', database: db.databaseName, state: mongoose.connection.readyState,
        responseMs, collectionCount: inventory.length, inventory,
        permissions: { ping: true, listCollections: true, listIndexes: true, writes: 'unverified' },
        replicaSet: Boolean(hello.setName), sharded: hello.msg === 'isdbgrid' }, null, 2));
      return;
    }
    if (docs.some(doc => !names.includes(doc.collection.name))) throw new DemoError('Fixture requires all six canonical collections to already exist. No collections will be created.');

    const apply = async (session?: mongoose.mongo.ClientSession) => {
      let inserted = 0;
      let verified = 0;
      let deleted = 0;
      for (const doc of action === 'cleanup' ? [...docs].reverse() : docs) {
        const collection = db.collection(doc.collection.name);
        await doc.validate();
        const expected = doc.toObject({ versionKey: false });
        const id = doc._id;
        if (!(id instanceof Types.ObjectId)) throw new DemoError('Fixture requires a valid ObjectId.');
        let found = await collection.findOne({ _id: id }, { session });
        if (!found && action === 'seed') {
          await doc.save({ session });
          inserted++;
          found = await collection.findOne({ _id: id }, { session });
        }
        if (!found && action === 'cleanup') continue;
        if (!found) throw new DemoError('Fixture record missing in ' + doc.collection.name + '.');
        for (const [field, value] of Object.entries(expected)) {
          if (field === 'createdAt' || field === 'updatedAt') continue;
          const actual = found[field];
          const equal = value instanceof Types.ObjectId ? value.equals(actual) : JSON.stringify(value) === JSON.stringify(actual);
          if (!equal) throw new DemoError('Fixture identity or fields do not match in ' + doc.collection.name + '.');
        }
        if (!(found.createdAt instanceof Date) || !(found.updatedAt instanceof Date)) {
          throw new DemoError('Fixture timestamps are missing in ' + doc.collection.name + '.');
        }
        verified++;
        if (action === 'cleanup') deleted += (await collection.deleteOne({ _id: id }, { session })).deletedCount;
      }
      return { inserted, verified, deleted };
    };
    if (write) {
      const hello = await db.command({ hello: 1 }, { timeoutMS: 4000 });
      if (!hello.setName && hello.msg !== 'isdbgrid') throw new DemoError('Fixture writes require a transaction-capable isolated MongoDB server.');
    }
    const result = write ? await mongoose.connection.transaction(apply) : await apply();
    console.log(JSON.stringify({ connection: 'SUCCESS', database: db.databaseName, responseMs, run, action, ...result }));
  } finally {
    await mongoose.disconnect();
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof DemoError ? error.message : error instanceof Error
    ? 'MongoDB command failed (' + error.constructor.name + '). Check test access, indexes and connection settings.' : 'MongoDB command failed.';
  console.error(message);
  process.exitCode = 1;
});
