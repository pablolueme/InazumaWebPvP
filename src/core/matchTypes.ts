export type TeamId = 'player' | 'rival';

export interface Vec2 {
  x: number;
  y: number;
}

export interface RectBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface VerticalPitchConfig {
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly fieldX: number;
  readonly fieldY: number;
  readonly fieldWidth: number;
  readonly fieldHeight: number;
  readonly stripes: number;
  readonly centerCircleRadius: number;
  readonly penaltyAreaWidth: number;
  readonly penaltyAreaDepth: number;
  readonly goalAreaWidth: number;
  readonly goalAreaDepth: number;
  readonly penaltySpotOffset: number;
  readonly cornerRadius: number;
  readonly goalWidth: number;
  readonly goalDepth: number;
}

export const VERTICAL_PITCH: VerticalPitchConfig = {
  worldWidth: 2200,
  worldHeight: 3200,
  fieldX: 100,
  fieldY: 100,
  fieldWidth: 2000,
  fieldHeight: 3000,
  stripes: 20,
  centerCircleRadius: 265,
  penaltyAreaWidth: 960,
  penaltyAreaDepth: 440,
  goalAreaWidth: 440,
  goalAreaDepth: 155,
  penaltySpotOffset: 300,
  cornerRadius: 40,
  goalWidth: 260,
  goalDepth: 64,
};

export const PLAYABLE_BOUNDS: RectBounds = {
  minX: VERTICAL_PITCH.fieldX + 18,
  maxX: VERTICAL_PITCH.fieldX + VERTICAL_PITCH.fieldWidth - 18,
  minY: VERTICAL_PITCH.fieldY + 18,
  maxY: VERTICAL_PITCH.fieldY + VERTICAL_PITCH.fieldHeight - 18,
};

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function clampPoint(point: Vec2, bounds: RectBounds): Vec2 {
  return {
    x: clamp(point.x, bounds.minX, bounds.maxX),
    y: clamp(point.y, bounds.minY, bounds.maxY),
  };
}

export function distanceBetween(a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.hypot(dx, dy);
}

export function formatMatchClock(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
