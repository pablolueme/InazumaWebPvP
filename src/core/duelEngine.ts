import { clamp } from './matchTypes';

export type Element = 'AIRE' | 'BOSQUE' | 'FUEGO' | 'MONTANA';

export type HissatsuType = 'REGATE' | 'BLOQUEO' | 'TIRO' | 'PARADA';

export type PlayerRole = 'POR' | 'DEF' | 'MC' | 'DEL';

export type DuelAction = 'IZQUIERDA' | 'DERECHA' | 'SUPERTECNICA';

export interface PlayerStats {
  level: number;
  pe: number;
  maxPe: number;
  pt: number;
  maxPt: number;
  tiro: number;
  fisico: number;
  control: number;
  defensa: number;
  rapidez: number;
  aguante: number;
  valor: number;
}

export type HissatsuEvolutionFamily = 'GRADO' | 'NIVEL';

export interface HissatsuEvolutionStage {
  readonly stage: number;
  readonly label: string;
  readonly usesRequired: number;
  readonly powerBonus: number;
}

export interface HissatsuEvolutionCurve {
  readonly groupId: number;
  readonly family: HissatsuEvolutionFamily;
  readonly maxStage: number;
  readonly stages: readonly HissatsuEvolutionStage[];
}

export interface Hissatsu {
  readonly id: string;
  readonly romId?: number;
  readonly name: string;
  readonly baseName?: string;
  readonly type: HissatsuType;
  readonly element: Element;
  readonly basePower: number;
  readonly evolutionBonus?: number;
  readonly evolutionStage?: number;
  readonly evolutionLabel?: string;
  readonly evolutionGroupId?: number | null;
  readonly usesCount?: number;
  readonly nextStageUses?: number | null;
  readonly nextStageLabel?: string | null;
  readonly ptCost: number;
}

export interface PlayerProfile {
  readonly id: string;
  readonly romId?: number;
  readonly faceId?: number;
  readonly faceUrl?: string;
  readonly name: string;
  readonly shortName: string;
  readonly role: PlayerRole;
  readonly element: Element;
  readonly stats: PlayerStats;
  readonly hissatsu: Hissatsu[];
}

export interface DuelChoice {
  readonly action: DuelAction;
  readonly hissatsu?: Hissatsu;
}

export type DuelWinner = 'attacker' | 'defender';

export type DuelResolutionReason =
  | 'OPPOSITE_SIDES'
  | 'NORMAL_CLASH'
  | 'HISSATSU_CLASH'
  | 'UNANSWERED_HISSATSU';

export interface DuelBreakdownSide {
  readonly keyStatTag: string;
  readonly detailText: string;
  readonly elementMult: number;
  readonly pePercent: number;
}

export interface DuelResult {
  readonly winner: DuelWinner;
  readonly reason: DuelResolutionReason;
  readonly attackerChoice: DuelChoice;
  readonly defenderChoice: DuelChoice;
  readonly attackerPower: number | null;
  readonly defenderPower: number | null;
  readonly attackerBreakdown: DuelBreakdownSide | null;
  readonly defenderBreakdown: DuelBreakdownSide | null;
  readonly attackerPeCost: number;
  readonly defenderPeCost: number;
  readonly attackerPtCost: number;
  readonly defenderPtCost: number;
  readonly summaryText: string;
}

export interface ShotChoice {
  readonly isHissatsu: boolean;
  readonly hissatsu?: Hissatsu;
}

export interface ShotDuelResult {
  readonly isGoal: boolean;
  readonly shooterChoice: ShotChoice;
  readonly keeperChoice: ShotChoice;
  readonly shotPower: number;
  readonly catchPower: number;
  readonly shooterBreakdown: DuelBreakdownSide;
  readonly keeperBreakdown: DuelBreakdownSide;
  readonly shooterPeCost: number;
  readonly keeperPeCost: number;
  readonly shooterPtCost: number;
  readonly keeperPtCost: number;
  readonly summaryText: string;
}

const ELEMENT_STRENGTH: Record<Element, Element> = {
  AIRE: 'BOSQUE',
  BOSQUE: 'FUEGO',
  FUEGO: 'MONTANA',
  MONTANA: 'AIRE',
};

const NORMAL_DUEL_PE_COST = 6;
const HISSATSU_DUEL_PE_COST = 10;

