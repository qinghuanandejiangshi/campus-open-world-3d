import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SpatialAssetRegistry } from '../assets-system/SpatialAssetRegistry';
import type { BoxColliderSpec, TreeTrunkCollider } from './BoundedEnclaveStage';
import { getMicroGrainNormalMap, mergeStaticGroupByMaterial, upgradeToPhysicalGlass } from './VisualPolish';

export const SOUTH_AXIS_ASSET_IDS = [
  'campus-century-ding',
  'campus-main-gatehouse-west',
  'campus-main-gatehouse-east',
  'campus-gate-boulder',
  'campus-gate-wingwall',
  'campus-avenue-lamp',
  'campus-medical-college',
  'campus-west-electrical',
  'campus-west-computer',
] as const;

export interface SouthAxisBuildDeps {
  registry: SpatialAssetRegistry;
  sampleGroundHeight: (x: number, z: number) => number;
  sampleWaterYAt: (x: number, z: number) => number;
  makeGraniteMat: (wMeters: number, dMeters: number) => THREE.MeshStandardMaterial;
  loadTiled: (url: string, rx: number, ry: number, isColor: boolean) => THREE.Texture;
  roadLineMat: THREE.MeshStandardMaterial;
  trimeshColliders: THREE.Mesh[];
  boxColliders: BoxColliderSpec[];
  treeTrunks: TreeTrunkCollider[];
  lampAnchors: [number, number, number][];
  lampHaloAnchors: [number, number, number][];
  nightMaterialEntries: { mat: THREE.MeshStandardMaterial; night: number; sunset: number; day?: number }[];
  physicalGlassMats: THREE.MeshPhysicalMaterial[];
  /** 将高面数近景建筑微细节（细窗梃、百叶、室内标牌）注册到远距 LOD 剔除池，远景省去 ~150k 三角面 */
  registerDetailLodMesh?: (mesh: THREE.Mesh, cx: number, cz: number) => void;
  /** 将中轴大道行道树/湖岸垂柳直接并入舞台现成树木合批队列（0 额外 DrawCall！） */
  pushBatchedTree: (assetId: 'white-trunk-tree' | 'weeping-willow' | 'red-plum-tree', x: number, z: number, scale: number, rotY: number) => void;
}

/**
 * 线性插值采样西侧（南向）与东侧（北向）实景 OSM 车行道中心 X 坐标，确保所有中轴花坛、路灯与门楼 100% 精准贴合真实路网不侵入车道！
 */
const WEST_LANE_PTS: [number, number][] = [
  [123.8, 4.3],
  [267.0, 9.5],
  [283.2, 10.4],
  [302.1, 13.3],
  [326.0, 17.5],
  [372.0, 19.4],
  [421.4, 5.2],
];
const EAST_LANE_PTS: [number, number][] = [
  [122.8, 36.4],
  [264.9, 41.5],
  [272.7, 41.2],
  [280.9, 40.9],
  [301.1, 39.9],
  [324.1, 38.7],
  [369.8, 39.3],
  [421.0, 46.0],
];

function interpLaneX(pts: [number, number][], z: number): number {
  if (z <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [z0, x0] = pts[i];
    const [z1, x1] = pts[i + 1];
    if (z <= z1) {
      const t = (z - z0) / Math.max(1e-5, z1 - z0);
      return x0 + (x1 - x0) * t;
    }
  }
  return pts[pts.length - 1][1];
}

export function sampleWestLaneCenterX(z: number): number {
  return interpLaneX(WEST_LANE_PTS, z);
}

export function sampleEastLaneCenterX(z: number): number {
  return interpLaneX(EAST_LANE_PTS, z);
}

/** 判定点是否位于礼仪中轴大道、世纪鼎环岛或南主校门广场范围内（供舞台过滤野草/杂灯） */
export function isInSouthCeremonialZone(x: number, z: number): boolean {
  // 中轴双车道及中央绿化带、外侧人行道 (z: 122..392)
  if (z >= 122 && z <= 394) {
    const xW = sampleWestLaneCenterX(z) - 9.8;
    const xE = sampleEastLaneCenterX(z) + 9.8;
    if (x >= xW && x <= xE) return true;
  }
  // 南主校门前广场、门楼、弧形景墙与学府路交汇区 (z: 388..445)
  if (z >= 388 && z <= 448 && x >= -62 && x <= 116) return true;
  return false;
}

function makeRoundedRectShape(w: number, d: number, r: number): THREE.Shape {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const cr = Math.min(r, hw * 0.95, hd * 0.95);
  const s = new THREE.Shape();
  s.moveTo(-hw + cr, -hd);
  s.lineTo(hw - cr, -hd);
  s.quadraticCurveTo(hw, -hd, hw, -hd + cr);
  s.lineTo(hw, hd - cr);
  s.quadraticCurveTo(hw, hd, hw - cr, hd);
  s.lineTo(-hw + cr, hd);
  s.quadraticCurveTo(-hw, hd, -hw, hd - cr);
  s.lineTo(-hw, -hd + cr);
  s.quadraticCurveTo(-hw, -hd, -hw + cr, -hd);
  return s;
}

/** 创建平滑倒角梯形/盾形 2D Shape（+Y in Shape 旋转 -PI/2 后对应世界 -Z 北侧） */
function makeTrapezoidShape(topW: number, botW: number, depth: number, cornerR = 2.0): THREE.Shape {
  // Shape Y=+depth/2 -> world -Z (北边靠近玉带路，较宽); Shape Y=-depth/2 -> world +Z (南边朝校门，较窄)
  const h = depth * 0.5;
  const tw = topW * 0.5;
  const bw = botW * 0.5;
  const r = Math.min(cornerR, bw * 0.6, h * 0.4);
  const s = new THREE.Shape();
  s.moveTo(-bw + r, -h);
  s.lineTo(bw - r, -h);
  s.quadraticCurveTo(bw, -h, bw + (tw - bw) * (r / depth), -h + r);
  s.lineTo(tw - (tw - bw) * (r / depth), h - r);
  s.quadraticCurveTo(tw, h, tw - r, h);
  s.lineTo(-tw + r, h);
  s.quadraticCurveTo(-tw, h, -tw + (tw - bw) * (r / depth), h - r);
  s.lineTo(-bw - (tw - bw) * (r / depth), -h + r);
  s.quadraticCurveTo(-bw, -h, -bw + r, -h);
  return s;
}

function makeEllipseShape(rx: number, rz: number, segs = 40): THREE.Shape {
  const s = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const px = Math.cos(a) * rx;
    const py = Math.sin(a) * rz;
    if (i === 0) s.moveTo(px, py);
    else s.lineTo(px, py);
  }
  return s;
}

/** 绘制白色车道方向箭头贴图（单向箭头，匹配实拍照片 final_step_71.png） */
function createLaneArrowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 256);
  ctx.fillStyle = 'rgba(232, 237, 242, 0.90)';
  // 箭头杆
  ctx.fillRect(52, 92, 24, 148);
  // 箭头尖（指向上方 -V）
  ctx.beginPath();
  ctx.moveTo(64, 14);
  ctx.lineTo(108, 102);
  ctx.lineTo(20, 102);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 构造合批有机修剪灌木球与鲜花簇几何体（2 级细分平滑无尖角多面体感） */
function createOrganicClumpGeometry(radius: number, heightScale: number, detail = 2): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const jitter = 0.88 + 0.18 * Math.sin(x * 13.7 + y * 9.3 + z * 11.1) + 0.08 * Math.cos(x * 23.1 - z * 19.7);
    const ny = Math.max(-0.14 * radius, y * heightScale) + radius * heightScale * 0.42;
    pos.setXYZ(i, x * jitter, ny, z * jitter);
  }
  g.computeVertexNormals();
  return g;
}

