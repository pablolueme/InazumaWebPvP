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

export interface PlayerTrainingAlloc extends Record<TrainableStatKey, number> {
  tiro: number;
  fisico: number;
  control: number;
  defensa: number;
  rapidez: number;
  aguante: number;
  valor: number;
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
}

/**
 * Capa de persistencia desacoplada para cuentas, 4 plantillas y entrenamiento.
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

export class AccountStore {
  private readonly adapter: AccountPersistenceAdapter;
  private accounts: Record<string, UserAccountProfile>;
  private activeUsername: string | null;
  private lastKnownUsername: string | null;

  constructor(adapter: AccountPersistenceAdapter = new LocalStorageAccountAdapter()) {
    this.adapter = adapter;
    this.accounts = this.adapter.loadAccounts();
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
    return this.accounts[this.activeUsername] ?? null;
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
      const created: UserAccountProfile = {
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
      };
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
    return { ok: true, account: existing };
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

    // Evitar duplicados dentro de los 16 jugadores de la misma plantilla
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

  public trainPlayerStat(
    romPlayer: RomPlayer,
    stat: TrainableStatKey,
    amount = 1,
  ): { ok: boolean; error?: string } {
    const acc = this.getActiveAccount();
    if (!acc) {
      return { ok: false, error: 'Sin sesión activa.' };
    }
    if (acc.trainingPoints < amount) {
      return { ok: false, error: 'No tienes suficientes puntos de entrenamiento.' };
    }

    const key = String(romPlayer.romId);
    const current = acc.training[key] ?? createEmptyTrainingAlloc();
    const spent = sumTrainingAlloc(current);
    const remainingFreedom = Math.max(0, romPlayer.freedom - spent);
    if (remainingFreedom < amount) {
      return {
        ok: false,
        error: `Límite de libertad alcanzado (${romPlayer.freedom} pts, cap ${romPlayer.statCap}).`,
      };
    }

    const next: PlayerTrainingAlloc = {
      ...current,
      [stat]: current[stat] + amount,
    };
    acc.training[key] = next;
    acc.trainingPoints -= amount;
    this.persist();
    return { ok: true };
  }

  public resetPlayerTraining(romId: number): number {
    const acc = this.getActiveAccount();
    if (!acc) {
      return 0;
    }
    const key = String(romId);
    const current = acc.training[key];
    const refunded = sumTrainingAlloc(current);
    if (refunded > 0) {
      acc.trainingPoints += refunded;
      delete acc.training[key];
      this.persist();
    }
    return refunded;
  }

  /**
   * Otorga puntos de entrenamiento al terminar un partido contra la IA:
   * - Victoria: +30 pts
   * - Empate:   +18 pts
   * - Derrota:  +12 pts
   */
  public recordMatchOutcome(homeScore: number, awayScore: number): number {
    const acc = this.getActiveAccount();
    if (!acc) {
      return 0;
    }
    acc.matchesPlayed += 1;
    let reward = 12;
    if (homeScore > awayScore) {
      acc.wins += 1;
      reward = 30;
    } else if (homeScore === awayScore) {
      acc.draws += 1;
      reward = 18;
    } else {
      acc.losses += 1;
      reward = 12;
    }
    acc.trainingPoints += reward;
    this.persist();
    return reward;
  }

  private persist(): void {
    this.adapter.saveAccounts(this.accounts);
    this.adapter.setLastUsername(this.activeUsername);
  }
}

export const defaultAccountStore = new AccountStore();
