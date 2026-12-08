import { z } from 'zod';
import { define, type Limiter, type RouteContext } from '../core/routes.js';
import { activeFlat, householdRights, requireHousehold, type ActiveFlat } from '../household.js';
import { imageTypes } from '../media.js';
import { sendFile } from '../notices/routes.js';
import { audit } from '../platform/models.js';
import type { Identity } from '../resident/service.js';
import type { Actor } from '../vehicles/service.js';
import {
  attendanceOut, createHelper, dailyHelpSchemas, getHelper, helperAttendance, helperOut, helperPhoto, helperQr, issueHelperQr, listHelpers, listOut, requestSuspension, revokeHelperQr, saveHelperPhoto, setHelperActive, updateHelper,
} from './service.js';

/*
 * Daily help of the resident's active flat. Everybody in the flat may look; an owner or the primary member (household.ts)
 * changes things. Administrators use /admin/daily-help and guards /guard/daily-help.
 */
const tag = 'Daily help';
const anyone = 'approved resident of the flat';
const manager = 'owner or primary member of the flat (daily-help:manage)';
const none = z.strictObject({});
const qr = z.object({ token: z.string().nullable(), expiresAt: z.string().nullable() });
const actorOf = (flat: ActiveFlat): Actor => ({ id: flat.userId, societyId: flat.societyId,
  audit: (action, resourceType, resourceId, changedFields) => audit({ societyId: flat.societyId, actorId: flat.userId, action, resourceType, resourceId, ...(changedFields && { changedFields }) }) });
const view = (identity: Identity) => activeFlat(identity, 'dailyHelp');
async function manage(identity: Identity) {
  const flat = await view(identity);
  await requireHousehold(flat, 'canManageDailyHelp');
  return flat;
}
const home = (flat: ActiveFlat) => ({ societyId: flat.societyId, flatId: flat.flatId });

export function dailyHelpRoutes(limit: Limiter) {
  const base = '/resident/daily-help', item = base + '/:id';
  const switchTo = (active: boolean) => async ({ identity, params }: RouteContext) => { const flat = await manage(identity); return setHelperActive(actorOf(flat), home(flat), params.id!, active); };
  return [
    define({ method: 'get', path: base, tag, roles: anyone, summary: 'Daily help of your active flat, with counts', query: dailyHelpSchemas.list, output: listOut, run: async ({ identity, query }) => {
      const flat = await view(identity);
      const [found, rights] = await Promise.all([listHelpers(home(flat), query), householdRights(flat)]);
      return { ...found, canManage: rights.canManageDailyHelp };
    } }),
    define({ method: 'post', path: base, tag, roles: manager, status: 201, summary: 'Register a helper; they wait for the society office to approve them', body: dailyHelpSchemas.create, output: helperOut, run: async ({ identity, body }) => {
      const flat = await manage(identity);
      await limit('daily-help-create', flat.userId, 30, 3600);
      return createHelper(actorOf(flat), home(flat), body);
    } }),
    define({ method: 'get', path: item, tag, roles: anyone, summary: 'One helper. Contact and identity details only for those who may manage', output: helperOut.extend({ canManage: z.boolean() }), run: async ({ identity, params }) => {
      const flat = await view(identity), rights = await householdRights(flat);
      return { ...await getHelper(home(flat), params.id!, rights.canManageDailyHelp), canManage: rights.canManageDailyHelp };
    } }),
    define({ method: 'patch', path: item, tag, roles: manager, summary: 'Edit a helper. Changing who they are asks for approval again', body: dailyHelpSchemas.update, output: helperOut,
      run: async ({ identity, params, body }) => { const flat = await manage(identity); return updateHelper(actorOf(flat), home(flat), params.id!, body); } }),
    define({ method: 'patch', path: item + '/deactivate', tag, roles: manager, summary: 'Stop a helper from entering for your flat', body: none, output: helperOut, run: switchTo(false) }),
    define({ method: 'patch', path: item + '/reactivate', tag, roles: manager, summary: 'Allow a helper again', body: none, output: helperOut, run: switchTo(true) }),
    define({ method: 'post', path: item + '/suspension-request', tag, roles: manager, summary: 'Ask the society office to suspend a helper', body: dailyHelpSchemas.suspensionRequest, output: helperOut,
      run: async ({ identity, params, body }) => { const flat = await manage(identity); return requestSuspension(actorOf(flat), home(flat), params.id!, body.reason); } }),
    define({ method: 'get', path: item + '/attendance', tag, roles: anyone, summary: 'Entries and exits of a helper, the current month by default', query: dailyHelpSchemas.attendance, output: attendanceOut,
      run: async ({ identity, params, query }) => helperAttendance(home(await view(identity)), params.id!, query) }),
    define({ method: 'post', path: item + '/photo', tag, roles: manager, status: 201, summary: 'Add or replace the photo (JPEG, PNG or WebP, up to 512 KB, raw image body)', upload: { types: imageTypes, limit: '512kb' },
      run: async ({ identity, params, req }) => { const flat = await manage(identity); return saveHelperPhoto(actorOf(flat), home(flat), params.id!, req.body as Buffer); } }),
    define({ method: 'get', path: item + '/photo', tag, roles: anyone, summary: 'Photo of a helper of your flat', run: async ({ identity, params, res }) => { sendFile(res, await helperPhoto(home(await view(identity)), params.id!)); } }),
    define({ method: 'get', path: item + '/qr', tag, roles: manager, summary: 'The current entry QR code, if there is one', output: qr, run: async ({ identity, params }) => helperQr(home(await manage(identity)), params.id!) }),
    define({ method: 'post', path: item + '/qr', tag, roles: manager, status: 201, summary: 'Create an entry QR code valid for 30 days; an earlier one stops working', body: none, output: qr, run: async ({ identity, params }) => {
      const flat = await manage(identity);
      await limit('daily-help-qr', flat.userId, 20, 3600);
      return issueHelperQr(actorOf(flat), home(flat), params.id!);
    } }),
    define({ method: 'delete', path: item + '/qr', tag, roles: manager, summary: 'Revoke the entry QR code', output: qr, run: async ({ identity, params }) => { const flat = await manage(identity); return revokeHelperQr(actorOf(flat), home(flat), params.id!); } }),
  ];
}
