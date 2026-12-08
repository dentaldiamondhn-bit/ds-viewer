import importlib.util
import json
import os
import re
import sqlite3
import urllib.parse
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pytest

from handy_decoder import supabase_admin as admin
from handy_decoder import supabase_migrate as migrate
from test_supabase_migrate import create_staging

BASE = "https://example.invalid"
KEY = "dummy-key"
STORAGE_PREFIX = f"{BASE}/storage/v1/object/diamond_xrays"

U1 = "11111111-1111-1111-1111-111111111111"
U2 = "22222222-2222-2222-2222-222222222222"
U3 = "33333333-3333-3333-3333-333333333333"
U4 = "44444444-4444-4444-4444-444444444444"
U5 = "55555555-5555-5555-5555-555555555555"

MINIMAL_BODY = b""


class Response:
    def __init__(self, body=b"{}", status=200, headers=None):
        self.status = status
        self.headers = headers or {"Content-Type": "application/json"}
        self._body = body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def read(self):
        return self._body


def make_client(monkeypatch, responder):
    """Real AdminClient + monkeypatched urlopen recorder; returns (client, attempts)."""
    attempts = []

    def fake_urlopen(request, timeout):
        attempts.append(request)
        return responder(request)

    monkeypatch.setattr(migrate.urllib.request, "urlopen", fake_urlopen)
    client = admin.AdminClient(BASE, KEY)
    return client, attempts


def fixed_responder(body, status=200, headers=None):
    return lambda request: Response(body, status=status, headers=headers)


def parsed_url(request):
    return urllib.parse.urlsplit(request.full_url)


def query(request):
    return urllib.parse.parse_qs(parsed_url(request).query, keep_blank_values=True)


# ---------------------------------------------------------------------------
# constants
# ---------------------------------------------------------------------------

def test_admin_tables_and_patch_columns_constants():
    assert admin.ADMIN_TABLES == frozenset({"dental_studies", "dental_images"})
    assert isinstance(admin.ADMIN_TABLES, frozenset)
    assert admin.PATCH_COLUMNS == {
        "dental_studies": frozenset({"s_comments"}),
        "dental_images": frozenset({"annotations_json", "i_comments", "study_id"}),
    }
    assert admin.DELETE_CHUNK == 50
    assert issubclass(admin.AdminError, RuntimeError)
    assert admin.REQUIRED_BUCKET == migrate.REQUIRED_BUCKET == "diamond_xrays"


# ---------------------------------------------------------------------------
# patients hard block
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("verb", ["GET", "POST", "PATCH", "DELETE"])
def test_admin_client_blocks_patients_endpoint_for_verb(monkeypatch, verb):
    client, attempts = make_client(monkeypatch, fixed_responder(b"{}"))

    kwargs = {}
    if verb in {"POST", "PATCH"}:
        kwargs["payload"] = b"{}"

    with pytest.raises(migrate.RemoteError):
        client._request(
            verb,
            f"{BASE}/rest/v1/patients?select=legacy_patient_id",
            KEY,
            **kwargs,
        )

    assert attempts == []


@pytest.mark.parametrize(
    "url",
    [
        f"{BASE}/rest/v1/patients",
        f"{BASE}/rest/v1/patients?id=eq.{U1}",
        f"{BASE}/rest/v1/patients?on_conflict=id",
    ],
)
def test_admin_client_hard_fails_patients_for_every_method(monkeypatch, url):
    client, attempts = make_client(monkeypatch, fixed_responder(b"{}"))

    for verb, kwargs in [
        ("GET", {}),
        ("HEAD", {}),
        ("POST", {"payload": b"{}"}),
        ("PATCH", {"payload": b"{}"}),
        ("PUT", {"payload": b"{}"}),
        ("DELETE", {}),
    ]:
        with pytest.raises(migrate.RemoteError):
            client._request(verb, url, KEY, **kwargs)

    assert attempts == []


def test_admin_client_blocks_patients_writes_via_api(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b""))

    with pytest.raises(migrate.RemoteError):
        client.patch_row("patients", U1, {"s_comments": "x"})
    with pytest.raises(migrate.RemoteError):
        client.delete_rows("patients", [U1])
    with pytest.raises(migrate.RemoteError):
        client.select_rows("patients")

    assert attempts == []


# ---------------------------------------------------------------------------
# storage hard block for mutations
# ---------------------------------------------------------------------------

def test_admin_client_blocks_storage_delete_and_patch(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"{}"))

    for verb in ("DELETE", "PATCH"):
        with pytest.raises(migrate.RemoteError):
            client._request(
                verb,
                f"{STORAGE_PREFIX}/a/b.jpg",
                KEY,
                payload=b"x",
            )

    assert attempts == []


@pytest.mark.parametrize("verb", ["DELETE", "PATCH", "PUT"])
def test_admin_client_blocks_storage_mutations_everywhere(monkeypatch, verb):
    client, attempts = make_client(monkeypatch, fixed_responder(b"{}"))

    with pytest.raises(migrate.RemoteError):
        client._request(
            verb,
            f"{STORAGE_PREFIX}/a/b.jpg",
            KEY,
            payload=b"{}",
        )

    assert attempts == []


# ---------------------------------------------------------------------------
# scoped delete
# ---------------------------------------------------------------------------

def test_admin_client_allows_scoped_delete_on_dental_tables(monkeypatch):
    def responder(request):
        qs = query(request)
        ids = qs["id"][0][len("in.(") : -1].split(",")
        return Response(json.dumps([{"id": i} for i in ids]).encode("utf-8"))

    client, attempts = make_client(monkeypatch, responder)

    assert client.delete_rows("dental_images", [U1, U2]) == 2

    request = attempts[-1]
    assert request.method == "DELETE"
    assert parsed_url(request).path == "/rest/v1/dental_images"
    assert parsed_url(request).query == f"id=in.({U1},{U2})"
    assert query(request) == {"id": [f"in.({U1},{U2})"]}
    # Prefer: return=representation
    header_names = {name.lower(): value for name, value in request.header_items()}
    assert header_names.get("prefer") == "return=representation"


def test_admin_client_blocks_unscoped_delete(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"[]"))

    with pytest.raises(admin.AdminError):
        client.delete_rows("dental_images", [])

    with pytest.raises(migrate.RemoteError):
        client._request(
            "DELETE",
            f"{BASE}/rest/v1/dental_images?legacy_image_id=is.null",
            KEY,
        )

    assert attempts == []


@pytest.mark.parametrize(
    "query_string",
    [
        "",
        "id=is.null",
        "id=in.()",
        f"id=in.({U1},not-a-uuid)",
        f"id=eq.not-a-uuid",
        f"id=neq.{U1}",
        f"id=in.({U1},{U2})&select=id",
        f"legacy_image_id=is.null",
        f"id=in.({U1},{U2})&id=in.({U3})",
    ],
)
def test_admin_client_blocks_malformed_delete_scope(monkeypatch, query_string):
    client, attempts = make_client(monkeypatch, fixed_responder(b"[]"))

    url = f"{BASE}/rest/v1/dental_images"
    if query_string:
        url += "?" + query_string

    with pytest.raises(migrate.RemoteError):
        client._request("DELETE", url, KEY)

    assert attempts == []


def test_admin_client_allows_delete_with_single_eq_uuid(monkeypatch):
    def responder(request):
        return Response(json.dumps([{"id": U1}]).encode("utf-8"))

    client, attempts = make_client(monkeypatch, responder)

    # sanity check that a DELETE with id=eq.<uuid> scoping passes the allow-list
    client._assert_allowed_request("DELETE", f"{BASE}/rest/v1/dental_studies?id=eq.{U1}")

    status, _, data = client._request("DELETE", f"{BASE}/rest/v1/dental_studies?id=eq.{U1}", KEY)

    assert status == 200
    assert data == [{"id": U1}]
    assert len(attempts) == 1
    assert query(attempts[-1]) == {"id": [f"eq.{U1}"]}


def test_admin_client_chunks_delete_batches_over_50(monkeypatch):
    ids = [str(uuid.UUID(int=i)) for i in range(120)]

    def responder(request):
        qs = query(request)
        token = qs["id"][0]
        assert token.startswith("in.(") and token.endswith(")")
        chunk = token[len("in.(") : -1].split(",")
        assert len(chunk) <= admin.DELETE_CHUNK
        return Response(json.dumps([{"id": i} for i in chunk]).encode("utf-8"))

    client, attempts = make_client(monkeypatch, responder)

    total = client.delete_rows("dental_images", ids)

    assert total == 120
    deletes = [r for r in attempts if r.method == "DELETE"]
    assert len(deletes) == 3
    for request in deletes:
        token = query(request)["id"][0]
        chunk = token[len("in.(") : -1].split(",")
        assert 1 <= len(chunk) <= 50
    # every id appears exactly once across chunks
    seen = []
    for request in deletes:
        token = query(request)["id"][0]
        seen.extend(token[len("in.(") : -1].split(","))
    assert sorted(seen) == sorted(ids)


def test_admin_client_rejects_invalid_delete_ids(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"[]"))

    with pytest.raises(migrate.RemoteError):
        client.delete_rows("dental_images", ["not-a-uuid"])

    assert attempts == []


def test_admin_client_rejects_delete_on_unknown_table(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"[]"))

    with pytest.raises(migrate.RemoteError):
        client.delete_rows("dental_patients", [U1])
    with pytest.raises(migrate.RemoteError):
        client.delete_rows("patients", [U1])

    assert attempts == []


# ---------------------------------------------------------------------------
# patch
# ---------------------------------------------------------------------------

def test_admin_client_blocks_patch_with_disallowed_column(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(MINIMAL_BODY, status=204))

    with pytest.raises(migrate.RemoteError):
        client.patch_row("dental_images", U1, {"patient_name": "x"})

    # s_comments is only allowed on dental_studies
    with pytest.raises(migrate.RemoteError):
        client.patch_row("dental_images", U1, {"s_comments": "x"})

    with pytest.raises(migrate.RemoteError):
        client._request(
            "PATCH",
            f"{BASE}/rest/v1/dental_images?id=eq.{U1}",
            KEY,
            payload=b'{"patient_name": "x"}',
        )

    assert attempts == []

    # {"s_comments": "x"} on dental_studies passes
    client.patch_row("dental_studies", U1, {"s_comments": "x"})
    assert len(attempts) == 1
    request = attempts[-1]
    assert request.method == "PATCH"
    assert parsed_url(request).path == "/rest/v1/dental_studies"
    assert query(request) == {"id": [f"eq.{U1}"]}
    header_names = {name.lower(): value for name, value in request.header_items()}
    assert header_names.get("prefer") == "return=minimal"
    assert json.loads(request.data.decode("utf-8")) == {"s_comments": "x"}


def test_admin_client_patch_row_allowed_columns(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(MINIMAL_BODY, status=204))

    client.patch_row("dental_images", U1, {"annotations_json": {"a": 1}, "i_comments": "n", "study_id": U2})
    assert json.loads(attempts[-1].data.decode("utf-8")) == {
        "annotations_json": {"a": 1},
        "i_comments": "n",
        "study_id": U2,
    }


def test_admin_client_blocks_patch_without_row_id(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(MINIMAL_BODY, status=204))

    # PATCH with no query
    with pytest.raises(migrate.RemoteError):
        client._request(
            "PATCH",
            f"{BASE}/rest/v1/dental_images",
            KEY,
            payload=b'{"i_comments": "x"}',
        )

    # PATCH with id=is.null
    with pytest.raises(migrate.RemoteError):
        client._request(
            "PATCH",
            f"{BASE}/rest/v1/dental_images?id=is.null",
            KEY,
            payload=b'{"i_comments": "x"}',
        )

    # PATCH with extra query key
    with pytest.raises(migrate.RemoteError):
        client._request(
            "PATCH",
            f"{BASE}/rest/v1/dental_images?id=eq.{U1}&select=id",
            KEY,
            payload=b'{"i_comments": "x"}',
        )

    # PATCH with malformed id
    with pytest.raises(migrate.RemoteError):
        client._request(
            "PATCH",
            f"{BASE}/rest/v1/dental_images?id=eq.not-a-uuid",
            KEY,
            payload=b'{"i_comments": "x"}',
        )

    assert attempts == []


def test_admin_client_blocks_patch_with_empty_values(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(MINIMAL_BODY, status=204))

    with pytest.raises(migrate.RemoteError):
        client.patch_row("dental_images", U1, {})

    with pytest.raises(migrate.RemoteError):
        client._request(
            "PATCH",
            f"{BASE}/rest/v1/dental_images?id=eq.{U1}",
            KEY,
            payload=b"{}",
        )

    assert attempts == []


def test_admin_client_blocks_patch_with_invalid_row_id(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(MINIMAL_BODY, status=204))

    with pytest.raises(migrate.RemoteError):
        client.patch_row("dental_images", "not-a-uuid", {"i_comments": "x"})

    assert attempts == []


# ---------------------------------------------------------------------------
# scoped select + pagination
# ---------------------------------------------------------------------------

def test_admin_client_blocks_get_with_unknown_query_key(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"[]"))

    with pytest.raises(migrate.RemoteError):
        client._request(
            "GET",
            f"{BASE}/rest/v1/dental_images?select=id&foo=1",
            KEY,
        )
    assert attempts == []

    # offset=1000 succeeds
    client._request("GET", f"{BASE}/rest/v1/dental_images?select=id&offset=1000", KEY)
    assert len(attempts) == 1
    assert query(attempts[-1])["offset"] == ["1000"]


def test_admin_client_blocks_get_on_unknown_path(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"[]"))

    with pytest.raises(migrate.RemoteError):
        client._request("GET", f"{BASE}/rest/v1/dental_studies_extra?select=id", KEY)

    assert attempts == []


def test_admin_client_blocks_unknown_verb(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"{}"))

    for verb in ("PUT", "OPTIONS", "TRACE", "PROPFIND"):
        with pytest.raises(migrate.RemoteError):
            client._request(verb, f"{BASE}/rest/v1/dental_images", KEY, payload=b"{}")

    assert attempts == []


