import type { Request } from 'express';
import { z } from 'zod';
import { categories, categoryBody } from '../../../backend/src/society-settings/config';
import { adminRequired, historyQuery, readSettings, settingsHistory, updateSettings, type SettingsActor } from '../../../backend/src/society-settings/service';
import { requireActiveSociety } from './access';

/*
 * Society Settings of the administrator's active society (backend/src/society-settings). SOCIETY_ADMIN only: the society comes
 * from the session, and the shared service checks the role again against the stored grant.
 */
type Identity = { claims: { sub: string }; adminActiveSocietyId?: string };
const base = '/admin/society-settings';
const record = z.record(z.string(), z.unknown());

export function societySettingsAdminRoutes(identity: (req: Request) => Promise<Identity>) {
  const actorOf = async (req: Request): Promise<SettingsActor> => {
    const { claims, adminActiveSocietyId } = await identity(req);
    const context = await requireActiveSociety(claims.sub, adminActiveSocietyId);
    if (context.role !== 'SOCIETY_ADMIN') throw adminRequired();
    return { id: claims.sub, societyId: context.id, source: 'ADMIN_WEB' };
  };
  const common = { authenticated: true, permission: 'SOCIETY_ADMIN of the active society', output: record };
  const parameters = ['page', 'limit', 'category'].map(name => ({ name, in: 'query', required: false, schema: { type: name === 'category' ? 'string' : 'integer' } }));
  return [
    { ...common, method: 'get' as const, path: base, queryParameters: [], run: async (req: Request) => readSettings(await actorOf(req)) },
    { ...common, method: 'get' as const, path: base + '/history', queryParameters: parameters, run: async (req: Request) => { const actor = await actorOf(req); return settingsHistory(actor, historyQuery.parse(req.query)); } },
    ...categories.map(category => ({ ...common, method: 'put' as const, path: base + '/' + category.path, queryParameters: [], body: categoryBody(category),
      run: async (req: Request) => updateSettings(await actorOf(req), category, req.body) })),
  ];
}
