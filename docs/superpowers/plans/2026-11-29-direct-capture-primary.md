# Direct Capture Primary Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the direct `0xbe → 0xb6` readout the primary one-click clinical workflow and guarantee that it cancels an active arm before capturing.

**Architecture:** `BenchSession` becomes the single owner of the active arm's abort controller and promise. Its new `captureNow()` aborts and awaits that arm before calling the existing direct `captureAndDecode()` path. The panel uses `acquireClinicalRadiograph({ mode: 'immediate' })`, which routes through `captureNow()`, and no longer auto-arms when opened.

**Tech Stack:** TypeScript, React/Next.js, node:test, existing `CaptureController`/WebUSB transport.

**Spec:** `docs/superpowers/specs/2026-11-29-direct-capture-primary-design.md`

## Global Constraints

- Direct readout sequence is `0xbe -> 500 ms -> 0xb6 -> 3,884,888-byte bulk read`; do not insert `0xb5` or a dark-baseline wait.
- Readout prompt must be exactly `Reading sensor — fire X-ray exposure now...`.
- Primary action label must be `Capture X-Ray`; secondary action label must be `Auto-Trigger (0xb5 Arm)`.
- Calibration assets stay at `/calibration/offset.u16`, `/calibration/gain.u16`, `/calibration/pixmap.bin`, `/calibration/pixmap_format.json` and must fall back to uncalibrated decode if unavailable.
- Captures remain local-first Dexie rows with `pendingSync: true`; after saving, advance to the next open slot.
- No physical WebUSB hardware is available locally; verification is deterministic tests, typecheck, build, and HTTP checks only.

## Review Focus

- An arm blocked in a `0xb5` bulk read must abort and release `serialize()` before `0xbe` is issued — Task 1 adapter cancellation test.
- An arm still calibrating when direct capture starts must also be cancelled — Task 1 calibration-phase test.
- The active arm's rejection must not become a `captureFullFrame is already in progress` error — Task 1 no-BusyError assertion.
- Missing calibration assets must not block the direct capture — existing Task 4 loader tests and full suite.
- Saving must still create `pendingSync: true` and advance the slot — existing Task 4 local-capture tests and full suite.

---

### Task 1: Adapter-owned arm cancellation

**Files:**
- Modify: `web/src/lib/ds-viewer/sensorAdapter.ts`
- Test: `web/src/lib/ds-viewer/sensorAdapter.test.ts`

**Interfaces:**
- Consumes: `BenchSession.armAndCapture()`, `BenchSession.captureAndDecode()`, `CaptureController`.
- Produces:
  - `BenchSession.captureNow(options?: { signal?: AbortSignal; decodeOptions?: DecodeOptions }): Promise<BenchCaptureResult>`
  - module export `captureNow(options?: { signal?: AbortSignal; decodeOptions?: DecodeOptions; session?: BenchSession }): Promise<BenchCaptureResult>`
  - `acquireClinicalRadiograph({ mode: 'immediate' })` routes through `captureNow()`.

- [ ] **Step 1: Write the failing regression tests**

In `web/src/lib/ds-viewer/sensorAdapter.test.ts`, add a controllable fake controller whose `armXrayTrigger(signal)` records the signal, waits for that signal to abort, records release, then rejects. Construct the session with `createBenchSession({ controller: fake as unknown as CaptureController })`.

Add tests named:
- `captureNow aborts an active arm and captures without a busy error`
- `captureNow cancels an arm that is still calibrating`
- `captureNow without an active arm captures directly`

Required assertions for the first test:
- Start `session.armAndCapture()` and wait until the fake controller reports `arm:start`.
- Await `sensorAdapter.captureNow({ session })`.
- Event order includes `calibrate`, `arm:start`, `arm:abort`, `arm:released`, `capture:full`.
- The signal passed to `armXrayTrigger` is aborted.
- No error message contains `captureFullFrame is already in progress`.
- The result is a `BenchCaptureResult` with the configured wire/decoded/luma values.

Required assertions for the second test:
- Block `calibrateTriggerBaseline()` on its signal before it resolves, then start `armAndCapture()`.
- Await `captureNow()` and assert the calibration signal aborts before `capture:full`.

