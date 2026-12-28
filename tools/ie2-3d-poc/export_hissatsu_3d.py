"""Exportador 3D generalizable y modular para Inazuma Eleven 2 (NDS -> glTF 2.0 + JSON).

NO toca nada de src/. Exporta por separado (en public/assets/ie2/, ignorado por .gitignore):
  1. Modelos modulares de jugador (`public/assets/ie2/models3d/player_<romId>_<kit>.glb`):
       - Esqueleto unificado de 22 huesos con hueso #1 normalizado a `char_root`.
       - Malla combinada de cuerpo (`psb[0]`), equipación (`ptb`), cabeza (`psh[faceId*100]`),
         cara (`psf[faceId*100]` acoplada a `head`) y botas (`pss[10]`), SIN animación embebida.
  2. Cinemáticas por técnica (`public/assets/ie2/cutscenes/<animBaseId>/`):
       - `actor_anim.glb`  : esqueleto de 22 huesos (`char_root`) + clip `BCA0` de `pcm.pkb`.
       - `effect_<i>.glb`  : capas de efecto `eff.pkb` (`BMD0` + `BCA0`) + `textures/*.png`.
       - `ball.glb`        : balón `ball0010.nsbmd` + animación `bal_pac.pkb` (si existe).
       - `tracks.json`     : cortes sincronizados `CTB\\0` (cámara, actor principal, rival opcional,
                             balón y efectos), keyframes de cámara `cmr.pkb`, `BMA0`, `BTP0` y billboards.
  3. Manifiesto maestro (`public/assets/ie2/cutscenes/manifest.json`) para lookup instantáneo sin 404.
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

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

# Técnicas con variantes de color (ej. Mark dorada vs Darren azul en eff1 vs eff2)
VARIANT_ONLY_ANIM_IDS = {103000, 103210}

# Overrides de variantes de romId en command.dat (Darren usa eff2 de Mark!)
ROM_ID_OVERRIDES: Dict[str, Dict[str, Any]] = {
    "187": {"animBaseId": 103000, "effectVariant": 1, "name": "Mano celestial (Bosque)"},
    "186": {"animBaseId": 103210, "effectVariant": 1, "name": "Mano mágica (Bosque)"},
}

# Lote amplio de técnicas individuales (1 jugador) presentes en las 4 plantillas y rivales IA
DEFAULT_SOLO_BATCH_CMDS: Sequence[int] = (
    # TIRO (17)
    143,  # Tornado de fuego (100020)
    141,  # Remate dragón (100050)
    152,  # Tiro giratorio (100120)
    153,  # Tiro del cometa (100130)
    203,  # Sabiduría divina (100330)
    217,  # Tornado oscuro (100420)
    261,  # Ventisca eterna (100430)
    262,  # Tormenta de fuego (100440)
    263,  # Remate tsunami (100450)
    266,  # Arco iris luminoso (100480)
    267,  # Astro remate (100490)
    306,  # Cañón de meteoritos (100500)
    276,  # Aullido de lobo (100610)
    277,  # Pingüino emp. n.º1 (100620)
    308,  # Llamarada atómica (100830)
    296,  # Remate guiverno (100870)
    309,  # Balón iceberg (100970)
    # PARADA (12)
    162,  # Mano celestial (103000 - dorada Mark + variante 1 azul Darren)
    163,  # Escudo de fuerza (103010)
    164,  # Despeje de fuego (103020)
    165,  # Campo de fuerza (103030)
    172,  # Escudo de fuerza total (103110)
    182,  # Mano mágica (103210 - Mark + variante 1 Darren)
    401,  # Manos infinitas (103230)
    407,  # Colmillo de pantera (103290)
    419,  # Agujero de gusano (103410)
    420,  # Muro dimensional (103420)
    422,  # Superpuño invencible (103440)
    424,  # Bloque de hielo (103460)
    # BLOQUEO (11)
    120,  # El muro (102000)
    122,  # Barrido defensivo (102010)
    127,  # Ciclón (102060)
    133,  # Corte giratorio (102120)
    362,  # Paisaje helado (102230)
    363,  # Defensa múltiple (102240)
    366,  # Torre inexpugnable (102270)
    372,  # Corte volcánico (102330)
    383,  # Aplanadora (102450)
    387,  # Campo torbellino (102490)
    389,  # Rompehielos (102510)
    # REGATE (11)
    101,  # Regate múltiple (101000)
    102,  # Entrada huracán (101010)
    104,  # Espejismo de balón (101030)
    105,  # Acelerón (101040)
    107,  # Corte flamígero (101060)
    210,  # Hora celestial (101190)
    323,  # Avance flamígero (101260)
    325,  # Regate aurora (101280)
    337,  # Teleportación (101400)
    338,  # Lluvia de meteoros (101410)
    339,  # Cruz del Sur (101420)
)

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


def _parse_bmd0_bytes(data: bytes, ext_tex: Optional[Dict[str, eft.DecodedTexture]] = None) -> eft.ParsedModel:
    """Wrapper en memoria sobre parse_bmd0 usando archivo temporal mínimo no necesario: reescribe lectura directa."""
    # Reutilizamos parse_bmd0 escribiendo a un BytesIO-like? parse_bmd0 lee Path.read_bytes() -> use helper temp path
    tmp = SCRIPT_DIR / "dump" / "_tmp_parse.bin"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    tmp.write_bytes(data)
    return eft.parse_bmd0(tmp, external_textures=ext_tex)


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
    tmp = SCRIPT_DIR / "dump" / "_tmp_anim.bin"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    tmp.write_bytes(data)
    return eft.parse_bca0(tmp, rest_nodes)


def _parse_bma0_bytes(data: bytes) -> Dict[str, Any]:
    tmp = SCRIPT_DIR / "dump" / "_tmp_bma.bin"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    tmp.write_bytes(data)
    return eft.parse_bma0(tmp)


def _parse_btp0_bytes(data: bytes) -> Dict[str, Any]:
    tmp = SCRIPT_DIR / "dump" / "_tmp_btp.bin"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    tmp.write_bytes(data)
    return eft.parse_btp0(tmp)


def _parse_ctb_bytes(data: bytes) -> List[Dict[str, Any]]:
    tmp = SCRIPT_DIR / "dump" / "_tmp_ctb.bin"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    tmp.write_bytes(data)
    return eft.parse_ctb_cuts(tmp)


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

    kit_cache: Dict[int, Dict[str, eft.DecodedTexture]] = {}
    body_by_kit: Dict[int, eft.ParsedModel] = {}
    for ptb_id in set(KIT_PTB_IDS.values()):
        raw_ptb = ptb.read_by_id(ptb_id)
        texs = _decode_btx0_bytes(maybe_decompress_lz10(raw_ptb)) if raw_ptb else {}
        kit_cache[ptb_id] = texs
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
        attached_face = eft.attach_single_node_model_to_bone(face_model, head_bone_idx, head_bone_world)

        prims: List[Tuple[eft.MeshPrimitive, Optional[Image.Image], str]] = []
        for pr in body_model.primitives:
            tobj = body_model.textures.get(pr.tex_name) if pr.tex_name else None
            prims.append((pr, tobj.image if tobj else None, f"body_{pr.material_name}"))
        for pr in head_model.primitives:
            tobj = head_model.textures.get(pr.tex_name) if pr.tex_name else None
            prims.append((pr, tobj.image if tobj else None, f"head_{pr.material_name}"))
        for pr in attached_face:
            tobj = face_model.textures.get(pr.tex_name) if pr.tex_name else None
            prims.append((pr, tobj.image if tobj else None, f"face_{pr.material_name}"))
        for pr in shoes_model.primitives:
            tobj = shoes_model.textures.get(pr.tex_name) if pr.tex_name else None
            prims.append((pr, tobj.image if tobj else None, f"shoes_{pr.material_name}"))

        out_file = MODELS3D_DIR / f"player_{key}.glb"
        build_static_character_glb(out_file, base_nodes, prims)
        exported_keys.append(key)

    return exported_keys, base_nodes


def _pick_main_cuts(cuts: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Filtra los cortes principales (`00_cm`, `01_cm`, ... sin sufijo de rama `_1` / `_2`)."""
    main: List[Dict[str, Any]] = []
    for c in cuts:
        name: str = c["name"]
        parts = name.split("_")
        # Ej: '00_cm', '01_cm' -> 2 partes; '03_cm_1' -> 3 partes (rama fail)
        if len(parts) == 2 and parts[0].isdigit():
            main.append(c)
    return main if main else cuts


