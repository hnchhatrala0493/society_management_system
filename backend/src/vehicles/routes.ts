import { z } from 'zod';
import { define, type RouteContext } from '../core/routes.js';
import { activeFlat, householdRights, requireHousehold, type ActiveFlat } from '../household.js';
import { imageTypes, readMedia, saveMedia } from '../media.js';
import { sendFile } from '../notices/routes.js';
import { audit } from '../platform/models.js';
import type { Identity } from '../resident/service.js';
import { bookCharger, evSchemas, listBookings, moveBooking, requireEv, residentStations } from './ev.js';
import { addViolationPhoto, listViolations, loadViolation, parkingSchemas, reportViolation, searchFlats } from './parking.js';
import {
  createVehicle, issueTag, listTags, listVehicles, loadVehicle, policyOf, removeVehicle, residentLookup, setTagStatus, setVehicleActive, updateVehicle, vehicleHistory, vehicleOutputs, vehicleSchemas, vehicleView, type Actor,
} from './service.js';

/*
 * Resident vehicles, parking violations and EV charging, always for the active flat. Everybody in the flat may look;
 * an owner or the primary member (household.ts) changes things. Administrators use /admin/vehicles and /admin/parking.
 */
const tag = 'Vehicles and parking';
const anyone = 'approved resident of the flat';
const manager = 'owner or primary member of the flat (vehicles:manage)';
const none = z.strictObject({});
const actorOf = (flat: ActiveFlat): Actor => ({ id: flat.userId, societyId: flat.societyId,
  audit: (action, resourceType, resourceId, changedFields) => audit({ societyId: flat.societyId, actorId: flat.userId, action, resourceType, resourceId, ...(changedFields && { changedFields }) }) });
const view = (identity: Identity) => activeFlat(identity, 'parking');
async function manage(identity: Identity) {
  const flat = await view(identity);
  await requireHousehold(flat, 'canManageVehicles');
  return flat;
}
const home = (flat: ActiveFlat) => ({ societyId: flat.societyId, flatId: flat.flatId });

