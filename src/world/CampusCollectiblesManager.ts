import * as THREE from 'three';
import { countBits10 } from './CampusProfileStore';
import { ENABLE_CHRISTMAS_DECOR } from './CampusChristmasDecor';

export interface BadgeSpot {
  bit: number;
  label: string;
  x: number;
  /** 室内固定地坪高度（户外省略，自动贴合 sampleGroundY） */
  y?: number;
  z: number;
}

const BADGE_SPOTS: BadgeSpot[] = [
  { bit: 0, label: '图书馆北草坪', x: 0.0, z: -68.0 },
  { bit: 1, label: '图书馆 2F 西阅览区', x: -16.5, y: 6.05, z: -18.5 },
  { bit: 2, label: '东湖中桥东岸', x: 112.0, z: -12.0 },
  { bit: 3, label: '东湖百草花海深处', x: 228.0, z: -66.0 },
  { bit: 4, label: '药学院东花园', x: 146.0, z: -26.0 },
  { bit: 5, label: '艺术学院广场', x: -128.0, z: 44.0 },
  { bit: 6, label: '计算机学院北门', x: -104.0, z: 204.0 },
  { bit: 7, label: '东湖观景亭旁', x: 176.0, z: -34.0 },
  { bit: 8, label: '三山楼 1F 八卦大厅', x: 400.0, z: 206.0 },
  { bit: 9, label: '三山楼高处观景廊', x: 416.0, z: 206.0 },
];

const AIRDROP_SPOTS: { label: string; x: number; z: number }[] = [
  { label: '图书馆南大广场', x: 0.0, z: 46.0 },
  { label: '东湖百草花海', x: 214.0, z: -50.0 },
  { label: '三山楼南广场', x: 368.0, z: 212.0 },
  { label: '药学院广场', x: 142.0, z: 27.2 },
  { label: '图书馆北草坪', x: 0.0, z: -64.0 },
];

export interface AirdropHudInfo {
  active: boolean;
  label: string;
  x: number;
  z: number;
  remainingSec: number;
  claimed: boolean;
  nextInSec: number;
}

const AIRDROP_INTERVAL_MS = 3600_000;
const AIRDROP_DURATION_SEC = 300;
const GIFT_OPEN_DURATION = 1.28;

interface BadgeEntry {
  spot: BadgeSpot;
  holder: THREE.Group;
  /** 礼盒模式：可摇晃的礼盒主体组；常规模式：与 holder 相同 */
  boxBodyGroup: THREE.Group | null;
  /** 礼盒模式：带后缘铰链的可掀开盒盖 */
  lidPivot: THREE.Group | null;
  /** 探索金徽章核心（圣诞模式下藏于礼盒内，开箱时螺旋升空！） */
  core: THREE.Object3D;
  /** 地面/外圈光环 */
  ring: THREE.Mesh;
  /** <0 表示未开箱；>=0 表示正在播放靠近开箱动画的已用秒数 */
  openingT: number;
  /** 礼盒落地基准 Y */
  floorY: number;
}

interface ConfettiPiece {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  maxLife: number;
}

/**
 * 轻量探索与全服零开销定时空投系统：
 * 1) 10 枚隐藏探索金徽章（用 10-bit 整数 bitmask 持久化）
 *    - 圣诞期间（ENABLE_CHRISTMAS_DECOR = true）化身为精美 3D 圣诞礼物盒：靠近 5.2m 内盒盖轻掀微颤透金光，靠近 2.5m 自动弹盖开箱 + 礼花喷涌 + 金徽章升空领取！
 *    - 明日将 ENABLE_CHRISTMAS_DECOR 改回 false 即一键无缝恢复为日常校园金色徽章光环。
 * 2) 每 1 小时 UTC 整点窗口前 5 分钟触发 1 个「全服空投」（圣诞期间同步化身为巨型红金圣诞大礼盒空投！）
 */
