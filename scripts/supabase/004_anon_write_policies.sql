-- Allow the Supabase anon key (role `anon`) to read and write the writable
-- tables used by the Web Viewer's local-first sync. All existing policies are
-- `TO authenticated`, which the anon key never matches. With RLS enabled and
-- no matching policy, Postgres denies by default — so the capture outbox drain
-- (which uses `createDentalClient()` with the anon key) cannot upsert
-- `dental_studies`, `dental_images`, or upload to the `diamond_xrays` bucket.
--
-- This is safe for this single-tenant app: the anon key is browser-visible by
-- design, and there is no service-role key in `web/`. Service-role imports
-- (outside web/) continue to bypass RLS entirely.
--
-- Safe to re-run: each policy is created only when pg_policies has no match.

DO $$
BEGIN
  -- dental_studies: anon read/insert/update
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_studies'
      AND policyname = 'anon_studies_select') THEN
    CREATE POLICY anon_studies_select ON dental_studies FOR SELECT
      TO anon USING (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_studies'
      AND policyname = 'anon_studies_insert') THEN
    CREATE POLICY anon_studies_insert ON dental_studies FOR INSERT
      TO anon WITH CHECK (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_studies'
      AND policyname = 'anon_studies_update') THEN
    CREATE POLICY anon_studies_update ON dental_studies FOR UPDATE
      TO anon USING (true) WITH CHECK (true);
  END IF;

  -- dental_images: anon read/insert/update
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_images'
      AND policyname = 'anon_images_select') THEN
    CREATE POLICY anon_images_select ON dental_images FOR SELECT
      TO anon USING (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_images'
      AND policyname = 'anon_images_insert') THEN
    CREATE POLICY anon_images_insert ON dental_images FOR INSERT
      TO anon WITH CHECK (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_images'
      AND policyname = 'anon_images_update') THEN
    CREATE POLICY anon_images_update ON dental_images FOR UPDATE
      TO anon USING (true) WITH CHECK (true);
  END IF;

  -- storage.objects: anon insert/update on diamond_xrays bucket
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'anon_diamond_xrays_insert') THEN
    CREATE POLICY anon_diamond_xrays_insert ON storage.objects FOR INSERT
      TO anon WITH CHECK (bucket_id = 'diamond_xrays');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'anon_diamond_xrays_update') THEN
    CREATE POLICY anon_diamond_xrays_update ON storage.objects FOR UPDATE
      TO anon USING (bucket_id = 'diamond_xrays')
      WITH CHECK (bucket_id = 'diamond_xrays');
  END IF;
END $$;
