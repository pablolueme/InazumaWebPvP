import { audioManager } from '../core/audioManager';
import { openAffinitiesModal } from './AffinitiesModal';
import { renderElementPillHtml } from './romUiIcons';
import type { PlayerProfile } from '../core/duelEngine';
import type { HissatsuUseResult } from '../core/hissatsuProgress';
import { formatMatchClock } from '../core/matchTypes';
import type { MatchHalf, TeamTactic } from '../core/matchTypes';
import type { PvpPresetId } from '../data/romDatabase';

export type CutsceneFrequencyMode = 'all' | 'shots_saves' | 'off';
export type CutsceneBackgroundMode = 'stadium' | 'black';
export type CutsceneSpeedMode = 1 | 1.5;

const CUTSCENE_MODE_STORAGE_KEY = 'ie2_pvp_cutscene_mode_v1';
const CUTSCENE_BG_STORAGE_KEY = 'ie2_cutscene_bg_v2';
const CUTSCENE_SPEED_STORAGE_KEY = 'ie2_pvp_cutscene_speed_v1';

export function loadCutsceneFrequencyMode(): CutsceneFrequencyMode {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return 'all';
  }
  try {
    const raw = window.localStorage.getItem(CUTSCENE_MODE_STORAGE_KEY);
    if (raw === 'all' || raw === 'shots_saves' || raw === 'off') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'all';
}

export function saveCutsceneFrequencyMode(mode: CutsceneFrequencyMode): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(CUTSCENE_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore
  }
}

export function loadCutsceneBackgroundMode(): CutsceneBackgroundMode {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return 'stadium';
  }
  try {
    const raw = window.localStorage.getItem(CUTSCENE_BG_STORAGE_KEY);
    if (raw === 'stadium' || raw === 'black') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'stadium';
}

export function saveCutsceneBackgroundMode(mode: CutsceneBackgroundMode): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(CUTSCENE_BG_STORAGE_KEY, mode);
  } catch {
    // ignore
  }
}

export function loadCutsceneSpeedMode(): CutsceneSpeedMode {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return 1;
  }
  try {
    const raw = window.localStorage.getItem(CUTSCENE_SPEED_STORAGE_KEY);
    if (raw === '1.5') return 1.5;
  } catch {
    // ignore
  }
  return 1;
}

export function saveCutsceneSpeedMode(speed: CutsceneSpeedMode): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(CUTSCENE_SPEED_STORAGE_KEY, String(speed));
  } catch {
    // ignore
  }
}

export interface TacticalSlowHudState {
  readonly active: boolean;
  readonly isAuto: boolean;
  readonly remainingSec: number;
  readonly maxSec: number;
  readonly cooldownSec: number;
  readonly maxCooldownSec: number;
}

export interface FuryParticipantSlot {
  readonly entityId: string;
  readonly name: string;
  readonly shortName: string;
  readonly faceUrl?: string;
}

export interface TeamFuryHudSnapshot {
  readonly uniquePasses: number;
  readonly targetPasses: number;
  readonly activeSec: number;
  readonly maxSec: number;
  readonly offenseBonusPct: number;
  readonly defenseBonusPct: number;
  readonly participants: readonly FuryParticipantSlot[];
}

export interface FuryHudState {
  readonly home: TeamFuryHudSnapshot;
  readonly away: TeamFuryHudSnapshot;
}

export interface PassComboHudState {
  readonly count: number;
  readonly team: 'player' | 'rival' | null;
  readonly bonusPct: number;
}

export interface TopScreenHudState {
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
  remainingSeconds: number;
  half?: MatchHalf;
  statusText: string;
  presetId?: PvpPresetId;
  tactic?: TeamTactic;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderPixelPortraitHtml(
  profile: PlayerProfile,
  size: 48 | 64 = 64,
  extraClass = '',
): string {
  const safeName = escapeHtml(profile.name);
  const initial = escapeHtml(profile.shortName.slice(0, 2).toUpperCase());
  const sizeClass = size === 48 ? 'pixel-portrait-frame--sm' : 'pixel-portrait-frame--md';

  if (profile.faceUrl) {
    const safeUrl = escapeHtml(profile.faceUrl);
    return `
      <div class="pixel-portrait-frame ${sizeClass} ${extraClass}">
        <img
          class="pixel-portrait"
          src="${safeUrl}"
          alt="${safeName}"
          width="${size}"
          height="${size}"
          decoding="async"
          onerror="this.style.display='none';this.nextElementSibling.style.display='flex';"
        />
        <span class="pixel-portrait-fallback" style="display:none">${initial}</span>
      </div>
    `;
  }

  return `
    <div class="pixel-portrait-frame ${sizeClass} ${extraClass}">
      <span class="pixel-portrait-fallback">${initial}</span>
    </div>
  `;
}

export class TopScreenHud {
  private readonly rootEl: HTMLElement;
  private readonly homeNameEl: HTMLElement;
  private readonly awayNameEl: HTMLElement;
  private readonly homeScoreEl: HTMLElement;
  private readonly awayScoreEl: HTMLElement;
  private readonly clockBoxEl: HTMLElement;
  private readonly halfLabelEl: HTMLElement;
  private readonly timerEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly furyPanelEl: HTMLElement | null;
  private readonly furyHomeCardEl: HTMLElement | null;
  private readonly furyAwayCardEl: HTMLElement | null;
  private readonly furyHomeTitleEl: HTMLElement | null;
  private readonly furyAwayTitleEl: HTMLElement | null;
  private readonly furyHomeCounterEl: HTMLElement | null;
  private readonly furyAwayCounterEl: HTMLElement | null;
  private readonly furyHomeFillEl: HTMLElement | null;
  private readonly furyAwayFillEl: HTMLElement | null;
  private readonly furyHomeBonusEl: HTMLElement | null;
  private readonly furyAwayBonusEl: HTMLElement | null;
  private readonly furyHomePipsEl: HTMLElement | null;
  private readonly furyAwayPipsEl: HTMLElement | null;
  private readonly homeDuelCardEl: HTMLElement;
  private readonly awayDuelCardEl: HTMLElement;
  private readonly selectedStripEl: HTMLElement;
  private readonly presetBadgeEl: HTMLElement;
  private readonly presetInfoEl: HTMLElement;
  private readonly presetButtons: HTMLButtonElement[];
  private readonly tacticButtons: HTMLButtonElement[];
  private readonly evoToastEl: HTMLElement;
  private readonly camModeEl: HTMLElement;
  private readonly centerCamBtn: HTMLButtonElement;
  private readonly longShotBtn: HTMLButtonElement;
  private readonly longShotMainEl: HTMLElement | null;
  private readonly longShotSubEl: HTMLElement | null;
  private readonly benchBtn: HTMLButtonElement;
  private readonly cutsceneModeSelect: HTMLSelectElement;
  private readonly cutsceneSpeedBtn: HTMLButtonElement;
  private readonly cutsceneBgToggleBtn: HTMLButtonElement;
  private readonly tacticalSlowBtn: HTMLButtonElement | null;
  private readonly tacticalSlowLabelEl: HTMLElement | null;
  private readonly tacticalSlowBarEl: HTMLElement | null;
  private readonly furyBannerEl: HTMLElement | null;
  private readonly passComboBadgeEl: HTMLElement | null;
  private readonly urgencyVignetteEl: HTMLElement | null;
  private readonly radarCanvas: HTMLCanvasElement | null;

