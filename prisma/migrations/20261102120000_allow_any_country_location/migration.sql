-- Allow locations and phone numbers from any country.

-- State/region becomes free text (trade licence states stay Australian).
ALTER TABLE "users"                 ALTER COLUMN "state" TYPE VARCHAR(80) USING "state"::text;
ALTER TABLE "provider_applications" ALTER COLUMN "state" TYPE VARCHAR(80) USING "state"::text;
ALTER TABLE "jobs"                  ALTER COLUMN "state" TYPE VARCHAR(80) USING "state"::text;
ALTER TABLE "job_locations"         ALTER COLUMN "state" TYPE VARCHAR(80) USING "state"::text;

-- Postcodes are no longer 4 digits only (e.g. Indian PIN codes have 6).
ALTER TABLE "users"                 DROP CONSTRAINT IF EXISTS "users_postcode_chk";
ALTER TABLE "provider_applications" DROP CONSTRAINT IF EXISTS "prov_app_postcode_chk";
ALTER TABLE "jobs"                  DROP CONSTRAINT IF EXISTS "jobs_postcode_chk";
ALTER TABLE "job_locations"         DROP CONSTRAINT IF EXISTS "job_loc_postcode_chk";
ALTER TABLE "users"                 ALTER COLUMN "postcode" TYPE VARCHAR(12) USING trim("postcode");
ALTER TABLE "provider_applications" ALTER COLUMN "postcode" TYPE VARCHAR(12) USING trim("postcode");
ALTER TABLE "jobs"                  ALTER COLUMN "postcode" TYPE VARCHAR(12) USING trim("postcode");
ALTER TABLE "job_locations"         ALTER COLUMN "postcode" TYPE VARCHAR(12) USING trim("postcode");

-- Phones: any country (E.164 when recognised, otherwise 7–15 digits).
ALTER TABLE "users"                 DROP CONSTRAINT IF EXISTS "users_phone_chk";
ALTER TABLE "provider_applications" DROP CONSTRAINT IF EXISTS "prov_app_phone_chk";
ALTER TABLE "users"                 ADD CONSTRAINT "users_phone_chk"    CHECK ("phone" IS NULL OR "phone" ~ '^\+?[0-9]{7,15}$');
ALTER TABLE "provider_applications" ADD CONSTRAINT "prov_app_phone_chk" CHECK ("phone" ~ '^\+?[0-9]{7,15}$');
