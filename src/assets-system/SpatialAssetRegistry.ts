import * as THREE from 'three';
import { createSharedGltfLoader, mergeStaticGroupByMaterial, upgradeToPhysicalGlass, withAssetVer, type GlassPreset } from '../world/VisualPolish';
import type { SpatialAssetManifest, SpatialRegistryIndex } from '../types/spatial';

export interface LoadedSpatialAsset {
  manifest: SpatialAssetManifest;
  baseUrl: string;
  modelUrl: string;
  template: THREE.Group;
  resolvedReferences: string[];
}

/**
 * 标准化空间资产注册与热替换中心：
 * - 统一读取 /spatial-assets/registry.json 及各资产目录下的 asset.json + model.glb
 * - 用户在 Blender 中修改并覆盖任意空间资产目录下的 model.glb 后，刷新页面即可零代码生效
 */
export class SpatialAssetRegistry {
  public index!: SpatialRegistryIndex;
  private assets = new Map<string, LoadedSpatialAsset>();
  private gltfLoader = createSharedGltfLoader();

  public async loadAll(
    onlyIds?: Set<string>,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<void> {
    const res = await fetch(withAssetVer('/spatial-assets/registry.json'));
    if (!res.ok) throw new Error(`加载空间资产注册表失败: ${res.status}`);
    this.index = await res.json();

    const targets = onlyIds
      ? this.index.assets.filter((entry) => onlyIds.has(entry.id))
      : this.index.assets;

    let done = 0;
    const total = Math.max(1, targets.length);
    onProgress?.(0, total);

    await Promise.all(
      targets.map(async (entry) => {
        const mRes = await fetch(withAssetVer(entry.manifestUrl));
        if (!mRes.ok) throw new Error(`加载资产清单失败: ${entry.manifestUrl}`);
        const manifest: SpatialAssetManifest = await mRes.json();
        const baseUrl = entry.manifestUrl.substring(0, entry.manifestUrl.lastIndexOf('/'));
        const modelUrl = manifest.externalModelUrl ?? `${baseUrl}/${manifest.model ?? 'model.glb'}`;

        const gltf = await this.gltfLoader.loadAsync(withAssetVer(modelUrl));
        const template = this.prepareTemplate(gltf.scene, manifest);
        const resolvedReferences = (manifest.references ?? []).map((rel) =>
          rel.startsWith('/') ? rel : new URL(rel, window.location.origin + baseUrl + '/').pathname
        );

        this.assets.set(manifest.id, {
          manifest,
          baseUrl,
          modelUrl,
          template,
          resolvedReferences,
        });
        done++;
        onProgress?.(done, total);
      })
    );
  }

  /** Phase 2 后台按需分帧增量加载未预载的空间资产（逐个串行解析 + 每资产间隔一帧，彻底消除同时解析多个 GLB 的瞬时卡死！） */
  public async loadAdditional(
    extraIds: Set<string>,
    onEachLoaded?: (id: string) => Promise<void> | void
  ): Promise<Set<string>> {
    const loadedNow = new Set<string>();
    if (!this.index) return loadedNow;
    const targets = this.index.assets.filter((entry) => extraIds.has(entry.id) && !this.assets.has(entry.id));
    if (targets.length === 0) return loadedNow;
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    for (const entry of targets) {
      try {
        const mRes = await fetch(withAssetVer(entry.manifestUrl));
        if (!mRes.ok) continue;
        const manifest: SpatialAssetManifest = await mRes.json();
        const baseUrl = entry.manifestUrl.substring(0, entry.manifestUrl.lastIndexOf('/'));
        const modelUrl = manifest.externalModelUrl ?? `${baseUrl}/${manifest.model ?? 'model.glb'}`;
        const gltf = await this.gltfLoader.loadAsync(withAssetVer(modelUrl));
        await nextFrame();
        const template = this.prepareTemplate(gltf.scene, manifest);
        const resolvedReferences = (manifest.references ?? []).map((rel) =>
          rel.startsWith('/') ? rel : new URL(rel, window.location.origin + baseUrl + '/').pathname
        );
        this.assets.set(manifest.id, { manifest, baseUrl, modelUrl, template, resolvedReferences });
        loadedNow.add(manifest.id);
        await nextFrame();
        if (onEachLoaded) await onEachLoaded(manifest.id);
        await nextFrame();
      } catch (err) {
        console.warn('后台流式加载资产失败:', entry.id, err);
      }
    }
    return loadedNow;
  }

  private prepareTemplate(rawScene: THREE.Group, manifest: SpatialAssetManifest): THREE.Group {
    const root = new THREE.Group();
    root.name = `Asset_${manifest.id}`;

    const upgradedMats = new Map<THREE.Material, THREE.Material>();
    rawScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        const mapOne = (raw: THREE.Material): THREE.Material => {
          if (!(raw instanceof THREE.MeshStandardMaterial)) return raw;
          const cached = upgradedMats.get(raw);
          if (cached) return cached;
          const nm = raw.name || '';
          if (nm.includes('Glass')) {
            let preset: GlassPreset = 'curtain';
            if (nm.includes('LobbyGlass')) preset = 'arch_lobby';
            else if (
              nm.includes('Med_CurtainGlass') ||
              nm.includes('WestCol_CurtainGlass') ||
              nm.includes('Lib_LowE_Glass')
            ) {
              preset = 'arch_curtain';
            } else if (nm.includes('Lobby')) preset = 'lobby';
            else if (nm.includes('Balustrade')) preset = 'balustrade';
            else if (nm.includes('Skylight')) preset = 'skylight';
            else if (nm.includes('BusStop') || nm.includes('NB_')) preset = 'prop';
            const phys = upgradeToPhysicalGlass(raw, preset);
            upgradedMats.set(raw, phys);
            mesh.castShadow = false;
            return phys;
          }
          if (nm === 'Mat_Lib_InteriorWarm') {
            raw.color.setHex(0xf6ecda);
            raw.emissive.setHex(0xffe9c4);
            raw.emissiveIntensity = 0.16;
            raw.roughness = 0.80;
            raw.envMapIntensity = 0.72;
            raw.needsUpdate = true;
          } else {
            raw.envMapIntensity = 0.90;
          }
          upgradedMats.set(raw, raw);
          return raw;
        };

        mesh.material = Array.isArray(mesh.material)
          ? mesh.material.map(mapOne)
          : mapOne(mesh.material);
      }
    });

    if (manifest.origin === 'auto-ground') {
      rawScene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(rawScene);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      rawScene.position.set(-center.x, -box.min.y, -center.z);
      if (manifest.dimensions?.height && size.y > 0.01) {
        root.scale.setScalar(manifest.dimensions.height / size.y);
      }
    }

    // 对静态无活动骨骼的多部件地标/道具按材质合批（大幅削减图书馆 47→21、组合座椅 16→4 等 DrawCall）
    const MERGEABLE_STATIC_ASSETS = new Set([
      'jsu-library',
      'modular-seating',
      'campus-bus-stop',
      'campus-bike-rack',
      'campus-century-ding',
      'campus-gate-wingwall',
      'campus-flagpole-plaza',
      'campus-boundary-fence',
    ]);
    if (MERGEABLE_STATIC_ASSETS.has(manifest.id)) {
      mergeStaticGroupByMaterial(rawScene, { namePrefix: `Asset_${manifest.id}` });
    }

    root.add(rawScene);
    return root;
  }

  public get(assetId: string): LoadedSpatialAsset | undefined {
    return this.assets.get(assetId);
  }

  public listAll(): LoadedSpatialAsset[] {
    return Array.from(this.assets.values());
  }

  public instantiate(assetId: string): THREE.Group {
    const entry = this.assets.get(assetId);
    if (!entry) throw new Error(`未找到空间资产: ${assetId}`);
    return entry.template.clone(true);
  }
}
