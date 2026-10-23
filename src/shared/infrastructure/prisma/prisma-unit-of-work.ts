import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../application/unit-of-work';
import { PrismaService } from './prisma.service';

@Injectable()
export class PrismaUnitOfWork extends UnitOfWork {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  run<T>(fn: () => Promise<T>): Promise<T> {
    // Nested calls join the outer transaction.
    if (this.prisma.txStorage.getStore()) return fn();
    return this.prisma.client.$transaction((tx) => this.prisma.txStorage.run(tx, fn), {
      maxWait: 5_000,
      timeout: 15_000,
    });
  }
}
