/**
 * Prisma-engine URL params (pgbouncer, connection_limit) mean nothing to node-pg.
 * Translate connection_limit to the pool size and drop the rest.
 */
export function toPgConnection(url: string): { connectionString: string; max?: number } {
  const u = new URL(url);
  const limit = u.searchParams.get('connection_limit');
  for (const p of ['pgbouncer', 'connection_limit', 'pool_timeout', 'schema', 'sslmode']) u.searchParams.delete(p);
  return { connectionString: u.toString(), max: limit ? Number(limit) : undefined };
}
