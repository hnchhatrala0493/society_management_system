import { Redis } from 'ioredis';
import { RateLimitCounter } from '../models/guard';
import { errors } from '../utils/http';
import { hmac } from '../utils/crypto';

export interface RateLimitStore {
  hit(key: string, windowSeconds: number): Promise<number>;
}

/** MongoDB fixed-window counter; works across instances without extra infrastructure. */
export class MongoRateLimitStore implements RateLimitStore {
  async hit(key: string, windowSeconds: number) {
    const now = Date.now();
    const window = Math.floor(now / (windowSeconds * 1000));
    const id = key + ':' + window;
    const row = await RateLimitCounter.findOneAndUpdate(
      { key: id },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 1) * windowSeconds * 1000) } },
      { upsert: true, returnDocument: 'after' },
    ).lean();
    return row?.count ?? 1;
  }
}

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private redis: Redis) {}
  async hit(key: string, windowSeconds: number) {
    const id = 'myegate:guard:rl:' + key;
    const count = await this.redis.incr(id);
    if (count === 1) await this.redis.expire(id, windowSeconds);
    return count;
  }
}

export class RateLimiter {
  constructor(private store: RateLimitStore, private secret: string) {}

  /** Throws 429 when `identity` exceeds `max` hits in `windowSeconds`. Identities are hashed. */
  async consume(scope: string, identity: string, max: number, windowSeconds: number) {
    let count: number;
    try {
      count = await this.store.hit(scope + ':' + hmac(this.secret, scope, identity).slice(0, 32), windowSeconds);
    } catch {
      // Fail closed: without a working limiter, sensitive operations are refused.
      throw errors.unavailable('Rate limiting is temporarily unavailable');
    }
    if (count > max) throw errors.rateLimited();
  }
}

export function createRateLimiter(redisUrl: string | undefined, secret: string) {
  if (!redisUrl) return new RateLimiter(new MongoRateLimitStore(), secret);
  const redis = new Redis(redisUrl, { lazyConnect: false, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on('error', () => undefined);
  return new RateLimiter(new RedisRateLimitStore(redis), secret);
}
