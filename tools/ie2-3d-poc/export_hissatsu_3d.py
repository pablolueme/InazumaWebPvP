"""Exportador 3D generalizable, modular y multi-actor para Inazuma Eleven 2 (NDS -> glTF 2.0 + JSON).

Exporta por separado en public/assets/ie2/ (ignorado por .gitignore):
  1. Modelos modulares de jugador (`public/assets/ie2/models3d/player_<romId>_<kit>.glb`):
       - Esqueleto unificado de 22 huesos con hueso #1 normalizado a `char_root`.
       - Malla combinada de cuerpo (`psb[0]`), equipación (`ptb`), cabeza (`psh[faceId*100]`),
         cara (`psf[faceId*100]` acoplada a `head`) y botas (`pss[10]`), SIN animación embebida.
  2. Cinemáticas por técnica (`public/assets/ie2/cutscenes/<animBaseId>/`):
       - `actor_anim.glb`  : esqueleto de 22 huesos (`char_root`) + clip `BCA0` de `pcm.pkb`.
       - `effect_<i>.glb`  : TODAS las capas de efecto `eff.pkb` (`BMD0` + `BCA0`) + `textures/*.png`.
       - `ball.glb`        : balón `ball0010.nsbmd` + animación `bal_pac.pkb` (si existe).
       - `tracks.json`     :
           * Cortes maestros sincronizados `CTB\\0` (rama principal + rama `fail` de ruptura de portero).
           * Pistas multi-actor (`at_s0..2`, `at_b0..1`, `df_s0..3`, `df_b0..1`) del mismo `BCA0`.
           * Keyframes de cámara `cmr.pkb` (`eye`, `lookat`, `rollTrans`).
           * Animaciones `BMA0` (color difuso + opacidad), `BTA0` (`SRT0` UV scroll/scale/rot),
             `BTP0` (flipbook texturas), nodos billboard (`BB` y `BBY`) y flags exactos de `TEX0`/`BMD0`.
  3. Manifiesto maestro (`public/assets/ie2/cutscenes/manifest.json`) con `actorCount`,
     `hasDefender`, `hasKeeperFail`, `romIdOverrides` (incluyendo variantes `...9` y Darren) y `models3d`.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import struct
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

import numpy as np
from PIL import Image

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "tools" / "ie2-extract"))
sys.path.insert(0, str(SCRIPT_DIR))

from lib.pkb import PkbArchive, maybe_decompress_lz10, parse_pac  # noqa: E402
import export_fire_tornado as eft  # noqa: E402

DEFAULT_ROM_DIR = Path(r"C:\Users\pablo\Downloads\allina\root\data_iz")
DEFAULT_PUBLIC_DIR = PROJECT_ROOT / "public"
MODELS3D_DIR = DEFAULT_PUBLIC_DIR / "assets" / "ie2" / "models3d"
CUTSCENES_DIR = DEFAULT_PUBLIC_DIR / "assets" / "ie2" / "cutscenes"

# Técnicas con variantes de color en eff.pkb (Mark dorada vs Darren azul):
#   103000 Mano celestial: variante 0 = [01], variante 1 = [02]
#   103210 Mano mágica   : variante 0 = [01, 10], variante 1 = [02, 11]
VARIANT_GROUP_SUFFIXES: Dict[int, List[List[int]]] = {
    103000: [[1], [2]],
    103210: [[1, 10], [2, 11]],
}

# Overrides explícitos por romId de command.dat:
# - Darren (186/187): variante 1 azul de Mark (103000/103210)
# - Fuego cruzado (298, animBaseId 100750) y Ventisca de fuego (312, animBaseId 100890):
#   en act.pkb apuntan a 3D_0990 (100990) y 3D_0980 (100980) respectivamente.
BASE_ROM_ID_OVERRIDES: Dict[str, Dict[str, Any]] = {
    "187": {"animBaseId": 103000, "effectVariant": 1, "name": "Mano celestial (Bosque)"},
    "186": {"animBaseId": 103210, "effectVariant": 1, "name": "Mano mágica (Bosque)"},
    "298": {"animBaseId": 100990, "name": "Fuego cruzado (variante ROM 3D_0990)"},
    "312": {"animBaseId": 100980, "name": "Ventisca de fuego (variante ROM 3D_0980)"},
}

# Jugadores de los 4 slots por defecto + rivales IA + Gus Martin
DEFAULT_3D_PLAYERS: Sequence[Tuple[int, str]] = (
    # Home (4 slots + banquillos + Gus Martin)
    (1, "home"), (2, "home"), (3, "home"), (4, "home"), (5, "home"), (6, "home"),
    (7, "home"), (8, "home"), (9, "home"), (10, "home"), (11, "home"), (12, "home"),
    (15, "home"), (20, "home"), (24, "home"), (29, "home"), (30, "home"), (133, "home"),
    (157, "home"), (1024, "home"), (1025, "home"), (1382, "home"), (1396, "home"),
    (1405, "home"), (1406, "home"), (1455, "home"), (1460, "home"), (1461, "home"),
    (1464, "home"), (1465, "home"), (1466, "home"), (1471, "home"), (1490, "home"),
    (1514, "home"), (1526, "home"), (1531, "home"), (1541, "home"), (1548, "home"),
    (1567, "home"), (1580, "home"), (1581, "home"), (1582, "home"), (1583, "home"),
    (1584, "home"), (1585, "home"), (1588, "home"),
    # Away (rivales IA balanced y top)
    (20, "away"), (1490, "away"), (1526, "away"), (133, "away"), (1567, "away"),
    (8, "away"), (157, "away"), (1382, "away"), (1541, "away"), (1514, "away"),
    (30, "away"), (1548, "away"), (1583, "away"), (1539, "away"), (1460, "away"),
    (1471, "away"), (1464, "away"), (1465, "away"), (1405, "away"), (1455, "away"),
    (1466, "away"), (1461, "away"), (1396, "away"), (1581, "away"), (1584, "away"),
    (1542, "away"),
)

# Kits 3D de ptb.pkb: Raimon home (101 campo / 102 POR), Away rival (201 campo / 202 POR)
KIT_PTB_IDS = {
    ("home", False): 101,
    ("home", True): 102,
    ("away", False): 201,
    ("away", True): 202,
}

# Directorio temporal privado para helpers de parseo
_TMP_DIR = SCRIPT_DIR / "dump" / "_tmp"


def _tmp_file(name: str, data: bytes) -> Path:
    _TMP_DIR.mkdir(parents=True, exist_ok=True)
    p = _TMP_DIR / name
    p.write_bytes(data)
    return p


def _parse_bmd0_bytes(data: bytes, ext_tex: Optional[Dict[str, eft.DecodedTexture]] = None) -> eft.ParsedModel:
    return eft.parse_bmd0(_tmp_file("_bmd.bin", data), external_textures=ext_tex)


def _decode_btx0_bytes(data: bytes) -> Dict[str, eft.DecodedTexture]:
    num_blocks = struct.unpack_from("<H", data, 14)[0]
    for i in range(num_blocks):
        off = struct.unpack_from("<I", data, 16 + i * 4)[0]
        if data[off : off + 4] == b"TEX0":
            return eft.decode_tex0_block(data, off)
    return {}


def _parse_bca0_bytes(
    data: bytes,
    rest_nodes: List[eft.NodeRest],
) -> Tuple[str, int, List[List[Tuple[Tuple[float, float, float], np.ndarray, Tuple[float, float, float]]]]]:
    return eft.parse_bca0(_tmp_file("_bca.bin", data), rest_nodes)


def _parse_bma0_bytes(data: bytes) -> Dict[str, Any]:
    return eft.parse_bma0(_tmp_file("_bma.bin", data))


def _parse_btp0_bytes(data: bytes) -> Dict[str, Any]:
    return eft.parse_btp0(_tmp_file("_btp.bin", data))


def _parse_ctb_bytes(data: bytes) -> List[Dict[str, Any]]:
    return eft.parse_ctb_cuts(_tmp_file("_ctb.bin", data))


# ---------------------------------------------------------------------------
# Parser BTA0 (SRT0) — Animaciones UV (scaleS, scaleT, rot, transS, transT)
# ---------------------------------------------------------------------------

def _sample_bta_scalar(
    data: bytes,
    clip_off: int,
    info: int,
    val_or_ofs: int,
    num_frames: int,
) -> Any:
    """Devuelve float constante o lista de floats por frame (fx32 o fx16)."""
    is_const = bool(info & 0x20000000)
    if is_const:
        v = struct.unpack("<i", struct.pack("<I", val_or_ofs))[0] / 4096.0
        return round(v, 4)

    is_fx16 = bool(info & 0x10000000)
    step = 1 << ((info >> 30) & 3)
    last_i = info & 0x1FFF
    base = clip_off + val_or_ofs
    stride = 2 if is_fx16 else 4
    data_len = len(data)

    def read_elem(idx: int) -> float:
        off = base + idx * stride
        if off + stride > data_len:
            return 0.0
        if is_fx16:
            return struct.unpack_from("<h", data, off)[0] / 4096.0
        return struct.unpack_from("<i", data, off)[0] / 4096.0

    out: List[float] = []
    for f in range(num_frames):
        if step == 1:
            v = read_elem(f)
        elif f >= last_i:
            v = read_elem((last_i // step) + (f - last_i))
        else:
            q = f // step
            rem = f % step
            v0 = read_elem(q)
            v = v0 if rem == 0 else v0 + (read_elem(q + 1) - v0) * (rem / step)
        out.append(round(v, 4))

    if len(set(out)) <= 1:
        return out[0] if out else 0.0
    return out


def _sample_bta_rot(
    data: bytes,
    clip_off: int,
    info: int,
    val_or_ofs: int,
    num_frames: int,
) -> Any:
    """Decodifica rotación UV SRT0 (pares sin/cos fx12 -> ángulo en radianes)."""
    is_const = bool(info & 0x20000000)
    if is_const:
        s16 = struct.unpack("<h", struct.pack("<H", val_or_ofs & 0xFFFF))[0] / 4096.0
        c16 = struct.unpack("<h", struct.pack("<H", (val_or_ofs >> 16) & 0xFFFF))[0] / 4096.0
        return round(math.atan2(s16, c16), 4)

    step = 1 << ((info >> 30) & 3)
    last_i = info & 0x1FFF
    base = clip_off + val_or_ofs
    data_len = len(data)

    def read_ang(idx: int) -> float:
        off = base + idx * 4
        if off + 4 > data_len:
            return 0.0
        s16, c16 = struct.unpack_from("<hh", data, off)
        return math.atan2(s16 / 4096.0, c16 / 4096.0)

    out: List[float] = []
    for f in range(num_frames):
        if step == 1:
            ang = read_ang(f)
        elif f >= last_i:
            ang = read_ang((last_i // step) + (f - last_i))
        else:
            q = f // step
            rem = f % step
            a0 = read_ang(q)
            if rem == 0:
                ang = a0
            else:
                a1 = read_ang(q + 1)
                diff = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
                ang = a0 + diff * (rem / step)
        out.append(round(ang, 4))

    if len(set(out)) <= 1:
        return out[0] if out else 0.0
    return out


def parse_bta0_bytes(data: bytes) -> Dict[str, Any]:
    """Parsea un bloque BTA0 (SRT0) devolviendo pistas compactas por material."""
    if len(data) < 20 or data[:4] != b"BTA0":
        return {"frames": 0, "materials": {}}
    srt0_off = struct.unpack_from("<I", data, 16)[0]
    clips = eft.parse_res_dict(data, srt0_off + 8)
    if not clips:
        return {"frames": 0, "materials": {}}
    clip_name, ceb = clips[0]
    c = srt0_off + struct.unpack_from("<I", ceb, 0)[0]
    num_frames = struct.unpack_from("<H", data, c + 4)[0]
    mat_dict = eft.parse_res_dict(data, c + 8)

    materials_out: Dict[str, Any] = {}
    for mname, eb in mat_dict:
        if len(eb) < 40:
            continue
        pairs = [struct.unpack_from("<II", eb, i * 8) for i in range(5)]
        scale_s = _sample_bta_scalar(data, c, *pairs[0], num_frames)
        scale_t = _sample_bta_scalar(data, c, *pairs[1], num_frames)
        rot = _sample_bta_rot(data, c, *pairs[2], num_frames)
        trans_s = _sample_bta_scalar(data, c, *pairs[3], num_frames)
        trans_t = _sample_bta_scalar(data, c, *pairs[4], num_frames)

        # Omitir pistas puramente identidad
        if (
            scale_s == 1.0
            and scale_t == 1.0
            and rot == 0.0
            and trans_s == 0.0
            and trans_t == 0.0
        ):
            continue

        entry: Dict[str, Any] = {}
        if scale_s != 1.0:
            entry["scaleS"] = scale_s
        if scale_t != 1.0:
            entry["scaleT"] = scale_t
        if rot != 0.0:
            entry["rot"] = rot
        if trans_s != 0.0:
            entry["transS"] = trans_s
        if trans_t != 0.0:
            entry["transT"] = trans_t
        if entry:
            materials_out[mname] = entry

    return {"clipName": clip_name, "frames": num_frames, "materials": materials_out}


def undo_static_uv_transform(prim: eft.MeshPrimitive) -> None:
    """Devuelve las UVs de una primitiva a coordenadas raw (sin tex_scale/tex_rot/tex_trans estáticos)
    cuando BTA0 controla la matriz UV en runtime (en Nitro G3D, SRT0 reemplaza el SRT estático)."""
    sx, sy = prim.material.tex_scale
    tx, ty = prim.material.tex_trans
    rs, rc = getattr(prim.material, "tex_rot_sc", (0.0, 1.0))
    has_rot = abs(rs) > 1e-6 or abs(rc - 1.0) > 1e-6
    if (
        abs(sx - 1.0) < 1e-5
        and abs(sy - 1.0) < 1e-5
        and abs(tx) < 1e-5
        and abs(ty) < 1e-5
        and not has_rot
    ):
        return
    inv_sx = (1.0 / sx) if abs(sx) > 1e-6 else 1.0
    inv_sy = (1.0 / sy) if abs(sy) > 1e-6 else 1.0
    new_uvs: List[Tuple[float, float]] = []
    for u, v in prim.uvs:
        u1 = u - tx
        v1 = v - ty
        if has_rot:
            u2 = u1 * rc + v1 * rs
            v2 = -u1 * rs + v1 * rc
        else:
            u2, v2 = u1, v1
        new_uvs.append((u2 * inv_sx, v2 * inv_sy))
    prim.uvs = new_uvs


def normalize_character_bone_names(nodes: List[eft.NodeRest]) -> List[eft.NodeRest]:
    """Normaliza el hueso #1 (`psb000000` / `psh*`) a `char_root` para compartir clips entre cualquier jugador."""
    out: List[eft.NodeRest] = []
    for n in nodes:
        new_name = "char_root" if n.index == 1 else n.name
        out.append(
            eft.NodeRest(
                index=n.index,
                name=new_name,
                parent=n.parent,
                trans=n.trans,
                rot3=n.rot3.copy(),
                scale=n.scale,
                local_mtx=n.local_mtx.copy(),
                world_mtx=n.world_mtx.copy(),
                is_billboard=n.is_billboard,
                is_billboard_y=n.is_billboard_y,
            )
        )
    return out


