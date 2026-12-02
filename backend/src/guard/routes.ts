import { Router } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/service.js';
import type { Challenges } from '../auth/challenges.js';
import { objectId } from '../auth/schemas.js';
import { HttpError, respond } from '../http.js';
import { guardContext, guardUnavailable, selectGuardAssignment } from './service.js';

export function guardRoutes(auth: AuthService, challenges: Challenges, connect: () => Promise<void>) {
  const router = Router();
  for (const path of ['/profile', '/assignments', '/gates', '/current-shift', '/select-assignment', '/dashboard']) {
    router[path === '/select-assignment' ? 'post' : 'get'](path, async (req, res) => {
      await connect();
      const identity = await auth.authenticate(req.get('authorization'));
      await challenges.limit('guard-read', identity.claims.sub, 120, 60);
      const selected = path === '/select-assignment' ? z.strictObject({ shiftId: objectId }).parse(req.body) : undefined;
      const context = await guardContext(identity.claims.sub, identity.activeGuardShiftId);
      if (!context.assignments.length) throw guardUnavailable();
      if (selected) {
        respond(res, await selectGuardAssignment(identity.claims, selected.shiftId, context));
        return;
      }
      const { assignments, assignment } = context;
      const profile = { id: identity.claims.sub, fullName: identity.user.fullName ?? null, role: 'SECURITY_GUARD' };
      if (path === '/profile') respond(res, profile);
      else if (path === '/assignments') respond(res, { assignments, assignment: assignment ?? null });
      else if (path === '/gates') respond(res, [...new Map(assignments.map(row => [row.gateId, {
        societyId: row.societyId, gateId: row.gateId, gateName: row.gateName,
      }])).values()]);
      else {
        if (!assignment) throw new HttpError(409, 'SELECT_GUARD_ASSIGNMENT', 'Select an eligible guard assignment');
        if (path === '/current-shift') respond(res, assignment);
        else respond(res, { profile, assignment });
      }
    });
  }
  return router;
}
