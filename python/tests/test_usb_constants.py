from handy_decoder import usb_constants as uc


def test_wire_and_frame_size_invariants() -> None:
    """The captured row byte stride and decoded frame geometry must stay consistent."""
    assert uc.WIRE_BYTES == (uc.HEIGHT + 4) * uc.WIRE_STRIDE_WORDS
    assert uc.WIRE_STRIDE_WORDS == 0x976
    assert uc.WIRE_WORDS_PER_ROW == 0x4BB
    assert uc.WIRE_STRIDE_WORDS == uc.WIRE_WORDS_PER_ROW * 2
    assert uc.FRAME_BYTES == uc.WIDTH * uc.HEIGHT * 2
    assert uc.IMAGE_PIXELS == uc.WIDTH * uc.HEIGHT
    assert uc.WIRE_BYTES - uc.FRAME_BYTES == 44_888
    assert uc.WIRE_ROW_OFFSET == 3
    assert uc.PIXEL_WORD_OFFSET == 9
    assert uc.MARKER_BYTE == 0xAA
    assert uc.IMAGE_BITS == 4
