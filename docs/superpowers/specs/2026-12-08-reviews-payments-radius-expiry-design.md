# Reviews, manual payments, radius search, job expiry — design

Date: 2026-12-08 · Scope: `service_backend` only (app and admin panel follow separately)

## Why

The marketplace works end to end (post → request → assign → chat → complete), but:

- customers have no signal of provider quality when choosing between requests;
- money is settled offline and nothing records it, and a payment gateway is planned later;
- providers can only browse by state/suburb/postcode, not "near me";
- unanswered OPEN jobs stay listed forever.

## Goals

1. **Reviews**: the customer (job owner) rates the assigned provider after completion. Ratings help customers pick providers.
2. **Payments**: record the agreed amount and whether it was paid, manually, in a shape a gateway can plug into later without changing jobs.
3. **Radius search**: providers find OPEN jobs within N km of their current GPS position.
4. **Expiry**: OPEN jobs expire after a fixed period; the owner can repost.

## Non-goals

- Provider-rates-customer reviews; editing or replying to reviews; reporting a review (admins hide instead).
- Any payment gateway, payouts, fees or invoices. No payment is required to complete or review a job.
- Sort-by-distance; saved provider base location / service radius.
- Extending a job before it expires; expiring ASSIGNED jobs that never complete.
- App and admin-panel UI.

## Anti-goals

- Radius search must never use the exact address (`job_locations`). A small radius over exact points could be used to triangulate a home address. Only `jobs.approx_lat/approx_lng` is searched.
- Payment status must not be settable by the customer alone (the receiver confirms).

## Approaches considered

**Radius search**
- *A. Raw SQL candidate ids + existing Prisma browse (chosen).* A `$queryRaw` returns ids of OPEN jobs inside a lat/lng bounding box and within the haversine distance; those ids are added to the existing Prisma `where` as `id: { in: ids }`. Keeps the existing filters, cursor paging and includes untouched; no DB extension.
- *B. PostGIS / earthdistance.* Precise and indexable, but adds an extension, migration complexity and a Prisma `Unsupported` column for little gain at this scale.
- *C. Bounding box in Prisma + filter in JS.* Breaks page sizes (pages come back short), so rejected.

**Provider rating totals**
- *A. Stored counters on `provider_profiles` (`rating_count`, `rating_sum`) updated in the same transaction as the review/hide (chosen).* Cheap for every list that shows a provider.
- *B. Aggregate on read.* Simpler writes, but every job-request list does an aggregate per provider.

**Payments**
- *A. Separate `job_payments` table with method/status/gateway columns, own `payments` module (chosen by the user: "record agreed price + paid").*
- *B. Code structure only (no tables).* Rejected by the user.

## Design

### 1. Reviews (`reviews` module)

**Data**: `provider_reviews`
- `id`, `job_id` (unique — one review per job), `reviewer_id` (job owner, nullable, `SetNull`), `provider_id` (users.id, `Cascade`), `rating` smallint (CHECK 1–5), `comment` text null (max 1000), `hidden_at`, `hidden_by_id` (admin, `SetNull`), `hidden_reason`, `is_active`, `created_at`, `updated_at`.
- `provider_profiles` gains `rating_count int default 0`, `rating_sum int default 0`. Average = sum / count, presented rounded to 1 decimal. Hidden reviews are excluded from both.

**Rules**
- Only the job owner; job status COMPLETED; job has an assigned provider; within `REVIEW_WINDOW_DAYS` (env, default 30) of `completed_at`; no existing review. Not editable or deletable by users.
- Creating a review increments the provider's counters in the same transaction; admin hide decrements, unhide increments (conditional updates so a double hide doesn't double-count).

**API**
- `POST /jobs/:id/review` `{ rating, comment? }` → owner only.
- `GET /providers/:userId/reviews` (cursor paged, any signed-in user) → `{ summary: { average, count }, items: [{ id, rating, comment, reviewer: { name, photo }, jobTitle, createdAt }] }`. Hidden reviews omitted.
- Job detail for the owner includes `review` (their review, or `null`) and `canReview` (bool).
- Provider summary (`average`, `count`) is added to: `GET /jobs/:id/requests` provider block, and `GET /provider/profile`.
- Admin: `GET /admin/reviews` (offset paged, filter by provider/rating/hidden), `POST /admin/reviews/:id/hide` `{ reason }`, `POST /admin/reviews/:id/unhide`. Audited like other admin writes. Roles: ADMIN, SUPER_ADMIN, MODERATOR.
- Notification `REVIEW_RECEIVED` to the provider.

