const { Types } = require('mongoose');
const { Block, Flat, Society, SocietyMembership, Visitor } = require('../dist/resident/models.js');
const { decideVisit, requestVisit, updateVisit, visitorInput, visitorView } = require('../dist/guard/visitors.js');

const objectId = () => String(new Types.ObjectId());
const assignment = { societyId: objectId(), gateId: objectId(), guardId: objectId() };
const input = { submissionId: 'ed6f923c-2621-46d5-9055-3b6f244c563f', flatId: objectId(), name: 'Fixture visitor', purpose: 'Fixture visit', category: 'Guest' };
const view = status => ({ _id: new Types.ObjectId(), flatId: new Types.ObjectId(input.flatId), status, createdAt: new Date() });
const query = value => ({ select: () => ({ lean: async () => value }) });
afterEach(() => jest.restoreAllMocks());

test('registration refuses caller scope, status, and incomplete vehicle entries', () => {
  expect(visitorInput.safeParse(input).success).toBe(true);
  expect(visitorInput.safeParse({ ...input, societyId: objectId(), status: 'APPROVED' }).success).toBe(false);
  expect(visitorInput.safeParse({ ...input, category: 'Cab' }).success).toBe(false);
});

test('creation is scoped to a flat and block in the assigned society and uses a stable retry ID', async () => {
  const flat = jest.spyOn(Flat, 'findOne').mockReturnValue(query({ blockId: objectId() }));
  const block = jest.spyOn(Block, 'exists').mockResolvedValue({ _id: objectId() });
  const place = jest.spyOn(Visitor, 'create').mockImplementation(async row => ({ ...row, flatId: new Types.ObjectId(input.flatId), createdAt: new Date() }));
  const first = await requestVisit(assignment, input);
  place.mockRejectedValueOnce({ code: 11000 });
  jest.spyOn(Visitor, 'findOne').mockReturnValue(query({ ...view('PENDING'), _id: new Types.ObjectId(first.id) }));
  await expect(requestVisit(assignment, input)).resolves.toMatchObject({ id: first.id, status: 'PENDING' });
  expect(flat).toHaveBeenCalledWith(expect.objectContaining({ _id: input.flatId, societyId: assignment.societyId, status: 'ACTIVE' }));
  expect(block).toHaveBeenCalledWith(expect.objectContaining({ societyId: assignment.societyId, status: 'ACTIVE' }));
  expect(place.mock.calls.map(([row]) => String(row._id))).toEqual([first.id, first.id]);
  expect(place.mock.calls[0][0]).toMatchObject({ societyId: assignment.societyId, gateId: assignment.gateId, status: 'PENDING' });
});

test('a flat outside the assigned society cannot create a visit', async () => {
  jest.spyOn(Flat, 'findOne').mockReturnValue(query(null));
  const create = jest.spyOn(Visitor, 'create');
  await expect(requestVisit(assignment, input)).rejects.toMatchObject({ code: 'FLAT_NOT_FOUND' });
  expect(create).not.toHaveBeenCalled();
});

test('check-in atomically requires an unexpired resident decision and the assigned gate', async () => {
  const actor = objectId(), id = objectId();
  const update = jest.spyOn(Visitor, 'findOneAndUpdate').mockReturnValue(query(null));
  jest.spyOn(Visitor, 'findOne').mockReturnValueOnce(query(null)).mockReturnValueOnce(query(view('PENDING')));
  await expect(updateVisit(assignment, id, 'check-in', actor)).rejects.toMatchObject({ code: 'VISIT_NOT_FOUND' });
  await expect(updateVisit(assignment, id, 'check-in', actor)).rejects.toMatchObject({ code: 'VISIT_STATE_CONFLICT' });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ _id: id, societyId: assignment.societyId, gateId: assignment.gateId,
    status: 'APPROVED', decisionBy: { $type: 'objectId' }, approvalExpiresAt: { $gt: expect.any(Date) },
  }), { $set: { status: 'CHECKED_IN', lastGateActorId: actor, checkedInAt: expect.any(Date) } }, { returnDocument: 'after' });
});

test('checkout retries return the recorded state and expired approvals are displayed as expired', async () => {
  jest.spyOn(Visitor, 'findOneAndUpdate').mockReturnValue(query(null));
  jest.spyOn(Visitor, 'findOne').mockReturnValue(query(view('CHECKED_OUT')));
  await expect(updateVisit(assignment, objectId(), 'check-out', objectId())).resolves.toMatchObject({ status: 'CHECKED_OUT' });
  expect(visitorView({ ...view('APPROVED'), approvalExpiresAt: new Date(0) }).status).toBe('EXPIRED');
});

test('resident decisions are scoped to the active flat and fail closed without membership', async () => {
  const resident = objectId(), member = objectId(), flatId = objectId(), blockId = objectId(), societyId = objectId();
  const identity = { claims: { sub: resident }, activeMembershipId: member, user: { profileCompleted: true, fullName: 'Fixture resident' } };
  const projected = value => ({ select: () => ({ lean: async () => value }) });
  const membership = jest.spyOn(SocietyMembership, 'find').mockReturnValue({ select: () => ({ sort: () => ({ lean: async () => [] }) }) });
  jest.spyOn(SocietyMembership, 'exists').mockResolvedValue(null);
  const update = jest.spyOn(Visitor, 'findOneAndUpdate').mockReturnValue(query(view('APPROVED')));
  const id = objectId();
  await expect(decideVisit(identity, id, 'APPROVED')).rejects.toMatchObject({ code: 'MEMBERSHIP_REQUIRED' });
  expect(update).not.toHaveBeenCalled();
  membership.mockReturnValue({ select: () => ({ sort: () => ({ lean: async () => [
    { _id: member, flatId, societyId, role: 'RESIDENT_OWNER', residentType: 'OWNER' },
  ] }) }) });
  jest.spyOn(Society, 'find').mockReturnValue(projected([{ _id: societyId, name: 'Fixture society' }]));
  jest.spyOn(Society, 'exists').mockResolvedValue({ _id: societyId });
  jest.spyOn(Flat, 'find').mockReturnValue(projected([{ _id: flatId, blockId, societyId, flatNumber: '101' }]));
  jest.spyOn(Block, 'find').mockReturnValue(projected([{ _id: blockId, societyId, blockCode: 'A' }]));
  await expect(decideVisit(identity, id, 'APPROVED')).resolves.toMatchObject({ status: 'APPROVED' });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ _id: id, societyId, flatId, status: 'PENDING',
    gateId: { $type: 'objectId' }, approvalExpiresAt: { $gt: expect.any(Date) },
  }), { $set: { decisionBy: resident, decidedAt: expect.any(Date), status: 'APPROVED' } }, { returnDocument: 'after' });
});
