# DS-Viewer Implementation Plan

Status: **planning artifact only**. This file is the sole file written during this planning step.

Source of truth: `C:\opencode\DS-Viewer\DS_VIEWER_SPEC.md`, Phases 1–12.

## Scope and hard constraints

All future implementation work under this plan must preserve these constraints:

1. **Never execute** any shipped binary under `C:\opencode\DS Viewer` (including `HDR USB Series.exe`, `DS Viewer.exe`, `sensor_io.dll`, `SnapDS.dll`, `Scilib21.dll`, `HDR700.dll`, `DSViewerImage.exe`, and `UpHData.exe`).
2. **Never modify or delete** any file under `C:\opencode\DS Viewer`, nor any existing `.pcapng`, `.raw`, `.jpg`, `.del`, `.ini`, or calibration file in `C:\opencode\DS-Viewer`. Read-only decoding/hash verification is allowed; new outputs go to new paths.
3. **Never reproduce** the redacted `0xb1` 8-digit device identifier, calibration filename prefix, `.env` values, license keys, tokens, or secrets in code comments, docs, logs, tests, or fixtures. Use `<redacted>` placeholders.
4. Reads from vendor paths must be explicit and read-only; copies must be hash-verified into new fixture paths with generic names.
5. No commit or push unless explicitly requested later.
6. Generated artifacts belong under ignored directories such as `artifacts/`, `python/.pytest_cache/`, and `packages/handy-sensor/dist/`; do not write generated images beside source fixtures.
7. The MVP supports the observed width-1200 / `0x4b0` path only. Width-1402 / `0xb02` is deferred.

---

## 1. Milestone 1 — Spec Consolidation & Repository Hygiene

### 1.1 Executive Protocol & Imaging Summary

This is the quick-reference contract for both the Python reference implementation and the TypeScript/Android implementation. Values come from Phases 7–12; `[Observed]` means directly captured/disassembled, `[Derived]` means computed from observed evidence.

| Area | Contract | Basis / implementation consequence |
| --- | --- | --- |
| USB descriptors | VID `0x04b4`, PID `0x0042`, interface `0`, alt `0`, vendor class `0xff`, one bulk IN endpoint `0x82`, `wMaxPacketSize=512`, `bInterval=0`. Strings: `"Handy(UK)"`, `"Digital Intraoral Imaging Sensor"`. | `[Observed]` in `usb.pcapng` and `xray.pcapng`. WebUSB filters on VID/PID and claims interface `0`; Android uses a USB device filter for the same VID/PID. |
| Init handshake | `0xb9` IN len 1 → `0x02` mode 2; `0xc4` IN len 36 → two NUL-terminated firmware strings; `0xb1` IN len 16 → device-info record ending in a **redacted** identifier; `0xc3` IN len 1 → `0x00` binning mode; `0xc6` IN len 1 → `0x01` pay status; `0xbc` OUT/IN echo. All vendor `wValue=0`. | `[Observed]` / `[Inferred correlation]`. Store only semantic results; never store the redacted identifier. `0x02` selects the full-frame branch. |
| Teardown | `0xbd` OUT/IN echo (`bmRequestType 0x40` OUT with payload `0x00`, `0xc0` IN expecting `0xbd`). | `[Observed]`. `disconnect()` must attempt this even after recoverable errors. |
| X-ray trigger polling loop | Cycle: `0xb7` OUT (`0x40`, `wIndex=0`, len 1, data `0x00`) → `0xb7` IN echo `0xb7` → `0xb8` IN (`0xc0`, `wIndex=1`, len 1; any nonzero, observed `0xff`) → `0xb5` OUT → **2 bulk reads** → `0xb5` IN echo `0xb5`. Sample 8 rows with `src=marker+(r+1)*0x4bb+c+9`; `p = (((128-(b0&0x7f))<<7) - (b1>>1)) >> 2`; `bad` counts `p > 4000`; trigger iff `bad <= 50 && mean > baseline + 20`. | `[Observed]` / `[Derived]` from Phase 10 §10.3. `baseline` is `Sensor_GetThreshold`; margin default is `20`, not `1500`. `ThresholdRate=95` is not used by this path. |
| Full-frame acquisition | `0xbe` OUT/IN echo → ~500 ms wait → `0xb6` OUT (`0x40`, `wValue=0`, `wIndex=0`, len 1, data `0x00`) → one logical bulk read of `3,884,888` bytes on `0x82` (observed as `948 × 4096 + 1 × 1880`) with `30,000 ms` timeout → ~500 ms wait → `0xb7` handshake. | `[Observed]` / `[Derived]` from Phases 8–9. `3,884,888 = 1604 × 0x976`; `3,840,000 = 1600 × 1200 × 2` is the unpadded image payload inside it. |
| Bit unpacker | Scan first 10 bytes in 2-byte steps for `0xaa`; `marker` is the loop index (observed `1`). For each output pixel: `src = marker + (y+3)*0x4bb + x + 9`; `b0=wire[2*src]`, `b1=wire[2*src+1]`; `shifted=(b0&0x7f)<<7`; `half=b1>>1`. If `b1` odd: `num=uint32(0x375b-shifted-half)`, `scaled=uint32(num*0x244/bits)`, `v=uint32(scaled*0x51eb851f >> 32) >> 5`. Else: `v=uint32(0x3538-shifted-half)/bits`. Store low 16 bits as BE `uint16`. `bits=4` in the shipped process. | `[Observed]` / `[Derived]` from Phase 10 §10.1–10.2. Output is `1200×1600`, 1,920,000 samples. Consumer row range is wire rows `3..1602`; 11 trailing words per row are ignored. |
| Calibration | Optional, in order: `_Offset Image` subtraction `dst=(dst-offset) & 0xffff`; `_Gain Image` mean `Σint16(gain)/n` with HDR seed `0`, zero gain → `0`, `dst=trunc(int16(dst)*mean/float(uint16(gain)))`; `_Pixel Map` `'P'`/`'R'`/`'C'` records with 14-byte stride and 8-neighbor interpolation, outer mode `2`. No Scilib routine clamps to `[0,4095]`. | `[Derived]` from Phase 12 §12.2. Apply only to pre-correction frames; `Sensor0.raw`/`Sensor8.raw` are already post-correction and must not be double-corrected. |
| Display tone mapping | Clamp signed 16-bit to `[0,4095]`; build 4096-bin histogram; `T = 0.0020000000949949026 * N = 3840.000182390213`. `F34` = `k+1` where cumulative-from-bin-0 first exceeds `T`; `F38` = `k-1` where cumulative-from-top first reaches `T`. Window: `trunc(clamp((pixel-F38)*255.0/(F34-F38), 0, 255))`. Then 256-entry LUT: `min(255, trunc(255*pow(i/255.0, 1.0/0.8)+0.5))`. | `[Observed]` / `[Derived]` from Phase 12 §12.4–12.5. Window is inverted (`F34 < F38`): high raw values map dark. `X_Ray_M` and `X_Ray_P` are not part of this immediate path. |
| Export/save | `DS Viewer.exe` writes `Images\<PatientID>\<StudyID>\<PatientID>-<StudyID>-<ImageID>.jpg` via virtual method `0x00450b80` → `0x0044eaf0` → `0x0042c660` → `GdipSaveImageToFile`, after `GdipCreateBitmapFromScan0` with pixel format `0x26200a`. | `[Observed]` from Phase 12 §12.4. The save function applies no gamma/soft transform; it encodes an already-materialized scan0 buffer. The upstream producer of that buffer remains unknown. |

