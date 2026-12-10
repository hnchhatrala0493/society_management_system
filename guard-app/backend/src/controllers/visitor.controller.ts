import type { Services } from '../services';
import type { VisitorInput } from '../services/visitor.service';
import type { HandlerInput } from '../types';
import type { idParams } from '../validators/common';
import type { expectedVisitorsQuery } from '../validators/operations.validators';
import type { cancelBody, categoryPageQuery, checkOutBody, historyQuery, insideQuery, invitationCheckInBody, manualCheckInBody, qrRefuseBody, qrValidateBody, updateVisitorBody, visitorListQuery } from '../validators/visitor.validators';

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
  inside: async ({ ctx, query }: HandlerInput<undefined, typeof insideQuery, undefined>) => ({ data: await s.visitors.inside(ctx, query) }),
  history: async ({ ctx, query }: HandlerInput<undefined, typeof historyQuery, undefined>) => ({ data: await s.visitors.history(ctx, query) }),
  update: async ({ ctx, params, body }: HandlerInput<typeof updateVisitorBody, undefined, P>) => ({ data: await s.visitors.update(ctx, params.id, body), message: `${label} updated` }),
  checkIn: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.checkIn(ctx, params.id, categories), message: `${label} checked in` }),
  checkOut: async ({ ctx, params, body }: HandlerInput<typeof checkOutBody, undefined, P>) => ({ data: await s.visitors.checkOut(ctx, params.id, categories, body), message: `${label} checked out` }),
  validateQr: async ({ ctx, body }: HandlerInput<typeof qrValidateBody, undefined, undefined>) => {
    await s.limiter.consume('qr-validate', ctx.userId, 30, 60);
    return { data: await s.passes.validateQr(ctx, body.qrToken ? { token: body.qrToken } : { code: body.entryCode! }, body.intent), message: 'QR code is valid' };
  },
  refuse: async ({ ctx, body }: HandlerInput<typeof qrRefuseBody, undefined, undefined>) => {
    await s.limiter.consume('qr-refuse', ctx.userId, 30, 60);
    return { data: await s.passes.refuse(ctx, body), message: 'Entry refused. The household has been told.' };
  },
  admit: async ({ ctx, body }: HandlerInput<typeof invitationCheckInBody, undefined, undefined>) => ({ data: await s.passes.admit(ctx, body), message: 'Visitor checked in' }),
  manualCheckIn: async ({ ctx, body }: HandlerInput<typeof manualCheckInBody, undefined, undefined>) => {
    const { duplicate, ...data } = await s.visitors.manualCheckIn(ctx, body);
    return { data, status: duplicate ? 200 : 201, message: data.checkedIn ? 'Visitor checked in' : 'Waiting for the resident to approve' };
  },
  invitationPhoto: async ({ ctx, params, res }: HandlerInput<undefined, undefined, P>) => {
    res.set('Cache-Control', 'private, no-store');
    return { data: await s.passes.photo(ctx, params.id) };
  },
  photo: async ({ ctx, params, res }: HandlerInput<undefined, undefined, P>) => {
    res.set('Cache-Control', 'private, no-store');
    return { data: await s.visitors.photo(ctx, params.id) };
  },
  expected: async ({ ctx, query }: HandlerInput<undefined, typeof expectedVisitorsQuery, undefined>) => ({ data: await s.passes.expected(ctx, query, true) }),
  confirmPreCheckout: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.confirmPreCheckout(ctx, params.id),
    message: 'Departure noted. Record the exit when the visitor leaves.' }),
  cancel: async ({ ctx, params, body }: HandlerInput<typeof cancelBody, undefined, P>) => ({ data: await s.visitors.cancel(ctx, params.id, body.reason), message: `${label} cancelled` }),
  requestApproval: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.requestApproval(ctx, params.id, false), message: 'Approval requested' }),
  resendApproval: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.requestApproval(ctx, params.id, true), message: 'Approval request resent' }),
  cancelApproval: async ({ ctx, params, body }: HandlerInput<typeof cancelBody, undefined, P>) => ({ data: await s.visitors.cancel(ctx, params.id, body.reason, true), message: 'Approval request cancelled' }),
  approvalStatus: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.visitors.approvalStatus(ctx, params.id) }),
});
