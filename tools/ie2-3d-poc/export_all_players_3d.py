"""Exportador modular 3D para TODOS los 1 739 jugadores de Inazuma Eleven 2.

Arquitectura ligera con ensamblaje en runtime (Three.js):
  1. `public/assets/ie2/models3d/bodies/body_{home|away}_{field|gk}.glb` (4 archivos):
       Cuerpo base `psb[0]` + equipación `ptb[101/102/201/202]` + botas `pss[10]`
       con el esqueleto canónico de 22 huesos (`char_root`).
  2. `public/assets/ie2/models3d/heads/head_{faceId}.glb` (1 701 archivos únicos):
       Cabeza `psh[faceId*100]` + cara `psf[faceId*100]` (acoplada al hueso `head`),
       ligadas al MISMO esqueleto canónico de 22 huesos (`char_root`).
  3. `public/assets/ie2/models3d/players_index.json`:
       Mapa compacto de los 1 739 `romId` -> `[faceId, isGk]` para carga instantánea
       sin fallback a Axel Blaze.
"""

from __future__ import annotations

import argparse
import json
import struct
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

BODY_SPECS: Tuple[Tuple[str, int], ...] = (
    ("home_field", 101),
    ("home_gk", 102),
    ("away_field", 201),
    ("away_gk", 202),
)


def main() -> None:
    parser = argparse.ArgumentParser(description="Exporta módulos 3D (4 cuerpos + 1701 cabezas) para los 1739 jugadores.")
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

    body_dec = maybe_decompress_lz10(psb.read_by_id(0))
    shoes_model = eh._parse_bmd0_bytes(maybe_decompress_lz10(pss.read_by_id(10)))

    # 1. Exportar los 4 cuerpos base + botas + equipación
    base_nodes: Optional[List[eft.NodeRest]] = None
    body_bytes = 0
    for body_name, ptb_id in BODY_SPECS:
        raw_ptb = ptb.read_by_id(ptb_id)
        texs = eh._decode_btx0_bytes(maybe_decompress_lz10(raw_ptb)) if raw_ptb else {}
        body_model = eh._parse_bmd0_bytes(body_dec, ext_tex=texs)
        if base_nodes is None:
            base_nodes = eh.normalize_character_bone_names(body_model.nodes)

        prims: List[Tuple[eft.MeshPrimitive, Optional[Image.Image], str]] = []
        for pr in body_model.primitives:
            tobj = body_model.textures.get(pr.tex_name) if pr.tex_name else None
            prims.append((pr, tobj.image if tobj else None, f"body_{pr.material_name}"))
        for pr in shoes_model.primitives:
            tobj = shoes_model.textures.get(pr.tex_name) if pr.tex_name else None
            prims.append((pr, tobj.image if tobj else None, f"shoes_{pr.material_name}"))

        out_body = BODIES_DIR / f"body_{body_name}.glb"
        body_bytes += eh.build_static_character_glb(out_body, base_nodes, prims)

    assert base_nodes is not None
    head_bone_idx = next((n.index for n in base_nodes if n.name == "head"), 10)
    head_bone_world = base_nodes[head_bone_idx].world_mtx
    print(f"[1/2] 4 cuerpos base exportados ({body_bytes / 1024:.1f} KB)")

    # 2. Exportar TODAS las cabezas+caras únicas referenciadas por los 1 739 jugadores
    unique_face_ids = sorted({int(p["assets"]["faceId"]) for p in players})
    exported_heads = 0
    skipped_heads = 0
    missing_heads: List[Tuple[int, str]] = []
    head_bytes = 0
    valid_face_ids = set()

    for fid in unique_face_ids:
        out_head = HEADS_DIR / f"head_{fid}.glb"
        if out_head.exists() and not args.overwrite:
            skipped_heads += 1
            head_bytes += out_head.stat().st_size
            valid_face_ids.add(fid)
            continue

        raw_head = psh.read_by_id(fid * 100)
        raw_face = psf.read_by_id(fid * 100)
        if not raw_head or not raw_face:
            missing_heads.append((fid, "missing psh/psf"))
            continue

        try:
            head_model = eh._parse_bmd0_bytes(maybe_decompress_lz10(raw_head))
            face_model = eh._parse_bmd0_bytes(maybe_decompress_lz10(raw_face))
            attached_face = eft.attach_single_node_model_to_bone(face_model, head_bone_idx, head_bone_world)

            prims = []
            for pr in head_model.primitives:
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

            sz = eh.build_static_character_glb(out_head, base_nodes, prims)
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
            players_index[str(rid)] = [fid, is_gk]
        else:
            players_missing.append((rid, p["name"], fid))

    index_payload = {
        "meta": {
            "totalPlayers": len(players),
            "coveredPlayers": len(players_index),
            "missingPlayers": len(players_missing),
            "uniqueHeads": len(valid_face_ids),
            "bodies": [name for name, _ in BODY_SPECS],
            "format": "romId -> [faceId, isGk(0|1)]",
        },
        "bodies": {name: f"bodies/body_{name}.glb" for name, _ in BODY_SPECS},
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
        f"[2/2] Cabezas 3D listas en {elapsed:.1f}s: {exported_heads} nuevas, {skipped_heads} existentes "
        f"({head_bytes / 1048576:.2f} MB) | Cobertura: {len(players_index)}/{len(players)} jugadores -> {index_path}"
    )
    if missing_heads:
        print(f"  [MISSING HEADS] ({len(missing_heads)}): {missing_heads[:20]}")
    if players_missing:
        print(f"  [MISSING PLAYERS] ({len(players_missing)}): {players_missing[:20]}")


if __name__ == "__main__":
    main()