/** 绘制 256×256 密簇繁花与暗绿细叶纹理（配合 instanceColor 渲染真实海棠/万寿菊花海，彻底消除塑料多面体感） */
function createFlowerClusterTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  // 深绿紧凑底叶衬托鲜花层次
  ctx.fillStyle = '#385228';
  ctx.fillRect(0, 0, size, size);
  let s = 88412;
  const r = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  // 细密深浅底叶点
  for (let i = 0; i < 320; i++) {
    const x = r() * size, y = r() * size, rad = 4 + r() * 7;
    const g = Math.round(72 + r() * 44);
    ctx.fillStyle = `rgb(${Math.round(g * 0.62)}, ${g}, ${Math.round(g * 0.48)})`;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  // 220 朵高密度纯白/浅灰多瓣小花冠（乘以 instanceColor 自动呈现绯红海棠与明黄万寿菊！）
  for (let i = 0; i < 220; i++) {
    const x = r() * size, y = r() * size, rad = 4.2 + r() * 4.8;
    const v = Math.round(212 + r() * 43);
    ctx.fillStyle = `rgb(${v}, ${v}, ${v})`;
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2 + r() * 0.4;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * rad * 0.48, y + Math.sin(a) * rad * 0.48, rad * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255, 240, 175, 0.9)';
    ctx.beginPath();
    ctx.arc(x, y, rad * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 实景照片 1:1 还原：图书馆南广场 → 双车道礼仪中轴大道（4段几何绿篱中岛）→ 百年青铜世纪鼎梯形环岛 → 胶囊绿化岛 → 南主校门（学府路1号门双门楼+弧形景墙+校名巨石花坛+伸缩门+门卫岗亭）
 */
export function buildSouthCeremonialAxis(deps: SouthAxisBuildDeps): THREE.Group {
  const {
    registry,
    sampleGroundHeight,
    sampleWaterYAt,
    makeGraniteMat,
    loadTiled,
    roadLineMat,
    trimeshColliders,
    boxColliders,
    lampAnchors,
    lampHaloAnchors,
    nightMaterialEntries,
    physicalGlassMats,
    registerDetailLodMesh,
    pushBatchedTree,
  } = deps;

  const root = new THREE.Group();
  root.name = 'SouthCeremonialAxis';
  const microNor = getMicroGrainNormalMap();

  // ---- 共用写实材质（接入真实 Poly Haven 叶片/草坪/石材 PBR 贴图，防极高档 Bloom 过曝发白） ----
  const islandCurbMat = new THREE.MeshStandardMaterial({
    map: loadTiled('/spatial-assets/_shared/fine_granite_paver.png', 0.28, 0.28, true),
    normalMap: loadTiled('/assets/textures/stone_tile_wall/nor.jpg', 0.28, 0.28, false),
    normalScale: new THREE.Vector2(0.55, 0.55),
    color: 0x8f8a81,
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.45,
  });
  const dingApronMat = new THREE.MeshStandardMaterial({
    map: loadTiled('/spatial-assets/_shared/fine_granite_paver.png', 0.35, 0.35, true),
    normalMap: loadTiled('/assets/textures/stone_tile_wall/nor.jpg', 0.35, 0.35, false),
    normalScale: new THREE.Vector2(0.55, 0.55),
    color: 0x8b867d,
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.42,
  });
  const turfBedMat = new THREE.MeshStandardMaterial({
    map: loadTiled('/assets/textures/leafy_grass/diff.jpg', 0.16, 0.16, true),
    normalMap: loadTiled('/assets/textures/leafy_grass/nor.jpg', 0.16, 0.16, false),
    normalScale: new THREE.Vector2(0.85, 0.85),
    color: 0x6ba64e,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.38,
  });
  const hedgeLeafDiff = loadTiled('/assets/textures/leafy_grass/diff.jpg', 0.85, 0.85, true);
  const hedgeLeafNor = loadTiled('/assets/textures/leafy_grass/nor.jpg', 0.85, 0.85, false);
  const hedgeDarkMat = new THREE.MeshStandardMaterial({
    map: hedgeLeafDiff,
    normalMap: hedgeLeafNor,
    normalScale: new THREE.Vector2(1.15, 1.15),
    color: 0x4b7d42,
    roughness: 0.92,
    metalness: 0.0,
  });
  const hedgeGoldMat = new THREE.MeshStandardMaterial({
    map: hedgeLeafDiff,
    normalMap: hedgeLeafNor,
    normalScale: new THREE.Vector2(1.05, 1.05),
    color: 0xc2dc56,
    roughness: 0.90,
    metalness: 0.0,
  });
  const hedgeBurgundyMat = new THREE.MeshStandardMaterial({
    map: hedgeLeafDiff,
    normalMap: hedgeLeafNor,
    normalScale: new THREE.Vector2(1.10, 1.10),
    color: 0x8a3a4a,
    roughness: 0.92,
    metalness: 0.0,
  });
  const sidewalkGraniteMat = makeGraniteMat(4.4, 18.0);
  const plazaWalkMat = makeGraniteMat(18.0, 18.0);

  // 辅助：逐顶点严格贴合真实起伏地形（确保中轴绿岛、缘石与绿篱在 7.2m 实景坡道上零悬空零埋土！）
  const conformGeoToTerrain = (
    geo: THREE.BufferGeometry,
    cx: number,
    cz: number,
    rotY: number,
    yBaseOffset: number
  ) => {
    const pos = geo.attributes.position;
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      const lz = pos.getZ(i);
      const wx = cx + lx * cosY + lz * sinY;
      const wz = cz - lx * sinY + lz * cosY;
      pos.setXYZ(i, wx, sampleGroundHeight(wx, wz) + yBaseOffset + ly, wz);
    }
    geo.computeVertexNormals();
  };

  // 辅助：创建带花岗岩缘石与草坪底床的贴坡景观岛
  const buildCurbedIsland = (
    shape: THREE.Shape,
    cx: number,
    cz: number,
    rotY: number,
    curbH = 0.24,
    _bedTopOffset = 0.18,
    innerScale = 0.94
  ): number => {
    const gy = sampleGroundHeight(cx, cz);
    const curbGeo = new THREE.ExtrudeGeometry(shape, {
      depth: curbH + 0.16,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.04,
      bevelSegments: 1,
      curveSegments: 16,
    });
    curbGeo.rotateX(-Math.PI / 2);
    curbGeo.translate(0, -0.14, 0);
    conformGeoToTerrain(curbGeo, cx, cz, rotY, 0.02);
    const curbMesh = new THREE.Mesh(curbGeo, islandCurbMat);
    curbMesh.receiveShadow = true;
    curbMesh.castShadow = false;
    root.add(curbMesh);
    trimeshColliders.push(curbMesh);

    const bedGeo = new THREE.ExtrudeGeometry(shape, { depth: curbH + 0.055, bevelEnabled: false, curveSegments: 16 });
    bedGeo.rotateX(-Math.PI / 2);
    bedGeo.scale(innerScale, 1, innerScale);
    conformGeoToTerrain(bedGeo, cx, cz, rotY, 0.032);
    const bedMesh = new THREE.Mesh(bedGeo, turfBedMat);
    bedMesh.receiveShadow = true;
    root.add(bedMesh);
    trimeshColliders.push(bedMesh);
    return gy;
  };

  // =========================================================================
  // 1. 两侧礼仪大道人行花岗岩步道 (z = 126 .. 396，每 6m 加密贴坡采样并注册实心物理碰撞！)
  // =========================================================================
  const buildSidewalkStrip = (isWest: boolean) => {
    const zSamples: number[] = [];
    for (let zs = 126; zs <= 396; zs += 6) zSamples.push(zs);
    const halfW = 2.05;
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    let dist = 0;
    for (let i = 0; i < zSamples.length; i++) {
      const z = zSamples[i];
      const laneX = isWest ? sampleWestLaneCenterX(z) : sampleEastLaneCenterX(z);
      const cx = isWest ? laneX - 7.15 : laneX + 7.15;
      if (i > 0) {
        const pz = zSamples[i - 1];
        const px = isWest ? sampleWestLaneCenterX(pz) - 7.15 : sampleEastLaneCenterX(pz) + 7.15;
        dist += Math.hypot(cx - px, z - pz);
      }
      const lx = cx - halfW;
      const rx = cx + halfW;
      const yL = sampleGroundHeight(lx, z) + 0.055;
      const yR = sampleGroundHeight(rx, z) + 0.055;
      pos.push(lx, yL, z, rx, yR, z);
      uvs.push(0, dist / 4.5, 1, dist / 4.5);
      if (i < zSamples.length - 1) {
        const b = i * 2;
        idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, sidewalkGraniteMat);
    m.receiveShadow = true;
    root.add(m);
    trimeshColliders.push(m);
  };
  buildSidewalkStrip(true);
  buildSidewalkStrip(false);

  // 收集全中轴修剪绿篱块（按 3 种生态色合批，仅 3 DrawCall！）
  const darkHedgeParts: THREE.BufferGeometry[] = [];
  const goldHedgeParts: THREE.BufferGeometry[] = [];
  const burgHedgeParts: THREE.BufferGeometry[] = [];
  const pushHedgeBlock = (
    target: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    w: number,
    h: number,
    d: number,
    rotY = 0
  ) => {
    // 顶部微收梯台修剪灌木造型 + 逐顶点贴坡高度采样 + 世界尺度三向 UV（长段绿篱在坡道上依然严丝合缝！）
    const segZ = Math.max(1, Math.min(10, Math.round(d / 6.0)));
    const raw = new THREE.BoxGeometry(w, h, d, 1, 1, segZ);
    const p = raw.attributes.position;
    const baseOffset = wy - sampleGroundHeight(wx, wz);
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    for (let i = 0; i < p.count; i++) {
      let lx = p.getX(i);
      const ly = p.getY(i);
      let lz = p.getZ(i);
      if (ly > 0) {
        lx *= 0.90;
        lz *= 0.92;
      }
      const gx = wx + lx * cosY + lz * sinY;
      const gz = wz - lx * sinY + lz * cosY;
      const localGround = sampleGroundHeight(gx, gz);
      p.setXYZ(i, gx, localGround + baseOffset + ly + h * 0.5, gz);
    }
    const g = raw.index ? raw.toNonIndexed() : raw;
    g.computeVertexNormals();
    const gp = g.attributes.position;
    const gn = g.attributes.normal;
    const guv = new Float32Array(gp.count * 2);
    for (let i = 0; i < gp.count; i++) {
      const vx = gp.getX(i), vy = gp.getY(i), vz = gp.getZ(i);
      const nx = Math.abs(gn.getX(i)), ny = Math.abs(gn.getY(i)), nz = Math.abs(gn.getZ(i));
      if (ny >= nx && ny >= nz) { guv[i * 2] = vx * 0.45; guv[i * 2 + 1] = vz * 0.45; }
      else if (nx >= nz) { guv[i * 2] = vz * 0.45; guv[i * 2 + 1] = vy * 0.45; }
      else { guv[i * 2] = vx * 0.45; guv[i * 2 + 1] = vy * 0.45; }
    }
    g.setAttribute('uv', new THREE.BufferAttribute(guv, 2));
    target.push(g);
  };

  // 鲜花与球形灌木 InstancedMesh 收集池
  const flowerSpots: { x: number; y: number; z: number; sx: number; sy: number; sz: number; rotY: number; color: number }[] = [];
  const shrubBallSpots: { x: number; y: number; z: number; s: number; color: number }[] = [];
  let lcg = 20261223;
  const nextRand = () => {
    lcg = (lcg * 1664525 + 1013904223) >>> 0;
    return lcg / 4294967296;
  };

  // =========================================================================
  // 2. 上段中轴 4 座矩形成排几何绿篱中岛 (z = 132 .. 254，精确还原航拍图 final_step_51.png!)
  // =========================================================================
  const upperIslands: [number, number][] = [
    [132.5, 158.0],
    [164.0, 189.5],
    [195.5, 221.0],
    [227.0, 253.0],
  ];
  const axisSlopeYaw = Math.atan2(
    (sampleWestLaneCenterX(253) + sampleEastLaneCenterX(253)) * 0.5 -
      (sampleWestLaneCenterX(132.5) + sampleEastLaneCenterX(132.5)) * 0.5,
    253 - 132.5
  );

  upperIslands.forEach(([z0, z1], idx) => {
    const cz = (z0 + z1) * 0.5;
    const xW = sampleWestLaneCenterX(cz) + 5.65;
    const xE = sampleEastLaneCenterX(cz) - 5.65;
    const cx = (xW + xE) * 0.5;
    const islandW = Math.max(12.0, xE - xW - 1.6);
    const islandD = z1 - z0;
    const shape = makeRoundedRectShape(islandW, islandD, 1.4);
    const gy = buildCurbedIsland(shape, cx, cz, axisSlopeYaw, 0.24, 0.18, 0.94);

    // 航拍图标志性黄绿/深绿交错几何模纹绿篱带（金叶女贞 + 翠绿冬青分段铺排）
    const rows = 4;
    const rowStep = (islandD - 3.6) / rows;
    const cosY = Math.cos(axisSlopeYaw);
    const sinY = Math.sin(axisSlopeYaw);
    for (let r = 0; r < rows; r++) {
      const localZ = -islandD * 0.5 + 1.8 + (r + 0.5) * rowStep;
      const isGoldRow = (r + idx) % 2 === 0;
      for (const side of [-1, 1]) {
        const localX = side * (islandW * 0.28);
        const wx = cx + localX * cosY + localZ * sinY;
        const wz = cz - localX * sinY + localZ * cosY;
        const target = isGoldRow ? goldHedgeParts : darkHedgeParts;
        pushHedgeBlock(target, wx, gy + 0.22, wz, islandW * 0.34, isGoldRow ? 0.56 : 0.72, rowStep * 0.76, axisSlopeYaw);
        // 内缘互补细色带，营造层次感
        const innerX = side * (islandW * 0.09);
        const iwx = cx + innerX * cosY + localZ * sinY;
        const iwz = cz - innerX * sinY + localZ * cosY;
        pushHedgeBlock(isGoldRow ? darkHedgeParts : goldHedgeParts, iwx, gy + 0.22, iwz, islandW * 0.12, 0.44, rowStep * 0.68, axisSlopeYaw);
      }
    }

    // 沿中轴脊线栽植成排端庄圆冠乔木（每座岛 2 棵，首岛北端额外 1 棵迎宾大树，完全对齐航拍图！）
    const treeLocalZs = idx === 0 ? [-islandD * 0.36, 0.0, islandD * 0.34] : [-islandD * 0.25, islandD * 0.25];
    for (const lz of treeLocalZs) {
      const tx = cx + lz * sinY;
      const tz = cz + lz * cosY;
      pushBatchedTree('white-trunk-tree', tx, tz, 1.04 + nextRand() * 0.14, nextRand() * Math.PI * 2);
    }

    // 岛间人行花岗岩横道连接带（贴坡适配）
    if (idx < upperIslands.length - 1) {
      const gapZ = (z1 + upperIslands[idx + 1][0]) * 0.5;
      const gapX = (sampleWestLaneCenterX(gapZ) + sampleEastLaneCenterX(gapZ)) * 0.5;
      const gapGeo = new THREE.BoxGeometry(islandW + 2.2, 0.08, 5.4, 4, 1, 2);
      conformGeoToTerrain(gapGeo, gapX, gapZ, axisSlopeYaw, 0.04);
      const gapPad = new THREE.Mesh(gapGeo, plazaWalkMat);
      gapPad.receiveShadow = true;
      root.add(gapPad);
    }
  });

  // =========================================================================
  // 3. 核心地标区：玉带路南侧梯形「百年青铜世纪鼎」中轴环岛 (z = 274 .. 314)
  // 100% 还原实拍图 final_step_49.png + 航拍图 final_step_51.png!
  // =========================================================================
  {
    const zNorth = 275.0;
    const zSouth = 313.0;
    const cz = (zNorth + zSouth) * 0.5; // 294.0
    const depth = zSouth - zNorth;      // 38.0m
    const wNorth = (sampleEastLaneCenterX(zNorth) - sampleWestLaneCenterX(zNorth)) - 13.0; // ~17.5m
    const wSouth = (sampleEastLaneCenterX(zSouth) - sampleWestLaneCenterX(zSouth)) - 12.6; // ~11.4m
    const cx = (sampleWestLaneCenterX(cz) + sampleEastLaneCenterX(cz)) * 0.5; // ~26.25

    const trapShape = makeTrapezoidShape(wNorth, wSouth, depth, 2.8);
    const gy = buildCurbedIsland(trapShape, cx, cz, 0.03, 0.26, 0.20, 0.94);

    // 世纪鼎前花岗岩观礼步台（让玩家可以从南侧/两侧走到鼎前细看兽面纹与铭文碑）
    const apronShape = makeEllipseShape(4.4, 4.1, 32);
    const apronGeo = new THREE.ExtrudeGeometry(apronShape, { depth: 0.14, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.03, bevelSegments: 1 });
    apronGeo.rotateX(-Math.PI / 2);
    const apronMesh = new THREE.Mesh(apronGeo, dingApronMat);
    const dingX = cx + 0.35;
    const dingZ = 300.2;
    const dingY = sampleGroundHeight(dingX, dingZ);
    apronMesh.position.set(dingX, dingY + 0.22, dingZ);
    apronMesh.receiveShadow = true;
    root.add(apronMesh);

    // 实例化 Blender 精建的「青铜世纪鼎 + 八角花岗岩基座 + 斜置铭文碑」（面朝南 +Z 迎接校门来客！）
    if (registry.get('campus-century-ding')) {
      const dingObj = registry.instantiate('campus-century-ding');
      dingObj.name = 'Hero_CampusCenturyDing';
      dingObj.position.set(dingX, dingY + 0.35, dingZ);
      dingObj.rotation.y = 0; // 正面斜置铭文碑与双前足朝向南主校门 (+Z)
      dingObj.scale.setScalar(1.12); // 宏伟庄重 ~4.3m 高，中轴远望一眼可辨！
      root.add(dingObj);

      // 世纪鼎实心物理碰撞体（仅包裹花岗岩基座与铭文碑，周边花坛环道畅行）
      boxColliders.push({
        cx: dingX,
        cy: dingY + 2.15,
        cz: dingZ + 0.25,
        hx: 1.95,
        hy: 2.0,
        hz: 2.15,
        rotY: 0,
      });
    }

    // 实拍图 final_step_49.png 标志性景致：
    // (a) 铭文碑正前方弧形绯红/玫红海棠花带 + 金黄万寿菊环带
    for (let i = 0; i < 68; i++) {
      const ang = -Math.PI * 0.42 + (i / 67) * Math.PI * 0.84;
      const rad = 2.45 + (i % 3) * 0.46 + nextRand() * 0.25;
      const fx = dingX + Math.sin(ang) * rad * 1.15;
      const fz = dingZ + 0.75 + Math.cos(ang) * rad * 0.88;
      const isFrontRed = Math.abs(ang) < 0.72;
      flowerSpots.push({
        x: fx,
        y: sampleGroundHeight(fx, fz) + 0.34,
        z: fz,
        sx: 0.46 + nextRand() * 0.24,
        sy: 0.32 + nextRand() * 0.18,
        sz: 0.46 + nextRand() * 0.24,
        rotY: nextRand() * Math.PI * 2,
        color: isFrontRed
          ? (i % 3 === 0 ? 0xf2b922 : 0xd93654) // 万寿菊金黄与海棠绯红交织
          : (nextRand() > 0.4 ? 0x6ca33b : 0x86b843), // 两侧嫩绿地被
      });
    }

    // (b) 世纪鼎正后方连贯无缝 U 型深绿修剪背景绿篱墙（高 1.72m，完全呼应实拍图 final_step_49.png！）
    pushHedgeBlock(darkHedgeParts, dingX, gy + 0.24, dingZ - 3.65, 8.6, 1.72, 1.45, 0.03);
    pushHedgeBlock(darkHedgeParts, dingX - 3.95, gy + 0.24, dingZ - 2.25, 1.45, 1.62, 3.6, 0.14);
    pushHedgeBlock(darkHedgeParts, dingX + 3.95, gy + 0.24, dingZ - 2.25, 1.45, 1.62, 3.6, -0.14);

    // (c) 背景绿篱后侧（环岛北半部 z = 277 .. 294）：红花檵木暗红灌木团 + 黄绿交错模纹绿篱 + 2 棵高大乔木
    pushHedgeBlock(burgHedgeParts, dingX + 3.2, gy + 0.24, dingZ - 6.8, 3.8, 1.15, 3.2, 0.10);
    pushHedgeBlock(burgHedgeParts, dingX - 3.4, gy + 0.24, dingZ - 6.8, 3.6, 1.05, 3.0, -0.10);
    pushHedgeBlock(goldHedgeParts, cx - 3.5, gy + 0.24, 282.5, 5.4, 0.62, 6.2, 0.03);
    pushHedgeBlock(goldHedgeParts, cx + 3.5, gy + 0.24, 282.5, 5.4, 0.62, 6.2, 0.03);
    pushHedgeBlock(darkHedgeParts, cx, gy + 0.24, 278.5, 9.6, 0.78, 2.2, 0.03);
    pushBatchedTree('white-trunk-tree', cx - 3.2, 285.5, 1.12, 0.6);
    pushBatchedTree('white-trunk-tree', cx + 3.2, 285.5, 1.08, 2.1);
    // 环岛北缘球形修剪灌木点缀
    for (const [sx, sz, col] of [
      [cx - 5.2, 290.5, 0x5c2330],
      [cx + 5.2, 290.5, 0x5c2330],
      [cx - 4.8, 280.0, 0x30602e],
      [cx + 4.8, 280.0, 0x30602e],
      [cx, 288.5, 0x622432],
    ] as [number, number, number][]) {
      shrubBallSpots.push({ x: sx, y: sampleGroundHeight(sx, sz) + 0.24, z: sz, s: 0.95 + nextRand() * 0.35, color: col });
    }
  }

  // =========================================================================
  // 4. 下段中轴细长胶囊形绿化隔离岛 (z = 322 .. 384，连接世纪鼎环岛与南主校门)
  // 精准还原航拍图 final_step_51.png 下中段红绿双色胶囊隔离带！
  // =========================================================================
  {
    const zN = 322.0;
    const zS = 383.0;
    const cz = (zN + zS) * 0.5; // 352.5
    const xW = sampleWestLaneCenterX(cz) + 5.4;
    const xE = sampleEastLaneCenterX(cz) - 5.4;
    const cx = (xW + xE) * 0.5; // ~28.8
    const capW = Math.max(5.8, Math.min(7.8, xE - xW - 1.4));
    const capD = zS - zN;
    const capYaw = Math.atan2(
      (sampleWestLaneCenterX(zS) + sampleEastLaneCenterX(zS)) * 0.5 -
        (sampleWestLaneCenterX(zN) + sampleEastLaneCenterX(zN)) * 0.5,
      zS - zN
    );
    const capShape = makeRoundedRectShape(capW, capD, capW * 0.48);
    const gy = buildCurbedIsland(capShape, cx, cz, capYaw, 0.24, 0.18, 0.93);

    // 外圈深绿冬青绿篱 + 中心整条红花檵木紫红灌木带 + 球形绿篱点缀
    const sinY = Math.sin(capYaw);
    const cosY = Math.cos(capYaw);
    for (const side of [-1, 1]) {
      const lx = side * (capW * 0.29);
      pushHedgeBlock(darkHedgeParts, cx + lx * cosY, gy + 0.22, cz - lx * sinY, capW * 0.24, 0.72, capD - 6.8, capYaw);
    }
    pushHedgeBlock(burgHedgeParts, cx, gy + 0.22, cz, capW * 0.28, 0.88, capD - 9.5, capYaw);
    for (let lz = -capD * 0.40; lz <= capD * 0.40 + 0.1; lz += 9.5) {
      const bx = cx + lz * sinY;
      const bz = cz + lz * cosY;
      shrubBallSpots.push({ x: bx, y: sampleGroundHeight(bx, bz) + 0.24, z: bz, s: 0.92, color: 0x30612e });
    }
  }

  // =========================================================================
  // 5. 南主校门（学府路1号门 / 中门）完整建筑群与广场 (z = 388 .. 436)
  // 100% 还原航拍图 final_step_51.png + 近景图 final_step_71.png!
  // =========================================================================
  const gateCenterX = 27.3;
  const gateLineZ = 399.5;
  const gateGroundY = sampleGroundHeight(gateCenterX, gateLineZ);

    // 5.1 宏阔平滑柏油校门前广场（通过 loadTiled 直接绑定真实 asphalt_02 贴图，匹配实拍深灰柏油质感！）
  {
    const forecourtMat = new THREE.MeshStandardMaterial({
      map: loadTiled('/assets/textures/asphalt_02/diff.jpg', 18, 7, true),
      normalMap: loadTiled('/assets/textures/asphalt_02/nor.jpg', 18, 7, false),
      roughnessMap: loadTiled('/assets/textures/asphalt_02/rough.jpg', 18, 7, false),
      color: new THREE.Color(0x7c828a),
      roughness: 0.90,
      metalness: 0.0,
      envMapIntensity: 0.42,
    });
    const apronGeo = new THREE.PlaneGeometry(126, 46, 20, 10);
    apronGeo.rotateX(-Math.PI / 2);
    apronGeo.translate(gateCenterX, 0, 411.5);
    const p = apronGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      p.setY(i, sampleGroundHeight(p.getX(i), p.getZ(i)) + 0.044);
    }
    apronGeo.computeVertexNormals();
    const apron = new THREE.Mesh(apronGeo, forecourtMat);
    apron.name = 'MainGateAsphaltForecourt';
    apron.receiveShadow = true;
    root.add(apron);
    trimeshColliders.push(apron);

    // 学府路南缘人行道花岗岩路沿石带（z = 434.5）
    const southCurb = new THREE.Mesh(new THREE.BoxGeometry(126, 0.14, 0.42), islandCurbMat);
    southCurb.position.set(gateCenterX, gateGroundY + 0.08, 434.5);
    southCurb.receiveShadow = true;
    root.add(southCurb);
  }

  // 5.2 对称双主门楼（西门楼 x=0.0, 东门楼 x=54.6, 净跨 44m 宏阔气派，完全不挡双车道！）
  const placeGatehouse = (assetId: 'campus-main-gatehouse-west' | 'campus-main-gatehouse-east', gx: number, gz: number) => {
    if (!registry.get(assetId)) return;
    const obj = registry.instantiate(assetId);
    const gy = sampleGroundHeight(gx, gz);
    obj.position.set(gx, gy, gz);
    obj.rotation.y = 0;
    obj.traverse((c) => {
      if (!(c as THREE.Mesh).isMesh) return;
      const m = c as THREE.Mesh;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      const next = mats.map((rm) => {
        if (!(rm instanceof THREE.MeshStandardMaterial)) return rm;
        if (rm.name === 'Mat_Gate_CurtainGlass' || rm.name === 'Mat_Gate_SkylightGlass') {
          const pg = upgradeToPhysicalGlass(rm, 'curtain');
          physicalGlassMats.push(pg);
          return pg;
        }
        if (rm.name === 'Mat_Gate_InteriorWarm') {
          rm.emissive.setHex(0xffdf9e);
          rm.emissiveIntensity = 0.25;
          nightMaterialEntries.push({ mat: rm, day: 0.25, sunset: 1.05, night: 2.1 });
        }
        return rm;
      });
      m.material = Array.isArray(m.material) ? next : next[0];
    });
    root.add(obj);

    // 精准双盒碰撞体：高砖塔楼 + 内侧玻璃门卫室
    const isWest = assetId.endsWith('west');
    const towerX = gx + (isWest ? -2.8 : 2.8);
    const glassX = gx + (isWest ? 2.1 : -2.1);
    boxColliders.push(
      { cx: towerX, cy: gy + 4.2, cz: gz, hx: 2.55, hy: 4.2, hz: 3.75, rotY: 0 },
      { cx: glassX, cy: gy + 2.8, cz: gz, hx: 2.55, hy: 2.8, hz: 3.75, rotY: 0 }
    );
  };
  placeGatehouse('campus-main-gatehouse-west', 0.0, gateLineZ);
  placeGatehouse('campus-main-gatehouse-east', 54.6, gateLineZ);

  // 5.3 门楼左右外展弧形校园石材砖柱景墙（西翼 5 跨 + 东翼 5 跨，全合批仅 ~5 DrawCall！）
  if (registry.get('campus-gate-wingwall')) {
    const wingwallGroup = new THREE.Group();
    wingwallGroup.name = 'MainGateWingwallsMerged';
    root.add(wingwallGroup);
    const wallBayLen = 9.15;
    const wallCountPerSide = 5;
    for (const side of [-1, 1]) {
      // 从门楼外立面起点 (-5.25 / +59.85, z=400.2) 向外微凹弧形展开至学府路北侧
      let curX = side < 0 ? -5.2 : 59.8;
      let curZ = 400.2;
      for (let i = 0; i < wallCountPerSide; i++) {
        // 弧度由 0.14 rad 舒缓过渡至 0.28 rad，复刻航拍图优雅外展八字弧线
        const arcAngle = side * (0.12 + i * 0.036);
        const dx = side * Math.cos(Math.abs(arcAngle)) * wallBayLen;
        const dz = Math.sin(Math.abs(arcAngle)) * wallBayLen;
        const midX = curX + dx * 0.5;
        const midZ = curZ + dz * 0.5;
        const yaw = -arcAngle; // 让景墙正面(-Y->+Z)始终朝南面向学府路
        const gy = sampleGroundHeight(midX, midZ);

        const seg = registry.instantiate('campus-gate-wingwall');
        seg.position.set(midX, gy, midZ);
        seg.rotation.y = yaw;
        wingwallGroup.add(seg);

        // 墙脚前置花池灌木（精准落在景墙南面花槽内）
        const nx = Math.sin(yaw);
        const nz = Math.cos(yaw);
        for (const t of [-2.4, 0.4, 3.0]) {
          const sx = midX + t * Math.cos(yaw) + nx * 0.72;
          const sz = midZ - t * Math.sin(yaw) + nz * 0.72;
          shrubBallSpots.push({ x: sx, y: gy + 0.34, z: sz, s: 0.48, color: 0x356930 });
        }

        boxColliders.push({
          cx: midX,
          cy: gy + 2.2,
          cz: midZ,
          hx: wallBayLen * 0.5,
          hy: 2.2,
          hz: 0.65,
          rotY: yaw,
        });

        curX += dx;
        curZ += dz;
      }
      // 东翼最外端补齐对称收口砖柱，使左右弧形翼墙严丝合缝
      if (side > 0) {
        const ey = sampleGroundHeight(curX, curZ);
        const endPierMat = new THREE.MeshStandardMaterial({ color: 0x62362c, roughness: 0.78 });
        const endPier = new THREE.Mesh(new THREE.BoxGeometry(1.5, 4.35, 1.08), endPierMat);
        endPier.position.set(curX, ey + 2.18, curZ);
        endPier.rotation.y = -0.26;
        endPier.castShadow = true;
        endPier.receiveShadow = true;
        const endCap = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.18, 1.2), islandCurbMat);
        endCap.position.set(curX, ey + 4.42, curZ);
        endCap.rotation.y = -0.26;
        wingwallGroup.add(endPier, endCap);
      }
    }
    mergeStaticGroupByMaterial(wingwallGroup, { namePrefix: 'GateWingwall' });
  }

  // 5.4 中央独立米白门卫岗亭（位于校名石岛后方车道中线处，匹配实拍图 final_step_71.png!）
  {
    const bx = gateCenterX;
    const bz = 394.5;
    const by = sampleGroundHeight(bx, bz);
    const boothGroup = new THREE.Group();
    boothGroup.position.set(bx, by, bz);

    const boothCreamMat = new THREE.MeshStandardMaterial({ color: 0xe8e2d5, roughness: 0.65, metalness: 0.05 });
    const boothRoofMat = new THREE.MeshStandardMaterial({ color: 0x3b3532, roughness: 0.55, metalness: 0.35 });
    const boothGlassMat = upgradeToPhysicalGlass(
      new THREE.MeshStandardMaterial({ color: 0x2a455a, roughness: 0.08, metalness: 0.15, transparent: true, opacity: 0.62 }),
      'curtain'
    );
    physicalGlassMats.push(boothGlassMat);
    const boothGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xffdf9a,
      emissiveIntensity: 0.25,
      roughness: 0.7,
    });
    nightMaterialEntries.push({ mat: boothGlowMat, day: 0.25, sunset: 1.0, night: 2.1 });

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.22, 3.5), islandCurbMat);
    plinth.position.y = 0.11;
    const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.96, 3.15), boothCreamMat);
    lowerWall.position.y = 0.70;
    const glassWrap = new THREE.Mesh(new THREE.BoxGeometry(2.30, 1.32, 3.10), boothGlassMat);
    glassWrap.position.y = 1.84;
    const innerCore = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.25, 2.55), boothGlowMat);
    innerCore.position.y = 1.82;
    const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(3.05, 0.28, 3.85), boothRoofMat);
    roofSlab.position.y = 2.66;
    const roofCap = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.14, 3.65), boothCreamMat);
    roofCap.position.y = 2.86;
    for (const cx of [-1.14, 1.14]) {
      for (const cz of [-1.54, 1.54]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.45, 0.12), boothRoofMat);
        post.position.set(cx, 1.44, cz);
        boothGroup.add(post);
      }
    }
    boothGroup.add(plinth, lowerWall, glassWrap, innerCore, roofSlab, roofCap);
    root.add(boothGroup);
    boxColliders.push({ cx: bx, cy: by + 1.45, cz: bz, hx: 1.45, hy: 1.45, hz: 1.85, rotY: 0 });
  }

  // 5.5 银色金属电动伸缩门导轨（平嵌地面不挡车）+ 两侧收回态折叠门体 + 抬起状态智慧道闸杆
  {
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.85 });
    const railTrackMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.78 });
    const boomYellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.38, metalness: 0.22 });
    const boomBoxMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.62 });

    // 横贯双车道的贴地银色不锈钢导轨线 (z = 400.2)
    const track = new THREE.Mesh(new THREE.BoxGeometry(43.5, 0.02, 0.16), railTrackMat);
    track.position.set(gateCenterX, gateGroundY + 0.056, 400.2);
    root.add(track);

    // 两侧靠门楼内侧与中央岗亭边缘整齐收回停放的银色交叉剪式电动伸缩门（全合批 1 DrawCall！）
    const accordionParts: THREE.BufferGeometry[] = [];
    const addRetractedAccordion = (startX: number, dir: number, span: number) => {
      const gy = sampleGroundHeight(startX, 400.2);
      const count = 8;
      for (let i = 0; i <= count; i++) {
        const px = startX + dir * (i / count) * span;
        const post = new THREE.BoxGeometry(0.06, 1.48, 0.56);
        post.translate(px, gy + 0.78, 400.2);
        accordionParts.push(post.toNonIndexed());
        post.dispose();
      }
      const topRail = new THREE.BoxGeometry(span, 0.08, 0.58);
      topRail.translate(startX + dir * span * 0.5, gy + 1.50, 400.2);
      accordionParts.push(topRail.toNonIndexed());
      topRail.dispose();
      const midBar = new THREE.BoxGeometry(span, 0.06, 0.52);
      midBar.translate(startX + dir * span * 0.5, gy + 0.82, 400.2);
      accordionParts.push(midBar.toNonIndexed());
      midBar.dispose();
    };
    addRetractedAccordion(5.5, 1, 2.2);   // 西门楼内侧收回伸缩门
    addRetractedAccordion(49.1, -1, 2.2); // 东门楼内侧收回伸缩门
    addRetractedAccordion(25.2, -1, 2.4); // 中央岛西侧收回伸缩门
    addRetractedAccordion(29.4, 1, 2.4);  // 中央岛东侧收回伸缩门
    if (accordionParts.length > 0) {
      const mergedAcc = mergeGeometries(accordionParts, false);
      accordionParts.forEach((g) => g.dispose());
      if (mergedAcc) root.add(new THREE.Mesh(mergedAcc, steelMat));
    }

    // 中央岗亭左右两台智慧车牌识别道闸（抬杆放行姿态，兼顾真实感与畅行）
    for (const side of [-1, 1]) {
      const gx = gateCenterX + side * 2.15;
      const gy = sampleGroundHeight(gx, 396.5);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.08, 0.36), boomBoxMat);
      box.position.set(gx, gy + 0.54, 396.5);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.8, 0.09), boomYellowMat);
      arm.position.set(gx + side * 0.25, gy + 2.75, 396.5);
      arm.rotation.z = -side * 0.14; // 抬起放行
      root.add(box, arm);
    }
  }

  // 5.6 南主校门正中椭圆花坛岛 + 天然巨石「博学求是」+ 红黄双色鲜花边 + 左侧迎宾乔木（100% 对齐航拍图 & 近景图！）
  {
    const ix = gateCenterX;
    const iz = 412.2;
    const rx = 7.4;
    const rz = 4.6;
    const ovalShape = makeEllipseShape(rx, rz, 44);
    const gy = buildCurbedIsland(ovalShape, ix, iz, 0, 0.32, 0.28, 0.94);

    // 微微隆起的草坪花坛土丘，让巨石自然半嵌扎根（杜绝底部露缝）
    const moundGeo = new THREE.SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.5);
    moundGeo.scale(rx * 0.90, 0.55, rz * 0.88);
    const mound = new THREE.Mesh(moundGeo, turfBedMat);
    mound.position.set(ix, gy + 0.18, iz);
    mound.receiveShadow = true;
    root.add(mound);

    // 实例化 Blender 精建的天然粗面黄褐花岗岩巨石「博学求是」
    if (registry.get('campus-gate-boulder')) {
      const boulder = registry.instantiate('campus-gate-boulder');
      boulder.name = 'Hero_MainGateBoulder';
      boulder.position.set(ix, gy + 0.52, iz - 0.15);
      boulder.rotation.y = 0; // 正面楷书朝南面向学府路 (+Z)
      boulder.scale.setScalar(1.06);
      root.add(boulder);

      boxColliders.push({
        cx: ix,
        cy: gy + 1.9,
        cz: iz - 0.15,
        hx: 4.1,
        hy: 1.6,
        hz: 1.45,
        rotY: 0,
      });
    }

    // 精确复刻航拍图 final_step_51.png 的椭圆花坛红黄双色环状鲜花带：
    // 正中前缘明亮金黄鲜花 + 左右两侧弧缘绚丽玫红/粉红鲜花！
    for (let ring = 0; ring < 2; ring++) {
      const count = ring === 0 ? 64 : 46;
      const scaleR = ring === 0 ? 0.86 : 0.72;
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2;
        const fx = ix + Math.cos(ang) * rx * scaleR;
        const fz = iz + Math.sin(ang) * rz * scaleR;
        // 南侧前弧 (sin(ang) > 0.25 且居中) 铺金黄花海；左右弧端铺玫红/粉红花带；北侧铺绿草灌木
        if (Math.sin(ang) < -0.35) continue;
        const isFrontYellow = Math.sin(ang) > 0.48 && Math.abs(Math.cos(ang)) < 0.58;
        flowerSpots.push({
          x: fx,
          y: gy + 0.34 + (ring === 1 ? 0.12 : 0.0),
          z: fz,
          sx: 0.48 + nextRand() * 0.22,
          sy: 0.28 + nextRand() * 0.16,
          sz: 0.48 + nextRand() * 0.22,
          rotY: nextRand() * Math.PI * 2,
          color: isFrontYellow
            ? (nextRand() > 0.3 ? 0xf2c230 : 0xe5a91c) // 明亮金黄三色堇/万寿菊
            : (nextRand() > 0.35 ? 0xd93860 : 0xe8557c), // 绚丽粉红/玫红海棠
        });
      }
    }

    // 复刻近景与航拍图标志性非对称配植：左后侧一棵高大常绿乔木 + 中后侧绿篱 + 右侧暗红/深绿灌木团
    pushBatchedTree('white-trunk-tree', ix - 4.3, iz - 1.5, 1.15, 0.8);
    shrubBallSpots.push(
      { x: ix - 0.6, y: gy + 0.52, z: iz - 2.2, s: 1.05, color: 0x2c5c2d },
      { x: ix + 1.8, y: gy + 0.48, z: iz - 2.0, s: 0.92, color: 0x326630 },
      { x: ix + 4.2, y: gy + 0.45, z: iz - 1.1, s: 1.15, color: 0x5c2432 },
      { x: ix + 4.9, y: gy + 0.38, z: iz + 0.2, s: 0.82, color: 0x2f5f2e }
    );
  }

  // 5.7 门楼前与翼墙外侧人行区浅灰圆顶花岗岩防撞石墩（1 DrawCall InstancedMesh，匹配 final_step_71.png!）
  {
    const bollardPts: [number, number][] = [];
    // 西门楼前人行步道石墩
    for (let x = -18.0; x <= 5.0; x += 2.6) bollardPts.push([x, 406.8]);
    // 东门楼前人行步道石墩
    for (let x = 49.6; x <= 72.6; x += 2.6) bollardPts.push([x, 406.8]);

    const bParts: THREE.BufferGeometry[] = [];
    const shaft = new THREE.CylinderGeometry(0.20, 0.23, 0.46, 12);
    shaft.translate(0, 0.23, 0);
    const dome = new THREE.SphereGeometry(0.20, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
    dome.translate(0, 0.46, 0);
    bParts.push(shaft.toNonIndexed(), dome.toNonIndexed());
    const bGeo = mergeGeometries(bParts, false)!;
    const bInst = new THREE.InstancedMesh(bGeo, islandCurbMat, bollardPts.length);
    bInst.name = 'MainGateStoneBollards';
    bInst.receiveShadow = true;
    const dm = new THREE.Object3D();
    bollardPts.forEach(([bx, bz], i) => {
      dm.position.set(bx, sampleGroundHeight(bx, bz) + 0.04, bz);
      dm.rotation.set(0, 0, 0);
      dm.scale.set(1, 1, 1);
      dm.updateMatrix();
      bInst.setMatrixAt(i, dm.matrix);
    });
    bInst.instanceMatrix.needsUpdate = true;
    root.add(bInst);
  }

  // =========================================================================
  // 6. 中轴双车道斑马线与白色方向箭头（全合批 1 DrawCall，0 坡道 Z-fighting 闪烁！）
  // =========================================================================
  const zebraParts: THREE.BufferGeometry[] = [];
  const addZebra = (cx: number, cz: number, yaw: number, stripes = 7, stripeLen = 3.6) => {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    for (let i = 0; i < stripes; i++) {
      const sx = (i - (stripes - 1) * 0.5) * 0.96;
      const bx = cx + sx * cosY;
      const bz = cz - sx * sinY;
      const geo = new THREE.BoxGeometry(0.46, 0.018, stripeLen, 1, 1, 3);
      conformGeoToTerrain(geo, bx, bz, yaw, 0.094);
      zebraParts.push(geo.index ? geo.toNonIndexed() : geo);
      geo.dispose();
    }
  };
  // 玉带路交叉口四向斑马线
  addZebra(sampleWestLaneCenterX(258), 258.5, 0.04, 8, 3.6);
  addZebra(sampleEastLaneCenterX(258), 257.5, 0.04, 8, 3.6);
  addZebra(sampleWestLaneCenterX(274), 274.0, 0.06, 8, 3.6);
  addZebra(sampleEastLaneCenterX(274), 273.0, -0.04, 8, 3.6);
  // 泓江西路南口斑马线
  addZebra(sampleWestLaneCenterX(130), 130.0, 0.04, 8, 3.6);
  addZebra(sampleEastLaneCenterX(129), 129.0, 0.04, 8, 3.6);
  // 校门入口内侧斑马线
  addZebra(13.8, 390.5, -0.24, 7, 3.2);
  addZebra(41.5, 390.5, 0.14, 7, 3.2);
  if (zebraParts.length > 0) {
    const mergedZebra = mergeGeometries(zebraParts, false);
    zebraParts.forEach((g) => g.dispose());
    if (mergedZebra) {
      const zMesh = new THREE.Mesh(mergedZebra, roadLineMat);
      zMesh.name = 'SouthAxis_MergedZebras';
      root.add(zMesh);
    }
  }

  // 6.2 学府路1号门前黄色禁停网格线（对齐实景校门口交通标线！）
  {
    const yellowGridMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const gridParts: THREE.BufferGeometry[] = [];
    const pushGridBar = (bx: number, bz: number, w: number, l: number, yaw: number) => {
      const g = new THREE.BoxGeometry(w, 0.016, l, 1, 1, 2);
      conformGeoToTerrain(g, bx, bz, yaw, 0.068);
      gridParts.push(g.index ? g.toNonIndexed() : g);
    };
    const gx0 = 27.3, gz0 = 423.5, gw = 26.0, gd = 6.2;
    pushGridBar(gx0, gz0 - gd * 0.5, gw, 0.24, 0);
    pushGridBar(gx0, gz0 + gd * 0.5, gw, 0.24, 0);
    pushGridBar(gx0 - gw * 0.5, gz0, 0.24, gd, 0);
    pushGridBar(gx0 + gw * 0.5, gz0, 0.24, gd, 0);
    for (let ox = -9.5; ox <= 9.5; ox += 4.75) {
      pushGridBar(gx0 + ox, gz0, 0.18, 7.6, Math.PI * 0.25);
      pushGridBar(gx0 + ox, gz0, 0.18, 7.6, -Math.PI * 0.25);
    }
    const mergedGrid = mergeGeometries(gridParts, false);
    if (mergedGrid) {
      const m = new THREE.Mesh(mergedGrid, yellowGridMat);
      m.name = 'MainGateYellowNoParkGrid';
      root.add(m);
    }
  }

  // 6.3 东西双湖滨湖石材栏杆 + 亲水木栈道观景平台 + 滨湖长椅 + 蓝底白字校园指路牌 + 绿岛北端花苞景观灯柱（全线实景氛围细节！）
  {
    const railStoneMat = new THREE.MeshStandardMaterial({ color: 0xd6d2c9, roughness: 0.78, metalness: 0.03 });
    const railMetalMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.42, metalness: 0.65 });
    const woodDeckMat = new THREE.MeshStandardMaterial({ color: 0x8b6242, roughness: 0.80, metalness: 0.04 });
    const benchWhiteMat = new THREE.MeshStandardMaterial({ color: 0xe6e4de, roughness: 0.62, metalness: 0.08 });
    const railParts: THREE.BufferGeometry[] = [];
    const barParts: THREE.BufferGeometry[] = [];

    const addLakesideRailingRun = (isWest: boolean, zStart: number, zEnd: number) => {
      const step = 3.2;
      for (let z = zStart; z <= zEnd; z += step) {
        const lx = isWest ? sampleWestLaneCenterX(z) - 9.4 : sampleEastLaneCenterX(z) + 9.4;
        const gy = sampleGroundHeight(lx, z);
        const post = new THREE.BoxGeometry(0.18, 0.96, 0.18);
        post.translate(lx, gy + 0.48, z);
        railParts.push(post.index ? post.toNonIndexed() : post);
        if (z + step <= zEnd + 0.05) {
          const nz = Math.min(zEnd, z + step);
          const nlx = isWest ? sampleWestLaneCenterX(nz) - 9.4 : sampleEastLaneCenterX(nz) + 9.4;
          const ngy = sampleGroundHeight(nlx, nz);
          const dx = nlx - lx, dy = ngy - gy, dz = nz - z;
          const segLen = Math.hypot(dx, dy, dz);
          const mx = (lx + nlx) * 0.5, my = (gy + ngy) * 0.5, mz = (z + nz) * 0.5;
          const yaw = Math.atan2(dx, dz);
          const pitch = -Math.atan2(dy, Math.hypot(dx, dz));
          for (const rh of [0.84, 0.46]) {
            const bar = new THREE.BoxGeometry(0.08, 0.07, segLen);
            bar.rotateX(pitch);
            bar.rotateY(yaw);
            bar.translate(mx, my + rh, mz);
            barParts.push(bar.index ? bar.toNonIndexed() : bar);
          }
        }
      }
    };
    addLakesideRailingRun(true, 134, 246);
    addLakesideRailingRun(false, 134, 240);
    if (railParts.length > 0) {
      const m = new THREE.Mesh(mergeGeometries(railParts, false)!, railStoneMat);
      m.name = 'TwinLakes_StonePosts';
      m.receiveShadow = true;
      root.add(m);
    }
    if (barParts.length > 0) {
      const m = new THREE.Mesh(mergeGeometries(barParts, false)!, railMetalMat);
      m.name = 'TwinLakes_RailingBars';
      root.add(m);
    }

    // 东西双湖各 1 座实景亲水木栈道观景台（自然探出湖面 + 扶手 + 白色休闲长椅）
    const addViewingDeck = (dx: number, dz: number, extendDirX: number) => {
      const bankY = sampleGroundHeight(dx - extendDirX * 2.2, dz);
      const waterY = sampleWaterYAt(dx + extendDirX * 3.0, dz);
      const deckY = Math.max(waterY + 0.55, bankY - 0.12);
      const dg = new THREE.Group();
      dg.position.set(dx, deckY, dz);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.16, 8.8), woodDeckMat);
      deck.receiveShadow = true;
      dg.add(deck);
      for (const px of [-2.3, 2.3]) {
        for (const pz of [-4.0, 0, 4.0]) {
          const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 2.2, 8), railMetalMat);
          pile.position.set(px, -1.1, pz);
          dg.add(pile);
        }
      }
      // 观景台外沿三面通透木质横杆护栏 + 立柱（告别实心木墙遮挡湖景！）
      for (const pz of [-4.32, -1.44, 1.44, 4.32]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.94, 0.11), woodDeckMat);
        post.position.set(extendDirX * 2.52, 0.50, pz);
        dg.add(post);
      }
      for (const rh of [0.92, 0.54, 0.24]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.08, 8.75), woodDeckMat);
        bar.position.set(extendDirX * 2.52, rh, 0);
        dg.add(bar);
      }
      for (const sz of [-4.32, 4.32]) {
        for (const px of [-2.4, 0.0]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.94, 0.11), woodDeckMat);
          post.position.set(px, 0.50, sz);
          dg.add(post);
        }
        for (const rh of [0.92, 0.54, 0.24]) {
          const sbar = new THREE.Mesh(new THREE.BoxGeometry(5.05, 0.08, 0.09), woodDeckMat);
          sbar.position.set(0, rh, sz);
          dg.add(sbar);
        }
      }
      // 观景台白色双人长椅
      for (const bz of [-2.1, 2.1]) {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.08, 1.85), benchWhiteMat);
        seat.position.set(-extendDirX * 1.1, 0.48, bz);
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.44, 1.85), benchWhiteMat);
        back.position.set(-extendDirX * 1.35, 0.72, bz);
        dg.add(seat, back);
      }
      root.add(dg);
    };
    addViewingDeck(sampleWestLaneCenterX(188) - 12.2, 188.0, -1);
    addViewingDeck(sampleEastLaneCenterX(186) + 12.2, 186.0, 1);

    // 蓝底白字校园道路指路牌（玉带路前 & 泓江西路前右侧路边，100% 对齐实拍图！）
    const makeRoadSignTex = (lines: string[]) => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 256;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#0f4c9a';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 10;
      ctx.strokeRect(10, 10, 492, 236);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 42px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      lines.forEach((ln, i) => ctx.fillText(ln, 38, 66 + i * 64, 440));
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const addRoadSign = (sx: number, sz: number, yaw: number, lines: string[]) => {
      const sy = sampleGroundHeight(sx, sz);
      const sg = new THREE.Group();
      sg.position.set(sx, sy, sz);
      sg.rotation.y = yaw;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 3.3, 10), railMetalMat);
      pole.position.y = 1.65;
      const faceMat = new THREE.MeshStandardMaterial({ map: makeRoadSignTex(lines), roughness: 0.36, metalness: 0.12 });
      const backMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.45, metalness: 0.55 });
      const board = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.12, 0.08), [backMat, backMat, backMat, backMat, faceMat, backMat]);
      board.position.set(0, 2.95, 0);
      sg.add(pole, board);
      root.add(sg);
    };
    addRoadSign(sampleEastLaneCenterX(282) + 8.2, 282.0, 0, ['↑  图 书 馆', '←  电气·计算机学院', '→  医 学 院']);
    addRoadSign(sampleEastLaneCenterX(136) + 8.2, 136.0, 0, ['↑  图书馆正门广场', '←  艺术学院 · 补给站', '→  药学院 · 东湖桥']);

    // 东西双湖中轴北端花苞景观灯柱（z = 130.5，实拍抬头即见图书馆南坡的地标构筑！）
    {
      const bx = (sampleWestLaneCenterX(130.5) + sampleEastLaneCenterX(130.5)) * 0.5;
      const bz = 130.5;
      const by = sampleGroundHeight(bx, bz);
      const budGlowMat = new THREE.MeshStandardMaterial({
        color: 0xfff8e7,
        emissive: 0xffdf9a,
        emissiveIntensity: 0.32,
        roughness: 0.25,
      });
      nightMaterialEntries.push({ mat: budGlowMat, day: 0.32, sunset: 1.5, night: 3.2 });
      const pg = new THREE.Group();
      pg.position.set(bx, by, bz);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.68, 0.72, 12), railStoneMat);
      base.position.y = 0.36;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 4.6, 12), railMetalMat);
      shaft.position.y = 3.0;
      const bud = new THREE.Mesh(new THREE.SphereGeometry(0.56, 14, 12), budGlowMat);
      bud.scale.set(0.85, 1.65, 0.85);
      bud.position.y = 5.95;
      pg.add(base, shaft, bud);
      root.add(pg);
      lampHaloAnchors.push([bx, by + 6.0, bz]);
    }
  }

  // 白色地面方向箭头（东侧车行道朝北入校、西侧车行道朝南出校）
  {
    const arrowMat = new THREE.MeshBasicMaterial({
      map: createLaneArrowTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const arrowGeo = new THREE.PlaneGeometry(1.55, 3.8);
    arrowGeo.rotateX(-Math.PI / 2);
    const arrowSpecs: [number, number, number][] = [];
    for (const az of [150, 200, 244, 344, 384, 412]) {
      // 西侧车行道朝南 (+Z, yaw = PI)
      const wx = sampleWestLaneCenterX(az);
      arrowSpecs.push([wx - 1.8, az, Math.PI], [wx + 1.8, az, Math.PI]);
      // 东侧车行道朝北 (-Z, yaw = 0)
      const ex = sampleEastLaneCenterX(az);
      arrowSpecs.push([ex - 1.8, az, 0], [ex + 1.8, az, 0]);
    }
    const arrowInst = new THREE.InstancedMesh(arrowGeo, arrowMat, arrowSpecs.length);
    const dm = new THREE.Object3D();
    arrowSpecs.forEach(([ax, az, yaw], i) => {
      dm.position.set(ax, sampleGroundHeight(ax, az) + 0.074, az);
      dm.rotation.set(0, yaw, 0);
      dm.scale.set(1, 1, 1);
      dm.updateMatrix();
      arrowInst.setMatrixAt(i, dm.matrix);
    });
    arrowInst.instanceMatrix.needsUpdate = true;
    root.add(arrowInst);
  }

  // =========================================================================
  // 7. 32 盏实景白色分段纺锤柱灯（campus-avenue-lamp，InstancedMesh 合批！）
  // 对齐实拍图 final_step_49.png 右缘与航拍图 final_step_51.png 整齐大道灯列！
  // =========================================================================
  const aveLampLoaded = registry.get('campus-avenue-lamp');
  if (aveLampLoaded) {
    const lampSpots: [number, number][] = [];
    for (let lz = 136; lz <= 390; lz += 17.5) {
      if (lz > 256 && lz < 276) continue; // 避开玉带路交叉口
      lampSpots.push([sampleWestLaneCenterX(lz) - 5.9, lz]);
      lampSpots.push([sampleEastLaneCenterX(lz) + 5.9, lz]);
    }
    // 门楼前广场外缘对称补灯 4 盏
    lampSpots.push([-12.5, 409.5], [-26.0, 413.5], [67.1, 409.5], [80.6, 413.5]);

    aveLampLoaded.template.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(aveLampLoaded.template.matrixWorld).invert();
    const subMat = new THREE.Matrix4();
    const tmpMat = new THREE.Matrix4();
    const dm = new THREE.Object3D();

    const lampWorldMats: THREE.Matrix4[] = lampSpots.map(([lx, lz]) => {
      const ly = sampleGroundHeight(lx, lz);
      lampAnchors.push([lx, ly, lz]);
      lampHaloAnchors.push([lx, ly + 5.25, lz]);
      dm.position.set(lx, ly, lz);
      dm.rotation.set(0, 0, 0);
      dm.scale.copy(aveLampLoaded.template.scale);
      dm.updateMatrix();
      return dm.matrix.clone();
    });

    aveLampLoaded.template.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const src = child as THREE.Mesh;
      subMat.multiplyMatrices(invRoot, src.matrixWorld);
      let matToUse = src.material;
      if (matToUse instanceof THREE.MeshStandardMaterial && matToUse.name === 'Mat_Lamp_LanternGlow') {
        const cloned = matToUse.clone();
        cloned.emissive.setHex(0xffdf9a);
        cloned.emissiveIntensity = 0.25;
        nightMaterialEntries.push({ mat: cloned, day: 0.25, sunset: 1.65, night: 3.4 });
        matToUse = cloned;
      }
      const inst = new THREE.InstancedMesh(src.geometry, matToUse, lampWorldMats.length);
      inst.name = `Inst_AvenueLamp_${src.name}`;
      inst.castShadow = false;
      inst.receiveShadow = true;
      for (let i = 0; i < lampWorldMats.length; i++) {
        tmpMat.multiplyMatrices(lampWorldMats[i], subMat);
        inst.setMatrixAt(i, tmpMat);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      root.add(inst);
    });
  }

  // =========================================================================
  // 8. 两侧行道乔木列队 + 东西双湖滨水垂柳（全部零 DrawCall 并入主舞台合批通道！）
  // =========================================================================
  for (let tz = 136; tz <= 388; tz += 16.0) {
    if (tz > 256 && tz < 276) continue; // 避开玉带路
    // 东侧人行道外缘整排行道树（东西双湖段紧贴人行道与湖岸之间）
    const txE = sampleEastLaneCenterX(tz) + 9.4;
    pushBatchedTree('white-trunk-tree', txE, tz, 0.96 + nextRand() * 0.22, nextRand() * Math.PI * 2);
    // 西侧人行道外缘行道树（z=132..248 紧贴西湖东岸改植垂柳，z>=278 植浓荫行道乔木）
    if (tz >= 278) {
      const txW = sampleWestLaneCenterX(tz) - 9.4;
      pushBatchedTree('white-trunk-tree', txW, tz, 0.96 + nextRand() * 0.22, nextRand() * Math.PI * 2);
    } else if (tz % 32 < 17) {
      pushBatchedTree('weeping-willow', sampleWestLaneCenterX(tz) - 8.6, tz, 0.95 + nextRand() * 0.2, nextRand() * Math.PI * 2);
    }
  }
  // 东西双湖滨水垂柳点缀（精准对齐拓宽后的真实双湖岸坡，浓密柳荫倒映湖面！）
  const willowAnchors: [number, number][] = [
    [-41.5, 146], [-42.2, 174], [-40.5, 204], [-40.2, 232], [-20.0, 251.5],
    [50.0, 148], [49.8, 176], [49.8, 206], [49.8, 234], [74.0, 246.8], [130.0, 134.0], [72.0, 129.0], [104.0, 128.2],
    [-85.0, 288.0], [-145.0, 290.0], [92.0, 282.5], [165.0, 279.5], [245.0, 276.5],
  ];
  for (const [wx, wz] of willowAnchors) {
    pushBatchedTree('weeping-willow', wx, wz, 0.98 + nextRand() * 0.22, nextRand() * Math.PI * 2);
  }
  // 南主校门左右公园绿地树阵与西坡公园观赏树点缀（图书馆广场东/西两侧绝不堆杂树！）
  for (const [px, pz] of [
    [-16, 386], [-28, 392], [-42, 398], [-18, 368], [-34, 372], [-10, 344],
    [70, 386], [82, 392], [96, 398], [72, 368], [88, 372], [64, 344],
  ]) {
    pushBatchedTree('white-trunk-tree', px, pz, 1.05 + nextRand() * 0.2, nextRand() * Math.PI * 2);
  }
  for (const [rx, rz] of [
    [-27.5, 78], [-28.0, 96], [-26.5, 110],
    [-16.0, 256], [62.0, 256],
  ]) {
    pushBatchedTree('red-plum-tree', rx, rz, 0.92 + nextRand() * 0.22, nextRand() * Math.PI * 2);
  }

  // =========================================================================
  // 9. 合批提交全部修剪绿篱块（3 DrawCalls）+ 球形灌木（1 DrawCall）+ 鲜花簇（1 DrawCall）
  // =========================================================================
  if (darkHedgeParts.length > 0) {
    const m = new THREE.Mesh(mergeGeometries(darkHedgeParts, false)!, hedgeDarkMat);
    m.name = 'SouthAxis_DarkHedges';
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  }
  if (goldHedgeParts.length > 0) {
    const m = new THREE.Mesh(mergeGeometries(goldHedgeParts, false)!, hedgeGoldMat);
    m.name = 'SouthAxis_GoldHedges';
    m.castShadow = false;
    m.receiveShadow = true;
    root.add(m);
  }
  if (burgHedgeParts.length > 0) {
    const m = new THREE.Mesh(mergeGeometries(burgHedgeParts, false)!, hedgeBurgundyMat);
    m.name = 'SouthAxis_BurgundyHedges';
    m.castShadow = false;
    m.receiveShadow = true;
    root.add(m);
  }

  if (shrubBallSpots.length > 0) {
    const sbGeo = createOrganicClumpGeometry(0.68, 0.85, 2);
    const sbMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: hedgeLeafDiff,
      normalMap: hedgeLeafNor,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughness: 0.92,
    });
    const sbInst = new THREE.InstancedMesh(sbGeo, sbMat, shrubBallSpots.length);
    sbInst.name = 'SouthAxis_ShrubClumps';
    sbInst.receiveShadow = true;
    const dm = new THREE.Object3D();
    const col = new THREE.Color();
    shrubBallSpots.forEach((sp, i) => {
      dm.position.set(sp.x, sp.y, sp.z);
      dm.rotation.set(0, nextRand() * Math.PI * 2, 0);
      dm.scale.set(sp.s, sp.s * 0.9, sp.s);
      dm.updateMatrix();
      sbInst.setMatrixAt(i, dm.matrix);
      col.setHex(sp.color).multiplyScalar(1.38);
      sbInst.setColorAt(i, col);
    });
    sbInst.instanceMatrix.needsUpdate = true;
    if (sbInst.instanceColor) sbInst.instanceColor.needsUpdate = true;
    root.add(sbInst);
  }

  if (flowerSpots.length > 0) {
    const flGeo = createOrganicClumpGeometry(0.46, 0.56, 2);
    const flTex = createFlowerClusterTexture();
    const flMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: flTex,
      normalMap: microNor,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 0.86,
    });
    const flInst = new THREE.InstancedMesh(flGeo, flMat, flowerSpots.length);
    flInst.name = 'SouthAxis_SeasonalFlowers';
    flInst.receiveShadow = true;
    const dm = new THREE.Object3D();
    const col = new THREE.Color();
    flowerSpots.forEach((fp, i) => {
      dm.position.set(fp.x, fp.y, fp.z);
      dm.rotation.set(0, fp.rotY, 0);
      dm.scale.set(fp.sx, fp.sy, fp.sz);
      dm.updateMatrix();
      flInst.setMatrixAt(i, dm.matrix);
      col.setHex(fp.color);
      flInst.setColorAt(i, col);
    });
    flInst.instanceMatrix.needsUpdate = true;
    if (flInst.instanceColor) flInst.instanceColor.needsUpdate = true;
    root.add(flInst);
  }

  // =========================================================================
  // 10. 中轴大道东西两侧实景精建学院主楼（真实浅暖米陶砖 + 暗炭青 Low-E 玻璃 + 真实大门台阶 + 1F 可步入敞开大厅！）
  //   - 东侧：医学院主楼 (1033752664, campus-medical-college, 121.4m × 37.6m)
  //   - 西侧北：电气信息工程学院 (1033719509/510/511, campus-west-electrical, 116.7m × 53.7m, 10级花岗岩宽台阶+无障碍坡道)
  //   - 西侧南：计算机科学与通信工程学院 (327766622, campus-west-computer, 108.2m × 50.7m, 3级宽台阶+银框通透大厅)
  // =========================================================================
  const pushLocalBox = (
    baseX: number,
    baseY: number,
    baseZ: number,
    rotY: number,
    lx0: number,
    lx1: number,
    ly0: number,
    ly1: number,
    lz0: number,
    lz1: number
  ) => {
    const lcx = (lx0 + lx1) * 0.5;
    const lcy = (ly0 + ly1) * 0.5;
    const lcz = (lz0 + lz1) * 0.5;
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    boxColliders.push({
      cx: baseX + lcx * cosY + lcz * sinY,
      cy: baseY + lcy,
      cz: baseZ - lcx * sinY + lcz * cosY,
      hx: Math.abs(lx1 - lx0) * 0.5,
      hy: Math.abs(ly1 - ly0) * 0.5,
      hz: Math.abs(lz1 - lz0) * 0.5,
      rotY,
    });
  };

  const mountFlankingCollege = (cfg: {
    assetId: string;
    name: string;
    x: number;
    z: number;
    rotY: number;
    /** 局部坐标实体墙碰撞盒列表（避开大门台阶、敞开双开玻璃门与 1F 室内大厅，让玩家畅行入楼！） */
    localWallBoxes: [number, number, number, number, number, number][];
  }) => {
    if (!registry.get(cfg.assetId)) return;
    const gy = sampleGroundHeight(cfg.x, cfg.z);
    const inst = registry.instantiate(cfg.assetId);
    inst.name = cfg.name;
    inst.position.set(cfg.x, gy, cfg.z);
    inst.rotation.y = cfg.rotY;

    inst.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      // 远景微细节剔除：超过中远距离自动隐藏超细窗梃/空调百叶/室内标牌（立省 ~150,000 三角面，楼体与玻璃幕墙 100% 完整保留！）
      if (
        registerDetailLodMesh &&
        /(DarkMullion|WhiteFrame|AcLouver|LobbySign|VerticalGoldSign|GoldSign_Curve)/i.test(mesh.name || '')
      ) {
        registerDetailLodMesh(mesh, cfg.x, cfg.z);
      }
      // 将大门花岗岩台阶、无障碍斜坡与 1F 大厅地板网格直接注册为精确 Trimesh 碰撞，支持顺畅拾级而上走入大厅！
      if (
        mesh.name.includes('GraniteStep') ||
        mesh.name.includes('StepGranite') ||
        mesh.name.includes('LobbyFloor')
      ) {
        trimeshColliders.push(mesh);
      }
      const handleMat = (m: THREE.Material): THREE.Material => {
        if (m instanceof THREE.MeshPhysicalMaterial) {
          physicalGlassMats.push(m);
          mesh.castShadow = false;
          return m;
        }
        if (m instanceof THREE.MeshStandardMaterial) {
          const nm = m.name || '';
          if (nm.includes('LobbyLight')) {
            const cloned = m.clone();
            cloned.emissive.setHex(0xfff9ec);
            cloned.emissiveIntensity = 1.15;
            nightMaterialEntries.push({ mat: cloned, day: 1.15, sunset: 1.75, night: 2.5 });
            mesh.castShadow = false;
            return cloned;
          }
          if (nm.includes('InteriorGlow')) {
            const cloned = m.clone();
            cloned.emissive.setHex(0xffdf9e);
            cloned.emissiveIntensity = 0.06;
            nightMaterialEntries.push({ mat: cloned, day: 0.06, sunset: 0.90, night: 1.85 });
            mesh.castShadow = false;
            return cloned;
          }
          if (nm.includes('GoldSign') || nm.includes('SignGold')) {
            const cloned = m.clone();
            cloned.emissive.setHex(0xfbbf24);
            cloned.emissiveIntensity = 0.06;
            nightMaterialEntries.push({ mat: cloned, day: 0.06, sunset: 0.42, night: 0.95 });
            return cloned;
          }
        }
        return m;
      };
      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map(handleMat)
        : handleMat(mesh.material);
    });

    root.add(inst);
    for (const [lx0, lx1, ly0, ly1, lz0, lz1] of cfg.localWallBoxes) {
      pushLocalBox(cfg.x, gy, cfg.z, cfg.rotY, lx0, lx1, ly0, ly1, lz0, lz1);
    }
  };

  // 东侧医学院主楼（正面朝南面迎玉带路；中央玻璃中庭 X∈[-23.5,-10.5], Z∈[-3.8,+12.6] 敞开 4m 入口可走上 3 级台阶步入 1F 医学院大厅！）
  mountFlankingCollege({
    assetId: 'campus-medical-college',
    name: 'Hero_MedicalCollege_East',
    x: 154.85,
    z: 219.01,
    rotY: 0.1993,
    localWallBoxes: [
      [-60.2, -23.6, 0, 19.6, -12.2, 12.2],  // 西弧形白翼
      [-10.4, 60.2, 0, 19.6, -12.2, 12.2],   // 中东白框+暖陶土东翼
      [-23.6, -10.4, 0, 19.6, -12.2, -3.9],  // 中庭后墙北侧主体
      [-23.6, -19.0, 0.4, 4.5, 6.2, 6.6],    // 中庭左侧玻璃隔断（正中 -19.0..-15.0 留 4m 敞开大门！）
      [-15.0, -10.4, 0.4, 4.5, 6.2, 6.6],    // 中庭右侧玻璃隔断
    ],
  });

  // 西侧北：电气信息工程学院主楼（南入口 10 级宽花岗岩台阶 + 左侧无障碍坡道 + 三层挑空门廊 + X∈[-8.3,+13.3] 1F 大厅完全可步入！）
  mountFlankingCollege({
    assetId: 'campus-west-electrical',
    name: 'Hero_ElectricalCollege_West',
    x: -113.0,
    z: 159.2,
    rotY: 0.032,
    localWallBoxes: [
      [-58.0, -8.4, 0, 21.5, -25.0, 25.0],   // 西半部教学组团
      [13.4, 58.0, 0, 21.5, -25.0, 25.0],    // 东半部教学组团
      [-8.4, 13.4, 0, 21.5, -25.0, 10.5],    // 大厅后侧与北翼主体
      [-5.8, 0.5, 1.35, 5.6, 20.4, 20.8],    // 门厅左侧玻璃侧窗（正中 +0.5..+4.7 留 4.2m 敞开双开门！）
      [4.7, 11.2, 1.35, 5.6, 20.4, 20.8],    // 门厅右侧玻璃侧窗
    ],
  });

  // 西侧南：计算机科学与通信工程学院主楼（北入口 3 级宽台阶 + 暖米陶砖柱廊 + 银框通透玻璃幕墙 + X∈[-10.9,+10.9] 1F 大厅完全可步入！）
  mountFlankingCollege({
    assetId: 'campus-west-computer',
    name: 'Hero_ComputerCollege_West',
    x: -107.5,
    z: 228.0,
    rotY: 0.030,
    localWallBoxes: [
      [-54.0, -11.0, 0, 21.5, -25.0, 25.0],  // 西半部回字合院
      [11.0, 54.0, 0, 21.5, -25.0, 25.0],    // 东半部回字合院
      [-11.0, 11.0, 0, 21.5, -10.5, 25.0],   // 大厅南侧及南翼主体
      [-9.3, -2.0, 0.4, 4.6, -20.8, -20.4],  // 门厅左侧玻璃侧窗（正中 -2.0..+2.0 留 4m 敞开双开门！）
      [2.0, 9.3, 0.4, 4.6, -20.8, -20.4],    // 门厅右侧玻璃侧窗
    ],
  });

  return root;
}
