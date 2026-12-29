"""Exportador 3D PoC de Tornado de fuego (Inazuma Eleven 2 NDS -> glTF 2.0 + JSON).

NO toca nada de src/ ni del motor de partido.
Lee los volcados Nitro 3D de tools/ie2-3d-poc/dump/ (ejecutando inspect_3d_poc.py si faltan)
y genera en tools/ie2-3d-poc/dump/out/ (ignorado en .gitignore):
  - axel.glb               : cuerpo (psb[0]) + equipación Raimon (ptb[101]) + cabeza (psh[1000])
                             + cara (psf[1000] acoplada a `head`) + botas (pss[10])
                             animado con pcm_10002000.nsbca (72 frames, 22 huesos)
  - fire_tornado_fx.glb    : efecto eff_10002001 (BMD0 + BCA0, 72 frames, 38 nodos)
  - ball.glb               : balón ball0010.nsbmd + bal_10002001.nsbca (58 frames)
  - textures/*.png         : texturas PNG de eff_10002001 (ftor_1..6 y ftor_a1_1..8 para BTP0)
  - fire_tornado_tracks.json :
      * 72 keyframes de cámara muestreados en espacio mundo de cmr_10002000 (eye, lookat, roll)
      * 4 cortes CTB\0 + mapeo de sincronización del balón (58 frames) extraído de act_100020 (SSD\0)
      * curvas BMA0 (color/opacidad por material y frame)
      * pistas BTP0 (flipbook de texturas por material y frame)
      * metadatos de nodos billboard (NODEDESC_BB) y blending de materiales del efecto
"""

from __future__ import annotations

import base64
import io
import json
import math
import struct
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

SCRIPT_DIR = Path(__file__).resolve().parent
DUMP_DIR = SCRIPT_DIR / "dump"
OUT_DIR = DUMP_DIR / "out"
TEX_OUT_DIR = OUT_DIR / "textures"

FPS_NDS_CUT = 15.0  # stepFx32 = 0.25 en ciclo de 60 Hz => 15 fps


# ---------------------------------------------------------------------------
# Utilidades matemáticas (convención fila de Nintendo DS GPU: v_out = v_in * M)
# ---------------------------------------------------------------------------

def sign_extend(val: int, bits: int) -> int:
    mask = 1 << (bits - 1)
    return (val ^ mask) - mask


def bgr555_to_rgb(c: int) -> Tuple[int, int, int]:
    r = ((c & 0x1F) * 255) // 31
    g = (((c >> 5) & 0x1F) * 255) // 31
    b = (((c >> 10) & 0x1F) * 255) // 31
    return (r, g, b)


def pivot_to_rot3(param: int, a_i16: int, b_i16: int) -> np.ndarray:
    """Construye la matriz 3x3 (fila-mayor NDS) a partir de los parámetros de pivote Nitro 3D."""
    pivot_idx = param & 0x0F
    neg = (param >> 4) & 1
    sign_c = (param >> 5) & 1
    sign_d = (param >> 6) & 1

    a = a_i16 / 4096.0
    b = b_i16 / 4096.0
    c = -b if sign_c else b
    d = -a if sign_d else a
    one = -1.0 if neg else 1.0

    r = pivot_idx // 3
    col = pivot_idx % 3
    m = np.zeros((3, 3), dtype=np.float64)
    m[r, col] = one

    rows = [i for i in range(3) if i != r]
    cols = [j for j in range(3) if j != col]
    m[rows[0], cols[0]] = a
    m[rows[0], cols[1]] = b
    m[rows[1], cols[0]] = c
    m[rows[1], cols[1]] = d
    return m


def make_row_matrix(
    trans: Tuple[float, float, float],
    rot3: np.ndarray,
    scale: Tuple[float, float, float],
) -> np.ndarray:
    """Matriz 4x4 fila-mayor NDS: v_out = v_in * (S * R * T)."""
    m = np.eye(4, dtype=np.float64)
    sr = np.diag(scale) @ rot3
    m[:3, :3] = sr
    m[3, :3] = trans
    return m


def rot3_ds_to_gltf_quat(rot3_ds: np.ndarray) -> List[float]:
    """Convierte matriz de rotación 3x3 fila-mayor DS a cuaternión glTF [x, y, z, w].

    En DS (vectores fila): v' = v * R_ds.
    En glTF (vectores columna): v' = R_col * v, por tanto R_col = R_ds.T.
    """
    m = rot3_ds.T.copy()
    # Ortonormalizar vía SVD para evitar drift por fx12
    u, _, vt = np.linalg.svd(m)
    m = u @ vt
    if np.linalg.det(m) < 0:
        u[:, -1] *= -1
        m = u @ vt

    trace = m[0, 0] + m[1, 1] + m[2, 2]
    if trace > 0.0:
        s = math.sqrt(trace + 1.0) * 2.0
        w = 0.25 * s
        x = (m[2, 1] - m[1, 2]) / s
        y = (m[0, 2] - m[2, 0]) / s
        z = (m[1, 0] - m[0, 1]) / s
    elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
        s = math.sqrt(1.0 + m[0, 0] - m[1, 1] - m[2, 2]) * 2.0
        w = (m[2, 1] - m[1, 2]) / s
        x = 0.25 * s
        y = (m[0, 1] + m[1, 0]) / s
        z = (m[0, 2] + m[2, 0]) / s
    elif m[1, 1] > m[2, 2]:
        s = math.sqrt(1.0 + m[1, 1] - m[0, 0] - m[2, 2]) * 2.0
        w = (m[0, 2] - m[2, 0]) / s
        x = (m[0, 1] + m[1, 0]) / s
        y = 0.25 * s
        z = (m[1, 2] + m[2, 1]) / s
    else:
        s = math.sqrt(1.0 + m[2, 2] - m[0, 0] - m[1, 1]) * 2.0
        w = (m[1, 0] - m[0, 1]) / s
        x = (m[0, 2] + m[2, 0]) / s
        y = (m[1, 2] + m[2, 1]) / s
        z = 0.25 * s

    norm = math.sqrt(x * x + y * y + z * z + w * w) or 1.0
    return [float(x / norm), float(y / norm), float(z / norm), float(w / norm)]


# ---------------------------------------------------------------------------
# Lectura de diccionarios Nitro 3D (ResDict)
# ---------------------------------------------------------------------------

def parse_res_dict(data: bytes, offset: int) -> List[Tuple[str, bytes]]:
    if offset + 8 > len(data):
        return []
    count = data[offset + 1]
    ofs_entry = struct.unpack_from("<H", data, offset + 6)[0]
    if count == 0 or offset + ofs_entry + 4 > len(data):
        return []
    entry_size = struct.unpack_from("<H", data, offset + ofs_entry)[0]
    entries_start = offset + ofs_entry + 4
    names_start = entries_start + count * entry_size
    out: List[Tuple[str, bytes]] = []
    for i in range(count):
        eb = data[entries_start + i * entry_size : entries_start + (i + 1) * entry_size]
        nb = data[names_start + i * 16 : names_start + (i + 1) * 16]
        name = nb.split(b"\x00", 1)[0].decode("ascii", errors="replace")
        out.append((name, eb))
    return out


# ---------------------------------------------------------------------------
# Decodificador TEX0 (BTX0 o bloque TEX0 embebido en BMD0)
# ---------------------------------------------------------------------------

@dataclass
class DecodedTexture:
    name: str
    width: int
    height: int
    fmt: int
    c0_transparent: bool
    image: Image.Image  # RGBA


