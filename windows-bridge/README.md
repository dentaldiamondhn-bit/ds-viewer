# Windows bridge (placeholder)

Scaffolded in Step 1. No watcher is implemented yet.

The legacy Runyes HDR acquisition software keeps running on the Windows PC and
writes JPEGs under `Images\<PatientID>\<StudyID>\` plus records in `Data\HData.db`.
This component will eventually publish new/changed studies to Supabase.

Its contract is **not decided**: source folder, trigger (file watch vs DB poll),
upload target (Storage direct vs API), and metadata fields are all open. See
"Open questions for partner" in
`docs/superpowers/specs/2026-11-22-ds-viewer-rebuild-design.md`.
