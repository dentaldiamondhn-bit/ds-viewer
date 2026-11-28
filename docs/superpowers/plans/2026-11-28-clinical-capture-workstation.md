# Clinical Capture Workstation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate the WebUSB `Capturing...` stall by measuring a live dark baseline before arming, make bulk reads abortable and recoverable, reconnect authorized sensors on modal open, and rebuild the clinical capture modal as a pinned three-zone workstation with slot progression and default auto-save.

**Architecture:** `CaptureController` gains a dedicated `calibrateTriggerBaseline()` and telemetry emitter; `WebUsbTransport` gains `getDevices()` reuse plus a `Promise.race` transfer timeout that feeds the existing recovery sequence. `sensorAdapter.ts` exposes calibration/auto-connect to the UI. `SensorCapturePanel.tsx` becomes a left/center/right workstation driven by pure helpers in `sensorCaptureState.ts`; persistence continues through the existing `saveCapturedRadiograph()` local-first path with `pendingSync: true`.

**Tech Stack:** TypeScript, Node `node:test`, `@supabase`-free web adapter, React/Next.js 15, Tailwind utilities, existing `ds-glass` / `ds-rim` clinical tokens, Dexie v2, `resolveLayout()` / `groupBySlot()` slot templates.

**Spec:** `docs/superpowers/specs/2026-11-28-clinical-capture-workstation-design.md`; `docs/spec/DS_VIEWER_SPEC.md` §8.5 recovery and threshold sections; `DS_VIEWER_SPEC.md` §2.2 layout codes.

## Global Constraints

- Work in place on `main`; do not commit or push unless separately authorized.
- Do not execute any shipped binary under `C:\opencode\DS Viewer` or `C:\opencode\DS Viewer`.
- Do not modify or delete any source fixture, vendor file, or `/sensor-test` behavior.
- Do not reproduce protected device identifiers or secrets.
- Keep `initialize()` unchanged. Baseline work is a separate method.
- All new tests must use mocks; no physical WebUSB or Android OTG device is available.

## Review Focus

- Root cause: `Capturing...` is emitted only after `armXrayTrigger()` resolves. With `triggerBaseline = 0` and no measurement, a dark sensor can satisfy `mean > 20`, start an unbounded `3,884,888`-byte read, and hang because `transferIn()` has no timeout.
- Root cause: no `getDevices()` path exists, so previously authorized sensors require `requestDevice()` again.
- Risk: a timeout or Cancel that skips `0xb7 → 0xbd → 0xbc → 0xb5` recovery can leave the device in an unusable state.
- Risk: auto-save reusing a legacy id/slot before Dexie is refreshed can overwrite the just-saved image.
- Risk: moving tone sliders into a right panel must not push action buttons off-screen.

---

## Task 1: Add baseline calibration and telemetry to `CaptureController`

**Files:** `packages/handy-sensor/src/constants.ts`, `packages/handy-sensor/src/state/CaptureController.ts`, `packages/handy-sensor/test/capture-controller.test.ts`

- [ ] **Step 1: Write RED tests for calibration**

Add to `capture-controller.test.ts`:

```ts
test('calibrateTriggerBaseline averages three dark cycles and rejects exposure', async () => {
  // Queue three valid dark samples; assert three [OUT B7, IN B8(wIndex 1), OUT B5, bulk, IN B5] cycles.
  // Assert returned baseline equals the average of the three sample means.
  // Assert bad pixels stay <= 50 and no full-frame read occurs.
});

test('calibration rejects when any dark cycle has bad > 50', async () => {
  // One sample contains a pixel above TRIGGER_PIXEL_LIMIT.
  // Assert rejection message mentions exposure/zeroing and state returns to initialized.
});

test('armXrayTrigger uses the measured baseline and emits live telemetry', async () => {
  // Calibrate to a known baseline, then feed one sample below baseline + margin and one above.
  // Assert no full-frame trigger until the above-threshold sample.
  // Assert telemetry contains phase, baseline, signal, bad, margin and triggered.
});

test('armXrayTrigger requires a finite measured baseline', async () => {
  // Construct with triggerBaseline: 0 and call arm directly.
  // Assert rejection names calibration/baseline; state returns to initialized.
});
```

- [ ] **Step 2: Add exported contracts**