Required assertions for the third test:
- No `calibrate` or `arm` event occurs; only `capture:full`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --test-name-pattern="captureNow aborts|captureNow cancels|captureNow without" src/lib/ds-viewer/sensorAdapter.test.ts`

Expected: FAIL because `captureNow` is not exported/implemented and `BenchSession` has no such method.

- [ ] **Step 3: Implement the internal active-arm record**

In `createBenchSession()`, add an internal `activeArm` record with:
- `signal: AbortController`
- `promise: Promise<BenchCaptureResult>`

`armAndCapture()` must create the record synchronously before its first `await`, link any caller `signal` into the internal `AbortController`, pass the internal signal to `calibrateBaseline()` and `controller.armXrayTrigger()`, attach a no-op rejection handler to the recorded promise to avoid unhandled rejections, and clear the record in `finally` only if it is still the same record.

- [ ] **Step 4: Implement `captureNow()`**

`captureNow()` must:
1. If `activeArm` exists, call `activeArm.signal.abort()`, then `await activeArm.promise.catch(() => {})`.
2. Call `captureAndDecode(options)` and return its result.
3. Be exposed both as `session.captureNow()` and the module-level `captureNow(options)` using `options?.session ?? session()`.

- [ ] **Step 5: Route the immediate clinical mode through `captureNow()`**

Change `acquireClinicalRadiograph()`'s `else` branch from `activeSession.captureAndDecode(...)` to `activeSession.captureNow({ signal, decodeOptions: calibration })`. Leave the `auto-trigger` branch unchanged.

- [ ] **Step 6: Run the focused tests**

Run: `node --test --test-name-pattern="captureNow aborts|captureNow cancels|captureNow without" src/lib/ds-viewer/sensorAdapter.test.ts`

Expected: PASS, with no `BusyError`.

---

### Task 2: Prompt helper and direct-first panel

**Files:**
- Modify: `web/src/components/cockpit/sensorCaptureState.ts`
- Test: `web/src/components/cockpit/sensorCaptureState.test.ts`
- Modify: `web/src/components/cockpit/SensorCapturePanel.tsx`

**Interfaces:**
- Consumes: `ClinicalCaptureMode` from `sensorAdapter.ts`, `CapturePanelStatus` from `sensorCaptureState.ts`.
- Produces: `capturePrompt(status: CapturePanelStatus, mode: ClinicalCaptureMode): string`.

- [ ] **Step 1: Write the failing prompt tests**

Add to `sensorCaptureState.test.ts` a test named `capturePrompt uses the direct-readout instruction during immediate capture` asserting:
- `capturePrompt('capturing', 'immediate') === 'Reading sensor — fire X-ray exposure now...'`
- `capturePrompt('armed', 'auto-trigger') === 'Armed — Waiting for X-Ray trigger...'`
- `capturePrompt('capturing', 'auto-trigger') === 'Capturing...'`

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test --test-name-pattern="capturePrompt uses" src/components/cockpit/sensorCaptureState.test.ts`

Expected: FAIL because `capturePrompt` is not exported.

- [ ] **Step 3: Implement `capturePrompt()`**

Add the function to `sensorCaptureState.ts` with exact strings from Global Constraints; preserve existing status labels for all other cases.

- [ ] **Step 4: Reorder and relabel the panel actions**

In `SensorCapturePanel.tsx`:
- Replace the arm/capture button block with `Capture X-Ray` first (primary, calling `captureNow()`), then `Auto-Trigger (0xb5 Arm)` (secondary, calling `arm()`), then `Cancel`.
- Keep `Capture X-Ray` enabled while an arm is active (`busy && !armPromiseRef.current` is the existing gate).
- Keep `Save to Study`, `Retake`, and auto-save below those three actions.
- Remove the mount-time `autoArmedRef` auto-arm call; the mount effect should connect only.
- Add an `activeModeRef` set to `'immediate'` or `'auto-trigger'` before each `acquireClinicalRadiograph()` call, and use `capturePrompt(next, activeModeRef.current)` for `setMessage()`.

- [ ] **Step 5: Run the focused prompt test**

Run: `node --test --test-name-pattern="capturePrompt uses" src/components/cockpit/sensorCaptureState.test.ts`

Expected: PASS.

---

### Task 3: Verify calibration and persistence are unchanged

**Files:**
- Verify only: `web/src/lib/ds-viewer/sensorCalibration.test.ts`, `web/src/lib/ds-viewer/localCapture.test.ts`, `web/public/calibration/`.

- [ ] **Step 1: Run the focused regression suites**

Run: `node --test src/lib/ds-viewer/sensorCalibration.test.ts src/lib/ds-viewer/localCapture.test.ts`

Expected: PASS, including static `/calibration/*` loading, missing-asset fallback, `pendingSync: true`, and slot selection tests.

- [ ] **Step 2: Confirm public assets exist**

Run: `Get-ChildItem web/public/calibration`

Expected: `offset.u16`, `gain.u16`, `pixmap.bin`, `pixmap_format.json` are present.

---

### Task 4: Full verification, commit, and push

**Files:** All modified files in the working tree, including the earlier telemetry/sensitivity changes and the approved design/plan docs.

- [ ] **Step 1: Run package tests and typecheck**

Run: `npm test` and `npm run typecheck` in `packages/handy-sensor/`.

Expected: all tests pass; typecheck exit 0.

- [ ] **Step 2: Run web tests, typecheck, and build**

Run: `npm test`, then `npx tsc --noEmit`, then `npm run build` in `web/`.

Expected: all tests pass; typecheck exit 0; build exit 0.

- [ ] **Step 3: Check the dev routes while the dev server is live**

Run HTTP checks for `/`, `/sensor-test`, and `/sign-in`.

Expected: all return 200; no webpack runtime error in the dev log.

- [ ] **Step 4: Commit and push**

Run: `git status --short`, confirm only intended files, then `git add -A`, `git commit -m "Make direct capture the primary clinical workflow"`, and `git push origin main`.

Expected: clean working tree and `HEAD == origin/main`.

---

## Review hardening addendum

Applied after the whole-branch review, before push:

- `BenchSession` tracks one active operation (calibration, arm, or direct readout). A new request aborts and awaits the prior operation synchronously before running, with an identity-guarded `finally` and a no-op rejection handler. Tests cover a second arm during an active arm, auto-trigger cancellation during clinical calibration, and concurrent direct captures.
- `acquireClinicalRadiograph({ mode: 'auto-trigger' })` now calls `armAndCapture({ rezero: true, onCalibrating, onArmingStart, onCaptureStart })`, so the calibration phase is inside the tracked operation and status order is unchanged.
- `SensorCapturePanel` adds `canStartCaptureNow()` and `shouldResumeCapture()` (tested in `sensorCaptureState.test.ts`), a handoff flag to block double starts, and a generation bump in `cancel()` so a cancelled arm cannot resume into a readout.
