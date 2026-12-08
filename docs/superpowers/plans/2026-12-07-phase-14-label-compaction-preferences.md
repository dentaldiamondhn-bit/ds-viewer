Phase 14 plan: label compaction, uniform odontogram spacing, Supabase user_preferences persistence.

Scope
- Compact Spanish labels in sync/storage card + image inspector + history/patient tree; one-line no-wrap where requested.
- Study card shows one description/count line (localized radiografías fallback).
- Odontogram labels Spanish (Dentición/Permanente/Temporal). Uniform horizontal tooth pitch (molar gap) across both arches; midline centered.
- Persist view settings + panel sizes: localStorage instant paint, debounced (~500ms) Supabase upsert to user_preferences; hydrate on mount/login; null-client safe.
- New migration 008_user_preferences_ds_viewer.sql (idempotent, own-row authenticated RLS). Tests/docs updated.

Verification
- web: npm.cmd test, npx.cmd tsc --noEmit, npm.cmd run build.
- Audits: 0 SUPABASE_SERVICE_ROLE_KEY refs, 0 .from('patients') writes.
