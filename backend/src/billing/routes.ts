import { define } from '../core/routes.js';
import { activeFlat } from '../household.js';
import { sendFile } from '../notices/routes.js';
import type { Identity } from '../resident/service.js';
import { billingOutputs, billingSchemas, invoiceDetail, receiptPdf, residentBilling, residentInvoices } from './service.js';

const tag = 'Maintenance billing';
const roles = 'approved resident of the flat';
async function home(identity: Identity) {
  const { societyId, flatId } = await activeFlat(identity, 'billing');
  return { societyId, flatId };
}

/** The maintenance bills of the active flat. They are issued, and payments recorded, through the Admin API (/admin/billing). */
export function billingRoutes() {
  const base = '/resident/maintenance';
  return [
    define({ method: 'get', path: base, tag, roles, summary: 'Maintenance plan of your society, the bill of this period and what is pending', output: billingOutputs.overview, run: async ({ identity }) => residentBilling(await home(identity)) }),
    define({ method: 'get', path: base + '/invoices', tag, roles, summary: 'Maintenance bills of your active flat', query: billingSchemas.residentList, output: billingOutputs.list, run: async ({ identity, query }) => residentInvoices(await home(identity), query) }),
    define({ method: 'get', path: base + '/invoices/:id', tag, roles, summary: 'One maintenance bill with its payments', output: billingOutputs.invoice, run: async ({ identity, params }) => invoiceDetail(await home(identity), params.id!) }),
    define({
      method: 'get', path: base + '/invoices/:id/receipts/:paymentId', tag, roles, summary: 'Receipt of a recorded payment (PDF)',
      run: async ({ identity, params, res }) => { sendFile(res, await receiptPdf(await home(identity), params.id!, params.paymentId!)); }
    }),
  ];
}