def test_select_rows_returns_single_page(monkeypatch):
    rows = [{"id": U1, "i_comments": "a"}, {"id": U2, "i_comments": "b"}]
    client, attempts = make_client(monkeypatch, fixed_responder(json.dumps(rows).encode("utf-8")))

    result = client.select_rows("dental_images")

    assert result == rows
    request = attempts[-1]
    assert request.method == "GET"
    assert parsed_url(request).path == "/rest/v1/dental_images"
    params = query(request)
    assert params["select"] == ["*"]
    assert params["limit"] == ["1000"]
    assert params["offset"] == ["0"]
    assert len(attempts) == 1


def test_select_rows_paginates_until_short_page(monkeypatch):
    calls = []

    def responder(request):
        params = query(request)
        limit = int(params["limit"][0])
        offset = int(params["offset"][0])
        calls.append((limit, offset))
        if offset == 0:
            return Response(json.dumps([{"id": str(uuid.UUID(int=i))} for i in range(limit)]).encode("utf-8"))
        return Response(json.dumps([{"id": "tail"}]).encode("utf-8"))

    client, attempts = make_client(monkeypatch, responder)

    result = client.select_rows("dental_studies", "id", limit=2)

    assert calls == [(2, 0), (2, 2)]
    assert len(result) == 3
    assert result[-1] == {"id": "tail"}
    assert query(attempts[0])["select"] == ["id"]


def test_select_rows_respects_starting_offset_and_filters(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"[]"))

    result = client.select_rows(
        "dental_images",
        "id,i_comments",
        limit=100,
        offset=1000,
        filters={"study_id": f"eq.{U1}", "is_deleted": "eq.false"},
    )

    assert result == []
    params = query(attempts[-1])
    assert params["offset"] == ["1000"]
    assert params["limit"] == ["100"]
    assert params["select"] == ["id,i_comments"]
    assert params["study_id"] == [f"eq.{U1}"]
    assert params["is_deleted"] == ["eq.false"]
    # query keys stay within the admin allow-list
    client._assert_allowed_request("GET", attempts[-1].full_url)


def test_select_rows_rejects_unknown_table_and_filters(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"[]"))

    with pytest.raises(migrate.RemoteError):
        client.select_rows("patients")
    with pytest.raises((migrate.RemoteError, admin.AdminError)):
        client.select_rows("dental_images", filters={"foo": "1"})
    with pytest.raises((migrate.RemoteError, admin.AdminError)):
        client.select_rows("dental_images", filters={"limit": "5"})

    assert attempts == []


def test_select_rows_rejects_nonpositive_limit(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"[]"))

    with pytest.raises(admin.AdminError):
        client.select_rows("dental_images", limit=0)

    assert attempts == []


# ---------------------------------------------------------------------------
# storage regression: upload + head still work
# ---------------------------------------------------------------------------

def test_admin_client_still_allows_storage_upload_and_head(monkeypatch):
    def responder(request):
        return Response(b"{}", status=200, headers={"Content-Type": "application/json", "Content-Length": "11"})

    client, attempts = make_client(monkeypatch, responder)

    info = client.head_object("a/b.jpg")
    assert info is not None and info.size == 11

    client.upload_object("a/b.jpg", b"jpeg", "image/jpeg")

    methods = {r.method for r in attempts}
    assert "HEAD" in methods and "POST" in methods
    for request in attempts:
        assert parsed_url(request).path.startswith("/storage/v1/object/diamond_xrays/")


# ---------------------------------------------------------------------------
# fail-closed sweep: nothing reaches urlopen
# ---------------------------------------------------------------------------

def test_no_request_reaches_urlopen_when_blocked(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"{}"))

    blocked = [
        ("GET", f"{BASE}/rest/v1/patients?select=id"),
        ("POST", f"{BASE}/rest/v1/patients?on_conflict=id"),
        ("PATCH", f"{BASE}/rest/v1/patients?id=eq.{U1}"),
        ("DELETE", f"{BASE}/rest/v1/patients?id=eq.{U1}"),
        ("PATCH", f"{BASE}/rest/v1/dental_studies"),
        ("PATCH", f"{BASE}/rest/v1/dental_studies?id=is.null"),
        ("PATCH", f"{BASE}/rest/v1/dental_studies?id=eq.{U1}&id=eq.{U2}"),
        ("DELETE", f"{BASE}/rest/v1/dental_images"),
        ("DELETE", f"{BASE}/rest/v1/dental_images?id=is.null"),
        ("DELETE", f"{STORAGE_PREFIX}/a/b.jpg"),
        ("PATCH", f"{STORAGE_PREFIX}/a/b.jpg"),
        ("PUT", f"{STORAGE_PREFIX}/a/b.jpg"),
        ("PUT", f"{BASE}/rest/v1/dental_images?id=eq.{U1}"),
        ("GET", f"{BASE}/rest/v1/dental_images?select=id&foo=1"),
        ("GET", f"{BASE}/rest/v1/other?select=id"),
    ]

    for verb, url in blocked:
        payload = b"{}" if verb in {"POST", "PATCH", "PUT"} else None
        with pytest.raises(migrate.RemoteError):
            client._request(verb, url, KEY, payload=payload)

    assert attempts == []


# ---------------------------------------------------------------------------
# Task 3: row builders, Feb verification, plan builder, backup writer
# ---------------------------------------------------------------------------


def _uuid_n(n: int) -> str:
    return str(uuid.UUID(int=n))


def _manifest(staging) -> dict:
    return json.loads((staging / "manifest.json").read_text(encoding="utf-8"))


def test_study_row_builder_matches_build_plan(tmp_path):
    staging = create_staging(tmp_path)
    manifest = _manifest(staging)
    plan = migrate.build_plan(staging, manifest)
    patients, studies, _images = migrate.read_staged_rows(staging, manifest)
    patients_by_id = {int(row["PatientID"]): row for row in patients}

    assert len(plan.study_rows) == len(studies) == 1
    for plan_row in plan.study_rows:
        local_row = next(
            row for row in studies if int(row["StudyID"]) == int(plan_row["legacy_study_id"])
        )
        patient = patients_by_id.get(int(local_row["PatientID"]), {})
        assert admin.build_study_row(local_row, patient) == plan_row


def test_image_row_builder_matches_build_plan(tmp_path):
    staging = create_staging(tmp_path)
    manifest = _manifest(staging)
    plan = migrate.build_plan(staging, manifest)  # base_url="" -> public_url None
    _patients, _studies, images = migrate.read_staged_rows(staging, manifest)

    plan_image = next(image for image in plan.images if image.legacy_image_id == "10")
    local_row = next(row for row in images if int(row["ImageID"]) == 10)
    manifest_entry = next(
        entry for entry in manifest["files"] if int(entry["legacyImageId"]) == 10
    )
    manifest_bytes = int(manifest_entry["bytes"])

    assert admin.build_image_row(local_row, study_uuid="uuid", file_size=manifest_bytes) == {
        **plan_image.mapped,
        "study_id": "uuid",
    }


def test_verify_feb_study_path_primary():
    result = admin.verify_feb_study(
        {"id": U1, "paciente_id": "no-match", "study_number": "no-match"},
        paths_by_uuid={U1: ["1/2/1-2-3.jpg"]},
        legacy_keys={("1", "2")},
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={},
    )
    assert result == "path"


def test_verify_feb_study_paciente_fallback():
    result = admin.verify_feb_study(
        {"id": U1, "paciente_id": "P-1", "study_number": "73"},
        paths_by_uuid={U1: []},
        legacy_keys={("1", "73")},
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={"P-1": 1},
    )
    assert result == "paciente"


def test_verify_feb_study_study_number_fallback():
    result = admin.verify_feb_study(
        {"id": U1, "paciente_id": "no-match", "study_number": "213"},
        paths_by_uuid={U1: []},
        legacy_keys={("144", "213")},
        local_keys=set(),
        local_study_ids={213},
        patients_no_to_id={},
    )
    assert result == "study_number"


def test_verify_feb_study_unverified_when_no_match():
    result = admin.verify_feb_study(
        {"id": U1, "paciente_id": "no-match", "study_number": "9999"},
        paths_by_uuid={U1: ["999/888/999-888-1.jpg"]},
        legacy_keys={("1", "2")},
        local_keys={("3", "4")},
        local_study_ids={213},
        patients_no_to_id={"P-1": 1},
    )
    assert result == "unverified"


def test_verify_feb_study_local_keys_cannot_satisfy_path_rule():
    result = admin.verify_feb_study(
        {"id": U1, "paciente_id": "no-match", "study_number": "no-match"},
        paths_by_uuid={U1: ["1/2/1-2-3.jpg"]},
        legacy_keys=set(),
        local_keys={("1", "2")},
        local_study_ids=set(),
        patients_no_to_id={},
    )
    assert result == "unverified"


def test_verify_feb_study_study_number_requires_legacy_row_not_local_keys():
    result = admin.verify_feb_study(
        {"id": U1, "paciente_id": "no-match", "study_number": "213"},
        paths_by_uuid={U1: []},
        legacy_keys=set(),
        local_keys={("144", "213")},
        local_study_ids={213},
        patients_no_to_id={},
    )
    assert result == "unverified"


def test_verify_feb_study_legacy_keys_verify_without_local_keys():
    result = admin.verify_feb_study(
        {"id": U1, "paciente_id": "no-match", "study_number": "no-match"},
        paths_by_uuid={U1: ["1/2/1-2-3.jpg"]},
        legacy_keys={("1", "2")},
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={},
    )
    assert result == "path"


def test_build_dedupe_plan_excludes_unverified_studies_and_their_images():
    c1, c2, f1, f2, f3 = (_uuid_n(n) for n in range(1, 6))
    fi1, fi2a, fi2b, fi3 = (_uuid_n(n) for n in range(11, 15))

    remote_studies = [
        {"id": c1, "legacy_patient_id": "1", "legacy_study_id": "10", "study_number": "legacy-10"},
        {"id": c2, "legacy_patient_id": "144", "legacy_study_id": "213", "study_number": "legacy-213"},
        {"id": f1, "legacy_study_id": None, "study_number": "x", "paciente_id": "nope"},
        {"id": f2, "legacy_study_id": None, "study_number": "213", "paciente_id": "nope"},
        {"id": f3, "legacy_study_id": None, "study_number": "nope", "paciente_id": "nope"},
    ]
    remote_images = [
        {"id": fi1, "legacy_image_id": None, "study_id": f1, "image_path": "1/10/1-10-1.jpg"},
        {"id": fi2a, "legacy_image_id": None, "study_id": f2, "image_path": "999/999/999-999-1.jpg"},
        {"id": fi2b, "legacy_image_id": None, "study_id": f2, "image_path": "999/999/999-999-2.jpg"},
        {"id": fi3, "legacy_image_id": None, "study_id": f3, "image_path": "555/555/555-555-1.jpg"},
    ]

    plan = admin.build_dedupe_plan(
        remote_studies,
        remote_images,
        local_keys=set(),
        local_study_ids={10, 213},
        patients_no_to_id={},
    )

    assert sorted(plan.study_delete_ids) == sorted([f1, f2])
    assert len(plan.image_delete_ids) == 3
    assert fi3 not in plan.image_delete_ids
    assert sorted(plan.image_delete_ids) == sorted([fi1, fi2a, fi2b])
    assert len(plan.unverified) == 1
    assert plan.unverified[0]["id"] == f3


def test_build_dedupe_plan_computes_copies_and_repoints():
    canonical_study = _uuid_n(1)
    canonical_image = _uuid_n(2)
    feb_study = _uuid_n(3)
    feb_image = _uuid_n(4)

    remote_studies = [
        {"id": canonical_study, "legacy_patient_id": "1", "legacy_study_id": "10", "study_number": "legacy-10", "s_comments": ""},
        {"id": feb_study, "legacy_study_id": None, "study_number": "x", "paciente_id": "nope", "s_comments": None},
    ]
    remote_images = [
        {
            "id": feb_image,
            "legacy_image_id": None,
            "study_id": feb_study,
            "image_path": "1/10/1-10-1.jpg",
            "annotations_json": {"marks": [{"tooth": 3}]},
            "i_comments": None,
        },
        {
            "id": canonical_image,
            "legacy_image_id": "55",
            "study_id": feb_study,  # canonical image row pointing at a Feb uuid
            "image_path": "1/10/1-10-1.jpg",
            "annotations_json": None,
            "i_comments": "",
        },
    ]

    plan = admin.build_dedupe_plan(
        remote_studies,
        remote_images,
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={},
    )

    assert plan.unverified == ()
    assert plan.study_delete_ids == (feb_study,)
    assert plan.image_delete_ids == (feb_image,)
    assert len(plan.image_patches) == 1
    patched_id, patch = plan.image_patches[0]
    assert patched_id == canonical_image
    assert patch == {"annotations_json": {"marks": [{"tooth": 3}]}}
    assert plan.image_repoints == ((canonical_image, canonical_study),)


def test_write_backup_creates_timestamped_json(tmp_path):
    backup_dir = tmp_path / "backups"
    now = datetime(2026, 2, 15, 12, 30, 45, tzinfo=timezone.utc)
    tables = {
        "dental_studies": [{"id": U1, "s_comments": "note", "extra": None}],
        "dental_images": [{"id": U2, "i_comments": "x", "annotations_json": {"a": 1}}],
    }

    path = admin.write_backup(backup_dir, label="dedupe", tables=tables, now=now)

    assert isinstance(path, Path)
    assert path.parent == backup_dir
    assert path.name == "dedupe-20260215T123045Z.json"
    assert re.fullmatch(r"dedupe-\d{8}T\d{6}Z\.json", path.name)
    payload = json.loads(path.read_text(encoding="utf-8"))
    assert payload["createdAt"]
    assert payload["tables"] == {
        "dental_studies": [{"id": U1, "s_comments": "note", "extra": None}],
        "dental_images": [{"id": U2, "i_comments": "x", "annotations_json": {"a": 1}}],
    }
    assert payload["tables"].keys() == tables.keys()


def test_write_backup_defaults_now_and_creates_dir(tmp_path):
    backup_dir = tmp_path / "nested" / "backups"
    path = admin.write_backup(backup_dir, label="dedupe", tables={"t": []})
    assert path.parent == backup_dir
    assert re.fullmatch(r"dedupe-\d{8}T\d{6}Z\.json", path.name)
    assert json.loads(path.read_text(encoding="utf-8"))["tables"] == {"t": []}


