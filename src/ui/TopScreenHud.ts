import type { Element, PlayerProfile } from '../core/duelEngine';
import { formatMatchClock } from '../core/matchTypes';

export interface TopScreenHudState {
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
  remainingSeconds: number;
  statusText: string;
}

const ELEMENT_META: Record<Element, { label: string; cssClass: string }> = {
  AIRE: { label: 'Aire', cssClass: 'el--aire' },
  BOSQUE: { label: 'Bosque', cssClass: 'el--bosque' },
  FUEGO: { label: 'Fuego', cssClass: 'el--fuego' },
  MONTANA: { label: 'Montaña', cssClass: 'el--montana' },
};

export class TopScreenHud {
  private readonly rootEl: HTMLElement;
  private readonly homeScoreEl: HTMLElement;
  private readonly awayScoreEl: HTMLElement;
  private readonly timerEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly homeDuelCardEl: HTMLElement;
  private readonly awayDuelCardEl: HTMLElement;

  constructor(container: HTMLElement, initialState: TopScreenHudState) {
    this.rootEl = container;
    container.innerHTML = `
      <div class="hud-top-bar">
        <div class="hud-team hud-team--home">
          <span class="hud-team-badge"></span>
          <span class="hud-team-name">${initialState.homeName}</span>
          <span class="hud-score" data-role="home-score">${initialState.homeScore}</span>
        </div>

        <div class="hud-clock">
          <span class="hud-clock-label">TIME LIMIT</span>
          <span class="hud-clock-value" data-role="timer">${formatMatchClock(initialState.remainingSeconds)}</span>
        </div>

        <div class="hud-team hud-team--away">
          <span class="hud-score" data-role="away-score">${initialState.awayScore}</span>
          <span class="hud-team-name">${initialState.awayName}</span>
          <span class="hud-team-badge"></span>
        </div>
      </div>

      <div class="hud-vs-drawer" aria-label="Zona de enfrentamiento VS">
        <div class="hud-vs-stage">
          <div class="hud-vs-card hud-vs-card--home" data-role="duel-home"></div>
          <div class="hud-vs-emblem" aria-label="Enfrentamiento VS">VS</div>
          <div class="hud-vs-card hud-vs-card--away" data-role="duel-away"></div>
        </div>

        <div class="hud-status-strip">
          <span class="hud-status-dot"></span>
          <span data-role="status-text">${initialState.statusText}</span>
        </div>
      </div>
    `;

    this.homeScoreEl = this.requireElement(container, '[data-role="home-score"]');
    this.awayScoreEl = this.requireElement(container, '[data-role="away-score"]');
    this.timerEl = this.requireElement(container, '[data-role="timer"]');
    this.statusEl = this.requireElement(container, '[data-role="status-text"]');
    this.homeDuelCardEl = this.requireElement(container, '[data-role="duel-home"]');
    this.awayDuelCardEl = this.requireElement(container, '[data-role="duel-away"]');
  }

  public setScore(home: number, away: number): void {
    this.homeScoreEl.textContent = String(home);
    this.awayScoreEl.textContent = String(away);
  }

  public setTime(remainingSeconds: number): void {
    this.timerEl.textContent = formatMatchClock(remainingSeconds);
  }

  public setStatus(text: string): void {
    this.statusEl.textContent = text;
  }

  public setDuelExpanded(active: boolean): void {
    this.rootEl.classList.toggle('is-duel-active', active);
  }

  public showDuel(
    homeFighter: PlayerProfile,
    awayFighter: PlayerProfile,
    statusText: string,
    homeRoleTag = 'ATACANTE',
    awayRoleTag = 'DEFENSOR',
  ): void {
    this.updateDuelStats(homeFighter, awayFighter, homeRoleTag, awayRoleTag);
    this.setStatus(statusText);
    this.setDuelExpanded(true);
  }

  public updateDuelStats(
    homeFighter: PlayerProfile,
    awayFighter: PlayerProfile,
    homeRoleTag = 'ATACANTE',
    awayRoleTag = 'DEFENSOR',
  ): void {
    this.homeDuelCardEl.innerHTML = this.renderFighterMarkup(homeFighter, homeRoleTag);
    this.awayDuelCardEl.innerHTML = this.renderFighterMarkup(awayFighter, awayRoleTag);
  }

  public hideDuel(): void {
    this.setDuelExpanded(false);
  }

  private renderFighterMarkup(profile: PlayerProfile, roleTag: string): string {
    const { stats } = profile;
    const elementMeta = ELEMENT_META[profile.element];
    const pePct = stats.maxPe > 0 ? Math.round((stats.pe / stats.maxPe) * 100) : 0;
    const ptPct = stats.maxPt > 0 ? Math.round((stats.pt / stats.maxPt) * 100) : 0;

    return `
      <div class="hud-fighter-header">
        <span class="hud-fighter-name">${profile.name}</span>
        <span class="hud-fighter-meta">
          <span class="hud-level-pill">Nv. ${stats.level}</span>
          <span class="hud-element-pill ${elementMeta.cssClass}">${elementMeta.label}</span>
          <span class="hud-role-tag">${roleTag}</span>
        </span>
      </div>
      <div class="hud-bars">
        <div class="hud-bar-row">
          <span class="hud-bar-label hud-bar-label--pe">PE</span>
          <div class="hud-bar-track">
            <div class="hud-bar-fill hud-bar-fill--pe" style="width: ${pePct}%"></div>
          </div>
          <span class="hud-bar-num">${stats.pe}/${stats.maxPe}</span>
        </div>
        <div class="hud-bar-row">
          <span class="hud-bar-label hud-bar-label--pt">PT</span>
          <div class="hud-bar-track">
            <div class="hud-bar-fill hud-bar-fill--pt" style="width: ${ptPct}%"></div>
          </div>
          <span class="hud-bar-num">${stats.pt}/${stats.maxPt}</span>
        </div>
      </div>
    `;
  }

  private requireElement(root: HTMLElement, selector: string): HTMLElement {
    const element = root.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`No se encontró el elemento del HUD: ${selector}`);
    }
    return element;
  }
}
