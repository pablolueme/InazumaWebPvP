"""Extractor y pre-compositor de sprites chibi 2D (spr/char/) de Inazuma Eleven 2 a Phaser 3.

Formato verificado de `spr/char/`:
  - `pch.pkb` + `pch.pkh`: gráficos de cabeza (entry_id = headSpriteId * 100 para partido).
    Cada entrada viene en LZ10 -> PAC con 2 subarchivos:
      sub[0]: cabecera (4 u32) + tabla de animaciones (secuencias de pasos con cell_idx,
              duración en ticks a 60fps y flag HFLIP 0x1000) + tabla de celdas OAM (72 celdas).
      sub[1]: bitmap lineal 4bpp (NO tileado 8x8) indexado por byte offset desde cada pieza OAM.
  - `pcb.pkb` + `pcb.pkh`: gráficos de cuerpo/equipación (entry_id = bodyId, ej. 100 = estándar).
    Mismo formato LZ10 -> PAC(sub[0], sub[1]) sincronizado cuadro a cuadro con `pch`.
  - `pph.pkb` + `pph.pkh`: paletas fijas de 32 B (16 colores BGR555) para cabeza (ID = bodySpriteId en players.json).
  - `ppb.pkb` + `ppb.pkh`: paletas fijas de 32 B (16 colores BGR555) para equipación (campo / portero).
  - `logic/palskin2d.dat`: 16 tonos de piel × 3 colores BGR555 (8 B/registro) que sustituyen
    los índices 13, 14 y 15 de ambas paletas (cabeza y cuerpo).

Salida en `public/assets/ie2/sprites/`:
  - `sprite_{romId}_{kit}.png`: spritesheet 384×128 px (12 columnas × 4 filas de 32×32 px):
      Fila 0 (down) : frames  0..3  (idle_down)  + frames  4..11 (walk_down)
      Fila 1 (up)   : frames 12..15 (idle_up)    + frames 16..23 (walk_up)
      Fila 2 (left) : frames 24..27 (idle_left)  + frames 28..35 (walk_left)
      Fila 3 (right): frames 36..39 (idle_right) + frames 40..47 (walk_right)
  - `animations.json`: manifiesto de sprites extraídos y definiciones de animaciones
    (índices de frame y duraciones exactas en ms) listas para Phaser 3.
"""

from __future__ import annotations

import argparse
import json
import os
import struct
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from PIL import Image, ImageOps

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from lib.nds_gfx import RGBA, bgr555_to_rgba  # noqa: E402
from lib.pkb import PkbArchive, maybe_decompress_lz10, parse_pac  # noqa: E402

DEFAULT_ROM_DIR = r"C:\Users\pablo\Downloads\allina\root\data_iz"

FRAME_W = 32
FRAME_H = 32
SHEET_COLS = 12  # 4 idle + 8 walk
SHEET_ROWS = 4   # down, up, left, right
DS_FPS = 60.0

# Tabla NDS OAM (Attr0 shape, Attr1 size) -> (width, height) en píxeles
OAM_SIZES: Dict[Tuple[int, int], Tuple[int, int]] = {
    (0, 0): (8, 8),
    (0, 1): (16, 16),
    (0, 2): (32, 32),
    (0, 3): (64, 64),
    (1, 0): (16, 8),
    (1, 1): (32, 8),
    (1, 2): (32, 16),
    (1, 3): (64, 32),
    (2, 0): (8, 16),
    (2, 1): (8, 32),
    (2, 2): (16, 32),
    (2, 3): (32, 64),
}

# Índices de animación verificados en pch[*100] / pcb[*100]:
# 0=idle_up, 2=idle_right (hflip), 4=idle_down, 6=idle_left
# 8=walk_up, 10=walk_right (hflip), 12=walk_down, 14=walk_left
DIRECTION_ANIMS: Sequence[Tuple[str, int, int]] = (
    ("down", 4, 12),
    ("up", 0, 8),
    ("left", 6, 14),
    ("right", 2, 10),
)

# Kits por defecto de PvP (paletas reales en ppb.pkb):
# - home: Raimon Local (ppb 1 = campo amarillo/azul, ppb 2 = portero turquesa/naranja)
# - away: Rival Rojo/Negro (ppb 12 = campo rojo/negro, ppb 11 = portero morado/gris)
DEFAULT_KIT_PALETTES: Dict[str, Dict[str, int]] = {
    "home": {"field": 1, "gk": 2},
    "away": {"field": 12, "gk": 11},
}

