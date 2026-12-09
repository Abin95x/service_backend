# Service Marketplace API (Australia)

NestJS + Prisma (PostgreSQL) + Socket.IO. Serves the React Native app (`../service_app`) and the Next.js admin panel (`../service_admin_web`).

## Run

```bash
npm install              # also generates the Prisma client
cp .env.example .env     # fill in values; the app refuses to start if any required value is missing
npm run prisma:deploy    # apply migrations
npm run db:seed          # categories, draft legal docs, first super admin (SEED_ADMIN_*)
npm run start:dev        # http://localhost:3000, Swagger at /docs
npm test                 # unit tests
```

## Layout (Clean Architecture, per feature)

```
src/
  shared/                       cross-cutting
    config/                     Zod env validation (fail fast), data-residency warning
    domain/                     errors, enums, value objects (AU phone, AUD, approx location), geo (haversine, bounding box), uuidv7
    application/                ports: UnitOfWork, RealtimePublisher
    infrastructure/prisma/      PrismaService (pg adapter), transactional UnitOfWork (AsyncLocalStorage)
    presentation/http/          exception filter, auth decorators, Zod schemas, pagination
  modules/<feature>/
    domain/                     entities, rules, repository interfaces (abstract classes = DI tokens)
    application/                use cases, ports (e.g. PushSender, ObjectStorage)
    infrastructure/             Prisma repositories, S3, FCM, Google, argon2 adapters
    presentation/               controllers, DTOs (Zod), presenters, Socket.IO gateway
```

Features: `auth`, `users`, `places`, `legal`, `categories`, `providers`, `jobs` (incl. expiry cron), `reviews`, `payments`, `chat`, `safety` (blocks, reports), `notifications`, `admin`, `audit`, `security` (breach hook), `storage`, `maintenance` (health, retention cron).

## Key behaviours

| Area | Behaviour |
|---|---|
| Auth (mobile) | `POST /auth/google` with a Google ID token. New accounts must send `acceptedLegalDocumentIds` (current Terms + Privacy), otherwise `422 LEGAL_ACCEPTANCE_REQUIRED` with the documents to show. |
| Auth (admin) | `POST /admin/auth/login`. argon2id hashes; 5 failures → 15 min lock + security incident. |
| Tokens | 15 min access JWT; refresh tokens are random, stored as HMAC hashes, rotated on every use. Reusing a rotated token revokes the whole session and logs an incident. |
| Roles | Global guard on every route. Default = mobile user; `@ProviderOnly()` needs an active provider profile; `@AdminOnly(...roles)` for the panel. User/admin status is re-read on each request. |
| Location privacy | Public job data has suburb + an offset point (~1 km grid + random jitter). The exact address (`job_locations`) is returned only to the owner and, after assignment, the assigned provider. |
| Images | Re-encoded with sharp (EXIF/GPS removed). Job images and avatars are public; chat images and ID documents are under `private/` and only served by signed URLs (5–60 min). |
| Providers | Multipart application (`payload` JSON + `idDocument`, `licenceDocuments`, `insuranceDocument`). An admin reviews the documents. Licence required when the category lists the applicant's state. |
| Job search | `GET /jobs` filters by category, state, suburb, postcode and text. Radius search: add `lat`, `lng` (the provider's current position) and `radiusKm` (1–100, default 25); each job then has `distanceKm`. Distance is measured to the public approximate point, never the exact address. Newest first. |
| Job expiry | OPEN jobs expire `JOB_EXPIRY_DAYS` (30) after posting. Hourly sweep: owner warned `JOB_EXPIRY_WARNING_DAYS` (3) before; on expiry the job becomes `EXPIRED`, pending requests are auto-rejected, owner and those providers are notified. `POST /jobs/:id/reopen` (owner) reopens it for another `JOB_EXPIRY_DAYS`; auto-rejected providers can request again. |
| Reviews | After completion the owner rates the assigned provider: `POST /jobs/:id/review` `{ rating 1–5, comment? }`, once, within `REVIEW_WINDOW_DAYS` (30). Not editable. `GET /providers/:userId/reviews` lists visible reviews with `{ average, count }`; the same summary appears on job requests and `GET /provider/profile`. Admins hide/unhide (`/admin/reviews`, audited); hidden reviews don't count. |
| Payments | Settled offline. The owner or the assigned provider records the agreed amount (`PUT /jobs/:id/payment`); only the provider marks it paid (`POST …/payment/paid`, undo with `…/unpaid`). Shown on job detail to both parties and to admins. A pending payment is cancelled with the job; a paid one is kept. `job_payments` has `method`, `status` and `gateway*` columns ready for a payment gateway. |
| Retention | Rejected applications: ID documents deleted after `ID_DOCUMENT_RETENTION_DAYS_REJECTED` (daily 03:00 Sydney). |
| Account deletion | `DELETE /me` with `{ "confirm": "DELETE" }`. Personal data erased/anonymised; jobs, messages and reports kept for records. See `users/domain/account-eraser.ts`. |
| Audit | Every admin write is logged in the same transaction. `admin_audit_logs` is append-only (DB trigger). Viewing ID documents is also logged. |
| Breach hook | `BreachResponseService.report()` records a `security_incidents` row, logs it, and alerts by email/webhook for MEDIUM+. |
| Rate limits | 120/min default; auth 10/min (admin login 5/min); uploads 20/min; chat REST 60/min; sockets 20-event burst, 2/s refill. |
| Address search | `GET /places/autocomplete` and `GET /places/:placeId` proxy Geoapify (default, `PLACES_PROVIDER=geoapify`, results biased to Australia) or Google Places (New) (`PLACES_PROVIDER=google`); the key never reaches the app. |
| Push | The app registers Expo push tokens; they're sent through Expo's push service (`EXPO_ACCESS_TOKEN` optional). Raw FCM tokens go through Firebase if configured. |
| Errors | Always `{ statusCode, code, message, details?, path, timestamp, requestId }`. |

## Realtime chat

Socket.IO namespace `/chat`, connect with `auth: { token: <access token> }`.

| Direction | Event | Payload |
|---|---|---|
| → server | `message:send` | `{ roomId, clientId?, message: { type: 'TEXT', body } \| { type: 'LOCATION', lat, lng } }` → ack `{ ok, data \| error }` |
| → server | `room:read`, `typing` | `{ roomId }` |
| ← client | `message:new`, `room:new`, `room:read`, `room:closed`, `typing`, `notification:new` | |

Images are sent with `POST /chats/:id/images` (multipart) and arrive as `message:new`.

## Database

- Schema: `prisma/schema.prisma`. Migrations in `prisma/migrations` include hand-written SQL: partial unique indexes (one pending application per user, one approved request per job, one open chat room per job), CHECK constraints (postcode, phone, message payloads, review rating, payment amount), one live payment per job, the audit trigger, and RLS enabled on every table (no policies), so Supabase's public API keys can't read data.
- `DATABASE_URL` is used at runtime (pooled). `DIRECT_URL` is used by migrations.

## Open items

- The database is in `ap-northeast-1` (Tokyo). The spec expects an Australian region; a startup warning is logged.
- Push goes through Expo's push service (US-hosted). Notification text includes message previews; consider whether that's acceptable, or switch previews off for chat messages.
- Licence-by-state data in `prisma/seed.ts` is simplified and must be confirmed by the client.
- Legal text in `prisma/content/*.md` is a placeholder for the client's lawyer.
