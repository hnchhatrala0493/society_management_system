import { randomUUID } from 'node:crypto';
import { AdminGrant, Notification, ParkingAssignment, ParkingSlot, ParkingViolation, User, Vehicle, VehiclePolicy, VehicleTag } from '../src/models/shared';
import { createGuard, createSociety, login, setupApp, teardown, uniqueMobile } from './helpers';

const V1 = '/api/v1/guard';
let ctx: Awaited<ReturnType<typeof setupApp>>;
let soc: Awaited<ReturnType<typeof createSociety>>;
let auth: { Authorization: string };
beforeAll(async () => {
  ctx = await setupApp();
  soc = await createSociety();
  auth = (await login(ctx.api, soc.mobile)).auth;
});
afterAll(teardown);

const register = (registrationNumber: string, extra: object = {}) =>
  Vehicle.create({ societyId: soc.society._id, flatId: soc.flats[0]!._id, registrationNumber, status: 'ACTIVE', approvalStatus: 'APPROVED', ...extra } as never) as unknown as Promise<{ _id: import('mongoose').Types.ObjectId }>;
const post = (path: string, body: object, as = auth) => ctx.api().post(V1 + path).set(as).send(body);
const enter = (vehicleNumber: string, extra: object = {}, as = auth) => post('/vehicles/entry', { clientRequestId: randomUUID(), vehicleNumber, vehicleType: 'Car', ...extra }, as);

