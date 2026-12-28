import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ZoneConfig } from '../types/spatial';
import type { SpatialAssetRegistry } from '../assets-system/SpatialAssetRegistry';
import {
  BRIDGE_ROAD_IDS,
  NEAR_WATER_IDS,
  distToPolygonEdges,
  distToSegment,
  pointInPolygon,
  type AlignedDistrictData,
  type BridgeSpec,
  type Point2D,
} from './LibraryDistrictData';
import { LANDMARK_COLLEGE_IDS, buildDetailedCollegeLandmarks } from './CampusLandmarkBuildings';
import { buildPharmacyCollegeComplex } from './PharmacyCollegeComplex';
import { buildSoutheastCampusDistrict } from './SoutheastCampusDistrict';
import {
  buildSouthCeremonialAxis,
  isInSouthCeremonialZone,
  sampleEastLaneCenterX,
  sampleWestLaneCenterX,
} from './SouthCeremonialAxis';
import {
  PRELOADED_GROUND_IMAGES,
  createSharedGltfLoader,
  getContactShadowTexture,
  getMicroGrainNormalMap,
  mergeStaticGroupByMaterial,
  patchFoliageMaterial,
  resolveTieredTextureUrl,
  smoothVegetationNormals,
  updateFoliageWindUniforms,
  upgradeToPhysicalGlass,
  withAssetVer,
  type QualityTier,
} from './VisualPolish';

export interface BoxColliderSpec {
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
  rotY: number;
}

export interface TreeTrunkCollider {
  x: number;
  z: number;
  r: number;
}

export interface SeatSpot {
  id: string;
  label: string;
  x: number;
  floorY: number;
  z: number;
  seatY: number;
  yaw: number;
  /** 起身时沿座椅朝向移动的偏移（户外长椅向前 +0.82~0.96；2F 书桌椅朝桌则向后 -0.68 退入过道） */
  exitOffset: number;
  isIndoor?: boolean;
}

export interface TerrainHeightfieldSpec {
  nrows: number;
  ncols: number;
  heights: Float32Array;
  sizeX: number;
  sizeZ: number;
  centerX: number;
  centerZ: number;
}

export interface EnclaveBuildResult {
  stageGroup: THREE.Group;
  trimeshColliders: THREE.Mesh[];
  terrainHeightfield: TerrainHeightfieldSpec;
  boxColliders: BoxColliderSpec[];
  treeTrunks: TreeTrunkCollider[];
  seatSpots: SeatSpot[];
  waterMesh: THREE.Mesh;
  waterNormalMap: THREE.CanvasTexture;
  streetLampHeadMat: THREE.MeshStandardMaterial;
  lampAnchors: [number, number, number][];
  sanshanTransform?: { x: number; y: number; z: number; rotY: number };
  sampleGroundHeight: (x: number, z: number) => number;
  updateTrafficLights: (elapsedSec: number) => boolean;
  setWetSurface: (wet: boolean) => void;
  setLightMode: (mode: 'day' | 'sunset' | 'night') => void;
  updateVisibility: (playerPos: THREE.Vector3) => void;
  setQualityLevel: (level: QualityTier, compactLow?: boolean) => void;
  mountDeferredAssets: (loadedIds: Set<string>) => { trimeshColliders: THREE.Mesh[]; boxColliders: BoxColliderSpec[] };
  updateFoliageWind: (dt: number, sunDir: THREE.Vector3, daylight?: number) => void;
  updateWater: (dt: number, sunDir: THREE.Vector3, daylight: number, mode: 'day' | 'sunset' | 'night') => void;
}

const DETAILED_BUILDING_IDS = new Set([
  '1033752644', '1033752659', '1033752660', '1033752661', '327916194',
  '327766614', 'custom_lecture_hall', 'custom_materials_college',
  ...LANDMARK_COLLEGE_IDS,
]);
const TREE_TRUNK_ASSET_IDS = new Set(['red-plum-tree', 'white-trunk-tree', 'weeping-willow']);

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 生成 128×128 柔和径向暖黄路灯光池贴图（AdditiveBlending 地面投光，0 帧损） */
function createWarmLightPoolTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255, 220, 145, 0.72)');
  grad.addColorStop(0.32, 'rgba(255, 198, 108, 0.34)');
  grad.addColorStop(0.68, 'rgba(255, 175, 82, 0.10)');
  grad.addColorStop(1, 'rgba(255, 170, 75, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成 256×256 立体视差晚自习亮窗贴图（Interior Mapping：顶灯 + 内墙透视阴影 + 窗帘/书架剪影） */
function createSkylineWindowEmissiveMap(cols: number, rows: number, seed: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 256, 256);
  const cw = 256 / cols;
  const ch = 256 / rows;
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      if (rand() > 0.62) continue;
      const wx = k * cw + cw * 0.10;
      const wy = r * ch + ch * 0.22;
      const ww = cw * 0.80;
      const wh = ch * 0.60;
      const isWarm = rand() > 0.28;
      // 房间深浅渐变：天花板最亮、地板偏暗，营造真实 3D 纵深感
      const g = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      if (isWarm) {
        g.addColorStop(0, '#fff2c9');
        g.addColorStop(0.22, '#ffd68a');
        g.addColorStop(0.75, '#c98842');
        g.addColorStop(1, '#5e3c20');
      } else {
        g.addColorStop(0, '#f0f7ff');
        g.addColorStop(0.25, '#cde4fc');
        g.addColorStop(0.8, '#6e94ba');
        g.addColorStop(1, '#2b4059');
      }
      ctx.fillStyle = g;
      ctx.fillRect(wx, wy, ww, wh);
      // 两侧内墙透视暗边
      ctx.fillStyle = 'rgba(20, 16, 12, 0.34)';
      ctx.fillRect(wx, wy, ww * 0.12, wh);
      ctx.fillRect(wx + ww * 0.88, wy, ww * 0.12, wh);
      // 天花板日光灯管高光条
      ctx.fillStyle = isWarm ? 'rgba(255, 252, 232, 0.92)' : 'rgba(245, 252, 255, 0.92)';
      ctx.fillRect(wx + ww * 0.24, wy + wh * 0.08, ww * 0.52, Math.max(2, wh * 0.09));
      // 随机窗帘或书架剪影
      if (rand() > 0.45) {
        ctx.fillStyle = 'rgba(18, 15, 14, 0.42)';
        const curtainW = ww * (0.14 + rand() * 0.14);
        ctx.fillRect(wx, wy, curtainW, wh);
        ctx.fillRect(wx + ww - curtainW * 0.85, wy, curtainW * 0.85, wh);
      } else if (rand() > 0.5) {
        ctx.fillStyle = 'rgba(22, 18, 14, 0.38)';
        ctx.fillRect(wx + ww * 0.22, wy + wh * 0.62, ww * 0.56, wh * 0.38);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成 512×512 高校现代教学楼精细立面贴图（含微颗粒肌理、檐口/窗楣 AO 阴影、窗帘/室内层次、天光反射与首层基座渐变） */
function createFacadeTexture(
  wallHex: string,
  bandHex: string,
  windowHex: string,
  cols = 6,
  rows = 5
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = wallHex;
  ctx.fillRect(0, 0, 512, 512);

  // 墙面微颗粒与轻柔风化肌理，消除纯色纸盒感
  let seed = (wallHex.charCodeAt(1) * 997 + cols * 131 + rows * 31) >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 1600; i++) {
    const px = rand() * 512;
    const py = rand() * 512;
    const dark = rand() > 0.45;
    ctx.fillStyle = dark ? 'rgba(30, 34, 42, 0.04)' : 'rgba(255, 255, 255, 0.045)';
    ctx.fillRect(px, py, 2 + rand() * 3, 2 + rand() * 2);
  }

  // 墙体横向分缝线
  ctx.fillStyle = 'rgba(0, 0, 0, 0.045)';
  for (let sy = 16; sy < 512; sy += 32) {
    ctx.fillRect(0, sy, 512, 1);
  }

  const cellW = 512 / cols;
  const cellH = 512 / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = r * cellH;
    // 层间凹槽腰线与檐口柔和 AO 投影
    ctx.fillStyle = bandHex;
    ctx.fillRect(0, y0, 512, cellH * 0.14);
    const aoGrad = ctx.createLinearGradient(0, y0 + cellH * 0.14, 0, y0 + cellH * 0.24);
    aoGrad.addColorStop(0, 'rgba(12, 18, 28, 0.22)');
    aoGrad.addColorStop(1, 'rgba(12, 18, 28, 0)');
    ctx.fillStyle = aoGrad;
    ctx.fillRect(0, y0 + cellH * 0.14, 512, cellH * 0.10);

    for (let c = 0; c < cols; c++) {
      const x0 = c * cellW;
      const wx = x0 + cellW * 0.10;
      const wy = y0 + cellH * 0.25;
      const ww = cellW * 0.80;
      const wh = cellH * 0.60;

      // 窗洞深凹阴影与内框
      ctx.fillStyle = 'rgba(10, 16, 24, 0.35)';
      ctx.fillRect(wx - 3, wy - 4, ww + 6, wh + 6);
      ctx.fillStyle = '#242f3a';
      ctx.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);

      // 玻璃天空渐变反射（随窗户位置微调亮度模拟真实室内深浅）
      const shade = 0.86 + rand() * 0.24;
      const grad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      grad.addColorStop(0, shade > 1.0 ? '#7999b5' : '#5e7e99');
      grad.addColorStop(0.46, windowHex);
      grad.addColorStop(1, '#202d3a');
      ctx.fillStyle = grad;
      ctx.fillRect(wx, wy, ww, wh);

      // 随机百叶窗 / 窗帘 / 暖暗室内层次
      const interiorPick = rand();
      if (interiorPick < 0.28) {
        ctx.fillStyle = 'rgba(218, 210, 195, 0.22)';
        ctx.fillRect(wx + 2, wy + 2, ww - 4, wh * (0.28 + rand() * 0.25));
      } else if (interiorPick < 0.45) {
        ctx.fillStyle = 'rgba(255, 232, 185, 0.10)';
        ctx.fillRect(wx + 3, wy + wh * 0.45, ww - 6, wh * 0.5);
      }

      // 柔和斜向玻璃高光
      ctx.fillStyle = 'rgba(226, 240, 255, 0.16)';
      ctx.beginPath();
      ctx.moveTo(wx + ww * 0.1, wy);
      ctx.lineTo(wx + ww * 0.34, wy);
      ctx.lineTo(wx + ww * 0.16, wy + wh);
      ctx.lineTo(wx, wy + wh);
      ctx.closePath();
      ctx.fill();

      // 铝框竖梃、中横梁与窗台石条
      ctx.fillStyle = '#9aa5b1';
      ctx.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
      ctx.fillRect(wx, wy + wh * 0.62, ww, 2.5);
      ctx.fillStyle = '#cbd2d9';
      ctx.fillRect(wx - 4, wy + wh + 1, ww + 8, 4.5);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
      ctx.fillRect(wx - 3, wy + wh + 5.5, ww + 6, 4);
    }
  }

  // 底层深色石材基座渐变与顶部压顶阴影
  const baseGrad = ctx.createLinearGradient(0, 512 - 58, 0, 512);
  baseGrad.addColorStop(0, 'rgba(30, 34, 42, 0)');
  baseGrad.addColorStop(1, 'rgba(22, 26, 34, 0.32)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 512 - 58, 512, 58);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 分区实景校园建筑高精度 PBR 外立面生成器（C区红砖阳台公寓 / 东区工科铝板条窗 / 西区陶砖理化楼 / 科研玻璃幕墙楼） */
function createZoneArchFacadeTexture(
  style: 'c_dorm' | 'east_eng' | 'west_chem' | 'tech_lab'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  let seed = (style.charCodeAt(0) * 1337 + style.charCodeAt(2) * 733) >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  if (style === 'c_dorm') {
    // C 区学生公寓：暖红褐陶土砖墙 + 奶油米白水平楼板带 + 立体凹阳台与白栏杆 + 温暖生活气息窗帘
    ctx.fillStyle = '#b46952';
    ctx.fillRect(0, 0, 512, 512);
    // 细密红砖分缝肌理
    for (let y = 0; y < 512; y += 12) {
      ctx.fillStyle = 'rgba(72, 34, 22, 0.20)';
      ctx.fillRect(0, y, 512, 1.5);
      const off = (y / 12) % 2 === 0 ? 0 : 14;
      for (let x = off; x < 512; x += 28) {
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,220,195,0.06)' : 'rgba(60,24,14,0.08)';
        ctx.fillRect(x, y, 26, 10);
      }
    }
    const cols = 4;
    const rows = 4;
    const cw = 512 / cols;
    const ch = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const y0 = r * ch;
      // 奶油米白楼层压顶挑板 + 下沿柔和投影
      ctx.fillStyle = '#ece4d6';
      ctx.fillRect(0, y0, 512, ch * 0.14);
      ctx.fillStyle = 'rgba(28, 16, 12, 0.24)';
      ctx.fillRect(0, y0 + ch * 0.14, 512, ch * 0.06);
      for (let k = 0; k < cols; k++) {
        const x0 = k * cw;
        // 凹入式学生阳台阴影腔
        const bx = x0 + 10;
        const by = y0 + ch * 0.20;
        const bw = cw - 20;
        const bh = ch * 0.72;
        ctx.fillStyle = '#332b28';
        ctx.fillRect(bx, by, bw, bh);
        // 阳台内门窗与暖色窗帘
        const wg = ctx.createLinearGradient(bx + 8, by + 6, bx + 8, by + bh * 0.65);
        wg.addColorStop(0, '#5a7890');
        wg.addColorStop(1, '#22303c');
        ctx.fillStyle = wg;
        ctx.fillRect(bx + 8, by + 6, bw - 16, bh * 0.56);
        if (rand() < 0.45) {
          ctx.fillStyle = 'rgba(255, 236, 200, 0.22)';
          ctx.fillRect(bx + 10, by + 8, (bw - 20) * 0.44, bh * 0.50);
        }
        // 阳台下段米白半墙 + 银白铁艺护栏竖杆
        ctx.fillStyle = '#e6ded0';
        ctx.fillRect(bx - 2, by + bh * 0.66, bw + 4, bh * 0.34);
        ctx.fillStyle = '#d4d8dd';
        ctx.fillRect(bx - 2, by + bh * 0.52, bw + 4, 3);
        for (let sx = bx + 4; sx < bx + bw - 2; sx += 11) {
          ctx.fillRect(sx, by + bh * 0.52, 2, bh * 0.15);
        }
      }
    }
  } else if (style === 'east_eng') {
    // 东区工科现代学院（能动/汽车/汽研院/流体）：香槟干挂石材 + 银灰金属铝板腰线 + 高反光深蓝青带形幕墙窗
    ctx.fillStyle = '#e4ddd0';
    ctx.fillRect(0, 0, 512, 512);
    for (let y = 0; y < 512; y += 32) {
      ctx.fillStyle = 'rgba(110, 102, 88, 0.12)';
      ctx.fillRect(0, y, 512, 1.5);
    }
    const rows = 4;
    const cols = 4;
    const cw = 512 / cols;
    const ch = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const y0 = r * ch;
      // 拉丝银灰铝板挑檐水平装饰带
      ctx.fillStyle = '#adb7c2';
      ctx.fillRect(0, y0, 512, ch * 0.15);
      ctx.fillStyle = '#f1f4f7';
      ctx.fillRect(0, y0, 512, 3);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.26)';
      ctx.fillRect(0, y0 + ch * 0.15, 512, ch * 0.06);

      // 连续通长高反光蓝青玻璃带形窗
      const wy = y0 + ch * 0.24;
      const wh = ch * 0.62;
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, wy - 2, 512, wh + 4);
      for (let k = 0; k < cols; k++) {
        const x0 = k * cw;
        const wx = x0 + 6;
        const ww = cw - 12;
        const gg = ctx.createLinearGradient(wx, wy, wx, wy + wh);
        gg.addColorStop(0, '#6ba0c4');
        gg.addColorStop(0.45, '#2b587a');
        gg.addColorStop(1, '#162c40');
        ctx.fillStyle = gg;
        ctx.fillRect(wx, wy, ww, wh);
        // 天空斜向反射高光
        ctx.fillStyle = 'rgba(235, 246, 255, 0.18)';
        ctx.beginPath();
        ctx.moveTo(wx + ww * 0.08, wy);
        ctx.lineTo(wx + ww * 0.34, wy);
        ctx.lineTo(wx + ww * 0.14, wy + wh);
        ctx.lineTo(wx, wy + wh);
        ctx.closePath();
        ctx.fill();
        // 银色金属竖梃与窗间石材壁柱
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
        ctx.fillRect(wx, wy + wh * 0.66, ww, 2.5);
        ctx.fillStyle = '#dbd3c4';
        ctx.fillRect(x0, wy - 3, 6, wh + 6);
        ctx.fillRect(x0 + cw - 6, wy - 3, 6, wh + 6);
      }
    }
  } else if (style === 'west_chem') {
    // 西区理化学术楼（化工学院/研究生院）：雅白预制石材框架 + 红陶砖竖向壁柱 + 深古铜铝框实验大窗
    ctx.fillStyle = '#eae5dc';
    ctx.fillRect(0, 0, 512, 512);
    const cols = 4;
    const rows = 4;
    const cw = 512 / cols;
    const ch = 512 / rows;
    for (let k = 0; k < cols; k++) {
      // 竖向陶红砖装饰壁柱
      ctx.fillStyle = '#9f5b47';
      ctx.fillRect(k * cw, 0, 14, 512);
      ctx.fillStyle = 'rgba(40, 18, 12, 0.22)';
      ctx.fillRect(k * cw + 14, 0, 3, 512);
    }
    for (let r = 0; r < rows; r++) {
      const y0 = r * ch;
      ctx.fillStyle = '#dcd5c9';
      ctx.fillRect(0, y0, 512, ch * 0.15);
      ctx.fillStyle = 'rgba(20, 24, 30, 0.20)';
      ctx.fillRect(0, y0 + ch * 0.15, 512, 5);
      for (let k = 0; k < cols; k++) {
        const wx = k * cw + 20;
        const wy = y0 + ch * 0.23;
        const ww = cw - 28;
        const wh = ch * 0.63;
        ctx.fillStyle = '#3b2f2a';
        ctx.fillRect(wx - 2.5, wy - 2.5, ww + 5, wh + 5);
        const gg = ctx.createLinearGradient(wx, wy, wx, wy + wh);
        gg.addColorStop(0, '#6c8aa5');
        gg.addColorStop(0.5, '#3b566e');
        gg.addColorStop(1, '#1d2d3b');
        ctx.fillStyle = gg;
        ctx.fillRect(wx, wy, ww, wh);
        ctx.fillStyle = 'rgba(235, 244, 255, 0.15)';
        ctx.beginPath();
        ctx.moveTo(wx + ww * 0.1, wy);
        ctx.lineTo(wx + ww * 0.3, wy);
        ctx.lineTo(wx + ww * 0.12, wy + wh);
        ctx.lineTo(wx, wy + wh);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#6b5950';
        ctx.fillRect(wx + ww * 0.33 - 1, wy, 2, wh);
        ctx.fillRect(wx + ww * 0.66 - 1, wy, 2, wh);
        ctx.fillRect(wx, wy + wh * 0.64, ww, 2.5);
      }
    }
  } else {
    // 科技园 / 物理实验楼 / 现代科研综合楼：珍珠白铝板 + 大面积通透蓝灰玻璃幕墙 + 水平遮阳百叶
    ctx.fillStyle = '#edf1f5';
    ctx.fillRect(0, 0, 512, 512);
    const cols = 4;
    const rows = 4;
    const cw = 512 / cols;
    const ch = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const y0 = r * ch;
      ctx.fillStyle = '#cfd7e0';
      ctx.fillRect(0, y0, 512, ch * 0.12);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(0, y0 + ch * 0.12, 512, 3);
      for (let k = 0; k < cols; k++) {
        const wx = k * cw + 6;
        const wy = y0 + ch * 0.18;
        const ww = cw - 12;
        const wh = ch * 0.74;
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        const gg = ctx.createLinearGradient(wx, wy, wx, wy + wh);
        gg.addColorStop(0, '#7eb2d6');
        gg.addColorStop(0.42, '#3b6d91');
        gg.addColorStop(1, '#1b3850');
        ctx.fillStyle = gg;
        ctx.fillRect(wx, wy, ww, wh);
        // 顶部现代遮阳百叶微影
        ctx.fillStyle = 'rgba(226, 232, 240, 0.30)';
        ctx.fillRect(wx, wy + 5, ww, 3);
        ctx.fillRect(wx, wy + 12, ww, 2.5);
        ctx.fillStyle = 'rgba(235, 248, 255, 0.19)';
        ctx.beginPath();
        ctx.moveTo(wx + ww * 0.12, wy);
        ctx.lineTo(wx + ww * 0.42, wy);
        ctx.lineTo(wx + ww * 0.18, wy + wh);
        ctx.lineTo(wx, wy + wh);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成无缝 512×512 高精细多向液态微涟漪水面法线贴图（10 组非共线谐波 + 域扭曲，彻底杜绝周期格子与塑料感！） */
function createWaterNormalTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  const TAU = Math.PI * 2;
  const heightAt = (u: number, v: number): number => {
    const a = u * TAU;
    const b = v * TAU;
    const wa = a + Math.sin(a * 2 - b * 3) * 0.24 + Math.cos(a * 3 + b * 2) * 0.18;
    const wb = b + Math.cos(a * 2 + b * 2) * 0.24 - Math.sin(a * 4 - b * 1) * 0.16;
    return (
      Math.sin(wa * 3 + wb * 1) * 0.30 +
      Math.cos(wa * 2 - wb * 4) * 0.26 +
      Math.sin(wa * 5 + wb * 3 + 0.9) * 0.19 +
      Math.cos(wa * 7 - wb * 5 + 1.7) * 0.14 +
      Math.sin(a * 11 + b * 6 + 0.4) * 0.11 +
      Math.cos(a * 9 - b * 13 + 2.3) * 0.09 +
      Math.sin(a * 17 - b * 11 + 1.1) * 0.065 +
      Math.cos(a * 15 + b * 19 + 2.8) * 0.055 +
      Math.sin(a * 23 + b * 17) * 0.035 +
      Math.cos(a * 29 - b * 23 + 0.6) * 0.025
    );
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const eps = 1 / size;
      const dx = (heightAt(u + eps, v) - heightAt(u - eps, v)) * 1.45;
      const dy = (heightAt(u, v + eps) - heightAt(u, v - eps)) * 1.45;
      const dz = 1.0;
      const len = Math.hypot(dx, dy, dz) || 1;
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      img.data[idx + 2] = Math.round(((dz / len) * 0.5 + 0.5) * 255);
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/** 通用 2 片/3 片星形交叉卡片几何体（带完整 [0,1] UV，每株仅 4~6 个三角形，轻盈飘逸无塑料感） */
function createCrossedCardGeometry(width: number, height: number, planes = 3, tilt = 0): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < planes; i++) {
    const p = new THREE.PlaneGeometry(width, height);
    p.translate(0, height * 0.5, 0);
    if (tilt !== 0) p.rotateX(i % 2 === 0 ? tilt : -tilt);
    p.rotateY((i / planes) * Math.PI);
    parts.push(p.toNonIndexed());
  }
  return mergeGeometries(parts, false)!;
}

/** 生成 256×256 透明底手绘柔顺弯草簇贴图（根深叶亮尖细收梢，替代硬边三角形草簇） */
function createWispyGrassTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const rand = seededRandom(520131);

  for (let i = 0; i < 28; i++) {
    const bx = 46 + rand() * 164;
    const h = 110 + rand() * 130;
    const bend = (rand() - 0.5) * 95;
    const baseW = 7 + rand() * 7;

    const grad = ctx.createLinearGradient(bx, 256, bx + bend, 256 - h);
    const v = 0.85 + rand() * 0.25;
    grad.addColorStop(0.0, `rgb(${Math.round(88 * v)}, ${Math.round(118 * v)}, ${Math.round(72 * v)})`);
    grad.addColorStop(0.55, `rgb(${Math.round(165 * v)}, ${Math.round(196 * v)}, ${Math.round(138 * v)})`);
    grad.addColorStop(1.0, `rgb(${Math.round(236 * v)}, ${Math.round(244 * v)}, ${Math.round(205 * v)})`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bx - baseW * 0.5, 256);
    ctx.quadraticCurveTo(bx + bend * 0.35 - baseW * 0.25, 256 - h * 0.55, bx + bend, 256 - h);
    ctx.quadraticCurveTo(bx + bend * 0.35 + baseW * 0.25, 256 - h * 0.55, bx + baseW * 0.5, 256);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 轻量 2 片交叉草卡（带 UV，仅 4 个三角形/株，比旧 21 三角形更轻更柔和！） */
function createGrassTuftGeometry(): THREE.BufferGeometry {
  return createCrossedCardGeometry(0.68, 0.42, 2, 0.08);
}

/** 生成 256×256 程序化水彩尖叶簇贴图（88 片明暗渐变叶片，彻底告别橡皮泥球灌木） */
function createLeafClusterTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const rand = seededRandom(88421);
  for (let i = 0; i < 88; i++) {
    const ang = rand() * Math.PI * 2;
    const dist = Math.pow(rand(), 0.68) * 92;
    const lx = 128 + Math.cos(ang) * dist;
    const ly = 132 + Math.sin(ang) * dist * 0.88;
    const len = 18 + rand() * 20;
    const wid = 8 + rand() * 9;
    const depthMix = Math.min(1, dist / 90);
    const shade = Math.round(115 + depthMix * 110 + (rand() - 0.5) * 44);
    const clamped = Math.max(85, Math.min(252, shade));

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(ang + (rand() - 0.5) * 1.4);
    ctx.fillStyle = `rgb(${clamped}, ${Math.min(255, clamped + 6)}, ${Math.max(80, clamped - 4)})`;
    ctx.beginPath();
    ctx.moveTo(-len * 0.55, 0);
    ctx.quadraticCurveTo(0, -wid, len * 0.58, 0);
    ctx.quadraticCurveTo(0, wid, -len * 0.55, 0);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = `rgba(255,255,255,${(0.18 + depthMix * 0.28).toFixed(2)})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-len * 0.38, 0);
    ctx.lineTo(len * 0.42, 0);
    ctx.stroke();
  ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成 512×512 青春校园校徽同心圆青铜花岗岩广场地雕贴图 */
function createJsuEmblemTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = 256;
  const cy = 256;

  // 花岗岩深底圆盘
  const bgGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, 248);
  bgGrad.addColorStop(0, '#4f4a40');
  bgGrad.addColorStop(0.75, '#3b3730');
  bgGrad.addColorStop(1, '#2d2a25');
  ctx.fillStyle = bgGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 250, 0, Math.PI * 2);
  ctx.fill();

  // 青铜同心圆框
  ctx.strokeStyle = '#c8a45e';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, 232, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 186, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 134, 0, Math.PI * 2);
  ctx.stroke();

  // 四方放射刻度纹饰
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.strokeStyle = 'rgba(200, 164, 94, 0.55)';
    ctx.lineWidth = i % 6 === 0 ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 136, cy + Math.sin(a) * 136);
    ctx.lineTo(cx + Math.cos(a) * 182, cy + Math.sin(a) * 182);
    ctx.stroke();
  }

  // 校名与校训文字
  ctx.fillStyle = '#e6c882';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 42px "PingFang SC", "Microsoft YaHei", serif';
  ctx.fillText('青 春 校 园', cx, cy - 34);
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText('CAMPUS OPEN WORLD', cx, cy + 8);
  ctx.font = 'bold 24px "PingFang SC", "Microsoft YaHei", serif';
  ctx.fillStyle = '#d4b36a';
  ctx.fillText('博学 · 求是 · 明德', cx, cy + 48);
  ctx.font = 'bold 22px serif';
  ctx.fillText('1902', cx, cy + 92);

  // 顶部与底部金字
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText('·  LIBRARY PLAZA  ·', cx, 48);
  ctx.fillText('·  OPEN WORLD  ·', cx, 464);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成 512×512 青春校园「三山楼」标志性红白陶土条窗立面贴图 */
function createSanshanFacadeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  // 砖红陶土底色
  ctx.fillStyle = '#9c4338';
  ctx.fillRect(0, 0, 512, 512);
  const rows = 5;
  const cellH = 512 / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = r * cellH;
    // 暖白米灰石材水平横带（三山楼标志性层间分格）
    ctx.fillStyle = '#e5ded0';
    ctx.fillRect(0, y0, 512, cellH * 0.22);
    ctx.fillStyle = '#c8bfb0';
    ctx.fillRect(0, y0 + cellH * 0.22, 512, 4);
    // 宽幅教室条窗
    const wy = y0 + cellH * 0.34;
    const wh = cellH * 0.54;
    ctx.fillStyle = '#203242';
    ctx.fillRect(14, wy - 2, 484, wh + 4);
    const grad = ctx.createLinearGradient(0, wy, 0, wy + wh);
    grad.addColorStop(0, '#6a8fab');
    grad.addColorStop(0.5, '#3b5873');
    grad.addColorStop(1, '#1e3040');
    ctx.fillStyle = grad;
    ctx.fillRect(16, wy, 480, wh);
    // 铝框竖梃
    ctx.fillStyle = '#d1d5db';
    for (let c = 1; c < 8; c++) {
      ctx.fillRect(16 + (480 / 8) * c - 1.5, wy, 3, wh);
    }
    ctx.fillRect(16, wy + wh * 0.65, 480, 3);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成全校学院建筑屋顶双面楼牌贴图（深蓝底金边金字 / 三山楼红底金字） */
function createCollegePlaqueTexture(title: string, isSanshan = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = isSanshan ? '#8c1d18' : '#102a43';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#e6c882';
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 500, 116);
  ctx.fillStyle = '#fde68a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = isSanshan
    ? 'bold 64px "PingFang SC", "Microsoft YaHei", serif'
    : 'bold 46px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(title, 256, 66, 468);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成现代蓝钢玻璃校巴候车亭中文站名牌贴图 */
function createBusShelterSignTexture(line1: string, line2: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0f3d66';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(0, 0, 512, 10);
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 40px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(line1, 256, 52);
  ctx.fillStyle = '#93c5fd';
  ctx.font = 'bold 24px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(line2, 256, 98);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成清晰中文校园指路导向牌贴图 */
function createSignpostTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#14304c';
  ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = '#d4b36a';
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 496, 240);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 34px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('↑  校园中心图书馆', 42, 56);
  ctx.fillStyle = '#fde68a';
  ctx.fillText('→  东湖桥 · 药学院', 42, 108);
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('←  艺术学院', 42, 160);
  ctx.fillStyle = '#86efac';
  ctx.fillText('↓  校巴 1 路站', 42, 212);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 为花草几何体统一规范属性（仅保留 position / normal / color，供 mergeGeometries 零报错合批） */
function bakeColoredPart(geo: THREE.BufferGeometry, hexColor: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
  const c = new THREE.Color(hexColor);
  const count = g.attributes.position.count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

/** 超轻量几何体 1：6 朵低面波斯菊/格桑花/雏菊花丛（总面数较旧版暴降 92%！） */
const MEADOW_STEM_OFFSETS: [number, number, number, number][] = [
  [0.0, 0.0, 0.56, 0.0],
  [0.32, 0.22, 0.48, 0.18],
  [-0.34, 0.20, 0.52, -0.20],
  [0.14, -0.34, 0.46, 0.14],
  [-0.22, -0.28, 0.54, -0.16],
  [0.44, -0.14, 0.44, 0.22],
];

/** 手绘花海茎叶透明贴图（永远保留自然青翠细茎与碎叶） */
function createMeadowStemCardTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const rand = seededRandom(33107);

  for (let i = 0; i < 16; i++) {
    const bx = 42 + rand() * 172;
    const tx = bx + (rand() - 0.5) * 62;
    const ty = 72 + rand() * 92;
    ctx.strokeStyle = `rgb(${Math.round(68 + rand() * 28)}, ${Math.round(126 + rand() * 44)}, ${Math.round(58 + rand() * 22)})`;
    ctx.lineWidth = 3.2 + rand() * 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, 256);
    ctx.quadraticCurveTo((bx + tx) * 0.5 + (rand() - 0.5) * 20, (256 + ty) * 0.5, tx, ty);
    ctx.stroke();

    for (let k = 0; k < 2; k++) {
      const t = 0.35 + rand() * 0.42;
      const lx = bx + (tx - bx) * t;
      const ly = 256 + (ty - 256) * t;
      const side = rand() > 0.5 ? 1 : -1;
      ctx.fillStyle = `rgb(${Math.round(78 + rand() * 34)}, ${Math.round(145 + rand() * 42)}, ${Math.round(66 + rand() * 24)})`;
      ctx.beginPath();
      ctx.ellipse(lx + side * 12, ly - 5, 14, 4.5, side * -0.55, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 手绘纯白多瓣野花冠透明贴图（配合 instanceColor 渲染新海诚柔和粉/紫/金/蓝/白花海） */
function createMeadowBloomCardTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const rand = seededRandom(33108);

  for (let i = 0; i < 15; i++) {
    const cx = 34 + rand() * 188;
    const cy = 48 + rand() * 116;
    const petals = 5 + (rand() > 0.5 ? 1 : 0);
    const pr = 11 + rand() * 10;
    const rot0 = rand() * Math.PI * 2;
    for (let p = 0; p < petals; p++) {
      const ang = rot0 + (p / petals) * Math.PI * 2;
      ctx.save();
      ctx.translate(cx + Math.cos(ang) * pr * 0.68, cy + Math.sin(ang) * pr * 0.68);
      ctx.rotate(ang);
      const tone = Math.round(230 + rand() * 25);
      ctx.fillStyle = `rgb(${tone}, ${tone}, ${Math.min(255, tone + 2)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, pr * 0.64, pr * 0.40, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#f8d568';
    ctx.beginPath();
    ctx.arc(cx, cy, pr * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 手绘薰衣草与粉黛乱子草羽毛状柔穗透明贴图（取代塑料金字塔圆锥！） */
function createSpikeFloralTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const rand = seededRandom(77315);

  for (let i = 0; i < 11; i++) {
    const bx = 56 + rand() * 144;
    const topY = 26 + rand() * 58;
    const lean = (rand() - 0.5) * 48;
    ctx.strokeStyle = 'rgba(110, 152, 92, 0.92)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(bx, 256);
    ctx.quadraticCurveTo(bx + lean * 0.4, 150, bx + lean, topY);
    ctx.stroke();

    const dots = 26;
    for (let d = 0; d < dots; d++) {
      const t = d / dots;
      const sx = bx + lean * (0.35 + t * 0.65) + (rand() - 0.5) * (18 * (1 - t * 0.55));
      const sy = 165 + (topY - 165) * t + (rand() - 0.5) * 8;
      const r = 4.2 + (1 - t * 0.45) * 4.5;
      const shade = Math.round(212 + t * 42);
      ctx.fillStyle = `rgb(${shade}, ${shade}, ${shade})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 手绘绣球团簇透明底叶贴图（底叶翠绿自然） */
function createHydrangeaLeafCardTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const rand = seededRandom(99401);
  for (let i = 0; i < 18; i++) {
    const ang = -Math.PI + 0.25 + rand() * (Math.PI - 0.5);
    const dist = 24 + rand() * 68;
    const lx = 128 + Math.cos(ang) * dist;
    const ly = 212 + Math.sin(ang) * dist * 0.58;
    const shade = Math.round(82 + rand() * 58);
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(ang + (rand() - 0.5) * 0.7);
    ctx.fillStyle = `rgb(${Math.round(shade * 0.72)}, ${Math.min(200, shade + 44)}, ${Math.round(shade * 0.62)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 32 + rand() * 14, 18 + rand() * 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 手绘绣球花球透明贴图（45+ 朵四瓣柔美小花簇拥成云朵团，告别多面体足球！） */
function createHydrangeaBloomCardTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const rand = seededRandom(99402);

  const clusters: [number, number, number][] = [
    [128, 98, 56],
    [82, 134, 42],
    [174, 130, 42],
  ];
  for (const [hx, hy, hr] of clusters) {
    for (let i = 0; i < 18; i++) {
      const ang = rand() * Math.PI * 2;
      const d = Math.pow(rand(), 0.7) * hr;
      const fx = hx + Math.cos(ang) * d;
      const fy = hy + Math.sin(ang) * d * 0.85;
      const lum = Math.round(205 + ((hy - fy) / hr) * 28 + rand() * 20);
      const v = Math.max(185, Math.min(255, lum));
      ctx.fillStyle = `rgb(${v}, ${v}, ${v})`;
      for (let p = 0; p < 4; p++) {
        const pa = (p / 4) * Math.PI * 2 + 0.4;
        ctx.beginPath();
        ctx.arc(fx + Math.cos(pa) * 7, fy + Math.sin(pa) * 7, 7.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,250,220,0.85)';
      ctx.beginPath();
      ctx.arc(fx, fy, 3.0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMeadowFlowerStemGeometry(): THREE.BufferGeometry {
  return createCrossedCardGeometry(0.86, 0.72, 3, 0.06);
}

function createMeadowFlowerCrownGeometry(): THREE.BufferGeometry {
  return createCrossedCardGeometry(0.86, 0.72, 3, 0.06);
}

function createFlowerSpikeGeometry(): THREE.BufferGeometry {
  return createCrossedCardGeometry(0.76, 0.96, 3, 0.05);
}

function createHydrangeaLeafGeometry(): THREE.BufferGeometry {
  return createCrossedCardGeometry(0.95, 0.78, 3, 0.08);
}

function createHydrangeaBloomGeometry(): THREE.BufferGeometry {
  return createCrossedCardGeometry(0.95, 0.78, 3, 0.08);
}

/** 生成「校园药苑 · 百草花海」古朴木牌匾贴图 */
function createHerbGardenSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#3b2416';
  ctx.fillRect(0, 0, 768, 192);
  ctx.strokeStyle = '#d4af37';
  ctx.lineWidth = 10;
  ctx.strokeRect(12, 12, 744, 168);
  ctx.strokeStyle = '#92400e';
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, 720, 144);
  ctx.fillStyle = '#fde68a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 64px "PingFang SC", "STKaiti", "Microsoft YaHei", serif';
  ctx.fillText('药苑 · 百草花海', 384, 82);
  ctx.fillStyle = '#e5e7eb';
  ctx.font = 'bold 26px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('CAMPUS BOTANICAL & HERB GARDEN', 384, 138);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 构造 12 片交错蓬松水彩叶片簇灌木几何体（彻底去掉实心塑料球芯！） */
function createLayeredBushGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const cardSpecs: [number, number, number, number, number, number, number][] = [
    [0.0, 0.40, 0.0, 0.0, 0.0, 0.0, 1.24],
    [0.0, 0.40, 0.0, 0.0, Math.PI * 0.5, 0.0, 1.22],
    [0.0, 0.42, 0.0, 0.26, Math.PI * 0.25, 0.0, 1.16],
    [0.0, 0.42, 0.0, -0.26, Math.PI * 0.75, 0.0, 1.16],
    [0.32, 0.30, 0.18, 0.24, 0.35, 0.10, 0.96],
    [-0.32, 0.31, -0.16, -0.22, 1.15, -0.10, 0.98],
    [0.16, 0.30, -0.30, 0.20, 2.05, 0.12, 0.94],
    [-0.20, 0.32, 0.28, -0.20, -0.85, 0.08, 0.94],
    [0.0, 0.62, 0.0, Math.PI * 0.46, 0.28, 0.0, 1.04],
    [0.0, 0.58, 0.0, -Math.PI * 0.44, 1.12, 0.0, 0.98],
    [0.24, 0.48, -0.18, 0.55, 0.85, 0.12, 0.88],
    [-0.24, 0.48, 0.18, -0.55, -0.65, -0.10, 0.88],
  ];
  for (const [x, y, z, rx, ry, rz, s] of cardSpecs) {
    const p = new THREE.PlaneGeometry(s, s * 0.84);
    p.rotateX(rx);
    p.rotateY(ry);
    p.rotateZ(rz);
    p.translate(x, y, z);
    parts.push(p.toNonIndexed());
  }
  return mergeGeometries(parts, false)!;
}

function subdividePolyline(points: Point2D[], maxSeg = 4.0): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [x1, z1] = points[i];
    const [x2, z2] = points[i + 1];
    const len = Math.hypot(x2 - x1, z2 - z1);
    const steps = Math.max(1, Math.ceil(len / maxSeg));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push([x1 + (x2 - x1) * t, z1 + (z2 - z1) * t]);
    }
  }
  if (points.length > 0) out.push(points[points.length - 1]);
  return out;
}

function buildRoadRibbon(
  points: Point2D[],
  width: number,
  yOffset: number,
  sampleH: (x: number, z: number) => number,
  mat: THREE.Material,
  uvRepeatMeters = 8.0,
  apronOut?: THREE.Group,
  apronMat?: THREE.Material
): THREE.Mesh | null {
  if (points.length < 2) return null;
  const sub = subdividePolyline(points, 3.0);
  if (sub.length < 2) return null;

  const halfW = width / 2;
  const baseApronW = width < 1.2 ? 0.08 : width >= 5.5 ? 0.65 : 0.52;
  const splitApron = Boolean(apronOut && apronMat);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const apronPos: number[] = [];
  const apronUvs: number[] = [];
  const apronIdx: number[] = [];
  let accDist = 0;

  const maxCrossDelta = width >= 5.5 ? 0.08 : 0.11;
  for (let i = 0; i < sub.length; i++) {
    const [x, z] = sub[i];
    if (i > 0) accDist += Math.hypot(x - sub[i - 1][0], z - sub[i - 1][1]);
    const prev = sub[Math.max(0, i - 1)];
    const next = sub[Math.min(sub.length - 1, i + 1)];
    let tx = next[0] - prev[0];
    let tz = next[1] - prev[1];
    const tlen = Math.hypot(tx, tz) || 1;
    tx /= tlen; tz /= tlen;
    const nx = -tz; const nz = tx;
    const lx = x + nx * halfW; const lz = z + nz * halfW;
    const rx = x - nx * halfW; const rz = z - nz * halfW;
    const hL = sampleH(lx, lz);
    const hC = sampleH(x, z);
    const hR = sampleH(rx, rz);
    const baseC = Math.max(hC, (hL + hR) * 0.5 - 0.015);
    const yC = baseC + yOffset;
    const yL = baseC + THREE.MathUtils.clamp(hL - baseC, -maxCrossDelta, maxCrossDelta) + yOffset;
    const yR = baseC + THREE.MathUtils.clamp(hR - baseC, -maxCrossDelta, maxCrossDelta) + yOffset;

    // 根据路缘落差自适应拓宽斜坡路肩，确保坡度始终平缓可步行且零悬空
    const dropL = Math.max(0, yL - sampleH(x + nx * (halfW + baseApronW), z + nz * (halfW + baseApronW)));
    const dropR = Math.max(0, yR - sampleH(x - nx * (halfW + baseApronW), z - nz * (halfW + baseApronW)));
    const apronWL = width < 1.2 ? baseApronW : Math.min(1.25, baseApronW + dropL * 0.35);
    const apronWR = width < 1.2 ? baseApronW : Math.min(1.25, baseApronW + dropR * 0.35);
    const olx = x + nx * (halfW + apronWL); const olz = z + nz * (halfW + apronWL);
    const orx = x - nx * (halfW + apronWR); const orz = z - nz * (halfW + apronWR);
    const hOL = sampleH(olx, olz);
    const hOR = sampleH(orx, orz);
    const yOL = Math.min(yL - 0.16, hOL - 0.18);
    const yOR = Math.min(yR - 0.16, hOR - 0.18);
    const slopeLenL = Math.hypot(apronWL, yL - yOL);
    const slopeLenR = Math.hypot(apronWR, yR - yOR);
    const v = accDist / uvRepeatMeters;

    if (splitApron) {
      positions.push(lx, yL, lz, x, yC, z, rx, yR, rz);
      uvs.push(0, v, 0.5, v, 1, v);
      if (i < sub.length - 1) {
        const b = i * 3;
        const n = (i + 1) * 3;
        indices.push(b, n, b + 1, b + 1, n, n + 1);
        indices.push(b + 1, n + 1, b + 2, b + 2, n + 1, n + 2);
      }
      // 独立花岗岩斜坡路肩网格（1:1 真实米制 UV，零拉伸条纹，同步进路网碰撞体保证无跳步上路！）
      const av = accDist / 3.2;
      apronPos.push(
        olx, yOL, olz,
        lx, yL, lz,
        rx, yR, rz,
        orx, yOR, orz
      );
      apronUvs.push(
        0, av,
        slopeLenL / 2.4, av,
        0, av,
        slopeLenR / 2.4, av
      );
      if (i < sub.length - 1) {
        const ab = i * 4;
        const an = (i + 1) * 4;
        apronIdx.push(ab, an, ab + 1, ab + 1, an, an + 1);
        apronIdx.push(ab + 2, an + 2, ab + 3, ab + 3, an + 2, an + 3);
      }
    } else {
      positions.push(
        olx, yOL, olz,
        lx, yL, lz,
        x, yC, z,
        rx, yR, rz,
        orx, yOR, orz
      );
      uvs.push(
        -slopeLenL / Math.max(1.2, width), v,
        0, v,
        0.5, v,
        1, v,
        1 + slopeLenR / Math.max(1.2, width), v
      );
      if (i < sub.length - 1) {
        const b = i * 5;
        const n = (i + 1) * 5;
        indices.push(b, n, b + 1, b + 1, n, n + 1);
        indices.push(b + 1, n + 1, b + 2, b + 2, n + 1, n + 2);
        indices.push(b + 2, n + 2, b + 3, b + 3, n + 2, n + 3);
        indices.push(b + 3, n + 3, b + 4, b + 4, n + 3, n + 4);
      }
    }
  }

  if (splitApron && apronOut && apronMat && apronIdx.length > 0) {
    const aGeo = new THREE.BufferGeometry();
    aGeo.setAttribute('position', new THREE.Float32BufferAttribute(apronPos, 3));
    aGeo.setAttribute('uv', new THREE.Float32BufferAttribute(apronUvs, 2));
    aGeo.setIndex(apronIdx);
    aGeo.computeVertexNormals();
    const aMesh = new THREE.Mesh(aGeo, apronMat);
    aMesh.receiveShadow = true;
    apronOut.add(aMesh);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** 沿道路两侧构建立体落地浅灰花岗岩路缘石带（带内倒角 + 顶面 + 深埋外立面裙脚，杜绝漂浮纸片与路口横穿白条！） */
function buildRoadCurbs(
  points: Point2D[],
  roadWidth: number,
  sampleH: (x: number, z: number) => number,
  mat: THREE.Material,
  skipCurbAt?: (x: number, z: number) => boolean
): THREE.Group | null {
  if (points.length < 2) return null;
  const sub = subdividePolyline(points, 3.5);
  const g = new THREE.Group();
  const halfW = roadWidth * 0.5;
  const curbW = 0.17;
  const curbRise = 0.046;
  const roadLift = roadWidth >= 5.5 ? 0.054 : 0.048;
  const maxD = roadWidth >= 5.5 ? 0.08 : 0.11;

  for (const side of [-1, 1]) {
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < sub.length; i++) {
      const [x, z] = sub[i];
      const prev = sub[Math.max(0, i - 1)];
      const next = sub[Math.min(sub.length - 1, i + 1)];
      let tx = next[0] - prev[0];
      let tz = next[1] - prev[1];
      const tlen = Math.hypot(tx, tz) || 1;
      tx /= tlen; tz /= tlen;
      const nx = -tz * side; const nz = tx * side;
      const lx = x + (-tz) * halfW; const lz = z + tx * halfW;
      const rx = x - (-tz) * halfW; const rz = z - tx * halfW;
      const hL = sampleH(lx, lz);
      const hC = sampleH(x, z);
      const hR = sampleH(rx, rz);
      const baseC = Math.max(hC, (hL + hR) * 0.5 - 0.015);
      const hEdge = side > 0 ? hL : hR;
      const yRoadEdge = baseC + THREE.MathUtils.clamp(hEdge - baseC, -maxD, maxD) + roadLift;

      const x0 = x + nx * (halfW - 0.02);
      const z0 = z + nz * (halfW - 0.02);
      const x1 = x + nx * (halfW + 0.02);
      const z1 = z + nz * (halfW + 0.02);
      const x2 = x + nx * (halfW + curbW);
      const z2 = z + nz * (halfW + curbW);
      const x3 = x + nx * (halfW + curbW + 0.04);
      const z3 = z + nz * (halfW + curbW + 0.04);
      const hOut = sampleH(x3, z3);
      const yTop = yRoadEdge + curbRise;
      const yFoot = Math.min(yRoadEdge - 0.16, hOut - 0.22);
      // 4 列实体路缘石断面：路边根部 → 顶内棱 → 顶外棱 → 深埋外裙底
      positions.push(
        x0, yRoadEdge - 0.01, z0,
        x1, yTop, z1,
        x2, yTop, z2,
        x3, yFoot, z3
      );
    }
    for (let i = 0; i < sub.length - 1; i++) {
      const b = i * 4;
      const n = (i + 1) * 4;
      const midX = (positions[(b + 1) * 3] + positions[(b + 2) * 3] + positions[(n + 1) * 3] + positions[(n + 2) * 3]) * 0.25;
      const midZ = (positions[(b + 1) * 3 + 2] + positions[(b + 2) * 3 + 2] + positions[(n + 1) * 3 + 2] + positions[(n + 2) * 3 + 2]) * 0.25;
      if (skipCurbAt && skipCurbAt(midX, midZ)) continue;
      for (let k = 0; k < 3; k++) {
        indices.push(b + k, n + k, b + k + 1, b + k + 1, n + k, n + k + 1);
      }
    }
    if (indices.length === 0) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

function buildTerrainPlaza(
  cx: number,
  cz: number,
  w: number,
  d: number,
  yOffset: number,
  sampleH: (x: number, z: number) => number,
  mat: THREE.Material
): THREE.Mesh {
  const segX = Math.max(2, Math.round(w / 4));
  const segZ = Math.max(2, Math.round(d / 4));
  const geo = new THREE.PlaneGeometry(w, d, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  geo.translate(cx, 0, cz);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, sampleH(pos.getX(i), pos.getZ(i)) + yOffset);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

function buildCenterDashedLines(
  points: Point2D[],
  yOffset: number,
  sampleH: (x: number, z: number) => number,
  mat: THREE.Material,
  dashLen = 3.2,
  gapLen = 4.2,
  lineWidth = 0.18
): THREE.Mesh | null {
  const positions: number[] = [];
  const indices: number[] = [];
  const halfW = lineWidth / 2;
  let vBase = 0;

  for (let i = 0; i < points.length - 1; i++) {
    const [x1, z1] = points[i];
    const [x2, z2] = points[i + 1];
    const segLen = Math.hypot(x2 - x1, z2 - z1);
    if (segLen < 2.0) continue;
    const tx = (x2 - x1) / segLen;
    const tz = (z2 - z1) / segLen;
    const nx = -tz; const nz = tx;

    for (let d = 1.2; d + dashLen < segLen - 0.8; d += dashLen + gapLen) {
      const dEnd = Math.min(segLen - 0.5, d + dashLen);
      const ax = x1 + tx * d; const az = z1 + tz * d;
      const bx = x1 + tx * dEnd; const bz = z1 + tz * dEnd;
      const ay = sampleH(ax, az) + yOffset;
      const by = sampleH(bx, bz) + yOffset;
      positions.push(
        ax + nx * halfW, ay, az + nz * halfW,
        ax - nx * halfW, ay, az - nz * halfW,
        bx + nx * halfW, by, bz + nz * halfW,
        bx - nx * halfW, by, bz - nz * halfW
      );
      indices.push(vBase, vBase + 2, vBase + 1, vBase + 1, vBase + 2, vBase + 3);
      vBase += 4;
    }
  }
  if (indices.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** 沿宽阔主干道两侧绘制连续白色边缘标线 */
function buildRoadEdgeLines(
  points: Point2D[],
  roadWidth: number,
  yOffset: number,
  sampleH: (x: number, z: number) => number,
  mat: THREE.Material,
  inset = 0.55,
  lineWidth = 0.16
): THREE.Group | null {
  if (points.length < 2) return null;
  const sub = subdividePolyline(points, 4.5);
  const g = new THREE.Group();
  const offset = roadWidth * 0.5 - inset;
  const halfW = lineWidth * 0.5;

  for (const side of [-1, 1]) {
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < sub.length; i++) {
      const [x, z] = sub[i];
      const prev = sub[Math.max(0, i - 1)];
      const next = sub[Math.min(sub.length - 1, i + 1)];
      let tx = next[0] - prev[0];
      let tz = next[1] - prev[1];
      const tlen = Math.hypot(tx, tz) || 1;
      tx /= tlen; tz /= tlen;
      const nx = -tz * side; const nz = tx * side;
      const ix = x + nx * (offset - halfW);
      const iz = z + nz * (offset - halfW);
      const ox = x + nx * (offset + halfW);
      const oz = z + nz * (offset + halfW);
      const hC = sampleH(x, z);
      const maxD = roadWidth >= 5.5 ? 0.05 : 0.06;
      const yIn = hC + THREE.MathUtils.clamp(sampleH(ix, iz) - hC, -maxD, maxD) + yOffset;
      const yOut = hC + THREE.MathUtils.clamp(sampleH(ox, oz) - hC, -maxD, maxD) + yOffset;
      positions.push(ix, yIn, iz, ox, yOut, oz);
      if (i < sub.length - 1) {
        const b = i * 2;
        indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

function shapeFromWorldPolygon(poly: Point2D[]): THREE.Shape | null {
  if (poly.length < 3) return null;
  const shape = new THREE.Shape();
  shape.moveTo(poly[0][0], -poly[0][1]);
  for (let i = 1; i < poly.length; i++) shape.lineTo(poly[i][0], -poly[i][1]);
  shape.closePath();
  return shape;
}

function createSolidRampMesh(
  anchor: Point2D,
  anchorY: number,
  far: Point2D,
  farY: number,
  width: number,
  thickness: number,
  mat: THREE.Material
): THREE.Mesh {
  const dx = far[0] - anchor[0];
  const dz = far[1] - anchor[1];
  const len = Math.hypot(dx, dz) || 1;
  const nx = -dz / len; const nz = dx / len;
  const hw = width * 0.5;
  const p0t = [anchor[0] + nx * hw, anchorY, anchor[1] + nz * hw];
  const p1t = [anchor[0] - nx * hw, anchorY, anchor[1] - nz * hw];
  const p2t = [far[0] + nx * hw, farY, far[1] + nz * hw];
  const p3t = [far[0] - nx * hw, farY, far[1] - nz * hw];
  const verts = new Float32Array([
    ...p0t, ...p1t, ...p2t, ...p3t,
    p0t[0], anchorY - thickness, p0t[2], p1t[0], anchorY - thickness, p1t[2],
    p2t[0], farY - thickness, p2t[2], p3t[0], farY - thickness, p3t[2],
  ]);
  const uvV = len / 4.5;
  const uvs = new Float32Array([
    0, 0, 1, 0, 0, uvV, 1, uvV,
    0, 0, 1, 0, 0, uvV, 1, uvV,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([
    0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6,
    0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
    0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7,
  ]);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * 真实青春校园地图高精细生态舞台构建器：
 * - 解除东湖隐形防落水墙，支持游泳与车辆涉水；保留东湖桥真实护栏
 * - 道路两侧花岗岩路缘石 + 斑马线 + 60+ 盏弯臂校园路灯
 * - 3,600+ 3D 草簇野花 + 520+ 多瓣灌木花境 + 450+ 滨水芦苇与景石 + 动态波纹法线水面
 * - 512×512 精细学院立面贴图 + 屋顶女儿墙与设备机房
 */
export function buildBoundedEnclaveStage(
  zone: ZoneConfig,
  registry: SpatialAssetRegistry,
  district: AlignedDistrictData,
  maxAniso: number,
  stageOpts?: { isMobile?: boolean; initialQuality?: QualityTier }
): EnclaveBuildResult {
  const isMobile = Boolean(stageOpts?.isMobile);
  const initialQuality: QualityTier = stageOpts?.initialQuality ?? (isMobile ? 'low' : 'medium');
  const useMobile512Tex = isMobile || initialQuality === 'low';
  const stageGroup = new THREE.Group();
  stageGroup.name = `Zone_${zone.id}`;
  const trimeshColliders: THREE.Mesh[] = [];
  const boxColliders: BoxColliderSpec[] = [];
  const treeTrunks: TreeTrunkCollider[] = [];
  const sampleGroundHeight = district.sampleGroundHeight;

  const imgLoader = new THREE.ImageLoader();
  const makeFallbackCanvas = (fill: string): HTMLCanvasElement => {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, 2, 2);
    return c;
  };
  const fallbackColorCanvas = makeFallbackCanvas('#b5b0a6');
  const fallbackAsphaltCanvas = makeFallbackCanvas('#434850');
  const fallbackGrassCanvas = makeFallbackCanvas('#5c8244');
  const fallbackStoneCanvas = makeFallbackCanvas('#8d867a');
  const fallbackNormalCanvas = makeFallbackCanvas('#8080ff');
  const imageCache = new Map<string, Promise<HTMLImageElement>>();
  // 错峰队列：每帧最多完成 1 张高清 PBR 贴图 GPU 上传与 Mipmap 生成，彻底消除 15 张贴图同帧就绪引发的瞬时卡死！
  const pendingTexSwaps: (() => void)[] = [];
  let texSwapScheduled = false;
  const drainTexSwaps = () => {
    texSwapScheduled = false;
    const job = pendingTexSwaps.shift();
    if (job) job();
    if (pendingTexSwaps.length > 0) {
      texSwapScheduled = true;
      requestAnimationFrame(drainTexSwaps);
    }
  };
  const enqueueTexSwap = (job: () => void) => {
    pendingTexSwaps.push(job);
    if (!texSwapScheduled) {
      texSwapScheduled = true;
      requestAnimationFrame(drainTexSwaps);
    }
  };
  const loadTiled = (url: string, rx: number, ry: number, isColor: boolean) => {
    // 按设备与画质自动选用 512px 手机/流畅压缩 WebP 或桌面高清版，且按材质语义给深灰沥青/草地/石材占位防白板；
    // 关键修复：大图加载完成时先调用 t.dispose() 释放 WebGL2 2×2 texStorage2D 不可变占位纹理，确保 100% 切换为高清 PBR 实景贴图！
    const resolvedUrl = withAssetVer(resolveTieredTextureUrl(url, useMobile512Tex));
    const preloaded = PRELOADED_GROUND_IMAGES.get(resolvedUrl);
    const pickFallback = () => {
      if (!isColor) return fallbackNormalCanvas;
      if (url.includes('asphalt')) return fallbackAsphaltCanvas;
      if (url.includes('grass')) return fallbackGrassCanvas;
      if (url.includes('stone')) return fallbackStoneCanvas;
      return fallbackColorCanvas;
    };
    const t = new THREE.Texture(preloaded ?? pickFallback());
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = maxAniso;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    if (preloaded) return t;
    let p = imageCache.get(resolvedUrl);
    if (!p) {
      p = new Promise<HTMLImageElement>((resolve, reject) => {
        imgLoader.load(resolvedUrl, resolve, undefined, reject);
      });
      imageCache.set(resolvedUrl, p);
    }
    p.then((img) => {
      enqueueTexSwap(() => {
        // Three.js r172 按 texture.source 缓存 WebGL2 texStorage2D；必须替换为全新 THREE.Source(img) 才能彻底脱离 2×2 占位纹理！
        t.dispose();
        t.source = new THREE.Source(img);
        t.needsUpdate = true;
      });
    }).catch(() => { /* keep semantic fallback */ });
    return t;
  };

  // Minecraft 级材质画质分层注册表：流畅档卸除高耗法线/粗糙度贴图直奔 60 FPS；极高档拉满立体浮雕法线与清透反光！
  const tieredStdMaterials: {
    mat: THREE.MeshStandardMaterial;
    normalMap: THREE.Texture | null;
    roughnessMap: THREE.Texture | null;
    normalScale: THREE.Vector2;
    baseEnv: number;
    baseRough: number;
    glossOnUltra?: boolean;
  }[] = [];
  const registerTieredMat = (mat: THREE.MeshStandardMaterial, glossOnUltra = false): THREE.MeshStandardMaterial => {
    tieredStdMaterials.push({
      mat,
      normalMap: mat.normalMap ?? null,
      roughnessMap: mat.roughnessMap ?? null,
      normalScale: mat.normalScale ? mat.normalScale.clone() : new THREE.Vector2(1, 1),
      baseEnv: mat.envMapIntensity ?? 0.5,
      baseRough: mat.roughness,
      glossOnUltra,
    });
    return mat;
  };
  const detailLodItems: { mesh: THREE.Mesh; cx: number; cz: number }[] = [];

  // 1. 大范围真实坡地地形：
  //    - 视觉网格切分为 2×2 分块（每块仅 16,000 面 + 自动视锥剔除，立降 70% 地形渲染面数！）
  //    - 物理碰撞升级为原生 Rapier Heightfield（260×210 O(1) 网格查询，彻底告别 109,200 面 Trimesh BVH 卡顿！）
  const grassMat = registerTieredMat(new THREE.MeshStandardMaterial({
    map: loadTiled('/assets/textures/leafy_grass/diff.jpg', 105, 92.5, true),
    normalMap: loadTiled('/assets/textures/leafy_grass/nor.jpg', 105, 92.5, false),
    roughnessMap: loadTiled('/assets/textures/leafy_grass/rough.jpg', 105, 92.5, false),
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.45,
    vertexColors: true,
  }));

  const terrainSizeX = 1180;
  const terrainSizeZ = 860;
  const terrainCenterX = 115;
  const terrainCenterZ = 118;
  const hfCols = 340;
  const hfRows = 270;
  const hfHeights = new Float32Array((hfCols + 1) * (hfRows + 1));
  for (let c = 0; c <= hfCols; c++) {
    const wx = terrainCenterX + (c / hfCols - 0.5) * terrainSizeX;
    for (let r = 0; r <= hfRows; r++) {
      const wz = terrainCenterZ + (r / hfRows - 0.5) * terrainSizeZ;
      hfHeights[c * (hfRows + 1) + r] = sampleGroundHeight(wx, wz);
    }
  }
  const terrainHeightfield: TerrainHeightfieldSpec = {
    nrows: hfRows,
    ncols: hfCols,
    heights: hfHeights,
    sizeX: terrainSizeX,
    sizeZ: terrainSizeZ,
    centerX: terrainCenterX,
    centerZ: terrainCenterZ,
  };

  // 预计算近景湖泊包围盒，供视觉地形湖边下沉（防止粗网格草皮斜穿水面！）与无缝驳岸裙边对齐
  const nearLakeBoxes = district.waters
    .filter((w) => NEAR_WATER_IDS.has(w.id))
    .map((w) => {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [px, pz] of w.footprint) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      return { id: w.id, waterY: district.getWaterYForLake(w.id), poly: w.footprint, minX, maxX, minZ, maxZ };
    });

  const cLush = new THREE.Color(0x6ba647);
  const cDeep = new THREE.Color(0x45783a);
  const cSlope = new THREE.Color(0x7da452);
  const cWetBank = new THREE.Color(0x44573b);
  const cLakeBed = new THREE.Color(0x212c26);
  const tmpColor = new THREE.Color();
  const tileW = terrainSizeX * 0.5;
  const tileD = terrainSizeZ * 0.5;
  for (let tx = 0; tx < 2; tx++) {
    for (let tz = 0; tz < 2; tz++) {
      const cx = terrainCenterX + (tx === 0 ? -tileW * 0.5 : tileW * 0.5);
      const cz = terrainCenterZ + (tz === 0 ? -tileD * 0.5 : tileD * 0.5);
      const tGeo = new THREE.PlaneGeometry(tileW, tileD, 112, 90);
      tGeo.rotateX(-Math.PI / 2);
      tGeo.translate(cx, 0, cz);
      const pAttr = tGeo.attributes.position;
      for (let i = 0; i < pAttr.count; i++) {
        const vx = pAttr.getX(i);
        const vz = pAttr.getZ(i);
        let vy = sampleGroundHeight(vx, vz);
        // AAA 湖岸防穿草机制：仅将视觉地形网格中紧贴湖岸 (dOut < 2.1m) 的粗顶点压至水下 -1.45m，
        // 外部由 9.2m 宽高精度无缝草坡驳岸裙边严丝合缝全覆盖——既 100% 杜绝湖内草皮穿水，又 100% 杜绝湖外出现任何坑洞！
        if (district.sampleBridgeHeight(vx, vz) === null) {
          for (const lk of nearLakeBoxes) {
            if (vx < lk.minX - 2.4 || vx > lk.maxX + 2.4 || vz < lk.minZ - 2.4 || vz > lk.maxZ + 2.4) continue;
            if (pointInPolygon(vx, vz, lk.poly)) {
              vy = Math.min(vy, lk.waterY - 1.65);
              break;
            }
            if (distToPolygonEdges(vx, vz, lk.poly) < 2.1) {
              vy = Math.min(vy, lk.waterY - 1.45);
              break;
            }
          }
        }
        pAttr.setY(i, vy);
      }
      tGeo.computeVertexNormals();
      const nAttr = tGeo.attributes.normal;
      const cols = new Float32Array(pAttr.count * 3);
      for (let i = 0; i < pAttr.count; i++) {
        const vx = pAttr.getX(i);
        const vy = pAttr.getY(i);
        const vz = pAttr.getZ(i);
        const ny = nAttr.getY(i);
        const noise = 0.5 + 0.3 * Math.sin(vx * 0.048 + vz * 0.036) + 0.2 * Math.cos(vx * 0.095 - vz * 0.072);
        tmpColor.copy(cDeep).lerp(cLush, THREE.MathUtils.clamp(noise, 0, 1));
        tmpColor.lerp(cSlope, THREE.MathUtils.clamp((1.0 - ny) * 6.0, 0, 0.45));
        const localWaterY = district.sampleWaterYAt(vx, vz);
        if (vy < localWaterY + 0.65) {
          tmpColor.lerp(cWetBank, THREE.MathUtils.clamp((localWaterY + 0.65 - vy) / 0.78, 0, 0.78));
        }
        if (vy < localWaterY + 0.14) {
          tmpColor.lerp(cLakeBed, THREE.MathUtils.clamp((localWaterY + 0.14 - vy) / 0.68, 0, 0.94));
        }
        cols[i * 3] = tmpColor.r;
        cols[i * 3 + 1] = tmpColor.g;
        cols[i * 3 + 2] = tmpColor.b;
      }
      tGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      tGeo.computeBoundingSphere();
      const tMesh = new THREE.Mesh(tGeo, grassMat);
      tMesh.name = `TerrainTile_${tx}_${tz}`;
      tMesh.receiveShadow = true;
      stageGroup.add(tMesh);
    }
  }

  // 2. 1:1 实景对齐图书馆正门开阔花岗岩上广场（X∈[-60,+60], Z∈[25.5,51.0]，彻底清除两侧杂乱座椅、花池与树木，南接弧形前道！）
  const makeGraniteMat = (wMeters: number, dMeters: number) =>
    registerTieredMat(new THREE.MeshStandardMaterial({
      map: loadTiled('/spatial-assets/_shared/fine_granite_paver.png', wMeters / 4.8, dMeters / 4.8, true),
      normalMap: loadTiled('/assets/textures/stone_tile_wall/nor.jpg', wMeters / 3.2, dMeters / 3.2, false),
      color: new THREE.Color(0xb5afa3),
      roughness: 0.86,
      metalness: 0.02,
      normalScale: new THREE.Vector2(0.65, 0.65),
      envMapIntensity: 0.55,
    }), true);

  const southPlazaMat = makeGraniteMat(120, 26);
  const southPlaza = new THREE.Mesh(
    new THREE.BoxGeometry(120, 0.16, 26.0),
    southPlazaMat
  );
  southPlaza.position.set(0.0, -0.04, 38.0);
  southPlaza.receiveShadow = true;
  stageGroup.add(southPlaza);
  trimeshColliders.push(southPlaza);

  const darkInlayMat = new THREE.MeshStandardMaterial({
    map: loadTiled('/spatial-assets/_shared/fine_granite_paver.png', 4.5, 4.5, true),
    color: new THREE.Color(0x646e7c),
    roughness: 0.82,
    metalness: 0.04,
    envMapIntensity: 0.52,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const lightCurbMat = new THREE.MeshStandardMaterial({
    map: loadTiled('/spatial-assets/_shared/fine_granite_paver.png', 6, 1, true),
    color: new THREE.Color(0xcbc5b8),
    roughness: 0.82,
    metalness: 0.03,
    envMapIntensity: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const plazaDecorBatch = new THREE.Group();
  plazaDecorBatch.name = 'SouthPlazaDecorBatch';
  stageGroup.add(plazaDecorBatch);
  const addPlazaStrip = (cx: number, cz: number, w: number, d: number, y = 0.049, mat = darkInlayMat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, d), mat);
    m.position.set(cx, y, cz);
    m.receiveShadow = true;
    plazaDecorBatch.add(m);
  };
  // 简洁开阔的现代花岗岩铺装分割线（对齐大台阶与左右两翼，无多余花池/座椅/大立牌挡视线！）
  addPlazaStrip(0.5, 31.0, 36.0, 0.62, 0.049);
  addPlazaStrip(0.5, 45.6, 36.0, 0.62, 0.049);
  addPlazaStrip(-17.5, 38.3, 0.62, 15.2, 0.049);
  addPlazaStrip(18.5, 38.3, 0.62, 15.2, 0.049);
  addPlazaStrip(0.5, 38.3, 33.4, 12.6, 0.044, lightCurbMat);
  addPlazaStrip(-38.5, 38.3, 39.0, 0.48);
  addPlazaStrip(39.5, 38.3, 39.0, 0.48);
  // 广场东西边缘干净低矮路缘石（南缘顺滑接入弧形车行道，不设横栏挡路）
  addPlazaStrip(-59.8, 38.0, 0.42, 26.0, 0.056, lightCurbMat);
  addPlazaStrip(59.8, 38.0, 0.42, 26.0, 0.056, lightCurbMat);

  // 1:1 实景还原：居于东西两条南北平行车行道正中 (X∈[6.2..34.8], Z∈[53.5..118.5]) 的微下坡花岗岩仪仗广场！
  const lowerPlazaLeftX = (z: number): number => 6.2 + ((z - 53.5) / 65.0) * 1.4;
  const lowerPlazaRightX = (z: number): number => 34.8 - ((z - 53.5) / 65.0) * 1.6;
  const isInSouthSlopedPlaza = (x: number, z: number): boolean =>
    z >= 52.5 && z <= 119.5 && x >= lowerPlazaLeftX(z) - 0.8 && x <= lowerPlazaRightX(z) + 0.8;
  {
    const segX = 8;
    const segZ = 18;
    const z0 = 53.2;
    const z1 = 118.8;
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    for (let iz = 0; iz <= segZ; iz++) {
      const tz = iz / segZ;
      const wz = z0 + (z1 - z0) * tz;
      const xL = lowerPlazaLeftX(wz);
      const xR = lowerPlazaRightX(wz);
      for (let ix = 0; ix <= segX; ix++) {
        const tx = ix / segX;
        const wx = xL + (xR - xL) * tx;
        const wy = sampleGroundHeight(wx, wz) + 0.11;
        pos.push(wx, wy, wz);
        uvs.push((wx - 6.0) / 4.8, (wz - z0) / 4.8);
      }
    }
    const stride = segX + 1;
    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const southSlopePlaza = new THREE.Mesh(g, makeGraniteMat(28.0, 65.6));
    southSlopePlaza.name = 'SouthSlopedGranitePlaza';
    southSlopePlaza.receiveShadow = true;
    stageGroup.add(southSlopePlaza);
    trimeshColliders.push(southSlopePlaza);

    // 紧贴双侧车行道内缘的干净低矮花岗岩侧缘石
    const leftEdgePts: Point2D[] = [[6.2, 53.5], [6.9, 86.0], [7.6, 118.5]];
    const rightEdgePts: Point2D[] = [[34.8, 53.5], [34.0, 86.0], [33.2, 118.5]];
    for (const pts of [leftEdgePts, rightEdgePts]) {
      const curb = buildRoadRibbon(pts, 0.48, 0.18, sampleGroundHeight, lightCurbMat, 4.0);
      if (curb) stageGroup.add(curb);
    }

    // 百度 10m 卫星图下广场正中轴标志性低矮花岗岩线性中岛景坛 (X=20.4, Z∈[71, 91], 宽 3.2m)
    const centerBedMat = new THREE.MeshStandardMaterial({
      map: loadTiled('/assets/textures/leafy_grass/diff.jpg', 2.0, 6.0, true),
      color: new THREE.Color(0x558443),
      roughness: 0.92,
    });
    const bedRim = buildRoadRibbon([[20.4, 71.0], [20.4, 91.5]], 3.4, 0.30, sampleGroundHeight, lightCurbMat, 3.5);
    const bedTop = buildRoadRibbon([[20.4, 71.5], [20.4, 91.0]], 2.6, 0.34, sampleGroundHeight, centerBedMat, 3.5);
    if (bedRim) stageGroup.add(bedRim);
    if (bedTop) stageGroup.add(bedTop);
    // 泓江西路正对下广场中轴的宽幅人行斑马线（衔接南中轴大道，完全对应实拍航拍！）
    for (let sx = 12.0; sx <= 29.0; sx += 1.65) {
      const sy = sampleGroundHeight(sx, 122.2) + 0.095;
      const zebra = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.015, 5.2), lightCurbMat);
      zebra.position.set(sx, sy, 122.2);
      zebra.rotation.y = 0.04;
      plazaDecorBatch.add(zebra);
    }
  }

  // 同心圆青铜花岗岩广场地雕（上广场正中，视角通透大气）
  const emblemGeo = new THREE.CircleGeometry(4.6, 48);
  emblemGeo.rotateX(-Math.PI / 2);
  const emblemMat = new THREE.MeshStandardMaterial({
    map: createJsuEmblemTexture(),
    roughness: 0.48,
    metalness: 0.28,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const emblemMesh = new THREE.Mesh(emblemGeo, emblemMat);
  emblemMesh.position.set(0.5, 0.062, 38.3);
  emblemMesh.receiveShadow = true;
  stageGroup.add(emblemMesh);

  // 共享单车停放白线框（彻底移出图书馆广场两侧，仅保留北路、校巴站、艺术院与药学院 4 处规范停放区）
  const bikeBoxMat = new THREE.MeshStandardMaterial({ color: 0xc8d0da, roughness: 0.88, envMapIntensity: 0.50, polygonOffset: true, polygonOffsetFactor: -1 });
  const bikeBlueMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.84, envMapIntensity: 0.55, polygonOffset: true, polygonOffsetFactor: -1 });
  const bikeBaySpots: [number, number, number][] = [
    [-24.0, -47.2, 0.0],
    [-11.0, 112.4, 0.25],
    [-130.0, 43.2, 1.57],
    [127.5, -1.8, -1.3],
  ];
  for (const [bx, bz, bYaw] of bikeBaySpots) {
    const by = sampleGroundHeight(bx, bz) + 0.068;
    const bg = new THREE.Group();
    bg.position.set(bx, by, bz);
    bg.rotation.y = bYaw;
    const bw = 2.6;
    const bd = 4.4;
    const t = 0.09;
    const f1 = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.015, t), bikeBoxMat); f1.position.set(0, 0, bd * 0.5);
    const f2 = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.015, t), bikeBoxMat); f2.position.set(0, 0, -bd * 0.5);
    const f3 = new THREE.Mesh(new THREE.BoxGeometry(t, 0.015, bd), bikeBoxMat); f3.position.set(-bw * 0.5, 0, 0);
    const f4 = new THREE.Mesh(new THREE.BoxGeometry(t, 0.015, bd), bikeBoxMat); f4.position.set(bw * 0.5, 0, 0);
    const blueBar = new THREE.Mesh(new THREE.BoxGeometry(bw - 0.35, 0.016, 0.28), bikeBlueMat); blueBar.position.set(0, 0.002, 0);
    bg.add(f1, f2, f3, f4, blueBar);
    plazaDecorBatch.add(bg);
  }
  mergeStaticGroupByMaterial(plazaDecorBatch, { namePrefix: 'SouthPlazaDecor' });

  for (const tp of [
    buildTerrainPlaza(-130, 38.5, 32, 22, 0.06, sampleGroundHeight, makeGraniteMat(32, 22)),
    buildTerrainPlaza(126, -6.0, 26, 22, 0.06, sampleGroundHeight, makeGraniteMat(26, 22)),
  ]) {
    stageGroup.add(tp);
    trimeshColliders.push(tp);
  }

  // 3. 真实路网 + 路缘石 + 斑马线 + 60+ 盏现代弯臂校园路灯
  // 关键修复：去掉沥青材质的负 polygonOffset，将 polygonOffset: -2 施加到道路白线并抬升至 +0.094m，彻底根治走路时前方白线逐段闪现/更新问题！
  const asphaltMat = registerTieredMat(new THREE.MeshStandardMaterial({
    map: loadTiled('/assets/textures/asphalt_02/diff.jpg', 1.2, 1.8, true),
    normalMap: loadTiled('/assets/textures/asphalt_02/nor.jpg', 1.2, 1.8, false),
    roughnessMap: loadTiled('/assets/textures/asphalt_02/rough.jpg', 1.2, 1.8, false),
    normalScale: new THREE.Vector2(1.15, 1.15),
    color: new THREE.Color(0xb8bec7),
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.52,
    side: THREE.DoubleSide,
  }), true);
  const footwayMat = registerTieredMat(new THREE.MeshStandardMaterial({
    map: loadTiled('/spatial-assets/_shared/fine_granite_paver.png', 1.4, 2.4, true),
    normalMap: loadTiled('/assets/textures/stone_tile_wall/nor.jpg', 1.4, 2.4, false),
    normalScale: new THREE.Vector2(0.85, 0.85),
    color: new THREE.Color(0x9a9387),
    roughness: 0.88,
    envMapIntensity: 0.38,
    side: THREE.DoubleSide,
  }), true);
  const curbMat = registerTieredMat(new THREE.MeshStandardMaterial({
    map: loadTiled('/spatial-assets/_shared/fine_granite_paver.png', 2.0, 0.5, true),
    color: new THREE.Color(0x88847c),
    roughness: 0.86,
    envMapIntensity: 0.36,
    side: THREE.DoubleSide,
  }));
  const roadLineMat = new THREE.MeshStandardMaterial({
    color: 0xe6ebf0,
    roughness: 0.82,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
  });

  const roadCollidableGroup = new THREE.Group();
  roadCollidableGroup.name = 'MergedCampusRoads';
  const roadDecorGroup = new THREE.Group();
  roadDecorGroup.name = 'MergedCampusRoadLinesAndCurbs';
  stageGroup.add(roadCollidableGroup, roadDecorGroup);

  const SKIP_STUB_ROAD_IDS = new Set(['1484074443', '1484074461', '1484074444', '1484074446', '1484074490']);
  const activeRoadRefs = district.roads.filter(
    (r) =>
      !BRIDGE_ROAD_IDS.has(r.id) &&
      !SKIP_STUB_ROAD_IDS.has(r.id) &&
      r.points.some(([x, z]) => x >= -360 && x <= 680 && z >= -240 && z <= 465)
  );
  const makeCurbSkipFn = (selfId: string) => (x: number, z: number): boolean => {
    for (const other of activeRoadRefs) {
      if (other.id === selfId) continue;
      const limit = other.width * 0.5 + 0.35;
      const pts = other.points;
      for (let k = 0; k < pts.length - 1; k++) {
        if (distToSegment(x, z, pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]) < limit) {
          return true;
        }
      }
    }
    if (district.sampleBridgeHeight(x, z) !== null) return true;
    return false;
  };

  const lampPositions: { x: number; z: number; yaw: number }[] = [];

  for (const road of activeRoadRefs) {
    // 东湖北桥西引线已改建为实景花岗岩下湖阶梯，跳过普通平铺丝带防止 Z-Fighting
    if (road.id === 'east_north_bridge_west_link') continue;
    const skipCurbAt = makeCurbSkipFn(road.id);
    // 湖边路 1484074493 起点段 (z=-56.2 -> -70.6) 已改建为馆后主下湖花岗岩石阶，丝带从台阶底平台 (36.2,-70.6) 起步北延
    const renderPts: Point2D[] =
      road.id === '1484074493'
        ? ([[36.2, -70.6] as Point2D, ...road.points.slice(3)])
        : road.points;
    if (road.kind === 'footway') {
      const fw = buildRoadRibbon(renderPts, road.width, 0.048, sampleGroundHeight, footwayMat, 4.0, roadCollidableGroup, curbMat);
      if (fw) roadCollidableGroup.add(fw);
      const fwCurbs = buildRoadCurbs(renderPts, road.width, sampleGroundHeight, curbMat, skipCurbAt);
      if (fwCurbs) roadDecorGroup.add(fwCurbs);
    } else {
      const ribbon = buildRoadRibbon(renderPts, road.width, 0.054, sampleGroundHeight, asphaltMat, 5.5, roadCollidableGroup, curbMat);
      if (ribbon) roadCollidableGroup.add(ribbon);
      const curbs = buildRoadCurbs(renderPts, road.width, sampleGroundHeight, curbMat, skipCurbAt);
      if (curbs) roadDecorGroup.add(curbs);
      const dashes = buildCenterDashedLines(renderPts, 0.078, sampleGroundHeight, roadLineMat);
      if (dashes) roadDecorGroup.add(dashes);
      if (road.width >= 10.5) {
        const edgeLines = buildRoadEdgeLines(renderPts, road.width, 0.078, sampleGroundHeight, roadLineMat);
        if (edgeLines) roadDecorGroup.add(edgeLines);
      }

      const sub = subdividePolyline(road.points, 32.0);
      for (let i = 1; i < sub.length - 1; i++) {
        const [x, z] = sub[i];
        if (x < -305 || x > 635 || z < -205 || z > 440) continue;
        if (isInSouthCeremonialZone(x, z)) continue; // 中轴大道与南主校门改用实景白色分段纺锤柱灯
        const prev = sub[i - 1];
        const next = sub[i + 1];
        const tx = next[0] - prev[0];
        const tz = next[1] - prev[1];
        const tlen = Math.hypot(tx, tz) || 1;
        const nx = -tz / tlen;
        const nz = tx / tlen;
        const side = i % 2 === 0 ? 1 : -1;
        const lx = x + nx * side * (road.width * 0.5 + 1.05);
        const lz = z + nz * side * (road.width * 0.5 + 1.05);
        if (district.isPointInBuilding(lx, lz, 1.0)) continue;
        const yaw = Math.atan2(-nx * side, -nz * side);
        lampPositions.push({ x: lx, z: lz, yaw });
      }
    }
  }

  // 额外在艺术学院大道两侧补充路灯
  for (let x = -124; x <= -82; x += 14) {
    lampPositions.push({ x, z: 34.4, yaw: 0 });
  }

  // 汇总全校道路弯臂路灯与广场庭院灯锚点（待全路网/步道/广场/水域判定就绪后再严格过滤实例化，杜绝路灯站在路中央！）
  const lampAnchors: [number, number, number][] = [];
  const lampHaloAnchors: [number, number, number][] = [];
  const streetLampHeadMat = new THREE.MeshStandardMaterial({
    color: 0xfff7dc,
    emissive: new THREE.Color(0xffdfa0),
    emissiveIntensity: 0.18,
    roughness: 0.25,
  });

  // 主要路口白色斑马线（合批进 roadDecorGroup）
  const addCrosswalk = (cx: number, cz: number, yaw: number, stripes = 6, len = 3.2) => {
    const g = new THREE.Group();
    const y = sampleGroundHeight(cx, cz) + 0.072;
    g.position.set(cx, y, cz);
    g.rotation.y = yaw;
    for (let i = 0; i < stripes; i++) {
      const sx = (i - (stripes - 1) / 2) * 0.92;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.014, len), roadLineMat);
      bar.position.set(sx, 0, 0);
      g.add(bar);
    }
    roadDecorGroup.add(g);
  };
  addCrosswalk(-15.5, 121.6, 0.09, 8, 6.4);   // 泓江西路图书馆校巴站（适配加宽车道）
  addCrosswalk(-58.0, 41.2, -0.52, 6, 4.6);   // 西环路连接口

  // 泓江西路 × 图书馆校巴站斑马线两侧红绿灯（20s 周期：绿 11s -> 黄 2s -> 红 7s）
  const tlRedMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: new THREE.Color(0xff1a1a), emissiveIntensity: 0.12, roughness: 0.2 });
  const tlYellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: new THREE.Color(0xffcc00), emissiveIntensity: 0.12, roughness: 0.2 });
  const tlGreenMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: new THREE.Color(0x16f568), emissiveIntensity: 3.4, roughness: 0.2 });
  const tlPoleMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.72 });
  const tlSpots: [number, number, number][] = [
    [-11.2, 128.4, -Math.PI * 0.5],
    [-19.8, 113.0, Math.PI * 0.5],
    // 第 2 组联动红绿灯：钟灵路 × 玉带路主交叉口
    [256.8, 224.8, -Math.PI * 0.5],
    [248.2, 212.6, Math.PI * 0.5],
  ];
  for (const [tx, tz, tYaw] of tlSpots) {
    const ty = sampleGroundHeight(tx, tz);
    const tg = new THREE.Group();
    tg.position.set(tx, ty, tz);
    tg.rotation.y = tYaw;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 5.2, 8), tlPoleMat);
    pole.position.y = 2.6;
    pole.castShadow = true;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 2.2), tlPoleMat);
    arm.position.set(0, 5.05, 1.0);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.08, 0.34), tlPoleMat);
    box.position.set(0, 4.9, 1.85);
    const lensGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.08, 12);
    lensGeo.rotateZ(Math.PI / 2);
    const rLens = new THREE.Mesh(lensGeo, tlRedMat); rLens.position.set(0.20, 5.22, 1.85);
    const yLens = new THREE.Mesh(lensGeo, tlYellowMat); yLens.position.set(0.20, 4.90, 1.85);
    const gLens = new THREE.Mesh(lensGeo, tlGreenMat); gLens.position.set(0.20, 4.58, 1.85);
    tg.add(pole, arm, box, rLens, yLens, gLens);
    stageGroup.add(tg);
    boxColliders.push({ cx: tx, cy: ty + 2.6, cz: tz, hx: 0.18, hy: 2.6, hz: 0.18, rotY: 0 });
  }

  const updateTrafficLights = (elapsedSec: number): boolean => {
    const t = ((elapsedSec % 20) + 20) % 20;
    const isGreen = t < 11;
    const isYellow = t >= 11 && t < 13;
    const isRed = t >= 13;
    tlGreenMat.emissiveIntensity = isGreen ? 3.6 : 0.12;
    tlYellowMat.emissiveIntensity = isYellow ? 3.8 : 0.12;
    tlRedMat.emissiveIntensity = isRed ? 4.0 : 0.12;
    return isYellow || isRed;
  };

  // 新建 2 座真实校园校巴候车亭（三山楼校巴站 / 三岔口校巴站）
  const shelterSteelMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.42, metalness: 0.65 });
  const shelterGlassMat = new THREE.MeshStandardMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.38, roughness: 0.12, metalness: 0.15 });
  const shelterBenchMat = new THREE.MeshStandardMaterial({ color: 0x8b6b4a, roughness: 0.72 });
  const buildBusShelter = (x: number, z: number, yaw: number, title: string, sub: string) => {
    const sy = sampleGroundHeight(x, z);
    const sg = new THREE.Group();
    sg.position.set(x, sy, z);
    sg.rotation.y = yaw;
    for (const px of [-2.2, 2.2]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.75, 0.14), shelterSteelMat);
      col.position.set(px, 1.375, -0.75);
      col.castShadow = true;
      sg.add(col);
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.14, 2.1), shelterSteelMat);
    roof.position.set(0, 2.78, 0);
    roof.castShadow = true;
    const glassBack = new THREE.Mesh(new THREE.BoxGeometry(4.3, 1.9, 0.06), shelterGlassMat);
    glassBack.position.set(0, 1.35, -0.75);
    const bench = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 0.48), shelterBenchMat);
    bench.position.set(0, 0.48, -0.35);
    const signMat = new THREE.MeshStandardMaterial({
      map: createBusShelterSignTexture(title, sub),
      roughness: 0.38,
    });
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.78, 0.10), [
      shelterSteelMat, shelterSteelMat, shelterSteelMat, shelterSteelMat, signMat, signMat,
    ]);
    signBoard.position.set(0, 3.22, 0);
    sg.add(roof, glassBack, bench, signBoard);
    stageGroup.add(sg);
    boxColliders.push({
      cx: x + Math.sin(yaw) * -0.75,
      cy: sy + 1.35,
      cz: z + Math.cos(yaw) * -0.75,
      hx: 2.3,
      hy: 1.35,
      hz: 0.25,
      rotY: yaw,
    });
  };
  buildBusShelter(350.4, 206.6, -Math.PI * 0.5, '三山楼校巴站', '校内循环 2 路（大环线）');
  buildBusShelter(382.1, -104.6, 0.35, '三岔口校巴站', '1 路 / 2 路 · 汽车研究院');

  // 3 座 3D 校园超速测速抓拍杆（限速 30 km/h，带闪烁橙灯与白底红圈圆牌）
  const camPoleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.42, metalness: 0.45 });
  const camBoxMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.65 });
  const camAmberMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: new THREE.Color(0xff9900), emissiveIntensity: 1.8 });
  const limitCanvas = document.createElement('canvas');
  limitCanvas.width = 128; limitCanvas.height = 128;
  const lCtx = limitCanvas.getContext('2d')!;
  lCtx.fillStyle = '#ffffff'; lCtx.beginPath(); lCtx.arc(64, 64, 60, 0, Math.PI * 2); lCtx.fill();
  lCtx.strokeStyle = '#dc2626'; lCtx.lineWidth = 14; lCtx.beginPath(); lCtx.arc(64, 64, 52, 0, Math.PI * 2); lCtx.stroke();
  lCtx.fillStyle = '#0f172a'; lCtx.font = 'bold 54px system-ui, sans-serif'; lCtx.textAlign = 'center'; lCtx.textBaseline = 'middle';
  lCtx.fillText('30', 64, 67);
  const limitTex = new THREE.CanvasTexture(limitCanvas); limitTex.colorSpace = THREE.SRGBColorSpace;
  const limitMat = new THREE.MeshStandardMaterial({ map: limitTex, roughness: 0.38 });
  const limitGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.08, 24);
  limitGeo.rotateX(Math.PI / 2);

  const speedCamSpots: [number, number, number][] = [
    [48.0, 122.0, 0.08],    // 泓江西路
    [120.0, 262.0, 0.0],    // 玉带路医学院
    [238.0, 145.0, -1.42],  // 钟灵路东线
  ];
  for (const [cx, cz, cyaw] of speedCamSpots) {
    const cy = sampleGroundHeight(cx, cz);
    const cg = new THREE.Group();
    cg.position.set(cx, cy, cz);
    cg.rotation.y = cyaw;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 5.4, 8), camPoleMat);
    pole.position.set(0, 2.7, -6.4);
    pole.castShadow = true;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 5.2), camPoleMat);
    arm.position.set(0, 5.2, -3.8);
    const camBox = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.48), camBoxMat);
    camBox.position.set(0.24, 5.05, -2.0);
    const amber = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), camAmberMat);
    amber.position.set(0.42, 5.22, -2.0);
    const sign = new THREE.Mesh(limitGeo, [camPoleMat, limitMat, limitMat]);
    sign.position.set(0, 3.6, -6.32);
    cg.add(pole, arm, camBox, amber, sign);
    stageGroup.add(cg);
    const poleX = cx + Math.sin(cyaw) * -6.4;
    const poleZ = cz + Math.cos(cyaw) * -6.4;
    boxColliders.push({ cx: poleX, cy: cy + 2.7, cz: poleZ, hx: 0.18, hy: 2.7, hz: 0.18, rotY: cyaw });
  }

  const setWetSurface = (wet: boolean): void => {
    asphaltMat.roughness = wet ? 0.24 : 0.86;
    asphaltMat.metalness = wet ? 0.28 : 0.0;
    footwayMat.roughness = wet ? 0.34 : 0.82;
    footwayMat.metalness = wet ? 0.18 : 0.0;
    southPlazaMat.roughness = wet ? 0.30 : 0.78;
    southPlazaMat.metalness = wet ? 0.22 : 0.03;
  };

  // 学院短距连通支路（学子林 4 条盘山步道与西北绕山校道已统一纳入 LibraryDistrictData.roads，同步显示在小地图与避树逻辑中！）
  const extraWalkways: { pts: Point2D[]; w: number }[] = [
    { pts: [[-74.0, 38.5], [-98.0, 38.5], [-118.0, 38.5], [-130.0, 38.5]], w: 5.8 },
    // 东湖红栏杆桥东端 → 沿东湖东岸景观步道直达药学院红砖双翼中央大门前广场
    { pts: [[111.5, -13.0], [116.5, -10.5], [120.2, 5.0], [126.5, 22.5], [136.5, 29.2], [150.5, 26.2]], w: 4.8 },
    { pts: [[-98.0, 115.0], [-102.0, 128.0], [-104.0, 138.0]], w: 4.8 },
    // 图书馆后湖西岸湖边路 → 湖心观荷亭西栈道引桥衔接步道
    { pts: [[30.2, -92.0], [38.0, -92.0], [45.0, -92.0]], w: 3.4 },
    // 湖心观荷亭东栈道引桥 → 东岸百草花海步道衔接短径
    { pts: [[99.0, -92.0], [103.5, -92.0]], w: 3.4 },
  ];
  const skipExtraCurbAt = makeCurbSkipFn('__extra_walkway__');
  for (const ew of extraWalkways) {
    const isRingRoad = ew.w >= 6.0;
    const mesh = buildRoadRibbon(
      ew.pts,
      ew.w,
      isRingRoad ? 0.054 : 0.048,
      sampleGroundHeight,
      isRingRoad ? asphaltMat : footwayMat,
      isRingRoad ? 5.5 : 4.0,
      roadCollidableGroup,
      curbMat
    );
    if (mesh) roadCollidableGroup.add(mesh);
    const ewCurbs = buildRoadCurbs(ew.pts, ew.w, sampleGroundHeight, curbMat, skipExtraCurbAt);
    if (ewCurbs) roadDecorGroup.add(ewCurbs);
  }
  // 将 130+ 条独立道路/步道按 160m 紧凑空间网格合批（大幅缩小 Rapier 道路碰撞体 AABB，加速广相剔除！）
  mergeStaticGroupByMaterial(roadCollidableGroup, {
    spatialCellSize: 160,
    namePrefix: 'RoadSurfaceBatch',
    collectMerged: trimeshColliders,
  });
  mergeStaticGroupByMaterial(roadDecorGroup, {
    spatialCellSize: 420,
    namePrefix: 'RoadLinesCurbsBatch',
  });

  // 3.2 全部 3 座实景风格东湖跨河桥梁（护栏/立柱/桥墩全合批，立省 ~170 次 DrawCall！）
  const bridgeDecorBatch = new THREE.Group();
  bridgeDecorBatch.name = 'BridgeRailingsAndPiersBatch';
  stageGroup.add(bridgeDecorBatch);
  const bridgeRoadMat = new THREE.MeshStandardMaterial({
    map: footwayMat.map,
    normalMap: footwayMat.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    color: new THREE.Color(0xb6b1a8),
    roughness: 0.86,
    envMapIntensity: 0.48,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.DoubleSide,
  });
  const steppingStoneMat = new THREE.MeshStandardMaterial({
    map: footwayMat.map,
    normalMap: footwayMat.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    color: new THREE.Color(0xc8beb6), // 实拍浅粉灰花岗岩汀步石板色！
    roughness: 0.84,
    metalness: 0.03,
  });
  const bridgeRedRailMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xa63a2c), // 实拍图 final_step_134.png 标志性砖红/朱褐水平栏杆！
    roughness: 0.48,
    metalness: 0.32,
  });
  const bridgeWoodMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x885e3d), // 荷花池暖木栈道与亲水木亭色
    roughness: 0.78,
    metalness: 0.04,
  });
  const bridgeWoodRailMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x5c3d28),
    roughness: 0.68,
    metalness: 0.08,
  });
  const bridgePierMat = new THREE.MeshStandardMaterial({ color: 0x8e8c86, roughness: 0.88 });
  const invisibleWalkMat = new THREE.MeshBasicMaterial({ visible: false });

  const buildWalkableBridge = (br: BridgeSpec) => {
    const hw = br.width * 0.5;
    const nx = -br.dirZ;
    const nz = br.dirX;
    const angle = Math.atan2(br.dirX, br.dirZ);
    const archY = (u: number) =>
      br.westY * (1 - u) + br.eastY * u + Math.sin(u * Math.PI) * br.archLift;

    const addRampCurbs = (aPt: Point2D, aY: number, bPt: Point2D, bY: number) => {
      const ddx = bPt[0] - aPt[0];
      const ddz = bPt[1] - aPt[1];
      const rLen = Math.hypot(ddx, ddz) || 1;
      const tx = ddx / rLen;
      const tz = ddz / rLen;
      const rnx = -tz;
      const rnz = tx;
      const rSlope = Math.atan2(bY - aY, rLen);
      const rAngle = Math.atan2(tx, tz);
      for (const side of [-1, 1]) {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, rLen + 0.06), curbMat);
        curb.position.set(
          (aPt[0] + bPt[0]) * 0.5 + rnx * side * (hw - 0.11),
          (aY + bY) * 0.5 + 0.035,
          (aPt[1] + bPt[1]) * 0.5 + rnz * side * (hw - 0.11)
        );
        curb.rotation.order = 'YXZ';
        curb.rotation.set(-rSlope, rAngle, 0);
        curb.receiveShadow = true;
        bridgeDecorBatch.add(curb);
      }
    };

    // === 样式 B：实拍无栏杆紧贴水面「花岗岩汀步石板桥」（1484074487 馆后东北荷花池！） ===
    if (br.style === 'stepping_stone') {
      const slabPitch = 1.32;
      const slabLen = 1.06; // 每块石板间留出 0.26m 真实水面缝隙！
      const count = Math.max(4, Math.floor(br.length / slabPitch));
      const actualPitch = br.length / count;
      const slabGeos: THREE.BufferGeometry[] = [];
      const pierGeos: THREE.BufferGeometry[] = [];
      for (let i = 0; i < count; i++) {
        const s = (i + 0.5) * actualPitch;
        const cx = br.westEnd[0] + br.dirX * s;
        const cz = br.westEnd[1] + br.dirZ * s;
        const cy = archY(s / br.length);
        const slab = new THREE.BoxGeometry(br.width, 0.24, Math.min(slabLen, actualPitch - 0.18));
        slab.rotateY(angle);
        slab.translate(cx, cy - 0.12, cz);
        slabGeos.push(slab.index ? slab.toNonIndexed() : slab);

        const base = new THREE.BoxGeometry(br.width * 0.78, 1.85, 0.52);
        base.rotateY(angle);
        base.translate(cx, cy - 1.15, cz);
        pierGeos.push(base.index ? base.toNonIndexed() : base);
      }
      const slabsMesh = new THREE.Mesh(mergeGeometries(slabGeos, false)!, steppingStoneMat);
      slabsMesh.name = `SteppingStoneSlabs_${br.id}`;
      slabsMesh.receiveShadow = true;
      slabsMesh.castShadow = true;
      stageGroup.add(slabsMesh);
      const piersMesh = new THREE.Mesh(mergeGeometries(pierGeos, false)!, bridgePierMat);
      stageGroup.add(piersMesh);

      // 连续平滑隐形可行走顶板（确保走过汀步石板缝隙时人物与单车绝不颠簸跌落！）
      const smoothCol = createSolidRampMesh(
        br.westEnd, br.westY, br.eastEnd, br.eastY, br.width, 0.24, invisibleWalkMat
      );
      smoothCol.name = `SteppingStoneWalkCollider_${br.id}`;
      stageGroup.add(smoothCol);
      trimeshColliders.push(smoothCol);

      // 两端无台阶平缓花岗岩引道无缝衔接两岸湖畔步道
      const westFar: Point2D = [br.westEnd[0] - br.dirX * br.rampLen, br.westEnd[1] - br.dirZ * br.rampLen];
      const westFarY = sampleGroundHeight(westFar[0], westFar[1]) + 0.04;
      const eastFar: Point2D = [br.eastEnd[0] + br.dirX * br.rampLen, br.eastEnd[1] + br.dirZ * br.rampLen];
      const eastFarY = sampleGroundHeight(eastFar[0], eastFar[1]) + 0.04;
      const westRamp = createSolidRampMesh(br.westEnd, br.westY, westFar, westFarY, br.width, 0.30, steppingStoneMat);
      const eastRamp = createSolidRampMesh(br.eastEnd, br.eastY, eastFar, eastFarY, br.width, 0.30, steppingStoneMat);
      stageGroup.add(westRamp, eastRamp);
      trimeshColliders.push(westRamp, eastRamp);
      return;
    }

    // === 样式 D：实景材料学院前/三山南湾「模块化亲水浮桥」（浮筒浮箱 + 防滑木板甲板 + 银钢立柱双链护栏 + 暖光导航灯 + 岸坡栈桥引板！） ===
    if (br.style === 'pontoon') {
      const pontoonOrangeMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.42, metalness: 0.08 });
      const pontoonFloatMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.56, metalness: 0.16 });
      const pontoonSteelMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.78 });
      const pontoonLightMat = new THREE.MeshStandardMaterial({
        color: 0xfff3c4,
        emissive: new THREE.Color(0xffb703),
        emissiveIntensity: 1.5,
        roughness: 0.2,
      });

      const modCount = Math.max(5, Math.round(br.length / 2.2));
      const modLen = br.length / modCount;
      const deckGeos: THREE.BufferGeometry[] = [];
      const orangeGeos: THREE.BufferGeometry[] = [];
      const floatGeos: THREE.BufferGeometry[] = [];
      const steelGeos: THREE.BufferGeometry[] = [];
      const lightGeos: THREE.BufferGeometry[] = [];
      const pushP = (arr: THREE.BufferGeometry[], g: THREE.BufferGeometry, x: number, y: number, z: number, ry = angle) => {
        if (ry !== 0) g.rotateY(ry);
        g.translate(x, y, z);
        const ng = g.index ? g.toNonIndexed() : g;
        if (g.index) g.dispose();
        if (!ng.getAttribute('normal')) ng.computeVertexNormals();
        if (ng.getAttribute('uv')) ng.deleteAttribute('uv');
        arr.push(ng);
      };

      for (let i = 0; i < modCount; i++) {
        const s = (i + 0.5) * modLen;
        const cx = br.westEnd[0] + br.dirX * s;
        const cz = br.westEnd[1] + br.dirZ * s;
        const cy = archY(s / br.length);
        // 分节防滑防腐木浮桥甲板（节间保留 0.08m 伸缩缝体现真实浮桥拼接感）
        pushP(deckGeos, new THREE.BoxGeometry(br.width, 0.14, modLen - 0.08), cx, cy - 0.07, cz);
        // 节间镀锌钢铰链连接梁
        pushP(steelGeos, new THREE.BoxGeometry(br.width + 0.24, 0.10, 0.14), cx + br.dirX * (modLen * 0.5), cy - 0.08, cz + br.dirZ * (modLen * 0.5));
        // 两侧紧贴水面浮漂的醒目橙/灰 HDPE 双列浮箱浮筒！
        for (const side of [-1, 1]) {
          const fx = cx + nx * side * (hw - 0.18);
          const fz = cz + nz * side * (hw - 0.18);
          pushP(i % 2 === 0 ? orangeGeos : floatGeos, new THREE.BoxGeometry(0.56, 0.34, modLen - 0.16), fx, cy - 0.24, fz);
          // 两侧银钢栏杆立柱 + 上下双道拉紧钢索安全护栏 + 暖黄太阳能甲板边缘灯
          const rx = cx + nx * side * (hw - 0.10);
          const rz = cz + nz * side * (hw - 0.10);
          pushP(steelGeos, new THREE.CylinderGeometry(0.045, 0.055, 0.96, 6), rx, cy + 0.48, rz, 0);
          pushP(steelGeos, new THREE.BoxGeometry(0.05, 0.05, modLen + 0.04), rx, cy + 0.88, rz);
          pushP(steelGeos, new THREE.BoxGeometry(0.04, 0.04, modLen + 0.04), rx, cy + 0.46, rz);
          if (i % 2 === 0) {
            pushP(lightGeos, new THREE.SphereGeometry(0.075, 6, 5), rx, cy + 0.99, rz, 0);
          }
        }
      }
      // 两侧浮桥栏杆防落水碰撞体
      for (const side of [-1, 1]) {
        const mx = (br.westEnd[0] + br.eastEnd[0]) * 0.5 + nx * side * (hw - 0.08);
        const mz = (br.westEnd[1] + br.eastEnd[1]) * 0.5 + nz * side * (hw - 0.08);
        boxColliders.push({
          cx: mx,
          cy: (br.westY + br.eastY) * 0.5 + 0.55,
          cz: mz,
          hx: 0.12,
          hy: 0.65,
          hz: br.length * 0.5,
          rotY: angle,
        });
      }
      const addP = (arr: THREE.BufferGeometry[], mat: THREE.Material, name: string, cast = false) => {
        if (arr.length === 0) return;
        const m = new THREE.Mesh(mergeGeometries(arr, false)!, mat);
        m.name = name;
        m.castShadow = cast;
        m.receiveShadow = true;
        stageGroup.add(m);
        arr.forEach((g) => g.dispose());
      };
      addP(deckGeos, bridgeWoodMat, `PontoonDeck_${br.id}`, true);
      addP(orangeGeos, pontoonOrangeMat, `PontoonOrangeFloats_${br.id}`);
      addP(floatGeos, pontoonFloatMat, `PontoonDarkFloats_${br.id}`);
      addP(steelGeos, pontoonSteelMat, `PontoonRails_${br.id}`);
      addP(lightGeos, pontoonLightMat, `PontoonLights_${br.id}`);

      // 连续平滑可走浮桥碰撞面（保证人物、单车、小电驴滑顺过桥不颠簸！）
      const smoothCol = createSolidRampMesh(br.westEnd, br.westY, br.eastEnd, br.eastY, br.width, 0.22, invisibleWalkMat);
      smoothCol.name = `PontoonWalkCol_${br.id}`;
      stageGroup.add(smoothCol);
      trimeshColliders.push(smoothCol);

      // 两端倾斜镀锌钢/木引桥顺滑衔接河岸步道
      const westFar: Point2D = [br.westEnd[0] - br.dirX * br.rampLen, br.westEnd[1] - br.dirZ * br.rampLen];
      const westFarY = sampleGroundHeight(westFar[0], westFar[1]) + 0.04;
      const eastFar: Point2D = [br.eastEnd[0] + br.dirX * br.rampLen, br.eastEnd[1] + br.dirZ * br.rampLen];
      const eastFarY = sampleGroundHeight(eastFar[0], eastFar[1]) + 0.04;
      const westRamp = createSolidRampMesh(br.westEnd, br.westY, westFar, westFarY, br.width, 0.28, bridgeWoodMat);
      const eastRamp = createSolidRampMesh(br.eastEnd, br.eastY, eastFar, eastFarY, br.width, 0.28, bridgeWoodMat);
      stageGroup.add(westRamp, eastRamp);
      trimeshColliders.push(westRamp, eastRamp);
      addRampCurbs(br.westEnd, br.westY, westFar, westFarY);
      addRampCurbs(br.eastEnd, br.eastY, eastFar, eastFarY);
      return;
    }

    // === 样式 A (red_flat 红栏杆平桥) & 样式 C (timber_boardwalk 暖木栈道桥) ===
    const isRed = br.style === 'red_flat';
    const deckMat = isRed ? bridgeRoadMat : bridgeWoodMat;
    const railMat = isRed ? bridgeRedRailMat : bridgeWoodRailMat;
    const segs = 8;
    const thick = isRed ? 0.38 : 0.28;
    const verts: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const cx = br.westEnd[0] + br.dirX * br.length * u;
      const cz = br.westEnd[1] + br.dirZ * br.length * u;
      const cy = archY(u);
      const lx = cx + nx * hw;
      const lz = cz + nz * hw;
      const rx = cx - nx * hw;
      const rz = cz - nz * hw;
      verts.push(lx, cy, lz, rx, cy, rz, lx, cy - thick, lz, rx, cy - thick, rz);
      const vCoord = (u * br.length) / 4.5;
      uvs.push(0, vCoord, 1, vCoord, 0, vCoord, 1, vCoord);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 4;
      const b = (i + 1) * 4;
      indices.push(a + 0, b + 0, a + 1, a + 1, b + 0, b + 1);
      indices.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
      indices.push(a + 0, a + 2, b + 0, b + 0, a + 2, b + 2);
      indices.push(a + 1, b + 1, a + 3, b + 1, b + 3, a + 3);
    }
    const last = segs * 4;
    indices.push(0, 1, 2, 1, 3, 2);
    indices.push(last, last + 2, last + 1, last + 1, last + 2, last + 3);

    const deckGeo = new THREE.BufferGeometry();
    deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    deckGeo.setIndex(indices);
    deckGeo.computeVertexNormals();
    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    deckMesh.name = `SolidBridgeDeck_${br.id}`;
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    stageGroup.add(deckMesh);
    trimeshColliders.push(deckMesh);

    // 两侧水平栏杆与细密横杆（红栏杆平桥采用三道醒目水平红褐栏杆，还原 final_step_134.png！）
    for (const side of [-1, 1]) {
      const rxOff = nx * side * (hw - 0.11);
      const rzOff = nz * side * (hw - 0.11);
      for (let i = 0; i < segs; i++) {
        const u0 = i / segs;
        const u1 = (i + 1) / segs;
        const x0 = br.westEnd[0] + br.dirX * br.length * u0 + rxOff;
        const z0 = br.westEnd[1] + br.dirZ * br.length * u0 + rzOff;
        const y0 = archY(u0);
        const x1 = br.westEnd[0] + br.dirX * br.length * u1 + rxOff;
        const z1 = br.westEnd[1] + br.dirZ * br.length * u1 + rzOff;
        const y1 = archY(u1);
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const slope = Math.atan2(y1 - y0, segLen);
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        const my = (y0 + y1) * 0.5;
        // 湖心亭栈道桥穿过湖心观荷亭 8.4m 平台内部段时自动敞开不设横栏，确保东西入口无缝连通亭台！
        if (br.id === 'lotus_pavilion_bridge' && Math.abs(mx - 76.5) < 4.25) {
          continue;
        }

        const curbStrip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, segLen + 0.08), curbMat);
        curbStrip.position.set(mx, my + 0.04, mz);
        curbStrip.rotation.order = 'YXZ';
        curbStrip.rotation.set(-slope, angle, 0);
        curbStrip.receiveShadow = true;
        bridgeDecorBatch.add(curbStrip);

        for (const [rh, bw, bh] of (isRed ? [[0.98, 0.12, 0.10], [0.64, 0.07, 0.06], [0.32, 0.07, 0.06]] : [[0.94, 0.14, 0.10], [0.48, 0.08, 0.07]])) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, segLen + 0.08), railMat);
          bar.position.set(mx, my + rh, mz);
          bar.rotation.order = 'YXZ';
          bar.rotation.set(-slope, angle, 0);
          bridgeDecorBatch.add(bar);
        }

        const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.04, 0.12), railMat);
        post.position.set(x0, y0 + 0.52, z0);
        bridgeDecorBatch.add(post);

        boxColliders.push({
          cx: mx,
          cy: my + 0.65,
          cz: mz,
          hx: 0.12,
          hy: 0.72,
          hz: segLen * 0.5,
          rotY: angle,
        });
      }
      const ex = br.eastEnd[0] + rxOff;
      const ez = br.eastEnd[1] + rzOff;
      const endPost = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.04, 0.12), railMat);
      endPost.position.set(ex, br.eastY + 0.52, ez);
      bridgeDecorBatch.add(endPost);
    }

    // 稳扎湖底的圆柱桥墩（木栈道配双木桩，红栏杆桥配圆柱混凝土墩）
    for (const f of [0.22, 0.5, 0.78]) {
      const px = br.westEnd[0] + br.dirX * br.length * f;
      const pz = br.westEnd[1] + br.dirZ * br.length * f;
      const py = archY(f);
      for (const ps of [-1, 1]) {
        const pier = new THREE.Mesh(
          new THREE.CylinderGeometry(isRed ? 0.34 : 0.18, isRed ? 0.40 : 0.22, 4.4, 10),
          isRed ? bridgePierMat : bridgeWoodRailMat
        );
        pier.position.set(px + nx * ps * (hw * 0.62), py - 2.3, pz + nz * ps * (hw * 0.62));
        pier.receiveShadow = true;
        bridgeDecorBatch.add(pier);
      }
    }

    // 两端深埋石材桥台八字挡墙 + 实心厚重平顺引道（1.35m 埋深，彻底密封石驳岸交口、杜绝悬空引桥挑耳！）
    for (const [endPt, endY, sign] of [
      [br.westEnd, br.westY, -1],
      [br.eastEnd, br.eastY, 1],
    ] as [Point2D, number, number][]) {
      const abut = new THREE.Mesh(new THREE.BoxGeometry(br.width + 2.8, 3.2, 1.35), bridgePierMat);
      abut.position.set(
        endPt[0] + br.dirX * sign * 0.45,
        endY - 1.66,
        endPt[1] + br.dirZ * sign * 0.45
      );
      abut.rotation.y = angle;
      abut.receiveShadow = true;
      bridgeDecorBatch.add(abut);
      // 桥台顶部两侧压顶石延翼，无缝咬合湖岸花岗岩条石压顶
      for (const side of [-1, 1]) {
        const wingCap = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.14, 0.85), curbMat);
        wingCap.position.set(
          endPt[0] + br.dirX * sign * 0.35 + nx * side * (hw + 0.68),
          endY - 0.05,
          endPt[1] + br.dirZ * sign * 0.35 + nz * side * (hw + 0.68)
        );
        wingCap.rotation.y = angle;
        wingCap.receiveShadow = true;
        bridgeDecorBatch.add(wingCap);
      }
    }
    const westFar: Point2D = [br.westEnd[0] - br.dirX * br.rampLen, br.westEnd[1] - br.dirZ * br.rampLen];
    const westFarY = sampleGroundHeight(westFar[0], westFar[1]) + 0.04;
    const eastFar: Point2D = [br.eastEnd[0] + br.dirX * br.rampLen, br.eastEnd[1] + br.dirZ * br.rampLen];
    const eastFarY = sampleGroundHeight(eastFar[0], eastFar[1]) + 0.04;
    const westRamp = createSolidRampMesh(br.westEnd, br.westY, westFar, westFarY, br.width, 1.35, deckMat);
    const eastRamp = createSolidRampMesh(br.eastEnd, br.eastY, eastFar, eastFarY, br.width, 1.35, deckMat);
    stageGroup.add(westRamp, eastRamp);
    trimeshColliders.push(westRamp, eastRamp);
    addRampCurbs(br.westEnd, br.westY, westFar, westFarY);
    addRampCurbs(br.eastEnd, br.eastY, eastFar, eastFarY);
  };

  for (const br of district.bridges) {
    buildWalkableBridge(br);
  }
  mergeStaticGroupByMaterial(bridgeDecorBatch, { namePrefix: 'BridgeDecorMerged' });

  // =========================================================================
  const nightMaterialEntries: { mat: THREE.MeshStandardMaterial; night: number; sunset: number; day?: number }[] = [];
  // 3.25 实景补齐：图书馆东南临湖「跌水石壁」+「红梅坡」、荷花池东岸亲水木亭、馆后「学子林」挡土墙/山顶圆形小广场/景石与林荫山坡！
  // （严格对照实拍图 final_step_198.png、final_step_134.png 与 gis.ujs.edu.cn！）
  // =========================================================================
  {
    const stoneWallMat = new THREE.MeshStandardMaterial({
      map: loadTiled('/assets/textures/stone_tile_wall/diff.jpg', 0.25, 0.25, true),
      normalMap: loadTiled('/assets/textures/stone_tile_wall/nor.jpg', 0.25, 0.25, false),
      normalScale: new THREE.Vector2(0.8, 0.8),
      color: new THREE.Color(0xaea79b),
      roughness: 0.86,
      metalness: 0.02,
    });
    const cascadeWaterMat = new THREE.MeshPhysicalMaterial({
      color: 0x7bc8dc,
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.62,
      envMapIntensity: 1.5,
    });

    // (a) 图书馆东南临湖三阶弧形阶梯「跌水石壁」（紧贴恢复后的东湖南大弯北岸，不侵入车道！）
    const seWaterY = district.waterY;
    for (let tier = 0; tier < 3; tier++) {
      const tw = 16.5 - tier * 1.3;
      const th = 0.96;
      const ty = seWaterY + 0.42 + tier * 0.82;
      const tx = 65.5 - tier * 0.55;
      const tz = 59.5 - tier * 1.05;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(tw, th, 1.25), stoneWallMat);
      wall.position.set(tx, ty, tz);
      wall.rotation.y = 0.46;
      wall.receiveShadow = true;
      wall.castShadow = true;
      stageGroup.add(wall);
      const sheet = new THREE.Mesh(new THREE.PlaneGeometry(tw * 0.42, th * 0.82), cascadeWaterMat);
      sheet.position.set(tx + 0.30, ty, tz + 0.62);
      sheet.rotation.y = 0.46;
      stageGroup.add(sheet);
    }

    // (a2) 南校区景观河穿礼仪中轴双车道拱券石桥涵洞与花岗岩护栏（真实对应百度 10m 卫星图双桥！）
    {
      const culvertMat = new THREE.MeshStandardMaterial({ color: 0x101820, roughness: 0.95 });
      const bridgeRailMat = new THREE.MeshStandardMaterial({
        map: loadTiled('/spatial-assets/_shared/fine_granite_paver.png', 2.0, 0.5, true),
        color: 0xc2bbb0,
        roughness: 0.78,
      });
      const riverY = district.southWaterY;
      // 西岸涵洞口 (X=1.8, Z=295) 与东岸涵洞口 (X=52.6, Z=293)
      for (const [cx, cz, dirSign] of [[1.8, 294.8, -1], [52.6, 293.2, 1]] as [number, number, number][]) {
        const topY = Math.max(riverY + 1.05, sampleGroundHeight(cx - dirSign * 2.5, cz));
        const headWall = new THREE.Mesh(new THREE.BoxGeometry(1.1, topY - (riverY - 1.2), 14.5), stoneWallMat);
        headWall.position.set(cx, (topY + riverY - 1.2) * 0.5, cz);
        headWall.castShadow = true;
        headWall.receiveShadow = true;
        stageGroup.add(headWall);
        // 双孔拱形暗涵洞口
        for (const dzOff of [-3.1, 3.1]) {
          const archVoid = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.4, 16, 1, false, 0, Math.PI), culvertMat);
          archVoid.rotation.z = Math.PI * 0.5;
          archVoid.rotation.y = dirSign < 0 ? Math.PI : 0;
          archVoid.position.set(cx + dirSign * 0.45, riverY - 0.15, cz + dzOff);
          stageGroup.add(archVoid);
        }
        // 桥侧花岗岩防撞护栏
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.92, 15.0), bridgeRailMat);
        rail.position.set(cx - dirSign * 0.15, topY + 0.46, cz);
        rail.castShadow = true;
        rail.receiveShadow = true;
        stageGroup.add(rail);
        boxColliders.push({ cx: cx - dirSign * 0.15, cy: topY + 0.46, cz, hx: 0.3, hy: 0.5, hz: 7.6, rotY: 0 });
      }
    }

    // (b) 图书馆后湖中心江南重檐「湖心观荷亭」（x = 76.5, z = -92，由东西双向木栈道桥无缝联通两岸，玩家可自由登亭赏荷！）
    {
      const px = 76.5, pz = -92.0;
      const deckY = district.waterY + 0.52;
      const pg = new THREE.Group();
      pg.name = 'LotusLakeCenterPavilion';
      pg.position.set(px, deckY, pz);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.24, 8.6), bridgeWoodMat);
      deck.position.y = -0.12;
      deck.receiveShadow = true;
      deck.castShadow = true;
      pg.add(deck);
      // 平台边缘石材压顶与稳固入水木桩
      const pavColMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.56, metalness: 0.08 });
      const pavRoofMat = new THREE.MeshStandardMaterial({ color: 0x2f3b47, roughness: 0.62, metalness: 0.16 });
      const pavGoldMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.34, metalness: 0.72 });
      const pavLampMat = new THREE.MeshStandardMaterial({
        color: 0xfff3c4,
        emissive: new THREE.Color(0xffb84d),
        emissiveIntensity: 1.6,
        roughness: 0.2,
      });
      for (const cx of [-3.6, 0, 3.6]) {
        for (const cz of [-3.6, 0, 3.6]) {
          const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 3.2, 8), bridgeWoodRailMat);
          pile.position.set(cx, -1.72, cz);
          pg.add(pile);
        }
      }
      // 亭身 8 根朱红立柱（东西两面中央敞开 3.4m 迎宾通口，无缝对接木栈道！）
      const colCoords: [number, number][] = [
        [-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5], [3.5, 3.5],
        [-3.5, -1.75], [-3.5, 1.75], [3.5, -1.75], [3.5, 1.75],
      ];
      for (const [cx, cz] of colCoords) {
        const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.24, 0.26, 8), curbMat);
        plinth.position.set(cx, 0.13, cz);
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 3.45, 10), pavColMat);
        col.position.set(cx, 1.85, cz);
        col.castShadow = true;
        pg.add(plinth, col);
        boxColliders.push({ cx: px + cx, cy: deckY + 1.6, cz: pz + cz, hx: 0.18, hy: 1.6, hz: 0.18, rotY: 0 });
      }
      // 南北两侧美人靠观景木栏杆与临水座椅（东西两向完全敞开不挡路！）
      for (const sideZ of [-1, 1]) {
        const railTop = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.12, 0.16), bridgeWoodRailMat);
        railTop.position.set(0, 0.92, sideZ * 3.85);
        const railMid = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.08, 0.12), bridgeWoodRailMat);
        railMid.position.set(0, 0.48, sideZ * 3.85);
        const bench = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.42, 0.56), bridgeWoodMat);
        bench.position.set(0, 0.22, sideZ * 3.35);
        pg.add(railTop, railMid, bench);
        boxColliders.push({ cx: px, cy: deckY + 0.55, cz: pz + sideZ * 3.85, hx: 3.7, hy: 0.55, hz: 0.16, rotY: 0 });
      }
      // 东西翼口外侧短段护栏（仅包覆两侧翼角，留出中央 3.2m 宽敞入口！）
      for (const sideX of [-1, 1]) {
        for (const sideZ of [-1, 1]) {
          const wingRail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 2.2), bridgeWoodRailMat);
          wingRail.position.set(sideX * 3.85, 0.92, sideZ * 2.8);
          pg.add(wingRail);
          boxColliders.push({ cx: px + sideX * 3.85, cy: deckY + 0.55, cz: pz + sideZ * 2.8, hx: 0.16, hy: 0.55, hz: 1.15, rotY: 0 });
        }
      }
      // 梁枋额枋 + 江南古典重檐四角攒尖黛瓦亭顶 + 金色宝顶 + 暖光吊灯
      const beamBox = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.28, 7.6), pavColMat);
      beamBox.position.y = 3.52;
      const lowerRoof = new THREE.Mesh(new THREE.ConeGeometry(6.35, 1.48, 4), pavRoofMat);
      lowerRoof.position.y = 4.32;
      lowerRoof.rotation.y = Math.PI * 0.25;
      lowerRoof.castShadow = true;
      const upperNeck = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.52, 4.4), pavColMat);
      upperNeck.position.y = 4.92;
      const upperRoof = new THREE.Mesh(new THREE.ConeGeometry(4.35, 1.55, 4), pavRoofMat);
      upperRoof.position.y = 5.88;
      upperRoof.rotation.y = Math.PI * 0.25;
      upperRoof.castShadow = true;
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), pavGoldMat);
      finial.position.y = 6.72;
      const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.44, 8), pavLampMat);
      lantern.position.y = 3.12;
      pg.add(beamBox, lowerRoof, upperNeck, upperRoof, finial, lantern);
      stageGroup.add(pg);
      trimeshColliders.push(deck);
    }

    // (c) 图书馆北侧消防车行道北缘外侧石材挡土墙（顺着 1484074464 护坡砌筑，在 x∈[-26,-18] 留出学子林登山口、x∈[32,41] 留出下湖大台阶口！）
    {
      const wallParts: THREE.BufferGeometry[] = [];
      const roadNorthZ = (x: number) => -52.5 + (-56.8 + 52.5) * ((x + 67.9) / 130.1) - 6.6;
      for (let wx = -62; wx <= 28; wx += 8) {
        if (wx >= -26 && wx <= -18) continue; // 为学子林登山步道与刻字景石留出敞开入口
        const wz = roadNorthZ(wx);
        const gy = sampleGroundHeight(wx, wz);
        const seg = new THREE.BoxGeometry(8.2, 2.4, 0.85);
        seg.rotateY(-0.033);
        seg.translate(wx, gy + 0.55, wz);
        wallParts.push(seg.index ? seg.toNonIndexed() : seg);
      }
      // 主下湖台阶以东至馆后路东北角之间的滨湖石材护坡矮墙（视觉自然衔接高差）
      for (let wx = 43.5; wx <= 63.5; wx += 6.5) {
        const wz = -60.2;
        const gy = sampleGroundHeight(wx, wz);
        const seg = new THREE.BoxGeometry(6.7, 2.2, 0.72);
        seg.translate(wx, Math.max(gy, -1.2) + 0.35, wz);
        wallParts.push(seg.index ? seg.toNonIndexed() : seg);
      }
      const wMesh = new THREE.Mesh(mergeGeometries(wallParts, false)!, stoneWallMat);
      wMesh.name = 'LibraryNorthRetainingWall';
      wMesh.receiveShadow = true;
      wMesh.castShadow = true;
      stageGroup.add(wMesh);
    }

    // (c2) 实景还原：图书馆后方道路 → 东湖湖边路 双座花岗岩多跑下湖大阶梯（真实逐级踏步 + 休息平台 + 侧护墙 + 拉丝深铜扶手 + 丝滑隐形坡道碰撞体！）
    {
      const stairGraniteMat = makeGraniteMat(3, 6);
      const stairNosingMat = new THREE.MeshStandardMaterial({
        color: 0x69655d,
        roughness: 0.72,
        metalness: 0.08,
      });
      const stairRailMat = new THREE.MeshStandardMaterial({
        color: 0x2c343f,
        roughness: 0.32,
        metalness: 0.78,
        envMapIntensity: 1.2,
      });
      const stairWarmLightMat = new THREE.MeshStandardMaterial({
        color: 0xfff5d6,
        emissive: new THREE.Color(0xffcf77),
        emissiveIntensity: 0.85,
        roughness: 0.28,
      });
      nightMaterialEntries.push({ mat: stairWarmLightMat, day: 0.35, sunset: 1.4, night: 2.8 });

      const buildLakesideStaircase = (cfg: {
        name: string;
        topX: number;
        topZ: number;
        topY: number;
        botX: number;
        botZ: number;
        botY: number;
        width: number;
        stepsPerFlight: number;
        midLandingLen: number;
      }) => {
        const dx = cfg.botX - cfg.topX;
        const dz = cfg.botZ - cfg.topZ;
        const totalLen = Math.hypot(dx, dz);
        const yaw = Math.atan2(dx, dz); // local +Z 从上平台指向下平台
        const totalDrop = cfg.topY - cfg.botY;
        const topPad = 1.15;
        const botPad = 1.10;
        const flightsLen = Math.max(4.0, totalLen - topPad - botPad - cfg.midLandingLen);
        const flight1Len = flightsLen * 0.5;
        const totalSteps = cfg.stepsPerFlight * 2;
        const riser = totalDrop / totalSteps;
        const tread = flight1Len / cfg.stepsPerFlight;
        const halfW = cfg.width * 0.5;

        const sg = new THREE.Group();
        sg.name = cfg.name;
        sg.position.set(cfg.topX, 0, cfg.topZ);
        sg.rotation.y = yaw;

        const graniteGeos: THREE.BufferGeometry[] = [];
        const nosingGeos: THREE.BufferGeometry[] = [];
        const railGeos: THREE.BufferGeometry[] = [];
        const lightGeos: THREE.BufferGeometry[] = [];
        const pushBox = (
          arr: THREE.BufferGeometry[],
          w: number,
          h: number,
          d: number,
          x: number,
          y: number,
          z: number,
          rx = 0
        ) => {
          const g = new THREE.BoxGeometry(w, h, d);
          if (rx !== 0) g.rotateX(rx);
          g.translate(x, y, z);
          arr.push(g.index ? g.toNonIndexed() : g);
        };

        // 顶部衔接平台（与馆后路零缝隙咬合）
        const padBaseY = cfg.botY - 1.4;
        pushBox(graniteGeos, cfg.width + 0.64, cfg.topY - padBaseY, topPad + 0.35, 0, (cfg.topY + padBaseY) * 0.5, topPad * 0.5 - 0.15);

        // 第一跑台阶（上平台 → 中段观景休息平台）
        for (let i = 0; i < cfg.stepsPerFlight; i++) {
          const stepTopY = cfg.topY - (i + 1) * riser;
          const stepZ = topPad + (i + 0.5) * tread;
          const solidH = Math.max(0.45, stepTopY - padBaseY);
          pushBox(graniteGeos, cfg.width, solidH, tread + 0.04, 0, padBaseY + solidH * 0.5, stepZ);
          pushBox(nosingGeos, cfg.width + 0.02, 0.036, 0.075, 0, stepTopY - 0.012, stepZ + tread * 0.5 - 0.02);
        }

        // 中段休息平台
        const midY = cfg.topY - cfg.stepsPerFlight * riser;
        const midZ0 = topPad + flight1Len;
        const midH = Math.max(0.45, midY - padBaseY);
        pushBox(graniteGeos, cfg.width + 0.40, midH, cfg.midLandingLen + 0.08, 0, padBaseY + midH * 0.5, midZ0 + cfg.midLandingLen * 0.5);

        // 第二跑台阶（中段休息平台 → 湖边路底平台）
        const f2Z0 = midZ0 + cfg.midLandingLen;
        for (let i = 0; i < cfg.stepsPerFlight; i++) {
          const stepTopY = midY - (i + 1) * riser;
          const stepZ = f2Z0 + (i + 0.5) * tread;
          const solidH = Math.max(0.45, stepTopY - padBaseY);
          pushBox(graniteGeos, cfg.width, solidH, tread + 0.04, 0, padBaseY + solidH * 0.5, stepZ);
          pushBox(nosingGeos, cfg.width + 0.02, 0.036, 0.075, 0, stepTopY - 0.012, stepZ + tread * 0.5 - 0.02);
        }

        // 底部衔接平台（顺接湖边路/木栈道桥）
        const botZ0 = f2Z0 + flight1Len;
        const botH = Math.max(0.45, cfg.botY - padBaseY);
        pushBox(graniteGeos, cfg.width + 0.64, botH, botPad + 0.40, 0, padBaseY + botH * 0.5, botZ0 + botPad * 0.5 + 0.15);

        // 两侧花岗岩阶梯护坡栏板 + 拉丝深铜双层扶手 + 顶底端石材庭院矮灯柱
        const slopeAngle = Math.atan2(totalDrop, totalLen - topPad * 0.6 - botPad * 0.6);
        const railSpan = Math.hypot(totalLen - 0.6, totalDrop);
        const midSpanY = (cfg.topY + cfg.botY) * 0.5;
        for (const side of [-1, 1]) {
          const cx = side * (halfW + 0.22);
          // 阶梯式深根石材侧护墙（彻底封住侧坡草皮杜绝悬空漏缝）
          for (let s = 0; s < 6; s++) {
            const frac0 = s / 6;
            const frac1 = (s + 1) / 6;
            const zMid = totalLen * (frac0 + frac1) * 0.5;
            const segYTop = THREE.MathUtils.lerp(cfg.topY, cfg.botY, (frac0 + frac1) * 0.5) + 0.42;
            const segH = Math.max(0.85, segYTop - padBaseY);
            pushBox(graniteGeos, 0.40, segH, totalLen / 6 + 0.18, cx, padBaseY + segH * 0.5, zMid);
          }
          // 上下两道金属扶手横杆 + 5 根立柱
          pushBox(railGeos, 0.065, 0.055, railSpan, cx, midSpanY + 0.98, totalLen * 0.5, slopeAngle);
          pushBox(railGeos, 0.042, 0.038, railSpan, cx, midSpanY + 0.64, totalLen * 0.5, slopeAngle);
          for (let p = 0; p <= 5; p++) {
            const pf = p / 5;
            const pz = 0.55 + pf * (totalLen - 1.1);
            const py = THREE.MathUtils.lerp(cfg.topY, cfg.botY, pf);
            pushBox(railGeos, 0.055, 0.98, 0.055, cx, py + 0.50, pz);
          }
          // 顶底端 4 座花岗岩灯柱墩（夜间泛暖黄迎宾光）
          for (const [lz, ly] of [[0.35, cfg.topY], [totalLen - 0.35, cfg.botY]] as [number, number][]) {
            pushBox(graniteGeos, 0.52, 0.88, 0.52, cx, ly + 0.44, lz);
            pushBox(lightGeos, 0.34, 0.18, 0.34, cx, ly + 0.96, lz);
            pushBox(nosingGeos, 0.56, 0.08, 0.56, cx, ly + 1.09, lz);
          }
        }

        const gMesh = new THREE.Mesh(mergeGeometries(graniteGeos, false)!, stairGraniteMat);
        gMesh.castShadow = true;
        gMesh.receiveShadow = true;
        const nMesh = new THREE.Mesh(mergeGeometries(nosingGeos, false)!, stairNosingMat);
        nMesh.receiveShadow = true;
        const rMesh = new THREE.Mesh(mergeGeometries(railGeos, false)!, stairRailMat);
        rMesh.castShadow = true;
        const lMesh = new THREE.Mesh(mergeGeometries(lightGeos, false)!, stairWarmLightMat);
        sg.add(gMesh, nMesh, rMesh, lMesh);
        graniteGeos.forEach((g) => g.dispose());
        nosingGeos.forEach((g) => g.dispose());
        railGeos.forEach((g) => g.dispose());
        lightGeos.forEach((g) => g.dispose());

        // 连续平顺的隐形步行坡道 Trimesh 碰撞体（贴合上平台 → 第一跑 → 中平台 → 第二跑 → 下平台，人物/NPC 上下阶梯 100% 丝滑不绊脚！）
        const rampPts: [number, number][] = [
          [-0.2, cfg.topY + 0.02],
          [topPad, cfg.topY + 0.02],
          [midZ0, midY + 0.02],
          [f2Z0, midY + 0.02],
          [botZ0, cfg.botY + 0.02],
          [totalLen + 0.25, cfg.botY + 0.02],
        ];
        const rampPos: number[] = [];
        const rampIdx: number[] = [];
        for (let i = 0; i < rampPts.length; i++) {
          const [rz, ry] = rampPts[i];
          rampPos.push(-halfW, ry, rz, halfW, ry, rz);
          if (i < rampPts.length - 1) {
            const b = i * 2;
            rampIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
          }
        }
        const rampGeo = new THREE.BufferGeometry();
        rampGeo.setAttribute('position', new THREE.Float32BufferAttribute(rampPos, 3));
        rampGeo.setIndex(rampIdx);
        rampGeo.computeVertexNormals();
        const walkRamp = new THREE.Mesh(rampGeo, invisibleWalkMat);
        sg.add(walkRamp);
        sg.updateMatrixWorld(true);
        stageGroup.add(sg);
        trimeshColliders.push(walkRamp);

        // 两侧扶手防跌落侧碰撞体
        const sinY = Math.sin(yaw);
        const cosY = Math.cos(yaw);
        for (const side of [-1, 1]) {
          const lx = side * (halfW + 0.22);
          const lz = totalLen * 0.5;
          boxColliders.push({
            cx: cfg.topX + lx * cosY + lz * sinY,
            cy: midSpanY + 0.55,
            cz: cfg.topZ - lx * sinY + lz * cosY,
            hx: 0.24,
            hy: 0.72,
            hz: totalLen * 0.48,
            rotY: yaw,
          });
        }
      };

      // 1) 图书馆后路 → 东湖湖边路 主下湖花岗岩石阶 (1484074464 [36.8,-56.2] → 1484074493 [36.2,-70.6])
      buildLakesideStaircase({
        name: 'LibraryRearMainLakesideStairs',
        topX: 36.7,
        topZ: -57.6,
        topY: sampleGroundHeight(36.7, -56.4) + 0.05,
        botX: 36.2,
        botZ: -70.8,
        botY: sampleGroundHeight(36.2, -71.2) + 0.05,
        width: 4.5,
        stepsPerFlight: 11,
        midLandingLen: 2.1,
      });

      // 2) 图书馆后路东北角 → 东湖北木栈道桥 下湖石阶 (1484074464 [69.6,-50.6] → bridgeMidNorth [79.8,-54.4])
      buildLakesideStaircase({
        name: 'LibraryNEMidBridgeStairs',
        topX: 69.8,
        topZ: -50.7,
        topY: sampleGroundHeight(69.5, -50.6) + 0.04,
        botX: 79.8,
        botZ: -54.4,
        botY: sampleGroundHeight(80.2, -54.6) + 0.06,
        width: 4.0,
        stepsPerFlight: 10,
        midLandingLen: 1.8,
      });

      // 3) 4 条盘山小路陡坡段自动铺设自然花岗岩登山石阶 + 湖边路 3 处上山路口木质景灯指示墩（合并为单 DrawCall，0 性能开销！）
      const trailStepGeos: THREE.BufferGeometry[] = [];
      const trailPostGeos: THREE.BufferGeometry[] = [];
      const trailLampGeos: THREE.BufferGeometry[] = [];
      const mountainTrailIds = [
        'hill_trail_lake_south',
        'hill_trail_stepping_axis',
        'hill_trail_lake_north',
        'hill_trail_lib_rear',
      ];
      for (const tid of mountainTrailIds) {
        const rd = district.roads.find((r) => r.id === tid);
        if (!rd) continue;
        const pts = rd.points;
        for (let i = 0; i < pts.length - 1; i++) {
          const [x0, z0] = pts[i];
          const [x1, z1] = pts[i + 1];
          const segLen = Math.hypot(x1 - x0, z1 - z0);
          if (segLen < 1.0) continue;
          const dirX = (x1 - x0) / segLen;
          const dirZ = (z1 - z0) / segLen;
          const segYaw = Math.atan2(dirX, dirZ);
          const stepsCount = Math.floor(segLen / 0.92);
          for (let k = 0; k < stepsCount; k++) {
            const s = (k + 0.5) * (segLen / stepsCount);
            const sx = x0 + dirX * s;
            const sz = z0 + dirZ * s;
            const yPrev = sampleGroundHeight(sx - dirX * 0.45, sz - dirZ * 0.45);
            const yNext = sampleGroundHeight(sx + dirX * 0.45, sz + dirZ * 0.45);
            const localSlope = Math.abs(yNext - yPrev) / 0.90;
            if (localSlope < 0.13) continue; // 平缓草坪缓冲带保留光滑铺装，入山爬坡段自动出现登山石阶！
            const sy = sampleGroundHeight(sx, sz);
            const slab = new THREE.BoxGeometry(rd.width * 0.88, 0.16, 0.46);
            slab.rotateY(segYaw);
            slab.translate(sx, sy + 0.045, sz);
            trailStepGeos.push(slab.index ? slab.toNonIndexed() : slab);
          }
          // 沿山道外侧每段点缀 1 盏低矮暖光木质庭院引路灯
          if (i % 2 === 0) {
            const mx = (x0 + x1) * 0.5 - dirZ * (rd.width * 0.5 + 0.65);
            const mz = (z0 + z1) * 0.5 + dirX * (rd.width * 0.5 + 0.65);
            const my = sampleGroundHeight(mx, mz);
            const post = new THREE.BoxGeometry(0.18, 0.92, 0.18);
            post.translate(mx, my + 0.46, mz);
            trailPostGeos.push(post.index ? post.toNonIndexed() : post);
            const glow = new THREE.BoxGeometry(0.14, 0.18, 0.14);
            glow.translate(mx, my + 0.88, mz);
            trailLampGeos.push(glow.index ? glow.toNonIndexed() : glow);
          }
        }
      }
      if (trailStepGeos.length > 0) {
        const stepsMesh = new THREE.Mesh(mergeGeometries(trailStepGeos, false)!, stairNosingMat);
        stepsMesh.name = 'MountainTrailStoneSteps';
        stepsMesh.receiveShadow = true;
        stageGroup.add(stepsMesh);
        trailStepGeos.forEach((g) => g.dispose());
      }
      if (trailPostGeos.length > 0) {
        const postsMesh = new THREE.Mesh(mergeGeometries(trailPostGeos, false)!, bridgeWoodRailMat);
        postsMesh.name = 'MountainTrailBollardPosts';
        postsMesh.castShadow = true;
        stageGroup.add(postsMesh);
        trailPostGeos.forEach((g) => g.dispose());
      }
      if (trailLampGeos.length > 0) {
        const lampsMesh = new THREE.Mesh(mergeGeometries(trailLampGeos, false)!, stairWarmLightMat);
        lampsMesh.name = 'MountainTrailBollardLamps';
        stageGroup.add(lampsMesh);
        trailLampGeos.forEach((g) => g.dispose());
      }
    }

    // (d) 「学子林主峰」山顶圆形石材广场 + 江南六角飞檐观景亭「学子亭」（(-72, -112), Y≈+19.5m, 俯瞰东湖与图书馆全景 + 绝佳滑翔翼起飞台！）
    {
      const sx = -72.0, sz = -112.0;
      const sy = sampleGroundHeight(sx, sz);
      const plazaTopY = sy + 0.22;
      const plazaDisk = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 10.0, 0.85, 32), makeGraniteMat(16, 16));
      plazaDisk.position.set(sx, plazaTopY - 0.425, sz);
      plazaDisk.receiveShadow = true;
      stageGroup.add(plazaDisk);
      trimeshColliders.push(plazaDisk);

      // 环绕广场西/南/北侧的 5 张弧形花岗岩观景石凳（东侧敞开面向东湖，方便远眺与起跳滑翔！）
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.52;
        if (Math.cos(a) > 0.72) continue; // 东面留出宽阔观景/起飞口
        const bx = sx + Math.cos(a) * 7.4;
        const bz = sz + Math.sin(a) * 7.4;
        const b = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.46, 0.56), curbMat);
        b.position.set(bx, plazaTopY + 0.23, bz);
        b.rotation.y = -a + Math.PI * 0.5;
        b.receiveShadow = true;
        stageGroup.add(b);
      }

      // 江南古典六角飞檐「学子亭」（坐落于山顶广场偏西 (-74.6, -112.0)，朱红立柱 + 青灰重檐六角攒尖顶 + 暖光吊灯）
      const px = sx - 2.6, pz = sz;
      const pavGroup = new THREE.Group();
      pavGroup.name = 'XueziSummitPavilion';
      pavGroup.position.set(px, plazaTopY, pz);
      const pavRedMat = new THREE.MeshStandardMaterial({ color: 0x8b2323, roughness: 0.46, metalness: 0.08 });
      const pavTileMat = new THREE.MeshStandardMaterial({ color: 0x2d353e, roughness: 0.62, metalness: 0.16 });
      const pavGoldMat = new THREE.MeshStandardMaterial({ color: 0xd4a441, roughness: 0.28, metalness: 0.82 });
      const pavStoneMat = makeGraniteMat(4, 4);

      const baseOct = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.65, 0.34, 6), pavStoneMat);
      baseOct.position.y = 0.17;
      baseOct.receiveShadow = true;
      pavGroup.add(baseOct);
      trimeshColliders.push(baseOct);

      const colR = 2.85;
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const cx = Math.cos(ang) * colR;
        const cz = Math.sin(ang) * colR;
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.1, 10), pavRedMat);
        col.position.set(cx, 0.34 + 1.55, cz);
        col.castShadow = true;
        const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.26, 10), pavStoneMat);
        plinth.position.set(cx, 0.47, cz);
        pavGroup.add(col, plinth);
        // 立柱细柱碰撞体，人物可自由穿行凉亭内部休息观景
        boxColliders.push({ cx: px + cx, cy: plazaTopY + 1.8, cz: pz + cz, hx: 0.18, hy: 1.55, hz: 0.18, rotY: 0 });
      }
      // 重檐六角攒尖黛瓦亭顶 + 金色宝顶
      const lowerEave = new THREE.Mesh(new THREE.ConeGeometry(4.45, 1.35, 6), pavTileMat);
      lowerEave.position.y = 3.95;
      lowerEave.castShadow = true;
      const upperNeck = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.95, 0.55, 6), pavRedMat);
      upperNeck.position.y = 4.65;
      const upperEave = new THREE.Mesh(new THREE.ConeGeometry(2.85, 1.45, 6), pavTileMat);
      upperEave.position.y = 5.45;
      upperEave.castShadow = true;
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), pavGoldMat);
      finial.scale.set(0.75, 1.6, 0.75);
      finial.position.y = 6.32;
      const lanternMat = new THREE.MeshStandardMaterial({
        color: 0xffefc2,
        emissive: new THREE.Color(0xffb84d),
        emissiveIntensity: 1.1,
        roughness: 0.3,
      });
      nightMaterialEntries.push({ mat: lanternMat, day: 0.4, sunset: 1.6, night: 3.2 });
      const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.42, 8), lanternMat);
      lantern.position.y = 2.95;
      pavGroup.add(lowerEave, upperNeck, upperEave, finial, lantern);
      stageGroup.add(pavGroup);
    }

    // (d2) 半山腰东向木质观景平台 (-28, -98, Y≈+8.8m) 与 北峰「梅园观景台」(-90, -172, Y≈+16.2m)
    {
      // 半山腰观景露台（连接湖畔南登山小路，俯瞰东湖全景）
      const mx = -28.0, mz = -98.0;
      const my = sampleGroundHeight(mx, mz) + 0.16;
      const deck = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.5, 0.65, 24), bridgeWoodMat);
      deck.position.set(mx, my - 0.325, mz);
      deck.receiveShadow = true;
      stageGroup.add(deck);
      trimeshColliders.push(deck);
      // 东面防跌落木质护栏弧段与 2 张观景长椅
      for (let i = -3; i <= 3; i++) {
        const a = i * 0.32;
        const rx = mx + Math.cos(a) * 4.85;
        const rz = mz + Math.sin(a) * 4.85;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.96, 0.12), bridgeWoodRailMat);
        post.position.set(rx, my + 0.48, rz);
        stageGroup.add(post);
      }
      for (const side of [-1, 1]) {
        const bench = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.44, 0.50), bridgeWoodMat);
        bench.position.set(mx - 1.2, my + 0.22, mz + side * 2.6);
        bench.rotation.y = side * 0.25;
        stageGroup.add(bench);
      }

      // 北峰「梅园观景台」(-90, -172)
      const nx = -90.0, nz = -172.0;
      const ny = sampleGroundHeight(nx, nz) + 0.18;
      const northDisk = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 6.8, 0.72, 24), makeGraniteMat(12, 12));
      northDisk.position.set(nx, ny - 0.36, nz);
      northDisk.receiveShadow = true;
      stageGroup.add(northDisk);
      trimeshColliders.push(northDisk);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.45;
        const b = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.44, 0.52), curbMat);
        b.position.set(nx + Math.cos(a) * 4.9, ny + 0.22, nz + Math.sin(a) * 4.9);
        b.rotation.y = -a + Math.PI * 0.5;
        stageGroup.add(b);
      }
    }

    // (e) 「学子林」自然刻字景石地标（置于馆后车行道北侧路肩外沿 (-18.5, -61.8)，100% 不占车行道！）
    {
      const bx = -18.5, bz = -61.8;
      const by = sampleGroundHeight(bx, bz);
      const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(1.55, 1), stoneWallMat);
      boulder.scale.set(1.45, 1.05, 0.68);
      boulder.position.set(bx, by + 1.15, bz);
      boulder.rotation.y = 0.12;
      boulder.castShadow = true;
      boulder.receiveShadow = true;
      stageGroup.add(boulder);

      const sc = document.createElement('canvas');
      sc.width = 512; sc.height = 256;
      const sctx = sc.getContext('2d')!;
      sctx.clearRect(0, 0, 512, 256);
      sctx.fillStyle = '#a81c1c';
      sctx.font = 'bold 124px "STKaiti", "Kaiti SC", "Songti SC", serif';
      sctx.textAlign = 'center';
      sctx.textBaseline = 'middle';
      sctx.fillText('学 子 林', 256, 128);
      const stex = new THREE.CanvasTexture(sc);
      stex.colorSpace = THREE.SRGBColorSpace;
      const plate = new THREE.Mesh(
        new THREE.PlaneGeometry(2.4, 1.15),
        new THREE.MeshBasicMaterial({ map: stex, transparent: true, depthWrite: false })
      );
      plate.position.set(bx + 0.14, by + 1.28, bz + 1.10);
      plate.rotation.y = 0.12;
      stageGroup.add(plate);
      boxColliders.push({ cx: bx, cy: by + 1.15, cz: bz, hx: 1.8, hy: 1.2, hz: 0.9, rotY: 0.12 });
    }
  }

  // 3.3 路肩停车带（合并车位线）
  const parkMat = new THREE.MeshStandardMaterial({
    map: loadTiled('/assets/textures/asphalt_02/diff.jpg', 1.8, 5, true),
    color: new THREE.Color(0x5a5e63),
    roughness: 0.88,
    side: THREE.DoubleSide,
  });
  const parkingSurfGroup = new THREE.Group();
  const parkingLineGroup = new THREE.Group();
  stageGroup.add(parkingSurfGroup, parkingLineGroup);
  const addParkingBay = (cx: number, zMin: number, zMax: number, width: number) => {
    const ribbon = buildRoadRibbon([[cx, zMin], [cx, zMax]], width, 0.048, sampleGroundHeight, parkMat, 6.0);
    if (ribbon) parkingSurfGroup.add(ribbon);
    for (let z = zMin; z <= zMax + 0.1; z += 6.0) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(width - 0.5, 0.012, 0.14), roadLineMat);
      line.position.set(cx, sampleGroundHeight(cx, z) + 0.064, z);
      parkingLineGroup.add(line);
    }
  };
  addParkingBay(65.2, -24.0, 16.0, 5.6);
  addParkingBay(-67.2, -22.0, 8.0, 5.4);
  mergeStaticGroupByMaterial(parkingSurfGroup, { namePrefix: 'ParkingBaySurfMerged', collectMerged: trimeshColliders });
  mergeStaticGroupByMaterial(parkingLineGroup, { namePrefix: 'ParkingBayLinesMerged' });

  // 4. AAA 级无缝立体真湖系统：
  //    - 连续四层水密贴地驳岸环（水下石滩 → 潮湿青苔水线 → 微倾风化条石驳岸 → 花岗岩压顶石 → 9.2m 宽无缝贴地草坡裙边！）
  //      彻底消灭粗网格地形边缘坑洞、裂缝与湖内草皮穿水，且全 5 处水系仅合批为 5 次 DrawCall！
  //    - 双层世界坐标滚动画质法线贴图 + 实时天空流动白云倒影 + 岸边垂柳树冠暗影倒影 + 浅水阳光焦散 + 碎金波光 Shader！
  const lakeSeawallMat = registerTieredMat(new THREE.MeshStandardMaterial({
    map: loadTiled('/assets/textures/stone_tile_wall/diff.jpg', 1.0, 1.0, true),
    normalMap: loadTiled('/assets/textures/stone_tile_wall/nor.jpg', 1.0, 1.0, false),
    normalScale: new THREE.Vector2(0.85, 0.85),
    color: new THREE.Color(0x958e82),
    roughness: 0.88,
    metalness: 0.02,
  }));
  const lakeSubmergedMat = new THREE.MeshStandardMaterial({
    map: loadTiled('/assets/textures/stone_tile_wall/diff.jpg', 1.0, 1.0, true),
    color: new THREE.Color(0x3a463d),
    roughness: 0.94,
    metalness: 0.0,
  });
  const lakeWetLineMat = new THREE.MeshStandardMaterial({
    map: loadTiled('/assets/textures/stone_tile_wall/diff.jpg', 1.0, 1.0, true),
    color: new THREE.Color(0x2d3a31),
    roughness: 0.36,
    metalness: 0.08,
  });
  const lakeCopingMat = new THREE.MeshStandardMaterial({
    map: loadTiled('/spatial-assets/_shared/fine_granite_paver.png', 1.0, 1.0, true),
    color: new THREE.Color(0xc2bbb0),
    roughness: 0.78,
    metalness: 0.03,
  });
  // 与 TerrainTile 像素级同密度/同色相匹配的无缝草坡裙边材质（repeat=1,1，几何体直接赋予世界坐标 UV + 相同顶点色）
  const lakeBankGrassMat = registerTieredMat(new THREE.MeshStandardMaterial({
    map: loadTiled('/assets/textures/leafy_grass/diff.jpg', 1, 1, true),
    normalMap: loadTiled('/assets/textures/leafy_grass/nor.jpg', 1, 1, false),
    roughnessMap: loadTiled('/assets/textures/leafy_grass/rough.jpg', 1, 1, false),
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.45,
    vertexColors: true,
  }));

  const submergedGeos: THREE.BufferGeometry[] = [];
  const seawallGeos: THREE.BufferGeometry[] = [];
  const wetLineGeos: THREE.BufferGeometry[] = [];
  const copingGeos: THREE.BufferGeometry[] = [];
  const grassSkirtGeos: THREE.BufferGeometry[] = [];

  const closestPointOnPoly = (px: number, pz: number, poly: Point2D[]): [number, number] => {
    let bestD2 = Infinity;
    let bestX = poly[0][0];
    let bestZ = poly[0][1];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const abx = b[0] - a[0];
      const abz = b[1] - a[1];
      const len2 = abx * abx + abz * abz;
      let t = 0;
      if (len2 > 1e-8) t = Math.max(0, Math.min(1, ((px - a[0]) * abx + (pz - a[1]) * abz) / len2));
      const cx = a[0] + abx * t;
      const cz = a[1] + abz * t;
      const d2 = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestX = cx;
        bestZ = cz;
      }
    }
    return [bestX, bestZ];
  };

  /** 构建带真实岸距 aEdgeDist 与水深 aDepth 的高密度内部细分湖面网格（边缘精确收口于驳岸内侧，0 缝隙 0 穿草！） */
  const buildSubdividedLakeGeometry = (
    poly: Point2D[],
    lakeWaterY: number,
    cellSize = 2.4
  ): THREE.BufferGeometry | null => {
    if (poly.length < 3) return null;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of poly) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    minX -= cellSize * 0.5;
    maxX += cellSize * 0.5;
    minZ -= cellSize * 0.5;
    maxZ += cellSize * 0.5;
    const nx = Math.max(2, Math.ceil((maxX - minX) / cellSize));
    const nz = Math.max(2, Math.ceil((maxZ - minZ) / cellSize));
    const dx = (maxX - minX) / nx;
    const dz = (maxZ - minZ) / nz;

    const gridW = nx + 1;
    const gridH = nz + 1;
    const insideFlags = new Uint8Array(gridW * gridH);
    const vertMap = new Int32Array(gridW * gridH).fill(-1);
    for (let iz = 0; iz <= nz; iz++) {
      const z = minZ + iz * dz;
      for (let ix = 0; ix <= nx; ix++) {
        const x = minX + ix * dx;
        if (pointInPolygon(x, z, poly)) insideFlags[iz * gridW + ix] = 1;
      }
    }

    const positions: number[] = [];
    const edgeDists: number[] = [];
    const depths: number[] = [];
    const indices: number[] = [];

    const ensureVert = (ix: number, iz: number): number => {
      const key = iz * gridW + ix;
      if (vertMap[key] !== -1) return vertMap[key];
      let vx = minX + ix * dx;
      let vz = minZ + iz * dz;
      const isIn = insideFlags[key] === 1;
      let edgeDist = 0.0;
      let depth = 0.42;
      if (isIn) {
        edgeDist = distToPolygonEdges(vx, vz, poly);
        depth = Math.max(0.32, lakeWaterY - sampleGroundHeight(vx, vz));
      } else {
        const [cx, cz] = closestPointOnPoly(vx, vz, poly);
        const ox = vx - cx;
        const oz = vz - cz;
        const olen = Math.hypot(ox, oz) || 1;
        // 精确卡进石驳岸内侧 0.14m，完全密封水线缝隙且绝不溢到岸上！
        vx = cx + (ox / olen) * 0.14;
        vz = cz + (oz / olen) * 0.14;
        edgeDist = 0.0;
        depth = 0.34;
      }
      const idx = positions.length / 3;
      positions.push(vx, 0, vz);
      edgeDists.push(edgeDist);
      depths.push(depth);
      vertMap[key] = idx;
      return idx;
    };

    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const k00 = iz * gridW + ix;
        const k10 = k00 + 1;
        const k01 = k00 + gridW;
        const k11 = k01 + 1;
        const anyIn =
          insideFlags[k00] | insideFlags[k10] | insideFlags[k01] | insideFlags[k11];
        if (!anyIn) {
          const midX = minX + (ix + 0.5) * dx;
          const midZ = minZ + (iz + 0.5) * dz;
          if (!pointInPolygon(midX, midZ, poly)) continue;
        }
        const v00 = ensureVert(ix, iz);
        const v10 = ensureVert(ix + 1, iz);
        const v01 = ensureVert(ix, iz + 1);
        const v11 = ensureVert(ix + 1, iz + 1);
        // 严格朝 +Y 绕序
        indices.push(v00, v01, v10, v10, v01, v11);
      }
    }
    if (indices.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('aEdgeDist', new THREE.Float32BufferAttribute(edgeDists, 1));
    geo.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  /** 辅助：快速检测点是否贴近任意沥青主干道或人行步道（防止湖岸草坡裙边盖住路面） */
  const isNearRoadForSkirt = (x: number, z: number, pad = 0.4): boolean => {
    for (const r of activeRoadRefs) {
      const lim = r.width * 0.5 + pad;
      const pts = r.points;
      for (let k = 0; k < pts.length - 1; k++) {
        if (distToSegment(x, z, pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]) < lim) {
          return true;
        }
      }
    }
    for (const ew of extraWalkways) {
      const lim = ew.w * 0.5 + pad;
      for (let k = 0; k < ew.pts.length - 1; k++) {
        if (distToSegment(x, z, ew.pts[k][0], ew.pts[k][1], ew.pts[k + 1][0], ew.pts[k + 1][1]) < lim) {
          return true;
        }
      }
    }
    return false;
  };

  /** 均匀重采样闭合湖岸多边形，并统一绕序使外法线恒为 (tz, -tx) */
  const resampleLakePerimeter = (rawPoly: Point2D[], maxSeg = 3.2): Point2D[] => {
    const pts: Point2D[] = [];
    for (let i = 0; i < rawPoly.length; i++) {
      const a = rawPoly[i];
      const b = rawPoly[(i + 1) % rawPoly.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.35) continue;
      const steps = Math.max(1, Math.ceil(len / maxSeg));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    if (pts.length < 3) return pts;
    let area2 = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      area2 += a[0] * b[1] - b[0] * a[1];
    }
    if (area2 < 0) pts.reverse();
    return pts;
  };

  /** 由两条同长度闭合点环构建连续无接缝三角带（支持跳桥口、世界坐标草坪 UV 与顶点色） */
  const buildRingStripGeo = (
    ringA: [number, number, number][],
    ringB: [number, number, number][],
    arcLens: number[],
    skipSeg: Uint8Array,
    uvScaleU: number,
    uvV0: number,
    uvV1: number,
    useTerrainGrassUvAndColor = false,
    lakeWaterY = district.waterY
  ): THREE.BufferGeometry | null => {
    const n = ringA.length;
    const pos: number[] = [];
    const uvs: number[] = [];
    const cols: number[] = [];
    const uFactor = 105.0 / tileW;
    const vFactor = 92.5 / tileD;
    const baseMinX = terrainCenterX - tileW;
    const baseMaxZ = terrainCenterZ + tileD;

    const pushVert = (p: [number, number, number], u: number, v: number) => {
      pos.push(p[0], p[1], p[2]);
      if (useTerrainGrassUvAndColor) {
        uvs.push((p[0] - baseMinX) * uFactor, -(p[2] - baseMaxZ) * vFactor);
        const noise = 0.5 + 0.3 * Math.sin(p[0] * 0.048 + p[2] * 0.036) + 0.2 * Math.cos(p[0] * 0.095 - p[2] * 0.072);
        tmpColor.copy(cDeep).lerp(cLush, THREE.MathUtils.clamp(noise, 0, 1));
        if (p[1] < lakeWaterY + 0.68) {
          tmpColor.lerp(cWetBank, THREE.MathUtils.clamp((lakeWaterY + 0.68 - p[1]) / 0.85, 0, 0.38));
        }
        cols.push(tmpColor.r, tmpColor.g, tmpColor.b);
      } else {
        uvs.push(u, v);
      }
    };

    for (let i = 0; i < n; i++) {
      if (skipSeg[i]) continue;
      const j = (i + 1) % n;
      const a0 = ringA[i];
      const a1 = ringA[j];
      const b0 = ringB[i];
      const b1 = ringB[j];
      const u0 = arcLens[i] * uvScaleU;
      const u1 = (j === 0 ? arcLens[n] : arcLens[j]) * uvScaleU;
      // 严格统一朝上/朝内湖面绕序：(a0, a1, b0) & (a1, b1, b0)
      pushVert(a0, u0, uvV0);
      pushVert(a1, u1, uvV0);
      pushVert(b0, u0, uvV1);
      pushVert(a1, u1, uvV0);
      pushVert(b1, u1, uvV1);
      pushVert(b0, u0, uvV1);
    }
    if (pos.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    if (useTerrainGrassUvAndColor) {
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    }
    g.computeVertexNormals();
    return g;
  };

  for (const w of district.waters) {
    if (!NEAR_WATER_IDS.has(w.id)) continue;
    const pts = resampleLakePerimeter(w.footprint, 3.2);
    const n = pts.length;
    if (n < 4) continue;
    const lakeWaterY = district.getWaterYForLake(w.id);

    // 1) 逐顶点计算平滑外法线 + 弧长 + 桥口跳过标记 + 3 次圆周高斯平滑驳岸顶高
    const normals: [number, number][] = new Array(n);
    const arcLens: number[] = new Array(n + 1).fill(0);
    const skipBridge = new Uint8Array(n);
    const rawBankY: number[] = new Array(n);

    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const tx = next[0] - prev[0];
      const tz = next[1] - prev[1];
      const tlen = Math.hypot(tx, tz) || 1;
      normals[i] = [tz / tlen, -tx / tlen];
      arcLens[i + 1] = arcLens[i] + Math.hypot(next[0] - curr[0], next[1] - curr[1]);
      const midX = (curr[0] + next[0]) * 0.5;
      const midZ = (curr[1] + next[1]) * 0.5;
      if (district.sampleBridgeHeight(midX, midZ) !== null) {
        skipBridge[i] = 1;
      }
      const gOut = sampleGroundHeight(curr[0] + normals[i][0] * 3.4, curr[1] + normals[i][1] * 3.4);
      rawBankY[i] = Math.max(lakeWaterY + 0.54, Math.min(lakeWaterY + 1.85, gOut + 0.04));
    }
    // 3 轮圆周平滑，消除岸线锯齿跳变
    let bankY = rawBankY;
    for (let pass = 0; pass < 3; pass++) {
      const nextB = new Array(n);
      for (let i = 0; i < n; i++) {
        nextB[i] = bankY[(i - 1 + n) % n] * 0.25 + bankY[i] * 0.5 + bankY[(i + 1) % n] * 0.25;
      }
      bankY = nextB;
    }

    const noSkip = new Uint8Array(n);
    const makeRing = (
      offsetFn: (i: number) => number,
      yFn: (i: number, rx: number, rz: number) => number
    ): [number, number, number][] => {
      const out: [number, number, number][] = new Array(n);
      for (let i = 0; i < n; i++) {
        const d = offsetFn(i);
        const rx = pts[i][0] + normals[i][0] * d;
        const rz = pts[i][1] + normals[i][1] * d;
        out[i] = [rx, yFn(i, rx, rz), rz];
      }
      return out;
    };

    // 层 1: 水下自然石滩/碎石浅床（全程连续，包括桥底，透水可见真实水底坡岸！）
    const rSubDeep = makeRing(() => -2.6, () => lakeWaterY - 1.55);
    const rSubTop = makeRing(() => -0.16, () => lakeWaterY - 0.28);
    const subG = buildRingStripGeo(rSubDeep, rSubTop, arcLens, noSkip, 0.22, 0, 1.2);
    if (subG) submergedGeos.push(subG);

    // 层 2: 潮湿青苔水线石带（水面下 0.28m 至水面上 0.24m）
    const rWetBot = makeRing(() => -0.14, () => lakeWaterY - 0.28);
    const rWetTop = makeRing(() => 0.02, () => lakeWaterY + 0.24);
    const wetG = buildRingStripGeo(rWetBot, rWetTop, arcLens, skipBridge, 0.35, 0, 0.45);
    if (wetG) wetLineGeos.push(wetG);

    // 层 3: 微倾风化天然条石护坡壁（0.02m → 0.16m，连接潮湿水线与顶部压顶石）
    const rWallBot = makeRing(() => 0.02, () => lakeWaterY + 0.22);
    const rWallTop = makeRing(() => 0.16, (i) => bankY[i]);
    const wallG = buildRingStripGeo(rWallBot, rWallTop, arcLens, skipBridge, 0.36, 0, 0.72);
    if (wallG) seawallGeos.push(wallG);

    // 层 4: 连续无接缝花岗岩压顶石板（前檐微挑 -0.05m、顶宽 0.68m、后缘严密压扣草坡）
    const rCopFrontBot = makeRing(() => -0.05, (i) => bankY[i] - 0.02);
    const rCopFrontTop = makeRing(() => -0.05, (i) => bankY[i] + 0.10);
    const rCopBackTop = makeRing(() => 0.64, (i) => bankY[i] + 0.10);
    const rCopBackBot = makeRing(() => 0.66, (i) => bankY[i] - 0.04);
    for (const [ra, rb, vLen] of [
      [rCopFrontBot, rCopFrontTop, 0.12],
      [rCopFrontTop, rCopBackTop, 0.42],
      [rCopBackTop, rCopBackBot, 0.14],
    ] as [[number, number, number][], [number, number, number][], number][]) {
      const cg = buildRingStripGeo(ra, rb, arcLens, skipBridge, 0.42, 0, vLen);
      if (cg) copingGeos.push(cg);
    }

    // 层 5: 9.2m 宽 AAA 无缝贴地草坡驳岸裙边（完全覆盖 5.9m 视觉地形粗网格边缘，0 坑洞 0 接缝，且智能避让沥青路与他湖！）
    const skirtDists = [0.60, 1.9, 4.0, 6.6, 9.4];
    const skirtRings: [number, number, number][][] = [];
    for (let rIdx = 0; rIdx < skirtDists.length; rIdx++) {
      const targetD = skirtDists[rIdx];
      const frac = rIdx / (skirtDists.length - 1); // 0 at coping -> 1 at outer terrain
      const ring: [number, number, number][] = new Array(n);
      for (let i = 0; i < n; i++) {
        // 防穿透窄半岛或另一湖泊：按步收敛外伸距离
        let useD = targetD;
        if (rIdx > 0) {
          let rxTest = pts[i][0] + normals[i][0] * useD;
          let rzTest = pts[i][1] + normals[i][1] * useD;
          const hitsWater = (tx: number, tz: number) =>
            nearLakeBoxes.some(
              (lk) =>
                tx >= lk.minX - 0.4 &&
                tx <= lk.maxX + 0.4 &&
                tz >= lk.minZ - 0.4 &&
                tz <= lk.maxZ + 0.4 &&
                pointInPolygon(tx, tz, lk.poly)
            );
          while (useD > 0.7 && hitsWater(rxTest, rzTest)) {
            useD *= 0.62;
            rxTest = pts[i][0] + normals[i][0] * useD;
            rzTest = pts[i][1] + normals[i][1] * useD;
          }
        }
        const rx = pts[i][0] + normals[i][0] * useD;
        const rz = pts[i][1] + normals[i][1] * useD;
        const gH = sampleGroundHeight(rx, rz);
        let ry: number;
        if (rIdx === 0) {
          ry = bankY[i] + 0.025;
        } else if (rIdx === skirtDists.length - 1) {
          // 最外缘紧贴未受湖边下沉影响的平滑草坪地形下沿 2.5cm，完美无缝消隐！
          ry = gH - 0.025;
        } else {
          const smoothT = frac * frac * (3 - 2 * frac);
          const lift = (1 - smoothT) * 0.035;
          ry = bankY[i] * (1 - smoothT) + gH * smoothT + lift;
        }
        if (rIdx > 0 && isNearRoadForSkirt(rx, rz, 1.65)) {
          ry = Math.min(ry, gH - 0.015);
        }
        ring[i] = [rx, ry, rz];
      }
      skirtRings.push(ring);
    }
    for (let rIdx = 0; rIdx < skirtRings.length - 1; rIdx++) {
      const sg = buildRingStripGeo(
        skirtRings[rIdx],
        skirtRings[rIdx + 1],
        arcLens,
        skipBridge,
        1.0,
        0,
        1,
        true,
        lakeWaterY
      );
      if (sg) grassSkirtGeos.push(sg);
    }
    // 为本湖泊构建紧凑局部 Rapier 物理坡面碰撞体（按每 36 段切片，紧包围盒+精简 2 环坡面，彻底杜绝全图巨型 AABB 拖慢每帧物理射线！）
    const physRingA = rCopFrontTop;
    const physRingB = skirtRings[1];
    const physRingC = skirtRings[skirtRings.length - 1];
    const chunkSegs = 36;
    for (let s0 = 0; s0 < n; s0 += chunkSegs) {
      const s1 = Math.min(n, s0 + chunkSegs);
      const pPos: number[] = [];
      const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
        pPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      };
      for (let i = s0; i < s1; i++) {
        if (skipBridge[i]) continue;
        const j = (i + 1) % n;
        pushTri(physRingA[i], physRingA[j], physRingB[i]);
        pushTri(physRingA[j], physRingB[j], physRingB[i]);
        pushTri(physRingB[i], physRingB[j], physRingC[i]);
        pushTri(physRingB[j], physRingC[j], physRingC[i]);
      }
      if (pPos.length >= 9) {
        const pg = new THREE.BufferGeometry();
        pg.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
        const pm = new THREE.Mesh(pg);
        pm.name = `LakePhysChunk_${w.id}_${s0}`;
        trimeshColliders.push(pm);
      }
    }
  }

  if (submergedGeos.length > 0) {
    const subMesh = new THREE.Mesh(mergeGeometries(submergedGeos, false)!, lakeSubmergedMat);
    subMesh.name = 'LakeSubmergedShelf';
    subMesh.receiveShadow = true;
    stageGroup.add(subMesh);
    submergedGeos.forEach((g) => g.dispose());
  }
  if (seawallGeos.length > 0) {
    const wallMesh = new THREE.Mesh(mergeGeometries(seawallGeos, false)!, lakeSeawallMat);
    wallMesh.name = 'LakeSeawallMasonry';
    wallMesh.receiveShadow = true;
    wallMesh.castShadow = false;
    stageGroup.add(wallMesh);
    seawallGeos.forEach((g) => g.dispose());
  }
  if (wetLineGeos.length > 0) {
    const wetMesh = new THREE.Mesh(mergeGeometries(wetLineGeos, false)!, lakeWetLineMat);
    wetMesh.name = 'LakeWaterlineWetBand';
    wetMesh.receiveShadow = true;
    stageGroup.add(wetMesh);
    wetLineGeos.forEach((g) => g.dispose());
  }
  if (copingGeos.length > 0) {
    const copingMesh = new THREE.Mesh(mergeGeometries(copingGeos, false)!, lakeCopingMat);
    copingMesh.name = 'LakeSeawallCoping';
    copingMesh.receiveShadow = true;
    copingMesh.castShadow = false;
    stageGroup.add(copingMesh);
    copingGeos.forEach((g) => g.dispose());
  }
  if (grassSkirtGeos.length > 0) {
    const skirtMesh = new THREE.Mesh(mergeGeometries(grassSkirtGeos, false)!, lakeBankGrassMat);
    skirtMesh.name = 'LakeSeamlessGrassEmbankment';
    skirtMesh.receiveShadow = true;
    stageGroup.add(skirtMesh);
    grassSkirtGeos.forEach((g) => g.dispose());
  }

  // 实拍东湖驳岸标志性「黄石/太湖景石群」点缀于条石压顶外缘（1 次 InstancedMesh DrawCall）
  {
    const boulderMatrices: THREE.Matrix4[] = [];
    const boulderColors: THREE.Color[] = [];
    const bRand = seededRandom(88421);
    const bDummy = new THREE.Object3D();
    const bPal = [
      new THREE.Color(0xa69d8c),
      new THREE.Color(0x8e877a),
      new THREE.Color(0xb5a892),
      new THREE.Color(0x7d7a72),
    ];
    for (const w of district.waters) {
      if (!NEAR_WATER_IDS.has(w.id)) continue;
      const poly = w.footprint;
      const lakeWaterY = district.getWaterYForLake(w.id);
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (segLen < 2.2) continue;
        const count = Math.max(1, Math.floor(segLen / 11.5));
        for (let k = 0; k < count; k++) {
          if (bRand() > 0.52) continue;
          const t = (k + 0.25 + bRand() * 0.5) / count;
          const mx = a[0] + (b[0] - a[0]) * t;
          const mz = a[1] + (b[1] - a[1]) * t;
          if (district.sampleBridgeHeight(mx, mz) !== null) continue;
          let nx = -(b[1] - a[1]) / segLen;
          let nz = (b[0] - a[0]) / segLen;
          if (pointInPolygon(mx + nx * 0.45, mz + nz * 0.45, poly)) {
            nx = -nx;
            nz = -nz;
          }
          const bx = mx + nx * (0.95 + bRand() * 0.55);
          const bz = mz + nz * (0.95 + bRand() * 0.55);
          if (isNearRoadForSkirt(bx, bz, 0.8)) continue;
          const bankY = Math.max(lakeWaterY + 0.58, sampleGroundHeight(bx, bz));
          const sx = 0.62 + bRand() * 0.78;
          const sy = 0.26 + bRand() * 0.34;
          const sz = 0.52 + bRand() * 0.66;
          bDummy.position.set(bx, bankY + sy * 0.08, bz);
          bDummy.rotation.set((bRand() - 0.5) * 0.18, bRand() * Math.PI * 2, (bRand() - 0.5) * 0.18);
          bDummy.scale.set(sx, sy, sz);
          bDummy.updateMatrix();
          boulderMatrices.push(bDummy.matrix.clone());
          boulderColors.push(bPal[Math.floor(bRand() * bPal.length)]);
        }
      }
    }
    if (boulderMatrices.length > 0) {
      // 有机棱角黄石/太湖景石（非圆球蛋壳：底部自然压平埋土，表面带有真实天然岩石凹凸面！）
      const bGeo = new THREE.IcosahedronGeometry(0.76, 1);
      const bp = bGeo.attributes.position;
      for (let vi = 0; vi < bp.count; vi++) {
        let vx = bp.getX(vi), vy = bp.getY(vi), vz = bp.getZ(vi);
        const crag = 0.78 + 0.26 * Math.sin(vx * 5.2 + vz * 4.7) + 0.16 * Math.cos(vy * 6.4 - vx * 3.9);
        vx *= crag;
        vz *= crag;
        vy = vy < 0 ? vy * 0.45 : vy * (0.72 + 0.25 * Math.sin(vx * 4.1 - vz * 5.3));
        bp.setXYZ(vi, vx, vy, vz);
      }
      bGeo.computeVertexNormals();
      const bMat = new THREE.MeshStandardMaterial({
        map: lakeSeawallMat.map,
        normalMap: lakeSeawallMat.normalMap,
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughness: 0.92,
        metalness: 0.02,
      });
      const bInst = new THREE.InstancedMesh(bGeo, bMat, boulderMatrices.length);
      bInst.name = 'LakeShoreBoulders';
      bInst.castShadow = false;
      bInst.receiveShadow = true;
      for (let i = 0; i < boulderMatrices.length; i++) {
        bInst.setMatrixAt(i, boulderMatrices[i]);
        bInst.setColorAt(i, boulderColors[i]);
      }
      bInst.instanceMatrix.needsUpdate = true;
      if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
      bInst.computeBoundingSphere();
      stageGroup.add(bInst);
    }
  }

  const waterNormalMap = createWaterNormalTexture();
  const waterUniforms = {
    uTime: { value: 0 },
    uNormalMap: { value: waterNormalMap },
    uSunDir: { value: new THREE.Vector3(0.45, 0.65, 0.55).normalize() },
    uSunColor: { value: new THREE.Color(0xfff4d6) },
    uDeepColor: { value: new THREE.Color(0x0b1f1c) },
    uShallowColor: { value: new THREE.Color(0x254434) },
    uCanopyRefl: { value: new THREE.Color(0x1e3824) },
    uSkyTop: { value: new THREE.Color(0x3a82d6) },
    uSkyHorizon: { value: new THREE.Color(0xbddcf7) },
    uCloudColor: { value: new THREE.Color(0xf6f9ff) },
    uDaylight: { value: 1.0 },
    uSimpleMode: { value: 0.0 },
    uUltraMode: { value: 0.0 },
  };
  const waterMat = new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float aEdgeDist;
      attribute float aDepth;
      varying vec3 vWorldPos;
      varying float vEdgeDist;
      varying float vDepth;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vEdgeDist = aEdgeDist;
        vDepth = aDepth;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uNormalMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uCanopyRefl;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyHorizon;
      uniform vec3 uCloudColor;
      uniform float uDaylight;
      uniform float uSimpleMode;
      uniform float uUltraMode;
      varying vec3 vWorldPos;
      varying float vEdgeDist;
      varying float vDepth;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float cloudFbm(vec2 p) {
        float v = 0.0;
        v += 0.55 * vnoise(p);
        v += 0.30 * vnoise(p * 2.13 + vec2(1.7, 9.2));
        v += 0.15 * vnoise(p * 4.35 - vec2(4.1, 2.8));
        return v;
      }

      void main() {
        vec3 viewVec = cameraPosition - vWorldPos;
        float camDist = length(viewVec);
        vec3 V = viewVec / max(camDist, 0.0001);
        vec2 p = vWorldPos.xz;

        // 1) 多尺度双层/三层液态法线贴图滚动采样（真实江南校湖微风波纹，彻底消除平直塑料板质感！）
        vec2 uv1 = p * 0.042 + vec2(uTime * 0.016, uTime * 0.011);
        vec2 uv2 = p * 0.128 + vec2(-uTime * 0.024, uTime * 0.019);
        vec3 n1 = texture2D(uNormalMap, uv1).xyz * 2.0 - 1.0;
        vec3 n2 = uSimpleMode > 0.5 ? vec3(0.0, 0.0, 1.0) : (texture2D(uNormalMap, uv2).xyz * 2.0 - 1.0);
        vec2 nXY = n1.xy * 0.62 + n2.xy * 0.48;
        if (uUltraMode > 0.5 && camDist < 140.0) {
          vec2 uv3 = p * 0.31 + vec2(uTime * 0.030, -uTime * 0.022);
          vec3 n3 = texture2D(uNormalMap, uv3).xyz * 2.0 - 1.0;
          nXY += n3.xy * 0.24 * (1.0 - smoothstep(45.0, 140.0, camDist));
        }
        // 远距平滑衰减波纹振幅防锯齿闪烁，近中景保持生动微风波澜质感
        float distFade = mix(0.38, 1.0, 1.0 - smoothstep(28.0, 260.0, camDist));
        float rippleStr = (uUltraMode > 0.5 ? 0.225 : (uSimpleMode > 0.5 ? 0.130 : 0.180)) * distFade;
        vec3 N = normalize(vec3(nXY.x * rippleStr, 1.0, nXY.y * rippleStr));

        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        // 真实水体 Schlick 菲涅尔 (F0 = 0.024，保留江南深潭碧水本色不被泛白天色吞没)
        float fresnel = 0.024 + 0.976 * pow(1.0 - ndotv, 4.8);

        // 2) 实景蓝天 + 实时流动白云 + 岸边高低错落树冠暗影倒影！
        vec3 R = reflect(-V, N);
        float skyT = clamp(pow(max(R.y, 0.0), 0.65), 0.0, 1.0);
        vec3 skyRefl = mix(uSkyHorizon, uSkyTop, skyT);
        if (uDaylight > 0.18) {
          vec2 cloudP = R.xz / (max(R.y, 0.07) + 0.24) * 1.15 + vec2(uTime * 0.008, uTime * 0.003);
          float cl = smoothstep(0.45, 0.76, cloudFbm(cloudP));
          float clFade = smoothstep(0.03, 0.26, R.y) * (1.0 - smoothstep(0.75, 0.98, R.y));
          skyRefl = mix(skyRefl, uCloudColor, cl * clFade * 0.72 * uDaylight);
        }
        // 岸边树影与垂柳倒影带（近岸 18m 内深绿静谧，呈现真实江南校园湖碧波层次！）
        float crownWave = 0.72 + 0.28 * sin(p.x * 0.21 + p.y * 0.17) + 0.18 * cos(p.x * 0.43 - p.y * 0.31);
        float shoreProx = 1.0 - smoothstep(0.0, 18.0 * crownWave, vEdgeDist);
        float lowAngle = 1.0 - smoothstep(0.02, 0.42 * crownWave, R.y);
        float canopyMask = clamp(lowAngle * (0.44 + 0.56 * shoreProx) * 0.86, 0.0, 0.86);
        vec3 canopyTint = mix(uCanopyRefl * 0.68, uCanopyRefl * 1.25, vnoise(p * 0.095 + nXY * 1.1));
        vec3 envRefl = mix(skyRefl, canopyTint, canopyMask);

        // 3) Beer-Lambert 江南深湖真实光学吸收（透水浅岸橄榄翡翠 <-> 深湖沉郁碧玉）
        float depthAbsorb = 1.0 - exp(-max(0.18, vDepth) * 1.18);
        vec3 waterBody = mix(uShallowColor, uDeepColor, clamp(depthAbsorb + n1.x * 0.05, 0.0, 1.0));

        // 极高档：浅水区实时阳光水底焦散光网 (Underwater Sun Caustics)
        if (uUltraMode > 0.5 && uDaylight > 0.25 && camDist < 130.0) {
          vec2 cp = p * 0.82 + nXY * 0.65;
          float c1 = sin(cp.x * 1.85 + uTime * 1.25 + sin(cp.y * 1.55 - uTime * 0.88));
          float c2 = cos(cp.y * 2.05 - uTime * 1.08 + cos(cp.x * 1.75 + uTime * 1.02));
          float caustic = pow(clamp(1.0 - abs(c1 + c2) * 0.58, 0.0, 1.0), 4.0);
          float shallowMask = (1.0 - smoothstep(0.35, 2.4, vDepth)) * smoothstep(0.0, 0.42, vEdgeDist);
          waterBody += vec3(0.46, 0.78, 0.62) * caustic * shallowMask * uDaylight * 0.88;
        }

        // 驳岸墙根自然环境光遮蔽暗影（彻底消灭水面浮贴地面感！）
        float shoreAO = mix(0.42, 1.0, smoothstep(0.0, 3.0, vEdgeDist));
        waterBody *= shoreAO;

        float reflWeight = uSimpleMode > 0.5
          ? clamp(fresnel * 0.52 + 0.06, 0.06, 0.56)
          : clamp(fresnel * (uUltraMode > 0.5 ? 0.80 : 0.74) + 0.07, 0.07, 0.80);
        vec3 col = mix(waterBody, envRefl, reflWeight);

        // 紧贴石壁 0.34m 内的柔和破碎水波光泽（非硬边白线）
        float lapNoise = vnoise(p * 1.8 + vec2(uTime * 0.45, -uTime * 0.32));
        float meniscus = (1.0 - smoothstep(0.0, 0.36, vEdgeDist)) * smoothstep(0.35, 0.82, lapNoise) * 0.26 * max(0.25, uDaylight);
        col = mix(col, vec3(0.84, 0.92, 0.89), meniscus);

        // 4) 太阳粼粼碎金波光高光（沿法线微面闪烁出真实日光波光带！）
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);
        float ndoth = max(dot(N, H), 0.0);
        float specSharp = pow(ndoth, uUltraMode > 0.5 ? 420.0 : 280.0) * (uUltraMode > 0.5 ? 3.2 : (uSimpleMode > 0.5 ? 1.1 : 2.0));
        float specMid = pow(ndoth, 56.0) * (uUltraMode > 0.5 ? 0.34 : 0.18);
        col += uSunColor * (specSharp + specMid) * max(0.18, uDaylight) * shoreAO;

        // 远景大气轻融合（与主场景线性雾 460..1200m 同步，不发白！）
        float fogK = clamp(smoothstep(260.0, 880.0, camDist) * 0.46, 0.0, 0.46);
        col = mix(col, uSkyHorizon, fogK);

        // 浅岸微透可见水下石滩 <-> 中央深水与平视镜面凝实饱满
        float baseAlpha = mix(uUltraMode > 0.5 ? 0.56 : 0.64, 0.95, depthAbsorb);
        float finalAlpha = clamp(mix(baseAlpha, 0.97, fresnel * 0.88), 0.54, 0.97);

        gl_FragColor = vec4(col, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const updateWater = (dt: number, sunDir: THREE.Vector3, daylight: number, mode: 'day' | 'sunset' | 'night'): void => {
    waterUniforms.uTime.value += Math.min(dt, 0.06);
    waterUniforms.uSunDir.value.copy(sunDir).normalize();
    waterUniforms.uDaylight.value = daylight;
    waterUniforms.uSimpleMode.value = stageQuality === 'low' ? 1.0 : 0.0;
    waterUniforms.uUltraMode.value = stageQuality === 'ultra' ? 1.0 : 0.0;
    if (mode === 'night') {
      waterUniforms.uSunColor.value.setHex(0xb8d4ff);
      waterUniforms.uDeepColor.value.setHex(0x06121c);
      waterUniforms.uShallowColor.value.setHex(0x0e202c);
      waterUniforms.uCanopyRefl.value.setHex(0x091318);
      waterUniforms.uSkyTop.value.setHex(0x0d1d3a);
      waterUniforms.uSkyHorizon.value.setHex(0x1f3352);
      waterUniforms.uCloudColor.value.setHex(0x3a4d6b);
    } else if (mode === 'sunset') {
      waterUniforms.uSunColor.value.setHex(0xffbe6b);
      waterUniforms.uDeepColor.value.setHex(0x0f2024);
      waterUniforms.uShallowColor.value.setHex(0x2a4239);
      waterUniforms.uCanopyRefl.value.setHex(0x1f2b1f);
      waterUniforms.uSkyTop.value.setHex(0x5b6ca2);
      waterUniforms.uSkyHorizon.value.setHex(0xffb485);
      waterUniforms.uCloudColor.value.setHex(0xffd7b5);
    } else {
      waterUniforms.uSunColor.value.setHex(0xfff4d6);
      waterUniforms.uDeepColor.value.setHex(0x091d17);
      waterUniforms.uShallowColor.value.setHex(0x1f3f2e);
      waterUniforms.uCanopyRefl.value.setHex(0x18311d);
      waterUniforms.uSkyTop.value.setHex(0x3a82d6);
      waterUniforms.uSkyHorizon.value.setHex(0xbddcf7);
      waterUniforms.uCloudColor.value.setHex(0xf6f9ff);
    }
  };

  let primaryWaterMesh: THREE.Mesh | null = null;
  for (const w of district.waters) {
    if (!NEAR_WATER_IDS.has(w.id)) continue;
    const lakeWaterY = district.getWaterYForLake(w.id);
    const geo = buildSubdividedLakeGeometry(w.footprint, lakeWaterY, 2.4);
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, waterMat);
    mesh.name = `RealWater_${w.id}`;
    mesh.position.y = lakeWaterY;
    mesh.renderOrder = 2;
    stageGroup.add(mesh);
    if (w.id === '327916197') primaryWaterMesh = mesh;
  }
  if (!primaryWaterMesh) {
    primaryWaterMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), waterMat);
    primaryWaterMesh.position.y = district.waterY;
    stageGroup.add(primaryWaterMesh);
  }

  // 5. 全面精修其余全部校园建筑（按校区片区真实建筑风貌分类：C区红砖阳台公寓 / 东区现代工科铝板条窗 / 西区陶砖理化楼 / 科研玻璃幕墙楼 + 立体挑檐腰线/转角壁柱/入口雨棚玻璃门厅/阶梯屋顶机房/屋顶光伏矩阵，全合批零帧损！）
  const microGrainNormal = getMicroGrainNormalMap();
  const archTexLoader = new THREE.TextureLoader();
  const archStuccoNor = archTexLoader.load('/assets/textures/arch/stucco_nor.jpg');
  archStuccoNor.wrapS = archStuccoNor.wrapT = THREE.RepeatWrapping;
  archStuccoNor.repeat.set(0.18, 0.18);
  const archGraniteDiff = archTexLoader.load('/assets/textures/arch/granite_diff.jpg');
  archGraniteDiff.wrapS = archGraniteDiff.wrapT = THREE.RepeatWrapping;
  archGraniteDiff.repeat.set(0.16, 0.25);
  archGraniteDiff.colorSpace = THREE.SRGBColorSpace;
  const archGraniteNor = archTexLoader.load('/assets/textures/arch/granite_nor.jpg');
  archGraniteNor.wrapS = archGraniteNor.wrapT = THREE.RepeatWrapping;
  archGraniteNor.repeat.set(0.16, 0.25);
  const plinthShadowMat = new THREE.MeshStandardMaterial({
    map: archGraniteDiff,
    normalMap: archGraniteNor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    color: new THREE.Color(0xb8bec6),
    roughness: 0.78,
    metalness: 0.08,
  });
  const copingTrimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x4b5563),
    roughness: 0.46,
    metalness: 0.46,
  });
  const archSlabMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xeae4d8),
    roughness: 0.74,
    metalness: 0.06,
  });
  const archPilasterMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xd7d0c4),
    roughness: 0.72,
    metalness: 0.10,
  });
  const archCanopyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x334155),
    roughness: 0.34,
    metalness: 0.62,
  });
  const archEntryGlassMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x4a7ea3),
    emissive: new THREE.Color(0xffdfa0),
    emissiveIntensity: 0.32,
    roughness: 0.12,
    metalness: 0.45,
  });
  const archSolarMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x162c4e),
    roughness: 0.18,
    metalness: 0.68,
  });
  nightMaterialEntries.push({ mat: archEntryGlassMat, day: 0.18, sunset: 0.72, night: 1.45 });

  const makeZoneFacadeMat = (style: 'c_dorm' | 'east_eng' | 'west_chem' | 'tech_lab', seed: number, rough: number, metal: number) => {
    const tex = createZoneArchFacadeTexture(style);
    tex.repeat.set(0.082, 0.082);
    tex.anisotropy = maxAniso;
    const emMap = createSkylineWindowEmissiveMap(4, 4, seed);
    emMap.repeat.set(0.082, 0.082);
    const mat = registerTieredMat(new THREE.MeshStandardMaterial({
      map: tex,
      normalMap: archStuccoNor,
      normalScale: new THREE.Vector2(0.32, 0.32),
      emissive: new THREE.Color(style === 'c_dorm' ? 0xffd28a : 0xffe4b0),
      emissiveMap: emMap,
      emissiveIntensity: 0,
      roughness: rough,
      metalness: metal,
    }));
    return mat;
  };
  const zoneFacadeMats = {
    c_dorm: makeZoneFacadeMat('c_dorm', 3101, 0.72, 0.08),
    east_eng: makeZoneFacadeMat('east_eng', 4219, 0.48, 0.28),
    west_chem: makeZoneFacadeMat('west_chem', 5333, 0.64, 0.14),
    tech_lab: makeZoneFacadeMat('tech_lab', 6447, 0.42, 0.32),
  };

  const classifySkylineStyle = (bld: { id: string; name: string; center: Point2D }): 'c_dorm' | 'east_eng' | 'west_chem' | 'tech_lab' => {
    const nm = bld.name || '';
    if (bld.id.startsWith('550983') || nm.includes('C区')) return 'c_dorm';
    if (nm.includes('物理') || nm.includes('科技园')) return 'tech_lab';
    if (
      nm.includes('能源') ||
      nm.includes('汽车') ||
      nm.includes('流体') ||
      bld.id.startsWith('797344') ||
      bld.center[0] > 340
    ) {
      return 'east_eng';
    }
    if (nm.includes('化工') || nm.includes('化学') || nm.includes('研究生') || bld.center[0] < -140) {
      return 'west_chem';
    }
    return 'tech_lab';
  };

  const roofMat = registerTieredMat(new THREE.MeshStandardMaterial({
    color: 0x7b828a,
    normalMap: microGrainNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughness: 0.88,
  }));
  const mechMat = new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.56, metalness: 0.34 });

  const sanshanTex = createSanshanFacadeTexture();
  sanshanTex.repeat.set(0.065, 0.075);
  sanshanTex.anisotropy = maxAniso;
  const sanshanEmMap = createSkylineWindowEmissiveMap(8, 5, 6311);
  sanshanEmMap.repeat.set(0.065, 0.075);
  const sanshanWallMat = registerTieredMat(new THREE.MeshStandardMaterial({
    map: sanshanTex,
    normalMap: microGrainNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    emissive: new THREE.Color(0xffd78c),
    emissiveMap: sanshanEmMap,
    emissiveIntensity: 0,
    roughness: 0.76,
    metalness: 0.08,
  }));
  const plaqueMatFrame = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.68 });
  const taggedCollegeNames = new Set<string>();

  const skylineGroup = new THREE.Group();
  skylineGroup.name = 'RealCampusSkyline';
  const skylineMergeExclude = new Set<THREE.Object3D>();
  const plinthParts: THREE.BufferGeometry[] = [];
  const copingParts: THREE.BufferGeometry[] = [];
  const slabBandParts: THREE.BufferGeometry[] = [];
  const pilasterParts: THREE.BufferGeometry[] = [];
  const canopyParts: THREE.BufferGeometry[] = [];
  const entryGlassParts: THREE.BufferGeometry[] = [];
  const roofCrownParts: THREE.BufferGeometry[] = [];
  const solarPanelParts: THREE.BufferGeometry[] = [];

  const pushArchPart = (
    list: THREE.BufferGeometry[],
    g: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    ry = 0,
    rx = 0
  ) => {
    if (rx !== 0) g.rotateX(rx);
    if (ry !== 0) g.rotateY(ry);
    g.translate(x, y, z);
    const ng = g.index ? g.toNonIndexed() : g;
    if (g.index) g.dispose();
    if (!ng.getAttribute('normal')) ng.computeVertexNormals();
    if (ng.getAttribute('uv')) ng.deleteAttribute('uv');
    list.push(ng);
  };

  // 用于入口雨棚外挑避开道路检查的轻量机动车道表
  const canopyVehRoads = district.roads.filter((r) => r.kind !== 'footway');
  const isPointTooCloseToVehRoad = (px: number, pz: number, extraPad = 1.8): boolean => {
    for (const r of canopyVehRoads) {
      const lim = r.width * 0.5 + extraPad;
      for (let k = 0; k < r.points.length - 1; k++) {
        if (distToSegment(px, pz, r.points[k][0], r.points[k][1], r.points[k + 1][0], r.points[k + 1][1]) < lim) {
          return true;
        }
      }
    }
    return false;
  };

  for (let idx = 0; idx < district.buildings.length; idx++) {
    const bld = district.buildings[idx];
    if (DETAILED_BUILDING_IDS.has(bld.id)) continue;
    const dist = Math.hypot(bld.center[0], bld.center[1]);
    if (dist > 740) continue;

    const shape = shapeFromWorldPolygon(bld.footprint);
    if (!shape) continue;

    const baseGroundY = sampleGroundHeight(bld.center[0], bld.center[1]);
    // 遍历建筑基底全部角点取最低标高，彻底根治山坡/远景天际线建筑下坡角悬空！
    let minCornerY = baseGroundY;
    for (const [fx, fz] of bld.footprint) {
      const fh = sampleGroundHeight(fx, fz);
      if (fh < minCornerY) minCornerY = fh;
    }
    const foundationY = Math.min(baseGroundY, minCornerY) - 4.2;
    const embedDepth = Math.max(3.2, baseGroundY - foundationY);
    const isSanshan = bld.id === '327916194';
    const bldH = Math.max(8, bld.height);
    const totalH = bldH + embedDepth;
    const zoneStyle = classifySkylineStyle(bld);

    const geo = new THREE.ExtrudeGeometry(shape, { depth: totalH, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const wallMat = isSanshan ? sanshanWallMat : zoneFacadeMats[zoneStyle];
    const mesh = new THREE.Mesh(geo, [roofMat, wallMat]);
    mesh.position.y = baseGroundY - embedDepth;
    mesh.castShadow = dist < 280 || isSanshan;
    mesh.receiveShadow = true;
    mesh.name = `RealBld_${bld.id}_${bld.name || 'annex'}`;
    skylineGroup.add(mesh);

    // (a) 屋顶女儿墙压顶与深嵌石材勒脚（合批零帧损）
    const roofY = baseGroundY + bldH;
    const gCoping = new THREE.ExtrudeGeometry(shape, { depth: 0.72, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.30, bevelSegments: 1 });
    gCoping.rotateX(-Math.PI / 2);
    gCoping.translate(0, roofY - 0.12, 0);
    copingParts.push(gCoping.index ? gCoping.toNonIndexed() : gCoping);

    if (dist < 620) {
      // 勒脚同步向下深嵌 embedDepth(2.8m)，彻底避免坡地长条建筑下坡端出现黑色勒脚浮在首层窗上的断层
      const gPlinth = new THREE.ExtrudeGeometry(shape, { depth: 2.0 + embedDepth, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.24, bevelSegments: 1 });
      gPlinth.rotateX(-Math.PI / 2);
      gPlinth.translate(0, baseGroundY - embedDepth, 0);
      plinthParts.push(gPlinth.index ? gPlinth.toNonIndexed() : gPlinth);

      // (b) 3D 外挑水平建筑腰线挑板（首层裙房线 + 中腰檐线 + 屋顶挑檐，告别纯平贴纸纸盒！）
      const beltHeights = bldH >= 15 ? [3.7, bldH * 0.54, bldH - 0.65] : [3.6, bldH - 0.65];
      for (const bh of beltHeights) {
        const gBand = new THREE.ExtrudeGeometry(shape, { depth: 0.34, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.32, bevelSegments: 1 });
        gBand.rotateX(-Math.PI / 2);
        gBand.translate(0, baseGroundY + bh, 0);
        const ng = gBand.index ? gBand.toNonIndexed() : gBand;
        if (gBand.index) gBand.dispose();
        if (ng.getAttribute('uv')) ng.deleteAttribute('uv');
        slabBandParts.push(ng);
      }
    }

    // (c) 3D 建筑转角立柱 + 立面竖向壁柱 + 主立面入口悬挑雨棚、玻璃门厅与花岗岩台阶！
    const rawFp = bld.footprint;
    const fp =
      rawFp.length > 3 &&
      Math.hypot(rawFp[0][0] - rawFp[rawFp.length - 1][0], rawFp[0][1] - rawFp[rawFp.length - 1][1]) < 0.05
        ? rawFp.slice(0, -1)
        : rawFp;

    if (dist < 600 && fp.length >= 3) {
      const colH = bldH + embedDepth;
      const colMidY = foundationY + colH * 0.5;
      let longestEdgeIdx = -1;
      let longestEdgeLen = 0;

      for (let e = 0; e < fp.length; e++) {
        const [x0, z0] = fp[e];
        const [x1, z1] = fp[(e + 1) % fp.length];
        const edx = x1 - x0;
        const edz = z1 - z0;
        const eLen = Math.hypot(edx, edz);
        if (eLen < 0.4) continue;
        const edgeYaw = Math.atan2(edx, edz);

        // 转角立柱（棱角立体分明）
        pushArchPart(pilasterParts, new THREE.BoxGeometry(0.56, colH, 0.56), x0, colMidY, z0, edgeYaw);
        // 沿长墙每隔 ~9m 增设立面竖向壁柱，形成真实凹窗纵深阴影！
        if (eLen >= 13.0) {
          const bayCount = Math.min(8, Math.max(2, Math.round(eLen / 9.5)));
          for (let b = 1; b < bayCount; b++) {
            const t = b / bayCount;
            pushArchPart(
              pilasterParts,
              new THREE.BoxGeometry(0.42, colH, 0.42),
              x0 + edx * t,
              colMidY,
              z0 + edz * t,
              edgeYaw
            );
          }
        }
        if (eLen > longestEdgeLen) {
          longestEdgeLen = eLen;
          longestEdgeIdx = e;
        }
      }

      // 为主要建筑主立面打造 3D 入口悬挑玻璃雨棚 + 双立柱 + 暖光玻璃门厅 + 两级入口台阶
      if (longestEdgeIdx >= 0 && longestEdgeLen >= 16.0 && bldH >= 10.0 && !isSanshan) {
        const [x0, z0] = fp[longestEdgeIdx];
        const [x1, z1] = fp[(longestEdgeIdx + 1) % fp.length];
        const edx = x1 - x0;
        const edz = z1 - z0;
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        let nx = -edz / longestEdgeLen;
        let nz = edx / longestEdgeLen;
        // 确保法向严格朝建筑外部凸出
        if (nx * (mx - bld.center[0]) + nz * (mz - bld.center[1]) < 0) {
          nx = -nx;
          nz = -nz;
        }
        const canopyCheckX = mx + nx * 3.4;
        const canopyCheckZ = mz + nz * 3.4;
        if (!isPointTooCloseToVehRoad(canopyCheckX, canopyCheckZ, 1.5)) {
          const outYaw = Math.atan2(nx, nz);
          const cw = Math.min(10.8, longestEdgeLen * 0.36);
          const groundEntryY = sampleGroundHeight(mx + nx * 1.4, mz + nz * 1.4);
          // 悬挑深灰铝板雨棚 + 顶沿细白边
          pushArchPart(
            canopyParts,
            new THREE.BoxGeometry(cw, 0.34, 3.1),
            mx + nx * 1.45,
            groundEntryY + 3.95,
            mz + nz * 1.45,
            outYaw
          );
          // 左右双立柱
          for (const side of [-1, 1]) {
            const tx = -nz * side * (cw * 0.42);
            const tz = nx * side * (cw * 0.42);
            pushArchPart(
              pilasterParts,
              new THREE.BoxGeometry(0.42, 4.1, 0.42),
              mx + nx * 2.55 + tx,
              groundEntryY + 1.95,
              mz + nz * 2.55 + tz,
              outYaw
            );
          }
          // 暖光玻璃门厅 + 两级花岗岩迎宾踏步
          pushArchPart(
            entryGlassParts,
            new THREE.BoxGeometry(cw * 0.78, 3.65, 0.52),
            mx + nx * 0.24,
            groundEntryY + 1.85,
            mz + nz * 0.24,
            outYaw
          );
          pushArchPart(
            slabBandParts,
            new THREE.BoxGeometry(cw * 0.92, 0.44, 2.35),
            mx + nx * 1.15,
            groundEntryY + 0.14,
            mz + nz * 1.15,
            outYaw
          );
        }
      }
    }

    // (d) 阶梯式建筑屋顶电梯机房/女儿墙构筑物 + 工科/科研楼屋顶单晶硅光伏方阵（取代简陋单灰盒！）
    const pW = isSanshan ? 22.0 : Math.min(13.5, Math.max(7.5, bldH * 0.62));
    const pD = isSanshan ? 9.0 : Math.min(8.5, Math.max(5.2, bldH * 0.38));
    pushArchPart(roofCrownParts, new THREE.BoxGeometry(pW, 2.5, pD), bld.center[0], roofY + 1.25, bld.center[1]);
    pushArchPart(slabBandParts, new THREE.BoxGeometry(pW + 0.6, 0.28, pD + 0.6), bld.center[0], roofY + 2.58, bld.center[1]);
    pushArchPart(canopyParts, new THREE.BoxGeometry(pW * 0.68, 0.95, pD * 0.68), bld.center[0], roofY + 3.15, bld.center[1]);

    if (!isSanshan && (zoneStyle === 'east_eng' || zoneStyle === 'tech_lab' || zoneStyle === 'west_chem') && dist < 590) {
      for (let sRow = -1; sRow <= 1; sRow += 2) {
        pushArchPart(
          solarPanelParts,
          new THREE.BoxGeometry(pW * 0.75, 0.08, 2.3),
          bld.center[0] + sRow * (pW * 0.12),
          roofY + 0.72,
          bld.center[1] + sRow * (pD * 0.72),
          0,
          0.32
        );
      }
    }

    if (isSanshan) {
      const signFace = new THREE.MeshStandardMaterial({
        map: createCollegePlaqueTexture('三 山 楼', true),
        emissive: new THREE.Color(0x6b1410),
        emissiveIntensity: 0.45,
        roughness: 0.35,
      });
      const bigSign = new THREE.Mesh(new THREE.BoxGeometry(19.5, 4.8, 0.55), [
        plaqueMatFrame, plaqueMatFrame, plaqueMatFrame, plaqueMatFrame, signFace, signFace,
      ]);
      bigSign.position.set(392.5, roofY + 3.2, 214.0);
      bigSign.rotation.y = -Math.PI * 0.5;
      skylineGroup.add(bigSign);
      skylineMergeExclude.add(bigSign);
      // 三山楼西侧教学广场 (42m × 24m)
      const sanshanWestPlaza = buildTerrainPlaza(374, 214, 42, 24, 0.06, sampleGroundHeight, makeGraniteMat(42, 24));
      skylineGroup.add(sanshanWestPlaza);
      skylineMergeExclude.add(sanshanWestPlaza);
      trimeshColliders.push(sanshanWestPlaza);
    } else if (bld.name && !taggedCollegeNames.has(bld.name)) {
      taggedCollegeNames.add(bld.name);
      const shortName = bld.name.replace(/^青春校园/, '');
      const pFace = new THREE.MeshStandardMaterial({
        map: createCollegePlaqueTexture(shortName, false),
        emissive: new THREE.Color(0x102a43),
        emissiveIntensity: 0.35,
        roughness: 0.38,
        side: THREE.DoubleSide,
      });
      // 紧贴屋顶女儿墙/机房顶沿安装的清晰学院铭牌（不悬空）
      const plaque = new THREE.Mesh(new THREE.PlaneGeometry(12.8, 3.0), pFace);
      plaque.position.set(bld.center[0], roofY + 2.65, bld.center[1]);
      plaque.rotation.y = Math.atan2(-bld.center[0], -bld.center[1]);
      skylineGroup.add(plaque);
      skylineMergeExclude.add(plaque);
    }

    if (dist <= 620 && fp.length >= 3) {
      // 精确多边形外墙 + 封顶屋面 Trimesh 碰撞（每面外墙仅 2 个三角形，彻底根治斜向/L形东区建筑用 rotY=0 巨型 AABB 在道路上制造 15~30m 隐形空气墙的致命 Bug，同时支持滑翔翼稳落任意楼顶！）
      const wallPos: number[] = [];
      const wallIdx: number[] = [];
      const yBot = baseGroundY - 2.0;
      const yTop = baseGroundY + bldH;
      let vOff = 0;
      for (let e = 0; e < fp.length; e++) {
        const [x0, z0] = fp[e];
        const [x1, z1] = fp[(e + 1) % fp.length];
        if (Math.hypot(x1 - x0, z1 - z0) < 0.25) continue;
        wallPos.push(x0, yBot, z0, x1, yBot, z1, x1, yTop, z1, x0, yTop, z0);
        wallIdx.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3);
        vOff += 4;
      }
      if (fp.length >= 3) {
        const contour = fp.map(([x, z]) => new THREE.Vector2(x, z));
        const roofTris = THREE.ShapeUtils.triangulateShape(contour, []);
        if (roofTris.length > 0) {
          const roofBase = vOff;
          for (const [x, z] of fp) {
            wallPos.push(x, yTop, z);
            vOff++;
          }
          for (const [ia, ib, ic] of roofTris) {
            wallIdx.push(roofBase + ia, roofBase + ic, roofBase + ib);
          }
        }
      }
      if (wallIdx.length > 0) {
        const wGeo = new THREE.BufferGeometry();
        wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
        wGeo.setIndex(wallIdx);
        wGeo.computeVertexNormals();
        const wallColliderMesh = new THREE.Mesh(wGeo, invisibleWalkMat);
        wallColliderMesh.name = `BldWallCol_${bld.id}`;
        trimeshColliders.push(wallColliderMesh);
      }
    }
  }
  // 将 40+ 栋周边学院楼墙面与屋顶按 420m 空间网格合批（低 DrawCall！）
  mergeStaticGroupByMaterial(skylineGroup, {
    exclude: skylineMergeExclude,
    spatialCellSize: 420,
    namePrefix: 'SkylineBatch',
  });
  // 为近景外围教学楼批量增加屋顶空调外机机组矩阵（1 DrawCall InstancedMesh）
  {
    const hvacMats: THREE.Matrix4[] = [];
    const hDummy = new THREE.Object3D();
    for (const bld of district.buildings) {
      if (DETAILED_BUILDING_IDS.has(bld.id)) continue;
      const dist = Math.hypot(bld.center[0], bld.center[1]);
      if (dist > 480) continue;
      const roofY = sampleGroundHeight(bld.center[0], bld.center[1]) + Math.max(8, bld.height);
      const isSanshan = bld.id === '327916194';
      const baseX = bld.center[0] + (isSanshan ? 16 : 6.2);
      const baseZ = bld.center[1] + (isSanshan ? 8 : 4.2);
      for (let u = 0; u < 3; u++) {
        hDummy.position.set(baseX + u * 2.1, roofY + 0.65, baseZ);
        hDummy.rotation.set(0, 0, 0);
        hDummy.scale.set(1.5, 1.3, 1.1);
        hDummy.updateMatrix();
        hvacMats.push(hDummy.matrix.clone());
      }
    }
    if (hvacMats.length > 0) {
      const hvacGeo = new THREE.BoxGeometry(1, 1, 1);
      const hvacMat = new THREE.MeshStandardMaterial({ color: 0xb6bec8, roughness: 0.58, metalness: 0.35 });
      const hvacInst = new THREE.InstancedMesh(hvacGeo, hvacMat, hvacMats.length);
      hvacInst.name = 'SkylineRoofHVAC';
      hvacMats.forEach((m, i) => hvacInst.setMatrixAt(i, m));
      hvacInst.instanceMatrix.needsUpdate = true;
      hvacInst.computeBoundingSphere();
      skylineGroup.add(hvacInst);
    }
  }
  const addMergedSkyPart = (parts: THREE.BufferGeometry[], mat: THREE.Material, name: string, castShadow = false) => {
    if (parts.length === 0) return;
    const merged = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (!merged) return;
    const m = new THREE.Mesh(merged, mat);
    m.name = name;
    m.castShadow = castShadow;
    m.receiveShadow = true;
    skylineGroup.add(m);
  };
  addMergedSkyPart(copingParts, copingTrimMat, 'SkylineCopingMerged');
  addMergedSkyPart(plinthParts, plinthShadowMat, 'SkylinePlinthMerged');
  addMergedSkyPart(slabBandParts, archSlabMat, 'SkylineSlabBandsMerged');
  addMergedSkyPart(pilasterParts, archPilasterMat, 'SkylinePilastersMerged');
  addMergedSkyPart(canopyParts, archCanopyMat, 'SkylineCanopiesMerged');
  addMergedSkyPart(entryGlassParts, archEntryGlassMat, 'SkylineEntryGlassMerged');
  addMergedSkyPart(roofCrownParts, mechMat, 'SkylineRoofCrownsMerged');
  addMergedSkyPart(solarPanelParts, archSolarMat, 'SkylineSolarMerged');
  stageGroup.add(skylineGroup);

  // 5.5 精细建模：青春校园电气信息工程学院 & 计算机科学与通信工程学院建筑群（含悬空玻璃天桥、门廊雨棚、光伏板与主题雕塑）
  const landmarkColleges = buildDetailedCollegeLandmarks(
    district,
    maxAniso,
    sampleGroundHeight,
    trimeshColliders,
    boxColliders,
    makeGraniteMat
  );
  stageGroup.add(landmarkColleges);

  // 5.55 精细建模：青春校园「药学院」红砖双翼建筑群（左 5 层 + 右 3 层暖陶土红砖 + 顶部浅灰柱廊 + 方框玻璃楼梯塔楼 + 正中央「药学院」银字挑檐正门与可步入大厅）
  const pharmacyComplex = buildPharmacyCollegeComplex({
    maxAniso,
    sampleGroundHeight,
    makeGraniteMat,
    invisibleWalkMat,
    trimeshColliders,
    boxColliders,
  });
  stageGroup.add(pharmacyComplex.group);
  for (const nm of pharmacyComplex.nightMaterials) {
    nightMaterialEntries.push(nm);
  }

  // 5.6 精细建模：东南校区地标群（讲堂群 30 点真实中庭建筑群 + 三山楼↔讲堂群悬空玻璃钢桁架连廊 + 物电学院 + 材料学院与原子晶格雕塑）
  const southeastDistrict = buildSoutheastCampusDistrict({
    maxAniso,
    sampleGroundHeight,
    makeGraniteMat,
    invisibleWalkMat,
    trimeshColliders,
    boxColliders,
  });
  stageGroup.add(southeastDistrict.group);
  for (const nm of southeastDistrict.nightMaterials) {
    nightMaterialEntries.push(nm);
  }

  // 讲堂群后山山顶圆形观景石台（(424, 54), Y=+20.5m，俯瞰三山楼、讲堂群、机械学院与物电学院全景！）
  {
    const hx = 424.0;
    const hz = 54.0;
    const hy = sampleGroundHeight(hx, hz);
    const overlookDisk = new THREE.Mesh(new THREE.CylinderGeometry(7.0, 7.8, 0.72, 24), makeGraniteMat(14, 14));
    overlookDisk.position.set(hx, hy - 0.14, hz);
    overlookDisk.receiveShadow = true;
    overlookDisk.name = 'LectureHillSummitOverlook';
    stageGroup.add(overlookDisk);
    trimeshColliders.push(overlookDisk);
    // 面向南侧三山楼与讲堂群的木质观景栏杆
    for (let i = 0; i < 8; i++) {
      const a0 = -Math.PI * 0.15 + (i / 8) * Math.PI * 1.1;
      const a1 = -Math.PI * 0.15 + ((i + 1) / 8) * Math.PI * 1.1;
      const x0 = hx + Math.cos(a0) * 6.6;
      const z0 = hz + Math.sin(a0) * 6.6;
      const x1 = hx + Math.cos(a1) * 6.6;
      const z1 = hz + Math.sin(a1) * 6.6;
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.02, 0.14), bridgeWoodRailMat);
      post.position.set(x0, hy + 0.72, z0);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.10, segLen + 0.08), bridgeWoodRailMat);
      bar.position.set((x0 + x1) * 0.5, hy + 1.16, (z0 + z1) * 0.5);
      bar.rotation.y = Math.atan2(x1 - x0, z1 - z0);
      stageGroup.add(post, bar);
    }
  }

  // 提前声明路网避障检测（预计算每条道路 AABB 包围盒，广相剪枝提速 20 倍！）
  const makeRoadBoxes = (list: { points: Point2D[]; width: number }[]) =>
    list.map((r) => {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [x, z] of r.points) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      return { pts: r.points, halfW: r.width * 0.5, minX, maxX, minZ, maxZ };
    });
  const vehicleRoadBoxes = makeRoadBoxes(
    district.roads.filter((r) => r.kind !== 'footway' && r.id !== '1484074443' && r.id !== '1484074461')
  );
  const allRoadBoxes = makeRoadBoxes([
    ...district.roads.filter((r) => r.id !== '1484074443' && r.id !== '1484074461'),
    ...extraWalkways.map((ew) => ({ points: ew.pts, width: ew.w })),
  ]);
  const isOnVehicleRoad = (x: number, z: number, pad = 1.4): boolean => {
    for (const r of vehicleRoadBoxes) {
      const lim = r.halfW + pad;
      if (x < r.minX - lim || x > r.maxX + lim || z < r.minZ - lim || z > r.maxZ + lim) continue;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i]; const b = r.pts[i + 1];
        if (distToSegment(x, z, a[0], a[1], b[0], b[1]) < lim) return true;
      }
    }
    return false;
  };

  const isOnAnyRoad = (x: number, z: number, pad = 1.4): boolean => {
    for (const r of allRoadBoxes) {
      const lim = r.halfW + pad;
      if (x < r.minX - lim || x > r.maxX + lim || z < r.minZ - lim || z > r.maxZ + lim) continue;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i]; const b = r.pts[i + 1];
        if (distToSegment(x, z, a[0], a[1], b[0], b[1]) < lim) return true;
      }
    }
    if (district.sampleBridgeHeight(x, z) !== null) return true;
    return false;
  };

  /** 判定坐标是否压占南中轴礼仪双车道沥青路面、世纪鼎环岛车道或南校门车行通道（允许绿化中岛内部植树） */
  const isOnSouthAxisAsphalt = (x: number, z: number, pad = 1.4): boolean => {
    if (z >= 122 && z <= 394) {
      const wX = sampleWestLaneCenterX(z);
      const eX = sampleEastLaneCenterX(z);
      if (Math.abs(x - wX) < 4.6 + pad || Math.abs(x - eX) < 4.6 + pad) return true;
      if (z >= 286 && z <= 336) {
        const rd = Math.hypot(x - 26.6, z - 309.5);
        if (rd >= 14.2 - pad * 0.5 && rd <= 28.5 + pad) return true;
      }
    }
    return false;
  };

  /**
   * 统一全校树木避路校验与智能路旁归位：
   * - 严禁任何树木长在机动车道、人行步道、桥梁、湖面或建筑内；
   * - 机动车道净退让 >= halfW + 2.35m（树干与低枝整齐退至路两旁绿化带），人行步道退让 >= halfW + 1.55m；
   * - 对 zone.json 中因道路拓宽而误落路面的老点位，自动沿道路垂直法向推至路旁草地（halfW + 2.85m），若两侧受限则剔除。
   */
  const isTreePosInvalid = (x: number, z: number, allowMedian: boolean): boolean => {
    if (waterPolys.some((p) => pointInPolygon(x, z, p) || distToPolygonEdges(x, z, p) < 1.35)) return true;
    if (district.sampleBridgeHeight(x, z) !== null) return true;
    if (district.isPointInBuilding(x, z, 2.0)) return true;
    if (isInSouthSlopedPlaza(x, z)) return true;
    if (x > -61 && x < 61 && z > 24 && z < 52) return true; // 图书馆正门上广场
    if (isOnSouthAxisAsphalt(x, z, allowMedian ? 1.1 : 1.85)) return true;
    if (isOnVehicleRoad(x, z, allowMedian ? 1.15 : 2.35)) return true;
    if (isOnAnyRoad(x, z, allowMedian ? 1.05 : 1.55)) return true;
    return false;
  };

  const resolveSafeRoadsideTreePos = (
    x: number,
    z: number,
    opts?: { allowMedian?: boolean; allowRelocate?: boolean }
  ): [number, number] | null => {
    const allowMedian = Boolean(opts?.allowMedian);
    if (!isTreePosInvalid(x, z, allowMedian)) return [x, z];
    if (!opts?.allowRelocate) return null;

    // 找出侵占最严重的道路线段，沿其法向自动推到路两旁草地（halfW + 2.85m / 步道 + 2.15m）
    let bestPen = 0;
    let bestCx = x;
    let bestCz = z;
    let bestNx = 0;
    let bestNz = 0;
    let bestReq = 0;
    for (const r of allRoadBoxes) {
      const isVeh = r.halfW >= 3.2;
      const req = r.halfW + (isVeh ? 2.85 : 2.15);
      if (x < r.minX - req || x > r.maxX + req || z < r.minZ - req || z > r.maxZ + req) continue;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const [ax, az] = r.pts[i];
        const [bx, bz] = r.pts[i + 1];
        const abx = bx - ax;
        const abz = bz - az;
        const l2 = abx * abx + abz * abz;
        if (l2 < 1e-4) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / l2));
        const cx = ax + t * abx;
        const cz = az + t * abz;
        const d = Math.hypot(x - cx, z - cz);
        if (d < req && req - d > bestPen) {
          bestPen = req - d;
          bestCx = cx;
          bestCz = cz;
          bestReq = req;
          const segL = Math.sqrt(l2);
          // 默认朝点所在一侧外推；若点几乎在道路正中线上则取垂直法向
          if (d > 0.15) {
            bestNx = (x - cx) / d;
            bestNz = (z - cz) / d;
          } else {
            bestNx = -abz / segL;
            bestNz = abx / segL;
          }
        }
      }
    }
    if (bestPen <= 0) return null;
    // 尝试本侧路旁外推与对侧路旁外推
    for (const side of [1, -1]) {
      const nx = bestCx + bestNx * side * (bestReq + 0.35);
      const nz = bestCz + bestNz * side * (bestReq + 0.35);
      if (!isTreePosInvalid(nx, nz, false)) return [nx, nz];
    }
    return null;
  };

  // 全图广场与步道避障判定（提前声明，供路灯过滤、花草、灌木共用）
  const isOnPlazaOrWalkway = (x: number, z: number): boolean => {
    if (x > -64 && x < 64 && z > 23 && z < 54) return true;          // 宏阔开阔的图书馆正门上广场（零杂草杂树！）
    if (isInSouthSlopedPlaza(x, z)) return true;                      // 正中微下坡花岗岩广场
    if (x > -2 && x < 43 && z >= 49 && z <= 122) return true;         // 下广场及两侧南北平行车行道走廊
    if (x > -67 && x < 61 && z > -43 && z < 31) return true;         // 图书馆本体
    if (x > -147 && x < -113 && z > 27 && z < 50) return true;       // 艺术学院广场
    if (x > 112 && x < 214 && z > -24 && z < 56) return true;         // 药学院三翼合院及东西广场
    if (x > 246 && x < 362 && z > 58 && z < 196) return true;         // 机械工程学院主楼及机械学院广场（防野草穿插）
    if (Math.hypot(x - 322.0, z - 162.0) < 25.0) return true;         // 机械学院中心圆形广场
    if (x > -176 && x < -45 && z > 132 && z < 256) return true;      // 电气院/计算机院合院建筑群及共享中心广场
    if (x > -54 && x < -44 && z > 120 && z < 205) return true;       // 电气/计算机广场东侧接入道
    if (x > 126 && x < 214 && z > 88 && z < 118) return true;        // 医学院北楼群前广场
    {
      // 医学院主楼本体与南向红陶条纹前庭广场（避开杂草与野树穿插）
      const mdx = x - 154.85;
      const mdz = z - 219.01;
      const mlx = mdx * 0.9802 - mdz * 0.1980;
      const mlz = mdx * 0.1980 + mdz * 0.9802;
      if (Math.abs(mlx) < 63.0 && mlz > -15.0 && mlz < 28.0) return true;
    }
    if (x > 418 && x < 528 && z > 176 && z < 256) return true;       // 三山楼南北广场
    if (x > 276 && x < 372 && z > 208 && z < 262) return true;       // 材料学院大楼及合院前广场
    if (x > 372 && x < 448 && z > 134 && z < 178) return true;       // 物电学院主楼及南门前坪
    if (x > 460 && x < 524 && z > 70 && z < 162) return true;        // 讲堂群建筑及入口前坪
    if (Math.hypot(x - 424.0, z - 54.0) < 9.5) return true;          // 讲堂群后山山顶观景石台
    if (Math.hypot(x - 128.0, z + 138.5) < 11.0) return true;        // 网红打卡环岛及周边安全区
    if (x > -135 && x < -73 && Math.abs(z - 38.5) < 3.8) return true;
    if (isInSouthCeremonialZone(x, z)) return true;                  // 中轴礼仪大道、世纪鼎环岛与南主校门广场
    return false;
  };

  // 夜景 GLB 材质发光注册表（图书馆、室内、21 盏庭院灯、艺术/药学院、校巴站与地标雕塑）
  const NIGHT_GLB_MAT_RULES: Record<string, { color: number; night: number; sunset: number }> = {
    Mat_Lib_InteriorWarm: { color: 0xffcf7d, night: 2.3, sunset: 0.9 },
    Mat_Lib_LowE_Glass: { color: 0xffc975, night: 0.58, sunset: 0.2 },
    Mat_Lib_LobbyGlass: { color: 0xffe0a3, night: 0.85, sunset: 0.3 },
    Mat_Lib_SkylightGlass: { color: 0xffd792, night: 0.75, sunset: 0.28 },
    Mat_Lib_GoldCalligraphy: { color: 0xffc542, night: 1.85, sunset: 0.65 },
    Mat_Lib_RedSeal: { color: 0xdc2626, night: 0.6, sunset: 0.2 },
    Mat_Int_LedPanel: { color: 0xfff3d1, night: 2.6, sunset: 1.1 },
    Mat_Int_LampGlow: { color: 0xffd480, night: 3.0, sunset: 1.2 },
    Mat_Int_ScreenUI: { color: 0x38bdf8, night: 1.4, sunset: 0.6 },
    Mat_Lamp_WarmLantern: { color: 0xffd484, night: 3.8, sunset: 1.8 },
    Mat_Lamp_AccentDots: { color: 0xffcf78, night: 2.4, sunset: 1.0 },
    Mat_Art_Glass: { color: 0xffcf82, night: 0.55, sunset: 0.2 },
    Mat_Art_Gold: { color: 0xffc542, night: 1.3, sunset: 0.45 },
    Mat_Pharm_Glass: { color: 0xffcf82, night: 0.55, sunset: 0.2 },
    Mat_Pharm_Gold: { color: 0xffc542, night: 1.3, sunset: 0.45 },
    Mat_Phar_LowE_Glass: { color: 0xffd78c, night: 0.52, sunset: 0.22 },
    Mat_Phar_LobbyCeil: { color: 0xfff4de, night: 1.55, sunset: 0.85 },
    Mat_Phar_Sign: { color: 0xe2e8f0, night: 0.65, sunset: 0.28 },
    Mat_Mech_LowE_Glass: { color: 0xffd78c, night: 0.52, sunset: 0.22 },
    Mat_Mech_LobbyCeil: { color: 0xfff4de, night: 1.55, sunset: 0.85 },
    Mat_Mech_SignGold: { color: 0xffcc52, night: 1.35, sunset: 0.52 },
    Mat_BusStop_Sign: { color: 0x93c5fd, night: 0.9, sunset: 0.35 },
    Mat_BusStop_Map: { color: 0xfef3c7, night: 0.85, sunset: 0.3 },
    Mat_NB_Led: { color: 0xfff0cc, night: 2.2, sunset: 0.9 },
    Mat_Way_Map: { color: 0xdbeafe, night: 1.15, sunset: 0.45 },
    Mat_Sign_ChinaRed: { color: 0xef4444, night: 0.65, sunset: 0.25 },
  };
  const nightGlbMatSet = new Set<THREE.MeshStandardMaterial>();
  const physicalGlassMats: THREE.MeshPhysicalMaterial[] = [];
  const sanshanFloorDesks: THREE.InstancedMesh[][] = [];
  let sanshanTransform: EnclaveBuildResult['sanshanTransform'];
  const registerNightMats = (rootObj: THREE.Object3D): void => {
    rootObj.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mats = Array.isArray((child as THREE.Mesh).material)
        ? ((child as THREE.Mesh).material as THREE.Material[])
        : [(child as THREE.Mesh).material as THREE.Material];
      for (const rawMat of mats) {
        if (!(rawMat instanceof THREE.MeshStandardMaterial)) continue;
        const rule = NIGHT_GLB_MAT_RULES[rawMat.name];
        if (rule && !nightGlbMatSet.has(rawMat)) {
          nightGlbMatSet.add(rawMat);
          rawMat.emissive.setHex(rule.color);
          rawMat.emissiveIntensity = 0;
          nightMaterialEntries.push({ mat: rawMat, night: rule.night, sunset: rule.sunset });
        }
      }
    });
  };

  // 辅助避障检测（提前声明，供百草花海边缘观景树与花草共用）
  const waterPolys = district.waters.filter((w) => NEAR_WATER_IDS.has(w.id)).map((w) => w.footprint);
  const rand = seededRandom(20261219);

  // 6. 统计高频重复资产并升级为 GPU InstancedMesh 合批（砍掉 ~90% 静态 DrawCall！）
  const SHADOW_CASTING_BATCH_IDS = new Set([
    'white-trunk-tree',
    'red-plum-tree',
    'weeping-willow',
    'courtyard-lantern-lamp',
    'campus-bus-stop',
  ]);
  const placementCounts = new Map<string, number>();
  for (const item of zone.placements) {
    placementCounts.set(item.assetId, (placementCounts.get(item.assetId) ?? 0) + 1);
  }
  const canBatchAsset = (assetId: string): boolean => {
    const loaded = registry.get(assetId);
    if (!loaded) return false;
    if ((placementCounts.get(assetId) ?? 0) < 2) return false;
    if ((loaded.manifest.collider ?? 'none') === 'trimesh') return false;
    let safe = true;
    loaded.template.traverse((c) => {
      if ((c as THREE.SkinnedMesh).isSkinnedMesh) safe = false;
      if ((c as THREE.Mesh).isMesh && Array.isArray((c as THREE.Mesh).material)) safe = false;
    });
    return safe;
  };

  const batchedMatrices = new Map<string, THREE.Matrix4[]>();
  const batchDummy = new THREE.Object3D();
  const seatSpots: SeatSpot[] = [];
  let libraryInteriorGroup: THREE.Group | null = null;
  const sanshanDetailProps: THREE.Object3D[] = [];

  // 全图户外静态设施去塑料化集合 & 贴地接触阴影尺寸表（1 DrawCall InstancedMesh）
  const DE_PLASTIC_PROP_IDS = new Set([
    'wooden-bench',
    'modular-seating',
    'campus-trash-bin',
    'campus-bike-rack',
    'campus-bus-stop',
    'courtyard-lantern-lamp',
    'campus-notice-board',
    'campus-wayfinding-sign',
    'granite-planter',
  ]);
  const PROP_SHADOW_FOOTPRINTS: Record<string, [number, number]> = {
    'wooden-bench': [2.35, 1.05],
    'modular-seating': [2.85, 1.35],
    'campus-trash-bin': [0.95, 0.95],
    'campus-bike-rack': [5.40, 2.20],
    'campus-bus-stop': [5.60, 2.60],
    'courtyard-lantern-lamp': [1.15, 1.15],
    'campus-notice-board': [2.80, 1.15],
    'campus-wayfinding-sign': [1.15, 1.15],
    'granite-planter': [2.50, 2.50],
    'trimmed-hedge': [3.40, 1.45],
  };
  const propShadowSpots: { x: number; y: number; z: number; rotY: number; w: number; d: number }[] = [];
  const tunedPropMats = new WeakSet<THREE.Material>();
  const tunePropMaterial = (mat: THREE.Material, assetId: string): THREE.Material => {
    if (!(mat instanceof THREE.MeshStandardMaterial) || !DE_PLASTIC_PROP_IDS.has(assetId)) return mat;
    if (tunedPropMats.has(mat)) return mat;
    const cloned = mat.clone();
    if (cloned.metalness < 0.45) {
      cloned.roughness = Math.max(cloned.roughness, 0.72);
      cloned.envMapIntensity = Math.min(cloned.envMapIntensity ?? 1.0, 0.65);
      if (!cloned.normalMap) {
        cloned.normalMap = microGrainNormal;
        cloned.normalScale.set(0.22, 0.22);
      }
      if (assetId === 'campus-bike-rack' && !cloned.map) {
        cloned.color.multiplyScalar(0.84);
      }
    } else {
      cloned.roughness = Math.max(cloned.roughness, 0.30);
      cloned.envMapIntensity = 0.95;
    }
    tunedPropMats.add(cloned);
    return cloned;
  };
  // 严格过滤掉所有落入交叉路口、并行道路、步道、桥梁、广场、建筑或湖泊的路灯
  const validLampPositions = lampPositions.filter((lp) => {
    if (isOnAnyRoad(lp.x, lp.z, 0.55)) return false;
    if (isOnPlazaOrWalkway(lp.x, lp.z)) return false;
    if (district.isPointInBuilding(lp.x, lp.z, 1.2)) return false;
    if (district.sampleBridgeHeight(lp.x, lp.z) !== null) return false;
    if (waterPolys.some((p) => pointInPolygon(lp.x, lp.z, p))) return false;
    return true;
  });
  if (validLampPositions.length > 0) {
    // 灯杆底部深埋入土 0.45m，杜绝坡地路灯杆底悬空
    const poleGeo = new THREE.CylinderGeometry(0.065, 0.095, 5.85, 8);
    poleGeo.translate(0, 2.475, 0);
    const armGeo = new THREE.BoxGeometry(0.09, 0.09, 1.25);
    armGeo.translate(0, 5.36, 0.56);
    const headGeo = new THREE.BoxGeometry(0.28, 0.09, 0.54);
    headGeo.translate(0, 5.30, 1.08);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2f3640, roughness: 0.45, metalness: 0.72 });
    const instPole = new THREE.InstancedMesh(poleGeo, poleMat, validLampPositions.length);
    const instArm = new THREE.InstancedMesh(armGeo, poleMat, validLampPositions.length);
    const instHead = new THREE.InstancedMesh(headGeo, streetLampHeadMat, validLampPositions.length);
    const dm = new THREE.Object3D();
    validLampPositions.forEach((lp, i) => {
      const ly = sampleGroundHeight(lp.x, lp.z);
      dm.position.set(lp.x, ly, lp.z);
      dm.rotation.set(0, lp.yaw, 0);
      dm.scale.set(1, 1, 1);
      dm.updateMatrix();
      instPole.setMatrixAt(i, dm.matrix);
      instArm.setMatrixAt(i, dm.matrix);
      instHead.setMatrixAt(i, dm.matrix);
      const hx = lp.x + Math.sin(lp.yaw) * 1.08;
      const hz = lp.z + Math.cos(lp.yaw) * 1.08;
      const hy = sampleGroundHeight(hx, hz);
      lampAnchors.push([hx, hy, hz]);
      lampHaloAnchors.push([hx, ly + 5.22, hz]);
      propShadowSpots.push({
        x: lp.x,
        y: ly + 0.028,
        z: lp.z,
        rotY: lp.yaw,
        w: 1.05,
        d: 1.05,
      });
    });
    instPole.castShadow = false;
    stageGroup.add(instPole, instArm, instHead);
  }

  // 预先解析三山楼精确坐标（即使 jsu-sanshan 处于 Phase 2 后台流式下载阶段，剧情/徽章/NPC 也可在第 0 帧精准就位）
  const sanshanPlacement = zone.placements.find((p) => p.assetId === 'jsu-sanshan');
  if (sanshanPlacement) {
    const [sx, sy, sz] = sanshanPlacement.pos;
    sanshanTransform = {
      x: sx,
      y: Math.abs(sy) < 0.001 ? sampleGroundHeight(sx, sz) : sy,
      z: sz,
      rotY: sanshanPlacement.rotY,
    };
  }

  const deferredPlacements: typeof zone.placements = [];
  const mountPlacementItem = (
    item: (typeof zone.placements)[number],
    allowBatch: boolean,
    outTrimesh: THREE.Mesh[],
    outBox: BoxColliderSpec[]
  ): void => {
    const loaded = registry.get(item.assetId);
    if (!loaded) {
      if (allowBatch) deferredPlacements.push(item);
      return;
    }
    let [px, py, pz] = item.pos;
    if (TREE_TRUNK_ASSET_IDS.has(item.assetId)) {
      const safePos = resolveSafeRoadsideTreePos(px, pz, { allowRelocate: true });
      if (!safePos) return;
      px = safePos[0];
      pz = safePos[1];
    }
    if (item.assetId === 'courtyard-lantern-lamp' && (isOnVehicleRoad(px, pz, 1.05) || isOnSouthAxisAsphalt(px, pz, 0.8))) {
      return;
    }
    const isFixedOrigin = item.assetId === 'jsu-library' || item.assetId === 'jsu-library-interior';
    const finalY = Math.abs(py) < 0.001 && !isFixedOrigin ? sampleGroundHeight(px, pz) : py;

    const shadowFp = PROP_SHADOW_FOOTPRINTS[item.assetId];
    if (shadowFp && allowBatch) {
      propShadowSpots.push({
        x: px,
        y: finalY + 0.028,
        z: pz,
        rotY: item.rotY,
        w: shadowFp[0] * item.scale,
        d: shadowFp[1] * item.scale,
      });
    }

    // 注册户外长椅与石木组合座椅可坐点位（每张座椅左右各 1 位，共 26 座）
    if (item.assetId === 'wooden-bench' || item.assetId === 'modular-seating') {
      const isBench = item.assetId === 'wooden-bench';
      const sideOffsets = isBench ? [-0.45, 0.45] : [-0.65, 0.65];
      const seatLocalY = (isBench ? 0.44 : 0.45) * item.scale;
      const exitOffset = isBench ? 0.82 : 0.96;
      const label = isBench ? '校园休闲长椅' : '广场组合座椅';
      const cosR = Math.cos(item.rotY);
      const sinR = Math.sin(item.rotY);
      sideOffsets.forEach((lat, si) => {
        const sx = px + cosR * lat * item.scale;
        const sz = pz - sinR * lat * item.scale;
        seatSpots.push({
          id: `${item.assetId}_${seatSpots.length}_${si}`,
          label,
          x: sx,
          floorY: finalY,
          z: sz,
          seatY: finalY + seatLocalY,
          yaw: item.rotY,
          exitOffset,
          isIndoor: false,
        });
      });
    }

    // 收集 21 盏广场/步道庭院灯坐标（兼容新版欧式青铜路灯高度）
    if (item.assetId === 'courtyard-lantern-lamp' && allowBatch) {
      lampAnchors.push([px, finalY, pz]);
      lampHaloAnchors.push([px, finalY + 3.85 * item.scale, pz]);
    }

    const colMode = loaded.manifest.collider ?? 'none';
    if (allowBatch && canBatchAsset(item.assetId)) {
      batchDummy.position.set(px, finalY, pz);
      batchDummy.rotation.set(0, item.rotY, 0);
      batchDummy.scale.copy(loaded.template.scale).multiplyScalar(item.scale);
      batchDummy.updateMatrix();
      let list = batchedMatrices.get(item.assetId);
      if (!list) {
        list = [];
        batchedMatrices.set(item.assetId, list);
      }
      list.push(batchDummy.matrix.clone());

      const skipBoxCollider =
        loaded.manifest.category === 'vegetation' ||
        item.assetId === 'trimmed-hedge' ||
        item.assetId === 'granite-planter';
      if (!skipBoxCollider && colMode === 'box' && loaded.manifest.dimensions) {
        const dims = loaded.manifest.dimensions;
        outBox.push({
          cx: px,
          cy: finalY + (dims.height * item.scale) / 2,
          cz: pz,
          hx: (dims.width * item.scale) / 2,
          hy: (dims.height * item.scale) / 2,
          hz: (dims.depth * item.scale) / 2,
          rotY: item.rotY,
        });
      } else if (TREE_TRUNK_ASSET_IDS.has(item.assetId)) {
        treeTrunks.push({ x: px, z: pz, r: 0.36 });
      }
      return;
    }

    const obj = registry.instantiate(item.assetId);
    if (DE_PLASTIC_PROP_IDS.has(item.assetId)) {
      obj.traverse((c) => {
        if (!(c as THREE.Mesh).isMesh) return;
        const m = c as THREE.Mesh;
        if (Array.isArray(m.material)) {
          m.material = m.material.map((rm) => tunePropMaterial(rm, item.assetId));
        } else {
          m.material = tunePropMaterial(m.material, item.assetId);
        }
      });
    }
    obj.position.set(px, finalY, pz);
    obj.rotation.y = item.rotY;
    obj.scale.multiplyScalar(item.scale);
    stageGroup.add(obj);
    if (item.assetId === 'jsu-library-interior') libraryInteriorGroup = obj;
    if (item.assetId === 'jsu-library') {
      // 确保图书馆室内暖光壁面白天也柔和通透，黄昏/夜晚绚烂如水晶宫！
      obj.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const m = child as THREE.Mesh;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const rm of mats) {
          if (!(rm instanceof THREE.MeshStandardMaterial)) continue;
          if (rm.name === 'Mat_Lib_InteriorWarm' && !nightGlbMatSet.has(rm)) {
            nightGlbMatSet.add(rm);
            rm.emissive.setHex(0xffe9c4);
            rm.emissiveIntensity = 0.16;
            nightMaterialEntries.push({ mat: rm, sunset: 0.68, night: 1.45 });
          } else if (rm.name === 'Mat_Lib_LowE_Glass' && !nightGlbMatSet.has(rm)) {
            nightGlbMatSet.add(rm);
            rm.emissive.setHex(0xffdf9e);
            rm.emissiveIntensity = 0.0;
            nightMaterialEntries.push({ mat: rm, sunset: 0.22, night: 0.52 });
          }
        }
      });
    }
    if (item.assetId === 'jsu-pharmacy-college' || item.assetId === 'campus-mechanical-college') {
      // 将药学院与机械学院的外墙幕墙/大厅玻璃升级为真实深灰蓝低反光 Low-E 玻璃（绝不发荧光蓝！）
      obj.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const m = child as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        const nextMats = mats.map((rm) => {
          if (!(rm instanceof THREE.MeshStandardMaterial)) return rm;
          if (rm.name === 'Mat_Phar_LowE_Glass' || rm.name === 'Mat_Mech_LowE_Glass') {
            const pMat = upgradeToPhysicalGlass(rm, 'arch_curtain');
            physicalGlassMats.push(pMat);
            return pMat;
          }
          if (rm.name === 'Mat_Phar_LobbyGlass' || rm.name === 'Mat_Mech_LobbyGlass') {
            const pMat = upgradeToPhysicalGlass(rm, 'arch_lobby');
            physicalGlassMats.push(pMat);
            return pMat;
          }
          if (rm.name === 'Mat_Phar_LobbyCeil' || rm.name === 'Mat_Mech_LobbyCeil') {
            rm.emissive.setHex(0xfff4de);
            rm.emissiveIntensity = 0.45;
          }
          return rm;
        });
        m.material = Array.isArray(m.material) ? nextMats : nextMats[0];
      });
    }
    if (item.assetId === 'jsu-sanshan') {
      sanshanTransform = { x: px, y: finalY, z: pz, rotY: item.rotY };
      // 三山楼现代高校教学楼视觉精修：彻底告别灰水泥工地感，打造明亮温润的现代学术殿堂
      const sanshanNightRules: Record<string, { color: number; sunset: number; night: number; day?: number }> = {
        Mat_Sanshan_WinGlow: { color: 0xffdf9a, sunset: 0.85, night: 1.75, day: 0.14 },
        Mat_Sanshan_SignGold: { color: 0xffca4f, sunset: 0.72, night: 1.55 },
        Mat_Sanshan_Bagua64: { color: 0xfff4de, sunset: 0.16, night: 0.36 },
        Mat_Sanshan_Floor: { color: 0xfff2dc, sunset: 0.10, night: 0.24 },
        Mat_Sanshan_Ceiling: { color: 0xfff8eb, sunset: 0.44, night: 0.55, day: 0.38 },
        Mat_Sanshan_StairTread: { color: 0xfff0d6, sunset: 0.08, night: 0.22 },
        Mat_Sanshan_Stucco: { color: 0xfff5e4, sunset: 0.06, night: 0.16 },
        Mat_Sanshan_Chalkboard: { color: 0x3b6e52, sunset: 0.05, night: 0.14 },
        Mat_Sanshan_WoodDesk: { color: 0xa67449, sunset: 0.06, night: 0.16 },
      };
      obj.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const m = child as THREE.Mesh;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        const nextMats = mats.map((rm) => {
          if (!(rm instanceof THREE.MeshStandardMaterial)) return rm;
          if (rm.name === 'Mat_Sanshan_Glass') {
            const pMat = upgradeToPhysicalGlass(rm, 'curtain');
            physicalGlassMats.push(pMat);
            return pMat;
          }
          if (rm.name === 'Mat_Sanshan_Floor') {
            rm.color.setHex(0xfbf7f0);
            rm.roughness = 0.34;
            rm.metalness = 0.04;
            rm.envMapIntensity = 0.95;
          } else if (rm.name === 'Mat_Sanshan_Ceiling') {
            rm.color.setHex(0xf6f8fc);
            rm.roughness = 0.86;
            rm.metalness = 0.0;
            rm.envMapIntensity = 0.55;
            rm.emissive.setHex(0xfff8eb);
            rm.emissiveIntensity = 0.38;
          } else if (rm.name === 'Mat_Sanshan_StairTread') {
            rm.color.setHex(0xeee8de);
            rm.roughness = 0.46;
            rm.envMapIntensity = 0.78;
          } else if (rm.name === 'Mat_Sanshan_Stucco') {
            rm.color.setHex(0xfdfaf4);
            rm.roughness = 0.74;
            rm.envMapIntensity = 0.65;
          } else if (rm.name === 'Mat_Sanshan_Brick') {
            rm.color.setHex(0xb95c48);
            rm.roughness = 0.74;
            rm.envMapIntensity = 0.52;
          } else if (rm.name === 'Mat_Sanshan_Canopy') {
            rm.color.setHex(0x1e3a5f);
            rm.roughness = 0.28;
            rm.metalness = 0.55;
            rm.envMapIntensity = 1.35;
          } else if (rm.name === 'Mat_Sanshan_DoorFrame') {
            rm.color.setHex(0x82512c);
            rm.roughness = 0.45;
          } else if (rm.name === 'Mat_Sanshan_WoodDesk') {
            rm.color.setHex(0xa67848);
            rm.roughness = 0.45;
          } else if (rm.name === 'Mat_Sanshan_Steel') {
            rm.color.setHex(0xe2e8f0);
            rm.roughness = 0.22;
            rm.metalness = 0.88;
            rm.envMapIntensity = 1.45;
          } else if (rm.name === 'Mat_Sanshan_Metal') {
            rm.color.setHex(0x2c3542);
            rm.roughness = 0.34;
            rm.metalness = 0.72;
          } else if (rm.name === 'Mat_Sanshan_Granite') {
            rm.color.setHex(0xd6d0c6);
            rm.roughness = 0.64;
            rm.envMapIntensity = 0.65;
          } else if (rm.name === 'Mat_Sanshan_SignGold') {
            rm.color.setHex(0xf5c84c);
            rm.roughness = 0.22;
            rm.metalness = 0.88;
            rm.envMapIntensity = 1.6;
          } else if (rm.name === 'Mat_Sanshan_WinGlow') {
            rm.color.setHex(0xdcebf7);
            rm.emissive.setHex(0xffdf9a);
            rm.emissiveIntensity = 0.14;
          }
          const rule = sanshanNightRules[rm.name];
          if (rule && !nightGlbMatSet.has(rm)) {
            nightGlbMatSet.add(rm);
            rm.emissive.setHex(rule.color);
            rm.emissiveIntensity = rule.day ?? 0;
            nightMaterialEntries.push({ mat: rm, sunset: rule.sunset, night: rule.night, day: rule.day });
          }
          return rm;
        });
        m.material = Array.isArray(m.material) ? nextMats : nextMats[0];
      });

      const cosS = Math.cos(item.rotY);
      const sinS = Math.sin(item.rotY);
      const localToWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
        px + lx * cosS + lz * sinS,
        finalY + ly,
        pz - lx * sinS + lz * cosS,
      ];
      // 在三山楼南/北门前铺设与整平地面贴合的花岗岩入口广场（同步适配教室双向 +3.4m 加宽）
      const sPlazaSouth = buildTerrainPlaza(
        px + 24.5 * sinS,
        pz + 24.5 * cosS,
        96,
        26,
        0.05,
        sampleGroundHeight,
        makeGraniteMat(96, 26)
      );
      sPlazaSouth.rotation.y = item.rotY;
      stageGroup.add(sPlazaSouth);

      // 三山楼 1F–5F 全部 60 间加宽教室（7.0m × 10.5m）：按楼层分桶 2-DrawCall InstancedMesh 铺满完整原木课桌 + 配套学生椅！
      const floorDeskSpots: { lx: number; ly: number; lz: number; yawOffset: number }[][] = [[], [], [], [], []];
      const ledSpots: { lx: number; ly: number; lz: number; sx: number; sy: number; sz: number }[] = [];
      const westBays: [number, number][] = [[-46.05, -35.0], [-35.0, -24.5], [-24.5, -14.0]];
      const eastBays: [number, number][] = [[14.0, 24.5], [24.5, 35.0], [35.0, 46.05]];
      const colZOffsets = [9.85, 12.15, 14.45];
      for (let fl = 0; fl < 5; fl++) {
        const fy = 0.72 + fl * 3.60;
        const ceilY = fy + 3.26;
        // 东西翼南北走廊吸顶灯条
        for (const corrX of [-43.0, -35.5, -27.0, -18.5, -10.0, 10.0, 18.5, 27.0, 35.5, 43.0]) {
          ledSpots.push({ lx: corrX, ly: ceilY, lz: 7.05, sx: 2.2, sy: 0.06, sz: 0.28 });
          ledSpots.push({ lx: corrX, ly: ceilY, lz: -7.05, sx: 2.2, sy: 0.06, sz: 0.28 });
        }
        // 3F–5F 中央厅吸顶灯条
        if (fl >= 2) {
          for (const hx of [-3.0, 3.0]) {
            for (const hz of [-6.2, 6.2]) {
              ledSpots.push({ lx: hx, ly: ceilY, lz: hz, sx: 1.8, sy: 0.06, sz: 0.42 });
            }
          }
        }
        for (const isWest of [true, false]) {
          const bays = isWest ? westBays : eastBays;
          for (const sideSign of [1, -1]) {
            for (let bi = 0; bi < bays.length; bi++) {
              const [bx0, bx1] = bays[bi];
              // 加宽后每间教室配备 2×2 = 4 条均匀吸顶日光灯条，明亮清爽！
              for (const ldz of [10.55, 13.75]) {
                ledSpots.push({ lx: bx0 + 3.0, ly: ceilY, lz: sideSign * ldz, sx: 0.34, sy: 0.06, sz: 2.3 });
                ledSpots.push({ lx: bx1 - 3.0, ly: ceilY, lz: sideSign * ldz, sx: 0.34, sy: 0.06, sz: 2.3 });
              }
              // 课桌局部几何体桌面在 +Z、椅子在 -Z：yawOffset=-PI/2 时 +Z 朝向 -X(西翼黑板 bx0)，+PI/2 时朝向 +X(东翼黑板 bx1)
              const yawOffset = isWest ? -Math.PI * 0.5 : Math.PI * 0.5;
              const startX = isWest ? bx0 + 2.75 : bx1 - 2.75;
              const stepX = isWest ? 1.70 : -1.70;
              for (let row = 0; row < 4; row++) {
                for (let col = 0; col < colZOffsets.length; col++) {
                  const lx = startX + row * stepX;
                  const lz = sideSign * colZOffsets[col];
                  floorDeskSpots[fl].push({ lx, ly: fy + 0.005, lz, yawOffset });
                  // 给 1F 与 2F 前排靠过道课桌开放可交互就座（精确对齐椅面 -0.26m 偏移）
                  if (fl <= 1 && row === 0 && col === 0) {
                    const seatLx = lx + (isWest ? 0.26 : -0.26);
                    const [wx, , wz] = localToWorld(seatLx, 0.0, lz);
                    const floorLabel = `${fl + 1}0${(isWest ? 1 : 4) + bi}`;
                    seatSpots.push({
                      id: `sanshan_${fl}_${isWest ? 'w' : 'e'}_${sideSign > 0 ? 's' : 'n'}_${bi}`,
                      label: `三山楼 ${floorLabel} 教室`,
                      x: wx,
                      floorY: finalY + fy,
                      z: wz,
                      seatY: finalY + fy + 0.45,
                      yaw: item.rotY + yawOffset,
                      exitOffset: -0.68,
                      isIndoor: true,
                    });
                  }
                }
              }
            }
          }
        }
      }
      // 1F–2F 中央挑空大厅大型发光灯盘（正照六十四卦方圆图）
      for (const hx of [-3.2, 3.2]) {
        for (const hz of [-7.0, 0.0, 7.0]) {
          ledSpots.push({ lx: hx, ly: 7.58, lz: hz, sx: 1.8, sy: 0.07, sz: 2.4 });
        }
      }
      // 南门顶篷底部迎宾灯带（外移 +3.4m 适配加宽）
      for (const cx of [-4.8, 0.0, 4.8]) {
        for (const cz of [17.7, 20.4]) {
          ledSpots.push({ lx: cx, ly: 4.78, lz: cz, sx: 2.2, sy: 0.05, sz: 0.30 });
        }
      }
      // 北门门楣底部灯带（外移 -3.4m 适配加宽）
      for (const nx of [-3.2, 3.2]) {
        ledSpots.push({ lx: nx, ly: 4.88, lz: -15.65, sx: 2.0, sy: 0.05, sz: 0.28 });
      }
      // 单 DrawCall 创建全楼吸顶 LED 灯带 InstancedMesh，远离自动整批剔除
      const ledGeo = new THREE.BoxGeometry(1, 1, 1);
      const ledMat = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.28,
        metalness: 0.08,
        emissive: 0xfff5dc,
        emissiveIntensity: 0.42,
      });
      nightMaterialEntries.push({ mat: ledMat, day: 0.42, sunset: 1.25, night: 2.6 });
      const ledInst = new THREE.InstancedMesh(ledGeo, ledMat, ledSpots.length);
      ledInst.name = 'SanshanCeilingLEDs';
      const ledDummy = new THREE.Object3D();
      ledSpots.forEach((sp, idx) => {
        const [wx, wy, wz] = localToWorld(sp.lx, sp.ly, sp.lz);
        ledDummy.position.set(wx, wy, wz);
        ledDummy.rotation.set(0, item.rotY, 0);
        ledDummy.scale.set(sp.sx, sp.sy, sp.sz);
        ledDummy.updateMatrix();
        ledInst.setMatrixAt(idx, ledDummy.matrix);
      });
      ledInst.instanceMatrix.needsUpdate = true;
      ledInst.castShadow = false;
      ledInst.receiveShadow = false;
      ledInst.visible = false;
      sanshanDetailProps.push(ledInst);
      stageGroup.add(ledInst);

      // 1F 八卦大厅四周与南门迎宾露台 24 盆陶土绿植（外移适配加宽后的南北门厅）
      const planterSpots: [number, number, number][] = [
        [-10.5, 0.72, 10.2], [-10.5, 0.72, 5.2], [-10.5, 0.72, -5.2], [-10.5, 0.72, -10.2],
        [10.5, 0.72, 10.2], [10.5, 0.72, 5.2], [10.5, 0.72, -5.2], [10.5, 0.72, -10.2],
        [-7.5, 0.72, 15.2], [7.5, 0.72, 15.2], [-7.5, 0.72, -15.2], [7.5, 0.72, -15.2],
        [-11.8, 0.06, 19.2], [-8.8, 0.06, 19.2], [8.8, 0.06, 19.2], [11.8, 0.06, 19.2],
        [-16.5, 0.06, 19.2], [16.5, 0.06, 19.2], [-22.0, 0.06, 19.2], [22.0, 0.06, 19.2],
        [-10.5, 0.06, -19.0], [-6.5, 0.06, -19.0], [6.5, 0.06, -19.0], [10.5, 0.06, -19.0],
      ];
      const potGeo = new THREE.CylinderGeometry(0.42, 0.30, 0.62, 10);
      potGeo.translate(0, 0.31, 0);
      const potMat = new THREE.MeshStandardMaterial({ color: 0xb87654, roughness: 0.76, metalness: 0.02 });
      const potInst = new THREE.InstancedMesh(potGeo, potMat, planterSpots.length);
      const leafGeo = new THREE.IcosahedronGeometry(0.48, 1);
      leafGeo.scale(1.05, 1.15, 1.05);
      leafGeo.translate(0, 1.02, 0);
      const leafMat = new THREE.MeshStandardMaterial({ color: 0x3b7d48, roughness: 0.74, metalness: 0.0 });
      const leafInst = new THREE.InstancedMesh(leafGeo, leafMat, planterSpots.length);
      const pDummy = new THREE.Object3D();
      planterSpots.forEach(([lx, ly, lz], idx) => {
        const [wx, wy, wz] = localToWorld(lx, ly, lz);
        pDummy.position.set(wx, wy, wz);
        pDummy.rotation.set(0, idx * 0.9, 0);
        pDummy.scale.setScalar(1.0);
        pDummy.updateMatrix();
        potInst.setMatrixAt(idx, pDummy.matrix);
        leafInst.setMatrixAt(idx, pDummy.matrix);
      });
      potInst.instanceMatrix.needsUpdate = true;
      leafInst.instanceMatrix.needsUpdate = true;
      potInst.castShadow = false;
      potInst.receiveShadow = true;
      leafInst.castShadow = false;
      leafInst.receiveShadow = true;
      potInst.visible = false;
      leafInst.visible = false;
      sanshanDetailProps.push(potInst, leafInst);
      stageGroup.add(potInst, leafInst);

      // 全新高清极简完整课桌椅（桌面 + 书斗 + 配套椅座 + 椅背 + 落地钢架），严守 minY >= 0.002，零 INT16 溢出！
      const makeBox = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry => {
        const g = new THREE.BoxGeometry(w, h, d);
        g.translate(x, y, z);
        return g;
      };
      const woodDeskChairGeo = mergeGeometries([
        // 桌面 0.78×0.50×0.032 (顶面 y=0.756, 面朝 +Z)
        makeBox(0.78, 0.032, 0.50, 0, 0.74, 0.18),
        // 桌下书斗底板与前挡板
        makeBox(0.68, 0.022, 0.36, 0, 0.585, 0.20),
        makeBox(0.68, 0.14, 0.022, 0, 0.655, 0.37),
        // 配套学生椅坐垫 0.42×0.40×0.03 (y=0.44, z=-0.26)
        makeBox(0.42, 0.03, 0.40, 0, 0.44, -0.26),
        // 配套学生椅靠背 0.42×0.28×0.028 (y=0.69, z=-0.45)
        makeBox(0.42, 0.28, 0.028, 0, 0.69, -0.45),
      ], false)!;
      const steelDeskChairGeo = mergeGeometries([
        // 课桌两侧 H 型落地钢腿与横梁 (底部严格 y = 0.002)
        makeBox(0.035, 0.728, 0.035, -0.34, 0.366, -0.02),
        makeBox(0.035, 0.728, 0.035, -0.34, 0.366, 0.38),
        makeBox(0.035, 0.728, 0.035, 0.34, 0.366, -0.02),
        makeBox(0.035, 0.728, 0.035, 0.34, 0.366, 0.38),
        makeBox(0.035, 0.035, 0.44, -0.34, 0.11, 0.18),
        makeBox(0.035, 0.035, 0.44, 0.34, 0.11, 0.18),
        makeBox(0.68, 0.032, 0.032, 0, 0.24, 0.36),
        // 椅子四条钢腿与靠背立柱 (底部严格 y = 0.002)
        makeBox(0.028, 0.426, 0.028, -0.18, 0.215, -0.09),
        makeBox(0.028, 0.426, 0.028, 0.18, 0.215, -0.09),
        makeBox(0.028, 0.738, 0.028, -0.18, 0.371, -0.43),
        makeBox(0.028, 0.738, 0.028, 0.18, 0.371, -0.43),
      ], false)!;
      const deskWoodMat = new THREE.MeshStandardMaterial({ color: 0xc99c6d, roughness: 0.56, metalness: 0.04 });
      const deskSteelMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.38, metalness: 0.68 });
      const dDummy = new THREE.Object3D();
      for (let fl = 0; fl < 5; fl++) {
        const spots = floorDeskSpots[fl];
        const woodInst = new THREE.InstancedMesh(woodDeskChairGeo, deskWoodMat, spots.length);
        const steelInst = new THREE.InstancedMesh(steelDeskChairGeo, deskSteelMat, spots.length);
        woodInst.name = `SanshanDesksWood_F${fl + 1}`;
        steelInst.name = `SanshanDesksSteel_F${fl + 1}`;
        spots.forEach((sp, idx) => {
          const [wx, wy, wz] = localToWorld(sp.lx, sp.ly, sp.lz);
          dDummy.position.set(wx, wy, wz);
          dDummy.rotation.set(0, item.rotY + sp.yawOffset, 0);
          dDummy.scale.setScalar(1.0);
          dDummy.updateMatrix();
          woodInst.setMatrixAt(idx, dDummy.matrix);
          steelInst.setMatrixAt(idx, dDummy.matrix);
        });
        woodInst.instanceMatrix.needsUpdate = true;
        steelInst.instanceMatrix.needsUpdate = true;
        woodInst.castShadow = false;
        woodInst.receiveShadow = true;
        steelInst.castShadow = false;
        steelInst.receiveShadow = true;
        woodInst.visible = false;
        steelInst.visible = false;
        woodInst.computeBoundingSphere();
        steelInst.computeBoundingSphere();
        sanshanFloorDesks.push([woodInst, steelInst]);
        stageGroup.add(woodInst, steelInst);
      }
    }
    registerNightMats(obj);

    if (colMode === 'trimesh') {
      obj.updateMatrixWorld(true);
      if (item.assetId === 'jsu-pharmacy-college' || item.assetId === 'campus-mechanical-college') {
      // 将药学院与机械学院的外墙幕墙/大厅玻璃升级为真实深灰蓝低反光 Low-E 玻璃（绝不发荧光蓝！）
      obj.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const m = child as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        const nextMats = mats.map((rm) => {
          if (!(rm instanceof THREE.MeshStandardMaterial)) return rm;
          if (rm.name === 'Mat_Phar_LowE_Glass' || rm.name === 'Mat_Mech_LowE_Glass') {
            const pMat = upgradeToPhysicalGlass(rm, 'arch_curtain');
            physicalGlassMats.push(pMat);
            return pMat;
          }
          if (rm.name === 'Mat_Phar_LobbyGlass' || rm.name === 'Mat_Mech_LobbyGlass') {
            const pMat = upgradeToPhysicalGlass(rm, 'arch_lobby');
            physicalGlassMats.push(pMat);
            return pMat;
          }
          if (rm.name === 'Mat_Phar_LobbyCeil' || rm.name === 'Mat_Mech_LobbyCeil') {
            rm.emissive.setHex(0xfff4de);
            rm.emissiveIntensity = 0.45;
          }
          return rm;
        });
        m.material = Array.isArray(m.material) ? nextMats : nextMats[0];
      });
    }
    if (item.assetId === 'jsu-sanshan') {
        const walkableKeys = ['Floor', 'Granite', 'Stucco', 'Brick', 'BlackboardWall', 'Glass', 'Bagua64'];
        obj.traverse((child) => {
          if (child.name && /^(Prop_)/.test(child.name)) {
            sanshanDetailProps.push(child);
          }
          if (!(child as THREE.Mesh).isMesh) return;
          const nm = child.name || '';
          const isStruct = walkableKeys.some((k) => nm.includes(`Mat_Sanshan_${k}`));
          if (isStruct) {
            outTrimesh.push(child as THREE.Mesh);
          }
        });
      } else if (item.assetId === 'jsu-library-interior') {
        obj.traverse((child) => {
          if (!(child as THREE.Mesh).isMesh) return;
          const nm = child.name || '';
          if (/Leaves_|Pot_LP|root_HP|Stand_Mat|LibPlant/i.test(nm)) return;
          outTrimesh.push(child as THREE.Mesh);
        });
      } else {
        obj.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) outTrimesh.push(child as THREE.Mesh);
        });
      }
    } else {
      const skipSingleBox =
        loaded.manifest.category === 'vegetation' ||
        item.assetId === 'trimmed-hedge' ||
        item.assetId === 'granite-planter';
      if (!skipSingleBox && colMode === 'box' && loaded.manifest.dimensions) {
        const dims = loaded.manifest.dimensions;
        outBox.push({
          cx: px,
          cy: finalY + (dims.height * item.scale) / 2,
          cz: pz,
          hx: (dims.width * item.scale) / 2,
          hy: (dims.height * item.scale) / 2,
          hz: (dims.depth * item.scale) / 2,
          rotY: item.rotY,
        });
      } else if (TREE_TRUNK_ASSET_IDS.has(item.assetId)) {
        treeTrunks.push({ x: px, z: pz, r: 0.36 });
      }
    }
  };

  for (const item of zone.placements) {
    mountPlacementItem(item, true, trimeshColliders, boxColliders);
  }

  const mountDeferredAssets = (loadedIds: Set<string>): { trimeshColliders: THREE.Mesh[]; boxColliders: BoxColliderSpec[] } => {
    const extraTrimesh: THREE.Mesh[] = [];
    const extraBox: BoxColliderSpec[] = [];
    if (loadedIds.size === 0 || deferredPlacements.length === 0) {
      return { trimeshColliders: extraTrimesh, boxColliders: extraBox };
    }
    const remaining: typeof zone.placements = [];
    for (const item of deferredPlacements) {
      if (loadedIds.has(item.assetId) && registry.get(item.assetId)) {
        mountPlacementItem(item, false, extraTrimesh, extraBox);
      } else {
        remaining.push(item);
      }
    }
    deferredPlacements.length = 0;
    deferredPlacements.push(...remaining);
    stageGroup.updateMatrixWorld(true);
    return { trimeshColliders: extraTrimesh, boxColliders: extraBox };
  };

  // 在药学院东岸整片花海与北部公园边缘零 DrawCall 追加 26 棵开花观景树（复用红梅树/白干树合批通道）
  const gardenTreeCandidates: [string, number, number, number][] = [
    ['red-plum-tree', 182, -48, 1.05],
    ['red-plum-tree', 216, -78, 1.1],
    ['red-plum-tree', 252, -96, 1.02],
    ['red-plum-tree', 292, -62, 1.08],
    ['red-plum-tree', 238, 18, 0.96],
    ['red-plum-tree', 274, 52, 1.04],
    ['red-plum-tree', 162, -42, 0.98],
    ['red-plum-tree', 152, -108, 1.06],
    ['red-plum-tree', 184, -138, 1.08],
    ['red-plum-tree', 228, -142, 1.05],
    ['red-plum-tree', 272, -124, 1.02],
    ['red-plum-tree', 324, -12, 1.06],
    ['red-plum-tree', 132, -88, 1.0],
    ['white-trunk-tree', 194, -84, 1.12],
    ['white-trunk-tree', 268, -108, 1.15],
    ['white-trunk-tree', 310, -18, 1.06],
    ['white-trunk-tree', 298, 76, 1.08],
    ['white-trunk-tree', 218, 66, 1.04],
    ['white-trunk-tree', 148, -62, 1.0],
    ['white-trunk-tree', 246, -12, 1.05],
    ['white-trunk-tree', 168, -124, 1.1],
    ['white-trunk-tree', 206, -118, 1.08],
    ['white-trunk-tree', 242, -146, 1.12],
    ['white-trunk-tree', 124, -64, 1.04],
    ['white-trunk-tree', 332, 46, 1.08],
    ['white-trunk-tree', 262, 92, 1.06],
  ];
  for (const [assetId, tx, tz, tScale] of gardenTreeCandidates) {
    const loaded = registry.get(assetId);
    if (!loaded || !batchedMatrices.has(assetId)) continue;
    const safePos = resolveSafeRoadsideTreePos(tx, tz, { allowRelocate: false });
    if (!safePos) continue;
    const [sx, sz] = safePos;
    const ty = sampleGroundHeight(sx, sz);
    batchDummy.position.set(sx, ty, sz);
    batchDummy.rotation.set(0, rand() * Math.PI * 2, 0);
    batchDummy.scale.copy(loaded.template.scale).multiplyScalar(tScale);
    batchDummy.updateMatrix();
    batchedMatrices.get(assetId)!.push(batchDummy.matrix.clone());
    treeTrunks.push({ x: sx, z: sz, r: 0.36 });
  }

  // 实景还原：图书馆东南临湖「红梅坡」盛开粉梅群落（对齐 final_step_198.png & final_step_134.png！）+ 馆后「学子林」茂密林荫山体与北向「梅园」红梅丘陵！
  {
    const pushHillTree = (assetId: 'white-trunk-tree' | 'weeping-willow' | 'red-plum-tree', tx: number, tz: number, tScale: number) => {
      const loaded = registry.get(assetId);
      if (!loaded) return;
      if (isTreePosInvalid(tx, tz, false)) return;
      if (isOnAnyRoad(tx, tz, 2.4)) return;
      if (Math.hypot(tx + 72.0, tz + 112.0) < 11.0) return; // 避开学子林主峰广场与学子亭
      if (Math.hypot(tx + 90.0, tz + 172.0) < 8.0) return;  // 避开北峰梅园观景台
      if (Math.hypot(tx + 28.0, tz + 98.0) < 6.8) return;   // 避开半山腰东向观景平台
      if (tx > 30 && tx < 43 && tz > -73 && tz < -55) return; // 避开馆后主下湖花岗岩石阶
      if (tx > 67 && tx < 82 && tz > -58 && tz < -48) return; // 避开馆东北角下木栈道桥石阶
      const ty = sampleGroundHeight(tx, tz);
      batchDummy.position.set(tx, ty, tz);
      batchDummy.rotation.set(0, rand() * Math.PI * 2, 0);
      batchDummy.scale.copy(loaded.template.scale).multiplyScalar(tScale);
      batchDummy.updateMatrix();
      let list = batchedMatrices.get(assetId);
      if (!list) {
        list = [];
        batchedMatrices.set(assetId, list);
      }
      list.push(batchDummy.matrix.clone());
      treeTrunks.push({ x: tx, z: tz, r: 0.36 });
    };

    // 图书馆东南临湖「红梅坡」标志性粉红梅林（与跌水石壁同框映湖！）
    for (const [mx, mz, ms] of [
      [56.5, 36.0, 1.15], [61.5, 34.5, 1.22], [66.8, 36.2, 1.12],
      [59.0, 41.5, 1.05], [64.5, 42.0, 1.08], [70.2, 31.0, 0.98],
    ] as [number, number, number][]) {
      pushHillTree('red-plum-tree', mx, mz, ms);
    }
    // 东湖红栏杆桥、汀步桥与湖边路亲水岸线垂柳成荫
    for (const [wx, wz] of [
      [84.5, -14.0], [86.0, 2.0], [108.5, -2.0], [111.0, -22.0],
      [44.5, -104.0], [45.0, -122.0], [74.5, -106.0], [75.5, -122.0],
      [44.0, -78.0], [36.0, -96.0], [28.0, -134.0], [12.0, -162.0], [4.0, -190.0],
    ] as [number, number][]) {
      pushHillTree('weeping-willow', wx, wz, 1.02 + rand() * 0.22);
    }
    // 湖边路西侧 24~28m 疏朗草坪缓冲带：少量疏影红梅与垂柳，保持望山视野开阔通透！
    for (const [lx, lz, kind] of [
      [22.0, -76.0, 'red-plum-tree'],
      [14.0, -102.0, 'weeping-willow'],
      [12.0, -128.0, 'red-plum-tree'],
      [-2.0, -142.0, 'red-plum-tree'],
      [-14.0, -172.0, 'weeping-willow'],
    ] as [number, number, 'red-plum-tree' | 'weeping-willow'][]) {
      pushHillTree(kind, lx, lz, 0.95 + rand() * 0.22);
    }
    // 「学子林主峰」高耸山体茂密林荫乔木群（严格位于退让带以西的山体上，82 棵高大常绿乔木 + 点缀红梅，形成连绵巍峨绿屏！）
    for (let i = 0; i < 82; i++) {
      const hx = -148 + rand() * 142; // [-148, -6]
      const hz = -156 + rand() * 88;  // [-156, -68]
      const roadRefX = 36.8 + (hz + 56.0) * 0.36;
      if (roadRefX - hx < 24.0) continue; // 严守湖边路西侧 24m 开阔草坪视野带
      const kind = i % 7 === 0 ? 'red-plum-tree' : 'white-trunk-tree';
      pushHillTree(kind, hx, hz, 1.08 + rand() * 0.42);
    }
    // 北峰「梅园」高山盛开红梅林 (z = -156 .. -212)
    for (let i = 0; i < 36; i++) {
      const mx = -142 + rand() * 124; // [-142, -18]
      const mz = -210 + rand() * 54;  // [-210, -156]
      const roadRefX = 36.8 + (mz + 56.0) * 0.36;
      if (roadRefX - mx < 24.0) continue;
      pushHillTree(i % 3 === 0 ? 'white-trunk-tree' : 'red-plum-tree', mx, mz, 0.98 + rand() * 0.32);
    }
    // 讲堂群后方高山（真实 OSM 林木山体 way 797344128，X∈[372..460], Z∈[-8..122]）茂密常绿与红梅山林！
    for (let i = 0; i < 68; i++) {
      const hx = 372 + rand() * 88;
      const hz = -8 + rand() * 130;
      if (Math.hypot(hx - 424.0, hz - 54.0) < 9.5) continue; // 避开山顶观景石台
      const kind = i % 6 === 0 ? 'red-plum-tree' : 'white-trunk-tree';
      pushHillTree(kind, hx, hz, 1.06 + rand() * 0.38);
    }
    // 材料学院南侧玉带河两岸与水上浮桥旁垂柳成荫
    for (const [wx, wz] of [
      [294.0, 270.0], [312.0, 269.5], [340.0, 269.0], [362.0, 268.5],
      [298.0, 296.0], [316.0, 295.5], [344.0, 294.0], [368.0, 291.5],
      [438.0, 296.0], [452.0, 326.0], [498.0, 286.0], [520.0, 282.0],
    ] as [number, number][]) {
      pushHillTree('weeping-willow', wx, wz, 1.0 + rand() * 0.22);
    }
  }

  // 实景还原：图书馆南广场 → 中轴礼仪大道（4段几何绿篱中岛）→ 百年青铜世纪鼎环岛 → 胶囊隔离岛 → 南主校门（学府路1号门）
  const southCeremonialGroup = buildSouthCeremonialAxis({
    registry,
    sampleGroundHeight,
    sampleWaterYAt: district.sampleWaterYAt,
    makeGraniteMat,
    loadTiled,
    roadLineMat,
    trimeshColliders,
    boxColliders,
    treeTrunks,
    lampAnchors,
    lampHaloAnchors,
    nightMaterialEntries,
    physicalGlassMats,
    registerDetailLodMesh: (mesh, cx, cz) => detailLodItems.push({ mesh, cx, cz }),
    pushBatchedTree: (assetId, tx, tz, tScale, tRotY) => {
      const loaded = registry.get(assetId);
      if (!loaded) return;
      if (isTreePosInvalid(tx, tz, true)) return;
      const ty = sampleGroundHeight(tx, tz);
      batchDummy.position.set(tx, ty, tz);
      batchDummy.rotation.set(0, tRotY, 0);
      batchDummy.scale.copy(loaded.template.scale).multiplyScalar(tScale);
      batchDummy.updateMatrix();
      let list = batchedMatrices.get(assetId);
      if (!list) {
        list = [];
        batchedMatrices.set(assetId, list);
      }
      list.push(batchDummy.matrix.clone());
      treeTrunks.push({ x: tx, z: tz, r: 0.36 });
    },
  });
  stageGroup.add(southCeremonialGroup);

  // 构建所有高频重复资产的 InstancedMesh：
  // 树木升级为「120m 精细空间分块 + 2 级双模 Tree LOD（近景 2,600 面实景树 ↔ 远景 78 面同轮廓色卡简化树）」，
  // 流畅档立砍 800,000+ 远景树木三角面，同时 460m~1200m 地平线森林 100% 完整连贯绝不凭空消失！
  const treeShadowMeshes: THREE.InstancedMesh[] = [];
  interface TreeLodCell {
    cx: number;
    cz: number;
    highMeshes: THREE.InstancedMesh[];
    lodMesh: THREE.InstancedMesh;
  }
  const treeLodCells: TreeLodCell[] = [];

  const createTreeLodProxy = (
    assetId: string,
    template: THREE.Object3D
  ): { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial } => {
    template.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(template);
    const size = new THREE.Vector3();
    box.getSize(size);
    const sy = Math.max(4.5, size.y / Math.max(0.001, template.scale.y));
    const sx = Math.max(2.6, Math.max(size.x, size.z) / Math.max(0.001, template.scale.x));
    const parts: THREE.BufferGeometry[] = [];
    const pushColored = (g: THREE.BufferGeometry, hex: number) => {
      const ng = g.index ? g.toNonIndexed() : g;
      if (!ng.getAttribute('normal')) ng.computeVertexNormals();
      for (const k of Object.keys(ng.attributes)) {
        if (k !== 'position' && k !== 'normal') ng.deleteAttribute(k);
      }
      const cnt = ng.getAttribute('position').count;
      const c = new THREE.Color(hex);
      const arr = new Float32Array(cnt * 3);
      for (let i = 0; i < cnt; i++) {
        arr[i * 3] = c.r;
        arr[i * 3 + 1] = c.g;
        arr[i * 3 + 2] = c.b;
      }
      ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      parts.push(ng);
      if (ng !== g) g.dispose();
    };
    const isPlum = assetId === 'red-plum-tree';
    const isWillow = assetId === 'weeping-willow';
    const trunkHex = isPlum ? 0x56392c : isWillow ? 0x5c4734 : 0x6f655b;
    const crownDarkHex = isPlum ? 0xa35a72 : isWillow ? 0x3b632d : 0x2e572a;
    const crownMidHex = isPlum ? 0xc2708a : isWillow ? 0x4f7c3c : 0x416e37;
    const crownTopHex = isPlum ? 0xde96ad : isWillow ? 0x669249 : 0x548244;

    const trunkH = sy * 0.48;
    const trunk = new THREE.CylinderGeometry(sx * 0.036, sx * 0.068, trunkH, 5);
    trunk.translate(0, trunkH * 0.5, 0);
    pushColored(trunk, trunkHex);

    // 4 簇有机不规则枝叶轮廓（顶点错落扰动 + 明暗层次，彻底告别塑料“绿色棒棒糖圆球”！）
    const rMain = sx * (isWillow ? 0.30 : 0.27);
    const addOrganicLobe = (rad: number, ox: number, oy: number, oz: number, sxL: number, syL: number, szL: number, hex: number, phase: number) => {
      const g = new THREE.IcosahedronGeometry(rad, 1);
      const gp = g.attributes.position;
      for (let i = 0; i < gp.count; i++) {
        const vx = gp.getX(i), vy = gp.getY(i), vz = gp.getZ(i);
        const j = 0.80 + 0.24 * Math.sin(vx * 3.7 + vz * 2.9 + phase) + 0.14 * Math.cos(vy * 4.3 - vx * 3.1 + phase);
        gp.setXYZ(i, vx * sxL * j, vy * syL * j, vz * szL * j);
      }
      g.translate(ox, oy, oz);
      smoothVegetationNormals(g, 0.72);
      pushColored(g, hex);
    };
    addOrganicLobe(rMain * 0.92, -sx * 0.14, sy * (isWillow ? 0.52 : 0.58), sx * 0.08, 1.08, isWillow ? 1.15 : 0.78, 1.02, crownDarkHex, 0.4);
    addOrganicLobe(rMain * 0.88, sx * 0.15, sy * (isWillow ? 0.56 : 0.62), -sx * 0.09, 1.04, isWillow ? 1.10 : 0.80, 1.06, crownMidHex, 2.1);
    addOrganicLobe(rMain * 0.76, -sx * 0.02, sy * 0.74, -sx * 0.06, 1.02, 0.76, 1.02, crownTopHex, 4.3);
    addOrganicLobe(rMain * 0.68, sx * 0.08, sy * 0.68, sx * 0.14, 0.96, 0.82, 0.96, crownMidHex, 5.7);

    const merged = mergeGeometries(parts, false)!;
    for (const p of parts) p.dispose();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.28,
    });
    return { geo: merged, mat };
  };

  const tmpMat = new THREE.Matrix4();
  const invRootMat = new THREE.Matrix4();
  const subLocalMat = new THREE.Matrix4();
  for (const [assetId, matsList] of batchedMatrices.entries()) {
    const loaded = registry.get(assetId);
    if (!loaded || matsList.length === 0) continue;
    registerNightMats(loaded.template);
    loaded.template.updateMatrixWorld(true);
    invRootMat.copy(loaded.template.matrixWorld).invert();
    const isTree = TREE_TRUNK_ASSET_IDS.has(assetId);
    const castShadow = SHADOW_CASTING_BATCH_IDS.has(assetId) && !isTree;

    if (isTree) {
      // 120m × 120m 紧凑空间分块 + 双模 LOD（近景实景 GLB + 远景 78 面同色树冠代理）
      const buckets = new Map<string, { mats: THREE.Matrix4[]; sumX: number; sumZ: number }>();
      for (let i = 0; i < matsList.length; i++) {
        const e = matsList[i].elements;
        const key = `${Math.floor(e[12] / 120)}_${Math.floor(e[14] / 120)}`;
        let b = buckets.get(key);
        if (!b) {
          b = { mats: [], sumX: 0, sumZ: 0 };
          buckets.set(key, b);
        }
        b.mats.push(matsList[i]);
        b.sumX += e[12];
        b.sumZ += e[14];
      }

      const lodProxy = createTreeLodProxy(assetId, loaded.template);
      const cellMap = new Map<string, TreeLodCell>();
      for (const [cellKey, b] of buckets.entries()) {
        const lodInst = new THREE.InstancedMesh(lodProxy.geo, lodProxy.mat, b.mats.length);
        lodInst.name = `InstLod_${assetId}_${cellKey}`;
        lodInst.castShadow = false;
        lodInst.receiveShadow = true;
        lodInst.frustumCulled = true;
        for (let i = 0; i < b.mats.length; i++) {
          lodInst.setMatrixAt(i, b.mats[i]);
        }
        lodInst.instanceMatrix.needsUpdate = true;
        lodInst.computeBoundingSphere();
        // 保持初始可见以便首屏 renderer.compile 一次性预编译远景树着色器（随后的 updateVisibility 会立即按距离切换，杜绝漫游时首次显现同步编译卡顿！）
        lodInst.visible = true;
        stageGroup.add(lodInst);
        const cell: TreeLodCell = {
          cx: b.sumX / b.mats.length,
          cz: b.sumZ / b.mats.length,
          highMeshes: [],
          lodMesh: lodInst,
        };
        cellMap.set(cellKey, cell);
        treeLodCells.push(cell);
      }

      loaded.template.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const srcMesh = child as THREE.Mesh;
        subLocalMat.multiplyMatrices(invRootMat, srcMesh.matrixWorld);
        let matToUse = srcMesh.material;
        if (matToUse instanceof THREE.MeshStandardMaterial) {
          const mn = (matToUse.name || '').toLowerCase();
          const isBark = /bark|trunk|wood|stem/.test(mn);
          const cloned = matToUse.clone();
          const swayHeight = assetId === 'red-plum-tree' ? 5.6 : assetId === 'weeping-willow' ? 7.2 : 7.8;
          if (isBark) {
            cloned.roughness = 0.90;
            cloned.metalness = 0.0;
            cloned.envMapIntensity = 0.45;
            if (!cloned.normalMap) {
              cloned.normalMap = microGrainNormal;
              cloned.normalScale.set(0.35, 0.35);
            }
            patchFoliageMaterial(cloned, {
              swayAmp: assetId === 'weeping-willow' ? 0.16 : 0.12,
              swayHeight,
              sssStrength: 0.0,
            });
          } else {
            cloned.roughness = 0.76;
            cloned.metalness = 0.0;
            cloned.envMapIntensity = 0.58;
            cloned.side = THREE.DoubleSide;
            if (cloned.map) {
              cloned.alphaTest = 0.18;
              cloned.transparent = false;
              cloned.depthWrite = true;
            } else {
              cloned.normalMap = microGrainNormal;
              cloned.normalScale.set(0.22, 0.22);
              if (assetId === 'weeping-willow') {
                cloned.color.lerp(new THREE.Color(0x6ea848), 0.35);
              }
            }
            patchFoliageMaterial(cloned, {
              swayAmp: assetId === 'weeping-willow' ? 0.44 : 0.28,
              swayHeight,
              sssStrength: 0.72,
              sssTint: assetId === 'red-plum-tree' ? new THREE.Color(0xffd6e6) : new THREE.Color(0xdcf599),
            });
          }
          matToUse = cloned;
        }
        for (const [cellKey, b] of buckets.entries()) {
          const inst = new THREE.InstancedMesh(srcMesh.geometry, matToUse, b.mats.length);
          inst.name = `Inst_${assetId}_${srcMesh.name}_${cellKey}`;
          inst.castShadow = castShadow;
          inst.receiveShadow = true;
          inst.frustumCulled = true;
          for (let i = 0; i < b.mats.length; i++) {
            tmpMat.multiplyMatrices(b.mats[i], subLocalMat);
            inst.setMatrixAt(i, tmpMat);
          }
          inst.instanceMatrix.needsUpdate = true;
          inst.computeBoundingSphere();
          treeShadowMeshes.push(inst);
          cellMap.get(cellKey)!.highMeshes.push(inst);
          stageGroup.add(inst);
        }
      });
      continue;
    }

    loaded.template.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const srcMesh = child as THREE.Mesh;
      subLocalMat.multiplyMatrices(invRootMat, srcMesh.matrixWorld);
      let matToUse = srcMesh.material;
      if (DE_PLASTIC_PROP_IDS.has(assetId) && !Array.isArray(matToUse)) {
        matToUse = tunePropMaterial(matToUse, assetId);
      }
      const inst = new THREE.InstancedMesh(srcMesh.geometry, matToUse, matsList.length);
      inst.name = `Inst_${assetId}_${srcMesh.name}`;
      inst.castShadow = castShadow;
      inst.receiveShadow = true;
      for (let i = 0; i < matsList.length; i++) {
        tmpMat.multiplyMatrices(matsList[i], subLocalMat);
        inst.setMatrixAt(i, tmpMat);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      stageGroup.add(inst);
    });
  }

  // 全校树下柔和林荫接触阴影（1 DrawCall InstancedMesh，流畅档关实时阴影时每棵树也稳稳落地！）
  if (treeTrunks.length > 0) {
    const shadeGeo = new THREE.PlaneGeometry(1, 1);
    shadeGeo.rotateX(-Math.PI / 2);
    const shadeMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const shadeInst = new THREE.InstancedMesh(shadeGeo, shadeMat, treeTrunks.length);
    shadeInst.name = 'CampusTreeCanopyShadows';
    const shDummy = new THREE.Object3D();
    const shUp = new THREE.Vector3(0, 1, 0);
    const shNorm = new THREE.Vector3();
    treeTrunks.forEach((tr, idx) => {
      const sy = sampleGroundHeight(tr.x, tr.z);
      const hL = sampleGroundHeight(tr.x - 1.2, tr.z);
      const hR = sampleGroundHeight(tr.x + 1.2, tr.z);
      const hD = sampleGroundHeight(tr.x, tr.z - 1.2);
      const hU = sampleGroundHeight(tr.x, tr.z + 1.2);
      shNorm.set(hL - hR, 2.4, hD - hU).normalize();
      shDummy.position.set(tr.x, sy + 0.06, tr.z);
      shDummy.quaternion.setFromUnitVectors(shUp, shNorm);
      shDummy.scale.set(3.8, 1, 3.8);
      shDummy.updateMatrix();
      shadeInst.setMatrixAt(idx, shDummy.matrix);
    });
    shadeInst.instanceMatrix.needsUpdate = true;
    shadeInst.renderOrder = 1;
    stageGroup.add(shadeInst);
  }

  // 全图户外静态设施 1 DrawCall 贴地接触阴影（长椅、垃圾桶、自行车架、路灯、公交站、花坛等全部稳稳落地）
  if (propShadowSpots.length > 0) {
    const pShadeGeo = new THREE.PlaneGeometry(1, 1);
    pShadeGeo.rotateX(-Math.PI / 2);
    const pShadeMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.60,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const pShadeInst = new THREE.InstancedMesh(pShadeGeo, pShadeMat, propShadowSpots.length);
    pShadeInst.name = 'CampusPropContactShadows';
    pShadeInst.renderOrder = 1;
    pShadeInst.userData.isContactShadow = true;
    pShadeInst.userData.baseOpacity = 0.56;
    const psDummy = new THREE.Object3D();
    propShadowSpots.forEach((sp, idx) => {
      psDummy.position.set(sp.x, sp.y, sp.z);
      psDummy.rotation.set(0, sp.rotY, 0);
      psDummy.scale.set(sp.w, 1, sp.d);
      psDummy.updateMatrix();
      pShadeInst.setMatrixAt(idx, psDummy.matrix);
    });
    pShadeInst.instanceMatrix.needsUpdate = true;
    pShadeInst.computeBoundingSphere();
    stageGroup.add(pShadeInst);
  }

  // 全校主建筑群墙脚环境遮蔽（Wall-Base AO，1 DrawCall InstancedMesh，彻底告别积木悬浮贴纸感）
  {
    const buildingAoTargets: { cx: number; cz: number; bw: number; bd: number }[] = [];
    for (const b of district.buildings) {
      if (!b.footprint || b.footprint.length < 3) continue;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [px, pz] of b.footprint) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      const bw = maxX - minX;
      const bd = maxZ - minZ;
      if (DETAILED_BUILDING_IDS.has(b.id) || (bw >= 12 && bd >= 10)) {
        buildingAoTargets.push({ cx: (minX + maxX) * 0.5, cz: (minZ + maxZ) * 0.5, bw: bw + 5.2, bd: bd + 5.2 });
      }
    }
    if (buildingAoTargets.length > 0) {
      const bAoGeo = new THREE.PlaneGeometry(1, 1);
      bAoGeo.rotateX(-Math.PI / 2);
      const bAoMat = new THREE.MeshBasicMaterial({
        map: getContactShadowTexture(),
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const bAoInst = new THREE.InstancedMesh(bAoGeo, bAoMat, buildingAoTargets.length);
      bAoInst.name = 'CampusBuildingBaseAO';
      bAoInst.renderOrder = 1;
      bAoInst.userData.isContactShadow = true;
      bAoInst.userData.baseOpacity = 0.44;
      const aoDummy = new THREE.Object3D();
      buildingAoTargets.forEach((t, idx) => {
        const gy = sampleGroundHeight(t.cx, t.cz);
        aoDummy.position.set(t.cx, gy + 0.022, t.cz);
        aoDummy.rotation.set(0, 0, 0);
        aoDummy.scale.set(t.bw, 1, t.bd);
        aoDummy.updateMatrix();
        bAoInst.setMatrixAt(idx, aoDummy.matrix);
      });
      bAoInst.instanceMatrix.needsUpdate = true;
      bAoInst.computeBoundingSphere();
      stageGroup.add(bAoInst);
    }
  }

  // 辅助区域判定已在上方提前声明（复用 isOnPlazaOrWalkway）

  const dummy = new THREE.Object3D();

  // 7. 灌木花境点位采集（已彻底废弃旧纸片灌木，统一由 Poly Haven CC0 shrub-real/model.glb 3D 渲染）
  const shrubSpots: THREE.Matrix4[] = [];
  const bushZones = [
    { x0: -138, x1: -76, z0: 14, z1: 35, count: 48 },
    { x0: -138, x1: -76, z0: 42, z1: 68, count: 48 },
    { x0: -64, x1: 18, z0: 50, z1: 112, count: 90 },
    { x0: 26, x1: 72, z0: 50, z1: 108, count: 52 },
    { x0: -78, x1: 62, z0: -96, z1: -58, count: 56 },
    { x0: -185, x1: -76, z0: 78, z1: 114, count: 38 },
    { x0: 110, x1: 152, z0: -32, z1: 20, count: 32 },
    { x0: -185, x1: -115, z0: 120, z1: 205, count: 44 },
    { x0: 120, x1: 215, z0: 215, z1: 280, count: 38 },
    { x0: 315, x1: 385, z0: 155, z1: 260, count: 44 },
    { x0: 325, x1: 425, z0: -120, z1: -15, count: 38 },
    { x0: -290, x1: -215, z0: 130, z1: 215, count: 34 },
    { x0: 110, x1: 346, z0: -158, z1: 112, count: 188 },
  ];
  for (const bz of bushZones) {
    let added = 0; let tries = 0;
    while (added < bz.count && tries < bz.count * 5) {
      tries++;
      const bx = bz.x0 + rand() * (bz.x1 - bz.x0);
      const bzPos = bz.z0 + rand() * (bz.z1 - bz.z0);
      if (waterPolys.some((p) => pointInPolygon(bx, bzPos, p) || distToPolygonEdges(bx, bzPos, p) < 1.8)) continue;
      if (district.isPointInBuilding(bx, bzPos, 2.0)) continue;
      if (district.sampleBridgeHeight(bx, bzPos) !== null) continue;
      if (isOnAnyRoad(bx, bzPos, 1.8) || isOnPlazaOrWalkway(bx, bzPos)) continue;
      const by = sampleGroundHeight(bx, bzPos);
      const s = 0.85 + rand() * 0.55;
      dummy.position.set(bx, by - 0.04, bzPos);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(s * (0.9 + rand() * 0.28), s * (0.78 + rand() * 0.42), s * (0.9 + rand() * 0.28));
      dummy.updateMatrix();
      shrubSpots.push(dummy.matrix.clone());
      added++;
    }
  }

  // 8. 真实 3D 草簇采样矩阵（彻底告别不吃 IBL 的死黑纸片草）
  const grassMatrices: THREE.Matrix4[] = [];
  const grassColors: THREE.Color[] = [];
  const paletteGrass = [
    new THREE.Color(0xcce8a6),
    new THREE.Color(0xd8f0b8),
    new THREE.Color(0xb8dc92),
    new THREE.Color(0xe2f4c4),
    new THREE.Color(0xc4e29e),
  ];
  let gTries = 0;
  while (grassMatrices.length < 3600 && gTries < 22000) {
    gTries++;
    const gx = -300 + rand() * 830;
    const gz = -155 + rand() * 460;
    if (waterPolys.some((p) => pointInPolygon(gx, gz, p) || distToPolygonEdges(gx, gz, p) < 1.5)) continue;
    if (district.isPointInBuilding(gx, gz, 1.4)) continue;
    if (district.sampleBridgeHeight(gx, gz) !== null) continue;
    if (isOnAnyRoad(gx, gz, 1.35) || isOnPlazaOrWalkway(gx, gz)) continue;
    const gy = sampleGroundHeight(gx, gz);
    const gs = 0.76 + rand() * 0.44;
    dummy.position.set(gx, gy - 0.02, gz);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(gs, gs * (0.78 + rand() * 0.55), gs);
    dummy.updateMatrix();
    grassMatrices.push(dummy.matrix.clone());
    grassColors.push(paletteGrass[Math.floor(rand() * paletteGrass.length)]);
  }
  interface VegChunk {
    mesh: THREE.InstancedMesh;
    fullCount: number;
    cx: number;
    cz: number;
  }
  const grassChunks: VegChunk[] = [];
  const shrubChunks: VegChunk[] = [];
  const flowerChunks: VegChunk[] = [];

  // 8.5 过桥后药学院东岸整片无建筑空地：「百草花海」容器（100% Poly Haven CC0 真实 3D 植物，彻底零纸片花！）
  const flowerGardenGroup = new THREE.Group();
  flowerGardenGroup.name = 'EastBankFlowerGarden';
  stageGroup.add(flowerGardenGroup);
  const isValidGardenSpot = (x: number, z: number, roadPad = 1.65): boolean => {
    if (x < 106 || x > 350 || z < -162 || z > 118) return false;
    if (waterPolys.some((p) => pointInPolygon(x, z, p))) return false;
    if (district.isPointInBuilding(x, z, 2.0)) return false;
    if (district.sampleBridgeHeight(x, z) !== null) return false;
    if (isOnAnyRoad(x, z, roadPad) || isOnPlazaOrWalkway(x, z)) return false;
    return true;
  };
  const pastelGazaniaPalette = [
    new THREE.Color(0xfff5e6),
    new THREE.Color(0xffe0ec),
    new THREE.Color(0xeae0ff),
    new THREE.Color(0xfff0b8),
    new THREE.Color(0xdcf2ff),
  ];

  // (d) 药学院北侧花海入口古朴木质园门牌坊「药苑 · 百草花海」（精准位于药学院北缘，不穿墙！）
  {
    const gx = 196.5;
    const gz = -31.5;
    const gy = sampleGroundHeight(gx, gz);
    const arch = new THREE.Group();
    arch.name = 'HerbGardenArchway';
    arch.position.set(gx, gy, gz);
    arch.rotation.y = -Math.PI * 0.42; // 面向过桥及药学院西侧来路
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.82 });
    const roofTileMat = new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.72 });
    const signFaceMat = new THREE.MeshStandardMaterial({
      map: createHerbGardenSignTexture(),
      emissive: new THREE.Color(0x451a03),
      emissiveIntensity: 0.28,
      roughness: 0.45,
    });
    const postGeo = new THREE.BoxGeometry(0.28, 3.9, 0.28);
    const leftPost = new THREE.Mesh(postGeo, woodMat);
    leftPost.position.set(-2.35, 1.95, 0);
    const rightPost = new THREE.Mesh(postGeo, woodMat);
    rightPost.position.set(2.35, 1.95, 0);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.28, 0.34), woodMat);
    beam.position.set(0, 3.65, 0);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(6.3, 0.22, 1.2), roofTileMat);
    roof.position.set(0, 4.18, 0);
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.14, 0.28), woodMat);
    ridge.position.set(0, 4.35, 0);
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.95, 0.14), [
      woodMat, woodMat, woodMat, woodMat, signFaceMat, signFaceMat,
    ]);
    plaque.position.set(0, 3.18, 0);
    leftPost.castShadow = true;
    rightPost.castShadow = true;
    roof.castShadow = true;
    arch.add(leftPost, rightPost, beam, roof, ridge, plaque);
    stageGroup.add(arch);
  }

  // 8.6 东湖北桥东北真实圆形环岛 (128.0, -138.5) 打造标志性 3D「校园打卡」网红地标雕塑
  {
    const rx = 128.0;
    const rz = -138.5;
    const ry = sampleGroundHeight(rx, rz);
    const ringGroup = new THREE.Group();
    ringGroup.name = 'ILoveUjsLandmark';
    ringGroup.position.set(rx, ry, rz);

    // 贴合真实地形起伏的极坐标圆形花岗岩地台（6环 × 32扇区，与道路一致抬升 0.048m，彻底消除骑车陷轮穿模）
    {
      const rings = 6;
      const segs = 32;
      const maxR = 8.2;
      const posArr: number[] = [];
      const uvArr: number[] = [];
      const idxArr: number[] = [];
      for (let ri = 0; ri <= rings; ri++) {
        const rad = (ri / rings) * maxR;
        for (let si = 0; si <= segs; si++) {
          const ang = (si / segs) * Math.PI * 2;
          const lx = Math.cos(ang) * rad;
          const lz = Math.sin(ang) * rad;
          const wy = sampleGroundHeight(rx + lx, rz + lz) + 0.048;
          posArr.push(lx, wy - ry, lz);
          uvArr.push(lx / 4.2 + 0.5, lz / 4.2 + 0.5);
        }
      }
      const stride = segs + 1;
      for (let ri = 0; ri < rings; ri++) {
        for (let si = 0; si < segs; si++) {
          const a = ri * stride + si;
          const b = a + stride;
          const c = a + 1;
          const d = b + 1;
          idxArr.push(a, c, b, c, d, b);
        }
      }
      const padGeo = new THREE.BufferGeometry();
      padGeo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
      padGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
      padGeo.setIndex(idxArr);
      padGeo.computeVertexNormals();
      const padMesh = new THREE.Mesh(padGeo, makeGraniteMat(16, 16));
      padMesh.receiveShadow = true;
      ringGroup.add(padMesh);
      trimeshColliders.push(padMesh);
    }

    const sculp = new THREE.Group();
    sculp.position.set(0, 0.04, 0);
    sculp.rotation.y = -Math.PI * 0.25; // 面向西南跨湖桥与来路

    const baseMat = new THREE.MeshStandardMaterial({
      color: 0xe6ebf0,
      normalMap: microGrainNormal,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughness: 0.64,
      metalness: 0.04,
    });
    const whiteMat = new THREE.MeshStandardMaterial({
      color: 0xeef2f6,
      normalMap: microGrainNormal,
      normalScale: new THREE.Vector2(0.14, 0.14),
      emissive: new THREE.Color(0xdbe4ee),
      emissiveIntensity: 0.10,
      roughness: 0.58,
      metalness: 0.06,
    });
    const heartMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: new THREE.Color(0xe11d48),
      emissiveIntensity: 0.28,
      roughness: 0.20,
      metalness: 0.18,
      envMapIntensity: 1.35,
    });
    nightMaterialEntries.push({ mat: heartMat, sunset: 0.95, night: 1.85 });
    nightMaterialEntries.push({ mat: whiteMat, sunset: 0.35, night: 0.72 });

    // 阶梯式白色底座（加宽至 9.6m / 9.0m，让 校园打卡 字距更舒展）
    const plinthLow = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.32, 2.1), baseMat);
    plinthLow.position.y = 0.16;
    plinthLow.receiveShadow = true;
    const plinthTop = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.36, 1.5), baseMat);
    plinthTop.position.y = 0.50;
    plinthTop.castShadow = true;
    plinthTop.receiveShadow = true;
    sculp.add(plinthLow, plinthTop);

    // 底座正面铭牌贴图
    const pCanvas = document.createElement('canvas');
    pCanvas.width = 512;
    pCanvas.height = 64;
    const pCtx = pCanvas.getContext('2d')!;
    pCtx.fillStyle = '#1e3a5f';
    pCtx.fillRect(0, 0, 512, 64);
    pCtx.fillStyle = '#fde68a';
    pCtx.font = 'bold 24px "PingFang SC", sans-serif';
    pCtx.textAlign = 'center';
    pCtx.textBaseline = 'middle';
    pCtx.fillText('YOUTH CAMPUS · 博学 求是 明德', 256, 33);
    const pTex = new THREE.CanvasTexture(pCanvas);
    pTex.colorSpace = THREE.SRGBColorSpace;
    const pFace = new THREE.Mesh(
      new THREE.PlaneGeometry(6.0, 0.32),
      new THREE.MeshBasicMaterial({ map: pTex })
    );
    pFace.position.set(0, 0.49, 0.76);
    sculp.add(pFace);

    const addBar = (bx: number, by: number, bw: number, bh: number, bd = 0.34, mat = whiteMat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
      m.position.set(bx, by, 0);
      m.castShadow = true;
      sculp.add(m);
    };
    const y0 = 0.68;
    // 字母 I
    addBar(-3.55, y0 + 1.0, 0.42, 2.0);
    addBar(-3.55, y0 + 1.88, 0.92, 0.28);
    addBar(-3.55, y0 + 0.14, 0.92, 0.28);

    // 正中立体大红心 ❤️（真实心形曲线挤压几何体）
    const hShape = new THREE.Shape();
    hShape.moveTo(0, -0.78);
    hShape.bezierCurveTo(-0.25, -0.52, -1.02, -0.02, -1.02, 0.46);
    hShape.bezierCurveTo(-1.02, 0.96, -0.35, 1.06, 0, 0.62);
    hShape.bezierCurveTo(0.35, 1.06, 1.02, 0.96, 1.02, 0.46);
    hShape.bezierCurveTo(1.02, -0.02, 0.25, -0.52, 0, -0.78);
    const hGeo = new THREE.ExtrudeGeometry(hShape, {
      depth: 0.46,
      bevelEnabled: true,
      bevelThickness: 0.10,
      bevelSize: 0.08,
      bevelSegments: 2,
    });
    hGeo.center();
    const heartMesh = new THREE.Mesh(hGeo, heartMat);
    heartMesh.position.set(-1.68, y0 + 1.02, 0);
    heartMesh.scale.setScalar(1.02);
    heartMesh.castShadow = true;
    sculp.add(heartMesh);

    // 字母 U
    addBar(0.25, y0 + 1.08, 0.34, 1.84);
    addBar(1.18, y0 + 1.08, 0.34, 1.84);
    addBar(0.715, y0 + 0.16, 1.27, 0.32);

    // 字母 J
    addBar(2.38, y0 + 1.08, 0.34, 1.84);
    addBar(2.10, y0 + 0.16, 0.86, 0.32);
    addBar(1.82, y0 + 0.44, 0.30, 0.56);

    // 字母 S
    addBar(3.56, y0 + 1.84, 1.16, 0.32);
    addBar(3.56, y0 + 1.02, 1.12, 0.30);
    addBar(3.56, y0 + 0.16, 1.16, 0.32);
    addBar(3.14, y0 + 1.44, 0.32, 0.72);
    addBar(3.98, y0 + 0.58, 0.32, 0.72);

    ringGroup.add(sculp);
    stageGroup.add(ringGroup);
    boxColliders.push({
      cx: rx,
      cy: ry + 1.35,
      cz: rz,
      hx: 4.5,
      hy: 1.35,
      hz: 0.95,
      rotY: -Math.PI * 0.25,
    });
  }

  // 8.7 实景精建「机械学院广场」（严格对照 sat_mech_phar.png：北接机械楼前庭大台阶，南含 R=20m 圆形中心广场、同心拼花、精密齿轮主雕塑与四向弧形石凳花池！）
  {
    const mpGroup = new THREE.Group();
    mpGroup.name = 'MechanicalCollegePlaza';

    // (a) 机械楼南前缓坡花岗岩接驳广场（无缝衔接机械楼下广场 z=134 至中心圆形广场 z=152）
    const upperApron = buildTerrainPlaza(312.0, 141.0, 68.0, 26.0, 0.06, sampleGroundHeight, makeGraniteMat(68, 26));
    upperApron.name = 'MechPlazaUpperApron';
    mpGroup.add(upperApron);
    trimeshColliders.push(upperApron);

    // (b) 中心圆形花岗岩大广场（(322, 162), R = 20.5m，同心圆拼花地坪 + 实体 Trimesh 防下陷）
    const cx = 322.0;
    const cz = 162.0;
    const baseY = sampleGroundHeight(cx, cz);
    const circleDisk = new THREE.Mesh(new THREE.CylinderGeometry(20.6, 21.4, 0.44, 48), makeGraniteMat(42, 42));
    circleDisk.position.set(cx, baseY - 0.16, cz);
    circleDisk.receiveShadow = true;
    circleDisk.name = 'MechPlazaCircleDisk';
    mpGroup.add(circleDisk);
    trimeshColliders.push(circleDisk);

    // 同心深灰花岗岩装饰拼花环带（R = 15.2m 与 R = 9.2m）
    for (const [rIn, rOut] of [[14.5, 15.6], [8.6, 9.4], [19.6, 20.5]] as [number, number][]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(rIn, rOut, 48), darkInlayMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(cx, baseY + 0.072, cz);
      ring.receiveShadow = true;
      mpGroup.add(ring);
    }

    // (c) 中心圆形花坛与「机械之魂 · 精密双齿轮」金属主题雕塑（sat_mech_phar.png 广场圆心标志！）
    const soilMat = new THREE.MeshStandardMaterial({ color: 0x4b3b2c, roughness: 0.96 });
    const leafClusterTex = createLeafClusterTexture();
    const planterBushGeo = createLayeredBushGeometry();
    const islandCurb = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.65, 0.56, 36), lightCurbMat);
    islandCurb.position.set(cx, baseY + 0.28, cz);
    islandCurb.castShadow = true;
    islandCurb.receiveShadow = true;
    const islandSoil = new THREE.Mesh(new THREE.CylinderGeometry(3.85, 3.85, 0.58, 32), soilMat);
    islandSoil.position.set(cx, baseY + 0.28, cz);
    mpGroup.add(islandCurb, islandSoil);
    // 环形亮丽真叶花簇环带（使用多层镂空叶片几何 + 绯红/金黄/翠绿三色交错，彻底摒弃塑料光环！）
    const mechFloralRedMat = new THREE.MeshStandardMaterial({
      color: 0xd9384e, map: leafClusterTex, alphaTest: 0.42, roughness: 0.84, side: THREE.DoubleSide,
    });
    const mechFloralGoldMat = new THREE.MeshStandardMaterial({
      color: 0xebb02a, map: leafClusterTex, alphaTest: 0.42, roughness: 0.84, side: THREE.DoubleSide,
    });
    const mechFloralLeafMat = new THREE.MeshStandardMaterial({
      color: 0x4b873d, map: leafClusterTex, alphaTest: 0.42, roughness: 0.86, side: THREE.DoubleSide,
    });
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const rad = i % 2 === 0 ? 3.25 : 2.35;
      const matPick = i % 3 === 0 ? mechFloralRedMat : i % 3 === 1 ? mechFloralGoldMat : mechFloralLeafMat;
      const tuft = new THREE.Mesh(planterBushGeo, matPick);
      tuft.position.set(cx + Math.cos(a) * rad, baseY + 0.46, cz + Math.sin(a) * rad);
      tuft.rotation.y = a + i * 0.7;
      tuft.scale.set(0.72, 0.56, 0.72);
      mpGroup.add(tuft);
    }

    // 中心八角花岗岩基座 + 拉丝不锈钢/青铜精密咬合双齿轮雕塑（高 5.1m）
    const pedBase = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.75, 1.35, 8), darkInlayMat);
    pedBase.position.set(cx, baseY + 1.05, cz);
    pedBase.castShadow = true;
    mpGroup.add(pedBase);
    const steelSculptMat = new THREE.MeshStandardMaterial({ color: 0xd0d7df, roughness: 0.26, metalness: 0.86 });
    const bronzeSculptMat = new THREE.MeshStandardMaterial({ color: 0xc5923e, roughness: 0.30, metalness: 0.82 });
    const buildGearRing = (radius: number, tube: number, teeth: number, mat: THREE.Material): THREE.Group => {
      const gg = new THREE.Group();
      const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 12, 32), mat);
      rim.castShadow = true;
      gg.add(rim);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.26, radius * 0.26, tube * 1.6, 16), mat);
      hub.rotation.x = Math.PI / 2;
      gg.add(hub);
      for (let t = 0; t < teeth; t++) {
        const ang = (t / teeth) * Math.PI * 2;
        const tooth = new THREE.Mesh(new THREE.BoxGeometry(tube * 1.45, tube * 1.6, tube * 1.45), mat);
        tooth.position.set(Math.cos(ang) * (radius + tube * 0.9), Math.sin(ang) * (radius + tube * 0.9), 0);
        tooth.rotation.z = ang;
        tooth.castShadow = true;
        gg.add(tooth);
      }
      for (let s = 0; s < 4; s++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(radius * 1.9, tube * 0.65, tube * 0.65), mat);
        spoke.rotation.z = (s / 4) * Math.PI;
        gg.add(spoke);
      }
      return gg;
    };
    const bigGear = buildGearRing(1.38, 0.16, 14, steelSculptMat);
    bigGear.position.set(cx - 0.45, baseY + 3.25, cz);
    bigGear.rotation.y = 0.22;
    const smallGear = buildGearRing(0.86, 0.13, 10, bronzeSculptMat);
    smallGear.position.set(cx + 1.25, baseY + 4.05, cz - 0.28);
    smallGear.rotation.y = 0.22;
    smallGear.rotation.z = 0.32;
    mpGroup.add(bigGear, smallGear);
    boxColliders.push({ cx, cy: baseY + 2.2, cz, hx: 4.3, hy: 2.2, hz: 4.3, rotY: 0 });

    // (d) 环绕中心圆盘的四向弧形花池与休憩石凳（R = 11.4m，精准呼应 sat_mech_phar.png 的四段圆弧！）
    const benchWoodMat = new THREE.MeshStandardMaterial({ color: 0x7c5636, roughness: 0.72 });
    const hedgeBoxMat = new THREE.MeshStandardMaterial({ color: 0x2f5e2c, roughness: 0.88 });
    for (let q = 0; q < 4; q++) {
      const baseAng = q * (Math.PI * 0.5) + Math.PI * 0.25;
      for (let s = -2; s <= 2; s++) {
        const ang = baseAng + s * 0.16;
        const bx = cx + Math.cos(ang) * 11.4;
        const bz = cz + Math.sin(ang) * 11.4;
        const yaw = -ang + Math.PI * 0.5;
        const curb = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.48, 1.25), lightCurbMat);
        curb.position.set(bx, baseY + 0.28, bz);
        curb.rotation.y = yaw;
        curb.receiveShadow = true;
        curb.castShadow = true;
        const seat = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.08, 0.46), benchWoodMat);
        seat.position.set(bx - Math.cos(ang) * 0.42, baseY + 0.54, bz - Math.sin(ang) * 0.42);
        seat.rotation.y = yaw;
        const hedge = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.42, 0.65), hedgeBoxMat);
        hedge.position.set(bx + Math.cos(ang) * 0.22, baseY + 0.70, bz + Math.sin(ang) * 0.22);
        hedge.rotation.y = yaw;
        mpGroup.add(curb, seat, hedge);
      }
    }

    // (e) 四向连通步道：西斜穿绿荫道精准接钟灵路、南精准接玉带路支线、东精准接东支路（全部压于沥青路面下层 0.044m 且写入 Trimesh！）
    const mechPaths: { pts: Point2D[]; w: number }[] = [
      { pts: [[240.0, 152.0], [268.0, 158.0], [302.5, 162.0]], w: 5.2 },
      { pts: [[322.0, 181.5], [323.5, 194.0], [324.5, 204.8]], w: 7.2 },
      { pts: [[341.5, 162.0], [356.0, 159.0], [368.0, 156.0]], w: 5.4 },
    ];
    // 合批机械学院广场的 120+ 个装饰网格（花簇/齿轮/长椅/花池）为 ~9 次 DrawCall，同时保留广场地板与步道独立 Trimesh 碰撞！
    const mechColliderExclude = new Set<THREE.Object3D>([upperApron, circleDisk]);
    for (const mp of mechPaths) {
      const msh = buildRoadRibbon(mp.pts, mp.w, 0.044, sampleGroundHeight, footwayMat, 4.0);
      if (msh) {
        mpGroup.add(msh);
        mechColliderExclude.add(msh);
        trimeshColliders.push(msh);
      }
    }
    mergeStaticGroupByMaterial(mpGroup, {
      exclude: mechColliderExclude,
      namePrefix: 'MechPlazaDecor',
    });

    stageGroup.add(mpGroup);
  }

  // 9. 东湖/双湖/景观河滨水自然散开菖蒲水草簇（5 片微弯外张叶丛合批，彻底告别直挺绿筷子！）
  const reedParts: THREE.BufferGeometry[] = [];
  for (let bi = 0; bi < 5; bi++) {
    const ang = (bi / 5) * Math.PI * 2 + 0.25;
    const h = 0.72 + (bi % 3) * 0.16;
    const blade = new THREE.ConeGeometry(0.032, h, 3, 1);
    blade.translate(0, h * 0.5, 0);
    blade.rotateZ(0.18 + (bi % 2) * 0.12);
    blade.rotateY(ang);
    blade.translate(Math.cos(ang) * 0.08, 0, Math.sin(ang) * 0.08);
    reedParts.push(blade.index ? blade.toNonIndexed() : blade);
  }
  const reedGeo = mergeGeometries(reedParts, false)!;
  reedParts.forEach((g) => g.dispose());
  const reedMat = new THREE.MeshStandardMaterial({ color: 0x456334, roughness: 0.92, metalness: 0.0 });
  const reedMatrices: THREE.Matrix4[] = [];

  for (const w of district.waters) {
    if (!NEAR_WATER_IDS.has(w.id)) continue;
    const pts = w.footprint;
    const lakeWaterY = district.getWaterYForLake(w.id);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[1] + b[1]) * 0.5;
      if (mx < -220 || mx > 460 || mz < -105 || mz > 340) continue;
      if (district.sampleBridgeHeight(mx, mz) !== null) continue;
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (segLen < 0.8) continue;
      let inX = -(b[1] - a[1]) / segLen;
      let inZ = (b[0] - a[0]) / segLen;
      if (!pointInPolygon(mx + inX * 0.45, mz + inZ * 0.45, pts)) {
        inX = -inX;
        inZ = -inZ;
      }

      // 滨水芦苇丛（收于条石驳岸内侧浅水区 0.5~1.3m，绝不长在陆地草坪上）
      const reedCount = Math.max(2, Math.min(8, Math.floor(segLen / 2.6)));
      for (let k = 0; k < reedCount && reedMatrices.length < 520; k++) {
        const t = rand();
        const inset = 0.55 + rand() * 0.75;
        const rx = a[0] + (b[0] - a[0]) * t + inX * inset;
        const rz = a[1] + (b[1] - a[1]) * t + inZ * inset;
        if (district.sampleBridgeHeight(rx, rz) !== null) continue;
        // 避开桥梁两端 4.2m 范围，杜绝零散水草紧贴桥墩与驳岸石墙穿出
        if (
          district.bridges.some(
            (br) =>
              Math.hypot(rx - br.westEnd[0], rz - br.westEnd[1]) < 4.2 ||
              Math.hypot(rx - br.eastEnd[0], rz - br.eastEnd[1]) < 4.2
          )
        ) {
          continue;
        }
        dummy.position.set(rx, lakeWaterY - 0.18, rz);
        dummy.rotation.set((rand() - 0.5) * 0.22, rand() * Math.PI * 2, (rand() - 0.5) * 0.22);
        const hScale = 0.72 + rand() * 0.68;
        dummy.scale.set(1.0, hScale, 1.0);
        dummy.updateMatrix();
        reedMatrices.push(dummy.matrix.clone());
      }
    }
  }

  if (reedMatrices.length > 0) {
    const instReed = new THREE.InstancedMesh(reedGeo, reedMat, reedMatrices.length);
    reedMatrices.forEach((m, i) => instReed.setMatrixAt(i, m));
    stageGroup.add(instReed);
  }

  // 80+ 盏街道与庭院灯地面柔和暖光光池 + 灯头光晕（仅 2 次 DrawCall，0 帧损！）
  const poolTex = createWarmLightPoolTexture();
  const poolGeo = new THREE.PlaneGeometry(11.5, 11.5);
  poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lampPoolsMesh = new THREE.InstancedMesh(poolGeo, poolMat, Math.max(1, lampAnchors.length));
  lampPoolsMesh.name = 'CampusNightLightPools';
  lampPoolsMesh.visible = false;

  const haloGeo = new THREE.SphereGeometry(0.68, 8, 6);
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xffd280,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lampHalosMesh = new THREE.InstancedMesh(haloGeo, haloMat, Math.max(1, lampHaloAnchors.length));
  lampHalosMesh.name = 'CampusNightLampHalos';
  lampHalosMesh.visible = false;

  const lm = new THREE.Object3D();
  lampAnchors.forEach(([lx, ly, lz], i) => {
    lm.position.set(lx, ly + 0.13, lz);
    lm.rotation.set(0, 0, 0);
    lm.scale.set(1, 1, 1);
    lm.updateMatrix();
    lampPoolsMesh.setMatrixAt(i, lm.matrix);
  });
  lampHaloAnchors.forEach(([hx, hy, hz], i) => {
    lm.position.set(hx, hy, hz);
    lm.rotation.set(0, 0, 0);
    lm.scale.set(1, 1, 1);
    lm.updateMatrix();
    lampHalosMesh.setMatrixAt(i, lm.matrix);
  });
  stageGroup.add(lampPoolsMesh, lampHalosMesh);

  const setLightMode = (mode: 'day' | 'sunset' | 'night'): void => {
    const k = mode === 'night' ? 1.0 : mode === 'sunset' ? 0.38 : 0.0;
    streetLampHeadMat.emissiveIntensity = mode === 'night' ? 4.8 : mode === 'sunset' ? 2.2 : 0.18;

    const showPools = k > 0;
    lampPoolsMesh.visible = showPools;
    lampHalosMesh.visible = showPools;
    poolMat.opacity = mode === 'night' ? 0.72 : mode === 'sunset' ? 0.32 : 0;
    haloMat.opacity = mode === 'night' ? 0.52 : mode === 'sunset' ? 0.24 : 0;

    const winInt = mode === 'night' ? 1.25 : mode === 'sunset' ? 0.45 : 0;
    for (const fm of Object.values(zoneFacadeMats)) fm.emissiveIntensity = winInt;
    sanshanWallMat.emissiveIntensity = winInt;

    const landmarkFn = landmarkColleges.userData.setNightFactor as ((v: number) => void) | undefined;
    landmarkFn?.(k);

    for (const entry of nightMaterialEntries) {
      entry.mat.emissiveIntensity =
        mode === 'night' ? entry.night : mode === 'sunset' ? entry.sunset : (entry.day ?? 0);
    }
  };

  let stageQuality: QualityTier = initialQuality;
  let currentWindTarget = initialQuality === 'low' ? 0.0 : initialQuality === 'medium' ? 0.25 : 0.72;
  let ensureVegForTier: (level: QualityTier) => void = () => {};

  // 后台异步加载 6 套 100% Poly Haven CC0 真实 3D 植物（3A 法线向上柔化 + GPU 风场 + PBR 环境光，彻底零黑面零纸片！）
  {
    const vegLoader = createSharedGltfLoader();
    const prepVegMesh = (
      root: THREE.Object3D,
      swayAmp: number,
      swayHeight: number,
      sssTintHex: number,
      upWeight = 0.78,
      baseColorHex = 0xffffff
    ): { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial } | null => {
      let found: THREE.Mesh | null = null;
      root.traverse((o) => {
        if (!found && (o as THREE.Mesh).isMesh) found = o as THREE.Mesh;
      });
      if (!found) return null;
      root.updateMatrixWorld(true);
      const fm = found as THREE.Mesh;
      const geo = fm.geometry.clone();
      // 关键修复：应用 glTF Meshopt 量化节点的世界变换（否则缩放 0.21~0.90 丢失，花草放大 2.5~5 倍溢到路中央！）
      geo.applyMatrix4(fm.matrixWorld);
      geo.computeBoundingBox();
      if (geo.boundingBox && Math.abs(geo.boundingBox.min.y) > 0.002) {
        geo.translate(0, -geo.boundingBox.min.y, 0);
      }
      // 关键 3A 技巧：顶点法线向上柔化，彻底消灭背光叶片黑成煤炭！
      smoothVegetationNormals(geo, upWeight);
      const rawMat = (Array.isArray(fm.material) ? fm.material[0] : fm.material) as THREE.MeshStandardMaterial;
      const mat = rawMat.clone();
      mat.color.setHex(baseColorHex);
      mat.alphaTest = 0.36;
      mat.transparent = false;
      mat.depthWrite = true;
      mat.side = THREE.DoubleSide;
      mat.roughness = 0.78;
      mat.metalness = 0.0;
      mat.envMapIntensity = 0.68;
      patchFoliageMaterial(mat, {
        swayAmp,
        swayHeight,
        sssStrength: 0.68,
        sssTint: new THREE.Color(sssTintHex),
      });
      return { geo, mat };
    };

    // 自然花海簇状群落分布（彻底告别均匀撒胡椒面：按品种生成重叠色带花境）
    interface DriftCenter {
      cx: number;
      cz: number;
      radius: number;
      species: number; // 0=meadow, 1=periwinkle, 2=dandelion, 3=celandine
      inGarden: boolean;
    }
    const driftCenters: DriftCenter[] = [];
    {
      const rDrift = seededRandom(20261222);
      // 约 36 个东岸百草花海主簇心
      let gTries = 0;
      while (driftCenters.filter((c) => c.inGarden).length < 36 && gTries < 600) {
        gTries++;
        const cx = 110 + rDrift() * 234;
        const cz = -154 + rDrift() * 264;
        if (!isValidGardenSpot(cx, cz, 2.2)) continue;
        driftCenters.push({
          cx,
          cz,
          radius: 2.5 + rDrift() * 3.7,
          species: driftCenters.length % 4,
          inGarden: true,
        });
      }
      // 约 10 个图书馆南北花境簇心
      let lTries = 0;
      while (driftCenters.filter((c) => !c.inGarden).length < 10 && lTries < 300) {
        lTries++;
        const cx = -60 + rDrift() * 120;
        const cz = rDrift() < 0.5 ? -92 + rDrift() * 30 : 70 + rDrift() * 38;
        if (waterPolys.some((p) => pointInPolygon(cx, cz, p))) continue;
        if (district.isPointInBuilding(cx, cz, 2.2)) continue;
        if (district.sampleBridgeHeight(cx, cz) !== null) continue;
        if (isOnAnyRoad(cx, cz, 2.2) || isOnPlazaOrWalkway(cx, cz)) continue;
        driftCenters.push({
          cx,
          cz,
          radius: 2.5 + rDrift() * 3.2,
          species: driftCenters.length % 4,
          inGarden: false,
        });
      }
    }

    const nextVegFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const scatterClusteredDriftsAsync = async (
      speciesId: number,
      count: number,
      seed: number,
      minScale: number,
      maxScale: number
    ): Promise<THREE.Matrix4[]> => {
      const rLocal = seededRandom(seed);
      const fDummy = new THREE.Object3D();
      const list: THREE.Matrix4[] = [];
      // 白屈菜作为全花海地被衬底共享所有簇心；其余品种聚焦各自专属簇心 + 少量伴生簇
      const pool =
        speciesId === 3
          ? driftCenters
          : driftCenters.filter((c, i) => c.species === speciesId || (i + speciesId) % 5 === 0);
      const activePool = pool.length > 0 ? pool : driftCenters;
      if (activePool.length === 0) return list;

      let tries = 0;
      const maxTries = count * 12;
      let sliceStart = performance.now();
      while (list.length < count && tries < maxTries) {
        tries++;
        if ((tries & 63) === 0 && performance.now() - sliceStart >= 3.5) {
          await nextVegFrame();
          sliceStart = performance.now();
        }
        const center = activePool[Math.floor(rLocal() * activePool.length)];
        const ang = rLocal() * Math.PI * 2;
        const rad = center.radius * Math.pow(rLocal(), 0.72);
        const fx = center.cx + Math.cos(ang) * rad;
        const fz = center.cz + Math.sin(ang) * rad;
        if (center.inGarden) {
          if (!isValidGardenSpot(fx, fz, 1.8)) continue;
        } else {
          if (waterPolys.some((p) => pointInPolygon(fx, fz, p))) continue;
          if (district.isPointInBuilding(fx, fz, 1.8)) continue;
          if (district.sampleBridgeHeight(fx, fz) !== null) continue;
          if (isOnAnyRoad(fx, fz, 1.8) || isOnPlazaOrWalkway(fx, fz)) continue;
        }
        const fy = sampleGroundHeight(fx, fz);
        const sc = minScale + rLocal() * (maxScale - minScale);
        fDummy.position.set(fx, fy - 0.02, fz);
        fDummy.rotation.set(0, rLocal() * Math.PI * 2, 0);
        fDummy.scale.set(sc, sc * (0.86 + rLocal() * 0.32), sc);
        fDummy.updateMatrix();
        list.push(fDummy.matrix.clone());
      }
      return list;
    };

    const shuffleInPlace = <T,>(arr: T[], seed: number): void => {
      const rs = seededRandom(seed);
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rs() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
    };

    const applyVegQualityCounts = (level: QualityTier): void => {
      const mobScale = isMobile ? 0.55 : 1.0;
      const grassRatio = (level === 'low' ? 0 : level === 'medium' ? 0.25 : level === 'high' ? 0.60 : 1.0) * mobScale;
      for (const ch of grassChunks) {
        ch.mesh.count = level === 'low' ? 0 : Math.max(1, Math.round(ch.fullCount * grassRatio));
        if (level === 'low') ch.mesh.visible = false;
      }
      const shrubRatio = (level === 'low' ? 0.19 : level === 'medium' ? 0.43 : level === 'high' ? 0.74 : 1.0) * mobScale;
      for (const ch of shrubChunks) {
        ch.mesh.count = Math.max(1, Math.round(ch.fullCount * shrubRatio));
      }
      const flowerRatio = (level === 'low' ? 0.25 : level === 'medium' ? 0.48 : level === 'high' ? 0.75 : 1.0) * mobScale;
      for (const ch of flowerChunks) {
        ch.mesh.count = Math.max(1, Math.round(ch.fullCount * flowerRatio));
      }
    };

    const buildChunkedVeg = (
      baseName: string,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      mats: THREE.Matrix4[],
      colors: THREE.Color[] | null,
      parent: THREE.Object3D,
      targetChunks: VegChunk[],
      cellSize = 110
    ): void => {
      if (mats.length === 0) return;
      const buckets = new Map<string, { mats: THREE.Matrix4[]; cols: THREE.Color[]; sumX: number; sumZ: number }>();
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        const x = m.elements[12];
        const z = m.elements[14];
        const key = `${Math.floor(x / cellSize)}_${Math.floor(z / cellSize)}`;
        let b = buckets.get(key);
        if (!b) {
          b = { mats: [], cols: [], sumX: 0, sumZ: 0 };
          buckets.set(key, b);
        }
        b.mats.push(m);
        b.sumX += x;
        b.sumZ += z;
        if (colors) b.cols.push(colors[i]);
      }
      for (const [k, b] of buckets.entries()) {
        const inst = new THREE.InstancedMesh(geo, mat, b.mats.length);
        inst.name = `${baseName}_${k}`;
        for (let i = 0; i < b.mats.length; i++) {
          inst.setMatrixAt(i, b.mats[i]);
          if (colors) inst.setColorAt(i, b.cols[i]);
        }
        if (colors && inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere();
        inst.frustumCulled = true;
        inst.receiveShadow = true;
        inst.castShadow = false;
        parent.add(inst);
        targetChunks.push({
          mesh: inst,
          fullCount: b.mats.length,
          cx: b.sumX / b.mats.length,
          cz: b.sumZ / b.mats.length,
        });
      }
    };

    // 分级按需分帧流式加载 Poly Haven 3D 植被（串行错峰挂载 + 3.5ms 时间片撒点，彻底杜绝后台植被就绪瞬间的阵发卡死！）
    const vegLoaded = new Set<string>();
    let vegQueue: Promise<void> = Promise.resolve();
    ensureVegForTier = (level: QualityTier): void => {
      const wantShrub = true;
      const wantPrimaryFlower = !(isMobile && level === 'low');
      const wantFullVeg = level !== 'low';

      const loadOnce = (key: string, url: string, onReady: (sceneObj: THREE.Group) => Promise<void> | void) => {
        if (vegLoaded.has(key)) return;
        vegLoaded.add(key);
        const dlPromise = vegLoader.loadAsync(withAssetVer(url)).catch(() => null);
        vegQueue = vegQueue.then(async () => {
          const gltf = await dlPromise;
          if (!gltf) return;
          await nextVegFrame();
          await onReady(gltf.scene);
          applyVegQualityCounts(stageQuality);
          await nextVegFrame();
        });
      };

      if (wantShrub && shrubSpots.length > 0) {
        loadOnce('shrub', '/spatial-assets/vegetation/shrub-real/model.glb', (sc) => {
          const veg = prepVegMesh(sc, 0.14, 0.82, 0xd8f5a6, 0.68, 0xf2f7ec);
          if (veg) {
            const shuffledShrubs = shrubSpots.slice();
            shuffleInPlace(shuffledShrubs, 77331);
            buildChunkedVeg('PolyHavenRealShrubs', veg.geo, veg.mat, shuffledShrubs, null, stageGroup, shrubChunks, 110);
          }
        });
      }
      if (wantPrimaryFlower) {
        loadOnce('meadow', '/spatial-assets/vegetation/meadow-flower/model.glb', async (sc) => {
          const veg = prepVegMesh(sc, 0.14, 0.56, 0xfff0d0, 0.78, 0xffffff);
          if (veg) {
            const mats = await scatterClusteredDriftsAsync(0, isMobile ? 800 : 1400, 11223, 0.78, 1.18);
            shuffleInPlace(mats, 11225);
            if (mats.length > 0) {
              const rCol = seededRandom(11229);
              const cols = mats.map(() => pastelGazaniaPalette[Math.floor(rCol() * pastelGazaniaPalette.length)]);
              buildChunkedVeg('PolyHavenGazaniaMeadow', veg.geo, veg.mat, mats, cols, flowerGardenGroup, flowerChunks, 110);
            }
          }
        });
      }
      if (wantFullVeg) {
        if (grassMatrices.length > 0) {
          loadOnce('grass', '/spatial-assets/vegetation/grass-tuft-real/model.glb', (sc) => {
            const veg = prepVegMesh(sc, 0.16, 0.45, 0xd8f596, 0.80, 0xd8f0b8);
            if (veg) {
              const pickedIdx = grassMatrices.map((_, i) => i);
              shuffleInPlace(pickedIdx, 90210);
              const cap = Math.min(isMobile ? 1600 : 3000, pickedIdx.length);
              const gMats: THREE.Matrix4[] = [];
              const gCols: THREE.Color[] = [];
              for (let i = 0; i < cap; i++) {
                const srcI = pickedIdx[i];
                gMats.push(grassMatrices[srcI]);
                gCols.push(grassColors[srcI]);
              }
              buildChunkedVeg('PolyHavenRealGrass', veg.geo, veg.mat, gMats, gCols, stageGroup, grassChunks, 110);
            }
          });
        }
        loadOnce('periwinkle', '/spatial-assets/vegetation/periwinkle-flower/model.glb', async (sc) => {
          const veg = prepVegMesh(sc, 0.14, 0.52, 0xffd6e6, 0.78, 0xf7f2f5);
          if (veg) {
            const mats = await scatterClusteredDriftsAsync(1, isMobile ? 480 : 850, 44912, 0.88, 1.28);
            shuffleInPlace(mats, 44915);
            buildChunkedVeg('PolyHavenPeriwinkleFlowers', veg.geo, veg.mat, mats, null, flowerGardenGroup, flowerChunks, 110);
          }
        });
        loadOnce('dandelion', '/spatial-assets/vegetation/dandelion-flower/model.glb', async (sc) => {
          const veg = prepVegMesh(sc, 0.12, 0.40, 0xfff0a6, 0.85, 0xf0f7d8);
          if (veg) {
            const mats = await scatterClusteredDriftsAsync(2, isMobile ? 400 : 700, 88213, 0.88, 1.28);
            shuffleInPlace(mats, 88217);
            buildChunkedVeg('PolyHavenDandelionFlowers', veg.geo, veg.mat, mats, null, flowerGardenGroup, flowerChunks, 110);
          }
        });
        loadOnce('celandine', '/spatial-assets/vegetation/celandine-flower/model.glb', async (sc) => {
          const veg = prepVegMesh(sc, 0.13, 0.44, 0xe6f299, 0.82, 0xeef5d8);
          if (veg) {
            const mats = await scatterClusteredDriftsAsync(3, isMobile ? 500 : 900, 66719, 0.88, 1.30);
            shuffleInPlace(mats, 66723);
            buildChunkedVeg('PolyHavenCelandineGroundcover', veg.geo, veg.mat, mats, null, flowerGardenGroup, flowerChunks, 110);
          }
        });
      }
    };
    ensureVegForTier(initialQuality);
  }

  const updateVisibility = (playerPos: THREE.Vector3): void => {
    const isLow = stageQuality === 'low';
    if (libraryInteriorGroup) {
      const dx = playerPos.x;
      const dz = playerPos.z + 6;
      const dSq = dx * dx + dz * dz;
      const libEnter = isLow ? 50 : stageQuality === 'ultra' ? 88 : 70;
      const libExit = isLow ? 58 : stageQuality === 'ultra' ? 102 : 82;
      const showLib = libraryInteriorGroup.visible ? dSq <= libExit * libExit : dSq < libEnter * libEnter;
      if (libraryInteriorGroup.visible !== showLib) {
        libraryInteriorGroup.visible = showLib;
      }
    }
    const showGarden = isLow
      ? (flowerGardenGroup.visible
          ? playerPos.x >= 45 && playerPos.x <= 395 && playerPos.z >= -175 && playerPos.z <= 145
          : playerPos.x >= 55 && playerPos.x <= 385 && playerPos.z >= -170 && playerPos.z <= 135)
      : (flowerGardenGroup.visible ? playerPos.x >= 10 : playerPos.x >= 22);
    if (flowerGardenGroup.visible !== showGarden) {
      flowerGardenGroup.visible = showGarden;
    }

    let inSanshanIndoorLow = false;
    if (sanshanDetailProps.length > 0 || sanshanFloorDesks.length > 0) {
      const sdx = playerPos.x - 473.54;
      const sdz = playerPos.z - 215.69;
      const sdSq = sdx * sdx + sdz * sdz;
      const sEnter = isLow ? 80 : stageQuality === 'ultra' ? 160 : 130;
      const sExit = isLow ? 95 : stageQuality === 'ultra' ? 178 : 145;
      if (sanshanDetailProps.length > 0) {
        const curVis = sanshanDetailProps[0].visible;
        const showSanshanProps = curVis ? sdSq <= sExit * sExit : sdSq < sEnter * sEnter;
        if (curVis !== showSanshanProps) {
          for (const p of sanshanDetailProps) p.visible = showSanshanProps;
        }
      }
      // 三山楼按楼层剔除课桌椅：仅渲染当前层（low 距离 > 45m 全隐，近处仅 curFl 或楼梯过渡 ±1 层）
      const deskRadius = isLow ? 45 : 95;
      const nearDesks = sdSq <= deskRadius * deskRadius;
      const baseY = sanshanTransform ? sanshanTransform.y : 0;
      const relY = playerPos.y - baseY;
      const curFl = Math.max(0, Math.min(4, Math.floor((relY - 0.2) / 3.60)));
      for (let fl = 0; fl < sanshanFloorDesks.length; fl++) {
        const showFl = nearDesks && (isLow ? Math.abs(fl - curFl) <= 0 : Math.abs(fl - curFl) <= 1);
        for (const inst of sanshanFloorDesks[fl]) {
          if (inst.visible !== showFl) inst.visible = showFl;
        }
      }
      if (isLow && sanshanTransform && sdSq <= 55 * 55) {
        const cos = Math.cos(sanshanTransform.rotY);
        const sin = Math.sin(sanshanTransform.rotY);
        const lx = sdx * cos - sdz * sin;
        const lz = sdx * sin + sdz * cos;
        inSanshanIndoorLow = Math.abs(lx) <= 46.5 && Math.abs(lz) <= 16.5;
      }
    }
    // 2 级双模 Tree LOD 距离切换：普通 PC 流畅档保持 165m 精细真树，手机与老核显 PC 收紧至 110m 保障 60 FPS！
    const compactLowNow = isMobile || compactLowBudget;
    const treeHighDist = isLow
      ? (compactLowNow ? 108 : 165)
      : stageQuality === 'medium'
        ? 210
        : stageQuality === 'high'
          ? 295
          : 440;
    const treeHighDistSq = treeHighDist * treeHighDist;
    for (const cell of treeLodCells) {
      const dx = cell.cx - playerPos.x;
      const dz = cell.cz - playerPos.z;
      const useHigh = dx * dx + dz * dz <= treeHighDistSq;
      if (cell.lodMesh.visible === useHigh) {
        cell.lodMesh.visible = !useHigh;
        for (const hm of cell.highMeshes) hm.visible = useHigh;
      }
    }

    // 远景建筑超细窗梃/百叶/室内标牌 LOD 剔除（流畅/标准档远景自动隐藏，立省 ~150k 三角面，楼体与玻璃幕墙 100% 完整保留！）
    const detailDist = isLow ? (compactLowNow ? 88 : 115) : stageQuality === 'medium' ? 195 : 1e6;
    const detailDistSq = detailDist * detailDist;
    for (const item of detailLodItems) {
      const dx = item.cx - playerPos.x;
      const dz = item.cz - playerPos.z;
      const show = dx * dx + dz * dz <= detailDistSq;
      if (item.mesh.visible !== show) item.mesh.visible = show;
    }

    // 逐分块距离裁剪：眼前 100% 满配，背后与远端（>135m 小草 / 远区灌木与花海）直接零开销跳过！
    const grassMaxRSq = (stageQuality === 'ultra' ? 135 : stageQuality === 'high' ? 115 : 95) ** 2;
    for (const ch of grassChunks) {
      const dx = ch.cx - playerPos.x;
      const dz = ch.cz - playerPos.z;
      const show = !isLow && dx * dx + dz * dz <= grassMaxRSq;
      if (ch.mesh.visible !== show) ch.mesh.visible = show;
    }
    const shrubMaxRSq = (isLow ? (compactLowNow ? 96 : 130) : stageQuality === 'medium' ? 190 : stageQuality === 'high' ? 260 : 340) ** 2;
    for (const ch of shrubChunks) {
      const dx = ch.cx - playerPos.x;
      const dz = ch.cz - playerPos.z;
      const show = !inSanshanIndoorLow && dx * dx + dz * dz <= shrubMaxRSq;
      if (ch.mesh.visible !== show) ch.mesh.visible = show;
    }
    if (flowerGardenGroup.visible) {
      const flowerMaxRSq = (isLow ? (compactLowNow ? 105 : 140) : stageQuality === 'medium' ? 210 : stageQuality === 'high' ? 280 : 360) ** 2;
      for (const ch of flowerChunks) {
        const dx = ch.cx - playerPos.x;
        const dz = ch.cz - playerPos.z;
        const show = dx * dx + dz * dz <= flowerMaxRSq;
        if (ch.mesh.visible !== show) ch.mesh.visible = show;
      }
    }
  };

  let compactLowBudget = false;
  let instPetalsGroundRef: THREE.InstancedMesh | null = null;
  const setQualityLevel = (level: QualityTier, compactLow = false): void => {
    stageQuality = level;
    compactLowBudget = compactLow;
    ensureVegForTier(level);
    currentWindTarget = level === 'low' ? 0.0 : level === 'medium' ? 0.25 : level === 'high' ? 0.72 : 1.25;
    if (level === 'low') {
      updateFoliageWindUniforms(0, 0);
    }
    const treeShadow = !isMobile && (level === 'high' || level === 'ultra');
    for (const tm of treeShadowMeshes) tm.castShadow = treeShadow;
    // 四档 Minecraft 级材质管线切换：
    // - 流畅 (low)：卸除高开销法线/粗糙度贴图，清爽明快直奔 60 FPS（MC Fast）
    // - 标准 (medium)：标准全套 PBR 法线与粗糙度
    // - 高清 (high)：法线深度 +18%，环境反射增强
    // - 极高 (ultra)：法线浮雕 +42%，高光微清漆地面与镜面低反光玻璃幕墙（MC BSL Shaders）
    const isLow = level === 'low';
    for (const entry of tieredStdMaterials) {
      const wantNormal = isLow ? null : entry.normalMap;
      const wantRough = isLow ? null : entry.roughnessMap;
      const mapChanged = entry.mat.normalMap !== wantNormal || entry.mat.roughnessMap !== wantRough;
      entry.mat.normalMap = wantNormal;
      entry.mat.roughnessMap = wantRough;
      if (wantNormal && entry.mat.normalScale) {
        const nMult = level === 'ultra' ? 1.42 : level === 'high' ? 1.18 : 1.0;
        entry.mat.normalScale.set(entry.normalScale.x * nMult, entry.normalScale.y * nMult);
      }
      entry.mat.envMapIntensity = isLow
        ? Math.min(entry.baseEnv, 0.24)
        : level === 'ultra'
          ? entry.baseEnv * 1.42
          : level === 'high'
            ? entry.baseEnv * 1.18
            : entry.baseEnv;
      if (entry.glossOnUltra) {
        entry.mat.roughness = level === 'ultra' ? Math.max(0.58, entry.baseRough * 0.86) : entry.baseRough;
      }
      if (mapChanged) entry.mat.needsUpdate = true;
    }

    // 四档分层物理玻璃反射与清漆光泽（流畅档免 clearcoat/IBL 降噪省带宽，极高档拉满通透镜面感）
    const glassCC = level === 'ultra' ? 1.0 : level === 'high' ? 1.0 : level === 'medium' ? 0.75 : 0.0;
    const glassRefl = level === 'ultra' ? 1.0 : level === 'high' ? 0.90 : level === 'medium' ? 0.70 : 0.16;
    const glassEnv = level === 'ultra' ? 2.15 : level === 'high' ? 1.50 : level === 'medium' ? 1.15 : 0.0;
    for (const pm of physicalGlassMats) {
      pm.clearcoat = glassCC;
      pm.reflectivity = glassRefl;
      pm.envMapIntensity = glassEnv;
    }
    const mobScale = isMobile ? 0.55 : (isLow && compactLow) ? 0.62 : 1.0;
    const grassRatio = (isLow ? 0 : level === 'medium' ? 0.25 : level === 'high' ? 0.60 : 1.0) * mobScale;
    for (const ch of grassChunks) {
      ch.mesh.count = isLow ? 0 : Math.max(1, Math.round(ch.fullCount * grassRatio));
      if (isLow) ch.mesh.visible = false;
    }
    const shrubRatio = (isLow ? 0.19 : level === 'medium' ? 0.43 : level === 'high' ? 0.74 : 1.0) * mobScale;
    for (const ch of shrubChunks) {
      ch.mesh.count = Math.max(1, Math.round(ch.fullCount * shrubRatio));
    }
    const flowerRatio = (isLow ? 0.25 : level === 'medium' ? 0.48 : level === 'high' ? 0.75 : 1.0) * mobScale;
    for (const ch of flowerChunks) {
      ch.mesh.count = Math.max(1, Math.round(ch.fullCount * flowerRatio));
    }
    if (instPetalsGroundRef) instPetalsGroundRef.visible = !isLow;
  };

  const updateFoliageWind = (dt: number, sunDir: THREE.Vector3, daylight = 1.0): void => {
    if (stageQuality === 'low') {
      updateFoliageWindUniforms(0, 0, sunDir, daylight);
      return;
    }
    updateFoliageWindUniforms(dt, currentWindTarget, sunDir, daylight);
  };

  // 注册图书馆 2F 阅览室 84 个实测自习椅可坐点位（朝向书桌，起身向后退入过道）
  {
    const horizDeskXs = [-31.5, -23.0, 23.5, 32.0];
    const horizDeskZs = [-29.6, -8.4];
    for (const dx of horizDeskXs) {
      for (const dz of horizDeskZs) {
        for (const ox of [-1.1, 0, 1.1]) {
          seatSpots.push({
            id: `lib2f_h_${dx}_${dz}_n_${ox}`,
            label: '图书馆 2F 自习座',
            x: dx + ox,
            floorY: 6.05,
            z: dz - 0.95,
            seatY: 6.53,
            yaw: 0,
            exitOffset: -0.68,
            isIndoor: true,
          });
          seatSpots.push({
            id: `lib2f_h_${dx}_${dz}_s_${ox}`,
            label: '图书馆 2F 自习座',
            x: dx + ox,
            floorY: 6.05,
            z: dz + 0.95,
            seatY: 6.53,
            yaw: Math.PI,
            exitOffset: -0.68,
            isIndoor: true,
          });
        }
      }
    }

    const vertDeskXs = [-11.4, 12.4];
    const vertDeskZs = [-22.0, -16.0, -9.5];
    for (const dx of vertDeskXs) {
      for (const dz of vertDeskZs) {
        for (const oz of [-1.0, 0, 1.0]) {
          seatSpots.push({
            id: `lib2f_v_${dx}_${dz}_w_${oz}`,
            label: '图书馆 2F 自习座',
            x: dx - 1.0,
            floorY: 6.05,
            z: dz + oz,
            seatY: 6.53,
            yaw: Math.PI / 2,
            exitOffset: -0.68,
            isIndoor: true,
          });
          seatSpots.push({
            id: `lib2f_v_${dx}_${dz}_e_${oz}`,
            label: '图书馆 2F 自习座',
            x: dx + 1.0,
            floorY: 6.05,
            z: dz + oz,
            seatY: 6.53,
            yaw: -Math.PI / 2,
            exitOffset: -0.68,
            isIndoor: true,
          });
        }
      }
    }
  }

  // 在图书馆 1F 大厅东西两侧新增 4 张原木钢架实体休闲长椅（随室内视距一起裁剪，共 8 个可坐位）
  {
    const benchSpecs: [number, number, number][] = [
      [-17.5, -8.5, Math.PI / 2],
      [17.5, -8.5, -Math.PI / 2],
      [-17.5, -18.5, Math.PI / 2],
      [17.5, -18.5, -Math.PI / 2],
    ];
    const oakMat = new THREE.MeshStandardMaterial({ color: 0xa47148, roughness: 0.62 });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.65 });
    const seatGeo = new THREE.BoxGeometry(2.1, 0.08, 0.56);
    const backGeo = new THREE.BoxGeometry(2.1, 0.38, 0.06);
    const legGeo = new THREE.BoxGeometry(0.08, 0.42, 0.50);
    const lobbyBenchParent = libraryInteriorGroup ?? stageGroup;

    benchSpecs.forEach(([bx, bz, bYaw], bi) => {
      const bg = new THREE.Group();
      bg.name = `Lib1F_Bench_${bi}`;
      bg.position.set(bx, 2.05, bz);
      bg.rotation.y = bYaw;
      const seat = new THREE.Mesh(seatGeo, oakMat);
      seat.position.set(0, 0.43, 0);
      seat.receiveShadow = true;
      const back = new THREE.Mesh(backGeo, oakMat);
      back.position.set(0, 0.68, -0.25);
      back.rotation.x = -0.14;
      const legL = new THREE.Mesh(legGeo, frameMat);
      legL.position.set(-0.88, 0.21, 0);
      const legR = new THREE.Mesh(legGeo, frameMat);
      legR.position.set(0.88, 0.21, 0);
      bg.add(seat, back, legL, legR);
      lobbyBenchParent.add(bg);

      boxColliders.push({
        cx: bx,
        cy: 2.05 + 0.38,
        cz: bz,
        hx: 1.05,
        hy: 0.38,
        hz: 0.28,
        rotY: bYaw,
      });

      const cosR = Math.cos(bYaw);
      const sinR = Math.sin(bYaw);
      [-0.5, 0.5].forEach((lat, si) => {
        seatSpots.push({
          id: `lib1f_bench_${bi}_${si}`,
          label: '图书馆 1F 休闲长椅',
          x: bx + cosR * lat,
          floorY: 2.05,
          z: bz - sinR * lat,
          seatY: 2.50,
          yaw: bYaw,
          exitOffset: 0.80,
          isIndoor: true,
        });
      });
    });
  }

  // 校园道路与草地边缘生活微细节（4 个单 DrawCall InstancedMesh：减速带 / 铸铁井盖 / 消防栓 / 散落花瓣落叶）
  {
    const sdDummy = new THREE.Object3D();
    // 1) 黄黑相间橡胶减速带
    const bumpCanvas = document.createElement('canvas');
    bumpCanvas.width = 128; bumpCanvas.height = 32;
    const bCtx = bumpCanvas.getContext('2d')!;
    for (let i = 0; i < 8; i++) {
      bCtx.fillStyle = i % 2 === 0 ? '#facc15' : '#1f2937';
      bCtx.fillRect(i * 16, 0, 16, 32);
    }
    const bumpTex = new THREE.CanvasTexture(bumpCanvas);
    bumpTex.colorSpace = THREE.SRGBColorSpace;
    const bumpSpots: [number, number, number, number][] = [
      [-23.0, 121.0, 0.09, 10.6],
      [-7.5, 122.4, 0.09, 10.6],
      [-60.5, 42.8, -0.52, 8.8],
      [74.2, 48.0, 0.14, 9.2],
      [42.0, 108.0, 0.15, 9.2],
      [258.0, 219.0, 0.05, 10.6],
      [246.0, 219.0, 0.05, 10.6],
      [452.0, 232.0, 0.20, 9.6],
    ];
    const bumpGeo = new THREE.BoxGeometry(1, 0.08, 0.42);
    const bumpMat = new THREE.MeshStandardMaterial({ map: bumpTex, roughness: 0.72, metalness: 0.08 });
    const bumpInst = new THREE.InstancedMesh(bumpGeo, bumpMat, bumpSpots.length);
    bumpInst.name = 'CampusSpeedBumps';
    bumpSpots.forEach(([bx, bz, yaw, w], i) => {
      sdDummy.position.set(bx, sampleGroundHeight(bx, bz) + 0.065, bz);
      sdDummy.rotation.set(0, yaw, 0);
      sdDummy.scale.set(w, 1, 1);
      sdDummy.updateMatrix();
      bumpInst.setMatrixAt(i, sdDummy.matrix);
    });
    bumpInst.instanceMatrix.needsUpdate = true;
    bumpInst.receiveShadow = true;
    stageGroup.add(bumpInst);

    // 2) 铸铁道路井盖 + 3) 红色校园消防栓
    const manholeMats: THREE.Matrix4[] = [];
    const hydrantMats: THREE.Matrix4[] = [];
    for (const road of activeRoadRefs) {
      if (road.kind === 'footway') continue;
      const sub = subdividePolyline(road.points, 38.0);
      for (let i = 1; i < sub.length - 1; i += 1) {
        const [rx, rz] = sub[i];
        if (rx < -240 || rx > 580 || rz < -180 || rz > 290) continue;
        const p = sub[i - 1]; const n = sub[i + 1];
        const tx = n[0] - p[0]; const tz = n[1] - p[1];
        const tl = Math.hypot(tx, tz) || 1;
        const nx = -tz / tl; const nz = tx / tl;
        if (manholeMats.length < 36) {
          const mx = rx + nx * (road.width * 0.22);
          const mz = rz + nz * (road.width * 0.22);
          sdDummy.position.set(mx, sampleGroundHeight(mx, mz) + 0.058, mz);
          sdDummy.rotation.set(0, i * 0.7, 0);
          sdDummy.scale.setScalar(1.0);
          sdDummy.updateMatrix();
          manholeMats.push(sdDummy.matrix.clone());
        }
        if (i % 2 === 0 && hydrantMats.length < 18) {
          const hx = rx - nx * (road.width * 0.5 + 1.15);
          const hz = rz - nz * (road.width * 0.5 + 1.15);
          if (!district.isPointInBuilding(hx, hz, 0.8) && !waterPolys.some((wp) => pointInPolygon(hx, hz, wp))) {
            sdDummy.position.set(hx, sampleGroundHeight(hx, hz) + 0.36, hz);
            sdDummy.rotation.set(0, Math.atan2(tx, tz), 0);
            sdDummy.scale.setScalar(1.0);
            sdDummy.updateMatrix();
            hydrantMats.push(sdDummy.matrix.clone());
          }
        }
      }
    }
    if (manholeMats.length > 0) {
      const mhGeo = new THREE.CylinderGeometry(0.38, 0.40, 0.025, 14);
      const mhMat = new THREE.MeshStandardMaterial({ color: 0x3b4148, roughness: 0.72, metalness: 0.62 });
      const mhInst = new THREE.InstancedMesh(mhGeo, mhMat, manholeMats.length);
      mhInst.name = 'CampusManholes';
      manholeMats.forEach((m, i) => mhInst.setMatrixAt(i, m));
      mhInst.instanceMatrix.needsUpdate = true;
      mhInst.receiveShadow = true;
      stageGroup.add(mhInst);
    }
    if (hydrantMats.length > 0) {
      const hyGeo = new THREE.CylinderGeometry(0.11, 0.14, 0.72, 10);
      const hyMat = new THREE.MeshStandardMaterial({ color: 0xd93832, roughness: 0.42, metalness: 0.25 });
      const hyInst = new THREE.InstancedMesh(hyGeo, hyMat, hydrantMats.length);
      hyInst.name = 'CampusHydrants';
      hydrantMats.forEach((m, i) => hyInst.setMatrixAt(i, m));
      hyInst.instanceMatrix.needsUpdate = true;
      hyInst.receiveShadow = true;
      stageGroup.add(hyInst);
    }

    // 4) 树下与路缘散落梅花瓣/落叶贴花（打破硬边线条感，low 档自动隐藏）
    const petalCount = 160;
    const petalGeo = new THREE.PlaneGeometry(0.24, 0.18);
    petalGeo.rotateX(-Math.PI * 0.5);
    const petalMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const petalInst = new THREE.InstancedMesh(petalGeo, petalMat, petalCount);
    petalInst.name = 'CampusFallenPetals';
    const rPetal = seededRandom(20261228);
    const pColList = [new THREE.Color(0xf9c6d6), new THREE.Color(0xfde2e4), new THREE.Color(0xc9b468), new THREE.Color(0xb8a05e)];
    for (let i = 0; i < petalCount; i++) {
      const baseTree = treeTrunks[i % Math.max(1, treeTrunks.length)];
      const ang = rPetal() * Math.PI * 2;
      const rad = 0.8 + rPetal() * 3.8;
      const px = (baseTree ? baseTree.x : 0) + Math.cos(ang) * rad;
      const pz = (baseTree ? baseTree.z : 48) + Math.sin(ang) * rad;
      sdDummy.position.set(px, sampleGroundHeight(px, pz) + 0.065, pz);
      sdDummy.rotation.set(0, rPetal() * Math.PI * 2, 0);
      const sc = 0.65 + rPetal() * 0.95;
      sdDummy.scale.set(sc, 1, sc);
      sdDummy.updateMatrix();
      petalInst.setMatrixAt(i, sdDummy.matrix);
      petalInst.setColorAt(i, pColList[Math.floor(rPetal() * pColList.length)]);
    }
    petalInst.instanceMatrix.needsUpdate = true;
    if (petalInst.instanceColor) petalInst.instanceColor.needsUpdate = true;
    petalInst.computeBoundingSphere();
    petalInst.visible = (stageQuality as QualityTier) !== 'low';
    instPetalsGroundRef = petalInst;
    stageGroup.add(petalInst);
  }

  // 显式递归刷新全部舞台节点世界矩阵，确保物理注册时无任何子组碰撞体错位！
  stageGroup.updateMatrixWorld(true);

  return {
    stageGroup,
    trimeshColliders,
    terrainHeightfield,
    boxColliders,
    treeTrunks,
    seatSpots,
    waterMesh: primaryWaterMesh,
    waterNormalMap,
    streetLampHeadMat,
    lampAnchors,
    sanshanTransform,
    sampleGroundHeight,
    updateTrafficLights,
    setWetSurface,
    setLightMode,
    updateVisibility,
    setQualityLevel,
    mountDeferredAssets,
    updateFoliageWind,
    updateWater,
  };
}
