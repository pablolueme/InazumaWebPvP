import Phaser from 'phaser';
import type { PlayerProfile, PlayerRole } from '../core/duelEngine';
import { clamp, clampPoint, distanceBetween, sanitizeRouteFromOrigin } from '../core/matchTypes';
import type { RectBounds, TeamId, Vec2 } from '../core/matchTypes';
import type { SpriteDirection } from '../data/romDatabase';

export interface PlayerEntityConfig {
  readonly profile: PlayerProfile;
  readonly team: TeamId;
  readonly homeX: number;
  readonly homeY: number;
  readonly spriteKey?: string;
  readonly speed?: number;
  readonly facingX?: number;
  readonly facingY?: number;
}

export interface AutoMoveTarget {
  readonly x: number;
  readonly y: number;
  readonly speedPxPerSec: number;
}

interface KitPalette {
  jersey: number;
  accent: number;
  shorts: number;
  hair: number;
}

const TEAM_PALETTE: Record<TeamId, KitPalette> = {
  player: {
    jersey: 0x2563eb,
    accent: 0xfacc15,
    shorts: 0x1e3a8a,
    hair: 0x1e293b,
  },
  rival: {
    jersey: 0xdc2626,
    accent: 0xfef2f2,
    shorts: 0x7f1d1d,
    hair: 0x3f1d2b,
  },
};

const GK_PALETTE: Record<TeamId, KitPalette> = {
  player: {
    jersey: 0xea580c,
    accent: 0xfef08a,
    shorts: 0x1e3a8a,
    hair: 0x422006,
  },
  rival: {
    jersey: 0x7c3aed,
    accent: 0xf8fafc,
    shorts: 0x3b0764,
    hair: 0x1e1b4b,
  },
};

export class PlayerEntity extends Phaser.GameObjects.Container {
  public readonly entityId: string;
  public readonly playerName: string;
  public readonly shortName: string;
  public role: PlayerRole;
  public profile: PlayerProfile;
  public readonly team: TeamId;
  public homeX: number;
  public homeY: number;
  public readonly moveSpeed: number;
  public readonly spriteKey: string | null;

  public facingX: number;
  public facingY: number;

  public immuneUntil = 0;
  public stunnedUntil = 0;

  private readonly selectionRing: Phaser.GameObjects.Graphics;
  private readonly carrierRing: Phaser.GameObjects.Graphics;
  private readonly passTargetRing: Phaser.GameObjects.Graphics;
  private readonly longShotAura: Phaser.GameObjects.Graphics;
  private readonly furyAura: Phaser.GameObjects.Graphics;
  private readonly immuneRing: Phaser.GameObjects.Graphics;
  private readonly spriteGroup: Phaser.GameObjects.Container;
  private readonly chibiSprite: Phaser.GameObjects.Sprite | null;
  private readonly leftFoot: Phaser.GameObjects.Arc | null;
  private readonly rightFoot: Phaser.GameObjects.Arc | null;
  private readonly selectionArrow: Phaser.GameObjects.Graphics;
  private readonly fatigueIndicator: Phaser.GameObjects.Graphics;
  private readonly stunIndicator: Phaser.GameObjects.Container;
  private readonly keeperTimerContainer: Phaser.GameObjects.Container;
  private readonly keeperTimerBar: Phaser.GameObjects.Graphics;
  private readonly keeperTimerText: Phaser.GameObjects.Text;

  private manualPath: Vec2[] = [];
  private isSelected = false;
  private isCarrier = false;
  private isPassTarget = false;
  private hasLongShotAura = false;
  private hasFuryAura = false;
  private animTime = 0;
  private walkPhase = 0;
  private peDrainAccumulator = 0;
  private lastDirection: SpriteDirection;
  private currentAnimKey: string | null = null;

