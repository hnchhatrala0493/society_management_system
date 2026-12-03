import { Router } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/service.js';
import type { Challenges } from '../auth/challenges.js';
import { objectId } from '../auth/schemas.js';
import { HttpError, respond } from '../http.js';
import { guardContext, guardUnavailable, selectGuardAssignment } from './service.js';
import { decideVisit, decisionInput, guardCounts, guardFlats, guardVisit, guardVisits, listInput, requestVisit, residentApprovals, transitions, updateVisit, visitorInput } from './visitors.js';

export function guardRoutes(auth: AuthService, challenges: Challenges, connect: () => Promise<void>) {
  const router = Router();
  const identityFor = async (header: string | undefined) => {
    await connect();
    return auth.authenticate(header);
  };
  const gateFor = async (header: string | undefined, mutation = false) => {
    const identity = await identityFor(header);
    await challenges.limit(mutation ? 'guard-write' : 'guard-read', identity.claims.sub, mutation ? 30 : 120, 60);
    const context = await guardContext(identity.claims.sub, identity.activeGuardShiftId);
    if (!context.assignments.length) throw guardUnavailable();
    if (!context.assignment) throw new HttpError(409, 'SELECT_GUARD_ASSIGNMENT', 'Select an eligible guard assignment');
    if (!context.assignment.enabledModules.includes('visitors')) throw new HttpError(403, 'VISITOR_MODULE_DISABLED', 'Visitor management is disabled');
    return { identity, assignment: context.assignment };
  };
  for (const path of ['/profile', '/assignments', '/gates', '/current-shift', '/select-assignment', '/dashboard']) {
    router[path === '/select-assignment' ? 'post' : 'get'](path, async (req, res) => {
      const identity = await identityFor(req.get('authorization'));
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
        else respond(res, { profile, assignment, ...(assignment.enabledModules.includes('visitors') && { counts: await guardCounts(assignment) }) });
      }
    });
  }
  router.get('/flats', async (req, res) => {
    const { assignment } = await gateFor(req.get('authorization'));
    respond(res, await guardFlats(assignment, listInput.parse(req.query).before));
  });
  router.get('/visitors', async (req, res) => {
    const { assignment } = await gateFor(req.get('authorization'));
    respond(res, await guardVisits(assignment, listInput.parse(req.query).before));
  });
  router.get('/visitors/:id', async (req, res) => {
    const { assignment } = await gateFor(req.get('authorization'));
    respond(res, await guardVisit(assignment, objectId.parse(req.params.id)));
  });
  router.post('/visitors', async (req, res) => {
    const { assignment } = await gateFor(req.get('authorization'), true);
    respond(res, await requestVisit(assignment, visitorInput.parse(req.body)), 201);
  });
  for (const action of Object.keys(transitions) as (keyof typeof transitions)[]) {
    router.post('/visitors/:id/' + action, async (req, res) => {
      const { identity, assignment } = await gateFor(req.get('authorization'), true);
      respond(res, await updateVisit(assignment, objectId.parse(req.params.id), action, identity.claims.sub));
    });
  }
  router.get('/resident-approvals', async (req, res) => {
    const identity = await identityFor(req.get('authorization'));
    await challenges.limit('guard-approval-read', identity.claims.sub, 120, 60);
    respond(res, await residentApprovals(identity, listInput.parse(req.query).before));
  });
  router.post('/resident-approvals/:id', async (req, res) => {
    const identity = await identityFor(req.get('authorization'));
    await challenges.limit('guard-approval-write', identity.claims.sub, 30, 60);
    respond(res, await decideVisit(identity, objectId.parse(req.params.id), decisionInput.parse(req.body).decision));
  });
  return router;
}
