import { z } from 'zod';
import { define } from '../core/routes.js';
import { activeFlat, type ActiveFlat } from '../household.js';
import { readMedia } from '../media.js';
import { sendFile } from '../notices/routes.js';
import { audit } from '../platform/models.js';
import type { Identity } from '../resident/service.js';
import { cancelRsvp, createRsvp, eventOutputs, eventSchemas, residentEvent, residentEvents, updateRsvp, visibleEvent } from './service.js';

const tag = 'Events';
const roles = 'approved resident of the flat';
const actorOf = (flat: ActiveFlat) => ({ id: flat.userId, societyId: flat.societyId,
  audit: (action: string, resourceType: string, resourceId: string, changedFields?: string[]) => audit({ societyId: flat.societyId, actorId: flat.userId, action, resourceType, resourceId, ...(changedFields && { changedFields }) }) });
const home = (identity: Identity) => activeFlat(identity, 'events');

/** Society events for the active flat. Events are managed through the Admin API (/admin/events) and tokens scanned through the Guard API. */
export function eventRoutes() {
  const base = '/resident/events';
  return [
    define({ method: 'get', path: base, tag, roles, summary: 'Upcoming, ongoing or past events with your flat’s RSVP', query: eventSchemas.residentList, output: eventOutputs.list, run: async ({ identity, query }) => residentEvents(await home(identity), query) }),
    define({ method: 'get', path: base + '/:id', tag, roles, summary: 'One event with your flat’s RSVP and token', output: eventOutputs.event, run: async ({ identity, params }) => residentEvent(await home(identity), params.id!) }),
    define({ method: 'get', path: base + '/:id/image', tag, roles, summary: 'Event image', run: async ({ identity, params, res }) => {
      const flat = await home(identity), row = await visibleEvent(flat.societyId, params.id!);
      sendFile(res, await readMedia('EVENT', flat.societyId, String(row._id)));
    } }),
    define({ method: 'post', path: base + '/:id/rsvp', tag, roles, status: 201, summary: 'Register your flat; creates the entry token', body: eventSchemas.rsvp, output: eventOutputs.event, run: async ({ identity, params, body }) => { const flat = await home(identity); return createRsvp(actorOf(flat), flat, params.id!, body); } }),
    define({ method: 'patch', path: base + '/:id/rsvp', tag, roles, summary: 'Change the RSVP before its deadline; the token stays the same', body: eventSchemas.rsvp, output: eventOutputs.event, run: async ({ identity, params, body }) => { const flat = await home(identity); return updateRsvp(actorOf(flat), flat, params.id!, body); } }),
    define({ method: 'post', path: base + '/:id/rsvp/cancel', tag, roles, summary: 'Cancel the RSVP before its deadline', body: z.strictObject({}), output: eventOutputs.event, run: async ({ identity, params }) => { const flat = await home(identity); return cancelRsvp(actorOf(flat), flat, params.id!); } }),
  ];
}