# ---------------------------------------------------------------------------
# Task 4: run_dedupe orchestration
# ---------------------------------------------------------------------------

RUN_DEDUPE_SUMMARY_KEYS = {
    "feb_studies_total",
    "feb_images_total",
    "verified_studies",
    "unverified_studies",
    "study_deletes",
    "image_deletes",
    "image_copies",
    "study_copies",
    "image_repoints",
    "backup_path",
    "post_counts",
}

MUTATING_METHODS = {"POST", "PATCH", "DELETE", "PUT"}


def _files_under(path: Path) -> list[Path]:
    if not path.exists():
        return []
    return [entry for entry in path.rglob("*") if entry.is_file()]


def _verified_remote() -> tuple[list[dict], list[dict]]:
    """1 canonical study + 1 verified Feb twin + 1 canonical image + 1 Feb image."""
    canonical_study = _uuid_n(1)
    feb_study = _uuid_n(2)
    canonical_image = _uuid_n(3)
    feb_image = _uuid_n(4)
    image_path = "1/10/1-10-1.jpg"
    remote_studies = [
        {
            "id": canonical_study,
            "legacy_patient_id": "1",
            "legacy_study_id": "10",
            "study_number": "legacy-10",
            "s_comments": "kept",
            "extra": "canonical-study",
        },
        {
            "id": feb_study,
            "legacy_patient_id": None,
            "legacy_study_id": None,
            "study_number": "x",
            "paciente_id": "nope",
            "s_comments": None,
            "extra": "feb-study",
        },
    ]
    remote_images = [
        {
            "id": canonical_image,
            "legacy_image_id": "55",
            "study_id": canonical_study,
            "image_path": image_path,
            "annotations_json": None,
            "i_comments": "",
            "extra": "canonical-image",
        },
        {
            "id": feb_image,
            "legacy_image_id": None,
            "study_id": feb_study,
            "image_path": image_path,
            "annotations_json": None,
            "i_comments": None,
            "extra": "feb-image",
        },
    ]
    return remote_studies, remote_images


def _canned_responder(remote_studies, remote_images):
    def responder(request):
        method = request.method
        parsed = parsed_url(request)
        path = parsed.path
        if method == "GET":
            if path == "/rest/v1/dental_studies":
                return Response(json.dumps(remote_studies).encode("utf-8"))
            if path == "/rest/v1/dental_images":
                return Response(json.dumps(remote_images).encode("utf-8"))
            return Response(b"[]")
        if method == "PATCH":
            return Response(b"", status=204)
        if method == "DELETE":
            token = query(request).get("id", [""])[0]
            if token.startswith("in.(") and token.endswith(")"):
                inner = token[len("in.(") : -1]
                ids = inner.split(",") if inner else []
            elif token.startswith("eq."):
                ids = [token[len("eq.") :]]
            else:
                ids = []
            return Response(json.dumps([{"id": i} for i in ids]).encode("utf-8"))
        return Response(b"{}")

    return responder


def test_run_dedupe_dry_run_makes_only_get_requests_and_no_backup(tmp_path, monkeypatch):
    remote_studies, remote_images = _verified_remote()
    client, attempts = make_client(monkeypatch, _canned_responder(remote_studies, remote_images))
    backup_dir = tmp_path / "backups"

    summary = admin.run_dedupe(client, apply=False, backup_dir=backup_dir)

    assert set(summary) == RUN_DEDUPE_SUMMARY_KEYS
    assert attempts, "expected at least the initial SELECTs"
    assert {request.method for request in attempts} <= {"GET"}
    assert _files_under(backup_dir) == []
    assert summary["backup_path"] is None
    assert summary["post_counts"] == {}
    assert summary["feb_studies_total"] == 1
    assert summary["feb_images_total"] == 1
    assert summary["verified_studies"] == 1
    assert summary["unverified_studies"] == 0
    assert summary["study_deletes"] == 1
    assert summary["image_deletes"] == 1
    assert summary["image_copies"] == 0
    assert summary["study_copies"] == 0
    assert summary["image_repoints"] == 0


def test_run_dedupe_never_requests_patients(tmp_path, monkeypatch):
    remote_studies, remote_images = _verified_remote()
    client, attempts = make_client(monkeypatch, _canned_responder(remote_studies, remote_images))
    backup_dir = tmp_path / "backups"

    admin.run_dedupe(client, apply=False, backup_dir=backup_dir)
    dry_run_attempts = list(attempts)
    attempts.clear()
    admin.run_dedupe(client, apply=True, backup_dir=backup_dir / "apply")

    all_attempts = dry_run_attempts + list(attempts)
    assert all_attempts
    for request in all_attempts:
        assert "/rest/v1/patients" not in request.full_url


def test_run_dedupe_apply_deletes_only_verified_rows(tmp_path, monkeypatch):
    remote_studies, remote_images = _verified_remote()
    backup_dir = tmp_path / "backups"

    # --- scenario 1: any unverified Feb study aborts before any change ---
    unverified_studies = list(remote_studies)
    unverified_images = list(remote_images)
    unverified_id = _uuid_n(9)
    unverified_studies.append(
        {
            "id": unverified_id,
            "legacy_study_id": None,
            "study_number": "nope",
            "paciente_id": "nope",
            "extra": "unverified-feb",
        }
    )
    unverified_images.append(
        {
            "id": _uuid_n(10),
            "legacy_image_id": None,
            "study_id": unverified_id,
            "image_path": "999/999/999-999-1.jpg",
        }
    )

    client1, attempts1 = make_client(monkeypatch, _canned_responder(unverified_studies, unverified_images))

    with pytest.raises(admin.AdminError) as excinfo:
        admin.run_dedupe(client1, apply=True, backup_dir=backup_dir)

    message = str(excinfo.value)
    assert unverified_id in message
    assert "unverified-feb" in message  # the full row is reported
    mutating = [r for r in attempts1 if r.method in MUTATING_METHODS]
    assert mutating == []
    assert _files_under(backup_dir) == []

    # --- scenario 2: all-verified remote deletes exactly the plan sets ---
    client2, attempts2 = make_client(monkeypatch, _canned_responder(remote_studies, remote_images))
    backup_dir2 = tmp_path / "backups-apply"

    plan = admin.build_dedupe_plan(
        remote_studies,
        remote_images,
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={},
    )
    assert plan.unverified == ()

    summary = admin.run_dedupe(client2, apply=True, backup_dir=backup_dir2)

    assert summary["backup_path"] is not None
    backup_file = Path(summary["backup_path"])
    assert backup_file.is_file()
    backup_doc = json.loads(backup_file.read_text(encoding="utf-8"))
    backup_tables = backup_doc["tables"]

    deleted_ids: dict[str, list[str]] = {"dental_studies": [], "dental_images": []}
    patched_ids: dict[str, list[str]] = {"dental_studies": [], "dental_images": []}
    for request in attempts2:
        parsed = parsed_url(request)
        table = parsed.path[len("/rest/v1/") :]
        if request.method == "DELETE":
            token = query(request)["id"][0]
            assert token.startswith("in.(") and token.endswith(")")
            inner = token[len("in.(") : -1]
            chunk = inner.split(",") if inner else []
            assert 1 <= len(chunk) <= admin.DELETE_CHUNK
            deleted_ids[table].extend(chunk)
        elif request.method == "PATCH":
            patched_ids[table].append(query(request)["id"][0][len("eq.") :])

    assert sorted(deleted_ids["dental_studies"]) == sorted(plan.study_delete_ids)
    assert sorted(deleted_ids["dental_images"]) == sorted(plan.image_delete_ids)
    assert sorted(patched_ids["dental_studies"]) == sorted(row_id for row_id, _ in plan.study_patches)
    assert sorted(patched_ids["dental_images"]) == sorted(
        {row_id for row_id, _ in plan.image_patches} | {row_id for row_id, _ in plan.image_repoints}
    )

    backed_up_studies = {row["id"] for row in backup_tables["dental_studies"]}
    backed_up_images = {row["id"] for row in backup_tables["dental_images"]}
    assert set(deleted_ids["dental_studies"]) <= backed_up_studies
    assert set(deleted_ids["dental_images"]) <= backed_up_images
    # every deleted row's full original content is preserved
    original_studies = {row["id"]: row for row in remote_studies}
    original_images = {row["id"]: row for row in remote_images}
    for row in backup_tables["dental_studies"]:
        assert row == original_studies[row["id"]]
    for row in backup_tables["dental_images"]:
        assert row == original_images[row["id"]]
    # canonical Gate-4 rows are never in a delete set
    for canonical in (row for row in remote_studies if row.get("legacy_study_id") is not None):
        assert canonical["id"] not in deleted_ids["dental_studies"]
    for canonical in (row for row in remote_images if row.get("legacy_image_id") is not None):
        assert canonical["id"] not in deleted_ids["dental_images"]

    assert summary["study_deletes"] == len(plan.study_delete_ids)
    assert summary["image_deletes"] == len(plan.image_delete_ids)
    assert summary["study_copies"] == len(plan.study_patches)
    assert summary["image_copies"] == len(plan.image_patches)
    assert summary["image_repoints"] == len(plan.image_repoints)
    assert summary["post_counts"] == {"dental_studies": len(remote_studies), "dental_images": len(remote_images)}


def test_run_dedupe_apply_orders_backup_then_copies_then_deletes(tmp_path, monkeypatch):
    canonical_study = _uuid_n(1)
    feb_study = _uuid_n(2)
    canonical_image = _uuid_n(3)
    feb_image = _uuid_n(4)
    image_path = "1/10/1-10-1.jpg"

    remote_studies = [
        {
            "id": canonical_study,
            "legacy_patient_id": "1",
            "legacy_study_id": "10",
            "study_number": "legacy-10",
            "s_comments": "",
        },
        {
            "id": feb_study,
            "legacy_study_id": None,
            "study_number": "x",
            "paciente_id": "nope",
            "s_comments": "feb comment",
        },
    ]
    remote_images = [
        {
            "id": canonical_image,
            "legacy_image_id": "55",
            "study_id": feb_study,  # canonical image currently pointing at a Feb study
            "image_path": image_path,
            "annotations_json": None,
            "i_comments": "",
        },
        {
            "id": feb_image,
            "legacy_image_id": None,
            "study_id": feb_study,
            "image_path": image_path,
            "annotations_json": {"marks": [{"tooth": 3}]},
            "i_comments": None,
        },
    ]

    events: list[tuple] = []

    def recording_urlopen(request, timeout):
        events.append(("request", request.method, request.full_url, request.data))
        return _canned_responder(remote_studies, remote_images)(request)

    monkeypatch.setattr(migrate.urllib.request, "urlopen", recording_urlopen)
    client = admin.AdminClient(BASE, KEY)

    real_write_backup = admin.write_backup
    backup_tables_seen: dict[str, list] = {}

    def recording_write_backup(backup_dir, *, label, tables, now=None):
        events.append(("backup", str(backup_dir)))
        backup_tables_seen.update({name: [dict(row) for row in rows] for name, rows in tables.items()})
        return real_write_backup(backup_dir, label=label, tables=tables, now=now)

    monkeypatch.setattr(admin, "write_backup", recording_write_backup)

    backup_dir = tmp_path / "backups"
    summary = admin.run_dedupe(client, apply=True, backup_dir=backup_dir)

    backup_indices = [i for i, event in enumerate(events) if event[0] == "backup"]
    patch_indices = [i for i, event in enumerate(events) if event[0] == "request" and event[1] == "PATCH"]
    delete_indices = [i for i, event in enumerate(events) if event[0] == "request" and event[1] == "DELETE"]
    assert backup_indices and patch_indices and delete_indices, events
    backup_idx = backup_indices[0]
    first_patch_idx = min(patch_indices)
    first_delete_idx = min(delete_indices)
    assert backup_idx < first_patch_idx < first_delete_idx, events
    assert max(patch_indices) < min(delete_indices), events

    # content-copy PATCHes (study + image) precede repoint PATCHes; image deletes precede study deletes
    mutations = [
        event for event in events if event[0] == "request" and event[1] in {"PATCH", "DELETE"}
    ]
    patch_requests = [event for event in mutations if event[1] == "PATCH"]
    study_url = f"{BASE}/rest/v1/dental_studies?id=eq.{canonical_study}"
    image_url = f"{BASE}/rest/v1/dental_images?id=eq.{canonical_image}"
    patch_urls = [event[2] for event in patch_requests]
    assert patch_urls == [study_url, image_url, image_url], patch_urls

    def body_of(event):
        data = event[3]
        return json.loads(data.decode("utf-8")) if isinstance(data, (bytes, bytearray)) else json.loads(data or "{}")

    patch_bodies = [body_of(event) for event in patch_requests]
    assert patch_bodies[0] == {"s_comments": "feb comment"}
    assert patch_bodies[1] == {"annotations_json": {"marks": [{"tooth": 3}]}}
    assert patch_bodies[2] == {"study_id": canonical_study}

    delete_tables_in_order = [
        urllib.parse.urlsplit(event[2]).path for event in mutations if event[1] == "DELETE"
    ]
    assert delete_tables_in_order == ["/rest/v1/dental_images", "/rest/v1/dental_studies"], delete_tables_in_order

    # backup contains everything to be deleted AND patched, full rows
    backed_up_studies = {row["id"] for row in backup_tables_seen.get("dental_studies", [])}
    backed_up_images = {row["id"] for row in backup_tables_seen.get("dental_images", [])}
    assert backed_up_studies == {canonical_study, feb_study}
    assert backed_up_images == {canonical_image, feb_image}
    original_studies = {row["id"]: row for row in remote_studies}
    original_images = {row["id"]: row for row in remote_images}
    for row in backup_tables_seen["dental_studies"]:
        assert row == original_studies[row["id"]]
    for row in backup_tables_seen["dental_images"]:
        assert row == original_images[row["id"]]

    assert summary["backup_path"] is not None
    assert _files_under(backup_dir)


