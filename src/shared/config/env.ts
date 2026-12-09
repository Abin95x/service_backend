import { z } from 'zod';

const optionalString = z
  .string()
  .trim()
  .transform((v) => (v === '' ? undefined : v))
  .optional();

const csv = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  CORS_ALLOWED_ORIGINS: csv,

  // Database
  DATABASE_URL: z.string().min(1),
  DIRECT_URL: z.string().min(1),
  SHADOW_DATABASE_URL: optionalString,
  DATABASE_SSL: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // Supabase root CA (Dashboard > Database > SSL), base64-encoded PEM. Enables certificate verification.
  DATABASE_SSL_CA_BASE64: optionalString,

  // Storage (S3-compatible)
  STORAGE_BUCKET_NAME: z.string().min(1),
  STORAGE_PRIVATE_BUCKET_NAME: optionalString,
  STORAGE_REGION: z.string().min(1),
  STORAGE_ENDPOINT: optionalString,
  STORAGE_ACCESS_KEY_ID: z.string().min(1),
  STORAGE_SECRET_ACCESS_KEY: z.string().min(1),
  STORAGE_PUBLIC_BASE_URL: z.url(),
  STORAGE_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  // Auth
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  ADMIN_REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(1),
  // Comma-separated: iOS, Android and web client IDs may all issue ID tokens.
  GOOGLE_CLIENT_ID: csv.pipe(z.array(z.string()).min(1)),
  // DEV ONLY: accept fake Google ID tokens of the form "dev-google-token:<email>". Refused in production.
  DEV_FAKE_GOOGLE_LOGIN: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Swagger UI at /docs. Defaults to on locally and off on a hosted server (it maps the whole API for attackers).
  API_DOCS_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),

  // External services. Address search: Geoapify (free tier) by default, or Google Places (New).
  PLACES_PROVIDER: z.enum(['geoapify', 'google']).default('geoapify'),
  GEOAPIFY_API_KEY: optionalString,
  GOOGLE_MAPS_API_KEY: optionalString,

  // Retention
  ID_DOCUMENT_RETENTION_DAYS_REJECTED: z.coerce.number().int().nonnegative().default(30),

  // Jobs and reviews
  JOB_EXPIRY_DAYS: z.coerce.number().int().min(1).max(365).default(30), // OPEN jobs expire this long after posting/reopening
  JOB_EXPIRY_WARNING_DAYS: z.coerce.number().int().min(0).max(30).default(3), // owner is warned this long before expiry
  REVIEW_WINDOW_DAYS: z.coerce.number().int().min(1).max(365).default(30), // days after completion the owner can review

  // Cache and rate limits. Unset = caching off and in-memory rate limits (fine for one dev server).
  REDIS_URL: optionalString,

  // Optional integrations
  FIREBASE_SERVICE_ACCOUNT_JSON_BASE64: optionalString,
  EXPO_ACCESS_TOKEN: optionalString,
  EMAIL_USER: optionalString,
  EMAIL_APP_PASSWORD: optionalString,
  SECURITY_ALERT_EMAILS: csv,
  SECURITY_ALERT_WEBHOOK_URL: optionalString,
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    // Fail fast: the app must not start with missing or invalid config.
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const env = result.data;
  const placesKey = env.PLACES_PROVIDER === 'google' ? 'GOOGLE_MAPS_API_KEY' : 'GEOAPIFY_API_KEY';
  if (!env[placesKey]) {
    throw new Error(`Invalid environment configuration:\n  - ${placesKey}: required when PLACES_PROVIDER=${env.PLACES_PROVIDER}`);
  }
  if (env.DEV_FAKE_GOOGLE_LOGIN && env.NODE_ENV === 'production') {
    throw new Error('Invalid environment configuration:\n  - DEV_FAKE_GOOGLE_LOGIN must not be enabled in production');
  }
  // NODE_ENV defaults to development, so a hosted server where it was never set must not be trusted
  // to be a dev machine. Render sets RENDER=true on every service.
  const hosted = env.NODE_ENV === 'production' || Boolean(source.RENDER);
  if (env.DEV_FAKE_GOOGLE_LOGIN && hosted) {
    // Fake Google tokens let anyone sign in as any email. Refuse them rather than take the server down.
    // eslint-disable-next-line no-console
    console.error('SECURITY: DEV_FAKE_GOOGLE_LOGIN is ignored on a hosted server. Remove it from this environment and set NODE_ENV=production.');
    env.DEV_FAKE_GOOGLE_LOGIN = false;
  }
  env.API_DOCS_ENABLED ??= !hosted;
  return env;
}
