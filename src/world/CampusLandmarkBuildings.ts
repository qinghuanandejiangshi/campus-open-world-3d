import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AlignedBuilding, AlignedDistrictData, Point2D } from './LibraryDistrictData';
import type { BoxColliderSpec } from './BoundedEnclaveStage';

/** 已由精细学院建筑模块或实拍 Blender GLB 建模的学院建筑 ID 集合（供 BoundedEnclaveStage 跳过通用挤出） */
export const LANDMARK_COLLEGE_IDS = new Set([
  // 电气信息工程学院 & 计算机科学与通信工程学院（图书馆正前西南侧，现由实拍 Blender GLB 精建）
  '1033719509',
  '1033719510',
  '1033719511',
  '327766622',
  // 医学院主楼（中轴东南侧玉带路北，现由实拍 Blender GLB 精建）
  '1033752664',
  // 医学院北侧科研实验楼群（含双座悬空玻璃连廊，按真实航拍升级为暖陶土红褐立面+白色水平楼板带）
  '1033752662',
  '1033752663',
  '1033752665',
  '1033752666',
  '1033752667',
]);

const SKYBRIDGE_IDS = new Set(['1033752666', '1033752667']);

function shapeFromWorldPolygon(poly: Point2D[]): THREE.Shape | null {
  if (poly.length < 3) return null;
  const shape = new THREE.Shape();
  shape.moveTo(poly[0][0], -poly[0][1]);
  for (let i = 1; i < poly.length; i++) shape.lineTo(poly[i][0], -poly[i][1]);
  shape.closePath();
  return shape;
}

/** 标准化几何体属性以便安全调用 mergeGeometries */
function prepForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const cnt = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(cnt * 2), 2));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