### 1.2 Proposed Directory Structure for `C:\opencode\DS-Viewer`

No files are copied or moved during this planning step. The tree below is the target organization for Milestone 1; all copies are new, hash-verified files, and all originals remain untouched.

```text
C:\opencode\DS-Viewer\
├─ IMPLEMENTATION_PLAN.md            # this active plan (root, authoritative for execution)
├─ DS_VIEWER_SPEC.md                 # active reverse-engineering spec; retain until explicit migration
├─ .gitignore                        # extend to ignore artifacts/, generated outputs, caches
├─ docs\
│  ├─ IMPLEMENTATION_PLAN.md         # M1 copy of this plan for docs organization
│  └─ spec\
│     └─ DS_VIEWER_SPEC.md           # M1 copy of the spec; root remains authoritative
├─ fixtures\                         # existing directory; add hash-verified copies only
│  ├─ README.md                      # update to describe new raw/capture/calibration copies
│  ├─ raw\
│  │  ├─ Sensor0.raw                 # copy of workspace/root Sensor0.raw (3,840,000 bytes)
│  │  ├─ Sensor8.raw                 # existing fixture
│  │  ├─ 242-350-2877.jpg            # copy of paired Sensor0 JPEG, read-only source
│  │  └─ 243-352-2885.jpg            # existing paired Sensor8 JPEG
│  ├─ captures\
│  │  ├─ usb.pcapng                  # copy of root capture; read-only source
│  │  ├─ xray.pcapng                 # copy of root capture; read-only source
│  │  └─ test.pcapng                 # copy of root capture; read-only source
│  ├─ calibration\                   # generic names; never use the redacted prefix
│  │  ├─ offset.u16                  # copy of <redacted>_Offset Image
│  │  ├─ gain.u16                    # copy of <redacted>_Gain Image
│  │  └─ pixmap.bin                  # copy of <redacted>_Pixel Map
│  ├─ db\HData.db                    # existing DB fixture, read-only
│  └─ images\...                     # existing representative study images
├─ python\                           # Milestone 2; new Python reference CLI
│  ├─ pyproject.toml
│  ├─ README.md
│  ├─ src\handy_decoder\
│  │  ├─ __init__.py
│  │  ├─ usb_constants.py
│  │  ├─ wire_unpacker.py
│  │  ├─ scilib_calibrator.py
│  │  ├─ tonemap.py
│  │  └─ cli.py
│  └─ tests\
│     ├─ test_usb_constants.py
│     ├─ test_wire_unpacker.py
│     ├─ test_scilib_calibrator.py
│     ├─ test_tonemap.py
│     └─ test_cli.py
├─ packages\handy-sensor\             # Milestone 3; shared Diamond Link sensor package
│  ├─ package.json
│  ├─ tsconfig.json
│  ├─ capacitor.config.ts
│  ├─ src\
│  │  ├─ index.ts
│  │  ├─ constants.ts
│  │  ├─ wire-unpacker.ts
│  │  ├─ scilib-calibrator.ts
│  │  ├─ tonemap.ts
│  │  ├─ pipeline.ts
│  │  ├─ transport\
│  │  │  ├─ SensorTransport.ts
│  │  │  ├─ WebUsbTransport.ts
│  │  │  └─ CapacitorAndroidTransport.ts
│  │  ├─ state\CaptureController.ts
│  │  └─ render\
│  │     ├─ CanvasRenderer.ts
│  │     └─ WebGlRenderer.ts
│  ├─ android\
│  │  ├─ build.gradle
│  │  ├─ settings.gradle
│  │  └─ src\main\
│  │     ├─ AndroidManifest.xml
│  │     ├─ res\xml\device_filter.xml
│  │     └─ java\com\diamondlink\handysensor\
│  │        ├─ HandySensorPlugin.java
│  │        └─ HandySensorUsbBridge.java
│  └─ test\
│     ├─ unpacker.test.ts
│     ├─ calibrator.test.ts
│     ├─ tonemap.test.ts
│     ├─ state-machine.test.ts
│     └─ parity.test.ts
├─ artifacts\                         # gitignored generated outputs; never source fixtures
├─ web\                               # existing Diamond Link app; thin adapter imports package
├─ windows-bridge\                    # existing documentation
└─ scripts\                           # existing copy/stage/import scripts
```

