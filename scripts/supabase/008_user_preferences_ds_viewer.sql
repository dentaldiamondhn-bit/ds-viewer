-- Per-user DS Viewer preferences (view settings + panel sizes). Safe to re-run.
-- Namespaced table to avoid collisions with any existing public.user_preferences.
-- Single-tenant Clerk auth: each authenticated user reads/writes only their own row.
-- No other clinical table is created, altered, or granted a policy here.

CREATE TABLE IF NOT EXISTS ds_viewer_user_preferences (
  user_id text PRIMARY KEY,
  view_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  panel_sizes jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE ds_viewer_user_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ds_viewer_user_preferences_select ON ds_viewer_user_preferences;
DROP POLICY IF EXISTS ds_viewer_user_preferences_insert ON ds_viewer_user_preferences;
DROP POLICY IF EXISTS ds_viewer_user_preferences_update ON ds_viewer_user_preferences;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'ds_viewer_user_preferences'
      AND policyname = 'ds_viewer_user_preferences_select') THEN
    CREATE POLICY ds_viewer_user_preferences_select ON ds_viewer_user_preferences FOR SELECT
      TO authenticated
      USING (auth.role() = 'authenticated' AND user_id = (auth.jwt() ->> 'sub'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'ds_viewer_user_preferences'
      AND policyname = 'ds_viewer_user_preferences_insert') THEN
    CREATE POLICY ds_viewer_user_preferences_insert ON ds_viewer_user_preferences FOR INSERT
      TO authenticated
      WITH CHECK (auth.role() = 'authenticated' AND user_id = (auth.jwt() ->> 'sub'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'ds_viewer_user_preferences'
      AND policyname = 'ds_viewer_user_preferences_update') THEN
    CREATE POLICY ds_viewer_user_preferences_update ON ds_viewer_user_preferences FOR UPDATE
      TO authenticated
      USING (auth.role() = 'authenticated' AND user_id = (auth.jwt() ->> 'sub'))
      WITH CHECK (auth.role() = 'authenticated' AND user_id = (auth.jwt() ->> 'sub'));
  END IF;
END $$;
