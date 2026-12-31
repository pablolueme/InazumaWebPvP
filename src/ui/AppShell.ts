import {
  EXP_PER_LEVEL,
  HISSATSU_UNLOCK_COST,
  MAX_EXTRA_HISSATSU_SLOTS,
  ROLE_KEY_STATS,
  STAT_TRADEOFF_PAIR,
  TRAINABLE_STAT_DESCRIPTIONS,
  TRAINABLE_STAT_KEYS,
  TRAINABLE_STAT_LABELS,
  getDefaultTradeoffPair,
  isHissatsuTypeAllowedForRole,
  sumTrainingAlloc,
} from '../core/accountStore';
import type { AccountStore, TrainableStatKey, UserAccountProfile } from '../core/accountStore';
import { audioManager } from '../core/audioManager';
import { openAffinitiesModal } from './AffinitiesModal';
import {
  renderElementPillHtml,
  renderMoveTypeBadgeHtml,
  renderTeamEmblemHtml,
} from './romUiIcons';
import {
  loadMatchDurationMode,
  saveMatchDurationMode,
} from '../core/matchTypes';
import type { MatchDurationMode } from '../core/matchTypes';
import { getEffectiveHissatsuPower } from '../core/duelEngine';
import type { Element, HissatsuType, PlayerRole } from '../core/duelEngine';
import { defaultHissatsuProgress } from '../core/hissatsuProgress';
import {
  buildPlayerProfileFromRom,
  computePlayerStatsAtLevel,
  formatRomPlayerDisplayName,
  getPlayerFaceUrl,
  normalizeSearchText,
} from '../data/romDatabase';
import type {
  PvpPresetId,
  RomDatabase,
  RomPlayer,
  RomSpriteManifest,
} from '../data/romDatabase';

type MenuTab = 'play' | 'squads' | 'hissatsu' | 'training';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderFaceImg(faceId: number, name: string, size = 48): string {
  const url = escapeHtml(getPlayerFaceUrl(faceId));
  const safeName = escapeHtml(name);
  const initial = escapeHtml(name.slice(0, 2).toUpperCase());
  return `
    <div class="pixel-portrait-frame ${size <= 48 ? 'pixel-portrait-frame--sm' : 'pixel-portrait-frame--md'}">
      <img
        class="pixel-portrait"
        src="${url}"
        alt="${safeName}"
        width="${size}"
        height="${size}"
        loading="lazy"
        decoding="async"
        onerror="this.style.display='none';this.nextElementSibling.style.display='flex';"
      />
      <span class="pixel-portrait-fallback" style="display:none">${initial}</span>
    </div>
  `;
}

export interface LaunchMatchRequest {
  readonly squadIndex: number;
  readonly rivalPresetId: PvpPresetId;
}

export class AppShell {
  private readonly root: HTMLElement;
  private readonly store: AccountStore;
  private readonly onLaunchMatch: (req: LaunchMatchRequest) => void;

  private db: RomDatabase | null = null;
  private spriteManifest: RomSpriteManifest | null = null;

  private activeTab: MenuTab = 'play';
  private rivalPresetId: PvpPresetId = 'balanced';
  private matchDurationMode: MatchDurationMode = loadMatchDurationMode();
  private loginError = '';

  // Estado del editor de 4 plantillas
  private editingSquadIndex = 0;
  private selectedSlot: { kind: 'starter' | 'bench'; index: number } | null = null;
  private searchQuery = '';
  private filterTeamId: 'ALL' | number = 'ALL';
  private filterRole: 'ALL' | PlayerRole = 'ALL';
  private filterElement: 'ALL' | Element = 'ALL';
  private squadFeedback = '';

  // Estado de pestañas Supertécnicas y Entrenamiento
  private hissatsuSquadIndex: number | null = null;
  private selectedHissatsuPlayerRomId: number | null = null;
  private editingExtraHissatsuSlot: number | null = null;
  private hissatsuSearchQuery = '';
  private hissatsuTypeFilter: 'ALL' | HissatsuType = 'ALL';
  private hissatsuFeedback = '';

  private trainingSquadIndex: number | null = null;
  private selectedTrainingPlayerRomId: number | null = null;
  private pendingTradeoffStat: TrainableStatKey | null = null;
  private pendingTradeoffDownStat: TrainableStatKey | null = null;
  private trainingFeedback = '';

  constructor(
    root: HTMLElement,
    store: AccountStore,
    onLaunchMatch: (req: LaunchMatchRequest) => void,
  ) {
    this.root = root;
    this.store = store;
    this.onLaunchMatch = onLaunchMatch;
    this.render();
  }

  public setRomAssets(db: RomDatabase | null, spriteManifest: RomSpriteManifest | null): void {
    this.db = db;
    this.spriteManifest = spriteManifest;
    if (db) {
      this.store.sanitizeExtraHissatsuByRole(db.playersByRomId, db.hissatsuByRomId);
    }
    this.render();
  }

  public show(tab?: MenuTab): void {
    if (tab) {
      this.activeTab = tab;
    }
    this.root.hidden = false;
    this.render();
  }

  public hide(): void {
    this.root.hidden = true;
  }

  private render(): void {
    const account = this.store.getActiveAccount();
    if (!account) {
      this.renderLoginScreen();
      return;
    }
    this.renderMainMenu(account);
  }

