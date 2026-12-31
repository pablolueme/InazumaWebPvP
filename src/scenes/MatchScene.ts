import Phaser from 'phaser';
import { audioManager } from '../core/audioManager';
import {
  applyDuelResourceCosts,
  applyShotBlockResourceCosts,
  applyShotDuelResourceCosts,
  calculateShotPower,
  chooseAiShotBlockAction,
  chooseKeeperAction,
  chooseRivalAttackAction,
  chooseRivalDuelAction,
  getAffordableLongShots,
  getEffectivePtCost,
  getHissatsuDisplayName,
  resolveDuel,
  resolveShotBlock,
  resolveShotDuel,
} from '../core/duelEngine';
import type {
  DuelChoice,
  DuelOptions,
  DuelResult,
  Hissatsu,
  ShotChoice,
  ShotDuelOptions,
  ShotDuelResult,
} from '../core/duelEngine';
import { defaultHissatsuProgress } from '../core/hissatsuProgress';
import type { HissatsuUseResult } from '../core/hissatsuProgress';
import {
  BLUE_PENALTY_BOUNDS,
  EXTRA_TIME_DURATION_SECONDS,
  FURY_DURATION_SEC,
  FURY_PASS_TARGET,
  FURY_POWER_BONUS,
  FURY_PT_DISCOUNT,
  FURY_SPEED_BONUS,
  ONLINE_DEADBALL_TIMEOUT_SEC,
  PLAYABLE_BOUNDS,
  RED_PENALTY_BOUNDS,
  URGENCY_THRESHOLD_SEC,
  VERTICAL_PITCH,
  clamp,
  clampPoint,
  createEmptyTeamMatchStats,
  distanceBetween,
  getHalfDurationSeconds,
  getPassChainDefenseBonus,
  getPassChainOffenseBonus,
  isPointInPenaltyArea,
  loadMatchDurationMode,
  sanitizeRouteFromOrigin,
  saveMatchDurationMode,
} from '../core/matchTypes';
import type {
  MatchDurationMode,
  MatchHalf,
  MatchStatsSnapshot,
  RectBounds,
  TeamId,
  TeamMatchStats,
  TeamTactic,
  Vec2,
} from '../core/matchTypes';
import {
  createPvpPresetMatch,
  getPlayerSpriteUrl,
  loadRomDatabase,
  loadRomSpriteManifest,
  mapFormationSlotToPitch,
} from '../data/romDatabase';
import type { MatchOutcomeReward } from '../core/accountStore';
import type {
  PvpMatchSetup,
  PvpPlayerBlueprint,
  PvpPresetId,
  RomDatabase,
  RomSpriteManifest,
  SpriteAnimName,
} from '../data/romDatabase';
import type { Cutscene3DOverlay, CutsceneBranch } from '../ui/Cutscene3DOverlay';
import type { DuelOverlay } from '../ui/DuelOverlay';
import {
  loadCutsceneBackgroundMode,
  loadCutsceneFrequencyMode,
  loadCutsceneSpeedMode,
} from '../ui/TopScreenHud';
import type {
  CutsceneBackgroundMode,
  CutsceneFrequencyMode,
  CutsceneSpeedMode,
  FuryParticipantSlot,
  TopScreenHud,
} from '../ui/TopScreenHud';
import { PlayerEntity } from './PlayerEntity';
import type { AutoMoveTarget } from './PlayerEntity';

type AimMode = 'none' | 'route' | 'pass';

const COLORS = {
  apron: 0x1b4d24,
  turfDark: 0x2b7a32,
  turfLight: 0x358f3d,
  line: 0xffffff,
  goalNetBg: 0x0b1610,
  goalNetGrid: 0xd9e4dd,
  goalPost: 0xf8fafc,
  pathOutline: 0x422006,
  pathYellow: 0xfacc15,
  passOk: 0x38bdf8,
  passOutOfRange: 0xef4444,
} as const;

const GRAB_PLAYER_RADIUS = 38;
const CARRIER_PASS_DEADZONE_RADIUS = 56;
const ROUTE_DRAG_MIN_PX = 14;
const ROUTE_START_DEADZONE_PX = 18;
const PATH_SAMPLE_DISTANCE = 14;
const GOAL_CLICK_MARGIN = 35;

const MAX_PASS_RANGE = 250;
const GK_MAX_PASS_RANGE = 340;
const PASS_MAGNET_RADIUS = 70;
const BALL_PICKUP_RADIUS = 28;
const BALL_FRICTION_RATE = 1.45;
const GK_HOLD_MAX_SEC = 6.0;
const RIVAL_GK_PASS_DELAY_MS = 950;
const GK_SWEEP_SPEED_PX = 112;

// Velocidades automáticas equilibradas para el campo compacto 1020x1400
const AUTO_ADVANCE_SPEED_PX = 40;
const TEAMMATE_SUPPORT_SPEED_PX = 48;
const TEAMMATE_CATCHUP_SPEED_PX = 76;
const LOOSE_BALL_CHASE_SPEED_PX = 96;
const BLUE_PRESS_SPEED_PX = 64;
const BLUE_PRESS_RADIUS = 215;
const RIVAL_ZONE_SPEED_PX = 44;
const RIVAL_CATCHUP_SPEED_PX = 68;
const RIVAL_PRESS_SPEED_PX = 76;
const RIVAL_CARRY_SPEED_PX = 46;
const RIVAL_PRESS_RADIUS = 230;
const RIVAL_SHOT_ZONE_DEPTH = 185;
const AREA_SHOT_DISTANCE_PX = 312;

const TACTICAL_SLOW_MAX_SEC = 5.0;
const TACTICAL_SLOW_COOLDOWN_SEC = 15.0;

const DUEL_TRIGGER_DISTANCE = 44;
const COUNTER_WINDOW_MS = 1000;
const DUEL_RESULT_DISPLAY_MS = 1550;
const NORMAL_DUEL_RESULT_DISPLAY_MS = 950;
const SHOT_BLOCK_RESULT_DISPLAY_MS = 1250;
const GOAL_CELEBRATION_DISPLAY_MS = 1750;
const WINNER_IMMUNITY_MS = 2800;
const LOSER_STUN_MS = 2200;
const BASE_CAMERA_ZOOM = 1.25;

const TEAMMATE_MIN_SEPARATION_PX = 96;
const CARRIER_SUPPORT_MIN_DIST_PX = 114;

const PITCH_LEFT = VERTICAL_PITCH.fieldX;
const PITCH_RIGHT = VERTICAL_PITCH.fieldX + VERTICAL_PITCH.fieldWidth;
const PITCH_CX = VERTICAL_PITCH.fieldX + VERTICAL_PITCH.fieldWidth / 2;
const PITCH_CY = VERTICAL_PITCH.fieldY + VERTICAL_PITCH.fieldHeight / 2;
const PITCH_TOP = VERTICAL_PITCH.fieldY;
const PITCH_BOTTOM = VERTICAL_PITCH.fieldY + VERTICAL_PITCH.fieldHeight;

const BLUE_GK_BOUNDS: RectBounds = {
  minX: PITCH_CX - VERTICAL_PITCH.goalAreaWidth / 2 + 22,
  maxX: PITCH_CX + VERTICAL_PITCH.goalAreaWidth / 2 - 22,
  minY: PITCH_BOTTOM - VERTICAL_PITCH.goalAreaDepth + 18,
  maxY: PITCH_BOTTOM - 24,
};

const RED_GK_BOUNDS: RectBounds = {
  minX: PITCH_CX - VERTICAL_PITCH.goalAreaWidth / 2 + 22,
  maxX: PITCH_CX + VERTICAL_PITCH.goalAreaWidth / 2 - 22,
  minY: PITCH_TOP + 24,
  maxY: PITCH_TOP + VERTICAL_PITCH.goalAreaDepth - 18,
};

export class MatchScene extends Phaser.Scene {
  private bluePlayers: PlayerEntity[] = [];
  private redPlayers: PlayerEntity[] = [];
  private allPlayers: PlayerEntity[] = [];
  private blueBench: PvpPlayerBlueprint[] = [];
  private redBench: PvpPlayerBlueprint[] = [];
  private blueKeeper!: PlayerEntity;
  private redKeeper!: PlayerEntity;
  private selectedPlayer!: PlayerEntity;

  private ball!: Phaser.GameObjects.Container;
  private ballShadow!: Phaser.GameObjects.Ellipse;
  private ballGraphic!: Phaser.GameObjects.Graphics;
  private ballHeight = 0;
  private passArcTotalDist = 0;
  private passArcStartPos: Vec2 = { x: PITCH_CX, y: PITCH_CY };
  private passArcPeakHeight = 0;
  private ballCarrier: PlayerEntity | null = null;
  private ballVx = 0;
  private ballVy = 0;
  private lastPasser: PlayerEntity | null = null;
  private lastPassCountsForCombo = true;
  private intendedPassReceiver: PlayerEntity | null = null;
  private passIgnoreUntil = 0;
  private gkPassScheduledAt: number | null = null;
  private gkHoldRemainingSec: number | null = null;
  private rivalAiCooldownUntil = 0;
  private aiLiveSubCheckAt = 0;
  private aiSubsUsed = 0;
  private participatedBlueRomIds = new Set<number>();

  private cameraSnapUntil = 0;
  private isFreeCameraActive = false;
  private isFreeCameraDragging = false;
  private cameraPanLastScreen: Vec2 = { x: 0, y: 0 };

  private pathGraphics!: Phaser.GameObjects.Graphics;
  private activePassMarkerGraphics!: Phaser.GameObjects.Graphics;
  private passAimGraphics!: Phaser.GameObjects.Graphics;
  private shotConeGraphics!: Phaser.GameObjects.Graphics;
  private shotTrailGraphics!: Phaser.GameObjects.Graphics;
  private ballTrailGraphics!: Phaser.GameObjects.Graphics;
  private duelFxGraphics!: Phaser.GameObjects.Graphics;
  private comboFloatBadge!: Phaser.GameObjects.Text;
  private goalNetGraphics!: Phaser.GameObjects.Graphics;
  private ballTrailPoints: Vec2[] = [];
  private passComboTeam: TeamId | null = null;
  private passComboCount = 0;
  private passChainParticipants = new Set<string>();
  private passChainEntries: FuryParticipantSlot[] = [];
  private activePassTarget: {
    readonly point: Vec2;
    readonly team: TeamId;
    readonly receiver: PlayerEntity | null;
    readonly launchedAt: number;
    readonly isSnapped: boolean;
  } | null = null;
  private activePassHighlightedReceiver: PlayerEntity | null = null;
  private furyActiveRemainingSec: Record<TeamId, number> = { player: 0, rival: 0 };
  private responsiveBaseZoom = BASE_CAMERA_ZOOM;
  private currentCameraZoom = BASE_CAMERA_ZOOM;
  private ambienceUpdateTimer = 0;
  private lastUrgencyKey = '';
  private goalNetRippleSide: 'top' | 'bottom' | null = null;
  private goalNetRippleStart = 0;
  private dustPool: Array<{
    sprite: Phaser.GameObjects.Arc;
    vx: number;
    vy: number;
    life: number;
    maxLife: number;
    active: boolean;
  }> = [];
  private lastFacingByPlayer = new Map<string, { fx: number; fy: number; wasMoving: boolean }>();
  private aimMode: AimMode = 'none';
  private dragCandidatePlayer: PlayerEntity | null = null;
  private routeStartPointerWorld: Vec2 = { x: PITCH_CX, y: PITCH_CY };
  private draftPath: Vec2[] = [];
  private routeDragLength = 0;
  private passAimWorld: Vec2 = { x: PITCH_CX, y: PITCH_CY };
  private hoverWorldPoint: Vec2 | null = null;
  private hoveredPassReceiver: PlayerEntity | null = null;
  private tacticalSlowManual = false;
  private tacticalSlowRemainingSec = TACTICAL_SLOW_MAX_SEC;
  private tacticalSlowCooldownSec = 0;
  private tacticalSlowScale = 1;
  private radarRefreshTimer = 0;
  private auraRefreshTimer = 0;
  private hitstopUntil = 0;

  private isDuelActive = false;
  private isMatchReady = false;
  private isSceneShutdown = false;
  private deadBallPhase: 'none' | 'kickoff_start' | 'kickoff_goal' | 'halftime' | 'extra_time_kickoff' =
    'none';
  private deadBallKickoffTeam: TeamId = 'player';
  private isExtraTime = false;
  private activeFormationRomId = 0;
  public readonly onlineDeadballTimeoutSec = ONLINE_DEADBALL_TIMEOUT_SEC;
  private matchStats: Record<TeamId, TeamMatchStats> = {
    player: createEmptyTeamMatchStats(),
    rival: createEmptyTeamMatchStats(),
  };
  private romDb: RomDatabase | null = null;
  private spriteManifest: RomSpriteManifest | null = null;
  private activePresetId: PvpPresetId = 'balanced';
  private activeTactic: TeamTactic = 'balanced';
  private cutsceneMode: CutsceneFrequencyMode = loadCutsceneFrequencyMode();
  private cutsceneBgMode: CutsceneBackgroundMode = loadCutsceneBackgroundMode();
  private cutsceneSpeedMode: CutsceneSpeedMode = loadCutsceneSpeedMode();
  private activeMatchSetup: PvpMatchSetup | null = null;
  private setupToken = 0;
  private readonly hissatsuProgress = defaultHissatsuProgress;
  private homeScore = 0;
  private awayScore = 0;

  private dribblePhase = 0;
  private matchDurationMode: MatchDurationMode = loadMatchDurationMode();
  private currentHalf: MatchHalf = 1;
  private remainingSeconds = getHalfDurationSeconds(loadMatchDurationMode());
  private lastDisplayedSecond = getHalfDurationSeconds(loadMatchDurationMode());
  private hudRefreshTimer = 0;
  private topHud: TopScreenHud | null = null;
  private duelOverlay: DuelOverlay | null = null;
  private cutsceneOverlay: Cutscene3DOverlay | null = null;
  private onReturnToMenuCallback: (() => void) | null = null;
  private onMatchFinishedCallback:
    | ((homeScore: number, awayScore: number, participatedRomIds: readonly number[]) => MatchOutcomeReward)
    | null = null;
  private pendingLaunchSetup: PvpMatchSetup | null = null;
  private isSceneCreated = false;

  constructor() {
    super({ key: 'MatchScene' });
  }

  public create(): void {
    this.isSceneShutdown = false;
    this.isMatchReady = false;

    const hudCandidate = this.registry.get('topHud') as TopScreenHud | undefined;
    const overlayCandidate = this.registry.get('duelOverlay') as DuelOverlay | undefined;
    const cutsceneCandidate = this.registry.get('cutsceneOverlay') as Cutscene3DOverlay | undefined;
    const romDbPromise = this.registry.get('romDbPromise') as Promise<RomDatabase | null> | undefined;
    const spriteManifestPromise = this.registry.get('spriteManifestPromise') as
      | Promise<RomSpriteManifest | null>
      | undefined;
    this.topHud = hudCandidate ?? null;
    this.duelOverlay = overlayCandidate ?? null;
    this.cutsceneOverlay = cutsceneCandidate ?? null;

    // 1. Dibujar el campo vertical compacto + capa dinámica para ondulación de redes de gol
    const pitchGraphics = this.add.graphics();
    pitchGraphics.setDepth(0);
    this.drawVerticalPitch(pitchGraphics);

    this.goalNetGraphics = this.add.graphics();
    this.goalNetGraphics.setDepth(5);
    this.redrawGoalNets(0);

    // Pool ligero de 20 partículas de polvo de césped (sin asignaciones por frame)
    this.dustPool = [];
    for (let i = 0; i < 20; i++) {
      const puff = this.add.circle(0, 0, 3.5, 0xe2e8f0, 0);
      puff.setDepth(16);
      puff.setVisible(false);
      this.dustPool.push({ sprite: puff, vx: 0, vy: 0, life: 0, maxLife: 0.35, active: false });
    }

    // 2. Capas gráficas para rutas amarillas, marca X de pase en vuelo, apuntado y cono de bloqueo
    this.pathGraphics = this.add.graphics();
    this.pathGraphics.setDepth(10);

    this.activePassMarkerGraphics = this.add.graphics();
    this.activePassMarkerGraphics.setDepth(11);

    this.passAimGraphics = this.add.graphics();
    this.passAimGraphics.setDepth(12);

    this.shotConeGraphics = this.add.graphics();
    this.shotConeGraphics.setDepth(14);

    this.ballTrailGraphics = this.add.graphics();
    this.ballTrailGraphics.setDepth(23);

    this.shotTrailGraphics = this.add.graphics();
    this.shotTrailGraphics.setDepth(24);

    this.duelFxGraphics = this.add.graphics();
    this.duelFxGraphics.setDepth(32);

    this.comboFloatBadge = this.add
      .text(PITCH_CX, PITCH_CY, '', {
        fontFamily: 'Segoe UI, sans-serif',
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#fef08a',
        backgroundColor: '#0c4a6e',
        padding: { x: 5, y: 2 },
        stroke: '#090d16',
        strokeThickness: 2,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(35)
      .setVisible(false);

    this.ball = this.createBall(PITCH_CX, PITCH_CY);
    this.ball.setScale(0.82);
    this.ball.setDepth(25);

    // 3. Configurar cámara con límites del campo compacto y zoom base 1.25
    this.cameras.main.setBounds(0, 0, VERTICAL_PITCH.worldWidth, VERTICAL_PITCH.worldHeight);
    this.applyResponsiveCameraZoom(this.scale.width, this.scale.height);
    this.cameras.main.centerOn(PITCH_CX, PITCH_CY);

    // Desactivar menú contextual en el canvas para cámara libre fija con clic derecho
    this.input.mouse?.disableContextMenu();
    const handleWindowKeyDown = (ev: KeyboardEvent): void => {
      if (!this.isMatchReady || this.cutsceneOverlay?.isActive()) {
        return;
      }
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        return;
      }
      if (ev.code === 'Space') {
        if (!this.isDuelActive) {
          ev.preventDefault();
          this.centerCameraOnBall();
        }
        return;
      }
      if (ev.code === 'Tab' || ev.code === 'KeyC') {
        if (!this.isDuelActive) {
          ev.preventDefault();
          this.toggleTacticalSlowManual();
        }
        return;
      }
      if (ev.code === 'KeyP') {
        ev.preventDefault();
        if (this.canOpenDeadBallBench()) {
          this.openBenchOverlay(this.deadBallPhase as 'kickoff_start' | 'kickoff_goal' | 'halftime' | 'extra_time_kickoff');
        } else if (!this.isDuelActive) {
          this.topHud?.setStatus(
            '🔒 Cambios y formación solo a balón parado (saque inicial, tras gol o descanso).',
          );
        }
        return;
      }
      if (this.isDuelActive) {
        return;
      }
      if (ev.code === 'Digit1') {
        this.activeTactic = 'defensive';
        this.topHud?.setTactic('defensive');
      } else if (ev.code === 'Digit2') {
        this.activeTactic = 'balanced';
        this.topHud?.setTactic('balanced');
      } else if (ev.code === 'Digit3') {
        this.activeTactic = 'offensive';
        this.topHud?.setTactic('offensive');
      } else if (ev.code === 'KeyT') {
        ev.preventDefault();
        this.triggerQuickShotOrClear();
      } else if (ev.code === 'KeyQ') {
        this.cycleNearbyBluePlayer(-1);
      } else if (ev.code === 'KeyE') {
        this.cycleNearbyBluePlayer(1);
      }
    };
    window.addEventListener('keydown', handleWindowKeyDown);

    this.scale.on('resize', this.handleScaleResize, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.isSceneShutdown = true;
      this.scale.off('resize', this.handleScaleResize, this);
      window.removeEventListener('keydown', handleWindowKeyDown);
      audioManager.stopStadiumAmbience();
      this.duelOverlay?.close();
      this.topHud?.hideDuel();
      this.topHud?.setFreeCameraActive(false);
      this.topHud?.setUrgencyState(false, false);
      this.topHud?.setPassComboState({ count: 0, team: null, bonusPct: 0 });
    });

    // 4. Conectar botones tácticos del HUD superior
    this.topHud?.onPresetChange((presetId) => {
      this.switchPreset(presetId);
    });
    this.topHud?.onTacticChange((tactic) => {
      this.activeTactic = tactic;
    });
    this.topHud?.onCenterCamera(() => {
      if (this.isMatchReady && !this.isDuelActive) {
        this.centerCameraOnBall();
      }
    });
    this.topHud?.onLongShotClick(() => {
      this.triggerQuickShotOrClear();
    });
    this.topHud?.onBenchClick(() => {
      if (this.isMatchReady && this.canOpenDeadBallBench()) {
        this.openBenchOverlay(
          this.deadBallPhase as 'kickoff_start' | 'kickoff_goal' | 'halftime' | 'extra_time_kickoff',
        );
      }
    });
    this.topHud?.onCutsceneModeChange((mode) => {
      this.cutsceneMode = mode;
    });
    this.topHud?.onCutsceneSpeedChange((speed) => {
      this.cutsceneSpeedMode = speed;
    });
    this.topHud?.onCutsceneBgChange((bgMode) => {
      this.cutsceneBgMode = bgMode;
    });
    this.topHud?.onTacticalSlowToggle(() => {
      if (this.isMatchReady && !this.isDuelActive) {
        this.toggleTacticalSlowManual();
      }
    });
    this.topHud?.onRadarClick((normX, normY) => {
      if (this.isMatchReady && !this.isDuelActive) {
        this.panCameraFromRadar(normX, normY);
      }
    });

    // 5. Configurar controles: 1º Clic portería (Tiro), 2º Jugador azul (Ruta), 3º Césped (Pase)
    this.setupControls();

    // 6. Cargar base de datos real de la ROM y manifiesto de sprites chibi
    this.isSceneCreated = true;
    const registryPending = this.registry.get('pendingLaunch') as
      | {
          readonly setup: PvpMatchSetup;
          readonly callbacks?: {
            readonly onMatchFinished?: (
              homeScore: number,
              awayScore: number,
              participatedRomIds: readonly number[],
            ) => MatchOutcomeReward;
            readonly onReturnToMenu?: () => void;
          };
        }
      | undefined;
    if (registryPending) {
      this.registry.remove('pendingLaunch');
      this.pendingLaunchSetup = registryPending.setup;
      this.onMatchFinishedCallback = registryPending.callbacks?.onMatchFinished ?? null;
      this.onReturnToMenuCallback = registryPending.callbacks?.onReturnToMenu ?? null;
      this.activePresetId = registryPending.setup.presetId;
    }

    void Promise.all([
      romDbPromise ?? loadRomDatabase(),
      spriteManifestPromise ?? loadRomSpriteManifest(),
    ]).then(([db, manifest]) => {
      if (this.isSceneShutdown) {
        return;
      }
      this.romDb = db;
      this.spriteManifest = manifest;
      if (this.pendingLaunchSetup) {
        const setup = this.pendingLaunchSetup;
        this.pendingLaunchSetup = null;
        this.applyPreparedMatchSetup(setup);
      }
    });
  }

  public launchMatch(
    setup: PvpMatchSetup,
    callbacks: {
      readonly onMatchFinished?: (
        homeScore: number,
        awayScore: number,
        participatedRomIds: readonly number[],
      ) => MatchOutcomeReward;
      readonly onReturnToMenu?: () => void;
    } = {},
  ): void {
    this.onMatchFinishedCallback = callbacks.onMatchFinished ?? null;
    this.onReturnToMenuCallback = callbacks.onReturnToMenu ?? null;
    this.activePresetId = setup.presetId;

    this.duelOverlay?.close();
    this.topHud?.hideDuel();
    this.isDuelActive = false;

    if (!this.isSceneCreated || (this.romDb === null && this.spriteManifest === null)) {
      this.pendingLaunchSetup = setup;
      return;
    }

    this.applyPreparedMatchSetup(setup);
  }

  public pauseForMenu(): void {
    this.isMatchReady = false;
    this.isDuelActive = false;
    audioManager.stopStadiumAmbience();
    this.duelOverlay?.close();
    this.topHud?.hideDuel();
    this.pathGraphics?.clear();
    this.clearActivePassTarget();
    this.passAimGraphics?.clear();
    this.shotConeGraphics?.clear();
    this.shotTrailGraphics?.clear();
    this.ballTrailGraphics?.clear();
    this.duelFxGraphics?.clear();
    this.comboFloatBadge?.setVisible(false);
    this.topHud?.setLongShotButton(false);
    this.topHud?.setUrgencyState(false, false);
    this.topHud?.setPassComboState({ count: 0, team: null, bonusPct: 0 });
  }

  private switchPreset(presetId: PvpPresetId): void {
    this.activePresetId = presetId;
    if (!this.isMatchReady) {
      return;
    }

    this.duelOverlay?.close();
    this.topHud?.hideDuel();
    this.isDuelActive = false;
    this.applyMatchSetup(presetId);
  }

  private getSpriteTextureKey(bp: PvpPlayerBlueprint, kit: 'home' | 'away'): string | undefined {
    if (!this.spriteManifest || bp.romId === undefined) {
      return undefined;
    }
    const manifestKey = `${bp.romId}_${kit}`;
    return this.spriteManifest.sprites[manifestKey] ? `ie2-spr-${manifestKey}` : undefined;
  }

  private registerSpriteAnimations(textureKey: string): void {
    if (!this.spriteManifest || !this.textures.exists(textureKey)) {
      return;
    }

    this.textures.get(textureKey).setFilter(Phaser.Textures.FilterMode.NEAREST);

    const animEntries = Object.entries(this.spriteManifest.animations) as Array<
      [SpriteAnimName, RomSpriteManifest['animations'][SpriteAnimName]]
    >;

    for (const [animName, spec] of animEntries) {
      const fullKey = `${textureKey}:${animName}`;
      if (this.anims.exists(fullKey)) {
        continue;
      }
      this.anims.create({
        key: fullKey,
        frames: spec.frames.map((step) => ({
          key: textureKey,
          frame: step.frame,
          duration: step.durationMs,
        })),
        repeat: spec.repeat,
      });
    }
  }

  private applyMatchSetup(presetId: PvpPresetId): void {
    const setup = createPvpPresetMatch(this.romDb, presetId, {
      playerProgressManager: this.hissatsuProgress,
    });
    this.applyPreparedMatchSetup(setup);
  }

  private applyPreparedMatchSetup(setup: PvpMatchSetup): void {
    const token = ++this.setupToken;
    this.isMatchReady = false;

    const neededTextures: Array<{ textureKey: string; file: string }> = [];
    if (this.spriteManifest) {
      const seen = new Set<string>();
      const collect = (squad: readonly PvpPlayerBlueprint[], kit: 'home' | 'away'): void => {
        for (const bp of squad) {
          if (bp.romId === undefined) {
            continue;
          }
          const manifestKey = `${bp.romId}_${kit}`;
          const entry = this.spriteManifest?.sprites[manifestKey];
          if (!entry) {
            continue;
          }
          const textureKey = `ie2-spr-${manifestKey}`;
          if (seen.has(textureKey)) {
            continue;
          }
          seen.add(textureKey);
          neededTextures.push({ textureKey, file: entry.file });
        }
      };
      collect(setup.blueSquad, 'home');
      collect(setup.blueBench, 'home');
      collect(setup.redSquad, 'away');
      collect(setup.redBench, 'away');
    }

    let queuedAny = false;
    if (this.spriteManifest) {
      const { frameWidth, frameHeight } = this.spriteManifest.meta;
      for (const item of neededTextures) {
        if (!this.textures.exists(item.textureKey)) {
          this.load.spritesheet(item.textureKey, getPlayerSpriteUrl(item.file), {
            frameWidth,
            frameHeight,
          });
          queuedAny = true;
        }
      }
    }

    const finalizeSpawn = (): void => {
      if (this.isSceneShutdown || token !== this.setupToken) {
        return;
      }
      for (const item of neededTextures) {
        this.registerSpriteAnimations(item.textureKey);
      }
      this.spawnMatchEntities(setup);
    };

    if (queuedAny) {
      this.load.once(Phaser.Loader.Events.COMPLETE, finalizeSpawn);
      if (!this.load.isLoading()) {
        this.load.start();
      }
    } else {
      finalizeSpawn();
    }
  }

