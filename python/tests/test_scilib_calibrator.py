import json
import struct
from pathlib import Path

import numpy as np

from handy_decoder import scilib_calibrator as cal

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures" / "calibration"
PIXMAP = FIXTURES / "pixmap.bin"
DESCRIPTOR = FIXTURES / "pixmap_format.json"


def test_offset_correction_wraps_without_clamping() -> None:
    img = np.array([[0x0005]], dtype=np.uint16)
    offset = np.array([[0x0008]], dtype=np.uint16)
    cal.apply_offset(img, offset)
    assert int(img[0, 0]) == 0xFFFD


def test_gain_correction_uses_signed_gain_mean_and_truncation() -> None:
    img = np.array([[5, 10, 65531]], dtype=np.uint16)
    gain = np.array([[0, 2, 2]], dtype=np.uint16)
    cal.apply_gain(img, gain)
    assert int(img[0, 0]) == 0
    assert int(img[0, 1]) == 6
    assert int(img[0, 2]) == 65533


def test_fix_pixel_modes_use_recovered_kernels() -> None:
    base = np.array(
        [
            [5, 200, 12, 73, 28],
            [66, 9, 54, 2, 87],
            [33, 95, 7, 61, 20],
            [78, 16, 49, 3, 92],
            [24, 70, 35, 88, 11],
        ],
        dtype=np.uint16,
    )
    expected = {0: 36, 1: 78, 2: 51, 3: 71, 4: 9}
    for mode, want in expected.items():
        img = base.copy()
        cal.fix_pixel(img, 2, 2, mode=mode, flags=0)
        assert int(img[2, 2]) == want


def test_real_pixmap_fixture_has_only_expected_tags() -> None:
    records = cal.read_pixmap(PIXMAP, descriptor=DESCRIPTOR)
    assert len(records) == 2760
    assert {record.tag for record in records} <= {b"P", b"R", b"C"}
    assert all(len(record.fields) == 5 for record in records)
    assert all(0 <= record.extra <= 255 for record in records)


def test_binary_pixmap_extra_byte_is_preserved(tmp_path: Path) -> None:
    descriptor = {
        "format_version": 1,
        "header": "HDR",
        "separator": "<BEGIN>",
        "record_stride": 14,
        "record_encoding": "binary",
        "coordinate_base": 1,
    }
    desc_path = tmp_path / "descriptor.json"
    desc_path.write_text(json.dumps(descriptor), encoding="utf-8")
    record = bytearray(14)
    record[0] = ord("P")
    struct.pack_into("<HHHHH", record, 2, 4, 0, 7, 0, 0)
    record[12] = 0x7E
    pixmap_path = tmp_path / "binary.pixmap"
    pixmap_path.write_bytes(b"HDR<BEGIN>" + bytes(record))
    records = cal.read_pixmap(pixmap_path, descriptor=desc_path)
    assert len(records) == 1
    assert records[0].tag == b"P"
    assert records[0].extra == 0x7E
    assert records[0].fields[0] == 4
    assert records[0].fields[2] == 7


def test_calibrate_applies_offset_then_gain_then_pixel_correction() -> None:
    img = np.array([[10, 10], [10, 10]], dtype=np.uint16)
    offset = np.array([[5, 0], [0, 0]], dtype=np.uint16)
    gain = np.array([[2, 2], [2, 2]], dtype=np.uint16)
    record = cal.PixmapRecord(b"P", (1, 0, 1, 0, 0), side=0, extra=0)
    cal.calibrate(img, offset=offset, gain=gain, pixmap=[record])
    assert int(img[0, 0]) == 5
    assert int(img[0, 1]) == 10
