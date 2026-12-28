"""Lectores genéricos de contenedores Level-5 de Inazuma Eleven 2 (NDS):

- PKH/PKB (`PackNum 20080626`), tanto tablas de entradas variables (12 B) como fijas (4 B).
- Descompresor NDS LZ10 (cabecera 0x10).
- Contenedor PAC (`u32 count` + pares `[u32 offset, u32 size]`).
"""

from __future__ import annotations

import struct
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional, Tuple

PACKNUM_MAGIC = b"PackNum 20080626"


@dataclass(frozen=True)
class PkbEntry:
    index: int
    entry_id: int
    offset: int
    size: int


class PkbArchive:
    """Lector para pares `.pkh` + `.pkb` de Level-5."""

    def __init__(self, pkh_path: Path, pkb_path: Path) -> None:
        self.pkh_path = pkh_path
        self.pkb_path = pkb_path
        self.pkh_data = pkh_path.read_bytes()
        self.pkb_data = pkb_path.read_bytes()
        self.entries: List[PkbEntry] = []
        self.is_fixed_size = False
        self.fixed_entry_size = 0
        self._parse_header()

    def _parse_header(self) -> None:
        d = self.pkh_data
        if d[:16] != PACKNUM_MAGIC:
            raise ValueError(f"Cabecera PKH no soportada en {self.pkh_path}: {d[:16]!r}")

        # Cabecera PackNum 20080626 (48 bytes = 0x30):
        # @0..15 : b"PackNum 20080626"
        # @16..19: u32 file_size_or_flags (en tablas fijas lleva flags altos; en variables = len(pkh))
        # @20..21: u16 mode
        # @22..23: u16 entry_count
        # @24..27: u32 block_align (16)
        # @28..31: u32 fixed_or_max_entry_size
        # @32..47: 16 bytes reservados (0)
        # Tabla de entradas desde @48 (alineada a 16 bytes al final del archivo).
        _u32_16, _mode, count, _u32_24, entry_sz = struct.unpack_from("<IHHII", d, 16)
        table_offset = 48
        rem = len(d) - table_offset

        if count == 0:
            return

        # Detectar si es tabla de 12B/entrada o 4B/entrada (tamaño fijo)
        if count * 12 <= rem < count * 12 + 16:
            # Tabla variable: (entry_id: u32, offset: u32, size: u32)
            self.is_fixed_size = False
            pos = table_offset
            for i in range(count):
                eid, offset, size = struct.unpack_from("<III", d, pos)
                self.entries.append(PkbEntry(index=i, entry_id=eid, offset=offset, size=size))
                pos += 12
        elif count * 4 <= rem < count * 4 + 16:
            # Tabla fija: lista de u32 IDs y cada registro en .pkb mide `entry_sz`
            self.is_fixed_size = True
            self.fixed_entry_size = entry_sz
            pos = table_offset
            for i in range(count):
                eid = struct.unpack_from("<I", d, pos)[0]
                offset = i * entry_sz
                self.entries.append(PkbEntry(index=i, entry_id=eid, offset=offset, size=entry_sz))
                pos += 4
        else:
            raise ValueError(
                f"Layout PKH inesperado en {self.pkh_path}: len={len(d)}, count={count}, entry_sz={entry_sz}"
            )

    def __len__(self) -> int:
        return len(self.entries)

    def read_entry(self, index: int) -> bytes:
        e = self.entries[index]
        return self.pkb_data[e.offset : e.offset + e.size]

    def read_by_id(self, entry_id: int) -> Optional[bytes]:
        for e in self.entries:
            if e.entry_id == entry_id:
                return self.pkb_data[e.offset : e.offset + e.size]
        return None


def decompress_lz10(data: bytes) -> bytes:
    """Descomprime un bloque Nintendo DS LZ10 (byte inicial 0x10)."""
    if not data or data[0] != 0x10:
        raise ValueError(f"No es un bloque LZ10 válido (primer byte: {data[:1].hex()})")

    uncompressed_size = data[1] | (data[2] << 8) | (data[3] << 16)
    out = bytearray()
    pos = 4
    data_len = len(data)

    while len(out) < uncompressed_size and pos < data_len:
        flags = data[pos]
        pos += 1
        for bit in range(8):
            if len(out) >= uncompressed_size or pos >= data_len:
                break
            if flags & (0x80 >> bit):
                if pos + 1 >= data_len:
                    break
                b1 = data[pos]
                b2 = data[pos + 1]
                pos += 2
                length = (b1 >> 4) + 3
                disp = (((b1 & 0x0F) << 8) | b2) + 1
                for _ in range(length):
                    out.append(out[-disp])
            else:
                out.append(data[pos])
                pos += 1

    return bytes(out)


def maybe_decompress_lz10(data: bytes) -> bytes:
    """Descomprime si el bloque empieza por 0x10; si no, lo devuelve tal cual."""
    if len(data) >= 4 and data[0] == 0x10:
        return decompress_lz10(data)
    return data


def parse_pac(data: bytes) -> List[bytes]:
    """Extrae los subarchivos de un contenedor PAC de Level-5."""
    if len(data) < 4:
        raise ValueError("Datos PAC demasiado cortos")
    count = struct.unpack_from("<I", data, 0)[0]
    if count == 0 or 4 + count * 8 > len(data):
        raise ValueError(f"Cabecera PAC inválida: count={count}, len={len(data)}")
    subfiles: List[bytes] = []
    for i in range(count):
        off, size = struct.unpack_from("<II", data, 4 + i * 8)
        subfiles.append(data[off : off + size])
    return subfiles
