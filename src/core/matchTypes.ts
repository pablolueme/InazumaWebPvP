export type TeamId = 'player' | 'rival';

export type TeamTactic = 'offensive' | 'balanced' | 'defensive';

export type MatchHalf = 1 | 2 | 'ET';

export type MatchDurationMode = 'short' | 'normal';

export const HALF_DURATION_SECONDS = 150; // 2:30 minutos reales por parte (Normal)
export const SHORT_HALF_DURATION_SECONDS = 90; // 1:30 minutos reales por parte (Corto)
export const EXTRA_TIME_DURATION_SECONDS = 60; // 1:00 minuto real de prórroga opcional
// Constante reservada para el futuro modo Online (en offline nunca corta bruscamente)
export const ONLINE_DEADBALL_TIMEOUT_SEC = 25;

export interface TeamMatchStats {
  possessionSec: number;
  shotsTotal: number;
  shotsOnTarget: number;
  hissatsuUsed: number;
  duelsWon: number;
  bestPassStreak: number;
}

export interface MatchStatsSnapshot {
  readonly home: Readonly<TeamMatchStats>;
  readonly away: Readonly<TeamMatchStats>;
  readonly homePossessionPct: number;
  readonly awayPossessionPct: number;
}

export function createEmptyTeamMatchStats(): TeamMatchStats {
  return {
    possessionSec: 0,
    shotsTotal: 0,
    shotsOnTarget: 0,
    hissatsuUsed: 0,
    duelsWon: 0,
    bestPassStreak: 0,
  };
}

// Cadena de 10 pases únicos (sin repetir jugador) -> Modo Furia (5s) + bonus escalonado
export const FURY_PASS_TARGET = 10;
export const PASS_CHAIN_OFFENSE_STEP = 0.005; // +0,5% por pase único en posesión / ataque / tiro
export const PASS_CHAIN_DEFENSE_STEP = 0.001; // +0,10% por pase único en robo / defensa para nivelar

export function getPassChainOffenseBonus(uniquePasses: number): number {
  const clamped = Math.max(0, Math.min(FURY_PASS_TARGET, Math.floor(uniquePasses)));
  return clamped * PASS_CHAIN_OFFENSE_STEP;
}

export function getPassChainDefenseBonus(uniquePasses: number): number {
  const clamped = Math.max(0, Math.min(FURY_PASS_TARGET, Math.floor(uniquePasses)));
  return clamped * PASS_CHAIN_DEFENSE_STEP;
}

// Modo Furia: activación automática al completar 10 pases únicos, dura 5s exactos
export const FURY_DURATION_SEC = 5.0;
export const FURY_SPEED_BONUS = 0.12;
export const FURY_PT_DISCOUNT = 0.3;
export const FURY_POWER_BONUS = 0.12;

// Urgencia visual de final de partido (últimos 30s de la 2ª parte)
export const URGENCY_THRESHOLD_SEC = 30;

const MATCH_DURATION_STORAGE_KEY = 'ie2_pvp_match_duration_v2';

export function loadMatchDurationMode(): MatchDurationMode {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return 'short';
  }
  try {
    const raw = window.localStorage.getItem(MATCH_DURATION_STORAGE_KEY);
    if (raw === 'short' || raw === 'normal') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'short';
}

export function saveMatchDurationMode(mode: MatchDurationMode): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(MATCH_DURATION_STORAGE_KEY, mode);
  } catch {
    // ignore
  }
}

export function getHalfDurationSeconds(mode: MatchDurationMode): number {
  return mode === 'short' ? SHORT_HALF_DURATION_SECONDS : HALF_DURATION_SECONDS;
}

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
  worldWidth: 1020,
  worldHeight: 1400,
  fieldX: 54,
  fieldY: 54,
  fieldWidth: 912,
  fieldHeight: 1292,
  stripes: 16,
  centerCircleRadius: 118,
  penaltyAreaWidth: 450,
  penaltyAreaDepth: 198,
  goalAreaWidth: 214,
  goalAreaDepth: 76,
  penaltySpotOffset: 136,
  cornerRadius: 20,
  goalWidth: 134,
  goalDepth: 34,
};

export const PLAYABLE_BOUNDS: RectBounds = {
  minX: VERTICAL_PITCH.fieldX + 18,
  maxX: VERTICAL_PITCH.fieldX + VERTICAL_PITCH.fieldWidth - 18,
  minY: VERTICAL_PITCH.fieldY + 18,
  maxY: VERTICAL_PITCH.fieldY + VERTICAL_PITCH.fieldHeight - 18,
};

const PENALTY_HALF_W = VERTICAL_PITCH.penaltyAreaWidth / 2;
const PITCH_CENTER_X = VERTICAL_PITCH.fieldX + VERTICAL_PITCH.fieldWidth / 2;
const PITCH_TOP_Y = VERTICAL_PITCH.fieldY;
const PITCH_BOTTOM_Y = VERTICAL_PITCH.fieldY + VERTICAL_PITCH.fieldHeight;

