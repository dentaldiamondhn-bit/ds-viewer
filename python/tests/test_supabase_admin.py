import json
import urllib.parse
import uuid

import pytest

from handy_decoder import supabase_admin as admin
from handy_decoder import supabase_migrate as migrate

BASE = "https://example.invalid"
KEY = "dummy-key"
STORAGE_PREFIX = f"{BASE}/storage/v1/object/diamond_xrays"

U1 = "11111111-1111-1111-1111-111111111111"
U2 = "22222222-2222-2222-2222-222222222222"
U3 = "33333333-3333-3333-3333-333333333333"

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
