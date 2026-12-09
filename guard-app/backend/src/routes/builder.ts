import { Router, type Request, type RequestHandler } from 'express';
import multer from 'multer';
import { guardRepository } from '../repositories/guard.repository';
import type { Services } from '../services';
import { isGraceRoute } from '../services/duty-policy';
import { enforceGuardMaintenance } from '../services/maintenance.service';
import { MAX_UPLOAD_BYTES } from '../services/storage.service';
import type { AnyRoute, HandlerInput } from '../types';
import { AppError, errors, respond } from '../utils/http';
import { safeEqualHex, sha256 } from '../utils/crypto';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 } });
const ip = (req: Request) => req.ip ?? 'unknown';

/**
 * Builds an Express router from route definitions. For every protected route:
 * JWT + live guard session → active guard record → (assignment routes) the
 * session's authorized society/gate → society maintenance mode → module enabled → rate limit → Zod
 * validation of params, query and body. Client-supplied society, gate or guard
 * identifiers are never used for scoping; scope comes from the server context.
 */
export function buildRouter(routes: AnyRoute[], services: Services) {
  const router = Router();
  for (const def of routes) {
    const handlers: RequestHandler[] = [];
    if (def.upload) handlers.push(upload.single('file'));
    handlers.push(async (req, res) => {
      const input = { req, res } as HandlerInput<unknown, unknown, unknown>;
      const limit = def.rateLimit ?? (def.method === 'get' ? 'read' : 'write');
      if (def.access === 'internal') {
        const expected = services.env.INTERNAL_SERVICE_TOKEN;
        const presented = /^Bearer (.{32,512})$/.exec(req.get('authorization') ?? '')?.[1];
        if (!expected) throw new AppError(404, 'ENDPOINT_NOT_FOUND', 'Endpoint not found');
        if (!presented || !safeEqualHex(sha256(presented), sha256(expected))) throw errors.unauthorized();
        await services.limiter.consume('internal', ip(req), 300, 60);
      } else if (def.access !== 'public') {
        input.identity = await services.auth.authenticate(req.get('authorization'));
        const { guards } = await guardRepository.activeGuardRecords(input.identity.userId);
        if (!guards.length) throw errors.guardNotAuthorized();
        if (limit !== 'none') {
          await services.limiter.consume('api-' + limit, input.identity.userId, limit === 'read' ? 300 : 90, 60);
        }
      } else if (def.access === 'public' && limit !== 'none') {
        await services.limiter.consume('public-' + def.path, ip(req), 60, 60);
      }
      if (def.access === 'assignment') {
        // Grace routes (attendance, handover, escalation) use the ± grace window and need no check-in; every other
        // gate operation needs the strict shift window and, when the society requires it, a check-in (duty-policy.ts).
        const grace = isGraceRoute(def.path);
        const { assignments, assignment, assigned } = await services.assignments.resolve(input.identity.userId, input.identity.sessionId, input.identity.activeShiftId, { grace });
        if (!assigned) throw errors.guardAssignmentRequired();
        if (!assignment) throw assignments.length ? errors.selectAssignment() : errors.assignmentRequired();
        // Society maintenance mode of the Guard App: only exits, incidents and emergency work stay open (maintenance.service.ts).
        await enforceGuardMaintenance(def.method, def.path, assignment.societyId);
        if (def.module && !assignment.enabledModules.includes(def.module)) throw errors.moduleDisabled(def.module);
        if (!grace && await services.assignments.needsCheckIn(assignment)) throw errors.attendanceRequired();
        input.ctx = { userId: input.identity.userId, sessionId: input.identity.sessionId, assignment };
      }
      input.params = (def.params ? def.params.parse(req.params) : undefined) as never;
      input.query = (def.query ? def.query.parse(req.query) : undefined) as never;
      if (def.body) {
        const hasBody = Number(req.get('content-length') ?? 0) > 0 || req.get('transfer-encoding') !== undefined;
        if (!def.upload && hasBody && !req.is('application/json')) {
          throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
        }
        input.body = def.body.parse(req.body ?? {}) as never;
      }
      const result = await def.handler(input);
      if ('raw' in result) return;
      respond(res, result.data, result.message ?? 'Operation completed successfully', result.status ?? def.successStatus ?? 200);
    });
    router[def.method](def.path, ...handlers);
  }
  return router;
}
