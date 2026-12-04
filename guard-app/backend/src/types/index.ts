import type { Request, Response } from 'express';
import type { z } from 'zod';
import type { Identity } from '../services/auth.service';
import type { GuardContext } from '../services/visitor.service';

/** public: rate-limited, no token. guard: guard session. assignment: guard session + current gate. internal: INTERNAL_SERVICE_TOKEN (server to server). */
export type Access = 'public' | 'guard' | 'assignment' | 'internal';
export type Infer<T> = T extends z.ZodType ? z.output<T> : undefined;

export type HandlerInput<B, Q, P> = {
  body: Infer<B>; query: Infer<Q>; params: Infer<P>;
  /** Set for `guard` and `assignment` routes. */
  identity: Identity;
  /** Set for `assignment` routes: the authorized society/gate context. */
  ctx: GuardContext;
  req: Request; res: Response;
};
export type HandlerResult = { data: unknown; message?: string; status?: number } | { raw: true };

export type RouteDef<B = unknown, Q = unknown, P = unknown> = {
  method: 'get' | 'post' | 'patch' | 'delete';
  /** Path relative to /api/guard. */
  path: string;
  tag: string;
  summary: string;
  description?: string;
  access: Access;
  /** Society module that must be enabled (assignment routes). */
  module?: string;
  body?: B; query?: Q; params?: P;
  /** Response `data` schema, for documentation. */
  response?: z.ZodType;
  successStatus?: number;
  rateLimit?: 'read' | 'write' | 'none';
  upload?: boolean;
  handler: (input: HandlerInput<B, Q, P>) => Promise<HandlerResult>;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyRoute = RouteDef<any, any, any>;

/** Identity helper that preserves schema-inferred handler types. */
export function route<B extends z.ZodType | undefined = undefined, Q extends z.ZodType | undefined = undefined, P extends z.ZodType | undefined = undefined>(
  def: RouteDef<B, Q, P>,
): AnyRoute {
  return def as AnyRoute;
}
