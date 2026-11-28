"""Pure-Python port of the Scilib21 correction routines from Phase 12 §12.2.

Offset and gain corrections wrap as 16-bit words; nothing here clamps to
``[0, 4095]``. That clamp belongs exclusively to :mod:`handy_decoder.tonemap`.
"""

from __future__ import annotations

import json
import math
import struct
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .usb_constants import PIXMAP_MAX_RECORDS, PIXMAP_MAX_SIZE

_ALLOWED_TAGS = (b"P", b"R", b"C")
_NEIGHBORS = (
    (0x01, -1, -1),
    (0x02, 0, -1),
    (0x04, 1, -1),
    (0x08, 1, 0),
    (0x10, 1, 1),
    (0x20, 0, 1),
    (0x40, -1, 1),
    (0x80, -1, 0),
)


@dataclass(frozen=True)
class PixmapRecord:
    tag: bytes
    fields: tuple[int, int, int, int, int]
    side: int
    extra: int


def apply_offset(img: np.ndarray, offset: np.ndarray) -> None:
    """``dst[i] = (WORD)(dst[i] - offset[i])`` with 16-bit wraparound."""
    result = (
        img.astype(np.int32, copy=False) - np.asarray(offset).astype(np.int32, copy=False)
    ) & 0xFFFF
    img[...] = result.astype(np.uint16, copy=False)


def apply_gain(img: np.ndarray, gain: np.ndarray, seed: int = 0) -> None:
    """Apply signed-mean gain correction with truncation toward zero."""
    gain_words = np.asarray(gain)
    count = img.size
    if count == 0 or gain_words.size != count:
        raise ValueError("gain must have exactly the same number of elements as img")

    gain_signed = gain_words.astype(np.int16, copy=False)
    gain_sum = int(gain_signed.sum(dtype=np.int64))
    mean = (max(seed, 0) + gain_sum) / float(count)

    dst_signed = img.astype(np.int16, copy=False)
    gain_words_flat = gain_words.astype(np.uint16, copy=False).ravel()
    dst_flat = dst_signed.ravel()
    out = np.empty(count, dtype=np.uint16)

    for index in range(count):
        gain_word = int(gain_words_flat[index])
        if gain_word == 0:
            out[index] = 0
        else:
            value = math.trunc(float(int(dst_flat[index])) * mean / float(gain_word))
            out[index] = value & 0xFFFF

    img[...] = out.reshape(img.shape)


def _load_descriptor(path: Path, descriptor: Path | None) -> dict[str, object]:
    descriptor_path = descriptor if descriptor is not None else path.with_name("pixmap_format.json")
    loaded = json.loads(Path(descriptor_path).read_text(encoding="utf-8"))
    if not isinstance(loaded, dict):
        raise ValueError("pixmap descriptor must be a JSON object")
    return loaded


def read_pixmap(path: Path, descriptor: Path | None = None) -> list[PixmapRecord]:
    """Parse a fixture-derived pixmap; header bytes come from the descriptor."""
    pixmap_path = Path(path)
    data = pixmap_path.read_bytes()
    if not 1 <= len(data) <= PIXMAP_MAX_SIZE:
        raise ValueError("pixmap size is outside 1..0x19000")

    config = _load_descriptor(pixmap_path, descriptor)
    header = str(config.get("header", "")).encode("latin-1")
    separator = str(config.get("separator", "")).encode("latin-1")
    encoding = str(config.get("record_encoding", "text-decimal"))
    stride = int(config.get("record_stride", 14))
    if header and not data.startswith(header):
        raise ValueError("pixmap header does not match descriptor")
    separator_at = data.find(separator) if separator else 0
    if separator_at < 0:
        raise ValueError("pixmap separator not found")
    body = data[separator_at + len(separator) :]

    records: list[PixmapRecord] = []
    if encoding == "text-decimal":
        for line in body.splitlines():
            text = line.decode("latin-1").strip()
            if not text:
                continue
            tag = text[:1].encode("latin-1")
            if tag not in _ALLOWED_TAGS:
                raise ValueError("unknown pixmap record tag")
            parts = text[1:].split(",") if len(text) > 1 else []
            if len(parts) > 5:
                raise ValueError("pixmap record has too many fields")
            fields = [int(part, 10) for part in parts]
            if any(not 0 <= field <= 0xFFFF for field in fields):
                raise ValueError("pixmap field is outside 16 bits")
            padded = tuple(fields + [0] * (5 - len(fields)))
            records.append(PixmapRecord(tag, padded, side=0, extra=0))
            if len(records) > PIXMAP_MAX_RECORDS:
                raise ValueError("too many pixmap records")
    elif encoding == "binary":
        if stride < 14:
            raise ValueError("binary record stride is too small")
        position = 0
        while position + stride <= len(body):
            record_bytes = body[position : position + stride]
            tag = record_bytes[:1]
            if tag not in _ALLOWED_TAGS:
                raise ValueError("unknown pixmap record tag")
            fields = struct.unpack_from("<5H", record_bytes, 2)
            records.append(
                PixmapRecord(
                    tag,
                    fields,
                    side=int(record_bytes[10]),
                    extra=int(record_bytes[12]),
                )
            )
            position += stride
            if len(records) > PIXMAP_MAX_RECORDS:
                raise ValueError("too many pixmap records")
    else:
        raise ValueError("unsupported pixmap record encoding")

    return records


def _signed_word(img: np.ndarray, row: int, column: int) -> int | None:
    height, width = img.shape
    if not 0 <= row < height or not 0 <= column < width:
        return None
    return int(img.astype(np.int16, copy=False)[row, column])


