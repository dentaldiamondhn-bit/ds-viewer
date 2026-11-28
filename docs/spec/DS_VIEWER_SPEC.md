# DS Viewer — Clean-Room Functional & Technical Specification

> Working document. Findings are recorded incrementally as analysis progresses.
> Target: `C:\opencode\DS Viewer` (Runyes DS Viewer / internally "HandyDentist").
> Purpose: provide enough detail to rebuild a modern, cross-platform dental
> radiography viewer and image-management application without reusing the
> original source or binaries.

## 0. Scope, method, and evidence rules

- **Read-only constraint:** the target directory was inspected with read-only
  CLI/Python parsing and copied snapshots. No file inside `C:\opencode\DS Viewer`
  was modified, deleted, or executed. This spec is written outside that directory.
- **Explicitly out of scope:** DRM/licensing/activation mechanisms, obfuscation,
  license keys, and secrets. `.env` / `.env.example` values are deliberately not
  reproduced.
- **Evidence sources:**
  - PE header/resource/string parsing of `DS Viewer.exe` and `DSViewerImage.exe`
    with Python 3.14 (`C:\Python314\python.exe`).
  - SQLite schema/data queries against a copy of `Data\HData.db` at
    `%TEMP%\dsviewer\HData.db` using the bundled read-only-capable `sqlite3.exe`.
  - Runtime configuration files (`Profiles\*.ini`, `Languages\English.ini`).
  - Python integration scripts present alongside the app.
  - JPEG/raw/calibration byte-level inspection.
  - REA MCP session was checked; portable analyzers are available, but **no deep
    native decompiler provider is configured** (Ghidra/IDA/Kuna absent, Hopper
    unsupported on win32). Consequently, function-level control flow is
    **not observed**; logic below is inferred from literals, resources, schemas,
    and data unless stated otherwise.
- **Confidence labels:** `observed` (direct bytes/schema/UI resource), `inferred`
  (strongly supported deduction), `unknown` (not established).

---

## Phase 1 — Product identity, inventory, and technology fingerprint

### 1.1 Product identity

| Item | Value | Confidence |
|---|---|---|
| Product name | Runyes DS Viewer (UI title "DS Viewer"; legacy/internal "HandyDentist") | observed |
| Main executable | `DS Viewer.exe` | observed |
| VERSIONINFO | Product/File version `2.0.0.1`, internal name `DS Viewer.exe` | observed |
| Config version | `Profiles\handy.ini` → `Version=3.20.08`, `BuildDate=2021032301` | observed |
| About dialog resource | Literal `DS Viewer,2.00.01(2016120601)` — stale embedded resource, not the shipped version | observed |
| PE timestamp | 2021-03-23 07:21:24 UTC | observed |
| Locale | Chinese (Simplified); English UI pack shipped in `Languages\English.ini` | observed |
| Vendor references | `runyes.com`, `handycreate.net`, Handy Medical Ltd. | observed |

**Interpretation:** the shipped build is 3.20.08 (2021-03-23). The About dialog
and VERSIONINFO were not updated and should not be used as the product version.

### 1.2 Directory inventory (observed)

| Area | Files | Notes |
|---|---:|---|
| Whole tree | 5,891 | Includes runtime, docs, tooling, Python venv |
| `Images\` | 2,423 | 2,305 `.jpg` + ~192 `.del`; 759.8 MB |
| `Uploads\` | 74 | Staging/duplicates for Supabase upload |
| `.venv\` | 3,222 | Python 3.14 env with boto3/botocore/dotenv/pymysql/urllib3 — clinic-added integration, **not** the app runtime |
| `nssm\` | 36 | Windows service wrapper, not viewer logic |
| `backups\` | 8 | Database snapshots |
| `Tools\sqlite\sqlite3.exe` | — | Used for read-only DB queries |
| `Tools\storescu.exe` | — | DICOM C-STORE SCU |

### 1.3 Native technology stack (observed)

- **Main app:** 32-bit PE32 (Machine `0x014C`), GUI subsystem, 5 sections.
- **Framework:** MFC 9.0 / Visual Studio 2008, statically linked
  (`mfcm90u.dll`, `AfxControlBar90su`, `f:\dd\vctools\vc7libs\...`).
  Internal classes include `CHandyDentistApp`, `CHandyDentistDoc`,
  `CHandyDentistView`, `CHandyPrintPreviewView`, `CHandyRegist1/2`,
  `CHistoryView`.
- **Imaging:** CxImage 6.0 (`cximagecrtu.dll`), GDI+.
- **DICOM:** DCMTK 3.5.5 statically embedded
  (`OFFIS_DCMTK_355`, UID root `1.2.276.0.7230010.3`, full DICOM
  dictionary/SOP-class strings).
- **Database:** SQLite statically linked into the EXE.
- **Networking:** libcurl 7.20.0, WS2_32, OLE automation.
- **Devices:** eMPIA `emxunit.dll` (USB video capture), MSVFW32/MCI, plus vendor
  SDKs (`HDR700.dll`, `SnapDS.dll`, `sensor_io.dll`, `Scilib21.dll`).
- **Auxiliary executables:**
  - `DSViewerImage.exe` (2.23 MB, MFC 9.0, product "Image", version 1.0.0.1) —
    standalone image editor used by "Edit Image".
  - `UpHData.exe` — database schema/data migration helper (see §4.4).
  - `Camera.exe` — camera capture helper.
  - `DataConnectConfig.exe` — database connection configuration.
  - `Scanner\HDS-500.exe`, `Sensor\HDR USB Series.exe`,
    `Sensor\HDR Wireless Series.exe` — all original filename `HDR.exe`
    (rebranded sensor/scan drivers).
- **Legacy web asset:** `Misc\index.html` titled "HandyDentist".

**Rebuild implication:** none of the native UI or imaging code is reusable on a
modern cross-platform stack; the rebuild must reimplement behavior from the
data contracts and workflows described below.

### 1.4 Configuration files (observed; secrets omitted)

`Profiles\handy.ini` (UTF-16 LE with BOM) sections cover: general/version,
language, sensor/scanner selection, database (local/remote), X-ray acquisition
presets, CR presets, backup policy, DICOM settings, and registration.
Observed concrete settings:

- `[Setting]`: `Language=English`, `ImageSource=1`, `Sensor=HDR USB Series`,
  `Scanner=HDS-500`, `TeethLocView=2`, `IsFirstNameFirst=1`,
  `Fonttype=Arial`, `Fontsize=12`, `SaveFinish=1`, `AutoNew=0`.
- `[Database]`: `Remote=0`, `ServerbyIP=1`, `ServerPort=7781`.
- `[X_Ray_PreTreatment]`: `X_Ray_Gamma=0.8`, `X_Ray_USM_Radius=15`,
  `X_Ray_Amount=80`, `X_Ray_Threshold=6`, `X_Ray_Soft=1.4`,
  `SOFT_radius=3`, `X_Ray_N=10`, `X_Ray_P=0.85`, `X_Ray_M=2048`,
  `TILEX=9`, `TILEY=9`, `CUTLIMIT=2`, `Radius=8`, `Amount=90`,
  `Threshold=0`, `INDEX=8`, calibration path in `CF_PATH`.
- `[CR]`: same shape as X-ray plus `CR_Cut=1000`.
- `[StrengthenSet]`: `B=20`, `C=30`, `LEVEL=10`, `m=254`, `p=0.75`,
  `Radius=5`, `Amount=100`, `Threshold=0`, `TILEX=9`, `TILEY=9`,
  `CUTLIMIT=3`, `SapTILEX=40`, `SapTILEY=40`, `SapCUTLIMIT=10`,
  `LSD_radius=10`, `LSD_amount=100`, `LSD_maxCG=3`, `SOFT_radius=1.0`,
  `SOFT_light=26`, `SOFT_width=1`, `SOFT_smooth=5`.
- `[MAGNIFIER_FORMAT]`: `AREA=3`, `RATE=1`; `[fRate]`: `fRate=1.00`.
- `[BACKUP]`: `Auto=0`, `Cycle=7`; `[DICOM]`: `RemotePort=104`, AET configured.

The binary also contains an older embedded `Version=3.12.01` /
`BuildDate=2018112701` string; the active INI is authoritative.

`Profiles\xray.ini` (ASCII, observed): `TimeMode=6`, `ExposureTime=2000`,
`ThresholdLevel=1500`, `ThresholdRate=95`, `Timeout=4`, and
`EnableOffset=1`, `EnableGain=1`, `EnablePixel=1`.

`Profiles\template.ini`: four comment templates keyed `TP_CARIES`,
`TP_ABSCESS`, `TP_ROOTCANAL`, `TP_FILLING`.

`Profiles\local.json`: JSON list of numeric identifiers (local cache/index).
Series presets embedded in the binary: `2 * 2`, `1 * 2`, `4 * 5`, `4 + 1`,
`Edo-FMX`, `4-BWW`.

---

## Phase 2 — Data formats, schemas, and file I/O

### 2.1 SQLite database `Data\HData.db` (observed schema)

```sql
CREATE TABLE Patient(
  PatientID   INTEGER PRIMARY KEY AUTOINCREMENT,
  PatientNo, FirstName, LastName, Email, Address, Phone,
  PComments, PCreatedOn, PDeleted, PinYin
);
CREATE TABLE PatientIndex(FirstName, LastName, PatientNo);

CREATE TABLE Study(
  StudyID INTEGER PRIMARY KEY,
  PatientID, StudyDate, SAlignment, SDescription, SComments, SDeleted
);
CREATE TABLE StudyIndex(StudyDate);

CREATE TABLE Image(
  ImageID INTEGER PRIMARY KEY,
  StudyID, PatientID, AcquireMode, IArrayPos, TLocation, IComments,
  ImageDate, IModifyDate, IDeleted,
  ImageType DEFAULT 0,
  bRecording DEFAULT 0
);

CREATE TABLE Version(id);
-- plus sqlite_sequence
```

`Version.id = 2` indicates schema revision 2.

### 2.2 Observed data statistics

| Metric | Value |
|---|---:|
| Patients | 243 (7 soft-deleted) |
| Studies | 352 (2 soft-deleted) |
| Images | 2,885 (628 soft-deleted) |
| Date range | 2016-02-18 → 2026-11-16 |
| `AcquireMode` distribution | `1`: 2,869; `4`: 15; `7`: 1 |
| `ImageType` | `2` for all 2,885 images |
| `SAlignment` distribution | 20:309, 7:16, 18:9, 4:8, 2:6, 5:3, 6:1 |
| Max images in one study | 58 |

`SDescription` examples: `"4 rows, 5 columns"`, `"18 pictures"`,
`"2 rows, 2 columns"`, `"1 row, 2 columns"`, `"1 upper, 4 below"`, `"+ "`.

Observed `SAlignment` → `SDescription` → maximum `IArrayPos` mapping:

| `SAlignment` | `SDescription` | Max slot observed | Meaning |
|---:|---|---:|---|
| 2 | `1 row, 2 columns` | 1 | 2 images |
| 4 | `2 rows, 2 columns` | 3 | 4 images |
| 5 | `1 upper, 4 below` | 2 | 5-slot template |
| 6 | `1 rows, 4 columns` | 2 | 4-slot template |
| 7 | `+` | 5 | custom/free-layout series |
| 18 | `18 pictures` | 17 | 18 images |
| 20 | `4 rows, 5 columns` | 19 | 20 images |

So `SAlignment` is a **layout template code**, not simply a row/column count;
`SDescription` is the human-readable label. `IArrayPos` is the 0-based slot in
that template. The binary also contains layout labels `15 pictures` and
`Unknown Type` that were not used in this database, so more templates exist
than the seven observed here.

`TLocation` is a string of `0`/`1` flags: length 33 for 2,773 images, length 0
for 111, length 21 for 1 (observed). **58 images have a non-zero selection.**
Every one of those 58 has an empty `IComments`, so the ordering was verified by
cross-referencing the selected bit groups against `IArrayPos` and the study's
layout template (not by reading comments).

**Verified mapping (strongly inferred, high confidence):** character 1 is a
leading flag (`0` in all 33-character values); characters 2–33 are **Universal
tooth numbers arranged in screen-quadrant order**, *not* FDI order:

| Characters (1-based) | Universal teeth | Quadrant / direction |
|---|---|---|
| 2–9   | 1–8  | upper right, 3rd molar → central incisor |
| 10–17 | 9–16 | upper left, central incisor → 3rd molar |
| 18–25 | 32–25 | lower right, 3rd molar → central incisor |
| 26–33 | 24–17 | lower left, central incisor → 3rd molar |

Evidence (observed in `SAlignment=18` "18 pictures" full-mouth studies,
reproduced across patients 2, 3, 44 and 91):

- The 32 bits partition into 14 contiguous anatomical groups of sizes
  `3,2,2,2,2,2,3` (upper arch) and `3,2,2,2,2,2,3` (lower arch) — exactly the
  14 periapical images of a standard full-mouth series.
- The four two-arch selections in slots 14–17 are same-side bitewings:
  `2,3,4+18,19,20` (UR+LR molars), `5,6+21,22` (UR+LR premolars),
  `13,14+29,30` (UL+LL premolars), `15,16,17+31,32,33` (UL+LL molars).
  This is the discriminator: under FDI ordering (`11–18,21–28,31–38,41–48`)
  these would pair contralateral teeth (e.g. `18` with `21`, `38` with `41`),
  which is anatomically impossible for a bitewing. Sequential Universal
  (`1–32` in char order) also makes all four bitewings crossed left/right.
- Deterministic slot→group mapping in the 18-picture template:

| `IArrayPos` | Bits | Universal teeth | View |
|---:|---|---|---|
| 0 | 7,8 | 6,7 | UR canine/lateral |
| 1 | 9,10 | 8,9 | upper central incisors |
| 2 | 11,12 | 10,11 | UL lateral/canine |
| 3 | 23,24 | 27,26 | LR canine/lateral |
| 4 | 25,26 | 25,24 | lower central incisors |
| 5 | 27,28 | 23,22 | LL lateral/canine |
| 6 | 2,3,4 | 1,2,3 | UR molars |
| 7 | 5,6 | 4,5 | UR premolars |
| 8 | 13,14 | 12,13 | UL premolars |
| 9 | 15,16,17 | 14,15,16 | UL molars |
| 10 | (no non-zero sample) | 32,31,30 | LR molars (inferred) |
| 11 | 21,22 | 29,28 | LR premolars |
| 12 | 29,30 | 21,20 | LL premolars |
| 13 | 31,32,33 | 19,18,17 | LL molars |
| 14 | 2,3,4,18,19,20 | 1,2,3,32,31,30 | right molar bitewing |
| 15 | 5,6,21,22 | 4,5,29,28 | right premolar bitewing |
| 16 | 13,14,29,30 | 12,13,21,20 | left premolar bitewing |
| 17 | 15,16,17,31,32,33 | 14,15,16,19,18,17 | left molar bitewing |

`IArrayPos` is reused across studies with the same meaning; image IDs
27–44 in patient 3 form a complete 18-slot series. Note that `IArrayPos` is
not unique within a study (re-takes share a slot), and slot 8 has one outlier
selection `[15,16]` instead of `[13,14]`.

The "4-BWW bitewing" hypothesis for `SAlignment=4` ("2 rows, 2 columns") is
**not supported**: of 43 images in those studies, 39 have an all-zero
`TLocation` and the four non-zero ones are single-tooth or upper-anterior
selections, not bitewing pairs. The explicit bitewing selections live in the
18-picture template (slots 14–17).

The lone 21-character value is `100000000100000000000` (ImageID 1223, patient
63, study 94, `IArrayPos=5`, `AcquireMode=1`, **not** soft-deleted). Its only
other active bit is position 10. Given the perfect separation of character 1
(`0` for all 33-char values, `1` for this 21-char value), character 1 is
inferred to be a permanent/deciduous selector. Whether the remaining 20 bits
reuse the first 20 grid positions or a dedicated 4×5 primary-tooth grid is
**unknown** — there is only one example.

`Patient.PinYin` stores a lowercase concatenated form of the patient name for
Chinese pinyin search. `PatientNo` is a user-visible identifier (13-digit IDs
seen in integration data, formatted `xxxx-xxxx-xxxxx`), not the primary key.

### 2.3 SQL statements recovered from executable strings (observed)

Raw SQL, no ORM:

```sql
SELECT * FROM [Patient]
SELECT * FROM [Study] ... WHERE SDeleted = 0 AND PatientID = ...
SELECT * FROM [Image] ... WHERE PatientID = ... AND StudyID = ... AND IDeleted = 0

INSERT INTO [Study] (PatientID, SAlignment, SDescription, SComments, SDeleted, StudyDate)
VALUES(...)

insert into [Patient](PatientNo, FirstName, LastName, PComments, PDeleted, PCreatedOn, PinYin)
VALUES(...)   -- uses datetime(CURRENT_TIMESTAMP,'localtime')

INSERT INTO [Image] (StudyID, PatientID, IArrayPos, AcquireMode, TLocation,
                     IComments, IDeleted, ImageDate, ImageType)
VALUES(...)

UPDATE [Patient] SET ...
UPDATE [Image] SET ... TLocation = '...' IComments = '...'
UPDATE [Patient] SET PDeleted = 1
UPDATE [Study]  SET SDeleted = 1
UPDATE [Image]  SET IDeleted = 1
DELETE FROM [Patient] / [Study]