def test_run_dedupe_is_idempotent(tmp_path, monkeypatch):
    canonical_study = _uuid_n(1)
    canonical_image = _uuid_n(2)
    remote_studies = [
        {
            "id": canonical_study,
            "legacy_patient_id": "1",
            "legacy_study_id": "10",
            "study_number": "legacy-10",
            "s_comments": "kept",
        }
    ]
    remote_images = [
        {
            "id": canonical_image,
            "legacy_image_id": "55",
            "study_id": canonical_study,
            "image_path": "1/10/1-10-1.jpg",
        }
    ]

    client, attempts = make_client(monkeypatch, _canned_responder(remote_studies, remote_images))
    backup_dir = tmp_path / "backups"

    summary = admin.run_dedupe(client, apply=True, backup_dir=backup_dir)

    assert summary["feb_studies_total"] == 0
    assert summary["feb_images_total"] == 0
    assert summary["verified_studies"] == 0
    assert summary["unverified_studies"] == 0
    assert summary["study_deletes"] == 0
    assert summary["image_deletes"] == 0
    assert summary["image_copies"] == 0
    assert summary["study_copies"] == 0
    assert summary["image_repoints"] == 0
    assert summary["backup_path"] is None
    assert summary["post_counts"] == {"dental_studies": 1, "dental_images": 1}
    mutating = [r for r in attempts if r.method in MUTATING_METHODS]
    assert mutating == []
    assert _files_under(backup_dir) == []
    assert not backup_dir.exists() or not any(backup_dir.iterdir())


def test_run_dedupe_populates_local_verification_conjuncts(tmp_path, monkeypatch):
    """Feb fallback checks need local read-only conjuncts, not just remote keys."""
    canonical = _uuid_n(1)
    feb = _uuid_n(2)
    remote_studies = [
        {"id": canonical, "legacy_patient_id": "144", "legacy_study_id": "213", "study_number": "legacy-213"},
        {"id": feb, "legacy_study_id": None, "study_number": "213", "paciente_id": "nope"},
    ]
    client, _attempts = make_client(monkeypatch, _canned_responder(remote_studies, []))
    monkeypatch.setattr(admin, "_load_local_verification_inputs", lambda: (set(), {213}, {}))

    summary = admin.run_dedupe(client, apply=False, backup_dir=tmp_path / "backups")

    assert summary["verified_studies"] == 1
    assert summary["unverified_studies"] == 0
    assert summary["study_deletes"] == 1
    assert summary["feb_studies_total"] == 1


def test_load_local_verification_inputs_reads_readonly_local_db(tmp_path):
    staging = create_staging(tmp_path)
    db_path = staging / "Data" / "HData.db"

    local_keys, local_study_ids, patients_no_to_id = admin._load_local_verification_inputs(db_path)

    assert local_keys == {("1", "1")}
    assert local_study_ids == {1}
    assert patients_no_to_id == {"P-1": 1, "P-2": 2}


def test_load_local_verification_inputs_empty_when_db_missing(tmp_path):
    assert admin._load_local_verification_inputs(tmp_path / "missing.db") == (set(), set(), {})


# ---------------------------------------------------------------------------
# Task 5: require_env + scripts/dedupe_feb15_import.py CLI
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parents[2]

CLI_SUMMARY = {
    "feb_studies_total": 0,
    "feb_images_total": 0,
    "verified_studies": 0,
    "unverified_studies": 0,
    "study_deletes": 0,
    "image_deletes": 0,
    "image_copies": 0,
    "study_copies": 0,
    "image_repoints": 0,
    "backup_path": None,
    "post_counts": {},
}


def _load_dedupe_cli():
    """Load scripts/dedupe_feb15_import.py as a module (not pip-installed)."""
    script_path = REPO_ROOT / "scripts" / "dedupe_feb15_import.py"
    spec = importlib.util.spec_from_file_location("dedupe_feb15_import_under_test", script_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _set_valid_supabase_env(monkeypatch, *, secret: str = "dummy-service-role-key"):
    monkeypatch.setenv("SUPABASE_URL", "https://example.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", secret)
    monkeypatch.setenv("SUPABASE_BUCKET", admin.REQUIRED_BUCKET)
    monkeypatch.delenv("SUPABASE_KEY", raising=False)


# ---------------------------------------------------------------------------
# require_env
# ---------------------------------------------------------------------------

def test_require_env_validates_required_keys_and_bucket(monkeypatch):
    _set_valid_supabase_env(monkeypatch)

    admin.require_env()  # no error


def test_require_env_missing_keys_name_key_only(monkeypatch):
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)
    monkeypatch.delenv("SUPABASE_URL", raising=False)

    with pytest.raises(admin.AdminError) as excinfo:
        admin.require_env()

    message = str(excinfo.value)
    assert "SUPABASE_URL" in message
    assert secret not in message
    assert os.environ.get("SUPABASE_SERVICE_ROLE_KEY") != ""  # untouched


def test_require_env_missing_service_role_key_names_key_only(monkeypatch):
    _set_valid_supabase_env(monkeypatch)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)

    with pytest.raises(admin.AdminError) as excinfo:
        admin.require_env()

    message = str(excinfo.value)
    assert "SUPABASE_SERVICE_ROLE_KEY" in message


def test_require_env_rejects_wrong_bucket_without_printing_value(monkeypatch):
    _set_valid_supabase_env(monkeypatch)
    monkeypatch.setenv("SUPABASE_BUCKET", "wrong-bucket-value")

    with pytest.raises(admin.AdminError) as excinfo:
        admin.require_env()

    message = str(excinfo.value)
    assert "SUPABASE_BUCKET" in message
    assert "wrong-bucket-value" not in message


def test_require_env_rejects_missing_bucket(monkeypatch):
    _set_valid_supabase_env(monkeypatch)
    monkeypatch.delenv("SUPABASE_BUCKET", raising=False)

    with pytest.raises(admin.AdminError) as excinfo:
        admin.require_env()

    assert "SUPABASE_BUCKET" in str(excinfo.value)


def test_require_env_reads_env_file_in_memory_only(tmp_path, monkeypatch):
    for key in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_BUCKET", "SUPABASE_KEY"):
        monkeypatch.delenv(key, raising=False)
    env_file = tmp_path / ".env.local"
    original = (
        "# a comment\n"
        "\n"
        "   \n"
        "   # an indented comment\n"
        "SUPABASE_URL=https://example.invalid\n"
        "SUPABASE_SERVICE_ROLE_KEY=file-secret-key\n"
        "SUPABASE_BUCKET=diamond_xrays\n"
        "SUPABASE_KEY=rest-key\n"
    )
    env_file.write_text(original, encoding="utf-8")

    admin.require_env(env_file)

    assert os.environ["SUPABASE_URL"] == "https://example.invalid"
    assert os.environ["SUPABASE_SERVICE_ROLE_KEY"] == "file-secret-key"
    assert os.environ["SUPABASE_BUCKET"] == "diamond_xrays"
    assert os.environ["SUPABASE_KEY"] == "rest-key"
    # in memory only: the file itself is untouched
    assert env_file.read_text(encoding="utf-8") == original


def test_require_env_env_file_value_with_equals_sign(tmp_path, monkeypatch):
    for key in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_BUCKET"):
        monkeypatch.delenv(key, raising=False)
    env_file = tmp_path / ".env"
    env_file.write_text(
        "SUPABASE_URL=https://example.invalid\n"
        "SUPABASE_SERVICE_ROLE_KEY=abc=def==\n"
        "SUPABASE_BUCKET=diamond_xrays\n",
        encoding="utf-8",
    )

    admin.require_env(env_file)

    assert os.environ["SUPABASE_SERVICE_ROLE_KEY"] == "abc=def=="


def test_require_env_missing_env_file_raises_admin_error(tmp_path, monkeypatch):
    _set_valid_supabase_env(monkeypatch)

    with pytest.raises(admin.AdminError):
        admin.require_env(tmp_path / "does-not-exist.env")


def test_require_env_malformed_line_raises_admin_error_without_echoing_content(tmp_path, monkeypatch):
    _set_valid_supabase_env(monkeypatch)
    env_file = tmp_path / ".env"
    env_file.write_text(
        "SUPABASE_URL=https://example.invalid\nthis line is not KEY=VALUE and hides secret-value\n",
        encoding="utf-8",
    )

    with pytest.raises(admin.AdminError) as excinfo:
        admin.require_env(env_file)

    message = str(excinfo.value)
    assert "secret-value" not in message


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def test_dedupe_cli_defaults_to_dry_run(monkeypatch):
    module = _load_dedupe_cli()
    _set_valid_supabase_env(monkeypatch)

    constructed = []
    calls = []

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            constructed.append((args, kwargs))

    def fake_run_dedupe(client, **kwargs):
        calls.append(kwargs)
        return dict(CLI_SUMMARY)

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main([]) == 0
    assert len(calls) == 1
    assert calls[-1]["apply"] is False
    assert calls[-1]["backup_dir"] == Path("scripts/backups/")

    assert module.main(["--apply"]) == 0
    assert len(calls) == 2
    assert calls[-1]["apply"] is True

    # constructed client receives base url + service key + optional rest key
    first_args, first_kwargs = constructed[0]
    assert first_args[0] == "https://example.invalid"
    assert first_args[1] == "dummy-service-role-key"
    assert first_kwargs.get("rest_key", os.environ.get("SUPABASE_KEY", "")) == ""


def test_dedupe_cli_dry_run_flag_is_dry_run(monkeypatch):
    module = _load_dedupe_cli()
    _set_valid_supabase_env(monkeypatch)
    calls = []

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            pass

    def fake_run_dedupe(client, **kwargs):
        calls.append(kwargs)
        return dict(CLI_SUMMARY)

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main(["--dry-run"]) == 0
    assert calls[-1]["apply"] is False


def test_dedupe_cli_rejects_dry_run_plus_apply(monkeypatch):
    module = _load_dedupe_cli()
    _set_valid_supabase_env(monkeypatch)

    called = []
    constructed = []

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            constructed.append((args, kwargs))

    def fake_run_dedupe(client, **kwargs):
        called.append(kwargs)
        return dict(CLI_SUMMARY)

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main(["--dry-run", "--apply"]) == 2
    assert called == []
    assert constructed == []


def test_dedupe_cli_missing_credentials_exits_2_without_constructing_client(monkeypatch, capsys):
    module = _load_dedupe_cli()
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    monkeypatch.setenv("SUPABASE_BUCKET", admin.REQUIRED_BUCKET)

    called = []
    constructed = []

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            constructed.append((args, kwargs))

    def fake_run_dedupe(client, **kwargs):
        called.append(kwargs)
        return dict(CLI_SUMMARY)

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main([]) == 2
    assert called == []
    assert constructed == []

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert "SUPABASE_URL" in output or "SUPABASE_SERVICE_ROLE_KEY" in output


def test_dedupe_cli_never_prints_env_values(monkeypatch, capsys):
    module = _load_dedupe_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)
    monkeypatch.setenv("SUPABASE_URL", "https://user:hunter2@example.invalid")
    monkeypatch.setenv("SUPABASE_KEY", "rest-secret-value")

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            pass

    def fake_run_dedupe(client, **kwargs):
        return dict(CLI_SUMMARY)

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main(["--apply"]) == 0

    captured = capsys.readouterr()
    output = captured.out + captured.err
    for leaked in (secret, "hunter2", "rest-secret-value", "https://user:hunter2@example.invalid"):
        assert leaked not in output


def test_dedupe_cli_admin_error_from_run_dedupe_exits_1(monkeypatch, capsys):
    module = _load_dedupe_cli()
    _set_valid_supabase_env(monkeypatch)

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            pass

    def fake_run_dedupe(client, **kwargs):
        raise admin.AdminError("aborting: 1 unverified Feb study row(s); nothing was changed.\nUnverified rows: ...")

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main([]) == 1

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert "unverified" in output


def test_dedupe_cli_admin_error_never_prints_env_values(monkeypatch, capsys):
    module = _load_dedupe_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            pass

    def fake_run_dedupe(client, **kwargs):
        raise admin.AdminError(f"aborting {secret}\nUnverified rows: {secret}")

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main([]) == 1

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert secret not in output


def test_dedupe_cli_flag_passthrough(monkeypatch, tmp_path):
    module = _load_dedupe_cli()
    _set_valid_supabase_env(monkeypatch)

    constructed = []
    calls = []
    env_files = []

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            constructed.append((args, kwargs))

    def fake_run_dedupe(client, **kwargs):
        calls.append(kwargs)
        return dict(CLI_SUMMARY)

    def fake_require_env(env_file=None):
        env_files.append(env_file)

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)
    monkeypatch.setattr(admin, "require_env", fake_require_env)

    env_file = tmp_path / ".env.local"
    backup_dir = tmp_path / "backups"

    assert (
        module.main(
            [
                "--apply",
                "--env-file", str(env_file),
                "--backup-dir", str(backup_dir),
                "--max-retries", "7",
            ]
        )
        == 0
    )

    assert env_files == [env_file]
    assert calls[-1]["apply"] is True
    assert calls[-1]["backup_dir"] == backup_dir
    _constructed_args, constructed_kwargs = constructed[-1]
    assert constructed_kwargs["max_retries"] == 7


def test_dedupe_cli_summary_output_scrubs_env_values(monkeypatch, capsys, tmp_path):
    module = _load_dedupe_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)
    monkeypatch.setenv("SUPABASE_URL", f"https://example.invalid/{secret}")
    monkeypatch.setenv("SUPABASE_KEY", secret)
    monkeypatch.setenv("SUPABASE_BUCKET", "diamond_xrays")
    backup_dir = tmp_path / f"backups-{secret}"

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            pass

    def fake_run_dedupe(client, **kwargs):
        summary = dict(CLI_SUMMARY)
        summary.update(
            {
                "backup_path": kwargs["backup_dir"] / f"dedupe-{secret}.json",
                "post_counts": {"dental_studies": 350, "dental_images": 2245},
            }
        )
        return summary

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main(["--apply", "--backup-dir", str(backup_dir)]) == 0

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert secret not in output


def test_dedupe_cli_remote_error_from_client_construction_exits_2(monkeypatch, capsys):
    module = _load_dedupe_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    called = []

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            raise migrate.RemoteError(f"construction failed {secret}\nsecond line {secret}")

    def fake_run_dedupe(client, **kwargs):
        called.append(kwargs)
        return dict(CLI_SUMMARY)

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main([]) == 2
    assert called == []

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert secret not in output
    assert "Traceback" not in output
    assert output.strip().startswith("error: ")
    assert len(output.strip().splitlines()) == 1
    assert "construction failed" in output
    assert "second line" not in output