  private lastSelectedProfileId: string | null = null;
  private lastSelectedHasLongShot = false;
  private lastLongShotRenderKey = '';
  private lastLongShotFireAt = 0;
  private readonly furyPipNodes: Record<
    'home' | 'away',
    Array<{
      readonly slot: HTMLElement;
      readonly img: HTMLImageElement;
      readonly fallback: HTMLElement;
      lastKey: string;
    }>
  > = { home: [], away: [] };
  private presetChangeHandler: ((presetId: PvpPresetId) => void) | null = null;
  private tacticChangeHandler: ((tactic: TeamTactic) => void) | null = null;
  private centerCamHandler: (() => void) | null = null;
  private longShotHandler: (() => void) | null = null;
  private benchOpenHandler: (() => void) | null = null;
  private cutsceneModeHandler: ((mode: CutsceneFrequencyMode) => void) | null = null;
  private cutsceneSpeedHandler: ((speed: CutsceneSpeedMode) => void) | null = null;
  private cutsceneBgHandler: ((mode: CutsceneBackgroundMode) => void) | null = null;
  private tacticalSlowHandler: (() => void) | null = null;
  private radarClickHandler: ((normX: number, normY: number) => void) | null = null;
  private cutsceneBgMode: CutsceneBackgroundMode = 'stadium';
  private cutsceneSpeedMode: CutsceneSpeedMode = 1;
  private evoToastTimer: number | null = null;
  private furyBannerTimer: number | null = null;

