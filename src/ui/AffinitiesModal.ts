import { audioManager } from '../core/audioManager';
import { getElementAdvantage, getElementMultiplier } from '../core/duelEngine';
import type { Element } from '../core/duelEngine';
import { renderElementIconHtml, renderElementPillHtml } from './romUiIcons';

interface ElementVisualMeta {
  readonly id: Element;
  readonly label: string;
  readonly icon: string;
  readonly cssClass: string;
  readonly beats: Element;
  readonly beatsLabel: string;
}

const ELEMENTS_ORDER: readonly ElementVisualMeta[] = [
  { id: 'AIRE', label: 'Aire', icon: '🌪️', cssClass: 'el--aire', beats: 'MONTANA', beatsLabel: 'Montaña' },
  { id: 'MONTANA', label: 'Montaña', icon: '⛰️', cssClass: 'el--montana', beats: 'FUEGO', beatsLabel: 'Fuego' },
  { id: 'FUEGO', label: 'Fuego', icon: '🔥', cssClass: 'el--fuego', beats: 'BOSQUE', beatsLabel: 'Bosque' },
  { id: 'BOSQUE', label: 'Bosque', icon: '🌿', cssClass: 'el--bosque', beats: 'AIRE', beatsLabel: 'Aire' },
];

const MODAL_ID = 'ie2-affinities-modal';

function buildMatrixHtml(): string {
  const headerCells = ELEMENTS_ORDER.map(
    (col) => `
      <th scope="col">
        ${renderElementPillHtml(col.id)}
      </th>
    `,
  ).join('');

  const bodyRows = ELEMENTS_ORDER.map((row) => {
    const cells = ELEMENTS_ORDER.map((col) => {
      const adv = getElementAdvantage(row.id, col.id);
      const mult = getElementMultiplier(row.id, col.id);
      if (adv === 'advantage') {
        return `<td class="aff-cell aff-cell--up"><span class="aff-tag aff-tag--up">▲ VENTAJA</span><small>×${mult.toFixed(1)}</small></td>`;
      }
      if (adv === 'disadvantage') {
        return `<td class="aff-cell aff-cell--down"><span class="aff-tag aff-tag--down">▼ DESV.</span><small>×${mult.toFixed(1)}</small></td>`;
      }
      return `<td class="aff-cell aff-cell--neutral"><span class="aff-tag aff-tag--neutral">= NEUTRO</span><small>×1.0</small></td>`;
    }).join('');

    return `
      <tr>
        <th scope="row">
          ${renderElementPillHtml(row.id)}
        </th>
        ${cells}
      </tr>
    `;
  }).join('');

  return `
    <table class="aff-matrix" aria-label="Matriz de afinidades elementales">
      <thead>
        <tr>
          <th scope="col" class="aff-corner">Atacante \\ Rival</th>
          ${headerCells}
        </tr>
      </thead>
      <tbody>
        ${bodyRows}
      </tbody>
    </table>
  `;
}

export function closeAffinitiesModal(): void {
  const existing = document.getElementById(MODAL_ID);
  if (existing) {
    existing.remove();
  }
}

