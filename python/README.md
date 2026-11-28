# handy-decoder

Reference implementation of the Handy(UK) digital intraoral sensor decode path
recovered in `DS_VIEWER_SPEC.md` Phases 8–12.

## Setup

```powershell
python -m pip install -e .
```

## Decode

```powershell
python -m handy_decoder.cli decode --input ..\fixtures\raw\Sensor0.raw --out-dir ..\artifacts\decoded\sensor0
python -m handy_decoder.cli decode --pcap-frame-range 10026-11922 --out-dir ..\artifacts\decoded\exposure1
```

`decode` accepts a `3,884,888`-byte wire payload, a `3,840,000`-byte frame, or a
read-only pcapng frame range. It never writes to an input path. Calibration is
opt-in and guarded against double-correction of post-correction raw fixtures.
Add `--paired-jpeg <path>` to include recovered JPEG metrics in the report.

## Verify

```powershell
python -m pytest tests -q
python -m handy_decoder.cli verify --all --jpegs ..\fixtures\raw
python -m handy_decoder.cli golden --out-dir ..\artifacts\golden
```

## Safety

No shipped binary is executed. Vendor trees and existing fixtures are read-only.
Generated outputs belong under ignored `artifacts/` directories.
