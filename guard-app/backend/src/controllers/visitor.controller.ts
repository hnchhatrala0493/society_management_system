import type { Services } from '../services';
import type { VisitorInput } from '../services/visitor.service';
import type { HandlerInput } from '../types';
import type { idParams } from '../validators/common';
import type { cancelBody, categoryPageQuery, historyQuery, updateVisitorBody, visitorListQuery } from '../validators/visitor.validators';

type P = typeof idParams;
const created = (result: { visitor: unknown; duplicate: boolean }, label: string) => ({ data: result.visitor, status: result.duplicate ? 200 : 201,
  message: result.duplicate ? `${label} already registered` : `${label} registered and approval requested` });

/** `categories` restricts a controller instance to e.g. deliveries or cabs while reusing the visitor workflow. */
export const visitorController = (s: Services, categories?: string[], label = 'Visitor') => ({
  create: async ({ ctx, body }: HandlerInput<unknown, undefined, undefined>) => created(await s.visitors.create(ctx, body as unknown as VisitorInput), label),
  list: async ({ ctx, query }: HandlerInput<undefined, typeof visitorListQuery, undefined>) =>
    ({ data: await s.visitors.list(ctx, { ...query, ...(categories ? { category: categories } : {}) }) }),
  get: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.get(ctx, params.id, categories) }),
  pending: async ({ ctx, query }: HandlerInput<undefined, typeof categoryPageQuery, undefined>) => ({ data: await s.visitors.pending(ctx, query) }),
  approved: async ({ ctx, query }: HandlerInput<undefined, typeof categoryPageQuery, undefined>) => ({ data: await s.visitors.approved(ctx, query) }),
  inside: async ({ ctx, query }: HandlerInput<undefined, typeof categoryPageQuery, undefined>) => ({ data: await s.visitors.inside(ctx, query) }),
  history: async ({ ctx, query }: HandlerInput<undefined, typeof historyQuery, undefined>) => ({ data: await s.visitors.history(ctx, query) }),
  update: async ({ ctx, params, body }: HandlerInput<typeof updateVisitorBody, undefined, P>) => ({ data: await s.visitors.update(ctx, params.id, body), message: `${label} updated` }),
  checkIn: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.checkIn(ctx, params.id, categories), message: `${label} checked in` }),
  checkOut: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.checkOut(ctx, params.id, categories), message: `${label} checked out` }),
  cancel: async ({ ctx, params, body }: HandlerInput<typeof cancelBody, undefined, P>) => ({ data: await s.visitors.cancel(ctx, params.id, body.reason), message: `${label} cancelled` }),
  requestApproval: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.requestApproval(ctx, params.id, false), message: 'Approval requested' }),
  resendApproval: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.requestApproval(ctx, params.id, true), message: 'Approval request resent' }),
  cancelApproval: async ({ ctx, params, body }: HandlerInput<typeof cancelBody, undefined, P>) => ({ data: await s.visitors.cancel(ctx, params.id, body.reason, true), message: 'Approval request cancelled' }),
  approvalStatus: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.approvalStatus(ctx, params.id) }),
});
