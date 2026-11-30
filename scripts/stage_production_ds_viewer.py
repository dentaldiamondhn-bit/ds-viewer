#!/usr/bin/env python3
"""Copy-only staging of the production DS Viewer tree for Supabase migration.

The production root is opened read-only. Only the SQLite backup API, a fixed
allow-list of image blobs, three metadata JSON files, and one manifest are
written to the staging root. No network access and no credentials are used.
"""

import argparse
import base64
import contextlib
import hashlib
import json
import os
import shutil
import sqlite3
import sys
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Sequence

DEFAULT_SOURCE_ROOT = Path(r"C:\DS Viewer")
DEFAULT_STAGING_ROOT = Path("artifacts/prod-staging")

SCHEMA_VERSION = 1
DB_RELATIVE = Path("Data") / "HData.db"
IMAGES_DIR = Path("Images")
DELETED_DIR = Path("deleted-blobs")
METADATA_DIR = Path("metadata")
MANIFEST_NAME = "manifest.json"

EXCLUDED_DIR_NAMES = frozenset(
    {
        ".venv",
        "Temp",
        "backups",
        "Uploads",
        "Drivers",
        "driver",
        "codec",
        "tools",
        "calibration",
        "captures",
    }
)
EXCLUDED_SUFFIXES = frozenset(
    {
        ".exe",
        ".dll",
        ".so",
        ".dylib",
        ".sys",
        ".drv",
        ".ocx",
        ".msi",
        ".bin",
        ".pcapng",
        ".bat",
        ".cmd",
        ".ps1",
        ".sh",
    }
)


class StageError(RuntimeError):
    """Raised when staging cannot satisfy its read-only or hash contract."""


@dataclass(frozen=True)
class StageResult:
    integrity_check: str
    active_count: int
    deleted_count: int
    archived_count: int
    missing_count: int
    mismatches: int
    manifest_path: Path

    @property
    def ok(self) -> bool:
        return self.integrity_check == "ok" and self.mismatches == 0


@dataclass(frozen=True)
class VerifyResult:
    integrity_check: str
    checked_files: int
    mismatches: int

    @property
    def ok(self) -> bool:
        return self.integrity_check == "ok" and self.mismatches == 0


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_only_uri(path: Path) -> str:
    return path.resolve().as_uri() + "?mode=ro"


def connect_read_only(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(read_only_uri(path), uri=True)


def json_default(value: Any) -> Any:
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"$base64": base64.b64encode(bytes(value)).decode("ascii")}
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    raise TypeError(f"cannot serialize {type(value).__name__}")


def write_json_atomic(path: Path, payload: Any) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + f".tmp-{os.getpid()}")
    temp.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True, default=json_default) + "\n",
        encoding="utf-8",
    )
    digest = sha256_file(temp)
    os.replace(temp, path)
    return digest


def require_int(value: Any, label: str) -> int:
    try:
        return int(value)
    except (TypeError, ValueError) as exc:
        raise StageError(f"{label} must be an integer") from exc


def is_deleted_flag(value: Any) -> bool:
    try:
        return int(value or 0) == 1
    except (TypeError, ValueError):
        return False


def assert_allowed_relative_path(relative: Path) -> None:
    parts = relative.parts
    if not parts:
        raise StageError("empty staging path")
    for part in parts[:-1]:
        if part in EXCLUDED_DIR_NAMES or part.startswith(".env"):
            raise StageError(f"excluded directory staged: {relative.as_posix()}")
    if any(part.startswith(".env") for part in parts):
        raise StageError(f"excluded file staged: {relative.as_posix()}")
    if relative.suffix.lower() in EXCLUDED_SUFFIXES:
        raise StageError(f"excluded file type staged: {relative.as_posix()}")


def clear_staging_siblings(staging_root: Path) -> None:
    parent = staging_root.parent
    for prefix in (f"{staging_root.name}.stage-tmp-", f"{staging_root.name}.stage-old-"):
        for candidate in parent.glob(prefix + "*"):
            if candidate.is_dir() and not candidate.is_symlink():
                shutil.rmtree(candidate)


