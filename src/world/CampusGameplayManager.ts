import * as THREE from 'three';
import type { CampusAudio } from './CampusAudio';

export type MissionId =
  | 'none'
  | 'rush_8am'
  | 'bus_driver'
  | 'photo_tour'
  | 'campus_delivery'
  | 'parcel_express'
  | 'campus_taxi'
  | 'speed_circuit';

export interface MissionCheckpoint {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  requireStop?: boolean;
  done?: boolean;
}

export interface MissionHudState {
  activeId: MissionId;
  title: string;
  objective: string;
  distMeters: number;
  timeLeftSec: number | null;
  progressText: string;
  score: number;
  cash: number;
  topSpeedKmh: number;
  deliveriesDone: number;
  wantedLevel: number;
  wantedMessage: string;
  targetPos: [number, number] | null;
  customTarget: [number, number] | null;
  customDistMeters: number;
  customLabel: string;
}

interface BeaconVisual {
  group: THREE.Group;
  ring: THREE.Mesh;
  pillar: THREE.Mesh;
}

/**
 * 「校园沙盒」核心玩法管理器：
 * - 0 ~ 3 星青春校园保卫处通缉追逐系统（撞倒同学 / 驾车闯入图书馆大厅触发；远离甩脱；被拦停交检讨书）
 * - 3 大校园特色可玩任务（J 键随时切换/开启）：
 *   1. 早八冲刺：90s 内从校巴站冲进图书馆 2F 抢最后一个靠窗座
 *   2. 校巴老司机：驾驶 1 路公交沿泓江西路↔钟灵路准点接送 4 站
 *   3. 校园打卡：集齐 5 大真实地标光环
 * - 3D 发光旋转导航光柱 + 地面光环
 */
export class CampusGameplayManager {
  public readonly group = new THREE.Group();
  public score = 0;
  public cash = 50;
  public topSpeedKmh = 0;
  public deliveriesDone = 0;
  public taxiDone = 0;
  public wantedLevel = 0;
  private wantedPoints = 0;
  public activeMission: MissionId = 'none';
  private speedCamCooldowns = [0, 0, 0];
  private readonly speedCams: { name: string; x: number; z: number }[] = [
    { name: '泓江西路', x: 48.0, z: 122.0 },
    { name: '玉带路医学院', x: 120.0, z: 262.0 },
    { name: '钟灵路东线', x: 238.0, z: 145.0 },
  ];
  private readonly deliveryStops: { label: string; item: string; x: number; z: number }[] = [
    { label: '三山楼广场', item: '冰美式咖啡', x: 368.0, z: 212.0 },
    { label: '药学院广场', item: '实验白大褂', x: 141.0, z: 27.5 },
    { label: '电气院门口', item: '高数真题卷', x: -135.0, z: 130.0 },
    { label: '医学院·玉带路', item: '热烤奶', x: 165.0, z: 254.0 },
    { label: '艺术学院广场', item: '素描纸卷', x: -126.0, z: 38.5 },
    { label: '三岔口校巴站', item: '鸭血粉丝汤', x: 376.0, z: -98.0 },
    { label: '图书馆正门广场', item: '充电宝', x: 2.0, z: 54.0 },
    { label: '计算机学院北门', item: '机械键盘', x: -103.0, z: 206.0 },
    { label: '东湖百草花海', item: '桂花乌龙', x: 210.0, z: -45.0 },
    { label: '图书馆北草坪', item: '手抓饼', x: 0.0, z: -64.0 },
  ];
  private readonly taxiSpots: { label: string; x: number; z: number }[] = [
    { label: '图书馆南站', x: -15.0, z: 118.0 },
    { label: '三山楼南广场', x: 362.0, z: 210.0 },
    { label: '电气学院北口', x: -102.0, z: 124.0 },
    { label: '药学院东广场', x: 141.0, z: 27.5 },
    { label: '艺术学院大道', x: -124.0, z: 38.5 },
    { label: '医学院·玉带路', x: 158.0, z: 256.0 },
    { label: '三岔口校巴站', x: 376.0, z: -98.0 },
    { label: '东湖百草花海', x: 208.0, z: -46.0 },
  ];
  private lastDeliveryIdx = -1;
  private lastTaxiPickupIdx = -1;
  private taxiPhase: 0 | 1 = 0; // 0=接乘客，1=送目的地
  private taxiDest: { label: string; x: number; z: number } | null = null;
  private cachedSampleY: (x: number, z: number) => number = () => 0;
  public onSpeedFlash: (() => void) | null = null;

  public spendCash(amount: number): boolean {
    if (this.cash < amount) return false;
    this.cash -= amount;
    return true;
  }

  private spawnNextDelivery(): MissionCheckpoint {
    let idx = Math.floor(Math.random() * this.deliveryStops.length);
    if (idx === this.lastDeliveryIdx) idx = (idx + 1) % this.deliveryStops.length;
    this.lastDeliveryIdx = idx;
    const d = this.deliveryStops[idx];
    this.timeLeft = 75;
    return {
      id: `dlv_${Date.now()}`,
      label: `送「${d.item}」至 ${d.label}`,
      x: d.x,
      y: this.cachedSampleY(d.x, d.z),
      z: d.z,
      radius: 4.8,
    };
  }