  private renderLoginScreen(): void {
    const savedName = this.store.getSavedUsername();
    const dbStatus = this.db
      ? `ROM IE2 lista · ${this.db.players.length} jugadores · ${this.db.hissatsu.length} supertécnicas · ${this.db.formations.filter((f) => !f.isMinigame).length} formaciones`
      : 'Cargando base de datos de Inazuma Eleven 2...';

    this.root.innerHTML = `
      <div class="menu-shell menu-shell--login" data-role="login-screen">
        <div class="login-card">
          <div class="login-kicker">INAZUMA ELEVEN 2 · WEB PVP</div>
          <h1 class="login-title">Torneo Pixel-Art DS</h1>
          <p class="login-sub">${escapeHtml(dbStatus)}</p>

          ${
            this.loginError
              ? `<div class="menu-alert menu-alert--error" data-role="login-error">${escapeHtml(this.loginError)}</div>`
              : ''
          }

          <form class="login-form" data-role="login-form">
            <label class="menu-field">
              <span>Usuario</span>
              <input
                type="text"
                name="username"
                placeholder="Ej. MarkEvans"
                autocomplete="username"
                required
                minlength="2"
              />
            </label>
            <label class="menu-field">
              <span>Contraseña</span>
              <input
                type="password"
                name="password"
                placeholder="Mínimo 3 caracteres"
                autocomplete="current-password"
                required
                minlength="3"
              />
            </label>
            <div class="login-actions">
              <button type="submit" class="menu-btn menu-btn--primary" data-auth-mode="login">
                Iniciar sesión
              </button>
              <button type="submit" class="menu-btn menu-btn--secondary" data-auth-mode="register">
                Crear cuenta local
              </button>
            </div>
          </form>

          ${
            savedName
              ? `
                <button type="button" class="menu-btn menu-btn--ghost" data-role="quick-continue">
                  ▶ Continuar como ${escapeHtml(savedName)}
                </button>
              `
              : ''
          }
          <p class="login-note">Perfil, 4 plantillas, usos de supertécnicas y entrenamiento guardados en localStorage (listo para backend/BD).</p>
        </div>

        <aside class="menu-banner-slot" aria-label="Espacio reservado de menú">
          <span>Espacio reservado para novedades / banner (solo fuera de partido)</span>
        </aside>
      </div>
    `;

    const form = this.root.querySelector<HTMLFormElement>('[data-role="login-form"]');
    let clickedMode: 'login' | 'register' = 'login';
    this.root.querySelectorAll<HTMLButtonElement>('[data-auth-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        clickedMode = (btn.dataset.authMode as 'login' | 'register') ?? 'login';
      });
    });

    form?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const user = String(fd.get('username') ?? '');
      const pass = String(fd.get('password') ?? '');
      const res = this.store.loginOrRegister(user, pass, clickedMode);
      if (!res.ok) {
        this.loginError = res.error;
        this.render();
        return;
      }
      this.loginError = '';
      this.editingSquadIndex = res.account.selectedSquadIndex;
      this.render();
    });

    this.root
      .querySelector<HTMLButtonElement>('[data-role="quick-continue"]')
      ?.addEventListener('click', () => {
        const acc = this.store.quickContinueSavedSession();
        if (acc) {
          this.loginError = '';
          this.editingSquadIndex = acc.selectedSquadIndex;
          this.render();
        }
      });
  }

  private renderMainMenu(account: UserAccountProfile): void {
    const tabs: Array<{ id: MenuTab; label: string }> = [
      { id: 'play', label: '⚽ Jugar (vs IA)' },
      { id: 'squads', label: '📋 Equipo (4 Plantillas)' },
      { id: 'hissatsu', label: '⚡ Supertécnicas' },
      { id: 'training', label: '🏋️ Entrenamiento' },
    ];

    let tabContent = '';
    if (!this.db) {
      tabContent = '<div class="menu-loading">Cargando base de datos real de IE2...</div>';
    } else if (this.activeTab === 'play') {
      tabContent = this.renderPlayTab(account, this.db);
    } else if (this.activeTab === 'squads') {
      tabContent = this.renderSquadsTab(account, this.db);
    } else if (this.activeTab === 'hissatsu') {
      tabContent = this.renderHissatsuTab(account, this.db);
    } else {
      tabContent = this.renderTrainingTab(account, this.db);
    }

    this.root.innerHTML = `
      <div class="menu-shell" data-role="main-menu">
        <header class="menu-topbar">
          <div class="menu-brand">
            <span class="menu-brand-tag">IE2 PVP</span>
            <span class="menu-brand-user">${escapeHtml(account.username)}</span>
            <span class="menu-record-pill">${account.wins}V - ${account.draws}E - ${account.losses}D</span>
          </div>

          <nav class="menu-nav" role="tablist">
            ${tabs
              .map(
                (t) => `
                <button
                  type="button"
                  role="tab"
                  class="menu-tab-btn ${this.activeTab === t.id ? 'is-active' : ''}"
                  data-menu-tab="${t.id}"
                >
                  ${t.label}
                </button>
              `,
              )
              .join('')}
          </nav>

          <div class="menu-user-actions">
            <button
              type="button"
              class="menu-btn menu-btn--small menu-btn--affinities"
              data-action="OPEN_AFFINITIES"
              title="Ver cuadro de afinidades elementales y reglas de duelo"
            >
              ? Afinidades
            </button>
            <div class="audio-ctrl-group" data-role="menu-audio-ctrl">
              <button
                type="button"
                class="audio-mute-btn"
                data-action="AUDIO_TOGGLE_MUTE"
                title="Silenciar / activar efectos SFX"
              >
                ${audioManager.isMuted() ? '🔇' : '🔊'}
              </button>
              <input
                type="range"
                class="audio-vol-slider"
                data-role="audio-vol-slider"
                min="0"
                max="100"
                value="${Math.round(audioManager.getVolume() * 100)}"
                aria-label="Volumen de efectos SFX"
                title="Volumen SFX"
              />
            </div>
            <span class="menu-points-pill" data-role="menu-training-pts">🏋️ ${account.trainingPoints} pts</span>
            <button type="button" class="menu-btn menu-btn--small" data-action="LOGOUT">Salir</button>
          </div>
        </header>

        <section class="menu-content">
          ${tabContent}
        </section>

        <aside class="menu-banner-slot" aria-label="Espacio reservado del menú principal">
          <span>Espacio reservado del Menú Principal (0 anuncios dentro del partido)</span>
        </aside>
      </div>
    `;

    this.bindMainMenuEvents(account);
  }

  private renderPlayTab(account: UserAccountProfile, db: RomDatabase): string {
    const selectedIdx = account.selectedSquadIndex;

    const squadCards = account.squads
      .map((sq, idx) => {
        const fmt = db.formationsByRomId.get(sq.formationRomId)?.name ?? '4-4-2';
        const previewPlayers = sq.starterRomIds
          .slice(0, 5)
          .map((rid) => db.playersByRomId.get(rid))
          .filter((p): p is RomPlayer => Boolean(p));
        return `
          <button
            type="button"
            class="play-squad-card ${selectedIdx === idx ? 'is-selected' : ''}"
            data-play-squad="${idx}"
          >
            <div class="play-squad-head">
              <span class="play-squad-slot">Slot ${idx + 1}</span>
              <span class="play-squad-name">${escapeHtml(sq.name)}</span>
              <span class="hud-level-pill">Nv.${sq.level}</span>
            </div>
            <div class="play-squad-meta">Formación ${escapeHtml(fmt)} · 11 titulares + ${sq.benchRomIds.length} suplentes</div>
            <div class="play-squad-faces">
              ${previewPlayers.map((p) => renderFaceImg(p.assets.faceId, p.shortName, 48)).join('')}
            </div>
          </button>
        `;
      })
      .join('');

    return `
      <div class="play-tab-layout" data-role="play-tab">
        <div class="menu-section-header">
          <h2>1. Elige tu plantilla (4 slots disponibles)</h2>
          <span class="menu-hint">Las 4 plantillas conservan tus cambios, entrenamientos y evolución real por usos.</span>
        </div>

        <div class="play-squad-grid">${squadCards}</div>

        <div class="play-rival-row">
          <div class="play-rival-box">
            <h3>2. Rival IA</h3>
            <div class="play-rival-options">
              <button
                type="button"
                class="menu-choice-card ${this.rivalPresetId === 'balanced' ? 'is-selected' : ''}"
                data-rival-preset="balanced"
              >
                <strong>Selección IE2 (Nv. 50 · 4-4-2)</strong>
                <span>Partido equilibrado · +30/+18/+12 pts entrenamiento</span>
              </button>
              <button
                type="button"
                class="menu-choice-card ${this.rivalPresetId === 'top' ? 'is-selected' : ''}"
                data-rival-preset="top"
              >
                <strong>Caos IX (Nv. 99 · 4-3-3)</strong>
                <span>Estrellas al máximo · +30/+18/+12 pts entrenamiento</span>
              </button>
            </div>
          </div>

          <div class="play-launch-box">
            <div class="play-duration-row" role="group" aria-label="Duración del partido">
              <span class="play-duration-label">⏱ Duración:</span>
              <button
                type="button"
                class="menu-pill-btn ${this.matchDurationMode === 'short' ? 'is-active' : ''}"
                data-match-duration="short"
                title="Partidos ágiles de 1:30 por parte"
              >
                ⚡ Corto (1:30)
              </button>
              <button
                type="button"
                class="menu-pill-btn ${this.matchDurationMode === 'normal' ? 'is-active' : ''}"
                data-match-duration="normal"
                title="Duración estándar de 2:30 por parte"
              >
                ⚽ Normal (2:30)
              </button>
            </div>
            <button type="button" class="menu-btn menu-btn--launch" data-action="LAUNCH_MATCH">
              ▶ JUGAR PARTIDO (vs IA)
            </button>
            <div class="play-online-soon">🌐 Multijugador Online PvP · Próximamente</div>
          </div>
        </div>
      </div>
    `;
  }

  private renderSquadsTab(account: UserAccountProfile, db: RomDatabase): string {
    const squad = account.squads[this.editingSquadIndex] ?? account.squads[0];
    const formation = db.formationsByRomId.get(squad.formationRomId);
    const nonMinigameFormations = db.formations.filter((f) => !f.isMinigame);

    const hasSprite = (romId: number): boolean =>
      Boolean(this.spriteManifest?.sprites[`${romId}_home`]);

    const renderSlotItem = (
      romId: number,
      kind: 'starter' | 'bench',
      index: number,
      slotRole?: PlayerRole,
    ): string => {
      const pl = db.playersByRomId.get(romId);
      if (!pl) {
        return '';
      }
      const isSel = this.selectedSlot?.kind === kind && this.selectedSlot?.index === index;
      const spriteOk = hasSprite(pl.romId);
      const roleLabel = slotRole ?? pl.role;
      const disp = formatRomPlayerDisplayName(pl);
      const primaryTeamId = pl.teamIds?.[0];
      const teamLabel = pl.teamNames?.[0] ?? (pl.schoolName || '');
      const teamEmblem = renderTeamEmblemHtml(primaryTeamId, teamLabel, 15);

      return `
        <button
          type="button"
          class="squad-slot-row ${isSel ? 'is-selected' : ''}"
          data-edit-kind="${kind}"
          data-edit-idx="${index}"
        >
          ${renderFaceImg(pl.assets.faceId, disp.primary, 48)}
          <div class="squad-slot-info">
            <div class="squad-slot-top">
              <span class="bench-role-pill">${roleLabel}</span>
              <span class="squad-slot-name">${escapeHtml(disp.primary)}</span>
              ${disp.subtitle ? `<span class="squad-slot-fullname">(${escapeHtml(disp.subtitle)})</span>` : ''}
              ${renderElementPillHtml(pl.element)}
              ${teamLabel ? `<span class="squad-team-pill">${teamEmblem}${escapeHtml(teamLabel)}</span>` : ''}
            </div>
            <div class="squad-slot-sub">
              Cap ${pl.statCap} · Lib. ${pl.freedom} · ${
                spriteOk
                  ? '<span class="sprite-ok-tag">Sprite ROM</span>'
                  : '<span class="sprite-fallback-tag">Chibi fallback</span>'
              }
            </div>
          </div>
        </button>
      `;
    };

    // Filtrar los 1 739 jugadores de players.json (motes, nombres, alias y equipos)
    const qNorm = normalizeSearchText(this.searchQuery);
    const matchesSearch = (p: RomPlayer): number => {
      if (!qNorm) return 1;
      const normShort = normalizeSearchText(p.shortName);
      const normName = normalizeSearchText(p.name);
      const normAliases = (p.aliases ?? []).map(normalizeSearchText);
      const normTeams = (p.teamNames ?? []).map(normalizeSearchText);

      if (normShort === qNorm || normName === qNorm || normAliases.includes(qNorm)) {
        return 4; // Coincidencia exacta
      }
      if (
        normShort.startsWith(qNorm) ||
        normName.startsWith(qNorm) ||
        normAliases.some((a) => a.startsWith(qNorm))
      ) {
        return 3; // Empieza por el término
      }
      if (
        normShort.includes(qNorm) ||
        normName.includes(qNorm) ||
        normAliases.some((a) => a.includes(qNorm))
      ) {
        return 2; // Contiene en nombre/mote/alias
      }
      if (normTeams.some((t) => t.includes(qNorm))) {
        return 1; // Coincide por nombre de equipo
      }
      return 0;
    };

    const scored: Array<{ player: RomPlayer; score: number }> = [];
    for (const p of db.players) {
      if (this.filterRole !== 'ALL' && p.role !== this.filterRole) {
        continue;
      }
      if (this.filterElement !== 'ALL' && p.element !== this.filterElement) {
        continue;
      }
      if (this.filterTeamId !== 'ALL') {
        const tids = p.teamIds ?? [];
        if (!tids.includes(this.filterTeamId)) {
          continue;
        }
      }
      const sc = matchesSearch(p);
      if (sc <= 0) {
        continue;
      }
      scored.push({ player: p, score: sc });
    }
    if (qNorm) {
      scored.sort((a, b) => b.score - a.score || a.player.romId - b.player.romId);
    }
    const filtered = scored.map((item) => item.player);
    const visiblePlayers = filtered.slice(0, 60);

    const historiaTeams = db.teams.filter((t) => t.group === 'historia');
    const aliusTeams = db.teams.filter((t) => t.group === 'alius');
    const otrosTeams = db.teams.filter((t) => t.group === 'otros');
    const renderTeamOption = (t: { id: number; name: string; playerCount: number }): string =>
      `<option value="${t.id}" ${this.filterTeamId === t.id ? 'selected' : ''}>${escapeHtml(t.name)} (${t.playerCount})</option>`;
    const activeFilterTeam =
      typeof this.filterTeamId === 'number' ? db.teamsById.get(this.filterTeamId) : undefined;
    const activeTeamEmblem = activeFilterTeam
      ? renderTeamEmblemHtml(activeFilterTeam.id, activeFilterTeam.name, 22, 'team-filter-emblem')
      : '';

    const missingSpriteIds = [...squad.starterRomIds, ...squad.benchRomIds].filter(
      (id) => !hasSprite(id),
    );
    const cliNote =
      missingSpriteIds.length > 0
        ? `<div class="menu-cli-note">💡 Jugadores sin spritesheet aún (usarán chibi genérico sin crashear). Para extraer sus sprites: <code>python tools/ie2-extract/run_all.py --only sprites --sprite-players ${missingSpriteIds.join(',')}</code></div>`
        : '';

    return `
      <div class="squads-tab" data-role="squads-tab">
        <div class="squads-toolbar">
          <div class="squads-slot-tabs">
            ${account.squads
              .map(
                (s, idx) => `
                <button
                  type="button"
                  class="menu-pill-btn ${this.editingSquadIndex === idx ? 'is-active' : ''}"
                  data-select-edit-squad="${idx}"
                >
                  Slot ${idx + 1}: ${escapeHtml(s.name)}
                </button>
              `,
              )
              .join('')}
          </div>

          <div class="squads-config-fields">
            <input
              type="text"
              class="menu-input menu-input--sm"
              data-role="squad-name-input"
              value="${escapeHtml(squad.name)}"
              maxlength="16"
              aria-label="Nombre de la plantilla"
            />
            <select class="menu-select" data-role="squad-formation-select" aria-label="Formación">
              ${nonMinigameFormations
                .map(
                  (f) =>
                    `<option value="${f.romId}" ${f.romId === squad.formationRomId ? 'selected' : ''}>${escapeHtml(f.name)} (#${f.romId})</option>`,
                )
                .join('')}
            </select>
            <select class="menu-select" data-role="squad-level-select" aria-label="Nivel de plantilla">
              <option value="50" ${squad.level === 50 ? 'selected' : ''}>Nv. 50 (Equilibrado)</option>
              <option value="99" ${squad.level === 99 ? 'selected' : ''}>Nv. 99 (Top / Roto)</option>
            </select>
          </div>
        </div>

        ${this.squadFeedback ? `<div class="bench-feedback">${escapeHtml(this.squadFeedback)}</div>` : ''}
        ${cliNote}

        <div class="squads-columns">
          <div class="squads-roster-col">
            <div class="bench-col-title">11 Titulares (${escapeHtml(formation?.name ?? '4-4-2')}) — Haz clic para sustituir</div>
            <div class="squads-list">
              ${squad.starterRomIds
                .map((rid, idx) => renderSlotItem(rid, 'starter', idx, formation?.positions[idx]?.role))
                .join('')}
            </div>

            <div class="bench-col-title" style="margin-top:8px;">5 Suplentes (Banquillo)</div>
            <div class="squads-list squads-list--bench">
              ${squad.benchRomIds.map((rid, idx) => renderSlotItem(rid, 'bench', idx)).join('')}
            </div>
          </div>

          <div class="squads-picker-col">
            <div class="bench-col-title">
              Buscador ROM (${filtered.length} / ${db.players.length} jugadores)
              ${
                this.selectedSlot
                  ? ` · <strong style="color:#facc15">Reemplazando ${this.selectedSlot.kind === 'starter' ? `Titular #${this.selectedSlot.index + 1}` : `Suplente #${this.selectedSlot.index + 1}`}</strong>`
                  : ' · Selecciona primero un hueco a la izquierda'
              }
            </div>
            <div class="picker-filters picker-filters--squad">
              <input
                type="search"
                class="menu-input"
                data-role="player-search-input"
                placeholder="Buscar nombre o mote (Torch, Gazelle, Xene...)"
                value="${escapeHtml(this.searchQuery)}"
              />
              <div class="picker-team-wrap">
                ${activeTeamEmblem}
                <select class="menu-select" data-role="player-team-filter" aria-label="Filtrar por equipo">
                  <option value="ALL" ${this.filterTeamId === 'ALL' ? 'selected' : ''}>Todos los equipos (${db.players.length})</option>
                  ${
                    historiaTeams.length > 0
                      ? `<optgroup label="Historia y Colegios">${historiaTeams.map(renderTeamOption).join('')}</optgroup>`
                      : ''
                  }
                  ${
                    aliusTeams.length > 0
                      ? `<optgroup label="Academia Alius">${aliusTeams.map(renderTeamOption).join('')}</optgroup>`
                      : ''
                  }
                  ${
                    otrosTeams.length > 0
                      ? `<optgroup label="Otros / Fichajes">${otrosTeams.map(renderTeamOption).join('')}</optgroup>`
                      : ''
                  }
                </select>
              </div>
              <select class="menu-select" data-role="player-role-filter" aria-label="Filtrar por posición">
                <option value="ALL" ${this.filterRole === 'ALL' ? 'selected' : ''}>Todas pos.</option>
                <option value="POR" ${this.filterRole === 'POR' ? 'selected' : ''}>POR</option>
                <option value="DEF" ${this.filterRole === 'DEF' ? 'selected' : ''}>DEF</option>
                <option value="MC" ${this.filterRole === 'MC' ? 'selected' : ''}>MC</option>
                <option value="DEL" ${this.filterRole === 'DEL' ? 'selected' : ''}>DEL</option>
              </select>
              <select class="menu-select" data-role="player-elem-filter" aria-label="Filtrar por elemento">
                <option value="ALL" ${this.filterElement === 'ALL' ? 'selected' : ''}>Todos elem.</option>
                <option value="AIRE" ${this.filterElement === 'AIRE' ? 'selected' : ''}>Aire</option>
                <option value="MONTANA" ${this.filterElement === 'MONTANA' ? 'selected' : ''}>Montaña</option>
                <option value="FUEGO" ${this.filterElement === 'FUEGO' ? 'selected' : ''}>Fuego</option>
                <option value="BOSQUE" ${this.filterElement === 'BOSQUE' ? 'selected' : ''}>Bosque</option>
              </select>
            </div>

            <div class="picker-results">
              ${visiblePlayers
                .map((p) => {
                  const disp = formatRomPlayerDisplayName(p);
                  const primaryTeamId = p.teamIds?.[0];
                  const teamText = (p.teamNames ?? []).filter(Boolean).join(' · ') || p.schoolName;
                  const teamEmblem = renderTeamEmblemHtml(primaryTeamId, teamText, 15);
                  const inSquad =
                    squad.starterRomIds.includes(p.romId) || squad.benchRomIds.includes(p.romId);
                  return `
                    <button
                      type="button"
                      class="picker-player-card ${inSquad ? 'is-in-squad' : ''}"
                      data-pick-rom-id="${p.romId}"
                      ${!this.selectedSlot || inSquad ? 'disabled' : ''}
                    >
                      ${renderFaceImg(p.assets.faceId, disp.primary, 48)}
                      <div class="picker-player-info">
                        <div class="squad-slot-top">
                          <span class="bench-role-pill">${p.role}</span>
                          <span class="squad-slot-name">${escapeHtml(disp.primary)}</span>
                          ${disp.subtitle ? `<span class="squad-slot-fullname">(${escapeHtml(disp.subtitle)})</span>` : ''}
                          ${renderElementPillHtml(p.element)}
                          ${teamText ? `<span class="squad-team-pill">${teamEmblem}${escapeHtml(teamText)}</span>` : ''}
                        </div>
                        <div class="squad-slot-sub">
                          Tir ${p.statsMax.tiro} · Fís ${p.statsMax.fisico} · Def ${p.statsMax.defensa} · Rap ${p.statsMax.rapidez} · Cap ${p.statCap}
                        </div>
                      </div>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderHissatsuTab(account: UserAccountProfile, db: RomDatabase): string {
    const squadIdx = this.hissatsuSquadIndex ?? account.selectedSquadIndex;
    const activeSquad = account.squads[squadIdx] ?? account.squads[0];
    const rosterIds = [...activeSquad.starterRomIds, ...activeSquad.benchRomIds];
    if (
      this.selectedHissatsuPlayerRomId === null ||
      !rosterIds.includes(this.selectedHissatsuPlayerRomId)
    ) {
      this.selectedHissatsuPlayerRomId = rosterIds[0] ?? 1;
      this.editingExtraHissatsuSlot = null;
    }

    this.store.sanitizeExtraHissatsuByRole(db.playersByRomId, db.hissatsuByRomId);
    const selectedRomPlayer = db.playersByRomId.get(this.selectedHissatsuPlayerRomId);
    const isGk = selectedRomPlayer?.role === 'POR';
    if (!isGk && this.hissatsuTypeFilter === 'PARADA') {
      this.hissatsuTypeFilter = 'ALL';
    }
    const extraIds = selectedRomPlayer ? this.store.getExtraHissatsu(selectedRomPlayer.romId) : [];
    const expProg = selectedRomPlayer ? this.store.getPlayerExp(selectedRomPlayer.romId) : { exp: 0, bonusLevels: 0 };
    const effectiveLv = Math.min(99, activeSquad.level + expProg.bonusLevels);
    const builtProfile = selectedRomPlayer
      ? buildPlayerProfileFromRom(db, selectedRomPlayer, 'blue', {
          level: effectiveLv,
          unlockAllMoves: activeSquad.unlockAllMoves,
          extraCommandIds: extraIds,
          progressManager: defaultHissatsuProgress,
          trainingBonus: this.store.getPlayerTraining(selectedRomPlayer.romId),
        })
      : null;

    const unlockedSet = new Set(this.store.getUnlockedHissatsuIds());
    const baseCommandSet = new Set(selectedRomPlayer?.learnset.map((l) => l.commandId) ?? []);
    const q = this.hissatsuSearchQuery.trim().toLowerCase();
    const pickerList =
      this.editingExtraHissatsuSlot !== null && selectedRomPlayer
        ? db.hissatsu
            .filter((h) => {
              if (h.element === null) return false;
              if (!isHissatsuTypeAllowedForRole(selectedRomPlayer.role, h.type)) return false;
              if (this.hissatsuTypeFilter !== 'ALL' && h.type !== this.hissatsuTypeFilter) return false;
              if (q && !h.name.toLowerCase().includes(q)) return false;
              return true;
            })
            .sort((a, b) => {
              const aUnl = unlockedSet.has(a.romId) ? 1 : 0;
              const bUnl = unlockedSet.has(b.romId) ? 1 : 0;
              if (aUnl !== bUnl) return bUnl - aUnl;
              return b.basePower - a.basePower;
            })
            .slice(0, 36)
        : [];

    return `
      <div class="hissatsu-tab" data-role="hissatsu-tab">
        <div class="menu-section-header">
          <h2>Supertécnicas y Huecos Extra (Slot ${squadIdx + 1}: ${escapeHtml(activeSquad.name)})</h2>
          <span class="menu-hint">Evolución real por usos (lvup_command.dat) + ${MAX_EXTRA_HISSATSU_SLOTS} huecos extra personalizables por jugador (${HISSATSU_UNLOCK_COST} pts por manual nuevo).</span>
        </div>

        <div class="squads-slot-tabs" style="margin-bottom:4px;">
          ${account.squads
            .map(
              (s, idx) => `
              <button
                type="button"
                class="menu-pill-btn ${squadIdx === idx ? 'is-active' : ''}"
                data-hissatsu-squad="${idx}"
              >
                Slot ${idx + 1}: ${escapeHtml(s.name)}
              </button>
            `,
            )
            .join('')}
        </div>

        ${this.hissatsuFeedback ? `<div class="bench-feedback">${escapeHtml(this.hissatsuFeedback)}</div>` : ''}

        <div class="two-col-panel">
          <div class="player-mini-list">
            ${rosterIds
              .map((rid) => {
                const p = db.playersByRomId.get(rid);
                if (!p) return '';
                const exCount = this.store.getExtraHissatsu(rid).length;
                return `
                  <button
                    type="button"
                    class="squad-slot-row ${rid === this.selectedHissatsuPlayerRomId ? 'is-selected' : ''}"
                    data-hissatsu-player="${rid}"
                  >
                    ${renderFaceImg(p.assets.faceId, p.shortName, 48)}
                    <div class="squad-slot-info">
                      <div class="squad-slot-top">
                        <span class="bench-role-pill">${p.role}</span>
                        <span class="squad-slot-name">${escapeHtml(p.shortName)}</span>
                        ${renderElementPillHtml(p.element)}
                      </div>
                      <div class="squad-slot-sub">Huecos extra: ${exCount}/${MAX_EXTRA_HISSATSU_SLOTS}</div>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="hissatsu-detail-panel">
            ${
              builtProfile && selectedRomPlayer
                ? `
                  <div class="detail-player-head">
                    ${renderFaceImg(builtProfile.faceId ?? 1, builtProfile.name, 64)}
                    <div>
                      <h3>${escapeHtml(builtProfile.name)}</h3>
                      <div class="squad-slot-sub">Nv.${builtProfile.stats.level} · PE ${builtProfile.stats.maxPe} · PT ${builtProfile.stats.maxPt} · ${builtProfile.hissatsu.length} técnicas activas</div>
                    </div>
                  </div>

                  <div class="extra-slots-box">
                    <div class="bench-col-title">Huecos Extra Personalizables (${extraIds.length}/${MAX_EXTRA_HISSATSU_SLOTS})</div>
                    <div class="extra-slots-row">
                      ${Array.from({ length: MAX_EXTRA_HISSATSU_SLOTS }, (_, slotIdx) => {
                        const cid = extraIds[slotIdx];
                        const romTech = cid !== undefined ? db.hissatsuByRomId.get(cid) : undefined;
                        const isEditing = this.editingExtraHissatsuSlot === slotIdx;
                        return `
                          <div class="extra-slot-card ${isEditing ? 'is-selected' : ''}">
                            <div class="extra-slot-meta">Hueco Extra #${slotIdx + 1}</div>
                            <div class="extra-slot-name">${romTech ? escapeHtml(romTech.name) : '<span style="color:#64748b">Vacío</span>'}</div>
                            <div class="extra-slot-actions">
                              <button type="button" class="menu-btn menu-btn--small" data-open-extra-slot="${slotIdx}">
                                ${romTech ? 'Cambiar' : '+ Equipar'}
                              </button>
                              ${
                                romTech
                                  ? `<button type="button" class="menu-btn menu-btn--small" data-clear-extra-slot="${slotIdx}">Quitar</button>`
                                  : ''
                              }
                            </div>
                          </div>
                        `;
                      }).join('')}
                    </div>

                    ${
                      this.editingExtraHissatsuSlot !== null
                        ? `
                          <div class="extra-picker-box" data-role="extra-hissatsu-picker">
                            <div class="picker-filters">
                              <input
                                type="search"
                                class="menu-input"
                                data-role="hissatsu-search-input"
                                placeholder="Buscar técnica (ej. Tornado de fuego, El muro...)"
                                value="${escapeHtml(this.hissatsuSearchQuery)}"
                              />
                              <select class="menu-select" data-role="hissatsu-type-filter">
                                <option value="ALL" ${this.hissatsuTypeFilter === 'ALL' ? 'selected' : ''}>${isGk ? 'Todos tipos (incl. PARADA)' : 'Todos de campo'}</option>
                                <option value="TIRO" ${this.hissatsuTypeFilter === 'TIRO' ? 'selected' : ''}>TIRO</option>
                                <option value="REGATE" ${this.hissatsuTypeFilter === 'REGATE' ? 'selected' : ''}>REGATE</option>
                                <option value="BLOQUEO" ${this.hissatsuTypeFilter === 'BLOQUEO' ? 'selected' : ''}>BLOQUEO</option>
                                ${isGk ? `<option value="PARADA" ${this.hissatsuTypeFilter === 'PARADA' ? 'selected' : ''}>PARADA (POR)</option>` : ''}
                              </select>
                              <button type="button" class="menu-btn menu-btn--small" data-action="CLOSE_EXTRA_PICKER">Cerrar</button>
                            </div>
                            <div class="extra-picker-list">
                              ${pickerList
                                .map((h) => {
                                  const isBase = baseCommandSet.has(h.romId);
                                  const isEquippedExtra = extraIds.includes(h.romId);
                                  const isUnlocked = unlockedSet.has(h.romId);
                                  const flagHtml = h.isLongShot
                                    ? '<span class="tech-flag-badge tech-flag-badge--long">L</span>'
                                    : h.isShotBlock
                                      ? '<span class="tech-flag-badge tech-flag-badge--block">B</span>'
                                      : '';
                                  const btnHtml = isBase
                                    ? '<span class="sprite-ok-tag">De serie</span>'
                                    : isEquippedExtra
                                      ? '<span class="sprite-ok-tag">Equipada</span>'
                                      : isUnlocked
                                        ? `<button type="button" class="menu-btn menu-btn--train" data-equip-extra-cmd="${h.romId}">Equipar</button>`
                                        : `<button type="button" class="menu-btn menu-btn--small" data-unlock-extra-cmd="${h.romId}" ${account.trainingPoints < HISSATSU_UNLOCK_COST ? 'disabled' : ''}>🔓 ${HISSATSU_UNLOCK_COST} pts</button>`;
                                  const moveBadge =
                                    h.type === 'REGATE' ||
                                    h.type === 'BLOQUEO' ||
                                    h.type === 'TIRO' ||
                                    h.type === 'PARADA' ||
                                    h.type === 'TALENTO'
                                      ? renderMoveTypeBadgeHtml(h.type)
                                      : `<span class="bench-role-pill">${h.type}</span>`;
                                  return `
                                    <div class="extra-picker-item">
                                      <div class="hissatsu-progress-top">
                                        ${renderElementPillHtml(h.element ?? 'FUEGO')}
                                        ${moveBadge}
                                        ${flagHtml}
                                        <strong>${escapeHtml(h.name)}</strong>
                                        <span class="squad-slot-sub">Pot ${h.basePower} · ${h.ptCost} PT</span>
                                      </div>
                                      ${btnHtml}
                                    </div>
                                  `;
                                })
                                .join('')}
                            </div>
                          </div>
                        `
                        : ''
                    }
                  </div>

                  <div class="hissatsu-progress-list">
                    ${builtProfile.hissatsu
                      .map((tech) => {
                        const uses = tech.usesCount ?? 0;
                        const pct =
                          tech.nextStageUses && tech.nextStageUses > 0
                            ? Math.min(100, Math.round((uses / tech.nextStageUses) * 100))
                            : 100;
                        const flagHtml = tech.isLongShot
                          ? '<span class="tech-flag-badge tech-flag-badge--long">L</span>'
                          : tech.isShotBlock
                            ? '<span class="tech-flag-badge tech-flag-badge--block">B</span>'
                            : '';
                        const isExtraTag =
                          tech.romId !== undefined && extraIds.includes(tech.romId)
                            ? '<span class="sprite-fallback-tag">EXTRA</span>'
                            : '';
                        const cutsceneTag =
                          tech.animBaseId && tech.animBaseId !== 100750 && tech.animBaseId !== 100890
                            ? '<span class="sprite-ok-tag">🎬 3D</span>'
                            : '';
                        return `
                          <div class="hissatsu-progress-card">
                            <div class="hissatsu-progress-top">
                              ${renderElementPillHtml(tech.element)}
                              ${renderMoveTypeBadgeHtml(tech.type)}
                              ${flagHtml}
                              <strong>${escapeHtml(tech.name)}</strong>
                              ${isExtraTag}
                              ${cutsceneTag}
                              <span class="duel-tech-cost">${tech.ptCost} PT</span>
                            </div>
                            <div class="hissatsu-progress-meta">
                              <span>Potencia efectiva: <strong>${getEffectiveHissatsuPower(tech)}</strong>${
                                (tech.evolutionBonus ?? 0) > 0
                                  ? ` (base ${tech.basePower} + ${tech.evolutionBonus})`
                                  : ''
                              }</span>
                              <span>${
                                tech.nextStageUses && tech.nextStageLabel
                                  ? `Usos: ${uses} / ${tech.nextStageUses} → ${escapeHtml(tech.nextStageLabel)}`
                                  : `★ MAX (${uses} usos)`
                              }</span>
                            </div>
                            <div class="hud-bar-track">
                              <div class="hud-bar-fill hud-bar-fill--pt" style="width:${pct}%"></div>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                `
                : '<div class="menu-loading">Selecciona un jugador</div>'
            }
          </div>
        </div>
      </div>
    `;
  }

  private renderTrainingTab(account: UserAccountProfile, db: RomDatabase): string {
    const squadIdx = this.trainingSquadIndex ?? account.selectedSquadIndex;
    const activeSquad = account.squads[squadIdx] ?? account.squads[0];
    const rosterIds = [...activeSquad.starterRomIds, ...activeSquad.benchRomIds];
    if (
      this.selectedTrainingPlayerRomId === null ||
      !rosterIds.includes(this.selectedTrainingPlayerRomId)
    ) {
      this.selectedTrainingPlayerRomId = rosterIds[0] ?? 1;
      this.pendingTradeoffStat = null;
    }

    const romPlayer = db.playersByRomId.get(this.selectedTrainingPlayerRomId);
    const alloc = romPlayer ? this.store.getPlayerTraining(romPlayer.romId) : null;
    const spentNet = alloc ? sumTrainingAlloc(alloc) : 0;
    const freedomLeft = romPlayer ? Math.max(0, romPlayer.freedom - spentNet) : 0;
    const expProg = romPlayer ? this.store.getPlayerExp(romPlayer.romId) : { exp: 0, bonusLevels: 0 };
    const effectiveLevel = Math.min(99, activeSquad.level + expProg.bonusLevels);
    const baseStats = romPlayer
      ? computePlayerStatsAtLevel(romPlayer, effectiveLevel, db.growthCurves)
      : null;
    const keyStats = romPlayer ? new Set(ROLE_KEY_STATS[romPlayer.role]) : new Set<TrainableStatKey>();
    const hasAnyAlloc = alloc ? TRAINABLE_STAT_KEYS.some((k) => alloc[k] !== 0) : false;

    const tradeoffBanner =
      romPlayer && this.pendingTradeoffStat
        ? (() => {
            const up = this.pendingTradeoffStat;
            const fixedPair = STAT_TRADEOFF_PAIR[up];
            const down =
              fixedPair ??
              (this.pendingTradeoffDownStat && this.pendingTradeoffDownStat !== up
                ? this.pendingTradeoffDownStat
                : getDefaultTradeoffPair(up, romPlayer.role));
            const customDownPicker =
              fixedPair === null
                ? `
                  <label class="squad-slot-sub" style="display:inline-flex;align-items:center;gap:6px;margin-top:4px;">
                    Reducir -1 en:
                    <select class="menu-select" data-role="tradeoff-down-select">
                      ${TRAINABLE_STAT_KEYS.filter((k) => k !== up)
                        .map(
                          (k) =>
                            `<option value="${k}" ${k === down ? 'selected' : ''}>${TRAINABLE_STAT_LABELS[k]}</option>`,
                        )
                        .join('')}
                    </select>
                  </label>
                `
                : '';
            return `
              <div class="tradeoff-confirm-box" data-role="tradeoff-confirm">
                <div>
                  <strong>⚠️ Tope statCap (${romPlayer.statCap}) — Compensación simétrica</strong><br />
                  <span>Subir <strong>${TRAINABLE_STAT_LABELS[up]} +1</strong> reducirá <strong>${TRAINABLE_STAT_LABELS[down]} -1</strong> (coste: 1 pt · reversible al reembolsar).</span>
                  ${customDownPicker}
                </div>
                <div class="tradeoff-confirm-actions">
                  <button type="button" class="menu-btn menu-btn--train" data-confirm-tradeoff="${up}">
                    Confirmar (${TRAINABLE_STAT_LABELS[up]} +1 / ${TRAINABLE_STAT_LABELS[down]} -1)
                  </button>
                  <button type="button" class="menu-btn menu-btn--small" data-action="CANCEL_TRADEOFF">
                    Cancelar
                  </button>
                </div>
              </div>
            `;
          })()
        : '';

    return `
      <div class="training-tab" data-role="training-tab">
        <div class="menu-section-header">
          <h2>Entrenamiento — Slot ${squadIdx + 1}: ${escapeHtml(activeSquad.name)} (<span style="color:#facc15">${account.trainingPoints} pts</span>)</h2>
          <span class="menu-hint">★ indica las estadísticas clave para la posición. Al agotar la libertad puedes aplicar compensación (+1 / -1 pareja).</span>
        </div>

        <div class="squads-slot-tabs" style="margin-bottom:4px;" data-role="training-squad-selector">
          ${account.squads
            .map(
              (s, idx) => `
              <button
                type="button"
                class="menu-pill-btn ${squadIdx === idx ? 'is-active' : ''}"
                data-training-squad="${idx}"
              >
                Slot ${idx + 1}: ${escapeHtml(s.name)}
              </button>
            `,
            )
            .join('')}
        </div>

        ${this.trainingFeedback ? `<div class="bench-feedback">${escapeHtml(this.trainingFeedback)}</div>` : ''}
        ${tradeoffBanner}

        <div class="two-col-panel">
          <div class="player-mini-list">
            ${rosterIds
              .map((rid) => {
                const p = db.playersByRomId.get(rid);
                if (!p) return '';
                const pSpent = sumTrainingAlloc(this.store.getPlayerTraining(rid));
                const pFree = Math.max(0, p.freedom - pSpent);
                const pExp = this.store.getPlayerExp(rid);
                const pLv = Math.min(99, activeSquad.level + pExp.bonusLevels);
                return `
                  <button
                    type="button"
                    class="squad-slot-row ${rid === this.selectedTrainingPlayerRomId ? 'is-selected' : ''}"
                    data-train-player="${rid}"
                  >
                    ${renderFaceImg(p.assets.faceId, p.shortName, 48)}
                    <div class="squad-slot-info">
                      <div class="squad-slot-top">
                        <span class="bench-role-pill">${p.role}</span>
                        <span class="squad-slot-name">${escapeHtml(p.shortName)}</span>
                        <span class="hud-level-pill">Nv.${pLv}</span>
                      </div>
                      <div class="squad-slot-sub">Gastado: ${pSpent}/${p.freedom} · Libre: ${pFree}</div>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="training-detail-panel">
            ${
              romPlayer && alloc && baseStats
                ? `
                  <div class="detail-player-head detail-player-head--spread">
                    <div class="detail-player-head">
                      ${renderFaceImg(romPlayer.assets.faceId, romPlayer.name, 64)}
                      <div>
                        <h3>${escapeHtml(romPlayer.name)} <span class="bench-role-pill">${romPlayer.role}</span> <span class="hud-level-pill">Nv.${effectiveLevel}</span></h3>
                        <div class="squad-slot-sub">
                          Gastado: <strong>${spentNet}/${romPlayer.freedom}</strong> · Libre: <strong style="color:#facc15">${freedomLeft}</strong> · statCap: ${romPlayer.statCap}
                        </div>
                        <div class="squad-slot-sub">
                          ${
                            effectiveLevel < 99
                              ? `Progreso partido EXP: ${expProg.exp}/${EXP_PER_LEVEL} (+${expProg.bonusLevels} niveles ganados)`
                              : '★ Nivel máximo (Nv.99)'
                          }
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      class="menu-btn menu-btn--small"
                      data-action="RESET_TRAINING"
                      ${hasAnyAlloc ? '' : 'disabled'}
                    >
                      Reembolsar
                    </button>
                  </div>

                  <div class="training-stats-grid">
                    ${TRAINABLE_STAT_KEYS.map((statKey) => {
                      const baseVal = baseStats[statKey];
                      const bonusVal = alloc[statKey];
                      const isKey = keyStats.has(statKey);
                      const fixedPair = STAT_TRADEOFF_PAIR[statKey];
                      const pairLabel = fixedPair ? TRAINABLE_STAT_LABELS[fixedPair].slice(0, 3) : 'Elegir';
                      const canFreeTrain = account.trainingPoints >= 1 && freedomLeft >= 1;
                      const canTradeoff = account.trainingPoints >= 1 && freedomLeft === 0;
                      const bonusHtml =
                        bonusVal > 0
                          ? `<span class="training-bonus-pill">+${bonusVal}</span>`
                          : bonusVal < 0
                            ? `<span class="training-penalty-pill">${bonusVal}</span>`
                            : '';
                      const actionBtnHtml = canFreeTrain
                        ? `<button type="button" class="menu-btn menu-btn--train" data-train-stat="${statKey}">+1 (1 pt)</button>`
                        : canTradeoff
                          ? `<button type="button" class="menu-btn menu-btn--tradeoff" data-tradeoff-stat="${statKey}" title="${
                              fixedPair
                                ? `Compensa con ${TRAINABLE_STAT_LABELS[fixedPair]} -1`
                                : 'Elige qué stat reducir -1 para subir Valor'
                            }">⇄ +1 / -1 ${pairLabel}</button>`
                          : `<button type="button" class="menu-btn menu-btn--train" data-train-stat="${statKey}" disabled>+1 (1 pt)</button>`;

                      return `
                        <div class="training-stat-row ${isKey ? 'is-key-stat' : ''}">
                          <div class="training-stat-info">
                            <span class="training-stat-label">
                              ${isKey ? '<span class="key-stat-star" title="Estadística clave para esta posición">★</span> ' : ''}${TRAINABLE_STAT_LABELS[statKey]}
                            </span>
                            <span class="training-stat-desc">${escapeHtml(TRAINABLE_STAT_DESCRIPTIONS[statKey])}</span>
                          </div>
                          <span class="training-stat-val">
                            <strong>${Math.max(1, baseVal + bonusVal)}</strong>
                            ${bonusHtml}
                          </span>
                          ${actionBtnHtml}
                        </div>
                      `;
                    }).join('')}
                  </div>
                `
                : '<div class="menu-loading">Selecciona un jugador</div>'
            }
          </div>
        </div>
      </div>
    `;
  }

  private bindMainMenuEvents(account: UserAccountProfile): void {
    const muteBtn = this.root.querySelector<HTMLButtonElement>('[data-action="AUDIO_TOGGLE_MUTE"]');
    const volSlider = this.root.querySelector<HTMLInputElement>('[data-role="audio-vol-slider"]');
    muteBtn?.addEventListener('click', () => {
      audioManager.toggleMute();
      const muted = audioManager.isMuted();
      muteBtn.textContent = muted ? '🔇' : '🔊';
      if (!muted) {
        audioManager.playSfx('ui_nav', 0.8);
      }
    });
    volSlider?.addEventListener('input', () => {
      const v = Number(volSlider.value) / 100;
      audioManager.setVolume(v);
      if (muteBtn) {
        muteBtn.textContent = audioManager.isMuted() ? '🔇' : '🔊';
      }
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-menu-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.menuTab as MenuTab | undefined;
        if (next) {
          audioManager.playSfx('ui_nav');
          this.activeTab = next;
          this.squadFeedback = '';
          this.trainingFeedback = '';
          this.render();
        }
      });
    });

    this.root.querySelector<HTMLButtonElement>('[data-action="OPEN_AFFINITIES"]')?.addEventListener('click', () => {
      openAffinitiesModal();
    });

    this.root.querySelector<HTMLButtonElement>('[data-action="LOGOUT"]')?.addEventListener('click', () => {
      audioManager.playSfx('ui_cancel');
      this.store.logout();
      this.render();
    });

    // Pestaña Jugar
    this.root.querySelectorAll<HTMLButtonElement>('[data-play-squad]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.playSquad);
        if (Number.isInteger(idx)) {
          audioManager.playSfx('ui_nav');
          this.store.setSelectedSquadIndex(idx);
          this.render();
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-rival-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.rivalPreset as PvpPresetId | undefined;
        if (preset) {
          audioManager.playSfx('ui_nav');
          this.rivalPresetId = preset;
          this.render();
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-match-duration]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.matchDuration as MatchDurationMode | undefined;
        if (mode === 'short' || mode === 'normal') {
          audioManager.playSfx('ui_nav');
          this.matchDurationMode = mode;
          saveMatchDurationMode(mode);
          this.render();
        }
      });
    });

    this.root
      .querySelector<HTMLButtonElement>('[data-action="LAUNCH_MATCH"]')
      ?.addEventListener('click', () => {
        audioManager.playSfx('ui_confirm');
        this.onLaunchMatch({
          squadIndex: account.selectedSquadIndex,
          rivalPresetId: this.rivalPresetId,
        });
      });

    // Pestaña Equipo (4 plantillas)
    this.root.querySelectorAll<HTMLButtonElement>('[data-select-edit-squad]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.selectEditSquad);
        if (Number.isInteger(idx)) {
          this.editingSquadIndex = idx;
          this.selectedSlot = null;
          this.squadFeedback = '';
          this.render();
        }
      });
    });

    this.root
      .querySelector<HTMLInputElement>('[data-role="squad-name-input"]')
      ?.addEventListener('change', (ev) => {
        const val = (ev.target as HTMLInputElement).value.trim();
        if (val) {
          this.store.updateSquad(this.editingSquadIndex, { name: val });
          this.render();
        }
      });

    this.root
      .querySelector<HTMLSelectElement>('[data-role="squad-formation-select"]')
      ?.addEventListener('change', (ev) => {
        const fid = Number((ev.target as HTMLSelectElement).value);
        if (Number.isInteger(fid)) {
          this.store.updateSquad(this.editingSquadIndex, { formationRomId: fid });
          this.squadFeedback = 'Formación actualizada.';
          this.render();
        }
      });

    this.root
      .querySelector<HTMLSelectElement>('[data-role="squad-level-select"]')
      ?.addEventListener('change', (ev) => {
        const lv = Number((ev.target as HTMLSelectElement).value);
        if (lv === 50 || lv === 99) {
          this.store.updateSquad(this.editingSquadIndex, {
            level: lv,
            unlockAllMoves: lv === 99,
          });
          this.render();
        }
      });

    this.root.querySelectorAll<HTMLButtonElement>('[data-edit-kind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.editKind as 'starter' | 'bench';
        const index = Number(btn.dataset.editIdx);
        if (Number.isInteger(index)) {
          this.selectedSlot = { kind, index };
          this.render();
        }
      });
    });

    const searchInput = this.root.querySelector<HTMLInputElement>('[data-role="player-search-input"]');
    searchInput?.addEventListener('input', (ev) => {
      this.searchQuery = (ev.target as HTMLInputElement).value;
      const caret = (ev.target as HTMLInputElement).selectionStart;
      this.render();
      const refreshed = this.root.querySelector<HTMLInputElement>('[data-role="player-search-input"]');
      if (refreshed) {
        refreshed.focus();
        if (caret !== null) {
          refreshed.setSelectionRange(caret, caret);
        }
      }
    });

    this.root
      .querySelector<HTMLSelectElement>('[data-role="player-team-filter"]')
      ?.addEventListener('change', (ev) => {
        const raw = (ev.target as HTMLSelectElement).value;
        this.filterTeamId = raw === 'ALL' ? 'ALL' : Number(raw);
        this.render();
      });

    this.root
      .querySelector<HTMLSelectElement>('[data-role="player-role-filter"]')
      ?.addEventListener('change', (ev) => {
        this.filterRole = (ev.target as HTMLSelectElement).value as 'ALL' | PlayerRole;
        this.render();
      });

    this.root
      .querySelector<HTMLSelectElement>('[data-role="player-elem-filter"]')
      ?.addEventListener('change', (ev) => {
        this.filterElement = (ev.target as HTMLSelectElement).value as 'ALL' | Element;
        this.render();
      });

    this.root.querySelectorAll<HTMLButtonElement>('[data-pick-rom-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.selectedSlot) return;
        const romId = Number(btn.dataset.pickRomId);
        const res = this.store.setSquadPlayerSlot(
          this.editingSquadIndex,
          this.selectedSlot.kind,
          this.selectedSlot.index,
          romId,
        );
        if (!res.ok) {
          this.squadFeedback = res.error ?? 'No se pudo asignar el jugador.';
        } else {
          const picked = this.db?.playersByRomId.get(romId);
          const pickedDisp = picked ? formatRomPlayerDisplayName(picked) : null;
          const pickedLabel = pickedDisp
            ? pickedDisp.subtitle
              ? `${pickedDisp.primary} (${pickedDisp.subtitle})`
              : pickedDisp.primary
            : `#${romId}`;
          this.squadFeedback = `✅ ${pickedLabel} añadido a la plantilla.`;
          this.selectedSlot = null;
        }
        this.render();
      });
    });

    // Pestaña Supertécnicas
    this.root.querySelectorAll<HTMLButtonElement>('[data-hissatsu-squad]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.hissatsuSquad);
        if (Number.isInteger(idx)) {
          this.hissatsuSquadIndex = idx;
          this.selectedHissatsuPlayerRomId = null;
          this.editingExtraHissatsuSlot = null;
          this.hissatsuFeedback = '';
          this.render();
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-hissatsu-player]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = Number(btn.dataset.hissatsuPlayer);
        if (Number.isInteger(rid)) {
          this.selectedHissatsuPlayerRomId = rid;
          this.editingExtraHissatsuSlot = null;
          this.hissatsuFeedback = '';
          this.render();
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-open-extra-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slotIdx = Number(btn.dataset.openExtraSlot);
        if (Number.isInteger(slotIdx)) {
          this.editingExtraHissatsuSlot = slotIdx;
          this.hissatsuFeedback = '';
          this.render();
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-clear-extra-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.db || this.selectedHissatsuPlayerRomId === null) return;
        const romPlayer = this.db.playersByRomId.get(this.selectedHissatsuPlayerRomId);
        const slotIdx = Number(btn.dataset.clearExtraSlot);
        if (!romPlayer || !Number.isInteger(slotIdx)) return;
        this.store.equipExtraHissatsu(romPlayer, slotIdx, null);
        this.hissatsuFeedback = `Hueco Extra #${slotIdx + 1} vaciado.`;
        this.render();
      });
    });

    this.root
      .querySelector<HTMLButtonElement>('[data-action="CLOSE_EXTRA_PICKER"]')
      ?.addEventListener('click', () => {
        this.editingExtraHissatsuSlot = null;
        this.render();
      });

    const hSearch = this.root.querySelector<HTMLInputElement>('[data-role="hissatsu-search-input"]');
    hSearch?.addEventListener('input', (ev) => {
      this.hissatsuSearchQuery = (ev.target as HTMLInputElement).value;
      const caret = (ev.target as HTMLInputElement).selectionStart;
      this.render();
      const refreshed = this.root.querySelector<HTMLInputElement>('[data-role="hissatsu-search-input"]');
      if (refreshed) {
        refreshed.focus();
        if (caret !== null) refreshed.setSelectionRange(caret, caret);
      }
    });

    this.root
      .querySelector<HTMLSelectElement>('[data-role="hissatsu-type-filter"]')
      ?.addEventListener('change', (ev) => {
        this.hissatsuTypeFilter = (ev.target as HTMLSelectElement).value as 'ALL' | HissatsuType;
        this.render();
      });

    this.root.querySelectorAll<HTMLButtonElement>('[data-unlock-extra-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.db || this.selectedHissatsuPlayerRomId === null || this.editingExtraHissatsuSlot === null) return;
        const cmdId = Number(btn.dataset.unlockExtraCmd);
        const romPlayer = this.db.playersByRomId.get(this.selectedHissatsuPlayerRomId);
        if (!romPlayer || !Number.isInteger(cmdId)) return;
        const romTech = this.db.hissatsuByRomId.get(cmdId);
        if (romTech && !isHissatsuTypeAllowedForRole(romPlayer.role, romTech.type)) {
          this.hissatsuFeedback = 'Las técnicas de PARADA son exclusivas de porteros (POR).';
          this.render();
          return;
        }
        const unl = this.store.unlockHissatsu(cmdId, HISSATSU_UNLOCK_COST);
        if (!unl.ok) {
          this.hissatsuFeedback = unl.error ?? 'No se pudo desbloquear.';
        } else {
          const eq = this.store.equipExtraHissatsu(romPlayer, this.editingExtraHissatsuSlot, cmdId, romTech?.type);
          const tName = romTech?.name ?? `#${cmdId}`;
          this.hissatsuFeedback = eq.ok
            ? `🔓 ${tName} desbloqueada y equipada en ${romPlayer.shortName}.`
            : (eq.error ?? 'Desbloqueada.');
          if (eq.ok) this.editingExtraHissatsuSlot = null;
        }
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-equip-extra-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.db || this.selectedHissatsuPlayerRomId === null || this.editingExtraHissatsuSlot === null) return;
        const cmdId = Number(btn.dataset.equipExtraCmd);
        const romPlayer = this.db.playersByRomId.get(this.selectedHissatsuPlayerRomId);
        if (!romPlayer || !Number.isInteger(cmdId)) return;
        const romTech = this.db.hissatsuByRomId.get(cmdId);
        const eq = this.store.equipExtraHissatsu(romPlayer, this.editingExtraHissatsuSlot, cmdId, romTech?.type);
        const tName = romTech?.name ?? `#${cmdId}`;
        this.hissatsuFeedback = eq.ok
          ? `✅ ${tName} equipada en hueco extra de ${romPlayer.shortName}.`
          : (eq.error ?? 'No se pudo equipar.');
        if (eq.ok) this.editingExtraHissatsuSlot = null;
        this.render();
      });
    });

    // Pestaña Entrenamiento
    this.root.querySelectorAll<HTMLButtonElement>('[data-training-squad]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.trainingSquad);
        if (Number.isInteger(idx)) {
          this.trainingSquadIndex = idx;
          this.selectedTrainingPlayerRomId = null;
          this.pendingTradeoffStat = null;
          this.trainingFeedback = '';
          this.render();
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-train-player]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = Number(btn.dataset.trainPlayer);
        if (Number.isInteger(rid)) {
          this.selectedTrainingPlayerRomId = rid;
          this.pendingTradeoffStat = null;
          this.trainingFeedback = '';
          this.render();
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-train-stat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.db || this.selectedTrainingPlayerRomId === null) return;
        const romPlayer = this.db.playersByRomId.get(this.selectedTrainingPlayerRomId);
        const stat = btn.dataset.trainStat as TrainableStatKey | undefined;
        if (!romPlayer || !stat) return;
        const res = this.store.trainPlayerStat(romPlayer, stat, 1, false);
        this.pendingTradeoffStat = null;
        this.trainingFeedback = res.ok
          ? `✅ +1 ${TRAINABLE_STAT_LABELS[stat]} entrenado en ${romPlayer.shortName}.`
          : (res.error ?? 'No se pudo entrenar.');
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-tradeoff-stat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const stat = btn.dataset.tradeoffStat as TrainableStatKey | undefined;
        if (!stat) return;
        this.pendingTradeoffStat = stat;
        const romPlayer =
          this.db && this.selectedTrainingPlayerRomId !== null
            ? this.db.playersByRomId.get(this.selectedTrainingPlayerRomId)
            : undefined;
        this.pendingTradeoffDownStat =
          STAT_TRADEOFF_PAIR[stat] ?? getDefaultTradeoffPair(stat, romPlayer?.role ?? 'MC');
        this.trainingFeedback = '';
        this.render();
      });
    });

    this.root
      .querySelector<HTMLSelectElement>('[data-role="tradeoff-down-select"]')
      ?.addEventListener('change', (ev) => {
        this.pendingTradeoffDownStat = (ev.target as HTMLSelectElement).value as TrainableStatKey;
        this.render();
      });

    this.root.querySelectorAll<HTMLButtonElement>('[data-confirm-tradeoff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.db || this.selectedTrainingPlayerRomId === null) return;
        const romPlayer = this.db.playersByRomId.get(this.selectedTrainingPlayerRomId);
        const stat = btn.dataset.confirmTradeoff as TrainableStatKey | undefined;
        if (!romPlayer || !stat) return;
        const chosenDown =
          STAT_TRADEOFF_PAIR[stat] ??
          this.pendingTradeoffDownStat ??
          getDefaultTradeoffPair(stat, romPlayer.role);
        const res = this.store.trainPlayerStat(romPlayer, stat, 1, true, chosenDown);
        this.pendingTradeoffStat = null;
        this.pendingTradeoffDownStat = null;
        const tradedStat = res.tradedWith ?? chosenDown;
        this.trainingFeedback = res.ok
          ? `⇄ Compensación aplicada: ${TRAINABLE_STAT_LABELS[stat]} +1 / ${TRAINABLE_STAT_LABELS[tradedStat]} -1 en ${romPlayer.shortName}.`
          : (res.error ?? 'No se pudo aplicar compensación.');
        this.render();
      });
    });

    this.root
      .querySelector<HTMLButtonElement>('[data-action="CANCEL_TRADEOFF"]')
      ?.addEventListener('click', () => {
        this.pendingTradeoffStat = null;
        this.render();
      });

    this.root
      .querySelector<HTMLButtonElement>('[data-action="RESET_TRAINING"]')
      ?.addEventListener('click', () => {
        if (this.selectedTrainingPlayerRomId === null) return;
        const refunded = this.store.resetPlayerTraining(this.selectedTrainingPlayerRomId);
        this.pendingTradeoffStat = null;
        this.trainingFeedback = `↩️ Reembolsados +${refunded} pts de entrenamiento.`;
        this.render();
      });
  }
}
