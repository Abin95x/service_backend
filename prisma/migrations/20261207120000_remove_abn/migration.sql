-- Providers are verified by an admin reviewing their documents; the ABN check is gone.
ALTER TABLE "provider_applications"
  DROP COLUMN "abn",
  DROP COLUMN "abn_entity_name",
  DROP COLUMN "abn_status",
  DROP COLUMN "abn_gst_registered",
  DROP COLUMN "abn_lookup_response",
  DROP COLUMN "abn_checked_at";

ALTER TABLE "provider_profiles"
  DROP COLUMN "abn",
  DROP COLUMN "gst_registered";
