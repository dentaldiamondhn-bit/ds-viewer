-- Per-user DS Viewer preferences (view settings + panel sizes). Safe to re-run.
-- Single-tenant Clerk auth: each authenticated user reads/writes only their own row.
-- No other clinical table is created, altered, or granted a policy here.

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id text PRIMARY KEY,
  view_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  panel_sizes jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE user_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_preferences_select ON user_preferences;
DROP POLICY IF EXISTS user_preferences_insert ON user_preferences;
DROP POLICY IF EXISTS user_preferences_update ON user_preferences;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_preferences'
      AND policyname = 'user_preferences_select') THEN
    CREATE POLICY user_preferences_select ON user_preferences FOR SELECT
      TO authenticated
      USING (auth.role() = 'authenticated' AND user_id = (auth.jwt() ->> 'sub'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_preferences'
      AND policyname = 'user_preferences_insert') THEN
    CREATE POLICY user_preferences_insert ON user_preferences FOR INSERT
      TO authenticated
      WITH CHECK (auth.role() = 'authenticated' AND user_id = (auth.jwt() ->> 'sub'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_preferences'
      AND policyname = 'user_preferences_update') THEN
    CREATE POLICY user_preferences_update ON user_preferences FOR UPDATE
      TO authenticated
      USING (auth.role() = 'authenticated' AND user_id = (auth.jwt() ->> 'sub'))
      WITH CHECK (auth.role() = 'authenticated' AND user_id = (auth.jwt() ->> 'sub'));
  END IF;
END $$;
