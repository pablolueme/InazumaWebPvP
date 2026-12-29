"""Extractor de la base de datos PvP de Inazuma Eleven 2 (NDS PAL/ES) a JSON.

Genera (enfocado 100% a PvP, sin equipos de modo historia ni RPG):
  - hissatsu.json    (supertécnicas + talentos + curvas reales de evolución de lvup_command.dat)
  - players.json     (jugadores jugables + curvas de crecimiento de status_up.dat)
  - formations.json  (42 formaciones de logic/fmt.pkb/.pkh con coordenadas normalizadas)
"""

from __future__ import annotations

import json
import struct
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from lib.nftr import (
    decode_ie2_text,
    inspect_nftr_cmaps,
    normalize_fullwidth_ascii,
    slugify,
)
from lib.pkb import PkbArchive

ELEMENT_MAP: Dict[int, Optional[str]] = {
    0: None,
    1: "AIRE",
    2: "BOSQUE",
    3: "FUEGO",
    4: "MONTANA",
}

ROLE_NIBBLE_MAP: Dict[int, Optional[str]] = {
    0x20: "POR",
    0x40: "DEF",
    0x60: "MC",
    0x80: "DEL",
}

FMT_ROLE_MAP: Dict[int, str] = {
    1: "POR",
    2: "DEF",
    3: "MC",
    4: "DEL",
}

COMMAND_TYPE_MAP: Dict[int, str] = {
    1: "ACCION_REGATE",
    2: "ACCION_BLOQUEO",
    3: "ACCION_TIRO",
    4: "ACCION_PARADA",
    5: "REGATE",
    6: "BLOQUEO",
    7: "TIRO",
    8: "PARADA",
    9: "TALENTO",
}

# Variantes de Darren LaChance (elemento Bosque) que la ROM PAL dejó en katakana en command.STR
PAL_COMMAND_NAME_OVERRIDES: Dict[int, str] = {
    186: "Mano mágica",
    187: "Mano celestial",
}