def test_dedupe_cli_remote_error_from_run_dedupe_exits_1(monkeypatch, capsys):
    module = _load_dedupe_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            pass

    def fake_run_dedupe(client, **kwargs):
        raise migrate.RemoteError(f"remote read failed {secret}\nsecond line {secret}")

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main([]) == 1

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert secret not in output
    assert "Traceback" not in output
    assert output.strip().startswith("error: ")
    assert len(output.strip().splitlines()) == 1
    assert "remote read failed" in output
    assert "second line" not in output


def test_dedupe_cli_prints_human_readable_counts(monkeypatch, capsys):
    module = _load_dedupe_cli()
    _set_valid_supabase_env(monkeypatch)

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            pass

    summary = dict(CLI_SUMMARY)
    summary.update(
        {
            "feb_studies_total": 238,
            "feb_images_total": 1761,
            "verified_studies": 238,
            "study_deletes": 238,
            "image_deletes": 1761,
            "backup_path": Path("scripts/backups/dedupe-x.json"),
            "post_counts": {"dental_studies": 350, "dental_images": 2245},
        }
    )

    def fake_run_dedupe(client, **kwargs):
        return summary

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    assert module.main(["--apply"]) == 0

    out = capsys.readouterr().out
    assert "verified_studies=238" in out
    assert "unverified_studies=0" in out
    assert "study_deletes=238" in out
    assert "image_deletes=1,761" in out or "image_deletes=1761" in out
    assert "dental_studies=350" in out
    assert "dental_images=2,245" in out or "dental_images=2245" in out


# ---------------------------------------------------------------------------
# Task 6: run_reconcile + scripts/reconcile_recent_captures.py
# ---------------------------------------------------------------------------

RECONCILE_SUMMARY_KEYS = {
    "studies_to_insert",
    "images_to_insert",
    "uploads_needed",
    "objects_uploaded",
    "objects_already_present",
    "object_repairs",
    "skipped_deleted_images",
    "skipped_deleted_studies",
    "post_counts",
}


def _reconcile_patient(patient_id: int = 249, *, pdeleted: int = 0) -> dict:
    return {
        "PatientID": patient_id,
        "PatientNo": f"P-{patient_id}",
        "FirstName": "Ana",
        "LastName": "Reyes",
        "PDeleted": pdeleted,
    }


def _reconcile_study(study_id: int = 359, patient_id: int = 249, *, sdeleted: int = 0) -> dict:
    return {
        "StudyID": study_id,
        "PatientID": patient_id,
        "StudyDate": "2026-12-04 14:00:00",
        "SAlignment": 0,
        "SDescription": "desc",
        "SComments": "",
        "SDeleted": sdeleted,
    }


def _reconcile_image(
    image_id: int = 2953,
    patient_id: int = 249,
    study_id: int = 359,
    *,
    ideleted: int = 0,
    sdeleted: int = 0,
    pdeleted: int = 0,
) -> dict:
    return {
        "ImageID": image_id,
        "StudyID": study_id,
        "PatientID": patient_id,
        "AcquireMode": 1,
        "IArrayPos": 0,
        "TLocation": "",
        "IComments": None,
        "ImageDate": "2026-12-04 14:43:44",
        "IModifyDate": None,
        "IDeleted": ideleted,
        "SDeleted": sdeleted,
        "PDeleted": pdeleted,
    }


def _make_reconcile_db(
    db_path: Path,
    *,
    patients: list[dict] | None = None,
    studies: list[dict] | None = None,
    images: list[dict] | None = None,
) -> Path:
    """Tmp HData.db with the live schema `read_live_rows` needs; closed before reads."""
    patients = [_reconcile_patient()] if patients is None else patients
    studies = [_reconcile_study()] if studies is None else studies
    images = [] if images is None else images

    connection = sqlite3.connect(db_path)
    try:
        connection.execute(
            "CREATE TABLE Patient ("
            "PatientID INTEGER PRIMARY KEY, PatientNo TEXT, FirstName TEXT, LastName TEXT, "
            "PDeleted INTEGER NOT NULL DEFAULT 0)"
        )
        connection.execute(
            "CREATE TABLE Study ("
            "StudyID INTEGER PRIMARY KEY, PatientID INTEGER NOT NULL, StudyDate TEXT, "
            "SAlignment INTEGER, SDescription TEXT, SComments TEXT, SDeleted INTEGER NOT NULL DEFAULT 0)"
        )
        connection.execute(
            "CREATE TABLE Image ("
            "ImageID INTEGER PRIMARY KEY, StudyID INTEGER NOT NULL, PatientID INTEGER NOT NULL, "
            "AcquireMode INTEGER, IArrayPos INTEGER, TLocation TEXT, IComments TEXT, "
            "ImageDate TEXT, IModifyDate TEXT, IDeleted INTEGER NOT NULL DEFAULT 0)"
        )
        connection.executemany(
            "INSERT INTO Patient (PatientID, PatientNo, FirstName, LastName, PDeleted) "
            "VALUES (:PatientID, :PatientNo, :FirstName, :LastName, :PDeleted)",
            patients,
        )
        connection.executemany(
            "INSERT INTO Study (StudyID, PatientID, StudyDate, SAlignment, SDescription, SComments, SDeleted) "
            "VALUES (:StudyID, :PatientID, :StudyDate, :SAlignment, :SDescription, :SComments, :SDeleted)",
            studies,
        )
        connection.executemany(
            "INSERT INTO Image (ImageID, StudyID, PatientID, AcquireMode, IArrayPos, TLocation, "
            "IComments, ImageDate, IModifyDate, IDeleted) "
            "VALUES (:ImageID, :StudyID, :PatientID, :AcquireMode, :IArrayPos, :TLocation, "
            ":IComments, :ImageDate, :IModifyDate, :IDeleted)",
            images,
        )
        connection.commit()
    finally:
        connection.close()
    return db_path


def _image_object_path(patient_id: int, study_id: int, image_id: int) -> str:
    file_name = f"{patient_id}-{study_id}-{image_id}.jpg"
    return f"{patient_id}/{study_id}/{file_name}"


def _make_image_file(
    images_root: Path,
    patient_id: int = 249,
    study_id: int = 359,
    image_id: int = 2953,
    payload: bytes = b"jpeg-bytes",
) -> Path:
    file_name = f"{patient_id}-{study_id}-{image_id}.jpg"
    local_path = images_root / str(patient_id) / str(study_id) / file_name
    local_path.parent.mkdir(parents=True, exist_ok=True)
    local_path.write_bytes(payload)
    return local_path


def _reconcile_responder(
    remote_studies: list[dict],
    remote_images: list[dict],
    *,
    object_size: int | None = None,
    object_present: bool = True,
):
    def responder(request):
        method = request.method
        path = parsed_url(request).path
        if method == "GET":
            if path == "/rest/v1/dental_studies":
                return Response(json.dumps(remote_studies).encode("utf-8"))
            if path == "/rest/v1/dental_images":
                return Response(json.dumps(remote_images).encode("utf-8"))
            return Response(b"[]")
        if method == "HEAD":
            if not object_present:
                return Response(b"", status=404, headers={})
            headers = {} if object_size is None else {"Content-Length": str(object_size)}
            return Response(b"", headers=headers)
        if method == "POST":
            if path == "/rest/v1/dental_studies":
                body = json.loads(request.data.decode("utf-8")) if request.data else []
                response_rows = [
                    {**row, "id": _uuid_n(100 + index)} for index, row in enumerate(body)
                ]
                return Response(json.dumps(response_rows).encode("utf-8"))
            return Response(b"", status=201)
        return Response(b"")

    return responder


def _reconcile_remote_study(legacy_patient_id="249", legacy_study_id="359", id=None) -> dict:
    return {
        "id": id or _uuid_n(1),
        "legacy_patient_id": legacy_patient_id,
        "legacy_study_id": legacy_study_id,
        "is_deleted": False,
    }


def _reconcile_remote_image(legacy_image_id="2953", *, image_path="249/359/249-359-2953.jpg") -> dict:
    return {
        "id": _uuid_n(3),
        "legacy_image_id": legacy_image_id,
        "image_path": image_path,
        "is_deleted": False,
    }


def test_reconcile_dry_run_issues_no_mutations_and_uploads_nothing(tmp_path, monkeypatch):
    db_path = _make_reconcile_db(
        tmp_path / "HData.db",
        images=[_reconcile_image()],
    )
    images_root = tmp_path / "Images"
    _make_image_file(images_root)
    client, attempts = make_client(monkeypatch, _reconcile_responder([], []))

    summary = admin.run_reconcile(
        client,
        apply=False,
        db_path=db_path,
        images_root=images_root,
        base_url="https://example.invalid",
    )

    assert set(summary) == RECONCILE_SUMMARY_KEYS
    assert attempts, "expected reads"
    assert {request.method for request in attempts} <= {"GET", "HEAD"}
    uploads = [
        request
        for request in attempts
        if request.method == "POST" or request.method in {"PATCH", "DELETE", "PUT"}
    ]
    assert uploads == []
    assert _files_under(tmp_path / "backups") == []
    assert not any("backup" in entry.name.lower() for entry in tmp_path.rglob("*") if entry.is_file())


def test_reconcile_never_requests_patients(tmp_path, monkeypatch):
    db_path = _make_reconcile_db(tmp_path / "HData.db", images=[_reconcile_image()])
    images_root = tmp_path / "Images"
    _make_image_file(images_root)
    client, attempts = make_client(monkeypatch, _reconcile_responder([], []))

    admin.run_reconcile(
        client,
        apply=False,
        db_path=db_path,
        images_root=images_root,
        base_url="",
    )
    dry_run_attempts = list(attempts)
    attempts.clear()
    admin.run_reconcile(
        client,
        apply=True,
        db_path=db_path,
        images_root=images_root,
        base_url="",
    )

    all_attempts = dry_run_attempts + list(attempts)
    assert all_attempts
    for request in all_attempts:
        assert "/rest/v1/patients" not in request.full_url


def test_reconcile_skips_locally_deleted_images(tmp_path):
    active = _reconcile_image(2953)
    deleted = _reconcile_image(2954, ideleted=1)
    plan = admin.build_reconcile_plan(
        [_reconcile_patient()],
        [_reconcile_study()],
        [active, deleted],
        [],
        [],
        images_root=tmp_path,
    )

    assert len(plan.image_jobs) == 1
    assert plan.skipped_deleted_images == 1
    remaining = plan.image_jobs[0][0]
    assert int(remaining["ImageID"]) == 2953


def test_reconcile_inserts_only_missing_studies(tmp_path):
    patient = _reconcile_patient(249)
    studies = [_reconcile_study(359, 249), _reconcile_study(360, 249)]
    remote_studies = [_reconcile_remote_study("249", "359")]

    plan = admin.build_reconcile_plan(
        [patient],
        studies,
        [],
        remote_studies,
        [],
        images_root=tmp_path,
    )

    assert len(plan.study_rows) == 1
    assert plan.study_rows[0]["legacy_patient_id"] == "249"
    assert plan.study_rows[0]["legacy_study_id"] == "360"


def test_reconcile_links_image_study_id_from_upserted_study(tmp_path, monkeypatch):
    db_path = _make_reconcile_db(
        tmp_path / "HData.db",
        patients=[_reconcile_patient(249)],
        studies=[_reconcile_study(359, 249)],
        images=[_reconcile_image(2953, 249, 359)],
    )
    images_root = tmp_path / "Images"
    image_file = _make_image_file(images_root, 249, 359, 2953, payload=b"x" * 12)
    client, attempts = make_client(monkeypatch, _reconcile_responder([], [], object_present=True, object_size=12))

    def fake_upsert_studies(rows):
        assert len(rows) == 1
        assert rows[0]["legacy_patient_id"] == "249"
        assert rows[0]["legacy_study_id"] == "359"
        return {("249", "359"): "uuid-359"}

    monkeypatch.setattr(client, "upsert_studies", fake_upsert_studies)

    summary = admin.run_reconcile(
        client,
        apply=True,
        db_path=db_path,
        images_root=images_root,
        base_url="",
    )

    assert summary["studies_to_insert"] == 1
    image_posts = [
        request
        for request in attempts
        if request.method == "POST" and parsed_url(request).path == "/rest/v1/dental_images"
    ]
    assert len(image_posts) == 1
    image_rows = json.loads(image_posts[0].data.decode("utf-8"))
    assert len(image_rows) == 1
    assert image_rows[0]["study_id"] == "uuid-359"
    assert image_rows[0]["file_size"] == image_file.stat().st_size
    assert image_rows[0]["image_path"] == _image_object_path(249, 359, 2953)


def test_reconcile_skips_upload_when_object_present_with_matching_size(tmp_path, monkeypatch):
    payload = b"matching-size"
    db_path = _make_reconcile_db(tmp_path / "HData.db", images=[_reconcile_image()])
    images_root = tmp_path / "Images"
    _make_image_file(images_root, payload=payload)
    client, attempts = make_client(
        monkeypatch,
        _reconcile_responder(
            [_reconcile_remote_study()],
            [],
            object_present=True,
            object_size=len(payload),
        ),
    )

    summary = admin.run_reconcile(
        client,
        apply=True,
        db_path=db_path,
        images_root=images_root,
        base_url="",
    )

    storage_posts = [
        request
        for request in attempts
        if request.method == "POST" and parsed_url(request).path.startswith("/storage/")
    ]
    assert storage_posts == []
    assert summary["objects_already_present"] == 1
    assert summary["objects_uploaded"] == 0
    assert summary["uploads_needed"] == 0


def test_reconcile_uploads_when_object_missing(tmp_path, monkeypatch):
    payload = b"fresh jpeg payload"
    db_path = _make_reconcile_db(
        tmp_path / "HData.db",
        patients=[_reconcile_patient(249)],
        studies=[_reconcile_study(359, 249)],
        images=[_reconcile_image(2953, 249, 359)],
    )
    images_root = tmp_path / "Images"
    _make_image_file(images_root, 249, 359, 2953, payload=payload)
    client, attempts = make_client(
        monkeypatch,
        _reconcile_responder([_reconcile_remote_study()], [], object_present=False),
    )

    summary = admin.run_reconcile(
        client,
        apply=True,
        db_path=db_path,
        images_root=images_root,
        base_url="",
    )

    storage_posts = [
        request
        for request in attempts
        if request.method == "POST" and parsed_url(request).path.startswith("/storage/")
    ]
    assert len(storage_posts) == 1
    expected_path = _image_object_path(249, 359, 2953)
    assert parsed_url(storage_posts[0]).path == f"/storage/v1/object/diamond_xrays/{expected_path}"
    assert storage_posts[0].data == payload
    header_names = {name.lower(): value for name, value in storage_posts[0].header_items()}
    assert header_names.get("content-type") == "image/jpeg"
    assert summary["objects_uploaded"] == 1
    assert summary["uploads_needed"] == 1


