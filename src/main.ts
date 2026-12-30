import './styles/main.css';
import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { CampusUltraCinemaShader } from './world/CampusUltraShaders';
import type { ZoneConfig, ZoneTeleport } from './types/spatial';
import { SpatialAssetRegistry } from './assets-system/SpatialAssetRegistry';
import { AssetStudio } from './assets-system/AssetStudio';
import { RealisticEnvironment, type HdriBundle } from './world/Environment';
import { buildBoundedEnclaveStage } from './world/BoundedEnclaveStage';
import { SOUTH_AXIS_ASSET_IDS } from './world/SouthCeremonialAxis';
import { loadAlignedLibraryDistrict } from './world/LibraryDistrictData';
import { CampusNpcManager } from './world/CampusNpcManager';
import { CampusVehicleManager, type VehicleKind } from './world/CampusVehicleManager';
import { CampusAudio } from './world/CampusAudio';
import { CampusAtmosphere } from './world/CampusAtmosphere';
import { CampusGameplayManager, type MissionId } from './world/CampusGameplayManager';
import { CampusWeaponSystem, WEAPON_DEFS, buildWeaponMesh, type WeaponDef, type WeaponKind } from './world/CampusWeaponSystem';
import { CampusShopSystem } from './world/CampusShopSystem';
import { CampusStoryQuestManager, type StoryHooks } from './world/CampusStoryQuestManager';
import { CampusCollectiblesManager } from './world/CampusCollectiblesManager';
import {
  clearAuthSession,
  countBits10,
  createDefaultProfile,
  getOrCreatePlayerUid,
  getTitleLabel,
  getUnlockedTitles,
  loadAuthSession,
  loadCampusProfile,
  resetGuestUid,
  saveAuthSession,
  saveCampusProfile,
  setPlayerUid,
  type OwnableVehicleId,
  type OwnableWeaponId,
} from './world/CampusProfileStore';
import {
  ASSET_BUILD_VER,
  DEFERRED_STAGE_ASSET_IDS,
  preloadCoreGroundTextures,
  updateContactShadowOpacity,
  withAssetVer,
  type QualityTier,
} from './world/VisualPolish';
import { WaterSplashSystem } from './world/WaterSplashSystem';
import { PhysicsWorld } from './physics/PhysicsWorld';
import { ALL_AVATAR_PRESETS, PLAYABLE_AVATARS, SANTA_AVATAR_PRESET, StudentCharacter, resolvePlayableAvatarId } from './player/StudentCharacter';
import { buildCampusChristmasDecor, ENABLE_CHRISTMAS_DECOR } from './world/CampusChristmasDecor';
import { CameraRig } from './player/CameraRig';
import { PlayerController } from './player/PlayerController';
import { HudOverlay, type ShopItemId } from './ui/HudOverlay';
import { MobileControls } from './ui/MobileControls';
import { MultiplayerManager } from './world/MultiplayerManager';

function setBootProgress(pct: number, text: string): void {
  const bar = document.getElementById('boot-bar');
  const status = document.getElementById('boot-status');
  const pctEl = document.getElementById('boot-pct');
  if (bar) bar.style.width = `${Math.max(4, Math.min(100, pct))}%`;
  if (status) status.textContent = text;
  if (pctEl) pctEl.textContent = `${Math.round(Math.max(0, Math.min(100, pct)))}%`;
}

function hideBootLoader(): void {
  const el = document.getElementById('boot-loader');
  if (!el) return;
  el.classList.add('hidden');
  window.setTimeout(() => el.remove(), 480);
}

function showBootError(msg: string): void {
  const errEl = document.getElementById('boot-error');
  const btn = document.getElementById('boot-retry-btn');
  const status = document.getElementById('boot-status');
  if (status) status.textContent = '加载遇到异常';
  if (errEl) {
    errEl.style.display = 'block';
    errEl.textContent = `场景初始化失败：${msg}`;
  }
  if (btn) btn.style.display = 'inline-block';
}

function makeFallbackHdri(): HdriBundle {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 8;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 8);
  grad.addColorStop(0, '#60a5fa');
  grad.addColorStop(1, '#dbeafe');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 8);
  const day = new THREE.CanvasTexture(c);
  day.mapping = THREE.EquirectangularReflectionMapping;
  day.colorSpace = THREE.SRGBColorSpace;
  return { dayEnv: day, dayBg: day, sunsetEnv: day, sunsetBg: day };
}

async function loadHdris(renderer: THREE.WebGLRenderer): Promise<HdriBundle> {
  try {
    const rgbe = new RGBELoader();
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const [dayRaw, sunsetRaw] = await Promise.all([
      rgbe.loadAsync('/assets/hdri/citrus_orchard_puresky_1k.hdr'),
      rgbe.loadAsync('/assets/hdri/evening_road_01_puresky_1k.hdr'),
    ]);
    dayRaw.mapping = THREE.EquirectangularReflectionMapping;
    sunsetRaw.mapping = THREE.EquirectangularReflectionMapping;

    const dayEnv = pmrem.fromEquirectangular(dayRaw).texture;
    const sunsetEnv = pmrem.fromEquirectangular(sunsetRaw).texture;
    pmrem.dispose();

    return { dayEnv, dayBg: dayRaw, sunsetEnv, sunsetBg: sunsetRaw };
  } catch {
    return makeFallbackHdri();
  }
}

