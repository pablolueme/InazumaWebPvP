import {
  getAffordableHissatsu,
  getEffectiveHissatsuPower,
  getHissatsuDisplayName,
  getHissatsuEvolutionBonus,
} from '../core/duelEngine';
import type {
  DuelChoice,
  DuelResult,
  Element,
  Hissatsu,
  HissatsuType,
  PlayerProfile,
  ShotChoice,
  ShotDuelResult,
} from '../core/duelEngine';
import type { HissatsuUseResult } from '../core/hissatsuProgress';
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
    return `🔥 ${escapeHtml(getHissatsuDisplayName(choice.hissatsu))}`;
  }
  return defaultLabel;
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
  tech: Hissatsu,
  canAfford: boolean,
  dataAttrName: 'data-tech-id' | 'data-shot-tech-id' | 'data-keeper-tech-id',
): string {
  const elMeta = ELEMENT_LABELS[tech.element];
  const displayName = escapeHtml(getHissatsuDisplayName(tech));
  const evoBonus = getHissatsuEvolutionBonus(tech);
  const effectivePower = getEffectiveHissatsuPower(tech);
  const powerHtml =
    evoBonus > 0
      ? `<span class="duel-tech-power">Pot. ${effectivePower} <span class="duel-tech-evo-bonus">(+${evoBonus})</span></span>`
      : `<span class="duel-tech-power">Pot. ${effectivePower}</span>`;

  return `
    <button
      type="button"
      class="duel-tech-item"
      ${dataAttrName}="${escapeHtml(tech.id)}"
      ${canAfford ? '' : 'disabled'}
    >
      <span class="duel-tech-main">
        <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
        <span class="duel-tech-text">
          <span class="duel-tech-name">${displayName}</span>
          ${renderTechUsageTag(tech)}
        </span>
      </span>
      <span class="duel-tech-meta">
        ${powerHtml}
        <span class="duel-tech-cost">${tech.ptCost} PT</span>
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

export interface GoalCelebrationOptions {
  readonly scorer: PlayerProfile;
  readonly homeTeamName: string;
  readonly awayTeamName: string;
  readonly homeScore: number;
  readonly awayScore: number;
  readonly isHomeGoal: boolean;
  readonly shotTechName?: string;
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
    techType: Extract<HissatsuType, 'REGATE' | 'BLOQUEO'>,
    onChoose: (choice: DuelChoice) => void,
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const matchingTechs = userProfile.hissatsu.filter((tech) => tech.type === techType);
    const affordableTechs = getAffordableHissatsu(userProfile, techType);
    const hasAffordableTech = affordableTechs.length > 0;
    let hissatsuMenuOpen = false;

    const drawerTitle =
      techType === 'REGATE' ? 'Supertécnicas de Regate' : 'Supertécnicas de Bloqueo';
    const rolePrompt = techType === 'REGATE' ? 'Elige regate' : 'Elige defensa';
    const elMeta = ELEMENT_LABELS[userProfile.element];

    const techListHtml = matchingTechs
      .map((tech) => renderTechButtonHtml(tech, userProfile.stats.pt >= tech.ptCost, 'data-tech-id'))
      .join('');

    this.container.innerHTML = `
      <div class="duel-dock">
        <div class="duel-tech-drawer" data-role="tech-drawer" hidden>
          <div class="duel-tech-drawer-title">${drawerTitle}</div>
          <div class="duel-tech-list">
            ${techListHtml || '<div class="duel-tech-empty">Sin técnicas disponibles</div>'}
          </div>
        </div>

        <div class="duel-actor-bar">
          ${renderPixelPortraitHtml(userProfile, 48, 'pixel-portrait-frame--home')}
          <div class="duel-actor-info">
            <div class="duel-actor-top">
              <span class="duel-actor-name">${escapeHtml(userProfile.name)}</span>
              <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
              <span class="duel-actor-prompt">${rolePrompt}</span>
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
                ? `${affordableTechs.length} disp. (desde ${Math.min(...affordableTechs.map((t) => t.ptCost))} PT)`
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

    leftBtn?.addEventListener('click', () => onChoose({ action: 'IZQUIERDA' }));
    rightBtn?.addEventListener('click', () => onChoose({ action: 'DERECHA' }));

    techToggleBtn?.addEventListener('click', () => {
      if (!techDrawer) {
        return;
      }
      hissatsuMenuOpen = !hissatsuMenuOpen;
      techDrawer.hidden = !hissatsuMenuOpen;
      techToggleBtn.classList.toggle('is-active', hissatsuMenuOpen);
    });

    const techButtons = this.container.querySelectorAll<HTMLButtonElement>('[data-tech-id]');
    techButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const techId = btn.dataset.techId;
        const selected = matchingTechs.find((t) => t.id === techId);
        if (selected && userProfile.stats.pt >= selected.ptCost) {
          onChoose({ action: 'SUPERTECNICA', hissatsu: selected });
        }
      });
    });
  }

  public openShotMenu(
    shooter: PlayerProfile,
    keeper: PlayerProfile,
    onChoose: (choice: ShotChoice) => void,
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const shotTechs = shooter.hissatsu.filter((tech) => tech.type === 'TIRO');
    const affordableShots = getAffordableHissatsu(shooter, 'TIRO');
    const hasAffordableShot = affordableShots.length > 0;
    let drawerOpen = false;

    const techListHtml = shotTechs
      .map((tech) =>
        renderTechButtonHtml(tech, shooter.stats.pt >= tech.ptCost, 'data-shot-tech-id'),
      )
      .join('');

    this.container.innerHTML = `
      <div class="duel-dock">
        <div class="duel-tech-drawer" data-role="shot-drawer" hidden>
          <div class="duel-tech-drawer-title">Supertécnicas de Tiro contra ${escapeHtml(keeper.shortName)}</div>
          <div class="duel-tech-list">
            ${techListHtml || '<div class="duel-tech-empty">Sin tiros especiales</div>'}
          </div>
        </div>

        <div class="duel-actor-bar duel-actor-bar--versus">
          <div class="duel-actor-side">
            ${renderPixelPortraitHtml(shooter, 48, 'pixel-portrait-frame--home')}
            <div class="duel-actor-info">
              <span class="duel-actor-name">${escapeHtml(shooter.shortName)}</span>
              <span class="duel-actor-sub">Tir ${shooter.stats.tiro} · ${shooter.stats.pt} PT</span>
            </div>
          </div>
          <span class="duel-mini-vs">VS</span>
          <div class="duel-actor-side duel-actor-side--away">
            <div class="duel-actor-info duel-actor-info--right">
              <span class="duel-actor-name">${escapeHtml(keeper.shortName)}</span>
              <span class="duel-actor-sub">Def ${keeper.stats.defensa} · POR</span>
            </div>
            ${renderPixelPortraitHtml(keeper, 48, 'pixel-portrait-frame--away')}
          </div>
        </div>

        <div class="duel-counter-actions">
          <button type="button" class="duel-btn duel-btn--side" data-action="TIRO_NORMAL">
            <span class="duel-btn-icon">⚽</span>
            <span class="duel-btn-label">Tiro Normal</span>
          </button>

          <button
            type="button"
            class="duel-btn duel-btn--tech"
            data-action="TIRO_TECH"
            ${hasAffordableShot ? '' : 'disabled'}
          >
            <span class="duel-btn-icon">🔥</span>
            <span class="duel-btn-label">Supertécnica de Tiro</span>
            <span class="duel-btn-sub">${
              hasAffordableShot
                ? `${escapeHtml(getHissatsuDisplayName(affordableShots[0]))} (${affordableShots[0].ptCost} PT)`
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
    const techToggleBtn = this.container.querySelector<HTMLButtonElement>(
      '[data-action="TIRO_TECH"]',
    );
    const shotDrawer = this.container.querySelector<HTMLElement>('[data-role="shot-drawer"]');

    normalBtn?.addEventListener('click', () => onChoose({ isHissatsu: false }));

    techToggleBtn?.addEventListener('click', () => {
      if (!shotDrawer) {
        return;
      }
      drawerOpen = !drawerOpen;
      shotDrawer.hidden = !drawerOpen;
      techToggleBtn.classList.toggle('is-active', drawerOpen);
    });

    const techButtons = this.container.querySelectorAll<HTMLButtonElement>('[data-shot-tech-id]');
    techButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const techId = btn.dataset.shotTechId;
        const selected = shotTechs.find((t) => t.id === techId);
        if (selected && shooter.stats.pt >= selected.ptCost) {
          onChoose({ isHissatsu: true, hissatsu: selected });
        }
      });
    });
  }

  public openKeeperMenu(
    keeper: PlayerProfile,
    shooter: PlayerProfile,
    shooterChoice: ShotChoice,
    onChoose: (choice: ShotChoice) => void,
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const catchTechs = keeper.hissatsu.filter((tech) => tech.type === 'PARADA');
    const affordableCatches = getAffordableHissatsu(keeper, 'PARADA');
    const hasAffordableCatch = affordableCatches.length > 0;
    let drawerOpen = false;

    const incomingShotLabel = formatShotChoiceLabel(shooterChoice, '⚽ Tiro Normal');
    const techListHtml = catchTechs
      .map((tech) =>
        renderTechButtonHtml(tech, keeper.stats.pt >= tech.ptCost, 'data-keeper-tech-id'),
      )
      .join('');

    this.container.innerHTML = `
      <div class="duel-dock">
        <div class="duel-tech-drawer" data-role="keeper-drawer" hidden>
          <div class="duel-tech-drawer-title">Supertécnicas de Parada de ${escapeHtml(keeper.shortName)}</div>
          <div class="duel-tech-list">
            ${techListHtml || '<div class="duel-tech-empty">Sin técnicas de parada</div>'}
          </div>
        </div>

        <div class="duel-actor-bar duel-actor-bar--versus duel-actor-bar--alert">
          <div class="duel-actor-side">
            ${renderPixelPortraitHtml(keeper, 48, 'pixel-portrait-frame--home')}
            <div class="duel-actor-info">
              <span class="duel-actor-name">${escapeHtml(keeper.shortName)} (POR)</span>
              <span class="duel-actor-sub">Def ${keeper.stats.defensa} · PT ${keeper.stats.pt}/${keeper.stats.maxPt}</span>
            </div>
          </div>
          <div class="duel-incoming-shot">
            <span class="duel-incoming-badge">¡TIRO RIVAL!</span>
            <span class="duel-incoming-name">${incomingShotLabel}</span>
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
                ? `${escapeHtml(getHissatsuDisplayName(affordableCatches[0]))} (${affordableCatches[0].ptCost} PT)`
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

    normalBtn?.addEventListener('click', () => onChoose({ isHissatsu: false }));

    techToggleBtn?.addEventListener('click', () => {
      if (!keeperDrawer) {
        return;
      }
      drawerOpen = !drawerOpen;
      keeperDrawer.hidden = !drawerOpen;
      techToggleBtn.classList.toggle('is-active', drawerOpen);
    });

    const techButtons = this.container.querySelectorAll<HTMLButtonElement>('[data-keeper-tech-id]');
    techButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const techId = btn.dataset.keeperTechId;
        const selected = catchTechs.find((t) => t.id === techId);
        if (selected && keeper.stats.pt >= selected.ptCost) {
          onChoose({ isHissatsu: true, hissatsu: selected });
        }
      });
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

    this.timeoutId = window.setTimeout(() => {
      this.close();
      onDone();
    }, durationMs);
  }

  public openCounterWindow(
    userProfile: PlayerProfile,
    rivalProfile: PlayerProfile,
    rivalTech: Hissatsu,
    counterType: Extract<HissatsuType, 'REGATE' | 'BLOQUEO'>,
    durationMs: number,
    onRespond: (counterTech: Hissatsu | null) => void,
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const affordableCounters = getAffordableHissatsu(userProfile, counterType);
    const primaryCounter = affordableCounters[0] ?? null;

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
              primaryCounter ? `${primaryCounter.ptCost} PT` : 'Sin PT o técnica'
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
        finish(primaryCounter);
      }
    });
    passBtn?.addEventListener('click', () => finish(null));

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
    const powerHtml =
      result.attackerPower !== null && result.defenderPower !== null
        ? `
          <div class="duel-result-powers">
            <div class="duel-power-box duel-power-box--home">
              <div class="duel-power-main">
                ${escapeHtml(attacker.shortName)}
                <span class="duel-power-stat">[${escapeHtml(result.attackerBreakdown?.keyStatTag ?? '')}]</span>
                → <strong>${result.attackerPower}</strong>
              </div>
              ${
                result.attackerBreakdown
                  ? `<div class="duel-power-detail">${escapeHtml(result.attackerBreakdown.detailText)}</div>`
                  : ''
              }
            </div>
            <span class="duel-power-vs">VS</span>
            <div class="duel-power-box duel-power-box--away">
              <div class="duel-power-main">
                ${escapeHtml(defender.shortName)}
                <span class="duel-power-stat">[${escapeHtml(result.defenderBreakdown?.keyStatTag ?? '')}]</span>
                → <strong>${result.defenderPower}</strong>
              </div>
              ${
                result.defenderBreakdown
                  ? `<div class="duel-power-detail">${escapeHtml(result.defenderBreakdown.detailText)}</div>`
                  : ''
              }
            </div>
          </div>
        `
        : '';

    this.container.innerHTML = `
      <div class="duel-result-card ${outcomeClass}">
        <div class="duel-result-matchup">
          ${renderPixelPortraitHtml(attacker, 48, 'pixel-portrait-frame--home')}
          <span class="duel-choice-tag duel-choice-tag--home">${escapeHtml(attacker.shortName)}: ${formatChoiceLabel(result.attackerChoice)}</span>
          <span class="duel-choice-sep">vs</span>
          <span class="duel-choice-tag duel-choice-tag--away">${escapeHtml(defender.shortName)}: ${formatChoiceLabel(result.defenderChoice)}</span>
          ${renderPixelPortraitHtml(defender, 48, 'pixel-portrait-frame--away')}
        </div>
        ${powerHtml}
        <div class="duel-result-summary">${escapeHtml(result.summaryText)}</div>
        ${renderUsageFeedbackHtml(usageResults)}
      </div>
    `;

    const hasEvolution = usageResults.some((item) => item.evolved);
    const displayTime = hasEvolution ? Math.max(durationMs, 3100) : durationMs;

    this.timeoutId = window.setTimeout(() => {
      this.close();
      onDone();
    }, displayTime);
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

    this.container.innerHTML = `
      <div class="duel-result-card ${outcomeClass}">
        <div class="duel-result-matchup">
          ${renderPixelPortraitHtml(shooter, 48, 'pixel-portrait-frame--home')}
          <span class="duel-choice-tag duel-choice-tag--home">${escapeHtml(shooter.shortName)}: ${formatShotChoiceLabel(result.shooterChoice, '⚽ Tiro Normal')}</span>
          <span class="duel-choice-sep">vs</span>
          <span class="duel-choice-tag duel-choice-tag--away">${escapeHtml(keeper.shortName)}: ${formatShotChoiceLabel(result.keeperChoice, '🧤 Parada Normal')}</span>
          ${renderPixelPortraitHtml(keeper, 48, 'pixel-portrait-frame--away')}
        </div>
        <div class="duel-result-powers">
          <div class="duel-power-box duel-power-box--home">
            <div class="duel-power-main">
              ${escapeHtml(shooter.shortName)}
              <span class="duel-power-stat">[${escapeHtml(result.shooterBreakdown.keyStatTag)}]</span>
              → <strong>${result.shotPower}</strong>
            </div>
            <div class="duel-power-detail">${escapeHtml(result.shooterBreakdown.detailText)}</div>
          </div>
          <span class="duel-power-vs">VS</span>
          <div class="duel-power-box duel-power-box--away">
            <div class="duel-power-main">
              ${escapeHtml(keeper.shortName)}
              <span class="duel-power-stat">[${escapeHtml(result.keeperBreakdown.keyStatTag)}]</span>
              → <strong>${result.catchPower}</strong>
            </div>
            <div class="duel-power-detail">${escapeHtml(result.keeperBreakdown.detailText)}</div>
          </div>
        </div>
        <div class="duel-result-summary">${escapeHtml(result.summaryText)}</div>
        ${renderUsageFeedbackHtml(usageResults)}
      </div>
    `;

    const hasEvolution = usageResults.some((item) => item.evolved);
    const displayTime = hasEvolution ? Math.max(durationMs, 3100) : durationMs;

    this.timeoutId = window.setTimeout(() => {
      this.close();
      onDone();
    }, displayTime);
  }

  public close(): void {
    this.clearTimers();
    this.container.classList.remove('is-open');
    this.container.innerHTML = '';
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
