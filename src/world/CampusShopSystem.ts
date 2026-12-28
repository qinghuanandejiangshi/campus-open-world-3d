import * as THREE from 'three';
import type { BoxColliderSpec } from './BoundedEnclaveStage';
import { createContactShadowMesh } from './VisualPolish';

/** 电气学院北侧靠近泓江西路的平坦路边空地坐标（北墙 Z=133.8，泓江西路南缘 Z≈122.4） */
export const CAMPUS_SHOP_POS = { x: -93.5, z: 126.2 };

interface SmokeCloud {
  group: THREE.Group;
  puffs: { mesh: THREE.Mesh; baseX: number; baseY: number; baseZ: number; phase: number; radius: number }[];
  mat: THREE.MeshBasicMaterial;
  center: THREE.Vector3;
  radius: number;
  life: number;
  maxLife: number;
}

/** 生成 512×128 蓝白风格「校园补给餐车 · 24H」发光顶牌贴图 */
function createShopSignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 512, 0);
  grad.addColorStop(0, '#0c4a6e');
  grad.addColorStop(0.5, '#0284c7');
  grad.addColorStop(1, '#0369a1');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(0, 0, 512, 10);
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(0, 118, 512, 10);

  ctx.fillStyle = '#fbbf24';
  ctx.beginPath();
  ctx.roundRect(18, 28, 76, 72, 12);
  ctx.fill();
  ctx.fillStyle = '#0c4a6e';
  ctx.font = '900 30px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('24H', 56, 65);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 44px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('校园补给餐车', 112, 54);

  ctx.fillStyle = '#e0f2fe';
  ctx.font = '600 19px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('补给 · 护甲 · 高级武器 · 重装坦克', 114, 94);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成 256×128 餐车蓝金条纹遮阳棚贴图 */
function createAwningTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const stripes = 8;
  const sw = 256 / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#0284c7' : '#f8fafc';
    ctx.fillRect(i * sw, 0, sw, 108);
  }
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(0, 108, 256, 20);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成 256×256 车内货架饮品彩条贴图 */
function createShelfGoodsTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(0, 0, 256, 256);

  const colors = ['#ef4444', '#f59e0b', '#10b981', '#0ea5e9', '#8b5cf6', '#f472b6', '#facc15', '#38bdf8'];
  for (let row = 0; row < 4; row++) {
    const yBase = row * 64;
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(0, yBase + 54, 256, 10);
    let x = 8;
    let idx = row * 3;
    while (x < 244) {
      const w = 18 + ((idx * 7) % 14);
      const h = 30 + ((idx * 11) % 18);
      ctx.fillStyle = colors[idx % colors.length];
      ctx.fillRect(x, yBase + 54 - h, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(x + 3, yBase + 54 - h + 6, w - 6, 6);
      x += w + 5;
      idx++;
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 3D 校园补给餐车「校园补给餐车 · 24H」（停驻电气学院北侧路边）+ 轻量战术烟雾弹系统
 * - rotation.y = Math.PI：售卖窗口与招牌正朝北 -Z 面向泓江西路
 * - 零额外实时阴影光源，内部装饰全部 castShadow = false
 */
export class CampusShopSystem {
  public readonly group = new THREE.Group();
  private readonly baseY: number;
  private readonly truckLen = 6.8;
  private readonly truckWid = 2.8;
  private readonly truckH = 3.15;

  private signFaceMat!: THREE.MeshStandardMaterial;
  private stripLightMat!: THREE.MeshStandardMaterial;
  private headLightMat!: THREE.MeshStandardMaterial;
  private matGlowMat!: THREE.MeshBasicMaterial;

  private smokeClouds: SmokeCloud[] = [];
  private smokeGeo = new THREE.SphereGeometry(1.0, 7, 6);
  private tmpAb = new THREE.Vector3();
  private tmpAp = new THREE.Vector3();
  private tmpClosest = new THREE.Vector3();

  constructor(sampleGroundY: (x: number, z: number) => number) {
    this.group.name = 'CampusSupplyTruck';
    this.baseY = sampleGroundY(CAMPUS_SHOP_POS.x, CAMPUS_SHOP_POS.z);
    this.buildFoodTruck();
  }

  private buildFoodTruck(): void {
    const truck = new THREE.Group();
    truck.name = 'UjsSupplyFoodTruck';
    // rotY = PI：局部 +Z 指向世界 -Z（正北面向泓江西路），局部 +X 指向世界 -X（西，车头朝东）
    truck.position.set(CAMPUS_SHOP_POS.x, this.baseY, CAMPUS_SHOP_POS.z);
    truck.rotation.y = Math.PI;

    const whiteBodyMat = new THREE.MeshStandardMaterial({ color: 0xedf2f7, roughness: 0.28, metalness: 0.24, envMapIntensity: 1.3 });
    const blueBodyMat = new THREE.MeshStandardMaterial({ color: 0x0369a1, roughness: 0.24, metalness: 0.30, envMapIntensity: 1.35 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.30, metalness: 0.45, envMapIntensity: 1.3 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.24, metalness: 0.85, envMapIntensity: 1.5 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1b222c, roughness: 0.56, metalness: 0.32 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x15181e, roughness: 0.92, metalness: 0.02 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xdce4ee, roughness: 0.22, metalness: 0.88, envMapIntensity: 1.55 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0f1f30,
      transparent: true,
      opacity: 0.86,
      roughness: 0.05,
      metalness: 0.72,
      envMapIntensity: 2.1,
    });
    const awningMat = new THREE.MeshStandardMaterial({
      map: createAwningTexture(),
      roughness: 0.78,
      side: THREE.DoubleSide,
    });
    const shelfGoodsMat = new THREE.MeshStandardMaterial({
      map: createShelfGoodsTexture(),
      roughness: 0.52,
    });
    this.signFaceMat = new THREE.MeshStandardMaterial({
      map: createShopSignTexture(),
      emissive: new THREE.Color(0x7dd3fc),
      emissiveIntensity: 0.42,
      roughness: 0.26,
    });
    this.stripLightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xfff3c4),
      emissiveIntensity: 1.0,
      roughness: 0.2,
    });
    this.headLightMat = new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: new THREE.Color(0xfef08a),
      emissiveIntensity: 0.4,
      roughness: 0.10,
    });

    // 底部柔和接触阴影
    truck.add(createContactShadowMesh(7.6, 3.6, 0.54));

    // 底盘大梁
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.24, 2.52), darkMat);
    chassis.position.set(0, 0.52, 0);
    truck.add(chassis);

    // 4 个圆润 Torus 轮胎 + 金属轮毂
    const tireGeo = new THREE.TorusGeometry(0.35, 0.125, 10, 22);
    const hubGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.26, 16);
    hubGeo.rotateX(Math.PI / 2);
    const capGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.29, 10);
    capGeo.rotateX(Math.PI / 2);
    for (const wx of [-2.05, 1.95]) {
      for (const wz of [-1.20, 1.20]) {
        const tire = new THREE.Mesh(tireGeo, tireMat);
        tire.position.set(wx, 0.47, wz);
        const rim = new THREE.Mesh(hubGeo, rimMat);
        rim.position.set(wx, 0.47, wz);
        const cap = new THREE.Mesh(capGeo, darkMat);
        cap.position.set(wx, 0.47, wz);
        truck.add(tire, rim, cap);
      }
    }

    // 车厢主体（圆角顶檐 + 不锈钢包边 + 局部 X ∈ [-3.2, +1.6]）
    const boxBack = new THREE.Mesh(new THREE.BoxGeometry(4.85, 2.48, 0.22), whiteBodyMat);
    boxBack.position.set(-0.82, 1.88, -1.24);
    boxBack.castShadow = true;
    boxBack.receiveShadow = true;
    const boxLeft = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.48, 2.68), whiteBodyMat);
    boxLeft.position.set(-3.14, 1.88, 0);
    boxLeft.castShadow = true;
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-1.42, 0);
    roofShape.lineTo(1.42, 0);
    roofShape.quadraticCurveTo(1.42, 0.24, 1.20, 0.28);
    roofShape.lineTo(-1.20, 0.28);
    roofShape.quadraticCurveTo(-1.42, 0.24, -1.42, 0);
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
      depth: 4.96,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.04,
      bevelSegments: 2,
    });
    roofGeo.rotateY(Math.PI / 2);
    roofGeo.translate(-3.30, 3.00, 0);
    const boxRoof = new THREE.Mesh(roofGeo, blueBodyMat);
    boxRoof.castShadow = true;
    const boxSkirt = new THREE.Mesh(new THREE.BoxGeometry(4.88, 0.96, 2.68), blueBodyMat);
    boxSkirt.position.set(-0.82, 1.12, 0);
    const goldStripe = new THREE.Mesh(new THREE.BoxGeometry(4.92, 0.11, 2.72), goldMat);
    goldStripe.position.set(-0.82, 1.56, 0);
    const cargoDiv = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.48, 2.68), whiteBodyMat);
    cargoDiv.position.set(1.52, 1.88, 0);
    truck.add(boxBack, boxLeft, boxRoof, boxSkirt, goldStripe, cargoDiv);

    // 朝北（局部 +Z）拉丝不锈钢出餐柜台、支撑杆与遮阳棚垂帘
    const counterTop = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.08, 0.66), steelMat);
    counterTop.position.set(-0.82, 1.62, 1.46);
    const awning = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.28), awningMat);
    awning.position.set(-0.82, 2.70, 1.84);
    awning.rotation.x = -Math.PI * 0.36;
    const awningValance = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.14, 0.04), goldMat);
    awningValance.position.set(-0.82, 2.42, 2.40);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.06, 0.14), this.stripLightMat);
    strip.position.set(-0.82, 2.94, 1.05);
    for (const px of [-2.82, 1.18]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.06, 6), steelMat);
      strut.position.set(px, 2.15, 1.58);
      truck.add(strut);
    }
    truck.add(counterTop, awning, awningValance, strip);

    // 车内饮品/商品展示货架 + 3D 金属隔板
    const goods = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.25, 0.35), [
      whiteBodyMat, whiteBodyMat, whiteBodyMat, whiteBodyMat, shelfGoodsMat, whiteBodyMat,
    ]);
    goods.position.set(-0.82, 2.15, -0.94);
    truck.add(goods);
    for (const sy of [1.72, 2.04, 2.36]) {
      const ledge = new THREE.Mesh(new THREE.BoxGeometry(3.86, 0.035, 0.42), steelMat);
      ledge.position.set(-0.82, sy, -0.91);
      truck.add(ledge);
    }

    // 车内圆润胶囊店员模型
    const clerk = new THREE.Group();
    clerk.position.set(-0.5, 0.88, 0.25);
    const cShirt = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.72 });
    const cSkin = new THREE.MeshStandardMaterial({ color: 0xecc8a4, roughness: 0.65 });
    const cBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.30, 6, 10), cShirt);
    cBody.scale.set(1.05, 1.0, 0.72);
    cBody.position.y = 0.88;
    const cHead = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 12), cSkin);
    cHead.position.y = 1.33;
    const cCap = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), goldMat);
    cCap.position.y = 1.38;
    const cBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 0.025, 12, 1, false, -1.0, 2.0), goldMat);
    cBrim.position.set(0, 1.39, 0.09);
    clerk.add(cBody, cHead, cCap, cBrim);
    truck.add(clerk);

    // 倒角流线前驾驶室（局部 +X 端）
    const cabProfile = new THREE.Shape();
    cabProfile.moveTo(1.56, 0.64);
    cabProfile.lineTo(3.26, 0.64);
    cabProfile.quadraticCurveTo(3.38, 0.85, 3.32, 1.56);
    cabProfile.lineTo(2.88, 2.66);
    cabProfile.quadraticCurveTo(2.74, 2.86, 2.48, 2.88);
    cabProfile.lineTo(1.56, 2.88);
    cabProfile.lineTo(1.56, 0.64);
    const cabGeo = new THREE.ExtrudeGeometry(cabProfile, {
      depth: 2.36,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 3,
      curveSegments: 10,
    });
    cabGeo.translate(0, 0, -1.18);
    const cabShell = new THREE.Mesh(cabGeo, blueBodyMat);
    cabShell.castShadow = true;
    cabShell.receiveShadow = true;

    const cabBand = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.12, 2.54), whiteBodyMat);
    cabBand.position.set(2.44, 1.58, 0);
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.90, 2.12), glassMat);
    windshield.position.set(3.04, 2.18, 0);
    windshield.rotation.z = 0.36;
    const sideWin = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.72, 2.54), glassMat);
    sideWin.position.set(2.26, 2.16, 0);
    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 1.38), darkMat);
    grille.position.set(3.36, 1.12, 0);
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 2.52), steelMat);
    bumper.position.set(3.34, 0.72, 0);
    const hlGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.08, 14).rotateZ(Math.PI / 2);
    const hlL = new THREE.Mesh(hlGeo, this.headLightMat);
    hlL.position.set(3.37, 1.10, -0.88);
    const hlR = new THREE.Mesh(hlGeo, this.headLightMat);
    hlR.position.set(3.37, 1.10, 0.88);
    for (const sz of [-1, 1]) {
      const mArm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.22), darkMat);
      mArm.position.set(2.90, 2.12, sz * 1.34);
      const mHead = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.30, 0.14), darkMat);
      mHead.position.set(2.90, 2.02, sz * 1.44);
      truck.add(mArm, mHead);
    }
    truck.add(cabShell, cabBand, windshield, sideWin, grille, bumper, hlL, hlR);

    // 车顶大型双面发光招牌「校园补给餐车 · 24H」
    const signBox = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.96, 0.22), [
      blueBodyMat,
      blueBodyMat,
      blueBodyMat,
      blueBodyMat,
      this.signFaceMat,
      this.signFaceMat,
    ]);
    signBox.position.set(-0.82, 3.74, 0.85);
    truck.add(signBox);

    // 售卖窗前地面蓝金感应迎宾垫
    const welcomeMat = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 1.45).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x0369a1, roughness: 0.9 })
    );
    welcomeMat.position.set(-0.82, 0.085, 2.38);
    this.matGlowMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const matBorder = new THREE.Mesh(new THREE.PlaneGeometry(4.15, 1.78).rotateX(-Math.PI / 2), this.matGlowMat);
    matBorder.position.set(-0.82, 0.08, 2.38);
    truck.add(welcomeMat, matBorder);

    this.group.add(truck);
  }

  public getBoxColliders(): BoxColliderSpec[] {
    return [
      {
        cx: CAMPUS_SHOP_POS.x,
        cy: this.baseY + this.truckH * 0.5,
        cz: CAMPUS_SHOP_POS.z,
        hx: this.truckLen * 0.5,
        hy: this.truckH * 0.5,
        hz: this.truckWid * 0.5,
        rotY: Math.PI,
      },
    ];
  }

  /** 判断玩家是否在补给餐车售卖窗口前附近，方便一键按 E 打开商店 */
  public isNearShopCounter(pos: THREE.Vector3): boolean {
    if (Math.abs(pos.y - this.baseY) > 2.6) return false;
    const d = Math.hypot(pos.x - CAMPUS_SHOP_POS.x, pos.z - (CAMPUS_SHOP_POS.z - 2.0));
    return d <= 6.8;
  }

  public setLightMode(mode: 'day' | 'sunset' | 'night'): void {
    this.signFaceMat.emissiveIntensity = mode === 'night' ? 1.55 : mode === 'sunset' ? 0.92 : 0.42;
    this.stripLightMat.emissiveIntensity = mode === 'night' ? 2.6 : mode === 'sunset' ? 1.6 : 1.0;
    this.headLightMat.emissiveIntensity = mode === 'night' ? 3.2 : mode === 'sunset' ? 1.6 : 0.4;
    this.matGlowMat.opacity = mode === 'night' ? 0.68 : mode === 'sunset' ? 0.52 : 0.40;
  }

  /** 投掷战术烟雾弹：生成半径 8m、持续 13s 的浓密翻滚烟墙，阻断公安特警射击视线 */
  public deploySmokeCloud(origin: THREE.Vector3): void {
    if (this.smokeClouds.length >= 3) {
      const oldest = this.smokeClouds.shift()!;
      this.group.remove(oldest.group);
      oldest.mat.dispose();
    }

    const cg = new THREE.Group();
    cg.position.copy(origin);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });

    const puffs: SmokeCloud['puffs'] = [];
    for (let i = 0; i < 18; i++) {
      const m = new THREE.Mesh(this.smokeGeo, mat);
      const ang = (i / 18) * Math.PI * 2 + Math.random() * 0.4;
      const dist = i < 4 ? Math.random() * 1.6 : 1.8 + Math.random() * 3.8;
      const baseX = Math.cos(ang) * dist;
      const baseZ = Math.sin(ang) * dist;
      const baseY = 1.2 + Math.random() * 2.8;
      const radius = 1.8 + Math.random() * 1.65;
      m.position.set(baseX, baseY, baseZ);
      m.scale.setScalar(0.35);
      m.castShadow = false;
      m.receiveShadow = false;
      cg.add(m);
      puffs.push({ mesh: m, baseX, baseY, baseZ, phase: Math.random() * Math.PI * 2, radius });
    }

    this.group.add(cg);
    this.smokeClouds.push({
      group: cg,
      puffs,
      mat,
      center: origin.clone().add(new THREE.Vector3(0, 1.8, 0)),
      radius: 8.0,
      life: 13.0,
      maxLife: 13.0,
    });
  }

  public update(dt: number): void {
    const safeDt = Math.min(dt, 0.05);
    for (let i = this.smokeClouds.length - 1; i >= 0; i--) {
      const c = this.smokeClouds[i];
      c.life -= safeDt;
      if (c.life <= 0) {
        this.group.remove(c.group);
        c.mat.dispose();
        this.smokeClouds.splice(i, 1);
        continue;
      }
      const elapsed = c.maxLife - c.life;
      const expand = THREE.MathUtils.clamp(elapsed / 0.85, 0.15, 1.0);
      const fade = c.life < 3.0 ? c.life / 3.0 : 1.0;
      c.mat.opacity = 0.72 * fade;
      c.group.rotation.y += safeDt * 0.12;
      for (const p of c.puffs) {
        const wobble = Math.sin(elapsed * 1.6 + p.phase) * 0.25;
        p.mesh.position.set(p.baseX * expand, p.baseY * (0.7 + 0.3 * expand) + wobble, p.baseZ * expand);
        p.mesh.scale.setScalar(p.radius * expand * (0.94 + Math.sin(elapsed * 2.0 + p.phase) * 0.08));
      }
    }
  }

  /** 判断线段 AB（如特警枪口到玩家）是否被任何有效烟雾云遮挡 */
  public isLineBlockedBySmoke(a: THREE.Vector3, b: THREE.Vector3): boolean {
    if (this.smokeClouds.length === 0) return false;
    this.tmpAb.subVectors(b, a);
    const lenSq = this.tmpAb.lengthSq();
    if (lenSq < 1e-4) return false;
    for (const c of this.smokeClouds) {
      if (c.life < 0.8) continue;
      this.tmpAp.subVectors(c.center, a);
      const t = THREE.MathUtils.clamp(this.tmpAp.dot(this.tmpAb) / lenSq, 0, 1);
      this.tmpClosest.copy(a).addScaledVector(this.tmpAb, t);
      if (this.tmpClosest.distanceToSquared(c.center) <= 7.5 * 7.5) {
        return true;
      }
    }
    return false;
  }
}
