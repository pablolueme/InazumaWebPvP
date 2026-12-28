"""Extractor de retratos 2D (face2d/fac.pkb) de Inazuma Eleven 2 a PNG transparente.

Formato verificado de cada entrada en face2d/fac.pkb:
  - PKH PackNum 20080626: entry_id = faceId * 100 (+ expresión 0..99; 0 = retrato base)
  - Bloque comprimido en NDS LZ10 (0x10)
  - Contenedor PAC con 4 subarchivos:
      sub[0] (32 B)   : Paleta 16 colores BGR555 (índice 0 = transparente)
      sub[1] (128 B)  : Tilemap 8x8 (64 u16 con tileIdx + flags hflip/vflip)
      sub[2] (2048 B) : 64 tiles 4bpp (8x8 px cada uno = 64x64 px)
      sub[3] (16 B)   : Cabecera con dimensiones (width=64, height=64)

Nota sobre palskinface.dat y ppu.pkb:
  - En fac.pkb, los retratos de cabeza (64x64) llevan su paleta completa ya integrada en sub[0].
  - fab.pkb + ppu.pkb + palskinface.dat corresponden al busto/torso por equipación (se podrán
    añadir más adelante junto con la personalización de equipaciones PvP).
"""

from __future__ import annotations

import json
import struct
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Set, Tuple

from lib.nds_gfx import bgr555_to_rgba, decode_4bpp_tiled_image
from lib.pkb import PkbArchive, maybe_decompress_lz10, parse_pac


def decode_face_pac(raw_entry: bytes):
    """Descomprime y decodifica una entrada de fac.pkb en una imagen PIL RGBA (64x64)."""
    decompressed = maybe_decompress_lz10(raw_entry)
    subs = parse_pac(decompressed)
    if len(subs) < 3:
        raise ValueError(f"PAC de retrato inválido: solo {len(subs)} subarchivos")

    pal_bytes, tilemap_bytes, tiles_bytes = subs[0], subs[1], subs[2]
    width, height = 64, 64
    if len(subs) >= 4 and len(subs[3]) >= 16:
        w, h = struct.unpack_from("<HH", subs[3], 12)
        if 8 <= w <= 256 and 8 <= h <= 256:
            width, height = w, h

    palette = bgr555_to_rgba(pal_bytes, transparent_index_0=True)
    return decode_4bpp_tiled_image(tiles_bytes, tilemap_bytes, palette, width, height)


def _collect_playable_face_ids(players_json_path: Path) -> List[int]:
    """Obtiene la lista ordenada y sin duplicados de faceId de todos los jugadores jugables."""
    data = json.loads(players_json_path.read_text(encoding="utf-8"))
    face_ids: Set[int] = set()
    for p in data.get("players", []):
        fid = p.get("assets", {}).get("faceId")
        if isinstance(fid, int) and fid > 0:
            face_ids.add(fid)
    return sorted(face_ids)


def run_extract_faces(
    rom_dir: Path,
    out_faces_dir: Path,
    players_json_path: Optional[Path] = None,
    *,
    face_ids: Optional[Iterable[int]] = None,
) -> Dict[str, int]:
    """Extrae los retratos 64x64 RGBA a PNG en out_faces_dir (`face_{faceId}.png`)."""
    out_faces_dir.mkdir(parents=True, exist_ok=True)

    fac_arc = PkbArchive(rom_dir / "face2d" / "fac.pkh", rom_dir / "face2d" / "fac.pkb")
    entry_index_by_id: Dict[int, int] = {e.entry_id: e.index for e in fac_arc.entries}

    if face_ids is not None:
        target_face_ids = sorted(set(face_ids))
    elif players_json_path and players_json_path.exists():
        target_face_ids = _collect_playable_face_ids(players_json_path)
    else:
        # Fallback: todas las entradas base (múltiplos de 100) en fac.pkh
        target_face_ids = sorted(e.entry_id // 100 for e in fac_arc.entries if e.entry_id % 100 == 0)

    extracted = 0
    missing = 0
    total_bytes = 0

    for fid in target_face_ids:
        entry_id = fid * 100
        idx = entry_index_by_id.get(entry_id)
        if idx is None:
            missing += 1
            continue

        img = decode_face_pac(fac_arc.read_entry(idx))
        out_path = out_faces_dir / f"face_{fid}.png"
        img.save(out_path, format="PNG", optimize=True)
        extracted += 1
        total_bytes += out_path.stat().st_size

    print(
        f"  [OK] {extracted} retratos 64x64 PNG extraídos en {out_faces_dir} "
        f"({total_bytes / (1024 * 1024):.2f} MB, faltantes: {missing})"
    )
    return {"extracted": extracted, "missing": missing, "totalBytes": total_bytes}
