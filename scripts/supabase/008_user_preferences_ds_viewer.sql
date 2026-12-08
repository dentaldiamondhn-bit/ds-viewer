-- Per-user DS Viewer preferences (view settings + panel sizes). Safe to re-run.
-- Namespaced table to avoid collisions with any existing public.user_preferences.
-- Single-tenant app: browser uses Supabase anon key directly (no Clerk JWT attached),
-- same model as 004_anon_write_policies.sql. Allow anon+authenticated.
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

CREATE POLICY ds_viewer_user_preferences_select ON ds_viewer_user_preferences FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY ds_viewer_user_preferences_insert ON ds_viewer_user_preferences FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

CREATE POLICY ds_viewer_user_preferences_update ON ds_viewer_user_preferences FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);