/** Límites internos del área grande propia (azul, portería inferior) para el movimiento del POR */
export const BLUE_PENALTY_BOUNDS: RectBounds = {
  minX: PITCH_CENTER_X - PENALTY_HALF_W + 16,
  maxX: PITCH_CENTER_X + PENALTY_HALF_W - 16,
  minY: PITCH_BOTTOM_Y - VERTICAL_PITCH.penaltyAreaDepth + 16,
  maxY: PITCH_BOTTOM_Y - 20,
};

/** Límites internos del área grande rival (rojo, portería superior) para el movimiento del POR */
export const RED_PENALTY_BOUNDS: RectBounds = {
  minX: PITCH_CENTER_X - PENALTY_HALF_W + 16,
  maxX: PITCH_CENTER_X + PENALTY_HALF_W - 16,
  minY: PITCH_TOP_Y + 20,
  maxY: PITCH_TOP_Y + VERTICAL_PITCH.penaltyAreaDepth - 16,
};

export function isPointInPenaltyArea(point: Vec2, team: TeamId, margin = 0): boolean {
  const minX = PITCH_CENTER_X - PENALTY_HALF_W - margin;
  const maxX = PITCH_CENTER_X + PENALTY_HALF_W + margin;
  if (point.x < minX || point.x > maxX) {
    return false;
  }
  if (team === 'player') {
    return point.y >= PITCH_BOTTOM_Y - VERTICAL_PITCH.penaltyAreaDepth - margin && point.y <= PITCH_BOTTOM_Y + margin;
  }
  return point.y >= PITCH_TOP_Y - margin && point.y <= PITCH_TOP_Y + VERTICAL_PITCH.penaltyAreaDepth + margin;
}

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

/**
 * Limpia una ruta trazada a partir de la posición real actual del jugador:
 * - Elimina micro-puntos duplicados.
 * - Descarta waypoints iniciales ya superados o que obligarían a retroceder
 *   antes de avanzar (causados por clics ligeramente detrás del centro o avance
 *   del jugador durante la cámara lenta).
 * - Aplica opcionalmente un suavizado convexo que nunca hace overshooting hacia atrás.
 */
export function sanitizeRouteFromOrigin(
  origin: Vec2,
  rawPoints: readonly Vec2[],
  options?: { readonly smooth?: boolean },
): Vec2[] {
  if (rawPoints.length === 0) {
    return [];
  }

  const pts: Vec2[] = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const p = rawPoints[i];
    if (pts.length === 0 || i === rawPoints.length - 1) {
      pts.push({ x: p.x, y: p.y });
    } else if (distanceBetween(pts[pts.length - 1], p) >= 6) {
      pts.push({ x: p.x, y: p.y });
    }
  }
  if (pts.length >= 2 && distanceBetween(pts[pts.length - 2], pts[pts.length - 1]) < 4) {
    pts.splice(pts.length - 2, 1);
  }

  while (pts.length >= 2) {
    const a = pts[0];
    const b = pts[1];
    const distOA = distanceBetween(origin, a);

    if (distOA < 14) {
      pts.shift();
      continue;
    }

    const ax = a.x - origin.x;
    const ay = a.y - origin.y;
    const bx = b.x - origin.x;
    const by = b.y - origin.y;
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abLenSq = abx * abx + aby * aby;

    // A queda detrás del jugador respecto a B dentro de un radio cercano
    if (distOA < 90 && ax * bx + ay * by <= 0) {
      pts.shift();
      continue;
    }

    // Giro brusco inicial hacia atrás cerca del jugador (horquilla de inicio)
    if (distOA < 70 && abLenSq > 1e-4) {
      const abLen = Math.sqrt(abLenSq);
      const cosTurn = (ax * abx + ay * aby) / (distOA * abLen);
      if (cosTurn < -0.25) {
        pts.shift();
        continue;
      }
    }

    // El jugador ya proyecta por delante de A sobre el segmento A -> B
    if (abLenSq > 1e-4) {
      const t = ((origin.x - a.x) * abx + (origin.y - a.y) * aby) / abLenSq;
      if (t > 0 && t <= 1.05) {
        const projX = a.x + abx * t;
        const projY = a.y + aby * t;
        const perpDist = Math.hypot(origin.x - projX, origin.y - projY);
        if (perpDist < 34) {
          pts.shift();
          continue;
        }
      }
    }

    break;
  }

  if (pts.length === 1 && distanceBetween(origin, pts[0]) < 12) {
    return [];
  }

  if (options?.smooth && pts.length >= 3) {
    const chain: Vec2[] = [origin, ...pts];
    const smoothed: Vec2[] = [];
    for (let i = 1; i < chain.length - 1; i++) {
      smoothed.push({
        x: 0.25 * chain[i - 1].x + 0.5 * chain[i].x + 0.25 * chain[i + 1].x,
        y: 0.25 * chain[i - 1].y + 0.5 * chain[i].y + 0.25 * chain[i + 1].y,
      });
    }
    smoothed.push(chain[chain.length - 1]);
    return smoothed;
  }

  return pts;
}

export function formatMatchClock(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