  private spawnNextTaxiOrder(): MissionCheckpoint {
    let pickIdx = Math.floor(Math.random() * this.taxiSpots.length);
    if (pickIdx === this.lastTaxiPickupIdx) pickIdx = (pickIdx + 1) % this.taxiSpots.length;
    this.lastTaxiPickupIdx = pickIdx;
    let destIdx = Math.floor(Math.random() * this.taxiSpots.length);
    if (destIdx === pickIdx) destIdx = (destIdx + 2) % this.taxiSpots.length;
    const pickup = this.taxiSpots[pickIdx];
    this.taxiDest = this.taxiSpots[destIdx];
    this.taxiPhase = 0;
    this.stopHoldTimer = 0;
    this.timeLeft = 70;
    return {
      id: `tx_p_${Date.now()}`,
      label: `开车接同学：${pickup.label}（→ ${this.taxiDest.label}）`,
      x: pickup.x,
      y: this.cachedSampleY(pickup.x, pickup.z),
      z: pickup.z,
      radius: 6.5,
      requireStop: true,
    };
  }

  private checkpoints: MissionCheckpoint[] = [];
  private cpIdx = 0;
  private timeLeft = 0;
  private elapsed = 0;
  private stopHoldTimer = 0;
  private wantedEscapeTimer = 0;
  private dispatchGraceTimer = 0;
  private bustHoldTimer = 0;
  private libraryIntrudeCooldown = 0;
  private hitWantedCooldown = 0;
  private wantedMessage = '';
  public onWantedRaised: ((level: number, prevLevel: number) => void) | null = null;
  private beacons: Map<string, BeaconVisual> = new Map();
  private customWaypoint: { x: number; y: number; z: number; label: string } | null = null;
  private customBeacon: BeaconVisual | null = null;
  private ringGeo = new THREE.TorusGeometry(1.0, 0.08, 8, 32);
  private pillarGeo = new THREE.CylinderGeometry(0.45, 0.85, 22, 16, 1, true);

  constructor(private readonly audio: CampusAudio) {
    this.group.name = 'CampusGameplayBeacons';
    this.ringGeo.rotateX(Math.PI / 2);
    this.pillarGeo.translate(0, 11, 0);
  }

  public clearWanted(): void {
    this.wantedLevel = 0;
    this.wantedPoints = 0;
    this.wantedMessage = '';
    this.wantedEscapeTimer = 0;
    this.bustHoldTimer = 0;
    this.dispatchGraceTimer = 0;
  }

  public addWanted(reason: string, amount = 1): string | null {
    if ((reason === 'hit_npc' || reason === 'pvp_fight' || reason === 'hit_security') && this.hitWantedCooldown > 0) return null;
    if (reason === 'rocket_blast' && this.libraryIntrudeCooldown > 12.2) return null;
    if (reason === 'library_vehicle' && this.libraryIntrudeCooldown > 0) return null;

    if (reason === 'hit_npc' || reason === 'pvp_fight' || reason === 'hit_security') this.hitWantedCooldown = 3.0;
    if (reason === 'library_vehicle') this.libraryIntrudeCooldown = 14.0;
    if (reason === 'rocket_blast') this.libraryIntrudeCooldown = Math.max(this.libraryIntrudeCooldown, 14.0);

    const pointMap: Record<string, number> = {
      speeding: 14,
      library_vehicle: 14,
      witness_alert: 15,
      hit_npc: 16,
      pvp_fight: 18,
      hit_security: 24,
      rocket_blast: 38,
      tank_cannon: 36,
    };
    const gain = amount >= 5 ? amount : (pointMap[reason] ?? 15) * Math.max(1, Math.min(2, amount));
    const prev = this.wantedLevel;
    this.wantedPoints = Math.min(120, this.wantedPoints + gain);
    this.wantedLevel = this.wantedPoints >= 75 ? 3 : this.wantedPoints >= 30 ? 2 : this.wantedPoints >= 10 ? 1 : 0;
    this.wantedEscapeTimer = 0;
    this.dispatchGraceTimer = this.wantedLevel >= 3 ? 20.0 : 15.0;

    if (this.wantedLevel >= 3) {
      this.wantedMessage = '🚨 红色通缉：公安特警持枪围捕！';
    } else if (this.wantedLevel === 2) {
      this.wantedMessage =
        reason === 'tank_cannon'
          ? '保卫处强制制服：校园内轰鸣坦克主炮！'
          : reason === 'rocket_blast'
            ? '保卫处强制制服：校内发射爆炸物！'
            : reason === 'hit_security'
              ? '保卫处强制制服：暴力抗拒执勤！'
              : '保卫处强制制服：连续斗殴闹事！';
    } else {
      this.wantedMessage =
        reason === 'hit_npc'
          ? '保卫处抓捕：校园撞人（请配合检查）'
          : reason === 'pvp_fight'
            ? '保卫处抓捕：校内斗殴滋事！'
            : reason === 'witness_alert'
              ? '保卫处抓捕：接师生报警有人闹事！'
              : reason === 'speeding'
                ? '保卫处抓捕：校内严重超速飙车！'
                : '保卫处抓捕：严禁骑车/驾车驶入图书馆大厅！';
    }

    if (this.wantedLevel > prev) {
      if (this.wantedLevel >= 3) this.audio.playRedAlertSiren();
      else this.audio.playSecuritySiren();
    }
    this.onWantedRaised?.(this.wantedLevel, prev);
    return `★${this.wantedLevel} ${this.wantedMessage}`;
  }