def test_reconcile_is_idempotent(tmp_path, monkeypatch):
    payload = b"already-there"
    db_path = _make_reconcile_db(tmp_path / "HData.db", images=[_reconcile_image()])
    images_root = tmp_path / "Images"
    _make_image_file(images_root, payload=payload)
    remote_studies = [_reconcile_remote_study()]
    remote_images = [_reconcile_remote_image()]
    client, attempts = make_client(
        monkeypatch,
        _reconcile_responder(remote_studies, remote_images, object_present=True, object_size=len(payload)),
    )

    summary = admin.run_reconcile(
        client,
        apply=True,
        db_path=db_path,
        images_root=images_root,
        base_url="",
    )

    mutating = [request for request in attempts if request.method in {"POST", "PATCH", "DELETE", "PUT"}]
    assert mutating == []
    assert summary["studies_to_insert"] == 0
    assert summary["images_to_insert"] == 0
    assert summary["uploads_needed"] == 0
    assert summary["objects_uploaded"] == 0
    assert summary["objects_already_present"] == 0


def test_list_storage_objects_recursive_bucket_walk_uses_readonly_post_listing_when_get_unsupported(monkeypatch):
    listings = {
        "": [{"name": "249", "id": None}],
        "249/": [{"name": "359", "id": None}],
        "249/359/": [{"name": "249-359-2953.jpg", "id": "x"}],
    }

    def responder(request):
        method = request.method
        path = parsed_url(request).path
        if method == "GET":
            return Response(b"", status=404, headers={})
        if method == "POST":
            assert path == "/storage/v1/object/list/diamond_xrays"
            body = json.loads(request.data.decode("utf-8")) if request.data else {}
            prefix = body.get("prefix", "")
            return Response(json.dumps(listings.get(prefix, [])).encode("utf-8"))
        raise AssertionError(f"unexpected method {method}")

    client, attempts = make_client(monkeypatch, responder)

    assert admin._list_storage_objects(client) == ["249/359/249-359-2953.jpg"]
    post_requests = [request for request in attempts if request.method == "POST"]
    assert post_requests
    for request in post_requests:
        assert parsed_url(request).path == "/storage/v1/object/list/diamond_xrays"


def test_reconcile_upserts_images_in_batches_of_100(tmp_path, monkeypatch):
    patients = [_reconcile_patient(1)]
    studies = [_reconcile_study(1, 1)]
    images = [_reconcile_image(image_id=iid, patient_id=1, study_id=1) for iid in range(1, 102)]
    db_path = _make_reconcile_db(tmp_path / "HData.db", patients=patients, studies=studies, images=images)
    images_root = tmp_path / "Images"
    for iid in range(1, 102):
        _make_image_file(images_root, 1, 1, iid, payload=b"x")

    remote_studies = [_reconcile_remote_study("1", "1")]
    client, attempts = make_client(
        monkeypatch,
        _reconcile_responder(remote_studies, [], object_present=True, object_size=1),
    )

    summary = admin.run_reconcile(
        client,
        apply=True,
        db_path=db_path,
        images_root=images_root,
        base_url="",
    )

    image_posts = [
        request
        for request in attempts
        if request.method == "POST" and parsed_url(request).path == "/rest/v1/dental_images"
    ]
    assert len(image_posts) == 2
    batch_sizes = [len(json.loads(request.data.decode("utf-8"))) for request in image_posts]
    assert batch_sizes == [100, 1]
    assert summary["images_to_insert"] == 101


def test_verify_only_mode_performs_no_writes(tmp_path, monkeypatch):
    payload = b"capture"
    db_path = _make_reconcile_db(tmp_path / "HData.db", images=[_reconcile_image()])
    images_root = tmp_path / "Images"
    _make_image_file(images_root, payload=payload)

    remote_studies = [_reconcile_remote_study()]
    remote_images = [_reconcile_remote_image()]
    list_path = "/storage/v1/object/list/diamond_xrays"
    list_only_fields = {"prefix", "limit", "offset", "sortBy"}

    def responder(request):
        method = request.method
        path = parsed_url(request).path
        if method == "GET":
            if path == "/rest/v1/dental_studies":
                return Response(json.dumps(remote_studies).encode("utf-8"))
            if path == "/rest/v1/dental_images":
                return Response(json.dumps(remote_images).encode("utf-8"))
            if path == "/rest/v1/patients":
                return Response(b"[]", headers={"Content-Range": "*/661"})
            if path == list_path:
                # GET listing unsupported: force the read-only POST-listing path.
                return Response(b"", status=404, headers={})
            return Response(b"[]")
        if method == "HEAD":
            return Response(b"", headers={"Content-Length": str(len(payload))})
        if method == "POST":
            if path == list_path:
                return Response(b"[]")
            return Response(b"")
        return Response(b"")

    client, attempts = make_client(monkeypatch, responder)

    report = admin.verify_reconciliation(client, db_path=db_path, images_root=images_root)

    assert isinstance(report, dict)
    assert attempts, "expected requests"

    saw_post_listing = False
    for request in attempts:
        method = request.method
        # No object POST/PUT/PATCH/DELETE anywhere; POST only read-only listing.
        assert method not in {"PUT", "PATCH", "DELETE"}
        if method == "POST":
            saw_post_listing = True
            assert parsed_url(request).path == list_path, f"non-list POST {request.full_url}"
            body = json.loads(request.data.decode("utf-8")) if request.data else {}
            assert isinstance(body, dict)
            assert set(body) == list_only_fields, body
            assert isinstance(body["prefix"], str)
            assert isinstance(body["limit"], int)
            assert isinstance(body["offset"], int)
            assert isinstance(body["sortBy"], dict)
    assert saw_post_listing, "POST listing path was not exercised"


# ---------------------------------------------------------------------------
# Task 6 CLI: scripts/reconcile_recent_captures.py
# ---------------------------------------------------------------------------

def _load_reconcile_cli():
    """Load scripts/reconcile_recent_captures.py as a module (not pip-installed)."""
    script_path = REPO_ROOT / "scripts" / "reconcile_recent_captures.py"
    spec = importlib.util.spec_from_file_location("reconcile_recent_captures_under_test", script_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


RECONCILE_CLI_VERIFY_SUMMARY = {
    "active_studies": 356,
    "active_images": 2278,
    "duplicate_image_path": 0,
    "missing_active_studies": 0,
    "missing_active_images": 0,
    "storage_objects": 2308,
    "patients": 661,
}

RECONCILE_CLI_RUN_SUMMARY = {
    "studies_to_insert": 0,
    "images_to_insert": 0,
    "uploads_needed": 0,
    "objects_uploaded": 0,
    "objects_already_present": 0,
    "skipped_deleted_images": 0,
    "skipped_deleted_studies": 0,
    "post_counts": {},
}


class _FakeReconcileClient:
    def __init__(self, *args, **kwargs):
        pass


def test_reconcile_cli_defaults_to_dry_run_and_paths(monkeypatch, tmp_path):
    module = _load_reconcile_cli()
    _set_valid_supabase_env(monkeypatch)
    called = {}

    def fake_run_reconcile(client, **kwargs):
        called.update(kwargs)
        return dict(RECONCILE_CLI_RUN_SUMMARY)

    monkeypatch.setattr(admin, "AdminClient", _FakeReconcileClient)
    monkeypatch.setattr(admin, "run_reconcile", fake_run_reconcile)

    assert module.main([]) == 0
    assert called["apply"] is False
    assert called["db_path"] == Path(r"C:\DS Viewer\Data\HData.db")
    assert called["images_root"] == Path(r"C:\DS Viewer\Images")
    assert called["base_url"] == os.environ["SUPABASE_URL"].rstrip("/")


def test_reconcile_cli_apply_dry_run_mutually_exclusive(monkeypatch):
    module = _load_reconcile_cli()
    called = []
    constructed = []

    def fake_run_reconcile(client, **kwargs):
        called.append(kwargs)
        return dict(RECONCILE_CLI_RUN_SUMMARY)

    class RecordingClient(_FakeReconcileClient):
        def __init__(self, *args, **kwargs):
            constructed.append((args, kwargs))

    monkeypatch.setattr(admin, "AdminClient", RecordingClient)
    monkeypatch.setattr(admin, "run_reconcile", fake_run_reconcile)

    assert module.main(["--apply", "--dry-run"]) == 2
    assert called == []
    assert constructed == []


def test_reconcile_cli_apply_flag(monkeypatch):
    module = _load_reconcile_cli()
    _set_valid_supabase_env(monkeypatch)
    called = {}

    def fake_run_reconcile(client, **kwargs):
        called.update(kwargs)
        return dict(RECONCILE_CLI_RUN_SUMMARY)

    monkeypatch.setattr(admin, "AdminClient", _FakeReconcileClient)
    monkeypatch.setattr(admin, "run_reconcile", fake_run_reconcile)

    assert module.main(["--apply"]) == 0
    assert called["apply"] is True


def test_reconcile_cli_verify_only_implies_no_writes_even_with_apply(monkeypatch, tmp_path, capsys):
    module = _load_reconcile_cli()
    _set_valid_supabase_env(monkeypatch)
    called = {}
    run_called = []

    def fake_verify(client, **kwargs):
        called.update(kwargs)
        return dict(RECONCILE_CLI_VERIFY_SUMMARY)

    def fake_run_reconcile(client, **kwargs):
        run_called.append(kwargs)
        return dict(RECONCILE_CLI_RUN_SUMMARY)

    monkeypatch.setattr(admin, "AdminClient", _FakeReconcileClient)
    monkeypatch.setattr(admin, "verify_reconciliation", fake_verify)
    monkeypatch.setattr(admin, "run_reconcile", fake_run_reconcile)

    db = tmp_path / "HData.db"
    images_root = tmp_path / "Images"
    assert module.main(["--verify-only", "--apply", "--db", str(db), "--images-root", str(images_root)]) == 0

    assert run_called == []
    assert called["db_path"] == db
    assert called["images_root"] == images_root
    out = capsys.readouterr().out
    assert "mode=verify-only" in out
    assert "active_studies=356" in out


def test_reconcile_cli_flag_passthrough_and_secret_scrubbing(monkeypatch, tmp_path, capsys):
    module = _load_reconcile_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)
    monkeypatch.setenv("SUPABASE_KEY", "rest-secret-value")
    monkeypatch.setenv("SUPABASE_URL", f"https://{secret}.example.invalid")
    called = {}
    constructed = []

    class RecordingClient(_FakeReconcileClient):
        def __init__(self, *args, **kwargs):
            constructed.append((args, kwargs))

    def fake_run_reconcile(client, **kwargs):
        called.update(kwargs)
        return {
            **RECONCILE_CLI_RUN_SUMMARY,
            "post_counts": {"dental_studies": secret},
            "extra_note": secret,  # not printed anyway
        }

    env_file = tmp_path / ".env.local"
    env_file.write_text("", encoding="utf-8")

    monkeypatch.setattr(admin, "AdminClient", RecordingClient)
    monkeypatch.setattr(admin, "run_reconcile", fake_run_reconcile)

    assert (
        module.main(
            [
                "--apply",
                "--env-file",
                str(env_file),
                "--db",
                str(tmp_path / "HData.db"),
                "--images-root",
                str(tmp_path / "Images"),
                "--max-retries",
                "7",
            ]
        )
        == 0
    )

    assert constructed
    args, kwargs = constructed[0]
    assert kwargs["max_retries"] == 7 or (len(args) >= 1 and kwargs.get("max_retries") == 7)
    out = capsys.readouterr().out
    assert secret not in out
    assert "rest-secret-value" not in out


def test_reconcile_cli_argparse_errors_scrubbed(monkeypatch, capsys):
    module = _load_reconcile_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    with pytest.raises(SystemExit) as excinfo:
        module.main(["--apply", "--dry-run", secret])
    assert excinfo.value.code == 2

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert secret not in output
    assert "[redacted]" in output
    assert "unrecognized arguments" in output


def test_reconcile_cli_error_output_scrubbed(monkeypatch, capsys):
    module = _load_reconcile_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    class FakeAdminClient(_FakeReconcileClient):
        pass

    def fake_run_reconcile(client, **kwargs):
        raise migrate.RemoteError(f"remote read failed {secret}\nsecond line {secret}")

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_reconcile", fake_run_reconcile)

    assert module.main([]) == 1

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert secret not in output
    assert "Traceback" not in output
    assert len(output.strip().splitlines()) == 1


def test_reconcile_cli_missing_jpeg_apply_exit1_scrubbed(monkeypatch, tmp_path, capsys):
    module = _load_reconcile_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    db_path = _make_reconcile_db(
        tmp_path / "HData.db",
        patients=[_reconcile_patient(249)],
        studies=[_reconcile_study(359, 249)],
        images=[_reconcile_image(2953, 249, 359)],
    )
    images_root = tmp_path / "Images"
    missing_file = images_root / "249" / "359" / "249-359-2953.jpg"
    assert not missing_file.exists()

    client, _attempts = make_client(
        monkeypatch,
        _reconcile_responder([_reconcile_remote_study("249", "359")], []),
    )
    monkeypatch.setattr(admin, "AdminClient", lambda *args, **kwargs: client)

    result = module.main(
        [
            "--apply",
            "--db",
            str(db_path),
            "--images-root",
            str(images_root),
        ]
    )

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert result == 1
    assert output.strip().startswith("error: ")
    assert len(output.strip().splitlines()) == 1
    assert "Traceback" not in output
    assert secret not in output
    assert str(missing_file) in output or missing_file.name in output
    assert missing_file.name in output


