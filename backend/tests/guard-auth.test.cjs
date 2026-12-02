const { Types } = require('mongoose');
const { resolveAssignments, selectGuardAssignment } = require('../dist/guard/service.js');
const { Session } = require('../dist/auth/models.js');
const { testConfig } = require('./environment.cjs');

const id = () => new Types.ObjectId();
const now = new Date('2026-12-02T09:00:00Z');
function fixture() {
  const society = { _id: id(), status: 'ACTIVE', name: 'Fixture Society', moduleConfig: { visitors: true, billing: false } };
  const guard = { _id: id(), societyId: society._id, userId: id(), status: 'ACTIVE' };
  const gate = { _id: id(), societyId: society._id, status: 'ACTIVE', name: 'Main Gate' };
  const shift = { _id: id(), societyId: society._id, guardId: guard._id, gateId: gate._id, status: 'SCHEDULED',
    startsAt: now, endsAt: new Date('2026-12-02T10:00:00Z') };
  return { society, guard, gate, shift };
}
const resolve = f => resolveAssignments([f.guard], [f.shift], [f.gate], [f.society], now);
afterEach(() => jest.restoreAllMocks());

test('active scheduled shift grants only assignment and dashboard reads', () => {
  const f = fixture();
  expect(resolve(f)).toEqual([expect.objectContaining({
    id: String(f.shift._id), gateId: String(f.gate._id), enabledModules: ['visitors'],
    permissions: ['guard:assignment:read', 'guard:dashboard:read'],
  })]);
});

test.each([
  ['inactive guard', f => { f.guard.status = 'INACTIVE'; }],
  ['inactive society', f => { f.society.status = 'INACTIVE'; }],
  ['missing gate', f => { f.shift.gateId = id(); }],
  ['inactive gate', f => { f.gate.status = 'INACTIVE'; }],
  ['foreign gate', f => { f.gate.societyId = id(); }],
  ['foreign shift', f => { f.shift.societyId = id(); }],
  ['invalid guard', f => { f.shift.guardId = id(); }],
  ['cancelled shift', f => { f.shift.status = 'CANCELLED'; }],
  ['expired shift', f => { f.shift.endsAt = now; }],
])('rejects an assignment with %s', (_, modify) => {
  const f = fixture();
  modify(f);
  expect(resolve(f)).toEqual([]);
});

test('returns only eligible shifts when several are scheduled', () => {
  const f = fixture();
  const second = { ...f.shift, _id: id() };
  const foreign = { ...f.shift, _id: id(), societyId: id() };
  expect(resolveAssignments([f.guard], [f.shift, second, foreign], [f.gate], [f.society], now).map(a => a.id))
    .toEqual([String(f.shift._id), String(second._id)]);
});

test('does not write a session on an unapproved or revoked selection', async () => {
  const update = jest.spyOn(Session, 'updateOne');
  await expect(selectGuardAssignment({ sub: String(id()), sid: String(id()), v: 0 }, String(id()), { assignments: [] }))
    .rejects.toMatchObject({ code: 'GUARD_ASSIGNMENT_REQUIRED' });
  expect(update).not.toHaveBeenCalled();
});

test('selection writes only to an active mobile session with an eligible shift', async () => {
  const f = fixture();
  const assignments = resolve(f);
  const claims = { sub: String(f.guard.userId), sid: String(id()), v: 0 };
  const update = jest.spyOn(Session, 'updateOne').mockResolvedValue({ matchedCount: 1 });
  await expect(selectGuardAssignment(claims, assignments[0].id, { assignments })).resolves.toEqual(assignments[0]);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ _id: claims.sid, userId: claims.sub, channel: 'mobile' }),
    { $set: { activeGuardShiftId: assignments[0].id } });
});

test('guard auth preview is disabled by default and rejected on Vercel', () => {
  expect(testConfig().GUARD_AUTH_TEST_PREVIEW).toBe('0');
  expect(testConfig({ GUARD_AUTH_TEST_PREVIEW: '1' }).GUARD_AUTH_TEST_PREVIEW).toBe('1');
  expect(() => testConfig({ VERCEL: '1', GUARD_AUTH_TEST_PREVIEW: '1' })).toThrow('GUARD_AUTH_TEST_PREVIEW');
});
