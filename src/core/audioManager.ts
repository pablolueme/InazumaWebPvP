/**
 * Gestor ligero de audio SFX de Inazuma Eleven 2 (sin voces).
 *
 * Características:
 *  - Desbloqueo automático de Web Audio tras la primera interacción del usuario.
 *  - Consulta primero `/assets/ie2/audio/manifest.json` para garantizar 0 errores 404
 *    y fallback completamente silencioso si falta el paquete de audio o un archivo.
 *  - Control global de Silencio y Volumen persistido en `localStorage`.
 *  - Canal dedicado para SFX de cinemáticas 3D (`playCutsceneSfx` / `stopCutsceneSfx`),
 *    de modo que al pulsar Saltar / Espacio se corta limpiamente.
 */

export type CoreSfxKey =
  | 'whistle_start'
  | 'whistle_end'
  | 'pass_kick'
  | 'shot_kick'
  | 'duel_alert'
  | 'dribble_win'
  | 'steal_tackle'
  | 'block_impact'
  | 'goal_cheer'
  | 'ui_confirm'
  | 'ui_nav'
  | 'ui_cancel';

interface AudioManifestJson {
  readonly sfx?: Readonly<Record<string, string>>;
  readonly cutsceneSfx?: Readonly<Record<string, string>>;
}

export interface AudioPrefs {
  readonly muted: boolean;
  readonly volume: number; // 0..1
}

const AUDIO_BASE_URL = '/assets/ie2/audio';
const AUDIO_PREFS_STORAGE_KEY = 'ie2_pvp_audio_prefs_v1';

