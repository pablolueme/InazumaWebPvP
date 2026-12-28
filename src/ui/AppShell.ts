import {
  TRAINABLE_STAT_KEYS,
  TRAINABLE_STAT_LABELS,
  sumTrainingAlloc,
} from '../core/accountStore';
import type { AccountStore, TrainableStatKey, UserAccountProfile } from '../core/accountStore';
import { getEffectiveHissatsuPower } from '../core/duelEngine';
import type { Element, PlayerRole } from '../core/duelEngine';
import { defaultHissatsuProgress } from '../core/hissatsuProgress';
import {
  buildPlayerProfileFromRom,
  computePlayerStatsAtLevel,
  getPlayerFaceUrl,
} from '../data/romDatabase';
import type {
  PvpPresetId,
  RomDatabase,
  RomPlayer,
  RomSpriteManifest,
} from '../data/romDatabase';

type MenuTab = 'play' | 'squads' | 'hissatsu' | 'training';

const ELEMENT_META: Record<Element, { label: string; cssClass: string }> = {
  AIRE: { label: 'Aire', cssClass: 'el--aire' },
  BOSQUE: { label: 'Bosque', cssClass: 'el--bosque' },
  FUEGO: { label: 'Fuego', cssClass: 'el--fuego' },
  MONTANA: { label: 'Montaña', cssClass: 'el--montana' },
};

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
  private loginError = '';

  // Estado del editor de 4 plantillas
  private editingSquadIndex = 0;
  private selectedSlot: { kind: 'starter' | 'bench'; index: number } | null = null;
  private searchQuery = '';
  private filterRole: 'ALL' | PlayerRole = 'ALL';
  private filterElement: 'ALL' | Element = 'ALL';
  private squadFeedback = '';

  // Estado de pestañas Supertécnicas y Entrenamiento
  private selectedHissatsuPlayerRomId: number | null = null;
  private selectedTrainingPlayerRomId: number | null = null;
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
      const elMeta = ELEMENT_META[pl.element];
      const spriteOk = hasSprite(pl.romId);
      const roleLabel = slotRole ?? pl.role;

      return `
        <button
          type="button"
          class="squad-slot-row ${isSel ? 'is-selected' : ''}"
          data-edit-kind="${kind}"
          data-edit-idx="${index}"
        >
          ${renderFaceImg(pl.assets.faceId, pl.shortName, 48)}
          <div class="squad-slot-info">
            <div class="squad-slot-top">
              <span class="bench-role-pill">${roleLabel}</span>
              <span class="squad-slot-name">${escapeHtml(pl.name)}</span>
              <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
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

    // Filtrar los 1 739 jugadores de players.json
    const q = this.searchQuery.trim().toLowerCase();
    const filtered = db.players.filter((p) => {
      if (this.filterRole !== 'ALL' && p.role !== this.filterRole) {
        return false;
      }
      if (this.filterElement !== 'ALL' && p.element !== this.filterElement) {
        return false;
      }
      if (q && !p.name.toLowerCase().includes(q) && !p.shortName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    const visiblePlayers = filtered.slice(0, 48);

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
            <div class="picker-filters">
              <input
                type="search"
                class="menu-input"
                data-role="player-search-input"
                placeholder="Buscar jugador por nombre..."
                value="${escapeHtml(this.searchQuery)}"
              />
              <select class="menu-select" data-role="player-role-filter">
                <option value="ALL" ${this.filterRole === 'ALL' ? 'selected' : ''}>Todas pos.</option>
                <option value="POR" ${this.filterRole === 'POR' ? 'selected' : ''}>POR</option>
                <option value="DEF" ${this.filterRole === 'DEF' ? 'selected' : ''}>DEF</option>
                <option value="MC" ${this.filterRole === 'MC' ? 'selected' : ''}>MC</option>
                <option value="DEL" ${this.filterRole === 'DEL' ? 'selected' : ''}>DEL</option>
              </select>
              <select class="menu-select" data-role="player-elem-filter">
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
                  const elMeta = ELEMENT_META[p.element];
                  const inSquad =
                    squad.starterRomIds.includes(p.romId) || squad.benchRomIds.includes(p.romId);
                  return `
                    <button
                      type="button"
                      class="picker-player-card ${inSquad ? 'is-in-squad' : ''}"
                      data-pick-rom-id="${p.romId}"
                      ${!this.selectedSlot || inSquad ? 'disabled' : ''}
                    >
                      ${renderFaceImg(p.assets.faceId, p.shortName, 48)}
                      <div class="picker-player-info">
                        <div class="squad-slot-top">
                          <span class="bench-role-pill">${p.role}</span>
                          <span class="squad-slot-name">${escapeHtml(p.name)}</span>
                          <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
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
    const activeSquad = account.squads[account.selectedSquadIndex] ?? account.squads[0];
    const rosterIds = [...activeSquad.starterRomIds, ...activeSquad.benchRomIds];
    if (
      this.selectedHissatsuPlayerRomId === null ||
      !rosterIds.includes(this.selectedHissatsuPlayerRomId)
    ) {
      this.selectedHissatsuPlayerRomId = rosterIds[0] ?? 1;
    }

    const selectedRomPlayer = db.playersByRomId.get(this.selectedHissatsuPlayerRomId);
    const builtProfile = selectedRomPlayer
      ? buildPlayerProfileFromRom(db, selectedRomPlayer, 'blue', {
          level: activeSquad.level,
          unlockAllMoves: activeSquad.unlockAllMoves,
          progressManager: defaultHissatsuProgress,
          trainingBonus: this.store.getPlayerTraining(selectedRomPlayer.romId),
        })
      : null;

    return `
      <div class="hissatsu-tab" data-role="hissatsu-tab">
        <div class="menu-section-header">
          <h2>Progreso real de Supertécnicas (${escapeHtml(activeSquad.name)})</h2>
          <span class="menu-hint">Las técnicas suben automáticamente al alcanzar sus usos exactos de lvup_command.dat.</span>
        </div>

        <div class="two-col-panel">
          <div class="player-mini-list">
            ${rosterIds
              .map((rid) => {
                const p = db.playersByRomId.get(rid);
                if (!p) return '';
                const elMeta = ELEMENT_META[p.element];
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
                        <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
                      </div>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="hissatsu-detail-panel">
            ${
              builtProfile
                ? `
                  <div class="detail-player-head">
                    ${renderFaceImg(builtProfile.faceId ?? 1, builtProfile.name, 64)}
                    <div>
                      <h3>${escapeHtml(builtProfile.name)}</h3>
                      <div class="squad-slot-sub">Nv.${builtProfile.stats.level} · PE ${builtProfile.stats.maxPe} · PT ${builtProfile.stats.maxPt}</div>
                    </div>
                  </div>
                  <div class="hissatsu-progress-list">
                    ${builtProfile.hissatsu
                      .map((tech) => {
                        const elMeta = ELEMENT_META[tech.element];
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
                        return `
                          <div class="hissatsu-progress-card">
                            <div class="hissatsu-progress-top">
                              <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
                              ${flagHtml}
                              <strong>${escapeHtml(tech.name)}</strong>
                              <span class="bench-role-pill">${tech.type}</span>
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
    const activeSquad = account.squads[account.selectedSquadIndex] ?? account.squads[0];
    const rosterIds = [...activeSquad.starterRomIds, ...activeSquad.benchRomIds];
    if (
      this.selectedTrainingPlayerRomId === null ||
      !rosterIds.includes(this.selectedTrainingPlayerRomId)
    ) {
      this.selectedTrainingPlayerRomId = rosterIds[0] ?? 1;
    }

    const romPlayer = db.playersByRomId.get(this.selectedTrainingPlayerRomId);
    const alloc = romPlayer ? this.store.getPlayerTraining(romPlayer.romId) : null;
    const spent = alloc ? sumTrainingAlloc(alloc) : 0;
    const freedomLeft = romPlayer ? Math.max(0, romPlayer.freedom - spent) : 0;
    const baseStats = romPlayer
      ? computePlayerStatsAtLevel(romPlayer, activeSquad.level, db.growthCurves)
      : null;

    return `
      <div class="training-tab" data-role="training-tab">
        <div class="menu-section-header">
          <h2>Entrenamiento de Jugadores (Puntos disponibles: <span style="color:#facc15">${account.trainingPoints} pts</span>)</h2>
          <span class="menu-hint">Gana puntos jugando contra la IA (+30 Victoria · +18 Empate · +12 Derrota). Respeta freedom y statCap de IE2.</span>
        </div>

        ${this.trainingFeedback ? `<div class="bench-feedback">${escapeHtml(this.trainingFeedback)}</div>` : ''}

        <div class="two-col-panel">
          <div class="player-mini-list">
            ${rosterIds
              .map((rid) => {
                const p = db.playersByRomId.get(rid);
                if (!p) return '';
                const pSpent = sumTrainingAlloc(this.store.getPlayerTraining(rid));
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
                      </div>
                      <div class="squad-slot-sub">Libertad: ${pSpent}/${p.freedom}</div>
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
                        <h3>${escapeHtml(romPlayer.name)}</h3>
                        <div class="squad-slot-sub">
                          Libertad restante: <strong style="color:#facc15">${freedomLeft}</strong> / ${romPlayer.freedom} · Tope total (statCap): ${romPlayer.statCap}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      class="menu-btn menu-btn--small"
                      data-action="RESET_TRAINING"
                      ${spent === 0 ? 'disabled' : ''}
                    >
                      Reembolsar (+${spent} pts)
                    </button>
                  </div>

                  <div class="training-stats-grid">
                    ${TRAINABLE_STAT_KEYS.map((statKey) => {
                      const baseVal = baseStats[statKey];
                      const bonusVal = alloc[statKey];
                      const canTrain = account.trainingPoints >= 1 && freedomLeft >= 1;
                      return `
                        <div class="training-stat-row">
                          <span class="training-stat-label">${TRAINABLE_STAT_LABELS[statKey]}</span>
                          <span class="training-stat-val">
                            <strong>${baseVal + bonusVal}</strong>
                            ${bonusVal > 0 ? `<span class="training-bonus-pill">+${bonusVal}</span>` : ''}
                          </span>
                          <button
                            type="button"
                            class="menu-btn menu-btn--train"
                            data-train-stat="${statKey}"
                            ${canTrain ? '' : 'disabled'}
                          >
                            +1 (1 pt)
                          </button>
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
    this.root.querySelectorAll<HTMLButtonElement>('[data-menu-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.menuTab as MenuTab | undefined;
        if (next) {
          this.activeTab = next;
          this.squadFeedback = '';
          this.trainingFeedback = '';
          this.render();
        }
      });
    });

    this.root.querySelector<HTMLButtonElement>('[data-action="LOGOUT"]')?.addEventListener('click', () => {
      this.store.logout();
      this.render();
    });

    // Pestaña Jugar
    this.root.querySelectorAll<HTMLButtonElement>('[data-play-squad]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.playSquad);
        if (Number.isInteger(idx)) {
          this.store.setSelectedSquadIndex(idx);
          this.render();
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-rival-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.rivalPreset as PvpPresetId | undefined;
        if (preset) {
          this.rivalPresetId = preset;
          this.render();
        }
      });
    });

    this.root
      .querySelector<HTMLButtonElement>('[data-action="LAUNCH_MATCH"]')
      ?.addEventListener('click', () => {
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
          const pickedName = this.db?.playersByRomId.get(romId)?.name ?? `#${romId}`;
          this.squadFeedback = `✅ ${pickedName} añadido a la plantilla.`;
          this.selectedSlot = null;
        }
        this.render();
      });
    });

    // Pestaña Supertécnicas
    this.root.querySelectorAll<HTMLButtonElement>('[data-hissatsu-player]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = Number(btn.dataset.hissatsuPlayer);
        if (Number.isInteger(rid)) {
          this.selectedHissatsuPlayerRomId = rid;
          this.render();
        }
      });
    });

    // Pestaña Entrenamiento
    this.root.querySelectorAll<HTMLButtonElement>('[data-train-player]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = Number(btn.dataset.trainPlayer);
        if (Number.isInteger(rid)) {
          this.selectedTrainingPlayerRomId = rid;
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
        const res = this.store.trainPlayerStat(romPlayer, stat, 1);
        this.trainingFeedback = res.ok
          ? `✅ +1 ${TRAINABLE_STAT_LABELS[stat]} entrenado en ${romPlayer.shortName}.`
          : (res.error ?? 'No se pudo entrenar.');
        this.render();
      });
    });

    this.root
      .querySelector<HTMLButtonElement>('[data-action="RESET_TRAINING"]')
      ?.addEventListener('click', () => {
        if (this.selectedTrainingPlayerRomId === null) return;
        const refunded = this.store.resetPlayerTraining(this.selectedTrainingPlayerRomId);
        this.trainingFeedback = `↩️ Reembolsados +${refunded} pts de entrenamiento.`;
        this.render();
      });
  }
}
