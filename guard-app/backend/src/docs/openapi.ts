import { z } from 'zod';
import type { AnyRoute } from '../types';

const json = (schema: object) => ({ 'application/json': { schema } });
const toSchema = (schema: z.ZodType, io: 'input' | 'output' = 'output') => {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: 'any', target: 'draft-2020-12' }) as Record<string, unknown>;
  return rest;
};
const envelope = (data: object) => ({ type: 'object', required: ['success', 'message', 'data'],
  properties: { success: { const: true }, message: { type: 'string' }, data } });
const errorSchema = { $ref: '#/components/schemas/Error' };
const errorResponses: Record<string, string> = {
  400: 'VALIDATION_ERROR, INVALID_MOBILE, INVALID_OTP, OTP_EXPIRED, INVALID_UPLOAD, …',
  401: 'UNAUTHORIZED or TOKEN_EXPIRED (refresh the access token)',
  403: 'GUARD_NOT_AUTHORIZED, GUARD_SHIFT_REQUIRED (off duty), GUARD_ASSIGNMENT_REQUIRED, MODULE_DISABLED, VEHICLE_NOT_AUTHORIZED, …',
  404: 'NOT_FOUND / PASS_INVALID',
  409: 'SELECT_ASSIGNMENT, APPROVAL_PENDING, APPROVAL_EXPIRED, ALREADY_CHECKED_IN, ALREADY_CHECKED_OUT, PASS_ALREADY_USED, SHIFT_ALREADY_ACTIVE, …',
  413: 'BODY_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA_TYPE', 429: 'RATE_LIMITED, OTP_COOLDOWN, OTP_ATTEMPTS_EXCEEDED',
  500: 'INTERNAL_ERROR', 503: 'SERVICE_UNAVAILABLE (database, storage or OTP provider unavailable)',
};

function queryParameters(schema: z.ZodType) {
  const json = toSchema(schema, 'input') as { properties?: Record<string, object>; required?: string[] };
  return Object.entries(json.properties ?? {}).map(([name, value]) => ({ in: 'query', name, required: json.required?.includes(name) ?? false, schema: value }));
}

export function buildOpenApi(routes: AnyRoute[], serverUrl = '/api/v1/guard') {
  const paths: Record<string, Record<string, unknown>> = {
    '/health': { get: { tags: ['System'], summary: 'Liveness', servers: [{ url: '/api' }], responses: { 200: { description: 'Process is running' } } } },
    '/ready': { get: { tags: ['System'], summary: 'Readiness (database ping)', servers: [{ url: '/api' }], responses: { 200: { description: 'Ready' }, 503: { description: 'Not ready', content: json(errorSchema) } } } },
  };
  for (const route of routes) {
    const path = route.path.replace(/:(\w+)/g, '{$1}');
    const parameters = [
      ...(route.params ? Object.keys((route.params as z.ZodObject).shape).map(name => ({ in: 'path', name, required: true, schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' } })) : []),
      ...(route.query ? queryParameters(route.query as z.ZodType) : []),
    ];
    const success = String(route.successStatus ?? 200);
    const access = route.access === 'internal' ? 'Server to server only: `Authorization: Bearer <INTERNAL_SERVICE_TOKEN>`.' : route.access === 'public' ? 'Public (rate limited).' : route.access === 'guard'
      ? 'Requires a guard access token.' : 'Requires a guard access token and an active society/gate assignment (scope is taken from the session, never from the request).';
    (paths[path] ??= {})[route.method] = {
      tags: [route.tag], summary: route.summary,
      description: [route.description, access, route.module ? `Requires the \`${route.module}\` module.` : ''].filter(Boolean).join('\n\n'),
      operationId: route.method + route.path.replace(/[/:-](\w)/g, (_, c: string) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, ''),
      security: route.access === 'public' ? [] : route.access === 'internal' ? [{ internalToken: [] }] : [{ bearerAuth: [] }],
      parameters,
      ...(route.body ? { requestBody: { required: true, content: route.upload
        ? { 'multipart/form-data': { schema: { type: 'object', required: ['file', 'purpose'], properties: { file: { type: 'string', format: 'binary' }, ...(toSchema(route.body as z.ZodType, 'input') as { properties: object }).properties } } } }
        : json(toSchema(route.body as z.ZodType, 'input')) } } : {}),
      responses: {
        [success]: { description: 'Success', content: json(envelope(route.response ? toSchema(route.response) : { type: 'object' })) },
        ...(success === '201' ? { 200: { description: 'Idempotent replay of an earlier identical request', content: json(envelope(route.response ? toSchema(route.response) : { type: 'object' })) } } : {}),
        ...Object.fromEntries(Object.entries(errorResponses).map(([status, description]) => [status, { description, content: json(errorSchema) }])),
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'MyEgate Guard API', version: '1.0.0',
      description: 'Backend for the MyEgate Guard App. OTP-only authentication; all operational endpoints are scoped to the guard\'s authorized society and gate.' },
    servers: [{ url: serverUrl, description: 'API v1' }, { url: '/api/guard', description: 'Original prefix (same endpoints, kept for existing app builds)' }],
    tags: [...new Set(routes.map(route => route.tag))].map(name => ({ name })),
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, internalToken: { type: 'http', scheme: 'bearer', description: 'INTERNAL_SERVICE_TOKEN' } },
      schemas: { Error: { type: 'object', required: ['success', 'message', 'error'], properties: {
        success: { const: false }, message: { type: 'string' },
        error: { type: 'object', properties: { code: { type: 'string' }, details: { type: 'array', items: { type: 'object' } } } } } } },
    },
  };
}
