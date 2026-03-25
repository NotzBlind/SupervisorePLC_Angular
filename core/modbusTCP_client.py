from __future__ import annotations

import socket
import struct
from typing import List

from .models import BoolArea


class ModbusTcpClient:
    def __init__(self, plc_ip: str, unit_id: int = 1, port: int = 502, timeout_s: float = 1.0):
        self.plc_ip = plc_ip
        self.unit_id = int(unit_id)
        self.port = int(port)
        self.timeout_s = float(timeout_s)
        self._transaction_id = 0
        self._sock: socket.socket | None = None

    def _next_tid(self) -> int:
        self._transaction_id = (self._transaction_id + 1) & 0xFFFF
        return self._transaction_id

    def close(self) -> None:
        sock = self._sock
        self._sock = None
        if sock is None:
            return
        try:
            sock.close()
        except OSError:
            pass

    def _ensure_connected(self) -> socket.socket:
        if self._sock is not None:
            return self._sock
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(self.timeout_s)
        sock.connect((self.plc_ip, self.port))
        self._sock = sock
        return sock

    def _send_recv_once(self, pdu: bytes) -> bytes:
        tid = self._next_tid()
        mbap = struct.pack(">HHHB", tid, 0, len(pdu) + 1, self.unit_id)
        frame = mbap + pdu

        sock = self._ensure_connected()
        sock.sendall(frame)

        header = self._recv_exact(sock, 7)
        rx_tid, proto_id, length, rx_unit = struct.unpack(">HHHB", header)
        if rx_tid != tid:
            raise RuntimeError(f"Transaction ID Modbus non valido: atteso {tid}, ricevuto {rx_tid}")
        if proto_id != 0:
            raise RuntimeError(f"Protocol ID Modbus non valido: {proto_id}")
        if rx_unit != self.unit_id:
            raise RuntimeError(f"Unit ID Modbus non valido: atteso {self.unit_id}, ricevuto {rx_unit}")

        payload = self._recv_exact(sock, max(0, length - 1))
        return payload

    def _send_recv(self, pdu: bytes) -> bytes:
        try:
            return self._send_recv_once(pdu)
        except (OSError, RuntimeError):
            self.close()
            return self._send_recv_once(pdu)

    @staticmethod
    def _recv_exact(sock: socket.socket, size: int) -> bytes:
        chunks = bytearray()
        while len(chunks) < size:
            part = sock.recv(size - len(chunks))
            if not part:
                raise RuntimeError("Connessione Modbus TCP chiusa dal peer")
            chunks.extend(part)
        return bytes(chunks)

    @staticmethod
    def _check_response(payload: bytes, function_code: int) -> bytes:
        if len(payload) < 1:
            raise RuntimeError("Risposta Modbus TCP vuota")

        rx_fc = payload[0]
        if rx_fc == (function_code | 0x80):
            exc = payload[1] if len(payload) > 1 else 0
            raise RuntimeError(f"Modbus exception code: 0x{exc:02X}")
        if rx_fc != function_code:
            raise RuntimeError(f"Function code Modbus inatteso: 0x{rx_fc:02X}")
        return payload[1:]

    def read_holding_registers(self, start_address: int, quantity: int) -> List[int]:
        if quantity <= 0:
            return []
        pdu = struct.pack(">BHH", 0x03, int(start_address), int(quantity))
        data = self._check_response(self._send_recv(pdu), 0x03)
        if len(data) < 1:
            raise RuntimeError("Risposta Modbus TCP senza byte count")
        byte_count = data[0]
        body = data[1:]
        expected = quantity * 2
        if byte_count != expected or len(body) < expected:
            raise RuntimeError(f"Payload Modbus corto: atteso {expected}, ricevuto {len(body)}")
        return [int(struct.unpack(">H", body[2 * i:2 * i + 2])[0]) for i in range(quantity)]

    def read_coils(self, start_address: int, quantity: int) -> List[int]:
        if quantity <= 0:
            return []
        pdu = struct.pack(">BHH", 0x01, int(start_address), int(quantity))
        data = self._check_response(self._send_recv(pdu), 0x01)
        if len(data) < 1:
            raise RuntimeError("Risposta Modbus TCP coils senza byte count")
        byte_count = data[0]
        body = data[1:]
        if len(body) < byte_count:
            raise RuntimeError("Payload Modbus coils corto")

        out: List[int] = []
        for index in range(quantity):
            byte = body[index // 8]
            out.append(1 if (byte & (1 << (index % 8))) else 0)
        return out

    def write_single_register(self, address: int, value: int) -> None:
        pdu = struct.pack(">BHH", 0x06, int(address), int(value) & 0xFFFF)
        data = self._check_response(self._send_recv(pdu), 0x06)
        if len(data) < 4:
            raise RuntimeError("Echo Modbus write single register non valido")

    def write_single_coil(self, address: int, value: int) -> None:
        raw = 0xFF00 if int(value) else 0x0000
        pdu = struct.pack(">BHH", 0x05, int(address), raw)
        data = self._check_response(self._send_recv(pdu), 0x05)
        if len(data) < 4:
            raise RuntimeError("Echo Modbus write single coil non valido")

    def write_multiple_registers(self, start_address: int, words: List[int]) -> None:
        quantity = len(words or [])
        if quantity <= 0:
            return
        body = b"".join(int(word & 0xFFFF).to_bytes(2, "big") for word in words)
        pdu = struct.pack(">BHHB", 0x10, int(start_address), quantity, len(body)) + body
        data = self._check_response(self._send_recv(pdu), 0x10)
        if len(data) < 4:
            raise RuntimeError("Echo Modbus write multiple registers non valido")

    def read_dm_words(self, dm_word: int, words: int) -> List[int]:
        return self.read_holding_registers(int(dm_word), int(words))

    def write_dm_words(self, dm_word: int, words: List[int]) -> None:
        words = list(words or [])
        if len(words) == 1:
            self.write_single_register(int(dm_word), int(words[0]))
            return
        self.write_multiple_registers(int(dm_word), [int(word) for word in words])

    def read_bit(self, area: BoolArea, word_addr: int, bit: int) -> int:
        if str(area or "").upper() == "COIL":
            return int(self.read_coils(int(word_addr), 1)[0])
        word = int(self.read_holding_registers(int(word_addr), 1)[0])
        return 1 if (word & (1 << int(bit))) else 0

    def write_bit(self, area: BoolArea, word_addr: int, bit: int, value: int) -> None:
        if str(area or "").upper() == "COIL":
            self.write_single_coil(int(word_addr), int(value))
            return
        current = int(self.read_holding_registers(int(word_addr), 1)[0])
        mask = 1 << int(bit)
        next_value = (current | mask) if int(value) else (current & ~mask)
        self.write_single_register(int(word_addr), next_value)

    def __del__(self) -> None:
        self.close()
