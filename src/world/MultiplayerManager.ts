import * as THREE from 'three';
import {
  createSharedGltfLoader,
  enhanceCharacterMaterials,
  enhanceVehiclePbrMaterial,
  withAssetVer,
  wrapAngle,
} from './VisualPolish';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { ALL_AVATAR_PRESETS, PLAYABLE_AVATARS, resolvePlayableAvatarId } from '../player/StudentCharacter';
import type { VehicleKind, VehicleSnapshot } from './CampusVehicleManager';
import { buildWeaponMesh, WEAPON_DEFS, type WeaponKind } from './CampusWeaponSystem';

export interface AdminAssetPatch {
  cash?: number;
  score?: number;
  ownedWeapons?: string[];
  ownedVehicles?: string[];
  hasGlider?: boolean;
  hasSantaPack?: boolean;
  badgesCount?: number;
}

export interface PlayerTelemetryPayload {
  uid: string;
  profile: {
    cash: number;
    score: number;
    topSpeedKmh: number;
    deliveriesDone: number;
    taxiDone: number;
    ownedWeapons: string[];
    ownedVehicles: string[];
    hasGlider: boolean;
    hasSantaPack: boolean;
    badgesCount: number;
    badgesMask?: number;
    activeTitle: string;
    storyChaptersDone: number;
    wantedLevel: number;
  };
  client: {
    device: 'mobile' | 'desktop';
    os: string;
    browser: string;
    screen: string;
    quality: string;
    fps: number;
    area: string;
    ver: string;
    gpu?: string;
    swGpu?: boolean;
  };
}

export interface RemoteNpcHitEvent {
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

export interface RemotePlayerSnapshot {
  id: string;
  name: string;
  avatarId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  pose: string;
  grounded: boolean;
  vehKind: string | null;
  rideDriverId?: string | null;
  seatSlot?: number;
  wantedLevel?: number;
  weaponKind?: string | null;
  bounty?: number;
}

export interface RidingStateInfo {
  driverId: string;
  driverName: string;
  vehKind: string;
  vehPos: THREE.Vector3;
  seatPos: THREE.Vector3;
  exitPos: THREE.Vector3;
  yaw: number;
  speed: number;
  cameraPreset: 'bike' | 'car' | 'bus' | 'tank';
  isEnclosed: boolean;
}

const REMOTE_TRACKED_BONES = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot',
  'RightUpLeg', 'RightLeg', 'RightFoot',
] as const;

function extractRemoteBones(model: THREE.Object3D): {
  bones: Map<string, THREE.Object3D>;
  restQuat: Map<string, THREE.Quaternion>;
  restPos: Map<string, THREE.Vector3>;
} {
  const bones = new Map<string, THREE.Object3D>();
  const restQuat = new Map<string, THREE.Quaternion>();
  const restPos = new Map<string, THREE.Vector3>();
  model.traverse((obj) => {
    if (!(obj as THREE.Bone).isBone && !obj.name) return;
    for (const key of REMOTE_TRACKED_BONES) {
      if (obj.name === key || obj.name.endsWith(`_${key}`) || obj.name.endsWith(`:${key}`)) {
        if (!bones.has(key)) {
          bones.set(key, obj);
          restQuat.set(key, obj.quaternion.clone());
          restPos.set(key, obj.position.clone());
        }
        break;
      }
    }
  });
  return { bones, restQuat, restPos };
}

interface RemotePlayerRuntime {
  id: string;
  name: string;
  avatarId: string;
  desiredAvatarId: string;
  vehKind: string | null;
  renderedVehKind: string | null;
  vehRoot: THREE.Group | null;
  rideDriverId: string | null;
  seatSlot: number;
  root: THREE.Group;
  shadowDisc: THREE.Mesh;
  model: THREE.Object3D;
  bones: Map<string, THREE.Object3D>;
  restQuat: Map<string, THREE.Quaternion>;
  restPos: Map<string, THREE.Vector3>;
  pedalPhase: number;
  inIkPose: boolean;
  mixer: THREE.AnimationMixer;
  idleAction: THREE.AnimationAction | null;
  walkAction: THREE.AnimationAction | null;
  activeAnim: 'idle' | 'walk' | 'run';
  animAccum: number;
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  velX: number;
  velZ: number;
  netAge: number;
  snapshots: { t: number; x: number; y: number; z: number; yaw: number; speed: number }[];
  currentYaw: number;
  targetYaw: number;
  speed: number;
  visualSpeed: number;
  inRangeVisible: boolean;
  pose: string;
  tagSprite: THREE.Sprite;
  tagTex: THREE.CanvasTexture;
  tagMat: THREE.SpriteMaterial;
  bubble: { sprite: THREE.Sprite; tex: THREE.CanvasTexture; mat: THREE.SpriteMaterial; timer: number } | null;
  heightMeters: number;
  wantedLevel: number;
  bounty: number;
  weaponKind: string | null;
  renderedWeaponKind: string | null;
  weaponMesh: THREE.Group | null;
  modelScale: number;
  hurtTimer: number;
  attackTimer: number;
  ramCooldown: number;
  flinchDir: THREE.Vector3;
}

interface AvatarTemplate {
  scene: THREE.Object3D;
  minY: number;
  scaleBase: number;
  heightMeters: number;
}

const VEH_CAPACITY: Record<string, number> = {
  bus: 6,
  suv: 3,
  sedan: 3,
  tank: 2,
  scooter: 1,
  bike: 1,
};

const VEH_LABELS: Record<string, string> = {
  bus: '校园校巴',
  suv: 'SUV',
  sedan: '轿车',
  tank: '重装坦克',
  scooter: '小电驴',
  bike: '单车',
  sleigh: '驯鹿雪橇车',
};

const VEH_MODEL_URLS: Record<string, string> = {
  bus: '/spatial-assets/vehicles/campus-shuttle-bus/model.glb',
  sedan: '/spatial-assets/vehicles/campus-sedan/model.glb',
  suv: '/spatial-assets/vehicles/campus-suv/model.glb',
  bike: '/spatial-assets/vehicles/campus-bicycle/model.glb',
  tank: '/spatial-assets/vehicles/campus-tank/model.glb',
  sleigh: '/spatial-assets/vehicles/campus-reindeer-sleigh/model.glb',
};

function makeMiniScooter(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.42 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.36, 1.38), bodyMat);
  body.position.set(0, 0.44, -0.08);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.68), darkMat);
  seat.position.set(0, 0.68, -0.2);
  const stem = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.56, 0.14), bodyMat);
  stem.position.set(0, 0.66, 0.56);
  stem.rotation.x = -0.18;
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.62, 6).rotateZ(Math.PI / 2), darkMat);
  bar.position.set(0, 0.94, 0.48);
  const wGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.12, 10).rotateZ(Math.PI / 2);
  const wf = new THREE.Mesh(wGeo, darkMat);
  wf.position.set(0, 0.22, 0.58);
  const wr = new THREE.Mesh(wGeo, darkMat);
  wr.position.set(0, 0.22, -0.58);
  g.add(body, seat, stem, bar, wf, wr);
  return g;
}

function isEnclosedVeh(kind: string | null): boolean {
  return kind === 'bus' || kind === 'suv' || kind === 'sedan' || kind === 'tank';
}

function getSeatLocalOffset(vehKind: string | null, slot: number): THREE.Vector3 {
  if (vehKind === 'bike') return new THREE.Vector3(0, 0, -0.60);
  if (vehKind === 'scooter') return new THREE.Vector3(0, 0, -0.58);
  if (vehKind === 'sleigh') return new THREE.Vector3(slot % 2 === 0 ? 0.34 : -0.34, 0.72, -0.90);
  if (vehKind === 'bus') {
    const col = slot % 2 === 0 ? -0.55 : 0.55;
    const row = 1.6 - Math.floor(slot / 2) * 1.4;
    return new THREE.Vector3(col, 0.35, row);
  }
  // sedan / suv: 副驾、右后、左后
  const table: [number, number, number][] = [
    [-0.45, 0.12, 0.15],
    [-0.45, 0.12, -0.78],
    [0.45, 0.12, -0.78],
  ];
  const [ox, oy, oz] = table[slot % table.length];
  return new THREE.Vector3(ox, oy, oz);
}

function makeNameTagSprite(name: string, vehKind: string | null, riding: boolean, wantedLevel = 0, bounty = 0): {
  sprite: THREE.Sprite;
  tex: THREE.CanvasTexture;
  mat: THREE.SpriteMaterial;
} {
  const vehIcon = riding
    ? ' 🪑'
    : vehKind === 'bike'
      ? ' 🚲'
      : vehKind === 'scooter'
        ? ' 🛵'
        : vehKind === 'bus'
          ? ' 🚌'
          : vehKind === 'tank'
            ? ' 🛡️'
            : vehKind === 'sleigh'
              ? ' 🦌'
              : vehKind
              ? ' 🚗'
              : '';
  const wantedPrefix = wantedLevel > 0 ? `🚨 ${'★'.repeat(Math.min(3, wantedLevel))} ` : '● ';
  const bountySuffix = bounty > 0 ? ` 💰¥${bounty}` : '';
  const text = `${wantedPrefix}${name}${vehIcon}${bountySuffix}`;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.font = 'bold 34px "PingFang SC", "Microsoft YaHei", sans-serif';
  const w = Math.min(496, Math.max(180, ctx.measureText(text).width + 54));
  const h = 58;
  const x = (512 - w) / 2;
  const y = 19;

  ctx.fillStyle = wantedLevel > 0 ? 'rgba(69, 10, 10, 0.88)' : 'rgba(15, 23, 42, 0.80)';
  ctx.strokeStyle = bounty > 0 ? 'rgba(251, 191, 36, 0.98)' : wantedLevel > 0 ? 'rgba(239, 68, 68, 0.96)' : 'rgba(34, 211, 238, 0.90)';
  ctx.lineWidth = bounty > 0 ? 5 : 4;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 29);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = bounty > 0 ? '#fde68a' : wantedLevel > 0 ? '#fecaca' : '#22d3ee';
  ctx.fillText(text, 256, 49);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.35, 0.44, 1);
  return { sprite, tex, mat };
}

function makeChatBubbleSprite(text: string): {
  sprite: THREE.Sprite;
  tex: THREE.CanvasTexture;
  mat: THREE.SpriteMaterial;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 112;
  const ctx = canvas.getContext('2d')!;
  ctx.font = 'bold 30px "PingFang SC", "Microsoft YaHei", sans-serif';
  const clipped = text.length > 18 ? `${text.slice(0, 18)}…` : text;
  const w = Math.min(488, Math.max(150, ctx.measureText(clipped).width + 52));
  const h = 64;
  const x = (512 - w) / 2;
  const y = 14;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.strokeStyle = 'rgba(14, 165, 233, 0.85)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 22);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#0f172a';
  ctx.fillText(clipped, 256, y + h / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.55, 0.56, 1);
  return { sprite, tex, mat };
}

function makeDamagePopupSprite(dmg: number): {
  sprite: THREE.Sprite;
  tex: THREE.CanvasTexture;
  mat: THREE.SpriteMaterial;
} {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 80;
  const ctx = c.getContext('2d')!;
  ctx.font = '900 48px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#7f1d1d';
  ctx.strokeText(`-${dmg}`, 80, 42);
  ctx.fillStyle = '#fde047';
  ctx.fillText(`-${dmg}`, 80, 42);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.95, 0.48, 1);
  return { sprite, tex, mat };
}

export class MultiplayerManager {
  public readonly group = new THREE.Group();
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private localId: string | null = null;
  private localName = '校园同学';
  private localAvatarId = 'campus-student';
  private authToken = '';
  private pendingTelemetry: PlayerTelemetryPayload | null = null;
  private kickedByAdmin = false;
  private connected = false;
  private sendAccum = 0;
  private idleHeartbeatAccum = 0;
  private lastSentX = NaN;
  private lastSentY = NaN;
  private lastSentZ = NaN;
  private lastSentYaw = NaN;
  private lastSentPose = '';
  private lastSentVeh: string | null = null;
  private lastSentAvatar = '';
  private lastSentWanted = 0;
  private lastSentWeapon: string | null = null;
  private animClipsReady = false;
  private loadingAnimClips = false;
  private avatarLoading = new Set<string>();
  private ujsCrestTex: THREE.Texture | null = null;
  private shadowDiscGeo = new THREE.CircleGeometry(0.36, 12).rotateX(-Math.PI / 2);
  private shadowDiscMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  private tmpSeatVec = new THREE.Vector3();
  private tmpVehPos = new THREE.Vector3();
  private tmpExitPos = new THREE.Vector3();
  private tmpPredTarget = new THREE.Vector3();
  private tmpFrustumSphere = new THREE.Sphere();
  // 零 GC 双骨骼 IK 复用临时变量
  private ikA = new THREE.Vector3();
  private ikB = new THREE.Vector3();
  private ikC = new THREE.Vector3();
  private ikDir = new THREE.Vector3();
  private ikCurDir = new THREE.Vector3();
  private ikNewDir = new THREE.Vector3();
  private ikPole = new THREE.Vector3();
  private ikBend = new THREE.Vector3();
  private ikMid = new THREE.Vector3();
  private ikTarget = new THREE.Vector3();
  private ikTarget2 = new THREE.Vector3();
  private ikPoleW = new THREE.Vector3();
  private ikQWorld = new THREE.Quaternion();
  private ikQParent = new THREE.Quaternion();
  private ikQDelta = new THREE.Quaternion();
  private ikQExtra = new THREE.Quaternion();
  private ikEuler = new THREE.Euler();
  private ikMatInv = new THREE.Matrix4();