Milestone 1 organization rules:

- Copy with a script that computes source and destination hashes and fails on mismatch.
- Keep calibration files under generic names; do not put the redacted identifier in filenames, manifests, docs, or test output.
- Keep the root `DS_VIEWER_SPEC.md` until migration is explicitly approved; `docs/spec/` is a copy for organization.
- Add `artifacts/` and generated golden-output directories to `.gitignore`.
- Do not edit or overwrite any existing `.pcapng`, `.raw`, `.jpg`, `.del`, `.ini`, `.db`, or calibration file.

### 1.3 Open Questions Triage

Classification for the Phase 12 §12.6 list:

| # | Open item | Classification | MVP handling |
| ---: | --- | --- | --- |
| 1 | Which host writes `ThresholdLevel=1500` / `ThresholdRate=95` | Non-blocking for MVP | Implement the observed `baseline + 20` and `bad <= 50` trigger; treat INI threshold/rate as informational only. |
| 2 | Exact meaning of `[esi+8]` gate | Non-blocking for MVP | Model as explicit `armed` state in `CaptureController`; no need to know the vendor UI field. |
| 3 | Semantics of 11 trailing wire words and rows outside `3..1602` | Non-blocking for MVP | Ignore them exactly as the observed unpacker does; document as discarded padding/settling data. |
| 4 | Width-1402 / `0xb02` path | Optional future refinement | Reject unsupported geometry with a clear error; MVP supports width `0x4b0` only. |
| 5 | Internal effect of `0xbe` | Optional future refinement | Send `0xbe` OUT/IN and wait ~500 ms as observed; internal sensor effect is irrelevant to the client contract. |
| 6 | `AcquireMode` numeric mapping | Optional future refinement | Do not use `AcquireMode` for acquisition; preserve DB values only when importing metadata. |
| 7 | Runtime calibration `%s` values and whether observed files were active | Non-blocking for MVP | CLI accepts explicit `--offset`, `--gain`, `--pixmap` paths to generic fixture copies; default is no correction. |
| 8 | Quantitative Scilib contribution to `Sensor0.raw` | Optional future refinement | Tests validate arithmetic on synthetic vectors and paired JPEG metrics; no source pre-correction buffer exists. |
| 9 | Residual cause after window+gamma / vendor JPEG settings | Optional future refinement | Use thresholded parity metrics from Phase 12; do not claim pixel-exact JPEG reconstruction. |
| 10 | Upstream code filling `DS Viewer.exe` scan0 buffer | Optional future refinement | Export path is documented; our renderer generates its own buffer from the ported pipeline. |
| 11 | Pixel-map record byte `+0xC` | Non-blocking for MVP | Preserve the byte in the parsed record; do not interpret it. Edge/side behavior uses observed fields only. |
| 12 | Outer UI/event source invoking `0x004107f0` | Optional future refinement | Our state machine supplies an explicit event source (`armXrayTrigger` / UI button). |

---

## 2. Milestone 2 — Python Reference CLI Decoder & Calibrator

### 2.1 Module Architecture

Production module boundaries are exactly these five files under `python/src/handy_decoder/`. Tests are additional files under `python/tests/`.

#### `usb_constants.py`

Single source of numeric contracts. No device identifier or secret values.

```python
WIDTH: int = 1200
HEIGHT: int = 1600
IMAGE_PIXELS: int = 1_920_000

WIRE_BYTES: int = 3_884_888          # 1604 * 0x976
FRAME_BYTES: int = 3_840_000         # 1200 * 1600 * 2
WIRE_STRIDE_WORDS: int = 0x976       # 2422 words / 4844 bytes per captured row
ROW_PAD_WORDS: int = 11
WIRE_ROW_OFFSET: int = 3
PIXEL_WORD_OFFSET: int = 9
MARKER_SCAN_BYTES: int = 10
MARKER_BYTE: int = 0xaa
IMAGE_BITS: int = 4

BULK_ENDPOINT: int = 0x82
MAX_PACKET_SIZE: int = 512
BM_REQUEST_OUT: int = 0x40
BM_REQUEST_IN: int = 0xc0
VENDOR_ID: int = 0x04b4
PRODUCT_ID: int = 0x0042
INTERFACE: int = 0

CMD_B5: int = 0xb5
CMD_B6: int = 0xb6
CMD_B7: int = 0xb7
CMD_B8: int = 0xb8
CMD_B9: int = 0xb9
CMD_B1: int = 0xb1
CMD_BC: int = 0xbc
CMD_BD: int = 0xbd
CMD_BE: int = 0xbe
CMD_C3: int = 0xc3
CMD_C4: int = 0xc4
CMD_C6: int = 0xc6

TRIGGER_BAD_LIMIT: int = 50
TRIGGER_PIXEL_LIMIT: int = 4000      # 0xfa0
TRIGGER_MARGIN_DEFAULT: int = 20

HIST_BINS: int = 4096
CLAMP_MAX: int = 4095                # 2^12 - 1
LOW_QUANTILE_CONST: float = 0.0020000000949949026
HIGH_QUANTILE_CONST: float = 0.9979999999050051
DEFAULT_GAMMA: float = 0.8
GAMMA_MIN: float = 0.1
GAMMA_MAX: float = 3.0

PIXMAP_MAX_SIZE: int = 0x19000
PIXMAP_MAX_RECORDS: int = 0x2710
PIXMAP_RECORD_STRIDE: int = 0x0e

XRAY_RANGES = ((10026, 11922), (23272, 25168), (34938, 36834))
EXPECTED_EXPOSURE_MEANS = (1329.8841390625, 485.2581953125, 583.3878015625)
```

#### `wire_unpacker.py`

Owns wire payload acquisition and the exact bit-unpack formula.