describe('Vehicle approval at the gate', () => {
  test('an approved vehicle enters and leaves; its residents are told; search shows its slot but no resident details', async () => {
    const car = await register('GJ01AA1001', { vehicleType: 'FOUR_WHEELER', colour: 'White' });
    const slot = await ParkingSlot.create({ societyId: soc.society._id, name: 'P-7', location: 'Basement 1' } as never) as unknown as { _id: unknown };
    await ParkingAssignment.create({ societyId: soc.society._id, slotId: slot._id, vehicleId: car._id, status: 'ACTIVE' } as never);
    const found = (await ctx.api().get(V1 + '/vehicles/search?q=1001').set(auth).expect(200)).body.data.registered[0];
    expect(found).toMatchObject({ registrationNumber: 'GJ01AA1001', approvalStatus: 'APPROVED', canEnter: true, parkingSlot: 'P-7, Basement 1', insideVisitId: null });
    expect(JSON.stringify(found)).not.toMatch(/Resident 101|\+91/);
    const entry = await enter('gj 01 aa 1001');
    expect([entry.status, entry.body.data?.authorization]).toEqual([201, 'RESIDENT_VEHICLE']);
    expect((await enter('GJ01AA1001')).body.error.code).toBe('VEHICLE_ALREADY_INSIDE');
    expect((await post('/vehicles/exit', { vehicleVisitId: entry.body.data.id })).body.data.status).toBe('EXITED');
    const sent = await Notification.find({ userId: soc.residents[0]!._id, type: /^VEHICLE_/ }).lean();
    expect(sent.map(row => row.type).sort()).toEqual(['VEHICLE_ENTRY', 'VEHICLE_EXIT']);
    expect(await Notification.countDocuments({ userId: soc.residents[1]!._id, type: /^VEHICLE_/ })).toBe(0);
  });

  test('pending, rejected and switched-off vehicles do not enter', async () => {
    await register('GJ01AA1002', { approvalStatus: 'PENDING' });
    await register('GJ01AA1003', { approvalStatus: 'REJECTED' });
    await register('GJ01AA1004', { status: 'INACTIVE' });
    expect((await enter('GJ01AA1002')).body.error.code).toBe('VEHICLE_NOT_APPROVED');
    expect((await enter('GJ01AA1003')).body.error.code).toBe('VEHICLE_NOT_APPROVED');
    expect((await enter('GJ01AA1004')).body.error.code).toBe('VEHICLE_NOT_AUTHORIZED');
  });

  test('a guard override needs the society policy and is told to the administrators; it never admits a blocked vehicle', async () => {
    const admin = await User.create({ mobileNumber: uniqueMobile(), countryCode: '+91', fullName: 'Admin', profileCompleted: true });
    await AdminGrant.create({ societyId: soc.society._id, userId: admin._id, role: 'SOCIETY_ADMIN', status: 'APPROVED' } as never);
    const reason = { overrideReason: 'Ambulance for flat 101' };
    expect((await enter('GJ01ZZ9001', reason)).body.error.code).toBe('OVERRIDE_NOT_ALLOWED');
    await VehiclePolicy.create({ societyId: soc.society._id, guardOverrideAllowed: true } as never);
    const entry = await enter('GJ01ZZ9001', reason);
    expect(entry.body.data).toMatchObject({ authorization: 'OVERRIDE', approvalStatus: 'OVERRIDDEN', flat: null });
    expect(await Notification.countDocuments({ userId: admin._id, type: 'VEHICLE_UNAUTHORIZED' })).toBe(1);
    await register('GJ01AA1005', { approvalStatus: 'BLOCKED', status: 'INACTIVE' });
    expect((await enter('GJ-01-AA-1005', reason)).body.error.code).toBe('VEHICLE_BLOCKED');
    expect(await Notification.countDocuments({ userId: admin._id, type: 'VEHICLE_UNAUTHORIZED' })).toBe(2);
    const list = async (kind: string) => (await ctx.api().get(V1 + '/vehicles/inside?kind=' + kind).set(auth).expect(200)).body.data.items.map((row: { vehicleNumber: string }) => row.vehicleNumber);
    expect(await list('VISITOR')).toEqual(['GJ01ZZ9001']);
    expect(await list('RESIDENT')).toEqual([]);
  });

  test('QR and RFID tags show the live status and only admit their own vehicle', async () => {
    const car = await register('GJ01AA1006');
    await register('GJ01AA1007');
    await VehicleTag.create([{ societyId: soc.society._id, vehicleId: car._id, type: 'QR', code: 'MEV-testQrCode', status: 'ACTIVE' }, { societyId: soc.society._id, vehicleId: car._id, type: 'RFID', code: 'E200ABCD', status: 'LOST' }] as never);
    expect((await post('/vehicles/verify-tag', { code: 'MEV-testQrCode' })).body.data).toMatchObject({ registrationNumber: 'GJ01AA1006', valid: true, canEnter: true });
    expect((await post('/vehicles/verify-tag', { code: 'e200abcd' })).body.data).toMatchObject({ valid: false, canEnter: false, tagStatus: 'LOST' });
    expect((await post('/vehicles/verify-tag', { code: 'unknown-code' })).status).toBe(404);
    expect((await enter('GJ01AA1007', { tagCode: 'MEV-testQrCode' })).body.error.code).toBe('TAG_NOT_VALID');
    expect((await enter('GJ01AA1006', { tagCode: 'E200ABCD' })).body.error.code).toBe('TAG_NOT_VALID');
    expect((await enter('GJ01AA1006', { tagCode: 'MEV-testQrCode' })).body.data.entryMethod).toBe('QR');
    expect((await post('/vehicles/verify-tag', { code: 'MEV-testQrCode' })).body.data.canEnter).toBe(false);
    await Vehicle.updateOne({ _id: car._id }, { approvalStatus: 'BLOCKED' });
    expect((await post('/vehicles/verify-tag', { code: 'MEV-testQrCode' })).body.data).toMatchObject({ valid: false, approvalStatus: 'BLOCKED' });
  });

  test('a violation is stored once and told to the flat of the vehicle', async () => {
    await register('GJ01AA1008', { flatId: soc.flats[2]!._id });
    const body = { clientRequestId: randomUUID(), vehicleNumber: 'GJ01AA1008', location: 'Fire lane', description: 'Blocking the fire lane' };
    expect((await post('/vehicles/violations', body)).status).toBe(201);
    expect((await post('/vehicles/violations', body)).body.data.duplicate).toBe(true);
    expect(await ParkingViolation.countDocuments({ societyId: soc.society._id })).toBe(1);
    expect(await Notification.countDocuments({ userId: soc.residents[2]!._id, resourceType: 'Vehicle' })).toBe(1);
  });

  test('guards of another society, and guards without a shift, reach nothing', async () => {
    const other = await createSociety();
    const otherAuth = (await login(ctx.api, other.mobile)).auth;
    const car = await register('GJ01AA1009');
    await VehicleTag.create({ societyId: soc.society._id, vehicleId: car._id, type: 'QR', code: 'MEV-isolated', status: 'ACTIVE' } as never);
    const inside = await enter('GJ01AA1009');
    expect((await ctx.api().get(V1 + '/vehicles/search?q=1009').set(otherAuth)).body.data).toEqual({ registered: [], inside: [] });
    expect((await ctx.api().get(V1 + '/vehicles/' + car._id).set(otherAuth)).status).toBe(404);
    expect((await post('/vehicles/verify-tag', { code: 'MEV-isolated' }, otherAuth)).status).toBe(404);
    expect((await post('/vehicles/exit', { vehicleVisitId: inside.body.data.id }, otherAuth)).status).toBe(404);
    expect((await enter('GJ01AA1009', {}, otherAuth)).body.error.code).toBe('VEHICLE_NOT_AUTHORIZED');
    const idle = await createGuard(soc.society._id, soc.gate._id, { shift: false });
    const idleAuth = (await login(ctx.api, idle.mobile)).auth;
    for (const path of ['/vehicles/entry', '/vehicles/exit', '/vehicles/verify-tag', '/vehicles/violations']) expect([path, (await post(path, {}, idleAuth)).body.error.code]).toEqual([path, 'GUARD_SHIFT_REQUIRED']);
    expect((await ctx.api().get(V1 + '/vehicles/search?q=1009').set(idleAuth)).status).toBe(403);
  });
});
