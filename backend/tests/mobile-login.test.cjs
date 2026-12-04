const { AuthService } = require('../dist/auth/service.js');
const { Session, User } = require('../dist/auth/models.js');
const { Block, Flat, Society, SocietyMembership } = require('../dist/resident/models.js');
const { testConfig } = require('./environment.cjs');

const mobileNumber = '+12025550101';
const input = { challengeId: 'fixture', otp: '000001', device: {
  deviceId: 'fixture-device', platform: 'android', appVersion: '1.0.0',
} };

function setup({ active = true, exists = true, verified = true } = {}) {
  const user = new User({ mobileNumber, countryCode: '+1', status: active ? 'active' : 'suspended' });
  const verify = jest.fn(async () => {
    if (!verified) throw new Error('Fixture challenge rejected');
    return mobileNumber;
  });
  const find = jest.spyOn(User, 'findOne').mockResolvedValue(exists ? user : null);
  const upsert = jest.spyOn(User, 'updateOne').mockResolvedValue({ upsertedCount: 0 });
  const update = jest.spyOn(User, 'findOneAndUpdate').mockResolvedValue(user);
  jest.spyOn(SocietyMembership, 'find').mockReturnValue({ select: () => ({ sort: () => ({ lean: async () => [] }) }) });
  jest.spyOn(SocietyMembership, 'exists').mockResolvedValue(null);
  const create = jest.spyOn(Session, 'create').mockResolvedValue({});
  return { auth: new AuthService(testConfig(), { verify }), user, find, upsert, update, create };
}

afterEach(() => jest.restoreAllMocks());

test('a rejected challenge never reaches the account repository', async () => {
  const f = setup({ verified: false });
  await expect(f.auth.login(input)).rejects.toThrow('Fixture challenge rejected');
  expect(f.find).not.toHaveBeenCalled();
  expect(f.create).not.toHaveBeenCalled();
});

test('a verified new mobile number becomes a restricted account with no roles', async () => {
  const f = setup({ exists: false });
  f.find.mockResolvedValueOnce(null).mockResolvedValue(f.user);
  f.upsert.mockResolvedValue({ upsertedCount: 1 });
  await expect(f.auth.login(input)).resolves.toMatchObject({
    isNewUser: true, nextAction: 'COMPLETE_PROFILE', membershipStatus: 'NONE', profileCompleted: false, user: { roles: [] },
  });
  expect(f.upsert).toHaveBeenCalledWith({ mobileNumber }, expect.objectContaining({
    $setOnInsert: expect.objectContaining({ mobileNumber, countryCode: '+1' }),
  }), expect.objectContaining({ upsert: true }));
  expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ channel: 'mobile', userId: f.user.id }));
});

test('a concurrent insert by another verification still yields one account and no error', async () => {
  const f = setup({ exists: false });
  f.find.mockResolvedValueOnce(null).mockResolvedValue(f.user);
  f.upsert.mockRejectedValue(Object.assign(new Error('duplicate'), { code: 11000 }));
  await expect(f.auth.login(input)).resolves.toMatchObject({ isNewUser: false, nextAction: 'COMPLETE_PROFILE' });
});

test('a suspended mobile account receives no tokens', async () => {
  const f = setup({ active: false });
  await expect(f.auth.login(input)).resolves.toEqual({ nextAction: 'ACCOUNT_SUSPENDED' });
  expect(f.update).not.toHaveBeenCalled();
  expect(f.create).not.toHaveBeenCalled();
});

test('a provisioned account without active membership keeps restricted onboarding', async () => {
  const f = setup();
  await expect(f.auth.login(input)).resolves.toMatchObject({
    isNewUser: false, nextAction: 'COMPLETE_PROFILE', membershipStatus: 'NONE', user: { roles: [] },
  });
  expect(f.upsert).not.toHaveBeenCalled();
  expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ channel: 'mobile', userId: f.user.id }));
});

test('the Admin authorization callback and session channel are preserved', async () => {
  const f = setup();
  const authorize = jest.fn(async () => {});
  await f.auth.login(input, { authorize });
  expect(authorize).toHaveBeenCalledWith(f.user.id);
  expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ channel: 'web-admin' }));
});

test.each([
  [1, false, 'DASHBOARD', ['RESIDENT_OWNER']],
  [2, false, 'SELECT_MEMBERSHIP', []],
  [1, true, 'SELECT_SOCIETY', []],
])('OTP uses server membership context for %i approved fixture records (foreign flat: %s)', async (count, foreign, nextAction, roles) => {
  const f = setup();
  f.user.fullName = 'Fixture Resident';
  f.user.profileCompleted = true;
  const ids = ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012'].slice(0, count);
  const rows = ids.map(id => ({ _id: id, societyId: id, flatId: id, role: 'RESIDENT_OWNER', residentType: 'OWNER' }));
  const memberships = jest.mocked(SocietyMembership.find);
  memberships.mockReturnValue({ select: () => ({ sort: () => ({ lean: async () => rows }) }) });
  const query = data => ({ select: () => ({ lean: async () => data }) });
  jest.spyOn(Society, 'find').mockReturnValue(query(ids.map(id => ({ _id: id, name: 'Fixture Society' }))));
  jest.spyOn(Flat, 'find').mockReturnValue(query(ids.map(id => ({
    _id: id, societyId: foreign ? '507f1f77bcf86cd799439013' : id, blockId: id, flatNumber: '101', floorNumber: 1,
  }))));
  jest.spyOn(Block, 'find').mockReturnValue(query(ids.map(id => ({ _id: id, societyId: id, blockCode: 'A', blockName: 'A' }))));
  await expect(f.auth.login(input)).resolves.toMatchObject({
    nextAction, membershipStatus: foreign ? 'NONE' : 'APPROVED', user: { roles },
  });
  expect(memberships).toHaveBeenCalledWith(expect.objectContaining({ userId: f.user.id, status: 'APPROVED' }));
});
