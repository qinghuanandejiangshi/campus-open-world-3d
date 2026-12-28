import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type EnvTier = 'day' | 'sunset' | 'night';
export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';

/**
 * 统一静态资产版本参数（穿透 Nginx 30 天强缓存，确保每次发版玩家立刻加载最新 json / glb）
 */
export const ASSET_BUILD_VER = '20261220v69';

/** Phase 2 后台流式延后加载的非首屏室内/远景大型资产（大幅削减首屏阻塞下载 ~3.9MB，手机端秒进图！） */
export const DEFERRED_STAGE_ASSET_IDS = new Set([
  'jsu-library-interior',
  'jsu-sanshan',
  'sanshan-desk-chair',
  'jsu-art-college',
  'campus-mechanical-college',
  'lakeside-pavilion',
  'lake-lotus-cluster',
  'campus-flagpole-plaza',
  'campus-wayfinding-sign',
  'campus-notice-board',
]);

/** 存在 512px 手机/流畅专属压缩版 (.m.webp) 与桌面精简 .webp 版的贴图白名单 */
const TIERED_WEBP_DESKTOP_BETTER = new Set([
  '/spatial-assets/_shared/fine_granite_paver.png',
  '/assets/textures/asphalt_02/diff.jpg',
  '/assets/textures/asphalt_02/nor.jpg',
  '/assets/textures/asphalt_02/rough.jpg',
  '/assets/textures/leafy_grass/diff.jpg',
  '/assets/textures/leafy_grass/nor.jpg',
  '/assets/textures/leafy_grass/rough.jpg',
  '/assets/textures/stone_tile_wall/diff.jpg',
  '/assets/textures/stone_tile_wall/nor.jpg',
  '/assets/textures/stone_tile_wall/rough.jpg',
  '/assets/textures/arch/granite_diff.jpg',
  '/assets/textures/arch/granite_nor.jpg',
  '/assets/textures/arch/brick_diff.jpg',
  '/assets/textures/arch/stucco_diff.jpg',
  '/assets/textures/arch/stucco_nor.jpg',
  '/assets/textures/arch/stucco_rough.jpg',
]);
const TIERED_MOBILE_512_SUPPORTED = new Set([
  ...TIERED_WEBP_DESKTOP_BETTER,
  '/assets/textures/arch/brick_nor.jpg',
]);

/** 首屏预加载至内存的核心路面/草坪/石材漫反射图像缓存（杜绝冷启动被 Phase 2 GLB 抢带宽导致道路/草地发白！） */
export const PRELOADED_GROUND_IMAGES = new Map<string, HTMLImageElement>();

const CORE_GROUND_DIFFUSE_URLS = [
  '/assets/textures/asphalt_02/diff.jpg',
  '/assets/textures/leafy_grass/diff.jpg',
  '/spatial-assets/_shared/fine_granite_paver.png',
  '/assets/textures/stone_tile_wall/diff.jpg',
];

/** 在首屏进度条阶段并行预下载 4 张核心地表 WebP 贴图（总计 ~200KB），确保第 0 帧即为真实沥青路与花岗岩质感 */
export function preloadCoreGroundTextures(useMobile512: boolean): Promise<void> {
  const loader = new THREE.ImageLoader();
  return Promise.all(
    CORE_GROUND_DIFFUSE_URLS.map((rawUrl) => {
      const resolvedUrl = withAssetVer(resolveTieredTextureUrl(rawUrl, useMobile512));
      if (PRELOADED_GROUND_IMAGES.has(resolvedUrl)) return Promise.resolve();
      return new Promise<void>((resolve) => {
        loader.load(
          resolvedUrl,
          (img) => {
            PRELOADED_GROUND_IMAGES.set(resolvedUrl, img);
            resolve();
          },
          undefined,
          () => resolve()
        );
      });
    })
  ).then(() => undefined);
}

/** 按设备端（手机/PC）与画质档位自动路由最佳体积贴图：手机/流畅用 512px .m.webp（省 76%~98% 流量与 4× 显存），PC 标准+用高清版 */
export function resolveTieredTextureUrl(url: string, useMobile512: boolean): string {
  if (useMobile512 && TIERED_MOBILE_512_SUPPORTED.has(url)) {
    return url.replace(/\.(png|jpg|jpeg)$/i, '.m.webp');
  }
  if (TIERED_WEBP_DESKTOP_BETTER.has(url)) {
    return url.replace(/\.(png|jpg|jpeg)$/i, '.webp');
  }
  return url;
}

/** O(1) 将任意弧度归一化到 [-π, π]，彻底杜绝 while 循环卡死 */
export function wrapAngle(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  return Math.atan2(Math.sin(rad), Math.cos(rad));
}

