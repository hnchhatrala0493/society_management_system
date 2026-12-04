import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Logger } from '../config/logger';

/** Assigns a request id and logs method, route, status and duration only (no bodies, no headers). */
export function requestContext(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const id = /^[A-Za-z0-9-]{8,64}$/.test(req.get('x-request-id') ?? '') ? req.get('x-request-id')! : randomUUID();
    const started = performance.now();
    res.set('X-Request-Id', id);
    res.locals.requestId = id;
    res.on('finish', () => logger.info({ requestId: id, method: req.method, path: req.route?.path ? req.baseUrl + req.route.path : req.path.replace(/[a-f0-9]{24}/gi, ':id'),
      status: res.statusCode, durationMs: Math.round(performance.now() - started) }, 'request completed'));
    next();
  };
}
