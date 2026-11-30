-- Additive live-sync schema for the Web Viewer. Safe to re-run.
-- Writable allow-list: dental_studies, dental_images, and Storage bucket diamond_xrays.
-- 001 owns the legacy dental columns; 002 owns the single-tenant Clerk
-- SELECT/UPDATE policies. This file adds the remaining image columns, the
-- reconciliation unique indexes, and INSERT/UPDATE policies for live captures.
-- No other clinical table is created, altered, or granted a policy here.
-- Service-role imports omit captured_by and therefore leave it NULL.

-- Raw legacy text avoids timezone drift; captured_by records the Clerk sub on
-- client inserts without affecting historical service-role imports.
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS image_date text;
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS i_modify_date text;
ALTER TABLE dental_images ADD COLUMN IF NOT EXISTS captured_by text DEFAULT (auth.jwt() ->> 'sub');

-- Reconciliation keys. Reuse the 001 index names so re-running 001 and 003
-- cannot create duplicate unique indexes.
CREATE UNIQUE INDEX IF NOT EXISTS legacy_study_unique ON dental_studies (legacy_patient_id, legacy_study_id);
CREATE UNIQUE INDEX IF NOT EXISTS legacy_image_id_unique ON dental_images (legacy_image_id);

ALTER TABLE dental_studies ENABLE ROW LEVEL SECURITY;
ALTER TABLE dental_images ENABLE ROW LEVEL SECURITY;

-- Postgres has no CREATE POLICY IF NOT EXISTS. Drop our own policies first so
-- a re-run cannot duplicate or resurrect a stale definition.
DROP POLICY IF EXISTS live_studies_select ON dental_studies;
DROP POLICY IF EXISTS live_studies_insert ON dental_studies;
DROP POLICY IF EXISTS live_studies_update ON dental_studies;
DROP POLICY IF EXISTS live_images_select ON dental_images;
DROP POLICY IF EXISTS live_images_insert ON dental_images;
DROP POLICY IF EXISTS live_images_update ON dental_images;
DROP POLICY IF EXISTS live_diamond_xrays_insert ON storage.objects;
DROP POLICY IF EXISTS live_diamond_xrays_update ON storage.objects;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_studies'
      AND policyname = 'live_studies_select') THEN
    CREATE POLICY live_studies_select ON dental_studies FOR SELECT
      TO authenticated USING (auth.role() = 'authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_studies'
      AND policyname = 'live_studies_insert') THEN
    CREATE POLICY live_studies_insert ON dental_studies FOR INSERT
      TO authenticated WITH CHECK (auth.role() = 'authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_studies'
      AND policyname = 'live_studies_update') THEN
    CREATE POLICY live_studies_update ON dental_studies FOR UPDATE
      TO authenticated
      USING (auth.role() = 'authenticated')
      WITH CHECK (auth.role() = 'authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_images'
      AND policyname = 'live_images_select') THEN
    CREATE POLICY live_images_select ON dental_images FOR SELECT
      TO authenticated USING (auth.role() = 'authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_images'
      AND policyname = 'live_images_insert') THEN
    CREATE POLICY live_images_insert ON dental_images FOR INSERT
      TO authenticated WITH CHECK (auth.role() = 'authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_images'
      AND policyname = 'live_images_update') THEN
    CREATE POLICY live_images_update ON dental_images FOR UPDATE
      TO authenticated
      USING (auth.role() = 'authenticated')
      WITH CHECK (auth.role() = 'authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'live_diamond_xrays_insert') THEN
    CREATE POLICY live_diamond_xrays_insert ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (auth.role() = 'authenticated' AND bucket_id = 'diamond_xrays');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'live_diamond_xrays_update') THEN
    CREATE POLICY live_diamond_xrays_update ON storage.objects FOR UPDATE
      TO authenticated
      USING (auth.role() = 'authenticated' AND bucket_id = 'diamond_xrays')
      WITH CHECK (auth.role() = 'authenticated' AND bucket_id = 'diamond_xrays');
  END IF;
END $$;
