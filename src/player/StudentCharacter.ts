import * as THREE from 'three';
import { createContactShadowMesh, createSharedGltfLoader, enhanceCharacterMaterials, withAssetVer } from '../world/VisualPolish';
import type { SpatialAssetManifest } from '../types/spatial';
import type { WeaponKind } from '../world/CampusWeaponSystem';

type AnimKey = 'idle' | 'walk' | 'jog' | 'run' | 'jump' | 'walkBack';
export type CharacterPoseMode = 'normal' | 'cycling' | 'swimming' | 'sitting' | 'knockdown' | 'gliding';
export type EmoteId = 'wave' | 'dance' | 'lie' | 'salute' | 'heart';
export type WeaponCarryStyle =
  | 'none'
  | 'pole_melee'
  | 'heavy_onehand'
  | 'shield_brace'
  | 'megaphone_hold'
  | 'rifle_ready'
  | 'sniper_ready'
  | 'shoulder_rpg';

interface WeaponHoldProfile {
  carryStyle: WeaponCarryStyle;
  pos: [number, number, number];
  rot: [number, number, number];
  muzzleLocal: [number, number, number];
}

const WEAPON_HOLD_PROFILES: Record<WeaponKind, WeaponHoldProfile> = {
  branch: {
    carryStyle: 'pole_melee',
    pos: [0.015, 0.085, 0.012],
    rot: [0.12, 0.06, -Math.PI * 0.44],
    muzzleLocal: [0, 0.95, 0],
  },
  umbrella: {
    carryStyle: 'pole_melee',
    pos: [0.015, 0.085, 0.012],
    rot: [0.10, 0.04, -Math.PI * 0.44],
    muzzleLocal: [0, 0.92, 0],
  },
  broom: {
    carryStyle: 'pole_melee',
    pos: [0.018, 0.088, 0.014],
    rot: [0.14, 0.08, -Math.PI * 0.42],
    muzzleLocal: [0, 1.25, 0],
  },
  textbook: {
    carryStyle: 'heavy_onehand',
    pos: [0.025, 0.078, 0.02],
    rot: [0.18, 0.35, -Math.PI * 0.48],
    muzzleLocal: [0, 0.25, 0],
  },
  cone: {
    carryStyle: 'heavy_onehand',
    pos: [0.02, 0.082, 0.015],
    rot: [0.08, 0.0, -Math.PI * 0.46],
    muzzleLocal: [0, 0.55, 0],
  },
  riot_shield: {
    carryStyle: 'shield_brace',
    // 透明防暴警盾竖直贴护于前臂外侧，正面朝前
    pos: [0.02, 0.06, 0.045],
    rot: [0.08, -Math.PI * 0.44, -Math.PI * 0.06],
    muzzleLocal: [0.18, 0.24, 0],
  },
  megaphone: {
    carryStyle: 'megaphone_hold',
    pos: [0.018, 0.082, 0.01],
    rot: [0.04, 0.0, -Math.PI * 0.46],
    muzzleLocal: [0.04, 0.46, 0],
  },
  water_gun: {
    carryStyle: 'rifle_ready',
    pos: [0.014, 0.082, 0.012],
    rot: [0.0, 0.0, -Math.PI * 0.46],
    muzzleLocal: [0.065, 0.60, 0],
  },
  water_sniper: {
    carryStyle: 'sniper_ready',
    pos: [0.014, 0.082, 0.012],
    rot: [0.0, 0.0, -Math.PI * 0.46],
    muzzleLocal: [0.068, 1.05, 0],
  },
  rocket_launcher: {
    carryStyle: 'shoulder_rpg',
    // 肩扛式火箭筒：握把落于右手，炮管稳妥架于右肩上方笔直向前
    pos: [0.028, 0.072, -0.022],
    rot: [0.02, 0.05, -Math.PI * 0.46],
    muzzleLocal: [0.09, 1.08, 0],
  },
};

const TRACKED_BONES = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot',
  'RightUpLeg', 'RightLeg', 'RightFoot',
] as const;

/**
 * 现代大学生角色空间资产运行时：
 * - 加载 6 组原生 67 骨 RPM 动捕 .glb（idle / walk / jog / run / jump / walk_back）
 * - 支持全套武器分类型持握与运动姿态（双持步枪/狙击、右肩扛火箭筒、前臂举防暴盾、长杆斜持、大喇叭）
 * - 支持 3 段近战连击（左右交替出拳/斜劈/反扫/重击砸地）+ 躯干扭转 + 受击硬直 + 倒地起身 3 阶段骨骼过渡
 * - 支持解析式世界空间双骨骼 IK：骑行 / 游泳 / 就座
 */
export interface PlayableAvatarPreset {
  id: string;
  label: string;
  modelUrl: string;
  heightMeters: number;
}

export const PLAYABLE_AVATARS: PlayableAvatarPreset[] = [
  { id: 'campus-student', label: '👦 阳光男主', modelUrl: '/spatial-assets/characters/campus-student/model.glb', heightMeters: 1.76 },
  { id: 'student-female', label: '👧 猫耳女主', modelUrl: '/spatial-assets/characters/student-female/model.glb', heightMeters: 1.65 },
];

/** 管理员限定发放「圣诞老人套餐」专属角色（额外皮肤，随时可覆盖切换且不丢失） */
export const SANTA_AVATAR_PRESET: PlayableAvatarPreset = {
  id: 'santa-claus',
  label: '🎅 圣诞老人',
  modelUrl: '/spatial-assets/characters/santa-claus/model.glb',
  heightMeters: 1.78,
};

export const ALL_AVATAR_PRESETS: PlayableAvatarPreset[] = [...PLAYABLE_AVATARS, SANTA_AVATAR_PRESET];

/** 兼容旧存档与云端形象 ID：保留额外皮肤覆盖能力，同时将旧版多槽位形象平滑映射到男女双主角 */
export function resolvePlayableAvatarId(rawId: string | null | undefined, allowSanta = false): string {
  if (!rawId) return 'campus-student';
  if (rawId === 'santa-claus') return allowSanta ? 'santa-claus' : 'campus-student';
  if (rawId === 'student-female' || rawId === 'npc-female-pure' || rawId === 'npc-female-sporty') {
    return 'student-female';
  }
  return 'campus-student';
}

export class StudentCharacter {
  public readonly root = new THREE.Group();
  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<AnimKey, THREE.AnimationAction>();
  private cachedClips = new Map<AnimKey, THREE.AnimationClip>();
  public currentAvatarId = 'campus-student';
  private activeKey: AnimKey = 'idle';
  private modelGroup: THREE.Group | null = null;
  private poseMode: CharacterPoseMode = 'normal';

  private bones = new Map<string, THREE.Object3D>();
  private restQuat = new Map<string, THREE.Quaternion>();
  private restPos = new Map<string, THREE.Vector3>();
  private modelScale = 1.0;
  private heldWeapon: THREE.Object3D | null = null;
  private heldWeaponKind: WeaponKind | null = null;
  private carryStyle: WeaponCarryStyle = 'none';
  private rangedMode = false;
  private rangedSniper = false;
  private recoilTimer = 0;
  private recoilDuration = 0.16;
  private shieldBlockTimer = 0;
  private megaphoneTimer = 0;
  private swingTimer = 0;
  private swingDuration = 0.36;
  private swingCombo: 0 | 1 | 2 = 0;
  private flinchTimer = 0;
  private flinchDuration = 0.24;
  private flinchSign = 1;
  private kissTimer = 0;
  private readonly kissDuration = 0.45;
  private animElapsed = 0;
  private slashArcMesh: THREE.Mesh;
  private slashArcMat: THREE.MeshBasicMaterial;
  private gliderGroup: THREE.Group;
  private gliderRibbons: THREE.Mesh[] = [];
  private gliderTime = 0;
  private gliderBankSmooth = 0;
  private gliderPitchSmooth = 0;
  private contactShadow: THREE.Mesh;
  private activeEmote: EmoteId | null = null;
  private emoteElapsed = 0;
  private emoteSprite: THREE.Sprite | null = null;

  // IK / 混合复用临时对象（零 GC）
  private tmpBaseArmQ = new THREE.Quaternion();
  private tmpBaseForeQ = new THREE.Quaternion();
  private tmpIkArmQ = new THREE.Quaternion();
  private tmpIkForeQ = new THREE.Quaternion();
  private tmpBaseLArmQ = new THREE.Quaternion();
  private tmpBaseLForeQ = new THREE.Quaternion();
  private tmpIkLArmQ = new THREE.Quaternion();
  private tmpIkLForeQ = new THREE.Quaternion();
  private savedMixerQuat = new Map<string, THREE.Quaternion>();

  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpC = new THREE.Vector3();
  private tmpT = new THREE.Vector3();
  private tmpT2 = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();
  private tmpCurDir = new THREE.Vector3();
  private tmpNewDir = new THREE.Vector3();
  private tmpPole = new THREE.Vector3();
  private tmpPole2 = new THREE.Vector3();
  private tmpBend = new THREE.Vector3();
  private tmpMid = new THREE.Vector3();
  private tmpIkFootL = new THREE.Vector3();
  private tmpIkFootR = new THREE.Vector3();
  private tmpIkPoleL = new THREE.Vector3();
  private tmpIkPoleR = new THREE.Vector3();
  private tmpIkHandL = new THREE.Vector3();
  private tmpIkHandR = new THREE.Vector3();
  private tmpIkSwimL = new THREE.Vector3();
  private tmpIkPoleW = new THREE.Vector3();
  private tmpQWorld = new THREE.Quaternion();
  private tmpQParent = new THREE.Quaternion();
  private tmpQDelta = new THREE.Quaternion();
  private tmpQExtra = new THREE.Quaternion();
  private tmpEuler = new THREE.Euler();

