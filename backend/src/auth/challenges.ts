import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Redis } from 'ioredis';
import { parsePhoneNumber } from 'libphonenumber-js/max';
import type { Config } from '../config.js';
import { HttpError } from '../http.js';
import type { OtpProvider } from './delivery.js';

const increment = `
local total = redis.call('INCR', KEYS[1])
if total == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return total
`;
const reserve = `
local challenge = redis.call('HMGET', KEYS[1], 'mobile', 'proof')
if not challenge[1] then return {} end
local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
if attempts > tonumber(ARGV[1]) then return {} end
return challenge
`;
const commit = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[2], 'mobile', ARGV[2], 'proof', ARGV[3], 'attempts', 0)
redis.call('EXPIRE', KEYS[2], ARGV[4])
redis.call('SET', KEYS[3], ARGV[5], 'EX', 900)
return 1
`;
const unlock = `
if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[1]) end
return 1
`;

const invalid = () => new HttpError(400, 'INVALID_OTP', 'Verification code is invalid or expired');
const limited = () => new HttpError(429, 'RATE_LIMITED', 'Too many requests. Try again later.');
export const generateOtp = () => randomInt(1_000_000).toString().padStart(6, '0');

export class Challenges {
  constructor(private config: Config, private redis: Redis, private provider: OtpProvider,
    private options: { namespace?: string; code?: () => string } = {}) {}

  private key(kind: string, identity: string) {
    return (this.options.namespace ?? 'myegate:otp:v2') + ':' + kind + ':' + identity;
  }

  private digest(...parts: string[]) {
    return createHmac('sha256', this.config.OTP_HMAC_SECRET).update(JSON.stringify(parts)).digest('hex');
  }

  async limit(namespace: string, identity: string, maximum: number, seconds: number) {
    const key = this.key('limit', this.digest(namespace, identity));
    if (Number(await this.redis.eval(increment, 1, key, seconds)) > maximum) throw limited();
  }

  async send(mobile: string, previousId?: string) {
    const phoneKey = this.key('phone', this.digest('destination', mobile));
    const lock = phoneKey + ':lock';
    const owner = randomUUID();
    if (!await this.redis.set(lock, owner, 'EX', 30, 'NX')) throw limited();
    try {
      const previous = await this.redis.get(phoneKey);
      const [oldId, oldSid] = previous?.split(':') ?? [];
      if (previousId && (oldId !== previousId || !await this.redis.exists(this.key('challenge', previousId)))) throw invalid();
      const cooldown = phoneKey + ':cooldown';
      if (!await this.redis.set(cooldown, '1', 'EX', this.config.OTP_RESEND_COOLDOWN_SECONDS, 'NX')) throw limited();
      await this.limit('sms-hour', mobile, this.config.OTP_SMS_HOURLY_LIMIT, 3600);
      await this.limit('sms-day', mobile, this.config.OTP_SMS_DAILY_LIMIT, 86400);
      if (oldId) await this.redis.del(this.key('challenge', oldId));

      const id = randomUUID();
      let proof: string;
      if (this.provider.mode === 'managed') {
        if (oldSid) await this.provider.cancel(oldSid);
        proof = await this.provider.start(mobile);
      } else {
        const code = (this.options.code ?? generateOtp)();
        proof = this.digest('proof', id, code);
        await this.provider.send(mobile, code);
      }
      const pointer = this.provider.mode === 'managed' ? id + ':' + proof : id;
      const committed = await this.redis.eval(commit, 3, lock, this.key('challenge', id), phoneKey, owner, mobile, proof, this.config.OTP_EXPIRY_SECONDS, pointer);
      if (committed !== 1) throw new HttpError(503, 'DELIVERY_UNAVAILABLE', 'Verification service unavailable');
      const phone = mobile.slice(0, -4);
      const country = '+' + parsePhoneNumber(mobile).countryCallingCode;
      return { challengeId: id, expiresIn: this.config.OTP_EXPIRY_SECONDS,
        resendAfter: this.config.OTP_RESEND_COOLDOWN_SECONDS,
        maskedMobileNumber: country + '*'.repeat(phone.length - country.length) + mobile.slice(-4) };
    } finally {
      await this.redis.eval(unlock, 1, lock, owner);
    }
  }

  async resend(id: string) {
    const mobile = await this.redis.hget(this.key('challenge', id), 'mobile');
    if (!mobile) throw invalid();
    return this.send(mobile, id);
  }

  async verify(id: string, code: string, deviceId: string) {
    await this.limit('verify-device', deviceId, 20, 900);
    const key = this.key('challenge', id);
    const [mobile, proof] = await this.redis.eval(reserve, 1, key, this.config.OTP_MAX_ATTEMPTS) as string[];
    if (!mobile || !proof) throw invalid();
    const approved = this.provider.mode === 'managed' ? /^VE[\da-f]{32}$/i.test(proof) && await this.provider.verify(proof, code) :
      /^[a-f0-9]{64}$/.test(proof) && timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(this.digest('proof', id, code), 'hex'));
    if (!approved || await this.redis.del(key) !== 1) throw invalid();
    return mobile;
  }
}
