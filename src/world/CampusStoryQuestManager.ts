import * as THREE from 'three';
import type { CampusAudio } from './CampusAudio';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { createContactShadowMesh } from './VisualPolish';

export type StoryRigAssetId = 'npc-professor' | 'npc-male-casual' | 'npc-male-academy' | 'npc-female-pure' | 'npc-female-sporty';
export type StoryNpcRigFactory = (
  assetId: StoryRigAssetId,
  heightMeters: number,
  coatTintHex?: number
) => { group: THREE.Group; bones: Map<string, THREE.Object3D>; mixer?: THREE.AnimationMixer } | null;

export interface DialogueChoice {
  label: string;
  reply?: string;
  action?: 'accept' | 'next' | 'close';
}

export interface DialogueLine {
  speaker: string;
  role: string;
  avatar: string;
  text: string;
  choices?: DialogueChoice[];
}

export interface StoryChapterSummary {
  index: number;
  chapterNo: number;
  title: string;
  summary: string;
  rankFrom: number;
  rankTo: number;
  rewardCash: number;
  rewardScore: number;
  bonusLabel?: string;
  completed: boolean;
  active: boolean;
}

export interface StoryHudState {
  chapterNo: number;
  totalChapters: number;
  chapterTitle: string;
  objective: string;
  distMeters: number;
  timeLeftSec: number | null;
  progressText: string;
  rank: number;
  targetPos: [number, number] | null;
  isFinishedAll: boolean;
  hasActiveStory: boolean;
  completedCount: number;
}

export interface StoryInteractPrompt {
  label: string;
  mobileLabel: string;
  kind: 'npc' | 'item';
}

export interface StoryHooks {
  onShowDialogue: (lines: DialogueLine[], onFinish: (accepted: boolean) => void) => void;
  onToast: (msg: string) => void;
  onChapterComplete: (evt: {
    chapterNo: number;
    title: string;
    rankFrom: number;
    rankTo: number;
    rewardCash: number;
    rewardScore: number;
    bonusLabel?: string;
    isFinal: boolean;
  }) => void;
  onStageBusAtStation: () => void;
  onTriggerWanted: (reason: string, level: number) => void;
  onClearWanted: () => void;
  onGrantBonus: (chapterNo: number) => void;
  onEnemyAttackPlayer?: (damage: number, enemyName: string) => void;
}

interface ChapterDef {
  id: string;
  chapterNo: number;
  title: string;
  summary: string;
  rankFrom: number;
  rankTo: number;
  rewardCash: number;
  rewardScore: number;
  bonusLabel?: string;
}

interface StoryNpcVisual {
  id: string;
  name: string;
  role: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  group: THREE.Group;
  marker: THREE.Sprite;
  markerMat: THREE.SpriteMaterial;
  markerTex: THREE.CanvasTexture;
  ring: THREE.Mesh;
  mixer?: THREE.AnimationMixer;
}

interface StoryItemVisual {
  id: string;
  label: string;
  kind: 'usb' | 'herb' | 'box' | 'seal';
  x: number;
  y: number;
  z: number;
  collected: boolean;
  group: THREE.Group;
  core: THREE.Object3D;
}

interface StoryEnemy {
  id: string;
  name: string;
  school: 'yzu' | 'njtech';
  pos: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  defeated: boolean;
  group: THREE.Group;
  hpFill: THREE.Mesh;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  leftLegRest: THREE.Quaternion;
  rightLegRest: THREE.Quaternion;
  leftArmRest: THREE.Quaternion;
  rightArmRest: THREE.Quaternion;
  attackCooldown: number;
  throwCooldown: number;
  staggerTimer: number;
  flankSign: number;
  detourTimer: number;
  detourAng: number;
  runPhase: number;
  shoutCooldown: number;
  hitFlash: number;
  defeatTimer: number;
  defeatVelX: number;
  defeatVelZ: number;
  bubble: { sprite: THREE.Sprite; tex: THREE.CanvasTexture; mat: THREE.SpriteMaterial; timer: number } | null;
  bobPhase: number;
}

interface EnemyProjectile {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  enemyName: string;
  damage: number;
}

interface FireworkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  mat: THREE.MeshBasicMaterial;
}

interface PersistedStory {
  completedCount: number;
  currentRank: number;
}

const STORAGE_KEY = 'ujs_story_v1';

const CHAPTERS: ChapterDef[] = [
  {
    id: 'ch1_nature_usb',
    chapterNo: 1,
    title: '抢救 Nature 封面 U 盘',
    summary: '在图书馆 1F 接李馆员求助，上 2F 取回 U 盘并限时送达计院北门',
    rankFrom: 486,
    rankTo: 312,
    rewardCash: 80,
    rewardScore: 300,
  },
  {
    id: 'ch2_herb_nobel',
    chapterNo: 2,
    title: '百草园的诺奖秘药',
    summary: '过东湖桥采 3 株奇草，用水枪击退星海与云川串子',
    rankFrom: 312,
    rankTo: 188,
    rewardCash: 120,
    rewardScore: 400,
    bonusLabel: '高压水枪 + 烟雾弹×1',
  },
  {
    id: 'ch3_qs_bus',
    chapterNo: 3,
    title: 'QS 评审团专车护航',
    summary: '驾驶 1 路校巴护送评审团依次停靠图书馆、医学院与三山楼',
    rankFrom: 188,
    rankTo: 76,
    rewardCash: 150,
    rewardScore: 500,
  },
  {
    id: 'ch4_blackout',
    chapterNo: 4,
    title: '学术直播大停电危机',
    summary: '限时复位 3 处配电箱，甩开误报追捕的保卫处并回电气院复命',
    rankFrom: 76,
    rankTo: 18,
    rewardCash: 200,
    rewardScore: 600,
    bonusLabel: '防弹战术背心 + 氮气瓶×2',
  },
  {
    id: 'ch5_world_no1',
    chapterNo: 5,
    title: '终极冲刺：登顶世界第一！',
    summary: '艺术学院取回终审印章，冲回图书馆广场见证母校登顶 QS #1！',
    rankFrom: 18,
    rankTo: 1,
    rewardCash: 500,
    rewardScore: 1000,
    bonusLabel: '🏆 世界第一庆典烟花',
  },
  {
    id: 'ch6_sanshan_mystery',
    chapterNo: 6,
    title: '第二卷 · 三山秘闻',
    summary: '前往三山楼找苏学姐，找回遗落在 1F 大厅与 2F 走廊的 2 份珍贵手稿',
    rankFrom: 1,
    rankTo: 1,
    rewardCash: 180,
    rewardScore: 500,
  },
  {
    id: 'ch7_flower_guardian',
    chapterNo: 7,
    title: '第二卷 · 花海守护者',
    summary: '药学院东口接单，前往东湖百草花海击退 3 名捣乱的友校串子',
    rankFrom: 1,
    rankTo: 1,
    rewardCash: 260,
    rewardScore: 700,
  },
  {
    id: 'ch8_campus_festival',
    chapterNo: 8,
    title: '第二卷 · 青春音乐节',
    summary: '限时 150s 点亮 3 处校园舞台信标，返回图书馆广场燃放全服庆典烟花！',
    rankFrom: 1,
    rankTo: 1,
    rewardCash: 450,
    rewardScore: 1200,
    bonusLabel: '🏆 校园传奇称号',
  },
];

function makeMarkerSprite(symbol: '!' | '?', colorHex: string): {
  sprite: THREE.Sprite;
  tex: THREE.CanvasTexture;
  mat: THREE.SpriteMaterial;
} {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
  ctx.strokeStyle = colorHex;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(64, 64, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.font = '900 72px "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = colorHex;
  ctx.fillText(symbol, 64, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.92, 0.92, 1);
  return { sprite, tex, mat };
}

function makeEnemyBubbleSprite(text: string): {
  sprite: THREE.Sprite;
  tex: THREE.CanvasTexture;
  mat: THREE.SpriteMaterial;
} {
  const c = document.createElement('canvas');
  c.width = 420;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.roundRect(14, 14, 392, 68, 22);
  ctx.fill();
  ctx.stroke();
  ctx.font = 'bold 28px "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#0f172a';
  ctx.fillText(text.slice(0, 14), 210, 49);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.3, 0.52, 1);
  return { sprite, tex, mat };
}

let cachedRivalLogoTex: Record<'yzu' | 'njtech', THREE.Texture> | null = null;
const logoLoader = new THREE.TextureLoader();

/** 加载真实官方下载的星海学院 / 云川工学院 校徽 PNG（存于 /assets/textures/） */
function getRivalLogoTexture(school: 'yzu' | 'njtech'): THREE.Texture {
  if (!cachedRivalLogoTex) {
    const loadLogo = (url: string): THREE.Texture => {
      const tex = logoLoader.load(url);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };
    cachedRivalLogoTex = {
      yzu: loadLogo('/assets/textures/yzu_logo.png'),
      njtech: loadLogo('/assets/textures/njtech_logo.png'),
    };
  }
  return cachedRivalLogoTex[school];
}

