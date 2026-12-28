import type * as ThreeNamespace from 'three';

export type CutsceneBranch = 'main' | 'fail';

export interface CutscenePlayRequest {
  readonly animBaseId?: number | null;
  readonly hissatsuRomId?: number;
  readonly title: string;
  readonly subtitle?: string;
  readonly actorName?: string;
  readonly actorRomId?: number;
  readonly actorKit?: 'home' | 'away';
  readonly allyRomIds?: readonly number[];
  readonly opponentRomId?: number;
  readonly opponentKit?: 'home' | 'away';
  readonly opponentAllyRomIds?: readonly number[];
  readonly elementLabel?: string;
  readonly effectVariant?: number;
  readonly branch?: CutsceneBranch;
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
  readonly models3d: readonly string[];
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

export class Cutscene3DOverlay {
  private readonly container: HTMLElement;
  private isPlaying = false;
  private activeStopper: (() => void) | null = null;
  private models3dSet: Set<string> | null = null;
  private manifestCache: CutsceneManifestJson | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    void this.loadManifest();
  }

  public isActive(): boolean {
    return this.isPlaying;
  }

  public async loadManifest(): Promise<CutsceneManifestJson | null> {
    if (manifestPromise !== null) {
      const m = await manifestPromise;
      this.manifestCache = m;
      if (m && !this.models3dSet) {
        this.models3dSet = new Set(m.models3d ?? []);
      }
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
        this.models3dSet = new Set(parsed.models3d ?? []);
        return parsed;
      } catch {
        return null;
      }
    })();
    return manifestPromise;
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

  private resolveActorModelUrl(romId?: number, kit: 'home' | 'away' = 'home'): string {
    if (romId !== undefined && this.models3dSet) {
      const exactKey = `${romId}_${kit}`;
      if (this.models3dSet.has(exactKey)) {
        return `${MODELS3D_BASE_URL}/player_${exactKey}.glb`;
      }
      const altKit = kit === 'home' ? 'away' : 'home';
      const altKey = `${romId}_${altKit}`;
      if (this.models3dSet.has(altKey)) {
        return `${MODELS3D_BASE_URL}/player_${altKey}.glb`;
      }
    }
    // Fallback seguro garantizado dentro de models3dSet (cero 404s)
    const preferred = kit === 'away' ? '20_away' : '10_home';
    if (!this.models3dSet || this.models3dSet.has(preferred)) {
      return `${MODELS3D_BASE_URL}/player_${preferred}.glb`;
    }
    const firstAvailable = this.models3dSet.values().next().value as string | undefined;
    return `${MODELS3D_BASE_URL}/player_${firstAvailable ?? '10_home'}.glb`;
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
   * Reproduce una cinemática 3D real si existe en `manifest.json`.
   * Soporta:
   *  - Personajes modulares desacoplados + técnicas combinadas de 2 y 3 jugadores (`actors` / `actorRanges`).
   *  - Ramas `main` y `fail` (ruptura de portero / gol encajado).
   *  - Animaciones `BMA0` (color + opacidad), `BTA0` (UV scroll/scale/rot), `BTP0` (flipbooks) y billboards `BB`/`BBY`.
   */
  public async play(request: CutscenePlayRequest): Promise<boolean> {
    const manifest = await this.loadManifest();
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

    if (this.isPlaying) {
      this.skipCurrent();
    }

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
        data-actor-rom-id="${request.actorRomId ?? ''}"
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
        scene.background = new THREE.Color(0x000000);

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

        // Seleccionar capas de efecto activas (soporta grupos de variante como Mano mágica [[0,2],[1,3]])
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

        // Resolver lista de actores a instanciar (soporta técnicas individuales, dobles y triples + rival)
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

        const resolvedActorsToLoad: {
          readonly spec: ActorSlotSpec;
          readonly url: string;
        }[] = [];

        for (const spec of actorsSpec) {
          if (spec.side === 'ally') {
            // Si falta compañero (ej. técnica de clones como Regate múltiple), usa al propio lanzador
            const rid = allyRoster[spec.roleIndex] ?? request.actorRomId;
            resolvedActorsToLoad.push({
              spec,
              url: this.resolveActorModelUrl(rid, allyKit),
            });
          } else if (request.opponentRomId !== undefined || spec.roleIndex > 0) {
            const rid = oppRoster[spec.roleIndex] ?? request.opponentRomId;
            if (rid !== undefined) {
              resolvedActorsToLoad.push({
                spec,
                url: this.resolveActorModelUrl(rid, oppKit),
              });
            }
          }
        }

        const texEntries = Object.entries(tracks.effectTextures ?? {});
        const [actorModelsGltf, actorAnimGltf, ballGltf, loadedEffectsGltf, loadedTexPairs] =
          await Promise.all([
            Promise.all(resolvedActorsToLoad.map((a) => gltfLoader.loadAsync(a.url))),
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

        // 1. Actores (1, 2 o 3 aliados + rival(es) si existen)
        interface ActiveActorRuntime {
          readonly spec: ActorSlotSpec;
          readonly root: ThreeNamespace.Group;
          readonly mixer: ThreeNamespace.AnimationMixer;
        }
        const sharedClip = actorAnimGltf.animations[0];
        const actorRuntimes: ActiveActorRuntime[] = [];
        for (let i = 0; i < resolvedActorsToLoad.length; i++) {
          const modelGltf = actorModelsGltf[i];
          prepareChar(modelGltf.scene);
          scene.add(modelGltf.scene);
          const mixer = new THREE.AnimationMixer(modelGltf.scene);
          if (sharedClip) {
            mixer.clipAction(sharedClip).play();
          }
          actorRuntimes.push({
            spec: resolvedActorsToLoad[i].spec,
            root: modelGltf.scene,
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

        // 3. Capas de efecto con materiales fieles a Nitro 3D (BMA0 + BTA0 + BTP0 + BB/BBY)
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

              // Clonar textura cuando BTA0 anima UV para evitar colisiones entre materiales compartiendo mapa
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
              });
              mat.dispose();
              if (Array.isArray(mesh.material)) {
                mesh.material[mi] = basic;
              } else {
                mesh.material = basic;
              }
              materialsByName.set(basic.name, basic);
            }

            // Mallas opacas / mask primero, mallas translúcidas después ordenadas por capa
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

          // 1. Actualizar todos los actores sincronizados con el corte maestro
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
          }

          // 4. Efectos (BCA0 + BMA0 + BTA0 + BTP0 + BB / BBY)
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

            // BMA0: opacidad + color difuso (constante O por frame)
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

            // BTA0 (SRT0): UV scroll, scale y rotation por frame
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

            // BTP0: flipbook de texturas preservando wrapS/wrapT originales del material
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

            // Billboards esféricos (BB) y cilíndricos en eje Y (BBY)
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

      void startRender().catch(() => {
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