```python
def extract_bulk_payload(pcap_path: Path, first_frame: int, last_frame: int) -> bytes:
    """Read-only tshark extraction of endpoint 0x82 completions for one 0xb6 read."""

def scan_marker(wire: bytes, scan_bytes: int = MARKER_SCAN_BYTES) -> int:
    """Return the loop index of the first 0xaa byte at even offsets."""

def unpack_frame(
    wire: bytes,
    *,
    width: int = WIDTH,
    height: int = HEIGHT,
    bits: int = IMAGE_BITS,
    marker: int | None = None,
) -> np.ndarray:  # uint16, shape (height, width), numeric values 0..65535

def frame_stats(img: np.ndarray) -> FrameStats:
    """min/max/mean/sum of stored uint16 values."""
```

Implementation requirements:

- Validate `len(wire) >= WIRE_BYTES` for wire input; accept longer buffers only with an explicit offset parameter.
- Use Python `int` for the 32-bit unsigned arithmetic, then mask with `& 0xffffffff` where the x86 code wraps.
- Implement the magic `0x51eb851f` multiply as `((scaled * 0x51eb851f) >> 32) >> 5`, not as floating division.
- Write stored pixel values modulo `2**16`; do not clamp.
- Return big-endian semantic values in a `uint16` array; BE serialization happens in the CLI exporter.
- Reject `width != 1200` with `UnsupportedGeometryError`.

#### `scilib_calibrator.py`

Ports Phase 12 §12.2 exactly, including wraparound and truncation.

```python
def apply_offset(img: np.ndarray, offset: np.ndarray) -> None:
    """dst[i] = (WORD)(dst[i] - offset[i])."""

def apply_gain(img: np.ndarray, gain: np.ndarray, seed: int = 0) -> None:
    """mean = (max(seed,0) + Σ int16(gain)) / n; zero gain -> 0; trunc toward zero."""

@dataclass(frozen=True)
class PixmapRecord:
    tag: bytes                 # b'C', b'P', or b'R'
    fields: tuple[int, int, int, int, int]
    side: int                  # byte at +0x0A
    extra: int                 # byte at +0x0C; preserve, do not interpret

def read_pixmap(path: Path, format_descriptor: Path | None = None) -> list[PixmapRecord]:
    """Validate size 1..0x19000, header/separator, <=10000 decimal fields."""

def fix_pixel(
    img: np.ndarray, x: int, y: int, *, mode: int, flags: int
) -> None:
    """Modes 0..4; flag bits mark unavailable neighbors; no clamp."""

def pixel_correction(
    img: np.ndarray, records: list[PixmapRecord], *, mode: int = 2
) -> None:
    """Handle P/R/C records; reject mode > 2 as the vendor does."""

def calibrate(
    img: np.ndarray,
    *,
    offset: np.ndarray | None = None,
    gain: np.ndarray | None = None,
    pixmap: list[PixmapRecord] | None = None,
    pixmap_mode: int = 2,
) -> None:
    """Apply in vendor order: offset, gain, pixel correction."""
```

Implementation requirements:

- Convert `int16` and `uint16` views explicitly; never rely on NumPy default signedness for the gain mean.
- Use `math.trunc()` for gain division (toward zero), not floor.
- Gain `0` sets destination to `0` before any division.
- Pixmap header/separator literals are **not** documented in this plan. A fixture-derived descriptor under `fixtures/calibration/` supplies them at runtime; no value is copied from the vendor tree during execution.
- Mode `2` is the production mode. Modes `0`, `1`, `3`, and `4` are implemented for parity and tested with synthetic arrays.
- No function in this module clamps to `[0,4095]`; clamping belongs to `tonemap.py`.

#### `tonemap.py`

Owns clamp, histogram, window, gamma LUT, metrics, and image encoding support.

```python
@dataclass(frozen=True)
class Window:
    f34: int                   # [esi+0x34], post-increment low cutoff
    f38: int                   # [esi+0x38], high cutoff
    threshold: float           # LOW_QUANTILE_CONST * N
    cumulative_below: int
    cumulative_above: int

def compute_window(
    img: np.ndarray,
    *,
    low: float = LOW_QUANTILE_CONST,
    high: float = HIGH_QUANTILE_CONST,
    bins: int = HIST_BINS,
) -> Window:
    """Low: cumulative > threshold -> F34=k+1. High: cumulative >= threshold -> F38=k-1."""

def apply_window(img: np.ndarray, window: Window) -> np.ndarray:
    """8-bit uint array; trunc toward zero after clamp."""

def build_gamma_lut(gamma: float = DEFAULT_GAMMA) -> np.ndarray:
    """256-entry uint8 LUT; exponent 1/gamma; +0.5 then trunc; clamp to 255."""

def apply_gamma(luma8: np.ndarray, lut: np.ndarray) -> np.ndarray:
    """Pointwise LUT application."""

def tone_map(
    img: np.ndarray, *, gamma: float = DEFAULT_GAMMA, window: Window | None = None
) -> tuple[np.ndarray, Window]:
    """Clamp -> histogram (if needed) -> window -> gamma LUT."""

@dataclass(frozen=True)
class ValidationMetrics:
    exact_percent: float
    rmse: float
    pearson: float
    mae: float
```

Implementation requirements:

- Use `np.float64` for the threshold, scale, and gamma math.
- Clamp signed 16-bit values to `[0,4095]` before histogramming.
- Force truncation by using `np.trunc`, emulating the x87 control word `or eax,0C00h`.
- Decode paired JPEGs read-only from the R channel as grayscale; document R/G/B mismatch counts from Phase 12 but do not fail on them.
- Export 16-bit images as big-endian PNG (`I;16`) and TIFF; export 8-bit clinical images as grayscale PNG and JPEG with configurable quality (default `95`, subsampling `0`). Record encoder settings in `--report-json`.

#### `cli.py`

