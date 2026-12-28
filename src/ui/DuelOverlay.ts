import { getAffordableHissatsu } from '../core/duelEngine';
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

const ELEMENT_LABELS: Record<Element, { label: string; cssClass: string }> = {
  AIRE: { label: 'Aire', cssClass: 'el--aire' },
  BOSQUE: { label: 'Bosque', cssClass: 'el--bosque' },
  FUEGO: { label: 'Fuego', cssClass: 'el--fuego' },
  MONTANA: { label: 'Montaña', cssClass: 'el--montana' },
};

function formatChoiceLabel(choice: DuelChoice): string {
  if (choice.action === 'SUPERTECNICA' && choice.hissatsu) {
    return `⚡ ${choice.hissatsu.name}`;
  }
  return choice.action === 'IZQUIERDA' ? '◀ Izquierda' : 'Derecha ▶';
}

function formatShotChoiceLabel(choice: ShotChoice, defaultLabel: string): string {
  if (choice.isHissatsu && choice.hissatsu) {
    return `🔥 ${choice.hissatsu.name}`;
  }
  return defaultLabel;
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

    const techListHtml = matchingTechs
      .map((tech) => {
        const canAfford = userProfile.stats.pt >= tech.ptCost;
        const elMeta = ELEMENT_LABELS[tech.element];
        return `
          <button
            type="button"
            class="duel-tech-item"
            data-tech-id="${tech.id}"
            ${canAfford ? '' : 'disabled'}
          >
            <span class="duel-tech-main">
              <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
              <span class="duel-tech-name">${tech.name}</span>
            </span>
            <span class="duel-tech-meta">
              <span class="duel-tech-power">Pot. ${tech.basePower}</span>
              <span class="duel-tech-cost">${tech.ptCost} PT</span>
            </span>
          </button>
        `;
      })
      .join('');

    this.container.innerHTML = `
      <div class="duel-dock">
        <div class="duel-tech-drawer" data-role="tech-drawer" hidden>
          <div class="duel-tech-drawer-title">${drawerTitle}</div>
          <div class="duel-tech-list">
            ${techListHtml || '<div class="duel-tech-empty">Sin técnicas disponibles</div>'}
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
                ? `${affordableTechs[0].ptCost} PT`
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
      .map((tech) => {
        const canAfford = shooter.stats.pt >= tech.ptCost;
        const elMeta = ELEMENT_LABELS[tech.element];
        return `
          <button
            type="button"
            class="duel-tech-item"
            data-shot-tech-id="${tech.id}"
            ${canAfford ? '' : 'disabled'}
          >
            <span class="duel-tech-main">
              <span class="hud-element-pill ${elMeta.cssClass}">${elMeta.label}</span>
              <span class="duel-tech-name">${tech.name}</span>
            </span>
            <span class="duel-tech-meta">
              <span class="duel-tech-power">Pot. ${tech.basePower}</span>
              <span class="duel-tech-cost">${tech.ptCost} PT</span>
            </span>
          </button>
        `;
      })
      .join('');

    this.container.innerHTML = `
      <div class="duel-dock">
        <div class="duel-tech-drawer" data-role="shot-drawer" hidden>
          <div class="duel-tech-drawer-title">Supertécnicas de Tiro contra ${keeper.shortName}</div>
          <div class="duel-tech-list">
            ${techListHtml || '<div class="duel-tech-empty">Sin tiros especiales</div>'}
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
                ? `${affordableShots[0].name} (${affordableShots[0].ptCost} PT)`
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
        <div class="duel-counter-msg">
          ¡<strong>${rivalProfile.name}</strong> usa <strong>${rivalTech.name}</strong>! ¿Responder?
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
              primaryCounter ? `Usar ${primaryCounter.name}` : 'Usar Supertécnica'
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
                ${attacker.shortName}
                <span class="duel-power-stat">[${result.attackerBreakdown?.keyStatTag ?? ''}]</span>
                → <strong>${result.attackerPower}</strong>
              </div>
              ${
                result.attackerBreakdown
                  ? `<div class="duel-power-detail">${result.attackerBreakdown.detailText}</div>`
                  : ''
              }
            </div>
            <span class="duel-power-vs">VS</span>
            <div class="duel-power-box duel-power-box--away">
              <div class="duel-power-main">
                ${defender.shortName}
                <span class="duel-power-stat">[${result.defenderBreakdown?.keyStatTag ?? ''}]</span>
                → <strong>${result.defenderPower}</strong>
              </div>
              ${
                result.defenderBreakdown
                  ? `<div class="duel-power-detail">${result.defenderBreakdown.detailText}</div>`
                  : ''
              }
            </div>
          </div>
        `
        : '';

    this.container.innerHTML = `
      <div class="duel-result-card ${outcomeClass}">
        <div class="duel-result-matchup">
          <span class="duel-choice-tag duel-choice-tag--home">${attacker.shortName}: ${formatChoiceLabel(result.attackerChoice)}</span>
          <span class="duel-choice-sep">vs</span>
          <span class="duel-choice-tag duel-choice-tag--away">${defender.shortName}: ${formatChoiceLabel(result.defenderChoice)}</span>
        </div>
        ${powerHtml}
        <div class="duel-result-summary">${result.summaryText}</div>
      </div>
    `;

    this.timeoutId = window.setTimeout(() => {
      this.close();
      onDone();
    }, durationMs);
  }

  public showShotResult(
    shooter: PlayerProfile,
    keeper: PlayerProfile,
    result: ShotDuelResult,
    userWon: boolean,
    durationMs: number,
    onDone: () => void,
  ): void {
    this.clearTimers();
    this.container.classList.add('is-open');

    const outcomeClass = userWon ? 'duel-result-card--win' : 'duel-result-card--lose';

    this.container.innerHTML = `
      <div class="duel-result-card ${outcomeClass}">
        <div class="duel-result-matchup">
          <span class="duel-choice-tag duel-choice-tag--home">${shooter.shortName}: ${formatShotChoiceLabel(result.shooterChoice, '⚽ Tiro Normal')}</span>
          <span class="duel-choice-sep">vs</span>
          <span class="duel-choice-tag duel-choice-tag--away">${keeper.shortName}: ${formatShotChoiceLabel(result.keeperChoice, '🧤 Parada Normal')}</span>
        </div>
        <div class="duel-result-powers">
          <div class="duel-power-box duel-power-box--home">
            <div class="duel-power-main">
              ${shooter.shortName}
              <span class="duel-power-stat">[${result.shooterBreakdown.keyStatTag}]</span>
              → <strong>${result.shotPower}</strong>
            </div>
            <div class="duel-power-detail">${result.shooterBreakdown.detailText}</div>
          </div>
          <span class="duel-power-vs">VS</span>
          <div class="duel-power-box duel-power-box--away">
            <div class="duel-power-main">
              ${keeper.shortName}
              <span class="duel-power-stat">[${result.keeperBreakdown.keyStatTag}]</span>
              → <strong>${result.catchPower}</strong>
            </div>
            <div class="duel-power-detail">${result.keeperBreakdown.detailText}</div>
          </div>
        </div>
        <div class="duel-result-summary">${result.summaryText}</div>
      </div>
    `;

    this.timeoutId = window.setTimeout(() => {
      this.close();
      onDone();
    }, durationMs);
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
