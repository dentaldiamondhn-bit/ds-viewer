from pathlib import Path

import numpy as np
import pytest

from handy_decoder import usb_constants as uc
from handy_decoder import wire_unpacker as wu

CAPTURE = Path(__file__).resolve().parents[2] / "fixtures" / "captures" / "xray.pcapng"


def test_marker_scan_finds_observed_marker_in_all_three_exposures() -> None:
    for first, last in uc.XRAY_RANGES:
        wire = wu.extract_bulk_payload(CAPTURE, first, last)
        assert wu.scan_marker(wire) == 1


def test_unpacker_exact_samples() -> None:
    """Phase 10 §10.4 exposure 1 row 4 raw words map to the recorded outputs."""
    raw_words = (
        0x40E8,
        0x03A1,
        0x0E84,
        0x3A13,
        0xE84F,
        0xA13E,
        0x84FB,
        0x13EC,
    )
    expected = (
        0x0531,
        0x4DA3,
        0x0B7D,
        0x262A,
        0x04A5,
        0x0926,
        0x4CA8,
        0x0AD0,
    )
    for word, want in zip(raw_words, expected):
        assert wu.unpack_word(word) == want


def test_output_row_offset_maps_to_wire_row_four_columns_nine_onward() -> None:
    """The consumer's marker + (y+3)*0x4bb + x + 9 offset must be preserved."""
    wire = wu.extract_bulk_payload(CAPTURE, 10026, 11922)
    frame = wu.unpack_frame(wire, marker=1)
    expected = np.array(
        [0x0A87, 0x0AA5, 0x0AF9, 0x0ABE, 0x0AD6, 0x0AAC, 0x0A96, 0x0AF1],
        dtype=np.uint16,
    )
    np.testing.assert_array_equal(frame[1, :8], expected)


def test_exposure_means_match_dll_mapped_signatures() -> None:
    for (first, last), expected in zip(uc.XRAY_RANGES, uc.EXPECTED_EXPOSURE_MEANS):
        wire = wu.extract_bulk_payload(CAPTURE, first, last)
        assert len(wire) == uc.WIRE_BYTES
        frame = wu.unpack_frame(wire, marker=1)
        assert frame.shape == (uc.HEIGHT, uc.WIDTH)
        assert frame.dtype == np.uint16
        assert float(frame.mean()) == pytest.approx(expected, abs=1e-6)


def test_unsupported_width_is_rejected() -> None:
    wire = wu.extract_bulk_payload(CAPTURE, 10026, 11922)
    with pytest.raises(wu.UnsupportedGeometryError):
        wu.unpack_frame(wire, width=1402)


def test_short_wire_buffer_is_rejected() -> None:
    with pytest.raises(ValueError):
        wu.unpack_frame(b"\x00" * (uc.WIRE_BYTES - 2))
