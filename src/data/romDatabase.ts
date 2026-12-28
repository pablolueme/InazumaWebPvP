import type {
  Element,
  Hissatsu,
  HissatsuType,
  PlayerProfile,
  PlayerRole,
  PlayerStats,
} from '../core/duelEngine';
import { createBlueSquad, createRedSquad } from './samplePlayers';
import type { SquadPlayerBlueprint } from './samplePlayers';

export type EvolutionFamily = 'GRADO' | 'NIVEL';

export type RomCommandType =
  | HissatsuType
  | 'TALENTO'
  | 'ACCION_REGATE'
  | 'ACCION_BLOQUEO'
  | 'ACCION_TIRO'
  | 'ACCION_PARADA';

export interface RomEvolutionStage {
  readonly stage: number;
  readonly label: string;
  readonly usesRequired: number;
  readonly powerBonus: number;
}

export interface RomEvolutionCurve {
  readonly groupId: number;
  readonly family: EvolutionFamily;
  readonly maxStage: number;
  readonly stages: readonly RomEvolutionStage[];
}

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
  readonly hissatsu: readonly RomHissatsu[];
  readonly skills: readonly RomHissatsu[];
  readonly formations: readonly RomFormation[];
  readonly growthCurves: readonly (readonly number[])[];
  readonly expTable: readonly number[];
  readonly evolutionCurves: Readonly<Record<string, RomEvolutionCurve>>;
  readonly playersByRomId: ReadonlyMap<number, RomPlayer>;
  readonly playersById: ReadonlyMap<string, RomPlayer>;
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
  readonly homeTeamName: string;
  readonly awayTeamName: string;
  readonly blueSquad: PvpPlayerBlueprint[];
  readonly redSquad: PvpPlayerBlueprint[];
  readonly usedRomData: boolean;
}

export interface BuildProfileOptions {
  readonly level?: number;
  readonly evolutionStage?: number | 'max';
  readonly unlockAllMoves?: boolean;
  readonly extraCommandIds?: readonly number[];
}

const HISSATSU_PLAYABLE_TYPES = new Set<string>(['REGATE', 'BLOQUEO', 'TIRO', 'PARADA']);

let cachedDbPromise: Promise<RomDatabase | null> | null = null;