/** 底层浅深灰干挂花岗岩基座贴图 */
function createGraniteBaseTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#63686f';
  ctx.fillRect(0, 0, 512, 256);

  const rows = 4;
  const cols = 6;
  const cw = 512 / cols;
  const ch = 256 / rows;
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      const shade = 92 + ((r * 11 + k * 7) % 14);
      ctx.fillStyle = `rgb(${shade}, ${shade + 3}, ${shade + 5})`;
      ctx.fillRect(k * cw + 2, r * ch + 2, cw - 4, ch - 4);
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.fillRect(k * cw + 2, r * ch + 2, cw - 4, 5);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 素雅现代高校外立面贴图（medAnnex：对齐实拍航拍医学院北楼群的暖红褐陶土砖墙 + 白色水平楼板带 + 规整蓝灰条窗） */
function createModernCampusFacadeTexture(variant: 'electrical' | 'computer' | 'medAnnex'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const isElec = variant === 'electrical';
  const isMed = variant === 'medAnnex';

  ctx.fillStyle = isMed ? '#9a6852' : isElec ? '#e8e4da' : '#dde3ea';
  ctx.fillRect(0, 0, 512, 512);

  const cols = 4;
  const rows = 4; // 对应 2F~5F 真实层高比例
  const cw = 512 / cols;
  const ch = 512 / rows;

  for (let r = 0; r < rows; r++) {
    const y0 = r * ch;
    // 层间克制优雅的水平装饰腰线（医学院北楼采用明快纯白水平层间线条与红褐墙形成强烈韵律）
    ctx.fillStyle = isMed ? '#eae7e1' : isElec ? '#ccc6ba' : '#bfc9d4';
    ctx.fillRect(0, y0, 512, ch * (isMed ? 0.16 : 0.14));
    ctx.fillStyle = 'rgba(0,0,0,0.10)';
    ctx.fillRect(0, y0 + ch * (isMed ? 0.16 : 0.14), 512, 2.5);

    // 淡灰/米白窗台压边
    ctx.fillStyle = isMed ? '#ddd8cf' : isElec ? '#d5cfc3' : '#ccd5df';
    ctx.fillRect(0, y0 + ch * 0.86, 512, ch * 0.05);

    for (let k = 0; k < cols; k++) {
      const x0 = k * cw;
      // 细微石材/陶土砖竖向分格缝
      ctx.fillStyle = isMed ? 'rgba(92, 52, 36, 0.34)' : isElec ? 'rgba(130, 124, 114, 0.28)' : 'rgba(100, 116, 139, 0.28)';
      ctx.fillRect(x0, y0, 2, ch);

      // 规整隐框宽幅条窗
      const wx = x0 + (isElec || isMed ? 12 : 8);
      const wy = y0 + ch * 0.24;
      const ww = cw - (isElec || isMed ? 22 : 14);
      const wh = ch * 0.60;

      ctx.fillStyle = '#25313e';
      ctx.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);

      const grad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      if (isMed) {
        grad.addColorStop(0, '#5a7892');
        grad.addColorStop(0.5, '#334d64');
        grad.addColorStop(1, '#1d2d3d');
      } else if (isElec) {
        grad.addColorStop(0, '#6a849d');
        grad.addColorStop(0.5, '#42596e');
        grad.addColorStop(1, '#263442');
      } else {
        grad.addColorStop(0, '#668eb0');
        grad.addColorStop(0.45, '#335575');
        grad.addColorStop(1, '#1b3146');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(wx, wy, ww, wh);

      // 克制的玻璃斜向天光反射
      ctx.fillStyle = 'rgba(235, 244, 255, 0.14)';
      ctx.beginPath();
      ctx.moveTo(wx + ww * 0.08, wy);
      ctx.lineTo(wx + ww * 0.28, wy);
      ctx.lineTo(wx + ww * 0.13, wy + wh);
      ctx.lineTo(wx, wy + wh);
      ctx.closePath();
      ctx.fill();

      // 细腻银铝窗框竖梃与中横梁
      ctx.fillStyle = '#aeb8c2';
      ctx.fillRect(wx + ww * 0.33 - 1, wy, 2, wh);
      ctx.fillRect(wx + ww * 0.66 - 1, wy, 2, wh);
      ctx.fillRect(wx, wy + wh * 0.65, ww, 2);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成 256×256 晚自习亮窗自发光掩码贴图（约 58% 随机点亮暖黄/柔白教室灯火） */
function createWindowEmissiveMap(cols: number, rows: number, seed: number): THREE.CanvasTexture {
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
      if (rand() > 0.58) continue;
      const wx = k * cw + cw * 0.12;
      const wy = r * ch + ch * 0.26;
      const ww = cw * 0.76;
      const wh = ch * 0.56;
      ctx.fillStyle = rand() > 0.22 ? '#ffd68a' : '#d8ecff';
      ctx.fillRect(wx, wy, ww, wh);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 精致克制的中英双语学院门楣铭牌贴图（深藏蓝/深岩灰底 + 清晰白金字） */
function createSubtleSignTexture(
  cnTitle: string,
  enSubtitle: string,
  bgHex: string,
  textHex: string,
  accentHex: string
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 1024, 192);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 1024, 8);
  ctx.fillRect(0, 184, 1024, 8);

  ctx.fillStyle = textHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 64px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(cnTitle, 512, 78, 940);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
  ctx.font = '500 25px system-ui, -apple-system, sans-serif';
  ctx.fillText(enSubtitle, 512, 142, 940);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 室内前厅迎宾背景墙贴图 */
function createLobbyWallTexture(cnTitle: string, accentHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 384;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ebe6dc';
  ctx.fillRect(0, 0, 1024, 384);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 1024, 24);
  ctx.fillRect(0, 360, 1024, 24);

  ctx.fillStyle = '#1e293b';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 42px "PingFang SC", "Microsoft YaHei", serif';
  ctx.fillText('教 学 科 研 楼', 512, 132);
  ctx.fillStyle = '#0f294a';
  ctx.font = 'bold 58px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(cnTitle, 512, 224, 920);
  ctx.fillStyle = '#64748b';
  ctx.font = '500 24px "PingFang SC", sans-serif';
  ctx.fillText('博学 · 求是 · 明德', 512, 294);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 构造逐顶点严格贴合真实地形高度的旋转花岗岩广场/步道网格（杜绝一头埋土一头悬空！） */
function buildConformingPlaza(
  cx: number,
  cz: number,
  w: number,
  d: number,
  yaw: number,
  sampleH: (x: number, z: number) => number,
  mat: THREE.Material,
  yOffset = 0.04
): THREE.Mesh {
  const segX = Math.max(2, Math.round(w / 4));
  const segZ = Math.max(2, Math.round(d / 4));
  const geo = new THREE.PlaneGeometry(w, d, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(yaw);
  geo.translate(cx, 0, cz);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, sampleH(pos.getX(i), pos.getZ(i)) + yOffset);
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

/** 收集沿多边形边线的外挑压顶几何体（供 mergeGeometries 合批） */
function pushParapetRimGeos(
  target: THREE.BufferGeometry[],
  poly: Point2D[],
  roofY: number,
  height: number,
  thickness: number
): void {
  const q = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const mat4 = new THREE.Matrix4();
  const scale = new THREE.Vector3(1, 1, 1);

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.8) continue;
    const raw = new THREE.BoxGeometry(thickness, height, len + thickness * 0.5);
    q.setFromAxisAngle(yAxis, Math.atan2(dx, dz));
    mat4.compose(
      new THREE.Vector3((a[0] + b[0]) * 0.5, roofY + height * 0.5, (a[1] + b[1]) * 0.5),
      q,
      scale
    );
    raw.applyMatrix4(mat4);
    target.push(prepForMerge(raw));
    raw.dispose();
  }
}

/** 构建外延 3.6m、真正中空敞开可步入的现代学院主入口门厅（3级缓台阶 + 敞开双开玻璃门 + 暖光接待前厅） */
function buildWalkableEntrancePorch(opts: {
  midX: number;
  midZ: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  faceYaw: number;
  groundY: number;
  cnTitle: string;
  enSubtitle: string;
  signBg: string;
  accentHex: string;
  pillarMat: THREE.Material;
  metalMat: THREE.Material;
  stepMat: THREE.Material;
  glassMat: THREE.Material;
  floorMat: THREE.Material;
  ceilingMat: THREE.Material;
  nightGlowMats: THREE.MeshStandardMaterial[];
  boxColliders: BoxColliderSpec[];
}): THREE.Group {
  const { midX, midZ, tx, tz, nx, nz, faceYaw, groundY } = opts;
  const g = new THREE.Group();
  g.position.set(midX, groundY, midZ);
  g.rotation.y = faceYaw;

  const porchW = 12.6;
  const porchD = 3.8;
  const deckH = 0.42; // 3 级低缓宽台阶总高（亲民自然，可轻松走入/骑入）
  const ceilingY = 4.65;

  // 1. 门廊地板平台（宽 12.6 × 深 3.8m）
  const deck = new THREE.Mesh(new THREE.BoxGeometry(porchW, deckH, porchD), opts.floorMat);
  deck.position.set(0, deckH * 0.5, porchD * 0.5);
  deck.receiveShadow = true;
  g.add(deck);

  // 2. 前方 3 级低缓宽台阶（从 z = 3.8 平顺落至广场地面 z = 5.45）
  for (let s = 0; s < 3; s++) {
    const sh = 0.14;
    const step = new THREE.Mesh(new THREE.BoxGeometry(porchW - 0.8, sh, 0.58 + (2 - s) * 0.54), opts.stepMat);
    step.position.set(0, sh * 0.5 + s * sh, porchD + 0.28 + (2 - s) * 0.27);
    step.receiveShadow = true;
    g.add(step);
  }
  // 两侧无障碍平缓斜坡（宽 1.6m，方便小推车与步行平滑进出）
  const slopeGeo = new THREE.BoxGeometry(1.6, 0.16, 1.85);
  for (const side of [-1, 1]) {
    const ramp = new THREE.Mesh(slopeGeo, opts.stepMat);
    ramp.position.set(side * (porchW * 0.5 - 0.8), deckH * 0.48, porchD + 0.85);
    ramp.rotation.x = 0.23;
    ramp.receiveShadow = true;
    g.add(ramp);
  }

  // 3. 室内迎宾背景墙（紧贴建筑主外墙 z = 0.16，留出前方 3.6m 深真实敞开室内空间！）
  if (opts.cnTitle) {
    const wallTex = createLobbyWallTexture(opts.cnTitle, opts.accentHex);
    const backWallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      emissive: new THREE.Color(0xfffbeb),
      emissiveIntensity: 0.14,
      roughness: 0.65,
    });
    opts.nightGlowMats.push(backWallMat);
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(porchW - 0.6, ceilingY - deckH, 0.22), [
      opts.pillarMat, opts.pillarMat, opts.pillarMat, opts.pillarMat, backWallMat, opts.pillarMat,
    ]);
    backWall.position.set(0, deckH + (ceilingY - deckH) * 0.5, 0.20);
    g.add(backWall);
  } else {
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(porchW - 0.6, ceilingY - deckH, 0.22), opts.pillarMat);
    backWall.position.set(0, deckH + (ceilingY - deckH) * 0.5, 0.20);
    g.add(backWall);
  }

  // 4. 两侧实体石材门柱（前角各 1 根，中间敞开通透）
  const sideColGeo = new THREE.BoxGeometry(0.68, ceilingY, 0.68);
  const backPierGeo = new THREE.BoxGeometry(2.6, ceilingY - deckH, 0.28);
  for (const side of [-1, 1]) {
    const colX = side * (porchW * 0.5 - 0.42);
    const col = new THREE.Mesh(sideColGeo, opts.pillarMat);
    col.position.set(colX, ceilingY * 0.5, porchD - 0.36);
    col.castShadow = true;
    col.receiveShadow = true;
    g.add(col);
    opts.boxColliders.push({
      cx: midX + tx * colX + nx * (porchD - 0.36),
      cy: groundY + ceilingY * 0.5,
      cz: midZ + tz * colX + nz * (porchD - 0.36),
      hx: 0.36,
      hy: ceilingY * 0.5,
      hz: 0.36,
      rotY: faceYaw,
    });

    // 侧边玻璃半封闭幕墙与固定侧翼玻璃门框（正中央留出 3.2m 宽真实敞开入口洞口！）
    const wingW = 4.2;
    const wingX = side * (1.6 + wingW * 0.5);
    const wingGlass = new THREE.Mesh(new THREE.BoxGeometry(wingW, ceilingY - deckH - 0.4, 0.08), opts.glassMat);
    wingGlass.position.set(wingX, deckH + (ceilingY - deckH) * 0.5, porchD - 0.14);
    g.add(wingGlass);

    // 左右固定玻璃门扇碰撞（正中 [-1.6, +1.6] 完全留空，零空气墙！）
    opts.boxColliders.push({
      cx: midX + tx * wingX + nx * (porchD - 0.14),
      cy: groundY + deckH + 1.4,
      cz: midZ + tz * wingX + nz * (porchD - 0.14),
      hx: wingW * 0.5,
      hy: 1.4,
      hz: 0.08,
      rotY: faceYaw,
    });

    // 敞开的双扇玻璃门叶片（向门厅内侧各打开 78°，带不锈钢推手）
    const doorPivot = new THREE.Group();
    doorPivot.position.set(side * 1.62, deckH + 1.4, porchD - 0.18);
    doorPivot.rotation.y = side * 1.32;
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.7, 0.06), opts.glassMat);
    leaf.position.x = -side * 0.575;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.72, 0.09), opts.metalMat);
    frame.position.x = -side * 1.12;
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.48, 6), opts.metalMat);
    handle.position.set(-side * 0.96, -0.05, 0.08);
    doorPivot.add(leaf, frame, handle);
    g.add(doorPivot);

    // 后侧小护墙饰板
    const sideBack = new THREE.Mesh(backPierGeo, opts.pillarMat);
    sideBack.position.set(side * (porchW * 0.5 - 0.16), deckH + (ceilingY - deckH) * 0.5, 1.4);
    sideBack.rotation.y = Math.PI * 0.5;
    g.add(sideBack);
  }

  // 5. 门楣上方横梁与暖色吊顶灯带
  const doorHeader = new THREE.Mesh(new THREE.BoxGeometry(3.4, ceilingY - deckH - 2.8, 0.18), opts.glassMat);
  doorHeader.position.set(0, deckH + 2.8 + (ceilingY - deckH - 2.8) * 0.5, porchD - 0.14);
  const ceilPanel = new THREE.Mesh(new THREE.BoxGeometry(porchW - 0.4, 0.18, porchD), opts.ceilingMat);
  ceilPanel.position.set(0, ceilingY - 0.08, porchD * 0.5);
  g.add(doorHeader, ceilPanel);

  // 6. 现代轻薄深灰钢玻悬挑大雨棚 + 精致中英学院门牌（克制自然，绝无浮夸霓虹）
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(porchW + 1.4, 0.34, 4.4), opts.metalMat);
  canopy.position.set(0, ceilingY + 0.16, porchD * 0.5 + 0.95);
  canopy.castShadow = true;
  canopy.receiveShadow = true;
  g.add(canopy);

  if (opts.cnTitle) {
    const signMat = new THREE.MeshStandardMaterial({
      map: createSubtleSignTexture(opts.cnTitle, opts.enSubtitle, opts.signBg, '#f8fafc', opts.accentHex),
      emissive: new THREE.Color(opts.signBg),
      emissiveIntensity: 0.16,
      roughness: 0.38,
    });
    opts.nightGlowMats.push(signMat);
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.38, 0.22), [
      opts.metalMat, opts.metalMat, opts.metalMat, opts.metalMat, signMat, opts.metalMat,
    ]);
    signBoard.position.set(0, ceilingY + 1.02, porchD + 1.98);
    g.add(signBoard);
  }

  return g;
}

