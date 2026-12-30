import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ZoneConfig } from '../types/spatial';
import { createSharedGltfLoader, enhanceVehiclePbrMaterial, mergeStaticGroupByMaterial, withAssetVer, wrapAngle } from './VisualPolish';
import type { AlignedDistrictData } from './LibraryDistrictData';
import type { StudentCharacter } from '../player/StudentCharacter';
import type { CampusAudio } from './CampusAudio';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { WaterSplashSystem } from './WaterSplashSystem';
import type { TreeTrunkCollider } from './BoundedEnclaveStage';
import { NEAR_WATER_IDS, pointInPolygon } from './LibraryDistrictData';

export type VehicleKind = 'bike' | 'scooter' | 'sedan' | 'suv' | 'bus' | 'tank' | 'sleigh';
export type DeliveryBrand = 'meituan' | 'jd';

/** 绘制原创简约蓝金星芒校园圆标（避免使用真实高校官方校徽） */
function drawCampusCrest(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#1d4ed8';
  ctx.fill();
  ctx.lineWidth = r * 0.1;
  ctx.strokeStyle = '#f59e0b';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2);
  ctx.lineWidth = r * 0.03;
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.stroke();

  // 简约四角星芒 + 开放书本剪影
  ctx.fillStyle = '#fef3c7';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4 - Math.PI / 2;
    const rad = i % 2 === 0 ? r * 0.44 : r * 0.18;
    const x = cx + Math.cos(ang) * rad;
    const y = cy + Math.sin(ang) * rad - r * 0.04;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cx - r * 0.3, cy + r * 0.28, r * 0.6, r * 0.08);
  ctx.restore();
}

/** 加载原创简约蓝金校园圆标贴图 */
function loadOfficialUjsCrestTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  drawCampusCrest(ctx, 256, 256, 226);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 生成 1024×256 透明底校巴侧面标牌（原创校园徽标 + 「校园 1 路 · 环线校巴」） */
function createJsuBusSideBadgeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.clearRect(0, 0, 1024, 256);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.beginPath();
  ctx.roundRect(18, 22, 988, 212, 34);
  ctx.fill();
  ctx.strokeStyle = '#1d4ed8';
  ctx.lineWidth = 8;
  ctx.stroke();

  drawCampusCrest(ctx, 138, 128, 86);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1e3a8a';
  ctx.font = 'bold 76px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('校园 1 路 · 环线校巴', 258, 102);

  ctx.fillStyle = '#2563eb';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText('CAMPUS SHUTTLE BUS', 262, 174);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 生成外卖保温箱品牌侧面贴图（美团黄 / 京东秒送红） */
function createDeliveryBoxTexture(brand: DeliveryBrand): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  if (brand === 'meituan') {
    ctx.fillStyle = '#ffd100';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(0, 0, 256, 28);
    ctx.fillRect(0, 228, 256, 28);

    // 简洁袋鼠耳朵小图标
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.moveTo(100, 82);
    ctx.lineTo(112, 46);
    ctx.lineTo(126, 76);
    ctx.lineTo(130, 76);
    ctx.lineTo(144, 46);
    ctx.lineTo(156, 82);
    ctx.arc(128, 86, 22, -Math.PI, 0, true);
    ctx.fill();

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 50px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('美团外卖', 128, 152);

    ctx.font = 'bold 20px sans-serif';
    ctx.fillText('MEITUAN', 128, 198);
  } else {
    ctx.fillStyle = '#e11d2a';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 256, 26);
    ctx.fillRect(0, 230, 256, 26);

    // 京东白圆角 JD 徽标
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(78, 48, 100, 56, 14);
    ctx.fill();
    ctx.fillStyle = '#e11d2a';
    ctx.font = '900 38px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('JD', 128, 78);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 50px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('京东秒送', 128, 156);

    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = '#fee2e2';
    ctx.fillText('FAST DELIVERY', 128, 199);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 创建两点间对齐的圆柱肢体辅助函数 */
function makeLimbSegment(
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  radiusTop: number,
  radiusBottom: number,
  mat: THREE.Material
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(p2, p1);
  const len = Math.max(0.01, dir.length());
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, len, 8), mat);
  mesh.position.copy(p1).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

/** 构建精致 3D 坐姿外卖骑手模型（美团袋鼠耳头盔 / 京东红白头盔） */
function buildSeatedDeliveryRider(brand: DeliveryBrand): THREE.Group {
  const rider = new THREE.Group();
  rider.name = `DeliveryRider_${brand}`;

  const isMeituan = brand === 'meituan';
  const jacketHex = isMeituan ? 0xffd100 : 0xe11d2a;
  const accentHex = isMeituan ? 0x1e293b : 0xf8fafc;

  const jacketMat = new THREE.MeshStandardMaterial({ color: jacketHex, roughness: 0.72, metalness: 0.04 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.65, metalness: 0.06 });
  const reflectiveMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.22,
    metalness: 0.78,
    emissive: new THREE.Color(0x94a3b8),
    emissiveIntensity: 0.22,
  });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x2c3747, roughness: 0.86 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.76 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x161c24, roughness: 0.80 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe8bc90, roughness: 0.64 });
  const helmetMat = new THREE.MeshStandardMaterial({ color: jacketHex, roughness: 0.24, metalness: 0.16, envMapIntensity: 1.35 });
  const visorMat = new THREE.MeshStandardMaterial({ color: 0x0b1522, roughness: 0.06, metalness: 0.78, envMapIntensity: 2.0 });
  const earMat = new THREE.MeshStandardMaterial({ color: 0x151922, roughness: 0.52 });

  // 圆润骨盆与双腿（自然踩在脚踏板上，消除方块接缝）
  const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.14, 6, 10), pantsMat);
  pelvis.rotation.z = Math.PI / 2;
  pelvis.position.set(0, 0.83, -0.25);
  rider.add(pelvis);

  for (const side of [-1, 1]) {
    const hip = new THREE.Vector3(side * 0.115, 0.84, -0.22);
    const knee = new THREE.Vector3(side * 0.135, 0.68, 0.08);
    const ankle = new THREE.Vector3(side * 0.135, 0.37, 0.12);
    rider.add(
      makeLimbSegment(hip, knee, 0.070, 0.058, pantsMat),
      makeLimbSegment(knee, ankle, 0.056, 0.044, pantsMat)
    );
    const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.057, 8, 8), pantsMat);
    kneeCap.position.copy(knee);
    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.11, 5, 8), shoeMat);
    shoe.rotation.x = Math.PI / 2;
    shoe.position.set(side * 0.135, 0.355, 0.17);
    rider.add(kneeCap, shoe);
  }

  // 流线圆润冲锋衣躯干 + 拼色肩部 + 反光背条
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 1.12, -0.20);
  torsoGroup.rotation.x = 0.22;

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.175, 0.24, 8, 12), jacketMat);
  torso.scale.set(1.04, 1.0, 0.68);
  const shoulderCap = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.22, 6, 10), accentMat);
  shoulderCap.rotation.z = Math.PI / 2;
  shoulderCap.scale.set(0.95, 1.0, 0.88);
  shoulderCap.position.set(0, 0.17, 0);
  const backStripe = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.045, 0.02), reflectiveMat);
  backStripe.position.set(0, 0.02, -0.118);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.102, 0.075, 12), accentMat);
  collar.position.set(0, 0.25, 0.01);
  torsoGroup.add(torso, shoulderCap, backStripe, collar);
  rider.add(torsoGroup);

  // 双臂准确伸至车把两端 + 肘部圆球 + 骑行手套
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Vector3(side * 0.21, 1.29, -0.14);
    const elbow = new THREE.Vector3(side * 0.27, 1.12, 0.16);
    const hand = new THREE.Vector3(side * 0.265, 1.02, 0.44);
    rider.add(
      makeLimbSegment(shoulder, elbow, 0.052, 0.044, jacketMat),
      makeLimbSegment(elbow, hand, 0.044, 0.036, jacketMat)
    );
    const elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(0.044, 8, 8), jacketMat);
    elbowJoint.position.copy(elbow);
    const glove = new THREE.Mesh(new THREE.SphereGeometry(0.044, 8, 8), gloveMat);
    glove.position.copy(hand);
    rider.add(elbowJoint, glove);
  }

  // 头颈、圆润高光头盔与弧面护目镜
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.060, 0.09, 10), skinMat);
  neck.position.set(0, 1.38, -0.12);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.114, 14, 12), skinMat);
  head.position.set(0, 1.46, -0.10);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.144, 16, 14), helmetMat);
  helmet.position.set(0, 1.50, -0.11);
  helmet.scale.set(0.99, 0.96, 1.08);
  const visor = new THREE.Mesh(
    new THREE.SphereGeometry(0.146, 14, 10, -Math.PI * 0.36, Math.PI * 0.72, Math.PI * 0.36, Math.PI * 0.24),
    visorMat
  );
  visor.position.set(0, 1.495, -0.105);
  visor.rotation.y = Math.PI * 0.5;
  rider.add(neck, head, helmet, visor);

  if (isMeituan) {
    // 美团标志性圆润黑色立起袋鼠耳朵
    const earGeo = new THREE.ConeGeometry(0.040, 0.125, 10);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, earMat);
      ear.position.set(side * 0.088, 1.65, -0.09);
      ear.rotation.z = -side * 0.24;
      ear.rotation.x = 0.18;
      rider.add(ear);
    }
  } else {
    // 京东红白流线头盔拉花条与白色圆弧护耳饰片
    const topStripe = new THREE.Mesh(new THREE.TorusGeometry(0.142, 0.022, 8, 16, Math.PI * 0.85), accentMat);
    topStripe.rotation.set(0, Math.PI / 2, Math.PI * 0.08);
    topStripe.position.set(0, 1.50, -0.11);
    rider.add(topStripe);
    const padGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.03, 12);
    padGeo.rotateZ(Math.PI / 2);
    for (const side of [-1, 1]) {
      const pad = new THREE.Mesh(padGeo, accentMat);
      pad.position.set(side * 0.140, 1.47, -0.11);
      rider.add(pad);
    }
  }

  mergeStaticGroupByMaterial(rider, { namePrefix: `Rider_${brand}` });
  return rider;
}

/** 生成 5 辐合金轮毂 + 圆角 Torus 轮胎（电动踏板车共用，细腻不塑料） */
function createScooterWheel(
  tireMat: THREE.Material,
  rimMat: THREE.Material,
  discMat: THREE.Material
): THREE.Group {
  const w = new THREE.Group();
  const tire = new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.062, 10, 22), tireMat);
  tire.rotation.y = Math.PI / 2;
  const parts: THREE.BufferGeometry[] = [];
  const hub = new THREE.CylinderGeometry(0.045, 0.045, 0.11, 12);
  hub.rotateZ(Math.PI / 2);
  parts.push(hub);
  const outerRim = new THREE.TorusGeometry(0.135, 0.018, 6, 20);
  outerRim.rotateY(Math.PI / 2);
  parts.push(outerRim);
  for (let i = 0; i < 5; i++) {
    const sp = new THREE.BoxGeometry(0.024, 0.125, 0.028);
    const ang = (i / 5) * Math.PI * 2;
    sp.translate(0, 0.068, 0);
    sp.rotateX(ang);
    parts.push(sp);
  }
  const mergedRim = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  const rim = new THREE.Mesh(mergedRim ?? new THREE.CylinderGeometry(0.12, 0.12, 0.1, 12).rotateZ(Math.PI / 2), rimMat);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.012, 16).rotateZ(Math.PI / 2), discMat);
  disc.position.x = -0.055;
  w.add(tire, rim, disc);
  return w;
}

/** 构建精致流线型 3D 校园电动踏板车（倒角挤出车壳 + 圆角轮胎 5 辐轮毂 + 后视镜 + 透镜大灯 + 圆角外卖箱） */
function buildCampusScooterModel(
  bodyHex: number,
  deliveryBrand?: DeliveryBrand
): {
  scene: THREE.Group;
  frontFork: THREE.Group;
  frontWheel: THREE.Object3D;
  rearWheel: THREE.Object3D;
  headLightMat: THREE.MeshStandardMaterial;
  brakeLightMat: THREE.MeshStandardMaterial;
  aiRiderMesh: THREE.Group | null;
} {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyHex,
    roughness: 0.22,
    metalness: 0.28,
    envMapIntensity: 1.4,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1b222c, roughness: 0.56, metalness: 0.26 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x2a2320, roughness: 0.86, metalness: 0.02 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x161920, roughness: 0.92, metalness: 0.02 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xd8e1eb, roughness: 0.22, metalness: 0.86, envMapIntensity: 1.5 });
  const discMat = new THREE.MeshStandardMaterial({ color: 0x9aa5b4, roughness: 0.34, metalness: 0.78 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.16, metalness: 0.92, envMapIntensity: 1.7 });
  const boxMat = new THREE.MeshStandardMaterial({ color: 0xdfb128, roughness: 0.48, metalness: 0.06 });
  const headLightMat = new THREE.MeshStandardMaterial({
    name: 'Scooter_Head',
    color: 0xfffbeb,
    emissive: new THREE.Color(0xfff1c4),
    emissiveIntensity: 0.38,
    roughness: 0.08,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    name: 'Scooter_Tail',
    color: 0x8f1818,
    emissive: new THREE.Color(0xff2020),
    emissiveIntensity: 0.32,
    roughness: 0.12,
  });

  // 1. 流线型侧剖面挤出主车壳（圆弧收尾后壳 + 低趴踏板侧裙）
  const rearProfile = new THREE.Shape();
  rearProfile.moveTo(-0.84, 0.50);
  rearProfile.quadraticCurveTo(-0.88, 0.66, -0.68, 0.71);
  rearProfile.lineTo(-0.08, 0.67);
  rearProfile.quadraticCurveTo(0.05, 0.62, 0.06, 0.38);
  rearProfile.lineTo(0.02, 0.26);
  rearProfile.lineTo(-0.36, 0.28);
  rearProfile.quadraticCurveTo(-0.56, 0.48, -0.84, 0.50);
  const rearGeo = new THREE.ExtrudeGeometry(rearProfile, {
    depth: 0.34,
    bevelEnabled: true,
    bevelThickness: 0.048,
    bevelSize: 0.032,
    bevelSegments: 3,
    curveSegments: 10,
  });
  rearGeo.rotateY(-Math.PI / 2);
  rearGeo.translate(0.17, 0, 0);
  const rearBody = new THREE.Mesh(rearGeo, bodyMat);
  g.add(rearBody);

  // 2. 圆角防滑踏板 + 黑色底裙 + 后挡泥板 + 金属后货架扶手
  const deckGeo = new THREE.ExtrudeGeometry(
    (() => {
      const s = new THREE.Shape();
      s.moveTo(-0.21, -0.34);
      s.lineTo(0.21, -0.34);
      s.quadraticCurveTo(0.23, 0.0, 0.20, 0.40);
      s.lineTo(-0.20, 0.40);
      s.quadraticCurveTo(-0.23, 0.0, -0.21, -0.34);
      return s;
    })(),
    { depth: 0.07, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.015, bevelSegments: 2 }
  );
  deckGeo.rotateX(Math.PI / 2);
  const deck = new THREE.Mesh(deckGeo, darkMat);
  deck.position.set(0, 0.30, 0.04);

  const rearFender = new THREE.Mesh(
    new THREE.TorusGeometry(0.26, 0.04, 6, 14, Math.PI * 0.72),
    darkMat
  );
  rearFender.rotation.set(0, Math.PI / 2, Math.PI * 0.14);
  rearFender.position.set(0, 0.24, -0.58);

  const rackFrame = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.016, 6, 16, Math.PI), chromeMat);
  rackFrame.rotation.x = Math.PI / 2;
  rackFrame.rotation.z = Math.PI;
  rackFrame.position.set(0, 0.72, -0.68);

  // 阶梯圆润皮革座垫
  const seatShape = new THREE.Shape();
  seatShape.moveTo(-0.74, 0.71);
  seatShape.quadraticCurveTo(-0.76, 0.80, -0.64, 0.81);
  seatShape.lineTo(-0.18, 0.78);
  seatShape.quadraticCurveTo(-0.04, 0.76, -0.06, 0.68);
  seatShape.lineTo(-0.74, 0.71);
  const seatGeo = new THREE.ExtrudeGeometry(seatShape, {
    depth: 0.28,
    bevelEnabled: true,
    bevelThickness: 0.036,
    bevelSize: 0.022,
    bevelSegments: 2,
    curveSegments: 8,
  });
  seatGeo.rotateY(-Math.PI / 2);
  seatGeo.translate(0.14, 0, 0);
  const seat = new THREE.Mesh(seatGeo, seatMat);

  // 贯穿式圆角红色尾灯 + 牌照架
  const tailLight = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.18, 5, 8).rotateZ(Math.PI / 2), brakeLightMat);
  tailLight.position.set(0, 0.61, -0.84);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.015), chromeMat);
  plate.position.set(0, 0.45, -0.86);
  plate.rotation.x = 0.25;
  g.add(deck, rearFender, rackFrame, seat, tailLight, plate);

  // 圆润外卖保温尾箱（保留美团 / 京东贴图）
  let tailBox: THREE.Mesh;
  if (deliveryBrand) {
    const brandTex = createDeliveryBoxTexture(deliveryBrand);
    const sideMat = new THREE.MeshStandardMaterial({ map: brandTex, roughness: 0.46, metalness: 0.04 });
    const capMat = new THREE.MeshStandardMaterial({
      color: deliveryBrand === 'meituan' ? 0xf2c200 : 0xd61c28,
      roughness: 0.42,
    });
    tailBox = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.39, 0.41), [
      sideMat, sideMat, capMat, capMat, sideMat, sideMat,
    ]);
    tailBox.position.set(0, 0.91, -0.84);
    const lidRim = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.05, 0.43), capMat);
    lidRim.position.set(0, 1.09, -0.84);
    g.add(lidRim);
  } else {
    tailBox = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.32, 0.36), boxMat);
    tailBox.position.set(0, 0.89, -0.84);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.045, 0.38), darkMat);
    lid.position.set(0, 1.05, -0.84);
    g.add(lid);
  }
  g.add(tailBox);

  let aiRiderMesh: THREE.Group | null = null;
  if (deliveryBrand) {
    aiRiderMesh = buildSeatedDeliveryRider(deliveryBrand);
    g.add(aiRiderMesh);
  }

  // 后轮（圆角 Torus + 5 辐金属轮毂 + 刹车盘）
  const rearWheel = createScooterWheel(tireMat, rimMat, discMat);
  rearWheel.position.set(0, 0.245, -0.58);
  g.add(rearWheel);

  // 前叉与可转向流线前脸、弧形挡泥板、透镜大灯、后视镜、风挡
  const frontFork = new THREE.Group();
  frontFork.position.set(0, 0.245, 0.54);

  const frontWheel = createScooterWheel(tireMat, rimMat, discMat);

  // 前弧形挡泥板 + 双管金属减震叉
  const frontFender = new THREE.Mesh(
    new THREE.TorusGeometry(0.262, 0.036, 6, 14, Math.PI * 0.68),
    bodyMat
  );
  frontFender.rotation.set(0, Math.PI / 2, Math.PI * 0.18);
  for (const sx of [-0.095, 0.095]) {
    const forkTube = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.44, 8), chromeMat);
    forkTube.position.set(sx, 0.20, -0.05);
    forkTube.rotation.x = -0.22;
    frontFork.add(forkTube);
  }

  // 流线倒角前导流罩（斜向前脸，告别直板方砖）
  const fairShape = new THREE.Shape();
  fairShape.moveTo(-0.14, 0.24);
  fairShape.lineTo(0.08, 0.28);
  fairShape.quadraticCurveTo(0.18, 0.52, 0.08, 0.74);
  fairShape.lineTo(-0.10, 0.78);
  fairShape.quadraticCurveTo(-0.18, 0.55, -0.14, 0.24);
  const fairGeo = new THREE.ExtrudeGeometry(fairShape, {
    depth: 0.30,
    bevelEnabled: true,
    bevelThickness: 0.052,
    bevelSize: 0.028,
    bevelSegments: 3,
    curveSegments: 10,
  });
  fairGeo.rotateY(-Math.PI / 2);
  fairGeo.translate(0.15, 0, 0);
  const fairing = new THREE.Mesh(fairGeo, bodyMat);

  // 透明弧面风挡
  const shield = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.24, 0.28, 12, 1, true, -0.78, 1.56),
    new THREE.MeshStandardMaterial({
      color: 0xcbe8fb,
      transparent: true,
      opacity: 0.42,
      roughness: 0.06,
      metalness: 0.25,
      side: THREE.DoubleSide,
    })
  );
  shield.position.set(0, 0.90, -0.12);
  shield.rotation.x = -0.24;

  // 车把、防滑把套与左右金属杆后视镜
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.62, 10).rotateZ(Math.PI / 2), darkMat);
  bar.position.set(0, 0.78, -0.07);
  for (const sx of [-1, 1]) {
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.12, 8).rotateZ(Math.PI / 2), tireMat);
    grip.position.set(sx * 0.27, 0.78, -0.07);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.20, 6), chromeMat);
    stem.position.set(sx * 0.24, 0.89, -0.05);
    stem.rotation.z = -sx * 0.36;
    const mirror = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.05, 4, 8).rotateZ(Math.PI / 2), darkMat);
    mirror.scale.set(1.0, 0.85, 0.42);
    mirror.position.set(sx * 0.29, 0.98, -0.05);
    frontFork.add(grip, stem, mirror);
  }

  // 分体式圆形镀铬透镜 LED 大灯
  const hlBezel = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.014, 8, 18), chromeMat);
  hlBezel.position.set(0, 0.56, 0.175);
  const headLight = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.04, 16).rotateX(Math.PI / 2), headLightMat);
  headLight.position.set(0, 0.56, 0.165);

  // 仪表盘小屏
  const dash = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.075, 0.03), new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.15, emissive: new THREE.Color(0x0ea5e9), emissiveIntensity: 0.25 }));
  dash.position.set(0, 0.81, -0.02);
  dash.rotation.x = -0.65;

  frontFork.add(frontWheel, frontFender, fairing, shield, bar, hlBezel, headLight, dash);
  g.add(frontFork);

  // 仅主体车壳、前导流罩与外卖箱投射阴影，维持极低阴影开销
  rearBody.castShadow = true;
  tailBox.castShadow = true;
  fairing.castShadow = true;
  if (aiRiderMesh) {
    aiRiderMesh.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        m.receiveShadow = true;
        if (m.geometry instanceof THREE.CapsuleGeometry) {
          m.castShadow = true;
        }
      }
    });
  }
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.receiveShadow = true;
    }
  });
  // 合批静态车壳与前叉子网格（将每辆小电驴 DrawCall 从 ~34 降至 ~6，10 辆车立省 ~280 次 DrawCall！）
  const excludeSet = new Set<THREE.Object3D>([frontFork, rearWheel]);
  if (aiRiderMesh) excludeSet.add(aiRiderMesh);
  mergeStaticGroupByMaterial(g, { exclude: excludeSet, namePrefix: 'ScooterBody' });
  mergeStaticGroupByMaterial(frontFork, { exclude: new Set([frontWheel]), namePrefix: 'ScooterFork' });
  return { scene: g, frontFork, frontWheel, rearWheel, headLightMat, brakeLightMat, aiRiderMesh };
}

interface RoadWaypoint {
  x: number;
  z: number;
  stopSec?: number;
}

