import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { JobUseCases } from './job.use-cases';

/** Hourly: warn owners before their OPEN jobs expire, then expire the ones past expiresAt. */
@Injectable()
export class JobExpiryTasks {
  private readonly logger = new Logger(JobExpiryTasks.name);
  private running = false;

  constructor(private readonly jobs: JobUseCases) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'job-expiry', timeZone: 'Australia/Sydney' })
  async run() {
    if (this.running) return; // a slow run must not overlap the next one
    this.running = true;
    try {
      const warned = await this.jobs.warnExpiring();
      const expired = await this.jobs.expireDue();
      if (warned || expired) this.logger.log(`Job expiry: warned ${warned}, expired ${expired}`);
    } catch (err) {
      this.logger.error('Job expiry sweep failed', (err as Error).stack);
    } finally {
      this.running = false;
    }
  }
}
