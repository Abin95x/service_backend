import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { CacheService } from './cache.service';

// Fixed window per key. KEYS: hit counter, block marker. ARGV: window ms, limit, block ms.
// Returns { hits, ms until the window resets, ms until the block ends (0 = not blocked) }.
const INCREMENT_SCRIPT = `
local blockTtl = redis.call('PTTL', KEYS[2])
if blockTtl > 0 then
  return { tonumber(ARGV[2]) + 1, redis.call('PTTL', KEYS[1]), blockTtl }
end
local hits = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
if hits > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  return { hits, ttl, tonumber(ARGV[3]) }
end
return { hits, ttl, 0 }
`;

/**
 * Rate-limit counters in Redis, so limits are shared by every server and survive restarts.
 * Falls back to in-memory counters while Redis is unavailable.
 */
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly memory = new ThrottlerStorageService();

  constructor(private readonly cache: CacheService) {}

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string): ReturnType<ThrottlerStorage['increment']> {
    if (!this.cache.available) return this.memory.increment(key, ttl, limit, blockDuration, throttlerName);
    const base = `throttle:${throttlerName}:${key}`;
    try {
      const [hits, msToExpire, msToUnblock] = (await this.cache.redis!.eval(
        INCREMENT_SCRIPT,
        2,
        `${base}:hits`,
        `${base}:block`,
        ttl,
        limit,
        Math.max(blockDuration, 1), // PX rejects 0
      )) as [number, number, number];
      return {
        totalHits: hits,
        timeToExpire: Math.max(0, Math.ceil(msToExpire / 1000)),
        isBlocked: msToUnblock > 0,
        timeToBlockExpire: Math.max(0, Math.ceil(msToUnblock / 1000)),
      };
    } catch {
      return this.memory.increment(key, ttl, limit, blockDuration, throttlerName);
    }
  }
}
