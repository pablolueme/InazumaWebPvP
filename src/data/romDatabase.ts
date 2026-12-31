import type {
  Element,
  Hissatsu,
  HissatsuEvolutionCurve,
  HissatsuEvolutionFamily,
  HissatsuEvolutionStage,
  HissatsuType,
  PlayerProfile,
  PlayerRole,
  PlayerStats,
} from '../core/duelEngine';
import {
  DEFAULT_EVOLUTION_RULE,
  HissatsuProgressManager,
  InMemoryHissatsuStore,
  defaultHissatsuProgress,
} from '../core/hissatsuProgress';
import type { EvolutionRulePolicy } from '../core/hissatsuProgress';
import { VERTICAL_PITCH, clamp } from '../core/matchTypes';
import { createBlueSquad, createRedSquad } from './samplePlayers';
import type { SquadPlayerBlueprint } from './samplePlayers';

export type EvolutionFamily = HissatsuEvolutionFamily;

export type RomCommandType =
  | HissatsuType
  | 'TALENTO'
  | 'ACCION_REGATE'
  | 'ACCION_BLOQUEO'
  | 'ACCION_TIRO'
  | 'ACCION_PARADA';

export type RomEvolutionStage = HissatsuEvolutionStage;

export type RomEvolutionCurve = HissatsuEvolutionCurve;

export interface RomHissatsu {
  readonly romId: number;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly type: RomCommandType;
  readonly element: Element | null;
  readonly basePower: number;
  readonly ptCost: number;
  readonly foulRate: number;
  readonly partners: number;
  readonly subType: number;
  readonly specialFlag: number;
  readonly isLongShot?: boolean;
  readonly isShotBlock?: boolean;
  readonly specialTag?: 'L' | 'B' | null;
  readonly animBaseId?: number | null;
  readonly evolutionGroupId: number | null;
  readonly evolutionFamily: EvolutionFamily | null;
  readonly maxEvolutionStage: number;
}

export interface RomHissatsuFile {
  readonly meta: Record<string, unknown>;
  readonly evolutionCurves: Readonly<Record<string, RomEvolutionCurve>>;
  readonly hissatsu: readonly RomHissatsu[];
  readonly skills: readonly RomHissatsu[];
  readonly basicCommands: readonly RomHissatsu[];
}

export interface RomStatsBlock {
  readonly pe: number;
  readonly pt: number;
  readonly tiro: number;
  readonly fisico: number;
  readonly defensa: number;
  readonly control: number;
  readonly rapidez: number;
  readonly valor: number;
  readonly aguante: number;
}

export interface RomLearnsetEntry {
  readonly commandId: number;
  readonly id: string;
  readonly name: string;
  readonly type: RomCommandType | 'UNKNOWN';
  readonly element: Element | null;
  readonly basePower: number;
  readonly ptCost: number;
  readonly evolutionGroupId: number | null;
  readonly learnLevel: number;
  readonly isStoryUnlock: boolean;
}

export interface RomPlayerAssets {
  readonly faceId: number;
  readonly faceFile: string;
  readonly headSpriteId: number;
  readonly bodySpriteId: number;
  readonly skinTone: number;
  readonly bodySize: number;
}

export interface RomTeam {
  readonly id: number;
  readonly name: string;
  readonly group: 'historia' | 'alius' | 'otros';
  readonly playerCount: number;
}

export interface RomPlayer {
  readonly romId: number;
  readonly unitNo: number;
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly description: string;
  readonly role: PlayerRole;
  readonly element: Element;
  readonly gender: 'M' | 'F';
  readonly schoolId: number;
  readonly schoolName: string;
  readonly teamIds?: readonly number[];
  readonly teamNames?: readonly string[];
  readonly aliases?: readonly string[];
  readonly statsMin: RomStatsBlock;
  readonly statsMax: RomStatsBlock;
  readonly statsGrowth: RomStatsBlock;
  readonly statCap: number;
  readonly freedom: number;
  readonly learnset: readonly RomLearnsetEntry[];
  readonly assets: RomPlayerAssets;
}

export interface RomPlayersFile {
  readonly meta: Record<string, unknown>;
  readonly growthCurves: readonly (readonly number[])[];
  readonly expTable: readonly number[];
  readonly teams?: readonly RomTeam[];
  readonly players: readonly RomPlayer[];
}

export interface RomFormationSlot {
  readonly slot: number;
  readonly role: PlayerRole;
  readonly xRaw: number;
  readonly yRaw: number;
  readonly x: number;
  readonly y: number;
}

export interface RomFormation {
  readonly romId: number;
  readonly entryId: number;
  readonly id: string;
  readonly name: string;
  readonly rawName: string;
  readonly isMinigame: boolean;
  readonly positions: readonly RomFormationSlot[];
}

export interface RomFormationsFile {
  readonly meta: Record<string, unknown>;
  readonly formations: readonly RomFormation[];
}

export interface RomDatabase {
  readonly players: readonly RomPlayer[];
  readonly teams: readonly RomTeam[];
  readonly hissatsu: readonly RomHissatsu[];
  readonly skills: readonly RomHissatsu[];
  readonly formations: readonly RomFormation[];
  readonly growthCurves: readonly (readonly number[])[];
  readonly expTable: readonly number[];
  readonly evolutionCurves: Readonly<Record<string, RomEvolutionCurve>>;
  readonly playersByRomId: ReadonlyMap<number, RomPlayer>;
  readonly playersById: ReadonlyMap<string, RomPlayer>;
  readonly teamsById: ReadonlyMap<number, RomTeam>;
  readonly hissatsuByRomId: ReadonlyMap<number, RomHissatsu>;
  readonly hissatsuById: ReadonlyMap<string, RomHissatsu>;
  readonly formationsByRomId: ReadonlyMap<number, RomFormation>;
}

