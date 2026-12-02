import { z } from 'zod';
type DocumentedRoute = {
  method: string; path: string; authenticated?: boolean; id?: boolean;
  body?: z.ZodType; output?: z.ZodType; query?: z.ZodType; example?: object;
};

const envelope = (data: z.ZodType) => z.toJSONSchema(z.object({
  success: z.literal(true), message: z.string(), data, meta: z.object({}),
}), { target: 'draft-2020-12', unrepresentable: 'any' });
const error = z.toJSONSchema(z.object({
  success: z.literal(false), message: z.string(), requestId: z.uuid(),
  error: z.object({ code: z.string(), details: z.array(z.object({ path: z.string(), code: z.string() })) }),
}));
const json = (schema: object, example?: object) => ({ 'application/json': { schema, ...(example ? { example } : {}) } });
const statusResponse = (description: string, schema: object) => ({ description, content: json(schema) });
const errorStatuses = Object.fromEntries(Object.entries({
  400: 'VALIDATION_ERROR, INVALID_MOBILE or INVALID_OTP', 401: 'UNAUTHORIZED', 403: 'MEMBERSHIP_REQUIRED', 404: 'FLAT_NOT_FOUND', 409: 'SELECT_MEMBERSHIP',
  413: 'BODY_TOO_LARGE', 415: 'UNSUPPORTED_BODY', 429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR', 503: 'DELIVERY_UNAVAILABLE or NOT_READY',
}).map(([status, label]) => [status, statusResponse(label, error)]));

export function openApi(routes: DocumentedRoute[]) {
  const paths: Record<string, Record<string, unknown>> = {
    '/health': { get: { responses: { 200: statusResponse('Process is running', envelope(z.object({ status: z.literal('ok') }))) } } },
    '/ready': { get: { responses: { 200: statusResponse('Data services ready', envelope(z.object({ status: z.literal('ready') }))), 503: errorStatuses[503] } } },
  };
  for (const route of routes) {
    const path = route.path.replace(':id', '{id}');
    const parameters = [
      ...(route.id ? [{ in: 'path', name: 'id', required: true, schema: { type: 'string', pattern: '^[a-f0-9]{24}$' } }] : []),
      ...(route.query ? [{ in: 'query', name: 'before', required: false, schema: { type: 'string', pattern: '^[a-f0-9]{24}$' } }] : []),
    ];
    (paths[path] ??= {})[route.method] = {
      summary: route.path.slice(1).replaceAll('-', ' '),
      description: route.authenticated ? 'Requires a live account session. Access is scoped to the authenticated account.' : 'Public authentication endpoint.',
      security: route.authenticated ? [{ bearerAuth: [] }] : [],
      parameters,
      requestBody: route.body ? { required: true, content: json(z.toJSONSchema(route.body, { io: 'input', unrepresentable: 'any' }), route.example) } : undefined,
      responses: { 200: statusResponse('Success', envelope(route.output ?? z.object({}))), ...errorStatuses },
    };
  }
  return {
    openapi: '3.1.0', info: { title: 'MyEgate Passwordless API', version: '0.2.0' },
    servers: [{ url: '/api/v1' }], paths,
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
  };
}
