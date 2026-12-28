export type TeamId = 'player' | 'rival';

export type TeamTactic = 'offensive' | 'balanced' | 'defensive';

export type MatchHalf = 1 | 2;

export const HALF_DURATION_SECONDS = 150; // 2:30 minutos reales por parte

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
  worldWidth: 1500,
  worldHeight: 2100,
  fieldX: 80,
  fieldY: 80,
  fieldWidth: 1340,
  fieldHeight: 1940,
  stripes: 16,
  centerCircleRadius: 175,
  penaltyAreaWidth: 660,
  penaltyAreaDepth: 295,
  goalAreaWidth: 310,
  goalAreaDepth: 110,
  penaltySpotOffset: 205,
  cornerRadius: 28,
  goalWidth: 190,
  goalDepth: 48,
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
