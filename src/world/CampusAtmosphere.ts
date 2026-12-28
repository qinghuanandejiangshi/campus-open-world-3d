import * as THREE from 'three';
import type { QualityTier } from './VisualPolish';

interface PetalState {
  ox: number;
  y: number;
  oz: number;
  fallSpeed: number;
  swayPhase: number;
  rotSpeedX: number;
  rotSpeedY: number;
  rx: number;
  ry: number;
  scale: number;
}

interface SunMoteState {
  ox: number;
  y: number;
  oz: number;
  phase: number;
  speed: number;
}

interface BirdState {
  group: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  centerX: number;
  centerZ: number;
  radius: number;
  altitude: number;
  angle: number;
  speed: number;
  flapPhase: number;
}

export type WeatherVisualMode = 'clear' | 'rain' | 'blossom';

interface RainDrop {
  ox: number;
  y: number;
  oz: number;
  speed: number;
}

/**
 * 青春校园校园生态氛围系统：
 * - 260 片随微风缓缓旋落的红梅花瓣（梅花飘雪模式下放大增强）
 * - 900 条 3D 斜落雨丝粒子（江南烟雨模式跟随玩家周围 56m×56m 实时下落）
 * - 10 只绕东湖与图书馆高空盘旋扇翅滑翔的校园飞鸟
 */
export class CampusAtmosphere {
  public readonly group = new THREE.Group();
  private petalInst: THREE.InstancedMesh;
  private petalMat: THREE.MeshBasicMaterial;
  private petalAccum = 0;
  private petals: PetalState[] = [];
  private sunMotesInst: THREE.InstancedMesh;
  private sunMotes: SunMoteState[] = [];
  private rainInst: THREE.InstancedMesh;
  private rainDrops: RainDrop[] = [];
  private weather: WeatherVisualMode = 'clear';
  private qualityLevel: QualityTier = 'medium';
  private lowPerfMode = false;
  private birds: BirdState[] = [];
  private dummy = new THREE.Object3D();

