-- Add missing columns to dental_images used by the Web Viewer's capture
-- outbox drain. The 001 migration created the legacy metadata columns, and
-- 003 added live-sync columns, but study_id, image_path, public_url,
-- file_size, and mime_type were never added to the table. The capture drain
-- (captureSync.ts) upserts these columns, causing a 400 Bad Request from
-- PostgREST because the columns don't exist.
--
-- All columns are nullable: study_id is populated after the dental_studies
-- upsert returns a remote UUID, and image_path/public_url/file_size/mime_type
-- come from the local capture blob.
--
-- Safe to re-run: each column is added with IF NOT EXISTS.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dental_images'
      AND column_name = 'study_id'
  ) THEN
    ALTER TABLE dental_images ADD COLUMN study_id text;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dental_images'
      AND column_name = 'image_path'
  ) THEN
    ALTER TABLE dental_images ADD COLUMN image_path text;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dental_images'
      AND column_name = 'public_url'
  ) THEN
    ALTER TABLE dental_images ADD COLUMN public_url text;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dental_images'
      AND column_name = 'file_size'
  ) THEN
    ALTER TABLE dental_images ADD COLUMN file_size bigint;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dental_images'
      AND column_name = 'mime_type'
  ) THEN
    ALTER TABLE dental_images ADD COLUMN mime_type text;
  END IF;
END $$;
