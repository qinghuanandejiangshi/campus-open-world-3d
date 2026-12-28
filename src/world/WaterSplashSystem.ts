import * as THREE from 'three';

interface SplashDrop {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface WaterRipple {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  baseScale: number;
}

/**
 * 轻量对象池水面飞溅水花与扩散波纹系统：
 * - 玩家入水游泳 / 车辆涉水行驶或进水熄火时实时爆发白色水珠与扩散水环
 */
export class WaterSplashSystem {
  public readonly group = new THREE.Group();
  private drops: SplashDrop[] = [];
  private ripples: WaterRipple[] = [];
  private dropGeo = new THREE.SphereGeometry(0.11, 6, 5);
  private dropMat = new THREE.MeshBasicMaterial({
    color: 0xe8f6ff,
    transparent: true,
    opacity: 0.78,
  });
  private rippleGeo = new THREE.RingGeometry(0.45, 0.62, 24);

  constructor() {
    this.group.name = 'WaterSplashSystem';
    this.rippleGeo.rotateX(-Math.PI / 2);
  }

  public emitSplash(x: number, waterY: number, z: number, intensity = 1.0): void {
    const count = Math.min(18, Math.max(3, Math.round(6 * intensity)));
    for (let i = 0; i < count; i++) {
      if (this.drops.length > 90) break;
      const mesh = new THREE.Mesh(this.dropGeo, this.dropMat);
      const s = (0.55 + Math.random() * 0.9) * Math.min(1.5, 0.7 + intensity * 0.35);
      mesh.scale.setScalar(s);
      mesh.position.set(
        x + (Math.random() - 0.5) * 0.7 * intensity,
        waterY + 0.08,
        z + (Math.random() - 0.5) * 0.7 * intensity
      );
      this.group.add(mesh);
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.9 + Math.random() * 2.2) * Math.min(1.8, 0.7 + intensity * 0.45);
      this.drops.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(ang) * spd,
          (2.2 + Math.random() * 2.8) * Math.min(1.7, 0.75 + intensity * 0.35),
          Math.sin(ang) * spd
        ),
        life: 0.55 + Math.random() * 0.35,
        maxLife: 0.9,
      });
    }
    this.emitRipple(x, waterY, z, 0.9 + intensity * 0.6);
  }

  public emitRipple(x: number, waterY: number, z: number, scale = 1.0): void {
    if (this.ripples.length > 36) return;
    const mat = new THREE.MeshBasicMaterial({
      color: 0xdff4ff,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.rippleGeo, mat);
    mesh.position.set(x, waterY + 0.04, z);
    mesh.scale.setScalar(0.35 * scale);
    this.group.add(mesh);
    this.ripples.push({
      mesh,
      mat,
      life: 1.35,
      maxLife: 1.35,
      baseScale: scale,
    });
  }

  public update(dt: number): void {
    const safeDt = Math.min(dt, 0.06);

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.life -= safeDt;
      d.vel.y -= 11.5 * safeDt;
      d.mesh.position.addScaledVector(d.vel, safeDt);
      const scaleFade = Math.max(0.1, d.life / d.maxLife);
      d.mesh.scale.multiplyScalar(0.985 + 0.015 * scaleFade);
      if (d.life <= 0) {
        this.group.remove(d.mesh);
        this.drops.splice(i, 1);
      }
    }

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.life -= safeDt;
      const t = 1 - Math.max(0, r.life / r.maxLife);
      r.mesh.scale.setScalar(r.baseScale * (0.45 + t * 3.1));
      r.mat.opacity = 0.55 * (1 - t);
      if (r.life <= 0) {
        this.group.remove(r.mesh);
        r.mat.dispose();
        this.ripples.splice(i, 1);
      }
    }
  }
}
