import Phaser from 'phaser';
import type { PlayerProfile, PlayerRole } from '../core/duelEngine';
import { clampPoint, distanceBetween } from '../core/matchTypes';
import type { RectBounds, TeamId, Vec2 } from '../core/matchTypes';

export interface PlayerEntityConfig {
  readonly profile: PlayerProfile;
  readonly team: TeamId;
  readonly homeX: number;
  readonly homeY: number;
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
  public readonly role: PlayerRole;
  public readonly profile: PlayerProfile;
  public readonly team: TeamId;
  public readonly homeX: number;
  public readonly homeY: number;
  public readonly moveSpeed: number;

  public facingX: number;
  public facingY: number;

  public immuneUntil = 0;
  public stunnedUntil = 0;

  private readonly selectionRing: Phaser.GameObjects.Graphics;
  private readonly immuneRing: Phaser.GameObjects.Graphics;
  private readonly spriteGroup: Phaser.GameObjects.Container;
  private readonly leftFoot: Phaser.GameObjects.Arc;
  private readonly rightFoot: Phaser.GameObjects.Arc;
  private readonly selectionArrow: Phaser.GameObjects.Graphics;
  private readonly stunIndicator: Phaser.GameObjects.Container;

  private manualPath: Vec2[] = [];
  private isSelected = false;
  private animTime = 0;
  private walkPhase = 0;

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

    const palette =
      config.profile.role === 'POR' ? GK_PALETTE[config.team] : TEAM_PALETTE[config.team];

    // Sombra ovalada bajo los pies
    const shadow = scene.add.ellipse(0, 12, 26, 11, 0x000000, 0.34);

    // Aro amarillo sutil de selección en el césped
    this.selectionRing = scene.add.graphics();
    this.selectionRing.lineStyle(2.5, 0xfacc15, 0.85);
    this.selectionRing.strokeEllipse(0, 12, 34, 16);
    this.selectionRing.setVisible(false);

    // Aro brillante de inmunidad (1.5s tras ganar un duelo)
    this.immuneRing = scene.add.graphics();
    this.immuneRing.lineStyle(3, 0x38bdf8, 0.95);
    this.immuneRing.strokeEllipse(0, 12, 42, 20);
    this.immuneRing.setVisible(false);

    // Contenedor del muñequito chibi (para pequeño rebote al correr)
    this.spriteGroup = scene.add.container(0, 0);

    // Pies / botas
    this.leftFoot = scene.add.circle(-5, 11, 3.5, 0x0f172a);
    this.rightFoot = scene.add.circle(5, 11, 3.5, 0x0f172a);

    // Cuerpo y cabeza chibi en perspectiva cenital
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

    this.spriteGroup.add([this.leftFoot, this.rightFoot, body]);

    // Etiqueta compacta con nombre corto bajo los pies para distinguir el 5v5
    const nameLabel = scene.add
      .text(0, 23, this.shortName, {
        fontFamily: 'Segoe UI, sans-serif',
        fontSize: '11px',
        fontStyle: 'bold',
        color: config.team === 'player' ? '#dbeafe' : '#fee2e2',
        stroke: '#090d16',
        strokeThickness: 3,
      })
      .setOrigin(0.5, 0.5);

    // Flechita amarilla flotante encima del jugador seleccionado
    this.selectionArrow = scene.add.graphics();
    this.selectionArrow.fillStyle(0xfacc15, 1);
    this.selectionArrow.lineStyle(2, 0x713f12, 1);
    this.selectionArrow.beginPath();
    this.selectionArrow.moveTo(0, -24);
    this.selectionArrow.lineTo(-7, -34);
    this.selectionArrow.lineTo(7, -34);
    this.selectionArrow.closePath();
    this.selectionArrow.fillPath();
    this.selectionArrow.strokePath();
    this.selectionArrow.setVisible(false);

    // Indicador de aturdimiento (estrellas orbitando sobre la cabeza)
    this.stunIndicator = scene.add.container(0, -24);
    const starA = scene.add.circle(-10, 0, 2.8, 0xfacc15).setStrokeStyle(1, 0x713f12);
    const starB = scene.add.circle(10, 0, 2.8, 0xfde047).setStrokeStyle(1, 0x713f12);
    const starC = scene.add.circle(0, -4, 2.4, 0xffffff).setStrokeStyle(1, 0x713f12);
    this.stunIndicator.add([starA, starB, starC]);
    this.stunIndicator.setVisible(false);

    this.add([
      shadow,
      this.selectionRing,
      this.immuneRing,
      this.spriteGroup,
      nameLabel,
      this.selectionArrow,
      this.stunIndicator,
    ]);
    this.setSize(32, 42);
    // Escala contenida para potenciar la amplitud del estadio con zoom 1.3
    this.setScale(0.76);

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

  public setManualPath(points: Vec2[]): void {
    this.manualPath = points.map((pt) => ({ x: pt.x, y: pt.y }));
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
    return [{ x: this.x, y: this.y }, ...this.manualPath];
  }

  public updateEntity(
    deltaSeconds: number,
    bounds: RectBounds,
    now: number,
    autoTarget: AutoMoveTarget | null = null,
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
    }

    // Si está aturdido no puede moverse
    if (stunned) {
      this.leftFoot.y = 11;
      this.rightFoot.y = 11;
      this.spriteGroup.y = 0;
      return false;
    }

    let moved = false;
    let speedFactorForAnim = 1;

    if (this.manualPath.length > 0) {
      // Ruta manual trazada por el usuario a velocidad normal (100%)
      let remainingStep = this.moveSpeed * deltaSeconds;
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
      }
    } else if (autoTarget !== null && autoTarget.speedPxPerSec > 0) {
      // Movimiento automático pausado (35 px/s portador, 28 px/s apoyo)
      const dist = distanceBetween({ x: this.x, y: this.y }, autoTarget);
      if (dist > 8) {
        const step = Math.min(dist, autoTarget.speedPxPerSec * deltaSeconds);
        const dirX = (autoTarget.x - this.x) / dist;
        const dirY = (autoTarget.y - this.y) / dist;
        this.facingX = dirX;
        this.facingY = dirY;
        this.setPosition(this.x + dirX * step, this.y + dirY * step);
        speedFactorForAnim = Math.max(0.35, autoTarget.speedPxPerSec / this.moveSpeed);
        moved = true;
      }
    }

    // Asegurar que permanece dentro del campo
    const clamped = clampPoint({ x: this.x, y: this.y }, bounds);
    if (clamped.x !== this.x || clamped.y !== this.y) {
      this.setPosition(clamped.x, clamped.y);
    }

    // Animación sencilla de carrera proporcional al ritmo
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

    return moved;
  }
}
