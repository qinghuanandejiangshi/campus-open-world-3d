import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { CameraRig } from './CameraRig';
import { StudentCharacter } from './StudentCharacter';
import type { SeatSpot } from '../world/BoundedEnclaveStage';

/**
 * GTA 风格写实角色控制器：
 * - W/A/S/D 相对镜头朝向移动，带真实起步加速与停步惯性
 * - Shift 奔跑、Space 跳跃，真实踩在起伏地形与 10 级图书馆花岗岩大台阶上
 * - 第三人称下人物平滑转向移动方向，站立时可 360° 自由环绕观察写实角色
 */
export class PlayerController {
  public position = new THREE.Vector3();
  public characterYaw = Math.PI;
  public grounded = true;
  public isSwimming = false;
  public horizontalSpeed = 0;
  public externalControl = false;
  public activeSeat: SeatSpot | null = null;
  private seatElapsed = 0;

  // 玩家受重击倒地/起身与近战前冲动量状态
  private knockdownState: 'none' | 'air' | 'lying' | 'getup' | 'downed' = 'none';
  private knockdownTimer = 0;
  private knockdownAirTime = 0;
  private knockdownBounced = false;
  private knockdownLethal = false;
  private readonly getupDuration = 0.96;

  private velocity = new THREE.Vector3();
  private verticalVel = 0;
  private keys = new Set<string>();
  private jumpQueued = false;
  private airTime = 0;
  private swimPhase = 0;
  private splashTimer = 0;
  private stepTimer = 0;
  private waterY = -4.65;
  private sampleWaterYFn: ((x: number, z: number) => number) | null = null;
  private isInWaterPolyFn: ((x: number, z: number) => boolean) | null = null;
  private onWaterSplash: ((x: number, y: number, z: number, intensity: number) => void) | null = null;
  private isOnBridgeFn: ((x: number, z: number) => boolean) | null = null;
  private sampleSurfaceVisualFn: ((x: number, z: number, curY: number) => { liftY: number; slopeGx: number; slopeGz: number }) | null = null;
  private sampleSafetyFloorFn: ((x: number, z: number) => number) | null = null;
  private visualLiftSmooth = 0;
  private onFootstep: ((surface: 'stone' | 'grass' | 'wood') => void) | null = null;
  private postMoveCollision: ((pos: THREE.Vector3, speed: number, dt: number) => void) | null = null;
  private vehicleCollisionResolver: ((pos: THREE.Vector3, verticalVel: number, dt: number) => { roofY: number | null; carryDx: number; carryDz: number }) | null = null;
  private treeTrunks: { x: number; z: number; r: number }[] = [];
  public onHardFall: ((damage: number) => void) | null = null;

  private readonly walkSpeed = 3.8;
  private readonly sprintSpeed = 8.4;
  private readonly jumpSpeed = 7.45;
  private readonly gravity = -19.5;
  private readonly groundAccel = 24.0;
  private readonly groundFriction = 14.0;
  private readonly airAccel = 7.5;
  private moveSpeedScale = 1.0;
  public hasGlider = false;
  public isGliding = false;
  private glideBankSmooth = 0;
  private virtualRight = 0;
  private virtualForward = 0;
  private virtualSprint = false;

  public setMoveSpeedScale(scale: number): void {
    this.moveSpeedScale = THREE.MathUtils.clamp(scale, 0.35, 1.55);
  }

  public setVirtualInput(right: number, forward: number, sprint: boolean): void {
    this.virtualRight = THREE.MathUtils.clamp(right, -1, 1);
    this.virtualForward = THREE.MathUtils.clamp(forward, -1, 1);
    this.virtualSprint = sprint;
  }

  public triggerVirtualJump(): void {
    this.jumpQueued = true;
  }

