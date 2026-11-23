-- Single-tenant RLS for the Web Viewer: any Clerk-authenticated session may
-- read and update dental rows. Replaces the clinic-scoped policies from the
-- earlier design. The clinic_id columns stay nullable and unused so a future
-- multitenancy migration can be additive. Safe to re-run.
--
-- Drop the legacy policies first: 001 no longer creates them, and this keeps
-- re-running both migrations from resurrecting the old tenant scoping.
DROP POLICY IF EXISTS clinic_scoped_studies_select ON dental_studies;
DROP POLICY IF EXISTS clinic_scoped_images_select ON dental_images;
DROP POLICY IF EXISTS clinic_scoped_studies_update ON dental_studies;
DROP POLICY IF EXISTS clinic_scoped_images_update ON dental_images;

ALTER TABLE dental_studies ENABLE ROW LEVEL SECURITY;
ALTER TABLE dental_images ENABLE ROW LEVEL SECURITY;

-- Postgres has no CREATE POLICY IF NOT EXISTS, so each policy is created only
-- when pg_policies has no matching entry. The service role bypasses RLS.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'dental_studies'
      AND policyname = 'clerk_authenticated_studies_select'
  ) THEN
    CREATE POLICY clerk_authenticated_studies_select
      ON dental_studies FOR SELECT
      TO authenticated
      USING (auth.role() = 'authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'dental_images'
      AND policyname = 'clerk_authenticated_images_select'
  ) THEN
    CREATE POLICY clerk_authenticated_images_select
      ON dental_images FOR SELECT
      TO authenticated
      USING (auth.role() = 'authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'dental_studies'
      AND policyname = 'clerk_authenticated_studies_update'
  ) THEN
    CREATE POLICY clerk_authenticated_studies_update
      ON dental_studies FOR UPDATE
      TO authenticated
      USING (auth.role() = 'authenticated')
      WITH CHECK (auth.role() = 'authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'dental_images'
      AND policyname = 'clerk_authenticated_images_update'
  ) THEN
    CREATE POLICY clerk_authenticated_images_update
      ON dental_images FOR UPDATE
      TO authenticated
      USING (auth.role() = 'authenticated')
      WITH CHECK (auth.role() = 'authenticated');
  END IF;
END $$;