def backup_database(source_db: Path, destination_db: Path) -> tuple[str, str, str]:
    if not source_db.is_file():
        raise StageError(f"source database missing: {source_db}")
    source_before = sha256_file(source_db)
    destination_db.parent.mkdir(parents=True, exist_ok=True)

    with contextlib.closing(sqlite3.connect(destination_db)) as destination:
        with contextlib.closing(connect_read_only(source_db)) as source:
            source.backup(destination)
        destination.commit()

    source_after = sha256_file(source_db)
    if source_before != source_after:
        raise StageError("source database changed during backup")
    with contextlib.closing(connect_read_only(destination_db)) as check:
        integrity = check.execute("PRAGMA integrity_check").fetchone()[0]
    return source_before, sha256_file(destination_db), str(integrity)


def table_counts(connection: sqlite3.Connection) -> dict[str, int]:
    return {
        "patients": connection.execute("SELECT COUNT(*) FROM Patient").fetchone()[0],
        "studies": connection.execute("SELECT COUNT(*) FROM Study").fetchone()[0],
        "images": connection.execute("SELECT COUNT(*) FROM Image").fetchone()[0],
    }


def max_ids(connection: sqlite3.Connection) -> dict[str, int | None]:
    return {
        "patients": connection.execute("SELECT MAX(PatientID) FROM Patient").fetchone()[0],
        "studies": connection.execute("SELECT MAX(StudyID) FROM Study").fetchone()[0],
        "images": connection.execute("SELECT MAX(ImageID) FROM Image").fetchone()[0],
    }


