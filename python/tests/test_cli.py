import hashlib
import json
from pathlib import Path

from PIL import Image

from handy_decoder import cli

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures"
SENSOR0 = FIXTURES / "raw" / "Sensor0.raw"
OFFSET = FIXTURES / "calibration" / "offset.u16"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_double_correction_guard_rejects_calibration_on_post_correction_raw(
    tmp_path: Path,
) -> None:
    before = sha256(SENSOR0)
    code = cli.main(
        [
            "decode",
            "--input",
            str(SENSOR0),
            "--out-dir",
            str(tmp_path / "out"),
            "--offset",
            str(OFFSET),
        ]
    )
    assert code != 0
    assert sha256(SENSOR0) == before
    assert not (tmp_path / "out").exists()


def test_double_correction_override_warns_and_allows_explicit_pre_correction(
    tmp_path: Path, capsys
) -> None:
    code = cli.main(
        [
            "decode",
            "--input",
            str(SENSOR0),
            "--input-stage",
            "frame",
            "--correction-state",
            "pre",
            "--i-know-this-frame-is-uncorrected",
            "--offset",
            str(OFFSET),
            "--out-dir",
            str(tmp_path / "out"),
        ]
    )
    assert code == 0
    assert "double-correction" in capsys.readouterr().out.lower()


def test_golden_vectors_include_wire_bytes_and_paired_references(tmp_path: Path) -> None:
    out_dir = tmp_path / "golden"
    code = cli.main(["golden", "--out-dir", str(out_dir)])
    assert code == 0

    manifest = json.loads((out_dir / "golden.manifest.json").read_text(encoding="utf-8"))
    vectors = {entry["id"]: entry for entry in manifest["vectors"]}
    assert set(vectors) == {"sensor0", "sensor8", "exposure1", "exposure2", "exposure3", "synthetic"}

    for identifier in ("exposure1", "exposure2", "exposure3"):
        wire = (out_dir / f"{identifier}.wire.bin").read_bytes()
        wire_digest = hashlib.sha256(wire).hexdigest()
        assert wire_digest == vectors[identifier]["source_sha256"]
        assert vectors[identifier]["vector_sha256"]["wire.bin"] == wire_digest

    for identifier in ("sensor0", "sensor8"):
        reference = (out_dir / f"{identifier}.reference.u8.bin").read_bytes()
        assert len(reference) == 1200 * 1600
        paired = json.loads((out_dir / f"{identifier}.paired_metrics.json").read_text(encoding="utf-8"))
        metrics = json.loads((out_dir / f"{identifier}.metrics.json").read_text(encoding="utf-8"))
        assert paired == metrics["paired_jpeg_metrics"]
        assert {"pearson", "rmse", "exact_percent", "mae"} <= paired.keys()


def test_export_shapes_and_source_hashes_are_unchanged(tmp_path: Path) -> None:
    before = {path: sha256(path) for path in (SENSOR0, FIXTURES / "raw" / "Sensor8.raw")}
    out_dir = tmp_path / "exports"
    code = cli.main(["decode", "--input", str(SENSOR0), "--out-dir", str(out_dir)])
    assert code == 0

    for suffix in (".u16.png", ".u16.tif", ".auto.u8.png", ".auto.jpg"):
        path = out_dir / f"Sensor0{suffix}"
        with Image.open(path) as image:
            assert image.size == (1200, 1600)

    window = json.loads((out_dir / "Sensor0.window.json").read_text(encoding="utf-8"))
    assert window["f34"] == 73
    assert window["f38"] == 1488

    report = json.loads((out_dir / "Sensor0.report.json").read_text(encoding="utf-8"))
    assert report["source_sha256"] == before[SENSOR0]
    assert report["input_stage"] == "corrected"
    assert report["encoder"]["jpeg_quality"] == 95
    assert all(sha256(path) == digest for path, digest in before.items())
