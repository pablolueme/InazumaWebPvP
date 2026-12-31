"""Extractor de iconos reales de UI y escudos de equipo de Inazuma Eleven 2 (NDS) a PNG.

Fuentes verificadas en `data_iz/`:
  1. Iconos originales de los 4 elementos (16×16 px):
     `pic2d/sp/MPSPIn.SPF_` (LZ10 -> contenedor SFP) -> `PO_I00.PAC` (16×64 px, 4 iconos apilados):
       - Fila 0 (y=0..16) : Aire    -> `elem_aire.png`
       - Fila 1 (y=16..32): Bosque  -> `elem_bosque.png`
       - Fila 2 (y=32..48): Fuego   -> `elem_fuego.png`
       - Fila 3 (y=48..64): Montaña -> `elem_montana.png`

  2. Insignias originales en español de tipo de técnica (24×14 px recortadas limpiamente de 24×16):
     `pic2d/menu/sp/msup_z05.pac_` (LZ10 -> PAC 3 subarchivos, 24×96 px, 6 filas):
       - Fila 0: Reg.  -> `move_regate.png`
       - Fila 1: Bloq. -> `move_bloqueo.png`
       - Fila 2: Tiro  -> `move_tiro.png`
       - Fila 3: Atajo -> `move_parada.png`
       - Fila 5: Tal.  -> `move_talento.png`

  3. Escudos oficiales de equipos (64×64 px transparentes):
     `pic2d/team/sp/po_e.pkb` + `po_e.pkh` (emparejamiento 1:1 con `team.id` en `players.json`)
       -> `emblems/emblem_{id}.png`
"""

from __future__ import annotations

import json
import struct
from pathlib import Path
from typing import Dict, List, Optional

from PIL import Image

from lib.nds_gfx import bgr555_to_rgba, decode_4bpp_tiled_image
from lib.pkb import PkbArchive, maybe_decompress_lz10, parse_pac


def parse_sfp_archive(dec: bytes) -> Dict[str, bytes]:
    """Desempaqueta un archivo contenedor Level-5 `SFP\\0` (ya descomprimido de LZ10)."""
    if len(dec) < 32 or dec[:4] != b"SFP\x00":
        raise ValueError(f"Cabecera SFP inválida: {dec[:4]!r}")
    _u4, _u8, table_off, data_off = struct.unpack_from("<4I", dec, 4)
    first_name_off = struct.unpack_from("<I", dec, table_off)[0]
    n_entries = (first_name_off - table_off) // 16
    items: Dict[str, bytes] = {}
    for i in range(n_entries):
        name_off, size, blk, _pad = struct.unpack_from("<4I", dec, table_off + i * 16)
        end = dec.index(b"\x00", name_off)
        name = dec[name_off:end].decode("ascii", errors="replace")
        off = data_off + blk * 32
        items[name] = dec[off : off + size]
    return items


def decode_pac3_image(pac_bytes: bytes, width: int, height: int) -> Image.Image:
    """Decodifica un PAC de 3 subarchivos (paleta 4bpp, tilemap u16, tiles 4bpp)."""
    subs = parse_pac(pac_bytes)
    if len(subs) < 3:
        raise ValueError(f"PAC UI inválido: {len(subs)} subarchivos")
    pal = bgr555_to_rgba(subs[0], transparent_index_0=True)
    return decode_4bpp_tiled_image(subs[2], subs[1], pal, width, height)


def _crop_non_empty_vertical(img: Image.Image) -> Image.Image:
    bbox = img.getbbox()
    if not bbox:
        return img
    return img.crop((0, bbox[1], img.width, bbox[3]))


