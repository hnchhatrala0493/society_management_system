import type { Request } from 'express';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import { User } from '../../../backend/src/auth/models';
import { HttpError } from '../../../backend/src/http';
import { readMedia } from '../../../backend/src/media';
import { adminStations, createStation, evReport, evSchemas, listBookings, recordUsage, updateStation } from '../../../backend/src/vehicles/ev';
import { assignSlot, createSlot, listSlots, listViolations, loadViolation, moveViolation, parkingReport, parkingSchemas, releaseSlot, reportViolation, updatePolicy, updateSlot } from '../../../backend/src/vehicles/parking';
import {
  adminVehicle, adminVehicles, decideVehicle, issueTag, loadVehicle, platformVehicles, policyOf, reason, setTagStatus, societyAdmins, vehicleSchemas, type Actor,
} from '../../../backend/src/vehicles/service';
import type { Permission } from './access';
import { adminRoutes } from './notices-admin';
import { AuditLog } from './setup/models';

/*
 * Vehicle approval, parking, tags, violations and EV charging for the administrator's active society.
 *   parking:read     view everything here        parking:approve  approve, reject, block vehicles
 *   parking:manage   slots, allocation, tags, violations, EV stations and the society's vehicle policy
 * The logic is shared with the Resident API (backend/src/vehicles).
 */
type Identity = { claims: { sub: string }; adminActiveSocietyId?: string };
const id = (req: Request) => objectId.parse(req.params.id);
const none = z.strictObject({});
const object = z.looseObject({});
const photo = z.object({ mime: z.string(), content: z.string() });
const image = async (kind: 'VEHICLE' | 'VIOLATION', societyId: string, ownerId: string) => {
  const found = await readMedia(kind, societyId, ownerId);
  return { mime: found.mime, content: found.content.toString('base64') };
};
type Run = (actor: Actor, req: Request) => Promise<unknown>;

