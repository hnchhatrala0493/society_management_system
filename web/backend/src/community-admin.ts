import type { Request } from 'express';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import {
  adminBookings, amenityDetail, amenitySchemas, approveBooking, bookingDetail, closeBooking, createAmenity, listAmenities, loadAmenity, remarkBooking, updateAmenity,
} from '../../../backend/src/amenities/service';
import { adminInvoices, adminSettings, billingSchemas, cancelInvoice, invoiceDetail, issuePeriod, receiptPdf, recordPayment, reversePayment, saveSettings } from '../../../backend/src/billing/service';
import { adminCheckIn, adminEvent, adminEvents, adminRsvps, cancelEvent, completeEvent, createEvent, eventSchemas, loadEvent, publishEvent, recordRsvpPayment, updateEvent } from '../../../backend/src/events/service';
import { readMedia, saveMedia, type MediaKind } from '../../../backend/src/media';
import type { Actor } from '../../../backend/src/vehicles/service';
import type { Permission } from './access';
import { adminRoutes } from './notices-admin';
import { AuditLog } from './setup/models';

/*
 * Maintenance billing, events and amenities of the administrator's active society.
 *   billing:read     view settings and invoices      billing:manage    change settings, issue invoices, record payments
 *   events:read      view published events           events:manage     create, publish, cancel, RSVPs and attendance
 *   amenities:read   view bookings                   amenities:manage  configure amenities and decide bookings
 * The logic is shared with the Resident API (backend/src/billing, events, amenities).
 */
type Identity = { claims: { sub: string }; adminActiveSocietyId?: string };
type Run = (actor: Actor, req: Request) => Promise<unknown>;
const id = (req: Request) => objectId.parse(req.params.id);
const record = (req: Request) => objectId.parse(req.params.recordId);
const none = z.strictObject({});
const object = z.looseObject({});
const file = z.object({ mime: z.string(), content: z.string() });
const encoded = (found: { mime: string; content: Buffer; name?: string }) => ({ mime: found.mime, content: found.content.toString('base64') });

