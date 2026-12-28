import Phaser from 'phaser';
import {
  applyDuelResourceCosts,
  applyShotDuelResourceCosts,
  chooseKeeperAction,
  chooseRivalAttackAction,
  chooseRivalDuelAction,
  getHissatsuDisplayName,
  resolveDuel,
  resolveShotDuel,
} from '../core/duelEngine';
import type { DuelChoice, Hissatsu, ShotChoice } from '../core/duelEngine';
import { defaultHissatsuProgress } from '../core/hissatsuProgress';
import type { HissatsuUseResult } from '../core/hissatsuProgress';
import {
  PLAYABLE_BOUNDS,
  VERTICAL_PITCH,
  clamp,
  clampPoint,
  distanceBetween,
} from '../core/matchTypes';
import type { RectBounds, Vec2 } from '../core/matchTypes';
import {
  createPvpPresetMatch,
  getPlayerSpriteUrl,
  loadRomDatabase,
  loadRomSpriteManifest,
} from '../data/romDatabase';
import type {
  PvpMatchSetup,
  PvpPlayerBlueprint,
  PvpPresetId,
  RomDatabase,
  RomSpriteManifest,
  SpriteAnimName,
} from '../data/romDatabase';
import type { DuelOverlay } from '../ui/DuelOverlay';
import type { TopScreenHud } from '../ui/TopScreenHud';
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
const PATH_SAMPLE_DISTANCE = 12;
const GOAL_CLICK_MARGIN = 35;

const MAX_PASS_RANGE = 320;
const PASS_MAGNET_RADIUS = 78;
const BALL_PICKUP_RADIUS = 26;
const BALL_FRICTION_RATE = 2.2;
const GK_AUTO_PASS_DELAY_MS = 300;

// Velocidades automáticas equilibradas para el campo compacto 1500x2100
const AUTO_ADVANCE_SPEED_PX = 38;
const TEAMMATE_SUPPORT_SPEED_PX = 34;
const TEAMMATE_CATCHUP_SPEED_PX = 48;
const LOOSE_BALL_CHASE_SPEED_PX = 96;
const RIVAL_ZONE_SPEED_PX = 32;
const RIVAL_CATCHUP_SPEED_PX = 44;
const RIVAL_PRESS_SPEED_PX = 76;
const RIVAL_CARRY_SPEED_PX = 46;
const RIVAL_PRESS_RADIUS = 330;
const RIVAL_SHOT_ZONE_DEPTH = 260;

const DUEL_TRIGGER_DISTANCE = 44;
const COUNTER_WINDOW_MS = 1000;
const DUEL_RESULT_DISPLAY_MS = 2000;
const GOAL_CELEBRATION_DISPLAY_MS = 2100;
const WINNER_IMMUNITY_MS = 2800;
const LOSER_STUN_MS = 2200;
const BASE_CAMERA_ZOOM = 1.25;

const PITCH_LEFT = VERTICAL_PITCH.fieldX;
const PITCH_RIGHT = VERTICAL_PITCH.fieldX + VERTICAL_PITCH.fieldWidth;
const PITCH_CX = VERTICAL_PITCH.fieldX + VERTICAL_PITCH.fieldWidth / 2;
const PITCH_CY = VERTICAL_PITCH.fieldY + VERTICAL_PITCH.fieldHeight / 2;
const PITCH_TOP = VERTICAL_PITCH.fieldY;
const PITCH_BOTTOM = VERTICAL_PITCH.fieldY + VERTICAL_PITCH.fieldHeight;

const BLUE_GK_BOUNDS: RectBounds = {
  minX: PITCH_CX - VERTICAL_PITCH.goalAreaWidth / 2 + 24,
  maxX: PITCH_CX + VERTICAL_PITCH.goalAreaWidth / 2 - 24,
  minY: PITCH_BOTTOM - VERTICAL_PITCH.goalAreaDepth + 20,
  maxY: PITCH_BOTTOM - 28,
};

const RED_GK_BOUNDS: RectBounds = {
  minX: PITCH_CX - VERTICAL_PITCH.goalAreaWidth / 2 + 24,
  maxX: PITCH_CX + VERTICAL_PITCH.goalAreaWidth / 2 - 24,
  minY: PITCH_TOP + 28,
  maxY: PITCH_TOP + VERTICAL_PITCH.goalAreaDepth - 20,
};

export class MatchScene extends Phaser.Scene {
  private bluePlayers: PlayerEntity[] = [];
  private redPlayers: PlayerEntity[] = [];
  private allPlayers: PlayerEntity[] = [];
  private blueKeeper!: PlayerEntity;
  private redKeeper!: PlayerEntity;
  private selectedPlayer!: PlayerEntity;