export interface PvpPlayerBlueprint extends SquadPlayerBlueprint {
  readonly romId?: number;
  readonly faceId?: number;
  readonly faceUrl?: string;
}

export type PvpPresetId = 'balanced' | 'top';

export interface PvpMatchSetup {
  readonly presetId: PvpPresetId;
  readonly title: string;
  readonly subtitle: string;
  formationName: string;
  formationRomId?: number;
  readonly homeTeamName: string;
  readonly awayTeamName: string;
  readonly blueSquad: PvpPlayerBlueprint[];
  readonly redSquad: PvpPlayerBlueprint[];
  readonly blueBench: PvpPlayerBlueprint[];
  readonly redBench: PvpPlayerBlueprint[];
  readonly usedRomData: boolean;
  readonly evolutionRule: EvolutionRulePolicy;
}

export interface StatTrainingBonus {
  readonly tiro?: number;
  readonly fisico?: number;
  readonly control?: number;
  readonly defensa?: number;
  readonly rapidez?: number;
  readonly aguante?: number;
  readonly valor?: number;
}

export interface BuildProfileOptions {
  readonly level?: number;
  readonly unlockAllMoves?: boolean;
  readonly extraCommandIds?: readonly number[];
  readonly evolutionRule?: EvolutionRulePolicy;
  readonly progressManager?: HissatsuProgressManager;
  readonly trainingBonus?: StatTrainingBonus;
}

export interface CreatePvpMatchOptions {
  readonly evolutionRule?: EvolutionRulePolicy;
  readonly playerProgressManager?: HissatsuProgressManager;
  readonly rivalProgressManager?: HissatsuProgressManager;
  readonly trainingByRomId?: Readonly<Record<string, StatTrainingBonus>>;
  readonly extraHissatsuByRomId?: Readonly<Record<string, readonly number[]>>;
  readonly bonusLevelsByRomId?: Readonly<Record<string, number>>;
}

export interface CustomSquadConfig {
  readonly name: string;
  readonly level: number;
  readonly unlockAllMoves: boolean;
  readonly formationRomId: number;
  readonly starterRomIds: readonly number[];
  readonly benchRomIds: readonly number[];
}

export type SpriteDirection = 'down' | 'up' | 'left' | 'right';

export type SpriteAnimName =
  | 'idle_down'
  | 'walk_down'
  | 'idle_up'
  | 'walk_up'
  | 'idle_left'
  | 'walk_left'
  | 'idle_right'
  | 'walk_right';

export interface SpriteAnimFrameSpec {
  readonly frame: number;
  readonly durationMs: number;
}

export interface SpriteAnimSpec {
  readonly repeat: number;
  readonly frames: readonly SpriteAnimFrameSpec[];
}

export interface RomSpriteManifestEntry {
  readonly key: string;
  readonly romId: number;
  readonly name: string;
  readonly shortName: string;
  readonly role: PlayerRole;
  readonly kit: 'home' | 'away';
  readonly isGk: boolean;
  readonly file: string;
  readonly headSpriteId: number;
  readonly headPaletteId: number;
  readonly bodyId: number;
  readonly bodyPaletteId: number;
  readonly skinTone: number;
}

export interface RomSpriteManifest {
  readonly meta: {
    readonly source: string;
    readonly frameWidth: number;
    readonly frameHeight: number;
    readonly columns: number;
    readonly rows: number;
    readonly anchorX: number;
    readonly anchorY: number;
    readonly dsFps: number;
  };
  readonly animations: Readonly<Record<SpriteAnimName, SpriteAnimSpec>>;
  readonly sprites: Readonly<Record<string, RomSpriteManifestEntry>>;
}

const HISSATSU_PLAYABLE_TYPES = new Set<string>(['REGATE', 'BLOQUEO', 'TIRO', 'PARADA']);

let cachedDbPromise: Promise<RomDatabase | null> | null = null;
let cachedSpriteManifestPromise: Promise<RomSpriteManifest | null> | null = null;

export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Devuelve el nombre más reconocible en español:
 * - Si `shortName` es un mote distinto al nombre completo (ej. Torch / Claude Beacons,
 *   Gazelle / Bryce Whitingale, Aphrodite / Byron Love, Tori / Victoria Vanguard),
 *   muestra primero el mote y deja el nombre completo como subtítulo.
 * - Si `shortName` forma parte de `name` (ej. Mark / Mark Evans), muestra `name` directo.
 */
export function formatRomPlayerDisplayName(player: RomPlayer): {
  primary: string;
  subtitle: string | null;
} {
  const shortClean = player.shortName.trim();
  const fullClean = player.name.trim();
  if (!shortClean || shortClean === '???') {
    return { primary: fullClean, subtitle: null };
  }
  const normShort = normalizeSearchText(shortClean);
  const normFull = normalizeSearchText(fullClean);
  if (normShort && !normFull.includes(normShort)) {
    return { primary: shortClean, subtitle: fullClean };
  }
  return { primary: fullClean, subtitle: null };
}

export function getPlayerFaceUrl(faceId: number): string {
  return `/assets/ie2/faces/face_${faceId}.png`;
}

export function getPlayerSpriteUrl(fileName: string): string {
  return `/assets/ie2/sprites/${fileName}`;
}

