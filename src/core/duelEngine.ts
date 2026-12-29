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
  readonly isLongShot?: boolean;
  readonly isShotBlock?: boolean;
  readonly specialTag?: 'L' | 'B' | null;
  readonly animBaseId?: number | null;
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
  | 'UNANSWERED_HISSATSU'
  | 'AFK_TIMEOUT';

export type ElementAdvantage = 'advantage' | 'disadvantage' | 'neutral';

export interface DuelBreakdownSide {
  readonly keyStatTag: string;
  readonly detailText: string;
  readonly elementMult: number;
  readonly hasAffinity: boolean;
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

export interface ShotBlockResult {
  readonly blockedCompletely: boolean;
  readonly blockerChoice: ShotChoice;
  readonly blockPower: number;
  readonly powerReduction: number;
  readonly incomingPower: number;
  readonly remainingPower: number;
  readonly blockerPeCost: number;
  readonly blockerPtCost: number;
  readonly elementMult: number;
  readonly hasAffinity: boolean;
  readonly summaryText: string;
}

export interface DuelOptions {
  readonly attackerPowerMult?: number;
  readonly defenderPowerMult?: number;
  readonly attackerPtDiscount?: number;
  readonly defenderPtDiscount?: number;
  readonly attackerBonusTag?: string;
  readonly defenderBonusTag?: string;
}

export interface ShotBlockOptions {
  readonly blockerPowerMult?: number;
  readonly blockerPtDiscount?: number;
}

export interface ShotDuelOptions {
  readonly powerReduction?: number;
  readonly blockerShortName?: string;
  readonly isLongShot?: boolean;
  readonly shooterPowerMult?: number;
  readonly keeperPowerMult?: number;
  readonly shooterPtDiscount?: number;
  readonly keeperPtDiscount?: number;
  readonly shooterBonusTag?: string;
  readonly keeperBonusTag?: string;
}

// Ciclo elemental oficial de Inazuma Eleven 2: AIRE > MONTANA > FUEGO > BOSQUE > AIRE
const ELEMENT_STRENGTH: Record<Element, Element> = {
  AIRE: 'MONTANA',
  MONTANA: 'FUEGO',
  FUEGO: 'BOSQUE',
  BOSQUE: 'AIRE',
};

const AFFINITY_STAB_MULTIPLIER = 1.1;
const NORMAL_DUEL_PE_COST = 6;
const HISSATSU_DUEL_PE_COST = 10;

export function getElementAdvantage(
  actorElement: Element,
  opponentElement: Element,
): ElementAdvantage {
  if (ELEMENT_STRENGTH[actorElement] === opponentElement) {
    return 'advantage';
  }
  if (ELEMENT_STRENGTH[opponentElement] === actorElement) {
    return 'disadvantage';
  }
  return 'neutral';
}

export function getElementMultiplier(actorElement: Element, opponentElement: Element): number {
  const adv = getElementAdvantage(actorElement, opponentElement);
  if (adv === 'advantage') {
    return 1.2;
  }
  if (adv === 'disadvantage') {
    return 0.8;
  }
  return 1.0;
}

export function hasElementAffinity(player: PlayerProfile, hissatsu?: Hissatsu): boolean {
  return Boolean(hissatsu && player.element === hissatsu.element);
}

export function getAffinityMultiplier(player: PlayerProfile, hissatsu?: Hissatsu): number {
  return hasElementAffinity(player, hissatsu) ? AFFINITY_STAB_MULTIPLIER : 1.0;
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
  // En IE2, las técnicas base de coste bajo (ej. Barrido defensivo, Entrada huracán, Despeje de fuego)
  // traen offset 0 en command.dat pero mantienen un suelo efectivo para superar comandos normales.
  const effectiveBase = Math.max(20, hissatsu.basePower);
  return effectiveBase + getHissatsuEvolutionBonus(hissatsu);
}

export function getHissatsuDisplayName(hissatsu: Hissatsu): string {
  const base = hissatsu.baseName ?? hissatsu.name;
  const label = hissatsu.evolutionLabel?.trim();
  if (label && !hissatsu.name.endsWith(` ${label}`)) {
    return `${base} ${label}`;
  }
  return hissatsu.name;
}

export function getEffectivePtCost(hissatsu: Hissatsu, ptDiscount = 0): number {
  if (ptDiscount <= 0.001) {
    return hissatsu.ptCost;
  }
  const factor = 1 - clamp(ptDiscount, 0, 0.9);
  return Math.max(1, Math.round(hissatsu.ptCost * factor));
}

export function getAffordableHissatsu(
  profile: PlayerProfile,
  type: HissatsuType,
  ptDiscount = 0,
): Hissatsu[] {
  return profile.hissatsu.filter(
    (tech) => tech.type === type && profile.stats.pt >= getEffectivePtCost(tech, ptDiscount),
  );
}

export function getAffordableLongShots(profile: PlayerProfile, ptDiscount = 0): Hissatsu[] {
  return profile.hissatsu.filter(
    (tech) =>
      tech.type === 'TIRO' &&
      Boolean(tech.isLongShot) &&
      profile.stats.pt >= getEffectivePtCost(tech, ptDiscount),
  );
}

export function getAffordableShotBlockHissatsu(profile: PlayerProfile, ptDiscount = 0): Hissatsu[] {
  // Estricto: SOLO supertécnicas de BLOQUEO que tengan explícitamente el flag `isShotBlock` (insignia B)
  return profile.hissatsu
    .filter(
      (tech) =>
        tech.type === 'BLOQUEO' &&
        Boolean(tech.isShotBlock) &&
        profile.stats.pt >= getEffectivePtCost(tech, ptDiscount),
    )
    .sort((a, b) => getEffectiveHissatsuPower(b) - getEffectiveHissatsuPower(a));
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
    getAffinityMultiplier(attacker, hissatsu) *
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
    getAffinityMultiplier(defender, hissatsu) *
    getPeFactor(stats.pe, stats.maxPe);

  return Math.round(finalPower);
}

export function getShotDistanceFactor(distanceToGoal: number, isLongShot = false): number {
  // Caída real por distancia a portería (campo compacto 1120x1560):
  // - Área (~225px): 100% potencia
  // - Medio campo (~710px): tiro lejano [L] cae a ~67% (requiere buen stat/técnica o fallo rival)
  // - Campo propio (~1070px+): cae hasta 48%
  const startDecayDist = 225;
  const minDistFactor = isLongShot ? 0.48 : 0.42;
  const distDecayDivisor = isLongShot ? 1460 : 1085;
  return clamp(
    1 - Math.max(0, distanceToGoal - startDecayDist) / distDecayDivisor,
    minDistFactor,
    1,
  );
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
  const distanceFactor = getShotDistanceFactor(distanceToGoal, Boolean(hissatsu?.isLongShot));

  const finalPower =
    base *
    distanceFactor *
    getLevelMultiplier(stats.level) *
    getElementMultiplier(activeElement, keeperElement) *
    getAffinityMultiplier(shooter, hissatsu) *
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
    getAffinityMultiplier(keeper, hissatsu) *
    getPeFactor(stats.pe, stats.maxPe);

  return Math.round(finalPower);
}

export function chooseAiShotBlockAction(
  blocker: PlayerProfile,
  shooterUsedHissatsu: boolean,
  rng: () => number = Math.random,
  ptDiscount = 0,
): ShotChoice {
  const available = getAffordableShotBlockHissatsu(blocker, ptDiscount);
  if (available.length === 0) {
    return { isHissatsu: false };
  }
  const chance = shooterUsedHissatsu ? 0.82 : 0.55;
  if (rng() < chance) {
    return { isHissatsu: true, hissatsu: available[0] };
  }
  return { isHissatsu: false };
}

export function resolveShotBlock(
  blocker: PlayerProfile,
  shotElement: Element,
  incomingPower: number,
  blockerChoice: ShotChoice,
  rng: () => number = Math.random,
  options: ShotBlockOptions = {},
): ShotBlockResult {
  const tech =
    blockerChoice.isHissatsu && blockerChoice.hissatsu?.isShotBlock
      ? blockerChoice.hissatsu
      : undefined;
  const activeElement = tech ? tech.element : blocker.element;
  const elementMult = getElementMultiplier(activeElement, shotElement);
  const affinity = hasElementAffinity(blocker, tech);

  const powerMult = options.blockerPowerMult ?? 1;
  const rawBlock = Math.round(calculateBlockPower(blocker, shotElement, tech, rng) * powerMult);
  // Técnica con insignia B: reducción fuerte; Bloqueo con el cuerpo: reducción mínima (~5%)
  const powerReduction = tech
    ? Math.max(12, Math.round(rawBlock * 0.85))
    : Math.max(4, Math.min(18, Math.round(incomingPower * 0.05)));
  const remainingPower = Math.max(0, incomingPower - powerReduction);
  const blockedCompletely = Boolean(tech) && remainingPower === 0;

  const moveLabel = tech ? `${getHissatsuDisplayName(tech)} [B]` : 'Bloqueo con el cuerpo';
  const summaryText = blockedCompletely
    ? `¡${blocker.shortName} bloquea totalmente el tiro con ${moveLabel}!`
    : `${blocker.shortName} (${moveLabel}) reduce el disparo en -${powerReduction} (resta ${remainingPower}).`;

  return {
    blockedCompletely,
    blockerChoice: tech ? { isHissatsu: true, hissatsu: tech } : { isHissatsu: false },
    blockPower: rawBlock,
    powerReduction,
    incomingPower,
    remainingPower,
    blockerPeCost: tech ? HISSATSU_DUEL_PE_COST : NORMAL_DUEL_PE_COST,
    blockerPtCost: tech ? getEffectivePtCost(tech, options.blockerPtDiscount ?? 0) : 0,
    elementMult,
    hasAffinity: affinity,
    summaryText,
  };
}

export function applyShotBlockResourceCosts(
  blocker: PlayerProfile,
  result: ShotBlockResult,
): void {
  blocker.stats.pe = Math.max(0, blocker.stats.pe - result.blockerPeCost);
  blocker.stats.pt = Math.max(0, blocker.stats.pt - result.blockerPtCost);
}

export function chooseRivalDuelAction(
  defender: PlayerProfile,
  rng: () => number = Math.random,
  ptDiscount = 0,
): DuelChoice {
  const availableBlocks = getAffordableHissatsu(defender, 'BLOQUEO', ptDiscount);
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
  ptDiscount = 0,
): DuelChoice {
  const availableDribbles = getAffordableHissatsu(attacker, 'REGATE', ptDiscount);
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
  ptDiscount = 0,
): ShotChoice {
  const availableCatches = getAffordableHissatsu(keeper, 'PARADA', ptDiscount);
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

function formatElemSuffix(mult: number, affinity = false): string {
  const parts: string[] = [];
  if (mult > 1) {
    parts.push('↑×1.2');
  } else if (mult < 1) {
    parts.push('↓×0.8');
  }
  if (affinity) {
    parts.push('★STAB');
  }
  return parts.length > 0 ? `, ${parts.join(' ')}` : '';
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
  const affinity = hasElementAffinity(attacker, hissatsu);
  const pePercent = stats.maxPe > 0 ? Math.round((stats.pe / stats.maxPe) * 100) : 100;
  const elemSuffix = formatElemSuffix(elementMult, affinity);
  const stabDetail = affinity ? ' · Afinidad ×1.1' : '';

  if (hissatsu) {
    return {
      keyStatTag: `Fís ${stats.fisico} + ${formatCompactPowerTag(hissatsu)}${elemSuffix}`,
      detailText: `Fís ${stats.fisico} · Ctrl ${stats.control} · Agu ${stats.aguante} · Val ${stats.valor} · ${formatPowerTag(hissatsu)}${stabDetail} · Nv.${stats.level} · PE ${pePercent}%`,
      elementMult,
      hasAffinity: affinity,
      pePercent,
    };
  }

  return {
    keyStatTag: `Fís ${stats.fisico}${elemSuffix}`,
    detailText: `Fís ${stats.fisico} · Ctrl ${stats.control} · Val ${stats.valor} · Nv.${stats.level} · PE ${pePercent}%`,
    elementMult,
    hasAffinity: false,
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
  const affinity = hasElementAffinity(defender, hissatsu);
  const pePercent = stats.maxPe > 0 ? Math.round((stats.pe / stats.maxPe) * 100) : 100;
  const elemSuffix = formatElemSuffix(elementMult, affinity);
  const stabDetail = affinity ? ' · Afinidad ×1.1' : '';

  if (hissatsu) {
    return {
      keyStatTag: `Def ${stats.defensa} + ${formatCompactPowerTag(hissatsu)}${elemSuffix}`,
      detailText: `Def ${stats.defensa} · Ctrl ${stats.control} · Agu ${stats.aguante} · Val ${stats.valor} · ${formatPowerTag(hissatsu)}${stabDetail} · Nv.${stats.level} · PE ${pePercent}%`,
      elementMult,
      hasAffinity: affinity,
      pePercent,
    };
  }

  return {
    keyStatTag: `Def ${stats.defensa}${elemSuffix}`,
    detailText: `Def ${stats.defensa} · Ctrl ${stats.control} · Val ${stats.valor} · Nv.${stats.level} · PE ${pePercent}%`,
    elementMult,
    hasAffinity: false,
    pePercent,
  };
}

function appendBreakdownBonus(
  side: DuelBreakdownSide,
  bonusTag?: string,
): DuelBreakdownSide {
  if (!bonusTag) {
    return side;
  }
  return {
    ...side,
    keyStatTag: `${side.keyStatTag}, ${bonusTag}`,
    detailText: `${side.detailText} · ${bonusTag}`,
  };
}

export function resolveDuel(
  attacker: PlayerProfile,
  defender: PlayerProfile,
  attackerChoice: DuelChoice,
  defenderChoice: DuelChoice,
  rng: () => number = Math.random,
  options: DuelOptions = {},
): DuelResult {
  const attackerUsedTech =
    attackerChoice.action === 'SUPERTECNICA' && attackerChoice.hissatsu !== undefined;
  const defenderUsedTech =
    defenderChoice.action === 'SUPERTECNICA' && defenderChoice.hissatsu !== undefined;

  const attackerPtCost =
    attackerUsedTech && attackerChoice.hissatsu
      ? getEffectivePtCost(attackerChoice.hissatsu, options.attackerPtDiscount ?? 0)
      : 0;
  const defenderPtCost =
    defenderUsedTech && defenderChoice.hissatsu
      ? getEffectivePtCost(defenderChoice.hissatsu, options.defenderPtDiscount ?? 0)
      : 0;
  const attackerPeCost = attackerUsedTech ? HISSATSU_DUEL_PE_COST : NORMAL_DUEL_PE_COST;
  const defenderPeCost = defenderUsedTech ? HISSATSU_DUEL_PE_COST : NORMAL_DUEL_PE_COST;
  const atkMult = options.attackerPowerMult ?? 1;
  const defMult = options.defenderPowerMult ?? 1;

  // 1. Supertécnica vs Supertécnica -> Choque directo con fórmulas de supertécnica
  if (attackerUsedTech && defenderUsedTech) {
    const atkElement = attackerChoice.hissatsu!.element;
    const defElement = defenderChoice.hissatsu!.element;
    const attackerPower = Math.round(
      calculateDribblePower(attacker, defElement, attackerChoice.hissatsu, rng) * atkMult,
    );
    const defenderPower = Math.round(
      calculateBlockPower(defender, atkElement, defenderChoice.hissatsu, rng) * defMult,
    );
    const attackerBreakdown = appendBreakdownBonus(
      buildDribbleBreakdown(attacker, defElement, attackerChoice.hissatsu),
      options.attackerBonusTag,
    );
    const defenderBreakdown = appendBreakdownBonus(
      buildBlockBreakdown(defender, atkElement, defenderChoice.hissatsu),
      options.defenderBonusTag,
    );
    const winner: DuelWinner =
      attackerPower > defenderPower ||
      (attackerPower === defenderPower && attacker.stats.valor >= defender.stats.valor)
        ? 'attacker'
        : 'defender';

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
      // Regla PT justo en duelos de campo: solo gasta PT el ganador que sí ejecuta su supertécnica
      attackerPtCost: winner === 'attacker' ? attackerPtCost : 0,
      defenderPtCost: winner === 'defender' ? defenderPtCost : 0,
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
  const attackerPower = Math.round(
    calculateDribblePower(attacker, defender.element, undefined, rng) * atkMult,
  );
  const defenderPower = Math.round(
    calculateBlockPower(defender, attacker.element, undefined, rng) * defMult,
  );
  const attackerBreakdown = appendBreakdownBonus(
    buildDribbleBreakdown(attacker, defender.element),
    options.attackerBonusTag,
  );
  const defenderBreakdown = appendBreakdownBonus(
    buildBlockBreakdown(defender, attacker.element),
    options.defenderBonusTag,
  );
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
  options: ShotDuelOptions = {},
): ShotDuelResult {
  const shooterTech = shooterChoice.isHissatsu ? shooterChoice.hissatsu : undefined;
  const keeperTech = keeperChoice.isHissatsu ? keeperChoice.hissatsu : undefined;

  const shotElement = shooterTech ? shooterTech.element : shooter.element;
  const catchElement = keeperTech ? keeperTech.element : keeper.element;

  const shooterMult = options.shooterPowerMult ?? 1;
  const keeperMult = options.keeperPowerMult ?? 1;
  const rawShotPower = Math.round(
    calculateShotPower(shooter, catchElement, distanceToGoal, shooterTech, rng) * shooterMult,
  );
  const reduction = Math.max(0, Math.round(options.powerReduction ?? 0));
  const shotPower = Math.max(1, rawShotPower - reduction);
  const catchPower = Math.round(
    calculateCatchPower(keeper, shotElement, keeperTech, rng) * keeperMult,
  );

  const shooterElemMult = getElementMultiplier(shotElement, catchElement);
  const keeperElemMult = getElementMultiplier(catchElement, shotElement);
  const shooterAffinity = hasElementAffinity(shooter, shooterTech);
  const keeperAffinity = hasElementAffinity(keeper, keeperTech);
  const shooterPePct =
    shooter.stats.maxPe > 0 ? Math.round((shooter.stats.pe / shooter.stats.maxPe) * 100) : 100;
  const keeperPePct =
    keeper.stats.maxPe > 0 ? Math.round((keeper.stats.pe / keeper.stats.maxPe) * 100) : 100;

  const distFactorPct = Math.round(
    getShotDistanceFactor(distanceToGoal, Boolean(shooterTech?.isLongShot)) * 100,
  );

  const blockNote =
    reduction > 0
      ? ` · Bloq.${options.blockerShortName ? ` ${options.blockerShortName}` : ''} -${reduction}`
      : '';
  const shooterStabNote = shooterAffinity ? ' · Afinidad ×1.1' : '';
  const keeperStabNote = keeperAffinity ? ' · Afinidad ×1.1' : '';

  const shooterBreakdown = appendBreakdownBonus(
    {
      keyStatTag: shooterTech
        ? `Tir ${shooter.stats.tiro} + ${formatCompactPowerTag(shooterTech)}${formatElemSuffix(shooterElemMult, shooterAffinity)}${reduction > 0 ? `, -${reduction}` : ''}`
        : `Tir ${shooter.stats.tiro}${formatElemSuffix(shooterElemMult)}${reduction > 0 ? `, -${reduction}` : ''}`,
      detailText: shooterTech
        ? `Tir ${shooter.stats.tiro} · Ctrl ${shooter.stats.control} · Val ${shooter.stats.valor} · ${formatPowerTag(shooterTech)}${shooterStabNote} · Dist ${distFactorPct}%${blockNote} · Nv.${shooter.stats.level} · PE ${shooterPePct}%`
        : `Tir ${shooter.stats.tiro} · Ctrl ${shooter.stats.control} · Val ${shooter.stats.valor} · Dist ${distFactorPct}%${blockNote} · Nv.${shooter.stats.level} · PE ${shooterPePct}%`,
      elementMult: shooterElemMult,
      hasAffinity: shooterAffinity,
      pePercent: shooterPePct,
    },
    options.shooterBonusTag,
  );

  const keeperBreakdown = appendBreakdownBonus(
    {
      keyStatTag: keeperTech
        ? `Def ${keeper.stats.defensa} + ${formatCompactPowerTag(keeperTech)}${formatElemSuffix(keeperElemMult, keeperAffinity)}`
        : `Def ${keeper.stats.defensa}${formatElemSuffix(keeperElemMult)}`,
      detailText: keeperTech
        ? `Def ${keeper.stats.defensa} · Agu ${keeper.stats.aguante} · Val ${keeper.stats.valor} · ${formatPowerTag(keeperTech)}${keeperStabNote} · Nv.${keeper.stats.level} · PE ${keeperPePct}%`
        : `Def ${keeper.stats.defensa} · Agu ${keeper.stats.aguante} · Val ${keeper.stats.valor} · Nv.${keeper.stats.level} · PE ${keeperPePct}%`,
      elementMult: keeperElemMult,
      hasAffinity: keeperAffinity,
      pePercent: keeperPePct,
    },
    options.keeperBonusTag,
  );

  const isGoal =
    shotPower > catchPower ||
    (shotPower === catchPower && shooter.stats.valor > keeper.stats.valor);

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
    shooterPtCost: shooterTech ? getEffectivePtCost(shooterTech, options.shooterPtDiscount ?? 0) : 0,
    keeperPtCost: keeperTech ? getEffectivePtCost(keeperTech, options.keeperPtDiscount ?? 0) : 0,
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
