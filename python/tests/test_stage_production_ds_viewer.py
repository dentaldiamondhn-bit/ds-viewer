import hashlib
import importlib.util
import json
import sqlite3
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "stage_production_ds_viewer.py"


def load_module():
    spec = importlib.util.spec_from_file_location("stage_production_ds_viewer", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture()
def stage_module():
    return load_module()


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def tree_snapshot(root: Path) -> dict[str, tuple[int, int]]:
    return {
        path.relative_to(root).as_posix(): (path.stat().st_size, int(path.stat().st_mtime_ns))
        for path in root.rglob("*")
        if path.is_file()
    }


def create_mock_source(tmp_path: Path) -> Path:
    source = tmp_path / "source"
    (source / "Data").mkdir(parents=True)
    db_path = source / "Data" / "HData.db"
    with sqlite3.connect(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE Patient (
              PatientID INTEGER PRIMARY KEY, PatientNo TEXT, FirstName TEXT,
              LastName TEXT, Email TEXT, Address TEXT, Phone TEXT,
              PComments TEXT, PCreatedOn TEXT, PDeleted INTEGER, PinYin TEXT
            );
            CREATE TABLE Study (
              StudyID INTEGER PRIMARY KEY, PatientID INTEGER, StudyDate TEXT,
              SAlignment INTEGER, SDescription TEXT, SComments TEXT, SDeleted INTEGER
            );
            CREATE TABLE Image (
              ImageID INTEGER PRIMARY KEY, StudyID INTEGER, PatientID INTEGER,
              AcquireMode INTEGER, IArrayPos INTEGER, TLocation TEXT,
              IComments TEXT, ImageDate TEXT, IModifyDate TEXT, IDeleted INTEGER,
              ImageType INTEGER, bRecording INTEGER
            );
            INSERT INTO Patient VALUES (1, 'P-1', 'A', 'B', NULL, NULL, NULL, NULL, NULL, 0, NULL);
            INSERT INTO Study VALUES (1, 1, '2020-01-01', 1, 'series', NULL, 0);
            INSERT INTO Image VALUES (10, 1, 1, 1, 1, '000', 'active', '2020-01-01', NULL, 0, 1, 0);
            INSERT INTO Image VALUES (11, 1, 1, 1, 2, '000', 'deleted', '2020-01-01', NULL, 1, 1, 0);
            INSERT INTO Image VALUES (12, 1, 1, 1, 3, '000', 'missing', '2020-01-01', NULL, 0, 1, 0);
            """
        )

    images = source / "Images" / "1" / "1"
    images.mkdir(parents=True)
    (images / "1-1-10.jpg").write_bytes(b"active-image")
    (images / "1-1-11.jpg").write_bytes(b"must-not-stage")
    (images / "1-1-11.jpg.del").write_bytes(b"deleted-archive")

    excluded = {
        ".venv/pyvenv.cfg": b"venv",
        "Temp/scratch.tmp": b"temp",
        "backups/HData.db": b"backup",
        "Uploads/1-1-10.jpg": b"upload",
        ".env.local": b"PLACEHOLDER=not-a-secret",
        "tool.exe": b"exe",
        "codec/x.dll": b"dll",
        "Drivers/x.dll": b"dll",
        "calibration/device.bin": b"binary",
    }
    for relative, payload in excluded.items():
        path = source / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(payload)
    return source


def test_stage_uses_sqlite_backup_and_preserves_source(stage_module, tmp_path):
    source = create_mock_source(tmp_path)
    before = tree_snapshot(source)
    source_db_hash = sha256(source / "Data" / "HData.db")
    staging = tmp_path / "staging"

    result = stage_module.stage(source, staging)

    assert result.integrity_check == "ok"
    assert sha256(source / "Data" / "HData.db") == source_db_hash
    assert tree_snapshot(source) == before
    manifest = json.loads((staging / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["database"]["integrityCheck"] == "ok"
    assert manifest["database"]["counts"] == {"patients": 1, "studies": 1, "images": 3}
    with sqlite3.connect(staging / "Data" / "HData.db") as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


def test_stage_archives_del_without_staging_deleted_jpg(stage_module, tmp_path):
    source = create_mock_source(tmp_path)
    staging = tmp_path / "staging"

    stage_module.stage(source, staging)

    assert not (staging / "Images" / "1" / "1" / "1-1-11.jpg").exists()
    archive = staging / "deleted-blobs" / "Images" / "1" / "1" / "1-1-11.jpg.del"
    assert archive.read_bytes() == b"deleted-archive"

    manifest = json.loads((staging / "manifest.json").read_text(encoding="utf-8"))
    entries = {entry["relativePath"]: entry for entry in manifest["files"]}
    archived = entries["deleted-blobs/Images/1/1/1-1-11.jpg.del"]
    assert archived["kind"] == "deleted-archive"
    assert archived["deleted"] is True
    assert archived["status"] == "staged"

    images = json.loads((staging / "metadata" / "images.json").read_text(encoding="utf-8"))
    by_id = {row["ImageID"]: row for row in images["rows"]}
    assert by_id[11]["isDeleted"] is True
    assert by_id[10]["isDeleted"] is False


def test_stage_only_writes_allowlisted_paths(stage_module, tmp_path):
    source = create_mock_source(tmp_path)
    staging = tmp_path / "staging"

    stage_module.stage(source, staging)

    staged = {path.relative_to(staging).as_posix() for path in staging.rglob("*") if path.is_file()}
    assert staged == {
        "Data/HData.db",
        "Images/1/1/1-1-10.jpg",
        "deleted-blobs/Images/1/1/1-1-11.jpg.del",
        "metadata/patients.json",
        "metadata/studies.json",
        "metadata/images.json",
        "manifest.json",
    }


def test_verify_only_detects_mismatch_without_writing(stage_module, tmp_path):
    source = create_mock_source(tmp_path)
    staging = tmp_path / "staging"
    stage_module.stage(source, staging)
    (staging / "Images" / "1" / "1" / "1-1-10.jpg").write_bytes(b"tampered")
    before = tree_snapshot(staging)

    result = stage_module.verify(staging)

    assert result.ok is False
    assert result.mismatches == 1
    assert tree_snapshot(staging) == before

    code = stage_module.main(["--staging-root", str(staging), "--verify-only"])
    assert code == 1