def test_reconcile_cli_missing_db_dry_run_exit1_scrubbed(monkeypatch, tmp_path, capsys):
    module = _load_reconcile_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    missing_db = tmp_path / secret / "HData.db"
    images_root = tmp_path / "Images"

    class FakeAdminClient(_FakeReconcileClient):
        pass

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)

    result = module.main(
        [
            "--dry-run",
            "--db",
            str(missing_db),
            "--images-root",
            str(images_root),
        ]
    )

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert result == 1
    assert output.strip().startswith("error: ")
    assert len(output.strip().splitlines()) == 1
    assert "Traceback" not in output
    assert secret not in output


def test_reconcile_cli_corrupt_db_verify_only_exit1_scrubbed(monkeypatch, tmp_path, capsys):
    module = _load_reconcile_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    corrupt_db = tmp_path / "corrupt.db"
    corrupt_db.write_text(f"not sqlite {secret}", encoding="utf-8")

    class FakeAdminClient(_FakeReconcileClient):
        pass

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)

    result = module.main(
        [
            "--verify-only",
            "--db",
            str(corrupt_db),
            "--images-root",
            str(tmp_path / "Images"),
        ]
    )

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert result == 1
    assert output.strip().startswith("error: ")
    assert len(output.strip().splitlines()) == 1
    assert "Traceback" not in output
    assert secret not in output


def test_reconcile_cli_non_admin_error_from_run_reconcile_scrubbed(monkeypatch, tmp_path, capsys):
    module = _load_reconcile_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    class FakeAdminClient(_FakeReconcileClient):
        pass

    def fake_run_reconcile(client, **kwargs):
        raise RuntimeError(f"unexpected runtime failure {secret}\nsecond line {secret}")

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_reconcile", fake_run_reconcile)

    result = module.main(
        [
            "--apply",
            "--db",
            str(tmp_path / "HData.db"),
            "--images-root",
            str(tmp_path / "Images"),
        ]
    )

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert result == 1
    assert secret not in output
    assert "Traceback" not in output
    assert output.strip().startswith("error: ")
    assert len(output.strip().splitlines()) == 1
    assert "unexpected runtime failure" in output
    assert "second line" not in output
    assert secret not in output


# ---------------------------------------------------------------------------
# Task 7: repo-wide static guards
# ---------------------------------------------------------------------------

WEB_SOURCE_SUFFIXES = {".ts", ".tsx", ".js", ".jsx"}


def test_web_src_contains_no_service_role_reference():
    web_src = REPO_ROOT / "web" / "src"
    assert web_src.is_dir()

    checked = []
    for path in web_src.rglob("*"):
        if path.is_file() and path.suffix in WEB_SOURCE_SUFFIXES:
            # Test files are never bundled into the client build and may
            # legitimately name the variable to assert its absence (e.g.
            # web/src/lib/ds-viewer/preferences.test.ts). The guard covers
            # shipped source only.
            if any(mark in path.name for mark in (".test.", ".spec.")) or "__tests__" in path.parts:
                continue
            checked.append(path)
            text = path.read_text(encoding="utf-8", errors="ignore")
            assert "SUPABASE_SERVICE_ROLE_KEY" not in text, (
                f"service-role key reference in {path.relative_to(REPO_ROOT)}"
            )

    # Guard against an empty glob silently passing the scan above.
    assert len(checked) >= 50, f"only {len(checked)} web/src source files were checked (expected >= 50)"


def test_scripts_never_target_patients_or_storage_delete():
    scripts = (
        REPO_ROOT / "scripts" / "dedupe_feb15_import.py",
        REPO_ROOT / "scripts" / "reconcile_recent_captures.py",
    )
    for script in scripts:
        text = script.read_text(encoding="utf-8")

        # No hand-written patients endpoint URL: all requests go through AdminClient.
        assert '"/rest/v1/patients"' not in text, f"{script.name} names the patients endpoint"
        assert "/rest/v1/patients" not in text, f"{script.name} names the patients endpoint"

        # No hand-written HTTP DELETE or Storage deletion outside AdminClient.
        assert "DELETE" not in text, f"{script.name} hand-writes an HTTP DELETE"
        assert ".delete(" not in text and ".remove(" not in text, (
            f"{script.name} hand-writes a delete/remove call"
        )
        assert "urlopen" not in text, f"{script.name} bypasses AdminClient with a direct HTTP call"


# ---------------------------------------------------------------------------
# Final whole-branch review fixes: I1..I4, T1..T8, M1..M3
# ---------------------------------------------------------------------------


def test_dedupe_cli_argparse_errors_scrubbed(monkeypatch, capsys):
    module = _load_dedupe_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)
    monkeypatch.setenv("SUPABASE_URL", f"https://example.invalid/{secret}")
    monkeypatch.setenv("SUPABASE_KEY", secret)

    # invalid int value
    with pytest.raises(SystemExit) as excinfo:
        module.main(["--max-retries", "not-an-int"])
    assert excinfo.value.code == 2
    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert secret not in output

    # unrecognized arguments containing a sensitive value
    with pytest.raises(SystemExit) as excinfo:
        module.main(["--apply", secret])
    assert excinfo.value.code == 2
    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert secret not in output

def test_dedupe_cli_corrupt_db_dry_run_exit1_scrubbed(monkeypatch, tmp_path, capsys):
    module = _load_dedupe_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    corrupt_db = tmp_path / "corrupt.db"
    corrupt_db.write_bytes(b"not sqlite " + secret.encode("utf-8"))

    remote_studies, remote_images = _verified_remote()
    client, _attempts = make_client(monkeypatch, _canned_responder(remote_studies, remote_images))
    monkeypatch.setattr(admin, "AdminClient", lambda *args, **kwargs: client)
    monkeypatch.setattr(admin, "DEFAULT_LOCAL_DB_PATH", corrupt_db)

    result = module.main(["--dry-run", "--backup-dir", str(tmp_path / "backups")])

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert result == 1
    assert output.strip().startswith("error: ")
    assert len(output.strip().splitlines()) == 1
    assert "Traceback" not in output
    assert secret not in output


def test_load_local_verification_inputs_corrupt_db_raises_safe_admin_error(tmp_path):
    corrupt_db = tmp_path / "corrupt.db"
    corrupt_db.write_text("not sqlite", encoding="utf-8")

    with pytest.raises(admin.AdminError) as excinfo:
        admin._load_local_verification_inputs(corrupt_db)

    message = str(excinfo.value)
    assert "DatabaseError" in message
    assert "file is not a database" not in message


def test_dedupe_cli_non_admin_error_from_run_dedupe_scrubbed(monkeypatch, tmp_path, capsys):
    module = _load_dedupe_cli()
    secret = "super-secret-service-role-value"
    _set_valid_supabase_env(monkeypatch, secret=secret)

    class FakeAdminClient:
        def __init__(self, *args, **kwargs):
            pass

    def fake_run_dedupe(client, **kwargs):
        raise RuntimeError(f"unexpected runtime failure {secret}\nsecond line {secret}")

    monkeypatch.setattr(admin, "AdminClient", FakeAdminClient)
    monkeypatch.setattr(admin, "run_dedupe", fake_run_dedupe)

    result = module.main(["--dry-run", "--backup-dir", str(tmp_path / "backups")])

    captured = capsys.readouterr()
    output = captured.out + captured.err
    assert result == 1
    assert secret not in output
    assert "Traceback" not in output
    assert output.strip().startswith("error: ")
    assert len(output.strip().splitlines()) == 1
    assert "unexpected runtime failure" in output
    assert "second line" not in output

# ---------------------------------------------------------------------------
# I3: remote-present object repair
# ---------------------------------------------------------------------------


def _remote_present_image_db_and_image(tmp_path, payload: bytes):
    db_path = _make_reconcile_db(tmp_path / "HData.db", images=[_reconcile_image()])
    images_root = tmp_path / "Images"
    _make_image_file(images_root, payload=payload)
    return db_path, images_root


def _storage_object_posts(attempts):
    storage_prefix = f"/storage/v1/object/{admin.REQUIRED_BUCKET}/"
    return [
        request
        for request in attempts
        if request.method == "POST" and parsed_url(request).path.startswith(storage_prefix)
    ]


def _dental_image_upserts(attempts):
    return [
        request
        for request in attempts
        if request.method == "POST" and parsed_url(request).path == "/rest/v1/dental_images"
    ]


def test_reconcile_repairs_remote_present_image_when_object_missing(tmp_path, monkeypatch):
    payload = b"repair-me"
    db_path, images_root = _remote_present_image_db_and_image(tmp_path, payload)
    client, attempts = make_client(
        monkeypatch,
        _reconcile_responder(
            [_reconcile_remote_study()],
            [_reconcile_remote_image()],
            object_present=False,
        ),
    )

    summary = admin.run_reconcile(
        client, apply=True, db_path=db_path, images_root=images_root, base_url=""
    )

    storage_posts = _storage_object_posts(attempts)
    assert len(storage_posts) == 1
    expected_path = _image_object_path(249, 359, 2953)
    assert parsed_url(storage_posts[0]).path == f"/storage/v1/object/diamond_xrays/{expected_path}"
    assert storage_posts[0].data == payload
    assert _dental_image_upserts(attempts) == []
    assert summary["images_to_insert"] == 0
    assert summary["uploads_needed"] == 1
    assert summary["objects_uploaded"] == 1
    assert summary["object_repairs"] == 1


def test_reconcile_repairs_remote_present_image_when_size_mismatched(tmp_path, monkeypatch):
    payload = b"repair-me-too"
    db_path, images_root = _remote_present_image_db_and_image(tmp_path, payload)
    client, attempts = make_client(
        monkeypatch,
        _reconcile_responder(
            [_reconcile_remote_study()],
            [_reconcile_remote_image()],
            object_present=True,
            object_size=len(payload) + 1,
        ),
    )

    summary = admin.run_reconcile(
        client, apply=True, db_path=db_path, images_root=images_root, base_url=""
    )

    storage_posts = _storage_object_posts(attempts)
    assert len(storage_posts) == 1
    assert storage_posts[0].data == payload
    assert _dental_image_upserts(attempts) == []
    assert summary["uploads_needed"] == 1
    assert summary["objects_uploaded"] == 1
    assert summary["object_repairs"] == 1


def test_reconcile_remote_present_image_with_matching_size_needs_nothing(tmp_path, monkeypatch):
    payload = b"already-matching"
    db_path, images_root = _remote_present_image_db_and_image(tmp_path, payload)
    client, attempts = make_client(
        monkeypatch,
        _reconcile_responder(
            [_reconcile_remote_study()],
            [_reconcile_remote_image()],
            object_present=True,
            object_size=len(payload),
        ),
    )

    summary = admin.run_reconcile(
        client, apply=True, db_path=db_path, images_root=images_root, base_url=""
    )

    assert _storage_object_posts(attempts) == []
    assert _dental_image_upserts(attempts) == []
    assert summary["uploads_needed"] == 0
    assert summary["objects_uploaded"] == 0
    assert summary["object_repairs"] == 0


def test_reconcile_verify_style_missing_object_converges_after_apply(tmp_path, monkeypatch):
    payload = b"converge"
    db_path, images_root = _remote_present_image_db_and_image(tmp_path, payload)

    remote_studies = [_reconcile_remote_study()]
    remote_images = [_reconcile_remote_image()]
    object_path = _image_object_path(249, 359, 2953)
    storage_prefix = f"/storage/v1/object/{admin.REQUIRED_BUCKET}/"
    list_path = f"/storage/v1/object/list/{admin.REQUIRED_BUCKET}"
    uploaded: dict[str, int] = {}

    def children(prefix: str) -> list[dict]:
        entries: list[dict] = []
        seen_dirs: set[str] = set()
        for key in sorted(uploaded):
            if not key.startswith(prefix):
                continue
            rest = key[len(prefix) :]
            if not rest:
                continue
            name, sep, _tail = rest.partition("/")
            if sep:
                if name not in seen_dirs:
                    seen_dirs.add(name)
                    entries.append({"name": name, "id": None})
            else:
                entries.append({"name": name, "id": "x"})
        return entries

    def responder(request):
        method = request.method
        path = parsed_url(request).path
        if method == "GET":
            if path == "/rest/v1/dental_studies":
                return Response(json.dumps(remote_studies).encode("utf-8"))
            if path == "/rest/v1/dental_images":
                return Response(json.dumps(remote_images).encode("utf-8"))
            if path == "/rest/v1/patients":
                return Response(b"[]", headers={"Content-Range": "*/661"})
            if path == list_path:
                return Response(b"", status=404, headers={})
            return Response(b"[]")
        if method == "HEAD":
            key = path[len(storage_prefix) :] if path.startswith(storage_prefix) else ""
            if key not in uploaded:
                return Response(b"", status=404, headers={})
            return Response(b"", headers={"Content-Length": str(uploaded[key])})
        if method == "POST":
            if path == list_path:
                body = json.loads(request.data.decode("utf-8")) if request.data else {}
                prefix = body.get("prefix", "")
                return Response(json.dumps(children(prefix)).encode("utf-8"))
            if path.startswith(storage_prefix):
                key = path[len(storage_prefix) :]
                uploaded[key] = len(request.data or b"")
                return Response(b"", status=201)
        return Response(b"")

    client, _attempts = make_client(monkeypatch, responder)

    before = admin.verify_reconciliation(client, db_path=db_path, images_root=images_root)
    assert before["missing_active_images"] == 1
    assert object_path not in uploaded

    summary = admin.run_reconcile(
        client, apply=True, db_path=db_path, images_root=images_root, base_url=""
    )
    assert summary["object_repairs"] == 1
    assert uploaded[object_path] == len(payload)

    after = admin.verify_reconciliation(client, db_path=db_path, images_root=images_root)
    assert after["missing_active_images"] == 0


def test_reconcile_does_not_recreate_or_repair_purged_remote_image(tmp_path, monkeypatch):
    payload = b"purged"
    db_path, images_root = _remote_present_image_db_and_image(tmp_path, payload)
    remote_image = _reconcile_remote_image()
    remote_image["is_deleted"] = True
    client, attempts = make_client(
        monkeypatch,
        _reconcile_responder([_reconcile_remote_study()], [remote_image], object_present=False),
    )

    summary = admin.run_reconcile(
        client, apply=True, db_path=db_path, images_root=images_root, base_url=""
    )

    mutating = [request for request in attempts if request.method in {"POST", "PATCH", "DELETE", "PUT"}]
    assert mutating == []
    assert summary["uploads_needed"] == 0
    assert summary["objects_uploaded"] == 0
    assert summary["object_repairs"] == 0

