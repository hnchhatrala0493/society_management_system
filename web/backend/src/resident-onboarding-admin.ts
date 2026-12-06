import type { ClientSession } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import {
  approveRequest, listRequests, rejectRequest, requestDetail, requestInformation, reviewOutputs, reviewSchemas, type Reviewer,
} from '../../../backend/src/resident-onboarding/review';
import { forbidden, requireActiveSociety, type Permission } from './access';
import { AuditLog } from './setup/models';

/*
 * Resident request review for the society office (new resident onboarding and legacy join requests).
 * - The society always comes from the administrator's active society; ids from another society answer 404.
 * - Reading needs residents:read. Decisions need a Society Admin assignment plus residents:approve (approve,
 *   request information) or residents:reject (reject), the same rule as PATCH /admin/residents/:id/approval,
 *   which stays unchanged.
 * - The decision logic lives in backend/src/resident-onboarding/review.ts and is shared, not duplicated.
 */
type Identity = { claims: { sub: string }; adminActiveSocietyId?: string; platform?: boolean };
type Context = Awaited<ReturnType<typeof requireActiveSociety>>;
type Route = {
  method: 'get' | 'post'; path: string; permission: Permission; decision?: true; body?: z.ZodType; output: z.ZodType; id?: true;
  queryParameters: unknown[]; run: (reviewer: Reviewer, req: Request) => Promise<unknown>;
};

const base = '/admin/resident-onboarding/requests';
const query = (name: string, description: string, schema: object) => ({ name, in: 'query', required: false, description, schema });

export function residentOnboardingAdminRoutes(identity: (req: Request) => Promise<Identity>) {
  const entries: Route[] = [
    { method: 'get', path: base, permission: 'residents:read', output: reviewOutputs.list,
      queryParameters: [
        query('status', 'OPEN (pending + needs information, default), PENDING, NEEDS_INFORMATION, APPROVED, REJECTED, CANCELLED or ALL',
          { type: 'string', enum: ['OPEN', 'PENDING', 'NEEDS_INFORMATION', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL'] }),
        query('q', 'Name, mobile digits, flat number or request reference', { type: 'string', maxLength: 60 }),
        query('page', 'Page number', { type: 'integer', minimum: 1 }), query('limit', 'Page size', { type: 'integer', minimum: 1, maximum: 100 }),
      ],
      run: (reviewer, req) => listRequests(reviewer.societyId, req.query) },
    { method: 'get', path: base + '/:id', id: true, permission: 'residents:read', output: reviewOutputs.detail, queryParameters: [],
      run: (reviewer, req) => { z.strictObject({}).parse(req.query); return requestDetail(reviewer.societyId, objectId.parse(req.params.id)); } },
    { method: 'post', path: base + '/:id/approve', id: true, permission: 'residents:approve', decision: true, body: reviewSchemas.approve,
      output: reviewOutputs.detail, queryParameters: [], run: (reviewer, req) => approveRequest(reviewer, objectId.parse(req.params.id), req.body) },
    { method: 'post', path: base + '/:id/reject', id: true, permission: 'residents:reject', decision: true, body: reviewSchemas.reject,
      output: reviewOutputs.detail, queryParameters: [], run: (reviewer, req) => rejectRequest(reviewer, objectId.parse(req.params.id), req.body) },
    { method: 'post', path: base + '/:id/request-information', id: true, permission: 'residents:approve', decision: true,
      body: reviewSchemas.requestInformation, output: reviewOutputs.detail, queryParameters: [],
      run: (reviewer, req) => requestInformation(reviewer, objectId.parse(req.params.id), req.body) },
  ];

  const reviewerFor = (actorId: string, context: Context): Reviewer => ({
    id: actorId, societyId: context.id,
    audit: async (action: string, membershipId: string, session?: ClientSession) => {
      await AuditLog.create([{ actorId, actorRole: context.role, societyId: context.id, action, resourceType: 'SocietyMembership', resourceId: membershipId }],
        { session });
    },
  });

  return entries.map(entry => ({
    method: entry.method, path: entry.path, body: entry.body, output: entry.output, id: entry.id, authenticated: true,
    permission: entry.decision ? 'society administrator with ' + entry.permission : entry.permission, queryParameters: entry.queryParameters,
    async run(req: Request) {
      const { claims, adminActiveSocietyId } = await identity(req);
      const context = await requireActiveSociety(claims.sub, adminActiveSocietyId, entry.permission);
      if (entry.decision && context.role !== 'SOCIETY_ADMIN') throw forbidden();
      if (entry.decision) z.strictObject({}).parse(req.query);
      return entry.run(reviewerFor(claims.sub, context), req);
    },
  }));
}
