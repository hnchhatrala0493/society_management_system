import { z } from 'zod';
type DocumentedRoute = {
  method: string; path: string; authenticated?: boolean; id?: boolean;
  body?: z.ZodType; output?: z.ZodType; query?: z.ZodType; example?: object;
  summary?: string; tag?: string; roles?: string; status?: number; upload?: { types: string[]; limit: string };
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
  400: 'VALIDATION_ERROR, INVALID_MOBILE, INVALID_OTP, WEAK_CREDENTIAL, CONFIRMATION_MISMATCH or INVALID_RESET_TOKEN',
  401: 'UNAUTHORIZED; Resident auth: INVALID_CREDENTIALS, SESSION_EXPIRED or INVALID_REFRESH_TOKEN',
  403: 'FORBIDDEN or MEMBERSHIP_REQUIRED; Resident auth: ACCOUNT_INACTIVE, SOCIETY_INACTIVE, MEMBERSHIP_NOT_APPROVED or REAUTHENTICATION_REQUIRED',
  404: 'NOT_FOUND or FLAT_NOT_FOUND',
  409: 'Conflict: PASSWORD_NOT_SET, PASSWORD_ALREADY_SET, SELECT_MEMBERSHIP, INVALID_STATUS, INVALID_TRANSITION, ALREADY_REQUESTED, PROFILE_INCOMPLETE, ROLE_CONFLICT and others',
  413: 'BODY_TOO_LARGE', 415: 'UNSUPPORTED_BODY', 429: 'RATE_LIMITED (RATE_LIMIT_EXCEEDED on /resident/auth)',
  500: 'INTERNAL_ERROR', 503: 'DELIVERY_UNAVAILABLE or NOT_READY',
}).map(([status, label]) => [status, statusResponse(label, error)]));

export function openApi(routes: DocumentedRoute[]) {
  const paths: Record<string, Record<string, unknown>> = {
    '/health': { get: { responses: { 200: statusResponse('Process is running', envelope(z.object({ status: z.literal('ok') }))) } } },
    '/ready': { get: { responses: { 200: statusResponse('Data services ready', envelope(z.object({ status: z.literal('ready') }))), 503: errorStatuses[503] } } },
  };
  for (const route of routes) {
    const path = route.path.replace(/:(\w+)/g, '{$1}');
    const names = [...route.path.matchAll(/:(\w+)/g)].map(match => match[1]!);
    const querySchema = route.query ? z.toJSONSchema(route.query, { io: 'input', unrepresentable: 'any' }) as { properties?: Record<string, object>; required?: string[] } : undefined;
    const parameters = [
      ...names.map(name => ({ in: 'path', name, required: true, schema: name === 'roleId' || path.startsWith('/roles/')
        ? { type: 'string' } : { type: 'string', pattern: '^[a-f0-9]{24}$' } })),
      ...Object.entries(querySchema?.properties ?? {}).map(([name, schema]) => ({ in: 'query', name, required: querySchema?.required?.includes(name) ?? false, schema })),
    ];
    const access = route.authenticated ? 'Requires a live account session (Bearer access token).' + (route.roles ? ' Roles: ' + route.roles + '.' : '') : 'Public authentication endpoint.';
    (paths[path] ??= {})[route.method] = {
      summary: route.summary ?? route.path.slice(1).replaceAll('-', ' '),
      tags: route.tag ? [route.tag] : undefined,
      description: access,
      security: route.authenticated ? [{ bearerAuth: [] }] : [],
      parameters,
      requestBody: route.upload ? { required: true, content: Object.fromEntries(route.upload.types.map(type => [type, { schema: { type: 'string', format: 'binary' } }])) }
        : route.body ? { required: true, content: json(z.toJSONSchema(route.body, { io: 'input', unrepresentable: 'any' }), route.example) } : undefined,
      responses: { [route.status ?? 200]: statusResponse('Success', envelope(route.output ?? z.object({}).passthrough())), ...errorStatuses },
    };
  }
  return {
    openapi: '3.1.0', info: { title: 'MyEgate Resident API', version: '0.3.0', description: 'Smart Living. Secure Community. Residents sign in with mobile number + password or username + password (/resident/auth/login). SMS OTP verifies the mobile number for account activation and password recovery. Use the Bearer access token; refresh tokens rotate on every use and a replayed refresh token ends the session.' } as { title: string; version: string; description?: string },
    servers: [{ url: '/api/v1' }], paths,
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
  };
}