In `constants.ts`, add `CALIBRATION_CYCLES = 3`. Keep `BULK_TIMEOUT_MS = 30_000`, `TRIGGER_BAD_LIMIT = 50`, and `TRIGGER_MARGIN_DEFAULT = 20` unchanged.

In `CaptureController.ts`, export:

```ts
export interface TriggerTelemetry {
  phase: 'calibrating' | 'armed';
  baseline: number | null;
  signal: number;
  bad: number;
  margin: number;
  triggered: boolean;
  cycle?: number;
}

export interface TriggerSample {
  mean: number;
  bad: number;
}

export interface TriggerBaselineSnapshot {
  baseline: number;
  signal: number;
  bad: number;
  cycles: readonly TriggerSample[];
  calibratedAt: number;
}

export type TriggerTelemetryListener = (telemetry: TriggerTelemetry) => void;
```

Add to `CaptureControllerOptions`:

```ts
onTriggerTelemetry?: TriggerTelemetryListener;
```

- [ ] **Step 3: Implement GREEN controller changes**

- Split `readTrigger()` into `measureTrigger(payload, signal)` returning `{ mean, bad }` and `readTrigger()` applying `bad <= TRIGGER_BAD_LIMIT && mean > this.triggerBaseline + this.triggerMargin`.
- Make `triggerBaseline` mutable. Initialize it from `options.triggerBaseline` for low-level tests, but mark it unmeasured until `calibrateTriggerBaseline()` succeeds.
- Add `private hasMeasuredBaseline = false;` and `get baselineSnapshot(): TriggerBaselineSnapshot | undefined`.
- Add `setTriggerTelemetryListener(listener: TriggerTelemetryListener | undefined): void` and a private `notifyTriggerTelemetry()` that calls both the option listener and the mutable listener.
- Extract the existing trigger poll body into `private async sampleTrigger(signal?: AbortSignal): Promise<TriggerSample>`: `OUT 0xb7` → `IN 0xb8` (`wIndex 1`) → `OUT 0xb5` → `bulkInByteCount(triggerSampleBytes)` → `IN 0xb5` echo. Keep the `0`/missing `0xb8` retry behavior and `triggerPollDelayMs` / `maxTriggerPolls` limits.
- Add:

```ts
async calibrateTriggerBaseline(signal?: AbortSignal): Promise<TriggerBaselineSnapshot>;
```

Allowed from `initialized`, `armed`, `ready`; reject from other states. Run exactly `CALIBRATION_CYCLES` samples. Reject immediately when any cycle has `bad > TRIGGER_BAD_LIMIT` with an error message containing `exposure` and `zeroing`. Average the cycle means into the new baseline, store the snapshot, emit one `phase: 'calibrating'` telemetry event per cycle, and leave `state` unchanged on success or rejection.
- In `armXrayTrigger()`, require `hasMeasuredBaseline`; keep the existing state transition and poll loop, but use `sampleTrigger()` and emit `phase: 'armed'` telemetry for every sample, including below-threshold samples.
- Do not call `captureFullFrame()` from `armXrayTrigger()`.

- [ ] **Step 4: REFACTOR**

Keep `initialize()` byte-for-byte unchanged. Ensure no protected identifiers or credential values appear in logging.

- [ ] **Step 5: Verify task**

Run `npm test` in `packages/handy-sensor/`. All tests pass, including the existing exact-sequence tests adjusted only where calibration is explicitly invoked.

---

## Task 2: Add abortable bulk timeout and authorized-device reuse

**Files:** `packages/handy-sensor/src/constants.ts`, `packages/handy-sensor/src/transport/SensorTransport.ts`, `packages/handy-sensor/src/transport/WebUsbTransport.ts`, `packages/handy-sensor/src/state/CaptureController.ts`, `packages/handy-sensor/test/webusb.test.ts`, `packages/handy-sensor/test/capture-controller.test.ts`

- [ ] **Step 1: Write RED tests for timeout/recovery/getDevices**

In `webusb.test.ts`:

```ts
test('bulk transfer rejects on timeout instead of waiting forever', async () => {
  // Inject bulkTimeoutMs: 5 and a device whose transferIn never resolves.
  // Assert rejection /bulk transfer timed out/.
});

test('connectExisting reuses an authorized device without requestDevice', async () => {
  // Mock usb.getDevices() returning one matching device.
  // Assert open/claim happened, requestDevice was not called, and info is returned.
});

test('connectExisting returns undefined when no authorized device matches', async () => {
  // Assert no open/claim/requestDevice calls.
});
```

