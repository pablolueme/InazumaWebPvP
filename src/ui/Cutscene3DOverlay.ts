import type * as ThreeNamespace from 'three';

export interface CutscenePlayRequest {
  readonly animBaseId?: number | null;
  readonly hissatsuRomId?: number;
  readonly title: string;
  readonly actorName?: string;
  readonly actorRomId?: number;
  readonly actorKit?: 'home' | 'away';
  readonly opponentRomId?: number;
  readonly opponentKit?: 'home' | 'away';
  readonly elementLabel?: string;
  readonly effectVariant?: number;
}

interface CutsceneManifestEntry {
  readonly animBaseId: number;
  readonly romId: number;
  readonly name: string;
  readonly type: string;
  readonly fps: number;
  readonly masterFrames: number;
  readonly effectCount: number;
  readonly isVariantMode: boolean;
  readonly hasBall: boolean;
  readonly hasOpponentTrack: boolean;
}

interface CutsceneManifestJson {
  readonly cutscenes: Readonly<Record<string, CutsceneManifestEntry>>;
  readonly romIdOverrides?: Readonly<
    Record<string, { readonly animBaseId: number; readonly effectVariant?: number }>
  >;
  readonly models3d: readonly string[];
}

interface TimelineCut {
  readonly index: number;
  readonly cutNum: string;
  readonly masterStart: number;
  readonly masterEnd: number;
  readonly camRange: readonly [number, number];
  readonly actorRange: readonly [number, number];
  readonly opponentRange: readonly [number, number] | null;
  readonly ballRange: readonly [number, number] | null;
  readonly effectRanges: readonly (readonly [number, number] | null)[];
}

interface CutsceneCameraKey {
  readonly frame: number;
  readonly eye: readonly [number, number, number];
  readonly lookat: readonly [number, number, number];
  readonly rollTrans?: readonly [number, number, number];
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
  readonly btp?: {
    readonly materials?: Readonly<Record<string, readonly string[]>>;
  };
  readonly billboardNodes?: readonly string[];
  readonly fxMaterialHints?: Readonly<
    Record<string, { readonly blendHint?: 'additive' | 'normal' }>
  >;
}

interface CutsceneTracksJson {
  readonly meta: {
    readonly fps: number;
    readonly masterFrames: number;
    readonly defaultFovDeg?: number;
    readonly isVariantMode?: boolean;
  };
  readonly assets: {
    readonly actorAnim: string;
    readonly ball: string | null;
  };
  readonly timeline: readonly TimelineCut[];
  readonly camera: readonly CutsceneCameraKey[];
  readonly effects: readonly EffectLayerMeta[];
  readonly effectTextures?: Readonly<Record<string, string>>;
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

export class Cutscene3DOverlay {
  private readonly container: HTMLElement;
  private isPlaying = false;
  private activeStopper: (() => void) | null = null;
  private models3dSet: Set<string> | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    void this.loadManifest();
  }

  public isActive(): boolean {
    return this.isPlaying;
  }

  public async loadManifest(): Promise<CutsceneManifestJson | null> {
    if (manifestPromise !== null) {
      return manifestPromise;
    }
    manifestPromise = (async () => {
      try {
        const res = await fetch(`${CUTSCENE_BASE_URL}/manifest.json`, { cache: 'no-cache' });
        if (!res.ok) {
          return null;
        }
        const parsed = (await res.json()) as CutsceneManifestJson;
        this.models3dSet = new Set(parsed.models3d ?? []);
        return parsed;
      } catch {
        return null;
      }
    })();
    return manifestPromise;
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
    // Fallback seguro a Axel Blaze (home) o Joseph King (away)
    return `${MODELS3D_BASE_URL}/player_${kit === 'away' ? '20_away' : '10_home'}.glb`;
  }

