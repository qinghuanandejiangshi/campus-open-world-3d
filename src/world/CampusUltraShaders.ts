import * as THREE from 'three';

/**
 * 100% GPU 全屏电影级光影后处理着色器（Minecraft BSL/Complementary 光影包 × 新海诚青春电影风）：
 * - 严格杜绝过曝泛白！采用电影级暗部微压 + 暖阳/冷影分离 + CAS 纹理锐化与微缝隙对比（伪 Micro-AO）+ 仅限天空缝隙的克制丁达尔光线
 * - 仅在「高清」(轻锐化/微调色) 与「极高」(全满血 GPU 电影光影) 启用；「流畅」与「标准」完全绕过零开销！
 */
export const CampusUltraCinemaShader = {
  name: 'CampusUltraCinemaShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uSunScreenPos: { value: new THREE.Vector2(0.5, 0.75) },
    uSunColor: { value: new THREE.Color(0xffe0a8) },
    uGodRayStrength: { value: 0.0 },
    uSharpenStrength: { value: 0.0 },
    uGradeStrength: { value: 0.0 },
    uVignetteStrength: { value: 0.0 },
    uSunsetFactor: { value: 0.0 },
    uNightFactor: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform vec2 uSunScreenPos;
    uniform vec3 uSunColor;
    uniform float uGodRayStrength;
    uniform float uSharpenStrength;
    uniform float uGradeStrength;
    uniform float uVignetteStrength;
    uniform float uSunsetFactor;
    uniform float uNightFactor;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    void main() {
      vec4 baseSample = texture2D(tDiffuse, vUv);
      vec3 col = max(baseSample.rgb, vec3(0.0));

      // 1) GPU 对比度自适应微锐化 + 微缝隙压深 (CAS + Micro-Cavity Contrast)：
      //    让砖石拼缝、石阶边缘、沥青颗粒、树叶脉络与湖面水波呈现刀锋级写实质感，杜绝白边振铃！
      if (uSharpenStrength > 0.005) {
        vec2 texel = 1.0 / max(uResolution, vec2(1.0));
        vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
        vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
        vec3 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
        vec3 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
        vec3 avgN = (n + s + e + w) * 0.25;
        vec3 detail = col - avgN;
        float detMag = luma(abs(detail));
        float edgeGuard = 1.0 / (1.0 + detMag * 6.5);
        // 缝隙暗部（detail < 0）给予 1.28x 增强形成真实 Micro-AO 雕塑感，高光正边缘克制在 0.82x 防过曝发白！
        vec3 posDet = max(detail, vec3(0.0)) * 0.82;
        vec3 negDet = min(detail, vec3(0.0)) * 1.28;
        col = max(vec3(0.0), col + (posDet + negDet) * uSharpenStrength * edgeGuard);
      }

      // 2) 严格限域的天空太阳体积丁达尔光束（仅从高能天空缝隙 >1.20 散发，绝不把白色建筑与台阶冲灰发白！）
      if (uGodRayStrength > 0.005) {
        vec2 toSun = uSunScreenPos - vUv;
        float distToSun = length(toSun);
        float skyBand = smoothstep(0.22, 0.70, vUv.y);
        float radialMask = smoothstep(0.92, 0.04, distToSun) * skyBand;
        if (radialMask > 0.004) {
          vec2 stepUv = toSun * (0.36 / 8.0);
          vec2 sampleUv = vUv;
          float decay = 1.0;
          vec3 shaftAccum = vec3(0.0);
          for (int i = 0; i < 8; i++) {
            sampleUv += stepUv;
            vec2 clampedUv = clamp(sampleUv, vec2(0.002), vec2(0.998));
            vec3 sc = texture2D(tDiffuse, clampedUv).rgb;
            // 仅捕获真正的高能天空/太阳缝隙 (>1.18)，建筑白墙与地面完全屏蔽
            float bright = smoothstep(1.15, 2.25, luma(sc));
            shaftAccum += sc * bright * decay;
            decay *= 0.86;
          }
          col += (shaftAccum / 8.0) * uSunColor * uGodRayStrength * radialMask * 0.55;
        }
      }

      // 3) Minecraft BSL × 新海诚电影色彩分级（深邃蓝影 + 暖金日照 + 饱满自然翠绿 + 胶片微压暗防止发白！）
      if (uGradeStrength > 0.005) {
        // 轻微电影胶片伽马对比（压实暗部与中灰，彻底告别“极高只是变亮发白”的廉价感！）
        vec3 deepCol = pow(max(col, vec3(0.0001)), vec3(1.0 + 0.08 * uGradeStrength));
        float lum = luma(deepCol);

        // 暗部注入澄澈天蓝冷调，受光面注入温柔暖金日光（高光严控不拉爆亮度！）
        vec3 shadowTint = mix(vec3(0.88, 0.95, 1.12), vec3(0.92, 0.88, 1.10), uSunsetFactor);
        shadowTint = mix(shadowTint, vec3(0.84, 0.93, 1.14), uNightFactor);
        vec3 highlightTint = mix(vec3(1.05, 0.99, 0.90), vec3(1.10, 0.94, 0.82), uSunsetFactor);
        highlightTint = mix(highlightTint, vec3(1.03, 0.99, 0.93), uNightFactor);

        float hlMask = smoothstep(0.12, 0.72, lum);
        vec3 graded = deepCol * mix(shadowTint, highlightTint, hlMask);

        // 自然饱和度提振（Vibrance：优先提亮蓝天、翡翠湖水、绿树与红砖层次，保护高饱和色不溢出）
        float gLum = luma(graded);
        float maxC = max(graded.r, max(graded.g, graded.b));
        float minC = min(graded.r, min(graded.g, graded.b));
        float sat = (maxC - minC) / max(maxC, 0.001);
        float vibBoost = (1.0 - sat) * 0.34 * uGradeStrength;
        graded = max(vec3(0.0), mix(vec3(gLum), graded, 1.0 + vibBoost));

        // 柔和高光压缩（Soft Shoulder），保证阳光直射的白色花岗岩与台阶依然保留清晰石材纹理而不死白！
        graded = graded / (1.0 + max(vec3(0.0), graded - vec3(1.05)) * 0.28);

        col = mix(col, graded, uGradeStrength);
      }

      // 4) 影院镜头微暗角（自然聚焦视觉中心）
      if (uVignetteStrength > 0.005) {
        vec2 centered = (vUv - 0.5) * vec2(1.12, 1.0);
        float vig = smoothstep(0.46, 1.06, length(centered));
        col *= 1.0 - vig * uVignetteStrength;
      }

      gl_FragColor = vec4(col, baseSample.a);
    }
  `,
};
