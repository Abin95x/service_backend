import { CacheService } from './cache.service';
import { RedisThrottlerStorage } from './redis-throttler.storage';

// Tests that need a live Redis run only when REDIS_TEST_URL is set (use a throwaway instance: keys are flushed).
const REDIS_TEST_URL = process.env.REDIS_TEST_URL;
const withRedis = REDIS_TEST_URL ? describe : describe.skip;

async function ready(cache: CacheService) {
  for (let i = 0; i < 50 && !cache.available; i++) await new Promise((r) => setTimeout(r, 20));
  if (!cache.available) throw new Error('Redis did not become ready');
}

describe('CacheService without Redis', () => {
  it('loads every time when REDIS_URL is not set', async () => {
    const cache = new CacheService({ REDIS_URL: undefined });
    const load = jest.fn().mockResolvedValue(42);
    expect(await cache.wrap('k', 60, load)).toBe(42);
    expect(await cache.wrap('k', 60, load)).toBe(42);
    expect(load).toHaveBeenCalledTimes(2);
    expect(await cache.get('k')).toBeUndefined();
    await expect(cache.del('k')).resolves.toBeUndefined();
  });

  it('falls back to the loader quickly when Redis is unreachable', async () => {
    const cache = new CacheService({ REDIS_URL: 'redis://127.0.0.1:1' });
    const started = Date.now();
    expect(await cache.wrap('k', 60, async () => 'from-db')).toBe('from-db');
    expect(Date.now() - started).toBeLessThan(1_000);
    await cache.onModuleDestroy();
  });

  it('rate limits in memory when Redis is unavailable', async () => {
    const storage = new RedisThrottlerStorage(new CacheService({ REDIS_URL: undefined }));
    await storage.increment('ip', 60_000, 1, 60_000, 'default');
    const second = await storage.increment('ip', 60_000, 1, 60_000, 'default');
    expect(second.isBlocked).toBe(true);
  });
});

withRedis('CacheService with Redis', () => {
  let cache: CacheService;

  beforeAll(async () => {
    cache = new CacheService({ REDIS_URL: REDIS_TEST_URL });
    await ready(cache);
  });
  beforeEach(() => cache.redis!.flushdb());
  afterAll(() => cache.onModuleDestroy());

  it('caches loaded values, including null', async () => {
    const load = jest.fn().mockResolvedValue({ a: 1 });
    expect(await cache.wrap('obj', 60, load)).toEqual({ a: 1 });
    expect(await cache.wrap('obj', 60, load)).toEqual({ a: 1 });
    expect(load).toHaveBeenCalledTimes(1);

    const loadNull = jest.fn().mockResolvedValue(null);
    expect(await cache.wrap('none', 60, loadNull)).toBeNull();
    expect(await cache.wrap('none', 60, loadNull)).toBeNull();
    expect(loadNull).toHaveBeenCalledTimes(1);
  });

  it('does not cache errors', async () => {
    const load = jest.fn().mockRejectedValueOnce(new Error('upstream down')).mockResolvedValueOnce('ok');
    await expect(cache.wrap('flaky', 60, load)).rejects.toThrow('upstream down');
    expect(await cache.wrap('flaky', 60, load)).toBe('ok');
  });

  it('del makes the next read load again', async () => {
    const load = jest.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    await cache.wrap('v', 60, load);
    await cache.del('v');
    expect(await cache.wrap('v', 60, load)).toBe('new');
  });

  it('picks the TTL from the value', async () => {
    await cache.wrap('found', (v: string | null) => (v ? 100 : 10), async () => 'x');
    await cache.wrap('missing', (v: string | null) => (v ? 100 : 10), async () => null);
    expect(await cache.redis!.ttl('found')).toBeGreaterThan(10);
    expect(await cache.redis!.ttl('missing')).toBeLessThanOrEqual(10);
  });

  it('shares rate-limit counters in Redis and blocks over the limit', async () => {
    const a = new RedisThrottlerStorage(cache);
    const b = new RedisThrottlerStorage(cache); // a second server
    expect((await a.increment('ip', 60_000, 2, 30_000, 'default')).isBlocked).toBe(false);
    expect((await b.increment('ip', 60_000, 2, 30_000, 'default')).isBlocked).toBe(false);
    const third = await a.increment('ip', 60_000, 2, 30_000, 'default');
    expect(third).toMatchObject({ totalHits: 3, isBlocked: true });
    expect(third.timeToBlockExpire).toBeGreaterThan(0);
    expect(third.timeToBlockExpire).toBeLessThanOrEqual(30);
    expect((await b.increment('ip', 60_000, 2, 30_000, 'default')).isBlocked).toBe(true);
    expect((await a.increment('other-ip', 60_000, 2, 30_000, 'default')).isBlocked).toBe(false);
  });
});
