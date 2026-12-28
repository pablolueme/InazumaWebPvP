import type * as ThreeNamespace from 'three';
import { loadCutsceneBackgroundMode } from './TopScreenHud';
import type { CutsceneBackgroundMode } from './TopScreenHud';

export type CutsceneBranch = 'main' | 'fail';

export interface CutscenePlayRequest {
  readonly animBaseId?: number | null;
  readonly hissatsuRomId?: number;
  readonly title: string;
  readonly subtitle?: string;
  readonly actorName?: string;
  readonly actorRomId?: number;
  readonly actorFaceId?: number;
  readonly actorIsGk?: boolean;
  readonly actorKit?: 'home' | 'away';
  readonly allyRomIds?: readonly number[];
  readonly opponentRomId?: number;
  readonly opponentKit?: 'home' | 'away';
  readonly opponentAllyRomIds?: readonly number[];
  readonly elementLabel?: string;
  readonly effectVariant?: number;
  readonly branch?: CutsceneBranch;
  readonly backgroundMode?: CutsceneBackgroundMode;
}

export interface CutsceneManifestEntry {
  readonly animBaseId: number;
  readonly romId: number;
  readonly name: string;
  readonly type: string;
  readonly fps: number;
  readonly masterFrames: number;
  readonly effectCount: number;
  readonly isVariantMode: boolean;
  readonly hasBall: boolean;
  readonly actorCount?: number;
  readonly hasDefender?: boolean;
  readonly hasOpponentTrack?: boolean;
  readonly hasKeeperFail?: boolean;
}

interface CutsceneManifestJson {
  readonly cutscenes: Readonly<Record<string, CutsceneManifestEntry>>;
  readonly romIdOverrides?: Readonly<
    Record<string, { readonly animBaseId: number; readonly effectVariant?: number }>
  >;
  readonly models3d?: readonly string[];
}

interface Players3DIndexJson {
  readonly bodies: Readonly<Record<string, string>>;
  /** romId -> [faceId, isGk(0|1)] */
  readonly players: Readonly<Record<string, readonly [number, number]>>;
}

interface ActorSlotSpec {
  readonly slot: string;
  readonly side: 'ally' | 'opponent';
  readonly roleIndex: number;
}

interface TimelineCut {
  readonly index: number;
  readonly cutNum: string;
  readonly branch?: string;
  readonly masterStart: number;
  readonly masterEnd: number;
  readonly camRange: readonly [number, number];
  readonly actorRange: readonly [number, number];
  readonly opponentRange: readonly [number, number] | null;
  readonly actorRanges?: Readonly<Record<string, readonly [number, number]>>;
  readonly ballRange: readonly [number, number] | null;
  readonly effectRanges: readonly (readonly [number, number] | null)[];
}

interface CutsceneCameraKey {
  readonly frame: number;
  readonly eye: readonly [number, number, number];
  readonly lookat: readonly [number, number, number];
  readonly rollTrans?: readonly [number, number, number];
}

interface BtaMaterialTrack {
  readonly scaleS?: number | readonly number[];
  readonly scaleT?: number | readonly number[];
  readonly rot?: number | readonly number[];
  readonly transS?: number | readonly number[];
  readonly transT?: number | readonly number[];
}

interface FxMaterialHint {
  readonly blendHint?: 'additive' | 'normal';
  readonly alphaMode?: 'opaque' | 'mask' | 'blend';
  readonly side?: 'double' | 'front' | 'back';
  readonly wrapS?: 'repeat' | 'mirrored' | 'clamp';
  readonly wrapT?: 'repeat' | 'mirrored' | 'clamp';
}

interface EffectLayerMeta {
  readonly index: number;
  readonly entryId: number;
  readonly file: string;
  readonly totalFrames: number;
  readonly bma?: {
    readonly materials?: Readonly<
      Record<
        string,
        {
          readonly diffuse?: readonly number[] | readonly (readonly number[])[];
          readonly alpha?: readonly number[];
        }
      >
    >;
  };
  readonly bta?: {
    readonly materials?: Readonly<Record<string, BtaMaterialTrack>>;
  };
  readonly btp?: {
    readonly materials?: Readonly<Record<string, readonly string[]>>;
  };
  readonly billboardNodes?: readonly string[];
  readonly billboardYNodes?: readonly string[];
  readonly fxMaterialHints?: Readonly<Record<string, FxMaterialHint>>;
}

interface CutsceneTracksJson {
  readonly meta: {
    readonly fps: number;
    readonly masterFrames: number;
    readonly defaultFovDeg?: number;
    readonly isVariantMode?: boolean;
    readonly variantGroups?: readonly (readonly number[])[] | null;
    readonly actorCount?: number;
    readonly hasKeeperFail?: boolean;
  };
  readonly assets: {
    readonly actorAnim: string;
    readonly ball: string | null;
  };
  readonly actors?: readonly ActorSlotSpec[];
  readonly timeline: readonly TimelineCut[];
  readonly branches?: Readonly<
    Record<
      string,
      {
        readonly masterFrames: number;
        readonly timeline: readonly TimelineCut[];
      }
    >
  > | null;
  readonly camera: readonly CutsceneCameraKey[];
  readonly effects: readonly EffectLayerMeta[];
  readonly effectTextures?: Readonly<Record<string, string>> | null;
}

const CUTSCENE_BASE_URL = '/assets/ie2/cutscenes';
const MODELS3D_BASE_URL = '/assets/ie2/models3d';

let manifestPromise: Promise<CutsceneManifestJson | null> | null = null;
let players3dIndexPromise: Promise<Players3DIndexJson | null> | null = null;
const tracksCache = new Map<number, CutsceneTracksJson | null>();

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function mapCutRange(range: readonly [number, number], offset: number): number {
  const [start, end] = range;
  return Math.min(end, start + Math.max(0, offset));
}

