import { z } from 'zod';
import type { Route } from '../auth/routes.js';
import { objectId } from '../auth/schemas.js';
import { credentialSchemas as s, type CredentialService } from './service.js';

const ip = (req: { ip?: string }) => req.ip ?? 'unknown';
const methodList = z.array(z.enum(['MOBILE_PASSWORD', 'USERNAME_PASSWORD', 'MPIN']));
const credentials = z.object({ passwordConfigured: z.boolean(), username: z.string().nullable(), enabledLoginMethods: methodList, setupRequired: z.boolean() });
const login = z.object({
  accessToken: z.string(), refreshToken: z.string(), accessExpiresIn: z.number(), sessionId: objectId,
  user: z.object({ id: objectId, fullName: z.string().nullable(), username: z.string().nullable(), mobileNumber: z.string(),
    role: z.string().nullable(), roles: z.array(z.string()), status: z.string(), profileCompleted: z.boolean() }),
  society: z.object({ id: objectId, name: z.string() }).nullable(),
  flat: z.object({ id: objectId, number: z.string(), block: z.string(), floor: z.number().nullable() }).nullable(),
  membershipStatus: z.enum(['NONE', 'APPROVED', 'PENDING']), memberships: z.number(),
  nextAction: z.enum(['COMPLETE_PROFILE', 'SELECT_SOCIETY', 'SELECT_MEMBERSHIP', 'PENDING_APPROVAL', 'DASHBOARD']),
  credentials,
});
const methods = z.object({ mobilePassword: z.boolean(), usernamePassword: z.boolean(), mpin: z.boolean(), smsOtp: z.boolean(),
  passwordMinLength: z.number(), mpinLength: z.number() });
const status = credentials.extend({ methods, device: z.object({ trusted: z.boolean(), mpinEnabled: z.boolean(), mpinLocked: z.boolean() }) });
const trustedDevice = z.object({ deviceId: z.string(), deviceSecret: z.string() });
const done = z.object({ completed: z.literal(true) });
const device = { deviceId: 'b5a1c7e2-0000-4000-8000-000000000001', platform: 'android', appVersion: '1.0.0' };

/** Password, username and trusted-device MPIN sign-in for the Resident App, plus credential lifecycle. */
export function credentialRoutes(service: CredentialService): Route[] {
  return [
    { method: 'get', path: '/login/methods', output: methods, run: () => service.methods() },
    { method: 'post', path: '/login/mobile', body: s.loginMobile, output: login, message: 'Signed in successfully',
      example: { mobileNumber: '+910000000000', password: '<your password>', appType: 'RESIDENT', device },
      run: req => { const body = s.loginMobile.parse(req.body); return service.loginWithPassword('mobile', body, ip(req)); } },
    { method: 'post', path: '/login/username', body: s.loginUsername, output: login, message: 'Signed in successfully',
      example: { username: 'resident.username', password: '<your password>', appType: 'RESIDENT', device },
      run: req => { const body = s.loginUsername.parse(req.body); return service.loginWithPassword('username', body, ip(req)); } },
    { method: 'post', path: '/login/mpin', body: s.loginMpin, output: login, message: 'Signed in successfully',
      example: { mobileNumber: '+910000000000', mpin: '<6 digits>', deviceId: device.deviceId, deviceSecret: '<from MPIN setup>', appType: 'RESIDENT', device },
      run: req => service.loginWithMpin(s.loginMpin.parse(req.body), ip(req)) },
    { method: 'post', path: '/activate', body: s.activate, output: login, message: 'Account activated',
      run: req => service.activate(s.activate.parse(req.body), ip(req)) },
    { method: 'post', path: '/password/forgot', body: s.forgot, message: 'If the account exists, recovery has started',
      output: z.union([z.object({ channel: z.literal('ADMIN_CODE'), message: z.string() }),
        z.object({ channel: z.literal('SMS'), challengeId: z.uuid(), expiresIn: z.number(), resendAfter: z.number(), maskedMobileNumber: z.string().nullable() })]),
      run: req => service.forgot(s.forgot.parse(req.body), ip(req)) },
    { method: 'post', path: '/password/reset', body: s.reset, output: login, message: 'Password reset; all other sessions ended',
      run: req => service.reset(s.reset.parse(req.body), ip(req)) },
    { method: 'get', path: '/credentials', authenticated: true, output: status,
      run: (_, identity) => service.status(identity.claims.sub, identity.session.device?.deviceId) },
    { method: 'post', path: '/password/setup', authenticated: true, body: s.setup, output: status, message: 'Password created',
      run: (req, identity) => service.setup(identity, s.setup.parse(req.body)) },
    { method: 'post', path: '/password/change', authenticated: true, body: s.change, output: done, message: 'Password changed; other sessions ended',
      run: (req, identity) => service.change(identity, s.change.parse(req.body)) },
    { method: 'post', path: '/username', authenticated: true, body: s.changeUsername, output: status, message: 'Username saved',
      run: (req, identity) => service.changeUsername(identity, s.changeUsername.parse(req.body)) },
    { method: 'post', path: '/mpin/setup', authenticated: true, body: s.mpinSetup, output: trustedDevice, message: 'MPIN enabled on this device',
      run: (req, identity) => service.mpinSetup(identity, s.mpinSetup.parse(req.body)) },
    { method: 'post', path: '/mpin/change', authenticated: true, body: s.mpinChange, output: done, message: 'MPIN changed',
      run: (req, identity) => service.mpinChange(identity, s.mpinChange.parse(req.body)) },
    { method: 'post', path: '/mpin/reset', authenticated: true, body: s.mpinReset, output: trustedDevice, message: 'MPIN reset on this device',
      run: (req, identity) => service.mpinReset(identity, s.mpinReset.parse(req.body)) },
    { method: 'delete', path: '/mpin', authenticated: true, output: done, message: 'MPIN turned off on this device',
      run: (_, identity) => service.mpinDisable(identity) },
    { method: 'get', path: '/devices', authenticated: true,
      output: z.object({ items: z.array(z.object({ id: objectId, deviceName: z.string(), platform: z.string(), mpinEnabled: z.boolean(), locked: z.boolean(),
        registeredAt: z.iso.datetime(), lastUsedAt: z.iso.datetime().nullable(), current: z.boolean() })) }),
      run: (_, identity) => service.devices(identity) },
    { method: 'delete', path: '/devices/:id', id: true, authenticated: true, output: z.object({ revoked: z.literal(true), current: z.boolean() }),
      message: 'Device removed', run: (req, identity) => service.revokeDevice(identity, objectId.parse(req.params.id)) },
  ];
}
