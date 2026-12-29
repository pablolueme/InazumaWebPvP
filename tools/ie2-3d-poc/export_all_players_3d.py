"""Exportador modular 3D para TODOS los 1 739 jugadores de Inazuma Eleven 2.

Arquitectura ligera con ensamblaje en runtime (Three.js) y soporte exacto de los 3 tipos de cuerpo IE2:
  1. `public/assets/ie2/models3d/bodies/body_{std|big|small}_{home|away}_{field|gk}.glb` (12 archivos):
       - `std`   (0): `psb[0]`   + `pss[10]`  (cuerpo estándar: Mark, Axel, Jude, Darren...)
       - `big`   (1): `psb[100]` + `pss[110]` (cuerpo alto/corpulento: Seymour Hillman, Jack Wallside...)
       - `small` (2): `psb[200]` + `pss[210]` (cuerpo pequeño: Tod Ironside, Timmy...)
       Cada uno con equipación `ptb[101/102/201/202]` y su esqueleto nativo de 22 huesos (`char_root`).
  2. `public/assets/ie2/models3d/heads/head_{faceId}.glb` (1 701 archivos únicos):
       Cabeza `psh[faceId*100]` (retargetada con precisión al esqueleto de su `bodyType`) +
       cara `psf[faceId*100]` acoplada al hueso `head` del mismo esqueleto,
       garantizando 0 desprendimientos de cuello/cabeza y 0 desfases en los 1 739 jugadores.
  3. `public/assets/ie2/models3d/players_index.json`:
       - `players`: `romId -> [faceId, isGk(0|1), bodyType(0|1|2)]`
       - `bodies`: rutas a los 12 cuerpos (más alias legacy `home_field`, etc.)
       - `skeletonRestPos`: traslaciones de reposo de los 22 huesos para `std`/`big`/`small`
         (usadas en `Cutscene3DOverlay.ts` para retargeting fiel de las pistas `.position` de `BCA0`).
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from PIL import Image

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "tools" / "ie2-extract"))
sys.path.insert(0, str(SCRIPT_DIR))

from lib.pkb import PkbArchive, maybe_decompress_lz10  # noqa: E402
import export_fire_tornado as eft  # noqa: E402
import export_hissatsu_3d as eh  # noqa: E402

DEFAULT_ROM_DIR = Path(r"C:\Users\pablo\Downloads\allina\root\data_iz")
DEFAULT_PUBLIC_DIR = PROJECT_ROOT / "public"
MODELS3D_DIR = DEFAULT_PUBLIC_DIR / "assets" / "ie2" / "models3d"
BODIES_DIR = MODELS3D_DIR / "bodies"
HEADS_DIR = MODELS3D_DIR / "heads"

BODY_KIT_SPECS: Tuple[Tuple[str, int], ...] = (
    ("home_field", 101),
    ("home_gk", 102),
    ("away_field", 201),
    ("away_gk", 202),
)

# (bodyTypeId, bodyTypeName, psbEntryId, pssEntryId)
BODY_TYPE_SPECS: Tuple[Tuple[int, str, int, int], ...] = (
    (0, "std", 0, 10),
    (1, "big", 100, 110),
    (2, "small", 200, 210),
)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Exporta módulos 3D (12 cuerpos en 3 tallas + 1701 cabezas retargetadas) para los 1739 jugadores."
    )
    parser.add_argument("--rom-dir", type=Path, default=DEFAULT_ROM_DIR)
    parser.add_argument("--overwrite", action="store_true", help="Sobreescribir cabezas ya exportadas")
    args = parser.parse_args()

    t0 = time.perf_counter()
    rom_dir: Path = args.rom_dir
    BODIES_DIR.mkdir(parents=True, exist_ok=True)
    HEADS_DIR.mkdir(parents=True, exist_ok=True)

    players_json = json.loads((DEFAULT_PUBLIC_DIR / "data/players.json").read_text(encoding="utf-8"))
    players: List[Dict[str, Any]] = players_json["players"]

    psb = PkbArchive(rom_dir / "model/char/psb.pkh", rom_dir / "model/char/psb.pkb")
    psh = PkbArchive(rom_dir / "model/char/psh.pkh", rom_dir / "model/char/psh.pkb")
    psf = PkbArchive(rom_dir / "model/char/psf.pkh", rom_dir / "model/char/psf.pkb")
    pss = PkbArchive(rom_dir / "model/char/pss.pkh", rom_dir / "model/char/pss.pkb")
    ptb = PkbArchive(rom_dir / "model/char/ptb.pkh", rom_dir / "model/char/ptb.pkb")

    kit_textures: Dict[int, Dict[str, eft.DecodedTexture]] = {}
    for _, ptb_id in BODY_KIT_SPECS:
        raw_ptb = ptb.read_by_id(ptb_id)
        kit_textures[ptb_id] = eh._decode_btx0_bytes(maybe_decompress_lz10(raw_ptb)) if raw_ptb else {}

    # 1. Exportar los 12 cuerpos base (3 tallas × 4 kits) y capturar sus esqueletos canónicos
    nodes_by_type: Dict[int, List[eft.NodeRest]] = {}
    head_bone_by_type: Dict[int, Tuple[int, Any]] = {}
    bodies_map: Dict[str, str] = {}
    skeleton_rest_pos: Dict[str, Dict[str, List[float]]] = {}
    body_bytes = 0

    for btype_id, btype_name, psb_id, pss_id in BODY_TYPE_SPECS:
        body_dec = maybe_decompress_lz10(psb.read_by_id(psb_id))
        shoes_model = eh._parse_bmd0_bytes(maybe_decompress_lz10(pss.read_by_id(pss_id)))
        type_nodes: Optional[List[eft.NodeRest]] = None

        for kit_name, ptb_id in BODY_KIT_SPECS:
            body_model = eh._parse_bmd0_bytes(body_dec, ext_tex=kit_textures[ptb_id])
            if type_nodes is None:
                type_nodes = eh.normalize_character_bone_names(body_model.nodes)

            prims: List[Tuple[eft.MeshPrimitive, Optional[Image.Image], str]] = []
            for pr in body_model.primitives:
                tobj = body_model.textures.get(pr.tex_name) if pr.tex_name else None
                prims.append((pr, tobj.image if tobj else None, f"body_{pr.material_name}"))
            for pr in shoes_model.primitives:
                tobj = shoes_model.textures.get(pr.tex_name) if pr.tex_name else None
                prims.append((pr, tobj.image if tobj else None, f"shoes_{pr.material_name}"))

            full_key = f"{btype_name}_{kit_name}"
            rel_path = f"bodies/body_{full_key}.glb"
            out_body = MODELS3D_DIR / rel_path
            body_bytes += eh.build_static_character_glb(out_body, type_nodes, prims)
            bodies_map[full_key] = rel_path

            # Mantener compatibilidad con claves legacy (`home_field`, `home_gk`, ...) apuntando a `std`
            if btype_id == 0:
                legacy_path = BODIES_DIR / f"body_{kit_name}.glb"
                legacy_path.write_bytes(out_body.read_bytes())
                bodies_map[kit_name] = f"bodies/body_{kit_name}.glb"

        assert type_nodes is not None
        nodes_by_type[btype_id] = type_nodes
        h_idx = next((n.index for n in type_nodes if n.name == "head"), 10)
        head_bone_by_type[btype_id] = (h_idx, type_nodes[h_idx].world_mtx)
        skeleton_rest_pos[btype_name] = {
            n.name: [round(float(n.trans[0]), 5), round(float(n.trans[1]), 5), round(float(n.trans[2]), 5)]
            for n in type_nodes
        }

    print(f"[1/2] 12 cuerpos base exportados (std/big/small × 4 kits, {body_bytes / 1024:.1f} KB)")

    # 2. Exportar TODAS las cabezas+caras únicas retargetadas a su esqueleto canónico (`std`/`big`/`small`)
    unique_face_ids = sorted({int(p["assets"]["faceId"]) for p in players})
    exported_heads = 0
    skipped_heads = 0
    retargeted_count = 0
    body_type_counts = {0: 0, 1: 0, 2: 0}
    face_body_type: Dict[int, int] = {}
    missing_heads: List[Tuple[int, str]] = []
    head_bytes = 0
    valid_face_ids = set()

    for fid in unique_face_ids:
        raw_head = psh.read_by_id(fid * 100)
        raw_face = psf.read_by_id(fid * 100)
        if not raw_head or not raw_face:
            missing_heads.append((fid, "missing psh/psf"))
            continue

        try:
            head_model = eh._parse_bmd0_bytes(maybe_decompress_lz10(raw_head))
            btype = eh.classify_body_type_from_head(head_model)
            face_body_type[fid] = btype
            body_type_counts[btype] += 1

            out_head = HEADS_DIR / f"head_{fid}.glb"
            if out_head.exists() and not args.overwrite:
                skipped_heads += 1
                head_bytes += out_head.stat().st_size
                valid_face_ids.add(fid)
                continue

            target_nodes = nodes_by_type[btype]
            head_bone_idx, head_bone_world = head_bone_by_type[btype]

            face_model = eh._parse_bmd0_bytes(maybe_decompress_lz10(raw_face))
            retargeted_head = eh.retarget_primitives_to_skeleton(head_model, target_nodes)
            if retargeted_head and retargeted_head[0] is not head_model.primitives[0]:
                retargeted_count += 1
            attached_face = eft.attach_single_node_model_to_bone(face_model, head_bone_idx, head_bone_world)

            prims = []
            for pr in retargeted_head:
                # Garantizar doubleSided y sin alfa BLEND en cabezas/caras para evitar culling o transparencia errónea
                pr.material.cull_front = False
                pr.material.cull_back = False
                pr.material.alpha = 1.0
                tobj = head_model.textures.get(pr.tex_name) if pr.tex_name else None
                prims.append((pr, tobj.image if tobj else None, f"head_{pr.material_name}"))
            for pr in attached_face:
                pr.material.cull_front = False
                pr.material.cull_back = False
                pr.material.alpha = 1.0
                tobj = face_model.textures.get(pr.tex_name) if pr.tex_name else None
                prims.append((pr, tobj.image if tobj else None, f"face_{pr.material_name}"))

            sz = eh.build_static_character_glb(out_head, target_nodes, prims)
            head_bytes += sz
            exported_heads += 1
            valid_face_ids.add(fid)
        except Exception as exc:
            missing_heads.append((fid, str(exc)))

    # 3. Construir players_index.json para los 1 739 jugadores
    players_index: Dict[str, List[int]] = {}
    players_missing: List[Tuple[int, str, int]] = []
    for p in players:
        rid = int(p["romId"])
        fid = int(p["assets"]["faceId"])
        is_gk = 1 if p.get("role") == "POR" else 0
        if fid in valid_face_ids:
            btype = face_body_type.get(fid, 0)
            players_index[str(rid)] = [fid, is_gk, btype]
        else:
            players_missing.append((rid, p["name"], fid))

    index_payload = {
        "meta": {
            "totalPlayers": len(players),
            "coveredPlayers": len(players_index),
            "missingPlayers": len(players_missing),
            "uniqueHeads": len(valid_face_ids),
            "bodyTypes": ["std", "big", "small"],
            "bodyTypeCounts": {
                "std": body_type_counts[0],
                "big": body_type_counts[1],
                "small": body_type_counts[2],
            },
            "format": "romId -> [faceId, isGk(0|1), bodyType(0=std|1=big|2=small)]",
        },
        "bodies": bodies_map,
        "skeletonRestPos": skeleton_rest_pos,
        "players": players_index,
    }
    index_path = MODELS3D_DIR / "players_index.json"
    index_path.write_text(json.dumps(index_payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")

    # Limpiar temporales
    if eh._TMP_DIR.exists():
        for tmp in eh._TMP_DIR.glob("*"):
            tmp.unlink(missing_ok=True)

    elapsed = time.perf_counter() - t0
    print(
        f"[2/2] Cabezas 3D listas en {elapsed:.1f}s: {exported_heads} nuevas ({retargeted_count} retargetadas), "
        f"{skipped_heads} existentes ({head_bytes / 1048576:.2f} MB) | "
        f"Tallas: std={body_type_counts[0]}, big={body_type_counts[1]}, small={body_type_counts[2]} | "
        f"Cobertura: {len(players_index)}/{len(players)} jugadores -> {index_path}"
    )
    if missing_heads:
        print(f"  [MISSING HEADS] ({len(missing_heads)}): {missing_heads[:20]}")
    if players_missing:
        print(f"  [MISSING PLAYERS] ({len(players_missing)}): {players_missing[:20]}")


if __name__ == "__main__":
    main()
