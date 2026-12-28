import type { PlayerRole } from './duelEngine';
import {
  PRESET_BALANCED_HOME_BENCH,
  PRESET_BALANCED_HOME_STARTERS,
  PRESET_TOP_HOME_BENCH,
  PRESET_TOP_HOME_STARTERS,
} from '../data/romDatabase';
import type { CustomSquadConfig, RomPlayer, StatTrainingBonus } from '../data/romDatabase';

export type TrainableStatKey =
  | 'tiro'
  | 'fisico'
  | 'control'
  | 'defensa'
  | 'rapidez'
  | 'aguante'
  | 'valor';

export const TRAINABLE_STAT_KEYS: readonly TrainableStatKey[] = [
  'tiro',
  'fisico',
  'control',
  'defensa',
  'rapidez',
  'aguante',
  'valor',
];

export const TRAINABLE_STAT_LABELS: Record<TrainableStatKey, string> = {
  tiro: 'Tiro',
  fisico: 'Físico',
  control: 'Control',
  defensa: 'Defensa',
  rapidez: 'Rapidez',
  aguante: 'Aguante',
  valor: 'Valor',
};

export const TRAINABLE_STAT_DESCRIPTIONS: Record<TrainableStatKey, string> = {
  tiro: 'Potencia principal de Tiro (70% técnica / 80% tiro normal).',
  fisico: 'Potencia principal de Regate (70–80%) y apoyo (+10%) en paradas de POR.',
  control: 'Apoyo (+10%) en Tiro, Regate y Bloqueo.',
  defensa: 'Potencia principal (70–80%) en Bloqueo defensivo y Paradas de portero (POR).',
  rapidez: 'Velocidad de carrera real sobre el césped (92 + Rapidez × 0.27 px/s).',
  aguante: 'Reduce el desgaste real de PE al correr y aporta +10% en técnicas y paradas.',
  valor: 'Aporta +10% en todos los duelos (Tiro/Regate/Bloqueo/Parada) y decide empates.',
};

export const ROLE_KEY_STATS: Record<PlayerRole, readonly TrainableStatKey[]> = {
  POR: ['defensa', 'aguante', 'valor'],
  DEF: ['defensa', 'rapidez', 'aguante'],
  MC: ['fisico', 'defensa', 'rapidez', 'control'],
  DEL: ['tiro', 'fisico', 'rapidez', 'control'],
};

/**
 * Parejas simétricas sin duplicados al llegar al `statCap` (6 stats en 3 parejas 1:1):
 *   Tiro ↔ Control | Físico ↔ Defensa | Rapidez ↔ Aguante
 * Para el 7º stat (`Valor`), es `null` para que el usuario elija qué stat compensa (-1).
 */
export const STAT_TRADEOFF_PAIR: Record<TrainableStatKey, TrainableStatKey | null> = {
  tiro: 'control',
  control: 'tiro',
  fisico: 'defensa',
  defensa: 'fisico',
  rapidez: 'aguante',
  aguante: 'rapidez',
  valor: null,
};

export function getDefaultTradeoffPair(
  stat: TrainableStatKey,
  role: PlayerRole,
): TrainableStatKey {
  const fixed = STAT_TRADEOFF_PAIR[stat];
  if (fixed) {
    return fixed;
  }
  // Para Valor (7º stat sin pareja fija), sugerir por defecto un stat no clave del rol
  return role === 'POR' || role === 'DEF' ? 'tiro' : 'defensa';
}

export const MAX_EXTRA_HISSATSU_SLOTS = 2;
export const HISSATSU_UNLOCK_COST = 15;
export const EXP_PER_LEVEL = 100;

/**
 * Regla fiel a IE2: las técnicas de tipo PARADA son exclusivas de porteros (POR).
 */
export function isHissatsuTypeAllowedForRole(role: PlayerRole, hissatsuType: string): boolean {
  return hissatsuType !== 'PARADA' || role === 'POR';
}

export interface PlayerTrainingAlloc extends Record<TrainableStatKey, number> {
  tiro: number;
  fisico: number;
  control: number;
  defensa: number;
  rapidez: number;
  aguante: number;
  valor: number;
}

export interface PlayerExpProgress {
  exp: number;
  bonusLevels: number;
}

export interface MatchOutcomeReward {
  readonly rewardPoints: number;
  readonly expPerPlayer: number;
  readonly leveledUpRomIds: number[];
}