In `capture-controller.test.ts`, replace the old abort-skips-recovery expectation with:

```ts
test('bulk transfer timeout and user cancel both run recovery and return to initialized', async () => {
  // Timeout error is abort-marked with message /bulk transfer timed out/ and recovery runs without the aborted signal.
  // Cancel behaves the same: run 0xb7, 0xbd, 100 ms, 0xbc, 0xb5 recovery and rethrow the abort.
  // Assert final state 'initialized', no retry, and no stuck 'capturing'.
});
```

- [ ] **Step 2: Extend transport contracts**

In `WebUsbTransport.ts`:

```ts
export interface UsbDeviceLike {
  vendorId?: number;
  productId?: number;
  // existing methods unchanged
}

export interface UsbLike {
  requestDevice(...): Promise<UsbDeviceLike>;
  getDevices?(): Promise<UsbDeviceLike[]>;
}

export interface WebUsbTransportOptions {
  // existing fields unchanged
  bulkTimeoutMs?: number;
}
```

In `SensorTransport.ts`, add optional `connectExisting?(): Promise<DeviceInfo | undefined>` to `CapturePrimitiveTransport`.

- [ ] **Step 3: Implement GREEN transport changes**

- Add a private `openAndClaim(device)` helper in `WebUsbTransport`; use it from both `connect()` and new `connectExisting()`.
- `connectExisting()` checks secure context, calls `usb.getDevices?.()`, selects the first device whose `vendorId`/`productId` match the recovered filter, then `openAndClaim`. Return `undefined` when no USB API, no `getDevices()`, or no match. Never call `requestDevice()`.
- In `bulkInByteCount()`, wrap each `device.transferIn()` in `Promise.race([transfer, timeout])`. The timeout uses the injected `bulkTimeoutMs` (default `BULK_TIMEOUT_MS`), rejects with `Error('bulk transfer timed out (abort recovery)')` (the word `abort` is required so the controller treats it as an abort-marked recovery case), and clears its timer/listener in `finally`. Abort events reject with `Error('aborted')`. Keep chunk-size, early-end, extra-byte, and exact-length checks.
- In `CaptureController`, add `connectExisting()` that serializes, calls `transport.connectExisting?.()`, sets `state = 'connected'` only when a device was opened, and returns `DeviceInfo | undefined`.
- In both `armXrayTrigger()` and `captureFullFrame()`, on an abort-marked bulk error (user Cancel or transfer timeout): set `state = 'initialized'`, run `await this.recover()` with **no** aborted signal, swallow recovery errors while restoring `state = 'initialized'`, then rethrow the original error. Do not retry after an abort-marked timeout. Keep the existing recover-and-retry behavior for non-abort bulk failures.

- [ ] **Step 4: REFACTOR**

Ensure `Recovery` remains exactly `0xb7 → 0xbd → 100 ms → 0xbc → 0xb5 → two threshold bulk reads → 0xb5 echo → 100 ms`. Do not change `WIRE_BYTES`.

- [ ] **Step 5: Verify task**

Run `npm test` and `npm run typecheck` in `packages/handy-sensor/`. Both pass.

---

## Task 3: Wire calibration, telemetry, and auto-connect into `sensorAdapter.ts`

**Files:** `web/src/lib/ds-viewer/sensorAdapter.ts`, `web/src/lib/ds-viewer/sensorAdapter.test.ts`

- [ ] **Step 1: Write RED adapter tests**

```ts
test('auto-trigger calibrates before arming and forwards telemetry', async () => {
  // Stub session.calibrateBaseline and session.armAndCapture.
  // Assert statuses: connecting, calibrating, armed, capturing, ready.
  // Assert onTelemetry receives calibration/arm events.
});

test('calibrateClinicalBaseline connects and returns the controller snapshot', async () => {
  // Injected controller mock; assert connect when disconnected and no capture call.
});

test('connectExistingWebUsb initializes an authorized device and skips requestDevice', async () => {
  // Inject usb.getDevices mock; assert controller state initialized.
});
```