  constructor(scene: Phaser.Scene, x: number, y: number, config: PlayerEntityConfig) {
    super(scene, x, y);

    this.profile = config.profile;
    this.entityId = config.profile.id;
    this.playerName = config.profile.name;
    this.shortName = config.profile.shortName;
    this.role = config.profile.role;
    this.team = config.team;
    this.homeX = config.homeX;
    this.homeY = config.homeY;
    // Velocidad manual normal (105-115 px/s) ligada a la stat de Rapidez de IE2
    this.moveSpeed = config.speed ?? Math.round(92 + config.profile.stats.rapidez * 0.27);
    this.facingX = config.facingX ?? 0;
    this.facingY = config.facingY ?? (config.team === 'player' ? -1 : 1);
    this.lastDirection = this.computeDirection();

    const hasRealSprite =
      typeof config.spriteKey === 'string' &&
      scene.textures.exists(config.spriteKey) &&
      scene.textures.get(config.spriteKey).frameTotal > 1;
    this.spriteKey = hasRealSprite ? config.spriteKey! : null;

    // Sombra ovalada bajo los pies + aro sutil de bando (Azul = Tu equipo / Rojo = IA Rival)
    const shadow = scene.add.ellipse(0, 11, 26, 10, 0x000000, 0.36);
    const teamRing = scene.add.graphics();
    teamRing.lineStyle(1.8, config.team === 'player' ? 0x38bdf8 : 0xf87171, 0.72);
    teamRing.strokeEllipse(0, 11, 28, 12);

    // Aro amarillo nítido de selección en el césped
    this.selectionRing = scene.add.graphics();
    this.selectionRing.lineStyle(2.8, 0xfacc15, 0.95);
    this.selectionRing.strokeEllipse(0, 11, 36, 16);
    this.selectionRing.lineStyle(1.2, 0xfef9c3, 0.75);
    this.selectionRing.strokeEllipse(0, 11, 41, 19);
    this.selectionRing.setVisible(false);

    // Aro brillante de portador del balón
    this.carrierRing = scene.add.graphics();
    this.carrierRing.lineStyle(2.2, 0x38bdf8, 0.85);
    this.carrierRing.strokeEllipse(0, 11, 32, 14);
    this.carrierRing.setVisible(false);

    // Aro cian de receptor potencial de pase al pasar el ratón
    this.passTargetRing = scene.add.graphics();
    this.passTargetRing.lineStyle(2.6, 0x38bdf8, 0.95);
    this.passTargetRing.strokeEllipse(0, 11, 38, 17);
    this.passTargetRing.fillStyle(0x38bdf8, 0.16);
    this.passTargetRing.fillEllipse(0, 11, 38, 17);
    this.passTargetRing.setVisible(false);

    // Aura/destello sutil naranja bajo los pies cuando tiene técnica [L] pagable
    this.longShotAura = scene.add.graphics();
    this.longShotAura.fillStyle(0xf97316, 0.24);
    this.longShotAura.fillEllipse(0, 11, 42, 18);
    this.longShotAura.lineStyle(1.8, 0xfb923c, 0.9);
    this.longShotAura.strokeEllipse(0, 11, 44, 19);
    this.longShotAura.setVisible(false);

    // Aura encendida de Modo Furia (15s) bajo los pies del equipo activo
    this.furyAura = scene.add.graphics();
    const furyPrimary = config.team === 'player' ? 0xfacc15 : 0xf97316;
    const furyOuter = config.team === 'player' ? 0x38bdf8 : 0xef4444;
    this.furyAura.fillStyle(furyPrimary, 0.26);
    this.furyAura.fillEllipse(0, 11, 46, 20);
    this.furyAura.lineStyle(2.4, furyPrimary, 0.95);
    this.furyAura.strokeEllipse(0, 11, 46, 20);
    this.furyAura.lineStyle(1.4, furyOuter, 0.85);
    this.furyAura.strokeEllipse(0, 11, 52, 23);
    this.furyAura.setVisible(false);

    // Aro brillante de inmunidad (1.5s tras ganar un duelo)
    this.immuneRing = scene.add.graphics();
    this.immuneRing.lineStyle(3, 0x38bdf8, 0.95);
    this.immuneRing.strokeEllipse(0, 11, 42, 19);
    this.immuneRing.setVisible(false);

    // Contenedor visual del chibi (sprite real de la ROM o fallback procedural)
    this.spriteGroup = scene.add.container(0, 0);

    if (this.spriteKey) {
      const sprite = scene.add.sprite(0, 12, this.spriteKey, 0);
      sprite.setOrigin(0.5, 0.94);
      sprite.setScale(1.22);
      sprite.texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
      this.chibiSprite = sprite;
      this.leftFoot = null;
      this.rightFoot = null;
      this.spriteGroup.add(sprite);
      this.playDirectionalAnim(false, 1);
    } else {
      const palette =
        config.profile.role === 'POR' ? GK_PALETTE[config.team] : TEAM_PALETTE[config.team];
      const fallback = this.buildProceduralChibi(scene, palette);
      this.chibiSprite = null;
      this.leftFoot = fallback.leftFoot;
      this.rightFoot = fallback.rightFoot;
      this.spriteGroup.add([fallback.leftFoot, fallback.rightFoot, fallback.body]);
    }

    // Etiqueta compacta con nombre corto bajo los pies para distinguir el 5v5
    const nameLabel = scene.add
      .text(0, 22, this.shortName, {
        fontFamily: 'Segoe UI, sans-serif',
        fontSize: '11px',
        fontStyle: 'bold',
        color: config.team === 'player' ? '#dbeafe' : '#fee2e2',
        stroke: '#090d16',
        strokeThickness: 3,
      })
      .setOrigin(0.5, 0.5);

    // Flechita amarilla flotante encima de la cabeza del jugador seleccionado
    const headTopY = this.chibiSprite ? -29 : -24;
    this.selectionArrow = scene.add.graphics();
    this.selectionArrow.fillStyle(0xfacc15, 1);
    this.selectionArrow.lineStyle(2, 0x713f12, 1);
    this.selectionArrow.beginPath();
    this.selectionArrow.moveTo(0, headTopY);
    this.selectionArrow.lineTo(-6, headTopY - 9);
    this.selectionArrow.lineTo(6, headTopY - 9);
    this.selectionArrow.closePath();
    this.selectionArrow.fillPath();
    this.selectionArrow.strokePath();
    this.selectionArrow.setVisible(false);

    // Gota de sudor compacta junto a la cabeza cuando el PE baja del 50 %
    this.fatigueIndicator = scene.add.graphics();
    this.fatigueIndicator.fillStyle(0x38bdf8, 0.95);
    this.fatigueIndicator.lineStyle(1.4, 0x0c4a6e, 1);
    this.fatigueIndicator.beginPath();
    this.fatigueIndicator.moveTo(13, headTopY + 2);
    this.fatigueIndicator.lineTo(17, headTopY + 9);
    this.fatigueIndicator.lineTo(13, headTopY + 12);
    this.fatigueIndicator.lineTo(9, headTopY + 9);
    this.fatigueIndicator.closePath();
    this.fatigueIndicator.fillPath();
    this.fatigueIndicator.strokePath();
    this.fatigueIndicator.fillStyle(0xe0f2fe, 0.9);
    this.fatigueIndicator.fillCircle(12, headTopY + 8, 1.3);
    this.fatigueIndicator.setVisible(false);

    // Indicador de aturdimiento (estrellas orbitando sobre la cabeza)
    this.stunIndicator = scene.add.container(0, headTopY - 2);
    const starA = scene.add.circle(-10, 0, 2.8, 0xfacc15).setStrokeStyle(1, 0x713f12);
    const starB = scene.add.circle(10, 0, 2.8, 0xfde047).setStrokeStyle(1, 0x713f12);
    const starC = scene.add.circle(0, -4, 2.4, 0xffffff).setStrokeStyle(1, 0x713f12);
    this.stunIndicator.add([starA, starB, starC]);
    this.stunIndicator.setVisible(false);

    // Barra y contador compacto anti-camping sobre el portero (6s máx. reteniendo balón, separado de la flecha amarilla)
    this.keeperTimerContainer = scene.add.container(0, headTopY - 25);
    this.keeperTimerBar = scene.add.graphics();
    this.keeperTimerText = scene.add
      .text(0, -10, '6.0s', {
        fontFamily: 'Segoe UI, sans-serif',
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#e0f2fe',
        stroke: '#090d16',
        strokeThickness: 3,
      })
      .setOrigin(0.5, 0.5);
    this.keeperTimerContainer.add([this.keeperTimerBar, this.keeperTimerText]);
    this.keeperTimerContainer.setVisible(false);

    this.add([
      shadow,
      this.furyAura,
      this.longShotAura,
      teamRing,
      this.carrierRing,
      this.passTargetRing,
      this.selectionRing,
      this.immuneRing,
      this.spriteGroup,
      nameLabel,
      this.fatigueIndicator,
      this.selectionArrow,
      this.stunIndicator,
      this.keeperTimerContainer,
    ]);
    this.setSize(36, 46);
    this.setScale(this.chibiSprite ? 0.94 : 0.76);

    scene.add.existing(this);
  }

