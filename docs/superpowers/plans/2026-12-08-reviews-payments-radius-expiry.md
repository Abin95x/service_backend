# Reviews, Manual Payments, Radius Search, Job Expiry — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add provider reviews, manual payment records, radius job search and job expiry to the backend.

**Architecture:** One migration adds all data. Two new self-contained modules (`payments`, `reviews`) own their tables and look up job parties with their own queries, so they never import `JobsModule`; `JobsModule` and `AdminModule` import them. Radius search adds a raw-SQL id prefilter in front of the existing Prisma browse. Expiry is a status + `expires_at` column + hourly cron in `JobsModule`.

**Tech Stack:** NestJS 11, Prisma 7 (pg adapter), Zod (nestjs-zod), @nestjs/schedule, Jest.

**Spec:** `docs/superpowers/specs/2026-12-08-reviews-payments-radius-expiry-design.md`

## Global Constraints

- Follow the existing module layout: `domain/` (types, rules, abstract repo = DI token), `application/` (use cases), `infrastructure/` (Prisma), `presentation/` (controller, Zod DTOs).
- Every write that spans rows runs in `UnitOfWork.run`; notifications are sent after it commits.
- Every admin write records `AuditLog.record` inside the same transaction.
- New tables: `id uuid` (uuidv7 default via Prisma), `is_active boolean default true`, RLS enabled.
- Status enums in `src/shared/domain/enums.ts` must match the Prisma enums exactly.
- Radius search reads only `jobs.approx_lat/approx_lng`, never `job_locations`.
- Env: `JOB_EXPIRY_DAYS` (default 30), `JOB_EXPIRY_WARNING_DAYS` (default 3), `REVIEW_WINDOW_DAYS` (default 30).
- No git commits unless the user asks (repo policy for this session).

## Review Focus

1. Expired-but-not-yet-swept job (cron lag): must not appear in browse or radius results and must reject new requests → tested in Task 2 (`assertRequestable` with past `expiresAt`).
2. Admin hides a review twice / unhides a visible one: counters must not drift → conditional update, tested in Task 5 (`ReviewRules`) and enforced by `hideIf`/`unhideIf` returning booleans.
3. Payment confirmed then job cancelled: PAID row must stay PAID → Task 4 `cancelPendingForJob` only touches PENDING.
4. `radiusKm` sent without `lat/lng`, or only one of `lat/lng`: 422, not silently ignored → Task 3 DTO test.
5. Reopening an expired job whose providers were auto-rejected: they can request again → Task 2 test on `canReRequest`.

---

