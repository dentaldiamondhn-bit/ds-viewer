"""Row-scoped admin extensions on top of the fail-closed Supabase client.

`AdminClient` extends `HttpSupabaseClient` with paginated scoped reads and
row-scoped `PATCH`/`DELETE` limited to the `dental_studies` / `dental_images`
tables. It hard-fails `/rest/v1/patients` for every HTTP method, blocks any
Storage mutation (`DELETE`/`PATCH`/`PUT`), and rejects any request that is
not on the explicit allow-list *before* a socket is opened.

Credentials are supplied by callers from the process environment; nothing in
this module prints or logs credential values.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import sqlite3
import urllib.parse
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping, Sequence

from .supabase_migrate import (
    HttpSupabaseClient,
    RemoteError,
    REQUIRED_BUCKET,
    _as_bool,
    _as_int,
    _as_text,
    decode_t_location,
    read_only_uri,
)

__all__ = [
    "ADMIN_TABLES",
    "PATCH_COLUMNS",
    "DELETE_CHUNK",
    "REQUIRED_BUCKET",
    "AdminError",
    "AdminClient",
    "DedupePlan",
    "read_live_rows",
    "build_study_row",
    "build_image_row",
    "verify_feb_study",
    "build_dedupe_plan",
    "write_backup",
    "run_dedupe",
    "require_env",
]

# Tables this admin client may read, patch, or delete rows on. Never `patients`.
ADMIN_TABLES = frozenset({"dental_studies", "dental_images"})

# Columns each table allows `patch_row` to modify. Everything else is rejected.
PATCH_COLUMNS = {
    "dental_studies": frozenset({"s_comments"}),
    "dental_images": frozenset({"annotations_json", "i_comments", "study_id"}),
}

# Maximum row ids per DELETE request; larger batches are chunked.
DELETE_CHUNK = 50

ADMIN_TABLE_PATHS = frozenset(f"/rest/v1/{table}" for table in ADMIN_TABLES)
PATIENTS_PATH = "/rest/v1/patients"

# GET query keys permitted on admin tables (parent allow-list plus admin extras).
ADMIN_GET_QUERY_KEYS = frozenset(
    {
        "select",
        "limit",
        "offset",
        "id",
        "legacy_patient_id",
        "legacy_study_id",
        "legacy_image_id",
        "study_id",
        "is_deleted",
        "image_path",
    }
)

# Keys `select_rows` manages itself; rejected inside `filters`.
_RESERVED_QUERY_KEYS = frozenset({"select", "limit", "offset"})

_KNOWN_VERBS = frozenset({"GET", "HEAD", "POST", "PATCH", "DELETE"})
_STORAGE_VERBS = frozenset({"GET", "HEAD", "POST"})
_MUTATING_VERBS = frozenset({"PATCH", "DELETE", "PUT"})

_UUID_RE = re.compile(
    r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
)


class AdminError(RuntimeError):
    """Raised when an admin operation's own contract is violated."""


def _is_uuid(value: Any) -> bool:
    """True only for canonical, well-formed UUID strings."""
    if not isinstance(value, str) or not _UUID_RE.fullmatch(value):
        return False
    try:
        parsed = uuid.UUID(value)
    except ValueError:
        return False
    return str(parsed) == value.lower()


def _is_patients_path(path: str) -> bool:
    lowered = path.rstrip("/").lower()
    return lowered == PATIENTS_PATH or lowered.startswith(PATIENTS_PATH + "/")