Single entry point: `python -m handy_decoder.cli`.

```python
def main(argv: Sequence[str] | None = None) -> int: ...
```

Subcommands:

```text
decode   --input <path> [--input-stage auto|wire|frame|corrected]
         [--pcap-frame-range <first>-<last>]
         [--offset <path>] [--gain <path>] [--pixmap <path>]
         [--pixmap-mode 2] [--gamma 0.8]
         [--out-dir <new-dir>] [--force] [--report-json <path>]

verify   --all [--jpegs <dir>] [--report-json <path>]

golden   --out-dir <new-dir>   # emits deterministic parity vectors
```

### 2.2 Input/Output Contracts

Input stages:

| Stage | Size / source | Processing |
| --- | --- | --- |
| `wire` | `3,884,888`-byte `0xb6` payload, or `xray.pcapng` frame range | Unpack to `1200×1600` BE `uint16`, then optional calibration, then tone map. |
| `frame` | `3,840,000`-byte pre-correction `.raw` | Skip unpack, apply optional calibration, then tone map. |
| `corrected` | `3,840,000`-byte post-correction frame such as `Sensor0.raw` / `Sensor8.raw` | Skip unpack and calibration; tone map only. |

Double-correction guard:

- `--input-stage auto` detects by size and known SHA-256 values. Known post-correction fixtures resolve to `corrected`.
- Calibration flags (`--offset`, `--gain`, `--pixmap`) are accepted **only** with `--input-stage wire|frame` and an explicit `--correction-state pre`.
- If auto-detection resolves `corrected`, calibration flags cause an error unless the user passes both `--input-stage frame` and `--i-know-this-frame-is-uncorrected`. The CLI must print a warning containing the word `double-correction`.
- The CLI never writes to the input path; outputs require a separate `--out-dir`.

Outputs written to `--out-dir`:

```text
<stem>.u16.png          # 1200x1600, I;16, big-endian pixel values
<stem>.u16.tif          # 1200x1600, uint16, big-endian
<stem>.auto.u8.png      # auto-windowed + gamma, grayscale
<stem>.auto.jpg         # auto-windowed + gamma, grayscale
<stem>.window.json      # f34, f38, threshold, cumulative counts, gamma
<stem>.report.json      # source hash, stage, flags, encoder settings, metrics if JPEG supplied
```

`verify` and `golden` must be deterministic and must not overwrite existing files without `--force`.

### 2.3 Automated Verification Suite (`pytest`)

Run with:

```powershell
python -m pytest python/tests -q
```

Concrete acceptance tests:

| Test file | Assertion |
| --- | --- |
| `test_usb_constants.py` | All sizes satisfy `WIRE_BYTES == (HEIGHT+4)*WIRE_STRIDE_WORDS`, `FRAME_BYTES == WIDTH*HEIGHT*2`, and `IMAGE_PIXELS == WIDTH*HEIGHT`. |
| `test_wire_unpacker.py::test_unpacker_exact_samples` | For exposure 1 row 4 raw words from Phase 10, stored outputs match the phase table (low 16 bits, including wrap behavior). |
| `test_wire_unpacker.py::test_exposure_means` | Decode each `xray.pcapng` range with `bits=4`, `marker=1`, wire rows `3..1602`; assert means within `1e-6`: `10026-11922 → 1329.884139`, `23272-25168 → 485.258195`, `34938-36834 → 583.387802`. |
| `test_wire_unpacker.py::test_marker_scan` | `scan_marker()` returns `1` for all three observed `0xb6` payloads. |
| `test_scilib_calibrator.py::test_offset_wrap` | `0x0005 - 0x0008 == 0xfffd`; no clamp. |
| `test_scilib_calibrator.py::test_gain_zero_and_trunc` | Zero gain gives `0`; `dst=5`, `mean=Σgain/n`, `gain=2` truncates toward zero; signed values use `int16`. |
| `test_scilib_calibrator.py::test_fixpixel_modes` | Synthetic 9-neighbor arrays assert mode `0` mean, mode `1` horizontal weights, mode `2` vertical weights, and modes `3`/`4` minimum squared-difference selection with divisors `6-lx-ly`. |
| `test_scilib_calibrator.py::test_pixmap_records` | Parsed fixture has records only with tags `P`/`R`/`C`, stride `14`, and `extra` byte preserved. |
| `test_tonemap.py::test_histogram_cutoffs_sensor0` | `Sensor0.raw`: `F34=73`, `F38=1488`, `cumulative_below=4297`, `cumulative_above=3913`, `threshold≈3840.000182390213`. |
| `test_tonemap.py::test_histogram_cutoffs_sensor8` | `Sensor8.raw`: `F34=300`, `F38=2722`, `cumulative_below=3872`, `cumulative_above=3932`, `threshold≈3840.000182390213`. |
| `test_tonemap.py::test_gamma_lut_08` | `build_gamma_lut(0.8)` uses exponent `1.25`, is monotonic, starts at `0`, ends at `255`, and matches a direct float reference for all 256 entries. |
| `test_tonemap.py::test_paired_jpeg_sensor0` | Against `242-350-2877.jpg`: `r >= 0.9832`, `RMSE <= 12.20`, `exact% >= 4.01`; record exact values `r=0.983296`, `RMSE=12.195945`, `exact=4.016563%`. |
| `test_tonemap.py::test_paired_jpeg_sensor8` | Against `243-352-2885.jpg`: `r >= 0.9808`, `RMSE <= 11.15`, `exact% >= 4.19`; record exact values `r=0.980820`, `RMSE=11.142516`, `exact=4.190521%`. |
| `test_cli.py::test_double_correction_guard` | Passing `--offset` with `Sensor0.raw` exits non-zero unless explicit override flags are present. |
| `test_cli.py::test_export_shapes_and_hashes` | Generated `.u16.png`, `.u16.tif`, `.auto.u8.png`, and `.auto.jpg` are `1200×1600`; source fixture hashes are unchanged after the run. |