# Jugadores exactos usados en los presets PvP 11v11 `balanced` y `top` (romId, kit)
DEFAULT_PRESET_TARGETS: Sequence[Tuple[int, str]] = (
    # Preset Equilibrado (4-4-2) - Equipo Azul / Raimon (home)
    (1, "home"),     # POR Mark Evans
    (2, "home"),     # DEF Nathan Swift
    (3, "home"),     # DEF Jack Wallside
    (1025, "home"),  # DEF Bobby Shearer
    (5, "home"),     # DEF Tod Ironside
    (6, "home"),     # MC Steve Grim
    (29, "home"),    # MC Jude Sharp
    (1024, "home"),  # MC Erik Eagle
    (7, "home"),     # MC Tim Saunders
    (10, "home"),    # DEL Axel Blaze
    (11, "home"),    # DEL Kevin Dragonfly
    # Preset Equilibrado (4-4-2) - Equipo Rojo / Selección (away)
    (20, "away"),    # POR Joseph King
    (1490, "away"),  # DEF Victoria Vanguard
    (1567, "away"),  # DEF Hurley Kane
    (1526, "away"),  # DEF Scott Banyan
    (133, "away"),   # DEF Malcolm Night
    (157, "away"),   # MC Byron Love
    (1382, "away"),  # MC Janus
    (1541, "away"),  # MC Caleb Stonewall
    (8, "away"),     # MC Sam Kincaid
    (1514, "away"),  # DEL Shawn Froste
    (30, "away"),    # DEL David Samford
    # Preset Top / Roto (4-3-3) - adicionales en Azul / All-Stars (home)
    (1531, "home"),  # DEF Scott Banyan (alt cap 535)
    (1567, "home"),  # DEF Hurley Kane
    (157, "home"),   # MC Byron Love
    (1514, "home"),  # DEL Shawn Froste
    (1406, "home"),  # DEL Xene
    # Preset Top / Roto (4-3-3) - adicionales en Rojo / Caos IX (away)
    (1548, "away"),  # POR Darren LaChance
    (1464, "away"),  # DEF Clear
    (1465, "away"),  # DEF Gocker
    (1583, "away"),  # DEF Jim Wraith
    (1405, "away"),  # MC Bellatrix
    (1455, "away"),  # MC Bomber
    (1466, "away"),  # MC Icer
    (1460, "away"),  # DEL Claude Beacons / Torch
    (1471, "away"),  # DEL Bryce Whitingale / Gazelle
    (1461, "away"),  # DEL Neppten
    # Banquillo Equilibrado - Raimon (home, 5 suplentes)
    (15, "home"),    # POR Silvia Woods
    (4, "home"),     # DEF Jim Wraith
    (9, "home"),     # DEL Maxwell Carson
    (12, "home"),    # DEL William Glass
    (1582, "home"),  # DEL Shadow Cimmerian
    # Banquillo Equilibrado - Selección (away, 5 suplentes adicionales)
    (1539, "away"),  # MC Sue Sparrow
    # Banquillo Top / Roto - All-Stars (home, 5 suplentes adicionales)
    (1580, "home"),  # POR Thomas Feldt
    (1585, "home"),  # MC Steve Grim
    (1588, "home"),  # MC Maxwell Carson
    # Banquillo Top / Roto - Caos IX (away, 5 suplentes adicionales)
    (1396, "away"),  # POR Nero
    (1581, "away"),  # DEF Malcolm Night
    (1584, "away"),  # MC Tod Ironside
    (1542, "away"),  # DEL David Samford
    # Slots 3 y 4 del usuario + Gus Martin (home)
    (20, "home"),    # POR Joseph King
    (1490, "home"),  # MC Victoria Vanguard
    (1526, "home"),  # DEF Scott Banyan
    (1382, "home"),  # MC Janus
    (1541, "home"),  # MC Caleb Stonewall
    (30, "home"),    # DEL David Samford
    (1548, "home"),  # POR Darren LaChance
    (133, "home"),   # DEF Malcolm Night
    (8, "home"),     # MC Sam Kincaid
    (1460, "home"),  # DEL Claude Beacons / Torch
    (1471, "home"),  # DEL Bryce Whitingale / Gazelle
    (1464, "home"),  # DEF Clear
    (1465, "home"),  # DEF Gocker
    (1583, "home"),  # DEF Jim Wraith
    (1405, "home"),  # MC Bellatrix
    (1455, "home"),  # MC Bomber
    (1466, "home"),  # MC Icer
    (1396, "home"),  # POR Nero
    (1581, "home"),  # DEF Malcolm Night (alt)
    (1584, "home"),  # MC Tod Ironside (alt)
    (1461, "home"),  # DEL Neppten
    (24, "home"),    # DEF Gus Martin
)


