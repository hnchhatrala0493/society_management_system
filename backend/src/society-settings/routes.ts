import { z } from 'zod';
import { define } from '../core/routes.js';
import { HttpError } from '../http.js';
import { membershipContext, type Identity } from '../resident/service.js';
import { categories, categoryBody } from './config.js';
import { adminRequired, historyQuery, readSettings, requireSocietyAdmin, settingsHistory, updateSettings, type SettingsActor } from './service.js';

/** The society of the caller's active membership; nothing in the request can select another one. */
async function actorOf(identity: Identity): Promise<SettingsActor> {
  const { active, allowed } = await membershipContext(identity);
  if (!active && allowed.length) throw new HttpError(409, 'SELECT_MEMBERSHIP', 'Select one of your flats to continue');
  if (!active) throw adminRequired();
  await requireSocietyAdmin(identity.claims.sub, active.society.id);
  return { id: identity.claims.sub, societyId: active.society.id, source: 'RESIDENT_APP' };
}
const common = { tag: 'Society settings', roles: 'SOCIETY_ADMIN of the active society' };

export function societySettingsRoutes() {
  return [
    define({ method: 'get', path: '/society/settings', ...common, summary: 'All settings of your active society', run: async ({ identity }) => readSettings(await actorOf(identity)) }),
    define({ method: 'get', path: '/society/settings/history', ...common, summary: 'Who changed which setting, with the earlier and the new value', query: historyQuery, run: async ({ identity, query }) => settingsHistory(await actorOf(identity), query) }),
    ...categories.map(category => define({ method: 'put', path: '/society/settings/' + category.path, ...common, summary: 'Save the ' + category.title.toLowerCase() + ' settings', message: 'Settings saved',
      // Parsed strictly by updateSettings, after the role check. The documented shape is the same schema.
      body: z.unknown().meta(z.toJSONSchema(categoryBody(category), { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>), run: async ({ identity, body }) => updateSettings(await actorOf(identity), category, body) })),
  ];
}
