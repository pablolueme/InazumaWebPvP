"""Extractor ligero de SFX de Inazuma Eleven 2 (NDS -> MP3/WAV + manifest.json).

Lee `data_iz/sound/sp/sound.pkh` + `sound.pkb` (Procyon Studio DSE `sedl` + `swdl`,
NDS IMA-ADPCM / PCM16 / PCM8) y `data_iz/script/act.pkb` para mapear efectos `3D_*`.

NO extrae voces (`V*.SAD` / `mbv_c*`) ni música secuenciada (`*.SMD`).
Salida (ignorada por .gitignore): `public/assets/ie2/audio/` + `manifest.json`.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import re
import shutil
import struct
import subprocess
import sys
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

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

# Mapa curado de SFX básicos del juego (sin voces)
CORE_SFX_SPEC: Dict[str, Tuple[str, int]] = {
    "whistle_start": ("2D_002.SED", 7),
    "pass_kick": ("2D_000.SED", 3),
    "shot_kick": ("2D_000.SED", 2),
    "duel_alert": ("2D_000.SED", 14),
    "dribble_win": ("2D_000.SED", 13),
    "steal_tackle": ("2D_000.SED", 16),
    "block_impact": ("2D_000.SED", 12),
    "goal_cheer": ("2D_013.SED", 7),
    "ui_confirm": ("SY_000.SED", 144),
    "ui_nav": ("SY_000.SED", 53),
    "ui_cancel": ("SY_000.SED", 135),
}


def decode_nds_ima_adpcm(raw: bytes) -> np.ndarray:
    """Decodifica un bloque NDS IMA-ADPCM (cabecera 4B: s16 pred, u8 step_idx, u8 pad)."""
    if len(raw) < 4:
        return np.zeros(0, dtype=np.int16)
    pred = struct.unpack_from("<h", raw, 0)[0]
    step_idx = max(0, min(88, raw[2]))
    out = np.empty((len(raw) - 4) * 2, dtype=np.int16)
    pos = 0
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


def normalize_pcm(pcm: np.ndarray, target_peak: float = 0.88, max_seconds: Optional[float] = None, rate: int = 32728) -> np.ndarray:
    """Normaliza suavemente con fade-out limpio al final para evitar clics."""
    if max_seconds is not None:
        max_n = int(rate * max_seconds)
        if len(pcm) > max_n:
            pcm = pcm[:max_n].copy()
    f = pcm.astype(np.float32) / 32768.0
    # Quitar DC offset
    f -= float(np.mean(f))
    peak = float(np.max(np.abs(f))) if len(f) else 0.0
    if peak > 1e-4:
        f *= min(1.8, target_peak / peak)
    # Fade-out suave últimos 18 ms
    fade_n = min(len(f) // 4, int(rate * 0.018))
    if fade_n > 8:
        f[-fade_n:] *= np.linspace(1.0, 0.0, fade_n, dtype=np.float32)
    return np.clip(f * 32767.0, -32768, 32767).astype(np.int16)


def write_audio_file(out_stem: Path, rate: int, pcm: np.ndarray, ffmpeg_bin: Optional[str]) -> Path:
    """Escribe .mp3 compacto vía ffmpeg si está disponible, o .wav PCM16 limpio como fallback."""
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
                "24000",
                "-b:a",
                "64k",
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
    """Construye un silbato doble auténtico (descanso / final) a partir del silbato real de la ROM."""
    short_len = min(len(single_whistle), int(rate * 0.24))
    gap = np.zeros(int(rate * 0.11), dtype=np.int16)
    first = normalize_pcm(single_whistle[:short_len].copy(), rate=rate)
    second = normalize_pcm(single_whistle.copy(), rate=rate)
    return np.concatenate([first, gap, second])


def pick_primary_3d_sample(samples: Dict[int, Tuple[int, np.ndarray]]) -> Optional[Tuple[int, np.ndarray]]:
    """Elige el sample principal más expresivo de un banco `3D_*.SED` (entre 0.35s y 3.0s)."""
    best_score = -1.0
    best_val: Optional[Tuple[int, np.ndarray]] = None
    for sid, (rate, pcm) in sorted(samples.items()):
        dur = len(pcm) / float(rate)
        if dur < 0.18:
            continue
        f = pcm.astype(np.float32) / 32768.0
        rms = float(np.sqrt(np.mean(f * f)))
        if rms < 0.04:
            continue
        # Preferir duración en rango 0.55s..2.2s y buena energía
        dur_bonus = 1.0 if 0.5 <= dur <= 2.3 else (0.7 if dur < 0.5 else 0.65)
        score = rms * dur_bonus * min(1.6, dur)
        if score > best_score:
            best_score = score
            best_val = (rate, pcm)
    return best_val


def main() -> None:
    parser = argparse.ArgumentParser(description="Extractor ligero de SFX IE2 (sin voces)")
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

    pkh_path = rom_dir / "sound/sp/sound.pkh"
    pkb_path = rom_dir / "sound/sp/sound.pkb"
    pkh = pkh_path.read_bytes()
    pkb = pkb_path.read_bytes()

    banks: Dict[str, bytes] = {}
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
        banks[fname] = blob[o2:]

    print(f"[audio] Bancos SED cargados: {len(banks)} (BGM SMD omitidos: {smd_count}, voces omitidas: 100%)")
    print(f"[audio] Encoder: {'ffmpeg MP3 64kbps mono' if ffmpeg_bin else 'WAV PCM16'}")

    sfx_manifest: Dict[str, str] = {}
    jobs: List[Tuple[str, Path, int, np.ndarray, str]] = []

    # 1. Extraer SFX básicos curados
    whistle_raw: Optional[Tuple[int, np.ndarray]] = None
    for key, (bank_name, slot_id) in CORE_SFX_SPEC.items():
        swd = banks.get(bank_name)
        if not swd:
            continue
        samps = decode_swdl_samples(swd)
        if slot_id not in samps:
            continue
        rate, pcm = samps[slot_id]
        if key == "whistle_start":
            whistle_raw = (rate, pcm)
        pcm_clean = normalize_pcm(pcm, target_peak=0.86, max_seconds=2.4, rate=rate)
        jobs.append((key, out_dir / "core" / key, rate, pcm_clean, "core"))

    if whistle_raw is not None:
        w_rate, w_pcm = whistle_raw
        dbl = build_double_whistle(w_rate, w_pcm)
        jobs.append(("whistle_end", out_dir / "core" / "whistle_end", w_rate, dbl, "core"))

    # 2. Mapear y extraer SFX directos `3D_*` referenciados por las 239 supertécnicas en act.pkb
    cutscene_sfx_map: Dict[str, str] = {}
    bank_to_key: Dict[str, str] = {}
    if not args.no_3d:
        manifest_3d_path = PROJECT_ROOT / "public/assets/ie2/cutscenes/manifest.json"
        cutscene_aids: List[int] = []
        if manifest_3d_path.exists():
            m3d = json.loads(manifest_3d_path.read_text(encoding="utf-8"))
            cutscene_aids = sorted(int(k) for k in m3d.get("cutscenes", {}).keys() if k.isdigit())

        act = PkbArchive(rom_dir / "script/act.pkh", rom_dir / "script/act.pkb")
        aid_to_bank: Dict[int, str] = {}
        for aid in cutscene_aids:
            raw_act = act.read_by_id(aid)
            if not raw_act:
                continue
            dec = maybe_decompress_lz10(raw_act)
            hits = [m.decode("ascii") for m in re.findall(rb"3D_[0-9A-Za-z_]+", dec)]
            chosen = next((h for h in hits if h != "3D_000" and f"{h}.SED" in banks), None)
            if not chosen and "3D_000" in hits and "3D_000.SED" in banks:
                chosen = "3D_000"
            if chosen:
                aid_to_bank[aid] = chosen

        unique_banks = sorted(set(aid_to_bank.values()))
        for bcode in unique_banks:
            swd = banks.get(f"{bcode}.SED")
            if not swd:
                continue
            samps = decode_swdl_samples(swd)
            picked = pick_primary_3d_sample(samps)
            if not picked:
                continue
            rate, pcm = picked
            pcm_clean = normalize_pcm(pcm, target_peak=0.82, max_seconds=2.6, rate=rate)
            bank_to_key[bcode] = bcode
            jobs.append((bcode, out_dir / "3d" / bcode, rate, pcm_clean, "3d"))

        for aid, bcode in aid_to_bank.items():
            if bcode in bank_to_key:
                cutscene_sfx_map[str(aid)] = bcode

    # Ejecutar escritura/codificación en paralelo
    written_files: Dict[str, Tuple[str, str]] = {}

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

    # Resolver cutsceneSfx: animBaseId -> ruta relativa directa
    cutscene_sfx_paths: Dict[str, str] = {
        aid: fx3d_files[bcode] for aid, bcode in cutscene_sfx_map.items() if bcode in fx3d_files
    }

    manifest_payload: Dict[str, Any] = {
        "meta": {
            "coreSfxCount": core_count,
            "cutscene3dBankCount": fx3d_count,
            "cutsceneMappedCount": len(cutscene_sfx_paths),
            "totalBytes": total_bytes,
            "voicesIncluded": False,
            "note": "SFX ligeros extraídos de sound.pkb (Procyon SWDL IMA-ADPCM). Sin voces (mbv_c* / V*.SAD) ni BGM secuenciado (.SMD).",
        },
        "sfx": sfx_manifest,
        "cutsceneSfx": cutscene_sfx_paths,
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest_payload, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(
        f"[OK] Extraídos {core_count} SFX básicos + {fx3d_count} bancos 3D_* "
        f"({len(cutscene_sfx_paths)} cinemáticas mapeadas) | Peso total: {total_bytes / (1024 * 1024):.2f} MB"
    )


if __name__ == "__main__":
    main()
