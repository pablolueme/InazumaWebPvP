/**
 * Gestor ligero de audio SFX de Inazuma Eleven 2 (sin voces).
 *
 * Características:
 *  - Desbloqueo automático de Web Audio tras la primera interacción del usuario.
 *  - Consulta primero `/assets/ie2/audio/manifest.json` para garantizar 0 errores 404
 *    y fallback completamente silencioso si falta el paquete de audio o un archivo.
 *  - Control global de Silencio y Volumen persistido en `localStorage`.
 *  - Reproducción sincronizada por timestamp real (`SEDL` + `act.pkb`) para las 240 cinemáticas 3D:
 *    * Precarga los buffers antes del frame 0 (`prepareCutsceneSfxTimeline`).
 *    * Dispara cada evento SE en su frame/segundo exacto (`playCutsceneEvent`), respetando 1× y 1.5×.
 *    * Corta al instante todas las pistas activas al pulsar Saltar / Espacio (`stopCutsceneSfx`).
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

export interface CutsceneSfxEvent {
  /** Instante exacto en segundos desde el inicio de la cinemática (reloj visual 1×) */
  readonly t: number;
  /** Ruta relativa bajo `/assets/ie2/audio/` */
  readonly f: string;
  /** Ganancia relativa de la secuencia SEDL (0..1, por defecto 1) */
  readonly v?: number;
  /** Multiplicador de pitch de la nota SEDL (por defecto 1) */
  readonly p?: number;
}

interface AudioManifestJson {
  readonly sfx?: Readonly<Record<string, string>>;
  readonly cutsceneSfx?: Readonly<Record<string, string>>;
  readonly cutsceneTimelines?: Readonly<
    Record<string, Readonly<Record<string, readonly CutsceneSfxEvent[]>>>
  >;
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
  private readonly activeCutsceneNodes = new Set<{
    readonly src: AudioBufferSourceNode;
    readonly gain: GainNode;
  }>();

  private prefs: AudioPrefs = this.loadPrefs();
  private readonly listeners = new Set<(prefs: AudioPrefs) => void>();
  private unlockBound = false;