def parse_sprite_pac(raw_entry: bytes) -> Dict[str, Any]:
    """Descomprime y parsea una entrada de `pch.pkb` o `pcb.pkb`."""
    dec = maybe_decompress_lz10(raw_entry)
    subs = parse_pac(dec)
    if len(subs) < 2:
        raise ValueError(f"PAC de sprite inválido: {len(subs)} subarchivos")
    s0, s1 = subs[0], subs[1]

    off_a, off_b, _off_c, _off_d = struct.unpack_from("<4I", s0, 0)

    first_ptr = struct.unpack_from("<I", s0, off_a)[0]
    n_a = (first_ptr - off_a) // 4
    ptrs_a = list(struct.unpack_from(f"<{n_a}I", s0, off_a))

    anims: List[Dict[str, Any]] = []
    for p in ptrs_a[1:]:
        n_steps, _u1, _u2, flags = struct.unpack_from("<4H", s0, p)
        steps: List[Tuple[int, int]] = []
        for k in range(n_steps):
            cell_idx, _next_idx, dur_ticks, _unk = struct.unpack_from("<4H", s0, p + 8 + k * 8)
            steps.append((cell_idx, dur_ticks))
        anims.append({"flags": flags, "steps": steps})

    n_b, _unk_b = struct.unpack_from("<HH", s0, off_b)
    ptrs_b = list(struct.unpack_from(f"<{n_b}I", s0, off_b + 4))
    cells: List[Dict[str, Any]] = []
    for i in range(n_b):
        p = ptrs_b[i]
        ox, oy, bw, bh, piece_count, _pad = struct.unpack_from("<6H", s0, p)
        pieces: List[Dict[str, Any]] = []
        for j in range(piece_count):
            px, py, attr0, attr1, w_blk, h_blk, tile_byte_off = struct.unpack_from(
                "<hhHHHHI", s0, p + 12 + j * 16
            )
            shape = (attr0 >> 14) & 3
            size = (attr1 >> 14) & 3
            hflip = bool((attr1 >> 12) & 1)
            vflip = bool((attr1 >> 13) & 1)
            pw, ph = OAM_SIZES.get((shape, size), (w_blk * 16, h_blk * 16))
            pieces.append(
                {
                    "x": px,
                    "y": py,
                    "w": pw,
                    "h": ph,
                    "hflip": hflip,
                    "vflip": vflip,
                    "tile_off": tile_byte_off,
                }
            )
        cells.append({"ox": ox, "oy": oy, "bw": bw, "bh": bh, "pieces": pieces})

    return {"anims": anims, "cells": cells, "tiles": s1}


def apply_skin_tone(
    palette: Sequence[RGBA],
    skin_dat: bytes,
    skin_tone: int,
) -> List[RGBA]:
    """Sustituye los índices 13, 14 y 15 de la paleta con el tono de piel de `palskin2d.dat`."""
    pal = list(palette)
    max_tones = len(skin_dat) // 8
    if max_tones > 0 and len(pal) >= 16:
        safe_tone = max(0, min(max_tones - 1, skin_tone))
        skin_cols = bgr555_to_rgba(
            skin_dat[safe_tone * 8 : safe_tone * 8 + 6],
            transparent_index_0=False,
        )
        pal[13] = skin_cols[0]
        pal[14] = skin_cols[1]
        pal[15] = skin_cols[2]
    return pal


