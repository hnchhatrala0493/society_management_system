import type { Request } from 'express';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import {
  archiveProvider, createProvider, listCategories, listProviders, providerDetail, serviceOutputs, serviceSchemas, setProviderStatus, updateProvider,
  type ServiceActor,
} from '../../../backend/src/society-services/service';
import { forbidden, requireActiveSociety, type Permission } from './access';
import { AuditLog } from './setup/models';

/*
 * Society service directory management.
 * - The society always comes from the administrator's active society; ids from another society answer 404.
 * - Viewing needs services:read. Changes need a Society Admin assignment plus services:manage.
 * - Every change is written to the audit log. Deleting archives the record.
 * - The logic lives in backend/src/society-services and is shared with the Resident API.
 */
type Identity = { claims: { sub: string }; adminActiveSocietyId?: string };
type Route = {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete'; path: string; body?: z.ZodType; output: z.ZodType; id?: true;
  queryParameters?: unknown[]; run: (actor: ServiceActor, req: Request) => Promise<unknown>;
};
const base = '/admin/society-services';
const query = (name: string, description: string, schema: object) => ({ name, in: 'query', required: false, description, schema });
const id = (req: Request) => objectId.parse(req.params.id);

export function societyServiceAdminRoutes(identity: (req: Request) => Promise<Identity>) {
  const entries: Route[] = [
    { method: 'get', path: '/service-categories', output: serviceOutputs.categories, run: () => listCategories() },
    { method: 'get', path: base, output: serviceOutputs.adminList, queryParameters: [
      query('status', 'active, inactive or all (default)', { type: 'string', enum: ['active', 'inactive', 'all'] }),
      query('categoryId', 'Only this category', { type: 'string', pattern: '^[a-f0-9]{24}$' }),
      query('search', 'Provider, service or category name, or contact digits', { type: 'string', maxLength: 60 }),
      query('page', 'Page number', { type: 'integer', minimum: 1 }), query('limit', 'Page size', { type: 'integer', minimum: 1, maximum: 100 }),
    ], run: (actor, req) => listProviders(actor.societyId, req.query) },
    { method: 'post', path: base, body: serviceSchemas.create, output: serviceOutputs.provider, run: (actor, req) => createProvider(actor, req.body) },
    { method: 'get', path: base + '/:id', id: true, output: serviceOutputs.provider, run: (actor, req) => providerDetail(actor.societyId, id(req)) },
    { method: 'put', path: base + '/:id', id: true, body: serviceSchemas.update, output: serviceOutputs.provider, run: (actor, req) => updateProvider(actor, id(req), req.body) },
    { method: 'patch', path: base + '/:id/status', id: true, body: serviceSchemas.status, output: serviceOutputs.provider, run: (actor, req) => setProviderStatus(actor, id(req), req.body) },
    { method: 'delete', path: base + '/:id', id: true, output: z.object({ id: z.string(), archived: z.literal(true) }), run: (actor, req) => archiveProvider(actor, id(req)) },
  ];
  return entries.map(entry => {
    const permission: Permission = entry.method === 'get' ? 'services:read' : 'services:manage';
    const list = entry.method === 'get' && entry.path === base;
    return {
      ...entry, authenticated: true, queryParameters: entry.queryParameters ?? [],
      permission: entry.method === 'get' ? permission : 'society administrator with ' + permission,
      async run(req: Request) {
        const { claims, adminActiveSocietyId } = await identity(req);
        const context = await requireActiveSociety(claims.sub, adminActiveSocietyId, permission);
        if (permission === 'services:manage' && context.role !== 'SOCIETY_ADMIN') throw forbidden();
        if (!list) z.strictObject({}).parse(req.query);
        return entry.run({ id: claims.sub, societyId: context.id, audit: async (action, resourceId, changedFields) => {
          await AuditLog.create({ actorId: claims.sub, actorRole: context.role, societyId: context.id, action,
            resourceType: 'SocietyServiceProvider', resourceId, changedFields });
        } }, req);
      },
    };
  });
}
