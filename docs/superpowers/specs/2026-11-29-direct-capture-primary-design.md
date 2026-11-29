# Direct Capture Primary Workflow — Short Design

## Intent

The clinical workspace must use the same direct `0xbe → 0xb6 → 3,884,888-byte` readout that works on `/sensor-test`. Auto-trigger remains available, but it must never block a one-click radiograph: starting a direct capture while an arm is waiting must cancel that arm and proceed.

## Goals

- `Capture X-Ray` is the first primary action in the left panel and is visible without scrolling.
- Starting `Capture X-Ray` while `Auto-Trigger (0xb5 Arm)` is armed or calibrating aborts the arm, awaits its controller-lock release, then captures immediately.
- The same guarantee exists for every adapter caller, not only the React panel.
- The armed prompt uses clear language; the readout prompt says `Reading sensor — fire X-ray exposure now...`.
- Existing `/calibration/*` loading, uncalibrated fallback, Dexie `pendingSync: true`, and automatic slot advance remain intact.

## Non-goals

- No change to the USB wire sequence, calibration byte assets, or Dexie schema.
- No claim of on-device validation; physical WebUSB hardware is unavailable locally.
- No controller-wide preemptive scheduler.

## Constraints

- `CaptureController.serialize()` rejects concurrent operations with `BusyError`; an aborted arm still performs device recovery before releasing its lock.
- `armXrayTrigger()` already maps an external abort into its internal wait signal and recovers before rejecting.
- `/sensor-test` uses `sensorAdapter.captureAndDecode()`, the proven direct path.
- The current panel auto-arms on open, which conflicts with a direct-first workflow.

## Approaches

1. **UI-only cancellation** — smallest edit, but leaves `BusyError` reachable from other callers. Rejected.
2. **Adapter-owned cancellation (selected)** — `BenchSession` records the active arm's abort controller and promise. `captureNow()` aborts that controller, awaits the arm's clean release, then runs the direct capture. The panel calls this shared path and stops auto-arming on mount. This fixes the shared boundary without changing the controller's serialization contract.
3. **Controller-level preemption** — more general, but changes `captureFullFrame()` locking and could cancel unrelated operations. Rejected as disproportionate.

## Design

- Add an internal active-arm record to `createBenchSession()`. `armAndCapture()` registers its signal and promise synchronously, links any caller signal into it, and clears the record in `finally`.
- Add `captureNow()` to `BenchSession` and export it from `sensorAdapter.ts`. It aborts and awaits the registered arm, swallowing only the cancellation rejection of that arm, then calls `captureAndDecode()`.
- Route `acquireClinicalRadiograph({ mode: 'immediate' })` through `captureNow()` so the panel and any other caller receive the same guarantee.
- In `SensorCapturePanel.tsx`, make `Capture X-Ray` the first primary button, make `Auto-Trigger (0xb5 Arm)` secondary, remove mount-time auto-arm, keep the armed override enabled, and show the explicit readout prompt during `capturing`.
- Write regression tests first: direct capture during an active arm must not throw `BusyError`, and the arm must abort and release before `0xbe` is issued.

## Verification

- `packages/handy-sensor`: `npm test`, `npm run typecheck`.
- `web`: `npm test`, `npx tsc --noEmit`, `npm run build`.
- Commit all working-tree changes on `main` and push.

## Review hardening addendum

The final review found three reachable gaps in the first implementation, resolved before push:

- The tracked record is now a single **active operation**, not only an arm. A new arm, a direct capture, or a standalone calibration aborts and awaits the prior operation before touching the controller. This also covers a second `armAndCapture()` and two concurrent `captureNow()` calls.
- Auto-trigger calibration moved inside the tracked arm operation via `armAndCapture({ rezero: true })`. Status callbacks (`onCalibrating`, `onArmingStart`, `onCaptureStart`) preserve the operator-visible sequence.
- `SensorCapturePanel` uses a handoff flag and an operation generation: `Cancel` bumps the generation, and a paused direct capture re-checks it after the arm releases. A second click during the handoff returns immediately.