def render_sprite_cell(
    sprite: Dict[str, Any],
    cell_idx: int,
    palette: Sequence[RGBA],
) -> Image.Image:
    """Renderiza una celda OAM lineal 4bpp sobre un lienzo RGBA de 32×32."""
    img = Image.new("RGBA", (FRAME_W, FRAME_H), (0, 0, 0, 0))
    if cell_idx >= len(sprite["cells"]):
        return img
    cell = sprite["cells"][cell_idx]
    tiles = sprite["tiles"]
    pxs = img.load()

    for piece in cell["pieces"]:
        pw, ph = piece["w"], piece["h"]
        base_off = piece["tile_off"]
        stride = pw // 2
        for py in range(ph):
            row_off = base_off + py * stride
            if row_off + stride > len(tiles):
                continue
            for px in range(pw):
                b = tiles[row_off + (px >> 1)]
                cidx = (b >> 4) if (px & 1) else (b & 0x0F)
                if cidx == 0 or cidx >= len(palette):
                    continue
                dx = (pw - 1 - px) if piece["hflip"] else px
                dy = (ph - 1 - py) if piece["vflip"] else py
                gx = piece["x"] + dx
                gy = piece["y"] + dy
                if 0 <= gx < FRAME_W and 0 <= gy < FRAME_H:
                    pxs[gx, gy] = palette[cidx]
    return img


def compose_chibi_frame(
    head_spr: Dict[str, Any],
    body_spr: Dict[str, Any],
    head_cell: int,
    body_cell: int,
    head_pal: Sequence[RGBA],
    body_pal: Sequence[RGBA],
    *,
    hflip: bool = False,
) -> Image.Image:
    """Compone cuerpo + cabeza en 32×32 RGBA y aplica espejado horizontal si corresponde."""
    body_img = render_sprite_cell(body_spr, body_cell, body_pal)
    head_img = render_sprite_cell(head_spr, head_cell, head_pal)
    out = body_img.copy()
    out.alpha_composite(head_img)
    if hflip:
        out = ImageOps.mirror(out)
    return out


def build_body_sheet_frames(
    body_spr: Dict[str, Any],
    body_pal: Sequence[RGBA],
) -> List[List[Tuple[Image.Image, bool]]]:
    """Pre-renderiza los 48 frames de cuerpo (4 direcciones × [4 idle + 8 walk]) para reutilizarlos."""
    rows: List[List[Tuple[Image.Image, bool]]] = []
    for _dir_name, idle_anim_idx, walk_anim_idx in DIRECTION_ANIMS:
        row: List[Tuple[Image.Image, bool]] = []
        b_idle = body_spr["anims"][idle_anim_idx]
        idle_flip = bool(b_idle["flags"] & 0x1000)
        for col_idx in range(4):
            b_cell = b_idle["steps"][col_idx % len(b_idle["steps"])][0]
            row.append((render_sprite_cell(body_spr, b_cell, body_pal), idle_flip))
        b_walk = body_spr["anims"][walk_anim_idx]
        walk_flip = bool(b_walk["flags"] & 0x1000)
        for step_idx in range(8):
            b_cell = b_walk["steps"][step_idx % len(b_walk["steps"])][0]
            row.append((render_sprite_cell(body_spr, b_cell, body_pal), walk_flip))
        rows.append(row)
    return rows


def build_spritesheet(
    head_spr: Dict[str, Any],
    body_spr: Dict[str, Any],
    head_pal: Sequence[RGBA],
    body_pal: Sequence[RGBA],
    pre_rendered_body: Optional[List[List[Tuple[Image.Image, bool]]]] = None,
) -> Image.Image:
    """Genera un spritesheet 384×128 (4 direcciones × [4 idle + 8 walk]) de 32×32 por frame."""
    sheet = Image.new("RGBA", (SHEET_COLS * FRAME_W, SHEET_ROWS * FRAME_H), (0, 0, 0, 0))
    head_cell_cache: Dict[int, Image.Image] = {}

    def get_head_img(cell_idx: int) -> Image.Image:
        img = head_cell_cache.get(cell_idx)
        if img is None:
            img = render_sprite_cell(head_spr, cell_idx, head_pal)
            head_cell_cache[cell_idx] = img
        return img

    for row_idx, (_dir_name, idle_anim_idx, walk_anim_idx) in enumerate(DIRECTION_ANIMS):
        b_idle = body_spr["anims"][idle_anim_idx]
        h_idle = head_spr["anims"][idle_anim_idx]
        idle_flip = bool(b_idle["flags"] & 0x1000)
        for col_idx in range(4):
            h_cell = h_idle["steps"][col_idx % len(h_idle["steps"])][0]
            if pre_rendered_body is not None:
                out = pre_rendered_body[row_idx][col_idx][0].copy()
            else:
                b_cell = b_idle["steps"][col_idx % len(b_idle["steps"])][0]
                out = render_sprite_cell(body_spr, b_cell, body_pal)
            out.alpha_composite(get_head_img(h_cell))
            if idle_flip:
                out = ImageOps.mirror(out)
            sheet.paste(out, (col_idx * FRAME_W, row_idx * FRAME_H))

        b_walk = body_spr["anims"][walk_anim_idx]
        h_walk = head_spr["anims"][walk_anim_idx]
        walk_flip = bool(b_walk["flags"] & 0x1000)
        for step_idx in range(8):
            h_cell = h_walk["steps"][step_idx % len(h_walk["steps"])][0]
            if pre_rendered_body is not None:
                out = pre_rendered_body[row_idx][4 + step_idx][0].copy()
            else:
                b_cell = b_walk["steps"][step_idx % len(b_walk["steps"])][0]
                out = render_sprite_cell(body_spr, b_cell, body_pal)
            out.alpha_composite(get_head_img(h_cell))
            if walk_flip:
                out = ImageOps.mirror(out)
            sheet.paste(out, ((4 + step_idx) * FRAME_W, row_idx * FRAME_H))

    return sheet


