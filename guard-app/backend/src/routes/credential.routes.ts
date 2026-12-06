import { z } from 'zod';
import * as doc from '../docs/schemas';
import type { Services } from '../services';
import { route, type AnyRoute } from '../types';
import * as v from '../validators/auth.validators';
import { idParams } from '../validators/common';

const TAG = 'Authentication';
const ip = (req: { ip?: string }) => req.ip ?? 'unknown';
const done = z.object({ completed: z.literal(true) });

/**
 * Password, username and trusted-device MPIN sign-in for the Guard App, plus the credential lifecycle.
 * Same paths and bodies as the Resident API's /api/v1/auth/*, under /api/v1/guard/auth/*.
 */
export function credentialRoutes(s: Services): AnyRoute[] {
  const c = s.credentials;
  return [
    route({ method: 'get', path: '/auth/login/methods', tag: TAG, access: 'public', response: doc.loginMethods,
      summary: 'Available sign-in methods', description: 'Reflects AUTH_* settings. No account data.', handler: async () => ({ data: c.methods() }) }),
    route({ method: 'post', path: '/auth/login/mobile', tag: TAG, access: 'public', rateLimit: 'none', body: v.loginMobileBody, response: doc.login,
      summary: 'Sign in with mobile number and password',
      description: 'Generic INVALID_CREDENTIALS for every wrong combination. Then the same guard eligibility checks as OTP sign-in.',
      handler: async ({ body, req }) => ({ data: await c.loginWithPassword('mobile', body, ip(req)), message: 'Login successful' }) }),
    route({ method: 'post', path: '/auth/login/username', tag: TAG, access: 'public', rateLimit: 'none', body: v.loginUsernameBody, response: doc.login,
      summary: 'Sign in with username and password', description: 'Usernames are case-insensitive.',
      handler: async ({ body, req }) => ({ data: await c.loginWithPassword('username', body, ip(req)), message: 'Login successful' }) }),
    route({ method: 'post', path: '/auth/login/mpin', tag: TAG, access: 'public', rateLimit: 'none', body: v.loginMpinBody, response: doc.login,
      summary: 'Sign in with MPIN on a trusted device',
      description: 'Requires the device secret issued at MPIN setup (deviceId alone is not proof). Locks after MPIN_MAX_ATTEMPTS; a password sign-in unlocks.',
      handler: async ({ body, req }) => ({ data: await c.loginWithMpin(body, ip(req)), message: 'Login successful' }) }),
    route({ method: 'post', path: '/auth/activate', tag: TAG, access: 'public', rateLimit: 'none', body: v.activateBody, response: doc.login,
      summary: 'Activate with a Society Admin one-time code', description: 'Single-use code from the Admin Portal; sets the first password.',
      handler: async ({ body, req }) => ({ data: await c.activate(body, ip(req)), message: 'Account activated' }) }),
    route({ method: 'post', path: '/auth/password/forgot', tag: TAG, access: 'public', rateLimit: 'none', body: v.forgotBody, response: doc.recovery,
      summary: 'Start password recovery', description: 'SMS OTP when enabled, else instructs to ask the society office for a reset code. Same shape for unknown identifiers.',
      handler: async ({ body, req }) => ({ data: await c.forgot(body, ip(req)), message: 'If the account exists, recovery has started' }) }),
    route({ method: 'post', path: '/auth/password/reset', tag: TAG, access: 'public', rateLimit: 'none', body: v.resetBody, response: doc.login,
      summary: 'Reset password with SMS OTP or a one-time code', description: 'Ends every session of the account.',
      handler: async ({ body, req }) => ({ data: await c.reset(body, ip(req)), message: 'Password reset' }) }),
    route({ method: 'get', path: '/auth/credentials', tag: TAG, access: 'guard', response: doc.credentialStatus, summary: 'Sign-in methods on this account and device',
      handler: async ({ identity }) => ({ data: await c.status(identity.userId, identity.session.device.deviceId) }) }),
    route({ method: 'post', path: '/auth/password/setup', tag: TAG, access: 'guard', body: v.setupBody, response: doc.credentialStatus,
      summary: 'Create the first password', description: 'Within RECENT_AUTH_MINUTES of an OTP or activation sign-in, and only when no password exists.',
      handler: async ({ identity, body }) => ({ data: await c.setup(identity, body), message: 'Password created' }) }),
    route({ method: 'post', path: '/auth/password/change', tag: TAG, access: 'guard', body: v.changePasswordBody, response: done,
      summary: 'Change password', description: 'Needs the current password; ends the account\'s other sessions.',
      handler: async ({ identity, body }) => ({ data: await c.change(identity, body), message: 'Password changed' }) }),
    route({ method: 'post', path: '/auth/username', tag: TAG, access: 'guard', body: v.changeUsernameBody, response: doc.credentialStatus, summary: 'Set or change username',
      handler: async ({ identity, body }) => ({ data: await c.changeUsername(identity, body), message: 'Username saved' }) }),
    route({ method: 'post', path: '/auth/mpin/setup', tag: TAG, access: 'guard', body: v.mpinSetupBody, response: doc.trustedDevice,
      summary: 'Enable MPIN on this device', description: 'Needs a recent sign-in or the current password. Returns the device secret once.',
      handler: async ({ identity, body }) => ({ data: await c.mpinSetup(identity, body), message: 'MPIN enabled on this device' }) }),
    route({ method: 'post', path: '/auth/mpin/change', tag: TAG, access: 'guard', body: v.mpinChangeBody, response: done, summary: 'Change MPIN',
      handler: async ({ identity, body }) => ({ data: await c.mpinChange(identity, body), message: 'MPIN changed' }) }),
    route({ method: 'post', path: '/auth/mpin/reset', tag: TAG, access: 'guard', body: v.mpinResetBody, response: doc.trustedDevice,
      summary: 'Forgot MPIN: reset with the password', handler: async ({ identity, body }) => ({ data: await c.mpinReset(identity, body), message: 'MPIN reset' }) }),
    route({ method: 'delete', path: '/auth/mpin', tag: TAG, access: 'guard', response: done, summary: 'Turn off MPIN on this device',
      handler: async ({ identity }) => ({ data: await c.mpinDisable(identity), message: 'MPIN turned off' }) }),
    route({ method: 'get', path: '/auth/devices', tag: TAG, access: 'guard', response: doc.trustedDevices, summary: 'Trusted (MPIN) devices',
      handler: async ({ identity }) => ({ data: await c.devices(identity) }) }),
    route({ method: 'delete', path: '/auth/devices/:id', tag: TAG, access: 'guard', params: idParams, response: z.object({ revoked: z.literal(true), current: z.boolean() }),
      summary: 'Remove a trusted device', description: 'Its MPIN stops working and its guard sessions end.',
      handler: async ({ identity, params }) => ({ data: await c.revokeDevice(identity, params.id), message: 'Device removed' }) }),
  ];
}