export function vehicleAdminRoutes(identity: (req: Request) => Promise<Identity>) {
  const get = (path: string, run: Run, query?: z.ZodObject, output: z.ZodType = object) => ({ method: 'get' as const, path, permission: 'parking:read' as Permission, query, output, run });
  const write = (method: 'post' | 'patch', path: string, body: z.ZodType, run: Run, permission: Permission = 'parking:manage') => ({ method, path, permission, body, output: object, run });
  const decide = (kind: 'approve' | 'unblock' | 'reject' | 'block') => {
    const needsReason = kind === 'reject' || kind === 'block';
    return write('post', '/admin/vehicles/:id/' + kind, needsReason ? reason : none, (actor, req) => decideVehicle(actor, id(req), kind, needsReason ? reason.parse(req.body).reason : (none.parse(req.body), undefined)), 'parking:approve');
  };
  const slots = '/admin/parking/slots', violations = '/admin/parking/violations', ev = '/admin/parking/ev';
  return adminRoutes<Actor>(identity, [
    get('/admin/vehicles', (actor, req) => adminVehicles(actor.societyId, vehicleSchemas.adminList.parse(req.query)), vehicleSchemas.adminList),
    get('/admin/vehicles/:id', (actor, req) => adminVehicle(actor.societyId, id(req))),
    get('/admin/vehicles/:id/photo', async (actor, req) => image('VEHICLE', actor.societyId, String((await loadVehicle({ societyId: actor.societyId }, id(req)))._id)), undefined, photo),
    decide('approve'), decide('reject'), decide('block'), decide('unblock'),
    write('post', '/admin/vehicles/:id/tags', vehicleSchemas.issueTag, (actor, req) => issueTag(actor, { societyId: actor.societyId }, id(req), vehicleSchemas.issueTag.parse(req.body))),
    write('patch', '/admin/vehicle-tags/:id', vehicleSchemas.tagStatus, (actor, req) => setTagStatus(actor, { societyId: actor.societyId }, id(req), vehicleSchemas.tagStatus.parse(req.body))),

    get(slots, (actor, req) => listSlots(actor.societyId, parkingSchemas.slotList.parse(req.query)), parkingSchemas.slotList),
    write('post', slots, parkingSchemas.slotCreate, (actor, req) => createSlot(actor, parkingSchemas.slotCreate.parse(req.body))),
    write('patch', slots + '/:id', parkingSchemas.slotUpdate, (actor, req) => updateSlot(actor, id(req), parkingSchemas.slotUpdate.parse(req.body))),
    write('post', slots + '/:id/assign', parkingSchemas.assign, (actor, req) => assignSlot(actor, id(req), parkingSchemas.assign.parse(req.body))),
    write('post', slots + '/:id/release', parkingSchemas.release, (actor, req) => releaseSlot(actor, id(req), parkingSchemas.release.parse(req.body))),
    get('/admin/parking/report', actor => parkingReport(actor.societyId)),
    get('/admin/parking/policy', actor => policyOf(actor.societyId)),
    write('patch', '/admin/parking/policy', parkingSchemas.policy, (actor, req) => updatePolicy(actor, parkingSchemas.policy.parse(req.body))),
    get('/admin/parking/assignees', async actor => {
      const rows = await User.find({ _id: { $in: await societyAdmins(actor.societyId) } }).select('fullName').lean();
      return { items: rows.map(row => ({ id: String(row._id), name: row.fullName ?? 'Administrator' })) };
    }),

    get(violations, (actor, req) => listViolations({ societyId: actor.societyId, userId: actor.id, staff: true }, parkingSchemas.violationList.parse(req.query)), parkingSchemas.violationList),
    write('post', violations, parkingSchemas.violation, (actor, req) => reportViolation(actor, parkingSchemas.violation.parse(req.body), { reporterType: 'ADMIN' })),
    get(violations + '/:id/photo', async (actor, req) => image('VIOLATION', actor.societyId, String((await loadViolation({ societyId: actor.societyId, userId: actor.id, staff: true }, id(req)))._id)), undefined, photo),
    write('post', violations + '/:id/assign', parkingSchemas.violationAssign, (actor, req) => moveViolation(actor, id(req), 'ASSIGNED', parkingSchemas.violationAssign.parse(req.body))),
    write('post', violations + '/:id/resolve', parkingSchemas.violationClose, (actor, req) => moveViolation(actor, id(req), 'RESOLVED', parkingSchemas.violationClose.parse(req.body))),
    write('post', violations + '/:id/reject', parkingSchemas.violationClose, (actor, req) => moveViolation(actor, id(req), 'REJECTED', parkingSchemas.violationClose.parse(req.body))),

    get(ev + '/stations', actor => adminStations(actor.societyId)),
    write('post', ev + '/stations', evSchemas.stationCreate, (actor, req) => createStation(actor, evSchemas.stationCreate.parse(req.body))),
    write('patch', ev + '/stations/:id', evSchemas.stationUpdate, (actor, req) => updateStation(actor, id(req), evSchemas.stationUpdate.parse(req.body))),
    get(ev + '/bookings', (actor, req) => listBookings({ societyId: actor.societyId }, evSchemas.list.parse(req.query)), evSchemas.list),
    write('post', ev + '/bookings/:id/usage', evSchemas.usage, (actor, req) => recordUsage(actor, id(req), evSchemas.usage.parse(req.body))),
    get(ev + '/report', (actor, req) => evReport(actor.societyId, evSchemas.report.parse(req.query)), evSchemas.report),
  ], (claims, context) => ({ id: claims.sub, societyId: context.id, audit: async (action, resourceType, resourceId, changedFields) => {
    await AuditLog.create({ actorId: claims.sub, actorRole: context.role, societyId: context.id, action, resourceType, resourceId, changedFields });
  } }));
}

/** Platform operators may look a vehicle up in every society. Each lookup is audited. */
export function vehiclePlatformRoutes(actorFor: (req: Request) => Promise<{ id: string; platform: boolean }>) {
  return [{ method: 'get' as const, path: '/super-admin/vehicles', output: object, authenticated: true, permission: 'platform administrator',
    queryParameters: ['search', 'page', 'limit'].map(name => ({ name, in: 'query', required: name === 'search', schema: { type: name === 'search' ? 'string' : 'integer' } })),
    async run(req: Request) {
      const actor = await actorFor(req);
      if (!actor.platform) throw new HttpError(403, 'ADMIN_ACCESS_REQUIRED', 'Vehicle search across societies requires Super Admin access');
      const query = vehicleSchemas.platformSearch.parse(req.query);
      await AuditLog.create({ actorId: actor.id, actorRole: 'SUPER_ADMIN', action: 'platform.vehicles.searched', resourceType: 'Vehicle' });
      return platformVehicles(query);
    } }];
}
