import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import { HttpError } from '../../../backend/src/http';
import { Notice } from '../../../backend/src/resident/models';
import {
  addAttachment, adminAttachment, adminNotice, adminNotices, archiveNotice, createNotice, noticeOutputs, noticeReadStats, noticeSchemas, publishNotice, removeAttachment, unpublishNotice, updateNotice, type NoticeActor,
} from '../../../backend/src/notices/service';
import { forbidden, requireActiveSociety, type Permission } from './access';
import { inputs, zonedInstant } from './admin-actions';
import { localDay, shiftDay } from './dashboard.service';
import { AuditLog } from './setup/models';

/*
 * Notice board management for the administrator's active society. The logic is shared with the Resident API
 * (backend/src/notices). Permissions: notices:read, notices:create, notices:update, notices:publish, notices:archive.
 * Publishing while creating needs both notices:create and notices:publish.
 */
type Identity = { claims: { sub: string }; adminActiveSocietyId?: string };
type Context = Awaited<ReturnType<typeof requireActiveSociety>>;
type Route = { method: 'get' | 'post' | 'patch' | 'delete'; path: string; permission: Permission; body?: z.ZodType; query?: z.ZodObject; output: z.ZodType;
  run: (actor: NoticeActor, req: Request, context: Context) => Promise<unknown> };
const base = '/admin/notices';
const id = (req: Request) => objectId.parse(req.params.id);
const file = (req: Request) => objectId.parse(req.params.recordId);
const none = z.strictObject({});
/** The dashboard quick action's form: publishes at once and is safe to send twice (submissionId). */
const quick = inputs.notice;
const body = z.union([quick, noticeSchemas.create]);

async function create(actor: NoticeActor, req: Request, context: Context) {
  const input = body.parse(req.body);
  const publishes = 'submissionId' in input || input.status === 'PUBLISHED';
  if (publishes && !context.permissions.includes('notices:publish')) throw forbidden();
  if (!('submissionId' in input)) return createNotice(actor, input);
  if (input.expiresOn && input.expiresOn <= localDay(context.timezone)) throw new HttpError(400, 'INVALID_DATE', 'The expiry date must be after today');
  const recordId = new Types.ObjectId(createHash('sha256').update(JSON.stringify(['admin-action', 'notice', context.id, actor.id, input.submissionId])).digest('hex').slice(0, 24));
  if (await Notice.exists({ _id: recordId, societyId: context.id })) return adminNotice(context.id, String(recordId));
  try {
    return await createNotice(actor, noticeSchemas.create.parse({ title: input.title, description: input.body, category: input.category, status: 'PUBLISHED',
      ...(input.blockId && { targetAudience: 'SELECTED_BLOCKS', targetBlockIds: [input.blockId] }),
      ...(input.expiresOn && { expiryAt: zonedInstant(shiftDay(input.expiresOn, 1), '00:00', context.timezone).toISOString() }) }), recordId);
  } catch (error) {
    if (typeof error === 'object' && error && 'code' in error && error.code === 11000) return adminNotice(context.id, String(recordId));
    throw error;
  }
}

/** Moving the time of a published notice shows or hides it, which is publishing. */
async function update(actor: NoticeActor, req: Request, context: Context) {
  const input = noticeSchemas.update.parse(req.body);
  if (input.publishAt !== undefined && !context.permissions.includes('notices:publish') && (await adminNotice(actor.societyId, id(req))).status === 'PUBLISHED') throw forbidden();
  return updateNotice(actor, id(req), input);
}

export function noticeAdminRoutes(identity: (req: Request) => Promise<Identity>) {
  const entries: Route[] = [
    { method: 'get', path: base, permission: 'notices:read', query: noticeSchemas.adminList, output: noticeOutputs.adminList, run: (actor, req) => adminNotices(actor.societyId, noticeSchemas.adminList.parse(req.query)) },
    { method: 'post', path: base, permission: 'notices:create', body, output: noticeOutputs.admin, run: create },
    { method: 'get', path: base + '/:id', permission: 'notices:read', output: noticeOutputs.admin, run: (actor, req) => adminNotice(actor.societyId, id(req)) },
    { method: 'patch', path: base + '/:id', permission: 'notices:update', body: noticeSchemas.update, output: noticeOutputs.admin, run: update },
    { method: 'post', path: base + '/:id/publish', permission: 'notices:publish', body: noticeSchemas.publish, output: noticeOutputs.admin, run: (actor, req) => publishNotice(actor, id(req), noticeSchemas.publish.parse(req.body)) },
    { method: 'post', path: base + '/:id/unpublish', permission: 'notices:publish', body: none, output: noticeOutputs.admin, run: (actor, req) => unpublishNotice(actor, id(req)) },
    { method: 'post', path: base + '/:id/archive', permission: 'notices:archive', body: none, output: noticeOutputs.admin, run: (actor, req) => archiveNotice(actor, id(req)) },
    { method: 'get', path: base + '/:id/read-stats', permission: 'notices:read', output: noticeOutputs.stats, run: (actor, req) => noticeReadStats(actor.societyId, id(req)) },
    { method: 'post', path: base + '/:id/attachments', permission: 'notices:update', body: noticeSchemas.attachment, output: noticeOutputs.admin, run: (actor, req) => addAttachment(actor, id(req), noticeSchemas.attachment.parse(req.body)) },
    { method: 'get', path: base + '/:id/attachments/:recordId', permission: 'notices:read', output: z.object({ name: z.string(), mime: z.string(), content: z.string() }), run: async (actor, req) => {
      const found = await adminAttachment(actor.societyId, id(req), file(req));
      return { ...found, content: found.content.toString('base64') };
    } },
    { method: 'delete', path: base + '/:id/attachments/:recordId', permission: 'notices:update', output: noticeOutputs.admin, run: (actor, req) => removeAttachment(actor, id(req), file(req)) },
  ];
  return adminRoutes(identity, entries, (claims, context) => ({ id: claims.sub, role: context.role, societyId: context.id, audit: async (action: string, resourceId: string, changedFields?: string[]) => {
    await AuditLog.create({ actorId: claims.sub, actorRole: context.role, societyId: context.id, action, resourceType: 'Notice', resourceId, changedFields });
  } }));
}

/** Turns route entries into portal routes: active society, permission, strict query, then the handler. */
export function adminRoutes<A>(identity: (req: Request) => Promise<Identity>, entries: { method: 'get' | 'post' | 'patch' | 'delete'; path: string; permission: Permission; body?: z.ZodType; query?: z.ZodObject; output: z.ZodType;
  run: (actor: A, req: Request, context: Context) => Promise<unknown> }[], actorFor: (claims: { sub: string }, context: Context) => A) {
  return entries.map(entry => {
    const properties = entry.query ? (z.toJSONSchema(entry.query, { io: 'input', unrepresentable: 'any' }) as { properties?: Record<string, object> }).properties ?? {} : {};
    const record = { name: 'recordId', in: 'path', required: true, schema: z.toJSONSchema(objectId) };
    return { method: entry.method, path: entry.path, permission: entry.permission, body: entry.body, output: entry.output, id: entry.path.includes(':id'), authenticated: true,
      queryParameters: [...(entry.path.includes(':recordId') ? [record] : []), ...Object.entries(properties).map(([name, schema]) => ({ name, in: 'query', required: false, schema }))],
      async run(req: Request) {
        const { claims, adminActiveSocietyId } = await identity(req);
        const context = await requireActiveSociety(claims.sub, adminActiveSocietyId, entry.permission);
        if (!entry.query) none.parse(req.query);
        return entry.run(actorFor(claims, context), req, context);
      } };
  });
}
