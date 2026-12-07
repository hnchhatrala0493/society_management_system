import { z } from 'zod';
import { define } from '../core/routes.js';
import { HttpError } from '../http.js';
import { membershipContext } from '../resident/service.js';
import { listCategories, residentProviders, serviceOutputs, serviceSchemas } from './service.js';

const tag = 'Service Directory';

/** Resident App service directory. Providers are managed through the Admin Web API (/admin/society-services). */
export function societyServiceRoutes() {
  return [
    define({ method: 'get', path: '/service-categories', tag, summary: 'Active service categories in display order',
      query: z.strictObject({}), output: serviceOutputs.categories, run: () => listCategories() }),
    define({ method: 'get', path: '/resident/society-services', tag, roles: 'approved resident',
      summary: "Active service providers of the resident's society that cover the resident's block",
      query: serviceSchemas.residentList, output: serviceOutputs.residentList, run: async ({ identity, query }) => {
        const { active, allowed } = await membershipContext(identity);
        if (!active && allowed.length) throw new HttpError(409, 'SELECT_MEMBERSHIP', 'Select one of your flats to continue');
        if (!active) throw new HttpError(403, 'MEMBERSHIP_REQUIRED', 'An approved membership is required');
        return residentProviders({ society: active.society, blockId: active.block.id }, query);
      } }),
  ];
}
