"""Numeric contracts recovered from the shipped capture and disassembly.

No device identifier, license value, credential, or secret is stored here.
"""

WIDTH: int = 1200
HEIGHT: int = 1600
IMAGE_PIXELS: int = 1_920_000

WIRE_BYTES: int = 3_884_888
FRAME_BYTES: int = 3_840_000
# Plan-compatible per-row stride value: 0x976 bytes, i.e. 0x4bb 16-bit words.
WIRE_STRIDE_WORDS: int = 0x976
WIRE_WORDS_PER_ROW: int = 0x4BB
ROW_PAD_WORDS: int = 11
WIRE_ROW_OFFSET: int = 3
PIXEL_WORD_OFFSET: int = 9
MARKER_SCAN_BYTES: int = 10
MARKER_BYTE: int = 0xAA
IMAGE_BITS: int = 4

BULK_ENDPOINT: int = 0x82
MAX_PACKET_SIZE: int = 512
BM_REQUEST_OUT: int = 0x40
BM_REQUEST_IN: int = 0xC0
VENDOR_ID: int = 0x04B4
PRODUCT_ID: int = 0x0042
INTERFACE: int = 0

CMD_B5: int = 0xB5
CMD_B6: int = 0xB6
CMD_B7: int = 0xB7
CMD_B8: int = 0xB8
CMD_B9: int = 0xB9
CMD_B1: int = 0xB1
CMD_BC: int = 0xBC
CMD_BD: int = 0xBD
CMD_BE: int = 0xBE
CMD_C3: int = 0xC3
CMD_C4: int = 0xC4
CMD_C6: int = 0xC6

TRIGGER_BAD_LIMIT: int = 50
TRIGGER_PIXEL_LIMIT: int = 4000
TRIGGER_MARGIN_DEFAULT: int = 20

HIST_BINS: int = 4096
CLAMP_MAX: int = 4095
LOW_QUANTILE_CONST: float = 0.0020000000949949026
HIGH_QUANTILE_CONST: float = 0.9979999999050051
DEFAULT_GAMMA: float = 0.8
GAMMA_MIN: float = 0.1
GAMMA_MAX: float = 3.0

PIXMAP_MAX_SIZE: int = 0x19000
PIXMAP_MAX_RECORDS: int = 0x2710
PIXMAP_RECORD_STRIDE: int = 0x0E

XRAY_RANGES = ((10026, 11922), (23272, 25168), (34938, 36834))
EXPECTED_EXPOSURE_MEANS = (1329.8841390625, 485.2581953125, 583.3878015625)

USBPCAP_LINKTYPE: int = 249
USBPCAP_ENDPOINT_OFFSET: int = 21
USBPCAP_HEADER_BYTES: int = 27