  private ridingDriverId: string | null = null;
  private ridingSeatSlot = 0;

  private templates = new Map<string, AvatarTemplate>();
  private vehTemplates = new Map<string, { scene: THREE.Object3D; minY: number }>();
  private vehLoading = new Set<string>();
  private gltfLoader = createSharedGltfLoader();

  private idleClip: THREE.AnimationClip | null = null;
  private walkClip: THREE.AnimationClip | null = null;
  private remotes = new Map<string, RemotePlayerRuntime>();
  private pendingPlayers = new Map<string, RemotePlayerSnapshot>();

  private kissHearts: {
    sprite: THREE.Sprite;
    tex: THREE.CanvasTexture;
    mat: THREE.SpriteMaterial;
    vel: THREE.Vector3;
    life: number;
    maxLife: number;
  }[] = [];
  private hitPopups: {
    sprite: THREE.Sprite;
    tex: THREE.CanvasTexture;
    mat: THREE.SpriteMaterial;
    life: number;
    maxLife: number;
  }[] = [];
  private hitSparks: {
    mesh: THREE.Mesh;
    vel: THREE.Vector3;
    life: number;
    maxLife: number;
  }[] = [];
  private sparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
  private sparkMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });

  public onOnlineChange?: (count: number) => void;
  public onChatMessage?: (msg: { name: string; text: string; system?: boolean }) => void;
  public onRemoteKiss?: (fromName: string, targetName: string, isMeTarget: boolean) => void;
  public onLocalHitByPlayer?: (
    fromId: string,
    fromName: string,
    damage: number,
    weaponLabel: string,
    dirX: number,
    dirZ: number
  ) => void;
  public onBountyReward?: (amount: number, scoreGain: number, victimName: string) => void;
  public onBountyClaimed?: (
    killerName: string,
    victimName: string,
    amount: number,
    droppedWeapon?: { kind: string; label: string; x: number; y: number; z: number } | null
  ) => void;
  public onLocalBoardChange?: (boarding: boolean, driverName: string, vehKind: string | null) => void;
  public onServerError?: (message: string) => void;
  public onServerVersion?: (latestVer: string) => void;
  public onAdminAssetSync?: (payload: { rev: number; patch: AdminAssetPatch; note?: string }) => void;
  public onRemoteNpcHit?: (evt: RemoteNpcHitEvent) => void;
  public onRemoteWantedRaised?: (name: string, wantedLevel: number, pos: THREE.Vector3) => void;
  public onRemoteHorn?: (fromName: string, vehKind: string, x: number, y: number, z: number) => void;
  public onRemoteBusted?: (
    name: string,
    stars: number,
    droppedWeapon?: { kind: string; label: string; x: number; y: number; z: number } | null
  ) => void;
  public onGlobalRedAlert?: (name: string, reason: string, isMe: boolean) => void;
  public onRemotePoliceKilled?: (
    name: string,
    droppedWeapon?: { kind: string; label: string; x: number; y: number; z: number } | null
  ) => void;
  public onRemoteEscaped?: (name: string, stars: number) => void;
  public onRemoteMission?: (text: string) => void;
  public onRemoteWaterShot?: (
    fromName: string,
    origin: THREE.Vector3,
    target: THREE.Vector3,
    isSniper: boolean
  ) => void;
  public onRemoteRocketShot?: (
    fromName: string,
    origin: THREE.Vector3,
    target: THREE.Vector3
  ) => void;

  constructor() {
    this.group.name = 'MultiplayerPlayers';
  }

  private getWsUrl(): string {
    const envWs = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WS_URL?.trim();
    if (envWs) return envWs;
    const loc = window.location;
    if (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1') {
      return `ws://127.0.0.1:18081/ws`;
    }
    const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${loc.host}/ws`;
  }

  private async ensureAnimClipsLoaded(): Promise<void> {
    if (this.animClipsReady || this.loadingAnimClips) return;
    this.loadingAnimClips = true;
    try {
      const [idleGltf, walkGltf] = await Promise.all([
        this.gltfLoader.loadAsync(withAssetVer('/spatial-assets/characters/campus-student/animations/idle.glb')),
        this.gltfLoader.loadAsync(withAssetVer('/spatial-assets/characters/campus-student/animations/walk.glb')),
      ]);
      const clean = (clip: THREE.AnimationClip | undefined) => {
        if (!clip) return null;
        const c = clip.clone();
        for (const t of c.tracks) {
          if (t.name.endsWith('Hips.position')) {
            const v = t.values;
            const bx = v[0];
            const bz = v[2];
            for (let i = 0; i < v.length; i += 3) {
              v[i] = bx;
              v[i + 2] = bz;
            }
          }
        }
        return c;
      };
      this.idleClip = clean(idleGltf.animations[0]);
      this.walkClip = clean(walkGltf.animations[0]);
      this.animClipsReady = true;
      this.flushPendingPlayers();
    } catch {
      // ignore anim clip load failure gracefully
    } finally {
      this.loadingAnimClips = false;
    }
  }

  private ensureAvatarTemplate(avatarId: string): void {
    const meta = ALL_AVATAR_PRESETS.find((a) => a.id === avatarId) ?? PLAYABLE_AVATARS[0];
    const targetId = meta.id;
    if (this.templates.has(targetId) || this.avatarLoading.has(targetId)) return;
    this.avatarLoading.add(targetId);
    this.gltfLoader
      .loadAsync(withAssetVer(meta.modelUrl))
      .then((gltf) => {
        const scene = gltf.scene;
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
        this.templates.set(targetId, {
          scene,
          minY: safeMinY,
          scaleBase: 1.0 / safeHeight,
          heightMeters: meta.heightMeters,
        });
        this.flushPendingPlayers();
        for (const r of this.remotes.values()) {
          if (r.avatarId !== targetId && r.desiredAvatarId === targetId) {
            this.replaceRemoteAvatar(r, targetId);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        this.avatarLoading.delete(targetId);
      });
  }

  private flushPendingPlayers(): void {
    if (!this.animClipsReady || this.pendingPlayers.size === 0) return;
    for (const [id, snap] of Array.from(this.pendingPlayers.entries())) {
      const metaId = resolvePlayableAvatarId(snap.avatarId, true);
      if (this.templates.has(metaId)) {
        this.pendingPlayers.delete(id);
        this.upsertRemote(snap);
      }
    }
  }

  private getUjsCrestTexture(): THREE.Texture {
    if (!this.ujsCrestTex) {
      this.ujsCrestTex = new THREE.TextureLoader().load('/assets/textures/ujs_emblem.png');
      this.ujsCrestTex.colorSpace = THREE.SRGBColorSpace;
    }
    return this.ujsCrestTex;
  }

  /** 按需懒加载远程好友驾驶的载具模型（复用浏览器强缓存，零额外启动流量） */
  private ensureVehicleTemplate(kind: string): void {
    if (kind === 'scooter' || this.vehTemplates.has(kind) || this.vehLoading.has(kind)) return;
    const url = VEH_MODEL_URLS[kind];
    if (!url) return;
    this.vehLoading.add(kind);
    this.gltfLoader
      .loadAsync(withAssetVer(url))
      .then((gltf) => {
        const s = gltf.scene;
        s.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(s);
        let tireMinY = Infinity;
        const tmpB = new THREE.Box3();
        s.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            const m = o as THREE.Mesh;
            m.castShadow = false;
            m.receiveShadow = false;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            const label = `${m.name || ''} ${m.parent?.name || ''} ${mats.map((x) => x?.name || '').join(' ')}`;
            if (/tire|wheel/i.test(label)) {
              tmpB.setFromObject(m);
              if (Number.isFinite(tmpB.min.y)) tireMinY = Math.min(tireMinY, tmpB.min.y);
            }
            const next = mats.map((raw) => {
              if (!(raw instanceof THREE.MeshStandardMaterial)) return raw;
              const nm = raw.name || '';
              if (kind === 'bus') {
                if (nm === 'Mat_Bus_White') {
                  const c = raw.clone(); c.color.setHex(0xeff3f7); enhanceVehiclePbrMaterial(c, nm); return c;
                }
                if (nm === 'Mat_Bus_Green') {
                  const c = raw.clone(); c.color.setHex(0x1d68d4); enhanceVehiclePbrMaterial(c, nm); return c;
                }
                if (nm === 'Mat_Bus_Blue') {
                  const c = raw.clone(); c.color.setHex(0x0f4996); enhanceVehiclePbrMaterial(c, nm); return c;
                }
              }
              enhanceVehiclePbrMaterial(raw, nm);
              return raw;
            });
            m.material = Array.isArray(m.material) ? next : next[0];
          }
        });
        if (kind === 'bus') {
          const crestTex = this.getUjsCrestTexture();
          const crestMat = new THREE.MeshStandardMaterial({
            map: crestTex, transparent: true, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -2,
          });
          const crestGeo = new THREE.PlaneGeometry(0.56, 0.56);
          const f = new THREE.Mesh(crestGeo, crestMat);
          f.position.set(0, 1.08, 3.985);
          const b = new THREE.Mesh(crestGeo, crestMat);
          b.position.set(0, 1.08, -3.985);
          b.rotation.y = Math.PI;
          s.add(f, b);
        }
        this.vehTemplates.set(kind, { scene: s, minY: tireMinY < Infinity ? tireMinY : box.min.y });
        for (const r of this.remotes.values()) {
          if (r.vehKind === kind && r.renderedVehKind !== kind) {
            this.syncRemoteVehicleVisual(r);
          }
        }
      })
      .catch(() => {})
      .finally(() => this.vehLoading.delete(kind));
  }

  private syncRemoteWeaponVisual(r: RemotePlayerRuntime): void {
    const enclosed = isEnclosedVeh(r.vehKind);
    const desired = enclosed ? null : r.weaponKind;
    if (r.renderedWeaponKind === desired) {
      if (r.weaponMesh) r.weaponMesh.visible = !enclosed;
      return;
    }
    if (r.weaponMesh) {
      r.weaponMesh.parent?.remove(r.weaponMesh);
      r.weaponMesh = null;
    }
    r.renderedWeaponKind = null;
    if (!desired || !(desired in WEAPON_DEFS)) return;
    const handBone = r.bones.get('RightHand');
    if (!handBone) return;
    const mesh = buildWeaponMesh(desired as WeaponKind);
    mesh.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        m.castShadow = false;
        m.receiveShadow = false;
      }
    });
    const invS = 1 / Math.max(0.001, r.modelScale);
    mesh.scale.setScalar(invS);
    if (desired === 'riot_shield') {
      mesh.position.set(0.02 * invS, 0.06 * invS, 0.045 * invS);
      mesh.rotation.set(0.08, -Math.PI * 0.44, -Math.PI * 0.06);
    } else if (desired === 'rocket_launcher') {
      mesh.position.set(0.028 * invS, 0.072 * invS, -0.022 * invS);
      mesh.rotation.set(0.02, 0.05, -Math.PI * 0.46);
    } else if (desired === 'textbook') {
      mesh.position.set(0.025 * invS, 0.078 * invS, 0.02 * invS);
      mesh.rotation.set(0.18, 0.35, -Math.PI * 0.48);
    } else {
      mesh.position.set(0.015 * invS, 0.085 * invS, 0.012 * invS);
      mesh.rotation.set(0.06, 0.03, -Math.PI * 0.45);
    }
    handBone.add(mesh);
    r.weaponMesh = mesh;
    r.renderedWeaponKind = desired;
  }

  private syncRemoteVehicleVisual(r: RemotePlayerRuntime): void {
    if (r.renderedVehKind === r.vehKind) return;
    if (r.vehRoot) {
      r.root.remove(r.vehRoot);
      r.vehRoot = null;
    }
    r.renderedVehKind = null;
    if (!r.vehKind) {
      r.model.visible = !r.rideDriverId;
      r.tagSprite.position.set(0, r.heightMeters + 0.44, 0);
      this.syncRemoteWeaponVisual(r);
      return;
    }
    if (r.vehKind === 'scooter') {
      const s = makeMiniScooter();
      r.root.add(s);
      r.vehRoot = s;
      r.renderedVehKind = 'scooter';
      r.model.visible = true;
      r.tagSprite.position.set(0, r.heightMeters + 0.55, 0);
      this.syncRemoteWeaponVisual(r);
      return;
    }
    const tpl = this.vehTemplates.get(r.vehKind);
    if (!tpl) {
      this.ensureVehicleTemplate(r.vehKind);
      return;
    }
    const g = new THREE.Group();
    const cloned = tpl.scene.clone(true);
    cloned.position.y = -tpl.minY + (r.vehKind === 'bike' ? -0.005 : -0.012);
    g.add(cloned);
    r.root.add(g);
    r.vehRoot = g;
    r.renderedVehKind = r.vehKind;
    const enclosed = isEnclosedVeh(r.vehKind);
    r.model.visible = !enclosed;
    r.tagSprite.position.set(0, r.vehKind === 'bus' ? 3.55 : enclosed ? 2.15 : r.heightMeters + 0.55, 0);
    this.syncRemoteWeaponVisual(r);
  }

  public connect(nickname: string, avatarId: string): void {
    this.localName = nickname.trim() || `校园同学#${Math.floor(1000 + Math.random() * 9000)}`;
    this.localAvatarId = avatarId;
    this.kickedByAdmin = false;

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      if (this.ws.readyState === WebSocket.OPEN) {
        ws_join: {
          this.ws.send(JSON.stringify({
            type: 'join',
            name: this.localName,
            avatarId: this.localAvatarId,
            uid: this.pendingTelemetry?.uid || undefined,
            authToken: this.authToken || undefined,
          }));
          if (this.pendingTelemetry) {
            this.ws.send(JSON.stringify({ type: 'telemetry', ...this.pendingTelemetry }));
          }
          break ws_join;
        }
      }
      return;
    }

    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    try {
      const ws = new WebSocket(this.getWsUrl());
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.connected = true;
        ws.send(JSON.stringify({
          type: 'join',
          name: this.localName,
          avatarId: this.localAvatarId,
          uid: this.pendingTelemetry?.uid || undefined,
          authToken: this.authToken || undefined,
        }));
        if (this.pendingTelemetry) {
          ws.send(JSON.stringify({ type: 'telemetry', ...this.pendingTelemetry }));
        }
      });

      ws.addEventListener('message', (ev) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        const type = msg.type;
        if (type === 'welcome') {
          this.localId = String(msg.id || '');
          if (typeof msg.name === 'string' && msg.name) this.localName = msg.name;
          this.clearAllRemotes();
          const list = Array.isArray(msg.players) ? (msg.players as RemotePlayerSnapshot[]) : [];
          for (const p of list) this.upsertRemote(p);
          this.emitOnlineCount();
          this.onChatMessage?.({ name: '系统', text: `已接入校园联机大厅（${this.localName}）`, system: true });
          if (typeof msg.latestVer === 'string' && msg.latestVer) {
            this.onServerVersion?.(msg.latestVer);
          }
        } else if (type === 'player_join' && msg.player) {
          const p = msg.player as RemotePlayerSnapshot;
          this.upsertRemote(p);
          this.emitOnlineCount();
          this.onChatMessage?.({ name: '系统', text: `${p.name} 进入了校园`, system: true });
        } else if (type === 'player_state') {
          this.upsertRemote(msg as unknown as RemotePlayerSnapshot);
        } else if (type === 'world_tick' && Array.isArray(msg.players)) {
          for (const p of msg.players as RemotePlayerSnapshot[]) {
            this.upsertRemote(p);
          }
        } else if (type === 'player_leave') {
          const id = String(msg.id || '');
          if (this.ridingDriverId === id) {
            const drvName = this.remotes.get(id)?.name || '好友';
            this.ridingDriverId = null;
            this.ridingSeatSlot = 0;
            this.onLocalBoardChange?.(false, drvName, null);
          }
          const rp = this.remotes.get(id);
          const leaveName = rp?.name || this.pendingPlayers.get(id)?.name;
          this.removeRemote(id);
          this.emitOnlineCount();
          if (leaveName) this.onChatMessage?.({ name: '系统', text: `${leaveName} 离开了校园`, system: true });
        } else if (type === 'chat') {
          const id = String(msg.id || '');
          const name = String(msg.name || '同学');
          const text = String(msg.text || '');
          this.onChatMessage?.({ name, text });
          if (id && this.remotes.has(id)) {
            this.showRemoteBubble(this.remotes.get(id)!, text);
          }
        } else if (type === 'kiss') {
          const fromId = String(msg.fromId || '');
          const targetId = String(msg.targetId || '');
          const fromName = String(msg.fromName || '某同学');
          const targetName = String(msg.targetName || '某同学');
          const fromR = this.remotes.get(fromId);
          const targetR = this.remotes.get(targetId);
          if (fromR) this.spawnKissHearts(fromR.currentPos);
          if (targetR) this.spawnKissHearts(targetR.currentPos);
          this.onRemoteKiss?.(fromName, targetName, targetId === this.localId);
        } else if (type === 'player_hit') {
          const fromId = String(msg.fromId || '');
          const targetId = String(msg.targetId || '');
          const fromName = String(msg.fromName || '好友');
          const damage = Number(msg.damage) || 18;
          const weaponLabel = String(msg.weaponLabel || '拳头');
          const dirX = Number(msg.dirX) || 0;
          const dirZ = Number(msg.dirZ) || 1;
          if (targetId === this.localId) {
            this.onLocalHitByPlayer?.(fromId, fromName, damage, weaponLabel, dirX, dirZ);
          } else {
            const tr = this.remotes.get(targetId);
            if (tr) {
              tr.hurtTimer = 0.42;
              tr.flinchDir.set(dirX, 0, dirZ);
              this.spawnHitEffects(tr.currentPos, tr.heightMeters, damage);
            }
          }
        } else if (type === 'bounty_reward') {
          this.onBountyReward?.(
            Number(msg.amount) || 100,
            Number(msg.scoreGain) || 200,
            String(msg.victimName || '通缉犯')
          );
        } else if (type === 'bounty_claimed') {
          const victimId = String(msg.victimId || '');
          const vr = this.remotes.get(victimId);
          if (vr) {
            vr.bounty = 0;
            vr.wantedLevel = 0;
            this.refreshNameTag(vr);
          }
          const dropped =
            typeof msg.droppedWeapon === 'string' && msg.droppedWeapon
              ? {
                  kind: msg.droppedWeapon,
                  label: String(msg.weaponLabel || msg.droppedWeapon),
                  x: Number(msg.x) || 0,
                  y: Number(msg.y) || 0,
                  z: Number(msg.z) || 0,
                }
              : null;
          this.onBountyClaimed?.(
            String(msg.killerName || '某同学'),
            String(msg.victimName || '通缉犯'),
            Number(msg.amount) || 100,
            dropped
          );
        } else if (type === 'player_attack') {
          const fromId = String(msg.fromId || '');
          const ar = this.remotes.get(fromId);
          if (ar) ar.attackTimer = 0.36;
        } else if (type === 'player_water_shot') {
          const fromName = String(msg.fromName || '好友');
          const ox = Number(msg.ox) || 0;
          const oy = Number(msg.oy) || 0;
          const oz = Number(msg.oz) || 0;
          const tx = Number(msg.tx) || 0;
          const ty = Number(msg.ty) || 0;
          const tz = Number(msg.tz) || 0;
          this.onRemoteWaterShot?.(
            fromName,
            new THREE.Vector3(ox, oy, oz),
            new THREE.Vector3(tx, ty, tz),
            Boolean(msg.isSniper)
          );
        } else if (type === 'player_rocket_shot') {
          const fromName = String(msg.fromName || '好友');
          const ox = Number(msg.ox) || 0;
          const oy = Number(msg.oy) || 0;
          const oz = Number(msg.oz) || 0;
          const tx = Number(msg.tx) || 0;
          const ty = Number(msg.ty) || 0;
          const tz = Number(msg.tz) || 0;
          this.onRemoteRocketShot?.(
            fromName,
            new THREE.Vector3(ox, oy, oz),
            new THREE.Vector3(tx, ty, tz)
          );
        } else if (type === 'npc_hit') {
          this.onRemoteNpcHit?.({
            npcId: String(msg.npcId || ''),
            x: Number(msg.x) || 0,
            y: Number(msg.y) || 0,
            z: Number(msg.z) || 0,
            pushX: Number(msg.pushX) || 1,
            pushZ: Number(msg.pushZ) || 0,
            speed: Number(msg.speed) || 4,
            damage: Number(msg.damage) || 0,
            knockdown: Boolean(msg.knockdown),
            quote: typeof msg.quote === 'string' ? msg.quote : '',
          });
        } else if (type === 'player_horn') {
          const fromId = String(msg.fromId || '');
          const fromName = String(msg.fromName || '好友');
          const vehKind = String(msg.vehKind || 'sedan');
          const hx = Number(msg.x) || 0;
          const hy = Number(msg.y) || 0;
          const hz = Number(msg.z) || 0;
          const hr = this.remotes.get(fromId);
          if (hr) {
            const label =
              vehKind === 'bike'
                ? '🔔 叮铃铃~'
                : vehKind === 'scooter'
                  ? '📣 嘀嘀~'
                  : vehKind === 'bus'
                    ? '🎺 呜——！'
                    : vehKind === 'tank'
                      ? '💥 轰隆！'
                      : '📣 嘀嘀！';
            this.showRemoteBubble(hr, label, 1.6);
          }
          this.onRemoteHorn?.(fromName, vehKind, hx, hy, hz);
        } else if (type === 'player_busted') {
          const id = String(msg.id || '');
          if (id !== this.localId) {
            const dropped =
              typeof msg.droppedWeapon === 'string' && msg.droppedWeapon
                ? {
                    kind: msg.droppedWeapon,
                    label: String(msg.weaponLabel || msg.droppedWeapon),
                    x: Number(msg.x) || 0,
                    y: Number(msg.y) || 0,
                    z: Number(msg.z) || 0,
                  }
                : null;
            this.onRemoteBusted?.(String(msg.name || '某同学'), Number(msg.stars) || 1, dropped);
          }
        } else if (type === 'global_red_alert') {
          const id = String(msg.id || '');
          this.onGlobalRedAlert?.(
            String(msg.name || '某同学'),
            String(msg.reason || '重大恶性事件'),
            id === this.localId
          );
        } else if (type === 'player_killed_by_police') {
          const id = String(msg.id || '');
          if (id !== this.localId) {
            const dropped =
              typeof msg.droppedWeapon === 'string' && msg.droppedWeapon
                ? {
                    kind: msg.droppedWeapon,
                    label: String(msg.weaponLabel || msg.droppedWeapon),
                    x: Number(msg.x) || 0,
                    y: Number(msg.y) || 0,
                    z: Number(msg.z) || 0,
                  }
                : null;
            this.onRemotePoliceKilled?.(String(msg.name || '某同学'), dropped);
          }
        } else if (type === 'player_escaped') {
          const id = String(msg.id || '');
          if (id !== this.localId) {
            this.onRemoteEscaped?.(String(msg.name || '某同学'), Number(msg.stars) || 1);
          }
        } else if (type === 'player_mission') {
          const id = String(msg.id || '');
          if (id !== this.localId && msg.text) {
            this.onRemoteMission?.(String(msg.text));
          }
        } else if (type === 'player_board') {
          const pid = String(msg.passengerId || '');
          const did = String(msg.driverId || '');
          const dname = String(msg.driverName || '好友');
          const vkind = typeof msg.vehKind === 'string' ? msg.vehKind : null;
          const slot = Number(msg.seatSlot) || 0;
          if (pid === this.localId) {
            this.ridingDriverId = did;
            this.ridingSeatSlot = slot;
            const drv = this.remotes.get(did);
            if (drv && vkind && !drv.vehKind) drv.vehKind = vkind;
            this.onLocalBoardChange?.(true, dname, vkind);
          } else {
            const pr = this.remotes.get(pid);
            if (pr) {
              pr.rideDriverId = did;
              pr.seatSlot = slot;
              this.refreshNameTag(pr);
            } else {
              const pending = this.pendingPlayers.get(pid);
              if (pending) {
                pending.rideDriverId = did;
                pending.seatSlot = slot;
              }
            }
          }
        } else if (type === 'player_alight') {
          const pid = String(msg.passengerId || '');
          const did = String(msg.driverId || '');
          if (pid === this.localId && this.ridingDriverId) {
            const dname = this.remotes.get(did)?.name || '好友';
            this.ridingDriverId = null;
            this.ridingSeatSlot = 0;
            this.onLocalBoardChange?.(false, dname, null);
          } else {
            const pr = this.remotes.get(pid);
            if (pr) {
              pr.rideDriverId = null;
              pr.seatSlot = 0;
              pr.model.visible = !isEnclosedVeh(pr.vehKind);
              pr.shadowDisc.visible = !pr.vehKind;
              this.refreshNameTag(pr);
            } else {
              const pending = this.pendingPlayers.get(pid);
              if (pending) {
                pending.rideDriverId = null;
                pending.seatSlot = 0;
              }
            }
          }
        } else if (type === 'admin_asset_sync' && msg.patch && typeof msg.patch === 'object') {
          const rev = Number(msg.rev) || 0;
          const patch = msg.patch as AdminAssetPatch;
          const note = typeof msg.note === 'string' ? msg.note : '';
          this.onAdminAssetSync?.({ rev, patch, note });
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try {
              this.ws.send(JSON.stringify({ type: 'admin_asset_ack', rev }));
            } catch { /* ignore */ }
          }
        } else if (type === 'kicked') {
          const reason = String(msg.reason || '已被管理员移出房间');
          this.kickedByAdmin = true;
          this.onServerError?.(reason);
          this.onChatMessage?.({ name: '系统', text: reason, system: true });
        } else if (type === 'error' && msg.message) {
          const text = String(msg.message);
          this.onServerError?.(text);
          this.onChatMessage?.({ name: '系统', text, system: true });
        }
      });

      ws.addEventListener('close', () => {
        this.connected = false;
        this.ws = null;
        if (this.ridingDriverId) {
          this.ridingDriverId = null;
          this.onLocalBoardChange?.(false, '好友', null);
        }
        if (!this.kickedByAdmin && this.reconnectTimer === null) {
          this.reconnectTimer = window.setTimeout(() => {
            this.reconnectTimer = null;
            this.connect(this.localName, this.localAvatarId);
          }, 5000);
        }
      });

      ws.addEventListener('error', () => {
        try { ws.close(); } catch { /* ignore */ }
      });
    } catch {
      // ignore offline
    }
  }

  public setAvatarId(avatarId: string): void {
    this.localAvatarId = avatarId;
  }

  public setAuthToken(token: string): void {
    this.authToken = token || '';
  }

  public reconnectWithIdentity(nickname: string, avatarId: string, authToken: string): void {
    this.localName = nickname.trim() || this.localName;
    this.localAvatarId = avatarId || this.localAvatarId;
    this.authToken = authToken || '';
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'identity_switch');
      } catch { /* ignore */ }
      this.ws = null;
    }
    this.connected = false;
    window.setTimeout(() => this.connect(this.localName, this.localAvatarId), 120);
  }

  public sendTelemetry(payload: PlayerTelemetryPayload): void {
    this.pendingTelemetry = payload;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'telemetry', ...payload }));
      } catch { /* ignore */ }
    }
  }

  public getLocalName(): string {
    return this.localName;
  }

  public getOnlineCount(): number {
    return 1 + this.remotes.size + this.pendingPlayers.size;
  }

  private emitOnlineCount(): void {
    this.onOnlineChange?.(this.getOnlineCount());
  }

  public getRemoteSnapshots(): { name: string; x: number; z: number; wantedLevel: number; bounty: number }[] {
    const out: { name: string; x: number; z: number; wantedLevel: number; bounty: number }[] = [];
    for (const r of this.remotes.values()) {
      out.push({ name: r.name, x: r.currentPos.x, z: r.currentPos.z, wantedLevel: r.wantedLevel, bounty: r.bounty });
    }
    return out;
  }

  /** 查找附近通缉星级最高的在线好友，供本地现场保安与巡逻车同步追捕 */
  public getNearestWantedRemote(
    refPos: THREE.Vector3,
    maxDist = 160
  ): { id: string; name: string; pos: THREE.Vector3; wantedLevel: number } | null {
    let best: { id: string; name: string; pos: THREE.Vector3; wantedLevel: number } | null = null;
    let bestScore = -1;
    for (const r of this.remotes.values()) {
      if (r.wantedLevel <= 0) continue;
      const d = Math.hypot(r.currentPos.x - refPos.x, r.currentPos.z - refPos.z);
      if (d > maxDist) continue;
      const score = r.wantedLevel * 100 - d * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = { id: r.id, name: r.name, pos: r.currentPos, wantedLevel: r.wantedLevel };
      }
    }
    return best;
  }

  public sendAttack(weaponLabel: string): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'attack', weaponLabel }));
  }

  public sendNpcHit(evt: RemoteNpcHitEvent): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'npc_hit', ...evt }));
  }

  public sendHorn(vehKind: string, pos: THREE.Vector3): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: 'horn',
        vehKind,
        x: +pos.x.toFixed(2),
        y: +pos.y.toFixed(2),
        z: +pos.z.toFixed(2),
      })
    );
  }

  public sendBusted(
    stars: number,
    dropped?: { kind: string; label: string; x: number; y: number; z: number } | null
  ): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: 'busted',
        stars: Math.max(1, Math.min(3, Math.round(stars))),
        droppedWeapon: dropped?.kind ?? null,
        weaponLabel: dropped?.label ?? '',
        x: dropped ? +dropped.x.toFixed(2) : undefined,
        y: dropped ? +dropped.y.toFixed(2) : undefined,
        z: dropped ? +dropped.z.toFixed(2) : undefined,
      })
    );
  }

  public sendRedAlert(reason: string): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'red_alert', reason: reason.slice(0, 36) }));
  }

  public sendPoliceKilled(
    dropped?: { kind: string; label: string; x: number; y: number; z: number } | null
  ): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: 'police_killed',
        droppedWeapon: dropped?.kind ?? null,
        weaponLabel: dropped?.label ?? '',
        x: dropped ? +dropped.x.toFixed(2) : undefined,
        y: dropped ? +dropped.y.toFixed(2) : undefined,
        z: dropped ? +dropped.z.toFixed(2) : undefined,
      })
    );
  }

  public sendBountyClaim(
    killerId: string,
    dropped?: { kind: string; label: string; x: number; y: number; z: number } | null
  ): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN || !killerId) return;
    this.ws.send(
      JSON.stringify({
        type: 'bounty_claim',
        killerId,
        droppedWeapon: dropped?.kind ?? null,
        weaponLabel: dropped?.label ?? '',
        x: dropped ? +dropped.x.toFixed(2) : undefined,
        y: dropped ? +dropped.y.toFixed(2) : undefined,
        z: dropped ? +dropped.z.toFixed(2) : undefined,
      })
    );
  }

  public sendWantedEscaped(stars: number): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'wanted_escaped', stars: Math.max(1, Math.min(3, Math.round(stars))) }));
  }

  public sendMissionDone(evt: {
    missionName: string;
    detail: string;
    cashGain: number;
    scoreGain: number;
    totalCash: number;
    totalScore: number;
  }): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'mission_done', ...evt }));
  }

  public sendWaterShot(origin: THREE.Vector3, target: THREE.Vector3, isSniper: boolean): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: 'water_shot',
        ox: +origin.x.toFixed(2),
        oy: +origin.y.toFixed(2),
        oz: +origin.z.toFixed(2),
        tx: +target.x.toFixed(2),
        ty: +target.y.toFixed(2),
        tz: +target.z.toFixed(2),
        isSniper,
      })
    );
  }

  public sendRocketShot(origin: THREE.Vector3, target: THREE.Vector3): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: 'rocket_shot',
        ox: +origin.x.toFixed(2),
        oy: +origin.y.toFixed(2),
        oz: +origin.z.toFixed(2),
        tx: +target.x.toFixed(2),
        ty: +target.y.toFixed(2),
        tz: +target.z.toFixed(2),
      })
    );
  }

  /** 火箭筒范围爆炸结算在线玩家伤害（爆心附近载具内司机与同乘乘客一律 200 必死！） */
  public applyExplosionHitToRemotes(
    center: THREE.Vector3,
    radius: number,
    maxDamage: number,
    weaponLabel: string
  ): { hitNames: string[]; vehicleBlastPoints: THREE.Vector3[] } {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { hitNames: [], vehicleBlastPoints: [] };
    }
    const blastedDriverIds = new Set<string>();
    const vehicleBlastPoints: THREE.Vector3[] = [];
    for (const r of this.remotes.values()) {
      if (!r.vehKind) continue;
      const d = Math.hypot(r.currentPos.x - center.x, r.currentPos.z - center.z, (r.currentPos.y - center.y) * 0.8);
      if (d <= radius + 2.2) {
        blastedDriverIds.add(r.id);
        vehicleBlastPoints.push(r.currentPos.clone());
      }
    }

    const hitNames: string[] = [];
    for (const r of this.remotes.values()) {
      const dx = r.currentPos.x - center.x;
      const dy = r.currentPos.y - center.y;
      const dz = r.currentPos.z - center.z;
      const dist = Math.hypot(dx, dz, dy * 0.8);
      const inBlastedCar =
        blastedDriverIds.has(r.id) || (r.rideDriverId !== null && blastedDriverIds.has(r.rideDriverId));
      if (!inBlastedCar && dist > radius) continue;

      const isInAnyVeh = r.vehKind !== null || r.rideDriverId !== null;
      const fatalCarKill = inBlastedCar || (isInAnyVeh && dist <= radius);
      const falloff = 1 - 0.55 * (Math.min(dist, radius) / radius);
      const dmg = fatalCarKill ? 200 : Math.max(20, Math.round(maxDamage * falloff));
      const hLen = Math.hypot(dx, dz) || 1;
      const nx = dx / hLen;
      const nz = dz / hLen;
      this.ws.send(
        JSON.stringify({
          type: 'hit',
          targetId: r.id,
          damage: dmg,
          weaponLabel: fatalCarKill ? `${weaponLabel}（炸车爆破）` : weaponLabel,
          dirX: +nx.toFixed(3),
          dirZ: +nz.toFixed(3),
        })
      );
      r.hurtTimer = 0.55;
      r.flinchDir.set(nx, 0, nz);
      this.spawnHitEffects(r.currentPos, r.heightMeters, dmg);
      hitNames.push(r.name);
    }
    return { hitNames, vehicleBlastPoints };
  }

  /** 远程水枪 / 狙击水枪射线命中其他在线好友（跳过封闭车厢内玩家，命中后发送 hit 包） */
  public raycastWaterShotRemote(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxRange: number,
    damage: number,
    weaponLabel: string
  ): { dist: number; point: THREE.Vector3; targetName: string } | null {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return null;
    let best: RemotePlayerRuntime | null = null;
    let bestDist = maxRange;
    const radius = 0.56;

    for (const r of this.remotes.values()) {
      if (isEnclosedVeh(r.vehKind)) continue;
      if (r.rideDriverId) {
        const drv = this.remotes.get(r.rideDriverId);
        if (drv && isEnclosedVeh(drv.vehKind)) continue;
      }
      const ox = origin.x - r.currentPos.x;
      const oz = origin.z - r.currentPos.z;
      const a = dir.x * dir.x + dir.z * dir.z;
      if (a <= 1e-5) continue;
      const b = 2 * (ox * dir.x + oz * dir.z);
      const c = ox * ox + oz * oz - radius * radius;
      const disc = b * b - 4 * a * c;
      if (disc < 0) continue;
      const sqrtD = Math.sqrt(disc);
      const t1 = (-b - sqrtD) / (2 * a);
      const t2 = (-b + sqrtD) / (2 * a);
      const t = t1 >= 0.2 ? t1 : t2 >= 0.2 ? t2 : -1;
      if (t < 0 || t >= bestDist) continue;
      const hitY = origin.y + dir.y * t;
      if (hitY < r.currentPos.y - 0.1 || hitY > r.currentPos.y + r.heightMeters + 0.2) continue;
      bestDist = t;
      best = r;
    }

    if (!best) return null;
    const hitPoint = origin.clone().addScaledVector(dir, bestDist);
    const nlen = Math.hypot(dir.x, dir.z) || 1;
    const nx = dir.x / nlen;
    const nz = dir.z / nlen;
    this.ws.send(
      JSON.stringify({
        type: 'hit',
        targetId: best.id,
        damage,
        weaponLabel,
        dirX: +nx.toFixed(3),
        dirZ: +nz.toFixed(3),
      })
    );
    best.hurtTimer = 0.42;
    best.flinchDir.set(nx, 0, nz);
    this.spawnHitEffects(best.currentPos, best.heightMeters, damage);
    return { dist: bestDist, point: hitPoint, targetName: best.name };
  }

  /** 驾车/骑车撞击其他在线玩家（OBB 判定 + 广播伤害与击飞特效） */
  public resolveLocalVehicleRamRemotes(
    vehPos: THREE.Vector3,
    vehYaw: number,
    speed: number,
    halfW: number,
    halfL: number,
    vehLabel: string
  ): number {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return 0;
    const absSpeed = Math.abs(speed);
    if (absSpeed <= 2.8) return 0;
    const sinY = Math.sin(vehYaw);
    const cosY = Math.cos(vehYaw);
    const limX = halfW + 0.42;
    const limZ = halfL + 0.42;
    let hits = 0;

    for (const r of this.remotes.values()) {
      if (r.ramCooldown > 0) continue;
      if (r.rideDriverId === this.localId) continue;
      if (isEnclosedVeh(r.vehKind)) continue;
      if (r.rideDriverId) {
        const drv = this.remotes.get(r.rideDriverId);
        if (drv && isEnclosedVeh(drv.vehKind)) continue;
      }
      if (Math.abs(r.currentPos.y - vehPos.y) > 2.3) continue;
      const dx = r.currentPos.x - vehPos.x;
      const dz = r.currentPos.z - vehPos.z;
      const localZ = dx * sinY + dz * cosY;
      const localX = dx * cosY - dz * sinY;
      if (Math.abs(localX) < limX && Math.abs(localZ) < limZ) {
        const dist = Math.hypot(dx, dz) || 1;
        const nx = dx / dist;
        const nz = dz / dist;
        const dmg = Math.round(THREE.MathUtils.clamp(absSpeed * 3.2, 15, 45));
        this.ws.send(
          JSON.stringify({
            type: 'hit',
            targetId: r.id,
            damage: dmg,
            weaponLabel: vehLabel,
            dirX: +nx.toFixed(3),
            dirZ: +nz.toFixed(3),
          })
        );
        r.ramCooldown = 1.2;
        r.hurtTimer = 0.42;
        r.flinchDir.set(nx, 0, nz);
        this.spawnHitEffects(r.currentPos, r.heightMeters, dmg);
        hits++;
      }
    }
    return hits;
  }

  /** 返回在线远程好友正在驾驶的载具 OBB 快照，供 NPC 防穿模碰撞使用 */
  public getRemoteVehicleSnapshots(): VehicleSnapshot[] {
    const out: VehicleSnapshot[] = [];
    for (const r of this.remotes.values()) {
      if (!r.vehKind) continue;
      const k = r.vehKind as VehicleKind;
      const halfWidth = k === 'tank' ? 1.62 : k === 'bus' ? 1.25 : k === 'suv' ? 1.0 : k === 'sedan' ? 0.94 : k === 'scooter' ? 0.44 : 0.36;
      const halfLength = k === 'tank' ? 2.75 : k === 'bus' ? 4.0 : k === 'suv' ? 2.45 : k === 'sedan' ? 2.3 : k === 'scooter' ? 0.96 : 0.92;
      out.push({
        id: `remote_${r.id}`,
        kind: k,
        label: `${r.name}的${VEH_LABELS[k] || '车'}`,
        x: r.currentPos.x,
        y: r.currentPos.y,
        z: r.currentPos.z,
        vx: Math.sin(r.currentYaw) * r.speed,
        vz: Math.cos(r.currentYaw) * r.speed,
        yaw: r.currentYaw,
        speed: r.speed,
        radius: Math.max(halfWidth, halfLength),
        halfWidth,
        halfLength,
        isPlayerDriven: false,
        isFlooded: false,
      });
    }
    return out;
  }

  public sendLocalState(
    dt: number,
    pos: THREE.Vector3,
    yaw: number,
    speed: number,
    pose: string,
    grounded: boolean,
    vehKind: string | null,
    wantedLevel = 0,
    weaponKind: string | null = null
  ): void {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const immediateChange =
      pose !== this.lastSentPose ||
      vehKind !== this.lastSentVeh ||
      this.localAvatarId !== this.lastSentAvatar ||
      wantedLevel !== this.lastSentWanted ||
      weaponKind !== this.lastSentWeapon;
    if (!immediateChange) {
      this.sendAccum += dt;
      this.idleHeartbeatAccum += dt;
      const isDrivingMoving = vehKind !== null && speed > 0.2;
      // 提频至 15Hz 步行 / 20Hz 驾车，彻底消除对端看人一顿一顿、拉扯闪烁！
      const minInterval = this.isRiding() ? 1.0 : isDrivingMoving ? 0.05 : 0.066;
      if (this.sendAccum < minInterval) return;
      this.sendAccum = 0;
      const moved =
        !this.isRiding() &&
        (Number.isNaN(this.lastSentX) ||
          Math.abs(pos.x - this.lastSentX) > 0.04 ||
          Math.abs(pos.y - this.lastSentY) > 0.04 ||
          Math.abs(pos.z - this.lastSentZ) > 0.04 ||
          Math.abs(yaw - this.lastSentYaw) > 0.025);
      if (!moved && this.idleHeartbeatAccum < 2.0) return;
    } else {
      this.sendAccum = 0;
    }
    this.idleHeartbeatAccum = 0;
    this.lastSentX = pos.x;
    this.lastSentY = pos.y;
    this.lastSentZ = pos.z;
    this.lastSentYaw = yaw;
    this.lastSentPose = pose;
    this.lastSentVeh = vehKind;
    this.lastSentAvatar = this.localAvatarId;
    this.lastSentWanted = wantedLevel;
    this.lastSentWeapon = weaponKind;
    this.ws.send(
      JSON.stringify({
        type: 'state',
        x: +pos.x.toFixed(2),
        y: +pos.y.toFixed(2),
        z: +pos.z.toFixed(2),
        yaw: +yaw.toFixed(3),
        speed: +speed.toFixed(2),
        pose,
        grounded,
        avatarId: this.localAvatarId,
        vehKind,
        wantedLevel,
        weaponKind,
      })
    );
  }

  public sendChat(text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed) return false;
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.onChatMessage?.({ name: this.localName, text: `${trimmed}（当前离线）` });
      return false;
    }
    this.ws.send(JSON.stringify({ type: 'chat', text: trimmed }));
    return true;
  }

  public isRiding(): boolean {
    return this.ridingDriverId !== null && this.remotes.has(this.ridingDriverId);
  }

  public findNearestRideableRemote(
    pos: THREE.Vector3,
    extraMargin = 0
  ): { id: string; name: string; vehKind: string; vehLabel: string; dist: number } | null {
    let best: { id: string; name: string; vehKind: string; vehLabel: string; dist: number } | null = null;
    for (const r of this.remotes.values()) {
      if (!r.vehKind || !VEH_CAPACITY[r.vehKind]) continue;
      if (Math.abs(r.currentPos.y - pos.y) > 3.2) continue;
      let occupied = 0;
      for (const p of this.remotes.values()) {
        if (p.rideDriverId === r.id) occupied++;
      }
      if (occupied >= VEH_CAPACITY[r.vehKind]) continue;
      const baseDist =
        r.vehKind === 'bus' ? 7.2 : r.vehKind === 'tank' ? 6.6 : r.vehKind === 'suv' || r.vehKind === 'sedan' ? 5.8 : r.vehKind === 'scooter' ? 5.2 : 4.8;
      const maxDist = baseDist + extraMargin;
      const dCur = Math.hypot(r.currentPos.x - pos.x, r.currentPos.z - pos.z);
      const dTgt = Math.hypot(r.targetPos.x - pos.x, r.targetPos.z - pos.z);
      const d = Math.min(dCur, dTgt);
      if (d <= maxDist && (!best || d < best.dist)) {
        best = {
          id: r.id,
          name: r.name,
          vehKind: r.vehKind,
          vehLabel: VEH_LABELS[r.vehKind] || '车',
          dist: d,
        };
      }
    }
    return best;
  }

  public requestBoard(driverId: string): boolean {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({ type: 'board', driverId }));
    return true;
  }

  public requestAlight(): void {
    if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'alight' }));
    }
    this.ridingDriverId = null;
    this.ridingSeatSlot = 0;
  }

  public getRidingState(): RidingStateInfo | null {
    if (!this.ridingDriverId) return null;
    const drv = this.remotes.get(this.ridingDriverId);
    if (!drv || !drv.vehKind) return null;
    const off = getSeatLocalOffset(drv.vehKind, this.ridingSeatSlot);
    const sinY = Math.sin(drv.currentYaw);
    const cosY = Math.cos(drv.currentYaw);
    this.tmpSeatVec.set(
      drv.currentPos.x + off.x * cosY + off.z * sinY,
      drv.currentPos.y + off.y,
      drv.currentPos.z - off.x * sinY + off.z * cosY
    );
    const exitSide = drv.vehKind === 'tank' ? 2.6 : drv.vehKind === 'bus' ? 2.4 : drv.vehKind === 'scooter' ? 1.3 : 2.1;
    this.tmpExitPos.set(
      drv.currentPos.x + cosY * exitSide,
      drv.currentPos.y,
      drv.currentPos.z - sinY * exitSide
    );
    this.tmpVehPos.copy(drv.currentPos);
    const cameraPreset: 'bike' | 'car' | 'bus' | 'tank' =
      drv.vehKind === 'tank' ? 'tank' : drv.vehKind === 'bus' ? 'bus' : drv.vehKind === 'scooter' ? 'bike' : 'car';
    return {
      driverId: drv.id,
      driverName: drv.name,
      vehKind: drv.vehKind,
      vehPos: this.tmpVehPos,
      seatPos: this.tmpSeatVec,
      exitPos: this.tmpExitPos,
      yaw: drv.currentYaw,
      speed: drv.speed,
      cameraPreset,
      isEnclosed: isEnclosedVeh(drv.vehKind),
    };
  }

  /** 近战攻击判定附近在线真人玩家（命中后在 main.ts 中触发保卫处巡逻队介入） */
  public applyMeleeHitToRemotes(
    playerPos: THREE.Vector3,
    fwdX: number,
    fwdZ: number,
    range: number,
    damage: number,
    weaponLabel: string
  ): number {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return 0;
    const flen = Math.hypot(fwdX, fwdZ) || 1;
    const fx = fwdX / flen;
    const fz = fwdZ / flen;
    let hits = 0;
    for (const r of this.remotes.values()) {
      if (isEnclosedVeh(r.vehKind)) continue;
      if (r.rideDriverId) {
        const drv = this.remotes.get(r.rideDriverId);
        if (drv && isEnclosedVeh(drv.vehKind)) continue;
      }
      if (Math.abs(r.currentPos.y - playerPos.y) > 2.2) continue;
      const dx = r.currentPos.x - playerPos.x;
      const dz = r.currentPos.z - playerPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > range + 0.38 || dist < 0.01) continue;
      const nx = dx / dist;
      const nz = dz / dist;
      if (nx * fx + nz * fz < 0.15 && dist > 1.0) continue;

      this.ws.send(
        JSON.stringify({
          type: 'hit',
          targetId: r.id,
          damage,
          weaponLabel,
          dirX: +nx.toFixed(3),
          dirZ: +nz.toFixed(3),
        })
      );
      r.hurtTimer = 0.42;
      r.flinchDir.set(nx, 0, nz);
      this.spawnHitEffects(r.currentPos, r.heightMeters, damage);
      hits++;
    }
    return hits;
  }

  public findNearestRemotePlayer(
    pos: THREE.Vector3,
    maxDist = 2.8
  ): { id: string; name: string; dist: number } | null {
    let best: { id: string; name: string; dist: number } | null = null;
    for (const r of this.remotes.values()) {
      if (Math.abs(r.currentPos.y - pos.y) > 2.2) continue;
      const d = Math.hypot(r.currentPos.x - pos.x, r.currentPos.z - pos.z);
      if (d <= maxDist && (!best || d < best.dist)) {
        best = { id: r.id, name: r.name, dist: d };
      }
    }
    return best;
  }

  public sendKiss(targetId: string): boolean {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({ type: 'kiss', targetId }));
    const target = this.remotes.get(targetId);
    if (target) this.spawnKissHearts(target.currentPos);
    return true;
  }

  public spawnKissHearts(origin: THREE.Vector3): void {
    const glyphs = ['💋', '❤️', '💕', '💖'];
    for (let i = 0; i < 4; i++) {
      const c = document.createElement('canvas');
      c.width = 96;
      c.height = 96;
      const ctx = c.getContext('2d')!;
      ctx.font = '64px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(glyphs[i % glyphs.length], 48, 50);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(
        origin.x + (Math.random() - 0.5) * 0.6,
        origin.y + 1.65 + Math.random() * 0.25,
        origin.z + (Math.random() - 0.5) * 0.6
      );
      sprite.scale.set(0.45, 0.45, 1);
      this.group.add(sprite);
      this.kissHearts.push({
        sprite,
        tex,
        mat,
        vel: new THREE.Vector3((Math.random() - 0.5) * 0.7, 1.4 + Math.random() * 0.6, (Math.random() - 0.5) * 0.7),
        life: 1.25,
        maxLife: 1.25,
      });
    }
  }

  private spawnHitEffects(origin: THREE.Vector3, height: number, dmg: number): void {
    const popup = makeDamagePopupSprite(dmg);
    popup.sprite.position.set(origin.x, origin.y + height + 0.35, origin.z);
    this.group.add(popup.sprite);
    this.hitPopups.push({ ...popup, life: 0.72, maxLife: 0.72 });

    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(this.sparkGeo, this.sparkMat);
      m.position.set(origin.x, origin.y + 1.15, origin.z);
      const ang = (Math.PI * 2 * i) / 8 + Math.random() * 0.4;
      const spd = 2.0 + Math.random() * 3.0;
      this.group.add(m);
      this.hitSparks.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(ang) * spd, 2.2 + Math.random() * 2.5, Math.sin(ang) * spd),
        life: 0.38,
        maxLife: 0.38,
      });
    }
  }

  private refreshNameTag(r: RemotePlayerRuntime): void {
    r.root.remove(r.tagSprite);
    r.tagTex.dispose();
    r.tagMat.dispose();
    const tag = makeNameTagSprite(r.name, r.vehKind, Boolean(r.rideDriverId), r.wantedLevel, r.bounty);
    tag.sprite.position.set(
      0,
      r.vehKind === 'bus' ? 3.55 : r.vehKind === 'tank' ? 2.85 : isEnclosedVeh(r.vehKind) ? 2.15 : r.heightMeters + 0.44,
      0
    );
    r.root.add(tag.sprite);
    r.tagSprite = tag.sprite;
    r.tagTex = tag.tex;
    r.tagMat = tag.mat;
  }

  private clearAllRemotes(): void {
    for (const id of Array.from(this.remotes.keys())) {
      this.removeRemote(id);
    }
    this.pendingPlayers.clear();
  }

  private removeRemote(id: string): void {
    this.pendingPlayers.delete(id);
    const r = this.remotes.get(id);
    if (!r) return;
    this.group.remove(r.root);
    r.tagTex.dispose();
    r.tagMat.dispose();
    if (r.bubble) {
      r.bubble.tex.dispose();
      r.bubble.mat.dispose();
    }
    this.remotes.delete(id);
  }

  private showRemoteBubble(r: RemotePlayerRuntime, text: string, duration = 4.5): void {
    if (r.bubble) {
      r.root.remove(r.bubble.sprite);
      r.bubble.tex.dispose();
      r.bubble.mat.dispose();
      r.bubble = null;
    }
    const created = makeChatBubbleSprite(text);
    created.sprite.position.set(0, r.tagSprite.position.y + 0.48, 0);
    r.root.add(created.sprite);
    r.bubble = { ...created, timer: duration };
  }

  private upsertRemote(snap: RemotePlayerSnapshot): void {
    if (!snap || !snap.id || snap.id === this.localId) return;
    const safeAvatarId = resolvePlayableAvatarId(snap.avatarId, true);
    const existing = this.remotes.get(snap.id);
    if (existing) {
      const jumpDistSq =
        (snap.x - existing.currentPos.x) ** 2 +
        (snap.y - existing.currentPos.y) ** 2 +
        (snap.z - existing.currentPos.z) ** 2;
      const nowMs = performance.now();
      const prevSnap = existing.snapshots.length > 0 ? existing.snapshots[existing.snapshots.length - 1] : null;
      const dtSnapSec = prevSnap ? (nowMs - prevSnap.t) * 0.001 : 0;
      existing.targetPos.set(snap.x, snap.y, snap.z);
      if (prevSnap && dtSnapSec >= 0.02 && dtSnapSec <= 0.45 && jumpDistSq < 18 * 18) {
        // 实测位移速度与朝向速度混合，拐弯/刹车零过冲闪烁
        const measVx = (snap.x - prevSnap.x) / dtSnapSec;
        const measVz = (snap.z - prevSnap.z) / dtSnapSec;
        const headingVx = Math.sin(snap.yaw) * snap.speed;
        const headingVz = Math.cos(snap.yaw) * snap.speed;
        existing.velX = measVx * 0.65 + headingVx * 0.35;
        existing.velZ = measVz * 0.65 + headingVz * 0.35;
      } else {
        existing.velX = Math.sin(snap.yaw) * snap.speed;
        existing.velZ = Math.cos(snap.yaw) * snap.speed;
      }
      existing.netAge = 0;
      if (jumpDistSq > 18 * 18) {
        existing.currentPos.set(snap.x, snap.y, snap.z);
        existing.currentYaw = snap.yaw;
        existing.snapshots.length = 0;
      } else if (prevSnap && nowMs - prevSnap.t > 450) {
        // 静止心跳后重新启动：把上一个静止快照拉近至 nowMs-120，避免跨越 2 秒空窗插值拉扯！
        existing.snapshots.length = 0;
        existing.snapshots.push({
          t: nowMs - 120,
          x: existing.currentPos.x,
          y: existing.currentPos.y,
          z: existing.currentPos.z,
          yaw: existing.currentYaw,
          speed: 0,
        });
      }
      // 合并 <12ms 极近重复包（如 player_state + world_tick 同帧到达），避免插值分母趋零抖动
      const lastEntry = existing.snapshots.length > 0 ? existing.snapshots[existing.snapshots.length - 1] : null;
      if (lastEntry && nowMs - lastEntry.t < 12) {
        lastEntry.x = snap.x;
        lastEntry.y = snap.y;
        lastEntry.z = snap.z;
        lastEntry.yaw = snap.yaw;
        lastEntry.speed = snap.speed;
      } else {
        existing.snapshots.push({ t: nowMs, x: snap.x, y: snap.y, z: snap.z, yaw: snap.yaw, speed: snap.speed });
        if (existing.snapshots.length > 8) existing.snapshots.shift();
      }
      existing.targetYaw = snap.yaw;
      existing.speed = snap.speed;
      existing.pose = snap.pose;
      existing.rideDriverId = snap.rideDriverId ?? null;
      existing.seatSlot = snap.seatSlot ?? 0;
      const nextVeh = snap.vehKind ?? null;
      const prevWanted = existing.wantedLevel;
      const nextWanted = snap.wantedLevel ?? 0;
      const nextBounty = snap.bounty ?? (nextWanted >= 3 ? 100 : 0);
      const nextWeapon = snap.weaponKind ?? null;
      const metaChanged =
        existing.name !== snap.name ||
        existing.vehKind !== nextVeh ||
        existing.wantedLevel !== nextWanted ||
        existing.bounty !== nextBounty;
      if (metaChanged) {
        existing.name = snap.name;
        existing.vehKind = nextVeh;
        existing.wantedLevel = nextWanted;
        existing.bounty = nextBounty;
        this.syncRemoteVehicleVisual(existing);
        this.refreshNameTag(existing);
        if (nextWanted > prevWanted) {
          this.onRemoteWantedRaised?.(existing.name, nextWanted, existing.currentPos);
        }
      }
      if (existing.weaponKind !== nextWeapon) {
        existing.weaponKind = nextWeapon;
        this.syncRemoteWeaponVisual(existing);
      }
      if (existing.avatarId !== safeAvatarId) {
        existing.desiredAvatarId = safeAvatarId;
        if (this.templates.has(safeAvatarId)) {
          this.replaceRemoteAvatar(existing, safeAvatarId);
        } else {
          this.ensureAvatarTemplate(safeAvatarId);
        }
      }
      return;
    }

    if (!this.animClipsReady) {
      this.pendingPlayers.set(snap.id, snap);
      void this.ensureAnimClipsLoaded();
      this.ensureAvatarTemplate(safeAvatarId);
      return;
    }

    const tpl = this.templates.get(safeAvatarId);
    if (!tpl) {
      this.pendingPlayers.set(snap.id, snap);
      this.ensureAvatarTemplate(safeAvatarId);
      return;
    }

    const cloned = cloneSkinned(tpl.scene);
    enhanceCharacterMaterials(cloned);
    const scale = tpl.scaleBase * tpl.heightMeters;
    cloned.scale.setScalar(scale);
    cloned.position.y = -tpl.minY * scale;
    cloned.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        m.castShadow = false;
        m.receiveShadow = false;
        m.frustumCulled = false;
      }
    });

    const root = new THREE.Group();
    root.name = `RemotePlayer_${snap.id}`;
    root.rotation.order = 'YXZ';
    const shadowDisc = new THREE.Mesh(this.shadowDiscGeo, this.shadowDiscMat);
    shadowDisc.position.y = 0.03;
    root.add(shadowDisc, cloned);

    const tag = makeNameTagSprite(
      snap.name,
      snap.vehKind ?? null,
      Boolean(snap.rideDriverId),
      snap.wantedLevel ?? 0,
      snap.bounty ?? ((snap.wantedLevel ?? 0) >= 3 ? 100 : 0)
    );
    tag.sprite.position.set(0, tpl.heightMeters + 0.44, 0);
    root.add(tag.sprite);

    const pos = new THREE.Vector3(snap.x, snap.y, snap.z);
    root.position.copy(pos);
    root.rotation.y = snap.yaw;
    this.group.add(root);

    const mixer = new THREE.AnimationMixer(cloned);
    const idleAction = this.idleClip ? mixer.clipAction(this.idleClip) : null;
    const walkAction = this.walkClip ? mixer.clipAction(this.walkClip) : null;
    idleAction?.play();
    const boneData = extractRemoteBones(cloned);

    const runtime: RemotePlayerRuntime = {
      id: snap.id,
      name: snap.name,
      avatarId: safeAvatarId,
      desiredAvatarId: safeAvatarId,
      vehKind: snap.vehKind ?? null,
      renderedVehKind: null,
      vehRoot: null,
      rideDriverId: snap.rideDriverId ?? null,
      seatSlot: snap.seatSlot ?? 0,
      root,
      shadowDisc,
      model: cloned,
      bones: boneData.bones,
      restQuat: boneData.restQuat,
      restPos: boneData.restPos,
      pedalPhase: 0,
      inIkPose: false,
      mixer,
      idleAction,
      walkAction,
      activeAnim: 'idle',
      animAccum: 0,
      currentPos: pos.clone(),
      targetPos: pos.clone(),
      velX: Math.sin(snap.yaw) * snap.speed,
      velZ: Math.cos(snap.yaw) * snap.speed,
      netAge: 0,
      currentYaw: snap.yaw,
      targetYaw: snap.yaw,
      speed: snap.speed,
      visualSpeed: snap.speed,
      inRangeVisible: true,
      pose: snap.pose,
      tagSprite: tag.sprite,
      tagTex: tag.tex,
      tagMat: tag.mat,
      bubble: null,
      heightMeters: tpl.heightMeters,
      wantedLevel: snap.wantedLevel ?? 0,
      bounty: snap.bounty ?? ((snap.wantedLevel ?? 0) >= 3 ? 100 : 0),
      weaponKind: snap.weaponKind ?? null,
      renderedWeaponKind: null,
      weaponMesh: null,
      modelScale: scale,
      hurtTimer: 0,
      attackTimer: 0,
      ramCooldown: 0,
      flinchDir: new THREE.Vector3(),
      snapshots: [{ t: performance.now(), x: snap.x, y: snap.y, z: snap.z, yaw: snap.yaw, speed: snap.speed }],
    };
    this.remotes.set(snap.id, runtime);
    if (runtime.vehKind) this.syncRemoteVehicleVisual(runtime);
    if (runtime.weaponKind) this.syncRemoteWeaponVisual(runtime);
    if (runtime.wantedLevel > 0) {
      this.onRemoteWantedRaised?.(runtime.name, runtime.wantedLevel, runtime.currentPos);
    }
  }

  private replaceRemoteAvatar(r: RemotePlayerRuntime, nextAvatarId: string): void {
    const tpl = this.templates.get(nextAvatarId);
    if (!tpl) return;
    r.root.remove(r.model);
    const cloned = cloneSkinned(tpl.scene);
    enhanceCharacterMaterials(cloned);
    const scale = tpl.scaleBase * tpl.heightMeters;
    cloned.scale.setScalar(scale);
    cloned.position.y = -tpl.minY * scale;
    cloned.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        m.castShadow = false;
        m.receiveShadow = false;
        m.frustumCulled = false;
      }
    });
    r.root.add(cloned);
    r.model = cloned;
    const boneData = extractRemoteBones(cloned);
    r.bones = boneData.bones;
    r.restQuat = boneData.restQuat;
    r.restPos = boneData.restPos;
    r.inIkPose = false;
    r.model.visible = !isEnclosedVeh(r.vehKind);
    r.avatarId = nextAvatarId;
    r.heightMeters = tpl.heightMeters;
    r.modelScale = scale;
    r.weaponMesh = null;
    r.renderedWeaponKind = null;
    r.mixer = new THREE.AnimationMixer(cloned);
    r.idleAction = this.idleClip ? r.mixer.clipAction(this.idleClip) : null;
    r.walkAction = this.walkClip ? r.mixer.clipAction(this.walkClip) : null;
    r.activeAnim = 'idle';
    r.animAccum = 0;
    r.idleAction?.play();
    this.syncRemoteWeaponVisual(r);
  }

  private restoreRemoteRestPose(r: RemotePlayerRuntime): void {
    for (const [key, bone] of r.bones.entries()) {
      const rq = r.restQuat.get(key);
      const rp = r.restPos.get(key);
      if (rq) bone.quaternion.copy(rq);
      if (rp) bone.position.copy(rp);
    }
    r.root.updateMatrixWorld(true);
  }

  private solveRemoteTwoBoneIK(
    r: RemotePlayerRuntime,
    upperName: string,
    lowerName: string,
    endName: string,
    targetWorld: THREE.Vector3,
    poleWorld: THREE.Vector3
  ): void {
    const upper = r.bones.get(upperName);
    const lower = r.bones.get(lowerName);
    const end = r.bones.get(endName);
    if (!upper || !lower || !end || !upper.parent || !lower.parent) return;

    upper.getWorldPosition(this.ikA);
    lower.getWorldPosition(this.ikB);
    end.getWorldPosition(this.ikC);

    const L1 = Math.max(0.05, this.ikA.distanceTo(this.ikB));
    const L2 = Math.max(0.05, this.ikB.distanceTo(this.ikC));

    this.ikDir.subVectors(targetWorld, this.ikA);
    const rawDist = this.ikDir.length();
    if (rawDist < 1e-4) return;
    this.ikDir.divideScalar(rawDist);

    const d = THREE.MathUtils.clamp(rawDist, Math.abs(L1 - L2) + 0.015, L1 + L2 - 0.008);
    const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

    this.ikPole.subVectors(poleWorld, this.ikA);
    const proj = this.ikPole.dot(this.ikDir);
    this.ikBend.copy(this.ikPole).addScaledVector(this.ikDir, -proj);
    if (this.ikBend.lengthSq() < 1e-6) {
      this.ikBend.set(0, 0, 1);
    } else {
      this.ikBend.normalize();
    }

    this.ikMid
      .copy(this.ikA)
      .addScaledVector(this.ikDir, L1 * cosA)
      .addScaledVector(this.ikBend, L1 * sinA);

    this.ikCurDir.subVectors(this.ikB, this.ikA).normalize();
    this.ikNewDir.subVectors(this.ikMid, this.ikA).normalize();
    this.ikQDelta.setFromUnitVectors(this.ikCurDir, this.ikNewDir);
    upper.getWorldQuaternion(this.ikQWorld);
    upper.parent.getWorldQuaternion(this.ikQParent);
    this.ikQWorld.premultiply(this.ikQDelta);
    upper.quaternion.copy(this.ikQParent.invert().multiply(this.ikQWorld));
    upper.updateMatrixWorld(true);

    lower.getWorldPosition(this.ikB);
    end.getWorldPosition(this.ikC);
    this.ikCurDir.subVectors(this.ikC, this.ikB).normalize();
    this.ikNewDir.subVectors(targetWorld, this.ikB).normalize();
    this.ikQDelta.setFromUnitVectors(this.ikCurDir, this.ikNewDir);
    lower.getWorldQuaternion(this.ikQWorld);
    lower.parent.getWorldQuaternion(this.ikQParent);
    this.ikQWorld.premultiply(this.ikQDelta);
    lower.quaternion.copy(this.ikQParent.invert().multiply(this.ikQWorld));
    lower.updateMatrixWorld(true);
  }

  /** 远程玩家共享单车/小电驴骑行双骨骼 IK（含真实圆周蹬踏与停车左脚撑地） */
  private applyRemoteCyclingPose(r: RemotePlayerRuntime): void {
    const isScooter = r.vehKind === 'scooter';
    this.restoreRemoteRestPose(r);
    const rootMW = r.root.matrixWorld;

    const hips = r.bones.get('Hips');
    if (hips) {
      this.ikTarget.set(0, isScooter ? 0.88 : 0.93, isScooter ? -0.32 : -0.27).applyMatrix4(rootMW);
      this.ikMatInv.copy(r.model.matrixWorld).invert();
      hips.position.copy(this.ikTarget.applyMatrix4(this.ikMatInv));
      const rq = r.restQuat.get('Hips');
      if (rq) {
        this.ikEuler.set(isScooter ? 0.06 : 0.08, 0, 0);
        hips.quaternion.copy(rq).multiply(this.ikQExtra.setFromEuler(this.ikEuler));
      }
    }

    const leanK = isScooter ? 0.75 : 1.0;
    const leanParts: [string, number][] = [
      ['Spine', 0.14 * leanK],
      ['Spine1', 0.17 * leanK],
      ['Spine2', 0.14 * leanK],
      ['Neck', -0.22 * leanK],
      ['Head', -0.17 * leanK],
    ];
    for (const [bName, pitch] of leanParts) {
      const b = r.bones.get(bName);
      const rq = r.restQuat.get(bName);
      if (b && rq) {
        this.ikEuler.set(pitch, 0, 0);
        b.quaternion.copy(rq).multiply(this.ikQExtra.setFromEuler(this.ikEuler));
      }
    }
    r.root.updateMatrixWorld(true);

    // 双手握把 IK（左手 +X、右手 -X）
    const gripX = isScooter ? 0.28 : 0.265;
    const gripY = isScooter ? 0.94 : 0.995;
    const gripZ = isScooter ? 0.46 : 0.205;
    this.ikTarget.set(gripX, gripY, gripZ).applyMatrix4(rootMW);
    this.ikPoleW.set(0.62, 1.12, -0.18).applyMatrix4(rootMW);
    this.solveRemoteTwoBoneIK(r, 'LeftArm', 'LeftForeArm', 'LeftHand', this.ikTarget, this.ikPoleW);

    this.ikTarget.set(-gripX, gripY, gripZ).applyMatrix4(rootMW);
    this.ikPoleW.set(-0.62, 1.12, -0.18).applyMatrix4(rootMW);
    this.solveRemoteTwoBoneIK(r, 'RightArm', 'RightForeArm', 'RightHand', this.ikTarget, this.ikPoleW);

    for (const hName of ['LeftHand', 'RightHand'] as const) {
      const hb = r.bones.get(hName);
      if (hb) {
        this.ikEuler.set(0.28, 0, 0);
        hb.quaternion.multiply(this.ikQExtra.setFromEuler(this.ikEuler));
      }
    }

    // 双脚踏板 IK
    if (isScooter) {
      this.ikTarget.set(0.16, 0.34, 0.12).applyMatrix4(rootMW);
      this.ikPoleW.set(0.22, 0.72, 0.65).applyMatrix4(rootMW);
      this.solveRemoteTwoBoneIK(r, 'LeftUpLeg', 'LeftLeg', 'LeftFoot', this.ikTarget, this.ikPoleW);
      this.ikTarget.set(-0.16, 0.34, 0.12).applyMatrix4(rootMW);
      this.ikPoleW.set(-0.22, 0.72, 0.65).applyMatrix4(rootMW);
      this.solveRemoteTwoBoneIK(r, 'RightUpLeg', 'RightLeg', 'RightFoot', this.ikTarget, this.ikPoleW);
    } else {
      const bbY = 0.30;
      const bbZ = -0.08;
      const crankR = 0.15;
      const isStopped = Math.abs(r.speed) < 0.35;
      if (isStopped) {
        this.ikTarget.set(0.26, 0.08, -0.12).applyMatrix4(rootMW);
      } else {
        const lp = r.pedalPhase + 0.68;
        this.ikTarget.set(0.145, bbY + crankR * Math.sin(lp) + 0.055, bbZ + crankR * Math.cos(lp)).applyMatrix4(rootMW);
      }
      this.ikPoleW.set(0.22, 0.72, 0.65).applyMatrix4(rootMW);
      this.solveRemoteTwoBoneIK(r, 'LeftUpLeg', 'LeftLeg', 'LeftFoot', this.ikTarget, this.ikPoleW);

      const rp = r.pedalPhase + 0.68 + Math.PI;
      this.ikTarget2.set(-0.145, bbY + crankR * Math.sin(rp) + 0.055, bbZ + crankR * Math.cos(rp)).applyMatrix4(rootMW);
      this.ikPoleW.set(-0.22, 0.72, 0.65).applyMatrix4(rootMW);
      this.solveRemoteTwoBoneIK(r, 'RightUpLeg', 'RightLeg', 'RightFoot', this.ikTarget2, this.ikPoleW);
    }
  }

  /** 远程玩家屈膝坐姿双骨骼 IK（开放载具后座乘客 / 校园与图书馆椅子就座） */
  private applyRemoteSittingPose(r: RemotePlayerRuntime, seatLocalY: number, footLocalY: number): void {
    this.restoreRemoteRestPose(r);
    const rootMW = r.root.matrixWorld;

    const hips = r.bones.get('Hips');
    if (hips) {
      this.ikTarget.set(0, seatLocalY + 0.12, 0).applyMatrix4(rootMW);
      this.ikMatInv.copy(r.model.matrixWorld).invert();
      hips.position.copy(this.ikTarget.applyMatrix4(this.ikMatInv));
    }
    const spine = r.bones.get('Spine1');
    const sRq = r.restQuat.get('Spine1');
    if (spine && sRq) {
      this.ikEuler.set(0.06, 0, 0);
      spine.quaternion.copy(sRq).multiply(this.ikQExtra.setFromEuler(this.ikEuler));
    }
    r.root.updateMatrixWorld(true);

    // 双腿自然屈膝落脚
    this.ikTarget.set(0.14, footLocalY, 0.32).applyMatrix4(rootMW);
    this.ikPoleW.set(0.18, seatLocalY + 0.08, 0.85).applyMatrix4(rootMW);
    this.solveRemoteTwoBoneIK(r, 'LeftUpLeg', 'LeftLeg', 'LeftFoot', this.ikTarget, this.ikPoleW);

    this.ikTarget.set(-0.14, footLocalY, 0.32).applyMatrix4(rootMW);
    this.ikPoleW.set(-0.18, seatLocalY + 0.08, 0.85).applyMatrix4(rootMW);
    this.solveRemoteTwoBoneIK(r, 'RightUpLeg', 'RightLeg', 'RightFoot', this.ikTarget, this.ikPoleW);

    // 双手轻搭膝侧
    this.ikTarget.set(0.20, seatLocalY + 0.14, 0.28).applyMatrix4(rootMW);
    this.ikPoleW.set(0.45, seatLocalY + 0.32, -0.05).applyMatrix4(rootMW);
    this.solveRemoteTwoBoneIK(r, 'LeftArm', 'LeftForeArm', 'LeftHand', this.ikTarget, this.ikPoleW);

    this.ikTarget.set(-0.20, seatLocalY + 0.14, 0.28).applyMatrix4(rootMW);
    this.ikPoleW.set(-0.45, seatLocalY + 0.32, -0.05).applyMatrix4(rootMW);
    this.solveRemoteTwoBoneIK(r, 'RightArm', 'RightForeArm', 'RightHand', this.ikTarget, this.ikPoleW);
  }

  private switchAnim(r: RemotePlayerRuntime, next: 'idle' | 'walk' | 'run'): void {
    if (r.walkAction) {
      r.walkAction.timeScale = next === 'run' ? 1.55 : 1.0;
    }
    if (r.activeAnim === next) return;
    const prevKey = r.activeAnim === 'idle' ? 'idle' : 'walk';
    const nextKey = next === 'idle' ? 'idle' : 'walk';
    if (prevKey !== nextKey) {
      const fromAct = prevKey === 'idle' ? r.idleAction : r.walkAction;
      const toAct = nextKey === 'idle' ? r.idleAction : r.walkAction;
      if (!toAct) return;
      toAct.reset().setEffectiveWeight(1).play();
      if (fromAct) fromAct.crossFadeTo(toAct, 0.2, true);
    }
    r.activeAnim = next;
  }

  public update(
    dt: number,
    localPos: THREE.Vector3,
    localYaw = 0,
    localVehKind: string | null = null,
    cameraFrustum?: THREE.Frustum
  ): void {
    const safeDt = Math.min(dt, 0.06);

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
    for (let i = this.hitPopups.length - 1; i >= 0; i--) {
      const p = this.hitPopups[i];
      p.life -= safeDt;
      p.sprite.position.y += safeDt * 1.1;
      p.mat.opacity = THREE.MathUtils.clamp(p.life / (p.maxLife * 0.5), 0, 1);
      if (p.life <= 0) {
        this.group.remove(p.sprite);
        p.tex.dispose();
        p.mat.dispose();
        this.hitPopups.splice(i, 1);
      }
    }
    for (let i = this.hitSparks.length - 1; i >= 0; i--) {
      const s = this.hitSparks[i];
      s.life -= safeDt;
      s.vel.y -= 13.5 * safeDt;
      s.mesh.position.addScaledVector(s.vel, safeDt);
      s.mesh.scale.setScalar(Math.max(0.01, s.life / s.maxLife));
      if (s.life <= 0) {
        this.group.remove(s.mesh);
        this.hitSparks.splice(i, 1);
      }
    }

    // 第一阶段：更新全部非乘车玩家（含全部司机），执行速度前向预测且绝不裁剪当前乘坐的司机
    for (const r of this.remotes.values()) {
      if (r.ramCooldown > 0) r.ramCooldown = Math.max(0, r.ramCooldown - safeDt);
      if (r.rideDriverId && (r.rideDriverId === this.localId || this.remotes.has(r.rideDriverId))) {
        continue;
      }

      const dSq = (r.targetPos.x - localPos.x) ** 2 + (r.targetPos.z - localPos.z) ** 2;
      // 带迟滞的视距开关（112m 显示 / 122m 隐藏），彻底消除临界距离处远端玩家闪烁！
      if (r.id === this.ridingDriverId) {
        r.inRangeVisible = true;
      } else if (r.inRangeVisible && dSq > 122 * 122) {
        r.inRangeVisible = false;
      } else if (!r.inRangeVisible && dSq < 112 * 112) {
        r.inRangeVisible = true;
      }
      if (!r.inRangeVisible) {
        if (r.root.visible) r.root.visible = false;
        r.currentPos.copy(r.targetPos);
        continue;
      }

      r.netAge = Math.min(0.4, r.netAge + safeDt);
      // 135ms 连续平滑快照插值 + 指数弹簧跟随：彻底根治旧版在插值/外推间硬切 .set() 导致的「一闪一闪回弹」！
      const nowMs = performance.now();
      const renderTime = nowMs - 135;
      const snaps = r.snapshots;
      let evalYaw = r.targetYaw;
      if (snaps.length >= 2) {
        const lastSnap = snaps[snaps.length - 1];
        if (renderTime <= snaps[0].t) {
          this.tmpPredTarget.set(snaps[0].x, snaps[0].y, snaps[0].z);
          evalYaw = snaps[0].yaw;
        } else if (renderTime <= lastSnap.t) {
          let s0 = snaps[0];
          let s1 = snaps[1];
          for (let si = 0; si < snaps.length - 1; si++) {
            if (renderTime >= snaps[si].t && renderTime <= snaps[si + 1].t) {
              s0 = snaps[si];
              s1 = snaps[si + 1];
              break;
            }
          }
          const span = Math.max(1, s1.t - s0.t);
          const alpha = THREE.MathUtils.clamp((renderTime - s0.t) / span, 0, 1);
          this.tmpPredTarget.set(
            s0.x + (s1.x - s0.x) * alpha,
            s0.y + (s1.y - s0.y) * alpha,
            s0.z + (s1.z - s0.z) * alpha
          );
          evalYaw = s0.yaw + wrapAngle(s1.yaw - s0.yaw) * alpha;
        } else {
          // 轻微网络延迟时做阻尼短时外推（最长 140ms 且平滑衰减，绝不瞬间回拉！）
          const rawExtra = (renderTime - lastSnap.t) * 0.001;
          const dampedExtra = Math.min(0.14, rawExtra) * Math.exp(-rawExtra * 3.5);
          this.tmpPredTarget.set(
            lastSnap.x + r.velX * dampedExtra,
            lastSnap.y,
            lastSnap.z + r.velZ * dampedExtra
          );
          evalYaw = lastSnap.yaw;
        }
      } else {
        this.tmpPredTarget.copy(r.targetPos);
      }

      const prevX = r.currentPos.x;
      const prevZ = r.currentPos.z;
      const followRate = r.vehKind ? 22 : 18;
      const posBlend = 1 - Math.exp(-followRate * safeDt);
      r.currentPos.lerp(this.tmpPredTarget, posBlend);
      const yawBlend = 1 - Math.exp(-16 * safeDt);
      r.currentYaw += wrapAngle(evalYaw - r.currentYaw) * yawBlend;
      const stepDispSpeed = safeDt > 1e-4 ? Math.hypot(r.currentPos.x - prevX, r.currentPos.z - prevZ) / safeDt : 0;
      r.visualSpeed += (Math.max(r.speed, stepDispSpeed) - r.visualSpeed) * Math.min(1, safeDt * 10);

      // 视锥裁剪（镜头身后的远端玩家跳过骨骼动画与渲染，但始终保持位置平滑同步！）
      let inFrustum = true;
      if (cameraFrustum && r.id !== this.ridingDriverId) {
        this.tmpFrustumSphere.center.set(r.currentPos.x, r.currentPos.y + 1.2, r.currentPos.z);
        this.tmpFrustumSphere.radius = r.vehKind ? 4.2 : 2.3;
        inFrustum = cameraFrustum.intersectsSphere(this.tmpFrustumSphere);
      }
      if (r.root.visible !== inFrustum) r.root.visible = inFrustum;

      r.root.position.copy(r.currentPos);
      let hurtPitch = 0;
      if (r.hurtTimer > 0) {
        r.hurtTimer = Math.max(0, r.hurtTimer - safeDt);
        hurtPitch = -Math.sin((r.hurtTimer / 0.42) * Math.PI) * 0.34;
        r.root.position.addScaledVector(r.flinchDir, Math.sin((r.hurtTimer / 0.42) * Math.PI) * 0.16);
      }
      r.root.rotation.set(hurtPitch, r.currentYaw, 0);
      r.shadowDisc.visible = !r.vehKind;

      if (!inFrustum) {
        continue;
      }

      const isCyclingVeh = r.vehKind === 'bike' || r.vehKind === 'scooter';
      const isSittingChair = !r.vehKind && r.pose === 'sitting';
      const enclosedVeh = isEnclosedVeh(r.vehKind);

      if (isCyclingVeh) {
        if (r.vehKind === 'bike') {
          r.pedalPhase += (r.visualSpeed / 0.55) * safeDt;
        }
        r.inIkPose = true;
        if (dSq <= 42 * 42) {
          // 42m 内骑行好友全帧丝滑 IK，告别蹬踏卡顿感！
          this.applyRemoteCyclingPose(r);
          r.animAccum = 0;
        } else if (dSq <= 75 * 75) {
          r.animAccum += safeDt;
          if (r.animAccum >= 0.05) {
            r.animAccum = 0;
            this.applyRemoteCyclingPose(r);
          }
        }
      } else if (isSittingChair) {
        r.inIkPose = true;
        if (dSq <= 55 * 55) {
          r.animAccum += safeDt;
          if (r.animAccum >= 0.12) {
            r.animAccum = 0;
            this.applyRemoteSittingPose(r, 0.48, 0.06);
          }
        }
      } else {
        if (r.inIkPose) {
          this.restoreRemoteRestPose(r);
          r.inIkPose = false;
          r.animAccum = 0.2;
        }
        if (!r.vehKind) {
          // 速度迟滞切换待机/步行/奔跑，防止临界速度抽搐闪烁
          if (r.visualSpeed > 4.6) this.switchAnim(r, 'run');
          else if (r.visualSpeed > 0.30 || (r.activeAnim !== 'idle' && r.visualSpeed > 0.14)) this.switchAnim(r, 'walk');
          else this.switchAnim(r, 'idle');
        } else {
          this.switchAnim(r, 'idle');
        }

        // 42m 内好友全帧流畅骨骼动画，42~75m 适度降频省 CPU
        if (!enclosedVeh && dSq <= 75 * 75) {
          if (dSq <= 42 * 42) {
            r.mixer.update(safeDt + r.animAccum);
            r.animAccum = 0;
          } else {
            r.animAccum += safeDt;
            if (r.animAccum >= 0.05) {
              r.mixer.update(r.animAccum);
              r.animAccum = 0;
            }
          }
        }
      }

      // 远程玩家挥击攻击右臂动作叠加
      if (r.attackTimer > 0) {
        r.attackTimer = Math.max(0, r.attackTimer - safeDt);
        const pt = Math.sin((1 - r.attackTimer / 0.36) * Math.PI);
        const rArm = r.bones.get('RightArm');
        const rArmRq = r.restQuat.get('RightArm');
        if (rArm && rArmRq) {
          this.ikEuler.set(-1.35 * pt, 0.25 * pt, 0);
          rArm.quaternion.copy(rArmRq).multiply(this.ikQExtra.setFromEuler(this.ikEuler));
        }
        const rFore = r.bones.get('RightForeArm');
        const rForeRq = r.restQuat.get('RightForeArm');
        if (rFore && rForeRq) {
          this.ikEuler.set(-0.48 * pt, 0, 0);
          rFore.quaternion.copy(rForeRq).multiply(this.ikQExtra.setFromEuler(this.ikEuler));
        }
      }

      if (r.bubble) {
        r.bubble.timer -= safeDt;
        if (r.bubble.timer <= 0) {
          r.root.remove(r.bubble.sprite);
          r.bubble.tex.dispose();
          r.bubble.mat.dispose();
          r.bubble = null;
        } else if (r.bubble.timer < 0.6) {
          r.bubble.mat.opacity = Math.max(0, r.bubble.timer / 0.6);
        }
      }
    }

    // 第二阶段：严格在司机更新完毕后，将全部同乘乘客刚性吸附至当前帧后座（零滞后、无浮空穿模）
    for (const r of this.remotes.values()) {
      if (r.rideDriverId && r.rideDriverId === this.localId && localVehKind) {
        const enclosed = isEnclosedVeh(localVehKind);
        r.root.visible = !enclosed;
        r.model.visible = !enclosed;
        r.shadowDisc.visible = false;
        if (!enclosed) {
          const off = getSeatLocalOffset(localVehKind, r.seatSlot);
          const sinY = Math.sin(localYaw);
          const cosY = Math.cos(localYaw);
          this.tmpSeatVec.set(
            localPos.x + off.x * cosY + off.z * sinY,
            localPos.y + off.y,
            localPos.z - off.x * sinY + off.z * cosY
          );
          r.currentPos.copy(this.tmpSeatVec);
          r.currentYaw = localYaw;
          r.root.position.copy(r.currentPos);
          r.root.rotation.set(0, r.currentYaw, 0);
          r.inIkPose = true;
          this.applyRemoteSittingPose(r, 0.72, 0.24);
        }
        continue;
      }
      if (r.rideDriverId && this.remotes.has(r.rideDriverId)) {
        const drv = this.remotes.get(r.rideDriverId)!;
        const enclosed = isEnclosedVeh(drv.vehKind);
        r.root.visible = !enclosed && drv.root.visible;
        r.model.visible = !enclosed;
        r.shadowDisc.visible = false;
        if (!enclosed) {
          const off = getSeatLocalOffset(drv.vehKind, r.seatSlot);
          const sinY = Math.sin(drv.currentYaw);
          const cosY = Math.cos(drv.currentYaw);
          this.tmpSeatVec.set(
            drv.currentPos.x + off.x * cosY + off.z * sinY,
            drv.currentPos.y + off.y,
            drv.currentPos.z - off.x * sinY + off.z * cosY
          );
          r.currentPos.copy(this.tmpSeatVec);
          r.currentYaw = drv.currentYaw;
          r.root.position.copy(r.currentPos);
          r.root.rotation.set(0, r.currentYaw, 0);
          if (r.root.visible) {
            r.inIkPose = true;
            this.applyRemoteSittingPose(r, 0.72, 0.24);
          }
        }
      }
    }
  }
}