def retarget_primitives_to_skeleton(
    source_model: eft.ParsedModel,
    target_nodes: List[eft.NodeRest],
) -> List[eft.MeshPrimitive]:
    """Retargeta los vértices/normales de un modelo `psh` desde su propio esqueleto al esqueleto destino `target_nodes`.

    Si `source_model.nodes[j].world_mtx == target_nodes[j].world_mtx` la transformación es identidad;
    si difiere (p. ej. cabezas con hueso `head` desplazado o rotado 90° como `faceId=2201`),
    suelda la geometría con precisión al pivote real de cada hueso destino sin deformaciones ni desprendimientos.
    """
    src_nodes = source_model.nodes
    num_src = len(src_nodes)
    num_tgt = len(target_nodes)
    # Precalcular M_bone[j] = inv(src_world[j]) @ tgt_world[j] (convención fila DS)
    bone_xforms: List[np.ndarray] = []
    any_diff = False
    for j in range(min(num_src, num_tgt)):
        sw = src_nodes[j].world_mtx
        tw = target_nodes[j].world_mtx
        if np.allclose(sw, tw, atol=1e-4):
            bone_xforms.append(np.eye(4, dtype=np.float64))
        else:
            any_diff = True
            try:
                inv_sw = np.linalg.inv(sw)
            except np.linalg.LinAlgError:
                inv_sw = np.eye(4, dtype=np.float64)
            bone_xforms.append(inv_sw @ tw)

    if not any_diff:
        return list(source_model.primitives)

    out: List[eft.MeshPrimitive] = []
    for prim in source_model.primitives:
        new_p = eft.MeshPrimitive(
            material_name=prim.material_name,
            tex_name=prim.tex_name,
            material=prim.material,
            uvs=list(prim.uvs),
            colors=list(prim.colors),
            joints=list(prim.joints),
            weights=list(prim.weights),
            indices=list(prim.indices),
        )
        for pos, nrm, j4, w4 in zip(prim.positions, prim.normals, prim.joints, prim.weights):
            m_blend = np.zeros((4, 4), dtype=np.float64)
            w_sum = 0.0
            for ji, wi in zip(j4, w4):
                if wi > 1e-6:
                    xf = bone_xforms[ji] if ji < len(bone_xforms) else np.eye(4, dtype=np.float64)
                    m_blend += wi * xf
                    w_sum += wi
            if w_sum <= 1e-6:
                m_blend = np.eye(4, dtype=np.float64)
            elif abs(w_sum - 1.0) > 1e-5:
                m_blend /= w_sum

            p4 = np.array([pos[0], pos[1], pos[2], 1.0], dtype=np.float64) @ m_blend
            n3 = np.array([nrm[0], nrm[1], nrm[2]], dtype=np.float64) @ m_blend[:3, :3]
            nlen = float(np.linalg.norm(n3))
            if nlen > 1e-6:
                n3 /= nlen
            else:
                n3 = np.array([0.0, 1.0, 0.0], dtype=np.float64)
            new_p.positions.append((float(p4[0]), float(p4[1]), float(p4[2])))
            new_p.normals.append((float(n3[0]), float(n3[1]), float(n3[2])))
        out.append(new_p)
    return out


