import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

// CLI (migrate, introspect) uses the direct, non-pooled connection.
// The app runtime uses DATABASE_URL (pooled) via @prisma/adapter-pg.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DIRECT_URL'),
    shadowDatabaseUrl: process.env['SHADOW_DATABASE_URL'] || undefined,
  },
});