def extract_evolution_curves(rom_dir: Path) -> Dict[str, Dict[str, Any]]:
    """Lee logic/lvup_command.dat (6 registros x 41 bytes) con los bonus reales de evolución IE2.

    Estructura por registro (41 bytes):
      @0      : u8 groupId (1, 2, 3 = Grado G2..G5 [5 niveles]; 101, 102, 103 = Nivel Sup./Aut. [3 niveles])
      @1..38  : pares (u8 usesRequired, u8 powerBonus) hasta encontrar 0xFF
      @39..40 : padding (0x00, 0x00)
    """
    data = (rom_dir / "logic" / "lvup_command.dat").read_bytes()
    rec_size = 41
    curves: Dict[str, Dict[str, Any]] = {}

    for i in range(len(data) // rec_size):
        rec = data[i * rec_size : (i + 1) * rec_size]
        group_id = rec[0]
        is_grade = group_id in (1, 2, 3)
        family = "GRADO" if is_grade else "NIVEL"

        # Nivel base (etapa 1: sin sufijo, bonus 0)
        stages: List[Dict[str, Any]] = [
            {"stage": 1, "label": "", "usesRequired": 0, "powerBonus": 0}
        ]
        step_idx = 2
        pos = 1
        while pos + 1 < rec_size - 2:
            uses = rec[pos]
            bonus = rec[pos + 1]
            if uses == 0xFF:
                break
            if is_grade:
                label = f"G{step_idx}"
            else:
                # En IE2 PAL (ES), las técnicas de 3 etapas suben Base -> Sup. (+1) -> Aut. (+2)
                label = "Sup." if step_idx == 2 else ("Aut." if step_idx == 3 else f"N{step_idx}")
            stages.append(
                {
                    "stage": step_idx,
                    "label": label,
                    "usesRequired": uses,
                    "powerBonus": bonus,
                }
            )
            step_idx += 1
            pos += 2

        curves[str(group_id)] = {
            "groupId": group_id,
            "family": family,
            "maxStage": len(stages),
            "stages": stages,
        }

    return curves


def _read_command_string(cstr: bytes, slot: int, max_slots: int = 3) -> Tuple[str, bool]:
    """Lee un texto de command.STR (bloques de 32 bytes; las descripciones pueden ocupar 2-4 bloques)."""
    off = slot * 32
    if off >= len(cstr):
        return "", False
    window = cstr[off : off + max_slots * 32]
    return decode_ie2_text(window)


def extract_hissatsu(rom_dir: Path) -> Tuple[Dict[str, Any], Dict[int, Dict[str, Any]]]:
    """Extrae supertécnicas, talentos, acciones básicas y curvas de evolución."""
    cdat = (rom_dir / "logic" / "sp" / "command.dat").read_bytes()
    cstr = (rom_dir / "logic" / "sp" / "command.STR").read_bytes()
    evolution_curves = extract_evolution_curves(rom_dir)

    record_size = 28
    count = len(cdat) // record_size

    hissatsu_list: List[Dict[str, Any]] = []
    skills_list: List[Dict[str, Any]] = []
    basic_commands: List[Dict[str, Any]] = []
    by_rom_id: Dict[int, Dict[str, Any]] = {}
    used_slugs: Dict[str, int] = {}

    for rom_id in range(count):
        rec = cdat[rom_id * record_size : (rom_id + 1) * record_size]
        cmd_type = rec[0]
        if cmd_type not in COMMAND_TYPE_MAP:
            continue

        name_slot, desc_slot = struct.unpack_from("<HH", rec, 20)
        name, is_sys = _read_command_string(cstr, name_slot, max_slots=1)
        if rom_id in PAL_COMMAND_NAME_OVERRIDES:
            name = PAL_COMMAND_NAME_OVERRIDES[rom_id]
            is_sys = False
        if not name or is_sys:
            continue
        # Ignorar cadenas de debug japonesas fuera de los overrides conocidos
        if any("\u3040" <= ch <= "\u30ff" or "\u4e00" <= ch <= "\u9fff" for ch in name):
            continue
        desc, _ = _read_command_string(cstr, desc_slot, max_slots=4)

        pt_cost = rec[4]
        base_power = rec[6]
        foul_rate = rec[7]
        element_id = rec[8]
        element = ELEMENT_MAP.get(element_id)
        partners = rec[10]
        sub_type = rec[14]      # en PARADA: 0 = atajo, 1 = despeje, 2 = despeje especial
        special_flag = rec[15]  # 0x01 = tiro lejano (L en TIRO), 0x02 = bloqueo de tiro (B en BLOQUEO), 0x04 = contra/remate en TIRO
        is_long_shot = (cmd_type == 7) and bool(special_flag & 0x01)
        is_shot_block = (cmd_type == 6) and bool(special_flag & 0x02)
        special_tag = "L" if is_long_shot else ("B" if is_shot_block else None)
        evo_group_id = rec[16]
        evo_curve = evolution_curves.get(str(evo_group_id))
        anim_base_id = struct.unpack_from("<I", rec, 24)[0]

        base_slug = slugify(name, fallback=f"cmd-{rom_id}")
        if base_slug in used_slugs:
            used_slugs[base_slug] += 1
            unique_slug = f"{base_slug}-{rom_id}"
        else:
            used_slugs[base_slug] = 1
            unique_slug = base_slug

        entry: Dict[str, Any] = {
            "romId": rom_id,
            "id": unique_slug,
            "name": name,
            "description": desc,
            "type": COMMAND_TYPE_MAP[cmd_type],
            "element": element,
            "basePower": base_power,
            "ptCost": pt_cost,
            "foulRate": foul_rate,
            "partners": partners,
            "subType": sub_type,
            "specialFlag": special_flag,
            "isLongShot": is_long_shot,
            "isShotBlock": is_shot_block,
            "specialTag": special_tag,
            "animBaseId": anim_base_id if anim_base_id > 0 else None,
            "evolutionGroupId": evo_group_id if evo_curve else None,
            "evolutionFamily": evo_curve["family"] if evo_curve else None,
            "maxEvolutionStage": evo_curve["maxStage"] if evo_curve else 1,
        }

        by_rom_id[rom_id] = entry

        if cmd_type in (5, 6, 7, 8):
            hissatsu_list.append(entry)
        elif cmd_type == 9:
            skills_list.append(entry)
        else:
            basic_commands.append(entry)

    payload = {
        "meta": {
            "source": "logic/sp/command.dat + command.STR + logic/lvup_command.dat",
            "totalRecords": count,
            "hissatsuCount": len(hissatsu_list),
            "skillsCount": len(skills_list),
            "basicCommandsCount": len(basic_commands),
            "note": (
                "basePower es el valor bruto de IE2 (command.dat byte 6). "
                "La evolución suma evolutionCurves[evolutionGroupId].stages[stage-1].powerBonus."
            ),
        },
        "evolutionCurves": evolution_curves,
        "hissatsu": hissatsu_list,
        "skills": skills_list,
        "basicCommands": basic_commands,
    }
    return payload, by_rom_id


def _load_schools(rom_dir: Path) -> Dict[int, str]:
    """Lee nombres de escuelas/equipos de logic/sp/schinfo.dat (bloques de 48 B)."""
    path = rom_dir / "logic" / "sp" / "schinfo.dat"
    if not path.exists():
        return {}
    data = path.read_bytes()
    schools: Dict[int, str] = {}
    stride = 48
    for i in range(len(data) // stride):
        text, is_sys = decode_ie2_text(data[i * stride : (i + 1) * stride])
        if text and not is_sys:
            schools[i] = text
    return schools


ALIUS_TEAM_IDS = {31, 32, 33, 34, 41, 47, 48, 49}
# Jugadores canónicos del Instituto Raimon (el resto de schoolId==1 son fichajes/ojeadores)
RAIMON_CANONICAL_ROM_IDS = {
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    1024, 1025, 1030, 1031,
    1619, 1620, 1621,
    2063,
}
SCOUTS_TEAM_ID = 999
SCOUTS_TEAM_NAME = "Fichajes / Libres"

# Alias populares en español (anime/comunidad ES) cuando el juego usa otro apodo/nombre
SPANISH_SEARCH_ALIASES: Dict[str, List[str]] = {
    "aphrodite": ["Aphrodi", "Byron Love"],
    "byron love": ["Aphrodi", "Aphrodite"],
    "torch": ["Burn", "Nagumo", "Claude Beacons"],
    "gazelle": ["Suzuno", "Bryce Whitingale"],
    "xene": ["Gran", "Xavier", "Xavier Foster", "Hiroto"],
    "janus": ["Reize", "Jordan", "Jordan Greenway"],
    "dvalin": ["Desarm", "Dave", "Dave Quagmire"],
    "bellatrix": ["Ulvida", "Isabelle", "Isabelle Trick"],
    "scott banyan": ["Scotty"],
    "shawn froste": ["Fubuki", "Shawn"],
    "axel blaze": ["Gouenji"],
    "mark evans": ["Endou"],
    "jude sharp": ["Kidou"],
    "darren lachance": ["Tachimukai", "Darren"],
    "victoria vanguard": ["Tori"],
    "hurley kane": ["Tsunami", "Hurley"],
    "sue hartland": ["Rika", "Sue"],
    "seymour hillman": ["Hibiki", "Hillman", "Hitman"],
    "erik eagle": ["Ichinose", "Erik"],
    "bobby shearer": ["Domon", "Bobby"],
    "nathan swift": ["Kazemaru", "Nathan"],
    "jack wallside": ["Kabeyama", "Jack"],
    "kevin dragonfly": ["Someoka", "Kevin"],
    "david samford": ["Sakuma", "Samford"],
    "joseph king": ["Genda", "King"],
    "canon evans": ["Kanon", "Canon"],
    "hidetoshi nakata": ["Nakata"],
}


def _extract_canonical_teams(
    rom_dir: Path,
    schools: Dict[int, str],
    players: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Extrae todos los equipos reales de IE2 combinando schinfo.dat + team.pkb."""
    by_unitno: Dict[int, Dict[str, Any]] = {p["unitNo"]: p for p in players}
    team_names: Dict[int, str] = {}
    team_members: Dict[int, set[int]] = {}

    # 1. Sembrar desde schinfo.dat (33 escuelas/equipos oficiales)
    for sid, sname in schools.items():
        if sid <= 0:
            continue
        team_names[sid] = sname
        team_members.setdefault(sid, set())

    # 2. Leer team.pkb para nombres completos y plantillas exactas (equipos canónicos id 1..50)
    pkb_path = rom_dir / "logic" / "sp" / "team.pkb"
    pkh_path = rom_dir / "logic" / "sp" / "team.pkh"
    if pkb_path.exists() and pkh_path.exists():
        arc = PkbArchive(pkh_path, pkb_path)
        for idx in range(len(arc)):
            eid = arc.entries[idx].entry_id
            if not (1 <= eid <= 50):
                continue
            raw = arc.read_entry(idx)
            if len(raw) < 192:
                continue
            tname, is_sys = decode_ie2_text(raw[0:32])
            if not tname or is_sys or tname == "???":
                continue
            # Preferir el nombre más descriptivo (p. ej. "Veteranos Inazuma" o "Royal Academy Redux")
            if eid not in team_names or len(tname) > len(team_names[eid]):
                if eid == 38 and eid in team_names:
                    pass  # Mantener "Royal Academy Redux" completo en lugar de "Royal Academy Rdx."
                else:
                    team_names[eid] = tname
            team_members.setdefault(eid, set())
            for slot in range(16):
                u0 = struct.unpack_from("<H", raw, 64 + slot * 8)[0]
                if u0 and u0 in by_unitno:
                    team_members[eid].add(by_unitno[u0]["romId"])

    # 3. Asegurar miembros canónicos de Raimon y asociar jugadores por schoolId
    team_members.setdefault(1, set()).update(
        p["romId"] for p in players if p["romId"] in RAIMON_CANONICAL_ROM_IDS
    )
    for p in players:
        sid = p["schoolId"]
        if sid > 1 and sid in team_names:
            team_members.setdefault(sid, set()).add(p["romId"])

    # 4. Asignar teamIds/teamNames a cada jugador; quienes no estén en ningún equipo canónico van a Fichajes / Libres
    player_to_teams: Dict[int, List[int]] = {}
    for tid, members in team_members.items():
        for rid in members:
            player_to_teams.setdefault(rid, []).append(tid)

    scouts_members: set[int] = set()
    for p in players:
        tids = sorted(player_to_teams.get(p["romId"], []))
        if not tids:
            tids = [SCOUTS_TEAM_ID]
            scouts_members.add(p["romId"])
        p["teamIds"] = tids
        p["teamNames"] = [
            SCOUTS_TEAM_NAME if tid == SCOUTS_TEAM_ID else team_names.get(tid, "")
            for tid in tids
        ]
        # Añadir alias de búsqueda en español si aplican
        aliases: List[str] = []
        for key in (p["name"].lower(), p["shortName"].lower()):
            for alias in SPANISH_SEARCH_ALIASES.get(key, []):
                if alias not in aliases and alias.lower() not in (p["name"].lower(), p["shortName"].lower()):
                    aliases.append(alias)
        p["aliases"] = aliases

    teams_list: List[Dict[str, Any]] = []
    for tid, members in sorted(team_members.items()):
        if not members:
            continue
        group = "alius" if tid in ALIUS_TEAM_IDS else "historia"
        teams_list.append(
            {
                "id": tid,
                "name": team_names[tid],
                "group": group,
                "playerCount": len(members),
            }
        )

    # Ordenar alfabéticamente dentro de cada grupo (manteniendo Raimon primero en historia)
    teams_list.sort(
        key=lambda t: (
            0 if t["group"] == "historia" else 1,
            0 if t["id"] == 1 else 1,
            t["name"].lower(),
        )
    )

    if scouts_members:
        teams_list.append(
            {
                "id": SCOUTS_TEAM_ID,
                "name": SCOUTS_TEAM_NAME,
                "group": "otros",
                "playerCount": len(scouts_members),
            }
        )

    return teams_list


def _load_growth_curves(rom_dir: Path) -> List[List[int]]:
    """Lee las 6 curvas de crecimiento de stats (niveles 1..99) de logic/status_up.dat."""
    data = (rom_dir / "logic" / "status_up.dat").read_bytes()
    return [list(data[row * 104 : row * 104 + 99]) for row in range(6)]


def _load_exp_table(rom_dir: Path) -> List[int]:
    """Lee la tabla de EXP por nivel (99 u32) de logic/lvup_exp.dat."""
    data = (rom_dir / "logic" / "lvup_exp.dat").read_bytes()
    if len(data) < 99 * 4:
        return []
    return list(struct.unpack_from("<99I", data, 0))


def compute_stat_at_level(min_val: int, max_val: int, growth_type: int, level: int, curves: List[List[int]]) -> int:
    """Calcula el valor exacto de una estadística de IE2 a un nivel concreto (1..99)."""
    lv = max(1, min(99, level))
    curve = curves[growth_type] if 0 <= growth_type < len(curves) else curves[0]
    pct = curve[lv - 1]
    return min_val + ((max_val - min_val) * pct) // 100


def extract_players(
    rom_dir: Path,
    commands_by_id: Dict[int, Dict[str, Any]],
) -> Tuple[Dict[str, Any], Dict[int, Dict[str, Any]]]:
    """Extrae los jugadores jugables desde unitbase.dat + unitbase.STR + unitstat.dat."""
    ub_dat = (rom_dir / "logic" / "sp" / "unitbase.dat").read_bytes()
    ub_str = (rom_dir / "logic" / "sp" / "unitbase.STR").read_bytes()
    us_dat = (rom_dir / "logic" / "sp" / "unitstat.dat").read_bytes()
    uno_dat = (rom_dir / "logic" / "sp" / "unitno.dat").read_bytes()
    usch_dat = (rom_dir / "logic" / "sp" / "uschool.dat").read_bytes()

    schools = _load_schools(rom_dir)
    growth_curves = _load_growth_curves(rom_dir)
    exp_table = _load_exp_table(rom_dir)

    total_slots = len(ub_dat) // 96
    players: List[Dict[str, Any]] = []
    by_rom_id: Dict[int, Dict[str, Any]] = {}
    used_slugs: Dict[str, int] = {}

    for rom_id in range(total_slots):
        ub = ub_dat[rom_id * 96 : (rom_id + 1) * 96]
        us = us_dat[rom_id * 80 : (rom_id + 1) * 80]

        name, is_sys = decode_ie2_text(ub[0:32])
        if not name or is_sys:
            continue

        short_name, _ = decode_ie2_text(ub[32:64])
        if not short_name:
            short_name = name.split()[0]

        desc, desc_sys = decode_ie2_text(ub_str[rom_id * 128 : (rom_id + 1) * 128])
        if desc_sys:
            desc = ""

        role_raw = ub[85]
        role = ROLE_NIBBLE_MAP.get(role_raw & 0xF0)
        element_id = ub[90]
        element = ELEMENT_MAP.get(element_id)

        pe_min, pe_max, pe_growth = struct.unpack_from("<HHH", us, 0)
        pt_min, pt_max, pt_growth = struct.unpack_from("<HHH", us, 8)
        if role is None or element is None or pe_max <= 1:
            continue

        stat_keys = ("tiro", "fisico", "defensa", "control", "rapidez", "valor", "aguante")
        stats_min: Dict[str, int] = {"pe": pe_min, "pt": pt_min}
        stats_max: Dict[str, int] = {"pe": pe_max, "pt": pt_max}
        stats_growth: Dict[str, int] = {"pe": pe_growth, "pt": pt_growth}

        for idx, key in enumerate(stat_keys):
            s_min, s_max, s_growth, _pad = struct.unpack_from("<BBBB", us, 16 + idx * 4)
            stats_min[key] = s_min
            stats_max[key] = s_max
            stats_growth[key] = s_growth

        stat_cap = struct.unpack_from("<H", us, 60)[0]
        sum_seven_max = sum(stats_max[k] for k in stat_keys)
        freedom = max(0, stat_cap - sum_seven_max)

        learnset: List[Dict[str, Any]] = []
        for slot in range(4):
            cmd_id, learn_lv = struct.unpack_from("<HH", us, 44 + slot * 4)
            if cmd_id == 0:
                continue
            cmd = commands_by_id.get(cmd_id)
            learnset.append(
                {
                    "commandId": cmd_id,
                    "id": cmd["id"] if cmd else f"cmd-{cmd_id}",
                    "name": cmd["name"] if cmd else f"Unknown #{cmd_id}",
                    "type": cmd["type"] if cmd else "UNKNOWN",
                    "element": cmd["element"] if cmd else None,
                    "basePower": cmd["basePower"] if cmd else 0,
                    "ptCost": cmd["ptCost"] if cmd else 0,
                    "evolutionGroupId": cmd["evolutionGroupId"] if cmd else None,
                    "learnLevel": learn_lv,
                    "isStoryUnlock": learn_lv >= 100,
                }
            )

        unit_no = struct.unpack_from("<H", uno_dat, rom_id * 2)[0]
        school_id = usch_dat[rom_id]

        face_id = struct.unpack_from("<H", ub, 68)[0]
        head_sprite_id = struct.unpack_from("<H", ub, 72)[0]
        body_sprite_id = struct.unpack_from("<H", ub, 74)[0]
        skin_tone = ub[76]
        gender_code = ub[82]
        body_size_code = ub[83]

        base_slug = slugify(name, fallback=f"player-{rom_id}")
        if base_slug in used_slugs:
            used_slugs[base_slug] += 1
            unique_slug = f"{base_slug}-{rom_id}"
        else:
            used_slugs[base_slug] = 1
            unique_slug = base_slug

        player_obj: Dict[str, Any] = {
            "romId": rom_id,
            "unitNo": unit_no,
            "id": unique_slug,
            "name": name,
            "shortName": short_name,
            "description": desc,
            "role": role,
            "element": element,
            "gender": "F" if gender_code == 2 else "M",
            "schoolId": school_id,
            "schoolName": schools.get(school_id, ""),
            "statsMin": stats_min,
            "statsMax": stats_max,
            "statsGrowth": stats_growth,
            "statCap": stat_cap,
            "freedom": freedom,
            "learnset": learnset,
            "assets": {
                "faceId": face_id,
                "faceFile": f"face_{face_id}.png",
                "headSpriteId": head_sprite_id,
                "bodySpriteId": body_sprite_id,
                "skinTone": skin_tone,
                "bodySize": body_size_code,
            },
        }

        players.append(player_obj)
        by_rom_id[rom_id] = player_obj

    teams = _extract_canonical_teams(rom_dir, schools, players)

    payload = {
        "meta": {
            "source": "logic/sp/unitbase.dat + unitbase.STR + unitstat.dat + unitno.dat + uschool.dat + schinfo.dat + team.pkb",
            "totalSlotsInRom": total_slots,
            "playablePlayersCount": len(players),
            "teamsCount": len(teams),
            "statOrder": ["tiro", "fisico", "defensa", "control", "rapidez", "valor", "aguante"],
            "levelStatFormula": "min + floor((max - min) * growthCurves[growthType][level - 1] / 100)",
        },
        "growthCurves": growth_curves,
        "expTable": exp_table,
        "teams": teams,
        "players": players,
    }
    return payload, by_rom_id


def extract_formations(rom_dir: Path) -> Dict[str, Any]:
    """Extrae las 42 formaciones desde logic/fmt.pkb + logic/fmt.pkh."""
    arc = PkbArchive(rom_dir / "logic" / "fmt.pkh", rom_dir / "logic" / "fmt.pkb")
    formations: List[Dict[str, Any]] = []

    for idx in range(len(arc)):
        raw = arc.read_entry(idx)
        if len(raw) < 1568:
            continue
        raw_name, _ = decode_ie2_text(raw[5:37], prefer_sjis=True)
        norm_name = normalize_fullwidth_ascii(raw_name) if raw_name else f"Formation {idx}"

        slots: List[Dict[str, Any]] = []
        for p in range(11):
            off = 64 + p * 136
            role_code = raw[off]
            x_raw, y_raw = struct.unpack_from("<ii", raw, off + 8)
            slots.append(
                {
                    "slot": p,
                    "role": FMT_ROLE_MAP.get(role_code, "MC"),
                    "xRaw": x_raw,
                    "yRaw": y_raw,
                    "x": round(max(0.0, min(1.0, x_raw / 4096.0)), 4),
                    "y": round(max(0.0, min(1.0, y_raw / 4096.0)), 4),
                }
            )

        formations.append(
            {
                "romId": idx,
                "entryId": arc.entries[idx].entry_id,
                "id": slugify(f"{norm_name}-{idx}", fallback=f"fmt-{idx}"),
                "name": norm_name,
                "rawName": raw_name,
                "isMinigame": "ミニゲーム" in raw_name,
                "positions": slots,
            }
        )

    return {
        "meta": {
            "source": "logic/fmt.pkb + fmt.pkh",
            "count": len(formations),
            "coordinateSpace": "x, y normalizados a [0..1] desde 0..4096 (x=0.5 centro, y=1.0 portería propia, y=0.0 portería rival)",
        },
        "formations": formations,
    }


def run_extract_db(rom_dir: Path, out_data_dir: Path, *, verify: bool = True) -> Dict[str, Any]:
    """Ejecuta la extracción PvP (hissatsu.json, players.json, formations.json)."""
    out_data_dir.mkdir(parents=True, exist_ok=True)

    # Limpiar teams.json antiguo si quedó de pruebas previas (alcance 100% PvP sin modo historia)
    stale_teams = out_data_dir / "teams.json"
    if stale_teams.exists():
        stale_teams.unlink()

    nftr_info = inspect_nftr_cmaps(rom_dir / "font" / "FONT12.NFTR")
    if not nftr_info["has_pal_range"]:
        print("[AVISO] FONT12.NFTR no contiene el rango CMAP PAL 0xA1..0xDF; revisa la región de la ROM.")

    hissatsu_payload, commands_by_id = extract_hissatsu(rom_dir)
    players_payload, _players_by_rom_id = extract_players(rom_dir, commands_by_id)
    formations_payload = extract_formations(rom_dir)

    outputs = {
        "hissatsu.json": hissatsu_payload,
        "players.json": players_payload,
        "formations.json": formations_payload,
    }

    for filename, payload in outputs.items():
        target = out_data_dir / filename
        target.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"  [OK] {target} ({target.stat().st_size:,} B)")

    if verify:
        _print_evolution_summary(hissatsu_payload)

    return outputs


def _print_evolution_summary(hissatsu_payload: Dict[str, Any]) -> None:
    """Muestra las 6 curvas de evolución reales de IE2."""
    print("\n=== EVOLUCIONES DE SUPERTÉCNICAS (lvup_command.dat) ===")
    for gid, curve in hissatsu_payload["evolutionCurves"].items():
        stages_txt = " -> ".join(
            f"{s['label'] or 'Base'} (+{s['powerBonus']}, {s['usesRequired']} usos)"
            for s in curve["stages"]
        )
        cnt = sum(1 for h in hissatsu_payload["hissatsu"] if h["evolutionGroupId"] == curve["groupId"])
        print(f"  Grupo {gid:>3s} [{curve['family']:5s}, {cnt:3d} técnicas]: {stages_txt}")