export interface UserSquadSlot extends CustomSquadConfig {
  id: number; // 0..3
  name: string;
  level: number;
  unlockAllMoves: boolean;
  formationRomId: number;
  starterRomIds: number[];
  benchRomIds: number[];
}

export interface UserAccountProfile {
  username: string;
  passwordHash: string;
  trainingPoints: number;
  matchesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  selectedSquadIndex: number;
  squads: UserSquadSlot[];
  training: Record<string, PlayerTrainingAlloc>;
  trainingPointsSpent?: Record<string, number>;
  extraHissatsu?: Record<string, number[]>;
  unlockedHissatsuIds?: number[];
  playerExp?: Record<string, PlayerExpProgress>;
}

/**
 * Capa de persistencia desacoplada para cuentas, 4 plantillas, supertécnicas extra y entrenamiento.
 * Actualmente usa `localStorage`; lista para sustituirse por API/BD en fases futuras.
 */
export interface AccountPersistenceAdapter {
  loadAccounts(): Record<string, UserAccountProfile>;
  saveAccounts(accounts: Record<string, UserAccountProfile>): void;
  getLastUsername(): string | null;
  setLastUsername(username: string | null): void;
}

const ACCOUNTS_KEY = 'ie2_pvp_accounts_v1';
const SESSION_KEY = 'ie2_pvp_active_user_v1';

class LocalStorageAccountAdapter implements AccountPersistenceAdapter {
  public loadAccounts(): Record<string, UserAccountProfile> {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return {};
    }
    try {
      const raw = window.localStorage.getItem(ACCOUNTS_KEY);
      if (!raw) {
        return {};
      }
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
      }
      return parsed as Record<string, UserAccountProfile>;
    } catch {
      return {};
    }
  }

  public saveAccounts(accounts: Record<string, UserAccountProfile>): void {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return;
    }
    try {
      window.localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
    } catch {
      // ignore storage quota errors
    }
  }

  public getLastUsername(): string | null {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return null;
    }
    try {
      return window.localStorage.getItem(SESSION_KEY);
    } catch {
      return null;
    }
  }

  public setLastUsername(username: string | null): void {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return;
    }
    try {
      if (username) {
        window.localStorage.setItem(SESSION_KEY, username);
      } else {
        window.localStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // ignore
    }
  }
}