def classify_body_type_from_head(head_model: eft.ParsedModel) -> int:
    """Clasifica una cabeza `psh` en su tipo de cuerpo canónico IE2:
      0 = std   (`psb[0]`,   waist_y=12.476, head_y=19.386)
      1 = big   (`psb[100]`, waist_y=10.677, head_y=19.874) -> Hillman, Jack, adultos/corpulentos
      2 = small (`psb[200]`, waist_y= 8.702, head_y=14.661) -> Tod, Timmy, bajitos
    """
    if len(head_model.nodes) <= 10:
        return 0
    wy = float(head_model.nodes[2].world_mtx[3, 1])
    hy = float(head_model.nodes[10].world_mtx[3, 1])
    # Distancia euclídea en (waist_y, head_y) a los 3 cuerpos reales de psb.pkb
    refs = (
        (0, 12.476, 19.386),
        (1, 10.677, 19.874),
        (2, 8.702, 14.661),
    )
    best_type = 0
    best_dist = float("inf")
    for btype, rwy, rhy in refs:
        d = math.hypot(wy - rwy, hy - rhy)
        if d < best_dist:
            best_dist = d
            best_type = btype
    # Outlier extremo (p. ej. faceId=2201 con waist_y=16.833): asignar al estándar y retargetar exactamente
    if best_dist > 3.5:
        return 0
    return best_type


def build_static_character_glb(
    out_path: Path,
    skeleton_nodes: List[eft.NodeRest],
    primitives_with_tex: List[Tuple[eft.MeshPrimitive, Optional[Image.Image], str]],
) -> int:
    """Exporta un modelo de personaje modular (22 huesos normalizados + mallas, SIN animación)."""
    gb = eft.GlbBuilder()
    num_bones = len(skeleton_nodes)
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
            "rotation": eft.rot3_ds_to_gltf_quat(n.rot3),
            "scale": [float(n.scale[0]), float(n.scale[1]), float(n.scale[2])],
        }
        if children_map[n.index]:
            nd["children"] = children_map[n.index]
        gb.nodes.append(nd)

    ibms = np.zeros((num_bones, 16), dtype=np.float32)
    for i, n in enumerate(skeleton_nodes):
        try:
            inv_row = np.linalg.inv(n.world_mtx)
        except np.linalg.LinAlgError:
            inv_row = np.eye(4, dtype=np.float64)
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

    gltf_prims: List[Dict[str, Any]] = []
    for prim, tex_img, unique_mat_name in primitives_with_tex:
        if not prim.indices:
            continue
        mat_idx = gb.add_material(prim.material, tex_img, unique_mat_name)
        pos_arr = np.array(prim.positions, dtype=np.float32)
        nrm_arr = np.array(prim.normals, dtype=np.float32)
        uv_arr = np.array(prim.uvs, dtype=np.float32)
        col_arr = np.array(prim.colors, dtype=np.float32)
        jnt_arr = np.array(prim.joints, dtype=np.uint16)
        wgt_arr = np.array(prim.weights, dtype=np.float32)
        idx_arr = np.array(prim.indices, dtype=np.uint32)
        attrs = {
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
    gb.scene_roots = root_bones + [mesh_node_idx]
    return gb.write_glb(out_path)


def build_animation_only_glb(
    out_path: Path,
    skeleton_nodes: List[eft.NodeRest],
    anim_name: str,
    num_frames: int,
    anim_tracks: List[List[Tuple[Tuple[float, float, float], np.ndarray, Tuple[float, float, float]]]],
    fps: float,
) -> int:
    """Exporta un .glb ligero solo con esqueleto de 22 huesos + clip de animación (sin mallas)."""
    gb = eft.GlbBuilder()
    num_bones = len(skeleton_nodes)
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
            "rotation": eft.rot3_ds_to_gltf_quat(n.rot3),
            "scale": [float(n.scale[0]), float(n.scale[1]), float(n.scale[2])],
        }
        if children_map[n.index]:
            nd["children"] = children_map[n.index]
        gb.nodes.append(nd)

    gb.scene_roots = root_bones
    times = np.array([f / fps for f in range(num_frames)], dtype=np.float32)
    time_acc = gb.add_accessor(times, "SCALAR", 5126, with_minmax=True)

    channels: List[Dict[str, Any]] = []
    samplers: List[Dict[str, Any]] = []
    for ni in range(num_bones):
        frames = anim_tracks[ni]
        t_arr = np.array([fr[0] for fr in frames], dtype=np.float32)
        q_arr = np.array([eft.rot3_ds_to_gltf_quat(fr[1]) for fr in frames], dtype=np.float32)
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
    return gb.write_glb(out_path)


def export_player_models(
    rom_dir: Path,
    players_by_id: Dict[int, Dict[str, Any]],
    targets: Sequence[Tuple[int, str]],
    skip_existing: bool = False,
) -> Tuple[List[str], List[eft.NodeRest]]:
    """Exporta los modelos modulares de jugador y devuelve (claves exportadas, esqueleto base 22 huesos)."""
    MODELS3D_DIR.mkdir(parents=True, exist_ok=True)
    psb = PkbArchive(rom_dir / "model/char/psb.pkh", rom_dir / "model/char/psb.pkb")
    psh = PkbArchive(rom_dir / "model/char/psh.pkh", rom_dir / "model/char/psh.pkb")
    psf = PkbArchive(rom_dir / "model/char/psf.pkh", rom_dir / "model/char/psf.pkb")
    pss = PkbArchive(rom_dir / "model/char/pss.pkh", rom_dir / "model/char/pss.pkb")
    ptb = PkbArchive(rom_dir / "model/char/ptb.pkh", rom_dir / "model/char/ptb.pkb")

    body_dec = maybe_decompress_lz10(psb.read_by_id(0))
    shoes_dec = maybe_decompress_lz10(pss.read_by_id(10))
    shoes_model = _parse_bmd0_bytes(shoes_dec)

    body_by_kit: Dict[int, eft.ParsedModel] = {}
    for ptb_id in set(KIT_PTB_IDS.values()):
        raw_ptb = ptb.read_by_id(ptb_id)
        texs = _decode_btx0_bytes(maybe_decompress_lz10(raw_ptb)) if raw_ptb else {}
        body_by_kit[ptb_id] = _parse_bmd0_bytes(body_dec, ext_tex=texs)

    base_nodes = normalize_character_bone_names(body_by_kit[101].nodes)
    head_bone_idx = next((n.index for n in base_nodes if n.name == "head"), 10)
    head_bone_world = base_nodes[head_bone_idx].world_mtx

    exported_keys: List[str] = []
    seen = set()
    for rom_id, kit in targets:
        key = f"{rom_id}_{kit}"
        if key in seen:
            continue
        seen.add(key)
        out_file = MODELS3D_DIR / f"player_{key}.glb"
        if skip_existing and out_file.exists():
            exported_keys.append(key)
            continue
        p = players_by_id.get(rom_id)
        if not p:
            continue
        face_id = p["assets"]["faceId"]
        raw_head = psh.read_by_id(face_id * 100)
        raw_face = psf.read_by_id(face_id * 100)
        if not raw_head or not raw_face:
            continue

        is_gk = p["role"] == "POR"
        ptb_id = KIT_PTB_IDS.get((kit, is_gk), 101)
        body_model = body_by_kit[ptb_id]
        head_model = _parse_bmd0_bytes(maybe_decompress_lz10(raw_head))
        face_model = _parse_bmd0_bytes(maybe_decompress_lz10(raw_face))
        retargeted_head = retarget_primitives_to_skeleton(head_model, base_nodes)
        attached_face = eft.attach_single_node_model_to_bone(face_model, head_bone_idx, head_bone_world)

        prims: List[Tuple[eft.MeshPrimitive, Optional[Image.Image], str]] = []
        for pr in body_model.primitives:
            tobj = body_model.textures.get(pr.tex_name) if pr.tex_name else None
            prims.append((pr, tobj.image if tobj else None, f"body_{pr.material_name}"))
        for pr in retargeted_head:
            tobj = head_model.textures.get(pr.tex_name) if pr.tex_name else None
            prims.append((pr, tobj.image if tobj else None, f"head_{pr.material_name}"))
        for pr in attached_face:
            tobj = face_model.textures.get(pr.tex_name) if pr.tex_name else None
            prims.append((pr, tobj.image if tobj else None, f"face_{pr.material_name}"))
        for pr in shoes_model.primitives:
            tobj = shoes_model.textures.get(pr.tex_name) if pr.tex_name else None
            prims.append((pr, tobj.image if tobj else None, f"shoes_{pr.material_name}"))

        build_static_character_glb(out_file, base_nodes, prims)
        exported_keys.append(key)

    return exported_keys, base_nodes


# ---------------------------------------------------------------------------
# Utilidades de cortes CTB\0 (multi-actor + rama éxito/fallo de portero)
# ---------------------------------------------------------------------------

_CUT_NAME_RE = re.compile(r"^(\d+)_([a-z0-9_]+?)(?:_(\d))?$")