export class CampusCollectiblesManager {
  public readonly group = new THREE.Group();
  private badgesMask = 0;
  private badgeMeshes: BadgeEntry[] = [];
  private elapsed = 0;

  // 空投
  private airdropGroup = new THREE.Group();
  private airdropCore!: THREE.Object3D;
  private airdropLidPivot: THREE.Group | null = null;
  private airdropBadgeCore: THREE.Object3D | null = null;
  private airdropBeam!: THREE.Mesh;
  private airdropOpeningT = -1;
  private airdropSlot = -1;
  private claimedSlot = -1;
  private lastAnnouncedSlot = -1;
  private activeAirdropSpot: { label: string; x: number; z: number } | null = null;
  private sanshanPos: { x: number; y: number; z: number; rotY: number } | null = null;

  // 圣诞礼盒开箱彩纸礼花对象池（零 GC 分配）
  private confettiPool: ConfettiPiece[] = [];
  private readonly christmasMode = ENABLE_CHRISTMAS_DECOR;

  constructor(private readonly sampleGroundY: (x: number, z: number) => number) {
    this.group.name = 'CampusCollectibles';

    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: new THREE.Color(0xf59e0b),
      emissiveIntensity: 0.72,
      roughness: 0.16,
      metalness: 0.88,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfde68a,
      transparent: true,
      opacity: this.christmasMode ? 0.56 : 0.82,
      depthWrite: false,
    });

    if (this.christmasMode) {
      this.initChristmasGiftAssets(goldMat, ringMat);
    } else {
      this.initClassicBadgeAssets(goldMat, ringMat);
    }
  }

  /** 常规校园模式：金色旋转菱形 + 光环 + 黄金空投箱 */
  private initClassicBadgeAssets(goldMat: THREE.MeshStandardMaterial, ringMat: THREE.MeshBasicMaterial): void {
    const ringGeo = new THREE.TorusGeometry(0.68, 0.055, 8, 22);
    const coreGeo = new THREE.OctahedronGeometry(0.32, 0);

    for (const spot of BADGE_SPOTS) {
      const holder = new THREE.Group();
      const floorY = spot.y !== undefined ? spot.y : this.sampleGroundY(spot.x, spot.z);
      holder.position.set(spot.x, floorY + 0.95, spot.z);
      const core = new THREE.Mesh(coreGeo, goldMat);
      const ring = new THREE.Mesh(ringGeo, ringMat);
      holder.add(core, ring);
      this.group.add(holder);
      this.badgeMeshes.push({
        spot,
        holder,
        boxBodyGroup: null,
        lidPivot: null,
        core,
        ring,
        openingT: -1,
        floorY,
      });
    }

    const crateGeo = new THREE.BoxGeometry(1.35, 1.35, 1.35);
    const crateMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: new THREE.Color(0xfbbf24),
      emissiveIntensity: 0.72,
      roughness: 0.24,
      metalness: 0.6,
    });
    this.airdropCore = new THREE.Mesh(crateGeo, crateMat);
    this.airdropCore.position.y = 1.1;
    const beamGeo = new THREE.CylinderGeometry(0.55, 1.25, 42, 16, 1, true);
    beamGeo.translate(0, 21, 0);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.airdropBeam = new THREE.Mesh(beamGeo, beamMat);
    this.airdropGroup.add(this.airdropCore, this.airdropBeam);
    this.airdropGroup.visible = false;
    this.group.add(this.airdropGroup);
  }

  /** 圣诞限定模式：精美 3D 可开盖圣诞礼物盒 + 藏于盒内的发光探索金徽章 + 礼花彩纸粒子池 */
  private initChristmasGiftAssets(goldMat: THREE.MeshStandardMaterial, ringMat: THREE.MeshBasicMaterial): void {
    // 共享 3 套圣诞高饱和丝绒礼盒材质（红 / 绿 / 蓝交替，带轻微自发光确保昼夜醒目）
    const palettes = [
      {
        body: new THREE.MeshStandardMaterial({ color: 0xb91c1c, emissive: new THREE.Color(0x450a0a), emissiveIntensity: 0.35, roughness: 0.36, metalness: 0.12 }),
        lid: new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: new THREE.Color(0x520b0b), emissiveIntensity: 0.38, roughness: 0.32, metalness: 0.14 }),
      },
      {
        body: new THREE.MeshStandardMaterial({ color: 0x15803d, emissive: new THREE.Color(0x052e16), emissiveIntensity: 0.32, roughness: 0.38, metalness: 0.12 }),
        lid: new THREE.MeshStandardMaterial({ color: 0x16a34a, emissive: new THREE.Color(0x064e3b), emissiveIntensity: 0.35, roughness: 0.34, metalness: 0.14 }),
      },
      {
        body: new THREE.MeshStandardMaterial({ color: 0x1d4ed8, emissive: new THREE.Color(0x172554), emissiveIntensity: 0.32, roughness: 0.36, metalness: 0.14 }),
        lid: new THREE.MeshStandardMaterial({ color: 0x2563eb, emissive: new THREE.Color(0x1e3a8a), emissiveIntensity: 0.35, roughness: 0.32, metalness: 0.16 }),
      },
    ];
    const ribbonMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: new THREE.Color(0xb45309),
      emissiveIntensity: 0.45,
      roughness: 0.22,
      metalness: 0.82,
    });
    const innerGlowMat = new THREE.MeshBasicMaterial({ color: 0xfff3b0 });

    // 共享几何体（10 个礼盒 + 1 个空投大礼盒全部复用，零冗余内存）
    const bodyGeo = new THREE.BoxGeometry(0.86, 0.66, 0.86);
    const ribV1Geo = new THREE.BoxGeometry(0.16, 0.675, 0.89);
    const ribV2Geo = new THREE.BoxGeometry(0.89, 0.675, 0.16);
    const innerGlowGeo = new THREE.BoxGeometry(0.76, 0.04, 0.76);
    const lidGeo = new THREE.BoxGeometry(0.94, 0.16, 0.94);
    const lidRib1Geo = new THREE.BoxGeometry(0.17, 0.178, 0.965);
    const lidRib2Geo = new THREE.BoxGeometry(0.965, 0.178, 0.17);
    const bowLoopGeo = new THREE.TorusGeometry(0.135, 0.036, 7, 14);
    const bowKnotGeo = new THREE.SphereGeometry(0.072, 8, 6);
    const bowTailGeo = new THREE.BoxGeometry(0.085, 0.018, 0.28);
    const badgeOctGeo = new THREE.OctahedronGeometry(0.26, 0);
    const badgeHaloGeo = new THREE.TorusGeometry(0.36, 0.034, 6, 16);
    const groundRingGeo = new THREE.TorusGeometry(0.74, 0.038, 6, 24);
    groundRingGeo.rotateX(Math.PI / 2);

    const buildGiftBox = (
      paletteIdx: number,
      scale: number
    ): {
      boxGroup: THREE.Group;
      lidPivot: THREE.Group;
      badgeCore: THREE.Group;
      groundRing: THREE.Mesh;
    } => {
      const pal = palettes[paletteIdx % palettes.length];
      const boxGroup = new THREE.Group();
      boxGroup.scale.setScalar(scale);

      // 盒身 + 十字金丝带 + 盒内暖金内衬光
      const body = new THREE.Mesh(bodyGeo, pal.body);
      body.position.y = 0.33;
      const rib1 = new THREE.Mesh(ribV1Geo, ribbonMat);
      rib1.position.y = 0.33;
      const rib2 = new THREE.Mesh(ribV2Geo, ribbonMat);
      rib2.position.y = 0.33;
      const innerGlow = new THREE.Mesh(innerGlowGeo, innerGlowMat);
      innerGlow.position.y = 0.635;
      boxGroup.add(body, rib1, rib2, innerGlow);

      // 独立后缘铰链盒盖（绕 X 轴负向旋转即向后优雅弹开！）
      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 0.64, -0.47);
      const lidOffZ = 0.47;
      const lid = new THREE.Mesh(lidGeo, pal.lid);
      lid.position.set(0, 0.08, lidOffZ);
      const lr1 = new THREE.Mesh(lidRib1Geo, ribbonMat);
      lr1.position.set(0, 0.08, lidOffZ);
      const lr2 = new THREE.Mesh(lidRib2Geo, ribbonMat);
      lr2.position.set(0, 0.08, lidOffZ);
      lidPivot.add(lid, lr1, lr2);

      // 盒盖顶部的立体 4 叶金色蝴蝶结 + 结扣 + 双飘带
      const bowKnot = new THREE.Mesh(bowKnotGeo, ribbonMat);
      bowKnot.position.set(0, 0.21, lidOffZ);
      lidPivot.add(bowKnot);
      const bowAngles = [Math.PI * 0.22, Math.PI * 0.78, Math.PI * 1.22, Math.PI * 1.78];
      for (const ang of bowAngles) {
        const loop = new THREE.Mesh(bowLoopGeo, ribbonMat);
        loop.position.set(Math.cos(ang) * 0.13, 0.24, lidOffZ + Math.sin(ang) * 0.13);
        loop.rotation.set(0.32, -ang, 0.25);
        lidPivot.add(loop);
      }
      for (const side of [-1, 1]) {
        const tail = new THREE.Mesh(bowTailGeo, ribbonMat);
        tail.position.set(side * 0.15, 0.175, lidOffZ + 0.18);
        tail.rotation.set(0.08, side * 0.42, 0);
        lidPivot.add(tail);
      }
      boxGroup.add(lidPivot);

      // 盒内隐藏的发光探索金徽章（平时收在盒内，靠近轻掀可见金光，打开时螺旋升空！）
      const badgeCore = new THREE.Group();
      badgeCore.position.set(0, 0.44 * scale, 0);
      badgeCore.scale.setScalar(0.68 * scale);
      const bOct = new THREE.Mesh(badgeOctGeo, goldMat);
      const bHalo = new THREE.Mesh(badgeHaloGeo, ringMat);
      badgeCore.add(bOct, bHalo);

      // 贴地柔和暖金光晕圈（保留极佳远距识别度）
      const groundRing = new THREE.Mesh(groundRingGeo, ringMat);
      groundRing.position.y = 0.05;
      groundRing.scale.setScalar(scale);

      return { boxGroup, lidPivot, badgeCore, groundRing };
    };

    for (let i = 0; i < BADGE_SPOTS.length; i++) {
      const spot = BADGE_SPOTS[i];
      const holder = new THREE.Group();
      const floorY = spot.y !== undefined ? spot.y : this.sampleGroundY(spot.x, spot.z);
      holder.position.set(spot.x, floorY, spot.z);
      // 给每个礼盒一个自然活泼的初始朝向
      const { boxGroup, lidPivot, badgeCore, groundRing } = buildGiftBox(i, 1.0);
      boxGroup.rotation.y = (i * 0.85) % (Math.PI * 2);
      holder.add(boxGroup, badgeCore, groundRing);
      this.group.add(holder);
      this.badgeMeshes.push({
        spot,
        holder,
        boxBodyGroup: boxGroup,
        lidPivot,
        core: badgeCore,
        ring: groundRing,
        openingT: -1,
        floorY,
      });
    }

    // 巨型圣诞空投大礼盒（1.62× 绯红鎏金礼盒 + 暖金红冲天星柱）
    const airGift = buildGiftBox(0, 1.62);
    this.airdropCore = airGift.boxGroup;
    this.airdropLidPivot = airGift.lidPivot;
    this.airdropBadgeCore = airGift.badgeCore;
    const beamGeo = new THREE.CylinderGeometry(0.58, 1.32, 42, 16, 1, true);
    beamGeo.translate(0, 21, 0);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.airdropBeam = new THREE.Mesh(beamGeo, beamMat);
    this.airdropGroup.add(this.airdropCore, airGift.badgeCore, airGift.groundRing, this.airdropBeam);
    this.airdropGroup.visible = false;
    this.group.add(this.airdropGroup);

    // 预分配 40 片圣诞礼花彩纸（红/金/绿/雪白，开箱瞬间喷涌，零运行时内存分配）
    const confGeo = new THREE.BoxGeometry(0.13, 0.025, 0.085);
    const confMats = [
      new THREE.MeshBasicMaterial({ color: 0xef4444 }),
      new THREE.MeshBasicMaterial({ color: 0xfacc15 }),
      new THREE.MeshBasicMaterial({ color: 0x22c55e }),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    ];
    for (let i = 0; i < 40; i++) {
      const m = new THREE.Mesh(confGeo, confMats[i % confMats.length]);
      m.visible = false;
      this.group.add(m);
      this.confettiPool.push({
        mesh: m,
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3(),
        life: 0,
        maxLife: 1.0,
      });
    }
  }

  private spawnConfettiBurst(originX: number, originY: number, originZ: number, count: number, spread = 1.0): void {
    let spawned = 0;
    for (const p of this.confettiPool) {
      if (spawned >= count) break;
      if (p.life > 0) continue;
      const ang = (spawned / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      const spd = (1.3 + Math.random() * 2.1) * spread;
      p.mesh.position.set(
        originX + (Math.random() - 0.5) * 0.35 * spread,
        originY + 0.65 * spread,
        originZ + (Math.random() - 0.5) * 0.35 * spread
      );
      p.mesh.rotation.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      p.mesh.scale.setScalar(0.9 + Math.random() * 0.55);
      p.mesh.visible = true;
      p.vel.set(Math.cos(ang) * spd, (3.8 + Math.random() * 3.0) * spread, Math.sin(ang) * spd);
      p.spin.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
      p.maxLife = 0.85 + Math.random() * 0.45;
      p.life = p.maxLife;
      spawned++;
    }
  }

  private updateConfetti(dt: number): void {
    for (const p of this.confettiPool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0;
        p.mesh.visible = false;
        continue;
      }
      p.vel.y -= 7.8 * dt;
      p.vel.x *= Math.exp(-1.2 * dt);
      p.vel.z *= Math.exp(-1.2 * dt);
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.spin.x * dt;
      p.mesh.rotation.y += p.spin.y * dt;
      p.mesh.rotation.z += p.spin.z * dt;
      const tNorm = p.life / p.maxLife;
      if (tNorm < 0.3) {
        p.mesh.scale.setScalar(Math.max(0.01, tNorm / 0.3));
      }
    }
  }

  /** 将三山楼相关 2 枚徽章精准贴合到三山楼 1F 八卦大厅柱旁与西翼 5F 观景廊 */
  public setSanshanTransform(t?: { x: number; y: number; z: number; rotY: number }): void {
    if (!t) return;
    this.sanshanPos = t;
    const cosS = Math.cos(t.rotY);
    const sinS = Math.sin(t.rotY);
    const l2w = (lx: number, ly: number, lz: number): [number, number, number] => [
      t.x + lx * cosS + lz * sinS,
      t.y + ly,
      t.z - lx * sinS + lz * cosS,
    ];
    // bit 8: 1F 中央八卦厅东侧（1F 地坪局部高度 0.72）
    const b8 = this.badgeMeshes.find((b) => b.spot.bit === 8);
    if (b8) {
      const [wx, wy, wz] = l2w(8.2, 0.72, 0.0);
      b8.spot.x = wx;
      b8.spot.y = wy;
      b8.spot.z = wz;
      b8.floorY = wy;
      b8.holder.position.set(wx, this.christmasMode ? wy : wy + 0.95, wz);
    }
    // bit 9: 5F 西翼观景廊尽头（5F 地坪局部高度 0.72 + 4*3.6 = 15.12）
    const b9 = this.badgeMeshes.find((b) => b.spot.bit === 9);
    if (b9) {
      const [wx, wy, wz] = l2w(-38.0, 0.72 + 4 * 3.6, 7.0);
      b9.spot.x = wx;
      b9.spot.y = wy;
      b9.spot.z = wz;
      b9.floorY = wy;
      b9.holder.position.set(wx, this.christmasMode ? wy : wy + 0.95, wz);
    }
  }

  public getBadgesMask(): number {
    return this.badgesMask;
  }

  public getCollectedCount(): number {
    return countBits10(this.badgesMask);
  }

  public setBadgesMask(mask: number): void {
    this.badgesMask = mask & 1023;
    for (const b of this.badgeMeshes) {
      const uncollected = (this.badgesMask & (1 << b.spot.bit)) === 0;
      if (uncollected) {
        // 重新恢复未领取礼盒初始闭合状态
        b.openingT = -1;
        b.holder.visible = true;
        b.holder.scale.setScalar(1);
        if (this.christmasMode && b.lidPivot && b.boxBodyGroup) {
          b.lidPivot.rotation.x = 0;
          b.boxBodyGroup.rotation.z = 0;
          b.boxBodyGroup.scale.setScalar(1);
          b.core.position.set(0, 0.44, 0);
          b.core.scale.setScalar(0.68);
        }
      } else if (b.openingT < 0) {
        // 已领取且不在开箱演出中：直接隐藏
        b.holder.visible = false;
      }
    }
  }

  public getAirdropHudInfo(): AirdropHudInfo {
    const now = Date.now();
    const slot = Math.floor(now / AIRDROP_INTERVAL_MS);
    const secInSlot = (now % AIRDROP_INTERVAL_MS) / 1000;
    const spot = AIRDROP_SPOTS[slot % AIRDROP_SPOTS.length];
    const active = secInSlot < AIRDROP_DURATION_SEC;
    return {
      active,
      label: spot.label,
      x: spot.x,
      z: spot.z,
      remainingSec: active ? Math.max(0, Math.ceil(AIRDROP_DURATION_SEC - secInSlot)) : 0,
      claimed: this.claimedSlot === slot,
      nextInSec: active ? 0 : Math.ceil(AIRDROP_INTERVAL_MS / 1000 - secInSlot),
    };
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    callbacks: {
      onBadgeCollected: (label: string, total: number, completedAll: boolean, newMask: number) => void;
      onAirdropSpawned: (label: string) => void;
      onAirdropClaimed: (label: string, cashGain: number) => void;
    }
  ): void {
    const safeDt = Math.min(dt, 0.08);
    this.elapsed += safeDt;

    if (this.christmasMode) {
      this.updateConfetti(safeDt);
    }

    // 1. 10 处隐藏探索徽章（圣诞礼盒靠近轻掀 + 走近自动弹盖开箱 / 常规模式旋转光环拾取）
    for (const b of this.badgeMeshes) {
      if (!b.holder.visible) continue;

      if (this.christmasMode && b.lidPivot && b.boxBodyGroup) {
        if (b.openingT >= 0) {
          // 正在播放靠近开箱演出（盒盖弹开 + 金徽章旋转跃升 + 淡出）
          b.openingT += safeDt;
          const t = b.openingT;
          // 盒盖 0~0.32s 急速弹性弹开至 -122° 并稳定在 -114°
          const openProg = Math.min(1, t / 0.32);
          const easeBack = 1 + 0.14 * Math.sin(openProg * Math.PI);
          b.lidPivot.rotation.x = -Math.min(2.22, openProg * 2.02 * easeBack);
          b.boxBodyGroup.rotation.z *= Math.exp(-10 * safeDt);
          // 内部探索金徽章螺旋腾空跃升至 +2.15m 闪耀旋转
          const riseProg = Math.min(1, t / 0.52);
          const riseEase = 1 - Math.pow(1 - riseProg, 3);
          b.core.position.y = 0.44 + riseEase * 1.72 + Math.sin(t * 7.0) * 0.04;
          b.core.rotation.y += safeDt * 7.2;
          b.core.scale.setScalar(0.68 + riseEase * 0.56);
          // 末尾 0.92~1.28s 柔和缩小收起
          if (t > 0.92) {
            const fade = Math.max(0.001, 1 - (t - 0.92) / (GIFT_OPEN_DURATION - 0.92));
            b.holder.scale.setScalar(fade);
          }
          if (t >= GIFT_OPEN_DURATION) {
            b.openingT = -1;
            b.holder.visible = false;
            b.holder.scale.setScalar(1);
          }
          continue;
        }

        // 未领取圣诞礼盒待机 & 靠近预览态
        const d = Math.hypot(playerPos.x - b.spot.x, playerPos.z - b.spot.z);
        const dy = Math.abs(playerPos.y - b.floorY);
        const pulse = 1 + Math.sin(this.elapsed * 2.8 + b.spot.bit) * 0.035;
        b.boxBodyGroup.scale.set(pulse, 1 + Math.sin(this.elapsed * 2.8 + b.spot.bit + 1.0) * 0.04, pulse);
        b.ring.scale.setScalar(0.95 + Math.sin(this.elapsed * 3.2 + b.spot.bit) * 0.10);
        b.core.rotation.y += safeDt * 2.1;

        if (d <= 5.4 && dy < 3.0) {
          // 玩家靠近：礼盒欢快左右轻晃、盒盖微掀缝隙透出金光！
          const prox = Math.max(0, Math.min(1, (5.4 - d) / 2.9));
          b.boxBodyGroup.rotation.z = Math.sin(this.elapsed * 11.0 + b.spot.bit) * 0.065 * prox;
          b.lidPivot.rotation.x = THREE.MathUtils.lerp(b.lidPivot.rotation.x, -0.34 * prox, Math.min(1, safeDt * 10));
          b.core.position.y = 0.44 + prox * 0.20;
        } else {
          b.boxBodyGroup.rotation.z *= Math.exp(-8 * safeDt);
          b.lidPivot.rotation.x = THREE.MathUtils.lerp(b.lidPivot.rotation.x, 0, Math.min(1, safeDt * 6));
          b.core.position.y = 0.44;
        }

        // 走近 2.5m 自动打开圣诞礼盒领取！
        if (d <= 2.5 && dy < 2.6) {
          this.badgesMask |= 1 << b.spot.bit;
          b.openingT = 0;
          this.spawnConfettiBurst(b.spot.x, b.floorY, b.spot.z, 22, 1.0);
          const total = this.getCollectedCount();
          callbacks.onBadgeCollected(b.spot.label, total, total >= 10, this.badgesMask);
        }
      } else {
        // 常规模式：金色徽章旋转与拾取
        b.core.rotation.y += safeDt * 1.9;
        b.core.rotation.x = Math.sin(this.elapsed * 2.2 + b.spot.bit) * 0.25;
        b.ring.rotation.y -= safeDt * 1.3;
        const d = Math.hypot(playerPos.x - b.spot.x, playerPos.z - b.spot.z);
        const dy = Math.abs(playerPos.y - b.floorY);
        if (d <= 2.4 && dy < 2.6) {
          this.badgesMask |= 1 << b.spot.bit;
          b.holder.visible = false;
          const total = this.getCollectedCount();
          callbacks.onBadgeCollected(b.spot.label, total, total >= 10, this.badgesMask);
        }
      }
    }

    // 2. 纯本地确定性每 1 小时 UTC 整点空投（前 5 分钟激活，0 服务器开销）
    const now = Date.now();
    const slot = Math.floor(now / AIRDROP_INTERVAL_MS);
    const secInSlot = (now % AIRDROP_INTERVAL_MS) / 1000;
    const isActive = secInSlot < AIRDROP_DURATION_SEC;

    if (this.christmasMode && this.airdropOpeningT >= 0 && this.airdropLidPivot && this.airdropBadgeCore) {
      // 播放巨型圣诞空投开箱动画
      this.airdropOpeningT += safeDt;
      const t = this.airdropOpeningT;
      const openProg = Math.min(1, t / 0.34);
      this.airdropLidPivot.rotation.x = -Math.min(2.2, openProg * 2.1);
      const riseEase = 1 - Math.pow(1 - Math.min(1, t / 0.55), 3);
      this.airdropBadgeCore.position.y = 0.72 + riseEase * 2.4;
      this.airdropBadgeCore.rotation.y += safeDt * 7.5;
      this.airdropBadgeCore.scale.setScalar(1.1 + riseEase * 0.75);
      (this.airdropBeam.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.28 * (1 - t / 0.9));
      if (t > 0.95) {
        const fade = Math.max(0.001, 1 - (t - 0.95) / 0.4);
        this.airdropGroup.scale.setScalar(fade);
      }
      if (t >= 1.35) {
        this.airdropOpeningT = -1;
        this.airdropGroup.visible = false;
        this.airdropGroup.scale.setScalar(1);
      }
    } else if (isActive && this.claimedSlot !== slot) {
      const spot = AIRDROP_SPOTS[slot % AIRDROP_SPOTS.length];
      if (this.airdropSlot !== slot) {
        this.airdropSlot = slot;
        this.activeAirdropSpot = spot;
        const ay = this.sampleGroundY(spot.x, spot.z);
        this.airdropGroup.position.set(spot.x, ay, spot.z);
        this.airdropGroup.scale.setScalar(1);
        if (this.airdropLidPivot) this.airdropLidPivot.rotation.x = 0;
        if (this.airdropBadgeCore) {
          this.airdropBadgeCore.position.set(0, 0.72, 0);
          this.airdropBadgeCore.scale.setScalar(1.1);
        }
      }
      this.airdropGroup.visible = true;
      if (this.christmasMode && this.airdropLidPivot) {
        this.airdropCore.rotation.y += safeDt * 0.85;
        const sPulse = 1.62 * (1 + Math.sin(this.elapsed * 3.0) * 0.035);
        this.airdropCore.scale.setScalar(sPulse);
        const dAir = Math.hypot(playerPos.x - spot.x, playerPos.z - spot.z);
        const proxAir = dAir <= 7.0 ? Math.min(1, (7.0 - dAir) / 3.4) : 0;
        this.airdropLidPivot.rotation.x = THREE.MathUtils.lerp(
          this.airdropLidPivot.rotation.x,
          -0.36 * proxAir,
          Math.min(1, safeDt * 8)
        );
      } else {
        this.airdropCore.rotation.y += safeDt * 1.4;
        this.airdropCore.position.y = 1.05 + Math.sin(this.elapsed * 3.0) * 0.22;
      }
      (this.airdropBeam.material as THREE.MeshBasicMaterial).opacity =
        0.18 + Math.sin(this.elapsed * 4.0) * 0.08;

      if (this.lastAnnouncedSlot !== slot) {
        this.lastAnnouncedSlot = slot;
        callbacks.onAirdropSpawned(spot.label);
      }

      const d = Math.hypot(playerPos.x - spot.x, playerPos.z - spot.z);
      if (d <= 3.6 && Math.abs(playerPos.y - this.airdropGroup.position.y) < 3.6) {
        this.claimedSlot = slot;
        const reward = 180 + Math.floor(Math.random() * 141); // ¥180~¥320
        if (this.christmasMode && this.airdropLidPivot) {
          this.airdropOpeningT = 0;
          this.spawnConfettiBurst(spot.x, this.airdropGroup.position.y, spot.z, 34, 1.45);
        } else {
          this.airdropGroup.visible = false;
        }
        callbacks.onAirdropClaimed(spot.label, reward);
      }
    } else {
      this.airdropGroup.visible = false;
    }
    void this.activeAirdropSpot;
    void this.sanshanPos;
  }
}
