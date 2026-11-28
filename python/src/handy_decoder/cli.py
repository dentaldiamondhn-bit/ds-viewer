"""Command-line entry point for decoding, verification, and golden vectors."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from dataclasses import asdict
from pathlib import Path
from typing import Any, Sequence

import numpy as np
import tifffile
from PIL import Image

from . import scilib_calibrator as cal
from . import tonemap as tm
from . import wire_unpacker as wire
from .usb_constants import (
    DEFAULT_GAMMA,
    EXPECTED_EXPOSURE_MEANS,
    FRAME_BYTES,
    HEIGHT,
    IMAGE_BITS,
    WIRE_BYTES,
    XRAY_RANGES,
)

WORKSPACE = Path(__file__).resolve().parents[3]
FIXTURES = WORKSPACE / "fixtures"
BASELINE_MANIFEST = WORKSPACE / "artifacts" / "baseline_hashes.json"
XRAY_CAPTURE = FIXTURES / "captures" / "xray.pcapng"

CORRECTED_HASHES = frozenset(
    {
        "b60b6327c3831000f3f3e1623c5d2cfbee002b5e08e1b458e90919dd0ece0a5a",
        "6d232624fdd39b9bd3d28239e74af1a43b22bc9dbe1854411734fc9d0ac5efc3",
    }
)

JPEG_QUALITY = 95
JPEG_SUBSAMPLING = 0

PAIR_CHECKS = (
    {
        "id": "sensor0",
        "raw": "Sensor0.raw",
        "jpeg": "242-350-2877.jpg",
        "min_pearson": 0.9832,
        "max_rmse": 12.20,
        "min_exact_percent": 4.01,
    },
    {
        "id": "sensor8",
        "raw": "Sensor8.raw",
        "jpeg": "243-352-2885.jpg",
        "min_pearson": 0.9808,
        "max_rmse": 11.15,
        "min_exact_percent": 4.19,
    },
)


class CliError(Exception):
    """Raised for command-line contract violations."""


class _ArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        raise CliError(message)


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _read_u16_frame(path: Path, label: str) -> np.ndarray:
    data = Path(path).read_bytes()
    if len(data) != FRAME_BYTES:
        raise CliError(f"{label} must contain exactly {FRAME_BYTES} bytes: {path}")
    return np.frombuffer(data, dtype=">u2").reshape(HEIGHT, -1).copy()


def _parse_frame_range(text: str | None) -> tuple[int, int]:
    match = re.fullmatch(r"\s*(\d+)\s*-\s*(\d+)\s*", text or "")
    if match is None:
        raise CliError("--pcap-frame-range must have the form <first>-<last>")
    first, last = (int(match.group(1)), int(match.group(2)))
    if first < 1 or last < first:
        raise CliError("--pcap-frame-range must be 1-based and ordered")
    return first, last


def _ensure_new_output_dir(path: Path, force: bool) -> None:
    if path.exists():
        if not force:
            raise CliError(f"out-dir already exists: {path}; use --force to overwrite")
        if not path.is_dir():
            raise CliError(f"out-dir is not a directory: {path}")
        return
    path.mkdir(parents=True)


def _preflight_file(path: Path | None, force: bool, label: str) -> None:
    if path is not None and path.exists() and not force:
        raise CliError(f"{label} already exists: {path}; use --force to overwrite")


def _write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def _write_json(path: Path, value: Any) -> None:
    text = json.dumps(value, indent=2, sort_keys=True) + "\n"
    _write_bytes(path, text.encode("utf-8"))


def _save_u16_png(path: Path, img: np.ndarray) -> None:
    Image.fromarray(np.asarray(img, dtype=">u2")).save(path, format="PNG")


def _save_u16_tiff(path: Path, img: np.ndarray) -> None:
    tifffile.imwrite(
        path,
        np.asarray(img, dtype=">u2"),
        photometric="minisblack",
        metadata=None,
    )


def _save_u8(path: Path, luma: np.ndarray, *, jpeg: bool = False) -> None:
    image = Image.fromarray(np.asarray(luma, dtype=np.uint8), mode="L")
    if jpeg:
        image.save(
            path,
            format="JPEG",
            quality=JPEG_QUALITY,
            subsampling=JPEG_SUBSAMPLING,
        )
    else:
        image.save(path, format="PNG")


def _build_parser() -> _ArgumentParser:
    parser = _ArgumentParser(prog="handy_decoder.cli")
    subparsers = parser.add_subparsers(dest="command", required=True)

    decode = subparsers.add_parser("decode", help="decode one frame or capture range")
    decode.add_argument("--input", type=Path)
    decode.add_argument(
        "--input-stage",
        choices=("auto", "wire", "frame", "corrected"),
        default="auto",
    )
    decode.add_argument(
        "--correction-state",
        choices=("auto", "pre", "post"),
        default="auto",
    )
    decode.add_argument("--pcap-frame-range")
    decode.add_argument("--offset", type=Path)
    decode.add_argument("--gain", type=Path)
    decode.add_argument("--pixmap", type=Path)
    decode.add_argument("--pixmap-format", type=Path)
    decode.add_argument("--pixmap-mode", type=int, default=2)
    decode.add_argument("--gamma", type=float, default=DEFAULT_GAMMA)
    decode.add_argument("--bits", type=int, default=IMAGE_BITS)
    decode.add_argument("--paired-jpeg", type=Path)
    decode.add_argument("--out-dir", type=Path, required=True)
    decode.add_argument("--report-json", type=Path)
    decode.add_argument("--force", action="store_true")
    decode.add_argument("--i-know-this-frame-is-uncorrected", action="store_true")

    verify = subparsers.add_parser("verify", help="verify fixtures and recovered metrics")
    verify.add_argument("--all", action="store_true")
    verify.add_argument("--jpegs", type=Path, default=FIXTURES / "raw")
    verify.add_argument("--report-json", type=Path)
    verify.add_argument("--force", action="store_true")

    golden = subparsers.add_parser("golden", help="emit deterministic parity vectors")
    golden.add_argument("--out-dir", type=Path, required=True)
    golden.add_argument("--force", action="store_true")

    return parser


def _resolve_input(
    args: argparse.Namespace,
) -> tuple[Path, bytes, str, str, dict[str, Any]]:
    if args.input is None:
        if args.pcap_frame_range is None:
            raise CliError("--input is required unless --pcap-frame-range is supplied")
        input_path = XRAY_CAPTURE
    else:
        input_path = Path(args.input)
    if not input_path.is_file():
        raise CliError(f"input file does not exist: {input_path}")

    source = input_path.read_bytes()
    source_hash = _sha256_bytes(source)
    is_pcap = bool(args.pcap_frame_range) or input_path.suffix.lower() in {
        ".pcap",
        ".pcapng",
    }

    details: dict[str, Any] = {"pcap": is_pcap, "source_bytes": len(source)}
    if is_pcap:
        if args.pcap_frame_range is None:
            raise CliError("--pcap-frame-range is required for pcapng inputs")
        first, last = _parse_frame_range(args.pcap_frame_range)
        payload = wire.extract_bulk_payload(input_path, first, last)
        if len(payload) < WIRE_BYTES:
            raise CliError(
                f"capture range {first}-{last} yielded {len(payload)} bytes; "
                f"need at least {WIRE_BYTES}"
            )
        img = wire.unpack_frame(payload, bits=args.bits)
        detected_stage = "wire"
        details.update(
            {
                "frame_range": [first, last],
                "wire_sha256": _sha256_bytes(payload),
                "bytes": len(payload),
            }
        )
    elif len(source) == WIRE_BYTES:
        img = wire.unpack_frame(source, bits=args.bits)
        detected_stage = "wire"
        details.update({"wire_sha256": source_hash, "bytes": len(source)})
    elif len(source) == FRAME_BYTES:
        img = np.frombuffer(source, dtype=">u2").reshape(HEIGHT, -1).copy()
        detected_stage = "corrected" if source_hash in CORRECTED_HASHES else "frame"
        details.update({"wire_sha256": source_hash, "bytes": len(source)})
    else:
        raise CliError(
            f"unsupported input size {len(source)} bytes; expected {WIRE_BYTES} "
            f"or {FRAME_BYTES}"
        )

    stage = detected_stage if args.input_stage == "auto" else args.input_stage
    if args.input_stage != "auto":
        if args.input_stage == "wire" and not is_pcap and len(source) != WIRE_BYTES:
            raise CliError("--input-stage wire requires a wire payload or pcapng range")
        if (
            args.input_stage in {"frame", "corrected"}
            and (is_pcap or len(source) != FRAME_BYTES)
        ):
            raise CliError(
                f"--input-stage {args.input_stage} requires a {FRAME_BYTES}-byte frame"
            )

    return input_path, source_hash, detected_stage, stage, {"image": img, **details}


def _apply_calibration(
    args: argparse.Namespace,
    img: np.ndarray,
    *,
    source_hash: str,
) -> tuple[dict[str, Any], bool]:
    requested = {
        "offset": args.offset is not None,
        "gain": args.gain is not None,
        "pixmap": args.pixmap is not None,
    }
    if not any(requested.values()):
        return requested, False

    override = (
        source_hash in CORRECTED_HASHES
        and args.input_stage == "frame"
        and args.correction_state == "pre"
        and args.i_know_this_frame_is_uncorrected
    )
    if source_hash in CORRECTED_HASHES and not override:
        raise CliError(
            "calibration flags are not allowed on a post-correction frame; "
            "this would cause double-correction"
        )
    if override:
        print("warning: double-correction override accepted for explicitly pre-correction frame")
    elif args.correction_state != "pre" or args.input_stage not in {"wire", "frame"}:
        raise CliError(
            "calibration requires --input-stage wire|frame and --correction-state pre"
        )

    offset = _read_u16_frame(args.offset, "offset") if requested["offset"] else None
    gain = _read_u16_frame(args.gain, "gain") if requested["gain"] else None
    records = None
    if requested["pixmap"]:
        descriptor = args.pixmap_format
        records = cal.read_pixmap(args.pixmap, descriptor=descriptor)

    cal.calibrate(
        img,
        offset=offset,
        gain=gain,
        pixmap=records,
        pixmap_mode=args.pixmap_mode,
    )
    return requested, override


def _cmd_decode(args: argparse.Namespace) -> int:
    out_dir = Path(args.out_dir)
    report_path = Path(args.report_json) if args.report_json is not None else None
    if report_path is not None:
        _preflight_file(report_path, args.force, "report path")

    input_path, source_hash, detected_stage, stage, details = _resolve_input(args)
    img = details.pop("image")

    calibration_flags, override = _apply_calibration(
        args,
        img,
        source_hash=source_hash,
    )
    if override:
        stage = "frame"

    mapped, window = tm.tone_map(img, gamma=args.gamma)
    metrics = None
    if args.paired_jpeg is not None:
        metrics = asdict(tm.validate_against_jpeg(mapped, args.paired_jpeg))

    _ensure_new_output_dir(out_dir, args.force)
    stem = input_path.stem
    u16_png = out_dir / f"{stem}.u16.png"
    u16_tiff = out_dir / f"{stem}.u16.tif"
    u8_png = out_dir / f"{stem}.auto.u8.png"
    u8_jpeg = out_dir / f"{stem}.auto.jpg"
    window_json = out_dir / f"{stem}.window.json"
    default_report = out_dir / f"{stem}.report.json"

    _save_u16_png(u16_png, img)
    _save_u16_tiff(u16_tiff, img)
    _save_u8(u8_png, mapped)
    _save_u8(u8_jpeg, mapped, jpeg=True)

    window_value = asdict(window)
    window_value["gamma"] = args.gamma
    _write_json(window_json, window_value)

    report: dict[str, Any] = {
        "source": str(input_path),
        "source_sha256": source_hash,
        "input_stage": stage,
        "detected_stage": detected_stage,
        "correction_state": args.correction_state,
        "calibration_flags": calibration_flags,
        "calibration": {
            "offset": str(args.offset) if args.offset is not None else None,
            "gain": str(args.gain) if args.gain is not None else None,
            "pixmap": str(args.pixmap) if args.pixmap is not None else None,
            "pixmap_mode": args.pixmap_mode,
        },
        "double_correction_override": override,
        "gamma": args.gamma,
        "input": details,
        "encoder": {
            "u16_png": {"mode": "I;16B"},
            "u16_tiff": {"dtype": ">u2", "photometric": "minisblack"},
            "u8_png": {"mode": "L"},
            "jpeg_quality": JPEG_QUALITY,
            "jpeg_subsampling": JPEG_SUBSAMPLING,
        },
        "outputs": {
            "u16_png": u16_png.name,
            "u16_tiff": u16_tiff.name,
            "u8_png": u8_png.name,
            "u8_jpeg": u8_jpeg.name,
            "window_json": window_json.name,
            "report_json": default_report.name,
        },
        "window": window_value,
    }
    if metrics is not None:
        report["metrics"] = metrics
    _write_json(default_report, report)
    if report_path is not None and report_path.resolve() != default_report.resolve():
        _preflight_file(report_path, args.force, "report path")
        _write_json(report_path, report)

    print(f"decoded {input_path} -> {out_dir}")
    return 0


def _verify_manifest() -> list[dict[str, Any]]:
    if not BASELINE_MANIFEST.is_file():
        return [
            {
                "id": "baseline",
                "passed": False,
                "detail": f"missing baseline manifest: {BASELINE_MANIFEST}",
            }
        ]

    manifest = json.loads(BASELINE_MANIFEST.read_text(encoding="utf-8"))
    roots = {
        "workspace": WORKSPACE,
        "workspace fixtures": WORKSPACE / "fixtures",
    }
    results: list[dict[str, Any]] = []
    for entry in manifest.get("entries", []):
        root = roots.get(str(entry.get("sourceRoot", "")))
        if root is None:
            results.append(
                {
                    "id": entry.get("id"),
                    "passed": True,
                    "status": "skipped-vendor-tree",
                }
            )
            continue
        path = root / str(entry.get("path", ""))
        if not path.is_file():
            results.append(
                {
                    "id": entry.get("id"),
                    "passed": False,
                    "detail": f"missing file: {path}",
                }
            )
            continue
        data = path.read_bytes()
        passed = (
            len(data) == int(entry.get("bytes", -1))
            and _sha256_bytes(data) == str(entry.get("sha256", ""))
        )
        results.append({"id": entry.get("id"), "passed": passed})
    return results


def _verify_pairs(jpegs_dir: Path) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    for pair in PAIR_CHECKS:
        raw_path = FIXTURES / "raw" / pair["raw"]
        jpeg_path = jpegs_dir / pair["jpeg"]
        if not raw_path.is_file() or not jpeg_path.is_file():
            results.append(
                {
                    "id": pair["id"],
                    "passed": False,
                    "detail": f"missing fixture: {raw_path if not raw_path.is_file() else jpeg_path}",
                }
            )
            continue
        raw = _read_u16_frame(raw_path, pair["raw"])
        mapped, _ = tm.tone_map(raw)
        metrics = asdict(tm.validate_against_jpeg(mapped, jpeg_path))
        passed = (
            metrics["pearson"] >= pair["min_pearson"]
            and metrics["rmse"] <= pair["max_rmse"]
            and metrics["exact_percent"] >= pair["min_exact_percent"]
        )
        results.append(
            {
                "id": pair["id"],
                "passed": passed,
                "limits": {
                    "min_pearson": pair["min_pearson"],
                    "max_rmse": pair["max_rmse"],
                    "min_exact_percent": pair["min_exact_percent"],
                },
                "metrics": metrics,
            }
        )
    return results


def _verify_exposures() -> list[dict[str, Any]]:
    if not XRAY_CAPTURE.is_file():
        return [
            {
                "id": "exposure-mean",
                "passed": False,
                "detail": f"missing capture: {XRAY_CAPTURE}",
            }
        ]

    results: list[dict[str, Any]] = []
    for index, ((first, last), expected) in enumerate(
        zip(XRAY_RANGES, EXPECTED_EXPOSURE_MEANS, strict=True), start=1
    ):
        payload = wire.extract_bulk_payload(XRAY_CAPTURE, first, last)
        img = wire.unpack_frame(payload)
        actual = float(img.mean())
        passed = abs(actual - expected) <= 1e-6
        results.append(
            {
                "id": f"exposure{index}",
                "passed": passed,
                "frame_range": [first, last],
                "expected_mean": expected,
                "actual_mean": actual,
            }
        )
    return results


def _cmd_verify(args: argparse.Namespace) -> int:
    if not args.all:
        raise CliError("verify currently requires --all")
    report_path = Path(args.report_json) if args.report_json is not None else None
    _preflight_file(report_path, args.force, "report path")

    checks = {
        "manifest": _verify_manifest(),
        "jpegs": _verify_pairs(Path(args.jpegs)),
        "exposures": _verify_exposures(),
    }
    all_passed = all(
        bool(check["passed"])
        for group in checks.values()
        for check in group
    )
    report = {"passed": all_passed, "checks": checks}
    if report_path is not None:
        _write_json(report_path, report)
    print(f"verify {'passed' if all_passed else 'failed'}")
    return 0 if all_passed else 1


def _synthetic_frame() -> np.ndarray:
    rows, columns = np.mgrid[0:16, 0:16]
    return ((columns * 37 + rows * 101 + 11) & 0x0FFF).astype(np.uint16)


def _synthetic_case() -> tuple[np.ndarray, dict[str, Any]]:
    img = _synthetic_frame()
    rows, columns = np.mgrid[0:16, 0:16]
    offset = ((columns * 7 + rows * 13 + 5) & 0x0FFF).astype(np.uint16)
    gain = ((columns * 3 + rows * 11 + 1) & 0x0FFF).astype(np.uint16)
    gain[0, 0] = 0
    gain[15, 15] = 0

    cal.apply_offset(img, offset)
    cal.apply_gain(img, gain, seed=1)

    for mode, (x, y, flags) in enumerate(
        ((8, 3, 0x00), (8, 5, 0x02), (8, 7, 0x80), (8, 9, 0x00), (3, 8, 0x00))
    ):
        cal.fix_pixel(img, x, y, mode=mode, flags=flags)

    records = [
        cal.PixmapRecord(b"P", (5, 0, 5, 0, 0), side=0, extra=0),
        cal.PixmapRecord(b"R", (3, 7, 8, 8, 0), side=0, extra=0),
        cal.PixmapRecord(b"C", (11, 0, 3, 9, 0), side=0, extra=0),
    ]
    cal.pixel_correction(img, records, mode=2)
    return img, {
        "kind": "synthetic",
        "covers": [
            "offset-wrap",
            "zero-gain",
            "fix-pixel-mode-0",
            "fix-pixel-mode-1",
            "fix-pixel-mode-2",
            "fix-pixel-mode-3",
            "fix-pixel-mode-4",
            "P-record",
            "R-record",
            "C-record",
        ],
    }


def _emit_golden_vector(
    out_dir: Path,
    identifier: str,
    source_hash: str,
    unpacked: np.ndarray,
    corrected: np.ndarray,
    description: dict[str, Any],
    *,
    extra_files: dict[str, bytes] | None = None,
    paired_jpeg_metrics: dict[str, Any] | None = None,
) -> dict[str, Any]:
    window = tm.compute_window(corrected)
    windowed = tm.apply_window(corrected, window)
    tonemapped = tm.apply_gamma(windowed, tm.build_gamma_lut(DEFAULT_GAMMA))

    window_value = asdict(window)
    window_value.update(
        {
            "gamma": DEFAULT_GAMMA,
            "shape": list(corrected.shape),
            "dtype": ">u2",
        }
    )
    files: dict[str, bytes] = {
        "wire.sha256": (source_hash + "\n").encode("ascii"),
        "unpacked.u16.bin": np.asarray(unpacked, dtype=">u2").tobytes(),
        "corrected.u16.bin": np.asarray(corrected, dtype=">u2").tobytes(),
        "window.json": (json.dumps(window_value, indent=2, sort_keys=True) + "\n").encode(
            "utf-8"
        ),
        "windowed.u8.bin": windowed.tobytes(),
        "tonemapped.u8.bin": tonemapped.tobytes(),
    }
    if extra_files:
        files.update(extra_files)

    hashes = {name: _sha256_bytes(data) for name, data in files.items()}
    metrics: dict[str, Any] = {
        "id": identifier,
        "description": description,
        "source_sha256": source_hash,
        "shape": list(corrected.shape),
        "vector_sha256": hashes,
    }
    if paired_jpeg_metrics is not None:
        metrics["paired_jpeg_metrics"] = paired_jpeg_metrics
    files["metrics.json"] = (
        json.dumps(metrics, indent=2, sort_keys=True) + "\n"
    ).encode("utf-8")

    for name, data in files.items():
        _write_bytes(out_dir / f"{identifier}.{name}", data)

    return metrics


def _cmd_golden(args: argparse.Namespace) -> int:
    out_dir = Path(args.out_dir)
    _ensure_new_output_dir(out_dir, args.force)

    vectors: list[dict[str, Any]] = []
    for identifier, filename in (
        ("sensor0", "Sensor0.raw"),
        ("sensor8", "Sensor8.raw"),
    ):
        path = FIXTURES / "raw" / filename
        data = path.read_bytes()
        if len(data) != FRAME_BYTES:
            raise CliError(f"golden fixture has unexpected size: {path}")
        img = np.frombuffer(data, dtype=">u2").reshape(HEIGHT, -1).copy()
        extra_files: dict[str, bytes] = {}
        paired_metrics: dict[str, Any] | None = None
        jpeg_name = next(
            (pair["jpeg"] for pair in PAIR_CHECKS if pair["raw"] == filename),
            None,
        )
        if jpeg_name is not None:
            jpeg_path = FIXTURES / "raw" / jpeg_name
            mapped, _ = tm.tone_map(img)
            paired_metrics = asdict(tm.validate_against_jpeg(mapped, jpeg_path))
            extra_files["reference.u8.bin"] = tm._decode_reference_gray(jpeg_path).tobytes()
            extra_files["paired_metrics.json"] = (
                json.dumps(paired_metrics, indent=2, sort_keys=True) + "\n"
            ).encode("utf-8")
        vectors.append(
            _emit_golden_vector(
                out_dir,
                identifier,
                _sha256_bytes(data),
                img,
                img.copy(),
                {"kind": "post-correction-frame", "source": filename},
                extra_files=extra_files,
                paired_jpeg_metrics=paired_metrics,
            )
        )

    for index, (first, last) in enumerate(XRAY_RANGES, start=1):
        payload = wire.extract_bulk_payload(XRAY_CAPTURE, first, last)
        img = wire.unpack_frame(payload)
        vectors.append(
            _emit_golden_vector(
                out_dir,
                f"exposure{index}",
                _sha256_bytes(payload),
                img,
                img.copy(),
                {
                    "kind": "wire-capture",
                    "frame_range": [first, last],
                    "bits": IMAGE_BITS,
                    "marker": wire.scan_marker(payload),
                },
                extra_files={"wire.bin": payload},
            )
        )

    synthetic, description = _synthetic_case()
    vectors.append(
        _emit_golden_vector(
            out_dir,
            "synthetic",
            _sha256_bytes(np.asarray(synthetic, dtype=">u2").tobytes()),
            _synthetic_frame(),
            synthetic,
            description,
        )
    )

    manifest = {"schemaVersion": 1, "vectors": vectors}
    _write_json(out_dir / "golden.manifest.json", manifest)
    print(f"wrote {len(vectors)} golden vectors -> {out_dir}")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    try:
        args = parser.parse_args(None if argv is None else list(argv))
        if args.command == "decode":
            return _cmd_decode(args)
        if args.command == "verify":
            return _cmd_verify(args)
        if args.command == "golden":
            return _cmd_golden(args)
        raise CliError(f"unknown command: {args.command}")
    except CliError as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    except (OSError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