### Task 1: Schema, migration, enums, env

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261208120000_reviews_payments_expiry/migration.sql`
- Modify: `src/shared/domain/enums.ts`, `src/shared/config/env.ts`, `.env.example`

**Produces:**
- Prisma: `JobStatus.EXPIRED`; `Job.expiresAt DateTime`, `Job.expiryWarnedAt DateTime?`; `ProviderProfile.ratingCount Int @default(0)`, `ratingSum Int @default(0)`; models `ProviderReview` (`provider_reviews`) and `JobPayment` (`job_payments`) with fields from the spec; enums `PaymentMethod { MANUAL }`, `PaymentStatus { PENDING PAID CANCELLED }`; `NotificationType` + `REVIEW_RECEIVED PAYMENT_UPDATED PAYMENT_CONFIRMED JOB_EXPIRING_SOON JOB_EXPIRED`.
- TS: `JOB_STATUSES` const (`'OPEN','ASSIGNED','COMPLETED','CANCELLED','EXPIRED'`) and `JobStatus` derived from it; `PaymentStatus`, `PaymentMethod` types; extended `NotificationType`.
- Env keys from Global Constraints.

SQL must include: `ALTER TYPE "JobStatus" ADD VALUE 'EXPIRED'`; notification enum values; new columns with backfill (`expires_at` per spec, then `SET NOT NULL`); indexes `jobs(status, expires_at)`, `jobs(approx_lat, approx_lng)`; CHECKs `rating BETWEEN 1 AND 5`, `amount_cents > 0`, `char_length(comment) <= 1000`; unique `provider_reviews(job_id)`; partial unique `job_payments(job_id) WHERE status <> 'CANCELLED' AND is_active`; partial unique `job_payments(gateway_reference) WHERE gateway_reference IS NOT NULL`; RLS on both new tables.

- [ ] **Step 1:** Edit schema and enums; run `npx prisma validate` → "is valid".
- [ ] **Step 2:** Write migration SQL; apply all migrations on a throwaway Postgres (`docker run postgres:16`) with `DATABASE_URL/DIRECT_URL` pointing at it; then `npx prisma migrate diff --from-url <tmp> --to-schema-datamodel prisma/schema.prisma --script` → empty diff.
- [ ] **Step 3:** `npx prisma generate && npm run typecheck` → passes (fix enum widenings in admin DTO/read model by using `JOB_STATUSES`).

### Task 2: Job expiry

**Files:**
- Modify: `src/modules/jobs/domain/job.ts`, `src/modules/jobs/domain/job.spec.ts`, `src/modules/jobs/application/job.use-cases.ts`, `src/modules/jobs/application/job-request.use-cases.ts`, `src/modules/jobs/infrastructure/prisma-job.repositories.ts`, `src/modules/jobs/presentation/jobs.controller.ts`, `src/modules/jobs/presentation/job.presenter.ts`, `src/modules/jobs/jobs.module.ts`
- Create: `src/modules/jobs/application/job-expiry.tasks.ts`
- Modify: `src/modules/admin/presentation/admin.controller.ts`, `src/modules/admin/infrastructure/prisma-admin-read-model.ts` (EXPIRED in filter + `expiredJobs` stat)

**Interfaces:**
- `Job` gains `expiresAt: Date; expiryWarnedAt: Date | null`. `NewJob` gains `expiresAt: Date`.
- `JobRules.assertRequestable(job: Pick<Job,'ownerId'|'status'|'expiresAt'>, providerId, now = new Date())` — throws `JOB_NOT_OPEN` when status ≠ OPEN **or** `expiresAt <= now`.
- `JobRules.assertReopenable(job, userId)` — owner only (`NOT_JOB_OWNER`), status must be EXPIRED (`JOB_NOT_EXPIRED`).
- `JobRules.canReRequest(status: JobRequestStatus): boolean` — true for `WITHDRAWN` and `AUTO_REJECTED`.
- `JobRules.expiryFrom(now: Date, days: number): Date`.
- Repo: `findExpiring(before: Date, limit: number): Promise<Array<Pick<Job,'id'|'ownerId'|'title'>>>` (OPEN, `expiryWarnedAt` null, `expiresAt <= before`); `markWarned(id): Promise<boolean>` (conditional on null); `findExpired(now, limit)` (OPEN, `expiresAt <= now`); `transition` data type also accepts `expiresAt`, `expiryWarnedAt`.
- Browse `where` adds `expiresAt: { gt: new Date() }` when status is OPEN.
- `JobUseCases.reopen(userId, jobId): Promise<JobDetail>`; `JobUseCases.expire(jobId): Promise<boolean>` (transition OPEN→EXPIRED, auto-reject pending, notify owner + providers `JOB_EXPIRED`, after commit).
- `JobExpiryTasks.run()` — `@Cron(CronExpression.EVERY_HOUR, { name: 'job-expiry', timeZone: 'Australia/Sydney' })`, loops batches of 100 for warn then expire; sends `JOB_EXPIRING_SOON` to owner.
- Route: `POST /jobs/:id/reopen`. Presenter `summary` adds `expiresAt`.

- [ ] **Step 1: Failing tests in `job.spec.ts`**
  - `assertRequestable` with `status:'OPEN', expiresAt: past` → `'JOB_NOT_OPEN'`; future → `null`.
  - `assertReopenable`: EXPIRED+owner → `null`; OPEN → `'JOB_NOT_EXPIRED'`; other user → `'NOT_JOB_OWNER'`.
  - `canReRequest('AUTO_REJECTED') === true`, `('WITHDRAWN') === true`, `('REJECTED') === false`.
  - `expiryFrom(new Date('2026-01-01T00:00:00Z'), 30).toISOString() === '2026-01-31T00:00:00.000Z'`.
- [ ] **Step 2:** `npx jest src/modules/jobs` → FAIL.
- [ ] **Step 3:** Implement the interfaces above; `create` sets `expiresAt = expiryFrom(now, JOB_EXPIRY_DAYS)` (inject `APP_CONFIG`); request flow uses `canReRequest` for the reopen branch.
- [ ] **Step 4:** `npx jest && npm run typecheck` → PASS.

### Task 3: Radius search

**Files:**
- Create: `src/shared/domain/geo.ts`, `src/shared/domain/geo.spec.ts`
- Modify: `src/modules/jobs/domain/job.ts` (`BrowseFilter.near?: { lat: number; lng: number; radiusKm: number }`), `prisma-job.repositories.ts`, `job.use-cases.ts` (`BrowseInput.near`), `jobs.controller.ts`, `job.presenter.ts`

**Interfaces:**
- `haversineKm(a: {lat,lng}, b: {lat,lng}): number`
- `boundingBox(center: {lat,lng}, radiusKm: number): { minLat, maxLat, minLng, maxLng }` — lat delta `r/111.32`; lng delta `r/(111.32*cos(lat))`, clamped to ±180/±90.
- Repo `browse`: when `f.near`, `$queryRaw` ids (`status='OPEN' AND is_active AND expires_at > now()` + bbox + haversine SQL ≤ r), then add `id: { in: ids }` to the Prisma `where` (empty ids → return `[]`).
- DTO: `lat`, `lng` (`z.coerce.number()` with the existing `latitude`/`longitude` bounds), `radiusKm` `z.coerce.number().min(1).max(100)`; `.superRefine`: lat and lng both or neither; radiusKm requires them. Default radius 25 when lat/lng given.
- Presenter: `summary(j, near?)` adds `distanceKm` rounded to 1 decimal when `near` given.

- [ ] **Step 1: Failing tests in `geo.spec.ts`**
  - Sydney CBD (-33.8688, 151.2093) → Parramatta (-33.8150, 151.0011) ≈ 20.1 km (`toBeCloseTo(20.1, 0)`).
  - Same point → 0.
  - `boundingBox({lat:-33.8688,lng:151.2093}, 10)`: `maxLat - minLat` ≈ `0.1797` (2·10/111.32, 3 dp); every point at 10 km N/E/S/W lies inside.
  - DTO schema: `{ lat: '-33.8' }` alone → fails; `{ radiusKm: '5' }` alone → fails; all three → passes; none → passes. (Test the exported `browseJobsSchema`.)
- [ ] **Step 2:** `npx jest src/shared/domain/geo.spec.ts` → FAIL.
- [ ] **Step 3:** Implement; export `browseJobsSchema` from the controller file.
- [ ] **Step 4:** `npx jest && npm run typecheck` → PASS.

### Task 4: Payments module

**Files:**
- Create: `src/modules/payments/domain/payment.ts`, `src/modules/payments/domain/payment.spec.ts`, `src/modules/payments/application/payment.use-cases.ts`, `src/modules/payments/infrastructure/prisma-payment.repository.ts`, `src/modules/payments/presentation/payments.controller.ts`, `src/modules/payments/presentation/payment.presenter.ts`, `src/modules/payments/payments.module.ts`
- Modify: `src/app.module.ts`, `jobs.module.ts` (import), `job.use-cases.ts` (`doCancel` calls `payments.cancelPendingForJob(jobId)` inside the transaction), `jobs.controller.ts` (`GET jobs/:id` adds `payment` for owner/assigned provider), `admin.module.ts` + `admin.controller.ts` (job detail `payment`)

**Interfaces:**
- `JobPayment { id, jobId, payerId, payeeId, amountCents, currency, includesGst, method, status, note, recordedById, confirmedById, paidAt, createdAt, updatedAt }`
- `JobParties { jobId, title, status: JobStatus, ownerId, assignedProviderId: string | null }`
- `PaymentRules.assertCanRecord(job: JobParties, userId)` — not owner/provider → `forbidden`; status not ASSIGNED/COMPLETED → `JOB_NOT_ASSIGNED`.
- `PaymentRules.assertCanEdit(p: JobPayment | null)` — PAID → `PAYMENT_ALREADY_PAID`.
- `PaymentRules.assertCanConfirm(job, userId, p)` — userId ≠ assigned provider → `NOT_ASSIGNED_PROVIDER`; `p` null → `PAYMENT_NOT_RECORDED`.
- Abstract `PaymentRepository`: `jobParties(jobId)`, `findActiveForJob(jobId)`, `upsertPending(input)`, `setStatusIf(id, from, to, data)`: boolean, `cancelPendingForJob(jobId)`: number.
- `PaymentUseCases`: `get(userId, jobId)`, `record(userId, jobId, { amountCents, includesGst, note })`, `markPaid(userId, jobId)`, `markUnpaid(userId, jobId)`, `forJob(jobId)` (admin/job detail, no auth), `cancelPendingForJob(jobId)`.
- Routes: `GET /jobs/:id/payment`, `PUT /jobs/:id/payment`, `POST /jobs/:id/payment/paid`, `POST /jobs/:id/payment/unpaid`.
- Notifications: `PAYMENT_UPDATED` to the other party on record; `PAYMENT_CONFIRMED` to owner on paid.

- [ ] **Step 1: Failing tests in `payment.spec.ts`** for each rule above (owner and provider can record on ASSIGNED and COMPLETED; stranger → `FORBIDDEN`; OPEN → `JOB_NOT_ASSIGNED`; PAID edit → `PAYMENT_ALREADY_PAID`; owner confirm → `NOT_ASSIGNED_PROVIDER`; confirm with null → `PAYMENT_NOT_RECORDED`).
- [ ] **Step 2:** `npx jest src/modules/payments` → FAIL.
- [ ] **Step 3:** Implement module and wiring.
- [ ] **Step 4:** `npx jest && npm run typecheck` → PASS.

### Task 5: Reviews module

**Files:**
- Create: `src/modules/reviews/domain/review.ts`, `review.spec.ts`, `application/review.use-cases.ts`, `infrastructure/prisma-review.repository.ts`, `presentation/reviews.controller.ts` (user + admin controllers), `reviews.module.ts`
- Modify: `src/app.module.ts`, `jobs.module.ts`, `jobs.controller.ts` (`GET jobs/:id` adds `review`, `canReview` for owner), `prisma-job.repositories.ts` + `job.ts` + `job.presenter.ts` (request provider gets `rating: { average, count }`), `providers` profile repo/domain (`rating`), `src/shared/domain/value-objects.ts` (`ratingSummary(sum, count)`)

**Interfaces:**
- `ratingSummary(sum: number, count: number): { average: number | null; count: number }` — average rounded to 1 dp, `null` when count 0.
- `ReviewRules.assertCanReview(job: { ownerId; assignedProviderId; status; completedAt }, userId, existing: boolean, windowDays, now = new Date())` — not owner → `NOT_JOB_OWNER`; status ≠ COMPLETED or no provider → `JOB_NOT_COMPLETED`; existing → `ALREADY_REVIEWED`; `now > completedAt + windowDays` → `REVIEW_WINDOW_CLOSED`.
- `ReviewRules.canReview(...)` same inputs → boolean.
- Abstract `ReviewRepository`: `jobForReview(jobId)`, `findByJob(jobId)`, `create(input)` (also `ratingCount+1, ratingSum+rating` on the profile), `listForProvider(providerId, cursor, limit)` (visible only), `providerRating(providerId)`, `adminList(filter, skip, take)`, `hideIf(id, adminId, reason)`: boolean (and decrements), `unhideIf(id)`: boolean (and increments), `findById(id)`.
- `ReviewUseCases`: `create(userId, jobId, { rating, comment })`, `forJob(userId, jobId)` → `{ review, canReview }`, `listForProvider(providerId, cursor, limit)`, `adminList`, `hide(adminId, id, reason, meta)`, `unhide(adminId, id, meta)`.
- Routes: `POST /jobs/:id/review`, `GET /providers/:userId/reviews`, `GET /admin/reviews`, `POST /admin/reviews/:id/hide`, `POST /admin/reviews/:id/unhide`. Audit actions `review.hide` / `review.unhide`.
- Notification `REVIEW_RECEIVED` to the provider.

- [ ] **Step 1: Failing tests in `review.spec.ts`**: each error code above; window boundary (completed 30 days ago exactly → allowed; 30 days + 1 min → `REVIEW_WINDOW_CLOSED`); `ratingSummary(9, 2)` → `{ average: 4.5, count: 2 }`; `ratingSummary(0, 0)` → `{ average: null, count: 0 }`; `ratingSummary(13, 3)` → `4.3`.
- [ ] **Step 2:** `npx jest src/modules/reviews src/shared` → FAIL.
- [ ] **Step 3:** Implement module, wiring and rating surfaces.
- [ ] **Step 4:** `npx jest && npm run typecheck` → PASS.

### Task 6: Docs and full verification

**Files:** Modify `README.md`.

- [ ] **Step 1:** README: add the four features to "Key behaviours", new env keys, list `payments`/`reviews` modules; remove ABN text (layout comment, Providers row, value-objects mention).
- [ ] **Step 2:** `npm run build && npx jest` → PASS. Re-run Task 1 Step 2 drift check → empty.
- [ ] **Step 3:** Boot the app against the throwaway DB (with dummy env) and hit `GET /health` → `{"status":"ok"}`; Swagger lists the new routes.
