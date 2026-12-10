"""Signed clamp, auto-window, gamma LUT, and paired-JPEG validation.

The arithmetic mirrors Phase 12 §12.4: the window is inverted, conversion
truncates toward zero, and the gamma LUT rounds each entry with ``+0.5``.
"""

from __future__ import annotations

import os
import subprocess
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

from .usb_constants import (
    CLAMP_MAX,
    DEFAULT_GAMMA,
    GAMMA_MAX,
    GAMMA_MIN,
    HIST_BINS,
    HIGH_QUANTILE_CONST,
    LOW_QUANTILE_CONST,
)


@dataclass(frozen=True)
class Window:
    f34: int
    f38: int
    threshold: float
    cumulative_below: int
    cumulative_above: int


@dataclass(frozen=True)
class ValidationMetrics:
    exact_percent: float
    rmse: float
    pearson: float
    mae: float


def clamp_to_12bit(img: np.ndarray) -> np.ndarray:
    """Interpret words as signed 16-bit and clamp them to [0, 4095]."""
    signed = np.asarray(img).astype(np.int16, copy=False)
    return np.clip(signed, 0, CLAMP_MAX).astype(np.uint16, copy=False)


def compute_window(
    img: np.ndarray,
    *,
    low: float = LOW_QUANTILE_CONST,
    high: float = HIGH_QUANTILE_CONST,
    bins: int = HIST_BINS,
) -> Window:
    """Recover the two histogram cutoffs and their cumulative counts."""
    clamped = clamp_to_12bit(img)
    histogram = np.bincount(clamped.ravel(), minlength=bins)
    count = clamped.size
    threshold = np.float64(low) * np.float64(count)

    cumulative = np.cumsum(histogram)
    low_index = int(np.flatnonzero(cumulative > threshold)[0])

    from_top = np.cumsum(histogram[::-1])
    top_threshold = np.float64(1.0) * np.float64(count) - np.float64(high) * np.float64(count)
    top_index = int(np.flatnonzero(from_top >= top_threshold)[0])
    high_bin = bins - 1 - top_index

    return Window(
        f34=low_index + 1,
        f38=high_bin - 1,
        threshold=float(threshold),
        cumulative_below=int(cumulative[low_index]),
        cumulative_above=int(from_top[top_index]),
    )


def apply_window(img: np.ndarray, window: Window) -> np.ndarray:
    """Convert clamped raw words to inverted 8-bit luma with truncation."""
    clamped = clamp_to_12bit(img).astype(np.float64, copy=False)
    scale = np.float64(255.0) / np.float64(window.f34 - window.f38)
    values = (clamped - np.float64(window.f38)) * scale
    values = np.clip(values, 0.0, 255.0)
    return np.trunc(values).astype(np.uint8)


def build_gamma_lut(gamma: float = DEFAULT_GAMMA) -> np.ndarray:
    """Build the recovered 256-entry gamma LUT."""
    if not GAMMA_MIN < gamma < GAMMA_MAX:
        raise ValueError(f"gamma must be in ({GAMMA_MIN}, {GAMMA_MAX})")
    indices = np.arange(256, dtype=np.float64)
    exponent = np.float64(1.0) / np.float64(gamma)
    values = np.float64(255.0) * np.power(indices / np.float64(255.0), exponent)
    return np.minimum(255.0, np.trunc(values + np.float64(0.5))).astype(np.uint8)


def apply_gamma(luma8: np.ndarray, lut: np.ndarray) -> np.ndarray:
    """Apply the LUT pointwise."""
    return lut[np.asarray(luma8)]


def tone_map(
    img: np.ndarray,
    *,
    gamma: float = DEFAULT_GAMMA,
    window: Window | None = None,
) -> tuple[np.ndarray, Window]:
    """Clamp, auto-window, and gamma-map a raw 16-bit frame."""
    resolved_window = compute_window(img) if window is None else window
    luma8 = apply_window(img, resolved_window)
    return apply_gamma(luma8, build_gamma_lut(gamma)), resolved_window


