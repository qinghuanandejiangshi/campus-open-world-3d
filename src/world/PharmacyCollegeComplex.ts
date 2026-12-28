import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BoxColliderSpec } from './BoundedEnclaveStage';

export interface PharmacyCollegeBuildOptions {
  maxAniso: number;
  sampleGroundHeight: (x: number, z: number) => number;
  makeGraniteMat: (rx: number, ry: number) => THREE.MeshStandardMaterial;
  invisibleWalkMat: THREE.MeshBasicMaterial;
  trimeshColliders: THREE.Mesh[];
  boxColliders: BoxColliderSpec[];
}

export interface PharmacyCollegeHandle {
  group: THREE.Group;
  nightMaterials: { mat: THREE.MeshStandardMaterial; sunset: number; night: number; day?: number }[];
}

/** 药学院 OSM 锚点与真实朝向（东湖东岸平整高台 -3.95m，与 way 1033752659 / 1033752660 / 1033752661 1:1 吻合） */
export const PHARMACY_ORIGIN_X = 166.38;
export const PHARMACY_ORIGIN_Z = 4.17;
export const PHARMACY_ROT_Y = 0.2161;

/** 按真实世界米制比例缩放 BoxGeometry UV，确保所有红砖砖缝与窗洞比例 1:1 无拉伸 */
function makeMeterUvBox(w: number, h: number, d: number, tileMeters = 3.7): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.getAttribute('uv');
  const norm = g.getAttribute('normal');
  const inv = 1 / tileMeters;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (nx > 0.5) {
      uv.setXY(i, u * d * inv, v * h * inv);
    } else if (ny > 0.5) {
      uv.setXY(i, u * w * inv, v * d * inv);
    } else {
      uv.setXY(i, u * w * inv, v * h * inv);
    }
  }
  uv.needsUpdate = true;
  return g;
}

/**
 * 依据青春校园药学院官网实景（xyjj.jpg / 3.jpg）绘制 512×512 高清「暖陶土红砖 + 深凹双格竖窗 + 浅灰窗框」PBR 贴图
 * 每瓦片严格对应 1 层高 × 1 开间宽 (3.7m × 3.7m)
 */
function createPharmacyRedBrickFacadeTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  // 1. 基底温暖红陶土面砖色（#b45d44 ~ #a65139，还原实拍日光下柔和沉稳的校园药学楼红砖色调）
  ctx.fillStyle = '#ad573f';
  ctx.fillRect(0, 0, S, S);

  // 2. 真实错缝红砖肌理 + 微弱灰缝
  const rows = 32;
  const cols = 12;
  const rh = S / rows;
  const cw = S / cols;
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const seed = Math.sin(r * 73.1 + col * 37.9) * 43758.5453;
      const f = seed - Math.floor(seed);
      const R = Math.round(166 + f * 24);
      const G = Math.round(82 + f * 18);
      const B = Math.round(58 + f * 14);
      ctx.fillStyle = `rgb(${R},${G},${B})`;
      ctx.fillRect(col * cw + offset + 1.2, r * rh + 1.2, cw - 2.4, rh - 2.2);
    }
    ctx.fillStyle = 'rgba(220, 206, 194, 0.24)';
    ctx.fillRect(0, r * rh, S, 1.5);
  }

  // 3. 顶部与底部浅灰水泥层间装饰腰线（增加现代高校立面层次感）
  ctx.fillStyle = '#c8ced6';
  ctx.fillRect(0, 0, S, 16);
  ctx.fillStyle = 'rgba(20, 26, 36, 0.22)';
  ctx.fillRect(0, 16, S, 8);
  ctx.fillStyle = '#bcc3cc';
  ctx.fillRect(0, S - 10, S, 10);

  // 4. 双联深凹现代实验室大窗（左右对称两樘，配清晰白灰铝合金窗框与柔和天光倒影）
  const winW = 166;
  const winH = 312;
  const winY = 92;
  const winXs = [54, 292];

  for (const wx of winXs) {
    // 外层深凹阴影框
    ctx.fillStyle = '#6f3829';
    ctx.fillRect(wx - 10, winY - 10, winW + 20, winH + 20);
    // 顶部深投影（模拟深窗套进深感）
    ctx.fillStyle = 'rgba(18, 22, 30, 0.52)';
    ctx.fillRect(wx - 4, winY - 4, winW + 8, 24);
    // 浅灰混凝土窗台板
    ctx.fillStyle = '#d3d8de';
    ctx.fillRect(wx - 12, winY + winH + 4, winW + 24, 14);

    // 蓝灰低反光玻璃渐变
    const grad = ctx.createLinearGradient(wx, winY, wx, winY + winH);
    grad.addColorStop(0.0, '#2a3c4d');
    grad.addColorStop(0.45, '#3b5368');
    grad.addColorStop(0.72, '#2d4154');
    grad.addColorStop(1.0, '#1e2c3a');
    ctx.fillStyle = grad;
    ctx.fillRect(wx, winY, winW, winH);

    // 柔和室内百叶/窗帘微质感
    ctx.fillStyle = 'rgba(218, 228, 238, 0.14)';
    ctx.fillRect(wx + 8, winY + 12, winW - 16, 46);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(wx + 12, winY + 10);
    ctx.lineTo(wx + 76, winY + 10);
    ctx.lineTo(wx + 24, winY + winH - 12);
    ctx.lineTo(wx + 12, winY + winH - 12);
    ctx.closePath();
    ctx.fill();

    // 白色铝合金窗框与十字分格挺
    ctx.strokeStyle = '#d6dce3';
    ctx.lineWidth = 8;
    ctx.strokeRect(wx + 3, winY + 3, winW - 6, winH - 6);
    ctx.fillStyle = '#d6dce3';
    ctx.fillRect(wx + winW * 0.5 - 3, winY + 3, 6, winH - 6);
    ctx.fillRect(wx + 3, winY + 72, winW - 6, 6);
    ctx.fillRect(wx + 3, winY + winH - 64, winW - 6, 5);
  }

  // 凹凸贴图（砖缝凹陷 + 窗洞深凹）
  const bc = document.createElement('canvas');
  bc.width = 256;
  bc.height = 256;
  const bctx = bc.getContext('2d')!;
  bctx.fillStyle = '#b0b0b0';
  bctx.fillRect(0, 0, 256, 256);
  bctx.fillStyle = '#787878';
  for (let r = 0; r < 32; r++) bctx.fillRect(0, r * 8, 256, 1);
  bctx.fillStyle = '#282828';
  for (const wx of winXs) {
    bctx.fillRect(wx * 0.5, winY * 0.5, winW * 0.5, winH * 0.5);
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = maxAniso;

  return { map, bumpMap };
}

