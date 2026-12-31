import { audioManager } from '../core/audioManager';
import {
  getAffordableHissatsu,
  getAffordableLongShots,
  getAffordableShotBlockHissatsu,
  getEffectiveHissatsuPower,
  getEffectivePtCost,
  getElementAdvantage,
  getHissatsuDisplayName,
  getHissatsuEvolutionBonus,
  hasElementAffinity,
} from '../core/duelEngine';
import type {
  DuelChoice,
  DuelResult,
  Element,
  Hissatsu,
  HissatsuType,
  PlayerProfile,
  ShotBlockResult,
  ShotChoice,
  ShotDuelResult,
} from '../core/duelEngine';
import type { HissatsuUseResult } from '../core/hissatsuProgress';
import type { MatchDurationMode, MatchStatsSnapshot } from '../core/matchTypes';
import type { RomFormation } from '../data/romDatabase';
import { renderPixelPortraitHtml } from './TopScreenHud';

const ELEMENT_LABELS: Record<Element, { label: string; cssClass: string }> = {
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

function formatChoiceLabel(choice: DuelChoice): string {
  if (choice.action === 'SUPERTECNICA' && choice.hissatsu) {
    return `⚡ ${escapeHtml(getHissatsuDisplayName(choice.hissatsu))}`;
  }
  return choice.action === 'IZQUIERDA' ? '◀ Izquierda' : 'Derecha ▶';
}

function formatShotChoiceLabel(choice: ShotChoice, defaultLabel: string): string {
  if (choice.isHissatsu && choice.hissatsu) {
    const tag = choice.hissatsu.isLongShot ? ' [L]' : '';
    return `🔥 ${escapeHtml(getHissatsuDisplayName(choice.hissatsu))}${tag}`;
  }
  return defaultLabel;
}

function renderElementAdvantageBadge(
  actorElement: Element,
  opponentElement?: Element,
  compact = false,
): string {
  if (!opponentElement) {
    return '';
  }
  const adv = getElementAdvantage(actorElement, opponentElement);
  if (adv === 'advantage') {
    return `<span class="elem-adv-badge elem-adv-badge--up" title="Ventaja elemental (×1.2)">${compact ? '▲ VENTAJA ×1.2' : '▲ VENTAJA ×1.2'}</span>`;
  }
  if (adv === 'disadvantage') {
    return `<span class="elem-adv-badge elem-adv-badge--down" title="Desventaja elemental (×0.8)">${compact ? '▼ DESV. ×0.8' : '▼ DESV. ×0.8'}</span>`;
  }
  return '';
}

function renderSpecialTagBadge(tech: Hissatsu): string {
  if (tech.isLongShot) {
    return '<span class="tech-flag-badge tech-flag-badge--long" title="Tiro lejano (desde cualquier zona)">L</span>';
  }
  if (tech.isShotBlock) {
    return '<span class="tech-flag-badge tech-flag-badge--block" title="Bloqueo de tiro">B</span>';
  }
  return '';
}

function renderAffinityBadge(actor: PlayerProfile, tech: Hissatsu): string {
  if (!hasElementAffinity(actor, tech)) {
    return '';
  }
  return '<span class="tech-affinity-badge" title="Mismo elemento que el jugador (×1.1)">★ Afinidad</span>';
}

function renderTechUsageTag(tech: Hissatsu): string {
  const uses = tech.usesCount ?? 0;
  if (tech.nextStageUses !== undefined && tech.nextStageUses !== null && tech.nextStageLabel) {
    return `<span class="duel-tech-uses">Usos ${uses}/${tech.nextStageUses} → ${escapeHtml(tech.nextStageLabel)}</span>`;
  }
  if (tech.evolutionGroupId !== undefined && tech.evolutionGroupId !== null) {
    return `<span class="duel-tech-uses duel-tech-uses--max">★ MAX (${uses} usos)</span>`;
  }
  return '';
}

function renderTechButtonHtml(
  actor: PlayerProfile,
  tech: Hissatsu,
  canAfford: boolean,
  dataAttrName: 'data-tech-id' | 'data-shot-tech-id' | 'data-keeper-tech-id' | 'data-block-tech-id',
  opponentElement?: Element,
  ptDiscount = 0,
): string {
  const elMeta = ELEMENT_LABELS[tech.element];
  const displayName = escapeHtml(getHissatsuDisplayName(tech));
  const evoBonus = getHissatsuEvolutionBonus(tech);
  const effectivePower = getEffectiveHissatsuPower(tech);
  const effectiveCost = getEffectivePtCost(tech, ptDiscount);
  const powerHtml =
    evoBonus > 0
      ? `<span class="duel-tech-power">Pot. ${effectivePower} <span class="duel-tech-evo-bonus">(+${evoBonus})</span></span>`
      : `<span class="duel-tech-power">Pot. ${effectivePower}</span>`;
  const costHtml =
    effectiveCost < tech.ptCost
      ? `<span class="duel-tech-cost duel-tech-cost--fury"><s>${tech.ptCost}</s> ${effectiveCost} PT</span>`
      : `<span class="duel-tech-cost">${tech.ptCost} PT</span>`;

  return `
    <button
      type="button"
      class="duel-tech-item"
      ${dataAttrName}="${escapeHtml(tech.id)}"
      ${canAfford ? '' : 'disabled'}
    >
      <span class="duel-tech-main">
        <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
        ${renderSpecialTagBadge(tech)}
        <span class="duel-tech-text">
          <span class="duel-tech-name-row">
            <span class="duel-tech-name">${displayName}</span>
            ${renderElementAdvantageBadge(tech.element, opponentElement, true)}
            ${renderAffinityBadge(actor, tech)}
          </span>
          ${renderTechUsageTag(tech)}
        </span>
      </span>
      <span class="duel-tech-meta">
        ${powerHtml}
        ${costHtml}
      </span>
    </button>
  `;
}

function renderUsageFeedbackHtml(usageResults: readonly HissatsuUseResult[]): string {
  if (usageResults.length === 0) {
    return '';
  }

  const blocks = usageResults.map((entry) => {
    if (entry.evolved) {
      return `
        <div class="duel-evo-banner">
          <span class="duel-evo-star">★</span>
          <span>
            <strong>¡EVOLUCIÓN!</strong>
            ${escapeHtml(entry.playerShortName)}:
            ${escapeHtml(entry.baseName)} → <strong>${escapeHtml(entry.displayName)}</strong>
            (+${entry.newBonus} Pot. · ${entry.newUses} usos)
          </span>
        </div>
      `;
    }

    const progressDetail =
      entry.nextStageUses !== null && entry.nextStageLabel
        ? `${entry.newUses}/${entry.nextStageUses} usos para ${escapeHtml(entry.nextStageLabel)}`
        : `${entry.newUses} usos (MAX)`;

    return `
      <div class="duel-usage-note">
        ${escapeHtml(entry.playerShortName)} · ${escapeHtml(entry.displayName)}: ${progressDetail}
      </div>
    `;
  });

  return `<div class="duel-usage-stack">${blocks.join('')}</div>`;
}

export const DUEL_DECISION_TIMEOUT_MS = 20000;

export interface GoalCelebrationOptions {
  readonly scorer: PlayerProfile;
  readonly homeTeamName: string;
  readonly awayTeamName: string;
  readonly homeScore: number;
  readonly awayScore: number;
  readonly isHomeGoal: boolean;
  readonly shotTechName?: string;
}

export interface DecisionTimerOptions {
  readonly timeoutMs?: number;
  readonly onTimeout?: () => void;
  readonly ptDiscount?: number;
  readonly bonusNote?: string;
}

export interface OpenShotMenuOptions extends DecisionTimerOptions {
  readonly longShotOnly?: boolean;
}

function renderMatchStatsCardHtml(
  stats: MatchStatsSnapshot | undefined,
  homeName: string,
  awayName: string,
): string {
  if (!stats) {
    return '';
  }
  const rows: Array<{ label: string; homeVal: string; awayVal: string; highlight?: boolean }> = [
    {
      label: 'Posesión',
      homeVal: `${stats.homePossessionPct}%`,
      awayVal: `${stats.awayPossessionPct}%`,
      highlight: true,
    },
    {
      label: 'Tiros (a puerta / tot.)',
      homeVal: `${stats.home.shotsOnTarget} / ${stats.home.shotsTotal}`,
      awayVal: `${stats.away.shotsOnTarget} / ${stats.away.shotsTotal}`,
    },
    {
      label: 'Supertécnicas usadas',
      homeVal: String(stats.home.hissatsuUsed),
      awayVal: String(stats.away.hissatsuUsed),
    },
    {
      label: 'Duelos ganados',
      homeVal: String(stats.home.duelsWon),
      awayVal: String(stats.away.duelsWon),
    },
    {
      label: 'Mejor racha de pases',
      homeVal: String(stats.home.bestPassStreak),
      awayVal: String(stats.away.bestPassStreak),
    },
  ];

  return `
    <div class="match-stats-card" data-role="match-stats-card" aria-label="Estadísticas del partido">
      <div class="match-stats-head">
        <span class="match-stats-team match-stats-team--home">${escapeHtml(homeName)}</span>
        <span class="match-stats-kicker">ESTADÍSTICAS</span>
        <span class="match-stats-team match-stats-team--away">${escapeHtml(awayName)}</span>
      </div>
      <div class="match-stats-poss-bar" aria-hidden="true">
        <div class="match-stats-poss-home" style="width:${stats.homePossessionPct}%"></div>
        <div class="match-stats-poss-away" style="width:${stats.awayPossessionPct}%"></div>
      </div>
      <div class="match-stats-rows">
        ${rows
          .map(
            (r) => `
          <div class="match-stats-row ${r.highlight ? 'is-highlight' : ''}">
            <span class="match-stats-val match-stats-val--home">${escapeHtml(r.homeVal)}</span>
            <span class="match-stats-label">${escapeHtml(r.label)}</span>
            <span class="match-stats-val match-stats-val--away">${escapeHtml(r.awayVal)}</span>
          </div>
        `,
          )
          .join('')}
      </div>
    </div>
  `;
}

export interface DeadBallBarOptions {
  readonly badge: string;
  readonly subtitle: string;
  readonly playLabel: string;
  readonly benchLabel?: string;
}

export interface BenchModalOptions {
  readonly title: string;
  readonly subtitle: string;
  readonly resumeLabel: string;
  readonly onReturnToMenu?: () => void;
  readonly durationMode?: MatchDurationMode;
  readonly onDurationModeChange?: (mode: MatchDurationMode) => void;
  readonly formations?: readonly RomFormation[];
  readonly currentFormationRomId?: number;
  readonly onFormationChange?: (formationRomId: number) => void;
  readonly onSwapStarters?: (indexA: number, indexB: number) => void;
}

export class DuelOverlay {
  private readonly container: HTMLElement;
  private rafId: number | null = null;
  private timeoutId: number | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  public openCommandMenu(
    userProfile: PlayerProfile,
    opponentProfile: PlayerProfile,
    techType: Extract<HissatsuType, 'REGATE' | 'BLOQUEO'>,
    onChoose: (choice: DuelChoice) => void,
    options: DecisionTimerOptions = {},
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const timeoutMs = options.timeoutMs ?? DUEL_DECISION_TIMEOUT_MS;
    const ptDiscount = options.ptDiscount ?? 0;
    const matchingTechs = userProfile.hissatsu.filter((tech) => tech.type === techType);
    const affordableTechs = getAffordableHissatsu(userProfile, techType, ptDiscount);
    const hasAffordableTech = affordableTechs.length > 0;
    let hissatsuMenuOpen = false;
    let settled = false;

    const commitChoice = (choice: DuelChoice): void => {
      if (settled) return;
      settled = true;
      this.clearTimers();
      audioManager.playSfx('ui_confirm');
      onChoose(choice);
    };

    const drawerTitle =
      techType === 'REGATE' ? 'Supertécnicas de Regate' : 'Supertécnicas de Bloqueo';
    const rolePrompt = techType === 'REGATE' ? 'Elige regate' : 'Elige defensa';
    const elMeta = ELEMENT_LABELS[userProfile.element];
    const oppElMeta = ELEMENT_LABELS[opponentProfile.element];
    const bonusHtml = options.bonusNote
      ? `<span class="duel-bonus-pill">${escapeHtml(options.bonusNote)}</span>`
      : '';

    const techListHtml = matchingTechs
      .map((tech) =>
        renderTechButtonHtml(
          userProfile,
          tech,
          userProfile.stats.pt >= getEffectivePtCost(tech, ptDiscount),
          'data-tech-id',
          opponentProfile.element,
          ptDiscount,
        ),
      )
      .join('');

    this.container.innerHTML = `
      <div class="duel-dock">
        <div class="duel-tech-drawer" data-role="tech-drawer" hidden>
          <div class="duel-tech-drawer-title">${drawerTitle} (vs ${escapeHtml(opponentProfile.shortName)} · ${oppElMeta.label})${ptDiscount > 0 ? ' · 🔥 -30% PT' : ''}</div>
          <div class="duel-tech-list">
            ${techListHtml || '<div class="duel-tech-empty">Sin técnicas disponibles</div>'}
          </div>
        </div>

        ${this.renderDecisionTimerHtml(timeoutMs)}

        <div class="duel-actor-bar">
          ${renderPixelPortraitHtml(userProfile, 48, 'pixel-portrait-frame--home')}
          <div class="duel-actor-info">
            <div class="duel-actor-top">
              <span class="duel-actor-name">${escapeHtml(userProfile.name)}</span>
              <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
              ${renderElementAdvantageBadge(userProfile.element, opponentProfile.element)}
              ${bonusHtml}
              <span class="duel-actor-prompt">${rolePrompt} · vs ${escapeHtml(opponentProfile.shortName)} <span class="hud-element-pill ${oppElMeta.cssClass}">${oppElMeta.label}</span></span>
            </div>
            <div class="duel-actor-sub">
              Nv.${userProfile.stats.level} · PE ${userProfile.stats.pe}/${userProfile.stats.maxPe} · PT ${userProfile.stats.pt}/${userProfile.stats.maxPt}
            </div>
          </div>
        </div>

        <div class="duel-actions-row">
          <button type="button" class="duel-btn duel-btn--side" data-action="IZQUIERDA">
            <span class="duel-btn-icon">◀</span>
            <span class="duel-btn-label">Izquierda</span>
          </button>

          <button
            type="button"
            class="duel-btn duel-btn--tech"
            data-action="SUPERTECNICA"
            ${hasAffordableTech ? '' : 'disabled'}
          >
            <span class="duel-btn-icon">⚡</span>
            <span class="duel-btn-label">Supertécnica</span>
            <span class="duel-btn-sub">${
              hasAffordableTech
                ? `${affordableTechs.length} disp. (desde ${Math.min(...affordableTechs.map((t) => getEffectivePtCost(t, ptDiscount)))} PT)`
                : matchingTechs.length === 0
                  ? 'No tiene'
                  : 'PT insuficiente'
            }</span>
          </button>

          <button type="button" class="duel-btn duel-btn--side" data-action="DERECHA">
            <span class="duel-btn-label">Derecha</span>
            <span class="duel-btn-icon">▶</span>
          </button>
        </div>
      </div>
    `;

    const leftBtn = this.container.querySelector<HTMLButtonElement>('[data-action="IZQUIERDA"]');
    const rightBtn = this.container.querySelector<HTMLButtonElement>('[data-action="DERECHA"]');
    const techToggleBtn = this.container.querySelector<HTMLButtonElement>(
      '[data-action="SUPERTECNICA"]',
    );
    const techDrawer = this.container.querySelector<HTMLElement>('[data-role="tech-drawer"]');

    leftBtn?.addEventListener('click', () => commitChoice({ action: 'IZQUIERDA' }));
    rightBtn?.addEventListener('click', () => commitChoice({ action: 'DERECHA' }));

    techToggleBtn?.addEventListener('click', () => {
      if (!techDrawer || settled) {
        return;
      }
      audioManager.playSfx('ui_nav');
      hissatsuMenuOpen = !hissatsuMenuOpen;
      techDrawer.hidden = !hissatsuMenuOpen;
      techToggleBtn.classList.toggle('is-active', hissatsuMenuOpen);
    });

    const techButtons = this.container.querySelectorAll<HTMLButtonElement>('[data-tech-id]');
    techButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const techId = btn.dataset.techId;
        const selected = matchingTechs.find((t) => t.id === techId);
        if (selected && userProfile.stats.pt >= getEffectivePtCost(selected, ptDiscount)) {
          commitChoice({ action: 'SUPERTECNICA', hissatsu: selected });
        }
      });
    });

    this.startDecisionTimer(timeoutMs, () => {
      if (settled) return;
      settled = true;
      this.clearTimers();
      if (options.onTimeout) {
        options.onTimeout();
      } else {
        onChoose({ action: 'IZQUIERDA' });
      }
    });
  }

  public openShotMenu(
    shooter: PlayerProfile,
    keeper: PlayerProfile,
    onChoose: (choice: ShotChoice | null) => void,
    options: OpenShotMenuOptions = {},
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const timeoutMs = options.timeoutMs ?? DUEL_DECISION_TIMEOUT_MS;
    const ptDiscount = options.ptDiscount ?? 0;
    const longShotOnly = Boolean(options.longShotOnly);
    const shotTechs = longShotOnly
      ? shooter.hissatsu.filter((tech) => tech.type === 'TIRO' && Boolean(tech.isLongShot))
      : shooter.hissatsu.filter((tech) => tech.type === 'TIRO');
    const affordableShots = longShotOnly
      ? getAffordableLongShots(shooter, ptDiscount)
      : getAffordableHissatsu(shooter, 'TIRO', ptDiscount);
    const hasAffordableShot = affordableShots.length > 0;
    let drawerOpen = longShotOnly;
    let settled = false;

    const commitShot = (choice: ShotChoice | null): void => {
      if (settled) return;
      settled = true;
      this.clearTimers();
      audioManager.playSfx(choice ? 'ui_confirm' : 'ui_cancel');
      onChoose(choice);
    };

    const bonusHtml = options.bonusNote
      ? `<span class="duel-bonus-pill">${escapeHtml(options.bonusNote)}</span>`
      : '';

    const techListHtml = shotTechs
      .map((tech) =>
        renderTechButtonHtml(
          shooter,
          tech,
          shooter.stats.pt >= getEffectivePtCost(tech, ptDiscount),
          'data-shot-tech-id',
          keeper.element,
          ptDiscount,
        ),
      )
      .join('');

    this.container.innerHTML = `
      <div class="duel-dock">
        <div class="duel-tech-drawer" data-role="shot-drawer" ${drawerOpen ? '' : 'hidden'}>
          <div class="duel-tech-drawer-title">${
            longShotOnly
              ? `Tiros Lejanos (L) contra ${escapeHtml(keeper.shortName)}`
              : `Supertécnicas de Tiro contra ${escapeHtml(keeper.shortName)}`
          }${ptDiscount > 0 ? ' · 🔥 -30% PT' : ''}</div>
          <div class="duel-tech-list">
            ${techListHtml || '<div class="duel-tech-empty">Sin tiros especiales disponibles</div>'}
          </div>
        </div>

        ${this.renderDecisionTimerHtml(timeoutMs)}

        <div class="duel-actor-bar duel-actor-bar--versus">
          <div class="duel-actor-side">
            ${renderPixelPortraitHtml(shooter, 48, 'pixel-portrait-frame--home')}
            <div class="duel-actor-info">
              <div class="duel-actor-top">
                <span class="duel-actor-name">${escapeHtml(shooter.shortName)}</span>
                <span class="hud-element-pill ${ELEMENT_LABELS[shooter.element].cssClass}">${ELEMENT_LABELS[shooter.element].label}</span>
                ${renderElementAdvantageBadge(shooter.element, keeper.element, true)}
                ${bonusHtml}
              </div>
              <span class="duel-actor-sub">Tir ${shooter.stats.tiro} · ${shooter.stats.pt} PT</span>
            </div>
          </div>
          <span class="duel-mini-vs">${longShotOnly ? 'TIRO L' : 'VS'}</span>
          <div class="duel-actor-side duel-actor-side--away">
            <div class="duel-actor-info duel-actor-info--right">
              <div class="duel-actor-top">
                <span class="hud-element-pill ${ELEMENT_LABELS[keeper.element].cssClass}">${ELEMENT_LABELS[keeper.element].label}</span>
                <span class="duel-actor-name">${escapeHtml(keeper.shortName)}</span>
              </div>
              <span class="duel-actor-sub">Def ${keeper.stats.defensa} · POR</span>
            </div>
            ${renderPixelPortraitHtml(keeper, 48, 'pixel-portrait-frame--away')}
          </div>
        </div>

        <div class="duel-counter-actions">
          ${
            longShotOnly
              ? `
                <button type="button" class="duel-btn duel-btn--pass" data-action="TIRO_CANCEL">
                  <span class="duel-btn-label">Cancelar</span>
                </button>
              `
              : `
                <button type="button" class="duel-btn duel-btn--side" data-action="TIRO_NORMAL">
                  <span class="duel-btn-icon">⚽</span>
                  <span class="duel-btn-label">Tiro Normal</span>
                </button>
              `
          }

          <button
            type="button"
            class="duel-btn duel-btn--tech ${drawerOpen ? 'is-active' : ''}"
            data-action="TIRO_TECH"
            ${hasAffordableShot ? '' : 'disabled'}
          >
            <span class="duel-btn-icon">🔥</span>
            <span class="duel-btn-label">${longShotOnly ? 'Tiro Lejano (L)' : 'Supertécnica de Tiro'}</span>
            <span class="duel-btn-sub">${
              hasAffordableShot
                ? `${escapeHtml(getHissatsuDisplayName(affordableShots[0]))} (${getEffectivePtCost(affordableShots[0], ptDiscount)} PT)`
                : shotTechs.length === 0
                  ? 'No tiene tiro'
                  : 'PT insuficiente'
            }</span>
          </button>
        </div>
      </div>
    `;

    const normalBtn = this.container.querySelector<HTMLButtonElement>(
      '[data-action="TIRO_NORMAL"]',
    );
    const cancelBtn = this.container.querySelector<HTMLButtonElement>(
      '[data-action="TIRO_CANCEL"]',
    );
    const techToggleBtn = this.container.querySelector<HTMLButtonElement>(
      '[data-action="TIRO_TECH"]',
    );
    const shotDrawer = this.container.querySelector<HTMLElement>('[data-role="shot-drawer"]');

    normalBtn?.addEventListener('click', () => commitShot({ isHissatsu: false }));
    cancelBtn?.addEventListener('click', () => commitShot(null));

    techToggleBtn?.addEventListener('click', () => {
      if (!shotDrawer || settled) {
        return;
      }
      audioManager.playSfx('ui_nav');
      drawerOpen = !drawerOpen;
      shotDrawer.hidden = !drawerOpen;
      techToggleBtn.classList.toggle('is-active', drawerOpen);
    });

    const techButtons = this.container.querySelectorAll<HTMLButtonElement>('[data-shot-tech-id]');
    techButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const techId = btn.dataset.shotTechId;
        const selected = shotTechs.find((t) => t.id === techId);
        if (selected && shooter.stats.pt >= getEffectivePtCost(selected, ptDiscount)) {
          commitShot({ isHissatsu: true, hissatsu: selected });
        }
      });
    });

    this.startDecisionTimer(timeoutMs, () => {
      if (settled) return;
      settled = true;
      this.clearTimers();
      if (options.onTimeout) {
        options.onTimeout();
      } else {
        onChoose(longShotOnly ? null : { isHissatsu: false });
      }
    });
  }

  public openShotBlockMenu(
    blocker: PlayerProfile,
    shooter: PlayerProfile,
    shooterChoice: ShotChoice,
    onChoose: (choice: ShotChoice | null) => void,
    options: DecisionTimerOptions = {},
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const timeoutMs = options.timeoutMs ?? DUEL_DECISION_TIMEOUT_MS;
    const ptDiscount = options.ptDiscount ?? 0;
    const shotElement = shooterChoice.isHissatsu && shooterChoice.hissatsu
      ? shooterChoice.hissatsu.element
      : shooter.element;
    // Estricto: NUNCA mostrar técnicas defensivas sin flag isShotBlock (insignia B)
    const affordableBlocks = getAffordableShotBlockHissatsu(blocker, ptDiscount);
    const hasAffordableBlock = affordableBlocks.length > 0;
    let drawerOpen = hasAffordableBlock;
    let settled = false;

    const commitBlock = (choice: ShotChoice | null): void => {
      if (settled) return;
      settled = true;
      this.clearTimers();
      audioManager.playSfx(choice ? 'ui_confirm' : 'ui_cancel');
      onChoose(choice);
    };

    const incomingLabel = formatShotChoiceLabel(shooterChoice, '⚽ Tiro Normal');
    const bonusHtml = options.bonusNote
      ? `<span class="duel-bonus-pill">${escapeHtml(options.bonusNote)}</span>`
      : '';
    const techListHtml = affordableBlocks
      .map((tech) =>
        renderTechButtonHtml(
          blocker,
          tech,
          true,
          'data-block-tech-id',
          shotElement,
          ptDiscount,
        ),
      )
      .join('');

    this.container.innerHTML = `
      <div class="duel-dock">
        ${
          hasAffordableBlock
            ? `
              <div class="duel-tech-drawer" data-role="block-drawer" ${drawerOpen ? '' : 'hidden'}>
                <div class="duel-tech-drawer-title">Intercepción en Cono Azul — Técnicas [B] de ${escapeHtml(blocker.shortName)}${ptDiscount > 0 ? ' · 🔥 -30% PT' : ''}</div>
                <div class="duel-tech-list">${techListHtml}</div>
              </div>
            `
            : ''
        }

        ${this.renderDecisionTimerHtml(timeoutMs)}

        <div class="duel-actor-bar duel-actor-bar--versus duel-actor-bar--block">
          <div class="duel-actor-side">
            ${renderPixelPortraitHtml(blocker, 48, 'pixel-portrait-frame--home')}
            <div class="duel-actor-info">
              <div class="duel-actor-top">
                <span class="duel-actor-name">${escapeHtml(blocker.shortName)} (${blocker.role})</span>
                <span class="hud-element-pill ${ELEMENT_LABELS[blocker.element].cssClass}">${ELEMENT_LABELS[blocker.element].label}</span>
                ${renderElementAdvantageBadge(blocker.element, shotElement, true)}
                ${bonusHtml}
              </div>
              <span class="duel-actor-sub">Def ${blocker.stats.defensa} · PT ${blocker.stats.pt}/${blocker.stats.maxPt}</span>
            </div>
          </div>
          <div class="duel-incoming-shot">
            <span class="duel-incoming-badge duel-incoming-badge--block">🛡️ ¡BLOQUEO DE TIRO!</span>
            <span class="duel-incoming-name">${incomingLabel} <span class="hud-element-pill ${ELEMENT_LABELS[shotElement].cssClass}">${ELEMENT_LABELS[shotElement].label}</span></span>
          </div>
          <div class="duel-actor-side duel-actor-side--away">
            <div class="duel-actor-info duel-actor-info--right">
              <span class="duel-actor-name">${escapeHtml(shooter.shortName)}</span>
              <span class="duel-actor-sub">Tir ${shooter.stats.tiro}</span>
            </div>
            ${renderPixelPortraitHtml(shooter, 48, 'pixel-portrait-frame--away')}
          </div>
        </div>

        <div class="${hasAffordableBlock ? 'duel-actions-row' : 'duel-counter-actions'}">
          <button type="button" class="duel-btn duel-btn--side" data-action="BLOCK_NORMAL">
            <span class="duel-btn-icon">🛡️</span>
            <span class="duel-btn-label">Bloqueo con el cuerpo</span>
            <span class="duel-btn-sub">Reducción mínima (~5%)</span>
          </button>

          ${
            hasAffordableBlock
              ? `
                <button
                  type="button"
                  class="duel-btn duel-btn--tech ${drawerOpen ? 'is-active' : ''}"
                  data-action="BLOCK_TECH"
                >
                  <span class="duel-btn-icon">⚡</span>
                  <span class="duel-btn-label">Técnica [B]</span>
                  <span class="duel-btn-sub">${escapeHtml(getHissatsuDisplayName(affordableBlocks[0]))} (${getEffectivePtCost(affordableBlocks[0], ptDiscount)} PT)</span>
                </button>
              `
              : ''
          }

          <button type="button" class="duel-btn duel-btn--pass" data-action="BLOCK_SKIP">
            <span class="duel-btn-label">Dejar al portero</span>
            <span class="duel-btn-sub">Sin reducción (0)</span>
          </button>
        </div>
      </div>
    `;

    const normalBtn = this.container.querySelector<HTMLButtonElement>('[data-action="BLOCK_NORMAL"]');
    const skipBtn = this.container.querySelector<HTMLButtonElement>('[data-action="BLOCK_SKIP"]');
    const techToggleBtn = this.container.querySelector<HTMLButtonElement>('[data-action="BLOCK_TECH"]');
    const blockDrawer = this.container.querySelector<HTMLElement>('[data-role="block-drawer"]');

    normalBtn?.addEventListener('click', () => commitBlock({ isHissatsu: false }));
    skipBtn?.addEventListener('click', () => commitBlock(null));
    techToggleBtn?.addEventListener('click', () => {
      if (!blockDrawer || settled) {
        return;
      }
      audioManager.playSfx('ui_nav');
      drawerOpen = !drawerOpen;
      blockDrawer.hidden = !drawerOpen;
      techToggleBtn.classList.toggle('is-active', drawerOpen);
    });

    const techButtons = this.container.querySelectorAll<HTMLButtonElement>('[data-block-tech-id]');
    techButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const techId = btn.dataset.blockTechId;
        const selected = affordableBlocks.find((t) => t.id === techId);
        if (selected && blocker.stats.pt >= getEffectivePtCost(selected, ptDiscount)) {
          commitBlock({ isHissatsu: true, hissatsu: selected });
        }
      });
    });

    this.startDecisionTimer(timeoutMs, () => {
      if (settled) return;
      settled = true;
      this.clearTimers();
      if (options.onTimeout) {
        options.onTimeout();
      } else {
        onChoose(null);
      }
    });
  }

  public showShotBlockResult(
    blocker: PlayerProfile,
    shooter: PlayerProfile,
    result: ShotBlockResult,
    durationMs: number,
    onDone: () => void,
    usageResults: readonly HissatsuUseResult[] = [],
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const blockLabel =
      result.blockerChoice.isHissatsu && result.blockerChoice.hissatsu
        ? `🛡️ ${escapeHtml(getHissatsuDisplayName(result.blockerChoice.hissatsu))}`
        : '🛡️ Bloqueo cuerpo';
    const elemArrow =
      result.elementMult > 1
        ? '<span class="elem-adv-badge elem-adv-badge--up">↑ ×1.2</span>'
        : result.elementMult < 1
          ? '<span class="elem-adv-badge elem-adv-badge--down">↓ ×0.8</span>'
          : '';

    this.container.innerHTML = `
      <div class="duel-result-card ${result.blockedCompletely ? 'duel-result-card--win' : ''}" data-role="shot-block-result">
        <div class="duel-big-clash" data-role="big-clash-numbers">
          <div class="duel-big-side duel-big-side--home ${result.blockedCompletely ? 'is-winner' : ''}">
            ${renderPixelPortraitHtml(blocker, 48, 'pixel-portrait-frame--home')}
            <div class="duel-big-meta">
              <span class="duel-big-name">${escapeHtml(blocker.shortName)}</span>
              <span class="duel-big-move">${blockLabel} ${elemArrow}</span>
            </div>
            <div class="duel-big-num">-${result.powerReduction}</div>
          </div>
          <span class="duel-big-vs">VS</span>
          <div class="duel-big-side duel-big-side--away ${!result.blockedCompletely ? 'is-winner' : ''}">
            <div class="duel-big-num">${result.remainingPower}</div>
            <div class="duel-big-meta duel-big-meta--right">
              <span class="duel-big-name">${escapeHtml(shooter.shortName)}</span>
              <span class="duel-big-move">Restante (de ${result.incomingPower})</span>
            </div>
            ${renderPixelPortraitHtml(shooter, 48, 'pixel-portrait-frame--away')}
          </div>
        </div>
        <div class="duel-result-summary">${escapeHtml(result.summaryText)}</div>
        ${renderUsageFeedbackHtml(usageResults)}
      </div>
    `;

    let settled = false;
    const finishNow = (): void => {
      if (settled) return;
      settled = true;
      this.close();
      onDone();
    };
    this.container.querySelector('[data-role="shot-block-result"]')?.addEventListener('click', finishNow);
    this.timeoutId = window.setTimeout(finishNow, durationMs);
  }

  public openKeeperMenu(
    keeper: PlayerProfile,
    shooter: PlayerProfile,
    shooterChoice: ShotChoice,
    onChoose: (choice: ShotChoice) => void,
    options: DecisionTimerOptions = {},
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const timeoutMs = options.timeoutMs ?? DUEL_DECISION_TIMEOUT_MS;
    const ptDiscount = options.ptDiscount ?? 0;
    const shotElement =
      shooterChoice.isHissatsu && shooterChoice.hissatsu
        ? shooterChoice.hissatsu.element
        : shooter.element;

    const catchTechs = keeper.hissatsu.filter((tech) => tech.type === 'PARADA');
    const affordableCatches = getAffordableHissatsu(keeper, 'PARADA', ptDiscount);
    const hasAffordableCatch = affordableCatches.length > 0;
    let drawerOpen = false;
    let settled = false;

    const commitSave = (choice: ShotChoice): void => {
      if (settled) return;
      settled = true;
      this.clearTimers();
      audioManager.playSfx('ui_confirm');
      onChoose(choice);
    };

    const incomingShotLabel = formatShotChoiceLabel(shooterChoice, '⚽ Tiro Normal');
    const bonusHtml = options.bonusNote
      ? `<span class="duel-bonus-pill">${escapeHtml(options.bonusNote)}</span>`
      : '';
    const techListHtml = catchTechs
      .map((tech) =>
        renderTechButtonHtml(
          keeper,
          tech,
          keeper.stats.pt >= getEffectivePtCost(tech, ptDiscount),
          'data-keeper-tech-id',
          shotElement,
          ptDiscount,
        ),
      )
      .join('');

    this.container.innerHTML = `
      <div class="duel-dock">
        <div class="duel-tech-drawer" data-role="keeper-drawer" hidden>
          <div class="duel-tech-drawer-title">Supertécnicas de Parada de ${escapeHtml(keeper.shortName)}${ptDiscount > 0 ? ' · 🔥 -30% PT' : ''}</div>
          <div class="duel-tech-list">
            ${techListHtml || '<div class="duel-tech-empty">Sin técnicas de parada</div>'}
          </div>
        </div>

        ${this.renderDecisionTimerHtml(timeoutMs)}

        <div class="duel-actor-bar duel-actor-bar--versus duel-actor-bar--alert">
          <div class="duel-actor-side">
            ${renderPixelPortraitHtml(keeper, 48, 'pixel-portrait-frame--home')}
            <div class="duel-actor-info">
              <div class="duel-actor-top">
                <span class="duel-actor-name">${escapeHtml(keeper.shortName)} (POR)</span>
                <span class="hud-element-pill ${ELEMENT_LABELS[keeper.element].cssClass}">${ELEMENT_LABELS[keeper.element].label}</span>
                ${renderElementAdvantageBadge(keeper.element, shotElement, true)}
                ${bonusHtml}
              </div>
              <span class="duel-actor-sub">Def ${keeper.stats.defensa} · PT ${keeper.stats.pt}/${keeper.stats.maxPt}</span>
            </div>
          </div>
          <div class="duel-incoming-shot">
            <span class="duel-incoming-badge">¡TIRO RIVAL!</span>
            <span class="duel-incoming-name">${incomingShotLabel} <span class="hud-element-pill ${ELEMENT_LABELS[shotElement].cssClass}">${ELEMENT_LABELS[shotElement].label}</span></span>
          </div>
          <div class="duel-actor-side duel-actor-side--away">
            <div class="duel-actor-info duel-actor-info--right">
              <span class="duel-actor-name">${escapeHtml(shooter.shortName)}</span>
              <span class="duel-actor-sub">Tir ${shooter.stats.tiro} · Nv.${shooter.stats.level}</span>
            </div>
            ${renderPixelPortraitHtml(shooter, 48, 'pixel-portrait-frame--away')}
          </div>
        </div>

        <div class="duel-counter-actions">
          <button type="button" class="duel-btn duel-btn--side" data-action="PARADA_NORMAL">
            <span class="duel-btn-icon">🧤</span>
            <span class="duel-btn-label">Parada Normal</span>
          </button>

          <button
            type="button"
            class="duel-btn duel-btn--tech"
            data-action="PARADA_TECH"
            ${hasAffordableCatch ? '' : 'disabled'}
          >
            <span class="duel-btn-icon">🛡️</span>
            <span class="duel-btn-label">Supertécnica de Parada</span>
            <span class="duel-btn-sub">${
              hasAffordableCatch
                ? `${escapeHtml(getHissatsuDisplayName(affordableCatches[0]))} (${getEffectivePtCost(affordableCatches[0], ptDiscount)} PT)`
                : catchTechs.length === 0
                  ? 'No tiene parada'
                  : 'PT insuficiente'
            }</span>
          </button>
        </div>
      </div>
    `;

    const normalBtn = this.container.querySelector<HTMLButtonElement>(
      '[data-action="PARADA_NORMAL"]',
    );
    const techToggleBtn = this.container.querySelector<HTMLButtonElement>(
      '[data-action="PARADA_TECH"]',
    );
    const keeperDrawer = this.container.querySelector<HTMLElement>('[data-role="keeper-drawer"]');

    normalBtn?.addEventListener('click', () => commitSave({ isHissatsu: false }));

    techToggleBtn?.addEventListener('click', () => {
      if (!keeperDrawer || settled) {
        return;
      }
      audioManager.playSfx('ui_nav');
      drawerOpen = !drawerOpen;
      keeperDrawer.hidden = !drawerOpen;
      techToggleBtn.classList.toggle('is-active', drawerOpen);
    });

    const techButtons = this.container.querySelectorAll<HTMLButtonElement>('[data-keeper-tech-id]');
    techButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const techId = btn.dataset.keeperTechId;
        const selected = catchTechs.find((t) => t.id === techId);
        if (selected && keeper.stats.pt >= getEffectivePtCost(selected, ptDiscount)) {
          commitSave({ isHissatsu: true, hissatsu: selected });
        }
      });
    });

    this.startDecisionTimer(timeoutMs, () => {
      if (settled) return;
      settled = true;
      this.clearTimers();
      if (options.onTimeout) {
        options.onTimeout();
      } else {
        onChoose({ isHissatsu: false });
      }
    });
  }

  public showGoalCelebration(
    options: GoalCelebrationOptions,
    durationMs: number,
    onDone: () => void,
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const sideClass = options.isHomeGoal ? 'duel-goal-card--home' : 'duel-goal-card--away';
    const teamLabel = options.isHomeGoal ? options.homeTeamName : options.awayTeamName;
    const techLine = options.shotTechName
      ? `<div class="duel-goal-tech">🔥 ${escapeHtml(options.shotTechName)}</div>`
      : '';

    this.container.innerHTML = `
      <div class="duel-goal-card ${sideClass}" data-role="goal-celebration">
        <div class="duel-goal-kicker">${escapeHtml(teamLabel)} ANOTA</div>
        <div class="duel-goal-title">¡GOOOOL!</div>

        <div class="duel-goal-scorer">
          ${renderPixelPortraitHtml(
            options.scorer,
            64,
            options.isHomeGoal ? 'pixel-portrait-frame--home' : 'pixel-portrait-frame--away',
          )}
          <div class="duel-goal-scorer-info">
            <div class="duel-goal-scorer-name">${escapeHtml(options.scorer.name)}</div>
            <div class="duel-goal-scorer-sub">Nv.${options.scorer.stats.level} · ${escapeHtml(options.scorer.role)}</div>
            ${techLine}
          </div>
        </div>

        <div class="duel-goal-scoreboard" data-role="goal-scoreboard">
          <div class="duel-goal-team duel-goal-team--home ${options.isHomeGoal ? 'is-scorer' : ''}">
            <span class="duel-goal-team-name">${escapeHtml(options.homeTeamName)}</span>
            <span class="duel-goal-score-num">${options.homeScore}</span>
          </div>
          <span class="duel-goal-dash">-</span>
          <div class="duel-goal-team duel-goal-team--away ${!options.isHomeGoal ? 'is-scorer' : ''}">
            <span class="duel-goal-score-num">${options.awayScore}</span>
            <span class="duel-goal-team-name">${escapeHtml(options.awayTeamName)}</span>
          </div>
        </div>
      </div>
    `;

    let settled = false;
    const finishNow = (): void => {
      if (settled) return;
      settled = true;
      this.close();
      onDone();
    };
    this.container.querySelector('[data-role="goal-celebration"]')?.addEventListener('click', finishNow);
    this.timeoutId = window.setTimeout(finishNow, durationMs);
  }

  public showDeadBallBar(
    options: DeadBallBarOptions,
    onOpenBenchMenu: () => void,
    onPlay: () => void,
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    this.container.innerHTML = `
      <div class="duel-dock deadball-dock" data-role="deadball-pause">
        <div class="deadball-banner">
          <span class="deadball-badge">${escapeHtml(options.badge)}</span>
          <span class="deadball-sub">${escapeHtml(options.subtitle)}</span>
        </div>
        <div class="duel-counter-actions">
          <button type="button" class="duel-btn duel-btn--side" data-action="KICKOFF_MENU">
            <span class="duel-btn-label">${escapeHtml(options.benchLabel ?? '🔄 Cambios / Formación')}</span>
          </button>
          <button type="button" class="duel-btn duel-btn--tech" data-action="KICKOFF_PLAY">
            <span class="duel-btn-label">${escapeHtml(options.playLabel)}</span>
          </button>
        </div>
      </div>
    `;

    this.container
      .querySelector<HTMLButtonElement>('[data-action="KICKOFF_MENU"]')
      ?.addEventListener('click', () => onOpenBenchMenu());
    this.container
      .querySelector<HTMLButtonElement>('[data-action="KICKOFF_PLAY"]')
      ?.addEventListener('click', () => {
        audioManager.playSfx('whistle_start');
        this.close();
        onPlay();
      });
  }

  public showHalftimeScreen(
    homeName: string,
    awayName: string,
    homeScore: number,
    awayScore: number,
    onOpenBench: () => void,
    onStartSecondHalf: () => void,
    onReturnToMenu?: () => void,
    stats?: MatchStatsSnapshot,
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    this.container.innerHTML = `
      <div class="duel-phase-card" data-role="halftime-screen">
        <div class="duel-goal-kicker">FIN DE LA 1ª PARTE</div>
        <div class="duel-phase-title">DESCANSO</div>
        <div class="duel-goal-scoreboard">
          <div class="duel-goal-team duel-goal-team--home">
            <span class="duel-goal-team-name">${escapeHtml(homeName)}</span>
            <span class="duel-goal-score-num">${homeScore}</span>
          </div>
          <span class="duel-goal-dash">-</span>
          <div class="duel-goal-team duel-goal-team--away">
            <span class="duel-goal-score-num">${awayScore}</span>
            <span class="duel-goal-team-name">${escapeHtml(awayName)}</span>
          </div>
        </div>
        ${renderMatchStatsCardHtml(stats, homeName, awayName)}
        <div class="duel-counter-actions">
          <button type="button" class="duel-btn duel-btn--side" data-action="HALFTIME_BENCH">
            <span class="duel-btn-label">🔄 Cambios / Formación</span>
          </button>
          <button type="button" class="duel-btn duel-btn--tech" data-action="HALFTIME_NEXT">
            <span class="duel-btn-label">▶ Empezar 2.ª parte</span>
          </button>
        </div>
        ${
          onReturnToMenu
            ? '<button type="button" class="duel-link-btn" data-action="PHASE_TO_MENU">← Volver al Menú Principal</button>'
            : ''
        }
      </div>
    `;

    this.container
      .querySelector<HTMLButtonElement>('[data-action="HALFTIME_BENCH"]')
      ?.addEventListener('click', () => onOpenBench());
    this.container
      .querySelector<HTMLButtonElement>('[data-action="HALFTIME_NEXT"]')
      ?.addEventListener('click', () => {
        this.close();
        onStartSecondHalf();
      });
    if (onReturnToMenu) {
      this.container
        .querySelector<HTMLButtonElement>('[data-action="PHASE_TO_MENU"]')
        ?.addEventListener('click', () => {
          this.close();
          onReturnToMenu();
        });
    }
  }

  public showFullTimeScreen(
    homeName: string,
    awayName: string,
    homeScore: number,
    awayScore: number,
    onRematch: () => void,
    options: {
      readonly rewardPoints?: number;
      readonly expPerPlayer?: number;
      readonly leveledUpCount?: number;
      readonly onReturnToMenu?: () => void;
      readonly stats?: MatchStatsSnapshot;
      readonly isExtraTime?: boolean;
      readonly onStartExtraTime?: () => void;
      readonly onFinalizeDraw?: () => void;
    } = {},
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const canOfferExtraTime =
      homeScore === awayScore &&
      !options.isExtraTime &&
      Boolean(options.onStartExtraTime) &&
      Boolean(options.onFinalizeDraw);

    const kicker = options.isExtraTime
      ? 'FINAL TRAS PRÓRROGA'
      : canOfferExtraTime
        ? 'EMPATE AL FINAL DE LA 2ª PARTE'
        : 'FINAL DEL PARTIDO';

    const verdict =
      homeScore > awayScore
        ? `¡VICTORIA DE ${homeName}!`
        : awayScore > homeScore
          ? `VICTORIA DE ${awayName}`
          : canOfferExtraTime
            ? '¡EMPATE!'
            : '¡EMPATE FINAL!';
    const rewardHtml =
      typeof options.rewardPoints === 'number' && options.rewardPoints > 0
        ? `<div class="duel-reward-pill">🏋️ +${options.rewardPoints} pts Entrenamiento${
            options.expPerPlayer ? ` · ⭐ +${options.expPerPlayer} EXP` : ''
          }${options.leveledUpCount ? ` · 🆙 ${options.leveledUpCount} subieron de nivel` : ''}</div>`
        : '';

    const actionsHtml = canOfferExtraTime
      ? `
        <div class="duel-counter-actions">
          <button type="button" class="duel-btn duel-btn--tech" data-action="FULLTIME_EXTRA_TIME">
            <span class="duel-btn-label">⚡ Jugar prórroga (1 min)</span>
          </button>
          <button type="button" class="duel-btn duel-btn--side" data-action="FULLTIME_FINISH_DRAW">
            <span class="duel-btn-label">🤝 Finalizar empate</span>
          </button>
        </div>
      `
      : `
        <div class="duel-counter-actions">
          <button type="button" class="duel-btn duel-btn--tech" data-action="FULLTIME_REMATCH">
            <span class="duel-btn-label">🔁 Jugar revancha</span>
          </button>
          ${
            options.onReturnToMenu
              ? `
                <button type="button" class="duel-btn duel-btn--side" data-action="FULLTIME_MENU">
                  <span class="duel-btn-label">🏠 Menú Principal</span>
                </button>
              `
              : ''
          }
        </div>
      `;

    this.container.innerHTML = `
      <div class="duel-phase-card duel-phase-card--final" data-role="fulltime-screen">
        <div class="duel-goal-kicker">${escapeHtml(kicker)}</div>
        <div class="duel-phase-title">${escapeHtml(verdict)}</div>
        <div class="duel-goal-scoreboard">
          <div class="duel-goal-team duel-goal-team--home ${homeScore > awayScore ? 'is-scorer' : ''}">
            <span class="duel-goal-team-name">${escapeHtml(homeName)}</span>
            <span class="duel-goal-score-num">${homeScore}</span>
          </div>
          <span class="duel-goal-dash">-</span>
          <div class="duel-goal-team duel-goal-team--away ${awayScore > homeScore ? 'is-scorer' : ''}">
            <span class="duel-goal-score-num">${awayScore}</span>
            <span class="duel-goal-team-name">${escapeHtml(awayName)}</span>
          </div>
        </div>
        ${renderMatchStatsCardHtml(options.stats, homeName, awayName)}
        ${rewardHtml}
        ${actionsHtml}
      </div>
    `;

    if (canOfferExtraTime) {
      this.container
        .querySelector<HTMLButtonElement>('[data-action="FULLTIME_EXTRA_TIME"]')
        ?.addEventListener('click', () => {
          this.close();
          options.onStartExtraTime?.();
        });
      this.container
        .querySelector<HTMLButtonElement>('[data-action="FULLTIME_FINISH_DRAW"]')
        ?.addEventListener('click', () => {
          options.onFinalizeDraw?.();
        });
      return;
    }

    this.container
      .querySelector<HTMLButtonElement>('[data-action="FULLTIME_REMATCH"]')
      ?.addEventListener('click', () => {
        this.close();
        onRematch();
      });
    if (options.onReturnToMenu) {
      this.container
        .querySelector<HTMLButtonElement>('[data-action="FULLTIME_MENU"]')
        ?.addEventListener('click', () => {
          this.close();
          options.onReturnToMenu?.();
        });
    }
  }

  public openBenchModal(
    getStarters: () => readonly PlayerProfile[],
    getBench: () => readonly PlayerProfile[],
    options: BenchModalOptions,
    onSwap: (starterIndex: number, benchIndex: number) => void,
    onClose: () => void,
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    let selectedStarterIdx: number | null = null;
    let selectedBenchIdx: number | null = null;
    let currentDurationMode: MatchDurationMode = options.durationMode ?? 'short';
    let currentFormationId: number | undefined = options.currentFormationRomId;
    let feedbackText =
      'Selecciona titular + suplente para sustituir, o dos titulares para intercambiar su posición.';

    const renderRow = (
      profile: PlayerProfile,
      index: number,
      listKind: 'starter' | 'bench',
      isSelected: boolean,
    ): string => {
      const elMeta = ELEMENT_LABELS[profile.element];
      const { stats } = profile;
      const pePct = stats.maxPe > 0 ? Math.round((stats.pe / stats.maxPe) * 100) : 0;
      const ptPct = stats.maxPt > 0 ? Math.round((stats.pt / stats.maxPt) * 100) : 0;
      const tired = pePct < 45;
      return `
        <button
          type="button"
          class="bench-player-row ${isSelected ? 'is-selected' : ''} ${tired ? 'is-tired' : ''}"
          data-bench-kind="${listKind}"
          data-bench-idx="${index}"
        >
          ${renderPixelPortraitHtml(profile, 48, 'pixel-portrait-frame--home')}
          <div class="bench-player-info">
            <div class="bench-player-head">
              <span class="bench-role-pill">${profile.role}</span>
              <span class="bench-player-name">${escapeHtml(profile.shortName)}</span>
              <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
              ${tired ? '<span class="hud-tired-pill">Cansado</span>' : ''}
            </div>
            <div class="bench-player-bars">
              <span class="bench-bar-item">PE ${stats.pe}/${stats.maxPe}</span>
              <span class="hud-bar-track bench-bar-track">
                <span class="hud-bar-fill ${tired ? 'hud-bar-fill--tired' : 'hud-bar-fill--pe'}" style="width:${pePct}%"></span>
              </span>
              <span class="bench-bar-item">PT ${stats.pt}/${stats.maxPt}</span>
              <span class="hud-bar-track bench-bar-track">
                <span class="hud-bar-fill hud-bar-fill--pt" style="width:${ptPct}%"></span>
              </span>
            </div>
          </div>
        </button>
      `;
    };

    const render = (): void => {
      const starters = getStarters();
      const bench = getBench();

      this.container.innerHTML = `
        <div class="bench-modal" data-role="bench-modal">
          <div class="bench-modal-header">
            <div>
              <div class="bench-modal-title">${escapeHtml(options.title)}</div>
              <div class="bench-modal-sub">${escapeHtml(options.subtitle)}</div>
            </div>
            <div class="bench-header-actions">
              ${
                options.formations && options.formations.length > 0 && options.onFormationChange
                  ? `
                    <select
                      class="bench-formation-select"
                      data-role="bench-formation-select"
                      aria-label="Cambiar formación del equipo"
                      title="Cambiar formación (${options.formations.length} disponibles)"
                    >
                      ${options.formations
                        .map(
                          (f) =>
                            `<option value="${f.romId}" ${
                              f.romId === currentFormationId ? 'selected' : ''
                            }>📐 ${escapeHtml(f.name)}</option>`,
                        )
                        .join('')}
                    </select>
                  `
                  : ''
              }
              ${
                options.onDurationModeChange
                  ? `
                    <div class="bench-duration-toggle" role="group" aria-label="Duración del partido">
                      <button type="button" class="bench-dur-btn ${currentDurationMode === 'short' ? 'is-active' : ''}" data-bench-duration="short" title="1:30 por parte">⚡ 1:30</button>
                      <button type="button" class="bench-dur-btn ${currentDurationMode === 'normal' ? 'is-active' : ''}" data-bench-duration="normal" title="2:30 por parte">⚽ 2:30</button>
                    </div>
                  `
                  : ''
              }
              ${
                options.onReturnToMenu
                  ? '<button type="button" class="duel-btn duel-btn--pass bench-menu-btn" data-action="BENCH_TO_MENU"><span class="duel-btn-label">🏠 Menú</span></button>'
                  : ''
              }
              <button type="button" class="duel-btn duel-btn--tech bench-resume-btn" data-action="BENCH_CLOSE">
                <span class="duel-btn-label">${escapeHtml(options.resumeLabel)}</span>
              </button>
            </div>
          </div>

          <div class="bench-feedback" data-role="bench-feedback">${escapeHtml(feedbackText)}</div>

          <div class="bench-columns">
            <div class="bench-col">
              <div class="bench-col-title">Titulares en el campo (${starters.length})</div>
              <div class="bench-list">
                ${starters.map((p, idx) => renderRow(p, idx, 'starter', selectedStarterIdx === idx)).join('')}
              </div>
            </div>

            <div class="bench-col">
              <div class="bench-col-title">Banquillo (${bench.length} suplentes)</div>
              <div class="bench-list">
                ${bench.map((p, idx) => renderRow(p, idx, 'bench', selectedBenchIdx === idx)).join('')}
              </div>
            </div>
          </div>
        </div>
      `;

      this.container
        .querySelector<HTMLButtonElement>('[data-action="BENCH_CLOSE"]')
        ?.addEventListener('click', () => {
          this.close();
          onClose();
        });
      if (options.onReturnToMenu) {
        this.container
          .querySelector<HTMLButtonElement>('[data-action="BENCH_TO_MENU"]')
          ?.addEventListener('click', () => {
            this.close();
            options.onReturnToMenu?.();
          });
      }
      if (options.onDurationModeChange) {
        this.container.querySelectorAll<HTMLButtonElement>('[data-bench-duration]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const next = btn.dataset.benchDuration as MatchDurationMode | undefined;
            if (next === 'short' || next === 'normal') {
              currentDurationMode = next;
              options.onDurationModeChange?.(next);
              feedbackText =
                next === 'short'
                  ? '⏱ Duración ajustada a Corto (1:30 por parte).'
                  : '⏱ Duración ajustada a Normal (2:30 por parte).';
              render();
            }
          });
        });
      }

      if (options.onFormationChange) {
        this.container
          .querySelector<HTMLSelectElement>('[data-role="bench-formation-select"]')
          ?.addEventListener('change', (ev) => {
            const nextId = Number((ev.currentTarget as HTMLSelectElement).value);
            if (!Number.isInteger(nextId)) return;
            currentFormationId = nextId;
            options.onFormationChange?.(nextId);
            const fmtName =
              options.formations?.find((f) => f.romId === nextId)?.name ?? `#${nextId}`;
            feedbackText = `📐 Formación cambiada a ${fmtName} y jugadores recolocados.`;
            render();
          });
      }

      const buttons = this.container.querySelectorAll<HTMLButtonElement>('[data-bench-kind]');
      buttons.forEach((btn) => {
        btn.addEventListener('click', () => {
          const kind = btn.dataset.benchKind;
          const idx = Number(btn.dataset.benchIdx);
          if (!Number.isInteger(idx)) {
            return;
          }

          if (kind === 'starter') {
            if (selectedStarterIdx !== null && selectedStarterIdx !== idx && options.onSwapStarters) {
              const nameA = getStarters()[selectedStarterIdx]?.shortName ?? 'Titular';
              const nameB = getStarters()[idx]?.shortName ?? 'Titular';
              options.onSwapStarters(selectedStarterIdx, idx);
              feedbackText = `🔁 Posiciones intercambiadas: ${nameA} ↔ ${nameB}.`;
              selectedStarterIdx = null;
              selectedBenchIdx = null;
              render();
              return;
            }
            selectedStarterIdx = selectedStarterIdx === idx ? null : idx;
          } else {
            selectedBenchIdx = selectedBenchIdx === idx ? null : idx;
          }

          if (selectedStarterIdx !== null && selectedBenchIdx !== null) {
            const outName = getStarters()[selectedStarterIdx]?.shortName ?? 'Titular';
            const inName = getBench()[selectedBenchIdx]?.shortName ?? 'Suplente';
            onSwap(selectedStarterIdx, selectedBenchIdx);
            feedbackText = `✅ Cambio realizado: entra ${inName} por ${outName}.`;
            selectedStarterIdx = null;
            selectedBenchIdx = null;
          }
          render();
        });
      });
    };

    render();
  }

  public openCounterWindow(
    userProfile: PlayerProfile,
    rivalProfile: PlayerProfile,
    rivalTech: Hissatsu,
    counterType: Extract<HissatsuType, 'REGATE' | 'BLOQUEO'>,
    durationMs: number,
    onRespond: (counterTech: Hissatsu | null) => void,
    ptDiscount = 0,
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const affordableCounters = getAffordableHissatsu(userProfile, counterType, ptDiscount);
    const primaryCounter = affordableCounters[0] ?? null;
    const primaryCost = primaryCounter ? getEffectivePtCost(primaryCounter, ptDiscount) : 0;

    this.container.innerHTML = `
      <div class="duel-counter-card">
        <div class="duel-counter-badge">⚡ ¡CONTRAATAQUE!</div>

        <div class="duel-counter-portraits">
          ${renderPixelPortraitHtml(userProfile, 64, 'pixel-portrait-frame--home')}
          <span class="duel-mini-vs">VS</span>
          ${renderPixelPortraitHtml(rivalProfile, 64, 'pixel-portrait-frame--away')}
        </div>

        <div class="duel-counter-msg">
          ¡<strong>${escapeHtml(rivalProfile.name)}</strong> usa <strong>${escapeHtml(getHissatsuDisplayName(rivalTech))}</strong>! ¿Responder?
        </div>

        <div class="duel-counter-timer-wrap">
          <div class="duel-counter-bar-track">
            <div class="duel-counter-bar-fill" data-role="counter-fill" style="width: 100%"></div>
          </div>
          <span class="duel-counter-seconds" data-role="counter-seconds">${(
            durationMs / 1000
          ).toFixed(1)}s</span>
        </div>

        <div class="duel-counter-actions">
          <button
            type="button"
            class="duel-btn duel-btn--tech duel-btn--counter-use"
            data-role="counter-use"
            ${primaryCounter ? '' : 'disabled'}
          >
            <span class="duel-btn-label">${
              primaryCounter
                ? `Usar ${escapeHtml(getHissatsuDisplayName(primaryCounter))}`
                : 'Usar Supertécnica'
            }</span>
            <span class="duel-btn-sub">${
              primaryCounter
                ? `${primaryCost} PT${primaryCost < primaryCounter.ptCost ? ' (🔥 -30%)' : ''}`
                : 'Sin PT o técnica'
            }</span>
          </button>

          <button type="button" class="duel-btn duel-btn--pass" data-role="counter-pass">
            <span class="duel-btn-label">Dejar pasar</span>
          </button>
        </div>
      </div>
    `;

    let settled = false;
    const finish = (chosenTech: Hissatsu | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      this.clearTimers();
      onRespond(chosenTech);
    };

    const useBtn = this.container.querySelector<HTMLButtonElement>('[data-role="counter-use"]');
    const passBtn = this.container.querySelector<HTMLButtonElement>('[data-role="counter-pass"]');
    const fillEl = this.container.querySelector<HTMLElement>('[data-role="counter-fill"]');
    const secEl = this.container.querySelector<HTMLElement>('[data-role="counter-seconds"]');

    useBtn?.addEventListener('click', () => {
      if (primaryCounter) {
        audioManager.playSfx('ui_confirm');
        finish(primaryCounter);
      }
    });
    passBtn?.addEventListener('click', () => {
      audioManager.playSfx('ui_cancel', 0.7);
      finish(null);
    });

    const startTime = performance.now();
    const tick = (now: number): void => {
      if (settled) {
        return;
      }
      const elapsed = now - startTime;
      const remaining = Math.max(0, durationMs - elapsed);
      const pct = (remaining / durationMs) * 100;

      if (fillEl) {
        fillEl.style.width = `${pct.toFixed(1)}%`;
      }
      if (secEl) {
        secEl.textContent = `${(remaining / 1000).toFixed(1)}s`;
      }

      if (remaining <= 0) {
        finish(null);
        return;
      }

      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  public showResult(
    attacker: PlayerProfile,
    defender: PlayerProfile,
    result: DuelResult,
    userWon: boolean,
    durationMs: number,
    onDone: () => void,
    usageResults: readonly HissatsuUseResult[] = [],
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const outcomeClass = userWon ? 'duel-result-card--win' : 'duel-result-card--lose';
    const atkWon = result.winner === 'attacker';
    const atkArrow =
      (result.attackerBreakdown?.elementMult ?? 1) > 1
        ? '<span class="elem-adv-badge elem-adv-badge--up">↑</span>'
        : (result.attackerBreakdown?.elementMult ?? 1) < 1
          ? '<span class="elem-adv-badge elem-adv-badge--down">↓</span>'
          : '';
    const defArrow =
      (result.defenderBreakdown?.elementMult ?? 1) > 1
        ? '<span class="elem-adv-badge elem-adv-badge--up">↑</span>'
        : (result.defenderBreakdown?.elementMult ?? 1) < 1
          ? '<span class="elem-adv-badge elem-adv-badge--down">↓</span>'
          : '';

    const bigNumbersHtml =
      result.attackerPower !== null && result.defenderPower !== null
        ? `
          <div class="duel-big-clash" data-role="big-clash-numbers">
            <div class="duel-big-side duel-big-side--home ${atkWon ? 'is-winner' : 'is-loser'}">
              ${renderPixelPortraitHtml(attacker, 48, 'pixel-portrait-frame--home')}
              <div class="duel-big-meta">
                <span class="duel-big-name">${escapeHtml(attacker.shortName)} ${atkArrow}</span>
                <span class="duel-big-move">${formatChoiceLabel(result.attackerChoice)}</span>
              </div>
              <div class="duel-big-num">${result.attackerPower}</div>
            </div>
            <span class="duel-big-vs">VS</span>
            <div class="duel-big-side duel-big-side--away ${!atkWon ? 'is-winner' : 'is-loser'}">
              <div class="duel-big-num">${result.defenderPower}</div>
              <div class="duel-big-meta duel-big-meta--right">
                <span class="duel-big-name">${defArrow} ${escapeHtml(defender.shortName)}</span>
                <span class="duel-big-move">${formatChoiceLabel(result.defenderChoice)}</span>
              </div>
              ${renderPixelPortraitHtml(defender, 48, 'pixel-portrait-frame--away')}
            </div>
          </div>
          <details class="duel-formula-details">
            <summary>Ver desglose técnico</summary>
            <div class="duel-formula-body">
              <div><strong>${escapeHtml(attacker.shortName)}:</strong> ${escapeHtml(result.attackerBreakdown?.detailText ?? '')}</div>
              <div><strong>${escapeHtml(defender.shortName)}:</strong> ${escapeHtml(result.defenderBreakdown?.detailText ?? '')}</div>
            </div>
          </details>
        `
        : result.reason === 'AFK_TIMEOUT'
          ? `
          <div class="duel-result-matchup">
            ${renderPixelPortraitHtml(attacker, 48, 'pixel-portrait-frame--home')}
            <span class="duel-choice-tag duel-choice-tag--home">${escapeHtml(attacker.shortName)}: ${result.winner === 'attacker' ? '✓ Victoria auto' : '⏱ Tiempo agotado'}</span>
            <span class="duel-choice-sep">vs</span>
            <span class="duel-choice-tag duel-choice-tag--away">${escapeHtml(defender.shortName)}: ${result.winner === 'defender' ? '✓ Victoria auto' : '⏱ Tiempo agotado'}</span>
            ${renderPixelPortraitHtml(defender, 48, 'pixel-portrait-frame--away')}
          </div>
        `
          : `
          <div class="duel-result-matchup">
            ${renderPixelPortraitHtml(attacker, 48, 'pixel-portrait-frame--home')}
            <span class="duel-choice-tag duel-choice-tag--home">${escapeHtml(attacker.shortName)}: ${formatChoiceLabel(result.attackerChoice)}</span>
            <span class="duel-choice-sep">vs</span>
            <span class="duel-choice-tag duel-choice-tag--away">${escapeHtml(defender.shortName)}: ${formatChoiceLabel(result.defenderChoice)}</span>
            ${renderPixelPortraitHtml(defender, 48, 'pixel-portrait-frame--away')}
          </div>
        `;

    this.container.innerHTML = `
      <div class="duel-result-card ${outcomeClass}">
        ${bigNumbersHtml}
        <div class="duel-result-summary">${escapeHtml(result.summaryText)}</div>
        ${renderUsageFeedbackHtml(usageResults)}
      </div>
    `;

    const hasEvolution = usageResults.some((item) => item.evolved);
    const displayTime = hasEvolution ? Math.max(durationMs, 2600) : durationMs;

    let settled = false;
    const finishNow = (): void => {
      if (settled) return;
      settled = true;
      this.close();
      onDone();
    };
    this.container.querySelector('.duel-result-card')?.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement | null)?.closest('details')) return;
      finishNow();
    });
    this.timeoutId = window.setTimeout(finishNow, displayTime);
  }

  public showShotResult(
    shooter: PlayerProfile,
    keeper: PlayerProfile,
    result: ShotDuelResult,
    userWon: boolean,
    durationMs: number,
    onDone: () => void,
    usageResults: readonly HissatsuUseResult[] = [],
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const outcomeClass = userWon ? 'duel-result-card--win' : 'duel-result-card--lose';
    const shooterArrow =
      result.shooterBreakdown.elementMult > 1
        ? '<span class="elem-adv-badge elem-adv-badge--up">↑</span>'
        : result.shooterBreakdown.elementMult < 1
          ? '<span class="elem-adv-badge elem-adv-badge--down">↓</span>'
          : '';
    const keeperArrow =
      result.keeperBreakdown.elementMult > 1
        ? '<span class="elem-adv-badge elem-adv-badge--up">↑</span>'
        : result.keeperBreakdown.elementMult < 1
          ? '<span class="elem-adv-badge elem-adv-badge--down">↓</span>'
          : '';

    this.container.innerHTML = `
      <div class="duel-result-card ${outcomeClass}">
        <div class="duel-big-clash" data-role="big-clash-numbers">
          <div class="duel-big-side duel-big-side--home ${result.isGoal ? 'is-winner' : 'is-loser'}">
            ${renderPixelPortraitHtml(shooter, 48, 'pixel-portrait-frame--home')}
            <div class="duel-big-meta">
              <span class="duel-big-name">${escapeHtml(shooter.shortName)} ${shooterArrow}</span>
              <span class="duel-big-move">${formatShotChoiceLabel(result.shooterChoice, '⚽ Tiro Normal')}</span>
            </div>
            <div class="duel-big-num">${result.shotPower}</div>
          </div>
          <span class="duel-big-vs">VS</span>
          <div class="duel-big-side duel-big-side--away ${!result.isGoal ? 'is-winner' : 'is-loser'}">
            <div class="duel-big-num">${result.catchPower}</div>
            <div class="duel-big-meta duel-big-meta--right">
              <span class="duel-big-name">${keeperArrow} ${escapeHtml(keeper.shortName)}</span>
              <span class="duel-big-move">${formatShotChoiceLabel(result.keeperChoice, '🧤 Parada Normal')}</span>
            </div>
            ${renderPixelPortraitHtml(keeper, 48, 'pixel-portrait-frame--away')}
          </div>
        </div>
        <div class="duel-result-summary">${escapeHtml(result.summaryText)}</div>
        <details class="duel-formula-details">
          <summary>Ver desglose técnico</summary>
          <div class="duel-formula-body">
            <div><strong>${escapeHtml(shooter.shortName)}:</strong> ${escapeHtml(result.shooterBreakdown.detailText)}</div>
            <div><strong>${escapeHtml(keeper.shortName)}:</strong> ${escapeHtml(result.keeperBreakdown.detailText)}</div>
          </div>
        </details>
        ${renderUsageFeedbackHtml(usageResults)}
      </div>
    `;

    const hasEvolution = usageResults.some((item) => item.evolved);
    const displayTime = hasEvolution ? Math.max(durationMs, 2600) : durationMs;

    let settled = false;
    const finishNow = (): void => {
      if (settled) return;
      settled = true;
      this.close();
      onDone();
    };
    this.container.querySelector('.duel-result-card')?.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement | null)?.closest('details')) return;
      finishNow();
    });
    this.timeoutId = window.setTimeout(finishNow, displayTime);
  }

  public close(): void {
    this.clearTimers();
    this.container.classList.remove('is-open');
    this.container.innerHTML = '';
  }

  private renderDecisionTimerHtml(durationMs: number): string {
    const secs = Math.max(1, Math.ceil(durationMs / 1000));
    return `
      <div class="duel-decision-timer" data-role="decision-timer">
        <span class="duel-decision-label">⏱ Elige acción</span>
        <div class="duel-decision-bar-track">
          <div class="duel-decision-bar-fill" data-role="decision-fill" style="width: 100%"></div>
        </div>
        <span class="duel-decision-seconds" data-role="decision-seconds">${secs}s</span>
      </div>
    `;
  }

  private startDecisionTimer(durationMs: number, onTimeout: () => void): void {
    const timerEl = this.container.querySelector<HTMLElement>('[data-role="decision-timer"]');
    const fillEl = this.container.querySelector<HTMLElement>('[data-role="decision-fill"]');
    const secEl = this.container.querySelector<HTMLElement>('[data-role="decision-seconds"]');
    const startTime = performance.now();

    const tick = (now: number): void => {
      const elapsed = now - startTime;
      const remaining = Math.max(0, durationMs - elapsed);
      const pct = (remaining / Math.max(1, durationMs)) * 100;
      const secsLeft = Math.ceil(remaining / 1000);

      if (fillEl) {
        fillEl.style.width = `${pct.toFixed(1)}%`;
      }
      if (secEl) {
        secEl.textContent = `${secsLeft}s`;
      }
      if (timerEl) {
        timerEl.classList.toggle('is-warning', secsLeft <= 7 && secsLeft > 4);
        timerEl.classList.toggle('is-urgent', secsLeft <= 4);
      }

      if (remaining <= 0) {
        this.rafId = null;
        onTimeout();
        return;
      }

      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  private clearTimers(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.timeoutId !== null) {
      window.clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
  }
}