export async function loadRomSpriteManifest(): Promise<RomSpriteManifest | null> {
  if (cachedSpriteManifestPromise !== null) {
    return cachedSpriteManifestPromise;
  }

  cachedSpriteManifestPromise = (async () => {
    try {
      const res = await fetch('/assets/ie2/sprites/animations.json', { cache: 'no-cache' });
      if (!res.ok) {
        return null;
      }
      return (await res.json()) as RomSpriteManifest;
    } catch {
      return null;
    }
  })();

  return cachedSpriteManifestPromise;
}

export async function loadRomDatabase(): Promise<RomDatabase | null> {
  if (cachedDbPromise !== null) {
    return cachedDbPromise;
  }

  cachedDbPromise = (async () => {
    try {
      const [playersRes, hissatsuRes, formationsRes] = await Promise.all([
        fetch('/data/players.json'),
        fetch('/data/hissatsu.json'),
        fetch('/data/formations.json'),
      ]);

      if (!playersRes.ok || !hissatsuRes.ok || !formationsRes.ok) {
        return null;
      }

      const [playersFile, hissatsuFile, formationsFile] = (await Promise.all([
        playersRes.json(),
        hissatsuRes.json(),
        formationsRes.json(),
      ])) as [RomPlayersFile, RomHissatsuFile, RomFormationsFile];

      const playersByRomId = new Map<number, RomPlayer>();
      const playersById = new Map<string, RomPlayer>();
      for (const p of playersFile.players) {
        playersByRomId.set(p.romId, p);
        playersById.set(p.id, p);
      }

      const hissatsuByRomId = new Map<number, RomHissatsu>();
      const hissatsuById = new Map<string, RomHissatsu>();
      for (const h of [...hissatsuFile.hissatsu, ...hissatsuFile.skills]) {
        hissatsuByRomId.set(h.romId, h);
        hissatsuById.set(h.id, h);
      }

      const formationsByRomId = new Map<number, RomFormation>();
      for (const f of formationsFile.formations) {
        formationsByRomId.set(f.romId, f);
      }

      const teams: RomTeam[] = playersFile.teams ? [...playersFile.teams] : [];
      const teamsById = new Map<number, RomTeam>();
      for (const t of teams) {
        teamsById.set(t.id, t);
      }

      return {
        players: playersFile.players,
        teams,
        hissatsu: hissatsuFile.hissatsu,
        skills: hissatsuFile.skills,
        formations: formationsFile.formations,
        growthCurves: playersFile.growthCurves,
        expTable: playersFile.expTable,
        evolutionCurves: hissatsuFile.evolutionCurves,
        playersByRomId,
        playersById,
        teamsById,
        hissatsuByRomId,
        hissatsuById,
        formationsByRomId,
      };
    } catch {
      return null;
    }
  })();

  return cachedDbPromise;
}

function interpolateStat(
  minVal: number,
  maxVal: number,
  growthType: number,
  level: number,
  curves: readonly (readonly number[])[],
): number {
  const safeLevel = Math.max(1, Math.min(99, Math.round(level)));
  const curve = curves[growthType] ?? curves[0];
  const pct = curve ? (curve[safeLevel - 1] ?? 100) : 100;
  return minVal + Math.floor(((maxVal - minVal) * pct) / 100);
}

/**
 * Calcula las estadísticas reales de IE2 para un jugador a cualquier nivel (1..99)
 * usando las curvas exactas de `logic/status_up.dat`.
 */
export function computePlayerStatsAtLevel(
  player: RomPlayer,
  level: number,
  growthCurves: readonly (readonly number[])[],
): PlayerStats {
  const clampedLevel = Math.max(1, Math.min(99, Math.round(level)));
  const pe = interpolateStat(
    player.statsMin.pe,
    player.statsMax.pe,
    player.statsGrowth.pe,
    clampedLevel,
    growthCurves,
  );
  const pt = interpolateStat(
    player.statsMin.pt,
    player.statsMax.pt,
    player.statsGrowth.pt,
    clampedLevel,
    growthCurves,
  );

  return {
    level: clampedLevel,
    pe,
    maxPe: pe,
    pt,
    maxPt: pt,
    tiro: interpolateStat(
      player.statsMin.tiro,
      player.statsMax.tiro,
      player.statsGrowth.tiro,
      clampedLevel,
      growthCurves,
    ),
    fisico: interpolateStat(
      player.statsMin.fisico,
      player.statsMax.fisico,
      player.statsGrowth.fisico,
      clampedLevel,
      growthCurves,
    ),
    control: interpolateStat(
      player.statsMin.control,
      player.statsMax.control,
      player.statsGrowth.control,
      clampedLevel,
      growthCurves,
    ),
    defensa: interpolateStat(
      player.statsMin.defensa,
      player.statsMax.defensa,
      player.statsGrowth.defensa,
      clampedLevel,
      growthCurves,
    ),
    rapidez: interpolateStat(
      player.statsMin.rapidez,
      player.statsMax.rapidez,
      player.statsGrowth.rapidez,
      clampedLevel,
      growthCurves,
    ),
    aguante: interpolateStat(
      player.statsMin.aguante,
      player.statsMax.aguante,
      player.statsGrowth.aguante,
      clampedLevel,
      growthCurves,
    ),
    valor: interpolateStat(
      player.statsMin.valor,
      player.statsMax.valor,
      player.statsGrowth.valor,
      clampedLevel,
      growthCurves,
    ),
  };
}