export function getElementMultiplier(actorElement: Element, opponentElement: Element): number {
  if (ELEMENT_STRENGTH[actorElement] === opponentElement) {
    return 1.2;
  }
  if (ELEMENT_STRENGTH[opponentElement] === actorElement) {
    return 0.8;
  }
  return 1.0;
}

export function getLevelMultiplier(level: number): number {
  return 1 + Math.max(1, level) * 0.02;
}

export function getPeFactor(pe: number, maxPe: number): number {
  if (maxPe <= 0) {
    return 1;
  }
  const ratio = clamp(pe / maxPe, 0, 1);
  // Factor de PE restante: 1.0 con PE completo y decae progresivamente hasta 0.5 al agotarse
  return 0.5 + 0.5 * ratio;
}

export function getHissatsuEvolutionBonus(hissatsu?: Hissatsu): number {
  return hissatsu?.evolutionBonus ?? 0;
}

export function getEffectiveHissatsuPower(hissatsu: Hissatsu): number {
  return hissatsu.basePower + getHissatsuEvolutionBonus(hissatsu);
}

export function getHissatsuDisplayName(hissatsu: Hissatsu): string {
  const base = hissatsu.baseName ?? hissatsu.name;
  const label = hissatsu.evolutionLabel?.trim();
  if (label && !hissatsu.name.endsWith(` ${label}`)) {
    return `${base} ${label}`;
  }
  return hissatsu.name;
}

export function getAffordableHissatsu(profile: PlayerProfile, type: HissatsuType): Hissatsu[] {
  return profile.hissatsu.filter(
    (tech) => tech.type === type && profile.stats.pt >= tech.ptCost,
  );
}

export function calculateDribblePower(
  attacker: PlayerProfile,
  defenderElement: Element,
  hissatsu?: Hissatsu,
  rng: () => number = Math.random,
): number {
  const { stats } = attacker;
  const base = hissatsu
    ? 0.7 * stats.fisico +
      0.1 * stats.control +
      0.1 * stats.aguante +
      0.1 * stats.valor +
      getEffectiveHissatsuPower(hissatsu) +
      rng() * 20
    : 0.8 * stats.fisico + 0.1 * stats.control + 0.1 * stats.valor + rng() * 40;

  const activeElement = hissatsu ? hissatsu.element : attacker.element;
  const finalPower =
    base *
    getLevelMultiplier(stats.level) *
    getElementMultiplier(activeElement, defenderElement) *
    getPeFactor(stats.pe, stats.maxPe);

  return Math.round(finalPower);
}

export function calculateBlockPower(
  defender: PlayerProfile,
  attackerElement: Element,
  hissatsu?: Hissatsu,
  rng: () => number = Math.random,
): number {
  const { stats } = defender;
  const base = hissatsu
    ? 0.7 * stats.defensa +
      0.1 * stats.control +
      0.1 * stats.aguante +
      0.1 * stats.valor +
      getEffectiveHissatsuPower(hissatsu) +
      rng() * 20
    : 0.8 * stats.defensa + 0.1 * stats.control + 0.1 * stats.valor + rng() * 30;

  const activeElement = hissatsu ? hissatsu.element : defender.element;
  const finalPower =
    base *
    getLevelMultiplier(stats.level) *
    getElementMultiplier(activeElement, attackerElement) *
    getPeFactor(stats.pe, stats.maxPe);

  return Math.round(finalPower);
}

export function calculateShotPower(
  shooter: PlayerProfile,
  keeperElement: Element,
  distanceToGoal: number,
  hissatsu?: Hissatsu,
  rng: () => number = Math.random,
): number {
  const { stats } = shooter;
  const base = hissatsu
    ? 0.7 * stats.tiro +
      0.1 * stats.control +
      0.1 * stats.aguante +
      0.1 * stats.valor +
      getEffectiveHissatsuPower(hissatsu) +
      rng() * 20
    : 0.8 * stats.tiro + 0.1 * stats.control + 0.1 * stats.valor + rng() * 35;

  const activeElement = hissatsu ? hissatsu.element : shooter.element;
  // Penalización suave si el tiro se lanza desde muy lejos de la portería (campo compacto 1500x2100)
  const distanceFactor = clamp(1 - Math.max(0, distanceToGoal - 320) / 2400, 0.65, 1);

  const finalPower =
    base *
    distanceFactor *
    getLevelMultiplier(stats.level) *
    getElementMultiplier(activeElement, keeperElement) *
    getPeFactor(stats.pe, stats.maxPe);

  return Math.round(finalPower);
}