-- additional exact fragments
SELECT * FROM [Patient] WHERE PDeleted = 0 AND LastName = '...'
SELECT * FROM [Study] WHERE SDeleted = 0 AND PatientID = ...
SELECT * FROM [Image] WHERE PatientID = ... AND StudyID = ... AND IDeleted = 0
SELECT COUNT(*) FROM [Patient] WHERE PDeleted = 0
SELECT MAX(StudyID) AS MaxID FROM [Study] WHERE PatientID = ...
SELECT MAX(ImageID) AS MaxID FROM [Image] WHERE StudyID = ...
UPDATE [Image] SET TLocation = '...', IComments = '...' WHERE ImageID = ...
UPDATE [Patient] SET PinYin = '...', bRecording = ... WHERE PatientID = ...
```

**Lifecycle rule (observed):** deletes are soft — flags are set to `1` and image
files are renamed with a `.del` suffix. Permanent-delete SQL exists, but the UI
path uses soft deletion. A rebuild should preserve soft-delete semantics and
the `.del` file convention for interoperability.

`IArrayPos` is the slot index within the study layout defined by `SAlignment`
and `SDescription`; it is not a chronological sort key.

### 2.4 On-disk file conventions (observed)

| Purpose | Pattern |
|---|---|
| Image | `Images\<PatientID>\<StudyID>\<PatientID>-<StudyID>-<ImageID>.jpg` |
| Deleted image | same path with `.del` appended |
| Video capture | `%s\%s\%u\%u\%u-%u-%u.mp4` |
| DICOM export | `%s\%s\%u-%u-%u.dcm` |
| JSON config | `%s\%s\%s.json` (e.g. `Profiles\local.json`) |
| Remote temp | `RemoteTemp\` (DICOM staging) |
| Temp capture | `vcap_t.mp4`, `vcap_t.avi`, `vcap_t.bmp`, `color_t.jpg`, `edit_t.jpg` |
| DB-to-SQL tool | `%s\%s\DBToSqliteTool.exe` |

DICOM export/send (observed):

- Exported file path: `%s\%s\%u-%u-%u.dcm`, staged under `RemoteTemp\`.
- Send command: `storescu %s %s -aec %s` (host/IP, port, called AET).
- Success string: `Send DICOM Image %u-%u-%u.dcm Successfully`.
- `[DICOM]` config supplies `RemoteIP`, `RemotePort=104`, `AETTITLE=AE_TITLE`.
- Import/export filter lists include `.dcm` alongside BMP/GIF/JPEG/PCX/TGA/TIFF.
- Remote synchronization strings also exist for video/audio downloads:
  `%s\%s\%u\%u\%u-%u-%u.mp4.down`, `.wav.down`, plus `FileName`, `FileSize`,
  `ESum`, `Server:%s`, `Connection closed!`, and
  `You may need to upgrade the server!`. This suggests a custom socket protocol
  for remote media, distinct from DICOM C-STORE; details are **unknown**.
- App-specific DICOM writer literals (offset cluster `0x3944b8`–`0x39463a`)
  were recovered:
  - `1.2.840.10008.5.1.4.1.1.7` — **Secondary Capture Image Storage** SOP
    Class UID (observed; this is the likely export SOP class).
  - `application/pic`, `Handy Dicom`, `1990-11-20`, `Female`, `GB18030`,
    `ISO_IR 100` — likely default/demo values or character-set/manufacturer
    literals used when populating tags (observed strings; exact tag binding
    unknown).
  - UID roots `1.2.276.0.7230010.3.1.3` (SOP Instance),
    `1.2.276.0.7230010.3.1.2` (Study Instance),
    `1.2.276.0.7230010.3.1.4` (Series Instance), with error strings
    `Unable to write Series/Study/SOP Instance UID to file` (observed).
  - Date/time formats `%Y%m%d` and `%H%M%S.0000`.
- DCMTK 3.5.5 is statically linked, including the full UID dictionary and
  classes such as `DcmFileFormat`, `DicomImage`, `DiMonoImage`. The full
  dictionary contains many SOP UIDs, but the app-specific cluster above points
  to Secondary Capture. The exact tag-by-tag mapping and transfer syntax remain
  **unknown** because the writing code was not recovered; a rebuild should
  validate against a real exported `.dcm` if interoperability is required.

### 2.5 Image formats and sensor data (observed)

- Saved JPEGs: **1200 × 1600 portrait**, 24 bpp RGB, R=G=B (grayscale replicated),
  96 DPI, ~250 KB, EXIF quantization tables only.
- `Temp\vcap_t.bmp`: 1200 × 1600, 24 bpp, grayscale replicated; byte comparison
  with the saved JPEG of the same capture gives Pearson **+1.0000**, so this BMP
  is exactly the buffer written to the JPEG (observed).
- Raw sensor frame: 3,840,000 bytes = 1,920,000 samples, 16-bit **big-endian**,
  12-bit meaningful range (example `Sensor8.raw`: min 168, max 2907, mean 1273.7).
  Although the hardware sensor is 1600 × 1200 landscape, byte-level correlation
  with the saved JPEG shows the file is laid out as **1200 × 1600 portrait in
  the same orientation as the JPEG** (Pearson **-0.9922** at equal dimensions;
  the 1600 × 1200 + 90° rotation hypothesis gave only ≈0.40). The driver appears
  to rotate before writing the raw file. (observed layout; inference about driver)
- Calibration files (`Calibration file\<redacted 8-digit prefix>_*`):
  - Gain image: BE uint16, mean 2295.5, range 1913–2973 (≈2.24× if /1024).
  - Offset image: BE uint16, mean 207.2, range 122–1015.
  - Pixel map: plain text beginning
    `ShadoCam Pixel Map File\nGenerated by ShadoCam\n*** Do Not Edit ***\n\n$begin\nP178,1\nP471,1...`
    — **2,758** `P<column>,<row>` defect-pixel entries plus trailing `C512`,
    `C513` codes (observed; columns 1–1200, rows 1–1600 — confirming the raw
    file's 1200×1600 portrait layout).

**Fixture pairing (observed):** `Sensor8.raw` is the capture for
`Images\243\352\243-352-2885.jpg` (`ImageID=2885`, `2026-11-16 17:27:48`).
The pairing was confirmed by decoding all 1,200×1,600 JPEGs in the tree and
matching a six-pixel signature; this JPEG was the unique match. Earlier
`vcap_t.bmp` compatibility is the camera path, not the X-ray path.

**Transfer curve (observed empirically, algorithm inferred):** the relationship
from raw sample `x` to saved 8-bit brightness `y` is a smooth, monotonically
*decreasing* LUT (higher raw attenuation → darker display). Sampled points:
`x=700 → y≈199`, `900 → 174`, `1100 → 150`, `1300 → 130`, `1500 → 111`,
`1700 → 88`, `1900 → 61`, `2100 → 43`, `2300 → 29`, `2500 → 17`, `2700 → 12`.
A refined grid search over mean raw→JPEG levels gave
`y ≈ 255·((hi−x)/(hi−lo))^1.32` with `hi≈2820`, `lo≈260` (bucket RMSE ≈1.8
brightness levels). A two-parameter form `255·(1−x/A)^B` fits with
`A≈2620`, `B≈0.96` (bucket RMSE ≈4.8, per-pixel RMSE ≈11.6). The configured
values from `[X_Ray_PreTreatment]` (`X_Ray_M=2048`, `X_Ray_Gamma=0.8`,
`X_Ray_P=0.85`) give `M/Gamma=2560`, `P=0.85` and per-pixel RMSE ≈13.1 —
suggestive but **not** an exact match. No tested parameterization reproduces
more than ~4% of pixels exactly, so a rebuild should use an empirical LUT and
validate against fixtures.

**Flat-field correction was NOT applied to this capture (strong evidence):**

| Variant | Pearson r vs JPEG | Within-bin JPEG variance | Exact LUT match |
|---|---:|---:|---:|
| raw (no correction) | **−0.9782** | **109.2** | **4.72%** |
| raw − offset | −0.9767 | 119.0 | 4.43% |
| `(raw−off)·gain/2048` | −0.9767 | 115.3 | 4.45% |
| `(raw−off)·2048/(gain−off)` | −0.9708 | 145.7 | 3.88% |
| `(raw−off)/(gain−off)` | −0.9708 | 145.4 | 3.90% |
| `raw/gain·2048` | −0.9707 | 146.1 | 3.93% |

The requested `(Raw−Offset)/(Gain−Offset)` flat-field correction makes every
metric **worse**. Regressing the JPEG residuals from the raw-only LUT on
`offset` and `gain` explains **−15.9%** of variance (i.e. it actively hurts),
with fitted coefficients ≈`−0.048·offset − 0.024·gain`. The `<redacted 8-digit prefix>_*`
calibration set is therefore stale or belongs to a different sensor; it does
not describe the 2026 capture. Pixel-map flagged pixels are no more anomalous
in the raw than a control sample (mean neighbour deviation 45.4 vs 53.9), so
there is no evidence that defect correction was applied either.

**CLAHE is NOT part of the acquisition/save pipeline (strong evidence):** the
binary does contain CLAHE configuration — dialog `CCLAHESetDlg`, resources
`xTILEX`, `TILEY`, `CUTLIMIT`, `X_CLAHE`, `StrengthenSet`, `Root canal Set`
(observed) — and `handy.ini` sets `TILEX=9`, `TILEY=9`, `CUTLIMIT=2` under
`[X_Ray_PreTreatment]` (observed). But testing that configuration against the
paired fixture shows it is not applied to the saved JPEG:

| Test | Result |
|---|---|
| Total JPEG variance | 2974.6 (std 54.5) |
| Variance explained by a **value-only** LUT | **R² = 0.9632** (only 3.7% within-bin) |
| corr(residual, local raw mean), windows w=9/31/81 | −0.061 / −0.019 / −0.048 (≈0) |
| LUT only → JPEG | corr **+0.9815**, RMSE **10.46**, mean local std 6.71 |
| LUT + CLAHE(9×9, clip 2) → JPEG | corr +0.9003, RMSE 23.79, mean local std 17.46 |

A spatially adaptive operation such as CLAHE makes the output depend on each
pixel's neighbourhood. Here a per-pixel value-only LUT already explains 96% of
the JPEG, and the residual has effectively zero correlation with local mean at
any tested scale — so no spatial contrast enhancement was applied. Adding the
configured CLAHE makes the match dramatically worse (RMSE more than doubles;
local contrast rises ≈160% above the JPEG's 7.79). **Inference:** `X_CLAHE` is
an interactive *display/editor* enhancement (the dialog and the "strengthen" /
"root canal" presets fit that role), not a fixed step in raw→JPEG conversion.
The small residual local-contrast gap (pred 6.71 vs JPEG 7.79) is more
consistent with JPEG quantization and the imperfect LUT than with CLAHE.

---

## Phase 3 — Core logic and rendering (partial)

### 3.1 Editor capabilities (observed from `Languages\English.ini` and resources)

Filters/tools: Median denoise, Blur, Gaussian 3/5 "Twilight", Embossment, USM
smart sharpen, CLAHE smart contrast, Normalize, MUSICA optimizer, pseudo-color/
colorize, saprodontia (caries) enhancement, defogging/de-soft-tissue, Soft, LSD
(local standard deviation), root canal, dental crown, periodontal, implant,
implant repair, whitening, single/half repair, diagnosis, simulation diagnosis,
rotate/mirror/flip/upside-down, negative, draw, ruler/scale, calibration,
magnifier, zoom, pan/hand, relocation, partition, undo/redo, save-as, print.

`DSViewerImage.exe` resources confirm the concrete UI (observed):

- Main window `HandyImageCls` with a **Photo List** and **Function Area**.
  Buttons include: Smart contrast, Smart sharpen, Embossment, Pseudo Colors,
  Negative, Saprodontia, Median, Soft, Normalize, Root canal, Periodontal,
  Dental crown, Diagnosis, Implant, Implant repair, Whitening, A single repair,
  Half repair, Gaussian5×5, Simulation diagnosis/repair.
- Slider groups: **Color Adjust** (R/G/B), **Bright/Contrast/Gamma**,
  plus Bright/Contrast/Desoft.
- Menus: Undo/Redo, Zoom In/Out, Rotate Left/Right, Hand, Flip, Mirror,
  Relocation, Zoom; magnifier sizes `30×30` and `45×45`; partition modes
  `1×1`, `2×1`, `2×2`; photo actions Delete and Upside down.
- Dialogs: `Calibration` (picture distance vs real distance, mm, current ratio),
  `TotalLength` (length/angle measurement), `Magnifier` (rate/area),
  `Save Image` with **Save New / Overwrite / Cancel**.
- Measurement/calibration strings: `%d--%d %s : %.2f mm`,
  `Tip: current distance`, `Tip: current rate`, `Current ratio is %s 1:%f`.
- Command-line integration: main app launches
  `"%s\%s.exe" -list:%s`; editor accepts `-list:` with JSON
  `[{"pid":%d,"sid":%d,"iid":%d}]`, resolves names as `%u-%u-%u.jpg` under
  `Images`, and uses `Temp\edit_t.jpg` / `Temp\color_t.jpg` and
  `Profiles\obj.png`. `handy.ini` `[Setting] SaveFinish` is also read.
  (observed strings; exact return protocol is unknown.)
- Embedded About strings are stale: `DSViewerImage,3.00.00(2014070201)` and
  resource `RunyesImage,1.00.01(2010111501)`.

### 3.2 Filter parameter defaults recovered from dialog resources (observed)

| Dialog | Parameters (defaults) |
|---|---|
| `#454` | Radius `6`, Quantity `120`, Threshold `0` |
| `#455` | TileX `15`, TileY `15`, CutLimit `0.01` |
| `#456` | TileX `40`, TileY `40`, CutLimit `0.01` |
| `#458` | Level `10` |
| `#460` | Radius, Amount, Max CG |
| `#462` | Radius (static) |
| `#463` Edge Enhancement | Width, Light, Smooth |
| `#328` X-Ray | two preview panes, `>>`/`<<`, "Desoft" value `0.00` |
| `#336` Camera | two preview panes, three left/right controls |
| `#348` Sensor Pretreatment | Kodak / CDR modes + two trackbars |
| `#360` Teeth chart | `US`, `R`, `L`, `hengya`, `ruya`, `SAVE`, `EMPTY` |

Dialog `#448` is the MFC print-preview toolbar (`Print…`, `Next Page`,
`Prev Page`, `Zoom In`, `Zoom Out`, `Close`).

Four dialog resources (`#30721`, `#30722`, `#30723`, `#30734`) are not standard
`DLGTEMPLATEEX`; three are owner-drawn/toolbar-like custom resources. `#30723`
parsed as the print-preview toolbar shown above. Remaining two are **unknown**.

---

## Phase 4 — UI and workflow map

### 4.1 Main menu (resource `#128`, observed)

- **Operation:** New Patient, Search, Edit Patient, Delete Patient
- **Image Operation:** Tile, Play (slideshow), Edit Image, Delete Image, Import,
  Export, Pretreatment; submenu "MusicaSet": Root canal Set, Dental crown Set,
  Soft Set, Edge Enhancement
- **Image Source:** Video, SCAN, Panorama
- **View:** ToolBar, StatusBar, Show Information, Show TeethLocation, Reset View
- **Tools:** Options
- **Help:** Help, Redist, Update, About HandyDentist…

Command IDs: New `32800`, Search `32801`, Edit Patient `32802`, Delete Patient
`32803`, Tile `32804`, Play `32810`, Edit Image `32811`, Delete Image `32812`,
Import `32813`, Export `32814`, Video `32815`, SCAN `32817`, Panorama `32860`,
Options `32859`, TeethLocation `32865`, Show Info `32867`, Update `32872`,
Root canal `32875`, Dental crown `32874`, Soft `32884`, Edge Enhancement `32897`.

### 4.2 Context menu (resource `#326`, observed)

Image Source (Video / Scan / Panorama), Import, Export, Edit, Delete, Send
(Email Send, Send Dicom Image), Full Mouth, Copy, Paste, Refresh, Open Images
Path.

### 4.3 Dialogs (observed titles)

