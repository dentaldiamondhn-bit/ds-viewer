# Fixtures

Read-only extract from `C:\opencode\DS Viewer`, produced by
`scripts/copy-fixtures.ps1` and extended during Milestone 1. The source tree is
never written to and no shipped binary is executed. Copies are hash-verified;
the baseline SHA-256 manifest is `artifacts/baseline_hashes.json`. Vendor
calibration source filenames are intentionally omitted; copies use generic
names.

## Contents

| Path | Purpose |
|---|---|
| `HData.db` | Full snapshot of the legacy SQLite database (read-only queries only) |
| `template.ini` | `Profiles\template.ini` — `TP_CARIES`, `TP_ABSCESS`, `TP_ROOTCANAL`, `TP_FILLING` |
| `English.ini` | `Languages\English.ini` — editor/filter labels |
| `raw\Sensor0.raw` | 16-bit big-endian post-correction sensor capture paired with `242-350-2877.jpg` (3,840,000 bytes) |
| `raw\Sensor8.raw` | 16-bit big-endian sensor capture (3,840,000 bytes) |
| `raw\242-350-2877.jpg` | The JPEG paired with `Sensor0.raw` (1200×1600) |
| `raw\243-352-2885.jpg` | The JPEG paired with `Sensor8.raw` (1200×1600) |
| `captures\test.pcapng` | USB capture used for protocol analysis |
| `captures\usb.pcapng` | USB capture containing descriptors and init handshake |
| `captures\xray.pcapng` | USB capture containing the three full-frame exposures |
| `calibration\offset.u16` | Generic-name copy of the vendor offset image |
| `calibration\gain.u16` | Generic-name copy of the vendor gain image |
| `calibration\pixmap.bin` | Generic-name copy of the vendor pixel map |
| `images\<P>\<S>\...` | Representative study images, original relative paths preserved |

## Provenance and verification

- Source trees are read-only; generated golden/preview outputs belong in
  `artifacts/` and are not stored beside fixtures.
- `artifacts/baseline_hashes.json` records baseline SHA-256 values for source
  and fixture artifacts. Every Milestone 1 copy was verified against both its
  source and the baseline.
- Calibration fixtures use generic filenames; vendor filename prefixes are
  intentionally not recorded.
- No device identifier, credential, token, or secret is stored in this
  directory.

## Study set

| Layout (`SAlignment`) | Patient / Study | ImageIDs | Notes |
|---|---|---|---|
| 2 — 1×2 | 14 / 21 | 133–134 | |
| 4 — 2×2 | 16 / 24 | 158–159 | |
| 5 — 1 upper + 4 lower | 8 / 9 | 60–61 | |
| 6 — 1×4 | 27 / 39 | 267–270 | 267 has a DB row but no JPEG |
| 7 — `+` | 6 / 6 | 45–47 | responsive-grid fallback |
| 18 — 18-picture FMX | 3 / 3 | 27–44 | 27, 34–38 have DB rows but no JPEG |
| 20 — 4×5 | 243 / 352 | 2885 | also the raw-pair JPEG |
| 20 — deciduous | 63 / 94 | 1223 | the only 21-character `TLocation` |
| 20 — soft-delete | 10 / 311 | 2555–2562 | 2555–2560 are `.jpg.del`, 2561–2562 active |

## Intentional edge cases

- **7 stale DB rows with no file** (listed above): importers must not assume a
  1:1 DB-row-to-file mapping.
- **6 `.jpg.del` files**: soft-deleted images must be filtered by both
  `IDeleted=1` and the `.del` suffix.
- **One 21-character `TLocation`**: store verbatim as legacy deciduous; never
  guess bit positions.
- **Retakes**: patient 3 study 3 has two images at `IArrayPos=8` (35, 37).