def read_snapshot_rows(db_path: Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    with contextlib.closing(connect_read_only(db_path)) as connection:
        connection.row_factory = sqlite3.Row
        patients = [dict(row) for row in connection.execute("SELECT * FROM Patient ORDER BY PatientID")]
        studies = [dict(row) for row in connection.execute("SELECT * FROM Study ORDER BY StudyID")]
        images = [
            dict(row)
            for row in connection.execute(
                "SELECT i.*, s.SDeleted AS SDeleted, p.PDeleted AS PDeleted "
                "FROM Image i "
                "JOIN Study s ON s.StudyID = i.StudyID "
                "JOIN Patient p ON p.PatientID = i.PatientID "
                "ORDER BY i.ImageID"
            )
        ]
        summary = {"counts": table_counts(connection), "maxIds": max_ids(connection)}
    return patients, studies, images, summary


def copy_verified(source: Path, destination: Path, relative: Path | None = None) -> dict[str, Any]:
    if not source.is_file():
        raise StageError(f"source blob missing: {source}")
    assert_allowed_relative_path(relative if relative is not None else destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    temp = destination.with_name(destination.name + f".tmp-{os.getpid()}")
    try:
        with source.open("rb") as src, temp.open("wb") as dst:
            shutil.copyfileobj(src, dst, length=1024 * 1024)
        source_hash = sha256_file(source)
        destination_hash = sha256_file(temp)
        if source_hash != destination_hash:
            raise StageError(f"copy hash mismatch: {source.name}")
        size = temp.stat().st_size
        os.replace(temp, destination)
    except BaseException:
        temp.unlink(missing_ok=True)
        raise
    return {"sha256": destination_hash, "bytes": size}


def image_relative_paths(row: dict[str, Any]) -> tuple[Path, Path]:
    patient_id = require_int(row.get("PatientID"), "PatientID")
    study_id = require_int(row.get("StudyID"), "StudyID")
    image_id = require_int(row.get("ImageID"), "ImageID")
    active = IMAGES_DIR / str(patient_id) / str(study_id) / f"{patient_id}-{study_id}-{image_id}.jpg"
    archive = DELETED_DIR / active.parent / f"{active.name}.del"
    return active, archive


def stage(source_root: Path, staging_root: Path) -> StageResult:
    source = source_root.resolve()
    staging = staging_root.resolve()
    if source == staging or source in staging.parents or staging in source.parents:
        raise StageError("staging root must be separate from the read-only source root")

    clear_staging_siblings(staging)
    temp_root = staging.with_name(f"{staging.name}.stage-tmp-{os.getpid()}")
    old_root = staging.with_name(f"{staging.name}.stage-old-{os.getpid()}")
    if temp_root.exists() or old_root.exists():
        raise StageError("staging sibling cleanup failed")
    temp_root.mkdir(parents=True)

    source_db_hash, snapshot_hash, integrity = backup_database(
        source / DB_RELATIVE, temp_root / DB_RELATIVE
    )
    if integrity != "ok":
        raise StageError(f"staged SQLite integrity check failed: {integrity}")

    patients, studies, images, summary = read_snapshot_rows(temp_root / DB_RELATIVE)

    for row in patients:
        row["isDeleted"] = is_deleted_flag(row.get("PDeleted"))
    for row in studies:
        row["isDeleted"] = is_deleted_flag(row.get("SDeleted")) or is_deleted_flag(row.get("PDeleted"))

    file_entries: list[dict[str, Any]] = []
    active_count = 0
    deleted_count = 0
    archived_count = 0
    missing_count = 0

    for row in images:
        patient_id = require_int(row.get("PatientID"), "PatientID")
        study_id = require_int(row.get("StudyID"), "StudyID")
        image_id = require_int(row.get("ImageID"), "ImageID")
        row_deleted = (
            is_deleted_flag(row.get("IDeleted"))
            or is_deleted_flag(row.get("SDeleted"))
            or is_deleted_flag(row.get("PDeleted"))
        )
        active_rel, archive_rel = image_relative_paths(row)
        active_source = source / active_rel
        archive_source = source / IMAGES_DIR / str(patient_id) / str(study_id) / f"{active_rel.name}.del"

        use_archive = row_deleted or (not active_source.is_file() and archive_source.is_file())
        chosen_rel = archive_rel if use_archive else active_rel
        chosen_source = archive_source if use_archive else active_source
        deleted = row_deleted or use_archive
        row["isDeleted"] = deleted

        if not chosen_source.is_file():
            status = "missing"
            missing_count += 1
        else:
            copied = copy_verified(chosen_source, temp_root / chosen_rel, chosen_rel)
            status = "staged"
            if use_archive:
                archived_count += 1
            else:
                active_count += 1
        if deleted:
            deleted_count += 1

        row["status"] = status
        row["relativePath"] = chosen_rel.as_posix()
        file_entries.append(
            {
                "relativePath": chosen_rel.as_posix(),
                "sha256": None if status == "missing" else sha256_file(temp_root / chosen_rel),
                "bytes": 0 if status == "missing" else (temp_root / chosen_rel).stat().st_size,
                "kind": "deleted-archive" if use_archive else "active-image",
                "legacyPatientId": patient_id,
                "legacyStudyId": study_id,
                "legacyImageId": image_id,
                "deleted": deleted,
                "status": status,
            }
        )

    metadata_payloads = {
        "patients.json": {"schemaVersion": SCHEMA_VERSION, "count": len(patients), "rows": patients},
        "studies.json": {"schemaVersion": SCHEMA_VERSION, "count": len(studies), "rows": studies},
        "images.json": {"schemaVersion": SCHEMA_VERSION, "count": len(images), "rows": images},
    }
    metadata_sha256: dict[str, str] = {}
    for filename, payload in metadata_payloads.items():
        relative = (METADATA_DIR / filename).as_posix()
        metadata_sha256[relative] = write_json_atomic(temp_root / METADATA_DIR / filename, payload)

    manifest: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "sourceRoot": str(source),
        "database": {
            "relativePath": DB_RELATIVE.as_posix(),
            "sourceSha256": source_db_hash,
            "snapshotSha256": snapshot_hash,
            "integrityCheck": integrity,
            "counts": summary["counts"],
            "maxIds": summary["maxIds"],
        },
        "metadata": {
            "patients": (METADATA_DIR / "patients.json").as_posix(),
            "studies": (METADATA_DIR / "studies.json").as_posix(),
            "images": (METADATA_DIR / "images.json").as_posix(),
        },
        "metadataSha256": metadata_sha256,
        "files": file_entries,
    }
    write_json_atomic(temp_root / MANIFEST_NAME, manifest)

    staged_files = {path.relative_to(temp_root) for path in temp_root.rglob("*") if path.is_file()}
    for relative in staged_files:
        assert_allowed_relative_path(relative)
    verification = verify(temp_root, check_source=False)
    if not verification.ok:
        raise StageError(f"staged verification failed with {verification.mismatches} mismatches")

    if staging.exists():
        os.replace(staging, old_root)
    try:
        os.replace(temp_root, staging)
    except BaseException:
        if old_root.exists():
            os.replace(old_root, staging)
        raise
    if old_root.exists():
        shutil.rmtree(old_root)

    result = StageResult(
        integrity_check=integrity,
        active_count=active_count,
        deleted_count=deleted_count,
        archived_count=archived_count,
        missing_count=missing_count,
        mismatches=0,
        manifest_path=staging / MANIFEST_NAME,
    )
    if not result.ok:
        raise StageError("stage result is not ok")
    return result


def verify(staging_root: Path, *, check_source: bool = True) -> VerifyResult:
    staging = staging_root.resolve()
    manifest_path = staging / MANIFEST_NAME
    if not manifest_path.is_file():
        raise StageError(f"manifest missing: {manifest_path}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    database = manifest.get("database", {})
    integrity = "missing"

    mismatches = 0
    checked_files = 0

    db_path = staging / DB_RELATIVE
    if not db_path.is_file():
        mismatches += 1
    else:
        with contextlib.closing(connect_read_only(db_path)) as check:
            integrity = str(check.execute("PRAGMA integrity_check").fetchone()[0])
        if integrity != "ok":
            mismatches += 1
        if sha256_file(db_path) != database.get("snapshotSha256"):
            mismatches += 1
        with contextlib.closing(connect_read_only(db_path)) as connection:
            if table_counts(connection) != database.get("counts"):
                mismatches += 1
            if max_ids(connection) != database.get("maxIds"):
                mismatches += 1

    if check_source:
        source_root = Path(str(manifest.get("sourceRoot", "")))
        source_db = source_root / DB_RELATIVE
        if source_db.is_file() and sha256_file(source_db) != database.get("sourceSha256"):
            mismatches += 1

    for relative, expected_hash in manifest.get("metadataSha256", {}).items():
        path = staging / relative
        if not path.is_file() or sha256_file(path) != expected_hash:
            mismatches += 1
        else:
            checked_files += 1
        try:
            json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            mismatches += 1

    for entry in manifest.get("files", []):
        relative = str(entry.get("relativePath", ""))
        path = staging / relative
        if entry.get("status") == "missing":
            if path.exists():
                mismatches += 1
            continue
        checked_files += 1
        if not path.is_file():
            mismatches += 1
            continue
        if sha256_file(path) != entry.get("sha256") or path.stat().st_size != entry.get("bytes"):
            mismatches += 1

    return VerifyResult(integrity_check=integrity, checked_files=checked_files, mismatches=mismatches)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", type=Path, default=DEFAULT_SOURCE_ROOT)
    parser.add_argument("--staging-root", type=Path, default=DEFAULT_STAGING_ROOT)
    parser.add_argument("--verify-only", action="store_true", help="recompute hashes without writing")
    args = parser.parse_args(argv)

    try:
        if args.verify_only:
            result = verify(args.staging_root)
            print(
                f"verify-only checked_files={result.checked_files} "
                f"integrity_check={result.integrity_check} mismatches={result.mismatches}"
            )
            return 0 if result.ok else 1

        result = stage(args.source_root, args.staging_root)
        print(
            f"staged active_jpg={result.active_count} deleted_rows={result.deleted_count} "
            f"archived_del={result.archived_count} missing={result.missing_count} "
            f"integrity_check={result.integrity_check} mismatches={result.mismatches}"
        )
        return 0 if result.ok else 1
    except (StageError, OSError, sqlite3.Error, json.JSONDecodeError) as exc:
        print(f"stage failed: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
