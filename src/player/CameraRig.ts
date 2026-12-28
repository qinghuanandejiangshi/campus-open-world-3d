import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';

export type CameraMode = 'third' | 'first';
export type VehicleCameraPreset = 'bike' | 'car' | 'bus' | 'tank';

/**
 * GTA 风格双视角摄像机系统：
 * - V 键在第一人称 / 第三人称间平滑过渡
 * - 支持鼠标指针锁定自由旋转，也支持未锁定时按住左键拖拽观察
 * - 第三人称带 Rapier 物理防穿墙弹簧臂、滚轮变距与地形防穿地保护
 * - 支持自行车 / 轿车 / 公交三档追尾视角与速度动态 FOV
 */
export class CameraRig {
  public yaw = 0; // 0 = 朝向 -Z（正北）
  public pitch = -0.18;
  public mode: CameraMode = 'third';

  private targetDistance = 5.4;
  private currentDistance = 5.4;
  private blendFactor = 1; // 1 = third person, 0 = first person
  private bobTimer = 0;
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private shakeIntensity = 0;
  private shakeTime = 0;
  private transitionTimer = 0;
  private introTimer = 0;
  private readonly introDuration = 1.65;
  private titleOrbitAngle = 0.42;
  private introStartPos = new THREE.Vector3();
  private introTargetPos = new THREE.Vector3();
  private smoothPivotY: number | null = null;
  private aimZoomActive = false;
  private tmpLookDir = new THREE.Vector3();
  private tmpRightDir = new THREE.Vector3();
  private tmpPivot = new THREE.Vector3();
  private tmpShoulder = new THREE.Vector3();
  private tmpBackDir = new THREE.Vector3();
  private tmpCamPos = new THREE.Vector3();
  private tmpLookTarget = new THREE.Vector3();
  private sampleGroundHeight: ((x: number, z: number) => number) | null = null;

  private readonly minDist = 2.6;
  private readonly maxDist = 10.5;
  private readonly shoulderOffset = 0.45; // GTA 经典轻微越肩偏移

  constructor(
    public readonly camera: THREE.PerspectiveCamera,
    private readonly domElement: HTMLElement,
    private readonly physics: PhysicsWorld
  ) {
    this.bindInputs();
  }

  public setGroundSampler(fn: (x: number, z: number) => number) {
    this.sampleGroundHeight = fn;
  }

  public triggerShake(intensity = 0.25) {
    this.shakeIntensity = Math.min(0.45, Math.max(this.shakeIntensity, intensity));
  }

  public notifyModeTransition(duration = 0.38) {
    this.transitionTimer = Math.max(this.transitionTimer, duration);
  }

  /** 欢迎主菜单实时 3D 优雅钟摆航拍：始终锁定在南侧开阔广场与东湖上空往返摇移，100% 永不穿墙 */
  public updateTitleOrbit(dt: number, centerPos: THREE.Vector3): void {
    this.titleOrbitAngle += Math.min(dt, 0.1) * 0.14;
    const swing = Math.sin(this.titleOrbitAngle) * 0.78;
    const radius = 58.0;
    const anchorX = 4.0;
    const anchorZ = 16.0;
    this.camera.position.set(
      anchorX + Math.sin(swing) * radius,
      centerPos.y + 22.5 + Math.cos(this.titleOrbitAngle * 1.3) * 2.2,
      anchorZ + Math.cos(swing) * radius
    );
    // 视线略向左偏，让图书馆正立面、樱花湖桥与云海舒展落在右侧通透区，避开左侧悬浮主菜单
    this.tmpLookTarget.set(
      anchorX - 10.5 * Math.cos(swing),
      centerPos.y + 7.5,
      anchorZ - 6.0
    );
    this.camera.lookAt(this.tmpLookTarget);
  }

  /** GTA 式开局高空俯冲运镜：若已在航拍高空则无缝接力俯冲至主角身后 */
  public startIntroSwoop(targetFeetPos: THREE.Vector3) {
    this.introTimer = this.introDuration;
    if (this.camera.position.y > targetFeetPos.y + 8) {
      this.introStartPos.copy(this.camera.position);
    } else {
      this.introStartPos.set(targetFeetPos.x + 14, targetFeetPos.y + 44, targetFeetPos.z + 52);
      this.camera.position.copy(this.introStartPos);
    }
    this.introTargetPos.copy(targetFeetPos);
  }

  public isIntroPlaying(): boolean {
    return this.introTimer > 0;
  }

  private applyShake(dt: number) {
    if (this.shakeIntensity > 0.004) {
      this.shakeTime += dt * 48;
      this.camera.position.x += Math.sin(this.shakeTime * 1.3) * this.shakeIntensity;
      this.camera.position.y += Math.cos(this.shakeTime * 1.7) * this.shakeIntensity * 0.7;
      this.shakeIntensity *= Math.exp(-10.5 * dt);
    } else {
      this.shakeIntensity = 0;
    }
  }

