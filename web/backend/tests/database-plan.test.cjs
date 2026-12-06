const mongoose = require('mongoose');
const { registerPreparedModels, schemas } = require('../dist/web/backend/src/database-plan/schemas');
const { inventory, validateInventory } = require('../dist/web/backend/src/database-plan/inventory');
const { testTarget, writeAuthorized, seedOperation, referenceSeeds, tenantReferenceFilter } = require('../dist/web/backend/src/database-plan/policy');

const fixtureId = '507f1f77bcf86cd799439011';
const otherId = '507f1f77bcf86cd799439012';
const connection = mongoose.createConnection();
const models = Object.fromEntries(registerPreparedModels(connection).map(model => [model.modelName, model]));
afterAll(async () => { await connection.destroy(); });

test('model registration reuses only the same schema on a connection', () => {
  expect(registerPreparedModels(connection)[0]).toBe(Object.values(models)[0]);
  expect(connection.readyState).toBe(0);
  const other = mongoose.createConnection();
  other.model('Wing', new mongoose.Schema({}), 'wings');
  expect(() => registerPreparedModels(other)).toThrow('Model registration conflict: Wing');
  return other.destroy();
});
test('canonical names and planned names are distinct and MPIN remains excluded', () => {
  const rows = inventory();
  expect(rows.find(row => row.name === 'Society').collection).toBe('societies');
  expect(rows.find(row => row.name === 'Block').collection).toBe('blocks');
  expect(rows.find(row => row.name === 'User').status).toBe('canonical');
  expect(rows.find(row => row.name === 'MpinCredential').status).toMatch(/excluded/);
  expect(models.MpinCredential).toBeUndefined();
  expect(validateInventory().collections).toBe(rows.length);
});
test('tenant records validate required fields, invalid IDs, defaults, enums and unknown fields', () => {
  const input = { blockId: fixtureId, code: 'A', name: 'Annex' };
  expect(new models.Wing(input).validateSync().errors).toHaveProperty('societyId');
  expect(new models.Wing({ ...input, societyId: 'wrong' }).validateSync().errors.societyId.name).toBe('CastError');
  expect(new models.Wing({ ...input, societyId: fixtureId, status: 'UNKNOWN' }).validateSync().errors).toHaveProperty('status');
  const wing = new models.Wing({ ...input, societyId: fixtureId });
  expect(wing.validateSync()).toBeUndefined();
  expect(wing.status).toBe('ACTIVE');
  expect(() => new models.Wing({ ...input, societyId: fixtureId, platformAdmin: true })).toThrow();
});
test('tenant reference predicates require both independently supplied identifiers', () => {
  const scoped = tenantReferenceFilter(fixtureId, otherId);
  expect(scoped.societyId.toHexString()).toBe(fixtureId);
  expect(scoped._id.toHexString()).toBe(otherId);
  expect(() => tenantReferenceFilter(fixtureId, { $ne: null })).toThrow();
  expect(() => tenantReferenceFilter('', otherId)).toThrow();
});
test.each([12.5, Number.MAX_SAFE_INTEGER + 1, -1])('rejects invalid minor-unit money %#', amountMinor => {
  const doc = new models.MaintenanceBill({ societyId: fixtureId, flatId: otherId, billingPeriod: '2026-12', amountMinor, currency: 'INR', dueAt: new Date() });
  expect(doc.validateSync().errors).toHaveProperty('amountMinor');
});
test('accepts safe minor units and rejects invalid currency and billing period', () => {
  const data = { societyId: fixtureId, flatId: otherId, billingPeriod: '2026-12', amountMinor: 152500, currency: 'INR', dueAt: new Date() };
  expect(new models.MaintenanceBill(data).validateSync()).toBeUndefined();
  expect(new models.MaintenanceBill({ ...data, currency: 'inr', billingPeriod: '2026-13' }).validateSync().errors).toMatchObject({
    currency: expect.anything(), billingPeriod: expect.anything(),
  });
});
test('sensitive fields are excluded from JSON and temporary indexes are explicit', () => {
  const doc = new models.VisitorPass({ societyId: fixtureId, invitationId: otherId, tokenDigest: 'synthetic', expiresAt: new Date() });
  expect(doc.toJSON()).not.toHaveProperty('tokenDigest');
  expect(schemas.VisitorPass.path('tokenDigest').options.select).toBe(false);
  expect(schemas.VisitorPass.indexes()).toContainEqual([{ expiresAt: 1 }, expect.objectContaining({ expireAfterSeconds: 0 })]);
  expect(schemas.Payment.indexes().some(([, options]) => options.expireAfterSeconds !== undefined)).toBe(false);
  expect(schemas.ParkingAssignment.indexes()).toContainEqual([expect.anything(), expect.objectContaining({
    unique: true, partialFilterExpression: { status: 'ACTIVE' },
  })]);
});
const testEnv = { DB_PLAN_ENV: 'test', DB_PLAN_NAME: 'myegate_db_test_fixture', TEST_MONGODB_URI: 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:27018/' };
test.each([
  { NODE_ENV: 'production' }, { VERCEL: '1' }, { DB_PLAN_NAME: 'production' },
  { TEST_MONGODB_URI: 'mongodb+srv://example.net/' }, { TEST_MONGODB_URI: 'mongodb://example.net:27018/' },
  { TEST_MONGODB_URI: 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:27018/production' },
  { TEST_MONGODB_URI: 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:27018/?directConnection=false' },
])('rejects an unapproved database target %#', override => {
  expect(() => testTarget({ ...testEnv, ...override })).toThrow();
});
test('requires an explicit test endpoint and matching write acknowledgement', () => {
  expect(testTarget(testEnv).database).toBe(testEnv.DB_PLAN_NAME);
  expect(() => writeAuthorized(testEnv, testEnv.DB_PLAN_NAME)).toThrow();
  expect(() => writeAuthorized({ DB_PLAN_CONFIRM: testEnv.DB_PLAN_NAME }, testEnv.DB_PLAN_NAME)).not.toThrow();
});
test('reference seeds use deterministic keys and insert-only values', () => {
  const row = referenceSeeds[0];
  const first = seedOperation(row, new Date(0)).updateOne;
  const second = seedOperation(row, new Date(1)).updateOne;
  expect(second.filter).toEqual(first.filter);
  expect(first).toMatchObject({ upsert: true, update: { $setOnInsert: { active: false } } });
  expect(Object.keys(first.update)).toEqual(['$setOnInsert']);
});

test('rejects reversed ranges and unready brochure publication', () => {
  const start = new Date('2030-01-01T00:00:00Z');
  const end = new Date('2029-01-01T00:00:00Z');
  expect(new models.GuardShift({ societyId: fixtureId, guardId: fixtureId, gateId: otherId, startsAt: start, endsAt: end })
    .validateSync().errors).toHaveProperty('endsAt');
  expect(new models.ProductBrochure({ title: 'Fixture', version: 1, content: 'Fixture text', status: 'PUBLISHED' })
    .validateSync().errors).toHaveProperty('status');
});
