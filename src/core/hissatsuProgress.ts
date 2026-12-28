import type {
  Hissatsu,
  HissatsuEvolutionCurve,
  PlayerProfile,
} from './duelEngine';

/**
 * Regla de evolución aplicable a una partida.
 * - `farmed`: Partida PvP normal -> evolución estricta según usos reales acumulados (`lvup_command.dat`).
 * - `fixed_stage`: Reservado para futuro modo Torneo con grado/nivel fijo (p. ej. base o máx).
 * - `capped_stage`: Reservado para futuro modo Torneo con tope máximo sobre usos farmeados.
 */
export type EvolutionRulePolicy =
  | { readonly kind: 'farmed' }
  | { readonly kind: 'fixed_stage'; readonly stage: number | 'max' }
  | { readonly kind: 'capped_stage'; readonly maxAllowedStage: number };

export const DEFAULT_EVOLUTION_RULE: EvolutionRulePolicy = { kind: 'farmed' };

export interface ResolvedHissatsuEvolution {
  readonly stage: number;
  readonly maxStage: number;
  readonly label: string;
  readonly powerBonus: number;
  readonly usesCount: number;
  readonly nextStageUses: number | null;
  readonly nextStageLabel: string | null;
  readonly isMaxStage: boolean;
}

export interface HissatsuUseResult {
  readonly usageKey: string;
  readonly playerName: string;
  readonly playerShortName: string;
  readonly baseName: string;
  readonly displayName: string;
  readonly previousUses: number;
  readonly newUses: number;
  readonly previousStage: number;
  readonly newStage: number;
  readonly evolved: boolean;
  readonly previousLabel: string;
  readonly newLabel: string;
  readonly previousBonus: number;
  readonly newBonus: number;
  readonly nextStageUses: number | null;
  readonly nextStageLabel: string | null;
  readonly updatedHissatsu: Hissatsu;
}

export interface HissatsuUsageStore {
  loadAll(): Record<string, number>;
  saveAll(counts: Record<string, number>): void;
}

const DEFAULT_STORAGE_KEY = 'ie2_pvp_hissatsu_uses_v1';

export class LocalStorageHissatsuStore implements HissatsuUsageStore {
  private readonly storageKey: string;

  constructor(storageKey = DEFAULT_STORAGE_KEY) {
    this.storageKey = storageKey;
  }

  public loadAll(): Record<string, number> {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return {};
    }

    try {
      const raw = window.localStorage.getItem(this.storageKey);
      if (!raw) {
        return {};
      }
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
      }

      const clean: Record<string, number> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          clean[key] = Math.floor(value);
        }
      }
      return clean;
    } catch {
      return {};
    }
  }

  public saveAll(counts: Record<string, number>): void {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return;
    }

    try {
      window.localStorage.setItem(this.storageKey, JSON.stringify(counts));
    } catch {
      // Ignorar si el almacenamiento está lleno o bloqueado en modo privado
    }
  }
}

export class InMemoryHissatsuStore implements HissatsuUsageStore {
  private data: Record<string, number>;

  constructor(initial: Record<string, number> = {}) {
    this.data = { ...initial };
  }

  public loadAll(): Record<string, number> {
    return { ...this.data };
  }

  public saveAll(counts: Record<string, number>): void {
    this.data = { ...counts };
  }
}

export type EvolutionCurveMap = Readonly<Record<string, HissatsuEvolutionCurve>>;

/**
 * Calcula la etapa de evolución exacta según `usesCount`, la curva real de `lvup_command.dat`
 * y la política activa (por defecto `farmed`).
 */
export function resolveEvolutionFromUses(
  usesCount: number,
  curve: HissatsuEvolutionCurve | undefined,
  policy: EvolutionRulePolicy = DEFAULT_EVOLUTION_RULE,
): ResolvedHissatsuEvolution {
  const safeUses = Math.max(0, Math.floor(usesCount));

  if (!curve || curve.stages.length === 0) {
    return {
      stage: 1,
      maxStage: 1,
      label: '',
      powerBonus: 0,
      usesCount: safeUses,
      nextStageUses: null,
      nextStageLabel: null,
      isMaxStage: true,
    };
  }

  const stages = curve.stages;

  if (policy.kind === 'fixed_stage') {
    const targetStage =
      policy.stage === 'max'
        ? curve.maxStage
        : Math.max(1, Math.min(curve.maxStage, Math.round(policy.stage)));
    const stageInfo = stages[targetStage - 1] ?? stages[0];
    return {
      stage: stageInfo.stage,
      maxStage: curve.maxStage,
      label: stageInfo.label,
      powerBonus: stageInfo.powerBonus,
      usesCount: safeUses,
      nextStageUses: null,
      nextStageLabel: null,
      isMaxStage: stageInfo.stage >= curve.maxStage,
    };
  }

  // Modo `farmed` (o `capped_stage`): avanzar solo al alcanzar `usesRequired`
  let currentIndex = 0;
  for (let i = 0; i < stages.length; i++) {
    if (safeUses >= stages[i].usesRequired) {
      currentIndex = i;
    } else {
      break;
    }
  }

  if (policy.kind === 'capped_stage') {
    const capIndex = Math.max(0, Math.min(stages.length - 1, Math.floor(policy.maxAllowedStage) - 1));
    currentIndex = Math.min(currentIndex, capIndex);
  }

  const currentStage = stages[currentIndex] ?? stages[0];
  const maxAllowedStage =
    policy.kind === 'capped_stage'
      ? Math.min(curve.maxStage, Math.max(1, Math.floor(policy.maxAllowedStage)))
      : curve.maxStage;
  const nextStage = currentIndex + 1 < stages.length && currentStage.stage < maxAllowedStage
    ? stages[currentIndex + 1]
    : null;

  return {
    stage: currentStage.stage,
    maxStage: maxAllowedStage,
    label: currentStage.label,
    powerBonus: currentStage.powerBonus,
    usesCount: safeUses,
    nextStageUses: nextStage ? nextStage.usesRequired : null,
    nextStageLabel: nextStage ? nextStage.label : null,
    isMaxStage: nextStage === null,
  };
}