function hashPasswordLocal(password: string): string {
  let hash = 2166136261;
  for (let i = 0; i < password.length; i++) {
    hash ^= password.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a_${(hash >>> 0).toString(16)}`;
}

export function createEmptyTrainingAlloc(): PlayerTrainingAlloc {
  return {
    tiro: 0,
    fisico: 0,
    control: 0,
    defensa: 0,
    rapidez: 0,
    aguante: 0,
    valor: 0,
  };
}

export function createDefaultSquadSlots(): UserSquadSlot[] {
  return [
    {
      id: 0,
      name: 'Raimon Equil.',
      level: 50,
      unlockAllMoves: false,
      formationRomId: 0, // 4-4-2
      starterRomIds: [...PRESET_BALANCED_HOME_STARTERS],
      benchRomIds: [...PRESET_BALANCED_HOME_BENCH],
    },
    {
      id: 1,
      name: 'All-Stars Top',
      level: 99,
      unlockAllMoves: true,
      formationRomId: 8, // 4-3-3
      starterRomIds: [...PRESET_TOP_HOME_STARTERS],
      benchRomIds: [...PRESET_TOP_HOME_BENCH],
    },
    {
      id: 2,
      name: 'Plantilla 3',
      level: 50,
      unlockAllMoves: false,
      formationRomId: 1, // 3-5-2
      starterRomIds: [20, 1490, 1526, 1567, 157, 1382, 1541, 29, 1024, 1514, 30],
      benchRomIds: [1548, 133, 8, 1460, 1471],
    },
    {
      id: 3,
      name: 'Plantilla 4',
      level: 99,
      unlockAllMoves: true,
      formationRomId: 0, // 4-4-2
      starterRomIds: [1548, 1490, 1464, 1465, 1583, 1405, 1455, 1466, 157, 1460, 1471],
      benchRomIds: [1396, 1581, 1584, 1382, 1461],
    },
  ];
}

/**
 * Suma neta de puntos asignados respecto al `freedom` (los trade-offs +1/-1 suman 0 neto).
 */
export function sumTrainingAlloc(alloc?: Partial<PlayerTrainingAlloc>): number {
  if (!alloc) {
    return 0;
  }
  let total = 0;
  for (const key of TRAINABLE_STAT_KEYS) {
    total += alloc[key] ?? 0;
  }
  return total;
}

function sumPositiveTraining(alloc?: Partial<PlayerTrainingAlloc>): number {
  if (!alloc) {
    return 0;
  }
  let total = 0;
  for (const key of TRAINABLE_STAT_KEYS) {
    total += Math.max(0, alloc[key] ?? 0);
  }
  return total;
}

function hydrateAccount(acc: UserAccountProfile): UserAccountProfile {
  if (!acc.trainingPointsSpent) acc.trainingPointsSpent = {};
  if (!acc.extraHissatsu) acc.extraHissatsu = {};
  if (!acc.unlockedHissatsuIds) acc.unlockedHissatsuIds = [143, 162, 120];
  if (!acc.playerExp) acc.playerExp = {};
  return acc;
}

export class AccountStore {
  private readonly adapter: AccountPersistenceAdapter;
  private accounts: Record<string, UserAccountProfile>;
  private activeUsername: string | null;
  private lastKnownUsername: string | null;

  constructor(adapter: AccountPersistenceAdapter = new LocalStorageAccountAdapter()) {
    this.adapter = adapter;
    const loaded = this.adapter.loadAccounts();
    for (const k of Object.keys(loaded)) {
      loaded[k] = hydrateAccount(loaded[k]);
    }
    this.accounts = loaded;
    const last = this.adapter.getLastUsername();
    this.activeUsername = last && this.accounts[last] ? last : null;
    this.lastKnownUsername = this.activeUsername ?? Object.keys(this.accounts)[0] ?? null;
  }

  public getSavedUsername(): string | null {
    if (!this.lastKnownUsername) {
      return null;
    }
    return this.accounts[this.lastKnownUsername]?.username ?? null;
  }

  public quickContinueSavedSession(): UserAccountProfile | null {
    if (!this.lastKnownUsername || !this.accounts[this.lastKnownUsername]) {
      return null;
    }
    this.activeUsername = this.lastKnownUsername;
    this.adapter.setLastUsername(this.activeUsername);
    return this.accounts[this.activeUsername];
  }

  public getActiveAccount(): UserAccountProfile | null {
    if (!this.activeUsername) {
      return null;
    }
    const acc = this.accounts[this.activeUsername];
    return acc ? hydrateAccount(acc) : null;
  }

  public loginOrRegister(
    rawUsername: string,
    password: string,
    mode: 'login' | 'register',
  ): { ok: true; account: UserAccountProfile } | { ok: false; error: string } {
    const username = rawUsername.trim();
    if (username.length < 2) {
      return { ok: false, error: 'El usuario debe tener al menos 2 caracteres.' };
    }
    if (password.length < 3) {
      return { ok: false, error: 'La contraseña debe tener al menos 3 caracteres.' };
    }

    const key = username.toLowerCase();
    const existing = this.accounts[key];
    const passHash = hashPasswordLocal(password);

    if (mode === 'register') {
      if (existing) {
        return { ok: false, error: 'Ese usuario ya existe. Usa "Iniciar sesión".' };
      }
      const created: UserAccountProfile = hydrateAccount({
        username,
        passwordHash: passHash,
        trainingPoints: 25,
        matchesPlayed: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        selectedSquadIndex: 0,
        squads: createDefaultSquadSlots(),
        training: {},
        trainingPointsSpent: {},
        extraHissatsu: {},
        // Desbloquea 3 manuales clásicos de inicio (Tornado de fuego, Mano celestial, El muro)
        unlockedHissatsuIds: [143, 162, 120],
        playerExp: {},
      });
      this.accounts[key] = created;
      this.activeUsername = key;
      this.lastKnownUsername = key;
      this.persist();
      return { ok: true, account: created };
    }

    if (!existing) {
      return { ok: false, error: 'Usuario no encontrado. Crea una cuenta nueva.' };
    }
    if (existing.passwordHash !== passHash) {
      return { ok: false, error: 'Contraseña incorrecta.' };
    }

    this.activeUsername = key;
    this.lastKnownUsername = key;
    this.adapter.setLastUsername(key);
    return { ok: true, account: hydrateAccount(existing) };
  }

  public logout(): void {
    this.activeUsername = null;
    this.adapter.setLastUsername(null);
  }

  public setSelectedSquadIndex(index: number): void {
    const acc = this.getActiveAccount();
    if (!acc || index < 0 || index >= acc.squads.length) {
      return;
    }
    acc.selectedSquadIndex = index;
    this.persist();
  }

  public updateSquad(index: number, patch: Partial<UserSquadSlot>): void {
    const acc = this.getActiveAccount();
    if (!acc || !acc.squads[index]) {
      return;
    }
    acc.squads[index] = {
      ...acc.squads[index],
      ...patch,
      id: index,
    };
    this.persist();
  }

  public setSquadPlayerSlot(
    squadIndex: number,
    listKind: 'starter' | 'bench',
    slotIndex: number,
    newRomId: number,
  ): { ok: boolean; error?: string } {
    const acc = this.getActiveAccount();
    const squad = acc?.squads[squadIndex];
    if (!acc || !squad) {
      return { ok: false, error: 'Plantilla no encontrada.' };
    }

    const currentId =
      listKind === 'starter' ? squad.starterRomIds[slotIndex] : squad.benchRomIds[slotIndex];
    if (currentId === newRomId) {
      return { ok: true };
    }

    if (squad.starterRomIds.includes(newRomId) || squad.benchRomIds.includes(newRomId)) {
      return { ok: false, error: 'Ese jugador ya está en esta plantilla.' };
    }

    if (listKind === 'starter') {
      squad.starterRomIds[slotIndex] = newRomId;
    } else {
      squad.benchRomIds[slotIndex] = newRomId;
    }
    this.persist();
    return { ok: true };
  }

  public getPlayerTraining(romId: number): PlayerTrainingAlloc {
    const acc = this.getActiveAccount();
    const existing = acc?.training[String(romId)];
    return existing ? { ...existing } : createEmptyTrainingAlloc();
  }

  public getTrainingMap(): Readonly<Record<string, StatTrainingBonus>> {
    const acc = this.getActiveAccount();
    return acc ? acc.training : {};
  }

  public getPlayerExp(romId: number): PlayerExpProgress {
    const acc = this.getActiveAccount();
    const entry = acc?.playerExp?.[String(romId)];
    return entry ? { ...entry } : { exp: 0, bonusLevels: 0 };
  }

  public getBonusLevelsMap(): Readonly<Record<string, number>> {
    const acc = this.getActiveAccount();
    const out: Record<string, number> = {};
    if (!acc?.playerExp) {
      return out;
    }
    for (const [k, v] of Object.entries(acc.playerExp)) {
      if (v.bonusLevels > 0) {
        out[k] = v.bonusLevels;
      }
    }
    return out;
  }

  public trainPlayerStat(
    romPlayer: RomPlayer,
    stat: TrainableStatKey,
    amount = 1,
    allowTradeoff = false,
    overridePairStat?: TrainableStatKey,
  ): { ok: boolean; tradedWith?: TrainableStatKey; error?: string } {
    const acc = this.getActiveAccount();
    if (!acc) {
      return { ok: false, error: 'Sin sesión activa.' };
    }
    if (acc.trainingPoints < amount) {
      return { ok: false, error: 'No tienes suficientes puntos de entrenamiento.' };
    }

    const key = String(romPlayer.romId);
    const current = acc.training[key] ?? createEmptyTrainingAlloc();
    const spentNet = sumTrainingAlloc(current);
    const remainingFreedom = Math.max(0, romPlayer.freedom - spentNet);

    if (remainingFreedom >= amount) {
      acc.training[key] = {
        ...current,
        [stat]: current[stat] + amount,
      };
      acc.trainingPoints -= amount;
      acc.trainingPointsSpent![key] = (acc.trainingPointsSpent![key] ?? 0) + amount;
      this.persist();
      return { ok: true };
    }

    const fixedPair = STAT_TRADEOFF_PAIR[stat];
    const pairStat = fixedPair ?? (overridePairStat && overridePairStat !== stat ? overridePairStat : getDefaultTradeoffPair(stat, romPlayer.role));

    if (!allowTradeoff) {
      return {
        ok: false,
        error: `Tope alcanzado (${romPlayer.statCap}). Puedes usar compensación: ${TRAINABLE_STAT_LABELS[stat]} +${amount} / ${TRAINABLE_STAT_LABELS[pairStat]} -${amount}.`,
      };
    }

    // Compensación al llegar al statCap: +amount en `stat` y -amount en `pairStat`
    const minProjectedPair = romPlayer.statsMax[pairStat] + current[pairStat] - amount;
    if (minProjectedPair < 10) {
      return {
        ok: false,
        error: `${TRAINABLE_STAT_LABELS[pairStat]} ya está en el mínimo permitido para compensar.`,
      };
    }

    acc.training[key] = {
      ...current,
      [stat]: current[stat] + amount,
      [pairStat]: current[pairStat] - amount,
    };
    acc.trainingPoints -= amount;
    acc.trainingPointsSpent![key] = (acc.trainingPointsSpent![key] ?? 0) + amount;
    this.persist();
    return { ok: true, tradedWith: pairStat };
  }

  public resetPlayerTraining(romId: number): number {
    const acc = this.getActiveAccount();
    if (!acc) {
      return 0;
    }
    const key = String(romId);
    const current = acc.training[key];
    const recordedSpent = acc.trainingPointsSpent?.[key] ?? 0;
    const refunded = Math.max(recordedSpent, sumPositiveTraining(current));
    if (refunded > 0 || current) {
      acc.trainingPoints += refunded;
      delete acc.training[key];
      if (acc.trainingPointsSpent) {
        delete acc.trainingPointsSpent[key];
      }
      this.persist();
    }
    return refunded;
  }

  // --- Supertécnicas extra (2 huecos personalizables por jugador) ---

  public getExtraHissatsu(romId: number): number[] {
    const acc = this.getActiveAccount();
    const list = acc?.extraHissatsu?.[String(romId)];
    return list ? [...list] : [];
  }

  public getExtraHissatsuMap(): Readonly<Record<string, readonly number[]>> {
    const acc = this.getActiveAccount();
    return acc?.extraHissatsu ?? {};
  }

  public getUnlockedHissatsuIds(): number[] {
    const acc = this.getActiveAccount();
    return acc?.unlockedHissatsuIds ? [...acc.unlockedHissatsuIds] : [];
  }

  public isHissatsuUnlocked(commandId: number): boolean {
    const acc = this.getActiveAccount();
    return Boolean(acc?.unlockedHissatsuIds?.includes(commandId));
  }

  public unlockHissatsu(
    commandId: number,
    cost = HISSATSU_UNLOCK_COST,
  ): { ok: boolean; error?: string } {
    const acc = this.getActiveAccount();
    if (!acc) {
      return { ok: false, error: 'Sin sesión activa.' };
    }
    if (acc.unlockedHissatsuIds!.includes(commandId)) {
      return { ok: true };
    }
    if (acc.trainingPoints < cost) {
      return { ok: false, error: `Necesitas ${cost} pts de entrenamiento para desbloquear este manual.` };
    }
    acc.trainingPoints -= cost;
    acc.unlockedHissatsuIds!.push(commandId);
    this.persist();
    return { ok: true };
  }

  public equipExtraHissatsu(
    romPlayer: RomPlayer,
    slotIndex: number,
    commandId: number | null,
    hissatsuType?: string,
  ): { ok: boolean; error?: string } {
    const acc = this.getActiveAccount();
    if (!acc) {
      return { ok: false, error: 'Sin sesión activa.' };
    }
    if (slotIndex < 0 || slotIndex >= MAX_EXTRA_HISSATSU_SLOTS) {
      return { ok: false, error: 'Hueco extra inválido.' };
    }

    const key = String(romPlayer.romId);
    const current = [...(acc.extraHissatsu![key] ?? [])];

    if (commandId === null) {
      if (slotIndex < current.length) {
        current.splice(slotIndex, 1);
      }
      if (current.length === 0) {
        delete acc.extraHissatsu![key];
      } else {
        acc.extraHissatsu![key] = current;
      }
      this.persist();
      return { ok: true };
    }

    if (hissatsuType && !isHissatsuTypeAllowedForRole(romPlayer.role, hissatsuType)) {
      return {
        ok: false,
        error: 'Las técnicas de PARADA son exclusivas de porteros (POR).',
      };
    }

    if (!acc.unlockedHissatsuIds!.includes(commandId)) {
      return { ok: false, error: 'Primero desbloquea esta supertécnica en tu biblioteca.' };
    }
    if (romPlayer.learnset.some((entry) => entry.commandId === commandId)) {
      return { ok: false, error: 'El jugador ya aprende esta supertécnica de serie.' };
    }
    if (current.some((cid, idx) => cid === commandId && idx !== slotIndex)) {
      return { ok: false, error: 'Ya está equipada en el otro hueco extra.' };
    }

    if (slotIndex < current.length) {
      current[slotIndex] = commandId;
    } else {
      current.push(commandId);
    }
    acc.extraHissatsu![key] = current.slice(0, MAX_EXTRA_HISSATSU_SLOTS);
    this.persist();
    return { ok: true };
  }

  /**
   * Limpia automáticamente cualquier técnica de PARADA que haya quedado equipada
   * en huecos extra de jugadores de campo (DEF/MC/DEL).
   */
  public sanitizeExtraHissatsuByRole(
    playersByRomId: ReadonlyMap<number, RomPlayer>,
    hissatsuByRomId: ReadonlyMap<number, { readonly type: string }>,
  ): boolean {
    const acc = this.getActiveAccount();
    if (!acc?.extraHissatsu) {
      return false;
    }
    let changed = false;
    for (const [romIdKey, list] of Object.entries(acc.extraHissatsu)) {
      const player = playersByRomId.get(Number(romIdKey));
      if (!player || player.role === 'POR') {
        continue;
      }
      const filtered = list.filter((cid) => {
        const h = hissatsuByRomId.get(cid);
        return !h || isHissatsuTypeAllowedForRole(player.role, h.type);
      });
      if (filtered.length !== list.length) {
        changed = true;
        if (filtered.length === 0) {
          delete acc.extraHissatsu[romIdKey];
        } else {
          acc.extraHissatsu[romIdKey] = filtered;
        }
      }
    }
    if (changed) {
      this.persist();
    }
    return changed;
  }

  /**
   * Otorga puntos de entrenamiento y progreso EXP automático a los jugadores
   * que disputaron minutos al terminar un partido contra la IA:
   * - Victoria: +30 pts, +120 EXP
   * - Empate:   +18 pts, +80 EXP
   * - Derrota:  +12 pts, +55 EXP
   */
  public recordMatchOutcome(
    homeScore: number,
    awayScore: number,
    participatedRomIds: readonly number[] = [],
    baseSquadLevel = 50,
  ): MatchOutcomeReward {
    const acc = this.getActiveAccount();
    if (!acc) {
      return { rewardPoints: 0, expPerPlayer: 0, leveledUpRomIds: [] };
    }
    acc.matchesPlayed += 1;
    let rewardPoints = 12;
    let expPerPlayer = 55;
    if (homeScore > awayScore) {
      acc.wins += 1;
      rewardPoints = 30;
      expPerPlayer = 120;
    } else if (homeScore === awayScore) {
      acc.draws += 1;
      rewardPoints = 18;
      expPerPlayer = 80;
    } else {
      acc.losses += 1;
      rewardPoints = 12;
      expPerPlayer = 55;
    }
    acc.trainingPoints += rewardPoints;

    const leveledUpRomIds: number[] = [];
    const uniqueIds = Array.from(new Set(participatedRomIds));
    for (const romId of uniqueIds) {
      const key = String(romId);
      const prog = acc.playerExp![key] ?? { exp: 0, bonusLevels: 0 };
      const currentLv = baseSquadLevel + prog.bonusLevels;
      if (currentLv >= 99) {
        continue;
      }
      prog.exp += expPerPlayer;
      let gained = 0;
      while (prog.exp >= EXP_PER_LEVEL && baseSquadLevel + prog.bonusLevels < 99) {
        prog.exp -= EXP_PER_LEVEL;
        prog.bonusLevels += 1;
        gained += 1;
      }
      if (baseSquadLevel + prog.bonusLevels >= 99) {
        prog.exp = 0;
      }
      acc.playerExp![key] = prog;
      if (gained > 0) {
        leveledUpRomIds.push(romId);
      }
    }

    this.persist();
    return { rewardPoints, expPerPlayer, leveledUpRomIds };
  }

  private persist(): void {
    this.adapter.saveAccounts(this.accounts);
    this.adapter.setLastUsername(this.activeUsername);
  }
}

export const defaultAccountStore = new AccountStore();