  public isImmune(now: number): boolean {
    return now < this.immuneUntil;
  }

  public isStunned(now: number): boolean {
    return now < this.stunnedUntil;
  }

  public grantImmunity(now: number, durationMs = 1500): void {
    this.immuneUntil = now + durationMs;
  }

  public applyStun(now: number, durationMs = 2000): void {
    this.stunnedUntil = now + durationMs;
    this.clearManualPath();
  }

  public setSelected(selected: boolean): void {
    this.isSelected = selected;
    this.selectionRing.setVisible(selected);
    this.selectionArrow.setVisible(selected);
  }

  public getSelected(): boolean {
    return this.isSelected;
  }

  public setBallCarrierState(carrying: boolean): void {
    this.isCarrier = carrying;
    this.carrierRing.setVisible(carrying);
  }

  public setPassTargetHighlight(active: boolean): void {
    this.isPassTarget = active;
    this.passTargetRing.setVisible(active);
  }

  public setHasLongShotAura(active: boolean): void {
    this.hasLongShotAura = active;
    this.longShotAura.setVisible(active);
  }

  public setFuryAura(active: boolean): void {
    this.hasFuryAura = active;
    this.furyAura.setVisible(active);
    if (this.chibiSprite) {
      if (active) {
        this.chibiSprite.setTint(this.team === 'player' ? 0xfff3c4 : 0xffd6c4);
      } else {
        this.chibiSprite.clearTint();
      }
    }
  }

