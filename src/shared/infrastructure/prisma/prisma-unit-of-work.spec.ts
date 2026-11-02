import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaUnitOfWork } from './prisma-unit-of-work';
import { PrismaService } from './prisma.service';

// A PrismaService whose client runs the callback as a fake transaction, without a database.
function fakePrisma(opts: { failCommit?: boolean } = {}) {
  const prisma = Object.create(PrismaService.prototype) as PrismaService;
  Object.assign(prisma, {
    txStorage: new AsyncLocalStorage(),
    commitHooks: new AsyncLocalStorage(),
    client: {
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
        const result = await fn({ tx: true });
        if (opts.failCommit) throw new Error('commit failed');
        return result;
      },
    },
  });
  return prisma;
}

describe('afterCommit', () => {
  it('runs straight away outside a transaction', async () => {
    const hook = jest.fn();
    await fakePrisma().afterCommit(hook);
    expect(hook).toHaveBeenCalledTimes(1);
  });

  it('waits for the transaction to commit, including nested units of work', async () => {
    const prisma = fakePrisma();
    const uow = new PrismaUnitOfWork(prisma);
    const order: string[] = [];
    await uow.run(async () => {
      await prisma.afterCommit(() => order.push('hook'));
      await uow.run(async () => {
        await prisma.afterCommit(() => order.push('nested hook'));
      });
      order.push('end of transaction');
    });
    expect(order).toEqual(['end of transaction', 'hook', 'nested hook']);
  });

  it('skips hooks when the transaction fails', async () => {
    const prisma = fakePrisma({ failCommit: true });
    const hook = jest.fn();
    await expect(new PrismaUnitOfWork(prisma).run(() => prisma.afterCommit(hook))).rejects.toThrow('commit failed');
    expect(hook).not.toHaveBeenCalled();
  });
});