Milestone 2 done criteria:

- All tests pass from a clean checkout with fixtures present.
- Both paired-JPEG metric sets meet the thresholds above.
- All three exposure means match the observed values.
- Running `decode` on every fixture leaves input hashes unchanged.
- No shipped binary is executed.

---

## 3. Milestone 3 — TypeScript WebUSB + Capacitor Android Bridge

### 3.1 Package Layout

`packages/handy-sensor/` is a zero-dependency TypeScript package for the image pipeline. Transport adapters use platform APIs supplied by the browser or Capacitor runtime; the core pipeline has no npm dependencies.

```text
src/index.ts                       public exports
src/constants.ts                   TS mirror of usb_constants.py
src/wire-unpacker.ts               BigInt-exact unpacker
src/scilib-calibrator.ts           offset/gain/pixmap port
src/tonemap.ts                     clamp/window/gamma LUT
src/pipeline.ts                    orchestration + typed-array contracts
src/transport/SensorTransport.ts   platform-neutral interface
src/transport/WebUsbTransport.ts   navigator.usb implementation
src/transport/CapacitorAndroidTransport.ts  plugin bridge
src/state/CaptureController.ts     state machine + abort/recovery
src/render/CanvasRenderer.ts       2D fallback
src/render/WebGlRenderer.ts        fast preview path
android/...                        Capacitor Java/Kotlin USB plugin
test/...                           Vitest/Node tests and parity tests
```

The existing `web/` Diamond Link app imports this package through a thin adapter under `web/src/lib/ds-viewer/`; it must not duplicate pipeline logic.

### 3.2 Transport Abstraction (`SensorTransport`)

```ts
export interface DeviceInfo {
  vendorId: number;
  productId: number;
  interface: number;
  firmware?: string;
  mode?: number;
}

export interface InitInfo {
  mode: number;          // 2 for full-frame
  binning: number;       // 0
  payStatus: number;     // 1
  // redacted device-info bytes are intentionally not exposed
}

export interface SensorTransport {
  readonly kind: 'webusb' | 'capacitor-android';

  connect(): Promise<DeviceInfo>;
  initialize(): Promise<InitInfo>;
  armXrayTrigger(signal: AbortSignal): Promise<void>;
  captureFullFrame(signal?: AbortSignal): Promise<Uint8Array>; // 3,884,888 bytes
  disconnect(): Promise<void>;
}
```

Internal primitive contract implemented by each transport:

```ts
interface UsbPrimitiveTransport {
  vendorOut(bRequest: number, wIndex: number, data: Uint8Array): Promise<void>;
  vendorIn(bRequest: number, wIndex: number, length: number): Promise<Uint8Array>;
  bulkInByteCount(byteCount: number, signal?: AbortSignal): Promise<Uint8Array>;
  delay(ms: number, signal?: AbortSignal): Promise<void>;
}
```

`WebUsbTransport` requirements:

- Use `navigator.usb.requestDevice({ filters: [{ vendorId: 0x04b4, productId: 0x0042 }] })`, then `device.open()` and `claimInterface(0)`.
- `vendorOut`: `controlTransferOut('vendor' | 'device' | 'out', bRequest, 0, wIndex, data)`.
- `vendorIn`: `controlTransferIn('vendor' | 'device' | 'in', bRequest, 0, wIndex, length)` and check `status === 'ok'`.
- `bulkInByteCount`: loop `transferIn(0x82, 512)` and concatenate until exactly `3,884,888` bytes; reject early termination, extra bytes, or abort.
- On Windows, require WinUSB/Zadig binding because the stock Cypress driver cannot be shared with WebUSB. Document this in the package README; do not bundle or execute vendor drivers.
- Require a secure context; surface a clear error when `navigator.usb` is unavailable.

`CapacitorAndroidTransport` requirements:

- Custom Capacitor plugin `HandySensor` written in Java/Kotlin with `@CapacitorPlugin`.
- Use `UsbManager`, `UsbDeviceConnection.controlTransfer`, and `bulkTransfer`; no root and no Windows driver.
- Request permission explicitly; use an Android `device_filter.xml` for VID `0x04b4` / PID `0x0042` and `ACTION_USB_DEVICE_ATTACHED`.
- Vendor `bmRequestType`: `0x40` = `USB_DIR_OUT | USB_TYPE_VENDOR | USB_RECIP_DEVICE`; `0xc0` = `USB_DIR_IN | USB_TYPE_VENDOR | USB_RECIP_DEVICE`.
- Bulk loop reads endpoint `0x82` until `3,884,888` bytes; emit progress events to JS and stop on cancellation.
- Expose the same JS-facing methods as `SensorTransport` and an event stream for `progress`, `trigger`, and `error`.

### 3.3 State Machine & Abort/Recovery Safety

`CaptureController` owns exactly one transport instance and one operation at a time.

```ts
type CaptureState =
  | 'disconnected'
  | 'connected'
  | 'initializing'
  | 'initialized'
  | 'armed'
  | 'capturing'
  | 'decoding'
  | 'ready'
  | 'recovering'
  | 'error';

class CaptureController {
  connect(): Promise<DeviceInfo>;
  initialize(): Promise<InitInfo>;
  armXrayTrigger(signal: AbortSignal): Promise<void>;
  captureFullFrame(signal?: AbortSignal): Promise<Uint8Array>;
  disconnect(): Promise<void>;
}
```

Transitions and safety rules:

