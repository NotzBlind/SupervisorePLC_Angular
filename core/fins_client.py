from __future__ import annotations

import socket
import struct
from typing import List

from .models import BoolArea


class FinsUdpClient:
    def __init__(self, plc_ip: str, plc_node: int, pc_node: int, port: int = 9600, timeout_s: float = 1.0):
        self.plc_ip = plc_ip
        self.plc_node = plc_node
        self.pc_node = pc_node
        self.port = port
        self.timeout_s = timeout_s
        self._sid = 0

    def _next_sid(self) -> int:
        self._sid = (self._sid + 1) & 0xFF
        return self._sid

    def _build_header(self) -> bytes:
        return bytes([0x80, 0x00, 0x02, 0x00, self.plc_node, 0x00, 0x00, self.pc_node, 0x00, self._next_sid()])

    def _send_recv(self, frame: bytes) -> bytes:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.settimeout(self.timeout_s)
            s.sendto(frame, (self.plc_ip, self.port))
            resp, _ = s.recvfrom(4096)
            return resp

    @staticmethod
    def _check(resp: bytes) -> bytes:
        if len(resp) < 14:
            raise RuntimeError(f"Risposta FINS troppo corta: {len(resp)}")
        end_code = struct.unpack(">H", resp[12:14])[0]
        if end_code != 0x0000:
            raise RuntimeError(f"FINS end code != 0: 0x{end_code:04X}")
        return resp[14:]

    def memory_area_read(self, area_code: int, word_addr: int, bit_addr: int, items: int) -> bytes:
        header = self._build_header()
        cmd = bytes([0x01, 0x01])
        addr_hi = (word_addr >> 8) & 0xFF
        addr_lo = word_addr & 0xFF
        bit = bit_addr & 0xFF
        n_hi = (items >> 8) & 0xFF
        n_lo = items & 0xFF
        frame = header + cmd + bytes([area_code, addr_hi, addr_lo, bit, n_hi, n_lo])
        resp = self._send_recv(frame)
        return self._check(resp)

    def memory_area_write(self, area_code: int, word_addr: int, bit_addr: int, items: int, payload: bytes) -> None:
        header = self._build_header()
        cmd = bytes([0x01, 0x02])
        addr_hi = (word_addr >> 8) & 0xFF
        addr_lo = word_addr & 0xFF
        bit = bit_addr & 0xFF
        n_hi = (items >> 8) & 0xFF
        n_lo = items & 0xFF
        frame = header + cmd + bytes([area_code, addr_hi, addr_lo, bit, n_hi, n_lo]) + payload
        resp = self._send_recv(frame)
        _ = self._check(resp)

    def read_dm_words(self, dm_word: int, words: int) -> List[int]:
        payload = self.memory_area_read(area_code=0x82, word_addr=dm_word, bit_addr=0, items=words)
        if len(payload) < 2 * words:
            raise RuntimeError(f"Payload corto: {len(payload)} < {2*words}")
        return [int(struct.unpack(">H", payload[2 * i : 2 * i + 2])[0]) for i in range(words)]

    def write_dm_words(self, dm_word: int, words: List[int]) -> None:
        payload = b"".join(int(w & 0xFFFF).to_bytes(2, "big") for w in words)
        self.memory_area_write(area_code=0x82, word_addr=dm_word, bit_addr=0, items=len(words), payload=payload)

    def read_bit(self, area: BoolArea, word_addr: int, bit: int) -> int:
        area_map = {"CIO": 0x30, "WR": 0x31, "HR": 0x32, "DM": 0x02}
        payload = self.memory_area_read(area_code=area_map[area], word_addr=word_addr, bit_addr=bit, items=1)
        if len(payload) < 1:
            raise RuntimeError("Payload bit vuoto")
        return 1 if (payload[0] & 0x01) else 0

    def write_bit(self, area: BoolArea, word_addr: int, bit: int, value: int) -> None:
        area_map = {"CIO": 0x30, "WR": 0x31, "HR": 0x32, "DM": 0x02}
        v = 1 if int(value) != 0 else 0
        self.memory_area_write(area_code=area_map[area], word_addr=word_addr, bit_addr=bit, items=1, payload=bytes([v]))