`About DS Viewer` (#100), patient info side panel (#310), `New Study` (#314),
`Search Patient` (#316), `Patient Info` (#317), `Tile` (#324), slideshow (#325),
`Registry` (#327), `X-Ray` (#328), `Camera` (#336), image properties (#339),
`Sensor Pretreatment Program` (#348), `Check New Patient` (#350), `General`
options (#351), `Display` options (#352), `Database` options (#357), teeth
layout (#360), `Template` (#450), `IMG` (#451), `Back Up/Recovery` (#452),
`Dicom` (#464), `QR` (#469).

Notable workflow details from controls:
- New Study dialog: "New Patient" checkbox, LastName/FirstName/PatientID fields,
  "Auto" ID button, patient tree, series tree, on-screen keyboard button.
- Search Patient: text query over Patient ID / Last Name / First Name, optional
  "Search on Study Level", optional date range From/To, result list, record count.
- Patient info panel: study/image metadata fields, comment templates ("插入模板"),
  audio recording controls ("录音", "重新录制", "删除").
- Options: General (startup, auto-create next study when full), Display
  (language, name order, teeth-location view, print font), Database (local vs
  remote, hostname/IP/port, cache clear), Backup/Recovery (path, auto cycle in
  days, backup at startup/close, manual backup/recovery), DICOM (IP, Port, AET).
- Print preview toolbar and one/two-page print modes are present.

### 4.4 Auxiliary executables (strings inspected, workflow roles inferred)

- `Camera.exe` — `DSViewerCapture,2.00.01(2013091301)`, eMPIA/USB video capture.
  Handles device/color/format config, freeze, snapshot and video recording;
  writes `Temp\vcap_t.bmp`, `Temp\vcap_t.avi`, `Temp\vcap_t.mp4`. (observed)
- `DataConnectConfig.exe` — edits `[Database]` keys in `handy.ini`
  (`Remote`, `ServerbyIP`, `ServerIP`, `Hostname`, `Hostserver`, `ServerPort`)
  and offers "Local Host", "Remote Server", "Search Server"/"Scan Server Host"
  with a server list. (observed)
- `UpHData.exe` — database **migration/upgrade** helper, not merely an uploader.
  Strings show version 0→1 (`ALTER TABLE [Image] ADD ImageType`, `ADD
  bRecording`, create `Version`, set `id=1`) and version 1→2 (`SELECT ImageID,
  PatientID, StudyID FROM Image WHERE ImageType=0 AND IDeleted=0`, set
  `ImageType=2`, `ALTER TABLE [Patient] ADD PinYin`, populate `PinYin` from
  FirstName/LastName). It also links DCMTK/GDI+ image classes, so it can convert
  DICOM images during upgrade. Detailed control flow is **unknown**. (observed)
- Scanner/sensor `HDR.exe` variants provide vendor capture and write `Sensor*.raw`.
  Exact driver behavior is **unknown**.

Duplicate-patient handling (observed strings): the New Patient flow queries
`FirstName = '%s'` + `LastName = '%s'` or `PatientNo = '%s'`, and offers
"Same First Name & Same Last Name", "Same Patient ID", "Same Name & Same ID"
with actions Cancel / Continue / Use Patient.

---

## Phase 2/3/4 — Python integration layer (observed, secrets omitted)

Scripts present at the root (and `Data\upload_studies_complete.py`):

- `supabase_upload_direct.py`, `realtime_supabase_sync.py` — map local schema to
  Supabase tables `dental_studies` / `dental_images` and storage bucket
  `diamond_xrays`; watch/sync local images.
- `populate_database_with_time.py`, `fix_image_metadata.py`,
  `modify_patient_ids.py` — data migration/repair helpers.
- `requirements.txt`, `README.md`, `TODO_LIST.md`, `SUPABASE_README.md` —
  integration context.

This layer is **clinic-added**, not part of the original viewer runtime. It is
useful evidence for interoperability but should be treated as a separate
migration story in the rebuild.

---

## Open questions / unknowns (to resolve before final spec)

1. `TLocation` permanent ordering is **resolved** (Universal teeth in
   screen-quadrant order; see §2.2). Still open: the exact 20-tooth primary
   mapping for the single 21-character value, and confirmation of `AcquireMode`.
2. `AcquireMode` enum: `1` dominates recent sensor captures; `4` is 15 legacy
   (2016) images in an 18-picture layout; `7` is one deleted 2021 image whose
   file is absent. Source names exist (`X_LINE`, `X_PLATE`, `X_VIDEO`, `X_SCAN`,
   `X_PANORAMA`, `X_IMPORT`) but numeric mapping is **unknown**.
3. Sensor → JPEG math is **mostly resolved** (see §2.5): the 2026 capture is
   reproduced to R²≈0.96 by an empirical per-value LUT; the `<redacted 8-digit prefix>_*`
   gain/offset/pixel-map set was **not** applied to it, and neither was CLAHE.
   Still open: the exact vendor formula (the configured `M`/`P`/`Gamma` values
   are close but not exact) and the cause of the residual ~3.7% variance.
4. DICOM transfer syntax and the exact tag/attribute mapping written into
   exported `.dcm` files. Secondary Capture SOP Class UID
   `1.2.840.10008.5.1.4.1.1.7` and DCMTK UID roots are observed, but no sample
   `.dcm` exists in the tree to confirm the final dataset.
5. Filter algorithm implementations and the exact undo/redo snapshot model in
   `DSViewerImage.exe` (UI capabilities are known).
6. Function-level behavior of the main EXE (no native decompiler provider
   configured in REA).
7. Exact meaning of remaining malformed custom dialog resources
   (`#30721`, `#30722`, `#30734` in main; `#30721`, `#30734` in editor).
8. Detailed vendor driver behavior for sensor/scanner/camera capture and the
   precise temporary-file handoff protocol with `DSViewerImage.exe`.

---

## Phase 5 — Cross-platform rebuild blueprint (preliminary)

### 5.1 Recommended architecture

- **Data layer (TypeScript):** strict types for `Patient`, `Study`, `Image`,
  soft-delete flags, layout (`SAlignment`/`SDescription`/`IArrayPos`), and tooth
  bitstring. SQLite adapter (e.g. `better-sqlite3` / SQL.js / Drizzle) that can
  read legacy `HData.db` directly.
- **Imaging service (Rust/Go or WASM):** decode BE uint16 raw, apply calibration
  and defect map, rotate, window/level, output grayscale JPEG. Keep deterministic
  and unit-tested against captured fixtures.
- **DICOM service:** use a modern library (e.g. `dcmjs`, `pynetdicom`) to replace
  DCMTK 3.5.5 + `storescu`; preserve export naming and C-STORE options.
- **UI:** web/Electron or Flutter desktop, with a virtualized study tile view,
  teeth chart, image editor canvas, search, options, backup/recovery.
- **Device layer:** pluggable capture backends (USB video, TWAIN, vendor SDK
  bridge) behind one interface; treat vendor SDK behavior as unknown/unsupported
  until characterized.

### 5.2 MVP checklist

1. Read-only migration: parse `HData.db`, render studies/images, respect soft
   deletes and `.del` files.
2. Patient/study CRUD with soft delete, search, and layout slots.
3. JPEG import/export, basic window/level, zoom, rotate, ruler, undo/redo.
4. Patient/study/image metadata editing and comment templates.
5. Print layout (one/two page) and teeth-location display.

### 5.3 Advanced checklist

- Full filter set (CLAHE, USM, MUSICA, saprodontia, LSD, etc.).
- DICOM export + C-STORE.
- Sensor/scanner/camera capture with calibration files.
- Audio recording annotations.
- Backup/recovery scheduling.
- Multi-language packs and Supabase-compatible sync (optional, clearly separated).

---

## Phase 6 — USB Sensor Wire Protocol (shipped-artifact static analysis)

### 6.0 Scope, method, and confidence labels

This phase records a **read-only, static** inspection of the shipped sensor/driver
binaries under `C:\opencode\DS Viewer`. No file in that tree was modified and no
binary was executed. Techniques used: PE import/export enumeration, raw byte and
GUID scans, and Capstone x86-32 disassembly of selected functions. Runtime
behavior was **not** observed directly.

Confidence labels used throughout:

- **[Observed]** — directly present in file bytes, import/export tables, or disassembly.
- **[Inferred]** — a reasoned interpretation of observed bytes/disassembly; not runtime-verified.
- **[Unknown]** — not recoverable from the available artifacts by static means.

Primary REA evidence IDs retained from this analysis: `sensor_io.dll` exports
`ev_01eb70c36277ed25c23717e619f09b431bfd529dfe526d8a233703b553b951cd`, imports
`ev_cb0652bc81e8f70c81063024c563632887f38dc5282025c568dcf32dbea18fbb`;
`SnapDS.dll` exports `ev_4d95461a271a7109ecda43c862f976f4db510eb47f3526de6577237c317875c5`,
imports `ev_dc656b039e722cc5fd363bc4ef70c57c723a1cd842b756257b31ddcf555fd9d7`;
`Scilib21.dll` exports `ev_0b57ad455fd98dcfda88bedcac626b7442d29074abf1b4d3d86ebf5ea9ab3130`;
`HDR700.dll` exports `ev_bb0fa93ae1fc654f776e4db51a57a2cccde48187d4310bbb02bae1f135880ee3`,
imports `ev_c4b397850ca333d9f1d2267f364e0ca2b0eab3373bb87a954b00dfb62d73f0b7`;
plus retained IDs `ev_ddc56e14cea7f8066f5410dfe33c4abb8ca8754e6e3504df23f1729af4a9d302`,
`ev_2156c4798598d3ccc9ea1caa00e8b869a862e11a95035d9455fda17dce16f8e6`,
`ev_3e7749e1ee7f19d0e7c81121d39a79f7600c9112b6a6838bd3c34b139a1dbcad`,
`ev_d708169adbb7171a2e954169574d5e3de9578243efe7347820c383767ed9d7c8`.
Local static-scan outputs (hashes, GUID offsets, disassembly) are preserved in
`%TEMP%\opencode\sensor_pe_summary.txt`, `sensor_usb_focus.json`,
`sensor_guid_ctx.txt`, `sensor_disasm_targets.txt`, `sensor_callsites.txt`, and
`sensor_vidpid.txt`.

Observed PE SHA-256 values:

| Artifact | SHA-256 |
| --- | --- |
| `Sensor\HDR USB Series.exe` | `8935d771a3a746ddcabfb9d537c4146e4c5c956be615e347fdcc7132e2d7fa61` |
| `Sensor\HDR Wireless Series.exe` | `7dc27c4569acf1395d1e89153a08f61190d2669bfcbe421bb49bac5513dcbc73` |
| `Sensor\HDR700.dll` | `66992b70f81a36243d6e22cb18181226bf22471b8634e39162843395887e9c80` |
| `Sensor\sensor_io.dll` | `4568da0a0a5562bf0290603d3d4058a29cb2f6d78d03db6a21afad7a3ef16295` |
| `Sensor\Scilib21.dll` | `ba839695586002a5b61195bf98e2b30df8b58fdf152c8ed1e48025eaaa8a69dc` |
| `Sensor\SnapDS.dll` | `4b8a97a708dfb932419bba20046c16e06cfd8b3fb8c0fcd9bc2c851c6f0f792f` |

### 6.1 Artifact roles

| Artifact | Role (confidence) |
| --- | --- |
| `sensor_io.dll` | USB transport layer and primary sensor API **[Observed]**: owns `SetupAPI` device enumeration, `CreateFileA`, `DeviceIoControl`, and the CyAPI error strings. |
| `SnapDS.dll` | Command/state-machine wrapper library **[Observed]**: 51 `SnapCmd_*` exports that build small command buffers and dispatch them through a single transport helper. |
| `Scilib21.dll` | Post-processing only **[Observed]**: offset, gain, pixel-map, deinterlace and filter routines; no USB/SetupAPI linkage. |
| `HDR USB Series.exe` | USB acquisition front end **[Observed]**: imports all 12 used `sensor_io.dll` functions plus 4 `Scilib21.dll` correction functions. |
| `HDR700.dll` | Network/SD-image path **[Inferred]**: exports `Sensor_GetID`, `Sensor_GetPhotoID`, `Sensor_LoadSdImage`, `Sensor_Load_Realtime`, `Sensor_SetThreshold`, `Sensor_GetOffsetValue`; no USB transport linkage. |
| `HDR Wireless Series.exe` | Wireless front end **[Observed]**: imports `HDR700.dll` and `Scilib21.dll` only; reads images from logical drives and calls `Sensor_LoadSdImage`. |
| `Driver\HDR Sensor Driver .exe` | Installer **[Observed]**: static scan found no embedded `MSCF` cabinet, `PK\x03\x04` ZIP, `.inf`, `.sys`, `CyAPI`, `WinUSB`, `libusb`, `DPInst`, or `DIFx` markers. |

### 6.2 USB transport and library linkage

**[Observed]** `sensor_io.dll` imports:

- `SETUPAPI.dll`: `SetupDiGetClassDevsA`, `SetupDiEnumDeviceInterfaces`,
  `SetupDiGetDeviceInterfaceDetailA`, `SetupDiDestroyDeviceInfoList`.
- `KERNEL32.dll`: `CreateFileA`, `DeviceIoControl`, `GetOverlappedResult`,
  `CreateEventA`, `WaitForSingleObject`, `WriteFile`, `SetFilePointer`,
  `GetProcAddress`, `LoadLibraryA`, `RegisterDeviceNotificationA`
  (`USER32.dll`), `UnregisterDeviceNotificationA`.

**[Observed]** The Cypress CyUSB device-interface GUID
`{AE18AA60-7F6A-11D4-97DD-00010229B959}` is embedded **twice** in `sensor_io.dll`
`.data` (file offsets `0xfe00` → VA `0x10012000`, and `0x10e58` → VA `0x10013058`).
The first occurrence is immediately followed by the strings `.PAD` and `.PAX`
and the RTTI name `?AVCCyUSBEndPoint@@`; other RTTI names present include
`?AVCCyControlEndPoint@@` and `?AVCCyBulkEndPoint@@`.

**[Observed]** Diagnostic strings in `sensor_io.dll`: `No USB device found`,
`USB device open failed`, `UBS ControlEndPoint write error`,
`UBS ControlEndPoint read error`, `UBS BulkEndPoint read error` (the `UBS`
spelling is in the original binary), `USB device close failed`.

**[Inferred]** `sensor_io.dll` statically links the Cypress CyAPI/CyUSB library
and enumerates devices through the Cypress driver interface class GUID, opens the
device interface with `CreateFileA`, and issues vendor control transfers through
`DeviceIoControl` plus bulk transfers. The earlier "not CyAPI" reading is
superseded by the embedded GUID plus RTTI and `SetupAPI` evidence.

**[Observed]** No `WinUSB`, `libusb`, `winusb.dll`, or `libusb*.dll` import or
literal string was found in any scanned sensor artifact.

- **VID / PID: [Unknown].** No meaningful vendor/product ID immediate was
  recovered. The Cypress reference VID `0x04b4` does not appear as a code
  immediate in `sensor_io.dll`, `SnapDS.dll`, or either front end; the raw `04 b4`
  byte pairs that do occur (one in `HDR USB Series.exe`, seventeen in the
  installer) are not code-referenced and are treated as incidental data.
- **USB interface number and endpoint addresses: [Unknown].** Endpoint suffixes
  `.PAD` / `.PAX` are observed strings, but their mapping to specific endpoint
  numbers, directions, and transfer types is not established statically.
- **Transfer structure [Inferred]:** one control endpoint for command/status and
  at least one bulk endpoint for image readout, consistent with the error-string
  set and the helper at `0x10002580` (see §6.6).

### 6.3 Export surface

**[Observed]** `sensor_io.dll` — 21 exports:

`Sensor_CloseDevice`, `Sensor_GetBinningMode`, `Sensor_GetDeviceFw`,
`Sensor_GetDeviceInfo`, `Sensor_GetFwVersion`, `Sensor_GetImageSize`,
`Sensor_GetLastError`, `Sensor_GetLastErrorText`, `Sensor_GetPayStatus`,
`Sensor_GetRealTimeThreshold`, `Sensor_GetThreshold`, `Sensor_GetXrayState`,
`Sensor_LoadRawImage`, `Sensor_OpenDevice`, `Sensor_SetBinningMode`,
`Sensor_SetDeviceInfo`, `Sensor_SetEEWPDisable`, `Sensor_SetGainMode`,
`Sensor_SetImageBits`, `Sensor_SetIntegrationTime`, `Sensor_SetThresholdLevel`.

**[Observed]** `SnapDS.dll` — 51 exports. The command/state subset:
`_SnapCmd_AcquireImage@0`, `_SnapCmd_AcquireOffset@0`,
`_SnapCmd_AcquisitionCancel@0`, `_SnapCmd_AutoDarkOffset@0`,
`_SnapCmd_CalThresholdRate@0`, `_SnapCmd_GetCyclesSinceRefresh@4`,
`_SnapCmd_GetFirmwareVersion@4`, `_SnapCmd_GetImageGain@4`,
`_SnapCmd_GetImageState@0`, `_SnapCmd_GetIntegrationTime@4`,
`_SnapCmd_GetNdrState@4`, `_SnapCmd_GetOffsetCorrection@4`,
`_SnapCmd_GetOffsetGain@4`, `_SnapCmd_GetOffsetState@0`,
`_SnapCmd_GetPixelCorrection@4`, `_SnapCmd_GetResolutionMode@4`,
`_SnapCmd_GetScanState@4`, `_SnapCmd_GetSensorID@4`,
`_SnapCmd_GetSensorSize@4`, `_SnapCmd_GetThresholdLevel@4`,
`_SnapCmd_GetThresholdRate@4`, `_SnapCmd_GetTimingMode@4`,
`_SnapCmd_LoadPixelMap@0`, `_SnapCmd_MemoryTest@0`, `_SnapCmd_OffsetAdjust@8`,
`_SnapCmd_ResetController@0`, `_SnapCmd_SetActiveChannel@4`,
`_SnapCmd_SetImageGain@4`, `_SnapCmd_SetIntegrationTime@4`,
`_SnapCmd_SetNdrState@4`, `_SnapCmd_SetOffsetCorrection@4`,
`_SnapCmd_SetOffsetGain@4`, `_SnapCmd_SetPixelCorrection@4`,
`_SnapCmd_SetRawImageGain@4`, `_SnapCmd_SetResolutionMode@4`,
`_SnapCmd_SetScanState@4`, `_SnapCmd_SetThresholdLevel@4`,
`_SnapCmd_SetThresholdRate@4`, `_SnapCmd_SetTimeout@4`,
`_SnapCmd_SetTimingMode@4`, `_SnapCmd_SetUpperThreshold@4`.
Transport/file helpers: `_Snap_CameraIO@8`, `_Snap_OpenCamera@0`,
`_Snap_CloseCamera@0`, `_Snap_ErrorMessage@8`, `_Snap_LoadRawImage@8`,
`_Snap_LoadRawOffset@8`, `_Snap_LoadThumbnail@8`, `_Snap_LoadTifImage@8`,
`_Snap_LoadTifOffset@8`, `_Snap_ReadSetupInfo@8`.

**[Observed]** `Scilib21.dll` — 10 exports:
`_ScCalcPixMapMask@8`, `_ScDeinterlace@24`, `_ScErrorMessage@8`,
`_ScFixPixel@28`, `_ScGainCorrection@20`, `_ScImageFilter@20`,
`_ScOffsetCorrection@16`, `_ScPixelCorrection@24`, `_ScPixelFilter@12`,
`_ScReadPixMap@12`.

**[Observed]** `HDR700.dll` — 12 exports, including
`?Sensor_GetPhotoID@@YAIXZ`, `?Sensor_GetID@@YAHXZ`,
`?Sensor_LoadSdImage@@YAHPAD0@Z`, `?Sensor_Load_Realtime@@YAHDPAD0@Z`,
`?Sensor_SetThreshold@@YAHI@Z`, `?Sensor_GetOffsetValue@@YAIXZ`.

### 6.4 Caller chain

**[Observed]** `HDR USB Series.exe` imports from `sensor_io.dll`:
`Sensor_GetXrayState`, `Sensor_GetLastError`, `Sensor_GetRealTimeThreshold`,
`Sensor_GetThreshold`, `Sensor_GetImageSize`, `Sensor_LoadRawImage`,
`Sensor_GetLastErrorText`, `Sensor_CloseDevice`, `Sensor_GetFwVersion`,
`Sensor_OpenDevice`, `Sensor_GetBinningMode`, `Sensor_GetDeviceInfo`; and from
`Scilib21.dll`: `_ScOffsetCorrection@16`, `_ScGainCorrection@20`,
`_ScReadPixMap@12`, `_ScPixelCorrection@24`.

**[Observed]** `HDR Wireless Series.exe` imports `HDR700.dll!?Sensor_GetID@@YAHXZ`
(called at `0x408202`), `HDR700.dll!?Sensor_LoadSdImage@@YAHPAD0@Z` (called at
`0x40a07d`), `Scilib21.dll!_ScReadPixMap@12` (`0x40a274`), and
`Scilib21.dll!_ScPixelCorrection@24` (`0x40a2af`). It imports no USB transport
functions.

**[Inferred]** The USB and wireless front ends are alternate acquisition paths:
USB uses `sensor_io.dll` directly, while wireless acquires an SD-hosted image
through `HDR700.dll` and applies the same `Scilib21.dll` corrections.

### 6.5 Command/state machine

**[Observed]** In `SnapDS.dll`, the `SnapCmd_*` wrappers follow a common shape:
zero a 16-byte buffer via a helper at `0x10002bc0`, write a single immediate byte
to offset 0 of that buffer, then call the transport helper at `0x100019d2` with a
zero command parameter; a non-zero `AX` result maps to error `2`. The observed
first-byte opcodes are:

| Opcode | Export | Inferred meaning |
| --- | --- | --- |
| `0x31` | `_SnapCmd_AcquireImage@0` | arm/acquire image |
| `0x32` | `_SnapCmd_AcquireOffset@0` | acquire offset frame |
| `0x39` | `_SnapCmd_SetScanState@4` | set scan state |
| `0x3e` | `_SnapCmd_SetTimingMode@4` | set timing mode |
| `0x3f` | `_SnapCmd_SetThresholdLevel@4` | set threshold level |
| `0x40` | `_SnapCmd_AutoDarkOffset@0` | auto dark offset |
| `0x41` | `_SnapCmd_SetTimeout@4` | set timeout |
| `0x46` | `_SnapCmd_SetThresholdRate@4` | set threshold rate |
| `0x47` | `_SnapCmd_CalThresholdRate@0` | calibrate threshold rate |

**[Observed]** `SnapDS.dll` image-state accessors read bytes at fixed buffer
offsets: `_SnapCmd_GetImageState@0` compares byte `+0x33` against `0x30` → result
`0x0b` and `0x32` → result `0x0c`; another accessor compares byte `+0x21`
against `0x32` → result `0x0c`. `_SnapCmd_AcquisitionCancel@0` writes `0x01`
through the same helper. These are status nibbles from a command response
**[Inferred]**.

**[Observed]** `sensor_io.dll` exports `Sensor_GetXrayState` (dispatches through
helpers at `0x100019c0`/`0x100021f0`), `Sensor_SetIntegrationTime` (calls helper
`0x10004326` with immediates `0xba` and `0xc`), `Sensor_OpenDevice` (calls
`0x10002f39` and `0x1000450d`), and `Sensor_LoadRawImage` (selects helper
`0x10001ca0` or `0x10002580` based on `word [0x10013b74] == 2`).

**[Observed]** `Profiles\xray.ini` contains `TimeMode=6`, `ExposureTime=2000`,
`ThresholdLevel=1500`, `ThresholdRate=95`, `Timeout=4`, `EnableOffset=1`,
`EnableGain=1`, `EnablePixel=1`. **[Inferred]** these map onto the
timing-mode/exposure/threshold/timeout command set above, but the exact
conversion to wire values is **[Unknown]**.

**[Inferred]** Logical acquisition sequence (not runtime-verified): open device →
configure timing/exposure/threshold/timeout → write an acquire command (`0x31` or
`0x32`) → poll image state (`0x0b`/`0x0c` values) → read the frame via the
transport → run `Scilib21.dll` offset/gain/pixel corrections → write
`IMAGE.RAW` / `IMAGE.TIF` (the strings `IMAGE.RAW`, `IMAGE.TIF`, `OFFSET.RAW`,
`OFFSET.TIF`, `THMBNAIL.TIF`, `SETUP.TXT` are **[Observed]** in `SnapDS.dll`).

### 6.6 Frame readout and the 3,840,000-byte frame

**[Observed]** `HDR Wireless Series.exe` compares a computed size against
`0x3a9800` at `0x409e5a` and `0x40a096`; `0x3a9800` = **3,840,000 decimal**.
Adjacent branches compare `0x546000` (5,544,960) and set width/height pairs
`0x4b0`/`0x640` (1200/1600), `0x5a0`/`0x780` (1440/1920), and similar.

**[Observed]** `sensor_io.dll` helper `0x10002580` computes an allocation size
from globals `word [0x10013b5e]` (width) and `word [0x10013b60]` (height):
when width is `0x4b0` (1200), size = `(height + 4) * 0x976` (2422); when width is
`0x57a` (1402), size = `(height + 2) * 0xb02` (2818); the result is rounded up to
a `0x400` boundary. It then allocates via `0x100049bb`, zeroes via `0x10005180`,
sets a `0x7530` (30,000 ms) timeout on the object at `[0x10013b98]`, builds a
control-transfer structure containing byte `0xb6`, and calls helpers `0x10004326`
and `0x10004287` before the transfer.

**[Inferred]** 3,840,000 bytes is the nominal full frame payload. It equals
`1920 × 2000` bytes, or equivalently `1,920,000` big-endian `uint16` samples —
consistent with the Phase 5 imaging service's BE-uint16 raw decoder. The exact
sensor geometry that produces this count from the `sensor_io.dll` width/height
formulas is **[Unknown]** (the formulas above yield padded, not bare, sizes), so
the constant should be treated as a transfer/readout target rather than a
proven pixel dimensions product.

**[Unknown]** Whether the `0x3a9800` branch in `HDR Wireless Series.exe` refers
to an SD image size, a USB frame size, or both; no runtime capture confirms it.

### 6.7 WebUSB / Android feasibility

**[Inferred]** A stock WebUSB or Android `UsbManager` client **cannot** reuse this
vendor driver path as-is:

1. The Windows path binds the device to the Cypress CyUSB kernel driver and
   communicates through `SetupAPI` + `DeviceIoControl`; a browser or mobile host
   must instead claim the USB interface itself.
2. VID/PID, interface number, endpoint addresses, and the control-request
   codes (`bmRequestType`, `bRequest`, `wValue`, `wIndex`) are all **[Unknown]**,
   so no descriptor-matched client can yet be written.
3. The wire framing beyond the one-byte command opcodes in §6.5, the response
   layout (`+0x21`/`+0x33` status bytes), and the bulk-readout sequence are
   **[Unknown]**.

**[Inferred]** Feasibility is conditional, not impossible:

- **WebUSB:** viable only after the VID/PID and interface are known and the
  device is not already claimed by a kernel driver on the host. In Chrome the
  page must call `navigator.usb.requestDevice` with the recovered IDs, claim the
  interface, and reproduce `controlTransferIn`/`controlTransferOut` and
  `transferIn` sequences. A WASM build of the Phase 5 imaging service could then
  consume the raw buffer.
- **Android:** `UsbManager` (`UsbDeviceConnection.controlTransfer`,
  `bulkTransfer`) has the primitives needed and does not require the Windows
  Cypress driver, so it is architecturally a better fit than WebUSB. It still
  requires the same recovered protocol, and host-mode/OTG support plus an
  accessory/device-filter declaration are prerequisites **[Inferred]**.

**[Inferred]** Recommended next step before implementing either client: capture
one USB session on Windows with a bus analyzer (e.g. USBPcap) while running
`HDR USB Series.exe`, then correlate descriptors and URBs with the command
opcodes and `0x3a9800` frame size above. This converts the current **[Unknown]**
values into observed evidence without executing or modifying the shipped files.

### 6.8 Open questions

1. **VID, PID, interface number, endpoint addresses** — **[Unknown]**; must be
   recovered from device descriptors or a bus capture.
2. **Control request semantics** — **[Unknown]**; only the one-byte payload
   opcodes in §6.5 are observed.
3. **Endpoint suffix mapping** — `.PAD` / `.PAX` are observed strings; their
   role **[Unknown]**.
4. **Frame-size formulas** — the conversion from the `sensor_io.dll` width/height
   expressions and the `0x3a9800` constant to actual pixel geometry
   **[Unknown]**.
5. **USB vs SD scope of `0x3a9800`** — **[Unknown]**.
6. **Profile value encoding** — how `xray.ini` values become wire values
   **[Unknown]**.
7. **CyAPI linkage form** — statically linked CyAPI/CyUSB is the best current
   **[Inferred]** explanation given the embedded GUID, RTTI, `SetupAPI`,
   `CreateFileA`, and `DeviceIoControl`; no import table entry can confirm it
   because the library is not a separate DLL dependency.

---

## Phase 7 — USB capture evidence (`usb.pcapng`, replacement capture)

### 7.0 Scope, provenance, and confidence labels

This phase records a **read-only** analysis of the capture at
`C:\opencode\DS-Viewer\usb.pcapng`. The file was **replaced** after an earlier
capture was analysed: the earlier file had SHA-256
`ef17a8ec1b15ca5478b175ce8dbd546e75b6a926ca44a664c0be9e629a7d44c2`
(24,053,608 bytes, 20,242 packets, 33.99 s). All statements below refer to the
**current** file and supersede any capture-derived values from that earlier
pass. No file under `C:\opencode\DS Viewer` was modified or executed.

| Property | Value |
| --- | --- |
| SHA-256 | `78da8b530511b8d6abe7ec93981b8933a38467795279af13e632a30ab4aaefd7` |
| File size | 56,409,792 bytes |
| Packets | 47,535 |
| Duration | 96.960567 s |
| Time range | 2026-11-26 22:07:54.354853 – 22:09:31.315420 (local); 04:07:54 – 04:09:31 UTC |
| Encapsulation | USBPcap header (link type 152), interface `\\.\USBPcap1` |
| Recorder | Dumpcap (Wireshark) 4.6.10 on Windows 11 23H2 |
| USB endpoint seen | bus 1, device address **8** for every frame |

Confidence labels match Phase 6: **[Observed]** = directly in the capture,
**[Derived]** = computed from observed packets, **[Inferred]** = interpretation
not proved by the capture, **[Unknown]** = not recoverable from this capture.

REA's packet tools could not be used because `tshark` is not on the REA server's
PATH; analysis used local Wireshark CLI 4.6.10. Evidence is therefore cited as
capture SHA-256 + frame numbers, not `ev_` IDs. Reproducible outputs are in
`%TEMP%\opencode\pcap_summary_new.txt`, `pcap_new_deep.txt`,
`pcap_new_control.txt`, `pcap_geometry2.txt`, `pcap_geometry3.txt`, and
`pcap_idle.txt`.

### 7.1 Device identity and descriptors — [Observed]

The current capture contains **three consecutive enumeration sequences** at
frames 22652–22673, 22674–22695, and 22696–22717 (t = 59.6047–59.6757 s). No
`SET_CONFIGURATION` request appears in this capture.

| Field | Value | Evidence |
| --- | --- | --- |
| VID | `0x04b4` — Cypress Semiconductor Corp. | frames 22653, 22675, 22697 |
| PID | `0x0042` — unknown to Wireshark | frames 22653, 22675, 22697 |
| bcdUSB / bDeviceClass | `0x0200` / `0x00` | frames 22653, 22675, 22697 |
| iManufacturer | `1` → string `"Handy(UK)"` | frames 22661, 22683, 22705 |
| iProduct | `2` → string `"Digital Intraoral Imaging Sensor"` | frames 22665, 22687, 22709 |
| iSerialNumber | `0` (no serial string requested) | frames 22653, 22675, 22697 |
| Configuration | bmAttributes `0x80` bus-powered, bMaxPower `50` = 100 mA | frames 22671, 22693, 22715 |
| Interface | 0, alt 0, class `0xff` vendor-specific, subclass 0, protocol 0, 1 endpoint | frames 22673, 22695, 22717 |
| Endpoint | `0x82` — IN, **bulk** (`bmAttributes 0x02`), wMaxPacketSize **512**, bInterval 0 | frames 22673, 22695, 22717 |

This resolves the Phase 6 §6.2/§6.8 unknowns for **VID, PID, interface number,
and endpoint address**. PID `0x0042` is one of the values compared against
`word [0x100144c0]` in `sensor_io.dll` `Sensor_OpenDevice` (`0x42`, `0x43`,
`0x46`) **[Inferred correlation]**.

### 7.2 Control transfers — [Observed]

All vendor control setups use `wValue = 0`; `bRequest` is carried in the
control structure byte at offset `+0x3c` in `sensor_io.dll` **[Inferred from
Phase 6 disassembly]**.

| Request | bmRequestType | wIndex | wLength | Payload | Response | Count |
| --- | --- | --- | --- | --- | --- | --- |
| `0xb7` OUT | `0x40` | 0 | 1 | `0x00` | none (completion) | 2,374 |
| `0xb7` IN | `0xc0` | 0 | 1 | — | `0xb7` | 2,374 |
| `0xb8` IN | `0xc0` | 1 | 1 | — | `0xff` | 2,370 |
| `0xb5` OUT | `0x40` | 0 | 1 | `0x00` | none (completion) | 2,372 |
| `0xbd` OUT / IN | `0x40` / `0xc0` | 0 | 1 | `0x00` | `0xbd` | 2 pairs |
| `0xbc` OUT / IN | `0x40` / `0xc0` | 0 | 1 | `0x00` | `0xbc` | 1 pair |

The four-request acquisition loop (`0xb7` OUT → `0xb7` IN → `0xb8` IN → `0xb5`
OUT) repeats 2,372 times. Standard traffic is 33 `GET_DESCRIPTOR` requests
(`bmRequestType 0x80`, `bRequest 6`). No NAKs, stalls, or failed
`USBD_STATUS` values were seen **[Observed]**.

A distinct **post-enumeration initialisation sequence** occurs once, after the
third descriptor pass (frames 22718–22739) **[Observed]**:

| Frame | Request | Response | Notes |
| --- | --- | --- | --- |
| 22722 | `0xb9` IN, len 1 | `0x02` | — |
| 22724 | `0xc4` IN, len 36 | two NUL-terminated firmware strings | `"2.10.02(20201211)"`, `"2.10.01(20201211)"` (frame 22725) |
| 22726 | `0xb1` IN, len 16 | 15-byte blob | ends in an 8-digit ASCII device identifier — **redacted here** (frame 22727) |
| 22728 | `0xc3` IN, len 1 | `0x00` | — |
| 22730 | `0xc6` IN, len 1 | `0x01` | — |
| 22732/22734 | `0xbc` OUT/IN | `0xbc` | echo pair |

`0xbd` echo pairs bracket the session at frames 22648/22650 (just before the
re-enumeration) and 47532/47534 (at capture end), consistent with a teardown or
keep-alive command **[Inferred]**.

**Correlation with Phase 6 [Inferred]:** `sensor_io.dll` writes `0xb5`, `0xb6`,
`0xb7`, `0xb8`, `0xba` to the same `+0x3c` field; helper `0x1000104f` writes
`0xb7` and compares the 1-byte readback to `0xb7`; helper `0x100013bf` sets
`wIndex = 1` for `0xb8` and requires a non-zero response (`0xff` passes);
helper `0x100018d5` writes `0xb5` then bulk-reads and averages BE `uint16`
values. `0xc4` plausibly corresponds to the `Sensor_GetFwVersion` export because
its response is a firmware-version string; the remaining new codes (`0xb1`,
`0xb9`, `0xbc`, `0xbd`, `0xc3`, `0xc6`) are **not mapped** to exports.

### 7.3 Bulk stream and cycle structure — [Observed] / [Derived]

- **28,467** bulk-IN completions on endpoint `0x82`, **53,442,560 bytes** total
  (11,861 × 4096-byte + 2,373 × 2048-byte completions).
- 2,374 `0xb7` OUT cycles; **2,372 complete cycles** of **22,528 bytes** each
  (5 × 4096 + 1 × 2048 = 11,264 BE `uint16` samples). Two cycles have no bulk
  payload: frame 22644 (immediately before re-enumeration) and frame 47528
  (capture end).
- Typical spacing is ~31–32 ms (≈31–32 Hz). There are stalls of 153 ms, 774 ms,
  12.5 s, and 14.1 s; the long stalls straddle the re-enumeration window.
- Whole-capture payload decodes as **big-endian `uint16`**: 26,721,280 samples,
  min 0, max 65,251, mean 12,862, 4,013 distinct values. Every complete cycle
  has unique data, so this is live changing sensor output.

Each 22,528-byte cycle begins with an **identical 1,212-sample calibration
preamble** (verified byte-for-byte in 11 cycles sampled across the whole file)
**[Observed]**: five repetitions of a 241-sample block containing runs of
`0xaaaa` (64), `0x0000` (16), `0xacac` (16), `0x0000` (16), `0x4711` (16), and
`0x0000` (113), followed by a short zero tail. Pixel data starts at sample
**1,212** of the cycle; the remaining **10,052 samples** (20,104 bytes) are the
frame payload, beginning with a short analog settling ramp.

**Geometry is still [Unknown].** After removing the preamble, gradient
correlation is < 0.01 at every tested lag from 24 to 512 (including 128, 176,
240, 241, 256, 352). The strong whole-cycle correlation at lag 241 and its
multiples is an artefact of the repeated calibration block, **not** a row
stride. The only residual periodicity is at lag 5 (0.237) and lag 3 (0.058),
suggesting a small interleaving pattern but no recoverable image dimensions.

### 7.4 The 3,840,000-byte constant — still unresolved

No transfer, cycle, or contiguous sequence in this capture is 3,840,000 bytes;
the maximum single completion is 4,096 bytes and the maximum per-cycle payload
is 22,528 bytes. `3,840,000 / 22,528 ≈ 170.45` is not an integer, so the static
`0x3a9800` constant from Phase 6 §6.6 is **not** explained by this streaming
session. It remains **[Unknown]** whether the constant applies to a different
readout mode (e.g. a full diagnostic acquisition or the SD-image path).

### 7.5 WebUSB / Android feasibility — now concrete [Inferred]

A client can now be descriptor-matched:

1. Filter on `vendorId: 0x04b4`, `productId: 0x0042`, claim interface 0.
2. Reproduce `controlTransferOut(0x40, 0xb7, 0, 0, [0x00])`,
   `controlTransferIn(0xc0, 0xb7, 0, 0, 1)`,
   `controlTransferIn(0xc0, 0xb8, 0, 1, 1)`,
   `controlTransferOut(0x40, 0xb5, 0, 0, [0x00])` per cycle.
3. `transferIn(0x82, 4096)` repeatedly; reassemble 5 × 4096 + 1 × 2048 = 22,528
   bytes per cycle, discard the 1,212-sample preamble, decode the rest as BE
   `uint16`.

Android `UsbManager` needs no Windows Cypress driver and remains the better
fit **[Inferred]**; WebUSB on Windows requires the vendor driver to be detached
first. Still required before a complete client: the semantic mapping of
`0xb1`/`0xb9`/`0xbc`/`0xbd`/`0xc3`/`0xc6`, the pixel geometry of the 10,052
samples, and the reason `0xb8` returns `0xff`.

### 7.6 Updated open questions

1. Map vendor codes `0xb1`, `0xb9`, `0xbc`, `0xbd`, `0xc3`, `0xc6` (and static
   `0xb6`, `0xba`) to `sensor_io.dll` / `SnapDS.dll` exports — **[Unknown]**.
2. Cause of the three consecutive re-enumerations at 59.6 s — **[Unknown]**.
3. Pixel geometry of the 10,052 post-preamble samples per cycle — **[Unknown]**.
4. Scope and trigger of the 3,840,000-byte constant — **[Unknown]**.
5. Meaning of the constant responses `0xff` (`0xb8`), `0x02` (`0xb9`), `0x00`
   (`0xc3`), and `0x01` (`0xc6`) — **[Unknown]**.
6. `.PAD` / `.PAX` suffix mapping — **[Unknown]**; endpoint `0x82` is observed,
   but the suffix-to-endpoint relationship is not established.
7. Encoding of `xray.ini` values into wire values — **[Unknown]**.

---

## Phase 8 — `sensor_io.dll` vendor-command call graph (static, read-only)

### 8.0 Scope and confidence labels

This phase records a **read-only, static** re-analysis of
`C:\opencode\DS Viewer\Sensor\sensor_io.dll` (SHA-256
`4568da0a0a5562bf0290603d3d4058a29cb2f6d78d03db6a21afad7a3ef16295`).
The DLL was opened in REA's native engine (built-in, deep mode) and every one
of its 307 recognised functions was disassembled; no binary was executed and
nothing under `C:\opencode\DS Viewer` was modified. Confidence labels follow
Phase 6/7: **[Observed]** = directly in disassembly/data references,
**[Derived]** = computed from the call graph, **[Inferred]** = interpretation.

Key REA evidence IDs: full function inventory
`ev_5467fe0116a7df9264e86d5bceb6e619fa6d5a327cc89d5f6489b96f94ddd79d`;
callers of `0x10004326`
`ev_f3515b11fdf4164a0d5b4503173fce807bfb9aed791056a77f5c418ad47d3850`;
callers of `0x10004287`
`ev_49669bf9c99df7081d4897d4fb3279a372eabcbeb591c17424a86349ac8ea3c3`.

### 8.1 Control-transfer helper layers — [Observed]

| Address | Role | Evidence |
| --- | --- | --- |
| `0x10004287` | Generic Cypress-style transfer wrapper: `memset` an OVERLAPPED, `CreateEventA`, vtable `+8` (begin), wait via `0x10003aff`, vtable `+0xc` (finish, with timeout and updated length). Returns 1 only if both transfer calls succeed. | `ev_718108ba66ef327788ff4777bd70098a088282039713808da5ada112be3a197c` |
| `0x10004326` | Clears control struct `+0x38` (**OUT**) then calls `0x10004287`. 15 static callers. | `ev_69ad9e9b69848b2cb7c20f573c0233a58551352d7ad7fae81a1b9c7cb70abcee` |
| `0x1000430d` | Sets control struct `+0x38 = 1` (**IN**) then calls `0x10004287`. | `ev_0b0559fbc6e6e876b77facd0af4cdc9db85c1b9cb54b43e92b0b8904488ea95f` |
| `0x100018d5` | Not a helper entry point: it is the instruction inside `sub_10001840` that writes `0xb5` to struct `+0x3c`. | `ev_27f786034600b0b08fa1896686353226f3d25b1746da54c6f18e9d664cc0984e` |
| `0x10002580` | A full-frame readout function; only one caller: `Sensor_LoadRawImage` at `0x10002daa`. | `ev_585a1e5813323968d08d520604c5a2f002d0f3937acc55072f6680416ccbb8c0` |

Eight functions call `0x10004287` directly; the bulk endpoint object is the
global pointer at `0x10013b98` and the control endpoint object is
`0x10013b8c` **[Inferred from call patterns and Phase 6 RTTI]**.

### 8.2 `bRequest` byte-to-function map — [Observed]

Every vendor code is an immediate written to `+0x3c` of the control structure;
`wValue` and `wIndex` are written at `+0x3e`/`+0x40`, the transfer length at
`+0x34`, and the direction at `+0x38`.

| Code | Direct writer | Reached from exported `Sensor_*` | Response handling |
| --- | --- | --- | --- |
| `0xb1` | `sub_100012a0` | `Sensor_OpenDevice`; `Sensor_GetXrayState` (both state-machine branches) | 16 bytes into globals `0x10013b5c..0x6f` → `Sensor_GetDeviceInfo`, `Sensor_GetImageSize` |
| `0xb2` | `Sensor_SetDeviceInfo` | direct export | 16-byte caller buffer, `0xb2` echo |
| `0xb5` | `sub_10001840`, `sub_10001e80`, `sub_100021f0` | `Sensor_OpenDevice`, `Sensor_GetXrayState` | threshold calculation (§8.4) |
| `0xb6` | `sub_10001ca0`, `sub_10002580` | **only** `Sensor_LoadRawImage` | full-frame readout (§8.5) |
| `0xb7` | `sub_10001020` | `Sensor_OpenDevice`, `Sensor_GetXrayState`, `Sensor_LoadRawImage` | 1-byte `0xb7` echo; start-of-cycle handshake |
| `0xb8` | `sub_10001390` | `Sensor_GetXrayState` | readiness poll (§8.3) |
| `0xb9` | `sub_10001230` | `Sensor_OpenDevice`, `Sensor_GetXrayState` | 1 byte → mode word `0x10013b74` → `Sensor_GetFwVersion`, `Sensor_LoadRawImage`, etc. |
| `0xba` | `Sensor_SetIntegrationTime` | direct export | 2-byte OUT + `0xba` echo (§8.6) |
| `0xbc` | `sub_100010d0` | `Sensor_OpenDevice` (mode 2), `Sensor_GetXrayState`, `Sensor_LoadRawImage` recovery | 1-byte `0xbc` echo |
| `0xbd` | `sub_10001180` | `Sensor_CloseDevice`, `Sensor_GetXrayState`, `Sensor_LoadRawImage` recovery | 1-byte `0xbd` echo |
| `0xbe` | `sub_10001420` | `Sensor_LoadRawImage` (mode 2) | full-frame preamble command |
| `0xbf` | `sub_100020b0` | `Sensor_SetGainMode` | mode-2 only |
| `0xc0` | `sub_10002150` | `Sensor_SetBinningMode` | mode-2 only |
| `0xc3` | `sub_100014d0` | `Sensor_OpenDevice`, `Sensor_GetXrayState` | 1 byte → `0x10013b80` → `Sensor_GetBinningMode` |
| `0xc4` | `sub_10001310` | `Sensor_OpenDevice` only | 36 bytes → `0x10013b38..0x5b` → `Sensor_GetDeviceFw` |
| `0xc5` | `Sensor_SetEEWPDisable` | direct export | 1-byte zero OUT + `0xc5` echo |
| `0xc6` | `sub_10001550` | `Sensor_OpenDevice` only | 1 byte → `0x10013074` → `Sensor_GetPayStatus` |

Representative evidence IDs: `0xb1`
`ev_9c315f01e41c6da7fdb909e2f1a9eaf92c71c148ea81d9f028e18a4d3d41420e`;
`0xb9` `ev_8746abefc741a787d9ea11dcc10a9f6c5e2eccea8ef87b87d9a5eaedc5320f1d`;
`0xc4` `ev_7baa45d18518f62dcea6bdb73ac11d14d9116c97c9ef8c72264193a190987043`;
`0xc3` `ev_05fac4e5e8660bd21c4459f9a2cfeb0cab0c1a2b7b4aa96aba1a5bb6c2913c89`;
`0xc6` `ev_e5a73f721ab976a83b1fbc52af1f7553ac05efdfefc672aafc46605cc251a0db`;
`0xba` `ev_faa2213eec7497bbd4fe35bf3520817545a3001f6fb2c1217eadca0edf6fdd6b`;
`0xbc` `ev_d1f75282f288ff29eef0b95486df6d2e60e6fee17c58040195cc02b7aca64fcc`;
`0xbd` `ev_0934855c2e1c8387620fa847b4303acd5a433837b551fbc6cea2a996e85b6576`;
`0xb6` `ev_585a1e5813323968d08d520604c5a2f002d0f3937acc55072f6680416ccbb8c0`,
`ev_1faac4cc7ea2740fc0cf9ed370ad6c727625feaa0b986d88f07968ccff02ca50`;
`Sensor_LoadRawImage` `ev_806631ded78f91640eef5610e9692f5275deba1bffd20508386a465aa3e71f34`;
`Sensor_GetXrayState` `ev_aaf10e1b07139a896e260a853cc25f48c980e949819839e4e6d58af5bbe2dbf6`.

This resolves Phase 7 §7.6 item 1 for all requested codes. The capture values
now have concrete meanings **[Inferred]**: `0x02` (`0xb9`) = mode 2/full-frame
capability word, `0x00` (`0xc3`) = binning mode 0, `0x01` (`0xc6`) = pay status
1; the `0xb1` blob is the device-info record and the `0xc4` blob is the
firmware-version record.

### 8.3 What `0xb8` returning `0xff` actually controls — [Observed]

`sub_10001390` (`ev_858f473d212ea2e77aeb7a57643d6ee09d6fa5157d61b83e33646fbff96ea5a4`)
sets `wIndex` from global byte `0x10013b77`: `sete dl; inc edx` gives **1** when
the flag is nonzero and **2** when it is zero. The flag is set to 1 by
`sub_10001730`
(`ev_4b077a35aeff1340846c30165baa2aab3caad64da1ab4e33f2e7e20c0f96d314`)
when the parent process path contains `"Runyes"` or `"DS Viewer"`. The captured
wIndex 1 therefore reflects that host process, not a device property.

After a successful 1-byte IN, the only test is `cmp byte [esp], 0; jne ok`.
**Any nonzero value is accepted**; `0xff` is not compared specially. On a zero
response the function sets last-error `-9` (flag set) or `-6` (flag clear) and
returns 0; on transfer failure it sets `-3`. Its callers in `Sensor_GetXrayState`
(`0x100019f0`, `0x10001c00`, `0x10002209`, `0x10002525`; evidence
`ev_8c1ce05d8a69d481b7a4ae42fcdec7d33a3ef8072e788cce9dbe0b976594afe2`,
`ev_3388c78f0e55e2d1b98c5402eb61082080142b08edae2e6858b0f3eb4ffc8d9c`)
treat a zero/failure as "device not ready", clear `0x10013b76`, and run the
`0xb7`/`0xb9`/`0xb1` re-initialisation sequence. Thus captured `0xff` means
**sensor-ready/present** for this polling state machine.

### 8.4 `0x100018d5`, bulk aggregation, and the 10,052 samples — [Observed]

`sub_10001840`
(`ev_27f786034600b0b08fa1896686353226f3d25b1746da54c6f18e9d664cc0984e`)
does **not** contain a 10,052 constant. Its sequence is:

1. `0x100018d5`: `bRequest = 0xb5`, 1-byte zero OUT (`sub_10004326`).
2. Two bulk reads from the endpoint object in `[0x10013b98]` into a
   `0xc34f`-byte (50,063-byte) buffer, each with a 2,000 ms timeout
   (`sub_10004287` at `0x10001908`).
3. A 1-byte `0xb5` IN echo check (`sub_1000430d` at `0x10001933`), requiring
   the response byte to be `0xb5`.
4. BE-`uint16` aggregation at `0x10001950`: for each pair of response bytes
   `[high<<8 | low]`, accumulate into `edi`; then `(2 * sum) / byteCount` is
   stored into `[0x10013b78]`, which `Sensor_GetThreshold` returns
   (`ev_6c2c7b7fd0edff10f933c21cefb49b5353c52f114a3582c0f232d70eeee48dc6`).

The byte count is computed at `0x10001874` as
`10 * (word[0x10013b5e] + 25)` and rounded down to a 1024-byte boundary;
`0x10013b5e` is the sensor width populated by the `0xb1` device-info response.
The captured 10,052 post-preamble samples are one **runtime instance** of that
bulk payload; the code has no literal knowledge of that number. `0xb5` itself
is only a 1-byte handshake in this path — the averaging is over bulk-IN data,
not over a control response. `sub_10001e80` contains a second, different
threshold formula that also writes `0x10013b78`.

### 8.5 Condition that selects `0x10002580` (full-frame `0xb6`) — [Observed]

`Sensor_LoadRawImage` (`ev_806631ded78f91640eef5610e9692f5275deba1bffd20508386a465aa3e71f34`)
is a two-way tail jump:

```
cmp word [0x10013b74], 2
jne 0x10001ca0        ; other (non-mode-2) 0xb6 path
jmp 0x10002580        ; full-frame 0xb6 path
```

`0x10013b74` is written by `sub_10001230` from the `0xb9` response byte
(`ev_8746abefc741a787d9ea11dcc10a9f6c5e2eccea8ef87b87d9a5eaedc5320f1d`;
xrefs `ev_faf620ba8e3329a698f541c7f8753f61933d63984f0f1ec7a93c6eaa386fb5af`).
`sub_10002580` additionally returns 0 unless `byte [0x10013b76] != 0`
(device initialised) and the caller-supplied output buffer pointer is non-null.
It then:

- issues `0xbe` via `sub_10001420` (full-frame preamble);
- sizes the destination from width `[0x10013b5e]`: width `1200` →
  `(height+4)*0x976`, width `1402` → `(height+2)*0xb02`, rounded up to a
  1024-byte multiple;
- sends `0xb6` OUT (1-byte zero) and makes **one** bulk read with a 30,000 ms
  timeout (`0x7530`);
- on bulk failure, resets with `0xb7`, `0xbd`, a 100 ms delay, `0xbc`, a delay,
  `sub_10001e80` (`0xb5`), another delay;
- on success, scans the first ten 2-byte slots for `0xaa` (the `0xaaaa`
  calibration marker), then maps each pixel with width-specific strides
  (`0x4bb` words + offset `0x12` for width 1200; `0x581` words + offset `0x0c`
  for width 1402), masks the low 7 bits of one byte, and writes 16-bit pixels
  scaled by `[0x1001306c]` (set by `Sensor_SetImageBits`);
- finishes with a 500 ms delay and a `0xb7` handshake.

The replacement capture reported `0xb9 -> 0x02` (mode 2) but never invoked
`Sensor_LoadRawImage`; its 2,372 × 22,528-byte cycles are the `0xb7`/`0xb8`/
`0xb5` polling path, not this `0xb6` readout. This explains why **no `0xb6`
appears in the capture** and why the 3,840,000-byte constant remains separate.

### 8.6 What `0xba` sends in `Sensor_SetIntegrationTime` — [Observed]

`Sensor_SetIntegrationTime`
(`ev_faa2213eec7497bbd4fe35bf3520817545a3001f6fb2c1217eadca0edf6fdd6b`,
decompiled in `ev_861b2659b2a456cddd7a80a76ae1dd04560b3c9d3041ef5b30260ca57fa8b30a`)
sets `wValue = 0`, `wIndex = 0`, `bRequest = 0xba`, direction OUT, then stores
`2` in the length variable and passes the **address of its first DWORD stack
argument** as the 2-byte transmit buffer. The wire payload is therefore the
low 16 bits of the caller's integration-time argument in little-endian byte
order; a hardcoded `2` is the transfer length, not the payload. It then reads
back one byte and requires it to equal `0xba`, otherwise it sets last-error
`-2` (transfer failure) or `-3` (echo mismatch).

### 8.7 Updated open questions

1. Confirm the exact caller-supplied unit of `Sensor_SetIntegrationTime`'s
   DWORD argument (milliseconds vs. sensor clocks) — **[Unknown]**; static code
   only shows the low 16 bits being sent.
2. Confirm which of the two threshold formulas (`sub_10001840` vs
   `sub_10001e80`) produced the captured 22,528-byte cycles — **[Inferred]**
   the polling/X-ray-state path, not the full-frame path.
3. The pixel geometry of the 10,052 captured samples remains **[Unknown]**;
   the full-frame decoder constants (`0x4b0`, `0x57a`, `0x976`, `0xb02`,
   `0x12`, `0x0c`) apply to `0xb6` frames that were **not** captured.
4. `.PAD`/`.PAX` suffix mapping, `xray.ini` encoding, the three re-enumerations,
   and the 3,840,000-byte constant remain **[Unknown]** as in Phase 7.

---

## Phase 9 — Real X-ray capture evidence (`xray.pcapng`, mode-2 full frame)

### 9.0 Scope, provenance, and confidence labels

This phase records a **read-only** analysis of
`C:\opencode\DS-Viewer\xray.pcapng`. No capture, binary, or file under
`C:\opencode\DS Viewer` was modified or executed. The duplicate
`C:\opencode\DS_VIEWER_SPEC.md` was not touched.

| Property | Value |
| --- | --- |
| SHA-256 | `7c5caebca470306a8d811e87bf430ee6fcba3e7948422fd0750a5b9ffb0dfa3b` |
| File size | 52,827,220 bytes |
| Packets | 40,137 |
| Duration | 64.421884 s |
| Time range | 2026-11-27 11:14:17.269570 – 11:15:21.691454 (local) |
| Encapsulation | USBPcap header (link type 152), interface `\\.\USBPcap1` |
| Recorder | Dumpcap (Wireshark) 4.6.10 on Windows 11 23H2 |
| USB device address | **4** for every frame (Phase 7 used address 8) |

Confidence labels continue from Phases 6–8: **[Observed]** = directly in the
capture, **[Derived]** = computed from observed packets, **[Inferred]** =
interpretation supported by correlation with the static analysis, **[Unknown]**
= not recoverable from this capture.

REA packet tools were unavailable in this session, so local Wireshark CLI
4.6.10 was used. Evidence is cited as capture SHA-256 + frame numbers, not
`ev_` IDs. Reproducible outputs are in `%TEMP%\opencode\xray_control.txt`,
`xray_bulk.txt`, `xray_phase9.txt`, `xray_desc.txt`, and `xray_extras.txt`.

This capture **complements** Phase 7 rather than invalidating it: it contains
the streaming `0xb7`/`0xb8`/`0xb5` path plus the **mode-2 `0xb6` full-frame
path that was absent from `usb.pcapng`**. Where Phase 7 §7.4 and Phase 8 §8.7
left the 3,840,000-byte constant unresolved, this capture supplies the
missing runtime instance for the width-1200 path.

### 9.1 Device identity and descriptors — [Observed]

Three descriptor passes occur at frames 1–22, 23–44, and 45–66.

| Field | Value | Evidence |
| --- | --- | --- |
| VID | `0x04b4` — Cypress Semiconductor Corp. | device descriptors, frames 2, 24, 46 |
| PID | `0x0042` | device descriptors, frames 2, 24, 46 |
| bcdUSB / bDeviceClass | `0x0200` / `0x00` | frames 2, 24, 46 |
| iManufacturer | `1` → `"Handy(UK)"` | string descriptor, frame 10 |
| iProduct | `2` → `"Digital Intraoral Imaging Sensor"` | string descriptor, frame 14 |
| iSerialNumber | `0` | frames 2, 24, 46 |
| Interface | 0, alt 0, class `0xff`, subclass 0, protocol 0, 1 endpoint | frames 22, 44, 66 |
| Endpoint | `0x82` — IN, bulk, `wMaxPacketSize` **512**, interval 0 | frames 22, 44, 66 |

This is the same device identity and endpoint as Phase 7; only the dynamically
assigned USB address differs.

### 9.2 Control transfers — [Observed] / [Derived]

All vendor setups use `wValue = 0`. Response counts were extracted by matching
each completion to its preceding setup.

| Request | bmRequestType | wIndex | wLength | Payload / response | Count |
| --- | --- | --- | --- | --- | --- |
| `0xb7` OUT | `0x40` | 0 | 1 | `0x00` | 1,718 |
| `0xb7` IN | `0xc0` | 0 | 1 | `0xb7` | 1,717 of 1,718 |
| `0xb8` IN | `0xc0` | **1** | 1 | `0xff` | 1,718 |
| `0xb5` OUT | `0x40` | 0 | 1 | `0x00` | 1,717 |
| `0xbe` OUT / IN | `0x40` / `0xc0` | 0 | 1 | `0x00` / echo `0xbe` | 3 pairs |
| `0xb6` OUT | `0x40` | 0 | 1 | `0x00` | 3 |
| `0xb9`, `0xc4`, `0xb1`, `0xc3`, `0xc6`, `0xbc` | `0xc0` / `0x40` | 0 | 1–36 | init sequence | 1 each / 1 pair |

The final `0xb7` IN setup at frame 40137 has no completion before the capture
ends; this accounts for the 1,717/1,718 split **[Observed]**. The `0xb8`
`wIndex = 1` and constant `0xff` response match Phase 8 §8.3: the host-side
flag is set, and any nonzero byte means sensor-ready **[Inferred]**.

A single post-enumeration initialisation sequence occurs at frames 71–86
**[Observed]**:

| Frames | Request | Response |
| --- | --- | --- |
| 71 → 72 | `0xb9` IN, len 1 | `0x02` — mode word 2 |
| 73 → 74 | `0xc4` IN, len 36 | two NUL-terminated firmware strings |
| 75 → 76 | `0xb1` IN, len 16 | 15-byte device-info record ending in an 8-digit ASCII identifier — **redacted** |
| 77 → 78 | `0xc3` IN, len 1 | `0x00` — binning mode 0 |
| 79 → 80 | `0xc6` IN, len 1 | `0x01` — pay status 1 |
| 81 → 84 | `0xbc` OUT/IN | echo `0xbc` |

`0xbe` OUT/IN pairs precede each `0xb6` at frames 10019/10021→10022,
23265/23267→23268, and 34931/34933→34934. The three `0xb6` OUT setups are at
frames 10023, 23269, and 34935; each is `wValue = 0`, `wIndex = 0`,
`wLength = 1`, data byte `0x00`, with no control echo **[Observed]**. No `0xba`,
`0xbf`, `0xc0`, or `0xc5` vendor request appears in this capture.

### 9.3 Full-frame `0xb6` transfers — [Observed] / [Derived]

Each full-frame read is bracketed by `0xbe` then `0xb6`, and each produces
exactly **949 bulk-IN completions** on endpoint `0x82`:
**948 × 4,096 + 1 × 1,880 = 3,884,888 bytes** **[Derived]**.

| # | `0xbe` OUT | `0xb6` OUT | Bulk frame range | Bulk duration | Bytes |
| --- | --- | --- | --- | --- | --- |
| 1 | 10019, t=15.672 | 10023, t=16.175 | 10026–11922 | 2.587 s | 3,884,888 |
| 2 | 23265, t=36.701 | 23269, t=37.206 | 23272–25168 | 2.587 s | 3,884,888 |
| 3 | 34931, t=55.384 | 34935, t=55.888 | 34938–36834 | 2.587 s | 3,884,888 |

The `0xbe` → `0xb6` gap is about 503 ms in each case **[Observed]**. The first
`0xb7` OUT after acquisition 1 is frame 11923 at t=19.256837, about 491 ms after
the last bulk completion at t=18.766261; this is consistent with the 500 ms
tail delay in Phase 8 §8.5 **[Derived correlation]**.

Phase 8 identifies one library-level bulk read with a 30,000 ms timeout; USBPcap
cannot expose that timeout directly **[Unknown from capture]**. The single read
appears as many URB completions on the wire; the reason for the 4,096-byte
segmentation is not established here **[Inferred]**. No timeout, stall, or
recovery sequence (`0xb7`/`0xbd`/`0xbc`/`0xb5`) was observed after any `0xb6`.

### 9.4 Full-frame payload layout and geometry — [Observed] / [Derived] / [Inferred]

Each acquisition decodes as **1,942,444 big-endian `uint16` words**. The buffer
length satisfies the width-1200 sizing formula from Phase 8 exactly:

```
3,884,888 bytes = 1,604 × 2,422 = (1,600 + 4) × 0x976
```

**[Derived]** Row stride is `0x976` = 2,422 bytes = 1,211 words.

The first row (words 0–1210) is **identical in all three acquisitions**
**[Observed]**. It contains word 0 = `0x2aaa`, then five 241-word calibration
blocks starting at offsets 1, 247, 488, 729, and 970. Each block has runs of
`0xaaaa` (64 words; the first run is 70 because of the leading `0x2aaa`), 16
zero words, `0xacac` (16), 16 zero words, `0x4711` (16), and a zero tail. This
is the same calibration-pattern family documented for the 1,212-sample
streaming preamble in Phase 7 §7.3 **[Inferred]**. All `0xaaaa`, `0xacac`, and
`0x4711` markers in the full-frame buffer occur in this first row.

Rows 1–3 are structured settling/test rows (a short ramp followed by regular
nibble patterns) and differ between acquisitions **[Observed]**. Row 4 onward
contains changing image-like samples with no calibration markers **[Observed]**.
The natural mapping is therefore **[Inferred]**:

| Row range | Meaning |
| --- | --- |
| 0 | calibration preamble |
| 1–3 | settling / test rows |
| 4–1603 | 1,600 image rows |

With width `0x4b0` = 1,200 from Phase 8, the image payload is:

```
1,600 rows × 1,200 pixels × 2 bytes = 3,840,000 bytes = 0x3a9800
```

This resolves the long-standing `0x3a9800` constant: it is the **unpadded
image payload** contained inside the larger 3,884,888-byte USB readout buffer
**[Derived/Inferred]**. The 44,888-byte difference is explained by a 22-byte
trailing pad on each of the 1,600 image rows (35,200 bytes) plus the four
leading rows (9,688 bytes). The exact semantics of the 11 trailing words per
row are **[Unknown]**; the 1,200-pixel width is inferred from the static
constant and the confirmed `0x976` stride, not from a descriptor.

The width-1402 path (`0xb02` stride, `height + 2`) was **not** observed in this
capture and remains static-only **[Unknown]**.

### 9.5 Streaming cycles in the same capture — [Observed] / [Derived]

The `0xb7`/`0xb8`/`0xb5` loop is still present and follows Phase 7 exactly:

- 1,718 `0xb7` OUT cycles, 1,718 `0xb8` IN polls (`wIndex = 1`, `0xff`), and
  1,717 `0xb5` OUT handshakes.
- **1,717 complete 22,528-byte cycles** (5 × 4,096 + 1 × 2,048 =
  11,264 BE `uint16` samples) = 38,680,576 bytes **[Derived]**.
- One final `0xb7` OUT at frame 40135 has no bulk payload before capture end,
  matching the 1,718/1,717 counts **[Observed]**.
- Total bulk traffic: **13,149 completions, 50,335,240 bytes**, with size
  histogram 11,429 × 4,096, 1,717 × 2,048, and 3 × 1,880. Of this,
  11,654,664 bytes and 2,847 completions belong to the three `0xb6` reads;
  the remainder is the streaming path **[Derived]**.

Thus `xray.pcapng` contains **both** acquisition modes: the polling/streaming
path and the mode-2 full-frame path.

### 9.6 Correlation with Phase 8 — [Observed] / [Inferred]

The static call graph is now confirmed on the wire for the full-frame branch:

1. `0xb9 → 0x02` at frame 72 sets mode word `0x10013b74 = 2`
   **[Observed + Inferred]**.
2. `Sensor_LoadRawImage` selects `0x10002580` for mode 2
   **[Inferred from Phase 8 §8.5]**.
3. `0xbe` via `sub_10001420` is issued before each read (three pairs)
   **[Observed]**.
4. `0xb6` OUT is a one-byte zero request, followed by one large logical bulk
   read **[Observed]**.
5. The returned length `(height+4)*0x976` and the width-1200 marker layout
   match Phase 8 §8.5 **[Derived]**.
6. A `0xb7` handshake follows after a ~500 ms delay **[Derived]**.

Phase 7's statement that "`0xb6` is not in the capture" remains correct for
`usb.pcapng`; it is not correct for `xray.pcapng`. Phase 8's open item 4 about
the 3,840,000-byte constant is resolved for the width-1200 full-frame path,
but not for any other mode.

### 9.7 Updated open questions

1. Exact internal effect of `0xbe` on the sensor — **[Unknown]**; placement
   before `0xb6` is now observed.
2. Exact reason for 4,096-byte URB segmentation and whether the 30,000 ms
   timeout is ever reached — **[Unknown]**.
3. Semantics of the 11 trailing words in each 1,200-pixel row and of rows
   1–3 — **[Unknown]**.
4. Width-1402 / `0xb02` full-frame path — **[Unknown]**; not captured.
5. `0xba` integration-time unit, `.PAD`/`.PAX` suffix mapping, `xray.ini`
   encoding, and the three Mode-2 acquisitions' trigger source — **[Unknown]**.
6. Whether the three re-enumerations in Phase 7 occur in other sessions —
   **[Unknown]**; this capture has only the three startup descriptor passes.

---

*End of current incremental specification. Analysis continues.*

---

## Phase 10 — Pixel unpack loop, X-ray trigger condition, and three-exposure signatures

All work in this phase was read-only with respect to the shipped binaries and
captures. No shipped executable was run and no binary or pcap was modified.
Static disassembly used local `dumpbin`; capture decoding used local `tshark`.
The active spec remained the only repository file changed.

### 10.0 Evidence sources — [Observed]

| File | SHA-256 | Use |
| --- | --- | --- |
| `C:\opencode\DS Viewer\Sensor\sensor_io.dll` | `4568da0a0a5562bf0290603d3d4058a29cb2f6d78d03db6a21afad7a3ef16295` | `sub_10002580`, `Sensor_SetImageBits`, `Sensor_GetXrayState` |
| `C:\opencode\DS Viewer\Sensor\HDR USB Series.exe` | `8935d771a3a746ddcabfb9d537c4146e4c5c956be615e347fdcc7132e2d7fa61` | X-ray polling loop and IAT calls |
| `C:\opencode\DS-Viewer\xray.pcapng` | `7c5caebca470306a8d811e87bf430ee6fcba3e7948422fd0750a5b9ffb0dfa3b` | three `0xb6` full-frame payloads |
| `C:\opencode\DS Viewer\Profiles\xray.ini` | not hashed; text profile | `[Setting]`: `TimeMode=6`, `ExposureTime=2000`, `ThresholdLevel=1500`, `ThresholdRate=95`, `Timeout=4`, `EnableOffset=1`, `EnableGain=1`, `EnablePixel=1` |

The redacted `0xb1` device identifier is not reproduced here.

### 10.1 Exact width-`0x4b0` unpack loop in `sub_10002580` — [Observed] / [Derived]

`sub_10002580` is the mode-2 full-frame unpack routine selected in Phase 8.
The width and height are the globals `[0x10013b5e]` and `[0x10013b60]`. For
the captured width `0x4b0` = 1,200, the routine sizes the raw buffer as
`(height + 4) * 0x976`, then rounds it up to a 0x400-byte boundary. It scans
the first 10 bytes in 2-byte steps for the first `0xaa` byte; the three
captures all produce marker count `eax = 1` because byte 0 is `0x2a` and byte 2
is `0xaa` **[Observed]**.

Exact relevant disassembly (address, bytes, instruction) **[Observed]**:

```asm
100026EA: 33 C0              xor         eax,eax
100026EC: 33 C9              xor         ecx,ecx
100026EE: 8B FF              mov         edi,edi
100026F0: 80 3C 39 AA        cmp         byte ptr [ecx+edi],0AAh
100026F4: 74 09              je          100026FF
100026F6: 83 C1 02           add         ecx,2
100026F9: 40                 inc         eax
100026FA: 83 F9 0A           cmp         ecx,0Ah
100026FD: 7C F1              jl          100026F0
100026FF: 33 D2              xor         edx,edx
10002701: 33 F6              xor         esi,esi
10002703: 66 3B 15 60 3B 01  cmp         dx,word ptr ds:[10013B60h]
             10
1000270A: 66 8B 15 5E 3B 01  mov         dx,word ptr ds:[10013B5Eh]
             10
10002711: 89 44 24 14        mov         dword ptr [esp+14h],eax
10002715: 0F 83 27 01 00 00  jae         10002842
1000271B: 8A 5C 24 13        mov         bl,byte ptr [esp+13h]
1000271F: 0F B7 CA           movzx       ecx,dx
10002722: 89 4C 24 18        mov         dword ptr [esp+18h],ecx
10002726: EB 08              jmp         10002730
10002728: 8D A4 24 00 00 00  lea         esp,[esp+00000000h]
             00
1000272F: 90                 nop
10002730: 33 C9              xor         ecx,ecx
10002732: 39 4C 24 18        cmp         dword ptr [esp+18h],ecx
10002736: 0F 8E F2 00 00 00  jle         1000282E
1000273C: 8D 64 24 00        lea         esp,[esp]
10002740: BD B0 04 00 00     mov         ebp,4B0h
10002745: 66 3B D5           cmp         dx,bp
10002748: 75 1E              jne         10002768
1000274A: 8D 56 03           lea         edx,[esi+3]
1000274D: 69 D2 BB 04 00 00  imul        edx,edx,4BBh
10002753: 03 C2              add         eax,edx
10002755: 8D 14 08           lea         edx,[eax+ecx]
10002758: 8A 5C 57 12        mov         bl,byte ptr [edi+edx*2+12h]
1000275C: 03 C1              add         eax,ecx
1000275E: 8A 54 47 13        mov         dl,byte ptr [edi+eax*2+13h]
10002762: 88 54 24 12        mov         byte ptr [esp+12h],dl
10002766: EB 2A              jmp         10002792
10002768: BD 7A 05 00 00     mov         ebp,57Ah
1000276D: 66 3B D5           cmp         dx,bp
10002770: 75 1C              jne         1000278E
10002772: 8D 56 01           lea         edx,[esi+1]
10002775: 69 D2 81 05 00 00  imul        edx,edx,581h
1000277B: 03 C2              add         eax,edx
1000277D: 8D 14 08           lea         edx,[eax+ecx]
10002780: 8A 5C 57 0C        mov         bl,byte ptr [edi+edx*2+0Ch]
10002784: 03 C1              add         eax,ecx
10002786: 8A 44 47 0D        mov         al,byte ptr [edi+eax*2+0Dh]
1000278A: 88 44 24 12        mov         byte ptr [esp+12h],al
1000278E: 8A 54 24 12        mov         dl,byte ptr [esp+12h]
10002792: 80 E3 7F           and         bl,7Fh
10002795: 0F B6 C3           movzx       eax,bl
10002798: C1 E0 07           shl         eax,7
1000279B: F6 C2 01           test        dl,1
1000279E: 8B F8              mov         edi,eax
100027A0: 0F B6 D2           movzx       edx,dl
100027A3: 74 2C              je          100027D1
100027A5: D1 EA              shr         edx,1
100027A7: B8 5B 37 00 00     mov         eax,375Bh
100027AC: 2B C7              sub         eax,edi
100027AE: 0F B7 3D 6C 30 01  movzx       edi,word ptr ds:[1001306Ch]
             10
100027B5: 2B C2              sub         eax,edx
100027B7: 69 C0 44 02 00 00  imul        eax,eax,244h
100027BD: 33 D2              xor         edx,edx
100027BF: F7 F7              div         eax,edi
100027C1: 8B D0              mov         edx,eax
100027C3: B8 1F 85 EB 51     mov         eax,51EB851Fh
100027C8: F7 E2              mul         eax,edx
100027CA: 8B C2              mov         eax,edx
100027CC: C1 E8 05           shr         eax,5
100027CF: EB 16              jmp         100027E7
100027D1: B8 38 35 00 00     mov         eax,3538h
100027D6: 2B C7              sub         eax,edi
100027D8: 0F B7 3D 6C 30 01  movzx       edi,word ptr ds:[1001306Ch]
             10
100027DF: D1 EA              shr         edx,1
100027E1: 2B C2              sub         eax,edx
100027E3: 33 D2              xor         edx,edx
100027E5: F7 F7              div         eax,edi
100027E7: 8B 7C 24 18        mov         edi,dword ptr [esp+18h]
100027EB: 8B 6C 24 2C        mov         ebp,dword ptr [esp+2Ch]
100027EF: 0F AF FE           imul        edi,esi
100027F2: 8B D0              mov         edx,eax
100027F4: C1 EA 08           shr         edx,8
100027F7: 03 F9              add         edi,ecx
100027F9: 88 54 7D 00        mov         byte ptr [ebp+edi*2],dl
100027FD: 0F B7 15 5E 3B 01  movzx       edx,word ptr ds:[10013B5Eh]
             10
10002804: 8B 7C 24 20        mov         edi,dword ptr [esp+20h]
10002808: 0F AF D6           imul        edx,esi
1000280B: 03 D1              add         edx,ecx
1000280D: 88 44 55 01        mov         byte ptr [ebp+edx*2+1],al
10002811: 66 8B 15 5E 3B 01  mov         dx,word ptr ds:[10013B5Eh]
             10
10002818: 0F B7 C2           movzx       eax,dx
1000281B: 41                 inc         ecx
1000281C: 89 44 24 18        mov         dword ptr [esp+18h],eax
10002820: 3B C8              cmp         ecx,eax
10002822: 8B 44 24 14        mov         eax,dword ptr [esp+14h]
10002826: 0F 8C 14 FF FF FF  jl         10002740
1000282C: EB 04              jmp         10002832
10002832: 0F B7 0D 60 3B 01  movzx       ecx,word ptr ds:[10013B60h]
             10
10002839: 46                 inc         esi
1000283A: 3B F1              cmp         esi,ecx
1000283C: 0F 8C EE FE FF FF  jl         10002730
```

Interpretation **[Derived]**:

- For width `0x4b0`, output row `y`, column `x` reads wire word index
  `marker + (y + 3) * 0x4bb + x + 9`, i.e. byte offset
  `+0x12` for the first byte and `+0x13` for the second byte.
- The first byte is masked with `0x7f` and shifted left by 7; the second byte
  contributes `second >> 1`, and its LSB selects one of two formulas.
- The `0x51eb851f` multiply followed by `>> 5` is the compiler's unsigned
  divide-by-100 sequence.
- The result is stored big-endian: high byte at `out[2*i]`, low byte at
  `out[2*i + 1]`; only the low 16 bits are written.

Equivalent C **[Derived]**:

```c
uint32_t bits = *(uint16_t *)0x1001306c;   /* 4 in the shipped DLL image / HDR process */
uint32_t marker = 0;
for (uint32_t i = 0; i < 5; ++i) {
    if (raw[2 * i] == 0xaa) break;
    ++marker;                              /* 1 for the three captures */
}

for (uint32_t y = 0; y < height; ++y) {
    for (uint32_t x = 0; x < width; ++x) {  /* width == 0x4b0 */
        uint32_t src = marker + (y + 3) * 0x4bb + x + 9;
        uint8_t b0 = raw[2 * src];         /* byte at +0x12 */
        uint8_t b1 = raw[2 * src + 1];     /* byte at +0x13 */

        uint32_t shifted = (uint32_t)(b0 & 0x7f) << 7;
        uint32_t half = b1 >> 1;
        uint32_t v;

        if (b1 & 1) {
            uint32_t num = (uint32_t)(0x375bu - shifted - half); /* 32-bit wrap */
            uint32_t scaled = (uint32_t)((uint64_t)num * 0x244u / bits);
            v = (uint32_t)(((uint64_t)scaled * 0x51eb851fULL >> 32) >> 5); /* /100 */
        } else {
            uint32_t num = (uint32_t)(0x3538u - shifted - half); /* 32-bit wrap */
            v = num / bits;
        }

        uint32_t dst = y * width + x;
        out[2 * dst]     = (uint8_t)(v >> 8);
        out[2 * dst + 1] = (uint8_t)v;     /* stored pixel = v & 0xffff */
    }
}
```

Equivalent TypeScript (exact 32-bit/BigInt semantics) **[Derived]**:

```ts
const bits = 4; // shipped default for the HDR process; see §10.2

function unpackWord(raw: Uint8Array, srcWord: number): number {
  const b0 = raw[2 * srcWord];      // +0x12
  const b1 = raw[2 * srcWord + 1];  // +0x13
  const shifted = (b0 & 0x7f) << 7;
  const half = b1 >>> 1;
  let v: number;

  if (b1 & 1) {
    const num = (0x375b - shifted - half) >>> 0;              // mod 2^32
    const scaled = Number((BigInt(num) * 0x244n) / BigInt(bits) & 0xffffffffn);
    v = Number((BigInt(scaled) * 0x51eb851fn >> 32n) >> 5n);  // /100
  } else {
    v = ((0x3538 - shifted - half) >>> 0) / bits;
  }
  return v >>> 0;
}

let marker = 0;
for (let i = 0; i < 5; i++) {
  if (raw[2 * i] === 0xaa) break;
  marker++;
}

for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) { // width === 0x4b0
    const src = marker + (y + 3) * 0x4bb + x + 9;
    const v = unpackWord(raw, src);
    const dst = y * width + x;
    out[2 * dst]     = (v >>> 8) & 0xff;
    out[2 * dst + 1] = v & 0xff;
  }
}
```

### 10.2 `Sensor_SetImageBits` and the `[0x1001306c]` divisor — [Observed] / [Derived]

Exact disassembly **[Observed]**:

```asm
10002D10: 66 83 3D 74 3B 01  cmp         word ptr ds:[10013B74h],2
             10 02
10002D18: 75 15              jne         10002D2F
10002D1A: 66 8B 44 24 04     mov         ax,word ptr [esp+4]
10002D1F: 66 85 C0           test        ax,ax
10002D22: 75 11              jne         10002D35
10002D24: B8 04 00 00 00     mov         eax,4
10002D29: 66 A3 6C 30 01 10  mov         word ptr ds:[1001306Ch],ax
10002D2F: B8 01 00 00 00     mov         eax,1
10002D34: C3                 ret
10002D35: 66 83 F8 01        cmp         ax,1
10002D39: 75 F4              jne         10002D2F
10002D3B: B9 01 00 00 00     mov         ecx,1
10002D40: 66 89 0D 6C 30 01  mov         word ptr ds:[1001306Ch],cx
             10
10002D47: 8B C1              mov         eax,ecx
10002D49: C3                 ret
```

Facts **[Observed]**:

- The shipped `.data` image at VA `0x1001306c` (file offset `0x10e6c`)
  contains `0x0004`; this is the default divisor before any call.
- In mode 2 (`[0x10013b74] == 2`), `Sensor_SetImageBits(0)` writes `4`;
  `Sensor_SetImageBits(1)` writes `1`; any other argument writes nothing.
  If the mode word is not 2, the function writes nothing. It returns `1`
  except for `Sensor_SetImageBits(1)` in mode 2, which also returns `1`.
- The byte scan of `HDR USB Series.exe` finds no `SetImageBits` string, and
  its `sensor_io.dll` import table has only these 12 entries and IAT slots:

| IAT | Ordinal/name |
| --- | --- |
| `0x463664` | `0x0b` `Sensor_GetXrayState` |
| `0x463668` | `0x06` `Sensor_GetLastError` |
| `0x46366c` | `0x09` `Sensor_GetRealTimeThreshold` |
| `0x463670` | `0x0a` `Sensor_GetThreshold` |
| `0x463674` | `0x05` `Sensor_GetImageSize` |
| `0x463678` | `0x0c` `Sensor_LoadRawImage` |
| `0x46367c` | `0x07` `Sensor_GetLastErrorText` |
| `0x463680` | `0x00` `Sensor_CloseDevice` |
| `0x463684` | `0x04` `Sensor_GetFwVersion` |
| `0x463688` | `0x0d` `Sensor_OpenDevice` |
| `0x46368c` | `0x01` `Sensor_GetBinningMode` |
| `0x463690` | `0x03` `Sensor_GetDeviceInfo` |

There is no `Sensor_SetImageBits` import and no call to ordinal `0x12`
**[Observed]**. Therefore the HDR utility passes **no argument** to
`Sensor_SetImageBits`; in that process `[0x1001306c]` remains the shipped
default **4** **[Derived]**. All processed values in §10.4 use divisor 4.

### 10.3 X-ray trigger condition — [Observed] / [Derived] / [Inferred]

#### 10.3.1 `HDR USB Series.exe` polling loop — [Observed]

The polling loop calls `Sensor_GetXrayState` and branches on its return value:

```asm
0041459A: FF 15 64 36 46 00  call        dword ptr ds:[00463664h] ; Sensor_GetXrayState
004145A0: 85 C0              test        eax,eax
004145A2: 0F 95 C0           setne       al
004145A5: 84 C0              test        al,al
004145A7: 0F 85 58 01 00 00  jne         00414705
...
00414705: 83 7E 14 00        cmp         dword ptr [esi+14h],0
00414709: 0F 85 6D 01 00 00  jne         0041487C
0041470F: 80 7E 08 00        cmp         byte ptr [esi+8],0
00414713: 0F 85 9B 00 00 00  jne         004147B4
...
004147D2: FF 15 74 36 46 00  call        dword ptr ds:[00463674h] ; Sensor_GetImageSize
...
00414802: FF 15 78 36 46 00  call        dword ptr ds:[00463678h] ; Sensor_LoadRawImage
```

The threshold getters are called only on the non-acquiring/logging branch:

```asm
00414648: FF 15 6C 36 46 00  call        dword ptr ds:[0046366Ch] ; Sensor_GetRealTimeThreshold
0041464E: 8B F8              mov         edi,eax
00414650: FF 15 70 36 46 00  call        dword ptr ds:[00463670h] ; Sensor_GetThreshold
00414656: 89 44 24 14        mov         dword ptr [esp+14h],eax
...
00414677: 68 C0 BB 46 00     push        46BBC0h ; "检测值=%ld, 阈值=%ld num=%ld" (detected value, threshold, count)
```

The second branch at `0041471A`/`00414722` repeats the same two getters for
the same log. The returned values are passed to the formatter at `00406870`;
there is no `cmp` against either value **[Observed]**. The `0x4632dc`
`GetPrivateProfileIntW` call at `00415c97` reads the `AutoNew` key from
`..\Profiles\%s` under `[Setting]`; no `ThresholdLevel` or `ThresholdRate`
string exists in `HDR USB Series.exe` **[Observed]**.

The flag at `[esi+8]` gates whether a nonzero `GetXrayState` leads to
`Sensor_LoadRawImage`; its exact UI/state meaning is **[Unknown]**.

#### 10.3.2 `sensor_io.dll` mode-2 `Sensor_GetXrayState` comparison — [Observed]

`Sensor_GetXrayState` dispatches on `[0x10013b74]`; mode 2 jumps to
`0x100021f0`. In mode 2 it samples 8 rows using the same `0x4bb` stride and
`+0x12/+0x13` byte pair, but with a `>> 2` scaling and no `[0x1001306c]`
divisor:

```asm
10002494: 80 E2 7F           and         dl,7Fh
10002497: 0F B6 C2           movzx       eax,dl
1000249A: BD 80 00 00 00     mov         ebp,80h
1000249F: 2B E8              sub         ebp,eax
100024A1: C1 E5 07           shl         ebp,7
100024A4: 8B C5              mov         eax,ebp
100024A6: 0F B6 EB           movzx       ebp,bl
100024A9: D1 ED              shr         ebp,1
100024AB: 2B C5              sub         eax,ebp
100024AD: C1 E8 02           shr         eax,2
100024B0: 3D A0 0F 00 00     cmp         eax,0FA0h
100024B5: 76 04              jbe         100024BB
100024B7: FF 44 24 1C        inc         dword ptr [esp+1Ch]
100024BB: 01 44 24 20        add         dword ptr [esp+20h],eax
...
100024DC: 83 7C 24 1C 32     cmp         dword ptr [esp+1Ch],32h
100024E1: 7E 0F              jle         100024F2
100024E3: FF D5              call        ebp        ; GetTickCount delay
100024F0: EB 6E              jmp         10002560   ; return 0
100024F2: C1 E0 04           shl         eax,4
100024F5: 8B C8              mov         ecx,eax
100024F7: 8B 44 24 20        mov         eax,dword ptr [esp+20h]
100024FB: 03 C0              add         eax,eax
100024FD: 99                 cdq
100024FE: F7 F9              idiv        eax,ecx
10002500: 8B 15 68 30 01 10  mov         edx,dword ptr ds:[10013068h]
10002506: 89 4C 24 18        mov         dword ptr [esp+18h],ecx
1000250A: 8B 0D 78 3B 01 10  mov         ecx,dword ptr ds:[10013B78h]
10002510: 03 D1              add         edx,ecx
10002512: 3B C2              cmp         eax,edx
10002514: A3 7C 3B 01 10     mov         dword ptr ds:[10013B7Ch],eax
10002519: 7E 38              jle         10002553   ; no trigger
...
1000253D: 56                 push        esi
1000253E: E8 83 24 00 00     call        100049C6
...
10002549: B8 01 00 00 00     mov         eax,1      ; trigger
```

Equivalent trigger test **[Derived]**:

```c
uint32_t bad = 0, sum = 0;
uint32_t width = *(uint16_t *)0x10013b5e;
uint32_t marker = /* 1 for xray.pcapng */;

for (uint32_t r = 0; r < 8; ++r) {
    for (uint32_t c = 0; c < width; ++c) {
        uint32_t src = marker + (r + 1) * 0x4bb + c + 9;
        uint8_t b0 = raw[2 * src], b1 = raw[2 * src + 1];
        uint32_t p = (((uint32_t)(128 - (b0 & 0x7f)) << 7) - (b1 >> 1)) >> 2;
        if (p > 0xfa0) ++bad;             /* 4000 */
        sum += p;
    }
}
uint32_t mean = (2 * sum) / (16 * width); /* == sum / (8 * width) */
*(uint32_t *)0x10013b7c = mean;           /* Sensor_GetRealTimeThreshold */
if (bad > 50) return 0;
return mean > *(uint32_t *)0x10013b78 + *(uint32_t *)0x10013068 ? 1 : 0;
```

The mode-1 path at `0x10001bdf` uses the same comparison shape
`mean > [0x10013b78] + [0x10013068]` **[Observed]**. The baseline word
`[0x10013b78]` is set by the calibration/averaging routine at `0x1000208f`
(mode 2) or `0x1000196f` (mode 1) and is what `Sensor_GetThreshold` returns;
`[0x10013b7c]` is what `Sensor_GetRealTimeThreshold` returns **[Derived]**.

#### 10.3.3 Direct answer on `1500` and `95` — [Observed] / [Inferred]

- The observed comparison is **not** `mean > 1500`, **not** a baseline drop,
  and **not** a delta/rate calculation involving 95. It is
  `mean > baseline + [0x10013068]` with a saturation guard `bad <= 50`
  **[Observed]**.
- `xray.ini` contains `ThresholdLevel=1500` and `ThresholdRate=95`, but
  `HDR USB Series.exe` does not read those keys and does not import
  `Sensor_SetThresholdLevel`; `sensor_io.dll` contains no `ThresholdRate`
  string and no immediate `0x5f`/95 comparison in this path **[Observed]**.
- The shipped DLL default for `[0x10013068]` is **20** (`0x14`), not 1500.
  Unless another process calls `Sensor_SetThresholdLevel` before the HDR
  utility opens the device, the HDR trigger margin is 20 **[Derived]**.
- Consuming `ThresholdLevel`/`ThresholdRate` through the separate
  `SnapDS.dll`/main-viewer path is plausible but was not exercised by this
  binary or capture **[Inferred / Unknown]**.

### 10.4 Three-exposure pixel signatures — [Observed] / [Derived]

Method **[Derived]**: for each `0xb6` payload, concatenate the bulk-IN
completions, decode big-endian `uint16` words, take capture rows `4..1603`,
take words `0..1199` of each row (skipping the 11 trailing pad words), and
apply the §10.1 formula with divisor `bits = 4`. Each exposure therefore has
`1600 * 1200 = 1,920,000` samples. Statistics below distinguish the full
computed 32-bit value from the 16-bit value actually stored by the two byte
stores in the assembly.

| Exposure | Bulk frames | Raw min | Raw max | Raw mean | Computed min | Computed max | Computed mean | Stored-u16 min | Stored-u16 max | Stored-u16 mean |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 10026–11922 | `0x0014` | `0xffe5` | `16722.304248` | `0x00000001` | `0x3ffffffd` | `302623.143382` | `0x0001` | `0xfffd` | `1397.739649` |
| 2 | 23272–25168 | `0x0010` | `0xffe5` | `23420.355385` | `0x00000001` | `0x3ffffffb` | `286698.584971` | `0x0001` | `0xfffb` | `563.562038` |
| 3 | 34938–36834 | `0x0005` | `0xffe6` | `22635.495459` | `0x00000002` | `0x3ffffffc` | `220274.605194` | `0x0002` | `0xfffc` | `657.222794` |

Exact integer sums are `32106824156`, `44967082340`, and `43460151282` for the
raw words, and `581036435294`, `550461283145`, and `422927241973` for the
computed 32-bit values **[Derived]**.

Requested samples **[Observed raw; Derived processed]**:

| Exposure | Location | Raw BE `uint16` words | Computed values | Stored `uint16` values |
| --- | --- | --- | --- | --- |
| 1 | row 4, cols 0–7 | `0x40e8 0x03a1 0x0e84 0x3a13 0xe84f 0xa13e 0x84fb 0x13ec` | `0x0531 0x4da3 0x0b7d 0x262a 0x04a5 0x0926 0x4ca8 0x0ad0` | same as computed |
| 1 | row 800, cols 596–603 | `0x535a 0x526e 0x52de 0x5292 0x51ba 0x514a 0x500e 0x523e` | `0x02e2 0x0300 0x02f2 0x02fb 0x0316 0x0324 0x034c 0x0306` | same as computed |
| 2 | row 4, cols 0–7 | `0xe398 0x8e63 0x398f 0xe63c 0x98f3 0x63ce 0x8f3a 0x3ce8` | `0x00db 0x45d6 0x2689 0x0086 0x3e2e 0x00d4 0x0b66 0x05b1` | same as computed |
| 2 | row 800, cols 596–603 | `0x59da 0x59e2 0x58a8 0x55a0 0x5980 0x5814 0x57ba 0x597a` | `0x0212 0x0211 0x0239 0x029a 0x021e 0x024b 0x0256 0x021e` | same as computed |
| 3 | row 4, cols 0–7 | `0xbc58 0xf163 0xc58d 0x1635 0x58d4 0x6352 0x8d48 0x3522` | `0x05c3 0xa3d51a 0x1dd8 0x402b 0x0233 0x00e3 0x0ba5 0x06a9` | `0x05c3 0xd51a 0x1dd8 0x402b 0x0233 0x00e3 0x0ba5 0x06a9` |
| 3 | row 800, cols 596–603 | `0x579e 0x57c0 0x5720 0x5782 0x5646 0x5786 0x55a0 0x5838` | `0x025a 0x0256 0x026a 0x025d 0x0285 0x025d 0x029a 0x0247` | same as computed |

Alignment note **[Derived; refines Phase 9 §9.4 inference]**: the wire rows
requested above are `4..1603`, but the actual consumer loop reads output row
`y` from wire row `y + 3`, column 10 (`marker = 1`, plus the `+9` word offset),
i.e. wire rows `3..1602`. Applying the consumer's formula to wire rows
`4..1603` therefore includes bytes the DLL would not use as row starts and
produces 32-bit wrap artifacts such as `0xa3d51a` above. For comparison, the
DLL-mapped processed statistics are:

| Exposure | DLL-mapped min | DLL-mapped max | DLL-mapped mean |
| --- | --- | --- | --- |
| 1 | `0x00c8` | `0x0c1d` | `1329.884139` |
| 2 | `0x00d6` | `0x0734` | `485.258195` |
| 3 | `0x0082` | `0x08c4` | `583.387802` |

This makes wire rows `3..1602` the consumer's effective image-row range
**[Inferred]**, while the requested row `4..1603` values above remain the
literal wire-row extraction specified for this phase **[Observed raw data]**.

### 10.5 Updated open questions

1. Which host component, if any, writes `ThresholdLevel=1500` and
   `ThresholdRate=95` into this device path; the HDR utility does not
   **[Unknown]**.
2. Exact meaning of the `[esi+8]` flag that gates `Sensor_LoadRawImage`
   **[Unknown]**.
3. Exact semantics of the 11 trailing wire words and of the leading/trailing
   wire rows outside the DLL's `3..1602` range **[Unknown]**.
4. Width-1402 / `0xb02` full-frame path remains uncaptured **[Unknown]**.
5. Internal effect of `0xbe` on the sensor remains **[Unknown]**; its placement
   before `0xb6` is still the observed correlation.

---

## Phase 11 — `Sensor0.raw` fingerprint, image pairing, and write chain

All Phase 11 work was read-only with respect to the shipped trees. No shipped
binary was executed, and no binary, `.pcapng`, `.raw`, `.jpg`, `.del`, or `.db`
was modified. JPEG/database inspection used a temporary DB copy and temporary
outputs under `%TEMP%\opencode`. The only repository file changed is this spec.

### 11.1 Locate and fingerprint — [Observed] / [Derived]

Two byte-identical `Sensor0.raw` files exist **[Observed]**:

| Exact path | Size | SHA-256 | mtime local | mtime UTC |
| --- | ---: | --- | --- | --- |
| `C:\opencode\DS Viewer\Temp\Sensor0.raw` | `3,840,000` | `b60b6327c3831000f3f3e1623c5d2cfbee002b5e08e1b458e90919dd0ece0a5a` | `2026-11-03T17:17:54.4650541-06:00` | `2026-11-03T23:17:54.4650541Z` |
| `C:\opencode\DS-Viewer\Sensor0.raw` | `3,840,000` | `b60b6327c3831000f3f3e1623c5d2cfbee002b5e08e1b458e90919dd0ece0a5a` | `2026-11-03T17:17:54.4650541-06:00` | `2026-11-03T23:17:54.4650541Z` |

No other `Sensor0.raw` was found in either root **[Observed]**.

First 128 bytes begin `00 4a 00 4c 00 4c 00 55 00 4f 00 4c ...`; neither byte
order contains `0x2aaa`, `0xaaaa`, `0xacac`, or `0x4711` in that header, and no
`0xaa` byte occurs there **[Observed]**.

Fingerprint result **[Derived]**:

- `1200 × 1600 × 2 = 3,840,000` — exact match to option **(A)**, the
  post-unpack 1200×1600 big-endian `uint16` output described in §2.5.
- `1604 × 0x976 = 3,884,888` — not the file size; option **(B)** is excluded.
- `size mod 0x400 = 0`; `size mod 0x976 = 1130` (`0x476`). No wire-buffer
  padding or stride signature is present.
- Option **(C)**, width `0x57a`/1402 with stride `0xb02`, is also excluded by
  the exact size and header evidence.

Therefore `Sensor0.raw` is a finished 1200×1600 portrait, 16-bit big-endian
pixel buffer, consistent with the §2.5 `Sensor8.raw` format **[Derived]**.
The workspace-root copy is inferred to be a duplicate/copy of the
`Temp\Sensor0.raw` writer output **[Inferred]**.

### 11.2 Cross-match against the three `xray.pcapng` exposures — [Observed] / [Derived]

The pcap SHA-256 was rechecked as
`7c5caebca470306a8d811e87bf430ee6fcba3e7948422fd0750a5b9ffb0dfa3b` **[Observed]**.
Read-only `tshark` extraction again produced 949 bulk-IN completions and
`3,884,888` payload bytes for each of frame ranges `10026-11922`,
`23272-25168`, and `34938-36834` **[Observed]**.

Each exposure was unpacked with the exact §10.1 function
(`bits = 4`, `marker = 1`, wire rows `3..1602`, word offset `10`) **[Derived]**.
The exposure means match the DLL-mapped means in §10.4: `1329.8841390625`,
`485.2581953125`, and `583.3878015625` **[Derived]**.

Comparison of `Sensor0.raw` as 1200×1600 BE `uint16` against the three unpacked
exposures **[Derived]**:

| Exposure | Frames | Exact byte matches | Byte match % | Exact sample matches | Pearson, all samples | Pearson, 12-bit mask | Mean abs diff |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | `10026-11922` | `170,866 / 3,840,000` | `4.449635416666666%` | `496 / 1,920,000` | `-0.609084759478392` | `-0.609084759478392` | `1015.6265828125` |
| 2 | `23272-25168` | `229,575 / 3,840,000` | `5.978515625%` | `770 / 1,920,000` | `-0.3601997586939139` | `-0.3601997586939139` | `401.1077630208333` |
| 3 | `34938-36834` | `211,942 / 3,840,000` | `5.519322916666667%` | `667 / 1,920,000` | `-0.516094294334271` | `-0.516094294334271` | `490.22732447916667` |

All `1,920,000` samples in `Sensor0.raw` and in each unpacked exposure are
`<= 0x0fff`, so the 12-bit mask is non-restrictive and the two Pearson columns
are identical **[Derived]**. Exposure-to-exposure Pearson correlations are
`+0.6395593842424753` (1 vs 2), `+0.6969017307768858` (1 vs 3), and
`+0.8102572198628977` (2 vs 3) **[Derived]**.

`Sensor0.raw` is not an exact byte match to any of the three exposures and
correlates negatively with all three **[Derived]**. It therefore does not share
a simple additive/static dark-offset structure with those frames **[Inferred]**;
the negative correlations are more consistent with a different acquisition and
/inverted brightness representation than with the same raw frame **[Inferred]**.

### 11.3 JPEG and `HData.db` pairing — [Observed] / [Derived]

Search scope `C:\opencode\DS Viewer\Images\**` contained `2,231` `.jpg` files
and `192` `.del` files; `2,338` candidates decoded as 1200×1600 grayscale
(`2,146` `.jpg` + `192` `.del`) **[Observed]**. The method used a deterministic
16×16 sampled grid plus six fixed pixels `(100,100)`, `(1100,100)`,
`(100,1500)`, `(1100,1500)`, `(600,800)`, `(600,200)`, ranking candidates by
most-negative Pearson and Spearman correlation because §2.5 established a
monotonically decreasing raw→JPEG transfer curve **[Derived]**.

Sanity check **[Observed]**: `C:\opencode\DS-Viewer\fixtures\raw\Sensor8.raw`
uniquely ranked `C:\opencode\DS Viewer\Images\243\352\243-352-2885.jpg`
(sampled Pearson `-0.981079`, sampled Spearman `-0.948317`, next-best sampled
Pearson `-0.856113`; full-image Pearson `-0.978263258882917`). Its six-pixel
JPEG signature `[206, 12, 154, 173, 140, 132]` occurred exactly once, matching
the known §2.5 fixture.

`Sensor0.raw` has a unique JPEG match **[Derived]**:

| Field | Value |
| --- | --- |
| JPEG | `C:\opencode\DS Viewer\Images\242\350\242-350-2877.jpg` |
| Sampled Pearson | `-0.981928` |
| Sampled Spearman | `-0.976289` |
| Next-best sampled Pearson | `-0.874594` |
| Full-image Pearson | `-0.9798853545364742` |
| Sensor0 six-pixel signature | `[80, 141, 825, 730, 1105, 131]` |
| JPEG six-pixel signature | `[246, 230, 102, 110, 93, 234]` |
| Signature occurrence count | `1` among the `2,338` decoded candidates |

[Observed] The signature occurrence was independently reconfirmed as exactly
one, and the matched path above.

A read-only temp copy was made at
`C:\Users\Leonardo Reyes\AppData\Local\Temp\opencode\HData_phase11.db`; its
SHA-256 matched the original `C:\opencode\DS Viewer\Data\HData.db`
(`03eb0c9f205206ec67b0bbfc11abd57d61c8b20bf7cb39e49384fd318102d04a`)
**[Observed]**. Python `sqlite3` URI `mode=ro` query returned **[Observed]**:

| Field | Value |
| --- | --- |
| `ImageID` | `2877` |
| `StudyID` | `350` |
| `PatientID` | `242` |
| `AcquireMode` | `1` |
| `ImageDate` | `2026-11-03 17:17:55` |
| `IModifyDate` | `None` |

There is no separate `ImageTime` column in the queried schema **[Observed]**.
The mtime of `Sensor0.raw` (`2026-11-03 17:17:54`) is one second before this
`ImageDate`, consistent with the raw being the capture buffer for that image
**[Inferred]**.

### 11.4 `Sensor%d.raw` write/consume chain — [Observed] / [Derived] / [Inferred]

Target binary is `C:\opencode\DS Viewer\Sensor\HDR USB Series.exe`, SHA-256
`8935d771a3a746ddcabfb9d537c4146e4c5c956be615e347fdcc7132e2d7fa61`
**[Observed]**. PE VA→file mapping used `.rdata` VA `0x00463000` → file offset
`0x61a00` **[Derived]**.

Exact literals **[Observed]**:

| VA | File offset | Literal |
| --- | ---: | --- |
| `0x0046af5c` | `0x6995c` | `L"%s\\%s\\%s%d%s"` |
| `0x0046afac` | `0x699ac` | `L"%s%d%s"` |
| `0x0046af40` | `0x69940` | `L"Sensor"` |
| `0x0046af34` | `0x69934` | `L".raw"` |
| `0x0046af50` | `0x69950` | `L"Temp"` |

The full format expands to `<base>\Temp\Sensor<index>.raw` **[Derived]**.
Xrefs to `0x0046af5c` are `0x0040e391`, `0x0040f2e5`, `0x0040f37d`,
`0x0040f516`, `0x0040f671`, and `0x0041072e` **[Observed]**. The first pair
formats a name and calls `PathFileExistsW`/`ShellExecuteW`; the middle four
pairs format names and call `0x00413f90` followed by `0x00410fc0`, i.e. load
/display paths **[Derived]**. Only `0x0041072e` leads to a writer **[Observed]**.

Writer call site **[Observed]**:

```asm
00410712: 68 34 AF 46 00     push        46AF34h        ; ".raw"
00410717: 56                 push        esi            ; index
00410718: 68 40 AF 46 00     push        46AF40h        ; "Sensor"
00410724: 68 50 AF 46 00     push        46AF50h        ; "Temp"
0041072E: 68 5C AF 46 00     push        46AF5Ch        ; "%s\\%s\\%s%d%s"
00410734: E8 37 61 FF FF     call        00406870       ; format string
00410764: 8B 5D 08           mov         ebx,dword ptr [ebp+8]
00410768: 8D 8B D0 01 00 00  lea         ecx,[ebx+000001D0h]
0041076E: E8 4D 48 00 00     call        00414FC0       ; write Sensor%d.raw
00410779: 89 B3 14 02 00 00  mov         dword ptr [ebx+00000214h],esi
0041077F: E8 7C AF 00 00     call        0041B700       ; persist INDEX
```

A direct `E8 rel32` scan found exactly one caller of `0x00414fc0`:
`0x0041076e` **[Observed]**.

Acquisition routine `0x00414550` **[Observed]**:

```asm
004147D2: FF 15 74 36 46 00  call        dword ptr ds:[00463674h] ; Sensor_GetImageSize
004147E7: 89 46 30           mov         dword ptr [esi+30h],eax  ; allocate buffer
00414802: FF 15 78 36 46 00  call        dword ptr ds:[00463678h] ; Sensor_LoadRawImage
0041483A: 8B 46 30           mov         eax,dword ptr [esi+30h]
00414843: 66 0F B6 50 01     movzx       dx,byte ptr [eax+1]
00414848: 66 8B 38           mov         di,word ptr [eax]
0041484B: 66 C1 E7 08        shl         di,8
0041484F: 66 0B D7           or          dx,di
00414852: 66 89 10           mov         word ptr [eax],dx
00414855: 83 C0 02           add         eax,2
0041485B: 75 E6              jne         00414843
0041485D: E8 4E 00 00 00     call        004148B0              ; Scilib correction
00414864: E8 17 04 00 00     call        00414C80
00414869: E8 C2 04 00 00     call        00414D30
0041486E: C7 46 1C 04 00 00  mov         dword ptr [esi+1Ch],4
```

Correction routine `0x004148b0` **[Observed]**:

```asm
004148DC: 83 7E 18 00        cmp         dword ptr [esi+18h],0
004148E0: 0F 84 77 03 00 00  je          00414C5D          ; skip if gate clear
00414922: 66 83 7E 26 02     cmp         word ptr [esi+26h],2
00414927: 0F 85 28 02 00 00  jne         00414B55          ; offset/gain only mode 2
00414A0A: 8B 56 30           mov         edx,dword ptr [esi+30h]
00414A11: FF 15 A0 33 46 00  call        dword ptr ds:[004633A0h] ; _ScOffsetCorrection@16
00414AEC: 8B 56 30           mov         edx,dword ptr [esi+30h]
00414AF5: FF 15 A4 33 46 00  call        dword ptr ds:[004633A4h] ; _ScGainCorrection@20
00414C20: 8B 56 30           mov         edx,dword ptr [esi+30h]
00414C27: FF 15 AC 33 46 00  call        dword ptr ds:[004633ACh] ; _ScPixelCorrection@24
```

All three Scilib imports resolve to `Scilib21.dll` in the HDR import table
**[Observed]**: `_ScOffsetCorrection@16` (ordinal 6), `_ScGainCorrection@20`
(ordinal 4), and `_ScPixelCorrection@24` (ordinal 7). Two `Scilib21.dll` files
exist in the shipped tree: `C:\opencode\DS Viewer\Sensor\Scilib21.dll` and
`C:\opencode\DS Viewer\Scanner\Scilib21.dll` **[Observed]**.

Writer `0x00414fc0` **[Observed]** serializes `[state+0x30]` byte-swapped into
big-endian words:

```asm
00414FE7: 8B F9              mov         edi,ecx            ; state object
00414FEB: 39 6F 30           cmp         dword ptr [edi+30h],ebp
00415005: 68 01 90 00 00     push        9001h
00415016: E8 71 EE 01 00     call        00433E8C           ; open/create
00415040: 0F B7 77 22        movzx       esi,word ptr [edi+22h] ; height
00415044: 0F B7 57 20        movzx       edx,word ptr [edi+20h] ; width
00415048: 8B 7F 30           mov         edi,dword ptr [edi+30h] ; buffer
0041504B: 0F AF F2           imul        esi,edx            ; word count
00415052: 66 0F B6 47 01     movzx       ax,byte ptr [edi+1]
00415057: 66 8B 0F           mov         cx,word ptr [edi]
0041505E: 66 C1 E1 08        shl         cx,8
00415062: 66 0B C1           or          ax,cx
00415085: 8B 4C 24 54        mov         ecx,dword ptr [esp+54h]
00415089: 66 89 19           mov         word ptr [ecx],bx
0041508C: 83 44 24 54 02     add         dword ptr [esp+54h],2
00415095: 3B EE              cmp         ebp,esi
00415097: 7C B9              jl          00415052
```

Therefore `Temp\Sensor%d.raw` is written **after**
`Sensor_LoadRawImage`, after the in-memory byte swap, and after the conditional
`0x004148b0` Scilib correction routine has run on the same `[state+0x30]`
buffer **[Derived]**. It is not the pre-correction wire or unpack buffer
**[Derived]**. The byte-level differences from the three `xray.pcapng`
exposures are consistent with that conclusion, but do not isolate how much of
each correction changed this particular file **[Inferred]**. The
`[esi+0x18]` gate is plausibly the combined correction enable flag and
`[esi+0x26]==2` the X-ray mode selector, given `EnableOffset=1`,
`EnableGain=1`, `EnablePixel=1`, and `TimeMode=6` in `xray.ini` **[Inferred]**.

Index behavior **[Observed]**:

```asm
004106BD: 68 70 B5 46 00     push        46B570h          ; "-1"
004106C2: B9 28 AF 46 00     mov         ecx,46AF28h      ; "INDEX"
004106C7: E8 E4 AE 00 00     call        0041B5B0         ; GetPrivateProfileIntW
004106CC: 40                 inc         eax
004106CD: 99                 cdq
004106CE: B9 0A 00 00 00     mov         ecx,0Ah
004106D3: F7 F9              idiv        eax,ecx
004106D8: 8B F2              mov         esi,edx          ; 0..9
```

[Derived] Acquisition writes cycle `Sensor0.raw` … `Sensor9.raw` and wrap to
`Sensor0.raw`; `Sensor8.raw` is simply index 8 from an earlier capture, while
index 0 is overwritten whenever `INDEX + 1 mod 10 == 0`. UI navigation clamps
at 0 and 9; acquisition increments modulo 10 **[Derived]**. The local counter
`ebx` in `0x00414550` goes to the threshold log format at `0x46BBC0h` and is
not the filename index **[Observed]**.

[Unknown] The outer event that invokes handler `0x004107f0` was not proven by a
direct-call scan; it is likely message-map/vtable driven **[Inferred]**. This
does not affect the ordering result above.

### 11.5 Statistics and exact hex samples — [Derived]

All `1,920,000` big-endian `uint16` words in `Sensor0.raw` were decoded as a
1200×1600 portrait image **[Derived]**:

| Statistic | Decimal | Hex |
| --- | ---: | --- |
| Count | `1,920,000` | — |
| Min | `38` | `0x0026` |
| Max | `1803` | `0x070b` |
| Mean | `586.9062302083333` | — |
| Median | `647` | `0x0287` |
| Exact integer sum | `1,126,859,962` | — |

The middle pair after sorting (indices `959,999` and `960,000`) are both `647`
**[Derived]**. No separate un-unpacked derivation applies because the file is
option **(A)**, not a wire buffer **[Derived]**.

Exact samples **[Derived]** (word index `row * 1200 + col`):

| Location | Hex BE `uint16` words |
| --- | --- |
| Row 0, cols 0–7 | `0x004a 0x004c 0x004c 0x0055 0x004f 0x004c 0x004d 0x004f` |
| Row 4, cols 0–7 | `0x003d 0x003b 0x003e 0x0044 0x0055 0x0048 0x003c 0x003d` |
| Row 800, cols 596–603 | `0x0430 0x043b 0x0411 0x047a 0x0451 0x0464 0x0424 0x043c` |

These differ from the §10.4 literal wire-row samples and from all three
DLL-mapped exposure outputs, reinforcing that `Sensor0.raw` is a distinct
capture **[Derived]**.

### 11.6 Updated open questions

Resolved by Phase 11 **[Derived]**:

- `Sensor0.raw` fingerprint: option **(A)**, 1200×1600 BE `uint16`,
  `3,840,000` bytes.
- `Sensor0.raw` paired uniquely to JPEG `242-350-2877.jpg` / `ImageID=2877`.
- The writer path and ordering: post-load, post-byte-swap,
  post-conditional-Scilib-correction.
- Filename index source and wrap behavior: `INDEX + 1 mod 10`.

Still open **[Unknown]**:

1. Which host component writes `ThresholdLevel=1500` and `ThresholdRate=95`
   into this device path; the HDR utility does not.
2. Exact meaning of the `[esi+8]` flag that gates `Sensor_LoadRawImage`.
3. Exact semantics of the 11 trailing wire words and of the leading/trailing
   wire rows outside the DLL's `3..1602` range.
4. Width-1402 / `0xb02` full-frame path remains uncaptured.
5. Internal effect of `0xbe` on the sensor.
6. Exact numeric mapping of `AcquireMode` values.
7. Exact vendor raw→JPEG formula and the residual variance noted in §2.5.
8. Which specific Scilib corrections were active for `Sensor0.raw` and their
   quantitative contribution, because no pre-correction buffer from the same
   capture is available.
9. The outer UI/event source that invokes post-acquisition handler
   `0x004107f0`.

---

## Phase 12 — `Scilib21.dll` correction math and post-correction image path

All Phase 12 work was read-only with respect to the shipped trees. No shipped
binary was executed and no binary, `.pcapng`, `.raw`, `.jpg`, `.del`, `.ini`,
or `.db` was modified. REA MCP was unavailable **[Observed]**; static evidence
was obtained with local `dumpbin.exe`, Python PE/byte parsing, and read-only
.NET image decoding. Temporary outputs stayed under `%TEMP%\opencode`. The only
repository file changed is this spec **[Observed]**. The redacted `0xb1`
device identifier is not reproduced below **[Observed]**.

### 12.1 DLL identity, exports, and parameter signatures — [Observed] / [Derived]

Hash identity **[Observed]**:

| File | SHA-256 |
| --- | --- |
| `C:\opencode\DS Viewer\Sensor\Scilib21.dll` | `ba839695586002a5b61195bf98e2b30df8b58fdf152c8ed1e48025eaaa8a69dc` |
| `C:\opencode\DS Viewer\Scanner\Scilib21.dll` | `ba839695586002a5b61195bf98e2b30df8b58fdf152c8ed1e48025eaaa8a69dc` |
| `C:\opencode\DS Viewer\Sensor\HDR USB Series.exe` | `8935d771a3a746ddcabfb9d537c4146e4c5c956be615e347fdcc7132e2d7fa61` |

The two `Scilib21.dll` files are byte-identical **[Derived]**. The DLL is PE32
x86, image base `0x10000000`, `.text` RVA `0x1000`, timestamp `0x4dae100e`
**[Observed]**.

Relevant exports **[Observed]**:

| Ordinal | RVA | VA | Name | Stdcall cleanup |
| ---: | ---: | ---: | --- | --- |
| 4 | `0x2620` | `0x10002620` | `_ScFixPixel@28` | `ret 1Ch` |
| 5 | `0x2510` | `0x10002510` | `_ScGainCorrection@20` | `ret 14h` |
| 7 | `0x24d0` | `0x100024d0` | `_ScOffsetCorrection@16` | `ret 10h` |
| 8 | `0x3220` | `0x10003220` | `_ScPixelCorrection@24` | `ret 18h` |
| 10 | `0x36a0` | `0x100036a0` | `_ScReadPixMap@12` | `ret 0Ch` |

The `ret imm16` values give the argument counts **[Derived]**. Cross-checking
against the four HDR import-call sites gives **[Derived]**:

```c
int  ScOffsetCorrection (WORD *dst, WORD *offset, int w, int h);              // ret 10h
int  ScGainCorrection   (WORD *dst, WORD *gain, int w, int h, short seed);    // ret 14h
int  ScReadPixMap       (const char *path, void *buf, int *count);            // ret 0Ch
int  ScPixelCorrection  (WORD *img, int w, int h, REC *recs, WORD count,
                         WORD mode);                                          // ret 18h
void ScFixPixel         (WORD *img, int w, int h, int x, int y, int mode,
                         BYTE flags);                                         // ret 1Ch
```

`REC` is a 14-byte defect record **[Derived]**.

### 12.2 Scilib21 correction arithmetic — [Derived]

#### 12.2.1 `_ScOffsetCorrection@16` at `0x100024d0` — [Derived]

The routine computes `n = w * h` and returns `1` when `n <= 0`. Otherwise it
loops `n` times with 16-bit words:

```c
dst[i] = (WORD)(dst[i] - offset[i]);   // [eax] minus [ecx], both +2 per step
```

No float, scaling divisor, or clamp is present; success returns `0`
**[Derived]**. Key instructions are `imul` at `0x100024d4`, `sub word ptr`
at `0x100024f3`, and `ret 10h` at `0x10002504` **[Observed]**.

#### 12.2.2 `_ScGainCorrection@20` at `0x10002510` — [Derived]

The routine computes `n = w * h`, returns `1` when `n <= 0`, and forms the
mean gain with signed 16-bit inputs:

```c
seed_sum = (seed > 0 ? seed : 0);
mean = (seed_sum + Σ int16(gain[i])) / n;   // fidiv at 0x100025BE divides by n
for (i = 0; i < n; i++) {
    if (gain[i] == 0) dst[i] = 0;
    else dst[i] = (WORD)_ftol((double)(int16)dst[i] * mean / (double)(WORD)gain[i]);
}
```

`_ftol` at `0x10004420` uses `cvttsd2si`, i.e. truncation toward zero
**[Observed]**. HDR passes `seed = 0` at `0x00414af5`, so the actual mean is
`Σ gain / n` **[Observed]**. There is no clamp and no `2048` or `1024`
divisor in this routine **[Derived]**; the only divisors are `n` and each
per-pixel gain value **[Derived]**.

#### 12.2.3 `_ScReadPixMap@12` at `0x100036a0` — [Derived]

The routine calls `CreateFileA`, `GetFileSize`, `ReadFile`, and `CloseHandle`
through its IAT **[Observed]**. It requires `1 <= size <= 0x19000` (102,400)
and otherwise returns `7`; it zeroes a `0x19000`-byte buffer, reads exactly
`size` bytes, compares a 23-byte header, scans for a 6-byte separator, and
decodes at most `0x2710` (10,000) decimal fields with `strtol`-style parsing
**[Derived]**. Record stride is `0x0E` (14 bytes) with tag at `+0`, five
WORD fields at `+2,+4,+6,+8,+0xA`, and a byte at `+0xC` **[Observed]**.
Accepted tags are `0x43 'C'`, `0x50 'P'`, and `0x52 'R'`; parse failure
returns `8`, and success calls `_ScCalcPixMapMask@8` and writes `*count`
**[Derived]**. Header/separator bytes are intentionally not reproduced
**[Observed]**.

#### 12.2.4 `_ScPixelCorrection@24` at `0x10003220` — [Derived]

Validation is `n = w*h > 0`, `mode <= 2`; `count == 0` returns `0`
**[Derived]**. Records are stepped by `0x0E` **[Observed]**.

- `'R'` records describe a horizontal run: `x0 = WORD(rec+2)-1`,
  `x1 = WORD(rec+4)-1` clamped to `[0,w-1]`, `y = WORD(rec+6)-1`,
  flags from `WORD(rec+8)`, side byte at `rec+0xA`; edge bits `0xC1` at
  `y=0` and `0x1C` at `y=h-1` are set before fixing columns `0,1,2`,
  `w-1,w-2,w-3`, and `x0..x1` **[Derived]**.
- `'C'` records are the transpose: row run from `WORD(rec+6)-1`, with edge
  bits on `x=0` and `x=w-1` and rows `0,1,2`, `h-1,h-2,h-3` then the run
  **[Derived]**.
- `'P'` records are one pixel: `x = WORD(rec+2)-1`,
  `y = WORD(rec+6)-1`, flags from `WORD(rec+8)` **[Derived]**.
- The outer `mode` is passed as the `ScFixPixel` mode **[Derived]**. HDR
  pushes `2` at `0x00414c35` immediately before the call at `0x00414c27`
  **[Observed]**.

#### 12.2.5 `_ScFixPixel@28` defect interpolation kernel — [Derived]

Bounds are `0 <= x < w`, `0 <= y < h`, and `mode <= 4`; out-of-range calls
make no write **[Derived]**. Flag bits mark an *unavailable* neighbor
**[Derived]**.

| Bit | Neighbor | Bit | Neighbor |
| ---: | --- | ---: | --- |
| `0x01` | NW | `0x10` | SE |
| `0x02` | W | `0x20` | E |
| `0x04` | SW | `0x40` | NE |
| `0x08` | S | `0x80` | N |

Mode formulas **[Derived]** (`trunc` is integer `idiv` truncation toward
zero; dispatch table at `0x10002c18`, mode entries at
`0x10002685`, `0x100026e4`, `0x10002737`, `0x1000297c`, `0x10002b2f`
**[Observed]**):

| Mode | Kernel | Divisor |
| ---: | --- | --- |
| 0 | Mean of available signed 8-neighbors; `count=0 -> 0` | `count` |
| 1 | `L = (f&0x02)?img[y,x-2]:2*img[y,x-1]`; `R = (f&0x20)?img[y,x+2]:2*img[y,x+1]` | `(f&0x02?1:2)+(f&0x20?1:2)` = 2–4 |
| 2 | Vertical transpose of mode 1 using bits `0x80` and `0x08` | 2–4 |
| 3 | Choose `k in {0,1,2}` minimizing `Σr=0..2 (img[(y-lx-1+k*lx+r)w+x-lx] - img[(y+ly-1-k*ly+r)w+x+ly])²`; then `trunc((img[(y+k*lx)w+x-lx]*(3-lx) + img[(y-k*ly)w+x+ly]*(3-ly)))` | `6-lx-ly` = 2–4 |
| 4 | Transpose of mode 3 with `lx=1/2` from `f&0xC1`, `ly=1/2` from `f&0x1C`; cost over `c=-1..1`, outputs from vertically offset samples | `6-lx-ly` = 2–4 |

For mode 3, `lx=1` when `(f&0x07)==0` else `2`, and `ly=1` when
`(f&0x70)==0` else `2` **[Derived]**. Every mode stores a 16-bit word via
`mov word ptr [...]` **[Observed]**. No Scilib routine clamps the result to
`[0,4095]` **[Derived]**.

### 12.3 Calibration files actually referenced by the HDR path — [Observed] / [Derived] / [Inferred] / [Unknown]

`Profiles\handy.ini` contains `[X_Ray_PreTreatment]` with
`CF_PATH=C:\DS Viewer\Calibration file`, `AutoInstall=1`, `X_Ray_M=2048`,
and `INDEX=8` **[Observed]**.

UTF-16 format strings in `HDR USB Series.exe` **[Observed]**:

| VA | String | Use in `0x004148b0` |
| --- | --- | --- |
| `0x46979c` | `%s\%s_Offset Image` | formatted at `0x0041496e` |
| `0x4697ec` | `%s\%s_Gain Image` | formatted at `0x00414a5c` |
| `0x469700` | `%s\%s_Pixel Map` | formatted at `0x00414b96` |

The `/`-separated siblings at `0x469684`, `0x4697c4`, and `0x469810` are
referenced by other routines, not by `0x004148b0` **[Observed]**. The
routine's imports resolve to `_ScOffsetCorrection@16`,
`_ScGainCorrection@20`, `_ScReadPixMap@12`, and `_ScPixelCorrection@24` from
`Scilib21.dll` **[Observed]**. Call sites are `0x00414a11`, `0x00414af5`,
`0x00414bec`, and `0x00414c27` **[Observed]**.

[Derived] The two `%s` arguments are a CF_PATH-derived directory and a
redacted per-device filename prefix. [Unknown] Their exact runtime values
cannot be proven statically.

Resolved files exist in `C:\DS Viewer\Calibration file`,
`C:\opencode\DS Viewer\Calibration file`, and `C:\opencode\DS Viewer\Sensor`
with a `<redacted 8-digit prefix>` and identical hashes **[Observed]**:

| Suffix | Size | SHA-256 |
| --- | ---: | --- |
| `_Offset Image` | `3,840,000` | `1e05268fa6de72162d5504599be7826d91e989011520d8b84acd21e7306d1f4b` |
| `_Gain Image` | `3,840,000` | `555c0935d092a14827bcb2f0f3e4697ef62cd53f686817f3f007d864616271d3` |
| `_Pixel Map` | `30,145` | `b1258979a0dd86e254390857b02dbe32471a8dfd17c77749d96a83e638c14f3c` |

The two 3,840,000-byte sizes equal `1200*1600*2` **[Derived]**. Whether
these files were active for `Sensor0.raw`, and the quantitative contribution
of each correction to that file, remain **[Unknown]** because no
pre-correction buffer from the same capture is available **[Observed]**.

### 12.4 Post-correction clamp, auto-windowing, and gamma — [Observed] / [Derived] / [Inferred]

State field `+0x04` is set to `12` in constructor `0x00413e00` **[Observed]**.

Routine `0x00414c80` signed-clamps the 16-bit buffer to
`[0, 2^abs(+0x04)-1]` **[Derived]**; with `+0x04 = 12` the bounds are
`[0,4095]` **[Derived]**. Negative words are zeroed at `0x00414cae`, and
the upper bound uses a computed power and `_ftol` at `0x00414d13`
**[Observed]**.

Routine `0x00414d30` builds a `4096`-bin histogram of the clamped buffer
**[Derived]**. It uses constants `0.0020000000949949026` at `0x46c6d8` and
`0.9979999999050051` at `0x46c6d0` **[Observed]**. Loop semantics give:

```c
F34 = first bin k where cumulative_from_bin_0 > 0.002*N;  // [esi+0x34]
F38 = bin k-1 where cumulative_from_top >= 0.002*N;       // [esi+0x38]
```

**[Derived]**. The equality/off-by-one behavior follows from
`test ah,41h / jnp` at `0x00414f2f` and `test ah,5 / jnp` at `0x00414f9b`
**[Observed]**.

Routine `0x004152f0` converts the window to 8-bit **[Derived]**:

```c
scale = 255.0 / (double)(F34 - F38);              // 0x0041532C..0x00415344
v = (double)(pixel - F38) * scale;                // 0x00415375..0x00415385
v = clamp(v, 0.0, 255.0);                         // 0x00415387..0x004153A1
out8 = trunc(v);                                  // 0x004153BF fistp
```

The x87 control word is forced with `or eax,0C00h` at `0x004153af`, so
`fistp` truncates toward zero rather than rounding **[Observed]**. Because
`F34 < F38`, the window is inverted: high raw values map dark
**[Derived]**. This inversion is consistent with radiographic display
polarity **[Inferred]**.

Gamma is handled separately, not inside `0x00414c80`/`0x00414d30`
**[Observed]**. `0x00411720` parses `X_Ray_Gamma` with default `"1.0"` at
`0x0041181f`; when the value is not `1.0`, it calls `0x00418360`
**[Observed]**. That routine accepts gamma in `(0.1,3.0)` using constants
at `0x46c6b8` and `0x46c6c0`, and builds **[Derived]**:

```c
LUT[i] = min(255, trunc(255 * pow(i/255.0, 1.0/gamma) + 0.5)); // i = 0..255
```

The LUT is applied to the 8-bit DIB at `0x00418450..0x00418478`
**[Observed]**. For `X_Ray_Gamma=0.8`, the exponent is `1.25`
**[Derived]**.

`X_Ray_M` and `X_Ray_P` are read by other preprocessing call sites
(`0x004083f4`, `0x004111f8`, `0x0041122d`) **[Observed]**, but no `X_Ray_M`,
`X_Ray_P`, `2048`, or `1024` divisor appears in the recovered immediate
windowing/conversion code **[Observed]**. `0x00411720` then selects a 24bpp
DIB branch at `0x00411c5a` and saves through GDI+ `0x00413510`
**[Observed]**. Encoder selection is by filename extension via
`PathFindExtensionW`; the only embedded image filename is `vcap_t.bmp`
**[Observed]**. Thus the HDR path statically writes a BMP, while §2.5
observed that its pixel buffer equals the saved JPEG with Pearson `+1.0000`
**[Observed]**.

[Observed] `DS Viewer.exe` formats the paired path with
`%s\%s\%u\%u\%u-%u-%u%s` at `0x00450c0a` (format string `0x79563c`,
`Images` at `0x791b28`, `.jpg` at `0x78e098`). Vtable slot `0x795754` points
to `0x00450b80`, which calls save wrapper `0x0044eaf0` at `0x00450e16`; that
wrapper reaches `0x0042c660`, which calls `GdipSaveImageToFile` at
`0x0042c7c3` after `GdipCreateBitmapFromScan0` at `0x0042c7a8` with pixel
format `0x26200a` **[Observed]**. [Derived] The paired `Images\...jpg` files
are therefore written by `DS Viewer.exe`, not by `HDR USB Series.exe`,
`DSViewerImage.exe`, or `UpHData.exe`; the save function itself applies no
gamma or soft processing and encodes an already-materialized scan0 buffer.
[Unknown] The exact upstream code that fills that scan0 buffer at runtime is
not proven statically.

### 12.5 Validation against both paired JPEG fixtures — [Observed] / [Derived]

JPEG arrays were decoded read-only as 1200×1600 grayscale from the R channel;
R/G/B mismatch counts were `7,719` for ImageID `2877` and `9,600` for
ImageID `2885` **[Observed]**. Raw-vs-JPEG Pearson correlations were
`-0.9798713932` for Sensor0 and `-0.9782510702` for Sensor8 **[Observed]**.

Exact histogram cutoffs **[Derived]** (the low loop stores the incremented
`ecx`, so `F34` is the first index *after* the cumulative count exceeds the
threshold):

| Fixture | Threshold `0.0020000000949949026*N` | `F34` (`[esi+34]`) | `F38` (`[esi+38]`) | Cumulative below `F34` | Cumulative above `F38` |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sensor0 | `3840.000182390213` | `73` | `1488` | `4297` | `3913` |
| Sensor8 | `3840.000182390213` | `300` | `2722` | `3872` | `3932` |

Validation metrics below are **[Derived]** (`exact%`, RMSE, Pearson `r`,
MAE). Truncation follows the recovered control word; the gamma LUT uses its
observed `+0.5` rounding **[Derived]**.

| Model | Sensor0 exact% | Sensor0 RMSE | Sensor0 r | Sensor0 MAE | Sensor8 exact% | Sensor8 RMSE | Sensor8 r | Sensor8 MAE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Recovered window only | `1.736250` | `19.487597` | `0.980037` | `15.895155` | `1.086406` | `20.578449` | `0.978272` | `17.709365` |
| Window + `X_Ray_Gamma=0.8` LUT | `4.016563` | `12.195945` | `0.983296` | `8.970398` | `4.190521` | `11.142516` | `0.980820` | `8.248472` |
| Fixed empirical power `hi=2820,lo=260,exp=1.32` | `0.283` | `69.465` | `0.967635` | `62.827` | `4.600` | `10.637` | `0.980810` | `7.760` |
| Per-fixture fitted power `(1578,47,1.32)` / `(2829,255,1.32)` | `4.555` | `11.670` | `0.983417` | `8.431` | `4.593` | `10.634` | `0.980806` | `7.763` |
| Fixed configured `M=2048,G=0.8,P=0.85`, C1 form | `1.01` | `66.46` | `0.978` | `56.42` | `3.29` | `12.92` | `0.975` | `9.83` |
| Best configured-form trial (C3 for S0, C6 for S8) | `0.42` | `38.58` | `0.977` | `34.01` | `3.37` | `12.67` | `0.975` | `9.66` |
| Cross-fixture median LUT | `0.28` | `68.91` | `0.968` | `62.20` | `0.04` | `84.52` | `0.879` | `79.76` |

Conclusions **[Derived]**:

1. The immediate conversion is auto-windowing at `0.2%`/`99.8%`, not a fixed
   `2048`/`1024` scale and not a single fixed LUT.
2. Adding the statically recovered `X_Ray_Gamma` LUT substantially improves
   both fixtures and brings the effective exponent close to the §2.5
   empirical `≈1.32` curve.
3. The recovered pipeline is still not a pixel-exact reconstruction: the best
   tested RMSE remains about `11–12` levels and exact matches remain near
   `4%`, consistent with §2.5.
4. A fixed raw→JPEG LUT is rejected because a LUT from one fixture performs
   very poorly on the other **[Derived]**.
5. The residual source is **[Unknown]**: JPEG quantization, additional vendor
   processing, or different effective window/gamma parameters are plausible
   **[Inferred]** but not proven.

### 12.6 Updated open questions

Resolved by Phase 12 **[Derived]**:

- Both `Scilib21.dll` copies are byte-identical.
- Exact export addresses, stdcall signatures, arithmetic, divisors, clamping,
  and the defect-pixel interpolation kernel are recovered.
- The HDR correction routine uses redacted `<prefix>_Offset Image`,
  `<prefix>_Gain Image`, and `<prefix>_Pixel Map` filenames under the
  CF_PATH-derived directory.
- Immediate post-correction processing is clamp to `[0,4095]`, 4096-bin
  histogram, `0.2%`/`99.8%` inverted window, then a separate
  `X_Ray_Gamma`-driven 256-entry LUT.
- `X_Ray_M` and `X_Ray_P` are not part of that immediate windowing routine,
  and a single fixed LUT does not generalize across fixtures.
- Paired JPEGs are written by `DS Viewer.exe` via virtual method
  `0x00450b80` → `0x0044eaf0` → `0x0042c660` → `GdipSaveImageToFile`; the
  save function itself applies no gamma/soft transform.

Still open **[Unknown]**:

1. Which host component writes `ThresholdLevel=1500` and `ThresholdRate=95`
   into this device path; the HDR utility does not.
2. Exact meaning of the `[esi+8]` flag that gates `Sensor_LoadRawImage`.
3. Exact semantics of the 11 trailing wire words and of the leading/trailing
   wire rows outside the DLL's `3..1602` range.
4. Width-1402 / `0xb02` full-frame path remains uncaptured.
5. Internal effect of `0xbe` on the sensor.
6. Exact numeric mapping of `AcquireMode` values.
7. Runtime values of the two `%s` arguments to the calibration format strings
   and whether the observed calibration set was active for `Sensor0.raw`.
8. Quantitative contribution of each Scilib correction to `Sensor0.raw`.
9. Exact residual cause after window+gamma and the precise vendor JPEG encoder
   settings.
10. Exact upstream code that fills the `DS Viewer.exe` scan0 buffer immediately
    before `GdipSaveImageToFile`; static analysis proves the save call but not
    the runtime producer.
11. Meaning of the pixel-map record byte at `+0xC`.
12. The outer UI/event source that invokes post-acquisition handler
    `0x004107f0`.

---

*End of current incremental specification. Analysis continues.*
