import './style.css';
import Phaser from 'phaser';
import { defaultAccountStore } from './core/accountStore';
import { defaultHissatsuProgress } from './core/hissatsuProgress';
import { getHalfDurationSeconds, loadMatchDurationMode } from './core/matchTypes';
import {
  createCustomPvpMatch,
  loadRomDatabase,
  loadRomSpriteManifest,
} from './data/romDatabase';
import type { RomDatabase } from './data/romDatabase';
import { MatchScene } from './scenes/MatchScene';
import { AppShell } from './ui/AppShell';
import { Cutscene3DOverlay } from './ui/Cutscene3DOverlay';
import { DuelOverlay } from './ui/DuelOverlay';
import { TopScreenHud } from './ui/TopScreenHud';

const menuRootEl = document.getElementById('app-menu-root');
const matchRootEl = document.getElementById('app-match-root');
const topScreenEl = document.getElementById('ds-top-screen');
const fieldControlsEl = document.getElementById('ds-field-controls');
const furyPanelEl = document.getElementById('ds-fury-panel');
const duelOverlayEl = document.getElementById('ds-duel-overlay');
const cutsceneOverlayEl = document.getElementById('ds-cutscene-overlay');

if (!menuRootEl || !matchRootEl || !topScreenEl || !duelOverlayEl || !cutsceneOverlayEl) {
  throw new Error('Faltan contenedores raíz del DOM para el menú o el partido.');
}

// Precargar la base de datos y el manifiesto de sprites en paralelo al arranque
const romDbPromise = loadRomDatabase();
const spriteManifestPromise = loadRomSpriteManifest();
let loadedRomDb: RomDatabase | null = null;

const topHud = new TopScreenHud(
  topScreenEl,
  {
    homeName: 'RAIMON',
    awayName: 'SELECCIÓN',
    homeScore: 0,
    awayScore: 0,
    remainingSeconds: getHalfDurationSeconds(loadMatchDurationMode()),
    half: 1,
    statusText: 'Cargando base de datos real de Inazuma Eleven 2...',
    presetId: 'balanced',
    tactic: 'balanced',
  },
  fieldControlsEl,
  furyPanelEl,
);

const duelOverlay = new DuelOverlay(duelOverlayEl);
const cutsceneOverlay = new Cutscene3DOverlay(cutsceneOverlayEl);
const bottomScreenEl = document.getElementById('ds-bottom-screen');

let game: Phaser.Game | null = null;

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__ie2AccountStore = defaultAccountStore;
}

const syncCanvasSize = (): void => {
  if (!game || !bottomScreenEl || matchRootEl.hidden) {
    return;
  }
  const nextWidth = Math.floor(bottomScreenEl.clientWidth);
  const nextHeight = Math.floor(bottomScreenEl.clientHeight);
  if (
    nextWidth > 0 &&
    nextHeight > 0 &&
    (nextWidth !== game.scale.width || nextHeight !== game.scale.height)
  ) {
    game.scale.resize(nextWidth, nextHeight);
  }
};

const ensurePhaserGame = (): Phaser.Game => {
  if (game) {
    return game;
  }

  const initialWidth = Math.max(640, Math.floor(bottomScreenEl?.clientWidth ?? 0));
  const initialHeight = Math.max(480, Math.floor(bottomScreenEl?.clientHeight ?? 0));

  const config: Phaser.Types.Core.GameConfig = {
    type: Phaser.AUTO,
    parent: 'ds-bottom-screen',
    width: initialWidth,
    height: initialHeight,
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

  game = new Phaser.Game(config);
  game.registry.set('topHud', topHud);
  game.registry.set('duelOverlay', duelOverlay);
  game.registry.set('cutsceneOverlay', cutsceneOverlay);
  game.registry.set('romDbPromise', romDbPromise);
  game.registry.set('spriteManifestPromise', spriteManifestPromise);

  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__ie2Game = game;
  }

  return game;
};

const appShell = new AppShell(menuRootEl, defaultAccountStore, ({ squadIndex, rivalPresetId }) => {
  const account = defaultAccountStore.getActiveAccount();
  const squad = account?.squads[squadIndex];
  if (!account || !squad) {
    return;
  }

  const setup = createCustomPvpMatch(loadedRomDb, squad, rivalPresetId, {
    playerProgressManager: defaultHissatsuProgress,
    trainingByRomId: defaultAccountStore.getTrainingMap(),
    extraHissatsuByRomId: defaultAccountStore.getExtraHissatsuMap(),
    bonusLevelsByRomId: defaultAccountStore.getBonusLevelsMap(),
  });

  appShell.hide();
  matchRootEl.hidden = false;

  const activeGame = ensurePhaserGame();
  const callbacks = {
    onMatchFinished: (homeScore: number, awayScore: number, participatedRomIds: readonly number[]) =>
      defaultAccountStore.recordMatchOutcome(homeScore, awayScore, participatedRomIds, squad.level),
    onReturnToMenu: () => {
      const activeScene = activeGame.scene.getScene('MatchScene') as MatchScene | undefined;
      activeScene?.pauseForMenu();
      matchRootEl.hidden = true;
      appShell.show('play');
    },
  };

  window.requestAnimationFrame(() => {
    syncCanvasSize();
  });

  const scene = activeGame.scene.getScene('MatchScene') as MatchScene | undefined;
  if (scene && scene.scene.isActive()) {
    scene.launchMatch(setup, callbacks);
  } else {
    activeGame.registry.set('pendingLaunch', { setup, callbacks });
  }
});

void Promise.all([romDbPromise, spriteManifestPromise]).then(([db, manifest]) => {
  loadedRomDb = db;
  appShell.setRomAssets(db, manifest);
});

if (bottomScreenEl) {
  // Evitar menú contextual del navegador para usar clic derecho + arrastrar como cámara libre
  bottomScreenEl.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });

  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => {
      syncCanvasSize();
    });
    observer.observe(bottomScreenEl);
  }
}
