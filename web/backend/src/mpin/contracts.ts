import { z } from 'zod';
import { schemas } from '../../../../backend/src/auth/schemas';

export const pin = z.string().regex(/^\d{6}$/, 'Enter exactly six digits');
const common = new Set(['121212', '696969', '112233', '123123', '654321', '123321', '159753', '101010', '123654']);
export function isWeakPin(value: string) {
  return common.has(value) || /^(\d)\1{5}$|^(\d{2})\2{2}$|^(\d{3})\3$/.test(value) ||
    ['012345678901234', '987654321098765'].some(sequence => sequence.includes(value));
}
const nextPin = pin.refine(value => !isWeakPin(value), 'Choose a less predictable MPIN');
const matches = (input: { pin: string; confirmation: string }) => input.pin === input.confirmation;
const confirmation = { message: 'MPINs do not match', path: ['confirmation'] };
const pair = { pin: nextPin, confirmation: pin };
export const setup = z.strictObject(pair).refine(matches, confirmation);
export const change = z.strictObject({ currentPin: pin, ...pair }).refine(matches, confirmation);
export const forgot = schemas.send;
export const login = schemas.send.extend({ pin, device: schemas.verify.shape.device }).strict();
export const verifyOtp = z.strictObject({ challengeId: z.uuid(), otp: pin });
export const reset = z.strictObject({ authorization: z.string().regex(/^[\w-]{43}$/), ...pair }).refine(matches, confirmation);
export const revokeDevice = z.strictObject({ deviceId: z.string().regex(/^[a-f0-9]{24}$/i) });

export const deviceView = z.object({
  id: z.string(), name: z.string(), expiresAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime(),
});
export const statusView = z.object({
  available: z.boolean(), enabled: z.boolean(), requiresRecentOtp: z.boolean(),
  lastChangedAt: z.iso.datetime().nullable(), lastUsedAt: z.iso.datetime().nullable(),
});
export const loginView = z.object({ accessToken: z.string(), accessExpiresIn: z.number(), sessionId: z.string() });
export const operationView = z.object({ completed: z.literal(true) });
export const forgotView = z.object({ challengeId: z.uuid(), expiresIn: z.number().int().positive() });
export const verifyOtpView = z.object({ authorization: z.string().regex(/^[\w-]{43}$/), expiresIn: z.number().int().positive() });
export const deviceListView = z.object({ items: z.array(deviceView), nextCursor: z.string().nullable() });
export const contracts = {
  'POST /api/v1/auth/mpin/setup': { input: setup, output: operationView },
  'POST /api/v1/auth/mpin/login': { input: login, output: loginView },
  'GET /api/v1/auth/mpin/status': { output: statusView },
  'POST /api/v1/auth/mpin/change': { input: change, output: operationView },
  'POST /api/v1/auth/mpin/forgot': { input: forgot, output: forgotView },
  'POST /api/v1/auth/mpin/verify-otp': { input: verifyOtp, output: verifyOtpView },
  'POST /api/v1/auth/mpin/reset': { input: reset, output: operationView },
  'POST /api/v1/auth/mpin/disable': { input: z.strictObject({}), output: operationView },
  'GET /api/v1/auth/mpin/devices': { input: z.strictObject({ cursor: z.string().max(256).optional() }), output: deviceListView },
  'DELETE /api/v1/auth/mpin/devices/:deviceId': { input: revokeDevice, output: operationView },
  'DELETE /api/v1/auth/mpin/devices': { output: operationView },
} as const;

type Contract = typeof contracts;
export interface MpinService {
  execute<K extends keyof Contract>(
    operation: K, input: Contract[K] extends { input: infer I extends z.ZodType } ? z.output<I> : undefined,
    context: { portalSession?: { userId: string; sessionId: string; authVersion: number }; trustedCookie?: string; ip: string },
  ): Promise<z.output<Contract[K]['output']>>;
}

export type ResetChallenge = {
  purpose: 'portal-mpin-reset-otp'; challengeId: string; destinationDigest: string; browserDigest: string; expiresAt: number;
};
export type ResetAuthorization = {
  purpose: 'portal-mpin-reset'; destinationDigest: string; browserDigest: string; userId: string | null;
  authorizationDigest: string; credentialGeneration: number | null; expiresAt: number;
};
export const mpinErrors = {
  denied: { status: 401, code: 'UNAUTHORIZED', message: 'Unable to authenticate' },
  limited: { status: 429, code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' },
  unavailable: { status: 503, code: 'NOT_READY', message: 'Authentication service unavailable' },
  disabled: { status: 404, code: 'NOT_FOUND', message: 'Endpoint not found' },
} as const;

