"""Standalone, idempotent historical Supabase migration from Gate 1 staging.

Credentials are read only from the process environment. Logs and exceptions
contain statuses, object paths, and counts only -- never credential values.
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
import random
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

DEFAULT_STAGING_ROOT = Path("artifacts/prod-staging")
DEFAULT_BATCH_SIZE = 100
DEFAULT_MAX_RETRIES = 3
DEFAULT_HASH_SAMPLE = 25
REQUIRED_BUCKET = "diamond_xrays"
REST_CONFLICT_KEYS = {
    "/rest/v1/dental_studies": "legacy_patient_id,legacy_study_id",
    "/rest/v1/dental_images": "legacy_image_id",
}
REST_QUERY_KEYS = {
    "/rest/v1/dental_studies": frozenset({"select", "limit", "on_conflict"}),
    "/rest/v1/dental_images": frozenset({"select", "legacy_image_id", "limit", "on_conflict"}),
}

PERMANENT_LENGTH = 33
DECIDUOUS_LENGTH = 21
PERMANENT_SLOTS = [0, *range(1, 17), *range(32, 16, -1)]

STUDY_TERMINAL = frozenset({"upserted", "verified"})
IMAGE_TERMINAL = frozenset(
    {"uploaded", "metadata_upserted", "verified", "skipped_deleted", "missing"}
)


class MigrationError(RuntimeError):
    """Base class for migration contract violations."""


class StagingVerificationError(MigrationError):
    """Raised when staged hashes or metadata disagree with the manifest."""


class RemoteError(MigrationError):
    """Raised when a remote operation fails after retries."""


@dataclass(frozen=True)
class VerifyResult:
    checked_files: int
    mismatches: int

    @property
    def ok(self) -> bool:
        return self.mismatches == 0


@dataclass(frozen=True)
class ObjectInfo:
    size: int


@dataclass(frozen=True)
class ImagePlan:
    legacy_image_id: str
    legacy_patient_id: str
    legacy_study_id: str
    object_path: str
    relative_path: str
    size: int
    sha256_value: str
    deleted: bool
    missing: bool
    status: str
    mapped: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class MigrationPlan:
    patient_rows: list[dict[str, Any]]
    study_rows: list[dict[str, Any]]
    images: list[ImagePlan]
    counts: dict[str, int]

    @property
    def active_images(self) -> list[ImagePlan]:
        return [image for image in self.images if not image.deleted and not image.missing]

    @property
    def deleted_images(self) -> list[ImagePlan]:
        return [image for image in self.images if image.deleted]

    @property
    def missing_images(self) -> list[ImagePlan]:
        return [image for image in self.images if image.missing]


@dataclass(frozen=True)
class RunSummary:
    counts: dict[str, int | bool]
    verify_report: dict[str, Any] | None = None

    def as_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = dict(self.counts)
        if self.verify_report is not None:
            payload["verify"] = self.verify_report
        return payload


def _as_int(value: Any) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _as_bool(value: Any) -> bool:
    try:
        return int(value or 0) == 1
    except (TypeError, ValueError):
        return False


def _as_text(value: Any) -> str | None:
    return None if value is None else str(value)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def manifest_sha256(path: Path) -> str:
    return sha256_file(path)


def read_only_uri(path: Path) -> str:
    return path.resolve().as_uri() + "?mode=ro"


def decode_t_location(raw: Any) -> tuple[list[int], str]:
    """Decode the strict legacy tooth bitstring without guessing semantics."""
    if raw is None:
        raw = ""
    if not isinstance(raw, str):
        raise MigrationError("TLocation must be a string")
    if raw == "":
        return [], "permanent"
    if any(character not in "01" for character in raw):
        raise MigrationError("TLocation contains characters other than 0 and 1")
    if len(raw) == PERMANENT_LENGTH:
        teeth = sorted(
            PERMANENT_SLOTS[index]
            for index in range(1, PERMANENT_LENGTH)
            if raw[index] == "1"
        )
        return teeth, "permanent"
    if len(raw) == DECIDUOUS_LENGTH:
        return [], "legacy-deciduous"
    raise MigrationError(f"unsupported TLocation length {len(raw)}")


def load_manifest(staging_root: Path, manifest_path: Path | None = None) -> dict[str, Any]:
    path = manifest_path or staging_root / "manifest.json"
    if not path.is_file():
        raise StagingVerificationError(f"manifest missing: {path}")
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise StagingVerificationError("manifest is not valid JSON") from exc
    if not isinstance(manifest, dict):
        raise StagingVerificationError("manifest must be a JSON object")
    return manifest


def verify_manifest(staging_root: Path, manifest_path: Path | None = None) -> VerifyResult:
    """Verify every staged hash and size before any network call is made."""
    staging = staging_root.resolve()
    manifest = load_manifest(staging, manifest_path)
    mismatches = 0
    checked = 0

    database = manifest.get("database", {})
    db_relative = str(database.get("relativePath", ""))
    db_path = staging / db_relative
    if not db_path.is_file():
        mismatches += 1
    else:
        checked += 1
        if sha256_file(db_path) != database.get("snapshotSha256"):
            mismatches += 1
        with contextlib.closing(sqlite3.connect(read_only_uri(db_path), uri=True)) as connection:
            integrity = connection.execute("PRAGMA integrity_check").fetchone()[0]
            if integrity != "ok":
                mismatches += 1
            counts = {
                "patients": connection.execute("SELECT COUNT(*) FROM Patient").fetchone()[0],
                "studies": connection.execute("SELECT COUNT(*) FROM Study").fetchone()[0],
                "images": connection.execute("SELECT COUNT(*) FROM Image").fetchone()[0],
            }
            if counts != database.get("counts"):
                mismatches += 1
            max_ids = {
                "patients": connection.execute("SELECT MAX(PatientID) FROM Patient").fetchone()[0],
                "studies": connection.execute("SELECT MAX(StudyID) FROM Study").fetchone()[0],
                "images": connection.execute("SELECT MAX(ImageID) FROM Image").fetchone()[0],
            }
            if "maxIds" in database and max_ids != database["maxIds"]:
                mismatches += 1

    for relative, expected_hash in manifest.get("metadataSha256", {}).items():
        path = staging / str(relative)
        if not path.is_file() or sha256_file(path) != expected_hash:
            mismatches += 1
        else:
            checked += 1

    for entry in manifest.get("files", []):
        relative = str(entry.get("relativePath", ""))
        path = staging / relative
        if entry.get("status") == "missing":
            if path.exists():
                mismatches += 1
            continue
        checked += 1
        if not path.is_file():
            mismatches += 1
            continue
        if sha256_file(path) != entry.get("sha256") or path.stat().st_size != entry.get("bytes"):
            mismatches += 1

    return VerifyResult(checked_files=checked, mismatches=mismatches)


def read_staged_rows(staging_root: Path, manifest: Mapping[str, Any]) -> tuple[list[dict], list[dict], list[dict]]:
    db_path = staging_root.resolve() / str(manifest.get("database", {}).get("relativePath", ""))
    with contextlib.closing(sqlite3.connect(read_only_uri(db_path), uri=True)) as connection:
        connection.row_factory = sqlite3.Row
        patients = [dict(row) for row in connection.execute("SELECT * FROM Patient ORDER BY PatientID")]
        studies = [dict(row) for row in connection.execute("SELECT * FROM Study ORDER BY PatientID, StudyID")]
        images = [
            dict(row)
            for row in connection.execute(
                "SELECT i.*, s.SDeleted AS SDeleted, p.PDeleted AS PDeleted "
                "FROM Image i JOIN Study s ON s.StudyID = i.StudyID "
                "JOIN Patient p ON p.PatientID = i.PatientID ORDER BY i.ImageID"
            )
        ]
    return patients, studies, images


def build_plan(
    staging_root: Path,
    manifest: Mapping[str, Any],
    *,
    base_url: str = "",
    bucket: str = REQUIRED_BUCKET,
) -> MigrationPlan:
    patients, studies, images = read_staged_rows(staging_root, manifest)
    patients_by_id = {_as_int(row.get("PatientID")): row for row in patients}
    file_entries = {
        _as_int(entry.get("legacyImageId")): entry
        for entry in manifest.get("files", [])
    }

    # Patient metadata is metadata only: it is never written to the clinical
    # patient table. The five allowed fields are denormalized onto studies.
    patient_rows = []
    for row in patients:
        first = _as_text(row.get("FirstName"))
        last = _as_text(row.get("LastName"))
        full_name = " ".join(part for part in (first, last) if part) or None
        patient_rows.append(
            {
                "legacy_patient_id": str(_as_int(row.get("PatientID"))),
                "patient_no": _as_text(row.get("PatientNo")),
                "patient_name": full_name,
                "patient_first_name": first,
                "patient_last_name": last,
                "is_deleted": _as_bool(row.get("PDeleted")),
            }
        )

    study_rows = []
    for row in studies:
        patient = patients_by_id.get(_as_int(row.get("PatientID")), {})
        first = _as_text(patient.get("FirstName"))
        last = _as_text(patient.get("LastName"))
        name = " ".join(part for part in (first, last) if part) or None
        study_rows.append(
            {
                "legacy_patient_id": str(_as_int(row.get("PatientID"))),
                "legacy_study_id": str(_as_int(row.get("StudyID"))),
                "paciente_id": _as_text(patient.get("PatientNo")) or str(_as_int(row.get("PatientID"))),
                "patient_no": _as_text(patient.get("PatientNo")),
                "patient_name": name,
                "patient_first_name": first,
                "patient_last_name": last,
                "study_number": f"legacy-{_as_int(row.get('StudyID'))}",
                "directory_name": str(_as_int(row.get("PatientID"))),
                "study_date": _as_text(row.get("StudyDate")),
                "actual_study_date": _as_text(row.get("StudyDate")),
                "s_alignment": _as_text(row.get("SAlignment")),
                "s_description": _as_text(row.get("SDescription")),
                "s_comments": _as_text(row.get("SComments")),
                "is_deleted": _as_bool(row.get("SDeleted")) or _as_bool(patient.get("PDeleted")),
            }
        )

    image_plans = []
    for row in images:
        patient_id = _as_int(row.get("PatientID"))
        study_id = _as_int(row.get("StudyID"))
        image_id = _as_int(row.get("ImageID"))
        entry = file_entries.get(image_id, {})
        file_name = f"{patient_id}-{study_id}-{image_id}.jpg"
        object_path = f"{patient_id}/{study_id}/{file_name}"
        teeth, dentition = decode_t_location(row.get("TLocation"))
        deleted = (
            _as_bool(row.get("IDeleted"))
            or _as_bool(row.get("SDeleted"))
            or _as_bool(row.get("PDeleted"))
            or bool(entry.get("deleted"))
        )
        missing = entry.get("status") == "missing" or not entry.get("sha256")
        public_url = None
        if base_url:
            public_url = (
                f"{base_url.rstrip('/')}/storage/v1/object/public/{bucket}/{object_path}"
            )
        mapped = {
            "legacy_image_id": str(image_id),
            "image_name": file_name,
            "image_path": object_path,
            "public_url": public_url,
            "file_size": _as_int(entry.get("bytes")) or 0,
            "mime_type": "image/jpeg",
            "i_array_pos": _as_int(row.get("IArrayPos")),
            "t_location_raw": _as_text(row.get("TLocation")) or "",
            "teeth_universal": teeth,
            "dentition": dentition,
            "i_comments": _as_text(row.get("IComments")),
            "acquire_mode": _as_int(row.get("AcquireMode")),
            "is_deleted": deleted,
            "image_date": _as_text(row.get("ImageDate")),
            "i_modify_date": _as_text(row.get("IModifyDate")),
        }
        image_plans.append(
            ImagePlan(
                legacy_image_id=str(image_id),
                legacy_patient_id=str(patient_id),
                legacy_study_id=str(study_id),
                object_path=object_path,
                relative_path=str(entry.get("relativePath", "")),
                size=_as_int(entry.get("bytes")) or 0,
                sha256_value=str(entry.get("sha256") or ""),
                deleted=deleted,
                missing=missing,
                status=str(entry.get("status", "missing")),
                mapped=mapped,
            )
        )

    counts = {
        "patients": len(patient_rows),
        "studies": len(study_rows),
        "images": len(image_plans),
    }
    return MigrationPlan(patient_rows, study_rows, image_plans, counts)


def load_state(path: Path, expected_manifest_hash: str) -> dict[str, Any]:
    if not path.is_file():
        return {"schemaVersion": 1, "manifestSha256": expected_manifest_hash, "entries": {}}
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise MigrationError("checkpoint is not valid JSON") from exc
    if state.get("schemaVersion") != 1:
        raise MigrationError("unsupported checkpoint schemaVersion")
    if state.get("manifestSha256") != expected_manifest_hash:
        raise MigrationError("checkpoint manifest hash mismatch")
    state.setdefault("entries", {})
    return state


def write_state(path: Path, state: Mapping[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + f".tmp-{os.getpid()}")
    temp.write_text(
        json.dumps(state, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    os.replace(temp, path)


def _mark(
    state: dict[str, Any],
    key: str,
    state_name: str,
    *,
    remote_id: str | None = None,
    object_path: str | None = None,
    sha256_value: str | None = None,
    attempts: int = 0,
    last_error: str | None = None,
) -> None:
    entry = dict(state["entries"].get(key, {}))
    entry.update(
        {
            "state": state_name,
            "remoteId": remote_id if remote_id is not None else entry.get("remoteId"),
            "objectPath": object_path if object_path is not None else entry.get("objectPath"),
            "sha256": sha256_value if sha256_value is not None else entry.get("sha256"),
            "attempts": max(int(entry.get("attempts") or 0), attempts),
            "lastError": last_error,
            "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        }
    )
    state["entries"][key] = entry


def _is_terminal(state: Mapping[str, Any], key: str, terminal: frozenset[str]) -> bool:
    entry = state["entries"].get(key)
    return bool(entry and entry.get("state") in terminal)


def _batches(rows: Sequence[Any], size: int):
    for start in range(0, len(rows), size):
        yield rows[start : start + size]


def _run_write(action: Callable[[], Any], attempts: int, *, key: str) -> Any:
    try:
        return action()
    except Exception as exc:  # noqa: BLE001 - checkpoint records the error text
        _mark_error = str(exc)
        raise MigrationError(f"{key} failed after {attempts} attempts: {_mark_error}") from exc


def migrate(
    staging_root: Path,
    state_path: Path,
    client: Any,
    *,
    manifest_path: Path | None = None,
    dry_run: bool = False,
    resume: bool = False,
    batch_size: int = DEFAULT_BATCH_SIZE,
    max_retries: int = DEFAULT_MAX_RETRIES,
    base_url: str = "",
    bucket: str = REQUIRED_BUCKET,
    verify_remote: bool = False,
    hash_sample: int | None = None,
    verify_all_hashes: bool = False,
    verify_only: bool = False,
    baseline_counts: Mapping[str, int] | None = None,
) -> RunSummary:
    """Execute the staged migration plan; dry-run and verify-only are read-only."""
    if batch_size < 1:
        raise MigrationError("batch-size must be positive")
    if max_retries < 0:
        raise MigrationError("max-retries must be non-negative")

    verification = verify_manifest(staging_root, manifest_path)
    if not verification.ok:
        raise StagingVerificationError(
            f"staged hash verification failed with {verification.mismatches} mismatches"
        )

    staging = staging_root.resolve()
    manifest = load_manifest(staging, manifest_path)
    manifest_hash = manifest_sha256(manifest_path or staging / "manifest.json")
    state = load_state(state_path, manifest_hash)
    plan = build_plan(staging, manifest, base_url=base_url, bucket=bucket)

    def checkpoint() -> None:
        if not dry_run and not verify_only:
            write_state(state_path, state)

    counts: dict[str, int | bool] = dict(plan.counts)
    counts.update(
        {
            "patients_upserted": 0,
            "patients_metadata_only": len(plan.patient_rows),
            "active_images_to_upload": len(plan.active_images),
            "objects_already_present": 0,
            "objects_uploaded": 0,
            "soft_deleted_metadata_rows": len(plan.deleted_images),
            "soft_deleted_to_upsert": 0,
            "missing_blobs": len(plan.missing_images),
            "failed": sum(1 for entry in state["entries"].values() if entry.get("state") == "failed"),
            "state_written": False,
            "verify_only": verify_only,
        }
    )

    if verify_only:
        if not (verify_remote or hash_sample is not None or verify_all_hashes):
            verify_remote = True
        verify_report = verify_remote_objects(
            plan,
            client,
            hash_sample=hash_sample,
            verify_all_hashes=verify_all_hashes,
            baseline_counts=baseline_counts,
        )
        return RunSummary(counts, verify_report)

    # The clinical patient table is outside the writable allow-list. Patient
    # metadata is denormalized onto dental_studies only; no patient endpoint is
    # ever contacted by this migration.
    pending_studies = [
        row
        for row in plan.study_rows
        if not (
            resume
            and _is_terminal(
                state,
                f"study:{row['legacy_patient_id']}:{row['legacy_study_id']}",
                STUDY_TERMINAL,
            )
        )
    ]
    study_remote: dict[tuple[str, str], str] = {
        tuple(key.split(":", 2)[1:]): str(entry.get("remoteId"))
        for key, entry in state["entries"].items()
        if key.startswith("study:") and entry.get("remoteId")
    }
    if not dry_run:
        for batch in _batches(pending_studies, batch_size):
            result = _run_write(
                lambda rows=batch: client.upsert_studies(rows),
                max_retries,
                key="study upsert",
            )
            for (legacy_patient_id, legacy_study_id), remote_id in result.items():
                key = (str(legacy_patient_id), str(legacy_study_id))
                study_remote[key] = str(remote_id)
                _mark(
                    state,
                    f"study:{key[0]}:{key[1]}",
                    "upserted",
                    remote_id=str(remote_id),
                    attempts=1,
                )
        checkpoint()

    pending_images = [
        image
        for image in plan.images
        if not image.missing
        and not (resume and _is_terminal(state, f"image:{image.legacy_image_id}", IMAGE_TERMINAL))
    ]
    annotations_by_id = (
        client.select_annotations_batch([image.legacy_image_id for image in pending_images])
        if pending_images
        else {}
    )

    image_rows_to_upsert: list[dict[str, Any]] = []
    for image in plan.images:
        key = f"image:{image.legacy_image_id}"
        if resume and _is_terminal(state, key, IMAGE_TERMINAL):
            continue

        if image.missing:
            if not dry_run:
                _mark(state, key, "missing", object_path=image.object_path)
            continue

        annotations = annotations_by_id.get(image.legacy_image_id)
        if annotations is None:
            annotations = annotations_by_id.get(int(image.legacy_image_id))
        mapped = dict(image.mapped)
        mapped["annotations_json"] = annotations if annotations is not None else {}
        mapped["study_id"] = study_remote.get(
            (image.legacy_patient_id, image.legacy_study_id)
        )

        if image.deleted:
            counts["soft_deleted_to_upsert"] += 1
            image_rows_to_upsert.append(mapped)
            if not dry_run:
                _mark(state, key, "skipped_deleted", object_path=image.object_path)
            continue

        head = client.head_object(image.object_path)
        if head is not None and _as_int(head.size) == image.size:
            counts["objects_already_present"] += 1
            if not dry_run:
                _mark(
                    state,
                    key,
                    "uploaded",
                    object_path=image.object_path,
                    sha256_value=image.sha256_value,
                )
        else:
            if not dry_run:
                blob = (staging / image.relative_path).read_bytes()
                if sha256_file_from_bytes(blob) != image.sha256_value:
                    raise StagingVerificationError(
                        f"staged blob changed during migration: {image.object_path}"
                    )
                _run_write(
                    lambda path=image.object_path, payload=blob: client.upload_object(
                        path, payload, "image/jpeg"
                    ),
                    max_retries,
                    key=f"upload {image.object_path}",
                )
                counts["objects_uploaded"] += 1
                _mark(
                    state,
                    key,
                    "uploaded",
                    object_path=image.object_path,
                    sha256_value=image.sha256_value,
                    attempts=1,
                )
                checkpoint()

        image_rows_to_upsert.append(mapped)

    if not dry_run and image_rows_to_upsert:
        for batch in _batches(image_rows_to_upsert, batch_size):
            _run_write(
                lambda rows=batch: client.upsert_images(rows),
                max_retries,
                key="image upsert",
            )
            for row in batch:
                _mark(
                    state,
                    f"image:{row['legacy_image_id']}",
                    "metadata_upserted",
                    object_path=str(row.get("image_path")),
                    attempts=1,
                )
        checkpoint()

    if not dry_run:
        counts["state_written"] = state_path.exists()
    counts["failed"] = sum(
        1 for entry in state["entries"].values() if entry.get("state") == "failed"
    )

    verify_report = None
    if verify_remote or hash_sample is not None or verify_all_hashes:
        verify_report = verify_remote_objects(
            plan,
            client,
            hash_sample=hash_sample,
            verify_all_hashes=verify_all_hashes,
            baseline_counts=baseline_counts,
        )

    return RunSummary(counts, verify_report)


def sha256_file_from_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def verify_remote_objects(
    plan: MigrationPlan,
    client: Any,
    *,
    hash_sample: int | None = None,
    verify_all_hashes: bool = False,
    baseline_counts: Mapping[str, int] | None = None,
) -> dict[str, Any]:
    """HEAD 100% of active objects; optionally hash a deterministic sample."""
    active = plan.active_images
    missing = 0
    length_mismatches = 0
    for image in active:
        head = client.head_object(image.object_path)
        if head is None:
            missing += 1
        elif _as_int(head.size) != image.size:
            length_mismatches += 1

    hash_mismatches = 0
    hashed = 0
    if verify_all_hashes or hash_sample is not None:
        if verify_all_hashes:
            selected = active
        else:
            count = min(max(int(hash_sample or 0), 0), len(active))
            selected = active[:count]
        for image in selected:
            payload = client.get_object(image.object_path)
            hashed += 1
            if len(payload) != image.size or sha256_file_from_bytes(payload) != image.sha256_value:
                hash_mismatches += 1

    deleted_blobs_present = 0
    for image in plan.deleted_images:
        if client.head_object(image.object_path) is not None:
            deleted_blobs_present += 1

    counts = dict(client.table_counts())
    baseline = dict(baseline_counts or {})
    migrated = {
        "studies": plan.counts["studies"],
        "images": plan.counts["images"] - len(plan.missing_images),
    }
    expected = {
        "studies": baseline.get("studies", 0) + migrated["studies"],
        "images": baseline.get("images", 0) + migrated["images"],
    }
    return {
        "checked_objects": len(active),
        "missing": missing,
        "length_mismatches": length_mismatches,
        "hash_checked": hashed,
        "hash_mismatches": hash_mismatches,
        "deleted_blobs_present": deleted_blobs_present,
        "patients_metadata_only": plan.counts["patients"],
        "baseline_counts": baseline,
        "migrated_counts": migrated,
        "table_counts": counts,
        "expected_counts": expected,
        "counts_match": all(counts.get(table) == expected_count for table, expected_count in expected.items()),
    }


class HttpSupabaseClient:
    """urllib-only client for Supabase REST and Storage."""

    def __init__(
        self,
        base_url: str,
        service_key: str,
        *,
        rest_key: str = "",
        bucket: str = REQUIRED_BUCKET,
        max_retries: int = DEFAULT_MAX_RETRIES,
    ) -> None:
        if bucket != REQUIRED_BUCKET:
            raise RemoteError(f"storage bucket must be {REQUIRED_BUCKET}")
        self.base = base_url.rstrip("/")
        self.service_key = service_key
        self.rest_key = rest_key
        self.bucket = bucket
        self.max_retries = max_retries

    def _assert_allowed_request(self, method: str, url: str) -> None:
        """Fail closed unless the request targets the DS-Viewer allow-list."""
        verb = method.upper()
        if verb not in {"GET", "HEAD", "POST"}:
            raise RemoteError("blocked unsupported HTTP method")

        parsed = urllib.parse.urlsplit(url)
        path = parsed.path
        storage_prefix = f"/storage/v1/object/{self.bucket}/"
        if path.startswith(storage_prefix):
            if parsed.query:
                raise RemoteError("blocked unsupported Storage query")
            object_path = path[len(storage_prefix) :]
            if not object_path or any(part in {"", ".", ".."} for part in object_path.split("/")):
                raise RemoteError("blocked invalid Storage object path")
            return

        if path not in REST_CONFLICT_KEYS:
            raise RemoteError("blocked unsupported REST endpoint")
        if verb == "HEAD":
            raise RemoteError("blocked unsupported REST method")

        query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
        if set(query) - REST_QUERY_KEYS[path]:
            raise RemoteError("blocked unsupported REST query")
        if verb == "POST" and (
            set(query) != {"on_conflict"}
            or query.get("on_conflict", [""])[0] != REST_CONFLICT_KEYS[path]
        ):
            raise RemoteError("blocked unsupported REST write query")

    @staticmethod
    def _auth_headers(key: str) -> dict[str, str]:
        headers = {"apikey": key}
        if not key.startswith("sb_"):
            headers["Authorization"] = "Bearer " + key
        return headers

    def _retry_delay(self, attempt: int, retry_after: str | None) -> float:
        if retry_after:
            try:
                return max(0.0, float(retry_after))
            except ValueError:
                pass
        return (0.5 * (2**attempt)) + random.random() * 0.1

    def _request(
        self,
        method: str,
        url: str,
        key: str,
        *,
        payload: bytes | None = None,
        extra_headers: Mapping[str, str] | None = None,
        allow_missing: bool = False,
    ) -> tuple[int, Any, bytes]:
        self._assert_allowed_request(method, url)
        headers = self._auth_headers(key)
        headers["Accept"] = "application/json"
        if payload is not None:
            headers["Content-Type"] = "application/json"
        if extra_headers:
            headers.update(extra_headers)
        request = urllib.request.Request(url, data=payload, headers=headers, method=method)
        attempt = 0
        while True:
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    body = response.read()
                    data = json.loads(body) if body and "json" in response.headers.get("Content-Type", "") else None
                    return response.status, response.headers, data if data is not None else body
            except urllib.error.HTTPError as error:
                status = error.code
                if allow_missing and status in (400, 404):
                    return status, error.headers, error.read()
                retryable = status == 429 or 500 <= status < 600
                if retryable and attempt < self.max_retries:
                    time.sleep(self._retry_delay(attempt, error.headers.get("Retry-After")))
                    attempt += 1
                    continue
                return status, error.headers, error.read()
            except urllib.error.URLError as error:
                if attempt < self.max_retries:
                    time.sleep(self._retry_delay(attempt, None))
                    attempt += 1
                    continue
                raise RemoteError(f"{method} request failed: {type(error.reason).__name__}") from error

    def _storage_key(self, status: int) -> str:
        if status in (401, 403) and self.rest_key:
            return self.rest_key
        return self.service_key

    def head_object(self, object_path: str) -> ObjectInfo | None:
        url = f"{self.base}/storage/v1/object/{self.bucket}/{object_path}"
        status, headers, _ = self._request(
            "HEAD", url, self.service_key, allow_missing=True
        )
        if status in (400, 404):
            status, headers, _ = self._request(
                "HEAD", url, self._storage_key(status), allow_missing=True
            )
        if status in (400, 404):
            return None
        if not 200 <= status < 300:
            raise RemoteError(f"Storage HEAD failed with status {status}")
        length = _as_int(headers.get("Content-Length")) if headers else None
        return ObjectInfo(size=length or 0)

    def get_object(self, object_path: str) -> bytes:
        url = f"{self.base}/storage/v1/object/{self.bucket}/{object_path}"
        status, _, body = self._request("GET", url, self.service_key, allow_missing=True)
        if status in (401, 403):
            status, _, body = self._request("GET", url, self.rest_key, allow_missing=True)
        if not 200 <= status < 300 or not isinstance(body, bytes):
            raise RemoteError(f"Storage GET failed with status {status}")
        return body

    def upload_object(self, object_path: str, payload: bytes, content_type: str = "image/jpeg") -> None:
        url = f"{self.base}/storage/v1/object/{self.bucket}/{object_path}"
        status, _, _ = self._request(
            "POST",
            url,
            self.service_key,
            payload=payload,
            extra_headers={"Content-Type": content_type, "x-upsert": "true"},
        )
        if not 200 <= status < 300:
            raise RemoteError(f"Storage upload failed with status {status}")

    def upsert_studies(self, rows: Sequence[Mapping[str, Any]]) -> dict[tuple[str, str], str]:
        url = f"{self.base}/rest/v1/dental_studies?on_conflict=legacy_patient_id,legacy_study_id"
        body = json.dumps(list(rows), ensure_ascii=False).encode("utf-8")
        status, _, data = self._request(
            "POST",
            url,
            self.service_key,
            payload=body,
            extra_headers={"Prefer": "resolution=merge-duplicates,return=representation"},
        )
        if not 200 <= status < 300 or not isinstance(data, list):
            raise RemoteError(f"study upsert failed with status {status}")
        result: dict[tuple[str, str], str] = {}
        for row in data:
            remote_id = row.get("id")
            if not isinstance(remote_id, str):
                raise RemoteError("study upsert returned no remote id")
            result[(str(row["legacy_patient_id"]), str(row["legacy_study_id"]))] = remote_id
        return result

    def select_annotations_batch(self, legacy_image_ids: Sequence[str | int]) -> dict[str, Any]:
        result: dict[str, Any] = {}
        ids = [str(legacy_image_id) for legacy_image_id in legacy_image_ids]
        for start in range(0, len(ids), 500):
            chunk = ids[start : start + 500]
            query = urllib.parse.urlencode(
                {
                    "select": "legacy_image_id,annotations_json",
                    "legacy_image_id": f"in.({','.join(chunk)})",
                }
            )
            url = f"{self.base}/rest/v1/dental_images?{query}"
            status, _, data = self._request("GET", url, self.service_key)
            if not 200 <= status < 300 or not isinstance(data, list):
                raise RemoteError(f"annotation select failed with status {status}")
            for row in data:
                if row.get("legacy_image_id") is not None:
                    result[str(row["legacy_image_id"])] = row.get("annotations_json") or {}
        return result

    def upsert_images(self, rows: Sequence[Mapping[str, Any]]) -> None:
        url = f"{self.base}/rest/v1/dental_images?on_conflict=legacy_image_id"
        body = json.dumps(list(rows), ensure_ascii=False).encode("utf-8")
        status, _, _ = self._request(
            "POST",
            url,
            self.service_key,
            payload=body,
            extra_headers={"Prefer": "resolution=merge-duplicates"},
        )
        if not 200 <= status < 300:
            raise RemoteError(f"image upsert failed with status {status}")

    def table_counts(self) -> dict[str, int]:
        columns = {
            "studies": ("dental_studies", "legacy_study_id"),
            "images": ("dental_images", "legacy_image_id"),
        }
        counts = {}
        for label, (table, column) in columns.items():
            url = f"{self.base}/rest/v1/{table}?select={column}&limit=0"
            status, headers, _ = self._request(
                "GET", url, self.service_key, extra_headers={"Prefer": "count=exact"}
            )
            if not 200 <= status < 300:
                raise RemoteError(f"count query failed for {table} with status {status}")
            content_range = headers.get("Content-Range", "") if headers else ""
            counts[label] = int(content_range.rsplit("/", 1)[-1]) if "/" in content_range else -1
        return counts


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--staging-root", type=Path, default=DEFAULT_STAGING_ROOT)
    parser.add_argument("--manifest", type=Path, default=None)
    parser.add_argument("--state", type=Path, default=None)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--verify-remote", action="store_true")
    parser.add_argument(
        "--verify-hash-sample",
        type=int,
        nargs="?",
        const=DEFAULT_HASH_SAMPLE,
        default=None,
        metavar="N",
    )
    parser.add_argument("--verify-all-hashes", action="store_true")
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    parser.add_argument("--max-retries", type=int, default=DEFAULT_MAX_RETRIES)
    parser.add_argument("--baseline-studies", type=int, default=None)
    parser.add_argument("--baseline-images", type=int, default=None)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    bucket = os.environ.get("SUPABASE_BUCKET", "")
    if bucket != REQUIRED_BUCKET:
        print(f"SUPABASE_BUCKET must be {REQUIRED_BUCKET}", file=sys.stderr)
        return 2
    base_url = os.environ.get("SUPABASE_URL", "")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not base_url or not service_key:
        print("Supabase credentials are missing from the process environment", file=sys.stderr)
        return 2

    client = HttpSupabaseClient(
        base_url,
        service_key,
        rest_key=os.environ.get("SUPABASE_KEY", ""),
        bucket=bucket,
        max_retries=args.max_retries,
    )
    state_path = args.state or args.staging_root / "upload_state.json"
    verify_requested = bool(
        args.verify_remote or args.verify_hash_sample is not None or args.verify_all_hashes
    )
    # Verification-only flags must never trigger an upload pass.
    verify_only = verify_requested and not (args.dry_run or args.resume)
    baseline_counts: dict[str, int] = {}
    if args.baseline_studies is not None:
        baseline_counts["studies"] = args.baseline_studies
    if args.baseline_images is not None:
        baseline_counts["images"] = args.baseline_images
    if any(value < 0 for value in baseline_counts.values()):
        print("baseline counts must be non-negative", file=sys.stderr)
        return 2
    summary = migrate(
        args.staging_root,
        state_path,
        client,
        manifest_path=args.manifest,
        dry_run=args.dry_run,
        resume=args.resume,
        batch_size=args.batch_size,
        max_retries=args.max_retries,
        base_url=base_url,
        bucket=bucket,
        verify_remote=args.verify_remote,
        hash_sample=args.verify_hash_sample,
        verify_all_hashes=args.verify_all_hashes,
        verify_only=verify_only,
        baseline_counts=baseline_counts,
    )
    print(json.dumps(summary.as_dict(), ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