  private async loadTracks(animBaseId: number): Promise<CutsceneTracksJson | null> {
    if (tracksCache.has(animBaseId)) {
      return tracksCache.get(animBaseId) ?? null;
    }
    try {
      const res = await fetch(`${CUTSCENE_BASE_URL}/${animBaseId}/tracks.json`);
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
   * Combina dinámicamente la apariencia 3D del jugador (`models3d/player_<romId>_<kit>.glb`)
   * con el esqueleto animado (`actor_anim.glb`), efectos, balón y cámara ROM.
   */
  public async play(request: CutscenePlayRequest): Promise<boolean> {
    const manifest = await this.loadManifest();
    if (!manifest) {
      return false;
    }

    // Resolver overrides (ej. Darren romId 187 -> Mano celestial azul variant 1)
    let targetAnimId = request.animBaseId ?? null;
    let effectVariant = request.effectVariant ?? 0;

    if (request.hissatsuRomId !== undefined) {
      const ov = manifest.romIdOverrides?.[String(request.hissatsuRomId)];
      if (ov) {
        targetAnimId = ov.animBaseId;
        if (ov.effectVariant !== undefined) {
          effectVariant = ov.effectVariant;
        }
      }
    }

    if (!targetAnimId || !manifest.cutscenes[String(targetAnimId)]) {
      return false;
    }

    const tracks = await this.loadTracks(targetAnimId);
    if (!tracks || !tracks.timeline.length) {
      return false;
    }

    if (this.isPlaying) {
      this.skipCurrent();
    }

    const baseDir = `${CUTSCENE_BASE_URL}/${targetAnimId}`;
    this.isPlaying = true;
    this.container.hidden = false;
    this.container.classList.add('is-open');
    this.container.innerHTML = `
      <div class="cutscene3d-stage" data-role="cutscene-3d" data-anim-id="${targetAnimId}" data-actor-rom-id="${request.actorRomId ?? ''}">
        <div class="cutscene3d-canvas-wrap" data-role="cutscene-canvas-wrap"></div>
        <div class="cutscene3d-banner">
          <div class="cutscene3d-banner-kicker">${escapeHtml(request.actorName ?? 'SUPERTÉCNICA')}${request.elementLabel ? ` · ${escapeHtml(request.elementLabel)}` : ''}</div>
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

        const configureNdsTexture = (tex: ThreeNamespace.Texture | null | undefined): void => {
          if (!tex) return;
          tex.magFilter = THREE.NearestFilter;
          tex.minFilter = THREE.NearestFilter;
          tex.generateMipmaps = false;
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.needsUpdate = true;
        };

        // Seleccionar capas de efecto activas (en modo variante, solo la variante pedida)
        const activeEffectsMeta = tracks.meta.isVariantMode
          ? [tracks.effects[Math.min(effectVariant, Math.max(0, tracks.effects.length - 1))]].filter(
              (e): e is EffectLayerMeta => Boolean(e),
            )
          : [...tracks.effects];

        const actorModelUrl = this.resolveActorModelUrl(request.actorRomId, request.actorKit ?? 'home');
        const hasOpponent =
          request.opponentRomId !== undefined &&
          tracks.timeline.some((c) => c.opponentRange !== null);
        const opponentModelUrl = hasOpponent
          ? this.resolveActorModelUrl(request.opponentRomId, request.opponentKit ?? 'away')
          : null;

        const texEntries = Object.entries(tracks.effectTextures ?? {});
        const [
          actorMeshGltf,
          actorAnimGltf,
          opponentMeshGltf,
          ballGltf,
          loadedEffectsGltf,
          loadedTexPairs,
        ] = await Promise.all([
          gltfLoader.loadAsync(actorModelUrl),
          gltfLoader.loadAsync(`${baseDir}/${tracks.assets.actorAnim}`),
          opponentModelUrl ? gltfLoader.loadAsync(opponentModelUrl) : Promise.resolve(null),
          tracks.assets.ball ? gltfLoader.loadAsync(`${baseDir}/${tracks.assets.ball}`) : Promise.resolve(null),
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

        // 1. Actor principal (modelo modular + clip de la técnica)
        prepareChar(actorMeshGltf.scene);
        scene.add(actorMeshGltf.scene);
        const sharedClip = actorAnimGltf.animations[0];
        const actorMixer = new THREE.AnimationMixer(actorMeshGltf.scene);
        if (sharedClip) {
          actorMixer.clipAction(sharedClip).play();
        }

        // 2. Rival opcional en regates / bloqueos
        let opponentMixer: ThreeNamespace.AnimationMixer | null = null;
        if (opponentMeshGltf && sharedClip) {
          prepareChar(opponentMeshGltf.scene);
          scene.add(opponentMeshGltf.scene);
          opponentMixer = new THREE.AnimationMixer(opponentMeshGltf.scene);
          opponentMixer.clipAction(sharedClip).play();
        }

        // 3. Balón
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

        // 4. Capas de efecto
        interface ActiveEffectRuntime {
          readonly meta: EffectLayerMeta;
          readonly root: ThreeNamespace.Group;
          readonly mixer: ThreeNamespace.AnimationMixer;
          readonly materialsByName: Map<string, ThreeNamespace.MeshBasicMaterial>;
          readonly billboardBones: ThreeNamespace.Bone[];
        }
        const fxRuntimes: ActiveEffectRuntime[] = [];

        for (let i = 0; i < activeEffectsMeta.length; i++) {
          const em = activeEffectsMeta[i];
          const eGltf = loadedEffectsGltf[i];
          const materialsByName = new Map<string, ThreeNamespace.MeshBasicMaterial>();
          const billboardBones: ThreeNamespace.Bone[] = [];
          const hints = em.fxMaterialHints ?? {};
          const bbSet = new Set(em.billboardNodes ?? []);

          eGltf.scene.traverse((obj) => {
            const bone = obj as ThreeNamespace.Bone;
            if (bone.isBone && bbSet.has(bone.name)) {
              billboardBones.push(bone);
            }
            const mesh = obj as ThreeNamespace.Mesh;
            if (!mesh.isMesh) return;
            mesh.frustumCulled = false;
            mesh.renderOrder = 5 + i;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (let mi = 0; mi < mats.length; mi++) {
              const mat = mats[mi] as ThreeNamespace.MeshStandardMaterial;
              if (!mat) continue;
              configureNdsTexture(mat.map);
              const hint = hints[mat.name];
              const basic = new THREE.MeshBasicMaterial({
                name: mat.name,
                map: mat.map,
                color: mat.color ? mat.color.clone() : new THREE.Color(0xffffff),
                opacity: mat.opacity,
                transparent: true,
                depthWrite: false,
                side: THREE.DoubleSide,
                blending:
                  hint?.blendHint === 'additive'
                    ? THREE.AdditiveBlending
                    : THREE.NormalBlending,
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
          });

          scene.add(eGltf.scene);
          const mixer = new THREE.AnimationMixer(eGltf.scene);
          if (eGltf.animations[0]) {
            mixer.clipAction(eGltf.animations[0]).play();
          }
          fxRuntimes.push({ meta: em, root: eGltf.scene, mixer, materialsByName, billboardBones });
        }

        const fps = tracks.meta.fps || 15;
        const masterTotal = Math.max(1, tracks.meta.masterFrames);
        const timeline = tracks.timeline;
        const camKeys = tracks.camera;

        const findCutForMaster = (mf: number): TimelineCut => {
          for (const c of timeline) {
            if (mf >= c.masterStart && mf <= c.masterEnd + 0.999) {
              return c;
            }
          }
          return timeline[timeline.length - 1];
        };

        const tmpEye0 = new THREE.Vector3();
        const tmpEye1 = new THREE.Vector3();
        const tmpLook0 = new THREE.Vector3();
        const tmpLook1 = new THREE.Vector3();
        const tmpUp = new THREE.Vector3();
        const tmpFwd = new THREE.Vector3();
        const tmpQuat = new THREE.Quaternion();
        const tmpParentQuat = new THREE.Quaternion();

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

          // Actor principal
          const actorFrame = mapCutRange(cut.actorRange, offset);
          actorMixer.setTime(actorFrame / fps);

          // Rival opcional
          if (opponentMixer && opponentMeshGltf) {
            if (cut.opponentRange) {
              opponentMeshGltf.scene.visible = true;
              opponentMixer.setTime(mapCutRange(cut.opponentRange, offset) / fps);
            } else {
              opponentMeshGltf.scene.visible = false;
            }
          }

          // Balón
          if (ballMixer && ballRoot) {
            if (cut.ballRange) {
              ballRoot.visible = true;
              ballMixer.setTime(mapCutRange(cut.ballRange, offset) / fps);
            } else {
              ballRoot.visible = false;
            }
          }

          // Cámara ROM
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

          // Capas de efecto (BCA0 + BMA0 + BTP0 + Billboards)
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
              if (Array.isArray(track.diffuse) && typeof track.diffuse[0] === 'number') {
                const d = track.diffuse as readonly number[];
                mat.color.setRGB(d[0], d[1], d[2]);
              }
            }

            const btpMats = fx.meta.btp?.materials ?? {};
            for (const [mname, texList] of Object.entries(btpMats)) {
              const mat = fx.materialsByName.get(mname);
              if (!mat || texList.length === 0) continue;
              const tname = texList[Math.min(eFrameInt, texList.length - 1)];
              const tex = fxTexturesByName.get(`e${fx.meta.index}_${tname}`) ?? fxTexturesByName.get(tname);
              if (tex && mat.map !== tex) {
                mat.map = tex;
                mat.needsUpdate = true;
              }
            }

            if (fx.billboardBones.length > 0) {
              fx.root.updateMatrixWorld(true);
              for (const bone of fx.billboardBones) {
                if (!bone.parent) continue;
                bone.parent.getWorldQuaternion(tmpParentQuat);
                tmpQuat.copy(tmpParentQuat).invert().multiply(camera.quaternion);
                bone.quaternion.copy(tmpQuat);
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