export function calculateCatchPower(
  keeper: PlayerProfile,
  shotElement: Element,
  hissatsu?: Hissatsu,
  rng: () => number = Math.random,
): number {
  const { stats } = keeper;
  const base = hissatsu
    ? 0.7 * stats.defensa +
      0.1 * stats.aguante +
      0.1 * stats.fisico +
      0.1 * stats.valor +
      getEffectiveHissatsuPower(hissatsu) +
      rng() * 20
    : 0.8 * stats.defensa + 0.1 * stats.aguante + 0.1 * stats.valor + rng() * 30;

  const activeElement = hissatsu ? hissatsu.element : keeper.element;
  const finalPower =
    base *
    getLevelMultiplier(stats.level) *
    getElementMultiplier(activeElement, shotElement) *
    getPeFactor(stats.pe, stats.maxPe);

  return Math.round(finalPower);
}

export function chooseRivalDuelAction(
  defender: PlayerProfile,
  rng: () => number = Math.random,
): DuelChoice {
  const availableBlocks = getAffordableHissatsu(defender, 'BLOQUEO');
  const roll = rng();

  if (availableBlocks.length > 0 && roll < 0.34) {
    const pick = availableBlocks[Math.floor(rng() * availableBlocks.length)];
    return { action: 'SUPERTECNICA', hissatsu: pick };
  }

  return roll < 0.67 ? { action: 'IZQUIERDA' } : { action: 'DERECHA' };
}

export function chooseRivalAttackAction(
  attacker: PlayerProfile,
  rng: () => number = Math.random,
): DuelChoice {
  const availableDribbles = getAffordableHissatsu(attacker, 'REGATE');
  const roll = rng();

  if (availableDribbles.length > 0 && roll < 0.32) {
    const pick = availableDribbles[Math.floor(rng() * availableDribbles.length)];
    return { action: 'SUPERTECNICA', hissatsu: pick };
  }

  return roll < 0.66 ? { action: 'IZQUIERDA' } : { action: 'DERECHA' };
}

export function chooseKeeperAction(
  keeper: PlayerProfile,
  shooterUsedHissatsu: boolean,
  rng: () => number = Math.random,
): ShotChoice {
  const availableCatches = getAffordableHissatsu(keeper, 'PARADA');
  if (availableCatches.length === 0) {
    return { isHissatsu: false };
  }

  const techChance = shooterUsedHissatsu ? 0.75 : 0.35;
  if (rng() < techChance) {
    const pick = availableCatches[Math.floor(rng() * availableCatches.length)];
    return { isHissatsu: true, hissatsu: pick };
  }

  return { isHissatsu: false };
}

function formatElemSuffix(mult: number): string {
  if (mult > 1) {
    return ', ×1.2';
  }
  if (mult < 1) {
    return ', ×0.8';
  }
  return '';
}

function formatPowerTag(hissatsu: Hissatsu): string {
  const bonus = getHissatsuEvolutionBonus(hissatsu);
  const total = getEffectiveHissatsuPower(hissatsu);
  if (bonus > 0) {
    const evoSuffix = hissatsu.evolutionLabel ? ` ${hissatsu.evolutionLabel}` : '';
    return `Pot ${total} (${hissatsu.basePower}+${bonus}${evoSuffix})`;
  }
  return `Pot ${hissatsu.basePower}`;
}

function formatCompactPowerTag(hissatsu: Hissatsu): string {
  const bonus = getHissatsuEvolutionBonus(hissatsu);
  const total = getEffectiveHissatsuPower(hissatsu);
  return bonus > 0 ? `Pot ${total} (+${bonus})` : `Pot ${hissatsu.basePower}`;
}