export function vehicleRoutes(limit: (namespace: string, identity: string, maximum: number, seconds: number) => Promise<void>) {
  const base = '/resident/vehicles';
  const switchTo = (active: boolean) => async ({ identity, params }: RouteContext) => {
    const flat = await manage(identity);
    return setVehicleActive(actorOf(flat), home(flat), params.id!, active);
  };
  return [
    define({ method: 'get', path: base, tag, roles: anyone, summary: 'Vehicles of your active flat', query: vehicleSchemas.list, output: vehicleOutputs.list, run: async ({ identity, query }) => {
      const flat = await view(identity);
      const [items, rights] = await Promise.all([listVehicles(home(flat), query), householdRights(flat)]);
      return { items, canManage: rights.canManageVehicles };
    } }),
    define({ method: 'post', path: base, tag, roles: manager, status: 201, summary: 'Register a vehicle; it waits for the society office to approve it', body: vehicleSchemas.create, output: vehicleOutputs.one,
      run: async ({ identity, body }) => { const flat = await manage(identity); return createVehicle(actorOf(flat), flat, body); } }),
    define({ method: 'get', path: base + '/search', tag, roles: anyone, summary: 'Which flat a vehicle belongs to. Needs the whole number; never returns a name or contact', query: vehicleSchemas.search,
      output: z.object({ registered: z.boolean(), flat: z.string().nullable(), vehicleType: z.string().nullable(), colour: z.string().nullable() }), run: async ({ identity, query }) => {
        const flat = await view(identity);
        await limit('vehicle-search', flat.userId, 30, 3600);
        return residentLookup(flat.societyId, query.number);
      } }),
    define({ method: 'get', path: base + '/history', tag, roles: anyone, summary: 'Gate entries and exits of your flat’s vehicles', query: vehicleSchemas.history, output: vehicleOutputs.visits, run: async ({ identity, query }) => {
      const flat = await view(identity);
      return vehicleHistory(home(flat), query, (await policyOf(flat.societyId)).showGuardToResident);
    } }),
    define({ method: 'get', path: base + '/:id', tag, roles: anyone, summary: 'One vehicle with its parking slot and approval status', output: vehicleOutputs.one,
      run: async ({ identity, params }) => vehicleView(await loadVehicle(home(await view(identity)), params.id!)) }),
    define({ method: 'patch', path: base + '/:id', tag, roles: manager, summary: 'Edit a vehicle. Changing its number or type asks for approval again', body: vehicleSchemas.update, output: vehicleOutputs.one,
      run: async ({ identity, params, body }) => { const flat = await manage(identity); return updateVehicle(actorOf(flat), flat, params.id!, body); } }),
    define({ method: 'delete', path: base + '/:id', tag, roles: manager, summary: 'Remove a vehicle (soft delete); frees its parking slot and tags', output: z.object({ id: z.string(), removed: z.literal(true) }),
      run: async ({ identity, params }) => { const flat = await manage(identity); return removeVehicle(actorOf(flat), home(flat), params.id!); } }),
    define({ method: 'post', path: base + '/:id/deactivate', tag, roles: manager, summary: 'Switch a vehicle off', body: none, output: vehicleOutputs.one, run: switchTo(false) }),
    define({ method: 'post', path: base + '/:id/activate', tag, roles: manager, summary: 'Switch a vehicle on again', body: none, output: vehicleOutputs.one, run: switchTo(true) }),
    define({ method: 'post', path: base + '/:id/photo', tag, roles: manager, status: 201, summary: 'Add or replace the photo (JPEG, PNG or WebP, up to 512 KB, raw image body)', upload: { types: imageTypes, limit: '512kb' },
      run: async ({ identity, params, req }) => {
        const flat = await manage(identity);
        const row = await loadVehicle(home(flat), params.id!);
        await saveMedia('VEHICLE', { societyId: flat.societyId, ownerId: String(row._id), uploadedBy: flat.userId }, req.body as Buffer);
        await actorOf(flat).audit('vehicle.updated', 'Vehicle', String(row._id), ['photo']);
        return { id: String(row._id), hasPhoto: true };
      } }),
    define({ method: 'get', path: base + '/:id/photo', tag, roles: anyone, summary: 'Photo of a vehicle of your flat', run: async ({ identity, params, res }) => {
      const flat = await view(identity);
      const row = await loadVehicle(home(flat), params.id!);
      sendFile(res, await readMedia('VEHICLE', flat.societyId, String(row._id)));
    } }),
    define({ method: 'get', path: base + '/:id/tags', tag, roles: anyone, summary: 'QR and RFID tags of a vehicle', run: async ({ identity, params }) => ({ items: await listTags(home(await view(identity)), params.id!) }) }),
    define({ method: 'post', path: base + '/:id/qr', tag, roles: manager, status: 201, summary: 'Generate a vehicle QR code; an earlier one stops working', body: none, run: async ({ identity, params }) => {
      const flat = await manage(identity);
      await limit('vehicle-qr', flat.userId, 10, 3600);
      return issueTag(actorOf(flat), home(flat), params.id!, { type: 'QR' });
    } }),
    define({ method: 'post', path: '/resident/vehicle-tags/:id/lost', tag, roles: manager, summary: 'Report a tag as lost; it stops working at once', body: none, run: async ({ identity, params }) => {
      const flat = await manage(identity);
      return setTagStatus(actorOf(flat), home(flat), params.id!, { status: 'LOST' });
    } }),

    define({ method: 'get', path: '/resident/parking-violations', tag, roles: anyone, summary: 'Violations you reported and reports about your flat or its vehicles', query: parkingSchemas.violationList,
      run: async ({ identity, query }) => listViolations(await view(identity), query) }),
    define({ method: 'get', path: '/resident/parking-violations/flats', tag, roles: anyone, summary: 'Find the flat a report is about, by number with or without its block. All flats of your active society', query: parkingSchemas.flatSearch,
      run: async ({ identity, query }) => {
        const flat = await view(identity);
        await limit('parking-flat-search', flat.userId, 60, 3600);
        return searchFlats(flat.societyId, query);
      } }),
    define({ method: 'post', path: '/resident/parking-violations', tag, roles: anyone, status: 201, summary: 'Report a parking violation', body: parkingSchemas.violation, run: async ({ identity, body }) => {
      const flat = await view(identity);
      await limit('parking-violation', flat.userId, 10, 3600);
      return reportViolation(actorOf(flat), body, { reporterType: 'RESIDENT', flatId: flat.flatId });
    } }),
    define({ method: 'post', path: '/resident/parking-violations/:id/photo', tag, roles: 'the resident who reported it', status: 201, summary: 'Add photo evidence (JPEG, PNG or WebP, up to 512 KB, raw image body)', upload: { types: imageTypes, limit: '512kb' },
      run: async ({ identity, params, req }) => addViolationPhoto(actorOf(await view(identity)), params.id!, req.body as Buffer) }),
    define({ method: 'get', path: '/resident/parking-violations/:id/photo', tag, roles: anyone, summary: 'Photo evidence of a violation you can see', run: async ({ identity, params, res }) => {
      const flat = await view(identity);
      const row = await loadViolation(flat, params.id!);
      sendFile(res, await readMedia('VIOLATION', flat.societyId, String(row._id)));
    } }),

    define({ method: 'get', path: '/resident/ev/stations', tag, roles: anyone, summary: 'Charging stations and their booked periods', query: evSchemas.day, run: async ({ identity, query }) => residentStations((await view(identity)).societyId, query) }),
    define({ method: 'get', path: '/resident/ev/bookings', tag, roles: anyone, summary: 'Charging bookings of your flat', query: evSchemas.list, run: async ({ identity, query }) => {
      const flat = await view(identity);
      await requireEv(flat.societyId);
      return listBookings(home(flat), query);
    } }),
    define({ method: 'post', path: '/resident/ev/bookings', tag, roles: manager, status: 201, summary: 'Book a charger', body: evSchemas.book, run: async ({ identity, body }) => { const flat = await manage(identity); return bookCharger(actorOf(flat), home(flat), body); } }),
    ...(['cancel', 'start', 'stop'] as const).map(step => define({ method: 'post', path: '/resident/ev/bookings/:id/' + step, tag, roles: manager, body: none,
      summary: { cancel: 'Cancel a booking', start: 'Start charging', stop: 'Finish charging' }[step], run: async ({ identity, params }) => { const flat = await manage(identity); return moveBooking(actorOf(flat), home(flat), params.id!, step); } })),
  ];
}