_PS_GDI_GRAY = r"""
Add-Type -AssemblyName System.Drawing
$src = $null
$bmp = $null
$g = $null
$data = $null
try {
    $src = [System.Drawing.Image]::FromFile($args[0])
    $bmp = New-Object System.Drawing.Bitmap($src.Width, $src.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.DrawImage($src, 0, 0, $bmp.Width, $bmp.Height)
    $g.Dispose()
    $g = $null

    $rect = New-Object System.Drawing.Rectangle(0, 0, $bmp.Width, $bmp.Height)
    $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $w = $bmp.Width
    $h = $bmp.Height
    $gray = New-Object byte[] ($w * $h)
    $row = New-Object byte[] ($data.Stride)
    for ($y = 0; $y -lt $h; $y++) {
        $ptr = [IntPtr]($data.Scan0.ToInt64() + [int64]$y * [int64]$data.Stride)
        [System.Runtime.InteropServices.Marshal]::Copy($ptr, $row, 0, $data.Stride)
        $base = $y * $w
        for ($x = 0; $x -lt $w; $x++) {
            $i = $x * 3
            $gray[$base + $x] = [byte][math]::Round(($row[$i + 2] + $row[$i + 1] + $row[$i]) / 3.0)
        }
    }
    [System.IO.File]::WriteAllBytes($args[1], $gray)
} finally {
    if ($data -ne $null) { $bmp.UnlockBits($data) }
    if ($g -ne $null) { $g.Dispose() }
    if ($src -ne $null) { $src.Dispose() }
    if ($bmp -ne $null) { $bmp.Dispose() }
}
"""


def gray_from_rgb(rgb: np.ndarray) -> np.ndarray:
    """Reduce 24-bpp RGB to luma the way the Phase 12 reference did.

    GDI+ averaged the three channels and banker-rounded the result. Keeping
    that formula in the portable path means both platforms compare against
    the same reference definition; only the underlying JPEG decoder can still
    differ.
    """
    channels = np.asarray(rgb).astype(np.float64, copy=False)
    if channels.ndim != 3 or channels.shape[2] != 3:
        raise ValueError("expected an (H, W, 3) RGB array")
    return np.round(channels.mean(axis=2)).astype(np.uint8)


def _decode_reference_gray(jpeg_path: Path) -> np.ndarray:
    """Decode the paired JPEG the same way the Phase 12 validation did.

    The recorded Phase 12 metrics used GDI+ 24-bpp RGB with banker-rounded
    channel averages. Non-Windows builds decode with Pillow and apply the same
    banker-rounded average, so the two paths differ only in decoder output.
    """
    if os.name == "nt":
        temporary = Path(tempfile.gettempdir()) / f"handy-decoder-gray-{uuid.uuid4().hex}.bin"
        try:
            input_argument = str(jpeg_path).replace("'", "''")
            output_argument = str(temporary).replace("'", "''")
            command = f"& {{ {_PS_GDI_GRAY} }} '{input_argument}' '{output_argument}'"
            completed = subprocess.run(
                [
                    "powershell.exe",
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    command,
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            if completed.returncode == 0 and temporary.exists():
                return np.frombuffer(temporary.read_bytes(), dtype=np.uint8).copy()
        finally:
            if temporary.exists():
                temporary.unlink()

    with Image.open(jpeg_path) as image:
        return gray_from_rgb(np.asarray(image.convert("RGB")))


def validate_against_jpeg(predicted: np.ndarray, jpeg_path: Path) -> ValidationMetrics:
    """Compare a predicted luma frame against the paired JPEG reference."""
    reference = _decode_reference_gray(Path(jpeg_path))

    if reference.size != predicted.size:
        raise ValueError("predicted frame and paired JPEG dimensions differ")
    reference = reference.reshape(predicted.shape)

    expected = reference.astype(np.int16, copy=False)
    actual = np.asarray(predicted).astype(np.int16, copy=False)
    difference = actual - expected
    count = expected.size

    exact_percent = float(np.count_nonzero(difference == 0)) / float(count) * 100.0
    rmse = float(np.sqrt(np.mean(difference.astype(np.float64) ** 2)))
    mae = float(np.mean(np.abs(difference).astype(np.float64)))
    pearson = float(
        np.corrcoef(
            actual.ravel().astype(np.float64, copy=False),
            expected.ravel().astype(np.float64, copy=False),
        )[0, 1]
    )

    return ValidationMetrics(
        exact_percent=exact_percent,
        rmse=rmse,
        pearson=pearson,
        mae=mae,
    )
