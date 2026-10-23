/**
 * Port: runs a function atomically. Repositories called inside `run`
 * share the same transaction.
 */
export abstract class UnitOfWork {
  abstract run<T>(fn: () => Promise<T>): Promise<T>;
}
