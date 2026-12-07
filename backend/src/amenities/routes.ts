import { define } from '../core/routes.js';
import { activeFlat, type ActiveFlat } from '../household.js';
import { readMedia } from '../media.js';
import { sendFile } from '../notices/routes.js';
import { audit } from '../platform/models.js';
import type { Identity } from '../resident/service.js';
import { amenityDetail, amenityOutputs, amenitySchemas, amenitySlots, bookingDetail, cancelOwnBooking, createBooking, flatBookings, listAmenities, loadAmenity } from './service.js';

const tag = 'Amenities';
const roles = 'approved resident of the flat';
const actorOf = (flat: ActiveFlat) => ({ id: flat.userId, societyId: flat.societyId,
  audit: (action: string, resourceType: string, resourceId: string, changedFields?: string[]) => audit({ societyId: flat.societyId, actorId: flat.userId, action, resourceType, resourceId, ...(changedFields && { changedFields }) }) });
const home = (identity: Identity) => activeFlat(identity, 'amenities');
const scope = (flat: ActiveFlat) => ({ societyId: flat.societyId, flatId: flat.flatId });

/** Amenities of the active society and the bookings of the active flat. Managed through the Admin API (/admin/amenity-settings, /admin/amenity-bookings). */
export function amenityRoutes() {
  const base = '/resident/amenities', bookings = '/resident/amenity-bookings';
  return [
    define({ method: 'get', path: base, tag, roles, summary: 'Active amenities with charges and rules', output: amenityOutputs.list, run: async ({ identity }) => listAmenities((await home(identity)).societyId, true) }),
    define({ method: 'get', path: base + '/:id', tag, roles, summary: 'One amenity', output: amenityOutputs.amenity, run: async ({ identity, params }) => amenityDetail((await home(identity)).societyId, params.id!, true) }),
    define({ method: 'get', path: base + '/:id/image', tag, roles, summary: 'Amenity image', run: async ({ identity, params, res }) => {
      const flat = await home(identity), row = await loadAmenity(flat.societyId, params.id!, true);
      sendFile(res, await readMedia('AMENITY', flat.societyId, String(row._id)));
    } }),
    define({ method: 'get', path: base + '/:id/slots', tag, roles, summary: 'Slots of one day and whether they are free. Never tells who booked them', query: amenitySchemas.slots, output: amenityOutputs.slots, run: async ({ identity, params, query }) => amenitySlots((await home(identity)).societyId, params.id!, query.date) }),
    define({ method: 'post', path: base + '/:id/bookings', tag, roles, status: 201, summary: 'Book a slot for your active flat', body: amenitySchemas.book, output: amenityOutputs.booking, run: async ({ identity, params, body }) => { const flat = await home(identity); return createBooking(actorOf(flat), flat, params.id!, body); } }),
    define({ method: 'get', path: bookings, tag, roles, summary: 'Amenity bookings of your active flat', query: amenitySchemas.list, output: amenityOutputs.bookings, run: async ({ identity, query }) => flatBookings(scope(await home(identity)), query) }),
    define({ method: 'get', path: bookings + '/:id', tag, roles, summary: 'One booking', output: amenityOutputs.booking, run: async ({ identity, params }) => bookingDetail(scope(await home(identity)), params.id!) }),
    define({ method: 'post', path: bookings + '/:id/cancel', tag, roles, summary: 'Cancel a booking within the cancellation policy', body: amenitySchemas.cancel, output: amenityOutputs.booking, run: async ({ identity, params, body }) => { const flat = await home(identity); return cancelOwnBooking(actorOf(flat), scope(flat), params.id!, body.reason); } }),
  ];
}
