import hashlib
import json
import sqlite3
import urllib.error
import urllib.parse
from pathlib import Path

import pytest

from handy_decoder import supabase_migrate as migrate


TEETH_33 = "0" + "0" * 32


class FakeClient:
    """Records write calls; read methods return injected fixtures."""

    def __init__(self, *, annotations=None, existing=None, on_write=None):
        self.annotations = annotations or {}
        self.existing = existing or {}
        self.writes = []
        self.reads = []
        self.on_write = on_write

    def head_object(self, object_path):
        self.reads.append(("head", object_path))
        return self.existing.get(object_path)

    def upsert_studies(self, rows):
        self.writes.append(("studies", [dict(row) for row in rows]))
        if self.on_write:
            self.on_write("studies")
        return {
            (str(row["legacy_patient_id"]), str(row["legacy_study_id"])):
                f"remote-study-{row['legacy_study_id']}"
            for row in rows
        }

    def select_annotations(self, legacy_image_id):
        self.reads.append(("annotations", legacy_image_id))
        return self.annotations.get(int(legacy_image_id), {})

    def select_annotations_batch(self, legacy_image_ids):
        self.reads.append(("annotations_batch", tuple(legacy_image_ids)))
        return {
            int(legacy_image_id): self.annotations.get(int(legacy_image_id), {})
            for legacy_image_id in legacy_image_ids
        }

    def upload_object(self, object_path, payload, content_type):
        self.writes.append(("upload", object_path, payload, content_type))
        if self.on_write:
            self.on_write("upload")

    def upsert_images(self, rows):
        self.writes.append(("images", [dict(row) for row in rows]))
        if self.on_write:
            self.on_write("images")

    def table_counts(self):
        return {"studies": 1, "images": 2}


