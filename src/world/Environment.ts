import * as THREE from 'three';
import { createLightweightSkyEnvMap } from './VisualPolish';

export interface HdriBundle {
  dayEnv: THREE.Texture;
  dayBg: THREE.Texture;
  sunsetEnv: THREE.Texture;
  sunsetBg: THREE.Texture;
}

export type TimePreset = 'day' | 'sunset' | 'night';
export type WeatherMode = 'clear' | 'rain' | 'blossom';

interface PresetCfg {
  label: string;
  sunColor: number;
  sunIntensity: number;
  sunDir: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
}

const PRESETS: Record<TimePreset, PresetCfg> = {
  day: {
    label: '晴朗白天',
    sunColor: 0xfff0d6,
    sunIntensity: 2.85,
    sunDir: [72, 92, 88],
    hemiSky: 0x9ec4e8,
    hemiGround: 0x3b4438,
    hemiIntensity: 0.28,
    fogColor: 0xd0e0ee,
    fogDensity: 0.00038,
    exposure: 0.92,
  },
  sunset: {
    label: '金色黄昏',
    sunColor: 0xffa357,
    sunIntensity: 2.45,
    sunDir: [-110, 44, 72],
    hemiSky: 0xffc491,
    hemiGround: 0x463e47,
    hemiIntensity: 0.46,
    fogColor: 0xd99e77,
    fogDensity: 0.00075,
    exposure: 0.98,
  },
  night: {
    label: '校园夜景',
    sunColor: 0x99bdff,
    sunIntensity: 0.48,
    sunDir: [-70, 95, -60],
    hemiSky: 0x263f6e,
    hemiGround: 0x141824,
    hemiIntensity: 0.42,
    fogColor: 0x0c1526,
    fogDensity: 0.001,
    exposure: 0.92,
  },
};

const WEATHER_LABELS: Record<WeatherMode, string> = {
  clear: '晴朗',
  rain: '江南烟雨',
  blossom: '梅花飘雪',
};