export function openAffinitiesModal(): void {
  closeAffinitiesModal();
  audioManager.playSfx('ui_nav', 0.85);

  const backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'aff-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Cuadro de afinidades elementales y reglas de duelo');

  backdrop.innerHTML = `
    <div class="aff-modal-card" data-role="affinities-modal-card">
      <header class="aff-modal-header">
        <div>
          <span class="aff-modal-kicker">GUÍA TÁCTICA · INAZUMA ELEVEN 2</span>
          <h2 class="aff-modal-title">Afinidades Elementales y Reglas de Duelo</h2>
        </div>
        <button type="button" class="aff-close-btn" data-action="CLOSE_AFFINITIES" aria-label="Cerrar cuadro de afinidades">
          ✕ Cerrar
        </button>
      </header>

      <div class="aff-modal-grid">
        <section class="aff-cycle-panel">
          <h3 class="aff-section-title">Ciclo elemental (qué gana a qué)</h3>
          <div class="aff-cycle-diagram" aria-label="Aire vence a Montaña, Montaña vence a Fuego, Fuego vence a Bosque, Bosque vence a Aire">
            <svg class="aff-cycle-svg" viewBox="0 0 320 220" aria-hidden="true">
              <defs>
                <marker id="aff-arrow-aire" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
                </marker>
                <marker id="aff-arrow-montana" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
                </marker>
                <marker id="aff-arrow-fuego" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#fb7185" />
                </marker>
                <marker id="aff-arrow-bosque" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#4ade80" />
                </marker>
              </defs>
              <!-- Aire (arriba) -> Montaña (derecha) -->
              <path d="M 196 42 Q 248 52 260 88" fill="none" stroke="#38bdf8" stroke-width="3.5" stroke-linecap="round" marker-end="url(#aff-arrow-aire)" />
              <!-- Montaña (derecha) -> Fuego (abajo) -->
              <path d="M 260 132 Q 248 168 196 178" fill="none" stroke="#f59e0b" stroke-width="3.5" stroke-linecap="round" marker-end="url(#aff-arrow-montana)" />
              <!-- Fuego (abajo) -> Bosque (izquierda) -->
              <path d="M 124 178 Q 72 168 60 132" fill="none" stroke="#fb7185" stroke-width="3.5" stroke-linecap="round" marker-end="url(#aff-arrow-fuego)" />
              <!-- Bosque (izquierda) -> Aire (arriba) -->
              <path d="M 60 88 Q 72 52 124 42" fill="none" stroke="#4ade80" stroke-width="3.5" stroke-linecap="round" marker-end="url(#aff-arrow-bosque)" />
            </svg>

            <div class="aff-node aff-node--top el--aire">
              <strong>${renderElementIconHtml('AIRE', 16)} Aire</strong>
              <span>Vence a Montaña</span>
            </div>
            <div class="aff-node aff-node--right el--montana">
              <strong>${renderElementIconHtml('MONTANA', 16)} Montaña</strong>
              <span>Vence a Fuego</span>
            </div>
            <div class="aff-node aff-node--bottom el--fuego">
              <strong>${renderElementIconHtml('FUEGO', 16)} Fuego</strong>
              <span>Vence a Bosque</span>
            </div>
            <div class="aff-node aff-node--left el--bosque">
              <strong>${renderElementIconHtml('BOSQUE', 16)} Bosque</strong>
              <span>Vence a Aire</span>
            </div>
            <div class="aff-center-badge">
              <span>×1.2</span>
              <small>VENTAJA</small>
            </div>
          </div>

          <div class="aff-mult-pills">
            <span class="aff-mult-pill aff-mult-pill--up">▲ Ventaja: <strong>×1.20 (+20%)</strong></span>
            <span class="aff-mult-pill aff-mult-pill--down">▼ Desventaja: <strong>×0.80 (-20%)</strong></span>
            <span class="aff-mult-pill aff-mult-pill--stab">★ Mismo elem. (STAB): <strong>×1.10 (+10%)</strong></span>
          </div>
        </section>

        <section class="aff-matrix-panel">
          <h3 class="aff-section-title">Matriz rápida (Fila ataca a Columna)</h3>
          ${buildMatrixHtml()}

          <div class="aff-rules-box">
            <h3 class="aff-section-title">Reglas clave de duelos y PT</h3>
            <ul class="aff-rules-list">
              <li><strong>Regate vs Bloqueo (campo):</strong> lados opuestos pasa el regateador; mismo lado o supertécnica decide por potencia. <strong>PT justo:</strong> si pierdes el duelo de campo, <strong>no gastas PT</strong>.</li>
              <li><strong>Tiro, Bloqueo [B] y Portería (POR):</strong> las técnicas <strong>[B]</strong> interceptan y debilitan el tiro; <strong>[L]</strong> dispara desde lejos (con caída por distancia). <strong>Tirador y POR siempre gastan PT</strong>.</li>
              <li><strong>Cadena de Pases y Furia (5 s):</strong> cada pase único sin repetir jugador suma <strong>+0,5 %</strong> en ataque y <strong>+0,10 %</strong> en robo; al <strong>10.º pase único</strong> salta Furia automática (<strong>-30 % PT</strong>, <strong>+12 %</strong> vel. y pot.).</li>
              <li><strong>Control competitivo:</strong> cámara lenta manual (<code>Tab</code>/<code>C</code>: 5 s máx. / 15 s recarga), <strong>20 s</strong> anti-AFK en duelos y <strong>6 s</strong> anti-camping en portero.</li>
            </ul>
          </div>
        </section>
      </div>
    </div>
  `;

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      cleanup();
    }
  };

  const cleanup = (): void => {
    window.removeEventListener('keydown', onKeyDown, true);
    audioManager.playSfx('ui_cancel', 0.7);
    backdrop.remove();
  };

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) {
      cleanup();
    }
  });
  backdrop
    .querySelector<HTMLButtonElement>('[data-action="CLOSE_AFFINITIES"]')
    ?.addEventListener('click', cleanup);

  window.addEventListener('keydown', onKeyDown, true);
  document.body.appendChild(backdrop);
}