/**
 * Resuelve la potencia efectiva y etiqueta de evolución (G2..G5 o Sup./Aut.)
 * de una supertécnica a partir de `lvup_command.dat`.
 */
export function resolveHissatsuEvolution(
  db: RomDatabase,
  romTech: RomHissatsu,
  requestedStage: number | 'max' = 1,
): { stage: number; label: string; powerBonus: number; effectivePower: number; displayName: string } {
  const curve =
    romTech.evolutionGroupId !== null
      ? db.evolutionCurves[String(romTech.evolutionGroupId)]
      : undefined;

  if (!curve || curve.stages.length === 0) {
    return {
      stage: 1,
      label: '',
      powerBonus: 0,
      effectivePower: romTech.basePower,
      displayName: romTech.name,
    };
  }

  const targetStage =
    requestedStage === 'max'
      ? curve.maxStage
      : Math.max(1, Math.min(curve.maxStage, Math.round(requestedStage)));
  const stageInfo = curve.stages[targetStage - 1] ?? curve.stages[0];
  const label = stageInfo.label;

  return {
    stage: stageInfo.stage,
    label,
    powerBonus: stageInfo.powerBonus,
    effectivePower: romTech.basePower + stageInfo.powerBonus,
    displayName: label ? `${romTech.name} ${label}` : romTech.name,
  };
}

function isPlayableHissatsuType(type: string): type is HissatsuType {
  return HISSATSU_PLAYABLE_TYPES.has(type);
}

/**
 * Convierte un jugador de la ROM en un `PlayerProfile` listo para `duelEngine.ts`,
 * aplicando su retrato real (`face_{faceId}.png`) y la evolución real acumulada por usos.
 */
export function buildPlayerProfileFromRom(
  db: RomDatabase,
  romPlayer: RomPlayer,
  teamPrefix: 'blue' | 'red',
  options: BuildProfileOptions = {},
): PlayerProfile {
  const level = options.level ?? 50;
  const unlockAllMoves = options.unlockAllMoves ?? true;
  const evolutionRule = options.evolutionRule ?? DEFAULT_EVOLUTION_RULE;
  const progressManager =
    options.progressManager ??
    (teamPrefix === 'blue'
      ? defaultHissatsuProgress
      : new HissatsuProgressManager(new InMemoryHissatsuStore()));
  const baseStats = computePlayerStatsAtLevel(romPlayer, level, db.growthCurves);
  const tb = options.trainingBonus;
  const stats: PlayerStats = tb
    ? {
        ...baseStats,
        tiro: Math.max(1, baseStats.tiro + (tb.tiro ?? 0)),
        fisico: Math.max(1, baseStats.fisico + (tb.fisico ?? 0)),
        control: Math.max(1, baseStats.control + (tb.control ?? 0)),
        defensa: Math.max(1, baseStats.defensa + (tb.defensa ?? 0)),
        rapidez: Math.max(1, baseStats.rapidez + (tb.rapidez ?? 0)),
        aguante: Math.max(1, baseStats.aguante + (tb.aguante ?? 0)),
        valor: Math.max(1, baseStats.valor + (tb.valor ?? 0)),
      }
    : baseStats;

  const commandIds: number[] = [];
  for (const entry of romPlayer.learnset) {
    if (unlockAllMoves || (!entry.isStoryUnlock && entry.learnLevel <= level)) {
      commandIds.push(entry.commandId);
    }
  }
  if (options.extraCommandIds) {
    for (const cid of options.extraCommandIds) {
      const romTech = db.hissatsuByRomId.get(cid);
      // Regla IE2: técnicas de PARADA en huecos extra solo para porteros (POR)
      if (romTech && romTech.type === 'PARADA' && romPlayer.role !== 'POR') {
        continue;
      }
      if (!commandIds.includes(cid)) {
        commandIds.push(cid);
      }
    }
  }

  const playerIdentity = {
    id: `${teamPrefix}-${romPlayer.id}`,
    romId: romPlayer.romId,
  };

  const hissatsuList: Hissatsu[] = [];
  for (const cid of commandIds) {
    const romTech = db.hissatsuByRomId.get(cid);
    if (!romTech || !isPlayableHissatsuType(romTech.type) || romTech.element === null) {
      continue;
    }

    const isLongShot =
      romTech.isLongShot ?? (romTech.type === 'TIRO' && Boolean(romTech.specialFlag & 0x01));
    const isShotBlock =
      romTech.isShotBlock ?? (romTech.type === 'BLOQUEO' && Boolean(romTech.specialFlag & 0x02));
    const specialTag = romTech.specialTag ?? (isLongShot ? 'L' : isShotBlock ? 'B' : null);

    const baseTech: Hissatsu = {
      id: romTech.id,
      romId: romTech.romId,
      name: romTech.name,
      baseName: romTech.name,
      type: romTech.type,
      element: romTech.element,
      basePower: romTech.basePower,
      isLongShot,
      isShotBlock,
      specialTag,
      animBaseId: romTech.animBaseId ?? null,
      evolutionGroupId: romTech.evolutionGroupId,
      ptCost: romTech.ptCost,
    };

    hissatsuList.push(
      progressManager.applyEvolutionToHissatsu(
        playerIdentity,
        baseTech,
        db.evolutionCurves,
        evolutionRule,
      ),
    );
  }

  return {
    id: playerIdentity.id,
    romId: romPlayer.romId,
    faceId: romPlayer.assets.faceId,
    faceUrl: getPlayerFaceUrl(romPlayer.assets.faceId),
    name: romPlayer.name,
    shortName: romPlayer.shortName,
    role: romPlayer.role,
    element: romPlayer.element,
    stats,
    hissatsu: hissatsuList,
  };
}