  private spawnMatchEntities(setup: PvpMatchSetup): void {
    for (const player of this.allPlayers) {
      player.destroy();
    }
    this.bluePlayers = [];
    this.redPlayers = [];
    this.allPlayers = [];

    this.activeMatchSetup = setup;
    this.blueBench = [...setup.blueBench];
    this.redBench = [...setup.redBench];

    this.bluePlayers = setup.blueSquad.map((bp) => {
      const entity = new PlayerEntity(this, bp.spawnX, bp.spawnY, {
        profile: bp.profile,
        team: 'player',
        homeX: bp.homeX,
        homeY: bp.homeY,
        spriteKey: this.getSpriteTextureKey(bp, 'home'),
        facingX: 0,
        facingY: -1,
      });
      entity.setDepth(20);
      return entity;
    });

    this.redPlayers = setup.redSquad.map((bp) => {
      const entity = new PlayerEntity(this, bp.spawnX, bp.spawnY, {
        profile: bp.profile,
        team: 'rival',
        homeX: bp.homeX,
        homeY: bp.homeY,
        spriteKey: this.getSpriteTextureKey(bp, 'away'),
        facingX: 0,
        facingY: 1,
      });
      entity.setDepth(20);
      return entity;
    });

    this.allPlayers = [...this.bluePlayers, ...this.redPlayers];
    this.blueKeeper = this.bluePlayers.find((p) => p.role === 'POR') ?? this.bluePlayers[0];
    this.redKeeper = this.redPlayers.find((p) => p.role === 'POR') ?? this.redPlayers[0];

    this.homeScore = 0;
    this.awayScore = 0;
    this.aiSubsUsed = 0;
    this.aiLiveSubCheckAt = 0;
    this.isExtraTime = false;
    this.deadBallPhase = 'none';
    this.activeFormationRomId = setup.formationRomId ?? 0;
    this.matchStats = {
      player: createEmptyTeamMatchStats(),
      rival: createEmptyTeamMatchStats(),
    };
    this.matchDurationMode = loadMatchDurationMode();
    const halfSecs = getHalfDurationSeconds(this.matchDurationMode);
    this.currentHalf = 1;
    this.remainingSeconds = halfSecs;
    this.lastDisplayedSecond = halfSecs;
    this.hudRefreshTimer = 0;
    this.ballCarrier = null;
    this.ballVx = 0;
    this.ballVy = 0;
    this.lastPasser = null;
    this.intendedPassReceiver = null;
    this.gkPassScheduledAt = null;
    this.gkHoldRemainingSec = null;
    this.blueKeeper?.setKeeperHoldTimer(null);
    this.redKeeper?.setKeeperHoldTimer(null);
    this.rivalAiCooldownUntil = 0;
    this.participatedBlueRomIds.clear();
    for (const bp of setup.blueSquad) {
      if (bp.romId !== undefined) {
        this.participatedBlueRomIds.add(bp.romId);
      }
    }
    this.aimMode = 'none';
    this.dragCandidatePlayer = null;
    this.draftPath = [];
    this.pathGraphics.clear();
    this.clearActivePassTarget();
    this.passAimGraphics.clear();
    this.shotConeGraphics.clear();
    this.ball.setPosition(PITCH_CX, PITCH_CY);

    const initialSelected = this.pickDefaultSelectedPlayer();
    this.setSelectedPlayer(initialSelected);
    this.cameras.main.stopFollow();
    this.cameras.main.centerOn(PITCH_CX, PITCH_CY);

    this.topHud?.setTeamNames(setup.homeTeamName, setup.awayTeamName);
    this.topHud?.setScore(this.homeScore, this.awayScore);
    this.topHud?.setHalf(this.currentHalf);
    this.topHud?.setTime(this.remainingSeconds);
    this.topHud?.setTactic(this.activeTactic);
    this.topHud?.setPresetState(setup.presetId, setup.subtitle, setup.usedRomData);
    this.topHud?.setSelectedPlayer(initialSelected.profile);
    this.topHud?.setFreeCameraActive(false);
    this.topHud?.setLongShotButton(false);

    this.isFreeCameraActive = false;
    this.isFreeCameraDragging = false;
    this.resetTacticalSlowState();
    this.furyActiveRemainingSec = { player: 0, rival: 0 };
    for (const p of this.allPlayers) {
      p.setFuryAura(false);
    }
    this.resetPassCombo();
    this.lastUrgencyKey = '';
    this.topHud?.setUrgencyState(false, false);
    this.isMatchReady = true;
    audioManager.startStadiumAmbience();
    audioManager.setStadiumIntensity(0.08);

    // Saque inicial a balón parado en el círculo central: permite cambios/formación antes del pitido
    this.resetForKickoff(this.time.now, 'player');
    this.openDeadBallPause('kickoff_start', 'player');
  }

  private isFuryActive(team: TeamId): boolean {
    return this.furyActiveRemainingSec[team] > 0.01;
  }

  private getActiveUniquePassCount(team: TeamId): number {
    if (this.isFuryActive(team)) {
      return FURY_PASS_TARGET;
    }
    return this.passComboTeam === team ? this.passComboCount : 0;
  }

  private getTeamPtDiscount(team: TeamId): number {
    return this.isFuryActive(team) ? FURY_PT_DISCOUNT : 0;
  }

  private getTeamPowerBuff(
    team: TeamId,
    role: 'offense' | 'defense',
  ): { readonly mult: number; readonly tag?: string } {
    let bonus = 0;
    const parts: string[] = [];
    if (this.isFuryActive(team)) {
      bonus += FURY_POWER_BONUS;
      parts.push(`🔥 Furia +${Math.round(FURY_POWER_BONUS * 100)}%`);
    }
    const uniquePasses = this.getActiveUniquePassCount(team);
    if (uniquePasses > 0) {
      const chainBonus =
        role === 'offense'
          ? getPassChainOffenseBonus(uniquePasses)
          : getPassChainDefenseBonus(uniquePasses);
      if (chainBonus > 0) {
        bonus += chainBonus;
        const pctLabel = (chainBonus * 100).toFixed(1);
        parts.push(
          role === 'offense'
            ? `⚡ Cadena ${uniquePasses}/${FURY_PASS_TARGET} +${pctLabel}%`
            : `🛡️ Robo ${uniquePasses}/${FURY_PASS_TARGET} +${pctLabel}%`,
        );
      }
    }
    return {
      mult: 1 + bonus,
      tag: parts.length > 0 ? parts.join(' · ') : undefined,
    };
  }

  private buildMenuBonusNote(team: TeamId, role: 'offense' | 'defense'): string | undefined {
    const parts: string[] = [];
    if (this.isFuryActive(team)) {
      parts.push('🔥 Furia +12% · -30% PT');
    }
    const uniquePasses = this.getActiveUniquePassCount(team);
    if (uniquePasses > 0) {
      const chainBonus =
        role === 'offense'
          ? getPassChainOffenseBonus(uniquePasses)
          : getPassChainDefenseBonus(uniquePasses);
      if (chainBonus > 0) {
        parts.push(`⚡ ${uniquePasses}/${FURY_PASS_TARGET} +${(chainBonus * 100).toFixed(1)}%`);
      }
    }
    return parts.length > 0 ? parts.join(' · ') : undefined;
  }

  private activateFury(team: TeamId): void {
    if (!this.isMatchReady || this.isFuryActive(team)) {
      return;
    }
    this.furyActiveRemainingSec[team] = FURY_DURATION_SEC;

    const squad = team === 'player' ? this.bluePlayers : this.redPlayers;
    for (const p of squad) {
      p.setFuryAura(true);
    }

    const teamName =
      team === 'player'
        ? this.activeMatchSetup?.homeTeamName ?? 'TU EQUIPO'
        : this.activeMatchSetup?.awayTeamName ?? 'RIVAL';

    this.topHud?.showFuryBanner(team, teamName);
    this.topHud?.setStatus(
      `🔥 ¡FURIA 5s (${teamName})! 10 pases únicos completados: +12% vel, -30% PT y +12% pot.`,
    );
    this.syncFuryHud();

    audioManager.playSfx('dribble_win', 0.9);
    audioManager.triggerCrowdSurge('fury');
    this.cameras.main.shake(175, 0.0055);
    if (team === 'player') {
      this.cameras.main.flash(180, 250, 204, 21, false);
    } else {
      this.cameras.main.flash(180, 249, 115, 22, false);
    }
  }

  private syncFuryHud(): void {
    const buildSnap = (team: TeamId) => {
      const activeSec = this.furyActiveRemainingSec[team];
      const uniquePasses = this.getActiveUniquePassCount(team);
      const participants = this.passComboTeam === team ? this.passChainEntries : [];
      return {
        uniquePasses,
        targetPasses: FURY_PASS_TARGET,
        activeSec,
        maxSec: FURY_DURATION_SEC,
        offenseBonusPct: getPassChainOffenseBonus(uniquePasses) * 100,
        defenseBonusPct: getPassChainDefenseBonus(uniquePasses) * 100,
        participants,
      };
    };

    this.topHud?.setFuryState({
      home: buildSnap('player'),
      away: buildSnap('rival'),
    });
  }

  private resetPassCombo(): void {
    this.passComboCount = 0;
    this.passComboTeam = null;
    this.passChainParticipants.clear();
    this.passChainEntries = [];
    this.ballTrailPoints = [];
    this.ballTrailGraphics?.clear();
    this.comboFloatBadge?.setVisible(false);
    this.topHud?.setPassComboState({ count: 0, team: null, bonusPct: 0 });
    this.syncFuryHud();
  }

  private registerCompletedPass(passer: PlayerEntity, receiver: PlayerEntity): void {
    const team = receiver.team;
    // Mientras Furia ya está activa (5s), no se acumula la siguiente cadena
    if (this.isFuryActive(team)) {
      return;
    }

    if (this.passComboTeam !== team) {
      this.passComboTeam = team;
      this.passComboCount = 0;
      this.passChainParticipants.clear();
      this.passChainEntries = [];
    }

    // Marcar al pasador inicial para bloquear paredes repetidas (A -> B -> A)
    if (this.passChainParticipants.size === 0) {
      this.passChainParticipants.add(passer.entityId);
    }

    // Regla anti-spam estricta: si el receptor ya participó en la cadena actual, el pase completa normal pero NO suma
    if (this.passChainParticipants.has(receiver.entityId)) {
      return;
    }

    this.passChainParticipants.add(receiver.entityId);
    this.passChainEntries.push({
      entityId: receiver.entityId,
      name: receiver.playerName,
      shortName: receiver.shortName,
      faceUrl: receiver.profile.faceUrl,
    });
    this.passComboCount = Math.min(FURY_PASS_TARGET, this.passComboCount + 1);
    this.matchStats[team].bestPassStreak = Math.max(
      this.matchStats[team].bestPassStreak,
      this.passComboCount,
    );

    const bonusPct = getPassChainOffenseBonus(this.passComboCount) * 100;
    this.topHud?.setPassComboState({
      count: this.passComboCount,
      team,
      bonusPct,
    });
    this.syncFuryHud();

    // Activación automática inmediata en el 10.º pase único válido
    if (this.passComboCount >= FURY_PASS_TARGET) {
      this.activateFury(team);
    }
  }

  private updateFuryTimersAndAi(deltaSeconds: number): void {
    let changed = false;
    for (const team of ['player', 'rival'] as const) {
      if (this.furyActiveRemainingSec[team] > 0) {
        this.furyActiveRemainingSec[team] = Math.max(0, this.furyActiveRemainingSec[team] - deltaSeconds);
        changed = true;
        if (this.furyActiveRemainingSec[team] <= 0) {
          const squad = team === 'player' ? this.bluePlayers : this.redPlayers;
          for (const p of squad) {
            p.setFuryAura(false);
          }
          // Al acabar los 5s, reinicio limpio a 0/10 para volver a construir la cadena
          if (this.passComboTeam === team) {
            this.resetPassCombo();
          }
        }
      }
    }
    if (changed) {
      this.syncFuryHud();
    }
  }

  private renderBallComboTrail(): void {
    this.ballTrailGraphics.clear();

    const activeCombo = this.passComboCount >= 2 && this.passComboTeam !== null;
    const ballSpeed = Math.hypot(this.ballVx, this.ballVy);
    const shouldDrawTrail = activeCombo || ballSpeed > 180;

    if (shouldDrawTrail) {
      const visualY = this.ball.y - this.ballHeight * 0.82;
      this.ballTrailPoints.push({ x: this.ball.x, y: visualY });
      const maxTrailLen = activeCombo ? Math.min(12, 6 + this.passComboCount) : 7;
      while (this.ballTrailPoints.length > maxTrailLen) {
        this.ballTrailPoints.shift();
      }
    } else if (this.ballTrailPoints.length > 0) {
      this.ballTrailPoints.shift();
    }

    if (this.ballTrailPoints.length >= 2) {
      const tier = Math.min(5, Math.max(0, this.passComboCount - 1));
      const trailColor = activeCombo
        ? this.passComboTeam === 'player'
          ? tier >= 4
            ? 0xfacc15
            : tier >= 2
              ? 0x38bdf8
              : 0x7dd3fc
          : tier >= 4
            ? 0xf97316
            : 0xf87171
        : 0xe2e8f0;
      const maxWidth = activeCombo ? 4 + tier * 1.4 : 3.5;
      const baseAlpha = activeCombo ? 0.35 + tier * 0.09 : 0.22;

      for (let i = 1; i < this.ballTrailPoints.length; i++) {
        const frac = i / this.ballTrailPoints.length;
        this.ballTrailGraphics.lineStyle(maxWidth * frac, trailColor, baseAlpha * frac);
        this.ballTrailGraphics.beginPath();
        this.ballTrailGraphics.moveTo(this.ballTrailPoints[i - 1].x, this.ballTrailPoints[i - 1].y);
        this.ballTrailGraphics.lineTo(this.ballTrailPoints[i].x, this.ballTrailPoints[i].y);
        this.ballTrailGraphics.strokePath();
      }

      if (activeCombo) {
        const head = this.ballTrailPoints[this.ballTrailPoints.length - 1];
        this.ballTrailGraphics.fillStyle(trailColor, 0.22 + tier * 0.05);
        this.ballTrailGraphics.fillCircle(head.x, head.y, 7 + tier * 1.2);
      }
    }

    // Badge compacto junto al portador cuando hay cadena de pases únicos activa (2+/10)
    if (activeCombo && this.ballCarrier && this.ballCarrier.team === this.passComboTeam) {
      const bonusPct = getPassChainOffenseBonus(this.passComboCount) * 100;
      this.comboFloatBadge.setText(`⚡${this.passComboCount}/10 +${bonusPct.toFixed(1)}%`);
      this.comboFloatBadge.setStyle({
        backgroundColor: this.passComboTeam === 'player' ? '#0c4a6e' : '#7f1d1d',
        color: this.passComboCount >= 7 ? '#fde047' : '#e0f2fe',
      });
      this.comboFloatBadge.setPosition(this.ballCarrier.x + 26, this.ballCarrier.y - 24);
      this.comboFloatBadge.setVisible(true);
    } else {
      this.comboFloatBadge.setVisible(false);
    }
  }

  private updateStadiumAmbienceAndUrgency(rawDeltaSeconds: number): void {
    const isUrgent =
      (this.currentHalf === 2 || this.currentHalf === 'ET') &&
      this.remainingSeconds > 0 &&
      this.remainingSeconds <= URGENCY_THRESHOLD_SEC;
    const isCloseScore = Math.abs(this.homeScore - this.awayScore) <= 1;
    const urgencyKey = `${isUrgent ? 1 : 0}:${isCloseScore ? 1 : 0}`;
    if (urgencyKey !== this.lastUrgencyKey) {
      this.lastUrgencyKey = urgencyKey;
      this.topHud?.setUrgencyState(isUrgent, isCloseScore);
    }

    this.ambienceUpdateTimer += rawDeltaSeconds;
    if (this.ambienceUpdateTimer < 0.14) {
      return;
    }
    this.ambienceUpdateTimer = 0;

    const ballPos: Vec2 = { x: this.ball.x, y: this.ball.y };
    const inPenalty =
      isPointInPenaltyArea(ballPos, 'player') || isPointInPenaltyArea(ballPos, 'rival');
    const distFromCenterRatio = clamp(Math.abs(this.ball.y - PITCH_CY) / (VERTICAL_PITCH.fieldHeight * 0.5), 0, 1);

    let intensity = 0.08 + distFromCenterRatio * 0.38;
    if (inPenalty) {
      intensity = Math.max(intensity, 0.82);
    }
    if (this.isFuryActive('player') || this.isFuryActive('rival')) {
      intensity += 0.15;
    }
    if (isUrgent) {
      intensity += isCloseScore ? 0.24 : 0.14;
    }
    audioManager.setStadiumIntensity(clamp(intensity, 0, 1));
  }

  private resetTacticalSlowState(): void {
    this.tacticalSlowManual = false;
    this.tacticalSlowRemainingSec = TACTICAL_SLOW_MAX_SEC;
    this.tacticalSlowCooldownSec = 0;
    this.tacticalSlowScale = 1;
    this.syncTacticalSlowHud(false, false);
  }

  private toggleTacticalSlowManual(): void {
    if (this.tacticalSlowCooldownSec > 0) {
      return;
    }
    this.tacticalSlowManual = !this.tacticalSlowManual;
    this.syncTacticalSlowHud(this.tacticalSlowManual, false);
  }

  private syncTacticalSlowHud(active: boolean, isAuto: boolean): void {
    this.topHud?.setTacticalSlowState({
      active,
      isAuto,
      remainingSec: this.tacticalSlowRemainingSec,
      maxSec: TACTICAL_SLOW_MAX_SEC,
      cooldownSec: this.tacticalSlowCooldownSec,
      maxCooldownSec: TACTICAL_SLOW_COOLDOWN_SEC,
    });
  }

  private pickDefaultSelectedPlayer(): PlayerEntity {
    return (
      this.bluePlayers.find((p) => p.role === 'MC' && p.profile.romId === 29) ??
      this.bluePlayers.find((p) => p.role === 'MC') ??
      this.bluePlayers.find((p) => p.role !== 'POR') ??
      this.bluePlayers[0]
    );
  }

  public override update(_time: number, delta: number): void {
    const now = this.time.now;
    const rawDeltaSeconds = Math.min(delta / 1000, 0.05);

    // Mantener animaciones ligeras de partículas y ondulación de red aunque salte un duelo/celebración
    this.updateDustPool(rawDeltaSeconds);
    this.updateGoalNetRipple(now);

    // Pausar completamente la simulación mientras cargan los datos, hay duelo o hitstop breve
    if (!this.isMatchReady || this.isDuelActive) {
      if (this.isMatchReady) {
        this.radarRefreshTimer += rawDeltaSeconds;
        if (this.radarRefreshTimer >= 0.12) {
          this.radarRefreshTimer = 0;
          this.renderRadarMinimap();
        }
      }
      return;
    }

    if (now < this.hitstopUntil) {
      return;
    }

    // Cámara lenta táctica (0.2x) estrictamente MANUAL (botón ⏱ Táctica o Tab / C): máx. 5s seguidos + cooldown de 15s
    let slowActive = false;
    if (this.tacticalSlowCooldownSec > 0) {
      this.tacticalSlowManual = false;
      this.tacticalSlowCooldownSec = Math.max(0, this.tacticalSlowCooldownSec - rawDeltaSeconds);
      if (this.tacticalSlowCooldownSec === 0) {
        this.tacticalSlowRemainingSec = TACTICAL_SLOW_MAX_SEC;
      }
    } else if (this.tacticalSlowManual) {
      slowActive = true;
      this.tacticalSlowRemainingSec = Math.max(0, this.tacticalSlowRemainingSec - rawDeltaSeconds);
      if (this.tacticalSlowRemainingSec <= 0) {
        this.tacticalSlowRemainingSec = 0;
        this.tacticalSlowCooldownSec = TACTICAL_SLOW_COOLDOWN_SEC;
        this.tacticalSlowManual = false;
        slowActive = false;
      }
    } else if (this.tacticalSlowRemainingSec < TACTICAL_SLOW_MAX_SEC) {
      // Recuperación proporcional al cooldown (5s / 15s) cuando se suelta antes de agotar el depósito
      this.tacticalSlowRemainingSec = Math.min(
        TACTICAL_SLOW_MAX_SEC,
        this.tacticalSlowRemainingSec + rawDeltaSeconds * (TACTICAL_SLOW_MAX_SEC / TACTICAL_SLOW_COOLDOWN_SEC),
      );
    }

    if (slowActive) {
      this.tacticalSlowScale = 0.2;
    } else if (this.tacticalSlowScale < 0.995) {
      this.tacticalSlowScale = Phaser.Math.Linear(
        this.tacticalSlowScale,
        1.0,
        Math.min(1, rawDeltaSeconds * 7.5),
      );
      if (this.tacticalSlowScale > 0.995) {
        this.tacticalSlowScale = 1.0;
      }
    } else {
      this.tacticalSlowScale = 1.0;
    }

    this.syncTacticalSlowHud(slowActive, false);
    const deltaSeconds = rawDeltaSeconds * this.tacticalSlowScale;

    // Estadística real de posesión durante jugada viva
    if (this.ballCarrier) {
      this.matchStats[this.ballCarrier.team].possessionSec += deltaSeconds;
    }

    // Temporizadores de Modo Furia (15s) + activación táctica de la IA
    this.updateFuryTimersAndAi(deltaSeconds);

    // Gestión del portero con balón (contador anti-camping de 6s, despeje automático y pase de la IA)
    this.updateGoalkeeperPossession(rawDeltaSeconds, now);

    // IA táctica del equipo rival con balón (pases a desmarcados y tiros a puerta/lejanos)
    this.updateRivalBallAi(now);
    if (this.isDuelActive) {
      return;
    }

    // Si el balón está suelto, el jugador más cercano (o receptor del pase) corre a por él
    const blueLooseBallChaser =
      this.ballCarrier === null
        ? this.intendedPassReceiver &&
          this.intendedPassReceiver.team === 'player' &&
          !this.intendedPassReceiver.isStunned(now)
          ? this.intendedPassReceiver
          : this.findClosestLooseBallChaser(this.bluePlayers, now, true)
        : null;
    const redLooseBallChaser =
      this.ballCarrier === null
        ? this.intendedPassReceiver &&
          this.intendedPassReceiver.team === 'rival' &&
          !this.intendedPassReceiver.isStunned(now)
          ? this.intendedPassReceiver
          : this.findClosestLooseBallChaser(this.redPlayers, now, false)
        : null;

    // Determinar qué único rival rojo presiona al portador y qué defensa cierra la línea de tiro
    const pressingRival = this.findPressingRival(now);
    const shootingLaneBlocker = this.findShootingLaneBlocker(now, pressingRival);
    const pressingBlue = this.findPressingBlueDefender(now);
    this.maybePerformAiLiveSub(now);

    const blueSpeedMult = this.isFuryActive('player') ? 1 + FURY_SPEED_BONUS : 1;
    const redSpeedMult = this.isFuryActive('rival') ? 1 + FURY_SPEED_BONUS : 1;

    // Actualizar equipo azul (11 jugadores con amplitud y líneas escalonadas)
    let carrierMoved = false;
    for (const blue of this.bluePlayers) {
      const bounds = blue.role === 'POR' ? BLUE_PENALTY_BOUNDS : PLAYABLE_BOUNDS;
      if (blue.role === 'POR' && this.ballCarrier !== blue) {
        blue.clearManualPath();
      }
      const autoTarget = blue.hasManualPath()
        ? null
        : this.computeBlueAutoTarget(blue, blueLooseBallChaser, pressingBlue, now);
      const moved = blue.updateEntity(deltaSeconds, bounds, now, autoTarget, blueSpeedMult);
      if (this.ballCarrier === blue) {
        carrierMoved = moved;
      }
      this.maybeSpawnFootstepDust(blue, moved);
      blue.setDepth(20 + blue.y * 0.01);
    }

    // Actualizar equipo rojo (11 jugadores con IA adaptativa y desmarques)
    for (const red of this.redPlayers) {
      const bounds = red.role === 'POR' ? RED_PENALTY_BOUNDS : PLAYABLE_BOUNDS;
      if (red.role === 'POR') {
        red.clearManualPath();
      }
      const autoTarget = this.computeRedAutoTarget(
        red,
        pressingRival,
        shootingLaneBlocker,
        redLooseBallChaser,
        now,
      );
      const moved = red.updateEntity(deltaSeconds, bounds, now, autoTarget, redSpeedMult);
      if (this.ballCarrier === red) {
        carrierMoved = moved;
      }
      this.maybeSpawnFootstepDust(red, moved);
      red.setDepth(20 + red.y * 0.01);
    }

    // Física del balón libre (pase con fricción + arco) o conducción pegada a los pies
    this.updateBall(deltaSeconds, carrierMoved, now);

    // Comprobar disparo de duelo (única forma de cambiar posesión si alguien tiene el balón)
    this.checkDuelTrigger(now);

    // Cámara sigue suavemente y de forma continua al balón/portador salvo en modo Libre (+ énfasis sutil en área)
    this.updateCameraFollow(rawDeltaSeconds, now);

    // Redibujar rutas amarillas animadas, marca X de pase en vuelo, estela de combo, guía de pase en hover y radar 11v11
    this.renderRouteLines();
    this.renderActivePassMarker(now, blueLooseBallChaser);
    this.renderBallComboTrail();
    this.renderPassAimLine(now);

    // Ambiente procedural de grada + urgencia visual en los últimos 30s de la 2ª parte
    this.updateStadiumAmbienceAndUrgency(rawDeltaSeconds);

    this.radarRefreshTimer += rawDeltaSeconds;
    if (this.radarRefreshTimer >= 0.05) {
      this.radarRefreshTimer = 0;
      this.renderRadarMinimap();
    }

    this.auraRefreshTimer += rawDeltaSeconds;
    if (this.auraRefreshTimer >= 0.25) {
      this.auraRefreshTimer = 0;
      this.syncPlayerStatusAuras();
    }

    // Sincronizar botón de Tiro Lejano (L) y barra de fatiga PE del jugador seleccionado
    this.syncLongShotHudState();
    this.hudRefreshTimer += rawDeltaSeconds;
    if (this.hudRefreshTimer >= 0.35) {
      this.hudRefreshTimer = 0;
      this.topHud?.setSelectedPlayer(this.selectedPlayer.profile);
    }

    // Actualizar reloj de parte (2:30 min) y comprobar Descanso / Final del partido
    this.updateMatchClock(deltaSeconds);
  }

  private triggerQuickShotOrClear(): boolean {
    if (
      !this.isMatchReady ||
      this.isDuelActive ||
      this.cutsceneOverlay?.isActive() ||
      !this.ballCarrier ||
      this.ballCarrier.team !== 'player' ||
      this.ballCarrier.isStunned(this.time.now)
    ) {
      return false;
    }

    // Cancelar cualquier arrastre de ruta/pase en curso para que el disparo entre siempre a la 1ª
    this.aimMode = 'none';
    this.dragCandidatePlayer = null;
    this.draftPath = [];
    this.routeDragLength = 0;
    this.passAimGraphics.clear();

    const carrier = this.ballCarrier;
    if (carrier.role === 'POR') {
      this.launchKeeperClearance(carrier, this.time.now, 'manual');
      return true;
    }

    const distToGoal = distanceBetween(
      { x: carrier.x, y: carrier.y },
      { x: PITCH_CX, y: PITCH_TOP },
    );
    if (distToGoal <= AREA_SHOT_DISTANCE_PX) {
      this.startPlayerShotDuel(carrier, this.redKeeper, false);
      return true;
    }

    const ptDiscount = this.getTeamPtDiscount('player');
    if (getAffordableLongShots(carrier.profile, ptDiscount).length > 0) {
      this.startPlayerShotDuel(carrier, this.redKeeper, true);
      return true;
    }

    return false;
  }

  private syncLongShotHudState(): void {
    // Ocultar siempre salvo cuando hay posesión azul sin duelo ni cinemática
    if (
      !this.isMatchReady ||
      this.isDuelActive ||
      this.cutsceneOverlay?.isActive() ||
      !this.ballCarrier ||
      this.ballCarrier.team !== 'player'
    ) {
      this.topHud?.setLongShotButton(false);
      return;
    }

    const carrier = this.ballCarrier;
    if (carrier.role === 'POR') {
      const rem = this.gkHoldRemainingSec ?? GK_HOLD_MAX_SEC;
      this.topHud?.setLongShotButton(true, `Largo · ${rem.toFixed(1)}s`, 'clear');
      return;
    }
    const distToGoal = distanceBetween(
      { x: carrier.x, y: carrier.y },
      { x: PITCH_CX, y: PITCH_TOP },
    );

    const ptDiscount = this.getTeamPtDiscount('player');
    if (distToGoal <= AREA_SHOT_DISTANCE_PX) {
      const affordableShots = carrier.profile.hissatsu.filter(
        (h) => h.type === 'TIRO' && carrier.profile.stats.pt >= getEffectivePtCost(h, ptDiscount),
      );
      this.topHud?.setLongShotButton(
        true,
        affordableShots[0] ? getHissatsuDisplayName(affordableShots[0]) : 'Tiro normal',
        'area',
      );
      return;
    }

    const longShots = getAffordableLongShots(carrier.profile, ptDiscount);
    if (longShots.length > 0) {
      this.topHud?.setLongShotButton(true, getHissatsuDisplayName(longShots[0]), 'long');
    } else {
      this.topHud?.setLongShotButton(false);
    }
  }

  private setSelectedPlayer(player: PlayerEntity): void {
    this.selectedPlayer = player;
    for (const blue of this.bluePlayers) {
      blue.setSelected(blue === player);
    }
    this.topHud?.setSelectedPlayer(player.profile);
  }

  private assignBallCarrier(player: PlayerEntity, now: number): void {
    const prevPasser = this.lastPasser;
    const completedTeammatePass =
      this.lastPassCountsForCombo &&
      prevPasser !== null &&
      prevPasser !== player &&
      prevPasser.team === player.team;

    if (completedTeammatePass && prevPasser) {
      this.registerCompletedPass(prevPasser, player);
    } else if (this.passComboTeam !== null && this.passComboTeam !== player.team) {
      this.resetPassCombo();
    }

    this.ballCarrier = player;
    this.clearActivePassTarget();
    this.ballVx = 0;
    this.ballVy = 0;
    this.setBallHeight(0);
    this.passArcPeakHeight = 0;
    this.lastPasser = null;
    this.lastPassCountsForCombo = true;
    this.intendedPassReceiver = null;
    for (const p of this.allPlayers) {
      p.setBallCarrierState(p === player);
    }

    if (player.team === 'player') {
      this.setSelectedPlayer(player);
    }
    if (player.team === 'rival') {
      this.rivalAiCooldownUntil = Math.max(this.rivalAiCooldownUntil, now + 650);
    }

    if (player.role === 'POR') {
      player.clearManualPath();
      this.gkHoldRemainingSec = GK_HOLD_MAX_SEC;
      this.blueKeeper?.setKeeperHoldTimer(player === this.blueKeeper ? GK_HOLD_MAX_SEC : null, GK_HOLD_MAX_SEC);
      this.redKeeper?.setKeeperHoldTimer(player === this.redKeeper ? GK_HOLD_MAX_SEC : null, GK_HOLD_MAX_SEC);
      // El portero azul queda bajo control manual (6s máx. en área); el portero IA distribuye tras una breve pausa
      if (player.team === 'rival') {
        this.gkPassScheduledAt = now + RIVAL_GK_PASS_DELAY_MS;
      } else {
        this.gkPassScheduledAt = null;
        this.topHud?.setStatus(
          `🧤 ${player.shortName} atrapa el balón (6s máx. en área): pasa a un compañero o despeja.`,
        );
      }
    } else {
      this.gkPassScheduledAt = null;
      this.gkHoldRemainingSec = null;
      this.blueKeeper?.setKeeperHoldTimer(null);
      this.redKeeper?.setKeeperHoldTimer(null);
    }

    this.syncLongShotHudState();
  }

