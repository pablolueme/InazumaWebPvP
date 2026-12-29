"""Extractor sincronizado de SFX de Inazuma Eleven 2 (NDS -> MP3 128 kbps + manifest.json).

Lee `data_iz/sound/sp/sound.pkh` + `sound.pkb` (Procyon Studio DSE `sedl` + `swdl`:
`wavi`, `prgi`, `pcmd` en NDS IMA-ADPCM / PCM16 / PCM8) y `data_iz/script/act.pkb` (`SSD\\0`).

Mejoras clave:
  - Decodifica las secuencias reales `SEDL` (`trk ` + `PRGI` splits) y los eventos `0x3015` de `act.pkb`
    para extraer los timestamps exactos (`t` en segundos, ganancia y pitch) de CADA efecto `3D_*`
    en las 240 cinemáticas (incluyendo ramas `main` y `fail` de portero y las 4 ramas de `10001`).
  - Normalización limpia a `-1 dB` peak (`0.891`) sin clipping (filtro DC pasa-altos + soft-knee
    para nivelar silbato y gol sin distorsión) y codificación MP3 128 kbps @ 44.1 kHz.
  - Conserva intacto `pass_kick` (`2D_000.SED`, slot 3) y selecciona muestras limpias sin bucle
    cortado para duelo, robo, bloqueo, silbato y gol.
  - NO extrae voces (`V*.SAD` / `mbv_c*`) ni música secuenciada (`*.SMD`).
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import shutil
import struct
import subprocess
import sys
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import numpy as np

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "tools" / "ie2-extract"))

from lib.pkb import PkbArchive, maybe_decompress_lz10  # noqa: E402

DEFAULT_ROM_DIR = Path(r"C:\Users\pablo\Downloads\allina\root\data_iz")
DEFAULT_OUT_DIR = PROJECT_ROOT / "public" / "assets" / "ie2" / "audio"

IMA_INDEX_TABLE = (-1, -1, -1, -1, 2, 4, 6, 8)
IMA_STEP_TABLE = (
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31,
    34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
    157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658,
    724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024,
    3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899,
    15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
)

# Tabla oficial de esperas fijas Procyon DSE (0x80..0x8F) y longitudes de parámetros
DSE_FIXED_WAITS = (96, 72, 64, 48, 36, 32, 24, 18, 16, 12, 9, 8, 6, 4, 3, 2)
DSE_OP_LEN: Dict[int, int] = {
    0x90: 0, 0x91: 1, 0x92: 1, 0x93: 2, 0x94: 3, 0x95: 1,
    0x98: 0, 0x99: 0, 0x9C: 1, 0x9D: 0, 0x9E: 0,
    0xA0: 1, 0xA1: 1, 0xA4: 1, 0xA5: 1, 0xA8: 2, 0xA9: 1, 0xAA: 1, 0xAB: 1, 0xAC: 1,
    0xAF: 3, 0xB0: 0, 0xB1: 1, 0xB2: 1, 0xB3: 1, 0xB4: 2, 0xB5: 1, 0xB6: 1,
    0xBE: 1, 0xBF: 1, 0xC0: 0, 0xC3: 1,
    0xCB: 2, 0xD0: 1, 0xD1: 1, 0xD2: 1, 0xD3: 2, 0xD4: 3, 0xD5: 2, 0xD6: 2, 0xD7: 2, 0xD8: 2,
    0xDB: 1, 0xDC: 5, 0xDD: 4, 0xDE: 1, 0xDF: 1,
    0xE0: 1, 0xE1: 1, 0xE2: 3, 0xE3: 1, 0xE4: 3, 0xE5: 4,
    0xE7: 1, 0xE8: 1, 0xE9: 1, 0xEA: 3, 0xEB: 3, 0xEC: 5, 0xED: 4, 0xEE: 1, 0xEF: 1,
    0xF0: 5, 0xF1: 4, 0xF2: 2, 0xF3: 3, 0xF6: 1, 0xF8: 1,
}

# Mapa curado de SFX básicos del juego (sin voces):
#   - `pass_kick` conserva EXACTAMENTE `("2D_000.SED", 3)` tal cual gustó en pruebas.
#   - `duel_alert` cambia de `2D_000` slot 14 (bucle recortado) a `2D_011` slot 3 (alerta limpia 0.23s).
#   - `steal_tackle` cambia a `2D_000` slot 15 (impacto limpio sin aspereza).
#   - (bank, slot, trim_leading_silence, target_rms_boost)
CORE_SFX_SPEC: Dict[str, Tuple[str, int, bool, float]] = {
    "whistle_start": ("2D_002.SED", 7, True, 0.30),
    "pass_kick": ("2D_000.SED", 3, False, 0.0),  # Intacto (sin alterar su carácter)
    "shot_kick": ("2D_000.SED", 2, False, 0.32),
    "duel_alert": ("2D_011.SED", 3, True, 0.30),
    "dribble_win": ("2D_000.SED", 13, True, 0.30),
    "steal_tackle": ("2D_000.SED", 15, False, 0.32),
    "block_impact": ("2D_000.SED", 12, False, 0.32),
    "goal_cheer": ("2D_013.SED", 7, True, 0.28),
    "ui_confirm": ("SY_000.SED", 144, True, 0.28),
    "ui_nav": ("SY_000.SED", 53, True, 0.26),
    "ui_cancel": ("SY_000.SED", 135, True, 0.26),
}


def decode_nds_ima_adpcm(raw: bytes) -> np.ndarray:
    """Decodifica un bloque NDS IMA-ADPCM (cabecera 4B: s16 pred, u8 step_idx, u8 pad)."""
    if len(raw) < 4:
        return np.zeros(0, dtype=np.int16)
    pred = struct.unpack_from("<h", raw, 0)[0]
    step_idx = max(0, min(88, raw[2]))
    out = np.empty(1 + (len(raw) - 4) * 2, dtype=np.int16)
    out[0] = pred
    pos = 1
    for b in raw[4:]:
        for nib in (b & 0x0F, (b >> 4) & 0x0F):
            step = IMA_STEP_TABLE[step_idx]
            diff = step >> 3
            if nib & 1:
                diff += step >> 2
            if nib & 2:
                diff += step >> 1
            if nib & 4:
                diff += step
            if nib & 8:
                pred -= diff
                if pred < -32768:
                    pred = -32768
            else:
                pred += diff
                if pred > 32767:
                    pred = 32767
            step_idx += IMA_INDEX_TABLE[nib & 7]
            if step_idx < 0:
                step_idx = 0
            elif step_idx > 88:
                step_idx = 88
            out[pos] = pred
            pos += 1
    return out


def decode_swdl_samples(swd: bytes) -> Dict[int, Tuple[int, np.ndarray]]:
    """Extrae todos los samples de un bloque Procyon SWDL -> {slot_id: (sample_rate, pcm_int16)}."""
    if len(swd) < 0x60 or swd[:4] != b"swdl":
        return {}
    nb_wavi = struct.unpack_from("<H", swd, 0x46)[0]
    wavi_off = swd.find(b"wavi", 0x40)
    pcmd_off = swd.find(b"pcmd", 0x40)
    if wavi_off < 0 or pcmd_off < 0:
        return {}
    wbase = wavi_off + 16
    pbase = pcmd_off + 16
    pcmd_sz = struct.unpack_from("<I", swd, pcmd_off + 12)[0]

    samples: Dict[int, Tuple[int, np.ndarray]] = {}
    for k in range(nb_wavi):
        if wbase + k * 2 + 2 > len(swd):
            break
        ptr = struct.unpack_from("<H", swd, wbase + k * 2)[0]
        if ptr == 0:
            continue
        so = wbase + ptr
        if so + 0x30 > len(swd):
            continue
        sid = struct.unpack_from("<H", swd, so + 2)[0]
        fmt = struct.unpack_from("<H", swd, so + 0x12)[0]
        rate, spos, lbeg, llen = struct.unpack_from("<IIII", swd, so + 0x20)
        byte_len = (lbeg + llen) * 4
        if rate < 4000 or rate > 96000 or byte_len <= 4 or spos + byte_len > pcmd_sz + 64:
            continue
        raw = swd[pbase + spos : pbase + spos + byte_len]
        if fmt == 0x0200:
            pcm = decode_nds_ima_adpcm(raw)
        elif fmt == 0x0100:
            pcm = np.frombuffer(raw[: (len(raw) // 2) * 2], dtype=np.int16).copy()
        elif fmt == 0x0000:
            pcm = (np.frombuffer(raw, dtype=np.int8).astype(np.int16)) << 8
        else:
            continue
        if len(pcm) > 64:
            samples[sid] = (rate, pcm)
    return samples


def parse_swdl_prgi(swd: bytes) -> Dict[int, List[Tuple[int, int, int, int, int, int, int]]]:
    """Parsea el bloque `prgi` de SWDL -> {prog_id: [(lowk, hik, smpl_id, rootk, ctune, smplvol, smplpan), ...]}."""
    if len(swd) < 0x60 or swd[:4] != b"swdl":
        return {}
    _nb_wavi, nb_prgi = struct.unpack_from("<HH", swd, 0x46)
    prgi_off = swd.find(b"prgi", 0x40)
    if prgi_off < 0:
        return {}
    pbase = prgi_off + 16
    progs: Dict[int, List[Tuple[int, int, int, int, int, int, int]]] = {}
    for k in range(nb_prgi):
        if pbase + k * 2 + 2 > len(swd):
            break
        ptr = struct.unpack_from("<H", swd, pbase + k * 2)[0]
        if ptr == 0:
            continue
        po = pbase + ptr
        if po + 0x60 > len(swd):
            continue
        pid, nsplits = struct.unpack_from("<HH", swd, po)
        splits: List[Tuple[int, int, int, int, int, int, int]] = []
        s0 = po + 0x60
        for si in range(nsplits):
            sp = s0 + si * 0x30
            if sp + 0x30 > len(swd):
                break
            lowk, hik = swd[sp + 4], swd[sp + 5]
            smpl_id = struct.unpack_from("<H", swd, sp + 0x12)[0]
            _ft, ct, rk, _kt, sv, spn = struct.unpack_from("<bbBbBB", swd, sp + 0x14)
            splits.append((lowk, hik, smpl_id, rk, ct, sv, spn))
        progs[pid] = splits
    return progs


def parse_sedl_sequence(
    sed: bytes,
    swd: bytes,
    seq_id: int,
    progs: Optional[Dict[int, List[Tuple[int, int, int, int, int, int, int]]]] = None,
) -> List[Dict[str, Any]]:
    """Decodifica una secuencia `seq_id` de un bloque Procyon `sedl` en eventos cronometrados:
    `[{tSec, smplId, gain, pitch, durSec}, ...]`.
    """
    if len(sed) < 0x42 or sed[:4] != b"sedl":
        return []
    nb_seq = struct.unpack_from("<H", sed, 0x30)[0]
    first_trk = sed.find(b"trk ")
    if first_trk < 0 or seq_id < 0 or seq_id >= nb_seq or 0x40 + seq_id * 2 + 2 > first_trk:
        return []
    rel = struct.unpack_from("<H", sed, 0x40 + seq_id * 2)[0]
    if rel == 0:
        return []

    seq_off = 0x30 + rel
    eoc_off = sed.find(b"eoc ", seq_off)
    if eoc_off < 0:
        eoc_off = len(sed)

    if progs is None:
        progs = parse_swdl_prgi(swd)

    events: List[Dict[str, Any]] = []
    tp = seq_off
    while 0 <= tp < eoc_off:
        tp = sed.find(b"trk ", tp, eoc_off)
        if tp < 0:
            break
        dlen = struct.unpack_from("<I", sed, tp + 12)[0]
        data = sed[tp + 16 : tp + 16 + dlen]
        p = 4
        n = len(data)
        tick = 0
        last_wait = 0
        octave = 4
        prog = 0
        vol = 127
        expr = 127
        tempo = 120

        while p < n:
            op = data[p]
            p += 1
            if op < 0x80:
                vel = op
                if p >= n:
                    break
                param = data[p]
                p += 1
                n_dur = (param >> 6) & 3
                oct_mod = ((param >> 4) & 3) - 2
                note_in_oct = param & 0x0F
                octave += oct_mod
                midi_key = octave * 12 + note_in_oct
                # En Procyon DSE, la duración de nota (1-3 bytes) es BIG-ENDIAN
                dur = 0
                for _ in range(n_dur):
                    if p < n:
                        dur = (dur << 8) | data[p]
                        p += 1

                splits = progs.get(prog, [])
                matched = [sp for sp in splits if sp[0] <= midi_key <= sp[1]]
                seen_smpl: Set[int] = set()
                for _lowk, _hik, smpl_id, rk, ct, sv, _spn in matched:
                    if smpl_id in seen_smpl:
                        continue
                    seen_smpl.add(smpl_id)
                    semi = (midi_key - rk) + (ct if len(matched) == 1 else 0)
                    pitch = round(max(0.5, min(2.0, 2.0 ** (semi / 12.0))), 4)
                    gain = round(max(0.15, min(1.0, (vel / 127.0) * (vol / 127.0) * (expr / 127.0) * (sv / 127.0))), 3)
                    ticks_per_sec = 48.0 * max(40, tempo) / 60.0
                    t_sec = round(tick / ticks_per_sec, 3)
                    dur_sec = round(dur / ticks_per_sec, 3) if 0 < dur < 0x800000 else 0.0
                    events.append(
                        {
                            "tSec": t_sec,
                            "smplId": smpl_id,
                            "gain": gain,
                            "pitch": pitch,
                            "durSec": dur_sec,
                        }
                    )
            elif 0x80 <= op <= 0x8F:
                last_wait = DSE_FIXED_WAITS[op - 0x80]
                tick += last_wait
            elif op == 0x90:
                tick += last_wait
            elif op == 0x91:
                if p < n:
                    last_wait += struct.unpack("<b", bytes([data[p]]))[0]
                    p += 1
                tick += max(0, last_wait)
            elif op == 0x92:
                if p < n:
                    last_wait = data[p]
                    p += 1
                tick += last_wait
            elif op == 0x93:
                # En Procyon DSE, Wait2Bytes (0x93) es LITTLE-ENDIAN
                if p + 1 < n:
                    last_wait = data[p] | (data[p + 1] << 8)
                    p += 2
                tick += last_wait
            elif op == 0x94:
                if p + 2 < n:
                    last_wait = data[p] | (data[p + 1] << 8) | (data[p + 2] << 16)
                    p += 3
                tick += last_wait
            elif op == 0x95:
                if p < n:
                    p += 1
            elif op == 0x98:
                break
            elif op == 0xA0:
                if p < n:
                    octave = data[p]
                    p += 1
            elif op == 0xA4:
                if p < n:
                    tempo = data[p]
                    p += 1
            elif op == 0xAC:
                if p < n:
                    prog = data[p]
                    p += 1
            elif op == 0xE0:
                if p < n:
                    vol = data[p]
                    p += 1
            elif op == 0xE3:
                if p < n:
                    expr = data[p]
                    p += 1
            elif op in DSE_OP_LEN:
                p += DSE_OP_LEN[op]
            else:
                break
        tp += 16 + max(4, dlen)

    events.sort(key=lambda e: (e["tSec"], e["smplId"]))
    return events


def parse_act_sound_plan(
    act_data: bytes,
    valid_banks: Set[str],
    is_normal_duel_10001: bool = False,
) -> Dict[str, List[Tuple[str, int, float]]]:
    """Extrae de `act.pkb` (`SSD\\0`) los triggers `0x3015` por rama:
    `branchName -> [(bankName, seqId, offsetSec), ...]`.
    """
    if len(act_data) < 0x20 or act_data[:4] != b"SSD\x00":
        return {}
    _vmaj, _vmin, _fsz, rec_cnt, _str_cnt, rec_bytes, _str_bytes = struct.unpack_from("<HHIHHII", act_data, 4)
    str_base = 0x20 + rec_bytes
    strs_by_rid: Dict[int, List[str]] = {}
    pos = str_base
    while pos + 8 <= len(act_data):
        rid, _aidx, csz = struct.unpack_from("<HHI", act_data, pos)
        if csz < 8 or pos + csz > len(act_data):
            break
        s = act_data[pos + 8 : pos + csz].split(b"\x00", 1)[0].decode("ascii", errors="replace")
        strs_by_rid.setdefault(rid, []).append(s)
        pos += csz

    loaded_banks: Dict[int, str] = {}
    plan: Dict[str, List[Tuple[str, int, float]]] = {}
    cur_branch = "main"
    cur_cut: Optional[str] = None
    cur_wait_60hz = 0

    DUEL_CUT_TO_BRANCH = {
        "c1vs1_l0_c0": "main",
        "c1vs1_r0_c0": "dribble_right",
        "c1vs1_l1_c0": "steal_left",
        "c1vs1_r1_c0": "steal_right",
    }

    pos = 0x20
    for _ in range(rec_cnt):
        ridx, rsz, op, _ah = struct.unpack_from("<HHHH", act_data, pos)
        cnt = (rsz - 8) // 4
        args = struct.unpack_from(f"<{cnt}I", act_data, pos + 8) if cnt else ()
        if op == 0x3014:
            slot = args[1] if len(args) > 1 else 0
            slist = strs_by_rid.get(ridx, [])
            if slist:
                loaded_banks[slot] = slist[0]
        elif op == 0x4005:
            slist = strs_by_rid.get(ridx, [])
            if slist:
                cur_branch = "fail" if slist[0].endswith("_1") else "main"
                cur_wait_60hz = 0
        elif op == 0x3048:
            slist = strs_by_rid.get(ridx, [])
            if slist:
                cur_cut = slist[0]
                cur_wait_60hz = 0
        elif op == 0x6014:
            if len(args) >= 2 and args[0] == 1:
                cur_wait_60hz = int(args[1])
        elif op == 0x3015:
            slot = args[1] if len(args) > 1 else 0
            seq_id = int(args[2]) if len(args) > 2 else -1
            bname = loaded_banks.get(slot)
            if is_normal_duel_10001:
                branch_key = DUEL_CUT_TO_BRANCH.get(cur_cut or "")
                if branch_key and bname and f"{bname}.SED" in valid_banks:
                    plan.setdefault(branch_key, []).append((bname, seq_id, round(cur_wait_60hz / 60.0, 3)))
            else:
                if bname and f"{bname}.SED" in valid_banks and bname != "3D_000":
                    # Para técnicas normales, el `0x3015` de cada rama se dispara justo antes de `00_cm` (t = 0.0)
                    # (y evita sobreescribir la variante principal si hay bloque `3D_3490` de Darren)
                    existing = plan.get(cur_branch)
                    if not existing:
                        plan[cur_branch] = [(bname, seq_id, 0.0)]
                    elif existing[0][0].startswith("3D_34") and not bname.startswith("3D_34"):
                        # Preferir el banco estándar (Mark) sobre la variante Darren si ambos existen en el mismo script
                        plan[cur_branch] = [(bname, seq_id, 0.0)]
        pos += rsz

    return plan


def normalize_pcm(
    pcm: np.ndarray,
    target_peak: float = 0.891,  # -1.0 dBFS exacto sin clipping
    max_seconds: Optional[float] = None,
    rate: int = 32728,
    trim_leading_silence: bool = False,
    target_rms: float = 0.0,
) -> np.ndarray:
    """Normaliza limpiamente a -1 dB peak, elimina DC drift, recorta silencio inicial opcional y evita clics."""
    if len(pcm) == 0:
        return pcm
    if max_seconds is not None:
        max_n = int(rate * max_seconds)
        if len(pcm) > max_n:
            pcm = pcm[:max_n].copy()

    f = pcm.astype(np.float32) / 32768.0

    # Eliminar DC offset sin tocar subgraves audibles
    f -= float(np.mean(f))

    # Recortar silencio inicial muerto (> 12 ms por debajo de -36 dB) para respuesta instantánea
    if trim_leading_silence and len(f) > int(rate * 0.03):
        abs_f = np.abs(f)
        peak0 = float(np.max(abs_f))
        if peak0 > 1e-4:
            nz = np.flatnonzero(abs_f > peak0 * 0.02)
            if len(nz) > 0:
                lead = max(0, int(nz[0]) - int(rate * 0.004))
                if lead > int(rate * 0.01):
                    f = f[lead:]

    # Nivelación suave de sonoridad (RMS) con limitador soft-knee tanh para evitar sonidos flojos sin clipping
    if target_rms > 0.0 and len(f) > 64:
        rms = float(np.sqrt(np.mean(f * f)))
        if 1e-4 < rms < target_rms:
            boost = min(2.4, target_rms / rms)
            f = f * boost
            # Soft-knee por encima de 0.72 para mantener transitorios limpios y cero distorsión dura
            knee = 0.72
            over = np.abs(f) > knee
            if np.any(over):
                sgn = np.sign(f[over])
                excess = (np.abs(f[over]) - knee) / (1.0 - knee)
                f[over] = sgn * (knee + (1.0 - knee) * np.tanh(excess))

    # Normalización final exacta a -1.0 dB peak (0.891)
    peak = float(np.max(np.abs(f))) if len(f) else 0.0
    if peak > 1e-4:
        f *= target_peak / peak

    # Micro fade-in (2 ms) solo si arranca lejos de cero para eliminar clics de inicio
    if len(f) > 64 and abs(float(f[0])) > 0.04:
        fin_n = min(len(f) // 8, int(rate * 0.002))
        if fin_n > 2:
            f[:fin_n] *= np.linspace(0.0, 1.0, fin_n, dtype=np.float32)

    # Fade-out suave en los últimos 14 ms para eliminar clics de corte
    fade_n = min(len(f) // 4, int(rate * 0.014))
    if fade_n > 8:
        f[-fade_n:] *= np.linspace(1.0, 0.0, fade_n, dtype=np.float32)

    return np.clip(f * 32767.0, -32768, 32767).astype(np.int16)


def write_audio_file(out_stem: Path, rate: int, pcm: np.ndarray, ffmpeg_bin: Optional[str]) -> Path:
    """Escribe MP3 128 kbps @ 44.1 kHz limpio vía ffmpeg (o WAV PCM16 como fallback)."""
    out_stem.parent.mkdir(parents=True, exist_ok=True)
    wav_path = out_stem.with_suffix(".wav")
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        wf.writeframes(pcm.tobytes())

    if ffmpeg_bin:
        mp3_path = out_stem.with_suffix(".mp3")
        res = subprocess.run(
            [
                ffmpeg_bin,
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(wav_path),
                "-ac",
                "1",
                "-ar",
                "44100",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "128k",
                str(mp3_path),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if res.returncode == 0 and mp3_path.exists() and mp3_path.stat().st_size > 256:
            wav_path.unlink(missing_ok=True)
            return mp3_path
    return wav_path


def build_double_whistle(rate: int, single_whistle: np.ndarray) -> np.ndarray:
    """Construye el silbato doble (descanso / final) limpio a partir del silbato real de la ROM."""
    short_len = min(len(single_whistle), int(rate * 0.22))
    gap = np.zeros(int(rate * 0.11), dtype=np.int16)
    first = normalize_pcm(single_whistle[:short_len].copy(), rate=rate, trim_leading_silence=True, target_rms=0.30)
    second = normalize_pcm(single_whistle.copy(), rate=rate, trim_leading_silence=True, target_rms=0.30)
    return np.concatenate([first, gap, second])


def main() -> None:
    parser = argparse.ArgumentParser(description="Extractor sincronizado de SFX IE2 (128kbps, sin voces)")
    parser.add_argument("--rom-dir", type=Path, default=DEFAULT_ROM_DIR)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--no-3d", action="store_true", help="Omitir SFX 3D_* de supertécnicas")
    args = parser.parse_args()

    rom_dir: Path = args.rom_dir
    out_dir: Path = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        cand = Path(r"C:\Users\pablo\Desktop\Script\ffmpeg-2025-10-09-git-469aad3897-essentials_build\bin\ffmpeg.exe")
        if cand.exists():
            ffmpeg_bin = str(cand)

    pkh = (rom_dir / "sound/sp/sound.pkh").read_bytes()
    pkb = (rom_dir / "sound/sp/sound.pkb").read_bytes()

    banks_full: Dict[str, Tuple[bytes, bytes]] = {}
    smd_count = 0
    for i in range(len(pkh) // 16):
        _h, off, sz, _u3 = struct.unpack_from("<4I", pkh, i * 16)
        blob = pkb[off : off + sz]
        if len(blob) < 16:
            continue
        o0, _o1, o2, _o3 = struct.unpack_from("<4I", blob, 0)
        magic = blob[o0 : o0 + 4]
        if magic == b"smdl":
            smd_count += 1
            continue
        if magic != b"sedl":
            continue
        fname = blob[o0 + 0x20 : o0 + 0x30].split(b"\x00", 1)[0].decode("ascii", errors="replace")
        # Nunca extraer voces
        if fname.lower().startswith("mbv") or fname.lower().startswith("v"):
            continue
        banks_full[fname] = (blob[o0:o2], blob[o2:])

    valid_bank_names = set(banks_full.keys())
    print(f"[audio] Bancos SED cargados: {len(banks_full)} (BGM SMD omitidos: {smd_count}, voces omitidas: 100%)")
    print(f"[audio] Encoder: {'ffmpeg MP3 128kbps 44.1kHz mono (-1dB peak)' if ffmpeg_bin else 'WAV PCM16'}")

    # Limpiar archivos antiguos en core/ y 3d/ para no dejar restos huérfanos
    for sub in ("core", "3d"):
        sub_dir = out_dir / sub
        if sub_dir.exists():
            for old_f in sub_dir.glob("*"):
                if old_f.is_file():
                    old_f.unlink(missing_ok=True)

    sfx_manifest: Dict[str, str] = {}
    jobs: List[Tuple[str, Path, int, np.ndarray, str]] = []

    # 1. Extraer los 12 SFX básicos curados (conservando `pass_kick` intacto)
    whistle_raw: Optional[Tuple[int, np.ndarray]] = None
    decoded_cache: Dict[str, Dict[int, Tuple[int, np.ndarray]]] = {}

    def get_bank_samples(bank_filename: str) -> Dict[int, Tuple[int, np.ndarray]]:
        if bank_filename not in decoded_cache:
            pair = banks_full.get(bank_filename)
            decoded_cache[bank_filename] = decode_swdl_samples(pair[1]) if pair else {}
        return decoded_cache[bank_filename]

    for key, (bank_name, slot_id, trim_sil, rms_tgt) in CORE_SFX_SPEC.items():
        samps = get_bank_samples(bank_name)
        if slot_id not in samps:
            continue
        rate, pcm = samps[slot_id]
        if key == "whistle_start":
            whistle_raw = (rate, pcm)
        pcm_clean = normalize_pcm(
            pcm,
            target_peak=0.891,
            max_seconds=2.6,
            rate=rate,
            trim_leading_silence=trim_sil,
            target_rms=rms_tgt,
        )
        jobs.append((key, out_dir / "core" / key, rate, pcm_clean, "core"))

    if whistle_raw is not None:
        w_rate, w_pcm = whistle_raw
        dbl = build_double_whistle(w_rate, w_pcm)
        jobs.append(("whistle_end", out_dir / "core" / "whistle_end", w_rate, dbl, "core"))

    # 2. Extraer líneas de tiempo sincronizadas por frame/segundo para TODAS las 240 cinemáticas 3D
    cutscene_timelines_raw: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    cutscene_primary_sample_key: Dict[str, str] = {}
    needed_3d_samples: Dict[str, Tuple[str, int]] = {}  # sampleKey -> (bankFilename, smplId)
    total_events_extracted = 0
    branches_with_fail = 0

    if not args.no_3d:
        manifest_3d_path = PROJECT_ROOT / "public/assets/ie2/cutscenes/manifest.json"
        cutscene_aids: List[int] = []
        if manifest_3d_path.exists():
            m3d = json.loads(manifest_3d_path.read_text(encoding="utf-8"))
            cutscene_aids = sorted(int(k) for k in m3d.get("cutscenes", {}).keys() if k.isdigit())

        act = PkbArchive(rom_dir / "script/act.pkh", rom_dir / "script/act.pkb")
        prgi_cache: Dict[str, Dict[int, List[Tuple[int, int, int, int, int, int, int]]]] = {}

        def get_prgi(bfn: str) -> Dict[int, List[Tuple[int, int, int, int, int, int, int]]]:
            if bfn not in prgi_cache:
                pair = banks_full.get(bfn)
                prgi_cache[bfn] = parse_swdl_prgi(pair[1]) if pair else {}
            return prgi_cache[bfn]

        for aid in cutscene_aids:
            raw_act = act.read_by_id(aid)
            if not raw_act:
                continue
            dec_act = maybe_decompress_lz10(raw_act)
            plan = parse_act_sound_plan(dec_act, valid_bank_names, is_normal_duel_10001=(aid == 10001))
            if not plan:
                continue

            aid_branches: Dict[str, List[Dict[str, Any]]] = {}
            for branch_name, seq_calls in plan.items():
                branch_events: List[Dict[str, Any]] = []
                for bcode, seq_id, base_offset_sec in seq_calls:
                    bfn = f"{bcode}.SED"
                    pair = banks_full.get(bfn)
                    if not pair:
                        continue
                    sed_bytes, swd_bytes = pair
                    samps = get_bank_samples(bfn)
                    parsed_ev = parse_sedl_sequence(sed_bytes, swd_bytes, seq_id, progs=get_prgi(bfn))
                    for ev in parsed_ev:
                        smpl_id = int(ev["smplId"])
                        if smpl_id not in samps:
                            continue
                        skey = f"{bcode}_s{smpl_id}"
                        needed_3d_samples[skey] = (bfn, smpl_id)
                        entry: Dict[str, Any] = {
                            "t": round(base_offset_sec + float(ev["tSec"]), 3),
                            "k": skey,
                        }
                        if abs(float(ev["gain"]) - 1.0) > 0.03:
                            entry["v"] = round(float(ev["gain"]), 2)
                        if abs(float(ev["pitch"]) - 1.0) > 0.015:
                            entry["p"] = round(float(ev["pitch"]), 3)
                        branch_events.append(entry)

                if branch_events:
                    branch_events.sort(key=lambda e: e["t"])
                    aid_branches[branch_name] = branch_events
                    total_events_extracted += len(branch_events)

            if aid_branches:
                cutscene_timelines_raw[str(aid)] = aid_branches
                if "fail" in aid_branches:
                    branches_with_fail += 1
                main_evs = aid_branches.get("main") or next(iter(aid_branches.values()))
                if main_evs:
                    cutscene_primary_sample_key[str(aid)] = main_evs[0]["k"]

        # Encolar todos los samples 3D únicos realmente referenciados por las 240 cinemáticas
        for skey, (bfn, smpl_id) in sorted(needed_3d_samples.items()):
            samps = get_bank_samples(bfn)
            if smpl_id not in samps:
                continue
            rate, pcm = samps[smpl_id]
            pcm_clean = normalize_pcm(
                pcm,
                target_peak=0.891,
                max_seconds=3.5,
                rate=rate,
                trim_leading_silence=False,  # Preservar timing exacto del sample dentro de la secuencia SEDL
                target_rms=0.26,
            )
            jobs.append((skey, out_dir / "3d" / skey, rate, pcm_clean, "3d"))

    # Ejecutar codificación MP3 128 kbps en paralelo
    def _run_job(job: Tuple[str, Path, int, np.ndarray, str]) -> Tuple[str, str, str, int]:
        key, stem, rate, pcm, kind = job
        out_path = write_audio_file(stem, rate, pcm, ffmpeg_bin)
        rel = out_path.relative_to(out_dir).as_posix()
        return key, kind, rel, out_path.stat().st_size

    total_bytes = 0
    core_count = 0
    fx3d_count = 0
    fx3d_files: Dict[str, str] = {}

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for key, kind, rel, sz in ex.map(_run_job, jobs):
            total_bytes += sz
            if kind == "core":
                sfx_manifest[key] = rel
                core_count += 1
            else:
                fx3d_files[key] = rel
                fx3d_count += 1

    # Resolver `k` -> ruta relativa `f` en cutsceneTimelines
    cutscene_timelines: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    for aid_str, branch_map in cutscene_timelines_raw.items():
        resolved_branches: Dict[str, List[Dict[str, Any]]] = {}
        for bname, evs in branch_map.items():
            resolved_evs: List[Dict[str, Any]] = []
            for ev in evs:
                rel = fx3d_files.get(ev["k"])
                if not rel:
                    continue
                item: Dict[str, Any] = {"t": ev["t"], "f": rel}
                if "v" in ev:
                    item["v"] = ev["v"]
                if "p" in ev:
                    item["p"] = ev["p"]
                resolved_evs.append(item)
            if resolved_evs:
                resolved_branches[bname] = resolved_evs
        if resolved_branches:
            cutscene_timelines[aid_str] = resolved_branches

    # Retrocompatibilidad: `cutsceneSfx` apunta al primer sample de cada cinemática
    cutscene_sfx_paths: Dict[str, str] = {
        aid_str: fx3d_files[skey]
        for aid_str, skey in cutscene_primary_sample_key.items()
        if skey in fx3d_files
    }

    manifest_payload: Dict[str, Any] = {
        "meta": {
            "coreSfxCount": core_count,
            "cutscene3dSampleCount": fx3d_count,
            "cutsceneSyncedCount": len(cutscene_timelines),
            "cutsceneFailSyncedCount": branches_with_fail,
            "cutsceneTotalTriggers": total_events_extracted,
            "bitrateKbps": 128 if ffmpeg_bin else 0,
            "sampleRateHz": 44100 if ffmpeg_bin else 32728,
            "totalBytes": total_bytes,
            "voicesIncluded": False,
            "note": "SFX IE2 sincronizados por evento SEDL + act.pkb (sin voces mbv_c*/V*.SAD ni BGM .SMD).",
        },
        "sfx": sfx_manifest,
        "cutsceneSfx": cutscene_sfx_paths,
        "cutsceneTimelines": cutscene_timelines,
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest_payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"
    )
    print(
        f"[OK] Extraídos {core_count} SFX básicos + {fx3d_count} muestras 3D_* "
        f"({len(cutscene_timelines)} cinemáticas sincronizadas, {branches_with_fail} ramas fail, "
        f"{total_events_extracted} triggers SE) | Peso total: {total_bytes / (1024 * 1024):.2f} MB"
    )


if __name__ == "__main__":
    main()