async function bootstrap() {
  try {
    const curUrl = new URL(window.location.href);
    if (curUrl.searchParams.get('_v') === ASSET_BUILD_VER) {
      curUrl.searchParams.delete('_v');
      window.history.replaceState(null, '', curUrl.pathname + curUrl.search + curUrl.hash);
    }
  } catch { /* ignore */ }
  const container = document.getElementById('app')!;

  const isTouchDevice = MobileControls.detectTouchDevice();
  const getViewportSize = () => {
    const rawW = window.visualViewport?.width ?? window.innerWidth;
    const rawH = window.visualViewport?.height ?? window.innerHeight;
    document.documentElement.style.setProperty('--vp-w', `${rawW}px`);
    document.documentElement.style.setProperty('--vp-h', `${rawH}px`);
    const forced = isTouchDevice && rawH > rawW * 1.02;
    document.documentElement.classList.toggle('force-landscape', forced);
    return forced ? { w: rawH, h: rawW } : { w: rawW, h: rawH };
  };
  const initVp = getViewportSize();

  // 在创建主渲染器前做 1ms 离屏显卡预探测：仅 CPU 软渲染关闭高开销抗锯齿，所有真 GPU（含手机）保持 MSAA 开启
  let gpuRendererStr = '';
  try {
    const probeCanvas = document.createElement('canvas');
    const pgl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (pgl) {
      const dbg = pgl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) gpuRendererStr = String(pgl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
      pgl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { /* ignore */ }
  const isSoftwareGpu = /swiftshader|llvmpipe|software|basic render|mesa/i.test(gpuRendererStr);
  // 精准识别 Intel HD/UHD/GMA 及 AMD 入门级低带宽核显 PC（含 Radeon 610M/620M/640M/660M/Vega 3-8/通用 Radeon Graphics 集显，
  // 严格排除 RX 独显 / 780M / 880M / 890M / Iris Xe / Arc / Apple Silicon / RTX / GTX 与手机）
  const isWeakDesktopGpu =
    !isTouchDevice &&
    !isSoftwareGpu &&
    !/\b(rtx|gtx|rx\s*\d|radeon\s*pro|780m|880m|890m|iris\s*xe|arc\b|apple)/i.test(gpuRendererStr) &&
    /intel.*(hd graphics|uhd graphics|gma)|geforce (gt |mx\d)|radeon.*(6[0-6]0m|vega\s*[3-8]\b|r[2-7]\b)|amd radeon\(tm\) graphics/i.test(gpuRendererStr);

  // 老核显 PC 与软渲染关闭高带宽 4×MSAA，立省 35%~50% 片元填充与显存带宽；其余所有独显与真手机保持 MSAA 开启
  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGpu && !isWeakDesktopGpu,
    powerPreference: 'high-performance',
  });
  if (!gpuRendererStr) {
    try {
      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) gpuRendererStr = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
    } catch { /* ignore */ }
  }
  const isWeakGpu =
    isSoftwareGpu ||
    isWeakDesktopGpu ||
    /intel.*(hd|uhd)|mali|maleoon|adreno.*(5\d\d|6[0-4]\d)/i.test(gpuRendererStr) ||
    /Android|iPhone|iPad/i.test(navigator.userAgent);
  const useCompactLowBudget = isTouchDevice || isWeakDesktopGpu || isSoftwareGpu;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.15));
  renderer.setSize(initVp.w, initVp.h);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.domElement.className = 'webgl-canvas';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  // 抬升 near 0.15 → 0.30（双倍增强中远距深度缓冲精度，彻底根治路面标线与坡道 Z-fighting 闪烁！）
  const camera = new THREE.PerspectiveCamera(56, initVp.w / Math.max(1, initVp.h), 0.30, 620);

  // 高清 / 极高档专属 100% GPU 电影级后处理管线（4×MSAA HalfFloat HDR + 体积丁达尔阳光 + CAS 微锐化 + 暖阳冷影分级 + ACES 泛光；低/中档完全绕过零开销！）
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const composerTarget = new THREE.WebGLRenderTarget(initVp.w, initVp.h, {
    type: THREE.HalfFloatType,
    samples: isWebGL2 && !isTouchDevice ? 4 : 0,
  });
  const composer = new EffectComposer(renderer, composerTarget);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(initVp.w, initVp.h);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(initVp.w, initVp.h), 0.22, 0.48, 0.90);
  composer.addPass(bloomPass);
  const cinemaPass = new ShaderPass(CampusUltraCinemaShader);
  composer.addPass(cinemaPass);
  composer.addPass(new OutputPass());
  let useComposer = false;
  let updateCinemaUniforms = (): void => {};
  const renderMainScene = () => {
    if (useComposer) {
      updateCinemaUniforms();
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  };

  // 0. 启动前即识别设备形态、初始画质档与测试模式（用于分级贴图、两阶段流式加载与按需 HDRI）
  const urlSearch = new URLSearchParams(window.location.search);
  const isAntQaMode = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) && urlSearch.get('qa') === 'ant';
  let initialQuality: QualityTier = isWeakGpu || isTouchDevice ? 'low' : 'medium';
  let userLockedQuality = false;
  try {
    const savedQ = localStorage.getItem('ujs_quality_v2');
    if (savedQ === 'low' || savedQ === 'medium' || savedQ === 'high' || savedQ === 'ultra') {
      initialQuality = savedQ;
      userLockedQuality = true;
    }
  } catch { /* ignore */ }

  // 1. 先加载轻量区域配置并切分 Phase 1（首屏核心资产）与 Phase 2（室内/远景大型延后资产，立省 ~3.9MB 首屏阻塞！）
  setBootProgress(10, '正在读取校园地图配置…');
  const zoneResp = await fetch(withAssetVer('/spatial-assets/zones/library-enclave/zone.json'));
  if (!zoneResp.ok) throw new Error(`加载区域配置失败: ${zoneResp.status}`);
  const zone: ZoneConfig = await zoneResp.json();
  const allNeededAssetIds = new Set(zone.placements.map((p) => p.assetId));
  for (const id of SOUTH_AXIS_ASSET_IDS) allNeededAssetIds.add(id);

  const spawnParam = urlSearch.get('spawn');
  const phase1Ids = new Set<string>();
  const phase2Ids = new Set<string>();
  for (const id of allNeededAssetIds) {
    const forcePhase1 =
      (spawnParam === 'sanshan_building' && (id === 'jsu-sanshan' || id === 'sanshan-desk-chair')) ||
      (spawnParam === 'library_lobby' && id === 'jsu-library-interior') ||
      (spawnParam === 'art_college' && id === 'jsu-art-college') ||
      (spawnParam === 'pharmacy_college' && id === 'jsu-pharmacy-college') ||
      (spawnParam === 'mechanical_college' && id === 'campus-mechanical-college');
    if (DEFERRED_STAGE_ASSET_IDS.has(id) && !forcePhase1) {
      phase2Ids.add(id);
    } else {
      phase1Ids.add(id);
    }
  }

  // 并行加载地形路网、首屏核心资产与主角模型（非首屏大建筑与室内延后流式下载，手机端开屏秒进！）
  setBootProgress(18, isTouchDevice ? '正在加载手机轻量化核心场景…' : '正在下载核心建筑、树木与校园地形…');
  const registry = new SpatialAssetRegistry();
  const student = new StudentCharacter();
  const [district] = await Promise.all([
    loadAlignedLibraryDistrict(),
    preloadCoreGroundTextures(isTouchDevice || initialQuality === 'low'),
    registry.loadAll(phase1Ids, (done, total) => {
      setBootProgress(18 + (done / total) * 58, `正在加载核心 3D 资产（${done}/${total}）…`);
    }),
    student.loadFromSpatialAsset(),
  ]);

  // 2. 先用 0 KB 程序化天空反射瞬启；2.5MB 真 HDRI 严格按需加载（流畅档与手机中低档零下载！）
  setBootProgress(80, '正在构建天空光影与校园中轴…');
  const env = new RealisticEnvironment(scene, renderer, makeFallbackHdri());
  const tmpCinemaSunDir = new THREE.Vector3();
  const tmpCinemaCamDir = new THREE.Vector3();
  const tmpCinemaSunWorld = new THREE.Vector3();
  const tmpCinemaSunCol = new THREE.Color();
  updateCinemaUniforms = () => {
    const u = cinemaPass.uniforms;
    const pr = renderer.getPixelRatio();
    u.uResolution.value.set(renderer.domElement.clientWidth * pr || 1280, renderer.domElement.clientHeight * pr || 720);
    env.getSunDirection(tmpCinemaSunDir);
    camera.getWorldDirection(tmpCinemaCamDir);
    const sunAlign = tmpCinemaCamDir.dot(tmpCinemaSunDir);
    tmpCinemaSunWorld.copy(camera.position).addScaledVector(tmpCinemaSunDir, 500).project(camera);
    u.uSunScreenPos.value.set(tmpCinemaSunWorld.x * 0.5 + 0.5, tmpCinemaSunWorld.y * 0.5 + 0.5);
    env.getSunColor(tmpCinemaSunCol);
    u.uSunColor.value.copy(tmpCinemaSunCol);
    u.uSunsetFactor.value = env.getSunsetFactor();
    u.uNightFactor.value = env.getNightFactor();
    const isUltra = qualityTier === 'ultra';
    const isRain = env.getWeather() === 'rain';
    if (isUltra && !isRain && env.getNightFactor() < 0.72) {
      const facing = THREE.MathUtils.smoothstep(sunAlign, 0.25, 0.90);
      const baseRay = env.getSunsetFactor() > 0.2 ? 0.34 : 0.22;
      u.uGodRayStrength.value = baseRay * facing * (1.0 - env.getNightFactor());
    } else {
      u.uGodRayStrength.value = 0.0;
    }
  };
  const studioFallbackEnv = scene.environment ?? makeFallbackHdri().dayEnv;
  let hdriRequested = false;
  const ensureHdrisLoaded = (tier: QualityTier) => {
    if (hdriRequested) return;
    // 流畅档（全端）与手机标准档均使用轻量程序化 IBL，节省 2.53MB HDRI 流量与显存！
    const needRealHdri = isTouchDevice ? (tier === 'high' || tier === 'ultra') : tier !== 'low';
    if (!needRealHdri) return;
    hdriRequested = true;
    void loadHdris(renderer).then((hdris) => env.upgradeHdris(hdris));
  };
  ensureHdrisLoaded(initialQuality);

  // 3. 构建高精细真实校园生态舞台（按设备与档位自动匹配 512px/1024px WebP 贴图与植被流式策略）
  const maxAniso = Math.min(
    isTouchDevice ? (initialQuality === 'low' ? 1 : 4) : (initialQuality === 'low' ? 2 : 8),
    renderer.capabilities.getMaxAnisotropy()
  );
  const stage = buildBoundedEnclaveStage(zone, registry, district, maxAniso, {
    isMobile: isTouchDevice,
    initialQuality,
  });
  env.setLampAnchors(stage.lampAnchors);
  env.setSanshanTransform(stage.sanshanTransform);
  stage.setLightMode(env.getPreset());
  scene.add(stage.stageGroup);

  // 3.1 飘落红梅花瓣与盘旋飞鸟生态氛围
  const atmosphere = new CampusAtmosphere();
  scene.add(atmosphere.group);

  // 4. 初始化 Rapier 物理世界（含真实建筑网格、3 座跨河微拱桥、坡道、树干与校园教育超市碰撞）
  setBootProgress(90, '正在初始化物理碰撞与多人联机系统…');
  const physics = new PhysicsWorld();
  await physics.init(zone.bounds);
  const shopSystem = new CampusShopSystem(stage.sampleGroundHeight);
  shopSystem.setLightMode(env.getPreset());
  scene.add(shopSystem.group);
  const christmasDecor = buildCampusChristmasDecor(stage.sampleGroundHeight, district.bridge);
  christmasDecor.setLightMode(env.getPreset());
  christmasDecor.setQualityLevel(initialQuality, initialQuality === 'low' ? useCompactLowBudget : isTouchDevice);
  scene.add(christmasDecor.group);
  physics.registerTerrainHeightfield(stage.terrainHeightfield);
  physics.registerStaticMeshes(stage.trimeshColliders);
  physics.registerBoxColliders([...stage.boxColliders, ...shopSystem.getBoxColliders(), ...christmasDecor.boxColliders]);

  // 5. 全套 Web Audio 校园音景 + 水面飞溅波纹特效 + 核心玩法系统
  const audio = new CampusAudio();
  const waterSplash = new WaterSplashSystem();
  scene.add(waterSplash.group);
  const gameplay = new CampusGameplayManager(audio);
  scene.add(gameplay.group);
  const storyQuest = new CampusStoryQuestManager(
    district.sampleDriveSurfaceHeight,
    audio,
    (x, z) => district.isBlockedByWater(x, z, 0.8) || district.isPointInBuilding(x, z, 1.0)
  );
  storyQuest.setSanshanTransform(stage.sanshanTransform);
  scene.add(storyQuest.group);

  const collectibles = new CampusCollectiblesManager(district.sampleDriveSurfaceHeight);
  collectibles.setSanshanTransform(stage.sanshanTransform);
  scene.add(collectibles.group);

  // 加载有界本地核心存档（体积恒定 < 500B）
  const profile = loadCampusProfile();
  gameplay.cash = profile.cash;
  gameplay.score = profile.score;
  gameplay.topSpeedKmh = profile.topSpeedKmh;
  gameplay.deliveriesDone = profile.deliveriesDone;
  gameplay.taxiDone = profile.taxiDone;
  collectibles.setBadgesMask(profile.badgesMask);

  let playerUid = isAntQaMode ? 'u_antqa000001' : getOrCreatePlayerUid();
  let authSession = isAntQaMode ? null : loadAuthSession();
  if (authSession?.uid && /^u_[a-z0-9]{8,20}$/.test(authSession.uid)) {
    playerUid = authSession.uid;
    setPlayerUid(playerUid);
  }
  const detectClientMeta = () => {
    const ua = navigator.userAgent || '';
    const os = /iPhone|iPad|iPod/i.test(ua)
      ? 'iOS'
      : /Android/i.test(ua)
        ? 'Android'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'macOS'
          : /Windows/i.test(ua)
            ? 'Windows'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Other';
    const browser = /MicroMessenger/i.test(ua)
      ? 'WeChat'
      : /Edg\//i.test(ua)
        ? 'Edge'
        : /Chrome\//i.test(ua)
          ? 'Chrome'
          : /Safari\//i.test(ua) && !/Chrome\//i.test(ua)
            ? 'Safari'
            : /Firefox\//i.test(ua)
              ? 'Firefox'
              : 'Other';
    const sw = Math.round(window.screen?.width || window.innerWidth || 0);
    const sh = Math.round(window.screen?.height || window.innerHeight || 0);
    const dpr = Math.round((window.devicePixelRatio || 1) * 10) / 10;
    return {
      device: (isTouchDevice ? 'mobile' : 'desktop') as 'mobile' | 'desktop',
      os,
      browser,
      screen: `${sw}x${sh}@${dpr}`,
    };
  };
  const clientMeta = detectClientMeta();
  let telemetryFps = 0;
  let telemetryLastSentAt = 0;
  let telemetryTimerAccum = 0;
  let telemetryFpsAccum = 0;
  let telemetryFpsFrames = 0;
  let pushTelemetrySnapshot = (_force = false): void => { /* initialized below */ };

  const persistProfile = () => {
    profile.cash = gameplay.cash;
    profile.score = gameplay.score;
    profile.topSpeedKmh = gameplay.topSpeedKmh;
    profile.deliveriesDone = gameplay.deliveriesDone;
    profile.taxiDone = gameplay.taxiDone;
    profile.badgesMask = collectibles.getBadgesMask();
    saveCampusProfile(profile);
    pushTelemetrySnapshot(false);
  };

  // 5.1 校园可拾取近战武器系统（5 种日常趣味武器 × 14 点位）
  const weaponSystem = new CampusWeaponSystem(district.sampleDriveSurfaceHeight, district, stage.treeTrunks);
  scene.add(weaponSystem.group);

  // 6. 挂载已并行加载完毕的主角 + 初始化多人联机管理器
  scene.add(student.root);
  const multiplayer = new MultiplayerManager();
  scene.add(multiplayer.group);

  // Phase 2：略作 600ms 错峰后，逐栋分帧流式挂载与注册 Rapier 碰撞体（每帧 <= 4.5ms + compileAsync，彻底消除后台加载完成瞬间的整帧卡死！）
  if (phase2Ids.size > 0) {
    window.setTimeout(() => {
      void registry.loadAdditional(phase2Ids, async (loadedId) => {
        const mounted = stage.mountDeferredAssets(new Set([loadedId]));
        if (mounted.trimeshColliders.length > 0) {
          await physics.registerStaticMeshesAsync(mounted.trimeshColliders, 4.5);
        }
        if (mounted.boxColliders.length > 0) {
          physics.registerBoxColliders(mounted.boxColliders);
        }
        stage.setLightMode(env.getPreset());
        stage.setQualityLevel(qualityTier, useCompactLowBudget);
        updateContactShadowOpacity(scene, qualityTier === 'low');
        void renderer.compileAsync(scene, camera).catch(() => {});
      });
    }, 600);
  }

  // 7-8. 后台静默并行加载校园 NPC 与载具车队（分帧错峰提交，杜绝就位瞬间卡顿！）
  const npcManager = new CampusNpcManager();
  npcManager.setSanshanTransform(stage.sanshanTransform);
  const vehicleManager = new CampusVehicleManager();
  scene.add(npcManager.group);
  scene.add(vehicleManager.group);
  const yieldFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  void Promise.all([
    npcManager.loadAll(
      district.sampleDriveSurfaceHeight,
      audio,
      physics,
      (x, z) => district.isBlockedByWater(x, z, 0.8) || district.isPointInBuilding(x, z, 0.6)
    ),
    vehicleManager.loadAll(district, zone.bounds, audio, physics, waterSplash),
  ])
    .then(async () => {
      vehicleManager.setLightMode(env.getPreset());
      vehicleManager.setQualityLevel(qualityTier, qualityTier === 'low' ? useCompactLowBudget : isTouchDevice);
      await yieldFrame();
      npcManager.setQualityLevel(qualityTier, qualityTier === 'low' ? useCompactLowBudget : isTouchDevice);
      const allObstacleCircles = [...stage.treeTrunks, ...christmasDecor.obstacleCircles];
      npcManager.setTreeTrunks(allObstacleCircles);
      vehicleManager.setTreeTrunks(stage.treeTrunks);
      storyQuest.setPhysicsAndObstacles(physics, allObstacleCircles);
      await yieldFrame();
      storyQuest.setNpcRigFactory((assetId, h, coatHex) => npcManager.cloneCharacterRig(assetId, h, coatHex));
      storyQuest.refreshVisuals();
      updateContactShadowOpacity(scene, qualityTier === 'low');
      await yieldFrame();
      // 后台异步预编译新增写实角色与载具着色器，消除移动时首次入镜导致的同步编译卡顿
      void renderer.compileAsync(scene, camera).catch(() => {});
      hud?.showToast('🚌 校园师生与校巴车队已全部就位');
    })
    .catch((err) => console.warn('后台加载师生/载具失败:', err));

  // 圣诞期间图书馆广场正中央 (0.5, 38.2) 矗立 17.5m 巨型闪烁圣诞树：自动将默认出生/传送点调至花岗岩上广场南缘 (0.5, 45.2) 正面仰望圣诞树与图书馆全景（远离车道且节后关闭开关自动还原！）
  if (ENABLE_CHRISTMAS_DECOR && zone.teleports[0]?.id === 'south_plaza') {
    zone.teleports[0] = {
      ...zone.teleports[0],
      pos: [0.5, 0.05, 45.2],
      yaw: 0.0,
      pitch: 0.16,
    };
  }
  const spawn = (spawnParam && zone.teleports.find((t) => t.id === spawnParam)) || zone.teleports[0];
  const cameraRig = new CameraRig(camera, renderer.domElement, physics);
  cameraRig.setGroundSampler(district.sampleDriveSurfaceHeight);
  npcManager.setImpactCallback((strength) => cameraRig.triggerShake(strength));
  npcManager.setSmokeBlocker((a, b) => shopSystem.isLineBlockedBySmoke(a, b));
  vehicleManager.onWallCrash = (strength) => cameraRig.triggerShake(strength);

  const player = new PlayerController(
    physics,
    student,
    cameraRig,
    spawn.pos[0],
    spawn.pos[1],
    spawn.pos[2],
    spawn.yaw,
    spawn.pitch
  );
  player.hasGlider = profile.hasGlider;
  player.setFootstepCallback((surf) => audio.playFootstep(surf));
  player.setTreeTrunks(stage.treeTrunks);
  player.setWaterPhysics(
    (x, z) => district.sampleWaterYAt(x, z),
    (x, y, z, intensity) => {
      waterSplash.emitSplash(x, y, z, intensity);
      if (intensity > 0.7) audio.playWaterSplash(intensity);
    },
    (x, z) => district.sampleBridgeHeight(x, z) !== null,
    (x, z) => district.isBlockedByWater(x, z, 0.0)
  );
  player.setSurfaceVisualAligner(
    (x, z, curY) => {
      const onBr = district.sampleBridgeHeight(x, z) !== null;
      const h0 = district.sampleDriveSurfaceHeight(x, z);
      const eps = 0.45;
      const gx = (district.sampleDriveSurfaceHeight(x + eps, z) - district.sampleDriveSurfaceHeight(x - eps, z)) / (eps * 2);
      const gz = (district.sampleDriveSurfaceHeight(x, z + eps) - district.sampleDriveSurfaceHeight(x, z - eps)) / (eps * 2);
      // 室外路面/广场网格视觉高于地形碰撞约 0.044m；仅在未上桥/未进高台室内且紧贴地表时做温和补偿，防鞋底陷路面
      const nearTerrain = !onBr && Math.abs(curY - h0) < 0.075;
      const liftY = nearTerrain ? h0 + 0.040 : curY;
      return { liftY, slopeGx: gx, slopeGz: gz };
    },
    (x, z) => district.sampleDriveSurfaceHeight(x, z)
  );
  player.setVehicleCollisionResolver((pos, verticalVel, dt) =>
    vehicleManager.resolvePedestrianCollision(pos, 0.36, verticalVel, dt)
  );
  player.setPostMoveCollision((pos, speed, dt) => {
    npcManager.resolvePlayerInteraction(pos, speed, dt);
    storyQuest.resolvePlayerCollision(pos);
  });

  // 9. 内置 360° 空间资产独立检视台与玩家生命/武器状态
  let hud!: HudOverlay;
  let mobileControls!: MobileControls;
  const storyHooks: StoryHooks = {
    onShowDialogue: (lines, onFinish) => hud.showDialogue(lines, onFinish),
    onToast: (msg) => hud.showToast(msg),
    onChapterComplete: (evt) => {
      gameplay.cash += evt.rewardCash;
      gameplay.score += evt.rewardScore;
      persistProfile();
      refreshArmoryUi();
      const bonusPart = evt.bonusLabel ? ` · 额外获赠「${evt.bonusLabel}」` : '';
      hud.showStoryClearBanner(
        `第 ${evt.chapterNo} 章：${evt.title}`,
        evt.rankFrom,
        evt.rankTo,
        `+¥${evt.rewardCash} 饭卡钱 · +${evt.rewardScore} 积分${bonusPart}`,
        evt.isFinal
      );
      hud.renderStoryMenu(storyQuest.getChapterSummaries(), storyQuest.getCurrentRank());
      hud.updateStoryRank(storyQuest.getCurrentRank());
      multiplayer.sendMissionDone({
        missionName: evt.isFinal ? '母校登顶世界第一！' : `主线第${evt.chapterNo}章`,
        detail: evt.isFinal ? 'QS #1 荣耀加冕' : `#${evt.rankFrom}→#${evt.rankTo}`,
        cashGain: evt.rewardCash,
        scoreGain: evt.rewardScore,
        totalCash: gameplay.cash,
        totalScore: gameplay.score,
      });
    },
    onStageBusAtStation: () => {
      const bus = vehicleManager.getVehicleById('shuttle_1');
      if (bus) {
        bus.pos.set(-24.0, district.sampleDriveSurfaceHeight(-24.0, 118.0) + 0.04, 118.0);
        bus.yaw = Math.PI * 0.45;
        bus.speed = 0;
        bus.isFlooded = false;
        bus.root.position.copy(bus.pos);
        bus.root.rotation.set(0, bus.yaw, 0);
      }
    },
    onTriggerWanted: (reason, level) => {
      gameplay.addWanted('witness_alert', level >= 2 ? 32 : 16);
      vehicleManager.dispatchPatrolNear(player.position);
      npcManager.dispatchSecurityNear(player.position);
      hud.showToast(`🚨 ${reason}`);
    },
    onClearWanted: () => {
      gameplay.clearWanted();
      npcManager.cancelPendingWitnesses();
    },
    onGrantBonus: (chapterNo) => {
      if (chapterNo === 2) {
        if (!profile.ownedWeapons.includes('water_gun')) {
          profile.ownedWeapons.push('water_gun');
          persistProfile();
          refreshArmoryUi();
        }
        // 若玩家当前正手持更高战力的拾取武器（如长柄雨伞/扫把/高数书等），先安全保留在背包且不强制顶替！
        if (!equippedWeapon) {
          equippedWeapon = WEAPON_DEFS.water_gun;
          student.attachWeapon(buildWeaponMesh('water_gun'), 'water_gun');
        } else if (PICKUP_WEAPON_KINDS.has(equippedWeapon.kind) && !carriedPickups.includes(equippedWeapon.kind)) {
          carriedPickups.push(equippedWeapon.kind);
        }
        smokeCharges += 1;
        syncWeaponUiState();
        refreshArmoryUi();
      } else if (chapterNo === 4) {
        playerArmor = playerMaxArmor;
        nitroCharges += 2;
        refreshArmoryUi();
      }
    },
    onEnemyAttackPlayer: (dmg, enemyName) => damagePlayer(dmg, `被「${enemyName}」抢夺偷袭`),
  };
  const playerMaxHp = 100;
  const playerMaxArmor = 100;
  let playerHp = playerMaxHp;
  let playerArmor = 0;
  let energyDrinkTimer = 0;
  let smokeCharges = 0;
  let nitroCharges = 0;
  let hurtRegenDelay = 0;
  let hurtFlashTimer = 0;
  let playerInvulnTimer = 0;
  let meleeCooldown = 0;
  let meleeComboStep: 0 | 1 | 2 = 0;
  let meleeComboResetTimer = 0;
  let pendingMeleeHit: {
    delay: number;
    dmg: number;
    range: number;
    label: string;
    isFinisher: boolean;
  } | null = null;
  let pendingDownedRespawn: {
    timer: number;
    finalize: () => void;
  } | null = null;
  let tankCannonCooldown = 0;
  let indoorStudyTimer = 0;
  let studySubsidyCooldown = 0;
  let rankTick = 0;
  let hitstopTimer = 0;
  const PICKUP_WEAPON_KINDS = new Set<WeaponKind>(['branch', 'umbrella', 'broom', 'textbook', 'cone']);
  let carriedPickups: WeaponKind[] = [];
  let preferredBaseAvatarId: 'campus-student' | 'student-female' = 'campus-student';
  let equippedWeapon: WeaponDef | null = null;
  let isHoldingFire = false;
  let isAimZooming = false;
  let rightMouseDownAt = 0;
  let zoomWasActiveOnDown = false;
  let lastReloadToastAt = 0;
  const tmpCamDir = new THREE.Vector3();
  const tmpCamRight = new THREE.Vector3();
  const tmpCamUp = new THREE.Vector3();
  const tmpAimPoint = new THREE.Vector3();
  const tmpMuzzlePos = new THREE.Vector3();
  const tmpShotDir = new THREE.Vector3();
  const tmpSunDir = new THREE.Vector3();
  const tmpProjScreenMat = new THREE.Matrix4();
  const cameraFrustum = new THREE.Frustum();

  const refreshArmoryUi = () => {
    if (!hud) return;
    hud.markShopOwned(profile.ownedWeapons, profile.ownedVehicles, profile.hasGlider);
    hud.updateArmory({
      ownedWeapons: profile.ownedWeapons,
      carriedPickups: [...carriedPickups],
      ownedVehicles: profile.ownedVehicles,
      hasGlider: profile.hasGlider,
      hasSantaPack: profile.hasSantaPack,
      currentAvatarId: student.currentAvatarId,
      unlockedTitles: getUnlockedTitles(profile, storyQuest.getCompletedCount()),
      activeTitle: profile.activeTitle,
      badgesCount: collectibles.getCollectedCount(),
      equippedWeaponKind: equippedWeapon?.kind ?? null,
      smokeCharges,
      nitroCharges,
    });
  };

  const syncWeaponUiState = () => {
    const isDrivingTank = vehicleManager.activeVehicle?.kind === 'tank';
    const mode = isDrivingTank
      ? 'tank'
      : equippedWeapon?.kind === 'rocket_launcher'
        ? 'rocket_launcher'
        : equippedWeapon?.kind === 'water_sniper'
          ? 'water_sniper'
          : equippedWeapon?.kind === 'water_gun'
            ? 'water_gun'
            : 'melee';
    const isUpperCarryRanged =
      !isDrivingTank &&
      (mode !== 'melee' || equippedWeapon?.kind === 'megaphone');
    const allowZoom = isDrivingTank
      ? isAimZooming && !studio.isActive
      : (mode === 'water_sniper' || mode === 'rocket_launcher') && isAimZooming && !vehicleManager.activeVehicle && !studio.isActive;
    const badgeBonus = collectibles.getCollectedCount() >= 10 ? 1.1 : 1.0;
    const baseScale = (equippedWeapon?.moveSpeedScale ?? 1.0) * badgeBonus;
    const finalScale = energyDrinkTimer > 0 ? Math.max(baseScale, badgeBonus) * 1.4 : baseScale;
    player.setMoveSpeedScale(finalScale);
    student.setRangedMode(isUpperCarryRanged, mode === 'water_sniper' || mode === 'rocket_launcher');
    cameraRig.setAimZoom(allowZoom);
    if (!vehicleManager.activeVehicle && !multiplayer.isRiding()) {
      student.setFirstPersonHidden(cameraRig.mode === 'first' || allowZoom);
    }
    hud.setAimMode(mode, allowZoom);
    refreshArmoryUi();
  };

  /** 将当前手持武器直接掉落在指定位置（被保卫处抓获时调用） */
  const dropEquippedWeaponAt = (pos: THREE.Vector3): WeaponDef | null => {
    if (!equippedWeapon) return null;
    const old = equippedWeapon;
    if (PICKUP_WEAPON_KINDS.has(old.kind)) {
      carriedPickups = carriedPickups.filter((k) => k !== old.kind);
      weaponSystem.dropWeapon(old.kind, pos, Math.sin(player.characterYaw), Math.cos(player.characterYaw));
    }
    equippedWeapon = null;
    isAimZooming = false;
    isHoldingFire = false;
    student.attachWeapon(null);
    syncWeaponUiState();
    return old;
  };

  const damagePlayer = (amount: number, reason: string, killerPlayerId?: string) => {
    if (amount <= 0 || pendingDownedRespawn) return;
    const rawAmount = amount;
    const bypassInvuln = rawAmount >= 80 || reason.includes('炸毁') || reason.includes('摔落');
    if (playerInvulnTimer > 0 && !bypassInvuln) return;

    let blockedByShield = false;
    if (vehicleManager.activeVehicle?.kind === 'tank') {
      amount = Math.max(2, Math.round(amount * 0.25));
    } else if (equippedWeapon?.kind === 'riot_shield' && !vehicleManager.activeVehicle) {
      amount = Math.max(2, Math.round(amount * 0.35));
      blockedByShield = true;
      student.triggerShieldBlock();
    }

    const hadArmor = playerArmor > 0;
    let remaining = amount;
    let absorbed = 0;
    if (playerArmor > 0) {
      absorbed = Math.min(playerArmor, remaining);
      playerArmor -= absorbed;
      remaining -= absorbed;
    }
    if (remaining > 0) playerHp = Math.max(0, playerHp - remaining);

    playerInvulnTimer = bypassInvuln ? 0.12 : 0.45;
    hurtRegenDelay = 4.5;
    hurtFlashTimer = 0.35;
    hud.triggerDamageVignette();

    if (blockedByShield) {
      hud.showCombatDelta(`🛡️ 格挡 -${Math.round(amount)}`, 'block');
    } else if (absorbed > 0 && remaining <= 0) {
      hud.showCombatDelta(`护甲 -${Math.round(absorbed)}`, 'armor');
    } else if (absorbed > 0 && remaining > 0) {
      hud.showCombatDelta(`护甲 -${Math.round(absorbed)} · -${Math.round(remaining)} HP`, 'dmg');
    } else if (remaining > 0) {
      hud.showCombatDelta(`-${Math.round(remaining)} HP`, 'dmg');
    }
    if (hadArmor && playerArmor <= 0) {
      hud.showCombatDelta('🛡️ 护甲破裂！', 'break');
      hud.showToast('🛡️ 护甲已耗尽！可在右上角「背包」快速补购护甲');
    }

    if (amount >= 14) hitstopTimer = Math.max(hitstopTimer, 0.034);
    audio.playPlayerHurt();
    cameraRig.triggerShake(Math.min(0.34, 0.08 + amount * 0.01));

    if (playerHp <= 0) {
      const bustPos = (vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position).clone();
      pendingMeleeHit = null;
      isHoldingFire = false;
      isAimZooming = false;

      const finishRespawn = (onAfterReset: () => void) => {
        const doReset = () => {
          playerHp = playerMaxHp;
          playerInvulnTimer = 2.0;
          player.clearKnockdown();
          if (vehicleManager.activeVehicle) exitActiveVehicle(false);
          const p0 = zone.teleports[0];
          player.teleportTo(p0.pos[0], p0.pos[1], p0.pos[2], p0.yaw, p0.pitch);
          onAfterReset();
        };
        if (!vehicleManager.activeVehicle && !player.isSwimming && !multiplayer.isRiding()) {
          // 真实倒地 1.65s 后再送往校医院复活，告别生硬 1 帧瞬移
          const pushX = -Math.sin(player.characterYaw);
          const pushZ = -Math.cos(player.characterYaw);
          player.startKnockdown(pushX, pushZ, 5.4, true);
          hud.showCombatDelta('体力耗尽 · 送往校医院…', 'break');
          pendingDownedRespawn = { timer: 1.65, finalize: doReset };
        } else {
          doReset();
        }
      };

      if (gameplay.wantedLevel >= 3 && killerPlayerId) {
        const dropped = dropEquippedWeaponAt(bustPos);
        gameplay.clearWanted();
        npcManager.cancelPendingWitnesses();
        gameplay.score = Math.max(0, gameplay.score - 120);
        multiplayer.sendBountyClaim(
          killerPlayerId,
          dropped
            ? { kind: dropped.kind, label: dropped.label, x: bustPos.x, y: bustPos.y, z: bustPos.z }
            : null
        );
        hud.showGlobalRedAlert(
          '💰 悬赏已被领走',
          dropped
            ? `你被其他玩家终结，武器【${dropped.label}】已掉落现场，送往校医院抢救`
            : '你被其他玩家终结，¥100 悬赏赏金已由对方领走！',
          5200
        );
        finishRespawn(() => {});
        return;
      }
      const killedByPolice = reason.includes('特警') || gameplay.wantedLevel >= 3;
      if (killedByPolice) {
        const dropped = dropEquippedWeaponAt(bustPos);
        gameplay.clearWanted();
        npcManager.cancelPendingWitnesses();
        gameplay.score = Math.max(0, gameplay.score - 120);
        gameplay.spendCash(Math.min(gameplay.cash, 20));
        multiplayer.sendPoliceKilled(
          dropped
            ? { kind: dropped.kind, label: dropped.label, x: bustPos.x, y: bustPos.y, z: bustPos.z }
            : null
        );
        hud.showGlobalRedAlert(
          '💀 已被警方当场击毙',
          dropped
            ? `武器【${dropped.label}】已掉落现场，扣除 120 积分并送往校医院抢救`
            : '在 ★★★ 红色通缉中拒捕，扣除 120 积分并送往校医院抢救',
          5500
        );
        finishRespawn(() => {});
        return;
      }
      if (gameplay.wantedLevel > 0 && reason.includes('保卫处')) {
        const dropped = dropEquippedWeaponAt(bustPos);
        multiplayer.sendBusted(
          gameplay.wantedLevel,
          dropped
            ? { kind: dropped.kind, label: dropped.label, x: bustPos.x, y: bustPos.y, z: bustPos.z }
            : null
        );
        if (dropped) {
          hud.showToast(`手中的 ${dropped.icon} ${dropped.label} 已掉落在被捕现场`);
        }
      }
      gameplay.clearWanted();
      npcManager.cancelPendingWitnesses();
      gameplay.score = Math.max(0, gameplay.score - 30);
      finishRespawn(() => {
        hud.showToast(`因「${reason}」体力耗尽，已送往校医院休养（-30 积分）`);
      });
      return;
    }

    // 存活受击物理动作反馈：重击（>=26 或火箭/撞击）击倒爬起，轻击触发自然上半身受击硬直
    if (!vehicleManager.activeVehicle && !player.isSwimming && !multiplayer.isRiding()) {
      const heavyKnock = !blockedByShield && (rawAmount >= 26 || reason.includes('火箭') || reason.includes('撞'));
      if (heavyKnock && !player.isKnockedDown()) {
        const backX = -Math.sin(player.characterYaw) + (Math.random() - 0.5) * 0.35;
        const backZ = -Math.cos(player.characterYaw) + (Math.random() - 0.5) * 0.35;
        player.startKnockdown(backX, backZ, THREE.MathUtils.clamp(3.6 + rawAmount * 0.11, 4.2, 7.6), false);
        playerInvulnTimer = Math.max(playerInvulnTimer, 1.65);
        pendingMeleeHit = null;
      } else if (!player.isKnockedDown()) {
        student.triggerHitFlinch(Math.random() > 0.5 ? 1 : -1);
      }
    }
  };

  player.onHardFall = (dmg) => damagePlayer(dmg, '高处摔落');
  vehicleManager.onPlayerDamaged = (dmg, reason) => damagePlayer(dmg, reason);

  npcManager.onPlayerHitNpc = (_npcName, isSecurity) => {
    const msg = gameplay.addWanted(isSecurity ? 'hit_security' : 'hit_npc', 1);
    if (msg) hud.showToast(msg);
  };
  npcManager.onWitnessAlert = (witnessName) => {
    const msg = gameplay.addWanted('witness_alert', 1);
    hud.showToast(msg ? `${witnessName} 已向保卫处报警！${msg}` : `${witnessName} 已向保卫处报警！`);
    const target = vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position;
    vehicleManager.dispatchPatrolNear(target);
    npcManager.dispatchSecurityNear(target);
  };
  vehicleManager.onAiDriverEvent = (msg) => hud.showToast(msg);
  gameplay.onSpeedFlash = () => hud.triggerSpeedFlash();
  gameplay.onWantedRaised = (lvl, prevLvl) => {
    const target = vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position;
    vehicleManager.dispatchPatrolNear(target);
    npcManager.dispatchSecurityNear(target);
    if (lvl >= 3 && prevLvl < 3) {
      npcManager.dispatchPoliceNear(target);
      audio.playRedAlertSiren();
      hud.showGlobalRedAlert(
        '🚨 全局红色通缉 ★★★',
        '你已惊动市局公安特警！特警已持枪出动，有权当场击毙！',
        6800
      );
      multiplayer.sendRedAlert('校内重大恶性袭扰事件');
    }
  };

  const performPlayerAttack = () => {
    if (studio.isActive || pendingDownedRespawn || player.isKnockedDown()) return;
    if (vehicleManager.activeVehicle) {
      if (vehicleManager.activeVehicle.kind !== 'tank') return;
      if (tankCannonCooldown > 0) {
        if (performance.now() - lastReloadToastAt > 900) {
          lastReloadToastAt = performance.now();
          hud.showToast(`🛡️ 坦克 120mm 主炮装填中（还需 ${tankCannonCooldown.toFixed(1)}s）`);
        }
        return;
      }
      audio.unlock();
      tankCannonCooldown = 3.2;
      const blastRadius = 11.5;
      const blastDamage = 120;
      const maxRange = 220;
      const muzzlePos = new THREE.Vector3();
      const muzzleFwd = new THREE.Vector3();
      if (!vehicleManager.getTankMuzzlePose(muzzlePos, muzzleFwd)) return;

      camera.getWorldDirection(tmpCamDir).normalize();
      const minCamHitDist = isAimZooming
        ? 3.0
        : Math.max(4.0, camera.position.distanceTo(vehicleManager.activeVehicle.pos) + 2.5);
      let aimDist = maxRange;
      const camWall = physics.raycastObstacle(camera.position, tmpCamDir, maxRange);
      if (camWall !== null && camWall > minCamHitDist) aimDist = camWall;
      tmpAimPoint.copy(camera.position).addScaledVector(tmpCamDir, aimDist);

      tmpShotDir.subVectors(tmpAimPoint, muzzlePos);
      const distToAim = tmpShotDir.length();
      if (distToAim > 0.2) tmpShotDir.divideScalar(distToAim);
      else tmpShotDir.copy(muzzleFwd);
      let hitDist = Math.min(maxRange, distToAim > 0.2 ? distToAim + 0.4 : maxRange);
      const muzzleWall = physics.raycastObstacle(muzzlePos, tmpShotDir, hitDist);
      if (muzzleWall !== null && muzzleWall > 2.5 && muzzleWall < hitDist) {
        hitDist = muzzleWall;
      }
      const targetPos = muzzlePos.clone().addScaledVector(tmpShotDir, hitDist);

      vehicleManager.triggerTankRecoil();
      audio.playRocketLaunch(1.25);
      cameraRig.triggerShake(0.32);
      multiplayer.sendRocketShot(muzzlePos, targetPos);
      weaponSystem.spawnRocketBolt(
        muzzlePos,
        targetPos,
        (impactPos) => {
          const refPos = vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position;
          const dToMe = Math.hypot(impactPos.x - refPos.x, impactPos.z - refPos.z, (impactPos.y - refPos.y) * 0.8);
          const vol = dToMe <= 140 ? Math.max(0.2, 1 - dToMe / 140) : 0;
          if (vol > 0) audio.playExplosion(vol);
          if (dToMe < 52) cameraRig.triggerShake(Math.min(0.55, (1 - dToMe / 52) * 0.55));

          const npcHits = npcManager.applyExplosionDamage(impactPos, blastRadius, blastDamage, '坦克 120mm 主炮');
          const storyHits = storyQuest.applyExplosionDamage(impactPos, blastRadius, blastDamage, '坦克 120mm 主炮', storyHooks);
          const { hitNames: pvpNames, vehicleBlastPoints } = multiplayer.applyExplosionHitToRemotes(
            impactPos,
            blastRadius,
            blastDamage,
            '坦克 120mm 主炮'
          );
          const vehBlast = vehicleManager.applyExplosionToVehicles(impactPos, blastRadius);
          let destroyedPatrol = false;
          for (const dv of vehBlast.destroyed) {
            weaponSystem.spawnExplosion(dv.pos, 9.0);
            if (dv.isPatrol) destroyedPatrol = true;
          }
          for (const vp of vehicleBlastPoints) {
            weaponSystem.spawnExplosion(vp, 9.0);
          }
          if (destroyedPatrol) gameplay.addWanted('tank_cannon', 45);
          if (npcHits > 0 || storyHits > 0 || pvpNames.length > 0 || vehBlast.destroyed.length > 0) {
            hud.triggerHitConfirm();
          }
          if (pvpNames.length > 0) {
            const wMsg = gameplay.addWanted('tank_cannon', 2);
            hud.showToast(`💥 坦克主炮轰中 ${pvpNames.join('、')}！${wMsg ? ' · ' + wMsg : ''}`);
          } else if (vehBlast.destroyed.length > 0) {
            const wMsg = gameplay.addWanted('tank_cannon', 1);
            hud.showToast(`💥 坦克主炮摧毁了 ${vehBlast.destroyed.length} 辆载具！${wMsg ? ' · ' + wMsg : ''}`);
          } else if (npcHits > 0) {
            const wMsg = gameplay.addWanted('tank_cannon', 1);
            hud.showToast(`💥 坦克主炮轰飞了 ${npcHits} 名师生！${wMsg ? ' · ' + wMsg : ''}`);
          } else {
            const wMsg = gameplay.addWanted('tank_cannon', 1);
            if (wMsg) hud.showToast(wMsg);
          }
        },
        95,
        blastRadius
      );
      return;
    }
    if (meleeCooldown > 0) {
      if (equippedWeapon?.isExplosive && performance.now() - lastReloadToastAt > 1000) {
        lastReloadToastAt = performance.now();
        hud.showToast(`🚀 火箭筒正在装填中（还需 ${meleeCooldown.toFixed(1)}s）`);
      }
      return;
    }
    audio.unlock();

    if (equippedWeapon?.kind === 'megaphone') {
      meleeCooldown = equippedWeapon.cooldown ?? 8.0;
      student.triggerMegaphoneRaise();
      const affected = npcManager.triggerMegaphoneChaos(player.position, 25);
      audio.playBusHorn(1.1);
      cameraRig.triggerShake(0.14);
      multiplayer.sendChat(`📢 拿着恶搞大喇叭一嗓子吓跑了 ${affected} 名师生！`);
      hud.showToast(
        affected > 0
          ? `📢 大喇叭震慑成功！方圆 25m 内 ${affected} 名师生原地惊慌散开！`
          : `📢 喊了一嗓子，周围暂时没人路过~`
      );
      return;
    }

    if (equippedWeapon?.isExplosive) {
      const blastRadius = equippedWeapon.blastRadius ?? 9.5;
      const blastDamage = equippedWeapon.damage;
      const maxRange = equippedWeapon.range;
      const label = equippedWeapon.label;
      meleeCooldown = equippedWeapon.cooldown ?? 4.5;

      // 1. 从摄像机中心射线求取火箭落点（略过角色背后）
      camera.getWorldDirection(tmpCamDir).normalize();
      let aimDist = maxRange;
      const camWall = physics.raycastObstacle(camera.position, tmpCamDir, maxRange);
      if (camWall !== null && camWall > (cameraRig.mode === 'first' || isAimZooming ? 0.6 : 2.6)) {
        aimDist = camWall;
      }
      tmpAimPoint.copy(camera.position).addScaledVector(tmpCamDir, aimDist);

      player.characterYaw = Math.atan2(tmpCamDir.x, tmpCamDir.z);
      student.root.rotation.y = player.characterYaw;
      student.triggerRangedRecoil(true);
      audio.playRocketLaunch(1.0);
      cameraRig.triggerShake(0.18);

      if (isAimZooming || cameraRig.mode === 'first') {
        camera.matrixWorld.extractBasis(tmpCamRight, tmpCamUp, tmpShotDir);
        tmpMuzzlePos
          .copy(camera.position)
          .addScaledVector(tmpCamRight, 0.16)
          .addScaledVector(tmpCamUp, -0.10)
          .addScaledVector(tmpCamDir, 0.72);
      } else {
        student.getWeaponMuzzleWorldPos(tmpMuzzlePos);
      }
      tmpShotDir.subVectors(tmpAimPoint, tmpMuzzlePos);
      const distToAim = tmpShotDir.length();
      if (distToAim > 0.1) tmpShotDir.divideScalar(distToAim);
      else tmpShotDir.copy(tmpCamDir);

      let hitDist = Math.min(maxRange, distToAim > 0.1 ? distToAim + 0.3 : maxRange);
      const muzzleWall = physics.raycastObstacle(tmpMuzzlePos, tmpShotDir, hitDist);
      if (muzzleWall !== null && muzzleWall > 0.4 && muzzleWall < hitDist) {
        hitDist = muzzleWall;
      }
      const targetPos = tmpMuzzlePos.clone().addScaledVector(tmpShotDir, hitDist);
      const originCopy = tmpMuzzlePos.clone();

      multiplayer.sendRocketShot(originCopy, targetPos);
      weaponSystem.spawnRocketBolt(originCopy, targetPos, (impactPos) => {
        const refPos = vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position;
        const dToMe = Math.hypot(impactPos.x - refPos.x, impactPos.z - refPos.z, (impactPos.y - refPos.y) * 0.8);
        const vol = dToMe <= 110 ? Math.max(0.15, 1 - dToMe / 110) : 0;
        if (vol > 0) audio.playExplosion(vol);
        if (dToMe < 42) cameraRig.triggerShake(Math.min(0.45, (1 - dToMe / 42) * 0.45));

        const npcHits = npcManager.applyExplosionDamage(impactPos, blastRadius, blastDamage, label);
        const storyHits = storyQuest.applyExplosionDamage(impactPos, blastRadius, blastDamage, label, storyHooks);
        const { hitNames: pvpNames, vehicleBlastPoints } = multiplayer.applyExplosionHitToRemotes(
          impactPos,
          blastRadius,
          blastDamage,
          label
        );
        const vehBlast = vehicleManager.applyExplosionToVehicles(impactPos, blastRadius);
        let destroyedPatrol = false;
        for (const dv of vehBlast.destroyed) {
          weaponSystem.spawnExplosion(dv.pos, 8.5);
          if (dv.isPatrol) destroyedPatrol = true;
        }
        for (const vp of vehicleBlastPoints) {
          weaponSystem.spawnExplosion(vp, 8.5);
        }
        if (destroyedPatrol) {
          gameplay.addWanted('rocket_blast', 45);
        }
        if (npcHits > 0 || storyHits > 0 || pvpNames.length > 0 || vehBlast.destroyed.length > 0) {
          hud.triggerHitConfirm();
        }
        if (pvpNames.length > 0) {
          const wMsg = gameplay.addWanted('rocket_blast', 2);
          hud.showToast(`💥 火箭弹炸中 ${pvpNames.join('、')}！${wMsg ? ' · ' + wMsg : ''}`);
        } else if (vehBlast.destroyed.length > 0) {
          const wMsg = gameplay.addWanted('rocket_blast', 1);
          hud.showToast(`💥 已炸毁 ${vehBlast.destroyed.length} 辆载具！${wMsg ? ' · ' + wMsg : ''}`);
        } else if (npcHits > 0) {
          const wMsg = gameplay.addWanted('rocket_blast', 1);
          hud.showToast(`💥 火箭弹炸飞了 ${npcHits} 名师生！${wMsg ? ' · ' + wMsg : ''}`);
        } else {
          const wMsg = gameplay.addWanted('rocket_blast', 1);
          if (wMsg) hud.showToast(wMsg);
        }
        if (vehBlast.playerKilledInVehicle) {
          playerArmor = 0;
          damagePlayer(200, '连人带车被火箭弹炸毁');
        } else if (dToMe < 6.5) {
          damagePlayer(30, '被自己的火箭弹溅射波及');
        }
      });
      return;
    }

    if (equippedWeapon?.isRanged) {
      const isSniper = Boolean(equippedWeapon.sniperZoom);
      meleeCooldown = equippedWeapon.cooldown ?? 0.25;
      const maxRange = equippedWeapon.range;

      // 1. 先从摄像机中心射线求取准星指向点（略过角色背后障碍）
      camera.getWorldDirection(tmpCamDir).normalize();
      const camOrigin = camera.position;
      let aimDist = maxRange;
      const camWall = physics.raycastObstacle(camOrigin, tmpCamDir, maxRange);
      if (camWall !== null && camWall > (cameraRig.mode === 'first' || isAimZooming ? 0.5 : 2.6)) {
        aimDist = camWall;
      }
      tmpAimPoint.copy(camOrigin).addScaledVector(tmpCamDir, aimDist);

      // 2. 射击期间角色顺滑面向准星方向
      player.characterYaw = Math.atan2(tmpCamDir.x, tmpCamDir.z);
      student.root.rotation.y = player.characterYaw;
      student.triggerRangedRecoil();
      audio.playWaterGunShot(isSniper, 1.0);
      if (isSniper) cameraRig.triggerShake(0.085);

      // 3. 从枪口位置向准星目标发射（开镜隐藏模型时直接取狙击镜眼位右下枪口，零偏差！）
      if (isAimZooming || cameraRig.mode === 'first') {
        camera.matrixWorld.extractBasis(tmpCamRight, tmpCamUp, tmpShotDir);
        tmpMuzzlePos
          .copy(camera.position)
          .addScaledVector(tmpCamRight, 0.14)
          .addScaledVector(tmpCamUp, -0.12)
          .addScaledVector(tmpCamDir, 0.6);
      } else {
        student.getWeaponMuzzleWorldPos(tmpMuzzlePos);
      }
      tmpShotDir.subVectors(tmpAimPoint, tmpMuzzlePos);
      const distToAim = tmpShotDir.length();
      if (distToAim > 0.1) tmpShotDir.divideScalar(distToAim);
      else tmpShotDir.copy(tmpCamDir);

      let hitDist = Math.min(maxRange, distToAim > 0.1 ? distToAim + 0.5 : maxRange);
      const muzzleWall = physics.raycastObstacle(tmpMuzzlePos, tmpShotDir, hitDist);
      if (muzzleWall !== null && muzzleWall < hitDist) {
        hitDist = muzzleWall;
      }

      const npcHit = npcManager.raycastWaterShotNpc(
        tmpMuzzlePos,
        tmpShotDir,
        hitDist,
        equippedWeapon.damage,
        isSniper,
        equippedWeapon.label
      );
      if (npcHit && npcHit.dist < hitDist) {
        hitDist = npcHit.dist;
      }

      const storyHit = storyQuest.raycastWaterShot(
        tmpMuzzlePos,
        tmpShotDir,
        hitDist,
        equippedWeapon.damage,
        equippedWeapon.label,
        storyHooks
      );
      if (storyHit && storyHit.dist < hitDist) {
        hitDist = storyHit.dist;
      }

      const pvpHit = multiplayer.raycastWaterShotRemote(
        tmpMuzzlePos,
        tmpShotDir,
        hitDist,
        equippedWeapon.damage,
        equippedWeapon.label
      );
      if (pvpHit && pvpHit.dist < hitDist) {
        hitDist = pvpHit.dist;
      }

      const finalTarget = tmpMuzzlePos.clone().addScaledVector(tmpShotDir, hitDist);
      weaponSystem.spawnWaterBolt(tmpMuzzlePos, finalTarget, isSniper);
      multiplayer.sendWaterShot(tmpMuzzlePos, finalTarget, isSniper);

      if (npcHit || storyHit || pvpHit) {
        hud.triggerHitConfirm();
        if (pvpHit) {
          const wMsg = gameplay.addWanted('pvp_fight', 1);
          hud.showToast(
            wMsg
              ? `💧 水枪命中「${pvpHit.targetName}」（-${equippedWeapon.damage}）· ${wMsg}`
              : `💧 水枪命中「${pvpHit.targetName}」（-${equippedWeapon.damage}）`
          );
        }
      }
      return;
    }

    // 3 段连击近战系统：动作起手立即跨步挥击，在命中窗口顶点 (0.115s) 精准结算伤害（杜绝第 0 帧凭空扣血！）
    const comboNow = meleeComboStep;
    const isFinisher = comboNow === 2;
    meleeComboStep = ((comboNow + 1) % 3) as 0 | 1 | 2;
    meleeComboResetTimer = 1.15;
    meleeCooldown = isFinisher ? 0.50 : equippedWeapon?.cooldown ? Math.min(0.45, equippedWeapon.cooldown) : 0.36;

    student.triggerMeleeSwing(comboNow);
    player.applyCombatLunge(isFinisher ? 3.5 : 2.2);
    audio.playSwing();
    const baseDmg = equippedWeapon ? equippedWeapon.damage : 18;
    const dmg = isFinisher ? Math.round(baseDmg * 1.25) : baseDmg;
    const range = (equippedWeapon ? equippedWeapon.range : 2.0) + (isFinisher ? 0.25 : 0);
    const label = equippedWeapon ? equippedWeapon.label : '拳头';
    multiplayer.sendAttack(label);
    pendingMeleeHit = {
      delay: isFinisher ? 0.14 : 0.11,
      dmg,
      range,
      label,
      isFinisher,
    };
  };

  const handlePickupWeapon = () => {
    if (studio.isActive || vehicleManager.activeVehicle) return;
    // 若当前手持的是已存入背包的永久武器或随身拾取物品，则不将其丢在地上，直接保留在背包中随时切换！
    const prevKind = equippedWeapon?.kind ?? null;
    if (prevKind && PICKUP_WEAPON_KINDS.has(prevKind) && !carriedPickups.includes(prevKind)) {
      carriedPickups.push(prevKind);
    }
    const prevIsSafelyStored =
      prevKind !== null &&
      (carriedPickups.includes(prevKind) || profile.ownedWeapons.includes(prevKind as OwnableWeaponId));
    const picked = weaponSystem.pickupNearest(player.position, prevIsSafelyStored ? null : prevKind);
    if (!picked) {
      hud.showToast('附近没有可顺手拾取的校园物品（靠近扫把、路障、雨伞、水枪或狙击水枪按 Q）');
      return;
    }
    if (PICKUP_WEAPON_KINDS.has(picked.def.kind) && !carriedPickups.includes(picked.def.kind)) {
      carriedPickups.push(picked.def.kind);
    }
    equippedWeapon = picked.def;
    isAimZooming = false;
    student.attachWeapon(picked.mesh, picked.def.kind);
    syncWeaponUiState();
    const hint = picked.def.isExplosive
      ? '左键/X 发射范围爆炸火箭 · 右键/Z 瞄准 · 扛炮移速慢'
      : picked.def.sniperZoom
        ? '左键/X 远距离水束 · 右键/Z 开镜瞄准'
        : picked.def.isRanged
          ? '左键/X 连续喷射水柱'
          : '左键/X 挥击 · 已存入背包随时切换';
    hud.showToast(`已拾取 ${picked.def.icon} ${picked.def.label}（攻击力 ${picked.def.damage}）· ${hint}`);
  };

  const handleDropWeapon = () => {
    if (!equippedWeapon || vehicleManager.activeVehicle) return;
    const old = equippedWeapon;
    const isPickup = PICKUP_WEAPON_KINDS.has(old.kind);
    if (isPickup) {
      carriedPickups = carriedPickups.filter((k) => k !== old.kind);
      weaponSystem.dropWeapon(old.kind, player.position, Math.sin(player.characterYaw), Math.cos(player.characterYaw));
    }
    equippedWeapon = null;
    isAimZooming = false;
    isHoldingFire = false;
    student.attachWeapon(null);
    syncWeaponUiState();
    hud.showToast(
      isPickup
        ? `已丢下 ${old.label}，回到空手状态`
        : `已将永久武器「${old.label}」收回背包（按 I 随时再装备）`
    );
  };

  const studio = new AssetStudio(registry, renderer.domElement, studioFallbackEnv, () => {
    studio.exit();
    hud.setVisible(true);
    hud.showToast('已返回图书馆核心区漫游');
  });

  const openStudio = () => {
    hud.hideWelcome();
    hud.setVisible(false);
    studio.enter('jsu-library');
  };

  const safeRequestPointerLock = () => {
    audio.unlock();
    if (studio.isActive || isTouchDevice || mobileControls?.isEnabled()) return;
    try {
      const res = renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch {
      // ignore
    }
  };

  const exitActiveVehicle = (showToast = true) => {
    if (!vehicleManager.activeVehicle) return;
    const prevLabel = vehicleManager.activeVehicle.label;
    const exitSpot = vehicleManager.exitVehicle(student);
    player.setExternalControl(false);
    isAimZooming = false;
    isHoldingFire = false;
    if (exitSpot) {
      player.teleportTo(exitSpot.x, exitSpot.y, exitSpot.z, exitSpot.yaw + Math.PI, 0.04);
    }
    cameraRig.notifyModeTransition();
    syncWeaponUiState();
    if (showToast) hud.showToast(`已离开 ${prevLabel}`);
  };

  const exitRemoteRide = (showToast = true) => {
    const ride = multiplayer.getRidingState();
    const dname = ride?.driverName || '好友';
    const exitPos = ride?.exitPos;
    multiplayer.requestAlight();
    player.setExternalControl(false);
    student.setFirstPersonHidden(cameraRig.mode === 'first');
    if (exitPos) {
      const groundY = district.sampleDriveSurfaceHeight(exitPos.x, exitPos.z);
      player.teleportTo(exitPos.x, groundY, exitPos.z, ride?.yaw ?? player.characterYaw, 0.04);
    }
    cameraRig.notifyModeTransition();
    if (showToast) hud.showToast(`已从好友「${dname}」的车上下来`);
  };

  let lastPromptedRide: { id: string; name: string; vehLabel: string; at: number } | null = null;

  const handleToggleVehicle = () => {
    audio.unlock();
    if (multiplayer.isRiding()) {
      exitRemoteRide(true);
      return;
    }
    if (vehicleManager.activeVehicle) {
      exitActiveVehicle(true);
      return;
    }
    const target = vehicleManager.findNearestEnterable(player.position);
    let nearRide = multiplayer.findNearestRideableRemote(player.position, 1.8);
    if (
      !nearRide &&
      lastPromptedRide &&
      performance.now() - lastPromptedRide.at < 750
    ) {
      nearRide = {
        id: lastPromptedRide.id,
        name: lastPromptedRide.name,
        vehKind: '',
        vehLabel: lastPromptedRide.vehLabel,
        dist: 0,
      };
    }
    if (nearRide && (!target || nearRide.dist < player.position.distanceTo(target.pos))) {
      const sent = multiplayer.requestBoard(nearRide.id);
      if (!sent) {
        hud.showToast('⚠️ 联机连接中，请稍后再试');
      } else {
        hud.showToast(`正在搭上 ${nearRide.name} 的${nearRide.vehLabel}…`);
      }
      return;
    }
    if (!target) {
      hud.showToast('附近没有可进入的车辆（单车/小电驴/汽车/校巴或好友顺风车）');
      return;
    }
    vehicleManager.enterVehicle(target, student);
    player.setExternalControl(true);
    isAimZooming = false;
    isHoldingFire = false;
    syncWeaponUiState();
    cameraRig.notifyModeTransition();
    hud.showToast(
      target.kind === 'bike'
        ? `已骑上 ${target.label} · 支持骑入图书馆，H 摇铃 / F 下车`
        : target.kind === 'scooter'
          ? `已骑上 ${target.label} · Shift 加速 / H 电喇叭 / F 下车`
          : `已驾驶 ${target.label} · H 鸣笛 / Space 手刹漂移 / F 下车`
    );
  };

  const handleRecallVehicle = () => {
    const msg = vehicleManager.recallActiveOrNearestFlooded(player.position);
    if (msg) hud.showToast(msg);
  };

  const findNearestSeat = (pos: THREE.Vector3) => {
    let best: (typeof stage.seatSpots)[number] | null = null;
    let bestD = 2.15;
    for (const s of stage.seatSpots) {
      if (Math.abs(pos.y - s.floorY) > 1.25) continue;
      const d = Math.hypot(pos.x - s.x, pos.z - s.z);
      if (d <= bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  };

  const handleUseSmoke = () => {
    if (studio.isActive || vehicleManager.activeVehicle) return;
    if (smokeCharges <= 0) {
      hud.showToast('没有战术烟雾弹！前往电气学院北侧路边「🚚 补给餐车」购买');
      return;
    }
    smokeCharges--;
    refreshArmoryUi();
    shopSystem.deploySmokeCloud(player.position);
    audio.playSwing();
    hud.showToast(`💨 已释放战术烟雾弹！浓烟遮挡特警视线 13s（剩余 ×${smokeCharges}）`);
  };

  const handleUseNitro = () => {
    if (studio.isActive || !vehicleManager.activeVehicle) return;
    if (nitroCharges <= 0) {
      hud.showToast('没有氮气加速瓶！前往电气学院北侧路边「🚚 补给餐车」购买');
      return;
    }
    if (vehicleManager.activateNitro(5.0)) {
      nitroCharges--;
      refreshArmoryUi();
      audio.playCheckpointBeep();
      cameraRig.triggerShake(0.18);
      hud.showToast(`🔥 氮气加速启动！极速爆发 5s（剩余 ×${nitroCharges}）`);
    }
  };

  const handleGreetNpc = () => {
    if (vehicleManager.activeVehicle) return;
    if (player.activeSeat) {
      player.standUpFromSeat();
      hud.showToast('已起身');
      return;
    }
    // 优先检查可进入的「校园教育超市」
    if (shopSystem.isNearShopCounter(player.position)) {
      hud.openShop(gameplay.cash);
      return;
    }
    // 优先检查核心主线剧情 NPC 对话与任务采集点
    if (storyQuest.interact(player.position, storyHooks)) {
      return;
    }
    // 检查校园冰柠檬茶能量补给站（恢复 +45 HP）
    const usedStation = weaponSystem.useHealStation(player.position);
    if (usedStation) {
      const before = playerHp;
      playerHp = Math.min(playerMaxHp, playerHp + 45);
      const gained = Math.round(playerHp - before);
      audio.playCheckpointBeep();
      if (gained > 0) hud.showCombatDelta(`+${gained} HP`, 'heal');
      hud.showToast(
        gained > 0
          ? `在${usedStation}购买了冰柠檬茶！恢复 +${gained} HP`
          : `在${usedStation}喝了一杯冰柠檬茶，元气满满！`
      );
      return;
    }
    const nearStation = weaponSystem.findNearestHealStation(player.position);
    if (nearStation && !nearStation.ready) {
      hud.showToast(`${nearStation.label} 补货中，请等待 ${nearStation.cooldown}s`);
      return;
    }
    // 仅在需要 NPC 对话的剧情/任务场景中才允许打招呼交互
    if (gameplay.isNpcTalkAllowed()) {
      const msg = npcManager.greetNearestNpc(player.position);
      if (msg) {
        hud.showToast(msg);
        return;
      }
    }
    // 图书馆内外座椅坐下休息
    const seat = findNearestSeat(player.position);
    if (seat) {
      player.sitOnSeat(seat);
      hud.showToast(`已坐在「${seat.label}」休息 · 按 E / WASD / Space 起身`);
    }
  };

  const handleKissNpc = () => {
    if (vehicleManager.activeVehicle || player.activeSeat || player.isSwimming) return;
    audio.unlock();
    // 优先亲吻附近在线真人好友
    const nearRemote = multiplayer.findNearestRemotePlayer(player.position, 2.8);
    if (nearRemote) {
      student.triggerKissEmote();
      audio.playKissSound();
      multiplayer.sendKiss(nearRemote.id);
      hud.showToast(`💋 你亲了一口在线好友「${nearRemote.name}」！`);
      return;
    }
    const ok = npcManager.kissNearestNpc(player.position, {
      onFemaleKissed: (name) => {
        gameplay.addWanted(`骚扰女同学 ${name}`, 2);
        vehicleManager.dispatchPatrolNear(player.position);
        hud.showToast(`🚨 你亲了女同学 ${name}！她惊叫报警，保卫处已火速出动！`);
      },
      onMaleAngry: (name) => {
        hud.showToast(`💥 你亲了男同学 ${name}！他暴怒了，正全速追着你打，快跑！`);
      },
      onProfessorKissed: (name) => {
        gameplay.addWanted(`冒犯 ${name}`, 1);
        hud.showToast(`⚠️ 你亲了 ${name}！被记过警告并通知保卫处！`);
      },
      onSecurityKissed: (name) => {
        gameplay.addWanted(`调戏 ${name}`, 2);
        vehicleManager.dispatchPatrolNear(player.position);
        hud.showToast(`🚨 胆大包天敢亲 ${name}！保卫处全员出动抓捕！`);
      },
    });
    if (ok) {
      student.triggerKissEmote();
    }
  };

  const handleTeleport = (tp: ZoneTeleport) => {
    if (vehicleManager.activeVehicle) exitActiveVehicle(false);
    const ty =
      Math.abs(tp.pos[1]) < 0.001 && tp.id !== 'south_plaza'
        ? district.sampleDriveSurfaceHeight(tp.pos[0], tp.pos[2])
        : tp.pos[1];
    player.teleportTo(tp.pos[0], ty, tp.pos[2], tp.yaw, tp.pitch);
    hud.showToast(`${tp.label} — ${tp.desc}`);
  };

  const handleToggleCamera = () => {
    const mode = cameraRig.toggleMode();
    hud.updateCameraBadge(mode);
    hud.showToast(mode === 'first' ? '已切换至：第一人称视角' : '已切换至：第三人称追尾视角');
    return mode;
  };

  const handleSetCameraMode = (mode: 'third' | 'first') => {
    cameraRig.setMode(mode);
    hud.updateCameraBadge(mode);
    hud.showToast(mode === 'first' ? '已切换至：第一人称视角' : '已切换至：第三人称追尾视角');
  };

  const applyLightTier = (preset: 'day' | 'sunset' | 'night') => {
    vehicleManager.setLightMode(preset);
    stage.setLightMode(preset);
    shopSystem.setLightMode(preset);
    christmasDecor.setLightMode(preset);
    hud.setTimeTheme(preset);
  };

  const handleCycleTime = () => {
    const preset = env.cyclePreset();
    applyLightTier(preset);
    const label = env.getPresetLabel();
    hud.updateTimeBadge(label);
    hud.showToast(`场景光影已切换：${label}`);
    return label;
  };

  const handleCycleWeather = () => {
    audio.unlock();
    const w = env.cycleWeather();
    const isRain = w === 'rain';
    atmosphere.setWeather(w);
    stage.setWetSurface(isRain);
    audio.setRainAmbience(isRain);
    npcManager.setRainMode(isRain);
    const wLabel = env.getWeatherLabel();
    hud.updateWeatherBadge(wLabel);
    hud.showToast(
      w === 'rain'
        ? '天气切换：江南烟雨（湿地反光 · NPC 自动撑伞）'
        : w === 'blossom'
          ? '天气切换：梅花飘雪'
          : '天气切换：晴朗'
    );
    return wLabel;
  };

  const handleCycleMission = () => {
    audio.unlock();
    gameplay.cycleMission(district.sampleDriveSurfaceHeight, {
      onTeleportPlayer: (x, y, z, yaw) => {
        if (vehicleManager.activeVehicle) exitActiveVehicle(false);
        player.teleportTo(x, y, z, yaw, 0.06);
      },
      onBoardShuttle: () => {
        if (vehicleManager.activeVehicle) exitActiveVehicle(false);
        const bus = vehicleManager.getVehicleById('shuttle_1');
        if (bus) {
          bus.pos.set(-38.0, district.sampleDriveSurfaceHeight(-38.0, 121.0), 121.0);
          bus.yaw = Math.PI * 0.45;
          bus.speed = 0;
          bus.isFlooded = false;
          vehicleManager.enterVehicle(bus, student);
          player.setExternalControl(true);
        }
      },
      onToast: (msg) => hud.showToast(msg),
    });
  };

  const QUALITY_LABELS: Record<QualityTier, string> = { low: '流畅', medium: '标准', high: '高清', ultra: '极高' };
  let qualityTier: QualityTier = initialQuality;
  let ultraLightActive = false;
  let ultraLowFpsWarned = false;

  const applyQualityLevel = (level: QualityTier, persistUserChoice = false) => {
    qualityTier = level;
    if (level !== 'low') {
      ultraLightActive = false;
      env.setEnvMapDisabled(false);
      vehicleManager.setUltraLight(false);
      npcManager.setUltraLight(false);
    } else {
      // 弱核显 PC / 软渲染 / 极速保帧模式下彻底关闭 PMREM 环境采样（配合高明度漫反射天光，老核显片元耗时直降 ~30%）；
      // 普通 PC 与旗舰手机流畅档仍保留极轻量 64px 程序化 IBL，保持玻璃与背光立面通透明快！
      env.setEnvMapDisabled(isWeakDesktopGpu || isSoftwareGpu || ultraLightActive);
    }
    if (persistUserChoice) {
      try { localStorage.setItem('ujs_quality_v2', level); } catch { /* ignore */ }
    }
    document.body.classList.toggle('ultra-cinema', level === 'ultra');
    if (level === 'low') {
      // 流畅档（Minecraft Fast 极速保帧）：关闭法线/粗糙度/IBL采样、实时阴影、风动树草与后处理，但保持 360~460m 完整远景与同步线性雾，0 弹窗！
      useComposer = false;
      cinemaPass.uniforms.uSharpenStrength.value = 0.0;
      cinemaPass.uniforms.uGradeStrength.value = 0.0;
      cinemaPass.uniforms.uVignetteStrength.value = 0.0;
      cinemaPass.uniforms.uGodRayStrength.value = 0.0;
      renderer.setPixelRatio(
        isSoftwareGpu
          ? 0.72
          : isTouchDevice
            ? Math.min(window.devicePixelRatio, 1.25)
            : isWeakDesktopGpu
              ? Math.min(window.devicePixelRatio, 0.78)
              : Math.min(window.devicePixelRatio, 1.0)
      );
      renderer.shadowMap.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      camera.far = useCompactLowBudget ? 360 : 460;
    } else if (level === 'medium') {
      // 标准档（Minecraft Fancy 真实材质）：全套 PBR 法线/粗糙度 + 1K 柔和阴影 + 微风草动 + 波光水面
      useComposer = false;
      cinemaPass.uniforms.uSharpenStrength.value = 0.0;
      cinemaPass.uniforms.uGradeStrength.value = 0.0;
      cinemaPass.uniforms.uVignetteStrength.value = 0.0;
      cinemaPass.uniforms.uGodRayStrength.value = 0.0;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouchDevice ? 1.40 : 1.15));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.autoUpdate = false;
      camera.far = isTouchDevice ? 480 : 620;
    } else if (level === 'high') {
      // 高清档（轻量光影）：2K 树影软阴影 + 全动态生态 + GPU CAS 微锐化 + 克制高阈值泛光
      useComposer = !isSoftwareGpu;
      bloomPass.strength = 0.11;
      bloomPass.radius = 0.34;
      bloomPass.threshold = 1.16;
      cinemaPass.uniforms.uSharpenStrength.value = 0.26;
      cinemaPass.uniforms.uGradeStrength.value = 0.35;
      cinemaPass.uniforms.uVignetteStrength.value = 0.06;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouchDevice ? 1.55 : 1.45));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.autoUpdate = false;
      camera.far = isTouchDevice ? 640 : 880;
    } else {
      // 极高档（Minecraft BSL/SEUS GPU 电影光影大片）：4K 宽幅深阴影 + 仅高能天空丁达尔光 + CAS 微缝隙锐化 + 暖阳冷影分级 + 浅水焦散 + 100% 满配全景！
      useComposer = !isSoftwareGpu;
      bloomPass.strength = 0.15;
      bloomPass.radius = 0.40;
      bloomPass.threshold = 1.10;
      cinemaPass.uniforms.uSharpenStrength.value = 0.46;
      cinemaPass.uniforms.uGradeStrength.value = 0.92;
      cinemaPass.uniforms.uVignetteStrength.value = 0.16;
      renderer.setPixelRatio(isTouchDevice ? Math.min(window.devicePixelRatio, 1.70) : Math.min(window.devicePixelRatio, 1.75));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.autoUpdate = false;
      camera.far = isTouchDevice ? 820 : 1200;
    }
    camera.updateProjectionMatrix();
    env.setFogRange(camera.far);
    ensureHdrisLoaded(level);
    atmosphere.setQualityLevel(level);
    christmasDecor.setQualityLevel(level, level === 'low' ? useCompactLowBudget : isTouchDevice);
    vehicleManager.setQualityLevel(level, level === 'low' ? useCompactLowBudget : isTouchDevice);
    env.setQualityLevel(level, isTouchDevice);
    stage.setQualityLevel(level, useCompactLowBudget);
    npcManager.setQualityLevel(level, level === 'low' ? useCompactLowBudget : isTouchDevice);
    updateContactShadowOpacity(scene, level === 'low');
    hud?.updateQualityDescription?.(level);
    const vp = getViewportSize();
    renderer.setSize(vp.w, vp.h);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(vp.w, vp.h);
    bloomPass.setSize(vp.w, vp.h);
    renderer.shadowMap.needsUpdate = renderer.shadowMap.enabled;
  };
  applyQualityLevel(qualityTier, false);

  const enableUltraLightFallback = (toastMsg?: string) => {
    ultraLightActive = true;
    env.setEnvMapDisabled(true);
    vehicleManager.setUltraLight(true);
    npcManager.setUltraLight(true);
    stage.setQualityLevel('low', true);
    christmasDecor.setQualityLevel('low', true);
    renderer.setPixelRatio(isSoftwareGpu ? 0.62 : isTouchDevice ? 0.95 : 0.72);
    // 即使触发极速保帧，也始终保持 280~320m 视距 + 同步线性雾，绝不再把远景硬切掉！
    camera.far = isTouchDevice ? 280 : 320;
    camera.updateProjectionMatrix();
    env.setFogRange(camera.far);
    const vp = getViewportSize();
    renderer.setSize(vp.w, vp.h);
    if (toastMsg) hud?.showToast?.(toastMsg);
  };
  if (isSoftwareGpu) {
    enableUltraLightFallback();
  }

  let swGpuBannerShown = false;
  const showSoftwareGpuBanner = () => {
    if (!isSoftwareGpu || swGpuBannerShown) return;
    swGpuBannerShown = true;
    const bar = document.createElement('div');
    bar.style.cssText =
      'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:92;max-width:92vw;display:flex;align-items:center;gap:10px;padding:9px 14px;border-radius:12px;background:rgba(255,251,235,0.97);border:1px solid #f59e0b;color:#78350f;font-size:12.5px;font-weight:600;box-shadow:0 8px 24px rgba(15,23,42,0.16);';
    bar.innerHTML =
      '<span>⚡ 检测到浏览器未开启 GPU 硬件加速（CPU 软渲染），已自动启用极速保帧。建议在 Chrome/Edge「设置 → 系统 → 使用图形加速」开启后刷新，帧率可提升 3~5 倍！</span>' +
      '<button type="button" style="border:none;background:#f59e0b;color:#fff;border-radius:8px;padding:4px 9px;font-size:11.5px;font-weight:700;cursor:pointer;flex-shrink:0;">知道了</button>';
    bar.querySelector('button')?.addEventListener('click', () => bar.remove());
    document.body.appendChild(bar);
  };
  try {
    const savedSens = parseFloat(localStorage.getItem('ujs_look_sens') || '1.0');
    if (Number.isFinite(savedSens)) cameraRig.setLookSensitivity(savedSens);
    const savedAlpha = parseFloat(localStorage.getItem('ujs_touch_alpha') || '0.85');
    if (Number.isFinite(savedAlpha)) mobileControls.setOpacity(savedAlpha);
  } catch { /* ignore */ }

  const handleSetQuality = (next: QualityTier) => {
    userLockedQuality = true;
    applyQualityLevel(next, true);
    const label = QUALITY_LABELS[next];
    hud.updateQualityBadge(label);
    hud.showToast(
      next === 'low'
        ? '画质已切至「流畅」：纯静态植被稳帧运行，适合手机与核显'
        : next === 'medium'
          ? '画质已切至「标准」：均衡清晰、微风草动与波光湖面'
          : next === 'high'
            ? '画质已切至「高清」：2K 树影软阴影、飘落花瓣与自适应曝光'
            : isTouchDevice
              ? '已切至「极高」电影模式（移动端已启用 2K 阴影安全保护防闪退）'
              : '已切至「极高」🎬 电影大片模式：体积日晕、微暗角、高跟手全阴影与 100% 满配全景'
    );
    return label;
  };

  const handleCycleQuality = () => {
    const order: QualityTier[] = ['low', 'medium', 'high', 'ultra'];
    const next = order[(order.indexOf(qualityTier) + 1) % order.length];
    return handleSetQuality(next);
  };

  const handleToggleMute = () => {
    const muted = audio.toggleMute();
    hud.updateMuteBadge(muted);
    hud.showToast(muted ? '已静音全部校园音效' : '已开启校园环境音与引擎声');
    return muted;
  };

  const handleSelectMission = (id: MissionId) => {
    audio.unlock();
    gameplay.startMission(id, district.sampleDriveSurfaceHeight, {
      onTeleportPlayer: (x, y, z, yaw) => {
        if (vehicleManager.activeVehicle) exitActiveVehicle(false);
        player.teleportTo(x, y, z, yaw, 0.06);
      },
      onBoardShuttle: () => {
        if (vehicleManager.activeVehicle) exitActiveVehicle(false);
        const bus = vehicleManager.getVehicleById('shuttle_1');
        if (bus) {
          bus.pos.set(-38.0, district.sampleDriveSurfaceHeight(-38.0, 121.0), 121.0);
          bus.yaw = Math.PI * 0.45;
          bus.speed = 0;
          bus.isFlooded = false;
          vehicleManager.enterVehicle(bus, student);
          player.setExternalControl(true);
        }
      },
      onToast: (msg) => hud.showToast(msg),
    });
  };

  let introPlayed = false;
  hud = new HudOverlay(zone, district, {
    onStartExplore: (nickname?: string) => {
      audio.unlock();
      hud.setVisible(true);
      const nick = isAntQaMode
        ? 'ant'
        : nickname || `校园同学#${Math.floor(1000 + Math.random() * 9000)}`;
      pushTelemetrySnapshot(true);
      multiplayer.connect(nick, student.currentAvatarId);
      if (!introPlayed) {
        introPlayed = true;
        cameraRig.startIntroSwoop(player.position);
      }
      if (isTouchDevice) {
        const docEl = document.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> };
        docEl.requestFullscreen?.().catch(() => {});
        const ori = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
        ori?.lock?.('landscape').catch(() => {});
      }
      if (isSoftwareGpu) showSoftwareGpuBanner();
      safeRequestPointerLock();
    },
    onSendChat: (text: string) => {
      multiplayer.sendChat(text);
    },
    onResumeGame: () => safeRequestPointerLock(),
    onToggleCamera: handleToggleCamera,
    onSetCameraMode: handleSetCameraMode,
    onCycleTime: handleCycleTime,
    onCycleWeather: handleCycleWeather,
    onToggleAutoCycle: () => env.autoCycle,
    onSwitchAvatar: (preset) => {
      if (preset.id === 'campus-student' || preset.id === 'student-female') {
        preferredBaseAvatarId = preset.id;
      }
      student
        .switchAvatar(preset)
        .then(() => {
          multiplayer.setAvatarId(preset.id);
          hud.updateAvatarBadge(preset.id);
          refreshArmoryUi();
          hud.showToast(`已切换主角形象：${preset.label}`);
        })
        .catch(() => hud.showToast('切换形象失败，请稍后重试'));
    },
    onBuyArmor: () => {
      if (playerArmor >= playerMaxArmor) {
        hud.showToast(`护甲已满（${playerMaxArmor}/${playerMaxArmor}），无需重复购买`);
        return;
      }
      if (!gameplay.spendCash(30)) {
        hud.showToast('饭卡余额不足 ¥30！可在任务中开启「校园闪送」赚饭卡钱');
        return;
      }
      playerArmor = Math.min(playerMaxArmor, playerArmor + 50);
      audio.playCheckpointBeep();
      hud.showToast(`已购买「加厚羽绒服」，当前护甲 ${playerArmor}/${playerMaxArmor}！`);
    },
    onBuyClearWanted: () => {
      if (gameplay.wantedLevel <= 0) {
        hud.showToast('当前未被保卫处追查，省下 ¥50 啦~');
        return;
      }
      if (gameplay.wantedLevel >= 3) {
        hud.showToast('已升级为公安 ★★★ 红色通缉，导员保不了你啦！');
        return;
      }
      if (!gameplay.spendCash(50)) {
        hud.showToast('饭卡余额不足 ¥50！去做支线任务多赚点饭卡钱吧！');
        return;
      }
      gameplay.clearWanted();
      npcManager.cancelPendingWitnesses();
      audio.playMissionSuccess();
      hud.showToast('已诚恳向导员说明情况，保卫处追查已解除！');
    },
    onBuyShopItem: (itemId: ShopItemId) => {
      const equipPurchased = (kind: WeaponKind) => {
        equippedWeapon = WEAPON_DEFS[kind];
        isAimZooming = false;
        student.attachWeapon(buildWeaponMesh(kind), kind);
        syncWeaponUiState();
      };
      if (itemId === 'meal') {
        if (playerHp >= playerMaxHp) { hud.showToast('当前生命值已满，无需购买'); return; }
        if (!gameplay.spendCash(15)) { hud.showToast('饭卡余额不足 ¥15'); return; }
        playerHp = Math.min(playerMaxHp, playerHp + 60);
        audio.playCheckpointBeep();
        hud.showCombatDelta('+60 HP', 'heal');
        hud.showToast('🍢 享用冰红茶 & 烤肠，恢复 +60 HP！');
      } else if (itemId === 'coat') {
        if (playerArmor >= playerMaxArmor) { hud.showToast(`护甲已满（${playerMaxArmor}/${playerMaxArmor}）`); return; }
        if (!gameplay.spendCash(30)) { hud.showToast('饭卡余额不足 ¥30'); return; }
        playerArmor = Math.min(playerMaxArmor, playerArmor + 50);
        audio.playCheckpointBeep();
        hud.showCombatDelta('+50 护甲', 'armor');
        hud.showToast(`🧥 穿上加厚羽绒服，当前护甲 ${playerArmor}/${playerMaxArmor} AP`);
      } else if (itemId === 'vest') {
        if (playerArmor >= playerMaxArmor) { hud.showToast(`护甲已满（${playerMaxArmor}/${playerMaxArmor}）`); return; }
        if (!gameplay.spendCash(80)) { hud.showToast('饭卡余额不足 ¥80'); return; }
        playerArmor = playerMaxArmor;
        audio.playCheckpointBeep();
        hud.showCombatDelta('护甲已满', 'armor');
        hud.showToast(`🦺 装备防弹战术背心，护甲拉满 ${playerMaxArmor}/${playerMaxArmor} AP！`);
      } else if (itemId === 'drink') {
        if (!gameplay.spendCash(25)) { hud.showToast('饭卡余额不足 ¥25'); return; }
        energyDrinkTimer = 30.0;
        syncWeaponUiState();
        audio.playCheckpointBeep();
        hud.showToast('⚡ 喝下校园功能饮料，30s 移速 +40%（无视火箭筒减速）！');
      } else if (itemId === 'smoke') {
        if (!gameplay.spendCash(45)) { hud.showToast('饭卡余额不足 ¥45'); return; }
        smokeCharges += 1;
        refreshArmoryUi();
        audio.playCheckpointBeep();
        hud.showToast(`💨 已购买战术烟雾弹（当前 ×${smokeCharges}，按 C 或在背包使用）`);
      } else if (itemId === 'nitro') {
        if (!gameplay.spendCash(65)) { hud.showToast('饭卡余额不足 ¥65'); return; }
        nitroCharges += 1;
        refreshArmoryUi();
        audio.playCheckpointBeep();
        hud.showToast(`🔥 已购买氮气加速瓶（当前 ×${nitroCharges}，驾车按 N 爆发）`);
      } else if (itemId === 'water_gun' || itemId === 'riot_shield' || itemId === 'megaphone' || itemId === 'water_sniper' || itemId === 'rocket_launcher') {
        const prices: Record<OwnableWeaponId, number> = {
          water_gun: 180,
          riot_shield: 220,
          megaphone: 260,
          water_sniper: 360,
          rocket_launcher: 780,
        };
        const owned = profile.ownedWeapons.includes(itemId);
        if (!owned) {
          const price = prices[itemId];
          if (!gameplay.spendCash(price)) {
            hud.showToast(`饭卡余额不足 ¥${price}！去做闪送/快递/顺风车/竞速攒饭卡钱吧！`);
            return;
          }
          profile.ownedWeapons.push(itemId);
          persistProfile();
          audio.playMissionSuccess();
          hud.showToast(`已永久购入「${WEAPON_DEFS[itemId].label}」并自动装备！（已自动存档）`);
        } else {
          audio.playCheckpointBeep();
          hud.showToast(`已从装备库免费重新领取「${WEAPON_DEFS[itemId].label}」！`);
        }
        equipPurchased(itemId);
        refreshArmoryUi();
      } else if (itemId === 'glider') {
        if (profile.hasGlider) {
          hud.showToast('你已拥有「便携滑翔翼」啦！从高处跳下空中按 Space 展开！');
          return;
        }
        if (!gameplay.spendCash(980)) {
          hud.showToast('饭卡余额不足 ¥980！多跑几趟环校竞速与顺风车吧！');
          return;
        }
        profile.hasGlider = true;
        player.hasGlider = true;
        persistProfile();
        refreshArmoryUi();
        audio.playMissionSuccess();
        hud.showToast('🪂 已购入【便携滑翔翼】！从三山楼/图书馆跃下空中按 Space 滑翔！');
      } else if (itemId === 'gold_supercar') {
        const sx = -84.0;
        const sz = 122.2;
        const syaw = Math.PI * 0.5;
        const owned = profile.ownedVehicles.includes('gold_supercar');
        if (owned || vehicleManager.hasPurchasedSupercar()) {
          void vehicleManager.spawnOrRecallPurchasedSupercar(sx, sz, syaw).then(() => {
            audio.playCheckpointBeep();
            hud.closeShop();
            hud.showToast('🏎️ 你的黄金改装超跑已免费召回至餐车东侧路边！按 F 极速狂飙！');
          });
        } else {
          if (!gameplay.spendCash(1280)) {
            hud.showToast('饭卡余额不足 ¥1,280！去做「环校竞速 / 顺风车 / 快递」赚饭卡钱吧！');
            return;
          }
          profile.ownedVehicles.push('gold_supercar');
          persistProfile();
          refreshArmoryUi();
          void vehicleManager.spawnOrRecallPurchasedSupercar(sx, sz, syaw).then(() => {
            audio.playMissionSuccess();
            hud.closeShop();
            hud.showToast('🏎️ 恭喜提车【黄金改装超跑】！已停靠在餐车东侧路边，极速 113 km/h！');
            multiplayer.sendChat('刚在补给餐车提了一辆【黄金改装超跑】🏎️✨ 准备刷新测速榜！');
          }).catch(() => {
            gameplay.cash += 1280;
            profile.ownedVehicles = profile.ownedVehicles.filter((v) => v !== 'gold_supercar');
            persistProfile();
            refreshArmoryUi();
            hud.updateShopBalance(gameplay.cash);
            hud.showToast('超跑生成失败，已全额退还 ¥1,280');
          });
        }
      } else if (itemId === 'campus_tank') {
        const tankX = -86.5;
        const tankZ = 121.8;
        const tankYaw = Math.PI * 0.5;
        if (profile.ownedVehicles.includes('campus_tank') || vehicleManager.hasPurchasedTank()) {
          void vehicleManager.spawnOrRecallPurchasedTank(tankX, tankZ, tankYaw).then(() => {
            audio.playCheckpointBeep();
            hud.closeShop();
            hud.showToast('🛡️ 你的重装主战坦克已免费召回至补给餐车东侧路边！按 F 登车开炮！');
          });
        } else {
          if (!gameplay.spendCash(1880)) {
            hud.showToast('饭卡余额不足 ¥1,880！去做「环校竞速 / 顺风车 / 快递 / 闪送」多赚点钱吧！');
            return;
          }
          profile.ownedVehicles.push('campus_tank');
          persistProfile();
          refreshArmoryUi();
          void vehicleManager
            .spawnOrRecallPurchasedTank(tankX, tankZ, tankYaw)
            .then(() => {
              audio.playMissionSuccess();
              hud.closeShop();
              hud.showToast('🛡️ 恭喜购入【重装主战坦克】！已停靠在补给餐车东侧路边，按 F 登车 · 左键/X 发射 120mm 主炮！');
              multiplayer.sendChat('刚在补给餐车提了一辆【重装主战坦克】！大家注意让道🛡️💥');
            })
            .catch(() => {
              gameplay.cash += 1880;
              profile.ownedVehicles = profile.ownedVehicles.filter((v) => v !== 'campus_tank');
              persistProfile();
              refreshArmoryUi();
              hud.updateShopBalance(gameplay.cash);
              hud.showToast('坦克模型加载失败，已全额退还 ¥1,880，请稍后再试');
            });
        }
      } else if (itemId === 'clear_wanted') {
        if (gameplay.wantedLevel <= 0) { hud.showToast('当前未被追查，省下 ¥50 啦~'); return; }
        if (gameplay.wantedLevel >= 3) { hud.showToast('🚨 已升级为公安 ★★★ 红色通缉，导员保不了你啦！'); return; }
        if (!gameplay.spendCash(50)) { hud.showToast('饭卡余额不足 ¥50'); return; }
        gameplay.clearWanted();
        npcManager.cancelPendingWitnesses();
        audio.playMissionSuccess();
        hud.showToast('📞 已找导员求情，保卫处追查已解除！');
      }
      hud.updateShopBalance(gameplay.cash);
    },
    onToggleMobileControls: () => {
      const next = !mobileControls.isEnabled();
      mobileControls.setEnabled(next);
      hud.showToast(next ? '已开启手机触屏虚拟按键' : '已关闭手机触屏虚拟按键');
      return next;
    },
    onSetLookSensitivity: (scale) => {
      cameraRig.setLookSensitivity(scale);
    },
    onSetTouchOpacity: (alpha) => {
      mobileControls.setOpacity(alpha);
    },
    onFocusStoryQuest: () => {
      if (gameplay.activeMission !== 'none') {
        gameplay.startMission('none', district.sampleDriveSurfaceHeight, {
          onTeleportPlayer: () => {},
          onBoardShuttle: () => {},
          onToast: () => {},
        });
      }
      const st = storyQuest.getHudState(player.position);
      if (st.isFinishedAll) {
        hud.showToast('主线第一卷已全部通关！母校已是世界第一名校！');
      } else {
        hud.showToast(`🏆 主线第 ${st.chapterNo} 章：${st.objective}（距离 ${st.distMeters}m，跟随金色光柱）`);
      }
    },
    onResetStoryQuest: () => {
      storyQuest.resetStory();
      hud.renderStoryMenu(storyQuest.getChapterSummaries(), storyQuest.getCurrentRank());
      hud.updateStoryRank(storyQuest.getCurrentRank());
      hud.showToast('已重置主线剧情进度，回到第 1 章（全球排名 #486）');
    },
    onEmote: (em) => {
      if (vehicleManager.activeVehicle || player.isSwimming) {
        hud.showToast('请先下车/上岸再做动作表情~');
        return;
      }
      student.playEmote(em);
      const emLabels = { wave: '挥手打招呼', dance: '蹦迪摇摆', lie: '躺平摆烂', salute: '帅气敬礼', heart: '比心心' };
      hud.showToast(`已做出动作：${emLabels[em]}（移动自动结束）`);
    },
    onSelectTitle: (titleId) => {
      profile.activeTitle = titleId;
      persistProfile();
      refreshArmoryUi();
      hud.showToast(`已佩戴称号：【${getTitleLabel(titleId)}】`);
    },
    onEquipOwnedWeapon: (wId) => {
      if (!wId || !(wId in WEAPON_DEFS)) return;
      const canUse =
        profile.ownedWeapons.includes(wId as OwnableWeaponId) ||
        carriedPickups.includes(wId) ||
        equippedWeapon?.kind === wId;
      if (!canUse) {
        hud.showToast('背包中暂无该装备，无法切换');
        return;
      }
      // 切换前确保当前手持的拾取装备（如长柄雨伞/扫把/高数书等）安全留在背包中，绝不丢失战力！
      if (equippedWeapon && PICKUP_WEAPON_KINDS.has(equippedWeapon.kind) && !carriedPickups.includes(equippedWeapon.kind)) {
        carriedPickups.push(equippedWeapon.kind);
      }
      equippedWeapon = WEAPON_DEFS[wId];
      isAimZooming = false;
      isHoldingFire = false;
      student.attachWeapon(buildWeaponMesh(wId), wId);
      syncWeaponUiState();
      hud.showToast(`已切换武器：${WEAPON_DEFS[wId].icon} ${WEAPON_DEFS[wId].label}（攻 ${WEAPON_DEFS[wId].damage}）`);
    },
    onUnequipWeapon: () => {
      if (!equippedWeapon) return;
      // 收起时将随身拾取武器安全保留在背包，随时可重新切回！
      if (PICKUP_WEAPON_KINDS.has(equippedWeapon.kind) && !carriedPickups.includes(equippedWeapon.kind)) {
        carriedPickups.push(equippedWeapon.kind);
      }
      const prevLabel = equippedWeapon.label;
      equippedWeapon = null;
      isAimZooming = false;
      isHoldingFire = false;
      student.attachWeapon(null);
      syncWeaponUiState();
      hud.showToast(`已将「${prevLabel}」收入背包，切回空手状态`);
    },
    onUseSmoke: () => {
      handleUseSmoke();
      refreshArmoryUi();
    },
    onRecallOwnedVehicle: (vId: OwnableVehicleId) => {
      const fx = player.position.x + Math.sin(player.characterYaw) * 5.2;
      const fz = player.position.z + Math.cos(player.characterYaw) * 5.2;
      if (vId === 'reindeer_sleigh') {
        if (!profile.hasSantaPack && !profile.ownedVehicles.includes('reindeer_sleigh')) {
          hud.showToast('🎄 驯鹿雪橇车为圣诞活动管理员限定赠送载具！');
          return;
        }
        void vehicleManager.spawnOrRecallPurchasedSleigh(fx, fz, player.characterYaw).then(() => {
          hud.togglePauseMenu(false);
          hud.showToast('🦌 叮叮当！已将【驯鹿圣诞雪橇车】召唤至你前方，按 F 坐上雪橇巡游校园！');
        });
      } else if (vId === 'campus_tank') {
        void vehicleManager.spawnOrRecallPurchasedTank(fx, fz, player.characterYaw).then(() => {
          hud.togglePauseMenu(false);
          hud.showToast('🛡️ 已将【重装主战坦克】召回至你前方！按 F 登车！');
        });
      } else {
        void vehicleManager.spawnOrRecallPurchasedSupercar(fx, fz, player.characterYaw).then(() => {
          hud.togglePauseMenu(false);
          hud.showToast('🏎️ 已将【黄金改装超跑】召回至你前方！按 F 登车！');
        });
      }
    },
    onToggleSantaSkin: () => {
      if (!profile.hasSantaPack) {
        hud.showToast('🎅 圣诞老人皮肤仅限圣诞活动期间由管理员赠送！');
        return;
      }
      const basePreset = PLAYABLE_AVATARS.find((p) => p.id === preferredBaseAvatarId) ?? PLAYABLE_AVATARS[0];
      const nextPreset = student.currentAvatarId === 'santa-claus' ? basePreset : SANTA_AVATAR_PRESET;
      void student.switchAvatar(nextPreset).then(() => {
        multiplayer.setAvatarId(nextPreset.id);
        hud.updateAvatarBadge(nextPreset.id);
        refreshArmoryUi();
        hud.showToast(nextPreset.id === 'santa-claus' ? '🎅 已变身【圣诞老人】！祝你圣诞快乐~' : `已切回形象：${nextPreset.label}`);
      });
    },
    onTakeScreenshot: () => {
      renderMainScene();
      try {
        const url = renderer.domElement.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url;
        a.download = `campus_photo_${Date.now()}.png`;
        a.click();
        hud.showToast('📷 已保存高清校园截图！');
      } catch {
        hud.showToast('截图保存失败，请尝试浏览器自带截图');
      }
    },
    onTeleport: handleTeleport,
    onOpenStudio: openStudio,
    onCycleMission: handleCycleMission,
    onSelectMission: handleSelectMission,
    onToggleMute: handleToggleMute,
    onCycleQuality: handleCycleQuality,
    onSetQuality: handleSetQuality,
    onSetCustomWaypoint: (x, z, label) => {
      gameplay.setCustomWaypoint(x, z, district.sampleDriveSurfaceHeight, label);
      hud.showToast(`已设导航点：${label}（跟随紫色 3D 光柱前往）`);
    },
    onClearCustomWaypoint: () => {
      gameplay.clearCustomWaypoint();
      hud.showToast('已清除自定义导航点');
    },
    onAuthBind: async (username, password) => {
      try {
        const res = await fetch('/ws/auth/bind', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: playerUid,
            username,
            password,
            nickname: multiplayer.getLocalName() || localStorage.getItem('ujs_nickname') || '',
            avatarId: student.currentAvatarId,
            profile: {
              cash: Math.round(gameplay.cash),
              score: Math.round(gameplay.score),
              topSpeedKmh: Math.round(gameplay.topSpeedKmh),
              deliveriesDone: gameplay.deliveriesDone,
              taxiDone: gameplay.taxiDone,
              ownedWeapons: [...profile.ownedWeapons],
              ownedVehicles: [...profile.ownedVehicles],
              hasGlider: Boolean(profile.hasGlider),
              hasSantaPack: Boolean(profile.hasSantaPack),
              badgesMask: collectibles.getBadgesMask(),
              badgesCount: countBits10(collectibles.getBadgesMask()),
              activeTitle: profile.activeTitle,
              storyChaptersDone: storyQuest.getCompletedCount(),
            },
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) return { ok: false, message: data.error || '绑定失败，请重试' };
        playerUid = data.uid;
        setPlayerUid(playerUid);
        authSession = { token: data.token, uid: data.uid, username: data.username };
        saveAuthSession(authSession);
        hud.updateAccountStatus(data.username);
        applyCloudProfile(data.profile, data.nickname, data.avatarId);
        pushTelemetrySnapshot(true);
        multiplayer.reconnectWithIdentity(data.nickname || multiplayer.getLocalName(), student.currentAvatarId, data.token);
        audio.playMissionSuccess();
        hud.showToast(`☁️ 绑定成功！云端账号 @${data.username} 已开启自动同步`);
        return { ok: true, message: '绑定成功' };
      } catch {
        return { ok: false, message: '网络异常，请稍后再试' };
      }
    },
    onAuthLogin: async (username, password) => {
      try {
        const res = await fetch('/ws/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) return { ok: false, message: data.error || '账号或密码不正确' };
        playerUid = data.uid;
        setPlayerUid(playerUid);
        authSession = { token: data.token, uid: data.uid, username: data.username };
        saveAuthSession(authSession);
        hud.updateAccountStatus(data.username);
        applyCloudProfile(data.profile, data.nickname, data.avatarId);
        pushTelemetrySnapshot(true);
        if (!hud.isWelcomeOpen) {
          multiplayer.reconnectWithIdentity(data.nickname || multiplayer.getLocalName(), student.currentAvatarId, data.token);
        } else {
          multiplayer.setAuthToken(data.token);
        }
        audio.playMissionSuccess();
        hud.showToast(`☁️ 欢迎回来 @${data.username}！已恢复云端全部资产`);
        return { ok: true, message: '登录成功' };
      } catch {
        return { ok: false, message: '网络异常，请稍后再试' };
      }
    },
    onAuthChangePassword: async (oldPassword, newPassword) => {
      if (!authSession?.token) return { ok: false, message: '请先登录云端账号' };
      try {
        const res = await fetch('/ws/auth/change-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authSession.token}`,
          },
          body: JSON.stringify({ oldPassword, newPassword }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) return { ok: false, message: data.error || '修改密码失败' };
        authSession = { ...authSession, token: data.token };
        saveAuthSession(authSession);
        multiplayer.setAuthToken(data.token);
        hud.showToast('✅ 密码修改成功，旧设备登录态已自动失效');
        return { ok: true, message: '密码修改成功！其他设备需重新登录' };
      } catch {
        return { ok: false, message: '网络异常，请稍后再试' };
      }
    },
    onAuthLogout: () => {
      clearAuthSession();
      authSession = null;
      playerUid = resetGuestUid();
      const fresh = createDefaultProfile();
      applyCloudProfile({ ...fresh, badgesMask: 0 }, undefined, undefined);
      hud.updateAccountStatus(null);
      if (!hud.isWelcomeOpen) {
        multiplayer.reconnectWithIdentity(multiplayer.getLocalName(), student.currentAvatarId, '');
      } else {
        multiplayer.setAuthToken('');
      }
      hud.showToast('已退出云端账号并切回独立游客存档');
    },
  });

  mobileControls = new MobileControls({
    onLookDelta: (dx, dy) => cameraRig.addTouchLookDelta(dx, dy),
    onFireDown: () => {
      if (studio.isActive || hud.isPauseMenuOpen || hud.isFullMapOpen || hud.isShopOpen || hud.isBackpackOpen || hud.isChatFocused) return;
      if (vehicleManager.activeVehicle && vehicleManager.activeVehicle.kind !== 'tank') return;
      audio.unlock();
      isHoldingFire = true;
      performPlayerAttack();
    },
    onFireUp: () => {
      isHoldingFire = false;
    },
    onJumpOrHandbrakeDown: () => {
      if (!vehicleManager.activeVehicle) player.triggerVirtualJump();
    },
    onJumpOrHandbrakeUp: () => {},
    onToggleVehicle: () => handleToggleVehicle(),
    onInteract: () => {
      if (shopSystem.isNearShopCounter(player.position)) {
        hud.openShop(gameplay.cash);
      } else if (storyQuest.interact(player.position, storyHooks)) {
        // handled story interact
      } else if (weaponSystem.findNearestPickup(player.position)) {
        handlePickupWeapon();
      } else {
        handleGreetNpc();
      }
    },
    onToggleAim: () => {
      const canZoom =
        (!vehicleManager.activeVehicle && Boolean(equippedWeapon?.sniperZoom)) ||
        vehicleManager.activeVehicle?.kind === 'tank';
      if (canZoom) {
        isAimZooming = !isAimZooming;
        syncWeaponUiState();
      }
    },
    onDropWeapon: () => handleDropWeapon(),
    onHorn: () => {
      if (vehicleManager.activeVehicle) vehicleManager.triggerHorn(vehicleManager.activeVehicle);
    },
    onSmoke: () => handleUseSmoke(),
    onNitro: () => handleUseNitro(),
    onKiss: () => handleKissNpc(),
    onOpenChat: () => hud.toggleMobileChat(),
  });
  mobileControls.setEnabled(isTouchDevice);
  hud.updateMobileToggleBadge(isTouchDevice);
  hud.renderStoryMenu(storyQuest.getChapterSummaries(), storyQuest.getCurrentRank());
  hud.updateStoryRank(storyQuest.getCurrentRank());
  hud.updateAccountStatus(authSession?.username || null);

  function applyCloudProfile(
    cp: Record<string, unknown> | null | undefined,
    nickname?: string,
    avatarId?: string
  ): void {
    if (!cp) return;
    const validWeapons = new Set<OwnableWeaponId>([
      'water_gun',
      'water_sniper',
      'rocket_launcher',
      'megaphone',
      'riot_shield',
    ]);
    const validVehicles = new Set<OwnableVehicleId>(['gold_supercar', 'campus_tank', 'reindeer_sleigh']);
    if (typeof cp.cash === 'number' && Number.isFinite(cp.cash)) {
      gameplay.cash = Math.max(0, Math.min(999999, Math.round(cp.cash)));
      profile.cash = gameplay.cash;
      hud.updateShopBalance(gameplay.cash);
    }
    if (typeof cp.score === 'number' && Number.isFinite(cp.score)) {
      gameplay.score = Math.max(0, Math.min(9999999, Math.round(cp.score)));
      profile.score = gameplay.score;
    }
    if (typeof cp.topSpeedKmh === 'number' && Number.isFinite(cp.topSpeedKmh)) {
      gameplay.topSpeedKmh = Math.max(0, Math.min(300, Math.round(cp.topSpeedKmh)));
      profile.topSpeedKmh = gameplay.topSpeedKmh;
    }
    if (typeof cp.deliveriesDone === 'number' && Number.isFinite(cp.deliveriesDone)) {
      gameplay.deliveriesDone = Math.max(0, Math.round(cp.deliveriesDone));
      profile.deliveriesDone = gameplay.deliveriesDone;
    }
    if (typeof cp.taxiDone === 'number' && Number.isFinite(cp.taxiDone)) {
      gameplay.taxiDone = Math.max(0, Math.round(cp.taxiDone));
      profile.taxiDone = gameplay.taxiDone;
    }
    if (Array.isArray(cp.ownedWeapons)) {
      profile.ownedWeapons = Array.from(
        new Set(cp.ownedWeapons.filter((w): w is OwnableWeaponId => validWeapons.has(w as OwnableWeaponId)))
      );
    }
    if (Array.isArray(cp.ownedVehicles)) {
      profile.ownedVehicles = Array.from(
        new Set(cp.ownedVehicles.filter((v): v is OwnableVehicleId => validVehicles.has(v as OwnableVehicleId)))
      );
    }
    if (typeof cp.hasGlider === 'boolean') {
      profile.hasGlider = cp.hasGlider;
      player.hasGlider = profile.hasGlider;
    }
    if (typeof (cp as { hasSantaPack?: boolean }).hasSantaPack === 'boolean') {
      profile.hasSantaPack = Boolean((cp as { hasSantaPack?: boolean }).hasSantaPack);
      if (profile.hasSantaPack && !profile.ownedVehicles.includes('reindeer_sleigh')) {
        profile.ownedVehicles.push('reindeer_sleigh');
      }
    }
    if (typeof cp.badgesMask === 'number' && Number.isFinite(cp.badgesMask)) {
      const m = Math.max(0, Math.min(1023, Math.round(cp.badgesMask)));
      collectibles.setBadgesMask(m);
      profile.badgesMask = m;
    } else if (typeof cp.badgesCount === 'number' && Number.isFinite(cp.badgesCount)) {
      const cnt = Math.max(0, Math.min(10, Math.round(cp.badgesCount)));
      const m = cnt <= 0 ? 0 : (1 << cnt) - 1;
      collectibles.setBadgesMask(m);
      profile.badgesMask = m;
    }
    if (typeof cp.activeTitle === 'string' && cp.activeTitle) {
      profile.activeTitle = cp.activeTitle;
    }
    if (typeof cp.storyChaptersDone === 'number' && Number.isFinite(cp.storyChaptersDone)) {
      storyQuest.restoreProgress(cp.storyChaptersDone);
      hud.renderStoryMenu(storyQuest.getChapterSummaries(), storyQuest.getCurrentRank());
      hud.updateStoryRank(storyQuest.getCurrentRank());
    }
    if (nickname) {
      hud.setWelcomeNickname(nickname);
      try { localStorage.setItem('ujs_nickname', nickname); } catch { /* ignore */ }
    }
    if (avatarId) {
      const resolvedId = resolvePlayableAvatarId(avatarId, profile.hasSantaPack);
      if (resolvedId === 'campus-student' || resolvedId === 'student-female') {
        preferredBaseAvatarId = resolvedId;
      }
      if (resolvedId !== student.currentAvatarId) {
        const preset = ALL_AVATAR_PRESETS.find((p) => p.id === resolvedId) ?? PLAYABLE_AVATARS[0];
        void student.switchAvatar(preset).then(() => {
          hud.updateAvatarBadge(preset.id);
          multiplayer.setAvatarId(preset.id);
          refreshArmoryUi();
        });
      }
    }
    saveCampusProfile(profile);
    refreshArmoryUi();
  }

  // 已登录云端账号启动时自动静默同步最新存档
  if (authSession?.token) {
    multiplayer.setAuthToken(authSession.token);
    void fetch('/ws/auth/me', {
      headers: { Authorization: `Bearer ${authSession.token}` },
    })
      .then(async (res) => {
        if (res.status === 401) {
          clearAuthSession();
          authSession = null;
          multiplayer.setAuthToken('');
          hud.updateAccountStatus(null);
          hud.showToast('云端登录已过期，请重新登录');
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          playerUid = data.uid;
          setPlayerUid(playerUid);
          applyCloudProfile(data.profile, data.nickname, data.avatarId);
          hud.updateAccountStatus(data.username);
        }
      })
      .catch(() => { /* ignore offline */ });
  }

  pushTelemetrySnapshot = (force = false): void => {
    const now = performance.now();
    if (!force && now - telemetryLastSentAt < 1500) return;
    telemetryLastSentAt = now;
    multiplayer.sendTelemetry({
      uid: playerUid,
      profile: {
        cash: Math.round(gameplay.cash),
        score: Math.round(gameplay.score),
        topSpeedKmh: Math.round(gameplay.topSpeedKmh),
        deliveriesDone: gameplay.deliveriesDone,
        taxiDone: gameplay.taxiDone,
        ownedWeapons: [...profile.ownedWeapons],
        ownedVehicles: [...profile.ownedVehicles],
        hasGlider: Boolean(profile.hasGlider),
        hasSantaPack: Boolean(profile.hasSantaPack),
        badgesMask: collectibles.getBadgesMask(),
        badgesCount: countBits10(collectibles.getBadgesMask()),
        activeTitle: profile.activeTitle,
        storyChaptersDone: storyQuest.getCompletedCount(),
        wantedLevel: gameplay.wantedLevel,
      },
      client: {
        device: clientMeta.device,
        os: clientMeta.os,
        browser: clientMeta.browser,
        screen: clientMeta.screen,
        quality: qualityTier,
        fps: telemetryFps,
        area: hud.getCurrentLocationName(),
        ver: ASSET_BUILD_VER,
        gpu: gpuRendererStr.slice(0, 80),
        swGpu: isSoftwareGpu,
      },
    });
  };

  const urlStudioAsset = new URLSearchParams(window.location.search).get('studio');
  if (urlStudioAsset) {
    hud.hideWelcome();
    hud.setVisible(false);
    studio.enter(urlStudioAsset);
  }

  renderer.domElement.addEventListener('click', () => {
    audio.unlock();
    if (!studio.isActive && document.pointerLockElement !== renderer.domElement) {
      safeRequestPointerLock();
    }
  });
  renderer.domElement.addEventListener('mousedown', (e) => {
    if (studio.isActive || hud.isPauseMenuOpen || hud.isFullMapOpen || hud.isShopOpen || hud.isBackpackOpen || hud.isDialogueOpen || hud.isChatFocused) return;
    if (vehicleManager.activeVehicle && vehicleManager.activeVehicle.kind !== 'tank') return;
    if (e.button === 0 && (document.pointerLockElement === renderer.domElement || isAimZooming)) {
      if (vehicleManager.activeVehicle?.kind === 'tank' && !isAimZooming) {
        if (performance.now() - lastReloadToastAt > 1200) {
          lastReloadToastAt = performance.now();
          hud.showToast('🎯 请先右键 / 按 Z 开启炮手瞄准镜远距瞄准，再左键开炮（按 X 可快速发射）');
        }
        return;
      }
      isHoldingFire = true;
      performPlayerAttack();
    }
  });
  // 右键开镜挂在 window：不强依赖指针锁定，同时支持「长按开镜(≥240ms)」与「轻点切换(<240ms，适配触控板)」，涵盖狙击/火箭筒/坦克炮手镜
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 2) return;
    const isTank = vehicleManager.activeVehicle?.kind === 'tank';
    const canZoom = (!vehicleManager.activeVehicle && Boolean(equippedWeapon?.sniperZoom)) || isTank;
    if (studio.isActive || !canZoom || hud.isPauseMenuOpen || hud.isFullMapOpen || hud.isShopOpen || hud.isBackpackOpen || hud.isDialogueOpen || hud.isChatFocused) return;
    if (e.target !== renderer.domElement && document.pointerLockElement !== renderer.domElement) return;
    e.preventDefault();
    rightMouseDownAt = performance.now();
    zoomWasActiveOnDown = isAimZooming;
    isAimZooming = true;
    syncWeaponUiState();
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) isHoldingFire = false;
    const canZoom = (!vehicleManager.activeVehicle && Boolean(equippedWeapon?.sniperZoom)) || vehicleManager.activeVehicle?.kind === 'tank';
    if (e.button === 2 && canZoom && rightMouseDownAt > 0) {
      const heldMs = performance.now() - rightMouseDownAt;
      rightMouseDownAt = 0;
      if (heldMs >= 240) {
        isAimZooming = false;
      } else {
        isAimZooming = !zoomWasActiveOnDown;
      }
      syncWeaponUiState();
    }
  });
  window.addEventListener('contextmenu', (e) => {
    if (hud.isPauseMenuOpen || hud.isFullMapOpen || hud.isChatFocused) return;
    const canZoom = (!vehicleManager.activeVehicle && Boolean(equippedWeapon?.sniperZoom)) || vehicleManager.activeVehicle?.kind === 'tank';
    if (document.pointerLockElement === renderer.domElement || canZoom) {
      e.preventDefault();
    }
  });
  window.addEventListener('blur', () => {
    isHoldingFire = false;
    rightMouseDownAt = 0;
    if (isAimZooming) {
      isAimZooming = false;
      syncWeaponUiState();
    }
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === renderer.domElement;
    hud.setPointerLocked(locked);
    if (!locked) {
      isHoldingFire = false;
    }
  });

  multiplayer.onOnlineChange = (count) => hud.updateOnlineCount(count);
  multiplayer.onChatMessage = (msg) => hud.addChatMessage(msg);
  const triggerVersionReload = (ver: string) => {
    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('_v', ver);
      window.location.replace(nextUrl.toString());
    } catch {
      window.location.reload();
    }
  };
  let updateBannerShown = false;
  const handleServerVersion = (latestVer: string, autoSilent: boolean) => {
    if (!latestVer) return;
    if (latestVer === ASSET_BUILD_VER) {
      try { sessionStorage.removeItem('ujs_ver_reload'); } catch { /* ignore */ }
      return;
    }
    let alreadyTried = '';
    try { alreadyTried = sessionStorage.getItem('ujs_ver_reload') || ''; } catch { /* ignore */ }
    if ((autoSilent || hud.isWelcomeOpen) && alreadyTried !== latestVer) {
      try { sessionStorage.setItem('ujs_ver_reload', latestVer); } catch { /* ignore */ }
      hud?.showToast?.('🔄 检测到校园新版本，正在自动升级…');
      window.setTimeout(() => triggerVersionReload(latestVer), 350);
      return;
    }
    if (updateBannerShown || document.getElementById('ujs-update-banner')) return;
    updateBannerShown = true;
    const bar = document.createElement('div');
    bar.id = 'ujs-update-banner';
    bar.style.cssText =
      'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:96;max-width:92vw;display:flex;align-items:center;gap:10px;padding:9px 14px;border-radius:12px;background:rgba(15,23,42,0.95);border:1px solid rgba(56,189,248,0.65);color:#f8fafc;font-size:12.5px;font-weight:600;box-shadow:0 10px 28px rgba(15,23,42,0.28);';
    bar.innerHTML =
      '<span>✨ 校园已发布新版本，点击立即刷新升级（进度自动保留）</span>' +
      '<button type="button" data-act="upgrade" style="border:none;background:#0ea5e9;color:#fff;border-radius:8px;padding:4px 10px;font-size:12px;font-weight:700;cursor:pointer;flex-shrink:0;">立即升级</button>' +
      '<button type="button" data-act="close" style="border:1px solid rgba(148,163,184,0.5);background:transparent;color:#cbd5e1;border-radius:8px;padding:4px 8px;font-size:12px;cursor:pointer;flex-shrink:0;">稍后</button>';
    bar.querySelector('[data-act="upgrade"]')?.addEventListener('click', () => triggerVersionReload(latestVer));
    bar.querySelector('[data-act="close"]')?.addEventListener('click', () => bar.remove());
    document.body.appendChild(bar);
  };
  void fetch('/ws/health', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (d && typeof d.latestVer === 'string') handleServerVersion(d.latestVer, true);
    })
    .catch(() => {});

  multiplayer.onServerError = (msg) => hud.showToast(`⚠️ ${msg}`);
  multiplayer.onServerVersion = (ver) => handleServerVersion(ver, false);
  multiplayer.onAdminAssetSync = ({ patch, note }) => {
    const validWeapons = new Set<OwnableWeaponId>([
      'water_gun',
      'water_sniper',
      'rocket_launcher',
      'megaphone',
      'riot_shield',
    ]);
    const validVehicles = new Set<OwnableVehicleId>(['gold_supercar', 'campus_tank', 'reindeer_sleigh']);
    const prevSantaPack = profile.hasSantaPack;
    if (typeof patch.cash === 'number' && Number.isFinite(patch.cash)) {
      gameplay.cash = Math.max(0, Math.min(999999, Math.round(patch.cash)));
      profile.cash = gameplay.cash;
      hud.updateShopBalance(gameplay.cash);
    }
    if (typeof patch.score === 'number' && Number.isFinite(patch.score)) {
      gameplay.score = Math.max(0, Math.min(9999999, Math.round(patch.score)));
      profile.score = gameplay.score;
    }
    if (Array.isArray(patch.ownedWeapons)) {
      profile.ownedWeapons = Array.from(
        new Set(patch.ownedWeapons.filter((w): w is OwnableWeaponId => validWeapons.has(w as OwnableWeaponId)))
      );
    }
    if (Array.isArray(patch.ownedVehicles)) {
      profile.ownedVehicles = Array.from(
        new Set(patch.ownedVehicles.filter((v): v is OwnableVehicleId => validVehicles.has(v as OwnableVehicleId)))
      );
    }
    if (typeof patch.hasGlider === 'boolean') {
      profile.hasGlider = patch.hasGlider;
      player.hasGlider = profile.hasGlider;
    }
    if (typeof patch.hasSantaPack === 'boolean') {
      profile.hasSantaPack = patch.hasSantaPack;
      if (profile.hasSantaPack) {
        if (!profile.ownedVehicles.includes('reindeer_sleigh')) {
          profile.ownedVehicles.push('reindeer_sleigh');
        }
      } else {
        profile.ownedVehicles = profile.ownedVehicles.filter((v) => v !== 'reindeer_sleigh');
        if (student.currentAvatarId === 'santa-claus') {
          void student.switchAvatar(PLAYABLE_AVATARS[0]).then(() => {
            multiplayer.setAvatarId(PLAYABLE_AVATARS[0].id);
            hud.updateAvatarBadge(PLAYABLE_AVATARS[0].id);
          });
        }
      }
    }
    if (typeof patch.badgesCount === 'number' && Number.isFinite(patch.badgesCount)) {
      const cnt = Math.max(0, Math.min(10, Math.round(patch.badgesCount)));
      if (cnt !== countBits10(collectibles.getBadgesMask())) {
        const mask = cnt <= 0 ? 0 : (1 << cnt) - 1;
        collectibles.setBadgesMask(mask);
        profile.badgesMask = mask;
      }
    }
    saveCampusProfile(profile);
    refreshArmoryUi();
    audio.playMissionSuccess();
    if (!prevSantaPack && profile.hasSantaPack) {
      hud.showToast('🎄 圣诞惊喜！管理员已为你发放【圣诞老人限定套餐】（圣诞皮肤+驯鹿雪橇车），快打开右上角【背包】穿戴召唤吧！');
    } else {
      hud.showToast(`🎁 管理员已更新你的校园资产${note ? `（${note}）` : ''}，已实时生效！`);
    }
    window.setTimeout(() => pushTelemetrySnapshot(true), 200);
  };
  npcManager.onLocalNpcImpacted = (evt) => multiplayer.sendNpcHit(evt);
  multiplayer.onRemoteNpcHit = (evt) => npcManager.applyRemoteNpcImpact(evt);
  multiplayer.onRemoteWantedRaised = (_name, _lvl, pos) => {
    if (gameplay.wantedLevel > 0) return;
    const refPos = vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position;
    if (Math.hypot(pos.x - refPos.x, pos.z - refPos.z) <= 160) {
      vehicleManager.dispatchPatrolNear(pos);
      npcManager.dispatchSecurityNear(pos);
    }
  };
  vehicleManager.onPlayerHorn = (kind, pos) => multiplayer.sendHorn(kind, pos);
  multiplayer.onRemoteHorn = (_name, vehKind, x, _y, z) => {
    const refPos = vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position;
    const d = Math.hypot(x - refPos.x, z - refPos.z);
    if (d <= 48) {
      const vol = Math.max(0.12, 1 - d / 48);
      audio.playVehicleHornByKind(vehKind, vol);
      vehicleManager.pushExternalHornEvent(x, z, vehKind as VehicleKind);
    }
  };
  multiplayer.onRemoteBusted = (name, stars, droppedWeapon) => {
    if (droppedWeapon && droppedWeapon.kind in WEAPON_DEFS) {
      weaponSystem.dropWeapon(
        droppedWeapon.kind as WeaponKind,
        new THREE.Vector3(droppedWeapon.x, droppedWeapon.y, droppedWeapon.z),
        0,
        1
      );
      hud.showToast(
        `🚔 全服通报：「${name}」(${'★'.repeat(Math.min(3, stars))}) 已被保卫处抓获，现场掉落了【${droppedWeapon.label}】！`
      );
    } else {
      hud.showToast(`🚔 全服通报：「${name}」(${'★'.repeat(Math.min(3, stars))}) 已被保卫处巡逻队当场抓获！`);
    }
  };
  multiplayer.onGlobalRedAlert = (name, reason, isMe) => {
    if (!isMe) {
      audio.playRedAlertSiren();
      hud.showGlobalRedAlert(
        '🚨 全服红色通缉警报 ★★★',
        `「${name}」触发公安红色通缉（${reason}），特警已持枪出动围捕！`,
        6800
      );
    }
  };
  multiplayer.onRemotePoliceKilled = (name, droppedWeapon) => {
    if (droppedWeapon && droppedWeapon.kind in WEAPON_DEFS) {
      weaponSystem.dropWeapon(
        droppedWeapon.kind as WeaponKind,
        new THREE.Vector3(droppedWeapon.x, droppedWeapon.y, droppedWeapon.z),
        0,
        1
      );
      hud.showGlobalRedAlert(
        '💀 公安特警击毙通报',
        `「${name}」在红色通缉中拒捕已被当场击毙，现场遗留【${droppedWeapon.label}】！`,
        5500
      );
    } else {
      hud.showGlobalRedAlert(
        '💀 公安特警击毙通报',
        `「${name}」在红色通缉中拒捕，已被公安特警当场击毙！`,
        5500
      );
    }
  };
  multiplayer.onRemoteEscaped = (name, stars) => {
    if (stars >= 3) {
      hud.showToast(`🎉 全服惊闻：「${name}」竟然在公安特警 ★★★ 围捕下成功脱身！`);
    }
  };
  multiplayer.onRemoteMission = (text) => {
    hud.showToast(text);
  };
  multiplayer.onRemoteWaterShot = (_name, origin, target, isSniper) => {
    weaponSystem.spawnWaterBolt(origin, target, isSniper);
    const refPos = vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position;
    const d = Math.hypot(origin.x - refPos.x, origin.z - refPos.z);
    if (d <= 65) {
      const vol = Math.max(0.12, 1 - d / 65);
      audio.playWaterGunShot(isSniper, vol);
    }
  };
  multiplayer.onRemoteRocketShot = (fromName, origin, target) => {
    const refPos = vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position;
    const dLaunch = Math.hypot(origin.x - refPos.x, origin.z - refPos.z);
    if (dLaunch <= 90) {
      audio.playRocketLaunch(Math.max(0.12, 1 - dLaunch / 90));
    }
    hud.showToast(`⚠️ 「${fromName}」发射了一枚重型火箭弹！`);
    weaponSystem.spawnRocketBolt(origin, target, (impactPos) => {
      const nowPos = vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position;
      const d = Math.hypot(impactPos.x - nowPos.x, impactPos.z - nowPos.z);
      if (d <= 110) {
        audio.playExplosion(Math.max(0.15, 1 - d / 110));
      }
      if (d < 42) {
        cameraRig.triggerShake(Math.min(0.45, (1 - d / 42) * 0.42));
      }
      const vehBlast = vehicleManager.applyExplosionToVehicles(impactPos, 9.5);
      for (const dv of vehBlast.destroyed) {
        weaponSystem.spawnExplosion(dv.pos, 8.5);
      }
      if (vehBlast.playerKilledInVehicle) {
        playerArmor = 0;
        damagePlayer(200, `连人带车被「${fromName}」的火箭弹炸毁`);
      }
    });
  };
  multiplayer.onRemoteKiss = (fromName, targetName, isMeTarget) => {
    if (isMeTarget) {
      audio.playKissSound();
      multiplayer.spawnKissHearts(player.position);
      hud.showToast(`💋 在线好友「${fromName}」偷偷亲了你一口！`);
    } else {
      hud.addChatMessage({ name: '校园八卦', text: `${fromName} 亲了 ${targetName} 一口 💋`, system: true });
    }
  };
  multiplayer.onLocalHitByPlayer = (fromId, fromName, dmg, weaponLabel, dirX, dirZ) => {
    if (dmg >= 150) {
      if (vehicleManager.activeVehicle) exitActiveVehicle(false);
      if (multiplayer.isRiding()) exitRemoteRide(false);
      playerArmor = 0;
      audio.playExplosion(0.9);
      damagePlayer(dmg, `连人带车被好友「${fromName}」用${weaponLabel}炸毁`, fromId);
      hud.showToast(`💀 你连人带车被「${fromName}」的火箭弹炸毁了！`);
      return;
    }
    if (vehicleManager.activeVehicle || multiplayer.isRiding()) return;
    audio.playImpactThud(Math.min(1.2, dmg / 26));
    physics.movePlayer(dirX * 0.95, 0, dirZ * 0.95);
    damagePlayer(dmg, `被好友「${fromName}」用${weaponLabel}揍了一顿`, fromId);
    hud.showToast(`💥 好友「${fromName}」用${weaponLabel}打了你 -${dmg} HP！快反击！`);
  };
  multiplayer.onBountyReward = (amount, scoreGain, victimName) => {
    gameplay.cash += amount;
    gameplay.score += scoreGain;
    audio.playMissionSuccess();
    hud.showGlobalRedAlert(
      `💰 悬赏赏金到手 +¥${amount}`,
      `成功终结 ★★★ 通缉犯「${victimName}」，奖励 ¥${amount} 饭卡钱与 +${scoreGain} 积分！`,
      5200
    );
  };
  multiplayer.onBountyClaimed = (killerName, victimName, amount, droppedWeapon) => {
    if (droppedWeapon && droppedWeapon.kind in WEAPON_DEFS) {
      weaponSystem.dropWeapon(
        droppedWeapon.kind as WeaponKind,
        new THREE.Vector3(droppedWeapon.x, droppedWeapon.y, droppedWeapon.z),
        0,
        1
      );
    }
    hud.showToast(`💰 全服通报：「${killerName}」终结悬赏目标「${victimName}」，独享 ¥${amount} 赏金！`);
  };
  multiplayer.onLocalBoardChange = (boarding, driverName, vehKind) => {
    if (boarding) {
      if (vehicleManager.activeVehicle) exitActiveVehicle(false);
      player.standUpFromSeat();
      player.setExternalControl(true);
      cameraRig.notifyModeTransition();
      const vLabel = vehKind === 'bus' ? '校巴' : vehKind === 'scooter' ? '小电驴' : '车';
      hud.showToast(`🚗 已搭上好友「${driverName}」的${vLabel}！按 F 随时下车`);
    } else {
      player.setExternalControl(false);
      student.setFirstPersonHidden(cameraRig.mode === 'first');
      const groundY = district.sampleDriveSurfaceHeight(player.position.x, player.position.z);
      player.teleportTo(player.position.x, groundY, player.position.z, player.characterYaw, 0.04);
      cameraRig.notifyModeTransition();
      hud.showToast(`已从好友「${driverName}」的车上下来`);
    }
  };

  window.addEventListener('keydown', (e) => {
    if (hud.isChatFocused) return;
    if (hud.isDialogueOpen) {
      if (e.code === 'Escape' && !e.repeat) {
        e.preventDefault();
        hud.closeDialogue(false);
      } else if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) {
        e.preventDefault();
        hud.advanceDialogue();
      }
      return;
    }
    if (e.code === 'Enter' && !e.repeat && !studio.isActive && !hud.isPauseMenuOpen && !hud.isFullMapOpen) {
      e.preventDefault();
      hud.focusChatInput();
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      if (!studio.isActive && !e.repeat) {
        if (hud.isPauseMenuOpen) hud.togglePauseMenu(false);
        hud.toggleFullMap();
      }
      return;
    }
    if (e.code === 'Escape' && !e.repeat) {
      if (hud.isBackpackOpen) {
        hud.toggleBackpack(false);
      } else if (hud.isShopOpen) {
        hud.closeShop();
      } else if (hud.isFullMapOpen) {
        hud.toggleFullMap(false);
      } else if (!studio.isActive) {
        hud.renderStoryMenu(storyQuest.getChapterSummaries(), storyQuest.getCurrentRank());
        hud.togglePauseMenu();
      }
      return;
    }
    if (e.repeat) return;
    if (e.code === 'KeyI' && !studio.isActive && !hud.isDialogueOpen) {
      refreshArmoryUi();
      hud.toggleBackpack();
      return;
    }
    // 仅 URL 显式携带 ?studio= 时允许 B 键切换开发者检视台，正式玩家用 B 键打开动作表情栏
    if (e.code === 'KeyB') {
      if (urlStudioAsset) {
        if (studio.isActive) {
          studio.exit();
          hud.setVisible(true);
        } else {
          openStudio();
        }
      } else if (!studio.isActive && !hud.isPauseMenuOpen && !hud.isShopOpen && !hud.isBackpackOpen && !hud.isFullMapOpen) {
        hud.toggleEmoteBar();
      }
      return;
    }
    if (e.code === 'KeyP' && !studio.isActive) {
      hud.togglePhotoMode();
      hud.showToast(hud.isPhotoMode ? '📷 已进入纯净拍照模式（按 P 或点击退出）' : '已退出拍照模式');
      return;
    }
    if (studio.isActive || hud.isPauseMenuOpen || hud.isShopOpen || hud.isBackpackOpen) return;

    if (e.code === 'KeyV') handleToggleCamera();
    else if (e.code === 'KeyF') handleToggleVehicle();
    else if (e.code === 'KeyR') handleRecallVehicle();
    else if (e.code === 'KeyE') handleGreetNpc();
    else if (e.code === 'KeyK') handleKissNpc();
    else if (e.code === 'KeyQ') handlePickupWeapon();
    else if (e.code === 'KeyG') handleDropWeapon();
    else if (e.code === 'KeyC') handleUseSmoke();
    else if (e.code === 'KeyN') handleUseNitro();
    else if (e.code === 'KeyX') performPlayerAttack();
    else if (e.code === 'KeyZ' && !e.repeat) {
      const canZoom =
        (!vehicleManager.activeVehicle && Boolean(equippedWeapon?.sniperZoom)) ||
        vehicleManager.activeVehicle?.kind === 'tank';
      if (canZoom) {
        isAimZooming = !isAimZooming;
        syncWeaponUiState();
      }
    }
    else if (e.code === 'KeyJ') handleCycleMission();
    else if (e.code === 'KeyM') handleToggleMute();
  });

  const syncCameraFov = () => {
    const vp = getViewportSize();
    const aspect = vp.w / Math.max(1, vp.h);
    camera.fov = isTouchDevice ? 58 : aspect < 0.9 ? 66 : 56;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  };
  syncCameraFov();

  const handleViewportResize = () => {
    const vp = getViewportSize();
    syncCameraFov();
    studio.onResize(vp.w, vp.h);
    renderer.setSize(vp.w, vp.h);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(vp.w, vp.h);
    bloomPass.setSize(vp.w, vp.h);
  };
  window.addEventListener('resize', handleViewportResize);
  window.addEventListener('orientationchange', handleViewportResize);
  window.visualViewport?.addEventListener('resize', handleViewportResize);

  // 10. 进入前先全量预编译着色器（确保室内/花海/夜间光源首次显现零卡顿），再执行初始视距裁剪
  setBootProgress(100, '准备就绪，欢迎进入校园！');
  hud.updateQualityBadge(QUALITY_LABELS[qualityTier]);
  hud.updateGpuStatus(gpuRendererStr, isSoftwareGpu, isWebGL2);
  refreshArmoryUi();
  syncWeaponUiState();
  hud.updateAvatarBadge(student.currentAvatarId);
  hud.setTimeTheme(env.getPreset());
  hud.setVisible(false);
  renderer.compile(scene, camera);
  cameraRig.updateTitleOrbit(0, player.position);
  stage.updateVisibility(player.position);
  hideBootLoader();

  // 60fps 主循环与实时 FPS 自适应降级看门狗
  const clock = new THREE.Clock();
  let hudTick = 0;
  let shadowAccum = 0;
  let lastShadowYaw: number | null = null;
  const lastShadowTarget = new THREE.Vector3(1e9, 1e9, 1e9);
  let fpsWatchWarmup = 0;
  let fpsWatchAccum = 0;
  let fpsWatchFrames = 0;
  let lowFpsStrikeCount = 0;
  let tabResumeGrace = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      telemetryFpsAccum = 0;
      telemetryFpsFrames = 0;
      fpsWatchAccum = 0;
      fpsWatchFrames = 0;
    } else {
      clock.getDelta();
      tabResumeGrace = 2.0;
    }
  });

  let lastFrameStamp = performance.now();
  const frameMsRing = new Float32Array(180);
  let frameMsIdx = 0;
  let frameMsCount = 0;
  (window as unknown as { __ujsPerfStats?: () => unknown }).__ujsPerfStats = () => {
    const n = Math.min(frameMsCount, frameMsRing.length);
    if (n === 0) return { n: 0 };
    const arr = Array.from(frameMsRing.slice(0, n)).sort((a, b) => a - b);
    const avg = arr.reduce((s, v) => s + v, 0) / n;
    const spikes40 = arr.filter((v) => v >= 40).length;
    const spikes80 = arr.filter((v) => v >= 80).length;
    return {
      n,
      quality: qualityTier,
      avgMs: Number(avg.toFixed(2)),
      p95Ms: Number(arr[Math.min(n - 1, Math.floor(n * 0.95))].toFixed(2)),
      maxMs: Number(arr[n - 1].toFixed(2)),
      spikes40,
      spikes80,
      calls: renderer.info.render.calls,
      tris: renderer.info.render.triangles,
      programs: renderer.info.programs?.length ?? 0,
    };
  };

  let qaPerfEl: HTMLDivElement | null = null;
  if (isAntQaMode) {
    qaPerfEl = document.createElement('div');
    qaPerfEl.id = 'qa-perf-bar';
    qaPerfEl.style.cssText =
      'position:fixed;bottom:10px;left:50%;transform:translateX(-50%);z-index:99;padding:4px 10px;border-radius:8px;background:rgba(15,23,42,0.82);color:#a7f3d0;font:600 11px/1.3 ui-monospace,monospace;pointer-events:none;white-space:nowrap;';
    document.body.appendChild(qaPerfEl);
    // 仅 ?qa=ant 测试模式显示的轻巧点选视角按钮条（普通玩家 100% 不可见，便于无 JS evaluate 环境下逐景验收）
    const qaBar = document.createElement('div');
    qaBar.id = 'qa-shot-bar';
    qaBar.style.cssText =
      'position:fixed;bottom:36px;left:50%;transform:translateX(-50%);z-index:100;display:flex;gap:6px;padding:4px 8px;border-radius:10px;background:rgba(15,23,42,0.82);backdrop-filter:blur(6px);';
    const addQaBtn = (id: string, label: string, fn: () => void | Promise<void>) => {
      const b = document.createElement('button');
      b.id = id;
      b.textContent = label;
      b.style.cssText =
        'border:0;border-radius:6px;padding:4px 8px;font:600 11px/1.2 system-ui,sans-serif;background:#2563eb;color:#fff;cursor:pointer;';
      b.addEventListener('click', () => { void fn(); });
      qaBar.appendChild(b);
    };
    addQaBtn('qa-btn-stairs', 'QA1下湖石阶', () => {
      // CameraRig: yaw=0 朝正北 (-Z)，站馆后路顶平台正对花岗岩下湖阶梯俯瞰！
      const gy = district.sampleGroundHeight(36.7, -55.4) + 0.08;
      player.teleportTo(36.7, gy, -55.4, 0.0, 0.28);
      if (qaPerfEl) qaPerfEl.dataset.qaState = `stairs y=${gy.toFixed(2)}`;
    });
    addQaBtn('qa-btn-lakeside', 'QA2湖边望山', () => {
      // yaw=+1.55 朝正西 (-X)，从亲水湖边路横跨 26m 退让草坪缓冲带仰望高耸后山、盘山小路与山顶学子亭！
      const gy = district.sampleGroundHeight(33.5, -86.5) + 0.08;
      player.teleportTo(33.5, gy, -86.5, 1.48, -0.08);
      if (qaPerfEl) qaPerfEl.dataset.qaState = `lakeside y=${gy.toFixed(2)} lake114=${district.sampleGroundHeight(24.7, -114.2).toFixed(2)}`;
    });
    addQaBtn('qa-btn-summit', 'QA3山顶学子亭', () => {
      // yaw=+1.55 朝正西直视山顶六角飞檐学子亭！
      const gy = district.sampleGroundHeight(-64.5, -110.0) + 0.24;
      player.teleportTo(-64.5, gy, -110.0, 1.55, 0.06);
      if (qaPerfEl) qaPerfEl.dataset.qaState = `summit y=${gy.toFixed(2)} peak=${district.sampleGroundHeight(-72, -112).toFixed(2)}`;
    });
    addQaBtn('qa-btn-glider', 'QA4滑翔翼特写', () => {
      player.hasGlider = true;
      player.teleportTo(-44.0, 23.5, -106.0, 1.35, 0.22);
      player.isGliding = true;
      player.avatar.setGliderVisible(true);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'gliding=true';
    });
    addQaBtn('qa-btn-vehicles', 'QA5升级载具', async () => {
      // 摆放在图书馆正门宽阔广场前弧形大道（开阔无建筑遮挡），同框展示 ZTZ-99A 坦克、黄金超跑鹅颈尾翼、全新现代 SUV！
      await vehicleManager.spawnOrRecallPurchasedTank(69.5, -10.5, 0.45);
      await vehicleManager.spawnOrRecallPurchasedSupercar(73.2, -17.5, 0.35);
      const gy = district.sampleGroundHeight(73.5, -2.5) + 0.08;
      player.teleportTo(73.5, gy, -2.5, 0.25, 0.14);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'vehicles_ready';
    });
    addQaBtn('qa-btn-christmas', 'QA6圣诞装扮+驯鹿车', async () => {
      profile.hasSantaPack = true;
      if (!profile.ownedVehicles.includes('reindeer_sleigh')) profile.ownedVehicles.push('reindeer_sleigh');
      refreshArmoryUi();
      await student.switchAvatar(SANTA_AVATAR_PRESET);
      await vehicleManager.spawnOrRecallPurchasedSleigh(8.5, 46.2, -0.55);
      const gy = district.sampleGroundHeight(0.5, 51.5) + 0.08;
      player.teleportTo(0.5, gy, 51.5, 0.0, 0.20);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'christmas_ready';
    });
    addQaBtn('qa-btn-east-clear', 'QA7右侧无隐形墙', () => {
      // 精准落位至东区主路 327916206 中心线 (481, -18)——正对旧版 797344129 巨型 AABB 曾封堵全路的空气墙段！
      const gy = district.sampleGroundHeight(481.0, -18.0) + 0.08;
      player.teleportTo(481.0, gy, -18.0, 2.74, 0.14);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'east_clear';
    });
    addQaBtn('qa-btn-gift-badge', 'QA8圣诞礼盒徽章', () => {
      // 确保 bit 2（东湖中桥东岸 112,-12）未领取，并落位至礼盒前 3.8m 正对礼盒
      collectibles.setBadgesMask(collectibles.getBadgesMask() & ~(1 << 2));
      const gy = district.sampleGroundHeight(108.3, -12.8) + 0.08;
      player.teleportTo(108.3, gy, -12.8, -1.36, 0.18);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'gift_badge_ready';
    });
    addQaBtn('qa-btn-pavilion-bridge', 'QA9湖心亭栈道', () => {
      // 落位于馆后西岸湖心亭引桥入口 (44.0, -92.0)，面朝正东 (-1.57) 直视木栈道与重檐湖心观荷亭！
      const gy = district.sampleDriveSurfaceHeight(44.0, -92.0) + 0.08;
      player.teleportTo(44.0, gy, -92.0, -1.57, 0.14);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'pavilion_bridge_ready';
    });
    addQaBtn('qa-btn-upgraded-blds', 'QA10精修建筑与净路', () => {
      // 落位于东区主干道 (476.0, -48.0)，眺望精修后的能源/汽车学院立体立面雨棚与零路中树大道！
      const gy = district.sampleDriveSurfaceHeight(476.0, -48.0) + 0.08;
      player.teleportTo(476.0, gy, -48.0, -2.42, 0.16);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'upgraded_blds_ready';
    });
    addQaBtn('qa-btn-skybridge-hill', 'QA11讲堂群+连廊+后山', () => {
      // 落位于三山楼北大道西侧 (446.0, 182.0)，面朝东北 (-1.05) 同时把三山楼↔讲堂群悬空连廊、讲堂群、物电学院与后山收入镜头！
      const gy = district.sampleDriveSurfaceHeight(446.0, 182.0) + 0.08;
      player.teleportTo(446.0, gy, 182.0, -0.92, 0.14);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'skybridge_hill_ready';
    });
    addQaBtn('qa-btn-physics-bldg', 'QA12物电学院+后山', () => {
      // 落位于物电学院正南大道 (414.0, 186.0)，面朝正北 (0.05) 直视物电学院主楼、天文穹顶与讲堂群后山！
      const gy = district.sampleDriveSurfaceHeight(414.0, 186.0) + 0.08;
      player.teleportTo(414.0, gy, 186.0, 0.08, 0.14);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'physics_bldg_ready';
    });
    addQaBtn('qa-btn-materials-pontoon', 'QA13材料学院+河浮桥', () => {
      // 落位于玉带河南岸浮桥口 (326.0, 294.5)，面朝正北 (0.0) 直视跨河水上浮桥、玉带河与正后方材料科学与工程学院大楼！
      const gy = district.sampleDriveSurfaceHeight(326.0, 294.5) + 0.08;
      player.teleportTo(326.0, gy, 294.5, 0.0, 0.14);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'materials_pontoon_ready';
    });
    addQaBtn('qa-btn-pharmacy-red', 'QA14红砖双楼药学院', () => {
      // 落位于东湖东岸药学院迎宾中轴 (126.0, 31.4)，面朝东微北 (-1.35) 完整收入左5F右3F红砖主楼、方框玻璃塔楼与中央「药学院」大门！
      const gy = district.sampleDriveSurfaceHeight(126.0, 31.4) + 0.08;
      player.teleportTo(126.0, gy, 31.4, -1.35, 0.14);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'pharmacy_red_ready';
    });
    addQaBtn('qa-btn-su-xuejie', 'QA15第6章苏学姐', () => {
      // 仅 QA 联调模式一键切至第 6 章起点并瞬移至三山楼南广场，核验苏学姐女性角色模型！
      storyQuest.restoreProgress(5);
      const t = stage.sanshanTransform;
      const sx = t ? t.x + 25.5 * Math.sin(t.rotY) : 478.6;
      const sz = t ? t.z + 25.5 * Math.cos(t.rotY) : 240.8;
      const gy = district.sampleDriveSurfaceHeight(sx, sz) + 0.08;
      player.teleportTo(sx, gy, sz, t ? t.rotY + Math.PI : Math.PI, 0.12);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'su_xuejie_ready';
    });
    addQaBtn('qa-btn-umbrella-bag', 'QA16雨伞背包切装验证', () => {
      // 仅 QA 联调模式：确保玩家同时拥有高压水枪与已拾取长柄雨伞，瞬移到图书馆雨伞旁并打开背包核验！
      if (!profile.ownedWeapons.includes('water_gun')) profile.ownedWeapons.push('water_gun');
      if (!carriedPickups.includes('umbrella')) carriedPickups.push('umbrella');
      equippedWeapon = WEAPON_DEFS.umbrella;
      student.attachWeapon(buildWeaponMesh('umbrella'), 'umbrella');
      syncWeaponUiState();
      hud.toggleBackpack(true);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'umbrella_bag_ready';
    });
    addQaBtn('qa-btn-anime-female', 'QA17切换猫耳女主', () => {
      const fem = PLAYABLE_AVATARS[1];
      preferredBaseAvatarId = 'student-female';
      void student.switchAvatar(fem).then(() => {
        multiplayer.setAvatarId(fem.id);
        hud.updateAvatarBadge(fem.id);
        refreshArmoryUi();
        if (qaPerfEl) qaPerfEl.dataset.qaState = 'anime_female_ready';
      });
    });
    addQaBtn('qa-btn-anime-santa', 'QA18圣诞皮肤覆盖核验', () => {
      profile.hasSantaPack = true;
      refreshArmoryUi();
      const basePreset = PLAYABLE_AVATARS.find((p) => p.id === preferredBaseAvatarId) ?? PLAYABLE_AVATARS[0];
      const next = student.currentAvatarId === 'santa-claus' ? basePreset : SANTA_AVATAR_PRESET;
      void student.switchAvatar(next).then(() => {
        multiplayer.setAvatarId(next.id);
        hud.updateAvatarBadge(next.id);
        refreshArmoryUi();
        if (qaPerfEl) qaPerfEl.dataset.qaState = next.id === 'santa-claus' ? 'santa_override_on' : 'santa_override_off';
      });
    });
    addQaBtn('qa-btn-east-road-check', 'QA19东湖坡道+停车验收', () => {
      // 复刻用户反馈实拍机位：东湖西岸石驳岸旁 (82.0, 5.8) 望向东环馆路停车带 SUV、1484074463 坡道、红栏杆平桥与远景建筑！
      const gy = district.sampleDriveSurfaceHeight(82.0, 5.8) + 0.08;
      player.teleportTo(82.0, gy, 5.8, 0.28, 0.04);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'east_road_check_ready';
    });
    addQaBtn('qa-btn-nw-road-check', 'QA20西北环馆路+玉带路', () => {
      // 核验曾经落差 3.39m 的西北环馆路 (-75.0, -43.5) 现已零悬空、草地直步走上道路无需跳跃！
      const gy = district.sampleDriveSurfaceHeight(-75.0, -43.5) + 0.08;
      player.teleportTo(-75.0, gy, -43.5, 0.15, 0.10);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'nw_road_check_ready';
    });
    addQaBtn('qa-btn-sec-upright', 'QA21保卫处击倒支援直立验', () => {
      // 复现旧版保卫处击倒后支援传送导致「躺着走路」的临界路径：先模拟击倒再强制调度支援至玩家面前核验 100% 直立！
      const gx = 0.5;
      const gz = 48.0;
      const gy = district.sampleDriveSurfaceHeight(gx, gz) + 0.08;
      player.teleportTo(gx, gy, gz, 0.0, 0.12);
      npcManager.dispatchSecurityNear(new THREE.Vector3(gx, gy, gz - 6.0), true);
      if (qaPerfEl) qaPerfEl.dataset.qaState = 'sec_upright_ready';
    });
    document.body.appendChild(qaBar);
    (window as unknown as Record<string, unknown>).__ujsQa = {
      teleport: (x: number, y: number | null, z: number, yaw = 0, pitch = 0.16) => {
        const gy = y === null ? district.sampleGroundHeight(x, z) + 0.08 : y;
        player.teleportTo(x, gy, z, yaw, pitch);
        return { x, y: +gy.toFixed(2), z };
      },
      glideAt: (x: number, y: number, z: number, yaw = 0, pitch = 0.22) => {
        player.hasGlider = true;
        player.teleportTo(x, y, z, yaw, pitch);
        player.isGliding = true;
        player.avatar.setGliderVisible(true);
        return { x, y, z, gliding: true };
      },
      spawnTank: async (x: number, z: number, yaw = 0) => {
        await vehicleManager.spawnOrRecallPurchasedTank(x, z, yaw);
        return { ok: true };
      },
      spawnSupercar: async (x: number, z: number, yaw = 0) => {
        await vehicleManager.spawnOrRecallPurchasedSupercar(x, z, yaw);
        return { ok: true };
      },
      groundY: (x: number, z: number) => +district.sampleGroundHeight(x, z).toFixed(2),
    };
  }
  let qaPerfTick = 0;

  function animate() {
    requestAnimationFrame(animate);
    const nowPerf = performance.now();
    const rawFrameMs = nowPerf - lastFrameStamp;
    lastFrameStamp = nowPerf;
    if (rawFrameMs > 0 && rawFrameMs < 2000 && !document.hidden) {
      frameMsRing[frameMsIdx] = rawFrameMs;
      frameMsIdx = (frameMsIdx + 1) % frameMsRing.length;
      if (frameMsCount < frameMsRing.length) frameMsCount++;
    }
    if (qaPerfEl) {
      qaPerfTick += rawFrameMs;
      if (qaPerfTick >= 500) {
        qaPerfTick = 0;
        const st = (window as unknown as { __ujsPerfStats?: () => Record<string, unknown> }).__ujsPerfStats?.();
        if (st && (st.n as number) > 0) {
          qaPerfEl.textContent = `QA[${st.quality}] avg=${st.avgMs}ms p95=${st.p95Ms}ms max=${st.maxMs}ms sp40=${st.spikes40} sp80=${st.spikes80} calls=${st.calls} tris=${st.tris}`;
        }
      }
    }
    const dt = clock.getDelta();
    const elapsed = clock.elapsedTime;
    if (tabResumeGrace > 0) tabResumeGrace = Math.max(0, tabResumeGrace - Math.min(dt, 0.1));

    // 轻量 5s 滑动平均帧率统计 + 每 20s 定期向管理后台上报资产与性能遥测
    if (!document.hidden && tabResumeGrace <= 0 && !hud.isWelcomeOpen && !hud.isPauseMenuOpen && !studio.isActive && dt >= 0.002 && dt < 0.5) {
      telemetryFpsAccum += dt;
      telemetryFpsFrames++;
      if (telemetryFpsAccum >= 5.0) {
        telemetryFps = Math.max(1, Math.min(240, Math.round(telemetryFpsFrames / telemetryFpsAccum)));
        telemetryFpsAccum = 0;
        telemetryFpsFrames = 0;
      }
      telemetryTimerAccum += dt;
      if (telemetryTimerAccum >= 20.0) {
        telemetryTimerAccum = 0;
        pushTelemetrySnapshot(true);
      }
    }

    if (!document.hidden && tabResumeGrace <= 0 && !userLockedQuality && !hud.isWelcomeOpen && !hud.isPauseMenuOpen && !studio.isActive && dt >= 0.002 && dt < 0.5) {
      fpsWatchWarmup += dt;
      if (fpsWatchWarmup > 4.0) {
        fpsWatchAccum += dt;
        fpsWatchFrames++;
        if (fpsWatchAccum >= 3.0) {
          const avgFps = fpsWatchFrames / fpsWatchAccum;
          fpsWatchAccum = 0;
          fpsWatchFrames = 0;
          if (qualityTier === 'ultra' && avgFps < 20) {
            if (userLockedQuality) {
              if (!ultraLowFpsWarned) {
                ultraLowFpsWarned = true;
                hud.showToast('🎬 当前「极高」帧率偏低，如感卡顿可点右上角切回「高清」');
              }
            } else {
              applyQualityLevel('high', false);
              hud.updateQualityBadge(QUALITY_LABELS['high']);
              hud.showToast('⚡ 检测到帧率偏低，已自动切换为「高清」画质');
            }
          } else if (qualityTier === 'high' && avgFps < 22) {
            applyQualityLevel('medium', false);
            hud.updateQualityBadge(QUALITY_LABELS['medium']);
            hud.showToast('⚡ 检测到帧率偏低，已自动切换为「标准」画质');
          } else if (qualityTier === 'medium' && avgFps < 18) {
            applyQualityLevel('low', false);
            hud.updateQualityBadge(QUALITY_LABELS['low']);
            hud.showToast('⚡ 检测到帧率偏低，已自动切换为「流畅」极速渲染');
          } else if (qualityTier === 'low' && avgFps < 24 && !ultraLightActive) {
            // 连续 2 个 3 秒检测窗口低于 24 FPS（或单次直接低于 15 FPS）即自动触发极速保帧，彻底消除老核显长期卡在 18~22 FPS 的灰色卡顿带！
            lowFpsStrikeCount++;
            if (avgFps < 15 || lowFpsStrikeCount >= 2) {
              lowFpsStrikeCount = 0;
              enableUltraLightFallback('⚡ 检测到核显/设备渲染负载偏高，已自动开启极速保帧模式（精简远景车流与人群）');
            }
          } else if (qualityTier === 'low' && avgFps >= 26) {
            lowFpsStrikeCount = 0;
          }
        }
      }
    }

    if (studio.isActive) {
      mobileControls.setGameplayActive(false);
      studio.update();
      renderer.render(studio.studioScene, studio.studioCamera);
      return;
    }

    // 欢迎主菜单开启期间：实时缓慢环绕航拍 3D 青春校园全景！
    if (hud.isWelcomeOpen) {
      mobileControls.setGameplayActive(false);
      stage.updateVisibility(player.position);
      cameraRig.updateTitleOrbit(dt, player.position);
      env.updateFollowTarget(player.position);
      stage.updateWater(dt, env.getSunDirection(tmpSunDir), env.getDaylightFactor(), env.getPreset());
      stage.updateFoliageWind(dt, env.getSunDirection(tmpSunDir), env.getDaylightFactor());
      atmosphere.update(dt, elapsed, player.position);
      christmasDecor.update(dt, player.position);
      renderMainScene();
      return;
    }

    // 暂停菜单打开时渲染静帧，不推进物理与时间
    if (hud.isPauseMenuOpen) {
      mobileControls.setGameplayActive(false);
      renderMainScene();
      return;
    }

    // 48ms/36ms 动作顿帧（Hitstop）：仅渲染不推进逻辑，强化清脆打击感
    if (hitstopTimer > 0) {
      hitstopTimer = Math.max(0, hitstopTimer - dt);
      renderMainScene();
      return;
    }

    const stopAtCrosswalk = stage.updateTrafficLights(elapsed);
    const activeVeh = vehicleManager.activeVehicle;
    let mpUpdatedThisFrame = false;
    if (!activeVeh && multiplayer.isRiding()) {
      multiplayer.update(dt, player.position, 0, null);
      mpUpdatedThisFrame = true;
    }
    const ridingState = multiplayer.getRidingState();
    const followTarget = activeVeh ? activeVeh.pos : ridingState ? ridingState.vehPos : player.position;
    stage.updateVisibility(followTarget);
    const remoteWanted = multiplayer.getNearestWantedRemote(followTarget);
    const chaseWantedLvl = gameplay.wantedLevel > 0 ? gameplay.wantedLevel : (remoteWanted?.wantedLevel ?? 0);
    const chaseWantedPos = gameplay.wantedLevel > 0 ? followTarget : (remoteWanted?.pos ?? followTarget);
    vehicleManager.setWantedChase(chaseWantedLvl, chaseWantedPos);

    const npcPositions = npcManager.getNpcPositions();
    const mcActive =
      !hud.isWelcomeVisible &&
      !hud.isPauseMenuOpen &&
      !hud.isBackpackOpen &&
      !hud.isFullMapOpen &&
      !hud.isShopOpen &&
      !hud.isDialogueOpen &&
      !hud.isRankOpen &&
      !hud.isEmoteOpen &&
      !hud.isChatFocused &&
      !studio.isActive;
    mobileControls.setGameplayActive(mcActive);

    if (mobileControls.isEnabled() && mcActive && !hud.isChatFocused) {
      if (activeVeh) {
        const vThrottle = mobileControls.throttleInput !== 0 ? mobileControls.throttleInput : mobileControls.moveY;
        vehicleManager.setVirtualDriveInput(
          vThrottle,
          -mobileControls.moveX,
          mobileControls.handbrake,
          mobileControls.sprint || mobileControls.throttleInput > 0
        );
        player.setVirtualInput(0, 0, false);
      } else {
        player.setVirtualInput(mobileControls.moveX, mobileControls.moveY, mobileControls.sprint);
        vehicleManager.setVirtualDriveInput(0, 0, false, false);
      }
    } else {
      player.setVirtualInput(0, 0, false);
      vehicleManager.setVirtualDriveInput(0, 0, false, false);
    }

    if (activeVeh) {
      vehicleManager.update(dt, player.position, student, cameraRig.mode === 'first', npcPositions, stopAtCrosswalk);
      player.position.copy(activeVeh.pos);
      const ramHits = multiplayer.resolveLocalVehicleRamRemotes(
        activeVeh.pos,
        activeVeh.yaw,
        activeVeh.speed,
        activeVeh.halfWidth,
        activeVeh.halfLength,
        activeVeh.label
      );
      if (ramHits > 0) {
        audio.playImpactThud(Math.min(1.2, Math.abs(activeVeh.speed) / 9));
        cameraRig.triggerShake(0.22);
        const wMsg = gameplay.addWanted('pvp_fight', 1);
        if (wMsg) hud.showToast(wMsg);
      }
      cameraRig.updateVehicle(dt, activeVeh.pos, activeVeh.yaw, activeVeh.speed, activeVeh.cameraPreset);
      if (activeVeh.kind === 'tank') {
        camera.getWorldDirection(tmpCamDir).normalize();
        vehicleManager.updateTankTurret(dt, Math.atan2(tmpCamDir.x, tmpCamDir.z));
      }
      audio.updateEngine(activeVeh.isFlooded ? null : activeVeh.kind, activeVeh.speed, vehicleManager.isPlayerThrottling());
    } else if (ridingState) {
      vehicleManager.update(dt, ridingState.vehPos, student, cameraRig.mode === 'first', npcPositions, stopAtCrosswalk);
      player.position.copy(ridingState.seatPos);
      student.setFirstPersonHidden(ridingState.isEnclosed || cameraRig.mode === 'first');
      if (!ridingState.isEnclosed) {
        student.updateSittingPose(
          ridingState.seatPos.x,
          ridingState.vehPos.y + 0.72,
          ridingState.seatPos.z,
          ridingState.vehPos.y + 0.18,
          ridingState.yaw,
          elapsed
        );
      } else {
        student.root.position.copy(ridingState.seatPos);
        student.root.rotation.set(0, ridingState.yaw, 0);
      }
      cameraRig.updateVehicle(dt, ridingState.vehPos, ridingState.yaw, ridingState.speed, ridingState.cameraPreset);
      audio.updateEngine(null, 0, false);
    } else {
      player.update(dt);
      vehicleManager.update(dt, player.position, student, cameraRig.mode === 'first', npcPositions, stopAtCrosswalk);
      audio.updateEngine(null, 0, false);
    }

    if (meleeCooldown > 0) meleeCooldown -= dt;
    if (playerInvulnTimer > 0) playerInvulnTimer = Math.max(0, playerInvulnTimer - dt);
    if (meleeComboResetTimer > 0) {
      meleeComboResetTimer -= dt;
      if (meleeComboResetTimer <= 0) meleeComboStep = 0;
    }
    // 同步命中窗口结算：等挥拳/扫把到达视觉击中顶点再判定命中与击退，拳拳到肉！
    if (pendingMeleeHit) {
      pendingMeleeHit.delay -= dt;
      if (pendingMeleeHit.delay <= 0) {
        const hitSpec = pendingMeleeHit;
        pendingMeleeHit = null;
        if (!vehicleManager.activeVehicle && !player.isKnockedDown()) {
          const fwdX = Math.sin(player.characterYaw);
          const fwdZ = Math.cos(player.characterYaw);
          const npcHits = npcManager.applyPlayerMeleeAttack(
            player.position,
            fwdX,
            fwdZ,
            hitSpec.range,
            hitSpec.dmg,
            hitSpec.label,
            hitSpec.isFinisher
          );
          const storyHits = storyQuest.applyMeleeAttack(
            player.position,
            fwdX,
            fwdZ,
            hitSpec.range,
            hitSpec.dmg,
            hitSpec.label,
            storyHooks
          );
          const pvpHits = multiplayer.applyMeleeHitToRemotes(
            player.position,
            fwdX,
            fwdZ,
            hitSpec.range,
            hitSpec.dmg,
            hitSpec.label
          );
          if (npcHits > 0 || storyHits > 0 || pvpHits > 0) {
            hud.triggerHitConfirm();
            if (pvpHits > 0) {
              if (npcHits === 0) audio.playImpactThud(Math.min(1.25, hitSpec.dmg / 26));
              const wMsg = gameplay.addWanted('pvp_fight', 1);
              if (wMsg) hud.showToast(wMsg);
            }
            if (hitSpec.isFinisher || hitSpec.dmg >= 32) {
              hitstopTimer = Math.max(hitstopTimer, hitSpec.isFinisher ? 0.056 : 0.044);
            }
          }
        }
      }
    }
    if (pendingDownedRespawn) {
      pendingDownedRespawn.timer -= dt;
      if (pendingDownedRespawn.timer <= 0) {
        const fn = pendingDownedRespawn.finalize;
        pendingDownedRespawn = null;
        fn();
      }
    }
    if (tankCannonCooldown > 0) tankCannonCooldown = Math.max(0, tankCannonCooldown - dt);
    if (isHoldingFire && equippedWeapon?.isRanged && !equippedWeapon.sniperZoom && meleeCooldown <= 0 && !vehicleManager.activeVehicle && !player.isKnockedDown()) {
      performPlayerAttack();
    }
    if (hurtFlashTimer > 0) hurtFlashTimer = Math.max(0, hurtFlashTimer - dt);
    if (hurtRegenDelay > 0) {
      hurtRegenDelay -= dt;
    } else if (playerHp > 0 && playerHp < playerMaxHp && !pendingDownedRespawn) {
      playerHp = Math.min(playerMaxHp, playerHp + 5.2 * dt);
    }

    const snapshots = vehicleManager.getSnapshots();
    const remoteVehSnapshots = multiplayer.getRemoteVehicleSnapshots();
    const allVehicleSnapshots = remoteVehSnapshots.length > 0 ? snapshots.concat(remoteVehSnapshots) : snapshots;
    const horns = vehicleManager.consumeHornEvents();
    // 统一构建当帧相机视锥体（供 NPC、剧情人物与联机好友共享裁剪，彻底杜绝镜后蒙皮浪费！）
    camera.updateMatrixWorld();
    tmpProjScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    cameraFrustum.setFromProjectionMatrix(tmpProjScreenMat);
    npcManager.resolveVehicleInteractions(allVehicleSnapshots, horns, followTarget);
    npcManager.update(
      dt,
      gameplay.wantedLevel,
      followTarget,
      (dmg) => damagePlayer(dmg, '被保卫处保安警棍拦击'),
      (dmg, npcName) => damagePlayer(dmg, `被暴怒的 ${npcName} 追上揍了一拳`),
      remoteWanted,
      (dmg) => damagePlayer(dmg, '被公安特警开枪击中'),
      cameraFrustum
    );
    npcManager.enforceVehicleSeparation(allVehicleSnapshots);
    if (energyDrinkTimer > 0) {
      energyDrinkTimer = Math.max(0, energyDrinkTimer - dt);
      if (energyDrinkTimer === 0) {
        syncWeaponUiState();
        hud.showToast('校园功能饮料加速效果已结束');
      }
    }
    env.updateDayNight(dt, (tier) => applyLightTier(tier));
    weaponSystem.update(dt);
    shopSystem.update(dt);
    waterSplash.update(dt);
    stage.updateFoliageWind(dt, env.getSunDirection(tmpSunDir), env.getDaylightFactor());
    atmosphere.update(dt, elapsed, followTarget);
    christmasDecor.update(dt, followTarget);

    const curSpeed = activeVeh ? Math.abs(activeVeh.speed) : player.horizontalSpeed;
    const nearestSecurityDist = npcManager.getNearestSecurityDist(followTarget);
    const missionState = gameplay.update(
      dt,
      followTarget,
      curSpeed,
      Boolean(activeVeh),
      vehicleManager.getPatrolCarPosition(),
      {
        onBusted: (caughtStars) => {
          const bustPos = (vehicleManager.activeVehicle ? vehicleManager.activeVehicle.pos : player.position).clone();
          const dropped = dropEquippedWeaponAt(bustPos);
          multiplayer.sendBusted(
            caughtStars,
            dropped
              ? { kind: dropped.kind, label: dropped.label, x: bustPos.x, y: bustPos.y, z: bustPos.z }
              : null
          );
          if (dropped) {
            hud.showToast(`手中的 ${dropped.icon} ${dropped.label} 已掉落在被捕现场（可返回按 Q 拾回）`);
          }
          if (vehicleManager.activeVehicle) exitActiveVehicle(false);
          player.standUpFromSeat();
          npcManager.calmAllAngryNpcs();
          const p0 = zone.teleports[0];
          player.teleportTo(p0.pos[0], p0.pos[1], p0.pos[2], p0.yaw, p0.pitch);
        },
        onToast: (msg) => hud.showToast(msg),
        onWantedEscaped: (stars) => multiplayer.sendWantedEscaped(stars),
        onMissionComplete: (evt) => {
          persistProfile();
          refreshArmoryUi();
          multiplayer.sendMissionDone(evt);
        },
      },
      nearestSecurityDist
    );
    const storyState = storyQuest.update(dt, followTarget, curSpeed, Boolean(activeVeh), storyHooks, cameraFrustum);

    // 10 枚隐藏探索金徽章 + 纯本地 10 分钟 UTC 零开销黄金空投
    collectibles.update(dt, followTarget, {
      onBadgeCollected: (label, total, completedAll, newMask) => {
        profile.badgesMask = newMask;
        gameplay.cash += completedAll ? 280 : 80;
        gameplay.score += completedAll ? 300 : 100;
        audio.playMissionSuccess();
        persistProfile();
        refreshArmoryUi();
        hud.showToast(
          completedAll
            ? ENABLE_CHRISTMAS_DECOR
              ? `🎄 拆完校园全部 10/10 份圣诞礼盒徽章！奖励 +¥280 · 永久移速 +10% · 解锁【探索大师】称号！`
              : `🎉 集齐全部 10/10 枚探索金徽章！奖励 +¥280 · 永久移速 +10% · 解锁【探索大师】称号！`
            : ENABLE_CHRISTMAS_DECOR
              ? `🎁 拆开圣诞礼盒「${label}」，获得探索金徽章 (${total}/10)！+¥80 饭卡钱`
              : `🏅 找到隐藏金徽章「${label}」(${total}/10)！+¥80 饭卡钱`
        );
      },
      onAirdropSpawned: (label) => {
        hud.showToast(
          ENABLE_CHRISTMAS_DECOR
            ? `🎁 【圣诞空投大礼盒】已降落于「${label}」（5分钟限时 · ¥180~320）！`
            : `🪂 【全服黄金空投】已降落于「${label}」（5分钟限时 · ¥180~320）！`
        );
      },
      onAirdropClaimed: (label, cashGain) => {
        gameplay.cash += cashGain;
        energyDrinkTimer = Math.max(energyDrinkTimer, 30.0);
        syncWeaponUiState();
        persistProfile();
        refreshArmoryUi();
        audio.playMissionSuccess();
        hud.showToast(
          ENABLE_CHRISTMAS_DECOR
            ? `🎁 拆开「${label}」圣诞空投大礼盒！领走 +¥${cashGain} 圣诞红包与 30s 疾跑！`
            : `🎁 抢到「${label}」黄金空投！获得 +¥${cashGain} 与 30s 疾跑！`
        );
        multiplayer.sendChat(
          ENABLE_CHRISTMAS_DECOR
            ? `刚在「${label}」拆开圣诞空投大礼盒，领走 ¥${cashGain} 🎄🎁！`
            : `刚在「${label}」抢到黄金空投，血赚 ¥${cashGain} 🪂💰！`
        );
      },
    });

    // 教室/图书馆「装乖听课消星」& 自习学分补贴
    if (studySubsidyCooldown > 0) studySubsidyCooldown = Math.max(0, studySubsidyCooldown - dt);
    if (player.activeSeat?.isIndoor && !activeVeh) {
      indoorStudyTimer += dt;
      if (gameplay.wantedLevel >= 1 && gameplay.wantedLevel <= 2 && indoorStudyTimer >= 10.0) {
        indoorStudyTimer = 0;
        gameplay.clearWanted();
        npcManager.cancelPendingWitnesses();
        gameplay.cash += 15;
        persistProfile();
        audio.playMissionSuccess();
        hud.showToast('📖 装乖听课 10s 成功骗过保卫处！通缉已解除 + 学分补贴 ¥15');
      } else if (gameplay.wantedLevel === 0 && studySubsidyCooldown <= 0 && indoorStudyTimer >= 15.0) {
        indoorStudyTimer = 0;
        studySubsidyCooldown = 30.0;
        gameplay.cash += 15;
        persistProfile();
        audio.playCheckpointBeep();
        hud.showToast('📚 认真自习 15s！获得校园学分补贴 +¥15');
      }
    } else {
      indoorStudyTimer = 0;
    }

    // 低频刷新右上角「校园风云榜」浮层（1Hz，仅展开时更新 DOM）
    rankTick += dt;
    if (hud.isRankOpen && rankTick >= 1.0) {
      rankTick = 0;
      const ad = collectibles.getAirdropHudInfo();
      const remotes = multiplayer.getRemoteSnapshots();
      const remHtml = remotes.length > 0
        ? remotes.slice(0, 6).map((r) => `<div class="rp-row"><span>${r.name}${r.wantedLevel > 0 ? ` 🚨★${r.wantedLevel}` : ''}</span><strong>${r.bounty > 0 ? `¥${r.bounty}` : r.wantedLevel > 0 ? '通缉中' : '漫游中'}</strong></div>`).join('')
        : `<div class="rp-row"><span>当前大厅暂无其他在线同学</span><span>1人</span></div>`;
      hud.updateRankPopover(`
        <div class="rp-stat-grid">
          <div class="rp-stat">我的称号<strong>${getTitleLabel(profile.activeTitle)}</strong></div>
          <div class="rp-stat">饭卡余额<strong>¥${gameplay.cash}</strong></div>
          <div class="rp-stat">最高测速<strong>${gameplay.topSpeedKmh} km/h</strong></div>
          <div class="rp-stat">${ENABLE_CHRISTMAS_DECOR ? '圣诞礼盒' : '金徽章'}<strong>${collectibles.getCollectedCount()}/10</strong></div>
          <div class="rp-stat">外卖/顺风<strong>${gameplay.deliveriesDone}/${gameplay.taxiDone} 单</strong></div>
          <div class="rp-stat">${ENABLE_CHRISTMAS_DECOR ? '圣诞空投' : '黄金空投'}<strong>${ad.active ? (ad.claimed ? '本轮已领' : ad.label) : `${Math.ceil(ad.nextInSec / 60)}分后`}</strong></div>
        </div>
        <div style="font-size:11px;font-weight:700;color:var(--ink-2);margin-top:4px;">在线同学动态（${remotes.length + 1} 人）</div>
        <div class="rp-list">${remHtml}</div>
      `);
    }

    // 分层阴影跟手度 + 镜头前移转向检测（砍掉 50% 身后盲区阴影，眼前更锐利！）
    camera.getWorldDirection(tmpCamDir);
    let shouldUpdateShadow = false;
    if (renderer.shadowMap.enabled) {
      const camYawNow = Math.atan2(tmpCamDir.x, tmpCamDir.z);
      const dShadowYaw = lastShadowYaw === null
        ? Math.PI
        : Math.atan2(Math.sin(camYawNow - lastShadowYaw), Math.cos(camYawNow - lastShadowYaw));
      shadowAccum += dt;
      const moveThresh = qualityTier === 'ultra' ? 1.85 : qualityTier === 'high' ? 2.85 : 4.0;
      const timeThresh = qualityTier === 'ultra' ? 0.22 : qualityTier === 'high' ? 0.34 : 0.46;
      const movedSq = followTarget.distanceToSquared(lastShadowTarget);
      const turnedHard = Math.abs(dShadowYaw) > 0.42 && shadowAccum >= 0.20;
      if (movedSq > moveThresh * moveThresh || (movedSq > 0.04 && shadowAccum >= timeThresh) || turnedHard) {
        shouldUpdateShadow = true;
        renderer.shadowMap.needsUpdate = true;
        lastShadowTarget.copy(followTarget);
        lastShadowYaw = camYawNow;
        shadowAccum = 0;
      }
    }
    const isInLib = Math.abs(followTarget.x) < 42 && followTarget.z > -38 && followTarget.z < 12 && followTarget.y > 0.8;
    env.updateAutoExposure(dt, isInLib || Boolean(player.activeSeat?.isIndoor));
    env.updateFollowTarget(followTarget, shouldUpdateShadow, tmpCamDir);
    stage.updateWater(dt, env.getSunDirection(tmpSunDir), env.getDaylightFactor(), env.getPreset());

    // 多人联机实时同步（12.5Hz 发送自身状态 + 平滑插值渲染其他在线玩家）
    const curPose = activeVeh ? activeVeh.kind : player.activeSeat ? 'sitting' : player.isSwimming ? 'swimming' : 'normal';
    const curYaw = activeVeh ? activeVeh.yaw : player.characterYaw;
    multiplayer.sendLocalState(
      dt,
      followTarget,
      curYaw,
      curSpeed,
      curPose,
      player.grounded,
      activeVeh ? activeVeh.kind : null,
      gameplay.wantedLevel,
      equippedWeapon?.kind ?? null
    );
    if (!mpUpdatedThisFrame) {
      multiplayer.update(dt, followTarget, curYaw, activeVeh ? activeVeh.kind : null, cameraFrustum);
    }

    renderMainScene();

    hudTick += dt;
    const hudInterval = qualityTier === 'low' || isTouchDevice ? 0.20 : 0.10;
    if (hudTick >= hudInterval) {
      hudTick = 0;
      hud.update(
        followTarget.x,
        followTarget.z,
        cameraRig.yaw,
        curSpeed,
        snapshots,
        missionState.targetPos,
        Math.max(missionState.wantedLevel, remoteWanted?.wantedLevel ?? 0),
        npcManager.getSecurityPositions(),
        missionState.customTarget,
        multiplayer.getRemoteSnapshots(),
        storyState.targetPos
      );
      hud.updateMissionHud(missionState, storyState);
      hud.updateEnvClock(env.getFormattedClock(), env.getWeatherLabel(), env.getWeather());
      const weaponLabelText = equippedWeapon
        ? equippedWeapon.isExplosive && meleeCooldown > 0
          ? `${equippedWeapon.icon} ${equippedWeapon.label} [装填 ${meleeCooldown.toFixed(1)}s]`
          : `${equippedWeapon.icon} ${equippedWeapon.label}`
        : '✊ 空手';
      hud.updateVitals(
        playerHp,
        playerMaxHp,
        weaponLabelText,
        equippedWeapon ? equippedWeapon.damage : 18,
        hurtFlashTimer > 0,
        playerArmor
      );
      hud.updateBuffs(energyDrinkTimer, smokeCharges, nitroCharges, vehicleManager.getNitroTimeLeft());

      if (activeVeh) {
        if (activeVeh.isFlooded) {
          hud.showInteractPrompt(
            `车辆进水熄火！按 <kbd>F</kbd> 弃车游泳 · 按 <kbd>R</kbd> 召回岸边`,
            true
          );
        } else {
          const kmh = Math.round(Math.abs(activeVeh.speed) * 3.6);
          const hornWord = activeVeh.kind === 'bike' ? '摇铃' : activeVeh.kind === 'scooter' ? '电喇叭' : '鸣笛';
          const tankFirePart = activeVeh.kind === 'tank' ? ' · <kbd>右键/Z</kbd>炮手镜瞄准 · <kbd>左键/X</kbd>开炮' : '';
          const nitroPart = nitroCharges > 0 ? ` · <kbd>N</kbd>氮气(×${nitroCharges})` : '';
          hud.showInteractPrompt(
            `<span class="speed-pill">${kmh} km/h</span>${activeVeh.label}${tankFirePart} · <kbd>H</kbd>${hornWord}${nitroPart} · <kbd>Space</kbd>手刹 · <kbd>F</kbd>下车`,
            true
          );
          if (activeVeh.kind === 'tank' && isAimZooming) {
            camera.getWorldDirection(tmpCamDir).normalize();
            const dHit = physics.raycastObstacle(camera.position, tmpCamDir, 220);
            const distText = dHit !== null && dHit > 3.0 ? `${Math.round(dHit)}m` : '>220m';
            const statusText = tankCannonCooldown > 0 ? `装填中 ${tankCannonCooldown.toFixed(1)}s` : '主炮就绪';
            hud.updateScopeReadout(`120mm HE · 目标 ${distText} · ${statusText}`);
          } else {
            hud.updateScopeReadout('');
          }
        }
        mobileControls.updateContext({
          isDriving: true,
          isRiding: false,
          isTank: activeVeh.kind === 'tank',
          hasZoomWeapon: activeVeh.kind === 'tank',
          isZoomActive: activeVeh.kind === 'tank' && isAimZooming,
          hasWeapon: Boolean(equippedWeapon),
          smokeCharges,
          nitroCharges,
          interactLabel: null,
          canBoard: false,
          canKiss: false,
        });
      } else if (ridingState) {
        hud.showInteractPrompt(
          `乘车兜风中（司机：${ridingState.driverName}） · 按 <kbd>F</kbd> 下车 · 按 <kbd>Enter</kbd> 公屏聊天`,
          true
        );
        mobileControls.updateContext({
          isDriving: false,
          isRiding: true,
          hasZoomWeapon: false,
          isZoomActive: false,
          hasWeapon: Boolean(equippedWeapon),
          smokeCharges,
          nitroCharges,
          interactLabel: null,
          canBoard: false,
          canKiss: false,
        });
      } else if (player.isSwimming) {
        hud.showInteractPrompt(`自由游泳中 · <kbd>WASD</kbd> 划水 · <kbd>Space</kbd> 踩水 · 靠近岸边自动上岸`, true);
        mobileControls.updateContext({
          isDriving: false,
          isRiding: false,
          hasZoomWeapon: false,
          isZoomActive: false,
          hasWeapon: Boolean(equippedWeapon),
          smokeCharges,
          nitroCharges,
          interactLabel: null,
          canBoard: false,
          canKiss: false,
        });
      } else if (player.activeSeat) {
        hud.showInteractPrompt(
          `已就座（${player.activeSeat.label}） · 按 <kbd>E</kbd> / <kbd>WASD</kbd> / <kbd>Space</kbd> 起身`,
          true
        );
        mobileControls.updateContext({
          isDriving: false,
          isRiding: false,
          hasZoomWeapon: false,
          isZoomActive: false,
          hasWeapon: Boolean(equippedWeapon),
          smokeCharges,
          nitroCharges,
          interactLabel: '起身',
          canBoard: false,
          canKiss: false,
        });
      } else {
        const nearVeh = vehicleManager.findNearestEnterable(player.position);
        const nearRide = multiplayer.findNearestRideableRemote(player.position, 0);
        if (nearRide) {
          lastPromptedRide = {
            id: nearRide.id,
            name: nearRide.name,
            vehLabel: nearRide.vehLabel,
            at: performance.now(),
          };
        }
        const nearRemote = multiplayer.findNearestRemotePlayer(player.position, 2.8);
        const nearKiss = nearRemote
          ? { id: nearRemote.id, name: `${nearRemote.name}(玩家)`, role: 'male' as const, dist: nearRemote.dist }
          : npcManager.findNearestKissable(player.position);
        const nearSeat = findNearestSeat(player.position);
        const nearShop = shopSystem.isNearShopCounter(player.position);
        const nearStory = storyQuest.getNearestInteract(player.position);
        const nearWeapon = weaponSystem.findNearestPickup(player.position);
        const nearStation = weaponSystem.findNearestHealStation(player.position);
        const kissSuffix = nearKiss ? ` · 按 <kbd>K</kbd> 亲一口 ${nearKiss.name} 💋` : '';
        let mobInteract: string | null = null;
        if (nearShop) mobInteract = '餐车';
        else if (nearStory) mobInteract = nearStory.mobileLabel;
        else if (nearWeapon) mobInteract = '拾取';
        else if (nearStation && nearStation.ready) mobInteract = '喝茶';
        else if (nearSeat) mobInteract = '坐下';
        mobileControls.updateContext({
          isDriving: false,
          isRiding: false,
          hasZoomWeapon: Boolean(equippedWeapon?.sniperZoom),
          isZoomActive: isAimZooming,
          hasWeapon: Boolean(equippedWeapon),
          smokeCharges,
          nitroCharges,
          interactLabel: mobInteract,
          canBoard: Boolean(nearRide || nearVeh),
          canKiss: Boolean(nearKiss),
        });
        if (nearRide && (!nearVeh || nearRide.dist < player.position.distanceTo(nearVeh.pos))) {
          hud.showInteractPrompt(`按 <kbd>F</kbd> 搭顺风车（上 ${nearRide.name} 的${nearRide.vehLabel}）${kissSuffix}`, false);
        } else if (nearVeh) {
          const action = nearVeh.kind === 'bike' ? '骑行' : '驾驶';
          hud.showInteractPrompt(`按 <kbd>F</kbd> ${action} ${nearVeh.label}${kissSuffix}`, false);
        } else if (nearShop) {
          hud.showInteractPrompt(`按 <kbd>E</kbd> 光顾「🚚 补给餐车」选购补给/高级武器/坦克${kissSuffix}`, false);
        } else if (nearStory) {
          hud.showInteractPrompt(`按 <kbd>E</kbd> ${nearStory.label}${kissSuffix}`, false);
        } else {
          if (nearWeapon) {
            hud.showInteractPrompt(
              `按 <kbd>Q</kbd> 拾取 ${nearWeapon.icon} ${nearWeapon.label}（攻击力 ${nearWeapon.damage}）${kissSuffix}`,
              false
            );
          } else {
            if (nearStation) {
              hud.showInteractPrompt(
                (nearStation.ready
                  ? `按 <kbd>E</kbd> 购买校园冰柠檬茶（+45 HP）`
                  : `校园冰柠檬茶补货中（${nearStation.cooldown}s）`) + kissSuffix,
                false
              );
            } else if (gameplay.isNpcTalkAllowed()) {
              const nearNpc = npcManager.findNearestGreetable(player.position);
              if (nearNpc) {
                hud.showInteractPrompt(`按 <kbd>E</kbd> 与 ${nearNpc.name} 交谈${kissSuffix}`, false);
              } else if (nearSeat) {
                hud.showInteractPrompt(`按 <kbd>E</kbd> 坐下休息（${nearSeat.label}）${kissSuffix}`, false);
              } else if (nearKiss) {
                hud.showInteractPrompt(`按 <kbd>K</kbd> 亲一口 ${nearKiss.name} 💋`, false);
              } else {
                hud.showInteractPrompt(null, false);
              }
            } else if (nearSeat) {
              hud.showInteractPrompt(`按 <kbd>E</kbd> 坐下休息（${nearSeat.label}）${kissSuffix}`, false);
            } else if (nearKiss) {
              hud.showInteractPrompt(`按 <kbd>K</kbd> 亲一口 ${nearKiss.name} 💋`, false);
            } else {
              hud.showInteractPrompt(null, false);
            }
          }
        }
      }
    }
  }

  animate();
}

bootstrap().catch((err) => {
  console.error(err);
  showBootError(err instanceof Error ? err.message : String(err));
});