def _split_cmr_branches(
    cmr_cuts_all: List[Dict[str, Any]],
) -> Tuple[List[Dict[str, Any]], Optional[List[Dict[str, Any]]]]:
    """Separa los cortes de cámara en:
      - rama principal (`00_cm`, `01_cm`, ...)
      - rama de fallo/ruptura (`fail`), combinando cortes compartidos previos + cortes `XX_cm_1`.
    """
    main_cuts: List[Dict[str, Any]] = []
    fail_only_cuts: List[Dict[str, Any]] = []
    for c in cmr_cuts_all:
        name: str = c["name"]
        parts = name.split("_")
        if len(parts) == 2 and parts[0].isdigit():
            main_cuts.append(c)
        elif len(parts) == 3 and parts[0].isdigit() and parts[2] == "1":
            fail_only_cuts.append(c)

    if not main_cuts:
        return cmr_cuts_all, None

    if not fail_only_cuts:
        return main_cuts, None

    # Construir rama fail: todos los cortes principales anteriores al primer XX_cm_1 + los XX_cm_1
    first_fail_num = min(int(c["name"].split("_")[0]) for c in fail_only_cuts)
    fail_by_num = {int(c["name"].split("_")[0]): c for c in fail_only_cuts}

    fail_branch: List[Dict[str, Any]] = []
    for mc in main_cuts:
        num = int(mc["name"].split("_")[0])
        if num < first_fail_num:
            fail_branch.append(mc)
    for num in sorted(fail_by_num.keys()):
        fail_branch.append(fail_by_num[num])

    return main_cuts, fail_branch