  private ball!: Phaser.GameObjects.Container;
  private ballGraphic!: Phaser.GameObjects.Graphics;
  private ballCarrier: PlayerEntity | null = null;
  private ballVx = 0;
  private ballVy = 0;
  private lastPasser: PlayerEntity | null = null;
  private passIgnoreUntil = 0;
  private gkPassScheduledAt: number | null = null;

  private cameraTarget: Phaser.GameObjects.GameObject | null = null;
  private isFreeCameraActive = false;
  private isFreeCameraDragging = false;
  private cameraPanLastScreen: Vec2 = { x: 0, y: 0 };

  private pathGraphics!: Phaser.GameObjects.Graphics;
  private passAimGraphics!: Phaser.GameObjects.Graphics;
  private aimMode: AimMode = 'none';
  private dragCandidatePlayer: PlayerEntity | null = null;
  private draftPath: Vec2[] = [];
  private routeDragLength = 0;
  private passAimWorld: Vec2 = { x: PITCH_CX, y: PITCH_CY };

  private isDuelActive = false;
  private isMatchReady = false;
  private isSceneShutdown = false;
  private romDb: RomDatabase | null = null;
  private spriteManifest: RomSpriteManifest | null = null;
  private activePresetId: PvpPresetId = 'balanced';
  private activeMatchSetup: PvpMatchSetup | null = null;
  private setupToken = 0;
  private readonly hissatsuProgress = defaultHissatsuProgress;
  private homeScore = 0;
  private awayScore = 0;

  private dribblePhase = 0;
  private remainingSeconds = 30 * 60;
  private lastDisplayedSecond = 30 * 60;
  private topHud: TopScreenHud | null = null;
  private duelOverlay: DuelOverlay | null = null;

  constructor() {
    super({ key: 'MatchScene' });
  }

  public create(): void {
    this.isSceneShutdown = false;
    this.isMatchReady = false;

    const hudCandidate = this.registry.get('topHud') as TopScreenHud | undefined;
    const overlayCandidate = this.registry.get('duelOverlay') as DuelOverlay | undefined;
    const romDbPromise = this.registry.get('romDbPromise') as Promise<RomDatabase | null> | undefined;
    const spriteManifestPromise = this.registry.get('spriteManifestPromise') as
      | Promise<RomSpriteManifest | null>
      | undefined;
    this.topHud = hudCandidate ?? null;
    this.duelOverlay = overlayCandidate ?? null;

    // 1. Dibujar el campo vertical de 2200x3200
    const pitchGraphics = this.add.graphics();
    pitchGraphics.setDepth(0);
    this.drawVerticalPitch(pitchGraphics);

    // 2. Capas gráficas para rutas amarillas y apuntado de pase azul/rojo
    this.pathGraphics = this.add.graphics();
    this.pathGraphics.setDepth(10);

    this.passAimGraphics = this.add.graphics();
    this.passAimGraphics.setDepth(12);

    this.ball = this.createBall(PITCH_CX, PITCH_CY);
    this.ball.setScale(0.82);
    this.ball.setDepth(25);

    // 3. Configurar cámara con límites del campo compacto y zoom base 1.25
    this.cameras.main.setBounds(0, 0, VERTICAL_PITCH.worldWidth, VERTICAL_PITCH.worldHeight);
    this.applyResponsiveCameraZoom(this.scale.width, this.scale.height);
    this.cameras.main.centerOn(PITCH_CX, PITCH_CY);

    // Desactivar menú contextual en el canvas para cámara libre con clic derecho
    this.input.mouse?.disableContextMenu();
    const handleSpaceKey = (): void => {
      if (this.isFreeCameraActive) {
        this.releaseFreeCamera();
      }
    };
    this.input.keyboard?.on('keydown-SPACE', handleSpaceKey);

    this.scale.on('resize', this.handleScaleResize, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.isSceneShutdown = true;
      this.scale.off('resize', this.handleScaleResize, this);
      this.input.keyboard?.off('keydown-SPACE', handleSpaceKey);
      this.duelOverlay?.close();
      this.topHud?.hideDuel();
      this.topHud?.setFreeCameraActive(false);
    });

    // 4. Selector rápido entre presets PvP (`Equilibrado` / `Top/Roto`)
    this.topHud?.onPresetChange((presetId) => {
      this.switchPreset(presetId);
    });

    // 5. Configurar controles: 1º Clic portería (Tiro), 2º Jugador azul (Ruta), 3º Césped (Pase)
    this.setupControls();

    // 6. Cargar base de datos real de la ROM y manifiesto de sprites chibi
    void Promise.all([
      romDbPromise ?? loadRomDatabase(),
      spriteManifestPromise ?? loadRomSpriteManifest(),
    ]).then(([db, manifest]) => {
      if (this.isSceneShutdown) {
        return;
      }
      this.romDb = db;
      this.spriteManifest = manifest;
      this.applyMatchSetup(this.activePresetId);
    });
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
    const token = ++this.setupToken;
    this.isMatchReady = false;