  public setKeeperHoldTimer(remainingSec: number | null, maxSec = 6.0): void {
    if (remainingSec === null || remainingSec <= 0) {
      this.keeperTimerContainer.setVisible(false);
      return;
    }
    const clamped = clamp(remainingSec, 0, maxSec);
    const ratio = maxSec > 0 ? clamped / maxSec : 0;
    const barW = 34;
    const barH = 5;
    const fillColor = ratio <= 0.25 ? 0xef4444 : ratio <= 0.5 ? 0xfacc15 : 0x38bdf8;
    const textColor = ratio <= 0.25 ? '#fecaca' : ratio <= 0.5 ? '#fef08a' : '#e0f2fe';

    this.keeperTimerContainer.setVisible(true);
    this.keeperTimerBar.clear();
    this.keeperTimerBar.fillStyle(0x090d16, 0.85);
    this.keeperTimerBar.fillRoundedRect(-barW / 2 - 1, -barH / 2 - 1, barW + 2, barH + 2, 3);
    this.keeperTimerBar.fillStyle(fillColor, 1);
    this.keeperTimerBar.fillRoundedRect(
      -barW / 2,
      -barH / 2,
      Math.max(2, barW * ratio),
      barH,
      2,
    );
    this.keeperTimerText.setColor(textColor);
    this.keeperTimerText.setText(`🧤 ${clamped.toFixed(1)}s`);
  }

  public setManualPath(points: Vec2[]): void {
    this.manualPath = sanitizeRouteFromOrigin({ x: this.x, y: this.y }, points, { smooth: true });
  }

  public clearManualPath(): void {
    this.manualPath = [];
  }

  public hasManualPath(): boolean {
    return this.manualPath.length > 0;
  }

  public getRemainingManualPath(): Vec2[] {
    if (this.manualPath.length === 0) {
      return [];
    }
    const origin: Vec2 = { x: this.x, y: this.y };
    const startIdx =
      this.manualPath.length >= 2 && distanceBetween(origin, this.manualPath[0]) < 5 ? 1 : 0;
    return [origin, ...this.manualPath.slice(startIdx)];
  }