**Account deletion**: reviews are kept (they're about the provider). The reviewer's user row is already anonymised by the eraser, so reviews show the anonymised name. *(Builder's call, flagged for user.)*

### 2. Payments (`payments` module)

**Data**: `job_payments`
- `id`, `job_id`, `payer_id` (owner), `payee_id` (provider), `amount_cents` int (CHECK > 0), `currency` char(3) default `'AUD'`, `includes_gst` bool default true, `method` enum `PaymentMethod { MANUAL }`, `status` enum `PaymentStatus { PENDING, PAID, CANCELLED }`, `note` text null (max 500), `recorded_by_id`, `confirmed_by_id`, `paid_at`, `gateway` text null, `gateway_reference` text null (unique where not null), `gateway_data` jsonb null, `is_active`, `created_at`, `updated_at`.
- Partial unique index: one non-CANCELLED payment per job. (Many rows per job remain possible for a future deposit + balance flow.)
- `gateway*` columns and future enum values (`CARD`, `FAILED`, `REFUNDED`) are reserved for the gateway; today only MANUAL/PENDING/PAID/CANCELLED are written.

**Rules**
- Job must be ASSIGNED or COMPLETED. Owner or assigned provider can set/change the amount while status is PENDING.
- Only the assigned provider can mark PAID, and can undo (PAID → PENDING) if they made a mistake.
- If the job is cancelled, a PENDING payment becomes CANCELLED in the same transaction; a PAID one is left as is.

**API**
- `PUT /jobs/:id/payment` `{ amountCents, includesGst?, note? }` → creates or updates the PENDING payment.
- `POST /jobs/:id/payment/paid` and `POST /jobs/:id/payment/unpaid` → provider only.
- Job detail for owner and assigned provider includes `payment` (or `null`). Admin job detail includes it read-only.
- Notifications: `PAYMENT_UPDATED` to the other party when the amount is set or changed; `PAYMENT_CONFIRMED` to the owner when marked paid.

**Future gateway**: a gateway adds a `method` value, an adapter that creates a row with `gateway`/`gateway_reference`, and a webhook that moves the status. No gateway port is added now; its shape depends on the chosen provider.

### 3. Radius search

- `GET /jobs` gains `lat`, `lng`, `radiusKm` (1–100, default 25). `lat` and `lng` must be sent together; `radiusKm` without them is a validation error.
- Repository: when a point is given, `$queryRaw` selects ids from `jobs` where `status = 'OPEN' AND is_active AND expires_at > now()`, `approx_lat/approx_lng` in the bounding box, and haversine distance ≤ radius. Those ids constrain the existing Prisma query. Order stays newest first (cursor paging unchanged).
- Each job in the response gets `distanceKm` (1 decimal) when a point was sent, computed from the approximate point.
- New index on `jobs (approx_lat, approx_lng)`.
- Antimeridian crossing is not handled (all AU data).

### 4. Job expiry

**Data**: `JobStatus` gains `EXPIRED`. `jobs` gains `expires_at timestamptz not null`, `expiry_warned_at timestamptz null`, index `(status, expires_at)`.
- Backfill: OPEN jobs → `greatest(created_at + 30 days, now() + 7 days)`; other jobs → `created_at + 30 days`.
- New env `JOB_EXPIRY_DAYS` (default 30), `JOB_EXPIRY_WARNING_DAYS` (default 3).

**Behaviour**
- Set on create: `now + JOB_EXPIRY_DAYS`.
- Hourly cron (`Australia/Sydney`), in batches of 100, idempotent via conditional transitions:
  - Warn: OPEN, `expires_at <= now + warning`, `expiry_warned_at is null` → notify owner `JOB_EXPIRING_SOON`, set `expiry_warned_at`.
  - Expire: OPEN, `expires_at <= now` → transition OPEN → EXPIRED, auto-reject pending requests, notify owner and those providers with `JOB_EXPIRED`.
- Browse and request also check `expires_at > now`, so a late cron run never shows or accepts an expired job.
- `POST /jobs/:id/reopen` (owner, EXPIRED only) → OPEN, `expires_at = now + JOB_EXPIRY_DAYS`, `expiry_warned_at = null`.
- Providers whose request was AUTO_REJECTED can request again once the job is OPEN (today only WITHDRAWN requests can be reopened).
- Admin job list/filter and stats accept EXPIRED.

### Cross-cutting

- One Prisma migration with hand-written SQL in the repo's style: enums, tables, CHECKs, partial unique indexes, backfill, `ENABLE ROW LEVEL SECURITY` on new tables.
- `NotificationType` (Prisma and `shared/domain/enums.ts`) gains `REVIEW_RECEIVED`, `PAYMENT_UPDATED`, `PAYMENT_CONFIRMED`, `JOB_EXPIRING_SOON`, `JOB_EXPIRED`.
- Unit tests for the domain rules: review eligibility, payment permissions/transitions, expiry/reopen rules, haversine + bounding box.
- README: document the four features and the new env values; remove the leftover ABN text.

## Left to the builder

Exact file layout inside the new modules (follow `jobs`/`safety`), presenter shapes beyond the fields above, cache invalidation for provider profiles where cached, and batch sizes.
