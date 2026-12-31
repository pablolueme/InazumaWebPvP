"""Orquestador CLI de extracción de datos y assets PvP de Inazuma Eleven 2 (NDS).

Uso:
  python tools/ie2-extract/run_all.py
  python tools/ie2-extract/run_all.py --only db
  python tools/ie2-extract/run_all.py --only faces
  python tools/ie2-extract/run_all.py --only sprites
  python tools/ie2-extract/run_all.py --only sprites --sprite-players 1,10,29
  python tools/ie2-extract/run_all.py --only sprites --sprite-school 1
  python tools/ie2-extract/run_all.py --rom-dir "C:/ruta/a/data_iz"
  IE2_ROM_DIR="C:/ruta/a/data_iz" npm run extract:rom
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from extract_db import run_extract_db  # noqa: E402
from extract_faces import run_extract_faces  # noqa: E402
from extract_sprites import run_extract_sprites  # noqa: E402
from extract_ui import run_extract_ui  # noqa: E402

DEFAULT_ROM_DIR = r"C:\Users\pablo\Downloads\allina\root\data_iz"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Extrae datos PvP (JSON) y assets (PNG) de la ROM de Inazuma Eleven 2 (NDS)."
    )
    parser.add_argument(
        "--rom-dir",
        default=os.environ.get("IE2_ROM_DIR", DEFAULT_ROM_DIR),
        help=f"Ruta a la carpeta data_iz extraída de la ROM (por defecto: {DEFAULT_ROM_DIR} o env IE2_ROM_DIR).",
    )
    parser.add_argument(
        "--out-dir",
        default=str(PROJECT_ROOT / "public"),
        help="Carpeta public de destino del proyecto (por defecto: <proyecto>/public).",
    )
    parser.add_argument(
        "--only",
        choices=["all", "db", "faces", "sprites", "ui"],
        default="all",
        help="Etapa a ejecutar: 'db' (JSON), 'faces' (retratos PNG), 'sprites' (chibis PNG+JSON), 'ui' (iconos/escudos PNG) o 'all'.",
    )
    parser.add_argument(
        "--face-ids",
        default=None,
        help="Lista opcional de faceIds separados por coma para extracción parcial (ej. 1,2,3,10,21,30).",
    )
    parser.add_argument(
        "--sprite-players",
        default=None,
        help="romIds separados por coma para extraer sprites adicionales bajo demanda (o 'all').",
    )
    parser.add_argument(
        "--sprite-school",
        type=int,
        default=None,
        help="Extrae sprites de todos los jugadores de un schoolId concreto.",
    )
    parser.add_argument(
        "--sprite-kits",
        default="home,away",
        help="Kits a generar para --sprite-players / --sprite-school (por defecto: home,away).",
    )
    parser.add_argument(
        "--no-verify",
        action="store_true",
        help="Omite la impresión del resumen de verificación.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    rom_dir = Path(args.rom_dir)
    out_dir = Path(args.out_dir)

    if not rom_dir.exists():
        print(f"[ERROR] No existe la carpeta de la ROM: {rom_dir}", file=sys.stderr)
        print("        Pasa --rom-dir <ruta> o define la variable de entorno IE2_ROM_DIR.", file=sys.stderr)
        return 1

    print(f"ROM source : {rom_dir}")
    print(f"Output dir : {out_dir}\n")

    players_json = out_dir / "data" / "players.json"

    if args.only in ("all", "db"):
        print("[Fase 1] Extrayendo base de datos PvP a JSON...")
        run_extract_db(rom_dir, out_dir / "data", verify=not args.no_verify)

    if args.only in ("all", "faces"):
        print("\n[Fase 2] Extrayendo retratos (face2d/fac.pkb) a PNG...")
        custom_ids = (
            [int(x.strip()) for x in args.face_ids.split(",") if x.strip()]
            if args.face_ids
            else None
        )
        run_extract_faces(
            rom_dir,
            out_dir / "assets" / "ie2" / "faces",
            players_json_path=players_json,
            face_ids=custom_ids,
        )

    if args.only in ("all", "sprites"):
        print("\n[Fase 3] Pre-componiendo sprites chibi 2D (spr/char/) para Phaser 3...")
        sprite_extract_all = False
        sprite_ids = None
        if args.sprite_players:
            if args.sprite_players.strip().lower() == "all":
                sprite_extract_all = True
            else:
                sprite_ids = [int(x.strip()) for x in args.sprite_players.split(",") if x.strip()]
        sprite_kits = tuple(k.strip() for k in args.sprite_kits.split(",") if k.strip()) or (
            "home",
            "away",
        )
        run_extract_sprites(
            rom_dir,
            out_dir / "assets" / "ie2" / "sprites",
            players_json_path=players_json,
            player_ids=sprite_ids,
            school_id=args.sprite_school,
            extract_all=sprite_extract_all,
            kits=sprite_kits,
        )

    if args.only in ("all", "ui"):
        print("\n[Fase 4] Extrayendo iconos de UI y escudos de equipos (pic2d/) a PNG...")
        run_extract_ui(
            rom_dir,
            out_dir / "assets" / "ie2" / "ui",
            players_json_path=players_json,
        )

    print("\nExtracción finalizada correctamente.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