class AdminClient(HttpSupabaseClient):
    """`HttpSupabaseClient` with a stricter, row-scoped allow-list."""

    # ------------------------------------------------------------------
    # allow-list
    # ------------------------------------------------------------------

    def _assert_allowed_request(self, method: str, url: str) -> None:
        """Fail closed unless the request is explicitly allowed. Raises RemoteError."""
        verb = method.upper()
        parsed = urllib.parse.urlsplit(url)
        path = parsed.path
        query = parsed.query

        # `patients` is hard-blocked for every HTTP method, before any socket.
        if _is_patients_path(path):
            raise RemoteError("blocked patients endpoint")

        if verb not in _KNOWN_VERBS:
            raise RemoteError("blocked unsupported HTTP method")

        # Never send credentials to a different origin.
        self._assert_same_origin(parsed)

        # Storage area: mutations are never allowed; reads/uploads defer to parent.
        if path == "/storage" or path.startswith("/storage/"):
            if verb in _MUTATING_VERBS:
                raise RemoteError("blocked Storage mutation")
            if verb not in _STORAGE_VERBS:
                raise RemoteError("blocked unsupported Storage method")
            super()._assert_allowed_request(verb, url)
            return

        if path not in ADMIN_TABLE_PATHS:
            raise RemoteError("blocked unsupported REST endpoint")

        if verb in {"PATCH", "DELETE"}:
            self._assert_admin_write(verb, path, query)
            return

        if verb == "HEAD":
            raise RemoteError("blocked unsupported REST method")

        if verb == "POST":
            super()._assert_allowed_request(verb, url)
            return

        if verb == "GET":
            keys = set(urllib.parse.parse_qs(query, keep_blank_values=True))
            if keys - ADMIN_GET_QUERY_KEYS:
                raise RemoteError("blocked unsupported REST query")
            return

    def _assert_same_origin(self, parsed: urllib.parse.SplitResult) -> None:
        base = urllib.parse.urlsplit(self.base)
        if parsed.scheme.lower() != base.scheme.lower() or parsed.netloc.lower() != base.netloc.lower():
            raise RemoteError("blocked cross-origin request")

    def _assert_admin_write(self, verb: str, path: str, query: str) -> None:
        table = path[len("/rest/v1/") :]
        if table not in ADMIN_TABLES:
            raise RemoteError("blocked unsupported REST endpoint")

        qs = urllib.parse.parse_qs(query, keep_blank_values=True)
        if set(qs) != {"id"} or len(qs["id"]) != 1:
            raise RemoteError(f"blocked unscoped {verb}: query must be exactly id=...")
        token = qs["id"][0]

        if verb == "PATCH":
            if not token.startswith("eq."):
                raise RemoteError("blocked PATCH without id=eq.<uuid>")
            ids = [token[len("eq.") :]]
        else:  # DELETE
            if token.startswith("eq."):
                ids = [token[len("eq.") :]]
            elif token.startswith("in.(") and token.endswith(")"):
                inner = token[len("in.(") : -1]
                ids = inner.split(",") if inner else []
            else:
                raise RemoteError("blocked DELETE without id=eq.<uuid> or id=in.(<uuid>,...) scope")

        if not ids or len(ids) > DELETE_CHUNK:
            raise RemoteError("blocked row-id count outside 1..DELETE_CHUNK")
        for value in ids:
            if not _is_uuid(value):
                raise RemoteError("blocked malformed row id (well-formed uuid required)")

    # ------------------------------------------------------------------
    # request plumbing: re-validate, incl. PATCH body, before any socket
    # ------------------------------------------------------------------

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
        verb = method.upper()
        self._assert_allowed_request(verb, url)
        if verb == "PATCH":
            self._assert_patch_payload(url, payload)
        return super()._request(
            method,
            url,
            key,
            payload=payload,
            extra_headers=extra_headers,
            allow_missing=allow_missing,
        )

    def _assert_patch_payload(self, url: str, payload: bytes | None) -> None:
        path = urllib.parse.urlsplit(url).path
        table = path[len("/rest/v1/") :] if path.startswith("/rest/v1/") else ""
        if table not in ADMIN_TABLES:
            raise RemoteError("blocked PATCH on non-admin table")
        if payload is None:
            raise RemoteError("blocked empty PATCH body")
        try:
            body = json.loads(payload.decode("utf-8") if isinstance(payload, (bytes, bytearray)) else payload)
        except (ValueError, UnicodeDecodeError, TypeError):
            raise RemoteError("blocked non-JSON PATCH body") from None
        if not isinstance(body, dict) or not body:
            raise RemoteError("blocked empty PATCH body")
        if set(body) - PATCH_COLUMNS[table]:
            raise RemoteError("blocked PATCH on disallowed column")

    # ------------------------------------------------------------------
    # public API
    # ------------------------------------------------------------------

    def select_rows(
        self,
        table: str,
        columns: str = "*",
        *,
        limit: int = 1000,
        offset: int = 0,
        filters: Mapping[str, str] | None = None,
    ) -> list[dict]:
        """Paginated GET; `limit`-sized pages loop until a short page."""
        if table not in ADMIN_TABLES:
            raise RemoteError("blocked unsupported table")
        page_size = _positive_int(limit, "limit")
        current = _nonneg_int(offset, "offset")

        params: dict[str, str] = {"select": columns}
        if filters:
            for key, value in filters.items():
                if key in _RESERVED_QUERY_KEYS:
                    raise AdminError(f"filter key {key!r} is reserved")
                if key not in ADMIN_GET_QUERY_KEYS:
                    raise AdminError(f"filter key {key!r} is not allowed")
                params[str(key)] = str(value)

        results: list[dict] = []
        while True:
            query = urllib.parse.urlencode({**params, "limit": str(page_size), "offset": str(current)})
            url = f"{self.base}/rest/v1/{table}?{query}"
            status, _, data = self._request("GET", url, self.service_key)
            if not 200 <= status < 300 or not isinstance(data, list):
                raise RemoteError(f"select failed for {table} with status {status}")
            results.extend(row for row in data if isinstance(row, dict))
            if len(data) < page_size:
                return results
            current += page_size

    def patch_row(self, table: str, row_id: str, values: Mapping[str, Any]) -> None:
        """`PATCH ?id=eq.<uuid>` with `Prefer: return=minimal`; allow-listed columns only."""
        if table not in ADMIN_TABLES:
            raise RemoteError("blocked unsupported table")
        if not _is_uuid(row_id):
            raise RemoteError("blocked malformed row id (well-formed uuid required)")
        if not isinstance(values, Mapping) or len(values) == 0:
            raise RemoteError("blocked empty PATCH values")
        if set(values) - PATCH_COLUMNS[table]:
            raise RemoteError("blocked PATCH on disallowed column")
        try:
            body = json.dumps(dict(values), ensure_ascii=False).encode("utf-8")
        except (TypeError, ValueError):
            raise RemoteError("blocked non-JSON PATCH values") from None
        url = f"{self.base}/rest/v1/{table}?id=eq.{row_id}"
        status, _, _ = self._request(
            "PATCH",
            url,
            self.service_key,
            payload=body,
            extra_headers={"Prefer": "return=minimal"},
        )
        if not 200 <= status < 300:
            raise RemoteError(f"PATCH failed for {table} with status {status}")

    def delete_rows(self, table: str, row_ids: Sequence[str]) -> int:
        """`DELETE ?id=in.(<uuid>,...)` in chunks of `DELETE_CHUNK`; returns rows deleted."""
        if table not in ADMIN_TABLES:
            raise RemoteError("blocked unsupported table")
        if isinstance(row_ids, str):
            raise AdminError("row_ids must be a sequence of UUID strings, not a single string")
        ids = [str(value) for value in row_ids]
        if not ids:
            raise AdminError("delete_rows requires at least one row id")
        for value in ids:
            if not _is_uuid(value):
                raise RemoteError("blocked malformed row id (well-formed uuid required)")

        total = 0
        for start in range(0, len(ids), DELETE_CHUNK):
            chunk = ids[start : start + DELETE_CHUNK]
            url = f"{self.base}/rest/v1/{table}?id=in.({','.join(chunk)})"
            status, _, data = self._request(
                "DELETE",
                url,
                self.service_key,
                extra_headers={"Prefer": "return=representation"},
            )
            if not 200 <= status < 300 or not isinstance(data, list):
                raise RemoteError(f"DELETE failed for {table} with status {status}")
            total += len(data)
        return total


