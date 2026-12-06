# Phase 11 Implementation Plan: Multi-Select Delete, Confirmation Modal, Sync & Storage Panel, Recycle Bin

## Current State Analysis
- ✅ Multi-select state (`selectedImageIds`) exists in Cockpit
- ✅ `delete-selected` action in toolbar (recycle bin icon)
- ✅ `handleDeleteConfirm` function exists (opens confirmation modal)
- ✅ `DeleteConfirmModal` component exists
- ✅ `RecycleBinView` component exists
- ❌ `handleDeleteConfirm` only deletes locally (annotationOverrides, commentOverrides) - doesn't update DB
- ✅ RecycleBinView component exists but not accessible from UI
- ❌ No Delete key binding for quick deletion
- ❌ No confirmation modal showing on Delete key
- ❌ Sync status in toolbar shows all studies/images including deleted ones
- ❌ No Sync & Storage panel at bottom of ImageInfo
- ❌ No Recycle Bin view accessible from UI (no menu entry, no button)
- ❌ No Supabase schema migration for `is_deleted` and `deleted_at` columns
- ❌ No sync support for soft-deleted items (pullMetadata should include them but UI filters them)

## Implementation Plan

### 1. Database Layer (db.ts)
- [ ] Add `deleted_at` column to `images` and `studies` tables (timestamp)
- [ ] Add `deleted_at` column to syncOutbox for tracking
- [ ] Update `softDeleteStudy` to set `deleted_at` timestamp
- [ ] Add `softDeleteImages` function for batch soft-delete
- [ ] Add `restoreImage` and `restoreStudy` functions
- [ ] Add `permanentDeleteImage` and `permanentDeleteStudy` functions
- [ ] Add `getDeletedImages` and `getDeletedStudies` queries
- [ ] Add `emptyRecycleBin` function

### 2. Sync Layer (sync.ts)
- [ ] Ensure `pullMetadata` includes soft-deleted items (already does via `is_deleted` column)
- [ ] Update `filterVisibleStudies`/`filterVisibleImages` to filter by `isDeleted` (already done)
- [ ] Update sync logic to handle soft-deleted items properly

### 3. Toolbar Actions (Toolbar.actions.ts)
- [ ] Update `delete-selected` action to show selection count badge
- [ ] Add keyboard shortcut hint in tooltip

### 4. Cockpit Component (Cockpit.tsx)
- [ ] Add `handleRecycleBinRestore` and `handleRecycleBinPermanentDelete` functions
- [ ] Add `Delete` key binding (with input/textarea/select exclusion)
- [ ] Wire up `RecycleBinView` component with proper props
- [ ] Add `syncMessage` to only show non-deleted counts
- [ ] Wire up `outbox` to show pending/failed counts correctly

### 5. Toolbar Actions (Toolbar.actions.ts)
- [ ] Update `delete-selected` action to show selection count badge
- [ ] Update tooltip to show keyboard shortcut

### 6. Delete Confirm Modal (DeleteConfirmModal.tsx)
- [ ] Already exists, verify it works with new flow

### 7. Recycle Bin View (RecycleBinView.tsx)
- [ ] Add multi-select checkboxes for items
- [ ] Add "Restore" button (single/bulk)
- [ ] Add "Delete Permanently" button (single/bulk)
- [ ] Add "Select All" / "Deselect All"
- [ ] Add "Empty Recycle Bin" button
- [ ] Show thumbnails for deleted images
- [ ] Show study info for deleted studies
- [ ] Legacy badge for legacy items

### 8. Sync & Storage Panel (SyncStorageCard.tsx)
- [ ] Create new component for bottom of ImageInfo panel
- [ ] Show active studies count (non-deleted)
- [ ] Show active images count (non-deleted)
- [ ] Show outbox status (queued/failed/syncing)
- [ ] Show Recycle Bin count with button to open

### 9. Toolbar Actions (Toolbar.actions.ts)
- [ ] Update `delete-selected` action to show selection count badge
- [ ] Update tooltip with keyboard shortcut

### 10. Menu Bar (MenuBar.commands.ts)
- [ ] Add "Recycle Bin" entry to Operation menu

### 11. Database Migration (Supabase)
- [ ] Create migration for `deleted_at` column on `dental_studies` and `dental_images`
- [ ] Add indexes on `is_deleted` and `deleted_at`

### 12. Tests
- [ ] Update StudyGrid.test.ts for multi-select delete
- [ ] Add sensorAdapter.test.ts tests for auto-trigger with timeout handling
- [ ] Add localCapture.test.ts for slot advancement

### 13. Documentation
- [ ] Update UI_AND_MENU_PHASE_PLAN.md with Phase 11

## Implementation Order
1. Database layer (db.ts) - foundation
2. Cockpit component updates (keyboard handler, recycle bin functions)
3. Toolbar actions (delete-selected with badge)
4. DeleteConfirmModal (verify/improve)
4. RecycleBinView component (full implementation)
5. SyncStorageCard component
6. Toolbar actions update
6. MenuBar commands (add Recycle Bin)
7. Cockpit integration (keyboard handler, recycle bin state)
8. Sync & Storage panel in Cockpit
9. Tests
10. Documentation

Let me start implementing!