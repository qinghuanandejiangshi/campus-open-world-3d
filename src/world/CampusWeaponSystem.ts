import * as THREE from 'three';
import type { AlignedDistrictData } from './LibraryDistrictData';
import type { TreeTrunkCollider } from './BoundedEnclaveStage';

export type WeaponKind =
  | 'branch'
  | 'umbrella'
  | 'broom'
  | 'textbook'
  | 'cone'
  | 'water_gun'
  | 'water_sniper'
  | 'rocket_launcher'
  | 'riot_shield'
  | 'megaphone';

export interface WeaponDef {
  kind: WeaponKind;
  label: string;
  icon: string;
  damage: number;
  range: number;
  isRanged?: boolean;
  isExplosive?: boolean;
  blastRadius?: number;
  cooldown?: number;
  projectileSpeed?: number;
  sniperZoom?: boolean;
  moveSpeedScale?: number;
}

export const WEAPON_DEFS: Record<WeaponKind, WeaponDef> = {
  branch: { kind: 'branch', label: '粗树枝', icon: '🌿', damage: 34, range: 2.35 },
  umbrella: { kind: 'umbrella', label: '长柄雨伞', icon: '🌂', damage: 32, range: 2.45 },
  broom: { kind: 'broom', label: '保洁长扫把', icon: '🧹', damage: 36, range: 2.7 },
  textbook: { kind: 'textbook', label: '精装高数砖头书', icon: '📘', damage: 40, range: 2.05 },
  cone: { kind: 'cone', label: '反光交通锥', icon: '🚧', damage: 45, range: 2.25 },
  water_gun: {
    kind: 'water_gun',
    label: '高压水枪',
    icon: '🔫',
    damage: 22,
    range: 30,
    isRanged: true,
    cooldown: 0.24,
    projectileSpeed: 42,
  },
  water_sniper: {
    kind: 'water_sniper',
    label: '狙击水枪',
    icon: '🎯',
    damage: 48,
    range: 82,
    isRanged: true,
    cooldown: 0.85,
    projectileSpeed: 96,
    sniperZoom: true,
  },
  rocket_launcher: {
    kind: 'rocket_launcher',
    label: '重型火箭筒',
    icon: '🚀',
    damage: 90,
    range: 115,
    isRanged: true,
    isExplosive: true,
    blastRadius: 9.5,
    cooldown: 4.5,
    projectileSpeed: 34,
    sniperZoom: true,
    moveSpeedScale: 0.54,
  },
  riot_shield: {
    kind: 'riot_shield',
    label: '防暴警盾',
    icon: '🛡️',
    damage: 28,
    range: 2.35,
    cooldown: 0.55,
  },
  megaphone: {
    kind: 'megaphone',
    label: '恶搞大喇叭',
    icon: '📢',
    damage: 0,
    range: 26,
    isRanged: true,
    cooldown: 8.0,
  },
};

interface WorldPickup {
  id: string;
  def: WeaponDef;
  group: THREE.Group;
  model: THREE.Group;
}

interface CuratedSpawn {
  kind: WeaponKind;
  x: number;
  z: number;
  y?: number;
  yaw?: number;
  leaned?: boolean;
}

/** 精选自然倚靠点（墙角扫把、台阶雨伞、柱边课本、校巴站立柱旁路障），完全融入校园日常 */
const CURATED_SPAWNS: CuratedSpawn[] = [
  // 图书馆外墙拐角与大台阶旁
  { kind: 'broom', x: -34.2, z: 25.5, yaw: 0.15, leaned: true },
  { kind: 'broom', x: 34.4, z: 25.8, yaw: -0.2, leaned: true },
  { kind: 'umbrella', x: -12.6, z: 27.6, yaw: 0.4, leaned: true },
  { kind: 'umbrella', x: 13.8, z: 27.8, yaw: -0.5, leaned: true },
  { kind: 'textbook', x: -28.6, z: 38.8, yaw: 0.42, leaned: false },
  { kind: 'textbook', x: 30.2, z: 50.4, yaw: -0.85, leaned: false },
  // 图书馆 1F 大厅内柱边与靠墙
  { kind: 'broom', x: -13.2, z: -2.4, y: 2.02, yaw: 0.3, leaned: true },
  { kind: 'textbook', x: -4.2, z: -16.8, y: 2.02, yaw: 1.1, leaned: false },
  { kind: 'umbrella', x: 7.4, z: -9.8, y: 2.02, yaw: -0.35, leaned: true },
  // 艺术学院与药学院中央门廊台阶边
  { kind: 'broom', x: -122.0, z: 31.2, yaw: 1.45, leaned: true },
  { kind: 'umbrella', x: 149.5, z: 22.8, yaw: -1.1, leaned: true },
  // 电气学院南门与计算机学院北门两侧（两院正对的中心广场边）
  { kind: 'broom', x: -112.0, z: 183.4, yaw: 0.12, leaned: true },
  { kind: 'umbrella', x: -95.0, z: 183.0, yaw: -0.18, leaned: true },
  { kind: 'broom', x: -112.0, z: 211.2, yaw: -0.15, leaned: true },
  { kind: 'textbook', x: -95.0, z: 210.8, yaw: 0.65, leaned: false },
  // 三山楼西侧广场墙边与校巴站旁
  { kind: 'broom', x: 394.0, z: 205.5, yaw: -1.52, leaned: true },
  // 高级远程武器（高压水枪 / 狙击水枪 / 重型火箭筒）已全部移入「校园补给餐车」专供，需做任务挣饭卡钱购买
];

