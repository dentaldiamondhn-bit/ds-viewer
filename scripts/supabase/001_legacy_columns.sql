-- Idempotent, additive migration for the Web Viewer MVP.
-- Every statement is guarded so the file is safe to re-run against a Supabase
-- database that already carries the legacy columns and indexes.
-- Existing columns are never altered or dropped; RLS policies live in 002.

-- dental_studies: legacy metadata mirrored from HData.db (all nullable).
ALTER TABLE dental_studies ADD COLUMN IF NOT EXISTS clinic_id uuid;
ALTER TABLE dental_studies ADD COLUMN IF NOT EXISTS legacy_patient_id text;
ALTER TABLE dental_studies ADD COLUMN IF NOT EXISTS legacy_study_id text;
ALTER TABLE dental_studies ADD COLUMN IF NOT EXISTS patient_no text;
ALTER TABLE dental_studies ADD COLUMN IF NOT EXISTS patient_name text;
ALTER TABLE dental_studies ADD COLUMN IF NOT EXISTS s_alignment text;
ALTER TABLE dental_studies ADD COLUMN IF NOT EXISTS s_description text;
ALTER TABLE dental_studies ADD COLUMN IF NOT EXISTS s_comments text;
ALTER TABLE dental_studies ADD COLUMN IF NOT EXISTS is_deleted boolean DEFAULT false;

-- dental_images: legacy image metadata plus the new-app annotation document.
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS clinic_id uuid;
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS legacy_image_id text;
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS i_array_pos integer;
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS t_location_raw text;
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS teeth_universal int[];
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS dentition text;
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS i_comments text;
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS acquire_mode integer;
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS is_deleted boolean DEFAULT false;
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS annotations_json jsonb DEFAULT '{}'::jsonb;

-- Reconciliation keys for the importer upserts.
CREATE UNIQUE INDEX IF NOT EXISTS legacy_study_unique
  ON dental_studies (legacy_patient_id, legacy_study_id);

CREATE UNIQUE INDEX IF NOT EXISTS legacy_image_id_unique
  ON dental_images (legacy_image_id);
