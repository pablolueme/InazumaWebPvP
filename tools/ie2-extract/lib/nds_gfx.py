"""Utilidades gráficas de Nintendo DS (paletas BGR555, tiles 4bpp/8bpp y tilemaps)."""

from __future__ import annotations

import struct
from typing import List, Sequence, Tuple

from PIL import Image

RGBA = Tuple[int, int, int, int]


def bgr555_to_rgba(raw_palette: bytes, *, transparent_index_0: bool = True) -> List[RGBA]:
    """Convierte una paleta NDS BGR555 (2 bytes por color) en lista de tuplas RGBA (0..255)."""
    count = len(raw_palette) // 2
    colors: List[RGBA] = []
    for i in range(count):
        val = struct.unpack_from("<H", raw_palette, i * 2)[0]
        r5 = val & 0x1F
        g5 = (val >> 5) & 0x1F
        b5 = (val >> 10) & 0x1F
        # Escalado preciso 5-bit -> 8-bit (0..31 -> 0..255)
        r = (r5 << 3) | (r5 >> 2)
        g = (g5 << 3) | (g5 >> 2)
        b = (b5 << 3) | (b5 >> 2)
        a = 0 if (transparent_index_0 and i == 0) else 255
        colors.append((r, g, b, a))
    return colors


def decode_4bpp_tiled_image(
    tiles: bytes,
    tilemap: bytes,
    palette: Sequence[RGBA],
    width: int,
    height: int,
) -> Image.Image:
    """Decodifica una imagen NDS 4bpp (tiles 8x8 + mapa de pantalla u16) a PIL Image RGBA."""
    cols = width // 8
    rows = height // 8
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    pixels = img.load()
    num_tiles = len(tiles) // 32
    has_tilemap = len(tilemap) >= cols * rows * 2

    for ty in range(rows):
        for tx in range(cols):
            map_idx = ty * cols + tx
            if has_tilemap:
                entry = struct.unpack_from("<H", tilemap, map_idx * 2)[0]
                tile_idx = entry & 0x03FF
                hflip = bool((entry >> 10) & 1)
                vflip = bool((entry >> 11) & 1)
            else:
                tile_idx = map_idx
                hflip = False
                vflip = False

            if tile_idx >= num_tiles:
                continue

            tile_off = tile_idx * 32
            for py in range(8):
                sy = 7 - py if vflip else py
                row_off = tile_off + sy * 4
                for px in range(8):
                    sx = 7 - px if hflip else px
                    byte = tiles[row_off + (sx >> 1)]
                    color_idx = (byte >> 4) if (sx & 1) else (byte & 0x0F)
                    if color_idx < len(palette):
                        pixels[tx * 8 + px, ty * 8 + py] = palette[color_idx]

    return img