export interface RecordUseOptions {
  readonly policy?: EvolutionRulePolicy;
  readonly persist?: boolean;
}

/**
 * Gestor de progreso acumulado de usos de supertécnicas por jugador (`localStorage` por ahora;
 * desacoplado mediante `HissatsuUsageStore` para migrarlo a base de datos más adelante).
 */
export class HissatsuProgressManager {
  private readonly store: HissatsuUsageStore;
  private counts: Record<string, number>;

  constructor(store: HissatsuUsageStore = new LocalStorageHissatsuStore()) {
    this.store = store;
    this.counts = this.store.loadAll();
  }

  public getUsageKey(
    playerIdentity: { readonly id: string; readonly romId?: number },
    hissatsuIdentity: { readonly id: string; readonly romId?: number },
  ): string {
    const playerPart =
      playerIdentity.romId !== undefined ? `p${playerIdentity.romId}` : playerIdentity.id;
    const techPart =
      hissatsuIdentity.romId !== undefined ? `c${hissatsuIdentity.romId}` : hissatsuIdentity.id;
    return `${playerPart}:${techPart}`;
  }

  public getUsesCount(
    playerIdentity: { readonly id: string; readonly romId?: number },
    hissatsuIdentity: { readonly id: string; readonly romId?: number },
  ): number {
    const key = this.getUsageKey(playerIdentity, hissatsuIdentity);
    return this.counts[key] ?? 0;
  }

  public applyEvolutionToHissatsu(
    playerIdentity: { readonly id: string; readonly romId?: number },
    hissatsu: Hissatsu,
    evolutionCurves?: EvolutionCurveMap,
    policy: EvolutionRulePolicy = DEFAULT_EVOLUTION_RULE,
  ): Hissatsu {
    const usesCount = this.getUsesCount(playerIdentity, hissatsu);
    const curve =
      hissatsu.evolutionGroupId !== undefined &&
      hissatsu.evolutionGroupId !== null &&
      evolutionCurves
        ? evolutionCurves[String(hissatsu.evolutionGroupId)]
        : undefined;

    const resolved = resolveEvolutionFromUses(usesCount, curve, policy);
    const baseName = hissatsu.baseName ?? hissatsu.name;
    const displayName = resolved.label ? `${baseName} ${resolved.label}` : baseName;

    return {
      ...hissatsu,
      baseName,
      name: displayName,
      evolutionStage: resolved.stage,
      evolutionLabel: resolved.label,
      evolutionBonus: resolved.powerBonus,
      usesCount: resolved.usesCount,
      nextStageUses: resolved.nextStageUses,
      nextStageLabel: resolved.nextStageLabel,
    };
  }

  /**
   * Registra un uso real de una supertécnica en partido, actualiza `localStorage`
   * y sincroniza el objeto `Hissatsu` del jugador en memoria.
   */
  public recordHissatsuUse(
    player: PlayerProfile,
    hissatsu: Hissatsu,
    evolutionCurves?: EvolutionCurveMap,
    options: RecordUseOptions = {},
  ): HissatsuUseResult {
    const policy = options.policy ?? DEFAULT_EVOLUTION_RULE;
    const persist = options.persist ?? true;
    const key = this.getUsageKey(player, hissatsu);

    const curve =
      hissatsu.evolutionGroupId !== undefined &&
      hissatsu.evolutionGroupId !== null &&
      evolutionCurves
        ? evolutionCurves[String(hissatsu.evolutionGroupId)]
        : undefined;

    const previousUses = this.counts[key] ?? hissatsu.usesCount ?? 0;
    const before = resolveEvolutionFromUses(previousUses, curve, policy);

    const newUses = previousUses + 1;
    if (persist) {
      this.counts[key] = newUses;
      this.store.saveAll(this.counts);
    }

    const after = resolveEvolutionFromUses(newUses, curve, policy);
    const baseName = hissatsu.baseName ?? hissatsu.name;
    const displayName = after.label ? `${baseName} ${after.label}` : baseName;

    const updatedHissatsu: Hissatsu = {
      ...hissatsu,
      baseName,
      name: displayName,
      evolutionStage: after.stage,
      evolutionLabel: after.label,
      evolutionBonus: after.powerBonus,
      usesCount: after.usesCount,
      nextStageUses: after.nextStageUses,
      nextStageLabel: after.nextStageLabel,
    };

    // Sincronizar la técnica dentro del perfil activo para que el siguiente duelo refleje el cambio
    const idx = player.hissatsu.findIndex((item) =>
      hissatsu.romId !== undefined && item.romId !== undefined
        ? item.romId === hissatsu.romId
        : item.id === hissatsu.id,
    );
    if (idx !== -1) {
      player.hissatsu[idx] = updatedHissatsu;
    }

    return {
      usageKey: key,
      playerName: player.name,
      playerShortName: player.shortName,
      baseName,
      displayName,
      previousUses,
      newUses,
      previousStage: before.stage,
      newStage: after.stage,
      evolved: after.stage > before.stage,
      previousLabel: before.label,
      newLabel: after.label,
      previousBonus: before.powerBonus,
      newBonus: after.powerBonus,
      nextStageUses: after.nextStageUses,
      nextStageLabel: after.nextStageLabel,
      updatedHissatsu,
    };
  }
}

export const defaultHissatsuProgress = new HissatsuProgressManager();