  constructor(
    container: HTMLElement,
    initialState: TopScreenHudState,
    fieldControlsContainer?: HTMLElement | null,
    furyPanelContainer?: HTMLElement | null,
  ) {
    this.rootEl = container;
    this.furyPanelEl = furyPanelContainer ?? null;
    const initialPreset: PvpPresetId = initialState.presetId ?? 'balanced';
    const initialTactic: TeamTactic = initialState.tactic ?? 'balanced';
    const initialHalf: MatchHalf = initialState.half ?? 1;
    const initialCutsceneMode: CutsceneFrequencyMode = loadCutsceneFrequencyMode();
    this.cutsceneBgMode = loadCutsceneBackgroundMode();
    this.cutsceneSpeedMode = loadCutsceneSpeedMode();

    container.innerHTML = `
      <div class="hud-top-bar">
        <div class="hud-team hud-team--home">
          <span class="hud-team-badge"></span>
          <span class="hud-team-role-pill hud-team-role-pill--home">TU EQUIPO</span>
          <span class="hud-team-name" data-role="home-name">${escapeHtml(initialState.homeName)}</span>
          <span class="hud-score" data-role="home-score">${initialState.homeScore}</span>
        </div>

        <div class="hud-clock" data-role="hud-clock">
          <span class="hud-clock-label" data-role="half-label">${initialHalf}ª PARTE</span>
          <span class="hud-clock-value" data-role="timer">${formatMatchClock(initialState.remainingSeconds)}</span>
        </div>

        <div class="hud-team hud-team--away">
          <span class="hud-score" data-role="away-score">${initialState.awayScore}</span>
          <span class="hud-team-name" data-role="away-name">${escapeHtml(initialState.awayName)}</span>
          <span class="hud-team-role-pill hud-team-role-pill--away">IA RIVAL</span>
          <span class="hud-team-badge"></span>
        </div>
      </div>

      <div class="hud-control-row">
        <div class="hud-selected-player" data-role="selected-player"></div>

        <div class="hud-tactical-tools">
          <div class="hud-tactic-group" role="group" aria-label="Táctica rápida de equipo">
            <button
              type="button"
              class="hud-tactic-btn ${initialTactic === 'offensive' ? 'is-active' : ''}"
              data-tactic="offensive"
              title="Sube la línea de todo el equipo"
            >
              Ofensiva
            </button>
            <button
              type="button"
              class="hud-tactic-btn ${initialTactic === 'balanced' ? 'is-active' : ''}"
              data-tactic="balanced"
              title="Basculación estándar en bloque"
            >
              Equilibrada
            </button>
            <button
              type="button"
              class="hud-tactic-btn ${initialTactic === 'defensive' ? 'is-active' : ''}"
              data-tactic="defensive"
              title="Repliega la línea defensiva"
            >
              Defensiva
            </button>
          </div>

          <button
            type="button"
            class="hud-action-btn hud-action-btn--bench"
            data-role="bench-btn"
            title="Cambios y formación solo a balón parado (inicio, gol o descanso)"
          >
            🔄 Cambios (gol/desc.)
          </button>

          <select
            class="hud-cutscene-select"
            data-role="cutscene-mode-select"
            aria-label="Frecuencia de cinemáticas 3D"
            title="Frecuencia de cinemáticas 3D"
          >
            <option value="all" ${initialCutsceneMode === 'all' ? 'selected' : ''}>🎬 3D: Todas</option>
            <option value="shots_saves" ${initialCutsceneMode === 'shots_saves' ? 'selected' : ''}>🎬 3D: Tiros/Par.</option>
            <option value="off" ${initialCutsceneMode === 'off' ? 'selected' : ''}>🎬 3D: Off</option>
          </select>

          <button
            type="button"
            class="hud-cutscene-bg-btn"
            data-role="cutscene-speed-toggle"
            title="Velocidad de cinemáticas 3D (1× normal o 1.5× rápida)"
          >
            ⏩ ${this.cutsceneSpeedMode}×
          </button>

          <button
            type="button"
            class="hud-cutscene-bg-btn"
            data-role="cutscene-bg-toggle"
            title="Fondo de cinemáticas 3D: Campo (estadio) o Negro"
          >
            ${this.cutsceneBgMode === 'stadium' ? '🏟️ Campo' : '■ Negro'}
          </button>

          <button
            type="button"
            class="hud-cutscene-bg-btn hud-affinities-btn"
            data-role="hud-affinities-btn"
            title="Ver cuadro de afinidades elementales y reglas de duelo"
          >
            ? Afinidades
          </button>

          <div class="audio-ctrl-group audio-ctrl-group--hud" data-role="hud-audio-ctrl">
            <button
              type="button"
              class="audio-mute-btn"
              data-role="hud-audio-mute"
              title="Silenciar / activar efectos SFX"
            >
              ${audioManager.isMuted() ? '🔇' : '🔊'}
            </button>
            <input
              type="range"
              class="audio-vol-slider"
              data-role="hud-audio-vol"
              min="0"
              max="100"
              value="${Math.round(audioManager.getVolume() * 100)}"
              aria-label="Volumen de efectos SFX"
              title="Volumen SFX"
            />
          </div>

          <div class="hud-preset-controls">
            <div class="hud-preset-meta">
              <span class="hud-rom-badge" data-role="rom-badge">CARGANDO</span>
              <span class="hud-preset-subtitle" data-role="preset-info">Cargando base de datos IE2...</span>
            </div>
            <div class="hud-preset-switcher" role="group" aria-label="Selector de preset PvP">
              <button
                type="button"
                class="hud-preset-btn ${initialPreset === 'balanced' ? 'is-active' : ''}"
                data-preset-id="balanced"
              >
                Equilibrado
              </button>
              <button
                type="button"
                class="hud-preset-btn ${initialPreset === 'top' ? 'is-active' : ''}"
                data-preset-id="top"
              >
                Top / Roto
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="hud-evo-toast" data-role="evo-toast" hidden></div>

      <div class="hud-vs-drawer" aria-label="Zona de enfrentamiento VS">
        <div class="hud-vs-stage">
          <div class="hud-vs-card hud-vs-card--home" data-role="duel-home"></div>
          <div class="hud-vs-emblem" aria-label="Enfrentamiento VS">VS</div>
          <div class="hud-vs-card hud-vs-card--away" data-role="duel-away"></div>
        </div>

        <div class="hud-status-strip">
          <span class="hud-status-dot"></span>
          <span data-role="status-text">${escapeHtml(initialState.statusText)}</span>
        </div>
      </div>
    `;

    // Controles tácticos flotantes pegados al campo (lateral izquierdo = Tiro/T[L], inferior izquierda = Radar 11v11, inferior derecha = Táctica + Centrar cámara + atajos)
    const controlsHost = fieldControlsContainer ?? container;
    if (fieldControlsContainer) {
      fieldControlsContainer.innerHTML = `
        <div class="field-urgency-vignette" data-role="urgency-vignette" hidden></div>
        <div class="field-combo-badge" data-role="pass-combo-badge" hidden></div>
        <div class="field-fury-banner" data-role="fury-banner" hidden></div>

        <button
          type="button"
          class="field-float-btn field-float-btn--shot"
          data-role="longshot-btn"
          hidden
        >
          <span class="field-shot-main" data-role="longshot-main">🔥 T [L]</span>
          <span class="field-shot-sub" data-role="longshot-sub"></span>
        </button>

        <div class="field-radar-dock" data-role="radar-dock" title="Radar 11v11 — Haz clic para mover la cámara">
          <canvas class="field-radar-canvas" data-role="radar-canvas" width="92" height="128"></canvas>
          <span class="field-radar-label">RADAR 11v11</span>
        </div>

        <div class="field-float-cam" data-role="field-cam-dock">
          <button
            type="button"
            class="field-float-btn field-float-btn--tactic"
            data-role="tactical-slow-btn"
            title="Cámara lenta táctica 0.2× solo manual (máx. 5s seguidos · recarga 15s · Tab / C)"
          >
            <span class="tactic-btn-label" data-role="tactical-slow-label">⏱ Táctica</span>
            <span class="tactic-btn-bar-track">
              <span class="tactic-btn-bar-fill" data-role="tactical-slow-bar" style="width:100%"></span>
            </span>
          </button>
          <span class="hud-cam-mode" data-role="cam-mode">Siguiendo</span>
          <button
            type="button"
            class="field-float-btn field-float-btn--cam"
            data-role="center-cam-btn"
            title="Centrar cámara y seguir al balón (Espacio)"
          >
            🎯 Centrar
          </button>
        </div>
      `;
    }

    if (this.furyPanelEl) {
      this.furyPanelEl.innerHTML = `
        <div class="fury-panel-header">
          <span class="fury-panel-title">🔥 FURIA · 10 PASES</span>
          <span class="fury-panel-sub">Sin repetir jugador · 5s</span>
        </div>

        <section class="fury-card fury-card--home" data-role="fury-home-card">
          <div class="fury-card-head">
            <span class="fury-card-team" data-role="fury-home-title">${escapeHtml(initialState.homeName)}</span>
            <span class="fury-card-counter" data-role="fury-home-counter">0 / 10</span>
          </div>
          <div class="fury-bar-track">
            <div class="fury-bar-fill" data-role="fury-home-fill" style="width:0%"></div>
          </div>
          <div class="fury-bonus-line" data-role="fury-home-bonus">Ataq +0.0% · Robo +0.0%</div>
          <div class="fury-pips" data-role="fury-home-pips" aria-label="Jugadores distintos en cadena"></div>
        </section>

        <section class="fury-card fury-card--away" data-role="fury-away-card">
          <div class="fury-card-head">
            <span class="fury-card-team" data-role="fury-away-title">${escapeHtml(initialState.awayName)}</span>
            <span class="fury-card-counter" data-role="fury-away-counter">0 / 10</span>
          </div>
          <div class="fury-bar-track">
            <div class="fury-bar-fill" data-role="fury-away-fill" style="width:0%"></div>
          </div>
          <div class="fury-bonus-line" data-role="fury-away-bonus">Ataq +0.0% · Robo +0.0%</div>
          <div class="fury-pips" data-role="fury-away-pips" aria-label="Jugadores distintos en cadena rival"></div>
        </section>

        <div class="fury-panel-legend">
          <span>+0.5%/pase en posesión</span>
          <span>+0.1%/pase en robo</span>
          <span>10 únicos → 🔥 5s (-30% PT)</span>
        </div>
      `;
    }

    this.homeNameEl = this.requireElement(container, '[data-role="home-name"]');
    this.awayNameEl = this.requireElement(container, '[data-role="away-name"]');
    this.homeScoreEl = this.requireElement(container, '[data-role="home-score"]');
    this.awayScoreEl = this.requireElement(container, '[data-role="away-score"]');
    this.clockBoxEl = this.requireElement(container, '[data-role="hud-clock"]');
    this.halfLabelEl = this.requireElement(container, '[data-role="half-label"]');
    this.timerEl = this.requireElement(container, '[data-role="timer"]');
    this.statusEl = this.requireElement(container, '[data-role="status-text"]');
    this.furyHomeCardEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-home-card"]') ?? null;
    this.furyAwayCardEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-away-card"]') ?? null;
    this.furyHomeTitleEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-home-title"]') ?? null;
    this.furyAwayTitleEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-away-title"]') ?? null;
    this.furyHomeCounterEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-home-counter"]') ?? null;
    this.furyAwayCounterEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-away-counter"]') ?? null;
    this.furyHomeFillEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-home-fill"]') ?? null;
    this.furyAwayFillEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-away-fill"]') ?? null;
    this.furyHomeBonusEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-home-bonus"]') ?? null;
    this.furyAwayBonusEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-away-bonus"]') ?? null;
    this.furyHomePipsEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-home-pips"]') ?? null;
    this.furyAwayPipsEl = this.furyPanelEl?.querySelector<HTMLElement>('[data-role="fury-away-pips"]') ?? null;
    this.initFuryPipGrid('home', this.furyHomePipsEl, 10);
    this.initFuryPipGrid('away', this.furyAwayPipsEl, 10);
    this.homeDuelCardEl = this.requireElement(container, '[data-role="duel-home"]');
    this.awayDuelCardEl = this.requireElement(container, '[data-role="duel-away"]');
    this.selectedStripEl = this.requireElement(container, '[data-role="selected-player"]');
    this.presetBadgeEl = this.requireElement(container, '[data-role="rom-badge"]');
    this.presetInfoEl = this.requireElement(container, '[data-role="preset-info"]');
    this.evoToastEl = this.requireElement(container, '[data-role="evo-toast"]');
    this.camModeEl = this.requireElement(controlsHost, '[data-role="cam-mode"]');
    this.centerCamBtn = this.requireElement(
      controlsHost,
      '[data-role="center-cam-btn"]',
    ) as HTMLButtonElement;
    this.longShotBtn = this.requireElement(
      controlsHost,
      '[data-role="longshot-btn"]',
    ) as HTMLButtonElement;
    this.longShotMainEl = this.longShotBtn.querySelector<HTMLElement>('[data-role="longshot-main"]');
    this.longShotSubEl = this.longShotBtn.querySelector<HTMLElement>('[data-role="longshot-sub"]');
    this.benchBtn = this.requireElement(container, '[data-role="bench-btn"]') as HTMLButtonElement;
    this.cutsceneModeSelect = this.requireElement(
      container,
      '[data-role="cutscene-mode-select"]',
    ) as HTMLSelectElement;
    this.cutsceneSpeedBtn = this.requireElement(
      container,
      '[data-role="cutscene-speed-toggle"]',
    ) as HTMLButtonElement;
    this.cutsceneBgToggleBtn = this.requireElement(
      container,
      '[data-role="cutscene-bg-toggle"]',
    ) as HTMLButtonElement;
    const hudAffinitiesBtn = container.querySelector<HTMLButtonElement>('[data-role="hud-affinities-btn"]');
    hudAffinitiesBtn?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openAffinitiesModal();
    });
    this.tacticalSlowBtn = controlsHost.querySelector<HTMLButtonElement>('[data-role="tactical-slow-btn"]');
    this.tacticalSlowLabelEl = controlsHost.querySelector<HTMLElement>('[data-role="tactical-slow-label"]');
    this.tacticalSlowBarEl = controlsHost.querySelector<HTMLElement>('[data-role="tactical-slow-bar"]');
    this.furyBannerEl = controlsHost.querySelector<HTMLElement>('[data-role="fury-banner"]');
    this.passComboBadgeEl = controlsHost.querySelector<HTMLElement>('[data-role="pass-combo-badge"]');
    this.urgencyVignetteEl = controlsHost.querySelector<HTMLElement>('[data-role="urgency-vignette"]');
    this.radarCanvas = controlsHost.querySelector<HTMLCanvasElement>('[data-role="radar-canvas"]');

