import './style.css';
import Phaser from 'phaser';
import { loadRomDatabase, loadRomSpriteManifest } from './data/romDatabase';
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

// Precargar la base de datos y el manifiesto de sprites en paralelo al arranque de Phaser
const romDbPromise = loadRomDatabase();
const spriteManifestPromise = loadRomSpriteManifest();

const topHud = new TopScreenHud(topScreenEl, {
  homeName: 'RAIMON',
  awayName: 'SELECCIÓN',
  homeScore: 0,
  awayScore: 0,
  remainingSeconds: 30 * 60,
  statusText: 'Cargando base de datos real de Inazuma Eleven 2...',
  presetId: 'balanced',
});

const duelOverlay = new DuelOverlay(duelOverlayEl);

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'ds-bottom-screen',
  width: '100%',
  height: '100%',
  backgroundColor: '#1b4d24',
  pixelArt: true,
  roundPixels: true,
  render: {
    pixelArt: true,
    antialias: false,
    roundPixels: true,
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
game.registry.set('romDbPromise', romDbPromise);
game.registry.set('spriteManifestPromise', spriteManifestPromise);

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__ie2Game = game;
}

const bottomScreenEl = document.getElementById('ds-bottom-screen');
if (bottomScreenEl) {
  // Evitar menú contextual del navegador para usar clic derecho + arrastrar como cámara libre
  bottomScreenEl.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });

  if (typeof ResizeObserver !== 'undefined') {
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
}