def _word_or_zero(img: np.ndarray, row: int, column: int) -> int:
    value = _signed_word(img, row, column)
    return 0 if value is None else value


def _store(img: np.ndarray, row: int, column: int, value: int) -> None:
    img[row, column] = value & 0xFFFF


def fix_pixel(
    img: np.ndarray, x: int, y: int, *, mode: int, flags: int
) -> None:
    """Replace one defect pixel using the recovered mode kernel."""
    height, width = img.shape
    if not 0 <= x < width or not 0 <= y < height or not 0 <= mode <= 4:
        return

    if mode == 0:
        total = 0
        count = 0
        for bit, dy, dx in _NEIGHBORS:
            if flags & bit:
                continue
            neighbor = _signed_word(img, y + dy, x + dx)
            if neighbor is None:
                continue
            total += neighbor
            count += 1
        value = math.trunc(total / count) if count else 0

    elif mode == 1:
        if flags & 0x02:
            left = _word_or_zero(img, y, x - 2)
            left_divisor = 1
        else:
            left = 2 * _word_or_zero(img, y, x - 1)
            left_divisor = 2
        if flags & 0x20:
            right = _word_or_zero(img, y, x + 2)
            right_divisor = 1
        else:
            right = 2 * _word_or_zero(img, y, x + 1)
            right_divisor = 2
        value = math.trunc((left + right) / (left_divisor + right_divisor))

    elif mode == 2:
        if flags & 0x80:
            top = _word_or_zero(img, y - 2, x)
            top_divisor = 1
        else:
            top = 2 * _word_or_zero(img, y - 1, x)
            top_divisor = 2
        if flags & 0x08:
            bottom = _word_or_zero(img, y + 2, x)
            bottom_divisor = 1
        else:
            bottom = 2 * _word_or_zero(img, y + 1, x)
            bottom_divisor = 2
        value = math.trunc((top + bottom) / (top_divisor + bottom_divisor))

    elif mode == 3:
        lx = 1 if (flags & 0x07) == 0 else 2
        ly = 1 if (flags & 0x70) == 0 else 2
        best_k = 0
        best_cost: int | None = None
        for k in range(3):
            cost = 0
            for r in range(3):
                left = _word_or_zero(img, y - lx - 1 + k * lx + r, x - lx)
                right = _word_or_zero(img, y + ly - 1 - k * ly + r, x + ly)
                cost += (left - right) ** 2
            if best_cost is None or cost < best_cost:
                best_cost = cost
                best_k = k
        numerator = (
            _word_or_zero(img, y + best_k * lx, x - lx) * (3 - lx)
            + _word_or_zero(img, y - best_k * ly, x + ly) * (3 - ly)
        )
        value = math.trunc(numerator / (6 - lx - ly))

    else:
        lx = 1 if (flags & 0xC1) == 0 else 2
        ly = 1 if (flags & 0x1C) == 0 else 2
        best_k = 0
        best_cost = None
        for k in range(3):
            cost = 0
            for r in range(3):
                top = _word_or_zero(img, x - lx, y - lx - 1 + k * lx + r)
                bottom = _word_or_zero(img, x + ly, y + ly - 1 - k * ly + r)
                cost += (top - bottom) ** 2
            if best_cost is None or cost < best_cost:
                best_cost = cost
                best_k = k
        numerator = (
            _word_or_zero(img, x - lx, y + best_k * lx) * (3 - lx)
            + _word_or_zero(img, x + ly, y - best_k * ly) * (3 - ly)
        )
        value = math.trunc(numerator / (6 - lx - ly))

    _store(img, y, x, value)


def pixel_correction(
    img: np.ndarray, records: list[PixmapRecord], *, mode: int = 2
) -> None:
    """Apply P/R/C defect records in the vendor manner."""
    if mode > 2:
        raise ValueError("pixel-correction mode must be <= 2")

    height, width = img.shape
    for record in records:
        x0 = int(record.fields[0]) - 1
        y0 = int(record.fields[2]) - 1
        y1 = int(record.fields[3]) - 1
        flags = int(record.fields[4]) & 0xFF

        if record.tag == b"P":
            fix_pixel(img, x0, y0, mode=mode, flags=flags)
        elif record.tag == b"R":
            x1 = min(max(int(record.fields[1]) - 1, 0), width - 1)
            row_flags = flags
            if y0 == 0:
                row_flags |= 0xC1
            if y0 == height - 1:
                row_flags |= 0x1C
            columns = {0, 1, 2, width - 3, width - 2, width - 1}
            columns.update(range(min(x0, x1), max(x0, x1) + 1))
            for x in sorted(column for column in columns if 0 <= column < width):
                fix_pixel(img, x, y0, mode=mode, flags=row_flags)
        else:
            y1 = min(max(y1, 0), height - 1)
            column_flags = flags
            if x0 == 0:
                column_flags |= 0xC1
            if x0 == width - 1:
                column_flags |= 0x1C
            rows = {0, 1, 2, height - 3, height - 2, height - 1}
            rows.update(range(min(y0, y1), max(y0, y1) + 1))
            for y in sorted(row for row in rows if 0 <= row < height):
                fix_pixel(img, x0, y, mode=mode, flags=column_flags)


def calibrate(
    img: np.ndarray,
    *,
    offset: np.ndarray | None = None,
    gain: np.ndarray | None = None,
    pixmap: list[PixmapRecord] | None = None,
    pixmap_mode: int = 2,
) -> None:
    """Apply offset, gain, then pixel correction in recovered vendor order."""
    if offset is not None:
        apply_offset(img, offset)
    if gain is not None:
        apply_gain(img, gain)
    if pixmap:
        pixel_correction(img, pixmap, mode=pixmap_mode)
