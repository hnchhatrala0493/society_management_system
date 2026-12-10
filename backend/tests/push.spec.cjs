const assert = require('node:assert/strict');
const { test, before, after, beforeEach, describe } = require('node:test');
const { enabled, startHarness } = require('./support.cjs');

/*
 * Push delivery for notifications written by the Resident API (core/push.ts). `fetch` is replaced, so nothing leaves the
 * machine. Fictional data only; needs TEST_MONGODB_URI and TEST_REDIS_URL.
 */
describe('Resident API push delivery', { skip: !enabled, timeout: 120000 }, () => {
  let h, M, mongoose, push, events, society, asha, ravi;
  const realFetch = globalThis.fetch;
  let calls = [], reply = () => ({ status: 200, body: { data: [{ status: 'ok' }] } });
  const token = suffix => 'ExponentPushToken[fictional' + suffix + 'abcdefgh]';

  before(async () => {
    h = await startHarness();
    mongoose = require('mongoose');
    M = { ...require('../dist/resident/models.js'), ...require('../dist/push-devices.js') };
    push = require('../dist/core/push.js');
    events = require('../dist/core/events.js');
    society = await M.Society.create({ name: 'Fictional Push Society', societyCode: 'PUSHSOC', timezone: 'Asia/Kolkata' });
    asha = await h.person('9811300010', 'Fictional Asha');
    ravi = await h.person('9811300011', 'Fictional Ravi');
    await h.as(asha).post('/api/v1/notifications/device').send({ token: token('asha'), platform: 'android' }).expect(200);
    await h.as(ravi).post('/api/v1/notifications/device').send({ token: token('ravi'), platform: 'ios' }).expect(200);
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
      const { status, body } = reply();
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    };
    push.configurePush({ enabled: true, accessToken: 'fictional-expo-access' });
  });
  after(async () => {
    globalThis.fetch = realFetch;
    push.configurePush({ enabled: false });
    await h?.close();
  });
  beforeEach(() => { calls = []; reply = () => ({ status: 200, body: { data: [{ status: 'ok' }, { status: 'ok' }] } }); });

  const send = async (userIds, app = 'resident', type = 'GENERAL_NOTICE') => {
    await events.notify(userIds, society.id, { title: 'Water supply', message: 'Tank cleaning at 10 am', type, resourceType: 'Notice', resourceId: 'fictional-id' }, app);
    await push.flushPushes();
  };

  test('a notification reaches the signed-in phones of its recipients, with its type and resource', async () => {
    await send([asha.user.id, ravi.user.id]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://exp.host/--/api/v2/push/send');
    assert.equal(calls[0].headers.Authorization, 'Bearer fictional-expo-access');
    assert.deepEqual(calls[0].body.map(row => row.to).sort(), [token('asha'), token('ravi')].sort());
    assert.deepEqual(calls[0].body[0].data, { type: 'GENERAL_NOTICE', resourceType: 'Notice', resourceId: 'fictional-id' });
    // The inbox copy always records the app, which the shared retry worker needs.
    assert.equal((await M.Notification.findOne({ userId: asha.user.id }).lean()).data.app, 'resident');
  });

  test('nothing is sent to a phone whose session was signed out, or for the wrong app', async () => {
    await mongoose.connection.collection('sessions').updateOne({ _id: new mongoose.Types.ObjectId(ravi.sessionId ?? (await M.DeviceToken.findOne({ token: token('ravi') }).lean()).sessionId) },
      { $set: { revokedAt: new Date() } });
    await send([asha.user.id, ravi.user.id]);
    assert.deepEqual(calls[0].body.map(row => row.to), [token('asha')]);
    calls = [];
    await send([asha.user.id], 'guard', 'SECURITY_ALERT');
    assert.equal(calls.length, 0, 'asha registered a Resident App phone, not a Guard App one');
  });

  test('a token Expo reports as unregistered is revoked', async () => {
    reply = () => ({ status: 200, body: { data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }] } });
    await send([asha.user.id]);
    assert.ok((await M.DeviceToken.findOne({ token: token('asha') }).lean()).revokedAt);
    await M.DeviceToken.updateOne({ token: token('asha') }, { $unset: { revokedAt: 1 } });
  });

  test('a transient failure queues one retry job per notification for the shared worker', async () => {
    reply = () => ({ status: 503, body: {} });
    await send([asha.user.id]);
    const note = await M.Notification.findOne({ userId: asha.user.id }).sort({ _id: -1 }).lean();
    const job = await mongoose.connection.collection('backgroundjobs').findOne({ idempotencyKey: 'guard-push:' + String(note._id) });
    assert.equal(job?.kind, 'guard.push.retry');
    assert.equal(job?.status, 'QUEUED');
  });

  test('a society that switched push off sends none to residents', async () => {
    await mongoose.models.SocietySettings.collection.updateOne({ societyId: society._id }, { $set: { societyId: society._id, notifications: { push: false } } }, { upsert: true });
    await send([asha.user.id]);
    assert.equal(calls.length, 0);
    assert.ok(await M.Notification.exists({ userId: asha.user.id, title: 'Water supply' }), 'the inbox copy is still written');
  });
});