class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private manifest: AudioManifestJson | null = null;
  private manifestLoadAttempted = false;
  private manifestPromise: Promise<AudioManifestJson | null> | null = null;

  private readonly bufferCache = new Map<string, AudioBuffer | null>();
  private readonly loadingBuffers = new Map<string, Promise<AudioBuffer | null>>();
  private activeCutsceneSource: AudioBufferSourceNode | null = null;
  private activeCutsceneGain: GainNode | null = null;

  private prefs: AudioPrefs = this.loadPrefs();
  private readonly listeners = new Set<(prefs: AudioPrefs) => void>();
  private unlockBound = false;

  constructor() {
    this.bindFirstInteractionUnlock();
  }

  public getPrefs(): AudioPrefs {
    return this.prefs;
  }

  public isMuted(): boolean {
    return this.prefs.muted || this.prefs.volume <= 0.001;
  }

  public getVolume(): number {
    return this.prefs.volume;
  }

  public setMuted(muted: boolean): void {
    this.prefs = { ...this.prefs, muted };
    this.savePrefs();
    this.syncGain();
    if (muted) {
      this.stopCutsceneSfx();
    }
    this.emitPrefs();
  }

  public toggleMute(): void {
    this.setMuted(!this.prefs.muted);
  }

  public setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.7));
    this.prefs = {
      muted: clamped <= 0.001 ? true : false,
      volume: clamped,
    };
    this.savePrefs();
    this.syncGain();
    this.emitPrefs();
  }

  public subscribe(listener: (prefs: AudioPrefs) => void): () => void {
    this.listeners.add(listener);
    listener(this.prefs);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Precarga silenciosa del manifest de audio (nunca lanza error). */
  public preloadManifest(): void {
    void this.ensureManifest();
  }

  /** Reproduce un SFX básico del catálogo `manifest.sfx` con fallback silencioso. */
  public playSfx(key: CoreSfxKey, gainScale = 1.0): void {
    if (this.isMuted()) {
      return;
    }
    void this.playSfxAsync(key, gainScale);
  }

  /** Reproduce el SFX 3D asociado a `animBaseId` (cortando cualquier SFX 3D previo). */
  public playCutsceneSfx(animBaseId: number | null | undefined, gainScale = 0.85): void {
    this.stopCutsceneSfx();
    if (this.isMuted() || !animBaseId) {
      return;
    }
    void this.playCutsceneSfxAsync(animBaseId, gainScale);
  }

  /** Detiene inmediatamente el SFX de cinemática 3D activo (ej. al pulsar Saltar / Espacio). */
  public stopCutsceneSfx(): void {
    if (this.activeCutsceneSource) {
      try {
        this.activeCutsceneSource.stop();
        this.activeCutsceneSource.disconnect();
      } catch {
        // already stopped
      }
      this.activeCutsceneSource = null;
    }
    if (this.activeCutsceneGain) {
      try {
        this.activeCutsceneGain.disconnect();
      } catch {
        // ignore
      }
      this.activeCutsceneGain = null;
    }
  }

  private async playSfxAsync(key: CoreSfxKey, gainScale: number): Promise<void> {
    const manifest = await this.ensureManifest();
    const rel = manifest?.sfx?.[key];
    if (!rel || this.isMuted()) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') {
      return;
    }
    const buf = await this.loadBuffer(`${AUDIO_BASE_URL}/${rel}`);
    if (!buf || this.isMuted()) {
      return;
    }
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = Math.max(0, Math.min(1.5, gainScale));
      src.connect(g);
      g.connect(this.masterGain);
      src.onended = () => {
        try {
          src.disconnect();
          g.disconnect();
        } catch {
          // ignore
        }
      };
      src.start(0);
    } catch {
      // fallback silencioso
    }
  }

  private async playCutsceneSfxAsync(animBaseId: number, gainScale: number): Promise<void> {
    const manifest = await this.ensureManifest();
    const rel = manifest?.cutsceneSfx?.[String(animBaseId)];
    if (!rel || this.isMuted()) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') {
      return;
    }
    const buf = await this.loadBuffer(`${AUDIO_BASE_URL}/${rel}`);
    if (!buf || this.isMuted()) {
      return;
    }
    this.stopCutsceneSfx();
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = Math.max(0, Math.min(1.2, gainScale));
      src.connect(g);
      g.connect(this.masterGain);
      this.activeCutsceneSource = src;
      this.activeCutsceneGain = g;
      src.onended = () => {
        if (this.activeCutsceneSource === src) {
          this.activeCutsceneSource = null;
          this.activeCutsceneGain = null;
        }
        try {
          src.disconnect();
          g.disconnect();
        } catch {
          // ignore
        }
      };
      src.start(0);
    } catch {
      // fallback silencioso
    }
  }

  private async ensureManifest(): Promise<AudioManifestJson | null> {
    if (this.manifestLoadAttempted) {
      return this.manifest;
    }
    if (this.manifestPromise) {
      return this.manifestPromise;
    }
    this.manifestPromise = (async () => {
      try {
        const res = await fetch(`${AUDIO_BASE_URL}/manifest.json`, { cache: 'no-cache' });
        if (!res.ok) {
          this.manifest = null;
        } else {
          this.manifest = (await res.json()) as AudioManifestJson;
        }
      } catch {
        this.manifest = null;
      } finally {
        this.manifestLoadAttempted = true;
      }
      return this.manifest;
    })();
    return this.manifestPromise;
  }

  private async loadBuffer(url: string): Promise<AudioBuffer | null> {
    if (this.bufferCache.has(url)) {
      return this.bufferCache.get(url) ?? null;
    }
    const inflight = this.loadingBuffers.get(url);
    if (inflight) {
      return inflight;
    }
    const ctx = this.ensureContext();
    if (!ctx) {
      return null;
    }
    const p = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          this.bufferCache.set(url, null);
          return null;
        }
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr);
        this.bufferCache.set(url, decoded);
        return decoded;
      } catch {
        this.bufferCache.set(url, null);
        return null;
      } finally {
        this.loadingBuffers.delete(url);
      }
    })();
    this.loadingBuffers.set(url, p);
    return p;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') {
      return null;
    }
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        return null;
      }
      try {
        this.ctx = new Ctor();
        this.masterGain = this.ctx.createGain();
        this.masterGain.connect(this.ctx.destination);
        this.syncGain();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // ignore autoplay policy errors
      });
    }
    return this.ctx;
  }

  private bindFirstInteractionUnlock(): void {
    if (this.unlockBound || typeof window === 'undefined') {
      return;
    }
    this.unlockBound = true;
    const unlock = (): void => {
      this.ensureContext();
      void this.ensureManifest();
      if (this.ctx && this.ctx.state === 'running') {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      }
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
  }

  private syncGain(): void {
    if (this.masterGain) {
      this.masterGain.gain.value = this.prefs.muted ? 0 : this.prefs.volume;
    }
  }

  private loadPrefs(): AudioPrefs {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return { muted: false, volume: 0.65 };
    }
    try {
      const raw = window.localStorage.getItem(AUDIO_PREFS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
        return {
          muted: Boolean(parsed.muted),
          volume:
            typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
              ? Math.max(0, Math.min(1, parsed.volume))
              : 0.65,
        };
      }
    } catch {
      // ignore
    }
    return { muted: false, volume: 0.65 };
  }

  private savePrefs(): void {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return;
    }
    try {
      window.localStorage.setItem(AUDIO_PREFS_STORAGE_KEY, JSON.stringify(this.prefs));
    } catch {
      // ignore
    }
  }

  private emitPrefs(): void {
    for (const cb of this.listeners) {
      cb(this.prefs);
    }
  }
}

export const audioManager = new AudioManager();
