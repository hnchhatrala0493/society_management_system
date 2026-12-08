import type { Request } from 'express';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import { adminHelper, adminHelpers, dailyHelpSchemas as schemas, decideHelper, helperAttendance, helperPhoto, helperReport, helperReportExport } from '../../../backend/src/daily-help/service';
import type { Actor } from '../../../backend/src/vehicles/service';
import type { Permission } from './access';
import { adminRoutes } from './notices-admin';
import { AuditLog } from './setup/models';

/*
 * Daily help of the administrator's active society.
 *   dailyHelp:read     list, details, attendance and reports
 *   dailyHelp:approve  approve and reject registrations
 *   dailyHelp:manage   suspend and reactivate
 * The logic is shared with the Resident API (backend/src/daily-help). Attendance is written only by the Guard API.
 */
type Identity = { claims: { sub: string }; adminActiveSocietyId?: string };
type Run = (actor: Actor, req: Request) => Promise<unknown>;
const id = (req: Request) => objectId.parse(req.params.id);
const none = z.strictObject({});
const object = z.looseObject({});

export function dailyHelpAdminRoutes(identity: (req: Request) => Promise<Identity>) {
  const base = '/admin/daily-help', item = base + '/:id';
  const get = (path: string, run: Run, query?: z.ZodObject, output: z.ZodType = object) => ({ method: 'get' as const, path, permission: 'dailyHelp:read' as Permission, query, output, run });
  const patch = (action: string, body: z.ZodType, permission: Permission, run: Run) => ({ method: 'patch' as const, path: item + '/' + action, permission, body, output: object, run });
  return adminRoutes<Actor>(identity, [
    get(base, (actor, req) => adminHelpers(actor.societyId, schemas.adminList.parse(req.query)), schemas.adminList),
    // Before /:id, which would otherwise take them.
    get(base + '/reports', (actor, req) => helperReport(actor.societyId, schemas.report.parse(req.query)), schemas.report),
    get(base + '/reports/export', async (actor, req) => {
      const found = await helperReportExport(actor.societyId, schemas.reportExport.parse(req.query));
      await actor.audit('daily_help.report_exported', 'DailyHelp', actor.societyId);
      return found;
    }, schemas.reportExport),
    get(item, (actor, req) => adminHelper(actor.societyId, id(req))),
    get(item + '/attendance', (actor, req) => helperAttendance({ societyId: actor.societyId }, id(req), schemas.attendance.parse(req.query)), schemas.attendance),
    get(item + '/photo', async (actor, req) => {
      const found = await helperPhoto({ societyId: actor.societyId }, id(req));
      return { mime: found.mime, content: found.content.toString('base64') };
    }, undefined, z.object({ mime: z.string(), content: z.string() })),
    patch('approve', schemas.approve, 'dailyHelp:approve', (actor, req) => decideHelper(actor, id(req), 'approve', schemas.approve.parse(req.body))),
    patch('reject', schemas.reason, 'dailyHelp:approve', (actor, req) => decideHelper(actor, id(req), 'reject', schemas.reason.parse(req.body))),
    patch('suspend', schemas.reason, 'dailyHelp:manage', (actor, req) => decideHelper(actor, id(req), 'suspend', schemas.reason.parse(req.body))),
    patch('reactivate', none, 'dailyHelp:manage', (actor, req) => { none.parse(req.body); return decideHelper(actor, id(req), 'reactivate'); }),
  ], (claims, context) => ({ id: claims.sub, societyId: context.id, audit: async (action, resourceType, resourceId, changedFields) => {
    await AuditLog.create({ actorId: claims.sub, actorRole: context.role, societyId: context.id, action, resourceType, resourceId, changedFields });
  } }));
}