function buildDribbleBreakdown(
  attacker: PlayerProfile,
  defenderElement: Element,
  hissatsu?: Hissatsu,
): DuelBreakdownSide {
  const { stats } = attacker;
  const activeElement = hissatsu ? hissatsu.element : attacker.element;
  const elementMult = getElementMultiplier(activeElement, defenderElement);
  const pePercent = stats.maxPe > 0 ? Math.round((stats.pe / stats.maxPe) * 100) : 100;
  const elemSuffix = formatElemSuffix(elementMult);

  if (hissatsu) {
    return {
      keyStatTag: `Fís ${stats.fisico} + ${formatCompactPowerTag(hissatsu)}${elemSuffix}`,
      detailText: `Fís ${stats.fisico} · Ctrl ${stats.control} · Agu ${stats.aguante} · Val ${stats.valor} · ${formatPowerTag(hissatsu)} · Nv.${stats.level} · PE ${pePercent}%`,
      elementMult,
      pePercent,
    };
  }

  return {
    keyStatTag: `Fís ${stats.fisico}${elemSuffix}`,
    detailText: `Fís ${stats.fisico} · Ctrl ${stats.control} · Val ${stats.valor} · Nv.${stats.level} · PE ${pePercent}%`,
    elementMult,
    pePercent,
  };
}

function buildBlockBreakdown(
  defender: PlayerProfile,
  attackerElement: Element,
  hissatsu?: Hissatsu,
): DuelBreakdownSide {
  const { stats } = defender;
  const activeElement = hissatsu ? hissatsu.element : defender.element;
  const elementMult = getElementMultiplier(activeElement, attackerElement);
  const pePercent = stats.maxPe > 0 ? Math.round((stats.pe / stats.maxPe) * 100) : 100;
  const elemSuffix = formatElemSuffix(elementMult);

  if (hissatsu) {
    return {
      keyStatTag: `Def ${stats.defensa} + ${formatCompactPowerTag(hissatsu)}${elemSuffix}`,
      detailText: `Def ${stats.defensa} · Ctrl ${stats.control} · Agu ${stats.aguante} · Val ${stats.valor} · ${formatPowerTag(hissatsu)} · Nv.${stats.level} · PE ${pePercent}%`,
      elementMult,
      pePercent,
    };
  }

  return {
    keyStatTag: `Def ${stats.defensa}${elemSuffix}`,
    detailText: `Def ${stats.defensa} · Ctrl ${stats.control} · Val ${stats.valor} · Nv.${stats.level} · PE ${pePercent}%`,
    elementMult,
    pePercent,
  };
}

