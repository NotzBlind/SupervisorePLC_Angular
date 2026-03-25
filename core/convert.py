from __future__ import annotations

import struct
from typing import List

from .models import WordOrder


def words_to_int16(w: int) -> int:
    w &= 0xFFFF
    return w - 0x10000 if (w & 0x8000) else w


def uint32_to_int32(u: int) -> int:
    u &= 0xFFFFFFFF
    return u - 0x100000000 if (u & 0x80000000) else u


def words_to_uint32(w0: int, w1: int, order: WordOrder) -> int:
    low, high = (w0, w1) if order == "LOW_HIGH" else (w1, w0)
    return ((high & 0xFFFF) << 16) | (low & 0xFFFF)


def uint32_to_words(u: int, order: WordOrder) -> List[int]:
    u &= 0xFFFFFFFF
    low = u & 0xFFFF
    high = (u >> 16) & 0xFFFF
    return [low, high] if order == "LOW_HIGH" else [high, low]


def words_to_float32(w0: int, w1: int, order: WordOrder) -> float:
    u = words_to_uint32(w0, w1, order)
    return struct.unpack(">f", u.to_bytes(4, "big"))[0]


def float32_to_words(v: float, order: WordOrder) -> List[int]:
    b = struct.pack(">f", float(v))
    u = int.from_bytes(b, "big", signed=False)
    return uint32_to_words(u, order)


def words4_to_float64(w: List[int], order: WordOrder) -> float:
    if len(w) != 4:
        raise ValueError("LREAL richiede 4 word")
    if order == "LOW_HIGH":
        w0, w1, w2, w3 = w[0], w[1], w[2], w[3]
    else:
        w0, w1, w2, w3 = w[3], w[2], w[1], w[0]
    u = ((w3 & 0xFFFF) << 48) | ((w2 & 0xFFFF) << 32) | ((w1 & 0xFFFF) << 16) | (w0 & 0xFFFF)
    return struct.unpack(">d", u.to_bytes(8, "big"))[0]


def float64_to_words(v: float, order: WordOrder) -> List[int]:
    b = struct.pack(">d", float(v))
    u = int.from_bytes(b, "big", signed=False)
    w0 = u & 0xFFFF
    w1 = (u >> 16) & 0xFFFF
    w2 = (u >> 32) & 0xFFFF
    w3 = (u >> 48) & 0xFFFF
    base = [w0, w1, w2, w3]
    return base if order == "LOW_HIGH" else [w3, w2, w1, w0]
