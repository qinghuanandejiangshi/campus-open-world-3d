import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Point2D } from './LibraryDistrictData';
import type { BoxColliderSpec } from './BoundedEnclaveStage';

export interface SoutheastDistrictResult {
  group: THREE.Group;
  nightMaterials: { mat: THREE.MeshStandardMaterial; day: number; sunset: number; night: number }[];
}

const LECTURE_HALL_OUTER: Point2D[] = [
  [506.51, 146.18], [507.17, 149.36], [473.98, 156.35], [465.73, 117.09],
  [484.85, 113.07], [486.39, 120.41], [501.04, 117.33], [499.57, 110.33],
  [493.31, 111.64], [492.08, 105.79], [486.27, 107.01], [480.69, 80.46],
  [487.64, 78.99], [487.31, 77.4], [492.69, 76.27], [492.4, 74.9],
  [503.42, 72.58], [506.31, 86.32], [512.31, 85.06], [514.34, 94.74],
  [507.89, 96.09], [511.6, 113.77], [514.07, 113.25], [516.35, 124.07],
  [514.49, 124.46], [514.7, 128.6], [513.81, 133.95], [511.38, 139.95],
  [508.67, 144.25],
];

const LECTURE_HALL_COURTYARD: Point2D[] = [
  [478.29, 130.43], [497.41, 126.53], [499.18, 135.16], [480.05, 139.07],
];