/** 精细建模青春校园「电气信息工程学院」与「计算机科学与通信工程学院」（克制真实高校风格 + 低 DrawCall 合批 + 可步入真实入口） */
export function buildDetailedCollegeLandmarks(
  district: AlignedDistrictData,
  maxAniso: number,
  sampleGroundHeight: (x: number, z: number) => number,
  trimeshColliders: THREE.Mesh[],
  boxColliders: BoxColliderSpec[],
  makeGraniteMat: (w: number, d: number) => THREE.MeshStandardMaterial
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'DetailedCollegeLandmarks';

  const bldMap = new Map<string, AlignedBuilding>();
  for (const b of district.buildings) {
    if (LANDMARK_COLLEGE_IDS.has(b.id)) bldMap.set(b.id, b);
  }

  // 共用材质（接入真实 Poly Haven PBR 花岗岩/真石漆法线与粗糙度贴图，告别平面纸盒）
  const texLoader = new THREE.TextureLoader();
  const loadArchTex = (url: string, rx: number, ry: number, srgb = false) => {
    const t = texLoader.load(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = maxAniso;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return t;
  };
  const baseTex = loadArchTex('/assets/textures/arch/granite_diff.jpg', 0.14, 0.32, true);
  const baseNor = loadArchTex('/assets/textures/arch/granite_nor.jpg', 0.14, 0.32, false);
  const darkBaseMat = new THREE.MeshStandardMaterial({
    map: baseTex,
    normalMap: baseNor,
    normalScale: new THREE.Vector2(0.55, 0.55),
    color: new THREE.Color(0x9ea5ae),
    roughness: 0.72,
    metalness: 0.08,
  });

  const stuccoNor = loadArchTex('/assets/textures/arch/stucco_nor.jpg', 0.24, 0.22, false);
  const stuccoRough = loadArchTex('/assets/textures/arch/stucco_rough.jpg', 0.24, 0.22, false);
  const elecTex = createModernCampusFacadeTexture('electrical');
  elecTex.repeat.set(0.082, 0.075);
  elecTex.anisotropy = maxAniso;
  const elecEmissiveMap = createWindowEmissiveMap(4, 4, 4129);
  elecEmissiveMap.repeat.set(0.082, 0.075);
  const elecWallMat = new THREE.MeshStandardMaterial({
    map: elecTex,
    normalMap: stuccoNor,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: stuccoRough,
    emissive: new THREE.Color(0xffe4b0),
    emissiveMap: elecEmissiveMap,
    emissiveIntensity: 0,
    roughness: 0.68,
    metalness: 0.14,
  });

  const compTex = createModernCampusFacadeTexture('medAnnex');
  compTex.repeat.set(0.082, 0.075);
  compTex.anisotropy = maxAniso;
  const compEmissiveMap = createWindowEmissiveMap(4, 4, 7813);
  compEmissiveMap.repeat.set(0.082, 0.075);
  const compWallMat = new THREE.MeshStandardMaterial({
    map: compTex,
    normalMap: stuccoNor,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: stuccoRough,
    emissive: new THREE.Color(0xffe4b8),
    emissiveMap: compEmissiveMap,
    emissiveIntensity: 0,
    roughness: 0.72,
    metalness: 0.08,
  });
  const nightGlowMats: THREE.MeshStandardMaterial[] = [];

  const elecTrimMat = new THREE.MeshStandardMaterial({ color: 0xb8b2a6, roughness: 0.76 });
  const compTrimMat = new THREE.MeshStandardMaterial({ color: 0xebe8e1, roughness: 0.62, metalness: 0.06 });
  const pillarElecMat = new THREE.MeshStandardMaterial({ color: 0xd9d4c9, roughness: 0.74 });
  const pillarCompMat = new THREE.MeshStandardMaterial({ color: 0xe6e2da, roughness: 0.66, metalness: 0.08 });
  const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x2c3643, roughness: 0.42, metalness: 0.62 });
  const roofCapMat = new THREE.MeshStandardMaterial({ color: 0x8f959c, roughness: 0.88 });
  const stepMat = new THREE.MeshStandardMaterial({ color: 0xcac6bd, roughness: 0.78 });
  const lobbyFloorMat = new THREE.MeshStandardMaterial({ color: 0xd8d3c9, roughness: 0.42, metalness: 0.08 });
  const lobbyCeilMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: new THREE.Color(0xfef3c7),
    emissiveIntensity: 0.26,
    roughness: 0.6,
  });
  const doorGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0xcbeeff,
    roughness: 0.03,
    metalness: 0.12,
    ior: 1.52,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMapIntensity: 2.6,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const skybridgeGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0xb8e2f8,
    roughness: 0.04,
    metalness: 0.14,
    ior: 1.52,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMapIntensity: 2.6,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });

  // 收集重复压顶条与装饰构件，统一合批大幅降低 DrawCall
  const elecTrimGeos: THREE.BufferGeometry[] = [];
  const compTrimGeos: THREE.BufferGeometry[] = [];
  const mechElecGeos: THREE.BufferGeometry[] = [];
  const mechCompGeos: THREE.BufferGeometry[] = [];

  const addLayeredBuilding = (
    bld: AlignedBuilding,
    targetH: number,
    upperMat: THREE.Material,
    isElec: boolean
  ) => {
    const shape = shapeFromWorldPolygon(bld.footprint);
    if (!shape) return;
    const baseY = sampleGroundHeight(bld.center[0], bld.center[1]);
    const embed = 3.2;
    const plinthH = 3.5;
    const upperH = Math.max(8, targetH - plinthH);

    // 底层深灰花岗岩基座
    const plinthGeo = new THREE.ExtrudeGeometry(shape, { depth: plinthH + embed, bevelEnabled: false });
    plinthGeo.rotateX(-Math.PI / 2);
    const plinthMesh = new THREE.Mesh(plinthGeo, [roofCapMat, darkBaseMat]);
    plinthMesh.position.y = baseY - embed;
    plinthMesh.castShadow = true;
    plinthMesh.receiveShadow = true;
    plinthMesh.name = `LandmarkPlinth_${bld.id}`;
    group.add(plinthMesh);
    trimeshColliders.push(plinthMesh);

    // 上层主体（真实 5 层高校比例）
    const upperGeo = new THREE.ExtrudeGeometry(shape, { depth: upperH, bevelEnabled: false });
    upperGeo.rotateX(-Math.PI / 2);
    const upperMesh = new THREE.Mesh(upperGeo, [roofCapMat, upperMat]);
    upperMesh.position.y = baseY + plinthH;
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    upperMesh.name = `LandmarkUpper_${bld.id}`;
    group.add(upperMesh);
    trimeshColliders.push(upperMesh);

    // 收集腰线压条与屋顶女儿墙至合批数组
    const rimArr = isElec ? elecTrimGeos : compTrimGeos;
    pushParapetRimGeos(rimArr, bld.footprint, baseY + plinthH - 0.14, 0.30, 0.56);
    pushParapetRimGeos(rimArr, bld.footprint, baseY + targetH, 1.05, 0.85);

    // 简洁屋顶电梯机房体块（合批）
    const mech = new THREE.BoxGeometry(8.6, 2.5, 5.2);
    mech.translate(bld.center[0], baseY + targetH + 1.25, bld.center[1]);
    (isElec ? mechElecGeos : mechCompGeos).push(prepForMerge(mech));
    mech.dispose();
  };

  // ==================== 1 & 2. 电气学院（1033719509/510/511）与计算机学院（327766622）已全面升级为实拍精建 Blender GLB（由 SouthCeremonialAxis 挂载） ====================
  // 保留两院正对之间的共享中心花岗岩广场 + 东西接入道（直通泓江西路！）
  for (const cp of [
    buildConformingPlaza(-108.0, 195.0, 114.0, 26.0, 0.032, sampleGroundHeight, makeGraniteMat(114, 26), 0.03),
    buildConformingPlaza(-49.0, 160.0, 6.8, 82.0, 0.03, sampleGroundHeight, makeGraniteMat(7, 82), 0.044),
    buildConformingPlaza(-174.5, 160.0, 6.5, 80.0, 0.03, sampleGroundHeight, makeGraniteMat(7, 80), 0.044),
  ]) {
    group.add(cp);
    trimeshColliders.push(cp);
  }

  // ==================== 3. 医学院北侧科研楼群（1033752662/663/665/666/667，暖陶土+白楼板带，保留双层悬空玻璃连廊） ====================
  const medAnnexHeights: Record<string, number> = {
    '1033752662': 16.8,
    '1033752663': 16.0,
    '1033752665': 10.5,
  };
  for (const [id, h] of Object.entries(medAnnexHeights)) {
    const bld = bldMap.get(id);
    if (bld) addLayeredBuilding(bld, h, compWallMat, false);
  }

  // 双座悬空玻璃连廊天桥（1033752666 / 1033752667：底部 4.8m 净空，人车可畅通穿行）
  for (const id of SKYBRIDGE_IDS) {
    const bld = bldMap.get(id);
    if (!bld) continue;
    const shape = shapeFromWorldPolygon(bld.footprint);
    if (!shape) continue;
    const groundY = sampleGroundHeight(bld.center[0], bld.center[1]);
    const deckY = groundY + 4.8;
    const bridgeH = 8.4;

    const slabGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.56, bevelEnabled: false });
    slabGeo.rotateX(-Math.PI / 2);
    const botSlab = new THREE.Mesh(slabGeo, compTrimMat);
    botSlab.position.y = deckY;
    const topSlab = new THREE.Mesh(slabGeo, compTrimMat);
    topSlab.position.y = deckY + bridgeH;

    const glassGeo = new THREE.ExtrudeGeometry(shape, { depth: bridgeH - 0.5, bevelEnabled: false });
    glassGeo.rotateX(-Math.PI / 2);
    const glassBody = new THREE.Mesh(glassGeo, skybridgeGlassMat);
    glassBody.position.y = deckY + 0.52;

    group.add(botSlab, topSlab, glassBody);
    pushParapetRimGeos(compTrimGeos, bld.footprint, deckY + 0.08, 0.42, 0.42);
    pushParapetRimGeos(compTrimGeos, bld.footprint, deckY + bridgeH + 0.56, 0.42, 0.42);

    boxColliders.push({
      cx: bld.center[0],
      cy: deckY + bridgeH * 0.5,
      cz: bld.center[1],
      hx: 2.5,
      hy: bridgeH * 0.5,
      hz: 11.5,
      rotY: -0.19,
    });
  }

  const medAnnexMain = bldMap.get('1033752662');
  if (medAnnexMain) {
    const ax = 130.2;
    const az = 116.3;
    const bx = 211.5;
    const bz = 100.1;
    const vx = bx - ax;
    const vz = bz - az;
    const span = Math.hypot(vx, vz);
    const tx = vx / span;
    const tz = vz / span;
    const nx = tz;
    const nz = -tx;
    const faceYaw = Math.atan2(nx, nz);
    const midX = (ax + bx) * 0.5;
    const midZ = (az + bz) * 0.5;
    const doorGroundY = sampleGroundHeight(midX + nx * 2.2, midZ + nz * 2.2);

    // 简洁现代玻璃雨棚入口（不挂错误学院名）
    group.add(
      buildWalkableEntrancePorch({
        midX,
        midZ,
        tx,
        tz,
        nx,
        nz,
        faceYaw,
        groundY: doorGroundY,
        cnTitle: '',
        enSubtitle: '',
        signBg: '#1e293b',
        accentHex: '#64748b',
        pillarMat: pillarCompMat,
        metalMat: darkSteelMat,
        stepMat,
        glassMat: doorGlassMat,
        floorMat: lobbyFloorMat,
        ceilingMat: lobbyCeilMat,
        nightGlowMats,
        boxColliders,
      })
    );

    const medRearPlaza = buildConformingPlaza(
      midX + nx * 7.0,
      midZ + nz * 7.0,
      74.0,
      13.2,
      faceYaw,
      sampleGroundHeight,
      makeGraniteMat(74, 13),
      0.04
    );
    group.add(medRearPlaza);
    trimeshColliders.push(medRearPlaza);
  }

  // 合批添加压顶线脚与屋顶机房（仅 4 次 DrawCall！）
  const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, name: string) => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    if (merged) {
      const m = new THREE.Mesh(merged, mat);
      m.name = name;
      m.receiveShadow = true;
      m.castShadow = false;
      group.add(m);
    }
    geos.forEach((g) => g.dispose());
  };
  addMerged(elecTrimGeos, elecTrimMat, 'MergedElecTrims');
  addMerged(compTrimGeos, compTrimMat, 'MergedCompTrims');
  addMerged(mechElecGeos, pillarElecMat, 'MergedElecMechs');
  addMerged(mechCompGeos, pillarCompMat, 'MergedCompMechs');

  group.userData.setNightFactor = (k: number) => {
    elecWallMat.emissiveIntensity = k * 1.15;
    compWallMat.emissiveIntensity = k * 1.2;
    lobbyCeilMat.emissiveIntensity = 0.26 + k * 2.2;
    for (const m of nightGlowMats) {
      m.emissiveIntensity = 0.16 + k * 0.95;
    }
  };

  return group;
}