def build_animations_schema(body_spr: Dict[str, Any]) -> Dict[str, Any]:
    """Construye las definiciones de animaciones (4 direcciones × idle/walk) con duraciones reales DS."""
    animations: Dict[str, Any] = {}
    for row_idx, (dir_name, idle_anim_idx, walk_anim_idx) in enumerate(DIRECTION_ANIMS):
        base_frame = row_idx * SHEET_COLS

        idle_steps = body_spr["anims"][idle_anim_idx]["steps"]
        animations[f"idle_{dir_name}"] = {
            "repeat": -1,
            "frames": [
                {
                    "frame": base_frame + i,
                    "durationMs": max(16, round(idle_steps[i % len(idle_steps)][1] * (1000.0 / DS_FPS))),
                }
                for i in range(4)
            ],
        }

        walk_steps = body_spr["anims"][walk_anim_idx]["steps"]
        animations[f"walk_{dir_name}"] = {
            "repeat": -1,
            "frames": [
                {
                    "frame": base_frame + 4 + i,
                    "durationMs": max(16, round(walk_steps[i % len(walk_steps)][1] * (1000.0 / DS_FPS))),
                }
                for i in range(8)
            ],
        }
    return animations


def _resolve_targets(
    players_by_rom_id: Dict[int, Dict[str, Any]],
    *,
    player_ids: Optional[Iterable[int]] = None,
    school_id: Optional[int] = None,
    extract_all: bool = False,
    kits: Sequence[str] = ("home", "away"),
) -> List[Tuple[int, str]]:
    """Determina los pares (romId, kit) a extraer según los filtros solicitados."""
    if extract_all:
        targets = [(rid, kit) for rid in sorted(players_by_rom_id.keys()) for kit in kits]
    elif player_ids is not None:
        targets = [(rid, kit) for rid in player_ids for kit in kits]
    elif school_id is not None:
        matched = sorted(
            rid for rid, p in players_by_rom_id.items() if p.get("schoolId") == school_id
        )
        targets = [(rid, kit) for rid in matched for kit in kits]
    else:
        targets = list(DEFAULT_PRESET_TARGETS)

    # Deduplicar conservando orden
    seen = set()
    unique: List[Tuple[int, str]] = []
    for pair in targets:
        if pair not in seen:
            seen.add(pair)
            unique.append(pair)
    return unique