export function withAssetVer(url: string): string {
  if (!url || url.startsWith('data:') || url.startsWith('blob:')) return url;
  if (url.includes('v=')) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}v=${ASSET_BUILD_VER}`;
}

/**
 * 全项目共享的 GLTFLoader 工厂：统一绑定 MeshoptDecoder（支持量化 + Meshopt 压缩 GLB）
 */
export function createSharedGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

/**
 * 为「流畅画质（lowIblMode）」生成 64×32 极轻量程序化天光/太阳/地面反射图
 * 几乎 0 GPU / 0 KB 下载开销，彻底避免 scene.environment = null 导致的死哑光塑料感
 */
export function createLightweightSkyEnvMap(
  renderer: THREE.WebGLRenderer,
  tier: EnvTier
): THREE.Texture {
  const w = 64;
  const h = 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  if (tier === 'day') {
    // 真实高对比度晴空反射：澄澈蓝天 → 明亮地平线 → 深冷石板地面反光（杜绝乳白雾面塑料反射）
    grad.addColorStop(0.0, '#1660cc');
    grad.addColorStop(0.28, '#59b0f2');
    grad.addColorStop(0.48, '#dceeff');
    grad.addColorStop(0.53, '#3b4352');
    grad.addColorStop(1.0, '#1d2330');
  } else if (tier === 'sunset') {
    grad.addColorStop(0.0, '#3a4a78');
    grad.addColorStop(0.28, '#9f6c78');
    grad.addColorStop(0.48, '#f0a668');
    grad.addColorStop(0.55, '#4b3b36');
    grad.addColorStop(1.0, '#241f22');
  } else {
    grad.addColorStop(0.0, '#0a1428');
    grad.addColorStop(0.45, '#192a4a');
    grad.addColorStop(0.54, '#1b202a');
    grad.addColorStop(1.0, '#0d1118');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // 柔和太阳/月光高光斑，为车漆、车窗、金属轮毂提供清晰立体高光
  const sunX = tier === 'sunset' ? w * 0.25 : tier === 'night' ? w * 0.72 : w * 0.66;
  const sunY = tier === 'sunset' ? h * 0.42 : tier === 'night' ? h * 0.24 : h * 0.22;
  const sunR = tier === 'night' ? 6 : 11;
  const sunGrad = ctx.createRadialGradient(sunX, sunY, 0.5, sunX, sunY, sunR);
  if (tier === 'day') {
    sunGrad.addColorStop(0, 'rgba(255, 250, 232, 0.98)');
    sunGrad.addColorStop(0.4, 'rgba(255, 240, 200, 0.45)');
    sunGrad.addColorStop(1, 'rgba(255, 240, 200, 0)');
  } else if (tier === 'sunset') {
    sunGrad.addColorStop(0, 'rgba(255, 210, 145, 0.95)');
    sunGrad.addColorStop(0.45, 'rgba(255, 140, 72, 0.42)');
    sunGrad.addColorStop(1, 'rgba(255, 140, 72, 0)');
  } else {
    sunGrad.addColorStop(0, 'rgba(185, 215, 255, 0.55)');
    sunGrad.addColorStop(1, 'rgba(120, 160, 230, 0)');
  }
  ctx.fillStyle = sunGrad;
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
  ctx.fill();

  // 补光带（模拟校园路灯/建筑漫反射）
  if (tier === 'night') {
    const warm = ctx.createLinearGradient(0, h * 0.48, 0, h * 0.66);
    warm.addColorStop(0, 'rgba(255, 190, 100, 0)');
    warm.addColorStop(0.5, 'rgba(255, 190, 100, 0.22)');
    warm.addColorStop(1, 'rgba(255, 190, 100, 0)');
    ctx.fillStyle = warm;
    ctx.fillRect(0, h * 0.48, w, h * 0.18);
  }

  const raw = new THREE.CanvasTexture(c);
  raw.mapping = THREE.EquirectangularReflectionMapping;
  raw.colorSpace = THREE.SRGBColorSpace;
  raw.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envTex = pmrem.fromEquirectangular(raw).texture;
  pmrem.dispose();
  raw.dispose();
  return envTex;
}

let cachedMicroGrainNormal: THREE.CanvasTexture | null = null;

/**
 * 256×256 无缝微颗粒法线贴图（全局单例缓存，0 KB 下载）
 * 叠加于建筑墙面、石材、雕塑与织物材质，消除塑料纯色块感
 */
export function getMicroGrainNormalMap(): THREE.CanvasTexture {
  if (cachedMicroGrainNormal) return cachedMicroGrainNormal;
  const size = 256;
  const heights = new Float32Array(size * size);
  let seed = 133791;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fine = rand();
      const wave =
        0.18 * Math.sin((x / size) * Math.PI * 10) * Math.cos((y / size) * Math.PI * 10) +
        0.14 * Math.sin(((x + y) / size) * Math.PI * 18);
      heights[y * size + x] = fine * 0.68 + wave + 0.16;
    }
  }
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const strength = 2.0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = heights[y * size + ((x - 1 + size) % size)];
      const hR = heights[y * size + ((x + 1) % size)];
      const hU = heights[((y - 1 + size) % size) * size + x];
      const hD = heights[((y + 1) % size) * size + x];
      const dx = (hL - hR) * strength;
      const dy = (hU - hD) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);
      const i = (y * size + x) * 4;
      img.data[i] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  cachedMicroGrainNormal = tex;
  return tex;
}

let cachedShadowTex: THREE.CanvasTexture | null = null;
let cachedShadowGeo: THREE.PlaneGeometry | null = null;

export function getContactShadowTexture(): THREE.CanvasTexture {
  if (cachedShadowTex) return cachedShadowTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, size * 0.08, half, half, half);
  grad.addColorStop(0.0, 'rgba(6, 10, 18, 0.96)');
  grad.addColorStop(0.45, 'rgba(8, 12, 20, 0.66)');
  grad.addColorStop(0.76, 'rgba(8, 12, 20, 0.22)');
  grad.addColorStop(1.0, 'rgba(8, 12, 20, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  cachedShadowTex = tex;
  return tex;
}

/**
 * 创建贴地柔和接触阴影（Blob Shadow），彻底消灭「悬空塑料玩具感」
 * 所有实例共享 1 张贴图与 1 份单位平面几何体，开销极低
 */
export function createContactShadowMesh(
  width: number,
  depth: number,
  baseOpacity = 0.42
): THREE.Mesh {
  if (!cachedShadowGeo) {
    cachedShadowGeo = new THREE.PlaneGeometry(1, 1);
    cachedShadowGeo.rotateX(-Math.PI / 2);
  }
  const mat = new THREE.MeshBasicMaterial({
    map: getContactShadowTexture(),
    transparent: true,
    opacity: baseOpacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new THREE.Mesh(cachedShadowGeo, mat);
  mesh.scale.set(width, 1, depth);
  mesh.position.y = 0.032;
  mesh.renderOrder = 1;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.isContactShadow = true;
  mesh.userData.baseOpacity = baseOpacity;
  return mesh;
}

/** 按画质档动态更新子树内所有接触阴影浓度（流畅档无太阳阴影时适当加深） */
export function updateContactShadowOpacity(root: THREE.Object3D, isLowQuality: boolean): void {
  const mult = isLowQuality ? 1.48 : 0.85;
  root.traverse((obj) => {
    if (obj.userData?.isContactShadow && ((obj as THREE.Mesh).isMesh || (obj as THREE.InstancedMesh).isInstancedMesh)) {
      const mat = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial;
      if (mat && !Array.isArray(mat)) {
        const base = Number(obj.userData.baseOpacity ?? 0.42);
        mat.opacity = Math.min(0.84, base * mult);
      }
    }
  });
}

/**
 * 人物材质分层调校：
 * - 东亚审美二次元 VRoid 角色：采用柔光赛璐璐质感（贴图驱动轻量自发光补光 + 零塑料油光 + 清晰透明裁剪防穿帮，阴面与夜晚面容依旧清透明亮！）
 * - 圣诞老人等写实限定皮肤：保留原有 PBR 织物微颗粒法线与哑光调校
 */
export function enhanceCharacterMaterials(root: THREE.Object3D): void {
  const grain = getMicroGrainNormalMap();
  const seen = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const raw of mats) {
      if (!(raw instanceof THREE.MeshStandardMaterial) || seen.has(raw)) continue;
      seen.add(raw);
      const nm = (raw.name || '').toLowerCase();
      const isAnimeMat =
        nm.startsWith('f00_') ||
        nm.startsWith('m00_') ||
        nm.includes('_00_face') ||
        nm.includes('_00_eye') ||
        nm.includes('_00_skin') ||
        nm.includes('_00_hair') ||
        nm.includes('_01_cloth') ||
        nm.startsWith('mat_anime_');

      if (isAnimeMat) {
        const isGoldOrMetal = nm.includes('goldglasses') || nm.includes('secbadge') || nm.includes('secvisor') || nm.includes('swatgoggle');
        if (isGoldOrMetal) {
          raw.roughness = 0.24;
          raw.metalness = 0.78;
          raw.envMapIntensity = 1.15;
          raw.needsUpdate = true;
          continue;
        }
        const isFaceOrEye =
          nm.includes('face') ||
          nm.includes('eye') ||
          nm.includes('skin') ||
          nm.includes('mouth') ||
          nm.includes('brow') ||
          nm.includes('mainfaceclothatlas');
        const isOverlayBlend =
          nm.includes('eyelash') ||
          nm.includes('eyeline') ||
          nm.includes('facebrow') ||
          nm.includes('eyehighlight') ||
          nm.includes('faceline') ||
          nm.includes('hairback');
        const isCutout =
          !isOverlayBlend &&
          (nm.includes('hair') ||
            nm.includes('cloth') ||
            nm.includes('body_00_skin') ||
            nm.includes('eyeiris') ||
            nm.includes('accessoryneck') ||
            nm.includes('mainatlas'));

        raw.roughness = nm.includes('hair') ? 0.72 : 0.88;
        raw.metalness = 0.0;
        raw.envMapIntensity = isFaceOrEye ? 0.26 : 0.35;
        // 赛璐璐柔光自发光补光（以原漫反射贴图驱动，零阴影死黑脸，完美融合新海诚轻盈校园光影！）
        if (raw.map) {
          raw.emissive.setHex(0xffffff);
          raw.emissiveMap = raw.map;
          raw.emissiveIntensity = nm.includes('mainfaceclothatlas')
            ? 0.28
            : isFaceOrEye
              ? 0.34
              : nm.includes('hair')
                ? 0.22
                : 0.18;
        }
        if (isOverlayBlend) {
          raw.transparent = true;
          raw.depthWrite = false;
          raw.alphaTest = 0.02;
          raw.side = THREE.DoubleSide;
          raw.polygonOffset = true;
          raw.polygonOffsetFactor = -1;
          raw.polygonOffsetUnits = -1;
        } else if (isCutout) {
          raw.transparent = false;
          raw.depthWrite = true;
          raw.alphaTest = 0.45;
          if (nm.includes('hair') || nm.includes('cloth') || nm.includes('mainatlas')) {
            raw.side = THREE.DoubleSide;
          }
        } else {
          raw.transparent = false;
          raw.depthWrite = true;
        }
        raw.needsUpdate = true;
        continue;
      }

      if (nm.includes('skin') || nm.includes('face') || nm.includes('hand')) {
        raw.roughness = 0.64;
        raw.metalness = 0.0;
        raw.envMapIntensity = 0.48;
        if (raw.color.r > 0.94 && raw.color.g > 0.88 && raw.color.b > 0.84) {
          raw.color.multiplyScalar(0.95);
        }
      } else if (nm.includes('hair')) {
        raw.roughness = 0.46;
        raw.metalness = 0.05;
        raw.envMapIntensity = 0.72;
      } else if (nm.includes('eye') || nm.includes('glass') || nm.includes('lens')) {
        raw.roughness = 0.12;
        raw.metalness = 0.20;
        raw.envMapIntensity = 1.35;
      } else if (nm.includes('metal') || nm.includes('buckle') || nm.includes('button')) {
        raw.roughness = 0.28;
        raw.metalness = 0.82;
        raw.envMapIntensity = 1.2;
      } else if (nm.includes('avatar')) {
        raw.roughness = 0.78;
        raw.metalness = 0.01;
        raw.envMapIntensity = 0.46;
        if (raw.normalMap) {
          raw.normalScale.set(0.62, 0.62);
        } else {
          raw.normalMap = grain;
          raw.normalScale.set(0.14, 0.14);
        }
      } else {
        raw.roughness = nm.includes('shoe') || nm.includes('sneaker') || nm.includes('footwear') ? 0.68 : 0.84;
        raw.metalness = 0.02;
        raw.envMapIntensity = 0.44;
        if (!raw.map && raw.color.r > 0.92 && raw.color.g > 0.92 && raw.color.b > 0.92) {
          raw.color.multiplyScalar(0.90);
        }
        if (!raw.normalMap) {
          raw.normalMap = grain;
          raw.normalScale.set(0.14, 0.14);
        } else {
          raw.normalScale.set(0.55, 0.55);
        }
      }
      raw.needsUpdate = true;
    }
  });
}

/**
 * 载具 PBR 材质精准分层升级：高光清漆车漆、深邃镜面车窗、深黑哑光橡胶、镀铬合金轮毂、半哑光饰条
 */
export function enhanceVehiclePbrMaterial(
  mat: THREE.MeshStandardMaterial,
  matName?: string
): void {
  const nm = matName ?? mat.name ?? '';
  if (
    nm.includes('_Paint') ||
    nm === 'Mat_Bus_White' ||
    nm === 'Mat_Bus_Blue' ||
    nm === 'Mat_Bus_Green'
  ) {
    mat.roughness = 0.20;
    mat.metalness = 0.36;
    mat.envMapIntensity = 1.25;
  } else if (nm.includes('Glass')) {
    mat.color.setHex(0x0b1622);
    mat.roughness = 0.06;
    mat.metalness = 0.65;
    mat.envMapIntensity = 1.85;
    mat.transparent = true;
    mat.opacity = 0.92;
  } else if (nm.includes('Tire')) {
    mat.color.setHex(0x16191f);
    mat.roughness = 0.92;
    mat.metalness = 0.02;
    mat.envMapIntensity = 0.30;
  } else if (nm.includes('Alloy')) {
    mat.color.setHex(0xcbd5e1);
    mat.roughness = 0.24;
    mat.metalness = 0.85;
    mat.envMapIntensity = 1.35;
  } else if (nm.includes('Trim')) {
    mat.color.setHex(0x1e242c);
    mat.roughness = 0.55;
    mat.metalness = 0.25;
    mat.envMapIntensity = 0.65;
  }
  mat.needsUpdate = true;
}

/**
 * 3A 游戏级植被顶点法线向上柔化（Up-Normal Blending）：
 * 将花草/灌木顶点法线向世界 +Y 方向平滑融合，彻底消除十字卡片与扫描叶片背面变成死黑炭块！
 */
export function smoothVegetationNormals(geo: THREE.BufferGeometry, upWeight = 0.78): void {
  if (!geo.attributes.normal) {
    geo.computeVertexNormals();
  }
  const norm = geo.attributes.normal;
  if (!norm) return;
  const w = THREE.MathUtils.clamp(upWeight, 0, 1);
  const invW = 1 - w;
  for (let i = 0; i < norm.count; i++) {
    const nx = norm.getX(i) * invW;
    const ny = norm.getY(i) * invW + w;
    const nz = norm.getZ(i) * invW;
    const len = Math.hypot(nx, ny, nz) || 1;
    norm.setXYZ(i, nx / len, ny / len, nz / len);
  }
  norm.needsUpdate = true;
}

export type GlassPreset = 'curtain' | 'lobby' | 'balustrade' | 'skylight' | 'prop' | 'arch_curtain' | 'arch_lobby';

/**
 * 将普通建筑/道具玻璃材质升级为真正的物理玻璃 MeshPhysicalMaterial：
 * - arch_curtain / arch_lobby：严格还原真实高校暗烟青灰/炭灰 Low-E 镀膜玻璃（绝不发白发荧光蓝！），
 *   正面清晰呈现深沉玻璃质感与室内微光，斜视克制映出真实天光云影！
 */
export function upgradeToPhysicalGlass(
  rawMat: THREE.MeshStandardMaterial,
  preset: GlassPreset
): THREE.MeshPhysicalMaterial {
  const hasMap = Boolean(rawMat.map);
  const cfg =
    preset === 'arch_curtain'
      ? { color: rawMat.color.getHex() || 0x26363e, metalness: 0.24, roughness: 0.055, opacity: 0.82, env: 1.45, clearcoat: 0.88, ccRough: 0.04 }
      : preset === 'arch_lobby'
        ? { color: 0x354744, metalness: 0.14, roughness: 0.035, opacity: 0.34, env: 1.45, clearcoat: 0.92, ccRough: 0.03 }
        : preset === 'lobby'
          ? { color: 0xcbeeff, metalness: 0.10, roughness: 0.02, opacity: 0.34, env: 2.60, clearcoat: 1.0, ccRough: 0.02 }
          : preset === 'balustrade'
            ? { color: 0xd4f0ff, metalness: 0.08, roughness: 0.03, opacity: 0.38, env: 2.40, clearcoat: 1.0, ccRough: 0.02 }
            : preset === 'skylight'
              ? { color: 0xbce6fa, metalness: 0.14, roughness: 0.03, opacity: 0.52, env: 2.90, clearcoat: 1.0, ccRough: 0.02 }
              : preset === 'prop'
                ? { color: 0xd8f1ff, metalness: 0.08, roughness: 0.04, opacity: 0.34, env: 2.30, clearcoat: 1.0, ccRough: 0.02 }
                : { color: hasMap ? 0xd8f1ff : 0xaadcf5, metalness: 0.16, roughness: 0.03, opacity: 0.56, env: 2.85, clearcoat: 1.0, ccRough: 0.02 };

  const phys = new THREE.MeshPhysicalMaterial({
    name: rawMat.name,
    color: cfg.color,
    map: rawMat.map ?? null,
    normalMap: rawMat.normalMap ?? null,
    roughnessMap: rawMat.roughnessMap ?? null,
    emissive: rawMat.emissive.clone(),
    emissiveIntensity: rawMat.emissiveIntensity,
    emissiveMap: rawMat.emissiveMap ?? null,
    metalness: cfg.metalness,
    roughness: cfg.roughness,
    ior: 1.52,
    reflectivity: 1.0,
    clearcoat: cfg.clearcoat,
    clearcoatRoughness: cfg.ccRough,
    envMapIntensity: cfg.env,
    transparent: true,
    opacity: cfg.opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  return phys;
}

/**
 * 全局共享植被风场 Uniforms（0 CPU 顶点更新开销，GPU 着色器波浪摇曳 + 逆光次表面透光 SSS）
 * uWindStrength == 0（「流畅」档）时所有树草严格静止
 */
export const FOLIAGE_WIND_UNIFORMS = {
  uWindTime: { value: 0 },
  uWindStrength: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
  uSssDaylight: { value: 1.0 },
};

export function updateFoliageWindUniforms(
  dt: number,
  strength: number,
  sunDir?: THREE.Vector3,
  daylight = 1.0
): void {
  FOLIAGE_WIND_UNIFORMS.uWindStrength.value = strength;
  FOLIAGE_WIND_UNIFORMS.uSssDaylight.value = daylight;
  if (strength > 0.001) {
    FOLIAGE_WIND_UNIFORMS.uWindTime.value += Math.min(dt, 0.06);
  }
  if (sunDir) {
    FOLIAGE_WIND_UNIFORMS.uSunDir.value.copy(sunDir).normalize();
  }
}

let foliagePatchSeq = 0;

/**
 * 为树木/灌木/草簇/花卉材质注入 GPU 风场摇曳 + 植物逆光次表面透光（SSS）
 * 仅修改 onBeforeCompile，不增加任何 DrawCall，且使用稳定 cacheKey 避免重复编译着色器
 */
export function patchFoliageMaterial(
  mat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial,
  opts: {
    swayAmp: number;
    swayHeight: number;
    sssStrength: number;
    sssTint?: THREE.Color;
    swayFreq?: number;
  }
): void {
  const sssTint = opts.sssTint ?? new THREE.Color(0xdcf599);
  const swayFreq = opts.swayFreq ?? 1.45;
  const cacheKey = 'foliage_sway_v1';
  const uid = ++foliagePatchSeq;

  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = FOLIAGE_WIND_UNIFORMS.uWindTime;
    shader.uniforms.uWindStrength = FOLIAGE_WIND_UNIFORMS.uWindStrength;
    shader.uniforms.uSunDir = FOLIAGE_WIND_UNIFORMS.uSunDir;
    shader.uniforms.uSssDaylight = FOLIAGE_WIND_UNIFORMS.uSssDaylight;
    shader.uniforms.uSwayAmp = { value: opts.swayAmp };
    shader.uniforms.uSwayHeight = { value: Math.max(0.25, opts.swayHeight) };
    shader.uniforms.uSwayFreq = { value: swayFreq };
    shader.uniforms.uSssStrength = { value: opts.sssStrength };
    shader.uniforms.uSssTint = { value: sssTint };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        uniform float uWindStrength;
        uniform float uSwayAmp;
        uniform float uSwayHeight;
        uniform float uSwayFreq;
        varying vec3 vFoliageWorldPos;
        varying float vFoliageHeight;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float hMask = clamp(max(position.y, 0.0) / uSwayHeight, 0.0, 1.0);
        vFoliageHeight = hMask;
        float swayW = hMask * hMask;
        #ifdef USE_INSTANCING
          vec3 instAnchor = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 instAnchor = modelMatrix[3].xyz;
        #endif
        if (uWindStrength > 0.001 && uSwayAmp > 0.001) {
          float gust = sin(uWindTime * uSwayFreq + instAnchor.x * 0.14 + instAnchor.z * 0.11);
          float gustCross = cos(uWindTime * (uSwayFreq * 0.78) + instAnchor.z * 0.16 - instAnchor.x * 0.08);
          float flutter = sin(uWindTime * 3.6 + position.x * 2.4 + position.y * 1.9 + instAnchor.x * 0.35);
          float disp = (gust * 0.72 + flutter * 0.28) * uSwayAmp * uWindStrength * swayW;
          float dispZ = (gustCross * 0.56 + flutter * 0.18) * uSwayAmp * uWindStrength * swayW;
          transformed.x += disp;
          transformed.z += dispZ;
        }
        #ifdef USE_INSTANCING
          vFoliageWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vFoliageWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform float uSssDaylight;
        uniform float uSssStrength;
        uniform vec3 uSssTint;
        varying vec3 vFoliageWorldPos;
        varying float vFoliageHeight;`
      )
      .replace(
        '#include <tonemapping_fragment>',
        `// 白天柔和半球环境补亮（Wrap Ambient Lift），确保背光花草与叶片绝不变黑炭
        gl_FragColor.rgb += diffuseColor.rgb * (0.16 * uSssDaylight);
        if (uSssStrength > 0.001) {
          vec3 viewDir = normalize(vFoliageWorldPos - cameraPosition);
          float backlit = pow(clamp(dot(viewDir, uSunDir), 0.0, 1.0), 2.8);
          float rimLift = (backlit * 0.52 + 0.12) * uSssStrength * uSssDaylight * smoothstep(0.15, 0.90, vFoliageHeight);
          gl_FragColor.rgb += diffuseColor.rgb * uSssTint * rimLift;
        }
        #include <tonemapping_fragment>`
      );
  };
  // 防止重复调用触发相同对象脏标记冲突
  mat.userData.foliagePatched = uid;
  mat.needsUpdate = true;
}