  private centerCameraOnBall(): void {
    this.isFreeCameraDragging = false;
    this.isFreeCameraActive = false;
    this.cameras.main.stopFollow();
    this.cameraSnapUntil = this.time.now + 520;
    this.topHud?.setFreeCameraActive(false);
    this.updateCameraFollow(0.05, this.time.now);
  }

  private findClosestLooseBallChaser(
    squad: readonly PlayerEntity[],
    now: number,
    skipManualPath: boolean,
  ): PlayerEntity | null {
    const ballPos: Vec2 = { x: this.ball.x, y: this.ball.y };
    let closest: PlayerEntity | null = null;
    let closestDist = Number.POSITIVE_INFINITY;

    for (const player of squad) {
      if (player.role === 'POR' || player.isStunned(now)) {
        continue;
      }
      if (skipManualPath && player.hasManualPath()) {
        continue;
      }
      if (player === this.lastPasser && now < this.passIgnoreUntil) {
        continue;
      }
      const dist = distanceBetween({ x: player.x, y: player.y }, ballPos);
      if (dist < closestDist) {
        closestDist = dist;
        closest = player;
      }
    }

    return closest;
  }

  private updateGoalkeeperPossession(rawDeltaSeconds: number, now: number): void {
    if (!this.ballCarrier || this.ballCarrier.role !== 'POR') {
      if (this.gkHoldRemainingSec !== null) {
        this.gkHoldRemainingSec = null;
        this.blueKeeper?.setKeeperHoldTimer(null);
        this.redKeeper?.setKeeperHoldTimer(null);
      }
      this.gkPassScheduledAt = null;
      return;
    }

    const keeper = this.ballCarrier;
    if (this.gkHoldRemainingSec === null) {
      this.gkHoldRemainingSec = GK_HOLD_MAX_SEC;
    }
    this.gkHoldRemainingSec = Math.max(0, this.gkHoldRemainingSec - rawDeltaSeconds);
    keeper.setKeeperHoldTimer(this.gkHoldRemainingSec, GK_HOLD_MAX_SEC);

    // El portero rival (IA) busca pase limpio tras una breve pausa natural
    if (keeper.team === 'rival' && this.gkPassScheduledAt !== null && now >= this.gkPassScheduledAt) {
      const teammates = this.redPlayers.filter(
        (p) => p !== keeper && p.role !== 'POR' && !p.isStunned(now),
      );
      if (teammates.length > 0) {
        let bestMate = teammates[0];
        let bestScore = Number.POSITIVE_INFINITY;
        for (const mate of teammates) {
          const distFromKeeper = distanceBetween({ x: keeper.x, y: keeper.y }, { x: mate.x, y: mate.y });
          let minOpponentDist = Number.POSITIVE_INFINITY;
          for (const opp of this.bluePlayers) {
            const d = distanceBetween({ x: mate.x, y: mate.y }, { x: opp.x, y: opp.y });
            if (d < minOpponentDist) {
              minOpponentDist = d;
            }
          }
          const score = distFromKeeper - Math.min(minOpponentDist, 260) * 0.7;
          if (score < bestScore) {
            bestScore = score;
            bestMate = mate;
          }
        }

        this.gkPassScheduledAt = null;
        this.launchGroundPass(
          keeper,
          { x: bestMate.x, y: bestMate.y },
          now,
          true,
          Math.max(GK_MAX_PASS_RANGE, 480),
          bestMate,
        );
        return;
      }
    }

    // Regla anti-camping: al expirar los 6s sin pasar, despeje largo automático a zona neutra
    if (this.gkHoldRemainingSec <= 0) {
      this.launchKeeperClearance(keeper, now, 'timeout');
    }
  }

  private launchKeeperClearance(
    keeper: PlayerEntity,
    now: number,
    reason: 'timeout' | 'manual',
  ): void {
    this.gkHoldRemainingSec = null;
    this.gkPassScheduledAt = null;
    keeper.setKeeperHoldTimer(null);
    keeper.clearManualPath();
    this.resetPassCombo();

    const targetX = clamp(
      PITCH_CX + (Math.random() - 0.5) * 280,
      PITCH_LEFT + 115,
      PITCH_RIGHT - 115,
    );
    const targetY = PITCH_CY + (keeper.team === 'player' ? -35 : 35);
    const dx = targetX - this.ball.x;
    const dy = targetY - this.ball.y;
    const rawDist = Math.max(120, Math.hypot(dx, dy));
    const dirX = dx / rawDist;
    const dirY = dy / rawDist;

    keeper.facingX = dirX;
    keeper.facingY = dirY;

    const clearanceDist = clamp(rawDist, 420, 620);
    const clearanceSpeed = clamp(clearanceDist * BALL_FRICTION_RATE + 140, 520, 760);

    this.ballVx = dirX * clearanceSpeed;
    this.ballVy = dirY * clearanceSpeed;
    this.passArcStartPos = { x: this.ball.x, y: this.ball.y };
    this.passArcTotalDist = clearanceDist;
    this.passArcPeakHeight = 36;
    this.ballCarrier = null;
    for (const p of this.allPlayers) {
      p.setBallCarrierState(false);
    }
    this.spawnDustBurst(keeper.x, keeper.y, 4);
    audioManager.playSfx('shot_kick', 0.9);
    this.lastPasser = keeper;
    this.lastPassCountsForCombo = false;
    this.intendedPassReceiver = null;
    this.passIgnoreUntil = now + 320;
    this.syncLongShotHudState();

    this.spawnPassTargetEffect({ x: targetX, y: targetY }, false, true);
    this.topHud?.setStatus(
      reason === 'timeout'
        ? `⏱ Límite de 6s en área: despeje largo automático de ${keeper.shortName}.`
        : `🦶 ${keeper.shortName} despeja el balón hacia campo contrario.`,
    );
  }

  private findPressingBlueDefender(now: number): PlayerEntity | null {
    if (!this.ballCarrier || this.ballCarrier.team !== 'rival' || this.ballCarrier.role === 'POR') {
      return null;
    }
    const carrier = this.ballCarrier;
    // Solo cierra el defensor más cercano cuando el rival entra en zona de peligro / mitad propia
    if (carrier.y < PITCH_CY - 110) {
      return null;
    }

    let closest: PlayerEntity | null = null;
    let closestDist = BLUE_PRESS_RADIUS + (this.activeTactic === 'offensive' ? 35 : 0);

    for (const blue of this.bluePlayers) {
      if (
        blue.role === 'POR' ||
        blue.role === 'DEL' ||
        blue.hasManualPath() ||
        blue.isStunned(now) ||
        blue.isImmune(now)
      ) {
        continue;
      }
      const dist = distanceBetween({ x: blue.x, y: blue.y }, { x: carrier.x, y: carrier.y });
      if (dist < closestDist) {
        closestDist = dist;
        closest = blue;
      }
    }
    return closest;
  }

  private applyTeammateSeparation(
    rawTarget: Vec2,
    player: PlayerEntity,
    squad: readonly PlayerEntity[],
  ): Vec2 {
    let tx = rawTarget.x;
    let ty = rawTarget.y;

    for (const mate of squad) {
      if (mate === player || mate.role === 'POR') {
        continue;
      }
      const minDist =
        mate === this.ballCarrier ? CARRIER_SUPPORT_MIN_DIST_PX : TEAMMATE_MIN_SEPARATION_PX;
      const dx = tx - mate.x;
      const dy = ty - mate.y;
      const dist = Math.hypot(dx, dy);
      if (dist < minDist) {
        const safeDist = Math.max(dist, 0.001);
        const push = (minDist - dist) * 0.82;
        if (dist < 1) {
          const fallbackAngle = (player.homeX >= mate.homeX ? 0.3 : 2.8) + (player.homeY > mate.homeY ? 0.5 : -0.5);
          tx += Math.cos(fallbackAngle) * push;
          ty += Math.sin(fallbackAngle) * push;
        } else {
          tx += (dx / safeDist) * push;
          ty += (dy / safeDist) * push;
        }
      }
    }

    return {
      x: clamp(tx, PITCH_LEFT + 40, PITCH_RIGHT - 40),
      y: clamp(ty, PITCH_TOP + 68, PITCH_BOTTOM - 72),
    };
  }

  /**
   * Calcula el punto objetivo sin balón según rol (DEL / MC / DEF), fase (posesión vs defensa),
   * postura táctica y amplitud real en carriles para ambos equipos.
   */
  private computeOffBallRoleTarget(
    player: PlayerEntity,
    squad: readonly PlayerEntity[],
    team: TeamId,
    tactic: TeamTactic,
    now: number,
    isChaosStyle = false,
  ): Vec2 {
    const fieldH = VERTICAL_PITCH.fieldHeight;
    const fieldW = VERTICAL_PITCH.fieldWidth;
    const ownGoalY = team === 'player' ? PITCH_BOTTOM : PITCH_TOP;
    const attackDir = team === 'player' ? -1 : 1; // -1 sube hacia PITCH_TOP, +1 baja hacia PITCH_BOTTOM
    const yToProgress = (y: number): number => clamp(((y - ownGoalY) * attackDir) / fieldH, 0, 1);
    const progressToY = (p: number): number => ownGoalY + attackDir * clamp(p, 0.08, 0.92) * fieldH;

    const ballProgress = yToProgress(this.ball.y);
    const homeProgress = yToProgress(player.homeY);
    const hasPossession = this.ballCarrier?.team === team;
    const inTransition =
      this.ballCarrier === null && (this.lastPasser?.team === team || ballProgress >= 0.48);
    const attackingPhase = hasPossession || inTransition;

    const stanceShift = tactic === 'offensive' ? 0.085 : tactic === 'defensive' ? -0.075 : 0;

    // Agrupar compañeros del mismo rol ordenados de izquierda a derecha para repartir carriles
    const sameRole = squad
      .filter((p) => p.role === player.role)
      .sort((a, b) => a.homeX - b.homeX || a.entityId.localeCompare(b.entityId));
    const roleIdx = Math.max(0, sameRole.indexOf(player));
    const roleCount = Math.max(1, sameRole.length);

    let laneNormX = 0.5;
    if (player.role === 'DEL') {
      if (roleCount === 1) {
        laneNormX = 0.5;
      } else if (roleCount === 2) {
        laneNormX = roleIdx === 0 ? 0.3 : 0.7;
      } else if (roleCount === 3) {
        laneNormX = [0.2, 0.5, 0.8][roleIdx] ?? 0.5;
      } else {
        laneNormX = 0.18 + (roleIdx / (roleCount - 1)) * 0.64;
      }
    } else if (roleCount > 1) {
      laneNormX = 0.14 + (roleIdx / (roleCount - 1)) * 0.72;
    }

    const laneX = PITCH_LEFT + 44 + laneNormX * (fieldW - 88);
    const ballShiftX = (this.ball.x - PITCH_CX) * 0.15;
    let targetX = player.homeX + ballShiftX;
    let targetProgress = homeProgress;

    if (player.role === 'DEL') {
      // Desmarques en profundidad y amplitud; NUNCA bajan detrás del mediocampo en ataque/transición
      const runWaveX = Math.sin(now * 0.00125 + roleIdx * 2.15 + (team === 'rival' ? 1.1 : 0)) * (isChaosStyle ? 46 : 34);
      const runWaveY = Math.cos(now * 0.00145 + roleIdx * 1.85) * 0.025;
      const depthStagger = roleCount >= 2 ? (roleIdx % 2 === 0 ? 0.032 : -0.024) : 0;

      targetX = laneX * 0.58 + player.homeX * 0.42 + ballShiftX * 0.8 + runWaveX;

      if (attackingPhase) {
        // Siempre adelantados en campo rival buscando desmarque a la espalda de la defensa
        const rawProg = 0.68 + (ballProgress - 0.34) * 0.30 + stanceShift + depthStagger + runWaveY;
        const minAttackProg = tactic === 'defensive' ? 0.56 : 0.60;
        targetProgress = clamp(rawProg, minAttackProg, 0.88);
      } else {
        // En defensa: en Ofensiva/Equilibrada se mantienen arriba listos para salir;
        // en Defensiva al menos un DEL queda descolgado en campo rival para el contragolpe
        if (tactic === 'defensive' && roleIdx > 0) {
          targetProgress = clamp(0.45 + ballProgress * 0.16 + runWaveY, 0.44, 0.62);
        } else {
          const rawDefDel = 0.56 + (ballProgress - 0.32) * 0.24 + stanceShift + depthStagger + runWaveY;
          targetProgress = clamp(rawDefDel, 0.53, 0.76);
        }
      }
    } else if (player.role === 'MC') {
      // Centrocampistas: carriles interiores y bandas ofreciendo 2-3 apoyos limpios por delante y lados del portador
      targetX = player.homeX * 0.64 + laneX * 0.36 + ballShiftX * 1.05;

      if (attackingPhase) {
        const baseMc = homeProgress + (ballProgress - 0.42) * 0.42 + stanceShift;
        targetProgress = clamp(baseMc, 0.34, 0.77);

        if (this.ballCarrier && this.ballCarrier.team === team && this.ballCarrier !== player) {
          const carrierProg = yToProgress(this.ballCarrier.y);
          // Escalonar apoyos: unos ofrecen línea por delante del portador y otros apoyo lateral/interior
          const supportOffset = roleIdx % 2 === 0 ? 0.11 : 0.04;
          const desiredProg = clamp(carrierProg + supportOffset, 0.36, 0.78);
          targetProgress = clamp(targetProgress * 0.55 + desiredProg * 0.45, 0.35, 0.78);

          // Evitar quedarse en la misma vertical exacta del portador (abrir ángulo de pase limpio)
          if (Math.abs(targetX - this.ballCarrier.x) < 95) {
            const sideSign = laneX >= this.ballCarrier.x ? 1 : -1;
            targetX += sideSign * 85;
          }
        }
      } else {
        targetProgress = clamp(
          homeProgress * 0.62 + ballProgress * 0.38 + stanceShift - 0.04,
          0.26,
          0.64,
        );
      }
    } else {
      // Defensas (DEF): línea escalonada y cobertura limpia sin racimos
      const isWideBack = roleCount >= 3 && (roleIdx === 0 || roleIdx === roleCount - 1);
      const stagger = roleCount >= 2 ? (roleIdx % 2 === 0 ? 0.022 : -0.018) : 0;
      targetX = player.homeX * 0.72 + laneX * 0.28 + ballShiftX * 0.85;

      if (attackingPhase) {
        targetProgress = clamp(
          homeProgress + (ballProgress - 0.30) * 0.36 + stanceShift + (isWideBack ? 0.04 : 0) + stagger,
          0.18,
          0.52,
        );
      } else {
        const lineHeight = Math.min(homeProgress + 0.03, Math.max(0.16, ballProgress - 0.08));
        targetProgress = clamp(lineHeight + stanceShift + stagger, 0.15, 0.44);
      }
    }

    const rawPoint: Vec2 = {
      x: clamp(targetX, PITCH_LEFT + 40, PITCH_RIGHT - 40),
      y: progressToY(targetProgress),
    };
    return this.applyTeammateSeparation(rawPoint, player, squad);
  }

  private computeBlueAutoTarget(
    player: PlayerEntity,
    looseBallChaser: PlayerEntity | null,
    pressingBlue: PlayerEntity | null,
    now: number,
  ): AutoMoveTarget | null {
    // Portero azul: sale activamente a por balones sueltos/filtrados dentro de su área grande
    if (player.role === 'POR') {
      if (this.ballCarrier === player) {
        return null;
      }
      if (
        this.ballCarrier === null &&
        !player.isStunned(now) &&
        !(player === this.lastPasser && now < this.passIgnoreUntil) &&
        isPointInPenaltyArea({ x: this.ball.x, y: this.ball.y }, 'player')
      ) {
        return {
          x: clamp(this.ball.x, BLUE_PENALTY_BOUNDS.minX, BLUE_PENALTY_BOUNDS.maxX),
          y: clamp(this.ball.y, BLUE_PENALTY_BOUNDS.minY, BLUE_PENALTY_BOUNDS.maxY),
          speedPxPerSec: GK_SWEEP_SPEED_PX,
        };
      }
      return {
        x: clamp(player.homeX + (this.ball.x - PITCH_CX) * 0.16, BLUE_GK_BOUNDS.minX, BLUE_GK_BOUNDS.maxX),
        y: clamp(player.homeY, BLUE_GK_BOUNDS.minY, BLUE_GK_BOUNDS.maxY),
        speedPxPerSec: TEAMMATE_CATCHUP_SPEED_PX,
      };
    }

    // Portador azul sin ruta manual: avanza pausado hacia portería rival
    if (this.ballCarrier === player) {
      return {
        x: PITCH_CX,
        y: PITCH_TOP + 100,
        speedPxPerSec: AUTO_ADVANCE_SPEED_PX,
      };
    }

    // Si el balón está suelto, el jugador azul más cercano corre a recogerlo
    if (this.ballCarrier === null && player === looseBallChaser) {
      return {
        x: this.ball.x,
        y: this.ball.y,
        speedPxPerSec: LOOSE_BALL_CHASE_SPEED_PX,
      };
    }

    // Solo el defensor azul más cercano cierra/presiona al portador rival en zona de peligro
    if (player === pressingBlue && this.ballCarrier && this.ballCarrier.team === 'rival') {
      return {
        x: this.ballCarrier.x,
        y: this.ballCarrier.y,
        speedPxPerSec: BLUE_PRESS_SPEED_PX,
      };
    }

    const target = this.computeOffBallRoleTarget(
      player,
      this.bluePlayers,
      'player',
      this.activeTactic,
      now,
      false,
    );
    const dist = distanceBetween({ x: player.x, y: player.y }, target);
    return {
      x: target.x,
      y: target.y,
      speedPxPerSec: dist > 135 ? TEAMMATE_CATCHUP_SPEED_PX : TEAMMATE_SUPPORT_SPEED_PX,
    };
  }

  private getRivalAiStyle(): {
    readonly isChaos: boolean;
    readonly pressRadiusBonus: number;
    readonly tempoCooldownMs: number;
    readonly longShotBaseChance: number;
    readonly carrySpeedBonus: number;
    readonly liveSubPeThreshold: number;
  } {
    const isChaos =
      this.activePresetId === 'top' ||
      Boolean(this.activeMatchSetup?.awayTeamName.toLowerCase().includes('caos'));
    return isChaos
      ? {
          isChaos: true,
          pressRadiusBonus: 42,
          tempoCooldownMs: 560,
          longShotBaseChance: 0.34,
          carrySpeedBonus: 16,
          liveSubPeThreshold: 0.42,
        }
      : {
          isChaos: false,
          pressRadiusBonus: 0,
          tempoCooldownMs: 740,
          longShotBaseChance: 0.2,
          carrySpeedBonus: 10,
          liveSubPeThreshold: 0.34,
        };
  }

  private getRivalDynamicStance(): TeamTactic {
    const scoreDiff = this.awayScore - this.homeScore;
    const isLateGame = this.currentHalf === 2 && this.remainingSeconds <= 65;
    if (scoreDiff < 0) {
      return 'offensive';
    }
    if (scoreDiff > 0 && isLateGame) {
      return 'defensive';
    }
    return 'balanced';
  }

  private findPressingRival(now: number): PlayerEntity | null {
    if (this.ballCarrier !== null && (this.ballCarrier.team === 'rival' || this.ballCarrier.role === 'POR')) {
      return null;
    }

    const targetPos: Vec2 = this.ballCarrier
      ? { x: this.ballCarrier.x, y: this.ballCarrier.y }
      : { x: this.ball.x, y: this.ball.y };

    const style = this.getRivalAiStyle();
    const stance = this.getRivalDynamicStance();
    const stanceBonus = stance === 'offensive' ? 45 : stance === 'defensive' ? -25 : 0;

    let closest: PlayerEntity | null = null;
    let closestDist = RIVAL_PRESS_RADIUS + style.pressRadiusBonus + stanceBonus;

    for (const red of this.redPlayers) {
      if (red.role === 'POR' || red.isStunned(now) || red.isImmune(now)) {
        continue;
      }

      const dist = distanceBetween({ x: red.x, y: red.y }, targetPos);
      if (dist < closestDist) {
        closestDist = dist;
        closest = red;
      }
    }

    return closest;
  }

  /**
   * Elige un defensa rival distinto al presionador para cerrar la línea de tiro entre el portador azul y la portería roja.
   */
  private findShootingLaneBlocker(
    now: number,
    pressingRival: PlayerEntity | null,
  ): PlayerEntity | null {
    if (!this.ballCarrier || this.ballCarrier.team !== 'player') {
      return null;
    }
    const carrier = this.ballCarrier;
    if (carrier.y > PITCH_CY + 140) {
      return null;
    }
    const midX = (carrier.x + PITCH_CX) * 0.5;
    const midY = (carrier.y + PITCH_TOP + 120) * 0.5;

    let best: PlayerEntity | null = null;
    let bestDist = 340;
    for (const red of this.redPlayers) {
      if (red === pressingRival || red.role === 'POR' || red.isStunned(now)) continue;
      if (red.role !== 'DEF' && red.role !== 'MC') continue;
      const d = distanceBetween({ x: red.x, y: red.y }, { x: midX, y: midY });
      if (d < bestDist) {
        bestDist = d;
        best = red;
      }
    }
    return best;
  }

  private computeRedAutoTarget(
    rival: PlayerEntity,
    pressingRival: PlayerEntity | null,
    shootingLaneBlocker: PlayerEntity | null,
    looseBallChaser: PlayerEntity | null,
    now: number,
  ): AutoMoveTarget | null {
    const style = this.getRivalAiStyle();
    const stance = this.getRivalDynamicStance();

    // Portero rival: sale activamente a por balones sueltos/filtrados dentro de su área grande
    if (rival.role === 'POR') {
      if (this.ballCarrier === rival) {
        return null;
      }
      if (
        this.ballCarrier === null &&
        !rival.isStunned(now) &&
        !(rival === this.lastPasser && now < this.passIgnoreUntil) &&
        isPointInPenaltyArea({ x: this.ball.x, y: this.ball.y }, 'rival')
      ) {
        return {
          x: clamp(this.ball.x, RED_PENALTY_BOUNDS.minX, RED_PENALTY_BOUNDS.maxX),
          y: clamp(this.ball.y, RED_PENALTY_BOUNDS.minY, RED_PENALTY_BOUNDS.maxY),
          speedPxPerSec: GK_SWEEP_SPEED_PX,
        };
      }
      return {
        x: clamp(rival.homeX + (this.ball.x - PITCH_CX) * 0.16, RED_GK_BOUNDS.minX, RED_GK_BOUNDS.maxX),
        y: clamp(rival.homeY, RED_GK_BOUNDS.minY, RED_GK_BOUNDS.maxY),
        speedPxPerSec: RIVAL_CATCHUP_SPEED_PX,
      };
    }

    // Si este rival lleva el balón, avanza hacia la portería azul esquivando en diagonal a defensas cercanos
    if (this.ballCarrier === rival) {
      let aimX = PITCH_CX;
      let nearestThreat: PlayerEntity | null = null;
      let nearestDist = 175;
      for (const blue of this.bluePlayers) {
        if (blue.role === 'POR') continue;
        if (blue.y < rival.y - 20) continue;
        const d = distanceBetween({ x: rival.x, y: rival.y }, { x: blue.x, y: blue.y });
        if (d < nearestDist) {
          nearestDist = d;
          nearestThreat = blue;
        }
      }
      if (nearestThreat) {
        const dodgeDir = rival.x >= nearestThreat.x ? 1 : -1;
        aimX = clamp(rival.x + dodgeDir * 220, PITCH_LEFT + 80, PITCH_RIGHT - 80);
      } else {
        // Si va ganando al final, abre hacia las bandas para asegurar posesión; si pierde, ataca el centro
        const wingBias = stance === 'defensive' ? 0.55 : stance === 'offensive' ? 0.15 : 0.28;
        aimX = clamp(PITCH_CX + (rival.homeX - PITCH_CX) * wingBias, PITCH_LEFT + 115, PITCH_RIGHT - 115);
      }
      const stanceSpeed = stance === 'offensive' ? 10 : stance === 'defensive' ? -4 : 0;
      return {
        x: aimX,
        y: stance === 'defensive' && rival.y > PITCH_CY + 140 ? rival.y - 40 : PITCH_BOTTOM - 125,
        speedPxPerSec: RIVAL_CARRY_SPEED_PX + style.carrySpeedBonus + stanceSpeed,
      };
    }

    // Si el balón está suelto, el rival más cercano corre a por él
    if (this.ballCarrier === null && rival === looseBallChaser) {
      return {
        x: this.ball.x,
        y: this.ball.y,
        speedPxPerSec: RIVAL_PRESS_SPEED_PX + (style.isChaos ? 8 : 0),
      };
    }

    // Un único rival presiona al portador azul
    if (rival === pressingRival) {
      const chaseX = this.ballCarrier ? this.ballCarrier.x : this.ball.x;
      const chaseY = this.ballCarrier ? this.ballCarrier.y : this.ball.y;
      const pressBoost = (stance === 'offensive' ? 10 : 0) + (style.isChaos ? 6 : 0);
      return {
        x: chaseX,
        y: chaseY,
        speedPxPerSec: RIVAL_PRESS_SPEED_PX + pressBoost,
      };
    }

    // Segundo defensor cierra línea de tiro entre el portador azul y la portería roja
    if (rival === shootingLaneBlocker && this.ballCarrier && this.ballCarrier.team === 'player') {
      const blockX = clamp(
        Phaser.Math.Linear(this.ballCarrier.x, PITCH_CX, 0.42),
        PITCH_LEFT + 70,
        PITCH_RIGHT - 70,
      );
      const blockY = clamp(
        Phaser.Math.Linear(this.ballCarrier.y, PITCH_TOP + 90, 0.45),
        PITCH_TOP + 125,
        PITCH_BOTTOM - 140,
      );
      return {
        x: blockX,
        y: blockY,
        speedPxPerSec: RIVAL_CATCHUP_SPEED_PX + 16,
      };
    }

    // Posicionamiento sin balón por rol (DEL adelantados, MC abiertos en apoyo, DEF escalonados y separados)
    const target = this.computeOffBallRoleTarget(
      rival,
      this.redPlayers,
      'rival',
      stance,
      now,
      style.isChaos,
    );
    const dist = distanceBetween({ x: rival.x, y: rival.y }, target);
    return {
      x: target.x,
      y: target.y,
      speedPxPerSec: dist > 135 ? RIVAL_CATCHUP_SPEED_PX + 6 : RIVAL_ZONE_SPEED_PX + 4,
    };
  }

