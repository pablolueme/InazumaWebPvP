"""Decodificador de texto europeo (PAL/ES) de Inazuma Eleven 2 basado en FONT12.NFTR.

En la ROM PAL española de IE2, los caracteres latinos acentuados (á, é, í, ó, ú, ñ, ü, ¡, ¿, etc.)
ocupan el rango single-byte 0xA1..0xDF (zona half-width katakana de Shift-JIS) y 0x7E corresponde
al ordinal 'º' (verificado directamente sobre los glifos de font/FONT12.NFTR).
Los slots sin usar o de sistema conservan cadenas Shift-JIS japonesas (ej. 未定, システム予約).
"""

from __future__ import annotations

import os
import struct
import unicodedata
from pathlib import Path
from typing import Dict, Optional, Tuple

# Tabla exacta verificada píxel a píxel contra los glifos del bloque CGLP/CMAP de FONT12.NFTR
IE2_PAL_SINGLE_BYTE: Dict[int, str] = {
    0x7E: "º",
    0xA1: "Ù",
    0xA2: "Ú",
    0xA3: "Û",
    0xA4: "Ü",
    0xA5: "¿",
    0xA6: "Í",
    0xA7: "Ï",
    0xA8: "Ð",
    0xA9: "Ñ",
    0xAA: "Ò",
    0xAB: "Ó",
    0xAC: "Ô",
    0xAD: "Õ",
    0xAE: "Ö",
    0xAF: "Ø",
    # 0xB0: vacío (0xFFFF en CMAP)
    0xB1: "à",
    0xB2: "á",
    0xB3: "â",
    0xB4: "ã",
    0xB5: "ä",
    0xB6: "æ",
    0xB7: "œ",
    0xB8: "ç",
    0xB9: "è",
    0xBA: "é",
    0xBB: "ê",
    0xBC: "ë",
    0xBD: "ì",
    0xBE: "í",
    0xBF: "î",
    0xC0: "ï",
    0xC1: "ð",
    0xC2: "ñ",
    0xC3: "ò",
    0xC4: "ó",
    0xC5: "ô",
    0xC6: "õ",
    0xC7: "ö",
    0xC8: "„",
    0xC9: "ù",
    0xCA: "ú",
    0xCB: "û",
    0xCC: "ü",
    0xCD: "ý",
    0xCE: "€",
    0xCF: "ÿ",
    0xD0: "À",
    0xD1: "Á",
    0xD2: "Â",
    0xD3: "Ã",
    0xD4: "Ä",
    0xD5: "Æ",
    0xD6: "Œ",
    0xD7: "Ç",
    0xD8: "È",
    0xD9: "É",
    0xDA: "Ê",
    0xDB: "Ë",
    0xDC: "Ì",
    0xDD: "Î",
    0xDE: "Ý",
    0xDF: "¡",
}

# Puntuación 2-byte Shift-JIS usada ocasionalmente en textos españoles de IE2
IE2_PAL_TWO_BYTE: Dict[int, str] = {
    0x8140: " ",
    0x8141: ",",
    0x8142: ".",
    0x8145: "·",
    0x8148: "?",
    0x8149: "!",
    0x815B: "-",
    0x8168: '"',
    0x8169: "(",
    0x816A: ")",
    0x817C: "-",
}

# Marcadores internos japoneses de slots vacíos / reservados
SYSTEM_PLACEHOLDER_MARKERS = (
    "システム予約",
    "未定",
    "ダミー",
    "未使用",
)