def run_extract_sprites(
    rom_dir: Path,
    out_sprites_dir: Path,
    players_json_path: Path,
    *,
    player_ids: Optional[Iterable[int]] = None,
    school_id: Optional[int] = None,
    extract_all: bool = False,
    kits: Sequence[str] = ("home", "away"),
    body_id: int = 100,
    kit_palettes: Optional[Dict[str, Dict[str, int]]] = None,
    merge_manifest: bool = True,
) -> Dict[str, int]:
    """Pre-compone los spritesheets PNG y el manifiesto `animations.json` listos para Phaser 3."""
    if not players_json_path.exists():
        raise FileNotFoundError(
            f"No existe {players_json_path}. Ejecuta primero la Fase 1 (--only db)."
        )

    out_sprites_dir.mkdir(parents=True, exist_ok=True)
    pal_config = kit_palettes or DEFAULT_KIT_PALETTES

    players_payload = json.loads(players_json_path.read_text(encoding="utf-8"))
    players_by_rom_id: Dict[int, Dict[str, Any]] = {
        int(p["romId"]): p for p in players_payload.get("players", [])
    }

    targets = _resolve_targets(
        players_by_rom_id,
        player_ids=player_ids,
        school_id=school_id,
        extract_all=extract_all,
        kits=kits,
    )

    spr_dir = rom_dir / "spr" / "char"
    pch = PkbArchive(spr_dir / "pch.pkh", spr_dir / "pch.pkb")
    pcb = PkbArchive(spr_dir / "pcb.pkh", spr_dir / "pcb.pkb")
    pph = PkbArchive(spr_dir / "pph.pkh", spr_dir / "pph.pkb")
    ppb = PkbArchive(spr_dir / "ppb.pkh", spr_dir / "ppb.pkb")
    skin_dat = (rom_dir / "logic" / "palskin2d.dat").read_bytes()

    raw_body = pcb.read_by_id(body_id)
    if raw_body is None:
        raise ValueError(f"No se encontró el cuerpo body_id={body_id} en pcb.pkb")
    body_spr = parse_sprite_pac(raw_body)

    # Cachés en memoria para acelerar extracciones de los 1 739 jugadores (deduplicando apariencia)
    head_cache: Dict[int, Dict[str, Any]] = {}
    hpal_cache: Dict[int, List[RGBA]] = {}
    bpal_cache: Dict[int, List[RGBA]] = {}
    body_frames_cache: Dict[Tuple[int, int], List[List[Tuple[Image.Image, bool]]]] = {}
    appearance_file_cache: Dict[Tuple[int, int, int, int], str] = {}

    manifest_path = out_sprites_dir / "animations.json"
    sprites_index: Dict[str, Any] = {}
    if merge_manifest and manifest_path.exists():
        try:
            existing = json.loads(manifest_path.read_text(encoding="utf-8"))
            if isinstance(existing.get("sprites"), dict):
                sprites_index.update(existing["sprites"])
        except Exception:
            pass

    extracted = 0
    reused = 0
    missing = 0
    total_bytes = 0

    for rom_id, kit in targets:
        player = players_by_rom_id.get(rom_id)
        if not player:
            missing += 1
            continue

        assets = player.get("assets", {})
        head_sprite_id = int(assets.get("headSpriteId", 0))
        # En unitbase.dat, el campo `bodySpriteId` corresponde al índice de paleta de cabeza en pph.pkb
        head_palette_id = int(assets.get("bodySpriteId", head_sprite_id))
        skin_tone = int(assets.get("skinTone", 0))
        is_gk = player.get("role") == "POR"

        if head_sprite_id not in head_cache:
            raw_head = pch.read_by_id(head_sprite_id * 100)
            if raw_head is None:
                missing += 1
                continue
            head_cache[head_sprite_id] = parse_sprite_pac(raw_head)
        head_spr = head_cache[head_sprite_id]

        resolved_hpal_id = head_palette_id
        if resolved_hpal_id not in hpal_cache:
            raw_hpal = pph.read_by_id(resolved_hpal_id)
            if raw_hpal is None:
                resolved_hpal_id = head_sprite_id
                raw_hpal = pph.read_by_id(resolved_hpal_id)
            if raw_hpal is None:
                missing += 1
                continue
            hpal_cache[resolved_hpal_id] = bgr555_to_rgba(raw_hpal, transparent_index_0=True)
        head_pal_base = hpal_cache[resolved_hpal_id]

        kit_spec = pal_config.get(kit, pal_config["home"])
        body_pal_id = kit_spec["gk"] if is_gk else kit_spec["field"]
        if body_pal_id not in bpal_cache:
            raw_bpal = ppb.read_by_id(body_pal_id)
            if raw_bpal is None:
                raise ValueError(f"No se encontró la paleta de cuerpo ppb={body_pal_id}")
            bpal_cache[body_pal_id] = bgr555_to_rgba(raw_bpal, transparent_index_0=True)
        body_pal_base = bpal_cache[body_pal_id]

        appearance_key = (head_sprite_id, resolved_hpal_id, skin_tone, body_pal_id)
        if appearance_key in appearance_file_cache:
            file_name = appearance_file_cache[appearance_key]
            reused += 1
        else:
            file_name = f"spr_{head_sprite_id}_{resolved_hpal_id}_{skin_tone}_{body_pal_id}.png"
            out_path = out_sprites_dir / file_name
            if not out_path.exists():
                bcache_key = (body_pal_id, skin_tone)
                if bcache_key not in body_frames_cache:
                    body_pal = apply_skin_tone(body_pal_base, skin_dat, skin_tone)
                    body_frames_cache[bcache_key] = build_body_sheet_frames(body_spr, body_pal)
                head_pal = apply_skin_tone(head_pal_base, skin_dat, skin_tone)
                sheet_img = build_spritesheet(
                    head_spr,
                    body_spr,
                    head_pal,
                    body_pal_base,
                    pre_rendered_body=body_frames_cache[bcache_key],
                )
                sheet_img.save(out_path, format="PNG")
                extracted += 1
            else:
                reused += 1
            total_bytes += out_path.stat().st_size
            appearance_file_cache[appearance_key] = file_name

        sprite_key = f"{rom_id}_{kit}"
        sprites_index[sprite_key] = {
            "key": sprite_key,
            "romId": rom_id,
            "name": player["name"],
            "shortName": player["shortName"],
            "role": player["role"],
            "kit": kit,
            "isGk": is_gk,
            "file": file_name,
            "headSpriteId": head_sprite_id,
            "headPaletteId": resolved_hpal_id,
            "bodyId": body_id,
            "bodyPaletteId": body_pal_id,
            "skinTone": skin_tone,
        }

    manifest = {
        "meta": {
            "source": "spr/char/{pch,pcb,pph,ppb}.pkb + logic/palskin2d.dat",
            "frameWidth": FRAME_W,
            "frameHeight": FRAME_H,
            "columns": SHEET_COLS,
            "rows": SHEET_ROWS,
            "anchorX": 16,
            "anchorY": 31,
            "dsFps": int(DS_FPS),
            "kits": pal_config,
        },
        "animations": build_animations_schema(body_spr),
        "sprites": dict(sorted(sprites_index.items())),
    }
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    print(
        f"  [OK] {extracted} PNGs nuevos + {reused} reutilizados en {out_sprites_dir} "
        f"({total_bytes / 1048576:.2f} MB, faltantes: {missing}; total en animations.json: {len(sprites_index)})"
    )
    return {
        "extracted": extracted,
        "reused": reused,
        "missing": missing,
        "totalBytes": total_bytes,
        "manifestCount": len(sprites_index),
    }