# ---------------------------------------------------------------------------
# I4: server-reported delete counts
# ---------------------------------------------------------------------------


def _short_count_responder(remote_studies, remote_images, short_table: str):
    canned = _canned_responder(remote_studies, remote_images)

    def responder(request):
        if request.method == "DELETE" and parsed_url(request).path == f"/rest/v1/{short_table}":
            token = query(request).get("id", [""])[0]
            if token.startswith("in.(") and token.endswith(")"):
                inner = token[len("in.(") : -1]
                ids = inner.split(",") if inner else []
            elif token.startswith("eq."):
                ids = [token[len("eq.") :]]
            else:
                ids = []
            return Response(json.dumps([{"id": i} for i in ids[:-1]]).encode("utf-8"))
        return canned(request)

    return responder


def test_run_dedupe_image_short_count_aborts_before_study_deletes(tmp_path, monkeypatch):
    remote_studies, remote_images = _verified_remote()
    client, attempts = make_client(
        monkeypatch, _short_count_responder(remote_studies, remote_images, "dental_images")
    )

    with pytest.raises(admin.AdminError):
        admin.run_dedupe(client, apply=True, backup_dir=tmp_path / "backups")

    delete_paths = [
        parsed_url(request).path
        for request in attempts
        if request.method == "DELETE"
    ]
    assert "/rest/v1/dental_images" in delete_paths
    assert "/rest/v1/dental_studies" not in delete_paths


def test_run_dedupe_study_short_count_raises_admin_error(tmp_path, monkeypatch):
    remote_studies, remote_images = _verified_remote()
    client, attempts = make_client(
        monkeypatch, _short_count_responder(remote_studies, remote_images, "dental_studies")
    )

    with pytest.raises(admin.AdminError):
        admin.run_dedupe(client, apply=True, backup_dir=tmp_path / "backups")

    delete_tables = [
        parsed_url(request).path
        for request in attempts
        if request.method == "DELETE"
    ]
    # image phase succeeded; study phase issued and failed count verification
    assert "/rest/v1/dental_images" in delete_tables
    assert "/rest/v1/dental_studies" in delete_tables

# ---------------------------------------------------------------------------
# T1: lowercase verb passthrough
# ---------------------------------------------------------------------------


def test_admin_client_lowercase_get_allowed_and_normalized(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"[]"))

    status, _, _ = client._request("get", f"{BASE}/rest/v1/dental_images?select=id", KEY)

    assert status == 200
    assert attempts[-1].method == "GET"


def test_admin_client_lowercase_blocked_method_fails_closed(monkeypatch):
    client, attempts = make_client(monkeypatch, fixed_responder(b"{}"))

    with pytest.raises(migrate.RemoteError):
        client._request("put", f"{BASE}/rest/v1/dental_images?id=eq.{U1}", KEY, payload=b"{}")

    assert attempts == []

# ---------------------------------------------------------------------------
# T2: backup createdAt pin
# ---------------------------------------------------------------------------


def test_write_backup_created_at_is_injected_now_isoformat(tmp_path):
    backup_dir = tmp_path / "backups"
    now = datetime(2026, 12, 8, 16, 9, 35, 123456, tzinfo=timezone.utc)

    path = admin.write_backup(backup_dir, label="dedupe", tables={"t": []}, now=now)

    payload = json.loads(path.read_text(encoding="utf-8"))
    assert payload["createdAt"] == now.isoformat()

# ---------------------------------------------------------------------------
# T3: study_patches s_comments copy
# ---------------------------------------------------------------------------


def _study_comment_plan(canonical_comment):
    canonical_study = _uuid_n(1)
    feb_study = _uuid_n(2)
    feb_image = _uuid_n(4)
    image_path = "1/10/1-10-1.jpg"
    remote_studies = [
        {
            "id": canonical_study,
            "legacy_patient_id": "1",
            "legacy_study_id": "10",
            "study_number": "legacy-10",
            "s_comments": canonical_comment,
        },
        {
            "id": feb_study,
            "legacy_study_id": None,
            "study_number": "x",
            "paciente_id": "nope",
            "s_comments": "feb comment",
        },
    ]
    remote_images = [
        {
            "id": feb_image,
            "legacy_image_id": None,
            "study_id": feb_study,
            "image_path": image_path,
        }
    ]
    return admin.build_dedupe_plan(
        remote_studies,
        remote_images,
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={},
    )


def test_study_patches_copies_s_comments_when_canonical_empty():
    plan = _study_comment_plan("")

    assert plan.study_patches == ((_uuid_n(1), {"s_comments": "feb comment"}),)


def test_study_patches_leaves_s_comments_when_canonical_already_populated():
    plan = _study_comment_plan("already here")

    assert plan.study_patches == ()

# ---------------------------------------------------------------------------
# T4: malformed image paths
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    [
        "1/1",
        "1/1/1-1",
        "1/1/1-1-1",
        "1/1/1-1-1/extra",
        "1/1/2-1-1.jpg",
    ],
)
def test_parse_image_path_rejects_malformed_paths(path):
    assert admin._parse_image_path(path) is None


def test_parse_image_path_accepts_valid_control():
    assert admin._parse_image_path("1/1/1-1-1.jpg") == ("1", "1")

# ---------------------------------------------------------------------------
# T5: mixed valid/invalid image paths
# ---------------------------------------------------------------------------


def _mixed_paths_verify(image_paths, legacy_keys):
    return admin.verify_feb_study(
        {"id": U1, "paciente_id": "nope", "study_number": "nope"},
        paths_by_uuid={U1: image_paths},
        legacy_keys=legacy_keys,
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={},
    )


def test_verify_feb_study_one_valid_plus_malformed_path_still_verifies():
    result = _mixed_paths_verify(
        ["1/1/1-1-1.jpg", "malformed"],
        {("1", "1")},
    )

    assert result == "path"


def test_verify_feb_study_two_distinct_valid_keys_unverified():
    result = _mixed_paths_verify(
        ["1/1/1-1-1.jpg", "2/2/2-2-2.jpg"],
        {("1", "1"), ("2", "2")},
    )

    assert result == "unverified"


def test_verify_feb_study_one_valid_malformed_and_another_valid_unverified():
    result = _mixed_paths_verify(
        ["1/1/1-1-1.jpg", "malformed", "2/2/2-2-2.jpg"],
        {("1", "1"), ("2", "2")},
    )

    assert result == "unverified"

# ---------------------------------------------------------------------------
# T6: unverified no-images Feb row
# ---------------------------------------------------------------------------


def test_unverified_no_images_feb_row_excluded_from_delete_sets():
    feb_id = _uuid_n(99)

    verification = admin.verify_feb_study(
        {"id": feb_id, "paciente_id": "nope", "study_number": "nope"},
        paths_by_uuid={feb_id: []},
        legacy_keys=set(),
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={},
    )
    assert verification == "unverified"

    remote_studies = [
        {
            "id": feb_id,
            "legacy_study_id": None,
            "study_number": "nope",
            "paciente_id": "nope",
        }
    ]
    plan = admin.build_dedupe_plan(
        remote_studies,
        [],
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={},
    )

    assert feb_id not in plan.study_delete_ids
    assert feb_id not in plan.image_delete_ids
    assert plan.image_delete_ids == ()
    assert feb_id not in {row_id for row_id, _ in plan.study_patches}
    assert feb_id not in {row_id for row_id, _ in plan.image_patches}
    assert feb_id not in {source for source, _ in plan.image_repoints}
    assert feb_id not in {target for _, target in plan.image_repoints}
    assert len(plan.unverified) == 1
    assert plan.unverified[0]["id"] == feb_id

# ---------------------------------------------------------------------------
# M1: Feb ids scheduled only after canonical resolution
# ---------------------------------------------------------------------------


def test_verification_success_but_canonical_resolution_none_schedules_no_feb_ids(monkeypatch):
    remote_studies, remote_images = _verified_remote()
    monkeypatch.setattr(admin, "_find_canonical_study", lambda *args, **kwargs: None)

    plan = admin.build_dedupe_plan(
        remote_studies,
        remote_images,
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={},
    )

    feb_study_id = _uuid_n(2)
    feb_image_id = _uuid_n(4)
    assert plan.unverified == ()  # verification itself succeeded
    assert feb_study_id not in plan.study_delete_ids
    assert feb_study_id not in plan.image_delete_ids
    assert feb_image_id not in plan.study_delete_ids
    assert feb_image_id not in plan.image_delete_ids
    assert feb_image_id not in {row_id for row_id, _ in plan.study_patches}
    assert feb_image_id not in {row_id for row_id, _ in plan.image_patches}
    assert feb_image_id not in {source for source, _ in plan.image_repoints}
    assert feb_image_id not in {target for _, target in plan.image_repoints}
    assert feb_study_id not in {row_id for row_id, _ in plan.study_patches}
    assert feb_study_id not in {row_id for row_id, _ in plan.image_patches}
    assert feb_study_id not in {source for source, _ in plan.image_repoints}
    assert feb_study_id not in {target for _, target in plan.image_repoints}
    assert plan.study_delete_ids == ()
    assert plan.image_delete_ids == ()


def test_verification_success_but_canonical_id_malformed_schedules_no_feb_ids(monkeypatch):
    remote_studies, remote_images = _verified_remote()
    monkeypatch.setattr(admin, "_find_canonical_study", lambda *args, **kwargs: {"id": "not-a-uuid"})

    plan = admin.build_dedupe_plan(
        remote_studies,
        remote_images,
        local_keys=set(),
        local_study_ids=set(),
        patients_no_to_id={},
    )

    assert plan.study_delete_ids == ()
    assert plan.image_delete_ids == ()
    assert plan.study_patches == ()
    assert plan.image_patches == ()
    assert plan.image_repoints == ()

# ---------------------------------------------------------------------------
# M2: uuid prevalidation before backup + mutations
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_plan",
    [
        admin.DedupePlan(study_delete_ids=("not-a-uuid",)),
        admin.DedupePlan(image_delete_ids=("not-a-uuid",)),
        admin.DedupePlan(study_patches=(("not-a-uuid", {"s_comments": "x"}),)),
        admin.DedupePlan(image_patches=(("not-a-uuid", {"i_comments": "x"}),)),
        admin.DedupePlan(image_repoints=(("not-a-uuid", U2),)),
        admin.DedupePlan(image_repoints=((U1, "not-a-uuid"),)),
    ],
)
def test_run_dedupe_rejects_malformed_plan_ids_before_backup_and_mutations(
    tmp_path, monkeypatch, bad_plan
):
    remote_studies, remote_images = _verified_remote()
    client, attempts = make_client(monkeypatch, _canned_responder(remote_studies, remote_images))
    monkeypatch.setattr(admin, "build_dedupe_plan", lambda *args, **kwargs: bad_plan)
    backup_dir = tmp_path / "backups"

    with pytest.raises(admin.AdminError):
        admin.run_dedupe(client, apply=True, backup_dir=backup_dir)

    assert _files_under(backup_dir) == []
    mutating = [request for request in attempts if request.method in {"PATCH", "DELETE"}]
    assert mutating == []


def test_run_dedupe_rejects_duplicate_plan_ids_before_backup_and_mutations(tmp_path, monkeypatch):
    remote_studies, remote_images = _verified_remote()
    client, attempts = make_client(monkeypatch, _canned_responder(remote_studies, remote_images))
    monkeypatch.setattr(
        admin,
        "build_dedupe_plan",
        lambda *args, **kwargs: admin.DedupePlan(
            study_delete_ids=(U1, U1),
            image_delete_ids=(U2, U2),
            study_patches=((U1, {"s_comments": "x"}), (U1, {"s_comments": "y"})),
            image_repoints=((U3, U4), (U3, U1)),
        ),
    )
    backup_dir = tmp_path / "backups"

    with pytest.raises(admin.AdminError):
        admin.run_dedupe(client, apply=True, backup_dir=backup_dir)

    assert _files_under(backup_dir) == []
    mutating = [request for request in attempts if request.method in {"PATCH", "DELETE"}]
    assert mutating == []

def test_write_backup_same_label_and_now_does_not_overwrite(tmp_path):
    backup_dir = tmp_path / "backups"
    now = datetime(2026, 12, 8, 16, 9, 35, tzinfo=timezone.utc)

    first = admin.write_backup(
        backup_dir,
        label="dedupe",
        tables={"dental_studies": [{"id": U1, "s_comments": "original"}]},
        now=now,
    )
    first_bytes = first.read_bytes()
    second = admin.write_backup(
        backup_dir,
        label="dedupe",
        tables={"dental_studies": [{"id": U1, "s_comments": "replacement"}]},
        now=now,
    )

    assert first != second
    assert first.exists() and second.exists()
    assert first.read_bytes() == first_bytes  # first backup unmodified
    second_payload = json.loads(second.read_text(encoding="utf-8"))
    assert second_payload["tables"]["dental_studies"][0]["s_comments"] == "replacement"

def test_load_local_verification_inputs_converts_db_errors_to_safe_admin_error(tmp_path, monkeypatch):
    db_path = tmp_path / "locked.db"
    db_path.write_bytes(b"")

    def raise_db_error(_path):
        raise sqlite3.OperationalError("raw secret-bearing detail")

    monkeypatch.setattr(admin, "read_live_rows", raise_db_error)

    with pytest.raises(admin.AdminError) as excinfo:
        admin._load_local_verification_inputs(db_path)

    message = str(excinfo.value)
    assert "OperationalError" in message
    assert "raw secret-bearing detail" not in message


def test_load_local_verification_inputs_converts_os_errors_to_safe_admin_error(tmp_path, monkeypatch):
    db_path = tmp_path / "unreadable.db"
    db_path.write_bytes(b"")

    def raise_os_error(_path):
        raise OSError("raw secret-bearing detail")

    monkeypatch.setattr(admin, "read_live_rows", raise_os_error)

    with pytest.raises(admin.AdminError) as excinfo:
        admin._load_local_verification_inputs(db_path)

    message = str(excinfo.value)
    assert "OSError" in message
    assert "raw secret-bearing detail" not in message