def _find_cut_by_prefix(cuts: List[Dict[str, Any]], cut_num: str, role_suffixes: Sequence[str]) -> Optional[Dict[str, Any]]:
    for suf in role_suffixes:
        target = f"{cut_num}_{suf}"
        for c in cuts:
            if c["name"] == target:
                return c
    # fallback: mismo prefijo numérico sin rama `_1`
    for c in cuts:
        if c["name"].startswith(f"{cut_num}_") and not c["name"].endswith("_1"):
            return c
    return None


def export_solo_hissatsu(
    rom_dir: Path,
    cmd_entry: Dict[str, Any],
    base_nodes: List[eft.NodeRest],
    ball_model: eft.ParsedModel,
    pcm: PkbArchive,
    eff: PkbArchive,
    cmr: PkbArchive,
    bal: PkbArchive,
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
    cmr_main_cuts = _pick_main_cuts(cmr_cuts_all)
    if not cmr_main_cuts:
        return None

    # FPS exacto de la técnica desde stepFx32 (0.25 -> 15 fps, 0.3 -> 18 fps, 0.5 -> 30 fps)
    step_fx = cmr_main_cuts[0].get("stepFx32", 0.25) or 0.25
    fps = round(max(10.0, min(60.0, step_fx * 60.0)), 2)

    # 1. Exportar animación de personaje (solo esqueleto 22 huesos + clip BCA0)
    pcm_cuts = _parse_ctb_bytes(pcm_ctb_raw)
    pcm_clip, pcm_frames, pcm_tracks = _parse_bca0_bytes(pcm_bca_raw, base_nodes)
    build_animation_only_glb(out_dir / "actor_anim.glb", base_nodes, pcm_clip, pcm_frames, pcm_tracks, fps)

    # 2. Evaluar keyframes de cámara
    cmr_model = _parse_bmd0_bytes(cmr_bmd_raw)
    _cmr_clip, cmr_frames, cmr_tracks = _parse_bca0_bytes(cmr_bca_raw, cmr_model.nodes)
    camera_keyframes = eft.evaluate_camera_tracks(cmr_model, cmr_tracks, cmr_frames)

    # 3. Exportar balón (si bal_pac existe)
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

    # 4. Exportar capas/variantes de efecto (`eff.pkb`)
    eff_eids = [e.entry_id for e in eff.entries if e.entry_id // 100 == anim_id]
    is_variant_mode = anim_id in VARIANT_ONLY_ANIM_IDS
    # En modo variante (Mano celestial / Mano mágica), solo exportamos las variantes principales (..01 y ..02)
    if is_variant_mode:
        eff_eids = [eid for eid in eff_eids if (eid % 100) in (1, 2)]
    else:
        # En modo capas simultáneas, evitar duplicar demasiadas capas secundarias (máx 3 capas)
        eff_eids = eff_eids[:3]

    effects_meta: List[Dict[str, Any]] = []
    exported_textures: Dict[str, str] = {}

    for e_idx, eid in enumerate(eff_eids):
        raw_e = eff.read_by_id(eid)
        if not raw_e:
            continue
        esubs = parse_pac(maybe_decompress_lz10(raw_e))
        ebmd = next((s for s in esubs if s[:4] == b"BMD0"), None)
        ebca = next((s for s in esubs if s[:4] == b"BCA0"), None)
        ectb = next((s for s in esubs if s[:4] == b"CTB\x00"), None)
        ebma = next((s for s in esubs if s[:4] == b"BMA0"), None)
        ebtp = next((s for s in esubs if s[:4] == b"BTP0"), None)
        if not (ebmd and ebca):
            continue

        emodel = _parse_bmd0_bytes(ebmd)
        eclip, eframes, etracks = _parse_bca0_bytes(ebca, emodel.nodes)
        ectb_cuts = _parse_ctb_bytes(ectb) if ectb else []
        bma_data = _parse_bma0_bytes(ebma) if ebma else {"materials": {}}
        btp_data = _parse_btp0_bytes(ebtp) if ebtp else {"materials": {}}

        for tname, tobj in emodel.textures.items():
            png_key = f"e{e_idx}_{tname}"
            png_name = f"{png_key}.png"
            tobj.image.save(tex_dir / png_name, format="PNG")
            exported_textures[png_key] = f"textures/{png_name}"
            # También indexar por tname directo para BTP0
            if tname not in exported_textures:
                exported_textures[tname] = f"textures/{png_name}"

        e_prims: List[Tuple[eft.MeshPrimitive, Optional[Image.Image], str]] = []
        for pr in emodel.primitives:
            tobj = emodel.textures.get(pr.tex_name) if pr.tex_name else None
            e_prims.append((pr, tobj.image if tobj else None, pr.material_name))

        glb_name = f"effect_{e_idx}.glb"
        eft.build_skinned_glb(
            out_dir / glb_name,
            emodel.nodes,
            e_prims,
            eclip,
            eframes,
            etracks,
            force_alpha_blend=True,
            force_double_sided=True,
            fps=fps,
        )

        fx_hints: Dict[str, Any] = {}
        for m in emodel.materials:
            tobj = emodel.textures.get(m.tex_name) if m.tex_name else None
            fx_hints[m.name] = {
                "blendHint": "additive"
                if (m.name in btp_data.get("materials", {}) or (tobj and tobj.fmt in (1, 6)))
                else "normal"
            }

        effects_meta.append(
            {
                "index": e_idx,
                "entryId": eid,
                "file": glb_name,
                "totalFrames": eframes,
                "cuts": ectb_cuts,
                "bma": bma_data,
                "btp": btp_data,
                "billboardNodes": [n.name for n in emodel.nodes if n.is_billboard or n.is_billboard_y],
                "fxMaterialHints": fx_hints,
            }
        )

    # 5. Construir línea de tiempo unificada por cortes maestros de cámara (`00_cm`, `01_cm`, ...)
    primary_suffixes = ("df_s0", "at_s0") if h_type in ("PARADA", "BLOQUEO") else ("at_s0", "df_s0")
    opponent_suffixes = ("at_s0",) if h_type in ("PARADA", "BLOQUEO") else ("df_s0",)

    timeline_cuts: List[Dict[str, Any]] = []
    master_cursor = 0
    for idx, c_cut in enumerate(cmr_main_cuts):
        cut_num = c_cut["name"].split("_")[0]
        cam_start = int(round(c_cut["startFrame"]))
        cam_end = int(round(c_cut["endFrame"]))
        dur = max(1, cam_end - cam_start + 1)

        p_cut = _find_cut_by_prefix(pcm_cuts, cut_num, primary_suffixes)
        o_cut = _find_cut_by_prefix(pcm_cuts, cut_num, opponent_suffixes)
        b_cut = _find_cut_by_prefix(bal_cuts, cut_num, ("bl", "bl_0")) if has_ball else None

        eff_ranges: List[Optional[List[int]]] = []
        for em in effects_meta:
            ec = _find_cut_by_prefix(em["cuts"], cut_num, ("ef",))
            if ec:
                eff_ranges.append([int(round(ec["startFrame"])), int(round(ec["endFrame"]))])
            else:
                eff_ranges.append(None)

        timeline_cuts.append(
            {
                "index": idx,
                "cutNum": cut_num,
                "masterStart": master_cursor,
                "masterEnd": master_cursor + dur - 1,
                "camRange": [cam_start, cam_end],
                "actorRange": [int(round(p_cut["startFrame"])), int(round(p_cut["endFrame"]))] if p_cut else [cam_start, cam_end],
                "opponentRange": [int(round(o_cut["startFrame"])), int(round(o_cut["endFrame"]))] if o_cut and o_cut != p_cut else None,
                "ballRange": [int(round(b_cut["startFrame"])), int(round(b_cut["endFrame"]))] if b_cut else None,
                "effectRanges": eff_ranges,
            }
        )
        master_cursor += dur

    # Limpiar `cuts` crudos de effects_meta para mantener tracks.json compacto
    for em in effects_meta:
        em.pop("cuts", None)

    tracks_json = {
        "meta": {
            "hissatsu": cmd_entry["name"],
            "romCommandId": cmd_entry["romId"],
            "animBaseId": anim_id,
            "type": h_type,
            "fps": fps,
            "masterFrames": master_cursor,
            "actorTotalFrames": pcm_frames,
            "ballTotalFrames": bal_frames,
            "defaultFovDeg": 40,
            "isVariantMode": is_variant_mode,
        },
        "assets": {
            "actorAnim": "actor_anim.glb",
            "ball": "ball.glb" if has_ball else None,
        },
        "timeline": timeline_cuts,
        "camera": camera_keyframes,
        "effects": effects_meta,
        "effectTextures": exported_textures,
    }
    (out_dir / "tracks.json").write_text(json.dumps(tracks_json, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")

    return {
        "animBaseId": anim_id,
        "romId": cmd_entry["romId"],
        "name": cmd_entry["name"],
        "type": h_type,
        "fps": fps,
        "masterFrames": master_cursor,
        "effectCount": len(effects_meta),
        "isVariantMode": is_variant_mode,
        "hasBall": has_ball,
        "hasOpponentTrack": any(tc["opponentRange"] is not None for tc in timeline_cuts),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Exportador 3D modular por lotes de IE2")
    parser.add_argument("--rom-dir", type=Path, default=DEFAULT_ROM_DIR)
    args = parser.parse_args()
    rom_dir: Path = args.rom_dir

    players_json = json.loads((DEFAULT_PUBLIC_DIR / "data/players.json").read_text(encoding="utf-8"))
    players_by_id = {p["romId"]: p for p in players_json["players"]}
    hissatsu_json = json.loads((DEFAULT_PUBLIC_DIR / "data/hissatsu.json").read_text(encoding="utf-8"))
    hissatsu_by_id = {h["romId"]: h for h in hissatsu_json["hissatsu"]}

    print("[1/2] Exportando modelos 3D modulares de jugadores...")
    exported_players, base_nodes = export_player_models(rom_dir, players_by_id, DEFAULT_3D_PLAYERS)
    print(f"  [OK] {len(exported_players)} modelos modulares en {MODELS3D_DIR}")

    print("[2/2] Exportando lote de cinemáticas 3D individuales...")
    pcm = PkbArchive(rom_dir / "model/char/pcm.pkh", rom_dir / "model/char/pcm.pkb")
    eff = PkbArchive(rom_dir / "effect3d/sp/eff.pkh", rom_dir / "effect3d/sp/eff.pkb")
    cmr = PkbArchive(rom_dir / "model/pac/cmr.pkh", rom_dir / "model/pac/cmr.pkb")
    bal = PkbArchive(rom_dir / "model/pac/bal_pac.pkh", rom_dir / "model/pac/bal_pac.pkb")
    ball_model = _parse_bmd0_bytes(maybe_decompress_lz10((rom_dir / "model/obj/ball0010.nsbmd_").read_bytes()))

    cutscenes_manifest: Dict[str, Any] = {}
    failed: List[Tuple[int, str, str]] = []
    for cid in DEFAULT_SOLO_BATCH_CMDS:
        h = hissatsu_by_id.get(cid)
        if not h:
            continue
        try:
            res = export_solo_hissatsu(rom_dir, h, base_nodes, ball_model, pcm, eff, cmr, bal)
            if res:
                cutscenes_manifest[str(res["animBaseId"])] = res
            else:
                failed.append((cid, h["name"], "missing pcm/cmr"))
        except Exception as exc:
            failed.append((cid, h["name"], str(exc)))

    manifest_payload = {
        "meta": {
            "cutscenesCount": len(cutscenes_manifest),
            "models3dCount": len(exported_players),
            "note": "Modelos de jugador desacoplados en /assets/ie2/models3d/player_<romId>_<kit>.glb",
        },
        "cutscenes": cutscenes_manifest,
        "romIdOverrides": ROM_ID_OVERRIDES,
        "models3d": sorted(exported_players),
    }
    manifest_path = CUTSCENES_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    # Limpiar temporales
    for tmp in (SCRIPT_DIR / "dump").glob("_tmp_*.bin"):
        tmp.unlink(missing_ok=True)

    by_type: Dict[str, int] = {}
    for entry in cutscenes_manifest.values():
        by_type[entry["type"]] = by_type.get(entry["type"], 0) + 1
    print(f"  [OK] {len(cutscenes_manifest)} cinemáticas exportadas ({by_type}) -> {manifest_path}")
    if failed:
        print(f"  [WARN] Fallos ({len(failed)}): {failed[:10]}")


if __name__ == "__main__":
    main()