interface RosterMemberSpec {
  readonly romId: number;
  readonly roleOverride?: PlayerRole;
  readonly extraCommandIds?: readonly number[];
}

const FALLBACK_442_SLOTS: readonly RomFormationSlot[] = [
  { slot: 0, role: 'POR', xRaw: 2048, yRaw: 3985, x: 0.5, y: 0.973 },
  { slot: 1, role: 'DEF', xRaw: 448, yRaw: 3090, x: 0.109, y: 0.754 },
  { slot: 2, role: 'DEF', xRaw: 1398, yRaw: 3270, x: 0.341, y: 0.798 },
  { slot: 3, role: 'DEF', xRaw: 2603, yRaw: 3270, x: 0.635, y: 0.798 },
  { slot: 4, role: 'DEF', xRaw: 3584, yRaw: 3062, x: 0.875, y: 0.748 },
  { slot: 5, role: 'MC', xRaw: 352, yRaw: 2271, x: 0.086, y: 0.554 },
  { slot: 6, role: 'MC', xRaw: 1270, yRaw: 2534, x: 0.31, y: 0.619 },
  { slot: 7, role: 'MC', xRaw: 3680, yRaw: 2271, x: 0.898, y: 0.554 },
  { slot: 8, role: 'MC', xRaw: 2603, yRaw: 2534, x: 0.635, y: 0.619 },
  { slot: 9, role: 'DEL', xRaw: 2027, yRaw: 2007, x: 0.495, y: 0.49 },
  { slot: 10, role: 'DEL', xRaw: 1504, yRaw: 2118, x: 0.367, y: 0.517 },
];

/**
 * Convierte un slot normalizado [0..1] de `formations.json` a coordenadas reales
 * del campo vertical compacto (`VERTICAL_PITCH`, 1020×1400), diferenciando `home` (ataca arriba)
 * y `away` (ataca abajo, espejado en X e Y).
 *
 * En `fmt.pkb` de IE2 los slots vienen en coordenadas de saque de centro (todos en campo propio,
 * y ∈ [0.47..0.85]). Aquí mapeamos `homeY` a su altura real de juego abierto para que los DEL
 * se anclen en campo rival y el bloque cubra todo el campo, mientras `spawnY` mantiene el saque legal.
 */
export function mapFormationSlotToPitch(
  slot: RomFormationSlot,
  teamPrefix: 'blue' | 'red',
  isKickoffForward: boolean,
): { homeX: number; homeY: number; spawnX: number; spawnY: number } {
  const { fieldX, fieldY, fieldWidth, fieldHeight } = VERTICAL_PITCH;
  const cx = fieldX + fieldWidth / 2;
  const cy = fieldY + fieldHeight / 2;
  const padX = 46;
  const padY = 40;

  const normX = teamPrefix === 'blue' ? slot.x : 1 - slot.x;

  if (slot.role === 'POR') {
    const gkY = teamPrefix === 'blue' ? fieldY + fieldHeight - 44 : fieldY + 44;
    return { homeX: cx, homeY: gkY, spawnX: cx, spawnY: gkY };
  }

  // Estirar el rango de saque de IE2 (y ≈ 0.47..0.84) a juego abierto real (0.24..0.79 en sentido azul)
  const rawProgressOwnHalf = clamp((slot.y - 0.47) / 0.37, 0, 1);
  let openNormYBlue = 0.24 + rawProgressOwnHalf * 0.55;
  if (slot.role === 'DEL') {
    openNormYBlue = clamp(openNormYBlue, 0.22, 0.34);
  } else if (slot.role === 'MC') {
    openNormYBlue = clamp(openNormYBlue, 0.38, 0.58);
  } else if (slot.role === 'DEF') {
    openNormYBlue = clamp(openNormYBlue, 0.64, 0.81);
  }
  const openNormY = teamPrefix === 'blue' ? openNormYBlue : 1 - openNormYBlue;

  const homeX = Math.round(fieldX + padX + clamp(normX, 0.05, 0.95) * (fieldWidth - padX * 2));
  const homeY = Math.round(fieldY + padY + clamp(openNormY, 0.08, 0.92) * (fieldHeight - padY * 2));

  // Coordenada de saque de centro: usa la altura original de saque y respeta el círculo central (r=118px)
  const kickoffNormY = teamPrefix === 'blue' ? slot.y : 1 - slot.y;
  const rawKickoffY = Math.round(
    fieldY + padY + clamp(kickoffNormY, 0.06, 0.94) * (fieldHeight - padY * 2),
  );
  const spawnY =
    teamPrefix === 'blue'
      ? Math.max(rawKickoffY, Math.round(cy + (isKickoffForward ? 36 : 78)))
      : Math.min(rawKickoffY, Math.round(cy - (isKickoffForward ? 148 : 172)));
  const spawnX = isKickoffForward ? Math.round(cx + (homeX - cx) * 0.45) : homeX;

  return { homeX, homeY, spawnX, spawnY };
}