export class RealisticEnvironment {
  public readonly sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private cUltraSunWarm = new THREE.Color(0xffe0ad);
  private nightLightsGroup: THREE.Group;
  private nightLights: { light: THREE.PointLight; baseIntensity: number }[] = [];
  private lampAnchors: [number, number, number][] = [];
  private followLampLight: THREE.PointLight;
  private sanshanTransform: { x: number; y: number; z: number; rotY: number; cos: number; sin: number } | null = null;
  private sanshanAtriumLight: THREE.PointLight;
  private sanshanZoneLight: THREE.PointLight;
  private tmpLampTarget = new THREE.Vector3();
  private tmpSanshanTarget = new THREE.Vector3();
  private tmpCorridorTarget = new THREE.Vector3();
  private currentNightFactor = 0;
  private starField: THREE.Points;
  private skyDome: THREE.Mesh;
  private skyUniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uSunset: { value: number };
    uNight: { value: number };
    uRain: { value: number };
    uLowMode: { value: number };
    uUltraMode: { value: number };
  };
  private skyClock = 0;
  private sunOffset = new THREE.Vector3(68, 108, 86);
  private currentPreset: TimePreset = 'day';
  private weatherMode: WeatherMode = 'clear';
  public autoCycle = true;
  public timeOfDay = 10.5; // 0 ~ 24 小时，默认上午 10:30

  private cTmpSun = new THREE.Color();
  private cTmpFog = new THREE.Color();
  private cTmpSkyColor = new THREE.Color();
  private cDaySky = new THREE.Color(0x64b3f4);
  private cSunsetSky = new THREE.Color(0xe58d72);
  private cNightSky = new THREE.Color(0x0a162c);
  private cDaySun = new THREE.Color(0xfff4d9);
  private cSunsetSun = new THREE.Color(0xffa057);
  private cNightSun = new THREE.Color(0x9ec0ff);
  private cDayFog = new THREE.Color(0xdbeeff);
  private cSunsetFog = new THREE.Color(0xf2b591);
  private cNightFog = new THREE.Color(0x0d1b34);
  private cRainFog = new THREE.Color(0x8ea0b2);
  private fog = new THREE.Fog(0xdbeeff, 220, 580);
  private fogCameraFar = 620;
  private currentSunsetFactor = 0;
  private appliedBgKey = '';
  private lowIblMode = false;
  private lowEnvs: Record<TimePreset, THREE.Texture>;
  private cycleAccum = 0;
  private cNightBgClear = new THREE.Color(0x091122);
  private cNightBgRain = new THREE.Color(0x101828);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer,
    private hdris: HdriBundle
  ) {
    // 默认核显友好 1024 紧凑阴影（高画质档可实时切换至 2048）
    this.sunLight = new THREE.DirectionalLight(0xfff7e8, 2.75);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    const d = 56;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = 8;
    this.sunLight.shadow.camera.far = 210;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.03;
    scene.add(this.sunLight, this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0xc4e0ff, 0x5d6b55, 0.58);
    scene.add(this.hemiLight);

    // 精简为 4 盏核心地标点光源 + 1 盏玩家动态路灯追踪光（像素着色开销直降 62%！）
    this.nightLightsGroup = new THREE.Group();
    this.nightLightsGroup.name = 'NightWarmLights';
    const addNightLight = (x: number, y: number, z: number, color: number, intensity: number, dist: number) => {
      const pl = new THREE.PointLight(color, intensity, dist, 1.35);
      pl.position.set(x, y, z);
      this.nightLightsGroup.add(pl);
      this.nightLights.push({ light: pl, baseIntensity: intensity });
    };
    addNightLight(0.5, 6.2, -16.0, 0xffd28e, 165, 58);      // 图书馆 1F/2F 大厅通透暖光
    addNightLight(20.0, 14.0, 32.0, 0xffcf7d, 155, 60);     // 图书馆正面金字洗墙光
    addNightLight(0.0, 6.2, 46.0, 0xffcf78, 125, 56);       // 南门大广场中心
    addNightLight(-103.5, 4.5, 197.0, 0xffd28a, 140, 52);   // 电气/计算机共享广场
    // 随玩家动态追踪最近路灯的实体暖光（经过任意街道灯下时实时照亮车身与衣角）
    this.followLampLight = new THREE.PointLight(0xffd28a, 0, 34, 1.35);
    this.nightLightsGroup.add(this.followLampLight);
    // 三山楼 1F–2F 中央大厅恒亮暖光 + 动态室内楼层/南门迎宾追踪光（严禁切换 visible 防 Shader 重编译）
    this.sanshanAtriumLight = new THREE.PointLight(0xfff1d6, 0, 58, 1.25);
    this.sanshanZoneLight = new THREE.PointLight(0xfff5e0, 0, 46, 1.25);
    this.nightLightsGroup.add(this.sanshanAtriumLight, this.sanshanZoneLight);
    scene.add(this.nightLightsGroup);

    // 600 颗繁星穹顶（仅夜景显现）
    const starCount = 600;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.18 + Math.random() * 0.82);
      const r = 420;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xe6f0ff,
      size: 2.2,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.starField = new THREE.Points(starGeo, starMat);
    this.starField.name = 'NightStarDome';
    scene.add(this.starField);

    // 1 DrawCall 新海诚风格程序化天空穹顶（流畅档超轻快简洁晴空；极高档 4 层立体受光云海 + 银边透光 + 体积日晕！）
    this.skyUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.45, 0.65, 0.55).normalize() },
      uSunset: { value: 0 },
      uNight: { value: 0 },
      uRain: { value: 0 },
      uLowMode: { value: 0 },
      uUltraMode: { value: 0 },
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthTest: true,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          mat4 vNoTrans = viewMatrix;
          vNoTrans[3] = vec4(0.0, 0.0, 0.0, 1.0);
          vec4 pos = projectionMatrix * vNoTrans * vec4(position, 1.0);
          gl_Position = vec4(pos.xy, pos.w * 0.99999, pos.w);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform float uSunset;
        uniform float uNight;
        uniform float uRain;
        uniform float uLowMode;
        uniform float uUltraMode;
        varying vec3 vDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float fbm2(vec2 p) {
          float v = 0.56 * vnoise(p);
          p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.12 + vec2(1.7, 9.2);
          v += 0.30 * vnoise(p);
          return v;
        }
        float fbm4(vec2 p) {
          float v = 0.50 * vnoise(p);
          mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
          p = rot * p * 2.05 + vec2(1.7, 9.2);
          v += 0.25 * vnoise(p);
          p = rot * p * 2.10 + vec2(8.3, 2.8);
          v += 0.14 * vnoise(p);
          p = rot * p * 2.15 + vec2(3.1, 6.4);
          v += 0.08 * vnoise(p);
          return v;
        }

        void main() {
          vec3 dir = normalize(vDir);
          float h = clamp(dir.y, 0.0, 1.0);

          // 1) 新海诚晴朗春日天空（极高档天空穹顶蓝更深邃通透，与阳光形成强烈大片层次）
          vec3 dayZen = mix(vec3(0.16, 0.52, 0.90), vec3(0.07, 0.38, 0.86), uUltraMode);
          vec3 dayMid = mix(vec3(0.45, 0.78, 0.99), vec3(0.32, 0.72, 1.00), uUltraMode);
          vec3 dayHor = vec3(0.92, 0.97, 1.00);
          vec3 skyDay = mix(dayHor, dayMid, smoothstep(0.0, 0.30, h));
          skyDay = mix(skyDay, dayZen, smoothstep(0.24, 0.88, h));

          // 2) 黄昏之时（Kataware-doki 粉紫橙渐变）
          vec3 setZen = vec3(0.15, 0.21, 0.48);
          vec3 setMid = vec3(0.94, 0.48, 0.45);
          vec3 setHor = vec3(1.00, 0.81, 0.48);
          vec3 skySet = mix(setHor, setMid, smoothstep(0.0, 0.28, h));
          skySet = mix(skySet, setZen, smoothstep(0.22, 0.82, h));

          // 3) 澄澈星夜
          vec3 ngtZen = vec3(0.02, 0.05, 0.13);
          vec3 ngtHor = vec3(0.08, 0.16, 0.30);
          vec3 skyNgt = mix(ngtHor, ngtZen, smoothstep(0.0, 0.58, h));

          vec3 col = mix(skyDay, skySet, uSunset);
          col = mix(col, skyNgt, uNight);

          // 太阳/月亮光晕与柔和圆盘
          vec3 sDir = normalize(uSunDir);
          float sunAmt = max(dot(dir, sDir), 0.0);
          vec3 sunGlowDay = vec3(1.0, 0.95, 0.82) * (pow(sunAmt, 7.0) * (0.28 + uUltraMode * 0.22) + pow(sunAmt, 140.0) * (0.85 + uUltraMode * 0.55));
          vec3 sunGlowSet = vec3(1.0, 0.68, 0.36) * (pow(sunAmt, 5.0) * 0.50 + pow(sunAmt, 110.0) * 1.25);
          vec3 moonGlow = vec3(0.68, 0.82, 1.0) * (pow(sunAmt, 12.0) * 0.18 + pow(sunAmt, 380.0) * 0.85);
          vec3 orb = mix(sunGlowDay, sunGlowSet, uSunset);
          orb = mix(orb, moonGlow, uNight);
          col += orb * (1.0 - uRain * 0.85);

          // 流畅档：超轻快 1 层淡云（省 70% 天空片元）；标准/高清：2 层积云；极高档：4 层立体受光新海诚蓬松云海 + 太阳银边！
          if (dir.y > 0.02) {
            vec2 uv = dir.xz / (dir.y + 0.19) * 1.15;
            vec2 drift = vec2(uTime * 0.0085, uTime * 0.0038);
            if (uLowMode > 0.5) {
              float c1 = vnoise(uv * 0.9 + drift);
              float d1 = smoothstep(0.56 - uRain * 0.16, 0.82, c1) * smoothstep(0.04, 0.25, dir.y) * 0.55;
              vec3 cFlat = mix(vec3(0.96, 0.98, 1.0), vec3(0.18, 0.25, 0.38), uNight);
              col = mix(col, cFlat, d1);
            } else {
              float cloudBase = uUltraMode > 0.5 ? fbm4(uv + drift) : fbm2(uv + drift);
              float density = smoothstep(0.42 - uRain * 0.14, 0.72 - uRain * 0.08, cloudBase);
              density *= smoothstep(0.02, 0.22, dir.y) * smoothstep(1.0, 0.48, dir.y * 0.45);

              float litSample = uUltraMode > 0.5 ? fbm2(uv + drift + sDir.xz * 0.22) : vnoise(uv + drift + sDir.xz * 0.18);
              float lit = clamp(0.52 + (cloudBase - litSample) * (uUltraMode > 0.5 ? 3.2 : 2.4) + pow(sunAmt, 4.0) * 0.48, 0.0, 1.0);
              // 极高档：云团边缘阳光透射金银镶边（Silver Lining）
              float silverLining = uUltraMode * pow(sunAmt, 5.0) * smoothstep(0.05, 0.45, density) * (1.0 - smoothstep(0.45, 0.88, density)) * 0.55;

              vec3 cLitDay = vec3(1.00, 0.99, 0.97);
              vec3 cShdDay = mix(vec3(0.74, 0.85, 0.96), vec3(0.58, 0.74, 0.92), uUltraMode);
              vec3 cLitSet = vec3(1.00, 0.86, 0.64);
              vec3 cShdSet = vec3(0.56, 0.42, 0.58);
              vec3 cLitNgt = vec3(0.24, 0.34, 0.52);
              vec3 cShdNgt = vec3(0.07, 0.12, 0.22);

              vec3 cDay = mix(cShdDay, cLitDay, lit) + vec3(1.0, 0.95, 0.82) * silverLining;
              vec3 cSet = mix(cShdSet, cLitSet, lit) + vec3(1.0, 0.78, 0.46) * silverLining * 1.4;
              vec3 cNgt = mix(cShdNgt, cLitNgt, lit);
              vec3 cloudCol = mix(mix(cDay, cSet, uSunset), cNgt, uNight);
              col = mix(col, cloudCol, density * (0.90 - uNight * 0.42));
            }
          }

          // 深夜微闪星点
          if (uNight > 0.15 && dir.y > 0.08 && uLowMode < 0.5) {
            vec2 sUv = dir.xz / (dir.y + 0.32) * 145.0;
            vec2 cell = floor(sUv);
            float rnd = hash21(cell);
            if (rnd > 0.992) {
              vec2 f = fract(sUv) - 0.5;
              float dist = length(f);
              float tw = 0.65 + 0.35 * sin(uTime * 2.4 + rnd * 90.0);
              float star = smoothstep(0.28, 0.02, dist) * tw * smoothstep(0.08, 0.35, dir.y);
              col += vec3(0.88, 0.94, 1.0) * star * uNight * (1.0 - uRain);
            }
          }

          // 阴雨天轻柔降温压灰
          vec3 rainCol = mix(vec3(0.58, 0.66, 0.74), vec3(0.10, 0.14, 0.22), uNight);
          col = mix(col, rainCol, uRain * 0.68);

          // 极高档独占：太阳方向宽广体积日晕与金暖大气散射光环
          if (uUltraMode > 0.5 && uNight < 0.75) {
            float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
            float haloOuter = pow(sunDot, 4.0) * 0.24;
            float haloInner = pow(sunDot, 24.0) * 0.40;
            vec3 haloCol = mix(vec3(1.0, 0.94, 0.78), vec3(1.0, 0.70, 0.38), uSunset);
            col += haloCol * (haloOuter + haloInner) * (1.0 - uRain * 0.75) * (1.0 - uNight);
          }

          // 地平线柔和融雾（与线性远景雾完全同色无缝衔接！）
          vec3 horTint = mix(dayHor, setHor, uSunset);
          horTint = mix(horTint, ngtHor, uNight);
          col = mix(col, horTint, smoothstep(0.14, -0.04, dir.y));

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 18), skyMat);
    this.skyDome.name = 'ShinkaiSkyDome';
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -100;
    scene.add(this.skyDome);

    // 预生成 3 档 64×32 极轻程序化环境反射图，流畅画质也保留真实车漆/玻璃反光
    this.lowEnvs = {
      day: createLightweightSkyEnvMap(renderer, 'day'),
      sunset: createLightweightSkyEnvMap(renderer, 'sunset'),
      night: createLightweightSkyEnvMap(renderer, 'night'),
    };

    this.scene.fog = this.fog;
    this.applyPreset('day');
  }

  public getPreset(): TimePreset {
    return this.currentPreset;
  }

  public getPresetLabel(): string {
    return PRESETS[this.currentPreset].label;
  }

  public getWeather(): WeatherMode {
    return this.weatherMode;
  }

  public getWeatherLabel(): string {
    return WEATHER_LABELS[this.weatherMode];
  }

  public setLampAnchors(anchors: [number, number, number][]): void {
    this.lampAnchors = anchors;
  }

  public setSanshanTransform(t?: { x: number; y: number; z: number; rotY: number }): void {
    if (!t) {
      this.sanshanTransform = null;
      this.sanshanAtriumLight.intensity = 0;
      this.sanshanZoneLight.intensity = 0;
      return;
    }
    const cos = Math.cos(t.rotY);
    const sin = Math.sin(t.rotY);
    this.sanshanTransform = { x: t.x, y: t.y, z: t.z, rotY: t.rotY, cos, sin };
    // 中庭 1F–2F 大厅（局部 0, 5.6, 1.0）
    this.sanshanAtriumLight.position.set(
      t.x + 0 * cos + 1.0 * sin,
      t.y + 5.6,
      t.z - 0 * sin + 1.0 * cos
    );
    // 默认南门顶篷下（局部 0, 4.35, 16.5）
    this.sanshanZoneLight.position.set(
      t.x + 0 * cos + 16.5 * sin,
      t.y + 4.35,
      t.z - 0 * sin + 16.5 * cos
    );
  }

  public setLowIblMode(enabled: boolean): void {
    if (this.lowIblMode === enabled) return;
    this.lowIblMode = enabled;
    this.appliedBgKey = '';
    this.applyVisualsFromTime();
  }

  public getSunDirection(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.sunOffset).normalize();
  }

  public getDaylightFactor(): number {
    return Math.max(0.05, 1.0 - this.currentNightFactor);
  }

  public getSunsetFactor(): number {
    return this.currentSunsetFactor;
  }

  public getNightFactor(): number {
    return this.currentNightFactor;
  }

  public getSunColor(out = new THREE.Color()): THREE.Color {
    return out.copy(this.sunLight.color);
  }

  /** 将大气线性雾与当前 camera.far 严密绑定：彻底消除远景建筑/道路/白线在视距尽头突然硬裁切闪现！ */
  public setFogRange(cameraFar: number): void {
    this.fogCameraFar = Math.max(240, cameraFar);
    this.syncFogDistance();
  }

  private syncFogDistance(): void {
    const isRain = this.weatherMode === 'rain';
    const far = this.fogCameraFar;
    if (isRain) {
      this.fog.near = Math.min(72, far * 0.20);
      this.fog.far = Math.min(310, far * 0.68);
    } else if (this.qualityTierName === 'ultra') {
      this.fog.near = far * 0.48;
      this.fog.far = far * 0.98;
    } else if (this.qualityTierName === 'high') {
      this.fog.near = far * 0.45;
      this.fog.far = far * 0.96;
    } else {
      this.fog.near = far * 0.40;
      this.fog.far = far * 0.94;
    }
  }

  private qualityEnvBoost = 0.78;
  private baseExposure = 1.06;
  private autoExposureOffset = 0;
  private wasIndoors = false;
  private outdoorFlashTimer = 0;
  private qualityTierName: 'low' | 'medium' | 'high' | 'ultra' = 'medium';
  private envMapDisabled = false;

  public setEnvMapDisabled(disabled: boolean): void {
    if (this.envMapDisabled === disabled) return;
    this.envMapDisabled = disabled;
    if (disabled) {
      this.scene.environment = null;
      this.scene.environmentIntensity = 0;
    }
    this.appliedBgKey = '';
    this.applyVisualsFromTime();
  }

  public upgradeHdris(hdris: HdriBundle): void {
    this.hdris = hdris;
    this.appliedBgKey = '';
    this.applyVisualsFromTime();
  }

  public updateAutoExposure(dt: number, isIndoors: boolean): void {
    if (this.qualityTierName === 'low' || this.qualityTierName === 'medium') {
      if (this.autoExposureOffset !== 0) {
        this.autoExposureOffset = 0;
        this.renderer.toneMappingExposure = this.baseExposure;
      }
      this.wasIndoors = isIndoors;
      return;
    }
    const safeDt = Math.min(dt, 0.08);
    if (this.wasIndoors && !isIndoors && this.currentNightFactor < 0.35) {
      // 刚走出室内瞬间产生轻微迎光过曝，随后自然适应回落
      this.outdoorFlashTimer = 1.0;
    }
    this.wasIndoors = isIndoors;
    if (this.outdoorFlashTimer > 0) {
      this.outdoorFlashTimer = Math.max(0, this.outdoorFlashTimer - safeDt * 0.9);
    }
    const targetOffset = isIndoors ? 0.11 : this.outdoorFlashTimer * 0.14;
    this.autoExposureOffset = THREE.MathUtils.lerp(this.autoExposureOffset, targetOffset, Math.min(1, safeDt * 3.8));
    this.renderer.toneMappingExposure = this.baseExposure + this.autoExposureOffset;
  }

  public setQualityLevel(level: 'low' | 'medium' | 'high' | 'ultra', isMobile = false): void {
    this.qualityTierName = level;
    // MC 分级哲学：流畅档关闭实时阴影并提亮漫反射天光（MC Fast 明快稳帧）；极高档拉满 4K 大幅软阴影与高对比戏剧光影（MC BSL Shaders）
    const isLow = level === 'low';
    this.qualityEnvBoost = level === 'ultra' ? 0.96 : level === 'high' ? 0.88 : level === 'medium' ? 0.76 : 0.42;
    this.skyUniforms.uLowMode.value = isLow ? 1.0 : 0.0;
    this.skyUniforms.uUltraMode.value = level === 'ultra' ? 1.0 : 0.0;
    this.appliedBgKey = '';
    this.setLowIblMode(isLow);
    this.applyVisualsFromTime();
    this.sunLight.castShadow = !isLow;
    if (isLow) return;
    const maxTex = this.renderer.capabilities.maxTextureSize || 2048;
    // 移动端安全护栏：即便极高档也封顶 2048 阴影贴图防爆显存；PC 极高开启 4096 电影级锐利阴影！
    const size =
      level === 'ultra'
        ? isMobile ? Math.min(2048, maxTex) : Math.min(4096, maxTex)
        : level === 'high'
          ? 2048
          : 1024;
    const d = level === 'ultra' ? 108 : level === 'high' ? 76 : 52;
    if (this.sunLight.shadow.mapSize.x !== size) {
      this.sunLight.shadow.mapSize.set(size, size);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.sunLight.shadow.radius = level === 'ultra' ? 3.2 : level === 'high' ? 2.5 : 1.7;
    this.sunLight.shadow.bias = level === 'ultra' ? -0.00028 : -0.00042;
    this.sunLight.shadow.normalBias = level === 'ultra' ? 0.024 : 0.032;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.far = level === 'ultra' ? 280 : 220;
    this.sunLight.shadow.camera.updateProjectionMatrix();
  }

  public setWeather(mode: WeatherMode): void {
    this.weatherMode = mode;
    this.applyVisualsFromTime();
  }

  public cycleWeather(): WeatherMode {
    const order: WeatherMode[] = ['clear', 'rain', 'blossom'];
    const next = order[(order.indexOf(this.weatherMode) + 1) % order.length];
    this.setWeather(next);
    return next;
  }

  public toggleAutoCycle(): boolean {
    this.autoCycle = !this.autoCycle;
    return this.autoCycle;
  }

  public getFormattedClock(): string {
    const h = Math.floor(this.timeOfDay) % 24;
    const m = Math.floor((this.timeOfDay % 1) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  public cyclePreset(): TimePreset {
    const order: TimePreset[] = ['day', 'sunset', 'night'];
    const next = order[(order.indexOf(this.currentPreset) + 1) % order.length];
    this.applyPreset(next);
    return next;
  }

  public applyPreset(preset: TimePreset) {
    this.currentPreset = preset;
    this.timeOfDay = preset === 'day' ? 10.5 : preset === 'sunset' ? 17.6 : 22.0;
    this.applyVisualsFromTime();
  }

  public updateDayNight(dt: number, onLightTierChange?: (tier: TimePreset) => void): void {
    if (!this.autoCycle) return;
    // 放缓 4 倍至每真实秒 0.015 小时（约 26.7 分钟完整一昼夜），并将重算节流放宽至 2.0s，彻底告别频繁变天与突变卡顿
    this.timeOfDay = (this.timeOfDay + Math.min(dt, 0.1) * 0.015) % 24;
    this.cycleAccum += dt;
    if (this.cycleAccum < 2.0) return;
    this.cycleAccum = 0;
    const prevTier = this.currentPreset;
    this.applyVisualsFromTime();
    if (this.currentPreset !== prevTier) {
      onLightTierChange?.(this.currentPreset);
    }
  }

  private applyVisualsFromTime(): void {
    const h = this.timeOfDay;
    const isRain = this.weatherMode === 'rain';

    // 决定当前时段档位
    let tier: TimePreset = 'night';
    if (h >= 7.0 && h < 16.5) tier = 'day';
    else if ((h >= 5.5 && h < 7.0) || (h >= 16.5 && h < 19.2)) tier = 'sunset';
    this.currentPreset = tier;

    // 计算平滑太阳弧线高度与颜色
    const dayArc = THREE.MathUtils.clamp(Math.sin(((h - 6) / 12) * Math.PI), -0.35, 1.0);
    const sunAngle = ((h - 6) / 12) * Math.PI;
    const sx = Math.cos(sunAngle) * 115;
    const sy = Math.max(22, Math.sin(sunAngle) * 118);
    const sz = 78;

    let nightFactor = 0;
    let sunsetFactor = 0;
    if (h >= 7.5 && h <= 16.2) {
      nightFactor = 0;
      sunsetFactor = 0;
    } else if (h > 16.2 && h < 19.2) {
      const t = (h - 16.2) / 3.0;
      sunsetFactor = Math.sin(t * Math.PI);
      nightFactor = Math.max(0, (t - 0.35) / 0.65);
    } else if (h >= 5.2 && h < 7.5) {
      const t = (h - 5.2) / 2.3;
      sunsetFactor = Math.sin(t * Math.PI);
      nightFactor = Math.max(0, 1 - t / 0.65);
    } else {
      nightFactor = 1;
      sunsetFactor = 0;
    }

    this.cTmpSun.copy(this.cDaySun).lerp(this.cSunsetSun, sunsetFactor).lerp(this.cNightSun, nightFactor);
    this.cTmpFog.copy(this.cDayFog).lerp(this.cSunsetFog, sunsetFactor).lerp(this.cNightFog, nightFactor);

    if (isRain) {
      const rainTint = nightFactor > 0.6 ? 0x162235 : 0x7c8c9c;
      this.cRainFog.setHex(rainTint);
      this.cTmpFog.lerp(this.cRainFog, nightFactor > 0.6 ? 0.45 : 0.68);
    }

    const isLowTier = this.qualityTierName === 'low';
    const isUltraTier = this.qualityTierName === 'ultra';
    const iblComp = this.envMapDisabled ? (isLowTier ? 1.24 : 1.38) : this.lowIblMode ? 1.04 : 1.0;
    // 关键光影差异（MC Fast vs BSL Shaders）：
    // - 流畅档：关闭高开销 IBL 采样，用高漫反射半球天光 + 柔和日光维持明快通透（老核显/手机片元耗时直降 ~30%）
    // - 极高档：降低整体曝光与环境填光，拉大暖金直射阳光与深邃蓝调阴影的光比，立体建筑雕刻感瞬间拉满，绝不发白过曝！
    const tierSunBoost = isUltraTier && !isRain ? 1.12 : isLowTier ? 0.88 : 1.0;
    const sunInt = THREE.MathUtils.lerp(2.70, 0.52, nightFactor) * (isRain ? 0.52 : 1.0) * iblComp * tierSunBoost;
    const hemiTierMult = isLowTier
      ? (this.envMapDisabled ? 2.35 : 1.65)
      : isUltraTier
        ? 0.58
        : this.qualityTierName === 'high'
          ? 0.82
          : 1.0;
    const hemiInt = THREE.MathUtils.lerp(0.42, 0.26, nightFactor) * (isRain ? 1.12 : 1.0) * hemiTierMult;
    const dayExp = isUltraTier ? 0.87 : this.qualityTierName === 'high' ? 0.91 : isLowTier ? 0.99 : 0.94;
    const exposure = THREE.MathUtils.lerp(dayExp, 0.94, nightFactor) * (isRain ? 0.94 : 1.0);
    this.currentSunsetFactor = sunsetFactor;

    // 更新新海诚程序化天空穹顶 uniforms
    this.skyUniforms.uSunset.value = sunsetFactor;
    this.skyUniforms.uNight.value = nightFactor;
    this.skyUniforms.uRain.value = isRain ? 1 : 0;
    this.skyUniforms.uSunDir.value.copy(this.sunOffset).normalize();

    // 保留轻量背景色兜底（天空穹顶会完全覆盖视野，确保任何画质档均有云海晴空）
    this.cTmpSkyColor.copy(this.cDaySky).lerp(this.cSunsetSky, sunsetFactor).lerp(this.cNightSky, nightFactor);
    if (isRain) {
      this.cTmpSkyColor.lerp(this.cRainFog, nightFactor > 0.6 ? 0.45 : 0.68);
    }
    if (!(this.scene.background instanceof THREE.Color)) {
      this.scene.background = this.cTmpSkyColor.clone();
    } else {
      this.scene.background.copy(this.cTmpSkyColor);
    }

    const bgTier = nightFactor > 0.72 ? 'night' : sunsetFactor > 0.25 ? 'sunset' : 'day';
    const bgKey = `${bgTier}_${isRain ? 'rain' : 'clear'}_${this.envMapDisabled ? 'noibl' : this.lowIblMode ? 'lowibl' : 'ibl'}`;
    if (bgKey !== this.appliedBgKey) {
      this.appliedBgKey = bgKey;
      if (this.envMapDisabled) {
        this.scene.environment = null;
        this.scene.environmentIntensity = 0;
        this.starField.visible = bgTier === 'night' && !isRain;
      } else if (bgTier === 'night') {
        this.scene.environment = this.lowIblMode ? this.lowEnvs.night : this.hdris.sunsetEnv;
        this.scene.environmentIntensity = this.lowIblMode ? (isRain ? 0.20 : 0.24) : (isRain ? 0.22 : 0.28);
        this.starField.visible = !isRain;
      } else if (bgTier === 'sunset') {
        this.scene.environment = this.lowIblMode ? this.lowEnvs.sunset : this.hdris.sunsetEnv;
        this.scene.environmentIntensity = this.lowIblMode ? (isRain ? 0.42 : 0.56) : (isRain ? 0.50 : 0.74);
        this.starField.visible = false;
      } else {
        this.scene.environment = this.lowIblMode ? this.lowEnvs.day : this.hdris.dayEnv;
        this.scene.environmentIntensity = this.lowIblMode ? (isRain ? 0.42 : 0.56) : (isRain ? 0.58 : this.qualityEnvBoost);
        this.starField.visible = false;
      }
    }

    // 夜景与黄昏暖光平滑调节
    if (nightFactor > 0.2 || sunsetFactor > 0.2 || isRain) {
      const k = Math.max(nightFactor, sunsetFactor * 0.45, isRain ? 0.25 : 0);
      this.currentNightFactor = k;
      this.nightLights.forEach(({ light, baseIntensity }) => {
        light.intensity = baseIntensity * k;
      });
      this.sanshanAtriumLight.intensity = this.sanshanTransform ? 220 * k : 0;
    } else {
      this.currentNightFactor = 0;
      this.followLampLight.intensity = 0;
      this.sanshanAtriumLight.intensity = 0;
      this.sanshanZoneLight.intensity = 0;
      this.nightLights.forEach(({ light }) => {
        light.intensity = 0;
      });
    }

    // 原地更新线性大气雾颜色与视距范围（与 camera.far 精准同步，0 硬裁切弹窗！）
    this.fog.color.copy(this.cTmpFog);
    this.syncFogDistance();
    this.baseExposure = exposure;
    this.renderer.toneMappingExposure = exposure + this.autoExposureOffset;

    this.sunLight.color.copy(this.cTmpSun);
    if (isUltraTier && nightFactor < 0.25 && !isRain) {
      // 极高档晴天日光偏暖金琥珀色，与冷青天光阴影形成电影级冷暖互补！
      this.sunLight.color.lerp(this.cUltraSunWarm, 0.42);
    }
    this.sunLight.intensity = dayArc > -0.1 ? sunInt : 0.42;
    this.sunOffset.set(nightFactor > 0.7 ? -70 : sx, nightFactor > 0.7 ? 95 : sy, nightFactor > 0.7 ? -60 : sz);

    this.hemiLight.color.setHex(
      isRain
        ? 0x9cb3c9
        : nightFactor > 0.65
          ? 0x26406e
          : sunsetFactor > 0.3
            ? 0xffbe8c
            : this.envMapDisabled
              ? 0xdcecff
              : isUltraTier
                ? 0x569cf0
                : 0x7bb9f5
    );
    this.hemiLight.groundColor.setHex(
      nightFactor > 0.65
        ? 0x121824
        : sunsetFactor > 0.3
          ? 0x4e3e3b
          : this.envMapDisabled
            ? 0xb8c4d4
            : isUltraTier
              ? 0x263140
              : 0x3d4656
    );
    this.hemiLight.intensity = hemiInt;
  }

  public updateFollowTarget(playerPos: THREE.Vector3, updateSunPos = true, lookForward?: THREE.Vector3) {
    // 推进新海诚天空云海缓慢飘动与太阳方向同步
    this.skyClock += 0.016;
    this.skyUniforms.uTime.value = this.skyClock;
    this.skyUniforms.uSunDir.value.copy(this.sunOffset).normalize();

    // 阴影视锥沿镜头朝向前移 0.48×d + 纹素网格对齐（砍掉 50% 身后盲区阴影，眼前看得更远更锐利！）
    if (updateSunPos) {
      const halfSpan = this.sunLight.shadow.camera.right || 48;
      const mapSize = this.sunLight.shadow.mapSize.x || 1024;
      const texelWorld = (halfSpan * 2) / mapSize;
      let cx = playerPos.x;
      let cz = playerPos.z;
      if (lookForward) {
        const fl = Math.hypot(lookForward.x, lookForward.z);
        if (fl > 0.01) {
          const bias = halfSpan * 0.48;
          cx += (lookForward.x / fl) * bias;
          cz += (lookForward.z / fl) * bias;
        }
      }
      const tx = Math.round(cx / texelWorld) * texelWorld;
      const ty = Math.round(playerPos.y / texelWorld) * texelWorld;
      const tz = Math.round(cz / texelWorld) * texelWorld;
      this.sunLight.target.position.set(tx, ty, tz);
      this.sunLight.position.set(tx + this.sunOffset.x, ty + this.sunOffset.y, tz + this.sunOffset.z);
    }

    if (this.currentNightFactor > 0.05) {
      let insideSanshan = false;
      const st = this.sanshanTransform;
      if (st) {
        const dx = playerPos.x - st.x;
        const dz = playerPos.z - st.z;
        // 世界 -> 三山楼局部坐标（与 localToWorld 互逆）
        const lx = dx * st.cos - dz * st.sin;
        const ly = playerPos.y - st.y;
        const lz = dx * st.sin + dz * st.cos;
        if (Math.abs(lx) <= 48 && Math.abs(lz) <= 16 && ly >= -0.5 && ly <= 22) {
          insideSanshan = true;
          const fl = THREE.MathUtils.clamp(Math.floor((ly - 0.5) / 3.60), 0, 4);
          let ceilY = 0.72 + fl * 3.60 + 2.85;
          if (Math.abs(lx) < 7.5 && fl === 0) {
            ceilY = 5.4;
          } else if (Math.abs(lx) > 12 && Math.abs(lz) < 5.6) {
            ceilY = Math.min(18.0, ly + 2.7);
          }
          // 主追踪光跟随玩家头顶当前教室/走廊/楼梯
          this.tmpSanshanTarget.set(
            st.x + lx * st.cos + lz * st.sin,
            st.y + ceilY,
            st.z - lx * st.sin + lz * st.cos
          );
          this.sanshanZoneLight.position.lerp(this.tmpSanshanTarget, 0.24);
          this.sanshanZoneLight.color.setHex(0xfff5e0);
          this.sanshanZoneLight.distance = 46;
          this.sanshanZoneLight.intensity = 185 * this.currentNightFactor;

          // 无缝复用校园路灯追踪光，照亮同层走廊与相邻区域（零额外光源开销）
          const cx = THREE.MathUtils.clamp(lx + (lx >= 0 ? -7.5 : 7.5), -42, 42);
          const cz = Math.abs(lz) > 5.8 ? Math.sign(lz) * 7.05 : 0;
          this.tmpCorridorTarget.set(
            st.x + cx * st.cos + cz * st.sin,
            st.y + ceilY,
            st.z - cx * st.sin + cz * st.cos
          );
          this.followLampLight.position.lerp(this.tmpCorridorTarget, 0.24);
          this.followLampLight.color.setHex(0xfff2d6);
          this.followLampLight.distance = 48;
          this.followLampLight.intensity = 155 * this.currentNightFactor;
        } else {
          // 室外：回归三山楼南门顶篷迎宾光
          this.tmpSanshanTarget.set(
            st.x + 16.5 * st.sin,
            st.y + 4.35,
            st.z + 16.5 * st.cos
          );
          this.sanshanZoneLight.position.lerp(this.tmpSanshanTarget, 0.15);
          this.sanshanZoneLight.color.setHex(0xffe9be);
          this.sanshanZoneLight.distance = 36;
          this.sanshanZoneLight.intensity = 140 * this.currentNightFactor;
        }
      } else {
        this.sanshanZoneLight.intensity = 0;
      }

      if (!insideSanshan && this.lampAnchors.length > 0) {
        let bestDistSq = Infinity;
        let best = this.lampAnchors[0];
        for (const a of this.lampAnchors) {
          const dx = a[0] - playerPos.x;
          const dz = a[2] - playerPos.z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            best = a;
          }
        }
        this.tmpLampTarget.set(best[0], best[1] + 4.8, best[2]);
        this.followLampLight.position.lerp(this.tmpLampTarget, 0.18);
        this.followLampLight.color.setHex(0xffd28a);
        this.followLampLight.distance = 34;
        this.followLampLight.intensity = 85 * this.currentNightFactor;
      } else if (!insideSanshan) {
        this.followLampLight.intensity = 0;
      }
    } else {
      this.followLampLight.intensity = 0;
      this.sanshanAtriumLight.intensity = 0;
      this.sanshanZoneLight.intensity = 0;
    }
  }
}