export interface HornEvent {
  x: number;
  z: number;
  radius: number;
  kind: VehicleKind;
}

export interface VehicleSnapshot {
  id: string;
  kind: VehicleKind;
  label: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  speed: number;
  radius: number;
  halfWidth: number;
  halfLength: number;
  isPlayerDriven: boolean;
  isFlooded: boolean;
}

export interface DrivableVehicle {
  id: string;
  kind: VehicleKind;
  label: string;
  root: THREE.Group;
  model: THREE.Object3D;
  spawnPos: THREE.Vector3;
  spawnYaw: number;
  pos: THREE.Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  steerAngle: number;
  maxSpeed: number;
  maxReverse: number;
  accel: number;
  turnRate: number;
  halfWidth: number;
  halfLength: number;
  enterRadius: number;
  colliderRadius: number;
  cameraPreset: 'bike' | 'car' | 'bus' | 'tank';
  // 分体式共享单车活动组件
  frontFork?: THREE.Object3D | null;
  frontWheel?: THREE.Object3D | null;
  rearWheel?: THREE.Object3D | null;
  crankGroup?: THREE.Object3D | null;
  // 主战坦克炮塔、后坐力与专属购买标识
  turretNode?: THREE.Object3D | null;
  turretYaw?: number;
  cannonRecoil?: number;
  // 圣诞限定驯鹿雪橇车奔跑律动节点
  reindeerTeamNode?: THREE.Object3D | null;
  reindeerRunPhase?: number;
  isReindeerSleigh?: boolean;
  isPurchased?: boolean;
  isGoldSupercar?: boolean;
  wheelAngle: number;
  // 真实车灯、刹车灯、悬挂点头与警灯
  headLightMat?: THREE.MeshStandardMaterial | null;
  brakeLightMat?: THREE.MeshStandardMaterial | null;
  prevSpeed: number;
  accelPitch: number;
  isPatrol?: boolean;
  sirenBarLeft?: THREE.MeshStandardMaterial | null;
  sirenBarRight?: THREE.MeshStandardMaterial | null;
  // 水物理与状态
  isFlooded: boolean;
  splashTimer: number;
  // AI 巡航状态（仅公交）
  route?: RoadWaypoint[];
  targetIdx: number;
  stopTimer: number;
  isPlayerDriven: boolean;
  parkedByPlayerTimer: number;
  hornCooldown: number;
  yieldCooldown: number;
  aiHornCooldown: number;
  isBraking: boolean;
  pedalPhase: number;
  deliveryBrand?: DeliveryBrand;
  aiRiderMesh?: THREE.Object3D | null;
  aiCruiseSpeed?: number;
  stuckTimer: number;
  overrideGoTimer: number;
  tieBreakOffset: number;
  avoidLateral: number;
  isDestroyed: boolean;
  respawnTimer: number;
  wreckSmokeTimer: number;
  savedMats?: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  // 真实质量与被撞飞抛物线翻滚物理
  mass: number;
  knockVel: THREE.Vector3;
  knockAngVel: THREE.Vector3;
  knockTimer: number;
  knockCooldown: number;
}

/**
 * 青春校园 GTA 级全自由度载具系统（15 辆）：
 * - 分体式共享单车（真实转动前后轮、转向联动前叉车把车篮、旋转牙盘脚踏 + 双骨骼 IK 骑行姿态！）
 * - 全面解除湖岸与图书馆整块禁行：
 *   * 涉水产生阻力与水花飞溅，深水熄火沉湖后可弃车游泳，按 R 键召回岸边！
 *   * 采用 Rapier 真实射线探测表面与障碍，允许骑车/驾车顺缓坡或大台阶直入图书馆 1F/2F！
 */
