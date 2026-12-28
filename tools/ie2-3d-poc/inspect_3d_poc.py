"""PoC aislada de inspección y volcado 3D de Inazuma Eleven 2 (NDS PAL/ES).

NO toca nada de src/ ni del motor de partido.
Lee la ROM extraída en C:\\Users\\pablo\\Downloads\\allina\\root\\data_iz y:
  1. Resuelve en logic/sp/command.dat los IDs 3D (@24..27 u32) de:
     - Tornado de fuego (romId=143 -> animId=100020)
     - Mano celestial   (romId=162 -> animId=103000; variante Darren romId=187 -> 103480)
  2. Extrae a tools/ie2-3d-poc/dump/ (ignorado en git):
     - Modelo 3D de Axel Blaze (model/char: psh/psf/psb/pss/ptb + pbh/pbf/pbb/pbs)
     - Animación de personaje en model/char/pcm.pkb (10002000..10002002, 10300000..10300002)
     - Efecto 3D en effect3d/sp/eff.pkb (10002001, 10300001, 10300002)
     - Bonus: Cámara 3D (model/pac/cmr.pkb), Balón 3D + animación (model/obj/ball0010.nsbmd_,
       model/pac/bal_pac.pkb) y script de escena (script/act.pkb SSD\\0).
  3. Desempaqueta todos los PAC y analiza cabeceras EFCT, CTB\\0, SSD\\0 y Nitro3D
     (BMD0, BTX0, BCA0, BMA0, BTA0, BTP0), escribiendo un resumen en dump/report.json.
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "tools" / "ie2-extract"))

from lib.pkb import PkbArchive, maybe_decompress_lz10, parse_pac  # noqa: E402

DEFAULT_ROM_DIR = Path(r"C:\Users\pablo\Downloads\allina\root\data_iz")
DEFAULT_DUMP_DIR = SCRIPT_DIR / "dump"

MAGIC_EXTENSIONS = {
    b"BMD0": "nsbmd",
    b"BTX0": "nsbtx",
    b"BCA0": "nsbca",
    b"BMA0": "nsbma",
    b"BTA0": "nsbta",
    b"BTP0": "nsbtp",
    b"EFCT": "efct.bin",
    b"CTB\x00": "ctb.bin",
    b"SSD\x00": "ssd.bin",
}


def parse_nds_dict_names(data: bytes, dict_offset: int) -> List[str]:
    if dict_offset + 8 > len(data):
        return []
    num_entries = data[dict_offset + 1]
    ofs_entry = struct.unpack_from("<H", data, dict_offset + 6)[0]
    if num_entries == 0 or dict_offset + ofs_entry + 4 > len(data):
        return []
    entry_size = struct.unpack_from("<H", data, dict_offset + ofs_entry)[0]
    names_offset = dict_offset + ofs_entry + 4 + num_entries * entry_size
    names: List[str] = []
    for i in range(num_entries):
        no = names_offset + i * 16
        if no + 16 <= len(data):
            names.append(data[no : no + 16].split(b"\x00", 1)[0].decode("ascii", errors="replace"))
    return names


def inspect_nitro_block(data: bytes) -> Dict[str, Any]:
    magic = data[:4]
    if magic == b"BMD0":
        num_blocks = struct.unpack_from("<H", data, 14)[0]
        offsets = [struct.unpack_from("<I", data, 16 + i * 4)[0] for i in range(num_blocks)]
        blocks: List[Dict[str, Any]] = []
        for off in offsets:
            bmagic = data[off : off + 4].decode("ascii", errors="replace")
            bsize = struct.unpack_from("<I", data, off + 4)[0]
            binfo: Dict[str, Any] = {"section": bmagic, "size": bsize}
            if bmagic == "MDL0":
                binfo["models"] = parse_nds_dict_names(data, off + 8)
                n = data[off + 9]
                ofs_entry = struct.unpack_from("<H", data, off + 14)[0]
                if n > 0:
                    mdl_rel = struct.unpack_from("<I", data, off + 8 + ofs_entry + 4)[0]
                    mdl_off = off + mdl_rel
                    if mdl_off + 64 < len(data):
                        ofs_mat = struct.unpack_from("<I", data, mdl_off + 8)[0]
                        binfo["nodesCount"] = data[mdl_off + 23]
                        binfo["materialsCount"] = data[mdl_off + 24]
                        binfo["shapesCount"] = data[mdl_off + 25]
                        binfo["bones"] = parse_nds_dict_names(data, mdl_off + 64)
                        if ofs_mat:
                            binfo["materials"] = parse_nds_dict_names(data, mdl_off + ofs_mat + 4)
            elif bmagic == "TEX0":
                ofs_dict_tex = struct.unpack_from("<H", data, off + 14)[0]
                binfo["textures"] = parse_nds_dict_names(data, off + ofs_dict_tex)
            blocks.append(binfo)
        return {"magic": "BMD0", "size": len(data), "blocks": blocks}

    if magic == b"BTX0":
        off = struct.unpack_from("<I", data, 16)[0]
        ofs_dict_tex = struct.unpack_from("<H", data, off + 14)[0]
        return {
            "magic": "BTX0",
            "size": len(data),
            "textures": parse_nds_dict_names(data, off + ofs_dict_tex),
        }

    if magic in (b"BCA0", b"BMA0", b"BTA0", b"BTP0"):
        off = struct.unpack_from("<I", data, 16)[0]
        bmagic = data[off : off + 4].decode("ascii", errors="replace")
        names = parse_nds_dict_names(data, off + 8)
        n = data[off + 9]
        ofs_entry = struct.unpack_from("<H", data, off + 14)[0]
        clips: List[Dict[str, Any]] = []
        for i in range(n):
            rel = struct.unpack_from("<I", data, off + 8 + ofs_entry + 4 + i * 4)[0]
            c_off = off + rel
            num_frames = struct.unpack_from("<H", data, c_off + 4)[0]
            num_items = struct.unpack_from("<H", data, c_off + 6)[0]
            clips.append(
                {
                    "name": names[i] if i < len(names) else f"clip_{i}",
                    "frames": num_frames,
                    "items": num_items,
                }
            )
        return {"magic": magic.decode("ascii"), "size": len(data), "section": bmagic, "clips": clips}

    if magic == b"EFCT":
        tag = data.split(b"\x00", 1)[0].decode("ascii", errors="replace")
        return {
            "magic": "EFCT",
            "size": len(data),
            "versionTag": tag,
            "trailingNonZeroBytes": sum(1 for b in data[len(tag) :] if b != 0),
        }

    if magic in (b"CTB\x00", b"SSD\x00"):
        return parse_l5_script_table(data)

    return {"magic": magic.hex(), "size": len(data)}


def parse_l5_script_table(data: bytes) -> Dict[str, Any]:
    """Parsea la cabecera binaria compartida por CTB\\0 (Clip Table) y SSD\\0 (Scene Script Data).

    Cabecera (32 bytes = 0x20):
      @0x00: char[4] magic ("CTB\\0" o "SSD\\0")
      @0x04: u16 version_major (1)
      @0x06: u16 version_minor (3)
      @0x08: u32 file_size
      @0x0C: u16 record_count
      @0x0E: u16 string_count
      @0x10: u32 records_byte_size  (registros van de 0x20 a 0x20 + records_byte_size)
      @0x14: u32 strings_byte_size  (tabla de strings va de 0x20 + records_byte_size al final)
      @0x18..0x1F: 8 bytes reservados (0)

    Cada registro en [0x20 .. 0x20 + records_byte_size]:
      +0x00: u16 index
      +0x02: u16 record_byte_size (incluye los 8B de cabecera del registro)
      +0x04: u16 opcode (en CTB: 0x03E8=1000 header/count, 0x03E9=1001 cut clip, 0x03EA=1002 end)
      +0x06: u16 arg_count (número de parámetros u32)
      +0x08..: arg_count * u32
        En CTB opcode 0x03E9 (4 args):
          arg0 = offset absoluto en el archivo al string del nombre del corte (ej. "00_at_s0")
          arg1 = startFrame en formato DS fx32 (valor / 4096.0)
          arg2 = endFrame   en formato DS fx32 (valor / 4096.0)
          arg3 = playbackRate / step en formato DS fx32 (0x400 = 0.25 -> 15fps en ciclo de 60fps!)
    """
    magic = data[:4].rstrip(b"\x00").decode("ascii", errors="replace")
    ver_maj, ver_min, file_size, rec_count, str_count, rec_bytes, str_bytes = struct.unpack_from(
        "<HHIHHII", data, 4
    )
    str_base = 0x20 + rec_bytes

    # Leer tabla de strings:
    #   En CTB\0: u16 id, u8 flags, u8 chunk_size, char[] (punteros apuntan a pos + 4)
    #   En SSD\0: u16 rec_idx, u16 arg_idx, u32 chunk_size, char[] (punteros apuntan a pos + 8)
    strings_by_offset: Dict[int, Dict[str, Any]] = {}
    pos = str_base
    if magic == "SSD":
        while pos + 8 <= len(data):
            rec_id, arg_idx, chunk_sz = struct.unpack_from("<HHI", data, pos)
            if chunk_sz < 8 or pos + chunk_sz > len(data):
                break
            text_off = pos + 8
            text = data[text_off : pos + chunk_sz].split(b"\x00", 1)[0].decode("ascii", errors="replace")
            strings_by_offset[text_off] = {"recIndex": rec_id, "argIndex": arg_idx, "offset": text_off, "text": text}
            pos += chunk_sz
    else:
        while pos + 4 <= len(data):
            str_id, _str_flags, chunk_sz = struct.unpack_from("<HBB", data, pos)
            if chunk_sz < 4 or pos + chunk_sz > len(data):
                break
            text_off = pos + 4
            text = data[text_off : pos + chunk_sz].split(b"\x00", 1)[0].decode("ascii", errors="replace")
            strings_by_offset[text_off] = {"id": str_id, "offset": text_off, "text": text}
            pos += chunk_sz

    # Leer registros
    records: List[Dict[str, Any]] = []
    cuts: List[Dict[str, Any]] = []
    pos = 0x20
    for _ in range(rec_count):
        if pos + 8 > str_base:
            break
        rec_idx, rec_sz, opcode, arg_count = struct.unpack_from("<HHHH", data, pos)
        if rec_sz < 8 or pos + rec_sz > str_base:
            break
        payload_count = (rec_sz - 8) // 4
        raw_args = list(struct.unpack_from(f"<{payload_count}I", data, pos + 8)) if payload_count else []
        rec_info: Dict[str, Any] = {
            "index": rec_idx,
            "size": rec_sz,
            "opcode": f"0x{opcode:04X}",
            "argHeader": f"0x{arg_count:04X}",
            "args": raw_args,
        }
        if magic == "CTB" and opcode == 0x03E9 and len(raw_args) >= 4:
            str_ref = strings_by_offset.get(raw_args[0])
            cut = {
                "name": str_ref["text"] if str_ref else f"@0x{raw_args[0]:X}",
                "startFrame": round(raw_args[1] / 4096.0, 4),
                "endFrame": round(raw_args[2] / 4096.0, 4),
                "stepFx32": round(raw_args[3] / 4096.0, 4),
            }
            rec_info["decodedCut"] = cut
            cuts.append(cut)
        elif magic == "SSD":
            resolved_strs = [strings_by_offset[a]["text"] for a in raw_args if a in strings_by_offset]
            if resolved_strs:
                rec_info["stringRefs"] = resolved_strs
        records.append(rec_info)
        pos += rec_sz

    result: Dict[str, Any] = {
        "magic": magic,
        "version": f"{ver_maj}.{ver_min}",
        "fileSize": file_size,
        "recordCount": rec_count,
        "stringCount": str_count,
        "recordsSectionBytes": rec_bytes,
        "stringsSectionBytes": str_bytes,
        "strings": [v["text"] for v in strings_by_offset.values()],
    }
    if magic == "CTB":
        result["cuts"] = cuts
    else:
        result["sampleRecords"] = records[:20]
    return result


def dump_pac_entry(
    out_dir: Path,
    prefix: str,
    raw: bytes,
) -> Dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    dec = maybe_decompress_lz10(raw)
    (out_dir / f"{prefix}.pac").write_bytes(dec)

    subs = parse_pac(dec)
    sub_reports: List[Dict[str, Any]] = []
    for idx, sb in enumerate(subs):
        if not sb:
            sub_reports.append({"slot": idx, "size": 0, "magic": None})
            continue
        magic = sb[:4]
        ext = MAGIC_EXTENSIONS.get(magic, "bin")
        fname = f"{prefix}_slot{idx:02d}.{ext}"
        (out_dir / fname).write_bytes(sb)
        info = inspect_nitro_block(sb)
        sub_reports.append({"slot": idx, "file": fname, "size": len(sb), **info})

    return {
        "compressedSize": len(raw),
        "decompressedSize": len(dec),
        "pacSlots": len(subs),
        "subBlocks": sub_reports,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Inspección y volcado PoC 3D de IE2")
    parser.add_argument("--rom-dir", type=Path, default=DEFAULT_ROM_DIR)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_DUMP_DIR)
    args = parser.parse_args()

    rom_dir: Path = args.rom_dir
    dump_dir: Path = args.out_dir
    dump_dir.mkdir(parents=True, exist_ok=True)

    cdat = (rom_dir / "logic" / "sp" / "command.dat").read_bytes()
    pcm = PkbArchive(rom_dir / "model" / "char" / "pcm.pkh", rom_dir / "model" / "char" / "pcm.pkb")
    eff = PkbArchive(rom_dir / "effect3d" / "sp" / "eff.pkh", rom_dir / "effect3d" / "sp" / "eff.pkb")
    cmr = PkbArchive(rom_dir / "model" / "pac" / "cmr.pkh", rom_dir / "model" / "pac" / "cmr.pkb")
    bal = PkbArchive(rom_dir / "model" / "pac" / "bal_pac.pkh", rom_dir / "model" / "pac" / "bal_pac.pkb")
    act = PkbArchive(rom_dir / "script" / "act.pkh", rom_dir / "script" / "act.pkb")

    # 1. Resolver IDs en command.dat
    commands_checked = [
        {"name": "Tornado de fuego", "romId": 143},
        {"name": "Mano celestial (Mark)", "romId": 162},
        {"name": "Mano celestial (Darren)", "romId": 187},
    ]
    pcm_ids = [e.entry_id for e in pcm.entries]
    eff_ids = [e.entry_id for e in eff.entries]
    cmr_ids = [e.entry_id for e in cmr.entries]
    bal_ids = [e.entry_id for e in bal.entries]
    act_ids = [e.entry_id for e in act.entries]

    command_mapping: List[Dict[str, Any]] = []
    for item in commands_checked:
        rid = item["romId"]
        rec = cdat[rid * 28 : (rid + 1) * 28]
        anim_id = struct.unpack_from("<I", rec, 24)[0]
        command_mapping.append(
            {
                "name": item["name"],
                "romId": rid,
                "commandOffset24_u32": anim_id,
                "commandOffset24_hex": f"0x{anim_id:08X}",
                "pcmEntryIds": [eid for eid in pcm_ids if eid // 100 == anim_id],
                "effEntryIds": [eid for eid in eff_ids if eid // 100 == anim_id],
                "cmrEntryIds": [eid for eid in cmr_ids if eid // 100 == anim_id],
                "balEntryIds": [eid for eid in bal_ids if eid // 100 == anim_id],
                "actEntryIds": [eid for eid in act_ids if eid == anim_id],
            }
        )

    # 2. Volcar modelo 3D de Axel Blaze (romId=10 -> head/face ID = 1000, shoes=10, body=0, kit Raimon ptb=101)
    axel_dir = dump_dir / "axel_blaze_3d"
    axel_dir.mkdir(parents=True, exist_ok=True)
    axel_parts_spec = [
        ("psh", 1000, "axel_high_head.nsbmd"),
        ("psf", 1000, "axel_high_face.nsbmd"),
        ("psb", 0, "axel_high_body_std.nsbmd"),
        ("pss", 10, "axel_high_shoes.nsbmd"),
        ("ptb", 101, "kit_raimon_home.nsbtx"),
        ("pbh", 1000, "axel_low_head.nsbmd"),
        ("pbf", 1000, "axel_low_face.nsbmd"),
        ("pbb", 0, "axel_low_body_std.nsbmd"),
        ("pbs", 10, "axel_low_shoes.nsbmd"),
    ]
    axel_report: Dict[str, Any] = {}
    for arc_name, eid, out_name in axel_parts_spec:
        arc = PkbArchive(
            rom_dir / "model" / "char" / f"{arc_name}.pkh",
            rom_dir / "model" / "char" / f"{arc_name}.pkb",
        )
        raw = arc.read_by_id(eid)
        if raw is None:
            continue
        dec = maybe_decompress_lz10(raw)
        (axel_dir / out_name).write_bytes(dec)
        axel_report[f"{arc_name}[{eid}] -> {out_name}"] = {
            "compressedSize": len(raw),
            "decompressedSize": len(dec),
            **inspect_nitro_block(dec),
        }

    # También volcar el balón 3D (model/obj/ball0010.nsbmd_)
    ball_raw = (rom_dir / "model" / "obj" / "ball0010.nsbmd_").read_bytes()
    ball_dec = maybe_decompress_lz10(ball_raw)
    (axel_dir / "ball0010.nsbmd").write_bytes(ball_dec)
    axel_report["model/obj/ball0010.nsbmd_ -> ball0010.nsbmd"] = {
        "compressedSize": len(ball_raw),
        "decompressedSize": len(ball_dec),
        **inspect_nitro_block(ball_dec),
    }

    # 3. Volcar Tornado de fuego (100020) completo: pcm, eff, cmr, bal, act
    ft_dir = dump_dir / "fire_tornado_100020"
    ft_report: Dict[str, Any] = {
        "pcm_10002000": dump_pac_entry(ft_dir / "pcm", "pcm_10002000", pcm.read_by_id(10002000)),
        "pcm_10002001": dump_pac_entry(ft_dir / "pcm", "pcm_10002001", pcm.read_by_id(10002001)),
        "pcm_10002002": dump_pac_entry(ft_dir / "pcm", "pcm_10002002", pcm.read_by_id(10002002)),
        "eff_10002001": dump_pac_entry(ft_dir / "eff", "eff_10002001", eff.read_by_id(10002001)),
        "cmr_10002000": dump_pac_entry(ft_dir / "cmr", "cmr_10002000", cmr.read_by_id(10002000)),
        "bal_10002001": dump_pac_entry(ft_dir / "bal", "bal_10002001", bal.read_by_id(10002001)),
    }
    act_ft_raw = act.read_by_id(100020)
    if act_ft_raw:
        act_ft_dec = maybe_decompress_lz10(act_ft_raw)
        (ft_dir / "act_100020.ssd.bin").write_bytes(act_ft_dec)
        ft_report["act_100020"] = inspect_nitro_block(act_ft_dec)

    # 4. Volcar Mano celestial (103000) completo: pcm, eff (01 Mark + 02 Darren), cmr, bal, act
    gh_dir = dump_dir / "god_hand_103000"
    gh_report: Dict[str, Any] = {
        "pcm_10300000": dump_pac_entry(gh_dir / "pcm", "pcm_10300000", pcm.read_by_id(10300000)),
        "eff_10300001": dump_pac_entry(gh_dir / "eff", "eff_10300001", eff.read_by_id(10300001)),
        "eff_10300002": dump_pac_entry(gh_dir / "eff", "eff_10300002", eff.read_by_id(10300002)),
        "cmr_10300000": dump_pac_entry(gh_dir / "cmr", "cmr_10300000", cmr.read_by_id(10300000)),
        "bal_10300000": dump_pac_entry(gh_dir / "bal", "bal_10300000", bal.read_by_id(10300000)),
    }
    act_gh_raw = act.read_by_id(103000)
    if act_gh_raw:
        act_gh_dec = maybe_decompress_lz10(act_gh_raw)
        (gh_dir / "act_103000.ssd.bin").write_bytes(act_gh_dec)
        gh_report["act_103000"] = inspect_nitro_block(act_gh_dec)

    full_report = {
        "commandMapping": command_mapping,
        "axelBlazeModel": axel_report,
        "fireTornado_100020": ft_report,
        "godHand_103000": gh_report,
    }
    report_path = dump_dir / "report.json"
    report_path.write_text(json.dumps(full_report, indent=2, ensure_ascii=False), encoding="utf-8")

    # Imprimir resumen claro en consola
    print("=== 1. MAPPING command.dat (@24 u32) -> pcm / eff / cmr / bal / act ===")
    for cm in command_mapping:
        print(
            f"  {cm['name']:24s} romId={cm['romId']:3d} -> animId={cm['commandOffset24_u32']} "
            f"| pcm={cm['pcmEntryIds']} | eff={cm['effEntryIds']} "
            f"| cmr={cm['cmrEntryIds']} | bal={cm['balEntryIds']} | act={cm['actEntryIds']}"
        )

    print("\n=== 2. FIRE TORNADO (100020) SUB-BLOCKS ===")
    for key in ("pcm_10002000", "eff_10002001", "cmr_10002000", "bal_10002001"):
        entry = ft_report[key]
        print(f"  {key} (raw={entry['compressedSize']}B -> dec={entry['decompressedSize']}B):")
        for sb in entry["subBlocks"]:
            if sb["size"] == 0:
                continue
            extra = ""
            if sb.get("magic") == "CTB":
                extra = f" cuts={sb['cuts']}"
            elif sb.get("magic") == "EFCT":
                extra = f" tag={sb['versionTag']!r} trailingNonZero={sb['trailingNonZeroBytes']}"
            elif sb.get("magic") in ("BCA0", "BMA0", "BTA0", "BTP0"):
                extra = f" clips={sb['clips']}"
            elif sb.get("magic") == "BMD0":
                b0 = sb["blocks"][0]
                extra = f" models={b0.get('models')} bones={b0.get('bones', [])[:8]}..."
            print(f"    slot[{sb['slot']}] {sb['magic']:4s} {sb['size']:6d}B{extra}")

    print("\n=== 3. FIRE TORNADO CAMERA RIG (cmr_10002000) ===")
    print(json.dumps(ft_report["cmr_10002000"]["subBlocks"], indent=2, ensure_ascii=False))

    print("\n=== 4. FIRE TORNADO SCENE SCRIPT (act_100020 SSD\\0) STRINGS ===")
    print(ft_report["act_100020"]["strings"])

    print(f"\nReporte completo guardado en: {report_path}")


if __name__ == "__main__":
    main()