/** 独立生成 512×512 实心暖陶土红砖纯墙面贴图（用于山墙、角柱与实心墙段） */
function createSolidRedBrickTexture(maxAniso: number): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ac563e';
  ctx.fillRect(0, 0, S, S);
  const rows = 32;
  const cols = 12;
  const rh = S / rows;
  const cw = S / cols;
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const seed = Math.sin(r * 91.7 + col * 53.3) * 43758.5453;
      const f = seed - Math.floor(seed);
      ctx.fillStyle = `rgb(${Math.round(162 + f * 26)},${Math.round(80 + f * 18)},${Math.round(56 + f * 14)})`;
      ctx.fillRect(col * cw + offset + 1.2, r * rh + 1.2, cw - 2.4, rh - 2.2);
    }
    ctx.fillStyle = 'rgba(220, 206, 194, 0.22)';
    ctx.fillRect(0, r * rh, S, 1.5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

/** 生成 1024×256 高清「药 学 院 · SCHOOL OF PHARMACY」正门挑檐门匾贴图（还原官网 3.jpg 浅灰石材底 + 立体金属银字） */
function createPharmacyPortalSignTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // 浅灰建筑混凝土底板 + 顶部微阴影与金属底沿线
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#cfd6df');
  grad.addColorStop(0.5, '#dbe1e8');
  grad.addColorStop(1, '#c5cdd8');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 256);

  ctx.strokeStyle = 'rgba(51, 65, 85, 0.22)';
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, 1004, 236);

  // 立体书法银字阴影 + 拉丝亮银主体
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 116px "Kaiti SC", "STKaiti", "Songti SC", "PingFang SC", serif';
  ctx.fillStyle = 'rgba(15, 23, 42, 0.44)';
  ctx.fillText('药   学   院', 518, 114);
  ctx.fillStyle = '#334155';
  ctx.fillText('药   学   院', 512, 108);
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 2.5;
  ctx.strokeText('药   学   院', 512, 108);

  ctx.font = '700 32px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('SCHOOL OF PHARMACY', 512, 198);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/** 生成 512×256 室内大厅形象墙贴图 */
function createLobbyBackdropTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 512, 256);
  grad.addColorStop(0, '#7c2d12');
  grad.addColorStop(0.5, '#9a3412');
  grad.addColorStop(1, '#6c2410');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 6;
  ctx.strokeRect(14, 14, 484, 228);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fef3c7';
  ctx.font = '800 54px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('药  学  院', 256, 104);
  ctx.fillStyle = '#fde68a';
  ctx.font = '600 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('厚 德 博 学  ·  药 济 天 下', 256, 174);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * 1:1 实景重塑青春校园「药学院」红砖双翼建筑群（严格对照官网实拍 xyjj.jpg / 3.jpg 与 OSM 轮廓）：
 * - 左侧（北栋 5 层，way 1033752659）：1~4F 暖陶土红砖立面 + 5F 浅灰混凝土通长玻璃柱廊 + 东西双座标志性方框镂空玻璃楼梯塔楼
 * - 右侧（南栋 3 层，way 1033752660）：1~2F 暖陶土红砖立面 + 3F 浅灰混凝土玻璃柱廊 + 西端同款方框镂空玻璃楼梯塔楼
 * - 正中央（Z∈[9.2, 27.3]，way 1033752661）：两栋红砖楼之间的开阔迎宾中庭 + 挑檐大方框「药学院」银字正大门 + 5 级宽石阶与扶手 + 可步入明亮 1F 中央大厅 + 2~3F 跨院玻璃连廊
 * - 静态分材质合批（~11 DrawCall），零额外 GLB 下载，含完整精确 Rapier 墙体/台阶/可步入大厅碰撞！
 */