export class CampusVehicleManager {
  public readonly group = new THREE.Group();
  public vehicles: DrivableVehicle[] = [];
  public activeVehicle: DrivableVehicle | null = null;
  private keys = new Set<string>();
  private hornEvents: HornEvent[] = [];
  private district!: AlignedDistrictData;
  private bounds!: ZoneConfig['bounds'];
  private audio!: CampusAudio;
  private physics!: PhysicsWorld;
  private splash!: WaterSplashSystem;
  private lakePolys: [number, number][][] = [];
  private treeTrunks: TreeTrunkCollider[] = [];
  private skidMarks: THREE.Mesh[] = [];
  private skidGeo = new THREE.PlaneGeometry(0.24, 0.72);
  private skidMat = new THREE.MeshBasicMaterial({
    color: 0x15171a,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  private smokePuffs: { mesh: THREE.Mesh; life: number; vy: number }[] = [];
  private smokeGeo = new THREE.SphereGeometry(0.22, 6, 5);
  private smokeMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.35 });
  private nitroMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 });
  private wreckCharMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.95, metalness: 0.18 });
  private skidCooldown = 0;
  private nitroTimer = 0;
  private nitroEmitCooldown = 0;
  private virtualThrottle = 0;
  private virtualSteer = 0;
  private virtualHandbrake = false;
  private virtualBoost = false;
  private headSpot: THREE.SpotLight;
  private headSpotTarget = new THREE.Object3D();
  private lightLevel: 'day' | 'sunset' | 'night' = 'day';
  private cullDistSq = 165 * 165;
  private shadowDistSq = 48 * 48;
  private qualityTier: 'low' | 'medium' | 'high' | 'ultra' = 'medium';
  private aiFrameSeq = 0;
  private vehShadowState = new WeakMap<DrivableVehicle, boolean>();

  public setUltraLight(on: boolean): void {
    const dist = on ? 55 : this.qualityTier === 'low' ? 85 : this.qualityTier === 'ultra' ? 260 : this.qualityTier === 'high' ? 220 : 165;
    this.cullDistSq = dist * dist;
  }

  public setQualityLevel(level: 'low' | 'medium' | 'high' | 'ultra', isMobile = false): void {
    this.qualityTier = level;
    // 手机端收紧远距载具活跃半径以降低 CPU 轮子/物理与 GPU 绘制开销
    const dist = isMobile
      ? (level === 'low' ? 65 : level === 'ultra' ? 210 : level === 'high' ? 170 : 120)
      : (level === 'low' ? 85 : level === 'ultra' ? 260 : level === 'high' ? 220 : 165);
    this.cullDistSq = dist * dist;
    const sDist = level === 'low' ? 0 : isMobile ? (level === 'ultra' ? 54 : 40) : (level === 'ultra' ? 76 : level === 'high' ? 62 : 48);
    this.shadowDistSq = sDist * sDist;
    this.contactShadowMat.opacity = level === 'low' ? 0.84 : 0.60;
    this.vehShadowState = new WeakMap();
    const enableShadow = level !== 'low';
    for (const v of this.vehicles) {
      const want = enableShadow && (level === 'ultra' || v.kind !== 'bus');
      this.vehShadowState.set(v, want);
      v.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          (o as THREE.Mesh).castShadow = want;
        }
      });
    }
  }
  private wantedLevel = 0;
  private chaseTarget: THREE.Vector3 | null = null;
  private patrolCar: DrivableVehicle | null = null;
  private patrolDispatchNodes: RoadWaypoint[] = [];
  private patrolFlashTimer = 0;
  private patrolSirenCooldown = 0;
  private patrolRedispCooldown = 0;
  private patrolStuckTimer = 0;
  private patrolAvoidTimer = 0;
  private patrolSteerBias = 1;
  private contactShadowMat: THREE.MeshBasicMaterial;
  public onWallCrash: ((strength: number) => void) | null = null;
  public onAiDriverEvent: ((msg: string) => void) | null = null;
  public onPlayerDamaged: ((amount: number, reason: string) => void) | null = null;
  public onPlayerHorn: ((kind: VehicleKind, pos: THREE.Vector3) => void) | null = null;

  private tmpRayOrigin = new THREE.Vector3();
  private tmpRayDir = new THREE.Vector3();
  private tankTplPromise: Promise<{ scene: THREE.Object3D; minY: number }> | null = null;
  private sleighTplPromise: Promise<{ scene: THREE.Object3D; minY: number }> | null = null;
  private cachedSedanTpl: { scene: THREE.Object3D; minY: number } | null = null;
  private cachedSedanGlassMat: THREE.MeshStandardMaterial | null = null;
  private cachedSedanTireMat: THREE.MeshStandardMaterial | null = null;
  private cachedSedanTrimMat: THREE.MeshStandardMaterial | null = null;
  private cachedSedanAlloyMat: THREE.MeshStandardMaterial | null = null;

  public hasPurchasedSupercar(): boolean {
    return this.vehicles.some((v) => v.isGoldSupercar && v.isPurchased);
  }

  public async spawnOrRecallPurchasedSupercar(
    x: number,
    z: number,
    yaw: number
  ): Promise<{ vehicle: DrivableVehicle; recalled: boolean }> {
    const existing = this.vehicles.find((v) => v.isGoldSupercar && v.isPurchased);
    const rawY = this.district.sampleDriveSurfaceHeight(x, z);
    const sup = this.sampleFourPointSupport(x, z, yaw, 2.34, 0.96, rawY + 0.06, false);
    if (existing) {
      existing.pos.set(x, sup.y, z);
      existing.spawnPos.set(x, sup.y, z);
      existing.yaw = yaw;
      existing.spawnYaw = yaw;
      existing.pitch = sup.pitch;
      existing.roll = sup.roll;
      existing.speed = 0;
      existing.isFlooded = false;
      existing.isDestroyed = false;
      existing.root.rotation.order = 'YXZ';
      existing.root.position.copy(existing.pos);
      existing.root.rotation.set(existing.pitch, yaw, existing.roll);
      return { vehicle: existing, recalled: true };
    }
    if (!this.cachedSedanTpl) {
      throw new Error('Sedan template not ready');
    }
    const cloned = this.cachedSedanTpl.scene.clone(true);
    cloned.position.y = -this.cachedSedanTpl.minY - 0.012;
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xf5b726,
      roughness: 0.16,
      metalness: 0.78,
      envMapIntensity: 1.85,
    });
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      roughness: 0.32,
      metalness: 0.65,
    });
    cloned.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      const mn = (mesh.name || '').toLowerCase();
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (/glass|window|windshield|windscreen|light|lamp/.test(mn) && this.cachedSedanGlassMat) {
        mesh.material = this.cachedSedanGlassMat;
      } else if (/tire|tyre|rubber|wheel/.test(mn) && this.cachedSedanTireMat) {
        mesh.material = this.cachedSedanTireMat;
      } else if (/rim|alloy|hub/.test(mn) && this.cachedSedanAlloyMat) {
        mesh.material = this.cachedSedanAlloyMat;
      } else if (/grille|trim|vent|exhaust|plate|interior|mirror/.test(mn) && this.cachedSedanTrimMat) {
        mesh.material = this.cachedSedanTrimMat;
      } else {
        mesh.material = goldMat;
      }
    });

    const root = new THREE.Group();
    root.name = 'PurchasedGoldSupercar';
    root.add(cloned);

    // 空气动力学鹅颈式碳纤维 GT 大尾翼 + 折角端板 + 尾部扩散器导流鳍 + 车底冰蓝流光氛围灯
    const wingShape = new THREE.Shape();
    wingShape.moveTo(-0.18, 0.01);
    wingShape.quadraticCurveTo(-0.04, 0.055, 0.16, 0.005);
    wingShape.quadraticCurveTo(0.0, 0.018, -0.18, 0.01);
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
      depth: 1.78,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.008,
      bevelSegments: 2,
    });
    wingGeo.rotateY(Math.PI * 0.5);
    wingGeo.translate(-0.89, 1.13, -2.02);
    const wingBlade = new THREE.Mesh(wingGeo, wingMat);
    const endplateGeo = new THREE.BoxGeometry(0.025, 0.24, 0.42);
    const endplateL = new THREE.Mesh(endplateGeo, wingMat);
    endplateL.position.set(-0.90, 1.13, -2.02);
    endplateL.rotation.z = -0.08;
    const endplateR = endplateL.clone();
    endplateR.position.x = 0.90;
    endplateR.rotation.z = 0.08;
    const strutGeo = new THREE.BoxGeometry(0.042, 0.28, 0.14);
    const wingStrutL = new THREE.Mesh(strutGeo, wingMat);
    wingStrutL.position.set(-0.48, 1.00, -1.97);
    wingStrutL.rotation.x = -0.22;
    const wingStrutR = wingStrutL.clone();
    wingStrutR.position.x = 0.48;
    // 后部四片碳纤扩散器导流鳍
    for (const dx of [-0.52, -0.18, 0.18, 0.52]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.15, 0.28), wingMat);
      fin.position.set(dx, 0.28, -2.26);
      root.add(fin);
    }
    const neonMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.58 });
    const neonL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.028, 2.75), neonMat);
    neonL.position.set(-0.92, 0.14, 0);
    const neonR = neonL.clone();
    neonR.position.x = 0.92;
    root.add(wingBlade, endplateL, endplateR, wingStrutL, wingStrutR, neonL, neonR);

    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 5.2), this.contactShadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.020;
    shadowPlane.renderOrder = 1;
    shadowPlane.userData = { isContactShadow: true, baseOpacity: 0.65 };
    root.add(shadowPlane);

    const pos = new THREE.Vector3(x, sup.y, z);
    root.rotation.order = 'YXZ';
    root.position.copy(pos);
    root.rotation.set(sup.pitch, yaw, sup.roll);
    this.group.add(root);

    const v: DrivableVehicle = {
      id: `gold_supercar_${Date.now()}`,
      kind: 'sedan',
      label: '黄金改装超跑',
      root,
      model: cloned,
      spawnPos: pos.clone(),
      spawnYaw: yaw,
      pos,
      yaw,
      pitch: sup.pitch,
      roll: sup.roll,
      speed: 0,
      steerAngle: 0,
      maxSpeed: 31.5,
      maxReverse: 9.5,
      accel: 22.0,
      turnRate: 2.15,
      halfWidth: 0.96,
      halfLength: 2.34,
      enterRadius: 4.5,
      colliderRadius: 1.5,
      cameraPreset: 'car',
      isPurchased: true,
      isGoldSupercar: true,
      wheelAngle: 0,
      prevSpeed: 0,
      accelPitch: 0,
      isFlooded: false,
      splashTimer: 0,
      targetIdx: 0,
      stopTimer: 0,
      isPlayerDriven: false,
      parkedByPlayerTimer: 0,
      hornCooldown: 0,
      yieldCooldown: 0,
      aiHornCooldown: 0,
      isBraking: false,
      pedalPhase: 0,
      stuckTimer: 0,
      overrideGoTimer: 0,
      tieBreakOffset: 0,
      avoidLateral: 0,
      isDestroyed: false,
      respawnTimer: 0,
      wreckSmokeTimer: 0,
      mass: 1500,
      knockTimer: 0,
      knockCooldown: 0,
      knockVel: new THREE.Vector3(),
      knockAngVel: new THREE.Vector3(),
    };
    this.vehicles.push(v);
    return { vehicle: v, recalled: false };
  }

  private loadTankTemplate(): Promise<{ scene: THREE.Object3D; minY: number }> {
    if (!this.tankTplPromise) {
      const loader = createSharedGltfLoader();
      this.tankTplPromise = loader
        .loadAsync(withAssetVer('/spatial-assets/vehicles/campus-tank/model.glb'))
        .then((gltf) => {
          gltf.scene.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(gltf.scene);
          gltf.scene.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const m = obj as THREE.Mesh;
              m.castShadow = true;
              m.receiveShadow = true;
              const mats = Array.isArray(m.material) ? m.material : [m.material];
              for (const raw of mats) {
                if (raw instanceof THREE.MeshStandardMaterial) {
                  raw.roughness = Math.max(0.55, Math.min(0.88, raw.roughness || 0.72));
                  raw.metalness = Math.min(0.35, raw.metalness || 0.15);
                  raw.envMapIntensity = 0.85;
                }
              }
            }
          });
          return { scene: gltf.scene, minY: box.min.y };
        });
    }
    return this.tankTplPromise;
  }

  public hasPurchasedTank(): boolean {
    return this.vehicles.some((v) => v.kind === 'tank' && v.isPurchased);
  }

  private loadSleighTemplate(): Promise<{ scene: THREE.Object3D; minY: number }> {
    if (!this.sleighTplPromise) {
      const loader = createSharedGltfLoader();
      this.sleighTplPromise = loader
        .loadAsync(withAssetVer('/spatial-assets/vehicles/campus-reindeer-sleigh/model.glb'))
        .then((gltf) => {
          gltf.scene.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(gltf.scene);
          gltf.scene.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const m = obj as THREE.Mesh;
              m.castShadow = true;
              m.receiveShadow = true;
              const mats = Array.isArray(m.material) ? m.material : [m.material];
              for (const raw of mats) {
                if (raw instanceof THREE.MeshStandardMaterial) {
                  raw.envMapIntensity = 1.25;
                }
              }
            }
          });
          return { scene: gltf.scene, minY: box.min.y };
        });
    }
    return this.sleighTplPromise;
  }

  public hasPurchasedSleigh(): boolean {
    return this.vehicles.some((v) => v.kind === 'sleigh' && v.isPurchased);
  }

  public async spawnOrRecallPurchasedSleigh(
    x: number,
    z: number,
    yaw: number
  ): Promise<{ vehicle: DrivableVehicle; recalled: boolean }> {
    const existing = this.vehicles.find((v) => v.kind === 'sleigh' && v.isPurchased);
    const rawY = this.district.sampleDriveSurfaceHeight(x, z);
    const sup = this.sampleFourPointSupport(x, z, yaw, 2.45, 0.88, rawY + 0.06, false);
    if (existing) {
      existing.pos.set(x, sup.y, z);
      existing.spawnPos.set(x, sup.y, z);
      existing.yaw = yaw;
      existing.spawnYaw = yaw;
      existing.pitch = sup.pitch;
      existing.roll = sup.roll;
      existing.speed = 0;
      existing.isFlooded = false;
      existing.isDestroyed = false;
      existing.root.rotation.order = 'YXZ';
      existing.root.position.copy(existing.pos);
      existing.root.rotation.set(sup.pitch, yaw, sup.roll);
      return { vehicle: existing, recalled: true };
    }

    const tpl = await this.loadSleighTemplate();
    const cloned = tpl.scene.clone(true);
    cloned.position.y = -tpl.minY - 0.01;
    const root = new THREE.Group();
    root.name = 'PurchasedReindeerSleigh';
    root.rotation.order = 'YXZ';
    root.add(cloned);

    let reindeerTeamNode: THREE.Object3D | null = null;
    cloned.traverse((obj) => {
      if (!reindeerTeamNode && (obj.name === 'Reindeer_Team' || /reindeer_team/i.test(obj.name))) {
        reindeerTeamNode = obj;
      }
    });

    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 5.8), this.contactShadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.020;
    shadowPlane.renderOrder = 1;
    shadowPlane.userData = { isContactShadow: true, baseOpacity: 0.58 };
    root.add(shadowPlane);

    const pos = new THREE.Vector3(x, sup.y, z);
    root.position.copy(pos);
    root.rotation.set(sup.pitch, yaw, sup.roll);
    this.group.add(root);

    const v: DrivableVehicle = {
      id: `reindeer_sleigh_${Date.now()}`,
      kind: 'sleigh',
      label: '驯鹿圣诞雪橇车',
      root,
      model: cloned,
      spawnPos: pos.clone(),
      spawnYaw: yaw,
      pos,
      yaw,
      pitch: sup.pitch,
      roll: sup.roll,
      speed: 0,
      steerAngle: 0,
      maxSpeed: 28.5,
      maxReverse: 8.5,
      accel: 19.5,
      turnRate: 2.2,
      halfWidth: 0.90,
      halfLength: 2.55,
      enterRadius: 4.8,
      colliderRadius: 1.55,
      cameraPreset: 'car',
      reindeerTeamNode,
      reindeerRunPhase: 0,
      isReindeerSleigh: true,
      isPurchased: true,
      wheelAngle: 0,
      prevSpeed: 0,
      accelPitch: 0,
      isFlooded: false,
      splashTimer: 0,
      targetIdx: 0,
      stopTimer: 0,
      isPlayerDriven: false,
      parkedByPlayerTimer: 0,
      hornCooldown: 0,
      yieldCooldown: 0,
      aiHornCooldown: 0,
      isBraking: false,
      pedalPhase: 0,
      stuckTimer: 0,
      overrideGoTimer: 0,
      tieBreakOffset: 0,
      avoidLateral: 0,
      isDestroyed: false,
      respawnTimer: 0,
      wreckSmokeTimer: 0,
      mass: 1100,
      knockTimer: 0,
      knockCooldown: 0,
      knockVel: new THREE.Vector3(),
      knockAngVel: new THREE.Vector3(),
    };
    this.vehicles.push(v);
    return { vehicle: v, recalled: false };
  }

  public async spawnOrRecallPurchasedTank(
    x: number,
    z: number,
    yaw: number
  ): Promise<{ vehicle: DrivableVehicle; recalled: boolean }> {
    const existing = this.vehicles.find((v) => v.kind === 'tank' && v.isPurchased);
    const rawY = this.district.sampleDriveSurfaceHeight(x, z);
    const sup = this.sampleTankSupport(x, z, yaw, rawY + 0.08);
    if (existing) {
      existing.pos.set(x, sup.y, z);
      existing.spawnPos.set(x, sup.y, z);
      existing.yaw = yaw;
      existing.spawnYaw = yaw;
      existing.pitch = sup.pitch;
      existing.roll = sup.roll;
      existing.speed = 0;
      existing.isFlooded = false;
      existing.isDestroyed = false;
      existing.turretYaw = 0;
      existing.cannonRecoil = 0;
      if (existing.turretNode) existing.turretNode.rotation.y = 0;
      existing.root.rotation.order = 'YXZ';
      existing.root.position.copy(existing.pos);
      existing.root.rotation.set(existing.pitch, yaw, existing.roll);
      return { vehicle: existing, recalled: true };
    }

    const tpl = await this.loadTankTemplate();
    const cloned = tpl.scene.clone(true);
    cloned.position.y = -tpl.minY - 0.01;
    const root = new THREE.Group();
    root.name = 'PurchasedCampusTank';
    root.rotation.order = 'YXZ';
    root.add(cloned);

    let turretNode: THREE.Object3D | null = null;
    cloned.traverse((obj) => {
      if (!turretNode && (obj.name === 'Tank_Turret' || /turret$/i.test(obj.name))) {
        turretNode = obj;
      }
    });

    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(3.85, 7.2),
      this.contactShadowMat
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.032;
    shadowPlane.renderOrder = 1;
    shadowPlane.userData = { isContactShadow: true, baseOpacity: 0.72 };
    root.add(shadowPlane);

    const pos = new THREE.Vector3(x, sup.y, z);
    const pitch = sup.pitch;
    const roll = sup.roll;
    root.position.copy(pos);
    root.rotation.set(pitch, yaw, roll);
    this.group.add(root);

    const v: DrivableVehicle = {
      id: `campus_tank_${Date.now()}`,
      kind: 'tank',
      label: '重装主战坦克',
      root,
      model: cloned,
      spawnPos: pos.clone(),
      spawnYaw: yaw,
      pos,
      yaw,
      pitch,
      roll,
      speed: 0,
      steerAngle: 0,
      maxSpeed: 12.8,
      maxReverse: 5.5,
      accel: 6.8,
      turnRate: 1.4,
      halfWidth: 1.52,
      halfLength: 3.15,
      enterRadius: 5.2,
      colliderRadius: 2.55,
      cameraPreset: 'tank',
      turretNode,
      turretYaw: 0,
      cannonRecoil: 0,
      isPurchased: true,
      wheelAngle: 0,
      prevSpeed: 0,
      accelPitch: 0,
      isFlooded: false,
      splashTimer: 0,
      targetIdx: 0,
      stopTimer: 0,
      isPlayerDriven: false,
      parkedByPlayerTimer: 0,
      hornCooldown: 0,
      yieldCooldown: 0,
      aiHornCooldown: 0,
      isBraking: false,
      pedalPhase: 0,
      stuckTimer: 0,
      overrideGoTimer: 0,
      tieBreakOffset: 0,
      avoidLateral: 0,
      isDestroyed: false,
      respawnTimer: 0,
      wreckSmokeTimer: 0,
      mass: 48000,
      knockTimer: 0,
      knockCooldown: 0,
      knockVel: new THREE.Vector3(),
      knockAngVel: new THREE.Vector3(),
    };
    this.vehicles.push(v);
    return { vehicle: v, recalled: false };
  }

  public updateTankTurret(dt: number, aimWorldYaw: number): void {
    const v = this.activeVehicle;
    if (!v || v.kind !== 'tank' || !v.turretNode) return;
    const curYaw = v.turretYaw ?? 0;
    const delta = wrapAngle(aimWorldYaw - v.yaw - curYaw);
    const maxStep = 2.8 * Math.min(dt, 0.08);
    const step = THREE.MathUtils.clamp(delta, -maxStep, maxStep);
    v.turretYaw = curYaw + step;
    v.turretNode.rotation.y = v.turretYaw;
    if ((v.cannonRecoil ?? 0) > 0) {
      v.cannonRecoil = Math.max(0, (v.cannonRecoil ?? 0) - Math.min(dt, 0.08) * 3.2);
      v.accelPitch += (v.cannonRecoil ?? 0) * 0.015;
    }
  }

  public triggerTankRecoil(): void {
    const v = this.activeVehicle;
    if (!v || v.kind !== 'tank') return;
    v.cannonRecoil = 1.0;
    v.accelPitch = Math.max(v.accelPitch, 0.05);
  }

  public getTankMuzzlePose(outPos: THREE.Vector3, outDir: THREE.Vector3): boolean {
    const v = this.activeVehicle;
    if (!v || v.kind !== 'tank') return false;
    v.root.updateMatrixWorld(true);
    const tYaw = v.turretYaw ?? 0;
    const tSin = Math.sin(tYaw);
    const tCos = Math.cos(tYaw);
    // 在坦克局部坐标系中计算炮口位置并经 root 世界矩阵变换，保证斜坡与任意横倾角下零穿地偏移
    const localMuzzle = new THREE.Vector3(tSin * 4.35, 1.94, 0.277 + tCos * 4.35);
    const localPivot = new THREE.Vector3(0, 1.94, 0.277);
    outPos.copy(localMuzzle);
    v.root.localToWorld(outPos);
    v.root.localToWorld(localPivot);
    outDir.subVectors(outPos, localPivot).normalize();
    return true;
  }

  /** 坦克四角履带防陷地支撑采样（同时输出安全高度、前后俯仰 pitch 与左右横倾 roll） */
  /**
   * 通用四轮 / 双轮实景坡面接地求解器（配合 root.rotation.order = 'YXZ'）：
   * - 同时采样车轮接地高度、纵坡俯仰角 (pitch) 与横坡侧倾角 (roll)
   * - 彻底消除坡道/桥面/山坡停车场上的轮胎悬空、车头插地与方向错乱侧翻！
   */
  private sampleFourPointSupport(
    x: number,
    z: number,
    yaw: number,
    halfLength: number,
    halfWidth: number,
    refY: number,
    isTwoWheeler = false,
    extraClearance = 0.0
  ): { y: number; pitch: number; roll: number } {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const wheelHalfL = Math.max(0.55, halfLength * 0.72);
    const wheelHalfW = Math.max(0.32, halfWidth * 0.84);
    const safeSample = (sx: number, sz: number): number => {
      const h = this.sampleFloorSupport(sx, sz, refY);
      const baseG = this.district.sampleDriveSurfaceHeight(sx, sz);
      // 保留所有合法可攀爬的楼梯/台基/楼板射线高度（只要相对当前车高 refY 在 +1.15m 以内且不低于地面），
      // 彻底根治载具开上楼梯后被旧阈值 Math.abs(h - baseG) > 0.65 强行压回楼梯底下草地而陷地卡死！
      if (h > refY + 1.15 || h < baseG - 0.35) {
        return baseG + (this.district.sampleBridgeHeight(sx, sz) !== null ? 0 : 0.044);
      }
      return h;
    };
    const hC = safeSample(x, z);
    if (isTwoWheeler) {
      const hF = safeSample(x + fx * wheelHalfL, z + fz * wheelHalfL);
      const hR = safeSample(x - fx * wheelHalfL, z - fz * wheelHalfL);
      const surfY = Math.max(hC, (hF + hR) * 0.5) + extraClearance;
      const pitch = THREE.MathUtils.clamp(-Math.atan2(hF - hR, wheelHalfL * 2), -0.26, 0.26);
      return { y: surfY, pitch, roll: 0 };
    }
    const hFL = safeSample(x + fx * wheelHalfL + rx * wheelHalfW, z + fz * wheelHalfL + rz * wheelHalfW);
    const hFR = safeSample(x + fx * wheelHalfL - rx * wheelHalfW, z + fz * wheelHalfL - rz * wheelHalfW);
    const hRL = safeSample(x - fx * wheelHalfL + rx * wheelHalfW, z - fz * wheelHalfL + rz * wheelHalfW);
    const hRR = safeSample(x - fx * wheelHalfL - rx * wheelHalfW, z - fz * wheelHalfL - rz * wheelHalfW);
    const avg4 = (hFL + hFR + hRL + hRR) * 0.25;
    const maxCorner = Math.max(hFL, hFR, hRL, hRR);
    // 真实四轮接地平面（取消额外 +1.5cm 悬浮偏置，令轮胎严密压实路面！）
    const surfY = Math.max(hC - 0.01, avg4, maxCorner - 0.22) + extraClearance;
    const pitch = THREE.MathUtils.clamp(-Math.atan2((hFL + hFR) * 0.5 - (hRL + hRR) * 0.5, wheelHalfL * 2), -0.26, 0.26);
    const roll = THREE.MathUtils.clamp(Math.atan2((hFL + hRL) * 0.5 - (hFR + hRR) * 0.5, wheelHalfW * 2), -0.20, 0.20);
    return { y: surfY, pitch, roll };
  }

  /** 纯解析零 WASM 射线四轮/双轮坡面接地求解器（专供 AI 巡航车使用，彻底消灭每帧 70+ 次 Rapier 射线卡顿！） */
  private sampleFourPointAnalytical(
    x: number,
    z: number,
    yaw: number,
    halfLength: number,
    halfWidth: number,
    isTwoWheeler = false
  ): { y: number; pitch: number; roll: number } {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const wheelHalfL = Math.max(0.55, halfLength * 0.72);
    const wheelHalfW = Math.max(0.32, halfWidth * 0.84);
    const sampleH = (sx: number, sz: number): number => {
      const bh = this.district.sampleBridgeHeight(sx, sz);
      if (bh !== null) return bh;
      return this.district.sampleDriveSurfaceHeight(sx, sz) + 0.044;
    };
    const hC = sampleH(x, z);
    if (isTwoWheeler) {
      const hF = sampleH(x + fx * wheelHalfL, z + fz * wheelHalfL);
      const hR = sampleH(x - fx * wheelHalfL, z - fz * wheelHalfL);
      const surfY = Math.max(hC, (hF + hR) * 0.5);
      const pitch = THREE.MathUtils.clamp(-Math.atan2(hF - hR, wheelHalfL * 2), -0.26, 0.26);
      return { y: surfY, pitch, roll: 0 };
    }
    const hFL = sampleH(x + fx * wheelHalfL + rx * wheelHalfW, z + fz * wheelHalfL + rz * wheelHalfW);
    const hFR = sampleH(x + fx * wheelHalfL - rx * wheelHalfW, z + fz * wheelHalfL - rz * wheelHalfW);
    const hRL = sampleH(x - fx * wheelHalfL + rx * wheelHalfW, z - fz * wheelHalfL + rz * wheelHalfW);
    const hRR = sampleH(x - fx * wheelHalfL - rx * wheelHalfW, z - fz * wheelHalfL - rz * wheelHalfW);
    const avg4 = (hFL + hFR + hRL + hRR) * 0.25;
    const maxCorner = Math.max(hFL, hFR, hRL, hRR);
    const surfY = Math.max(hC - 0.01, avg4, maxCorner - 0.22);
    const pitch = THREE.MathUtils.clamp(-Math.atan2((hFL + hFR) * 0.5 - (hRL + hRR) * 0.5, wheelHalfL * 2), -0.26, 0.26);
    const roll = THREE.MathUtils.clamp(Math.atan2((hFL + hRL) * 0.5 - (hFR + hRR) * 0.5, wheelHalfW * 2), -0.20, 0.20);
    return { y: surfY, pitch, roll };
  }

  private sampleTankSupport(x: number, z: number, yaw: number, refY: number): { y: number; pitch: number; roll: number } {
    return this.sampleFourPointSupport(x, z, yaw, 3.55, 1.48, refY, false, 0.03);
  }

  private static createContactShadowTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.12, size / 2, size / 2, size * 0.49);
    grad.addColorStop(0, 'rgba(10, 14, 20, 0.62)');
    grad.addColorStop(0.58, 'rgba(10, 14, 20, 0.34)');
    grad.addColorStop(1, 'rgba(10, 14, 20, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  constructor() {
    this.group.name = 'CampusVehicleGroup';
    this.skidGeo.rotateX(-Math.PI / 2);
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: CampusVehicleManager.createContactShadowTexture(),
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.headSpot = new THREE.SpotLight(0xfff1cc, 0, 42, Math.PI / 5, 0.45, 1.35);
    this.headSpot.visible = false;
    this.group.add(this.headSpot, this.headSpotTarget);
    this.headSpot.target = this.headSpotTarget;
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      this.keys.add(e.code);
      if (e.code === 'KeyH' && !e.repeat && this.activeVehicle && !this.activeVehicle.isFlooded) {
        this.triggerHorn(this.activeVehicle);
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
    });
  }

  public async loadAll(
    district: AlignedDistrictData,
    bounds: ZoneConfig['bounds'],
    audio: CampusAudio,
    physics: PhysicsWorld,
    splash: WaterSplashSystem
  ): Promise<void> {
    this.district = district;
    this.bounds = bounds;
    this.audio = audio;
    this.physics = physics;
    this.splash = splash;
    this.lakePolys = district.waters
      .filter((w) => NEAR_WATER_IDS.has(w.id))
      .map((w) => w.footprint);

    const loader = createSharedGltfLoader();
    const [busGltf, sedanGltf, suvGltf, bikeGltf, scooterGltf] = await Promise.all([
      loader.loadAsync(withAssetVer('/spatial-assets/vehicles/campus-shuttle-bus/model.glb')),
      loader.loadAsync(withAssetVer('/spatial-assets/vehicles/campus-sedan/model.glb')),
      loader.loadAsync(withAssetVer('/spatial-assets/vehicles/campus-suv/model.glb')),
      loader.loadAsync(withAssetVer('/spatial-assets/vehicles/campus-bicycle/model.glb')),
      loader.loadAsync(withAssetVer('/spatial-assets/vehicles/campus-scooter/model.glb')),
    ]);

    const prepTemplate = (scene: THREE.Object3D, castShadow = true) => {
      scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(scene);
      // 优先以轮胎/车轮网格最低点作为接地基准，彻底根治 SUV/校巴因底盘饰件 minY=-0.06 低于轮胎而全车悬空 12~18cm 的问题！
      let tireMinY = Infinity;
      const tmpBox = new THREE.Box3();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.castShadow = castShadow;
          m.receiveShadow = true;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          const mat = mats[0] as THREE.MeshStandardMaterial | undefined;
          const label = `${m.name || ''} ${m.parent?.name || ''} ${mats.map((x) => x?.name || '').join(' ')}`;
          if (/tire|wheel/i.test(label)) {
            tmpBox.setFromObject(m);
            if (Number.isFinite(tmpBox.min.y)) tireMinY = Math.min(tireMinY, tmpBox.min.y);
          }
          if (mat && mat.name && mat.name.includes('Glass')) {
            mat.envMapIntensity = 1.65;
            mat.roughness = 0.08;
            mat.metalness = 0.32;
          }
        }
      });
      const groundMinY = tireMinY < Infinity ? tireMinY : box.min.y;
      return { scene, minY: groundMinY };
    };

    const busTpl = prepTemplate(busGltf.scene, false);
    const sedanTpl = prepTemplate(sedanGltf.scene, true);
    this.cachedSedanTpl = sedanTpl;
    const suvTpl = prepTemplate(suvGltf.scene, true);
    const bikeTpl = prepTemplate(bikeGltf.scene, true);
    const scooterTpl = prepTemplate(scooterGltf.scene, true);
    const scooterMatCache = new Map<string, THREE.Material>();

    /** 将折线路点沿前进方向右手侧平移 lateral 米（严格遵循 Three.js Y-up 右手系：right = (-fz, fx)） */
    const offsetRouteRight = (pts: RoadWaypoint[], lateral: number): RoadWaypoint[] => {
      if (pts.length < 2 || Math.abs(lateral) < 1e-4) return pts;
      return pts.map((p, i) => {
        const prev = pts[(i - 1 + pts.length) % pts.length];
        const next = pts[(i + 1) % pts.length];
        const tx = next.x - prev.x;
        const tz = next.z - prev.z;
        const len = Math.hypot(tx, tz) || 1;
        const rx = -tz / len;
        const rz = tx / len;
        return {
          x: +(p.x + rx * lateral).toFixed(2),
          z: +(p.z + rz * lateral).toFixed(2),
          ...(p.stopSec ? { stopSec: p.stopSec } : {}),
        };
      });
    };

    // 加载官方正版青春校园校徽贴图与白蓝校巴侧标材质（所有公交共用）
    const jsuCrestTex = loadOfficialUjsCrestTexture();
    const jsuBusSideTex = createJsuBusSideBadgeTexture();
    const jsuCrestMat = new THREE.MeshStandardMaterial({
      map: jsuCrestTex,
      transparent: true,
      roughness: 0.35,
      metalness: 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const jsuBusSideMat = new THREE.MeshStandardMaterial({
      map: jsuBusSideTex,
      transparent: true,
      roughness: 0.36,
      metalness: 0.06,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    // 白蓝配色校巴共享材质（清漆高光金属漆）
    const busWhiteMat = new THREE.MeshStandardMaterial({ color: 0xe6edf5, roughness: 0.24, metalness: 0.28, envMapIntensity: 1.2 });
    const busSkyBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d68d4, roughness: 0.24, metalness: 0.30, envMapIntensity: 1.25 });
    const busDeepBlueMat = new THREE.MeshStandardMaterial({ color: 0x0f4996, roughness: 0.22, metalness: 0.32, envMapIntensity: 1.25 });

    // 轿车（campus-sedan/model.glb 合并为单一 Mat_Sedan_Alloy）按 mesh.name 独立还原分部件高质感材质
    const SEDAN_PAINT_PALETTE = [0xb91c1c, 0x1e3a5f, 0x334155, 0x14532d, 0x92400e, 0x475569];
    const sedanGlassMat = new THREE.MeshStandardMaterial({
      color: 0x0b1622,
      roughness: 0.06,
      metalness: 0.65,
      envMapIntensity: 1.85,
      transparent: true,
      opacity: 0.92,
    });
    const sedanTireMat = new THREE.MeshStandardMaterial({
      color: 0x16191f,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.30,
    });
    const sedanTrimMat = new THREE.MeshStandardMaterial({
      color: 0x1e242c,
      roughness: 0.55,
      metalness: 0.25,
      envMapIntensity: 0.65,
    });
    const sedanAlloyMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.24,
      metalness: 0.85,
      envMapIntensity: 1.35,
    });
    this.cachedSedanGlassMat = sedanGlassMat;
    this.cachedSedanTireMat = sedanTireMat;
    this.cachedSedanTrimMat = sedanTrimMat;
    this.cachedSedanAlloyMat = sedanAlloyMat;
    const sedanPaintCache = new Map<number, THREE.MeshStandardMaterial>();
    const getSedanPaintMat = (id: string): THREE.MeshStandardMaterial => {
      let hash = 0;
      for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
      const hex = SEDAN_PAINT_PALETTE[hash % SEDAN_PAINT_PALETTE.length];
      let cached = sedanPaintCache.get(hex);
      if (!cached) {
        cached = new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.20,
          metalness: 0.38,
          envMapIntensity: 1.25,
        });
        sedanPaintCache.set(hex, cached);
      }
      return cached;
    };

    // SUV 共享轮胎/轮毂与高质感金属车漆（对接升级后 Mat_SUV_* 语义分材，彻底告别塑料感）
    const SUV_PAINT_PALETTE = [0x1c3d6e, 0xd4dde8, 0x2b3646, 0x1a4d3e];
    const suvTireMat = sedanTireMat;
    const suvAlloyMat = new THREE.MeshStandardMaterial({
      color: 0xd5dde7,
      roughness: 0.20,
      metalness: 0.88,
      envMapIntensity: 1.45,
    });
    const suvPaintCache = new Map<number, THREE.MeshStandardMaterial>();
    const getSuvPaintMat = (id: string): THREE.MeshStandardMaterial => {
      let hash = 0;
      for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
      const hex = SUV_PAINT_PALETTE[hash % SUV_PAINT_PALETTE.length];
      let cached = suvPaintCache.get(hex);
      if (!cached) {
        cached = new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.19,
          metalness: 0.40,
          envMapIntensity: 1.32,
        });
        suvPaintCache.set(hex, cached);
      }
      return cached;
    };
    const suvClampedMatCache = new Map<string, THREE.MeshStandardMaterial>();

    const spawnVehicle = (opts: {
      id: string;
      kind: VehicleKind;
      label: string;
      tpl: { scene: THREE.Object3D; minY: number };
      x: number;
      z: number;
      yaw: number;
      bikeColor?: number;
      route?: RoadWaypoint[];
      startIdx?: number;
      isPatrol?: boolean;
      deliveryBrand?: DeliveryBrand;
      aiCruiseSpeed?: number;
      noShadow?: boolean;
    }): DrivableVehicle => {
      const cloned = opts.tpl.scene.clone(true);
      if (opts.noShadow) {
        cloned.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            (obj as THREE.Mesh).castShadow = false;
          }
        });
      }
      if (opts.kind === 'bike') {
        cloned.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            const nextMats = mats.map((mat) => {
              if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;
              const nm = mat.name || '';
              if (nm === 'BikeFramePaint') {
                const c = mat.clone();
                if (opts.bikeColor !== undefined) {
                  c.color.setHex(opts.bikeColor);
                }
                c.color.multiplyScalar(0.90);
                c.roughness = 0.34;
                c.metalness = 0.28;
                c.envMapIntensity = 1.0;
                return c;
              }
              if (nm === 'BikeTireRubber') {
                mat.color.setHex(0x181c22);
                mat.roughness = 0.92;
                mat.metalness = 0.02;
                mat.envMapIntensity = 0.30;
                return mat;
              }
              if (nm === 'BikeSeatLeather') {
                mat.color.setHex(0x22262e);
                mat.roughness = 0.82;
                mat.metalness = 0.04;
                mat.envMapIntensity = 0.42;
                return mat;
              }
              return mat;
            });
            mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
          }
        });
      }

      // 微负接地量令轮胎胎底自然压实路面与停车带，彻底杜绝车辆漂浮感！
      const groundLift = opts.kind === 'bike' ? -0.005 : -0.012;
      cloned.position.y = -opts.tpl.minY + groundLift;

      // 绑定共享单车分体式可动节点
      let frontFork: THREE.Object3D | null = null;
      let frontWheel: THREE.Object3D | null = null;
      let rearWheel: THREE.Object3D | null = null;
      let crankGroup: THREE.Object3D | null = null;
      if (opts.kind === 'bike') {
        const dyn = new Set<THREE.Object3D>();
        cloned.traverse((obj) => {
          if (obj.name === 'FrontForkGroup') { frontFork = obj; dyn.add(obj); }
          else if (obj.name === 'FrontWheel') { frontWheel = obj; dyn.add(obj); }
          else if (obj.name === 'RearWheel') { rearWheel = obj; dyn.add(obj); }
          else if (obj.name === 'CrankGroup') { crankGroup = obj; dyn.add(obj); }
        });
        mergeStaticGroupByMaterial(cloned, { exclude: dyn, namePrefix: 'BikeFrame' });
      }

      const root = new THREE.Group();
      root.name = `Vehicle_${opts.id}`;
      root.rotation.order = 'YXZ';
      root.add(cloned);

      // 接管 GLB 原生前大灯 / 尾灯 / 高反光暗色车窗材质（彻底消除假方块双层车灯与透明蓝车窗）
      let headLightMat: THREE.MeshStandardMaterial | null = null;
      let brakeLightMat: THREE.MeshStandardMaterial | null = null;
      let sirenBarLeft: THREE.MeshStandardMaterial | null = null;
      let sirenBarRight: THREE.MeshStandardMaterial | null = null;
      let patrolPaintMat: THREE.MeshStandardMaterial | null = null;
      let glassMat: THREE.MeshStandardMaterial | null = null;
      let aiRiderMesh: THREE.Object3D | null = null;

      if (opts.kind === 'scooter') {
        root.remove(cloned);
        const scReal = scooterTpl.scene.clone(true);
        scReal.position.y = -scooterTpl.minY;
        const tintHex = opts.bikeColor ?? 0xf8fafc;
        const tintKey = opts.deliveryBrand ? `deliv_${opts.deliveryBrand}` : `col_${tintHex}`;
        scReal.traverse((o) => {
          if (!(o as THREE.Mesh).isMesh) return;
          const m = o as THREE.Mesh;
          m.castShadow = !opts.noShadow;
          m.receiveShadow = true;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          const next = mats.map((raw) => {
            if (!(raw instanceof THREE.MeshStandardMaterial)) return raw;
            const cKey = `${tintKey}_${raw.uuid}`;
            let cached = scooterMatCache.get(cKey);
            if (!cached) {
              const c = raw.clone();
              if (opts.deliveryBrand) {
                c.color.lerp(new THREE.Color(opts.deliveryBrand === 'meituan' ? 0xffd100 : 0xe11d2a), 0.36);
              } else {
                c.color.lerp(new THREE.Color(tintHex), 0.25);
              }
              c.roughness = Math.min(c.roughness, 0.42);
              c.metalness = Math.max(c.metalness, 0.25);
              cached = c;
              scooterMatCache.set(cKey, cached);
            }
            return cached;
          });
          m.material = Array.isArray(m.material) ? next : next[0];
        });
        root.add(scReal);
        if (opts.deliveryBrand) {
          const boxMat = new THREE.MeshStandardMaterial({
            color: opts.deliveryBrand === 'meituan' ? 0xffd100 : 0xdc2626,
            roughness: 0.38,
            metalness: 0.08,
          });
          const tailBox = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.38, 0.42), boxMat);
          tailBox.position.set(0, 0.90, -0.58);
          tailBox.castShadow = !opts.noShadow;
          root.add(tailBox);
          aiRiderMesh = buildSeatedDeliveryRider(opts.deliveryBrand);
          root.add(aiRiderMesh);
        }
      } else if (opts.kind !== 'bike') {
        cloned.traverse((obj) => {
          if (!(obj as THREE.Mesh).isMesh) return;
          const mesh = obj as THREE.Mesh;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const nextMats = mats.map((rawMat) => {
            if (!(rawMat instanceof THREE.MeshStandardMaterial)) return rawMat;
            const matName = rawMat.name || '';
            const meshName = mesh.name || '';

            // 轿车 GLB 全材质合并成了唯一的 Mat_Sedan_Alloy，必须优先按 mesh.name 分派且绝不原地修改 rawMat
            if (opts.kind === 'sedan') {
              if (meshName.includes('_Head')) {
                if (!headLightMat) {
                  headLightMat = new THREE.MeshStandardMaterial({
                    color: 0xfffbeb,
                    emissive: 0xfff1c4,
                    emissiveIntensity: 0.28,
                    roughness: 0.12,
                    metalness: 0.15,
                  });
                }
                return headLightMat;
              }
              if (meshName.includes('_Tail')) {
                if (!brakeLightMat) {
                  brakeLightMat = new THREE.MeshStandardMaterial({
                    color: 0x881616,
                    emissive: 0xff1e1e,
                    emissiveIntensity: 0.25,
                    roughness: 0.16,
                    metalness: 0.12,
                  });
                }
                return brakeLightMat;
              }
              if (meshName.includes('_Glass')) return sedanGlassMat;
              if (meshName.includes('_Tire')) return sedanTireMat;
              if (meshName.includes('_Trim')) return sedanTrimMat;
              if (meshName.includes('_Alloy')) return sedanAlloyMat;
              return getSedanPaintMat(opts.id);
            }

            // SUV 材质分层：精准映射新雕塑 SUV 车漆、大灯、尾灯、全景玻璃、轮胎与双色轮毂
            if (opts.kind === 'suv') {
              if (matName.includes('_Head')) {
                if (!headLightMat) {
                  headLightMat = new THREE.MeshStandardMaterial({
                    color: 0xfffbeb,
                    emissive: 0xfff1c4,
                    emissiveIntensity: 0.34,
                    roughness: 0.10,
                    metalness: 0.12,
                  });
                }
                return headLightMat;
              }
              if (matName.includes('_Tail')) {
                if (!brakeLightMat) {
                  brakeLightMat = new THREE.MeshStandardMaterial({
                    color: 0x991b1b,
                    emissive: 0xff1e1e,
                    emissiveIntensity: 0.32,
                    roughness: 0.14,
                    metalness: 0.10,
                  });
                }
                return brakeLightMat;
              }
              if (matName.includes('_Glass')) return sedanGlassMat;
              if (matName.includes('_Tire') || (meshName.startsWith('Cylinder.') && matName === 'Material')) return suvTireMat;
              if (matName.includes('_Alloy') || (meshName.startsWith('Cylinder.') && matName === 'Material.007')) return suvAlloyMat;
              if (matName.includes('_Paint') || matName === 'Material.005') {
                if (opts.isPatrol) {
                  if (!patrolPaintMat) {
                    patrolPaintMat = rawMat.clone();
                    patrolPaintMat.color.setHex(0xe4eaf2);
                    patrolPaintMat.roughness = 0.22;
                    patrolPaintMat.metalness = 0.28;
                    patrolPaintMat.envMapIntensity = 1.25;
                  }
                  return patrolPaintMat;
                }
                return getSuvPaintMat(opts.id);
              }
              const key = `${rawMat.uuid}_${matName}`;
              let cached = suvClampedMatCache.get(key);
              if (!cached) {
                cached = rawMat.clone();
                cached.roughness = Math.max(cached.roughness, 0.22);
                cached.envMapIntensity = Math.min(cached.envMapIntensity ?? 1.1, 1.25);
                suvClampedMatCache.set(key, cached);
              }
              return cached;
            }

            if (matName.includes('_Head')) {
              if (!headLightMat) {
                headLightMat = rawMat.clone();
                headLightMat.color.setHex(0xfffbeb);
                headLightMat.emissive.setHex(0xfff1c4);
                headLightMat.emissiveIntensity = 0.28;
                headLightMat.roughness = 0.12;
              }
              return headLightMat;
            }
            if (matName.includes('_Tail')) {
              if (!brakeLightMat) {
                brakeLightMat = rawMat.clone();
                brakeLightMat.color.setHex(0x881616);
                brakeLightMat.emissive.setHex(0xff1e1e);
                brakeLightMat.emissiveIntensity = 0.25;
                brakeLightMat.roughness = 0.16;
              }
              return brakeLightMat;
            }
            if (matName.includes('Glass')) {
              if (!glassMat) {
                glassMat = rawMat.clone();
                glassMat.color.setHex(0x0b1622);
                glassMat.roughness = 0.06;
                glassMat.metalness = 0.65;
                glassMat.envMapIntensity = 1.85;
                glassMat.transparent = true;
                glassMat.opacity = 0.92;
              }
              return glassMat;
            }
            if (opts.kind === 'bus') {
              if (matName === 'Mat_Bus_White') return busWhiteMat;
              if (matName === 'Mat_Bus_Green') return busSkyBlueMat;
              if (matName === 'Mat_Bus_Blue') return busDeepBlueMat;
            }
            if (opts.isPatrol && matName.includes('_Paint')) {
              if (!patrolPaintMat) {
                patrolPaintMat = rawMat.clone();
                patrolPaintMat.color.setHex(0xdce3ec);
                enhanceVehiclePbrMaterial(patrolPaintMat, matName);
              }
              return patrolPaintMat;
            }
            enhanceVehiclePbrMaterial(rawMat, matName);
            return rawMat;
          });
          mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
        });

        // 合批校巴 22 个零散子网格为 ~4 个（4 辆校巴立省 ~72 次 DrawCall！）
        if (opts.kind === 'bus') {
          mergeStaticGroupByMaterial(cloned, { namePrefix: 'BusBody' });
        }

        // 校园巴士专属圆形徽标（前后）与车身侧标「校园 1 路 · 环线校巴」（严丝合缝贴合新大巴 2.56m×7.96m 车身）
        if (opts.kind === 'bus') {
          const sideGeo = new THREE.PlaneGeometry(2.55, 0.64);
          for (const side of [-1, 1]) {
            const sideBadge = new THREE.Mesh(sideGeo, jsuBusSideMat);
            sideBadge.position.set(side * 1.315, 1.16, 0.35);
            sideBadge.rotation.y = side * Math.PI * 0.5;
            root.add(sideBadge);
          }
          const crestGeo = new THREE.PlaneGeometry(0.48, 0.48);
          const frontCrest = new THREE.Mesh(crestGeo, jsuCrestMat);
          frontCrest.position.set(0, 1.06, 4.00);
          const rearCrest = new THREE.Mesh(crestGeo, jsuCrestMat);
          rearCrest.position.set(0, 1.46, -4.00);
          rearCrest.rotation.y = Math.PI;
          root.add(frontCrest, rearCrest);
        }

        // 青春校园保卫处巡逻车定制藏蓝腰线与红蓝双色爆闪警灯条
        if (opts.isPatrol) {
          const stripeMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.32, metalness: 0.25 });
          const stripeGeo = new THREE.BoxGeometry(0.04, 0.17, 3.85);
          for (const sx of [-1.01, 1.01]) {
            const stripe = new THREE.Mesh(stripeGeo, stripeMat);
            stripe.position.set(sx, 0.86, 0);
            root.add(stripe);
          }

          const barBase = new THREE.Mesh(
            new THREE.BoxGeometry(1.18, 0.08, 0.28),
            new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.6 })
          );
          barBase.position.set(0, 1.78, 0.15);
          root.add(barBase);
          sirenBarLeft = new THREE.MeshStandardMaterial({
            color: 0xef4444,
            emissive: new THREE.Color(0xff2222),
            emissiveIntensity: 0.6,
            roughness: 0.15,
          });
          sirenBarRight = new THREE.MeshStandardMaterial({
            color: 0x3b82f6,
            emissive: new THREE.Color(0x2277ff),
            emissiveIntensity: 0.6,
            roughness: 0.15,
          });
          const sl = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.13, 0.22), sirenBarLeft);
          sl.position.set(-0.32, 1.86, 0.15);
          const sr = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.13, 0.22), sirenBarRight);
          sr.position.set(0.32, 1.86, 0.15);
          root.add(sl, sr);
        }
      }

      const spec =
        opts.kind === 'bike'
          ? { maxSpeed: 11.8, maxReverse: 2.8, accel: 11.5, turnRate: 2.3, hw: 0.36, hl: 0.90, enter: 3.3, colR: 0.82, mass: 18, cam: 'bike' as const }
          : opts.kind === 'scooter'
            ? { maxSpeed: 16.5, maxReverse: 3.8, accel: 15.5, turnRate: 2.35, hw: 0.42, hl: 0.98, enter: 3.4, colR: 0.92, mass: 115, cam: 'bike' as const }
            : opts.kind === 'bus'
              ? { maxSpeed: 14.2, maxReverse: 5.5, accel: 7.5, turnRate: 1.25, hw: 1.22, hl: 3.85, enter: 5.5, colR: 2.5, mass: 12000, cam: 'bus' as const }
              : opts.kind === 'suv'
                ? { maxSpeed: 18.2, maxReverse: 7.0, accel: 12.2, turnRate: 1.85, hw: 1.0, hl: 2.42, enter: 4.2, colR: 1.55, mass: 2250, cam: 'car' as const }
                : { maxSpeed: 19.0, maxReverse: 7.2, accel: 13.2, turnRate: 1.95, hw: 0.96, hl: 2.34, enter: 4.2, colR: 1.5, mass: 1600, cam: 'car' as const };

      const rawY0 = this.district.sampleDriveSurfaceHeight(opts.x, opts.z);
      const isTwoW = opts.kind === 'bike' || opts.kind === 'scooter';
      const sup0 = this.sampleFourPointSupport(opts.x, opts.z, opts.yaw, spec.hl, spec.hw, rawY0 + 0.06, isTwoW);
      const pos = new THREE.Vector3(opts.x, sup0.y, opts.z);
      const pitch = sup0.pitch;
      const initRoll = sup0.roll;
      root.rotation.order = 'YXZ';
      root.position.copy(pos);
      root.rotation.set(pitch, opts.yaw, initRoll);
      this.group.add(root);

      // 车底柔和接地投影（Contact Shadow），强化轮胎着地实感
      const shadowW = opts.kind === 'bike' || opts.kind === 'scooter' ? spec.hw * 3.1 : spec.hw * 2.45;
      const shadowPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(shadowW, spec.hl * 2.25),
        this.contactShadowMat
      );
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = 0.020;
      shadowPlane.renderOrder = 1;
      shadowPlane.userData = { isContactShadow: true, baseOpacity: 0.62 };
      root.add(shadowPlane);

      const v: DrivableVehicle = {
        id: opts.id,
        kind: opts.kind,
        label: opts.label,
        root,
        model: cloned,
        spawnPos: pos.clone(),
        spawnYaw: opts.yaw,
        pos,
        yaw: opts.yaw,
        pitch,
        roll: initRoll,
        speed: 0,
        steerAngle: 0,
        maxSpeed: spec.maxSpeed,
        maxReverse: spec.maxReverse,
        accel: spec.accel,
        turnRate: spec.turnRate,
        halfWidth: spec.hw,
        halfLength: spec.hl,
        enterRadius: spec.enter,
        colliderRadius: spec.colR,
        cameraPreset: spec.cam,
        frontFork,
        frontWheel,
        rearWheel,
        crankGroup,
        wheelAngle: 0,
        headLightMat,
        brakeLightMat,
        prevSpeed: 0,
        accelPitch: 0,
        isPatrol: opts.isPatrol,
        sirenBarLeft,
        sirenBarRight,
        isFlooded: false,
        splashTimer: 0,
        route: opts.route,
        targetIdx: opts.route ? ((opts.startIdx ?? 0) + 1) % opts.route.length : 0,
        stopTimer: 0,
        isPlayerDriven: false,
        parkedByPlayerTimer: 0,
        hornCooldown: 0,
        yieldCooldown: 0,
        aiHornCooldown: 0,
        isBraking: false,
        pedalPhase: 0,
        deliveryBrand: opts.deliveryBrand,
        aiRiderMesh,
        aiCruiseSpeed: opts.aiCruiseSpeed,
        stuckTimer: 0,
        overrideGoTimer: 0,
        tieBreakOffset: ((Array.from(opts.id).reduce((s, ch) => s + ch.charCodeAt(0), 0) % 16) * 0.1),
        avoidLateral: 0,
        isDestroyed: false,
        respawnTimer: 0,
        wreckSmokeTimer: 0,
        mass: spec.mass,
        knockVel: new THREE.Vector3(),
        knockAngVel: new THREE.Vector3(),
        knockTimer: 0,
        knockCooldown: 0,
      };
      this.vehicles.push(v);
      return v;
    };

    // 1. 6 辆共享单车（移出图书馆上广场两侧杂乱停放点，整齐归位于西路肩、北路、校巴站、艺术院与药学院前）
    const bikeSpawns: { id: string; label: string; x: number; z: number; yaw: number; color: number }[] = [
      { id: 'bike_lib_w', label: '哈啰共享单车', x: -66.5, z: 36.0, yaw: 0.0, color: 0x0ea5e9 },
      { id: 'bike_lib_e', label: '青桔共享单车', x: 65.5, z: 18.0, yaw: 0.0, color: 0x10b981 },
      { id: 'bike_north', label: '美团共享单车', x: -24.0, z: -61.2, yaw: 0.4, color: 0xfacc15 },
      { id: 'bike_bus', label: '哈啰共享单车', x: -11.0, z: 112.4, yaw: 0.25, color: 0x0ea5e9 },
      { id: 'bike_art', label: '青桔共享单车', x: -130.0, z: 43.2, yaw: 1.57, color: 0x10b981 },
      { id: 'bike_pharm', label: '美团共享单车', x: 127.5, z: -1.8, yaw: -1.3, color: 0xfacc15 },
    ];
    for (const b of bikeSpawns) {
      spawnVehicle({ id: b.id, kind: 'bike', label: b.label, tpl: bikeTpl, x: b.x, z: b.z, yaw: b.yaw, bikeColor: b.color });
    }

    // 2. 4 辆轿车 + 3 辆 SUV
    spawnVehicle({ id: 'sedan_e1', kind: 'sedan', label: '校园轿跑', tpl: sedanTpl, x: 65.2, z: -20.0, yaw: -Math.PI / 2 });
    spawnVehicle({ id: 'suv_e1', kind: 'suv', label: '深海蓝 SUV', tpl: suvTpl, x: 65.2, z: -14.0, yaw: -Math.PI / 2 });
    spawnVehicle({ id: 'sedan_e2', kind: 'sedan', label: '教工轿车', tpl: sedanTpl, x: 65.2, z: -2.0, yaw: Math.PI / 2 });
    spawnVehicle({ id: 'suv_e2', kind: 'suv', label: '深海蓝 SUV', tpl: suvTpl, x: 65.2, z: 4.0, yaw: -Math.PI / 2 });
    spawnVehicle({ id: 'sedan_w1', kind: 'sedan', label: '校园轿跑', tpl: sedanTpl, x: -67.2, z: -16.0, yaw: Math.PI / 2 });
    spawnVehicle({ id: 'suv_art', kind: 'suv', label: '深海蓝 SUV', tpl: suvTpl, x: -120.5, z: 38.5, yaw: Math.PI / 2 });
    spawnVehicle({ id: 'sedan_pharm', kind: 'sedan', label: '教工轿车', tpl: sedanTpl, x: 122.0, z: -8.8, yaw: 0.22 });

    // 3. 2 辆校内电动循环 1 路公交（严格对照真实 OSM REL 20293312：泓江西路 327916199 ↔ 钟灵路 327916195 双向靠右行驶！）
    const routeBusLine1: RoadWaypoint[] = [
      // 东行（泓江西路南侧车道）-> 停靠南侧真实「图书馆校巴站」(-16.6, 124.2) -> 东北向转入钟灵路
      { x: -215.0, z: 127.0 },
      { x: -159.2, z: 120.8 },
      { x: -132.3, z: 119.3 },
      { x: -97.7, z: 118.5 },
      { x: -71.5, z: 118.2 },
      { x: -16.6, z: 124.2, stopSec: 5.0 },
      { x: 4.3, z: 125.6 },
      { x: 36.4, z: 124.6 },
      { x: 74.0, z: 117.9 },
      { x: 110.1, z: 107.8 },
      { x: 162.6, z: 86.7 },
      { x: 213.3, z: 64.5 },
      { x: 221.5, z: 59.8 },
      // 北上（钟灵路东侧车道）
      { x: 221.6, z: 46.9 },
      { x: 206.0, z: -27.5 },
      { x: 193.6, z: -86.3 },
      { x: 187.8, z: -110.7 },
      // 折返南下（钟灵路西侧车道）
      { x: 184.4, z: -110.7 },
      { x: 190.2, z: -86.3 },
      { x: 202.5, z: -27.8 },
      { x: 218.2, z: 46.9 },
      { x: 219.8, z: 58.2 },
      // 西行（泓江西路北侧车道）-> 停靠北侧真实「图书馆校巴站」(-14.4, 117.8)
      { x: 161.2, z: 83.0 },
      { x: 109.2, z: 104.2 },
      { x: 73.2, z: 114.2 },
      { x: 36.0, z: 121.0 },
      { x: 4.3, z: 121.9 },
      { x: -14.4, z: 117.8, stopSec: 5.0 },
      { x: -71.5, z: 114.5 },
      { x: -97.7, z: 114.8 },
      { x: -132.3, z: 115.6 },
      { x: -159.2, z: 117.1 },
      { x: -215.0, z: 123.5 },
    ];

    const bus1Start = routeBusLine1[4];
    const bus1Next = routeBusLine1[5];
    spawnVehicle({
      id: 'shuttle_1', kind: 'bus', label: '校内循环 1 路公交（东行）', tpl: busTpl,
      x: bus1Start.x, z: bus1Start.z,
      yaw: Math.atan2(bus1Next.x - bus1Start.x, bus1Next.z - bus1Start.z),
      route: routeBusLine1, startIdx: 4,
    });
    const bus2Start = routeBusLine1[20];
    const bus2Next = routeBusLine1[21];
    spawnVehicle({
      id: 'shuttle_2', kind: 'bus', label: '校内循环 1 路公交（西行）', tpl: busTpl,
      x: bus2Start.x, z: bus2Start.z,
      yaw: Math.atan2(bus2Next.x - bus2Start.x, bus2Next.z - bus2Start.z),
      route: routeBusLine1, startIdx: 20,
    });

    // 4. 2 辆 AI 校园私家车交通流（沿泓江西路↔钟灵路日常行驶，也可按 F 截停驾驶！）
    const ai1Start = routeBusLine1[7];
    const ai1Next = routeBusLine1[8];
    spawnVehicle({
      id: 'traffic_sedan_1', kind: 'sedan', label: '校园通勤轿车', tpl: sedanTpl,
      x: ai1Start.x, z: ai1Start.z,
      yaw: Math.atan2(ai1Next.x - ai1Start.x, ai1Next.z - ai1Start.z),
      route: routeBusLine1, startIdx: 7,
    });
    const ai2Start = routeBusLine1[29];
    const ai2Next = routeBusLine1[30];
    spawnVehicle({
      id: 'traffic_suv_1', kind: 'suv', label: '教师通勤 SUV', tpl: suvTpl,
      x: ai2Start.x, z: ai2Start.z,
      yaw: Math.atan2(ai2Next.x - ai2Start.x, ai2Next.z - ai2Start.z),
      route: routeBusLine1, startIdx: 29,
    });

    // 5. 青春校园保卫处巡逻车（平时沿泓江西路巡逻，通缉时开启红蓝爆闪灯主动追击拦截！）
    const pStart = routeBusLine1[10];
    const pNext = routeBusLine1[11];
    this.patrolCar = spawnVehicle({
      id: 'security_patrol', kind: 'suv', label: '校园保卫处巡逻车', tpl: suvTpl,
      x: pStart.x, z: pStart.z,
      yaw: Math.atan2(pNext.x - pStart.x, pNext.z - pStart.z),
      route: routeBusLine1, startIdx: 10, isPatrol: true,
    });

    // 6. 环馆路支线 AI 教工轿车（往返路径右偏 1.75m 严格分车道，彻底消除迎面顶牛死锁）
    const routeRingRoadRaw: RoadWaypoint[] = [
      { x: -71.5, z: 116.4 },
      { x: -75.3, z: -45.7 },
      { x: -71.2, z: -51.4 },
      { x: -67.9, z: -52.5 },
      { x: 36.8, z: -56.2 },
      { x: 62.2, z: -57.1 },
      { x: 68.6, z: -53.8 },
      { x: 69.6, z: -50.6 },
      { x: 71.3, z: -16.0 },
      { x: 72.4, z: 7.3 },
      { x: 73.5, z: 38.5 },
      // 折返
      { x: 72.4, z: 7.3 },
      { x: 71.3, z: -16.0 },
      { x: 69.6, z: -50.6 },
      { x: 68.6, z: -53.8 },
      { x: 62.2, z: -57.1 },
      { x: 36.8, z: -56.2 },
      { x: -67.9, z: -52.5 },
      { x: -71.2, z: -51.4 },
      { x: -75.3, z: -45.7 },
    ];
    const routeRingRoad = offsetRouteRight(routeRingRoadRaw, 1.75);
    spawnVehicle({
      id: 'traffic_ring_sedan', kind: 'sedan', label: '环馆路教工轿车', tpl: sedanTpl,
      x: routeRingRoad[4].x, z: routeRingRoad[4].z,
      yaw: Math.atan2(routeRingRoad[5].x - routeRingRoad[4].x, routeRingRoad[5].z - routeRingRoad[4].z),
      route: routeRingRoad, startIdx: 4,
    });

    // 7. 校内循环 2 路公交（大环线：图书馆 ↔ 泓江西路 ↔ 三山楼校巴站 ↔ 钟灵路玉带路口 ↔ 玉带路医学院 ↔ 返回）
    const routeGrandLoop: RoadWaypoint[] = [
      { x: -16.6, z: 124.2, stopSec: 5.0 },
      { x: 4.3, z: 125.6 },
      { x: 36.4, z: 124.6 },
      { x: 74.0, z: 117.9 },
      { x: 110.1, z: 107.8 },
      { x: 162.6, z: 86.7 },
      { x: 222.0, z: 59.7 },
      { x: 307.3, z: 66.8 },
      { x: 345.1, z: 59.1 },
      { x: 375.3, z: 40.9 },
      { x: 366.8, z: 67.9 },
      { x: 354.2, z: 86.9 },
      { x: 375.5, z: 194.8 },
      { x: 350.4, z: 206.6, stopSec: 5.0 },
      { x: 253.1, z: 219.3 },
      { x: 192.3, z: 250.2 },
      { x: 165.0, z: 258.5 },
      { x: 52.0, z: 264.5 },
      { x: 9.5, z: 267.0 },
      { x: 4.3, z: 123.8 },
    ];
    spawnVehicle({
      id: 'shuttle_grand_loop', kind: 'bus', label: '校内循环 2 路公交（大环线）', tpl: busTpl,
      x: routeGrandLoop[6].x, z: routeGrandLoop[6].z,
      yaw: Math.atan2(routeGrandLoop[7].x - routeGrandLoop[6].x, routeGrandLoop[7].z - routeGrandLoop[6].z),
      route: routeGrandLoop, startIdx: 6,
    });

    // 8. 东线三山楼通勤 SUV（往返路径右偏 1.9m 严格分车道，消除双向迎面死锁）
    const routeEastSuvRaw: RoadWaypoint[] = [
      { x: 382.1, z: -104.6 },
      { x: 370.0, z: -6.6 },
      { x: 375.3, z: 40.9 },
      { x: 354.2, z: 86.9 },
      { x: 375.5, z: 194.8 },
      { x: 350.4, z: 206.6 },
      { x: 253.1, z: 219.3 },
      { x: 222.0, z: 59.7 },
      { x: 206.0, z: -27.5 },
      { x: 218.0, z: -110.0 },
      // 折返
      { x: 206.0, z: -27.5 },
      { x: 222.0, z: 59.7 },
      { x: 307.3, z: 66.8 },
      { x: 375.3, z: 40.9 },
      { x: 370.0, z: -6.6 },
    ];
    const routeEastSuv = offsetRouteRight(routeEastSuvRaw, 1.9);
    spawnVehicle({
      id: 'traffic_east_suv', kind: 'suv', label: '三山楼通勤 SUV', tpl: suvTpl,
      x: routeEastSuv[1].x, z: routeEastSuv[1].z,
      yaw: Math.atan2(routeEastSuv[2].x - routeEastSuv[1].x, routeEastSuv[2].z - routeEastSuv[1].z),
      route: routeEastSuv, startIdx: 1,
    });

    // 9. 新开放区补充 4 辆共享单车 + 3 辆停放汽车（三山楼广场 / 三岔口校巴站 / 医学院 / 电气院）
    const extraBikes: { id: string; label: string; x: number; z: number; yaw: number; color: number }[] = [
      { id: 'bike_sanshan', label: '哈啰共享单车', x: 364.0, z: 204.5, yaw: -1.4, color: 0x0ea5e9 },
      { id: 'bike_sanchakou', label: '美团共享单车', x: 378.0, z: -94.0, yaw: 0.4, color: 0xfacc15 },
      { id: 'bike_medical', label: '青桔共享单车', x: 158.0, z: 248.0, yaw: 1.5, color: 0x10b981 },
      { id: 'bike_electrical', label: '哈啰共享单车', x: -132.0, z: 126.5, yaw: 0.0, color: 0x0ea5e9 },
    ];
    for (const b of extraBikes) {
      spawnVehicle({ id: b.id, kind: 'bike', label: b.label, tpl: bikeTpl, x: b.x, z: b.z, yaw: b.yaw, bikeColor: b.color });
    }
    spawnVehicle({ id: 'sedan_sanshan', kind: 'sedan', label: '教工轿车', tpl: sedanTpl, x: 362.0, z: 222.0, yaw: -1.5 });
    spawnVehicle({ id: 'suv_medical', kind: 'suv', label: '深海蓝 SUV', tpl: suvTpl, x: 174.0, z: 252.0, yaw: Math.PI });
    spawnVehicle({ id: 'sedan_electrical', kind: 'sedan', label: '校园轿跑', tpl: sedanTpl, x: -142.0, z: 136.0, yaw: 1.6 });

    // 10. 4 辆青春校园灵魂载具「小电驴」（带黄色外卖尾箱，Shift 冲刺可达 68 km/h！）
    const scooterSpawns: { id: string; label: string; x: number; z: number; yaw: number; color: number }[] = [
      { id: 'scooter_plaza', label: '校园小电驴（小牛白）', x: 43.5, z: 44.5, yaw: -1.5, color: 0xf8fafc },
      { id: 'scooter_bus', label: '校园小电驴（薄荷绿）', x: -6.0, z: 113.0, yaw: 0.3, color: 0x34d399 },
      { id: 'scooter_sanshan', label: '校园小电驴（樱花粉）', x: 360.0, z: 208.0, yaw: -1.5, color: 0xf472b6 },
      { id: 'scooter_electrical', label: '校园小电驴（极夜黑）', x: -126.0, z: 128.0, yaw: 0.1, color: 0x334155 },
    ];
    for (const sc of scooterSpawns) {
      spawnVehicle({ id: sc.id, kind: 'scooter', label: sc.label, tpl: bikeTpl, x: sc.x, z: sc.z, yaw: sc.yaw, bikeColor: sc.color });
    }

    // 10b. 全校扩充 24 辆可直接按 F 骑乘/驾驶的停放载具（全面避开恢复后的东湖大弯与图书馆前弧形/双侧车行道！）
    const moreBikes: { id: string; label: string; x: number; z: number; yaw: number; color: number }[] = [
      { id: 'bike_plaza_sw', label: '哈啰共享单车', x: -16.0, z: 45.5, yaw: 0.0, color: 0x0ea5e9 },
      { id: 'bike_plaza_se', label: '美团共享单车', x: 16.0, z: 45.5, yaw: 0.0, color: 0xfacc15 },
      { id: 'bike_north_e', label: '青桔共享单车', x: 28.0, z: -59.5, yaw: -0.4, color: 0x10b981 },
      { id: 'bike_lakeside_e', label: '哈啰共享单车', x: 44.0, z: 62.0, yaw: 1.5, color: 0x0ea5e9 },
      { id: 'bike_cs_n', label: '美团共享单车', x: -98.0, z: 214.0, yaw: 0.1, color: 0xfacc15 },
      { id: 'bike_pharm_garden', label: '青桔共享单车', x: 178.0, z: -24.0, yaw: -1.1, color: 0x10b981 },
      { id: 'bike_medical_w', label: '哈啰共享单车', x: 132.0, z: 250.0, yaw: 1.4, color: 0x0ea5e9 },
      { id: 'bike_bus_hub_e', label: '美团共享单车', x: -4.0, z: 112.5, yaw: -0.2, color: 0xfacc15 },
    ];
    for (const b of moreBikes) {
      spawnVehicle({ id: b.id, kind: 'bike', label: b.label, tpl: bikeTpl, x: b.x, z: b.z, yaw: b.yaw, bikeColor: b.color, noShadow: true });
    }
    const moreScooters: { id: string; label: string; x: number; z: number; yaw: number; color: number }[] = [
      { id: 'scooter_lib_w_ramp', label: '校园小电驴（天空蓝）', x: -65.5, z: 43.0, yaw: 0.0, color: 0x38bdf8 },
      { id: 'scooter_lakeside', label: '校园小电驴（柠檬黄）', x: 66.5, z: 26.0, yaw: 0.0, color: 0xfde047 },
      { id: 'scooter_pharm_front', label: '校园小电驴（云朵白）', x: 132.0, z: -14.0, yaw: 0.4, color: 0xf8fafc },
      { id: 'scooter_cs_plaza', label: '校园小电驴（薄荷绿）', x: -116.0, z: 204.0, yaw: 0.0, color: 0x34d399 },
      { id: 'scooter_art_front', label: '校园小电驴（香芋紫）', x: -126.0, z: 36.0, yaw: 1.55, color: 0xc084fc },
      { id: 'scooter_medical_front', label: '校园小电驴（烈焰红）', x: 168.0, z: 244.0, yaw: 3.1, color: 0xef4444 },
    ];
    for (const sc of moreScooters) {
      spawnVehicle({ id: sc.id, kind: 'scooter', label: sc.label, tpl: bikeTpl, x: sc.x, z: sc.z, yaw: sc.yaw, bikeColor: sc.color, noShadow: true });
    }
    const moreCars: { id: string; kind: 'sedan' | 'suv' | 'bus'; label: string; tpl: { scene: THREE.Object3D; minY: number }; x: number; z: number; yaw: number }[] = [
      { id: 'sedan_lib_sw', kind: 'sedan', label: '校园轿跑', tpl: sedanTpl, x: -66.0, z: 22.0, yaw: 0.0 },
      { id: 'sedan_cs_s', kind: 'sedan', label: '教工轿车', tpl: sedanTpl, x: -104.0, z: 218.0, yaw: 0.0 },
      { id: 'sedan_pharm_e', kind: 'sedan', label: '校园轿跑', tpl: sedanTpl, x: 152.0, z: -18.0, yaw: -0.6 },
      { id: 'sedan_medical_e', kind: 'sedan', label: '教工轿车', tpl: sedanTpl, x: 196.0, z: 246.0, yaw: 3.14 },
      { id: 'sedan_sanchakou', kind: 'sedan', label: '校园轿跑', tpl: sedanTpl, x: 372.0, z: -86.0, yaw: 0.1 },
      { id: 'suv_lib_nw', kind: 'suv', label: '深海蓝 SUV', tpl: suvTpl, x: -67.2, z: -24.0, yaw: Math.PI / 2 },
      { id: 'suv_electrical_plaza', kind: 'suv', label: '深海蓝 SUV', tpl: suvTpl, x: -104.0, z: 174.0, yaw: 0.0 },
      { id: 'suv_sanshan_w', kind: 'suv', label: '深海蓝 SUV', tpl: suvTpl, x: 354.0, z: 194.0, yaw: -1.4 },
      { id: 'suv_lakeside_e', kind: 'suv', label: '深海蓝 SUV', tpl: suvTpl, x: 65.2, z: 12.0, yaw: -Math.PI / 2 },
      { id: 'shuttle_parked_hub', kind: 'bus', label: '校内循环 1 路公交（待命）', tpl: busTpl, x: -24.0, z: 115.2, yaw: Math.PI / 2 },
    ];
    for (const c of moreCars) {
      spawnVehicle({ id: c.id, kind: c.kind, label: c.label, tpl: c.tpl, x: c.x, z: c.z, yaw: c.yaw, noShadow: true });
    }

    // 11. 6 名全校穿梭的 AI 外卖骑手（靠右侧非机动车道偏移巡航，不再与汽车/公交迎面居中顶死！）
    const stripStops = (pts: RoadWaypoint[]): RoadWaypoint[] => pts.map((p) => ({ x: p.x, z: p.z }));
    const bus1ScooterRoute = offsetRouteRight(stripStops(routeBusLine1), 1.9);
    const grandScooterRoute = offsetRouteRight(stripStops(routeGrandLoop), 1.9);
    const ringScooterRoute = offsetRouteRight(stripStops(routeRingRoad), 1.4);
    const eastScooterRoute = offsetRouteRight(stripStops(routeEastSuv), 1.4);
    const deliverySpawns: {
      id: string;
      label: string;
      brand: DeliveryBrand;
      route: RoadWaypoint[];
      startIdx: number;
      cruise: number;
    }[] = [
      { id: 'meituan_rider_1', label: '美团外卖小哥 · 环馆线', brand: 'meituan', route: ringScooterRoute, startIdx: 0, cruise: 8.6 },
      { id: 'jd_rider_1', label: '京东秒送小哥 · 泓江西路', brand: 'jd', route: bus1ScooterRoute, startIdx: 12, cruise: 8.8 },
      { id: 'meituan_rider_2', label: '美团外卖小哥 · 图书馆线', brand: 'meituan', route: bus1ScooterRoute, startIdx: 22, cruise: 8.5 },
      { id: 'jd_rider_2', label: '京东秒送小哥 · 医学院玉带路', brand: 'jd', route: grandScooterRoute, startIdx: 16, cruise: 8.7 },
      { id: 'meituan_rider_3', label: '美团外卖小哥 · 三山楼线', brand: 'meituan', route: grandScooterRoute, startIdx: 8, cruise: 8.6 },
      { id: 'jd_rider_3', label: '京东秒送小哥 · 三岔口东线', brand: 'jd', route: eastScooterRoute, startIdx: 2, cruise: 8.8 },
    ];
    for (const d of deliverySpawns) {
      const p0 = d.route[d.startIdx];
      const p1 = d.route[(d.startIdx + 1) % d.route.length];
      spawnVehicle({
        id: d.id,
        kind: 'scooter',
        label: d.label,
        tpl: bikeTpl,
        x: p0.x,
        z: p0.z,
        yaw: Math.atan2(p1.x - p0.x, p1.z - p0.z),
        bikeColor: d.brand === 'meituan' ? 0xffd100 : 0xe11d2a,
        route: d.route,
        startIdx: d.startIdx,
        deliveryBrand: d.brand,
        aiCruiseSpeed: d.cruise,
      });
    }

    // 12. 汇总全校巡逻车出警调度路网（覆盖泓江西路、环馆路/馆后、三山楼、医学院、玉带路、三岔口与主要学院广场）
    this.patrolDispatchNodes = [
      ...routeBusLine1,
      ...routeRingRoad,
      ...routeGrandLoop,
      ...routeEastSuv,
      // 图书馆后方北草坪与南广场东西侧关键出警点
      { x: 0.0, z: -58.0 },
      { x: -36.0, z: -54.0 },
      { x: 36.0, z: -54.0 },
      { x: -42.0, z: 46.0 },
      { x: 42.0, z: 46.0 },
      { x: 0.0, z: 44.5 },
      { x: -28.0, z: 44.0 },
      // 外围学院与东岸花海道路节点
      { x: -118.0, z: 38.5 },
      { x: -105.0, z: 196.0 },
      { x: 128.0, z: -8.0 },
      { x: 165.0, z: -28.0 },
    ];
  }

  public setLightMode(mode: 'day' | 'sunset' | 'night'): void {
    this.lightLevel = mode;
    const hlIntensity = mode === 'night' ? 3.8 : mode === 'sunset' ? 1.8 : 0.35;
    for (const v of this.vehicles) {
      if (v.headLightMat) v.headLightMat.emissiveIntensity = hlIntensity;
    }
  }

  public setWantedChase(level: number, targetPos: THREE.Vector3 | null): void {
    this.wantedLevel = level;
    this.chaseTarget = targetPos;
  }

  public setTreeTrunks(trunks: TreeTrunkCollider[]): void {
    this.treeTrunks = trunks;
  }

  /** 解析式圆-OBB 树干碰撞与切向滑移（数学上 100% 杜绝任何角度卡树） */
  private resolveTreeCollisions(v: DrivableVehicle, allowEffects = true): void {
    if (this.treeTrunks.length === 0) return;
    const sinY = Math.sin(v.yaw);
    const cosY = Math.cos(v.yaw);
    const searchR = v.halfLength + 1.5;

    for (const t of this.treeTrunks) {
      const wdx = t.x - v.pos.x;
      const wdz = t.z - v.pos.z;
      if (Math.abs(wdx) > searchR || Math.abs(wdz) > searchR) continue;

      // 树干圆心转至车身局部坐标（X = 车右，Z = 车前）
      const lx = wdx * cosY - wdz * sinY;
      const lz = wdx * sinY + wdz * cosY;
      const cx = THREE.MathUtils.clamp(lx, -v.halfWidth, v.halfWidth);
      const cz = THREE.MathUtils.clamp(lz, -v.halfLength, v.halfLength);
      const dx = lx - cx;
      const dz = lz - cz;
      const distSq = dx * dx + dz * dz;
      if (distSq >= t.r * t.r) continue;

      let nxL = 0;
      let nzL = 0;
      let overlap = 0;
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        nxL = dx / dist;
        nzL = dz / dist;
        overlap = t.r - dist;
      } else {
        // 圆心已压在矩形边界内：选最短推出边
        const penX = v.halfWidth - Math.abs(lx);
        const penZ = v.halfLength - Math.abs(lz);
        if (penX < penZ) {
          nxL = lx >= 0 ? 1 : -1;
          overlap = penX + t.r;
        } else {
          nzL = lz >= 0 ? 1 : -1;
          overlap = penZ + t.r;
        }
      }

      // 将分离法线从局部转回世界，按反方向一次性将车身推出树干半径外 + 0.02m
      const pushDist = overlap + 0.02;
      const pushDirX = -(nxL * cosY + nzL * sinY);
      const pushDirZ = -(-nxL * sinY + nzL * cosY);
      v.pos.x += pushDirX * pushDist;
      v.pos.z += pushDirZ * pushDist;

      // 斜向擦碰保留切向速度顺滑绕树滑过；仅正面猛撞播放音效震动与轻微反弹
      const hitDot = (v.speed >= 0 ? 1 : -1) * nzL;
      if (hitDot > 0.65 && Math.abs(v.speed) > 4.5) {
        if (allowEffects) {
          this.audio.playImpactThud(Math.min(1.0, Math.abs(v.speed) / 14));
          this.onWallCrash?.(Math.min(0.24, Math.abs(v.speed) / 52));
          if (Math.abs(v.speed) > 10.0) {
            this.onPlayerDamaged?.(Math.round(Math.min(14, (Math.abs(v.speed) - 8.5) * 1.6)), '碰撞树干受损');
          }
        }
        v.speed *= -0.18;
      } else {
        v.speed *= 0.90;
      }
    }
  }

  public getPatrolCarPosition(): THREE.Vector3 | null {
    return this.patrolCar ? this.patrolCar.pos : null;
  }

  public getVehicleById(id: string): DrivableVehicle | undefined {
    return this.vehicles.find((v) => v.id === id);
  }

  public setVirtualDriveInput(throttle: number, steer: number, handbrake: boolean, boost: boolean): void {
    this.virtualThrottle = THREE.MathUtils.clamp(throttle, -1, 1);
    this.virtualSteer = THREE.MathUtils.clamp(steer, -1, 1);
    this.virtualHandbrake = handbrake;
    this.virtualBoost = boost;
  }

  public activateNitro(durationSec = 5.0): boolean {
    if (!this.activeVehicle || this.activeVehicle.isFlooded || this.activeVehicle.isDestroyed) return false;
    this.nitroTimer = Math.max(this.nitroTimer, durationSec);
    return true;
  }

  public isNitroActive(): boolean {
    return this.nitroTimer > 0;
  }

  public getNitroTimeLeft(): number {
    return Math.max(0, this.nitroTimer);
  }

  public isPlayerThrottling(): boolean {
    return this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.virtualThrottle > 0.15;
  }

  private sampleBestSurface(x: number, z: number, curY: number): number {
    // 降低向下射线起点至 curY + 0.46，并忽略高于 curY + 0.36 的路缘/花箱/长椅/低墙顶，彻底根治停车翘车头！
    const hit = this.physics.sampleSurfaceBelow(x, z, curY + 0.46, 2.8);
    if (hit !== null && hit <= curY + 0.36) return hit;
    return this.district.sampleDriveSurfaceHeight(x, z);
  }

  /** 底盘支撑高度探测（高起点 + 大量程，避免高速上台阶/进入图书馆 1F 大厅漏掉楼板穿到地下） */
  private sampleFloorSupport(x: number, z: number, curY: number): number {
    const rawHit = this.physics.sampleSurfaceBelow(x, z, curY + 1.35, 5.2);
    const hasRayHit = rawHit !== null && rawHit <= curY + 1.15;
    let y = hasRayHit ? rawHit : this.district.sampleDriveSurfaceHeight(x, z);
    const inLibFloor = x > -36 && x < 36 && z > -36 && z < 14 && curY >= 1.15;
    if (inLibFloor && y < 2.02) {
      y = Math.max(y, 2.02);
    } else if (!inLibFloor && !hasRayHit && !this.isInWaterPolygon(x, z) && this.district.sampleBridgeHeight(x, z) === null) {
      // 仅在未命中真实路面/停车带 Trimesh 时回退至解析路面抬升，避免在道路上叠加双重抬升！
      y = this.district.sampleDriveSurfaceHeight(x, z) + 0.044;
    }
    return y;
  }

  /** 判断 (x,z) 是否位于图书馆整体抬高基座/大台阶外扩范围内（防止 AI 巡逻车撞入地基穿模） */
  private isInLibraryPodium(x: number, z: number): boolean {
    return x > -62.2 && x < 62.2 && z > -37.8 && z < 38.4;
  }

  /** 当通缉升星、巡逻车被卡死或目标跑入馆后/远区时，调度巡逻车至全校最近道路出警点包抄拦截 */
  public dispatchPatrolNear(targetPos: THREE.Vector3, force = false): void {
    const car = this.patrolCar;
    if (!car || car.isPlayerDriven || car.isFlooded) return;
    const targetInLib = targetPos.x > -62 && targetPos.x < 62 && targetPos.z > -38 && targetPos.z < 37.5 && targetPos.y > 0.85;
    const curDist = Math.hypot(car.pos.x - targetPos.x, car.pos.z - targetPos.z);
    if (!force && curDist <= 42 && !targetInLib) {
      this.audio.playSecuritySiren();
      return;
    }

    let chosen: RoadWaypoint | null = null;
    if (targetInLib) {
      // 目标在图书馆抬高平台/室内时，巡逻车停靠南广场开阔地 (0, 44.5) 堵门警戒（绝不撞入台阶中央花坛）
      chosen = curDist > 18 ? { x: 0.0, z: 44.5 } : { x: -28.0, z: 44.0 };
    } else {
      const nodes = this.patrolDispatchNodes.length > 0 ? this.patrolDispatchNodes : (car.route ?? []);
      if (nodes.length === 0) return;

      let bestInRange: RoadWaypoint | null = null;
      let bestInRangeD = Infinity;
      let fallback: RoadWaypoint = nodes[0];
      let fallbackD = Infinity;

      for (const wp of nodes) {
        if (this.isInWaterPolygon(wp.x, wp.z) || this.district.isPointInBuilding(wp.x, wp.z, 1.4)) continue;
        const d = Math.hypot(wp.x - targetPos.x, wp.z - targetPos.z);
        if (d < fallbackD) {
          fallbackD = d;
          fallback = wp;
        }
        if (d >= 18 && d <= 48 && d < bestInRangeD) {
          bestInRangeD = d;
          bestInRange = wp;
        }
      }
      chosen = bestInRange ?? fallback;
    }

    car.pos.set(chosen.x, this.district.sampleDriveSurfaceHeight(chosen.x, chosen.z) + 0.044, chosen.z);
    car.yaw = Math.atan2(targetPos.x - chosen.x, targetPos.z - chosen.z);
    car.pitch = 0;
    car.roll = 0;
    car.speed = 6.0;
    car.parkedByPlayerTimer = 0;
    car.stopTimer = 0;
    this.patrolStuckTimer = 0;
    this.patrolAvoidTimer = 0;
    car.root.position.copy(car.pos);
    car.root.rotation.set(0, car.yaw, 0);
    this.audio.playSecuritySiren();
  }

  private computePitch(x: number, z: number, yaw: number, probeDist = 2.4, refY?: number, speed = 0): number {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const base =
      refY !== undefined
        ? this.sampleBestSurface(x, z, refY)
        : this.district.sampleDriveSurfaceHeight(x, z);

    let hFront =
      refY !== undefined
        ? this.sampleBestSurface(x + fx * probeDist, z + fz * probeDist, refY)
        : this.district.sampleDriveSurfaceHeight(x + fx * probeDist, z + fz * probeDist);
    let hBack =
      refY !== undefined
        ? this.sampleBestSurface(x - fx * probeDist, z - fz * probeDist, refY)
        : this.district.sampleDriveSurfaceHeight(x - fx * probeDist, z - fz * probeDist);

    // 过滤单端突跳（> 0.38m，如误碰到花箱/台阶边缘），回退至平滑地形高度
    if (Math.abs(hFront - base) > 0.38) {
      hFront = this.district.sampleDriveSurfaceHeight(x + fx * probeDist, z + fz * probeDist);
    }
    if (Math.abs(hBack - base) > 0.38) {
      hBack = this.district.sampleDriveSurfaceHeight(x - fx * probeDist, z - fz * probeDist);
    }
    // 停车且地形平坦时强制俯仰归零，双轮稳稳着地
    if (Math.abs(speed) < 0.15 && Math.abs(hFront - hBack) < 0.08) {
      return 0;
    }
    return THREE.MathUtils.clamp(-Math.atan2(hFront - hBack, probeDist * 2), -0.22, 0.22);
  }

  private isInWaterPolygon(x: number, z: number): boolean {
    if (this.district.sampleBridgeHeight(x, z) !== null) return false;
    return this.lakePolys.some((p) => pointInPolygon(x, z, p));
  }

  /** 火箭筒爆炸直接炸毁范围内载具：切换焦黑报废残骸、微倾侧翻、冒黑烟并在 22s 后原地复活；车内玩家必死 */
  public applyExplosionToVehicles(
    center: THREE.Vector3,
    radius: number
  ): { destroyed: { pos: THREE.Vector3; label: string; isPatrol: boolean }[]; playerKilledInVehicle: boolean } {
    const destroyed: { pos: THREE.Vector3; label: string; isPatrol: boolean }[] = [];
    let playerKilledInVehicle = false;

    for (const v of this.vehicles) {
      if (v.isDestroyed || v.kind === 'tank') continue;
      const dist = Math.hypot(v.pos.x - center.x, v.pos.z - center.z, (v.pos.y - center.y) * 0.7);
      if (dist > radius + v.halfLength * 0.65) continue;

      v.isDestroyed = true;
      v.respawnTimer = 22.0;
      v.wreckSmokeTimer = 0;
      v.speed = 0;
      v.roll = (Math.random() > 0.5 ? 1 : -1) * 0.15;
      v.pitch = 0.08;
      v.root.rotation.set(v.pitch, v.yaw, v.roll);

      if (!v.savedMats) {
        const map = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
        v.model.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            map.set(m, m.material);
            m.material = this.wreckCharMat;
          }
        });
        v.savedMats = map;
      }

      if (this.activeVehicle === v) {
        playerKilledInVehicle = true;
      }
      destroyed.push({ pos: v.pos.clone(), label: v.label, isPatrol: Boolean(v.isPatrol) });
    }
    return { destroyed, playerKilledInVehicle };
  }

  public recallVehicle(v: DrivableVehicle): void {
    v.pos.copy(v.spawnPos);
    v.yaw = v.spawnYaw;
    const isTwoW = v.kind === 'bike' || v.kind === 'scooter';
    const sup = this.sampleFourPointSupport(v.pos.x, v.pos.z, v.yaw, v.halfLength, v.halfWidth, v.pos.y + 0.06, isTwoW);
    v.pos.y = sup.y;
    v.pitch = sup.pitch;
    v.roll = sup.roll;
    v.speed = 0;
    v.isFlooded = false;
    v.root.rotation.order = 'YXZ';
    v.root.position.copy(v.pos);
    v.root.rotation.set(v.pitch, v.yaw, v.roll);
  }

  public recallActiveOrNearestFlooded(playerPos: THREE.Vector3): string | null {
    if (this.activeVehicle) {
      const label = this.activeVehicle.label;
      this.recallVehicle(this.activeVehicle);
      return `已将 ${label} 召回岸边停放点`;
    }
    let best: DrivableVehicle | null = null;
    let bestD = 32;
    for (const v of this.vehicles) {
      if (!v.isFlooded) continue;
      const d = Math.hypot(v.pos.x - playerPos.x, v.pos.z - playerPos.z);
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    if (!best) return null;
    this.recallVehicle(best);
    return `已将进水的 ${best.label} 召回岸边`;
  }

  public triggerHorn(v: DrivableVehicle): void {
    if (v.hornCooldown > 0) return;
    v.hornCooldown = 0.45;
    if (v.kind === 'bike') {
      this.audio.playBikeBell();
      this.hornEvents.push({ x: v.pos.x, z: v.pos.z, radius: 11.0, kind: v.kind });
    } else if (v.kind === 'scooter') {
      this.audio.playScooterHorn();
      this.hornEvents.push({ x: v.pos.x, z: v.pos.z, radius: 13.5, kind: v.kind });
    } else if (v.kind === 'bus' || v.kind === 'tank') {
      this.audio.playBusHorn();
      this.hornEvents.push({ x: v.pos.x, z: v.pos.z, radius: v.kind === 'tank' ? 24.0 : 19.0, kind: v.kind });
    } else {
      this.audio.playCarHorn();
      this.hornEvents.push({ x: v.pos.x, z: v.pos.z, radius: 16.0, kind: v.kind });
    }
    if (v.isPlayerDriven) {
      this.onPlayerHorn?.(v.kind, v.pos);
    }
  }

  public pushExternalHornEvent(x: number, z: number, kind: VehicleKind): void {
    const radius = kind === 'bike' ? 11.0 : kind === 'scooter' ? 13.5 : kind === 'tank' ? 24.0 : kind === 'bus' ? 19.0 : 16.0;
    this.hornEvents.push({ x, z, radius, kind });
  }

  public consumeHornEvents(): HornEvent[] {
    if (this.hornEvents.length === 0) return [];
    const copy = this.hornEvents.slice();
    this.hornEvents.length = 0;
    return copy;
  }

  public findNearestEnterable(playerPos: THREE.Vector3): DrivableVehicle | null {
    let best: DrivableVehicle | null = null;
    let bestD = Infinity;
    for (const v of this.vehicles) {
      if (v.isFlooded || v.isDestroyed || v.knockTimer > 0) continue;
      const d = Math.hypot(v.pos.x - playerPos.x, v.pos.z - playerPos.z);
      if (d <= v.enterRadius && d < bestD && Math.abs(v.pos.y - playerPos.y) < 3.2) {
        bestD = d;
        best = v;
      }
    }
    return best;
  }

  public enterVehicle(v: DrivableVehicle, avatar: StudentCharacter): void {
    this.activeVehicle = v;
    v.isPlayerDriven = true;
    v.parkedByPlayerTimer = 0;
    if (v.kind === 'bike' || v.kind === 'scooter') {
      avatar.setPoseMode('cycling');
      avatar.setFirstPersonHidden(false);
    } else {
      avatar.setFirstPersonHidden(true);
    }
  }

  public exitVehicle(avatar: StudentCharacter): { x: number; y: number; z: number; yaw: number } | null {
    const v = this.activeVehicle;
    if (!v) return null;
    v.isPlayerDriven = false;
    v.speed *= 0.2;
    v.roll = 0;
    v.steerAngle = 0;
    v.parkedByPlayerTimer = 12.0;
    this.activeVehicle = null;

    avatar.setPoseMode('normal');
    avatar.setFirstPersonHidden(false);
    avatar.root.rotation.set(0, v.yaw, 0);

    const sideOffset = v.halfWidth + 0.95;
    const sinY = Math.sin(v.yaw);
    const cosY = Math.cos(v.yaw);
    // 按左 → 右 → 后 → 前 → 远处左/右 顺序探测，并用 Rapier 射线确认中间绝无玻璃/墙体/柱子阻挡！
    const candidates: [number, number][] = [
      [v.pos.x + cosY * sideOffset, v.pos.z - sinY * sideOffset],
      [v.pos.x - cosY * sideOffset, v.pos.z + sinY * sideOffset],
      [v.pos.x - sinY * (v.halfLength + 1.0), v.pos.z - cosY * (v.halfLength + 1.0)],
      [v.pos.x + sinY * (v.halfLength + 1.0), v.pos.z + cosY * (v.halfLength + 1.0)],
      [v.pos.x + cosY * (sideOffset + 0.8), v.pos.z - sinY * (sideOffset + 0.8)],
      [v.pos.x - cosY * (sideOffset + 0.8), v.pos.z + sinY * (sideOffset + 0.8)],
    ];

    let ex = v.pos.x;
    let ez = v.pos.z;
    for (const [cx, cz] of candidates) {
      if (
        cx < this.bounds.minX + 1.2 ||
        cx > this.bounds.maxX - 1.2 ||
        cz < this.bounds.minZ + 1.2 ||
        cz > this.bounds.maxZ - 1.2 ||
        this.district.isPointInBuilding(cx, cz, 0.5)
      ) {
        continue;
      }
      const dx = cx - v.pos.x;
      const dz = cz - v.pos.z;
      const dist = Math.hypot(dx, dz) || 1;
      this.tmpRayOrigin.set(v.pos.x, v.pos.y + 0.95, v.pos.z);
      this.tmpRayDir.set(dx / dist, 0, dz / dist);
      const hit = this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, dist + 0.32);
      if (hit !== null) continue; // 中途有墙/玻璃/柱子，跳过此下车点！
      ex = cx;
      ez = cz;
      break;
    }
    const ey = this.sampleFloorSupport(ex, ez, v.pos.y);
    return { x: ex, y: ey, z: ez, yaw: v.yaw };
  }

  /** 多射线宽幅真实物理障碍检测（左/中/右 × 双高度 + 车身侧向防嵌墙） */
  private isPoseBlocked(v: DrivableVehicle, nx: number, nz: number, yaw: number, curY: number): boolean {
    const pad = 0.85;
    if (
      nx < this.bounds.minX + pad ||
      nx > this.bounds.maxX - pad ||
      nz < this.bounds.minZ + pad ||
      nz > this.bounds.maxZ - pad
    ) {
      return true;
    }
    if (this.district.isPointInBuilding(nx, nz, v.halfWidth * 0.72)) {
      return true;
    }
    if (v.isPatrol && !v.isPlayerDriven && curY < 1.35 && this.isInLibraryPodium(nx, nz)) {
      return true;
    }

    const dx = nx - v.pos.x;
    const dz = nz - v.pos.z;
    const moveLen = Math.hypot(dx, dz);
    if (moveLen > 0.002) {
      const mdx = dx / moveLen;
      const mdz = dz / moveLen;
      // 垂直于前进方向的横向向量
      const px = -mdz;
      const pz = mdx;
      const latSpread = Math.max(0.28, v.halfWidth * 0.88);
      const probeDist = v.halfLength * 0.78 + moveLen + 0.16;

      // 提高下层探测射线至 +0.68m 并随俯仰自适应，避免 15~20cm 实体台阶立面被当成垂直砖墙死锁载具；
      // 若命中点正上方可平滑踏上（高度差 ≤ 0.55m），视为可通行楼梯/坡道直接放行！
      const climbSlopeY = THREE.MathUtils.clamp(-Math.sin(v.pitch), -0.30, 0.30);
      for (const hOff of [0.68, 1.24]) {
        for (const lat of [-latSpread, 0, latSpread]) {
          const ox = v.pos.x + px * lat;
          const oz = v.pos.z + pz * lat;
          this.tmpRayOrigin.set(ox, curY + hOff, oz);
          this.tmpRayDir.set(mdx, hOff < 0.9 ? Math.max(0, climbSlopeY * 0.65) : 0, mdz).normalize();
          const hitDist = this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, probeDist);
          // 忽略 toi <= 0.06 的贴墙零距离误报，防止起点紧贴柱/墙时所有方向一起死锁！
          if (hitDist !== null && hitDist > 0.06 && hitDist < probeDist - 0.04) {
            // 进一步检测命中点前方 0.35m 是否为可爬升的楼梯/矮坡踏面（高差 ≤ 0.52m 则绝不卡死）
            if (hOff < 0.9) {
              const checkX = ox + mdx * (hitDist + 0.32);
              const checkZ = oz + mdz * (hitDist + 0.32);
              const stepSurf = this.physics.sampleSurfaceBelow(checkX, checkZ, curY + 0.92, 1.45);
              if (stepSurf !== null && stepSurf <= curY + 0.54 && stepSurf >= curY - 0.45) {
                continue;
              }
            }
            return true;
          }
        }
      }
    }

    // 额外校验新位置左右侧向防嵌：仅当比当前位置更贴近墙/树干时拦截，倒车与打轮脱困永远畅通！
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const sideProbe = v.halfWidth + 0.12;
    for (const s of [-1, 1]) {
      this.tmpRayDir.set(cosY * s, 0, -sinY * s);
      this.tmpRayOrigin.set(v.pos.x, curY + 0.85, v.pos.z);
      const curHit = this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, sideProbe);
      this.tmpRayOrigin.set(nx, curY + 0.85, nz);
      const nextHit = this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, sideProbe);
      if (
        nextHit !== null &&
        nextHit < sideProbe - 0.02 &&
        (curHit === null || nextHit < curHit - 0.015)
      ) {
        return true;
      }
    }
    return false;
  }

  private getVehicleDeckHeight(v: DrivableVehicle, localZ: number): number {
    switch (v.kind) {
      case 'sedan':
        return Math.abs(localZ) > 1.12 ? 0.86 : 1.36;
      case 'suv':
        return localZ > 1.05 ? 1.00 : 1.58;
      case 'tank':
        return Math.abs(localZ) > 1.45 ? 1.22 : 2.02;
      case 'bus':
        return 2.86;
      case 'scooter':
      case 'bike':
        return 0.90;
      default:
        return 1.35;
    }
  }

  public resolvePedestrianCollision(
    playerPos: THREE.Vector3,
    playerRadius = 0.36,
    verticalVel = 0,
    dt = 0.016
  ): { roofY: number | null; carryDx: number; carryDz: number } {
    let bestRoofY: number | null = null;
    let carryDx = 0;
    let carryDz = 0;

    for (const v of this.vehicles) {
      const dx = playerPos.x - v.pos.x;
      const dz = playerPos.z - v.pos.z;
      const sinY = Math.sin(v.yaw);
      const cosY = Math.cos(v.yaw);
      const localZ = dx * sinY + dz * cosY;
      const localX = dx * cosY - dz * sinY;

      // 优先检测是否可落在车顶 / 引擎盖 / 炮塔顶（或凌空越过车顶）
      const deckLocalH = this.getVehicleDeckHeight(v, localZ);
      const roofY = v.pos.y + deckLocalH;
      if (playerPos.y > roofY + 1.2 || playerPos.y < v.pos.y - 1.5) continue;

      const onTopX = Math.abs(localX) < v.halfWidth + 0.18;
      const onTopZ = Math.abs(localZ) < v.halfLength + 0.18;
      if (onTopX && onTopZ) {
        if (playerPos.y >= roofY - 0.42 && verticalVel <= 0.8) {
          if (bestRoofY === null || roofY > bestRoofY) {
            bestRoofY = roofY;
            carryDx = sinY * v.speed * dt;
            carryDz = cosY * v.speed * dt;
          }
          continue;
        }
        if (playerPos.y >= roofY - 0.12) {
          // 空中越过车顶时不产生水平空气墙推开
          continue;
        }
      }

      const limX = v.halfWidth + playerRadius;
      const limZ = v.halfLength + playerRadius;
      if (playerPos.y < roofY - 0.42 && Math.abs(localX) < limX && Math.abs(localZ) < limZ) {
        // AI 行驶车辆车头碰擦玩家时：强制让玩家向侧方闪避，车辆立刻急刹并进入礼让冷却，杜绝粘撞拖行！
        if (!v.isPlayerDriven && v.speed > 1.2 && localZ > v.halfLength * 0.45) {
          const sideX = localX >= 0 ? limX + 0.22 : -(limX + 0.22);
          playerPos.x = v.pos.x + sideX * cosY + localZ * sinY;
          playerPos.z = v.pos.z - sideX * sinY + localZ * cosY;
          if (v.speed > 3.2) {
            this.audio.playImpactThud(Math.min(0.85, v.speed / 10));
            this.onWallCrash?.(0.14);
            this.onPlayerDamaged?.(12, `被 ${v.label} 碰擦`);
          }
          v.speed = 0;
          v.yieldCooldown = 2.4;
          v.isBraking = true;
          continue;
        }
        const penX = limX - Math.abs(localX);
        const penZ = limZ - Math.abs(localZ);
        let nx = localX;
        let nz = localZ;
        if (penX < penZ) nx = localX >= 0 ? limX : -limX;
        else nz = localZ >= 0 ? limZ : -limZ;
        playerPos.x = v.pos.x + nx * cosY + nz * sinY;
        playerPos.z = v.pos.z - nx * sinY + nz * cosY;
      }
    }

    return { roofY: bestRoofY, carryDx, carryDz };
  }

  public getSnapshots(): VehicleSnapshot[] {
    return this.vehicles.map((v) => ({
      id: v.id,
      kind: v.kind,
      label: v.label,
      x: v.pos.x,
      y: v.pos.y,
      z: v.pos.z,
      vx: Math.sin(v.yaw) * v.speed,
      vz: Math.cos(v.yaw) * v.speed,
      yaw: v.yaw,
      speed: v.speed,
      radius: v.colliderRadius,
      halfWidth: v.halfWidth,
      halfLength: v.halfLength,
      isPlayerDriven: v.isPlayerDriven,
      isFlooded: v.isFlooded,
    }));
  }

  private updateBicycleParts(v: DrivableVehicle, dt: number): void {
    const wheelR = 0.32;
    v.wheelAngle += (v.speed / wheelR) * dt;
    v.pedalPhase += (v.speed / 0.55) * dt;
    if (v.frontWheel) v.frontWheel.rotation.x = v.wheelAngle;
    if (v.rearWheel) v.rearWheel.rotation.x = v.wheelAngle;
    if (v.crankGroup) v.crankGroup.rotation.x = v.pedalPhase;
    if (v.frontFork) v.frontFork.rotation.y = v.steerAngle;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    avatar: StudentCharacter,
    isFirstPerson: boolean,
    npcPositions: THREE.Vector3[] = [],
    stopAtCrosswalk = false
  ): void {
    const safeDt = Math.min(dt, 0.05);
    this.patrolFlashTimer += safeDt;
    if (this.patrolSirenCooldown > 0) this.patrolSirenCooldown -= safeDt;
    if (this.patrolRedispCooldown > 0) this.patrolRedispCooldown -= safeDt;
    if (this.skidCooldown > 0) this.skidCooldown -= safeDt;
    if (this.nitroTimer > 0) this.nitroTimer = Math.max(0, this.nitroTimer - safeDt);
    if (this.nitroEmitCooldown > 0) this.nitroEmitCooldown -= safeDt;

    // 更新轮胎青烟粒子
    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const s = this.smokePuffs[i];
      s.life -= safeDt;
      s.mesh.position.y += s.vy * safeDt;
      s.mesh.scale.multiplyScalar(1 + safeDt * 1.9);
      if (s.life <= 0) {
        this.group.remove(s.mesh);
        this.smokePuffs.splice(i, 1);
      }
    }

    // 共享前照灯 SpotLight 跟随玩家当前驾驶载具
    if (this.activeVehicle && !this.activeVehicle.isFlooded && this.activeVehicle.kind !== 'bike') {
      const av = this.activeVehicle;
      const fx = Math.sin(av.yaw);
      const fz = Math.cos(av.yaw);
      this.headSpot.visible = this.lightLevel !== 'day';
      this.headSpot.intensity = this.lightLevel === 'night' ? 110 : 40;
      this.headSpot.position.set(av.pos.x + fx * av.halfLength, av.pos.y + 1.05, av.pos.z + fz * av.halfLength);
      this.headSpotTarget.position.set(av.pos.x + fx * 22, av.pos.y - 0.6, av.pos.z + fz * 22);
    } else {
      this.headSpot.visible = false;
    }

    this.aiFrameSeq = (this.aiFrameSeq + 1) % 3;
    for (let vIdx = 0; vIdx < this.vehicles.length; vIdx++) {
      const v = this.vehicles[vIdx];
      const dxV = v.pos.x - playerPos.x;
      const dzV = v.pos.z - playerPos.z;
      const vDistSq = dxV * dxV + dzV * dzV;
      const keepPatrol = Boolean(v.isPatrol && this.wantedLevel > 0);
      if (!v.isPlayerDriven) {
        const showV = keepPatrol || vDistSq <= this.cullDistSq;
        if (v.root.visible !== showV) v.root.visible = showV;
      } else if (!v.root.visible) {
        v.root.visible = true;
      }
      // 动态按距离开关车辆实时阴影（仅状态切换时遍历网格，平时零开销）
      const wantVehShadow =
        v.root.visible &&
        this.shadowDistSq > 0 &&
        (v.isPlayerDriven || vDistSq <= this.shadowDistSq) &&
        (this.qualityTier === 'ultra' || v.kind !== 'bus');
      if (this.vehShadowState.get(v) !== wantVehShadow) {
        this.vehShadowState.set(v, wantVehShadow);
        v.root.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = wantVehShadow;
        });
      }
      // 远距 AI 车降频更新（流畅档 >75m 即 1/3 降频，其余档 >140m 降频，大幅削减看不见的车辆循环开销）
      const farThresh = this.qualityTier === 'low' ? 75 : 140;
      const isFarAi = !v.isPlayerDriven && !keepPatrol && !v.isDestroyed && v.knockTimer <= 0 && vDistSq > farThresh * farThresh;
      if (isFarAi && (this.aiFrameSeq + vIdx) % 3 !== 0) {
        continue;
      }
      const vehDt = isFarAi ? Math.min(0.12, safeDt * 3) : safeDt;
      if (v.hornCooldown > 0) v.hornCooldown -= vehDt;
      if (v.yieldCooldown > 0) v.yieldCooldown -= vehDt;
      if (v.aiHornCooldown > 0) v.aiHornCooldown -= vehDt;
      if (v.splashTimer > 0) v.splashTimer -= vehDt;
      if (v.aiRiderMesh) {
        v.aiRiderMesh.visible = !v.isPlayerDriven && !v.isFlooded && v.parkedByPlayerTimer <= 0;
      }

      // 保卫处巡逻车红蓝双色交替爆闪警灯
      if (v.isPatrol && v.sirenBarLeft && v.sirenBarRight) {
        const chasing = this.wantedLevel > 0 && !v.isPlayerDriven && !v.isFlooded;
        const flashRate = this.wantedLevel >= 3 ? 34 : 18;
        const flashA = Math.sin(this.patrolFlashTimer * flashRate) > 0;
        if (chasing) {
          v.sirenBarLeft.emissiveIntensity = flashA ? (this.wantedLevel >= 3 ? 7.2 : 5.2) : 0.3;
          v.sirenBarRight.emissiveIntensity = flashA ? 0.3 : (this.wantedLevel >= 3 ? 7.2 : 5.2);
        } else {
          v.sirenBarLeft.emissiveIntensity = flashA ? 1.0 : 0.25;
          v.sirenBarRight.emissiveIntensity = flashA ? 0.25 : 1.0;
        }
      }

      if (v.isDestroyed) {
        v.respawnTimer -= safeDt;
        v.wreckSmokeTimer -= safeDt;
        if (v.wreckSmokeTimer <= 0 && this.smokePuffs.length < 48) {
          v.wreckSmokeTimer = 0.35;
          const puff = new THREE.Mesh(this.smokeGeo, this.smokeMat);
          puff.position.set(
            v.pos.x + (Math.random() - 0.5) * 0.8,
            v.pos.y + 1.3,
            v.pos.z + (Math.random() - 0.5) * 0.8
          );
          puff.scale.setScalar(2.4);
          this.group.add(puff);
          this.smokePuffs.push({ mesh: puff, life: 1.4, vy: 2.8 + Math.random() * 1.2 });
        }
        if (v.respawnTimer <= 0) {
          if (v.savedMats) {
            for (const [mesh, mat] of v.savedMats.entries()) {
              mesh.material = mat;
            }
            v.savedMats = undefined;
          }
          v.isDestroyed = false;
          this.recallVehicle(v);
        }
        continue;
      }

      if (v.knockCooldown > 0) v.knockCooldown = Math.max(0, v.knockCooldown - safeDt);
      if (v.knockTimer > 0) {
        if (v.aiRiderMesh) v.aiRiderMesh.visible = false;
        v.knockVel.y -= 17.5 * safeDt;
        const nx = v.pos.x + v.knockVel.x * safeDt;
        const nz = v.pos.z + v.knockVel.z * safeDt;
        if (this.isPoseBlocked(v, nx, nz, v.yaw, v.pos.y)) {
          v.knockVel.x *= -0.35;
          v.knockVel.z *= -0.35;
        } else {
          v.pos.x = nx;
          v.pos.z = nz;
        }
        v.pos.x = THREE.MathUtils.clamp(v.pos.x, this.bounds.minX + 2, this.bounds.maxX - 2);
        v.pos.z = THREE.MathUtils.clamp(v.pos.z, this.bounds.minZ + 2, this.bounds.maxZ - 2);
        v.pos.y += v.knockVel.y * safeDt;
        const floorY = this.district.sampleDriveSurfaceHeight(v.pos.x, v.pos.z) + (v.kind === 'bike' ? 0.14 : 0.22);
        if (v.pos.y <= floorY) {
          v.pos.y = floorY;
          if (v.knockVel.y < -2.2) {
            v.knockVel.y = -v.knockVel.y * 0.34;
            v.knockVel.x *= 0.62;
            v.knockVel.z *= 0.62;
            this.audio.playImpactThud(0.32);
          } else {
            v.knockVel.y = 0;
            const drag = Math.exp(-5.5 * safeDt);
            v.knockVel.x *= drag;
            v.knockVel.z *= drag;
            v.knockAngVel.multiplyScalar(Math.exp(-6 * safeDt));
            const restRoll = v.roll >= 0 ? 1.38 : -1.38;
            v.roll = THREE.MathUtils.lerp(v.roll, restRoll, Math.min(1, safeDt * 6));
            v.pitch = THREE.MathUtils.lerp(v.pitch, 0, Math.min(1, safeDt * 6));
          }
        } else {
          v.pitch += v.knockAngVel.x * safeDt;
          v.yaw += v.knockAngVel.y * safeDt;
          v.roll += v.knockAngVel.z * safeDt;
        }
        v.root.position.copy(v.pos);
        v.root.rotation.set(v.pitch, v.yaw, v.roll);
        v.knockTimer -= safeDt;
        if (v.knockTimer <= 0) {
          v.knockTimer = 0;
          v.knockVel.set(0, 0, 0);
          v.knockAngVel.set(0, 0, 0);
          v.speed = 0;
          v.pitch = 0;
          v.roll = 0;
          v.pos.y = this.district.sampleDriveSurfaceHeight(v.pos.x, v.pos.z) + 0.04;
          v.root.position.copy(v.pos);
          v.root.rotation.set(0, v.yaw, 0);
        }
        continue;
      }

      if (v.isPlayerDriven) {
        this.updatePlayerDriven(v, safeDt);
        if (v.kind === 'bike' || v.kind === 'scooter') {
          this.updateBicycleParts(v, safeDt);
          avatar.setFirstPersonHidden(isFirstPerson);
          if (!isFirstPerson) {
            // 小电驴坐姿双脚稳放踏板不乱蹬
            avatar.updateCyclingPose(safeDt, v.root, v.kind === 'scooter' ? 0.35 : v.pedalPhase, v.steerAngle, v.kind === 'scooter' ? 0 : v.speed);
          }
        } else if (v.kind === 'sleigh') {
          // 驯鹿雪橇车：奔跑时双驯鹿欢快跃动起伏，主角（圣诞老人）清晰可见地安坐于绯红丝绒座椅上驾驭！
          if (v.reindeerTeamNode) {
            const spdRatio = Math.min(1.3, Math.abs(v.speed) / 14.0);
            v.reindeerRunPhase = (v.reindeerRunPhase ?? 0) + safeDt * (2.6 + spdRatio * 10.5);
            const ph = v.reindeerRunPhase;
            v.reindeerTeamNode.position.y = Math.abs(Math.sin(ph)) * (0.02 + spdRatio * 0.14);
            v.reindeerTeamNode.rotation.x = Math.sin(ph * 2.0) * (0.015 + spdRatio * 0.085);
            v.reindeerTeamNode.rotation.y = v.steerAngle * 0.35;
          }
          avatar.setFirstPersonHidden(isFirstPerson);
          if (!isFirstPerson) {
            v.root.updateMatrixWorld(true);
            const seatWorld = new THREE.Vector3(0, 0.98, -0.84).applyMatrix4(v.root.matrixWorld);
            const floorWorld = new THREE.Vector3(0, 0.64, -0.50).applyMatrix4(v.root.matrixWorld);
            avatar.updateSittingPose(seatWorld.x, seatWorld.y, seatWorld.z, floorWorld.y, v.yaw, v.reindeerRunPhase ?? 0);
          } else {
            avatar.root.position.copy(v.pos);
            avatar.root.rotation.y = v.yaw;
          }
        } else {
          avatar.root.position.copy(v.pos);
          avatar.root.rotation.y = v.yaw;
          avatar.setFirstPersonHidden(true);
        }
      } else if (v.isFlooded) {
        const floorY = this.district.sampleGroundHeight(v.pos.x, v.pos.z);
        v.pos.y = THREE.MathUtils.lerp(v.pos.y, floorY, Math.min(1, safeDt * 1.4));
        v.speed *= Math.exp(-5 * safeDt);
        v.root.position.copy(v.pos);
      } else if (v.isPatrol && this.wantedLevel > 0 && this.chaseTarget) {
        this.updatePatrolChase(v, this.chaseTarget, safeDt);
      } else if (v.route && v.route.length > 1) {
        if (v.parkedByPlayerTimer > 0) {
          v.parkedByPlayerTimer -= safeDt;
          const distToPlayer = Math.hypot(v.pos.x - playerPos.x, v.pos.z - playerPos.z);
          if (distToPlayer < 26) v.parkedByPlayerTimer = Math.max(v.parkedByPlayerTimer, 4.0);
          v.speed = THREE.MathUtils.lerp(v.speed, 0, Math.min(1, safeDt * 6));
          v.isBraking = true;
          if (v.brakeLightMat) {
            v.brakeLightMat.emissiveIntensity = this.lightLevel === 'night' ? 1.0 : 0.25;
          }
        } else {
          this.updateAiBus(v, safeDt, playerPos, npcPositions, stopAtCrosswalk);
        }
      } else {
        if (
          Math.abs(v.speed) < 0.01 &&
          Math.abs(v.roll) < 0.002 &&
          Math.abs(v.steerAngle) < 0.002 &&
          Math.abs(v.pitch) < 0.002
        ) {
          continue;
        }
        v.speed *= Math.exp(-6 * safeDt);
        if (Math.abs(v.speed) < 0.05) v.speed = 0;
        const targetPitch = this.computePitch(v.pos.x, v.pos.z, v.yaw, v.kind === 'bike' ? 0.85 : 2.2, v.pos.y, 0);
        v.pitch = THREE.MathUtils.lerp(v.pitch, targetPitch, Math.min(1, safeDt * 10));
        v.roll = THREE.MathUtils.lerp(v.roll, 0, Math.min(1, safeDt * 8));
        v.steerAngle = THREE.MathUtils.lerp(v.steerAngle, 0, Math.min(1, safeDt * 10));
        v.root.rotation.set(v.pitch, v.yaw, v.roll);
        if (v.kind === 'bike' && v.frontFork) v.frontFork.rotation.y = v.steerAngle;
      }
    }

    // 载具间精确 2D OBB（分离轴定理 SAT）防穿模分离（跳过双双不可见且静止的远距车辆）
    for (let i = 0; i < this.vehicles.length; i++) {
      const a = this.vehicles[i];
      for (let j = i + 1; j < this.vehicles.length; j++) {
        const b = this.vehicles[j];
        if (!a.root.visible && !b.root.visible && !a.route && !b.route) continue;
        this.resolveVehicleObbPair(a, b);
      }
    }
  }

  /** 精确 2D OBB 分离轴定理（SAT）载具间碰撞分离 + 真实质量悬殊撞飞抛物线物理 */
  private resolveVehicleObbPair(a: DrivableVehicle, b: DrivableVehicle): void {
    if (a.knockTimer > 0 || b.knockTimer > 0) return;
    if (Math.abs(a.pos.y - b.pos.y) >= 2.6) return;
    const dx = b.pos.x - a.pos.x;
    const dz = b.pos.z - a.pos.z;
    const maxR = a.halfLength + b.halfLength + 1.5;
    if (dx * dx + dz * dz > maxR * maxR) return;

    const aFx = Math.sin(a.yaw);
    const aFz = Math.cos(a.yaw);
    const aRx = aFz;
    const aRz = -aFx;
    const bFx = Math.sin(b.yaw);
    const bFz = Math.cos(b.yaw);
    const bRx = bFz;
    const bRz = -bFx;

    const aw = a.halfWidth + 0.08;
    const al = a.halfLength + 0.14;
    const bw = b.halfWidth + 0.08;
    const bl = b.halfLength + 0.14;

    const axes: [number, number][] = [
      [aRx, aRz],
      [aFx, aFz],
      [bRx, bRz],
      [bFx, bFz],
    ];

    let minOverlap = Infinity;
    let mtvX = 0;
    let mtvZ = 0;

    for (const [ax, az] of axes) {
      const distProj = Math.abs(dx * ax + dz * az);
      const rA = Math.abs(aRx * ax + aRz * az) * aw + Math.abs(aFx * ax + aFz * az) * al;
      const rB = Math.abs(bRx * ax + bRz * az) * bw + Math.abs(bFx * ax + bFz * az) * bl;
      const overlap = rA + rB - distProj;
      if (overlap <= 0) return;
      if (overlap < minOverlap) {
        minOverlap = overlap;
        mtvX = ax;
        mtvZ = az;
      }
    }

    // 保证最小分离向量指向 a -> b
    if (dx * mtvX + dz * mtvZ < 0) {
      mtvX = -mtvX;
      mtvZ = -mtvZ;
    }

    // 质量悬殊碰撞（轿车/SUV/公交撞单车或小电驴、小电驴撞单车）：直接把轻车撞飞翻滚，重车流畅驶过不刹死！
    const massRatio = Math.max(a.mass, b.mass) / Math.min(a.mass, b.mass);
    if (massRatio >= 4.0) {
      const heavy = a.mass >= b.mass ? a : b;
      const light = heavy === a ? b : a;
      const outSign = heavy === a ? 1 : -1;
      const nx = mtvX * outSign;
      const nz = mtvZ * outSign;
      const heavySpd = Math.abs(heavy.speed);

      if (!light.isPlayerDriven && heavySpd > 2.4 && light.knockCooldown <= 0) {
        const hDirX = Math.sin(heavy.yaw) * (heavy.speed >= 0 ? 1 : -1);
        const hDirZ = Math.cos(heavy.yaw) * (heavy.speed >= 0 ? 1 : -1);
        const scatter = (Math.random() - 0.5) * 0.5;
        let dirX = hDirX * 0.70 + nx * 0.30 + (-hDirZ) * scatter;
        let dirZ = hDirZ * 0.70 + nz * 0.30 + hDirX * scatter;
        const dLen = Math.hypot(dirX, dirZ) || 1;
        dirX /= dLen;
        dirZ /= dLen;

        const launchH = THREE.MathUtils.clamp(heavySpd * (light.kind === 'bike' ? 1.18 : 0.88), 5.8, 17.0);
        const launchY = THREE.MathUtils.clamp(2.9 + heavySpd * (light.kind === 'bike' ? 0.28 : 0.19), 3.1, 6.8);
        light.knockVel.set(dirX * launchH, launchY, dirZ * launchH);
        light.knockAngVel.set(
          (Math.random() - 0.5) * 6.5,
          (Math.random() > 0.5 ? 1 : -1) * (4.5 + Math.random() * 4.0),
          (Math.random() > 0.5 ? 1 : -1) * (6.0 + Math.random() * 4.5)
        );
        light.knockTimer = 4.6;
        light.knockCooldown = 1.2;
        light.speed = 0;
        if (light.aiRiderMesh) light.aiRiderMesh.visible = false;
        light.pos.x += nx * (minOverlap + 0.35);
        light.pos.y += 0.12;
        light.pos.z += nz * (minOverlap + 0.35);
        light.root.position.copy(light.pos);

        heavy.speed *= light.kind === 'bike' ? 0.94 : 0.86;
        if (heavy.isPlayerDriven) {
          this.audio.playImpactThud(Math.min(1.15, heavySpd / 10));
          this.onWallCrash?.(0.11);
        }
        return;
      }

      if (!light.isPlayerDriven) {
        // 低速推挤：轻车大比例让开，重车不刹死
        const pushT = Math.min(minOverlap, 2.2);
        light.pos.x += nx * pushT * 0.94;
        light.pos.z += nz * pushT * 0.94;
        heavy.pos.x -= nx * pushT * 0.06;
        heavy.pos.z -= nz * pushT * 0.06;
        light.root.position.copy(light.pos);
        heavy.root.position.copy(heavy.pos);
        heavy.speed *= 0.94;
        return;
      }

      // 玩家骑轻车被重车撞击
      const pushT = Math.min(minOverlap, 2.2);
      light.pos.x += nx * pushT * 0.92;
      light.pos.z += nz * pushT * 0.92;
      heavy.pos.x -= nx * pushT * 0.08;
      heavy.pos.z -= nz * pushT * 0.08;
      light.root.position.copy(light.pos);
      heavy.root.position.copy(heavy.pos);
      light.speed *= 0.45;
      if (Math.abs(heavy.speed - light.speed) > 2.5) {
        this.audio.playImpactThud(Math.min(1.1, Math.abs(heavy.speed - light.speed) / 10));
        this.onWallCrash?.(0.18);
      }
      return;
    }

    const pushTotal = Math.min(minOverlap, 2.2);
    const bothAi = !a.isPlayerDriven && !b.isPlayerDriven;
    const isScooterVsBig = bothAi && (a.kind === 'scooter') !== (b.kind === 'scooter');
    const inDeadlockBreak = bothAi && (a.overrideGoTimer > 0 || b.overrideGoTimer > 0 || isScooterVsBig);

    const invA = 1 / a.mass;
    const invB = 1 / b.mass;
    let wA = invA / (invA + invB);
    if (isScooterVsBig) {
      // 小电驴遇汽车/公交时，轻车让出绝大多数推离权重，丝滑贴边错车不互锁
      wA = a.kind === 'scooter' ? 0.88 : 0.12;
    }
    const wB = 1 - wA;
    // AI 对 AI 错车分离走纯 O(1) JS 边界/建筑/水域判定，彻底消除双车擦肩时每帧 24 次 Rapier WASM 射线引发的阵发卡顿！
    const canMoveVehicle = (v: DrivableVehicle, tx: number, tz: number): boolean => {
      if (bothAi) {
        if (tx < this.bounds.minX + 1 || tx > this.bounds.maxX - 1 || tz < this.bounds.minZ + 1 || tz > this.bounds.maxZ - 1) {
          return false;
        }
        return !this.district.isPointInBuilding(tx, tz, v.halfWidth * 0.72) && !this.isInWaterPolygon(tx, tz);
      }
      return !this.isPoseBlocked(v, tx, tz, v.yaw, v.pos.y);
    };
    const canA = canMoveVehicle(a, a.pos.x - mtvX * pushTotal * wA, a.pos.z - mtvZ * pushTotal * wA);
    const canB = canMoveVehicle(b, b.pos.x + mtvX * pushTotal * wB, b.pos.z + mtvZ * pushTotal * wB);

    if (canA && canB) {
      a.pos.x -= mtvX * pushTotal * wA;
      a.pos.z -= mtvZ * pushTotal * wA;
      b.pos.x += mtvX * pushTotal * wB;
      b.pos.z += mtvZ * pushTotal * wB;
    } else if (canA) {
      a.pos.x -= mtvX * pushTotal;
      a.pos.z -= mtvZ * pushTotal;
    } else if (canB) {
      b.pos.x += mtvX * pushTotal;
      b.pos.z += mtvZ * pushTotal;
    }

    // AI 错车/破锁滑移：给轻车或破锁车沿自身右手侧轻轻滑出 0.28m，严禁双双清零锁死！
    if (inDeadlockBreak) {
      const slider = isScooterVsBig ? (a.kind === 'scooter' ? a : b) : a.tieBreakOffset <= b.tieBreakOffset ? a : b;
      const rightX = -Math.cos(slider.yaw);
      const rightZ = Math.sin(slider.yaw);
      const sx = slider.pos.x + rightX * 0.28;
      const sz = slider.pos.z + rightZ * 0.28;
      if (canMoveVehicle(slider, sx, sz)) {
        slider.pos.x = sx;
        slider.pos.z = sz;
      }
      if (a.overrideGoTimer > 0) a.speed = Math.max(a.speed, 2.0);
      if (b.overrideGoTimer > 0) b.speed = Math.max(b.speed, 2.0);
    }

    a.root.position.copy(a.pos);
    b.root.position.copy(b.pos);

    if (!inDeadlockBreak) {
      const aIntoB = (aFx * mtvX + aFz * mtvZ) * a.speed > 0.2;
      const bIntoA = (bFx * -mtvX + bFz * -mtvZ) * b.speed > 0.2;
      if (bothAi && aIntoB && bIntoA) {
        // 普通 AI 迎头轻触时仅让较慢/较后一方短暂让行，绝不同时锁死双方
        const yielder = a.speed < b.speed || (a.speed === b.speed && a.tieBreakOffset > b.tieBreakOffset) ? a : b;
        yielder.speed = 0;
        yielder.yieldCooldown = Math.max(yielder.yieldCooldown, 0.65);
      } else {
        if (aIntoB && !a.isPlayerDriven) {
          a.speed = 0;
          a.yieldCooldown = Math.max(a.yieldCooldown, bothAi ? 0.6 : 1.4);
        }
        if (bIntoA && !b.isPlayerDriven) {
          b.speed = 0;
          b.yieldCooldown = Math.max(b.yieldCooldown, bothAi ? 0.6 : 1.4);
        }
      }
    }
    const relSpeed = Math.abs(a.speed - b.speed);
    if (relSpeed > 3.5 && (a.isPlayerDriven || b.isPlayerDriven)) {
      this.audio.playImpactThud(relSpeed / 12);
    }
    if (a.isPlayerDriven) a.speed *= a.mass >= b.mass ? 0.78 : 0.62;
    if (b.isPlayerDriven) b.speed *= b.mass >= a.mass ? 0.78 : 0.62;
  }

  private updatePlayerDriven(v: DrivableVehicle, dt: number): void {
    const inWater = this.isInWaterPolygon(v.pos.x, v.pos.z);
    const localWaterY = inWater ? this.district.sampleWaterYAt(v.pos.x, v.pos.z) : this.district.waterY;
    const waterDepth = inWater ? Math.max(0, localWaterY - v.pos.y) : 0;
    const floodLimit = v.kind === 'bike' ? 0.65 : 0.90;

    // 涉水熄火判定（仍保留缓慢惯性与下沉）
    if (inWater && waterDepth > floodLimit && !v.isFlooded) {
      v.isFlooded = true;
      this.splash.emitSplash(v.pos.x, localWaterY, v.pos.z, v.kind === 'bus' ? 2.4 : 1.7);
      this.audio.playWaterSplash(1.4);
    }

    const rawThrottle =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) +
      this.virtualThrottle;
    const rawSteer =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) +
      this.virtualSteer;
    const throttle = v.isFlooded ? 0 : THREE.MathUtils.clamp(rawThrottle, -1, 1);
    const steer = v.isFlooded ? 0 : THREE.MathUtils.clamp(rawSteer, -1, 1);
    const handbrake = this.keys.has('Space') || this.virtualHandbrake;
    const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.virtualBoost;
    const nitroOn = this.nitroTimer > 0 && !v.isFlooded;

    const waterDrag = waterDepth > 0.12 ? 0.58 : 1.0;
    const speedMult = nitroOn ? 1.48 : boost ? 1.15 : 1.0;
    const accelMult = nitroOn ? 1.55 : 1.0;
    const topSpeed = v.maxSpeed * speedMult * waterDrag;

    if (nitroOn && throttle > 0.1 && this.nitroEmitCooldown <= 0 && this.smokePuffs.length < 48) {
      this.nitroEmitCooldown = 0.05;
      const sinY = Math.sin(v.yaw);
      const cosY = Math.cos(v.yaw);
      const flame = new THREE.Mesh(this.smokeGeo, this.nitroMat);
      flame.position.set(
        v.pos.x - sinY * (v.halfLength + 0.18),
        v.pos.y + (v.kind === 'bike' || v.kind === 'scooter' ? 0.35 : 0.45),
        v.pos.z - cosY * (v.halfLength + 0.18)
      );
      flame.scale.setScalar(0.9);
      this.group.add(flame);
      this.smokePuffs.push({ mesh: flame, life: 0.24, vy: 0.4 });
    }

    if (handbrake || v.isFlooded) {
      v.speed *= Math.exp(-(v.isFlooded ? 4.2 : 7.5) * dt);
    } else if (throttle > 0) {
      v.speed = Math.min(topSpeed, v.speed + v.accel * accelMult * waterDrag * Math.max(0.35, throttle) * dt);
    } else if (throttle < 0) {
      if (v.speed > 0.6) v.speed = Math.max(0, v.speed - v.accel * 1.75 * dt);
      else v.speed = Math.max(-v.maxReverse * waterDrag, v.speed - v.accel * 0.7 * dt);
    } else {
      v.speed *= Math.exp(-(v.kind === 'bike' ? 2.1 : 1.45) * dt);
      if (Math.abs(v.speed) < 0.08) v.speed = 0;
    }

    // 动态红色刹车灯反馈
    const isBraking = handbrake || throttle < 0;
    if (v.brakeLightMat) {
      v.brakeLightMat.emissiveIntensity = isBraking ? 4.2 : this.lightLevel === 'night' ? 1.1 : 0.35;
    }

    // 真实悬挂加减速点头/蹲尾物理
    const accel = (v.speed - v.prevSpeed) / Math.max(0.008, dt);
    v.prevSpeed = v.speed;
    const targetAccelPitch = THREE.MathUtils.clamp(-accel * 0.0032, -0.055, 0.055);
    v.accelPitch = THREE.MathUtils.lerp(v.accelPitch, targetAccelPitch, Math.min(1, dt * 10));

    // 漂移轮胎印与青烟（四轮车高速手刹或急转）
    if (
      v.kind !== 'bike' &&
      !inWater &&
      Math.abs(v.speed) > 6.2 &&
      (handbrake || Math.abs(steer) > 0.5) &&
      this.skidCooldown <= 0
    ) {
      this.skidCooldown = 0.06;
      const sinY = Math.sin(v.yaw);
      const cosY = Math.cos(v.yaw);
      for (const side of [-1, 1]) {
        const wx = v.pos.x - sinY * (v.halfLength * 0.62) + cosY * side * (v.halfWidth * 0.74);
        const wz = v.pos.z - cosY * (v.halfLength * 0.62) - sinY * side * (v.halfWidth * 0.74);
        const wy = this.sampleBestSurface(wx, wz, v.pos.y) + 0.05;
        const mark = new THREE.Mesh(this.skidGeo, this.skidMat);
        mark.position.set(wx, wy, wz);
        mark.rotation.y = v.yaw;
        this.group.add(mark);
        this.skidMarks.push(mark);
        if (this.skidMarks.length > 80) {
          const old = this.skidMarks.shift()!;
          this.group.remove(old);
        }
        if (handbrake && this.smokePuffs.length < 36) {
          const puff = new THREE.Mesh(this.smokeGeo, this.smokeMat);
          puff.position.set(wx, wy + 0.18, wz);
          this.group.add(puff);
          this.smokePuffs.push({ mesh: puff, life: 0.65, vy: 1.2 + Math.random() * 0.6 });
        }
      }
    }

    // 平滑更新前叉车把转向角
    const targetSteerAngle = steer * (v.kind === 'bike' ? 0.42 : 0.35);
    v.steerAngle = THREE.MathUtils.lerp(v.steerAngle, targetSteerAngle, Math.min(1, dt * 10));

    const speedFactor = THREE.MathUtils.clamp(Math.abs(v.speed) / 4.0, 0.0, 1.0);
    const steerSign = v.speed >= -0.1 ? 1 : -1;
    const driftBonus = handbrake && Math.abs(v.speed) > 4.0 ? 1.45 : 1.0;
    if (v.kind === 'tank') {
      // 履带式坦克支持原地转向（中性转向）
      const tankTurnFactor = Math.max(0.75, speedFactor);
      v.yaw += steer * v.turnRate * tankTurnFactor * steerSign * dt;
    } else if (speedFactor > 0.04) {
      v.yaw += steer * v.turnRate * driftBonus * speedFactor * steerSign * dt;
    }

    const dx = Math.sin(v.yaw) * v.speed * dt;
    const dz = Math.cos(v.yaw) * v.speed * dt;
    const nx = v.pos.x + dx;
    const nz = v.pos.z + dz;

    if (!this.isPoseBlocked(v, nx, nz, v.yaw, v.pos.y)) {
      v.pos.x = nx;
      v.pos.z = nz;
    } else if (!this.isPoseBlocked(v, nx, v.pos.z, v.yaw, v.pos.y)) {
      v.pos.x = nx;
      v.speed *= 0.68;
    } else if (!this.isPoseBlocked(v, v.pos.x, nz, v.yaw, v.pos.y)) {
      v.pos.z = nz;
      v.speed *= 0.68;
    } else {
      if (Math.abs(v.speed) > 4.0) {
        this.audio.playImpactThud(Math.abs(v.speed) / 14);
        this.onWallCrash?.(Math.min(0.28, Math.abs(v.speed) / 48));
        if (Math.abs(v.speed) > 9.5) {
          this.onPlayerDamaged?.(Math.round(Math.min(18, (Math.abs(v.speed) - 8) * 1.8)), '高速撞击受损');
        }
      }
      v.speed *= -0.22;
    }

    // 解析式圆-OBB 树干碰撞推出与擦碰滑移（数学上 100% 杜绝卡树）
    this.resolveTreeCollisions(v, true);

    // 柔和自动侧向脱困推力：若车身贴擦路桩/墙体，沿反侧法线顺滑蹭开而非死锁卡住
    const depSin = Math.sin(v.yaw);
    const depCos = Math.cos(v.yaw);
    const depProbe = v.halfWidth + 0.04;
    for (const side of [-1, 1]) {
      this.tmpRayOrigin.set(v.pos.x, v.pos.y + 0.85, v.pos.z);
      this.tmpRayDir.set(depCos * side, 0, -depSin * side);
      const hit = this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, depProbe);
      if (hit !== null && hit < depProbe) {
        const push = Math.min(0.08, depProbe - hit);
        const px = v.pos.x - depCos * side * push;
        const pz = v.pos.z + depSin * side * push;
        if (!this.district.isPointInBuilding(px, pz, v.halfWidth * 0.65)) {
          v.pos.x = px;
          v.pos.z = pz;
        }
      }
    }

    // 涉水持续水花飞溅
    if (inWater && waterDepth > 0.08 && Math.abs(v.speed) > 0.8 && v.splashTimer <= 0) {
      v.splashTimer = 0.18;
      this.splash.emitSplash(v.pos.x, localWaterY, v.pos.z, Math.min(1.6, Math.abs(v.speed) / 5.5));
      if (Math.abs(v.speed) > 3.5) this.audio.playWaterSplash(0.55);
    }

    if (v.kind === 'tank') {
      const sup = this.sampleTankSupport(v.pos.x, v.pos.z, v.yaw, v.pos.y);
      const yRate = sup.y > v.pos.y ? Math.min(1, dt * 28) : Math.min(1, dt * 16);
      v.pos.y = THREE.MathUtils.lerp(v.pos.y, sup.y, yRate);
      v.pitch = THREE.MathUtils.lerp(v.pitch, sup.pitch, Math.min(1, dt * 10));
      const targetTankRoll = sup.roll - steer * speedFactor * 0.015;
      v.roll = THREE.MathUtils.lerp(v.roll, targetTankRoll, Math.min(1, dt * 9));
      v.root.rotation.order = 'YXZ';
      v.root.position.copy(v.pos);
      v.root.rotation.set(v.pitch + v.accelPitch, v.yaw, v.roll);
    } else {
      const isTwoW = v.kind === 'bike' || v.kind === 'scooter';
      const sup = this.sampleFourPointSupport(v.pos.x, v.pos.z, v.yaw, v.halfLength, v.halfWidth, v.pos.y, isTwoW);
      const yRate = sup.y > v.pos.y ? Math.min(1, dt * 26) : Math.min(1, dt * 14);
      v.pos.y = THREE.MathUtils.lerp(v.pos.y, sup.y, yRate);
      v.pitch = THREE.MathUtils.lerp(v.pitch, sup.pitch, Math.min(1, dt * 10));

      const steerRoll = isTwoW
        ? -steer * speedFactor * 0.22
        : -steer * speedFactor * 0.068;
      const targetRoll = (isTwoW ? 0 : sup.roll) + steerRoll;
      v.roll = THREE.MathUtils.lerp(v.roll, targetRoll, Math.min(1, dt * 9));

      v.root.rotation.order = 'YXZ';
      v.root.position.copy(v.pos);
      v.root.rotation.set(v.pitch + v.accelPitch, v.yaw, v.roll);
    }
  }

  private updatePatrolChase(car: DrivableVehicle, target: THREE.Vector3, dt: number): void {
    const targetInLib = target.x > -62 && target.x < 62 && target.z > -38 && target.z < 37.5 && target.y > 0.85;
    // 若目标躲入图书馆抬高平台/室内，巡逻车停靠南广场开阔地 (0, 44.5) 亮灯堵门，绝不撞入台阶花坛与地基
    const chaseX = targetInLib ? 0.0 : target.x;
    const chaseZ = targetInLib ? 44.5 : target.z;
    const dx = chaseX - car.pos.x;
    const dz = chaseZ - car.pos.z;
    const dist = Math.hypot(dx, dz);
    const rawTargetDist = Math.hypot(target.x - car.pos.x, target.z - car.pos.z);

    if (rawTargetDist > 92 && this.patrolRedispCooldown <= 0) {
      this.patrolRedispCooldown = 15.0;
      this.dispatchPatrolNear(target, true);
      return;
    }
    if (this.patrolSirenCooldown <= 0 && rawTargetDist < 42) {
      this.patrolSirenCooldown = 3.2;
      this.audio.playSecuritySiren();
    }

    // 合理下调巡逻车极速（最高 ~13.6 m/s ≈ 49 km/h），骑小电驴/开车均可爽快甩脱
    const stopDist = targetInLib ? 5.5 : 3.8;
    const bonus3 = this.wantedLevel >= 3 ? 1.2 : 0;
    const chaseSpeed = dist > 18 ? 9.4 + this.wantedLevel * 1.0 + bonus3 : dist > stopDist + 1.6 ? 6.4 + bonus3 * 0.5 : 0.9;
    car.speed = THREE.MathUtils.lerp(car.speed, dist > stopDist ? chaseSpeed : 0, Math.min(1, dt * 2.6));

    if (dist > stopDist) {
      if (this.patrolAvoidTimer > 0) {
        this.patrolAvoidTimer = Math.max(0, this.patrolAvoidTimer - dt);
        car.yaw += this.patrolSteerBias * 1.75 * dt;
      } else {
        const desiredYaw = Math.atan2(dx, dz);
        const diff = wrapAngle(desiredYaw - car.yaw);
        car.yaw += diff * Math.min(1, dt * 4.0);
      }
      const nx = car.pos.x + Math.sin(car.yaw) * car.speed * dt;
      const nz = car.pos.z + Math.cos(car.yaw) * car.speed * dt;
      if (!this.isPoseBlocked(car, nx, nz, car.yaw, car.pos.y) && !this.isInWaterPolygon(nx, nz)) {
        car.pos.x = nx;
        car.pos.z = nz;
        if (this.patrolAvoidTimer <= 0) {
          this.patrolStuckTimer = Math.max(0, this.patrolStuckTimer - dt * 1.2);
        }
      } else {
        // 遇建筑/树木/水体：多角度探测 ±35° / ±75° / ±110° 选择最空旷方向持续绕行
        this.patrolStuckTimer += dt;
        const probeDegs = [35, -35, 75, -75, 110, -110];
        let bestAngle = 0;
        let bestClear = -1;
        this.tmpRayOrigin.set(car.pos.x, car.pos.y + 0.9, car.pos.z);
        for (const deg of probeDegs) {
          const rad = (deg * Math.PI) / 180;
          const tryYaw = car.yaw + rad;
          const tx = car.pos.x + Math.sin(tryYaw) * 5.0;
          const tz = car.pos.z + Math.cos(tryYaw) * 5.0;
          if (this.isInWaterPolygon(tx, tz)) continue;
          this.tmpRayDir.set(Math.sin(tryYaw), 0, Math.cos(tryYaw));
          const clr = this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, 10.0) ?? 10.0;
          if (clr > bestClear) {
            bestClear = clr;
            bestAngle = rad;
          }
        }
        this.patrolSteerBias = bestAngle >= 0 ? 1 : -1;
        this.patrolAvoidTimer = 0.85;
        car.yaw += this.patrolSteerBias * 1.85 * dt;
        car.speed *= 0.68;

        // 连续受阻 ≥ 4.0s 时再低频包抄，避免高频瞬移贴脸
        if (this.patrolStuckTimer >= 4.0 && this.patrolRedispCooldown <= 0) {
          this.patrolRedispCooldown = 11.0;
          this.patrolStuckTimer = 0;
          this.dispatchPatrolNear(target, true);
          return;
        }
      }
    } else {
      this.patrolStuckTimer = 0;
      this.patrolAvoidTimer = 0;
    }
    this.resolveTreeCollisions(car, false);
    const sup = this.sampleFourPointSupport(car.pos.x, car.pos.z, car.yaw, car.halfLength, car.halfWidth, car.pos.y, false);
    car.pos.y = THREE.MathUtils.lerp(car.pos.y, sup.y, Math.min(1, dt * 12));
    car.pitch = THREE.MathUtils.lerp(car.pitch, sup.pitch, Math.min(1, dt * 7));
    car.roll = THREE.MathUtils.lerp(car.roll, sup.roll, Math.min(1, dt * 7));
    car.root.rotation.order = 'YXZ';
    car.root.position.copy(car.pos);
    car.root.rotation.set(car.pitch, car.yaw, car.roll);
  }

  private updateAiBus(
    bus: DrivableVehicle,
    dt: number,
    playerPos: THREE.Vector3,
    npcPositions: THREE.Vector3[],
    stopAtCrosswalk = false
  ): void {
    const route = bus.route!;
    bus.isBraking = false;
    if (bus.stopTimer > 0) {
      bus.stopTimer -= dt;
      bus.speed = THREE.MathUtils.lerp(bus.speed, 0, Math.min(1, dt * 6));
      bus.isBraking = true;
      if (bus.brakeLightMat) {
        bus.brakeLightMat.emissiveIntensity = 3.8;
      }
      return;
    }

    const target = route[bus.targetIdx];
    const dx = target.x - bus.pos.x;
    const dz = target.z - bus.pos.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 1.3) {
      if (target.stopSec && target.stopSec > 0) bus.stopTimer = target.stopSec;
      bus.targetIdx = (bus.targetIdx + 1) % route.length;
      if (bus.brakeLightMat) {
        bus.brakeLightMat.emissiveIntensity = bus.stopTimer > 0 ? 3.8 : this.lightLevel === 'night' ? 1.0 : 0.25;
      }
      return;
    }

    // 前向 16m 安全探测：玩家（通缉追捕巡逻车除外）、前方其他载具与横穿马路师生 NPC
    const fx = Math.sin(bus.yaw);
    const fz = Math.cos(bus.yaw);
    const rx = Math.cos(bus.yaw);
    const rz = -Math.sin(bus.yaw);

    let minClear = Infinity;
    let playerClearDist = Infinity;
    let scooterSideAvoid = false;

    const shouldYieldPlayer = !(bus.isPatrol && this.wantedLevel > 0);
    if (shouldYieldPlayer && Math.abs(bus.pos.y - playerPos.y) < 2.5) {
      const pdx = playerPos.x - bus.pos.x;
      const pdz = playerPos.z - bus.pos.z;
      const localZ = pdx * fx + pdz * fz;
      const localX = pdx * rx + pdz * rz;
      if (localZ > -0.3 && localZ < bus.halfLength + 13.5 && Math.abs(localX) < bus.halfWidth + 1.35) {
        playerClearDist = localZ - bus.halfLength - 0.55;
        if (playerClearDist < minClear) minClear = playerClearDist;
      }
    }

    if (bus.overrideGoTimer > 0) bus.overrideGoTimer = Math.max(0, bus.overrideGoTimer - dt);

    if (bus.overrideGoTimer <= 0) {
      for (const other of this.vehicles) {
        if (other === bus || Math.abs(other.pos.y - bus.pos.y) >= 3.0) continue;
        const odx = other.pos.x - bus.pos.x;
        const odz = other.pos.z - bus.pos.z;
        const localZ = odx * fx + odz * fz;
        const localX = odx * rx + odz * rz;
        const ofx = Math.sin(other.yaw);
        const ofz = Math.cos(other.yaw);
        const orx = Math.cos(other.yaw);
        const orz = -Math.sin(other.yaw);
        const hDot = ofx * fx + ofz * fz;

        // 忽略对向已错开车辆与路边已错开的静止停放车辆，杜绝双车道误判死锁
        if (hDot < -0.55 && Math.abs(localX) > bus.halfWidth + other.halfWidth - 0.15) continue;
        if (!other.route && !other.isPlayerDriven && Math.abs(localX) > bus.halfWidth + other.halfWidth - 0.22) continue;

        // 交叉路口通行权：近似垂直交汇时，已更靠前或对手已刹停让行则本车优先通过
        if (Math.abs(hDot) < 0.55 && other.route && !other.isPlayerDriven) {
          const otherAheadOfUs = odx * -ofx + odz * -ofz;
          if (other.speed < 0.35 && otherAheadOfUs > localZ) continue;
        }

        const otherProjFwd =
          Math.abs(ofx * fx + ofz * fz) * other.halfLength + Math.abs(orx * fx + orz * fz) * other.halfWidth;
        const otherProjLat =
          Math.abs(ofx * rx + ofz * rz) * other.halfLength + Math.abs(orx * rx + orz * rz) * other.halfWidth;

        // AI 小电驴遇对向或低速汽车/公交时，主动右偏借道并收紧横向阻挡宽容度，避免提前刹停顶死
        const isScooterMeetingBig =
          bus.kind === 'scooter' && other.kind !== 'scooter' && other.kind !== 'bike' && (hDot < -0.45 || other.speed < 0.6);
        if (isScooterMeetingBig && localZ > 0 && localZ < 14.0 && Math.abs(localX) < bus.halfWidth + otherProjLat + 1.2) {
          scooterSideAvoid = true;
        }
        const latMargin = isScooterMeetingBig ? -0.35 : 0.26;
        if (
          localZ > bus.halfLength * 0.25 &&
          localZ < bus.halfLength + otherProjFwd + 13.5 &&
          Math.abs(localX) < bus.halfWidth + otherProjLat + latMargin
        ) {
          const clearDist = localZ - bus.halfLength - otherProjFwd;
          if (clearDist < minClear) {
            minClear = clearDist;
          }
        }
      }
    }

    for (const p of npcPositions) {
      if (Math.abs(bus.pos.y - p.y) >= 2.5) continue;
      const ndx = p.x - bus.pos.x;
      const ndz = p.z - bus.pos.z;
      const localZ = ndx * fx + ndz * fz;
      const localX = ndx * rx + ndz * rz;
      if (localZ > 0 && localZ < bus.halfLength + 9.5 && Math.abs(localX) < bus.halfWidth + 1.05) {
        const clearDist = localZ - bus.halfLength - 0.45;
        if (clearDist < minClear) minClear = clearDist;
      }
    }

    const aiCruise = bus.aiCruiseSpeed ?? 6.2;
    const approachingStop = Boolean(target.stopSec && dist < 14.0);
    let desiredSpeed = approachingStop
      ? THREE.MathUtils.clamp(dist * 0.55, 1.2, aiCruise)
      : aiCruise;

    let brakeRate = 2.2;
    // 泓江西路 × 图书馆校巴站斑马线红/黄灯停车线礼让
    const waitEastbound =
      stopAtCrosswalk &&
      fx > 0.4 &&
      bus.pos.x >= -28.0 &&
      bus.pos.x <= -19.5 &&
      bus.pos.z >= 120.0 &&
      bus.pos.z <= 129.0;
    const waitWestbound =
      stopAtCrosswalk &&
      fx < -0.4 &&
      bus.pos.x >= -11.5 &&
      bus.pos.x <= -3.0 &&
      bus.pos.z >= 113.0 &&
      bus.pos.z <= 122.0;

    if (bus.overrideGoTimer > 0) {
      desiredSpeed = Math.min(aiCruise, 4.4);
      brakeRate = 3.2;
      bus.isBraking = false;
    } else if (bus.yieldCooldown > 0 || minClear <= 3.2 || waitEastbound || waitWestbound) {
      desiredSpeed = 0;
      brakeRate = 9.0;
      bus.isBraking = true;
    } else if (minClear < 15.5) {
      const factor = THREE.MathUtils.clamp((minClear - 3.2) / 12.3, 0, 1);
      desiredSpeed = Math.min(desiredSpeed, aiCruise * factor);
      if (desiredSpeed < bus.speed - 0.3) {
        brakeRate = 6.0;
        bus.isBraking = true;
      }
    }

    // 死锁自动破锁脱困：覆盖其他车辆与路边静止 NPC 阻挡，错峰右偏蠕行借道绕过
    const waitingTrafficLight = waitEastbound || waitWestbound;
    const isStuckNow = !waitingTrafficLight && bus.stopTimer <= 0 && playerClearDist > 5.5 && minClear <= 3.6 && bus.speed < 0.6;
    if (bus.overrideGoTimer <= 0 && isStuckNow) {
      bus.stuckTimer += dt;
      if (bus.stuckTimer >= 1.0 + bus.tieBreakOffset * 0.6) {
        bus.overrideGoTimer = 3.8;
        bus.stuckTimer = 0;
      }
    } else if (bus.speed > 1.2 || !isStuckNow) {
      bus.stuckTimer = Math.max(0, bus.stuckTimer - dt * 2.0);
    }

    const desiredAvoid =
      bus.overrideGoTimer > 0
        ? bus.kind === 'scooter'
          ? 2.1
          : 1.5
        : scooterSideAvoid
          ? 1.45
          : 0;
    bus.avoidLateral = THREE.MathUtils.lerp(bus.avoidLateral, desiredAvoid, Math.min(1, dt * 4.5));

    bus.speed = THREE.MathUtils.lerp(bus.speed, desiredSpeed, Math.min(1, dt * brakeRate));
    if (bus.speed < 0.08 && desiredSpeed === 0) bus.speed = 0;

    // 若玩家挡在车前且车辆已刹停，每 4.2s 鸣笛礼让提醒
    if (playerClearDist < 5.5 && bus.speed < 1.2 && bus.aiHornCooldown <= 0) {
      this.triggerHorn(bus);
      bus.aiHornCooldown = 4.2;
      this.onAiDriverEvent?.(
        bus.kind === 'scooter'
          ? `${bus.label} 按响电喇叭：「外卖快超时啦，同学借过一下！」`
          : `${bus.label} 急刹鸣笛礼让：「同学小心车，借过一下！」`
      );
    }

    if (bus.brakeLightMat) {
      bus.brakeLightMat.emissiveIntensity =
        bus.isBraking || bus.speed < 0.4 || bus.stopTimer > 0
          ? 3.8
          : this.lightLevel === 'night'
            ? 1.0
            : 0.25;
    }

    // 计算叠加右偏避让后的前进方向（Three.js 右手侧 = (-dz/dist, dx/dist)）
    const baseNx = dx / dist;
    const baseNz = dz / dist;
    const rightNx = -baseNz;
    const rightNz = baseNx;
    const steerLat = bus.avoidLateral * (Math.min(1, dist / 6.0));
    const sdx = dx + rightNx * steerLat;
    const sdz = dz + rightNz * steerLat;
    const sdist = Math.hypot(sdx, sdz) || 1;
    const step = Math.min(dist, bus.speed * dt);
    bus.pos.x += (sdx / sdist) * step;
    bus.pos.z += (sdz / sdist) * step;
    // AI 巡航车使用纯解析地面高度采样，省去每帧大量 Rapier WASM 射线开销
    const surfY = this.district.sampleDriveSurfaceHeight(bus.pos.x, bus.pos.z) + 0.044;
    bus.pos.y = THREE.MathUtils.lerp(bus.pos.y, surfY, Math.min(1, dt * 12));

    const desiredYaw = Math.atan2(sdx, sdz);
    const diff = wrapAngle(desiredYaw - bus.yaw);
    bus.yaw += diff * Math.min(1, dt * 3.8);
    bus.steerAngle = THREE.MathUtils.lerp(
      bus.steerAngle,
      THREE.MathUtils.clamp(diff * 0.9, -0.42, 0.42),
      Math.min(1, dt * 8)
    );

    const isTwoW = bus.kind === 'scooter' || bus.kind === 'bike';
    // 纯解析四点坡面接地：0 Rapier WASM 射线开销，同样实现坡道/桥面四轮精准贴地！
    const sup = this.sampleFourPointAnalytical(bus.pos.x, bus.pos.z, bus.yaw, bus.halfLength, bus.halfWidth, isTwoW);
    bus.pos.y = THREE.MathUtils.lerp(bus.pos.y, sup.y, Math.min(1, dt * 12));
    if (bus.kind === 'scooter') {
      this.updateBicycleParts(bus, dt);
      const targetRoll = THREE.MathUtils.clamp(-diff * 0.25, -0.18, 0.18);
      bus.roll = THREE.MathUtils.lerp(bus.roll, targetRoll, Math.min(1, dt * 7));
    } else {
      bus.roll = THREE.MathUtils.lerp(bus.roll, sup.roll, Math.min(1, dt * 7));
    }

    bus.pitch = THREE.MathUtils.lerp(bus.pitch, sup.pitch, Math.min(1, dt * 7));
    bus.root.rotation.order = 'YXZ';
    bus.root.position.copy(bus.pos);
    bus.root.rotation.set(bus.pitch, bus.yaw, bus.roll);
  }
}
