# handy-sensor

Zero-dependency TypeScript port of the recovered sensor decode pipeline, plus
platform transports for WebUSB and Capacitor Android.

## Core pipeline

`src/constants.ts`, `src/wire-unpacker.ts`, `src/scilib-calibrator.ts`,
`src/tonemap.ts`, and `src/pipeline.ts` use only TypeScript/JavaScript standard
features. They accept `Uint8Array`, `Uint16Array`, and `Uint8Array` buffers and
never touch browser, Node, or native APIs.

```ts
import { decodeWire, toRgba } from 'handy-sensor';

const decoded = decodeWire(wireBytes);
const rgba = toRgba(decoded.tonemapped);
```

`decodeWire` performs unpack → optional calibration → inverted window → gamma
mapping. The returned `window` reports `f34`, `f38`, its threshold, and both
cumulative counts; pass it back with a new gamma value to re-tone-map without
recomputing the window.

## Windows WebUSB runbook

Chromium can expose the sensor through WebUSB only when the interface is bound
to a generic driver. The stock Cypress driver cannot be shared with WebUSB.

1. Install [Zadig](https://zadig.akeo.ie/) from its official site. Do not
   download driver installers from unrelated mirrors.
2. Connect the sensor and in Zadig choose **List All Devices**.
3. Select the sensor interface, confirm the displayed VID/PID is
   `04B4 / 0042`, and choose **WinUSB** as the replacement driver.
4. Apply the change and reopen Chromium. The page must be served from
   `https://` or `http://localhost` (a secure context).
5. Call `connect()` from `WebUsbTransport`. The transport filters on
   `vendorId: 0x04b4`, `productId: 0x0042`, opens the device, and claims
   interface `0`.

This package does not bundle, install, or execute any vendor driver. Zadig is a
manual preparation step performed by the operator. If `navigator.usb` is
missing, the transport throws a clear error instead of falling back to a
non-WebUSB path.

## Android

`src/transport/CapacitorAndroidTransport.ts` bridges to the native plugin under
`android/`. It uses `UsbManager` and `UsbDeviceConnection` with an explicit
permission request, vendor control transfers, and a 512-byte bulk loop. No root
access and no desktop driver are required. See `android/README.md`.

## Verification

```sh
npm test
npx tsc --noEmit
```

The parity suite reads the Python golden vectors from `artifacts/golden/`.
Regenerate them with:

```sh
python -m handy_decoder.cli golden --out-dir artifacts/golden
```