function createSignboardTexture(title: string, subTitle: string, bgHex: string, accentHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 768, 192);
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 752, 176);
  ctx.fillStyle = '#fef3c7';
  ctx.font = 'bold 64px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 384, 78);
  ctx.fillStyle = 'rgba(254, 243, 199, 0.82)';
  ctx.font = '600 24px "Inter", "PingFang SC", sans-serif';
  ctx.fillText(subTitle, 384, 142);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCollegeFacadeTex(variant: 'lecture' | 'physics' | 'materials'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  const isMat = variant === 'materials';
  const isPhy = variant === 'physics';
  ctx.fillStyle = isMat ? '#a65744' : isPhy ? '#eef2f6' : '#eae4d7';
  ctx.fillRect(0, 0, 512, 512);

  // 细微石材/陶板分缝肌理
  for (let y = 0; y < 512; y += 24) {
    ctx.fillStyle = isMat ? 'rgba(62,24,16,0.16)' : 'rgba(90,100,115,0.09)';
    ctx.fillRect(0, y, 512, 1.5);
  }

  const cols = 4;
  const rows = 4;
  const cw = 512 / cols;
  const ch = 512 / rows;

  for (let r = 0; r < rows; r++) {
    const y0 = r * ch;
    // 层间挑檐腰线
    ctx.fillStyle = isMat ? '#e8e0d2' : isPhy ? '#b8c4d2' : '#d2cabd';
    ctx.fillRect(0, y0, 512, ch * 0.16);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.fillRect(0, y0 + ch * 0.16, 512, 5);

    for (let k = 0; k < cols; k++) {
      const x0 = k * cw;
      const wx = x0 + (isPhy ? 7 : 10);
      const wy = y0 + ch * 0.24;
      const ww = cw - (isPhy ? 14 : 20);
      const wh = ch * 0.62;

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(wx - 2.5, wy - 2.5, ww + 5, wh + 5);
      const grad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      if (isPhy) {
        grad.addColorStop(0, '#7cb2d8');
        grad.addColorStop(0.45, '#315f86');
        grad.addColorStop(1, '#152d44');
      } else if (isMat) {
        grad.addColorStop(0, '#698fa8');
        grad.addColorStop(0.5, '#335066');
        grad.addColorStop(1, '#192938');
      } else {
        grad.addColorStop(0, '#729bb8');
        grad.addColorStop(0.48, '#3b5c78');
        grad.addColorStop(1, '#1e3245');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(wx, wy, ww, wh);

      // 玻璃天空反射高光
      ctx.fillStyle = 'rgba(235, 246, 255, 0.18)';
      ctx.beginPath();
      ctx.moveTo(wx + ww * 0.10, wy);
      ctx.lineTo(wx + ww * 0.36, wy);
      ctx.lineTo(wx + ww * 0.14, wy + wh);
      ctx.lineTo(wx, wy + wh);
      ctx.closePath();
      ctx.fill();

      // 窗框竖梃与遮阳百叶
      ctx.fillStyle = isPhy ? '#cbd5e1' : '#a8b3be';
      ctx.fillRect(wx + ww * 0.33 - 1, wy, 2, wh);
      ctx.fillRect(wx + ww * 0.66 - 1, wy, 2, wh);
      ctx.fillRect(wx, wy + wh * 0.64, ww, 2.5);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createNightEmissiveMap(seed: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 256, 256);
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const cw = 64;
  const ch = 64;
  for (let r = 0; r < 4; r++) {
    for (let k = 0; k < 4; k++) {
      if (rand() > 0.62) continue;
      const warm = rand() > 0.35;
      ctx.fillStyle = warm ? '#ffe09e' : '#e0f2fe';
      ctx.fillRect(k * cw + 8, r * ch + 16, cw - 16, ch * 0.56);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function pushGeo(
  bucket: THREE.BufferGeometry[],
  g: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0
): void {
  if (rx !== 0) g.rotateX(rx);
  if (ry !== 0) g.rotateY(ry);
  if (rz !== 0) g.rotateZ(rz);
  g.translate(x, y, z);
  const ng = g.index ? g.toNonIndexed() : g;
  if (g.index) g.dispose();
  if (!ng.getAttribute('normal')) ng.computeVertexNormals();
  if (ng.getAttribute('uv')) ng.deleteAttribute('uv');
  bucket.push(ng);
}

/** 将 BoxGeometry 侧墙 UV 缩放到真实世界米制，确保不同宽度翼楼的窗户比例 100% 规整细腻不拉伸 */
function makeMeterUvBox(w: number, h: number, d: number): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  // BoxGeometry 6 个面顺序：+X(d×h), -X(d×h), +Y(w×d), -Y(w×d), +Z(w×h), -Z(w×h)，每面 4 顶点
  const scales: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = scales[f];
    for (let k = 0; k < 4; k++) {
      const idx = f * 4 + k;
      uv.setXY(idx, uv.getX(idx) * su, uv.getY(idx) * sv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/** 构造通用精确多边形外墙 + 屋顶封顶 Trimesh 碰撞体（零隐形墙、支持滑翔翼稳落屋顶） */
function pushPolygonCollider(
  poly: Point2D[],
  yBot: number,
  yTop: number,
  invisibleMat: THREE.Material,
  outTrimesh: THREE.Mesh[],
  name: string
): void {
  if (poly.length < 3) return;
  const pos: number[] = [];
  const idx: number[] = [];
  let vOff = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % poly.length];
    if (Math.hypot(x1 - x0, z1 - z0) < 0.2) continue;
    pos.push(x0, yBot, z0, x1, yBot, z1, x1, yTop, z1, x0, yTop, z0);
    idx.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3);
    vOff += 4;
  }
  const contour = poly.map(([x, z]) => new THREE.Vector2(x, z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const rBase = vOff;
  for (const [x, z] of poly) {
    pos.push(x, yTop, z);
    vOff++;
  }
  for (const [ia, ib, ic] of tris) {
    idx.push(rBase + ia, rBase + ic, rBase + ib);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, invisibleMat);
  m.name = name;
  outTrimesh.push(m);
}

/**
 * 东南校区核心建筑群精细模块（全部合批静态网格，总计仅 ~14 DrawCalls！）：
 * 1. 讲堂群（1:1 实测 OSM rel 20293313 30 点外轮廓 + 真实中庭内天井 + 阶梯屋顶 + 弧形玻璃大厅）
 * 2. 三山楼 ↔ 讲堂群 悬空玻璃钢桁架连廊（凌空 6.7m 净空跨路，含钢箱梁、斜向钢桁架、双V墩与玻璃幕墙）
 * 3. 三山楼背面 · 物电学院（物理与电子工程学院，实测 way 327766614 升级，含挑高玻璃门厅 + 屋顶光学天文穹顶）
 * 4. 三山楼西侧 · 材料学院（材料科学与工程学院 U 形合院大楼 + 原子晶格广场雕塑，正南直面玉带河与水上浮桥！）
 */
export function buildSoutheastCampusDistrict(opts: {
  maxAniso: number;
  sampleGroundHeight: (x: number, z: number) => number;
  makeGraniteMat: (w: number, d: number) => THREE.MeshStandardMaterial;
  invisibleWalkMat: THREE.Material;
  trimeshColliders: THREE.Mesh[];
  boxColliders: BoxColliderSpec[];
}): SoutheastDistrictResult {
  const { maxAniso, sampleGroundHeight, makeGraniteMat, invisibleWalkMat, trimeshColliders, boxColliders } = opts;
  const group = new THREE.Group();
  group.name = 'SoutheastCampusDistrict';
  const nightMaterials: { mat: THREE.MeshStandardMaterial; day: number; sunset: number; night: number }[] = [];

  // 共享高精度建筑材质
  const makeFacadeMat = (v: 'lecture' | 'physics' | 'materials', seed: number, rough: number, metal: number) => {
    const tex = createCollegeFacadeTex(v);
    tex.repeat.set(0.085, 0.085);
    tex.anisotropy = maxAniso;
    const em = createNightEmissiveMap(seed);
    em.repeat.set(0.085, 0.085);
    const m = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: new THREE.Color(0xffe1a6),
      emissiveMap: em,
      emissiveIntensity: 0,
      roughness: rough,
      metalness: metal,
    });
    nightMaterials.push({ mat: m, day: 0, sunset: 0.36, night: 0.92 });
    return m;
  };

  const lectureFacadeMat = makeFacadeMat('lecture', 7101, 0.56, 0.18);
  const physicsFacadeMat = makeFacadeMat('physics', 8209, 0.44, 0.30);
  const materialsFacadeMat = makeFacadeMat('materials', 9317, 0.62, 0.14);

  const roofMat = new THREE.MeshStandardMaterial({ color: 0x6f7782, roughness: 0.84, metalness: 0.12 });
  const stoneTrimMat = new THREE.MeshStandardMaterial({ color: 0xeae4d8, roughness: 0.72, metalness: 0.06 });
  const graniteBaseMat = new THREE.MeshStandardMaterial({ color: 0x767e88, roughness: 0.78, metalness: 0.08 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x384657, roughness: 0.34, metalness: 0.68 });
  const silverSteelMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.26, metalness: 0.80 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x5ea3cc,
    emissive: new THREE.Color(0xffdfa8),
    emissiveIntensity: 0.22,
    roughness: 0.08,
    metalness: 0.55,
    transparent: true,
    opacity: 0.76,
    side: THREE.DoubleSide,
  });
  nightMaterials.push({ mat: glassMat, day: 0.18, sunset: 0.68, night: 1.38 });

  const warmLightStripMat = new THREE.MeshStandardMaterial({
    color: 0xfffbeb,
    emissive: new THREE.Color(0xffd27a),
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });
  nightMaterials.push({ mat: warmLightStripMat, day: 0.85, sunset: 1.8, night: 2.8 });

  const domeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.30, metalness: 0.22 });
  const solarMat = new THREE.MeshStandardMaterial({ color: 0x162b4d, roughness: 0.18, metalness: 0.68 });

  // 合批几何桶（跨全部 4 大地标 + 连廊共享合批，仅 8 次静态 DrawCall！）
  const stoneGeos: THREE.BufferGeometry[] = [];
  const baseGeos: THREE.BufferGeometry[] = [];
  const steelGeos: THREE.BufferGeometry[] = [];
  const silverGeos: THREE.BufferGeometry[] = [];
  const glassGeos: THREE.BufferGeometry[] = [];
  const lightGeos: THREE.BufferGeometry[] = [];
  const domeGeos: THREE.BufferGeometry[] = [];
  const solarGeos: THREE.BufferGeometry[] = [];

  const mountSign = (
    title: string,
    subTitle: string,
    bgHex: string,
    accentHex: string,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    rotY: number
  ) => {
    const face = new THREE.MeshStandardMaterial({
      map: createSignboardTexture(title, subTitle, bgHex, accentHex),
      emissive: new THREE.Color(bgHex),
      emissiveIntensity: 0.38,
      roughness: 0.35,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), face);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    group.add(m);
  };

  // =========================================================================
  // 1. 讲堂群（1:1 实测 OSM rel 20293313 30 点真实外轮廓 + 中庭内天井！）
  // =========================================================================
  {
    const baseY = sampleGroundHeight(495.0, 118.0);
    const embed = 2.6;
    const mainH = 16.4;
    const shape = new THREE.Shape();
    shape.moveTo(LECTURE_HALL_OUTER[0][0], -LECTURE_HALL_OUTER[0][1]);
    for (let i = 1; i < LECTURE_HALL_OUTER.length; i++) {
      shape.lineTo(LECTURE_HALL_OUTER[i][0], -LECTURE_HALL_OUTER[i][1]);
    }
    shape.closePath();

    // 真实中庭内天井孔洞（way 1486114170）
    const hole = new THREE.Path();
    hole.moveTo(LECTURE_HALL_COURTYARD[0][0], -LECTURE_HALL_COURTYARD[0][1]);
    for (let i = 1; i < LECTURE_HALL_COURTYARD.length; i++) {
      hole.lineTo(LECTURE_HALL_COURTYARD[i][0], -LECTURE_HALL_COURTYARD[i][1]);
    }
    hole.closePath();
    shape.holes.push(hole);

    const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: mainH + embed, bevelEnabled: false });
    bodyGeo.rotateX(-Math.PI / 2);
    const bodyMesh = new THREE.Mesh(bodyGeo, [roofMat, lectureFacadeMat]);
    bodyMesh.position.y = baseY - embed;
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    bodyMesh.name = 'LectureHallComplexMain';
    group.add(bodyMesh);

    // 底部深嵌花岗岩基座 + 3 道立体水平外挑檐口挑板 + 屋顶压顶
    const plinthG = new THREE.ExtrudeGeometry(shape, { depth: 2.2 + embed, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.25, bevelSegments: 1 });
    plinthG.rotateX(-Math.PI / 2);
    pushGeo(baseGeos, plinthG, 0, baseY - embed, 0);

    for (const bh of [4.1, 8.4, 12.6, mainH - 0.35]) {
      const bandG = new THREE.ExtrudeGeometry(shape, { depth: 0.38, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.36, bevelSegments: 1 });
      bandG.rotateX(-Math.PI / 2);
      pushGeo(stoneGeos, bandG, 0, baseY + bh, 0);
    }
    const roofRimG = new THREE.ExtrudeGeometry(shape, { depth: 0.78, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.34, bevelSegments: 1 });
    roofRimG.rotateX(-Math.PI / 2);
    pushGeo(steelGeos, roofRimG, 0, baseY + mainH, 0);

    // 讲堂群标志性阶梯报告厅高挑天窗屋冠（南北两座阶梯大报告厅隆起屋顶 + 采光玻璃带）
    for (const [cx, cz, w, d] of [
      [496.0, 94.0, 22.0, 20.0],
      [490.0, 145.0, 24.0, 13.0],
    ] as [number, number, number, number][]) {
      pushGeo(stoneGeos, new THREE.BoxGeometry(w, 2.8, d), cx, baseY + mainH + 1.4, cz, 0, 0.205, 0);
      pushGeo(glassGeos, new THREE.BoxGeometry(w * 0.86, 1.35, d * 0.86), cx, baseY + mainH + 3.3, cz, 0, 0.205, 0);
      pushGeo(steelGeos, new THREE.BoxGeometry(w + 1.2, 0.36, d + 1.2), cx, baseY + mainH + 4.1, cz, 0, 0.205, 0);
    }
    // 讲堂群东南弧形玻璃中庭采光幕墙与入口大雨棚
    pushGeo(glassGeos, new THREE.CylinderGeometry(7.2, 7.2, mainH - 1.2, 16, 1, false, -0.3, Math.PI * 0.85), 507.5, baseY + mainH * 0.5, 133.5);
    pushGeo(steelGeos, new THREE.BoxGeometry(12.5, 0.42, 4.4), 514.2, baseY + 4.35, 136.5, 0, 0.92, 0);
    // 讲堂群南向（正对三山楼广场）入口雨棚与石阶
    pushGeo(steelGeos, new THREE.BoxGeometry(14.0, 0.42, 3.8), 490.5, baseY + 4.25, 154.5, 0, 0.205, 0);
    pushGeo(stoneGeos, new THREE.BoxGeometry(15.0, 0.52, 3.2), 490.5, baseY + 0.26, 155.8, 0, 0.205, 0);
    // 讲堂群屋顶双排光伏板
    for (const oz of [-6.0, 0.0, 6.0]) {
      pushGeo(solarGeos, new THREE.BoxGeometry(14.5, 0.08, 2.4), 498.0, baseY + mainH + 0.85, 114.0 + oz, 0.28, 0.205, 0);
    }

    // 醒目「讲 堂 群」正南与正东双面屋顶大铭牌
    mountSign('讲  堂  群', 'LECTURE HALL COMPLEX', '#102a43', '#e6c882', 14.5, 3.6, 490.5, baseY + mainH + 6.2, 150.0, 0.205);
    mountSign('讲  堂  群', 'LECTURE HALL COMPLEX', '#102a43', '#e6c882', 13.5, 3.4, 515.0, baseY + mainH + 3.2, 118.0, Math.PI * 0.5 + 0.205);

    pushPolygonCollider(LECTURE_HALL_OUTER, baseY - 2.0, baseY + mainH, invisibleWalkMat, trimeshColliders, 'Col_LectureHall');
  }

  // =========================================================================
  // 2. 讲堂群 ↔ 三山楼 标志性悬空玻璃钢桁架连廊（凌空跨路 43m，净空 6.7m！）
  // =========================================================================
  {
    const pSouth: Point2D = [482.5, 198.2]; // 衔接三山楼北立面中段 2F-3F
    const pNorth: Point2D = [490.2, 154.5]; // 衔接讲堂群南翼 2F-3F
    const dx = pNorth[0] - pSouth[0];
    const dz = pNorth[1] - pSouth[1];
    const spanLen = Math.hypot(dx, dz);
    const midX = (pSouth[0] + pNorth[0]) * 0.5;
    const midZ = (pSouth[1] + pNorth[1]) * 0.5;
    const rotY = Math.atan2(dx, dz);
    const groundMidY = sampleGroundHeight(midX, midZ);
    const deckY = groundMidY + 6.85; // 净空 6.5m+，下方步行道/消防车完全无阻通行！
    const roofY = deckY + 3.85;
    const bridgeW = 5.4;

    // 悬空钢箱梁底板 + 银灰钢构屋顶挑檐
    pushGeo(steelGeos, new THREE.BoxGeometry(bridgeW + 0.4, 0.68, spanLen + 2.0), midX, deckY - 0.34, midZ, 0, rotY, 0);
    pushGeo(stoneGeos, new THREE.BoxGeometry(bridgeW, 0.16, spanLen + 1.5), midX, deckY + 0.08, midZ, 0, rotY, 0);
    pushGeo(steelGeos, new THREE.BoxGeometry(bridgeW + 0.8, 0.42, spanLen + 2.2), midX, roofY + 0.21, midZ, 0, rotY, 0);

    // 两侧通透全景玻璃幕墙 + 银色钢桁架竖柱与斜腹杆（经典现代空中廊桥结构美学！）
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    const toW = (lx: number, ly: number, lz: number): [number, number, number] => [
      midX + lx * cosR + lz * sinR,
      ly,
      midZ - lx * sinR + lz * cosR,
    ];
    for (const side of [-1, 1]) {
      const sx = side * (bridgeW * 0.5 - 0.08);
      // 玻璃幕墙与底沿铝裙板
      pushGeo(glassGeos, new THREE.BoxGeometry(0.10, 3.45, spanLen), ...toW(sx, deckY + 1.92, 0), 0, rotY, 0);
      pushGeo(silverGeos, new THREE.BoxGeometry(0.22, 0.52, spanLen + 1.0), ...toW(sx, deckY + 0.30, 0), 0, rotY, 0);
      pushGeo(silverGeos, new THREE.BoxGeometry(0.22, 0.24, spanLen + 1.0), ...toW(sx, roofY - 0.12, 0), 0, rotY, 0);

      // 每 3.6m 一跨钢桁架立柱与斜向交叉拉杆
      const bays = 11;
      const bayL = spanLen / bays;
      for (let b = 0; b <= bays; b++) {
        const lz = -spanLen * 0.5 + b * bayL;
        pushGeo(silverGeos, new THREE.BoxGeometry(0.18, 3.7, 0.18), ...toW(sx, deckY + 1.9, lz), 0, rotY, 0);
        if (b < bays) {
          const diagZ = lz + bayL * 0.5;
          const diagLen = Math.hypot(bayL, 3.3);
          const diagPitch = Math.atan2(3.3, bayL) * (b % 2 === 0 ? 1 : -1);
          pushGeo(silverGeos, new THREE.BoxGeometry(0.11, 0.11, diagLen), ...toW(sx * 1.02, deckY + 1.9, diagZ), diagPitch, rotY, 0);
        }
      }
    }

    // 内部柔和通长暖光灯带（夜晚凌空如发光水晶长桥！）
    pushGeo(lightGeos, new THREE.BoxGeometry(0.45, 0.12, spanLen - 1.0), midX, roofY - 0.14, midZ, 0, rotY, 0);

    // 两座错落于大道两侧的雕塑感 V 形双立柱桥墩（避开 Z=172 中央步行道，绝不挡路！）
    for (const pierZOff of [-12.5, 11.5]) {
      const [px, , pz] = toW(0, 0, pierZOff);
      const pgy = sampleGroundHeight(px, pz);
      const pierH = deckY - 0.5 - (pgy - 0.8);
      for (const side of [-1, 1]) {
        const [cx, , cz] = toW(side * 2.1, 0, pierZOff);
        pushGeo(stoneGeos, new THREE.CylinderGeometry(0.38, 0.48, pierH, 10), cx, pgy - 0.8 + pierH * 0.5, cz);
        pushGeo(baseGeos, new THREE.BoxGeometry(1.3, 0.85, 1.3), cx, pgy + 0.35, cz, 0, rotY, 0);
        boxColliders.push({ cx, cy: pgy + pierH * 0.5, cz, hx: 0.52, hy: pierH * 0.5, hz: 0.52, rotY });
      }
      // 墩顶横帽梁
      pushGeo(steelGeos, new THREE.BoxGeometry(bridgeW + 1.2, 0.58, 1.15), ...toW(0, deckY - 0.82, pierZOff), 0, rotY, 0);
    }

    // 两端衔接三山楼与讲堂群的落地玻璃交通转换塔楼
    for (const [endX, endZ] of [pSouth, pNorth] as Point2D[]) {
      const egy = sampleGroundHeight(endX, endZ);
      const towerH = roofY - egy + 1.2;
      pushGeo(glassGeos, new THREE.BoxGeometry(6.8, towerH, 4.4), endX, egy + towerH * 0.5, endZ, 0, rotY, 0);
      pushGeo(steelGeos, new THREE.BoxGeometry(7.2, 0.45, 4.8), endX, egy + towerH + 0.2, endZ, 0, rotY, 0);
    }

    // 悬空连廊桥面与屋顶实心物理碰撞体（支持滑翔翼落顶，同时桥下 6.5m 畅通无阻！）
    const skyFloorCol = new THREE.Mesh(new THREE.BoxGeometry(bridgeW, 0.45, spanLen), invisibleWalkMat);
    skyFloorCol.position.set(midX, deckY - 0.22, midZ);
    skyFloorCol.rotation.y = rotY;
    skyFloorCol.name = 'Col_SanshanLectureSkybridgeFloor';
    const skyRoofCol = new THREE.Mesh(new THREE.BoxGeometry(bridgeW + 0.6, 0.45, spanLen + 1.0), invisibleWalkMat);
    skyRoofCol.position.set(midX, roofY + 0.2, midZ);
    skyRoofCol.rotation.y = rotY;
    skyRoofCol.name = 'Col_SanshanLectureSkybridgeRoof';
    trimeshColliders.push(skyFloorCol, skyRoofCol);
  }

  // =========================================================================
  // 3. 三山楼背面 · 物电学院（物理与电子工程学院，精准对齐实测 way 327766614）
  // =========================================================================
  {
    const cx = 409.1;
    const cz = 152.9;
    const rotY = 0.214;
    const baseY = sampleGroundHeight(cx, cz);
    const W = 61.5;
    const D = 20.5;
    const H = 18.2;
    const embed = 2.6;
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    const l2w = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + lx * cosR + lz * sinR,
      baseY + ly,
      cz - lx * sinR + lz * cosR,
    ];

    // 主楼体（5 层现代浅银白/蓝灰科研大楼，米制 UV 规整多窗立面）
    const mainMesh = new THREE.Mesh(makeMeterUvBox(W, H + embed, D), [
      physicsFacadeMat, physicsFacadeMat, roofMat, roofMat, physicsFacadeMat, physicsFacadeMat,
    ]);
    mainMesh.position.set(cx, baseY + (H - embed) * 0.5, cz);
    mainMesh.rotation.y = rotY;
    mainMesh.castShadow = true;
    mainMesh.receiveShadow = true;
    mainMesh.name = 'PhysicsElectronicsMain';
    group.add(mainMesh);

    // 底部深嵌花岗岩基座 + 4 道水平银白挑檐腰线 + 立体立面竖向壁柱
    pushGeo(baseGeos, new THREE.BoxGeometry(W + 0.6, 2.2 + embed, D + 0.6), cx, baseY + (2.2 - embed) * 0.5, cz, 0, rotY, 0);
    for (const bh of [4.0, 8.2, 12.4, H - 0.3]) {
      pushGeo(stoneGeos, new THREE.BoxGeometry(W + 0.85, 0.36, D + 0.85), cx, baseY + bh, cz, 0, rotY, 0);
    }
    pushGeo(steelGeos, new THREE.BoxGeometry(W + 0.7, 0.72, D + 0.7), cx, baseY + H + 0.36, cz, 0, rotY, 0);
    for (let lx = -W * 0.5; lx <= W * 0.5 + 0.1; lx += W / 8) {
      for (const sz of [-D * 0.5 - 0.16, D * 0.5 + 0.16]) {
        pushGeo(stoneGeos, new THREE.BoxGeometry(0.55, H + 1.2, 0.42), ...l2w(lx, H * 0.5 - 0.4, sz), 0, rotY, 0);
      }
    }

    // 南向中央（正对三山楼）挑高双层玻璃学术门厅 + 悬挑金属大门雨棚 + 花岗岩迎宾宽台阶
    pushGeo(glassGeos, new THREE.BoxGeometry(14.5, 8.4, 3.6), ...l2w(0, 4.2, D * 0.5 + 1.4), 0, rotY, 0);
    pushGeo(steelGeos, new THREE.BoxGeometry(16.8, 0.44, 5.2), ...l2w(0, 4.4, D * 0.5 + 3.0), 0, rotY, 0);
    for (const sx of [-6.8, 6.8]) {
      pushGeo(silverGeos, new THREE.CylinderGeometry(0.24, 0.28, 4.4, 10), ...l2w(sx, 2.2, D * 0.5 + 4.8));
    }
    pushGeo(stoneGeos, new THREE.BoxGeometry(16.0, 0.52, 3.2), ...l2w(0, 0.26, D * 0.5 + 4.2), 0, rotY, 0);

    // 标志性屋顶洁白光学/天文观测穹顶 + 科研机房 + 屋顶光伏板
    pushGeo(stoneGeos, new THREE.BoxGeometry(14.0, 2.8, 9.0), ...l2w(-10.0, H + 1.4, 0), 0, rotY, 0);
    pushGeo(stoneGeos, new THREE.CylinderGeometry(3.8, 4.0, 2.2, 16), ...l2w(14.0, H + 1.1, 0));
    pushGeo(domeGeos, new THREE.SphereGeometry(3.85, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), ...l2w(14.0, H + 2.1, 0));
    pushGeo(steelGeos, new THREE.BoxGeometry(0.9, 3.4, 3.8), ...l2w(14.0, H + 3.7, 0.6), 0, rotY, 0);
    for (const sx of [-22, -4, 4]) {
      pushGeo(solarGeos, new THREE.BoxGeometry(7.2, 0.08, 3.2), ...l2w(sx, H + 0.72, -4.5), 0.30, rotY, 0);
    }

    // 南向入口门廊花岗岩前坪
    const phyPlaza = new THREE.Mesh(new THREE.BoxGeometry(36.0, 0.16, 9.5), makeGraniteMat(36, 9.5));
    phyPlaza.position.set(...l2w(0, 0.06, D * 0.5 + 5.8));
    phyPlaza.rotation.y = rotY;
    phyPlaza.receiveShadow = true;
    group.add(phyPlaza);
    trimeshColliders.push(phyPlaza);

    // 醒目「物理与电子工程学院」建筑立面大铭牌
    mountSign('物理与电子工程学院', 'SCHOOL OF PHYSICS & ELECTRONIC ENGINEERING', '#13315c', '#e6c882', 16.0, 3.5, ...l2w(0, H + 2.5, D * 0.5 + 0.6), rotY);

    // 精确旋转碰撞盒（外墙 + 屋顶）
    const phyCol = new THREE.Mesh(new THREE.BoxGeometry(W, H + 2.0, D), invisibleWalkMat);
    phyCol.position.set(cx, baseY + (H - 2.0) * 0.5 + 1.0, cz);
    phyCol.rotation.y = rotY;
    phyCol.name = 'Col_PhysicsCollege';
    trimeshColliders.push(phyCol);
  }

  // =========================================================================
  // 4. 三山楼西侧 · 材料学院（材料科学与工程学院 U 形合院科研大楼 + 原子晶格雕塑，正对玉带河浮桥！）
  // =========================================================================
  {
    const cx = 323.5;
    const cz = 235.0;
    const rotY = 0.203;
    const baseY = sampleGroundHeight(cx, cz);
    const embed = 2.6;
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    const l2w = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + lx * cosR + lz * sinR,
      baseY + ly,
      cz - lx * sinR + lz * cosR,
    ];

    // U 形主楼结构：北侧 5 层主科研楼 (74m × 16m × 18.6m) + 东西两侧 4 层南伸实验翼 (18m × 17m × 15.2m)
    const addWing = (lx: number, lz: number, w: number, h: number, d: number, name: string) => {
      const m = new THREE.Mesh(makeMeterUvBox(w, h + embed, d), [
        materialsFacadeMat, materialsFacadeMat, roofMat, roofMat, materialsFacadeMat, materialsFacadeMat,
      ]);
      m.position.set(...l2w(lx, (h - embed) * 0.5, lz));
      m.rotation.y = rotY;
      m.castShadow = true;
      m.receiveShadow = true;
      m.name = name;
      group.add(m);

      // 深嵌花岗岩基座 + 立体水平石材腰线挑板 + 屋顶女儿墙压顶 + 转角立柱
      pushGeo(baseGeos, new THREE.BoxGeometry(w + 0.5, 2.2 + embed, d + 0.5), ...l2w(lx, (2.2 - embed) * 0.5, lz), 0, rotY, 0);
      for (const bh of [3.9, 8.2, 12.2, h - 0.35]) {
        if (bh >= h) continue;
        pushGeo(stoneGeos, new THREE.BoxGeometry(w + 0.8, 0.36, d + 0.8), ...l2w(lx, bh, lz), 0, rotY, 0);
      }
      pushGeo(steelGeos, new THREE.BoxGeometry(w + 0.65, 0.72, d + 0.65), ...l2w(lx, h + 0.36, lz), 0, rotY, 0);
      for (const sx of [-w * 0.5, w * 0.5]) {
        for (const sz of [-d * 0.5, d * 0.5]) {
          pushGeo(stoneGeos, new THREE.BoxGeometry(0.65, h + 1.0, 0.65), ...l2w(lx + sx, h * 0.5 - 0.3, lz + sz), 0, rotY, 0);
        }
      }
      // 精确碰撞体
      const col = new THREE.Mesh(new THREE.BoxGeometry(w, h + 2.0, d), invisibleWalkMat);
      col.position.set(...l2w(lx, (h - 2.0) * 0.5 + 1.0, lz));
      col.rotation.y = rotY;
      col.name = `Col_${name}`;
      trimeshColliders.push(col);
    };

    addWing(0, -8.0, 74.0, 18.6, 16.0, 'MaterialsMainSpine');
    addWing(-28.0, 7.5, 18.0, 15.2, 16.0, 'MaterialsWestWing');
    addWing(28.0, 7.5, 18.0, 15.2, 16.0, 'MaterialsEastWing');

    // 中央南向通高玻璃科研门厅 + 大跨度钢玻悬挑大门雨棚 + 迎宾花岗岩宽台阶
    pushGeo(glassGeos, new THREE.BoxGeometry(20.0, 14.5, 3.2), ...l2w(0, 7.25, 1.2), 0, rotY, 0);
    pushGeo(steelGeos, new THREE.BoxGeometry(22.5, 0.48, 5.8), ...l2w(0, 4.5, 4.4), 0, rotY, 0);
    for (const sx of [-9.4, -3.4, 3.4, 9.4]) {
      pushGeo(silverGeos, new THREE.CylinderGeometry(0.24, 0.28, 4.5, 10), ...l2w(sx, 2.25, 6.6));
    }
    pushGeo(stoneGeos, new THREE.BoxGeometry(22.0, 0.52, 3.6), ...l2w(0, 0.26, 5.2), 0, rotY, 0);

    // 屋顶科研通风机房 + 不锈钢材料实验室风管群 + 单晶硅光伏阵
    pushGeo(stoneGeos, new THREE.BoxGeometry(16.0, 2.8, 7.5), ...l2w(0, 18.6 + 1.4, -8.5), 0, rotY, 0);
    for (let u = -2; u <= 2; u++) {
      pushGeo(silverGeos, new THREE.CylinderGeometry(0.32, 0.36, 2.6, 8), ...l2w(u * 2.2, 18.6 + 3.4, -8.5));
    }
    for (const sx of [-22, 22]) {
      pushGeo(solarGeos, new THREE.BoxGeometry(13.0, 0.08, 3.4), ...l2w(sx, 18.6 + 0.72, -8.5), 0.30, rotY, 0);
    }

    // 南向 U 形合院中心花岗岩迎宾广场（无缝南接玉带路与水上浮桥北引道！）
    const matPlaza = new THREE.Mesh(new THREE.BoxGeometry(40.0, 0.16, 22.0), makeGraniteMat(40, 22));
    matPlaza.position.set(...l2w(0, 0.06, 9.5));
    matPlaza.rotation.y = rotY;
    matPlaza.receiveShadow = true;
    group.add(matPlaza);
    trimeshColliders.push(matPlaza);

    // 材料学院标志性「晶体原子晶格」不锈钢主题雕塑（矗立于合院广场正中）
    const [scX, scY, scZ] = l2w(0, 0, 12.2);
    pushGeo(baseGeos, new THREE.CylinderGeometry(2.1, 2.4, 0.55, 12), scX, scY + 0.28, scZ);
    pushGeo(stoneGeos, new THREE.CylinderGeometry(1.5, 1.8, 0.55, 12), scX, scY + 0.80, scZ);
    pushGeo(silverGeos, new THREE.OctahedronGeometry(1.15, 0), scX, scY + 2.55, scZ, 0.35, rotY + 0.4, 0.25);
    pushGeo(silverGeos, new THREE.TorusGeometry(1.55, 0.075, 8, 24), scX, scY + 2.55, scZ, Math.PI * 0.28, rotY, 0);
    pushGeo(silverGeos, new THREE.TorusGeometry(1.55, 0.075, 8, 24), scX, scY + 2.55, scZ, -Math.PI * 0.28, rotY + Math.PI * 0.5, 0);
    pushGeo(lightGeos, new THREE.SphereGeometry(0.32, 10, 8), scX, scY + 2.55, scZ);
    boxColliders.push({ cx: scX, cy: scY + 1.5, cz: scZ, hx: 1.8, hy: 1.5, hz: 1.8, rotY });

    // 醒目「材料科学与工程学院」红金大气屋顶主铭牌
    mountSign('材料科学与工程学院', 'SCHOOL OF MATERIALS SCIENCE & ENGINEERING', '#7c1d18', '#fde68a', 17.5, 3.8, ...l2w(0, 18.6 + 2.8, 0.4), rotY);
  }

  // 合批提交全部静态建筑细节网格（仅 8 次 DrawCall！）
  const flush = (geos: THREE.BufferGeometry[], mat: THREE.Material, name: string, castShadow = false) => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) return;
    const m = new THREE.Mesh(merged, mat);
    m.name = name;
    m.castShadow = castShadow;
    m.receiveShadow = true;
    group.add(m);
  };
  flush(stoneGeos, stoneTrimMat, 'SE_StoneTrim', true);
  flush(baseGeos, graniteBaseMat, 'SE_GraniteBase', false);
  flush(steelGeos, steelMat, 'SE_SteelFrames', true);
  flush(silverGeos, silverSteelMat, 'SE_SilverTruss', false);
  flush(glassGeos, glassMat, 'SE_CurtainGlass', false);
  flush(lightGeos, warmLightStripMat, 'SE_WarmLights', false);
  flush(domeGeos, domeWhiteMat, 'SE_ObservatoryDome', true);
  flush(solarGeos, solarMat, 'SE_SolarPanels', false);

  return { group, nightMaterials };
}