function build11v11SquadFromFormation(
  db: RomDatabase,
  teamPrefix: 'blue' | 'red',
  formationRomId: number,
  roster: readonly RosterMemberSpec[],
  options: BuildProfileOptions,
  trainingByRomId?: Readonly<Record<string, StatTrainingBonus>>,
  bonusLevelsByRomId?: Readonly<Record<string, number>>,
): { squad: PvpPlayerBlueprint[]; formationName: string } {
  const formation = db.formationsByRomId.get(formationRomId);
  const slots =
    formation && formation.positions.length >= 11 ? formation.positions : FALLBACK_442_SLOTS;
  const formationName = formation?.name ?? '4-4-2';

  // Identificar el delantero más cercano al centro para situarlo cerca del círculo central
  let kickoffForwardIdx = -1;
  let bestForwardScore = Number.POSITIVE_INFINITY;
  for (let i = 0; i < slots.length; i++) {
    if (slots[i].role === 'DEL') {
      const score = Math.abs(slots[i].x - 0.5) + Math.abs(slots[i].y - 0.5);
      if (score < bestForwardScore) {
        bestForwardScore = score;
        kickoffForwardIdx = i;
      }
    }
  }

  const result: PvpPlayerBlueprint[] = [];
  const count = Math.min(slots.length, roster.length);

  for (let i = 0; i < count; i++) {
    const member = roster[i];
    const slot = slots[i];
    const romPlayer = db.playersByRomId.get(member.romId);
    if (!romPlayer) {
      continue;
    }

    const bonusLv = bonusLevelsByRomId?.[String(romPlayer.romId)] ?? 0;
    const effectiveLevel = Math.min(99, (options.level ?? 50) + bonusLv);
    const baseProfile = buildPlayerProfileFromRom(db, romPlayer, teamPrefix, {
      ...options,
      level: effectiveLevel,
      extraCommandIds: member.extraCommandIds,
      trainingBonus: trainingByRomId?.[String(romPlayer.romId)],
    });
    const assignedRole: PlayerRole = member.roleOverride ?? slot.role;
    const profile: PlayerProfile =
      assignedRole !== baseProfile.role ? { ...baseProfile, role: assignedRole } : baseProfile;

    const coords = mapFormationSlotToPitch(slot, teamPrefix, i === kickoffForwardIdx);
    result.push({
      profile,
      homeX: coords.homeX,
      homeY: coords.homeY,
      spawnX: coords.spawnX,
      spawnY: coords.spawnY,
      romId: romPlayer.romId,
      faceId: romPlayer.assets.faceId,
      faceUrl: getPlayerFaceUrl(romPlayer.assets.faceId),
    });
  }

  return { squad: result, formationName };
}

function buildBenchSquad(
  db: RomDatabase,
  teamPrefix: 'blue' | 'red',
  benchSpecs: readonly RosterMemberSpec[],
  options: BuildProfileOptions,
  trainingByRomId?: Readonly<Record<string, StatTrainingBonus>>,
  bonusLevelsByRomId?: Readonly<Record<string, number>>,
): PvpPlayerBlueprint[] {
  const bench: PvpPlayerBlueprint[] = [];
  for (const member of benchSpecs) {
    const romPlayer = db.playersByRomId.get(member.romId);
    if (!romPlayer) {
      continue;
    }
    const bonusLv = bonusLevelsByRomId?.[String(romPlayer.romId)] ?? 0;
    const effectiveLevel = Math.min(99, (options.level ?? 50) + bonusLv);
    const baseProfile = buildPlayerProfileFromRom(db, romPlayer, teamPrefix, {
      ...options,
      level: effectiveLevel,
      extraCommandIds: member.extraCommandIds,
      trainingBonus: trainingByRomId?.[String(romPlayer.romId)],
    });
    const profile: PlayerProfile =
      member.roleOverride && member.roleOverride !== baseProfile.role
        ? { ...baseProfile, role: member.roleOverride }
        : baseProfile;
    bench.push({
      profile,
      homeX: 0,
      homeY: 0,
      spawnX: 0,
      spawnY: 0,
      romId: romPlayer.romId,
      faceId: romPlayer.assets.faceId,
      faceUrl: getPlayerFaceUrl(romPlayer.assets.faceId),
    });
  }
  return bench;
}

export const PRESET_BALANCED_HOME_STARTERS: readonly number[] = [
  1, 2, 3, 1025, 5, 6, 29, 7, 1024, 10, 11,
];
export const PRESET_BALANCED_HOME_BENCH: readonly number[] = [15, 4, 9, 12, 1582];

export const PRESET_TOP_HOME_STARTERS: readonly number[] = [
  1, 2, 1531, 1025, 1567, 29, 1024, 157, 1514, 10, 1406,
];
export const PRESET_TOP_HOME_BENCH: readonly number[] = [1580, 3, 1585, 1588, 1582];

/**
 * Construye un partido PvP vs IA usando una de las 4 plantillas editables del usuario
 * (11 titulares + 5 suplentes + formación elegida + entrenamientos aplicados).
 */
