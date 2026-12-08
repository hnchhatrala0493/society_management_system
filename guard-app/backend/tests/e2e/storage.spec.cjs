/* An S3-compatible provider, played by a local server so no test reaches a real bucket. Needs `npm run build` and TEST_MONGODB_URI. */
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const { loadEnv } = require('../../dist/config/env.js');
const { mongoClientOptions } = require('../../dist/config/database.js');
const { Upload } = require('../../dist/models/guard.js');
const { StorageService } = require('../../dist/services/storage.service.js');

const uri = process.env.TEST_MONGODB_URI;
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri ?? '')) throw new Error('TEST_MONGODB_URI must be a local MongoDB');
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);
const files = new Map(), calls = [];
let down = false, storage;
const server = createServer((req, res) => {
  const path = req.url.split('?')[0], chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => {
    calls.push({ method: req.method, path, headers: req.headers });
    if (down) return res.writeHead(403).end();
    if (req.method === 'PUT') { files.set(path, Buffer.concat(chunks)); return res.writeHead(200).end(); }
    if (req.method === 'DELETE') { files.delete(path); return res.writeHead(204).end(); }
    res.writeHead(files.has(path) ? 200 : 404).end(files.get(path));
  });
});
const guardOf = () => ({ userId: String(new mongoose.Types.ObjectId()), assignment: { societyId: String(new mongoose.Types.ObjectId()) } });
const guard = guardOf();

before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await mongoose.connect(uri, mongoClientOptions({ dbName: 'guard_storage_test_' + randomBytes(6).toString('hex'), autoIndex: false }));
  storage = new StorageService(loadEnv({ NODE_ENV: 'test', MONGODB_URI: uri, JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32), AUTH_HASH_SECRET: 'c'.repeat(32), OTP_HMAC_SECRET: 'd'.repeat(32),
    OTP_PROVIDER: 'mock', STORAGE_PROVIDER: 's3', S3_BUCKET: 'photos', S3_REGION: 'auto', S3_ACCESS_KEY_ID: 'test-key', S3_SECRET_ACCESS_KEY: 'test-secret',
    S3_ENDPOINT: 'http://127.0.0.1:' + server.address().port, S3_FORCE_PATH_STYLE: '1' }));
});
after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  server.closeAllConnections();
  server.close();
});

test('stores, streams and signs photos privately', async () => {
  const row = await storage.upload(guard, 'visitor-photo', png);
  const put = calls.find(call => call.method === 'PUT');
  assert.equal(put.path, '/photos/' + row.storageKey);
  assert.match(put.headers.authorization, /^AWS4-HMAC-SHA256/);
  // Headers other providers may refuse, and nothing that would make the photo public.
  assert.deepEqual(Object.keys(put.headers).filter(name => /^x-amz-(server-side-encryption|acl|sdk-checksum|checksum)/.test(name)), []);
  assert.deepEqual(files.get(put.path), png);
  assert.deepEqual((await storage.read(guard, row.id)).body, png);
  const { url } = await storage.signedUrl(guard, row.id, '/api');
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/photos\/.*X-Amz-Expires=300/);
  assert.ok(!url.includes('test-secret'));
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), png);
  await assert.rejects(storage.read(guardOf(), row.id), { status: 404 });
});

test('a refused upload fails without recording a file', async () => {
  const before = await Upload.countDocuments();
  down = true;
  await assert.rejects(storage.upload(guard, 'visitor-photo', png));
  down = false;
  assert.equal(await Upload.countDocuments(), before);
});

test('retention deletes the stored photo', async () => {
  const row = await storage.upload(guard, 'visitor-photo', png);
  await Upload.collection.updateOne({ storageKey: row.storageKey }, { $set: { createdAt: new Date(0) } });
  await storage.purgeExpired();
  assert.equal(files.has('/photos/' + row.storageKey), false);
  assert.equal(await Upload.countDocuments({ storageKey: row.storageKey }), 0);
});