def _decode_single_tex0_entry(
    data: bytes,
    tex0_off: int,
    ofs_tex_data: int,
    tname: str,
    eb: bytes,
    pal: List[Tuple[int, int, int]],
) -> DecodedTexture:
    img_param = struct.unpack_from("<I", eb, 0)[0]
    tex_rel = (img_param & 0xFFFF) * 8
    w = 8 << ((img_param >> 20) & 7)
    h = 8 << ((img_param >> 23) & 7)
    fmt = (img_param >> 26) & 7
    c0 = bool((img_param >> 29) & 1)

    src = tex0_off + ofs_tex_data + tex_rel
    rgba = bytearray(w * h * 4)

    if fmt == 1:  # A3I5 (1B/px)
        for p in range(w * h):
            b = data[src + p]
            ci = b & 0x1F
            a3 = (b >> 5) & 0x07
            r, g, bl = pal[ci] if ci < len(pal) else (255, 0, 255)
            rgba[p * 4 : p * 4 + 4] = bytes((r, g, bl, (a3 * 255) // 7))
    elif fmt == 2:  # 2bpp (4 colores)
        for p in range(w * h):
            b = data[src + (p >> 2)]
            ci = (b >> ((p & 3) * 2)) & 0x03
            r, g, bl = pal[ci] if ci < len(pal) else (255, 0, 255)
            a = 0 if (c0 and ci == 0) else 255
            rgba[p * 4 : p * 4 + 4] = bytes((r, g, bl, a))
    elif fmt == 3:  # 4bpp (16 colores)
        for p in range(w * h):
            b = data[src + (p >> 1)]
            ci = (b & 0x0F) if (p & 1) == 0 else ((b >> 4) & 0x0F)
            r, g, bl = pal[ci] if ci < len(pal) else (255, 0, 255)
            a = 0 if (c0 and ci == 0) else 255
            rgba[p * 4 : p * 4 + 4] = bytes((r, g, bl, a))
    elif fmt == 4:  # 8bpp (256 colores)
        for p in range(w * h):
            ci = data[src + p]
            r, g, bl = pal[ci] if ci < len(pal) else (255, 0, 255)
            a = 0 if (c0 and ci == 0) else 255
            rgba[p * 4 : p * 4 + 4] = bytes((r, g, bl, a))
    elif fmt == 6:  # A5I3 (1B/px)
        for p in range(w * h):
            b = data[src + p]
            ci = b & 0x07
            a5 = (b >> 3) & 0x1F
            r, g, bl = pal[ci] if ci < len(pal) else (255, 0, 255)
            rgba[p * 4 : p * 4 + 4] = bytes((r, g, bl, (a5 * 255) // 31))
    elif fmt == 7:  # Direct RGBA5551
        for p in range(w * h):
            c16 = struct.unpack_from("<H", data, src + p * 2)[0]
            r, g, bl = bgr555_to_rgb(c16)
            a = 255 if (c16 & 0x8000) else 0
            rgba[p * 4 : p * 4 + 4] = bytes((r, g, bl, a))

    img = Image.frombytes("RGBA", (w, h), bytes(rgba))
    return DecodedTexture(
        name=tname,
        width=w,
        height=h,
        fmt=fmt,
        c0_transparent=c0,
        image=img,
    )


def decode_tex0_block(
    data: bytes,
    tex0_off: int,
    tex_pltt_pairs: Optional[List[Tuple[str, Optional[str]]]] = None,
) -> Dict[str, DecodedTexture]:
    """Decodifica todas las texturas de un bloque TEX0 a PIL.Image RGBA.

    Si se pasa `tex_pltt_pairs` (pares reales `(tex_name, pltt_name)` leídos de `MDL0`),
    decodifica cada combinación exacta bajo `f"{tex_name}@{pltt_name}"` para evitar
    paletas equivocadas cuando `pltt_name != tex_name` (p. ej. `big_b_04` + `s_cross_01`
    en Cañón de meteoritos, La Tierra, Chut congelante, Tiro galáctico, etc.).
    """
    ofs_dict_tex = struct.unpack_from("<H", data, tex0_off + 14)[0]
    ofs_tex_data = struct.unpack_from("<I", data, tex0_off + 20)[0]
    ofs_dict_pltt = struct.unpack_from("<H", data, tex0_off + 52)[0]
    ofs_pltt_data = struct.unpack_from("<I", data, tex0_off + 56)[0]

    tex_entries = parse_res_dict(data, tex0_off + ofs_dict_tex)
    pltt_entries = parse_res_dict(data, tex0_off + ofs_dict_pltt)

    palettes: Dict[str, List[Tuple[int, int, int]]] = {}
    pltt_list: List[List[Tuple[int, int, int]]] = []
    for pname, eb in pltt_entries:
        pltt_rel = struct.unpack_from("<H", eb, 0)[0] * 8
        p_off = tex0_off + ofs_pltt_data + pltt_rel
        avail = min(256, max(0, (len(data) - p_off) // 2))
        cols = [bgr555_to_rgb(struct.unpack_from("<H", data, p_off + i * 2)[0]) for i in range(avail)]
        palettes[pname] = cols
        pltt_list.append(cols)

    tex_by_name: Dict[str, bytes] = {tname: eb for tname, eb in tex_entries}
    decoded: Dict[str, DecodedTexture] = {}
    for idx, (tname, eb) in enumerate(tex_entries):
        pal = (
            palettes.get(tname)
            or palettes.get(f"{tname}_pl")
            or (pltt_list[idx] if idx < len(pltt_list) else (pltt_list[0] if pltt_list else [(255, 0, 255)] * 256))
        )
        decoded[tname] = _decode_single_tex0_entry(data, tex0_off, ofs_tex_data, tname, eb, pal)

    if tex_pltt_pairs:
        for tname, pname in tex_pltt_pairs:
            if not tname or not pname:
                continue
            eb = tex_by_name.get(tname)
            pal = palettes.get(pname)
            if eb is None or pal is None:
                continue
            pair_key = f"{tname}@{pname}"
            if pair_key not in decoded:
                decoded[pair_key] = _decode_single_tex0_entry(data, tex0_off, ofs_tex_data, tname, eb, pal)
            # Si la textura no tenía paleta propia con su mismo nombre, actualizar también su entrada por defecto
            if tname not in palettes and f"{tname}_pl" not in palettes:
                decoded[tname] = decoded[pair_key]

    return decoded


def load_textures_from_nitro(path: Path) -> Dict[str, DecodedTexture]:
    data = path.read_bytes()
    num_blocks = struct.unpack_from("<H", data, 14)[0]
    for i in range(num_blocks):
        off = struct.unpack_from("<I", data, 16 + i * 4)[0]
        if data[off : off + 4] == b"TEX0":
            return decode_tex0_block(data, off)
    return {}


# ---------------------------------------------------------------------------
# Parser BMD0 (MDL0) con SBC, skinning NODEMIX y Display Lists DS GPU
# ---------------------------------------------------------------------------

@dataclass
class NodeRest:
    index: int
    name: str
    parent: int
    trans: Tuple[float, float, float]
    rot3: np.ndarray
    scale: Tuple[float, float, float]
    local_mtx: np.ndarray
    world_mtx: np.ndarray
    is_billboard: bool = False
    is_billboard_y: bool = False


@dataclass
class MaterialInfo:
    index: int
    name: str
    tex_name: Optional[str]
    pltt_name: Optional[str]
    width: int
    height: int
    diffuse_rgb: Tuple[float, float, float]
    alpha: float
    cull_front: bool
    cull_back: bool
    repeat_s: bool
    repeat_t: bool
    flip_s: bool
    flip_t: bool
    tex_scale: Tuple[float, float] = (1.0, 1.0)
    tex_trans: Tuple[float, float] = (0.0, 0.0)
    tex_rot_sc: Tuple[float, float] = (0.0, 1.0)  # (sin, cos) fx12


@dataclass
class MeshPrimitive:
    material_name: str
    tex_name: Optional[str]
    material: MaterialInfo
    positions: List[Tuple[float, float, float]] = field(default_factory=list)
    normals: List[Tuple[float, float, float]] = field(default_factory=list)
    uvs: List[Tuple[float, float]] = field(default_factory=list)
    colors: List[Tuple[float, float, float, float]] = field(default_factory=list)
    joints: List[Tuple[int, int, int, int]] = field(default_factory=list)
    weights: List[Tuple[float, float, float, float]] = field(default_factory=list)
    indices: List[int] = field(default_factory=list)


@dataclass
class ParsedModel:
    name: str
    nodes: List[NodeRest]
    materials: List[MaterialInfo]
    primitives: List[MeshPrimitive]
    textures: Dict[str, DecodedTexture]

    def get_material_texture(self, mat: MaterialInfo) -> Optional[DecodedTexture]:
        if not mat.tex_name:
            return None
        if mat.pltt_name:
            pair_key = f"{mat.tex_name}@{mat.pltt_name}"
            if pair_key in self.textures:
                return self.textures[pair_key]
        return self.textures.get(mat.tex_name)


def parse_bmd0(path: Path, external_textures: Optional[Dict[str, DecodedTexture]] = None) -> ParsedModel:
    data = path.read_bytes()
    num_blocks = struct.unpack_from("<H", data, 14)[0]
    mdl0_off = -1
    tex0_offsets: List[int] = []
    textures: Dict[str, DecodedTexture] = {}
    for i in range(num_blocks):
        off = struct.unpack_from("<I", data, 16 + i * 4)[0]
        magic = data[off : off + 4]
        if magic == b"MDL0":
            mdl0_off = off
        elif magic == b"TEX0":
            tex0_offsets.append(off)
    if external_textures:
        textures.update(external_textures)

    mdl_dict = parse_res_dict(data, mdl0_off + 8)
    mdl_name, mdl_eb = mdl_dict[0]
    m = mdl0_off + struct.unpack_from("<I", mdl_eb, 0)[0]

    _size, ofs_sbc, ofs_mat, ofs_shp, ofs_evp = struct.unpack_from("<5I", data, m)
    _sbc_t, _scale_r, _tex_mode, num_nodes, num_mats, num_shps, _first_unused = struct.unpack_from(
        "<7B", data, m + 20
    )
    pos_scale_fx, inv_pos_scale_fx = struct.unpack_from("<ii", data, m + 28)
    pos_scale = pos_scale_fx / 4096.0

    # 1. Parsear nodos (NodeData)
    node_dict = parse_res_dict(data, m + 64)
    node_rest_raw: List[Tuple[str, Tuple[float, float, float], np.ndarray, Tuple[float, float, float]]] = []
    for nname, eb in node_dict:
        rel = struct.unpack_from("<I", eb, 0)[0]
        np_off = m + 64 + rel
        flag, m00_i16 = struct.unpack_from("<Hh", data, np_off)
        cur = np_off + 4

        if not (flag & 1):
            tx, ty, tz = struct.unpack_from("<3i", data, cur)
            trans = (tx / 4096.0, ty / 4096.0, tz / 4096.0)
            cur += 12
        else:
            trans = (0.0, 0.0, 0.0)

        if not (flag & 2):
            if flag & 8:
                a_i16, b_i16 = struct.unpack_from("<2h", data, cur)
                cur += 4
                rot3 = pivot_to_rot3(flag >> 4, a_i16, b_i16)
            else:
                vals = struct.unpack_from("<8h", data, cur)
                cur += 16
                rot3 = np.array(
                    [
                        [m00_i16 / 4096.0, vals[0] / 4096.0, vals[1] / 4096.0],
                        [vals[2] / 4096.0, vals[3] / 4096.0, vals[4] / 4096.0],
                        [vals[5] / 4096.0, vals[6] / 4096.0, vals[7] / 4096.0],
                    ],
                    dtype=np.float64,
                )
        else:
            rot3 = np.eye(3, dtype=np.float64)

        if not (flag & 4):
            sx, sy, sz = struct.unpack_from("<3i", data, cur)
            scale = (sx / 4096.0, sy / 4096.0, sz / 4096.0)
            cur += 24  # scale + invScale
        else:
            scale = (1.0, 1.0, 1.0)

        node_rest_raw.append((nname, trans, rot3, scale))

    # 2. Parsear materiales (Mat)
    mat_base = m + ofs_mat
    ofs_dict_tex2mat, ofs_dict_pltt2mat = struct.unpack_from("<HH", data, mat_base)
    mat_dict = parse_res_dict(data, mat_base + 4)

    # Mapear material -> textura / paleta desde dictTexToMatList
    mat_to_tex: Dict[int, str] = {}
    for tname, eb in parse_res_dict(data, mat_base + ofs_dict_tex2mat):
        list_rel, list_cnt, _bound = struct.unpack_from("<HBB", eb, 0)
        for k in range(list_cnt):
            midx = data[mat_base + list_rel + k]
            mat_to_tex[midx] = tname

    mat_to_pltt: Dict[int, str] = {}
    for pname, eb in parse_res_dict(data, mat_base + ofs_dict_pltt2mat):
        list_rel, list_cnt, _bound = struct.unpack_from("<HBB", eb, 0)
        for k in range(list_cnt):
            midx = data[mat_base + list_rel + k]
            mat_to_pltt[midx] = pname

    # Decodificar bloques TEX0 usando los pares reales (tex_name, pltt_name) de MDL0
    tex_pltt_pairs: List[Tuple[str, Optional[str]]] = [
        (tname, mat_to_pltt.get(midx)) for midx, tname in mat_to_tex.items()
    ]
    for tex0_off in tex0_offsets:
        textures.update(decode_tex0_block(data, tex0_off, tex_pltt_pairs=tex_pltt_pairs))
    if external_textures:
        textures.update(external_textures)

    materials: List[MaterialInfo] = []
    for midx, (mname, eb) in enumerate(mat_dict):
        m_rel = struct.unpack_from("<I", eb, 0)[0]
        mo = mat_base + m_rel
        _tag, _msz, diff_amb, _spec_emi, poly_attr, _poly_mask, tex_img_param, _tex_mask, _pltt_base, flag, orig_w, orig_h = (
            struct.unpack_from("<HHIIIIIIHHHH", data, mo)
        )
        dr, dg, db = bgr555_to_rgb(diff_amb & 0x7FFF)
        alpha_5 = (poly_attr >> 16) & 0x1F
        alpha = 1.0 if alpha_5 == 0 else (alpha_5 / 31.0)
        cull_back = not bool((poly_attr >> 6) & 1)
        cull_front = not bool((poly_attr >> 7) & 1)
        repeat_s = bool((tex_img_param >> 16) & 1)
        repeat_t = bool((tex_img_param >> 17) & 1)
        flip_s = bool((tex_img_param >> 18) & 1)
        flip_t = bool((tex_img_param >> 19) & 1)

        cur_m = mo + 44
        tex_scale = (1.0, 1.0)
        tex_trans = (0.0, 0.0)
        tex_rot_sc = (0.0, 1.0)
        if not (flag & 0x0002):  # scale present
            ts_s, ts_t = struct.unpack_from("<ii", data, cur_m)
            tex_scale = (ts_s / 4096.0, ts_t / 4096.0)
            cur_m += 8
        if not (flag & 0x0004):  # rot present (sin fx12, cos fx12)
            r_sin, r_cos = struct.unpack_from("<hh", data, cur_m)
            tex_rot_sc = (r_sin / 4096.0, r_cos / 4096.0)
            cur_m += 4
        if not (flag & 0x0008):  # trans present
            tt_s, tt_t = struct.unpack_from("<ii", data, cur_m)
            tex_trans = (tt_s / 4096.0, tt_t / 4096.0)
            cur_m += 8

        tname = mat_to_tex.get(midx)
        pname = mat_to_pltt.get(midx)
        tex_obj = (
            textures.get(f"{tname}@{pname}") if (tname and pname) else None
        ) or (textures.get(tname) if tname else None)
        tw = tex_obj.width if tex_obj else max(1, orig_w)
        th = tex_obj.height if tex_obj else max(1, orig_h)
        materials.append(
            MaterialInfo(
                index=midx,
                name=mname,
                tex_name=tname,
                pltt_name=pname,
                width=tw,
                height=th,
                diffuse_rgb=(dr / 255.0, dg / 255.0, db / 255.0),
                alpha=alpha,
                cull_front=cull_front,
                cull_back=cull_back,
                repeat_s=repeat_s,
                repeat_t=repeat_t,
                flip_s=flip_s,
                flip_t=flip_t,
                tex_scale=tex_scale,
                tex_trans=tex_trans,
                tex_rot_sc=tex_rot_sc,
            )
        )

    # 3. Parsear matrices Inverse Bind (EvpMtx)
    inv_bind_list: List[np.ndarray] = []
    if ofs_evp and ofs_evp < _size:
        evp_base = m + ofs_evp
        # Cada entrada EvpMtx = 4x3 (12 s32 fx32) invM + 3x3 (9 s32 fx32) invN = 84 bytes
        max_evp = max(num_nodes, (_size - ofs_evp) // 84)
        for k in range(max_evp):
            eo = evp_base + k * 84
            if eo + 48 > len(data):
                break
            vals = struct.unpack_from("<12i", data, eo)
            inv_m = np.eye(4, dtype=np.float64)
            inv_m[0, :3] = [vals[0] / 4096.0, vals[1] / 4096.0, vals[2] / 4096.0]
            inv_m[1, :3] = [vals[3] / 4096.0, vals[4] / 4096.0, vals[5] / 4096.0]
            inv_m[2, :3] = [vals[6] / 4096.0, vals[7] / 4096.0, vals[8] / 4096.0]
            inv_m[3, :3] = [vals[9] / 4096.0, vals[10] / 4096.0, vals[11] / 4096.0]
            inv_bind_list.append(inv_m)

    # 4. Ejecutar SBC: construir jerarquía de huesos, stack de matrices, billboards y lista de draw calls
    parents: List[int] = [-1] * num_nodes
    billboard_flags: List[Tuple[bool, bool]] = [(False, False)] * num_nodes
    nodes: List[NodeRest] = []
    for idx, (nname, trans, rot3, scale) in enumerate(node_rest_raw):
        lm = make_row_matrix(trans, rot3, scale)
        nodes.append(
            NodeRest(
                index=idx,
                name=nname,
                parent=-1,
                trans=trans,
                rot3=rot3,
                scale=scale,
                local_mtx=lm,
                world_mtx=lm.copy(),
            )
        )

    # Stack de matrices Nitro 3D (32 slots) + matriz activa actual en la GPU (cur_gpu_binding)
    stack_info: Dict[int, Dict[str, Any]] = {}
    cur_gpu_binding: Dict[str, Any] = {"kind": "node", "node": 0, "world_mtx": nodes[0].world_mtx.copy()}
    cur_mat_idx = 0
    draw_calls: List[Tuple[int, int, Dict[str, Any], bool, Dict[int, Dict[str, Any]]]] = []
    use_pos_scale = True

    p = m + ofs_sbc
    while p < m + ofs_mat:
        op = data[p]
        base = op & 0x1F
        opt = (op >> 5) & 0x7
        if base == 0:  # NOP
            p += 1
        elif base == 1:  # RET
            break
        elif base == 2:  # NODE (solo visibilidad; NO cambia la matriz activa de la GPU)
            p += 3
        elif base == 3:  # MTX (carga stack[slot] en la matriz activa de la GPU)
            slot = data[p + 1]
            if slot in stack_info:
                cur_gpu_binding = dict(stack_info[slot])
            p += 2
        elif base == 4:  # MAT
            cur_mat_idx = data[p + 1]
            p += 2
        elif base == 5:  # SHP
            shp_idx = data[p + 1]
            draw_calls.append(
                (
                    shp_idx,
                    cur_mat_idx,
                    dict(cur_gpu_binding),
                    use_pos_scale,
                    {k: dict(v) for k, v in stack_info.items()},
                )
            )
            p += 2
        elif base == 6:  # NODEDESC
            n_idx = data[p + 1]
            parent_idx = data[p + 2]
            _nd_flag = data[p + 3]
            q = p + 4
            dest_idx = None
            src_idx = None
            if opt & 1:
                dest_idx = data[q]
                q += 1
            if opt & 2:
                src_idx = data[q]
                q += 1
            p = q
            if n_idx != parent_idx and parent_idx < num_nodes:
                parents[n_idx] = parent_idx
                nodes[n_idx].parent = parent_idx
                if src_idx is not None and src_idx in stack_info and stack_info[src_idx]["kind"] == "node":
                    parent_world = stack_info[src_idx]["world_mtx"]
                else:
                    parent_world = nodes[parent_idx].world_mtx
                nodes[n_idx].world_mtx = nodes[n_idx].local_mtx @ parent_world
            else:
                nodes[n_idx].parent = -1
                nodes[n_idx].world_mtx = nodes[n_idx].local_mtx.copy()
            cur_gpu_binding = {
                "kind": "node",
                "node": n_idx,
                "world_mtx": nodes[n_idx].world_mtx.copy(),
            }
            if dest_idx is not None:
                stack_info[dest_idx] = dict(cur_gpu_binding)
        elif base in (7, 8):  # NODEDESC_BB / NODEDESC_BBY
            n_idx = data[p + 1]
            q = p + 2
            dest_idx = None
            if opt & 1:
                dest_idx = data[q]
                q += 1
            if opt & 2:
                q += 1
            p = q
            if n_idx < num_nodes:
                nodes[n_idx].is_billboard = (base == 7)
                nodes[n_idx].is_billboard_y = (base == 8)
                billboard_flags[n_idx] = (base == 7, base == 8)
                cur_gpu_binding = {
                    "kind": "node",
                    "node": n_idx,
                    "world_mtx": nodes[n_idx].world_mtx.copy(),
                }
                if dest_idx is not None:
                    stack_info[dest_idx] = dict(cur_gpu_binding)
        elif base == 9:  # NODEMIX
            dest_idx = data[p + 1]
            cnt = data[p + 2]
            blends: List[Tuple[int, float]] = []
            blended_mtx = np.zeros((4, 4), dtype=np.float64)
            for k in range(cnt):
                src_slot = data[p + 3 + k * 3]
                evp_idx = data[p + 3 + k * 3 + 1]
                w_byte = data[p + 3 + k * 3 + 2]
                w = w_byte / 256.0
                src_entry = stack_info.get(src_slot)
                node_k = src_entry["node"] if (src_entry and src_entry["kind"] == "node") else evp_idx
                blends.append((node_k, w))
                if evp_idx < len(inv_bind_list) and node_k < num_nodes:
                    blended_mtx += w * (inv_bind_list[evp_idx] @ nodes[node_k].world_mtx)
            p += 3 + cnt * 3
            stack_info[dest_idx] = {
                "kind": "mix",
                "blends": blends,
                "world_mtx": np.eye(4, dtype=np.float64),
            }
            cur_gpu_binding = dict(stack_info[dest_idx])
        elif base == 10:  # CALLDL
            p += 9
        elif base == 11:  # POSSCALE
            use_pos_scale = (opt == 0)
            p += 1
        elif base in (12, 13):  # ENVMAP / PRJMAP
            p += 3
        else:
            break

    # 5. Parsear geometría (SHP0) para cada draw call
    shp_base = m + ofs_shp
    shp_dict = parse_res_dict(data, shp_base)

    primitives: List[MeshPrimitive] = []
    for shp_idx, mat_idx, init_binding, apply_ps, stk_snap in draw_calls:
        if shp_idx >= len(shp_dict) or mat_idx >= len(materials):
            continue
        mat = materials[mat_idx]
        _, seb = shp_dict[shp_idx]
        s_rel = struct.unpack_from("<I", seb, 0)[0]
        so = shp_base + s_rel
        _tag, _ssz, _sflag, ofs_dl, size_dl = struct.unpack_from("<HHIII", data, so)
        dl = data[so + ofs_dl : so + ofs_dl + size_dl]

        prim = MeshPrimitive(
            material_name=mat.name,
            tex_name=mat.tex_name,
            material=mat,
        )

        # Estado de la máquina DS GPU
        scale_v = pos_scale if apply_ps else 1.0
        active_binding: Dict[str, Any] = dict(init_binding)
        cur_pos = [0.0, 0.0, 0.0]
        cur_nrm = [0.0, 1.0, 0.0]
        cur_uv = [0.0, 0.0]
        cur_col = [1.0, 1.0, 1.0, 1.0]
        prim_type = -1
        prim_buf: List[int] = []

        def get_active_binding() -> Tuple[np.ndarray, Tuple[int, int, int, int], Tuple[float, float, float, float]]:
            entry = active_binding
            if entry["kind"] == "node":
                ni = entry["node"]
                return entry["world_mtx"], (ni, 0, 0, 0), (1.0, 0.0, 0.0, 0.0)
            blends = sorted(entry["blends"], key=lambda x: x[1], reverse=True)[:4]
            total_w = sum(w for _, w in blends) or 1.0
            js = [0, 0, 0, 0]
            ws = [0.0, 0.0, 0.0, 0.0]
            for bi, (bn, bw) in enumerate(blends):
                js[bi] = bn
                ws[bi] = bw / total_w
            return np.eye(4, dtype=np.float64), tuple(js), tuple(ws)  # type: ignore[return-value]

        def emit_vertex() -> None:
            wm, joints4, weights4 = get_active_binding()
            p4 = np.array([cur_pos[0], cur_pos[1], cur_pos[2], 1.0], dtype=np.float64) @ wm
            n3 = np.array(cur_nrm, dtype=np.float64) @ wm[:3, :3]
            nlen = float(np.linalg.norm(n3))
            if nlen > 1e-6:
                n3 /= nlen
            else:
                n3 = np.array([0.0, 1.0, 0.0])

            v_idx = len(prim.positions)
            prim.positions.append((float(p4[0]), float(p4[1]), float(p4[2])))
            prim.normals.append((float(n3[0]), float(n3[1]), float(n3[2])))
            prim.uvs.append((float(cur_uv[0]), float(cur_uv[1])))
            prim.colors.append((cur_col[0], cur_col[1], cur_col[2], cur_col[3]))
            prim.joints.append(joints4)
            prim.weights.append(weights4)
            prim_buf.append(v_idx)

        def flush_prim() -> None:
            nonlocal prim_buf
            n = len(prim_buf)
            if prim_type == 0:  # Triangles
                for i in range(0, n - 2, 3):
                    prim.indices.extend((prim_buf[i], prim_buf[i + 1], prim_buf[i + 2]))
            elif prim_type == 1:  # Quads
                for i in range(0, n - 3, 4):
                    a, b, c, d_i = prim_buf[i], prim_buf[i + 1], prim_buf[i + 2], prim_buf[i + 3]
                    prim.indices.extend((a, b, c, a, c, d_i))
            elif prim_type == 2:  # Tri Strip
                for i in range(n - 2):
                    if i % 2 == 0:
                        prim.indices.extend((prim_buf[i], prim_buf[i + 1], prim_buf[i + 2]))
                    else:
                        prim.indices.extend((prim_buf[i], prim_buf[i + 2], prim_buf[i + 1]))
            elif prim_type == 3:  # Quad Strip
                for i in range(0, n - 3, 2):
                    a, b, c, d_i = prim_buf[i], prim_buf[i + 1], prim_buf[i + 2], prim_buf[i + 3]
                    prim.indices.extend((a, b, d_i, a, d_i, c))
            prim_buf = []

        # Recorrer comandos GPU de la Display List
        PARAM_COUNTS = {
            0x00: 0, 0x10: 1, 0x11: 0, 0x12: 1, 0x13: 1, 0x14: 1, 0x15: 0,
            0x16: 16, 0x17: 12, 0x18: 16, 0x19: 12, 0x1A: 9, 0x1B: 3, 0x1C: 3,
            0x20: 1, 0x21: 1, 0x22: 1, 0x23: 2, 0x24: 1, 0x25: 1, 0x26: 1,
            0x27: 1, 0x28: 1, 0x29: 1, 0x2A: 1, 0x2B: 1, 0x30: 1, 0x31: 1,
            0x32: 1, 0x33: 1, 0x34: 32, 0x40: 1, 0x41: 0, 0x50: 1, 0x60: 1,
            0x70: 3, 0x71: 2, 0x72: 1,
        }

        dp = 0
        dl_len = len(dl)
        while dp + 4 <= dl_len:
            ops = dl[dp : dp + 4]
            dp += 4
            for cmd in ops:
                pc = PARAM_COUNTS.get(cmd, 0)
                if dp + pc * 4 > dl_len:
                    dp = dl_len
                    break
                params = struct.unpack_from(f"<{pc}I", dl, dp) if pc else ()
                dp += pc * 4

                if cmd == 0x00:
                    continue
                elif cmd == 0x14:  # MTX_RESTORE
                    slot_r = params[0] & 0x1F
                    if slot_r in stk_snap:
                        active_binding = dict(stk_snap[slot_r])
                elif cmd == 0x20:  # COLOR
                    r, g, b = bgr555_to_rgb(params[0] & 0x7FFF)
                    cur_col = [r / 255.0, g / 255.0, b / 255.0, 1.0]
                elif cmd == 0x21:  # NORMAL
                    w = params[0]
                    nx = sign_extend(w & 0x3FF, 10) / 512.0
                    ny = sign_extend((w >> 10) & 0x3FF, 10) / 512.0
                    nz = sign_extend((w >> 20) & 0x3FF, 10) / 512.0
                    cur_nrm = [nx, ny, nz]
                elif cmd == 0x22:  # TEXCOORD
                    w = params[0]
                    s_raw = sign_extend(w & 0xFFFF, 16) / 16.0
                    t_raw = sign_extend((w >> 16) & 0xFFFF, 16) / 16.0
                    u0 = (s_raw / mat.width) * mat.tex_scale[0]
                    v0 = (t_raw / mat.height) * mat.tex_scale[1]
                    rs, rc = mat.tex_rot_sc
                    if abs(rs) > 1e-6 or abs(rc - 1.0) > 1e-6:
                        u_rot = u0 * rc - v0 * rs
                        v_rot = u0 * rs + v0 * rc
                    else:
                        u_rot, v_rot = u0, v0
                    u = u_rot + mat.tex_trans[0]
                    v = v_rot + mat.tex_trans[1]
                    cur_uv = [u, v]
                elif cmd == 0x23:  # VTX_16
                    w0, w1 = params[0], params[1]
                    cur_pos[0] = (sign_extend(w0 & 0xFFFF, 16) / 4096.0) * scale_v
                    cur_pos[1] = (sign_extend((w0 >> 16) & 0xFFFF, 16) / 4096.0) * scale_v
                    cur_pos[2] = (sign_extend(w1 & 0xFFFF, 16) / 4096.0) * scale_v
                    emit_vertex()
                elif cmd == 0x24:  # VTX_10
                    w = params[0]
                    cur_pos[0] = (sign_extend(w & 0x3FF, 10) / 64.0) * scale_v
                    cur_pos[1] = (sign_extend((w >> 10) & 0x3FF, 10) / 64.0) * scale_v
                    cur_pos[2] = (sign_extend((w >> 20) & 0x3FF, 10) / 64.0) * scale_v
                    emit_vertex()
                elif cmd == 0x25:  # VTX_XY
                    w = params[0]
                    cur_pos[0] = (sign_extend(w & 0xFFFF, 16) / 4096.0) * scale_v
                    cur_pos[1] = (sign_extend((w >> 16) & 0xFFFF, 16) / 4096.0) * scale_v
                    emit_vertex()
                elif cmd == 0x26:  # VTX_XZ
                    w = params[0]
                    cur_pos[0] = (sign_extend(w & 0xFFFF, 16) / 4096.0) * scale_v
                    cur_pos[2] = (sign_extend((w >> 16) & 0xFFFF, 16) / 4096.0) * scale_v
                    emit_vertex()
                elif cmd == 0x27:  # VTX_YZ
                    w = params[0]
                    cur_pos[1] = (sign_extend(w & 0xFFFF, 16) / 4096.0) * scale_v
                    cur_pos[2] = (sign_extend((w >> 16) & 0xFFFF, 16) / 4096.0) * scale_v
                    emit_vertex()
                elif cmd == 0x28:  # VTX_DIFF
                    w = params[0]
                    cur_pos[0] += (sign_extend(w & 0x3FF, 10) / 4096.0) * scale_v
                    cur_pos[1] += (sign_extend((w >> 10) & 0x3FF, 10) / 4096.0) * scale_v
                    cur_pos[2] += (sign_extend((w >> 20) & 0x3FF, 10) / 4096.0) * scale_v
                    emit_vertex()
                elif cmd == 0x40:  # BEGIN_VTXS
                    flush_prim()
                    prim_type = params[0] & 3
                elif cmd == 0x41:  # END_VTXS
                    flush_prim()
                    prim_type = -1

        flush_prim()
        if prim.indices:
            primitives.append(prim)

    return ParsedModel(
        name=mdl_name,
        nodes=nodes,
        materials=materials,
        primitives=primitives,
        textures=textures,
    )


# ---------------------------------------------------------------------------
# Parser BCA0 (JNT0) — Animaciones esqueléticas Nitro 3D
# ---------------------------------------------------------------------------

def _sample_bca_scalar_track(
    data: bytes,
    clip_off: int,
    info: int,
    rel_off: int,
    num_frames: int,
) -> List[float]:
    step_code = (info >> 30) & 3
    step = 1 << step_code  # 1, 2, 4
    is_fx16 = bool((info >> 29) & 1)
    last_interp = info & 0xFFFF
    base = clip_off + rel_off

    def read_elem(idx: int) -> float:
        elem_sz = 2 if is_fx16 else 4
        off = base + idx * elem_sz
        if off + elem_sz > len(data):
            off = max(base, len(data) - elem_sz)
        if is_fx16:
            return struct.unpack_from("<h", data, off)[0] / 4096.0
        return struct.unpack_from("<i", data, off)[0] / 4096.0

    out: List[float] = []
    for f in range(num_frames):
        if step == 1:
            out.append(read_elem(f))
        elif f >= last_interp:
            idx = (last_interp // step) + (f - last_interp)
            out.append(read_elem(idx))
        else:
            q = f // step
            rem = f % step
            v0 = read_elem(q)
            if rem == 0:
                out.append(v0)
            else:
                v1 = read_elem(q + 1)
                t = rem / float(step)
                out.append(v0 + (v1 - v0) * t)
    return out


def _decode_bca_rot_index(data: bytes, clip_off: int, ofs_rot3: int, ofs_rot5: int, idx_word: int) -> np.ndarray:
    """Decodifica una matriz de rotación 3x3 de Nitro G3D JNT0 (Rot3 pivot 6B o Rot5 basis 10B)."""
    is_pivot = bool(idx_word & 0x8000)
    idx = idx_word & 0x7FFF
    if is_pivot:
        # ofsRot3 almacena matrices pivote de 6 bytes (3 x u16: param, a, b)
        off = clip_off + ofs_rot3 + idx * 6
        param, a, b = struct.unpack_from("<Hhh", data, off)
        return pivot_to_rot3(param, a, b)
    else:
        # ofsRot5 almacena matrices ortonormales comprimidas en 10 bytes (5 x s16).
        # Formato exacto Nitro G3D SDK:
        #   - bits 15..3 de v0..v4 = m00, m01, m02, m10, m11 en fx12 con signo (13 bits)
        #   - m12 (13 bits fx12 en bits 15..3): bit 15 = (v4 & 1), bits 14..3 = (v0&7)<<12 | (v1&7)<<9 | (v2&7)<<6 | (v3&7)<<3
        off = clip_off + ofs_rot5 + idx * 10
        v0, v1, v2, v3, v4 = struct.unpack_from("<5h", data, off)
        m00 = (v0 >> 3) / 4096.0
        m01 = (v1 >> 3) / 4096.0
        m02 = (v2 >> 3) / 4096.0
        m10 = (v3 >> 3) / 4096.0
        m11 = (v4 >> 3) / 4096.0
        raw16_m12 = (
            ((v4 & 1) << 15)
            | ((v0 & 7) << 12)
            | ((v1 & 7) << 9)
            | ((v2 & 7) << 6)
            | ((v3 & 7) << 3)
        )
        m12 = (sign_extend(raw16_m12, 16) >> 3) / 4096.0
        row0 = np.array([m00, m01, m02], dtype=np.float64)
        row1 = np.array([m10, m11, m12], dtype=np.float64)
        row2 = np.cross(row0, row1)
        return np.vstack([row0, row1, row2])


def _quat_slerp_to_rot3_ds(r0: np.ndarray, r1: np.ndarray, t: float) -> np.ndarray:
    """Interpola dos matrices 3x3 DS mediante SLERP de cuaterniones (sin singularidad en 180°)."""
    q0 = np.array(rot3_ds_to_gltf_quat(r0), dtype=np.float64)
    q1 = np.array(rot3_ds_to_gltf_quat(r1), dtype=np.float64)
    dot = float(np.dot(q0, q1))
    if dot < 0.0:
        q1 = -q1
        dot = -dot
    if dot > 0.9995:
        q = (1.0 - t) * q0 + t * q1
        q /= np.linalg.norm(q) or 1.0
    else:
        theta = math.acos(max(-1.0, min(1.0, dot)))
        sin_t = math.sin(theta)
        w0 = math.sin((1.0 - t) * theta) / sin_t
        w1 = math.sin(t * theta) / sin_t
        q = w0 * q0 + w1 * q1
        q /= np.linalg.norm(q) or 1.0
    x, y, z, w = q
    # R_col from unit quaternion, then transpose back to DS row-major R_ds = R_col.T
    r_col = np.array(
        [
            [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - z * w), 2.0 * (x * z + y * w)],
            [2.0 * (x * y + z * w), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - x * w)],
            [2.0 * (x * z - y * w), 2.0 * (y * z + x * w), 1.0 - 2.0 * (x * x + y * y)],
        ],
        dtype=np.float64,
    )
    return r_col.T


def _sample_bca_rot_track(
    data: bytes,
    clip_off: int,
    ofs_rot3: int,
    ofs_rot5: int,
    info: int,
    rel_off: int,
    num_frames: int,
) -> List[np.ndarray]:
    step_code = (info >> 30) & 3
    step = 1 << step_code
    last_interp = info & 0xFFFF
    base = clip_off + rel_off

    def read_rot(idx: int) -> np.ndarray:
        off = base + idx * 2
        if off + 2 > len(data):
            off = max(base, len(data) - 2)
        w = struct.unpack_from("<H", data, off)[0]
        return _decode_bca_rot_index(data, clip_off, ofs_rot3, ofs_rot5, w)

    out: List[np.ndarray] = []
    for f in range(num_frames):
        if step == 1:
            out.append(read_rot(f))
        elif f >= last_interp:
            idx = (last_interp // step) + (f - last_interp)
            out.append(read_rot(idx))
        else:
            q = f // step
            rem = f % step
            r0 = read_rot(q)
            if rem == 0:
                out.append(r0)
            else:
                r1 = read_rot(q + 1)
                t = rem / float(step)
                out.append(_quat_slerp_to_rot3_ds(r0, r1, t))
    return out


def parse_bca0(
    path: Path,
    rest_nodes: List[NodeRest],
) -> Tuple[str, int, List[List[Tuple[Tuple[float, float, float], np.ndarray, Tuple[float, float, float]]]]]:
    """Devuelve (clipName, numFrames, tracks[nodeIdx][frameIdx] = (trans, rot3, scale))."""
    data = path.read_bytes()
    jnt0_off = struct.unpack_from("<I", data, 16)[0]
    clips = parse_res_dict(data, jnt0_off + 8)
    clip_name, ceb = clips[0]
    c = jnt0_off + struct.unpack_from("<I", ceb, 0)[0]

    _tag = data[c : c + 4]
    num_frames, num_nodes, _flag, ofs_rot3, ofs_rot5 = struct.unpack_from("<HHIII", data, c + 4)
    node_rel_offsets = struct.unpack_from(f"<{num_nodes}H", data, c + 20)

    # Inicializar con pose de reposo del modelo
    total_nodes = max(len(rest_nodes), num_nodes)
    tracks: List[List[Tuple[Tuple[float, float, float], np.ndarray, Tuple[float, float, float]]]] = []
    for ni in range(total_nodes):
        if ni < len(rest_nodes):
            rn = rest_nodes[ni]
            tracks.append([(rn.trans, rn.rot3.copy(), rn.scale) for _ in range(num_frames)])
        else:
            tracks.append([((0.0, 0.0, 0.0), np.eye(3), (1.0, 1.0, 1.0)) for _ in range(num_frames)])

    for ni in range(num_nodes):
        p = c + node_rel_offsets[ni]
        tag_val = struct.unpack_from("<I", data, p)[0]
        p += 4

        rn = rest_nodes[ni] if ni < len(rest_nodes) else None
        def_t = rn.trans if rn else (0.0, 0.0, 0.0)
        def_r = rn.rot3 if rn else np.eye(3)
        def_s = rn.scale if rn else (1.0, 1.0, 1.0)

        if tag_val & 0x0001:  # IDENTITY
            tracks[ni] = [((0.0, 0.0, 0.0), np.eye(3), (1.0, 1.0, 1.0)) for _ in range(num_frames)]
            continue

        # --- Translation ---
        if tag_val & 0x0002:  # NO_TRANS (rest pose)
            txs = [def_t[0]] * num_frames
            tys = [def_t[1]] * num_frames
            tzs = [def_t[2]] * num_frames
        elif tag_val & 0x0004:  # TRANS_ZERO
            txs = [0.0] * num_frames
            tys = [0.0] * num_frames
            tzs = [0.0] * num_frames
        else:
            axes_t: List[List[float]] = []
            for bit in (0x0008, 0x0010, 0x0020):
                if tag_val & bit:  # const fx32
                    v = struct.unpack_from("<i", data, p)[0] / 4096.0
                    p += 4
                    axes_t.append([v] * num_frames)
                else:
                    info, rel = struct.unpack_from("<II", data, p)
                    p += 8
                    axes_t.append(_sample_bca_scalar_track(data, c, info, rel, num_frames))
            txs, tys, tzs = axes_t

        # --- Rotation ---
        if tag_val & 0x0040:  # NO_ROT (rest pose)
            rots = [def_r.copy() for _ in range(num_frames)]
        elif tag_val & 0x0080:  # ROT_ZERO (identity)
            rots = [np.eye(3) for _ in range(num_frames)]
        elif tag_val & 0x0100:  # ROT_CONST (u32, low 16 bits = index)
            rot_idx = struct.unpack_from("<I", data, p)[0] & 0xFFFF
            p += 4
            rm = _decode_bca_rot_index(data, c, ofs_rot3, ofs_rot5, rot_idx)
            rots = [rm.copy() for _ in range(num_frames)]
        else:
            info, rel = struct.unpack_from("<II", data, p)
            p += 8
            rots = _sample_bca_rot_track(data, c, ofs_rot3, ofs_rot5, info, rel, num_frames)

        # --- Scale ---
        if tag_val & 0x0200:  # NO_SCALE (rest pose)
            sxs = [def_s[0]] * num_frames
            sys_ = [def_s[1]] * num_frames
            szs = [def_s[2]] * num_frames
        elif tag_val & 0x0400:  # SCALE_ONE
            sxs = [1.0] * num_frames
            sys_ = [1.0] * num_frames
            szs = [1.0] * num_frames
        else:
            axes_s: List[List[float]] = []
            for bit in (0x0800, 0x1000, 0x2000):
                if tag_val & bit:  # const fx32 + inv_scale fx32 (8 bytes!)
                    v = struct.unpack_from("<i", data, p)[0] / 4096.0
                    p += 8
                    axes_s.append([v] * num_frames)
                else:
                    # En Nitro JNT0 cada elemento animado de escala es par (scale, invScale) -> stride doble!
                    info, rel = struct.unpack_from("<II", data, p)
                    p += 8
                    step_code = (info >> 30) & 3
                    step = 1 << step_code
                    is_fx16 = bool((info >> 29) & 1)
                    last_interp = info & 0xFFFF
                    base = c + rel
                    elem_stride = 4 if is_fx16 else 8

                    def read_sc(idx: int) -> float:
                        elem_sz = 2 if is_fx16 else 4
                        off = base + idx * elem_stride
                        if off + elem_sz > len(data):
                            off = max(base, len(data) - elem_stride)
                        if is_fx16:
                            return struct.unpack_from("<h", data, off)[0] / 4096.0
                        return struct.unpack_from("<i", data, off)[0] / 4096.0

                    sc_vals: List[float] = []
                    for f in range(num_frames):
                        if step == 1:
                            sc_vals.append(read_sc(f))
                        elif f >= last_interp:
                            sc_vals.append(read_sc((last_interp // step) + (f - last_interp)))
                        else:
                            q = f // step
                            rem = f % step
                            v0 = read_sc(q)
                            sc_vals.append(v0 if rem == 0 else v0 + (read_sc(q + 1) - v0) * (rem / step))
                    axes_s.append(sc_vals)
            sxs, sys_, szs = axes_s

        tracks[ni] = [((txs[f], tys[f], tzs[f]), rots[f], (sxs[f], sys_[f], szs[f])) for f in range(num_frames)]

    return clip_name, num_frames, tracks


# ---------------------------------------------------------------------------
# Parsers BMA0 (MAT0) y BTP0 (PAT0)
# ---------------------------------------------------------------------------

def parse_bma0(path: Path) -> Dict[str, Any]:
    """Extrae curvas de color difuso y opacidad (alpha 0..1) por material y frame."""
    data = path.read_bytes()
    mat0_off = struct.unpack_from("<I", data, 16)[0]
    clips = parse_res_dict(data, mat0_off + 8)
    clip_name, ceb = clips[0]
    c = mat0_off + struct.unpack_from("<I", ceb, 0)[0]
    num_frames = struct.unpack_from("<H", data, c + 4)[0]
    mat_dict = parse_res_dict(data, c + 8)

    materials_out: Dict[str, Any] = {}
    for mname, eb in mat_dict:
        # 5 pares (val_or_ofs: u16, info: u16) -> diffuse, ambient, specular, emission, polygonAlpha
        pairs = [struct.unpack_from("<HH", eb, i * 4) for i in range(5)]

        def decode_color_track(val_or_ofs: int, info: int) -> List[List[float]]:
            is_const = bool(info & 0x2000)
            if is_const:
                r, g, b = bgr555_to_rgb(val_or_ofs & 0x7FFF)
                return [[round(r / 255.0, 4), round(g / 255.0, 4), round(b / 255.0, 4)]]
            step = 1 << ((info >> 14) & 3)
            last_i = info & 0x1FFF
            base = c + val_or_ofs

            def read_rgb(idx: int) -> Tuple[float, float, float]:
                off = base + idx * 2
                if off + 2 > len(data):
                    off = max(base, len(data) - 2)
                c16 = struct.unpack_from("<H", data, off)[0]
                r, g, b = bgr555_to_rgb(c16 & 0x7FFF)
                return (r / 255.0, g / 255.0, b / 255.0)

            res: List[List[float]] = []
            for f in range(num_frames):
                if step == 1:
                    r, g, b = read_rgb(f)
                elif f >= last_i:
                    r, g, b = read_rgb((last_i // step) + (f - last_i))
                else:
                    q = f // step
                    rem = f % step
                    c0 = read_rgb(q)
                    if rem == 0:
                        r, g, b = c0
                    else:
                        c1 = read_rgb(q + 1)
                        t = rem / float(step)
                        r = c0[0] + (c1[0] - c0[0]) * t
                        g = c0[1] + (c1[1] - c0[1]) * t
                        b = c0[2] + (c1[2] - c0[2]) * t
                res.append([round(r, 4), round(g, 4), round(b, 4)])
            return res

        def decode_alpha_track(val_or_ofs: int, info: int) -> List[float]:
            is_const = bool(info & 0x2000)
            if is_const:
                a5 = val_or_ofs & 0x1F
                return [round(a5 / 31.0, 4)] * num_frames
            step = 1 << ((info >> 14) & 3)
            last_i = info & 0x1FFF
            base = c + val_or_ofs

            def read_a(idx: int) -> float:
                off = base + idx
                if off >= len(data):
                    off = max(base, len(data) - 1)
                return (data[off] & 0x1F) / 31.0

            res: List[float] = []
            for f in range(num_frames):
                if step == 1:
                    a = read_a(f)
                elif f >= last_i:
                    a = read_a((last_i // step) + (f - last_i))
                else:
                    q = f // step
                    rem = f % step
                    a0 = read_a(q)
                    if rem == 0:
                        a = a0
                    else:
                        a1 = read_a(q + 1)
                        a = a0 + (a1 - a0) * (rem / float(step))
                res.append(round(a, 4))
            return res

        diff = decode_color_track(*pairs[0])
        alpha = decode_alpha_track(*pairs[4])
        materials_out[mname] = {
            "diffuse": diff[0] if len(diff) == 1 else diff,
            "alpha": alpha,
        }

    return {"clipName": clip_name, "frames": num_frames, "materials": materials_out}


def parse_btp0(path: Path) -> Dict[str, Any]:
    """Extrae keyframes de cambio de textura (flipbook) por material."""
    data = path.read_bytes()
    pat0_off = struct.unpack_from("<I", data, 16)[0]
    clips = parse_res_dict(data, pat0_off + 8)
    clip_name, ceb = clips[0]
    c = pat0_off + struct.unpack_from("<I", ceb, 0)[0]

    num_frames = struct.unpack_from("<H", data, c + 4)[0]
    num_tex, num_pltt, ofs_tex_names, ofs_pltt_names = struct.unpack_from("<BBHH", data, c + 6)
    tex_names = [
        data[c + ofs_tex_names + i * 16 : c + ofs_tex_names + (i + 1) * 16]
        .split(b"\x00", 1)[0]
        .decode("ascii", errors="replace")
        for i in range(num_tex)
    ]

    mat_dict = parse_res_dict(data, c + 12)
    tracks: Dict[str, List[str]] = {}
    for mname, eb in mat_dict:
        num_fv, _flag, _ratio, ofs_fv = struct.unpack_from("<HHHH", eb, 0)
        fvs: List[Tuple[int, str]] = []
        for k in range(num_fv):
            fr, tid, _pid = struct.unpack_from("<HBB", data, c + ofs_fv + k * 4)
            fvs.append((fr, tex_names[tid] if tid < len(tex_names) else tex_names[0]))
        # Expandir a array por frame [0..num_frames-1] para lookup O(1) en el visor
        per_frame: List[str] = []
        cur_tex = fvs[0][1] if fvs else ""
        fv_ptr = 0
        for f in range(num_frames):
            while fv_ptr < len(fvs) and fvs[fv_ptr][0] <= f:
                cur_tex = fvs[fv_ptr][1]
                fv_ptr += 1
            per_frame.append(cur_tex)
        tracks[mname] = per_frame

    return {"clipName": clip_name, "frames": num_frames, "textures": tex_names, "materials": tracks}


# ---------------------------------------------------------------------------
# Escritor glTF 2.0 binario (.glb) autocontenido
# ---------------------------------------------------------------------------

def _pad4(buf: bytearray) -> None:
    rem = len(buf) % 4
    if rem:
        buf.extend(b"\x00" * (4 - rem))


class GlbBuilder:
    def __init__(self) -> None:
        self.bin_data = bytearray()
        self.buffer_views: List[Dict[str, Any]] = []
        self.accessors: List[Dict[str, Any]] = []
        self.images: List[Dict[str, Any]] = []
        self.samplers: List[Dict[str, Any]] = [
            # 0: NEAREST + REPEAT, 1: NEAREST + CLAMP, 2: NEAREST + MIRRORED_REPEAT
            {"magFilter": 9728, "minFilter": 9728, "wrapS": 10497, "wrapT": 10497},
            {"magFilter": 9728, "minFilter": 9728, "wrapS": 33071, "wrapT": 33071},
            {"magFilter": 9728, "minFilter": 9728, "wrapS": 33648, "wrapT": 33648},
        ]
        self.textures: List[Dict[str, Any]] = []
        self.materials: List[Dict[str, Any]] = []
        self.meshes: List[Dict[str, Any]] = []
        self.nodes: List[Dict[str, Any]] = []
        self.skins: List[Dict[str, Any]] = []
        self.animations: List[Dict[str, Any]] = []
        self.scene_roots: List[int] = []

        self._image_cache: Dict[str, int] = {}
        self._texture_cache: Dict[Tuple[str, int, int], int] = {}

    def add_buffer_view(self, raw: bytes, target: Optional[int] = None) -> int:
        _pad4(self.bin_data)
        off = len(self.bin_data)
        self.bin_data.extend(raw)
        bv: Dict[str, Any] = {"buffer": 0, "byteOffset": off, "byteLength": len(raw)}
        if target is not None:
            bv["target"] = target
        idx = len(self.buffer_views)
        self.buffer_views.append(bv)
        return idx

    def add_accessor(
        self,
        arr: np.ndarray,
        accessor_type: str,
        component_type: int,
        target: Optional[int] = None,
        with_minmax: bool = False,
    ) -> int:
        raw = arr.tobytes()
        bv_idx = self.add_buffer_view(raw, target=target)
        acc: Dict[str, Any] = {
            "bufferView": bv_idx,
            "componentType": component_type,
            "count": int(arr.shape[0]),
            "type": accessor_type,
        }
        if with_minmax and arr.shape[0] > 0:
            if arr.ndim == 1:
                acc["min"] = [float(arr.min())]
                acc["max"] = [float(arr.max())]
            else:
                acc["min"] = [float(x) for x in arr.min(axis=0)]
                acc["max"] = [float(x) for x in arr.max(axis=0)]
        idx = len(self.accessors)
        self.accessors.append(acc)
        return idx

    def add_image_png(self, key: str, img: Image.Image) -> int:
        if key in self._image_cache:
            return self._image_cache[key]
        bio = io.BytesIO()
        img.save(bio, format="PNG")
        bv_idx = self.add_buffer_view(bio.getvalue())
        idx = len(self.images)
        self.images.append({"bufferView": bv_idx, "mimeType": "image/png", "name": key})
        self._image_cache[key] = idx
        return idx

    def add_texture(self, key: str, img: Image.Image, wrap_s: int, wrap_t: int) -> int:
        cache_k = (key, wrap_s, wrap_t)
        if cache_k in self._texture_cache:
            return self._texture_cache[cache_k]
        img_idx = self.add_image_png(key, img)
        # Crear o reutilizar sampler exacto (NEAREST siempre)
        sampler_idx = -1
        for si, sp in enumerate(self.samplers):
            if sp["wrapS"] == wrap_s and sp["wrapT"] == wrap_t:
                sampler_idx = si
                break
        if sampler_idx == -1:
            sampler_idx = len(self.samplers)
            self.samplers.append({"magFilter": 9728, "minFilter": 9728, "wrapS": wrap_s, "wrapT": wrap_t})
        idx = len(self.textures)
        self.textures.append({"sampler": sampler_idx, "source": img_idx, "name": key})
        self._texture_cache[cache_k] = idx
        return idx

    def add_material(
        self,
        mat: MaterialInfo,
        tex_img: Optional[Image.Image],
        unique_name: str,
        force_alpha_blend: bool = False,
        force_double_sided: bool = False,
    ) -> int:
        def gl_wrap(rep: bool, flip: bool) -> int:
            if not rep:
                return 33071  # CLAMP_TO_EDGE
            return 33648 if flip else 10497  # MIRRORED_REPEAT / REPEAT

        pbr: Dict[str, Any] = {
            "baseColorFactor": [
                round(mat.diffuse_rgb[0], 4),
                round(mat.diffuse_rgb[1], 4),
                round(mat.diffuse_rgb[2], 4),
                round(mat.alpha, 4),
            ],
            "metallicFactor": 0.0,
            "roughnessFactor": 1.0,
        }
        has_partial_alpha = False
        has_binary_alpha = False
        if tex_img is not None:
            tex_idx = self.add_texture(
                mat.tex_name or unique_name,
                tex_img,
                gl_wrap(mat.repeat_s, mat.flip_s),
                gl_wrap(mat.repeat_t, mat.flip_t),
            )
            pbr["baseColorTexture"] = {"index": tex_idx}
            alpha_ch = np.array(tex_img.getchannel("A"))
            if alpha_ch.min() < 255:
                if np.any((alpha_ch > 0) & (alpha_ch < 255)):
                    has_partial_alpha = True
                else:
                    has_binary_alpha = True

        mat_def: Dict[str, Any] = {
            "name": unique_name,
            "pbrMetallicRoughness": pbr,
            "doubleSided": force_double_sided or (not mat.cull_back and not mat.cull_front),
        }
        if force_alpha_blend or mat.alpha < 0.99 or has_partial_alpha:
            mat_def["alphaMode"] = "BLEND"
        elif has_binary_alpha:
            mat_def["alphaMode"] = "MASK"
            mat_def["alphaCutoff"] = 0.5

        idx = len(self.materials)
        self.materials.append(mat_def)
        return idx

    def write_glb(self, out_path: Path) -> int:
        _pad4(self.bin_data)
        gltf: Dict[str, Any] = {
            "asset": {"version": "2.0", "generator": "ie2-3d-poc/export_fire_tornado.py"},
            "scene": 0,
            "scenes": [{"nodes": self.scene_roots}],
            "nodes": self.nodes,
            "meshes": self.meshes,
            "materials": self.materials,
            "buffers": [{"byteLength": len(self.bin_data)}],
            "bufferViews": self.buffer_views,
            "accessors": self.accessors,
        }
        if self.skins:
            gltf["skins"] = self.skins
        if self.animations:
            gltf["animations"] = self.animations
        if self.textures:
            gltf["textures"] = self.textures
        if self.images:
            gltf["images"] = self.images
        if self.samplers:
            gltf["samplers"] = self.samplers

        json_bytes = bytearray(json.dumps(gltf, separators=(",", ":")).encode("utf-8"))
        while len(json_bytes) % 4:
            json_bytes.append(0x20)  # space padding for JSON chunk

        total_len = 12 + 8 + len(json_bytes) + 8 + len(self.bin_data)
        out = bytearray()
        out.extend(struct.pack("<4sII", b"glTF", 2, total_len))
        out.extend(struct.pack("<I4s", len(json_bytes), b"JSON"))
        out.extend(json_bytes)
        out.extend(struct.pack("<I4s", len(self.bin_data), b"BIN\x00"))
        out.extend(self.bin_data)

        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(bytes(out))
        return len(out)


def build_skinned_glb(
    out_path: Path,
    skeleton_nodes: List[NodeRest],
    primitives_with_tex: List[Tuple[MeshPrimitive, Optional[Image.Image], str]],
    anim_name: str,
    num_frames: int,
    anim_tracks: List[List[Tuple[Tuple[float, float, float], np.ndarray, Tuple[float, float, float]]]],
    force_alpha_blend: bool = False,
    force_double_sided: bool = False,
    fps: float = FPS_NDS_CUT,
) -> Dict[str, Any]:
    """Construye un .glb completo con esqueleto, skinning, materiales y animación BCA0."""
    gb = GlbBuilder()
    num_bones = len(skeleton_nodes)

    # 1. Crear nodos de esqueleto (índices 0..num_bones-1)
    children_map: Dict[int, List[int]] = {i: [] for i in range(num_bones)}
    root_bones: List[int] = []
    for n in skeleton_nodes:
        if 0 <= n.parent < num_bones and n.parent != n.index:
            children_map[n.parent].append(n.index)
        else:
            root_bones.append(n.index)

    for n in skeleton_nodes:
        nd: Dict[str, Any] = {
            "name": n.name,
            "translation": [float(n.trans[0]), float(n.trans[1]), float(n.trans[2])],
            "rotation": rot3_ds_to_gltf_quat(n.rot3),
            "scale": [float(n.scale[0]), float(n.scale[1]), float(n.scale[2])],
        }
        if children_map[n.index]:
            nd["children"] = children_map[n.index]
        gb.nodes.append(nd)

    # 2. Inverse Bind Matrices (en glTF column-major: inv(M_world_row).T)
    ibms = np.zeros((num_bones, 16), dtype=np.float32)
    for i, n in enumerate(skeleton_nodes):
        try:
            inv_row = np.linalg.inv(n.world_mtx)
        except np.linalg.LinAlgError:
            inv_row = np.eye(4, dtype=np.float64)
        # Matriz columna = inv_row.T; glTF espera orden column-major -> flatten de inv_row (row-major de inv_row == col-major de inv_row.T)!
        ibms[i] = inv_row.astype(np.float32).reshape(16)

    ibm_acc = gb.add_accessor(ibms, "MAT4", 5126)
    skin_idx = len(gb.skins)
    gb.skins.append(
        {
            "name": f"{out_path.stem}_skin",
            "inverseBindMatrices": ibm_acc,
            "joints": list(range(num_bones)),
            "skeleton": root_bones[0] if root_bones else 0,
        }
    )

    # 3. Primitivas de malla (todas unidas en un SkinnedMesh sobre el esqueleto común)
    gltf_prims: List[Dict[str, Any]] = []
    all_positions: List[np.ndarray] = []
    for prim, tex_img, unique_mat_name in primitives_with_tex:
        if not prim.indices:
            continue
        mat_idx = gb.add_material(
            prim.material,
            tex_img,
            unique_mat_name,
            force_alpha_blend=force_alpha_blend,
            force_double_sided=force_double_sided,
        )
        pos_arr = np.array(prim.positions, dtype=np.float32)
        nrm_arr = np.array(prim.normals, dtype=np.float32)
        uv_arr = np.array(prim.uvs, dtype=np.float32)
        col_arr = np.array(prim.colors, dtype=np.float32)
        jnt_arr = np.array(prim.joints, dtype=np.uint16)
        wgt_arr = np.array(prim.weights, dtype=np.float32)
        idx_arr = np.array(prim.indices, dtype=np.uint32)
        all_positions.append(pos_arr)

        attrs: Dict[str, int] = {
            "POSITION": gb.add_accessor(pos_arr, "VEC3", 5126, target=34962, with_minmax=True),
            "NORMAL": gb.add_accessor(nrm_arr, "VEC3", 5126, target=34962),
            "TEXCOORD_0": gb.add_accessor(uv_arr, "VEC2", 5126, target=34962),
            "COLOR_0": gb.add_accessor(col_arr, "VEC4", 5126, target=34962),
            "JOINTS_0": gb.add_accessor(jnt_arr, "VEC4", 5123, target=34962),
            "WEIGHTS_0": gb.add_accessor(wgt_arr, "VEC4", 5126, target=34962),
        }
        idx_acc = gb.add_accessor(idx_arr, "SCALAR", 5125, target=34963)
        gltf_prims.append({"attributes": attrs, "indices": idx_acc, "material": mat_idx, "mode": 4})

    mesh_idx = len(gb.meshes)
    gb.meshes.append({"name": out_path.stem, "primitives": gltf_prims})
    mesh_node_idx = len(gb.nodes)
    gb.nodes.append({"name": f"{out_path.stem}_mesh", "mesh": mesh_idx, "skin": skin_idx})

    # Nodo raíz de escena que contiene el esqueleto y la malla
    gb.scene_roots = root_bones + [mesh_node_idx]

    # 4. Animación (keyframes por frame 0..num_frames-1 a `fps`)
    times = np.array([f / fps for f in range(num_frames)], dtype=np.float32)
    time_acc = gb.add_accessor(times, "SCALAR", 5126, with_minmax=True)

    channels: List[Dict[str, Any]] = []
    samplers: List[Dict[str, Any]] = []
    for ni in range(num_bones):
        frames = anim_tracks[ni]
        t_arr = np.array([fr[0] for fr in frames], dtype=np.float32)
        q_arr = np.array([rot3_ds_to_gltf_quat(fr[1]) for fr in frames], dtype=np.float32)
        # Asegurar continuidad de signo en cuaterniones para que SLERP de Three.js nunca haga flip de 360°
        for fi in range(1, len(q_arr)):
            if float(np.dot(q_arr[fi - 1], q_arr[fi])) < 0.0:
                q_arr[fi] = -q_arr[fi]
        s_arr = np.array([fr[2] for fr in frames], dtype=np.float32)

        for path_name, arr, acc_type in (
            ("translation", t_arr, "VEC3"),
            ("rotation", q_arr, "VEC4"),
            ("scale", s_arr, "VEC3"),
        ):
            out_acc = gb.add_accessor(arr, acc_type, 5126)
            samp_idx = len(samplers)
            samplers.append({"input": time_acc, "interpolation": "LINEAR", "output": out_acc})
            channels.append({"sampler": samp_idx, "target": {"node": ni, "path": path_name}})

    gb.animations.append({"name": anim_name, "channels": channels, "samplers": samplers})

    glb_size = gb.write_glb(out_path)
    cat_pos = np.vstack(all_positions) if all_positions else np.zeros((1, 3))
    return {
        "file": out_path.name,
        "bytes": glb_size,
        "bones": num_bones,
        "primitives": len(gltf_prims),
        "frames": num_frames,
        "bboxMin": [round(float(x), 4) for x in cat_pos.min(axis=0)],
        "bboxMax": [round(float(x), 4) for x in cat_pos.max(axis=0)],
    }


# ---------------------------------------------------------------------------
# Evaluación de cámara 3D (cmr_10002000) en espacio mundo por frame
# ---------------------------------------------------------------------------

def evaluate_camera_tracks(
    cmr_model: ParsedModel,
    cmr_tracks: List[List[Tuple[Tuple[float, float, float], np.ndarray, Tuple[float, float, float]]]],
    num_frames: int,
) -> List[Dict[str, Any]]:
    name_to_idx = {n.name: n.index for n in cmr_model.nodes}
    eye_idx = name_to_idx.get("eye", 1)
    roll_idx = name_to_idx.get("roll", 2)
    lookat_idx = name_to_idx.get("lookat", 3)

    keyframes: List[Dict[str, Any]] = []
    for f in range(num_frames):
        world: List[Optional[np.ndarray]] = [None] * len(cmr_model.nodes)

        def get_world(ni: int) -> np.ndarray:
            if world[ni] is not None:
                return world[ni]  # type: ignore[return-value]
            t, r, s = cmr_tracks[ni][f]
            lm = make_row_matrix(t, r, s)
            par = cmr_model.nodes[ni].parent
            if 0 <= par < len(cmr_model.nodes) and par != ni:
                wm = lm @ get_world(par)
            else:
                wm = lm
            world[ni] = wm
            return wm

        w_eye = get_world(eye_idx)
        w_look = get_world(lookat_idx)
        w_roll = get_world(roll_idx)

        eye_pos = [round(float(x), 5) for x in w_eye[3, :3]]
        look_pos = [round(float(x), 5) for x in w_look[3, :3]]
        # El nodo `roll` en rigs de cámara IE2 codifica el roll en su traslación Z/X o rotación Z
        roll_t = cmr_tracks[roll_idx][f][0]
        roll_rot = w_roll[:3, :3]
        roll_angle_rad = math.atan2(float(roll_rot[0, 1]), float(roll_rot[0, 0]))
        keyframes.append(
            {
                "frame": f,
                "eye": eye_pos,
                "lookat": look_pos,
                "rollRad": round(roll_angle_rad, 5),
                "rollTrans": [round(float(x), 5) for x in roll_t],
            }
        )
    return keyframes


# ---------------------------------------------------------------------------
# Transformación de primitivas para acoplar `psf` (cara) al hueso `head`
# ---------------------------------------------------------------------------

def attach_single_node_model_to_bone(
    part: ParsedModel,
    target_bone_idx: int,
    target_bone_world: np.ndarray,
) -> List[MeshPrimitive]:
    """Acopla un modelo de 1 hueso (como psf00001000 cara) al hueso `head` del esqueleto."""
    out: List[MeshPrimitive] = []
    for prim in part.primitives:
        new_p = MeshPrimitive(
            material_name=prim.material_name,
            tex_name=prim.tex_name,
            material=prim.material,
            uvs=list(prim.uvs),
            colors=list(prim.colors),
            indices=list(prim.indices),
        )
        for px, py, pz in prim.positions:
            p4 = np.array([px, py, pz, 1.0], dtype=np.float64) @ target_bone_world
            new_p.positions.append((float(p4[0]), float(p4[1]), float(p4[2])))
        for nx, ny, nz in prim.normals:
            n3 = np.array([nx, ny, nz], dtype=np.float64) @ target_bone_world[:3, :3]
            nlen = float(np.linalg.norm(n3)) or 1.0
            new_p.normals.append((float(n3[0] / nlen), float(n3[1] / nlen), float(n3[2] / nlen)))
        new_p.joints = [(target_bone_idx, 0, 0, 0)] * len(new_p.positions)
        new_p.weights = [(1.0, 0.0, 0.0, 0.0)] * len(new_p.positions)
        out.append(new_p)
    return out


# ---------------------------------------------------------------------------
# Lectura de CTB\0 (cortes) y sincronización SSD\0 (act_100020)
# ---------------------------------------------------------------------------

def parse_ctb_cuts(path: Path) -> List[Dict[str, Any]]:
    data = path.read_bytes()
    _vmaj, _vmin, _fsz, rec_cnt, _str_cnt, rec_bytes, _str_bytes = struct.unpack_from("<HHIHHII", data, 4)
    str_base = 0x20 + rec_bytes
    strs: Dict[int, str] = {}
    pos = str_base
    while pos + 4 <= len(data):
        _sid, _flg, csz = struct.unpack_from("<HBB", data, pos)
        if csz < 4 or pos + csz > len(data):
            break
        strs[pos + 4] = data[pos + 4 : pos + csz].split(b"\x00", 1)[0].decode("ascii", errors="replace")
        pos += csz

    cuts: List[Dict[str, Any]] = []
    pos = 0x20
    for _ in range(rec_cnt):
        _ridx, rsz, opcode, _acnt = struct.unpack_from("<HHHH", data, pos)
        if opcode == 0x03E9 and rsz >= 24:
            so, sf, ef, step = struct.unpack_from("<4I", data, pos + 8)
            cuts.append(
                {
                    "name": strs.get(so, f"@0x{so:X}"),
                    "startFrame": sf / 4096.0,
                    "endFrame": ef / 4096.0,
                    "stepFx32": step / 4096.0,
                }
            )
        pos += rsz
    return cuts


def parse_ssd_cut_sync(path: Path) -> Dict[str, Any]:
    """Extrae de act_100020.ssd.bin la tabla de strings y el emparejamiento de cortes."""
    data = path.read_bytes()
    _vmaj, _vmin, _fsz, rec_cnt, _str_cnt, rec_bytes, _str_bytes = struct.unpack_from("<HHIHHII", data, 4)
    str_base = 0x20 + rec_bytes
    str_list: List[str] = []
    pos = str_base
    while pos + 8 <= len(data):
        _rid, _aidx, csz = struct.unpack_from("<HHI", data, pos)
        if csz < 8 or pos + csz > len(data):
            break
        str_list.append(data[pos + 8 : pos + csz].split(b"\x00", 1)[0].decode("ascii", errors="replace"))
        pos += csz

    # Emparejar los 4 bloques de corte (0x3026 player, 0x302e ball, 0x3038 effect, 0x3048 camera)
    cut_groups: List[Dict[str, Any]] = []
    cur_group: Dict[str, Any] = {}
    pos = 0x20
    for _ in range(rec_cnt):
        _ridx, rsz, op, _ah = struct.unpack_from("<HHHH", data, pos)
        cnt = (rsz - 8) // 4
        args = struct.unpack_from(f"<{cnt}I", data, pos + 8) if cnt else ()
        if op == 0x3026 and len(args) >= 4 and args[3] < len(str_list):
            if cur_group:
                cut_groups.append(cur_group)
            cur_group = {"player": str_list[args[3]]}
        elif op == 0x302E and len(args) >= 3 and args[2] < len(str_list):
            cur_group["ball"] = str_list[args[2]]
        elif op == 0x3038 and len(args) >= 3 and args[2] < len(str_list):
            cur_group["effect"] = str_list[args[2]]
        elif op == 0x3048 and len(args) >= 2 and args[1] < len(str_list):
            cur_group["camera"] = str_list[args[1]]
            cut_groups.append(cur_group)
            cur_group = {}
        pos += rsz
    if cur_group:
        cut_groups.append(cur_group)

    return {
        "sfxBank": str_list[0] if len(str_list) > 0 else None,
        "voiceId": str_list[2] if len(str_list) > 2 else None,
        "cutSync": cut_groups,
    }


# ---------------------------------------------------------------------------
# Pipeline principal
# ---------------------------------------------------------------------------

def main() -> None:
    if not (DUMP_DIR / "axel_blaze_3d" / "axel_high_body_std.nsbmd").exists():
        print("Volcado inicial no encontrado; ejecutando inspect_3d_poc.py...")
        subprocess.run([sys.executable, str(SCRIPT_DIR / "inspect_3d_poc.py")], check=True)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    TEX_OUT_DIR.mkdir(parents=True, exist_ok=True)

    axel_dir = DUMP_DIR / "axel_blaze_3d"
    ft_dir = DUMP_DIR / "fire_tornado_100020"

    # 1. Exportar AXEL BLAZE (cuerpo + equipación Raimon + cabeza + cara + botas + pcm_10002000)
    kit_textures = load_textures_from_nitro(axel_dir / "kit_raimon_home.nsbtx")
    body_model = parse_bmd0(axel_dir / "axel_high_body_std.nsbmd", external_textures=kit_textures)
    head_model = parse_bmd0(axel_dir / "axel_high_head.nsbmd")
    face_model = parse_bmd0(axel_dir / "axel_high_face.nsbmd")
    shoes_model = parse_bmd0(axel_dir / "axel_high_shoes.nsbmd")

    # Localizar hueso `head` en el esqueleto común de 22 huesos
    head_bone_idx = next((n.index for n in body_model.nodes if n.name == "head"), 10)
    head_bone_world = body_model.nodes[head_bone_idx].world_mtx
    attached_face_prims = attach_single_node_model_to_bone(face_model, head_bone_idx, head_bone_world)

    axel_prims: List[Tuple[MeshPrimitive, Optional[Image.Image], str]] = []
    for prim in body_model.primitives:
        tobj = body_model.textures.get(prim.tex_name) if prim.tex_name else None
        axel_prims.append((prim, tobj.image if tobj else None, f"body_{prim.material_name}"))
    for prim in head_model.primitives:
        tobj = head_model.textures.get(prim.tex_name) if prim.tex_name else None
        axel_prims.append((prim, tobj.image if tobj else None, f"head_{prim.material_name}"))
    for prim in attached_face_prims:
        tobj = face_model.textures.get(prim.tex_name) if prim.tex_name else None
        axel_prims.append((prim, tobj.image if tobj else None, f"face_{prim.material_name}"))
    for prim in shoes_model.primitives:
        tobj = shoes_model.textures.get(prim.tex_name) if prim.tex_name else None
        axel_prims.append((prim, tobj.image if tobj else None, f"shoes_{prim.material_name}"))

    pcm_clip, pcm_frames, pcm_tracks = parse_bca0(
        ft_dir / "pcm" / "pcm_10002000_slot02.nsbca",
        body_model.nodes,
    )
    axel_stats = build_skinned_glb(
        OUT_DIR / "axel.glb",
        body_model.nodes,
        axel_prims,
        anim_name=pcm_clip,
        num_frames=pcm_frames,
        anim_tracks=pcm_tracks,
        force_alpha_blend=False,
        force_double_sided=False,
    )
    print("Exportado axel.glb:", axel_stats)

    # 2. Exportar EFECTO TORNADO DE FUEGO (eff_10002001 BMD0 + BCA0) y texturas PNG
    eff_model = parse_bmd0(ft_dir / "eff" / "eff_10002001_slot01.nsbmd")
    eff_clip, eff_frames, eff_tracks = parse_bca0(
        ft_dir / "eff" / "eff_10002001_slot03.nsbca",
        eff_model.nodes,
    )
    # Guardar todas las texturas del efecto en PNG para reemplazo BTP0 en tiempo real
    exported_fx_textures: Dict[str, str] = {}
    for tname, tobj in eff_model.textures.items():
        png_name = f"{tname}.png"
        tobj.image.save(TEX_OUT_DIR / png_name, format="PNG")
        exported_fx_textures[tname] = f"dump/out/textures/{png_name}"

    eff_prims: List[Tuple[MeshPrimitive, Optional[Image.Image], str]] = []
    for prim in eff_model.primitives:
        tobj = eff_model.textures.get(prim.tex_name) if prim.tex_name else None
        eff_prims.append((prim, tobj.image if tobj else None, prim.material_name))

    fx_stats = build_skinned_glb(
        OUT_DIR / "fire_tornado_fx.glb",
        eff_model.nodes,
        eff_prims,
        anim_name=eff_clip,
        num_frames=eff_frames,
        anim_tracks=eff_tracks,
        force_alpha_blend=True,
        force_double_sided=True,
    )
    print("Exportado fire_tornado_fx.glb:", fx_stats)

    # 3. Exportar BALÓN (ball0010.nsbmd + bal_10002001.nsbca)
    ball_model = parse_bmd0(axel_dir / "ball0010.nsbmd")
    # El BCA0 del balón tiene 4 nodos; el nodo 0/1 es la raíz del balón — creamos rig compatible si hace falta
    bal_raw = (ft_dir / "bal" / "bal_10002001_slot02.nsbca").read_bytes()
    jnt0_off = struct.unpack_from("<I", bal_raw, 16)[0]
    bal_clips = parse_res_dict(bal_raw, jnt0_off + 8)
    bal_c = jnt0_off + struct.unpack_from("<I", bal_clips[0][1], 0)[0]
    bal_num_nodes = struct.unpack_from("<H", bal_raw, bal_c + 6)[0]

    ball_nodes = list(ball_model.nodes)
    while len(ball_nodes) < bal_num_nodes:
        idx = len(ball_nodes)
        ball_nodes.append(
            NodeRest(
                index=idx,
                name=f"ball_node_{idx}",
                parent=idx - 1,
                trans=(0.0, 0.0, 0.0),
                rot3=np.eye(3),
                scale=(1.0, 1.0, 1.0),
                local_mtx=np.eye(4),
                world_mtx=np.eye(4),
            )
        )
    # En los rigs de balón IE2 (4 nodos: root -> pos -> rot -> ball), enlazar los vértices al último nodo de la cadena
    # (verificamos qué nodos tienen movimiento en bal_10002001!)
    bal_clip, bal_frames, bal_tracks = parse_bca0(
        ft_dir / "bal" / "bal_10002001_slot02.nsbca",
        ball_nodes,
    )
    # Comprobar qué nodos del balón tienen traslación no nula
    active_ball_nodes = []
    for ni in range(bal_num_nodes):
        ts = np.array([fr[0] for fr in bal_tracks[ni]])
        if float(np.abs(ts).max()) > 1e-4:
            active_ball_nodes.append((ni, ts.min(axis=0).round(2).tolist(), ts.max(axis=0).round(2).tolist()))
    print("Nodos con traslación en bal_10002001:", active_ball_nodes)
    # Reasignar la malla del balón al último nodo de la cadena (recibe toda la jerarquía 0 -> 1 -> 2 -> 3)
    target_ball_bone = bal_num_nodes - 1
    ball_prims: List[Tuple[MeshPrimitive, Optional[Image.Image], str]] = []
    for prim in ball_model.primitives:
        prim.joints = [(target_ball_bone, 0, 0, 0)] * len(prim.positions)
        prim.weights = [(1.0, 0.0, 0.0, 0.0)] * len(prim.positions)
        tobj = ball_model.textures.get(prim.tex_name) if prim.tex_name else None
        ball_prims.append((prim, tobj.image if tobj else None, f"ball_{prim.material_name}"))

    ball_stats = build_skinned_glb(
        OUT_DIR / "ball.glb",
        ball_nodes,
        ball_prims,
        anim_name=bal_clip,
        num_frames=bal_frames,
        anim_tracks=bal_tracks,
        force_alpha_blend=False,
        force_double_sided=False,
    )
    print("Exportado ball.glb:", ball_stats)

    # 4. Evaluar Cámara (cmr_10002000), CTB\0, SSD\0, BMA0 y BTP0 -> fire_tornado_tracks.json
    cmr_model = parse_bmd0(ft_dir / "cmr" / "cmr_10002000_slot00.nsbmd")
    _cmr_clip, cmr_frames, cmr_tracks = parse_bca0(
        ft_dir / "cmr" / "cmr_10002000_slot01.nsbca",
        cmr_model.nodes,
    )
    camera_keyframes = evaluate_camera_tracks(cmr_model, cmr_tracks, cmr_frames)

    pcm_cuts = parse_ctb_cuts(ft_dir / "pcm" / "pcm_10002000_slot01.ctb.bin")
    eff_cuts = parse_ctb_cuts(ft_dir / "eff" / "eff_10002001_slot02.ctb.bin")
    cmr_cuts = parse_ctb_cuts(ft_dir / "cmr" / "cmr_10002000_slot02.ctb.bin")
    bal_cuts = parse_ctb_cuts(ft_dir / "bal" / "bal_10002001_slot01.ctb.bin")
    ssd_info = parse_ssd_cut_sync(ft_dir / "act_100020.ssd.bin")

    # Construir tabla unificada de 4 cortes con el mapeo exacto de frames del balón (58 frames vs 72 frames)
    unified_cuts: List[Dict[str, Any]] = []
    for i in range(len(pcm_cuts)):
        pc = pcm_cuts[i]
        bc = bal_cuts[i] if i < len(bal_cuts) else None
        unified_cuts.append(
            {
                "index": i,
                "label": f"Corte 0{i}",
                "startFrame": int(round(pc["startFrame"])),
                "endFrame": int(round(pc["endFrame"])),
                "stepFx32": pc["stepFx32"],
                "playerCut": pc["name"],
                "effectCut": eff_cuts[i]["name"] if i < len(eff_cuts) else None,
                "cameraCut": cmr_cuts[i]["name"] if i < len(cmr_cuts) else None,
                "ballCut": bc["name"] if bc else None,
                "ballStartFrame": int(round(bc["startFrame"])) if bc else 0,
                "ballEndFrame": int(round(bc["endFrame"])) if bc else 0,
            }
        )

    bma_data = parse_bma0(ft_dir / "eff" / "eff_10002001_slot04.nsbma")
    btp_data = parse_btp0(ft_dir / "eff" / "eff_10002001_slot06.nsbtp")

    billboard_nodes = [n.name for n in eff_model.nodes if n.is_billboard or n.is_billboard_y]
    # Clasificar materiales de fuego (los que usan texturas A3I5/A5I3 o son flipbook de llamas -> aditivo/alfa)
    fx_material_hints: Dict[str, Any] = {}
    for m in eff_model.materials:
        tobj = eff_model.textures.get(m.tex_name) if m.tex_name else None
        fx_material_hints[m.name] = {
            "texture": m.tex_name,
            "texFmt": tobj.fmt if tobj else None,
            "baseAlpha": round(m.alpha, 4),
            "isFlipbook": m.name in btp_data["materials"],
            "blendHint": "additive" if (m.name in btp_data["materials"] or (tobj and tobj.fmt in (1, 6))) else "normal",
        }

    tracks_payload = {
        "meta": {
            "hissatsu": "Tornado de fuego",
            "romCommandId": 143,
            "animBaseId": 100020,
            "fps": FPS_NDS_CUT,
            "totalFrames": pcm_frames,
            "ballTotalFrames": bal_frames,
            "durationSeconds": round(pcm_frames / FPS_NDS_CUT, 3),
            "defaultFovDeg": 40,
            "fovNote": "cmr_10002000 solo anima eye, lookat y roll (no contiene pista de FOV; DS usa ~38-45°).",
        },
        "models": {
            "axel": axel_stats,
            "fireTornadoFx": fx_stats,
            "ball": ball_stats,
        },
        "cuts": unified_cuts,
        "ssdTimeline": ssd_info,
        "camera": camera_keyframes,
        "bma": bma_data,
        "btp": btp_data,
        "effectTextures": exported_fx_textures,
        "billboardNodes": billboard_nodes,
        "fxMaterialHints": fx_material_hints,
    }

    tracks_path = OUT_DIR / "fire_tornado_tracks.json"
    tracks_path.write_text(json.dumps(tracks_payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Exportado {tracks_path} ({tracks_path.stat().st_size} B)")
    print(f"Camera sample f=5:  {camera_keyframes[5]}")
    print(f"Camera sample f=24: {camera_keyframes[24]}")
    print(f"Camera sample f=45: {camera_keyframes[45]}")
    print(f"Camera sample f=64: {camera_keyframes[64]}")


if __name__ == "__main__":
    main()