  private updateRivalBallAi(now: number): void {
    if (
      this.isDuelActive ||
      !this.ballCarrier ||
      this.ballCarrier.team !== 'rival' ||
      this.ballCarrier.role === 'POR' ||
      this.ballCarrier.isStunned(now)
    ) {
      return;
    }

    const carrier = this.ballCarrier;
    const style = this.getRivalAiStyle();
    const stance = this.getRivalDynamicStance();

    // 1. Si llega al área rival (antes si va perdiendo), dispara a portería
    const effectiveShotDepth = RIVAL_SHOT_ZONE_DEPTH + (stance === 'offensive' ? 45 : 0);
    if (carrier.y >= PITCH_BOTTOM - effectiveShotDepth && !this.blueKeeper.isImmune(now)) {
      this.startRivalShotDuel(carrier, this.blueKeeper);
      return;
    }

    if (now < this.rivalAiCooldownUntil) {
      return;
    }

    // 2. Decisión inteligente de Tiro Lejano [L] según marcador, distancia, potencia y PT
    if (carrier.y >= PITCH_CY - 20 && !this.blueKeeper.isImmune(now)) {
      const rivalPtDiscount = this.getTeamPtDiscount('rival');
      const longShots = getAffordableLongShots(carrier.profile, rivalPtDiscount);
      if (longShots.length > 0 && stance !== 'defensive') {
        const bestLong = longShots[0];
        const effCost = getEffectivePtCost(bestLong, rivalPtDiscount);
        const hasGoodPower = bestLong.basePower >= 40 || stance === 'offensive';
        const ptReserveOk = carrier.profile.stats.pt >= effCost + 10 || stance === 'offensive';
        const prob =
          style.longShotBaseChance +
          (stance === 'offensive' ? 0.14 : 0) +
          (carrier.y > PITCH_CY + 180 ? 0.1 : 0);
        if (hasGoodPower && ptReserveOk && Math.random() < prob) {
          this.rivalAiCooldownUntil = now + 2000;
          this.startRivalShotDuel(carrier, this.blueKeeper, bestLong);
          return;
        }
      }
    }

    // 3. Buscar pase a un compañero desmarcado (vertical si va perdiendo, posesión segura si gana al final)
    let closestBlueAhead = Number.POSITIVE_INFINITY;
    for (const blue of this.bluePlayers) {
      if (blue.role === 'POR' || blue.isStunned(now)) continue;
      if (blue.y < carrier.y - 30) continue;
      const d = distanceBetween({ x: carrier.x, y: carrier.y }, { x: blue.x, y: blue.y });
      if (d < closestBlueAhead) closestBlueAhead = d;
    }

    const underPressure = closestBlueAhead < (style.isChaos ? 185 : 165);
    const passDesire = stance === 'defensive' ? 0.55 : stance === 'offensive' ? 0.45 : 0.36;
    if (!underPressure && Math.random() > passDesire) {
      this.rivalAiCooldownUntil = now + style.tempoCooldownMs;
      return;
    }

    let bestMate: PlayerEntity | null = null;
    let bestScore = -Number.POSITIVE_INFINITY;
    for (const mate of this.redPlayers) {
      if (mate === carrier || mate.role === 'POR' || mate.isStunned(now)) continue;
      const dist = distanceBetween({ x: carrier.x, y: carrier.y }, { x: mate.x, y: mate.y });
      if (dist < 95 || dist > MAX_PASS_RANGE + 20) continue;
      const forwardGain = mate.y - carrier.y;
      if (stance !== 'defensive' && forwardGain < -35) continue;
      if (stance === 'defensive' && forwardGain < -120) continue;

      let minBlueToMate = Number.POSITIVE_INFINITY;
      for (const blue of this.bluePlayers) {
        if (blue.role === 'POR') continue;
        const db = distanceBetween({ x: mate.x, y: mate.y }, { x: blue.x, y: blue.y });
        if (db < minBlueToMate) minBlueToMate = db;
      }
      if (minBlueToMate < 68) continue;

      const forwardWeight = stance === 'offensive' ? 1.4 : stance === 'defensive' ? 0.35 : 1.1;
      const spaceWeight = stance === 'defensive' ? 1.35 : 0.9;
      // Incentivo natural a circular hacia compañeros aún no visitados en la cadena de 10 pases únicos
      const unvisitedBonus =
        !this.isFuryActive('rival') &&
        (this.passComboTeam !== 'rival' || !this.passChainParticipants.has(mate.entityId))
          ? 75
          : -35;
      const score =
        forwardGain * forwardWeight +
        Math.min(minBlueToMate, 220) * spaceWeight +
        unvisitedBonus -
        Math.abs(dist - 205) * 0.2;
      if (score > bestScore) {
        bestScore = score;
        bestMate = mate;
      }
    }

    if (bestMate) {
      this.rivalAiCooldownUntil = now + (style.isChaos ? 920 : 1120);
      this.launchGroundPass(
        carrier,
        { x: bestMate.x, y: bestMate.y },
        now,
        true,
        MAX_PASS_RANGE + 20,
        bestMate,
      );
    } else {
      this.rivalAiCooldownUntil = now + style.tempoCooldownMs;
    }
  }

  /**
   * Micro-feedback visual en el campo 2D (sacudida suave de cámara y destello en impactos/goles).
   */
  private triggerPitchFeedback(kind: 'duel' | 'block' | 'goal'): void {
    const cam = this.cameras?.main;
    if (kind === 'goal') {
      audioManager.playSfx('goal_cheer');
    } else if (kind === 'block') {
      audioManager.playSfx('block_impact');
    }
    if (!cam) return;
    if (kind === 'goal') {
      cam.shake(260, 0.01);
      cam.flash(220, 250, 204, 21, false);
    } else if (kind === 'block') {
      cam.shake(175, 0.0065);
    } else {
      cam.shake(125, 0.004);
    }
  }

  private maybePerformAiLiveSub(now: number): void {
    if (
      now < this.aiLiveSubCheckAt ||
      this.aiSubsUsed >= 3 ||
      !this.activeMatchSetup ||
      this.redBench.length === 0
    ) {
      return;
    }
    this.aiLiveSubCheckAt = now + 7500;
    const style = this.getRivalAiStyle();
    for (let i = 0; i < this.redPlayers.length; i++) {
      const outEntity = this.redPlayers[i];
      if (outEntity.role === 'POR' || outEntity === this.ballCarrier || outEntity.isStunned(now)) {
        continue;
      }
      const peRatio =
        outEntity.profile.stats.maxPe > 0
          ? outEntity.profile.stats.pe / outEntity.profile.stats.maxPe
          : 1;
      if (peRatio >= style.liveSubPeThreshold) {
        continue;
      }
      if (this.substituteRedPlayer(i)) {
        this.aiSubsUsed += 1;
        this.topHud?.setStatus(
          `🔄 Cambio rival: entra ${this.redPlayers[i].shortName} por ${outEntity.shortName}.`,
        );
        break;
      }
    }
  }

  private substituteRedPlayer(starterIndex: number): boolean {
    if (!this.activeMatchSetup || this.redBench.length === 0) {
      return false;
    }
    const outEntity = this.redPlayers[starterIndex];
    if (!outEntity || outEntity.role === 'POR') {
      return false;
    }
    // Preferir suplente de misma posición o con mayor PE disponible
    let benchIdx = this.redBench.findIndex((b) => b.profile.role === outEntity.role);
    if (benchIdx === -1) {
      benchIdx = this.redBench.findIndex((b) => b.profile.role !== 'POR');
    }
    if (benchIdx === -1) {
      return false;
    }
    const inBp = this.redBench[benchIdx];
    const slotBp = this.activeMatchSetup.redSquad[starterIndex];
    const assignedProfile =
      inBp.profile.role === outEntity.role
        ? inBp.profile
        : { ...inBp.profile, role: outEntity.role };
    const newBp: PvpPlayerBlueprint = {
      ...inBp,
      profile: assignedProfile,
      homeX: outEntity.homeX,
      homeY: outEntity.homeY,
      spawnX: slotBp?.spawnX ?? outEntity.homeX,
      spawnY: slotBp?.spawnY ?? outEntity.homeY,
    };
    const newEntity = new PlayerEntity(this, outEntity.x, outEntity.y, {
      profile: assignedProfile,
      team: 'rival',
      homeX: outEntity.homeX,
      homeY: outEntity.homeY,
      spriteKey: this.getSpriteTextureKey(newBp, 'away'),
      facingX: 0,
      facingY: 1,
    });
    newEntity.setFuryAura(this.isFuryActive('rival'));
    newEntity.setDepth(outEntity.depth);
    this.redBench[benchIdx] = {
      profile: outEntity.profile,
      romId: outEntity.profile.romId,
      faceId: outEntity.profile.faceId,
      faceUrl: outEntity.profile.faceUrl,
      homeX: 0,
      homeY: 0,
      spawnX: 0,
      spawnY: 0,
    };
    this.redPlayers[starterIndex] = newEntity;
    this.activeMatchSetup.redSquad[starterIndex] = newBp;
    this.allPlayers = [...this.bluePlayers, ...this.redPlayers];
    outEntity.destroy();
    return true;
  }

  private checkDuelTrigger(now: number): void {
    if (this.isDuelActive || !this.ballCarrier || this.ballCarrier.role === 'POR') {
      return;
    }

    const carrier = this.ballCarrier;
    if (carrier.isStunned(now) || carrier.isImmune(now)) {
      return;
    }

    if (carrier.team === 'player') {
      // Duelo ofensivo: portador azul vs rival rojo de campo
      for (const rival of this.redPlayers) {
        if (rival.role === 'POR' || rival.isStunned(now) || rival.isImmune(now)) {
          continue;
        }
        const dist = distanceBetween({ x: carrier.x, y: carrier.y }, { x: rival.x, y: rival.y });
        if (dist < DUEL_TRIGGER_DISTANCE) {
          this.startFieldDuel(carrier, rival, 'attacker');
          return;
        }
      }
      return;
    }

    // Duelo defensivo: portador rojo vs jugador azul de campo (sin robos automáticos)
    for (const blue of this.bluePlayers) {
      if (blue.role === 'POR' || blue.isStunned(now) || blue.isImmune(now)) {
        continue;
      }
      const dist = distanceBetween({ x: carrier.x, y: carrier.y }, { x: blue.x, y: blue.y });
      if (dist < DUEL_TRIGGER_DISTANCE) {
        this.startFieldDuel(carrier, blue, 'defender');
        return;
      }
    }

    // Si un rival rojo llega con el balón al área azul, lanza un duelo de tiro con control manual de nuestro portero
    if (carrier.y >= PITCH_BOTTOM - RIVAL_SHOT_ZONE_DEPTH && !this.blueKeeper.isImmune(now)) {
      this.startRivalShotDuel(carrier, this.blueKeeper);
    }
  }

  private startFieldDuel(
    attacker: PlayerEntity,
    defender: PlayerEntity,
    userRole: 'attacker' | 'defender',
  ): void {
    const hitstopMs = 75;
    this.hitstopUntil = this.time.now + hitstopMs;
    audioManager.playSfx('duel_alert');
    this.spawnDustBurst(attacker.x, attacker.y, 4);
    this.cameras.main.shake(90, 0.003);
    this.pauseForDuel();

    const userEntity = userRole === 'attacker' ? attacker : defender;
    const rivalEntity = userRole === 'attacker' ? defender : attacker;
    const homeEntity = userRole === 'attacker' ? attacker : defender;
    const awayEntity = userRole === 'attacker' ? defender : attacker;

    this.setSelectedPlayer(userEntity);

    const homeRoleTag = userRole === 'attacker' ? 'ATACANTE' : 'DEFENSOR';
    const awayRoleTag = userRole === 'attacker' ? 'DEFENSOR' : 'ATACANTE';

    this.topHud?.showDuel(
      homeEntity.profile,
      awayEntity.profile,
      userRole === 'attacker'
        ? `¡Duelo ofensivo! ${attacker.playerName} vs ${defender.playerName}.`
        : `¡Duelo defensivo! ${defender.playerName} frena a ${attacker.playerName}.`,
      homeRoleTag,
      awayRoleTag,
    );

    if (!this.duelOverlay) {
      this.isDuelActive = false;
      this.topHud?.hideDuel();
      return;
    }

    const userTechType = userRole === 'attacker' ? 'REGATE' : 'BLOQUEO';
    const userPtDiscount = this.getTeamPtDiscount('player');
    const rivalPtDiscount = this.getTeamPtDiscount('rival');
    const userBonusNote = this.buildMenuBonusNote(
      'player',
      userRole === 'attacker' ? 'offense' : 'defense',
    );

    this.duelOverlay.openCommandMenu(
      userEntity.profile,
      rivalEntity.profile,
      userTechType,
      (userChoice) => {
        const rivalChoice =
          userRole === 'attacker'
            ? chooseRivalDuelAction(rivalEntity.profile, Math.random, rivalPtDiscount)
            : chooseRivalAttackAction(rivalEntity.profile, Math.random, rivalPtDiscount);

        // Ventana de reacción de 1 segundo (¡CONTRAATAQUE!) si jugador eligió Izq/Der y rival usa Supertécnica
        if (
          (userChoice.action === 'IZQUIERDA' || userChoice.action === 'DERECHA') &&
          rivalChoice.action === 'SUPERTECNICA' &&
          rivalChoice.hissatsu
        ) {
          const rivalTech = rivalChoice.hissatsu;
          this.topHud?.setStatus(
            `¡CONTRAATAQUE! ${rivalEntity.playerName} usa ${getHissatsuDisplayName(rivalTech)}. ¿Responder?`,
          );

          this.duelOverlay?.openCounterWindow(
            userEntity.profile,
            rivalEntity.profile,
            rivalTech,
            userTechType,
            COUNTER_WINDOW_MS,
            (counterTech) => {
              const finalUserChoice: DuelChoice = counterTech
                ? { action: 'SUPERTECNICA', hissatsu: counterTech }
                : userChoice;
              const atkChoice = userRole === 'attacker' ? finalUserChoice : rivalChoice;
              const defChoice = userRole === 'attacker' ? rivalChoice : finalUserChoice;
              this.completeFieldDuel(attacker, defender, atkChoice, defChoice, userRole);
            },
            userPtDiscount,
          );
          return;
        }

        const atkChoice = userRole === 'attacker' ? userChoice : rivalChoice;
        const defChoice = userRole === 'attacker' ? rivalChoice : userChoice;
        this.completeFieldDuel(attacker, defender, atkChoice, defChoice, userRole);
      },
      {
        ptDiscount: userPtDiscount,
        bonusNote: userBonusNote,
        onTimeout: () => {
          this.resolveFieldDuelTimeout(attacker, defender, userRole);
        },
      },
    );
  }

  private resolveFieldDuelTimeout(
    attacker: PlayerEntity,
    defender: PlayerEntity,
    userRole: 'attacker' | 'defender',
  ): void {
    // Anti-AFK: si expira el temporizador de 20s en duelo de campo, gana el rival automáticamente
    const winner = userRole === 'attacker' ? 'defender' : 'attacker';
    const rivalEntity = userRole === 'attacker' ? defender : attacker;
    const atkChoice: DuelChoice = { action: 'IZQUIERDA' };
    const defChoice: DuelChoice = { action: 'IZQUIERDA' };
    const afkResult: DuelResult = {
      winner,
      reason: 'AFK_TIMEOUT',
      attackerChoice: atkChoice,
      defenderChoice: defChoice,
      attackerPower: null,
      defenderPower: null,
      attackerBreakdown: null,
      defenderBreakdown: null,
      attackerPeCost: userRole === 'attacker' ? 6 : 0,
      defenderPeCost: userRole === 'defender' ? 6 : 0,
      attackerPtCost: 0,
      defenderPtCost: 0,
      summaryText:
        userRole === 'attacker'
          ? `⏱ ¡Tiempo agotado (20s)! ${rivalEntity.shortName} te roba el balón automáticamente.`
          : `⏱ ¡Tiempo agotado (20s)! ${rivalEntity.shortName} te supera automáticamente.`,
    };
    this.resolveAndShowFieldDuel(attacker, defender, atkChoice, defChoice, userRole, afkResult, true);
  }

  private recordPlayerHissatsuUse(entity: PlayerEntity, tech: Hissatsu): HissatsuUseResult {
    return this.hissatsuProgress.recordHissatsuUse(
      entity.profile,
      tech,
      this.romDb?.evolutionCurves,
      {
        policy: this.activeMatchSetup?.evolutionRule,
        persist: entity.team === 'player',
      },
    );
  }

  private buildFieldDuelOptions(attacker: PlayerEntity, defender: PlayerEntity): DuelOptions {
    const atkBuff = this.getTeamPowerBuff(attacker.team, 'offense');
    const defBuff = this.getTeamPowerBuff(defender.team, 'defense');
    return {
      attackerPowerMult: atkBuff.mult,
      defenderPowerMult: defBuff.mult,
      attackerPtDiscount: this.getTeamPtDiscount(attacker.team),
      defenderPtDiscount: this.getTeamPtDiscount(defender.team),
      attackerBonusTag: atkBuff.tag,
      defenderBonusTag: defBuff.tag,
    };
  }

  private completeFieldDuel(
    attacker: PlayerEntity,
    defender: PlayerEntity,
    attackerChoice: DuelChoice,
    defenderChoice: DuelChoice,
    userRole: 'attacker' | 'defender',
  ): void {
    // Regla IE2: resolvemos primero el ganador y reproducimos ÚNICAMENTE la cinemática de la técnica ganadora.
    const result = resolveDuel(
      attacker.profile,
      defender.profile,
      attackerChoice,
      defenderChoice,
      Math.random,
      this.buildFieldDuelOptions(attacker, defender),
    );
    const isNormalDuel =
      attackerChoice.action !== 'SUPERTECNICA' && defenderChoice.action !== 'SUPERTECNICA';

    const runFieldDuelSequence = async (): Promise<void> => {
      if (
        result.winner === 'attacker' &&
        attackerChoice.action === 'SUPERTECNICA' &&
        attackerChoice.hissatsu
      ) {
        await this.playTechCutscene(attacker, attackerChoice.hissatsu, {
          opponent: defender,
          category: 'field',
        });
      } else if (
        result.winner === 'defender' &&
        defenderChoice.action === 'SUPERTECNICA' &&
        defenderChoice.hissatsu
      ) {
        await this.playTechCutscene(defender, defenderChoice.hissatsu, {
          opponent: attacker,
          category: 'field',
        });
      } else if (isNormalDuel) {
        // 1. Opcional: clip corto 3D real de la ROM (10001) solo cuando el selector 3D está en "Todas"
        if (this.cutsceneOverlay && this.cutsceneMode === 'all') {
          const isLeft = attackerChoice.action === 'IZQUIERDA';
          const branch: CutsceneBranch =
            result.winner === 'attacker'
              ? isLeft
                ? 'main'
                : 'dribble_right'
              : isLeft
                ? 'steal_left'
                : 'steal_right';
          this.duelOverlay?.close();
          await this.cutsceneOverlay.play({
            animBaseId: 10001,
            title: result.winner === 'attacker' ? '¡REGATE!' : '¡ROBO!',
            subtitle: isLeft ? 'Por la izquierda' : 'Por la derecha',
            actorName: attacker.playerName,
            actorRomId: attacker.profile.romId,
            actorFaceId: attacker.profile.faceId,
            actorIsGk: attacker.role === 'POR',
            actorKit: attacker.team === 'player' ? 'home' : 'away',
            opponentRomId: defender.profile.romId,
            opponentKit: defender.team === 'player' ? 'home' : 'away',
            elementLabel: (result.winner === 'attacker' ? attacker : defender).profile.element,
            branch,
            backgroundMode: this.cutsceneBgMode,
            playbackSpeed: 1.5,
            enableJuice: false,
          });
          if (this.isSceneShutdown) return;
        }

        // 2. SIEMPRE: animación rápida y directa sobre el césped 2D (~520 ms)
        this.duelOverlay?.close();
        await this.playNormalDuelPitchAnim(
          attacker,
          defender,
          result.winner,
          attackerChoice.action === 'IZQUIERDA' ? 'IZQUIERDA' : 'DERECHA',
        );
      }
      if (this.isSceneShutdown) return;

      this.resolveAndShowFieldDuel(
        attacker,
        defender,
        attackerChoice,
        defenderChoice,
        userRole,
        result,
        isNormalDuel,
      );
    };

    void runFieldDuelSequence();
  }

