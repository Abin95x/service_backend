import { Injectable, Logger } from '@nestjs/common';
import { UnitOfWork } from '../../application/unit-of-work';
import { PrismaService } from './prisma.service';

@Injectable()
export class PrismaUnitOfWork extends UnitOfWork {
  private readonly logger = new Logger(PrismaUnitOfWork.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    // Nested calls join the outer transaction.
    if (this.prisma.txStorage.getStore()) return fn();
    const hooks: Array<() => unknown> = [];
    const result = await this.prisma.client.$transaction(
      (tx) => this.prisma.txStorage.run(tx, () => this.prisma.commitHooks.run(hooks, fn)),
      { maxWait: 5_000, timeout: 15_000 },
    );
    for (const hook of hooks) {
      try {
        await hook();
      } catch (err) {
        this.logger.error(`afterCommit hook failed: ${(err as Error).message}`);
      }
    }
    return result;
  }
}
