import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SpatialAssetRegistry } from './SpatialAssetRegistry';

/**
 * 内置「空间资产 360° 独立检视台 (Asset Studio)」：
 * - 允许单独隔离查看任意一件空间资产（图书馆、大学生角色、双头灯笼路灯、红梅树、木栈道等）
 * - 支持 OrbitControls 360° 自由旋转、缩放、平移与 1 米基准标尺网格
 * - 同屏并排显示官网真实参考照片与 Blender 热替换路径，方便逐处对照验收
 */
export class AssetStudio {
  public isActive = false;
  public readonly studioScene = new THREE.Scene();
  public readonly studioCamera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private previewContainer = new THREE.Group();
  private gridHelper: THREE.GridHelper;
  private panelEl: HTMLElement;
  private selectEl: HTMLSelectElement;
  private metaEl: HTMLElement;
  private refsEl: HTMLElement;

  constructor(
    private readonly registry: SpatialAssetRegistry,
    private readonly domElement: HTMLElement,
    dayEnv: THREE.Texture,
    onExitStudio: () => void
  ) {
    this.studioScene.background = new THREE.Color(0x162030);
    this.studioScene.environment = dayEnv;
    this.studioScene.environmentIntensity = 1.05;

    const sun = new THREE.DirectionalLight(0xfff7e8, 2.5);
    sun.position.set(80, 110, 95);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const d = 85;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.camera.far = 350;
    sun.shadow.bias = -0.0004;
    this.studioScene.add(sun);

    const fill = new THREE.HemisphereLight(0xcbe4ff, 0x3b4654, 0.75);
    this.studioScene.add(fill);

    // 检视台底盘与米制网格
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(95, 95, 0.3, 64),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 })
    );
    pedestal.position.y = -0.16;
    pedestal.receiveShadow = true;
    this.studioScene.add(pedestal);

    this.gridHelper = new THREE.GridHelper(180, 90, 0x38bdf8, 0x334155);
    this.gridHelper.position.y = 0.01;
    this.studioScene.add(this.gridHelper);

    this.studioScene.add(this.previewContainer);

    this.studioCamera = new THREE.PerspectiveCamera(
      50,
      window.innerWidth / window.innerHeight,
      0.2,
      1200
    );
    this.controls = new OrbitControls(this.studioCamera, this.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enabled = false;

    // 构建检视台侧边 UI 面板
    this.panelEl = document.createElement('div');
    this.panelEl.className = 'studio-panel hidden';
    this.panelEl.innerHTML = `
      <div class="studio-header">
        <div>
          <div class="studio-badge">SPATIAL ASSET STUDIO</div>
          <h3>空间资产 360° 独立检视台</h3>
        </div>
        <button class="hud-btn active" id="studio-back-btn">返回场景漫游</button>
      </div>
      <label class="studio-label">选择要检视的独立空间资产：</label>
      <select class="studio-select" id="studio-asset-select"></select>
      <div class="studio-view-btns">
        <button class="tp-btn" data-angle="south">正南正面</button>
        <button class="tp-btn" data-angle="se">东南湖岸角</button>
        <button class="tp-btn" data-angle="sw">西南广场角</button>
        <button class="tp-btn" data-angle="east">东侧百叶面</button>
        <button class="tp-btn" data-angle="west">西侧塔楼面</button>
      </div>
      <div class="studio-meta" id="studio-meta"></div>
      <div class="studio-refs" id="studio-refs"></div>
    `;
    document.body.appendChild(this.panelEl);

    this.selectEl = this.panelEl.querySelector('#studio-asset-select')!;
    this.metaEl = this.panelEl.querySelector('#studio-meta')!;
    this.refsEl = this.panelEl.querySelector('#studio-refs')!;

    for (const item of this.registry.listAll()) {
      const opt = document.createElement('option');
      opt.value = item.manifest.id;
      opt.textContent = `[${item.manifest.category}] ${item.manifest.name}`;
      this.selectEl.appendChild(opt);
    }

    this.selectEl.addEventListener('change', () => {
      this.inspectAsset(this.selectEl.value);
    });

    this.panelEl.querySelector('#studio-back-btn')!.addEventListener('click', () => {
      onExitStudio();
    });

    this.panelEl.querySelectorAll<HTMLButtonElement>('[data-angle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.snapCameraAngle(btn.dataset.angle ?? 'south');
      });
    });
  }

  private currentRadius = 90;
  private currentCenterY = 12;

  public enter(defaultAssetId = 'jsu-library') {
    this.isActive = true;
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.controls.enabled = true;
    this.panelEl.classList.remove('hidden');
    this.selectEl.value = defaultAssetId;
    this.inspectAsset(defaultAssetId);
  }

  public exit() {
    this.isActive = false;
    this.controls.enabled = false;
    this.panelEl.classList.add('hidden');
  }

  public inspectAsset(assetId: string) {
    const asset = this.registry.get(assetId);
    if (!asset) return;

    this.previewContainer.clear();
    const instance = this.registry.instantiate(assetId);
    this.previewContainer.add(instance);

    // 根据资产真实包围盒自适应调整检视镜头距离
    instance.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(instance);
    const size = new THREE.Vector3();
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 1.5);
    this.currentRadius = maxDim * 1.08;
    this.currentCenterY = Math.max(0.8, size.y * 0.42);

    this.snapCameraAngle(assetId === 'jsu-library' ? 'se' : 'south');

    const m = asset.manifest;
    const dimText = m.dimensions
      ? `${m.dimensions.width}m × ${m.dimensions.depth}m × ${m.dimensions.height}m`
      : `身高 ${m.heightMeters ?? 1.76}m`;

    this.metaEl.innerHTML = `
      <div><strong>资产 ID：</strong><code>${m.id}</code></div>
      <div><strong>真实尺度：</strong>${dimText}</div>
      <div><strong>模型文件：</strong><code>public${asset.modelUrl}</code></div>
      <div class="studio-tip">💡 可在 Blender 中直接打开上述 <code>.glb</code> 修改并覆盖保存，刷新网页自动热替换！</div>
      ${m.description ? `<p class="studio-desc">${m.description}</p>` : ''}
    `;

    if (asset.resolvedReferences.length > 0) {
      this.refsEl.innerHTML = `
        <div class="studio-label">官网实景对照参考图（点击可放大对比）：</div>
        <div class="studio-ref-grid">
          ${asset.resolvedReferences
            .map((url) => `<a href="${url}" target="_blank"><img src="${url}" alt="实景参考" /></a>`)
            .join('')}
        </div>
      `;
    } else {
      this.refsEl.innerHTML = '';
    }
  }

  private snapCameraAngle(angle: string) {
    const r = this.currentRadius;
    const y = this.currentCenterY;
    this.controls.target.set(0, y * 0.85, 0);
    if (angle === 'south') {
      this.studioCamera.position.set(2, y * 0.9, r * 0.98);
    } else if (angle === 'se') {
      this.studioCamera.position.set(r * 0.78, y * 0.82, r * 0.72);
    } else if (angle === 'sw') {
      this.studioCamera.position.set(-r * 0.78, y * 0.82, r * 0.72);
    } else if (angle === 'east') {
      this.studioCamera.position.set(r * 0.96, y * 0.85, 8);
    } else if (angle === 'west') {
      this.studioCamera.position.set(-r * 0.96, y * 0.85, 8);
    }
    this.controls.update();
  }

  public onResize(width: number, height: number) {
    this.studioCamera.aspect = width / height;
    this.studioCamera.updateProjectionMatrix();
  }

  public update() {
    if (this.isActive) {
      this.controls.update();
    }
  }
}
