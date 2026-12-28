import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BoxColliderSpec } from './BoundedEnclaveStage';
import type { BridgeSpec } from './LibraryDistrictData';
import type { QualityTier } from './VisualPolish';

/**
 * 🎄 圣诞节校园限时氛围装扮总开关：
 * 节后只需将 ENABLE_CHRISTMAS_DECOR 设为 false 重新打包发布，即可 100% 无残留恢复校园原貌！
 */
export const ENABLE_CHRISTMAS_DECOR = false;

export interface CampusChristmasDecorHandle {
  group: THREE.Group;
  boxColliders: BoxColliderSpec[];
  obstacleCircles: { x: number; z: number; r: number }[];
  setLightMode: (mode: 'day' | 'sunset' | 'night') => void;
  setQualityLevel: (level: QualityTier, compactLow?: boolean) => void;
  update: (dt: number, focusPos: THREE.Vector3) => void;
}

function createSnowflakeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.98)');
  grad.addColorStop(0.45, 'rgba(240, 249, 255, 0.85)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 轻量 64×64 十字星芒彩灯辉光贴图（1 次静态 Points DrawCall，零动态光源开销，低画质也能看到柔和彩灯光晕） */
function createStarGlowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 28);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 250, 235, 0.72)');
  grad.addColorStop(0.65, 'rgba(255, 240, 210, 0.18)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  // 细腻十字星芒
  ctx.save();
  ctx.translate(32, 32);
  for (let i = 0; i < 2; i++) {
    ctx.rotate(i * Math.PI * 0.5);
    const lg = ctx.createLinearGradient(-28, 0, 28, 0);
    lg.addColorStop(0, 'rgba(255,255,255,0)');
    lg.addColorStop(0.5, 'rgba(255,255,255,0.85)');
    lg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(-28, -1.6, 56, 3.2);
  }
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 生成带有自然星瓣垂枝轮廓的圣诞松针锥体（与普通圆锥同面数、零额外负担，但剪影立体逼真得多！） */
function createScallopedPineCone(radiusBot: number, height: number, lobes = 14): THREE.BufferGeometry {
  const segs = lobes * 2;
  const geo = new THREE.ConeGeometry(radiusBot, height, segs, 1, false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const halfH = height * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (y < -halfH + 0.05 && r > 0.08) {
      const ang = (Math.atan2(z, x) + Math.PI * 2) % (Math.PI * 2);
      const step = Math.round((ang / (Math.PI * 2)) * segs) % segs;
      const isTip = step % 2 === 0;
      const mul = isTip ? 1.07 : 0.82;
      pos.setXYZ(i, x * mul, y + (isTip ? -height * 0.085 : height * 0.04), z * mul);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function pushTransformed(
  list: THREE.BufferGeometry[],
  g: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): void {
  if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
  if (rx !== 0) g.rotateX(rx);
  if (ry !== 0) g.rotateY(ry);
  if (rz !== 0) g.rotateZ(rz);
  g.translate(x, y, z);
  const nonIdx = g.index ? g.toNonIndexed() : g;
  if (g.index) g.dispose();
  if (nonIdx.getAttribute('uv')) nonIdx.deleteAttribute('uv');
  list.push(nonIdx);
}

/**
 * 构建全校圣诞限时氛围装扮（静态合批极低 DrawCall + 0 动态光源 + 4 通道纯材质闪烁彩灯 + 分档按需雪花）：
 * - 图书馆广场正中央 (0.5, 38.2) 矗立 17.5m 巨型地标圣诞树，缠绕 320+ 颗 4 色（暖金/绯红/翠绿/冰蓝）异步闪烁彩灯与螺旋金丝带；
 * - 闪烁完全通过每帧仅更新 4 个材质 emissiveIntensity 浮点标量驱动（0 GPU 缓冲上传、0 PointLight、弱核显/手机同样丝滑）；
 * - 流畅档 / 弱核显 PC / 手机低档自动关闭飘雪（0 粒子开销），中/高/极高分别开启 240 / 480 / 820 片细腻冬日飘雪！
 */
export function buildCampusChristmasDecor(
  sampleGroundHeight: (x: number, z: number) => number,
  mainBridge?: BridgeSpec
): CampusChristmasDecorHandle {
  const group = new THREE.Group();
  group.name = 'CampusChristmasDecor';
  const boxColliders: BoxColliderSpec[] = [];
  const obstacleCircles: { x: number; z: number; r: number }[] = [];

  if (!ENABLE_CHRISTMAS_DECOR) {
    return {
      group,
      boxColliders,
      obstacleCircles,
      setLightMode: () => {},
      setQualityLevel: () => {},
      update: () => {},
    };
  }

  const pineGeos: THREE.BufferGeometry[] = [];
  const trunkGeos: THREE.BufferGeometry[] = [];
  const snowGeos: THREE.BufferGeometry[] = [];
  const redGeos: THREE.BufferGeometry[] = [];
  const goldGeos: THREE.BufferGeometry[] = [];
  const blueGeos: THREE.BufferGeometry[] = [];
  const darkGeos: THREE.BufferGeometry[] = [];

  // 4 通道独立闪烁彩灯几何桶（每通道合批为仅 1 次静态 DrawCall！）
  const twinkleGoldGeos: THREE.BufferGeometry[] = [];
  const twinkleRedGeos: THREE.BufferGeometry[] = [];
  const twinkleGreenGeos: THREE.BufferGeometry[] = [];
  const twinkleCyanGeos: THREE.BufferGeometry[] = [];

  // 静态星芒彩灯光晕粒子坐标与颜色（零逐帧顶点更新，低画质无 Bloom 也能透出迷人灯晕）
  const sparklePos: number[] = [];
  const sparkleCol: number[] = [];
  const SPARKLE_HEX = [
    [1.0, 0.86, 0.38], // 暖金
    [1.0, 0.28, 0.36], // 绯红
    [0.24, 0.96, 0.62], // 翠绿
    [0.36, 0.88, 1.0], // 冰蓝
  ];
  const pushSparkle = (x: number, y: number, z: number, ch: number) => {
    sparklePos.push(x, y, z);
    const c = SPARKLE_HEX[ch % 4];
    sparkleCol.push(c[0], c[1], c[2]);
  };

  // -------------------- 1. 图书馆广场正中央 17.5m 巨型闪烁彩灯圣诞树 (0.5, 38.2) --------------------
  {
    const tx = 0.5;
    const tz = 38.2;
    const ty = sampleGroundHeight(tx, tz);
    const H = 17.5;
    const s = H / 17.5; // 基准 1.0

    // (a) 宏伟八角绯红丝绒鎏金圆台底座 + 白雪覆顶 + 12 根护栏金球桩
    pushTransformed(redGeos, new THREE.CylinderGeometry(4.45 * s, 4.75 * s, 0.62 * s, 16), tx, ty + 0.31 * s, tz);
    pushTransformed(goldGeos, new THREE.CylinderGeometry(4.80 * s, 4.86 * s, 0.12 * s, 16), tx, ty + 0.06 * s, tz);
    pushTransformed(goldGeos, new THREE.CylinderGeometry(4.56 * s, 4.56 * s, 0.10 * s, 16), tx, ty + 0.63 * s, tz);
    pushTransformed(snowGeos, new THREE.CylinderGeometry(4.32 * s, 4.46 * s, 0.18 * s, 16), tx, ty + 0.72 * s, tz);
    for (let p = 0; p < 12; p++) {
      const a = (p / 12) * Math.PI * 2;
      const px = tx + Math.cos(a) * 4.58 * s;
      const pz = tz + Math.sin(a) * 4.58 * s;
      pushTransformed(redGeos, new THREE.CylinderGeometry(0.065, 0.08, 0.92, 6), px, ty + 0.46, pz);
      pushTransformed(goldGeos, new THREE.SphereGeometry(0.115, 6, 5), px, ty + 0.96, pz);
    }
    // 粗壮树干
    pushTransformed(trunkGeos, new THREE.CylinderGeometry(0.46 * s, 0.72 * s, 2.5 * s, 10), tx, ty + 1.85 * s, tz);

    // (b) 8 层星瓣垂枝苍翠松针树冠 + 轻盈枝梢覆雪边 + 丰富金属挂球
    const tiers = 8;
    for (let i = 0; i < tiers; i++) {
      const f = i / (tiers - 1);
      const rBot = (5.15 - f * 4.05) * s;
      const hCone = (3.45 - f * 1.15) * s;
      const yMid = ty + (2.45 + f * 11.75) * s + hCone * 0.34;
      const rotTier = i * 0.39;
      pushTransformed(pineGeos, createScallopedPineCone(rBot, hCone, i < 5 ? 16 : 12), tx, yMid, tz, 0, rotTier, 0);

      // 树冠下缘外圈一层轻薄霜雪星瓣帽（低面数提升层次感与立体度）
      if (i < 7) {
        pushTransformed(
          snowGeos,
          createScallopedPineCone(rBot * 0.985, hCone * 0.24, i < 5 ? 16 : 12),
          tx,
          yMid + hCone * 0.24,
          tz,
          0,
          rotTier,
          0
        );
      }

      // 每层垂枝沿环挂满红 / 金 / 蓝亮面金属圣诞彩球 + 4 色闪烁大彩灯
      const orbCount = Math.max(8, Math.round(18 - f * 10));
      for (let k = 0; k < orbCount; k++) {
        const ang = (k / orbCount) * Math.PI * 2 + rotTier;
        const rad = rBot * 0.95;
        const ox = tx + Math.cos(ang) * rad;
        const oz = tz + Math.sin(ang) * rad;
        const oy = yMid - hCone * 0.40;
        const rOrb = (0.21 - f * 0.05) * s;
        if (k % 2 === 0) {
          // 亮面大号圣诞彩球
          const metalBucket = (k + i) % 3 === 0 ? redGeos : (k + i) % 3 === 1 ? goldGeos : blueGeos;
          pushTransformed(metalBucket, new THREE.SphereGeometry(rOrb, 7, 6), ox, oy, oz);
        } else {
          // 4 通道异步闪烁大灯珠（仅 8 面八面体，超省三角面！）
          const ch = (k + i) % 4;
          const tBucket =
            ch === 0 ? twinkleGoldGeos : ch === 1 ? twinkleRedGeos : ch === 2 ? twinkleGreenGeos : twinkleCyanGeos;
          pushTransformed(tBucket, new THREE.OctahedronGeometry(rOrb * 0.92, 0), ox, oy + 0.05, oz);
          if ((k + i) % 4 === 1 || i >= 5) {
            pushSparkle(ox * 1.0 + Math.cos(ang) * 0.08, oy + 0.05, oz + Math.sin(ang) * 0.08, ch);
          }
        }
      }
    }

    // (c) 双股反向螺旋彩灯串 + 螺旋鎏金拉花丝带（共 210 颗超低面数闪烁灯珠，零卡顿却满树星河！）
    const mainStrandCount = 136;
    for (let k = 0; k < mainStrandCount; k++) {
      const u = k / (mainStrandCount - 1);
      const ang = u * Math.PI * 15.0; // 7.5 圈优雅盘旋直上树顶
      const rad = (5.05 * (1 - u * 0.86) + 0.14) * s;
      const by = ty + (2.35 + u * 13.75) * s;
      const bx = tx + Math.cos(ang) * rad;
      const bz = tz + Math.sin(ang) * rad;
      const ch = k % 4;
      const tBucket =
        ch === 0 ? twinkleGoldGeos : ch === 1 ? twinkleRedGeos : ch === 2 ? twinkleGreenGeos : twinkleCyanGeos;
      pushTransformed(tBucket, new THREE.OctahedronGeometry(0.135 * s, 0), bx, by, bz);
      // 每 3 颗抽样 1 颗叠加柔和星芒光晕
      if (k % 3 === 0) {
        pushSparkle(bx + Math.cos(ang) * 0.12, by, bz + Math.sin(ang) * 0.12, ch);
      }
      // 同轨迹穿插闪亮鎏金拉花丝带片
      if (k % 2 === 0 && k < mainStrandCount - 1) {
        pushTransformed(goldGeos, new THREE.BoxGeometry(0.28 * s, 0.085 * s, 0.085 * s), bx, by - 0.10, bz, 0, -ang + Math.PI * 0.5, 0.22);
      }
    }
    // 第二股反旋彩灯链（74 颗交错织网，树体 360° 无死角璀璨闪烁！）
    const counterStrandCount = 74;
    for (let k = 0; k < counterStrandCount; k++) {
      const u = k / (counterStrandCount - 1);
      const ang = -u * Math.PI * 10.5 + 1.2;
      const rad = (4.92 * (1 - u * 0.85) + 0.16) * s;
      const by = ty + (2.75 + u * 13.2) * s;
      const bx = tx + Math.cos(ang) * rad;
      const bz = tz + Math.sin(ang) * rad;
      const ch = (k + 2) % 4;
      const tBucket =
        ch === 0 ? twinkleGoldGeos : ch === 1 ? twinkleRedGeos : ch === 2 ? twinkleGreenGeos : twinkleCyanGeos;
      pushTransformed(tBucket, new THREE.OctahedronGeometry(0.125 * s, 0), bx, by, bz);
      if (k % 4 === 0) {
        pushSparkle(bx + Math.cos(ang) * 0.12, by, bz + Math.sin(ang) * 0.12, ch);
      }
    }

    // (d) 17.5m 树顶巨型闪耀八角大圣诞星 + 鎏金星光光环
    const starY = ty + 17.25 * s;
    pushTransformed(twinkleGoldGeos, new THREE.OctahedronGeometry(0.92 * s, 0), tx, starY, tz, 0, 0.25, 0, 1.0, 1.48, 0.34);
    pushTransformed(twinkleGoldGeos, new THREE.OctahedronGeometry(0.92 * s, 0), tx, starY, tz, 0, 0.25 + Math.PI * 0.5, 0, 1.0, 1.48, 0.34);
    pushTransformed(twinkleGoldGeos, new THREE.OctahedronGeometry(0.68 * s, 0), tx, starY, tz, 0, 0.25, Math.PI * 0.25, 1.0, 1.0, 0.28);
    pushTransformed(goldGeos, new THREE.TorusGeometry(1.18 * s, 0.065 * s, 7, 20), tx, starY, tz);
    pushSparkle(tx, starY, tz, 0);

    // (e) 环绕八角底座的 14 座巨型丰盛圣诞礼盒堆
    const grandGifts: [number, number, number, number, number, 'red' | 'blue' | 'gold' | 'pine'][] = [
      [2.65, 1.95, 1.25, 1.12, 0.35, 'red'],
      [-2.80, 1.65, 1.32, 1.05, -0.22, 'blue'],
      [0.85, 3.15, 1.18, 1.28, 0.62, 'gold'],
      [-1.75, -2.75, 1.28, 1.10, 0.44, 'red'],
      [2.45, -2.25, 1.15, 0.98, -0.48, 'blue'],
      [-3.15, -0.65, 1.08, 0.94, 0.18, 'gold'],
      [3.25, -0.35, 1.12, 1.22, -0.15, 'pine'],
      [-0.65, 3.25, 1.05, 0.88, 0.85, 'red'],
      [1.75, 2.85, 0.88, 0.82, -0.32, 'pine'],
      [-2.15, 2.55, 0.95, 0.86, 0.52, 'gold'],
      [0.10, -3.25, 1.12, 1.02, 0.12, 'blue'],
      [3.10, 0.95, 0.86, 0.78, 0.42, 'gold'],
      [-3.05, 0.65, 0.92, 0.84, -0.58, 'red'],
      [1.25, -2.95, 0.88, 0.94, -0.25, 'pine'],
    ];
    for (const [gx, gz, gw, gh, grot, col] of grandGifts) {
      const px = tx + gx * s;
      const pz = tz + gz * s;
      const py = ty + 0.78 * s + gh * s * 0.5;
      const boxBucket = col === 'red' ? redGeos : col === 'blue' ? blueGeos : col === 'gold' ? goldGeos : pineGeos;
      const ribBucket = col === 'gold' ? redGeos : goldGeos;
      pushTransformed(boxBucket, new THREE.BoxGeometry(gw * s, gh * s, gw * s), px, py, pz, 0, grot, 0);
      pushTransformed(ribBucket, new THREE.BoxGeometry(gw * s * 1.04, gh * s * 1.03, gw * s * 0.16), px, py, pz, 0, grot, 0);
      pushTransformed(ribBucket, new THREE.BoxGeometry(gw * s * 0.16, gh * s * 1.03, gw * s * 1.04), px, py, pz, 0, grot, 0);
    }

    // 精确八角圆台碰撞体 + NPC 避障圆（严防玩家/NPC/车辆穿入树干、底座与礼盒堆，四周广场宽敞通行）
    boxColliders.push({
      cx: tx,
      cy: ty + 3.2,
      cz: tz,
      hx: 4.55,
      hy: 3.2,
      hz: 4.55,
      rotY: 0,
    });
    obstacleCircles.push({ x: tx, z: tz, r: 5.15 });
  }

  // -------------------- 2. 校园其余核心地标对称中小型圣诞松树（全部复用同一闪烁灯通道！） --------------------
  const addMiniChristmasTree = (tx: number, tz: number, height: number, withGifts: boolean, addCollider: boolean) => {
    const ty = sampleGroundHeight(tx, tz);
    const scale = height / 11.5;
    pushTransformed(trunkGeos, new THREE.CylinderGeometry(0.32 * scale, 0.48 * scale, 1.9 * scale, 8), tx, ty + 0.95 * scale, tz);
    if (withGifts) {
      pushTransformed(snowGeos, new THREE.CylinderGeometry(3.1 * scale, 3.35 * scale, 0.30 * scale, 16), tx, ty + 0.15 * scale, tz);
    }
    const tiers = 4;
    for (let i = 0; i < tiers; i++) {
      const f = i / (tiers - 1);
      const rBot = (3.45 - f * 2.55) * scale;
      const hCone = (2.65 - f * 0.72) * scale;
      const yMid = ty + (1.65 + f * 7.85) * scale + hCone * 0.36;
      pushTransformed(pineGeos, createScallopedPineCone(rBot, hCone, 10), tx, yMid, tz, 0, i * 0.6, 0);
      const orbCount = Math.max(4, Math.round(7 - f * 3));
      for (let k = 0; k < orbCount; k++) {
        const ang = (k / orbCount) * Math.PI * 2 + i * 0.75;
        const rad = rBot * 0.92;
        const ox = tx + Math.cos(ang) * rad;
        const oz = tz + Math.sin(ang) * rad;
        const oy = yMid - hCone * 0.36;
        const rOrb = 0.13 * Math.max(0.75, scale);
        const ch = (k + i) % 4;
        const tBucket =
          ch === 0 ? twinkleGoldGeos : ch === 1 ? twinkleRedGeos : ch === 2 ? twinkleGreenGeos : twinkleCyanGeos;
        pushTransformed(tBucket, new THREE.OctahedronGeometry(rOrb, 0), ox, oy, oz);
      }
    }
    const topY = ty + 10.6 * scale;
    pushTransformed(twinkleGoldGeos, new THREE.OctahedronGeometry(0.52 * Math.max(0.7, scale), 0), tx, topY, tz, 0, 0.35, 0, 1.0, 1.35, 0.35);
    pushTransformed(twinkleGoldGeos, new THREE.OctahedronGeometry(0.52 * Math.max(0.7, scale), 0), tx, topY, tz, 0, 0.35 + Math.PI * 0.5, 0, 1.0, 1.35, 0.35);
    if (withGifts) {
      const smallGifts: [number, number, number, number, 'red' | 'blue' | 'gold'][] = [
        [1.75, 1.10, 0.92, 0.82, 'red'],
        [-1.85, 0.95, 0.96, 0.76, 'blue'],
        [0.35, 2.05, 0.84, 0.88, 'gold'],
        [-1.10, -1.75, 0.90, 0.80, 'red'],
      ];
      for (const [gx, gz, gw, gh, col] of smallGifts) {
        const px = tx + gx * scale;
        const pz = tz + gz * scale;
        const py = ty + 0.30 * scale + gh * scale * 0.5;
        const boxBucket = col === 'red' ? redGeos : col === 'blue' ? blueGeos : goldGeos;
        const ribBucket = col === 'gold' ? redGeos : goldGeos;
        pushTransformed(boxBucket, new THREE.BoxGeometry(gw * scale, gh * scale, gw * scale), px, py, pz, 0, 0.35, 0);
        pushTransformed(ribBucket, new THREE.BoxGeometry(gw * scale * 1.04, gh * scale * 1.03, gw * scale * 0.16), px, py, pz, 0, 0.35, 0);
      }
    }
    obstacleCircles.push({ x: tx, z: tz, r: Math.max(1.35, 2.25 * scale) });
    if (addCollider) {
      boxColliders.push({
        cx: tx,
        cy: ty + 2.2 * scale,
        cz: tz,
        hx: 2.0 * scale,
        hy: 2.2 * scale,
        hz: 2.0 * scale,
        rotY: 0,
      });
    }
  };

  // 广场两侧远处对称护卫松树（烘托正中央 17.5m 主树）+ 全校核心地标圣诞松树
  const miniTrees: [number, number, number][] = [
    [-31.5, 39.0, 5.8],     // 图书馆上广场西翼对称松树
    [32.5, 39.0, 5.8],      // 图书馆上广场东翼对称松树
    [-88.5, 128.5, 5.2],    // 补给餐车旁
    [116.5, -5.0, 4.8],     // 东湖红栏杆桥东端药学院入口
    [310.0, 148.0, 5.8],    // 机械学院广场北缘
    [473.5, 242.0, 6.0],    // 三山楼南门广场
    [-67.5, -108.5, 4.6],   // 学子林山顶学子亭旁
    [35.5, 304.0, 5.4],     // 世纪鼎环岛旁草坪
    [22.0, 412.0, 5.5],     // 南主校门内广场
  ];
  for (const [mx, mz, mh] of miniTrees) {
    addMiniChristmasTree(mx, mz, mh, mh >= 5.5, mh >= 5.5);
  }

  // -------------------- 3. 6 座呆萌立体大雪人（对称守卫主圣诞树 + 校园核心打卡点！） --------------------
  const addSnowman = (sx: number, sz: number, yaw: number, sc = 1.0) => {
    const sy = sampleGroundHeight(sx, sz);
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const toW = (lx: number, ly: number, lz: number): [number, number, number] => [
      sx + lx * cosY + lz * sinY,
      sy + ly * sc,
      sz - lx * sinY + lz * cosY,
    ];
    pushTransformed(snowGeos, new THREE.SphereGeometry(0.58 * sc, 12, 9), ...toW(0, 0.50, 0));
    pushTransformed(snowGeos, new THREE.SphereGeometry(0.43 * sc, 12, 9), ...toW(0, 1.24, 0));
    pushTransformed(snowGeos, new THREE.SphereGeometry(0.31 * sc, 12, 9), ...toW(0, 1.82, 0));
    pushTransformed(redGeos, new THREE.TorusGeometry(0.30 * sc, 0.075 * sc, 7, 14), ...toW(0, 1.56, 0), Math.PI * 0.5, 0, 0);
    pushTransformed(redGeos, new THREE.BoxGeometry(0.14 * sc, 0.42 * sc, 0.06 * sc), ...toW(0.22 * sc, 1.36, 0.24 * sc), 0, yaw, -0.18);
    pushTransformed(darkGeos, new THREE.CylinderGeometry(0.38 * sc, 0.38 * sc, 0.05 * sc, 12), ...toW(0, 2.09, 0));
    pushTransformed(darkGeos, new THREE.CylinderGeometry(0.24 * sc, 0.26 * sc, 0.38 * sc, 12), ...toW(0, 2.29, 0));
    pushTransformed(redGeos, new THREE.CylinderGeometry(0.265 * sc, 0.265 * sc, 0.08 * sc, 12), ...toW(0, 2.15, 0));
    pushTransformed(goldGeos, new THREE.ConeGeometry(0.055 * sc, 0.28 * sc, 8), ...toW(0, 1.82, 0.36 * sc), Math.PI * 0.5, yaw, 0);
    for (const ex of [-0.11, 0.11]) {
      pushTransformed(darkGeos, new THREE.SphereGeometry(0.036 * sc, 6, 5), ...toW(ex * sc, 1.90, 0.28 * sc));
    }
    for (const by of [1.14, 1.28, 1.40]) {
      pushTransformed(darkGeos, new THREE.SphereGeometry(0.038 * sc, 6, 5), ...toW(0, by, 0.41 * sc));
    }
    for (const side of [-1, 1]) {
      pushTransformed(trunkGeos, new THREE.CylinderGeometry(0.028 * sc, 0.022 * sc, 0.68 * sc, 6), ...toW(side * 0.58 * sc, 1.38, 0.04 * sc), 0, yaw, side * -1.05);
    }
  };
  const snowmenSpots: [number, number, number, number][] = [
    [6.8, 41.2, -0.35, 1.22],    // 广场中央主圣诞树东侧迎宾大雪人
    [-5.8, 41.2, 0.35, 1.15],    // 广场中央主圣诞树西侧迎宾大雪人
    [-85.0, 127.0, 0.65, 1.0],   // 补给餐车旁
    [468.0, 240.0, 0.2, 1.05],   // 三山楼南门
    [-69.0, -106.5, 1.1, 0.95],  // 学子林山顶
    [32.5, 307.5, -0.25, 1.0],   // 世纪鼎环岛
  ];
  for (const [sx, sz, syaw, ssc] of snowmenSpots) {
    addSnowman(sx, sz, syaw, ssc);
    obstacleCircles.push({ x: sx, z: sz, r: 0.78 * ssc });
  }

  // -------------------- 4. 图书馆广场对称落地圣诞花环宫灯柱 & 东湖红栏杆桥闪烁彩灯 --------------------
  const addHolidayLanternPillar = (px: number, pz: number, rotY = 0) => {
    const py = sampleGroundHeight(px, pz);
    pushTransformed(redGeos, new THREE.CylinderGeometry(0.46, 0.56, 0.36, 10), px, py + 0.18, pz);
    pushTransformed(goldGeos, new THREE.CylinderGeometry(0.48, 0.48, 0.08, 10), px, py + 0.40, pz);
    pushTransformed(darkGeos, new THREE.CylinderGeometry(0.085, 0.10, 2.85, 8), px, py + 1.85, pz);
    pushTransformed(pineGeos, new THREE.TorusGeometry(0.48, 0.11, 7, 14), px, py + 2.58, pz, 0, rotY, 0);
    pushTransformed(redGeos, new THREE.BoxGeometry(0.28, 0.18, 0.16), px, py + 3.04, pz, 0, rotY, 0);
    pushTransformed(twinkleGoldGeos, new THREE.SphereGeometry(0.24, 10, 8), px, py + 3.42, pz);
    pushTransformed(goldGeos, new THREE.ConeGeometry(0.26, 0.22, 8), px, py + 3.70, pz);
    pushTransformed(redGeos, new THREE.BoxGeometry(0.48, 0.38, 0.48), px + 0.58, py + 0.19, pz + 0.18, 0, 0.35, 0);
    pushTransformed(goldGeos, new THREE.BoxGeometry(0.50, 0.08, 0.10), px + 0.58, py + 0.38, pz + 0.18, 0, 0.35, 0);
    obstacleCircles.push({ x: px, z: pz, r: 0.85 });
  };
  for (const [lx, lz] of [
    [-15.5, 34.5],
    [16.5, 34.5],
    [-19.5, 45.0],
    [20.5, 45.0],
  ] as [number, number][]) {
    addHolidayLanternPillar(lx, lz, 0);
  }
  // 东湖红栏杆桥两侧暖金/红绿交替闪烁彩灯珠（精准贴合真实红栏杆顶扶手 y = archY + 1.04，绝不悬空错位！）
  const brW = mainBridge?.westEnd ?? [82.5, -5.0];
  const brE = mainBridge?.eastEnd ?? [111.5, -13.0];
  const brWY = mainBridge?.westY ?? -3.43;
  const brEY = mainBridge?.eastY ?? -3.43;
  const brArch = mainBridge?.archLift ?? 0.08;
  const brDirX = mainBridge?.dirX ?? 0.964;
  const brDirZ = mainBridge?.dirZ ?? -0.266;
  const brHalfRail = (mainBridge?.width ?? 4.2) * 0.5 - 0.11;
  const nx = -brDirZ;
  const nz = brDirX;
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const bx = brW[0] + (brE[0] - brW[0]) * t;
    const bz = brW[1] + (brE[1] - brW[1]) * t;
    const by = brWY * (1 - t) + brEY * t + Math.sin(t * Math.PI) * brArch + 1.04;
    const ch = i % 4;
    const bucket = ch === 0 ? twinkleGoldGeos : ch === 1 ? twinkleRedGeos : ch === 2 ? twinkleGreenGeos : twinkleCyanGeos;
    for (const side of [-1, 1]) {
      pushTransformed(bucket, new THREE.OctahedronGeometry(0.105, 0), bx + nx * side * brHalfRail, by, bz + nz * side * brHalfRail);
    }
  }

  // -------------------- 5. 合批全部静态网格（7 常规材质 + 4 闪烁灯通道 = 仅 11 次静态 DrawCall！） --------------------
  const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, name: string, castShadow = false) => {
    if (geos.length === 0) return null;
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) return null;
    const m = new THREE.Mesh(merged, mat);
    m.name = name;
    m.castShadow = castShadow;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };

  const pineMat = new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.84, metalness: 0.02 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.90, metalness: 0.02 });
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xf4f8fc, roughness: 0.74, metalness: 0.02 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xc81e28, roughness: 0.34, metalness: 0.22 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.22, metalness: 0.85 });
  const blueMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.30, metalness: 0.28 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78, metalness: 0.08 });

  // 4 通道独立闪烁 LED 彩灯材质（零动态光源、零几何体修改，仅逐帧改 4 个浮点 emissiveIntensity！）
  const twinkleGoldMat = new THREE.MeshStandardMaterial({
    color: 0xfff3b0,
    emissive: new THREE.Color(0xffb703),
    emissiveIntensity: 1.65,
    roughness: 0.14,
    metalness: 0.25,
  });
  const twinkleRedMat = new THREE.MeshStandardMaterial({
    color: 0xff6b7a,
    emissive: new THREE.Color(0xff1744),
    emissiveIntensity: 1.65,
    roughness: 0.14,
    metalness: 0.2,
  });
  const twinkleGreenMat = new THREE.MeshStandardMaterial({
    color: 0x6ee7b7,
    emissive: new THREE.Color(0x10e87a),
    emissiveIntensity: 1.55,
    roughness: 0.14,
    metalness: 0.2,
  });
  const twinkleCyanMat = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    emissive: new THREE.Color(0x00c8ff),
    emissiveIntensity: 1.55,
    roughness: 0.14,
    metalness: 0.2,
  });

  addMerged(pineGeos, pineMat, 'Xmas_Pine', true);
  addMerged(trunkGeos, trunkMat, 'Xmas_Trunks', false);
  addMerged(snowGeos, snowMat, 'Xmas_Snow', true);
  addMerged(redGeos, redMat, 'Xmas_RedDecor', false);
  addMerged(goldGeos, goldMat, 'Xmas_GoldDecor', false);
  addMerged(blueGeos, blueMat, 'Xmas_BlueDecor', false);
  addMerged(darkGeos, darkMat, 'Xmas_DarkDecor', false);
  addMerged(twinkleGoldGeos, twinkleGoldMat, 'Xmas_TwinkleGold', false);
  addMerged(twinkleRedGeos, twinkleRedMat, 'Xmas_TwinkleRed', false);
  addMerged(twinkleGreenGeos, twinkleGreenMat, 'Xmas_TwinkleGreen', false);
  addMerged(twinkleCyanGeos, twinkleCyanMat, 'Xmas_TwinkleCyan', false);

  // -------------------- 6. 静态星芒彩灯辉光层（1 次静态 Points DrawCall，零逐帧顶点上传，低档也闪耀！） --------------------
  const sparkleGeo = new THREE.BufferGeometry();
  sparkleGeo.setAttribute('position', new THREE.Float32BufferAttribute(sparklePos, 3));
  sparkleGeo.setAttribute('color', new THREE.Float32BufferAttribute(sparkleCol, 3));
  const sparkleMat = new THREE.PointsMaterial({
    map: createStarGlowTexture(),
    vertexColors: true,
    size: 0.92,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const sparklePoints = new THREE.Points(sparkleGeo, sparkleMat);
  sparklePoints.name = 'Xmas_TreeSparkles';
  group.add(sparklePoints);

  // -------------------- 7. 分档冬日漫天飘雪粒子（流畅档/弱核显自动关闭 0 开销，中/高/极高分别 240/480/820 片！） --------------------
  const MAX_SNOW = 820;
  const snowPositions = new Float32Array(MAX_SNOW * 3);
  const snowPhases = new Float32Array(MAX_SNOW);
  const snowSpeeds = new Float32Array(MAX_SNOW);
  let seed = 20261225;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const BOX_W = 64;
  const BOX_H = 26;
  for (let i = 0; i < MAX_SNOW; i++) {
    snowPositions[i * 3] = (rand() - 0.5) * BOX_W;
    snowPositions[i * 3 + 1] = rand() * BOX_H;
    snowPositions[i * 3 + 2] = (rand() - 0.5) * BOX_W;
    snowPhases[i] = rand() * Math.PI * 2;
    snowSpeeds[i] = 1.15 + rand() * 1.15;
  }
  const snowGeo = new THREE.BufferGeometry();
  const snowPosAttr = new THREE.BufferAttribute(snowPositions, 3);
  snowGeo.setAttribute('position', snowPosAttr);
  snowGeo.setDrawRange(0, 0);

  const snowPtsMat = new THREE.PointsMaterial({
    map: createSnowflakeTexture(),
    color: 0xffffff,
    size: 0.24,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const snowPoints = new THREE.Points(snowGeo, snowPtsMat);
  snowPoints.name = 'Xmas_Snowfall';
  snowPoints.frustumCulled = false;
  snowPoints.visible = false;
  group.add(snowPoints);

  let activeSnowCount = 0;
  let elapsed = 0;
  let baseLightIntensity = 1.65;
  let baseSparkleOpacity = 0.68;

  return {
    group,
    boxColliders,
    obstacleCircles,
    setLightMode: (mode) => {
      baseLightIntensity = mode === 'night' ? 3.8 : mode === 'sunset' ? 2.45 : 1.55;
      baseSparkleOpacity = mode === 'night' ? 0.96 : mode === 'sunset' ? 0.82 : 0.62;
      snowPtsMat.opacity = mode === 'night' ? 0.68 : 0.88;
    },
    setQualityLevel: (level, compactLow = false) => {
      if (level === 'low' || compactLow) {
        activeSnowCount = 0;
        snowPoints.visible = false;
        snowGeo.setDrawRange(0, 0);
        // 流畅档依然保留静态星芒彩灯辉光（仅 ~80 个静态点，0 逐帧上传，几乎零消耗！）
        sparkleMat.size = 0.78;
      } else if (level === 'medium') {
        activeSnowCount = 240;
        snowPoints.visible = true;
        snowGeo.setDrawRange(0, activeSnowCount);
        sparkleMat.size = 0.92;
      } else if (level === 'high') {
        activeSnowCount = 480;
        snowPoints.visible = true;
        snowGeo.setDrawRange(0, activeSnowCount);
        sparkleMat.size = 1.02;
      } else {
        activeSnowCount = MAX_SNOW;
        snowPoints.visible = true;
        snowGeo.setDrawRange(0, activeSnowCount);
        sparkleMat.size = 1.12;
      }
    },
    update: (dt, focusPos) => {
      elapsed += dt;
      // 4 通道异步追光闪烁（仅 4 次标量运算，0 CPU/GPU 额外开销，产生真实圣诞跑马彩灯感！）
      const twinkle = (phase: number, freq: number, floor = 0.22) => {
        const s1 = 0.5 + 0.5 * Math.sin(elapsed * freq + phase);
        const s2 = 0.5 + 0.5 * Math.sin(elapsed * (freq * 2.35) + phase * 1.9);
        return floor + (1 - floor) * (s1 * 0.62 + s2 * 0.38);
      };
      twinkleGoldMat.emissiveIntensity = baseLightIntensity * twinkle(0.0, 3.2, 0.55);
      twinkleRedMat.emissiveIntensity = baseLightIntensity * twinkle(1.57, 3.6, 0.22);
      twinkleGreenMat.emissiveIntensity = baseLightIntensity * twinkle(3.14, 3.4, 0.22);
      twinkleCyanMat.emissiveIntensity = baseLightIntensity * twinkle(4.71, 3.9, 0.22);
      sparkleMat.opacity = baseSparkleOpacity * (0.72 + 0.28 * Math.sin(elapsed * 5.2));

      if (activeSnowCount <= 0 || !snowPoints.visible) return;
      const halfW = BOX_W * 0.5;
      const minY = focusPos.y - 3.5;
      const maxY = focusPos.y + BOX_H - 3.5;
      const arr = snowPosAttr.array as Float32Array;
      for (let i = 0; i < activeSnowCount; i++) {
        const idx = i * 3;
        const ph = snowPhases[i];
        let x = arr[idx] + Math.sin(elapsed * 0.9 + ph) * 0.65 * dt;
        let y = arr[idx + 1] - snowSpeeds[i] * dt;
        let z = arr[idx + 2] + Math.cos(elapsed * 0.75 + ph) * 0.55 * dt;
        if (y < minY) y = maxY - (minY - y) % BOX_H;
        if (y > maxY) y = minY + (y - maxY) % BOX_H;
        const dx = x - focusPos.x;
        if (dx < -halfW) x += BOX_W;
        else if (dx > halfW) x -= BOX_W;
        const dz = z - focusPos.z;
        if (dz < -halfW) z += BOX_W;
        else if (dz > halfW) z -= BOX_W;
        arr[idx] = x;
        arr[idx + 1] = y;
        arr[idx + 2] = z;
      }
      snowPosAttr.needsUpdate = true;
    },
  };
}