1. `connect()` opens/claims the interface; failure returns to `disconnected` and attempts `0xbd` teardown if the device was partially opened.
2. `initialize()` performs `0xb9`, `0xc4`, `0xb1`, `0xc3`, `0xc6`, `0xbc` echo; persist only semantic values, never the redacted identifier. Require `mode === 2` for full-frame.
3. `armXrayTrigger(signal)` runs the §1.1 polling loop. `AbortSignal` cancels between transfers and during delays; teardown is not sent on abort because the device remains in a reusable initialized state.
4. `captureFullFrame(signal)`:
   - `0xbe` OUT → `0xbe` IN echo.
   - delay ~500 ms.
   - `0xb6` OUT (`data=[0x00]`).
   - bulk-in exactly `3,884,888` bytes with `30,000 ms` timeout.
   - delay ~500 ms.
   - `0xb7` OUT → `0xb7` IN echo.
   - transition to `decoding` and return the wire buffer.
5. **Bulk timeout recovery**, exactly from Phase 8 §8.5:
   1. `0xb7` OUT → `0xb7` IN echo.
   2. `0xbd` OUT → `0xbd` IN echo.
   3. wait `100 ms`.
   4. `0xbc` OUT → `0xbc` IN echo.
   5. short configurable delay (default `100 ms`; keep separate from the observed 100 ms).
   6. `0xb5` OUT → two bulk reads → `0xb5` IN echo.
   7. short configurable delay, then return to `initialized` or `error` after bounded retries.
6. `disconnect()` attempts `0xbd` OUT/IN echo even after recoverable errors; release interface/device and clear timers/listeners.
7. All transfers are serialized. A second call while `armed`/`capturing` rejects with `BusyError`.
8. Echo mismatches are fatal for that operation and include the expected byte in the error message, e.g. `expected 0xbd echo`.

### 3.4 Pure TypeScript Image Pipeline

Typed-array contracts:

```ts
export type WireBuffer = Uint8Array;        // length 3,884,888
export type Frame16 = Uint16Array;          // 1,920,000 values
export type Luma8 = Uint8Array;             // 1,920,000 values
export type Histogram = Uint32Array;        // 4096 bins
export type MeanAccumulator = Float64Array; // gain/threshold math
```

Required ports:

| File | Responsibility |
| --- | --- |
| `constants.ts` | Mirror all constants from `usb_constants.py`; no redacted values. |
| `wire-unpacker.ts` | `scanMarker(wire)`, `unpackFrame(wire, opts)`, `frameStats(frame)`. Use `BigInt` for the odd-byte multiply and 32-bit wrap: `(BigInt(num) * 0x244n / BigInt(bits)) & 0xffffffffn`, then `(BigInt(scaled) * 0x51eb851fn >> 32n) >> 5n`. |
| `scilib-calibrator.ts` | `applyOffset`, `applyGain`, `parsePixmap`, `fixPixel`, `pixelCorrection`, `calibrate`. Use `Math.trunc`, `Int16Array`/`Uint16Array` views for signedness, and preserve record byte `+0xC`. No clamp. |
| `tonemap.ts` | `computeWindow`, `applyWindow`, `buildGammaLut`, `applyGamma`, `toneMap`. Use `Math.trunc` after clamp; gamma exponent `1/gamma` with `+0.5` before trunc. |
| `pipeline.ts` | `decodeWire(wire, options)`, `decodeFrame(frame, options)`, and `toRgba(luma8)`; orchestrates unpack → optional calibration → tone map. |
| `render/CanvasRenderer.ts` | 2D grayscale preview from `Luma8`, supports zoom/pan and window/level/gamma sliders. |
| `render/WebGlRenderer.ts` | Same visual contract using a fragment shader texture upload; falls back to canvas on context loss. |

Interactive preview contract:

- Renderer input is always the final `Luma8` from the pipeline; the renderer never re-implements windowing or gamma.
- Sliders expose `f34`, `f38`, and `gamma`; changing them calls `toneMap` again with an explicit `Window`, preserving the auto-computed values as the default.
- Displayed image is `1200×1600` portrait grayscale; high raw values remain dark under the recovered inverted window.

### 3.5 Cross-Language Parity Test

`python -m handy_decoder.cli golden --out-dir artifacts/golden` emits deterministic vectors for:

- `Sensor0.raw`, `Sensor8.raw`.
- The three `xray.pcapng` `0xb6` frame ranges.
- Synthetic offset/gain/pixmap cases covering zero gain, wraparound, all `ScFixPixel` modes, and `'P'`/`'R'`/`'C'` records.

Golden filenames must be generic; no redacted identifier appears in a filename or manifest.

For each fixture, emit:

```text
<id>.wire.sha256
<id>.unpacked.u16.bin
<id>.corrected.u16.bin     # or identical copy if no calibration flags apply
<id>.window.json
<id>.windowed.u8.bin
<id>.tonemapped.u8.bin
<id>.metrics.json
```

`packages/handy-sensor/test/parity.test.ts` must:

- Load each golden `.bin` and assert byte-for-byte equality with the TypeScript pipeline output for unpacked, corrected, windowed, and gamma-mapped arrays.
- Assert `window.json` fields match exactly (`f34`, `f38`, `threshold`, cumulative counts).
- Re-run the paired-JPEG metric thresholds from Milestone 2 on both decoded fixtures.
- Fail on any typed-array length mismatch before comparing bytes.

### 3.6 Milestone 3 Done Criteria

- `npm test` in `packages/handy-sensor/` passes, including parity tests against all Python golden vectors.
- TypeScript compiler passes with `strict: true`.
- WebUSB transport works in Chromium on at least one desktop platform; Windows runbook documents WinUSB/Zadig requirement.
- Android plugin builds for an OTG-capable tablet without root and completes a `3,884,888`-byte read.
- Abort and recovery tests cover bulk timeout, echo mismatch, double-call rejection, and `disconnect()` after error.
- Canvas and WebGL renderers produce the same grayscale buffer for identical slider values.
- No shipped binary is executed and no vendor/protected fixture is modified.

---

## 4. Execution Sequence & Acceptance Checklist

Tasks are ordered Milestone 1 → 2 → 3. Every task must end by confirming protected hashes are unchanged and that no shipped binary was executed.