- [ ] **Step 2: Extend adapter contracts**

Re-export the shared telemetry contracts from `sensorAdapter.ts`:

```ts
export type {
  TriggerBaselineSnapshot,
  TriggerTelemetry,
  TriggerTelemetryListener,
} from '../../../../packages/handy-sensor/src/index.ts';
```

```ts
export type ClinicalCaptureStatus = 'connecting' | 'calibrating' | 'armed' | 'capturing' | 'ready';

export interface ClinicalCaptureOptions {
  mode: ClinicalCaptureMode;
  calibration?: DecodeOptions;
  signal?: AbortSignal;
  onStatus?: (status: ClinicalCaptureStatus) => void;
  onTelemetry?: TriggerTelemetryListener;
  session?: BenchSession;
}

export interface BenchSession {
  // existing members unchanged
  calibrateBaseline(options?: {
    signal?: AbortSignal;
    onTelemetry?: TriggerTelemetryListener;
  }): Promise<TriggerBaselineSnapshot>;
  connectExistingWebUsb(): Promise<DeviceInfo | undefined>;
}

export function calibrateClinicalBaseline(
  options?: Pick<ClinicalCaptureOptions, 'signal' | 'onTelemetry' | 'session'>,
): Promise<TriggerBaselineSnapshot>;

export function connectExistingWebUsb(): Promise<DeviceInfo | undefined>;
```

- [ ] **Step 3: Implement GREEN adapter changes**

- `createDiamondLinkCapture()` forwards `options.controllerOptions` unchanged; callers can inject a telemetry listener through controller options.
- `BenchSession.calibrateBaseline()` connects if disconnected, installs `onTelemetry` on the controller for the duration of the call, calls `controller.calibrateTriggerBaseline(signal)`, and restores the previous listener in `finally`.
- `BenchSession.connectExistingWebUsb()` calls `controller.connectExisting()`; if a device was found, calls `controller.initialize()` and returns its info.
- Module-level `calibrateClinicalBaseline()` and `connectExistingWebUsb()` delegate to the default session.
- In `acquireClinicalRadiograph()`, keep connection/calibration loading as today. For `mode === 'auto-trigger'`: emit `connecting`, connect if needed, emit `calibrating`, call `activeSession.calibrateBaseline({ signal, onTelemetry })`, emit `armed`, then call `activeSession.armAndCapture(...)`. For `immediate`, keep the current path: emit `connecting`, connect if needed, then `capturing`.
- Keep `retoneMapFrame()` and `createPreviewRenderer()` unchanged.

- [ ] **Step 4: Verify task**

Run `npm test` in `web/`. Update the existing status-sequence assertion to include `calibrating`; all other tests remain green.

---

## Task 4: Add pure capture-workstation helpers and target slot persistence

**Files:** `web/src/components/cockpit/sensorCaptureState.ts`, `web/src/components/cockpit/sensorCaptureState.test.ts`, `web/src/lib/ds-viewer/localCapture.ts`, `web/src/lib/ds-viewer/localCapture.test.ts`

- [ ] **Step 1: Write RED pure tests**

In `sensorCaptureState.test.ts`:

```ts
test('status presentation maps armed to green, capturing to amber and saved to emerald', () => { ... });
test('resolveCaptureSlot reports occupied slots and first open slot for a 4x5 layout', () => { ... });
test('nextCaptureSlot advances forward and wraps only when no later slot is open', () => { ... });
test('mergeTelemetry tracks peak signal and latest bad count', () => { ... });
```

In `localCapture.test.ts`:

```ts
test('buildCapturedImage honors an explicit target IArrayPos while continuing legacy IDs', () => { ... });
```

- [ ] **Step 2: Implement GREEN helpers**

In `sensorCaptureState.ts`, export:

```ts
export type CapturePanelStatus =
  | 'idle' | 'connecting' | 'calibrating' | 'armed'
  | 'capturing' | 'ready' | 'saved' | 'error';

export interface StatusPresentation {
  label: string;
  toneClass: string;
  ariaTone: string;
}

export const STATUS_PRESENTATION: Record<CapturePanelStatus, StatusPresentation>;

export interface CaptureSlotInput {
  sAlignment: number | null | undefined;
  description: string | null | undefined;
  images: readonly Pick<ClinicImage, 'studyId' | 'iArrayPos' | 'isDeleted'>[];
  studyId: string;
  selectedSlot: number | null;
}

export interface CaptureSlotState {
  layout: LayoutDefinition;
  occupiedSlots: ReadonlySet<number>;
  selectedSlot: number;
  firstOpenSlot: number | null;
}

export function resolveCaptureSlot(input: CaptureSlotInput): CaptureSlotState;
export function nextCaptureSlot(input: {
  occupiedSlots: ReadonlySet<number>;
  currentSlot: number;
  layout: LayoutDefinition;
}): number | null;
export function mergeTelemetry(
  previous: { peakSignal: number; bad: number; baseline: number | null },
  next: TriggerTelemetry,
): { peakSignal: number; bad: number; baseline: number | null };
```

Use `resolveLayout()` from `layouts.ts`. For exact layouts, candidate slots are `0..layout.slots - 1`; for responsive/unknown layouts, use occupied slots plus one trailing slot. Include soft-deleted rows in `occupiedSlots` because legacy slots are never reused. Default `selectedSlot` to `firstOpenSlot ?? 0`. `STATUS_PRESENTATION.armed.label` must be exactly `Waiting for X-ray trigger...`.

In `localCapture.ts`, add `targetSlot?: number` to `CapturedImageInput`. Set `iArrayPos = input.targetSlot ?? nextValue(...) + 1`. Keep `legacyImageId` as `max + 1` and keep protected-ID/cache behavior unchanged.

- [ ] **Step 3: Verify task**

Run `npm test` in `web/`. All tests pass.

---

## Task 5: Rebuild `SensorCapturePanel` as the three-zone workstation

**Files:** `web/src/components/cockpit/SensorCapturePanel.tsx`

- [ ] **Step 1: Replace state model**

- Use `CapturePanelStatus` and `STATUS_PRESENTATION` from `sensorCaptureState.ts`.
- Add `telemetry` state shaped as `{ peakSignal, bad, baseline }`, updated through `mergeTelemetry()`.
- Add `autoSave` state defaulting to `true`; add `savedImages` state for rows saved during this modal session; add `selectedSlot` state initialized with `resolveCaptureSlot(...).selectedSlot`.
- Add `toneOpen` state defaulting to `true`; add `autoArmedRef` so React StrictMode does not arm twice.
- Keep the existing `AbortController`, `armPromiseRef`, `savingRef`, renderer, and `retoneMapFrame()` preview pipeline.

- [ ] **Step 2: Auto-reconnect and auto-arm on modal open**

In the mount effect, after creating the renderer:

```ts
void (async () => {
  const info = await connectExistingWebUsb();
  if (!info || autoArmedRef.current) return;
  autoArmedRef.current = true;
  await arm();
})().catch(() => {
  // Silent fallback: user can still click Arm X-Ray.
});
```

Use `connectExistingWebUsb()`, never `requestDevice()`, on mount. The explicit `Arm / Re-Arm X-Ray` button remains the fallback path.

- [ ] **Step 3: Rework capture actions**

- `handleStatus('armed')` sets message to exactly `Waiting for X-ray trigger...`.
- `handleStatus('capturing')` sets message to `Reading the full sensor frame.`
- `handleStatus('calibrating')` sets message to `Measuring dark baseline. Keep the sensor unexposed.`
- Add `rezero()` calling `calibrateClinicalBaseline({ signal, onTelemetry })`. Keep a local `AbortController` and disable the button while `busy`, `connecting`, `calibrating`, or `capturing`. On a baseline rejection, show the error message as a warning and keep the previous status.
- `arm()` uses `acquireClinicalRadiograph({ mode: 'auto-trigger', signal, onStatus: handleStatus, onTelemetry: handleTelemetry })`.
- `captureNow()` keeps its immediate override behavior.
- `cancel()` aborts, sets `idle`, and surfaces `Capture cancelled.` via `captureFailureState()`.
- `save()` passes `targetSlot: selectedSlot` and `existingImages: [...images, ...savedImages]` to `saveCapturedRadiograph()`, appends the saved row, sets `savedImages`, sets status `saved`, then sets `selectedSlot` with `nextCaptureSlot()`.
- Add an effect: when `autoSave && result && !busy && !saving && status === 'ready'`, call `save()` once. Use `savedResultRef` to prevent saving the same result twice.
- Add `retake()` clearing `result`, resetting status to `idle`, and preserving `selectedSlot`.

