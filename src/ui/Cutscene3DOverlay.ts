import type * as ThreeNamespace from 'three';
import { audioManager } from '../core/audioManager';
import { loadCutsceneBackgroundMode, loadCutsceneSpeedMode } from './TopScreenHud';
import type { CutsceneBackgroundMode, CutsceneSpeedMode } from './TopScreenHud';

export type CutsceneBranch = 'main' | 'fail' | 'dribble_right' | 'steal_left' | 'steal_right';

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
  readonly allyFaceIds?: readonly number[];
  readonly opponentRomId?: number;
  readonly opponentKit?: 'home' | 'away';
  readonly opponentAllyRomIds?: readonly number[];
  readonly elementLabel?: string;
  readonly specialTag?: 'L' | 'B' | null;
  readonly effectVariant?: number;
  readonly branch?: CutsceneBranch;
  readonly backgroundMode?: CutsceneBackgroundMode;
  readonly playbackSpeed?: CutsceneSpeedMode;
  readonly enableJuice?: boolean;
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

type BodyTypeName = 'std' | 'big' | 'small';

interface Players3DIndexJson {
  readonly bodies: Readonly<Record<string, string>>;
  readonly skeletonRestPos?: Readonly<
    Record<BodyTypeName, Readonly<Record<string, readonly [number, number, number]>>>
  >;
  /** romId -> [faceId, isGk(0|1), bodyType?(0=std|1=big|2=small)] */
  readonly players: Readonly<Record<string, readonly [number, number] | readonly [number, number, number]>>;
}

const BODY_TYPE_NAMES: readonly BodyTypeName[] = ['std', 'big', 'small'];

/**
 * Adapta un AnimationClip exportado sobre el esqueleto estándar `psb[0]` (`std`)
 * para reproducirse fielmente sobre los esqueletos `big` (`psb[100]`: Hillman, Jack...)
 * y `small` (`psb[200]`: Tod, Timmy...):
 *  - Mantiene intactas TODAS las rotaciones y escalas.
 *  - Mantiene `root` y `char_root` en coordenadas mundo.
 *  - Adapta la altura `waist.y` proporcionalmente al agacharse y por desplazamiento al saltar.
 *  - Desplaza las pistas `.position` de huesos rígidos (`chest`, `arm*`, `head`, `hair*`, `mant*`, `leg*`)
 *    por `(targetRestPos - stdRestPos)` para preservar exactamente las proporciones nativas del cuerpo.
 */
function retargetClipForBodyType(
  THREE: typeof ThreeNamespace,
  sourceClip: ThreeNamespace.AnimationClip,
  bodyType: BodyTypeName,
  skeletonRestPos?: Players3DIndexJson['skeletonRestPos'],
): ThreeNamespace.AnimationClip {
  if (bodyType === 'std' || !skeletonRestPos) {
    return sourceClip;
  }
  const stdRest = skeletonRestPos.std;
  const tgtRest = skeletonRestPos[bodyType];
  if (!stdRest || !tgtRest) {
    return sourceClip;
  }

  const stdWaistY = stdRest.waist?.[1] ?? 12.476;
  const tgtWaistY = tgtRest.waist?.[1] ?? stdWaistY;
  const waistRatio = stdWaistY > 1e-4 ? tgtWaistY / stdWaistY : 1;

  const adaptedTracks = sourceClip.tracks.map((track) => {
    if (!track.name.endsWith('.position')) {
      return track;
    }
    const boneName = track.name.slice(0, -'.position'.length);
    if (boneName === 'root' || boneName === 'char_root') {
      return track;
    }

    const stdPos = stdRest[boneName];
    const tgtPos = tgtRest[boneName];
    if (!stdPos || !tgtPos) {
      return track;
    }

    const cloned = track.clone();
    const vals = cloned.values;

    if (boneName === 'waist') {
      const dyOffset = tgtWaistY - stdWaistY;
      for (let i = 0; i + 2 < vals.length; i += 3) {
        const origY = vals[i + 1];
        // Al agacharse (< stdWaistY) escala con las piernas; en salto (>= stdWaistY) conserva altura de cámara/balón
        vals[i + 1] = origY < stdWaistY ? origY * waistRatio : origY + dyOffset;
      }
      return cloned;
    }

    const dx = tgtPos[0] - stdPos[0];
    const dy = tgtPos[1] - stdPos[1];
    const dz = tgtPos[2] - stdPos[2];
    if (Math.abs(dx) < 1e-5 && Math.abs(dy) < 1e-5 && Math.abs(dz) < 1e-5) {
      return track;
    }
    for (let i = 0; i + 2 < vals.length; i += 3) {
      vals[i] += dx;
      vals[i + 1] += dy;
      vals[i + 2] += dz;
    }
    return cloned;
  });

  return new THREE.AnimationClip(`${sourceClip.name}_${bodyType}`, sourceClip.duration, adaptedTracks);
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
  readonly fps?: number;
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
    readonly type?: string;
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

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  const diff = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return a + diff * t;
}

/**
 * Interpola linealmente una pista escalar dentro de los límites estrictos del corte `[0..maxIdx]`.
 */
function sampleTrackInterp(
  val: number | readonly number[] | undefined,
  f0: number,
  f1: number,
  frac: number,
  fallback: number,
): number {
  if (val === undefined) return fallback;
  if (typeof val === 'number') return val;
  if (val.length === 0) return fallback;
  const i0 = Math.min(val.length - 1, Math.max(0, f0));
  const i1 = Math.min(val.length - 1, Math.max(0, f1));
  return lerpNum(val[i0], val[i1], frac);
}

function sampleAngleInterp(
  val: number | readonly number[] | undefined,
  f0: number,
  f1: number,
  frac: number,
  fallback: number,
): number {
  if (val === undefined) return fallback;
  if (typeof val === 'number') return val;
  if (val.length === 0) return fallback;
  const i0 = Math.min(val.length - 1, Math.max(0, f0));
  const i1 = Math.min(val.length - 1, Math.max(0, f1));
  return lerpAngle(val[i0], val[i1], frac);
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

function collectMaterialTextures(
  mat: ThreeNamespace.Material | null | undefined,
  out: Set<ThreeNamespace.Texture>,
): void {
  if (!mat) return;
  const m = mat as unknown as Record<string, unknown>;
  for (const key of ['map', 'alphaMap', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'normalMap']) {
    const t = m[key] as ThreeNamespace.Texture | undefined;
    if (t && typeof t.dispose === 'function') {
      out.add(t);
    }
  }
}

const ELEMENT_THEME_MAP: Record<string, { css: string; label: string; glowHex: string }> = {
  FUEGO: { css: 'cutscene3d-banner--fuego', label: 'FUEGO', glowHex: '#fb923c' },
  AIRE: { css: 'cutscene3d-banner--aire', label: 'AIRE', glowHex: '#38bdf8' },
  BOSQUE: { css: 'cutscene3d-banner--bosque', label: 'BOSQUE', glowHex: '#4ade80' },
  MONTANA: { css: 'cutscene3d-banner--montana', label: 'MONTAÑA', glowHex: '#facc15' },
};

function createCrispSoccerBallTexture(THREE: typeof ThreeNamespace): ThreeNamespace.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Base blanca cálida con leve sombreado pixel-art para el balón 3D
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, 64, 64);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    // Costuras y pentágonos clásicos limpios (tiling 2x2 para UV esféricas de ball0010)
    const centers: Array<[number, number]> = [
      [16, 16],
      [48, 16],
      [32, 32],
      [16, 48],
      [48, 48],
      [0, 32],
      [64, 32],
    ];
    for (const [cx, cy] of centers) {
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
        const px = cx + Math.cos(a) * 7.2;
        const py = cy + Math.sin(a) * 7.2;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#475569';
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBallHaloTexture(THREE: typeof ThreeNamespace, colorHex: string): ThreeNamespace.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.35, colorHex);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface StadiumEnvironmentHandle {
  readonly group: ThreeNamespace.Group;
  readonly groundMesh: ThreeNamespace.Mesh;
  readonly textures: ThreeNamespace.Texture[];
  readonly backgroundColor: ThreeNamespace.Color;
  readonly fog: ThreeNamespace.FogExp2;
}

export function detectFullSpaceBackdrop(
  effects: readonly { readonly fxMaterialHints?: Readonly<Record<string, FxMaterialHint>> }[],
): boolean {
  return effects.some((em) =>
    Object.keys(em.fxMaterialHints ?? {}).some((mname) =>
      /space_cylind|space_bg|stop_bg|universe|galaxy|dome/i.test(mname),
    ),
  );
}

