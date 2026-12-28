import './style.css';
import Phaser from 'phaser';
import { MatchScene } from './scenes/MatchScene';
import { DuelOverlay } from './ui/DuelOverlay';
import { TopScreenHud } from './ui/TopScreenHud';

const topScreenEl = document.getElementById('ds-top-screen');
if (!topScreenEl) {
  throw new Error('No se encontró el contenedor #ds-top-screen.');
}

const duelOverlayEl = document.getElementById('ds-duel-overlay');
if (!duelOverlayEl) {
  throw new Error('No se encontró el contenedor #ds-duel-overlay.');
}

const topHud = new TopScreenHud(topScreenEl, {
  homeName: 'RAIMON',
  awayName: 'RIVAL',
  homeScore: 0,
  awayScore: 0,
  remainingSeconds: 30 * 60,
  statusText: 'Arrastra con clic izquierdo desde tu jugador azul para trazar su ruta.',
});

const duelOverlay = new DuelOverlay(duelOverlayEl);

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'ds-bottom-screen',
  width: '100%',
  height: '100%',
  backgroundColor: '#1b4d24',
  render: {
    antialias: true,
  },
  scale: {
    mode: Phaser.Scale.RESIZE,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  scene: [MatchScene],
};

const game = new Phaser.Game(config);
game.registry.set('topHud', topHud);
game.registry.set('duelOverlay', duelOverlay);

const bottomScreenEl = document.getElementById('ds-bottom-screen');
if (bottomScreenEl && typeof ResizeObserver !== 'undefined') {
  const observer = new ResizeObserver((entries) => {
    const entry = entries[0];
    if (!entry) {
      return;
    }
    const nextWidth = Math.floor(entry.contentRect.width);
    const nextHeight = Math.floor(entry.contentRect.height);
    if (
      nextWidth > 0 &&
      nextHeight > 0 &&
      (nextWidth !== game.scale.width || nextHeight !== game.scale.height)
    ) {
      game.scale.resize(nextWidth, nextHeight);
    }
  });
  observer.observe(bottomScreenEl);
}