def run_extract_ui(
    rom_dir: Path,
    out_ui_dir: Path,
    players_json_path: Optional[Path] = None,
) -> Dict[str, object]:
    """Extrae iconos de elementos, tipos de técnica y escudos de equipo a `out_ui_dir`."""
    out_ui_dir.mkdir(parents=True, exist_ok=True)
    emblems_dir = out_ui_dir / "emblems"
    emblems_dir.mkdir(parents=True, exist_ok=True)

    extracted_elements: List[str] = []
    extracted_moves: List[str] = []
    extracted_emblems: List[int] = []

    # 1. Iconos originales de los 4 elementos (16x16) desde pic2d/sp/MPSPIn.SPF_ -> PO_I00.PAC
    mpspin_path = rom_dir / "pic2d" / "sp" / "MPSPIn.SPF_"
    if mpspin_path.exists():
        sfp_items = parse_sfp_archive(maybe_decompress_lz10(mpspin_path.read_bytes()))
        po_i00 = sfp_items.get("PO_I00.PAC")
        if po_i00:
            elem_sheet = decode_pac3_image(po_i00, 16, 64)
            elem_rows = [
                ("aire", 0),
                ("bosque", 1),
                ("fuego", 2),
                ("montana", 3),
            ]
            for key, row_idx in elem_rows:
                icon = elem_sheet.crop((0, row_idx * 16, 16, (row_idx + 1) * 16))
                icon.save(out_ui_dir / f"elem_{key}.png", format="PNG", optimize=True)
                extracted_elements.append(key)

    # 2. Insignias originales de tipo de técnica (24x14) desde pic2d/menu/sp/msup_z05.pac_
    msup_z05_path = rom_dir / "pic2d" / "menu" / "sp" / "msup_z05.pac_"
    if msup_z05_path.exists():
        move_sheet = decode_pac3_image(maybe_decompress_lz10(msup_z05_path.read_bytes()), 24, 96)
        move_rows = [
            ("regate", 0),
            ("bloqueo", 1),
            ("tiro", 2),
            ("parada", 3),
            ("talento", 5),
        ]
        for key, row_idx in move_rows:
            tile_crop = move_sheet.crop((0, row_idx * 16, 24, (row_idx + 1) * 16))
            clean = _crop_non_empty_vertical(tile_crop)
            clean.save(out_ui_dir / f"move_{key}.png", format="PNG", optimize=True)
            extracted_moves.append(key)

    # 3. Escudos de equipos (64x64) desde pic2d/team/sp/po_e.pkb
    po_e_pkh = rom_dir / "pic2d" / "team" / "sp" / "po_e.pkh"
    po_e_pkb = rom_dir / "pic2d" / "team" / "sp" / "po_e.pkb"
    team_ids_in_db: Optional[set[int]] = None
    if players_json_path and players_json_path.exists():
        pdata = json.loads(players_json_path.read_text(encoding="utf-8"))
        team_ids_in_db = {int(t["id"]) for t in pdata.get("teams", []) if isinstance(t.get("id"), int)}

    if po_e_pkh.exists() and po_e_pkb.exists():
        arc = PkbArchive(po_e_pkh, po_e_pkb)
        for idx, entry in enumerate(arc.entries):
            eid = entry.entry_id
            # Extraer todos los escudos que coincidan con equipos de players.json (o los 64x64 válidos)
            if team_ids_in_db is not None and eid not in team_ids_in_db:
                continue
            dec = maybe_decompress_lz10(arc.read_entry(idx))
            subs = parse_pac(dec)
            if len(subs) >= 3 and len(subs[1]) == 128 and len(subs[2]) == 2048:
                img = decode_pac3_image(dec, 64, 64)
                img.save(emblems_dir / f"emblem_{eid}.png", format="PNG", optimize=True)
                extracted_emblems.append(eid)

    extracted_emblems.sort()
    manifest = {
        "source": "pic2d/sp/MPSPIn.SPF_ (PO_I00.PAC), pic2d/menu/sp/msup_z05.pac_, pic2d/team/sp/po_e.pkb",
        "elements": extracted_elements,
        "moveTypes": extracted_moves,
        "emblemTeamIds": extracted_emblems,
    }
    (out_ui_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    print(
        f"  [OK] UI extraída en {out_ui_dir}: "
        f"{len(extracted_elements)} elementos, {len(extracted_moves)} tipos de técnica, "
        f"{len(extracted_emblems)} escudos de equipos"
    )
    return manifest