let texInspectCanvas: HTMLCanvasElement | null = null;
let texInspectCtx: CanvasRenderingContext2D | null = null;

function inspectTextureLuma(
  tex: ThreeNamespace.Texture | null | undefined,
): { avgLum: number; maxLum: number; avgAlpha: number } | null {
  if (!tex || !tex.image || typeof document === 'undefined') {
    return null;
  }
  const img = tex.image as CanvasImageSource & { width?: number; height?: number };
  const iw = img.width ?? 0;
  const ih = img.height ?? 0;
  if (iw <= 0 || ih <= 0) {
    return null;
  }
  try {
    if (!texInspectCanvas) {
      texInspectCanvas = document.createElement('canvas');
      texInspectCanvas.width = 16;
      texInspectCanvas.height = 16;
      texInspectCtx = texInspectCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!texInspectCtx) return null;
    texInspectCtx.clearRect(0, 0, 16, 16);
    texInspectCtx.drawImage(img, 0, 0, 16, 16);
    const data = texInspectCtx.getImageData(0, 0, 16, 16).data;
    let sumLum = 0;
    let maxLum = 0;
    let sumA = 0;
    const count = 16 * 16;
    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      sumLum += lum;
      if (lum > maxLum) maxLum = lum;
      sumA += data[i + 3];
    }
    return {
      avgLum: sumLum / count,
      maxLum,
      avgAlpha: sumA / count,
    };
  } catch {
    return null;
  }
}

function getGeometryMaxVertexColor(mesh: ThreeNamespace.Mesh): number {
  const attr = mesh.geometry?.attributes?.color;
  if (!attr || attr.count === 0) return 0;
  let maxVal = 0;
  const step = Math.max(1, Math.floor(attr.count / 64));
  for (let i = 0; i < attr.count; i += step) {
    const v = Math.max(attr.getX(i), attr.getY(i), attr.getZ(i));
    if (v > maxVal) maxVal = v;
  }
  return maxVal;
}

/**
 * Evita que mallas de fondo/velo negro puro de `eff.pkb` (diseñadas para la DS sobre fondo negro)
 * tapen por completo el estadio 3D en modo `Campo`:
 *  - Si una textura/malla es negro puro plano (`maxLum < 26`, opaca, sin color de vértice brillante),
 *    la convierte en un velo atmosférico sutil translúcido tintado hacia el elemento en lugar de negro 100%.
 *  - Si un domo/cilindro grande (`radius > 40`) es muy oscuro sin estrellas brillantes, limita su opacidad
 *    para mantener legibles el estadio, el cielo y los jugadores.
 */
export function prepareEffectMaterialForStadium(
  THREE: typeof ThreeNamespace,
  mat: ThreeNamespace.MeshBasicMaterial,
  mesh: ThreeNamespace.Mesh,
  opts: {
    readonly bgMode: CutsceneBackgroundMode;
    readonly hasFullSpaceBackdrop: boolean;
    readonly elementLabel?: string;
  },
): void {
  if (opts.bgMode !== 'stadium') {
    return;
  }
  if (mat.blending === THREE.AdditiveBlending) {
    return;
  }

  const luma = inspectTextureLuma(mat.map);
  if (!luma) {
    return;
  }

  if (!mesh.geometry.boundingSphere) {
    mesh.geometry.computeBoundingSphere();
  }
  const radius = mesh.geometry.boundingSphere?.radius ?? 0;
  const nameLower = (mat.name || '').toLowerCase();
  const isBackdropNamed =
    /(ryuhai|black|kuro|_bg|back|space|fade|screen|dark|night|sky|dome|world)/i.test(nameLower);
  const maxVc = mat.vertexColors ? getGeometryMaxVertexColor(mesh) : 0;

  // Caso 1: Malla/velo negro puro plano (ej. Gsmash_ryuhai1, Material62, Material5668, _00_space, Material5701, Material6)
  // Nota: una textura rgb=(0,0,0) multiplicada por cualquier vertexColor sigue produciendo negro puro.
  const isPureBlackVeil = luma.maxLum < 24 && luma.avgLum < 12 && luma.avgAlpha > 200;
  if (isPureBlackVeil && (radius > 10 || isBackdropNamed)) {
    const elKey = (opts.elementLabel ?? 'AIRE').toUpperCase();
    const tintHex =
      elKey === 'FUEGO'
        ? 0x3b1d2e
        : elKey === 'BOSQUE'
          ? 0x163830
          : elKey === 'MONTANA'
            ? 0x3b2d18
            : 0x162b52;
    // Sustituir el negro sólido por un halo/velo atmosférico translúcido que deja ver el estadio y la acción
    mat.map = null;
    mat.color.setHex(tintHex);
    mat.transparent = true;
    mat.depthWrite = false;
    const capOpacity = radius > 120 || isBackdropNamed ? 0.24 : 0.16;
    mat.opacity = Math.min(mat.opacity, capOpacity);
    mat.userData.maxOpacityInStadium = capOpacity;
    mat.needsUpdate = true;
    return;
  }

  // Caso 2: Domo o fondo muy oscuro de gran tamaño (ej. Material19_copy, ast_ryuhai, black en 102410)
  const isDarkLargeBackdrop =
    (radius > 45 || isBackdropNamed) && luma.avgLum < 38 && luma.maxLum < 120 && luma.avgAlpha > 160;
  if (isDarkLargeBackdrop) {
    mat.transparent = true;
    mat.depthWrite = false;
    const capOpacity = opts.hasFullSpaceBackdrop ? 0.52 : 0.34;
    mat.opacity = Math.min(mat.opacity, capOpacity);
    mat.userData.maxOpacityInStadium = capOpacity;
    mat.needsUpdate = true;
    return;
  }

  // Caso 3: Fondo espacial/dimensional oscuro o con nombre de fondo gigante (ej. black en 102410, space_cylind, a_space_2, stop_bg):
  // mantener colores/estrellas vivos en semitransparencia para que el vórtice destaque sobre la atmósfera sin negro plano
  if (isBackdropNamed && luma.avgLum < 56 && luma.avgAlpha > 110 && radius > 35) {
    mat.transparent = true;
    mat.depthWrite = false;
    const capOpacity = radius > 150 ? 0.38 : 0.58;
    mat.opacity = Math.min(mat.opacity, capOpacity);
    mat.userData.maxOpacityInStadium = capOpacity;
    mat.needsUpdate = true;
  }
  void maxVc;
}

/**
 * Entorno de estadio/campo 3D luminoso estilo anime Inazuma Eleven:
 *  - Domo de cielo azul/atardecer con nubes y horizonte verde (o atmósfera cósmica elemental en técnicas espaciales).
 *  - Césped amplio (delantal exterior 2200×2200 + campo nítido 560×820 con franjas y líneas blancas).
 *  - `FrontSide` en el césped sin apagado brusco en cámaras bajas (`y < 1.2`): siempre visible y sin pantallas negras.
 *  - Porterías con red reticulada completa, vallas publicitarias, gradas coloridas y torres de focos.
 */
