# Clinical Capture Workstation Design

**Goal:** Stop the WebUSB `Capturing...` stall by measuring a live dark baseline before arming, make bulk reads abortable and recoverable, and reshape the clinical capture modal into a pinned three-zone workstation that matches the legacy DS Viewer workflow.

## Intent and why

The current arm flow can falsely accept a trigger because `triggerBaseline` defaults to `0` and the `0xb8` gate byte is effectively always nonzero in observed hardware data. The adapter then starts an unbounded `3,884,888`-byte bulk read, so an exposure that never happened leaves the UI stuck on `Reading the full sensor frame.` with no working Cancel. Clinicians need a predictable arm → expose → capture → auto-save loop, with visible baseline evidence and slot progression.

## Goals

- Measure baseline with three unexposed dark cycles immediately before the first arm and on manual re-zero.
- Reject calibration if any cycle reports `bad > 50`; warn that exposure may be active.
- Gate arming on `bad <= 50 && mean > baseline + margin` with `margin = 20` configurable.
- Make bulk reads abortable through a `Promise.race` timeout that drives the documented recovery sequence.
- Reuse previously authorized sensors via `navigator.usb.getDevices()` when the modal opens.
- Rebuild the modal as left status/slot/actions, centre radiograph canvas, right collapsible tone controls.
- Auto-save triggered captures by default with `pendingSync: true`, then advance to the next open slot.

## Non-goals

- No physical WebUSB or Android OTG validation in this environment.
- No Supabase upload or removal of the `pendingSync` flag.
- No changes to annotation schema or `/sensor-test`.
- No new runtime dependencies.

## Anti-goals

- A modal that hides action buttons behind sliders or scroll.
- Silent baseline reuse after an exposure or failed calibration.
- A timeout that leaves the controller in `capturing` or skips recovery.

## Constraints

- Work in place on `main`; no commit or push unless separately authorized.
- Do not execute shipped binaries under `C:\opencode\DS Viewer` or modify fixtures/vendor files.
- Do not reproduce protected identifiers or secrets.
- Keep `/sensor-test` intact.
- Use existing Tailwind utilities and clinical CSS tokens; no CSS modules or new component library.

## Approaches considered

1. **Fold baseline measurement into `initialize()`.** Rejected: it changes a verified handshake path and makes re-zero impossible without reinitializing.
2. **Dedicated `calibrateTriggerBaseline()` before arm.** Chosen: keeps `initialize()` unchanged, allows automatic pre-arm and manual re-zero, and exposes baseline/signal/bad to the UI.
3. **Rely on `0xb8` hardware gating.** Rejected: observed as a constant nonzero byte, so it cannot distinguish exposure.

## Decisions

- `calibrateTriggerBaseline()` runs three `0xb7 → 0xb8 → 0xb5` dark cycles, computes `mean = sum / (8 * width)` and `bad`, averages the cycle means into the baseline, and rejects when any cycle has `bad > 50`.
- It is allowed from `initialized`, `armed`, and `ready`, and is rejected while `capturing`, `recovering`, or `connecting`. The UI only exposes Re-zero when idle/unexposed.
- `armXrayTrigger()` keeps its existing poll loop but requires a finite measured baseline; if absent, the clinical adapter calls calibration first.
- `WebUsbTransport.bulkInByteCount()` wraps each `transferIn` in an abortable timeout using `BULK_TIMEOUT_MS` (30 s). Timeout rejects with an abort-marked error; `CaptureController` enters its `recover()` path (`0xb7 → 0xbd → 100 ms → 0xbc → 0xb5`) before returning to `initialized`.
- The web transport gains `connectExisting()` using `navigator.usb.getDevices()`; modal mount tries it, falls back silently to `requestDevice()` on first arm, and shows connection status.
- The modal uses a pinned `lg:grid-cols-[17rem_minmax(0,1fr)_16rem]` shell; the right panel collapses below `xl` while actions remain in the left column.
- Slot selection reuses `resolveLayout()` and the existing `IArrayPos` semantics. After auto-save, the selected slot advances to the next open slot, wrapping only when no later slot exists.
- Auto-save is a toggle defaulting to ON. Retake remains available when auto-save is OFF or after a failed save.

## Left to the builder

Exact component decomposition, pure helper names, tests, and task ordering are in the implementation plan. The builder should preserve the existing `pendingSync` guard and local-capture storage conventions.
