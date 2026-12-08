-- Reviews (customer rates provider), manual payment records, job expiry, radius-search index.
-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('MANUAL');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED');

-- AlterEnum
ALTER TYPE "JobStatus" ADD VALUE 'EXPIRED';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'JOB_EXPIRING_SOON';
ALTER TYPE "NotificationType" ADD VALUE 'JOB_EXPIRED';
ALTER TYPE "NotificationType" ADD VALUE 'REVIEW_RECEIVED';
ALTER TYPE "NotificationType" ADD VALUE 'PAYMENT_UPDATED';
ALTER TYPE "NotificationType" ADD VALUE 'PAYMENT_CONFIRMED';

-- AlterTable: job expiry. Existing OPEN jobs get at least 7 days' notice; others keep a historical value.
ALTER TABLE "jobs" ADD COLUMN     "expires_at" TIMESTAMPTZ,
ADD COLUMN     "expiry_warned_at" TIMESTAMPTZ;

UPDATE "jobs" SET "expires_at" = CASE
  WHEN "status" = 'OPEN' THEN GREATEST("created_at" + INTERVAL '30 days', now() + INTERVAL '7 days')
  ELSE "created_at" + INTERVAL '30 days'
END;

ALTER TABLE "jobs" ALTER COLUMN "expires_at" SET NOT NULL;

-- AlterTable
ALTER TABLE "provider_profiles" ADD COLUMN     "rating_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rating_sum" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "provider_reviews" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "reviewer_id" UUID,
    "provider_id" UUID NOT NULL,
    "rating" SMALLINT NOT NULL,
    "comment" TEXT,
    "hidden_at" TIMESTAMPTZ,
    "hidden_by_id" UUID,
    "hidden_reason" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "provider_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_payments" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "payer_id" UUID,
    "payee_id" UUID,
    "amount_cents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'AUD',
    "includes_gst" BOOLEAN NOT NULL DEFAULT true,
    "method" "PaymentMethod" NOT NULL DEFAULT 'MANUAL',
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "recorded_by_id" UUID,
    "confirmed_by_id" UUID,
    "paid_at" TIMESTAMPTZ,
    "gateway" TEXT,
    "gateway_reference" TEXT,
    "gateway_data" JSONB,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "job_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "provider_reviews_job_id_key" ON "provider_reviews"("job_id");

-- CreateIndex
CREATE INDEX "provider_reviews_provider_id_created_at_idx" ON "provider_reviews"("provider_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "provider_reviews_reviewer_id_idx" ON "provider_reviews"("reviewer_id");

-- CreateIndex
CREATE INDEX "provider_reviews_hidden_by_id_idx" ON "provider_reviews"("hidden_by_id");

-- CreateIndex
CREATE INDEX "job_payments_job_id_idx" ON "job_payments"("job_id");

-- CreateIndex
CREATE INDEX "job_payments_payer_id_idx" ON "job_payments"("payer_id");

-- CreateIndex
CREATE INDEX "job_payments_payee_id_idx" ON "job_payments"("payee_id");

-- CreateIndex
CREATE INDEX "jobs_status_expires_at_idx" ON "jobs"("status", "expires_at");

-- CreateIndex
CREATE INDEX "jobs_approx_lat_approx_lng_idx" ON "jobs"("approx_lat", "approx_lng");

-- AddForeignKey
ALTER TABLE "provider_reviews" ADD CONSTRAINT "provider_reviews_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_reviews" ADD CONSTRAINT "provider_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_reviews" ADD CONSTRAINT "provider_reviews_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_reviews" ADD CONSTRAINT "provider_reviews_hidden_by_id_fkey" FOREIGN KEY ("hidden_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_payments" ADD CONSTRAINT "job_payments_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_payments" ADD CONSTRAINT "job_payments_payer_id_fkey" FOREIGN KEY ("payer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_payments" ADD CONSTRAINT "job_payments_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Hand-written ----------------------------------------------------------------

ALTER TABLE "provider_reviews"
  ADD CONSTRAINT "provider_reviews_rating_check" CHECK ("rating" BETWEEN 1 AND 5),
  ADD CONSTRAINT "provider_reviews_comment_check" CHECK ("comment" IS NULL OR char_length("comment") <= 1000);

ALTER TABLE "provider_profiles"
  ADD CONSTRAINT "provider_profiles_rating_check" CHECK ("rating_count" >= 0 AND "rating_sum" >= 0);

ALTER TABLE "job_payments"
  ADD CONSTRAINT "job_payments_amount_check" CHECK ("amount_cents" > 0),
  ADD CONSTRAINT "job_payments_note_check" CHECK ("note" IS NULL OR char_length("note") <= 500);

-- At most one live (non-cancelled) payment per job. Several rows remain possible for a future deposit/balance flow.
CREATE UNIQUE INDEX "job_payments_one_live_per_job" ON "job_payments"("job_id") WHERE "status" <> 'CANCELLED' AND "is_active";

-- A gateway's transaction id is unique.
CREATE UNIQUE INDEX "job_payments_gateway_reference_key" ON "job_payments"("gateway_reference") WHERE "gateway_reference" IS NOT NULL;

-- No Supabase Data API access (same as every other table).
ALTER TABLE "provider_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_payments" ENABLE ROW LEVEL SECURITY;
