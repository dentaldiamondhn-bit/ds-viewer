"""Read-only pcapng extraction and exact width-0x4b0 bit unpacking."""

from __future__ import annotations

import struct
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .usb_constants import (
    BULK_ENDPOINT,
    HEIGHT,
    IMAGE_BITS,
    MARKER_BYTE,
    MARKER_SCAN_BYTES,
    PIXEL_WORD_OFFSET,
    WIDTH,
    WIRE_BYTES,
    WIRE_ROW_OFFSET,
    WIRE_WORDS_PER_ROW,
    USBPCAP_ENDPOINT_OFFSET,
    USBPCAP_HEADER_BYTES,
)

_WIRE_ROW_STRIDE_WORDS = WIRE_WORDS_PER_ROW
_U32_MASK = np.uint64(0xFFFFFFFF)
_U16_MASK = np.uint64(0xFFFF)


class UnsupportedGeometryError(ValueError):
    """Raised when a width other than the observed 1200 is requested."""


@dataclass(frozen=True)
class FrameStats:
    minimum: int
    maximum: int
    mean: float
    total: int


def extract_bulk_payload(pcap_path: Path, first_frame: int, last_frame: int) -> bytes:
    """Read endpoint 0x82 payload bytes from an inclusive 1-based pcapng frame range.

    USBPcap pseudoheaders are 27 bytes; the endpoint byte is at offset 21. This
    parser reads only the pcapng file and never invokes an external tool.
    """
    if first_frame < 1 or last_frame < first_frame:
        raise ValueError("frame range must be 1-based and ordered")

    data = Path(pcap_path).read_bytes()
    payloads: list[bytes] = []
    frame_number = 0
    offset = 0

    while offset + 8 <= len(data):
        block_type, block_length = struct.unpack_from("<II", data, offset)
        if block_length < 12 or offset + block_length > len(data):
            raise ValueError(f"invalid pcapng block length at byte {offset}")
        body = data[offset + 8 : offset + block_length - 4]

        if block_type == 6:  # Enhanced Packet Block
            frame_number += 1
            if first_frame <= frame_number <= last_frame:
                captured_length = struct.unpack_from("<I", body, 12)[0]
                packet = body[20 : 20 + captured_length]
                if (
                    len(packet) > USBPCAP_ENDPOINT_OFFSET
                    and packet[USBPCAP_ENDPOINT_OFFSET] == BULK_ENDPOINT
                ):
                    payloads.append(packet[USBPCAP_HEADER_BYTES:])
        elif block_type == 3:  # Simple Packet Block
            frame_number += 1
            if first_frame <= frame_number <= last_frame:
                original_length = struct.unpack_from("<I", body, 0)[0]
                packet = body[4 : 4 + min(original_length, len(body) - 4)]
                if (
                    len(packet) > USBPCAP_ENDPOINT_OFFSET
                    and packet[USBPCAP_ENDPOINT_OFFSET] == BULK_ENDPOINT
                ):
                    payloads.append(packet[USBPCAP_HEADER_BYTES:])

        offset += block_length

    return b"".join(payloads)


def scan_marker(wire: bytes, scan_bytes: int = MARKER_SCAN_BYTES) -> int:
    """Return the even-offset loop index of the first 0xaa byte."""
    for index in range(scan_bytes // 2):
        if wire[2 * index] == MARKER_BYTE:
            return index
    return scan_bytes // 2


def unpack_word(word: int, bits: int = IMAGE_BITS) -> int:
    """Apply the §10.1 word formula and return the stored low 16 bits."""
    if not 0 <= word <= 0xFFFF:
        raise ValueError("word must be an unsigned 16-bit value")
    if bits < 1:
        raise ValueError("bits must be positive")

    first = (word >> 8) & 0xFF
    second = word & 0xFF
    shifted = (first & 0x7F) << 7
    half = second >> 1

    if second & 1:
        num = (0x375B - shifted - half) & 0xFFFFFFFF
        scaled = ((num * 0x244) // bits) & 0xFFFFFFFF
        value = ((scaled * 0x51EB851F) >> 32) >> 5
    else:
        num = (0x3538 - shifted - half) & 0xFFFFFFFF
        value = num // bits

    return value & 0xFFFF


def unpack_frame(
    wire: bytes,
    *,
    width: int = WIDTH,
    height: int = HEIGHT,
    bits: int = IMAGE_BITS,
    marker: int | None = None,
    offset: int = 0,
) -> np.ndarray:
    """Unpack a wire payload into a big-endian-semantic uint16 frame."""
    if width != WIDTH:
        raise UnsupportedGeometryError(f"width {width} is unsupported; expected {WIDTH}")
    if height < 1 or bits < 1 or offset < 0:
        raise ValueError("height and bits must be positive; offset must be non-negative")
    expected = (height + 4) * _WIRE_ROW_STRIDE_WORDS * 2
    if len(wire) - offset < expected:
        raise ValueError(
            f"wire payload too short: need {expected} bytes from offset {offset}, "
            f"have {len(wire) - offset}"
        )
    if len(wire) - offset < WIRE_BYTES:
        raise ValueError("wire payload must contain at least WIRE_BYTES bytes")

    resolved_marker = scan_marker(wire[offset:]) if marker is None else marker
    if resolved_marker < 0:
        raise ValueError("marker must be non-negative")

    raw = np.frombuffer(wire, dtype=np.uint8, count=len(wire) - offset, offset=offset)
    rows = np.arange(height, dtype=np.uint64)[:, None]
    columns = np.arange(width, dtype=np.uint64)[None, :]
    src = (
        np.uint64(resolved_marker)
        + (rows + np.uint64(WIRE_ROW_OFFSET)) * np.uint64(_WIRE_ROW_STRIDE_WORDS)
        + columns
        + np.uint64(PIXEL_WORD_OFFSET)
    ) * np.uint64(2)

    first = raw[src].astype(np.uint64)
    second = raw[src + np.uint64(1)].astype(np.uint64)
    shifted = (first & np.uint64(0x7F)) << np.uint64(7)
    half = second >> np.uint64(1)
    odd = (second & np.uint64(1)).astype(bool)

    divisor = np.uint64(bits)
    even_num = (np.uint64(0x3538) - shifted - half) & _U32_MASK
    even_value = even_num // divisor

    odd_num = (np.uint64(0x375B) - shifted - half) & _U32_MASK
    scaled = ((odd_num * np.uint64(0x244)) // divisor) & _U32_MASK
    odd_value = ((scaled * np.uint64(0x51EB851F)) >> np.uint64(32)) >> np.uint64(5)

    values = np.where(odd, odd_value, even_value) & _U16_MASK
    return values.astype(np.uint16).reshape(height, width)


def frame_stats(img: np.ndarray) -> FrameStats:
    """Return stored-uint16 statistics for a decoded frame."""
    return FrameStats(
        minimum=int(img.min()),
        maximum=int(img.max()),
        mean=float(img.mean()),
        total=int(img.sum(dtype=np.uint64)),
    )