function sampleTrackNum(val: number | readonly number[] | undefined, frameInt: number, fallback: number): number {
  if (val === undefined) return fallback;
  if (typeof val === 'number') return val;
  if (val.length === 0) return fallback;
  return val[Math.min(val.length - 1, Math.max(0, frameInt))];
}

function mapWrapMode(
  THREE: typeof ThreeNamespace,
  mode?: 'repeat' | 'mirrored' | 'clamp',
): ThreeNamespace.Wrapping {
  if (mode === 'repeat') return THREE.RepeatWrapping;
  if (mode === 'mirrored') return THREE.MirroredRepeatWrapping;
  return THREE.ClampToEdgeWrapping;
}

function mapSideMode(
  THREE: typeof ThreeNamespace,
  side?: 'double' | 'front' | 'back',
): ThreeNamespace.Side {
  if (side === 'front') return THREE.FrontSide;
  if (side === 'back') return THREE.BackSide;
  return THREE.DoubleSide;
}

interface StadiumEnvironmentHandle {
  readonly group: ThreeNamespace.Group;
  readonly groundMesh: ThreeNamespace.Mesh;
  readonly textures: ThreeNamespace.Texture[];
}

/**
 * Construye un entorno de estadio/campo ligero y con estética pixel-art DS para las cinemáticas 3D:
 *  - Césped con franjas verdes y líneas blancas en `y = -0.15` con `FrontSide` (nunca tapa cámaras bajo el suelo).
 *  - Portería sutil al fondo, vallas perimetrales neutras y cielo nocturno/atardecer degradado con niebla suave.
 */
function buildStadiumEnvironment(
  THREE: typeof ThreeNamespace,
  hasFullSpaceBackdrop: boolean,
): StadiumEnvironmentHandle {
  const group = new THREE.Group();
  const textures: ThreeNamespace.Texture[] = [];

  // 1. Cielo degradado nocturno/estadio en esfera BackSide
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 4;
  skyCanvas.height = 128;
  const skyCtx = skyCanvas.getContext('2d');
  if (skyCtx) {
    const grad = skyCtx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0.0, '#040814');
    grad.addColorStop(0.38, '#0b1836');
    grad.addColorStop(0.56, '#173059');
    grad.addColorStop(0.64, '#1e3a5f');
    grad.addColorStop(0.74, '#0c1d22');
    grad.addColorStop(1.0, '#050c12');
    skyCtx.fillStyle = grad;
    skyCtx.fillRect(0, 0, 4, 128);
  }
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.needsUpdate = true;
  textures.push(skyTex);

  const skyGeo = new THREE.SphereGeometry(860, 20, 14);
  const skyMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.renderOrder = -20;
  group.add(skyMesh);

  // 2. Textura pixel-art del césped con franjas alternas y líneas blancas
  const turfCanvas = document.createElement('canvas');
  turfCanvas.width = 256;
  turfCanvas.height = 256;
  const ctx = turfCanvas.getContext('2d');
  if (ctx) {
    const stripes = 16;
    const stripeH = turfCanvas.height / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#1d5e29' : '#246f31';
      ctx.fillRect(0, i * stripeH, turfCanvas.width, stripeH);
    }
    // Textura sutil de briznas estilo DS
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let y = 0; y < 256; y += 8) {
      for (let x = (y % 16) / 2; x < 256; x += 16) {
        ctx.fillRect(x, y, 4, 2);
      }
    }
    // Líneas blancas del campo
    ctx.strokeStyle = 'rgba(241,245,249,0.78)';
    ctx.lineWidth = 3;
    ctx.strokeRect(16, 16, 224, 224);
    // Línea de mediocampo y círculo central
    ctx.beginPath();
    ctx.moveTo(16, 128);
    ctx.lineTo(240, 128);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(128, 128, 28, 0, Math.PI * 2);
    ctx.stroke();
    // Áreas superior e inferior
    ctx.strokeRect(72, 16, 112, 36);
    ctx.strokeRect(72, 204, 112, 36);
  }
  const turfTex = new THREE.CanvasTexture(turfCanvas);
  turfTex.magFilter = THREE.NearestFilter;
  turfTex.minFilter = THREE.NearestFilter;
  turfTex.generateMipmaps = false;
  turfTex.colorSpace = THREE.SRGBColorSpace;
  turfTex.needsUpdate = true;
  textures.push(turfTex);

  const groundGeo = new THREE.PlaneGeometry(520, 740);
  const groundMat = new THREE.MeshBasicMaterial({
    map: turfTex,
    side: THREE.FrontSide, // Nunca bloquea cámaras que bajen de y = 0
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(0, -0.18, 0);
  groundMesh.renderOrder = -10;
  groundMesh.visible = !hasFullSpaceBackdrop;
  group.add(groundMesh);

  // 3. Porterías sutiles al fondo (z = ±320) y vallas de estadio neutras
  if (!hasFullSpaceBackdrop) {
    const postMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
    const netMat = new THREE.MeshBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const buildGoal = (zPos: number, dir: number): void => {
      const g = new THREE.Group();
      const postGeo = new THREE.BoxGeometry(2.2, 36, 2.2);
      const crossGeo = new THREE.BoxGeometry(102, 2.2, 2.2);
      const leftPost = new THREE.Mesh(postGeo, postMat);
      leftPost.position.set(-50, 18, 0);
      const rightPost = new THREE.Mesh(postGeo, postMat);
      rightPost.position.set(50, 18, 0);
      const crossbar = new THREE.Mesh(crossGeo, postMat);
      crossbar.position.set(0, 36, 0);
      const backNet = new THREE.Mesh(new THREE.PlaneGeometry(100, 36), netMat);
      backNet.position.set(0, 18, dir * 18);
      g.add(leftPost, rightPost, crossbar, backNet);
      g.position.set(0, -0.15, zPos);
      group.add(g);
    };
    buildGoal(-325, -1);
    buildGoal(325, 1);

    // Gradas / vallas perimetrales oscuras para dar profundidad de estadio sin distraer
    const boardMat = new THREE.MeshBasicMaterial({ color: 0x0f1f36, side: THREE.FrontSide });
    const standsBack = new THREE.Mesh(new THREE.BoxGeometry(620, 48, 12), boardMat);
    standsBack.position.set(0, 22, -410);
    const standsFront = new THREE.Mesh(new THREE.BoxGeometry(620, 48, 12), boardMat);
    standsFront.position.set(0, 22, 410);
    const standsLeft = new THREE.Mesh(new THREE.BoxGeometry(12, 48, 820), boardMat);
    standsLeft.position.set(-310, 22, 0);
    const standsRight = new THREE.Mesh(new THREE.BoxGeometry(12, 48, 820), boardMat);
    standsRight.position.set(310, 22, 0);
    group.add(standsBack, standsFront, standsLeft, standsRight);

    // 4 focos de estadio altos (brillo discreto en el horizonte nocturno)
    const lampMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.65,
      fog: false,
    });
    const lampGeo = new THREE.BoxGeometry(28, 10, 4);
    for (const [lx, lz] of [
      [-260, -395],
      [260, -395],
      [-260, 395],
      [260, 395],
    ]) {
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.position.set(lx, 175, lz);
      lamp.lookAt(0, 0, 0);
      group.add(lamp);
    }
  }

  return { group, groundMesh, textures };
}

