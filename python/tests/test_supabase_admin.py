import json
import re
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