  /** 近战出拳/挥械微小向前跨步动量（增强打击感，走物理碰撞不穿墙） */
  public applyCombatLunge(forwardSpeed: number): void {
    if (this.externalControl || this.isSwimming || this.activeSeat || this.knockdownState !== 'none') return;
    const fx = Math.sin(this.characterYaw);
    const fz = Math.cos(this.characterYaw);
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, fx * forwardSpeed, 0.72);
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, fz * forwardSpeed, 0.72);
  }

  public isKnockedDown(): boolean {
    return this.knockdownState !== 'none';
  }

  /** 触发玩家受重击击飞倒地与 3 阶段起身（lethal=true 时保持倒地等待救护转场） */
  public startKnockdown(
    pushX: number,
    pushZ: number,
    launchSpeed: number,
    lethal = false
  ): void {
    if (this.externalControl || this.isSwimming) return;
    if (this.activeSeat) this.standUpFromSeat();
    const len = Math.hypot(pushX, pushZ);
    const nx = len > 0.01 ? pushX / len : -Math.sin(this.characterYaw);
    const nz = len > 0.01 ? pushZ / len : -Math.cos(this.characterYaw);
    this.knockdownState = 'air';
    this.knockdownLethal = lethal;
    this.knockdownTimer = lethal ? 1.85 : 1.15;
    this.knockdownAirTime = 0;
    this.knockdownBounced = false;
    this.isGliding = false;
    this.avatar.setGliderVisible(false);
    this.avatar.playEmote(null);
    const clampedSpd = THREE.MathUtils.clamp(launchSpeed, 2.8, 9.5);
    this.velocity.set(nx * clampedSpd, 0, nz * clampedSpd);
    this.verticalVel = THREE.MathUtils.clamp(2.4 + clampedSpd * 0.34, 2.6, 5.4);
    this.grounded = false;
    this.characterYaw = Math.atan2(-nx, -nz);
  }

  /** 复活或强制重置时立即退出倒地状态 */
  public clearKnockdown(): void {
    if (this.knockdownState === 'none') return;
    this.knockdownState = 'none';
    this.knockdownTimer = 0;
    this.knockdownLethal = false;
    this.avatar.setPoseMode('normal');
    this.avatar.root.rotation.set(0, this.characterYaw, 0);
  }

  constructor(
    private readonly physics: PhysicsWorld,
    public readonly avatar: StudentCharacter,
    public readonly cameraRig: CameraRig,
    spawnX: number,
    spawnGroundY: number,
    spawnZ: number,
    spawnYaw: number,
    spawnPitch: number
  ) {
    this.physics.createPlayer(spawnX, spawnGroundY, spawnZ);
    this.position.set(spawnX, spawnGroundY, spawnZ);
    this.cameraRig.setOrientation(spawnYaw, spawnPitch);
    this.characterYaw = Math.atan2(-Math.sin(spawnYaw), -Math.cos(spawnYaw));
    this.avatar.root.position.copy(this.position);
    this.avatar.root.rotation.y = this.characterYaw;

    this.bindKeys();
  }

  private bindKeys() {
    const navKeys = new Set([
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'Space',
    ]);
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (navKeys.has(e.code)) e.preventDefault();
      this.keys.add(e.code);
      if (e.code === 'Space' && !e.repeat) {
        this.jumpQueued = true;
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
    });
  }

  public setWaterPhysics(
    waterY: number | ((x: number, z: number) => number),
    onSplash: (x: number, y: number, z: number, intensity: number) => void,
    isOnBridge?: (x: number, z: number) => boolean,
    isInWaterPoly?: (x: number, z: number) => boolean
  ) {
    if (typeof waterY === 'function') {
      this.sampleWaterYFn = waterY;
      this.waterY = waterY(0, 0);
    } else {
      this.sampleWaterYFn = null;
      this.waterY = waterY;
    }
    this.onWaterSplash = onSplash;
    this.isOnBridgeFn = isOnBridge ?? null;
    this.isInWaterPolyFn = isInWaterPoly ?? null;
  }

  public setFootstepCallback(fn: (surface: 'stone' | 'grass' | 'wood') => void) {
    this.onFootstep = fn;
  }

  public setSurfaceVisualAligner(
    fn: (x: number, z: number, curY: number) => { liftY: number; slopeGx: number; slopeGz: number },
    safetyFloorFn?: (x: number, z: number) => number
  ) {
    this.sampleSurfaceVisualFn = fn;
    this.sampleSafetyFloorFn = safetyFloorFn ?? null;
  }

  public setPostMoveCollision(fn: (pos: THREE.Vector3, speed: number, dt: number) => void) {
    this.postMoveCollision = fn;
  }

  public setVehicleCollisionResolver(
    fn: (pos: THREE.Vector3, verticalVel: number, dt: number) => { roofY: number | null; carryDx: number; carryDz: number }
  ) {
    this.vehicleCollisionResolver = fn;
  }

  public setTreeTrunks(trunks: { x: number; z: number; r: number }[]) {
    this.treeTrunks = trunks;
  }

  public setExternalControl(active: boolean) {
    this.externalControl = active;
    if (active) {
      this.velocity.set(0, 0, 0);
      this.verticalVel = 0;
      this.horizontalSpeed = 0;
      this.isSwimming = false;
    } else {
      this.avatar.setPoseMode('normal');
    }
  }

  public sitOnSeat(seat: SeatSpot): void {
    this.activeSeat = seat;
    this.seatElapsed = 0;
    this.velocity.set(0, 0, 0);
    this.verticalVel = 0;
    this.horizontalSpeed = 0;
    this.jumpQueued = false;
    this.isSwimming = false;
    this.position.set(seat.x, seat.floorY, seat.z);
    this.characterYaw = seat.yaw;
    this.physics.setPlayerPosition(seat.x, seat.floorY, seat.z);
    this.avatar.updateSittingPose(seat.x, seat.seatY, seat.z, seat.floorY, seat.yaw, 0);
  }

  public standUpFromSeat(): void {
    if (!this.activeSeat) return;
    const seat = this.activeSeat;
    this.activeSeat = null;
    const exitX = seat.x + Math.sin(seat.yaw) * seat.exitOffset;
    const exitZ = seat.z + Math.cos(seat.yaw) * seat.exitOffset;
    this.position.set(exitX, seat.floorY, exitZ);
    this.velocity.set(0, 0, 0);
    this.verticalVel = 0;
    this.jumpQueued = false;
    this.physics.setPlayerPosition(exitX, seat.floorY, exitZ);
    this.avatar.setPoseMode('normal');
    this.avatar.root.position.copy(this.position);
    this.avatar.root.rotation.set(0, this.characterYaw, 0);
  }

  public teleportTo(x: number, groundY: number, z: number, yaw: number, pitch = 0.06) {
    this.activeSeat = null;
    this.clearKnockdown();
    this.physics.setPlayerPosition(x, groundY, z);
    this.position.set(x, groundY, z);
    this.velocity.set(0, 0, 0);
    this.verticalVel = 0;
    this.grounded = true;
    this.cameraRig.setOrientation(yaw, pitch);
    this.characterYaw = Math.atan2(-Math.sin(yaw), -Math.cos(yaw));
    this.avatar.root.position.copy(this.position);
    this.avatar.root.rotation.set(0, this.characterYaw, 0);
  }

  public update(dt: number) {
    if (this.externalControl) return;
    const totalDt = Math.min(dt, 0.16);
    const subSteps = Math.max(1, Math.ceil(totalDt / 0.05));
    const stepDt = totalDt / subSteps;

    // 玩家受重击倒地 → 落地反弹 → 贴坡躺地 → 3 阶段自然起身（全程走 Rapier 碰撞绝不穿墙陷地！）
    if (this.knockdownState !== 'none') {
      this.knockdownAirTime += totalDt;
      this.knockdownTimer -= totalDt;
      this.jumpQueued = false;

      for (let s = 0; s < subSteps; s++) {
        this.verticalVel += this.gravity * stepDt;
        const res = this.physics.movePlayer(
          this.velocity.x * stepDt,
          this.verticalVel * stepDt,
          this.velocity.z * stepDt
        );
        this.position.copy(res.pos);
        this.grounded = res.grounded;
        if (this.sampleSafetyFloorFn) {
          const minSafeY = this.sampleSafetyFloorFn(this.position.x, this.position.z);
          if (this.position.y < minSafeY - 0.025) {
            this.position.y = minSafeY;
            this.physics.setPlayerPosition(this.position.x, this.position.y, this.position.z);
            this.grounded = true;
          }
        }
        if (this.grounded) {
          if (!this.knockdownBounced && this.verticalVel < -2.6) {
            this.knockdownBounced = true;
            this.verticalVel = -this.verticalVel * 0.24;
            this.velocity.x *= 0.56;
            this.velocity.z *= 0.56;
            this.grounded = false;
          } else {
            this.verticalVel = 0;
            const drag = Math.exp(-8.5 * stepDt);
            this.velocity.x *= drag;
            this.velocity.z *= drag;
          }
        }
      }

      if (this.knockdownState === 'air' && this.grounded && Math.abs(this.verticalVel) < 0.4) {
        this.knockdownState = this.knockdownLethal ? 'downed' : 'lying';
      }
      if (this.knockdownState === 'lying' && this.knockdownTimer <= 0) {
        this.knockdownState = 'getup';
        this.knockdownTimer = this.getupDuration;
      } else if (this.knockdownState === 'getup' && this.knockdownTimer <= 0) {
        this.clearKnockdown();
        this.cameraRig.update(totalDt, this.position, 0, false, true);
        return;
      }

      // 采样局部地面法向倾角，确保倒地身体贴坡不悬空不穿模
      let slopePitch = 0;
      let slopeRoll = 0;
      if (this.sampleSurfaceVisualFn) {
        const sv = this.sampleSurfaceVisualFn(this.position.x, this.position.z, this.position.y);
        const sinY = Math.sin(this.characterYaw);
        const cosY = Math.cos(this.characterYaw);
        slopePitch = THREE.MathUtils.clamp(-Math.atan(sv.slopeGx * sinY + sv.slopeGz * cosY), -0.35, 0.35);
        slopeRoll = THREE.MathUtils.clamp(Math.atan(sv.slopeGx * cosY - sv.slopeGz * sinY), -0.35, 0.35);
      }

      const lieOffset = this.knockdownState === 'getup'
        ? THREE.MathUtils.lerp(0.14, 0, 1 - THREE.MathUtils.clamp(this.knockdownTimer / this.getupDuration, 0, 1))
        : this.grounded ? 0.14 : 0.06;
      this.avatar.setFirstPersonHidden(this.cameraRig.mode === 'first');
      this.avatar.root.position.set(this.position.x, this.position.y + lieOffset, this.position.z);
      this.avatar.root.rotation.y = this.characterYaw;
      this.avatar.updateGroundContactShadow(false, false);

      const phase: 'air' | 'lying' | 'getup' =
        this.knockdownState === 'getup' ? 'getup' : this.knockdownState === 'air' ? 'air' : 'lying';
      const progress = this.knockdownState === 'getup'
        ? 1 - THREE.MathUtils.clamp(this.knockdownTimer / this.getupDuration, 0, 1)
        : 0;
      this.avatar.updateKnockdownPose(totalDt, phase, progress, this.knockdownAirTime, slopePitch, slopeRoll);
      this.horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      this.cameraRig.update(totalDt, this.position, 0, false, true);
      return;
    }

    let inputForward = this.virtualForward;
    let inputRight = this.virtualRight;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inputForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inputForward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inputRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inputRight -= 1;
    inputForward = THREE.MathUtils.clamp(inputForward, -1, 1);
    inputRight = THREE.MathUtils.clamp(inputRight, -1, 1);

    // 座椅就座态：按任意移动键或跳跃立刻安全起身；否则稳坐并支持 360° 环视
    if (this.activeSeat) {
      if (inputForward !== 0 || inputRight !== 0 || this.jumpQueued) {
        this.standUpFromSeat();
      } else {
        this.seatElapsed += totalDt;
        const seat = this.activeSeat;
        this.avatar.setFirstPersonHidden(this.cameraRig.mode === 'first');
        this.avatar.updateSittingPose(seat.x, seat.seatY, seat.z, seat.floorY, seat.yaw, this.seatElapsed);
        this.position.set(seat.x, seat.floorY, seat.z);
        this.cameraRig.update(totalDt, this.position, 0, false, true);
        return;
      }
    }

    const isSprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.virtualSprint;
    const maxSpeed = (isSprinting ? this.sprintSpeed : this.walkSpeed) * this.moveSpeedScale;

    const sinY = Math.sin(this.cameraRig.yaw);
    const cosY = Math.cos(this.cameraRig.yaw);
    const camForwardX = -sinY;
    const camForwardZ = -cosY;
    const camRightX = cosY;
    const camRightZ = -sinY;

    let wishX = camForwardX * inputForward + camRightX * inputRight;
    let wishZ = camForwardZ * inputForward + camRightZ * inputRight;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 0.001) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    // 物理子步进：单步 <= 0.05s 防穿墙，同时保证低帧率（如 7~15 FPS）仍保持 100% 真实移速
    let onBridge = false;
    for (let s = 0; s < subSteps; s++) {
      if (wishLen > 0.001) {
        const accel = this.grounded ? this.groundAccel : this.airAccel;
        const targetVx = wishX * maxSpeed;
        const targetVz = wishZ * maxSpeed;
        this.velocity.x = THREE.MathUtils.lerp(
          this.velocity.x,
          targetVx,
          Math.min(1, stepDt * (accel / maxSpeed) * 2.2)
        );
        this.velocity.z = THREE.MathUtils.lerp(
          this.velocity.z,
          targetVz,
          Math.min(1, stepDt * (accel / maxSpeed) * 2.2)
        );
      } else if (this.grounded) {
        const decay = Math.exp(-this.groundFriction * stepDt);
        this.velocity.x *= decay;
        this.velocity.z *= decay;
        if (Math.hypot(this.velocity.x, this.velocity.z) < 0.04) {
          this.velocity.x = 0;
          this.velocity.z = 0;
        }
      }

      // 水体自由游泳检测（分区支持北湖 -4.65m 与南侧双湖 -7.35m，陆地低洼道路与桥梁走廊绝不误触发游泳！）
      onBridge = this.isOnBridgeFn ? this.isOnBridgeFn(this.position.x, this.position.z) : false;
      const inWaterPoly = this.isInWaterPolyFn ? this.isInWaterPolyFn(this.position.x, this.position.z) : true;
      const localWaterY = this.sampleWaterYFn ? this.sampleWaterYFn(this.position.x, this.position.z) : this.waterY;
      const wasSwimming = this.isSwimming;
      const swimSurfaceFeetY = localWaterY - 1.18;
      if ((onBridge || !inWaterPoly) && this.isSwimming) {
        this.isSwimming = false;
        this.avatar.setPoseMode('normal');
      } else if (!onBridge && inWaterPoly && !this.isSwimming && this.position.y < localWaterY - 0.92) {
        this.isSwimming = true;
        this.isGliding = false;
        this.avatar.setGliderVisible(false);
        this.onWaterSplash?.(this.position.x, localWaterY, this.position.z, 1.35);
      } else if (this.isSwimming && this.grounded && this.position.y > localWaterY - 0.68) {
        this.isSwimming = false;
        this.avatar.setPoseMode('normal');
      }

      if (this.isSwimming) {
        const swimTargetSpd = (isSprinting ? 4.8 : 3.0) * this.moveSpeedScale;
        if (wishLen > 0.001) {
          this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, wishX * swimTargetSpd, Math.min(1, stepDt * 6));
          this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, wishZ * swimTargetSpd, Math.min(1, stepDt * 6));
        } else {
          const decay = Math.exp(-3.5 * stepDt);
          this.velocity.x *= decay;
          this.velocity.z *= decay;
        }
        // 柔和浮力托举至水面呼吸高度（Space 可轻微上浮踩水）
        const floatTarget = swimSurfaceFeetY + (this.keys.has('Space') ? 0.25 : 0.0);
        this.verticalVel = (floatTarget - this.position.y) * 5.2;
        this.jumpQueued = false;

        this.splashTimer -= stepDt;
        const spdNow = Math.hypot(this.velocity.x, this.velocity.z);
        if (this.splashTimer <= 0 && (spdNow > 0.4 || !wasSwimming)) {
          this.splashTimer = spdNow > 1.8 ? 0.28 : 0.55;
          this.onWaterSplash?.(this.position.x, localWaterY, this.position.z, spdNow > 2.5 ? 0.85 : 0.45);
        }
      } else {
        if (this.jumpQueued) {
          if (this.grounded) {
            this.verticalVel = this.jumpSpeed;
            this.grounded = false;
            this.isGliding = false;
            this.avatar.setGliderVisible(false);
          } else if (this.hasGlider && this.airTime > 0.25) {
            this.isGliding = !this.isGliding;
            this.avatar.setGliderVisible(this.isGliding);
          }
          this.jumpQueued = false;
        }

        if (this.isGliding) {
          this.verticalVel = Math.max(-2.4, this.verticalVel + this.gravity * 0.16 * stepDt);
          const glideSpd = 14.2 * Math.max(1.0, this.moveSpeedScale);
          if (wishLen > 0.001) {
            this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, wishX * glideSpd, Math.min(1, stepDt * 3.8));
            this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, wishZ * glideSpd, Math.min(1, stepDt * 3.8));
          } else {
            const fwdX = Math.sin(this.characterYaw);
            const fwdZ = Math.cos(this.characterYaw);
            this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, fwdX * 8.5, Math.min(1, stepDt * 1.5));
            this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, fwdZ * 8.5, Math.min(1, stepDt * 1.5));
          }
        } else {
          this.verticalVel += this.gravity * stepDt;
          if (this.grounded && this.verticalVel < -1.5) {
            this.verticalVel = -1.5;
          }
        }
      }

      const prevVerticalVel = this.verticalVel;
      const result = this.physics.movePlayer(
        this.velocity.x * stepDt,
        this.verticalVel * stepDt,
        this.velocity.z * stepDt
      );

      const wasGrounded = this.grounded;
      this.position.copy(result.pos);
      this.grounded = result.grounded;

      // 全图防下陷硬底保护：非水体区域若因地形三角形弦差或坡道接缝出现任何下穿，立即托回解析地面高度，100% 杜绝陷地！
      if (!this.isSwimming && !inWaterPoly && this.sampleSafetyFloorFn) {
        const minSafeY = this.sampleSafetyFloorFn(this.position.x, this.position.z);
        if (this.position.y < minSafeY - 0.025) {
          this.position.y = minSafeY;
          this.physics.setPlayerPosition(this.position.x, this.position.y, this.position.z);
          this.grounded = true;
          if (this.verticalVel < 0) this.verticalVel = 0;
        }
      }
      if (this.grounded) {
        this.airTime = 0;
        if (this.isGliding) {
          this.isGliding = false;
          this.avatar.setGliderVisible(false);
        }
      } else {
        this.airTime += stepDt;
      }
      if (!wasGrounded && this.grounded && prevVerticalVel < -11.5 && !this.isSwimming && !this.isGliding) {
        const dmg = Math.round(Math.min(22, Math.max(10, (Math.abs(prevVerticalVel) - 10) * 2.2)));
        this.onHardFall?.(dmg);
      }
      if (this.grounded && this.verticalVel < 0) {
        this.verticalVel = 0;
      }

      // 光滑圆柱树干分离（贴树走动丝滑不穿树）
      if (this.treeTrunks.length > 0) {
        const playerR = 0.34;
        for (const t of this.treeTrunks) {
          const dx = this.position.x - t.x;
          const dz = this.position.z - t.z;
          const minD = t.r + playerR;
          if (Math.abs(dx) > minD || Math.abs(dz) > minD) continue;
          const distSq = dx * dx + dz * dz;
          if (distSq > 1e-6 && distSq < minD * minD) {
            const dist = Math.sqrt(distSq);
            const push = minD - dist;
            this.position.x += (dx / dist) * push;
            this.position.z += (dz / dist) * push;
            this.physics.setPlayerPosition(this.position.x, this.position.y, this.position.z);
          }
        }
      }

      // 步行状态下与动态载具/车顶冲浪及 NPC 执行物理分离防穿模（走 Rapier movePlayer 安全滑移，绝不穿墙瞬移！）
      if (this.vehicleCollisionResolver) {
        const prevX = this.position.x;
        const prevZ = this.position.z;
        const vehRes = this.vehicleCollisionResolver(this.position, this.verticalVel, stepDt);
        if (vehRes.roofY !== null) {
          this.position.y = vehRes.roofY;
          this.position.x += vehRes.carryDx;
          this.position.z += vehRes.carryDz;
          this.physics.setPlayerPosition(this.position.x, this.position.y, this.position.z);
          this.grounded = true;
          this.verticalVel = 0;
          this.airTime = 0;
          if (this.isGliding) {
            this.isGliding = false;
            this.avatar.setGliderVisible(false);
          }
        } else {
          const pushX = this.position.x - prevX;
          const pushZ = this.position.z - prevZ;
          this.position.x = prevX;
          this.position.z = prevZ;
          if (Math.abs(pushX) > 0.005 || Math.abs(pushZ) > 0.005) {
            const slid = this.physics.movePlayer(pushX, 0, pushZ);
            this.position.copy(slid.pos);
            this.grounded = slid.grounded;
          }
        }
      }
      if (this.postMoveCollision) {
        const prevX = this.position.x;
        const prevZ = this.position.z;
        this.postMoveCollision(this.position, Math.hypot(this.velocity.x, this.velocity.z), stepDt);
        const pushX = this.position.x - prevX;
        const pushZ = this.position.z - prevZ;
        this.position.x = prevX;
        this.position.z = prevZ;
        if (Math.abs(pushX) > 0.005 || Math.abs(pushZ) > 0.005) {
          const slid = this.physics.movePlayer(pushX, 0, pushZ);
          this.position.copy(slid.pos);
          this.grounded = slid.grounded;
        }
      }
    }

    this.horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);

    // 按步频触发材质区分脚步声（木桥 / 石材广场与室内 / 草地）
    if (this.grounded && !this.isSwimming && this.horizontalSpeed > 0.65 && this.onFootstep) {
      this.stepTimer -= totalDt;
      if (this.stepTimer <= 0) {
        this.stepTimer = isSprinting ? 0.28 : 0.46;
        const surf: 'stone' | 'grass' | 'wood' = onBridge
          ? 'wood'
          : (this.position.x > -64 && this.position.x < 64 && this.position.z > -44 && this.position.z < 68)
            ? 'stone'
            : 'grass';
        this.onFootstep(surf);
      }
    } else {
      this.stepTimer = Math.min(this.stepTimer, 0.12);
    }

    if (this.cameraRig.mode === 'first') {
      this.characterYaw = Math.atan2(camForwardX, camForwardZ);
    } else if (wishLen > 0.01) {
      const targetYaw = Math.atan2(wishX, wishZ);
      const diff = Math.atan2(
        Math.sin(targetYaw - this.characterYaw),
        Math.cos(targetYaw - this.characterYaw)
      );
      this.characterYaw += diff * Math.min(1, totalDt * 12);
    }

    if (this.avatar.getActiveEmote() && (wishLen > 0.1 || !this.grounded || this.isSwimming)) {
      this.avatar.playEmote(null);
    }
    this.avatar.setFirstPersonHidden(this.cameraRig.mode === 'first' || this.cameraRig.isAimZoomActive());
    // 精确鞋底视觉贴地补偿 + 脚底接触影贴坡法向（草地/台阶/桥面 0 悬浮，沥青路面与广场不陷鞋底！）
    let shadowPitch = 0;
    let shadowRoll = 0;
    if (this.grounded && !this.isSwimming && this.sampleSurfaceVisualFn) {
      const sv = this.sampleSurfaceVisualFn(this.position.x, this.position.z, this.position.y);
      const targetLift = THREE.MathUtils.clamp(sv.liftY - this.position.y, 0, 0.055);
      this.visualLiftSmooth = THREE.MathUtils.lerp(this.visualLiftSmooth, targetLift, Math.min(1, totalDt * 18));
      const sinY = Math.sin(this.characterYaw);
      const cosY = Math.cos(this.characterYaw);
      // 将世界梯度 (dh/dx, dh/dz) 投影到人物朝向与侧向
      const fwdGrad = sv.slopeGx * sinY + sv.slopeGz * cosY;
      const rightGrad = sv.slopeGx * cosY - sv.slopeGz * sinY;
      shadowPitch = THREE.MathUtils.clamp(-Math.atan(fwdGrad), -0.35, 0.35);
      shadowRoll = THREE.MathUtils.clamp(Math.atan(rightGrad), -0.35, 0.35);
    } else {
      this.visualLiftSmooth = THREE.MathUtils.lerp(this.visualLiftSmooth, 0, Math.min(1, totalDt * 16));
    }
    this.avatar.root.position.set(this.position.x, this.position.y + this.visualLiftSmooth, this.position.z);
    this.avatar.root.rotation.y = this.characterYaw;
    this.avatar.updateGroundContactShadow(this.grounded, this.isSwimming, shadowPitch, shadowRoll);
    const effectiveSprint = isSprinting && this.moveSpeedScale >= 0.7;
    if (this.isSwimming) {
      this.swimPhase += totalDt * (this.horizontalSpeed > 0.4 ? 5.6 : 2.6);
      this.avatar.updateSwimmingPose(totalDt, this.swimPhase, this.horizontalSpeed);
    } else if (this.isGliding) {
      let bankTarget = 0;
      if (wishLen > 0.05) {
        const targetYaw = Math.atan2(wishX, wishZ);
        const yawDiff = Math.atan2(
          Math.sin(targetYaw - this.characterYaw),
          Math.cos(targetYaw - this.characterYaw)
        );
        bankTarget = THREE.MathUtils.clamp(-yawDiff * 0.55, -0.42, 0.42);
      }
      this.glideBankSmooth = THREE.MathUtils.lerp(this.glideBankSmooth, bankTarget, Math.min(1, totalDt * 7.5));
      this.avatar.updateGlidingPose(totalDt, this.horizontalSpeed, this.glideBankSmooth, this.verticalVel);
    } else {
      this.glideBankSmooth = 0;
      this.avatar.setPoseMode('normal');
      const animGrounded = this.grounded || (this.airTime < 0.16 && this.verticalVel <= 1.2);
      this.avatar.updateAnimation(totalDt, this.horizontalSpeed, effectiveSprint, animGrounded);
    }

    this.cameraRig.update(totalDt, this.position, this.horizontalSpeed, effectiveSprint, this.grounded || this.isSwimming);
  }
}