export function resolveDuel(
  attacker: PlayerProfile,
  defender: PlayerProfile,
  attackerChoice: DuelChoice,
  defenderChoice: DuelChoice,
  rng: () => number = Math.random,
): DuelResult {
  const attackerUsedTech =
    attackerChoice.action === 'SUPERTECNICA' && attackerChoice.hissatsu !== undefined;
  const defenderUsedTech =
    defenderChoice.action === 'SUPERTECNICA' && defenderChoice.hissatsu !== undefined;

  const attackerPtCost =
    attackerUsedTech && attackerChoice.hissatsu ? attackerChoice.hissatsu.ptCost : 0;
  const defenderPtCost =
    defenderUsedTech && defenderChoice.hissatsu ? defenderChoice.hissatsu.ptCost : 0;
  const attackerPeCost = attackerUsedTech ? HISSATSU_DUEL_PE_COST : NORMAL_DUEL_PE_COST;
  const defenderPeCost = defenderUsedTech ? HISSATSU_DUEL_PE_COST : NORMAL_DUEL_PE_COST;

  // 1. Supertécnica vs Supertécnica -> Choque directo con fórmulas de supertécnica
  if (attackerUsedTech && defenderUsedTech) {
    const atkElement = attackerChoice.hissatsu!.element;
    const defElement = defenderChoice.hissatsu!.element;
    const attackerPower = calculateDribblePower(attacker, defElement, attackerChoice.hissatsu, rng);
    const defenderPower = calculateBlockPower(defender, atkElement, defenderChoice.hissatsu, rng);
    const attackerBreakdown = buildDribbleBreakdown(attacker, defElement, attackerChoice.hissatsu);
    const defenderBreakdown = buildBlockBreakdown(defender, atkElement, defenderChoice.hissatsu);
    const winner: DuelWinner = attackerPower >= defenderPower ? 'attacker' : 'defender';

    return {
      winner,
      reason: 'HISSATSU_CLASH',
      attackerChoice,
      defenderChoice,
      attackerPower,
      defenderPower,
      attackerBreakdown,
      defenderBreakdown,
      attackerPeCost,
      defenderPeCost,
      attackerPtCost,
      defenderPtCost,
      summaryText: `${attacker.shortName} [${attackerBreakdown.keyStatTag}] -> ${attackerPower} vs ${defender.shortName} [${defenderBreakdown.keyStatTag}] -> ${defenderPower} · ${
        winner === 'attacker' ? '¡Pasa el atacante!' : '¡Bloqueo exitoso!'
      }`,
    };
  }

  // 2. Supertécnica vs Izq/Der (sin respuesta) -> Gana automáticamente quien lanzó la supertécnica
  if (attackerUsedTech && !defenderUsedTech) {
    return {
      winner: 'attacker',
      reason: 'UNANSWERED_HISSATSU',
      attackerChoice,
      defenderChoice,
      attackerPower: null,
      defenderPower: null,
      attackerBreakdown: null,
      defenderBreakdown: null,
      attackerPeCost,
      defenderPeCost,
      attackerPtCost,
      defenderPtCost,
      summaryText: `¡${getHissatsuDisplayName(attackerChoice.hissatsu!)}! ${attacker.shortName} supera a ${defender.shortName} sin respuesta.`,
    };
  }

  if (!attackerUsedTech && defenderUsedTech) {
    return {
      winner: 'defender',
      reason: 'UNANSWERED_HISSATSU',
      attackerChoice,
      defenderChoice,
      attackerPower: null,
      defenderPower: null,
      attackerBreakdown: null,
      defenderBreakdown: null,
      attackerPeCost,
      defenderPeCost,
      attackerPtCost,
      defenderPtCost,
      summaryText: `¡${getHissatsuDisplayName(defenderChoice.hissatsu!)}! ${defender.shortName} roba el balón sin respuesta.`,
    };
  }

  // 3. Lados opuestos (IZQUIERDA vs DERECHA o viceversa) -> El atacante pasa automáticamente
  if (attackerChoice.action !== defenderChoice.action) {
    return {
      winner: 'attacker',
      reason: 'OPPOSITE_SIDES',
      attackerChoice,
      defenderChoice,
      attackerPower: null,
      defenderPower: null,
      attackerBreakdown: null,
      defenderBreakdown: null,
      attackerPeCost,
      defenderPeCost,
      attackerPtCost: 0,
      defenderPtCost: 0,
      summaryText: `¡Regate perfecto! ${attacker.shortName} esquiva a ${defender.shortName}.`,
    };
  }

  // 4. Mismo lado (IZQ vs IZQ o DER vs DER) -> Choque directo normal
  const attackerPower = calculateDribblePower(attacker, defender.element, undefined, rng);
  const defenderPower = calculateBlockPower(defender, attacker.element, undefined, rng);
  const attackerBreakdown = buildDribbleBreakdown(attacker, defender.element);
  const defenderBreakdown = buildBlockBreakdown(defender, attacker.element);
  const winner: DuelWinner = attackerPower >= defenderPower ? 'attacker' : 'defender';

  return {
    winner,
    reason: 'NORMAL_CLASH',
    attackerChoice,
    defenderChoice,
    attackerPower,
    defenderPower,
    attackerBreakdown,
    defenderBreakdown,
    attackerPeCost,
    defenderPeCost,
    attackerPtCost: 0,
    defenderPtCost: 0,
    summaryText: `${attacker.shortName} [${attackerBreakdown.keyStatTag}] -> ${attackerPower} vs ${defender.shortName} [${defenderBreakdown.keyStatTag}] -> ${defenderPower} · ${
      winner === 'attacker' ? '¡Pasa el atacante!' : '¡Balón robado!'
    }`,
  };
}