def _find_role_cut(
    cuts: List[Dict[str, Any]],
    cut_num: str,
    role_names: Sequence[str],
    branch_suffix: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Busca un corte en CTB por prefijo numérico + rol, respetando sufijo de rama `_1` si existe."""
    if branch_suffix:
        for role in role_names:
            target = f"{cut_num}_{role}_{branch_suffix}"
            for c in cuts:
                if c["name"] == target:
                    return c
    for role in role_names:
        target = f"{cut_num}_{role}"
        for c in cuts:
            if c["name"] == target:
                return c
    return None


def _discover_actor_slots(pcm_cuts: List[Dict[str, Any]], h_type: str) -> List[Dict[str, Any]]:
    """Descubre todos los slots de actor reales presentes en el CTB\0 de `pcm.pkb`.
    Descarta slots fantasma cuya duración máxima en toda la cinemática sea <= 1 frame
    (como `00_at_b2` en Triángulo letal).
    """
    max_span_by_role: Dict[str, int] = {}
    for c in pcm_cuts:
        m = _CUT_NAME_RE.match(c["name"])
        if not m:
            continue
        role = m.group(2)
        if not (role.startswith("at_") or role.startswith("df_")):
            continue
        span = int(round(c["endFrame"])) - int(round(c["startFrame"]))
        prev = max_span_by_role.get(role, -1)
        if span > prev:
            max_span_by_role[role] = span

    # Filtrar slots reales (span >= 2 en algún corte; si todos son <=1, conservar todos)
    active_roles = [r for r, sp in max_span_by_role.items() if sp >= 2]
    if not active_roles:
        active_roles = list(max_span_by_role.keys())

    # Caso especial: cortes con nombre personalizado sin prefijo numérico (ej. Trampolín relámpago: w00_jmp1_s0)
    if not active_roles:
        custom_roles = set()
        for c in pcm_cuts:
            name = c["name"]
            if "_" in name:
                tail = name.rsplit("_", 1)[1]
                if tail.startswith("s") or tail.startswith("b"):
                    custom_roles.add(tail)
        if custom_roles:
            return [
                {"slot": r, "side": "ally", "roleIndex": idx}
                for idx, r in enumerate(sorted(custom_roles))
            ]

    # En PARADA y BLOQUEO el lanzador/aliados son `df_*` y el rival `at_*`;
    # en TIRO y REGATE el lanzador/aliados son `at_*` y el rival `df_*`.
    ally_prefix = "df_" if h_type in ("PARADA", "BLOQUEO") else "at_"

    def slot_sort_key(r: str) -> Tuple[int, int, int, str]:
        is_opp = 0 if r.startswith(ally_prefix) else 1
        # s0, s1, s2 antes que b0, b1, b2
        kind_ord = 0 if "_s" in r else 1
        idx_num = int(r[-1]) if r[-1].isdigit() else 9
        return (is_opp, kind_ord, idx_num, r)

    sorted_roles = sorted(active_roles, key=slot_sort_key)
    ally_counter = 0
    opp_counter = 0
    actors: List[Dict[str, Any]] = []
    for r in sorted_roles:
        if r.startswith(ally_prefix):
            actors.append({"slot": r, "side": "ally", "roleIndex": ally_counter})
            ally_counter += 1
        else:
            actors.append({"slot": r, "side": "opponent", "roleIndex": opp_counter})
            opp_counter += 1

    # Caso especial: algunos bloqueos/tiros raros tienen solo un prefijo distinto al esperado
    if ally_counter == 0 and actors:
        actors[0]["side"] = "ally"
        actors[0]["roleIndex"] = 0

    return actors


def _build_timeline_for_cuts(
    cmr_branch_cuts: List[Dict[str, Any]],
    pcm_cuts: List[Dict[str, Any]],
    bal_cuts: List[Dict[str, Any]],
    effects_meta: List[Dict[str, Any]],
    actors_spec: List[Dict[str, Any]],
    has_ball: bool,
    camera_keyframes: Optional[List[Dict[str, Any]]] = None,
    base_fps: float = 15.0,
) -> Tuple[List[Dict[str, Any]], int]:
    timeline: List[Dict[str, Any]] = []
    master_cursor = 0
    primary_slot = next((a["slot"] for a in actors_spec if a["side"] == "ally" and a["roleIndex"] == 0), None)
    opp_slot = next((a["slot"] for a in actors_spec if a["side"] == "opponent" and a["roleIndex"] == 0), None)

    for idx, c_cut in enumerate(cmr_branch_cuts):
        raw_cut_name: str = c_cut["name"]
        parts = raw_cut_name.split("_")
        is_numeric_cut = parts[0].isdigit()
        cut_num = parts[0] if is_numeric_cut else raw_cut_name
        branch_suf = parts[2] if (is_numeric_cut and len(parts) >= 3) else None

        cam_start = int(round(c_cut["startFrame"]))
        cam_end = int(round(c_cut["endFrame"]))
        # Evitar frame 0 degenerado donde eye == lookat == (0,0,0) (ej. 102140 corte 00)
        if (
            camera_keyframes
            and cam_start == 0
            and cam_end > 0
            and len(camera_keyframes) > 1
        ):
            ck0 = camera_keyframes[0]
            if math.dist(ck0["eye"], ck0["lookat"]) < 1e-3:
                cam_start = 1
        dur = max(1, cam_end - cam_start + 1)
        cut_step = c_cut.get("stepFx32", 0.25) or 0.25
        cut_fps = round(max(10.0, min(60.0, cut_step * 60.0)), 2)

        actor_ranges: Dict[str, List[int]] = {}
        for a in actors_spec:
            slot = a["slot"]
            if is_numeric_cut:
                ac = _find_role_cut(pcm_cuts, cut_num, (slot,), branch_suffix=branch_suf)
            else:
                target_name = f"{raw_cut_name}_{slot}"
                ac = next((c for c in pcm_cuts if c["name"] == target_name), None)
            if ac is not None:
                s_f = int(round(ac["startFrame"]))
                e_f = int(round(ac["endFrame"]))
                actor_ranges[slot] = [s_f, e_f]

        # Retrocompatibilidad: actorRange / opponentRange
        primary_range = actor_ranges.get(primary_slot) if primary_slot else None
        if primary_range is None:
            primary_range = [cam_start, cam_end]
        opponent_range = actor_ranges.get(opp_slot) if opp_slot else None

        if is_numeric_cut:
            b_cut = _find_role_cut(bal_cuts, cut_num, ("bl", "bl_0"), branch_suffix=branch_suf) if has_ball else None
        else:
            b_cut = next((c for c in bal_cuts if c["name"] == raw_cut_name or c["name"] == f"{raw_cut_name}_bl"), None) if has_ball else None

        eff_ranges: List[Optional[List[int]]] = []
        for em in effects_meta:
            if is_numeric_cut:
                # Algunos efectos (100010, 101000) nombran sus cortes `00_cm` en vez de `00_ef`
                ec = _find_role_cut(em["cuts"], cut_num, ("ef", "cm"), branch_suffix=branch_suf)
            else:
                ec = next((c for c in em["cuts"] if c["name"] == raw_cut_name), None)
            if ec is not None:
                eff_ranges.append([int(round(ec["startFrame"])), int(round(ec["endFrame"]))])
            else:
                eff_ranges.append(None)

        cut_entry: Dict[str, Any] = {
            "index": idx,
            "cutNum": cut_num,
            "branch": branch_suf or "main",
            "masterStart": master_cursor,
            "masterEnd": master_cursor + dur - 1,
            "camRange": [cam_start, cam_end],
            "actorRange": primary_range,
            "opponentRange": opponent_range,
            "actorRanges": actor_ranges,
            "ballRange": [int(round(b_cut["startFrame"])), int(round(b_cut["endFrame"]))] if b_cut else None,
            "effectRanges": eff_ranges,
        }
        if abs(cut_fps - base_fps) > 0.1:
            cut_entry["fps"] = cut_fps
        timeline.append(cut_entry)
        master_cursor += dur

    return timeline, master_cursor


def _wrap_mode_str(rep: bool, flip: bool) -> str:
    if not rep:
        return "clamp"
    return "mirrored" if flip else "repeat"


def _side_str(cull_front: bool, cull_back: bool) -> str:
    if not cull_front and not cull_back:
        return "double"
    if cull_front and not cull_back:
        return "back"
    if cull_back and not cull_front:
        return "front"
    return "double"


def export_hissatsu_cutscene(
    cmd_entry: Dict[str, Any],
    base_nodes: List[eft.NodeRest],
    ball_model: eft.ParsedModel,
    pcm: PkbArchive,
    eff: PkbArchive,
    cmr: PkbArchive,
    bal: PkbArchive,
    eff_entries_by_anim: Dict[int, List[int]],
) -> Optional[Dict[str, Any]]:
    anim_id: Optional[int] = cmd_entry.get("animBaseId")
    if not anim_id:
        return None
    h_type: str = cmd_entry["type"]

    raw_pcm = pcm.read_by_id(anim_id * 100)
    raw_cmr = cmr.read_by_id(anim_id * 100)
    if not raw_pcm or not raw_cmr:
        return None

    pcm_subs = parse_pac(maybe_decompress_lz10(raw_pcm))
    cmr_subs = parse_pac(maybe_decompress_lz10(raw_cmr))
    pcm_ctb_raw = next((s for s in pcm_subs if s[:4] == b"CTB\x00"), None)
    pcm_bca_raw = next((s for s in pcm_subs if s[:4] == b"BCA0"), None)
    cmr_bmd_raw = next((s for s in cmr_subs if s[:4] == b"BMD0"), None)
    cmr_bca_raw = next((s for s in cmr_subs if s[:4] == b"BCA0"), None)
    cmr_ctb_raw = next((s for s in cmr_subs if s[:4] == b"CTB\x00"), None)
    if not (pcm_ctb_raw and pcm_bca_raw and cmr_bmd_raw and cmr_bca_raw and cmr_ctb_raw):
        return None

    out_dir = CUTSCENES_DIR / str(anim_id)
    tex_dir = out_dir / "textures"
    tex_dir.mkdir(parents=True, exist_ok=True)

    cmr_cuts_all = _parse_ctb_bytes(cmr_ctb_raw)
    cmr_main_cuts, cmr_fail_cuts = _split_cmr_branches(cmr_cuts_all)
    if not cmr_main_cuts:
        return None

    # FPS exacto desde stepFx32 (0.25 -> 15 fps, 0.30 -> 18 fps, 0.50 -> 30 fps)
    step_fx = cmr_main_cuts[0].get("stepFx32", 0.25) or 0.25
    fps = round(max(10.0, min(60.0, step_fx * 60.0)), 2)

    # 1. Animación de personajes (esqueleto 22 huesos normalizado + BCA0 completo)
    pcm_cuts = _parse_ctb_bytes(pcm_ctb_raw)
    pcm_clip, pcm_frames, pcm_tracks = _parse_bca0_bytes(pcm_bca_raw, base_nodes)
    build_animation_only_glb(out_dir / "actor_anim.glb", base_nodes, pcm_clip, pcm_frames, pcm_tracks, fps)

    actors_spec = _discover_actor_slots(pcm_cuts, h_type)
    ally_count = sum(1 for a in actors_spec if a["side"] == "ally")
    has_defender = any(a["side"] == "opponent" for a in actors_spec)

    # 2. Keyframes de cámara
    cmr_model = _parse_bmd0_bytes(cmr_bmd_raw)
    _cmr_clip, cmr_frames, cmr_tracks = _parse_bca0_bytes(cmr_bca_raw, cmr_model.nodes)
    camera_keyframes = eft.evaluate_camera_tracks(cmr_model, cmr_tracks, cmr_frames)

    # 3. Balón (bal_pac.pkb)
    raw_bal = bal.read_by_id(anim_id * 100) or bal.read_by_id(anim_id * 100 + 1)
    bal_cuts: List[Dict[str, Any]] = []
    bal_frames = 0
    has_ball = False
    if raw_bal:
        bal_subs = parse_pac(maybe_decompress_lz10(raw_bal))
        bal_ctb_raw = next((s for s in bal_subs if s[:4] == b"CTB\x00"), None)
        bal_bca_raw = next((s for s in bal_subs if s[:4] == b"BCA0"), None)
        if bal_ctb_raw and bal_bca_raw:
            bal_cuts = _parse_ctb_bytes(bal_ctb_raw)
            jnt0_off = struct.unpack_from("<I", bal_bca_raw, 16)[0]
            bal_clips = eft.parse_res_dict(bal_bca_raw, jnt0_off + 8)
            bal_c = jnt0_off + struct.unpack_from("<I", bal_clips[0][1], 0)[0]
            bal_num_nodes = struct.unpack_from("<H", bal_bca_raw, bal_c + 6)[0]
            ball_nodes = list(ball_model.nodes)
            while len(ball_nodes) < bal_num_nodes:
                idx = len(ball_nodes)
                ball_nodes.append(
                    eft.NodeRest(idx, f"ball_node_{idx}", idx - 1, (0.0, 0.0, 0.0), np.eye(3), (1.0, 1.0, 1.0), np.eye(4), np.eye(4))
                )
            bal_clip, bal_frames, bal_tracks = _parse_bca0_bytes(bal_bca_raw, ball_nodes)
            target_b = bal_num_nodes - 1
            b_prims: List[Tuple[eft.MeshPrimitive, Optional[Image.Image], str]] = []
            for pr in ball_model.primitives:
                new_p = eft.MeshPrimitive(
                    material_name=pr.material_name,
                    tex_name=pr.tex_name,
                    material=pr.material,
                    positions=list(pr.positions),
                    normals=list(pr.normals),
                    uvs=list(pr.uvs),
                    colors=list(pr.colors),
                    joints=[(target_b, 0, 0, 0)] * len(pr.positions),
                    weights=[(1.0, 0.0, 0.0, 0.0)] * len(pr.positions),
                    indices=list(pr.indices),
                )
                tobj = ball_model.textures.get(pr.tex_name) if pr.tex_name else None
                b_prims.append((new_p, tobj.image if tobj else None, f"ball_{pr.material_name}"))
            eft.build_skinned_glb(out_dir / "ball.glb", ball_nodes, b_prims, bal_clip, bal_frames, bal_tracks, fps=fps)
            has_ball = True

    # 4. TODAS las capas de efecto (`eff.pkb`) sin límite arbitrario
    eff_eids = eff_entries_by_anim.get(anim_id, [])
    variant_groups_spec = VARIANT_GROUP_SUFFIXES.get(anim_id)
    is_variant_mode = variant_groups_spec is not None

    effects_meta: List[Dict[str, Any]] = []
    exported_textures: Dict[str, str] = {}
    suffix_to_eff_idx: Dict[int, int] = {}

    for eid in eff_eids:
        raw_e = eff.read_by_id(eid)
        if not raw_e:
            continue
        esubs = parse_pac(maybe_decompress_lz10(raw_e))
        ebmd = next((s for s in esubs if s[:4] == b"BMD0"), None)
        ebca = next((s for s in esubs if s[:4] == b"BCA0"), None)
        ectb = next((s for s in esubs if s[:4] == b"CTB\x00"), None)
        ebma = next((s for s in esubs if s[:4] == b"BMA0"), None)
        ebta = next((s for s in esubs if s[:4] == b"BTA0"), None)
        ebtp = next((s for s in esubs if s[:4] == b"BTP0"), None)
        if not (ebmd and ebca):
            continue

        e_idx = len(effects_meta)
        suffix_to_eff_idx[eid % 100] = e_idx

        emodel = _parse_bmd0_bytes(ebmd)
        eclip, eframes, etracks = _parse_bca0_bytes(ebca, emodel.nodes)
        ectb_cuts = _parse_ctb_bytes(ectb) if ectb else []
        bma_data = _parse_bma0_bytes(ebma) if ebma else {"materials": {}}
        bta_data = parse_bta0_bytes(ebta) if ebta else {"materials": {}}
        btp_data = _parse_btp0_bytes(ebtp) if ebtp else {"materials": {}}

        bta_mat_names: Set[str] = set(bta_data.get("materials", {}).keys())
        btp_mat_names: Set[str] = set(btp_data.get("materials", {}).keys())

        # Exportar texturas solo si se usan en BTP0 (flipbooks externos), ahorrando disco y tiempo
        if btp_mat_names:
            for tname, tobj in emodel.textures.items():
                if "@" in tname:
                    continue
                png_key = f"e{e_idx}_{tname}"
                png_name = f"{png_key}.png"
                tobj.image.save(tex_dir / png_name, format="PNG")
                exported_textures[png_key] = f"textures/{png_name}"
                if tname not in exported_textures:
                    exported_textures[tname] = f"textures/{png_name}"

        e_prims: List[Tuple[eft.MeshPrimitive, Optional[Image.Image], str]] = []
        for pr in emodel.primitives:
            if pr.material_name in bta_mat_names:
                undo_static_uv_transform(pr)
            tobj = emodel.get_material_texture(pr.material)
            e_prims.append((pr, tobj.image if tobj else None, pr.material_name))

        glb_name = f"effect_{e_idx}.glb"
        eft.build_skinned_glb(
            out_dir / glb_name,
            emodel.nodes,
            e_prims,
            eclip,
            eframes,
            etracks,
            force_alpha_blend=False,
            force_double_sided=False,
            fps=fps,
        )

        # Metadatos fieles a Nitro 3D por material (sin forzar additive sobre A3I5/A5I3)
        fx_hints: Dict[str, Any] = {}
        bma_mats = bma_data.get("materials", {})
        for m in emodel.materials:
            tobj = emodel.get_material_texture(m)
            has_partial_alpha = False
            has_binary_alpha = False
            if tobj is not None:
                alpha_ch = np.array(tobj.image.getchannel("A"))
                if alpha_ch.min() < 255:
                    if np.any((alpha_ch > 0) & (alpha_ch < 255)):
                        has_partial_alpha = True
                    else:
                        has_binary_alpha = True

            bma_entry = bma_mats.get(m.name)
            bma_has_trans = False
            if bma_entry and bma_entry.get("alpha"):
                if min(bma_entry["alpha"]) < 0.99:
                    bma_has_trans = True

            if has_partial_alpha or m.alpha < 0.99 or bma_has_trans:
                alpha_mode = "blend"
            elif has_binary_alpha:
                alpha_mode = "mask"
            else:
                alpha_mode = "opaque"

            # En NDS, A3I5/A5I3 usan blending alfa normal; reservamos aditivo para sprites de fuego BTP0
            blend_hint = "additive" if (m.name in btp_mat_names) else "normal"
            fx_hints[m.name] = {
                "blendHint": blend_hint,
                "alphaMode": alpha_mode,
                "side": _side_str(m.cull_front, m.cull_back),
                "wrapS": _wrap_mode_str(m.repeat_s, m.flip_s),
                "wrapT": _wrap_mode_str(m.repeat_t, m.flip_t),
            }

        effects_meta.append(
            {
                "index": e_idx,
                "entryId": eid,
                "file": glb_name,
                "totalFrames": eframes,
                "cuts": ectb_cuts,
                "bma": bma_data,
                "bta": bta_data,
                "btp": btp_data,
                "billboardNodes": [n.name for n in emodel.nodes if n.is_billboard],
                "billboardYNodes": [n.name for n in emodel.nodes if n.is_billboard_y],
                "fxMaterialHints": fx_hints,
            }
        )

    # Resolver índices de grupo de variantes (ej. Mano mágica: [[0, 2], [1, 3]])
    variant_groups: Optional[List[List[int]]] = None
    if variant_groups_spec:
        variant_groups = []
        for grp in variant_groups_spec:
            idxs = [suffix_to_eff_idx[s] for s in grp if s in suffix_to_eff_idx]
            if idxs:
                variant_groups.append(idxs)

    # 5. Línea de tiempo principal + rama fail de portero (si existe)
    timeline_main, master_main = _build_timeline_for_cuts(
        cmr_main_cuts, pcm_cuts, bal_cuts, effects_meta, actors_spec, has_ball, camera_keyframes, fps
    )
    branches: Dict[str, Any] = {}
    has_keeper_fail = False
    if cmr_fail_cuts:
        timeline_fail, master_fail = _build_timeline_for_cuts(
            cmr_fail_cuts, pcm_cuts, bal_cuts, effects_meta, actors_spec, has_ball, camera_keyframes, fps
        )
        if timeline_fail:
            branches["fail"] = {
                "masterFrames": master_fail,
                "timeline": timeline_fail,
            }
            if h_type == "PARADA":
                has_keeper_fail = True

    for em in effects_meta:
        em.pop("cuts", None)

    tracks_json = {
        "meta": {
            "hissatsu": cmd_entry["name"],
            "romCommandId": cmd_entry["romId"],
            "animBaseId": anim_id,
            "type": h_type,
            "fps": fps,
            "masterFrames": master_main,
            "actorTotalFrames": pcm_frames,
            "ballTotalFrames": bal_frames,
            "defaultFovDeg": 40,
            "isVariantMode": is_variant_mode,
            "variantGroups": variant_groups,
            "actorCount": ally_count,
            "hasDefender": has_defender,
            "hasKeeperFail": has_keeper_fail,
        },
        "assets": {
            "actorAnim": "actor_anim.glb",
            "ball": "ball.glb" if has_ball else None,
        },
        "actors": actors_spec,
        "timeline": timeline_main,
        "branches": branches if branches else None,
        "camera": camera_keyframes,
        "effects": effects_meta,
        "effectTextures": exported_textures if exported_textures else None,
    }
    (out_dir / "tracks.json").write_text(
        json.dumps(tracks_json, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
    )

    return {
        "animBaseId": anim_id,
        "romId": cmd_entry["romId"],
        "name": cmd_entry["name"],
        "type": h_type,
        "fps": fps,
        "masterFrames": master_main,
        "effectCount": len(effects_meta),
        "isVariantMode": is_variant_mode,
        "hasBall": has_ball,
        "actorCount": ally_count,
        "hasDefender": has_defender,
        "hasOpponentTrack": has_defender,
        "hasKeeperFail": has_keeper_fail,
    }


def export_normal_duel_cutscene_10001(
    base_nodes: List[eft.NodeRest],
    ball_model: eft.ParsedModel,
    pcm: PkbArchive,
    eff: PkbArchive,
    cmr: PkbArchive,
    bal: PkbArchive,
) -> Optional[Dict[str, Any]]:
    """Exporta la cinemática corta de duelo 1v1 normal de la ROM (ID 10001: Regate/Robo Izq/Der).
    4 ramas exactas de 23-31 frames (~0.9-1.2s a 1.5x):
      - main          : Regate Izquierda (gana atacante)  -> c1vs1_l0_c0
      - dribble_right : Regate Derecha   (gana atacante)  -> c1vs1_r0_c0
      - steal_left    : Robo Izquierda   (gana defensor)  -> c1vs1_l1_c0
      - steal_right   : Robo Derecha     (gana defensor)  -> c1vs1_r1_c0
    """
    anim_id = 10001
    raw_pcm = pcm.read_by_id(anim_id * 100)
    raw_cmr = cmr.read_by_id(anim_id * 100)
    if not raw_pcm or not raw_cmr:
        return None

    pcm_subs = parse_pac(maybe_decompress_lz10(raw_pcm))
    cmr_subs = parse_pac(maybe_decompress_lz10(raw_cmr))
    pcm_ctb_raw = next((s for s in pcm_subs if s[:4] == b"CTB\x00"), None)
    pcm_bca_raw = next((s for s in pcm_subs if s[:4] == b"BCA0"), None)
    cmr_bmd_raw = next((s for s in cmr_subs if s[:4] == b"BMD0"), None)
    cmr_bca_raw = next((s for s in cmr_subs if s[:4] == b"BCA0"), None)
    cmr_ctb_raw = next((s for s in cmr_subs if s[:4] == b"CTB\x00"), None)
    if not (pcm_ctb_raw and pcm_bca_raw and cmr_bmd_raw and cmr_bca_raw and cmr_ctb_raw):
        return None

    out_dir = CUTSCENES_DIR / str(anim_id)
    tex_dir = out_dir / "textures"
    tex_dir.mkdir(parents=True, exist_ok=True)

    cmr_cuts = {c["name"]: c for c in _parse_ctb_bytes(cmr_ctb_raw)}
    pcm_cuts = {c["name"]: c for c in _parse_ctb_bytes(pcm_ctb_raw)}
    step_fx = next(iter(cmr_cuts.values())).get("stepFx32", 0.25) or 0.25
    fps = round(max(10.0, min(60.0, step_fx * 60.0)), 2)

    pcm_clip, pcm_frames, pcm_tracks = _parse_bca0_bytes(pcm_bca_raw, base_nodes)
    build_animation_only_glb(out_dir / "actor_anim.glb", base_nodes, pcm_clip, pcm_frames, pcm_tracks, fps)

    cmr_model = _parse_bmd0_bytes(cmr_bmd_raw)
    _cmr_clip, cmr_frames, cmr_tracks = _parse_bca0_bytes(cmr_bca_raw, cmr_model.nodes)
    camera_keyframes = eft.evaluate_camera_tracks(cmr_model, cmr_tracks, cmr_frames)

    # Balón
    bal_cuts: Dict[str, Dict[str, Any]] = {}
    bal_frames = 0
    has_ball = False
    raw_bal = bal.read_by_id(anim_id * 100)
    if raw_bal:
        bal_subs = parse_pac(maybe_decompress_lz10(raw_bal))
        bal_ctb_raw = next((s for s in bal_subs if s[:4] == b"CTB\x00"), None)
        bal_bca_raw = next((s for s in bal_subs if s[:4] == b"BCA0"), None)
        if bal_ctb_raw and bal_bca_raw:
            bal_cuts = {c["name"]: c for c in _parse_ctb_bytes(bal_ctb_raw)}
            jnt0_off = struct.unpack_from("<I", bal_bca_raw, 16)[0]
            bal_clips = eft.parse_res_dict(bal_bca_raw, jnt0_off + 8)
            bal_c = jnt0_off + struct.unpack_from("<I", bal_clips[0][1], 0)[0]
            bal_num_nodes = struct.unpack_from("<H", bal_bca_raw, bal_c + 6)[0]
            ball_nodes = list(ball_model.nodes)
            while len(ball_nodes) < bal_num_nodes:
                idx = len(ball_nodes)
                ball_nodes.append(
                    eft.NodeRest(idx, f"ball_node_{idx}", idx - 1, (0.0, 0.0, 0.0), np.eye(3), (1.0, 1.0, 1.0), np.eye(4), np.eye(4))
                )
            bal_clip, bal_frames, bal_tracks = _parse_bca0_bytes(bal_bca_raw, ball_nodes)
            target_b = bal_num_nodes - 1
            b_prims: List[Tuple[eft.MeshPrimitive, Optional[Image.Image], str]] = []
            for pr in ball_model.primitives:
                new_p = eft.MeshPrimitive(
                    material_name=pr.material_name,
                    tex_name=pr.tex_name,
                    material=pr.material,
                    positions=list(pr.positions),
                    normals=list(pr.normals),
                    uvs=list(pr.uvs),
                    colors=list(pr.colors),
                    joints=[(target_b, 0, 0, 0)] * len(pr.positions),
                    weights=[(1.0, 0.0, 0.0, 0.0)] * len(pr.positions),
                    indices=list(pr.indices),
                )
                tobj = ball_model.textures.get(pr.tex_name) if pr.tex_name else None
                b_prims.append((new_p, tobj.image if tobj else None, f"ball_{pr.material_name}"))
            eft.build_skinned_glb(out_dir / "ball.glb", ball_nodes, b_prims, bal_clip, bal_frames, bal_tracks, fps=fps)
            has_ball = True

    # Efecto 1000101
    effects_meta: List[Dict[str, Any]] = []
    eff_cuts_map: Dict[str, Dict[str, Any]] = {}
    exported_textures: Dict[str, str] = {}
    raw_e = eff.read_by_id(anim_id * 100 + 1)
    if raw_e:
        esubs = parse_pac(maybe_decompress_lz10(raw_e))
        ebmd = next((s for s in esubs if s[:4] == b"BMD0"), None)
        ebca = next((s for s in esubs if s[:4] == b"BCA0"), None)
        ectb = next((s for s in esubs if s[:4] == b"CTB\x00"), None)
        ebma = next((s for s in esubs if s[:4] == b"BMA0"), None)
        ebta = next((s for s in esubs if s[:4] == b"BTA0"), None)
        ebtp = next((s for s in esubs if s[:4] == b"BTP0"), None)
        if ebmd and ebca:
            emodel = _parse_bmd0_bytes(ebmd)
            eclip, eframes, etracks = _parse_bca0_bytes(ebca, emodel.nodes)
            if ectb:
                eff_cuts_map = {c["name"]: c for c in _parse_ctb_bytes(ectb)}
            bma_data = _parse_bma0_bytes(ebma) if ebma else {"materials": {}}
            bta_data = parse_bta0_bytes(ebta) if ebta else {"materials": {}}
            btp_data = _parse_btp0_bytes(ebtp) if ebtp else {"materials": {}}
            bta_mat_names = set(bta_data.get("materials", {}).keys())
            btp_mat_names = set(btp_data.get("materials", {}).keys())
            if btp_mat_names:
                for tname, tobj in emodel.textures.items():
                    if "@" in tname:
                        continue
                    png_key = f"e0_{tname}"
                    tobj.image.save(tex_dir / f"{png_key}.png", format="PNG")
                    exported_textures[png_key] = f"textures/{png_key}.png"
                    exported_textures.setdefault(tname, f"textures/{png_key}.png")
            e_prims: List[Tuple[eft.MeshPrimitive, Optional[Image.Image], str]] = []
            for pr in emodel.primitives:
                if pr.material_name in bta_mat_names:
                    undo_static_uv_transform(pr)
                tobj = emodel.get_material_texture(pr.material)
                e_prims.append((pr, tobj.image if tobj else None, pr.material_name))
            eft.build_skinned_glb(
                out_dir / "effect_0.glb",
                emodel.nodes,
                e_prims,
                eclip,
                eframes,
                etracks,
                force_alpha_blend=False,
                force_double_sided=False,
                fps=fps,
            )
            fx_hints: Dict[str, Any] = {}
            bma_mats = bma_data.get("materials", {})
            for m in emodel.materials:
                tobj = emodel.get_material_texture(m)
                has_partial_alpha = False
                has_binary_alpha = False
                if tobj is not None:
                    alpha_ch = np.array(tobj.image.getchannel("A"))
                    if alpha_ch.min() < 255:
                        if np.any((alpha_ch > 0) & (alpha_ch < 255)):
                            has_partial_alpha = True
                        else:
                            has_binary_alpha = True
                bma_entry = bma_mats.get(m.name)
                bma_has_trans = bool(bma_entry and bma_entry.get("alpha") and min(bma_entry["alpha"]) < 0.99)
                alpha_mode = "blend" if (has_partial_alpha or m.alpha < 0.99 or bma_has_trans) else ("mask" if has_binary_alpha else "opaque")
                fx_hints[m.name] = {
                    "blendHint": "additive" if (m.name in btp_mat_names) else "normal",
                    "alphaMode": alpha_mode,
                    "side": _side_str(m.cull_front, m.cull_back),
                    "wrapS": _wrap_mode_str(m.repeat_s, m.flip_s),
                    "wrapT": _wrap_mode_str(m.repeat_t, m.flip_t),
                }
            effects_meta.append(
                {
                    "index": 0,
                    "entryId": anim_id * 100 + 1,
                    "file": "effect_0.glb",
                    "totalFrames": eframes,
                    "bma": bma_data,
                    "bta": bta_data,
                    "btp": btp_data,
                    "billboardNodes": [n.name for n in emodel.nodes if n.is_billboard],
                    "billboardYNodes": [n.name for n in emodel.nodes if n.is_billboard_y],
                    "fxMaterialHints": fx_hints,
                }
            )

    actors_spec = [
        {"slot": "at_s0", "side": "ally", "roleIndex": 0},
        {"slot": "df_s0", "side": "opponent", "roleIndex": 0},
    ]

    def _make_branch(cmr_key: str, at_key: str, df_key: str, bl_key: str) -> Optional[Tuple[List[Dict[str, Any]], int]]:
        cc = cmr_cuts.get(cmr_key)
        ac = pcm_cuts.get(at_key)
        dc = pcm_cuts.get(df_key)
        if not (cc and ac and dc):
            return None
        cs, ce = int(round(cc["startFrame"])), int(round(cc["endFrame"]))
        dur = max(1, ce - cs + 1)
        ar = [int(round(ac["startFrame"])), int(round(ac["endFrame"]))]
        dr = [int(round(dc["startFrame"])), int(round(dc["endFrame"]))]
        bc = bal_cuts.get(bl_key)
        br = [int(round(bc["startFrame"])), int(round(bc["endFrame"]))] if (has_ball and bc) else None
        ec = eff_cuts_map.get(cmr_key)
        er = [[int(round(ec["startFrame"])), int(round(ec["endFrame"]))]] if (effects_meta and ec) else ([None] if effects_meta else [])
        cut_obj = {
            "index": 0,
            "cutNum": "00",
            "branch": cmr_key,
            "masterStart": 0,
            "masterEnd": dur - 1,
            "camRange": [cs, ce],
            "actorRange": ar,
            "opponentRange": dr,
            "actorRanges": {"at_s0": ar, "df_s0": dr},
            "ballRange": br,
            "effectRanges": er,
        }
        return [cut_obj], dur

    main_res = _make_branch("c1vs1_l0_c0", "at0_l0", "df0_r1", "bl0_l0")
    if not main_res:
        return None
    timeline_main, master_main = main_res

    branches: Dict[str, Any] = {}
    for bname, keys in (
        ("dribble_right", ("c1vs1_r0_c0", "at0_r0", "df0_l1", "bl0_r0")),
        ("steal_left", ("c1vs1_l1_c0", "at0_l1", "df0_r0", "bl0_l1")),
        ("steal_right", ("c1vs1_r1_c0", "at0_r1", "df0_l0", "bl0_r1")),
    ):
        bres = _make_branch(*keys)
        if bres:
            branches[bname] = {"masterFrames": bres[1], "timeline": bres[0]}

    tracks_json = {
        "meta": {
            "hissatsu": "Duelo Normal 1v1",
            "romCommandId": 0,
            "animBaseId": anim_id,
            "type": "REGATE",
            "isNormalDuel": True,
            "fps": fps,
            "masterFrames": master_main,
            "actorTotalFrames": pcm_frames,
            "ballTotalFrames": bal_frames,
            "defaultFovDeg": 40,
            "isVariantMode": False,
            "variantGroups": None,
            "actorCount": 1,
            "hasDefender": True,
            "hasKeeperFail": False,
        },
        "assets": {
            "actorAnim": "actor_anim.glb",
            "ball": "ball.glb" if has_ball else None,
        },
        "actors": actors_spec,
        "timeline": timeline_main,
        "branches": branches if branches else None,
        "camera": camera_keyframes,
        "effects": effects_meta,
        "effectTextures": exported_textures if exported_textures else None,
    }
    (out_dir / "tracks.json").write_text(
        json.dumps(tracks_json, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
    )

    return {
        "animBaseId": anim_id,
        "romId": 0,
        "name": "Duelo Normal 1v1",
        "type": "NORMAL_DUEL",
        "isNormalDuel": True,
        "fps": fps,
        "masterFrames": master_main,
        "effectCount": len(effects_meta),
        "isVariantMode": False,
        "hasBall": has_ball,
        "actorCount": 1,
        "hasDefender": True,
        "hasOpponentTrack": True,
        "hasKeeperFail": False,
        "branches": ["main", *sorted(branches.keys())],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Exportador 3D modular multi-actor de IE2")
    parser.add_argument("--rom-dir", type=Path, default=DEFAULT_ROM_DIR)
    parser.add_argument(
        "--only",
        type=str,
        default="",
        help="Lista separada por comas de animBaseId a exportar (vacío = TODAS las de command.dat)",
    )
    parser.add_argument(
        "--skip-models",
        action="store_true",
        help="No regenerar player_*.glb si ya existen en public/assets/ie2/models3d/",
    )
    parser.add_argument(
        "--normal-duels-only",
        action="store_true",
        help="Exportar únicamente el clip 3D de duelos normales 1v1 (10001) y actualizar manifest.json",
    )
    args = parser.parse_args()
    rom_dir: Path = args.rom_dir

    players_json = json.loads((DEFAULT_PUBLIC_DIR / "data/players.json").read_text(encoding="utf-8"))
    players_by_id = {p["romId"]: p for p in players_json["players"]}
    hissatsu_json = json.loads((DEFAULT_PUBLIC_DIR / "data/hissatsu.json").read_text(encoding="utf-8"))
    all_hissatsu: List[Dict[str, Any]] = hissatsu_json["hissatsu"]

    print("[1/2] Modelos 3D modulares de jugadores...")
    exported_players, base_nodes = export_player_models(
        rom_dir, players_by_id, DEFAULT_3D_PLAYERS, skip_existing=args.skip_models
    )
    print(f"  [OK] {len(exported_players)} modelos modulares listos en {MODELS3D_DIR}")

    print("[2/2] Exportando cinemáticas 3D...")
    pcm = PkbArchive(rom_dir / "model/char/pcm.pkh", rom_dir / "model/char/pcm.pkb")
    eff = PkbArchive(rom_dir / "effect3d/sp/eff.pkh", rom_dir / "effect3d/sp/eff.pkb")
    cmr = PkbArchive(rom_dir / "model/pac/cmr.pkh", rom_dir / "model/pac/cmr.pkb")
    bal = PkbArchive(rom_dir / "model/pac/bal_pac.pkh", rom_dir / "model/pac/bal_pac.pkb")
    ball_model = _parse_bmd0_bytes(maybe_decompress_lz10((rom_dir / "model/obj/ball0010.nsbmd_").read_bytes()))

    eff_entries_by_anim: Dict[int, List[int]] = {}
    for e in eff.entries:
        eff_entries_by_anim.setdefault(e.entry_id // 100, []).append(e.entry_id)

    # Deduplicar por animBaseId manteniendo primera entrada de command.dat
    unique_by_anim: Dict[int, Dict[str, Any]] = {}
    for h in all_hissatsu:
        aid = h.get("animBaseId")
        if aid and aid not in unique_by_anim:
            unique_by_anim[aid] = h

    only_filter: Optional[Set[int]] = None
    if args.only.strip():
        only_filter = {int(x.strip()) for x in args.only.split(",") if x.strip()}

    manifest_path = CUTSCENES_DIR / "manifest.json"
    existing_manifest: Dict[str, Any] = {}
    if (only_filter or args.normal_duels_only) and manifest_path.exists():
        try:
            existing_manifest = json.loads(manifest_path.read_text(encoding="utf-8")).get("cutscenes", {})
        except Exception:
            existing_manifest = {}

    cutscenes_manifest: Dict[str, Any] = dict(existing_manifest)
    failed: List[Tuple[int, int, str, str, str]] = []
    suspicious: List[Tuple[int, str, str]] = []

    target_aids = [] if args.normal_duels_only else (sorted(only_filter) if only_filter else sorted(unique_by_anim.keys()))
    exported_now = 0
    for aid in target_aids:
        h = unique_by_anim.get(aid)
        if not h:
            continue
        # Saltar variantes secundarias `...9` (se mapean vía romIdOverrides al base `aid // 10 * 10`)
        if aid % 10 == 9 and pcm.read_by_id(aid * 100) is None:
            continue
        # Saltar Darren 103470 / 103480 (mapeados en BASE_ROM_ID_OVERRIDES)
        if str(h["romId"]) in BASE_ROM_ID_OVERRIDES:
            continue
        try:
            res = export_hissatsu_cutscene(
                h, base_nodes, ball_model, pcm, eff, cmr, bal, eff_entries_by_anim
            )
            if res:
                cutscenes_manifest[str(aid)] = res
                exported_now += 1
                if res["effectCount"] == 0:
                    suspicious.append((aid, h["name"], "0 capas de efecto en eff.pkb"))
                if res["masterFrames"] < 10:
                    suspicious.append((aid, h["name"], f"duración muy corta ({res['masterFrames']}f)"))
                if h["type"] == "PARADA" and not res["hasKeeperFail"]:
                    suspicious.append((aid, h["name"], "PARADA sin rama _1 de ruptura/fallo"))
            else:
                failed.append((aid, h["romId"], h["name"], h["type"], "sin pcm/cmr en ROM"))
        except Exception as exc:
            failed.append((aid, h["romId"], h["name"], h["type"], str(exc)))

    # Exportar animación corta 3D de duelo 1v1 normal (10001: Regate/Robo Izq/Der)
    normal_duel_map: Dict[str, Any] = {}
    if args.normal_duels_only or not only_filter or 10001 in only_filter:
        nd_res = export_normal_duel_cutscene_10001(base_nodes, ball_model, pcm, eff, cmr, bal)
        if nd_res:
            cutscenes_manifest["10001"] = nd_res
            normal_duel_map = {
                "dribbleLeft": {"animBaseId": 10001, "branch": "main"},
                "dribbleRight": {"animBaseId": 10001, "branch": "dribble_right"},
                "stealLeft": {"animBaseId": 10001, "branch": "steal_left"},
                "stealRight": {"animBaseId": 10001, "branch": "steal_right"},
            }
            print("  [OK] Duelo normal 1v1 (10001) exportado con 4 ramas (dribble/steal L/R)")

    # Construir romIdOverrides combinando Darren + todas las entradas `...9` cuyo base exista
    rom_overrides: Dict[str, Dict[str, Any]] = dict(BASE_ROM_ID_OVERRIDES)
    for h in all_hissatsu:
        aid = h.get("animBaseId")
        if not aid:
            continue
        if aid % 10 == 9:
            base_aid = (aid // 10) * 10
            if str(base_aid) in cutscenes_manifest:
                rom_overrides[str(h["romId"])] = {
                    "animBaseId": base_aid,
                    "name": f"{h['name']} (variante cadena/bloqueo)",
                }

    # Calcular estadísticas del manifiesto
    by_type: Dict[str, int] = {}
    gk_fail_count = 0
    multi_actor_count = 0
    for entry in cutscenes_manifest.values():
        by_type[entry["type"]] = by_type.get(entry["type"], 0) + 1
        if entry.get("hasKeeperFail"):
            gk_fail_count += 1
        if entry.get("actorCount", 1) >= 2:
            multi_actor_count += 1

    manifest_payload = {
        "meta": {
            "cutscenesCount": len(cutscenes_manifest),
            "hissatsuCount": sum(1 for e in cutscenes_manifest.values() if not e.get("isNormalDuel")),
            "models3dCount": len(exported_players),
            "keeperFailCount": gk_fail_count,
            "multiActorCount": multi_actor_count,
            "byType": by_type,
            "note": "Modelos de jugador desacoplados en /assets/ie2/models3d/player_<romId>_<kit>.glb",
        },
        "cutscenes": cutscenes_manifest,
        "normalDuels": normal_duel_map if normal_duel_map else None,
        "romIdOverrides": rom_overrides,
        "models3d": sorted(exported_players),
    }
    manifest_path.write_text(json.dumps(manifest_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    # Limpiar temporales
    if _TMP_DIR.exists():
        for tmp in _TMP_DIR.glob("*"):
            tmp.unlink(missing_ok=True)
        try:
            _TMP_DIR.rmdir()
        except OSError:
            pass

    print(
        f"  [OK] Exportadas en esta pasada: {exported_now} | Total en manifest: {len(cutscenes_manifest)} "
        f"({by_type}) | POR con rama fail: {gk_fail_count} | Multi-actor (>=2): {multi_actor_count}"
    )
    if failed:
        print(f"  [MISSING/FAIL] ({len(failed)}):")
        for item in failed:
            print(f"    - {item}")
    if suspicious:
        print(f"  [SUSPICIOUS] ({len(suspicious)}):")
        for item in suspicious[:25]:
            print(f"    - {item}")


if __name__ == "__main__":
    main()