def _positive_int(value: Any, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise AdminError(f"{name} must be a positive integer")
    return value


def _nonneg_int(value: Any, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise AdminError(f"{name} must be a non-negative integer")
    return value


# ---------------------------------------------------------------------------
# live-DB readers + row builders (field-for-field mirrors of build_plan)
# ---------------------------------------------------------------------------


def read_live_rows(db_path: Path) -> tuple[list[dict], list[dict], list[dict]]:
    """(patients, studies, images) from a live HData.db, opened read-only.

    Images are joined with `SDeleted`/`PDeleted` exactly as `read_staged_rows`.
    """
    with contextlib.closing(sqlite3.connect(read_only_uri(Path(db_path)), uri=True)) as connection:
        connection.row_factory = sqlite3.Row
        patients = [dict(row) for row in connection.execute("SELECT * FROM Patient ORDER BY PatientID")]
        studies = [
            dict(row)
            for row in connection.execute("SELECT * FROM Study ORDER BY PatientID, StudyID")
        ]
        images = [
            dict(row)
            for row in connection.execute(
                "SELECT i.*, s.SDeleted AS SDeleted, p.PDeleted AS PDeleted "
                "FROM Image i JOIN Study s ON s.StudyID = i.StudyID "
                "JOIN Patient p ON p.PatientID = i.PatientID ORDER BY i.ImageID"
            )
        ]
    return patients, studies, images


def build_study_row(row: Mapping[str, Any], patient: Mapping[str, Any]) -> dict[str, Any]:
    """Field-for-field identical to `build_plan`'s study rows."""
    patient_id = _as_int(row.get("PatientID"))
    study_id = _as_int(row.get("StudyID"))
    first = _as_text(patient.get("FirstName"))
    last = _as_text(patient.get("LastName"))
    name = " ".join(part for part in (first, last) if part) or None
    patient_no = _as_text(patient.get("PatientNo"))
    return {
        "legacy_patient_id": str(patient_id),
        "legacy_study_id": str(study_id),
        "paciente_id": patient_no or str(patient_id),
        "patient_no": patient_no,
        "patient_name": name,
        "patient_first_name": first,
        "patient_last_name": last,
        "study_number": f"legacy-{study_id}",
        "directory_name": str(patient_id),
        "study_date": _as_text(row.get("StudyDate")),
        "actual_study_date": _as_text(row.get("StudyDate")),
        "s_alignment": _as_text(row.get("SAlignment")),
        "s_description": _as_text(row.get("SDescription")),
        "s_comments": _as_text(row.get("SComments")),
        "is_deleted": _as_bool(row.get("SDeleted")) or _as_bool(patient.get("PDeleted")),
    }


def build_image_row(
    row: Mapping[str, Any],
    *,
    study_uuid: str,
    file_size: int,
    base_url: str = "",
) -> dict[str, Any]:
    """`build_plan`'s `mapped` dict plus `study_id`, with `file_size` from disk."""
    patient_id = _as_int(row.get("PatientID"))
    study_id = _as_int(row.get("StudyID"))
    image_id = _as_int(row.get("ImageID"))
    file_name = f"{patient_id}-{study_id}-{image_id}.jpg"
    object_path = f"{patient_id}/{study_id}/{file_name}"
    teeth, dentition = decode_t_location(row.get("TLocation"))
    deleted = (
        _as_bool(row.get("IDeleted"))
        or _as_bool(row.get("SDeleted"))
        or _as_bool(row.get("PDeleted"))
    )
    public_url = None
    if base_url:
        public_url = (
            f"{base_url.rstrip('/')}/storage/v1/object/public/{REQUIRED_BUCKET}/{object_path}"
        )
    return {
        "legacy_image_id": str(image_id),
        "image_name": file_name,
        "image_path": object_path,
        "public_url": public_url,
        "file_size": int(file_size),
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
        "study_id": study_uuid,
    }


# ---------------------------------------------------------------------------
# Feb 15 verification
# ---------------------------------------------------------------------------

_IMAGE_PATH_RE = re.compile(r"^(\d+)/(\d+)/(\d+)-(\d+)-(\d+)\.jpg$", re.IGNORECASE)
_LEGACY_PREFIX = "legacy-"


def _norm_component(value: Any) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    try:
        return str(int(text))
    except ValueError:
        return text


def _key_set(keys: Any) -> set[tuple[str, str]]:
    result: set[tuple[str, str]] = set()
    for key in keys or ():
        left, right = key
        result.add((_norm_component(left), _norm_component(right)))
    return result


def _parse_image_path(raw: Any) -> tuple[str, str] | None:
    if not isinstance(raw, str):
        return None
    match = _IMAGE_PATH_RE.fullmatch(raw.strip())
    if not match:
        return None
    patient_id = str(int(match.group(1)))
    study_id = str(int(match.group(2)))
    return patient_id, study_id


def _sid_candidates(study_number: Any) -> list[str]:
    text = "" if study_number is None else str(study_number).strip()
    if not text:
        return []
    out = [text]
    if text.lower().startswith(_LEGACY_PREFIX):
        stripped = text[len(_LEGACY_PREFIX) :].strip()
        if stripped and stripped not in out:
            out.append(stripped)
    return out


def _sid_as_int(study_number: Any) -> int | None:
    for candidate in _sid_candidates(study_number):
        value = _as_int(candidate)
        if value is not None:
            return value
    return None


def verify_feb_study(
    row: Mapping[str, Any],
    *,
    paths_by_uuid: Mapping[str, list[str]],
    legacy_keys: set[tuple[str, str]],
    local_keys: set[tuple[str, str]],
    local_study_ids: set[int],
    patients_no_to_id: Mapping[str, int],
) -> str:
    """One of `"path"`, `"paciente"`, `"study_number"`, `"unverified"`."""
    legacy = _key_set(legacy_keys)
    sid_keys = {key[1] for key in legacy}
    row_id = str(row.get("id") or "")

    # 1. image paths parse to exactly one (PatientID, StudyID) key in legacy_keys
    image_paths = list(paths_by_uuid.get(row_id, []) or [])
    parsed_keys = {key for key in (_parse_image_path(p) for p in image_paths) if key is not None}
    if len(parsed_keys) == 1:
        key = next(iter(parsed_keys))
        if key in legacy:
            return "path"

    study_number_raw = row.get("study_number")
    sid_candidates = _sid_candidates(study_number_raw)
    sid_candidates_norm = {_norm_component(candidate) for candidate in sid_candidates}

    # 2. paciente_id -> PatientNo -> local PatientID + (pid, study_number) in legacy_keys
    paciente_id = "" if row.get("paciente_id") is None else str(row.get("paciente_id")).strip()
    patient_id = patients_no_to_id.get(paciente_id) if paciente_id else None
    if patient_id is not None:
        pid_component = _norm_component(patient_id)
        for sid in sid_candidates_norm:
            if (pid_component, sid) in legacy:
                return "paciente"

    # 3. study_number -> local StudyID + some legacy row carries that legacy_study_id
    numeric_sid = _sid_as_int(study_number_raw)
    local_ints = {value for value in (_as_int(v) for v in local_study_ids) if value is not None}
    local_match = numeric_sid is not None and numeric_sid in local_ints
    if local_match and (sid_candidates_norm & sid_keys):
        return "study_number"

    return "unverified"


# ---------------------------------------------------------------------------
# dedupe plan
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class DedupePlan:
    study_delete_ids: tuple[str, ...] = ()
    image_delete_ids: tuple[str, ...] = ()
    study_patches: tuple[tuple[str, dict], ...] = ()
    image_patches: tuple[tuple[str, dict], ...] = ()
    image_repoints: tuple[tuple[str, str], ...] = ()
    unverified: tuple[dict[str, Any], ...] = ()


_COPY_STUDY_FIELDS = ("s_comments",)
_COPY_IMAGE_FIELDS = ("annotations_json", "i_comments")


def _has_content(value: Any) -> bool:
    return bool(value)


def _find_canonical_study(
    feb_row: Mapping[str, Any],
    verification: str,
    *,
    remote_legacy_studies: list[dict],
    paths_by_uuid: Mapping[str, list[str]],
    patients_no_to_id: Mapping[str, int],
) -> dict | None:
    """Locate the canonical (Gate 4) remote study a verified Feb row duplicates."""
    by_full_key: dict[tuple[str, str], dict] = {}
    by_sid: dict[str, dict] = {}
    for study in remote_legacy_studies:
        sid_component = _norm_component(study.get("legacy_study_id"))
        pid_component = _norm_component(study.get("legacy_patient_id"))
        if not sid_component:
            continue
        by_full_key.setdefault((pid_component, sid_component), study)
        by_sid.setdefault(sid_component, study)

    if verification == "path":
        row_id = str(feb_row.get("id") or "")
        image_paths = list(paths_by_uuid.get(row_id, []) or [])
        parsed_keys = {key for key in (_parse_image_path(p) for p in image_paths) if key is not None}
        if len(parsed_keys) != 1:
            return None
        key = next(iter(parsed_keys))
        return by_full_key.get(key) or by_sid.get(key[1])

    sid_candidates = [_norm_component(c) for c in _sid_candidates(feb_row.get("study_number"))]

    if verification == "paciente":
        paciente_id = "" if feb_row.get("paciente_id") is None else str(feb_row.get("paciente_id")).strip()
        patient_id = patients_no_to_id.get(paciente_id) if paciente_id else None
        pid_component = _norm_component(patient_id) if patient_id is not None else ""
        for sid in sid_candidates:
            if pid_component and (pid_component, sid) in by_full_key:
                return by_full_key[(pid_component, sid)]
            if sid in by_sid:
                return by_sid[sid]
        return None

    if verification == "study_number":
        for sid in sid_candidates:
            if sid in by_sid:
                return by_sid[sid]
        return None

    return None


def build_dedupe_plan(
    remote_studies: list[dict],
    remote_images: list[dict],
    *,
    local_keys: set[tuple[str, str]],
    local_study_ids: set[int],
    patients_no_to_id: Mapping[str, int],
) -> DedupePlan:
    """Compute verified Feb 15 duplicate deletions, content copies, repoints."""
    remote_studies = list(remote_studies)
    remote_images = list(remote_images)

    local_keys_normalized = _key_set(local_keys)
    remote_legacy_studies = [row for row in remote_studies if row.get("legacy_study_id") is not None]
    remote_legacy_keys = {
        (_norm_component(row.get("legacy_patient_id")), _norm_component(row.get("legacy_study_id")))
        for row in remote_legacy_studies
        if _norm_component(row.get("legacy_study_id"))
    }

    # image paths per study uuid
    paths_by_uuid: dict[str, list[str]] = {}
    for image in remote_images:
        image_path = image.get("image_path")
        if isinstance(image_path, str) and image_path:
            study_key = str(image.get("study_id") or "")
            paths_by_uuid.setdefault(study_key, []).append(image_path)

    canonical_images_by_path: dict[str, dict] = {}
    for image in remote_images:
        if image.get("legacy_image_id") is None:
            continue
        image_path = image.get("image_path")
        if isinstance(image_path, str) and image_path:
            canonical_images_by_path.setdefault(image_path, image)

    feb_studies = [row for row in remote_studies if row.get("legacy_study_id") is None]
    feb_images = [row for row in remote_images if row.get("legacy_image_id") is None]

    study_delete_ids: list[str] = []
    image_delete_ids: list[str] = []
    study_patches_accum: dict[str, dict] = {}
    image_patches_accum: dict[str, dict] = {}
    image_repoints: list[tuple[str, str]] = []
    unverified: list[dict[str, Any]] = []

    verified_feb_ids: set[str] = set()
    feb_to_canonical_study: dict[str, str] = {}

    for feb in feb_studies:
        verification = verify_feb_study(
            feb,
            paths_by_uuid=paths_by_uuid,
            legacy_keys=remote_legacy_keys,
            local_keys=local_keys_normalized,
            local_study_ids=local_study_ids,
            patients_no_to_id=patients_no_to_id,
        )
        if verification == "unverified":
            unverified.append(dict(feb))
            continue

        feb_id = str(feb.get("id") or "")
        verified_feb_ids.add(feb_id)
        study_delete_ids.append(feb_id)

        canonical = _find_canonical_study(
            feb,
            verification,
            remote_legacy_studies=remote_legacy_studies,
            paths_by_uuid=paths_by_uuid,
            patients_no_to_id=patients_no_to_id,
        )
        if canonical is None:
            continue
        canonical_id = str(canonical.get("id") or "")
        if not canonical_id:
            continue
        feb_to_canonical_study[feb_id] = canonical_id

        # content copy: Feb value fills a canonical field that currently lacks it
        for field in _COPY_STUDY_FIELDS:
            if _has_content(feb.get(field)) and not _has_content(canonical.get(field)):
                study_patches_accum.setdefault(canonical_id, {})[field] = feb.get(field)

    for feb_image in feb_images:
        image_study_id = str(feb_image.get("study_id") or "")
        if image_study_id not in verified_feb_ids:
            continue
        image_delete_ids.append(str(feb_image.get("id") or ""))

        image_path = feb_image.get("image_path")
        canonical_image = canonical_images_by_path.get(image_path) if isinstance(image_path, str) else None
        if canonical_image is None:
            continue
        canonical_image_id = str(canonical_image.get("id") or "")
        if not canonical_image_id:
            continue
        for field in _COPY_IMAGE_FIELDS:
            if _has_content(feb_image.get(field)) and not _has_content(canonical_image.get(field)):
                image_patches_accum.setdefault(canonical_image_id, {})[field] = feb_image.get(field)

    # repoint canonical images that point at a verified Feb study
    for image in remote_images:
        if image.get("legacy_image_id") is None:
            continue
        image_study_id = str(image.get("study_id") or "")
        canonical_study_id = feb_to_canonical_study.get(image_study_id)
        if canonical_study_id:
            image_repoints.append((str(image.get("id") or ""), canonical_study_id))

    return DedupePlan(
        study_delete_ids=tuple(study_delete_ids),
        image_delete_ids=tuple(image_delete_ids),
        study_patches=tuple(study_patches_accum.items()),
        image_patches=tuple(
            (key, value) for key, value in image_patches_accum.items() if value
        ),
        image_repoints=tuple(image_repoints),
        unverified=tuple(unverified),
    )


# ---------------------------------------------------------------------------
# backup writer
# ---------------------------------------------------------------------------


def write_backup(
    backup_dir: Path,
    *,
    label: str,
    tables: Mapping[str, Sequence[Mapping[str, Any]]],
    now: datetime | None = None,
) -> Path:
    """Write a timestamped JSON backup `<label>-YYYYMMDDTHHMMSSZ.json`; returns path."""
    backup_dir = Path(backup_dir)
    backup_dir.mkdir(parents=True, exist_ok=True)
    created = now if now is not None else datetime.now(timezone.utc)
    stamp = created.strftime("%Y%m%dT%H%M%SZ")
    path = backup_dir / f"{label}-{stamp}.json"
    payload = {
        "createdAt": created.isoformat(),
        "tables": {
            str(name): [dict(row) for row in rows]
            for name, rows in tables.items()
        },
    }
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return path


# ---------------------------------------------------------------------------
# run_dedupe orchestration
# ---------------------------------------------------------------------------

_BACKUP_LABEL = "dedupe"

# Read-only clinic source used for verification conjuncts when present.
DEFAULT_LOCAL_DB_PATH = Path(r"C:\DS Viewer\Data\HData.db")


def _load_local_verification_inputs(
    db_path: Path | None = None,
) -> tuple[set[tuple[str, str]], set[int], dict[str, int]]:
    r"""(local_keys, local_study_ids, patients_no_to_id); empty when no local DB.

    Reads `C:\DS Viewer\Data\HData.db` read-only; never writes. Verification
    keys mirror `build_dedupe_plan`'s normalization inputs.
    """
    path = Path(db_path) if db_path is not None else DEFAULT_LOCAL_DB_PATH
    if not path.is_file():
        return set(), set(), {}

    patients, studies, _images = read_live_rows(path)

    local_keys: set[tuple[str, str]] = set()
    local_study_ids: set[int] = set()
    for study in studies:
        patient_id = _as_int(study.get("PatientID"))
        study_id = _as_int(study.get("StudyID"))
        if patient_id is None or study_id is None:
            continue
        local_keys.add((str(patient_id), str(study_id)))
        local_study_ids.add(study_id)

    patients_no_to_id: dict[str, int] = {}
    for patient in patients:
        patient_no = "" if patient.get("PatientNo") is None else str(patient.get("PatientNo")).strip()
        patient_id = _as_int(patient.get("PatientID"))
        if patient_no and patient_id is not None:
            patients_no_to_id[patient_no] = patient_id

    return local_keys, local_study_ids, patients_no_to_id


def _render_unverified(unverified: Sequence[Mapping[str, Any]]) -> str:
    """Render unverified Feb rows for an AdminError message; nothing printed/logged."""
    rendered = json.dumps(list(unverified), ensure_ascii=False, indent=2, default=str)
    return (
        f"aborting: {len(unverified)} unverified Feb study row(s); nothing was changed. "
        f"Unverified rows:\n{rendered}"
    )


def run_dedupe(client: AdminClient, *, apply: bool, backup_dir: Path) -> dict[str, Any]:
    """Remove verified Feb-15 duplicate rows, backing up everything first.

    Select all remote `dental_studies` / `dental_images` rows → `build_dedupe_plan`
    → abort (`AdminError`, nothing changed) if any Feb study is unverified →
    if `apply`: `write_backup` (full rows of everything to be deleted *and*
    patched) → content-copy `PATCH`es → `study_id` repoint `PATCH`es → delete
    image rows (chunks of `DELETE_CHUNK`) → delete study rows (chunks) →
    re-select for `post_counts`. `apply=False` issues only reads and returns
    planned counts with `backup_path=None` / `post_counts={}`.
    """
    backup_dir = Path(backup_dir)

    remote_studies = client.select_rows("dental_studies")
    remote_images = client.select_rows("dental_images")

    feb_studies_total = sum(1 for row in remote_studies if row.get("legacy_study_id") is None)
    feb_images_total = sum(1 for row in remote_images if row.get("legacy_image_id") is None)

    if feb_studies_total:
        local_keys, local_study_ids, patients_no_to_id = _load_local_verification_inputs()
    else:
        local_keys, local_study_ids, patients_no_to_id = set(), set(), {}

    plan = build_dedupe_plan(
        remote_studies,
        remote_images,
        local_keys=local_keys,
        local_study_ids=local_study_ids,
        patients_no_to_id=patients_no_to_id,
    )

    study_delete_ids = list(plan.study_delete_ids)
    image_delete_ids = list(plan.image_delete_ids)
    study_patches = list(plan.study_patches)
    image_patches = list(plan.image_patches)
    image_repoints = list(plan.image_repoints)

    summary: dict[str, Any] = {
        "feb_studies_total": feb_studies_total,
        "feb_images_total": feb_images_total,
        "verified_studies": len(study_delete_ids),
        "unverified_studies": len(plan.unverified),
        "study_deletes": len(study_delete_ids),
        "image_deletes": len(image_delete_ids),
        "image_copies": len(image_patches),
        "study_copies": len(study_patches),
        "image_repoints": len(image_repoints),
        "backup_path": None,
        "post_counts": {},
    }

    if plan.unverified:
        raise AdminError(_render_unverified(plan.unverified))

    if not apply:
        return summary

    has_mutations = bool(
        study_delete_ids or image_delete_ids or study_patches or image_patches or image_repoints
    )

    if has_mutations:
        # Full original rows for everything to be deleted *and* patched.
        study_backup_ids = set(study_delete_ids) | {row_id for row_id, _ in study_patches}
        image_backup_ids = (
            set(image_delete_ids)
            | {row_id for row_id, _ in image_patches}
            | {image_id for image_id, _ in image_repoints}
        )
        tables = {
            "dental_studies": [
                dict(row)
                for row in remote_studies
                if str(row.get("id") or "") in study_backup_ids
            ],
            "dental_images": [
                dict(row)
                for row in remote_images
                if str(row.get("id") or "") in image_backup_ids
            ],
        }
        backup_path = write_backup(backup_dir, label=_BACKUP_LABEL, tables=tables)
        summary["backup_path"] = backup_path

        # Content-copy PATCHes.
        for row_id, values in study_patches:
            client.patch_row("dental_studies", row_id, values)
        for row_id, values in image_patches:
            client.patch_row("dental_images", row_id, values)

        # `study_id` repoint PATCHes.
        for image_id, canonical_study_id in image_repoints:
            client.patch_row("dental_images", image_id, {"study_id": canonical_study_id})

        # Delete image rows first, then study rows; `delete_rows` chunks internally.
        if image_delete_ids:
            client.delete_rows("dental_images", image_delete_ids)
        if study_delete_ids:
            client.delete_rows("dental_studies", study_delete_ids)

    # Re-select for post-check counts.
    post_studies = client.select_rows("dental_studies")
    post_images = client.select_rows("dental_images")
    summary["post_counts"] = {
        "dental_studies": len(post_studies),
        "dental_images": len(post_images),
    }
    return summary


# ---------------------------------------------------------------------------
# environment
# ---------------------------------------------------------------------------

_REQUIRED_URL_KEY = "SUPABASE_URL"
_REQUIRED_SERVICE_KEY = "SUPABASE_SERVICE_ROLE_KEY"
_REQUIRED_BUCKET_KEY = "SUPABASE_BUCKET"

_ENV_KEY_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


def _load_env_file(env_file: Path) -> None:
    """Parse `KEY=VALUE` lines into `os.environ` (memory only; never echo values)."""
    path = Path(env_file)
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError) as exc:
        raise AdminError(f"cannot read env file: {path}") from exc

    for line_number, raw_line in enumerate(lines, start=1):
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        key, separator, value = raw_line.partition("=")
        key = key.strip()
        if not separator or not key or _ENV_KEY_RE.fullmatch(key) is None:
            raise AdminError(f"invalid env file line {line_number} in {path}")
        try:
            os.environ[key] = value.strip()
        except ValueError as exc:
            raise AdminError(f"invalid env file line {line_number} in {path}") from exc


def require_env(env_file: Path | None = None) -> None:
    """Load `KEY=VALUE` lines from `env_file`, then validate required Supabase env.

    Validates `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and
    `SUPABASE_BUCKET == "diamond_xrays"`. Raises `AdminError`. Errors name
    missing/invalid KEY names only; environment values are never printed.
    """
    if env_file is not None:
        _load_env_file(Path(env_file))

    for key in (_REQUIRED_URL_KEY, _REQUIRED_SERVICE_KEY):
        if not os.environ.get(key, "").strip():
            raise AdminError(f"missing required environment variable: {key}")

    if not os.environ.get(_REQUIRED_BUCKET_KEY, "").strip():
        raise AdminError(f"missing required environment variable: {_REQUIRED_BUCKET_KEY}")
    if os.environ.get(_REQUIRED_BUCKET_KEY) != REQUIRED_BUCKET:
        raise AdminError(f"{_REQUIRED_BUCKET_KEY} must be {REQUIRED_BUCKET}")