export function createCustomPvpMatch(
  db: RomDatabase | null,
  userSquad: CustomSquadConfig,
  rivalPresetId: PvpPresetId = 'balanced',
  options: CreatePvpMatchOptions = {},
): PvpMatchSetup {
  const rivalTemplate = createPvpPresetMatch(db, rivalPresetId, options);
  if (!db) {
    return rivalTemplate;
  }

  const evolutionRule = options.evolutionRule ?? DEFAULT_EVOLUTION_RULE;
  const playerProgress = options.playerProgressManager ?? defaultHissatsuProgress;
  const blueOpts: BuildProfileOptions = {
    level: userSquad.level,
    unlockAllMoves: userSquad.unlockAllMoves,
    evolutionRule,
    progressManager: playerProgress,
  };

  const mergeExtraIds = (romId: number): number[] | undefined => {
    const list: number[] = [];
    if (romId === 1531) {
      list.push(387);
    }
    const customExtras = options.extraHissatsuByRomId?.[String(romId)];
    if (customExtras) {
      for (const cid of customExtras) {
        if (!list.includes(cid)) {
          list.push(cid);
        }
      }
    }
    return list.length > 0 ? list : undefined;
  };

  const starterSpecs: RosterMemberSpec[] = userSquad.starterRomIds.map((romId) => ({
    romId,
    extraCommandIds: mergeExtraIds(romId),
  }));
  const benchSpecs: RosterMemberSpec[] = userSquad.benchRomIds.map((romId) => ({
    romId,
    extraCommandIds: mergeExtraIds(romId),
  }));

  const blueBuilt = build11v11SquadFromFormation(
    db,
    'blue',
    userSquad.formationRomId,
    starterSpecs,
    blueOpts,
    options.trainingByRomId,
    options.bonusLevelsByRomId,
  );
  const blueBench = buildBenchSquad(
    db,
    'blue',
    benchSpecs,
    blueOpts,
    options.trainingByRomId,
    options.bonusLevelsByRomId,
  );

  return {
    presetId: rivalPresetId,
    title: `${userSquad.name} vs ${rivalTemplate.awayTeamName}`,
    subtitle: `11v11 ${blueBuilt.formationName} · Nv. ${userSquad.level} · ${blueBench.length} suplentes`,
    formationName: blueBuilt.formationName,
    formationRomId: userSquad.formationRomId,
    homeTeamName: userSquad.name.toUpperCase().slice(0, 14),
    awayTeamName: rivalTemplate.awayTeamName,
    blueSquad: blueBuilt.squad,
    redSquad: rivalTemplate.redSquad,
    blueBench,
    redBench: rivalTemplate.redBench,
    usedRomData: true,
    evolutionRule,
  };
}

/**
 * Construye uno de los dos presets PvP 11v11 usando jugadores, técnicas y formaciones
 * reales de la ROM (`formations.json`):
 * - `balanced`: PvP Equilibrado 11v11 (4-4-2 · Nv. 50 · evolución real por usos)
 * - `top`: PvP Top / Roto 11v11 (4-3-3 · Nv. 99 · estrellas IE2 · evolución real por usos)
 *
 * Admite `options.evolutionRule` para que un futuro modo Torneo pueda aplicar reglas distintas.
 * Si la base de datos de la ROM no está disponible, hace fallback limpio a `samplePlayers.ts`.
 */