  // Ambiente procedural de grada (Web Audio API puro, sin archivos extra ni cambios en manifest.json)
  private crowdNoiseBuffer: AudioBuffer | null = null;
  private ambienceWanted = false;
  private ambienceIntensity = 0;
  private ambienceDucked = false;
  private ambienceNodes: {
    readonly source: AudioBufferSourceNode;
    readonly lowpass: BiquadFilterNode;
    readonly bandpass: BiquadFilterNode;
    readonly lfo: OscillatorNode;
    readonly lfoGain: GainNode;
    readonly bedGain: GainNode;
  } | null = null;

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
      this.teardownAmbienceNodes();
    } else if (this.ambienceWanted) {
      this.ensureAmbienceRunning();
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
    if (this.prefs.muted) {
      this.teardownAmbienceNodes();
    } else if (this.ambienceWanted) {
      this.ensureAmbienceRunning();
    }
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

  /**
   * Resuelve y precarga en paralelo todos los SFX sincronizados (`SEDL` + `act.pkb`)
   * para `(animBaseId, branch)` antes de renderizar el frame 0 de la cinemática 3D.
   */
  public async prepareCutsceneSfxTimeline(
    animBaseId: number | null | undefined,
    branch = 'main',
  ): Promise<readonly CutsceneSfxEvent[]> {
    if (!animBaseId) {
      return [];
    }
    const manifest = await this.ensureManifest();
    if (!manifest) {
      return [];
    }
    const branchMap = manifest.cutsceneTimelines?.[String(animBaseId)];
    const events = branchMap?.[branch] ?? branchMap?.main;
    if (events && events.length > 0) {
      if (!this.isMuted()) {
        const ctx = this.ensureContext();
        if (ctx) {
          const uniqueFiles = Array.from(new Set(events.map((e) => e.f)));
          await Promise.all(uniqueFiles.map((rel) => this.loadBuffer(`${AUDIO_BASE_URL}/${rel}`)));
        }
      }
      return events;
    }

    // Fallback retrocompatible si el manifest antiguo solo tiene `cutsceneSfx`
    const legacyRel = manifest.cutsceneSfx?.[String(animBaseId)];
    if (legacyRel) {
      if (!this.isMuted() && this.ensureContext()) {
        await this.loadBuffer(`${AUDIO_BASE_URL}/${legacyRel}`);
      }
      return [{ t: 0, f: legacyRel, v: 0.85, p: 1.0 }];
    }
    return [];
  }

  /**
   * Dispara síncronamente un evento SE ya precargado dentro de la cinemática 3D activa.
   */
  public playCutsceneEvent(ev: CutsceneSfxEvent, gainScale = 0.88): void {
    if (this.isMuted()) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') {
      return;
    }
    const url = `${AUDIO_BASE_URL}/${ev.f}`;
    const cached = this.bufferCache.get(url);
    if (cached) {
      this.startCutsceneBuffer(ctx, cached, (ev.v ?? 1.0) * gainScale, ev.p ?? 1.0);
      return;
    }
    // Si aún no estaba en caché (p. ej. el usuario desmuteó a mitad), cargarlo en segundo plano
    void this.loadBuffer(url).then((buf) => {
      if (buf && !this.isMuted() && this.ctx && this.ctx.state === 'running') {
        this.startCutsceneBuffer(this.ctx, buf, (ev.v ?? 1.0) * gainScale, ev.p ?? 1.0);
      }
    });
  }

  /** Compatibilidad directa: dispara el primer SFX de `animBaseId`. */
  public playCutsceneSfx(animBaseId: number | null | undefined, gainScale = 0.85): void {
    this.stopCutsceneSfx();
    if (this.isMuted() || !animBaseId) {
      return;
    }
    void this.prepareCutsceneSfxTimeline(animBaseId, 'main').then((evs) => {
      if (evs.length > 0 && !this.isMuted()) {
        this.playCutsceneEvent(evs[0], gainScale);
      }
    });
  }

  /** Detiene inmediatamente TODOS los SFX de cinemática 3D activos (ej. al pulsar Saltar / Espacio). */
  public stopCutsceneSfx(): void {
    for (const pair of this.activeCutsceneNodes) {
      try {
        pair.src.stop();
        pair.src.disconnect();
      } catch {
        // already stopped
      }
      try {
        pair.gain.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeCutsceneNodes.clear();
  }

  /** Inicia el murmullo sutil procedural de estadio (se respeta silencio/volumen al instante). */
  public startStadiumAmbience(): void {
    this.ambienceWanted = true;
    this.ambienceDucked = false;
    if (!this.isMuted()) {
      this.ensureAmbienceRunning();
    }
  }

  /** Detiene limpiamente el ambiente procedural de grada (al volver al menú o cerrar escena). */
  public stopStadiumAmbience(): void {
    this.ambienceWanted = false;
    this.ambienceDucked = false;
    this.teardownAmbienceNodes();
  }

  /**
   * Ajusta la intensidad de la grada en tiempo real (0 = tranquilo en mediocampo, 1 = tensión máxima en área / últimos 30s).
   */
  public setStadiumIntensity(intensity01: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(intensity01) ? intensity01 : 0));
    this.ambienceIntensity = clamped;
    if (this.ambienceWanted && !this.isMuted() && !this.ambienceNodes && this.ctx?.state === 'running') {
      this.ensureAmbienceRunning();
    }
    this.applyAmbienceParams();
  }

  /** Atenúa temporalmente el murmullo de grada durante cinemáticas 3D para priorizar los SFX SEDL. */
  public setStadiumDucked(ducked: boolean): void {
    if (this.ambienceDucked === ducked) return;
    this.ambienceDucked = ducked;
    this.applyAmbienceParams();
  }

  /**
   * Dispara un rugido/ovación procedural breve y filtrado en paradas, bloqueos, palos/fallos, goles o Modo Furia.
   */
  public triggerCrowdSurge(kind: 'save' | 'block' | 'miss' | 'goal' | 'fury'): void {
    if (this.isMuted()) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') {
      return;
    }
    const buf = this.getOrCreateCrowdNoiseBuffer(ctx);
    if (!buf) {
      return;
    }
    try {
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(kind === 'miss' ? 1.8 : 0.95, now);

      const env = ctx.createGain();
      let duration = 0.95;
      let peakGain = 0.14;
      let startFreq = 720;
      let endFreq = 980;

      if (kind === 'goal') {
        duration = 1.85;
        peakGain = 0.24;
        startFreq = 680;
        endFreq = 1280;
      } else if (kind === 'fury') {
        duration = 1.05;
        peakGain = 0.18;
        startFreq = 520;
        endFreq = 1350;
      } else if (kind === 'miss') {
        duration = 0.85;
        peakGain = 0.14;
        startFreq = 1040;
        endFreq = 460;
      } else if (kind === 'save') {
        duration = 1.0;
        peakGain = 0.17;
        startFreq = 760;
        endFreq = 1120;
      } else {
        // block
        duration = 0.8;
        peakGain = 0.15;
        startFreq = 640;
        endFreq = 960;
      }

      filter.frequency.setValueAtTime(startFreq, now);
      filter.frequency.exponentialRampToValueAtTime(endFreq, now + duration * 0.42);
      filter.frequency.exponentialRampToValueAtTime(Math.max(360, startFreq * 0.8), now + duration);

      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peakGain, now + Math.min(0.16, duration * 0.18));
      env.gain.exponentialRampToValueAtTime(0.0008, now + duration);

      src.connect(filter);
      filter.connect(env);
      env.connect(this.masterGain);
      src.onended = () => {
        try {
          src.disconnect();
          filter.disconnect();
          env.disconnect();
        } catch {
          // ignore
        }
      };
      src.start(now, Math.random() * 1.5);
      src.stop(now + duration + 0.05);
    } catch {
      // fallback silencioso
    }
  }

  private getOrCreateCrowdNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
    if (this.crowdNoiseBuffer && this.crowdNoiseBuffer.sampleRate === ctx.sampleRate) {
      return this.crowdNoiseBuffer;
    }
    try {
      const durationSec = 3.0;
      const length = Math.max(1024, Math.floor(ctx.sampleRate * durationSec));
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);

      // Ruido rosa (filtro Paul Kellet) suavizado para sonar como murmullo cálido de grada
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.085;
        b6 = white * 0.115926;
        data[i] = Math.max(-0.95, Math.min(0.95, pink));
      }

      // Crossfade suave en bordes del buffer para loop 100% libre de clics
      const fadeSamples = Math.min(2048, Math.floor(length * 0.05));
      for (let i = 0; i < fadeSamples; i++) {
        const w = i / fadeSamples;
        data[i] = data[i] * w + data[length - fadeSamples + i] * (1 - w);
      }

      this.crowdNoiseBuffer = buffer;
      return buffer;
    } catch {
      return null;
    }
  }

  private ensureAmbienceRunning(): void {
    if (!this.ambienceWanted || this.isMuted() || this.ambienceNodes) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') {
      return;
    }
    const buf = this.getOrCreateCrowdNoiseBuffer(ctx);
    if (!buf) {
      return;
    }
    try {
      const source = ctx.createBufferSource();
      source.buffer = buf;
      source.loop = true;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 540;
      lowpass.Q.value = 0.7;

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.value = 640;
      bandpass.Q.value = 0.65;

      const bedGain = ctx.createGain();
      bedGain.gain.value = 0.001;

      // Modulación orgánica lenta (~0.24 Hz) para que la grada "respire"
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.24;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 55;
      lfo.connect(lfoGain);
      lfoGain.connect(bandpass.frequency);

      source.connect(lowpass);
      lowpass.connect(bandpass);
      bandpass.connect(bedGain);
      bedGain.connect(this.masterGain);

      source.start(0);
      lfo.start(0);

      this.ambienceNodes = { source, lowpass, bandpass, lfo, lfoGain, bedGain };
      this.applyAmbienceParams();
    } catch {
      this.teardownAmbienceNodes();
    }
  }

  private applyAmbienceParams(): void {
    if (!this.ambienceNodes || !this.ctx) {
      return;
    }
    const now = this.ctx.currentTime;
    const t = this.ambienceIntensity;
    const duckFactor = this.ambienceDucked ? 0.22 : 1.0;
    const targetGain = (0.032 + t * 0.088) * duckFactor;
    const targetLowFreq = 460 + t * 440;
    const targetBandFreq = 580 + t * 460;

    try {
      this.ambienceNodes.bedGain.gain.setTargetAtTime(targetGain, now, 0.25);
      this.ambienceNodes.lowpass.frequency.setTargetAtTime(targetLowFreq, now, 0.25);
      this.ambienceNodes.bandpass.frequency.setTargetAtTime(targetBandFreq, now, 0.25);
    } catch {
      // ignore
    }
  }

  private teardownAmbienceNodes(): void {
    const nodes = this.ambienceNodes;
    if (!nodes) {
      return;
    }
    this.ambienceNodes = null;
    try {
      nodes.source.stop();
      nodes.source.disconnect();
    } catch {
      // ignore
    }
    try {
      nodes.lfo.stop();
      nodes.lfo.disconnect();
      nodes.lfoGain.disconnect();
      nodes.lowpass.disconnect();
      nodes.bandpass.disconnect();
      nodes.bedGain.disconnect();
    } catch {
      // ignore
    }
  }

  private startCutsceneBuffer(
    ctx: AudioContext,
    buf: AudioBuffer,
    gainValue: number,
    playbackRate: number,
  ): void {
    if (!this.masterGain) {
      return;
    }
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = Math.max(0.5, Math.min(2.0, playbackRate));
      const g = ctx.createGain();
      g.gain.value = Math.max(0, Math.min(1.25, gainValue));
      src.connect(g);
      g.connect(this.masterGain);
      const handle = { src, gain: g };
      this.activeCutsceneNodes.add(handle);
      src.onended = () => {
        this.activeCutsceneNodes.delete(handle);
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
      const ctx = this.ensureContext();
      void this.ensureManifest();
      if (ctx) {
        if (ctx.state === 'running') {
          if (this.ambienceWanted && !this.isMuted()) {
            this.ensureAmbienceRunning();
          }
          window.removeEventListener('pointerdown', unlock, true);
          window.removeEventListener('keydown', unlock, true);
        } else {
          void ctx.resume().then(() => {
            if (this.ambienceWanted && !this.isMuted()) {
              this.ensureAmbienceRunning();
            }
          }).catch(() => {
            // ignore
          });
        }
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
