-- Add deleted_at timestamp column to support soft-delete with timestamps
-- Required for Recycle Bin feature to track when items were deleted
-- Safe to re-run: each column is added with IF NOT EXISTS.

DO $$
BEGIN
  -- dental_studies: add deleted_at timestamp
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dental_studies'
      AND column_name = 'deleted_at'
  ) THEN
    ALTER TABLE dental_studies ADD COLUMN deleted_at timestamptz;
  END IF;

  -- dental_images: add deleted_at timestamp
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dental_images'
      AND column_name = 'deleted_at'
  ) THEN
    ALTER TABLE dental_images ADD COLUMN deleted_at timestamptz;
  END IF;
END $$;