- [ ] **Step 4: Replace markup with pinned three zones**

- Dialog shell: `fixed inset-0 z-[60] ... p-3` with `section` `ds-glass ds-rim flex h-[94vh] max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl p-4`, `role="dialog"`, `aria-modal="true"`, `aria-labelledby="sensor-capture-title"`. Add an Escape key effect that calls `onClose()` and autofocus the Close button.
- Header: title `id="sensor-capture-title"`, patient/date/mode line, status badge using `STATUS_PRESENTATION[status].toneClass` and `aria-live="polite"`, Close button.
- Grid: `grid min-h-0 flex-1 gap-3 lg:grid-cols-[17rem_minmax(0,1fr)_16rem]`.
- **Left zone:** `flex min-h-0 flex-col gap-3 overflow-y-auto`.
  - Status card: badge label, exact message, `Baseline`, `Peak signal`, `Bad pixels`, `Re-zero Baseline` button.
  - Slot card: `SAlignment` layout label and `SDescription`, a matrix using `layout.rows`/`layout.cols` or `layout.slots` with occupied/selected classes and click-to-select buttons. Each button has `aria-label={`Slot ${slot}${occupied ? ', occupied' : ''}${selected ? ', selected' : ''}`}` and `aria-pressed`.
  - Action footer with `mt-auto`: `Arm / Re-Arm X-Ray`, `Capture Now`, `Cancel`, `Save to Study`, `Retake`, `Auto-Save to Study` checkbox. Disable buttons with the same gates as now plus `saved` when appropriate.
- **Center zone:** `relative grid min-h-0 place-items-center overflow-hidden rounded-xl bg-slate-950`; canvas `1200×1600` with `aria-label="Live radiograph preview"`. Overlay badges show `F34 {sliders.f34}`, `F38 {sliders.f38}`, `Slot {selectedSlot}`, and `layout.label`. Keep the no-result hint.
- **Right zone:** `ds-rim flex min-h-0 flex-col gap-2 overflow-y-auto rounded-xl bg-white/5 p-3`; header button toggles `toneOpen` with `aria-expanded`. When open, render F34/F38/Gamma sliders, Invert checkbox, and Reset Auto Window. Use the existing stable ids.
- Keep all interactive controls with `focus-visible:ring-2 focus-visible:ring-sky-400` and accessible labels.

- [ ] **Step 5: Verify task**

Run `npx tsc --noEmit` in `web/`. The panel compiles and `/sensor-test` remains unchanged.

---

## Task 6: Keep the capture modal open after saves

**Files:** `web/src/components/cockpit/Cockpit.tsx`

- [ ] **Step 1: Change RED expectation**

Existing behavior closes the modal on `onSaved`, which breaks slot progression. Add or update a small test only if a Cockpit test harness already exists; otherwise verify by code review in this task.

- [ ] **Step 2: GREEN change**

Replace the `onSaved` handler at `Cockpit.tsx:376-380` with one that calls `onRefresh()`, writes the status message, and does **not** call `setCaptureOpen(false)`. Keep `onClose` as the only way to close the modal.

- [ ] **Step 3: Verify task**

Run `npm test` in `web/`. Existing tests pass; no `/sensor-test` changes.

---

## Task 7: Full verification

- [ ] **Step 1: handy-sensor**

```sh
cd packages/handy-sensor
npm test
npm run typecheck
```

Accept: all tests pass, no hardware required.

- [ ] **Step 2: web**

```sh
cd web
npm test
npx tsc --noEmit
npm run build
```

Accept: all tests pass, typecheck exits 0, build succeeds.

- [ ] **Step 3: Safety scans**

Run `git diff --check`, `git status --short`, and a secret/protected-prefix scan. Accept: no credential values, no protected identifiers in changed files, no shipped binaries executed, no fixture/vendor files modified, no commits or pushes.

- [ ] **Step 4: Manual rehearsal note**

Record that physical WebUSB/Android OTG validation remains out of scope in this environment. The mocked tests must cover calibration, rejection, telemetry, timeout recovery, abort recovery, auto-connect, slot progression, and auto-save gating.