1. **M1 · Baseline and protection check**
   - Record SHA-256 of `DS_VIEWER_SPEC.md`, all root captures, `Sensor0.raw`, `Sensor8.raw`, paired JPEGs, calibration files, and `HData.db`.
   - Confirm `git status` before changes.
   - **Done:** baseline manifest exists in `artifacts/`, no protected file changed.

2. **M1 · Organize docs**
   - Copy `DS_VIEWER_SPEC.md` to `docs/spec/`.
   - Copy this plan to `docs/IMPLEMENTATION_PLAN.md`.
   - Keep root copies authoritative.
   - **Done:** docs copies hash-match sources; root files unmodified.

3. **M1 · Organize fixtures**
   - Copy `Sensor0.raw`, `242-350-2877.jpg`, `usb.pcapng`, `xray.pcapng`, `test.pcapng`, and calibration files into the tree in §1.2 using generic calibration names.
   - Update `fixtures/README.md` with provenance and hash policy.
   - **Done:** each copy hash-matches its source; no source file was written or deleted.

4. **M1 · Hygiene and triage**
   - Extend `.gitignore` for `artifacts/` and generated outputs.
   - Record the §1.3 triage in `docs/` if desired.
   - **Done:** `git diff --check` clean; only intended docs/config files modified/added; no secrets or redacted identifier present in any new text file.

5. **M2 · Scaffold Python package**
   - Create `python/` with `pyproject.toml`, the five production modules, and test files.
   - Add `numpy`, `Pillow`, `tifffile`, and `pytest` as development/runtime dependencies.
   - **Done:** `python -m pytest python/tests -q` runs (tests may initially fail); no fixture changed.

6. **M2 · Implement constants and unpacker (TDD)**
   - Write failing tests for sizes, marker scan, exact sample outputs, and three exposure means.
   - Implement `usb_constants.py` and `wire_unpacker.py`.
   - **Done:** all unpacker tests pass; means are `1329.884139`, `485.258195`, `583.387802`.

7. **M2 · Implement calibrator (TDD)**
   - Write failing tests for offset wrap, gain zero/truncation, pixmap records, and modes `0..4`.
   - Implement `scilib_calibrator.py`; use fixture-derived pixmap format descriptor.
   - **Done:** all calibrator tests pass; no clamp in calibrator; no redacted prefix in descriptor or docs.

8. **M2 · Implement tone mapper (TDD)**
   - Write failing tests for exact cutoffs, gamma LUT, and paired-JPEG metrics.
   - Implement `tonemap.py`.
   - **Done:** cutoffs are `73/1488` and `300/2722`; both paired-JPEG metric sets meet §2.3 thresholds.

9. **M2 · Implement CLI and exporters**
   - Add `decode`, `verify`, and `golden` subcommands plus the double-correction guard.
   - Implement 16-bit PNG/TIFF and 8-bit PNG/JPEG outputs.
   - **Done:** every fixture decodes without touching inputs; guard rejects calibration flags on `Sensor0.raw`; exports are `1200×1600`.

10. **M2 · Full Python verification**
    - Run the full pytest suite and `git diff --check`.
    - Rehash all protected files.
    - **Done:** all tests pass; protected hashes unchanged; no commit/push.

11. **M3 · Scaffold TypeScript package**
    - Create `packages/handy-sensor/` layout from §3.1.
    - Enable `strict: true` TypeScript.
    - **Done:** `npm test` and `tsc --noEmit` run (parity tests may initially fail).

12. **M3 · Port core pipeline**
    - Implement `constants.ts`, `wire-unpacker.ts`, `scilib-calibrator.ts`, `tonemap.ts`, and `pipeline.ts`.
    - Add synthetic unit tests mirroring Python tests.
    - **Done:** all core TS tests pass; no platform APIs used in core files.

13. **M3 · Generate golden vectors and prove parity**
    - Run `python -m handy_decoder.cli golden --out-dir artifacts/golden`.
    - Implement `parity.test.ts`.
    - **Done:** byte-for-byte equality for all fixtures and synthetic cases; no hash mismatch.

14. **M3 · Implement `SensorTransport` and WebUSB**
    - Add the transport interface and `WebUsbTransport` with descriptor filters, claim interface `0`, control transfers, and 512-byte bulk loop.
    - Document WinUSB/Zadig on Windows.
    - **Done:** state-machine unit tests pass with a mocked WebUSB device; no vendor driver executed.

15. **M3 · Implement Capacitor Android plugin**
    - Add Java/Kotlin plugin, manifest, device filter, permission flow, control/bulk bridge, and progress events.
    - **Done:** plugin builds; Android bridge tests pass with a mocked `UsbDeviceConnection`; no root required.

16. **M3 · State machine, abort, and recovery**
    - Implement `CaptureController` transitions, serialization, abort handling, and exact `0xb7 → 0xbd → 100 ms → 0xbc → 0xb5` recovery.
    - **Done:** tests cover timeout, echo mismatch, double-call, abort, and teardown-after-error.

17. **M3 · Preview renderer and Diamond Link integration**
    - Implement canvas and WebGL renderers with window/level/gamma sliders.
    - Add a thin `web/src/lib/ds-viewer/` adapter that imports the package without duplicating pipeline code.
    - **Done:** both renderers produce identical grayscale buffers; Diamond Link builds and exposes the capture/preview entry point.

18. **Final acceptance**
    - Run: `python -m pytest python/tests -q`, `npm test` in `packages/handy-sensor/`, `tsc --noEmit`, `git diff --check`.
    - Rehash every protected artifact and compare to the Milestone 1 baseline.
    - Scan all new text files for the redacted identifier, `.env` values, license secrets, tokens, and keys.
    - **Done:** all checks pass; only intended repository files are modified/added; no shipped binary executed; no commit/push performed.