def inspect_nftr_cmaps(nftr_path: Path) -> Dict[str, object]:
    """Lee las cabeceras CMAP de FONT12.NFTR para validar que la ROM corresponde a la tabla PAL."""
    data = nftr_path.read_bytes()
    magic, bom, ver, fsize, hsize, nblocks = struct.unpack_from("<4sHHIHH", data, 0)
    if magic != b"RTFN":
        raise ValueError(f"Archivo NFTR inválido ({nftr_path}): magic={magic!r}")

    pos = hsize
    ranges = []
    has_pal_range = False
    for _ in range(nblocks):
        bmagic, bsize = struct.unpack_from("<4sI", data, pos)
        if bmagic == b"PAMC":
            first_c, last_c, mtype, _ = struct.unpack_from("<HHII", data, pos + 8)
            ranges.append((first_c, last_c, mtype))
            if first_c == 0xA1 and last_c == 0xDF:
                has_pal_range = True
        pos += bsize

    return {
        "file": str(nftr_path),
        "version": ver,
        "blocks": nblocks,
        "cmap_ranges": ranges,
        "has_pal_range": has_pal_range,
    }


def _looks_like_japanese_sjis(raw: bytes) -> bool:
    """Detecta si una cadena es texto japonés Shift-JIS (placeholders, nombres de formación, etc.)."""
    if not raw:
        return False
    # Si empieza por un lead byte Shift-JIS japonés (fuera de puntuación 0x8168..0x816A)
    if len(raw) >= 2 and (0x82 <= raw[0] <= 0x9F or 0xE0 <= raw[0] <= 0xFC):
        return True
    try:
        decoded = raw.decode("cp932")
    except UnicodeDecodeError:
        return False
    jp_chars = sum(
        1
        for ch in decoded
        if ("\u3040" <= ch <= "\u30ff") or ("\u4e00" <= ch <= "\u9fff") or ("\uff01" <= ch <= "\uff60")
    )
    return jp_chars >= 2


def decode_ie2_text(raw: bytes, *, prefer_sjis: bool = False) -> Tuple[str, bool]:
    """Decodifica un buffer terminado en NUL de IE2 PAL (ES).

    Devuelve (texto_unicode, is_japanese_or_system).
    """
    chunk = raw.split(b"\x00", 1)[0]
    if not chunk:
        return "", False

    if prefer_sjis or _looks_like_japanese_sjis(chunk):
        try:
            text = chunk.decode("cp932")
            is_sys = any(m in text for m in SYSTEM_PLACEHOLDER_MARKERS)
            return text.strip(), is_sys
        except UnicodeDecodeError:
            pass

    out = []
    i = 0
    n = len(chunk)
    while i < n:
        b = chunk[i]
        if b in (0x0A, 0x0D):
            out.append("\n")
            i += 1
        elif 0x20 <= b <= 0x7D:
            out.append(chr(b))
            i += 1
        elif b in IE2_PAL_SINGLE_BYTE:
            out.append(IE2_PAL_SINGLE_BYTE[b])
            i += 1
        elif (0x81 <= b <= 0x9F or 0xE0 <= b <= 0xFC) and i + 1 < n:
            code = (b << 8) | chunk[i + 1]
            if code in IE2_PAL_TWO_BYTE:
                out.append(IE2_PAL_TWO_BYTE[code])
            else:
                try:
                    out.append(chunk[i : i + 2].decode("cp932"))
                except UnicodeDecodeError:
                    out.append("?")
            i += 2
        else:
            # Caracter de control desconocido
            i += 1

    text = "".join(out).replace("\n\n", "\n").strip()
    is_sys = any(m in text for m in SYSTEM_PLACEHOLDER_MARKERS)
    return text, is_sys


def normalize_fullwidth_ascii(text: str) -> str:
    """Convierte dígitos/guiones japoneses de ancho completo (ej. '４－４－２') a ASCII ('4-4-2')."""
    normalized = unicodedata.normalize("NFKC", text)
    return normalized.replace("－", "-").replace("−", "-").strip()


def slugify(text: str, fallback: str = "item") -> str:
    """Genera un identificador URL/JSON limpio en minúsculas sin acentos."""
    nfkd = unicodedata.normalize("NFKD", text)
    ascii_text = "".join(c for c in nfkd if not unicodedata.combining(c))
    out = []
    prev_dash = False
    for ch in ascii_text.lower():
        if ch.isalnum():
            out.append(ch)
            prev_dash = False
        elif not prev_dash:
            out.append("-")
            prev_dash = True
    slug = "".join(out).strip("-")
    return slug or fallback