export class Cutscene3DOverlay {
  private readonly container: HTMLElement;
  private isPlaying = false;
  private activeStopper: (() => void) | null = null;
  private manifestCache: CutsceneManifestJson | null = null;
  private playersIndexCache: Players3DIndexJson | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    void this.loadManifest();
    void this.loadPlayers3DIndex();
  }

  public isActive(): boolean {
    return this.isPlaying;
  }

  public async loadManifest(): Promise<CutsceneManifestJson | null> {
    if (manifestPromise !== null) {
      const m = await manifestPromise;
      this.manifestCache = m;
      return m;
    }
    manifestPromise = (async () => {
      try {
        const res = await fetch(`${CUTSCENE_BASE_URL}/manifest.json`, { cache: 'no-cache' });
        if (!res.ok) {
          return null;
        }
        const parsed = (await res.json()) as CutsceneManifestJson;
        this.manifestCache = parsed;
        return parsed;
      } catch {
        return null;
      }
    })();
    return manifestPromise;
  }

  public async loadPlayers3DIndex(): Promise<Players3DIndexJson | null> {
    if (players3dIndexPromise !== null) {
      const idx = await players3dIndexPromise;
      this.playersIndexCache = idx;
      return idx;
    }
    players3dIndexPromise = (async () => {
      try {
        const res = await fetch(`${MODELS3D_BASE_URL}/players_index.json`, { cache: 'no-cache' });
        if (!res.ok) {
          return null;
        }
        const parsed = (await res.json()) as Players3DIndexJson;
        this.playersIndexCache = parsed;
        return parsed;
      } catch {
        return null;
      }
    })();
    return players3dIndexPromise;
  }

  public resolveManifestEntry(
    animBaseId?: number | null,
    hissatsuRomId?: number,
  ): { animId: number; effectVariant: number; entry: CutsceneManifestEntry } | null {
    const manifest = this.manifestCache;
    if (!manifest) return null;
    let targetAnimId = animBaseId ?? null;
    let effectVariant = 0;

    if (hissatsuRomId !== undefined) {
      const ov = manifest.romIdOverrides?.[String(hissatsuRomId)];
      if (ov) {
        targetAnimId = ov.animBaseId;
        if (ov.effectVariant !== undefined) {
          effectVariant = ov.effectVariant;
        }
      }
    }
    if (!targetAnimId) return null;
    const entry = manifest.cutscenes[String(targetAnimId)];
    if (!entry) return null;
    return { animId: targetAnimId, effectVariant, entry };
  }

  public skipCurrent(): void {
    this.activeStopper?.();
  }

  /**
   * Resuelve los módulos 3D reales del jugador (`body` + `head_<faceId>`),
   * SIN fallback silencioso a Axel Blaze.
   */
  private resolveModularActorParts(
    romId?: number,
    kit: 'home' | 'away' = 'home',
    overrideFaceId?: number,
    overrideIsGk?: boolean,
  ): { bodyUrl: string; headUrl: string | null; faceId: number | null; isGk: boolean } {
    const idx = this.playersIndexCache;
    const entry = romId !== undefined ? idx?.players[String(romId)] : undefined;

    const faceId = overrideFaceId ?? entry?.[0] ?? null;
    const isGk = overrideIsGk ?? Boolean(entry?.[1]);
    const bodyKey = `${kit}_${isGk ? 'gk' : 'field'}`;
    const bodyRel = idx?.bodies?.[bodyKey] ?? `bodies/body_${bodyKey}.glb`;
    const bodyUrl = `${MODELS3D_BASE_URL}/${bodyRel}`;
    const headUrl = faceId !== null ? `${MODELS3D_BASE_URL}/heads/head_${faceId}.glb` : null;

    if (headUrl === null && romId !== undefined) {
      console.warn(`[Cutscene3DOverlay] Sin módulo 3D de cabeza para romId=${romId}`);
    }

    return { bodyUrl, headUrl, faceId, isGk };
  }

  private async loadTracks(animBaseId: number): Promise<CutsceneTracksJson | null> {
    if (tracksCache.has(animBaseId)) {
      return tracksCache.get(animBaseId) ?? null;
    }
    try {
      const res = await fetch(`${CUTSCENE_BASE_URL}/${animBaseId}/tracks.json`, { cache: 'no-cache' });
      if (!res.ok) {
        tracksCache.set(animBaseId, null);
        return null;
      }
      const parsed = (await res.json()) as CutsceneTracksJson;
      tracksCache.set(animBaseId, parsed);
      return parsed;
    } catch {
      tracksCache.set(animBaseId, null);
      return null;
    }
  }

  /**
   * Reproduce una cinemática 3D real con ensamblaje modular en runtime para los 1 739 jugadores,
   * soporte multi-actor (dobles/triples), ramas `main`/`fail` de portero y fondo de estadio/negro.
   */
  public async play(request: CutscenePlayRequest): Promise<boolean> {
    const [manifest] = await Promise.all([this.loadManifest(), this.loadPlayers3DIndex()]);
    if (!manifest) {
      return false;
    }

    const resolved = this.resolveManifestEntry(request.animBaseId, request.hissatsuRomId);
    if (!resolved) {
      return false;
    }

    const targetAnimId = resolved.animId;
    const effectVariant = request.effectVariant ?? resolved.effectVariant;

    const tracks = await this.loadTracks(targetAnimId);
    if (!tracks || !tracks.timeline.length) {
      return false;
    }

    const requestedBranch: CutsceneBranch = request.branch ?? 'main';
    const failBranch = requestedBranch === 'fail' ? tracks.branches?.fail : undefined;
    const activeTimeline = failBranch?.timeline?.length ? failBranch.timeline : tracks.timeline;
    const masterTotal = Math.max(1, failBranch?.masterFrames ?? tracks.meta.masterFrames);
    const effectiveBranch: CutsceneBranch = failBranch ? 'fail' : 'main';
    const bgMode: CutsceneBackgroundMode = request.backgroundMode ?? loadCutsceneBackgroundMode();

    if (this.isPlaying) {
      this.skipCurrent();
    }

    const primaryParts = this.resolveModularActorParts(
      request.actorRomId,
      request.actorKit ?? 'home',
      request.actorFaceId,
      request.actorIsGk,
    );

    const baseDir = `${CUTSCENE_BASE_URL}/${targetAnimId}`;
    this.isPlaying = true;
    this.container.hidden = false;
    this.container.classList.add('is-open');
    const kickerSub = request.subtitle ? ` · ${request.subtitle}` : '';
    this.container.innerHTML = `
      <div
        class="cutscene3d-stage"
        data-role="cutscene-3d"
        data-anim-id="${targetAnimId}"
        data-branch="${effectiveBranch}"
        data-bg-mode="${bgMode}"
        data-actor-rom-id="${request.actorRomId ?? ''}"
        data-actor-face-id="${primaryParts.faceId ?? ''}"
        data-actor-count="${tracks.meta.actorCount ?? 1}"
      >
        <div class="cutscene3d-canvas-wrap" data-role="cutscene-canvas-wrap"></div>
        <div class="cutscene3d-banner">
          <div class="cutscene3d-banner-kicker">${escapeHtml(request.actorName ?? 'SUPERTÉCNICA')}${request.elementLabel ? ` · ${escapeHtml(request.elementLabel)}` : ''}${escapeHtml(kickerSub)}</div>
          <div class="cutscene3d-banner-title">⚡ ${escapeHtml(request.title)}</div>
        </div>
        <button type="button" class="cutscene3d-skip-btn" data-action="CUTSCENE_SKIP">
          ⏭ Saltar (Espacio / Clic)
        </button>
      </div>
    `;

    const canvasWrap = this.container.querySelector<HTMLElement>('[data-role="cutscene-canvas-wrap"]');
    const skipBtn = this.container.querySelector<HTMLButtonElement>('[data-action="CUTSCENE_SKIP"]');
    const stageEl = this.container.querySelector<HTMLElement>('[data-role="cutscene-3d"]');

    if (!canvasWrap) {
      this.cleanupDom();
      return false;
    }

    let THREE: typeof ThreeNamespace;
    let GLTFLoaderCtor: new () => {
      loadAsync(url: string): Promise<{
        scene: ThreeNamespace.Group;
        animations: ThreeNamespace.AnimationClip[];
      }>;
    };

    try {
      const [threeMod, gltfMod] = await Promise.all([
        import('three'),
        import('three/examples/jsm/loaders/GLTFLoader.js'),
      ]);
      THREE = threeMod;
      GLTFLoaderCtor = gltfMod.GLTFLoader;
    } catch {
      this.cleanupDom();
      return false;
    }

    return new Promise<boolean>((resolve) => {
      let finished = false;
      let rafId: number | null = null;
      let renderer: ThreeNamespace.WebGLRenderer | null = null;
      let scene: ThreeNamespace.Scene | null = null;
      const loadedTextures: ThreeNamespace.Texture[] = [];
      let resizeObserver: ResizeObserver | null = null;

      const finish = (): void => {
        if (finished) {
          return;
        }
        finished = true;
        this.activeStopper = null;
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        window.removeEventListener('keydown', onKeyDown, true);
        resizeObserver?.disconnect();

        for (const tex of loadedTextures) {
          tex.dispose();
        }
        if (scene) {
          scene.traverse((obj) => {
            const mesh = obj as ThreeNamespace.Mesh;
            if (!mesh.isMesh) return;
            mesh.geometry?.dispose();
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const mat of mats) {
              if (!mat) continue;
              const std = mat as ThreeNamespace.MeshBasicMaterial;
              std.map?.dispose();
              mat.dispose();
            }
          });
        }
        if (renderer) {
          renderer.dispose();
          renderer.domElement.remove();
          renderer = null;
        }

        this.cleanupDom();
        resolve(true);
      };

      this.activeStopper = finish;

      const onKeyDown = (ev: KeyboardEvent): void => {
        if (ev.code === 'Space' || ev.code === 'Escape' || ev.code === 'Enter') {
          ev.preventDefault();
          ev.stopPropagation();
          finish();
        }
      };

      window.addEventListener('keydown', onKeyDown, true);
      skipBtn?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        finish();
      });
      stageEl?.addEventListener('click', () => finish());

      const startRender = async (): Promise<void> => {
        const width = Math.max(320, canvasWrap.clientWidth || 640);
        const height = Math.max(240, canvasWrap.clientHeight || 420);

        scene = new THREE.Scene();
        scene.background = new THREE.Color(bgMode === 'stadium' ? 0x071022 : 0x000000);

        const camera = new THREE.PerspectiveCamera(
          tracks.meta.defaultFovDeg ?? 40,
          width / height,
          0.5,
          2000,
        );

        renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.NoToneMapping;
        canvasWrap.appendChild(renderer.domElement);

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            if (!renderer) return;
            const w = Math.max(320, canvasWrap.clientWidth);
            const h = Math.max(240, canvasWrap.clientHeight);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h);
          });
          resizeObserver.observe(canvasWrap);
        }

        scene.add(new THREE.AmbientLight(0xffffff, 2.25));
        const keyLight = new THREE.DirectionalLight(0xfff4e0, 1.35);
        keyLight.position.set(40, 90, 60);
        scene.add(keyLight);
        const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.7);
        rimLight.position.set(-40, 30, -50);
        scene.add(rimLight);

        const gltfLoader = new GLTFLoaderCtor();
        const texLoader = new THREE.TextureLoader();

        const configureNdsTexture = (
          tex: ThreeNamespace.Texture | null | undefined,
          hint?: FxMaterialHint,
        ): void => {
          if (!tex) return;
          tex.magFilter = THREE.NearestFilter;
          tex.minFilter = THREE.NearestFilter;
          tex.generateMipmaps = false;
          tex.colorSpace = THREE.SRGBColorSpace;
          if (hint?.wrapS) {
            tex.wrapS = mapWrapMode(THREE, hint.wrapS);
          }
          if (hint?.wrapT) {
            tex.wrapT = mapWrapMode(THREE, hint.wrapT);
          }
          tex.needsUpdate = true;
        };

        // Seleccionar capas de efecto activas
        let activeEffectsMeta: EffectLayerMeta[];
        if (tracks.meta.isVariantMode) {
          const groups = tracks.meta.variantGroups;
          if (groups && groups.length > 0) {
            const chosenIndices = groups[Math.min(effectVariant, groups.length - 1)] ?? groups[0];
            const indexSet = new Set(chosenIndices);
            activeEffectsMeta = tracks.effects.filter((e) => indexSet.has(e.index));
          } else {
            const chosen = tracks.effects[Math.min(effectVariant, Math.max(0, tracks.effects.length - 1))];
            activeEffectsMeta = chosen ? [chosen] : [];
          }
        } else {
          activeEffectsMeta = [...tracks.effects];
        }

        // Detectar si el efecto ya incluye un escenario espacial/túnel completo (ej. Muro dimensional)
        const hasFullSpaceBackdrop = activeEffectsMeta.some((em) =>
          Object.keys(em.fxMaterialHints ?? {}).some((mname) =>
            /space_cylind|space_bg|stop_bg|universe|galaxy|dome/i.test(mname),
          ),
        );

        let stadiumEnv: StadiumEnvironmentHandle | null = null;
        if (bgMode === 'stadium') {
          scene.fog = new THREE.FogExp2(0x081326, 0.0014);
          stadiumEnv = buildStadiumEnvironment(THREE, hasFullSpaceBackdrop);
          scene.add(stadiumEnv.group);
          loadedTextures.push(...stadiumEnv.textures);
        }

        // Resolver lista de actores (1, 2 o 3 aliados + rival si aplica) con módulos 3D reales
        const actorsSpec: readonly ActorSlotSpec[] = tracks.actors?.length
          ? tracks.actors
          : [
              { slot: '__primary__', side: 'ally', roleIndex: 0 },
              ...(activeTimeline.some((c) => c.opponentRange !== null)
                ? [{ slot: '__opponent__', side: 'opponent' as const, roleIndex: 0 }]
                : []),
            ];

        const allyKit = request.actorKit ?? 'home';
        const oppKit = request.opponentKit ?? (allyKit === 'home' ? 'away' : 'home');
        const allyRoster: (number | undefined)[] = [
          request.actorRomId,
          ...(request.allyRomIds ?? []),
        ];
        const oppRoster: (number | undefined)[] = [
          request.opponentRomId,
          ...(request.opponentAllyRomIds ?? []),
        ];

        const actorsToAssemble: {
          readonly spec: ActorSlotSpec;
          readonly bodyUrl: string;
          readonly headUrl: string | null;
        }[] = [];

        for (const spec of actorsSpec) {
          if (spec.side === 'ally') {
            const rid = allyRoster[spec.roleIndex] ?? request.actorRomId;
            const isPrimary = spec.roleIndex === 0;
            const parts = this.resolveModularActorParts(
              rid,
              allyKit,
              isPrimary ? request.actorFaceId : undefined,
              isPrimary ? request.actorIsGk : undefined,
            );
            actorsToAssemble.push({
              spec,
              bodyUrl: parts.bodyUrl,
              headUrl: parts.headUrl,
            });
          } else if (request.opponentRomId !== undefined || spec.roleIndex > 0) {
            const rid = oppRoster[spec.roleIndex] ?? request.opponentRomId;
            if (rid !== undefined) {
              const parts = this.resolveModularActorParts(rid, oppKit);
              actorsToAssemble.push({
                spec,
                bodyUrl: parts.bodyUrl,
                headUrl: parts.headUrl,
              });
            }
          }
        }

        // Ensamblaje modular en runtime: cuerpo (22 huesos) + cabeza/cara ligada al mismo Skeleton
        const assembleActor = async (
          bodyUrl: string,
          headUrl: string | null,
        ): Promise<ThreeNamespace.Group> => {
          const [bodyGltf, headGltf] = await Promise.all([
            gltfLoader.loadAsync(bodyUrl),
            headUrl ? gltfLoader.loadAsync(headUrl) : Promise.resolve(null),
          ]);
          const bodyRoot = bodyGltf.scene;
          if (headGltf) {
            let bodySkeleton: ThreeNamespace.Skeleton | null = null;
            bodyRoot.traverse((obj) => {
              const sm = obj as ThreeNamespace.SkinnedMesh;
              if (sm.isSkinnedMesh && sm.skeleton && !bodySkeleton) {
                bodySkeleton = sm.skeleton;
              }
            });
            const headMeshes: ThreeNamespace.SkinnedMesh[] = [];
            headGltf.scene.traverse((obj) => {
              const sm = obj as ThreeNamespace.SkinnedMesh;
              if (sm.isSkinnedMesh) {
                headMeshes.push(sm);
              }
            });
            for (const hm of headMeshes) {
              hm.removeFromParent();
              if (bodySkeleton) {
                hm.bind(bodySkeleton, hm.bindMatrix);
              }
              bodyRoot.add(hm);
            }
          }
          return bodyRoot;
        };

        const texEntries = Object.entries(tracks.effectTextures ?? {});
        const [assembledActors, actorAnimGltf, ballGltf, loadedEffectsGltf, loadedTexPairs] =
          await Promise.all([
            Promise.all(actorsToAssemble.map((a) => assembleActor(a.bodyUrl, a.headUrl))),
            gltfLoader.loadAsync(`${baseDir}/${tracks.assets.actorAnim}`),
            tracks.assets.ball
              ? gltfLoader.loadAsync(`${baseDir}/${tracks.assets.ball}`)
              : Promise.resolve(null),
            Promise.all(activeEffectsMeta.map((em) => gltfLoader.loadAsync(`${baseDir}/${em.file}`))),
            Promise.all(
              texEntries.map(async ([tname, relPath]): Promise<[string, ThreeNamespace.Texture]> => {
                const tex = await texLoader.loadAsync(`${baseDir}/${relPath}`);
                configureNdsTexture(tex);
                tex.flipY = false;
                loadedTextures.push(tex);
                return [tname, tex];
              }),
            ),
          ]);

        if (finished || !scene || !renderer) {
          return;
        }

        const fxTexturesByName = new Map<string, ThreeNamespace.Texture>(loadedTexPairs);

        const prepareChar = (root: ThreeNamespace.Object3D): void => {
          root.traverse((obj) => {
            const mesh = obj as ThreeNamespace.Mesh;
            if (!mesh.isMesh) return;
            mesh.frustumCulled = false;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const mat of mats) {
              const std = mat as ThreeNamespace.MeshStandardMaterial;
              if (!std) continue;
              configureNdsTexture(std.map);
              if (std.name && std.name.includes('no00')) {
                std.visible = false;
              }
              std.needsUpdate = true;
            }
          });
        };

        // 1. Actores ensamblados
        interface ActiveActorRuntime {
          readonly spec: ActorSlotSpec;
          readonly root: ThreeNamespace.Group;
          readonly mixer: ThreeNamespace.AnimationMixer;
        }
        const sharedClip = actorAnimGltf.animations[0];
        const actorRuntimes: ActiveActorRuntime[] = [];
        for (let i = 0; i < actorsToAssemble.length; i++) {
          const actorRoot = assembledActors[i];
          prepareChar(actorRoot);
          scene.add(actorRoot);
          const mixer = new THREE.AnimationMixer(actorRoot);
          if (sharedClip) {
            mixer.clipAction(sharedClip).play();
          }
          actorRuntimes.push({
            spec: actorsToAssemble[i].spec,
            root: actorRoot,
            mixer,
          });
        }

        // 2. Balón
        let ballMixer: ThreeNamespace.AnimationMixer | null = null;
        let ballRoot: ThreeNamespace.Group | null = null;
        if (ballGltf) {
          ballRoot = ballGltf.scene;
          prepareChar(ballRoot);
          scene.add(ballRoot);
          ballMixer = new THREE.AnimationMixer(ballRoot);
          if (ballGltf.animations[0]) {
            ballMixer.clipAction(ballGltf.animations[0]).play();
          }
        }

        // 3. Efectos (BMA0 + BTA0 + BTP0 + BB/BBY)
        interface ActiveEffectRuntime {
          readonly meta: EffectLayerMeta;
          readonly root: ThreeNamespace.Group;
          readonly mixer: ThreeNamespace.AnimationMixer;
          readonly materialsByName: Map<string, ThreeNamespace.MeshBasicMaterial>;
          readonly hintsByName: Map<string, FxMaterialHint>;
          readonly billboardBones: ThreeNamespace.Bone[];
          readonly billboardYBones: ThreeNamespace.Bone[];
        }
        const fxRuntimes: ActiveEffectRuntime[] = [];

        for (let i = 0; i < activeEffectsMeta.length; i++) {
          const em = activeEffectsMeta[i];
          const eGltf = loadedEffectsGltf[i];
          const materialsByName = new Map<string, ThreeNamespace.MeshBasicMaterial>();
          const hintsByName = new Map<string, FxMaterialHint>();
          const billboardBones: ThreeNamespace.Bone[] = [];
          const billboardYBones: ThreeNamespace.Bone[] = [];
          const hints = em.fxMaterialHints ?? {};
          const btaMats = em.bta?.materials ?? {};
          const bbSet = new Set(em.billboardNodes ?? []);
          const bbySet = new Set(em.billboardYNodes ?? []);

          eGltf.scene.traverse((obj) => {
            const bone = obj as ThreeNamespace.Bone;
            if (bone.isBone) {
              if (bbSet.has(bone.name)) billboardBones.push(bone);
              else if (bbySet.has(bone.name)) billboardYBones.push(bone);
            }
            const mesh = obj as ThreeNamespace.Mesh;
            if (!mesh.isMesh) return;
            mesh.frustumCulled = false;

            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            let hasTranslucent = false;

            for (let mi = 0; mi < mats.length; mi++) {
              const mat = mats[mi] as ThreeNamespace.MeshStandardMaterial;
              if (!mat) continue;
              const hint = hints[mat.name];
              if (hint) {
                hintsByName.set(mat.name, hint);
              }

              let texMap = mat.map;
              if (texMap && btaMats[mat.name]) {
                texMap = texMap.clone();
                texMap.needsUpdate = true;
                loadedTextures.push(texMap);
              }
              configureNdsTexture(texMap, hint);

              const alphaMode = hint?.alphaMode ?? 'blend';
              const isAdditive = hint?.blendHint === 'additive';
              const isOpaque = alphaMode === 'opaque' && !isAdditive;
              const isMask = alphaMode === 'mask' && !isAdditive;
              const isBlend = !isOpaque && !isMask;
              if (isBlend) hasTranslucent = true;

              const basic = new THREE.MeshBasicMaterial({
                name: mat.name,
                map: texMap,
                color: mat.color ? mat.color.clone() : new THREE.Color(0xffffff),
                opacity: mat.opacity,
                transparent: isBlend,
                alphaTest: isMask ? 0.5 : 0,
                depthWrite: !isBlend,
                side: mapSideMode(THREE, hint?.side ?? 'double'),
                blending: isAdditive ? THREE.AdditiveBlending : THREE.NormalBlending,
                vertexColors: Boolean(mesh.geometry?.attributes?.color),
                fog: false,
              });
              mat.dispose();
              if (Array.isArray(mesh.material)) {
                mesh.material[mi] = basic;
              } else {
                mesh.material = basic;
              }
              materialsByName.set(basic.name, basic);
            }

            mesh.renderOrder = hasTranslucent ? 10 + i : 1 + i;
          });

          scene.add(eGltf.scene);
          const mixer = new THREE.AnimationMixer(eGltf.scene);
          if (eGltf.animations[0]) {
            mixer.clipAction(eGltf.animations[0]).play();
          }
          fxRuntimes.push({
            meta: em,
            root: eGltf.scene,
            mixer,
            materialsByName,
            hintsByName,
            billboardBones,
            billboardYBones,
          });
        }

        const fps = tracks.meta.fps || 15;
        const camKeys = tracks.camera;

        const findCutForMaster = (mf: number): TimelineCut => {
          for (const c of activeTimeline) {
            if (mf >= c.masterStart && mf <= c.masterEnd + 0.999) {
              return c;
            }
          }
          return activeTimeline[activeTimeline.length - 1];
        };

        const tmpEye0 = new THREE.Vector3();
        const tmpEye1 = new THREE.Vector3();
        const tmpLook0 = new THREE.Vector3();
        const tmpLook1 = new THREE.Vector3();
        const tmpUp = new THREE.Vector3();
        const tmpFwd = new THREE.Vector3();
        const tmpQuat = new THREE.Quaternion();
        const tmpParentQuat = new THREE.Quaternion();
        const tmpWorldPos = new THREE.Vector3();
        const tmpCamPos = new THREE.Vector3();
        const tmpYAxis = new THREE.Vector3(0, 1, 0);

        const startTs = performance.now();

        const tick = (now: number): void => {
          if (finished || !renderer || !scene) {
            return;
          }

          const masterFloat = ((now - startTs) / 1000) * fps;
          if (masterFloat >= masterTotal - 0.5) {
            finish();
            return;
          }

          const cut = findCutForMaster(masterFloat);
          const offset = Math.max(0, masterFloat - cut.masterStart);

          // 1. Actores
          for (const ar of actorRuntimes) {
            let range: readonly [number, number] | null | undefined;
            if (cut.actorRanges && ar.spec.slot in cut.actorRanges) {
              range = cut.actorRanges[ar.spec.slot];
            } else if (ar.spec.slot === '__primary__') {
              range = cut.actorRange;
            } else if (ar.spec.slot === '__opponent__') {
              range = cut.opponentRange;
            } else {
              range = null;
            }

            if (range) {
              ar.root.visible = true;
              ar.mixer.setTime(mapCutRange(range, offset) / fps);
            } else {
              ar.root.visible = false;
            }
          }

          // 2. Balón
          if (ballMixer && ballRoot) {
            if (cut.ballRange) {
              ballRoot.visible = true;
              ballMixer.setTime(mapCutRange(cut.ballRange, offset) / fps);
            } else {
              ballRoot.visible = false;
            }
          }

          // 3. Cámara ROM
          if (camKeys.length > 0) {
            const camFrame = mapCutRange(cut.camRange, offset);
            const i0 = Math.min(camKeys.length - 1, Math.floor(camFrame));
            const i1 = Math.min(camKeys.length - 1, Math.min(cut.camRange[1], i0 + 1));
            const frac = camFrame - Math.floor(camFrame);
            const k0 = camKeys[i0];
            const k1 = camKeys[i1];

            tmpEye0.set(k0.eye[0], k0.eye[1], k0.eye[2]);
            tmpEye1.set(k1.eye[0], k1.eye[1], k1.eye[2]);
            tmpLook0.set(k0.lookat[0], k0.lookat[1], k0.lookat[2]);
            tmpLook1.set(k1.lookat[0], k1.lookat[1], k1.lookat[2]);

            camera.position.lerpVectors(tmpEye0, tmpEye1, frac);
            const lookTarget = tmpLook0.lerp(tmpLook1, frac);

            const rx0 = k0.rollTrans?.[0] ?? 0;
            const ry0 = k0.rollTrans?.[1] ?? 1;
            const rx1 = k1.rollTrans?.[0] ?? 0;
            const ry1 = k1.rollTrans?.[1] ?? 1;
            const rollAngle = Math.atan2(rx0 + (rx1 - rx0) * frac, ry0 + (ry1 - ry0) * frac);

            camera.up.set(0, 1, 0);
            camera.lookAt(lookTarget);
            if (Math.abs(rollAngle) > 1e-4) {
              tmpFwd.subVectors(lookTarget, camera.position).normalize();
              tmpUp.set(0, 1, 0).applyAxisAngle(tmpFwd, rollAngle);
              camera.up.copy(tmpUp);
              camera.lookAt(lookTarget);
            }

            // Ocultar automáticamente el plano de césped si la cámara baja de y = 1.2 o hay túnel espacial
            if (stadiumEnv) {
              stadiumEnv.groundMesh.visible = !hasFullSpaceBackdrop && camera.position.y >= 1.2;
            }
          }

          // 4. Efectos (BCA0 + BMA0 + BTA0 + BTP0 + BB/BBY)
          for (const fx of fxRuntimes) {
            const eRange = cut.effectRanges[fx.meta.index];
            if (!eRange) {
              fx.root.visible = false;
              continue;
            }
            fx.root.visible = true;
            const eFrame = mapCutRange(eRange, offset);
            const eFrameInt = Math.min(fx.meta.totalFrames - 1, Math.floor(eFrame));
            fx.mixer.setTime(eFrame / fps);

            const bmaMats = fx.meta.bma?.materials ?? {};
            for (const [mname, track] of Object.entries(bmaMats)) {
              const mat = fx.materialsByName.get(mname);
              if (!mat) continue;
              const alphaArr = track.alpha;
              const a = alphaArr ? alphaArr[Math.min(eFrameInt, alphaArr.length - 1)] : 1;
              mat.opacity = a;
              mat.visible = a > 0.01;
              if (Array.isArray(track.diffuse) && track.diffuse.length > 0) {
                if (typeof track.diffuse[0] === 'number') {
                  const d = track.diffuse as readonly number[];
                  mat.color.setRGB(d[0], d[1], d[2]);
                } else {
                  const framesRgb = track.diffuse as readonly (readonly number[])[];
                  const d = framesRgb[Math.min(eFrameInt, framesRgb.length - 1)];
                  if (d && d.length >= 3) {
                    mat.color.setRGB(d[0], d[1], d[2]);
                  }
                }
              }
            }

            const btaMats = fx.meta.bta?.materials ?? {};
            for (const [mname, track] of Object.entries(btaMats)) {
              const mat = fx.materialsByName.get(mname);
              const tex = mat?.map;
              if (!tex) continue;
              const scS = sampleTrackNum(track.scaleS, eFrameInt, 1);
              const scT = sampleTrackNum(track.scaleT, eFrameInt, 1);
              const rot = sampleTrackNum(track.rot, eFrameInt, 0);
              const trS = sampleTrackNum(track.transS, eFrameInt, 0);
              const trT = sampleTrackNum(track.transT, eFrameInt, 0);
              tex.repeat.set(scS, scT);
              tex.offset.set(trS, trT);
              tex.rotation = rot;
            }

            const btpMats = fx.meta.btp?.materials ?? {};
            for (const [mname, texList] of Object.entries(btpMats)) {
              const mat = fx.materialsByName.get(mname);
              if (!mat || texList.length === 0) continue;
              const tname = texList[Math.min(eFrameInt, texList.length - 1)];
              const tex =
                fxTexturesByName.get(`e${fx.meta.index}_${tname}`) ?? fxTexturesByName.get(tname);
              if (tex && mat.map !== tex) {
                const hint = fx.hintsByName.get(mname);
                if (hint?.wrapS) tex.wrapS = mapWrapMode(THREE, hint.wrapS);
                if (hint?.wrapT) tex.wrapT = mapWrapMode(THREE, hint.wrapT);
                mat.map = tex;
                mat.needsUpdate = true;
              }
            }

            if (fx.billboardBones.length > 0 || fx.billboardYBones.length > 0) {
              fx.root.updateMatrixWorld(true);
              for (const bone of fx.billboardBones) {
                if (!bone.parent) continue;
                bone.parent.getWorldQuaternion(tmpParentQuat);
                tmpQuat.copy(tmpParentQuat).invert().multiply(camera.quaternion);
                bone.quaternion.copy(tmpQuat);
              }
              if (fx.billboardYBones.length > 0) {
                camera.getWorldPosition(tmpCamPos);
                for (const bone of fx.billboardYBones) {
                  if (!bone.parent) continue;
                  bone.getWorldPosition(tmpWorldPos);
                  const dx = tmpCamPos.x - tmpWorldPos.x;
                  const dz = tmpCamPos.z - tmpWorldPos.z;
                  const yaw = Math.atan2(dx, dz);
                  bone.parent.getWorldQuaternion(tmpParentQuat);
                  tmpQuat.setFromAxisAngle(tmpYAxis, yaw);
                  bone.quaternion.copy(tmpParentQuat).invert().multiply(tmpQuat);
                }
              }
            }
          }

          renderer.render(scene, camera);
          rafId = window.requestAnimationFrame(tick);
        };

        rafId = window.requestAnimationFrame(tick);
      };

      void startRender().catch((err) => {
        console.error('[Cutscene3DOverlay] Render error:', err);
        finish();
      });
    });
  }

  private cleanupDom(): void {
    this.isPlaying = false;
    this.container.classList.remove('is-open');
    this.container.hidden = true;
    this.container.innerHTML = '';
  }
}