/** 简单确定性伪随机数（可保证场景自然分布稳定且不重叠） */
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 根据物品种类设置真实物理落地或倚靠姿态（零悬浮、零自转） */
function applyNaturalRestPose(
  model: THREE.Group,
  kind: WeaponKind,
  yaw: number,
  leaned: boolean
): void {
  if (kind === 'broom') {
    if (leaned) {
      // 倒置让毛刷落地，竹竿微斜靠墙/柱
      model.position.set(0, 1.33, 0);
      model.rotation.set(0.24, yaw, Math.PI);
    } else {
      model.position.set(0, 0.05, 0);
      model.rotation.set(Math.PI * 0.5, yaw, 0.06);
    }
  } else if (kind === 'cone') {
    if (leaned) {
      // 端正稳立于路边
      model.position.set(0, 0, 0);
      model.rotation.set(0, yaw, 0);
    } else {
      // 自然侧倒在地面
      model.position.set(0, 0.14, 0);
      model.rotation.set(0, yaw, Math.PI * 0.48);
    }
  } else if (kind === 'umbrella') {
    if (leaned) {
      model.position.set(0, 0.075, 0);
      model.rotation.set(0.30, yaw, 0.12);
    } else {
      model.position.set(0, 0.078, 0);
      model.rotation.set(Math.PI * 0.5, yaw, 0);
    }
  } else if (kind === 'textbook') {
    model.position.set(0, 0.044, 0);
    model.rotation.set(Math.PI * 0.5, yaw, 0);
  } else if (kind === 'water_gun' || kind === 'water_sniper') {
    model.position.set(0, kind === 'water_sniper' ? 0.16 : 0.15, 0);
    model.rotation.set(0, yaw, Math.PI * 0.5);
  } else if (kind === 'rocket_launcher') {
    model.position.set(0, 0.19, 0);
    model.rotation.set(0, yaw, Math.PI * 0.5);
  } else if (kind === 'riot_shield') {
    model.position.set(0, 0.08, 0);
    model.rotation.set(Math.PI * 0.5, yaw, 0);
  } else if (kind === 'megaphone') {
    model.position.set(0, 0.16, 0);
    model.rotation.set(0, yaw, Math.PI * 0.5);
  } else {
    // branch: 平躺于草地
    model.position.set(0, 0.045, 0);
    model.rotation.set(Math.PI * 0.5, yaw, 0.08);
  }
}