export function createPvpPresetMatch(
  db: RomDatabase | null,
  presetId: PvpPresetId = 'balanced',
  options: CreatePvpMatchOptions = {},
): PvpMatchSetup {
  const evolutionRule = options.evolutionRule ?? DEFAULT_EVOLUTION_RULE;
  const playerProgress = options.playerProgressManager ?? defaultHissatsuProgress;
  const rivalProgress =
    options.rivalProgressManager ?? new HissatsuProgressManager(new InMemoryHissatsuStore());

  if (!db) {
    return {
      presetId,
      title: 'Fallback local',
      subtitle: 'Datos locales de muestra (ejecuta npm run extract:rom)',
      formationName: '1-2-1-1',
      homeTeamName: 'RAIMON',
      awayTeamName: 'ROYAL',
      blueSquad: createBlueSquad(),
      redSquad: createRedSquad(),
      blueBench: [],
      redBench: [],
      usedRomData: false,
      evolutionRule,
    };
  }

  if (presetId === 'top') {
    // Preset "Top / Roto" 16v16 (11 titulares en 4-3-3 + 5 suplentes): Nv. 99 + learnset completo
    const blueRoster: RosterMemberSpec[] = [
      { romId: 1 },                                  // 0: POR Mark Evans
      { romId: 2 },                                  // 1: DEF Nathan Swift
      { romId: 1531, extraCommandIds: [387] },       // 2: DEF Scott Banyan (+ Campo torbellino [B])
      { romId: 1025 },                               // 3: DEF Bobby Shearer
      { romId: 1567 },                               // 4: DEF Hurley Kane
      { romId: 29 },                                 // 5: MC Jude Sharp
      { romId: 1024 },                               // 6: MC Erik Eagle
      { romId: 157 },                                // 7: MC Byron Love
      { romId: 1514 },                               // 8: DEL Shawn Froste
      { romId: 10 },                                 // 9: DEL Axel Blaze
      { romId: 1406 },                               // 10: DEL Xene
    ];
    const blueBenchSpecs: RosterMemberSpec[] = [
      { romId: 1580 }, // POR Thomas Feldt
      { romId: 3 },    // DEF Jack Wallside
      { romId: 1585 }, // MC Steve Grim
      { romId: 1588 }, // MC Maxwell Carson
      { romId: 1582 }, // DEL Shadow Cimmerian
    ];

    const redRoster: RosterMemberSpec[] = [
      { romId: 1548 },                               // 0: POR Darren LaChance
      { romId: 1490, roleOverride: 'DEF' },          // 1: DEF Victoria Vanguard
      { romId: 1464 },                               // 2: DEF Clear
      { romId: 1465 },                               // 3: DEF Gocker
      { romId: 1583 },                               // 4: DEF Jim Wraith
      { romId: 1405 },                               // 5: MC Bellatrix
      { romId: 1455 },                               // 6: MC Bomber
      { romId: 1466 },                               // 7: MC Icer
      { romId: 1460 },                               // 8: DEL Claude Beacons (Torch)
      { romId: 1471 },                               // 9: DEL Bryce Whitingale (Gazelle)
      { romId: 1461 },                               // 10: DEL Neppten
    ];
    const redBenchSpecs: RosterMemberSpec[] = [
      { romId: 1396 }, // POR Nero
      { romId: 1581 }, // DEF Malcolm Night
      { romId: 1584 }, // MC Tod Ironside
      { romId: 1382 }, // MC Janus
      { romId: 1542 }, // DEL David Samford
    ];

    const blueOpts: BuildProfileOptions = {
      level: 99,
      unlockAllMoves: true,
      evolutionRule,
      progressManager: playerProgress,
    };

    const redOpts: BuildProfileOptions = {
      level: 99,
      unlockAllMoves: true,
      evolutionRule,
      progressManager: rivalProgress,
    };

    const blueBuilt = build11v11SquadFromFormation(db, 'blue', 8, blueRoster, blueOpts);
    const redBuilt = build11v11SquadFromFormation(db, 'red', 8, redRoster, redOpts);

    return {
      presetId: 'top',
      title: 'PvP Top / Roto 11v11 (Nv. 99)',
      subtitle: `11v11 ${blueBuilt.formationName} · Nv. 99 · 5 suplentes`,
      formationName: blueBuilt.formationName,
      formationRomId: 8,
      homeTeamName: 'ALL-STARS',
      awayTeamName: 'CAOS IX',
      blueSquad: blueBuilt.squad,
      redSquad: redBuilt.squad,
      blueBench: buildBenchSquad(db, 'blue', blueBenchSpecs, blueOpts),
      redBench: buildBenchSquad(db, 'red', redBenchSpecs, redOpts),
      usedRomData: true,
      evolutionRule,
    };
  }

  // Preset "Equilibrado" 16v16 (11 titulares en 4-4-2 + 5 suplentes): Nv. 50
  const blueRoster: RosterMemberSpec[] = [
    { romId: 1 },    // 0: POR Mark Evans
    { romId: 2 },    // 1: DEF Nathan Swift
    { romId: 3 },    // 2: DEF Jack Wallside
    { romId: 1025 }, // 3: DEF Bobby Shearer
    { romId: 5 },    // 4: DEF Tod Ironside
    { romId: 6 },    // 5: MC Steve Grim
    { romId: 29 },   // 6: MC Jude Sharp
    { romId: 7 },    // 7: MC Tim Saunders
    { romId: 1024 }, // 8: MC Erik Eagle
    { romId: 10 },   // 9: DEL Axel Blaze
    { romId: 11 },   // 10: DEL Kevin Dragonfly
  ];
  const blueBenchSpecs: RosterMemberSpec[] = [
    { romId: 15 },   // POR Silvia Woods
    { romId: 4 },    // DEF Jim Wraith
    { romId: 9 },    // DEL Maxwell Carson
    { romId: 12 },   // DEL William Glass
    { romId: 1582 }, // DEL Shadow Cimmerian
  ];

  const redRoster: RosterMemberSpec[] = [
    { romId: 20 },                         // 0: POR Joseph King
    { romId: 1490, roleOverride: 'DEF' },  // 1: DEF Victoria Vanguard
    { romId: 1526 },                       // 2: DEF Scott Banyan
    { romId: 133 },                        // 3: DEF Malcolm Night
    { romId: 1567 },                       // 4: DEF Hurley Kane
    { romId: 8 },                          // 5: MC Sam Kincaid
    { romId: 157 },                        // 6: MC Byron Love
    { romId: 1382 },                       // 7: MC Janus
    { romId: 1541 },                       // 8: MC Caleb Stonewall
    { romId: 1514 },                       // 9: DEL Shawn Froste
    { romId: 30 },                         // 10: DEL David Samford
  ];
  const redBenchSpecs: RosterMemberSpec[] = [
    { romId: 1548 }, // POR Darren LaChance
    { romId: 1583 }, // DEF Jim Wraith
    { romId: 1539 }, // MC Sue Sparrow
    { romId: 1460 }, // DEL Claude Beacons (Torch)
    { romId: 1471 }, // DEL Bryce Whitingale (Gazelle)
  ];

  const blueBalancedOpts: BuildProfileOptions = {
    level: 50,
    unlockAllMoves: false,
    evolutionRule,
    progressManager: playerProgress,
  };

  const redBalancedOpts: BuildProfileOptions = {
    level: 50,
    unlockAllMoves: false,
    evolutionRule,
    progressManager: rivalProgress,
  };

  const blueBuilt = build11v11SquadFromFormation(db, 'blue', 0, blueRoster, blueBalancedOpts);
  const redBuilt = build11v11SquadFromFormation(db, 'red', 0, redRoster, redBalancedOpts);

  return {
    presetId: 'balanced',
    title: 'PvP Equilibrado 11v11 (Nv. 50)',
    subtitle: `11v11 ${blueBuilt.formationName} · Nv. 50 · 5 suplentes`,
    formationName: blueBuilt.formationName,
    formationRomId: 0,
    homeTeamName: 'RAIMON',
    awayTeamName: 'SELECCIÓN',
    blueSquad: blueBuilt.squad,
    redSquad: redBuilt.squad,
    blueBench: buildBenchSquad(db, 'blue', blueBenchSpecs, blueBalancedOpts),
    redBench: buildBenchSquad(db, 'red', redBenchSpecs, redBalancedOpts),
    usedRomData: true,
    evolutionRule,
  };
}