export function getPlayerFaceUrl(faceId: number): string {
  return `/assets/ie2/faces/face_${faceId}.png`;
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

      return {
        players: playersFile.players,
        hissatsu: hissatsuFile.hissatsu,
        skills: hissatsuFile.skills,
        formations: formationsFile.formations,
        growthCurves: playersFile.growthCurves,
        expTable: playersFile.expTable,
        evolutionCurves: hissatsuFile.evolutionCurves,
        playersByRomId,
        playersById,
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
 * Convierte un jugador de la ROM en un `PlayerProfile` listo para `duelEngine.ts`.
 */
export function buildPlayerProfileFromRom(
  db: RomDatabase,
  romPlayer: RomPlayer,
  teamPrefix: 'blue' | 'red',
  options: BuildProfileOptions = {},
): PlayerProfile {
  const level = options.level ?? 50;
  const evoStage = options.evolutionStage ?? 1;
  const unlockAllMoves = options.unlockAllMoves ?? true;
  const stats = computePlayerStatsAtLevel(romPlayer, level, db.growthCurves);

  const commandIds: number[] = [];
  for (const entry of romPlayer.learnset) {
    if (unlockAllMoves || (!entry.isStoryUnlock && entry.learnLevel <= level)) {
      commandIds.push(entry.commandId);
    }
  }
  if (options.extraCommandIds) {
    for (const cid of options.extraCommandIds) {
      if (!commandIds.includes(cid)) {
        commandIds.push(cid);
      }
    }
  }

  const hissatsuList: Hissatsu[] = [];
  for (const cid of commandIds) {
    const romTech = db.hissatsuByRomId.get(cid);
    if (!romTech || !isPlayableHissatsuType(romTech.type) || romTech.element === null) {
      continue;
    }
    const evo = resolveHissatsuEvolution(db, romTech, evoStage);
    hissatsuList.push({
      id: evo.stage > 1 ? `${romTech.id}-s${evo.stage}` : romTech.id,
      name: evo.displayName,
      type: romTech.type,
      element: romTech.element,
      basePower: evo.effectivePower,
      ptCost: romTech.ptCost,
    });
  }

  return {
    id: `${teamPrefix}-${romPlayer.id}`,
    name: romPlayer.name,
    shortName: romPlayer.shortName,
    role: romPlayer.role,
    element: romPlayer.element,
    stats,
    hissatsu: hissatsuList,
  };
}

interface SlotPlacement {
  readonly romId: number;
  readonly roleOverride?: PlayerRole;
  readonly homeX: number;
  readonly homeY: number;
  readonly spawnX: number;
  readonly spawnY: number;
  readonly extraCommandIds?: readonly number[];
}

const BLUE_5V5_SLOTS = [
  { homeX: 1100, homeY: 3015, spawnX: 1100, spawnY: 3015 }, // POR
  { homeX: 680, homeY: 2260, spawnX: 700, spawnY: 2180 },   // DEF izq
  { homeX: 1520, homeY: 2260, spawnX: 1490, spawnY: 2180 }, // DEF der
  { homeX: 1100, homeY: 1740, spawnX: 1100, spawnY: 1710 }, // MC
  { homeX: 1360, homeY: 1360, spawnX: 1340, spawnY: 1480 }, // DEL
] as const;

const RED_5V5_SLOTS = [
  { homeX: 1100, homeY: 185, spawnX: 1100, spawnY: 185 },   // POR
  { homeX: 720, homeY: 840, spawnX: 720, spawnY: 880 },     // DEF izq
  { homeX: 1480, homeY: 840, spawnX: 1480, spawnY: 880 },   // DEF der
  { homeX: 1100, homeY: 1240, spawnX: 1100, spawnY: 1260 }, // MC
  { homeX: 880, homeY: 1440, spawnX: 900, spawnY: 1460 },   // DEL
] as const;

function buildSquadFromPlacements(
  db: RomDatabase,
  teamPrefix: 'blue' | 'red',
  placements: readonly SlotPlacement[],
  options: BuildProfileOptions,
): PvpPlayerBlueprint[] {
  const result: PvpPlayerBlueprint[] = [];
  for (const slot of placements) {
    const romPlayer = db.playersByRomId.get(slot.romId);
    if (!romPlayer) {
      continue;
    }
    const baseProfile = buildPlayerProfileFromRom(db, romPlayer, teamPrefix, {
      ...options,
      extraCommandIds: slot.extraCommandIds,
    });
    const profile: PlayerProfile = slot.roleOverride
      ? { ...baseProfile, role: slot.roleOverride }
      : baseProfile;

    result.push({
      profile,
      homeX: slot.homeX,
      homeY: slot.homeY,
      spawnX: slot.spawnX,
      spawnY: slot.spawnY,
      romId: romPlayer.romId,
      faceId: romPlayer.assets.faceId,
      faceUrl: getPlayerFaceUrl(romPlayer.assets.faceId),
    });
  }
  return result;
}

/**
 * Construye uno de los dos presets PvP personalizados usando jugadores y técnicas reales de la ROM:
 * - `balanced`: PvP Equilibrado (Nv. 50, evolución etapa 2 = G2 / Sup.)
 * - `top`: PvP Top / Roto (Nv. 99, evolución al máximo = G5 / Aut.)
 *
 * Si la base de datos de la ROM no está disponible, hace fallback limpio a `samplePlayers.ts`.
 */
export function createPvpPresetMatch(
  db: RomDatabase | null,
  presetId: PvpPresetId = 'balanced',
): PvpMatchSetup {
  if (!db) {
    return {
      presetId,
      title: 'Fallback local',
      subtitle: 'Datos locales de muestra (ejecuta npm run extract:rom)',
      homeTeamName: 'RAIMON',
      awayTeamName: 'ROYAL',
      blueSquad: createBlueSquad(),
      redSquad: createRedSquad(),
      usedRomData: false,
    };
  }

  if (presetId === 'top') {
    // Preset "Top / Roto": Nv. 99 + técnicas evolucionadas al máximo (G5 / Aut.)
    const bluePlacements: SlotPlacement[] = [
      // POR Mark Evans (Superpuño invencible G5, La Tierra G5, Mano mágica Aut.)
      { romId: 1, ...BLUE_5V5_SLOTS[0] },
      // DEF Scott Banyan (alt cap 535 + Campo torbellino)
      { romId: 1531, ...BLUE_5V5_SLOTS[1], extraCommandIds: [130] },
      // DEF Hurley Kane (Bloqueo ballena, Corte giratorio, Remate tsunami)
      { romId: 1567, ...BLUE_5V5_SLOTS[2] },
      // MC Jude Sharp (cap 555: Espejismo de balón Aut., Corte giratorio Aut., Empuje trillizo)
      { romId: 29, ...BLUE_5V5_SLOTS[3] },
      // DEL Shawn Froste fusionado (Aullido de lobo G5, Ventisca eterna, Regate aurora, Paisaje helado)
      { romId: 1514, ...BLUE_5V5_SLOTS[4] },
    ];

    const redPlacements: SlotPlacement[] = [
      // POR Darren LaChance (Manos infinitas G5, Mano mágica Bosque Aut., Mano celestial Bosque Aut.)
      { romId: 1548, ...RED_5V5_SLOTS[0] },
      // DEF Victoria Vanguard (Torre perfecta Aut., Torre inexpugnable)
      { romId: 1490, roleOverride: 'DEF', ...RED_5V5_SLOTS[1] },
      // DEF/MC Byron Love (Hora celestial Aut., Disparo sagrado G5, Sabiduría divina)
      { romId: 157, roleOverride: 'DEF', ...RED_5V5_SLOTS[2] },
      // MC Claude Beacons / Torch (Pantalla ígnea, Llamarada atómica, Ventisca de fuego)
      { romId: 1460, roleOverride: 'MC', ...RED_5V5_SLOTS[3] },
      // DEL Bryce Whitingale / Gazelle (Bomba géiser, Balón iceberg, Ventisca de fuego)
      { romId: 1471, ...RED_5V5_SLOTS[4] },
    ];

    const opts: BuildProfileOptions = {
      level: 99,
      evolutionStage: 'max',
      unlockAllMoves: true,
    };

    return {
      presetId: 'top',
      title: 'PvP Top / Roto (Nv. 99)',
      subtitle: 'Estrellas de IE2 al nivel máximo con técnicas en G5 / Aut.',
      homeTeamName: 'ALL-STARS',
      awayTeamName: 'CAOS IX',
      blueSquad: buildSquadFromPlacements(db, 'blue', bluePlacements, opts),
      redSquad: buildSquadFromPlacements(db, 'red', redPlacements, opts),
      usedRomData: true,
    };
  }

  // Preset "Equilibrado": Nv. 50 + técnicas en etapa 2 (G2 / Sup.) sin desbloqueos de historia rotos
  const bluePlacements: SlotPlacement[] = [
    { romId: 1, ...BLUE_5V5_SLOTS[0] },  // POR Mark Evans
    { romId: 3, ...BLUE_5V5_SLOTS[1] },  // DEF Jack Wallside
    { romId: 2, ...BLUE_5V5_SLOTS[2] },  // DEF Nathan Swift
    { romId: 29, ...BLUE_5V5_SLOTS[3] }, // MC Jude Sharp
    { romId: 10, ...BLUE_5V5_SLOTS[4] }, // DEL Axel Blaze
  ];

  const redPlacements: SlotPlacement[] = [
    { romId: 20, ...RED_5V5_SLOTS[0] },                       // POR Joseph King
    { romId: 1490, roleOverride: 'DEF', ...RED_5V5_SLOTS[1] }, // DEF Victoria Vanguard
    { romId: 1567, ...RED_5V5_SLOTS[2] },                      // DEF Hurley Kane
    { romId: 157, ...RED_5V5_SLOTS[3] },                       // MC Byron Love
    { romId: 1514, ...RED_5V5_SLOTS[4] },                      // DEL Shawn Froste
  ];

  const balancedOpts: BuildProfileOptions = {
    level: 50,
    evolutionStage: 2,
    unlockAllMoves: false,
  };

  return {
    presetId: 'balanced',
    title: 'PvP Equilibrado (Nv. 50)',
    subtitle: 'Duelo competitivo balanceado con técnicas en etapa 2 (G2 / Sup.)',
    homeTeamName: 'RAIMON',
    awayTeamName: 'SELECCIÓN',
    blueSquad: buildSquadFromPlacements(db, 'blue', bluePlacements, balancedOpts),
    redSquad: buildSquadFromPlacements(db, 'red', redPlacements, balancedOpts),
    usedRomData: true,
  };
}