/** 将任意 BufferGeometry（含 Meshopt 量化 Int16/Uint16 与 InterleavedBufferAttribute）安全解包为纯 Float32 non-indexed 格式 */
function normalizeGeoForMerge(raw: THREE.BufferGeometry, worldMat?: THREE.Matrix4): THREE.BufferGeometry | null {
  const posAttr = raw.getAttribute('position');
  if (!posAttr || posAttr.count < 3) return null;

  const indexAttr = raw.getIndex();
  const vertCount = indexAttr ? indexAttr.count : posAttr.count;
  if (vertCount < 3) return null;

  const normAttr = raw.getAttribute('normal');
  const uvAttr = raw.getAttribute('uv');
  const positions = new Float32Array(vertCount * 3);
  const normals = normAttr ? new Float32Array(vertCount * 3) : null;
  const uvs = new Float32Array(vertCount * 2);

  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const normMat = worldMat ? new THREE.Matrix3().getNormalMatrix(worldMat) : null;

  for (let i = 0; i < vertCount; i++) {
    const srcIdx = indexAttr ? indexAttr.getX(i) : i;
    tmpV.set(posAttr.getX(srcIdx), posAttr.getY(srcIdx), posAttr.getZ(srcIdx));
    if (worldMat) tmpV.applyMatrix4(worldMat);
    positions[i * 3] = tmpV.x;
    positions[i * 3 + 1] = tmpV.y;
    positions[i * 3 + 2] = tmpV.z;

    if (normals && normAttr) {
      tmpN.set(normAttr.getX(srcIdx), normAttr.getY(srcIdx), normAttr.getZ(srcIdx));
      if (normMat) tmpN.applyMatrix3(normMat).normalize();
      normals[i * 3] = tmpN.x;
      normals[i * 3 + 1] = tmpN.y;
      normals[i * 3 + 2] = tmpN.z;
    }
    if (uvAttr) {
      uvs[i * 2] = uvAttr.getX(srcIdx);
      uvs[i * 2 + 1] = uvAttr.getY(srcIdx);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (normals) {
    g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  } else {
    g.computeVertexNormals();
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return g;
}

/**
 * 将容器内满足条件的静态 Mesh 按（材质 + castShadow + 可选空间网格）合批为极少 DrawCall 的合并网格：
 * - 100% 兼容 Meshopt 量化 Int16/Uint16 顶点与 InterleavedBufferAttribute
 * - 原子化提交：仅当桶内 >= 2 个子网格且 mergeGeometries 成功返回有效几何体时才替换原网格，杜绝任何模型丢失！
 */
export function mergeStaticGroupByMaterial(
  container: THREE.Object3D,
  opts?: {
    exclude?: Set<THREE.Object3D>;
    spatialCellSize?: number;
    namePrefix?: string;
    collectMerged?: THREE.Mesh[];
  }
): THREE.Mesh[] {
  const exclude = opts?.exclude;
  const cellSize = opts?.spatialCellSize ?? 0;
  const namePrefix = opts?.namePrefix ?? 'MergedBatch';

  container.updateMatrixWorld(true);
  const invContainer = new THREE.Matrix4().copy(container.matrixWorld).invert();
  const relMat = new THREE.Matrix4();

  const isExcluded = (obj: THREE.Object3D): boolean => {
    if (!exclude) return false;
    let cur: THREE.Object3D | null = obj;
    while (cur && cur !== container) {
      if (exclude.has(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  interface Bucket {
    mat: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    geos: THREE.BufferGeometry[];
    sources: Set<THREE.Mesh>;
  }
  const buckets = new Map<string, Bucket>();
  const meshBucketCount = new Map<THREE.Mesh, number>();
  const meshSucceededCount = new Map<THREE.Mesh, number>();
  const tmpBox = new THREE.Box3();
  const tmpCenter = new THREE.Vector3();

  container.traverse((obj) => {
    if (obj === container) return;
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh || (obj as THREE.InstancedMesh).isInstancedMesh) return;
    if (!(obj as THREE.Mesh).isMesh) return;
    if (isExcluded(obj)) return;
    const mesh = obj as THREE.Mesh;
    if (!mesh.visible || !mesh.geometry) return;
    const rawGeo = mesh.geometry;
    if (!rawGeo.getAttribute('position')) return;

    relMat.multiplyMatrices(invContainer, mesh.matrixWorld);
    let cellKey = '0';
    if (cellSize > 0) {
      if (!rawGeo.boundingBox) rawGeo.computeBoundingBox();
      if (rawGeo.boundingBox) {
        tmpBox.copy(rawGeo.boundingBox).applyMatrix4(relMat).getCenter(tmpCenter);
        cellKey = `${Math.floor(tmpCenter.x / cellSize)}_${Math.floor(tmpCenter.z / cellSize)}`;
      }
    }

    const pushToBucket = (mat: THREE.Material, geo: THREE.BufferGeometry) => {
      const key = `${mat.uuid}_${mesh.castShadow ? 1 : 0}_${mesh.receiveShadow ? 1 : 0}_${cellKey}`;
      let b = buckets.get(key);
      if (!b) {
        b = { mat, castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, geos: [], sources: new Set() };
        buckets.set(key, b);
      }
      b.geos.push(geo);
      if (!b.sources.has(mesh)) {
        b.sources.add(mesh);
        meshBucketCount.set(mesh, (meshBucketCount.get(mesh) ?? 0) + 1);
      }
    };

    if (Array.isArray(mesh.material)) {
      const groups = rawGeo.groups;
      if (!groups || groups.length === 0) return;
      const nonIdx = normalizeGeoForMerge(rawGeo, relMat);
      if (!nonIdx) return;
      const posArr = nonIdx.getAttribute('position').array as Float32Array;
      const normArr = nonIdx.getAttribute('normal').array as Float32Array;
      const uvArr = nonIdx.getAttribute('uv').array as Float32Array;
      const totalVerts = nonIdx.getAttribute('position').count;
      for (const grp of groups) {
        const mat = mesh.material[grp.materialIndex ?? 0];
        if (!mat) continue;
        const start = Math.max(0, grp.start);
        const end = Math.min(totalVerts, grp.count === Infinity ? totalVerts : start + grp.count);
        const count = end - start;
        if (count < 3) continue;
        const sub = new THREE.BufferGeometry();
        sub.setAttribute('position', new THREE.BufferAttribute(posArr.slice(start * 3, end * 3), 3));
        sub.setAttribute('normal', new THREE.BufferAttribute(normArr.slice(start * 3, end * 3), 3));
        sub.setAttribute('uv', new THREE.BufferAttribute(uvArr.slice(start * 2, end * 2), 2));
        pushToBucket(mat, sub);
      }
      nonIdx.dispose();
    } else {
      const norm = normalizeGeoForMerge(rawGeo, relMat);
      if (!norm) return;
      pushToBucket(mesh.material, norm);
    }
  });

  // 仅当全部相关桶均成功合批时才移除原网格（绝不丢失任何子网格！）
  const pendingMerged: { mesh: THREE.Mesh; sources: Set<THREE.Mesh> }[] = [];
  let seq = 0;
  for (const b of buckets.values()) {
    if (b.geos.length === 0) continue;
    const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
    if (b.geos.length > 1) {
      for (const g of b.geos) g.dispose();
    }
    if (!merged) continue;
    merged.computeBoundingSphere();
    const m = new THREE.Mesh(merged, b.mat);
    m.name = `${namePrefix}_${seq++}`;
    m.castShadow = b.castShadow;
    m.receiveShadow = b.receiveShadow;
    pendingMerged.push({ mesh: m, sources: b.sources });
    for (const src of b.sources) {
      meshSucceededCount.set(src, (meshSucceededCount.get(src) ?? 0) + 1);
    }
  }

  const removable = new Set<THREE.Mesh>();
  for (const [src, expected] of meshBucketCount.entries()) {
    if ((meshSucceededCount.get(src) ?? 0) === expected) {
      removable.add(src);
    }
  }

  const created: THREE.Mesh[] = [];
  for (const item of pendingMerged) {
    let allSafe = true;
    for (const src of item.sources) {
      if (!removable.has(src)) { allSafe = false; break; }
    }
    if (!allSafe) {
      item.mesh.geometry.dispose();
      continue;
    }
    container.add(item.mesh);
    created.push(item.mesh);
    opts?.collectMerged?.push(item.mesh);
  }
  for (const src of removable) {
    src.parent?.remove(src);
    src.geometry.dispose();
  }

  // 清理已经变成空壳的中间 Group
  const pruneEmpty = (node: THREE.Object3D) => {
    for (let i = node.children.length - 1; i >= 0; i--) {
      const ch = node.children[i];
      if (isExcluded(ch)) continue;
      if (ch.type === 'Group') {
        pruneEmpty(ch);
        if (ch.children.length === 0) node.remove(ch);
      }
    }
  };
  pruneEmpty(container);
  return created;
}