export function communityAdminRoutes(identity: (req: Request) => Promise<Identity>) {
  const get = (permission: Permission, path: string, run: Run, query?: z.ZodObject, output: z.ZodType = object) => ({ method: 'get' as const, path, permission, query, output, run });
  const write = (permission: Permission, method: 'post' | 'patch', path: string, body: z.ZodType, run: Run) => ({ method, path, permission, body, output: object, run });
  /** One image per record: upload as base64 JSON, like notice attachments. */
  const images = (kind: MediaKind, base: string, read: Permission, manage: Permission, exists: (societyId: string, recordId: string) => Promise<unknown>) => [
    get(read, base + '/:id/image', async (actor, req) => { await exists(actor.societyId, id(req)); return encoded(await readMedia(kind, actor.societyId, id(req))); }, undefined, file),
    write(manage, 'post', base + '/:id/image', eventSchemas.image, async (actor, req) => {
      const { content } = eventSchemas.image.parse(req.body);
      await exists(actor.societyId, id(req));
      await saveMedia(kind, { societyId: actor.societyId, ownerId: id(req), uploadedBy: actor.id }, Buffer.from(content, 'base64'));
      await actor.audit(kind.toLowerCase() + '.image.saved', kind, id(req));
      return { id: id(req), hasImage: true };
    }),
  ];
  const billing = '/admin/billing', events = '/admin/events', amenities = '/admin/amenity-settings', bookings = '/admin/amenity-bookings';
  return adminRoutes<Actor>(identity, [
    get('billing:read', billing + '/settings', actor => adminSettings(actor.societyId)),
    write('billing:manage', 'post', billing + '/settings', billingSchemas.settings, (actor, req) => saveSettings(actor, billingSchemas.settings.parse(req.body))),
    write('billing:manage', 'post', billing + '/invoices', billingSchemas.issue, (actor, req) => issuePeriod(actor, billingSchemas.issue.parse(req.body).periodStart)),
    get('billing:read', billing + '/invoices', (actor, req) => adminInvoices(actor.societyId, billingSchemas.adminList.parse(req.query)), billingSchemas.adminList),
    get('billing:read', billing + '/invoices/:id', (actor, req) => invoiceDetail({ societyId: actor.societyId }, id(req))),
    write('billing:manage', 'post', billing + '/invoices/:id/payments', billingSchemas.payment, (actor, req) => recordPayment(actor, id(req), billingSchemas.payment.parse(req.body))),
    write('billing:manage', 'post', billing + '/invoices/:id/payments/:recordId/reverse', billingSchemas.reason, (actor, req) => reversePayment(actor, id(req), record(req), billingSchemas.reason.parse(req.body).reason)),
    get('billing:read', billing + '/invoices/:id/receipts/:recordId', async (actor, req) => encoded(await receiptPdf({ societyId: actor.societyId }, id(req), record(req))), undefined, file),
    write('billing:manage', 'post', billing + '/invoices/:id/cancel', billingSchemas.reason, (actor, req) => cancelInvoice(actor, id(req), billingSchemas.reason.parse(req.body).reason)),

    get('events:manage', events, (actor, req) => adminEvents(actor.societyId, eventSchemas.adminList.parse(req.query)), eventSchemas.adminList),
    write('events:manage', 'post', events, eventSchemas.create, (actor, req) => createEvent(actor, eventSchemas.create.parse(req.body))),
    get('events:manage', events + '/:id', (actor, req) => adminEvent(actor.societyId, id(req))),
    write('events:manage', 'patch', events + '/:id', eventSchemas.update, (actor, req) => updateEvent(actor, id(req), eventSchemas.update.parse(req.body))),
    write('events:manage', 'post', events + '/:id/publish', none, (actor, req) => { none.parse(req.body); return publishEvent(actor, id(req)); }),
    write('events:manage', 'post', events + '/:id/cancel', eventSchemas.cancel, (actor, req) => cancelEvent(actor, id(req), eventSchemas.cancel.parse(req.body).reason)),
    write('events:manage', 'post', events + '/:id/complete', none, (actor, req) => { none.parse(req.body); return completeEvent(actor, id(req)); }),
    ...images('EVENT', events, 'events:manage', 'events:manage', loadEvent),
    get('events:manage', events + '/:id/rsvps', (actor, req) => adminRsvps(actor.societyId, id(req), eventSchemas.rsvpList.parse(req.query)), eventSchemas.rsvpList),
    write('events:manage', 'post', events + '/:id/rsvps/:recordId/check-in', eventSchemas.checkIn, (actor, req) => adminCheckIn(actor, id(req), record(req), eventSchemas.checkIn.parse(req.body).persons)),
    write('events:manage', 'post', events + '/:id/rsvps/:recordId/payment', eventSchemas.payment, (actor, req) => recordRsvpPayment(actor, id(req), record(req), eventSchemas.payment.parse(req.body).reference)),

    get('amenities:read', amenities, actor => listAmenities(actor.societyId)),
    write('amenities:manage', 'post', amenities, amenitySchemas.create, (actor, req) => createAmenity(actor, amenitySchemas.create.parse(req.body))),
    get('amenities:read', amenities + '/:id', (actor, req) => amenityDetail(actor.societyId, id(req))),
    write('amenities:manage', 'patch', amenities + '/:id', amenitySchemas.update, (actor, req) => updateAmenity(actor, id(req), amenitySchemas.update.parse(req.body))),
    ...images('AMENITY', amenities, 'amenities:read', 'amenities:manage', loadAmenity),
    get('amenities:read', bookings, (actor, req) => adminBookings(actor.societyId, amenitySchemas.adminList.parse(req.query)), amenitySchemas.adminList),
    get('amenities:read', bookings + '/:id', (actor, req) => bookingDetail({ societyId: actor.societyId }, id(req))),
    write('amenities:manage', 'post', bookings + '/:id/approve', amenitySchemas.approve, (actor, req) => approveBooking(actor, id(req), amenitySchemas.approve.parse(req.body).remarks)),
    write('amenities:manage', 'post', bookings + '/:id/reject', amenitySchemas.reason, (actor, req) => closeBooking(actor, id(req), 'REJECTED', amenitySchemas.reason.parse(req.body).reason)),
    write('amenities:manage', 'post', bookings + '/:id/cancel', amenitySchemas.reason, (actor, req) => closeBooking(actor, id(req), 'CANCELLED', amenitySchemas.reason.parse(req.body).reason)),
    write('amenities:manage', 'post', bookings + '/:id/remarks', amenitySchemas.remarks, (actor, req) => remarkBooking(actor, id(req), amenitySchemas.remarks.parse(req.body).remarks)),
  ], (claims, context) => ({ id: claims.sub, societyId: context.id, audit: async (action, resourceType, resourceId, changedFields) => {
    await AuditLog.create({ actorId: claims.sub, actorRole: context.role, societyId: context.id, action, resourceType, resourceId, changedFields });
  } }));
}
