import { Types } from 'mongoose';

const allowedHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
export function testTarget(env: NodeJS.ProcessEnv) {
  if (env.DB_PLAN_ENV !== 'test' || env.NODE_ENV === 'production' || env.VERCEL || env.VERCEL_ENV ||
    !/^myegate_(?:db|schema)_test_[a-z0-9_]{4,36}$/.test(env.DB_PLAN_NAME ?? '')) {
    throw new Error('Use an explicitly selected isolated local test database');
  }
  const uri = env.TEST_MONGODB_URI;
  const database = env.DB_PLAN_NAME!;
  if (!uri) throw new Error('TEST_MONGODB_URI is required');
  let address: URL;
  try { address = new URL(uri); } catch { throw new Error('Invalid test connection format'); }
  if (address.protocol !== 'mongodb:' || !allowedHosts.has(address.hostname) || !address.port || address.hash ||
      (address.pathname !== '/' && address.pathname !== '' && address.pathname !== '/' + database) ||
      [...address.searchParams.keys()].some(key => key !== 'authSource')) {
    throw new Error('Use a dedicated loopback MongoDB endpoint and explicit test database');
  }
  return { uri, database };
}

export function writeAuthorized(env: NodeJS.ProcessEnv, database: string) {
  if (env.DB_PLAN_CONFIRM !== database) throw new Error('Write requires DB_PLAN_CONFIRM to match DB_PLAN_NAME');
}

export const referenceSeeds = [
  { group: 'COMPLAINT', code: 'GENERAL', label: 'General enquiry', active: false },
  { group: 'VISITOR', code: 'GUEST', label: 'Guest', active: false },
  { group: 'VEHICLE', code: 'CAR', label: 'Car', active: false },
  { group: 'FACILITY', code: 'COMMON_AREA', label: 'Common area', active: false },
] as const;

export function seedOperation(row: (typeof referenceSeeds)[number], now: Date) {
  return { updateOne: { filter: { group: row.group, code: row.code }, update: {
    $setOnInsert: { ...row, createdAt: now, updatedAt: now },
  }, upsert: true } };
}

export function tenantReferenceFilter(authorizedSocietyId: string, referenceId: string) {
  if (![authorizedSocietyId, referenceId].every(value => /^[0-9a-f]{24}$/i.test(value))) {
    throw new Error('Invalid tenant reference');
  }
  return { societyId: new Types.ObjectId(authorizedSocietyId), _id: new Types.ObjectId(referenceId) };
}