  /**
   * Animación directa y rápida sobre el césped 2D para todo duelo normal sin supertécnica (~520 ms).
   * - Gana atacante: quiebre lateral + sprint dejando atrás al rival, estela y flash "¡REGATE!".
   * - Gana defensor: entrada/choque con chispas + retroceso del atacante, flash "¡ROBO!" y balón a sus pies.
   */
  private playNormalDuelPitchAnim(
    attacker: PlayerEntity,
    defender: PlayerEntity,
    winner: 'attacker' | 'defender',
    direction: 'IZQUIERDA' | 'DERECHA',
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      if (this.isSceneShutdown) {
        resolve();
        return;
      }

      const forwardY = attacker.team === 'player' ? -1 : 1;
      const sideSign = direction === 'IZQUIERDA' ? -1 : 1;
      // Relativo al sentido de ataque: si ataca hacia arriba (y-), izquierda es x-; si hacia abajo, x+
      const lateralX = attacker.team === 'player' ? sideSign : -sideSign;

      const atkStart = { x: attacker.x, y: attacker.y };
      const defStart = { x: defender.x, y: defender.y };
      const midX = (atkStart.x + defStart.x) * 0.5;
      const midY = (atkStart.y + defStart.y) * 0.5;

      const isDribble = winner === 'attacker';
      const badgeText = isDribble ? '⚡ ¡REGATE!' : '💥 ¡ROBO!';
      const badgeColor = isDribble ? '#38bdf8' : '#fbbf24';
      const fxColor = isDribble ? 0x38bdf8 : 0xf97316;
      const durationMs = 520;

      // Destino del atacante y del defensor dentro del campo jugable
      const atkMid = clampPoint(
        { x: atkStart.x + lateralX * 26, y: atkStart.y + forwardY * 14 },
        PLAYABLE_BOUNDS,
      );
      const atkEnd = isDribble
        ? clampPoint({ x: atkStart.x + lateralX * 16, y: atkStart.y + forwardY * 46 }, PLAYABLE_BOUNDS)
        : clampPoint({ x: atkStart.x - lateralX * 10, y: atkStart.y - forwardY * 24 }, PLAYABLE_BOUNDS);
      const defEnd = isDribble
        ? clampPoint({ x: defStart.x - lateralX * 12, y: defStart.y - forwardY * 14 }, PLAYABLE_BOUNDS)
        : clampPoint({ x: atkStart.x + lateralX * 6, y: atkStart.y + forwardY * 6 }, PLAYABLE_BOUNDS);

      const banner = this.add
        .text(midX, midY - 34, badgeText, {
          fontFamily: 'Segoe UI, sans-serif',
          fontSize: '16px',
          fontStyle: 'bold',
          color: badgeColor,
          stroke: '#090d16',
          strokeThickness: 5,
        })
        .setOrigin(0.5, 0.5)
        .setDepth(42)
        .setScale(0.65);

      this.spawnDustBurst(midX, midY, isDribble ? 4 : 6);
      audioManager.playSfx(isDribble ? 'dribble_win' : 'steal_tackle');
      if (!isDribble) {
        this.cameras.main.shake(130, 0.0045);
      }

      const state = { t: 0 };
      const trailPoints: Vec2[] = [];

      this.tweens.add({
        targets: state,
        t: 1,
        duration: durationMs,
        ease: 'Cubic.easeOut',
        onUpdate: () => {
          if (this.isSceneShutdown) return;
          const t = state.t;
          this.duelFxGraphics.clear();

          if (isDribble) {
            // Curva cuadrática de quiebre lateral + aceleración dejando atrás al rival
            const u = 1 - t;
            const ax = u * u * atkStart.x + 2 * u * t * atkMid.x + t * t * atkEnd.x;
            const ay = u * u * atkStart.y + 2 * u * t * atkMid.y + t * t * atkEnd.y;
            const dx = ax - attacker.x;
            const dy = ay - attacker.y;
            const dlen = Math.hypot(dx, dy);
            if (dlen > 0.2) {
              attacker.facingX = dx / dlen;
              attacker.facingY = dy / dlen;
            }
            attacker.setPosition(ax, ay);
            attacker.setDepth(20 + ay * 0.01);

            // Defensor frena / retrocede levemente tambaleándose
            const defT = Math.min(1, t * 1.25);
            const wobble = Math.sin(t * Math.PI * 5) * 2.5 * (1 - t);
            const dfx = Phaser.Math.Linear(defStart.x, defEnd.x, defT) + wobble;
            const dfy = Phaser.Math.Linear(defStart.y, defEnd.y, defT);
            defender.setPosition(dfx, dfy);
            defender.setDepth(20 + dfy * 0.01);

            // Balón pegado a los pies del regateador
            const bx = clamp(ax + attacker.facingX * 14, PLAYABLE_BOUNDS.minX, PLAYABLE_BOUNDS.maxX);
            const by = clamp(ay + 6 + attacker.facingY * 14, PLAYABLE_BOUNDS.minY, PLAYABLE_BOUNDS.maxY);
            this.ball.setPosition(bx, by);
            this.ballGraphic.rotation += 0.28;

            // Estela de regate
            trailPoints.push({ x: ax, y: ay + 6 });
            if (trailPoints.length > 9) trailPoints.shift();
            if (trailPoints.length >= 2) {
              for (let i = 1; i < trailPoints.length; i++) {
                const frac = i / trailPoints.length;
                this.duelFxGraphics.lineStyle(2 + frac * 5, fxColor, frac * (1 - t * 0.55) * 0.72);
                this.duelFxGraphics.beginPath();
                this.duelFxGraphics.moveTo(trailPoints[i - 1].x, trailPoints[i - 1].y);
                this.duelFxGraphics.lineTo(trailPoints[i].x, trailPoints[i].y);
                this.duelFxGraphics.strokePath();
              }
            }
          } else {
            // Entrada / choque hombro con hombro del defensor + retroceso del atacante
            const lungeT = Math.min(1, t * 1.6);
            const dfx = Phaser.Math.Linear(defStart.x, defEnd.x, lungeT);
            const dfy = Phaser.Math.Linear(defStart.y, defEnd.y, lungeT);
            const ddx = defEnd.x - defStart.x;
            const ddy = defEnd.y - defStart.y;
            const ddlen = Math.hypot(ddx, ddy);
            if (ddlen > 0.2) {
              defender.facingX = ddx / ddlen;
              defender.facingY = ddy / ddlen;
            }
            defender.setPosition(dfx, dfy);
            defender.setDepth(20 + dfy * 0.01);

            const recoilT = Math.max(0, (t - 0.14) / 0.86);
            const shake = Math.sin(t * Math.PI * 7) * 3 * (1 - t);
            const ax = Phaser.Math.Linear(atkStart.x, atkEnd.x, recoilT) + shake;
            const ay = Phaser.Math.Linear(atkStart.y, atkEnd.y, recoilT);
            attacker.setPosition(ax, ay);
            attacker.setDepth(20 + ay * 0.01);

            // Balón pasa limpiamente a los pies del defensor
            const bx = clamp(dfx + defender.facingX * 13, PLAYABLE_BOUNDS.minX, PLAYABLE_BOUNDS.maxX);
            const by = clamp(dfy + 6 + defender.facingY * 13, PLAYABLE_BOUNDS.minY, PLAYABLE_BOUNDS.maxY);
            this.ball.setPosition(bx, by);
            this.ballGraphic.rotation -= 0.24;

            // Chispas de choque / impacto en el punto de contacto
            if (t < 0.72) {
              const sparkFrac = t / 0.72;
              const radius = 8 + sparkFrac * 26;
              const alpha = (1 - sparkFrac) * 0.92;
              this.duelFxGraphics.lineStyle(2.8, 0xfef08a, alpha);
              this.duelFxGraphics.strokeCircle(midX, midY, radius * 0.75);
              for (let k = 0; k < 6; k++) {
                const ang = (k / 6) * Math.PI * 2 + 0.35;
                const r0 = radius * 0.45;
                const r1 = radius;
                this.duelFxGraphics.lineStyle(2.4, k % 2 === 0 ? 0xfacc15 : fxColor, alpha);
                this.duelFxGraphics.beginPath();
                this.duelFxGraphics.moveTo(midX + Math.cos(ang) * r0, midY + Math.sin(ang) * r0);
                this.duelFxGraphics.lineTo(midX + Math.cos(ang) * r1, midY + Math.sin(ang) * r1);
                this.duelFxGraphics.strokePath();
              }
            }
          }

          // Animación del cartel flotante ¡REGATE! / ¡ROBO!
          const popScale = t < 0.25 ? Phaser.Math.Linear(0.65, 1.12, t / 0.25) : Phaser.Math.Linear(1.12, 1.0, (t - 0.25) / 0.75);
          banner.setScale(popScale);
          banner.setPosition(midX, midY - 34 - t * 22);
          banner.setAlpha(t > 0.72 ? (1 - t) / 0.28 : 1);
        },
        onComplete: () => {
          this.duelFxGraphics.clear();
          banner.destroy();
          resolve();
        },
      });
    });
  }

  private resolveAndShowFieldDuel(
    attacker: PlayerEntity,
    defender: PlayerEntity,
    attackerChoice: DuelChoice,
    defenderChoice: DuelChoice,
    userRole: 'attacker' | 'defender',
    precomputedResult?: DuelResult,
    isNormalDuel = false,
  ): void {
    const result =
      precomputedResult ??
      resolveDuel(
        attacker.profile,
        defender.profile,
        attackerChoice,
        defenderChoice,
        Math.random,
        this.buildFieldDuelOptions(attacker, defender),
      );

    applyDuelResourceCosts(attacker.profile, defender.profile, result);

    // Estadísticas de partido: duelos ganados y supertécnicas usadas
    const winnerTeam: TeamId = result.winner === 'attacker' ? attacker.team : defender.team;
    this.matchStats[winnerTeam].duelsWon += 1;
    if (result.winner === 'attacker' && attackerChoice.action === 'SUPERTECNICA' && attackerChoice.hissatsu) {
      this.matchStats[attacker.team].hissatsuUsed += 1;
    }
    if (result.winner === 'defender' && defenderChoice.action === 'SUPERTECNICA' && defenderChoice.hissatsu) {
      this.matchStats[defender.team].hissatsuUsed += 1;
    }

    // Registrar usos reales solo del ganador que sí ejecutó su supertécnica (el perdedor conserva PT intactos)
    const usageResults: HissatsuUseResult[] = [];
    if (
      result.winner === 'attacker' &&
      attacker.team === 'player' &&
      attackerChoice.action === 'SUPERTECNICA' &&
      attackerChoice.hissatsu
    ) {
      usageResults.push(this.recordPlayerHissatsuUse(attacker, attackerChoice.hissatsu));
    }
    if (
      result.winner === 'defender' &&
      defender.team === 'player' &&
      defenderChoice.action === 'SUPERTECNICA' &&
      defenderChoice.hissatsu
    ) {
      usageResults.push(this.recordPlayerHissatsuUse(defender, defenderChoice.hissatsu));
    }
    for (const usage of usageResults) {
      if (usage.evolved) {
        this.topHud?.showEvolutionNotice(usage);
      }
    }

    const homeEntity = userRole === 'attacker' ? attacker : defender;
    const awayEntity = userRole === 'attacker' ? defender : attacker;
    const homeRoleTag = userRole === 'attacker' ? 'ATACANTE' : 'DEFENSOR';
    const awayRoleTag = userRole === 'attacker' ? 'DEFENSOR' : 'ATACANTE';

    this.topHud?.updateDuelStats(homeEntity.profile, awayEntity.profile, homeRoleTag, awayRoleTag);
    this.topHud?.setStatus(result.summaryText);
    this.topHud?.setSelectedPlayer(this.selectedPlayer.profile);

    const userWon =
      (userRole === 'attacker' && result.winner === 'attacker') ||
      (userRole === 'defender' && result.winner === 'defender');

    const winnerEntity = result.winner === 'attacker' ? attacker : defender;
    const loserEntity = result.winner === 'attacker' ? defender : attacker;

    // La posesión cambia únicamente según el resultado del duelo
    this.assignBallCarrier(winnerEntity, this.time.now);
    loserEntity.clearManualPath();
    if (
      attackerChoice.action === 'SUPERTECNICA' ||
      defenderChoice.action === 'SUPERTECNICA'
    ) {
      this.triggerPitchFeedback('duel');
    }

    const finalize = (): void => {
      const resumeNow = this.time.now;
      winnerEntity.grantImmunity(resumeNow, WINNER_IMMUNITY_MS);
      loserEntity.applyStun(resumeNow, LOSER_STUN_MS);

      this.topHud?.hideDuel();
      this.topHud?.setSelectedPlayer(this.selectedPlayer.profile);
      this.isDuelActive = false;
    };

    if (this.duelOverlay) {
      this.duelOverlay.showResult(
        attacker.profile,
        defender.profile,
        result,
        userWon,
        isNormalDuel ? NORMAL_DUEL_RESULT_DISPLAY_MS : DUEL_RESULT_DISPLAY_MS,
        finalize,
        usageResults,
      );
    } else {
      finalize();
    }
  }

  private drawShotBlockCone(from: Vec2, goalCenter: Vec2): void {
    this.shotConeGraphics.clear();

    const dx = goalCenter.x - from.x;
    const dy = goalCenter.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len < 10) {
      return;
    }

    const dirX = dx / len;
    const dirY = dy / len;
    const perpX = -dirY;
    const perpY = dirX;

    const startHalfW = 24;
    const endHalfW = 104;

    const p1 = { x: from.x + perpX * startHalfW, y: from.y + perpY * startHalfW };
    const p2 = { x: goalCenter.x + perpX * endHalfW, y: goalCenter.y + perpY * endHalfW };
    const p3 = { x: goalCenter.x - perpX * endHalfW, y: goalCenter.y - perpY * endHalfW };
    const p4 = { x: from.x - perpX * startHalfW, y: from.y - perpY * startHalfW };

    // Cono azul semitransparente estilo IE3
    this.shotConeGraphics.fillStyle(0x0ea5e9, 0.28);
    this.shotConeGraphics.beginPath();
    this.shotConeGraphics.moveTo(p1.x, p1.y);
    this.shotConeGraphics.lineTo(p2.x, p2.y);
    this.shotConeGraphics.lineTo(p3.x, p3.y);
    this.shotConeGraphics.lineTo(p4.x, p4.y);
    this.shotConeGraphics.closePath();
    this.shotConeGraphics.fillPath();

    // Bordes luminosos del cono
    this.shotConeGraphics.lineStyle(3, 0x38bdf8, 0.92);
    this.shotConeGraphics.beginPath();
    this.shotConeGraphics.moveTo(p1.x, p1.y);
    this.shotConeGraphics.lineTo(p2.x, p2.y);
    this.shotConeGraphics.lineTo(p3.x, p3.y);
    this.shotConeGraphics.lineTo(p4.x, p4.y);
    this.shotConeGraphics.closePath();
    this.shotConeGraphics.strokePath();

    // Línea central direccional del disparo
    this.shotConeGraphics.lineStyle(2, 0xbae6fd, 0.75);
    this.shotConeGraphics.beginPath();
    this.shotConeGraphics.moveTo(from.x, from.y);
    this.shotConeGraphics.lineTo(goalCenter.x, goalCenter.y);
    this.shotConeGraphics.strokePath();
  }

  private findDefenderInShotCone(
    from: Vec2,
    goalCenter: Vec2,
    defendingSquad: readonly PlayerEntity[],
    now: number,
  ): PlayerEntity | null {
    const dx = goalCenter.x - from.x;
    const dy = goalCenter.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len < 30) {
      return null;
    }

    const dirX = dx / len;
    const dirY = dy / len;

    let bestDefender: PlayerEntity | null = null;
    let bestT = Number.POSITIVE_INFINITY;

    for (const def of defendingSquad) {
      if (def.role === 'POR' || def.isStunned(now)) {
        continue;
      }
      const rx = def.x - from.x;
      const ry = def.y - from.y;
      const proj = rx * dirX + ry * dirY;
      const t = proj / len;
      if (t < 0.08 || t > 0.94) {
        continue;
      }
      const perpDist = Math.abs(rx * -dirY + ry * dirX);
      const halfWidthAtT = 34 + t * 76;
      if (perpDist <= halfWidthAtT && t < bestT) {
        bestT = t;
        bestDefender = def;
      }
    }

    return bestDefender;
  }

  private getNearestTeammates(actor: PlayerEntity, count = 2): number[] {
    const squad = actor.team === 'player' ? this.bluePlayers : this.redPlayers;
    const candidates = squad
      .filter((p) => p !== actor && p.profile.romId !== undefined)
      .sort((a, b) => {
        // Priorizar jugadores de campo sobre el portero para combinaciones de ataque/defensa
        const aGk = a.role === 'POR' ? 1 : 0;
        const bGk = b.role === 'POR' ? 1 : 0;
        if (aGk !== bGk) return aGk - bGk;
        const da = Math.hypot(a.x - actor.x, a.y - actor.y);
        const db = Math.hypot(b.x - actor.x, b.y - actor.y);
        return da - db;
      });
    return candidates
      .slice(0, count)
      .map((p) => p.profile.romId!)
      .filter((id) => Number.isInteger(id));
  }

  private shouldPlayCutscene(category: 'shot' | 'save' | 'field' | 'block'): boolean {
    if (this.cutsceneMode === 'off') {
      return false;
    }
    if (this.cutsceneMode === 'shots_saves') {
      return category === 'shot' || category === 'save';
    }
    return true;
  }

  private async playTechCutscene(
    actor: PlayerEntity,
    tech: Hissatsu | undefined,
    opts: {
      readonly opponent?: PlayerEntity;
      readonly category: 'shot' | 'save' | 'field' | 'block';
      readonly branch?: CutsceneBranch;
      readonly subtitle?: string;
    },
  ): Promise<void> {
    if (!this.cutsceneOverlay || !tech || !this.shouldPlayCutscene(opts.category)) {
      return;
    }
    const animBaseId = tech.animBaseId ?? null;
    if (!animBaseId && tech.romId === undefined) {
      return;
    }

    const allyIds = this.getNearestTeammates(actor, 2);
    const allySquad = actor.team === 'player' ? this.bluePlayers : this.redPlayers;
    const allyFaceIds = allyIds
      .map((rid) => allySquad.find((p) => p.profile.romId === rid)?.profile.faceId)
      .filter((fid): fid is number => typeof fid === 'number');

    this.duelOverlay?.close();
    audioManager.setStadiumDucked(true);
    try {
      await this.cutsceneOverlay.play({
        animBaseId,
        hissatsuRomId: tech.romId,
        title: getHissatsuDisplayName(tech),
        subtitle: opts.subtitle,
        actorName: actor.playerName,
        actorRomId: actor.profile.romId,
        actorFaceId: actor.profile.faceId,
        actorIsGk: actor.role === 'POR',
        actorKit: actor.team === 'player' ? 'home' : 'away',
        allyRomIds: allyIds,
        allyFaceIds,
        opponentRomId: opts.opponent?.profile.romId,
        opponentKit: opts.opponent ? (opts.opponent.team === 'player' ? 'home' : 'away') : undefined,
        opponentAllyRomIds: opts.opponent ? this.getNearestTeammates(opts.opponent, 2) : undefined,
        elementLabel: tech.element,
        specialTag: tech.specialTag ?? null,
        branch: opts.branch ?? 'main',
        backgroundMode: this.cutsceneBgMode,
        playbackSpeed: this.cutsceneSpeedMode,
      });
    } finally {
      audioManager.setStadiumDucked(false);
    }
  }

  private async maybePlayHissatsuCutscene(
    shooter: PlayerEntity,
    choice: ShotChoice,
  ): Promise<void> {
    if (!choice.isHissatsu || !choice.hissatsu) {
      return;
    }
    await this.playTechCutscene(shooter, choice.hissatsu, { category: 'shot' });
  }

  private animateShotFlight(
    fromPos: Vec2,
    toPos: Vec2,
    choice: ShotChoice,
    onArrive: () => void,
  ): void {
    const dist = distanceBetween(fromPos, toPos);
    const isHissatsu = Boolean(choice.isHissatsu && choice.hissatsu);
    const isLong = Boolean(choice.hissatsu?.isLongShot);
    const isFire = choice.hissatsu?.element === 'FUEGO';
    const durationMs = clamp(Math.round(dist * (isHissatsu ? 0.56 : 0.48)), 280, 740);
    const trailColor = isFire ? 0xf97316 : isHissatsu ? 0x38bdf8 : 0xe2e8f0;
    const peakHeight = isLong ? 46 : isHissatsu ? 30 : 20;

    this.ball.setPosition(fromPos.x, fromPos.y);
    this.setBallHeight(0);
    this.shotTrailGraphics.clear();
    audioManager.playSfx('shot_kick');
    const state = { t: 0 };

    const cam = this.cameras.main;
    const halfViewW = cam.width / (2 * cam.zoom);
    const halfViewH = cam.height / (2 * cam.zoom);

    this.tweens.add({
      targets: state,
      t: 1,
      duration: durationMs,
      ease: 'Quad.easeOut',
      onUpdate: () => {
        if (this.isSceneShutdown) {
          return;
        }
        const x = Phaser.Math.Linear(fromPos.x, toPos.x, state.t);
        const y = Phaser.Math.Linear(fromPos.y, toPos.y, state.t);
        const arcH = Math.sin(state.t * Math.PI) * peakHeight;
        this.ball.setPosition(x, y);
        this.setBallHeight(arcH);
        this.ball.setDepth(28);
        this.ballGraphic.rotation += 0.42;

        // Estela ligera elevada siguiendo la altura visual del balón
        const tailT = Math.max(0, state.t - 0.18);
        const tailX = Phaser.Math.Linear(fromPos.x, toPos.x, tailT);
        const tailY = Phaser.Math.Linear(fromPos.y, toPos.y, tailT) - Math.sin(tailT * Math.PI) * peakHeight * 0.82;
        const ballVisualY = y - arcH * 0.82;
        this.shotTrailGraphics.clear();
        this.shotTrailGraphics.lineStyle(isHissatsu ? 12 : 6, trailColor, isHissatsu ? 0.45 : 0.3);
        this.shotTrailGraphics.beginPath();
        this.shotTrailGraphics.moveTo(tailX, tailY);
        this.shotTrailGraphics.lineTo(x, ballVisualY);
        this.shotTrailGraphics.strokePath();
        if (isHissatsu) {
          this.shotTrailGraphics.fillStyle(0xfef08a, 0.72);
          this.shotTrailGraphics.fillCircle(x, ballVisualY, 10);
        }

        const cx = clamp(x, halfViewW, Math.max(halfViewW, VERTICAL_PITCH.worldWidth - halfViewW));
        const cy = clamp(y, halfViewH, Math.max(halfViewH, VERTICAL_PITCH.worldHeight - halfViewH));
        cam.centerOn(
          Phaser.Math.Linear(cam.midPoint.x, cx, 0.28),
          Phaser.Math.Linear(cam.midPoint.y, cy, 0.28),
        );
      },
      onComplete: () => {
        this.setBallHeight(0);
        this.shotTrailGraphics.clear();
        if (!this.isSceneShutdown) {
          onArrive();
        }
      },
    });
  }

  private startPlayerShotDuel(
    shooter: PlayerEntity,
    keeper: PlayerEntity,
    longShotOnly = false,
  ): void {
    this.hitstopUntil = this.time.now + 70;
    audioManager.playSfx('duel_alert');
    this.spawnDustBurst(shooter.x, shooter.y, 4);
    this.cameras.main.shake(90, 0.003);
    this.pauseForDuel();
    this.setSelectedPlayer(shooter);

    const shooterPos: Vec2 = { x: shooter.x, y: shooter.y };
    const topGoalPos: Vec2 = { x: PITCH_CX, y: PITCH_TOP };
    const distanceToGoal = distanceBetween(shooterPos, topGoalPos);

    // Dibujar el cono azul de trayectoria/bloqueo sobre el césped
    this.drawShotBlockCone(shooterPos, topGoalPos);

    this.topHud?.showDuel(
      shooter.profile,
      keeper.profile,
      longShotOnly
        ? `¡Tiro Lejano (L)! ${shooter.playerName} apunta a portería desde lejos.`
        : `¡Duelo de Tiro! ${shooter.playerName} dispara contra ${keeper.playerName}.`,
      'TIRADOR',
      'PORTERO',
    );

    if (!this.duelOverlay) {
      this.shotConeGraphics.clear();
      this.isDuelActive = false;
      this.topHud?.hideDuel();
      return;
    }

    const playerPtDiscount = this.getTeamPtDiscount('player');
    const playerShotBonusNote = this.buildMenuBonusNote('player', 'offense');

    this.duelOverlay.openShotMenu(
      shooter.profile,
      keeper.profile,
      (shooterChoice) => {
        if (!shooterChoice) {
          this.shotConeGraphics.clear();
          this.duelOverlay?.close();
          this.topHud?.hideDuel();
          this.isDuelActive = false;
          return;
        }

        const runShotSequence = async (): Promise<void> => {
          this.matchStats['player'].shotsTotal += 1;
          // 1. Cinemática 3D real si la técnica tiene carpeta en /assets/ie2/cutscenes/<animBaseId>/
          await this.maybePlayHissatsuCutscene(shooter, shooterChoice);
          if (this.isSceneShutdown) {
            return;
          }

          this.duelOverlay?.close();
          const rivalBlocker = this.findDefenderInShotCone(
            shooterPos,
            topGoalPos,
            this.redPlayers,
            this.time.now,
          );

          const proceedToKeeper = (fromFlight: Vec2, options: ShotDuelOptions = {}): void => {
            this.animateShotFlight(fromFlight, topGoalPos, shooterChoice, () => {
              const keeperChoice = chooseKeeperAction(
                keeper.profile,
                shooterChoice.isHissatsu,
                Math.random,
                this.getTeamPtDiscount('rival'),
              );
              this.completeShotDuel(
                shooter,
                keeper,
                shooterChoice,
                keeperChoice,
                distanceToGoal,
                true,
                options,
              );
            });
          };

          if (rivalBlocker && this.duelOverlay) {
            const blockerPos: Vec2 = { x: rivalBlocker.x, y: rivalBlocker.y };
            this.animateShotFlight(shooterPos, blockerPos, shooterChoice, () => {
              const shotElement =
                shooterChoice.isHissatsu && shooterChoice.hissatsu
                  ? shooterChoice.hissatsu.element
                  : shooter.profile.element;
              const shooterBuff = this.getTeamPowerBuff('player', 'offense');
              const incomingPower = Math.round(
                calculateShotPower(
                  shooter.profile,
                  keeper.profile.element,
                  distanceToGoal,
                  shooterChoice.isHissatsu ? shooterChoice.hissatsu : undefined,
                ) * shooterBuff.mult,
              );
              const rivalPtDiscount = this.getTeamPtDiscount('rival');
              const rivalBlockBuff = this.getTeamPowerBuff('rival', 'defense');
              const aiBlockChoice = chooseAiShotBlockAction(
                rivalBlocker.profile,
                shooterChoice.isHissatsu,
                Math.random,
                rivalPtDiscount,
              );
              const finishAiBlock = async (): Promise<void> => {
                if (aiBlockChoice.isHissatsu && aiBlockChoice.hissatsu) {
                  await this.playTechCutscene(rivalBlocker, aiBlockChoice.hissatsu, {
                    opponent: shooter,
                    category: 'block',
                  });
                }
                if (this.isSceneShutdown) return;

                const blockResult = resolveShotBlock(
                  rivalBlocker.profile,
                  shotElement,
                  incomingPower,
                  aiBlockChoice,
                  Math.random,
                  {
                    blockerPowerMult: rivalBlockBuff.mult,
                    blockerPtDiscount: rivalPtDiscount,
                  },
                );
                applyShotBlockResourceCosts(rivalBlocker.profile, blockResult);
                if (blockResult.blockerChoice.isHissatsu) {
                  this.matchStats['rival'].hissatsuUsed += 1;
                }
                if (blockResult.blockedCompletely) {
                  this.matchStats['rival'].duelsWon += 1;
                  if (shooterChoice.isHissatsu && shooterChoice.hissatsu) {
                    this.matchStats['player'].hissatsuUsed += 1;
                  }
                }

                audioManager.triggerCrowdSurge('block');
                this.topHud?.setStatus(blockResult.summaryText);
                this.triggerPitchFeedback('block');
                this.duelOverlay?.showShotBlockResult(
                  rivalBlocker.profile,
                  shooter.profile,
                  blockResult,
                  SHOT_BLOCK_RESULT_DISPLAY_MS,
                  () => {
                    if (blockResult.blockedCompletely) {
                      shooter.profile.stats.pe = Math.max(0, shooter.profile.stats.pe - 10);
                      if (shooterChoice.isHissatsu && shooterChoice.hissatsu) {
                        const effCost = getEffectivePtCost(shooterChoice.hissatsu, playerPtDiscount);
                        shooter.profile.stats.pt = Math.max(
                          0,
                          shooter.profile.stats.pt - effCost,
                        );
                        const usage = this.recordPlayerHissatsuUse(shooter, shooterChoice.hissatsu);
                        if (usage.evolved) {
                          this.topHud?.showEvolutionNotice(usage);
                        }
                      }
                      this.resetPassCombo();
                      this.shotConeGraphics.clear();
                      this.topHud?.hideDuel();
                      const resumeNow = this.time.now;
                      shooter.applyStun(resumeNow, LOSER_STUN_MS);
                      rivalBlocker.grantImmunity(resumeNow, WINNER_IMMUNITY_MS);
                      this.assignBallCarrier(rivalBlocker, resumeNow);
                      this.isDuelActive = false;
                      return;
                    }
                    proceedToKeeper(blockerPos, {
                      powerReduction: blockResult.powerReduction,
                      blockerShortName: rivalBlocker.shortName,
                      isLongShot: Boolean(shooterChoice.hissatsu?.isLongShot),
                    });
                  },
                );
              };
              void finishAiBlock();
            });
            return;
          }

          proceedToKeeper(shooterPos, { isLongShot: Boolean(shooterChoice.hissatsu?.isLongShot) });
        };

        void runShotSequence();
      },
      {
        longShotOnly,
        ptDiscount: playerPtDiscount,
        bonusNote: playerShotBonusNote,
        onTimeout: () => {
          if (longShotOnly) {
            this.shotConeGraphics.clear();
            this.duelOverlay?.close();
            this.topHud?.hideDuel();
            this.topHud?.setStatus('⏱ Tiempo agotado (20s): tiro lejano cancelado.');
            this.isDuelActive = false;
            return;
          }
          // En duelo de tiro normal, si expira el temporizador se ejecuta un tiro normal automático
          this.matchStats['player'].shotsTotal += 1;
          this.topHud?.setStatus('⏱ Tiempo agotado (20s): disparo normal automático.');
          this.duelOverlay?.close();
          this.animateShotFlight(shooterPos, topGoalPos, { isHissatsu: false }, () => {
            const keeperChoice = chooseKeeperAction(
              keeper.profile,
              false,
              Math.random,
              this.getTeamPtDiscount('rival'),
            );
            this.completeShotDuel(
              shooter,
              keeper,
              { isHissatsu: false },
              keeperChoice,
              distanceToGoal,
              true,
              {},
            );
          });
        },
      },
    );
  }

  private startRivalShotDuel(
    shooter: PlayerEntity,
    keeper: PlayerEntity,
    forcedHissatsu?: ShotChoice['hissatsu'],
  ): void {
    this.hitstopUntil = this.time.now + 70;
    audioManager.playSfx('duel_alert');
    this.spawnDustBurst(shooter.x, shooter.y, 4);
    this.cameras.main.shake(90, 0.003);
    this.pauseForDuel();

    const shooterPos: Vec2 = { x: shooter.x, y: shooter.y };
    const bottomGoalPos: Vec2 = { x: PITCH_CX, y: PITCH_BOTTOM };
    const distanceToGoal = distanceBetween(shooterPos, bottomGoalPos);

    const rivalPtDiscount = this.getTeamPtDiscount('rival');
    const rivalShotTechs = shooter.profile.hissatsu.filter(
      (h) => h.type === 'TIRO' && shooter.profile.stats.pt >= getEffectivePtCost(h, rivalPtDiscount),
    );
    const strongestShot =
      forcedHissatsu ??
      (rivalShotTechs.length > 0
        ? rivalShotTechs.reduce((best, cur) => (cur.basePower > best.basePower ? cur : best))
        : undefined);

    const shooterChoice: ShotChoice =
      forcedHissatsu
        ? { isHissatsu: true, hissatsu: forcedHissatsu }
        : strongestShot && Math.random() < 0.68
          ? { isHissatsu: true, hissatsu: strongestShot }
          : { isHissatsu: false };

    const shotLabel =
      shooterChoice.isHissatsu && shooterChoice.hissatsu
        ? getHissatsuDisplayName(shooterChoice.hissatsu)
        : 'Tiro Normal';

    // Dibujar cono azul desde el tirador rival hasta nuestra portería
    this.drawShotBlockCone(shooterPos, bottomGoalPos);

    const openManualKeeper = (fromFlight: Vec2, options: ShotDuelOptions = {}): void => {
      this.animateShotFlight(fromFlight, bottomGoalPos, shooterChoice, () => {
        this.topHud?.showDuel(
          keeper.profile,
          shooter.profile,
          `¡Tiro rival! ${shooter.playerName} dispara (${shotLabel}). ¡Elige la parada de ${keeper.shortName}!`,
          'PORTERO',
          'TIRADOR',
        );

        if (!this.duelOverlay) {
          const fallbackKeeperChoice = chooseKeeperAction(keeper.profile, shooterChoice.isHissatsu);
          this.completeShotDuel(
            shooter,
            keeper,
            shooterChoice,
            fallbackKeeperChoice,
            distanceToGoal,
            false,
            options,
          );
          return;
        }

        // Control manual total del portero del jugador (con temporizador anti-AFK de 20s -> gol directo)
        const playerPtDiscount = this.getTeamPtDiscount('player');
        this.duelOverlay.openKeeperMenu(
          keeper.profile,
          shooter.profile,
          shooterChoice,
          (keeperChoice) => {
            this.completeShotDuel(
              shooter,
              keeper,
              shooterChoice,
              keeperChoice,
              distanceToGoal,
              false,
              options,
            );
          },
          {
            ptDiscount: playerPtDiscount,
            bonusNote: this.buildMenuBonusNote('player', 'defense'),
            onTimeout: () => {
              this.resolveKeeperAfkGoal(shooter, keeper, shooterChoice);
            },
          },
        );
      });
    };

    const runRivalShot = async (): Promise<void> => {
      this.matchStats['rival'].shotsTotal += 1;
      await this.maybePlayHissatsuCutscene(shooter, shooterChoice);
      if (this.isSceneShutdown) {
        return;
      }

      const blueBlocker = this.findDefenderInShotCone(
        shooterPos,
        bottomGoalPos,
        this.bluePlayers,
        this.time.now,
      );

      if (blueBlocker && this.duelOverlay) {
        const blockerPos: Vec2 = { x: blueBlocker.x, y: blueBlocker.y };
        this.animateShotFlight(shooterPos, blockerPos, shooterChoice, () => {
          this.topHud?.showDuel(
            blueBlocker.profile,
            shooter.profile,
            `¡Cono de bloqueo! ${blueBlocker.playerName} puede interceptar el tiro de ${shooter.shortName}.`,
            'BLOQUEO',
            'TIRADOR',
          );

          const playerPtDiscount = this.getTeamPtDiscount('player');
          this.duelOverlay?.openShotBlockMenu(
            blueBlocker.profile,
            shooter.profile,
            shooterChoice,
            (blockChoice) => {
              if (!blockChoice) {
                openManualKeeper(blockerPos);
                return;
              }

              const finishBlueBlock = async (): Promise<void> => {
                if (blockChoice.isHissatsu && blockChoice.hissatsu) {
                  await this.playTechCutscene(blueBlocker, blockChoice.hissatsu, {
                    opponent: shooter,
                    category: 'block',
                  });
                }
                if (this.isSceneShutdown) return;

                const shotElement =
                  shooterChoice.isHissatsu && shooterChoice.hissatsu
                    ? shooterChoice.hissatsu.element
                    : shooter.profile.element;
                const rivalShotBuff = this.getTeamPowerBuff('rival', 'offense');
                const incomingPower = Math.round(
                  calculateShotPower(
                    shooter.profile,
                    keeper.profile.element,
                    distanceToGoal,
                    shooterChoice.isHissatsu ? shooterChoice.hissatsu : undefined,
                  ) * rivalShotBuff.mult,
                );
                const blueBlockBuff = this.getTeamPowerBuff('player', 'defense');
                const blockResult = resolveShotBlock(
                  blueBlocker.profile,
                  shotElement,
                  incomingPower,
                  blockChoice,
                  Math.random,
                  {
                    blockerPowerMult: blueBlockBuff.mult,
                    blockerPtDiscount: playerPtDiscount,
                  },
                );
                applyShotBlockResourceCosts(blueBlocker.profile, blockResult);
                if (blockResult.blockerChoice.isHissatsu) {
                  this.matchStats['player'].hissatsuUsed += 1;
                }
                if (blockResult.blockedCompletely) {
                  this.matchStats['player'].duelsWon += 1;
                  if (shooterChoice.isHissatsu && shooterChoice.hissatsu) {
                    this.matchStats['rival'].hissatsuUsed += 1;
                  }
                }

                const usageResults: HissatsuUseResult[] = [];
                if (blockChoice.isHissatsu && blockChoice.hissatsu) {
                  const usage = this.recordPlayerHissatsuUse(blueBlocker, blockChoice.hissatsu);
                  usageResults.push(usage);
                  if (usage.evolved) {
                    this.topHud?.showEvolutionNotice(usage);
                  }
                }

                audioManager.triggerCrowdSurge('block');
                this.topHud?.updateDuelStats(blueBlocker.profile, shooter.profile, 'BLOQUEO', 'TIRADOR');
                this.topHud?.setStatus(blockResult.summaryText);
                this.triggerPitchFeedback('block');

                this.duelOverlay?.showShotBlockResult(
                  blueBlocker.profile,
                  shooter.profile,
                  blockResult,
                  SHOT_BLOCK_RESULT_DISPLAY_MS,
                  () => {
                    if (blockResult.blockedCompletely) {
                      this.resetPassCombo();
                      this.shotConeGraphics.clear();
                      this.topHud?.hideDuel();
                      const resumeNow = this.time.now;
                      shooter.clearManualPath();
                      shooter.applyStun(resumeNow, LOSER_STUN_MS);
                      blueBlocker.grantImmunity(resumeNow, WINNER_IMMUNITY_MS);
                      this.assignBallCarrier(blueBlocker, resumeNow);
                      this.isDuelActive = false;
                      return;
                    }
                    openManualKeeper(blockerPos, {
                      powerReduction: blockResult.powerReduction,
                      blockerShortName: blueBlocker.shortName,
                    });
                  },
                  usageResults,
                );
              };
              void finishBlueBlock();
            },
            {
              ptDiscount: playerPtDiscount,
              bonusNote: this.buildMenuBonusNote('player', 'defense'),
              onTimeout: () => {
                // Anti-AFK en bloqueo [B]: el tiro pasa sin bloqueo
                this.topHud?.setStatus('⏱ Tiempo agotado en bloqueo: el disparo pasa directo al portero.');
                openManualKeeper(blockerPos);
              },
            },
          );
        });
        return;
      }

      openManualKeeper(shooterPos, { isLongShot: Boolean(shooterChoice.hissatsu?.isLongShot) });
    };

    void runRivalShot();
  }

  private resolveKeeperAfkGoal(
    shooter: PlayerEntity,
    keeper: PlayerEntity,
    shooterChoice: ShotChoice,
  ): void {
    // Anti-AFK en portería: el portero no eligió en 20s -> gol directo sin gastar PT del portero
    const shooterTech = shooterChoice.isHissatsu ? shooterChoice.hissatsu : undefined;
    shooter.profile.stats.pe = Math.max(0, shooter.profile.stats.pe - (shooterTech ? 10 : 6));
    if (shooterTech) {
      const effCost = getEffectivePtCost(shooterTech, this.getTeamPtDiscount(shooter.team));
      shooter.profile.stats.pt = Math.max(0, shooter.profile.stats.pt - effCost);
      this.matchStats[shooter.team].hissatsuUsed += 1;
    }
    this.matchStats[shooter.team].shotsOnTarget += 1;
    this.matchStats[shooter.team].duelsWon += 1;

    this.resetPassCombo();
    this.awayScore += 1;
    this.topHud?.setScore(this.homeScore, this.awayScore);
    this.topHud?.setStatus(
      `⏱ ¡Tiempo agotado en portería! ${keeper.shortName} no reaccionó y ${shooter.playerName} marca gol directo.`,
    );
    audioManager.triggerCrowdSurge('goal');
    this.triggerPitchFeedback('goal');
    this.duelOverlay?.close();

    const celebrateAfkGoal = async (): Promise<void> => {
      this.triggerGoalNetRipple('bottom');
      this.ball.setPosition(PITCH_CX, PITCH_BOTTOM + VERTICAL_PITCH.goalDepth * 0.55);
      this.orientTeammatesToScorer(shooter);
      await new Promise<void>((res) => window.setTimeout(res, 380));
      if (this.isSceneShutdown) return;

      this.shotConeGraphics.clear();
      this.topHud?.hideDuel();

      const onGoalDone = (): void => {
        const resumeNow = this.time.now;
        this.resetForKickoff(resumeNow, 'player');
        this.openDeadBallPause('kickoff_goal', 'player');
        this.topHud?.setSelectedPlayer(this.selectedPlayer.profile);
      };

      if (this.duelOverlay) {
        this.duelOverlay.showGoalCelebration(
          {
            scorer: shooter.profile,
            homeTeamName: this.activeMatchSetup?.homeTeamName ?? 'RAIMON',
            awayTeamName: this.activeMatchSetup?.awayTeamName ?? 'RIVAL',
            homeScore: this.homeScore,
            awayScore: this.awayScore,
            isHomeGoal: false,
            shotTechName: shooterTech ? getHissatsuDisplayName(shooterTech) : undefined,
          },
          GOAL_CELEBRATION_DISPLAY_MS,
          onGoalDone,
        );
      } else {
        onGoalDone();
      }
    };

    void celebrateAfkGoal();
  }

  private buildShotDuelOptions(
    shooter: PlayerEntity,
    keeper: PlayerEntity,
    baseOptions: ShotDuelOptions,
  ): ShotDuelOptions {
    const shooterBuff = this.getTeamPowerBuff(shooter.team, 'offense');
    const keeperBuff = this.getTeamPowerBuff(keeper.team, 'defense');
    return {
      ...baseOptions,
      shooterPowerMult: shooterBuff.mult,
      keeperPowerMult: keeperBuff.mult,
      shooterPtDiscount: this.getTeamPtDiscount(shooter.team),
      keeperPtDiscount: this.getTeamPtDiscount(keeper.team),
      shooterBonusTag: shooterBuff.tag,
      keeperBonusTag: keeperBuff.tag,
    };
  }

  private completeShotDuel(
    shooter: PlayerEntity,
    keeper: PlayerEntity,
    shooterChoice: ShotChoice,
    keeperChoice: ShotChoice,
    distanceToGoal: number,
    isPlayerShooting: boolean,
    options: ShotDuelOptions = {},
  ): void {
    // Resolver primero el resultado del tiro vs parada para elegir rama `main` (parada) o `fail` (ruptura/gol)
    const enrichedOptions = this.buildShotDuelOptions(shooter, keeper, options);
    const result = resolveShotDuel(
      shooter.profile,
      keeper.profile,
      shooterChoice,
      keeperChoice,
      distanceToGoal,
      Math.random,
      enrichedOptions,
    );
    // Consumir/reiniciar el bonus de combo de pases al efectuar el disparo
    this.resetPassCombo();

    const runKeeperAndResolve = async (): Promise<void> => {
      // Si el portero DETIENE el tiro con supertécnica, reproducimos su animación de parada exitosa aquí.
      // Si es GOL y el portero usó supertécnica, reproduciremos su rama `fail` (ruptura) justo antes del cartel ¡GOOOOL!
      if (!result.isGoal && keeperChoice.isHissatsu && keeperChoice.hissatsu) {
        await this.playTechCutscene(keeper, keeperChoice.hissatsu, {
          opponent: shooter,
          category: 'save',
          branch: 'main',
        });
      }
      if (this.isSceneShutdown) return;

      this.resolveAndShowShotDuel(
        shooter,
        keeper,
        shooterChoice,
        keeperChoice,
        distanceToGoal,
        isPlayerShooting,
        enrichedOptions,
        result,
      );
    };
    void runKeeperAndResolve();
  }

  private resolveAndShowShotDuel(
    shooter: PlayerEntity,
    keeper: PlayerEntity,
    shooterChoice: ShotChoice,
    keeperChoice: ShotChoice,
    distanceToGoal: number,
    isPlayerShooting: boolean,
    options: ShotDuelOptions = {},
    precomputedResult?: ShotDuelResult,
  ): void {
    const result =
      precomputedResult ??
      resolveShotDuel(
        shooter.profile,
        keeper.profile,
        shooterChoice,
        keeperChoice,
        distanceToGoal,
        Math.random,
        options,
      );

    applyShotDuelResourceCosts(shooter.profile, keeper.profile, result);

    // Estadísticas de tiro a puerta, supertécnicas usadas y duelo ganado
    this.matchStats[shooter.team].shotsOnTarget += 1;
    if (shooterChoice.isHissatsu && shooterChoice.hissatsu) {
      this.matchStats[shooter.team].hissatsuUsed += 1;
    }
    if (keeperChoice.isHissatsu && keeperChoice.hissatsu) {
      this.matchStats[keeper.team].hissatsuUsed += 1;
    }
    this.matchStats[result.isGoal ? shooter.team : keeper.team].duelsWon += 1;

    // Registrar usos reales de supertécnicas de tiro / parada del equipo del jugador
    const usageResults: HissatsuUseResult[] = [];
    if (shooter.team === 'player' && shooterChoice.isHissatsu && shooterChoice.hissatsu) {
      usageResults.push(this.recordPlayerHissatsuUse(shooter, shooterChoice.hissatsu));
    }
    if (keeper.team === 'player' && keeperChoice.isHissatsu && keeperChoice.hissatsu) {
      usageResults.push(this.recordPlayerHissatsuUse(keeper, keeperChoice.hissatsu));
    }
    for (const usage of usageResults) {
      if (usage.evolved) {
        this.topHud?.showEvolutionNotice(usage);
      }
    }

    if (isPlayerShooting) {
      this.topHud?.updateDuelStats(shooter.profile, keeper.profile, 'TIRADOR', 'PORTERO');
    } else {
      this.topHud?.updateDuelStats(keeper.profile, shooter.profile, 'PORTERO', 'TIRADOR');
    }
    this.topHud?.setStatus(result.summaryText);
    this.topHud?.setSelectedPlayer(this.selectedPlayer.profile);

    if (result.isGoal) {
      if (isPlayerShooting) {
        this.homeScore += 1;
      } else {
        this.awayScore += 1;
      }
      this.topHud?.setScore(this.homeScore, this.awayScore);
      audioManager.triggerCrowdSurge('goal');
      this.triggerPitchFeedback('goal');
    } else {
      audioManager.triggerCrowdSurge('save');
      if (keeperChoice.isHissatsu) {
        this.triggerPitchFeedback('duel');
      }
    }

    const userWon = isPlayerShooting ? result.isGoal : !result.isGoal;

    const resumeAfterGoalOrSave = (): void => {
      const resumeNow = this.time.now;
      this.shotConeGraphics.clear();
      this.topHud?.hideDuel();

      if (result.isGoal) {
        // Balón parado tras CADA gol (a favor o en contra): permite cambios y formación antes de reanudar
        const kickoffTeam: TeamId = isPlayerShooting ? 'rival' : 'player';
        this.resetForKickoff(resumeNow, kickoffTeam);
        this.openDeadBallPause('kickoff_goal', kickoffTeam);
      } else {
        this.deadBallPhase = 'none';
        this.syncBenchButtonLock();
        this.isDuelActive = false;
        // El portero atrapa el balón y lo pasará automáticamente a los 300ms
        shooter.clearManualPath();
        shooter.applyStun(resumeNow, LOSER_STUN_MS);
        keeper.grantImmunity(resumeNow, WINNER_IMMUNITY_MS);
        this.assignBallCarrier(keeper, resumeNow);
        this.ball.setPosition(keeper.x, keeper.y);
      }
      this.topHud?.setSelectedPlayer(this.selectedPlayer.profile);
    };

    const finalize = (): void => {
      if (result.isGoal && this.duelOverlay) {
        const playKeeperBreakThenCelebrate = async (): Promise<void> => {
          // Si el tiro supera la supertécnica del portero, reproducir la rama `fail` (ruptura) justo antes de ¡GOOOOL!
          if (keeperChoice.isHissatsu && keeperChoice.hissatsu) {
            await this.playTechCutscene(keeper, keeperChoice.hissatsu, {
              opponent: shooter,
              category: 'save',
              branch: 'fail',
              subtitle: '¡RUPTURA!',
            });
          }
          if (this.isSceneShutdown || !this.duelOverlay) {
            return;
          }
          // Celebración sobre el césped: balón entra en la red + ondulación visible + compañeros mirando al goleador
          const goalSide = isPlayerShooting ? 'top' : 'bottom';
          this.triggerGoalNetRipple(goalSide);
          this.ball.setPosition(
            PITCH_CX,
            isPlayerShooting ? PITCH_TOP - VERTICAL_PITCH.goalDepth * 0.55 : PITCH_BOTTOM + VERTICAL_PITCH.goalDepth * 0.55,
          );
          this.orientTeammatesToScorer(shooter);
          await new Promise<void>((res) => window.setTimeout(res, 380));
          if (this.isSceneShutdown || !this.duelOverlay) {
            return;
          }

          this.shotConeGraphics.clear();
          this.topHud?.hideDuel();
          this.duelOverlay.showGoalCelebration(
            {
              scorer: shooter.profile,
              homeTeamName: this.activeMatchSetup?.homeTeamName ?? 'RAIMON',
              awayTeamName: this.activeMatchSetup?.awayTeamName ?? 'RIVAL',
              homeScore: this.homeScore,
              awayScore: this.awayScore,
              isHomeGoal: isPlayerShooting,
              shotTechName:
                shooterChoice.isHissatsu && shooterChoice.hissatsu
                  ? getHissatsuDisplayName(shooterChoice.hissatsu)
                  : undefined,
            },
            GOAL_CELEBRATION_DISPLAY_MS,
            resumeAfterGoalOrSave,
          );
        };
        void playKeeperBreakThenCelebrate();
        return;
      }
      resumeAfterGoalOrSave();
    };

    if (this.duelOverlay) {
      this.duelOverlay.showShotResult(
        shooter.profile,
        keeper.profile,
        result,
        userWon,
        result.isGoal ? 1300 : DUEL_RESULT_DISPLAY_MS,
        finalize,
        usageResults,
      );
    } else {
      finalize();
    }
  }

  private canOpenDeadBallBench(): boolean {
    return this.deadBallPhase !== 'none';
  }

  private syncBenchButtonLock(): void {
    this.topHud?.setBenchAvailability(this.canOpenDeadBallBench());
  }

  private getMatchStatsSnapshot(): MatchStatsSnapshot {
    const homeSec = this.matchStats.player.possessionSec;
    const awaySec = this.matchStats.rival.possessionSec;
    const totalSec = homeSec + awaySec;
    const homePossessionPct = totalSec > 0.05 ? Math.round((homeSec / totalSec) * 100) : 50;
    const awayPossessionPct = 100 - homePossessionPct;
    return {
      home: { ...this.matchStats.player },
      away: { ...this.matchStats.rival },
      homePossessionPct,
      awayPossessionPct,
    };
  }

  private openDeadBallPause(
    phase: 'kickoff_start' | 'kickoff_goal' | 'extra_time_kickoff',
    kickoffTeam: TeamId,
  ): void {
    this.deadBallPhase = phase;
    this.deadBallKickoffTeam = kickoffTeam;
    this.syncBenchButtonLock();

    if (!this.duelOverlay) {
      this.deadBallPhase = 'none';
      this.syncBenchButtonLock();
      this.isDuelActive = false;
      return;
    }

    this.pauseForDuel();

    const homeName = this.activeMatchSetup?.homeTeamName ?? 'TU EQUIPO';
    const awayName = this.activeMatchSetup?.awayTeamName ?? 'RIVAL';
    const kickerLabel = kickoffTeam === 'player' ? homeName : awayName;

    let badge: string;
    let subtitle: string;
    let playLabel: string;

    if (phase === 'kickoff_start') {
      badge = '⚽ SAQUE INICIAL';
      subtitle = `Formación ${this.activeMatchSetup?.formationName ?? '4-4-2'} · Haz cambios o recoloca tu once antes del pitido`;
      playLabel = '▶ Empezar';
    } else if (phase === 'extra_time_kickoff') {
      badge = '⚡ PRÓRROGA (1 MIN)';
      subtitle = `Saca ${kickerLabel} · Aprovecha para meter piernas frescas o ajustar formación`;
      playLabel = '▶ Empezar prórroga';
    } else {
      badge = '⚽ SAQUE TRAS GOL';
      subtitle = `Balón parado · Saca ${kickerLabel} (${this.homeScore} - ${this.awayScore})`;
      playLabel = '▶ Continuar';
    }

    this.topHud?.setStatus(`${badge} · ${subtitle}`);
    this.duelOverlay.showDeadBallBar(
      {
        badge,
        subtitle,
        playLabel,
        benchLabel: '🔄 Cambios / Formación',
      },
      () => {
        this.openBenchOverlay(phase);
      },
      () => {
        this.deadBallPhase = 'none';
        this.syncBenchButtonLock();
        this.isDuelActive = false;
        this.topHud?.setStatus(
          'Clic izq.+arrastrar: ruta · Clic césped: pase · Clic der.+arrastrar: cámara libre fija.',
        );
        this.syncLongShotHudState();
      },
    );
  }

  private openBenchOverlay(
    origin: 'kickoff_start' | 'kickoff_goal' | 'halftime' | 'extra_time_kickoff',
  ): void {
    if (!this.duelOverlay || !this.activeMatchSetup) {
      return;
    }
    this.pauseForDuel();

    const title =
      origin === 'halftime'
        ? 'Cambios y Formación — Descanso'
        : origin === 'kickoff_start'
          ? 'Alineación y Formación — Saque inicial'
          : origin === 'extra_time_kickoff'
            ? 'Cambios y Formación — Prórroga'
            : 'Cambios y Formación — Saque tras gol';
    const resumeLabel =
      origin === 'halftime'
        ? '▶ Empezar 2.ª parte'
        : '← Volver al saque';

    const playableFormations = (this.romDb?.formations ?? []).filter((f) => !f.isMinigame);

    this.duelOverlay.openBenchModal(
      () => this.bluePlayers.map((p) => p.profile),
      () => this.blueBench.map((b) => b.profile),
      {
        title,
        subtitle: `${this.activeMatchSetup.homeTeamName} · ${this.activeMatchSetup.formationName} · 11 titulares + ${this.blueBench.length} suplentes`,
        resumeLabel,
        onReturnToMenu: this.onReturnToMenuCallback ?? undefined,
        durationMode: this.matchDurationMode,
        onDurationModeChange: (nextMode) => {
          this.matchDurationMode = nextMode;
          saveMatchDurationMode(nextMode);
          const nextCap = getHalfDurationSeconds(nextMode);
          if (!this.isExtraTime && this.remainingSeconds > nextCap) {
            this.remainingSeconds = nextCap;
            this.lastDisplayedSecond = nextCap;
            this.topHud?.setTime(nextCap);
          }
        },
        formations: playableFormations,
        currentFormationRomId: this.activeFormationRomId,
        onFormationChange: (formationRomId) => {
          this.applyBlueFormationChange(formationRomId);
        },
        onSwapStarters: (idxA, idxB) => {
          this.swapBlueStarterSlots(idxA, idxB);
        },
      },
      (starterIdx, benchIdx) => {
        this.performBlueSubstitution(starterIdx, benchIdx);
      },
      () => {
        if (origin === 'halftime') {
          this.startSecondHalf();
        } else {
          this.openDeadBallPause(origin, this.deadBallKickoffTeam);
        }
      },
    );
  }

  private applyBlueFormationChange(formationRomId: number): void {
    if (!this.romDb || !this.activeMatchSetup) {
      return;
    }
    const formation = this.romDb.formationsByRomId.get(formationRomId);
    if (!formation || formation.positions.length < 11) {
      return;
    }

    this.activeFormationRomId = formation.romId;
    this.activeMatchSetup.formationRomId = formation.romId;
    this.activeMatchSetup.formationName = formation.name;

    let kickoffForwardIdx = -1;
    let bestForwardScore = Number.POSITIVE_INFINITY;
    for (let i = 0; i < formation.positions.length; i++) {
      if (formation.positions[i].role === 'DEL') {
        const score = Math.abs(formation.positions[i].x - 0.5) + Math.abs(formation.positions[i].y - 0.5);
        if (score < bestForwardScore) {
          bestForwardScore = score;
          kickoffForwardIdx = i;
        }
      }
    }

    for (let i = 0; i < Math.min(this.bluePlayers.length, formation.positions.length); i++) {
      const entity = this.bluePlayers[i];
      const slot = formation.positions[i];
      const coords = mapFormationSlotToPitch(slot, 'blue', i === kickoffForwardIdx);
      entity.homeX = coords.homeX;
      entity.homeY = coords.homeY;
      entity.role = slot.role;
      entity.profile = { ...entity.profile, role: slot.role };

      const prevBp = this.activeMatchSetup.blueSquad[i];
      if (prevBp) {
        this.activeMatchSetup.blueSquad[i] = {
          ...prevBp,
          profile: entity.profile,
          homeX: coords.homeX,
          homeY: coords.homeY,
          spawnX: coords.spawnX,
          spawnY: coords.spawnY,
        };
      }
    }

    this.blueKeeper = this.bluePlayers.find((p) => p.role === 'POR') ?? this.bluePlayers[0];
    this.resetForKickoff(this.time.now, this.deadBallKickoffTeam);
    this.topHud?.setPresetState(
      this.activeMatchSetup.presetId,
      `11v11 ${formation.name} · ${this.blueBench.length} suplentes`,
      this.activeMatchSetup.usedRomData,
    );
    this.topHud?.setSelectedPlayer(this.selectedPlayer.profile);
  }

  private swapBlueStarterSlots(indexA: number, indexB: number): void {
    if (
      indexA === indexB ||
      !this.activeMatchSetup ||
      indexA < 0 ||
      indexB < 0 ||
      indexA >= this.bluePlayers.length ||
      indexB >= this.bluePlayers.length
    ) {
      return;
    }

    const entA = this.bluePlayers[indexA];
    const entB = this.bluePlayers[indexB];
    const bpA = this.activeMatchSetup.blueSquad[indexA];
    const bpB = this.activeMatchSetup.blueSquad[indexB];
    if (!entA || !entB || !bpA || !bpB) {
      return;
    }

    // Intercambiar slots manteniendo las coordenadas/roles de cada puesto de la formación
    const roleA = entA.role;
    const roleB = entB.role;
    const homeAX = entA.homeX;
    const homeAY = entA.homeY;
    const homeBX = entB.homeX;
    const homeBY = entB.homeY;

    entA.homeX = homeBX;
    entA.homeY = homeBY;
    entA.role = roleB;
    entA.profile = { ...entA.profile, role: roleB };

    entB.homeX = homeAX;
    entB.homeY = homeAY;
    entB.role = roleA;
    entB.profile = { ...entB.profile, role: roleA };

    this.bluePlayers[indexA] = entB;
    this.bluePlayers[indexB] = entA;
    this.activeMatchSetup.blueSquad[indexA] = {
      ...bpB,
      profile: entB.profile,
      homeX: bpA.homeX,
      homeY: bpA.homeY,
      spawnX: bpA.spawnX,
      spawnY: bpA.spawnY,
    };
    this.activeMatchSetup.blueSquad[indexB] = {
      ...bpA,
      profile: entA.profile,
      homeX: bpB.homeX,
      homeY: bpB.homeY,
      spawnX: bpB.spawnX,
      spawnY: bpB.spawnY,
    };
    this.allPlayers = [...this.bluePlayers, ...this.redPlayers];
    this.blueKeeper = this.bluePlayers.find((p) => p.role === 'POR') ?? this.bluePlayers[0];
    this.resetForKickoff(this.time.now, this.deadBallKickoffTeam);
    this.topHud?.setSelectedPlayer(this.selectedPlayer.profile);
  }

  private performBlueSubstitution(starterIndex: number, benchIndex: number): void {
    const outEntity = this.bluePlayers[starterIndex];
    const inBlueprint = this.blueBench[benchIndex];
    if (!outEntity || !inBlueprint || !this.activeMatchSetup) {
      return;
    }

    const slotBlueprint = this.activeMatchSetup.blueSquad[starterIndex];
    const slotRole = outEntity.role;
    const assignedProfile =
      inBlueprint.profile.role === slotRole
        ? inBlueprint.profile
        : { ...inBlueprint.profile, role: slotRole };

    const newBlueprint: PvpPlayerBlueprint = {
      ...inBlueprint,
      profile: assignedProfile,
      homeX: outEntity.homeX,
      homeY: outEntity.homeY,
      spawnX: slotBlueprint?.spawnX ?? outEntity.homeX,
      spawnY: slotBlueprint?.spawnY ?? outEntity.homeY,
    };

    const swappedOutBlueprint: PvpPlayerBlueprint = {
      profile: outEntity.profile,
      romId: outEntity.profile.romId,
      faceId: outEntity.profile.faceId,
      faceUrl: outEntity.profile.faceUrl,
      homeX: 0,
      homeY: 0,
      spawnX: 0,
      spawnY: 0,
    };

    const newEntity = new PlayerEntity(this, outEntity.x, outEntity.y, {
      profile: assignedProfile,
      team: 'player',
      homeX: outEntity.homeX,
      homeY: outEntity.homeY,
      spriteKey: this.getSpriteTextureKey(newBlueprint, 'home'),
      facingX: outEntity.facingX,
      facingY: outEntity.facingY,
    });
    newEntity.setFuryAura(this.isFuryActive('player'));
    newEntity.setDepth(outEntity.depth);

    this.bluePlayers[starterIndex] = newEntity;
    this.blueBench[benchIndex] = swappedOutBlueprint;
    this.activeMatchSetup.blueSquad[starterIndex] = newBlueprint;
    this.allPlayers = [...this.bluePlayers, ...this.redPlayers];
    if (newBlueprint.romId !== undefined) {
      this.participatedBlueRomIds.add(newBlueprint.romId);
    }

    if (this.blueKeeper === outEntity) {
      this.blueKeeper = newEntity;
    }
    if (this.ballCarrier === outEntity) {
      this.ballCarrier = newEntity;
    }
    if (this.selectedPlayer === outEntity) {
      this.setSelectedPlayer(newEntity);
    }

    outEntity.destroy();
    this.topHud?.setSelectedPlayer(this.selectedPlayer.profile);
  }

  private startSecondHalf(): void {
    this.performAiHalftimeSubs();
    this.deadBallPhase = 'none';
    this.syncBenchButtonLock();
    const halfSecs = getHalfDurationSeconds(this.matchDurationMode);
    this.currentHalf = 2;
    this.remainingSeconds = halfSecs;
    this.lastDisplayedSecond = halfSecs;
    this.topHud?.setHalf(2);
    this.topHud?.setTime(this.remainingSeconds);
    this.topHud?.hideDuel();
    this.isDuelActive = false;
    this.resetTacticalSlowState();
    this.resetForKickoff(this.time.now, 'rival');
    this.centerCameraOnBall();
    audioManager.playSfx('whistle_start');
  }

  private startExtraTime(): void {
    this.isExtraTime = true;
    this.currentHalf = 'ET';
    this.remainingSeconds = EXTRA_TIME_DURATION_SECONDS;
    this.lastDisplayedSecond = EXTRA_TIME_DURATION_SECONDS;
    this.topHud?.setHalf('ET');
    this.topHud?.setTime(this.remainingSeconds);
    this.topHud?.hideDuel();
    this.resetTacticalSlowState();
    this.resetForKickoff(this.time.now, 'player');
    this.centerCameraOnBall();
    this.openDeadBallPause('extra_time_kickoff', 'player');
  }

  private performAiHalftimeSubs(): void {
    if (!this.activeMatchSetup || this.redBench.length === 0) {
      return;
    }
    // La IA sustituye hasta 2 titulares de campo cansados (< 65% PE) en el descanso
    let subsDone = 0;
    for (let i = 0; i < this.redPlayers.length && subsDone < 2 && this.aiSubsUsed < 4; i++) {
      const outEntity = this.redPlayers[i];
      if (outEntity.role === 'POR') {
        continue;
      }
      const peRatio =
        outEntity.profile.stats.maxPe > 0
          ? outEntity.profile.stats.pe / outEntity.profile.stats.maxPe
          : 1;
      if (peRatio >= 0.65) {
        continue;
      }
      if (this.substituteRedPlayer(i)) {
        subsDone += 1;
        this.aiSubsUsed += 1;
      }
    }
  }

  private resetForKickoff(now: number, kickoffTeam: TeamId = 'player'): void {
    const blueSpecs = this.activeMatchSetup?.blueSquad ?? [];
    const redSpecs = this.activeMatchSetup?.redSquad ?? [];

    const blueKicker =
      this.bluePlayers.find((p) => p.role === 'DEL') ?? this.pickDefaultSelectedPlayer();
    const redKicker =
      this.redPlayers.find((p) => p.role === 'DEL') ??
      this.redPlayers.find((p) => p.role !== 'POR') ??
      this.redPlayers[0];

    this.bluePlayers.forEach((player, idx) => {
      const spec = blueSpecs[idx];
      if (!spec) {
        return;
      }
      player.clearManualPath();
      player.immuneUntil = now;
      player.stunnedUntil = now;
      if (player.role === 'POR') {
        player.setPosition(spec.spawnX, spec.spawnY);
      } else if (kickoffTeam === 'player' && player === blueKicker) {
        player.setPosition(PITCH_CX, PITCH_CY + 14);
      } else {
        const safeY =
          kickoffTeam === 'rival'
            ? Math.max(spec.spawnY, Math.round(PITCH_CY + 126))
            : Math.max(spec.spawnY, Math.round(PITCH_CY + 64));
        player.setPosition(spec.spawnX, safeY);
      }
      player.facingX = 0;
      player.facingY = -1;
    });

    this.redPlayers.forEach((player, idx) => {
      const spec = redSpecs[idx];
      if (!spec) {
        return;
      }
      player.clearManualPath();
      player.immuneUntil = now;
      player.stunnedUntil = now;
      if (player.role === 'POR') {
        player.setPosition(spec.spawnX, spec.spawnY);
      } else if (kickoffTeam === 'rival' && player === redKicker) {
        player.setPosition(PITCH_CX, PITCH_CY - 14);
      } else {
        const safeY =
          kickoffTeam === 'player'
            ? Math.min(spec.spawnY, Math.round(PITCH_CY - 126))
            : Math.min(spec.spawnY, Math.round(PITCH_CY - 64));
        player.setPosition(spec.spawnX, safeY);
      }
      player.facingX = 0;
      player.facingY = 1;
    });

    this.ballVx = 0;
    this.ballVy = 0;
    this.lastPasser = null;
    this.intendedPassReceiver = null;
    this.gkPassScheduledAt = null;
    this.gkHoldRemainingSec = null;
    this.blueKeeper?.setKeeperHoldTimer(null);
    this.redKeeper?.setKeeperHoldTimer(null);
    this.resetPassCombo();
    this.clearActivePassTarget();
    this.ball.setPosition(PITCH_CX, PITCH_CY);

    if (kickoffTeam === 'rival' && redKicker) {
      redKicker.grantImmunity(now, 1400);
      this.assignBallCarrier(redKicker, now);
      this.setSelectedPlayer(blueKicker);
      this.isFreeCameraActive = false;
      this.topHud?.setFreeCameraActive(false);
      this.cameras.main.stopFollow();
      this.cameras.main.centerOn(PITCH_CX, PITCH_CY);
    } else if (blueKicker) {
      blueKicker.grantImmunity(now, 1400);
      this.assignBallCarrier(blueKicker, now);
      this.setSelectedPlayer(blueKicker);
      this.isFreeCameraActive = false;
      this.topHud?.setFreeCameraActive(false);
      this.cameras.main.stopFollow();
      this.cameras.main.centerOn(PITCH_CX, PITCH_CY);
    }
  }

  private pauseForDuel(): void {
    this.isDuelActive = true;
    this.tacticalSlowManual = false;
    this.aimMode = 'none';
    this.dragCandidatePlayer = null;
    this.draftPath = [];
    this.routeDragLength = 0;
    this.pathGraphics.clear();
    this.clearActivePassTarget();
    this.passAimGraphics.clear();
    this.isFreeCameraDragging = false;
    this.topHud?.setLongShotButton(false);
  }

  private isPointInRivalGoal(point: Vec2): boolean {
    const goalLeft = PITCH_CX - VERTICAL_PITCH.goalWidth / 2;
    const goalRight = PITCH_CX + VERTICAL_PITCH.goalWidth / 2;
    const goalTop = PITCH_TOP - VERTICAL_PITCH.goalDepth;
    const goalBottom = PITCH_TOP;

    return (
      point.x >= goalLeft - GOAL_CLICK_MARGIN &&
      point.x <= goalRight + GOAL_CLICK_MARGIN &&
      point.y >= goalTop - GOAL_CLICK_MARGIN &&
      point.y <= goalBottom + GOAL_CLICK_MARGIN
    );
  }

  private createBall(x: number, y: number): Phaser.GameObjects.Container {
    const container = this.add.container(x, y);

    const shadow = this.add.ellipse(0, 6, 16, 8, 0x000000, 0.36);
    const gfx = this.add.graphics();
    gfx.fillStyle(0xffffff, 1);
    gfx.fillCircle(0, 0, 7.5);
    gfx.lineStyle(1.5, 0x0f172a, 1);
    gfx.strokeCircle(0, 0, 7.5);

    // Parches clásicos del balón
    gfx.fillStyle(0x111827, 1);
    gfx.fillCircle(0, 0, 2.4);
    gfx.fillCircle(-4, -3, 1.5);
    gfx.fillCircle(4, -3, 1.5);
    gfx.fillCircle(0, 4.5, 1.5);

    this.ballShadow = shadow;
    this.ballGraphic = gfx;
    container.add([shadow, gfx]);
    return container;
  }

  private setBallHeight(heightPx: number): void {
    const h = clamp(heightPx, 0, 60);
    this.ballHeight = h;
    if (this.ballGraphic) {
      this.ballGraphic.y = -h;
      this.ballGraphic.setScale(1 + h * 0.011);
    }
    if (this.ballShadow) {
      this.ballShadow.setScale(Math.max(0.52, 1 - h * 0.008));
      this.ballShadow.setAlpha(Math.max(0.14, 0.36 - h * 0.004));
    }
  }

  private getMovementBoundsForBlue(player: PlayerEntity): RectBounds {
    return player.role === 'POR' ? BLUE_PENALTY_BOUNDS : PLAYABLE_BOUNDS;
  }

  private getMaxPassRangeForPlayer(player: PlayerEntity): number {
    return player.role === 'POR' ? GK_MAX_PASS_RANGE : MAX_PASS_RANGE;
  }

  private findBlueOutfieldPlayerNear(worldPoint: Vec2, maxRadius: number): PlayerEntity | null {
    const now = this.time.now;
    let closest: PlayerEntity | null = null;
    let closestDist = maxRadius;

    for (const blue of this.bluePlayers) {
      if (blue.isStunned(now)) {
        continue;
      }
      // Permitir seleccionar/trazar ruta al portero azul solo cuando tiene el balón (acotado al área)
      if (blue.role === 'POR' && this.ballCarrier !== blue) {
        continue;
      }
      const dist = distanceBetween(worldPoint, { x: blue.x, y: blue.y });
      if (dist <= closestDist) {
        closestDist = dist;
        closest = blue;
      }
    }

    return closest;
  }

  private setupControls(): void {
    const getWorldPoint = (pointer: Phaser.Input.Pointer): Vec2 => {
      pointer.updateWorldPoint(this.cameras.main);
      return { x: pointer.worldX, y: pointer.worldY };
    };

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (!this.isMatchReady || this.isDuelActive) {
        return;
      }

      // 0. Clic derecho + arrastrar: cámara libre en cualquier momento (con o sin balón)
      if (pointer.rightButtonDown() || pointer.button === 2) {
        this.isFreeCameraDragging = true;
        this.isFreeCameraActive = true;
        this.cameras.main.stopFollow();
        this.cameraPanLastScreen = { x: pointer.x, y: pointer.y };
        this.topHud?.setFreeCameraActive(true);
        return;
      }

      // Registrar posición del cursor sobre el césped para la guía de pase en hover
      this.hoverWorldPoint = clampPoint(getWorldPoint(pointer), PLAYABLE_BOUNDS);

      if (!pointer.leftButtonDown()) {
        return;
      }

      const now = this.time.now;
      const worldPoint = getWorldPoint(pointer);

      // 1. PRIORIDAD ABSOLUTA: Clic en la portería rival con posesión azul -> Duelo de Tiro (o despeje si es POR)
      if (
        this.ballCarrier &&
        this.ballCarrier.team === 'player' &&
        !this.ballCarrier.isStunned(now) &&
        this.isPointInRivalGoal(worldPoint)
      ) {
        this.aimMode = 'none';
        this.dragCandidatePlayer = null;
        this.draftPath = [];
        this.routeDragLength = 0;
        this.passAimGraphics.clear();
        if (this.ballCarrier.role === 'POR') {
          this.launchKeeperClearance(this.ballCarrier, now, 'manual');
        } else {
          this.startPlayerShotDuel(this.ballCarrier, this.redKeeper);
        }
        return;
      }

      // 2. Clic izquierdo sobre cualquier jugador azul controlable (incluye POR con balón) -> Seleccionar / trazar ruta
      const clickedBlue = this.findBlueOutfieldPlayerNear(worldPoint, GRAB_PLAYER_RADIUS);
      if (clickedBlue) {
        this.aimMode = 'route';
        this.dragCandidatePlayer = clickedBlue;
        this.setSelectedPlayer(clickedBlue);
        this.routeStartPointerWorld = clampPoint(worldPoint, this.getMovementBoundsForBlue(clickedBlue));
        this.draftPath = [];
        this.routeDragLength = 0;
        return;
      }

      // 3. Clic izquierdo en el césped con posesión azul (incluye POR en su área) -> Pase
      if (
        this.ballCarrier &&
        this.ballCarrier.team === 'player' &&
        !this.ballCarrier.isStunned(now)
      ) {
        const distFromCarrier = distanceBetween(worldPoint, {
          x: this.ballCarrier.x,
          y: this.ballCarrier.y,
        });
        // Ignorar clics pegados al propio portador para que nunca se atasque con autopases cortos
        if (distFromCarrier <= CARRIER_PASS_DEADZONE_RADIUS) {
          this.setSelectedPlayer(this.ballCarrier);
          return;
        }
        this.aimMode = 'pass';
        this.passAimWorld = clampPoint(worldPoint, PLAYABLE_BOUNDS);
      }
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (!this.isMatchReady || this.isDuelActive) {
        return;
      }

      // Arrastrar cámara libre con clic derecho (queda fija al soltar!)
      if (this.isFreeCameraDragging) {
        if (!pointer.rightButtonDown()) {
          this.isFreeCameraDragging = false;
          return;
        }
        const cam = this.cameras.main;
        const dx = pointer.x - this.cameraPanLastScreen.x;
        const dy = pointer.y - this.cameraPanLastScreen.y;
        this.cameraPanLastScreen = { x: pointer.x, y: pointer.y };

        const halfViewW = cam.width / (2 * cam.zoom);
        const halfViewH = cam.height / (2 * cam.zoom);
        const nextMidX = clamp(
          cam.midPoint.x - dx / cam.zoom,
          halfViewW,
          Math.max(halfViewW, VERTICAL_PITCH.worldWidth - halfViewW),
        );
        const nextMidY = clamp(
          cam.midPoint.y - dy / cam.zoom,
          halfViewH,
          Math.max(halfViewH, VERTICAL_PITCH.worldHeight - halfViewH),
        );
        cam.centerOn(nextMidX, nextMidY);
        return;
      }

      // Registrar posición del cursor sobre el césped para la guía de pase en hover
      this.hoverWorldPoint = clampPoint(getWorldPoint(pointer), PLAYABLE_BOUNDS);

      if (!pointer.leftButtonDown()) {
        return;
      }

      if (this.aimMode === 'route' && this.dragCandidatePlayer) {
        const routeBounds = this.getMovementBoundsForBlue(this.dragCandidatePlayer);
        const clamped = clampPoint(getWorldPoint(pointer), routeBounds);
        const playerOrigin: Vec2 = {
          x: this.dragCandidatePlayer.x,
          y: this.dragCandidatePlayer.y,
        };
        const dragDx = clamped.x - this.routeStartPointerWorld.x;
        const dragDy = clamped.y - this.routeStartPointerWorld.y;
        const dragDistFromStart = Math.hypot(dragDx, dragDy);
        this.routeDragLength = Math.max(this.routeDragLength, dragDistFromStart);

        if (this.draftPath.length === 0) {
          // Exigir un arrastre real alineado hacia delante desde el jugador para evitar
          // micro-retrocesos cuando el clic inicial cae detrás de su centro.
          const fromPlayerX = clamped.x - playerOrigin.x;
          const fromPlayerY = clamped.y - playerOrigin.y;
          const distFromPlayer = Math.hypot(fromPlayerX, fromPlayerY);
          const alignedWithDrag = fromPlayerX * dragDx + fromPlayerY * dragDy > 0;
          if (
            dragDistFromStart >= ROUTE_DRAG_MIN_PX &&
            distFromPlayer >= ROUTE_START_DEADZONE_PX &&
            alignedWithDrag
          ) {
            this.draftPath.push(clamped);
          }
          return;
        }

        const lastPoint = this.draftPath[this.draftPath.length - 1];
        const segDist = distanceBetween(lastPoint, clamped);
        if (segDist >= PATH_SAMPLE_DISTANCE) {
          this.draftPath.push(clamped);
          this.routeDragLength += segDist;
        }
        return;
      }

      if (this.aimMode === 'pass') {
        this.passAimWorld = clampPoint(getWorldPoint(pointer), PLAYABLE_BOUNDS);
      }
    });

    const handleRelease = (pointer?: Phaser.Input.Pointer): void => {
      // Al soltar clic derecho, la cámara se queda fija en modo Libre (solo vuelve con Centrar / Espacio)
      if (this.isFreeCameraDragging && (!pointer || !pointer.rightButtonDown())) {
        this.isFreeCameraDragging = false;
      }

      if (this.aimMode === 'none') {
        return;
      }

      const currentMode = this.aimMode;
      const routePlayer = this.dragCandidatePlayer;
      let totalRouteLen = this.routeDragLength;
      this.aimMode = 'none';
      this.dragCandidatePlayer = null;
      this.routeDragLength = 0;
      this.passAimGraphics.clear();

      if (this.isDuelActive) {
        this.draftPath = [];
        return;
      }

      const now = this.time.now;

      if (currentMode === 'route' && routePlayer) {
        const routeBounds = this.getMovementBoundsForBlue(routePlayer);
        const playerOrigin: Vec2 = { x: routePlayer.x, y: routePlayer.y };
        if (pointer) {
          const clamped = clampPoint(getWorldPoint(pointer), routeBounds);
          const dragDx = clamped.x - this.routeStartPointerWorld.x;
          const dragDy = clamped.y - this.routeStartPointerWorld.y;
          const dragDistFromStart = Math.hypot(dragDx, dragDy);
          totalRouteLen = Math.max(totalRouteLen, dragDistFromStart);

          if (this.draftPath.length === 0) {
            const fromPlayerX = clamped.x - playerOrigin.x;
            const fromPlayerY = clamped.y - playerOrigin.y;
            const distFromPlayer = Math.hypot(fromPlayerX, fromPlayerY);
            const alignedWithDrag = fromPlayerX * dragDx + fromPlayerY * dragDy > 0;
            if (
              dragDistFromStart >= ROUTE_DRAG_MIN_PX &&
              distFromPlayer >= 12 &&
              alignedWithDrag
            ) {
              this.draftPath.push(clamped);
            }
          } else {
            const lastPoint = this.draftPath[this.draftPath.length - 1];
            const segDist = distanceBetween(lastPoint, clamped);
            if (segDist >= 8) {
              // Evitar un micro-gancho hacia atrás al soltar el botón del ratón
              const prevRef =
                this.draftPath.length >= 2
                  ? this.draftPath[this.draftPath.length - 2]
                  : playerOrigin;
              const prevDx = lastPoint.x - prevRef.x;
              const prevDy = lastPoint.y - prevRef.y;
              const nextDx = clamped.x - lastPoint.x;
              const nextDy = clamped.y - lastPoint.y;
              const prevLen = Math.hypot(prevDx, prevDy);
              const isTinyBackHook =
                segDist < 16 &&
                prevLen > 1 &&
                (prevDx * nextDx + prevDy * nextDy) / (prevLen * segDist) < -0.5;
              if (!isTinyBackHook) {
                this.draftPath.push(clamped);
                totalRouteLen += segDist;
              }
            }
          }
        }

        // Solo fijar ruta si hubo un arrastre real (un clic corto encima del jugador solo selecciona)
        if (this.draftPath.length > 0 && totalRouteLen >= ROUTE_DRAG_MIN_PX) {
          routePlayer.setManualPath(this.draftPath);
        }
        this.draftPath = [];
        return;
      }

      if (
        currentMode === 'pass' &&
        this.ballCarrier &&
        this.ballCarrier.team === 'player' &&
        !this.ballCarrier.isStunned(now)
      ) {
        const releaseWorld = pointer ? getWorldPoint(pointer) : this.passAimWorld;

        // Comprobar también al soltar si apuntó a la portería rival
        if (this.isPointInRivalGoal(releaseWorld)) {
          if (this.ballCarrier.role === 'POR') {
            this.launchKeeperClearance(this.ballCarrier, now, 'manual');
          } else {
            this.startPlayerShotDuel(this.ballCarrier, this.redKeeper);
          }
          return;
        }

        const clampedTarget = clampPoint(releaseWorld, PLAYABLE_BOUNDS);
        const resolved = this.resolvePassTargetWithMagnet(clampedTarget, this.ballCarrier, now);
        const distFromCarrier = distanceBetween(resolved.point, {
          x: this.ballCarrier.x,
          y: this.ballCarrier.y,
        });
        if (!resolved.snappedTeammate && distFromCarrier <= CARRIER_PASS_DEADZONE_RADIUS) {
          return;
        }

        this.launchGroundPass(
          this.ballCarrier,
          resolved.point,
          now,
          resolved.snappedTeammate !== null,
          this.getMaxPassRangeForPlayer(this.ballCarrier),
          resolved.snappedTeammate,
        );
      }
    };

    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      handleRelease(pointer);
    });

    this.input.on('pointerupoutside', (pointer: Phaser.Input.Pointer) => {
      handleRelease(pointer);
    });

    this.input.on('gameout', () => {
      handleRelease();
    });
  }

  private resolvePassTargetWithMagnet(
    clickPoint: Vec2,
    passer: PlayerEntity,
    now: number,
  ): { point: Vec2; snappedTeammate: PlayerEntity | null } {
    let bestMate: PlayerEntity | null = null;
    let bestDist = PASS_MAGNET_RADIUS;

    for (const mate of this.bluePlayers) {
      if (mate === passer || mate.isStunned(now)) {
        continue;
      }
      const dist = distanceBetween(clickPoint, { x: mate.x, y: mate.y });
      if (dist <= bestDist) {
        bestDist = dist;
        bestMate = mate;
      }
    }

    if (bestMate) {
      return { point: { x: bestMate.x, y: bestMate.y }, snappedTeammate: bestMate };
    }

    return { point: clickPoint, snappedTeammate: null };
  }

  private launchGroundPass(
    passer: PlayerEntity,
    targetPoint: Vec2,
    now: number,
    snappedToTeammate: boolean,
    maxRange: number,
    receiver: PlayerEntity | null = null,
  ): void {
    const dx = targetPoint.x - this.ball.x;
    const dy = targetPoint.y - this.ball.y;
    const rawDist = Math.hypot(dx, dy);
    if (rawDist < 6) {
      return;
    }

    const dirX = dx / rawDist;
    const dirY = dy / rawDist;
    passer.facingX = dirX;
    passer.facingY = dirY;

    // Pase raso ágil y continuo (sin sensación de frenazo ni micro-parón)
    const effectiveDist = Math.min(rawDist, maxRange);
    const passSpeed = clamp(
      effectiveDist * BALL_FRICTION_RATE + 170,
      360,
      maxRange * BALL_FRICTION_RATE + 210,
    );

    this.ballVx = dirX * passSpeed;
    this.ballVy = dirY * passSpeed;
    this.passArcStartPos = { x: this.ball.x, y: this.ball.y };
    this.passArcTotalDist = effectiveDist;
    // Pases largos (>160px) toman un arco parabólico visible con sombra separada
    this.passArcPeakHeight = effectiveDist > 160 ? clamp((effectiveDist - 140) * 0.14, 10, 24) : 0;
    this.ballCarrier = null;
    if (passer.role === 'POR') {
      this.gkHoldRemainingSec = null;
      this.gkPassScheduledAt = null;
      passer.setKeeperHoldTimer(null);
      passer.clearManualPath();
    }
    for (const p of this.allPlayers) {
      p.setBallCarrierState(false);
    }
    this.spawnDustBurst(passer.x, passer.y, 3);
    audioManager.playSfx('pass_kick');
    this.lastPasser = passer;
    this.lastPassCountsForCombo = true;
    this.intendedPassReceiver = receiver;
    this.passIgnoreUntil = now + 220;
    this.syncLongShotHudState();

    const landingPoint: Vec2 = {
      x: clamp(this.ball.x + dirX * effectiveDist, PLAYABLE_BOUNDS.minX, PLAYABLE_BOUNDS.maxX),
      y: clamp(this.ball.y + dirY * effectiveDist, PLAYABLE_BOUNDS.minY, PLAYABLE_BOUNDS.maxY),
    };
    const withinRange = rawDist <= maxRange;
    this.setActivePassTarget({
      point: landingPoint,
      team: passer.team,
      receiver,
      launchedAt: now,
      isSnapped: snappedToTeammate && withinRange,
    });
    this.spawnPassTargetEffect(landingPoint, snappedToTeammate && withinRange, withinRange);
  }

  private setActivePassTarget(target: {
    readonly point: Vec2;
    readonly team: TeamId;
    readonly receiver: PlayerEntity | null;
    readonly launchedAt: number;
    readonly isSnapped: boolean;
  }): void {
    this.clearActivePassTarget();
    this.activePassTarget = target;
    if (target.receiver && target.team === 'player') {
      this.activePassHighlightedReceiver = target.receiver;
      target.receiver.setPassTargetHighlight(true);
    }
  }

  private clearActivePassTarget(): void {
    this.activePassTarget = null;
    if (this.activePassHighlightedReceiver) {
      if (this.activePassHighlightedReceiver !== this.hoveredPassReceiver) {
        this.activePassHighlightedReceiver.setPassTargetHighlight(false);
      }
      this.activePassHighlightedReceiver = null;
    }
    this.activePassMarkerGraphics?.clear();
  }

  private renderActivePassMarker(now: number, blueChaser: PlayerEntity | null): void {
    this.activePassMarkerGraphics.clear();
    const target = this.activePassTarget;
    if (!target || this.isDuelActive || this.ballCarrier !== null) {
      if (target) {
        this.clearActivePassTarget();
      }
      return;
    }

    const trackedReceiver =
      target.receiver && !target.receiver.isStunned(now) ? target.receiver : null;
    const tx = trackedReceiver ? trackedReceiver.x : target.point.x;
    const ty = trackedReceiver ? trackedReceiver.y + 10 : target.point.y;

    const isPlayerPass = target.team === 'player';
    const lineColor = isPlayerPass ? (target.isSnapped ? 0x38bdf8 : 0x7dd3fc) : 0xfb923c;
    const xColor = isPlayerPass ? (target.isSnapped ? 0xfacc15 : 0x38bdf8) : 0xfb923c;

    // 1. Línea/guía discontinua sutil desde el balón hacia el punto de recepción
    const dx = tx - this.ball.x;
    const dy = ty - this.ball.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 18) {
      const dashLen = 9;
      const gapLen = 8;
      const step = dashLen + gapLen;
      const phase = ((now - target.launchedAt) * 0.055) % step;
      this.activePassMarkerGraphics.lineStyle(2, lineColor, isPlayerPass ? 0.52 : 0.36);
      for (let d = phase; d < dist - 10; d += step) {
        const dEnd = Math.min(dist - 10, d + dashLen);
        const t0 = d / dist;
        const t1 = dEnd / dist;
        this.activePassMarkerGraphics.beginPath();
        this.activePassMarkerGraphics.moveTo(this.ball.x + dx * t0, this.ball.y + dy * t0);
        this.activePassMarkerGraphics.lineTo(this.ball.x + dx * t1, this.ball.y + dy * t1);
        this.activePassMarkerGraphics.strokePath();
      }
    }

    // 2. Marca X nítida pulsando suavemente en el césped en el punto de recepción
    const pulse = 0.88 + 0.14 * Math.sin((now - target.launchedAt) * 0.013);
    const arm = 10.5 * pulse;

    this.activePassMarkerGraphics.lineStyle(1.8, xColor, 0.52);
    this.activePassMarkerGraphics.strokeEllipse(tx, ty, 32 * pulse, 15 * pulse);

    // Contorno oscuro para máxima legibilidad sobre el césped
    this.activePassMarkerGraphics.lineStyle(5.2, 0x090d16, 0.78);
    this.activePassMarkerGraphics.beginPath();
    this.activePassMarkerGraphics.moveTo(tx - arm, ty - arm * 0.78);
    this.activePassMarkerGraphics.lineTo(tx + arm, ty + arm * 0.78);
    this.activePassMarkerGraphics.moveTo(tx + arm, ty - arm * 0.78);
    this.activePassMarkerGraphics.lineTo(tx - arm, ty + arm * 0.78);
    this.activePassMarkerGraphics.strokePath();

    // Cruz X luminosa interior
    this.activePassMarkerGraphics.lineStyle(2.6, xColor, 0.96);
    this.activePassMarkerGraphics.beginPath();
    this.activePassMarkerGraphics.moveTo(tx - arm, ty - arm * 0.78);
    this.activePassMarkerGraphics.lineTo(tx + arm, ty + arm * 0.78);
    this.activePassMarkerGraphics.moveTo(tx + arm, ty - arm * 0.78);
    this.activePassMarkerGraphics.lineTo(tx - arm, ty + arm * 0.78);
    this.activePassMarkerGraphics.strokePath();

    // 3. Indicador discreto de quién está seleccionado para recibir el pase (sin solapar con flecha de selección ni 6s POR)
    const receiverIndicator = isPlayerPass ? trackedReceiver ?? blueChaser : null;
    if (receiverIndicator && receiverIndicator.role !== 'POR' && !receiverIndicator.isStunned(now)) {
      if (this.activePassHighlightedReceiver !== receiverIndicator) {
        if (
          this.activePassHighlightedReceiver &&
          this.activePassHighlightedReceiver !== this.hoveredPassReceiver
        ) {
          this.activePassHighlightedReceiver.setPassTargetHighlight(false);
        }
        this.activePassHighlightedReceiver = receiverIndicator;
        receiverIndicator.setPassTargetHighlight(true);
      }
      const rx = receiverIndicator.x;
      const bob = Math.sin((now - target.launchedAt) * 0.011) * 2.5;
      const ry = receiverIndicator.y - (receiverIndicator.getSelected() ? 42 : 30) + bob;
      this.activePassMarkerGraphics.fillStyle(0x38bdf8, 0.95);
      this.activePassMarkerGraphics.lineStyle(1.6, 0x082f49, 0.95);
      this.activePassMarkerGraphics.beginPath();
      this.activePassMarkerGraphics.moveTo(rx, ry + 6);
      this.activePassMarkerGraphics.lineTo(rx - 5, ry - 2);
      this.activePassMarkerGraphics.lineTo(rx + 5, ry - 2);
      this.activePassMarkerGraphics.closePath();
      this.activePassMarkerGraphics.fillPath();
      this.activePassMarkerGraphics.strokePath();
    }
  }

  private spawnPassTargetEffect(
    target: Vec2,
    snappedToTeammate: boolean,
    withinRange: boolean,
  ): void {
    const color = !withinRange
      ? COLORS.passOutOfRange
      : snappedToTeammate
        ? COLORS.pathYellow
        : COLORS.passOk;
    const ring = this.add.circle(target.x, target.y, 12);
    ring.setStrokeStyle(3, color, 0.95);
    ring.setDepth(15);

    this.tweens.add({
      targets: ring,
      scale: 2.1,
      alpha: 0,
      duration: 380,
      ease: 'Cubic.Out',
      onComplete: () => {
        ring.destroy();
      },
    });
  }

  private renderPassAimLine(now: number): void {
    this.passAimGraphics.clear();

    const canShowBluePass =
      !this.isDuelActive &&
      this.ballCarrier !== null &&
      this.ballCarrier.team === 'player';
    const activePassRange = this.ballCarrier
      ? this.getMaxPassRangeForPlayer(this.ballCarrier)
      : MAX_PASS_RANGE;

    // 1. Guía de pase en hover (anillo bajo receptor + línea discontinua tenue desde el portador)
    let nextHoverReceiver: PlayerEntity | null = null;
    if (canShowBluePass && this.aimMode === 'none' && this.hoverWorldPoint && this.ballCarrier) {
      const origin: Vec2 = { x: this.ballCarrier.x, y: this.ballCarrier.y };
      const distCursor = distanceBetween(this.hoverWorldPoint, origin);
      if (distCursor > CARRIER_PASS_DEADZONE_RADIUS) {
        const resolved = this.resolvePassTargetWithMagnet(this.hoverWorldPoint, this.ballCarrier, now);
        nextHoverReceiver = resolved.snappedTeammate;
        const target = resolved.point;
        const dx = target.x - origin.x;
        const dy = target.y - origin.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 14) {
          const inRange = dist <= activePassRange;
          const color = resolved.snappedTeammate
            ? inRange
              ? 0x38bdf8
              : 0xf87171
            : inRange
              ? 0xbae6fd
              : 0xf87171;
          const dashLen = 10;
          const gapLen = 8;
          const step = dashLen + gapLen;
          const phase = (now * 0.04) % step;
          this.passAimGraphics.lineStyle(2.2, color, resolved.snappedTeammate ? 0.65 : 0.32);
          for (let d = phase; d < dist; d += step) {
            const dEnd = Math.min(dist, d + dashLen);
            const t0 = d / dist;
            const t1 = dEnd / dist;
            this.passAimGraphics.beginPath();
            this.passAimGraphics.moveTo(origin.x + dx * t0, origin.y + dy * t0);
            this.passAimGraphics.lineTo(origin.x + dx * t1, origin.y + dy * t1);
            this.passAimGraphics.strokePath();
          }
        }
      }
    }

    if (this.hoveredPassReceiver !== nextHoverReceiver) {
      if (this.hoveredPassReceiver && this.hoveredPassReceiver !== this.activePassHighlightedReceiver) {
        this.hoveredPassReceiver.setPassTargetHighlight(false);
      }
      nextHoverReceiver?.setPassTargetHighlight(true);
      this.hoveredPassReceiver = nextHoverReceiver;
    }

    if (
      this.isDuelActive ||
      this.aimMode !== 'pass' ||
      !this.ballCarrier ||
      this.ballCarrier.team !== 'player'
    ) {
      return;
    }

    const origin: Vec2 = { x: this.ballCarrier.x, y: this.ballCarrier.y };
    const resolved = this.resolvePassTargetWithMagnet(this.passAimWorld, this.ballCarrier, now);
    const target = resolved.point;

    const dx = target.x - origin.x;
    const dy = target.y - origin.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 4) {
      return;
    }

    const dirX = dx / dist;
    const dirY = dy / dist;

    if (dist <= activePassRange) {
      // Dentro del alcance efectivo: línea azul limpia
      this.passAimGraphics.lineStyle(6, 0x082f49, 0.55);
      this.passAimGraphics.beginPath();
      this.passAimGraphics.moveTo(origin.x, origin.y);
      this.passAimGraphics.lineTo(target.x, target.y);
      this.passAimGraphics.strokePath();

      this.passAimGraphics.lineStyle(3.2, COLORS.passOk, 0.95);
      this.passAimGraphics.beginPath();
      this.passAimGraphics.moveTo(origin.x, origin.y);
      this.passAimGraphics.lineTo(target.x, target.y);
      this.passAimGraphics.strokePath();

      this.passAimGraphics.lineStyle(2.5, COLORS.passOk, 0.95);
      this.passAimGraphics.strokeCircle(target.x, target.y, resolved.snappedTeammate ? 22 : 12);
    } else {
      // Supera el alcance efectivo: tramo válido en azul hasta el límite y exceso en rojo
      const capX = origin.x + dirX * activePassRange;
      const capY = origin.y + dirY * activePassRange;

      this.passAimGraphics.lineStyle(6, 0x082f49, 0.5);
      this.passAimGraphics.beginPath();
      this.passAimGraphics.moveTo(origin.x, origin.y);
      this.passAimGraphics.lineTo(capX, capY);
      this.passAimGraphics.strokePath();

      this.passAimGraphics.lineStyle(3.2, COLORS.passOk, 0.9);
      this.passAimGraphics.beginPath();
      this.passAimGraphics.moveTo(origin.x, origin.y);
      this.passAimGraphics.lineTo(capX, capY);
      this.passAimGraphics.strokePath();

      // Tramo que excede el alcance máximo en rojo
      this.passAimGraphics.lineStyle(6, 0x450a0a, 0.55);
      this.passAimGraphics.beginPath();
      this.passAimGraphics.moveTo(capX, capY);
      this.passAimGraphics.lineTo(target.x, target.y);
      this.passAimGraphics.strokePath();

      this.passAimGraphics.lineStyle(3.2, COLORS.passOutOfRange, 0.95);
      this.passAimGraphics.beginPath();
      this.passAimGraphics.moveTo(capX, capY);
      this.passAimGraphics.lineTo(target.x, target.y);
      this.passAimGraphics.strokePath();

      // Punto límite del alcance efectivo (420px) y marcador rojo en el cursor
      this.passAimGraphics.fillStyle(COLORS.passOutOfRange, 1);
      this.passAimGraphics.fillCircle(capX, capY, 6);
      this.passAimGraphics.lineStyle(2, 0xffffff, 0.95);
      this.passAimGraphics.strokeCircle(capX, capY, 6);

      this.passAimGraphics.lineStyle(2.5, COLORS.passOutOfRange, 0.95);
      this.passAimGraphics.strokeCircle(target.x, target.y, 12);
    }
  }

  private updateBall(deltaSeconds: number, carrierMoved: boolean, now: number): void {
    // ÚNICAMENTE cuando el balón está suelto (ballCarrier === null) puede tomarlo un jugador libremente
    if (this.ballCarrier === null) {
      const speed = Math.hypot(this.ballVx, this.ballVy);
      if (speed > 0) {
        let nextX = this.ball.x + this.ballVx * deltaSeconds;
        let nextY = this.ball.y + this.ballVy * deltaSeconds;

        if (nextX < PLAYABLE_BOUNDS.minX || nextX > PLAYABLE_BOUNDS.maxX) {
          nextX = clamp(nextX, PLAYABLE_BOUNDS.minX, PLAYABLE_BOUNDS.maxX);
          this.ballVx *= -0.55;
        }
        if (nextY < PLAYABLE_BOUNDS.minY || nextY > PLAYABLE_BOUNDS.maxY) {
          if (speed > 220 && Math.abs(nextX - PITCH_CX) < VERTICAL_PITCH.goalWidth * 0.85) {
            audioManager.triggerCrowdSurge('miss');
          }
          nextY = clamp(nextY, PLAYABLE_BOUNDS.minY, PLAYABLE_BOUNDS.maxY);
          this.ballVy *= -0.55;
        }

        this.ball.setPosition(nextX, nextY);
        this.ballGraphic.rotation += speed * deltaSeconds * 0.04;

        // Arco parabólico de altura en pases largos
        if (this.passArcPeakHeight > 0 && this.passArcTotalDist > 10) {
          const traveled = distanceBetween(this.passArcStartPos, { x: nextX, y: nextY });
          const frac = clamp(traveled / this.passArcTotalDist, 0, 1);
          this.setBallHeight(Math.sin(frac * Math.PI) * this.passArcPeakHeight);
        } else if (this.ballHeight > 0) {
          this.setBallHeight(Math.max(0, this.ballHeight - deltaSeconds * 65));
        }

        const damp = Math.exp(-BALL_FRICTION_RATE * deltaSeconds);
        this.ballVx *= damp;
        this.ballVy *= damp;
        if (Math.hypot(this.ballVx, this.ballVy) < 8) {
          this.ballVx = 0;
          this.ballVy = 0;
          this.setBallHeight(0);
          this.passArcPeakHeight = 0;
          this.clearActivePassTarget();
        }
      }

      this.ball.setDepth(20 + this.ball.y * 0.01 + 0.05);

      let catcher: PlayerEntity | null = null;
      let catcherDist = Number.POSITIVE_INFINITY;

      for (const player of this.allPlayers) {
        if (player.isStunned(now)) {
          continue;
        }
        if (player === this.lastPasser && now < this.passIgnoreUntil) {
          continue;
        }

        const pickupRadius =
          player.role === 'POR' && isPointInPenaltyArea({ x: this.ball.x, y: this.ball.y }, player.team)
            ? BALL_PICKUP_RADIUS + 8
            : BALL_PICKUP_RADIUS;
        const dist = distanceBetween(
          { x: player.x, y: player.y },
          { x: this.ball.x, y: this.ball.y },
        );
        if (dist <= pickupRadius && dist < catcherDist) {
          catcherDist = dist;
          catcher = player;
        }
      }

      if (catcher) {
        this.assignBallCarrier(catcher, now);
      }
      return;
    }

    // Conducción pegada a los pies del portador (sin robos automáticos por contacto)
    if (carrierMoved) {
      this.dribblePhase += deltaSeconds * 14;
      this.ballGraphic.rotation += deltaSeconds * 6;
    }

    const nudge = carrierMoved ? Math.sin(this.dribblePhase) * 2.2 : 0;
    const offsetDist = this.ballCarrier.role === 'POR' ? 10 : 14 + nudge;
    const targetX = this.ballCarrier.x + this.ballCarrier.facingX * offsetDist;
    const targetY = this.ballCarrier.y + 6 + this.ballCarrier.facingY * offsetDist;

    const followAlpha = Math.min(1, deltaSeconds * 22);
    const nextX = Phaser.Math.Linear(this.ball.x, targetX, followAlpha);
    const nextY = Phaser.Math.Linear(this.ball.y, targetY, followAlpha);
    const clamped = clampPoint({ x: nextX, y: nextY }, PLAYABLE_BOUNDS);

    this.ball.setPosition(clamped.x, clamped.y);
    this.ball.setDepth(20 + this.ball.y * 0.01 + 0.05);
  }

  private updateCameraFollow(deltaSeconds: number, now: number): void {
    if (this.isFreeCameraActive) {
      return;
    }

    const cam = this.cameras.main;
    const focusX = this.ballCarrier ? this.ballCarrier.x : this.ball.x;
    const focusY = this.ballCarrier ? this.ballCarrier.y : this.ball.y;

    // Énfasis / zoom muy sutil (+4.5%) al entrar en zona de disparo, sin marear ni descolocar clics
    const inShotZone =
      isPointInPenaltyArea({ x: focusX, y: focusY }, 'player', 45) ||
      isPointInPenaltyArea({ x: focusX, y: focusY }, 'rival', 45);
    const targetZoom = inShotZone ? this.responsiveBaseZoom * 1.045 : this.responsiveBaseZoom;
    if (Math.abs(this.currentCameraZoom - targetZoom) > 0.0008) {
      const zoomAlpha = 1 - Math.exp(-2.6 * Math.max(deltaSeconds, 0.008));
      this.currentCameraZoom = Phaser.Math.Linear(this.currentCameraZoom, targetZoom, zoomAlpha);
      cam.setZoom(this.currentCameraZoom);
    }

    const halfViewW = cam.width / (2 * cam.zoom);
    const halfViewH = cam.height / (2 * cam.zoom);
    const targetX = clamp(focusX, halfViewW, Math.max(halfViewW, VERTICAL_PITCH.worldWidth - halfViewW));
    const targetY = clamp(focusY, halfViewH, Math.max(halfViewH, VERTICAL_PITCH.worldHeight - halfViewH));

    // Seguimiento exponencial continuo (sin saltos al pasar el balón y fijo al pulsar Centrar cámara)
    const followRate = now < this.cameraSnapUntil ? 16 : 7.5;
    const alpha = 1 - Math.exp(-followRate * Math.max(deltaSeconds, 0.008));
    const nextX = Phaser.Math.Linear(cam.midPoint.x, targetX, alpha);
    const nextY = Phaser.Math.Linear(cam.midPoint.y, targetY, alpha);
    cam.centerOn(nextX, nextY);
  }

  private handleScaleResize(gameSize: Phaser.Structs.Size): void {
    const width = gameSize.width;
    const height = gameSize.height;
    this.cameras.main.setViewport(0, 0, width, height);
    this.cameras.main.setBounds(0, 0, VERTICAL_PITCH.worldWidth, VERTICAL_PITCH.worldHeight);
    this.applyResponsiveCameraZoom(width, height);
  }

  private applyResponsiveCameraZoom(viewportWidth: number, viewportHeight: number): void {
    const minZoomForWidth = viewportWidth / VERTICAL_PITCH.worldWidth;
    const minZoomForHeight = viewportHeight / VERTICAL_PITCH.worldHeight;
    const zoom = Math.max(BASE_CAMERA_ZOOM, minZoomForWidth, minZoomForHeight);
    this.responsiveBaseZoom = zoom;
    this.currentCameraZoom = zoom;
    this.cameras.main.setZoom(zoom);
  }

  private renderRouteLines(): void {
    this.pathGraphics.clear();

    if (this.isDuelActive) {
      return;
    }

    // Rutas manuales activas de todos los compañeros azules
    for (const blue of this.bluePlayers) {
      if (this.aimMode === 'route' && blue === this.dragCandidatePlayer) {
        continue;
      }
      const points = blue.getRemainingManualPath();
      if (points.length >= 2) {
        const isPrimary = blue === this.selectedPlayer;
        this.drawArrowRoute(points, isPrimary ? 0.95 : 0.55);
      }
    }

    // Ruta en borrador mientras se arrastra desde un jugador azul (anclada en vivo al jugador)
    if (this.aimMode === 'route' && this.dragCandidatePlayer && this.draftPath.length >= 1) {
      const origin: Vec2 = { x: this.dragCandidatePlayer.x, y: this.dragCandidatePlayer.y };
      const cleanDraft = sanitizeRouteFromOrigin(origin, this.draftPath, { smooth: true });
      if (cleanDraft.length >= 1) {
        this.drawArrowRoute([origin, ...cleanDraft], 0.98);
      }
    }
  }

  private drawArrowRoute(points: Vec2[], alpha: number): void {
    this.strokePolyline(this.pathGraphics, points, 6, COLORS.pathOutline, alpha * 0.65);
    this.strokePolyline(this.pathGraphics, points, 3.4, COLORS.pathYellow, alpha);

    // Chevrons animados recorriendo la ruta trazada para dar sensación de dirección viva
    const now = this.time.now;
    let accumDist = 0;
    const spacing = 42;
    const phase = (now * 0.065) % spacing;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const seg = distanceBetween(a, b);
      if (seg < 1) continue;
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      let d = spacing - ((accumDist + spacing - phase) % spacing);
      while (d < seg) {
        const t = d / seg;
        const cx = a.x + (b.x - a.x) * t;
        const cy = a.y + (b.y - a.y) * t;
        this.pathGraphics.lineStyle(2, 0xfef9c3, alpha * 0.9);
        this.pathGraphics.beginPath();
        this.pathGraphics.moveTo(cx - Math.cos(angle - 0.65) * 6, cy - Math.sin(angle - 0.65) * 6);
        this.pathGraphics.lineTo(cx, cy);
        this.pathGraphics.lineTo(cx - Math.cos(angle + 0.65) * 6, cy - Math.sin(angle + 0.65) * 6);
        this.pathGraphics.strokePath();
        d += spacing;
      }
      accumDist += seg;
    }

    const end = points[points.length - 1];
    let prev = points[points.length - 2];
    for (let i = points.length - 2; i >= 0; i--) {
      prev = points[i];
      if (distanceBetween(prev, end) >= 6) {
        break;
      }
    }
    const angle = Math.atan2(end.y - prev.y, end.x - prev.x);
    const headLen = 12;
    const spread = 0.55;

    const leftX = end.x - Math.cos(angle - spread) * headLen;
    const leftY = end.y - Math.sin(angle - spread) * headLen;
    const rightX = end.x - Math.cos(angle + spread) * headLen;
    const rightY = end.y - Math.sin(angle + spread) * headLen;

    this.pathGraphics.fillStyle(COLORS.pathYellow, alpha);
    this.pathGraphics.lineStyle(2, COLORS.pathOutline, alpha * 0.9);
    this.pathGraphics.beginPath();
    this.pathGraphics.moveTo(end.x, end.y);
    this.pathGraphics.lineTo(leftX, leftY);
    this.pathGraphics.lineTo(rightX, rightY);
    this.pathGraphics.closePath();
    this.pathGraphics.fillPath();
    this.pathGraphics.strokePath();
  }

  private panCameraFromRadar(normX: number, normY: number): void {
    const cam = this.cameras.main;
    this.isFreeCameraActive = true;
    this.isFreeCameraDragging = false;
    cam.stopFollow();
    this.topHud?.setFreeCameraActive(true);
    const halfViewW = cam.width / (2 * cam.zoom);
    const halfViewH = cam.height / (2 * cam.zoom);
    const targetX = clamp(
      normX * VERTICAL_PITCH.worldWidth,
      halfViewW,
      Math.max(halfViewW, VERTICAL_PITCH.worldWidth - halfViewW),
    );
    const targetY = clamp(
      normY * VERTICAL_PITCH.worldHeight,
      halfViewH,
      Math.max(halfViewH, VERTICAL_PITCH.worldHeight - halfViewH),
    );
    cam.centerOn(targetX, targetY);
  }

  private cycleNearbyBluePlayer(dir: 1 | -1): void {
    const candidates = this.bluePlayers
      .filter((p) => p.role !== 'POR')
      .sort(
        (a, b) =>
          distanceBetween({ x: a.x, y: a.y }, { x: this.ball.x, y: this.ball.y }) -
          distanceBetween({ x: b.x, y: b.y }, { x: this.ball.x, y: this.ball.y }),
      );
    if (candidates.length === 0) return;
    const curIdx = candidates.indexOf(this.selectedPlayer);
    const nextIdx =
      curIdx === -1 ? 0 : (curIdx + dir + candidates.length) % candidates.length;
    this.setSelectedPlayer(candidates[nextIdx]);
  }

  private syncPlayerStatusAuras(): void {
    const playerPtDiscount = this.getTeamPtDiscount('player');
    for (const blue of this.bluePlayers) {
      const hasL = blue.role !== 'POR' && getAffordableLongShots(blue.profile, playerPtDiscount).length > 0;
      blue.setHasLongShotAura(hasL);
    }
    for (const red of this.redPlayers) {
      red.setHasLongShotAura(false);
    }
  }

  private renderRadarMinimap(): void {
    const canvas = this.topHud?.getRadarCanvas();
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const sx = w / VERTICAL_PITCH.worldWidth;
    const sy = h / VERTICAL_PITCH.worldHeight;

    // Fondo césped
    ctx.fillStyle = '#15421f';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1f5e2c';
    ctx.fillRect(
      VERTICAL_PITCH.fieldX * sx,
      VERTICAL_PITCH.fieldY * sy,
      VERTICAL_PITCH.fieldWidth * sx,
      VERTICAL_PITCH.fieldHeight * sy,
    );

    // Líneas reglamentarias del minimapa
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      VERTICAL_PITCH.fieldX * sx,
      VERTICAL_PITCH.fieldY * sy,
      VERTICAL_PITCH.fieldWidth * sx,
      VERTICAL_PITCH.fieldHeight * sy,
    );
    ctx.beginPath();
    ctx.moveTo(VERTICAL_PITCH.fieldX * sx, PITCH_CY * sy);
    ctx.lineTo((VERTICAL_PITCH.fieldX + VERTICAL_PITCH.fieldWidth) * sx, PITCH_CY * sy);
    ctx.stroke();

    // Puntos rivales (rojos) y propios (azules)
    for (const red of this.redPlayers) {
      ctx.fillStyle = red.role === 'POR' ? '#c084fc' : '#f87171';
      ctx.beginPath();
      ctx.arc(red.x * sx, red.y * sy, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const blue of this.bluePlayers) {
      ctx.fillStyle = blue.role === 'POR' ? '#fb923c' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(blue.x * sx, blue.y * sy, blue === this.selectedPlayer ? 3.0 : 2.3, 0, Math.PI * 2);
      ctx.fill();
      if (blue === this.selectedPlayer) {
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // Balón
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(this.ball.x * sx, this.ball.y * sy, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Rectángulo de la vista actual de la cámara
    const cam = this.cameras.main;
    const viewW = cam.width / cam.zoom;
    const viewH = cam.height / cam.zoom;
    const vx = (cam.midPoint.x - viewW / 2) * sx;
    const vy = (cam.midPoint.y - viewH / 2) * sy;
    ctx.strokeStyle = this.isFreeCameraActive ? 'rgba(250,204,21,0.9)' : 'rgba(248,250,252,0.75)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(vx, vy, viewW * sx, viewH * sy);
  }

  private spawnDustBurst(x: number, y: number, count = 2): void {
    let spawned = 0;
    for (const p of this.dustPool) {
      if (p.active) continue;
      p.active = true;
      p.life = 0;
      p.maxLife = 0.28 + Math.random() * 0.16;
      p.vx = (Math.random() - 0.5) * 34;
      p.vy = (Math.random() - 0.5) * 26;
      p.sprite.setPosition(x + (Math.random() - 0.5) * 8, y + 10);
      p.sprite.setRadius(2.4 + Math.random() * 2.2);
      p.sprite.setFillStyle(Math.random() < 0.5 ? 0xd9f99d : 0xf1f5f9, 0.55);
      p.sprite.setVisible(true);
      spawned += 1;
      if (spawned >= count) break;
    }
  }

  private maybeSpawnFootstepDust(player: PlayerEntity, moved: boolean): void {
    const prev = this.lastFacingByPlayer.get(player.entityId);
    if (moved) {
      if (!prev || !prev.wasMoving) {
        this.spawnDustBurst(player.x, player.y, 2);
      } else {
        const dot = prev.fx * player.facingX + prev.fy * player.facingY;
        if (dot < 0.45) {
          this.spawnDustBurst(player.x, player.y, 2);
        }
      }
    }
    this.lastFacingByPlayer.set(player.entityId, {
      fx: player.facingX,
      fy: player.facingY,
      wasMoving: moved,
    });
  }

  private updateDustPool(deltaSeconds: number): void {
    for (const p of this.dustPool) {
      if (!p.active) continue;
      p.life += deltaSeconds;
      if (p.life >= p.maxLife) {
        p.active = false;
        p.sprite.setVisible(false);
        continue;
      }
      const t = p.life / p.maxLife;
      p.sprite.x += p.vx * deltaSeconds;
      p.sprite.y += p.vy * deltaSeconds;
      p.sprite.setScale(1 + t * 0.9);
      p.sprite.setAlpha((1 - t) * 0.5);
    }
  }

  private triggerGoalNetRipple(side: 'top' | 'bottom'): void {
    this.goalNetRippleSide = side;
    this.goalNetRippleStart = this.time.now;
  }

  private updateGoalNetRipple(now: number): void {
    if (!this.goalNetRippleSide) return;
    const elapsed = (now - this.goalNetRippleStart) / 1000;
    if (elapsed >= 1.1) {
      this.goalNetRippleSide = null;
      this.redrawGoalNets(0);
      return;
    }
    this.redrawGoalNets(elapsed);
  }

  private redrawGoalNets(rippleElapsed: number): void {
    if (!this.goalNetGraphics) return;
    this.goalNetGraphics.clear();
    const { fieldX, fieldY, fieldWidth, fieldHeight, goalWidth, goalDepth } = VERTICAL_PITCH;
    const cx = fieldX + fieldWidth / 2;
    const bottomY = fieldY + fieldHeight;
    const goalLeft = cx - goalWidth / 2;

    const drawNet = (gx: number, gy: number, side: 'top' | 'bottom'): void => {
      const active = this.goalNetRippleSide === side && rippleElapsed > 0;
      const damp = active ? Math.exp(-rippleElapsed * 2.6) : 0;
      const amp = active ? 7.5 * damp : 0;
      this.goalNetGraphics.lineStyle(1.6, active ? 0xf8fafc : COLORS.goalNetGrid, active ? 0.65 : 0.36);
      const cellSize = 18;
      for (let dx = cellSize; dx < goalWidth; dx += cellSize) {
        const wave = amp * Math.sin(rippleElapsed * 28 + dx * 0.08);
        this.goalNetGraphics.beginPath();
        this.goalNetGraphics.moveTo(gx + dx, gy);
        this.goalNetGraphics.lineTo(gx + dx + wave * 0.5, gy + goalDepth * 0.5 + wave);
        this.goalNetGraphics.lineTo(gx + dx, gy + goalDepth);
        this.goalNetGraphics.strokePath();
      }
      for (let dy = cellSize; dy < goalDepth; dy += cellSize) {
        const wave = amp * Math.cos(rippleElapsed * 24 + dy * 0.12);
        this.goalNetGraphics.beginPath();
        this.goalNetGraphics.moveTo(gx, gy + dy);
        this.goalNetGraphics.lineTo(gx + goalWidth * 0.5, gy + dy + wave);
        this.goalNetGraphics.lineTo(gx + goalWidth, gy + dy);
        this.goalNetGraphics.strokePath();
      }
    };

    drawNet(goalLeft, fieldY - goalDepth, 'top');
    drawNet(goalLeft, bottomY, 'bottom');
  }

  private orientTeammatesToScorer(scorer: PlayerEntity): void {
    const squad = scorer.team === 'player' ? this.bluePlayers : this.redPlayers;
    for (const mate of squad) {
      if (mate === scorer || mate.role === 'POR') continue;
      const dx = scorer.x - mate.x;
      const dy = scorer.y - mate.y;
      const d = Math.hypot(dx, dy);
      if (d > 10 && d < 360) {
        mate.facingX = dx / d;
        mate.facingY = dy / d;
        mate.setPosition(mate.x + (dx / d) * 14, mate.y + (dy / d) * 14);
      }
    }
  }

  private strokePolyline(
    g: Phaser.GameObjects.Graphics,
    points: Vec2[],
    lineWidth: number,
    color: number,
    alpha: number,
  ): void {
    g.lineStyle(lineWidth, color, alpha);
    g.beginPath();
    g.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      g.lineTo(points[i].x, points[i].y);
    }
    g.strokePath();
  }

  private updateMatchClock(deltaSeconds: number): void {
    if (!this.topHud || this.remainingSeconds <= 0) {
      return;
    }

    this.remainingSeconds = Math.max(0, this.remainingSeconds - deltaSeconds);
    const wholeSeconds = Math.ceil(this.remainingSeconds);
    if (wholeSeconds !== this.lastDisplayedSecond) {
      this.lastDisplayedSecond = wholeSeconds;
      this.topHud.setTime(wholeSeconds);
    }

    if (this.remainingSeconds <= 0) {
      this.handleEndOfHalf();
    }
  }

  private handleEndOfHalf(): void {
    this.pauseForDuel();
    audioManager.playSfx('whistle_end');
    const homeName = this.activeMatchSetup?.homeTeamName ?? 'RAIMON';
    const awayName = this.activeMatchSetup?.awayTeamName ?? 'SELECCIÓN';
    const stats = this.getMatchStatsSnapshot();

    if (this.currentHalf === 1) {
      this.deadBallPhase = 'halftime';
      this.deadBallKickoffTeam = 'rival';
      this.syncBenchButtonLock();
      this.topHud?.setStatus(
        '¡Descanso! Revisa las estadísticas y haz cambios o cambia de formación antes de la 2.ª parte.',
      );
      this.duelOverlay?.showHalftimeScreen(
        homeName,
        awayName,
        this.homeScore,
        this.awayScore,
        () => this.openBenchOverlay('halftime'),
        () => this.startSecondHalf(),
        this.onReturnToMenuCallback ?? undefined,
        stats,
      );
      return;
    }

    // Si acaba empatado al final de la 2ª parte, ofrecer prórroga opcional de 1 minuto o finalizar empate
    if (!this.isExtraTime && this.homeScore === this.awayScore) {
      this.deadBallPhase = 'none';
      this.syncBenchButtonLock();
      this.topHud?.setStatus(
        `¡Empate ${this.homeScore}-${this.awayScore}! Puedes jugar una prórroga de 1 min o finalizar el empate.`,
      );
      this.duelOverlay?.showFullTimeScreen(
        homeName,
        awayName,
        this.homeScore,
        this.awayScore,
        () => this.rematchCurrentSetup(),
        {
          stats,
          isExtraTime: false,
          onStartExtraTime: () => this.startExtraTime(),
          onFinalizeDraw: () => this.finalizeMatchOutcome(),
          onReturnToMenu: this.onReturnToMenuCallback ?? undefined,
        },
      );
      return;
    }

    this.finalizeMatchOutcome();
  }

  private rematchCurrentSetup(): void {
    this.deadBallPhase = 'none';
    this.syncBenchButtonLock();
    this.isDuelActive = false;
    if (this.activeMatchSetup) {
      this.applyPreparedMatchSetup(this.activeMatchSetup);
    } else {
      this.applyMatchSetup(this.activePresetId);
    }
  }

  private finalizeMatchOutcome(): void {
    this.deadBallPhase = 'none';
    this.syncBenchButtonLock();
    const homeName = this.activeMatchSetup?.homeTeamName ?? 'RAIMON';
    const awayName = this.activeMatchSetup?.awayTeamName ?? 'SELECCIÓN';
    const stats = this.getMatchStatsSnapshot();
    const outcome = this.onMatchFinishedCallback?.(
      this.homeScore,
      this.awayScore,
      Array.from(this.participatedBlueRomIds),
    );
    this.topHud?.setStatus(
      `¡Final del partido! ${homeName} ${this.homeScore} - ${this.awayScore} ${awayName}`,
    );
    this.duelOverlay?.showFullTimeScreen(
      homeName,
      awayName,
      this.homeScore,
      this.awayScore,
      () => this.rematchCurrentSetup(),
      {
        stats,
        isExtraTime: this.isExtraTime,
        rewardPoints: outcome?.rewardPoints ?? 0,
        expPerPlayer: outcome?.expPerPlayer ?? 0,
        leveledUpCount: outcome?.leveledUpRomIds.length ?? 0,
        onReturnToMenu: this.onReturnToMenuCallback ?? undefined,
      },
    );
  }

  private drawVerticalPitch(g: Phaser.GameObjects.Graphics): void {
    const {
      worldWidth,
      worldHeight,
      fieldX,
      fieldY,
      fieldWidth,
      fieldHeight,
      stripes,
      centerCircleRadius,
      penaltyAreaWidth,
      penaltyAreaDepth,
      goalAreaWidth,
      goalAreaDepth,
      penaltySpotOffset,
      cornerRadius,
      goalWidth,
      goalDepth,
    } = VERTICAL_PITCH;

    const cx = fieldX + fieldWidth / 2;
    const cy = fieldY + fieldHeight / 2;
    const rightX = fieldX + fieldWidth;
    const bottomY = fieldY + fieldHeight;

    // 1. Fondo exterior de césped cubriendo todo el mundo 2200x3200
    g.fillStyle(COLORS.apron, 1);
    g.fillRect(0, 0, worldWidth, worldHeight);

    // 2. Franjas horizontales alternas de césped verde
    const stripeHeight = fieldHeight / stripes;
    for (let i = 0; i < stripes; i++) {
      const color = i % 2 === 0 ? COLORS.turfDark : COLORS.turfLight;
      g.fillStyle(color, 1);
      g.fillRect(fieldX, fieldY + i * stripeHeight, fieldWidth, stripeHeight);
    }

    // 3. Portería rival arriba y portería del jugador abajo
    const goalLeft = cx - goalWidth / 2;
    this.drawHorizontalGoal(g, goalLeft, fieldY - goalDepth, goalWidth, goalDepth, 'top');
    this.drawHorizontalGoal(g, goalLeft, bottomY, goalWidth, goalDepth, 'bottom');

    // 4. Líneas blancas reglamentarias
    g.lineStyle(5, COLORS.line, 0.95);
    g.strokeRect(fieldX, fieldY, fieldWidth, fieldHeight);

    g.beginPath();
    g.moveTo(fieldX, cy);
    g.lineTo(rightX, cy);
    g.strokePath();

    g.strokeCircle(cx, cy, centerCircleRadius);
    g.fillStyle(COLORS.line, 0.95);
    g.fillCircle(cx, cy, 9);

    const penaltyLeft = cx - penaltyAreaWidth / 2;
    g.strokeRect(penaltyLeft, fieldY, penaltyAreaWidth, penaltyAreaDepth);
    g.strokeRect(penaltyLeft, bottomY - penaltyAreaDepth, penaltyAreaWidth, penaltyAreaDepth);

    const goalAreaLeft = cx - goalAreaWidth / 2;
    g.strokeRect(goalAreaLeft, fieldY, goalAreaWidth, goalAreaDepth);
    g.strokeRect(goalAreaLeft, bottomY - goalAreaDepth, goalAreaWidth, goalAreaDepth);

    const topPenaltyY = fieldY + penaltySpotOffset;
    const bottomPenaltyY = bottomY - penaltySpotOffset;
    g.fillCircle(cx, topPenaltyY, 7);
    g.fillCircle(cx, bottomPenaltyY, 7);

    const arcHalfAngle = Math.acos((penaltyAreaDepth - penaltySpotOffset) / centerCircleRadius);

    g.beginPath();
    g.arc(
      cx,
      topPenaltyY,
      centerCircleRadius,
      Math.PI / 2 - arcHalfAngle,
      Math.PI / 2 + arcHalfAngle,
      false,
    );
    g.strokePath();

    g.beginPath();
    g.arc(
      cx,
      bottomPenaltyY,
      centerCircleRadius,
      -Math.PI / 2 - arcHalfAngle,
      -Math.PI / 2 + arcHalfAngle,
      false,
    );
    g.strokePath();

    g.beginPath();
    g.arc(fieldX, fieldY, cornerRadius, 0, Math.PI / 2, false);
    g.strokePath();

    g.beginPath();
    g.arc(rightX, fieldY, cornerRadius, Math.PI / 2, Math.PI, false);
    g.strokePath();

    g.beginPath();
    g.arc(rightX, bottomY, cornerRadius, Math.PI, Math.PI * 1.5, false);
    g.strokePath();

    g.beginPath();
    g.arc(fieldX, bottomY, cornerRadius, -Math.PI / 2, 0, false);
    g.strokePath();

    g.fillStyle(COLORS.goalPost, 1);
    const postRadius = 7;
    g.fillCircle(goalLeft, fieldY, postRadius);
    g.fillCircle(goalLeft + goalWidth, fieldY, postRadius);
    g.fillCircle(goalLeft, bottomY, postRadius);
    g.fillCircle(goalLeft + goalWidth, bottomY, postRadius);
  }

  private drawHorizontalGoal(
    g: Phaser.GameObjects.Graphics,
    gx: number,
    gy: number,
    width: number,
    depth: number,
    side: 'top' | 'bottom',
  ): void {
    g.fillStyle(COLORS.goalNetBg, 0.36);
    g.fillRect(gx, gy, width, depth);

    g.lineStyle(6, COLORS.goalPost, 1);
    g.beginPath();
    if (side === 'top') {
      g.moveTo(gx, gy + depth);
      g.lineTo(gx, gy);
      g.lineTo(gx + width, gy);
      g.lineTo(gx + width, gy + depth);
    } else {
      g.moveTo(gx, gy);
      g.lineTo(gx, gy + depth);
      g.lineTo(gx + width, gy + depth);
      g.lineTo(gx + width, gy);
    }
    g.strokePath();
  }
}