  public setCustomWaypoint(x: number, z: number, sampleY: (x: number, z: number) => number, label = '地图导航点'): void {
    this.clearCustomWaypoint();
    const y = sampleY(x, z);
    this.customWaypoint = { x, y, z, label };
    const group = new THREE.Group();
    group.position.set(x, y + 0.1, z);
    const ring = new THREE.Mesh(
      this.ringGeo,
      new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.92 })
    );
    ring.scale.setScalar(3.8);
    const pillar = new THREE.Mesh(
      this.pillarGeo,
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    pillar.scale.set(2.2, 2.4, 2.2);
    group.add(ring, pillar);
    this.group.add(group);
    this.customBeacon = { group, ring, pillar };
  }

  public clearCustomWaypoint(): void {
    this.customWaypoint = null;
    if (this.customBeacon) {
      this.group.remove(this.customBeacon.group);
      this.customBeacon = null;
    }
  }

  public isNpcTalkAllowed(): boolean {
    // 当前仅在后续明确需要 NPC 对话的剧情/跑腿任务阶段开放打招呼，自由漫游不再弹出随机打招呼提示
    return false;
  }

  public getCustomWaypoint(): { x: number; z: number; label: string } | null {
    return this.customWaypoint
      ? { x: this.customWaypoint.x, z: this.customWaypoint.z, label: this.customWaypoint.label }
      : null;
  }

  private clearBeacons(): void {
    for (const b of this.beacons.values()) {
      this.group.remove(b.group);
    }
    this.beacons.clear();
  }

  private spawnBeacon(cp: MissionCheckpoint, colorHex: number): void {
    const group = new THREE.Group();
    group.position.set(cp.x, cp.y + 0.08, cp.z);

    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.86,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.scale.setScalar(cp.radius);

    const pillarMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pillar = new THREE.Mesh(this.pillarGeo, pillarMat);
    pillar.scale.set(cp.radius * 0.65, 1, cp.radius * 0.65);

    group.add(ring, pillar);
    this.group.add(group);
    this.beacons.set(cp.id, { group, ring, pillar });
  }

  private rebuildBeacons(): void {
    this.clearBeacons();
    if (this.activeMission === 'photo_tour') {
      for (const cp of this.checkpoints) {
        if (!cp.done) this.spawnBeacon(cp, 0x22d3ee);
      }
    } else if (this.activeMission !== 'none') {
      const cur = this.checkpoints[this.cpIdx];
      if (cur) {
        const beaconColor =
          this.activeMission === 'bus_driver' || this.activeMission === 'parcel_express'
            ? 0x22c55e
            : this.activeMission === 'campus_taxi'
              ? 0x38bdf8
              : this.activeMission === 'speed_circuit'
                ? 0xf43f5e
                : 0xfbbf24;
        this.spawnBeacon(cur, beaconColor);
      }
    }
  }

  public cycleMission(
    sampleGroundY: (x: number, z: number) => number,
    callbacks: {
      onTeleportPlayer: (x: number, y: number, z: number, yaw: number) => void;
      onBoardShuttle: () => void;
      onToast: (msg: string) => void;
    }
  ): void {
    const order: MissionId[] = [
      'campus_delivery',
      'parcel_express',
      'campus_taxi',
      'speed_circuit',
      'rush_8am',
      'bus_driver',
      'photo_tour',
      'none',
    ];
    const next = order[(order.indexOf(this.activeMission) + 1) % order.length];
    this.startMission(next, sampleGroundY, callbacks);
  }

  public startMission(
    id: MissionId,
    sampleGroundY: (x: number, z: number) => number,
    callbacks: {
      onTeleportPlayer: (x: number, y: number, z: number, yaw: number) => void;
      onBoardShuttle: () => void;
      onToast: (msg: string) => void;
    }
  ): void {
    this.activeMission = id;
    this.cachedSampleY = sampleGroundY;
    this.cpIdx = 0;
    this.stopHoldTimer = 0;
    this.elapsed = 0;
    this.checkpoints = [];

    if (id === 'none') {
      this.clearBeacons();
      callbacks.onToast('已退出当前任务，回到自由漫游模式');
      return;
    }

    if (id === 'rush_8am') {
      this.timeLeft = 90;
      this.checkpoints = [
        { id: 'r1', label: '礼仪南引道', x: 18.5, y: sampleGroundY(18.5, 92.0), z: 92.0, radius: 3.4 },
        { id: 'r2', label: '图书馆正门大台阶', x: 0.5, y: 0.0, z: 36.0, radius: 3.8 },
        { id: 'r3', label: '1F 刷卡门禁大厅', x: 0.5, y: 2.05, z: -6.5, radius: 3.2 },
        { id: 'r4', label: '2F 西侧靠窗阅览座', x: -13.4, y: 6.05, z: -22.0, radius: 2.8 },
      ];
      callbacks.onTeleportPlayer(-13.5, sampleGroundY(-13.5, 112.0), 112.0, -0.2);
      callbacks.onToast('【早八冲刺】90 秒内抢单车或奔跑冲上图书馆 2F 抢靠窗座！');
    } else if (id === 'bus_driver') {
      this.timeLeft = 180;
      this.checkpoints = [
        { id: 'b1', label: '图书馆南站', x: -16.6, y: sampleGroundY(-16.6, 124.2), z: 124.2, radius: 5.5, requireStop: true },
        { id: 'b2', label: '药学院东口', x: 110.1, y: sampleGroundY(110.1, 107.8), z: 107.8, radius: 5.5, requireStop: true },
        { id: 'b3', label: '钟灵路北口', x: 205.5, y: sampleGroundY(205.5, -24.0), z: -24.0, radius: 5.5, requireStop: true },
        { id: 'b4', label: '图书馆北站', x: -14.4, y: sampleGroundY(-14.4, 117.8), z: 117.8, radius: 5.5, requireStop: true },
      ];
      callbacks.onBoardShuttle();
      callbacks.onToast('【校巴老司机】驾驶 1 路公交沿泓江西路↔钟灵路，在绿色站圈内停稳 1.5s 上下客！');
    } else if (id === 'photo_tour') {
      this.timeLeft = 0;
      this.checkpoints = [
        { id: 'p1', label: '图书馆正门大广场', x: 0.5, y: 0.0, z: 48.0, radius: 3.6 },
        { id: 'p2', label: '北草坪地标', x: 0.0, y: sampleGroundY(0.0, -64.0), z: -64.0, radius: 3.6 },
        { id: 'p3', label: '东湖中桥', x: 98.2, y: -2.4, z: -9.2, radius: 3.6 },
        { id: 'p4', label: '艺术学院广场', x: -128.0, y: sampleGroundY(-128.0, 38.5), z: 38.5, radius: 3.8 },
        { id: 'p5', label: '药学院广场', x: 141.0, y: sampleGroundY(141.0, 27.5), z: 27.5, radius: 3.8 },
      ];
      callbacks.onToast('【校园打卡】自由前往 5 个青色光环打卡全部校园地标（总赏 ¥220）！');
    } else if (id === 'campus_delivery') {
      const firstOrder = this.spawnNextDelivery();
      this.checkpoints = [firstOrder];
      callbacks.onToast(`【校园闪送】接单成功！限时 75s ${firstOrder.label}（¥40~80/单，建议骑小电驴！）`);
    } else if (id === 'parcel_express') {
      this.timeLeft = 150;
      this.checkpoints = [
        { id: 'pe1', label: '三山楼南广场包裹', x: 368.0, y: sampleGroundY(368.0, 212.0), z: 212.0, radius: 5.5 },
        { id: 'pe2', label: '电气学院南门包裹', x: -104.0, y: sampleGroundY(-104.0, 184.0), z: 184.0, radius: 5.5 },
        { id: 'pe3', label: '药学院东广场包裹', x: 144.0, y: sampleGroundY(144.0, 27.0), z: 27.0, radius: 5.5 },
        { id: 'pe4', label: '东湖观景亭包裹', x: 176.0, y: sampleGroundY(176.0, -32.0), z: -32.0, radius: 5.5 },
      ];
      callbacks.onToast('【驿站加急快递】150s 内送完 4 处大件包裹，每件 ¥45 + 全满奖 ¥80（共 ¥260）！');
    } else if (id === 'campus_taxi') {
      const firstTaxi = this.spawnNextTaxiOrder();
      this.checkpoints = [firstTaxi];
      callbacks.onToast(`【校园顺风车】已派单！驾车前往接送同学（¥65~115/单）：${firstTaxi.label}`);
    } else if (id === 'speed_circuit') {
      this.timeLeft = 120;
      this.checkpoints = [
        { id: 'sc1', label: '泓江西路东门', x: 55.0, y: sampleGroundY(55.0, 122.0), z: 122.0, radius: 7.5 },
        { id: 'sc2', label: '钟灵路南门', x: 198.0, y: sampleGroundY(198.0, 122.0), z: 122.0, radius: 7.5 },
        { id: 'sc3', label: '三山楼路口', x: 348.0, y: sampleGroundY(348.0, 206.0), z: 206.0, radius: 7.5 },
        { id: 'sc4', label: '玉带路医学院', x: 150.0, y: sampleGroundY(150.0, 258.0), z: 258.0, radius: 7.5 },
        { id: 'sc5', label: '电气院西路', x: -96.0, y: sampleGroundY(-96.0, 122.0), z: 122.0, radius: 7.5 },
        { id: 'sc6', label: '图书馆南广场终点', x: -12.0, y: sampleGroundY(-12.0, 118.0), z: 118.0, radius: 7.5 },
      ];
      callbacks.onToast('【环校竞速赛】120s 穿越 6 道红光赛道门！金杯 ¥320 / 银杯 ¥240 / 完赛 ¥170！');
    }

    this.rebuildBeacons();
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerSpeed: number,
    isInVehicle: boolean,
    patrolPos: THREE.Vector3 | null,
    callbacks: {
      onBusted: (caughtStars: number) => void;
      onToast: (msg: string) => void;
      onWantedEscaped?: (stars: number) => void;
      onMissionComplete?: (evt: {
        missionName: string;
        detail: string;
        cashGain: number;
        scoreGain: number;
        totalCash: number;
        totalScore: number;
      }) => void;
    },
    nearestSecurityDist = Infinity
  ): MissionHudState {
    const safeDt = Math.min(dt, 0.08);
    this.elapsed += safeDt;
    if (this.hitWantedCooldown > 0) this.hitWantedCooldown -= safeDt;
    if (this.libraryIntrudeCooldown > 0) this.libraryIntrudeCooldown -= safeDt;
    if (this.dispatchGraceTimer > 0) this.dispatchGraceTimer -= safeDt;

    // 旋转所有 3D 任务光环与紫色自定义导航光柱
    for (const b of this.beacons.values()) {
      b.ring.rotation.z += safeDt * 1.4;
      const pulse = 0.14 + Math.sin(this.elapsed * 3.5) * 0.05;
      (b.pillar.material as THREE.MeshBasicMaterial).opacity = pulse;
    }
    let customDistMeters = 0;
    if (this.customWaypoint && this.customBeacon) {
      this.customBeacon.ring.rotation.z -= safeDt * 1.8;
      (this.customBeacon.pillar.material as THREE.MeshBasicMaterial).opacity =
        0.18 + Math.sin(this.elapsed * 4.0) * 0.07;
      customDistMeters = Math.round(
        Math.hypot(playerPos.x - this.customWaypoint.x, playerPos.z - this.customWaypoint.z)
      );
      if (customDistMeters < 7.5) {
        const lbl = this.customWaypoint.label;
        this.clearCustomWaypoint();
        this.audio.playCheckpointBeep();
        callbacks.onToast(`已抵达导航目标：${lbl}！`);
      }
    }

    // 1. 驾车/骑车闯入图书馆 1F 大厅检测（+1 星）
    if (
      isInVehicle &&
      playerPos.x > -34 &&
      playerPos.x < 36 &&
      playerPos.z > -38 &&
      playerPos.z < -2 &&
      playerPos.y > 1.4 &&
      playerPos.y < 5.0
    ) {
      const msg = this.addWanted('library_vehicle', 1);
      if (msg) callbacks.onToast(msg);
    }

    // 1.1 校园 3 处超速测速抓拍杆（限速 30 km/h；≥ 55 km/h 直接触发保卫处 ★1）
    const speedKmh = Math.round(playerSpeed * 3.6);
    for (let i = 0; i < this.speedCams.length; i++) {
      if (this.speedCamCooldowns[i] > 0) this.speedCamCooldowns[i] -= safeDt;
      if (!isInVehicle || this.speedCamCooldowns[i] > 0 || speedKmh <= 30) continue;
      const sc = this.speedCams[i];
      if (Math.hypot(playerPos.x - sc.x, playerPos.z - sc.z) < 8.5) {
        this.speedCamCooldowns[i] = 10.0;
        const isRecord = speedKmh > this.topSpeedKmh;
        if (isRecord) this.topSpeedKmh = speedKmh;
        this.audio.playShutter();
        this.onSpeedFlash?.();
        if (speedKmh >= 55) {
          const wMsg = this.addWanted('speeding', 1);
          callbacks.onToast(`📸 ${sc.name}测速抓拍 ${speedKmh} km/h（严重超速！）${isRecord ? ' · 新纪录！' : ''}${wMsg ? ' ' + wMsg : ''}`);
        } else {
          callbacks.onToast(`📸 ${sc.name}测速抓拍 ${speedKmh} km/h（限速 30）${isRecord ? ' · 刷新极速纪录！' : ''}`);
        }
      }
    }

    // 2. 保卫处通缉追逐判定（巡逻车 + 现场保安双线拦截，15s 出警响应保护期内绝不自动消星）
    if (this.wantedLevel > 0) {
      const patrolDist = patrolPos
        ? Math.hypot(playerPos.x - patrolPos.x, playerPos.z - patrolPos.z)
        : Infinity;
      const isFarFromAll = patrolDist > 48 && nearestSecurityDist > 42;
      if (this.dispatchGraceTimer <= 0 && isFarFromAll) {
        this.wantedEscapeTimer += safeDt;
        this.bustHoldTimer = 0;
        const needEscapeSec = this.wantedLevel >= 3 ? 18.0 : 12.0;
        if (this.wantedEscapeTimer >= needEscapeSec) {
          const escapedStars = this.wantedLevel;
          this.clearWanted();
          const bonus = escapedStars >= 3 ? 300 : 100;
          this.score += bonus;
          callbacks.onToast(
            escapedStars >= 3
              ? `🎉 竟在公安特警围捕下成功脱身！+${bonus} 校园声望`
              : `已摆脱保卫处追查！+${bonus} 校园声望`
          );
          callbacks.onWantedEscaped?.(escapedStars);
        }
      } else {
        if (isFarFromAll) {
          this.wantedEscapeTimer = 0;
          this.bustHoldTimer = Math.max(0, this.bustHoldTimer - safeDt);
        } else {
          this.wantedEscapeTimer = 0;
          const caughtByCar =
            patrolPos !== null &&
            Math.abs(playerPos.y - patrolPos.y) < 3.2 &&
            patrolDist < 6.5 &&
            playerSpeed < 4.2;
          const caughtByGuard = nearestSecurityDist < (this.wantedLevel >= 3 ? 2.1 : 2.6);
          if (caughtByCar || caughtByGuard) {
            this.bustHoldTimer += safeDt;
            if (this.bustHoldTimer >= 1.8) {
              const caughtStars = Math.max(1, this.wantedLevel);
              this.clearWanted();
              this.score = Math.max(0, this.score - 50);
              this.audio.playBustedSound();
              callbacks.onToast('被保卫处拦下教育！需写 500 字校园文明检讨书（-50 积分）');
              callbacks.onBusted(caughtStars);
            }
          } else {
            this.bustHoldTimer = Math.max(0, this.bustHoldTimer - safeDt);
          }
        }
      }
    }

    // 3. 任务进度更新
    let title = '';
    let objective = '';
    let distMeters = 0;
    let timeLeftSec: number | null = null;
    let progressText = '';
    let targetPos: [number, number] | null = null;

    if (this.activeMission === 'rush_8am') {
      title = '早八冲刺 · 抢 2F 靠窗座';
      this.timeLeft -= safeDt;
      timeLeftSec = Math.max(0, Math.ceil(this.timeLeft));
      if (this.timeLeft <= 0) {
        callbacks.onToast('早八迟到啦！靠窗座被学霸抢走了~');
        this.activeMission = 'none';
        this.clearBeacons();
      } else {
        const cp = this.checkpoints[this.cpIdx];
        if (cp) {
          targetPos = [cp.x, cp.z];
          distMeters = Math.round(Math.hypot(playerPos.x - cp.x, playerPos.z - cp.z));
          objective = `前往：${cp.label}`;
          progressText = `${this.cpIdx + 1}/${this.checkpoints.length}`;
          if (distMeters <= cp.radius && Math.abs(playerPos.y - cp.y) < 3.2) {
            this.audio.playCheckpointBeep();
            this.cpIdx++;
            if (this.cpIdx >= this.checkpoints.length) {
              const used = 90 - this.timeLeft;
              const rank = used < 35 ? 'S' : used < 55 ? 'A' : 'B';
              const cashGain = rank === 'S' ? 120 : rank === 'A' ? 90 : 65;
              this.cash += cashGain;
              this.score += 300;
              this.audio.playMissionSuccess();
              callbacks.onToast(`成功抢座！用时 ${used.toFixed(1)}s · 评级 ${rank} · +¥${cashGain} · +300 积分`);
              callbacks.onMissionComplete?.({
                missionName: '早八冲刺',
                detail: `用时 ${used.toFixed(1)}s · ${rank}级`,
                cashGain,
                scoreGain: 300,
                totalCash: this.cash,
                totalScore: this.score,
              });
              this.activeMission = 'none';
              this.clearBeacons();
            } else {
              this.rebuildBeacons();
            }
          }
        }
      }
    } else if (this.activeMission === 'bus_driver') {
      title = '校巴老司机 · 1 路准点接送';
      this.timeLeft -= safeDt;
      timeLeftSec = Math.max(0, Math.ceil(this.timeLeft));
      if (this.timeLeft <= 0) {
        callbacks.onToast('本趟校巴运营时间结束！');
        this.activeMission = 'none';
        this.clearBeacons();
      } else {
        const cp = this.checkpoints[this.cpIdx];
        if (cp) {
          targetPos = [cp.x, cp.z];
          distMeters = Math.round(Math.hypot(playerPos.x - cp.x, playerPos.z - cp.z));
          objective = distMeters <= cp.radius ? `停稳上下客 (${this.stopHoldTimer.toFixed(1)}/1.5s)` : `驶向：${cp.label}`;
          progressText = `${this.cpIdx + 1}/${this.checkpoints.length}`;
          if (distMeters <= cp.radius && playerSpeed < 1.5 && isInVehicle) {
            this.stopHoldTimer += safeDt;
            if (this.stopHoldTimer >= 1.5) {
              this.stopHoldTimer = 0;
              this.cash += 35;
              this.score += 150;
              this.audio.playCheckpointBeep();
              callbacks.onToast(`${cp.label} 上下客完成！+¥35 · +150 积分`);
              this.cpIdx++;
              if (this.cpIdx >= this.checkpoints.length) {
                this.cash += 100;
                this.score += 200;
                this.audio.playMissionSuccess();
                callbacks.onToast('循环 1 路全程准点完成！额外奖励 +¥100 · +200 积分（总计 ¥240）');
                callbacks.onMissionComplete?.({
                  missionName: '校巴老司机',
                  detail: '1路准点全程',
                  cashGain: 240,
                  scoreGain: 800,
                  totalCash: this.cash,
                  totalScore: this.score,
                });
                this.activeMission = 'none';
                this.clearBeacons();
              } else {
                this.rebuildBeacons();
              }
            }
          } else {
            this.stopHoldTimer = Math.max(0, this.stopHoldTimer - safeDt * 0.5);
          }
        }
      }
    } else if (this.activeMission === 'photo_tour') {
      title = '校园打卡 · 5 大实景地标';
      const doneCount = this.checkpoints.filter((c) => c.done).length;
      progressText = `${doneCount}/${this.checkpoints.length}`;
      let bestDist = Infinity;
      let nearest: MissionCheckpoint | null = null;
      for (const cp of this.checkpoints) {
        if (cp.done) continue;
        const d = Math.hypot(playerPos.x - cp.x, playerPos.z - cp.z);
        if (d < bestDist) {
          bestDist = d;
          nearest = cp;
        }
        if (d <= cp.radius && Math.abs(playerPos.y - cp.y) < 3.5) {
          cp.done = true;
          this.cash += 25;
          this.score += 100;
          this.audio.playCheckpointBeep();
          callbacks.onToast(`已打卡「${cp.label}」！+¥25 · +100 积分`);
          this.rebuildBeacons();
        }
      }
      if (this.checkpoints.every((c) => c.done)) {
        this.cash += 95;
        this.score += 300;
        this.audio.playMissionSuccess();
        callbacks.onToast('全部 5 大校园地标打卡圆满完成！+¥95 · +300 积分（总计 ¥220）');
        callbacks.onMissionComplete?.({
          missionName: '校园打卡',
          detail: '5大地标全满',
          cashGain: 220,
          scoreGain: 800,
          totalCash: this.cash,
          totalScore: this.score,
        });
        this.activeMission = 'none';
        this.clearBeacons();
      } else if (nearest) {
        targetPos = [nearest.x, nearest.z];
        distMeters = Math.round(bestDist);
        objective = `最近地标：${nearest.label}`;
      }
    } else if (this.activeMission === 'campus_delivery') {
      title = '校园闪送 · 校园外卖王';
      this.timeLeft -= safeDt;
      timeLeftSec = Math.max(0, Math.ceil(this.timeLeft));
      if (this.timeLeft <= 0) {
        callbacks.onToast('外卖超时退单啦！已自动为你派发新订单~');
        this.checkpoints = [this.spawnNextDelivery()];
        this.cpIdx = 0;
        this.rebuildBeacons();
      } else {
        const cp = this.checkpoints[0];
        if (cp) {
          targetPos = [cp.x, cp.z];
          distMeters = Math.round(Math.hypot(playerPos.x - cp.x, playerPos.z - cp.z));
          objective = cp.label;
          progressText = `已完成 ${this.deliveriesDone} 单`;
          if (distMeters <= cp.radius && Math.abs(playerPos.y - cp.y) < 4.5) {
            this.deliveriesDone++;
            const rewardCash = 40 + Math.min(40, (this.deliveriesDone - 1) * 10);
            this.cash += rewardCash;
            this.score += 120;
            this.audio.playMissionSuccess();
            const nextOrder = this.spawnNextDelivery();
            this.checkpoints = [nextOrder];
            this.rebuildBeacons();
            callbacks.onToast(`闪送送达！+¥${rewardCash} 饭卡余额 · +120 积分 · 新单：${nextOrder.label}`);
            callbacks.onMissionComplete?.({
              missionName: '校园闪送外卖',
              detail: `第 ${this.deliveriesDone} 单`,
              cashGain: rewardCash,
              scoreGain: 120,
              totalCash: this.cash,
              totalScore: this.score,
            });
          }
        }
      }
    } else if (this.activeMission === 'parcel_express') {
      title = '驿站加急快递 · 4 站连送';
      this.timeLeft -= safeDt;
      timeLeftSec = Math.max(0, Math.ceil(this.timeLeft));
      if (this.timeLeft <= 0) {
        callbacks.onToast('加急快递超时啦！下次骑小电驴或开车更快~');
        this.activeMission = 'none';
        this.clearBeacons();
      } else {
        const cp = this.checkpoints[this.cpIdx];
        if (cp) {
          targetPos = [cp.x, cp.z];
          distMeters = Math.round(Math.hypot(playerPos.x - cp.x, playerPos.z - cp.z));
          objective = `投递：${cp.label}`;
          progressText = `${this.cpIdx + 1}/${this.checkpoints.length}`;
          if (distMeters <= cp.radius && Math.abs(playerPos.y - cp.y) < 4.5) {
            this.cash += 45;
            this.score += 120;
            this.audio.playCheckpointBeep();
            callbacks.onToast(`📦 ${cp.label} 已签收！+¥45 · +120 积分`);
            this.cpIdx++;
            if (this.cpIdx >= this.checkpoints.length) {
              this.cash += 80;
              this.score += 170;
              this.audio.playMissionSuccess();
              callbacks.onToast('加急快递全部准时签收！额外奖 +¥80（本轮共 ¥260）');
              callbacks.onMissionComplete?.({
                missionName: '驿站加急快递',
                detail: '4站全准点',
                cashGain: 260,
                scoreGain: 650,
                totalCash: this.cash,
                totalScore: this.score,
              });
              this.activeMission = 'none';
              this.clearBeacons();
            } else {
              this.rebuildBeacons();
            }
          }
        }
      }
    } else if (this.activeMission === 'campus_taxi') {
      title = '校园顺风车 · 接送赚外快';
      this.timeLeft -= safeDt;
      timeLeftSec = Math.max(0, Math.ceil(this.timeLeft));
      if (this.timeLeft <= 0) {
        callbacks.onToast('乘客等不及取消订单了！已自动为你重新派单~');
        this.checkpoints = [this.spawnNextTaxiOrder()];
        this.cpIdx = 0;
        this.rebuildBeacons();
      } else {
        const cp = this.checkpoints[0];
        if (cp) {
          targetPos = [cp.x, cp.z];
          distMeters = Math.round(Math.hypot(playerPos.x - cp.x, playerPos.z - cp.z));
          if (!isInVehicle && distMeters <= cp.radius) {
            objective = '请先上车再接送乘客（按 F）';
          } else if (distMeters <= cp.radius) {
            objective = `${this.taxiPhase === 0 ? '停车接人' : '停车下客'} (${this.stopHoldTimer.toFixed(1)}/1.0s)`;
          } else {
            objective = cp.label;
          }
          progressText = `已接送 ${this.taxiDone} 单`;
          if (isInVehicle && distMeters <= cp.radius && playerSpeed < 2.5 && Math.abs(playerPos.y - cp.y) < 4.5) {
            this.stopHoldTimer += safeDt;
            if (this.stopHoldTimer >= 1.0) {
              this.stopHoldTimer = 0;
              if (this.taxiPhase === 0 && this.taxiDest) {
                this.taxiPhase = 1;
                this.timeLeft = 80;
                const d = this.taxiDest;
                this.checkpoints = [{
                  id: `tx_d_${Date.now()}`,
                  label: `送同学抵达：${d.label}`,
                  x: d.x,
                  y: this.cachedSampleY(d.x, d.z),
                  z: d.z,
                  radius: 6.8,
                  requireStop: true,
                }];
                this.audio.playCheckpointBeep();
                this.rebuildBeacons();
                callbacks.onToast(`乘客已上车！请送往「${d.label}」`);
              } else {
                this.taxiDone++;
                const rewardCash = 65 + Math.min(50, (this.taxiDone - 1) * 10);
                this.cash += rewardCash;
                this.score += 180;
                this.audio.playMissionSuccess();
                const nextTaxi = this.spawnNextTaxiOrder();
                this.checkpoints = [nextTaxi];
                this.rebuildBeacons();
                callbacks.onToast(`顺风车送达！车费 +¥${rewardCash} · +180 积分 · 新单：${nextTaxi.label}`);
                callbacks.onMissionComplete?.({
                  missionName: '校园顺风车',
                  detail: `第 ${this.taxiDone} 单`,
                  cashGain: rewardCash,
                  scoreGain: 180,
                  totalCash: this.cash,
                  totalScore: this.score,
                });
              }
            }
          } else {
            this.stopHoldTimer = Math.max(0, this.stopHoldTimer - safeDt * 0.6);
          }
        }
      }
    } else if (this.activeMission === 'speed_circuit') {
      title = '环校竞速赛 · 6 门冲刺';
      this.timeLeft -= safeDt;
      timeLeftSec = Math.max(0, Math.ceil(this.timeLeft));
      if (this.timeLeft <= 0) {
        callbacks.onToast('环校竞速超时！换辆跑车或小电驴再来挑战吧~');
        this.activeMission = 'none';
        this.clearBeacons();
      } else {
        const cp = this.checkpoints[this.cpIdx];
        if (cp) {
          targetPos = [cp.x, cp.z];
          distMeters = Math.round(Math.hypot(playerPos.x - cp.x, playerPos.z - cp.z));
          objective = isInVehicle ? `疾驰穿过：${cp.label}` : `需驾车/骑行穿过：${cp.label}`;
          progressText = `${this.cpIdx + 1}/${this.checkpoints.length}`;
          if (isInVehicle && distMeters <= cp.radius && Math.abs(playerPos.y - cp.y) < 5.0) {
            this.audio.playCheckpointBeep();
            this.cpIdx++;
            if (this.cpIdx >= this.checkpoints.length) {
              const used = 120 - this.timeLeft;
              const tier = used < 75 ? '金杯' : used < 95 ? '银杯' : '完赛';
              const cashGain = used < 75 ? 320 : used < 95 ? 240 : 170;
              this.cash += cashGain;
              this.score += 750;
              this.audio.playMissionSuccess();
              callbacks.onToast(`🏁 环校竞速${tier}！用时 ${used.toFixed(1)}s · +¥${cashGain} · +750 积分`);
              callbacks.onMissionComplete?.({
                missionName: '环校竞速赛',
                detail: `${tier} ${used.toFixed(1)}s`,
                cashGain,
                scoreGain: 750,
                totalCash: this.cash,
                totalScore: this.score,
              });
              this.activeMission = 'none';
              this.clearBeacons();
            } else {
              this.rebuildBeacons();
            }
          }
        }
      }
    }

    return {
      activeId: this.activeMission,
      title,
      objective,
      distMeters,
      timeLeftSec,
      progressText,
      score: this.score,
      cash: this.cash,
      topSpeedKmh: this.topSpeedKmh,
      deliveriesDone: this.deliveriesDone,
      wantedLevel: this.wantedLevel,
      wantedMessage: this.wantedMessage,
      targetPos,
      customTarget: this.customWaypoint ? [this.customWaypoint.x, this.customWaypoint.z] : null,
      customDistMeters,
      customLabel: this.customWaypoint?.label ?? '',
    };
  }
}
