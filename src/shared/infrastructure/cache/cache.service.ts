import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { APP_CONFIG, AppConfig } from '../../config/app-config';

/** Bump when the shape of cached values changes, so old entries are ignored. */
const KEY_PREFIX = 'sm:v1:';

/**
 * Redis cache. Never throws: when Redis is not configured, down or slow, reads miss and
 * writes are skipped, so callers fall back to the database or the upstream API.
 */
@Injectable()
export class CacheService implements OnModuleDestroy {
  private readonly logger = new Logger(CacheService.name);
  /** Null when REDIS_URL is not set. */
  readonly redis: Redis | null;
  private lastErrorLoggedAt = 0;

  constructor(@Inject(APP_CONFIG) config: Pick<AppConfig, 'REDIS_URL'>) {
    if (!config.REDIS_URL) {
      this.logger.warn('REDIS_URL not set: caching is off and rate limits are kept in memory.');
      this.redis = null;
      return;
    }
    this.redis = new Redis(config.REDIS_URL, {
      keyPrefix: KEY_PREFIX,
      // Fail fast instead of queueing commands while disconnected; callers then use the source of truth.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 500,
      connectTimeout: 5_000,
    });
    this.redis.on('ready', () => this.logger.log('Redis connected'));
    this.redis.on('error', (err) => this.logError(err));
  }

  /** True when commands can be sent right now. */
  get available() {
    return this.redis?.status === 'ready';
  }

  async get<T>(key: string): Promise<T | undefined> {
    if (!this.available) return undefined;
    try {
      const raw = await this.redis!.get(key);
      return raw === null ? undefined : (JSON.parse(raw) as T);
    } catch (err) {
      this.logError(err);
      return undefined;
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number) {
    if (!this.available || ttlSeconds <= 0) return;
    try {
      await this.redis!.set(key, JSON.stringify(value), 'EX', Math.ceil(ttlSeconds));
    } catch (err) {
      this.logError(err);
    }
  }

  async del(...keys: string[]) {
    if (!this.available || keys.length === 0) return;
    try {
      await this.redis!.del(...keys);
    } catch (err) {
      this.logError(err);
    }
  }

  /**
   * Returns the cached value, or loads it, caches it and returns it. Null results are cached too;
   * errors from `load` are not. Values go through JSON, so Dates come back as strings.
   */
  async wrap<T>(key: string, ttlSeconds: number | ((value: T) => number), load: () => Promise<T>): Promise<T> {
    const hit = await this.get<{ v: T }>(key);
    if (hit) return hit.v;
    const value = await load();
    await this.set(key, { v: value }, typeof ttlSeconds === 'function' ? ttlSeconds(value) : ttlSeconds);
    return value;
  }

  async onModuleDestroy() {
    if (!this.redis) return;
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }

  // Redis being down can produce an error per request; log at most once a minute.
  private logError(err: unknown) {
    const now = Date.now();
    if (now - this.lastErrorLoggedAt < 60_000) return;
    this.lastErrorLoggedAt = now;
    this.logger.warn(`Redis unavailable, using the database instead: ${(err as Error).message}`);
  }
}
