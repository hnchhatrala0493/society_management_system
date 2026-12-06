import { loadConfig } from '../../../backend/src/config';
import { devPortalAccounts } from './dev-accounts';
import { EmailConfigurationError, loadEmailConfig } from './demo-email';

export class PortalConfigurationError extends Error {}
export type DevLoginConfig = { otp: string; mobiles: ReadonlySet<string> };

export function loadPortalConfig(env: NodeJS.ProcessEnv) {
  try {
    // Administrators sign in with SMS OTP (plus the portal's role checks); password- or MPIN-only admin sign-in is not offered.
    if (env.AUTH_SMS_OTP_ENABLED !== undefined && env.AUTH_SMS_OTP_ENABLED !== 'true') {
      throw new PortalConfigurationError('The Admin Portal requires AUTH_SMS_OTP_ENABLED=true: administrators sign in with SMS OTP');
    }
    const config = loadConfig({ ...env, PORT: env.PORT ?? '5001', FAST2SMS_ROUTE: env.FAST2SMS_ROUTE ?? 'dlt', AUTH_SMS_OTP_ENABLED: 'true' });
    if (config.OTP_PROVIDER === 'fast2sms' && config.FAST2SMS_ROUTE !== 'dlt') {
      throw new PortalConfigurationError('FAST2SMS_ROUTE must be dlt for Admin Portal OTP');
    }
    if (!config.CORS_ORIGINS.length) throw new PortalConfigurationError('CORS_ORIGINS must include the portal origin');
    if (env.PORTAL_FIXED_DEV_OTP === '1') throw new PortalConfigurationError('Replace PORTAL_FIXED_DEV_OTP with ENABLE_DEV_LOGIN and the seeded account allowlist');
    let devLogin: DevLoginConfig | undefined;
    if (env.ENABLE_DEV_LOGIN === 'true') {
      if (env.NODE_ENV !== 'development' || !canUseDevLogin(config)) throw new PortalConfigurationError('ENABLE_DEV_LOGIN requires development mode, a loopback listener, the mock provider and dedicated loopback data services');
      const otp = env.DEV_LOGIN_OTP ?? '';
      const mobiles = new Set((env.DEV_LOGIN_ALLOWED_MOBILES ?? '').split(',').map(value => value.trim()));
      if (!/^\d{6}$/.test(otp) || [...mobiles].some(mobile => !devPortalAccounts.some(account => account.mobileNumber === mobile))) {
        throw new PortalConfigurationError('Configure a six-digit DEV_LOGIN_OTP and an allowlist containing only the seeded development administrators');
      }
      devLogin = { otp, mobiles };
    }
    const platformAdminIds = env.PORTAL_PLATFORM_ADMIN_IDS;
    if (platformAdminIds && platformAdminIds.split(',').some(id => !/^[a-f0-9]{24}$/.test(id.trim()))) {
      throw new PortalConfigurationError('PORTAL_PLATFORM_ADMIN_IDS must contain User ObjectIds');
    }
    if (devLogin && platformAdminIds?.split(',').some(id => devPortalAccounts.some(account => account.id === id.trim()))) {
      throw new PortalConfigurationError('Seeded development administrator roles must come from MongoDB');
    }
    const invitationTemplateId = env.PORTAL_MSG91_INVITATION_TEMPLATE_ID;
    if (invitationTemplateId && (!config.MSG91_AUTH_KEY || !/^[a-zA-Z0-9_-]{1,100}$/.test(invitationTemplateId))) {
      throw new PortalConfigurationError('Invitation delivery requires a valid MSG91 template ID and MSG91_AUTH_KEY');
    }
    const demoOrigin = env.DEMO_LANDING_ORIGIN || undefined;
    if (demoOrigin && (new URL(demoOrigin).origin !== demoOrigin ||
      !(demoOrigin.startsWith('https://') || (config.NODE_ENV === 'development' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(demoOrigin))))) {
      throw new PortalConfigurationError('DEMO_LANDING_ORIGIN must be the exact HTTPS landing origin');
    }
    let email: ReturnType<typeof loadEmailConfig>;
    try { email = loadEmailConfig(env); }
    catch (error) {
      if (error instanceof EmailConfigurationError) throw new PortalConfigurationError(error.message);
      throw error;
    }
    if (config.NODE_ENV === 'production' && email.provider === 'log') throw new PortalConfigurationError('EMAIL_PROVIDER=log is for development only');
    return { ...config, devLogin, platformAdminIds, invitationTemplateId, demoOrigin, email };
  } catch (error) {
    if (error instanceof PortalConfigurationError) throw error;
    let message = error instanceof Error && error.message.startsWith('Invalid environment settings:')
      ? error.message : 'Invalid portal configuration';
    if (env.OTP_PROVIDER === 'fast2sms' && /FAST2SMS_(SENDER|MESSAGE)_ID/.test(message)) {
      // The portal sends OTPs over the Fast2SMS DLT route (FAST2SMS_ROUTE defaults to dlt above), which needs both IDs.
      message += '. Admin Portal OTP over Fast2SMS uses the DLT route: set FAST2SMS_SENDER_ID and FAST2SMS_MESSAGE_ID from Fast2SMS DLT Manager.' +
        ' For local development, use OTP_PROVIDER=mock with ENABLE_DEV_LOGIN=true against loopback MongoDB and Redis (.env.development.local).';
    }
    throw new PortalConfigurationError(message);
  }
}

export function canUseDevLogin(config: ReturnType<typeof loadConfig>) {
  if (config.NODE_ENV !== 'development' || config.OTP_PROVIDER !== 'mock' || config.TRUST_PROXY_HOPS || !['127.0.0.1', '::1'].includes(config.HOST)) return false;
  try {
    const mongo = new URL(config.MONGODB_URI);
    const redis = new URL(config.REDIS_URL);
    const loopback = ['localhost', '127.0.0.1', '[::1]'];
    return mongo.protocol === 'mongodb:' && loopback.includes(mongo.hostname) && mongo.pathname === '/myegate_staging'
      && !mongo.search && loopback.includes(redis.hostname) &&
      config.CORS_ORIGINS.every(origin => {
        const url = new URL(origin);
        return ['http:', 'https:'].includes(url.protocol) && loopback.includes(url.hostname) && url.origin === origin;
      });
  } catch {
    return false;
  }
}
