import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  createContactShadowMesh,
  createSharedGltfLoader,
  enhanceCharacterMaterials,
  withAssetVer,
  wrapAngle,
} from './VisualPolish';
import type { HornEvent, VehicleSnapshot } from './CampusVehicleManager';
import type { CampusAudio } from './CampusAudio';
import type { PhysicsWorld } from '../physics/PhysicsWorld';

const NPC_TRACKED_BONES = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'RightUpLeg', 'RightLeg',
] as const;

type NpcState =
  | 'patrol'
  | 'stumble'
  | 'dodge'
  | 'knocked_down'
  | 'getting_up'
  | 'flee'
  | 'talk'
  | 'witness'
  | 'angry_chase';

interface NpcWaypoint {
  x: number;
  z: number;
  y?: number;
}

interface NpcPlacementSpec {
  id: string;
  name: string;
  assetId: string;
  heightMeters: number;
  speed: number;
  pauseSec: number;
  waypoints: NpcWaypoint[];
  idleYaw?: number;
  isIndoor?: boolean;
  isSeated?: boolean;
  isSecurity?: boolean;
  isPolice?: boolean;
}

interface NpcBubble {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  tex: THREE.CanvasTexture;
  timer: number;
  maxTime: number;
}

interface NpcHpBar {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  tex: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
}

interface NpcRuntime {
  root: THREE.Group;
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  idleAction: THREE.AnimationAction | null;
  walkAction: THREE.AnimationAction | null;
  activeAnim: 'idle' | 'walk';
  spec: NpcPlacementSpec;
  targetIdx: number;
  pauseTimer: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  state: NpcState;
  stateTimer: number;
  airTime: number;
  bounced: boolean;
  hitCooldown: number;
  bones: Map<string, THREE.Object3D>;
  restQuat: Map<string, THREE.Quaternion>;
  restPos: Map<string, THREE.Vector3>;
  ragdollSeed: number;
  bubble: NpcBubble | null;
  hp: number;
  maxHp: number;
  attackCooldown: number;
  hpBar?: NpcHpBar;
  shoutCooldown: number;
  umbrella?: THREE.Group;
  meshes: THREE.Mesh[];
  animAccum: number;
  shadowEnabled: boolean;
  kissCooldown: number;
  angryTimer: number;
  angryLostTimer: number;
  punchTimer: number;
  chaseStuckTimer: number;
  avoidSign: number;
  detourTimer: number;
  detourAngle: number;
  stuckWatchTimer: number;
  lastWatchX: number;
  lastWatchZ: number;
  patrolStuckSec: number;
  patrolClearCooldown: number;
}

const NPC_MODELS: { id: string; url: string; height: number }[] = [
  { id: 'npc-female-pure', url: '/spatial-assets/characters/npc-female-pure/model.glb', height: 1.65 },
  { id: 'npc-female-sporty', url: '/spatial-assets/characters/npc-female-sporty/model.glb', height: 1.66 },
  { id: 'npc-male-casual', url: '/spatial-assets/characters/npc-male-casual/model.glb', height: 1.78 },
  { id: 'npc-male-academy', url: '/spatial-assets/characters/npc-male-academy/model.glb', height: 1.77 },
  { id: 'npc-professor', url: '/spatial-assets/characters/npc-professor/model.glb', height: 1.76 },
  { id: 'npc-security', url: '/spatial-assets/characters/npc-security/model.glb', height: 1.80 },
  { id: 'npc-police-swat', url: '/spatial-assets/characters/npc-police-swat/model.glb', height: 1.82 },
];

const BUMP_QUOTES = [
  '哎呀，小心点呀！',
  '同学借过一下~',
  '哇，撞到我肩膀啦！',
  '走路看路哦！',
];

const DODGE_QUOTES = [
  '哇！快让开！',
  '车来了车来了！',
  '嘀什么嘀，让着呢！',
  '校园骑慢点呀！',
];

const KNOCKDOWN_QUOTES = [
  '啊！！撞到人了！',
  '慢点开啊，我高数书飞了！',
  '校园限速 20 啊喂！',
  '呜呜，我的奶茶洒了！',
  '救命啊，考完试别这么疯！',
];

const GREET_QUOTES = [
  '你好！今天图书馆人好多呀。',
  '校园里的花真好看！',
  '去东湖步行桥那头就是药学院哦~',
  '西边林荫道走过去就是艺术学院！',
  '赶课的话可以在门口扫辆共享单车！',
  '祝你学习进步，期末不挂科！',
];

const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)];

// 22 位校园 NPC：5 位图书馆室内 + 9 位核心区室外 + 8 位新拓展学院/游园/东湖桥动线 NPC
const NPC_SPECS: NpcPlacementSpec[] = [
  // ---- 图书馆宏阔正门大广场与湖岸（9 位）----
  {
    id: 'out_plaza_pure', name: '林小满', assetId: 'npc-female-pure', heightMeters: 1.65, speed: 1.25, pauseSec: 3.5,
    waypoints: [{ x: -16, z: 46.2 }, { x: 16, z: 46.2 }],
  },
  {
    id: 'out_plaza_west_male', name: '陈子豪', assetId: 'npc-male-casual', heightMeters: 1.78, speed: 1.45, pauseSec: 2.8,
    waypoints: [{ x: -34, z: 42.0 }, { x: -20, z: 34.0 }, { x: -14, z: 44.0 }],
  },
  {
    id: 'out_plaza_east_sporty', name: '苏晴', assetId: 'npc-female-sporty', heightMeters: 1.67, speed: 1.55, pauseSec: 2.5,
    waypoints: [{ x: 16, z: 62.0 }, { x: 26, z: 78.0 }, { x: 18, z: 102.0 }],
  },
  {
    id: 'out_lake_boardwalk', name: '周婉宁', assetId: 'npc-female-pure', heightMeters: 1.64, speed: 1.15, pauseSec: 4.5,
    waypoints: [{ x: 42.5, z: 64.0 }, { x: 42.2, z: 106.0 }],
  },
  {
    id: 'out_sw_plaza', name: '顾言', assetId: 'npc-male-academy', heightMeters: 1.77, speed: 1.38, pauseSec: 3.0,
    waypoints: [{ x: -46, z: 38.0 }, { x: -32, z: 44.0 }],
  },
  {
    id: 'out_north_prof', name: '王教授', assetId: 'npc-professor', heightMeters: 1.75, speed: 1.12, pauseSec: 4.0,
    waypoints: [{ x: -18, z: -56.2 }, { x: 18, z: -56.2 }],
  },
  {
    id: 'out_idle_ilovejsu', name: '唐语桐', assetId: 'npc-female-sporty', heightMeters: 1.66, speed: 0, pauseSec: 99,
    waypoints: [{ x: 3.2, z: -65.5 }], idleYaw: Math.PI,
  },
  {
    id: 'out_idle_lake', name: '赵明宇', assetId: 'npc-male-casual', heightMeters: 1.78, speed: 0, pauseSec: 99,
    waypoints: [{ x: -12.2, z: 114.6 }], idleYaw: 0.05,
  },
  {
    id: 'out_idle_seating', name: '许清欢', assetId: 'npc-female-pure', heightMeters: 1.65, speed: 0, pauseSec: 99,
    waypoints: [{ x: -26.2, z: 35.2 }], idleYaw: Math.PI * 0.45,
  },

  // ---- 新拓展：艺术学院大道、南坡游园、东湖桥、药学院广场与泓江西路（8 位）----
  {
    id: 'out_art_ave_male', name: '陆星河', assetId: 'npc-male-academy', heightMeters: 1.77, speed: 1.48, pauseSec: 2.2,
    waypoints: [{ x: -84, z: 38.5 }, { x: -124, z: 38.5 }],
  },
  {
    id: 'out_art_plaza_pure', name: '沈佳宜', assetId: 'npc-female-pure', heightMeters: 1.65, speed: 1.18, pauseSec: 3.6,
    waypoints: [{ x: -134, z: 34.0 }, { x: -124, z: 43.0 }],
  },
  {
    id: 'out_south_park_sporty', name: '程思雨', assetId: 'npc-female-sporty', heightMeters: 1.66, speed: 1.52, pauseSec: 2.8,
    waypoints: [{ x: -26, z: 58.0 }, { x: -26, z: 98.0 }],
  },
  {
    id: 'out_south_park_cross', name: '张教授', assetId: 'npc-professor', heightMeters: 1.74, speed: 1.05, pauseSec: 4.0,
    waypoints: [{ x: -50, z: 83.0 }, { x: -4, z: 84.0 }],
  },
  {
    id: 'out_east_bridge_student', name: '叶知秋', assetId: 'npc-male-academy', heightMeters: 1.77, speed: 1.32, pauseSec: 3.0,
    waypoints: [{ x: 78.0, z: -3.2 }, { x: 114.5, z: -13.8 }],
  },
  {
    id: 'out_pharm_plaza_pure', name: '方若曦', assetId: 'npc-female-pure', heightMeters: 1.64, speed: 1.2, pauseSec: 3.5,
    waypoints: [{ x: 134.5, z: 28.2 }, { x: 147.0, z: 25.4 }],
  },
  {
    id: 'out_hongjiang_walk_1', name: '何俊杰', assetId: 'npc-male-casual', heightMeters: 1.77, speed: 1.5, pauseSec: 2.0,
    waypoints: [{ x: -56, z: 111.5 }, { x: -20, z: 112.2 }],
  },
  {
    id: 'out_hongjiang_walk_2', name: '吴晓雯', assetId: 'npc-female-sporty', heightMeters: 1.67, speed: 1.42, pauseSec: 2.4,
    waypoints: [{ x: 34, z: 116.5 }, { x: 64, z: 114.5 }],
  },

  // ---- 图书馆室内（5 位，保持原位不变）----
  {
    id: 'lib_1f_desk_prof', name: '李馆员', assetId: 'npc-professor', heightMeters: 1.75, speed: 0, pauseSec: 99,
    waypoints: [{ x: 0.5, z: -18.6, y: 2.05 }], idleYaw: 0.0, isIndoor: true,
  },
  {
    id: 'lib_1f_west_pure', name: '林汐', assetId: 'npc-female-pure', heightMeters: 1.65, speed: 1.05, pauseSec: 3.8,
    waypoints: [{ x: -7.6, z: -15.5, y: 2.05 }, { x: -7.6, z: -23.0, y: 2.05 }], isIndoor: true,
  },
  {
    id: 'lib_1f_east_male', name: '徐然', assetId: 'npc-male-academy', heightMeters: 1.77, speed: 1.15, pauseSec: 3.2,
    waypoints: [{ x: 10.0, z: -14.2, y: 2.05 }, { x: 10.0, z: -23.5, y: 2.05 }], isIndoor: true,
  },
  {
    id: 'lib_2f_west_sporty', name: '姜宁', assetId: 'npc-female-sporty', heightMeters: 1.67, speed: 1.02, pauseSec: 4.0,
    waypoints: [{ x: -13.4, z: -17.5, y: 6.05 }, { x: -13.4, z: -30.5, y: 6.05 }], isIndoor: true,
  },
  {
    id: 'lib_2f_east_pure', name: '宋知意', assetId: 'npc-female-pure', heightMeters: 1.65, speed: 0.98, pauseSec: 4.2,
    waypoints: [{ x: 14.2, z: -17.5, y: 6.05 }, { x: 14.2, z: -30.5, y: 6.05 }], isIndoor: true,
  },

  // ---- 广场/北草坪长椅旁自然站立休闲 NPC（3 位，避免强制欧拉角掰骨导致穿椅畸形）----
  {
    id: 'seated_plaza_w', name: '夏知晚', assetId: 'npc-female-pure', heightMeters: 1.65, speed: 0, pauseSec: 99,
    waypoints: [{ x: -53.0, z: 41.0 }], idleYaw: Math.PI * 0.5,
  },
  {
    id: 'seated_plaza_e', name: '林嘉木', assetId: 'npc-male-casual', heightMeters: 1.78, speed: 0, pauseSec: 99,
    waypoints: [{ x: 53.0, z: 50.0 }], idleYaw: -Math.PI * 0.5,
  },
  {
    id: 'seated_north', name: '周教授', assetId: 'npc-professor', heightMeters: 1.75, speed: 0, pauseSec: 99,
    waypoints: [{ x: -10.5, z: -64.6 }], idleYaw: 0,
  },

  // ---- 青春校园保卫处巡逻干事（4 位：南广场东西侧 + 图书馆 1F 大厅 + 图书馆后方北草坪，配备写实藏蓝制服模型与警棍！）----
  {
    id: 'sec_plaza_east', name: '保卫处张干事', assetId: 'npc-security', heightMeters: 1.80, speed: 1.55, pauseSec: 2.2,
    waypoints: [{ x: 18, z: 44 }, { x: 18, z: 62 }, { x: -4, z: 62 }], isSecurity: true,
  },
  {
    id: 'sec_plaza_west', name: '保卫处王干事', assetId: 'npc-security', heightMeters: 1.80, speed: 1.55, pauseSec: 2.2,
    waypoints: [{ x: -24, z: 44 }, { x: -24, z: 64 }, { x: -6, z: 48 }], isSecurity: true,
  },
  {
    id: 'sec_lib_1f', name: '保卫处刘干事', assetId: 'npc-security', heightMeters: 1.80, speed: 1.45, pauseSec: 2.6,
    waypoints: [
      { x: -6, z: 2.0, y: 2.05 },
      { x: 1.0, z: 2.0, y: 2.05 },
      { x: 1.0, z: -6.5, y: 2.05 },
      { x: 0.5, z: -10.5, y: 2.05 },
      { x: 1.0, z: -6.5, y: 2.05 },
      { x: 1.0, z: 2.0, y: 2.05 },
      { x: 6, z: 2.0, y: 2.05 },
    ],
    isSecurity: true,
  },
  {
    id: 'sec_north_lawn', name: '保卫处赵干事', assetId: 'npc-security', heightMeters: 1.80, speed: 1.52, pauseSec: 2.4,
    waypoints: [{ x: -24, z: -58 }, { x: 24, z: -58 }], isSecurity: true,
  },

  // ---- 社会公安特警突击队（2 位：仅在触发 ★★★ 三星红色通缉时激活，平衡集火密度避免瞬间融化玩家！）----
  {
    id: 'police_swat_1', name: '市局特警 1 号', assetId: 'npc-police-swat', heightMeters: 1.83, speed: 1.65, pauseSec: 2.0,
    waypoints: [{ x: 0, z: 48 }], isSecurity: true, isPolice: true,
  },
  {
    id: 'police_swat_2', name: '市局特警 2 号', assetId: 'npc-police-swat', heightMeters: 1.82, speed: 1.65, pauseSec: 2.0,
    waypoints: [{ x: -16, z: 48 }], isSecurity: true, isPolice: true,
  },

  // ---- 新开放大地图师生生态（三山楼广场 2 位 / 医学院 1 位 / 电气院 1 位）----
  {
    id: 'ext_sanshan_1', name: '赵明轩', assetId: 'npc-male-academy', heightMeters: 1.77, speed: 1.4, pauseSec: 2.8,
    waypoints: [{ x: 466.0, z: 244.0 }, { x: 482.0, z: 241.0 }],
  },
  {
    id: 'ext_sanshan_2', name: '许清歌', assetId: 'npc-female-pure', heightMeters: 1.65, speed: 1.25, pauseSec: 3.4,
    waypoints: [{ x: 458.0, z: 237.5 }, { x: 472.0, z: 236.0 }],
  },
  {
    id: 'ext_medical_1', name: '苏皖', assetId: 'npc-female-sporty', heightMeters: 1.66, speed: 1.38, pauseSec: 2.6,
    waypoints: [{ x: 156.0, z: 256.0 }, { x: 178.0, z: 254.0 }],
  },
  {
    id: 'ext_electrical_1', name: '陈教授', assetId: 'npc-professor', heightMeters: 1.75, speed: 1.1, pauseSec: 3.8,
    waypoints: [{ x: -130.0, z: 132.0 }, { x: -146.0, z: 138.0 }],
  },
];

function createBubbleTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.font = 'bold 34px "PingFang SC", "Microsoft YaHei", sans-serif';
  const metrics = ctx.measureText(text);
  const bw = Math.min(488, Math.max(160, metrics.width + 64));
  const bh = 78;
  const bx = (canvas.width - bw) / 2;
  const by = 18;
  const r = 26;

  // 圆角白色聊天气泡阴影与底色
  ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
  ctx.beginPath();
  ctx.roundRect(bx + 3, by + 5, bw, bh, r);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.strokeStyle = 'rgba(14, 165, 233, 0.65)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, r);
  ctx.fill();
  ctx.stroke();

  // 小尾巴
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.beginPath();
  ctx.moveTo(244, by + bh - 2);
  ctx.lineTo(256, by + bh + 18);
  ctx.lineTo(268, by + bh - 2);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, by + bh / 2 + 2, bw - 28);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 校园多形象 GTA 式互动反应 NPC 管理系统（22 位）：
 * - 步行物理分离防穿模 + 碰撞踉跄
 * - 鸣笛/高速逼近自动躲避
 * - 车辆撞击腾空抛物线翻滚倒地 → 躺地 3s → 起身 → 惊慌逃离 → 恢复漫步
 * - 按 E 键与附近 NPC 校园对话并弹出 3D 头顶气泡
 */
export interface NpcImpactBroadcast {
  npcId: string;
  x: number;
  y: number;
  z: number;
  pushX: number;
  pushZ: number;
  speed: number;
  damage: number;
  knockdown: boolean;
  quote?: string;
}