/** 构造贴上真实官方校标 PNG 的反派串子模型（优先复用已缓存骨骼 GLB 角色，0 KB 新增下载） */
function buildRivalSpyBody(
  school: 'yzu' | 'njtech',
  rigFactory: StoryNpcRigFactory | null
): {
  group: THREE.Group;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  isRigged: boolean;
} {
  const isYzu = school === 'yzu';
  const coatHex = isYzu ? 0x065f46 : 0x1e3a8a;
  const g = new THREE.Group();
  let leftLeg: THREE.Object3D;
  let rightLeg: THREE.Object3D;
  let leftArm: THREE.Object3D;
  let rightArm: THREE.Object3D;
  let isRigged = false;

  const rigged = rigFactory ? rigFactory('npc-male-casual', 1.78, coatHex) : null;
  if (rigged) {
    isRigged = true;
    g.add(rigged.group);
    leftLeg = rigged.bones.get('LeftUpLeg') ?? new THREE.Object3D();
    rightLeg = rigged.bones.get('RightUpLeg') ?? new THREE.Object3D();
    leftArm = rigged.bones.get('LeftArm') ?? new THREE.Object3D();
    rightArm = rigged.bones.get('RightArm') ?? new THREE.Object3D();
  } else {
    g.add(createContactShadowMesh(0.76, 0.76, 0.38));
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xecc7a6, roughness: 0.65 });
    const coatMat = new THREE.MeshStandardMaterial({ color: coatHex, roughness: 0.76 });
    const pantMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.84 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.60 });
    const tieMat = new THREE.MeshStandardMaterial({ color: isYzu ? 0xfbbf24 : 0xef4444, roughness: 0.55 });

    leftLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.60, 6, 10), pantMat);
    leftLeg.position.set(-0.11, 0.42, 0);
    rightLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.60, 6, 10), pantMat);
    rightLeg.position.set(0.11, 0.42, 0);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.20, 0.30, 8, 12), coatMat);
    torso.scale.set(1.06, 1.0, 0.68);
    torso.position.set(0, 1.08, 0);
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.32, 0.03), tieMat);
    tie.position.set(0, 1.12, 0.145);
    leftArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.42, 6, 8), coatMat);
    leftArm.position.set(-0.28, 1.08, 0);
    rightArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.42, 6, 8), coatMat);
    rightArm.position.set(0.28, 1.08, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 12), skinMat);
    head.position.set(0, 1.56, 0);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.163, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
    hair.position.set(0, 1.58, -0.01);
    g.add(leftLeg, rightLeg, torso, tie, leftArm, rightArm, head, hair);
  }

  const logoTex = getRivalLogoTexture(school);
  const whiteDiscMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const logoMat = new THREE.MeshBasicMaterial({ map: logoTex, transparent: true, side: THREE.DoubleSide });

  const addBadge = (r: number, x: number, y: number, z: number, ry: number) => {
    const bg = new THREE.Mesh(new THREE.CircleGeometry(r + 0.02, 24), whiteDiscMat);
    bg.position.set(x, y, z);
    bg.rotation.y = ry;
    const fg = new THREE.Mesh(new THREE.CircleGeometry(r, 24), logoMat);
    const nz = Math.cos(ry) * 0.008;
    const nx = Math.sin(ry) * 0.008;
    fg.position.set(x + nx, y, z + nz);
    fg.rotation.y = ry;
    g.add(bg, fg);
  };

  // 脸部正面 + 胸前 + 后背 均贴上官方真实校徽 PNG
  addBadge(0.22, 0, 1.57, isRigged ? 0.195 : 0.172, 0);
  addBadge(0.18, 0, 1.20, isRigged ? 0.165 : 0.145, 0);
  addBadge(0.20, 0, 1.20, isRigged ? -0.155 : -0.145, Math.PI);

  // 头顶学校名称横幅
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 48;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = isYzu ? 'rgba(4,120,87,0.92)' : 'rgba(30,58,138,0.92)';
  ctx.fillRect(0, 0, 256, 48);
  ctx.strokeStyle = isYzu ? '#fbbf24' : '#f87171';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 44);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 22px "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(isYzu ? '星海学院串子' : '云川工学院串子', 128, 25);
  const nameTex = new THREE.CanvasTexture(c);
  nameTex.colorSpace = THREE.SRGBColorSpace;
  const nameTag = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, transparent: true, depthTest: false }));
  nameTag.scale.set(1.65, 0.31, 1);
  nameTag.position.set(0, 2.02, 0);
  g.add(nameTag);

  return { group: g, leftLeg, rightLeg, leftArm, rightArm, isRigged };
}

function buildSimpleNpcBody(coatColor: number, tieColor: number, glasses = false): THREE.Group {
  const g = new THREE.Group();
  g.add(createContactShadowMesh(0.76, 0.76, 0.38));
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xecc7a6, roughness: 0.65 });
  const coatMat = new THREE.MeshStandardMaterial({ color: coatColor, roughness: 0.78 });
  const pantMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.84 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.60 });
  const tieMat = new THREE.MeshStandardMaterial({ color: tieColor, roughness: 0.55 });

  const leftLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.60, 6, 10), pantMat);
  leftLeg.position.set(-0.11, 0.42, 0);
  const rightLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.60, 6, 10), pantMat);
  rightLeg.position.set(0.11, 0.42, 0);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.20, 0.30, 8, 12), coatMat);
  torso.scale.set(1.06, 1.0, 0.68);
  torso.position.set(0, 1.08, 0);
  const tie = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.32, 0.03), tieMat);
  tie.position.set(0, 1.12, 0.145);
  const armL = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.42, 6, 8), coatMat);
  armL.position.set(-0.28, 1.08, 0);
  const armR = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.42, 6, 8), coatMat);
  armR.position.set(0.28, 1.08, 0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 12), skinMat);
  head.position.set(0, 1.56, 0);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.163, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
  hair.position.set(0, 1.58, -0.01);
  g.add(leftLeg, rightLeg, torso, tie, armL, armR, head, hair);

  if (glasses) {
    const shade = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.055, 0.035),
      new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.2, metalness: 0.6 })
    );
    shade.position.set(0, 1.57, 0.145);
    g.add(shade);
  }
  return g;
}

/**
 * 「校园风云」核心主线剧情任务引擎（第一卷：助力校园成为世界第一名校 QS #1）
 * - 数据驱动章节与步骤状态机，后续扩建新学院/室内只需新增章节配置
 * - 零阴影开销、轻量粒子与本地进度持久化（ujs_story_v1）
 */
export class CampusStoryQuestManager {
  public readonly group = new THREE.Group();
  private completedCount = 0;
  private currentRank = 486;
  /** 当前章节内阶段：0=待接取对话 1..N=进行中步骤 */
  private stage = 0;
  private subDone = 0;
  private timeLeft: number | null = null;
  private stopHoldTimer = 0;
  private elapsed = 0;
  private tmpFrustumSphere = new THREE.Sphere();
  private blackoutWantedTriggered = false;
  private sanshanPos: { x: number; y: number; z: number; rotY: number } | null = null;

  public setSanshanTransform(t?: { x: number; y: number; z: number; rotY: number }): void {
    this.sanshanPos = t ?? null;
    if (this.completedCount === 5) this.rebuildStageVisuals();
  }

  public getCompletedCount(): number {
    return this.completedCount;
  }

