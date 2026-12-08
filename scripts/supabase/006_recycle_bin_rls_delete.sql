-- Add DELETE policies for the anon role on dental_studies and dental_images
-- Required for Recycle Bin permanent delete / empty recycle bin operations
-- The anon key is browser-visible by design, single-tenant app, no service-role key in web/
-- Safe to re-run: each policy is created only when pg_policies has no match.

DO $$
BEGIN
  -- dental_studies: anon delete
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_studies'
      AND policyname = 'anon_studies_delete') THEN
    CREATE POLICY anon_studies_delete ON dental_studies FOR DELETE
      TO anon USING (true);
  END IF;

  -- dental_images: anon delete
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'dental_images'
      AND policyname = 'anon_images_delete') THEN
    CREATE POLICY anon_images_delete ON dental_images FOR DELETE
      TO anon USING (true);
  END IF;
END $$;