    // Evitar que clics sobre los botones flotantes o radar se propaguen al canvas de Phaser
    const stopCanvasLeak = (ev: Event): void => {
      ev.stopPropagation();
    };
    const leakTargets: (HTMLElement | null)[] = [
      this.centerCamBtn,
      this.longShotBtn,
      this.tacticalSlowBtn,
      this.radarCanvas,
    ];
    for (const el of leakTargets) {
      if (!el) continue;
      el.addEventListener('pointerdown', stopCanvasLeak);
      el.addEventListener('mousedown', stopCanvasLeak);
    }

    if (this.radarCanvas) {
      let radarDragging = false;
      const emitRadar = (ev: PointerEvent): void => {
        if (!this.radarCanvas) return;
        const rect = this.radarCanvas.getBoundingClientRect();
        const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
        const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
        this.radarClickHandler?.(nx, ny);
      };
      this.radarCanvas.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        radarDragging = true;
        emitRadar(ev);
      });
      this.radarCanvas.addEventListener('pointermove', (ev) => {
        if (!radarDragging) return;
        ev.stopPropagation();
        emitRadar(ev);
      });
      window.addEventListener('pointerup', () => {
        radarDragging = false;
      });
    }

    this.presetButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-preset-id]'),
    );
    this.tacticButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-tactic]'));

    for (const btn of this.presetButtons) {
      btn.addEventListener('click', () => {
        const presetId = btn.dataset.presetId as PvpPresetId | undefined;
        if (presetId) {
          this.presetChangeHandler?.(presetId);
        }
      });
    }

    for (const btn of this.tacticButtons) {
      btn.addEventListener('click', () => {
        const tactic = btn.dataset.tactic as TeamTactic | undefined;
        if (tactic) {
          this.setTactic(tactic);
          this.tacticChangeHandler?.(tactic);
        }
      });
    }

    this.centerCamBtn.addEventListener('click', () => {
      this.centerCamHandler?.();
    });

    const triggerLongShotOnce = (): void => {
      if (this.longShotBtn.hidden || this.longShotBtn.disabled) {
        return;
      }
      const now = performance.now();
      if (now - this.lastLongShotFireAt < 180) {
        return;
      }
      this.lastLongShotFireAt = now;
      this.longShotHandler?.();
    };

    // Disparo inmediato en pointerdown (evita pérdidas por arrastre/cambio de frame) + soporte click accesible
    this.longShotBtn.addEventListener('pointerdown', (ev: PointerEvent) => {
      if (ev.button !== 0) {
        return;
      }
      ev.stopPropagation();
      ev.preventDefault();
      triggerLongShotOnce();
    });

    this.longShotBtn.addEventListener('click', (ev: MouseEvent) => {
      ev.stopPropagation();
      triggerLongShotOnce();
    });

    this.benchBtn.addEventListener('click', () => {
      this.benchOpenHandler?.();
    });

    this.cutsceneModeSelect.addEventListener('change', () => {
      const mode = this.cutsceneModeSelect.value as CutsceneFrequencyMode;
      saveCutsceneFrequencyMode(mode);
      this.cutsceneModeHandler?.(mode);
    });

    this.cutsceneSpeedBtn.addEventListener('click', () => {
      const next: CutsceneSpeedMode = this.cutsceneSpeedMode === 1 ? 1.5 : 1;
      this.setCutsceneSpeedMode(next);
      this.cutsceneSpeedHandler?.(next);
    });

    this.cutsceneBgToggleBtn.addEventListener('click', () => {
      const next: CutsceneBackgroundMode = this.cutsceneBgMode === 'stadium' ? 'black' : 'stadium';
      this.setCutsceneBgMode(next);
      this.cutsceneBgHandler?.(next);
    });

    this.tacticalSlowBtn?.addEventListener('click', () => {
      this.tacticalSlowHandler?.();
    });

    const hudMuteBtn = container.querySelector<HTMLButtonElement>('[data-role="hud-audio-mute"]');
    const hudVolSlider = container.querySelector<HTMLInputElement>('[data-role="hud-audio-vol"]');
    if (hudMuteBtn || hudVolSlider) {
      hudMuteBtn?.addEventListener('click', () => {
        audioManager.toggleMute();
        if (!audioManager.isMuted()) {
          audioManager.playSfx('ui_nav', 0.8);
        }
      });
      hudVolSlider?.addEventListener('input', () => {
        audioManager.setVolume(Number(hudVolSlider.value) / 100);
      });
      audioManager.subscribe((prefs) => {
        if (hudMuteBtn) {
          hudMuteBtn.textContent = prefs.muted || prefs.volume <= 0.001 ? '🔇' : '🔊';
        }
        if (hudVolSlider) {
          hudVolSlider.value = String(Math.round(prefs.volume * 100));
        }
      });
    }
  }

  public onCutsceneModeChange(handler: (mode: CutsceneFrequencyMode) => void): void {
    this.cutsceneModeHandler = handler;
  }

  public onCutsceneSpeedChange(handler: (speed: CutsceneSpeedMode) => void): void {
    this.cutsceneSpeedHandler = handler;
  }

  public onCutsceneBgChange(handler: (mode: CutsceneBackgroundMode) => void): void {
    this.cutsceneBgHandler = handler;
  }

  public onTacticalSlowToggle(handler: () => void): void {
    this.tacticalSlowHandler = handler;
  }

  private initFuryPipGrid(
    side: 'home' | 'away',
    container: HTMLElement | null,
    count: number,
  ): void {
    if (!container) return;
    container.innerHTML = '';
    const nodes: Array<{
      readonly slot: HTMLElement;
      readonly img: HTMLImageElement;
      readonly fallback: HTMLElement;
      lastKey: string;
    }> = [];
    for (let i = 0; i < count; i++) {
      const slot = document.createElement('span');
      slot.className = 'fury-pip';
      slot.title = `Pase único #${i + 1}`;

      const img = document.createElement('img');
      img.className = 'fury-pip-face';
      img.width = 30;
      img.height = 30;
      img.decoding = 'async';
      img.alt = '';
      img.hidden = true;

      const fallback = document.createElement('span');
      fallback.className = 'fury-pip-fallback';
      fallback.textContent = String(i + 1);

      img.addEventListener('error', () => {
        img.hidden = true;
        fallback.hidden = false;
      });

      slot.appendChild(img);
      slot.appendChild(fallback);
      container.appendChild(slot);
      nodes.push({ slot, img, fallback, lastKey: '' });
    }
    this.furyPipNodes[side] = nodes;
  }

  public setFuryState(state: FuryHudState): void {
    const updateSide = (
      side: 'home' | 'away',
      snap: TeamFuryHudSnapshot,
      cardEl: HTMLElement | null,
      counterEl: HTMLElement | null,
      fillEl: HTMLElement | null,
      bonusEl: HTMLElement | null,
      pipsEl: HTMLElement | null,
    ): void => {
      if (!cardEl || !counterEl || !fillEl || !bonusEl || !pipsEl) return;
      const isActive = snap.activeSec > 0.01;
      const pct = isActive
        ? Math.max(0, Math.min(100, (snap.activeSec / Math.max(0.1, snap.maxSec)) * 100))
        : Math.max(0, Math.min(100, (snap.uniquePasses / Math.max(1, snap.targetPasses)) * 100));

      cardEl.classList.toggle('is-active', isActive);
      cardEl.classList.toggle('is-building', !isActive && snap.uniquePasses > 0);
      fillEl.style.width = `${pct.toFixed(1)}%`;
      counterEl.textContent = isActive
        ? `🔥 ${snap.activeSec.toFixed(1)}s`
        : `${snap.uniquePasses} / ${snap.targetPasses}`;
      bonusEl.textContent = isActive
        ? `ACTIVA · -30% PT · +12% Pot/Vel`
        : `Ataq +${snap.offenseBonusPct.toFixed(1)}% · Robo +${snap.defenseBonusPct.toFixed(1)}%`;

      // Actualizar de forma incremental la rejilla 5x2 de retratos 2D sin recrear el DOM por frame
      const totalPips = Math.max(1, snap.targetPasses);
      if (this.furyPipNodes[side].length !== totalPips) {
        this.initFuryPipGrid(side, pipsEl, totalPips);
      }
      const nodes = this.furyPipNodes[side];
      for (let i = 0; i < totalPips; i++) {
        const node = nodes[i];
        if (!node) continue;
        const filled = isActive || i < snap.uniquePasses;
        const participant = snap.participants[i];
        const nextKey = `${filled ? 1 : 0}|${participant?.entityId ?? ''}|${participant?.faceUrl ?? ''}|${participant?.shortName ?? ''}`;
        if (nextKey === node.lastKey) {
          continue;
        }
        node.lastKey = nextKey;
        node.slot.classList.toggle('is-filled', filled);

        if (filled && participant) {
          const displayLabel =
            participant.shortName && participant.name && participant.shortName !== participant.name
              ? `${participant.shortName} (${participant.name})`
              : participant.name || participant.shortName;
          node.slot.title = displayLabel;
          const initials = (participant.shortName || participant.name).slice(0, 2).toUpperCase();
          node.fallback.textContent = initials;
          if (participant.faceUrl) {
            node.img.src = participant.faceUrl;
            node.img.alt = participant.shortName;
            node.img.hidden = false;
            node.fallback.hidden = true;
          } else {
            node.img.hidden = true;
            node.img.removeAttribute('src');
            node.fallback.hidden = false;
          }
        } else {
          node.slot.title = `Pase único #${i + 1}`;
          node.img.hidden = true;
          node.img.removeAttribute('src');
          node.img.alt = '';
          node.fallback.textContent = String(i + 1);
          node.fallback.hidden = false;
        }
      }
    };

    updateSide(
      'home',
      state.home,
      this.furyHomeCardEl,
      this.furyHomeCounterEl,
      this.furyHomeFillEl,
      this.furyHomeBonusEl,
      this.furyHomePipsEl,
    );
    updateSide(
      'away',
      state.away,
      this.furyAwayCardEl,
      this.furyAwayCounterEl,
      this.furyAwayFillEl,
      this.furyAwayBonusEl,
      this.furyAwayPipsEl,
    );
  }

  public showFuryBanner(team: 'player' | 'rival', teamName: string): void {
    if (!this.furyBannerEl) return;
    if (this.furyBannerTimer !== null) {
      window.clearTimeout(this.furyBannerTimer);
      this.furyBannerTimer = null;
    }
    this.furyBannerEl.className = `field-fury-banner field-fury-banner--${team}`;
    this.furyBannerEl.innerHTML = `
      <span class="field-fury-banner-title">🔥 ¡FURIA! 5s</span>
      <span class="field-fury-banner-sub">${escapeHtml(teamName)} · 10 pases únicos · -30% PT · +12% Vel/Pot</span>
    `;
    this.furyBannerEl.hidden = false;
    this.furyBannerTimer = window.setTimeout(() => {
      if (this.furyBannerEl) {
        this.furyBannerEl.hidden = true;
        this.furyBannerEl.innerHTML = '';
      }
      this.furyBannerTimer = null;
    }, 1750);
  }

  public setPassComboState(state: PassComboHudState): void {
    if (!this.passComboBadgeEl) return;
    if (state.count < 2 || !state.team) {
      this.passComboBadgeEl.hidden = true;
      this.passComboBadgeEl.innerHTML = '';
      return;
    }
    const bonusText = state.bonusPct > 0 ? ` · +${state.bonusPct.toFixed(1)}%` : '';
    this.passComboBadgeEl.className = `field-combo-badge field-combo-badge--${state.team}`;
    this.passComboBadgeEl.innerHTML = `⚡ <strong>${state.count}/10 ÚNICOS</strong>${bonusText}`;
    this.passComboBadgeEl.hidden = false;
  }

  public setUrgencyState(active: boolean, isCloseScore: boolean): void {
    this.clockBoxEl.classList.toggle('is-urgent', active);
    this.clockBoxEl.classList.toggle('is-close', active && isCloseScore);
    if (this.urgencyVignetteEl) {
      this.urgencyVignetteEl.hidden = !active;
      this.urgencyVignetteEl.classList.toggle('is-close', active && isCloseScore);
    }
  }

  public onRadarClick(handler: (normX: number, normY: number) => void): void {
    this.radarClickHandler = handler;
  }

  public getRadarCanvas(): HTMLCanvasElement | null {
    return this.radarCanvas;
  }

  public setTacticalSlowState(state: TacticalSlowHudState): void {
    if (!this.tacticalSlowBtn) return;
    const inCooldown = state.cooldownSec > 0.01;
    this.tacticalSlowBtn.disabled = inCooldown;
    this.tacticalSlowBtn.classList.toggle('is-active', !inCooldown && state.active);
    this.tacticalSlowBtn.classList.toggle('is-cooldown', inCooldown);

    let label = '⏱ Táctica';
    let barPct = 100;

    if (inCooldown) {
      label = `⏱ Recarga ${Math.ceil(state.cooldownSec)}s`;
      barPct = Math.max(
        0,
        Math.min(100, ((state.maxCooldownSec - state.cooldownSec) / Math.max(0.1, state.maxCooldownSec)) * 100),
      );
    } else if (state.active) {
      const secText = Math.max(0, state.remainingSec).toFixed(1);
      label = `⏱ ${secText}s`;
      barPct = Math.max(0, Math.min(100, (state.remainingSec / Math.max(0.1, state.maxSec)) * 100));
    } else if (state.remainingSec < state.maxSec - 0.08) {
      label = `⏱ Táctica ${state.remainingSec.toFixed(1)}s`;
      barPct = Math.max(0, Math.min(100, (state.remainingSec / Math.max(0.1, state.maxSec)) * 100));
    }

    if (this.tacticalSlowLabelEl) {
      this.tacticalSlowLabelEl.textContent = label;
    } else {
      this.tacticalSlowBtn.textContent = label;
    }
    if (this.tacticalSlowBarEl) {
      this.tacticalSlowBarEl.style.width = `${barPct.toFixed(1)}%`;
    }
  }

  public setCutsceneMode(mode: CutsceneFrequencyMode): void {
    this.cutsceneModeSelect.value = mode;
    saveCutsceneFrequencyMode(mode);
  }

  public setCutsceneSpeedMode(speed: CutsceneSpeedMode): void {
    this.cutsceneSpeedMode = speed;
    this.cutsceneSpeedBtn.textContent = `⏩ ${speed}×`;
    saveCutsceneSpeedMode(speed);
  }

  public setCutsceneBgMode(mode: CutsceneBackgroundMode): void {
    this.cutsceneBgMode = mode;
    this.cutsceneBgToggleBtn.textContent = mode === 'stadium' ? '🏟️ Campo' : '■ Negro';
    saveCutsceneBackgroundMode(mode);
  }

  public onPresetChange(handler: (presetId: PvpPresetId) => void): void {
    this.presetChangeHandler = handler;
  }

  public onTacticChange(handler: (tactic: TeamTactic) => void): void {
    this.tacticChangeHandler = handler;
  }

  public onCenterCamera(handler: () => void): void {
    this.centerCamHandler = handler;
  }

  public onLongShotClick(handler: () => void): void {
    this.longShotHandler = handler;
  }

  public onBenchClick(handler: () => void): void {
    this.benchOpenHandler = handler;
  }

  public setTeamNames(homeName: string, awayName: string): void {
    this.homeNameEl.textContent = homeName;
    this.awayNameEl.textContent = awayName;
    if (this.furyHomeTitleEl) this.furyHomeTitleEl.textContent = homeName;
    if (this.furyAwayTitleEl) this.furyAwayTitleEl.textContent = awayName;
  }

  public setBenchAvailability(enabled: boolean, reasonLabel?: string): void {
    this.benchBtn.disabled = !enabled;
    this.benchBtn.classList.toggle('is-locked', !enabled);
    if (enabled) {
      this.benchBtn.textContent = '🔄 Cambios / Form.';
      this.benchBtn.title = 'Abrir cambios, recolocación y formación (P)';
    } else {
      this.benchBtn.textContent = reasonLabel ?? '🔒 Cambios (gol/desc.)';
      this.benchBtn.title =
        'Cambios y formación disponibles solo a balón parado (saque inicial, tras gol o descanso)';
    }
  }

  public setHalf(half: MatchHalf): void {
    this.halfLabelEl.textContent = half === 'ET' ? 'PRÓRROGA' : `${half}ª PARTE`;
  }

  public setTactic(tactic: TeamTactic): void {
    for (const btn of this.tacticButtons) {
      btn.classList.toggle('is-active', btn.dataset.tactic === tactic);
    }
  }

  public setLongShotButton(
    available: boolean,
    techName?: string,
    mode: 'long' | 'area' | 'clear' = 'long',
  ): void {
    const key = available ? `1|${mode}|${techName ?? ''}` : '0';
    if (key === this.lastLongShotRenderKey) {
      return;
    }
    this.lastLongShotRenderKey = key;

    this.longShotBtn.hidden = !available;
    this.longShotBtn.disabled = !available;
    if (!available) {
      if (this.longShotMainEl) this.longShotMainEl.textContent = '';
      if (this.longShotSubEl) this.longShotSubEl.textContent = '';
      this.longShotBtn.removeAttribute('title');
      return;
    }

    let mainText: string;
    let subText: string;
    let titleText: string;

    if (mode === 'clear') {
      mainText = '🦶 DESPEJAR [T]';
      subText = techName ?? 'Zona neutra';
      titleText = 'Despeje largo automático hacia campo contrario (T)';
    } else if (mode === 'area') {
      mainText = '🔥 TIRAR [T]';
      subText = techName ?? 'En área';
      titleText = 'Disparar a portería (T)';
    } else {
      mainText = '🔥 T [L]';
      subText = techName ?? 'Lejano';
      titleText = techName ? `Tiro Lejano [L]: ${techName} (T)` : 'Tiro Lejano [L] (T)';
    }

    if (this.longShotMainEl && this.longShotSubEl) {
      this.longShotMainEl.textContent = mainText;
      this.longShotSubEl.textContent = subText;
    } else {
      this.longShotBtn.textContent = `${mainText} ${subText}`;
    }
    this.longShotBtn.title = titleText;
  }

  public setPresetState(presetId: PvpPresetId, infoText: string, usedRomData: boolean): void {
    this.presetBadgeEl.textContent = usedRomData ? 'ROM IE2' : 'LOCAL';
    this.presetBadgeEl.classList.toggle('hud-rom-badge--rom', usedRomData);
    this.presetInfoEl.textContent = infoText;

    for (const btn of this.presetButtons) {
      btn.classList.toggle('is-active', btn.dataset.presetId === presetId);
    }
  }

  public setSelectedPlayer(profile: PlayerProfile | null): void {
    if (!profile) {
      this.lastSelectedProfileId = null;
      this.selectedStripEl.innerHTML = '';
      return;
    }

    const { stats } = profile;
    const pePct = stats.maxPe > 0 ? Math.round((stats.pe / stats.maxPe) * 100) : 0;
    const ptPct = stats.maxPt > 0 ? Math.round((stats.pt / stats.maxPt) * 100) : 0;
    const isTired = pePct < 45;
    const hasLongShot = profile.hissatsu.some((h) => h.type === 'TIRO' && Boolean(h.isLongShot));

    // Evitar reconstruir el DOM (y recargar <img>) si sigue seleccionado el mismo jugador -> 0 tirones en pases
    if (
      this.lastSelectedProfileId === profile.id &&
      this.lastSelectedHasLongShot === hasLongShot
    ) {
      const peFill = this.selectedStripEl.querySelector<HTMLElement>('[data-role="sel-pe-fill"]');
      const peNum = this.selectedStripEl.querySelector<HTMLElement>('[data-role="sel-pe-num"]');
      const ptFill = this.selectedStripEl.querySelector<HTMLElement>('[data-role="sel-pt-fill"]');
      const ptNum = this.selectedStripEl.querySelector<HTMLElement>('[data-role="sel-pt-num"]');
      const tiredPill = this.selectedStripEl.querySelector<HTMLElement>('[data-role="sel-tired"]');
      if (peFill && peNum && ptFill && ptNum) {
        peFill.style.width = `${pePct}%`;
        peFill.className = `hud-bar-fill ${isTired ? 'hud-bar-fill--tired' : 'hud-bar-fill--pe'}`;
        peNum.textContent = `${stats.pe}/${stats.maxPe}`;
        ptFill.style.width = `${ptPct}%`;
        ptNum.textContent = `${stats.pt}/${stats.maxPt}`;
        if (tiredPill) tiredPill.hidden = !isTired;
        return;
      }
    }

    this.lastSelectedProfileId = profile.id;
    this.lastSelectedHasLongShot = hasLongShot;

    this.selectedStripEl.innerHTML = `
      ${renderPixelPortraitHtml(profile, 48, 'hud-selected-portrait')}
      <div class="hud-selected-body">
        <div class="hud-selected-head">
          <span class="hud-selected-name">${escapeHtml(profile.shortName)}</span>
          <span class="hud-level-pill">Nv.${stats.level}</span>
          ${renderElementPillHtml(profile.element)}
          <span class="hud-role-tag">${profile.role}</span>
          ${hasLongShot ? '<span class="tech-flag-badge tech-flag-badge--long" title="Tiene Tiro Lejano [L]">L</span>' : ''}
          <span class="hud-tired-pill" data-role="sel-tired" ${isTired ? '' : 'hidden'}>Cansado</span>
        </div>
        <div class="hud-selected-bars">
          <span class="hud-mini-bar">
            <span class="hud-bar-label hud-bar-label--pe">PE</span>
            <span class="hud-bar-track hud-bar-track--mini">
              <span class="hud-bar-fill ${isTired ? 'hud-bar-fill--tired' : 'hud-bar-fill--pe'}" data-role="sel-pe-fill" style="width:${pePct}%"></span>
            </span>
            <span class="hud-bar-num" data-role="sel-pe-num">${stats.pe}/${stats.maxPe}</span>
          </span>
          <span class="hud-mini-bar">
            <span class="hud-bar-label hud-bar-label--pt">PT</span>
            <span class="hud-bar-track hud-bar-track--mini">
              <span class="hud-bar-fill hud-bar-fill--pt" data-role="sel-pt-fill" style="width:${ptPct}%"></span>
            </span>
            <span class="hud-bar-num" data-role="sel-pt-num">${stats.pt}/${stats.maxPt}</span>
          </span>
        </div>
      </div>
    `;
  }

  public showEvolutionNotice(event: HissatsuUseResult): void {
    if (this.evoToastTimer !== null) {
      window.clearTimeout(this.evoToastTimer);
      this.evoToastTimer = null;
    }

    this.evoToastEl.hidden = false;
    this.evoToastEl.innerHTML = `
      <span class="hud-evo-star">★</span>
      <span class="hud-evo-text">
        <strong>¡EVOLUCIÓN!</strong>
        ${escapeHtml(event.playerShortName)}:
        <span>${escapeHtml(event.baseName)}</span>
        →
        <strong>${escapeHtml(event.displayName)}</strong>
        <span class="hud-evo-bonus">+${event.newBonus} Pot.</span>
        <span class="hud-evo-uses">(${event.newUses} usos)</span>
      </span>
    `;

    this.evoToastTimer = window.setTimeout(() => {
      this.evoToastEl.hidden = true;
      this.evoToastTimer = null;
    }, 6000);
  }

  public setFreeCameraActive(active: boolean): void {
    this.camModeEl.textContent = active ? 'Libre' : 'Siguiendo';
    this.camModeEl.classList.toggle('is-free', active);
    this.centerCamBtn.classList.toggle('is-highlight', active);
  }

  public setScore(home: number, away: number): void {
    this.homeScoreEl.textContent = String(home);
    this.awayScoreEl.textContent = String(away);
  }

  public setTime(remainingSeconds: number): void {
    this.timerEl.textContent = formatMatchClock(remainingSeconds);
  }

  public setStatus(text: string): void {
    this.statusEl.textContent = text;
  }

  public setDuelExpanded(active: boolean): void {
    this.rootEl.classList.toggle('is-duel-active', active);
  }

  public showDuel(
    homeFighter: PlayerProfile,
    awayFighter: PlayerProfile,
    statusText: string,
    homeRoleTag = 'ATACANTE',
    awayRoleTag = 'DEFENSOR',
  ): void {
    this.updateDuelStats(homeFighter, awayFighter, homeRoleTag, awayRoleTag);
    this.setStatus(statusText);
    this.setDuelExpanded(true);
  }

  public updateDuelStats(
    homeFighter: PlayerProfile,
    awayFighter: PlayerProfile,
    homeRoleTag = 'ATACANTE',
    awayRoleTag = 'DEFENSOR',
  ): void {
    this.homeDuelCardEl.innerHTML = this.renderFighterMarkup(homeFighter, homeRoleTag, 'home');
    this.awayDuelCardEl.innerHTML = this.renderFighterMarkup(awayFighter, awayRoleTag, 'away');
  }

  public hideDuel(): void {
    this.setDuelExpanded(false);
  }

  private renderFighterMarkup(
    profile: PlayerProfile,
    roleTag: string,
    side: 'home' | 'away',
  ): string {
    const { stats } = profile;
    const pePct = stats.maxPe > 0 ? Math.round((stats.pe / stats.maxPe) * 100) : 0;
    const ptPct = stats.maxPt > 0 ? Math.round((stats.pt / stats.maxPt) * 100) : 0;
    const portraitHtml = renderPixelPortraitHtml(
      profile,
      64,
      side === 'home' ? 'pixel-portrait-frame--home' : 'pixel-portrait-frame--away',
    );

    return `
      <div class="hud-fighter-layout hud-fighter-layout--${side}">
        ${portraitHtml}
        <div class="hud-fighter-body">
          <div class="hud-fighter-header">
            <span class="hud-fighter-name">${escapeHtml(profile.name)}</span>
            <span class="hud-fighter-meta">
              <span class="hud-level-pill">Nv. ${stats.level}</span>
              ${renderElementPillHtml(profile.element)}
              <span class="hud-role-tag">${escapeHtml(roleTag)}</span>
            </span>
          </div>
          <div class="hud-bars">
            <div class="hud-bar-row">
              <span class="hud-bar-label hud-bar-label--pe">PE</span>
              <div class="hud-bar-track">
                <div class="hud-bar-fill hud-bar-fill--pe" style="width: ${pePct}%"></div>
              </div>
              <span class="hud-bar-num">${stats.pe}/${stats.maxPe}</span>
            </div>
            <div class="hud-bar-row">
              <span class="hud-bar-label hud-bar-label--pt">PT</span>
              <div class="hud-bar-track">
                <div class="hud-bar-fill hud-bar-fill--pt" style="width: ${ptPct}%"></div>
              </div>
              <span class="hud-bar-num">${stats.pt}/${stats.maxPt}</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private requireElement(root: HTMLElement, selector: string): HTMLElement {
    const element = root.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`No se encontró el elemento del HUD: ${selector}`);
    }
    return element;
  }
}
