from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from handy_decoder import tonemap as tm
from handy_decoder import usb_constants as uc

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures" / "raw"


def load_raw(path: Path) -> np.ndarray:
    values = np.frombuffer(path.read_bytes(), dtype=">u2")
    assert values.size == uc.IMAGE_PIXELS
    return values.reshape(uc.HEIGHT, uc.WIDTH)


def jpeg_gray(path: Path) -> np.ndarray:
    with Image.open(path) as image:
        assert image.size == (uc.WIDTH, uc.HEIGHT)
        return np.asarray(image.convert("RGB"))[:, :, 0].astype(np.int16)


def test_histogram_cutoffs_sensor0() -> None:
    window = tm.compute_window(load_raw(FIXTURES / "Sensor0.raw"))
    assert window.f34 == 73
    assert window.f38 == 1488
    assert window.cumulative_below == 4297
    assert window.cumulative_above == 3913
    assert window.threshold == pytest.approx(3840.000182390213, abs=1e-9)


def test_histogram_cutoffs_sensor8() -> None:
    window = tm.compute_window(load_raw(FIXTURES / "Sensor8.raw"))
    assert window.f34 == 300
    assert window.f38 == 2722
    assert window.cumulative_below == 3872
    assert window.cumulative_above == 3932
    assert window.threshold == pytest.approx(3840.000182390213, abs=1e-9)


def test_gamma_lut_08_matches_direct_float_reference() -> None:
    lut = tm.build_gamma_lut(0.8)
    reference = np.array(
        [min(255, int(255 * (i / 255.0) ** 1.25 + 0.5)) for i in range(256)],
        dtype=np.uint8,
    )
    np.testing.assert_array_equal(lut, reference)
    assert lut[0] == 0
    assert lut[255] == 255
    assert np.all(np.diff(lut.astype(np.int16)) >= 0)


def test_paired_jpeg_sensor0_meets_recovered_metrics() -> None:
    raw = load_raw(FIXTURES / "Sensor0.raw")
    mapped, _ = tm.tone_map(raw)
    metrics = tm.validate_against_jpeg(mapped, FIXTURES / "242-350-2877.jpg")
    assert metrics.pearson >= 0.9832
    assert metrics.rmse <= 12.20
    assert metrics.exact_percent >= 4.01
    assert metrics.pearson == pytest.approx(0.983296, abs=1e-5)
    assert metrics.rmse == pytest.approx(12.195945, abs=1e-5)
    assert metrics.exact_percent == pytest.approx(4.016563, abs=1e-5)


def test_paired_jpeg_sensor8_meets_recovered_metrics() -> None:
    raw = load_raw(FIXTURES / "Sensor8.raw")
    mapped, _ = tm.tone_map(raw)
    metrics = tm.validate_against_jpeg(mapped, FIXTURES / "243-352-2885.jpg")
    assert metrics.pearson >= 0.9808
    assert metrics.rmse <= 11.15
    assert metrics.exact_percent >= 4.19
    assert metrics.pearson == pytest.approx(0.980820, abs=1e-5)
    assert metrics.rmse == pytest.approx(11.142516, abs=1e-5)
    assert metrics.exact_percent == pytest.approx(4.190521, abs=1e-5)