  public getCurrentDirection(): SpriteDirection {
    return this.lastDirection;
  }

  public getActiveAnimationKey(): string | null {
    return this.currentAnimKey;
  }

  public hasRomSprite(): boolean {
    return this.chibiSprite !== null;
  }

  /**
   * Factor real de velocidad según fatiga por PE:
   * - >= 50% PE: 100% de velocidad
   * - < 50% PE: decae progresivamente hasta el 55% con PE agotado
   */
  public getFatigueSpeedFactor(): number {
    const { pe, maxPe } = this.profile.stats;
    if (maxPe <= 0) {
      return 1;
    }
    const ratio = clamp(pe / maxPe, 0, 1);
    if (ratio >= 0.5) {
      return 1;
    }
    return 0.55 + ratio * 0.9;
  }

  public getEffectiveMoveSpeed(): number {
    return this.moveSpeed * this.getFatigueSpeedFactor();
  }

  public updateEntity(
    deltaSeconds: number,
    bounds: RectBounds,
    now: number,
    autoTarget: AutoMoveTarget | null = null,
    speedMultiplier = 1.0,
  ): boolean {
    this.animTime += deltaSeconds;

    const immune = this.isImmune(now);
    const stunned = this.isStunned(now);

    // Feedback visual de inmunidad (parpadeo suave + anillo brillante) y aturdimiento
    this.immuneRing.setVisible(immune);
    this.stunIndicator.setVisible(stunned);

    if (immune) {
      const pulse = 0.55 + 0.45 * Math.sin(now * 0.025);
      this.spriteGroup.setAlpha(pulse);
      this.immuneRing.setAlpha(0.5 + 0.5 * Math.cos(now * 0.02));
    } else if (stunned) {
      this.spriteGroup.setAlpha(0.72);
      this.stunIndicator.x = Math.sin(this.animTime * 9) * 3;
      this.stunIndicator.rotation = Math.sin(this.animTime * 11) * 0.35;
    } else {
      this.spriteGroup.setAlpha(1);
    }

    // Flotación suave de la flecha amarilla si está seleccionado
    if (this.isSelected) {
      this.selectionArrow.setVisible(!stunned);
      this.selectionArrow.y = Math.sin(this.animTime * 6) * 3;
      this.selectionRing.setAlpha(0.78 + 0.22 * Math.sin(this.animTime * 7));
    }

    // Pulso de aura de tiro lejano [L], Modo Furia y anillo de receptor de pase
    if (this.hasFuryAura) {
      const fPulse = 0.62 + 0.38 * Math.sin(this.animTime * 11);
      this.furyAura.setAlpha(fPulse);
      this.furyAura.setScale(0.95 + 0.1 * fPulse);
    }
    if (this.hasLongShotAura) {
      const auraPulse = 0.55 + 0.45 * Math.sin(this.animTime * 6.5);
      this.longShotAura.setAlpha(auraPulse);
      this.longShotAura.setScale(0.96 + 0.08 * auraPulse);
    }
    if (this.isPassTarget) {
      const pPulse = 0.65 + 0.35 * Math.sin(this.animTime * 9);
      this.passTargetRing.setAlpha(pPulse);
      this.passTargetRing.setScale(0.97 + 0.07 * pPulse);
    }
    if (this.isCarrier) {
      this.carrierRing.setAlpha(0.65 + 0.35 * Math.cos(this.animTime * 6));
    }

    // Gota de sudor visible sobre el chibi cuando baja del 50 % de PE
    const peRatio =
      this.profile.stats.maxPe > 0 ? this.profile.stats.pe / this.profile.stats.maxPe : 1;
    const isTired = this.role !== 'POR' && peRatio < 0.5;
    this.fatigueIndicator.setVisible(isTired && !stunned);
    if (isTired && !stunned) {
      const dropPhase = (this.animTime * 3.2) % 1;
      this.fatigueIndicator.y = dropPhase * 5;
      this.fatigueIndicator.setAlpha(0.45 + 0.55 * (1 - dropPhase));
    }

    // Si está aturdido no puede moverse
    if (stunned) {
      if (this.chibiSprite) {
        this.playDirectionalAnim(false, 0.5);
      } else if (this.leftFoot && this.rightFoot) {
        this.leftFoot.y = 11;
        this.rightFoot.y = 11;
        this.spriteGroup.y = 0;
      }
      return false;
    }

    const fatigueFactor = this.getFatigueSpeedFactor();
    const effectiveSpeedMult = fatigueFactor * speedMultiplier;
    let moved = false;
    let movedOnManualPath = false;
    let speedFactorForAnim = effectiveSpeedMult;

    if (this.manualPath.length > 0) {
      // Ruta manual afectada por el cansancio real de PE y el boost de Modo Furia
      let remainingStep = this.moveSpeed * effectiveSpeedMult * deltaSeconds;
      while (this.manualPath.length > 0 && remainingStep > 0) {
        const target = this.manualPath[0];
        const dist = distanceBetween({ x: this.x, y: this.y }, target);

        if (dist <= 0.001) {
          this.manualPath.shift();
          continue;
        }

        const dirX = (target.x - this.x) / dist;
        const dirY = (target.y - this.y) / dist;
        this.facingX = dirX;
        this.facingY = dirY;

        if (remainingStep >= dist) {
          this.setPosition(target.x, target.y);
          remainingStep -= dist;
          this.manualPath.shift();
        } else {
          this.setPosition(this.x + dirX * remainingStep, this.y + dirY * remainingStep);
          remainingStep = 0;
        }

        moved = true;
        movedOnManualPath = true;
      }
    } else if (autoTarget !== null && autoTarget.speedPxPerSec > 0) {
      // Movimiento automático también afectado por la fatiga de PE y el boost de Modo Furia
      const dist = distanceBetween({ x: this.x, y: this.y }, autoTarget);
      if (dist > 8) {
        const effectiveAutoSpeed = autoTarget.speedPxPerSec * effectiveSpeedMult;
        const step = Math.min(dist, effectiveAutoSpeed * deltaSeconds);
        const dirX = (autoTarget.x - this.x) / dist;
        const dirY = (autoTarget.y - this.y) / dist;
        this.facingX = dirX;
        this.facingY = dirY;
        this.setPosition(this.x + dirX * step, this.y + dirY * step);
        speedFactorForAnim = Math.max(0.35, effectiveAutoSpeed / this.moveSpeed);
        moved = true;
      }
    }

    // Desgaste progresivo de PE al correr (~13-14% más suave en carrera libre sin balón y posicionamiento, mitigado por Aguante)
    if (moved && this.role !== 'POR' && this.profile.stats.pe > 0) {
      const baseDrainPerSec = movedOnManualPath
        ? this.isCarrier
          ? 0.84
          : 0.74
        : 0.18;
      const aguanteMitigation = clamp(1.18 - this.profile.stats.aguante * 0.0045, 0.55, 1.15);
      this.peDrainAccumulator += baseDrainPerSec * aguanteMitigation * deltaSeconds;
      if (this.peDrainAccumulator >= 1) {
        const loss = Math.floor(this.peDrainAccumulator);
        this.peDrainAccumulator -= loss;
        this.profile.stats.pe = Math.max(0, this.profile.stats.pe - loss);
      }
    }

    // Asegurar que permanece dentro del campo
    const clamped = clampPoint({ x: this.x, y: this.y }, bounds);
    if (clamped.x !== this.x || clamped.y !== this.y) {
      this.setPosition(clamped.x, clamped.y);
    }

    // Actualizar animación direccional del sprite real de IE2 + balanceo sutil de carrera
    if (this.chibiSprite) {
      this.playDirectionalAnim(moved, speedFactorForAnim);
      if (moved) {
        this.walkPhase += deltaSeconds * (12 + 6 * speedFactorForAnim);
        this.spriteGroup.y = -Math.abs(Math.sin(this.walkPhase)) * 1.8;
        this.spriteGroup.rotation = clamp(this.facingX * 0.065, -0.07, 0.07);
      } else {
        this.spriteGroup.y = Phaser.Math.Linear(this.spriteGroup.y, 0, Math.min(1, deltaSeconds * 16));
        this.spriteGroup.rotation = Phaser.Math.Linear(this.spriteGroup.rotation, 0, Math.min(1, deltaSeconds * 16));
      }
    } else if (this.leftFoot && this.rightFoot) {
      if (moved) {
        this.walkPhase += deltaSeconds * (10 + 7 * speedFactorForAnim);
        const stride = Math.sin(this.walkPhase) * 2.5;
        this.leftFoot.y = 11 + stride;
        this.rightFoot.y = 11 - stride;
        this.spriteGroup.y = -Math.abs(Math.sin(this.walkPhase)) * 2;
      } else {
        this.leftFoot.y = 11;
        this.rightFoot.y = 11;
        this.spriteGroup.y = 0;
      }
    }

    return moved;
  }

