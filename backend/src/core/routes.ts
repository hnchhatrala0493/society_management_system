import express, { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AuthService } from '../auth/service.js';
import { HttpError, respond } from '../http.js';
import type { Identity } from '../resident/service.js';

export type Limiter = (namespace: string, identity: string, maximum: number, seconds: number) => Promise<void>;
export type RouteContext<B = unknown, Q = unknown> = {
  req: Request; res: Response; identity: Identity; body: B; query: Q; params: Record<string, string>;
};
export type RouteDefinition = {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  summary: string;
  tag: string;
  /** Human-readable role requirement for the API documentation. Authorization itself happens in `run`. */
  roles?: string;
  body?: z.ZodType;
  query?: z.ZodObject;
  output?: z.ZodType;
  status?: number;
  message?: string;
  /** Binary upload: accepted content types and size limit. */
  upload?: { types: string[]; limit: string };
  /** Mutations get a tighter per-account budget than reads. */
  write?: boolean;
  run: (context: RouteContext<any, any>) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any
};

export const define = <B extends z.ZodType | undefined = undefined, Q extends z.ZodObject | undefined = undefined>(route: Omit<RouteDefinition, 'run' | 'body' | 'query'> & {
  body?: B; query?: Q;
  run: (context: RouteContext<B extends z.ZodType ? z.infer<B> : undefined, Q extends z.ZodObject ? z.infer<Q> : undefined>) => unknown;
}) => route as RouteDefinition;

export type RouteDependencies = { auth: AuthService; connect: () => Promise<void>; limit: Limiter };

/** Registers authenticated routes: data services, bearer session, per-account rate budget, content type, then strict parsing. */
export function mount(definitions: RouteDefinition[], deps: RouteDependencies) {
  const router = Router();
  for (const route of definitions) {
    const handlers = route.upload ? [express.raw({ type: route.upload.types, limit: route.upload.limit })] : [];
    router[route.method](route.path, ...handlers, async (req: Request, res: Response) => {
      await deps.connect();
      const identity = await deps.auth.authenticate(req.get('authorization'));
      const write = route.write ?? route.method !== 'get';
      await deps.limit(write ? 'api-write' : 'api-read', identity.claims.sub, write ? 60 : 300, 60);
      if (route.upload) {
        if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(415, 'UNSUPPORTED_BODY', 'Upload one of: ' + route.upload.types.join(', '));
      } else if (route.body && (Number(req.get('content-length') ?? 0) > 0 || req.get('transfer-encoding')) && !req.is('application/json')) {
        // An empty request is allowed through, so optional bodies may be omitted; required ones then fail validation.
        throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
      }
      const body = route.upload ? req.body : route.body?.parse(req.body ?? {});
      const query = route.query?.parse(req.query);
      const data = await route.run({ req, res, identity, body, query, params: req.params as Record<string, string> });
      if (!res.headersSent) respond(res, data ?? {}, route.status ?? 200, route.message);
    });
  }
  return { router, definitions };
}

export const page = <T extends { id: string }>(rows: T[], size: number) => ({
  items: rows.slice(0, size), nextCursor: rows.length > size ? rows[size - 1]?.id ?? null : null,
});
export const cursorQuery = { before: z.string().regex(/^[a-f0-9]{24}$/).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) };
export const notFound = (what: string) => new HttpError(404, 'NOT_FOUND', what + ' unavailable');
export const conflict = (code: string, message: string) => new HttpError(409, code, message);
export const isDuplicate = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
