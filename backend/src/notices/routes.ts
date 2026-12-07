import { z } from 'zod';
import type { Response } from 'express';
import { allows, authorityFor, forbidden } from '../access/authority.js';
import { define } from '../core/routes.js';
import { activeFlat } from '../household.js';
import type { Identity } from '../resident/service.js';
import { markNoticeRead, noticeOutputs, noticeSchemas, residentAttachment, residentNotice, residentNotices } from './service.js';

const tag = 'Notice board';
const roles = 'approved resident with notices:read';
export function sendFile(res: Response, file: { mime: string; content: Buffer; name?: string }) {
  res.set({ 'Content-Type': file.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': file.name ? `inline; filename="${file.name.replace(/[^\w .()-]/g, '_')}"` : 'inline' });
  res.send(file.content);
}
async function reader(identity: Identity) {
  const flat = await activeFlat(identity, 'notices');
  if (!allows(await authorityFor(flat.userId, flat.societyId), 'notices:read', flat.flatId)) throw forbidden();
  return flat;
}

/** Resident notice board. Notices are managed through the Admin API (/admin/notices). */
export function noticeRoutes() {
  return [
    define({ method: 'get', path: '/resident/notices', tag, roles, summary: 'Published notices addressed to you in the active society, pinned first', query: noticeSchemas.residentList,
      output: noticeOutputs.residentList, run: async ({ identity, query }) => residentNotices(await reader(identity), query) }),
    define({ method: 'get', path: '/resident/notices/:id', tag, roles, summary: 'One notice', output: noticeOutputs.resident,
      run: async ({ identity, params }) => residentNotice(await reader(identity), params.id!) }),
    define({ method: 'post', path: '/resident/notices/:id/read', tag, roles, summary: 'Mark a notice as read (repeating it changes nothing)', body: z.strictObject({}), output: noticeOutputs.read,
      run: async ({ identity, params }) => markNoticeRead(await reader(identity), params.id!) }),
    define({ method: 'get', path: '/resident/notices/:id/attachments/:attachmentId', tag, roles, summary: 'Download a notice attachment (image or PDF)',
      run: async ({ identity, params, res }) => { sendFile(res, await residentAttachment(await reader(identity), params.id!, params.attachmentId!)); } }),
  ];
}