/** 构造 5 种精致 3D 校园日常近战武器模型（纯 Three.js 组合建模，手持原点位于手柄处） */
export function buildWeaponMesh(kind: WeaponKind): THREE.Group {
  const g = new THREE.Group();
  g.name = `Weapon_${kind}`;

  if (kind === 'branch') {
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.92 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4d7c3f, roughness: 0.85 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.036, 1.02, 7), wood);
    shaft.position.y = 0.42;
    shaft.rotation.z = 0.05;
    const twig = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.02, 0.34, 6), wood);
    twig.position.set(0.11, 0.68, 0.02);
    twig.rotation.z = -0.78;
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.07, 0), leafMat);
    leaf.position.set(0.22, 0.78, 0.02);
    leaf.scale.set(1.2, 0.6, 0.9);
    g.add(shaft, twig, leaf);
  } else if (kind === 'umbrella') {
    const navy = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.55 });
    const metal = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.85 });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.65 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.95, 8), metal);
    shaft.position.y = 0.42;
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.58, 10), navy);
    canopy.position.y = 0.56;
    canopy.rotation.x = Math.PI;
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.014, 0.12, 6), metal);
    tip.position.y = 0.92;
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.013, 6, 12, Math.PI), handleMat);
    handle.position.set(0.048, -0.02, 0);
    handle.rotation.z = Math.PI;
    g.add(shaft, canopy, tip, handle);
  } else if (kind === 'broom') {
    const bamboo = new THREE.MeshStandardMaterial({ color: 0xb48a54, roughness: 0.72 });
    const straw = new THREE.MeshStandardMaterial({ color: 0xd4a34a, roughness: 0.92 });
    const band = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.5 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 1.32, 8), bamboo);
    handle.position.y = 0.56;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.09), straw);
    head.position.y = 1.24;
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.105), band);
    strap.position.y = 1.15;
    g.add(handle, head, strap);
  } else if (kind === 'textbook') {
    const cover = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.45 });
    const pages = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.85 });
    const spine = new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.4 });
    const book = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.075), cover);
    book.position.set(0, 0.16, 0);
    const pageBlock = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.32, 0.062), pages);
    pageBlock.position.set(0.012, 0.16, 0);
    const goldBand = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.342, 0.078), spine);
    goldBand.position.set(-0.10, 0.16, 0);
    g.add(book, pageBlock, goldBand);
  } else if (kind === 'water_gun') {
    // 校园高压水枪：局部 +Y 朝前枪口，+X 朝上储水罐，-X 朝下握把
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.28, metalness: 0.15 });
    const orangeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.35, metalness: 0.1 });
    const tankMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color(0x0284c7),
      emissiveIntensity: 0.22,
      roughness: 0.14,
      transparent: true,
      opacity: 0.84,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 });
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.42, 0.085), bodyMat);
    receiver.position.set(0.055, 0.16, 0);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.22, 10), bodyMat);
    barrel.position.set(0.065, 0.45, 0);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.03, 0.06, 10), orangeMat);
    nozzle.position.set(0.065, 0.57, 0);
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.14, 0.098), orangeMat);
    pump.position.set(-0.005, 0.30, 0);
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.24, 12), tankMat);
    tank.position.set(0.155, 0.18, 0);
    const tankCap = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.03, 10), orangeMat);
    tankCap.position.set(0.155, 0.05, 0);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.065, 0.055), darkMat);
    grip.position.set(-0.05, 0.02, 0);
    grip.rotation.z = -0.22;
    g.add(receiver, barrel, nozzle, pump, tank, tankCap, grip);
  } else if (kind === 'water_sniper') {
    // 超级狙击水枪：超长高压枪管 + 光学瞄准镜 + 双联加压储水罐 + 枪托
    const navyMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.32, metalness: 0.45 });
    const cyanMat = new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      emissive: new THREE.Color(0x0891b2),
      emissiveIntensity: 0.35,
      roughness: 0.18,
      metalness: 0.2,
    });
    const tankMat = new THREE.MeshStandardMaterial({
      color: 0x67e8f9,
      emissive: new THREE.Color(0x06b6d4),
      emissiveIntensity: 0.28,
      roughness: 0.12,
      transparent: true,
      opacity: 0.88,
    });
    const yellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.32, metalness: 0.2 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.56, 0.08), navyMat);
    body.position.set(0.055, 0.20, 0);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.24, 0.065), cyanMat);
    stock.position.set(0.035, -0.15, 0);
    const longBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.56, 10), cyanMat);
    longBarrel.position.set(0.068, 0.72, 0);
    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.08, 10), yellowMat);
    muzzle.position.set(0.068, 1.01, 0);
    // 顶部光学瞄准镜
    const scopeMount = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.035), navyMat);
    scopeMount.position.set(0.125, 0.18, 0);
    const scopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.026, 0.26, 12), navyMat);
    scopeTube.position.set(0.165, 0.18, 0);
    const scopeLens = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.015, 12), tankMat);
    scopeLens.position.set(0.165, 0.312, 0);
    // 两侧双联加压水瓶
    const tankGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.28, 10);
    for (const side of [-1, 1]) {
      const t = new THREE.Mesh(tankGeo, tankMat);
      t.position.set(0.05, 0.34, side * 0.068);
      g.add(t);
    }
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.06, 0.052), navyMat);
    grip.position.set(-0.045, 0.01, 0);
    grip.rotation.z = -0.22;
    g.add(body, stock, longBarrel, muzzle, scopeMount, scopeTube, scopeLens, grip);
  } else if (kind === 'cone') {
    // cone: 反光交通锥
    const orange = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.48 });
    const white = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xf8fafc),
      emissiveIntensity: 0.16,
      roughness: 0.35,
    });
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.32), orange);
    base.position.y = 0.02;
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.56, 12), orange);
    body.position.y = 0.32;
    const stripe1 = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.088, 0.08, 12), white);
    stripe1.position.y = 0.30;
    const stripe2 = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.052, 0.06, 12), white);
    stripe2.position.y = 0.44;
    g.add(base, body, stripe1, stripe2);
  } else if (kind === 'rocket_launcher') {
    // 重型肩扛火箭筒（+Y 朝前发射口，+X 朝上光学瞄具，-X 朝下厚握把）
    const oliveMat = new THREE.MeshStandardMaterial({ color: 0x3f5138, roughness: 0.55, metalness: 0.28 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.36, metalness: 0.65 });
    const warnMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 });
    const warheadMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: new THREE.Color(0x991b1b),
      emissiveIntensity: 0.25,
      roughness: 0.3,
    });
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0xfb923c,
      emissive: new THREE.Color(0xf97316),
      emissiveIntensity: 0.4,
      roughness: 0.15,
    });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 1.28, 14), oliveMat);
    tube.position.set(0.09, 0.28, 0);
    const frontBell = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.092, 0.14, 14), steelMat);
    frontBell.position.set(0.09, 0.90, 0);
    const rearBell = new THREE.Mesh(new THREE.CylinderGeometry(0.094, 0.128, 0.18, 14), steelMat);
    rearBell.position.set(0.09, -0.36, 0);
    const band1 = new THREE.Mesh(new THREE.CylinderGeometry(0.093, 0.093, 0.06, 14), warnMat);
    band1.position.set(0.09, 0.68, 0);
    const band2 = new THREE.Mesh(new THREE.CylinderGeometry(0.093, 0.093, 0.06, 14), warnMat);
    band2.position.set(0.09, -0.10, 0);
    const warhead = new THREE.Mesh(new THREE.ConeGeometry(0.072, 0.22, 12), warheadMat);
    warhead.position.set(0.09, 1.03, 0);
    // 顶部侧置光学瞄准镜
    const scopeMount = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.16, 0.05), steelMat);
    scopeMount.position.set(0.19, 0.34, 0.05);
    const scopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.032, 0.26, 12), steelMat);
    scopeTube.position.set(0.24, 0.34, 0.05);
    const scopeLens = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.02, 12), lensMat);
    scopeLens.position.set(0.24, 0.47, 0.05);
    // 厚实双握把
    const gripMain = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.075, 0.065), steelMat);
    gripMain.position.set(-0.04, 0.06, 0);
    gripMain.rotation.z = -0.18;
    const gripFwd = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.055), steelMat);
    gripFwd.position.set(-0.03, 0.50, 0);
    g.add(tube, frontBell, rearBell, band1, band2, warhead, scopeMount, scopeTube, scopeLens, gripMain, gripFwd);
  } else if (kind === 'riot_shield') {
    // 透明防暴聚碳酸酯警盾（深灰边框 + 反光白条 + 内侧握把）
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.55 });
    const polyMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.46,
      roughness: 0.08,
      metalness: 0.18,
      side: THREE.DoubleSide,
    });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.96, 0.58), polyMat);
    plate.position.set(0.16, 0.24, 0);
    const barT = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.06, 0.62), frameMat);
    barT.position.set(0.16, 0.72, 0);
    const barB = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.06, 0.62), frameMat);
    barB.position.set(0.16, -0.24, 0);
    const barL = new THREE.Mesh(new THREE.BoxGeometry(0.065, 1.0, 0.055), frameMat);
    barL.position.set(0.16, 0.24, -0.29);
    const barR = new THREE.Mesh(new THREE.BoxGeometry(0.065, 1.0, 0.055), frameMat);
    barR.position.set(0.16, 0.24, 0.29);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.14, 0.56), stripeMat);
    stripe.position.set(0.16, 0.46, 0);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.05), frameMat);
    handle.position.set(0.06, 0.18, 0);
    g.add(plate, barT, barB, barL, barR, stripe, handle);
  } else if (kind === 'megaphone') {
    // 红白经典扩音大喇叭（+Y 朝前发声口）
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.12 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.38, metalness: 0.18 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 });
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.065, 0.36, 16), whiteMat);
    cone.position.set(0.04, 0.26, 0);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.018, 8, 18), redMat);
    rim.rotation.x = Math.PI * 0.5;
    rim.position.set(0.04, 0.44, 0);
    const back = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.055, 0.14, 12), redMat);
    back.position.set(0.04, 0.03, 0);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 0.045), darkMat);
    grip.position.set(-0.05, 0.06, 0);
    grip.rotation.z = -0.22;
    g.add(cone, rim, back, grip);
  }

  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = false;
      o.receiveShadow = true;
    }
  });
  return g;
}

interface HealStation {
  id: string;
  label: string;
  group: THREE.Group;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  cooldown: number;
}