    const setup = createPvpPresetMatch(this.romDb, presetId, {
      playerProgressManager: this.hissatsuProgress,
    });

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
      collect(setup.redSquad, 'away');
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
      this.load.start();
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
    this.remainingSeconds = 30 * 60;
    this.lastDisplayedSecond = 30 * 60;
    this.ballCarrier = null;
    this.ballVx = 0;
    this.ballVy = 0;
    this.lastPasser = null;
    this.gkPassScheduledAt = null;
    this.aimMode = 'none';
    this.dragCandidatePlayer = null;
    this.draftPath = [];
    this.pathGraphics.clear();
    this.passAimGraphics.clear();
    this.ball.setPosition(PITCH_CX, PITCH_CY);

    const initialSelected = this.pickDefaultSelectedPlayer();
    this.setSelectedPlayer(initialSelected);
    this.cameraTarget = null;
    this.cameras.main.centerOn(initialSelected.x, initialSelected.y);
    this.setCameraFollowTarget(initialSelected);

    this.topHud?.setTeamNames(setup.homeTeamName, setup.awayTeamName);
    this.topHud?.setScore(this.homeScore, this.awayScore);
    this.topHud?.setTime(this.remainingSeconds);
    this.topHud?.setPresetState(setup.presetId, setup.subtitle, setup.usedRomData);
    this.topHud?.setSelectedPlayer(initialSelected.profile);
    this.topHud?.setFreeCameraActive(false);
    this.topHud?.setStatus(
      'Clic izq.+arrastrar: ruta · Clic césped: pase · Clic der.+arrastrar: cámara libre.',
    );

    this.isFreeCameraActive = false;
    this.isFreeCameraDragging = false;
    this.isMatchReady = true;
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
    // Pausar completamente la acción mientras cargan los datos o haya un duelo en curso
    if (!this.isMatchReady || this.isDuelActive) {
      return;
    }

    const now = this.time.now;
    const deltaSeconds = Math.min(delta / 1000, 0.05);

    // Si un portero tiene el balón, ejecuta su pase automático tras 300ms
    this.updateGoalkeeperAutoPass(now);

    // Si el balón está suelto, el jugador más cercano de cada equipo corre a por él
    const blueLooseBallChaser =
      this.ballCarrier === null
        ? this.findClosestLooseBallChaser(this.bluePlayers, now, true)
        : null;
    const redLooseBallChaser =
      this.ballCarrier === null
        ? this.findClosestLooseBallChaser(this.redPlayers, now, false)
        : null;

    // Determinar qué único rival rojo presiona al portador del balón
    const pressingRival = this.findPressingRival(now);

    // Actualizar equipo azul (11 jugadores con basculación en bloque)
    let carrierMoved = false;
    for (const blue of this.bluePlayers) {
      const bounds = blue.role === 'POR' ? BLUE_GK_BOUNDS : PLAYABLE_BOUNDS;
      if (blue.role === 'POR') {
        blue.clearManualPath();
      }
      const autoTarget = blue.hasManualPath()
        ? null
        : this.computeBlueAutoTarget(blue, blueLooseBallChaser);
      const moved = blue.updateEntity(deltaSeconds, bounds, now, autoTarget);
      if (this.ballCarrier === blue) {
        carrierMoved = moved;
      }
      blue.setDepth(20 + blue.y * 0.01);
    }

    // Actualizar equipo rojo (11 jugadores con basculación en bloque)
    for (const red of this.redPlayers) {
      const bounds = red.role === 'POR' ? RED_GK_BOUNDS : PLAYABLE_BOUNDS;
      if (red.role === 'POR') {
        red.clearManualPath();
      }
      const autoTarget = this.computeRedAutoTarget(red, pressingRival, redLooseBallChaser);
      const moved = red.updateEntity(deltaSeconds, bounds, now, autoTarget);
      if (this.ballCarrier === red) {
        carrierMoved = moved;
      }
      red.setDepth(20 + red.y * 0.01);
    }

    // Física del balón libre (pase con fricción) o conducción pegada a los pies
    this.updateBall(deltaSeconds, carrierMoved, now);

    // Comprobar disparo de duelo (única forma de cambiar posesión si alguien tiene el balón)
    this.checkDuelTrigger(now);

    // Cámara sigue suavemente al portador/balón salvo mientras el usuario usa cámara libre
    this.updateCameraFollow();

    // Redibujar rutas amarillas y línea azul/roja de rango de pase
    this.renderRouteLines();
    this.renderPassAimLine(now);