export class CampusNpcManager {
  public readonly group = new THREE.Group();
  public onLocalNpcImpacted?: (evt: NpcImpactBroadcast) => void;
  private npcs: NpcRuntime[] = [];
  private hitPopups: { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; tex: THREE.CanvasTexture; life: number; maxLife: number }[] = [];
  private hitSparks: { mesh: THREE.Mesh; vel: THREE.Vector3; life: number; maxLife: number }[] = [];
  private bulletTracers: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; life: number; maxLife: number }[] = [];
  private tracerGeo = new THREE.CylinderGeometry(0.025, 0.025, 1.0, 6);
  private tmpUp = new THREE.Vector3(0, 1, 0);
  private kissHearts: { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; tex: THREE.CanvasTexture; vel: THREE.Vector3; life: number; maxLife: number }[] = [];
  private sparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
  private bubbleTexCache = new Map<string, THREE.CanvasTexture>();
  private sparkMatGold = new THREE.MeshBasicMaterial({ color: 0xfde047 });
  private sparkMatOrange = new THREE.MeshBasicMaterial({ color: 0xf97316 });
  private sampleSurfaceHeight: (x: number, z: number) => number = () => 0;
  private isOutdoorBlocked: ((x: number, z: number) => boolean) | null = null;
  private treeTrunks: { x: number; z: number; r: number }[] = [];
  private latestVehicles: VehicleSnapshot[] = [];
  private secRedispCooldown = 0;
  private lastEffWantedLevel = 0;
  private audio: CampusAudio | null = null;
  private physics: PhysicsWorld | null = null;
  private smokeBlocker: ((a: THREE.Vector3, b: THREE.Vector3) => boolean) | null = null;
  private sanshanTransform: { x: number; y: number; z: number; rotY: number; cos: number; sin: number } | null = null;
  private onImpactCallback: ((strength: number) => void) | null = null;
  public onPlayerHitNpc: ((npcName: string, isSecurity?: boolean) => void) | null = null;
  public onWitnessAlert: ((witnessName: string) => void) | null = null;
  private tmpEuler = new THREE.Euler();
  private tmpQuat = new THREE.Quaternion();
  private tmpRayOrigin = new THREE.Vector3();
  private tmpRayDir = new THREE.Vector3();
  private tmpFrustumSphere = new THREE.Sphere();
  private templates = new Map<string, { scene: THREE.Object3D; boxMinY: number; scaleBase: number }>();
  private cachedIdleClip: THREE.AnimationClip | null = null;
  private qualityLevel: 'low' | 'medium' | 'high' | 'ultra' = 'medium';
  private isMobile = false;

  private ultraLight = false;

  public setUltraLight(on: boolean): void {
    this.ultraLight = on;
  }

  public setQualityLevel(level: 'low' | 'medium' | 'high' | 'ultra', isMobile = false): void {
    this.qualityLevel = level;
    this.isMobile = isMobile;
  }

  public setTreeTrunks(trunks: { x: number; z: number; r: number }[]): void {
    this.treeTrunks = trunks;
    // 树干与圣诞树避障圈就绪后，立即校验所有室外 NPC 初始位置，确保无一例出生在树干/圣诞树/建筑内！
    for (const npc of this.npcs) {
      if (npc.spec.isIndoor || npc.spec.isSeated) continue;
      if (this.isPointCollidingObstacle(npc.pos.x, npc.pos.z)) {
        for (let rad = 1.2; rad <= 10.0; rad += 1.2) {
          let fixed = false;
          for (let k = 0; k < 12; k++) {
            const ang = (k / 12) * Math.PI * 2;
            const tx = npc.pos.x + Math.cos(ang) * rad;
            const tz = npc.pos.z + Math.sin(ang) * rad;
            if (!this.isPointCollidingObstacle(tx, tz)) {
              npc.pos.x = tx;
              npc.pos.z = tz;
              npc.pos.y = this.sampleSurfaceHeight(tx, tz);
              npc.root.position.copy(npc.pos);
              npc.lastWatchX = tx;
              npc.lastWatchZ = tz;
              fixed = true;
              break;
            }
          }
          if (fixed) break;
        }
      }
    }
  }

  private isPointCollidingObstacle(x: number, z: number): boolean {
    if (this.isOutdoorBlocked?.(x, z)) return true;
    for (let i = 0; i < this.treeTrunks.length; i++) {
      const tr = this.treeTrunks[i];
      const minR = tr.r + 0.50;
      if (Math.abs(x - tr.x) <= minR && Math.abs(z - tr.z) <= minR) {
        if (Math.hypot(x - tr.x, z - tr.z) < minR) return true;
      }
    }
    return false;
  }

  constructor() {
    this.group.name = 'CampusNpcGroup';
  }

  /**
   * 复用已缓存的骨骼 GLB 角色（0 KB 额外下载），供剧情 NPC 与友校反派串子使用
   */
  public cloneCharacterRig(
    assetId: 'npc-professor' | 'npc-male-casual' | 'npc-male-academy' | 'npc-female-pure' | 'npc-female-sporty',
    heightMeters = 1.76,
    coatTintHex?: number
  ): { group: THREE.Group; bones: Map<string, THREE.Object3D>; mixer?: THREE.AnimationMixer } | null {
    const tpl = this.templates.get(assetId);
    if (!tpl) return null;

    const cloned = cloneSkinned(tpl.scene);
    const scale = tpl.scaleBase * heightMeters;
    cloned.scale.setScalar(scale);
    cloned.position.y = -tpl.boxMinY * scale;

    const bones = new Map<string, THREE.Object3D>();
    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
        if (coatTintHex !== undefined) {
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          const nextMats = mats.map((rawMat) => {
            if (!(rawMat instanceof THREE.MeshStandardMaterial)) return rawMat;
            const nm = (rawMat.name || '').toLowerCase();
            const isKeep =
              nm.includes('skin') ||
              nm.includes('hair') ||
              nm.includes('eye') ||
              nm.includes('head') ||
              nm.includes('face') ||
              nm.includes('teeth') ||
              nm.includes('pant') ||
              nm.includes('trouser') ||
              nm.includes('jean') ||
              nm.includes('shoe') ||
              nm.includes('sneaker');
            if (isKeep) return rawMat;
            const c = rawMat.clone();
            c.color.setHex(coatTintHex);
            c.roughness = 0.78;
            return c;
          });
          m.material = Array.isArray(m.material) ? nextMats : nextMats[0];
        }
      }
      if (obj.name) {
        for (const key of NPC_TRACKED_BONES) {
          if (obj.name === key || obj.name.endsWith(`_${key}`) || obj.name.endsWith(key)) {
            if (!bones.has(key)) bones.set(key, obj);
          }
        }
      }
    });
    enhanceCharacterMaterials(cloned);

    const group = new THREE.Group();
    group.add(createContactShadowMesh(0.88, 0.88, 0.50));
    group.add(cloned);
    let mixer: THREE.AnimationMixer | undefined;
    if (this.cachedIdleClip) {
      mixer = new THREE.AnimationMixer(cloned);
      const act = mixer.clipAction(this.cachedIdleClip);
      act.play();
      mixer.update(0.016); // 立即应用自然站姿，告别僵硬 A-pose！
    }
    return { group, bones, mixer };
  }

  public setImpactCallback(fn: (strength: number) => void): void {
    this.onImpactCallback = fn;
  }

  public setSmokeBlocker(fn: (a: THREE.Vector3, b: THREE.Vector3) => boolean): void {
    this.smokeBlocker = fn;
  }

  public setSanshanTransform(t?: { x: number; y: number; z: number; rotY: number }): void {
    if (!t) {
      this.sanshanTransform = null;
      return;
    }
    this.sanshanTransform = {
      x: t.x,
      y: t.y,
      z: t.z,
      rotY: t.rotY,
      cos: Math.cos(t.rotY),
      sin: Math.sin(t.rotY),
    };
  }

  public async loadAll(
    sampleSurfaceHeight: (x: number, z: number) => number,
    audio?: CampusAudio,
    physics?: PhysicsWorld,
    isOutdoorBlocked?: (x: number, z: number) => boolean
  ): Promise<void> {
    this.sampleSurfaceHeight = sampleSurfaceHeight;
    this.audio = audio ?? null;
    this.physics = physics ?? null;
    this.isOutdoorBlocked = isOutdoorBlocked ?? null;
    const loader = createSharedGltfLoader();

    const [idleGltf, walkGltf, ...modelGltfs] = await Promise.all([
      loader.loadAsync(withAssetVer('/spatial-assets/characters/campus-student/animations/idle.glb')),
      loader.loadAsync(withAssetVer('/spatial-assets/characters/campus-student/animations/walk.glb')),
      ...NPC_MODELS.map((m) => loader.loadAsync(withAssetVer(m.url))),
    ]);

    const cleanClip = (clip: THREE.AnimationClip | undefined): THREE.AnimationClip | null => {
      if (!clip) return null;
      const cloned = clip.clone();
      for (const track of cloned.tracks) {
        if (track.name.endsWith('Hips.position')) {
          const vals = track.values;
          const bx = vals[0];
          const bz = vals[2];
          for (let i = 0; i < vals.length; i += 3) {
            vals[i] = bx;
            vals[i + 2] = bz;
          }
        }
      }
      return cloned;
    };

    const idleClip = cleanClip(idleGltf.animations[0]);
    const walkClip = cleanClip(walkGltf.animations[0]);
    this.cachedIdleClip = idleClip;

    const templates = this.templates;
    templates.clear();
    NPC_MODELS.forEach((meta, idx) => {
      const scene = modelGltfs[idx].scene;
      scene.updateMatrixWorld(true);
      scene.traverse((o) => {
        const sm = o as THREE.SkinnedMesh;
        if (sm.isSkinnedMesh) {
          sm.skeleton?.update();
          sm.computeBoundingBox();
        }
      });
      const box = new THREE.Box3().setFromObject(scene);
      const size = new THREE.Vector3();
      box.getSize(size);
      const validBox = size.y >= 1.15 && size.y <= 2.25;
      const safeHeight = validBox ? size.y : 1.74;
      const safeMinY = validBox ? THREE.MathUtils.clamp(box.min.y, -0.06, 0.06) : 0;
      const scaleBase = 1.0 / safeHeight;
      templates.set(meta.id, { scene, boxMinY: safeMinY, scaleBase });
    });

    for (let i = 0; i < NPC_SPECS.length; i++) {
      const spec = NPC_SPECS[i];
      const tpl = templates.get(spec.assetId);
      if (!tpl) continue;

      const cloned = cloneSkinned(tpl.scene);
      const scale = tpl.scaleBase * spec.heightMeters;
      cloned.scale.setScalar(scale);
      cloned.position.y = -tpl.boxMinY * scale;

      const bones = new Map<string, THREE.Object3D>();
      const restQuat = new Map<string, THREE.Quaternion>();
      const restPos = new Map<string, THREE.Vector3>();
      const meshes: THREE.Mesh[] = [];
      cloned.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.castShadow = true;
          m.receiveShadow = true;
          m.frustumCulled = false;
          meshes.push(m);
          if (spec.isSecurity && spec.assetId !== 'npc-security' && spec.assetId !== 'npc-police-swat') {
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            const nextMats = mats.map((rawMat) => {
              if (!(rawMat instanceof THREE.MeshStandardMaterial)) return rawMat;
              const nm = (rawMat.name || '').toLowerCase();
              const isSkinOrHair = nm.includes('skin') || nm.includes('hair') || nm.includes('eye') || nm.includes('head') || nm.includes('face') || nm.includes('teeth');
              if (isSkinOrHair) return rawMat;
              const c = rawMat.clone();
              c.color.setHex(spec.isPolice ? 0x0f172a : 0x1e3a5f);
              c.roughness = spec.isPolice ? 0.56 : 0.68;
              return c;
            });
            m.material = Array.isArray(m.material) ? nextMats : nextMats[0];
          }
        }
        if (obj.name) {
          for (const key of NPC_TRACKED_BONES) {
            if (obj.name === key || obj.name.endsWith(`_${key}`) || obj.name.endsWith(key)) {
              if (!bones.has(key)) {
                bones.set(key, obj);
                restQuat.set(key, obj.quaternion.clone());
                restPos.set(key, obj.position.clone());
              }
            }
          }
        }
      });

      enhanceCharacterMaterials(cloned);
      const root = new THREE.Group();
      root.name = `Npc_${spec.id}`;
      root.rotation.order = 'YXZ';
      root.add(createContactShadowMesh(0.88, 0.88, 0.50));
      root.add(cloned);

      const startWp = spec.waypoints[0];
      const startY = startWp.y ?? this.sampleSurfaceHeight(startWp.x, startWp.z);
      const pos = new THREE.Vector3(startWp.x, startY, startWp.z);
      root.position.copy(pos);

      let yaw = spec.idleYaw ?? 0;
      if (spec.waypoints.length > 1) {
        const nextWp = spec.waypoints[1];
        yaw = Math.atan2(nextWp.x - startWp.x, nextWp.z - startWp.z);
      }
      root.rotation.y = yaw;
      this.group.add(root);

      const mixer = new THREE.AnimationMixer(cloned);
      const idleAction = idleClip ? mixer.clipAction(idleClip) : null;
      const walkAction = walkClip ? mixer.clipAction(walkClip) : null;

      const phaseOffset = (i * 0.73) % 2.4;
      const isMoving = spec.waypoints.length > 1 && spec.speed > 0.05;
      if (isMoving && walkAction) {
        walkAction.play();
        walkAction.time = phaseOffset;
      } else if (idleAction) {
        idleAction.play();
        idleAction.time = phaseOffset;
      }

      // 保卫处干事挂载黑色橡胶警棍；社会公安特警挂载黑色战术步枪/手枪并默认休眠隐藏
      if (spec.isSecurity) {
        const handBone = bones.get('RightHand') ?? bones.get('RightForeArm');
        if (handBone) {
          const invS = 1 / Math.max(0.01, scale);
          if (spec.isPolice) {
            const gun = new THREE.Group();
            const gunMat = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.35, metalness: 0.72 });
            const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.42, 0.06), gunMat);
            receiver.position.set(0.05, 0.16, 0);
            const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.36, 8), gunMat);
            barrel.position.set(0.06, 0.48, 0);
            const stock = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.05), gunMat);
            stock.position.set(0.035, -0.10, 0);
            const mag = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.045), gunMat);
            mag.position.set(-0.025, 0.16, 0);
            gun.add(receiver, barrel, stock, mag);
            gun.scale.setScalar(invS);
            gun.position.set(0.015 * invS, 0.085 * invS, 0.01 * invS);
            gun.rotation.set(0, 0, -Math.PI * 0.46);
            handBone.add(gun);
          } else {
            const baton = new THREE.Group();
            const stick = new THREE.Mesh(
              new THREE.CylinderGeometry(0.022, 0.026, 0.56, 8),
              new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.45, metalness: 0.25 })
            );
            stick.position.set(0, 0.24, 0);
            const ring = new THREE.Mesh(
              new THREE.CylinderGeometry(0.03, 0.03, 0.04, 10),
              new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.3, metalness: 0.85 })
            );
            ring.position.set(0, 0.02, 0);
            baton.add(stick, ring);
            baton.scale.setScalar(invS);
            baton.position.set(0.015 * invS, 0.085 * invS, 0.01 * invS);
            baton.rotation.set(0, 0, -Math.PI * 0.46);
            handBone.add(baton);
          }
        }
      }

      if (spec.isPolice) root.visible = false;
      // 合理削弱保卫处与特警血量：让玩家用拳脚/雨伞/水枪也能正面周旋并放倒反杀
      const maxHp = spec.isPolice ? 115 : spec.isSecurity ? 95 : 100;
      let umbrella: THREE.Group | undefined;
      if (!spec.isIndoor && !spec.isSecurity) {
        const uColors = [0x38bdf8, 0xf472b6, 0x34d399, 0x1e3a8a, 0xfef3c7];
        const uGroup = new THREE.Group();
        const canopy = new THREE.Mesh(
          new THREE.ConeGeometry(0.56, 0.24, 10, 1, true),
          new THREE.MeshStandardMaterial({
            color: uColors[i % uColors.length],
            roughness: 0.45,
            side: THREE.DoubleSide,
          })
        );
        canopy.position.set(0, 0.22, 0);
        const uShaft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.012, 0.012, 0.56, 6),
          new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.3, metalness: 0.8 })
        );
        uShaft.position.set(0, -0.05, 0);
        uGroup.add(canopy, uShaft);
        uGroup.position.set(0.22, spec.heightMeters + 0.16, 0.14);
        uGroup.visible = false;
        root.add(uGroup);
        umbrella = uGroup;
      }

      this.npcs.push({
        root,
        model: cloned,
        mixer,
        idleAction,
        walkAction,
        activeAnim: isMoving ? 'walk' : 'idle',
        spec,
        targetIdx: spec.waypoints.length > 1 ? 1 : 0,
        pauseTimer: 0,
        pos,
        vel: new THREE.Vector3(),
        yaw,
        pitch: 0,
        roll: 0,
        state: 'patrol',
        stateTimer: 0,
        airTime: 0,
        bounced: false,
        hitCooldown: 0,
        bones,
        restQuat,
        restPos,
        ragdollSeed: i * 1.618,
        bubble: null,
        hp: maxHp,
        maxHp,
        attackCooldown: 0,
        shoutCooldown: 0,
        umbrella,
        meshes,
        animAccum: 0,
        shadowEnabled: true,
        kissCooldown: 0,
        angryTimer: 0,
        angryLostTimer: 0,
        punchTimer: 0,
        chaseStuckTimer: 0,
        avoidSign: i % 2 === 0 ? 1 : -1,
        detourTimer: 0,
        detourAngle: yaw,
        stuckWatchTimer: 0,
        lastWatchX: pos.x,
        lastWatchZ: pos.z,
        patrolStuckSec: 0,
        patrolClearCooldown: 0,
      });
    }
  }

  private showBubble(npc: NpcRuntime, text: string, duration = 2.8): void {
    if (npc.bubble) {
      npc.root.remove(npc.bubble.sprite);
      npc.bubble.mat.dispose();
      npc.bubble = null;
    }
    let tex = this.bubbleTexCache.get(text);
    if (!tex) {
      tex = createBubbleTexture(text);
      if (this.bubbleTexCache.size < 64) {
        this.bubbleTexCache.set(text, tex);
      }
    }
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.9, 0.72, 1);
    sprite.renderOrder = 10;
    sprite.position.set(0, npc.spec.heightMeters + 0.62, 0);
    npc.root.add(sprite);
    npc.bubble = { sprite, mat, tex, timer: duration, maxTime: duration };
  }

  private restoreNpcBones(npc: NpcRuntime): void {
    for (const [k, b] of npc.bones.entries()) {
      const rq = npc.restQuat.get(k);
      const rp = npc.restPos.get(k);
      if (rq) b.quaternion.copy(rq);
      if (rp) b.position.copy(rp);
    }
  }

  /** 彻底复位 NPC 为直立姿态（清除倒地残留 pitch/roll 与骨骼变形，根治保卫处支援传送后「躺在地上走路」！） */
  private resetNpcUpright(npc: NpcRuntime): void {
    npc.pitch = 0;
    npc.roll = 0;
    npc.vel.set(0, 0, 0);
    npc.airTime = 0;
    npc.bounced = false;
    this.restoreNpcBones(npc);
    npc.root.rotation.set(0, npc.yaw, 0);
  }

  private addBoneEuler(npc: NpcRuntime, name: string, rx: number, ry: number, rz: number): void {
    const b = npc.bones.get(name);
    const rq = npc.restQuat.get(name);
    if (!b || !rq) return;
    this.tmpEuler.set(rx, ry, rz);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    b.quaternion.copy(rq).multiply(this.tmpQuat);
  }

  private lerpBoneEuler(npc: NpcRuntime, name: string, rx: number, ry: number, rz: number, t: number): void {
    const b = npc.bones.get(name);
    const rq = npc.restQuat.get(name);
    if (!b || !rq) return;
    this.tmpEuler.set(rx * t, ry * t, rz * t);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    b.quaternion.copy(rq).multiply(this.tmpQuat);
  }

  /** 判断坐标是否位于图书馆抬高基座/室内 1F/2F 区域（真实范围 X∈[-62,62], Z∈[-40,32]） */
  private isOnLibraryElevated(pos: THREE.Vector3): boolean {
    return pos.x > -62 && pos.x < 62 && pos.z > -40 && pos.z < 31.5 && pos.y > 0.85;
  }

  /** 判断 (x,z) 是否位于图书馆整体抬高基座投影范围内（含中央花坛与东西两翼侧墙） */
  private isInLibraryPodiumFootprint(x: number, z: number): boolean {
    return x > -61.4 && x < 61.4 && z > -39.5 && z < 30.8;
  }

  /** 判断 (x,z) 是否位于正门东西两侧畅通的大台阶通道内（真实范围 Z∈[16.5,31.8]，避开中央花坛 X∈[-3.5,+4.4]） */
  private isInGrandStairLane(x: number, z: number): boolean {
    return z >= 16.5 && z <= 31.8 && ((x >= -14.8 && x <= -3.8) || (x >= 4.6 && x <= 15.0));
  }

  /** 判断 (x,z) 是否位于图书馆室内 1F→2F 中央大楼梯通道 */
  private isInLibraryInteriorStair(x: number, z: number): boolean {
    return x >= -8.5 && x <= 9.2 && z >= -34.5 && z <= -23.5;
  }

  /** 判断 (x,z) 是否位于图书馆 1F 刷卡闸机带（保卫处与特警可直接跨越） */
  private isInLibraryTurnstileZone(x: number, z: number): boolean {
    return x >= -12.0 && x <= 12.0 && z >= -10.0 && z <= -5.2;
  }

  private worldToSanshanLocal(x: number, y: number, z: number): { lx: number; ly: number; lz: number } | null {
    const st = this.sanshanTransform;
    if (!st) return null;
    const dx = x - st.x;
    const dz = z - st.z;
    return {
      lx: dx * st.cos - dz * st.sin,
      ly: y - st.y,
      lz: dx * st.sin + dz * st.cos,
    };
  }

  private sanshanLocalToWorld(lx: number, ly: number, lz: number): [number, number, number] {
    const st = this.sanshanTransform!;
    return [
      st.x + lx * st.cos + lz * st.sin,
      st.y + ly,
      st.z - lx * st.sin + lz * st.cos,
    ];
  }

  private isInSanshanFootprint(x: number, z: number): boolean {
    const l = this.worldToSanshanLocal(x, 0, z);
    if (!l) return false;
    return Math.abs(l.lx) <= 48.0 && l.lz >= -22.0 && l.lz <= 27.5;
  }

  private isInSanshanInterior(pos: THREE.Vector3): boolean {
    const l = this.worldToSanshanLocal(pos.x, pos.y, pos.z);
    if (!l) return false;
    return Math.abs(l.lx) <= 47.0 && Math.abs(l.lz) <= 16.8 && l.ly >= 0.25 && l.ly <= 21.0;
  }

  private isOnSanshanStairs(x: number, z: number): boolean {
    const l = this.worldToSanshanLocal(x, 0, z);
    if (!l) return false;
    const inEntrance = Math.abs(l.lx) <= 9.2 && ((l.lz >= 15.2 && l.lz <= 27.0) || (l.lz >= -21.5 && l.lz <= -15.2));
    const inWingStair = Math.abs(l.lz) <= 2.3 && Math.abs(l.lx) >= 12.0 && Math.abs(l.lx) <= 40.8;
    return inEntrance || inWingStair;
  }

  private getSanshanLandingX(fl: number, isWest: boolean): number {
    const dir = isWest ? -1 : 1;
    if (fl <= 0) return 12.8 * dir;
    if (fl === 1) return 19.55 * dir;
    if (fl === 2) return 26.50 * dir;
    if (fl === 3) return 33.45 * dir;
    return 40.4 * dir;
  }

  private getSanshanDoorX(lx: number): number {
    const doors = lx < 0 ? [-36.80, -26.30, -15.80] : [15.80, 26.30, 36.80];
    let best = doors[0];
    let bestD = Infinity;
    for (const d of doors) {
      const dd = Math.abs(lx - d);
      if (dd < bestD) {
        bestD = dd;
        best = d;
      }
    }
    return best;
  }

  private getSanshanClassroomIdx(lx: number): number {
    if (lx < -35.0) return -3;
    if (lx < -24.5) return -2;
    if (lx < -14.0) return -1;
    if (lx > 35.0) return 3;
    if (lx > 24.5) return 2;
    if (lx > 14.0) return 1;
    return 0;
  }

  /** 3D 物理楼板/台阶/桥面高度采样（室外走解析地形零 WASM 射线，室内/高台精确射线托底，直降 85% CPU 卡顿！） */
  private sampleNpcFloorY(x: number, z: number, curY: number): number {
    const ground = this.sampleSurfaceHeight(x, z);
    const inPodium = this.isInLibraryPodiumFootprint(x, z);
    const inSanshan = this.isInSanshanFootprint(x, z);
    if (!inPodium && !inSanshan) {
      return ground;
    }
    let hit: number | null = null;
    if (this.physics) {
      const raw = this.physics.sampleSurfaceBelow(x, z, curY + 1.35, 4.2);
      if (raw !== null && raw <= curY + 1.05) {
        hit = raw;
      }
    }
    let y = hit !== null ? hit : ground;

    // 两侧开放大台阶通道精确斜坡托底（实测 Z_world 30.4 -> 18.2，Y: 0 -> 2.05）
    if (this.isInGrandStairLane(x, z) && curY < 3.2) {
      const stairY = THREE.MathUtils.clamp(((30.4 - z) / 12.2) * 2.05, 0, 2.05);
      y = Math.max(y, stairY);
    } else if (this.isInLibraryInteriorStair(x, z) && curY >= 1.5) {
      // 室内 1F→2F 中央大楼梯：自由跟随物理射线高度，保底 >= 2.02
      y = Math.max(y, 2.02);
    } else if (x > -61 && x < 61 && z > -39 && z < 19 && curY >= 1.35 && curY < 4.5) {
      y = Math.max(y, 2.02);
    } else if (x > -38 && x < 39 && z > -39 && z < 8 && curY >= 4.8) {
      y = Math.max(y, 6.05);
    }
    return y;
  }

  /** 综合判断 NPC 沿给定向量移动是否会撞到墙体/建筑/树干/停放载具/湖水（允许远离已贴靠障碍脱困！） */
  private isNpcMoveBlocked(
    npc: NpcRuntime,
    dx: number,
    dz: number,
    extraLookahead = 0
  ): boolean {
    const dist = Math.hypot(dx, dz);
    if (dist < 0.0005) return false;
    const ux = dx / dist;
    const uz = dz / dist;
    const probeDist = dist + extraLookahead;
    const nx = npc.pos.x + ux * probeDist;
    const nz = npc.pos.z + uz * probeDist;

    // 1. 严禁低处 NPC 从基座侧壁或中央花坛钻进图书馆地基下穿模（只允许从东西两侧开放大台阶登顶）
    if (
      npc.pos.y < 1.35 &&
      this.isInLibraryPodiumFootprint(nx, nz) &&
      !this.isInGrandStairLane(nx, nz)
    ) {
      return true;
    }

    const isIndoorOrElevated =
      Boolean(npc.spec.isIndoor) ||
      npc.pos.y >= 1.35 ||
      this.isInLibraryPodiumFootprint(npc.pos.x, npc.pos.z) ||
      this.isInSanshanFootprint(npc.pos.x, npc.pos.z);

    // 2. 室外湖泊与外围建筑硬障碍避让（若目标落入障碍内则拦截；若已贴边误入则只放行朝外脱困步！）
    if (!isIndoorOrElevated && this.isOutdoorBlocked) {
      const nextBlocked = this.isOutdoorBlocked(nx, nz);
      if (nextBlocked) {
        if (!this.isOutdoorBlocked(npc.pos.x, npc.pos.z)) {
          return true;
        }
        // 已处障碍边界内：如果更远一步 (nx + ux*0.8) 仍被堵住，则阻止继续深入穿模！
        if (this.isOutdoorBlocked(nx + ux * 0.85, nz + uz * 0.85)) {
          return true;
        }
      }
    }

    // 3. 校园行道树干与圣诞树/雪人/宫灯柱平滑避障（仅拦截继续贴近障碍的步进，永远放行远离脱困！）
    if (!isIndoorOrElevated && this.treeTrunks.length > 0) {
      const checkX = npc.pos.x + ux * Math.min(probeDist, 0.92);
      const checkZ = npc.pos.z + uz * Math.min(probeDist, 0.92);
      for (let i = 0; i < this.treeTrunks.length; i++) {
        const tr = this.treeTrunks[i];
        const minR = tr.r + 0.48;
        if (Math.abs(checkX - tr.x) > minR + 0.7 || Math.abs(checkZ - tr.z) > minR + 0.7) continue;
        const curD = Math.hypot(npc.pos.x - tr.x, npc.pos.z - tr.z);
        const nxtD = Math.hypot(checkX - tr.x, checkZ - tr.z);
        if (nxtD < minR && nxtD < curD) {
          return true;
        }
      }
    }

    // 4. 校园停放/低速车辆平滑绕行（不再一头顶在停着的单车/轿车/大巴/驯鹿车后卡死！）
    if (!isIndoorOrElevated && this.latestVehicles.length > 0) {
      const checkX = npc.pos.x + ux * Math.min(probeDist, 0.95);
      const checkZ = npc.pos.z + uz * Math.min(probeDist, 0.95);
      for (let i = 0; i < this.latestVehicles.length; i++) {
        const v = this.latestVehicles[i];
        const minR = Math.max(0.85, v.radius) + 0.46;
        if (Math.abs(checkX - v.x) > minR + 0.8 || Math.abs(checkZ - v.z) > minR + 0.8) continue;
        const curD = Math.hypot(npc.pos.x - v.x, npc.pos.z - v.z);
        const nxtD = Math.hypot(checkX - v.x, checkZ - v.z);
        if (nxtD < minR && nxtD < curD) {
          return true;
        }
      }
    }

    // 5. Rapier 3D 物理实景墙体/长椅/护栏/玻璃门框/广场圣诞树 3 射线肩宽探测（中线 + 左右肩 ±0.34m，彻底根治半身擦墙穿模！）
    if (this.physics) {
      this.tmpRayDir.set(ux, 0, uz);
      const perpX = -uz;
      const perpZ = ux;
      const onStairs =
        this.isInGrandStairLane(npc.pos.x, npc.pos.z) ||
        this.isInGrandStairLane(nx, nz) ||
        this.isOnSanshanStairs(npc.pos.x, npc.pos.z) ||
        this.isOnSanshanStairs(nx, nz) ||
        (npc.pos.y >= 1.4 &&
          (this.isInLibraryInteriorStair(npc.pos.x, npc.pos.z) || this.isInLibraryInteriorStair(nx, nz)));
      const inTurnstile =
        Boolean(npc.spec.isSecurity) &&
        npc.pos.y >= 1.4 &&
        npc.pos.y < 3.8 &&
        (this.isInLibraryTurnstileZone(npc.pos.x, npc.pos.z) || this.isInLibraryTurnstileZone(nx, nz));
      const isSimplePatrol =
        npc.state === 'patrol' &&
        !npc.spec.isSecurity &&
        npc.detourTimer <= 0 &&
        !isIndoorOrElevated;
      const probeHeights =
        npc.state === 'knocked_down'
          ? [npc.pos.y + 0.9]
          : isSimplePatrol
            ? [npc.pos.y + 0.95]
            : inTurnstile
              ? [npc.pos.y + 1.42]
              : onStairs
                ? [npc.pos.y + 1.25]
                : [npc.pos.y + 0.56, npc.pos.y + 1.25];
      const lateralOffsets =
        npc.state === 'knocked_down' || inTurnstile || isSimplePatrol ? [0] : [0, -0.34, 0.34];
      const rayMax = probeDist + 0.48;
      const hitThreshold = probeDist + 0.42;
      for (const side of lateralOffsets) {
        const ox = npc.pos.x + perpX * side;
        const oz = npc.pos.z + perpZ * side;
        for (const py of probeHeights) {
          this.tmpRayOrigin.set(ox, py, oz);
          const hit = this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, rayMax);
          if (hit !== null && hit < hitThreshold) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /** 带 Rapier 墙体碰撞 + 树干/载具/湖水避障的 NPC 水平移动 */
  private moveNpcSafe(npc: NpcRuntime, dx: number, dz: number): boolean {
    const dist = Math.hypot(dx, dz);
    if (dist < 0.0005) return false;
    if (this.isNpcMoveBlocked(npc, dx, dz, 0)) return true;
    npc.pos.x += dx;
    npc.pos.z += dz;
    return false;
  }

  /**
   * 带持久贴墙绕行记忆 + 11 扇面 1.45m 前瞻寻路 + 0.55s 卡死看门狗的 NPC 智能导航步进：
   * 彻底根治 NPC 撞到圣诞树、墙角、树木、花坛或停放车辆后左右震荡或原地卡死不动！
   */
  private stepNpcWithDetour(
    npc: NpcRuntime,
    targetX: number,
    targetZ: number,
    step: number,
    safeDt: number,
    isPatrol: boolean
  ): { moved: boolean; moveAngle: number } {
    const dx = targetX - npc.pos.x;
    const dz = targetZ - npc.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.001 || step <= 0.0005) {
      return { moved: false, moveAngle: npc.yaw };
    }
    const baseAng = Math.atan2(dx, dz);
    const lookAhead = Math.min(Math.max(0.72, dist - 0.25), 1.42);
    let chosenAng = baseAng;
    let moved = false;

    if (npc.detourTimer > 0) {
      npc.detourTimer = Math.max(0, npc.detourTimer - safeDt);
      // 绕行尾段若发现直达目标的前瞻走廊已完全通畅，则平滑切回直行
      const directClear = !this.isNpcMoveBlocked(
        npc,
        Math.sin(baseAng) * step,
        Math.cos(baseAng) * step,
        lookAhead
      );
      if (directClear && npc.detourTimer <= 0.32) {
        npc.detourTimer = 0;
        npc.pos.x += Math.sin(baseAng) * step;
        npc.pos.z += Math.cos(baseAng) * step;
        chosenAng = baseAng;
        moved = true;
      } else {
        // 持续沿当前绕行切线滑动（遇新拐角时同向微调角度，杜绝左右死锁震荡！）
        const steerTries = [
          npc.detourAngle,
          npc.detourAngle + 0.22 * Math.PI * npc.avoidSign,
          npc.detourAngle + 0.44 * Math.PI * npc.avoidSign,
          npc.detourAngle - 0.24 * Math.PI * npc.avoidSign,
          baseAng,
        ];
        for (const ang of steerTries) {
          if (!this.isNpcMoveBlocked(npc, Math.sin(ang) * step, Math.cos(ang) * step, 0.32)) {
            npc.detourAngle = ang;
            npc.pos.x += Math.sin(ang) * step;
            npc.pos.z += Math.cos(ang) * step;
            chosenAng = ang;
            moved = true;
            break;
          }
        }
      }
    }

    if (!moved) {
      if (npc.patrolClearCooldown > 0) {
        npc.patrolClearCooldown = Math.max(0, npc.patrolClearCooldown - safeDt);
      }
      // 正常无遮挡巡逻期间复用 0.14s 畅通缓存，将每帧 WASM 物理射线调用直降 ~85%！
      const skipRay = isPatrol && npc.patrolClearCooldown > 0 && dist > 1.2;
      const directBlocked = skipRay
        ? false
        : this.isNpcMoveBlocked(
            npc,
            Math.sin(baseAng) * step,
            Math.cos(baseAng) * step,
            Math.min(0.68, Math.max(0, dist - 0.35))
          );
      if (!directBlocked) {
        if (isPatrol && !skipRay) npc.patrolClearCooldown = 0.14;
        npc.pos.x += Math.sin(baseAng) * step;
        npc.pos.z += Math.cos(baseAng) * step;
        chosenAng = baseAng;
        moved = true;
      } else {
        npc.patrolClearCooldown = 0;
        // 11 扇面优先沿持久 avoidSign 侧做 1.42m 远瞻走廊搜索，锁定开阔通道并保持绕行 0.75~1.15s！
        const fan = [0.22, 0.40, 0.58, 0.76, 0.92, -0.22, -0.40, -0.58, -0.76, -0.92, 1.0];
        let foundAng: number | null = null;
        for (const extra of [lookAhead, 0.25]) {
          for (const f of fan) {
            const tryAng = baseAng + f * Math.PI * npc.avoidSign;
            if (!this.isNpcMoveBlocked(npc, Math.sin(tryAng) * step, Math.cos(tryAng) * step, extra)) {
              foundAng = tryAng;
              break;
            }
          }
          if (foundAng !== null) break;
        }
        if (foundAng !== null) {
          npc.detourAngle = foundAng;
          npc.detourTimer = 0.75 + Math.random() * 0.38;
          npc.pos.x += Math.sin(foundAng) * step * 0.95;
          npc.pos.z += Math.cos(foundAng) * step * 0.95;
          chosenAng = foundAng;
          moved = true;
        } else {
          npc.avoidSign = -npc.avoidSign;
        }
      }
    }

    // 0.55s 净位移防卡死看门狗：若长时间原地打转或净位移不足 0.24m，立刻反向大角度脱困或切换下一巡逻点！
    npc.stuckWatchTimer += safeDt;
    if (npc.stuckWatchTimer >= 0.55) {
      const netMoved = Math.hypot(npc.pos.x - npc.lastWatchX, npc.pos.z - npc.lastWatchZ);
      npc.lastWatchX = npc.pos.x;
      npc.lastWatchZ = npc.pos.z;
      npc.stuckWatchTimer = 0;
      if (netMoved < 0.24) {
        npc.patrolStuckSec += 0.55;
        npc.avoidSign = -npc.avoidSign;
        npc.detourAngle = baseAng + (0.66 + Math.random() * 0.28) * Math.PI * npc.avoidSign;
        npc.detourTimer = 1.15;
        if (isPatrol && npc.patrolStuckSec >= 2.2 && npc.spec.waypoints.length > 1) {
          npc.targetIdx = (npc.targetIdx + 1) % npc.spec.waypoints.length;
          npc.patrolStuckSec = 0;
          npc.detourTimer = 0;
        }
      } else {
        npc.patrolStuckSec = Math.max(0, npc.patrolStuckSec - 0.75);
      }
    }

    return { moved, moveAngle: chosenAng };
  }

  private updateNpcHpBar(npc: NpcRuntime): void {
    if (npc.hp >= npc.maxHp) {
      if (npc.hpBar) {
        npc.root.remove(npc.hpBar.sprite);
        npc.hpBar.tex.dispose();
        npc.hpBar.mat.dispose();
        npc.hpBar = undefined;
      }
      return;
    }
    if (!npc.hpBar) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 64;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(1.25, 0.31, 1);
      sprite.position.set(0, 2.08, 0);
      sprite.renderOrder = 10;
      npc.root.add(sprite);
      npc.hpBar = { sprite, mat, tex, canvas };
    }
    const { canvas, tex } = npc.hpBar;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = 'rgba(10, 15, 25, 0.80)';
    ctx.beginPath();
    ctx.roundRect(12, 8, 232, 48, 12);
    ctx.fill();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const hpText = `${npc.spec.name}  ${Math.max(0, Math.round(npc.hp))}/${npc.maxHp}`;
    ctx.fillText(hpText, 128, 24);

    const ratio = THREE.MathUtils.clamp(npc.hp / npc.maxHp, 0, 1);
    const barColor = ratio > 0.5 ? '#22c55e' : ratio > 0.25 ? '#eab308' : '#ef4444';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.fillRect(28, 40, 200, 9);
    ctx.fillStyle = barColor;
    ctx.fillRect(28, 40, 200 * ratio, 9);
    tex.needsUpdate = true;
  }

  private spawnDamagePopup(x: number, y: number, z: number, amount: number, tag?: 'crit' | 'heavy'): void {
    const canvas = document.createElement('canvas');
    canvas.width = tag ? 210 : 128;
    canvas.height = 68;
    const ctx = canvas.getContext('2d')!;
    ctx.font = tag ? '900 34px "PingFang SC", system-ui, sans-serif' : '900 38px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.94)';
    const prefix = tag === 'crit' ? '暴击 ' : tag === 'heavy' ? '重击 ' : '';
    const text = `${prefix}-${Math.round(amount)}`;
    ctx.strokeText(text, canvas.width / 2, 36);
    ctx.fillStyle = tag === 'crit' ? '#fb7185' : tag === 'heavy' || amount >= 34 ? '#fb923c' : '#fde047';
    ctx.fillText(text, canvas.width / 2, 36);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x + (Math.random() - 0.5) * 0.3, y, z + (Math.random() - 0.5) * 0.3);
    sprite.scale.set(tag ? 1.55 : 1.05, tag ? 0.52 : 0.52, 1);
    sprite.renderOrder = 14;
    this.group.add(sprite);
    this.hitPopups.push({ sprite, mat, tex, life: tag ? 0.92 : 0.75, maxLife: tag ? 0.92 : 0.75 });
  }

  private spawnHitSparks(x: number, y: number, z: number, count = 10): void {
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.sparkGeo, i % 2 === 0 ? this.sparkMatGold : this.sparkMatOrange);
      m.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 3.8;
      const vel = new THREE.Vector3(Math.cos(ang) * spd, 2.2 + Math.random() * 3.0, Math.sin(ang) * spd);
      this.group.add(m);
      this.hitSparks.push({ mesh: m, vel, life: 0.42, maxLife: 0.42 });
    }
  }

  /** 取消所有正在掏手机报警的目击者（清除通缉/被抓/重生时调用，杜绝延时误报） */
  public cancelPendingWitnesses(): void {
    for (const npc of this.npcs) {
      if (npc.state === 'witness') {
        this.resetNpcUpright(npc);
        npc.state = 'patrol';
        npc.stateTimer = 0;
        this.switchAnim(npc, 'walk');
      }
    }
  }

  /** 触发最近一名目击路人掏出手机向保卫处报警 */
  private triggerNearbyWitness(originPos: THREE.Vector3, victimId: string): void {
    let best: NpcRuntime | null = null;
    let bestD = 22.0;
    for (const n of this.npcs) {
      if (n.spec.id === victimId || n.spec.isSecurity || n.spec.isSeated) continue;
      if (n.state !== 'patrol' || n.hp < n.maxHp) continue;
      if (Math.abs(n.pos.y - originPos.y) > 2.5) continue;
      const d = Math.hypot(n.pos.x - originPos.x, n.pos.z - originPos.z);
      if (d > 5.0 && d < bestD) {
        bestD = d;
        best = n;
      }
    }
    if (!best) return;
    best.state = 'witness';
    best.stateTimer = 2.4;
    best.yaw = Math.atan2(originPos.x - best.pos.x, originPos.z - best.pos.z);
    this.switchAnim(best, 'idle');
    this.showBubble(best, '喂保卫处吗？这边有人闹事！', 2.6);
  }

  private triggerKnockdown(
    npc: NpcRuntime,
    pushX: number,
    pushZ: number,
    impactSpeed: number,
    quote?: string,
    duration = 3.1,
    causedByPlayer = true
  ): void {
    npc.state = 'knocked_down';
    npc.stateTimer = duration;
    npc.airTime = 0;
    npc.bounced = false;
    npc.hitCooldown = 2.6;
    const len = Math.hypot(pushX, pushZ) || 1;
    const launchH = THREE.MathUtils.clamp(impactSpeed * 0.65, 3.2, 7.8);
    npc.vel.set(
      (pushX / len) * launchH,
      THREE.MathUtils.clamp(2.5 + impactSpeed * 0.22, 2.8, 4.9),
      (pushZ / len) * launchH
    );
    npc.yaw = Math.atan2(-pushX, -pushZ);
    npc.roll = 0;
    this.switchAnim(npc, 'idle');
    this.showBubble(npc, quote ?? pick(KNOCKDOWN_QUOTES), 3.2);
    if (causedByPlayer) {
      const strength = THREE.MathUtils.clamp(impactSpeed / 8.0, 0.45, 1.35);
      this.audio?.playImpactThud(strength);
      this.onImpactCallback?.(Math.min(0.32, 0.10 + strength * 0.14));
      this.onPlayerHitNpc?.(npc.spec.name, Boolean(npc.spec.isSecurity));
      this.triggerNearbyWitness(npc.pos, npc.spec.id);
      this.onLocalNpcImpacted?.({
        npcId: npc.spec.id,
        x: +npc.pos.x.toFixed(2),
        y: +npc.pos.y.toFixed(2),
        z: +npc.pos.z.toFixed(2),
        pushX: +pushX.toFixed(2),
        pushZ: +pushZ.toFixed(2),
        speed: +impactSpeed.toFixed(2),
        damage: 0,
        knockdown: true,
        quote: quote ?? '',
      });
    }
  }

  /** 回放其他在线玩家打飞或撞倒 NPC 的视觉效果（不连坐通缉旁观者） */
  public applyRemoteNpcImpact(evt: NpcImpactBroadcast): void {
    const npc = this.npcs.find((n) => n.spec.id === evt.npcId);
    if (!npc) return;
    if (Math.hypot(npc.pos.x - evt.x, npc.pos.z - evt.z) > 4.0) {
      npc.pos.set(evt.x, evt.y, evt.z);
      npc.root.position.copy(npc.pos);
    }
    if (evt.damage > 0) {
      this.spawnDamagePopup(npc.pos.x, npc.pos.y + npc.spec.heightMeters + 0.35, npc.pos.z, evt.damage);
      this.spawnHitSparks(npc.pos.x, npc.pos.y + 1.05, npc.pos.z, 10);
    }
    if (evt.knockdown) {
      this.triggerKnockdown(
        npc,
        evt.pushX,
        evt.pushZ,
        Math.max(2.6, evt.speed),
        evt.quote || undefined,
        3.1,
        false
      );
    } else if (npc.state !== 'knocked_down' && npc.state !== 'getting_up') {
      npc.state = 'stumble';
      npc.stateTimer = 1.05;
      npc.hitCooldown = 0.6;
      const plen = Math.hypot(evt.pushX, evt.pushZ) || 1;
      npc.vel.set((evt.pushX / plen) * 2.8, 0, (evt.pushZ / plen) * 2.8);
      npc.yaw = Math.atan2(-evt.pushX, -evt.pushZ);
      this.showBubble(npc, evt.quote || '哎呦！干嘛打我呀！', 2.2);
    }
  }

  /** 玩家近战拳击/持械扇形攻击判定（支持 3 段终结重击与击飞） */
  public applyPlayerMeleeAttack(
    playerPos: THREE.Vector3,
    forwardX: number,
    forwardZ: number,
    range: number,
    damage: number,
    weaponLabel: string,
    isFinisher = false
  ): number {
    const flen = Math.hypot(forwardX, forwardZ) || 1;
    const fx = forwardX / flen;
    const fz = forwardZ / flen;
    let hits = 0;
    for (const npc of this.npcs) {
      if (npc.spec.isPolice && this.lastEffWantedLevel < 3) continue;
      if (npc.state === 'knocked_down' || npc.state === 'getting_up') continue;
      if (Math.abs(npc.pos.y - playerPos.y) > 2.1) continue;
      const dx = npc.pos.x - playerPos.x;
      const dz = npc.pos.z - playerPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > range || dist < 0.05) continue;
      const dot = (dx / dist) * fx + (dz / dist) * fz;
      if (dot <= 0.20) continue;

      hits++;
      npc.hp = Math.max(0, npc.hp - damage);
      this.updateNpcHpBar(npc);
      this.spawnDamagePopup(
        npc.pos.x,
        npc.pos.y + npc.spec.heightMeters + 0.35,
        npc.pos.z,
        damage,
        isFinisher ? 'heavy' : undefined
      );
      this.spawnHitSparks(npc.pos.x, npc.pos.y + 1.15, npc.pos.z, isFinisher ? 16 : 10);
      const nx = dx / dist;
      const nz = dz / dist;

      if (npc.hp <= 0) {
        this.triggerKnockdown(npc, nx, nz, isFinisher ? 8.2 : 7.2, '头好晕…快叫校医…', npc.spec.isSecurity ? 9.5 : 6.5);
      } else if (isFinisher || damage >= 34) {
        this.triggerKnockdown(npc, nx, nz, isFinisher ? 6.4 : 5.4, `啊！别拿${weaponLabel}打人！`, 3.0);
      } else {
        npc.state = 'stumble';
        npc.stateTimer = 1.05;
        npc.hitCooldown = 0.6;
        npc.vel.set(nx * 2.8, 0, nz * 2.8);
        npc.yaw = Math.atan2(-nx, -nz);
        this.showBubble(npc, '哎呦！干嘛打我呀！', 2.2);
        this.audio?.playImpactThud(0.68);
        this.onImpactCallback?.(0.11);
        this.onPlayerHitNpc?.(npc.spec.name, Boolean(npc.spec.isSecurity));
        this.onLocalNpcImpacted?.({
          npcId: npc.spec.id,
          x: +npc.pos.x.toFixed(2),
          y: +npc.pos.y.toFixed(2),
          z: +npc.pos.z.toFixed(2),
          pushX: +nx.toFixed(2),
          pushZ: +nz.toFixed(2),
          speed: 3.0,
          damage,
          knockdown: false,
          quote: '哎呦！干嘛打我呀！',
        });
      }
    }
    return hits;
  }

  /** 远程水枪 / 狙击水枪射线命中 NPC 判定（射线-圆柱体相交，取最近命中目标） */
  public raycastWaterShotNpc(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxRange: number,
    damage: number,
    isSniper: boolean,
    weaponLabel: string
  ): { dist: number; point: THREE.Vector3; npcName: string } | null {
    let bestNpc: NpcRuntime | null = null;
    let bestDist = maxRange;
    const radius = 0.58;

    for (const npc of this.npcs) {
      if (npc.spec.isPolice && this.lastEffWantedLevel < 3) continue;
      if (npc.state === 'knocked_down' || npc.state === 'getting_up') continue;
      const ox = origin.x - npc.pos.x;
      const oz = origin.z - npc.pos.z;
      const a = dir.x * dir.x + dir.z * dir.z;
      let t = -1;
      if (a > 1e-5) {
        const b = 2 * (ox * dir.x + oz * dir.z);
        const c = ox * ox + oz * oz - radius * radius;
        const disc = b * b - 4 * a * c;
        if (disc < 0) continue;
        const sqrtD = Math.sqrt(disc);
        const t1 = (-b - sqrtD) / (2 * a);
        const t2 = (-b + sqrtD) / (2 * a);
        t = t1 >= 0.2 ? t1 : t2 >= 0.2 ? t2 : -1;
      } else {
        continue;
      }
      if (t < 0 || t >= bestDist) continue;
      const hitY = origin.y + dir.y * t;
      const topY = npc.pos.y + npc.spec.heightMeters + 0.16;
      if (hitY < npc.pos.y - 0.1 || hitY > topY) continue;
      bestDist = t;
      bestNpc = npc;
    }

    if (!bestNpc) return null;
    const hitPoint = origin.clone().addScaledVector(dir, bestDist);
    const nx = dir.x;
    const nz = dir.z;
    const nlen = Math.hypot(nx, nz) || 1;
    const px = nx / nlen;
    const pz = nz / nlen;

    // 爆头暴击（命中头部区域 ×1.5）+ 普通高压水枪远距轻微衰减
    const isHeadshot = hitPoint.y >= bestNpc.pos.y + bestNpc.spec.heightMeters * 0.78;
    const falloff = !isSniper && bestDist > 18 ? THREE.MathUtils.clamp(1 - (bestDist - 18) / 42, 0.72, 1.0) : 1.0;
    const finalDmg = Math.max(10, Math.round(damage * falloff * (isHeadshot ? 1.5 : 1.0)));

    bestNpc.hp = Math.max(0, bestNpc.hp - finalDmg);
    this.updateNpcHpBar(bestNpc);
    this.spawnDamagePopup(
      bestNpc.pos.x,
      bestNpc.pos.y + bestNpc.spec.heightMeters + 0.35,
      bestNpc.pos.z,
      finalDmg,
      isHeadshot ? 'crit' : undefined
    );
    this.spawnHitSparks(hitPoint.x, hitPoint.y, hitPoint.z, isHeadshot ? 14 : 6);
    const quote = isHeadshot
      ? '哎呀正中脑门！！发型全毁啦！'
      : isSniper
        ? '喂！哪来的狙击水枪！我刚吹好的发型！'
        : '啊！谁拿水枪滋我！衣服全湿透啦！';
    if (bestNpc.hp <= 0 || isSniper || isHeadshot) {
      this.triggerKnockdown(bestNpc, px, pz, isSniper ? 6.4 : 4.8, quote, bestNpc.hp <= 0 ? 6.5 : 2.9);
    } else {
      bestNpc.state = 'stumble';
      bestNpc.stateTimer = 0.88;
      bestNpc.hitCooldown = 0.45;
      bestNpc.vel.set(px * 2.6, 0, pz * 2.6);
      bestNpc.yaw = Math.atan2(-px, -pz);
      this.showBubble(bestNpc, quote, 2.5);
      this.onPlayerHitNpc?.(bestNpc.spec.name, Boolean(bestNpc.spec.isSecurity));
      this.onLocalNpcImpacted?.({
        npcId: bestNpc.spec.id,
        x: +bestNpc.pos.x.toFixed(2),
        y: +bestNpc.pos.y.toFixed(2),
        z: +bestNpc.pos.z.toFixed(2),
        pushX: +px.toFixed(2),
        pushZ: +pz.toFixed(2),
        speed: 3.0,
        damage: finalDmg,
        knockdown: false,
        quote: `被${weaponLabel}浇了个透心凉！`,
      });
    }
    return { dist: bestDist, point: hitPoint, npcName: bestNpc.spec.name };
  }

  /** 火箭筒范围爆炸伤害与高力道径向击飞（半径内所有 NPC 按距离衰减扣血并同步全服） */
  public applyExplosionDamage(
    center: THREE.Vector3,
    radius: number,
    maxDamage: number,
    weaponLabel: string
  ): number {
    let hits = 0;
    for (const npc of this.npcs) {
      if (npc.spec.isPolice && this.lastEffWantedLevel < 3) continue;
      if (npc.state === 'knocked_down' || npc.state === 'getting_up') continue;
      const dx = npc.pos.x - center.x;
      const dy = npc.pos.y - center.y;
      const dz = npc.pos.z - center.z;
      const dist = Math.hypot(dx, dz, dy * 0.8);
      if (dist > radius) continue;

      const falloff = 1 - 0.55 * (dist / radius);
      const dmg = Math.max(18, Math.round(maxDamage * falloff));
      const hLen = Math.hypot(dx, dz) || 1;
      const px = dx / hLen;
      const pz = dz / hLen;

      npc.hp = Math.max(0, npc.hp - dmg);
      this.updateNpcHpBar(npc);
      this.spawnDamagePopup(
        npc.pos.x,
        npc.pos.y + npc.spec.heightMeters + 0.4,
        npc.pos.z,
        dmg
      );
      this.triggerKnockdown(
        npc,
        px,
        pz,
        9.2,
        `啊！！哪里飞来的${weaponLabel}！！`,
        npc.hp <= 0 ? (npc.spec.isSecurity ? 10.0 : 7.5) : 4.5
      );
      hits++;
    }
    return hits;
  }

  /** 生成特警实弹曳光弹道与枪口闪光（零阴影，瞬时淡出） */
  private spawnBulletTracer(origin: THREE.Vector3, target: THREE.Vector3): void {
    const dir = new THREE.Vector3().subVectors(target, origin);
    const len = Math.max(0.5, dir.length());
    dir.divideScalar(len);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.tracerGeo, mat);
    mesh.scale.set(1, len, 1);
    mesh.position.copy(origin).addScaledVector(dir, len * 0.5);
    this.tmpQuat.setFromUnitVectors(this.tmpUp, dir);
    mesh.quaternion.copy(this.tmpQuat);
    this.group.add(mesh);
    this.bulletTracers.push({ mesh, mat, life: 0.14, maxLife: 0.14 });
  }

  /** 三星全局红色通缉触发时，立即在目标附近空旷位置（含图书馆 1F/2F）部署持枪公安特警突击队 */
  public dispatchPoliceNear(targetPos: THREE.Vector3): void {
    const squad = this.npcs.filter((n) => n.spec.isPolice);
    if (squad.length === 0) return;
    const inLib = this.isOnLibraryElevated(targetPos);
    const inSanshan = this.isInSanshanInterior(targetPos);

    squad.forEach((p, idx) => {
      p.root.visible = true;
      p.hp = p.maxHp;
      p.state = 'patrol';
      p.chaseStuckTimer = 0;
      p.attackCooldown = 1.7 + idx * 0.55;
      this.resetNpcUpright(p);
      this.updateNpcHpBar(p);

      if (inLib) {
        const y = targetPos.y >= 4.5 ? 6.05 : 2.05;
        const spots: [number, number][] =
          targetPos.y >= 4.5
            ? [[-12, -14], [12, -14], [0, -6]]
            : [[1.0, -4.5], [-8.0, -11.0], [8.0, -11.0]];
        const sp = spots[idx % spots.length];
        p.pos.set(sp[0], y, sp[1]);
      } else if (inSanshan && this.sanshanTransform) {
        const tl = this.worldToSanshanLocal(targetPos.x, targetPos.y, targetPos.z)!;
        const tFl = THREE.MathUtils.clamp(Math.floor((tl.ly - 0.35) / 3.60), 0, 4);
        const ly = 0.72 + tFl * 3.60;
        const localSpots: [number, number][] = tFl === 0
          ? [[0.0, 9.5], [-10.0, 7.05], [10.0, 7.05], [0.0, -9.5], [-10.0, -7.05], [10.0, -7.05]]
          : [[-22.0, 7.05], [22.0, 7.05], [-22.0, -7.05], [22.0, -7.05], [0.0, 7.05], [0.0, -7.05]];
        const valid = localSpots.filter(([lx, lz]) => {
          const d = Math.hypot(lx - tl.lx, lz - tl.lz);
          return d >= 5.5 && d <= 34;
        });
        const pick = (valid.length > 0 ? valid : localSpots)[idx % Math.max(1, valid.length > 0 ? valid.length : localSpots.length)];
        const [wx, wy, wz] = this.sanshanLocalToWorld(pick[0], ly, pick[1]);
        p.pos.set(wx, wy, wz);
      } else {
        let placed = false;
        for (const radius of [22, 28, 17]) {
          for (let k = 0; k < 10; k++) {
            const ang = (idx * 2.1) + (k / 10) * Math.PI * 2;
            const sx = targetPos.x + Math.sin(ang) * radius;
            const sz = targetPos.z + Math.cos(ang) * radius;
            if (this.isOutdoorBlocked?.(sx, sz)) continue;
            if (this.isInLibraryPodiumFootprint(sx, sz)) continue;
            const sy = this.sampleNpcFloorY(sx, sz, targetPos.y);
            if (Math.abs(sy - this.sampleSurfaceHeight(sx, sz)) > 0.5) continue;
            if (Math.abs(sy - targetPos.y) > 4.5) continue;
            if (this.physics) {
              this.tmpRayOrigin.set(sx, sy + 1.05, sz);
              this.tmpRayDir.set(Math.sin(ang + Math.PI), 0, Math.cos(ang + Math.PI));
              if (this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, 2.0) !== null) continue;
            }
            p.pos.set(sx, sy, sz);
            placed = true;
            break;
          }
          if (placed) break;
        }
        if (!placed) {
          p.pos.set(targetPos.x + (idx - 1) * 8, targetPos.y, targetPos.z + 18);
        }
      }
      p.root.position.copy(p.pos);
      this.showBubble(p, idx === 0 ? '公安特警已到位！放下武器束手就擒！' : '锁定目标！随时准备开火！', 3.4);
    });
  }

  /** 通缉升星/保安卡住/跨楼层时，将最合适的保安调度至全图任意地点（包括图书馆 1F/2F 与馆后北草坪） */
  public dispatchSecurityNear(targetPos: THREE.Vector3, force = false): void {
    const guards = this.npcs.filter((n) => n.spec.isSecurity && !n.spec.isPolice);
    if (guards.length === 0) return;

    const uprightGuards = guards.filter((g) => g.state !== 'knocked_down' && g.state !== 'getting_up');
    const pool = uprightGuards.length > 0 ? uprightGuards : guards;
    let nearest = pool[0];
    let minD = Infinity;
    let farthest = pool[0];
    let maxD = -1;
    let stuckGuard: NpcRuntime | null = null;
    for (const g of pool) {
      const d = Math.hypot(g.pos.x - targetPos.x, g.pos.z - targetPos.z, (g.pos.y - targetPos.y) * 1.4);
      if (d < minD) {
        minD = d;
        nearest = g;
      }
      if (d > maxD) {
        maxD = d;
        farthest = g;
      }
      if (g.chaseStuckTimer >= 1.8) stuckGuard = g;
    }

    if (!force && minD <= 36 && Math.abs(nearest.pos.y - targetPos.y) <= 2.4) return;

    const chosen = stuckGuard ?? (Math.abs(nearest.pos.y - targetPos.y) > 2.4 ? nearest : farthest);
    const inLib = this.isOnLibraryElevated(targetPos);
    const inSanshan = this.isInSanshanInterior(targetPos);

    if (inSanshan && this.sanshanTransform) {
      const tl = this.worldToSanshanLocal(targetPos.x, targetPos.y, targetPos.z)!;
      const tFl = THREE.MathUtils.clamp(Math.floor((tl.ly - 0.35) / 3.60), 0, 4);
      const ly = 0.72 + tFl * 3.60;
      const candLocal: [number, number][] = tFl === 0
        ? [
            [0.0, 9.5], [0.0, -9.5],
            [-10.5, 7.05], [10.5, 7.05],
            [-22.0, 7.05], [22.0, 7.05],
            [-22.0, -7.05], [22.0, -7.05],
            [-10.5, -7.05], [10.5, -7.05],
          ]
        : [
            [-16.0, 7.05], [-30.0, 7.05], [16.0, 7.05], [30.0, 7.05],
            [-16.0, -7.05], [-30.0, -7.05], [16.0, -7.05], [30.0, -7.05],
            [0.0, 7.05], [0.0, -7.05],
          ];
      let bestSpot: [number, number, number] | null = null;
      let bestScore = Infinity;
      for (const [lx, lz] of candLocal) {
        const d = Math.hypot(lx - tl.lx, lz - tl.lz);
        if (d < 7 || d > 30) continue;
        const [wx, wy, wz] = this.sanshanLocalToWorld(lx, ly, lz);
        if (this.physics) {
          this.tmpRayOrigin.set(wx, wy + 1.0, wz);
          const dx = targetPos.x - wx;
          const dz = targetPos.z - wz;
          const len = Math.hypot(dx, dz) || 1;
          this.tmpRayDir.set(dx / len, 0, dz / len);
          if (this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, 1.5) !== null) continue;
        }
        const score = Math.abs(d - 14);
        if (score < bestScore) {
          bestScore = score;
          bestSpot = [wx, wy, wz];
        }
      }
      const sp = bestSpot ?? this.sanshanLocalToWorld(candLocal[0][0], ly, candLocal[0][1]);
      chosen.pos.set(sp[0], sp[1], sp[2]);
      chosen.state = 'patrol';
      chosen.chaseStuckTimer = 0;
      chosen.hp = chosen.maxHp;
      this.resetNpcUpright(chosen);
      this.updateNpcHpBar(chosen);
      this.showBubble(chosen, '保卫处已进入三山楼！站住别跑！', 3.0);
      return;
    }

    if (inLib) {
      const is2F = targetPos.y >= 4.5;
      const libSpots: [number, number, number][] = is2F
        ? [
            [0, 6.05, -6],
            [-12, 6.05, -14],
            [12, 6.05, -14],
            [-12, 6.05, -28],
            [12, 6.05, -28],
          ]
        : targetPos.z >= 10
          ? [
              [-12, 2.05, 16.5],
              [12, 2.05, 16.5],
              [-8, 2.05, 10],
              [8, 2.05, 10],
              [1.0, 2.05, 2.5],
            ]
          : [
              [1.0, 2.05, -4.5],
              [-8.0, 2.05, -11.0],
              [8.0, 2.05, -11.0],
              [-12.0, 2.05, -22.0],
              [12.0, 2.05, -22.0],
            ];
      let bestSpot: [number, number, number] | null = null;
      let bestDistScore = Infinity;
      for (const sp of libSpots) {
        const d = Math.hypot(sp[0] - targetPos.x, sp[2] - targetPos.z);
        if (d < 6 || d > 28) continue;
        if (this.physics) {
          this.tmpRayOrigin.set(sp[0], sp[1] + 1.0, sp[2]);
          const dx = targetPos.x - sp[0];
          const dz = targetPos.z - sp[2];
          const len = Math.hypot(dx, dz) || 1;
          this.tmpRayDir.set(dx / len, 0, dz / len);
          const hit = this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, 1.8);
          if (hit !== null) continue;
        }
        const score = Math.abs(d - 13);
        if (score < bestDistScore) {
          bestDistScore = score;
          bestSpot = sp;
        }
      }
      const sp = bestSpot ?? libSpots[0];
      chosen.pos.set(sp[0], sp[1], sp[2]);
      chosen.state = 'patrol';
      chosen.chaseStuckTimer = 0;
      chosen.hp = chosen.maxHp;
      this.resetNpcUpright(chosen);
      this.updateNpcHpBar(chosen);
      this.showBubble(chosen, '保卫处室内支援赶到！站住别跑！', 3.0);
      return;
    }

    const radii = [15, 22, 11, 28];
    const angleCount = 12;
    for (const dist of radii) {
      for (let k = 0; k < angleCount; k++) {
        const ang = (k / angleCount) * Math.PI * 2;
        const sx = targetPos.x + Math.sin(ang) * dist;
        const sz = targetPos.z + Math.cos(ang) * dist;
        if (this.isOutdoorBlocked?.(sx, sz)) continue;
        const sy = this.sampleNpcFloorY(sx, sz, targetPos.y);
        if (!this.isInLibraryPodiumFootprint(sx, sz) && Math.abs(sy - this.sampleSurfaceHeight(sx, sz)) > 0.5) continue;
        if (Math.abs(sy - targetPos.y) > 4.2) continue;
        if (this.physics) {
          this.tmpRayOrigin.set(sx, sy + 1.05, sz);
          this.tmpRayDir.set(Math.sin(ang + Math.PI), 0, Math.cos(ang + Math.PI));
          const hit = this.physics.raycastObstacle(this.tmpRayOrigin, this.tmpRayDir, 2.0);
          if (hit !== null) continue;
        }
        chosen.pos.set(sx, sy, sz);
        chosen.state = 'patrol';
        chosen.chaseStuckTimer = 0;
        chosen.hp = chosen.maxHp;
        this.resetNpcUpright(chosen);
        this.updateNpcHpBar(chosen);
        this.showBubble(chosen, '保卫处支援赶到！站住别跑！', 3.0);
        return;
      }
    }
  }

  public getNearestSecurityDist(pos: THREE.Vector3): number {
    let minD = Infinity;
    for (const n of this.npcs) {
      if (!n.spec.isSecurity) continue;
      // 1~2 星未激活的休眠特警绝不参与距离判定（修复此前隐形特警在广场莫名拦捕/打断消星的问题！）
      if (n.spec.isPolice && this.lastEffWantedLevel < 3) continue;
      if (n.state === 'knocked_down' || n.state === 'getting_up') continue;
      const d = Math.hypot(n.pos.x - pos.x, n.pos.z - pos.z, (n.pos.y - pos.y) * 1.6);
      if (d < minD) minD = d;
    }
    return minD;
  }

  public findNearestGreetable(playerPos: THREE.Vector3): { name: string; dist: number } | null {
    let best: NpcRuntime | null = null;
    let bestD = 3.8;
    for (const npc of this.npcs) {
      if (npc.spec.isPolice && this.lastEffWantedLevel < 3) continue;
      if (npc.state === 'knocked_down' || npc.state === 'getting_up') continue;
      if (Math.abs(npc.pos.y - playerPos.y) > 2.0) continue;
      const d = Math.hypot(npc.pos.x - playerPos.x, npc.pos.z - playerPos.z);
      if (d < bestD) {
        bestD = d;
        best = npc;
      }
    }
    return best ? { name: best.spec.name, dist: bestD } : null;
  }

  public greetNearestNpc(playerPos: THREE.Vector3): string | null {
    let best: NpcRuntime | null = null;
    let bestD = 3.8;
    for (const npc of this.npcs) {
      if (npc.spec.isPolice && this.lastEffWantedLevel < 3) continue;
      if (npc.state === 'knocked_down' || npc.state === 'getting_up') continue;
      if (Math.abs(npc.pos.y - playerPos.y) > 2.0) continue;
      const d = Math.hypot(npc.pos.x - playerPos.x, npc.pos.z - playerPos.z);
      if (d < bestD) {
        bestD = d;
        best = npc;
      }
    }
    if (!best) return null;
    best.state = 'talk';
    best.stateTimer = 3.2;
    best.yaw = Math.atan2(playerPos.x - best.pos.x, playerPos.z - best.pos.z);
    this.switchAnim(best, 'idle');
    const quote = pick(GREET_QUOTES);
    this.showBubble(best, quote, 3.2);
    return `${best.spec.name}：${quote}`;
  }

  /** 步行主角与 NPC 物理碰撞分离（仅轻微踉跄让路，不再因冲刺碰擦误判撞人通缉） */
  public resolvePlayerInteraction(playerPos: THREE.Vector3, playerSpeed: number, _dt: number): void {
    for (const npc of this.npcs) {
      if (npc.state === 'knocked_down' || npc.state === 'getting_up') continue;
      if (Math.abs(npc.pos.y - playerPos.y) > 1.8) continue;
      const dx = npc.pos.x - playerPos.x;
      const dz = npc.pos.z - playerPos.z;
      const dist = Math.hypot(dx, dz);
      const minD = 0.72;
      if (dist > 0.001 && dist < minD) {
        const nx = dx / dist;
        const nz = dz / dist;
        const push = minD - dist;
        // 墙体安全分离：严禁把 NPC 推进墙体/立柱/树木/湖泊穿模！
        const npcPushX = nx * push * 0.55;
        const npcPushZ = nz * push * 0.55;
        if (!this.isNpcMoveBlocked(npc, npcPushX, npcPushZ, 0.14)) {
          playerPos.x -= nx * push * 0.45;
          playerPos.z -= nz * push * 0.45;
          npc.pos.x += npcPushX;
          npc.pos.z += npcPushZ;
          npc.root.position.set(npc.pos.x, npc.pos.y, npc.pos.z);
        } else {
          playerPos.x -= nx * push;
          playerPos.z -= nz * push;
        }

        if (npc.hitCooldown <= 0 && playerSpeed > 1.2 && npc.state === 'patrol') {
          npc.state = 'stumble';
          npc.stateTimer = 0.85;
          npc.hitCooldown = 1.6;
          npc.vel.set(nx * 2.2, 0, nz * 2.2);
          npc.yaw = Math.atan2(-nx, -nz);
          this.showBubble(npc, pick(BUMP_QUOTES), 2.1);
        }
      }
    }
  }

  /** 载具鸣笛惊吓躲避 & 全速域 OBB 防穿模与高速撞击 NPC 倒地反应 */
  public resolveVehicleInteractions(
    vehicles: VehicleSnapshot[],
    hornEvents: HornEvent[],
    focusPos?: THREE.Vector3
  ): void {
    this.latestVehicles = vehicles;
    // 1. 鸣笛惊吓躲避
    for (const horn of hornEvents) {
      for (const npc of this.npcs) {
        if (npc.spec.isPolice && this.lastEffWantedLevel < 3) continue;
        if (npc.spec.isIndoor || npc.spec.isSeated || npc.state === 'knocked_down' || npc.state === 'getting_up') continue;
        const dx = npc.pos.x - horn.x;
        const dz = npc.pos.z - horn.z;
        const dist = Math.hypot(dx, dz);
        if (dist < horn.radius && dist > 0.1) {
          npc.state = 'dodge';
          npc.stateTimer = 1.6;
          npc.vel.set((dx / dist) * 3.8, 0, (dz / dist) * 3.8);
          this.switchAnim(npc, 'walk');
          if (!focusPos || (npc.pos.x - focusPos.x) ** 2 + (npc.pos.z - focusPos.z) ** 2 < 42 * 42) {
            this.showBubble(npc, pick(DODGE_QUOTES), 2.0);
          }
        }
      }
    }

    // 2. 全车辆（含静止/红灯停靠/低速/高速/远程好友载具）2D OBB 碰撞分离与撞击腾空倒地
    for (const v of vehicles) {
      const absSpeed = Math.abs(v.speed);
      const sinY = Math.sin(v.yaw);
      const cosY = Math.cos(v.yaw);
      const halfW = v.halfWidth;
      const halfL = v.halfLength;
      const maxR = Math.max(halfL, halfW) + 9.0;
      const limX = halfW + 0.36;
      const limZ = halfL + 0.36;

      for (const npc of this.npcs) {
        if (npc.spec.isPolice && this.lastEffWantedLevel < 3) continue;
        if (!v.isPlayerDriven && npc.spec.isIndoor) continue;
        if (npc.spec.isSeated && absSpeed <= 1.5) continue;
        if (Math.abs(npc.pos.y - v.y) > 2.4) continue;
        const dx = npc.pos.x - v.x;
        const dz = npc.pos.z - v.z;
        if (Math.abs(dx) > maxR || Math.abs(dz) > maxR) continue;

        const localZ = dx * sinY + dz * cosY;
        const localX = dx * cosY - dz * sinY;

        if (Math.abs(localX) < limX && Math.abs(localZ) < limZ) {
          const penX = limX - Math.abs(localX);
          const penZ = limZ - Math.abs(localZ);
          let outLocalX = localX;
          let outLocalZ = localZ;
          const pushSide = localX >= 0 ? 1 : -1;
          const pushFwd = localZ >= 0 ? 1 : -1;
          if (penX < penZ) outLocalX = pushSide * (limX + 0.05);
          else outLocalZ = pushFwd * (limZ + 0.05);

          npc.pos.x = v.x + outLocalX * cosY + outLocalZ * sinY;
          npc.pos.z = v.z - outLocalX * sinY + outLocalZ * cosY;
          npc.root.position.copy(npc.pos);

          if (!npc.spec.isSeated && npc.hitCooldown <= 0) {
            // 仅当玩家本人主动高速向前撞击 NPC 时才记为玩家撞人罪行（静止/慢挪/侧面碰擦/AI 撞人绝不连坐！）
            const closingDot = v.vx * dx + v.vz * dz;
            const isRealPlayerRam = v.isPlayerDriven && absSpeed > 4.2 && closingDot > 0.4;
            if (isRealPlayerRam) {
              const dmg = Math.round(THREE.MathUtils.clamp(absSpeed * 5.2, 18, 68));
              npc.hp = Math.max(0, npc.hp - dmg);
              this.updateNpcHpBar(npc);
              this.spawnDamagePopup(npc.pos.x, npc.pos.y + npc.spec.heightMeters + 0.35, npc.pos.z, dmg);
              this.spawnHitSparks(npc.pos.x, npc.pos.y + 1.05, npc.pos.z, 12);
              const dist = Math.hypot(dx, dz);
              const pushX = v.vx + (dist > 0.01 ? (dx / dist) * 2.0 : pushSide * 1.0);
              const pushZ = v.vz + (dist > 0.01 ? (dz / dist) * 2.0 : 0.0);
              if (npc.hp <= 0) {
                this.triggerKnockdown(npc, pushX, pushZ, absSpeed, '头好晕…快叫校医…', 7.5, true);
              } else {
                this.triggerKnockdown(npc, pushX, pushZ, absSpeed, undefined, 3.1, true);
              }
              continue;
            }
            if (!v.isPlayerDriven && absSpeed > 3.2) {
              const dist = Math.hypot(dx, dz);
              const pushX = v.vx + (dist > 0.01 ? (dx / dist) * 2.0 : pushSide * 1.0);
              const pushZ = v.vz + (dist > 0.01 ? (dz / dist) * 2.0 : 0.0);
              this.triggerKnockdown(npc, pushX, pushZ, absSpeed, undefined, 3.1, false);
              continue;
            }
            if (v.isPlayerDriven && !isRealPlayerRam) {
              // 玩家车辆低速/静止/倒车轻碰：柔和侧闪，绝不诬陷撞人
              npc.state = 'dodge';
              npc.stateTimer = 0.75;
              npc.vel.set(cosY * pushSide * 2.4, 0, -sinY * pushSide * 2.4);
              this.switchAnim(npc, 'walk');
              continue;
            }
          }

          // 静止/红灯停靠/低速车接触：巡逻 NPC 短时侧向绕行，避免原地死顶车头
          if (npc.state === 'patrol' && !npc.spec.isSeated) {
            npc.state = 'dodge';
            npc.stateTimer = 0.75;
            npc.vel.set(cosY * pushSide * 2.4, 0, -sinY * pushSide * 2.4);
            this.switchAnim(npc, 'walk');
          }
          continue;
        }

        // 高速逼近前方预警侧闪（基于车辆局部 OBB 走廊）
        if (
          absSpeed > 3.5 &&
          !npc.spec.isSeated &&
          npc.state === 'patrol' &&
          npc.hitCooldown <= 0 &&
          localZ > 0.4 &&
          localZ < halfL + 7.5 &&
          Math.abs(localX) < halfW + 2.0
        ) {
          const sideSign = localX >= 0 ? 1 : -1;
          npc.state = 'dodge';
          npc.stateTimer = 1.4;
          npc.vel.set(cosY * sideSign * 3.6, 0, -sinY * sideSign * 3.6);
          this.switchAnim(npc, 'walk');
          if (!focusPos || (npc.pos.x - focusPos.x) ** 2 + (npc.pos.z - focusPos.z) ** 2 < 42 * 42) {
            this.showBubble(npc, pick(DODGE_QUOTES), 1.9);
          }
        }
      }
    }
  }

  /** 每帧路点推进后执行纯 2D OBB 推离，保证 NPC 绝不会重新穿入任何静止/移动车辆内部 */
  public enforceVehicleSeparation(vehicles: VehicleSnapshot[]): void {
    for (const v of vehicles) {
      const sinY = Math.sin(v.yaw);
      const cosY = Math.cos(v.yaw);
      const limX = v.halfWidth + 0.36;
      const limZ = v.halfLength + 0.36;
      const maxR = Math.max(limX, limZ) + 0.5;

      for (const npc of this.npcs) {
        if (npc.spec.isSeated || npc.state === 'knocked_down') continue;
        if (!v.isPlayerDriven && npc.spec.isIndoor) continue;
        if (Math.abs(npc.pos.y - v.y) > 2.4) continue;
        const dx = npc.pos.x - v.x;
        const dz = npc.pos.z - v.z;
        if (Math.abs(dx) > maxR || Math.abs(dz) > maxR) continue;

        const localZ = dx * sinY + dz * cosY;
        const localX = dx * cosY - dz * sinY;
        if (Math.abs(localX) < limX && Math.abs(localZ) < limZ) {
          const penX = limX - Math.abs(localX);
          const penZ = limZ - Math.abs(localZ);
          let outLocalX = localX;
          let outLocalZ = localZ;
          if (penX < penZ) outLocalX = (localX >= 0 ? 1 : -1) * (limX + 0.05);
          else outLocalZ = (localZ >= 0 ? 1 : -1) * (limZ + 0.05);

          const candX = v.x + outLocalX * cosY + outLocalZ * sinY;
          const candZ = v.z - outLocalX * sinY + outLocalZ * cosY;
          const dpx = candX - npc.pos.x;
          const dpz = candZ - npc.pos.z;
          if (!this.isNpcMoveBlocked(npc, dpx, dpz, 0.08)) {
            npc.pos.x = candX;
            npc.pos.z = candZ;
            npc.root.position.set(npc.pos.x, npc.pos.y, npc.pos.z);
          } else {
            // 若主推离轴顶墙，尝试垂直侧向安全滑出，防止载具把 NPC 压进墙内穿模
            const altLocalX = penX < penZ ? localX : (localX >= 0 ? 1 : -1) * (limX + 0.05);
            const altLocalZ = penX < penZ ? (localZ >= 0 ? 1 : -1) * (limZ + 0.05) : localZ;
            const altX = v.x + altLocalX * cosY + altLocalZ * sinY;
            const altZ = v.z - altLocalX * sinY + altLocalZ * cosY;
            if (!this.isNpcMoveBlocked(npc, altX - npc.pos.x, altZ - npc.pos.z, 0.08)) {
              npc.pos.x = altX;
              npc.pos.z = altZ;
              npc.root.position.set(npc.pos.x, npc.pos.y, npc.pos.z);
            }
          }
        }
      }
    }
  }

  private switchAnim(npc: NpcRuntime, next: 'idle' | 'walk') {
    if (npc.activeAnim === next) return;
    const fromAct = npc.activeAnim === 'idle' ? npc.idleAction : npc.walkAction;
    const toAct = next === 'idle' ? npc.idleAction : npc.walkAction;
    if (!toAct) return;
    toAct.reset().setEffectiveWeight(1).play();
    if (fromAct) fromAct.crossFadeTo(toAct, 0.22, true);
    npc.activeAnim = next;
  }

  private spawnKissHearts(origin: THREE.Vector3): void {
    const glyphs = ['💋', '❤️', '💕', '💖'];
    for (let i = 0; i < 4; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 96;
      const ctx = canvas.getContext('2d')!;
      ctx.font = '64px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(glyphs[i % glyphs.length], 48, 50);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(
        origin.x + (Math.random() - 0.5) * 0.55,
        origin.y + 1.55 + Math.random() * 0.25,
        origin.z + (Math.random() - 0.5) * 0.55
      );
      sprite.scale.set(0.42, 0.42, 1);
      this.group.add(sprite);
      this.kissHearts.push({
        sprite,
        mat,
        tex,
        vel: new THREE.Vector3((Math.random() - 0.5) * 0.7, 1.35 + Math.random() * 0.65, (Math.random() - 0.5) * 0.7),
        life: 1.15 + Math.random() * 0.35,
        maxLife: 1.35,
      });
    }
  }

  private getNpcRole(spec: NpcPlacementSpec): 'female' | 'male' | 'professor' | 'security' {
    if (spec.isSecurity) return 'security';
    if (spec.assetId === 'npc-professor') return 'professor';
    if (spec.assetId === 'npc-female-pure' || spec.assetId === 'npc-female-sporty') return 'female';
    return 'male';
  }

  /** 查找附近 2.65m 内可亲吻的校园人物 */
  public findNearestKissable(
    playerPos: THREE.Vector3
  ): { id: string; name: string; role: 'female' | 'male' | 'professor' | 'security'; dist: number } | null {
    let best: { id: string; name: string; role: 'female' | 'male' | 'professor' | 'security'; dist: number } | null = null;
    for (const npc of this.npcs) {
      if (npc.state === 'knocked_down' || npc.state === 'getting_up') continue;
      if (Math.abs(npc.pos.y - playerPos.y) > 1.8) continue;
      const d = Math.hypot(npc.pos.x - playerPos.x, npc.pos.z - playerPos.z);
      if (d <= 2.65 && (!best || d < best.dist)) {
        best = { id: npc.spec.id, name: npc.spec.name, role: this.getNpcRole(npc.spec), dist: d };
      }
    }
    return best;
  }

  /** 执行「亲一口」趣味互动：亲女同学触发保卫处，亲男同学会被暴怒追着打！ */
  public kissNearestNpc(
    playerPos: THREE.Vector3,
    callbacks: {
      onFemaleKissed: (name: string) => void;
      onMaleAngry: (name: string) => void;
      onProfessorKissed: (name: string) => void;
      onSecurityKissed: (name: string) => void;
    }
  ): boolean {
    let target: NpcRuntime | null = null;
    let bestD = 2.65;
    for (const npc of this.npcs) {
      if (npc.spec.isPolice && this.lastEffWantedLevel < 3) continue;
      if (npc.state === 'knocked_down' || npc.state === 'getting_up') continue;
      if (npc.kissCooldown > 0) continue;
      if (Math.abs(npc.pos.y - playerPos.y) > 1.8) continue;
      const d = Math.hypot(npc.pos.x - playerPos.x, npc.pos.z - playerPos.z);
      if (d <= bestD) {
        bestD = d;
        target = npc;
      }
    }
    if (!target) return false;

    target.kissCooldown = 2.5;
    target.yaw = Math.atan2(playerPos.x - target.pos.x, playerPos.z - target.pos.z);
    this.audio?.playKissSound();
    const mid = new THREE.Vector3(
      (playerPos.x + target.pos.x) * 0.5,
      Math.max(playerPos.y, target.pos.y),
      (playerPos.z + target.pos.z) * 0.5
    );
    this.spawnKissHearts(mid);

    const role = this.getNpcRole(target.spec);
    if (role === 'female') {
      // 女同学惊慌逃跑并立即报警召唤保卫处
      target.state = 'flee';
      target.stateTimer = 4.5;
      const awayAng = Math.atan2(target.pos.x - playerPos.x, target.pos.z - playerPos.z);
      target.vel.set(Math.sin(awayAng) * 4.8, 0, Math.cos(awayAng) * 4.8);
      this.switchAnim(target, 'walk');
      if (target.walkAction) target.walkAction.timeScale = 1.95;
      this.showBubble(
        target,
        Math.random() > 0.5 ? '啊！！流氓！保卫处快来抓人啊！！' : '变态！！保安叔叔救命啊！！',
        3.6
      );
      callbacks.onFemaleKissed(target.spec.name);
    } else if (role === 'male') {
      // 男同学暴怒狂追着打（不惊动保卫处）
      target.state = 'angry_chase';
      target.angryTimer = 38.0;
      target.angryLostTimer = 0;
      target.shoutCooldown = 4.2;
      target.attackCooldown = 0.7;
      this.switchAnim(target, 'walk');
      if (target.walkAction) target.walkAction.timeScale = 2.0;
      this.showBubble(
        target,
        Math.random() > 0.5 ? '卧槽？！你小子有病吧！！站住别跑！！' : '离我远点！今天非揍你一顿不可！！',
        3.6
      );
      callbacks.onMaleAngry(target.spec.name);
    } else if (role === 'professor') {
      target.state = 'talk';
      target.stateTimer = 3.2;
      this.switchAnim(target, 'idle');
      this.showBubble(target, '成何体统！这学期平时分全扣光！！', 3.6);
      callbacks.onProfessorKissed(target.spec.name);
    } else {
      target.state = 'patrol';
      this.resetNpcUpright(target);
      target.shoutCooldown = 3.0;
      this.showBubble(target, '好家伙敢调戏保卫处？！立刻拿下！！', 3.6);
      callbacks.onSecurityKissed(target.spec.name);
    }
    return true;
  }

  /** 恶搞高音大喇叭：方圆 25m 内普通师生 NPC 惊跳、转圈、弹搞笑气泡并短暂惊慌散开 */
  public triggerMegaphoneChaos(origin: THREE.Vector3, radius = 25): number {
    const quotes = [
      '📢 全体起舞?!',
      '社牛拿大喇叭啦!!',
      '好响！耳朵震麻了！',
      '哈哈哈这什么整活~',
      '同学冷静点呀！',
      '宿舍楼都要听见啦！',
    ];
    let count = 0;
    for (const npc of this.npcs) {
      if (npc.spec.isSecurity || npc.spec.isPolice) continue;
      if (npc.state === 'knocked_down' || npc.state === 'getting_up') continue;
      const d = Math.hypot(npc.pos.x - origin.x, npc.pos.z - origin.z);
      if (d > radius || Math.abs(npc.pos.y - origin.y) > 6.5) continue;
      count++;
      npc.pauseTimer = 0;
      npc.state = 'flee';
      npc.stateTimer = 4.2 + Math.random() * 1.5;
      const dx = npc.pos.x - origin.x;
      const dz = npc.pos.z - origin.z;
      const len = Math.hypot(dx, dz) || 1;
      npc.vel.set((dx / len) * 2.8, 0, (dz / len) * 2.8);
      npc.yaw = Math.atan2(dx, dz);
      this.showBubble(npc, quotes[Math.floor(Math.random() * quotes.length)], 3.2);
    }
    return count;
  }

  /** 平息全部暴怒追打的男同学（被抓捕重置时调用） */
  public calmAllAngryNpcs(): void {
    for (const npc of this.npcs) {
      if (npc.state === 'angry_chase') {
        npc.state = 'patrol';
        npc.angryTimer = 0;
        npc.angryLostTimer = 0;
        npc.punchTimer = 0;
        this.resetNpcUpright(npc);
        if (npc.walkAction) npc.walkAction.timeScale = 1.0;
      }
    }
  }

  public update(
    dt: number,
    wantedLevel = 0,
    chaseTarget: THREE.Vector3 | null = null,
    onSecurityHitPlayer?: (dmg: number) => void,
    onAngryMaleHitPlayer?: (dmg: number, npcName: string) => void,
    remoteWantedTarget?: { pos: THREE.Vector3; wantedLevel: number } | null,
    onPoliceShootPlayer?: (dmg: number) => void,
    cameraFrustum?: THREE.Frustum
  ): void {
    const safeDt = Math.min(dt, 0.06);
    const effWantedLevel = wantedLevel > 0 ? wantedLevel : (remoteWantedTarget?.wantedLevel ?? 0);
    this.lastEffWantedLevel = effWantedLevel;
    const effSecurityTarget = wantedLevel > 0 ? chaseTarget : (remoteWantedTarget?.pos ?? null);
    if (this.secRedispCooldown > 0) this.secRedispCooldown -= safeDt;
    // 大幅降低保安远距瞬移刷脸频次（92m / 15s），且不再无限满血瞬移特警，让玩家甩开后可真正脱逃！
    if (effWantedLevel > 0 && effSecurityTarget && this.secRedispCooldown <= 0) {
      if (this.getNearestSecurityDist(effSecurityTarget) > 92) {
        this.secRedispCooldown = 15.0;
        this.dispatchSecurityNear(effSecurityTarget);
      }
    }

    // 更新特警曳光弹道粒子
    for (let i = this.bulletTracers.length - 1; i >= 0; i--) {
      const tr = this.bulletTracers[i];
      tr.life -= safeDt;
      if (tr.life <= 0) {
        this.group.remove(tr.mesh);
        tr.mat.dispose();
        this.bulletTracers.splice(i, 1);
      } else {
        tr.mat.opacity = 0.9 * (tr.life / tr.maxLife);
      }
    }

    // 更新亲吻漂浮爱心粒子
    for (let i = this.kissHearts.length - 1; i >= 0; i--) {
      const h = this.kissHearts[i];
      h.life -= safeDt;
      h.sprite.position.addScaledVector(h.vel, safeDt);
      h.mat.opacity = THREE.MathUtils.clamp(h.life / (h.maxLife * 0.45), 0, 1);
      if (h.life <= 0) {
        this.group.remove(h.sprite);
        h.tex.dispose();
        h.mat.dispose();
        this.kissHearts.splice(i, 1);
      }
    }

    // 更新伤害飘字动画并释放资源
    for (let i = this.hitPopups.length - 1; i >= 0; i--) {
      const p = this.hitPopups[i];
      p.life -= safeDt;
      p.sprite.position.y += safeDt * 1.15;
      p.mat.opacity = THREE.MathUtils.clamp(p.life / (p.maxLife * 0.55), 0, 1);
      if (p.life <= 0) {
        this.group.remove(p.sprite);
        p.tex.dispose();
        p.mat.dispose();
        this.hitPopups.splice(i, 1);
      }
    }

    // 更新打击火花粒子
    for (let i = this.hitSparks.length - 1; i >= 0; i--) {
      const s = this.hitSparks[i];
      s.life -= safeDt;
      s.vel.y -= 13.5 * safeDt;
      s.mesh.position.addScaledVector(s.vel, safeDt);
      s.mesh.rotation.x += safeDt * 10;
      s.mesh.rotation.y += safeDt * 12;
      const sc = Math.max(0.01, s.life / s.maxLife);
      s.mesh.scale.setScalar(sc);
      if (s.life <= 0) {
        this.group.remove(s.mesh);
        this.hitSparks.splice(i, 1);
      }
    }

    for (const npc of this.npcs) {
      if (npc.spec.isPolice && effWantedLevel < 3) {
        if (npc.root.visible) npc.root.visible = false;
        continue;
      }
      if (npc.spec.isPolice && !npc.root.visible) npc.root.visible = true;
      if (npc.hitCooldown > 0) npc.hitCooldown -= safeDt;
      if (npc.attackCooldown > 0) npc.attackCooldown -= safeDt;
      if (npc.shoutCooldown > 0) npc.shoutCooldown -= safeDt;
      if (npc.kissCooldown > 0) npc.kissCooldown -= safeDt;
      if (npc.punchTimer > 0) npc.punchTimer = Math.max(0, npc.punchTimer - safeDt);

      // 更新头顶气泡倒计时与淡出
      if (npc.bubble) {
        npc.bubble.timer -= safeDt;
        if (npc.bubble.timer <= 0) {
          npc.root.remove(npc.bubble.sprite);
          npc.bubble.mat.dispose();
          npc.bubble = null;
        } else if (npc.bubble.timer < 0.5) {
          npc.bubble.mat.opacity = Math.max(0, npc.bubble.timer / 0.5);
        }
      }

      // 视距 + 真实视锥双重裁剪：镜头身后或远端 NPC 直接隐藏并冻结骨骼蒙皮，立省 ~70% 骨骼 DrawCall 与 CPU 开销！
      const isUrgentState =
        npc.state === 'knocked_down' ||
        npc.state === 'getting_up' ||
        npc.state === 'witness' ||
        npc.state === 'angry_chase' ||
        Boolean(npc.spec.isSecurity && effWantedLevel > 0);
      let isMidTier = false;
      let inViewFrustum = true;
      if (chaseTarget) {
        const dxView = npc.pos.x - chaseTarget.x;
        const dzView = npc.pos.z - chaseTarget.z;
        const distSq = dxView * dxView + dzView * dzView;
        const isLow = this.qualityLevel === 'low';
        const isMed = this.qualityLevel === 'medium';
        const mobScale = this.isMobile ? 0.72 : 1.0;
        const cullLimitSq = this.ultraLight
          ? ((npc.spec.isIndoor ? 30 : 40) * mobScale) ** 2
          : isLow
            ? ((npc.spec.isIndoor ? 36 : 44) * mobScale) ** 2
            : isMed
              ? ((npc.spec.isIndoor ? 48 : 64) * mobScale) ** 2
              : ((npc.spec.isIndoor ? 58 : 78) * mobScale) ** 2;
        if (!isUrgentState && distSq > cullLimitSq) {
          if (npc.root.visible) npc.root.visible = false;
          continue;
        }
        if (cameraFrustum) {
          this.tmpFrustumSphere.center.set(npc.pos.x, npc.pos.y + 1.0, npc.pos.z);
          this.tmpFrustumSphere.radius = 2.3;
          inViewFrustum = cameraFrustum.intersectsSphere(this.tmpFrustumSphere);
        }
        if (npc.root.visible !== inViewFrustum) npc.root.visible = inViewFrustum;
        if (!inViewFrustum && !isUrgentState) {
          continue;
        }
        isMidTier = distSq > (isLow ? 14 * 14 : 30 * 30);
        // 仅高/极高画质且 18m 内镜前 NPC 投射实时蒙皮阴影，其余使用零开销贴地圆影，彻底消除阴影刷新顿挫！
        const wantShadow = inViewFrustum && !isLow && !isMed && distSq < 18 * 18;
        if (npc.shadowEnabled !== wantShadow) {
          npc.shadowEnabled = wantShadow;
          for (const m of npc.meshes) m.castShadow = wantShadow;
        }
      } else if (!npc.root.visible) {
        npc.root.visible = true;
      }

      if (npc.umbrella) {
        npc.umbrella.visible = this.rainActive && npc.state !== 'knocked_down' && npc.state !== 'getting_up';
      }

      const inPodiumNow = this.isInLibraryPodiumFootprint(npc.pos.x, npc.pos.z);
      const groundY = (npc.spec.isIndoor && inPodiumNow)
        ? (npc.spec.waypoints[0].y ?? 2.05)
        : this.sampleSurfaceHeight(npc.pos.x, npc.pos.z);

      if (npc.state === 'knocked_down') {
        npc.stateTimer -= safeDt;
        npc.airTime += safeDt;

        // 带墙体碰撞检测的抛物线击飞（撞墙反弹减速，绝不穿墙）
        const hitWall = this.moveNpcSafe(npc, npc.vel.x * safeDt, npc.vel.z * safeDt);
        if (hitWall) {
          npc.vel.x *= -0.35;
          npc.vel.z *= -0.35;
        }
        npc.vel.y -= 14.8 * safeDt;
        npc.pos.y += npc.vel.y * safeDt;

        const floorY = (npc.spec.isIndoor && inPodiumNow)
          ? (npc.spec.waypoints[0].y ?? 2.05)
          : this.sampleSurfaceHeight(npc.pos.x, npc.pos.z);

        // 采样倒地处局部坡度（0.45m 差分），让倒地身躯精准贴合斜坡/台阶，杜绝头部或肢体穿入地面
        let slopePitch = 0;
        let slopeRoll = 0;
        if (!(npc.spec.isIndoor && inPodiumNow)) {
          const eps = 0.45;
          const gx = (this.sampleSurfaceHeight(npc.pos.x + eps, npc.pos.z) - this.sampleSurfaceHeight(npc.pos.x - eps, npc.pos.z)) / (2 * eps);
          const gz = (this.sampleSurfaceHeight(npc.pos.x, npc.pos.z + eps) - this.sampleSurfaceHeight(npc.pos.x, npc.pos.z - eps)) / (2 * eps);
          const sinY = Math.sin(npc.yaw);
          const cosY = Math.cos(npc.yaw);
          slopePitch = THREE.MathUtils.clamp(-Math.atan(gx * sinY + gz * cosY), -0.34, 0.34);
          slopeRoll = THREE.MathUtils.clamp(Math.atan(gx * cosY - gz * sinY), -0.34, 0.34);
        }

        const inAir = npc.pos.y > floorY + 0.24;
        if (npc.pos.y <= floorY + 0.16) {
          npc.pos.y = floorY + 0.16;
          if (!npc.bounced && npc.vel.y < -2.2) {
            // 首次落地小反弹，更有物理重量感
            npc.bounced = true;
            npc.vel.y = -npc.vel.y * 0.25;
            npc.vel.x *= 0.58;
            npc.vel.z *= 0.58;
          } else {
            npc.vel.y = 0;
            npc.vel.x *= Math.exp(-8.2 * safeDt);
            npc.vel.z *= Math.exp(-8.2 * safeDt);
          }
        }

        // 多阶段真实骨骼肢体反应（贴坡卧地 + 阻尼自然摊展，告别木板与穿地）
        const sideSign = Math.sin(npc.ragdollSeed) >= 0 ? 1 : -1;
        this.restoreNpcBones(npc);
        if (inAir) {
          const flail = Math.sin(npc.airTime * 15.5 + npc.ragdollSeed);
          npc.pitch = THREE.MathUtils.lerp(npc.pitch, -Math.PI * 0.36 + slopePitch, Math.min(1, safeDt * 10));
          npc.roll = THREE.MathUtils.lerp(npc.roll, sideSign * 0.24 + slopeRoll, Math.min(1, safeDt * 7));
          this.addBoneEuler(npc, 'Spine1', -0.26, flail * 0.18, 0);
          this.addBoneEuler(npc, 'Head', 0.32, -sideSign * 0.20, 0);
          this.addBoneEuler(npc, 'LeftArm', -1.22 + flail * 0.42, 0, -0.82);
          this.addBoneEuler(npc, 'RightArm', -1.22 - flail * 0.42, 0, 0.82);
          this.addBoneEuler(npc, 'LeftForeArm', -0.62, 0, 0);
          this.addBoneEuler(npc, 'RightForeArm', -0.55, 0, 0);
          this.addBoneEuler(npc, 'LeftUpLeg', -0.72 + flail * 0.22, 0, 0.16);
          this.addBoneEuler(npc, 'LeftLeg', 0.92, 0, 0);
          this.addBoneEuler(npc, 'RightUpLeg', -0.35 - flail * 0.22, 0, -0.16);
          this.addBoneEuler(npc, 'RightLeg', 0.50, 0, 0);
        } else {
          const breath = Math.sin(npc.airTime * 2.5 + npc.ragdollSeed) * 0.025;
          npc.pitch = THREE.MathUtils.lerp(npc.pitch, -Math.PI * 0.46 + slopePitch, Math.min(1, safeDt * 13));
          npc.roll = THREE.MathUtils.lerp(npc.roll, sideSign * 0.28 + slopeRoll, Math.min(1, safeDt * 9));
          this.addBoneEuler(npc, 'Spine1', 0.08 + breath, sideSign * 0.14, sideSign * 0.06);
          this.addBoneEuler(npc, 'Head', 0.20, sideSign * 0.46, 0);
          this.addBoneEuler(npc, 'LeftArm', -0.22, 0, -0.98);
          this.addBoneEuler(npc, 'RightArm', -0.16, 0, 0.88);
          this.addBoneEuler(npc, 'LeftForeArm', -0.48, 0, 0);
          this.addBoneEuler(npc, 'RightForeArm', -0.36, 0, 0);
          this.addBoneEuler(npc, 'LeftUpLeg', -0.38, 0, 0.20);
          this.addBoneEuler(npc, 'LeftLeg', 0.74, 0, 0);
          this.addBoneEuler(npc, 'RightUpLeg', -0.10, 0, -0.14);
          this.addBoneEuler(npc, 'RightLeg', 0.24, 0, 0);
        }

        if (npc.stateTimer <= 0) {
          npc.state = 'getting_up';
          npc.stateTimer = 1.38;
        }
        npc.root.position.copy(npc.pos);
        npc.root.rotation.set(npc.pitch, npc.yaw, npc.roll);
        continue; // 暂停 mixer，完全由反应骨骼接管
      } else if (npc.state === 'getting_up') {
        npc.stateTimer -= safeDt;
        const progress = 1.0 - THREE.MathUtils.clamp(npc.stateTimer / 1.38, 0, 1);
        const smooth = (t: number) => t * t * (3 - 2 * t);

        // 末段 32% 预跑 mixer 采样目标骨骼姿态，四元数平滑 slerp 彻底告别起身瞬间 T-pose 跳变！
        const mixerBlend = progress > 0.68 ? smooth((progress - 0.68) / 0.32) : 0;
        let mixerQuats: Map<string, THREE.Quaternion> | null = null;
        if (mixerBlend > 0) {
          npc.mixer.update(safeDt);
          mixerQuats = new Map<string, THREE.Quaternion>();
          for (const [k, b] of npc.bones.entries()) {
            mixerQuats.set(k, b.quaternion.clone());
          }
        }

        this.restoreNpcBones(npc);
        const sideSign = Math.sin(npc.ragdollSeed) >= 0 ? 1 : -1;

        if (progress < 0.34) {
          // 阶段 1：微侧身屈膝收腿、双手贴地准备发力
          const t = smooth(progress / 0.34);
          npc.pitch = THREE.MathUtils.lerp(-Math.PI * 0.46, -Math.PI * 0.28, t);
          npc.roll = THREE.MathUtils.lerp(npc.roll, sideSign * 0.08, Math.min(1, safeDt * 7));
          npc.pos.y = THREE.MathUtils.lerp(npc.pos.y, groundY + 0.08, Math.min(1, safeDt * 6));
          this.lerpBoneEuler(npc, 'Spine1', 0.34, sideSign * 0.08 * (1 - t), 0, t);
          this.lerpBoneEuler(npc, 'Head', 0.34, sideSign * 0.16 * (1 - t), 0, t);
          this.lerpBoneEuler(npc, 'LeftArm', -0.82, 0, -0.38, t);
          this.lerpBoneEuler(npc, 'RightArm', -0.82, 0, 0.38, t);
          this.lerpBoneEuler(npc, 'LeftForeArm', -0.62, 0, 0, t);
          this.lerpBoneEuler(npc, 'RightForeArm', -0.62, 0, 0, t);
          this.lerpBoneEuler(npc, 'LeftUpLeg', -0.96, 0, 0.16, t);
          this.lerpBoneEuler(npc, 'RightUpLeg', -0.78, 0, -0.14, t);
          this.lerpBoneEuler(npc, 'LeftLeg', 1.28, 0, 0, t);
          this.lerpBoneEuler(npc, 'RightLeg', 1.12, 0, 0, t);
        } else if (progress < 0.68) {
          // 阶段 2：双手撑地推起至半跪深蹲支撑
          const t = smooth((progress - 0.34) / 0.34);
          npc.pitch = THREE.MathUtils.lerp(-Math.PI * 0.28, -0.24, t);
          npc.roll = THREE.MathUtils.lerp(npc.roll, 0, Math.min(1, safeDt * 9));
          npc.pos.y = THREE.MathUtils.lerp(npc.pos.y, groundY + 0.02, Math.min(1, safeDt * 8));
          this.lerpBoneEuler(npc, 'Spine1', THREE.MathUtils.lerp(0.34, 0.46, t), 0, 0, 1);
          this.lerpBoneEuler(npc, 'Head', THREE.MathUtils.lerp(0.34, -0.16, t), 0, 0, 1);
          this.lerpBoneEuler(npc, 'LeftArm', THREE.MathUtils.lerp(-0.82, -0.58, t), 0, -0.24, 1);
          this.lerpBoneEuler(npc, 'RightArm', THREE.MathUtils.lerp(-0.82, -0.58, t), 0, 0.24, 1);
          this.lerpBoneEuler(npc, 'LeftUpLeg', THREE.MathUtils.lerp(-0.96, -1.04, t), 0, 0.14, 1);
          this.lerpBoneEuler(npc, 'RightUpLeg', THREE.MathUtils.lerp(-0.78, -0.90, t), 0, -0.14, 1);
          this.lerpBoneEuler(npc, 'LeftLeg', THREE.MathUtils.lerp(1.28, 1.32, t), 0, 0, 1);
          this.lerpBoneEuler(npc, 'RightLeg', THREE.MathUtils.lerp(1.12, 1.18, t), 0, 0, 1);
        } else {
          // 阶段 3：稳健蹬地站直并四元数平滑交接回 AnimationMixer
          const t = smooth((progress - 0.68) / 0.32);
          const ease = 1.0 - t;
          npc.pitch = THREE.MathUtils.lerp(-0.24, 0, t);
          npc.roll = THREE.MathUtils.lerp(npc.roll, 0, Math.min(1, safeDt * 12));
          npc.pos.y = THREE.MathUtils.lerp(npc.pos.y, groundY, Math.min(1, safeDt * 12));
          this.lerpBoneEuler(npc, 'Spine1', 0.46, 0, 0, ease);
          this.lerpBoneEuler(npc, 'Head', -0.16, 0, 0, ease);
          this.lerpBoneEuler(npc, 'LeftArm', -0.58, 0, -0.24, ease);
          this.lerpBoneEuler(npc, 'RightArm', -0.58, 0, 0.24, ease);
          this.lerpBoneEuler(npc, 'LeftUpLeg', -1.04, 0, 0.14, ease);
          this.lerpBoneEuler(npc, 'RightUpLeg', -0.90, 0, -0.14, ease);
          this.lerpBoneEuler(npc, 'LeftLeg', 1.32, 0, 0, ease);
          this.lerpBoneEuler(npc, 'RightLeg', 1.18, 0, 0, ease);

          if (mixerQuats) {
            for (const [k, b] of npc.bones.entries()) {
              const mq = mixerQuats.get(k);
              if (mq) b.quaternion.slerp(mq, mixerBlend);
            }
          }
        }

        if (npc.stateTimer <= 0) {
          npc.pitch = 0;
          npc.roll = 0;
          npc.pos.y = groundY;
          if (npc.hp <= 0) {
            npc.hp = npc.maxHp;
            this.updateNpcHpBar(npc);
          }
          if (!npc.spec.isIndoor) {
            npc.state = 'flee';
            npc.stateTimer = 2.8;
            const fleeAng = npc.yaw + Math.PI + (Math.random() - 0.5) * 0.8;
            npc.vel.set(Math.sin(fleeAng) * 4.2, 0, Math.cos(fleeAng) * 4.2);
            this.switchAnim(npc, 'walk');
            if (npc.walkAction) npc.walkAction.timeScale = 1.85;
          } else {
            npc.state = 'patrol';
          }
        }
        npc.root.position.copy(npc.pos);
        npc.root.rotation.set(npc.pitch, npc.yaw, npc.roll);
        continue;
      } else if (npc.state === 'flee' || npc.state === 'dodge' || npc.state === 'stumble') {
        npc.stateTimer -= safeDt;
        const hitWall = this.moveNpcSafe(npc, npc.vel.x * safeDt, npc.vel.z * safeDt);
        if (hitWall) {
          if (npc.state === 'stumble') {
            npc.vel.x *= -0.45;
            npc.vel.z *= -0.45;
          } else {
            // 逃跑/躲避撞墙时不再原地死停，沿最开阔侧向偏转继续绕路逃离！
            const spd = Math.max(2.6, Math.hypot(npc.vel.x, npc.vel.z));
            const curAng = Math.atan2(npc.vel.x, npc.vel.z);
            let deflected = false;
            for (const o of [0.36, -0.36, 0.66, -0.66, 0.92, -0.92]) {
              const tryAng = curAng + o * Math.PI * npc.avoidSign;
              if (!this.moveNpcSafe(npc, Math.sin(tryAng) * spd * safeDt, Math.cos(tryAng) * spd * safeDt)) {
                npc.vel.set(Math.sin(tryAng) * spd, 0, Math.cos(tryAng) * spd);
                deflected = true;
                break;
              }
            }
            if (!deflected) {
              npc.avoidSign = -npc.avoidSign;
              npc.vel.x *= -0.75;
              npc.vel.z *= -0.75;
            }
          }
        }
        if (npc.state === 'stumble') {
          npc.vel.x *= Math.exp(-4.5 * safeDt);
          npc.vel.z *= Math.exp(-4.5 * safeDt);
          // 踉跄时本能后仰护胸
          this.restoreNpcBones(npc);
          const sAmt = THREE.MathUtils.clamp(npc.stateTimer / 1.1, 0, 1);
          this.lerpBoneEuler(npc, 'Spine1', -0.22, 0, 0, sAmt);
          this.lerpBoneEuler(npc, 'LeftArm', -0.85, 0, -0.35, sAmt);
          this.lerpBoneEuler(npc, 'RightArm', -0.85, 0, 0.35, sAmt);
          this.lerpBoneEuler(npc, 'LeftForeArm', -0.9, 0, 0, sAmt);
          this.lerpBoneEuler(npc, 'RightForeArm', -0.9, 0, 0, sAmt);
          npc.pos.y = THREE.MathUtils.lerp(npc.pos.y, groundY, Math.min(1, safeDt * 12));
          npc.root.position.copy(npc.pos);
          npc.root.rotation.set(0, npc.yaw, 0);
          if (npc.stateTimer <= 0) {
            this.restoreNpcBones(npc);
            npc.vel.set(0, 0, 0);
            npc.state = 'patrol';
          }
          continue;
        }
        const desiredYaw = Math.atan2(npc.vel.x, npc.vel.z);
        const diff = wrapAngle(desiredYaw - npc.yaw);
        npc.yaw += diff * Math.min(1, safeDt * 8);
        npc.pos.y = THREE.MathUtils.lerp(npc.pos.y, groundY, Math.min(1, safeDt * 12));
        if (npc.stateTimer <= 0) {
          npc.vel.set(0, 0, 0);
          if (npc.walkAction) npc.walkAction.timeScale = 1.0;
          npc.state = 'patrol';
        }
      } else if (npc.state === 'witness') {
        // 目击者原地举手机报警，2.4s 内未被打断则通知保卫处增星出警
        npc.stateTimer -= safeDt;
        this.restoreNpcBones(npc);
        this.addBoneEuler(npc, 'RightArm', -1.25, 0.15, 0.35);
        this.addBoneEuler(npc, 'RightForeArm', -1.15, 0, 0);
        npc.pos.y = THREE.MathUtils.lerp(npc.pos.y, groundY, Math.min(1, safeDt * 12));
        npc.root.position.copy(npc.pos);
        npc.root.rotation.set(0, npc.yaw, 0);
        if (npc.stateTimer <= 0) {
          this.restoreNpcBones(npc);
          const nearPlayer = chaseTarget
            ? Math.hypot(npc.pos.x - chaseTarget.x, npc.pos.z - chaseTarget.z) < 55
            : false;
          if (nearPlayer && wantedLevel > 0) {
            this.onWitnessAlert?.(npc.spec.name);
            npc.state = 'flee';
            npc.stateTimer = 3.2;
            const fleeAng = npc.yaw + Math.PI + (Math.random() - 0.5) * 0.6;
            npc.vel.set(Math.sin(fleeAng) * 4.4, 0, Math.cos(fleeAng) * 4.4);
            this.switchAnim(npc, 'walk');
            if (npc.walkAction) npc.walkAction.timeScale = 1.9;
          } else {
            npc.state = 'patrol';
            npc.vel.set(0, 0, 0);
            this.switchAnim(npc, 'walk');
          }
        }
        continue;
      } else if (npc.state === 'talk') {
        npc.stateTimer -= safeDt;
        npc.pos.y = THREE.MathUtils.lerp(npc.pos.y, groundY, Math.min(1, safeDt * 12));
        if (npc.stateTimer <= 0) {
          npc.state = 'patrol';
        }
      } else if (npc.state === 'angry_chase' && chaseTarget) {
        // 被亲一口的男同学暴怒狂追着打（不报警，直到超时或甩开超过 75m 达 6 秒）
        npc.angryTimer -= safeDt;
        const cdx = chaseTarget.x - npc.pos.x;
        const cdz = chaseTarget.z - npc.pos.z;
        const cdist = Math.hypot(cdx, cdz);
        if (cdist > 75) npc.angryLostTimer += safeDt;
        else npc.angryLostTimer = 0;

        if (npc.angryTimer <= 0 || npc.angryLostTimer >= 6.0) {
          npc.state = 'patrol';
          npc.angryTimer = 0;
          npc.angryLostTimer = 0;
          this.restoreNpcBones(npc);
          if (npc.walkAction) npc.walkAction.timeScale = 1.0;
          this.showBubble(npc, '呼…算你小子跑得快！别让我再看见你！', 3.0);
        } else {
          if (cdist < 22 && npc.shoutCooldown <= 0) {
            npc.shoutCooldown = 4.5;
            this.showBubble(
              npc,
              Math.random() > 0.5 ? '别跑！刚才那一口算什么意思！！' : '给我站住！今天必须单挑！！',
              2.6
            );
          }
          let faceAng = Math.atan2(cdx, cdz);
          if (cdist > 1.35) {
            this.switchAnim(npc, 'walk');
            if (npc.walkAction) npc.walkAction.timeScale = 2.0;
            const step = Math.min(cdist - 1.05, 5.6 * safeDt);
            const res = this.stepNpcWithDetour(npc, chaseTarget.x, chaseTarget.z, step, safeDt, false);
            if (res.moved) faceAng = res.moveAngle;
            const targetY = this.sampleNpcFloorY(npc.pos.x, npc.pos.z, npc.pos.y);
            if (targetY > npc.pos.y) {
              npc.pos.y = Math.max(THREE.MathUtils.lerp(npc.pos.y, targetY, Math.min(1, safeDt * 28)), targetY - 0.05);
            } else {
              npc.pos.y = THREE.MathUtils.lerp(npc.pos.y, targetY, Math.min(1, safeDt * 14));
            }
          } else {
            this.switchAnim(npc, 'idle');
          }
          const diff = wrapAngle(faceAng - npc.yaw);
          npc.yaw += diff * Math.min(1, safeDt * 10);

          if (cdist < 1.8 && Math.abs(chaseTarget.y - npc.pos.y) < 2.0 && npc.attackCooldown <= 0) {
            npc.attackCooldown = 1.25;
            npc.punchTimer = 0.35;
            this.audio?.playImpactThud(0.8);
            onAngryMaleHitPlayer?.(10, npc.spec.name);
          }
        }
      } else if (npc.spec.isSecurity && effWantedLevel > 0 && effSecurityTarget) {
        // 保卫处保安室内外无死角全速追捕（按三角面射线实测唯一开放大门 X=1.0 与绕服务台通道寻路！）
        const targetOnLib = this.isOnLibraryElevated(effSecurityTarget);
        const guardOnLib = this.isOnLibraryElevated(npc.pos);
        const stairX = npc.pos.x < 0 ? -9.2 : 9.6;
        let navX = effSecurityTarget.x;
        let navZ = effSecurityTarget.z;
        if (targetOnLib && !guardOnLib) {
          if (npc.pos.z < 31.2 && Math.abs(npc.pos.x) < 62.5) {
            navX = npc.pos.x < 0 ? -64.0 : 64.0;
            navZ = 33.5;
          } else if (npc.pos.z >= 30.8 && Math.abs(npc.pos.x - stairX) > 3.5) {
            navX = stairX;
            navZ = 31.2;
          } else if (npc.pos.z > 16.5) {
            navX = stairX;
            navZ = 16.5;
          }
        } else if (targetOnLib && guardOnLib) {
          const targetInsideDoor = effSecurityTarget.z < -1.5 || effSecurityTarget.y >= 4.5;
          if (targetInsideDoor && npc.pos.z > -1.0) {
            // 唯一真实开放大门 X∈[-1.5, +3.5], Z=-1.68（其余全为实心玻璃幕墙！）
            if (npc.pos.z > 2.2 && (npc.pos.x < -1.0 || npc.pos.x > 3.0)) {
              navX = 1.0;
              navZ = 2.5;
            } else {
              navX = 1.0;
              navZ = -10.5;
            }
          } else if (
            effSecurityTarget.y >= 4.5 &&
            npc.pos.y < 4.5
          ) {
            // 已进大厅 -> 绕过圆弧服务台 -> 上 1F→2F 中央楼梯
            if (npc.pos.z > -18.5 && Math.abs(npc.pos.x) < 7.5) {
              navX = effSecurityTarget.x < 0 ? -9.5 : 9.5;
              navZ = -18.5;
            } else if (npc.pos.z > -24.5 || Math.abs(npc.pos.x - 0.5) > 5.0) {
              navX = 0.5;
              navZ = -24.5;
            } else {
              navX = 0.5;
              navZ = -33.2;
            }
          } else if (effSecurityTarget.y < 4.5 && npc.pos.y >= 4.5) {
            if (npc.pos.z > -32.2 || Math.abs(npc.pos.x - 0.5) > 5.0) {
              navX = 0.5;
              navZ = -33.0;
            } else {
              navX = 0.5;
              navZ = -23.5;
            }
          } else if (
            effSecurityTarget.z < -14.0 &&
            npc.pos.z > -18.5 &&
            Math.abs(npc.pos.x) < 7.5
          ) {
            // 绕开一楼中央服务台（Z∈[-17.5,-14.5], X∈[-4,+5]）
            navX = effSecurityTarget.x < 0 ? -9.5 : 9.5;
            navZ = -18.5;
          } else if (effSecurityTarget.z > 2.5 && npc.pos.z < -1.0) {
            // 从大厅退回门外门廊：必须经唯一大门 X=1.0
            if (npc.pos.z < -18.5 && Math.abs(npc.pos.x) < 7.5) {
              navX = npc.pos.x < 0 ? -9.5 : 9.5;
              navZ = -11.5;
            } else if (npc.pos.z < -9.5 && (npc.pos.x < -1.0 || npc.pos.x > 3.0)) {
              navX = 1.0;
              navZ = -10.5;
            } else {
              navX = 1.0;
              navZ = 2.5;
            }
          }
        } else if (guardOnLib && !targetOnLib) {
          if (npc.pos.y >= 4.5) {
            if (npc.pos.z > -32.2 || Math.abs(npc.pos.x - 0.5) > 5.0) {
              navX = 0.5;
              navZ = -33.0;
            } else {
              navX = 0.5;
              navZ = -23.5;
            }
          } else if (npc.pos.z < -18.5 && Math.abs(npc.pos.x) < 7.5) {
            navX = npc.pos.x < 0 ? -9.5 : 9.5;
            navZ = -11.5;
          } else if (npc.pos.z < -1.0) {
            if (npc.pos.x < -1.0 || npc.pos.x > 3.0) {
              navX = 1.0;
              navZ = -10.5;
            } else {
              navX = 1.0;
              navZ = 2.5;
            }
          } else if (npc.pos.z < 16.5) {
            navX = stairX;
            navZ = 16.5;
          } else {
            navX = stairX;
            navZ = 32.0;
          }
        }

        // 三山楼 1F–5F 多楼层 + 东西直梯 + 教室门洞精确追捕导航
        const targetInSanshan = this.isInSanshanInterior(effSecurityTarget);
        const guardInSanshan = this.isInSanshanInterior(npc.pos);
        if ((targetInSanshan || guardInSanshan) && this.sanshanTransform) {
          const tL = this.worldToSanshanLocal(effSecurityTarget.x, effSecurityTarget.y, effSecurityTarget.z)!;
          const gL = this.worldToSanshanLocal(npc.pos.x, npc.pos.y, npc.pos.z)!;
          const setLocalNav = (lx: number, lz: number) => {
            const [wx, , wz] = this.sanshanLocalToWorld(lx, 0, lz);
            navX = wx;
            navZ = wz;
          };
          const gFl = THREE.MathUtils.clamp(Math.floor((gL.ly - 0.35) / 3.60), 0, 4);
          const tFl = THREE.MathUtils.clamp(Math.floor((tL.ly - 0.35) / 3.60), 0, 4);

          if (targetInSanshan && !guardInSanshan) {
            // 楼外 -> 绕开东西外墙，从南/北正门进入大厅
            if (Math.abs(gL.lx) > 7.5 && Math.abs(gL.lz) < 15.5) {
              setLocalNav(0, gL.lz >= 0 ? 22.0 : -17.5);
            } else if (gL.lz > 13.5) {
              if (Math.abs(gL.lx) > 4.2) setLocalNav(0, 20.0);
              else setLocalNav(0, 6.0);
            } else if (gL.lz < -12.5) {
              if (Math.abs(gL.lx) > 4.2) setLocalNav(0, -16.5);
              else setLocalNav(0, -6.0);
            } else {
              setLocalNav(0, gL.lz >= 0 ? 22.0 : -17.5);
            }
          } else if (guardInSanshan && !targetInSanshan) {
            // 楼内 -> 先下到 1F，再从南/北大门追出
            const gInRoom = Math.abs(gL.lz) > 8.35 && Math.abs(gL.lx) > 13.5;
            if (gInRoom) {
              setLocalNav(this.getSanshanDoorX(gL.lx), Math.sign(gL.lz) * 7.05);
            } else if (gFl > 0) {
              const isWest = gL.lx < 0;
              const landX = this.getSanshanLandingX(gFl, isWest);
              if (Math.abs(gL.lz) > 2.2) {
                if (Math.abs(gL.lx - landX) > 2.0) setLocalNav(landX, Math.sign(gL.lz) * 7.05);
                else setLocalNav(landX, 0);
              } else {
                setLocalNav(this.getSanshanLandingX(0, isWest), 0);
              }
            } else if (Math.abs(gL.lx) > 6.0) {
              setLocalNav(0, Math.sign(gL.lz || 1) * 7.05);
            } else {
              setLocalNav(0, tL.lz >= 0 ? 22.0 : -17.5);
            }
          } else {
            // 双方都在三山楼内
            const gInRoom = Math.abs(gL.lz) > 8.35 && Math.abs(gL.lx) > 13.5;
            const tInRoom = Math.abs(tL.lz) > 8.35 && Math.abs(tL.lx) > 13.5;
            if (gFl !== tFl) {
              // 跨楼层：选目标所在翼直梯上下
              const isWest = tL.lx < 0;
              if (gInRoom) {
                setLocalNav(this.getSanshanDoorX(gL.lx), Math.sign(gL.lz) * 7.05);
              } else if (gL.lx * (isWest ? -1 : 1) < 10.5 && Math.abs(gL.lz) < 2.2 && gFl === 0) {
                setLocalNav(this.getSanshanLandingX(0, isWest), 0);
              } else {
                const landX = this.getSanshanLandingX(gFl, isWest);
                if (Math.abs(gL.lz) > 2.2) {
                  if (Math.abs(gL.lx - landX) > 2.0) setLocalNav(landX, Math.sign(gL.lz) * 7.05);
                  else setLocalNav(landX, 0);
                } else {
                  setLocalNav(this.getSanshanLandingX(tFl, isWest), 0);
                }
              }
            } else {
              // 同楼层
              const sameRoom =
                gInRoom &&
                tInRoom &&
                Math.sign(gL.lz) === Math.sign(tL.lz) &&
                this.getSanshanClassroomIdx(gL.lx) === this.getSanshanClassroomIdx(tL.lx);
              if (!sameRoom) {
                if (gInRoom) {
                  setLocalNav(this.getSanshanDoorX(gL.lx), Math.sign(gL.lz) * 7.05);
                } else if (
                  gFl >= 1 &&
                  Math.abs(gL.lx) > 11.5 &&
                  Math.abs(tL.lx) > 11.5 &&
                  Math.sign(gL.lz) !== Math.sign(tL.lz) &&
                  Math.sign(gL.lx) === Math.sign(tL.lx)
                ) {
                  // 2F–5F 翼楼南北两侧对望：经当前楼层连桥或中央厅横穿，避免撞空天井栏杆
                  const isWest = gL.lx < 0;
                  const bridgeX = this.getSanshanLandingX(gFl, isWest);
                  if (Math.abs(gL.lx - bridgeX) > 2.0 && Math.abs(gL.lz) > 2.2) {
                    setLocalNav(bridgeX, Math.sign(gL.lz) * 7.05);
                  } else {
                    setLocalNav(bridgeX, Math.sign(tL.lz || 1) * 7.05);
                  }
                } else if (tInRoom) {
                  const doorX = this.getSanshanDoorX(tL.lx);
                  const side = Math.sign(tL.lz);
                  if (Math.abs(gL.lz - side * 7.05) > 2.2 || Math.abs(gL.lx - doorX) > 1.2) {
                    setLocalNav(doorX, side * 7.05);
                  } else {
                    setLocalNav(doorX, side * 9.8);
                  }
                }
              }
            }
          }
        }

        const directDist = Math.hypot(effSecurityTarget.x - npc.pos.x, effSecurityTarget.z - npc.pos.z);
        const cdx = navX - npc.pos.x;
        const cdz = navZ - npc.pos.z;
        const cdist = Math.hypot(cdx, cdz) || 0.001;
        if (directDist < 22 && npc.shoutCooldown <= 0) {
          npc.shoutCooldown = 4.6;
          const shoutLine = npc.spec.isPolice
            ? '特警警告！立刻停下，否则开火！'
            : effWantedLevel === 1
              ? '同学停下！跟保卫处回去写检讨！'
              : '抗拒执勤？保卫处采取强制措施！';
          this.showBubble(npc, shoutLine, 2.6);
        }
        // 削弱保卫处与特警追击移速（玩家冲刺 8.4 m/s 可从容拉开身位进掩体或脱逃）
        const chaseSpd = npc.spec.isPolice ? 5.9 : 4.9 + effWantedLevel * 0.40;
        const holdForGun =
          npc.spec.isPolice &&
          effWantedLevel >= 3 &&
          directDist >= 6.5 &&
          directDist <= 21.0 &&
          Math.abs(effSecurityTarget.y - npc.pos.y) < 3.6;

        let chaseFaceAng = Math.atan2(cdx, cdz);
        if (!holdForGun && (directDist > 1.35 || Math.abs(effSecurityTarget.y - npc.pos.y) > 2.0)) {
          this.switchAnim(npc, 'walk');
          if (npc.walkAction) npc.walkAction.timeScale = 1.65;
          const prevNavDist = cdist;
          const step = Math.min(Math.max(0.2, cdist), chaseSpd * safeDt);
          const res = this.stepNpcWithDetour(npc, navX, navZ, step, safeDt, false);
          if (res.moved) {
            chaseFaceAng = res.moveAngle;
            const newNavDist = Math.hypot(navX - npc.pos.x, navZ - npc.pos.z);
            if (prevNavDist - newNavDist > step * 0.30) {
              npc.chaseStuckTimer = Math.max(0, npc.chaseStuckTimer - safeDt * 1.4);
            } else {
              npc.chaseStuckTimer += safeDt * 0.45;
            }
          } else {
            npc.chaseStuckTimer += safeDt;
          }
          const targetY = this.sampleNpcFloorY(npc.pos.x, npc.pos.z, npc.pos.y);
          if (targetY > npc.pos.y) {
            npc.pos.y = Math.max(THREE.MathUtils.lerp(npc.pos.y, targetY, Math.min(1, safeDt * 28)), targetY - 0.05);
          } else {
            npc.pos.y = THREE.MathUtils.lerp(npc.pos.y, targetY, Math.min(1, safeDt * 14));
          }

          // 跨楼层卡住或被外墙死锁时，适度触发同层就近支援（拉长冷却至 8.5s 防高频贴脸）
          const floorMismatch = Math.abs(effSecurityTarget.y - npc.pos.y) > 2.6 && directDist < 26;
          const stuckLimit = (targetOnLib && !guardOnLib) || (targetInSanshan && !guardInSanshan) ? 2.4 : 3.0;
          if ((npc.chaseStuckTimer >= stuckLimit || (floorMismatch && npc.chaseStuckTimer >= 1.8)) && this.secRedispCooldown <= 0) {
            this.secRedispCooldown = 8.5;
            npc.chaseStuckTimer = 0;
            this.dispatchSecurityNear(effSecurityTarget, true);
          }
        } else {
          this.switchAnim(npc, 'idle');
          npc.chaseStuckTimer = 0;
        }
        const diff = wrapAngle(chaseFaceAng - npc.yaw);
        npc.yaw += diff * Math.min(1, safeDt * 10);

        // 1星：纯抓捕不殴打；2星：保卫处警棍拦击（8伤 / 1.75s）；3星：特警中距离点射（10伤 / 1.55~2.05s，带距离衰减命中率，蛇皮走位可闪避！）
        if (npc.spec.isPolice && effWantedLevel >= 3 && directDist <= 22.0 && Math.abs(effSecurityTarget.y - npc.pos.y) < 4.5) {
          if (npc.attackCooldown <= 0) {
            const muzzle = new THREE.Vector3(npc.pos.x, npc.pos.y + 1.35, npc.pos.z);
            const aim = new THREE.Vector3(effSecurityTarget.x, effSecurityTarget.y + 1.15, effSecurityTarget.z);
            const toTarget = new THREE.Vector3().subVectors(aim, muzzle);
            const shotDist = toTarget.length();
            if (shotDist > 0.5) {
              toTarget.divideScalar(shotDist);
              const wallHit = this.physics ? this.physics.raycastObstacle(muzzle, toTarget, shotDist - 0.55) : null;
              const smokeBlocked = this.smokeBlocker ? this.smokeBlocker(muzzle, aim) : false;
              if (smokeBlocked) {
                npc.attackCooldown = 0.95;
                if (npc.shoutCooldown <= 0) {
                  npc.shoutCooldown = 3.2;
                  this.showBubble(npc, '烟雾遮挡视线！暂停开火！', 2.4);
                }
              } else if (wallHit === null) {
                npc.attackCooldown = 1.55 + Math.random() * 0.50;
                npc.punchTimer = 0.22;
                const hitChance = THREE.MathUtils.clamp(0.72 - shotDist * 0.015, 0.36, 0.68);
                const didHit = Math.random() < hitChance;
                const spread = didHit ? 0.32 : 1.45;
                const impact = aim.clone().add(
                  new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread * 0.6, (Math.random() - 0.5) * spread)
                );
                this.spawnBulletTracer(muzzle, impact);
                this.audio?.playGunshot(Math.max(0.25, 1 - shotDist / 60));
                if (wantedLevel >= 3 && didHit) {
                  onPoliceShootPlayer?.(10);
                }
              }
            }
          }
        } else if (effWantedLevel >= 2 && directDist < 1.95 && Math.abs(effSecurityTarget.y - npc.pos.y) < 2.0 && npc.attackCooldown <= 0) {
          npc.attackCooldown = 1.75;
          npc.punchTimer = 0.35;
          if (wantedLevel >= 2) {
            onSecurityHitPlayer?.(8);
          }
        }
      } else {
        // 正常巡逻漫步
        if (npc.spec.isSecurity && npc.walkAction) npc.walkAction.timeScale = 1.0;
        const { spec } = npc;
        const wp0 = spec.waypoints[0];
        if ((spec.isIndoor || wp0.y !== undefined) && !inPodiumNow && npc.state === 'patrol') {
          const outDist = Math.hypot(npc.pos.x - wp0.x, npc.pos.z - wp0.z);
          const farFromPlayer = !chaseTarget || Math.hypot(npc.pos.x - chaseTarget.x, npc.pos.z - chaseTarget.z) > 32;
          if (outDist > 12 && farFromPlayer) {
            npc.pos.set(wp0.x, wp0.y ?? 2.05, wp0.z);
          }
        }
        if (spec.waypoints.length > 1 && spec.speed > 0.05) {
          if (npc.pauseTimer > 0) {
            npc.pauseTimer -= safeDt;
            this.switchAnim(npc, 'idle');
          } else {
            const target = spec.waypoints[npc.targetIdx];
            const dx = target.x - npc.pos.x;
            const dz = target.z - npc.pos.z;
            const dist = Math.hypot(dx, dz);

            if (dist < 0.45) {
              npc.targetIdx = (npc.targetIdx + 1) % spec.waypoints.length;
              npc.pauseTimer = spec.pauseSec;
              npc.detourTimer = 0;
              npc.patrolStuckSec = 0;
              this.switchAnim(npc, 'idle');
            } else {
              this.switchAnim(npc, 'walk');
              const step = Math.min(dist, spec.speed * safeDt);
              // 正常巡逻也接入智能避障与绕路系统：遇圣诞树/树木/车辆/长椅/围墙平滑绕行，绝不穿模或卡死！
              const res = this.stepNpcWithDetour(npc, target.x, target.z, step, safeDt, true);
              const targetInPodium = this.isInLibraryPodiumFootprint(npc.pos.x, npc.pos.z);
              const targetY =
                targetInPodium && target.y !== undefined
                  ? target.y
                  : this.sampleNpcFloorY(npc.pos.x, npc.pos.z, npc.pos.y);
              npc.pos.y = THREE.MathUtils.lerp(npc.pos.y, targetY, Math.min(1, safeDt * 12));

              const desiredYaw = res.moved ? res.moveAngle : Math.atan2(dx, dz);
              const diff = wrapAngle(desiredYaw - npc.yaw);
              npc.yaw += diff * Math.min(1, safeDt * 7);
            }
          }
        }
      }

      // 强安全不变量：任何非倒地/起身状态的 NPC（含保卫处与特警）强制直立，彻底杜绝「躺着走路」！
      if (npc.pitch !== 0 || npc.roll !== 0) {
        npc.pitch = 0;
        npc.roll = 0;
        this.restoreNpcBones(npc);
      }
      npc.root.position.copy(npc.pos);
      npc.root.rotation.set(0, npc.yaw, 0);
      if (!inViewFrustum) {
        // 镜头身后的追捕保安/紧急 NPC 仅跑位移逻辑，跳过昂贵的 67 骨动画解算
        continue;
      }
      if (isMidTier) {
        npc.animAccum += safeDt;
        const minAnimDt = this.qualityLevel === 'low' ? 0.10 : 0.055;
        if (npc.animAccum >= minAnimDt) {
          npc.mixer.update(npc.animAccum);
          npc.animAccum = 0;
        }
      } else {
        if (npc.animAccum > 0) {
          npc.mixer.update(safeDt + npc.animAccum);
          npc.animAccum = 0;
        } else {
          npc.mixer.update(safeDt);
        }
      }
      // 暴怒男同学挥拳出击动作叠加
      if (npc.punchTimer > 0) {
        const pt = Math.sin((1 - npc.punchTimer / 0.35) * Math.PI);
        this.addBoneEuler(npc, 'RightArm', -1.35 * pt, 0.2 * pt, 0);
        this.addBoneEuler(npc, 'RightForeArm', -0.45 * pt, 0, 0);
      }
    }

    // 活跃可见 NPC 两两物理分离（防错身重叠互穿，且绝不互推穿墙！）
    const nLen = this.npcs.length;
    for (let i = 0; i < nLen; i++) {
      const a = this.npcs[i];
      if (!a.root.visible || a.state === 'knocked_down' || a.state === 'getting_up') continue;
      for (let j = i + 1; j < nLen; j++) {
        const b = this.npcs[j];
        if (!b.root.visible || b.state === 'knocked_down' || b.state === 'getting_up') continue;
        if (Math.abs(a.pos.y - b.pos.y) > 1.55) continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        if (Math.abs(dx) > 0.78 || Math.abs(dz) > 0.78) continue;
        const d = Math.hypot(dx, dz);
        const minSep = 0.74;
        if (d > 0.001 && d < minSep) {
          const push = (minSep - d) * 0.5;
          const nx = dx / d;
          const nz = dz / d;
          const aStatic = a.spec.speed <= 0.05 || Boolean(a.spec.isSeated);
          const bStatic = b.spec.speed <= 0.05 || Boolean(b.spec.isSeated);
          const aShare = aStatic ? 0 : bStatic ? 1.0 : 0.5;
          const bShare = bStatic ? 0 : aStatic ? 1.0 : 0.5;
          if (aShare > 0) {
            const ax = -nx * push * (aShare * 2);
            const az = -nz * push * (aShare * 2);
            if (!this.isNpcMoveBlocked(a, ax, az, 0.10)) {
              a.pos.x += ax;
              a.pos.z += az;
              a.root.position.set(a.pos.x, a.pos.y, a.pos.z);
            }
          }
          if (bShare > 0) {
            const bx = nx * push * (bShare * 2);
            const bz = nz * push * (bShare * 2);
            if (!this.isNpcMoveBlocked(b, bx, bz, 0.10)) {
              b.pos.x += bx;
              b.pos.z += bz;
              b.root.position.set(b.pos.x, b.pos.y, b.pos.z);
            }
          }
        }
      }
    }
  }

  private npcPosBuf: THREE.Vector3[] = [];

  /** 返回当前非就座且非倒地的师生位置列表，供 AI 车辆提前礼让避险（复用缓冲避免每帧 GC） */
  public getNpcPositions(): THREE.Vector3[] {
    this.npcPosBuf.length = 0;
    for (const n of this.npcs) {
      if (!n.spec.isSeated && n.state !== 'knocked_down') {
        this.npcPosBuf.push(n.pos);
      }
    }
    return this.npcPosBuf;
  }

  /** 返回现场保卫处保安实时平面坐标，供小地图雷达显示 */
  public setRainMode(raining: boolean): void {
    this.rainActive = raining;
    for (const n of this.npcs) {
      if (!n.umbrella) continue;
      n.umbrella.visible = raining && n.state !== 'knocked_down' && n.state !== 'getting_up';
    }
  }

  private rainActive = false;

  public getSecurityPositions(): [number, number][] {
    const out: [number, number][] = [];
    for (const n of this.npcs) {
      if (!n.spec.isSecurity) continue;
      if (n.state === 'knocked_down' || n.state === 'getting_up') continue;
      out.push([n.pos.x, n.pos.z]);
    }
    return out;
  }
}