def _parse_cli_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Pre-compone spritesheets chibi 2D de Inazuma Eleven 2 listos para Phaser 3."
    )
    parser.add_argument(
        "--rom-dir",
        default=os.environ.get("IE2_ROM_DIR", DEFAULT_ROM_DIR),
        help="Ruta a la carpeta data_iz extraída de la ROM.",
    )
    parser.add_argument(
        "--out-dir",
        default=str(PROJECT_ROOT / "public"),
        help="Carpeta public de destino (por defecto: <proyecto>/public).",
    )
    parser.add_argument(
        "--players",
        default=None,
        help="Lista de romIds separados por coma (ej. 1,10,29,1514) o 'all' para todos.",
    )
    parser.add_argument(
        "--school-id",
        type=int,
        default=None,
        help="Extrae todos los jugadores de una escuela/equipo (schoolId de players.json).",
    )
    parser.add_argument(
        "--kits",
        default="home,away",
        help="Kits a generar cuando se usa --players o --school-id (por defecto: home,away).",
    )
    parser.add_argument(
        "--body-id",
        type=int,
        default=100,
        help="ID de plantilla de cuerpo en pcb.pkb (por defecto: 100 = uniforme estándar).",
    )
    parser.add_argument(
        "--no-merge",
        action="store_true",
        help="Reescribe animations.json desde cero en lugar de fusionar con los ya generados.",
    )
    return parser.parse_args()


def main() -> int:
    args = _parse_cli_args()
    rom_dir = Path(args.rom_dir)
    out_dir = Path(args.out_dir)

    extract_all = False
    custom_ids: Optional[List[int]] = None
    if args.players:
        if args.players.strip().lower() == "all":
            extract_all = True
        else:
            custom_ids = [int(x.strip()) for x in args.players.split(",") if x.strip()]

    kits = tuple(k.strip() for k in args.kits.split(",") if k.strip()) or ("home", "away")

    run_extract_sprites(
        rom_dir,
        out_dir / "assets" / "ie2" / "sprites",
        out_dir / "data" / "players.json",
        player_ids=custom_ids,
        school_id=args.school_id,
        extract_all=extract_all,
        kits=kits,
        body_id=args.body_id,
        merge_manifest=not args.no_merge,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
