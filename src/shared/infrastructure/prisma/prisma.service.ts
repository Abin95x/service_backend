import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../../../generated/prisma/client';
import { APP_CONFIG, AppConfig } from '../../config/app-config';
import { toPgConnection } from './pg-connection';

export type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Wraps PrismaClient. Repositories always use `db`, which is the active
 * transaction client when called inside UnitOfWork.run(), else the base client.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  readonly client: PrismaClient;
  readonly txStorage = new AsyncLocalStorage<Prisma.TransactionClient>();
  /** Callbacks queued by afterCommit() for the active transaction. */
  readonly commitHooks = new AsyncLocalStorage<Array<() => unknown>>();

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const { connectionString, max } = toPgConnection(config.DATABASE_URL);
    const adapter = new PrismaPg({
      connectionString,
      max,
      ssl: pgSsl(config, this.logger),
    });
    this.client = new PrismaClient({ adapter });
  }

  get db(): Db {
    return this.txStorage.getStore() ?? this.client;
  }

  /**
   * Runs `fn` once the active transaction commits (skipped if it rolls back), or straight away
   * outside a transaction. Use it to clear caches, so no request can re-cache pre-commit data.
   */
  async afterCommit(fn: () => unknown) {
    const hooks = this.commitHooks.getStore();
    if (hooks && this.txStorage.getStore()) hooks.push(fn);
    else await fn();
  }

  async onModuleInit() {
    await this.client.$connect();
    this.logger.log('Database connected');
  }

  async onModuleDestroy() {
    await this.client.$disconnect();
  }
}

function pgSsl(config: AppConfig, logger: Logger) {
  if (!config.DATABASE_SSL) return undefined;
  if (config.DATABASE_SSL_CA_BASE64) {
    return { ca: Buffer.from(config.DATABASE_SSL_CA_BASE64, 'base64').toString('utf8'), rejectUnauthorized: true };
  }
  logger.warn('DATABASE_SSL_CA_BASE64 not set: database traffic is encrypted but the server certificate is not verified.');
  return { rejectUnauthorized: false };
}