export function buildStadiumEnvironment(
  THREE: typeof ThreeNamespace,
  hasFullSpaceBackdrop: boolean,
  elementLabel = 'AIRE',
): StadiumEnvironmentHandle {
  const group = new THREE.Group();
  const textures: ThreeNamespace.Texture[] = [];

  // 1. Domo de cielo/horizonte atmosférico real (`BackSide`, nunca vacío negro plano)
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 256;
  skyCanvas.height = 128;
  const skyCtx = skyCanvas.getContext('2d');
  if (skyCtx) {
    const grad = skyCtx.createLinearGradient(0, 0, 0, 128);
    if (hasFullSpaceBackdrop) {
      const el = elementLabel.toUpperCase();
      const midBand =
        el === 'FUEGO'
          ? '#4a1d3d'
          : el === 'BOSQUE'
            ? '#16424a'
            : el === 'MONTANA'
              ? '#42311b'
              : '#1e3a78';
      grad.addColorStop(0.0, '#101d42');
      grad.addColorStop(0.35, midBand);
      grad.addColorStop(0.55, '#2b4c8c');
      grad.addColorStop(0.75, '#19325e');
      grad.addColorStop(1.0, '#102042');
      skyCtx.fillStyle = grad;
      skyCtx.fillRect(0, 0, 256, 128);
      // Estrellas luminosas suaves para profundidad cósmica
      for (let i = 0; i < 95; i++) {
        const sx = (i * 73 + 17) % 256;
        const sy = (i * 41 + 9) % 118;
        const r = i % 5 === 0 ? 1.7 : 1.0;
        skyCtx.fillStyle = i % 3 === 0 ? 'rgba(224,242,254,0.85)' : 'rgba(254,240,138,0.65)';
        skyCtx.fillRect(sx, sy, r, r);
      }
    } else {
      // Cielo luminoso de estadio Inazuma Eleven (azul vivo -> horizonte soleado -> perímetro verde)
      grad.addColorStop(0.0, '#1d4ed8');
      grad.addColorStop(0.24, '#3b82f6');
      grad.addColorStop(0.42, '#7dd3fc');
      grad.addColorStop(0.50, '#dbeafe');
      grad.addColorStop(0.54, '#2d7a3e');
      grad.addColorStop(0.72, '#1f612d');
      grad.addColorStop(1.0, '#154721');
      skyCtx.fillStyle = grad;
      skyCtx.fillRect(0, 0, 256, 128);

      // Nubes suaves estilo anime en la mitad superior del cielo
      skyCtx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      for (let i = 0; i < 14; i++) {
        const cx = (i * 47 + 12) % 256;
        const cy = 22 + (i % 4) * 9;
        const cw = 26 + (i % 3) * 14;
        const ch = 5 + (i % 2) * 3;
        skyCtx.beginPath();
        skyCtx.ellipse(cx, cy, cw, ch, 0, 0, Math.PI * 2);
        skyCtx.fill();
      }
    }
  }
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.wrapS = THREE.RepeatWrapping;
  skyTex.needsUpdate = true;
  textures.push(skyTex);

  const skyGeo = new THREE.SphereGeometry(1850, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.renderOrder = -30;
  group.add(skyMesh);

  // 2. Delantal exterior de césped amplio (2200×2200) para eliminar cualquier borde negro en giros amplios
  const apronGeo = new THREE.PlaneGeometry(2200, 2200);
  const apronMat = new THREE.MeshBasicMaterial({
    color: hasFullSpaceBackdrop ? 0x162952 : 0x1f682e,
    side: THREE.FrontSide,
  });
  const apronMesh = new THREE.Mesh(apronGeo, apronMat);
  apronMesh.rotation.x = -Math.PI / 2;
  apronMesh.position.set(0, -0.35, 0);
  apronMesh.renderOrder = -15;
  apronMesh.visible = !hasFullSpaceBackdrop;
  group.add(apronMesh);

  // 3. Césped principal nítido (512×512) con franjas vibrantes, líneas blancas reglamentarias y luz de estadio
  const turfCanvas = document.createElement('canvas');
  turfCanvas.width = 512;
  turfCanvas.height = 512;
  const ctx = turfCanvas.getContext('2d');
  if (ctx) {
    const stripes = 18;
    const stripeH = turfCanvas.height / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#247c35' : '#2f9641';
      ctx.fillRect(0, i * stripeH, turfCanvas.width, stripeH);
    }
    // Grano fino pixel-art de hierba
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    for (let y = 0; y < 512; y += 12) {
      for (let x = (y % 24) / 2; x < 512; x += 24) {
        ctx.fillRect(x, y, 5, 2);
      }
    }
    // Halo radial luminoso del estadio en el centro
    const spot = ctx.createRadialGradient(256, 256, 24, 256, 256, 280);
    spot.addColorStop(0, 'rgba(255, 255, 230, 0.14)');
    spot.addColorStop(0.7, 'rgba(255, 255, 255, 0)');
    spot.addColorStop(1, 'rgba(10, 42, 20, 0.22)');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, 512, 512);

    // Líneas blancas nítidas del terreno
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 5;
    ctx.strokeRect(26, 26, 460, 460);
    ctx.beginPath();
    ctx.moveTo(26, 256);
    ctx.lineTo(486, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(256, 256, 56, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath();
    ctx.arc(256, 256, 5, 0, Math.PI * 2);
    ctx.fill();
    // Áreas grandes y pequeñas
    ctx.strokeRect(136, 26, 240, 74);
    ctx.strokeRect(136, 412, 240, 74);
    ctx.strokeRect(196, 26, 120, 32);
    ctx.strokeRect(196, 454, 120, 32);
  }
  const turfTex = new THREE.CanvasTexture(turfCanvas);
  turfTex.magFilter = THREE.LinearFilter;
  turfTex.minFilter = THREE.LinearMipmapLinearFilter;
  turfTex.colorSpace = THREE.SRGBColorSpace;
  turfTex.needsUpdate = true;
  textures.push(turfTex);

  const groundGeo = new THREE.PlaneGeometry(580, 840);
  const groundMat = new THREE.MeshBasicMaterial({
    map: turfTex,
    side: THREE.FrontSide,
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(0, -0.18, 0);
  groundMesh.renderOrder = -10;
  groundMesh.visible = !hasFullSpaceBackdrop;
  group.add(groundMesh);

  // 4. Porterías con red completa (fondo + laterales + techo), vallas publicitarias, gradas coloridas y torres de focos
  if (!hasFullSpaceBackdrop) {
    const netCanvas = document.createElement('canvas');
    netCanvas.width = 64;
    netCanvas.height = 32;
    const nctx = netCanvas.getContext('2d');
    if (nctx) {
      nctx.clearRect(0, 0, 64, 32);
      nctx.strokeStyle = 'rgba(241,245,249,0.58)';
      nctx.lineWidth = 1.2;
      for (let x = 0; x <= 64; x += 6) {
        nctx.beginPath();
        nctx.moveTo(x, 0);
        nctx.lineTo(x, 32);
        nctx.stroke();
      }
      for (let y = 0; y <= 32; y += 6) {
        nctx.beginPath();
        nctx.moveTo(0, y);
        nctx.lineTo(64, y);
        nctx.stroke();
      }
    }
    const netTex = new THREE.CanvasTexture(netCanvas);
    netTex.magFilter = THREE.NearestFilter;
    netTex.minFilter = THREE.NearestFilter;
    netTex.generateMipmaps = false;
    netTex.colorSpace = THREE.SRGBColorSpace;
    textures.push(netTex);

    const postMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const netMat = new THREE.MeshBasicMaterial({
      map: netTex,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const buildGoal = (zPos: number, dir: number): void => {
      const g = new THREE.Group();
      const postGeo = new THREE.BoxGeometry(2.6, 38, 2.6);
      const crossGeo = new THREE.BoxGeometry(110, 2.6, 2.6);
      const leftPost = new THREE.Mesh(postGeo, postMat);
      leftPost.position.set(-54, 19, 0);
      const rightPost = new THREE.Mesh(postGeo, postMat);
      rightPost.position.set(54, 19, 0);
      const crossbar = new THREE.Mesh(crossGeo, postMat);
      crossbar.position.set(0, 38, 0);
      const backNet = new THREE.Mesh(new THREE.PlaneGeometry(108, 38), netMat);
      backNet.position.set(0, 19, dir * 20);
      const topNet = new THREE.Mesh(new THREE.PlaneGeometry(108, 20), netMat);
      topNet.rotation.x = Math.PI / 2;
      topNet.position.set(0, 38, dir * 10);
      const sideNetL = new THREE.Mesh(new THREE.PlaneGeometry(20, 38), netMat);
      sideNetL.rotation.y = Math.PI / 2;
      sideNetL.position.set(-54, 19, dir * 10);
      const sideNetR = new THREE.Mesh(new THREE.PlaneGeometry(20, 38), netMat);
      sideNetR.rotation.y = Math.PI / 2;
      sideNetR.position.set(54, 19, dir * 10);
      g.add(leftPost, rightPost, crossbar, backNet, topNet, sideNetL, sideNetR);
      g.position.set(0, -0.15, zPos);
      group.add(g);
    };
    buildGoal(-378, -1);
    buildGoal(378, 1);

    // Textura pintada de gradas lejanas + vallas publicitarias suaves (enmarca el horizonte sin invadir primeros planos)
    const standCanvas = document.createElement('canvas');
    standCanvas.width = 256;
    standCanvas.height = 96;
    const sctx = standCanvas.getContext('2d');
    if (sctx) {
      // Techo/borde superior y gradas en tonos estadio suaves
      sctx.fillStyle = '#2d4769';
      sctx.fillRect(0, 0, 256, 74);
      sctx.fillStyle = '#476487';
      sctx.fillRect(0, 0, 256, 6);
      const rowColors = ['#60a5fa', '#fcd34d', '#e2e8f0', '#f87171', '#7dd3fc', '#cbd5e1'];
      for (let row = 0; row < 6; row++) {
        const ry = 10 + row * 10;
        sctx.fillStyle = row % 2 === 0 ? '#324d70' : '#28405e';
        sctx.fillRect(0, ry, 256, 9);
        for (let x = 3; x < 253; x += 7) {
          sctx.fillStyle = rowColors[(x + row * 5) % rowColors.length];
          sctx.globalAlpha = 0.72;
          sctx.fillRect(x, ry + 3, 3, 3);
        }
        sctx.globalAlpha = 1;
      }
      // Valla publicitaria inferior limpia estilo torneo Frontier
      sctx.fillStyle = '#15345c';
      sctx.fillRect(0, 74, 256, 22);
      sctx.fillStyle = '#fbbf24';
      sctx.fillRect(0, 74, 256, 2);
      for (let b = 0; b < 8; b++) {
        sctx.fillStyle = b % 2 === 0 ? '#1d4ed8' : '#0369a1';
        sctx.fillRect(b * 32 + 2, 78, 28, 14);
        sctx.fillStyle = 'rgba(248, 250, 252, 0.82)';
        sctx.fillRect(b * 32 + 6, 83, 20, 4);
      }
    }
    const standTex = new THREE.CanvasTexture(standCanvas);
    standTex.wrapS = THREE.RepeatWrapping;
    standTex.repeat.set(5, 1);
    standTex.colorSpace = THREE.SRGBColorSpace;
    standTex.needsUpdate = true;
    textures.push(standTex);

    const standMat = new THREE.MeshBasicMaterial({ map: standTex, side: THREE.DoubleSide });
    const standBack = new THREE.Mesh(new THREE.PlaneGeometry(980, 68), standMat);
    standBack.position.set(0, 33, -560);
    const standFront = new THREE.Mesh(new THREE.PlaneGeometry(980, 68), standMat);
    standFront.rotation.y = Math.PI;
    standFront.position.set(0, 33, 560);
    const standLeft = new THREE.Mesh(new THREE.PlaneGeometry(1120, 68), standMat);
    standLeft.rotation.y = Math.PI / 2;
    standLeft.position.set(-490, 33, 0);
    const standRight = new THREE.Mesh(new THREE.PlaneGeometry(1120, 68), standMat);
    standRight.rotation.y = -Math.PI / 2;
    standRight.position.set(490, 33, 0);
    group.add(standBack, standFront, standLeft, standRight);

    // Torres de iluminación en las 4 esquinas exteriores del estadio
    const towerMat = new THREE.MeshBasicMaterial({ color: 0x64748b });
    const lampMat = new THREE.MeshBasicMaterial({
      color: 0xfef9c3,
      transparent: true,
      opacity: 0.9,
      fog: false,
    });
    const towerGeo = new THREE.BoxGeometry(5, 225, 5);
    const lampGeo = new THREE.BoxGeometry(36, 13, 5);
    for (const [lx, lz] of [
      [-455, -525],
      [455, -525],
      [-455, 525],
      [455, 525],
    ]) {
      const tower = new THREE.Mesh(towerGeo, towerMat);
      tower.position.set(lx, 112, lz);
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.position.set(lx, 226, lz);
      lamp.lookAt(0, 0, 0);
      group.add(tower, lamp);
    }
  }

  const backgroundColor = new THREE.Color(hasFullSpaceBackdrop ? 0x101d42 : 0x2563eb);
  const fog = new THREE.FogExp2(hasFullSpaceBackdrop ? 0x101d42 : 0x60a5fa, 0.00045);
  return { group, groundMesh, textures, backgroundColor, fog };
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
   * Resuelve los módulos 3D reales del jugador (`body` en su talla `std`/`big`/`small` + `head_<faceId>`),
   * SIN fallback silencioso a Axel Blaze.
   */
  private resolveModularActorParts(
    romId?: number,
    kit: 'home' | 'away' = 'home',
    overrideFaceId?: number,
    overrideIsGk?: boolean,
  ): { bodyUrl: string; headUrl: string | null; faceId: number | null; isGk: boolean; bodyType: BodyTypeName } {
    const idx = this.playersIndexCache;
    const entry = romId !== undefined ? idx?.players[String(romId)] : undefined;

    const faceId = overrideFaceId ?? entry?.[0] ?? null;
    const isGk = overrideIsGk ?? Boolean(entry?.[1]);
    const bodyTypeIdx = entry && entry.length >= 3 ? (entry[2] ?? 0) : 0;
    const bodyType: BodyTypeName = BODY_TYPE_NAMES[bodyTypeIdx] ?? 'std';
    const roleSuffix = isGk ? 'gk' : 'field';
    const sizedBodyKey = `${bodyType}_${kit}_${roleSuffix}`;
    const legacyBodyKey = `${kit}_${roleSuffix}`;
    const bodyRel = idx?.bodies?.[sizedBodyKey] ?? idx?.bodies?.[legacyBodyKey] ?? `bodies/body_${legacyBodyKey}.glb`;
    const bodyUrl = `${MODELS3D_BASE_URL}/${bodyRel}`;
    const headUrl = faceId !== null ? `${MODELS3D_BASE_URL}/heads/head_${faceId}.glb` : null;

    if (headUrl === null && romId !== undefined) {
      console.warn(`[Cutscene3DOverlay] Sin módulo 3D de cabeza para romId=${romId}`);
    }

    return { bodyUrl, headUrl, faceId, isGk, bodyType };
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
   * Reproduce una cinemática 3D real con:
   *  - Ensamblaje modular en runtime para los 1 739 jugadores (0 fallback a Axel).
   *  - Interpolación fluida sub-frame en cámara, BMA0 y BTA0 respetando cortes duros de `CTB\0`.
   *  - Micro-sacudida y flash sutil en impactos y rupturas de portero.
   *  - Liberación completa de geometrías, materiales y texturas WebGL (0 fugas de memoria).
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
    const selectedBranch =
      requestedBranch !== 'main' ? tracks.branches?.[requestedBranch] : undefined;
    const activeTimeline = selectedBranch?.timeline?.length ? selectedBranch.timeline : tracks.timeline;
    const masterTotal = Math.max(1, selectedBranch?.masterFrames ?? tracks.meta.masterFrames);
    const effectiveBranch: CutsceneBranch = selectedBranch ? requestedBranch : 'main';
    const bgMode: CutsceneBackgroundMode = request.backgroundMode ?? loadCutsceneBackgroundMode();
    const playbackSpeed: CutsceneSpeedMode = request.playbackSpeed ?? loadCutsceneSpeedMode();
    const enableJuice = request.enableJuice ?? true;

    if (this.isPlaying) {
      this.skipCurrent();
    }

    const primaryParts = this.resolveModularActorParts(
      request.actorRomId,
      request.actorKit ?? 'home',
      request.actorFaceId,
      request.actorIsGk,
    );

    // Recopilar los retratos 64x64 de todos los participantes (1 en individuales, 2-3 en combinadas)
    const actorCount = Math.max(1, tracks.meta.actorCount ?? 1);
    const portraitFaceIds: number[] = [];
    if (primaryParts.faceId !== null) {
      portraitFaceIds.push(primaryParts.faceId);
    }
    if (actorCount > 1) {
      const allyIds = request.allyRomIds ?? [];
      const allyFaces = request.allyFaceIds ?? [];
      for (let i = 0; i < actorCount - 1; i++) {
        const fid =
          allyFaces[i] ??
          (allyIds[i] !== undefined
            ? this.playersIndexCache?.players[String(allyIds[i])]?.[0]
            : undefined);
        if (typeof fid === 'number' && !portraitFaceIds.includes(fid)) {
          portraitFaceIds.push(fid);
        }
      }
    }

    const elKey = (request.elementLabel ?? '').toUpperCase();
    const elTheme = ELEMENT_THEME_MAP[elKey] ?? ELEMENT_THEME_MAP.FUEGO;
    const tagBadgeHtml =
      request.specialTag === 'L'
        ? '<span class="cutscene3d-tag cutscene3d-tag--long">L</span>'
        : request.specialTag === 'B'
          ? '<span class="cutscene3d-tag cutscene3d-tag--block">B</span>'
          : '';
    const portraitsHtml = portraitFaceIds
      .map(
        (fid, idx) =>
          `<img class="cutscene3d-portrait ${idx > 0 ? 'cutscene3d-portrait--ally' : ''}" src="/assets/ie2/faces/face_${fid}.png" alt="" width="48" height="48" />`,
      )
      .join('');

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
        data-speed="${playbackSpeed}"
        data-actor-rom-id="${request.actorRomId ?? ''}"
        data-actor-face-id="${primaryParts.faceId ?? ''}"
        data-actor-count="${actorCount}"
        data-portrait-count="${portraitFaceIds.length}"
      >
        <div class="cutscene3d-canvas-wrap" data-role="cutscene-canvas-wrap"></div>
        <div class="cutscene3d-vignette"></div>
        <div class="cutscene3d-flash" data-role="cutscene-flash"></div>
        <div class="cutscene3d-wipe is-enter" data-role="cutscene-wipe"></div>
        <div class="cutscene3d-banner ${elTheme.css}" data-role="cutscene-banner">
          ${portraitsHtml ? `<div class="cutscene3d-portraits">${portraitsHtml}</div>` : ''}
          <div class="cutscene3d-banner-body">
            <div class="cutscene3d-banner-kicker">
              <span>${escapeHtml(request.actorName ?? 'SUPERTÉCNICA')}</span>
              ${request.elementLabel ? `<span class="cutscene3d-el-pill">${escapeHtml(elTheme.label)}</span>` : ''}
              ${tagBadgeHtml}
              ${actorCount > 1 ? `<span class="cutscene3d-combo-pill">${actorCount}P</span>` : ''}
              ${kickerSub ? `<span>${escapeHtml(kickerSub)}</span>` : ''}
            </div>
            <div class="cutscene3d-banner-title">⚡ ${escapeHtml(request.title)}</div>
          </div>
        </div>
        <button type="button" class="cutscene3d-skip-btn" data-action="CUTSCENE_SKIP">
          ⏭ Saltar (Espacio / Clic)${playbackSpeed > 1 ? ` · ${playbackSpeed}×` : ''}
        </button>
      </div>
    `;

    const canvasWrap = this.container.querySelector<HTMLElement>('[data-role="cutscene-canvas-wrap"]');
    const flashEl = this.container.querySelector<HTMLElement>('[data-role="cutscene-flash"]');
    const wipeEl = this.container.querySelector<HTMLElement>('[data-role="cutscene-wipe"]');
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
      const allTexturesToDispose = new Set<ThreeNamespace.Texture>();
      const allGeometriesToDispose = new Set<ThreeNamespace.BufferGeometry>();
      const allMaterialsToDispose = new Set<ThreeNamespace.Material>();
      let resizeObserver: ResizeObserver | null = null;

      const finish = (): void => {
        if (finished) {
          return;
        }
        finished = true;
        this.activeStopper = null;
        audioManager.stopCutsceneSfx();
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        window.removeEventListener('keydown', onKeyDown, true);
        resizeObserver?.disconnect();

        if (scene) {
          const disposedSkeletons = new Set<ThreeNamespace.Skeleton>();
          scene.traverse((obj) => {
            const sm = obj as ThreeNamespace.SkinnedMesh;
            if (sm.isSkinnedMesh && sm.skeleton && !disposedSkeletons.has(sm.skeleton)) {
              disposedSkeletons.add(sm.skeleton);
              sm.skeleton.dispose();
            }
            const sprite = obj as ThreeNamespace.Sprite;
            if (sprite.isSprite) {
              if (sprite.geometry) allGeometriesToDispose.add(sprite.geometry);
              if (sprite.material) {
                collectMaterialTextures(sprite.material, allTexturesToDispose);
                allMaterialsToDispose.add(sprite.material);
              }
              return;
            }
            const mesh = obj as ThreeNamespace.Mesh;
            if (!mesh.isMesh) return;
            if (mesh.geometry) allGeometriesToDispose.add(mesh.geometry);
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const mat of mats) {
              if (!mat) continue;
              collectMaterialTextures(mat, allTexturesToDispose);
              allMaterialsToDispose.add(mat);
            }
          });
        }
        for (const tex of allTexturesToDispose) {
          tex.dispose();
        }
        allTexturesToDispose.clear();
        for (const mat of allMaterialsToDispose) {
          mat.dispose();
        }
        allMaterialsToDispose.clear();
        for (const geo of allGeometriesToDispose) {
          geo.dispose();
        }
        allGeometriesToDispose.clear();

        if (renderer) {
          renderer.renderLists.dispose();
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
        const aspect = width / height;
        // Encuadre fiel 4:3 -> 16:9: en Three.js camera.fov es vertical, por lo que mantener
        // baseFov (con +1.5° de aire extra en panorámico) preserva el encuadre vertical de DS sin cortar cabezas
        const baseFov = tracks.meta.defaultFovDeg ?? 40;
        const computeFramedFov = (asp: number): number =>
          asp > 1.55 ? Math.min(44, baseFov + 2.0) : baseFov;

        scene = new THREE.Scene();
        scene.background = new THREE.Color(bgMode === 'stadium' ? 0x071022 : 0x000000);

        const camera = new THREE.PerspectiveCamera(
          computeFramedFov(aspect),
          aspect,
          0.5,
          3200,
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
            const asp = w / h;
            camera.aspect = asp;
            camera.fov = computeFramedFov(asp);
            camera.updateProjectionMatrix();
            renderer.setSize(w, h);
          });
          resizeObserver.observe(canvasWrap);
        }

        // Iluminación equilibrada de contraste: resalta al jugador sin lavar efectos de hielo/rayo/agua
        scene.add(new THREE.HemisphereLight(0xdbeafe, 0x103820, 1.32));
        scene.add(new THREE.AmbientLight(0xffffff, 0.88));
        const keyLight = new THREE.DirectionalLight(0xfff7e6, 1.18);
        keyLight.position.set(42, 95, 65);
        scene.add(keyLight);
        const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.65);
        rimLight.position.set(-45, 36, -55);
        scene.add(rimLight);

        const gltfLoader = new GLTFLoaderCtor();
        const texLoader = new THREE.TextureLoader();

        const configureNdsTexture = (
          tex: ThreeNamespace.Texture | null | undefined,
          hint?: FxMaterialHint,
          smoothGlow = false,
        ): void => {
          if (!tex) return;
          const filter = smoothGlow ? THREE.LinearFilter : THREE.NearestFilter;
          tex.magFilter = filter;
          tex.minFilter = filter;
          tex.generateMipmaps = false;
          tex.colorSpace = THREE.SRGBColorSpace;
          if (hint?.wrapS) {
            tex.wrapS = mapWrapMode(THREE, hint.wrapS);
          }
          if (hint?.wrapT) {
            tex.wrapT = mapWrapMode(THREE, hint.wrapT);
          }
          tex.needsUpdate = true;
          allTexturesToDispose.add(tex);
        };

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

        const hasFullSpaceBackdrop = detectFullSpaceBackdrop(activeEffectsMeta);

        let stadiumEnv: StadiumEnvironmentHandle | null = null;
        if (bgMode === 'stadium') {
          stadiumEnv = buildStadiumEnvironment(THREE, hasFullSpaceBackdrop, elKey);
          scene.background = stadiumEnv.backgroundColor.clone();
          scene.fog = stadiumEnv.fog;
          scene.add(stadiumEnv.group);
          for (const t of stadiumEnv.textures) {
            allTexturesToDispose.add(t);
          }
        }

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
          readonly bodyType: BodyTypeName;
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
              bodyType: parts.bodyType,
            });
          } else if (request.opponentRomId !== undefined || spec.roleIndex > 0) {
            const rid = oppRoster[spec.roleIndex] ?? request.opponentRomId;
            if (rid !== undefined) {
              const parts = this.resolveModularActorParts(rid, oppKit);
              actorsToAssemble.push({
                spec,
                bodyUrl: parts.bodyUrl,
                headUrl: parts.headUrl,
                bodyType: parts.bodyType,
              });
            }
          }
        }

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
        const [
          assembledActors,
          actorAnimGltf,
          ballGltf,
          loadedEffectsGltf,
          loadedTexPairs,
          cutsceneSfxEvents,
        ] = await Promise.all([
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
              return [tname, tex];
            }),
          ),
          audioManager.prepareCutsceneSfxTimeline(targetAnimId, effectiveBranch),
        ]);

        if (finished || !scene || !renderer) {
          // Asegurar limpieza incluso si se saltó durante el await de carga
          for (const g of assembledActors) {
            g.traverse((o) => {
              const m = o as ThreeNamespace.Mesh;
              if (m.isMesh) {
                m.geometry?.dispose();
                const ms = Array.isArray(m.material) ? m.material : [m.material];
                for (const mt of ms) {
                  collectMaterialTextures(mt, allTexturesToDispose);
                  mt?.dispose();
                }
              }
            });
          }
          for (const t of allTexturesToDispose) t.dispose();
          return;
        }

        const fxTexturesByName = new Map<string, ThreeNamespace.Texture>(loadedTexPairs);

        const prepareChar = (root: ThreeNamespace.Object3D): void => {
          root.traverse((obj) => {
            const mesh = obj as ThreeNamespace.Mesh;
            if (!mesh.isMesh) return;
            mesh.frustumCulled = false;
            mesh.renderOrder = 6;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const mat of mats) {
              const std = mat as ThreeNamespace.MeshStandardMaterial;
              if (!std) continue;
              collectMaterialTextures(std, allTexturesToDispose);
              configureNdsTexture(std.map);
              // Garantizar cuerpo/cabeza siempre sólidos y double-sided (cero huecos por culling o alfa)
              std.side = THREE.DoubleSide;
              std.depthWrite = true;
              if (std.transparent) {
                std.transparent = false;
                std.alphaTest = 0.5;
              }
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
          readonly maxTime: number;
        }
        const sharedClip = actorAnimGltf.animations[0];
        const clipsByBodyType = new Map<BodyTypeName, ThreeNamespace.AnimationClip>();
        const getClipForBodyType = (bt: BodyTypeName): ThreeNamespace.AnimationClip | undefined => {
          if (!sharedClip) return undefined;
          let cached = clipsByBodyType.get(bt);
          if (!cached) {
            cached = retargetClipForBodyType(
              THREE,
              sharedClip,
              bt,
              this.playersIndexCache?.skeletonRestPos,
            );
            clipsByBodyType.set(bt, cached);
          }
          return cached;
        };

        const actorRuntimes: ActiveActorRuntime[] = [];
        for (let i = 0; i < actorsToAssemble.length; i++) {
          const actorRoot = assembledActors[i];
          prepareChar(actorRoot);
          scene.add(actorRoot);
          const mixer = new THREE.AnimationMixer(actorRoot);
          const bodyClip = getClipForBodyType(actorsToAssemble[i].bodyType);
          let maxTime = 0;
          if (bodyClip) {
            const act = mixer.clipAction(bodyClip);
            act.setLoop(THREE.LoopOnce, 1);
            act.clampWhenFinished = true;
            act.play();
            maxTime = Math.max(0, bodyClip.duration - 1e-4);
          }
          actorRuntimes.push({
            spec: actorsToAssemble[i].spec,
            root: actorRoot,
            mixer,
            maxTime,
          });
        }

        // 2. Balón (textura nítida pixel-art + halo elemental sutil durante tiros)
        let ballMixer: ThreeNamespace.AnimationMixer | null = null;
        let ballMaxTime = 0;
        let ballRoot: ThreeNamespace.Group | null = null;
        let ballHaloSprite: ThreeNamespace.Sprite | null = null;
        let ballAnchorBone: ThreeNamespace.Object3D | null = null;
        if (ballGltf) {
          ballRoot = ballGltf.scene;
          prepareChar(ballRoot);
          const crispBallTex = createCrispSoccerBallTexture(THREE);
          allTexturesToDispose.add(crispBallTex);
          ballRoot.traverse((obj) => {
            const mesh = obj as ThreeNamespace.Mesh;
            if (mesh.isMesh) {
              const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
              for (const mat of mats) {
                const std = mat as ThreeNamespace.MeshStandardMaterial;
                if (std && std.map) {
                  collectMaterialTextures(std, allTexturesToDispose);
                  std.map = crispBallTex;
                  std.needsUpdate = true;
                }
              }
            }
            if ((obj as ThreeNamespace.Bone).isBone) {
              ballAnchorBone = obj;
            }
          });
          if (tracks.meta.type === 'TIRO') {
            const haloTex = createBallHaloTexture(THREE, elTheme.glowHex);
            allTexturesToDispose.add(haloTex);
            const haloMat = new THREE.SpriteMaterial({
              map: haloTex,
              transparent: true,
              opacity: 0.42,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            });
            ballHaloSprite = new THREE.Sprite(haloMat);
            ballHaloSprite.scale.set(9.5, 9.5, 1);
            ballHaloSprite.renderOrder = 15;
            scene.add(ballHaloSprite);
          }
          scene.add(ballRoot);
          ballMixer = new THREE.AnimationMixer(ballRoot);
          if (ballGltf.animations[0]) {
            const bAct = ballMixer.clipAction(ballGltf.animations[0]);
            bAct.setLoop(THREE.LoopOnce, 1);
            bAct.clampWhenFinished = true;
            bAct.play();
            ballMaxTime = Math.max(0, ballGltf.animations[0].duration - 1e-4);
          }
        }

        // 3. Capas de efecto (soporta múltiples mallas con el mismo nombre de material + bindings precompilados sin asignaciones por frame)
        interface BmaBinding {
          readonly mats: ThreeNamespace.MeshBasicMaterial[];
          readonly alpha: readonly number[] | undefined;
          readonly diffuseConst: readonly number[] | null;
          readonly diffuseFrames: readonly (readonly number[])[] | null;
        }
        interface BtpBinding {
          readonly name: string;
          readonly mats: ThreeNamespace.MeshBasicMaterial[];
          readonly texList: readonly string[];
          readonly hasBta: boolean;
          readonly hint: FxMaterialHint | undefined;
        }
        interface BtaBinding {
          readonly mats: ThreeNamespace.MeshBasicMaterial[];
          readonly track: BtaMaterialTrack;
        }
        interface ActiveEffectRuntime {
          readonly meta: EffectLayerMeta;
          readonly root: ThreeNamespace.Group;
          readonly mixer: ThreeNamespace.AnimationMixer;
          readonly maxTime: number;
          readonly bmaBindings: readonly BmaBinding[];
          readonly btpBindings: readonly BtpBinding[];
          readonly btaBindings: readonly BtaBinding[];
          readonly billboardBones: ThreeNamespace.Bone[];
          readonly billboardYBones: ThreeNamespace.Bone[];
        }
        const fxRuntimes: ActiveEffectRuntime[] = [];

        for (let i = 0; i < activeEffectsMeta.length; i++) {
          const em = activeEffectsMeta[i];
          const eGltf = loadedEffectsGltf[i];
          const materialsByName = new Map<string, ThreeNamespace.MeshBasicMaterial[]>();
          const hintsByName = new Map<string, FxMaterialHint>();
          const billboardBones: ThreeNamespace.Bone[] = [];
          const billboardYBones: ThreeNamespace.Bone[] = [];
          const hints = em.fxMaterialHints ?? {};
          const btaMats = em.bta?.materials ?? {};
          const bbSet = new Set(em.billboardNodes ?? []);
          const bbySet = new Set(em.billboardYNodes ?? []);
          let additiveCountInLayer = 0;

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
              collectMaterialTextures(mat, allTexturesToDispose);
              const hint = hints[mat.name];
              if (hint) {
                hintsByName.set(mat.name, hint);
              }

              const alphaMode = hint?.alphaMode ?? 'blend';
              const isAdditive = hint?.blendHint === 'additive';
              const isOpaque = alphaMode === 'opaque' && !isAdditive;
              const isMask = alphaMode === 'mask' && !isAdditive;
              const isBlend = !isOpaque && !isMask;
              if (isBlend) hasTranslucent = true;
              if (isAdditive) additiveCountInLayer += 1;

              let texMap = mat.map;
              if (texMap && btaMats[mat.name]) {
                texMap = texMap.clone();
                texMap.needsUpdate = true;
              }
              // Filtrado lineal limpio en auras/halos translúcidos; Nearest nítido en opacos/máscaras pixel-art
              configureNdsTexture(texMap, hint, isBlend);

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
              prepareEffectMaterialForStadium(THREE, basic, mesh, {
                bgMode,
                hasFullSpaceBackdrop,
                elementLabel: elKey,
              });

              // Cubrir 16:9 limpiamente en quads de flash blanco puro diseñados para 4:3 DS (ej. z_white_2 en Cañón de meteoritos).
              // En SkinnedMesh el scale del nodo lo sobrescribe el hueso, por lo que escalamos la geometría alrededor de su centroide.
              const triCount = mesh.geometry?.index
                ? mesh.geometry.index.count / 3
                : (mesh.geometry?.attributes?.position?.count ?? 0) / 3;
              if (triCount <= 4 && /(white|flash|fade)/i.test(basic.name) && basic.map) {
                const luma = inspectTextureLuma(basic.map);
                if (luma && luma.avgLum > 245 && luma.avgAlpha > 245) {
                  mesh.geometry.computeBoundingBox();
                  const bb = mesh.geometry.boundingBox;
                  if (bb) {
                    const cx = (bb.min.x + bb.max.x) * 0.5;
                    const cy = (bb.min.y + bb.max.y) * 0.5;
                    const cz = (bb.min.z + bb.max.z) * 0.5;
                    mesh.geometry.translate(-cx, -cy, -cz);
                    mesh.geometry.scale(1.8, 1.8, 1.8);
                    mesh.geometry.translate(cx, cy, cz);
                    mesh.geometry.computeBoundingSphere();
                  }
                }
              }

              if (basic.transparent) {
                hasTranslucent = true;
              }
              mat.dispose();
              if (Array.isArray(mesh.material)) {
                mesh.material[mi] = basic;
              } else {
                mesh.material = basic;
              }
              let list = materialsByName.get(basic.name);
              if (!list) {
                list = [];
                materialsByName.set(basic.name, list);
              }
              list.push(basic);
            }

            mesh.renderOrder = hasTranslucent ? 12 + i * 2 : 2 + i;
          });

          // Evitar blanqueado excesivo cuando se apilan muchas capas AdditiveBlending en el mismo efecto
          if (additiveCountInLayer >= 4) {
            for (const list of materialsByName.values()) {
              for (const m of list) {
                if (m.blending === THREE.AdditiveBlending) {
                  const prevCap = typeof m.userData?.maxOpacityInStadium === 'number'
                    ? (m.userData.maxOpacityInStadium as number)
                    : 1;
                  m.userData.maxOpacityInStadium = Math.min(prevCap, 0.85);
                }
              }
            }
          }

          // Pre-compilar bindings planos (cero Object.entries en tick)
          const bmaBindings: BmaBinding[] = [];
          for (const [mname, track] of Object.entries(em.bma?.materials ?? {})) {
            const mats = materialsByName.get(mname);
            if (!mats || mats.length === 0) continue;
            let diffuseConst: readonly number[] | null = null;
            let diffuseFrames: readonly (readonly number[])[] | null = null;
            if (Array.isArray(track.diffuse) && track.diffuse.length > 0) {
              if (typeof track.diffuse[0] === 'number') {
                diffuseConst = track.diffuse as readonly number[];
              } else {
                diffuseFrames = track.diffuse as readonly (readonly number[])[];
              }
            }
            bmaBindings.push({ mats, alpha: track.alpha, diffuseConst, diffuseFrames });
          }

          const btpBindings: BtpBinding[] = [];
          for (const [mname, texList] of Object.entries(em.btp?.materials ?? {})) {
            const mats = materialsByName.get(mname);
            if (!mats || mats.length === 0 || texList.length === 0) continue;
            btpBindings.push({
              name: mname,
              mats,
              texList,
              hasBta: Boolean(btaMats[mname]),
              hint: hintsByName.get(mname),
            });
          }

          const btaBindings: BtaBinding[] = [];
          for (const [mname, track] of Object.entries(btaMats)) {
            const mats = materialsByName.get(mname);
            if (!mats || mats.length === 0) continue;
            btaBindings.push({ mats, track });
          }

          scene.add(eGltf.scene);
          const mixer = new THREE.AnimationMixer(eGltf.scene);
          let maxTime = 0;
          if (eGltf.animations[0]) {
            const eAct = mixer.clipAction(eGltf.animations[0]);
            eAct.setLoop(THREE.LoopOnce, 1);
            eAct.clampWhenFinished = true;
            eAct.play();
            maxTime = Math.max(0, eGltf.animations[0].duration - 1e-4);
          }
          fxRuntimes.push({
            meta: em,
            root: eGltf.scene,
            mixer,
            maxTime,
            bmaBindings,
            btpBindings,
            btaBindings,
            billboardBones,
            billboardYBones,
          });
        }

        const fps = tracks.meta.fps || 15;
        const camKeys = tracks.camera;
        const climaxCutIndex = Math.max(0, activeTimeline.length - 1);
        let lastCutIndex = -1;
        let shakeStrength = 0;
        let shakeDecayStart = 0;

        const triggerFlash = (isBreak: boolean): void => {
          if (!flashEl || !enableJuice) return;
          flashEl.style.background = isBreak
            ? 'radial-gradient(circle, rgba(254,215,170,0.62) 0%, rgba(239,68,68,0.28) 70%, transparent 100%)'
            : 'radial-gradient(circle, rgba(255,255,255,0.42) 0%, rgba(186,230,253,0.16) 70%, transparent 100%)';
          flashEl.classList.remove('is-flash');
          void flashEl.offsetWidth;
          flashEl.classList.add('is-flash');
        };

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
        const tmpUp = new THREE.Vector3(0, 1, 0);
        const lastValidUp = new THREE.Vector3(0, 1, 0);
        const tmpFwd = new THREE.Vector3();
        const tmpRight = new THREE.Vector3();
        const tmpQuat = new THREE.Quaternion();
        const tmpParentQuat = new THREE.Quaternion();
        const tmpWorldPos = new THREE.Vector3();
        const tmpCamPos = new THREE.Vector3();
        const tmpYAxis = new THREE.Vector3(0, 1, 0);
        const tmpZFallback = new THREE.Vector3(0, 0, -1);

        // Precompilar shaders y subir texturas a GPU antes de arrancar el reloj visual (cero tirones en el frame 1)
        try {
          renderer.compile(scene, camera);
          renderer.render(scene, camera);
        } catch {
          // ignore if context was lost
        }

        const startTs = performance.now();
        let exitTriggered = false;
        let masterAccum = 0;
        let timelineSecAccum = 0;
        let nextSfxIdx = 0;
        let lastTickTs = startTs;
        audioManager.stopCutsceneSfx();

        const tick = (now: number): void => {
          if (finished || !renderer || !scene) {
            return;
          }

          const dtSec = Math.min(0.1, Math.max(0, (now - lastTickTs) / 1000));
          lastTickTs = now;
          const prevCut = findCutForMaster(masterAccum);
          const effectiveFps = prevCut.fps ?? fps;
          masterAccum += dtSec * effectiveFps * playbackSpeed;
          timelineSecAccum += dtSec * playbackSpeed;
          const masterFloat = masterAccum;

          // Disparar cada SFX SEDL en su timestamp exacto sincronizado al reloj de cinemática (1× / 1.5×)
          while (
            nextSfxIdx < cutsceneSfxEvents.length &&
            cutsceneSfxEvents[nextSfxIdx].t <= timelineSecAccum
          ) {
            audioManager.playCutsceneEvent(cutsceneSfxEvents[nextSfxIdx]);
            nextSfxIdx += 1;
          }

          if (!exitTriggered && masterFloat >= masterTotal - 2.6 && wipeEl) {
            exitTriggered = true;
            wipeEl.classList.remove('is-enter');
            wipeEl.classList.add('is-exit');
          }
          if (masterFloat >= masterTotal - 0.5) {
            finish();
            return;
          }

          const cut = findCutForMaster(masterFloat);
          const offset = Math.max(0, masterFloat - cut.masterStart);

          // Disparar micro-sacudida + flash medido al entrar en el corte clímax o corte `_1` de ruptura
          if (cut.index !== lastCutIndex) {
            lastValidUp.set(0, 1, 0);
            const isBreakCut = effectiveBranch === 'fail' && cut.branch === '1';
            const isClimaxCut = cut.index === climaxCutIndex && activeTimeline.length >= 3;
            if (enableJuice && (isBreakCut || isClimaxCut)) {
              shakeStrength = isBreakCut ? 1.35 : 0.65;
              shakeDecayStart = now;
              triggerFlash(isBreakCut);
            }
            lastCutIndex = cut.index;
          }

          // 1. Actores (clamped a maxTime para no volver nunca a T-pose por LoopRepeat)
          for (let ai = 0; ai < actorRuntimes.length; ai++) {
            const ar = actorRuntimes[ai];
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
              const t = Math.min(ar.maxTime, mapCutRange(range, offset) / fps);
              ar.mixer.setTime(t >= 0 ? t : 0);
            } else {
              ar.root.visible = false;
            }
          }

          // 2. Balón + halo elemental en tiros
          if (ballMixer && ballRoot) {
            if (cut.ballRange) {
              ballRoot.visible = true;
              const bt = Math.min(ballMaxTime, mapCutRange(cut.ballRange, offset) / fps);
              ballMixer.setTime(bt >= 0 ? bt : 0);
              if (ballHaloSprite && ballAnchorBone) {
                ballRoot.updateMatrixWorld(true);
                ballAnchorBone.getWorldPosition(tmpWorldPos);
                ballHaloSprite.position.copy(tmpWorldPos);
                ballHaloSprite.visible = true;
              }
            } else {
              ballRoot.visible = false;
              if (ballHaloSprite) ballHaloSprite.visible = false;
            }
          }

          // 3. Cámara ROM (interpolación estrictamente dentro de `[camRange[0], camRange[1]]` + micro-shake)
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

            const roll0 = Math.atan2(k0.rollTrans?.[0] ?? 0, k0.rollTrans?.[1] ?? 1);
            const roll1 = Math.atan2(k1.rollTrans?.[0] ?? 0, k1.rollTrans?.[1] ?? 1);
            const rollAngle = lerpAngle(roll0, roll1, frac);

            // Vector `fwd` seguro ante frames degenerados (eye == lookat) y gimbal lock vertical
            tmpFwd.subVectors(lookTarget, camera.position);
            const fwdLen = tmpFwd.length();
            if (fwdLen > 1e-4) {
              tmpFwd.divideScalar(fwdLen);

              // Construir vector `up` libre de gimbal lock cuando eye y lookat casi coinciden en vertical
              if (Math.abs(tmpFwd.y) > 0.985) {
                tmpUp.copy(lastValidUp);
                tmpUp.addScaledVector(tmpFwd, -tmpUp.dot(tmpFwd));
                if (tmpUp.lengthSq() < 1e-5) {
                  tmpUp.copy(tmpZFallback).addScaledVector(tmpFwd, -tmpZFallback.dot(tmpFwd));
                }
                tmpUp.normalize();
              } else {
                tmpUp.set(0, 1, 0);
                tmpUp.addScaledVector(tmpFwd, -tmpUp.dot(tmpFwd)).normalize();
              }
              lastValidUp.copy(tmpUp);

              if (Math.abs(rollAngle) > 1e-4) {
                tmpUp.applyAxisAngle(tmpFwd, rollAngle).normalize();
              }

              // Micro-sacudida amortiguada (~380 ms) usando `tmpUp` estable
              if (shakeStrength > 0.01) {
                const dtShake = (now - shakeDecayStart) / 380;
                if (dtShake >= 1) {
                  shakeStrength = 0;
                } else {
                  const env = (1 - dtShake) * (1 - dtShake) * shakeStrength;
                  const sx = Math.sin(now * 0.075) * env;
                  const sy = Math.cos(now * 0.095) * env * 0.85;
                  tmpRight.crossVectors(tmpFwd, tmpUp).normalize();
                  camera.position.addScaledVector(tmpRight, sx);
                  camera.position.addScaledVector(tmpUp, sy);
                }
              }

              camera.up.copy(tmpUp);
              camera.lookAt(lookTarget);
            }
          }

          // 4. Efectos (BCA0 + BMA0 + BTP0 + BTA0 sobre TODAS las instancias duplicadas, 0 asignaciones por frame)
          for (let fi = 0; fi < fxRuntimes.length; fi++) {
            const fx = fxRuntimes[fi];
            const eRange = cut.effectRanges[fx.meta.index];
            if (!eRange) {
              fx.root.visible = false;
              continue;
            }
            fx.root.visible = true;
            const eFrame = mapCutRange(eRange, offset);
            const maxF = Math.max(0, fx.meta.totalFrames - 1);
            const ef0 = Math.min(maxF, Math.floor(eFrame));
            const ef1 = Math.min(maxF, Math.min(eRange[1], ef0 + 1));
            const eFrac = eFrame - Math.floor(eFrame);
            const et = Math.min(fx.maxTime, eFrame / fps);
            fx.mixer.setTime(et >= 0 ? et : 0);

            const bmaList = fx.bmaBindings;
            for (let bi = 0; bi < bmaList.length; bi++) {
              const b = bmaList[bi];
              const alphaArr = b.alpha;
              const rawA = alphaArr
                ? lerpNum(
                    alphaArr[Math.min(ef0, alphaArr.length - 1)],
                    alphaArr[Math.min(ef1, alphaArr.length - 1)],
                    eFrac,
                  )
                : 1;
              let rgbR = 1;
              let rgbG = 1;
              let rgbB = 1;
              let hasRgb = false;
              if (b.diffuseConst) {
                rgbR = b.diffuseConst[0];
                rgbG = b.diffuseConst[1];
                rgbB = b.diffuseConst[2];
                hasRgb = true;
              } else if (b.diffuseFrames) {
                const d0 = b.diffuseFrames[Math.min(ef0, b.diffuseFrames.length - 1)];
                const d1 = b.diffuseFrames[Math.min(ef1, b.diffuseFrames.length - 1)];
                if (d0 && d1 && d0.length >= 3 && d1.length >= 3) {
                  rgbR = lerpNum(d0[0], d1[0], eFrac);
                  rgbG = lerpNum(d0[1], d1[1], eFrac);
                  rgbB = lerpNum(d0[2], d1[2], eFrac);
                  hasRgb = true;
                }
              }

              const mats = b.mats;
              for (let mi = 0; mi < mats.length; mi++) {
                const mat = mats[mi];
                const maxCap = typeof mat.userData?.maxOpacityInStadium === 'number'
                  ? (mat.userData.maxOpacityInStadium as number)
                  : 1;
                const a = Math.min(rawA, maxCap);
                mat.opacity = a;
                mat.visible = a > 0.01;
                if (maxCap < 1 && !mat.map) {
                  continue;
                }
                if (hasRgb) {
                  mat.color.setRGB(rgbR, rgbG, rgbB);
                }
              }
            }

            // BTP0 ANTES que BTA0: el nuevo frame del flipbook recibe el UV SRT0 en el mismo tick
            const btpList = fx.btpBindings;
            for (let pi = 0; pi < btpList.length; pi++) {
              const b = btpList[pi];
              const tname = b.texList[Math.min(ef0, b.texList.length - 1)];
              const baseTex =
                fxTexturesByName.get(`e${fx.meta.index}_${tname}`) ?? fxTexturesByName.get(tname);
              if (!baseTex) continue;
              const mats = b.mats;
              for (let mi = 0; mi < mats.length; mi++) {
                const mat = mats[mi];
                if (mat.userData?.lastBtpKey === tname) continue;
                let tex = baseTex;
                if (b.hasBta) {
                  tex = baseTex.clone();
                  tex.needsUpdate = true;
                  allTexturesToDispose.add(tex);
                }
                if (b.hint?.wrapS) tex.wrapS = mapWrapMode(THREE, b.hint.wrapS);
                if (b.hint?.wrapT) tex.wrapT = mapWrapMode(THREE, b.hint.wrapT);
                mat.map = tex;
                mat.userData.lastBtpKey = tname;
                mat.needsUpdate = true;
              }
            }

            const btaList = fx.btaBindings;
            for (let ti = 0; ti < btaList.length; ti++) {
              const b = btaList[ti];
              const scS = sampleTrackInterp(b.track.scaleS, ef0, ef1, eFrac, 1);
              const scT = sampleTrackInterp(b.track.scaleT, ef0, ef1, eFrac, 1);
              const rot = sampleAngleInterp(b.track.rot, ef0, ef1, eFrac, 0);
              const trS = sampleTrackInterp(b.track.transS, ef0, ef1, eFrac, 0);
              const trT = sampleTrackInterp(b.track.transT, ef0, ef1, eFrac, 0);
              const mats = b.mats;
              for (let mi = 0; mi < mats.length; mi++) {
                const tex = mats[mi].map;
                if (!tex) continue;
                tex.repeat.set(scS, scT);
                tex.offset.set(trS, trT);
                tex.rotation = rot;
              }
            }

            if (fx.billboardBones.length > 0 || fx.billboardYBones.length > 0) {
              fx.root.updateMatrixWorld(true);
              for (let bi = 0; bi < fx.billboardBones.length; bi++) {
                const bone = fx.billboardBones[bi];
                if (!bone.parent) continue;
                bone.parent.getWorldQuaternion(tmpParentQuat);
                tmpQuat.copy(tmpParentQuat).invert().multiply(camera.quaternion);
                bone.quaternion.copy(tmpQuat);
                bone.updateMatrixWorld(true);
              }
              if (fx.billboardYBones.length > 0) {
                camera.getWorldPosition(tmpCamPos);
                for (let bi = 0; bi < fx.billboardYBones.length; bi++) {
                  const bone = fx.billboardYBones[bi];
                  if (!bone.parent) continue;
                  bone.getWorldPosition(tmpWorldPos);
                  const dx = tmpCamPos.x - tmpWorldPos.x;
                  const dz = tmpCamPos.z - tmpWorldPos.z;
                  const yaw = Math.atan2(dx, dz);
                  bone.parent.getWorldQuaternion(tmpParentQuat);
                  tmpQuat.setFromAxisAngle(tmpYAxis, yaw);
                  bone.quaternion.copy(tmpParentQuat).invert().multiply(tmpQuat);
                  bone.updateMatrixWorld(true);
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
