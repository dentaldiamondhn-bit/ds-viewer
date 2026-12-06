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

import json
import re
import urllib.parse
import uuid
from typing import Any, Mapping, Sequence

from .supabase_migrate import HttpSupabaseClient, RemoteError, REQUIRED_BUCKET

__all__ = [
    "ADMIN_TABLES",
    "PATCH_COLUMNS",
    "DELETE_CHUNK",
    "REQUIRED_BUCKET",
    "AdminError",
    "AdminClient",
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