export function resolveShotDuel(
  shooter: PlayerProfile,
  keeper: PlayerProfile,
  shooterChoice: ShotChoice,
  keeperChoice: ShotChoice,
  distanceToGoal: number,
  rng: () => number = Math.random,
): ShotDuelResult {
  const shooterTech = shooterChoice.isHissatsu ? shooterChoice.hissatsu : undefined;
  const keeperTech = keeperChoice.isHissatsu ? keeperChoice.hissatsu : undefined;

  const shotElement = shooterTech ? shooterTech.element : shooter.element;
  const catchElement = keeperTech ? keeperTech.element : keeper.element;

  const shotPower = calculateShotPower(shooter, catchElement, distanceToGoal, shooterTech, rng);
  const catchPower = calculateCatchPower(keeper, shotElement, keeperTech, rng);

  const shooterElemMult = getElementMultiplier(shotElement, catchElement);
  const keeperElemMult = getElementMultiplier(catchElement, shotElement);
  const shooterPePct =
    shooter.stats.maxPe > 0 ? Math.round((shooter.stats.pe / shooter.stats.maxPe) * 100) : 100;
  const keeperPePct =
    keeper.stats.maxPe > 0 ? Math.round((keeper.stats.pe / keeper.stats.maxPe) * 100) : 100;

  const distFactorPct = Math.round(
    clamp(1 - Math.max(0, distanceToGoal - 320) / 2400, 0.65, 1) * 100,
  );

  const shooterBreakdown: DuelBreakdownSide = {
    keyStatTag: shooterTech
      ? `Tir ${shooter.stats.tiro} + ${formatCompactPowerTag(shooterTech)}${formatElemSuffix(shooterElemMult)}`
      : `Tir ${shooter.stats.tiro}${formatElemSuffix(shooterElemMult)}`,
    detailText: shooterTech
      ? `Tir ${shooter.stats.tiro} · Ctrl ${shooter.stats.control} · Val ${shooter.stats.valor} · ${formatPowerTag(shooterTech)} · Dist ${distFactorPct}% · Nv.${shooter.stats.level} · PE ${shooterPePct}%`
      : `Tir ${shooter.stats.tiro} · Ctrl ${shooter.stats.control} · Val ${shooter.stats.valor} · Dist ${distFactorPct}% · Nv.${shooter.stats.level} · PE ${shooterPePct}%`,
    elementMult: shooterElemMult,
    pePercent: shooterPePct,
  };

  const keeperBreakdown: DuelBreakdownSide = {
    keyStatTag: keeperTech
      ? `Def ${keeper.stats.defensa} + ${formatCompactPowerTag(keeperTech)}${formatElemSuffix(keeperElemMult)}`
      : `Def ${keeper.stats.defensa}${formatElemSuffix(keeperElemMult)}`,
    detailText: keeperTech
      ? `Def ${keeper.stats.defensa} · Agu ${keeper.stats.aguante} · Val ${keeper.stats.valor} · ${formatPowerTag(keeperTech)} · Nv.${keeper.stats.level} · PE ${keeperPePct}%`
      : `Def ${keeper.stats.defensa} · Agu ${keeper.stats.aguante} · Val ${keeper.stats.valor} · Nv.${keeper.stats.level} · PE ${keeperPePct}%`,
    elementMult: keeperElemMult,
    pePercent: keeperPePct,
  };

  const isGoal = shotPower >= catchPower;

  return {
    isGoal,
    shooterChoice,
    keeperChoice,
    shotPower,
    catchPower,
    shooterBreakdown,
    keeperBreakdown,
    shooterPeCost: shooterTech ? HISSATSU_DUEL_PE_COST : NORMAL_DUEL_PE_COST,
    keeperPeCost: keeperTech ? HISSATSU_DUEL_PE_COST : NORMAL_DUEL_PE_COST,
    shooterPtCost: shooterTech ? shooterTech.ptCost : 0,
    keeperPtCost: keeperTech ? keeperTech.ptCost : 0,
    summaryText: `${shooter.shortName} [${shooterBreakdown.keyStatTag}] -> ${shotPower} vs ${keeper.shortName} [${keeperBreakdown.keyStatTag}] -> ${catchPower} · ${
      isGoal ? '¡GOOOOL!' : `¡Parada de ${keeper.shortName}!`
    }`,
  };
}

export function applyDuelResourceCosts(
  attacker: PlayerProfile,
  defender: PlayerProfile,
  result: DuelResult,
): void {
  attacker.stats.pe = Math.max(0, attacker.stats.pe - result.attackerPeCost);
  attacker.stats.pt = Math.max(0, attacker.stats.pt - result.attackerPtCost);
  defender.stats.pe = Math.max(0, defender.stats.pe - result.defenderPeCost);
  defender.stats.pt = Math.max(0, defender.stats.pt - result.defenderPtCost);
}

export function applyShotDuelResourceCosts(
  shooter: PlayerProfile,
  keeper: PlayerProfile,
  result: ShotDuelResult,
): void {
  shooter.stats.pe = Math.max(0, shooter.stats.pe - result.shooterPeCost);
  shooter.stats.pt = Math.max(0, shooter.stats.pt - result.shooterPtCost);
  keeper.stats.pe = Math.max(0, keeper.stats.pe - result.keeperPeCost);
  keeper.stats.pt = Math.max(0, keeper.stats.pt - result.keeperPtCost);
}