  private bindInputs() {
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === this.domElement) {
        this.applyLookDelta(e.movementX, e.movementY);
      } else if (this.isDragging) {
        const dx = e.clientX - this.lastPointerX;
        const dy = e.clientY - this.lastPointerY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        this.applyLookDelta(dx, dy);
      }
    });

    this.domElement.addEventListener('mousedown', (e) => {
      if (e.button === 0 && document.pointerLockElement !== this.domElement) {
        this.isDragging = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      }
    });

    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (this.mode !== 'third') return;
        this.targetDistance = THREE.MathUtils.clamp(
          this.targetDistance + e.deltaY * 0.004,
          this.minDist,
          this.maxDist
        );
      },
      { passive: true }
    );
  }

  private lookSensitivityScale = 1.0;
  private lastLookInputAt = 0;

  public setLookSensitivity(scale: number): void {
    this.lookSensitivityScale = THREE.MathUtils.clamp(scale, 0.35, 2.5);
  }

  private applyLookDelta(dx: number, dy: number) {
    this.lastLookInputAt = performance.now();
    const baseSens = this.aimZoomActive ? 0.0013 : 0.0024;
    const sensitivity = baseSens * this.lookSensitivityScale;
    const cdx = THREE.MathUtils.clamp(dx, -120, 120);
    const cdy = THREE.MathUtils.clamp(dy, -120, 120);
    this.yaw -= cdx * sensitivity;
    this.pitch -= cdy * sensitivity;
    const maxUp = this.mode === 'first' ? 1.35 : 0.85;
    const maxDown = this.mode === 'first' ? -1.35 : -1.15;
    this.pitch = THREE.MathUtils.clamp(this.pitch, maxDown, maxUp);
  }

  public addTouchLookDelta(dx: number, dy: number): void {
    this.applyLookDelta(dx * 1.45, dy * 1.45);
  }

  public toggleMode(): CameraMode {
    this.mode = this.mode === 'third' ? 'first' : 'third';
    if (this.mode === 'first') {
      this.pitch = THREE.MathUtils.clamp(this.pitch, -1.2, 1.2);
    }
    return this.mode;
  }

  public setMode(mode: CameraMode) {
    this.mode = mode;
  }

  public setOrientation(yaw: number, pitch = -0.14) {
    this.yaw = yaw;
    this.pitch = pitch;
  }

  public setAimZoom(active: boolean) {
    this.aimZoomActive = active;
  }

  public isAimZoomActive(): boolean {
    return this.aimZoomActive;
  }

  public update(
    dt: number,
    playerFeetPos: THREE.Vector3,
    horizontalSpeed: number,
    isSprinting: boolean,
    grounded: boolean
  ) {
    if (this.introTimer > 0) {
      this.introTimer = Math.max(0, this.introTimer - dt);
      const raw = 1 - this.introTimer / this.introDuration;
      const ease = 1 - Math.pow(1 - raw, 3);
      const endPos = new THREE.Vector3(
        playerFeetPos.x - Math.sin(this.yaw) * -this.targetDistance,
        playerFeetPos.y + 2.65,
        playerFeetPos.z + Math.cos(this.yaw) * this.targetDistance
      );
      this.camera.position.lerpVectors(this.introStartPos, endPos, ease);
      this.camera.lookAt(playerFeetPos.x, playerFeetPos.y + 1.5, playerFeetPos.z);
      return;
    }

    // 1. 视角模式平滑插值（狙击水枪开镜时自动切入无遮挡眼位第一人称视角）
    const desiredBlend = this.mode === 'third' && !this.aimZoomActive ? 1 : 0;
    this.blendFactor = THREE.MathUtils.lerp(this.blendFactor, desiredBlend, Math.min(1, dt * (this.aimZoomActive ? 15 : 11)));

    // 2. 动态奔跑 FOV / 狙击水枪开镜 FOV（开镜拉近至 26° 清晰瞄准）
    const baseFov = this.mode === 'first' ? 68 : 60;
    const targetFov = this.aimZoomActive
      ? 26
      : baseFov + (isSprinting && horizontalSpeed > 1 ? 8 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * (this.aimZoomActive ? 14 : 8)));
      this.camera.updateProjectionMatrix();
    }

    // 3. 计算水平与立体视角向量（yaw = 0 时朝向 -Z 正北）
    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);
    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);

    const lookDir = this.tmpLookDir.set(
      -sinYaw * cosPitch,
      sinPitch,
      -cosYaw * cosPitch
    ).normalize();

    const rightDir = this.tmpRightDir.set(cosYaw, 0, -sinYaw).normalize();

    // 第一人称微步态晃动
    let bobY = 0;
    let bobX = 0;
    if (grounded && horizontalSpeed > 0.4) {
      this.bobTimer += dt * (isSprinting ? 13 : 8.5);
      const bobScale = (1 - this.blendFactor) * (isSprinting ? 0.065 : 0.035);
      bobY = Math.sin(this.bobTimer * 2) * bobScale;
      bobX = Math.cos(this.bobTimer) * bobScale * 0.5;
    }

    // 头部观察锚点（垂直方向平滑阻尼，过滤坡道/台阶微震）
    const eyeHeight = 1.62;
    const rawPivotY = playerFeetPos.y + eyeHeight;
    if (this.smoothPivotY === null || Math.abs(rawPivotY - this.smoothPivotY) > 2.5) {
      this.smoothPivotY = rawPivotY;
    } else {
      this.smoothPivotY = THREE.MathUtils.lerp(this.smoothPivotY, rawPivotY, Math.min(1, dt * 16));
    }
    const pivot = this.tmpPivot.set(
      playerFeetPos.x,
      this.smoothPivotY + bobY,
      playerFeetPos.z
    );

    if (this.blendFactor < 0.02) {
      // 纯第一人称视角
      const fpPos = this.tmpCamPos.copy(pivot).addScaledVector(rightDir, bobX);
      this.camera.position.copy(fpPos);
      this.tmpLookTarget.copy(fpPos).addScaledVector(lookDir, 20);
      this.camera.lookAt(this.tmpLookTarget);
      return;
    }

    // 第三人称越肩弹簧臂 + 物理射线防穿墙检测
    const shoulderPivot = this.tmpShoulder
      .copy(pivot)
      .addScaledVector(rightDir, this.shoulderOffset * this.blendFactor);
    const backwardDir = this.tmpBackDir.copy(lookDir).negate();
    const desiredArm = (this.aimZoomActive ? Math.min(this.targetDistance, 2.3) : this.targetDistance) * this.blendFactor;
    const safeArm = this.physics.raycastCamera(shoulderPivot, backwardDir, desiredArm);

    // 遇墙瞬间拉近、离开墙面柔和拉远
    const lerpSpeed = safeArm < this.currentDistance ? 22 : 9;
    this.currentDistance = THREE.MathUtils.lerp(
      this.currentDistance,
      safeArm,
      Math.min(1, dt * lerpSpeed)
    );

    const camPos = this.tmpCamPos.copy(shoulderPivot).addScaledVector(backwardDir, this.currentDistance);
    // 保证相机永远不会钻进当前斜坡地面以下（防止坡道背向相机穿地）
    const groundAtCam = this.sampleGroundHeight
      ? this.sampleGroundHeight(camPos.x, camPos.z)
      : playerFeetPos.y;
    camPos.y = Math.max(playerFeetPos.y + 0.35, groundAtCam + 0.45, camPos.y);

    if (this.transitionTimer > 0) {
      this.transitionTimer = Math.max(0, this.transitionTimer - dt);
      this.camera.position.lerp(camPos, Math.min(1, dt * 11));
    } else {
      this.camera.position.copy(camPos);
    }
    const lookTarget = this.tmpLookTarget.copy(shoulderPivot).addScaledVector(lookDir, 18);
    this.camera.lookAt(lookTarget);
    this.applyShake(dt);
  }

  /** 载具驾驶/骑行专属摄像机（支持自行车/轿车/公交三档追尾与第一人称驾驶舱视角） */
  public updateVehicle(
    dt: number,
    vehiclePos: THREE.Vector3,
    vehicleYaw: number,
    speed: number,
    preset: VehicleCameraPreset
  ) {
    const absSpeed = Math.abs(speed);
    // 坦克专属炮手光学瞄准镜（24° 长焦放大 + 炮塔上方无遮挡自由俯仰瞄准 220m 远距目标）
    if (preset === 'tank' && this.aimZoomActive) {
      const targetFov = 24;
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 14));
        this.camera.updateProjectionMatrix();
      }
      const clampedPitch = THREE.MathUtils.clamp(this.pitch, -0.35, 0.48);
      const lookDir = this.tmpLookDir.set(
        -Math.sin(this.yaw) * Math.cos(clampedPitch),
        Math.sin(clampedPitch),
        -Math.cos(this.yaw) * Math.cos(clampedPitch)
      ).normalize();
      const eyePos = this.tmpCamPos.set(
        vehiclePos.x + lookDir.x * 1.6,
        vehiclePos.y + 2.48,
        vehiclePos.z + lookDir.z * 1.6
      );
      this.camera.position.copy(eyePos);
      this.tmpLookTarget.copy(eyePos).addScaledVector(lookDir, 60);
      this.camera.lookAt(this.tmpLookTarget);
      this.applyShake(dt);
      return;
    }

    const baseFov = this.mode === 'first' ? 72 : 62;
    const targetFov = baseFov + Math.min(13, absSpeed * 0.72);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 8));
      this.camera.updateProjectionMatrix();
    }

    const spec =
      preset === 'bike'
        ? { dist: 4.4, height: 2.0, eyeY: 1.52, eyeFwd: 0.1 }
        : preset === 'bus'
          ? { dist: 11.2, height: 4.2, eyeY: 2.28, eyeFwd: 2.85 }
          : preset === 'tank'
            ? { dist: 9.8, height: 3.25, eyeY: 2.25, eyeFwd: 1.25 }
            : { dist: 7.4, height: 2.65, eyeY: 1.32, eyeFwd: 0.35 };

    if (this.mode === 'first') {
      const fx = Math.sin(vehicleYaw);
      const fz = Math.cos(vehicleYaw);
      const eyePos = this.tmpCamPos.set(
        vehiclePos.x + fx * spec.eyeFwd,
        vehiclePos.y + spec.eyeY,
        vehiclePos.z + fz * spec.eyeFwd
      );
      const lookDir = this.tmpLookDir.set(
        -Math.sin(this.yaw) * Math.cos(this.pitch),
        Math.sin(this.pitch),
        -Math.cos(this.yaw) * Math.cos(this.pitch)
      ).normalize();
      this.camera.position.copy(eyePos);
      this.tmpLookTarget.copy(eyePos).addScaledVector(lookDir, 60);
      this.camera.lookAt(this.tmpLookTarget);
      this.applyShake(dt);
      return;
    }

    // 坦克第三人称自由瞄准驾驶视角：禁止自动回正，视线沿鼠标方向直指远方（不再低头盯着坦克肚子！）
    if (preset === 'tank') {
      const clampedPitch = THREE.MathUtils.clamp(this.pitch, -0.38, 0.42);
      const lookDir = this.tmpLookDir.set(
        -Math.sin(this.yaw) * Math.cos(clampedPitch),
        Math.sin(clampedPitch),
        -Math.cos(this.yaw) * Math.cos(clampedPitch)
      ).normalize();
      const pivot = this.tmpPivot.set(vehiclePos.x, vehiclePos.y + spec.height, vehiclePos.z);
      const desiredPos = this.tmpCamPos.copy(pivot).addScaledVector(lookDir, -spec.dist);
      const groundAtCam = this.sampleGroundHeight
        ? this.sampleGroundHeight(desiredPos.x, desiredPos.z)
        : vehiclePos.y;
      desiredPos.y = Math.max(groundAtCam + 0.65, vehiclePos.y + 1.1, desiredPos.y);
      this.camera.position.lerp(desiredPos, Math.min(1, dt * 10));
      this.tmpLookTarget.copy(pivot).addScaledVector(lookDir, 80);
      this.camera.lookAt(this.tmpLookTarget);
      this.applyShake(dt);
      return;
    }

    // 第三人称追尾视角：未拖动且超过 1.6s 未操作鼠标时自动柔和回正到车尾后方（PointerLock 下也能自动回正！）
    const idleLongEnough = performance.now() - this.lastLookInputAt > 1600;
    if (!this.isDragging && idleLongEnough && absSpeed > 0.8) {
      const backYaw = vehicleYaw + Math.PI;
      const diff = Math.atan2(Math.sin(backYaw - this.yaw), Math.cos(backYaw - this.yaw));
      this.yaw += diff * Math.min(1, dt * 2.8);
    }

    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);
    const clampedPitch = THREE.MathUtils.clamp(this.pitch, -0.55, 0.25);
    const pivot = this.tmpPivot.set(vehiclePos.x, vehiclePos.y + spec.height, vehiclePos.z);
    const backDir = this.tmpBackDir.set(
      sinYaw * Math.cos(clampedPitch),
      -Math.sin(clampedPitch) + 0.14,
      cosYaw * Math.cos(clampedPitch)
    ).normalize();

    const desiredPos = this.tmpCamPos.copy(pivot).addScaledVector(backDir, spec.dist);
    const groundAtCam = this.sampleGroundHeight
      ? this.sampleGroundHeight(desiredPos.x, desiredPos.z)
      : vehiclePos.y;
    desiredPos.y = Math.max(groundAtCam + 0.6, vehiclePos.y + 0.85, desiredPos.y);

    this.camera.position.lerp(desiredPos, Math.min(1, dt * 10));
    this.camera.lookAt(vehiclePos.x, vehiclePos.y + spec.height * 0.58, vehiclePos.z);
    this.applyShake(dt);
  }
}
