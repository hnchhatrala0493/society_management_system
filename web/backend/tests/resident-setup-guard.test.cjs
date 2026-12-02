const express = require('express');
const request = require('supertest');
const { setupRoutes } = require('../dist/web/backend/src/setup/routes');
const { AdminGrant, forbidden } = require('../dist/web/backend/src/access');
const { AuditLog } = require('../dist/web/backend/src/setup/models');
const { Society, SocietyMembership } = require('../dist/backend/src/resident/models');
const { HttpError, errorResponse } = require('../dist/backend/src/http');

const activeId = '507f1f77bcf86cd799439011';
const foreignId = '507f1f77bcf86cd799439012';
const actorId = '507f1f77bcf86cd799439013';
const members = '/api/v1/admin/societies/' + activeId + '/members';
const directory = '/api/v1/admin/residents';
const exportPath = directory + '/export';

function fixture({ canRead = true, canExport = false, setupGrant = activeId, isPlatform = false, signedIn = true } = {}) {
  const actor = { id: actorId, platform: isPlatform, activeId };
  const actorFor = async () => {
    if (!signedIn) throw new HttpError(401, 'UNAUTHORIZED', 'Authentication required');
    return actor;
  };
  const context = jest.fn(async (_, permission) => {
    if ((permission === 'residents:read' && !canRead) || (permission === 'residents:export' && !canExport)) throw forbidden();
    return { id: activeId, role: setupGrant === activeId ? 'SOCIETY_ADMIN' : 'SECURITY_SUPERVISOR' };
  });
  jest.spyOn(AdminGrant, 'find').mockReturnValue({ select: () => ({ lean: async () => setupGrant ? [{ societyId: setupGrant }] : [] }) });
  jest.spyOn(Society, 'find').mockReturnValue({ distinct: async () => setupGrant ? [setupGrant] : [] });
  // Stub the active-setup dependency used by the real recordFor/canSetup path.
  jest.spyOn(require('../dist/web/backend/src/access'), 'requireActiveSociety').mockImplementation(() => context());
  const findSociety = jest.spyOn(Society, 'findById').mockResolvedValue({ id: activeId });
  const aggregate = jest.spyOn(SocietyMembership, 'aggregate').mockResolvedValue([{ fullName: 'Fixture Resident' }]);
  const count = jest.spyOn(SocietyMembership, 'countDocuments').mockResolvedValue(47);
  const audit = jest.spyOn(AuditLog, 'create').mockResolvedValue({});
  const app = express();
  for (const route of setupRoutes(actorFor, context)) {
    if (route.method !== 'get') continue;
    app.get('/api/v1' + route.path, async (req, res) => res.json({ success: true, data: await route.run(req) }));
  }
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const { status, code } = errorResponse(error);
    res.status(status).json({ success: false, error: { code } });
  });
  return { app, aggregate, count, audit, findSociety };
}

afterEach(() => jest.restoreAllMocks());

test.each([members, members + '/', members.replace('/members', '/MEMBERS')])('setup admin can list residents via %s', async path => {
  const f = fixture();
  await request(f.app).get(path).expect(200);
  expect(f.findSociety).toHaveBeenCalledWith(activeId);
  expect(f.aggregate).toHaveBeenCalledTimes(1);
});

test.each([members, members + '/', members.replace('/members', '/MEMBERS')])('setup route denies a mixed-grant actor before data lookup via %s', async path => {
  const f = fixture({ setupGrant: foreignId });
  await request(f.app).get(path).expect(403);
  expect(f.findSociety).not.toHaveBeenCalled();
  expect(f.aggregate).not.toHaveBeenCalled();
  expect(f.count).not.toHaveBeenCalled();
});

test.each([
  ['administrator with no setup grant', { setupGrant: null }, members, 403],
  ['setup administrator without residents:read', { canRead: false }, members, 403],
  ['unauthenticated request', { signedIn: false }, members, 401],
  ['invalid society ID', {}, members.replace(activeId, 'invalid'), 400],
  ['foreign society ID', {}, members.replace(activeId, foreignId), 403],
  ['directory without residents:read', { canRead: false }, directory, 403],
  ['export without residents:export', {}, exportPath, 403],
])('denies %s before querying memberships', async (_, options, path, status) => {
  const f = fixture(options);
  await request(f.app).get(path).expect(status);
  expect(f.aggregate).not.toHaveBeenCalled();
  expect(f.count).not.toHaveBeenCalled();
});

test.each([[directory, false], [exportPath, true]])('preserves scoped access on %s', async (path, canExport) => {
  const f = fixture({ setupGrant: null, canExport });
  await request(f.app).get(path).expect(200);
  expect(f.findSociety).not.toHaveBeenCalled();
  expect(String(f.count.mock.calls[0][0].societyId)).toBe(activeId);
});

test('uses the active society projection and preserves pagination and ordering', async () => {
  const f = fixture();
  const { body } = await request(f.app).get(members).query({ page: 3, limit: 5 }).expect(200);
  expect(body.data).toEqual({ items: [{ fullName: 'Fixture Resident' }], pagination: { page: 3, limit: 5, total: 47 } });
  const pipeline = f.aggregate.mock.calls[0][0];
  const filter = f.count.mock.calls[0][0];
  expect(String(filter.societyId)).toBe(activeId);
  expect(filter.status).toBe('APPROVED');
  expect(pipeline.slice(0, 4)).toEqual([{ $match: filter }, { $sort: { _id: 1 } }, { $skip: 10 }, { $limit: 5 }]);
  expect(pipeline.find(stage => stage.$lookup?.as === 'flat').$lookup.pipeline[0]).toEqual({ $match: { societyId: filter.societyId } });
});

test.each([
  [members, 'residents.list.viewed'],
  [directory, 'residents.list.viewed'],
  [exportPath.toUpperCase() + '/', 'residents.exported'],
])('preserves the platform audit event for %s', async (path, action) => {
  const f = fixture({ isPlatform: true, setupGrant: null, canExport: true });
  await request(f.app).get(path).expect(200);
  expect(f.audit).toHaveBeenCalledWith(expect.objectContaining({ societyId: activeId, actorId, action }));
});
