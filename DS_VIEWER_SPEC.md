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
- Calibration files (`Calibration file\12011113_*`):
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
with fitted coefficients ≈`−0.048·offset − 0.024·gain`. The `12011113_*`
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
   reproduced to R²≈0.96 by an empirical per-value LUT; the `12011113_*`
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

*End of current incremental specification. Analysis continues.*