  constructor() {
    this.group.name = 'CampusAtmosphere';

    // 1. 640 片围绕玩家动态循环的樱花/梅花花瓣雨（单次 DrawCall；流畅档完全关闭，极高档满载 640 片）
    const petalCount = 640;
    const petalGeo = new THREE.CircleGeometry(0.105, 5);
    petalGeo.scale(1.25, 0.72, 1.0);
    const petalMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.90,
      depthWrite: false,
    });
    this.petalMat = petalMat;
    this.petalInst = new THREE.InstancedMesh(petalGeo, petalMat, petalCount);
    this.petalInst.frustumCulled = false;
    const colors = [
      new THREE.Color(0xffb7c5),
      new THREE.Color(0xf47292),
      new THREE.Color(0xffd6e0),
      new THREE.Color(0xffeaf0),
    ];

    for (let i = 0; i < petalCount; i++) {
      this.petals.push({
        ox: (Math.random() - 0.5) * 76,
        y: 0.5 + Math.random() * 19.0,
        oz: (Math.random() - 0.5) * 76,
        fallSpeed: 0.72 + Math.random() * 0.85,
        swayPhase: Math.random() * Math.PI * 2,
        rotSpeedX: (Math.random() - 0.5) * 3.4,
        rotSpeedY: (Math.random() - 0.5) * 3.8,
        rx: Math.random() * Math.PI * 2,
        ry: Math.random() * Math.PI * 2,
        scale: 0.72 + Math.random() * 0.92,
      });
      this.petalInst.setColorAt(i, colors[i % colors.length]);
    }
    if (this.petalInst.instanceColor) this.petalInst.instanceColor.needsUpdate = true;
    this.petalInst.count = 240;
    this.group.add(this.petalInst);

    // 1.05 180 颗暖金阳光微尘光斑（仅「极高」档晴天开启，单次 DrawCall）
    const moteCount = 180;
    const moteGeo = new THREE.PlaneGeometry(0.11, 0.11);
    const moteMat = new THREE.MeshBasicMaterial({
      color: 0xfff3c4,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sunMotesInst = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
    this.sunMotesInst.name = 'UltraSunMotes';
    this.sunMotesInst.visible = false;
    this.sunMotesInst.frustumCulled = false;
    for (let i = 0; i < moteCount; i++) {
      this.sunMotes.push({
        ox: (Math.random() - 0.5) * 52,
        y: 0.8 + Math.random() * 9.5,
        oz: (Math.random() - 0.5) * 52,
        phase: Math.random() * Math.PI * 2,
        speed: 0.35 + Math.random() * 0.55,
      });
    }
    this.group.add(this.sunMotesInst);

    // 1.1 900 条 3D 斜落雨丝（江南烟雨模式跟随玩家周围 56m×56m）
    const rainCount = 900;
    const rainGeo = new THREE.BoxGeometry(0.026, 0.95, 0.026);
    const rainMat = new THREE.MeshBasicMaterial({
      color: 0xcbe4ff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.rainInst = new THREE.InstancedMesh(rainGeo, rainMat, rainCount);
    this.rainInst.visible = false;
    this.rainInst.frustumCulled = false;
    for (let i = 0; i < rainCount; i++) {
      this.rainDrops.push({
        ox: (Math.random() - 0.5) * 56,
        y: Math.random() * 26,
        oz: (Math.random() - 0.5) * 56,
        speed: 21 + Math.random() * 8,
      });
    }
    this.group.add(this.rainInst);

    // 2. 10 只高空盘旋校园飞鸟
    const wingGeo = new THREE.BoxGeometry(0.68, 0.04, 0.24);
    const wingMat = new THREE.MeshBasicMaterial({ color: 0x2a313c });
    const leftGeo = wingGeo.clone();
    leftGeo.translate(0.34, 0, 0);
    const rightGeo = wingGeo.clone();
    rightGeo.translate(-0.34, 0, 0);

    for (let i = 0; i < 10; i++) {
      const birdGroup = new THREE.Group();
      const lw = new THREE.Mesh(leftGeo, wingMat);
      const rw = new THREE.Mesh(rightGeo, wingMat);
      birdGroup.add(lw, rw);
      this.group.add(birdGroup);

      const overLake = i < 6;
      this.birds.push({
        group: birdGroup,
        leftWing: lw,
        rightWing: rw,
        centerX: overLake ? 92 + (Math.random() - 0.5) * 36 : -10 + (Math.random() - 0.5) * 40,
        centerZ: overLake ? 10 + (Math.random() - 0.5) * 70 : 18 + (Math.random() - 0.5) * 50,
        radius: 26 + Math.random() * 34,
        altitude: 28 + Math.random() * 24,
        angle: Math.random() * Math.PI * 2,
        speed: (0.24 + Math.random() * 0.14) * (i % 2 === 0 ? 1 : -1),
        flapPhase: Math.random() * Math.PI * 2,
      });
    }
  }

  private syncVisibility(): void {
    if (this.qualityLevel === 'low') {
      this.petalInst.visible = false;
      this.sunMotesInst.visible = false;
      return;
    }
    if (this.qualityLevel === 'medium') {
      this.petalInst.count = 160;
      this.petalInst.visible = this.weather === 'blossom';
      this.sunMotesInst.visible = false;
      return;
    }
    if (this.qualityLevel === 'high') {
      this.petalInst.count = 240;
      this.petalInst.visible = this.weather !== 'rain';
      this.petalMat.opacity = this.weather === 'blossom' ? 0.96 : 0.78;
      this.sunMotesInst.visible = false;
      return;
    }
    // ultra（极高）：满载 640 片环绕花瓣雨 + 阳光微尘光斑
    this.petalInst.count = this.petals.length;
    this.petalInst.visible = this.weather !== 'rain';
    this.petalMat.opacity = 0.94;
    this.sunMotesInst.visible = this.weather === 'clear';
  }

  public setQualityLevel(level: QualityTier): void {
    this.qualityLevel = level;
    this.lowPerfMode = level === 'low';
    this.syncVisibility();
  }

  public setLowPerfMode(enabled: boolean): void {
    this.lowPerfMode = enabled;
    if (enabled) this.qualityLevel = 'low';
    this.syncVisibility();
  }

  public setWeather(mode: WeatherVisualMode): void {
    this.weather = mode;
    this.rainInst.visible = mode === 'rain';
    this.syncVisibility();
  }

  public update(dt: number, elapsedTime: number, followPos?: THREE.Vector3): void {
    const safeDt = Math.min(dt, 0.06);

    // 更新江南烟雨斜落雨丝
    if (this.weather === 'rain' && followPos) {
      for (let i = 0; i < this.rainDrops.length; i++) {
        const d = this.rainDrops[i];
        d.y -= d.speed * safeDt;
        d.ox += 2.6 * safeDt;
        if (d.y < -2.0) {
          d.y = 24.0 + Math.random() * 4.0;
          d.ox = (Math.random() - 0.5) * 56;
          d.oz = (Math.random() - 0.5) * 56;
        }
        this.dummy.position.set(followPos.x + d.ox, followPos.y + d.y, followPos.z + d.oz);
        this.dummy.rotation.set(0, 0, -0.14);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.rainInst.setMatrixAt(i, this.dummy.matrix);
      }
      this.rainInst.instanceMatrix.needsUpdate = true;
    }

    // 更新围绕玩家飘落的樱/梅花瓣雨（流畅档完全隐藏，极高档 640 片乘风翻飞）
    if (this.petalInst.visible) {
      this.petalAccum += safeDt;
      const interval = this.qualityLevel === 'ultra' ? 0.016 : 0.033;
      if (this.petalAccum >= interval) {
        const pDt = this.petalAccum;
        this.petalAccum = 0;
        const isUltra = this.qualityLevel === 'ultra';
        const windX = isUltra ? 2.65 : 1.05;
        const windZ = isUltra ? 1.15 : 0.55;
        const petalBoost = this.weather === 'blossom' ? 1.35 : isUltra ? 1.18 : 1.0;
        const baseX = followPos ? followPos.x : 0;
        const baseY = followPos ? Math.max(0, followPos.y) : 0;
        const baseZ = followPos ? followPos.z : 45;
        const activeCount = this.petalInst.count;
        for (let i = 0; i < activeCount; i++) {
          const p = this.petals[i];
          p.y -= p.fallSpeed * petalBoost * pDt;
          p.ox += (windX + Math.sin(elapsedTime * 1.15 + p.swayPhase) * 1.35) * pDt;
          p.oz += (windZ + Math.cos(elapsedTime * 0.85 + p.swayPhase) * 0.95) * pDt;
          p.rx += p.rotSpeedX * pDt;
          p.ry += p.rotSpeedY * pDt;

          if (p.ox > 38) p.ox -= 76;
          else if (p.ox < -38) p.ox += 76;
          if (p.oz > 38) p.oz -= 76;
          else if (p.oz < -38) p.oz += 76;
          if (p.y < -1.0) {
            p.y = 14.0 + Math.random() * 6.0;
          }
          this.dummy.position.set(baseX + p.ox, baseY + p.y, baseZ + p.oz);
          this.dummy.rotation.set(p.rx, p.ry, elapsedTime * 0.6 + p.swayPhase);
          this.dummy.scale.setScalar(p.scale * petalBoost);
          this.dummy.updateMatrix();
          this.petalInst.setMatrixAt(i, this.dummy.matrix);
        }
        this.petalInst.instanceMatrix.needsUpdate = true;
      }
    }

    // 极高档暖金阳光微尘光斑
    if (this.sunMotesInst.visible && followPos) {
      for (let i = 0; i < this.sunMotes.length; i++) {
        const m = this.sunMotes[i];
        m.ox += Math.sin(elapsedTime * m.speed + m.phase) * 0.32 * safeDt;
        m.oz += Math.cos(elapsedTime * m.speed * 0.8 + m.phase) * 0.24 * safeDt;
        const bobY = m.y + Math.sin(elapsedTime * 1.1 + m.phase) * 0.45;
        if (m.ox > 26) m.ox -= 52;
        else if (m.ox < -26) m.ox += 52;
        if (m.oz > 26) m.oz -= 52;
        else if (m.oz < -26) m.oz += 52;
        const s = 0.65 + 0.45 * Math.sin(elapsedTime * 2.2 + m.phase);
        this.dummy.position.set(followPos.x + m.ox, Math.max(0.2, followPos.y + bobY - 1.5), followPos.z + m.oz);
        this.dummy.rotation.set(0, elapsedTime * 0.5 + m.phase, 0);
        this.dummy.scale.setScalar(s);
        this.dummy.updateMatrix();
        this.sunMotesInst.setMatrixAt(i, this.dummy.matrix);
      }
      this.sunMotesInst.instanceMatrix.needsUpdate = true;
    }

    // 更新高空盘旋飞鸟
    for (const b of this.birds) {
      b.angle += b.speed * safeDt;
      b.flapPhase += safeDt * 7.2;
      const x = b.centerX + Math.cos(b.angle) * b.radius;
      const z = b.centerZ + Math.sin(b.angle) * b.radius;
      const y = b.altitude + Math.sin(elapsedTime * 0.8 + b.flapPhase * 0.1) * 1.4;
      b.group.position.set(x, y, z);
      const tx = -Math.sin(b.angle) * Math.sign(b.speed);
      const tz = Math.cos(b.angle) * Math.sign(b.speed);
      b.group.rotation.y = Math.atan2(tx, tz);
      const flap = Math.sin(b.flapPhase) * 0.48;
      b.leftWing.rotation.z = flap;
      b.rightWing.rotation.z = -flap;
    }
  }
}