export function buildPharmacyCollegeComplex(opts: PharmacyCollegeBuildOptions): PharmacyCollegeHandle {
  const { maxAniso, sampleGroundHeight, makeGraniteMat, invisibleWalkMat, trimeshColliders, boxColliders } = opts;
  const group = new THREE.Group();
  group.name = 'PharmacyCollegeRedBrickComplex';
  const nightMaterials: { mat: THREE.MeshStandardMaterial; sunset: number; night: number; day?: number }[] = [];

  const baseY = sampleGroundHeight(PHARMACY_ORIGIN_X, PHARMACY_ORIGIN_Z);
  const cosR = Math.cos(PHARMACY_ROT_Y);
  const sinR = Math.sin(PHARMACY_ROT_Y);
  const root = new THREE.Group();
  root.name = 'PharmacyCollegeLocalRoot';
  root.position.set(PHARMACY_ORIGIN_X, baseY, PHARMACY_ORIGIN_Z);
  root.rotation.y = PHARMACY_ROT_Y;
  group.add(root);

  /** 将药学院局部盒体安全转换为世界空间 Rapier BoxCollider */
  const addLocalCollider = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) => {
    boxColliders.push({
      cx: PHARMACY_ORIGIN_X + cx * cosR + cz * sinR,
      cy: baseY + cy,
      cz: PHARMACY_ORIGIN_Z - cx * sinR + cz * cosR,
      hx: sx * 0.5,
      hy: sy * 0.5,
      hz: sz * 0.5,
      rotY: PHARMACY_ROT_Y,
    });
  };

  // --- 材质系统（还原实拍红砖暖色 + 浅灰清水混凝土 + 深蓝灰门廊柱 + 低反光蓝灰幕墙玻璃） ---
  const brickWin = createPharmacyRedBrickFacadeTexture(maxAniso);
  const redBrickWinMat = new THREE.MeshStandardMaterial({
    map: brickWin.map,
    bumpMap: brickWin.bumpMap,
    bumpScale: 0.045,
    roughness: 0.78,
    metalness: 0.04,
  });
  const solidBrickTex = createSolidRedBrickTexture(maxAniso);
  const redBrickSolidMat = new THREE.MeshStandardMaterial({
    map: solidBrickTex,
    roughness: 0.82,
    metalness: 0.03,
  });
  const lightConcreteMat = new THREE.MeshStandardMaterial({
    color: 0xd0d6de,
    roughness: 0.72,
    metalness: 0.06,
  });
  const portalSlateBlueMat = new THREE.MeshStandardMaterial({
    color: 0x4b637d, // 还原官网 3.jpg 大门内凹蓝灰立柱与门洞墙体色
    roughness: 0.62,
    metalness: 0.10,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x26313f,
    roughness: 0.42,
    metalness: 0.65,
  });
  const roofMembraneMat = new THREE.MeshStandardMaterial({
    color: 0x6f7782,
    roughness: 0.88,
    metalness: 0.04,
  });
  const curtainGlassMat = new THREE.MeshStandardMaterial({
    color: 0x243b50,
    roughness: 0.14,
    metalness: 0.48,
    envMapIntensity: 1.45,
    emissive: new THREE.Color(0xffe1a6),
    emissiveIntensity: 0.04,
  });
  nightMaterials.push({ mat: curtainGlassMat, sunset: 0.34, night: 0.72, day: 0.04 });

  const lobbyGlassMat = new THREE.MeshStandardMaterial({
    color: 0x3b5870,
    transparent: true,
    opacity: 0.46,
    roughness: 0.08,
    metalness: 0.42,
    envMapIntensity: 1.5,
  });
  const lobbyFloorMat = makeGraniteMat(10, 6);
  const lobbyWallMat = new THREE.MeshStandardMaterial({
    color: 0xf1eee7,
    roughness: 0.72,
    metalness: 0.02,
  });
  const lobbyCeilGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfff8eb,
    emissive: new THREE.Color(0xffefcf),
    emissiveIntensity: 0.52,
    roughness: 0.25,
  });
  nightMaterials.push({ mat: lobbyCeilGlowMat, sunset: 0.92, night: 1.45, day: 0.52 });
  const woodDeskMat = new THREE.MeshStandardMaterial({ color: 0x7c4f2b, roughness: 0.55, metalness: 0.08 });
  const hedgeMat = new THREE.MeshStandardMaterial({ color: 0x3a6b35, roughness: 0.88 });

  // 合批几何桶
  const brickWinGeos: THREE.BufferGeometry[] = [];
  const brickSolidGeos: THREE.BufferGeometry[] = [];
  const concreteGeos: THREE.BufferGeometry[] = [];
  const slateBlueGeos: THREE.BufferGeometry[] = [];
  const darkMetalGeos: THREE.BufferGeometry[] = [];
  const roofGeos: THREE.BufferGeometry[] = [];
  const curtainGlassGeos: THREE.BufferGeometry[] = [];
  const lobbyGlassGeos: THREE.BufferGeometry[] = [];
  const lobbyWallGeos: THREE.BufferGeometry[] = [];
  const lobbyCeilGeos: THREE.BufferGeometry[] = [];
  const hedgeGeos: THREE.BufferGeometry[] = [];

  const pushBox = (
    bucket: THREE.BufferGeometry[],
    w: number,
    h: number,
    d: number,
    cx: number,
    cy: number,
    cz: number,
    tileMeters = 3.7
  ) => {
    const g = makeMeterUvBox(w, h, d, tileMeters);
    g.translate(cx, cy, cz);
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (g.index) g.dispose();
    bucket.push(nonIdx);
  };

  /** 构建药学院极具辨识度的「顶部方框镂空浅灰混凝土 + 通高深色玻璃幕墙楼梯塔楼」（完全还原 xyjj.jpg！） */
  const buildSignatureStairTower = (cx: number, cz: number, w: number, d: number, roofH: number, crownTopH: number) => {
    const hw = w * 0.5;
    const hd = d * 0.5;
    // 主体 4 根厚重浅灰混凝土角柱直通塔顶
    const pT = 0.85;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        pushBox(concreteGeos, pT, crownTopH, pT, cx + sx * (hw - pT * 0.5), crownTopH * 0.5, cz + sz * (hd - pT * 0.5));
      }
    }
    // 顶部方框镂空横梁（四周厚实框梁，中间通透见天空！）
    pushBox(concreteGeos, w, 0.92, d, cx, crownTopH - 0.46, cz);
    pushBox(concreteGeos, w, 0.55, d, cx, roofH + 0.25, cz);
    // 侧墙实心浅灰混凝土板（留出面向东湖西侧与中庭南侧的通高玻璃幕墙立面！）
    pushBox(concreteGeos, 0.48, roofH, d - pT * 1.8, cx + hw - 0.24, roofH * 0.5, cz);
    pushBox(concreteGeos, w - pT * 1.8, roofH, 0.48, cx, roofH * 0.5, cz - hd + 0.24);
    // 西面 + 南面通高深色玻璃楼梯幕墙 + 银灰层间横挺
    pushBox(curtainGlassGeos, w - 0.65, roofH - 0.6, d - 0.65, cx - 0.12, roofH * 0.5, cz + 0.12);
    for (let y = 3.7; y < roofH - 0.8; y += 3.7) {
      pushBox(darkMetalGeos, w + 0.12, 0.16, d + 0.12, cx, y, cz);
    }
    addLocalCollider(cx, crownTopH * 0.5, cz, w + 0.2, crownTopH, d + 0.2);
  };

  // =========================================================================
  // 1. 左侧主楼（北栋 5 层，OSM way 1033752659: X∈[-38.8, +35.0], Z∈[-18.5, +9.2]）
  //    1~4F 暖陶土红砖外墙 + 5F 浅灰混凝土通长玻璃柱廊 + 西/中双座方框玻璃楼梯塔楼
  // =========================================================================
  {
    const x0 = -38.8;
    const x1 = 35.0;
    const z0 = -18.5;
    const z1 = 9.2;
    const w = x1 - x0; // 73.8m
    const d = z1 - z0; // 27.7m
    const cx = (x0 + x1) * 0.5; // -1.9
    const cz = (z0 + z1) * 0.5; // -4.65

    // 底层花岗岩基座台裙
    pushBox(concreteGeos, w + 0.5, 0.85, d + 0.5, cx, 0.425, cz);

    // 1F–4F 红砖主体（Y = 0.85 .. 15.65，4 × 3.7m = 14.8m）
    const brickH = 14.8;
    pushBox(brickWinGeos, w, brickH, d, cx, 0.85 + brickH * 0.5, cz, 3.7);

    // 立体红砖角柱与开间竖向壁柱（增加真实建筑立体凹凸感与阴影层次）
    for (let px = x0 + 0.45; px <= x1 - 0.3; px += 7.38) {
      pushBox(brickSolidGeos, 0.68, brickH, 0.42, px, 0.85 + brickH * 0.5, z1 + 0.14, 3.7);
      pushBox(brickSolidGeos, 0.68, brickH, 0.42, px, 0.85 + brickH * 0.5, z0 - 0.14, 3.7);
    }
    for (let pz = z0 + 0.5; pz <= z1 - 0.4; pz += 6.8) {
      pushBox(brickSolidGeos, 0.42, brickH, 0.68, x0 - 0.14, 0.85 + brickH * 0.5, pz, 3.7);
      pushBox(brickSolidGeos, 0.42, brickH, 0.68, x1 + 0.14, 0.85 + brickH * 0.5, pz, 3.7);
    }

    // 4F 顶浅灰混凝土转折挑檐腰线
    pushBox(concreteGeos, w + 0.85, 0.55, d + 0.85, cx, 15.85, cz);

    // 5F 浅灰混凝土退台通长玻璃顶层（Y = 16.12 .. 19.82，完全呼应 xyjj.jpg 实景！）
    const topH = 3.7;
    pushBox(curtainGlassGeos, w - 1.1, topH, d - 1.1, cx, 16.12 + topH * 0.5, cz);
    // 5F 外圈节奏感浅灰混凝土方柱廊
    for (let px = x0 + 0.5; px <= x1 - 0.4; px += 4.6) {
      pushBox(concreteGeos, 0.46, topH, 0.46, px, 16.12 + topH * 0.5, z1 - 0.12);
      pushBox(concreteGeos, 0.46, topH, 0.46, px, 16.12 + topH * 0.5, z0 + 0.12);
    }
    for (let pz = z0 + 2.4; pz <= z1 - 2.4; pz += 4.6) {
      pushBox(concreteGeos, 0.46, topH, 0.46, x0 + 0.12, 16.12 + topH * 0.5, pz);
      pushBox(concreteGeos, 0.46, topH, 0.46, x1 - 0.12, 16.12 + topH * 0.5, pz);
    }
    // 5F 大挑檐灰白混凝土屋面与深色女儿墙压顶
    pushBox(concreteGeos, w + 1.4, 0.78, d + 1.4, cx, 20.20, cz);
    pushBox(roofGeos, w - 0.4, 0.18, d - 0.4, cx, 20.62, cz);
    pushBox(darkMetalGeos, w + 1.5, 0.18, d + 1.5, cx, 20.66, cz);

    // 屋顶科研通风与空调设备间（退远居中，增加真实天际线细节）
    pushBox(concreteGeos, 12.0, 2.2, 6.4, 14.0, 21.7, -5.0);
    pushBox(darkMetalGeos, 2.6, 1.35, 1.8, -14.0, 21.3, -4.0);
    pushBox(darkMetalGeos, 2.6, 1.35, 1.8, -10.2, 21.3, -4.0);

    // 北栋西端 & 中部两座标志性「方框镂空玻璃楼梯塔楼」
    buildSignatureStairTower(-36.4, 7.1, 6.0, 6.2, 20.2, 23.6);
    buildSignatureStairTower(-0.2, 8.2, 5.8, 5.4, 20.2, 24.0);

    addLocalCollider(cx, 10.4, cz, w + 0.4, 20.8, d + 0.4);
  }

  // =========================================================================
  // 2. 右侧主楼（南栋 3 层，OSM way 1033752660: X∈[-25.8, +18.6], Z∈[+27.3, +48.4]）
  //    1~2F 暖陶土红砖外墙 + 3F 浅灰混凝土通长玻璃柱廊 + 西端同款方框玻璃楼梯塔楼
  // =========================================================================
  {
    const x0 = -25.8;
    const x1 = 18.6;
    const z0 = 27.3;
    const z1 = 48.4;
    const w = x1 - x0; // 44.4m
    const d = z1 - z0; // 21.1m
    const cx = (x0 + x1) * 0.5; // -3.6
    const cz = (z0 + z1) * 0.5; // 37.85

    pushBox(concreteGeos, w + 0.5, 0.85, d + 0.5, cx, 0.425, cz);

    // 1F–2F 暖陶土红砖立面（Y = 0.85 .. 8.25，2 × 3.7m = 7.4m）
    const brickH = 7.4;
    pushBox(brickWinGeos, w, brickH, d, cx, 0.85 + brickH * 0.5, cz, 3.7);

    // 立体红砖角柱与壁柱
    for (let px = x0 + 0.45; px <= x1 - 0.3; px += 7.4) {
      pushBox(brickSolidGeos, 0.68, brickH, 0.42, px, 0.85 + brickH * 0.5, z0 - 0.14, 3.7);
      pushBox(brickSolidGeos, 0.68, brickH, 0.42, px, 0.85 + brickH * 0.5, z1 + 0.14, 3.7);
    }
    for (let pz = z0 + 0.5; pz <= z1 - 0.4; pz += 6.8) {
      pushBox(brickSolidGeos, 0.42, brickH, 0.68, x0 - 0.14, 0.85 + brickH * 0.5, pz, 3.7);
      pushBox(brickSolidGeos, 0.42, brickH, 0.68, x1 + 0.14, 0.85 + brickH * 0.5, pz, 3.7);
    }

    // 2F 顶浅灰转折腰线
    pushBox(concreteGeos, w + 0.85, 0.52, d + 0.85, cx, 8.51, cz);

    // 3F 浅灰混凝土退台通长玻璃顶层（Y = 8.77 .. 12.47）
    const topH = 3.7;
    pushBox(curtainGlassGeos, w - 1.1, topH, d - 1.1, cx, 8.77 + topH * 0.5, cz);
    for (let px = x0 + 0.5; px <= x1 - 0.4; px += 4.44) {
      pushBox(concreteGeos, 0.44, topH, 0.44, px, 8.77 + topH * 0.5, z0 + 0.12);
      pushBox(concreteGeos, 0.44, topH, 0.44, px, 8.77 + topH * 0.5, z1 - 0.12);
    }
    for (let pz = z0 + 2.4; pz <= z1 - 2.4; pz += 4.4) {
      pushBox(concreteGeos, 0.44, topH, 0.44, x0 + 0.12, 8.77 + topH * 0.5, pz);
      pushBox(concreteGeos, 0.44, topH, 0.44, x1 - 0.12, 8.77 + topH * 0.5, pz);
    }
    // 3F 大挑檐屋面与深色压顶
    pushBox(concreteGeos, w + 1.35, 0.76, d + 1.35, cx, 12.85, cz);
    pushBox(roofGeos, w - 0.4, 0.18, d - 0.4, cx, 13.26, cz);
    pushBox(darkMetalGeos, w + 1.45, 0.18, d + 1.45, cx, 13.30, cz);

    // 南栋西端标志性「方框镂空玻璃楼梯塔楼」（紧邻中央迎宾广场南侧，与北栋塔楼形成震撼对称门户！）
    buildSignatureStairTower(-23.5, 29.8, 5.8, 6.0, 12.85, 17.6);

    addLocalCollider(cx, 6.8, cz, w + 0.4, 13.6, d + 0.4);
  }

  // =========================================================================
  // 3. 正中央门厅、宽台阶、挑檐大方框「药学院」银字正门 & 跨院连廊
  //    位于左右两栋红砖楼正中间（Z∈[9.2, 27.3]，中轴 Z=18.25，面向西侧东湖！）
  // =========================================================================
  {
    const midZ = 18.25;

    // (a) 中央迎宾花岗岩前广场铺装（平整衔接东湖来路至大门台阶，左右两栋红砖楼夹道合抱）
    const courtFloor = new THREE.Mesh(new THREE.BoxGeometry(27.0, 0.12, 18.2), makeGraniteMat(14, 10));
    courtFloor.position.set(-27.0, 0.04, midZ);
    courtFloor.receiveShadow = true;
    root.add(courtFloor);
    trimeshColliders.push(courtFloor);

    // 广场两侧精致低矮红砖绿化花池（紧贴南北两翼边缘，留足中间 13.2m 宽敞入校主通道！）
    for (const side of [-1, 1]) {
      const pz = midZ + side * 7.8;
      pushBox(concreteGeos, 16.5, 0.46, 1.8, -26.8, 0.23, pz);
      pushBox(hedgeGeos, 15.8, 0.52, 1.35, -26.8, 0.62, pz);
    }

    // (b) 5 级宽阔花岗岩入校台阶（X = -17.8 → -14.2，Y = 0.0 → 0.85m）+ 3 道黑色不锈钢扶手（还原官网 3.jpg！）
    const stepCount = 5;
    const stepStart = -17.8;
    const stepEnd = -14.2;
    const stepW = 13.2;
    const stepTopY = 0.85;
    for (let s = 0; s < stepCount; s++) {
      const t0 = s / stepCount;
      const sx0 = stepStart + (stepEnd - stepStart) * t0;
      const sh = stepTopY * ((s + 1) / stepCount);
      const sd = (stepEnd - stepStart) / stepCount;
      pushBox(concreteGeos, sd + 0.04, sh, stepW, sx0 + sd * 0.5, sh * 0.5, midZ);
    }
    // 台阶平滑可走斜坡碰撞板（玩家与 NPC 无颠簸顺滑上下台阶！）
    const rampLen = Math.hypot(stepEnd - stepStart, stepTopY);
    const rampAngle = Math.atan2(stepTopY, stepEnd - stepStart);
    const stepRamp = new THREE.Mesh(new THREE.BoxGeometry(rampLen + 0.3, 0.14, stepW), invisibleWalkMat);
    stepRamp.position.set((stepStart + stepEnd) * 0.5, stepTopY * 0.5 - 0.04, midZ);
    stepRamp.rotation.z = rampAngle;
    root.add(stepRamp);
    trimeshColliders.push(stepRamp);

    // 4 道深色钢管扶手（与官网 3.jpg 入口台阶一致）
    for (const rz of [-6.2, -2.5, 2.5, 6.2]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(rampLen + 0.2, 0.06, 0.06), darkMetalMat);
      rail.position.set((stepStart + stepEnd) * 0.5, stepTopY * 0.5 + 0.92, midZ + rz);
      rail.rotation.z = rampAngle;
      root.add(rail);
      for (const px of [stepStart + 0.25, (stepStart + stepEnd) * 0.5, stepEnd - 0.2]) {
        const py = stepTopY * ((px - stepStart) / (stepEnd - stepStart));
        pushBox(darkMetalGeos, 0.06, 0.96, 0.06, px, py + 0.48, midZ + rz);
      }
    }

    // (c) 标志性浅灰混凝土「挑檐大方框门廊」+ 内凹深蓝灰门洞立柱（严格还原 3.jpg 右图！）
    // 外挑门廊大方框（X∈[-14.2, -9.8], Z∈[11.4, 25.1], 顶高 9.4m）
    pushBox(concreteGeos, 4.4, 9.4, 1.35, -12.0, 4.7, 11.95); // 北侧大方框腿柱
    pushBox(concreteGeos, 4.4, 9.4, 1.35, -12.0, 4.7, 24.55); // 南侧大方框腿柱
    pushBox(concreteGeos, 4.7, 2.55, 14.1, -12.0, 8.15, midZ); // 顶部厚重门廊挑檐大方框顶梁
    pushBox(darkMetalGeos, 4.8, 0.18, 14.2, -12.0, 9.48, midZ);

    // 内凹深蓝灰 4 根厚重入校立柱与深蓝灰雨棚内衬（还原 3.jpg 深蓝灰门廊质感）
    for (const pz of [13.2, 15.6, 20.9, 23.3]) {
      pushBox(slateBlueGeos, 1.15, 6.1, 0.88, -12.6, stepTopY + 3.05, pz);
    }
    pushBox(slateBlueGeos, 3.8, 0.65, 12.2, -12.1, 6.72, midZ);

    // 「药 学 院 · SCHOOL OF PHARMACY」正门挑檐立体银字招牌（朝西面向东湖与中央迎宾广场！）
    const signTex = createPharmacyPortalSignTexture(maxAniso);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.34,
      metalness: 0.22,
      emissive: new THREE.Color(0xfff5dc),
      emissiveIntensity: 0.08,
    });
    nightMaterials.push({ mat: signMat, sunset: 0.42, night: 0.95, day: 0.08 });
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.05, 9.6), signMat);
    signBoard.position.set(-14.38, 8.05, midZ);
    root.add(signBoard);

    // (d) 可步入 1F 中央贯通门厅（X∈[-14.2, +7.6], Z∈[11.4, 25.1], 地坪 Y=0.85m, 层高 4.8m）
    const lobbySlab = new THREE.Mesh(new THREE.BoxGeometry(22.2, 0.90, 14.0), lobbyFloorMat);
    lobbySlab.position.set(-3.2, 0.40, midZ);
    lobbySlab.receiveShadow = true;
    root.add(lobbySlab);
    trimeshColliders.push(lobbySlab);

    // 大厅顶板与柔和发光吸顶灯带
    pushBox(lobbyWallGeos, 18.0, 0.42, 13.8, -1.2, 5.55, midZ);
    for (const lx of [-8.0, -3.0, 2.5]) {
      pushBox(lobbyCeilGeos, 2.8, 0.08, 7.6, lx, 5.30, midZ);
    }

    // 入口透明玻璃幕墙（正中留出 5.4m 超宽开放大门通道 Z∈[15.55, 20.95]，玩家/保安可畅快步入大厅！）
    pushBox(lobbyGlassGeos, 0.14, 4.45, 3.9, -10.0, stepTopY + 2.22, 13.55);
    pushBox(lobbyGlassGeos, 0.14, 4.45, 3.9, -10.0, stepTopY + 2.22, 22.95);
    pushBox(darkMetalGeos, 0.24, 0.24, 13.4, -10.0, stepTopY + 4.42, midZ);
    pushBox(darkMetalGeos, 0.24, 4.50, 0.22, -10.0, stepTopY + 2.25, 15.55);
    pushBox(darkMetalGeos, 0.24, 4.50, 0.22, -10.0, stepTopY + 2.25, 20.95);

    // 大厅南北两侧墙体 + 东侧形象背景墙
    pushBox(lobbyWallGeos, 18.0, 4.6, 0.45, -1.2, stepTopY + 2.3, 11.65);
    pushBox(lobbyWallGeos, 18.0, 4.6, 0.45, -1.2, stepTopY + 2.3, 24.85);
    pushBox(lobbyWallGeos, 0.55, 4.6, 13.6, 7.55, stepTopY + 2.3, midZ);

    // 室内木质服务前台 + 暖红金「药学院 · 厚德博学 药济天下」大厅形象墙
    const desk = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.05, 4.4), woodDeskMat);
    desk.position.set(2.4, stepTopY + 0.525, midZ);
    desk.castShadow = true;
    desk.receiveShadow = true;
    root.add(desk);

    const backdropMat = new THREE.MeshStandardMaterial({
      map: createLobbyBackdropTexture(maxAniso),
      roughness: 0.42,
      emissive: new THREE.Color(0xffe0a3),
      emissiveIntensity: 0.16,
    });
    nightMaterials.push({ mat: backdropMat, sunset: 0.45, night: 0.82, day: 0.16 });
    const backdrop = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.8, 6.2), backdropMat);
    backdrop.position.set(7.20, stepTopY + 2.45, midZ);
    root.add(backdrop);

    // (e) 2F–3F 跨院玻璃连廊（OSM way 1033752661: X∈[-1.2, +7.6], Z∈[9.2, 27.3]，无缝连接左侧 5F 北栋与右侧 3F 南栋！）
    const connX = 3.2;
    const connW = 8.8;
    const connSpanZ = 18.2; // 9.2 -> 27.4
    pushBox(concreteGeos, connW + 0.4, 0.58, connSpanZ, connX, 5.85, midZ);
    pushBox(curtainGlassGeos, connW - 0.35, 3.2, connSpanZ - 0.2, connX, 7.72, midZ);
    pushBox(concreteGeos, connW + 0.4, 0.54, connSpanZ, connX, 9.58, midZ);
    pushBox(curtainGlassGeos, connW - 0.35, 3.1, connSpanZ - 0.2, connX, 11.40, midZ);
    pushBox(concreteGeos, connW + 0.8, 0.72, connSpanZ + 0.2, connX, 13.15, midZ);
    pushBox(darkMetalGeos, connW + 0.85, 0.16, connSpanZ + 0.2, connX, 13.56, midZ);

    // 门厅与连廊精确物理碰撞体（门洞正中 5.4m 完全畅通，侧墙、门柱、服务台、后墙 100% 实心防穿模！）
    addLocalCollider(-12.0, 4.7, 11.95, 4.4, 9.4, 1.35); // 门廊北柱
    addLocalCollider(-12.0, 4.7, 24.55, 4.4, 9.4, 1.35); // 门廊南柱
    addLocalCollider(-10.0, stepTopY + 2.25, 13.55, 0.45, 4.5, 3.9); // 入口北玻璃墙
    addLocalCollider(-10.0, stepTopY + 2.25, 22.95, 0.45, 4.5, 3.9); // 入口南玻璃墙
    addLocalCollider(-1.2, stepTopY + 2.3, 11.65, 18.0, 4.6, 0.55); // 大厅北墙
    addLocalCollider(-1.2, stepTopY + 2.3, 24.85, 18.0, 4.6, 0.55); // 大厅南墙
    addLocalCollider(7.55, stepTopY + 2.3, midZ, 0.65, 4.6, 13.6); // 大厅东后墙
    addLocalCollider(2.4, stepTopY + 0.55, midZ, 1.2, 1.1, 4.5); // 大厅服务台
  }

  // --- 静态分材质合批（零碎片 DrawCall！） ---
  const commitMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, name: string, castShadow = true) => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) return;
    const m = new THREE.Mesh(merged, mat);
    m.name = name;
    m.castShadow = castShadow;
    m.receiveShadow = true;
    root.add(m);
  };

  commitMerged(brickWinGeos, redBrickWinMat, 'Pharmacy_RedBrickWindows', true);
  commitMerged(brickSolidGeos, redBrickSolidMat, 'Pharmacy_RedBrickPilasters', true);
  commitMerged(concreteGeos, lightConcreteMat, 'Pharmacy_LightConcreteTrim', true);
  commitMerged(slateBlueGeos, portalSlateBlueMat, 'Pharmacy_PortalSlatePiers', true);
  commitMerged(darkMetalGeos, darkMetalMat, 'Pharmacy_DarkMetalFrames', false);
  commitMerged(roofGeos, roofMembraneMat, 'Pharmacy_RoofMembrane', false);
  commitMerged(curtainGlassGeos, curtainGlassMat, 'Pharmacy_CurtainGlass', false);
  commitMerged(lobbyGlassGeos, lobbyGlassMat, 'Pharmacy_LobbyGlass', false);
  commitMerged(lobbyWallGeos, lobbyWallMat, 'Pharmacy_LobbyWalls', false);
  commitMerged(lobbyCeilGeos, lobbyCeilGlowMat, 'Pharmacy_LobbyCeilLights', false);
  commitMerged(hedgeGeos, hedgeMat, 'Pharmacy_CourtyardHedges', false);

  return { group, nightMaterials };
}