const HEAL_STATION_SPAWNS: { id: string; label: string; x: number; z: number }[] = [
  { id: 'heal_plaza', label: '校园冰柠檬茶补给站（大台阶东）', x: 22.0, z: 32.5 },
  { id: 'heal_bus', label: '校园冰柠檬茶补给站（校巴站旁）', x: -16.0, z: 113.0 },
];

/**
 * 青春校园校园日常可拾取物品管理器：
 * - 完全去除金色光环、悬浮与旋转，让扫把斜靠墙边、交通锥立在路边、树枝散落树下、课本雨伞自然放置
 * - 精选 16 处场景倚靠点 + 沿路网/树林/广场随机自然刷新 38+ 件物品（总计约 52 件）
 * - 内置 2 处「校园冰柠檬茶补给站」，E 键恢复 +45 HP
 */
export class CampusWeaponSystem {
  public readonly group = new THREE.Group();
  private pickups: WorldPickup[] = [];
  private healStations: HealStation[] = [];
  private seq = 0;

  // 轻量 3D 水柱弹体与飞溅水花粒子池（全部共享 Geometry/Material，零阴影，低 GC）
  private waterBoltGeo = new THREE.CylinderGeometry(0.036, 0.042, 0.95, 6);
  private waterSniperBoltGeo = new THREE.CylinderGeometry(0.048, 0.058, 2.2, 6);
  private waterBoltMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.92,
  });
  private waterSniperBoltMat = new THREE.MeshBasicMaterial({
    color: 0x67e8f9,
    transparent: true,
    opacity: 0.96,
  });
  private trailGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.0, 6);
  private splashDropGeo = new THREE.BoxGeometry(0.085, 0.085, 0.085);
  private splashDropMat = new THREE.MeshBasicMaterial({
    color: 0xbae6fd,
    transparent: true,
    opacity: 0.88,
  });
  private bolts: {
    mesh: THREE.Mesh;
    start: THREE.Vector3;
    end: THREE.Vector3;
    dir: THREE.Vector3;
    dist: number;
    traveled: number;
    speed: number;
    isSniper: boolean;
  }[] = [];
  private trails: {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    life: number;
    maxLife: number;
  }[] = [];
  private droplets: {
    mesh: THREE.Mesh;
    vel: THREE.Vector3;
    life: number;
    maxLife: number;
  }[] = [];
  private tmpUp = new THREE.Vector3(0, 1, 0);
  private tmpQuat = new THREE.Quaternion();

  // 火箭弹飞行体、尾烟球、火球/冲击波/火星碎片池（全部零阴影、共享几何体）
  private rocketHeadGeo = new THREE.ConeGeometry(0.085, 0.32, 8);
  private rocketBodyGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.52, 8);
  private rocketFlameGeo = new THREE.ConeGeometry(0.09, 0.42, 8);
  private rocketHeadMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  private rocketBodyMat = new THREE.MeshBasicMaterial({ color: 0x334155 });
  private rocketFlameMat = new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.95 });
  private smokeGeo = new THREE.SphereGeometry(0.28, 7, 6);
  private blastSphereGeo = new THREE.SphereGeometry(1.0, 12, 10);
  private scorchGeo = new THREE.PlaneGeometry(1, 1);
  private shockRingGeo = new THREE.RingGeometry(0.75, 1.0, 28);
  private sparkGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
  private sparkMat = new THREE.MeshBasicMaterial({ color: 0xfb923c });
  private blastLight = new THREE.PointLight(0xff8a1e, 0, 56, 1.4);
  private blastLightTimer = 0;
  private scorchMat: THREE.MeshBasicMaterial | null = null;
  private scorchMarks: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; life: number; maxLife: number }[] = [];
  private rockets: {
    group: THREE.Group;
    start: THREE.Vector3;
    end: THREE.Vector3;
    dir: THREE.Vector3;
    dist: number;
    traveled: number;
    speed: number;
    blastRadius: number;
    smokeTimer: number;
    onImpact?: (pos: THREE.Vector3) => void;
  }[] = [];
  private explosions: {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    life: number;
    maxLife: number;
    startScale: number;
    endScale: number;
    riseSpeed: number;
    isRing?: boolean;
  }[] = [];
  private blastSparks: {
    mesh: THREE.Mesh;
    vel: THREE.Vector3;
    life: number;
    maxLife: number;
  }[] = [];

  constructor(
    private readonly sampleSurfaceY: (x: number, z: number) => number,
    district?: AlignedDistrictData,
    treeTrunks: TreeTrunkCollider[] = []
  ) {
    this.group.name = 'CampusWeaponPickups';
    const rand = makeRng((Date.now() ^ 0x5f3759df) >>> 0);
    const placedPts: [number, number][] = [];

    const isFarEnough = (x: number, z: number, minDist: number): boolean => {
      for (const [px, pz] of placedPts) {
        if (Math.hypot(px - x, pz - z) < minDist) return false;
      }
      return true;
    };

    const recordSpawn = (kind: WeaponKind, x: number, y: number, z: number, yaw: number, leaned: boolean) => {
      this.spawnPickup(kind, x, y, z, yaw, leaned);
      placedPts.push([x, z]);
    };

    // 1. 精选墙边、柱边、台阶旁日常倚靠点
    for (const sp of CURATED_SPAWNS) {
      const y = sp.y ?? this.samplePropY(sp.x, sp.z);
      recordSpawn(sp.kind, sp.x, y, sp.z, sp.yaw ?? rand() * Math.PI * 2, sp.leaned ?? true);
    }

    // 2. 沿真实路网路缘石随机摆放约 8 个反光交通锥（严格立在路边不挡车）
    if (district) {
      const roadCandidates: { x: number; z: number; yaw: number }[] = [];
      for (const road of district.roads) {
        if (road.kind === 'footway') continue;
        for (let i = 1; i < road.points.length - 1; i++) {
          const [cx, cz] = road.points[i];
          if (cx < -260 || cx > 460 || cz < -130 || cz > 290) continue;
          const prev = road.points[i - 1];
          const next = road.points[i + 1];
          const tx = next[0] - prev[0];
          const tz = next[1] - prev[1];
          const len = Math.hypot(tx, tz) || 1;
          const nx = -tz / len;
          const nz = tx / len;
          const side = rand() > 0.5 ? 1 : -1;
          const rx = cx + nx * side * (road.width * 0.5 + 0.35);
          const rz = cz + nz * side * (road.width * 0.5 + 0.35);
          if (district.isBlockedByWater(rx, rz, 1.0)) continue;
          if (district.isPointInBuilding(rx, rz, 0.8)) continue;
          roadCandidates.push({ x: rx, z: rz, yaw: Math.atan2(tx, tz) });
        }
      }
      let conesPlaced = 0;
      for (let attempt = 0; attempt < 90 && conesPlaced < 8 && roadCandidates.length > 0; attempt++) {
        const pick = roadCandidates[Math.floor(rand() * roadCandidates.length)];
        if (!isFarEnough(pick.x, pick.z, 22.0)) continue;
        const y = this.samplePropY(pick.x, pick.z);
        // 80% 端正立在路边，20% 自然侧倒在地
        recordSpawn('cone', pick.x, y, pick.z, pick.yaw + (rand() - 0.5) * 0.5, rand() > 0.2);
        conesPlaced++;
      }
    }

    // 3. 在真实树木周围草地随机刷新约 10 根自然掉落的粗树枝
    if (treeTrunks.length > 0) {
      let branchesPlaced = 0;
      for (let attempt = 0; attempt < 110 && branchesPlaced < 10; attempt++) {
        const t = treeTrunks[Math.floor(rand() * treeTrunks.length)];
        if (Math.abs(t.x) > 360 || Math.abs(t.z) > 260) continue;
        const ang = rand() * Math.PI * 2;
        const rad = 1.3 + rand() * 1.6;
        const bx = t.x + Math.cos(ang) * rad;
        const bz = t.z + Math.sin(ang) * rad;
        if (district?.isBlockedByWater(bx, bz, 0.9)) continue;
        if (district?.isPointInBuilding(bx, bz, 0.8)) continue;
        if (!isFarEnough(bx, bz, 16.0)) continue;
        const y = this.samplePropY(bx, bz);
        recordSpawn('branch', bx, y, bz, rand() * Math.PI * 2, false);
        branchesPlaced++;
      }
    }

    // 4. 在各学院广场与步道附近随机散布约 5 件遗落的高数课本与雨伞
    const plazaSpots: { cx: number; cz: number; rx: number; rz: number }[] = [
      { cx: 0, cz: 46, rx: 46, rz: 14 },
      { cx: -104, cz: 197, rx: 42, rz: 10 },
      { cx: 169, cz: 101, rx: 28, rz: 4.5 },
      { cx: 374, cz: 214, rx: 16, rz: 8 },
      { cx: -26, cz: 90, rx: 6, rz: 4.5 },
    ];
    for (let i = 0; i < 6; i++) {
      const zone = plazaSpots[i % plazaSpots.length];
      const px = zone.cx + (rand() * 2 - 1) * zone.rx;
      const pz = zone.cz + (rand() * 2 - 1) * zone.rz;
      if (!isFarEnough(px, pz, 8.0)) continue;
      if (district?.isPointInBuilding(px, pz, 0.8)) continue;
      const r = rand();
      const kind: WeaponKind = r < 0.35 ? 'textbook' : r < 0.70 ? 'umbrella' : 'broom';
      const y = this.samplePropY(px, pz);
      recordSpawn(kind, px, y, pz, rand() * Math.PI * 2, false);
    }

    // 饮料补给站（保留翡翠绿识别环方便玩家回血）
    const bodyGeo = new THREE.BoxGeometry(0.95, 1.85, 0.65);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.2 });
    const headerGeo = new THREE.BoxGeometry(0.97, 0.36, 0.67);
    const headerMat = new THREE.MeshStandardMaterial({
      color: 0x059669,
      emissive: new THREE.Color(0x10b981),
      emissiveIntensity: 0.45,
      roughness: 0.3,
    });
    const screenGeo = new THREE.BoxGeometry(0.72, 0.76, 0.05);
    const screenMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color(0x0ea5e9),
      emissiveIntensity: 0.35,
      roughness: 0.2,
    });
    const healRingGeo = new THREE.RingGeometry(0.78, 0.96, 28);
    healRingGeo.rotateX(-Math.PI / 2);

    for (const hs of HEAL_STATION_SPAWNS) {
      const g = new THREE.Group();
      const hy = this.sampleSurfaceY(hs.x, hs.z);
      g.position.set(hs.x, hy, hs.z);

      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.position.y = 0.925;
      body.castShadow = true;
      body.receiveShadow = true;

      const header = new THREE.Mesh(headerGeo, headerMat);
      header.position.y = 1.72;

      const screen = new THREE.Mesh(screenGeo, screenMat);
      screen.position.set(0, 1.12, 0.32);

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x10b981,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(healRingGeo, ringMat);
      ring.position.y = 0.06;

      g.add(body, header, screen, ring);
      this.group.add(g);
      this.healStations.push({ id: hs.id, label: hs.label, group: g, ring, ringMat, cooldown: 0 });
    }

    // 复用一盏零阴影爆炸动态闪光灯（爆炸瞬间照亮周边建筑与地面）
    this.blastLight.castShadow = false;
    this.blastLight.intensity = 0;
    this.group.add(this.blastLight);
    this.scorchGeo.rotateX(-Math.PI / 2);
  }

  private getScorchTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
    grad.addColorStop(0, 'rgba(10, 8, 6, 0.90)');
    grad.addColorStop(0.55, 'rgba(24, 18, 12, 0.65)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  private samplePropY(x: number, z: number): number {
    const base = this.sampleSurfaceY(x, z);
    if (x > -63 && x < 63 && z > 25 && z < 67) return Math.max(base, 0.045);
    return base + 0.015;
  }

  public spawnPickup(
    kind: WeaponKind,
    x: number,
    y: number,
    z: number,
    yaw = Math.random() * Math.PI * 2,
    leaned = false
  ): void {
    const def = WEAPON_DEFS[kind];
    const container = new THREE.Group();
    container.position.set(x, y, z);

    const model = buildWeaponMesh(kind);
    applyNaturalRestPose(model, kind, yaw, leaned);

    container.add(model);
    this.group.add(container);

    this.pickups.push({
      id: `wp_${++this.seq}`,
      def,
      group: container,
      model,
    });
  }

  public findNearestPickup(playerPos: THREE.Vector3, maxDist = 2.9): WeaponDef | null {
    let best: WorldPickup | null = null;
    let bestD = maxDist;
    for (const p of this.pickups) {
      if (Math.abs(p.group.position.y - playerPos.y) > 2.0) continue;
      const d = Math.hypot(p.group.position.x - playerPos.x, p.group.position.z - playerPos.z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best ? best.def : null;
  }

  public pickupNearest(
    playerPos: THREE.Vector3,
    currentEquipped: WeaponKind | null
  ): { def: WeaponDef; mesh: THREE.Group } | null {
    let bestIdx = -1;
    let bestD = 2.9;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (Math.abs(p.group.position.y - playerPos.y) > 2.0) continue;
      const d = Math.hypot(p.group.position.x - playerPos.x, p.group.position.z - playerPos.z);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return null;

    const picked = this.pickups.splice(bestIdx, 1)[0];
    const px = picked.group.position.x;
    const py = picked.group.position.y;
    const pz = picked.group.position.z;
    this.group.remove(picked.group);

    if (currentEquipped) {
      this.spawnPickup(currentEquipped, px, py, pz, Math.random() * Math.PI * 2, false);
    }

    return {
      def: picked.def,
      mesh: buildWeaponMesh(picked.def.kind),
    };
  }

  public dropWeapon(kind: WeaponKind, playerPos: THREE.Vector3, forwardX: number, forwardZ: number): void {
    const flen = Math.hypot(forwardX, forwardZ) || 1;
    const dx = playerPos.x + (forwardX / flen) * 0.9;
    const dz = playerPos.z + (forwardZ / flen) * 0.9;
    const dy =
      playerPos.x > -36 && playerPos.x < 36 && playerPos.z > -36 && playerPos.z < 14 && playerPos.y > 1.4
        ? Math.max(2.02, playerPos.y)
        : this.samplePropY(dx, dz);
    this.spawnPickup(kind, dx, dy, dz, Math.atan2(forwardX, forwardZ), false);
  }

  public findNearestHealStation(playerPos: THREE.Vector3, maxDist = 3.1): { label: string; ready: boolean; cooldown: number } | null {
    let best: HealStation | null = null;
    let bestD = maxDist;
    for (const hs of this.healStations) {
      if (Math.abs(hs.group.position.y - playerPos.y) > 2.2) continue;
      const d = Math.hypot(hs.group.position.x - playerPos.x, hs.group.position.z - playerPos.z);
      if (d < bestD) {
        bestD = d;
        best = hs;
      }
    }
    if (!best) return null;
    return { label: best.label, ready: best.cooldown <= 0, cooldown: Math.ceil(best.cooldown) };
  }

  public useHealStation(playerPos: THREE.Vector3, maxDist = 3.1): string | null {
    for (const hs of this.healStations) {
      if (Math.abs(hs.group.position.y - playerPos.y) > 2.2) continue;
      const d = Math.hypot(hs.group.position.x - playerPos.x, hs.group.position.z - playerPos.z);
      if (d < maxDist && hs.cooldown <= 0) {
        hs.cooldown = 15.0;
        return hs.label;
      }
    }
    return null;
  }

  /** 发射高速 3D 高压水柱 / 狙击水束（狙击水枪附加气雾弹道，命中爆出水花） */
  public spawnWaterBolt(origin: THREE.Vector3, target: THREE.Vector3, isSniper: boolean): void {
    const dir = new THREE.Vector3().subVectors(target, origin);
    const dist = Math.max(0.25, dir.length());
    dir.divideScalar(dist);

    const mesh = new THREE.Mesh(
      isSniper ? this.waterSniperBoltGeo : this.waterBoltGeo,
      isSniper ? this.waterSniperBoltMat : this.waterBoltMat
    );
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.position.copy(origin);
    this.tmpQuat.setFromUnitVectors(this.tmpUp, dir);
    mesh.quaternion.copy(this.tmpQuat);
    this.group.add(mesh);

    this.bolts.push({
      mesh,
      start: origin.clone(),
      end: target.clone(),
      dir,
      dist,
      traveled: 0,
      speed: isSniper ? 96 : 44,
      isSniper,
    });

    // 狙击水枪发射瞬间绘制一道短暂消失的亮青色高压气雾轨迹
    if (isSniper) {
      const tMat = new THREE.MeshBasicMaterial({
        color: 0xa5f3fc,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      });
      const trail = new THREE.Mesh(this.trailGeo, tMat);
      trail.castShadow = false;
      trail.receiveShadow = false;
      trail.scale.set(1, dist, 1);
      trail.position.copy(origin).addScaledVector(dir, dist * 0.5);
      trail.quaternion.copy(this.tmpQuat);
      this.group.add(trail);
      this.trails.push({ mesh: trail, mat: tMat, life: 0.28, maxLife: 0.28 });
    }
  }

  public spawnWaterSplash(pos: THREE.Vector3, count = 12, power = 1.0): void {
    const capped = Math.min(18, Math.max(6, count));
    for (let i = 0; i < capped; i++) {
      if (this.droplets.length >= 96) {
        const old = this.droplets.shift()!;
        this.group.remove(old.mesh);
      }
      const mesh = new THREE.Mesh(this.splashDropGeo, this.splashDropMat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.position.copy(pos);
      const ang = Math.random() * Math.PI * 2;
      const spd = (1.6 + Math.random() * 3.8) * power;
      const vel = new THREE.Vector3(
        Math.cos(ang) * spd,
        (2.0 + Math.random() * 3.2) * power,
        Math.sin(ang) * spd
      );
      this.group.add(mesh);
      this.droplets.push({ mesh, vel, life: 0.42 + Math.random() * 0.22, maxLife: 0.62 });
    }
  }

  /** 发射带火焰与灰白尾烟的 3D 重型火箭弹 / 坦克炮弹，抵达落点自动触发范围爆炸特效并回调 */
  public spawnRocketBolt(
    origin: THREE.Vector3,
    target: THREE.Vector3,
    onImpact?: (pos: THREE.Vector3) => void,
    speed = 34,
    blastRadius = 9.5
  ): void {
    const dir = new THREE.Vector3().subVectors(target, origin);
    const dist = Math.max(0.4, dir.length());
    dir.divideScalar(dist);

    const g = new THREE.Group();
    const head = new THREE.Mesh(this.rocketHeadGeo, this.rocketHeadMat);
    head.position.y = 0.42;
    const body = new THREE.Mesh(this.rocketBodyGeo, this.rocketBodyMat);
    const flame = new THREE.Mesh(this.rocketFlameGeo, this.rocketFlameMat);
    flame.position.y = -0.44;
    flame.rotation.x = Math.PI;
    g.add(body, head, flame);
    if (blastRadius > 10.5) g.scale.setScalar(1.35);
    g.position.copy(origin);
    this.tmpQuat.setFromUnitVectors(this.tmpUp, dir);
    g.quaternion.copy(this.tmpQuat);
    this.group.add(g);

    this.rockets.push({
      group: g,
      start: origin.clone(),
      end: target.clone(),
      dir,
      dist,
      traveled: 0,
      speed,
      blastRadius,
      smokeTimer: 0,
      onImpact,
    });
  }

  private spawnSmokePuff(pos: THREE.Vector3, startScale: number, endScale: number, colorHex: number, maxLife: number, riseSpeed = 2.0): void {
    if (this.explosions.length >= 160) return;
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const m = new THREE.Mesh(this.smokeGeo, mat);
    m.position.copy(pos);
    m.scale.setScalar(startScale);
    this.group.add(m);
    this.explosions.push({ mesh: m, mat, life: maxLife, maxLife, startScale, endScale, riseSpeed });
  }

  private spawnBlastSphere(
    pos: THREE.Vector3,
    startScale: number,
    endScale: number,
    colorHex: number,
    maxLife: number,
    riseSpeed = 3.0,
    additive = false
  ): void {
    if (this.explosions.length >= 180) return;
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: additive ? 0.95 : 0.88,
      depthWrite: false,
      ...(additive ? { blending: THREE.AdditiveBlending } : {}),
    });
    const m = new THREE.Mesh(this.blastSphereGeo, mat);
    m.position.copy(pos);
    m.scale.setScalar(startScale);
    this.group.add(m);
    this.explosions.push({ mesh: m, mat, life: maxLife, maxLife, startScale, endScale, riseSpeed });
  }

  /** 电影级 6 层 3D 范围爆炸：动态闪光灯 + 炽白闪核 + 8 团翻滚火球 + 双层冲击波 + 12 团蘑菇云黑烟 + 42 颗火星 + 焦黑弹坑 */
  public spawnExplosion(pos: THREE.Vector3, radius = 9.5): void {
    // 1. 动态点光源爆闪照亮周围墙面与地面
    this.blastLight.position.set(pos.x, pos.y + 2.2, pos.z);
    this.blastLight.intensity = 32;
    this.blastLightTimer = 0.65;

    // 2. 刺眼炽白核心闪核（叠加发光）
    this.spawnBlastSphere(pos, 1.2, radius * 0.58, 0xfef9c3, 0.28, 1.8, true);
    this.spawnBlastSphere(pos, 1.0, radius * 0.72, 0xfb923c, 0.42, 2.4, true);

    // 3. 8 团翻滚炽烈火球集群（金/橙/红交织，向上翻腾）
    const fireColors = [0xfef08a, 0xfacc15, 0xf97316, 0xea580c, 0xdc2626];
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.random() * 0.45;
      const spread = 0.8 + Math.random() * 2.8;
      const off = new THREE.Vector3(
        pos.x + Math.cos(ang) * spread,
        pos.y + 0.6 + Math.random() * 2.2,
        pos.z + Math.sin(ang) * spread
      );
      this.spawnBlastSphere(
        off,
        0.9 + Math.random() * 0.5,
        3.4 + Math.random() * 3.4,
        fireColors[i % fireColors.length],
        0.55 + Math.random() * 0.35,
        4.0 + Math.random() * 3.2,
        i % 3 === 0
      );
    }

    // 4. 双层扩散冲击波环（贴地白黄高速波 + 倾斜橙红气浪环）
    const ringMat1 = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ring1 = new THREE.Mesh(this.shockRingGeo, ringMat1);
    ring1.rotation.x = -Math.PI / 2;
    ring1.position.set(pos.x, pos.y + 0.28, pos.z);
    ring1.scale.setScalar(1.2);
    this.group.add(ring1);
    this.explosions.push({
      mesh: ring1,
      mat: ringMat1,
      life: 0.52,
      maxLife: 0.52,
      startScale: 1.2,
      endScale: radius * 1.55,
      riseSpeed: 0,
      isRing: true,
    });
    const ringMat2 = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ring2 = new THREE.Mesh(this.shockRingGeo, ringMat2);
    ring2.rotation.set(-Math.PI * 0.36, Math.random() * Math.PI, 0.28);
    ring2.position.set(pos.x, pos.y + 1.0, pos.z);
    ring2.scale.setScalar(0.8);
    this.group.add(ring2);
    this.explosions.push({
      mesh: ring2,
      mat: ringMat2,
      life: 0.44,
      maxLife: 0.44,
      startScale: 0.8,
      endScale: radius * 1.12,
      riseSpeed: 1.6,
      isRing: true,
    });

    // 5. 12 团浓烈升腾蘑菇云黑烟（真实米级球体，隔半个校园清晰可见）
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2 + Math.random() * 0.35;
      const spread = 1.0 + Math.random() * 3.2;
      const off = new THREE.Vector3(
        pos.x + Math.cos(ang) * spread,
        pos.y + 1.2 + Math.random() * 2.8,
        pos.z + Math.sin(ang) * spread
      );
      this.spawnBlastSphere(
        off,
        1.1 + Math.random() * 0.5,
        3.8 + Math.random() * 2.2,
        i % 2 === 0 ? 0x111827 : 0x374151,
        1.85 + Math.random() * 0.65,
        5.0 + Math.random() * 4.2,
        false
      );
    }

    // 6. 42 颗高爆火星与碎屑
    for (let i = 0; i < 42; i++) {
      if (this.blastSparks.length >= 140) {
        const old = this.blastSparks.shift()!;
        this.group.remove(old.mesh);
      }
      const sm = new THREE.Mesh(this.sparkGeo, this.sparkMat);
      sm.position.set(pos.x, pos.y + 0.5, pos.z);
      const ang = Math.random() * Math.PI * 2;
      const spd = 9.0 + Math.random() * 13.0;
      const vel = new THREE.Vector3(Math.cos(ang) * spd, 6.0 + Math.random() * 12.0, Math.sin(ang) * spd);
      this.group.add(sm);
      this.blastSparks.push({ mesh: sm, vel, life: 0.65 + Math.random() * 0.45, maxLife: 1.1 });
    }

    // 7. 地面焦黑弹坑焦痕（最多保留 12 处，18s 后自然淡出）
    if (!this.scorchMat) {
      this.scorchMat = new THREE.MeshBasicMaterial({
        map: this.getScorchTexture(),
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
    }
    const smat = this.scorchMat.clone();
    const scorch = new THREE.Mesh(this.scorchGeo, smat);
    const groundY = this.sampleSurfaceY(pos.x, pos.z);
    scorch.position.set(pos.x, Math.abs(pos.y - groundY) < 1.2 ? groundY + 0.08 : pos.y + 0.08, pos.z);
    scorch.scale.setScalar(radius * 0.95);
    this.group.add(scorch);
    this.scorchMarks.push({ mesh: scorch, mat: smat, life: 18, maxLife: 18 });
    if (this.scorchMarks.length > 12) {
      const old = this.scorchMarks.shift()!;
      this.group.remove(old.mesh);
      old.mat.dispose();
    }
  }

  public update(dt: number): void {
    const safeDt = Math.min(dt, 0.06);
    for (const hs of this.healStations) {
      if (hs.cooldown > 0) hs.cooldown = Math.max(0, hs.cooldown - safeDt);
      const ready = hs.cooldown <= 0;
      hs.ringMat.color.setHex(ready ? 0x10b981 : 0x64748b);
      hs.ringMat.opacity = ready ? 0.58 + Math.sin(performance.now() * 0.004) * 0.2 : 0.28;
    }

    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.traveled += r.speed * safeDt;
      r.smokeTimer -= safeDt;
      if (r.traveled >= r.dist) {
        this.group.remove(r.group);
        this.rockets.splice(i, 1);
        this.spawnExplosion(r.end, r.blastRadius);
        r.onImpact?.(r.end);
      } else {
        r.group.position.copy(r.start).addScaledVector(r.dir, r.traveled);
        if (r.smokeTimer <= 0) {
          r.smokeTimer = 0.035;
          this.spawnSmokePuff(r.group.position, 0.55, 1.45, 0xd1d5db, 0.52, 0.8);
        }
      }
    }

    if (this.blastLightTimer > 0) {
      this.blastLightTimer = Math.max(0, this.blastLightTimer - safeDt);
      const k = this.blastLightTimer / 0.65;
      this.blastLight.intensity = 32 * k * k;
    } else if (this.blastLight.intensity !== 0) {
      this.blastLight.intensity = 0;
    }

    for (let i = this.scorchMarks.length - 1; i >= 0; i--) {
      const sc = this.scorchMarks[i];
      sc.life -= safeDt;
      if (sc.life <= 0) {
        this.group.remove(sc.mesh);
        sc.mat.dispose();
        this.scorchMarks.splice(i, 1);
      } else if (sc.life < 4) {
        sc.mat.opacity = 0.85 * (sc.life / 4);
      }
    }

    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i];
      ex.life -= safeDt;
      if (ex.life <= 0) {
        this.group.remove(ex.mesh);
        ex.mat.dispose();
        this.explosions.splice(i, 1);
      } else {
        const p = 1 - ex.life / ex.maxLife;
        const sc = THREE.MathUtils.lerp(ex.startScale, ex.endScale, 1 - Math.pow(1 - p, 2));
        ex.mesh.scale.setScalar(sc);
        ex.mesh.position.y += ex.riseSpeed * safeDt;
        ex.mat.opacity = (1 - p) * (ex.isRing ? 0.85 : 0.78);
      }
    }

    for (let i = this.blastSparks.length - 1; i >= 0; i--) {
      const sp = this.blastSparks[i];
      sp.life -= safeDt;
      if (sp.life <= 0) {
        this.group.remove(sp.mesh);
        this.blastSparks.splice(i, 1);
      } else {
        sp.vel.y -= 16.5 * safeDt;
        sp.mesh.position.addScaledVector(sp.vel, safeDt);
        sp.mesh.rotation.x += safeDt * 12;
        sp.mesh.rotation.y += safeDt * 14;
        sp.mesh.scale.setScalar(Math.max(0.2, sp.life / sp.maxLife));
      }
    }

    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.traveled += b.speed * safeDt;
      if (b.traveled >= b.dist) {
        this.spawnWaterSplash(b.end, b.isSniper ? 16 : 10, b.isSniper ? 1.25 : 0.9);
        this.group.remove(b.mesh);
        this.bolts.splice(i, 1);
      } else {
        b.mesh.position.copy(b.start).addScaledVector(b.dir, b.traveled);
      }
    }

    for (let i = this.trails.length - 1; i >= 0; i--) {
      const t = this.trails[i];
      t.life -= safeDt;
      if (t.life <= 0) {
        this.group.remove(t.mesh);
        t.mat.dispose();
        this.trails.splice(i, 1);
      } else {
        const k = t.life / t.maxLife;
        t.mat.opacity = 0.62 * k;
        t.mesh.scale.x = k;
        t.mesh.scale.z = k;
      }
    }

    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i];
      d.life -= safeDt;
      if (d.life <= 0) {
        this.group.remove(d.mesh);
        this.droplets.splice(i, 1);
      } else {
        d.vel.y -= 12.5 * safeDt;
        d.mesh.position.addScaledVector(d.vel, safeDt);
        const s = Math.max(0.25, d.life / d.maxLife);
        d.mesh.scale.setScalar(s);
      }
    }
  }
}