def sha256_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def create_staging(tmp_path: Path) -> Path:
    staging = tmp_path / "staging"
    (staging / "Data").mkdir(parents=True)
    db_path = staging / "Data" / "HData.db"
    with sqlite3.connect(db_path) as connection:
        connection.executescript(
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
            INSERT INTO Patient VALUES
              (1, 'P-1', 'A', 'B', NULL, NULL, NULL, NULL, NULL, 0, NULL),
              (2, 'P-2', 'C', 'D', NULL, NULL, NULL, NULL, NULL, 0, NULL);
            INSERT INTO Study VALUES (1, 1, '2020-01-01', 1, 'series', 'note', 0);
            """,
        )
        connection.executemany(
            "INSERT INTO Image VALUES (?, 1, 1, 1, ?, ?, ?, ?, ?, ?, 1, 0)",
            [
                (10, 0, TEETH_33, "active", "2020-01-02", "2020-01-03", 0),
                (11, 1, TEETH_33, "deleted", "2020-01-02", None, 1),
            ],
        )

    active_payload = b"active-jpeg"
    archive_payload = b"deleted-archive"
    active_rel = "Images/1/1/1-1-10.jpg"
    archive_rel = "deleted-blobs/Images/1/1/1-1-11.jpg.del"
    (staging / active_rel).parent.mkdir(parents=True, exist_ok=True)
    (staging / archive_rel).parent.mkdir(parents=True, exist_ok=True)
    (staging / active_rel).write_bytes(active_payload)
    (staging / archive_rel).write_bytes(archive_payload)

    with sqlite3.connect(f"file:{db_path}?mode=ro", uri=True) as connection:
        connection.row_factory = sqlite3.Row
        rows = {
            "patients": [dict(row) for row in connection.execute("SELECT * FROM Patient ORDER BY PatientID")],
            "studies": [dict(row) for row in connection.execute("SELECT * FROM Study ORDER BY StudyID")],
            "images": [dict(row) for row in connection.execute("SELECT * FROM Image ORDER BY ImageID")],
        }

    metadata = {}
    for name, payload in rows.items():
        relative = f"metadata/{name}.json"
        (staging / "metadata").mkdir(exist_ok=True)
        path = staging / relative
        path.write_text(json.dumps({"count": len(payload["rows"]) if isinstance(payload, dict) else len(payload), "rows": payload}), encoding="utf-8")
        metadata[relative] = sha256_bytes(path.read_bytes())

    manifest = {
        "schemaVersion": 1,
        "database": {
            "relativePath": "Data/HData.db",
            "snapshotSha256": sha256_bytes(db_path.read_bytes()),
            "integrityCheck": "ok",
            "counts": {"patients": 2, "studies": 1, "images": 2},
        },
        "metadata": {
            "patients": "metadata/patients.json",
            "studies": "metadata/studies.json",
            "images": "metadata/images.json",
        },
        "metadataSha256": metadata,
        "files": [
            {
                "relativePath": active_rel,
                "sha256": sha256_bytes(active_payload),
                "bytes": len(active_payload),
                "kind": "active-image",
                "legacyPatientId": 1,
                "legacyStudyId": 1,
                "legacyImageId": 10,
                "deleted": False,
                "status": "staged",
            },
            {
                "relativePath": archive_rel,
                "sha256": sha256_bytes(archive_payload),
                "bytes": len(archive_payload),
                "kind": "deleted-archive",
                "legacyPatientId": 1,
                "legacyStudyId": 1,
                "legacyImageId": 11,
                "deleted": True,
                "status": "staged",
            },
        ],
    }
    (staging / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return staging


def test_manifest_hash_mismatch_aborts_before_any_network_call(tmp_path):
    staging = create_staging(tmp_path)
    (staging / "Images/1/1/1-1-10.jpg").write_bytes(b"tampered")
    client = FakeClient()

    with pytest.raises(migrate.StagingVerificationError):
        migrate.migrate(staging, staging / "upload_state.json", client, dry_run=True)

    assert client.reads == []
    assert client.writes == []


def test_dry_run_makes_zero_writes_and_no_checkpoint(tmp_path):
    staging = create_staging(tmp_path)
    state_path = staging / "upload_state.json"
    client = FakeClient(existing={"1/1/1-1-10.jpg": migrate.ObjectInfo(size=11)})

    result = migrate.migrate(staging, state_path, client, dry_run=True)

    assert client.writes == []
    assert not state_path.exists()
    counts = result.as_dict()
    assert counts["patients_upserted"] == 0
    assert counts["patients_metadata_only"] == 2
    assert counts["studies"] == 1
    assert counts["active_images_to_upload"] == 1
    assert counts["objects_already_present"] == 1
    assert counts["soft_deleted_metadata_rows"] == 1


def test_resume_skips_terminal_checkpoint_entries(tmp_path):
    staging = create_staging(tmp_path)
    state_path = staging / "upload_state.json"
    state_path.write_text(
        json.dumps(
            {
                "schemaVersion": 1,
                "manifestSha256": migrate.manifest_sha256(staging / "manifest.json"),
                "entries": {
                    "patient:1": {"state": "upserted"},
                    "study:1:1": {"state": "upserted"},
                    "image:10": {"state": "verified"},
                },
            }
        ),
        encoding="utf-8",
    )
    client = FakeClient()

    result = migrate.migrate(staging, state_path, client, resume=True)

    written = {call[0]: call[1] for call in client.writes if call[0] in {"studies", "images"}}
    assert written.get("studies", []) == []
    assert [row["legacy_image_id"] for row in written["images"]] == ["11"]
    assert not any(call[0] == "patients" for call in client.writes)
    assert [call[1] for call in client.writes if call[0] == "upload"] == []
    assert result.as_dict()["state_written"] is True


def test_study_rows_include_paciente_id_fallback(tmp_path):
    staging = create_staging(tmp_path)
    client = FakeClient()

    migrate.migrate(staging, staging / "upload_state.json", client)

    study_rows = next(call[1] for call in client.writes if call[0] == "studies")
    assert study_rows[0]["paciente_id"] == "P-1"


def test_study_rows_include_required_legacy_directory_fields(tmp_path):
    staging = create_staging(tmp_path)
    client = FakeClient()

    migrate.migrate(staging, staging / "upload_state.json", client)

    study_rows = next(call[1] for call in client.writes if call[0] == "studies")
    assert study_rows[0]["study_number"] == "legacy-1"
    assert study_rows[0]["directory_name"] == "1"


def test_existing_annotations_are_preserved_on_image_upsert(tmp_path):
    staging = create_staging(tmp_path)
    preserved = {"marks": [{"tooth": 3}]}
    client = FakeClient(annotations={10: preserved})

    migrate.migrate(staging, staging / "upload_state.json", client)

    image_rows = next(call[1] for call in client.writes if call[0] == "images")
    active = next(row for row in image_rows if row["legacy_image_id"] == "10")
    assert active["annotations_json"] == preserved


def test_annotations_are_read_once_for_all_pending_images(tmp_path):
    staging = create_staging(tmp_path)
    client = FakeClient(annotations={10: {"a": 1}, 11: {"b": 2}})

    migrate.migrate(staging, staging / "upload_state.json", client)

    batch_reads = [read for read in client.reads if read[0] == "annotations_batch"]
    individual_reads = [read for read in client.reads if read[0] == "annotations"]
    assert batch_reads == [("annotations_batch", ("10", "11"))]
    assert individual_reads == []


def test_http_annotation_batch_chunks_long_id_lists(monkeypatch):
    requested_urls = []

    def fake_request(method, url, key, **kwargs):
        requested_urls.append(url)
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
        raw_ids = query["legacy_image_id"][0]
        values = raw_ids[len("in.(") : -1].split(",")
        return 200, {}, [
            {"legacy_image_id": value, "annotations_json": {"id": value}}
            for value in values
        ]

    client = migrate.HttpSupabaseClient("https://example.invalid", "dummy-key")
    monkeypatch.setattr(client, "_request", fake_request)

    result = client.select_annotations_batch([str(index) for index in range(1001)])

    assert len(requested_urls) == 3
    assert result["1000"] == {"id": "1000"}
    assert result["499"] == {"id": "499"}


def test_checkpoint_is_written_after_each_successful_remote_write(tmp_path, monkeypatch):
    staging = create_staging(tmp_path)
    state_path = staging / "upload_state.json"
    client = FakeClient()
    checkpoint_write_counts = []
    real_write_state = migrate.write_state

    def spy_write_state(path, state):
        checkpoint_write_counts.append(len(client.writes))
        return real_write_state(path, state)

    monkeypatch.setattr(migrate, "write_state", spy_write_state)

    migrate.migrate(staging, state_path, client)

    assert checkpoint_write_counts == [1, 2, 3]


def test_storage_upload_retries_rate_limit_once(monkeypatch):
    attempts = []

    class Response:
        status = 200
        headers = {"Content-Type": "application/json"}

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self):
            return b"{}"

    def fake_urlopen(request, timeout):
        attempts.append(request)
        if len(attempts) == 1:
            raise urllib.error.HTTPError(request.full_url, 429, "retry", {}, None)
        return Response()

    monkeypatch.setattr(migrate.urllib.request, "urlopen", fake_urlopen)
    monkeypatch.setattr(migrate.time, "sleep", lambda _: None)
    client = migrate.HttpSupabaseClient("https://example.invalid", "dummy-key", max_retries=1)

    client.upload_object("1/1/1-1-10.jpg", b"jpeg", "image/jpeg")

    assert len(attempts) == 2


def test_migrate_makes_no_patients_http_request(tmp_path, monkeypatch):
    staging = create_staging(tmp_path)
    requested = []

    def fake_request(self, method, url, key, **kwargs):
        requested.append((method, url))
        if method == "HEAD":
            return 200, {"Content-Length": "11"}, b""
        return 200, {}, []

    monkeypatch.setattr(migrate.HttpSupabaseClient, "_request", fake_request)
    client = migrate.HttpSupabaseClient(
        "https://example.invalid", "dummy-key", bucket="diamond_xrays"
    )

    result = migrate.migrate(
        staging,
        staging / "upload_state.json",
        client,
        dry_run=True,
        base_url="https://example.invalid",
    )

    assert not any("/rest/v1/patients" in url for _, url in requested)
    assert result.as_dict()["patients_upserted"] == 0


def test_http_client_blocks_patients_endpoint(monkeypatch):
    attempts = []

    class Response:
        status = 200
        headers = {"Content-Type": "application/json"}

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self):
            return b"{}"

    def fake_urlopen(request, timeout):
        attempts.append(request)
        return Response()

    monkeypatch.setattr(migrate.urllib.request, "urlopen", fake_urlopen)
    client = migrate.HttpSupabaseClient("https://example.invalid", "dummy-key")

    with pytest.raises(migrate.RemoteError):
        client._request(
            "POST",
            "https://example.invalid/rest/v1/patients?select=legacy_patient_id",
            "dummy-key",
            payload=b"{}",
        )

    assert attempts == []


def test_verify_only_makes_no_writes_or_checkpoint(tmp_path):
    staging = create_staging(tmp_path)
    state_path = staging / "upload_state.json"
    client = FakeClient()

    result = migrate.migrate(
        staging, state_path, client, verify_only=True, verify_remote=True
    )

    summary = result.as_dict()
    assert client.writes == []
    assert not state_path.exists()
    assert summary["failed"] == 0
    assert summary["verify"]["counts_match"] is True


def test_verify_flags_without_upload_flags_resolve_to_verify_only(monkeypatch):
    captured = {}

    def fake_migrate(*args, **kwargs):
        captured.update(kwargs)
        return migrate.RunSummary({}, None)

    monkeypatch.setattr(migrate, "migrate", fake_migrate)
    monkeypatch.setenv("SUPABASE_URL", "https://example.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "dummy-key")
    monkeypatch.setenv("SUPABASE_BUCKET", "diamond_xrays")

    assert migrate.main(["--verify-remote", "--verify-hash-sample", "25"]) == 0
    assert captured["verify_only"] is True


def test_verify_reconciles_absolute_counts_against_baseline(tmp_path):
    staging = create_staging(tmp_path)

    class CountingClient(FakeClient):
        def table_counts(self):
            return {"studies": 6, "images": 12}

    result = migrate.migrate(
        staging,
        staging / "upload_state.json",
        CountingClient(),
        verify_only=True,
        verify_remote=True,
        baseline_counts={"studies": 5, "images": 10},
    )

    report = result.as_dict()["verify"]
    assert report["expected_counts"] == {"studies": 6, "images": 12}
    assert report["counts_match"] is True


def test_decode_t_location_uses_screen_quadrant_order():
    raw = "0" + "1" + "0" * 7 + "1" + "0" * 23
    teeth, dentition = migrate.decode_t_location(raw)

    assert teeth == [1, 9]
    assert dentition == "permanent"