  private activeNpcs: StoryNpcVisual[] = [];
  private activeItems: StoryItemVisual[] = [];
  private activeEnemies: StoryEnemy[] = [];
  private enemyProjectiles: EnemyProjectile[] = [];
  private projGeo = new THREE.SphereGeometry(0.18, 8, 6);
  private yzuProjMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
  private njtechProjMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
  private beaconGroup: THREE.Group | null = null;
  private beaconRing: THREE.Mesh | null = null;
  private ringGeo = new THREE.TorusGeometry(1.0, 0.09, 8, 28).rotateX(Math.PI / 2);
  private pillarGeo = new THREE.CylinderGeometry(0.36, 0.72, 24, 14, 1, true);
  private beaconMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private ringMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.9 });

  private fireworks: FireworkParticle[] = [];
  private fireworkTimer = 0;
  private fireworkWavesLeft = 0;
  private fireworkCenter = new THREE.Vector3(2, 12, 48);
  private fwGeo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
  private npcRigFactory: StoryNpcRigFactory | null = null;
  private physics: PhysicsWorld | null = null;
  private obstacleCircles: { x: number; z: number; r: number }[] = [];
  private tmpRayOrigin = new THREE.Vector3();
  private tmpRayDir = new THREE.Vector3();
  private tmpSwingQ = new THREE.Quaternion();
  private tmpSwingAxis = new THREE.Vector3(1, 0, 0);

  /** 注入骨骼 GLB 工厂（NPC 模板加载完成后调用 refreshVisuals 自动热升级剧情 NPC 与串子） */
  public setNpcRigFactory(factory: StoryNpcRigFactory): void {
    this.npcRigFactory = factory;
  }

  /** 注入 Rapier 物理世界与树干/圣诞树避障圆，彻底消除剧情反派穿墙穿树穿模 */
  public setPhysicsAndObstacles(
    physics: PhysicsWorld,
    obstacles: { x: number; z: number; r: number }[]
  ): void {
    this.physics = physics;
    this.obstacleCircles = obstacles;
  }

  /** 玩家与主线静态 NPC 防穿模碰撞分离（禁止径直穿人而过） */
  public resolvePlayerCollision(playerPos: THREE.Vector3): void {
    for (const n of this.activeNpcs) {
      if (n.id === 'ch1_li') continue; // 李馆员由 CampusNpcManager 统一分离
      if (Math.abs(playerPos.y - n.y) > 1.8) continue;
      const dx = playerPos.x - n.x;
      const dz = playerPos.z - n.z;
      const dist = Math.hypot(dx, dz);
      const minD = 0.72;
      if (dist > 0.001 && dist < minD) {
        const push = minD - dist;
        playerPos.x += (dx / dist) * push;
        playerPos.z += (dz / dist) * push;
      }
    }
  }

  /** 综合判定剧情敌人从 (fromX, fromZ) 迈向 (nx, nz) 是否撞到建筑、湖水、树干、圣诞树或 Rapier 实景墙体 */
  private isEnemyStepBlocked(fromX: number, fromY: number, fromZ: number, nx: number, nz: number): boolean {
    if (this.isBlocked(nx, nz)) return true;
    for (let i = 0; i < this.obstacleCircles.length; i++) {
      const ob = this.obstacleCircles[i];
      const minR = ob.r + 0.45;
      if (Math.abs(nx - ob.x) > minR + 0.6 || Math.abs(nz - ob.z) > minR + 0.6) continue;
      const curD = Math.hypot(fromX - ob.x, fromZ - ob.z);
      const nxtD = Math.hypot(nx - ob.x, nz - ob.z);
      if (nxtD < minR && nxtD < curD) return true;
    }
    if (this.physics) {
      const dx = nx - fromX;
      const dz = nz - fromZ;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.005) {
        const ux = dx / dist;
        const uz = dz / dist;
        const px = -uz;
        const pz = ux;
        this.tmpRayDir.set(ux, 0, uz);
        const rayLen = dist + 0.48;
        for (const side of [0, -0.32, 0.32]) {
          for (const py of [fromY + 0.62, fromY + 1.25]) {
            this.tmpRayOrigin.set(fromX + px * side, py, fromZ + pz * side);
            const hit = this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, rayLen);
            if (hit !== null && hit < dist + 0.42) return true;
          }
        }
      }
    }
    return false;
  }

  public refreshVisuals(): void {
    this.rebuildStageVisuals();
  }

  private busStops: { label: string; x: number; z: number; quote: string }[] = [
    { label: '图书馆正门广场站', x: 14.0, z: 62.0, quote: 'QS 评委：“图书馆建筑群气势恢宏，加 50 分！”' },
    { label: '医学院·玉带路站', x: 165.0, z: 254.0, quote: 'QS 评委：“校园绿化与交通秩序堪称世界一流！”' },
    { label: '三山楼广场站', x: 368.0, z: 212.0, quote: 'QS 评委：“太震撼了！咱们学校绝对是潜力黑马！”' },
  ];

  constructor(
    private readonly sampleGroundY: (x: number, z: number) => number,
    private readonly audio: CampusAudio,
    private readonly isBlocked: (x: number, z: number) => boolean = () => false
  ) {
    this.group.name = 'CampusStoryQuest';
    this.pillarGeo.translate(0, 12, 0);
    this.loadProgress();
    this.rebuildStageVisuals();
  }

  private loadProgress(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedStory>;
      if (Number.isFinite(parsed.completedCount)) {
        this.completedCount = Math.max(0, Math.min(CHAPTERS.length, Math.round(parsed.completedCount!)));
      }
      if (Number.isFinite(parsed.currentRank)) {
        this.currentRank = Math.max(1, Math.min(486, Math.round(parsed.currentRank!)));
      }
    } catch {
      // ignore storage errors
    }
  }

  private saveProgress(): void {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ completedCount: this.completedCount, currentRank: this.currentRank })
      );
    } catch {
      // ignore storage errors
    }
  }

  public getCurrentRank(): number {
    return this.currentRank;
  }

  public restoreProgress(completedCount: number): void {
    const next = Math.max(0, Math.min(CHAPTERS.length, Math.round(completedCount)));
    this.completedCount = next;
    this.currentRank = next > 0 ? CHAPTERS[next - 1].rankTo : 486;
    this.stage = 0;
    this.subDone = 0;
    this.timeLeft = null;
    this.stopHoldTimer = 0;
    this.blackoutWantedTriggered = false;
    this.saveProgress();
    this.rebuildStageVisuals();
  }

  public getChapterSummaries(): StoryChapterSummary[] {
    return CHAPTERS.map((ch, idx) => ({
      index: idx,
      chapterNo: ch.chapterNo,
      title: ch.title,
      summary: ch.summary,
      rankFrom: ch.rankFrom,
      rankTo: ch.rankTo,
      rewardCash: ch.rewardCash,
      rewardScore: ch.rewardScore,
      bonusLabel: ch.bonusLabel,
      completed: idx < this.completedCount,
      active: idx === this.completedCount,
    }));
  }

  public resetStory(): void {
    this.completedCount = 0;
    this.currentRank = 486;
    this.stage = 0;
    this.subDone = 0;
    this.timeLeft = null;
    this.stopHoldTimer = 0;
    this.blackoutWantedTriggered = false;
    this.saveProgress();
    this.rebuildStageVisuals();
  }

  private clearVisuals(): void {
    for (const n of this.activeNpcs) {
      this.group.remove(n.group);
      n.markerTex.dispose();
      n.markerMat.dispose();
    }
    this.activeNpcs = [];
    for (const it of this.activeItems) {
      this.group.remove(it.group);
    }
    this.activeItems = [];
    for (const e of this.activeEnemies) {
      this.group.remove(e.group);
      if (e.bubble) {
        e.bubble.tex.dispose();
        e.bubble.mat.dispose();
      }
    }
    this.activeEnemies = [];
    for (const p of this.enemyProjectiles) {
      this.group.remove(p.mesh);
    }
    this.enemyProjectiles = [];
    if (this.beaconGroup) {
      this.group.remove(this.beaconGroup);
      this.beaconGroup = null;
      this.beaconRing = null;
    }
  }

  private setBeacon(x: number, y: number, z: number, radius = 2.6): void {
    if (this.beaconGroup) {
      this.group.remove(this.beaconGroup);
      this.beaconGroup = null;
      this.beaconRing = null;
    }
    const g = new THREE.Group();
    g.position.set(x, y + 0.08, z);
    const ring = new THREE.Mesh(this.ringGeo, this.ringMat);
    ring.scale.setScalar(radius);
    const pillar = new THREE.Mesh(this.pillarGeo, this.beaconMat);
    pillar.scale.set(radius * 0.62, 1.0, radius * 0.62);
    g.add(ring, pillar);
    this.group.add(g);
    this.beaconGroup = g;
    this.beaconRing = ring;
  }

  private spawnNpc(
    id: string,
    name: string,
    role: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    symbol: '!' | '?',
    coatColor: number,
    tieColor: number,
    withBody: boolean,
    preferredAsset?: StoryRigAssetId
  ): void {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = yaw;
    let npcMixer: THREE.AnimationMixer | undefined;
    if (withBody) {
      const preferFemale =
        preferredAsset === 'npc-female-pure' ||
        preferredAsset === 'npc-female-sporty' ||
        name.includes('学姐') ||
        name.includes('姑娘') ||
        name.includes('小姐') ||
        name.includes('女士') ||
        name.includes('女');
      const preferProf =
        !preferFemale &&
        (preferredAsset === 'npc-professor' ||
          role.includes('教授') ||
          role.includes('院长') ||
          role.includes('主任') ||
          name.includes('教授') ||
          name.includes('院长') ||
          name.includes('博士') ||
          name.includes('主任'));
      const assetId: StoryRigAssetId =
        preferredAsset ?? (preferFemale ? 'npc-female-pure' : preferProf ? 'npc-professor' : 'npc-male-casual');
      const rigHeight = assetId === 'npc-female-pure' ? 1.65 : assetId === 'npc-female-sporty' ? 1.66 : 1.74;
      // 保留真实女性大学生与教授的原装精细服装贴图，避免被纯色染脏
      const keepOriginalOutfit = preferProf || assetId === 'npc-female-pure' || assetId === 'npc-female-sporty';
      const rigged = this.npcRigFactory
        ? this.npcRigFactory(assetId, rigHeight, keepOriginalOutfit ? undefined : coatColor)
        : null;
      if (rigged) {
        g.add(rigged.group);
        npcMixer = rigged.mixer;
      } else {
        g.add(buildSimpleNpcBody(coatColor, tieColor, preferProf));
      }
    }
    const m = makeMarkerSprite(symbol, '#fbbf24');
    m.sprite.position.set(0, withBody ? 2.45 : 2.68, 0);
    g.add(m.sprite);

    const ring = new THREE.Mesh(this.ringGeo, this.ringMat);
    ring.scale.setScalar(1.45);
    ring.position.y = 0.07;
    g.add(ring);

    this.group.add(g);
    this.activeNpcs.push({
      id,
      name,
      role,
      x,
      y,
      z,
      yaw,
      group: g,
      marker: m.sprite,
      markerMat: m.mat,
      markerTex: m.tex,
      ring,
      mixer: npcMixer,
    });
    this.setBeacon(x, y, z, 2.2);
  }

  private spawnItem(id: string, label: string, kind: StoryItemVisual['kind'], x: number, y: number, z: number): void {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    let core: THREE.Object3D;
    if (kind === 'usb') {
      core = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.16, 0.84),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
      );
      core.position.y = 1.15;
    } else if (kind === 'herb') {
      core = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.42, 0),
        new THREE.MeshBasicMaterial({ color: 0x34d399 })
      );
      core.position.y = 0.85;
    } else if (kind === 'box') {
      core = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 1.35, 0.56),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b })
      );
      core.position.y = 0.68;
    } else {
      core = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.36, 0.62, 12),
        new THREE.MeshBasicMaterial({ color: 0xfde047 })
      );
      core.position.y = 1.15;
    }
    const halo = new THREE.Mesh(this.ringGeo, this.ringMat);
    halo.scale.setScalar(1.55);
    halo.position.y = 0.08;
    g.add(core, halo);
    this.group.add(g);
    this.activeItems.push({ id, label, kind, x, y, z, collected: false, group: g, core });
  }

  private spawnEnemies(stageTag: 'ch2' | 'ch5' | 'ch7' = 'ch2'): void {
    const spots: { id: string; name: string; school: 'yzu' | 'njtech'; x: number; z: number; taunt: string; flank: number }[] =
      stageTag === 'ch7'
        ? [
            { id: 'ch7_yzu_1', name: '星海学院捣乱者', school: 'yzu', x: 214.0, z: -38.0, taunt: '这片花海归我们管啦！', flank: -1 },
            { id: 'ch7_njtech_1', name: '云川工学院捣乱者', school: 'njtech', x: 228.0, z: -48.0, taunt: '云川来踩花拍照啦！', flank: 1 },
            { id: 'ch7_yzu_2', name: '星海学院头目', school: 'yzu', x: 220.0, z: -60.0, taunt: '想赶我们走？先过我这关！', flank: 0 },
          ]
        : stageTag === 'ch5'
        ? [
            { id: 'boss_yzu', name: '星海学院串子头目', school: 'yzu', x: -120.5, z: 36.2, taunt: '星海串子守印！别想登顶第一！', flank: -1 },
            { id: 'boss_njtech', name: '云川工学院串子头目', school: 'njtech', x: -121.2, z: 42.2, taunt: '云川来砸场子啦！', flank: 1 },
          ]
        : [
            // 已彻底移出药学院建筑多边形 (X[124.5..203.0], Z[-21.6..21.6])，置身东侧开阔百草花海
            { id: 'spy_yzu', name: '星海学院串子', school: 'yzu', x: 222.0, z: -14.0, taunt: '星海串子来抢奇草啦！接招！', flank: -1 },
            { id: 'spy_njtech', name: '云川工学院串子', school: 'njtech', x: 236.0, z: -28.0, taunt: '云川包抄抢样本！别跑！', flank: 1 },
          ];
    for (const sp of spots) {
      let sx = sp.x;
      let sz = sp.z;
      if (this.isBlocked(sx, sz)) {
        for (let r = 4; r <= 24; r += 4) {
          let found = false;
          for (let k = 0; k < 8; k++) {
            const ang = (k / 8) * Math.PI * 2;
            const tx = sp.x + Math.cos(ang) * r;
            const tz = sp.z + Math.sin(ang) * r;
            if (!this.isBlocked(tx, tz)) { sx = tx; sz = tz; found = true; break; }
          }
          if (found) break;
        }
      }
      const y = this.sampleGroundY(sx, sz);
      const g = new THREE.Group();
      g.position.set(sx, y, sz);
      const rig = buildRivalSpyBody(sp.school, this.npcRigFactory);
      g.add(rig.group);
      const bg = new THREE.Mesh(
        new THREE.PlaneGeometry(1.0, 0.14),
        new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide })
      );
      bg.position.set(0, 2.34, 0);
      const hpFill = new THREE.Mesh(
        new THREE.PlaneGeometry(0.94, 0.09),
        new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide })
      );
      hpFill.position.set(0, 2.34, 0.01);
      g.add(bg, hpFill);
      this.group.add(g);

      const enemy: StoryEnemy = {
        id: sp.id,
        name: sp.name,
        school: sp.school,
        pos: new THREE.Vector3(sx, y, sz),
        yaw: 0,
        hp: stageTag === 'ch5' ? 80 : 60,
        maxHp: stageTag === 'ch5' ? 80 : 60,
        defeated: false,
        group: g,
        hpFill,
        leftLeg: rig.leftLeg,
        rightLeg: rig.rightLeg,
        leftArm: rig.leftArm,
        rightArm: rig.rightArm,
        leftLegRest: rig.leftLeg.quaternion.clone(),
        rightLegRest: rig.rightLeg.quaternion.clone(),
        leftArmRest: rig.leftArm.quaternion.clone(),
        rightArmRest: rig.rightArm.quaternion.clone(),
        attackCooldown: 0.9,
        throwCooldown: 1.8 + Math.random() * 0.8,
        staggerTimer: 0,
        flankSign: sp.flank,
        detourTimer: 0,
        detourAng: 0,
        runPhase: Math.random() * Math.PI * 2,
        shoutCooldown: 2.5,
        hitFlash: 0,
        defeatTimer: 0,
        defeatVelX: 0,
        defeatVelZ: 0,
        bubble: null,
        bobPhase: Math.random() * Math.PI * 2,
      };
      this.setEnemyBubble(enemy, sp.taunt, 4.8);
      this.activeEnemies.push(enemy);
    }
  }

  private setEnemyBubble(e: StoryEnemy, text: string, duration = 2.6): void {
    if (e.bubble) {
      e.group.remove(e.bubble.sprite);
      e.bubble.tex.dispose();
      e.bubble.mat.dispose();
      e.bubble = null;
    }
    const b = makeEnemyBubbleSprite(text);
    b.sprite.position.set(0, 2.75, 0);
    e.group.add(b.sprite);
    e.bubble = { ...b, timer: duration };
  }

  private rebuildStageVisuals(): void {
    this.clearVisuals();
    if (this.completedCount >= CHAPTERS.length) return;
    const ch = this.completedCount; // 0..4

    if (ch === 0) {
      if (this.stage === 0) {
        // 复用图书馆 1F 现有李馆员，只在其头顶挂载金色 ! 与光环
        this.spawnNpc('ch1_li', '李馆员', '图书馆总务', 0.5, 2.05, -18.6, 0, '!', 0x1e3a5f, 0xfbbf24, false);
      } else if (this.stage === 1) {
        this.spawnItem('ch1_usb', 'Nature 实验 U 盘', 'usb', -23.0, 6.05, -29.6);
        this.setBeacon(-23.0, 6.05, -29.6, 2.0);
      } else if (this.stage === 2) {
        const gy = this.sampleGroundY(-105.0, 210.0);
        this.spawnNpc('ch1_zhou', '周博士', '计算机学院', -105.0, gy, 210.0, 0, '?', 0x1d4ed8, 0xffffff, true);
      }
    } else if (ch === 1) {
      // 药学院红砖双翼中央大门前广场 (139.0, 27.2)，面向西侧东湖来路
      const pgy = this.sampleGroundY(139.0, 27.2);
      if (this.stage === 0) {
        this.spawnNpc('ch2_zhang', '张教授', '药学院院长', 139.0, pgy, 27.2, -1.35, '!', 0x065f46, 0xfbbf24, true, 'npc-professor');
      } else if (this.stage === 1) {
        const herbs: [number, number][] = [[216.0, -24.0], [232.0, 14.0], [248.0, -46.0]];
        herbs.forEach(([hx, hz], i) => {
          this.spawnItem(`ch2_herb_${i}`, `诺奖奇草 #${i + 1}`, 'herb', hx, this.sampleGroundY(hx, hz), hz);
        });
        this.setBeacon(herbs[0][0], this.sampleGroundY(herbs[0][0], herbs[0][1]), herbs[0][1], 2.4);
      } else if (this.stage === 2) {
        this.spawnEnemies();
        this.setBeacon(222, this.sampleGroundY(222, -18), -18, 4.0);
      } else if (this.stage === 3) {
        this.spawnNpc('ch2_zhang_end', '张教授', '药学院院长', 139.0, pgy, 27.2, -1.35, '?', 0x065f46, 0xfbbf24, true, 'npc-professor');
      }
    } else if (ch === 2) {
      if (this.stage === 0) {
        const hy = this.sampleGroundY(-14.0, 112.5);
        this.spawnNpc('ch3_lin', '林主任', '教务处', -14.0, hy, 112.5, 0.2, '!', 0x334155, 0x38bdf8, true);
      } else if (this.stage === 1) {
        const stop = this.busStops[this.subDone] ?? this.busStops[0];
        this.setBeacon(stop.x, this.sampleGroundY(stop.x, stop.z), stop.z, 5.2);
      } else if (this.stage === 2) {
        const sy = this.sampleGroundY(368.0, 212.0);
        this.spawnNpc('ch3_lin_end', '林主任', '教务处', 368.0, sy, 212.0, -1.4, '?', 0x334155, 0x38bdf8, true);
      }
    } else if (ch === 3) {
      const ey = this.sampleGroundY(-105.0, 184.5);
      if (this.stage === 0) {
        this.spawnNpc('ch4_chen', '陈教授', '电气学院', -105.0, ey, 184.5, Math.PI, '!', 0x7c2d12, 0xfacc15, true);
      } else if (this.stage === 1) {
        const boxes: [number, number][] = [[68.0, 118.0], [118.0, -14.0], [252.0, 206.0]];
        boxes.forEach(([bx, bz], i) => {
          this.spawnItem(`ch4_box_${i}`, `校园配电箱 #${i + 1}`, 'box', bx, this.sampleGroundY(bx, bz), bz);
        });
        this.setBeacon(boxes[0][0], this.sampleGroundY(boxes[0][0], boxes[0][1]), boxes[0][1], 2.8);
      } else if (this.stage === 2) {
        this.spawnNpc('ch4_chen_end', '陈教授', '电气学院', -105.0, ey, 184.5, Math.PI, '?', 0x7c2d12, 0xfacc15, true);
      }
    } else if (ch === 4) {
      if (this.stage === 0) {
        const sy = this.sampleGroundY(368.0, 212.0);
        this.spawnNpc('ch5_wang', '王主任', '校办总指挥', 368.0, sy, 212.0, -1.4, '!', 0x991b1b, 0xfbbf24, true);
      } else if (this.stage === 1) {
        const ay = this.sampleGroundY(-126.0, 38.5);
        this.spawnItem('ch5_seal', '美育终审印章', 'seal', -126.0, ay, 38.5);
        this.spawnEnemies('ch5');
        this.setBeacon(-126.0, ay, 38.5, 2.8);
      } else if (this.stage === 2) {
        const ly = this.sampleGroundY(2.0, 48.0);
        this.spawnNpc('ch5_wang_end', '王主任', '校办总指挥', 2.0, ly, 48.0, 0, '?', 0x991b1b, 0xfbbf24, true);
      }
    } else if (ch === 5) {
      const t = this.sanshanPos;
      const cosS = t ? Math.cos(t.rotY) : 1;
      const sinS = t ? Math.sin(t.rotY) : 0;
      const l2w = (lx: number, ly: number, lz: number): [number, number, number] =>
        t ? [t.x + lx * cosS + lz * sinS, t.y + ly, t.z - lx * sinS + lz * cosS] : [368 + lx, this.sampleGroundY(368 + lx, 212 + lz) + ly, 212 + lz];
      const suYaw = t ? t.rotY : 0;
      if (this.stage === 0) {
        const [sx, , sz] = l2w(0, 0, 22.0);
        // 第 6 章「苏学姐」匹配 2 号黑长直清冷学姐 (Sendagaya_Shino / npc-female-sporty)
        this.spawnNpc('ch6_su', '苏学姐', '文学院研会', sx, this.sampleGroundY(sx, sz), sz, suYaw, '!', 0x6d28d9, 0xfde68a, true, 'npc-female-sporty');
      } else if (this.stage === 1) {
        const [m1x, m1y, m1z] = l2w(0.0, 0.78, 0.0);
        const [m2x, m2y, m2z] = l2w(-20.0, 4.35, 7.0);
        this.spawnItem('ch6_ms_1', '三山古籍手稿 #1（1F八卦厅）', 'usb', m1x, m1y, m1z);
        this.spawnItem('ch6_ms_2', '三山古籍手稿 #2（2F走廊）', 'usb', m2x, m2y, m2z);
        this.setBeacon(m1x, m1y, m1z, 2.6);
      } else if (this.stage === 2) {
        const [sx, , sz] = l2w(0, 0, 22.0);
        this.spawnNpc('ch6_su_end', '苏学姐', '文学院研会', sx, this.sampleGroundY(sx, sz), sz, suYaw, '?', 0x6d28d9, 0xfde68a, true, 'npc-female-sporty');
      }
    } else if (ch === 6) {
      const pgy = this.sampleGroundY(130.0, -24.5);
      if (this.stage === 0) {
        this.spawnNpc('ch7_lin', '花海园丁', '东湖绿化队', 130.0, pgy, -24.5, -1.4, '!', 0x15803d, 0xfacc15, true, 'npc-male-academy');
      } else if (this.stage === 1) {
        this.spawnEnemies('ch7');
        this.setBeacon(220.0, this.sampleGroundY(220.0, -48.0), -48.0, 4.5);
      } else if (this.stage === 2) {
        this.spawnNpc('ch7_lin_end', '花海园丁', '东湖绿化队', 130.0, pgy, -24.5, -1.4, '?', 0x15803d, 0xfacc15, true, 'npc-male-academy');
      }
    } else if (ch === 7) {
      if (this.stage === 0) {
        const sy = this.sampleGroundY(-89.0, 120.5);
        this.spawnNpc('ch8_dir', '庆典总策划', '学生会', -89.0, sy, 120.5, 0, '!', 0xdb2777, 0xfef08a, true, 'npc-female-pure');
      } else if (this.stage === 1) {
        const stages: [number, number, string][] = [
          [-126.0, 38.5, '艺术学院舞台信标'],
          [176.0, -32.0, '东湖观景亭舞台信标'],
          [368.0, 212.0, '三山楼广场舞台信标'],
        ];
        stages.forEach(([sx, sz, lbl], i) => {
          this.spawnItem(`ch8_st_${i}`, lbl, 'seal', sx, this.sampleGroundY(sx, sz), sz);
        });
        this.setBeacon(stages[0][0], this.sampleGroundY(stages[0][0], stages[0][1]), stages[0][1], 3.2);
      } else if (this.stage === 2) {
        const ly = this.sampleGroundY(2.0, 46.0);
        this.spawnNpc('ch8_dir_end', '庆典总策划', '学生会', 2.0, ly, 46.0, 0, '?', 0xdb2777, 0xfef08a, true, 'npc-female-pure');
      }
    }
  }

  public getNearestInteract(pos: THREE.Vector3): StoryInteractPrompt | null {
    for (const n of this.activeNpcs) {
      if (Math.abs(pos.y - n.y) > 2.6) continue;
      if (Math.hypot(pos.x - n.x, pos.z - n.z) <= 3.6) {
        return { label: `与 ${n.name} 对话（主线）`, mobileLabel: '对话', kind: 'npc' };
      }
    }
    for (const it of this.activeItems) {
      if (it.collected || Math.abs(pos.y - it.y) > 2.8) continue;
      if (Math.hypot(pos.x - it.x, pos.z - it.z) <= 3.2) {
        return { label: `拾取「${it.label}」`, mobileLabel: '采集', kind: 'item' };
      }
    }
    return null;
  }

  private finishCurrentChapter(hooks: StoryHooks): void {
    const ch = CHAPTERS[this.completedCount];
    if (!ch) return;
    this.completedCount++;
    this.currentRank = ch.rankTo;
    this.stage = 0;
    this.subDone = 0;
    this.timeLeft = null;
    this.stopHoldTimer = 0;
    this.blackoutWantedTriggered = false;
    this.saveProgress();
    this.audio.playMissionSuccess();
    hooks.onGrantBonus(ch.chapterNo);
    const isFinal = this.completedCount >= CHAPTERS.length;
    if (isFinal) {
      this.spawnVictoryFireworks(new THREE.Vector3(2, 13, 46));
    }
    hooks.onChapterComplete({
      chapterNo: ch.chapterNo,
      title: ch.title,
      rankFrom: ch.rankFrom,
      rankTo: ch.rankTo,
      rewardCash: ch.rewardCash,
      rewardScore: ch.rewardScore,
      bonusLabel: ch.bonusLabel,
      isFinal,
    });
    this.rebuildStageVisuals();
  }

  public interact(pos: THREE.Vector3, hooks: StoryHooks): boolean {
    // 1. 优先检查任务采集物
    for (const it of this.activeItems) {
      if (it.collected || Math.abs(pos.y - it.y) > 2.8) continue;
      if (Math.hypot(pos.x - it.x, pos.z - it.z) <= 3.2) {
        it.collected = true;
        it.group.visible = false;
        this.audio.playCheckpointBeep();
        const ch = this.completedCount;
        if (ch === 0 && this.stage === 1) {
          this.stage = 2;
          this.timeLeft = 120;
          hooks.onToast('已拿到 Nature 实验 U 盘！120s 内送往计算机学院北门周博士！');
          this.rebuildStageVisuals();
        } else if (ch === 1 && this.stage === 1) {
          this.subDone++;
          hooks.onToast(`已采摘 ${it.label}（${this.subDone}/3）`);
          const nextUncollected = this.activeItems.find((x) => !x.collected);
          if (nextUncollected) {
            this.setBeacon(nextUncollected.x, nextUncollected.y, nextUncollected.z, 2.4);
          } else {
            this.stage = 2;
            hooks.onToast('⚠️ 警告！星海学院与云川工学院的串子来花海抢样本啦，快用水枪击退他们！');
            this.rebuildStageVisuals();
          }
        } else if (ch === 3 && this.stage === 1) {
          this.subDone++;
          hooks.onToast(`已复位 ${it.label}（${this.subDone}/3）`);
          if (this.subDone === 2 && !this.blackoutWantedTriggered) {
            this.blackoutWantedTriggered = true;
            hooks.onTriggerWanted('深夜飙车抢修引发保卫处误报！甩开或回电气院说明情况！', 2);
          }
          const nextBox = this.activeItems.find((x) => !x.collected);
          if (nextBox) {
            this.setBeacon(nextBox.x, nextBox.y, nextBox.z, 2.8);
          } else {
            this.stage = 2;
            this.timeLeft = null;
            hooks.onToast('全部配电箱已复位！速回电气学院南门向陈教授复命澄清！');
            this.rebuildStageVisuals();
          }
        } else if (ch === 4 && this.stage === 1) {
          if (this.activeEnemies.some((e) => !e.defeated)) {
            it.collected = false;
            it.group.visible = true;
            hooks.onToast('⚠️ 先击退拦路的星海学院串子与云川工学院串子头目，才能拿走终审印章！');
            return true;
          }
          this.stage = 2;
          hooks.onToast('已取得美育终审印章！火速冲回图书馆正门大广场见证历史！');
          this.rebuildStageVisuals();
        } else if (ch === 5 && this.stage === 1) {
          this.subDone++;
          hooks.onToast(`已找回 ${it.label}（${this.subDone}/2）`);
          const next = this.activeItems.find((x) => !x.collected);
          if (next) {
            this.setBeacon(next.x, next.y, next.z, 2.6);
          } else {
            this.stage = 2;
            hooks.onToast('2 份古籍手稿已集齐！速回三山楼南广场交给苏学姐！');
            this.rebuildStageVisuals();
          }
        } else if (ch === 7 && this.stage === 1) {
          this.subDone++;
          hooks.onToast(`已点亮 ${it.label}（${this.subDone}/3）`);
          const next = this.activeItems.find((x) => !x.collected);
          if (next) {
            this.setBeacon(next.x, next.y, next.z, 3.2);
          } else {
            this.stage = 2;
            this.timeLeft = null;
            hooks.onToast('全部 3 处舞台信标已点亮！速回图书馆南广场开启音乐节庆典！');
            this.rebuildStageVisuals();
          }
        }
        return true;
      }
    }

    // 2. 检查剧情 NPC 对话
    for (const n of this.activeNpcs) {
      if (Math.abs(pos.y - n.y) > 2.6) continue;
      if (Math.hypot(pos.x - n.x, pos.z - n.z) <= 3.6) {
        this.openNpcDialogue(n, hooks);
        return true;
      }
    }
    return false;
  }

  private openNpcDialogue(npc: StoryNpcVisual, hooks: StoryHooks): void {
    const ch = this.completedCount;
    if (ch === 0 && this.stage === 0) {
      hooks.onShowDialogue(
        [
          {
            speaker: '李馆员',
            role: '图书馆 1F 总务',
            avatar: '📚',
            text: '同学快来！QS 世界大学评审明天一早截止，计算机学院周博士把登顶封面的 Nature 实验 U 盘落在咱们 2 楼阅览室啦！',
          },
          {
            speaker: '李馆员',
            role: '图书馆 1F 总务',
            avatar: '📚',
            text: '去 2F 靠窗书桌拿回 U 盘，顺便冲到计算机学院北门亲手交给他。帮母校把排名先往上抬一大截！',
            choices: [
              { label: '包在我身上！', action: 'accept' },
              { label: '有啥奖励？', reply: '完成立刻发 ¥80 饭卡钱 + 300 声望积分，世界排名飙升 174 名！', action: 'accept' },
            ],
          },
        ],
        (accepted) => {
          if (accepted) {
            this.stage = 1;
            hooks.onToast('主线启动：上图书馆 2F 拾取发光的「Nature 实验 U 盘」');
            this.rebuildStageVisuals();
          }
        }
      );
    } else if (ch === 0 && this.stage === 2) {
      hooks.onShowDialogue(
        [
          {
            speaker: '周博士',
            role: '计算机学院',
            avatar: '💻',
            text: '救星啊！这盘数据刚跑出全球最强 AI 基准！我马上上传 arXiv 和 Nature 官网！',
            choices: [{ label: '母校起飞！', action: 'accept' }],
          },
        ],
        () => this.finishCurrentChapter(hooks)
      );
    } else if (ch === 1 && this.stage === 0) {
      hooks.onShowDialogue(
        [
          {
            speaker: '张教授',
            role: '药学院院长',
            avatar: '🌿',
            text: '排名升到 #312 啦！我刚在东湖百草花海培育出 3 株突破性药草，可听说有友校学术探子也在附近晃悠……',
          },
          {
            speaker: '张教授',
            role: '药学院院长',
            avatar: '🌿',
            text: '快帮我过桥把 3 株发光的「诺奖奇草」采回来！记得备好水枪，遇上抢样本的别客气！',
            choices: [{ label: '马上过桥去采！', action: 'accept' }],
          },
        ],
        (accepted) => {
          if (accepted) {
            this.stage = 1;
            this.subDone = 0;
            hooks.onToast('主线进展：前往东湖百草花海采摘 3 株发光「诺奖奇草」');
            this.rebuildStageVisuals();
          }
        }
      );
    } else if (ch === 1 && this.stage === 3) {
      hooks.onShowDialogue(
        [
          {
            speaker: '张教授',
            role: '药学院院长',
            avatar: '🌿',
            text: '干得漂亮！那俩探子吓得连眼镜都飞了。有了这 3 株奇草，今年诺奖风向标稳稳指向咱们母校！',
            choices: [{ label: '收下奖金和装备', action: 'accept' }],
          },
        ],
        () => this.finishCurrentChapter(hooks)
      );
    } else if (ch === 2 && this.stage === 0) {
      hooks.onShowDialogue(
        [
          {
            speaker: '林主任',
            role: '教务处',
            avatar: '🚌',
            text: '大事不好！QS 国际评审团刚到泓江西路校巴站，结果 1 路司机吃坏肚子请假了！',
          },
          {
            speaker: '林主任',
            role: '教务处',
            avatar: '🚌',
            text: '我把 1 路校巴停到你旁边了，快亲自开车带评委依次打卡图书馆、医学院和三山楼！',
            choices: [{ label: '交给我这名老司机！', action: 'accept' }],
          },
        ],
        (accepted) => {
          if (accepted) {
            this.stage = 1;
            this.subDone = 0;
            this.stopHoldTimer = 0;
            hooks.onStageBusAtStation();
            hooks.onToast('1 路校巴已就位！上车依次驶入 3 大光圈并停稳上下客');
            this.rebuildStageVisuals();
          }
        }
      );
    } else if (ch === 2 && this.stage === 2) {
      hooks.onShowDialogue(
        [
          {
            speaker: '林主任',
            role: '教务处',
            avatar: '🚌',
            text: '太稳了！评审团直呼这是他们坐过最丝滑的校园巴士，当场把母校送进了全球前 100！',
            choices: [{ label: '继续冲刺前 20！', action: 'accept' }],
          },
        ],
        () => this.finishCurrentChapter(hooks)
      );
    } else if (ch === 3 && this.stage === 0) {
      hooks.onShowDialogue(
        [
          {
            speaker: '陈教授',
            role: '电气学院',
            avatar: '⚡',
            text: '糟糕！全球学术直播马上开始，东线 3 个配电箱突然跳闸！',
          },
          {
            speaker: '陈教授',
            role: '电气学院',
            avatar: '⚡',
            text: '你有 140 秒飙车复位全部 3 个配电箱！万一保卫处误会追你，先避开或用烟雾弹冲回来找我澄清！',
            choices: [{ label: '马上出发抢修！', action: 'accept' }],
          },
        ],
        (accepted) => {
          if (accepted) {
            this.stage = 1;
            this.subDone = 0;
            this.timeLeft = 140;
            this.blackoutWantedTriggered = false;
            hooks.onToast('限电抢修启动：140s 内复位 3 处闪烁配电箱！');
            this.rebuildStageVisuals();
          }
        }
      );
    } else if (ch === 3 && this.stage === 2) {
      hooks.onClearWanted();
      hooks.onShowDialogue(
        [
          {
            speaker: '陈教授',
            role: '电气学院',
            avatar: '⚡',
            text: '全校灯火通明！我已经跟保卫处解释清楚啦，警报全解除！母校直接跃升全球第 18！',
            choices: [{ label: '准备冲击世界第一！', action: 'accept' }],
          },
        ],
        () => this.finishCurrentChapter(hooks)
      );
    } else if (ch === 4 && this.stage === 0) {
      hooks.onShowDialogue(
        [
          {
            speaker: '王主任',
            role: '校办总指挥',
            avatar: '🏆',
            text: '最后一步！QS 榜单只差最后一份「美育终审印章」，就在西边艺术学院广场！',
          },
          {
            speaker: '王主任',
            role: '校办总指挥',
            avatar: '🏆',
            text: '160 秒内取回印章，并冲回图书馆正门大广场交给我就行！全校师生都在等你加冕世界第一！',
            choices: [{ label: '为了母校，全力冲刺！', action: 'accept' }],
          },
        ],
        (accepted) => {
          if (accepted) {
            this.stage = 1;
            this.timeLeft = 160;
            hooks.onToast('终章开始：160s 内前往艺术学院广场取回「终审印章」！');
            this.rebuildStageVisuals();
          }
        }
      );
    } else if (ch === 4 && this.stage === 2) {
      hooks.onShowDialogue(
        [
          {
            speaker: '王主任',
            role: '校办总指挥',
            avatar: '🏆',
            text: '印章已盖下！官方刚刚宣布：母校正式登顶世界第一名校（QS #1）！',
          },
          {
            speaker: '王主任',
            role: '校办总指挥',
            avatar: '🏆',
            text: '全服鸣炮庆祝！这 ¥500 大奖与「校园功勋」荣耀属于你，尽情在你的世界第一校园里畅玩吧！',
            choices: [{ label: '🎉 母校世界第一！', action: 'accept' }],
          },
        ],
        () => this.finishCurrentChapter(hooks)
      );
    } else if (ch === 5 && this.stage === 0) {
      hooks.onShowDialogue(
        [
          { speaker: '苏学姐', role: '文学院研会', avatar: '👩‍🎓', text: '欢迎来到第二卷！三山楼刚翻新开放，两份百年建校手稿分别遗落在 1F 八卦大厅和 2F 走廊里。' },
          { speaker: '苏学姐', role: '文学院研会', avatar: '👩‍🎓', text: '帮我找回这两份手稿，奖你 ¥180 饭卡钱！', choices: [{ label: '马上进楼寻找！', action: 'accept' }] },
        ],
        (ok) => {
          if (ok) {
            this.stage = 1;
            this.subDone = 0;
            hooks.onToast('第二卷开启：前往三山楼 1F 八卦厅与 2F 走廊寻回 2 份手稿！');
            this.rebuildStageVisuals();
          }
        }
      );
    } else if (ch === 5 && this.stage === 2) {
      hooks.onShowDialogue(
        [{ speaker: '苏学姐', role: '文学院研会', avatar: '👩‍🎓', text: '太感谢啦！两份手稿完好无损，这是 ¥180 报酬！', choices: [{ label: '继续下一章！', action: 'accept' }] }],
        () => this.finishCurrentChapter(hooks)
      );
    } else if (ch === 6 && this.stage === 0) {
      hooks.onShowDialogue(
        [
          { speaker: '花海园丁', role: '东湖绿化队', avatar: '🌸', text: '不好啦！有 3 个友校串子闯进东湖百草花海乱踩拍照，我们根本劝不住！' },
          { speaker: '花海园丁', role: '东湖绿化队', avatar: '🌸', text: '快去补给餐车挑件趁手的装备（水枪/火箭筒/大喇叭），把他们赶出去吧！', choices: [{ label: '交给我守护花海！', action: 'accept' }] },
        ],
        (ok) => {
          if (ok) {
            this.stage = 1;
            hooks.onToast('前往东湖百草花海击退 3 名捣乱的友校串子！');
            this.rebuildStageVisuals();
          }
        }
      );
    } else if (ch === 6 && this.stage === 2) {
      hooks.onShowDialogue(
        [{ speaker: '花海园丁', role: '东湖绿化队', avatar: '🌸', text: '花海保住啦！这 ¥260 绿化奖金请收下！', choices: [{ label: '准备音乐节！', action: 'accept' }] }],
        () => this.finishCurrentChapter(hooks)
      );
    } else if (ch === 7 && this.stage === 0) {
      hooks.onShowDialogue(
        [
          { speaker: '庆典总策划', role: '学生会', avatar: '🎉', text: '压轴终章「青春音乐节」要开场啦！还差艺术学院、东湖观景亭、三山楼三处舞台信标没有点亮！' },
          { speaker: '庆典总策划', role: '学生会', avatar: '🎉', text: '你有 150 秒全部点亮，然后冲回图书馆南广场——全服烟花和 ¥450 大奖等你来领！', choices: [{ label: '全速冲刺！', action: 'accept' }] },
        ],
        (ok) => {
          if (ok) {
            this.stage = 1;
            this.subDone = 0;
            this.timeLeft = 150;
            hooks.onToast('音乐节启动：150s 内点亮 3 处舞台信标！');
            this.rebuildStageVisuals();
          }
        }
      );
    } else if (ch === 7 && this.stage === 2) {
      hooks.onShowDialogue(
        [{ speaker: '庆典总策划', role: '学生会', avatar: '🎉', text: '音乐节开幕！你正式解锁【🏆 校园传奇】荣誉称号与 ¥450 终极奖金！', choices: [{ label: '🎆 尽情狂欢！', action: 'accept' }] }],
        () => this.finishCurrentChapter(hooks)
      );
    } else {
      hooks.onShowDialogue(
        [{ speaker: npc.name, role: npc.role, avatar: '🎓', text: '感谢你一路帮助母校！', choices: [{ label: '好的', action: 'close' }] }],
        () => {}
      );
    }
  }

  private damageEnemy(enemy: StoryEnemy, dmg: number, weaponLabel: string, pushFrom?: THREE.Vector3): void {
    if (enemy.defeated) return;
    enemy.hp = Math.max(0, enemy.hp - dmg);
    enemy.hitFlash = 0.25;
    enemy.staggerTimer = 0.22;
    enemy.hpFill.scale.x = Math.max(0.01, enemy.hp / enemy.maxHp);
    if (pushFrom) {
      const dx = enemy.pos.x - pushFrom.x;
      const dz = enemy.pos.z - pushFrom.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = enemy.pos.x + (dx / len) * 0.65;
      const nz = enemy.pos.z + (dz / len) * 0.65;
      if (!this.isBlocked(nx, nz)) {
        enemy.pos.x = nx;
        enemy.pos.z = nz;
        enemy.pos.y = this.sampleGroundY(nx, nz);
      }
    }
    if (enemy.hp <= 0) {
      enemy.defeated = true;
      enemy.defeatTimer = 1.25;
      if (pushFrom) {
        const dx = enemy.pos.x - pushFrom.x;
        const dz = enemy.pos.z - pushFrom.z;
        const len = Math.hypot(dx, dz) || 1;
        enemy.defeatVelX = (dx / len) * 4.6;
        enemy.defeatVelZ = (dz / len) * 4.6;
      } else {
        enemy.defeatVelX = -Math.sin(enemy.yaw) * 4.2;
        enemy.defeatVelZ = -Math.cos(enemy.yaw) * 4.2;
      }
      this.setEnemyBubble(
        enemy,
        enemy.school === 'yzu' ? '别呲了！我这就回星海！' : '撤退！回云川新区写论文去！',
        2.0
      );
      this.audio.playImpactThud(1.1);
    } else {
      const lines =
        enemy.school === 'yzu'
          ? [`哎哟！星海认错，好痛的${weaponLabel}！`, '星海湖都不管我了吗！', '别打了！样本不要了！']
          : [`救命！这里的同学比${weaponLabel}还猛！`, '云川先溜为敬！', '别呲脸！校标都要掉了！'];
      this.setEnemyBubble(enemy, lines[Math.floor(Math.random() * lines.length)], 2.2);
      this.audio.playImpactThud(0.8);
    }
  }

  private checkEnemiesAllDefeated(hooks: StoryHooks): void {
    if (this.completedCount === 1 && this.stage === 2) {
      if (this.activeEnemies.length > 0 && this.activeEnemies.every((e) => e.defeated)) {
        this.stage = 3;
        hooks.onToast('成功击退星海学院与云川工学院串子！速回药学院找张教授领奖！');
        this.rebuildStageVisuals();
      }
    } else if (this.completedCount === 4 && this.stage === 1) {
      if (this.activeEnemies.length > 0 && this.activeEnemies.every((e) => e.defeated)) {
        hooks.onToast('已击退全部串子头目！快按 E 拾取「美育终审印章」！');
      }
    } else if (this.completedCount === 6 && this.stage === 1) {
      if (this.activeEnemies.length > 0 && this.activeEnemies.every((e) => e.defeated)) {
        this.stage = 2;
        hooks.onToast('已成功赶走全部花海捣乱者！速回药学院东口找花海园丁领奖！');
        this.rebuildStageVisuals();
      }
    }
  }

  public applyMeleeAttack(pos: THREE.Vector3, fwdX: number, fwdZ: number, range: number, dmg: number, label: string, hooks: StoryHooks): number {
    let hits = 0;
    for (const e of this.activeEnemies) {
      if (e.defeated) continue;
      const dx = e.pos.x - pos.x;
      const dz = e.pos.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d <= range + 0.8 && (d < 1.2 || (dx * fwdX + dz * fwdZ) / (d || 1) > 0.1)) {
        this.damageEnemy(e, dmg, label, pos);
        hits++;
      }
    }
    if (hits > 0) this.checkEnemiesAllDefeated(hooks);
    return hits;
  }

  public raycastWaterShot(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, dmg: number, label: string, hooks: StoryHooks): { dist: number } | null {
    let best: StoryEnemy | null = null;
    let bestDist = maxDist;
    const tmp = new THREE.Vector3();
    for (const e of this.activeEnemies) {
      if (e.defeated) continue;
      tmp.set(e.pos.x, e.pos.y + 1.05, e.pos.z).sub(origin);
      const proj = tmp.dot(dir);
      if (proj < 0 || proj > bestDist) continue;
      const perpSq = tmp.lengthSq() - proj * proj;
      if (perpSq <= 1.05 * 1.05) {
        bestDist = proj;
        best = e;
      }
    }
    if (!best) return null;
    this.damageEnemy(best, dmg, label, origin);
    this.checkEnemiesAllDefeated(hooks);
    return { dist: bestDist };
  }

  public applyExplosionDamage(center: THREE.Vector3, radius: number, dmg: number, label: string, hooks: StoryHooks): number {
    let hits = 0;
    for (const e of this.activeEnemies) {
      if (e.defeated) continue;
      if (e.pos.distanceTo(center) <= radius + 1.2) {
        this.damageEnemy(e, dmg, label, center);
        hits++;
      }
    }
    if (hits > 0) this.checkEnemiesAllDefeated(hooks);
    return hits;
  }

  public spawnVictoryFireworks(center: THREE.Vector3): void {
    this.fireworkCenter.copy(center);
    this.fireworkWavesLeft = 6;
    this.fireworkTimer = 0.05;
  }

  private emitFireworkBurst(): void {
    const colors = [0xfbbf24, 0xf43f5e, 0x38bdf8, 0x34d399, 0xc084fc, 0xfef08a];
    const origin = new THREE.Vector3(
      this.fireworkCenter.x + (Math.random() - 0.5) * 32,
      this.fireworkCenter.y + 4 + Math.random() * 12,
      this.fireworkCenter.z + (Math.random() - 0.5) * 18
    );
    const col = colors[Math.floor(Math.random() * colors.length)];
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 1 });
      const m = new THREE.Mesh(this.fwGeo, mat);
      m.position.copy(origin);
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = 6 + Math.random() * 8;
      const vel = new THREE.Vector3(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.cos(phi) * spd + 2.5,
        Math.sin(phi) * Math.sin(theta) * spd
      );
      this.group.add(m);
      this.fireworks.push({ mesh: m, vel, life: 1.5 + Math.random() * 0.5, maxLife: 2.0, mat });
    }
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerSpeed: number,
    isInVehicle: boolean,
    hooks: StoryHooks,
    cameraFrustum?: THREE.Frustum
  ): StoryHudState {
    const safeDt = Math.min(dt, 0.05);
    this.elapsed += safeDt;

    // 烟花庆典更新
    if (this.fireworkWavesLeft > 0) {
      this.fireworkTimer -= safeDt;
      if (this.fireworkTimer <= 0) {
        this.fireworkTimer = 0.85;
        this.fireworkWavesLeft--;
        this.emitFireworkBurst();
      }
    }
    for (let i = this.fireworks.length - 1; i >= 0; i--) {
      const f = this.fireworks[i];
      f.life -= safeDt;
      if (f.life <= 0) {
        this.group.remove(f.mesh);
        f.mat.dispose();
        this.fireworks.splice(i, 1);
        continue;
      }
      f.vel.y -= 7.2 * safeDt;
      f.mesh.position.addScaledVector(f.vel, safeDt);
      f.mat.opacity = Math.max(0, f.life / f.maxLife);
    }

    // 浮标与采集物动画 + 剧情 NPC 视距/视锥裁剪与自然呼吸待机动画（远端/镜头后零蒙皮开销）
    for (const n of this.activeNpcs) {
      const nPos = n.group.position;
      const dxN = nPos.x - playerPos.x;
      const dzN = nPos.z - playerPos.z;
      const dSqN = dxN * dxN + dzN * dzN;
      let vis = dSqN <= 85 * 85;
      if (vis && cameraFrustum) {
        this.tmpFrustumSphere.center.set(nPos.x, nPos.y + 1.0, nPos.z);
        this.tmpFrustumSphere.radius = 2.5;
        vis = cameraFrustum.intersectsSphere(this.tmpFrustumSphere);
      }
      if (n.group.visible !== vis) n.group.visible = vis;
      if (!vis) continue;
      const baseY = n.id === 'ch1_li' ? 2.68 : 2.45;
      n.marker.position.y = baseY + Math.sin(this.elapsed * 3.8) * 0.14;
      n.ring.scale.setScalar(1.38 + Math.sin(this.elapsed * 3.2) * 0.12);
      if (n.mixer && dSqN <= 48 * 48) n.mixer.update(safeDt);
    }
    for (const it of this.activeItems) {
      if (it.collected) continue;
      it.core.rotation.y += safeDt * 1.9;
      it.core.position.y = (it.kind === 'box' ? 0.68 : it.kind === 'herb' ? 0.85 : 1.15) + Math.sin(this.elapsed * 3.2) * 0.12;
    }
    if (this.beaconRing) {
      const s = this.beaconRing.scale.x;
      this.beaconRing.rotation.z += safeDt * 0.5;
      this.beaconMat.opacity = 0.18 + Math.sin(this.elapsed * 4) * 0.08;
      void s;
    }
    // 更新友校串子主动追击、近战抢夺扑击、远程投掷反击、受击硬直与真实击倒倒地演出
    for (const e of this.activeEnemies) {
      if (e.defeated) {
        if (e.defeatTimer > 0) {
          e.defeatTimer = Math.max(0, e.defeatTimer - safeDt);
          const p = 1 - e.defeatTimer / 1.25;
          const stepX = e.defeatVelX * safeDt;
          const stepZ = e.defeatVelZ * safeDt;
          if (!this.isEnemyStepBlocked(e.pos.x, e.pos.y, e.pos.z, e.pos.x + stepX, e.pos.z + stepZ)) {
            e.pos.x += stepX;
            e.pos.z += stepZ;
            e.pos.y = this.sampleGroundY(e.pos.x, e.pos.z);
          }
          e.defeatVelX *= Math.exp(-5.5 * safeDt);
          e.defeatVelZ *= Math.exp(-5.5 * safeDt);
          e.group.position.set(e.pos.x, e.pos.y + Math.sin(Math.min(1, p * 2.2) * Math.PI) * 0.25 + 0.12, e.pos.z);
          e.group.rotation.order = 'YXZ';
          e.group.rotation.set(-Math.PI * 0.46 * Math.min(1, p * 2.6), e.yaw, e.flankSign * 0.24 * Math.min(1, p * 2.2));
          if (e.defeatTimer <= 0) {
            e.group.visible = false;
          }
        }
        continue;
      }
      if (e.attackCooldown > 0) e.attackCooldown -= safeDt;
      if (e.throwCooldown > 0) e.throwCooldown -= safeDt;
      if (e.staggerTimer > 0) e.staggerTimer -= safeDt;
      if (e.shoutCooldown > 0) e.shoutCooldown -= safeDt;

      const dx = playerPos.x - e.pos.x;
      const dz = playerPos.z - e.pos.z;
      const dist = Math.hypot(dx, dz);
      const desiredYaw = Math.atan2(dx, dz);
      e.yaw = desiredYaw;
      const staggerLean = e.staggerTimer > 0 ? -0.28 * Math.sin((e.staggerTimer / 0.22) * Math.PI) : 0;
      e.group.rotation.order = 'YXZ';
      e.group.rotation.set(staggerLean, e.yaw, 0);

      const canChase = dist < 85 && e.staggerTimer <= 0;
      if (canChase && dist > 2.05) {
        const moveSpd = 5.6;
        const step = Math.min(moveSpd * safeDt, dist - 1.6);
        // 带持久绕行记忆 + Rapier 3 射线墙体/树干/圣诞树防穿模，友校串子绝不穿墙穿树！
        const flankAng = desiredYaw + e.flankSign * (dist > 6 ? 0.16 : 0.05);
        let moved = false;
        if (e.detourTimer > 0) {
          e.detourTimer = Math.max(0, e.detourTimer - safeDt);
          const directClear = !this.isEnemyStepBlocked(
            e.pos.x,
            e.pos.y,
            e.pos.z,
            e.pos.x + Math.sin(flankAng) * 1.35,
            e.pos.z + Math.cos(flankAng) * 1.35
          );
          if (directClear && e.detourTimer < 0.3) {
            e.detourTimer = 0;
          } else {
            for (const ang of [e.detourAng, e.detourAng + 0.35 * e.flankSign, e.detourAng - 0.35 * e.flankSign]) {
              const nx = e.pos.x + Math.sin(ang) * step;
              const nz = e.pos.z + Math.cos(ang) * step;
              if (!this.isEnemyStepBlocked(e.pos.x, e.pos.y, e.pos.z, nx, nz)) {
                e.pos.x = nx;
                e.pos.z = nz;
                e.pos.y = this.sampleGroundY(nx, nz);
                e.yaw = ang;
                moved = true;
                break;
              }
            }
          }
        }
        if (!moved) {
          const probe = Math.min(1.4, Math.max(0.5, dist - 0.6));
          if (
            !this.isEnemyStepBlocked(
              e.pos.x,
              e.pos.y,
              e.pos.z,
              e.pos.x + Math.sin(flankAng) * probe,
              e.pos.z + Math.cos(flankAng) * probe
            )
          ) {
            e.pos.x += Math.sin(flankAng) * step;
            e.pos.z += Math.cos(flankAng) * step;
            e.pos.y = this.sampleGroundY(e.pos.x, e.pos.z);
            moved = true;
          } else {
            const fan = [0.35, 0.7, 1.1, 1.55, -0.35, -0.7, -1.1, -1.55, 2.1, -2.1];
            for (const off of fan) {
              const ang = desiredYaw + off * e.flankSign;
              if (
                !this.isEnemyStepBlocked(
                  e.pos.x,
                  e.pos.y,
                  e.pos.z,
                  e.pos.x + Math.sin(ang) * probe,
                  e.pos.z + Math.cos(ang) * probe
                )
              ) {
                e.detourAng = ang;
                e.detourTimer = 0.85;
                e.pos.x += Math.sin(ang) * step;
                e.pos.z += Math.cos(ang) * step;
                e.pos.y = this.sampleGroundY(e.pos.x, e.pos.z);
                e.yaw = ang;
                moved = true;
                break;
              }
            }
            if (!moved) e.flankSign = -e.flankSign;
          }
        }
        // 跑步摆腿挥臂动画（基于 rest 四元数叠加，兼容任意骨骼朝向）
        e.runPhase += safeDt * 13.5;
        const swing = Math.sin(e.runPhase) * 0.56;
        this.tmpSwingQ.setFromAxisAngle(this.tmpSwingAxis, swing);
        e.leftLeg.quaternion.copy(e.leftLegRest).multiply(this.tmpSwingQ);
        this.tmpSwingQ.setFromAxisAngle(this.tmpSwingAxis, -swing);
        e.rightLeg.quaternion.copy(e.rightLegRest).multiply(this.tmpSwingQ);
        this.tmpSwingQ.setFromAxisAngle(this.tmpSwingAxis, -swing * 0.72);
        e.leftArm.quaternion.copy(e.leftArmRest).multiply(this.tmpSwingQ);
        this.tmpSwingQ.setFromAxisAngle(this.tmpSwingAxis, swing * 0.72);
        e.rightArm.quaternion.copy(e.rightArmRest).multiply(this.tmpSwingQ);
      } else {
        e.leftLeg.quaternion.slerp(e.leftLegRest, 0.18);
        e.rightLeg.quaternion.slerp(e.rightLegRest, 0.18);
        e.leftArm.quaternion.slerp(e.leftArmRest, 0.18);
        e.rightArm.quaternion.slerp(e.rightArmRest, 0.18);
      }

      // 近身抢夺扑击（距离 <= 2.45m，造成 12 HP 伤害）
      if (dist <= 2.45 && Math.abs(playerPos.y - e.pos.y) < 2.6 && e.attackCooldown <= 0 && e.staggerTimer <= 0) {
        e.attackCooldown = 1.35;
        this.tmpSwingQ.setFromAxisAngle(this.tmpSwingAxis, -1.35);
        e.rightArm.quaternion.copy(e.rightArmRest).multiply(this.tmpSwingQ);
        this.audio.playImpactThud(0.85);
        hooks.onEnemyAttackPlayer?.(12, e.name);
        if (e.shoutCooldown <= 0) {
          e.shoutCooldown = 3.2;
          this.setEnemyBubble(e, e.school === 'yzu' ? '站住！把宝贝交出来！' : '吃我云川飞拳！', 2.4);
        }
      } else if (
        dist >= 5.5 &&
        dist <= 24.0 &&
        Math.abs(playerPos.y - e.pos.y) < 4.5 &&
        e.throwCooldown <= 0 &&
        e.staggerTimer <= 0
      ) {
        // 中距离投掷反击（星海水球 / 云川飞砖，造成 10 HP 伤害）
        e.throwCooldown = 2.6 + Math.random() * 0.8;
        const origin = new THREE.Vector3(e.pos.x, e.pos.y + 1.45, e.pos.z);
        const target = new THREE.Vector3(playerPos.x, playerPos.y + 1.15, playerPos.z);
        const dir = target.clone().sub(origin).normalize();
        const mesh = new THREE.Mesh(this.projGeo, e.school === 'yzu' ? this.yzuProjMat : this.njtechProjMat);
        mesh.position.copy(origin);
        this.group.add(mesh);
        this.enemyProjectiles.push({
          mesh,
          pos: origin,
          vel: dir.multiplyScalar(22.0),
          life: 1.8,
          enemyName: e.name,
          damage: 10,
        });
        this.audio.playSwing();
        if (e.shoutCooldown <= 0) {
          e.shoutCooldown = 3.8;
          this.setEnemyBubble(e, e.school === 'yzu' ? '看我星海水球攻击！' : '云川飞砖接好！', 2.2);
        }
      }

      e.group.position.copy(e.pos);
      if (e.bubble) {
        e.bubble.timer -= safeDt;
        if (e.bubble.timer <= 0) {
          e.group.remove(e.bubble.sprite);
          e.bubble.tex.dispose();
          e.bubble.mat.dispose();
          e.bubble = null;
        }
      }
    }

    // 友校串子两两物理分离（防重叠互穿）
    for (let i = 0; i < this.activeEnemies.length; i++) {
      const a = this.activeEnemies[i];
      if (a.defeated) continue;
      for (let j = i + 1; j < this.activeEnemies.length; j++) {
        const b = this.activeEnemies[j];
        if (b.defeated) continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.001 && d < 0.88) {
          const push = (0.88 - d) * 0.5;
          const nx = dx / d;
          const nz = dz / d;
          if (!this.isEnemyStepBlocked(a.pos.x, a.pos.y, a.pos.z, a.pos.x - nx * push, a.pos.z - nz * push)) {
            a.pos.x -= nx * push;
            a.pos.z -= nz * push;
            a.group.position.copy(a.pos);
          }
          if (!this.isEnemyStepBlocked(b.pos.x, b.pos.y, b.pos.z, b.pos.x + nx * push, b.pos.z + nz * push)) {
            b.pos.x += nx * push;
            b.pos.z += nz * push;
            b.group.position.copy(b.pos);
          }
        }
      }
    }

    // 更新友校串子投掷物飞行与命中玩家检测
    for (let i = this.enemyProjectiles.length - 1; i >= 0; i--) {
      const p = this.enemyProjectiles[i];
      p.life -= safeDt;
      p.pos.addScaledVector(p.vel, safeDt);
      p.mesh.position.copy(p.pos);
      const hitPlayer =
        Math.hypot(p.pos.x - playerPos.x, p.pos.z - playerPos.z) <= 1.45 &&
        Math.abs(p.pos.y - (playerPos.y + 1.1)) <= 1.45;
      if (hitPlayer) {
        this.audio.playImpactThud(0.75);
        hooks.onEnemyAttackPlayer?.(p.damage, p.enemyName);
        this.group.remove(p.mesh);
        this.enemyProjectiles.splice(i, 1);
      } else if (p.life <= 0) {
        this.group.remove(p.mesh);
        this.enemyProjectiles.splice(i, 1);
      }
    }

    // 限时倒计时与超时重试
    if (this.timeLeft !== null) {
      this.timeLeft -= safeDt;
      if (this.timeLeft <= 0) {
        this.timeLeft = null;
        this.stage = 0;
        this.subDone = 0;
        this.blackoutWantedTriggered = false;
        hooks.onToast('⏱ 主线步骤超时啦！已重置本章起点，随时再战！');
        this.rebuildStageVisuals();
      }
    }

    // 第 3 章：驾驶载具依次停靠 3 大 QS 评委打卡站
    if (this.completedCount === 2 && this.stage === 1) {
      const stop = this.busStops[this.subDone];
      if (stop) {
        const d = Math.hypot(playerPos.x - stop.x, playerPos.z - stop.z);
        if (d <= 6.2 && isInVehicle && playerSpeed < 1.8) {
          this.stopHoldTimer += safeDt;
          if (this.stopHoldTimer >= 1.2) {
            this.stopHoldTimer = 0;
            this.audio.playCheckpointBeep();
            hooks.onToast(stop.quote);
            this.subDone++;
            if (this.subDone >= this.busStops.length) {
              this.stage = 2;
              hooks.onToast('评审团参观圆满结束！下车与三山楼广场林主任对话结案！');
              this.rebuildStageVisuals();
            } else {
              const nextStop = this.busStops[this.subDone];
              this.setBeacon(nextStop.x, this.sampleGroundY(nextStop.x, nextStop.z), nextStop.z, 5.2);
            }
          }
        } else {
          this.stopHoldTimer = Math.max(0, this.stopHoldTimer - safeDt * 0.6);
        }
      }
    }

    return this.getHudState(playerPos);
  }

  public getHudState(playerPos: THREE.Vector3): StoryHudState {
    if (this.completedCount >= CHAPTERS.length) {
      return {
        chapterNo: CHAPTERS.length,
        totalChapters: CHAPTERS.length,
        chapterTitle: '两卷主线已全部通关！',
        objective: '已解锁【校园传奇】，继续自由探索或体验支线吧',
        distMeters: 0,
        timeLeftSec: null,
        progressText: `${CHAPTERS.length}/${CHAPTERS.length}`,
        rank: 1,
        targetPos: null,
        isFinishedAll: true,
        hasActiveStory: false,
        completedCount: this.completedCount,
      };
    }

    const ch = CHAPTERS[this.completedCount];
    let objective = '';
    let targetPos: [number, number] | null = null;

    if (this.activeNpcs.length > 0) {
      const n = this.activeNpcs[0];
      objective = `${this.stage === 0 ? '前往找' : '返回向'}「${n.name}」对话`;
      targetPos = [n.x, n.z];
    } else if (this.completedCount === 1 && this.stage === 2) {
      const alive = this.activeEnemies.find((e) => !e.defeated);
      objective = `击退星海&云川串子（剩余 ${this.activeEnemies.filter((e) => !e.defeated).length}/2）`;
      targetPos = alive ? [alive.pos.x, alive.pos.z] : [196, -18];
    } else if (this.completedCount === 6 && this.stage === 1) {
      const alive = this.activeEnemies.find((e) => !e.defeated);
      objective = `击退花海捣乱串子（剩余 ${this.activeEnemies.filter((e) => !e.defeated).length}/3）`;
      targetPos = alive ? [alive.pos.x, alive.pos.z] : [220, -48];
    } else if (this.completedCount === 2 && this.stage === 1) {
      const stop = this.busStops[this.subDone] ?? this.busStops[0];
      objective = `驾车停靠：${stop.label}（${this.subDone}/${this.busStops.length}）`;
      targetPos = [stop.x, stop.z];
    } else {
      const item = this.activeItems.find((i) => !i.collected);
      if (item) {
        objective = `前往采集/复位：${item.label}`;
        targetPos = [item.x, item.z];
      }
    }

    const distMeters = targetPos
      ? Math.round(Math.hypot(playerPos.x - targetPos[0], playerPos.z - targetPos[1]))
      : 0;

    return {
      chapterNo: ch.chapterNo,
      totalChapters: CHAPTERS.length,
      chapterTitle: ch.title,
      objective,
      distMeters,
      timeLeftSec: this.timeLeft !== null ? Math.max(0, Math.ceil(this.timeLeft)) : null,
      progressText: `${this.completedCount + 1}/${CHAPTERS.length} 章`,
      rank: this.currentRank,
      targetPos,
      isFinishedAll: false,
      hasActiveStory: this.stage > 0,
      completedCount: this.completedCount,
    };
  }
}