  private computeDirection(): SpriteDirection {
    const absX = Math.abs(this.facingX);
    const absY = Math.abs(this.facingY);
    if (absX < 0.01 && absY < 0.01) {
      return this.lastDirection ?? (this.team === 'player' ? 'up' : 'down');
    }
    if (absX > absY) {
      return this.facingX < 0 ? 'left' : 'right';
    }
    return this.facingY < 0 ? 'up' : 'down';
  }

  private playDirectionalAnim(isMoving: boolean, speedFactor: number): void {
    if (!this.chibiSprite || !this.spriteKey) {
      return;
    }

    const dir = this.computeDirection();
    this.lastDirection = dir;

    const animKey = `${this.spriteKey}:${isMoving ? 'walk' : 'idle'}_${dir}`;
    if (this.scene.anims.exists(animKey)) {
      if (this.currentAnimKey !== animKey) {
        this.chibiSprite.play(animKey, true);
        this.currentAnimKey = animKey;
      }
      this.chibiSprite.anims.timeScale = isMoving
        ? clamp(0.55 + speedFactor * 0.45, 0.55, 1.05)
        : 1.0;
    }
  }

  private buildProceduralChibi(
    scene: Phaser.Scene,
    palette: KitPalette,
  ): {
    leftFoot: Phaser.GameObjects.Arc;
    rightFoot: Phaser.GameObjects.Arc;
    body: Phaser.GameObjects.Graphics;
  } {
    const leftFoot = scene.add.circle(-5, 11, 3.5, 0x0f172a);
    const rightFoot = scene.add.circle(5, 11, 3.5, 0x0f172a);
    const body = scene.add.graphics();

    // Pantalón corto
    body.fillStyle(palette.shorts, 1);
    body.fillRoundedRect(-8, 4, 16, 7, 3);
    body.lineStyle(1.5, 0x0f172a, 0.9);
    body.strokeRoundedRect(-8, 4, 16, 7, 3);

    // Brazos cortos
    body.fillStyle(palette.jersey, 1);
    body.fillCircle(-11, 1, 3.5);
    body.fillCircle(11, 1, 3.5);
    body.lineStyle(1.5, 0x0f172a, 0.9);
    body.strokeCircle(-11, 1, 3.5);
    body.strokeCircle(11, 1, 3.5);

    // Camiseta
    body.fillStyle(palette.jersey, 1);
    body.fillRoundedRect(-10, -6, 20, 13, 5);
    body.lineStyle(1.5, 0x0f172a, 0.95);
    body.strokeRoundedRect(-10, -6, 20, 13, 5);

    // Franja/cuello de la camiseta
    body.fillStyle(palette.accent, 1);
    body.fillRect(-3, -5, 6, 10);

    // Cabeza circular chibi
    body.fillStyle(0xfcd5b5, 1);
    body.fillCircle(0, -13, 9);
    body.lineStyle(1.6, 0x0f172a, 0.95);
    body.strokeCircle(0, -13, 9);

    // Pelo superior estilo chibi cenital
    body.fillStyle(palette.hair, 1);
    body.beginPath();
    body.arc(0, -14, 9, Math.PI, Math.PI * 2, false);
    body.closePath();
    body.fillPath();

    // Ojos pequeños
    body.fillStyle(0x0f172a, 1);
    body.fillCircle(-3, -11, 1.3);
    body.fillCircle(3, -11, 1.3);

    return { leftFoot, rightFoot, body };
  }
}
