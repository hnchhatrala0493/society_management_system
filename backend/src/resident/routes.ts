import { Router, type Request } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/service.js';
import { objectId } from '../auth/schemas.js';
import { HttpError, respond } from '../http.js';
import { authorizedFlat, chooseMembership, membershipContext, memberships, profile, residentDashboard, unreadCount, updateProfile, type Identity } from './service.js';

const text = z.string();
const nullable = text.nullable();
const residentType = z.enum(['OWNER', 'TENANT', 'FAMILY_MEMBER']);
const society = z.object({ id: objectId, name: text, timezone: nullable });
const block = z.object({ id: objectId, name: text, code: text });
const flat = z.object({ id: objectId, number: text, formattedNumber: text, floorNumber: z.number(), type: nullable });
const membership = z.object({ id: objectId, residentType, role: text, society, block, flat });
const account = z.object({ id: objectId, fullName: nullable, mobileNumber: text, email: nullable, avatar: nullable, profileCompleted: z.boolean() });
const nextAction = z.enum(['COMPLETE_PROFILE', 'DASHBOARD', 'SELECT_MEMBERSHIP', 'PENDING_APPROVAL', 'SELECT_SOCIETY']);
const counts = z.object({ pendingVisitorCount: z.number(), pendingDeliveryCount: z.number(), unreadNoticeCount: z.number(),
  activeMaintenanceRequestCount: z.number(), unreadNotificationCount: z.number() });
const details = z.union([
  z.object({ nextAction: z.literal('DASHBOARD'), resident: z.object({ id: objectId, fullName: text, avatar: nullable, type: residentType }),
    society, block, flat, membershipId: objectId, memberships: z.array(membership), counts }),
  z.object({ nextAction: nextAction.exclude(['DASHBOARD']), memberships: z.array(membership) }),
]);
const changes = z.strictObject({ fullName: z.string().trim().min(1).max(100).optional(), email: z.email().max(254).nullable().optional() })
  .refine(value => Object.keys(value).length > 0);

type Route = {
  path: string; method: 'get' | 'post' | 'patch'; id?: boolean; body?: z.ZodType; output: z.ZodType;
  run: (req: Request, identity: Identity) => unknown;
};

export function residentRoutes(auth: AuthService, connect: () => Promise<void>) {
  const definitions: Route[] = [
    { method: 'get', path: '/profile', output: account, run: (_, identity) => profile(identity.user) },
    { method: 'patch', path: '/profile', body: changes, output: account, run: (req, identity) => updateProfile(identity, changes.parse(req.body)) },
    { method: 'get', path: '/residents/me', output: z.object({ profile: account, membership: membership.nullable(), nextAction }),
      run: async (_, identity) => {
        const context = await membershipContext(identity);
        return { profile: profile(identity.user), membership: context.active ?? null, nextAction: context.nextAction };
      } },
    { method: 'get', path: '/residents/me/memberships', output: z.array(membership), run: (_, identity) => memberships(identity.claims.sub) },
    { method: 'get', path: '/flats/:id', id: true, output: flat.extend({ society, block }), run: (req, identity) => authorizedFlat(identity, objectId.parse(req.params.id)) },
    { method: 'get', path: '/dashboard/resident', output: details, run: (_, identity) => residentDashboard(identity) },
    { method: 'get', path: '/notifications/unread-count', output: z.object({ count: z.number() }), run: (_, identity) => unreadCount(identity) },
    ...(['societyId', 'membershipId'] as const).map(field => {
      const body = field === 'societyId' ? z.strictObject({ societyId: objectId }) : z.strictObject({ membershipId: objectId });
      return { method: 'post' as const, path: field === 'societyId' ? '/auth/switch-society' : '/auth/switch-membership', body, output: membership,
        run: (req: Request, identity: Identity) => chooseMembership(identity, body.parse(req.body)) };
    }),
  ];
  const router = Router();
  for (const route of definitions) {
    router[route.method](route.path, async (req, res) => {
      await connect();
      if (route.body && !req.is('application/json')) throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
      respond(res, await route.run(req, await auth.authenticate(req.get('authorization'))));
    });
  }
  return { router, definitions };
}