  constructor() {
    this.root.name = 'CampusStudentAvatar';
    this.root.rotation.order = 'YXZ';
    const arcGeo = new THREE.RingGeometry(0.62, 1.18, 20, 1, -0.95, 1.9);
    this.slashArcMat = new THREE.MeshBasicMaterial({
      color: 0xfff3c4,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.slashArcMesh = new THREE.Mesh(arcGeo, this.slashArcMat);
    this.slashArcMesh.visible = false;
    this.slashArcMesh.position.set(0, 1.18, 0.25);
    this.root.add(this.slashArcMesh);

    // 高精度空气动力学三角翼滑翔伞（曲面 NACA 翼型翼面 + 高清防撕裂帆布 UV 涂装 + 碳纤维骨架 + 铝合金 A 字操纵杆 + 钢索拉线 + 翼尖飘带！）
    this.gliderGroup = this.buildHighCraftHangGlider();
    this.gliderGroup.position.set(0, 2.02, 0.04);
    this.gliderGroup.visible = false;
    this.root.add(this.gliderGroup);

    this.contactShadow = createContactShadowMesh(0.92, 0.92, 0.50);
    this.contactShadow.position.y = 0.024;
    this.root.add(this.contactShadow);
  }

  /** 生成全局共享的 1024×512 防撕裂尼龙航空翼布贴图（含编织纹理、翼骨缝线、晴空青/珠光白/珊瑚橙运动拉花与 AERO 徽标） */
  private static sharedGliderSailTex: THREE.CanvasTexture | null = null;
  private static getGliderSailTexture(): THREE.CanvasTexture {
    if (StudentCharacter.sharedGliderSailTex) return StudentCharacter.sharedGliderSailTex;
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 512;
    const ctx = c.getContext('2d')!;

    // 1. 基底：珠光奶白防撕裂航空尼龙布
    const bgGrad = ctx.createLinearGradient(0, 0, 0, 512);
    bgGrad.addColorStop(0, '#0f2744');
    bgGrad.addColorStop(0.16, '#0b5cab');
    bgGrad.addColorStop(0.18, '#f8fafc');
    bgGrad.addColorStop(0.86, '#eef6ff');
    bgGrad.addColorStop(1.0, '#dcebfa');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 1024, 512);

    // 2. 前缘深海蓝碳纤加强带 (v ∈ [0, 0.17])
    ctx.fillStyle = '#0c2340';
    ctx.fillRect(0, 0, 1024, 86);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(0, 82, 1024, 14);

    // 3. 左右对称流线型竞速斜翼拉花（天青蓝主翼 + 暖阳珊瑚橙/琥珀金翼尖锋芒）
    const drawSideAccent = (flip: number) => {
      ctx.save();
      ctx.translate(512, 0);
      ctx.scale(flip, 1);

      // 天青蓝空气动力学主弧带
      ctx.fillStyle = '#0ea5e9';
      ctx.beginPath();
      ctx.moveTo(0, 96);
      ctx.lineTo(295, 96);
      ctx.quadraticCurveTo(245, 255, 130, 440);
      ctx.lineTo(0, 492);
      ctx.closePath();
      ctx.fill();

      // 深钴蓝内衬流线锋芒
      ctx.fillStyle = '#0369a1';
      ctx.beginPath();
      ctx.moveTo(0, 96);
      ctx.lineTo(158, 96);
      ctx.quadraticCurveTo(120, 215, 58, 340);
      ctx.lineTo(0, 385);
      ctx.closePath();
      ctx.fill();

      // 活力珊瑚橙 + 暖金翼尖竞速斜条
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.moveTo(318, 96);
      ctx.lineTo(445, 96);
      ctx.quadraticCurveTo(420, 285, 365, 490);
      ctx.lineTo(245, 490);
      ctx.quadraticCurveTo(290, 290, 318, 96);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.moveTo(286, 96);
      ctx.lineTo(316, 96);
      ctx.quadraticCurveTo(286, 290, 242, 490);
      ctx.lineTo(214, 490);
      ctx.quadraticCurveTo(260, 290, 286, 96);
      ctx.closePath();
      ctx.fill();

      // 翼尖碳纤收边
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.moveTo(452, 96);
      ctx.lineTo(512, 96);
      ctx.lineTo(512, 512);
      ctx.lineTo(420, 512);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    };
    drawSideAccent(1);
    drawSideAccent(-1);

    // 4. 防撕裂尼龙微格织纹 (Ripstop crosshatch)
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.055)';
    ctx.lineWidth = 1;
    for (let x = 0; x < 1024; x += 16) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 512); ctx.stroke();
    }
    for (let y = 0; y < 512; y += 16) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1024, y); ctx.stroke();
    }

    // 5. 12 道空气动力学碳纤翼骨套袋缝线（Batten pockets）
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.lineWidth = 4;
    for (let i = 1; i <= 6; i++) {
      const f = i / 6.6;
      for (const s of [-1, 1]) {
        const x0 = 512 + s * f * 485;
        ctx.beginPath();
        ctx.moveTo(x0, 74);
        ctx.lineTo(x0 - s * 18, 496);
        ctx.stroke();
      }
    }
    // 中央龙骨加强缝带
    ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.fillRect(505, 0, 14, 512);

    // 6. 翼面醒目航空编号与流线徽标
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.font = '900 44px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('AERO · 01', 340, 268);
    ctx.fillText('SKY GLIDE', 684, 268);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    StudentCharacter.sharedGliderSailTex = tex;
    return tex;
  }

  /** 构建高精写实曲面三角翼滑翔伞（3.9m 展弦翼展、NACA 弯度翼面、碳纤维骨架、铝合金 A 字操纵杆、钢索与动态飘带） */
  private buildHighCraftHangGlider(): THREE.Group {
    const g = new THREE.Group();
    g.name = 'HighCraftHangGlider';
    this.gliderRibbons = [];

    const halfSpan = 1.96; // 3.92m 舒展翼展，视觉比例大气真实！
    const uSegs = 28;
    const vSegs = 10;

    // 1. 曲面空气动力学翼面（NACA 拱度 + 34° 后掠角 + 6° 上反角 + 翼骨间自然微鼓帆面 + 翼梢微上翘小翼）
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const wingPoint = (u: number, v: number): [number, number, number] => {
      const au = Math.abs(u);
      const x = u * halfSpan;
      // 前缘后掠曲线（机鼻略圆润，向翼梢流畅后掠）
      const zLead = 0.78 - 1.28 * au - 0.12 * au * au;
      // 后缘双曲花边弧线（中央龙骨收腰 + 翼骨间自然扇形微收边）
      const billowWave = Math.abs(Math.sin(au * 6.0 * Math.PI));
      const zTrail = -0.64 - 0.44 * au + 0.16 * Math.sin(au * Math.PI) - 0.042 * billowWave;
      const z = zLead + (zTrail - zLead) * v;

      // NACA 拱度 + 上反角 + 翼梢微上翘翼尖小翼 + 翼骨间空气充气鼓包
      const camber = Math.sin(Math.pow(v, 0.78) * Math.PI) * (0.155 * (1 - 0.52 * au));
      const dihedral = 0.16 * au + 0.11 * Math.pow(Math.max(0, au - 0.78) / 0.22, 2);
      const sailBillow = Math.sin(v * Math.PI) * 0.014 * billowWave * (1 - 0.35 * au);
      const y = dihedral + camber + sailBillow - 0.04 * v * (1 - au * 0.5);
      return [x, y, z];
    };

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      for (let iu = 0; iu <= uSegs; iu++) {
        const u = (iu / uSegs) * 2 - 1;
        const [x, y, z] = wingPoint(u, v);
        positions.push(x, y, z);
        uvs.push(iu / uSegs, v);
      }
    }
    const stride = uSegs + 1;
    for (let iv = 0; iv < vSegs; iv++) {
      for (let iu = 0; iu < uSegs; iu++) {
        const a = iv * stride + iu;
        const b = a + 1;
        const c = (iv + 1) * stride + iu;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const wingGeo = new THREE.BufferGeometry();
    wingGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    wingGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    wingGeo.setIndex(indices);
    wingGeo.computeVertexNormals();

    const sailMat = new THREE.MeshStandardMaterial({
      map: StudentCharacter.getGliderSailTexture(),
      roughness: 0.36,
      metalness: 0.08,
      envMapIntensity: 1.15,
      side: THREE.DoubleSide,
    });
    const wingMesh = new THREE.Mesh(wingGeo, sailMat);
    wingMesh.castShadow = true;
    wingMesh.receiveShadow = true;
    g.add(wingMesh);

    // 2. 碳纤维结构骨架与航空铝合金操纵系统
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x1a202c,
      roughness: 0.28,
      metalness: 0.62,
      envMapIntensity: 1.35,
    });
    const aluMat = new THREE.MeshStandardMaterial({
      color: 0xdbe3ec,
      roughness: 0.24,
      metalness: 0.86,
      envMapIntensity: 1.55,
    });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88, metalness: 0.05 });
    const noseMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.22, metalness: 0.35, envMapIntensity: 1.4 });
    const wireMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.28, metalness: 0.90 });
    const strapMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.82, metalness: 0.06 });

    const makeStrut = (p1: THREE.Vector3, p2: THREE.Vector3, r: number, mat: THREE.Material, segs = 7) => {
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = Math.max(0.01, dir.length());
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, segs), mat);
      m.position.copy(p1).addScaledVector(dir, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      return m;
    };

    const nosePt = new THREE.Vector3(...wingPoint(0, 0));
    const tailPt = new THREE.Vector3(...wingPoint(0, 1));
    const tipLPt = new THREE.Vector3(...wingPoint(0.98, 0.04));
    const tipRPt = new THREE.Vector3(...wingPoint(-0.98, 0.04));
    const midLPt = new THREE.Vector3(...wingPoint(0.55, 0.14));
    const midRPt = new THREE.Vector3(...wingPoint(-0.55, 0.14));

    // 前缘碳纤主梁（左右）+ 机鼻空气动力学整流罩 + 中央龙骨管 + 横向撑杆
    g.add(makeStrut(nosePt, tipLPt, 0.026, carbonMat, 8));
    g.add(makeStrut(nosePt, tipRPt, 0.026, carbonMat, 8));
    g.add(makeStrut(nosePt.clone().add(new THREE.Vector3(0, -0.02, 0.02)), tailPt.clone().add(new THREE.Vector3(0, -0.02, 0)), 0.024, aluMat, 8));
    g.add(makeStrut(midLPt.clone().add(new THREE.Vector3(0, -0.04, 0)), midRPt.clone().add(new THREE.Vector3(0, -0.04, 0)), 0.020, carbonMat, 8));

    const noseCone = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.24, 12), noseMat);
    noseCone.rotation.x = Math.PI * 0.5;
    noseCone.position.set(0, 0.015, 0.86);
    g.add(noseCone);

    // 顶部主桅杆 (Kingpost) + 顶帽 + 4 根高强不锈钢上拉索
    const apexHub = new THREE.Vector3(0, 0.09, 0.08);
    const kingTop = new THREE.Vector3(0, 0.66, 0.02);
    g.add(makeStrut(apexHub, kingTop, 0.018, aluMat, 8));
    const kingCap = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), noseMat);
    kingCap.position.copy(kingTop);
    g.add(kingCap);
    g.add(
      makeStrut(kingTop, tipLPt, 0.0055, wireMat, 5),
      makeStrut(kingTop, tipRPt, 0.0055, wireMat, 5),
      makeStrut(kingTop, nosePt, 0.0055, wireMat, 5),
      makeStrut(kingTop, tailPt, 0.0055, wireMat, 5)
    );

    // 铝合金 A 字操纵框架（左右斜撑管 + 水平速度操纵横杆 + 防滑黑色握把，前置在飞行员胸前上方供双手前伸自然紧握！）
    const barY = -0.56;
    const barZ = 0.48;
    const barHalfW = 0.46;
    const barL = new THREE.Vector3(barHalfW, barY, barZ);
    const barR = new THREE.Vector3(-barHalfW, barY, barZ);
    const hangPivot = new THREE.Vector3(0, 0.03, 0.22);
    g.add(
      makeStrut(hangPivot, barL, 0.019, aluMat, 8),
      makeStrut(hangPivot, barR, 0.019, aluMat, 8),
      makeStrut(barL, barR, 0.020, carbonMat, 8)
    );
    // 左右防滑握把套（人物 IK 握点位于 x = ±0.31）
    for (const side of [-1, 1]) {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.20, 10), gripMat);
      grip.rotation.z = Math.PI * 0.5;
      grip.position.set(side * 0.31, barY, barZ);
      g.add(grip);
    }
    // 下部钢索防摇拉线（A 字底角 → 翼梢 / 机鼻 / 翼尾）
    g.add(
      makeStrut(barL, tipLPt, 0.005, wireMat, 5),
      makeStrut(barR, tipRPt, 0.005, wireMat, 5),
      makeStrut(barL, nosePt, 0.005, wireMat, 5),
      makeStrut(barR, nosePt, 0.005, wireMat, 5)
    );
    // 飞行员悬挂主吊带（从中央龙骨挂点连接至人物肩背，自然受力不悬空！）
    g.add(
      makeStrut(new THREE.Vector3(0, 0.01, -0.02), new THREE.Vector3(0.14, -0.66, -0.06), 0.014, strapMat, 6),
      makeStrut(new THREE.Vector3(0, 0.01, -0.02), new THREE.Vector3(-0.14, -0.66, -0.06), 0.014, strapMat, 6)
    );

    // 3. 左右翼梢动态气流飘带（飞行中随速度飘扬律动）
    const ribbonMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (const side of [-1, 1]) {
      const rGeo = new THREE.PlaneGeometry(0.075, 0.92, 1, 8);
      rGeo.rotateX(Math.PI * 0.5);
      rGeo.translate(0, 0, -0.46);
      const rMesh = new THREE.Mesh(rGeo, ribbonMat);
      const tip = wingPoint(side * 0.98, 0.55);
      rMesh.position.set(tip[0], tip[1], tip[2]);
      g.add(rMesh);
      this.gliderRibbons.push(rMesh);
    }

    return g;
  }

  /** 根据接地状态与局部坡面倾角实时贴坡对齐脚底接触影（起跳/游泳/倒地自动隐去，斜坡不穿模切半） */
  public updateGroundContactShadow(grounded: boolean, isSwimming: boolean, localPitch = 0, localRoll = 0): void {
    this.contactShadow.visible = grounded && !isSwimming && this.poseMode !== 'knockdown';
    if (this.contactShadow.visible) {
      this.contactShadow.rotation.order = 'YXZ';
      this.contactShadow.rotation.set(-Math.PI / 2 + localPitch, 0, localRoll);
    }
  }

  private normalizeAndBindModel(model: THREE.Group, targetH: number): void {
    model.updateMatrixWorld(true);
    model.traverse((o) => {
      const sm = o as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh) {
        sm.skeleton?.update();
        sm.computeBoundingBox();
      }
    });
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    box.getSize(size);
    const validBox = size.y >= 1.15 && size.y <= 2.25;
    const safeHeight = validBox ? size.y : 1.74;
    const safeMinY = validBox ? THREE.MathUtils.clamp(box.min.y, -0.06, 0.06) : 0;
    const scale = targetH / safeHeight;
    this.modelScale = scale;
    model.scale.setScalar(scale);
    model.position.y = -safeMinY * scale;

    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
      }
      if (obj.name) {
        for (const key of TRACKED_BONES) {
          if (obj.name === key || obj.name.endsWith(`_${key}`) || obj.name.endsWith(key)) {
            if (!this.bones.has(key)) {
              this.bones.set(key, obj);
              this.restQuat.set(key, obj.quaternion.clone());
              this.restPos.set(key, obj.position.clone());
            }
          }
        }
      }
    });

    enhanceCharacterMaterials(model);
  }

  public async loadFromSpatialAsset(manifestUrl = '/spatial-assets/characters/campus-student/asset.json'): Promise<void> {
    const res = await fetch(withAssetVer(manifestUrl));
    if (!res.ok) throw new Error(`加载人物空间资产清单失败: ${res.status}`);
    const manifest: SpatialAssetManifest = await res.json();
    const baseUrl = manifestUrl.substring(0, manifestUrl.lastIndexOf('/'));

    const loader = createSharedGltfLoader();
    const modelGltf = await loader.loadAsync(withAssetVer(`${baseUrl}/${manifest.model ?? 'model.glb'}`));
    const model = modelGltf.scene;
    this.normalizeAndBindModel(model, manifest.heightMeters ?? 1.76);

    this.modelGroup = model;
    this.root.add(model);
    this.mixer = new THREE.AnimationMixer(model);

    const animEntries = Object.entries(manifest.animations ?? {}) as [AnimKey, string][];
    await Promise.all(
      animEntries.map(async ([key, relPath]) => {
        const animGltf = await loader.loadAsync(withAssetVer(`${baseUrl}/${relPath}`));
        const rawClip = animGltf.animations[0];
        if (!rawClip || !this.mixer) return;

        const cleanedClip = rawClip.clone();
        for (const track of cleanedClip.tracks) {
          if (track.name.endsWith('Hips.position')) {
            const vals = track.values;
            const baseX = vals[0];
            const baseZ = vals[2];
            for (let i = 0; i < vals.length; i += 3) {
              vals[i] = baseX;
              vals[i + 2] = baseZ;
            }
          }
        }

        this.cachedClips.set(key, cleanedClip);
        const action = this.mixer.clipAction(cleanedClip);
        if (key === 'jump') {
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
        }
        this.actions.set(key, action);
      })
    );

    const idle = this.actions.get('idle');
    if (idle) {
      idle.play();
      this.activeKey = 'idle';
    }
  }

  /** 热切换主角形象（复用已缓存动捕 Clip，安全校验高度防悬浮，并自动按原武器类型重新挂载） */
  public async switchAvatar(preset: PlayableAvatarPreset): Promise<void> {
    if (this.currentAvatarId === preset.id) return;
    const savedWeapon = this.heldWeapon;
    const savedKind = this.heldWeaponKind;
    if (savedWeapon && savedWeapon.parent) savedWeapon.parent.remove(savedWeapon);
    this.heldWeapon = null;

    const loader = createSharedGltfLoader();
    const gltf = await loader.loadAsync(withAssetVer(preset.modelUrl));
    const model = gltf.scene;

    if (this.modelGroup) {
      this.root.remove(this.modelGroup);
    }
    this.mixer?.stopAllAction();
    this.bones.clear();
    this.restQuat.clear();
    this.restPos.clear();
    this.actions.clear();

    this.normalizeAndBindModel(model, preset.heightMeters);
    this.modelGroup = model;
    this.root.add(model);
    this.mixer = new THREE.AnimationMixer(model);

    for (const [key, clip] of this.cachedClips.entries()) {
      const action = this.mixer.clipAction(clip);
      if (key === 'jump') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(key, action);
    }

    const idle = this.actions.get('idle');
    if (idle) {
      idle.reset().play();
      this.activeKey = 'idle';
    }
    this.currentAvatarId = preset.id;
    if (savedWeapon) this.attachWeapon(savedWeapon, savedKind ?? undefined);
  }

  public setFirstPersonHidden(isFirstPerson: boolean) {
    if (this.modelGroup) {
      this.modelGroup.visible = !isFirstPerson;
    }
  }

  public setPoseMode(mode: CharacterPoseMode) {
    if (this.poseMode === mode) return;
    this.poseMode = mode;
    if (this.heldWeapon) this.heldWeapon.visible = mode === 'normal' || mode === 'knockdown';
    this.restoreRestPose();
    if (mode === 'normal') {
      this.root.rotation.x = 0;
      this.root.rotation.z = 0;
      const act = this.actions.get(this.activeKey) ?? this.actions.get('idle');
      if (act) {
        act.reset().setEffectiveWeight(1).play();
      }
    }
  }

  private restoreRestPose() {
    for (const [key, bone] of this.bones.entries()) {
      const rq = this.restQuat.get(key);
      const rp = this.restPos.get(key);
      if (rq) bone.quaternion.copy(rq);
      if (rp) bone.position.copy(rp);
    }
    this.root.updateMatrixWorld(true);
  }

  private addBoneEuler(key: string, rx: number, ry: number, rz: number): void {
    const b = this.bones.get(key);
    if (!b) return;
    this.tmpEuler.set(rx, ry, rz);
    this.tmpQExtra.setFromEuler(this.tmpEuler);
    b.quaternion.multiply(this.tmpQExtra);
  }

  private lerpBoneEuler(key: string, rx: number, ry: number, rz: number, t: number): void {
    const b = this.bones.get(key);
    const rq = this.restQuat.get(key);
    if (!b || !rq) return;
    this.tmpEuler.set(rx * t, ry * t, rz * t);
    this.tmpQExtra.setFromEuler(this.tmpEuler);
    b.quaternion.copy(rq).multiply(this.tmpQExtra);
  }

  /**
   * 通用世界空间双骨骼解析 IK 求解器（免疫任何骨骼局部轴差异）
   */
  private solveTwoBoneIK(
    upperName: string,
    lowerName: string,
    endName: string,
    targetWorld: THREE.Vector3,
    poleWorld: THREE.Vector3
  ) {
    const upper = this.bones.get(upperName);
    const lower = this.bones.get(lowerName);
    const end = this.bones.get(endName);
    if (!upper || !lower || !end || !upper.parent || !lower.parent) return;

    upper.getWorldPosition(this.tmpA);
    lower.getWorldPosition(this.tmpB);
    end.getWorldPosition(this.tmpC);

    const L1 = Math.max(0.05, this.tmpA.distanceTo(this.tmpB));
    const L2 = Math.max(0.05, this.tmpB.distanceTo(this.tmpC));

    this.tmpDir.subVectors(targetWorld, this.tmpA);
    const rawDist = this.tmpDir.length();
    if (rawDist < 1e-4) return;
    this.tmpDir.divideScalar(rawDist);

    const d = THREE.MathUtils.clamp(rawDist, Math.abs(L1 - L2) + 0.015, L1 + L2 - 0.008);
    const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

    this.tmpPole.subVectors(poleWorld, this.tmpA);
    const proj = this.tmpPole.dot(this.tmpDir);
    this.tmpBend.copy(this.tmpPole).addScaledVector(this.tmpDir, -proj);
    if (this.tmpBend.lengthSq() < 1e-6) {
      this.tmpBend.set(0, 0, 1);
    } else {
      this.tmpBend.normalize();
    }

    this.tmpMid
      .copy(this.tmpA)
      .addScaledVector(this.tmpDir, L1 * cosA)
      .addScaledVector(this.tmpBend, L1 * sinA);

    this.tmpCurDir.subVectors(this.tmpB, this.tmpA).normalize();
    this.tmpNewDir.subVectors(this.tmpMid, this.tmpA).normalize();
    this.tmpQDelta.setFromUnitVectors(this.tmpCurDir, this.tmpNewDir);
    upper.getWorldQuaternion(this.tmpQWorld);
    upper.parent.getWorldQuaternion(this.tmpQParent);
    this.tmpQWorld.premultiply(this.tmpQDelta);
    upper.quaternion.copy(this.tmpQParent.invert().multiply(this.tmpQWorld));
    upper.updateMatrixWorld(true);

    lower.getWorldPosition(this.tmpB);
    end.getWorldPosition(this.tmpC);
    this.tmpCurDir.subVectors(this.tmpC, this.tmpB).normalize();
    this.tmpNewDir.subVectors(targetWorld, this.tmpB).normalize();
    this.tmpQDelta.setFromUnitVectors(this.tmpCurDir, this.tmpNewDir);
    lower.getWorldQuaternion(this.tmpQWorld);
    lower.parent.getWorldQuaternion(this.tmpQParent);
    this.tmpQWorld.premultiply(this.tmpQDelta);
    lower.quaternion.copy(this.tmpQParent.invert().multiply(this.tmpQWorld));
    lower.updateMatrixWorld(true);
  }

  /** 带混合权重的双骨骼 IK，保留步行/跑步自然摆臂韵律同时精准稳定武器持握 */
  private solveBlendedArmIK(
    side: 'right' | 'left',
    targetWorld: THREE.Vector3,
    poleWorld: THREE.Vector3,
    blend: number
  ): void {
    const upName = side === 'right' ? 'RightArm' : 'LeftArm';
    const loName = side === 'right' ? 'RightForeArm' : 'LeftForeArm';
    const endName = side === 'right' ? 'RightHand' : 'LeftHand';
    const upper = this.bones.get(upName);
    const lower = this.bones.get(loName);
    if (!upper || !lower) return;

    const baseUp = side === 'right' ? this.tmpBaseArmQ : this.tmpBaseLArmQ;
    const baseLo = side === 'right' ? this.tmpBaseForeQ : this.tmpBaseLForeQ;
    const ikUp = side === 'right' ? this.tmpIkArmQ : this.tmpIkLArmQ;
    const ikLo = side === 'right' ? this.tmpIkForeQ : this.tmpIkLForeQ;

    baseUp.copy(upper.quaternion);
    baseLo.copy(lower.quaternion);
    this.solveTwoBoneIK(upName, loName, endName, targetWorld, poleWorld);
    if (blend < 0.999) {
      ikUp.copy(upper.quaternion);
      ikLo.copy(lower.quaternion);
      upper.quaternion.copy(baseUp).slerp(ikUp, blend);
      lower.quaternion.copy(baseLo).slerp(ikLo, blend);
      upper.updateMatrixWorld(true);
    }
  }

  /**
   * 玩家受重击倒地与 3 阶段自然起身骨骼姿态：
   * - phase='air'：受击抛飞、躯干弓仰、双臂挥舞护身
   * - phase='lying'：贴合地形坡面自然仰卧/微侧躺（绝不穿地悬空）
   * - phase='getup'：0~0.35 屈膝收腿 → 0.35~0.70 双手撑地半蹲 → 0.70~1.00 站直并四元数平滑融入 AnimationMixer（零 T-pose 跳变！）
   */
  public updateKnockdownPose(
    dt: number,
    phase: 'air' | 'lying' | 'getup',
    phaseProgress: number,
    airElapsed: number,
    slopePitch: number,
    slopeRoll: number
  ): void {
    this.setPoseMode('knockdown');
    if (this.slashArcMesh.visible) {
      this.slashArcMesh.visible = false;
      this.slashArcMat.opacity = 0;
    }

    // 末段起身 (phase==='getup' && progress > 0.65) 先采样待机动画用于丝滑四元数过渡
    const blendToMixer = phase === 'getup' && phaseProgress > 0.65 ? (phaseProgress - 0.65) / 0.35 : 0;
    if (blendToMixer > 0 && this.mixer) {
      this.mixer.update(dt);
      this.savedMixerQuat.clear();
      for (const [k, b] of this.bones.entries()) {
        this.savedMixerQuat.set(k, b.quaternion.clone());
      }
    }

    this.restoreRestPose();
    const smoothStep = (t: number) => t * t * (3 - 2 * t);

    if (phase === 'air') {
      const flail = Math.sin(airElapsed * 15.0);
      this.root.rotation.x = THREE.MathUtils.lerp(this.root.rotation.x, -Math.PI * 0.36 + slopePitch, Math.min(1, dt * 11));
      this.root.rotation.z = THREE.MathUtils.lerp(this.root.rotation.z, 0.22 + slopeRoll, Math.min(1, dt * 8));
      this.addBoneEuler('Spine1', -0.26, flail * 0.16, 0);
      this.addBoneEuler('Head', 0.32, -0.18, 0);
      this.addBoneEuler('LeftArm', -1.25 + flail * 0.42, 0, -0.82);
      this.addBoneEuler('RightArm', -1.25 - flail * 0.42, 0, 0.82);
      this.addBoneEuler('LeftForeArm', -0.62, 0, 0);
      this.addBoneEuler('RightForeArm', -0.55, 0, 0);
      this.addBoneEuler('LeftUpLeg', -0.72 + flail * 0.22, 0, 0.16);
      this.addBoneEuler('LeftLeg', 0.92, 0, 0);
      this.addBoneEuler('RightUpLeg', -0.35 - flail * 0.22, 0, -0.16);
      this.addBoneEuler('RightLeg', 0.50, 0, 0);
    } else if (phase === 'lying') {
      const settle = Math.sin(airElapsed * 2.4) * 0.03;
      this.root.rotation.x = THREE.MathUtils.lerp(this.root.rotation.x, -Math.PI * 0.47 + slopePitch, Math.min(1, dt * 13));
      this.root.rotation.z = THREE.MathUtils.lerp(this.root.rotation.z, 0.28 + slopeRoll, Math.min(1, dt * 9));
      this.addBoneEuler('Spine1', 0.08 + settle, 0.14, 0.06);
      this.addBoneEuler('Head', 0.20, 0.46, 0);
      this.addBoneEuler('LeftArm', -0.22, 0, -1.02);
      this.addBoneEuler('RightArm', -0.16, 0, 0.90);
      this.addBoneEuler('LeftForeArm', -0.50, 0, 0);
      this.addBoneEuler('RightForeArm', -0.36, 0, 0);
      this.addBoneEuler('LeftUpLeg', -0.38, 0, 0.20);
      this.addBoneEuler('LeftLeg', 0.74, 0, 0);
      this.addBoneEuler('RightUpLeg', -0.10, 0, -0.14);
      this.addBoneEuler('RightLeg', 0.24, 0, 0);
    } else {
      // 3 阶段自然起身
      if (phaseProgress < 0.35) {
        // 阶段 1：微侧收膝、双手贴地准备撑起
        const t = smoothStep(phaseProgress / 0.35);
        this.root.rotation.x = THREE.MathUtils.lerp(-Math.PI * 0.47 + slopePitch, -Math.PI * 0.30, t);
        this.root.rotation.z = THREE.MathUtils.lerp(0.28 + slopeRoll, 0.08, t);
        this.lerpBoneEuler('Spine1', 0.32, 0.08 * (1 - t), 0, t);
        this.lerpBoneEuler('Head', 0.35, 0.20 * (1 - t), 0, t);
        this.lerpBoneEuler('LeftArm', -0.78, 0, -0.42, t);
        this.lerpBoneEuler('RightArm', -0.78, 0, 0.42, t);
        this.lerpBoneEuler('LeftForeArm', -0.65, 0, 0, t);
        this.lerpBoneEuler('RightForeArm', -0.65, 0, 0, t);
        this.lerpBoneEuler('LeftUpLeg', -0.92, 0, 0.18, t);
        this.lerpBoneEuler('RightUpLeg', -0.72, 0, -0.16, t);
        this.lerpBoneEuler('LeftLeg', 1.25, 0, 0, t);
        this.lerpBoneEuler('RightLeg', 1.05, 0, 0, t);
      } else if (phaseProgress < 0.70) {
        // 阶段 2：双手推地起至半跪/深蹲支撑态
        const t = smoothStep((phaseProgress - 0.35) / 0.35);
        this.root.rotation.x = THREE.MathUtils.lerp(-Math.PI * 0.30, -0.26, t);
        this.root.rotation.z = THREE.MathUtils.lerp(0.08, 0, t);
        this.lerpBoneEuler('Spine1', THREE.MathUtils.lerp(0.32, 0.48, t), 0, 0, 1);
        this.lerpBoneEuler('Head', THREE.MathUtils.lerp(0.35, -0.18, t), 0, 0, 1);
        this.lerpBoneEuler('LeftArm', THREE.MathUtils.lerp(-0.78, -0.62, t), 0, -0.25, 1);
        this.lerpBoneEuler('RightArm', THREE.MathUtils.lerp(-0.78, -0.62, t), 0, 0.25, 1);
        this.lerpBoneEuler('LeftUpLeg', THREE.MathUtils.lerp(-0.92, -1.02, t), 0, 0.14, 1);
        this.lerpBoneEuler('RightUpLeg', THREE.MathUtils.lerp(-0.72, -0.88, t), 0, -0.14, 1);
        this.lerpBoneEuler('LeftLeg', THREE.MathUtils.lerp(1.25, 1.32, t), 0, 0, 1);
        this.lerpBoneEuler('RightLeg', THREE.MathUtils.lerp(1.05, 1.18, t), 0, 0, 1);
      } else {
        // 阶段 3：蹬地站直并四元数 slerp 无缝过渡回 AnimationMixer
        const t = smoothStep((phaseProgress - 0.70) / 0.30);
        const ease = 1.0 - t;
        this.root.rotation.x = THREE.MathUtils.lerp(-0.26, 0, t);
        this.root.rotation.z = 0;
        this.lerpBoneEuler('Spine1', 0.48, 0, 0, ease);
        this.lerpBoneEuler('Head', -0.18, 0, 0, ease);
        this.lerpBoneEuler('LeftArm', -0.62, 0, -0.25, ease);
        this.lerpBoneEuler('RightArm', -0.62, 0, 0.25, ease);
        this.lerpBoneEuler('LeftUpLeg', -1.02, 0, 0.14, ease);
        this.lerpBoneEuler('RightUpLeg', -0.88, 0, -0.14, ease);
        this.lerpBoneEuler('LeftLeg', 1.32, 0, 0, ease);
        this.lerpBoneEuler('RightLeg', 1.18, 0, 0, ease);

        if (blendToMixer > 0 && this.savedMixerQuat.size > 0) {
          const s = smoothStep(blendToMixer);
          for (const [k, b] of this.bones.entries()) {
            const mq = this.savedMixerQuat.get(k);
            if (mq) b.quaternion.slerp(mq, s);
          }
        }
      }
    }
    this.root.updateMatrixWorld(true);
  }

  /**
   * 真实骨骼 IK 共享单车骑行姿态（臀坐车座、上身前倾、手随转向握把、脚踩曲柄踏板）
   */
  public updateCyclingPose(
    _dt: number,
    bikeRoot: THREE.Object3D,
    pedalPhase: number,
    steerAngle: number,
    speed: number
  ) {
    this.setPoseMode('cycling');
    this.restoreRestPose();
    bikeRoot.updateMatrixWorld(true);

    this.root.position.copy(bikeRoot.position);
    this.root.quaternion.copy(bikeRoot.quaternion);
    this.root.updateMatrixWorld(true);

    const hips = this.bones.get('Hips');
    const hipsPos = this.restPos.get('Hips');
    if (hips && hipsPos) {
      const seatWorld = new THREE.Vector3(0, 0.93, -0.27).applyMatrix4(bikeRoot.matrixWorld);
      const modelWorld = this.modelGroup ? this.modelGroup.matrixWorld : this.root.matrixWorld;
      const invModel = modelWorld.clone().invert();
      const seatInModel = seatWorld.applyMatrix4(invModel);
      hips.position.copy(seatInModel);
      const rq = this.restQuat.get('Hips');
      if (rq) {
        this.tmpEuler.set(0.08, 0, 0);
        this.tmpQExtra.setFromEuler(this.tmpEuler);
        hips.quaternion.copy(rq).multiply(this.tmpQExtra);
      }
    }

    const leanParts: [string, number][] = [
      ['Spine', 0.14],
      ['Spine1', 0.17],
      ['Spine2', 0.14],
      ['Neck', -0.22],
      ['Head', -0.17],
    ];
    for (const [bName, pitch] of leanParts) {
      const b = this.bones.get(bName);
      const rq = this.restQuat.get(bName);
      if (b && rq) {
        this.tmpEuler.set(pitch, 0, 0);
        this.tmpQExtra.setFromEuler(this.tmpEuler);
        b.quaternion.copy(rq).multiply(this.tmpQExtra);
      }
    }
    this.root.updateMatrixWorld(true);

    const headPivotX = 0;
    const headPivotZ = 0.36;
    const gripLocalToBike = (side: -1 | 1): THREE.Vector3 => {
      const gx = side * 0.265 - headPivotX;
      const gz = 0.205 - headPivotZ;
      const cosS = Math.cos(steerAngle);
      const sinS = Math.sin(steerAngle);
      return new THREE.Vector3(
        headPivotX + gx * cosS + gz * sinS,
        0.995,
        headPivotZ - gx * sinS + gz * cosS
      ).applyMatrix4(bikeRoot.matrixWorld);
    };

    const lHandTarget = gripLocalToBike(1);
    const rHandTarget = gripLocalToBike(-1);
    const lElbowPole = new THREE.Vector3(0.62, 1.12, -0.18).applyMatrix4(bikeRoot.matrixWorld);
    const rElbowPole = new THREE.Vector3(-0.62, 1.12, -0.18).applyMatrix4(bikeRoot.matrixWorld);

    this.solveTwoBoneIK('LeftArm', 'LeftForeArm', 'LeftHand', lHandTarget, lElbowPole);
    this.solveTwoBoneIK('RightArm', 'RightForeArm', 'RightHand', rHandTarget, rElbowPole);

    for (const hName of ['LeftHand', 'RightHand'] as const) {
      const hb = this.bones.get(hName);
      const rq = this.restQuat.get(hName);
      if (hb && rq) {
        this.tmpEuler.set(0.28, 0, 0);
        hb.quaternion.multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
      }
    }

    const bbY = 0.30;
    const bbZ = -0.08;
    const crankR = 0.15;
    const isStopped = Math.abs(speed) < 0.35;

    const getPedalTarget = (out: THREE.Vector3, side: -1 | 1, phase: number): THREE.Vector3 => {
      if (isStopped && side === 1) {
        return out.set(0.26, 0.08, -0.12).applyMatrix4(bikeRoot.matrixWorld);
      }
      const py = bbY + crankR * Math.sin(phase);
      const pz = bbZ + crankR * Math.cos(phase);
      return out.set(side * 0.145, py + 0.055, pz).applyMatrix4(bikeRoot.matrixWorld);
    };

    const lFootTarget = getPedalTarget(this.tmpIkFootL, 1, pedalPhase + 0.68);
    const rFootTarget = getPedalTarget(this.tmpIkFootR, -1, pedalPhase + 0.68 + Math.PI);
    const lKneePole = this.tmpIkPoleL.set(0.22, 0.72, 0.65).applyMatrix4(bikeRoot.matrixWorld);
    const rKneePole = this.tmpIkPoleR.set(-0.22, 0.72, 0.65).applyMatrix4(bikeRoot.matrixWorld);

    this.solveTwoBoneIK('LeftUpLeg', 'LeftLeg', 'LeftFoot', lFootTarget, lKneePole);
    this.solveTwoBoneIK('RightUpLeg', 'RightLeg', 'RightFoot', rFootTarget, rKneePole);
  }

  /**
   * 自由泳姿态：身体俯卧水面，双臂交替划水、双腿交替打水（左侧 +X，右侧 -X）
   */
  public updateSwimmingPose(_dt: number, swimPhase: number, moveSpeed: number) {
    this.setPoseMode('swimming');
    this.restoreRestPose();
    const active = moveSpeed > 0.25 ? 1.0 : 0.35;

    const hips = this.bones.get('Hips');
    const hRq = this.restQuat.get('Hips');
    if (hips && hRq) {
      this.tmpEuler.set(1.22, Math.sin(swimPhase * 0.5) * 0.08 * active, 0);
      this.tmpQExtra.setFromEuler(this.tmpEuler);
      hips.quaternion.copy(hRq).multiply(this.tmpQExtra);
    }
    const neck = this.bones.get('Neck');
    const nRq = this.restQuat.get('Neck');
    if (neck && nRq) {
      this.tmpEuler.set(-0.95, Math.sin(swimPhase * 0.5) * 0.14 * active, 0);
      this.tmpQExtra.setFromEuler(this.tmpEuler);
      neck.quaternion.copy(nRq).multiply(this.tmpQExtra);
    }

    this.root.updateMatrixWorld(true);
    const lPhase = swimPhase;
    const rPhase = swimPhase + Math.PI;
    const lHandT = this.tmpIkSwimL.set(
      0.36 + Math.sin(lPhase) * 0.12,
      1.15 + Math.cos(lPhase) * 0.22 * active,
      0.55 + Math.sin(lPhase) * 0.48 * active
    ).applyMatrix4(this.root.matrixWorld);
    const rHandT = this.tmpIkHandR.set(
      -0.36 - Math.sin(rPhase) * 0.12,
      1.15 + Math.cos(rPhase) * 0.22 * active,
      0.55 + Math.sin(rPhase) * 0.48 * active
    ).applyMatrix4(this.root.matrixWorld);
    const lPole = this.tmpIkPoleL.set(0.7, 1.35, 0.1).applyMatrix4(this.root.matrixWorld);
    const rPole = this.tmpIkPoleR.set(-0.7, 1.35, 0.1).applyMatrix4(this.root.matrixWorld);
    this.solveTwoBoneIK('LeftArm', 'LeftForeArm', 'LeftHand', lHandT, lPole);
    this.solveTwoBoneIK('RightArm', 'RightForeArm', 'RightHand', rHandT, rPole);

    const kick = Math.sin(swimPhase * 2.5) * 0.22 * active;
    const lUp = this.bones.get('LeftUpLeg');
    const rUp = this.bones.get('RightUpLeg');
    const lUpRq = this.restQuat.get('LeftUpLeg');
    const rUpRq = this.restQuat.get('RightUpLeg');
    if (lUp && lUpRq) {
      this.tmpEuler.set(kick, 0, 0);
      lUp.quaternion.copy(lUpRq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }
    if (rUp && rUpRq) {
      this.tmpEuler.set(-kick, 0, 0);
      rUp.quaternion.copy(rUpRq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }
  }

  public triggerKissEmote(): void {
    this.kissTimer = this.kissDuration;
  }

  /** 自然坐姿（世界空间双骨骼 IK：臀部贴合椅面、双脚踩地、膝盖前屈、双手搭放膝上） */
  public updateSittingPose(
    seatX: number,
    seatY: number,
    seatZ: number,
    floorY: number,
    seatYaw: number,
    elapsed: number
  ): void {
    this.setPoseMode('sitting');
    this.restoreRestPose();

    this.root.position.set(seatX, floorY, seatZ);
    this.root.rotation.set(0, seatYaw, 0);
    this.root.updateMatrixWorld(true);

    const hips = this.bones.get('Hips');
    if (hips) {
      hips.getWorldPosition(this.tmpA);
      const hipsLocalH = this.tmpA.y - floorY;
      this.root.position.y = seatY - hipsLocalH + 0.12;
      this.root.updateMatrixWorld(true);
    }

    const spine = this.bones.get('Spine1');
    const sRq = this.restQuat.get('Spine1');
    if (spine && sRq) {
      this.tmpEuler.set(0.06 + Math.sin(elapsed * 1.4) * 0.025, 0, 0);
      spine.quaternion.copy(sRq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }
    const neck = this.bones.get('Neck');
    const nRq = this.restQuat.get('Neck');
    if (neck && nRq) {
      this.tmpEuler.set(-0.04 + Math.sin(elapsed * 1.1) * 0.02, Math.sin(elapsed * 0.55) * 0.04, 0);
      neck.quaternion.copy(nRq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }

    this.root.updateMatrixWorld(true);
    const mw = this.root.matrixWorld;
    const baseFootY = floorY + 0.06;

    const lFootT = this.tmpIkFootL.set(0.115, 0, 0.36).applyMatrix4(mw);
    lFootT.y = baseFootY;
    const rFootT = this.tmpIkFootR.set(-0.115, 0, 0.36).applyMatrix4(mw);
    rFootT.y = baseFootY;
    const lKneePole = this.tmpIkPoleL.set(0.14, 0.52, 0.85).applyMatrix4(mw);
    const rKneePole = this.tmpIkPoleR.set(-0.14, 0.52, 0.85).applyMatrix4(mw);
    this.solveTwoBoneIK('LeftUpLeg', 'LeftLeg', 'LeftFoot', lFootT, lKneePole);
    this.solveTwoBoneIK('RightUpLeg', 'RightLeg', 'RightFoot', rFootT, rKneePole);

    const lHandT = this.tmpIkHandL.set(0.17, 0.54, 0.34).applyMatrix4(mw);
    lHandT.y = seatY + 0.14;
    const rHandT = this.tmpIkHandR.set(-0.17, 0.54, 0.34).applyMatrix4(mw);
    rHandT.y = seatY + 0.14;
    const lElbowPole = this.tmpIkPoleL.set(0.42, 0.72, 0.02).applyMatrix4(mw);
    const rElbowPole = this.tmpIkPoleR.set(-0.42, 0.72, 0.02).applyMatrix4(mw);
    this.solveTwoBoneIK('LeftArm', 'LeftForeArm', 'LeftHand', lHandT, lElbowPole);
    this.solveTwoBoneIK('RightArm', 'RightForeArm', 'RightHand', rHandT, rElbowPole);
  }

  /** 按武器专属握持配置挂载至主角右手骨骼（彻底解决全武器共用一角度导致穿腿/扛炮错位问题） */
  public attachWeapon(mesh: THREE.Object3D | null, kind?: WeaponKind): void {
    if (this.heldWeapon && this.heldWeapon.parent) {
      this.heldWeapon.parent.remove(this.heldWeapon);
    }
    this.heldWeapon = null;
    this.heldWeaponKind = null;
    this.carryStyle = 'none';
    if (!mesh) return;

    const handBone = this.bones.get('RightHand') ?? this.bones.get('RightForeArm');
    if (!handBone) return;

    const inferredKind =
      kind ??
      (mesh.name.startsWith('Weapon_') ? (mesh.name.slice('Weapon_'.length) as WeaponKind) : undefined);
    const prof = inferredKind && WEAPON_HOLD_PROFILES[inferredKind]
      ? WEAPON_HOLD_PROFILES[inferredKind]
      : WEAPON_HOLD_PROFILES.broom;

    const invS = 1 / Math.max(0.01, this.modelScale);
    mesh.scale.setScalar(invS);
    mesh.position.set(prof.pos[0] * invS, prof.pos[1] * invS, prof.pos[2] * invS);
    mesh.rotation.set(prof.rot[0], prof.rot[1], prof.rot[2]);
    handBone.add(mesh);
    this.heldWeapon = mesh;
    this.heldWeaponKind = inferredKind ?? null;
    this.carryStyle = prof.carryStyle;
  }

  public setGliderVisible(visible: boolean): void {
    this.gliderGroup.visible = visible;
    if (!visible) {
      this.gliderBankSmooth = 0;
      this.gliderPitchSmooth = 0;
      this.gliderGroup.rotation.set(0, 0, 0);
      this.gliderGroup.position.set(0, 2.02, 0.04);
      if (this.poseMode === 'gliding') {
        this.setPoseMode('normal');
      }
    }
  }

  /**
   * 空气动力学滑翔姿态：
   * - 滑翔伞随转向平滑压坡倾转 (bank) 与俯仰抬头，翼梢气流飘带随空速翻飞；
   * - 人物俯身前倾悬吊、抬头前望、双腿自然向后流线微摆；
   * - 左右双手通过解析式 2 骨骼 IK 牢牢紧握头顶 A 字铝合金操纵杆防滑握把！
   */
  public updateGlidingPose(
    dt: number,
    horizontalSpeed: number,
    bankTarget: number,
    verticalVel: number
  ): void {
    this.setPoseMode('gliding');
    this.restoreRestPose();
    this.gliderGroup.visible = true;
    this.gliderTime += dt;

    const kSmooth = Math.min(1, dt * 8.5);
    this.gliderBankSmooth = THREE.MathUtils.lerp(this.gliderBankSmooth, THREE.MathUtils.clamp(bankTarget, -0.44, 0.44), kSmooth);
    const speedRatio = THREE.MathUtils.clamp(horizontalSpeed / 14.2, 0.25, 1.25);
    const targetPitch = THREE.MathUtils.clamp(0.05 - speedRatio * 0.14 + verticalVel * 0.022, -0.18, 0.14);
    this.gliderPitchSmooth = THREE.MathUtils.lerp(this.gliderPitchSmooth, targetPitch, kSmooth);

    // 滑翔伞整体压坡 + 空气升力微浮颤动
    const bobY = Math.sin(this.gliderTime * 3.4) * 0.035;
    this.gliderGroup.position.set(0, 1.98 + bobY, 0.06);
    this.gliderGroup.rotation.order = 'YXZ';
    this.gliderGroup.rotation.set(
      this.gliderPitchSmooth + Math.sin(this.gliderTime * 5.2) * 0.014,
      0,
      this.gliderBankSmooth + Math.cos(this.gliderTime * 4.1) * 0.018
    );

    // 动态更新翼梢气流飘带波浪形态
    for (let idx = 0; idx < this.gliderRibbons.length; idx++) {
      const r = this.gliderRibbons[idx];
      const posAttr = r.geometry.getAttribute('position') as THREE.BufferAttribute;
      const phase = this.gliderTime * (12.0 + speedRatio * 9.0) + idx * 2.1;
      for (let i = 0; i < posAttr.count; i++) {
        const z = posAttr.getZ(i);
        const dist = Math.max(0, -z);
        posAttr.setY(i, Math.sin(phase - dist * 7.5) * 0.065 * dist);
      }
      posAttr.needsUpdate = true;
    }

    // 人物悬吊空气动力学姿态：躯干流畅前倾约 28°，随转向同步轻压坡，抬头眺望前方
    const hips = this.bones.get('Hips');
    const hRq = this.restQuat.get('Hips');
    if (hips && hRq) {
      this.tmpEuler.set(0.44 + speedRatio * 0.10, 0, this.gliderBankSmooth * 0.55);
      hips.quaternion.copy(hRq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }
    const spine1 = this.bones.get('Spine1');
    const s1Rq = this.restQuat.get('Spine1');
    if (spine1 && s1Rq) {
      this.tmpEuler.set(-0.10, 0, 0);
      spine1.quaternion.copy(s1Rq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }
    const neck = this.bones.get('Neck');
    const nRq = this.restQuat.get('Neck');
    if (neck && nRq) {
      this.tmpEuler.set(-0.36, -this.gliderBankSmooth * 0.35, 0);
      neck.quaternion.copy(nRq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }

    // 双腿向后自然流线伸展 + 轻风微摆
    const swayL = Math.sin(this.gliderTime * 3.8) * 0.06;
    const swayR = Math.sin(this.gliderTime * 3.8 + 1.4) * 0.06;
    const lUp = this.bones.get('LeftUpLeg');
    const rUp = this.bones.get('RightUpLeg');
    const lUpRq = this.restQuat.get('LeftUpLeg');
    const rUpRq = this.restQuat.get('RightUpLeg');
    if (lUp && lUpRq) {
      this.tmpEuler.set(-0.18 + swayL, 0, 0.06);
      lUp.quaternion.copy(lUpRq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }
    if (rUp && rUpRq) {
      this.tmpEuler.set(-0.24 + swayR, 0, -0.06);
      rUp.quaternion.copy(rUpRq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }
    const lLeg = this.bones.get('LeftLeg');
    const rLeg = this.bones.get('RightLeg');
    const lLegRq = this.restQuat.get('LeftLeg');
    const rLegRq = this.restQuat.get('RightLeg');
    if (lLeg && lLegRq) {
      this.tmpEuler.set(0.32 - swayL * 0.6, 0, 0);
      lLeg.quaternion.copy(lLegRq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }
    if (rLeg && rLegRq) {
      this.tmpEuler.set(0.40 - swayR * 0.6, 0, 0);
      rLeg.quaternion.copy(rLegRq).multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
    }

    // 更新世界矩阵，使用真实双骨骼 IK 将双手自然前伸上举精准紧握 A 字操纵杆防滑握把 (x = ±0.31, y = -0.56, z = 0.48)！
    this.root.updateMatrixWorld(true);
    const lGripW = this.tmpIkHandL.set(0.31, -0.56, 0.48).applyMatrix4(this.gliderGroup.matrixWorld);
    const rGripW = this.tmpIkHandR.set(-0.31, -0.56, 0.48).applyMatrix4(this.gliderGroup.matrixWorld);
    const lElbowPole = this.tmpIkPoleL.set(0.72, 1.22, 0.22).applyMatrix4(this.root.matrixWorld);
    const rElbowPole = this.tmpIkPoleR.set(-0.72, 1.22, 0.22).applyMatrix4(this.root.matrixWorld);
    this.solveTwoBoneIK('LeftArm', 'LeftForeArm', 'LeftHand', lGripW, lElbowPole);
    this.solveTwoBoneIK('RightArm', 'RightForeArm', 'RightHand', rGripW, rElbowPole);
  }

  public playEmote(emote: EmoteId | null): void {
    this.activeEmote = emote;
    this.emoteElapsed = 0;
    if (this.emoteSprite) {
      this.root.remove(this.emoteSprite);
      (this.emoteSprite.material as THREE.SpriteMaterial).map?.dispose();
      this.emoteSprite.material.dispose();
      this.emoteSprite = null;
    }
    if (!emote) return;
    const labels: Record<EmoteId, string> = {
      wave: '👋 嗨~ 同学好！',
      dance: '💃 蹦迪摇起来！',
      lie: '🛌 躺平摆烂中...',
      salute: '🫡 报告！收到！',
      heart: '💖 比心心~',
    };
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 72;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'rgba(255,253,249,0.92)';
    ctx.strokeStyle = 'rgba(37,99,235,0.65)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(10, 8, 300, 56, 28);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labels[emote], 160, 36);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(1.65, 0.37, 1);
    sp.position.set(0, 2.28, 0);
    this.root.add(sp);
    this.emoteSprite = sp;
  }

  public getActiveEmote(): EmoteId | null {
    return this.activeEmote;
  }

  /** 触发 3 段连击近战动作（0=右斜劈/直拳，1=反手横扫/左勾拳，2=重击砸地/上勾终结） */
  public triggerMeleeSwing(comboStep: 0 | 1 | 2 = 0): void {
    this.swingCombo = comboStep;
    this.swingDuration = comboStep === 2 ? 0.44 : 0.34;
    this.swingTimer = this.swingDuration;
  }

  /** 触发轻伤上半身受击硬直（不锁移动，真实反馈） */
  public triggerHitFlinch(sideSign = 1): void {
    this.flinchSign = sideSign >= 0 ? 1 : -1;
    this.flinchTimer = this.flinchDuration;
  }

  /** 防暴警盾格挡震颤反馈 */
  public triggerShieldBlock(): void {
    this.shieldBlockTimer = 0.24;
  }

  /** 大喇叭举嘴喊话动作 */
  public triggerMegaphoneRaise(): void {
    this.megaphoneTimer = 0.90;
  }

  /** 切换远程枪械/火箭筒持握瞄准模式 */
  public setRangedMode(enabled: boolean, isSniper = false): void {
    this.rangedMode = enabled;
    this.rangedSniper = enabled && isSniper;
    if (!enabled) this.recoilTimer = 0;
  }

  /** 触发射击/火箭发射后坐力 */
  public triggerRangedRecoil(heavy = false): void {
    this.recoilDuration = heavy ? 0.28 : 0.15;
    this.recoilTimer = this.recoilDuration;
  }

  /** 计算当前手持远程武器枪口/炮口的世界坐标 */
  public getWeaponMuzzleWorldPos(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    if (this.heldWeapon && this.heldWeaponKind && WEAPON_HOLD_PROFILES[this.heldWeaponKind]) {
      const m = WEAPON_HOLD_PROFILES[this.heldWeaponKind].muzzleLocal;
      return out.copy(this.tmpT.set(m[0], m[1], m[2])).applyMatrix4(this.heldWeapon.matrixWorld);
    }
    if (this.heldWeapon) {
      const localTip = this.rangedSniper
        ? this.tmpT.set(0.068, 1.05, 0)
        : this.tmpT.set(0.065, 0.60, 0);
      return out.copy(localTip).applyMatrix4(this.heldWeapon.matrixWorld);
    }
    return out.set(-0.24, 1.32, 0.62).applyMatrix4(this.root.matrixWorld);
  }

  private fadeTo(next: AnimKey, duration = 0.2) {
    if (this.activeKey === next) return;
    const prevAct = this.actions.get(this.activeKey);
    const nextAct = this.actions.get(next);
    if (!nextAct) return;

    nextAct.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prevAct) {
      prevAct.crossFadeTo(nextAct, duration, true);
    }
    this.activeKey = next;
  }

  public updateAnimation(dt: number, horizontalSpeed: number, isSprinting: boolean, grounded: boolean) {
    if (!this.mixer || this.poseMode !== 'normal') return;
    this.animElapsed += dt;

    const movingNow = this.activeKey === 'walk' || this.activeKey === 'run' || this.activeKey === 'jog';
    if (!grounded) {
      if (this.actions.has('jump')) {
        this.fadeTo('jump', 0.12);
      }
    } else if (horizontalSpeed > (movingNow ? 0.15 : 0.28)) {
      if (isSprinting && horizontalSpeed > 1.8) {
        this.fadeTo('run', 0.18);
        const act = this.actions.get('run');
        if (act) act.timeScale = THREE.MathUtils.clamp(horizontalSpeed / 7.8, 0.85, 1.28);
      } else {
        this.fadeTo('walk', 0.2);
        const act = this.actions.get('walk');
        if (act) act.timeScale = THREE.MathUtils.clamp(horizontalSpeed / 2.6, 0.85, 1.45);
      }
    } else {
      this.fadeTo('idle', 0.25);
    }

    this.mixer.update(dt);

    // 整活动作表情姿态
    if (this.activeEmote) {
      this.emoteElapsed += dt;
      const t = this.emoteElapsed;
      const rArm = this.bones.get('RightArm');
      const lArm = this.bones.get('LeftArm');
      const spine = this.bones.get('Spine1');
      if (this.activeEmote === 'wave' && rArm) {
        this.tmpEuler.set(-2.35, 0.25, Math.sin(t * 9.0) * 0.45);
        rArm.quaternion.multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
      } else if (this.activeEmote === 'dance') {
        if (rArm) rArm.quaternion.multiply(this.tmpQExtra.setFromEuler(this.tmpEuler.set(-1.6, 0, Math.sin(t * 8.5) * 0.65)));
        if (lArm) lArm.quaternion.multiply(this.tmpQExtra.setFromEuler(this.tmpEuler.set(-1.6, 0, -Math.sin(t * 8.5) * 0.65)));
        if (spine) spine.quaternion.multiply(this.tmpQExtra.setFromEuler(this.tmpEuler.set(0.08, Math.sin(t * 4.2) * 0.35, Math.sin(t * 8.5) * 0.14)));
      } else if (this.activeEmote === 'salute' && rArm) {
        this.tmpEuler.set(-1.95, 0.55, -0.35);
        rArm.quaternion.multiply(this.tmpQExtra.setFromEuler(this.tmpEuler));
      } else if (this.activeEmote === 'heart') {
        if (rArm) rArm.quaternion.multiply(this.tmpQExtra.setFromEuler(this.tmpEuler.set(-2.45, 0.15, -0.35)));
        if (lArm) lArm.quaternion.multiply(this.tmpQExtra.setFromEuler(this.tmpEuler.set(-2.45, -0.15, 0.35)));
      } else if (this.activeEmote === 'lie') {
        this.root.rotation.x = -Math.PI * 0.46;
        this.root.position.y += 0.22;
      }
      if (this.activeEmote !== 'lie' && this.root.rotation.x !== 0) {
        this.root.rotation.x = 0;
      }
      if (this.emoteSprite) {
        this.emoteSprite.position.y = (this.activeEmote === 'lie' ? 1.05 : 2.28) + Math.sin(t * 4.0) * 0.05;
      }
      return;
    } else if (this.root.rotation.x !== 0) {
      this.root.rotation.x = 0;
    }

    // 短暂前倾亲吻微动作
    if (this.kissTimer > 0) {
      this.kissTimer = Math.max(0, this.kissTimer - dt);
      const t = Math.sin((1 - this.kissTimer / this.kissDuration) * Math.PI);
      this.addBoneEuler('Spine1', 0.28 * t, 0, 0);
      this.addBoneEuler('Neck', 0.22 * t, 0, 0);
    }

    // 轻伤上半身受击硬直（后仰+轻偏头，自然反馈不锁操作）
    if (this.flinchTimer > 0) {
      this.flinchTimer = Math.max(0, this.flinchTimer - dt);
      const f = Math.sin((this.flinchTimer / this.flinchDuration) * Math.PI);
      this.addBoneEuler('Spine1', -0.20 * f, 0.14 * this.flinchSign * f, -0.06 * this.flinchSign * f);
      this.addBoneEuler('Head', -0.22 * f, -0.18 * this.flinchSign * f, 0);
    }

    if (this.shieldBlockTimer > 0) this.shieldBlockTimer = Math.max(0, this.shieldBlockTimer - dt);
    if (this.megaphoneTimer > 0) this.megaphoneTimer = Math.max(0, this.megaphoneTimer - dt);

    const strideBob = horizontalSpeed > 0.3
      ? Math.sin(this.animElapsed * (isSprinting ? 13.5 : 8.8)) * (isSprinting ? 0.036 : 0.020)
      : Math.sin(this.animElapsed * 2.1) * 0.008;
    const strideSway = horizontalSpeed > 0.3
      ? Math.cos(this.animElapsed * (isSprinting ? 6.8 : 4.4)) * (isSprinting ? 0.028 : 0.014)
      : 0;

    // ==================== 1. 远程武器专属双持/扛炮运动姿态 ====================
    if (this.rangedMode && this.heldWeapon) {
      if (this.slashArcMesh.visible) {
        this.slashArcMesh.visible = false;
        this.slashArcMat.opacity = 0;
      }
      let recoilK = 0;
      if (this.recoilTimer > 0) {
        this.recoilTimer = Math.max(0, this.recoilTimer - dt);
        recoilK = Math.sin((this.recoilTimer / this.recoilDuration) * Math.PI);
      }

      if (this.carryStyle === 'shoulder_rpg') {
        // 🚀 重型火箭筒：真正扛在右肩上，左手托前握把，发射时带沉重后坐力与肩部微仰
        const kickZ = -0.14 * recoilK;
        const kickY = 0.075 * recoilK;
        this.addBoneEuler('Spine1', 0.06 - 0.16 * recoilK, -0.14, 0.04);
        this.addBoneEuler('Head', -0.04 + 0.08 * recoilK, 0.12, 0);
        this.root.updateMatrixWorld(true);

        const rTarget = this.tmpT
          .set(-0.24 + strideSway * 0.5, 1.46 + strideBob * 0.6 + kickY, 0.30 + kickZ)
          .applyMatrix4(this.root.matrixWorld);
        const rPole = this.tmpPole.set(-0.68, 1.18, 0.04).applyMatrix4(this.root.matrixWorld);
        this.solveBlendedArmIK('right', rTarget, rPole, 0.96);

        const lTarget = this.tmpT2
          .set(-0.08 + strideSway * 0.5, 1.43 + strideBob * 0.6 + kickY * 0.9, 0.52 + kickZ)
          .applyMatrix4(this.root.matrixWorld);
        const lPole = this.tmpPole2.set(0.32, 1.08, 0.24).applyMatrix4(this.root.matrixWorld);
        this.solveBlendedArmIK('left', lTarget, lPole, 0.92);
      } else if (this.carryStyle === 'sniper_ready' || this.carryStyle === 'rifle_ready') {
        // 🎯 狙击水枪 / 🔫 高压水枪：规范双手据枪运动姿态（右手握把 + 左手稳定护木/前泵）
        const isSniper = this.carryStyle === 'sniper_ready';
        const kickZ = -(isSniper ? 0.10 : 0.045) * recoilK;
        const kickY = (isSniper ? 0.05 : 0.018) * recoilK;
        const runLower = horizontalSpeed > 4.2 && recoilK <= 0.01 ? -0.05 : 0;
        this.addBoneEuler('Spine1', 0.04 - 0.09 * recoilK, -0.16, 0);
        this.addBoneEuler('Head', 0, 0.14, 0);
        this.root.updateMatrixWorld(true);

        const rTarget = this.tmpT
          .set(-0.20 + strideSway * 0.4, (isSniper ? 1.32 : 1.26) + runLower + strideBob * 0.7 + kickY, (isSniper ? 0.42 : 0.40) + kickZ)
          .applyMatrix4(this.root.matrixWorld);
        const rPole = this.tmpPole.set(-0.64, 1.08, -0.06).applyMatrix4(this.root.matrixWorld);
        this.solveBlendedArmIK('right', rTarget, rPole, 0.94);

        const lTarget = this.tmpT2
          .set(-0.05 + strideSway * 0.4, (isSniper ? 1.31 : 1.24) + runLower + strideBob * 0.7 + kickY * 0.85, (isSniper ? 0.68 : 0.58) + kickZ)
          .applyMatrix4(this.root.matrixWorld);
        const lPole = this.tmpPole2.set(0.38, 1.02, 0.14).applyMatrix4(this.root.matrixWorld);
        this.solveBlendedArmIK('left', lTarget, lPole, 0.90);
      } else if (this.carryStyle === 'megaphone_hold') {
        // 📢 恶搞大喇叭：平时轻提胸前，喊话时高举至嘴边
        const raise = this.megaphoneTimer > 0 ? Math.sin(Math.min(1, this.megaphoneTimer / 0.25) * Math.PI * 0.5) : 0;
        this.root.updateMatrixWorld(true);
        const rTarget = this.tmpT
          .set(
            THREE.MathUtils.lerp(-0.26, -0.07, raise),
            THREE.MathUtils.lerp(1.16 + strideBob, 1.48, raise),
            THREE.MathUtils.lerp(0.32, 0.36, raise)
          )
          .applyMatrix4(this.root.matrixWorld);
        const rPole = this.tmpPole.set(-0.65, 1.06, -0.05).applyMatrix4(this.root.matrixWorld);
        this.solveBlendedArmIK('right', rTarget, rPole, 0.88);
      }
      return;
    }

    // ==================== 2. 近战 3 段连击动作（左右拳 / 长杆连扫 / 盾击 / 重击砸地） ====================
    if (this.swingTimer > 0) {
      this.swingTimer = Math.max(0, this.swingTimer - dt);
      const p = 1 - this.swingTimer / this.swingDuration; // 0 -> 1
      const isBare = !this.heldWeapon;
      const isShield = this.carryStyle === 'shield_brace';
      const isHeavy = this.carryStyle === 'heavy_onehand' || this.swingCombo === 2;
      const useLeftPunch = isBare && this.swingCombo === 1;

      // 躯干发力扭转（蓄力反拧 → 击中顺拧 → 收势回正）
      let twist = 0;
      let lean = 0;
      if (p < 0.24) {
        const t = p / 0.24;
        twist = (useLeftPunch ? 0.24 : -0.26) * t;
        lean = (isHeavy ? -0.14 : -0.06) * t;
      } else if (p < 0.56) {
        const t = (p - 0.24) / 0.32;
        twist = THREE.MathUtils.lerp(useLeftPunch ? 0.24 : -0.26, useLeftPunch ? -0.34 : 0.38, t);
        lean = THREE.MathUtils.lerp(isHeavy ? -0.14 : -0.06, isHeavy ? 0.22 : 0.12, t);
      } else {
        const t = (p - 0.56) / 0.44;
        twist = THREE.MathUtils.lerp(useLeftPunch ? -0.34 : 0.38, 0, t);
        lean = THREE.MathUtils.lerp(isHeavy ? 0.22 : 0.12, 0, t);
      }
      this.addBoneEuler('Spine1', lean, twist, 0);
      this.addBoneEuler('Head', -lean * 0.5, -twist * 0.55, 0);
      this.root.updateMatrixWorld(true);

      let tx: number, ty: number, tz: number;
      if (isShield) {
        // 🛡️ 盾牌前顶撞击（蓄力收胸 → 猛冲前推）
        if (p < 0.22) {
          const t = p / 0.22;
          tx = THREE.MathUtils.lerp(-0.14, -0.22, t);
          ty = 1.20;
          tz = THREE.MathUtils.lerp(0.38, 0.24, t);
        } else if (p < 0.50) {
          const t = (p - 0.22) / 0.28;
          tx = THREE.MathUtils.lerp(-0.22, -0.02, t);
          ty = THREE.MathUtils.lerp(1.20, 1.28, t);
          tz = THREE.MathUtils.lerp(0.24, 0.78, t);
        } else {
          const t = (p - 0.50) / 0.50;
          tx = THREE.MathUtils.lerp(-0.02, -0.14, t);
          ty = THREE.MathUtils.lerp(1.28, 1.20, t);
          tz = THREE.MathUtils.lerp(0.78, 0.38, t);
        }
      } else if (useLeftPunch) {
        // ✊ 连击 2：左手快速直/勾拳
        if (p < 0.22) {
          const t = p / 0.22;
          tx = THREE.MathUtils.lerp(0.24, 0.36, t);
          ty = THREE.MathUtils.lerp(1.18, 1.24, t);
          tz = THREE.MathUtils.lerp(0.20, 0.10, t);
        } else if (p < 0.46) {
          const t = (p - 0.22) / 0.24;
          tx = THREE.MathUtils.lerp(0.36, -0.06, t);
          ty = THREE.MathUtils.lerp(1.24, 1.32, t);
          tz = THREE.MathUtils.lerp(0.10, 0.74, t);
        } else {
          const t = (p - 0.46) / 0.54;
          tx = THREE.MathUtils.lerp(-0.06, 0.24, t);
          ty = THREE.MathUtils.lerp(1.32, 1.16, t);
          tz = THREE.MathUtils.lerp(0.74, 0.18, t);
        }
      } else if (this.swingCombo === 1 && !isBare) {
        // 🧹 连击 2（持械）：反手从左向右横扫
        if (p < 0.24) {
          const t = p / 0.24;
          tx = THREE.MathUtils.lerp(-0.24, 0.24, t);
          ty = THREE.MathUtils.lerp(1.12, 1.28, t);
          tz = THREE.MathUtils.lerp(0.22, 0.32, t);
        } else if (p < 0.50) {
          const t = (p - 0.24) / 0.26;
          tx = THREE.MathUtils.lerp(0.24, -0.44, t);
          ty = THREE.MathUtils.lerp(1.28, 1.18, t);
          tz = THREE.MathUtils.lerp(0.32, 0.66, t);
        } else {
          const t = (p - 0.50) / 0.50;
          tx = THREE.MathUtils.lerp(-0.44, -0.28, t);
          ty = THREE.MathUtils.lerp(1.18, 1.08, t);
          tz = THREE.MathUtils.lerp(0.66, 0.24, t);
        }
      } else if (this.swingCombo === 2) {
        // 💥 连击 3（终结重击）：高举蓄力 → 凌厉劈砸 / 上勾终结
        if (p < 0.28) {
          const t = p / 0.28;
          tx = THREE.MathUtils.lerp(-0.30, -0.20, t);
          ty = THREE.MathUtils.lerp(1.12, isBare ? 0.96 : 1.72, t);
          tz = THREE.MathUtils.lerp(0.20, isBare ? 0.08 : 0.02, t);
        } else if (p < 0.52) {
          const t = (p - 0.28) / 0.24;
          tx = THREE.MathUtils.lerp(-0.20, 0.06, t);
          ty = THREE.MathUtils.lerp(isBare ? 0.96 : 1.72, isBare ? 1.56 : 0.92, t);
          tz = THREE.MathUtils.lerp(0.05, 0.74, t);
        } else {
          const t = (p - 0.52) / 0.48;
          tx = THREE.MathUtils.lerp(0.06, -0.30, t);
          ty = THREE.MathUtils.lerp(isBare ? 1.56 : 0.92, 1.08, t);
          tz = THREE.MathUtils.lerp(0.74, 0.22, t);
        }
      } else {
        // ⚔️ 连击 1：右斜劈 / 右直拳
        if (p < 0.24) {
          const t = p / 0.24;
          tx = THREE.MathUtils.lerp(-0.32, -0.46, t);
          ty = THREE.MathUtils.lerp(1.08, isBare ? 1.24 : 1.48, t);
          tz = THREE.MathUtils.lerp(0.18, 0.08, t);
        } else if (p < 0.46) {
          const t = (p - 0.24) / 0.22;
          tx = THREE.MathUtils.lerp(-0.46, 0.06, t);
          ty = THREE.MathUtils.lerp(isBare ? 1.24 : 1.48, isBare ? 1.30 : 1.16, t);
          tz = THREE.MathUtils.lerp(0.08, 0.72, t);
        } else {
          const t = (p - 0.46) / 0.54;
          tx = THREE.MathUtils.lerp(0.06, -0.30, t);
          ty = THREE.MathUtils.lerp(isBare ? 1.30 : 1.16, 1.06, t);
          tz = THREE.MathUtils.lerp(0.72, 0.20, t);
        }
      }

      const blend = p < 0.12 ? p / 0.12 : p > 0.74 ? (1 - p) / 0.26 : 1.0;
      const targetW = this.tmpT.set(tx, ty, tz).applyMatrix4(this.root.matrixWorld);
      const poleW = this.tmpIkPoleW
        .set(useLeftPunch ? 0.78 : -0.82, 1.14, -0.26)
        .applyMatrix4(this.root.matrixWorld);
      this.solveBlendedArmIK(useLeftPunch ? 'left' : 'right', targetW, poleW, blend);

      // 挥击光弧特效（连击 3 呈现亮金色强光弧，反手扫反转轨迹）
      if (p >= 0.22 && p <= 0.62) {
        const s = (p - 0.22) / 0.40;
        this.slashArcMesh.visible = true;
        this.slashArcMat.color.setHex(this.swingCombo === 2 ? 0xfbbf24 : isShield ? 0x38bdf8 : 0xfff3c4);
        if (this.swingCombo === 1 && !isBare) {
          this.slashArcMesh.rotation.set(-Math.PI * 0.44, -0.55 + s * 1.25, 0.28);
        } else if (this.swingCombo === 2 && !isBare) {
          this.slashArcMesh.rotation.set(-0.25 + s * 1.1, 0.05, Math.PI * 0.46);
        } else {
          this.slashArcMesh.rotation.set(-Math.PI * 0.42, 0.40 - s * 1.22, -0.36);
        }
        this.slashArcMesh.position.set(0.02, 1.20 - s * 0.14, 0.30);
        this.slashArcMesh.scale.setScalar((this.swingCombo === 2 ? 1.08 : 0.88) + s * 0.28);
        this.slashArcMat.opacity = Math.sin(s * Math.PI) * (this.swingCombo === 2 ? 0.85 : 0.66);
      } else {
        this.slashArcMesh.visible = false;
        this.slashArcMat.opacity = 0;
      }
      return;
    } else if (this.slashArcMesh.visible) {
      this.slashArcMesh.visible = false;
      this.slashArcMat.opacity = 0;
    }

    // ==================== 3. 常规步行/跑步/待机时的近战武器自然稳持姿态（杜绝穿腿/乱甩） ====================
    if (this.heldWeapon) {
      this.root.updateMatrixWorld(true);
      if (this.carryStyle === 'shield_brace') {
        // 防暴警盾：始终护在胸前右侧，受击格挡时轻微向内抗震
        const blk = this.shieldBlockTimer > 0 ? Math.sin((this.shieldBlockTimer / 0.24) * Math.PI) : 0;
        const rTarget = this.tmpT
          .set(-0.15 + strideSway * 0.4, 1.21 + strideBob * 0.7 + blk * 0.04, 0.40 - blk * 0.10)
          .applyMatrix4(this.root.matrixWorld);
        const rPole = this.tmpPole.set(-0.62, 1.04, 0.02).applyMatrix4(this.root.matrixWorld);
        this.solveBlendedArmIK('right', rTarget, rPole, 0.90);
      } else if (this.carryStyle === 'pole_melee') {
        // 长杆武器（扫把/雨伞/树枝）：斜提于体侧前方，跑步时微扬绝不穿腿穿身
        const runLift = isSprinting ? 0.08 : horizontalSpeed > 0.3 ? 0.04 : 0;
        const rTarget = this.tmpT
          .set(-0.34 + strideSway * 0.8, 0.98 + runLift + strideBob, 0.26 + (isSprinting ? 0.08 : 0))
          .applyMatrix4(this.root.matrixWorld);
        const rPole = this.tmpPole.set(-0.68, 1.04, -0.22).applyMatrix4(this.root.matrixWorld);
        this.solveBlendedArmIK('right', rTarget, rPole, horizontalSpeed > 0.3 ? 0.64 : 0.72);
      } else if (this.carryStyle === 'heavy_onehand') {
        // 高数砖头书 / 交通锥：稳妥提于身侧偏前
        const rTarget = this.tmpT
          .set(-0.33 + strideSway * 0.7, 0.95 + strideBob, 0.22)
          .applyMatrix4(this.root.matrixWorld);
        const rPole = this.tmpPole.set(-0.64, 1.02, -0.18).applyMatrix4(this.root.matrixWorld);
        this.solveBlendedArmIK('right', rTarget, rPole, 0.58);
      }
    }
  }
}