    // Actualizar temporizador "Time Limit" en el HUD superior
    this.updateMatchClock(deltaSeconds);
  }

  private setSelectedPlayer(player: PlayerEntity): void {
    this.selectedPlayer = player;
    for (const blue of this.bluePlayers) {
      blue.setSelected(blue === player);
    }
    this.topHud?.setSelectedPlayer(player.profile);
  }

  private assignBallCarrier(player: PlayerEntity, now: number): void {
    const previousCarrier = this.ballCarrier;
    this.ballCarrier = player;
    this.ballVx = 0;
    this.ballVy = 0;
    this.lastPasser = null;

    if (previousCarrier !== player && this.isFreeCameraActive && !this.isFreeCameraDragging) {
      this.releaseFreeCamera();
    }

    if (player.team === 'player' && player.role !== 'POR') {
      this.setSelectedPlayer(player);
    }

    if (player.role === 'POR') {
      player.clearManualPath();
      this.gkPassScheduledAt = now + GK_AUTO_PASS_DELAY_MS;
    } else {
      this.gkPassScheduledAt = null;
    }
  }

  private releaseFreeCamera(): void {
    this.isFreeCameraDragging = false;
    this.isFreeCameraActive = false;
    this.cameraTarget = null;
    this.topHud?.setFreeCameraActive(false);
    this.updateCameraFollow();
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

  private updateGoalkeeperAutoPass(now: number): void {
    if (!this.ballCarrier || this.ballCarrier.role !== 'POR') {
      this.gkPassScheduledAt = null;
      return;
    }

    if (this.gkPassScheduledAt === null) {
      this.gkPassScheduledAt = now + GK_AUTO_PASS_DELAY_MS;
      return;
    }

    if (now < this.gkPassScheduledAt) {
      return;
    }

    const keeper = this.ballCarrier;
    const teammates = (keeper.team === 'player' ? this.bluePlayers : this.redPlayers).filter(
      (p) => p !== keeper && p.role !== 'POR' && !p.isStunned(now),
    );
    const opponents = keeper.team === 'player' ? this.redPlayers : this.bluePlayers;

    if (teammates.length === 0) {
      return;
    }

    // Elegir al compañero de campo más cercano y mejor desmarcado
    let bestMate = teammates[0];
    let bestScore = Number.POSITIVE_INFINITY;

    for (const mate of teammates) {
      const distFromKeeper = distanceBetween({ x: keeper.x, y: keeper.y }, { x: mate.x, y: mate.y });
      let minOpponentDist = Number.POSITIVE_INFINITY;
      for (const opp of opponents) {
        const d = distanceBetween({ x: mate.x, y: mate.y }, { x: opp.x, y: opp.y });
        if (d < minOpponentDist) {
          minOpponentDist = d;
        }
      }
      // Preferir cercanía y bonificar espacio libre respecto a rivales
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
      Math.max(MAX_PASS_RANGE, 480),
    );
  }

  private computeBlueAutoTarget(
    player: PlayerEntity,
    looseBallChaser: PlayerEntity | null,
  ): AutoMoveTarget | null {
    // Portero azul fijo dentro de su área pequeña y nunca avanza con el balón
    if (player.role === 'POR') {
      if (this.ballCarrier === player) {
        return null;
      }
      return {
        x: clamp(player.homeX + (this.ball.x - PITCH_CX) * 0.14, BLUE_GK_BOUNDS.minX, BLUE_GK_BOUNDS.maxX),
        y: clamp(player.homeY, BLUE_GK_BOUNDS.minY, BLUE_GK_BOUNDS.maxY),
        speedPxPerSec: TEAMMATE_SUPPORT_SPEED_PX,
      };
    }

    // Portador azul sin ruta manual: avanza pausado hacia portería rival
    if (this.ballCarrier === player) {
      return {
        x: PITCH_CX,
        y: PITCH_TOP + 110,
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

    // Basculación táctica en bloque: todo el 11v11 sube y baja en bloque según la Y del balón
    const ballShiftY = this.ball.y - PITCH_CY;
    const shiftFactor = this.ballCarrier?.team === 'player' ? 0.66 : 0.56;
    const targetX = clamp(
      player.homeX + (this.ball.x - PITCH_CX) * 0.14,
      PITCH_LEFT + 38,
      PITCH_RIGHT - 38,
    );
    const targetY = clamp(
      player.homeY + ballShiftY * shiftFactor,
      PITCH_TOP + 120,
      PITCH_BOTTOM - 135,
    );
    const dist = distanceBetween({ x: player.x, y: player.y }, { x: targetX, y: targetY });
    return {
      x: targetX,
      y: targetY,
      speedPxPerSec: dist > 170 ? TEAMMATE_CATCHUP_SPEED_PX : TEAMMATE_SUPPORT_SPEED_PX,
    };
  }

  private findPressingRival(now: number): PlayerEntity | null {
    if (this.ballCarrier !== null && this.ballCarrier.team === 'rival') {
      return null;
    }

    const targetPos: Vec2 = this.ballCarrier
      ? { x: this.ballCarrier.x, y: this.ballCarrier.y }
      : { x: this.ball.x, y: this.ball.y };

    let closest: PlayerEntity | null = null;
    let closestDist = RIVAL_PRESS_RADIUS;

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

  private computeRedAutoTarget(
    rival: PlayerEntity,
    pressingRival: PlayerEntity | null,
    looseBallChaser: PlayerEntity | null,
  ): AutoMoveTarget | null {
    // Portero rival fijo dentro de su área pequeña y nunca avanza con el balón
    if (rival.role === 'POR') {
      if (this.ballCarrier === rival) {
        return null;
      }
      return {
        x: clamp(rival.homeX + (this.ball.x - PITCH_CX) * 0.14, RED_GK_BOUNDS.minX, RED_GK_BOUNDS.maxX),
        y: clamp(rival.homeY, RED_GK_BOUNDS.minY, RED_GK_BOUNDS.maxY),
        speedPxPerSec: RIVAL_ZONE_SPEED_PX,
      };
    }

    // Si este rival lleva el balón, avanza hacia la portería azul (abajo)
    if (this.ballCarrier === rival) {
      return {
        x: PITCH_CX,
        y: PITCH_BOTTOM - 135,
        speedPxPerSec: RIVAL_CARRY_SPEED_PX,
      };
    }

    // Si el balón está suelto, el rival más cercano corre a por él
    if (this.ballCarrier === null && rival === looseBallChaser) {
      return {
        x: this.ball.x,
        y: this.ball.y,
        speedPxPerSec: RIVAL_PRESS_SPEED_PX,
      };
    }

    // Solo el rival más cercano dentro del radio de acción presiona al portador
    if (rival === pressingRival) {
      const chaseX = this.ballCarrier ? this.ballCarrier.x : this.ball.x;
      const chaseY = this.ballCarrier ? this.ballCarrier.y : this.ball.y;
      return {
        x: chaseX,
        y: chaseY,
        speedPxPerSec: RIVAL_PRESS_SPEED_PX,
      };
    }

    // Resto del bloque rival bascula manteniendo su formación
    const ballShiftY = this.ball.y - PITCH_CY;
    const shiftFactor = this.ballCarrier?.team === 'rival' ? 0.64 : 0.54;
    const targetX = clamp(
      rival.homeX + (this.ball.x - PITCH_CX) * 0.14,
      PITCH_LEFT + 38,
      PITCH_RIGHT - 38,
    );
    const targetY = clamp(
      rival.homeY + ballShiftY * shiftFactor,
      PITCH_TOP + 135,
      PITCH_BOTTOM - 120,
    );
    const dist = distanceBetween({ x: rival.x, y: rival.y }, { x: targetX, y: targetY });
    return {
      x: targetX,
      y: targetY,
      speedPxPerSec: dist > 170 ? RIVAL_CATCHUP_SPEED_PX : RIVAL_ZONE_SPEED_PX,
    };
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

    this.duelOverlay.openCommandMenu(userEntity.profile, userTechType, (userChoice) => {
      const rivalChoice =
        userRole === 'attacker'
          ? chooseRivalDuelAction(rivalEntity.profile)
          : chooseRivalAttackAction(rivalEntity.profile);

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
        );
        return;
      }

      const atkChoice = userRole === 'attacker' ? userChoice : rivalChoice;
      const defChoice = userRole === 'attacker' ? rivalChoice : userChoice;
      this.completeFieldDuel(attacker, defender, atkChoice, defChoice, userRole);
    });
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

  private completeFieldDuel(
    attacker: PlayerEntity,
    defender: PlayerEntity,
    attackerChoice: DuelChoice,
    defenderChoice: DuelChoice,
    userRole: 'attacker' | 'defender',
  ): void {
    const result = resolveDuel(
      attacker.profile,
      defender.profile,
      attackerChoice,
      defenderChoice,
    );

    applyDuelResourceCosts(attacker.profile, defender.profile, result);

    // Registrar usos reales de supertécnicas del equipo del jugador y comprobar evoluciones
    const usageResults: HissatsuUseResult[] = [];
    if (
      attacker.team === 'player' &&
      attackerChoice.action === 'SUPERTECNICA' &&
      attackerChoice.hissatsu
    ) {
      usageResults.push(this.recordPlayerHissatsuUse(attacker, attackerChoice.hissatsu));
    }
    if (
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
        DUEL_RESULT_DISPLAY_MS,
        finalize,
        usageResults,
      );
    } else {
      finalize();
    }
  }

  private startPlayerShotDuel(shooter: PlayerEntity, keeper: PlayerEntity): void {
    this.pauseForDuel();
    this.setSelectedPlayer(shooter);

    const distanceToGoal = distanceBetween(
      { x: shooter.x, y: shooter.y },
      { x: PITCH_CX, y: PITCH_TOP },
    );

    this.topHud?.showDuel(
      shooter.profile,
      keeper.profile,
      `¡Duelo de Tiro! ${shooter.playerName} dispara contra ${keeper.playerName}.`,
      'TIRADOR',
      'PORTERO',
    );

    if (!this.duelOverlay) {
      this.isDuelActive = false;
      this.topHud?.hideDuel();
      return;
    }

    this.duelOverlay.openShotMenu(shooter.profile, keeper.profile, (shooterChoice) => {
      const keeperChoice = chooseKeeperAction(keeper.profile, shooterChoice.isHissatsu);
      this.completeShotDuel(shooter, keeper, shooterChoice, keeperChoice, distanceToGoal, true);
    });
  }

  private startRivalShotDuel(shooter: PlayerEntity, keeper: PlayerEntity): void {
    this.pauseForDuel();

    const distanceToGoal = distanceBetween(
      { x: shooter.x, y: shooter.y },
      { x: PITCH_CX, y: PITCH_BOTTOM },
    );

    const rivalShotTechs = shooter.profile.hissatsu.filter(
      (h) => h.type === 'TIRO' && shooter.profile.stats.pt >= h.ptCost,
    );
    const strongestShot =
      rivalShotTechs.length > 0
        ? rivalShotTechs.reduce((best, cur) => (cur.basePower > best.basePower ? cur : best))
        : undefined;

    const shooterChoice: ShotChoice =
      strongestShot && Math.random() < 0.68
        ? { isHissatsu: true, hissatsu: strongestShot }
        : { isHissatsu: false };

    const shotLabel =
      shooterChoice.isHissatsu && shooterChoice.hissatsu
        ? getHissatsuDisplayName(shooterChoice.hissatsu)
        : 'Tiro Normal';

    this.topHud?.showDuel(
      keeper.profile,
      shooter.profile,
      `¡Tiro rival! ${shooter.playerName} dispara (${shotLabel}). ¡Elige la parada de ${keeper.shortName}!`,
      'PORTERO',
      'TIRADOR',
    );

    if (!this.duelOverlay) {
      const fallbackKeeperChoice = chooseKeeperAction(keeper.profile, shooterChoice.isHissatsu);
      this.completeShotDuel(shooter, keeper, shooterChoice, fallbackKeeperChoice, distanceToGoal, false);
      return;
    }

    // Control manual total del portero del jugador
    this.duelOverlay.openKeeperMenu(
      keeper.profile,
      shooter.profile,
      shooterChoice,
      (keeperChoice) => {
        this.completeShotDuel(shooter, keeper, shooterChoice, keeperChoice, distanceToGoal, false);
      },
    );
  }

  private completeShotDuel(
    shooter: PlayerEntity,
    keeper: PlayerEntity,
    shooterChoice: ShotChoice,
    keeperChoice: ShotChoice,
    distanceToGoal: number,
    isPlayerShooting: boolean,
  ): void {
    const result = resolveShotDuel(
      shooter.profile,
      keeper.profile,
      shooterChoice,
      keeperChoice,
      distanceToGoal,
    );

    applyShotDuelResourceCosts(shooter.profile, keeper.profile, result);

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
    }

    const userWon = isPlayerShooting ? result.isGoal : !result.isGoal;

    const resumeAfterGoalOrSave = (): void => {
      const resumeNow = this.time.now;
      this.topHud?.hideDuel();
      this.isDuelActive = false;

      if (result.isGoal) {
        this.resetForKickoff(resumeNow);
      } else {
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
        result.isGoal ? 1650 : DUEL_RESULT_DISPLAY_MS,
        finalize,
        usageResults,
      );
    } else {
      finalize();
    }
  }

  private resetForKickoff(now: number): void {
    const blueSpecs = this.activeMatchSetup?.blueSquad ?? [];
    const redSpecs = this.activeMatchSetup?.redSquad ?? [];

    this.bluePlayers.forEach((player, idx) => {
      const spec = blueSpecs[idx];
      if (!spec) {
        return;
      }
      player.clearManualPath();
      player.immuneUntil = now;
      player.stunnedUntil = now;
      player.setPosition(spec.spawnX, spec.spawnY);
    });

    this.redPlayers.forEach((player, idx) => {
      const spec = redSpecs[idx];
      if (!spec) {
        return;
      }
      player.clearManualPath();
      player.immuneUntil = now;
      player.stunnedUntil = now;
      player.setPosition(spec.spawnX, spec.spawnY);
    });

    this.ballCarrier = null;
    this.ballVx = 0;
    this.ballVy = 0;
    this.lastPasser = null;
    this.gkPassScheduledAt = null;
    this.ball.setPosition(PITCH_CX, PITCH_CY);

    const kickoffSelected = this.pickDefaultSelectedPlayer();
    this.setSelectedPlayer(kickoffSelected);
    this.cameras.main.centerOn(kickoffSelected.x, kickoffSelected.y);
    this.setCameraFollowTarget(kickoffSelected);
  }

  private pauseForDuel(): void {
    this.isDuelActive = true;
    this.aimMode = 'none';
    this.dragCandidatePlayer = null;
    this.draftPath = [];
    this.routeDragLength = 0;
    this.pathGraphics.clear();
    this.passAimGraphics.clear();
    this.isFreeCameraDragging = false;
    this.isFreeCameraActive = false;
    this.topHud?.setFreeCameraActive(false);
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

    const shadow = this.add.ellipse(0, 5, 16, 8, 0x000000, 0.35);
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

    this.ballGraphic = gfx;
    container.add([shadow, gfx]);
    return container;
  }

  private findBlueOutfieldPlayerNear(worldPoint: Vec2, maxRadius: number): PlayerEntity | null {
    const now = this.time.now;
    let closest: PlayerEntity | null = null;
    let closestDist = maxRadius;

    for (const blue of this.bluePlayers) {
      if (blue.role === 'POR' || blue.isStunned(now)) {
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
        this.cameraTarget = null;
        this.cameraPanLastScreen = { x: pointer.x, y: pointer.y };
        this.topHud?.setFreeCameraActive(true);
        return;
      }

      if (!pointer.leftButtonDown()) {
        return;
      }

      const now = this.time.now;
      const worldPoint = getWorldPoint(pointer);

      // 1. PRIORIDAD ABSOLUTA: Clic en la portería rival con posesión azul -> Duelo de Tiro
      if (
        this.ballCarrier &&
        this.ballCarrier.team === 'player' &&
        this.ballCarrier.role !== 'POR' &&
        !this.ballCarrier.isStunned(now) &&
        this.isPointInRivalGoal(worldPoint)
      ) {
        this.aimMode = 'none';
        this.dragCandidatePlayer = null;
        this.draftPath = [];
        this.routeDragLength = 0;
        this.passAimGraphics.clear();
        this.startPlayerShotDuel(this.ballCarrier, this.redKeeper);
        return;
      }

      // 2. Clic izquierdo sobre cualquier jugador azul de campo -> Seleccionar / trazar ruta
      const clickedBlue = this.findBlueOutfieldPlayerNear(worldPoint, GRAB_PLAYER_RADIUS);
      if (clickedBlue) {
        this.aimMode = 'route';
        this.dragCandidatePlayer = clickedBlue;
        this.setSelectedPlayer(clickedBlue);
        this.draftPath = [{ x: clickedBlue.x, y: clickedBlue.y }];
        this.routeDragLength = 0;
        return;
      }

      // 3. Clic izquierdo en el césped con posesión azul (fuera del radio del portador) -> Pase
      if (
        this.ballCarrier &&
        this.ballCarrier.team === 'player' &&
        this.ballCarrier.role !== 'POR' &&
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

      // Arrastrar cámara libre con clic derecho
      if (this.isFreeCameraDragging) {
        if (!pointer.rightButtonDown()) {
          this.releaseFreeCamera();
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

      if (!pointer.leftButtonDown()) {
        return;
      }

      if (this.aimMode === 'route' && this.dragCandidatePlayer) {
        const clamped = clampPoint(getWorldPoint(pointer), PLAYABLE_BOUNDS);
        const lastPoint = this.draftPath[this.draftPath.length - 1];
        const segDist = lastPoint ? distanceBetween(lastPoint, clamped) : 0;
        if (!lastPoint || segDist >= PATH_SAMPLE_DISTANCE) {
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
      if (this.isFreeCameraDragging && (!pointer || !pointer.rightButtonDown())) {
        this.releaseFreeCamera();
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
        if (pointer) {
          const clamped = clampPoint(getWorldPoint(pointer), PLAYABLE_BOUNDS);
          const lastPoint = this.draftPath[this.draftPath.length - 1];
          const segDist = lastPoint ? distanceBetween(lastPoint, clamped) : 0;
          if (!lastPoint || segDist >= 6) {
            this.draftPath.push(clamped);
            totalRouteLen += segDist;
          }
        }

        // Solo fijar ruta si hubo un arrastre real (un clic corto encima del jugador solo selecciona)
        if (this.draftPath.length > 1 && totalRouteLen >= ROUTE_DRAG_MIN_PX) {
          routePlayer.setManualPath(this.draftPath.slice(1));
        }
        this.draftPath = [];
        return;
      }

      if (
        currentMode === 'pass' &&
        this.ballCarrier &&
        this.ballCarrier.team === 'player' &&
        this.ballCarrier.role !== 'POR' &&
        !this.ballCarrier.isStunned(now)
      ) {
        const releaseWorld = pointer ? getWorldPoint(pointer) : this.passAimWorld;

        // Comprobar también al soltar si apuntó a la portería rival
        if (this.isPointInRivalGoal(releaseWorld)) {
          this.startPlayerShotDuel(this.ballCarrier, this.redKeeper);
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
          MAX_PASS_RANGE,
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

    // Capar la fuerza máxima del pase a maxRange (420px para pases de campo)
    const effectiveDist = Math.min(rawDist, maxRange);
    const passSpeed = clamp(
      effectiveDist * BALL_FRICTION_RATE + 14,
      220,
      maxRange * BALL_FRICTION_RATE + 14,
    );

    this.ballVx = dirX * passSpeed;
    this.ballVy = dirY * passSpeed;
    this.ballCarrier = null;
    this.lastPasser = passer;
    this.passIgnoreUntil = now + 260;

    const landingPoint: Vec2 = {
      x: this.ball.x + dirX * effectiveDist,
      y: this.ball.y + dirY * effectiveDist,
    };
    const withinRange = rawDist <= maxRange;
    this.spawnPassTargetEffect(landingPoint, snappedToTeammate && withinRange, withinRange);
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

    if (dist <= MAX_PASS_RANGE) {
      // Dentro del alcance efectivo (<= 420px): línea azul limpia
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
      // Supera los 420px: tramo válido en azul hasta el límite y exceso en rojo
      const capX = origin.x + dirX * MAX_PASS_RANGE;
      const capY = origin.y + dirY * MAX_PASS_RANGE;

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
          nextY = clamp(nextY, PLAYABLE_BOUNDS.minY, PLAYABLE_BOUNDS.maxY);
          this.ballVy *= -0.55;
        }

        this.ball.setPosition(nextX, nextY);
        this.ballGraphic.rotation += speed * deltaSeconds * 0.04;

        const damp = Math.exp(-BALL_FRICTION_RATE * deltaSeconds);
        this.ballVx *= damp;
        this.ballVy *= damp;
        if (Math.hypot(this.ballVx, this.ballVy) < 8) {
          this.ballVx = 0;
          this.ballVy = 0;
        }
      }

      this.ball.setDepth(20 + this.ball.y * 0.01 + 0.05);

      let catcher: PlayerEntity | null = null;
      let catcherDist = BALL_PICKUP_RADIUS;

      for (const player of this.allPlayers) {
        if (player.isStunned(now)) {
          continue;
        }
        if (player === this.lastPasser && now < this.passIgnoreUntil) {
          continue;
        }

        const dist = distanceBetween(
          { x: player.x, y: player.y },
          { x: this.ball.x, y: this.ball.y },
        );
        if (dist <= catcherDist) {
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

  private updateCameraFollow(): void {
    if (this.isFreeCameraActive) {
      return;
    }

    if (this.ballCarrier !== null) {
      this.setCameraFollowTarget(this.ballCarrier);
      return;
    }

    const ballSpeed = Math.hypot(this.ballVx, this.ballVy);
    if (ballSpeed > 12) {
      this.setCameraFollowTarget(this.ball);
      return;
    }

    this.setCameraFollowTarget(this.selectedPlayer);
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
    this.cameras.main.setZoom(zoom);
  }

  private setCameraFollowTarget(target: Phaser.GameObjects.GameObject): void {
    if (this.cameraTarget === target) {
      return;
    }

    this.cameraTarget = target;
    this.cameras.main.startFollow(target, true, 0.1, 0.1);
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

    // Ruta en borrador mientras se arrastra desde un jugador azul
    if (this.aimMode === 'route' && this.draftPath.length >= 2) {
      this.drawArrowRoute(this.draftPath, 0.98);
    }
  }

  private drawArrowRoute(points: Vec2[], alpha: number): void {
    this.strokePolyline(this.pathGraphics, points, 5.5, COLORS.pathOutline, alpha * 0.65);
    this.strokePolyline(this.pathGraphics, points, 3.2, COLORS.pathYellow, alpha);

    const end = points[points.length - 1];
    const prev = points[points.length - 2];
    const angle = Math.atan2(end.y - prev.y, end.x - prev.x);
    const headLen = 11;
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

    g.lineStyle(1.5, COLORS.goalNetGrid, 0.35);
    const cellSize = 18;

    for (let dx = cellSize; dx < width; dx += cellSize) {
      g.beginPath();
      g.moveTo(gx + dx, gy);
      g.lineTo(gx + dx, gy + depth);
      g.strokePath();
    }

    for (let dy = cellSize; dy < depth; dy += cellSize) {
      g.beginPath();
      g.moveTo(gx, gy + dy);
      g.lineTo(gx + width, gy + dy);
      g.strokePath();
    }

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
