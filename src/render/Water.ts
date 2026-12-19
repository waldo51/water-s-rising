import * as THREE from 'three';
import type { RippleKind } from '../game/Events.ts';
import type { SanctumSharedUniforms } from './Assets.ts';

export const MAX_RIPPLES = 16;

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaterLevel;
  uniform vec4 uRipples[${MAX_RIPPLES}];

  varying vec3 vWorldPos;
  varying float vWaveCrest;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    float swellA = sin(worldPos.x * 0.72 + uTime * 1.35) * 0.032;
    float swellB = cos(worldPos.z * 0.84 - uTime * 1.15) * 0.030;
    float swellC = sin((worldPos.x + worldPos.z) * 1.15 + uTime * 1.8) * 0.016;
    float waveH = swellA + swellB + swellC;
    float yOffset = uWaterLevel + waveH;

    // Expanding physical wave displacement from active ripple ring buffer.
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      vec4 rip = uRipples[i];
      float strength = rip.w;
      if (strength > 0.001) {
        float age = uTime - rip.z;
        if (age > 0.0 && age < 2.2) {
          float dist = length(worldPos.xz - rip.xy);
          float front = age * 3.8;
          float envelope = exp(-abs(dist - front) * 3.0) * exp(-age * 1.45) * strength;
          yOffset += sin((dist - front) * 8.5) * envelope * 0.06;
        }
      }
    }

    worldPos.y = yOffset;
    vWorldPos = worldPos.xyz;
    vWaveCrest = clamp((waveH + 0.06) / 0.13, 0.0, 1.0);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaterPressure;
  uniform vec3 uLanternPos;
  uniform vec3 uLanternColor;
  uniform float uLanternRadius;
  uniform float uLanternIntensity;
  uniform vec3 uSunColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform vec4 uRipples[${MAX_RIPPLES}];
  uniform float uRippleKinds[${MAX_RIPPLES}];

  varying vec3 vWorldPos;
  varying float vWaveCrest;

  void main() {
    // Stylized multi-layered ocean wave normal (Sea of Thieves painterly ocean feel).
    vec2 grad = vec2(
      cos(vWorldPos.x * 1.15 + uTime * 1.55) * 0.065 + sin(vWorldPos.z * 2.0 - uTime * 1.9) * 0.035,
      -sin(vWorldPos.z * 1.25 - uTime * 1.35) * 0.065 + cos(vWorldPos.x * 1.9 + uTime * 1.7) * 0.035
    );

    vec3 rippleAccent = vec3(0.0);
    float rippleFoam = 0.0;

    // Analytic concentric ripple rings — tight, crisp bands so telegraphs read cleanly without muddying water!
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      vec4 rip = uRipples[i];
      float strength = rip.w;
      if (strength > 0.001) {
        float age = uTime - rip.z;
        if (age > 0.0 && age < 2.2) {
          vec2 delta = vWorldPos.xz - rip.xy;
          float dist = length(delta);
          float front = age * 3.8;
          float diff = dist - front;
          // Crisp ring band (tighter than before so rings stay distinct and legible)
          float band = exp(-diff * diff * 11.5) * exp(-age * 1.45) * strength;

          if (band > 0.006) {
            vec2 dir = delta / max(dist, 0.001);
            float waveDeriv = cos(diff * 11.0) * band * 0.55;
            grad += dir * waveDeriv;

            float crest = smoothstep(0.32, 0.96, sin(diff * 11.0) * 0.5 + 0.5) * band;
            float kind = uRippleKinds[i];
            if (kind > 1.5) {
              // Clean coral-crimson warning ring (high contrast against turquoise ocean)
              rippleAccent += vec3(1.0, 0.28, 0.22) * crest * 0.85;
            } else if (kind > 0.5) {
              // Sparkling golden-white seafoam dash/pulse/shrine ring
              rippleAccent += mix(vec3(0.92, 1.0, 0.96), uLanternColor, 0.45) * crest * 0.78;
              rippleFoam += crest * 0.55;
            } else {
              // Bright white-aqua splash ring for footsteps & raindrops
              rippleAccent += vec3(0.76, 0.98, 0.96) * crest * 0.55;
              rippleFoam += crest * 0.35;
            }
          }
        }
      }
    }

    vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Rich Sea of Thieves Caribbean turquoise-cerulean water palette!
    vec3 deepTeal = mix(vec3(0.05, 0.34, 0.48), vec3(0.04, 0.24, 0.38), uWaterPressure * 0.65);
    vec3 brightAqua = mix(vec3(0.11, 0.66, 0.68), vec3(0.08, 0.48, 0.56), uWaterPressure * 0.55);
    vec3 skyReflect = vec3(0.45, 0.84, 0.92);

    // Subsurface turquoise glow on wave crests (classic Sea of Thieves signature look!)
    vec3 baseWater = mix(deepTeal, brightAqua, smoothstep(0.18, 0.85, vWaveCrest));
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);
    vec3 color = mix(baseWater, skyReflect, fresnel * 0.48);

    // Crisp sunlit tropical caustics rippling across the turquoise basin.
    vec2 w1 = vWorldPos.xz * 1.35 + vec2(uTime * 0.55, -uTime * 0.42);
    vec2 w2 = vec2(vWorldPos.x * 1.75 - vWorldPos.z * 1.15, vWorldPos.x * 0.95 + vWorldPos.z * 1.65)
      + vec2(-uTime * 0.62, uTime * 0.48);
    float c1 = sin(w1.x + sin(w1.y * 1.25));
    float c2 = cos(w2.y + cos(w2.x * 1.15));
    float caustic = pow(clamp(1.0 - abs(c1 + c2) * 0.62, 0.0, 1.0), 3.2);
    color += vec3(0.42, 0.94, 0.88) * caustic * 0.34;

    // Sparkling directional sunlight glint across wave facets.
    vec3 sunDir = normalize(vec3(-0.42, 0.82, 0.38));
    vec3 sunH = normalize(sunDir + V);
    float sunSpec = pow(max(dot(N, sunH), 0.0), 64.0) * (1.0 - uWaterPressure * 0.35);
    float sunFoamSparkle = smoothstep(0.58, 0.92, vWaveCrest) * smoothstep(0.35, 0.85, caustic) * 0.22;
    color += uSunColor * sunSpec * 0.85 + vec3(0.88, 0.99, 0.98) * sunFoamSparkle;

    // Warm golden brass lantern shimmer reflecting on the waves.
    vec3 toLantern = uLanternPos - vWorldPos;
    float dist = length(toLantern);
    vec3 L = toLantern / max(dist, 0.0001);
    float atten = clamp(1.0 - dist / max(uLanternRadius * 1.4, 0.5), 0.0, 1.0);
    atten = pow(atten, 1.55);
    vec3 lanternH = normalize(L + V);
    float lanternSpec = pow(max(dot(N, lanternH), 0.0), 32.0) * atten * uLanternIntensity * 1.9;
    float lanternGlow = pow(max(dot(N, lanternH), 0.0), 6.0) * atten * uLanternIntensity * 0.42;
    color += uLanternColor * (lanternGlow + lanternSpec);

    // Composite crisp ripple highlights & seafoam.
    color += rippleAccent;
    color = mix(color, vec3(0.95, 1.0, 0.98), clamp(rippleFoam * 0.45, 0.0, 0.65));

    // Bright sea-mist horizon fog.
    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = clamp(smoothstep(uFogNear, uFogFar, camDist) * 0.68, 0.0, 0.78);
    color = mix(color, uFogColor, fogFactor);

    gl_FragColor = vec4(color, 0.82);
  }
`;

export class InteractiveWater {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly ripples: THREE.Vector4[];
  private readonly rippleKinds: Float32Array;
  private cursor = 0;

  constructor(shared: SanctumSharedUniforms, size = 38) {
    this.ripples = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0));
    this.rippleKinds = new Float32Array(MAX_RIPPLES);

    this.geometry = new THREE.PlaneGeometry(size, size, 72, 72);
    this.geometry.rotateX(-Math.PI / 2);

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: shared.uTime,
        uWaterLevel: shared.uWaterLevel,
        uWaterPressure: shared.uWaterPressure,
        uLanternPos: shared.uLanternPos,
        uLanternColor: shared.uLanternColor,
        uLanternRadius: shared.uLanternRadius,
        uLanternIntensity: shared.uLanternIntensity,
        uSunColor: shared.uSunColor,
        uFogColor: shared.uFogColor,
        uFogNear: shared.uFogNear,
        uFogFar: shared.uFogFar,
        uRipples: { value: this.ripples },
        uRippleKinds: { value: this.rippleKinds },
      },
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.renderOrder = 2;
  }

  pushRipple(x: number, z: number, timeSec: number, strength: number, kind: RippleKind): void {
    const slot = this.ripples[this.cursor]!;
    slot.set(x, z, timeSec, Math.max(0.05, Math.min(1.15, strength)));

    let kindCode = 0.0;
    if (kind === 'enemy_telegraph' || kind === 'enemy_lunge') {
      kindCode = 2.0;
    } else if (kind === 'dash' || kind === 'pulse' || kind === 'shrine' || kind === 'touch') {
      kindCode = 1.0;
    }
    this.rippleKinds[this.cursor] = kindCode;

    this.cursor = (this.cursor + 1) % MAX_RIPPLES;
  }

  clearRipples(): void {
    for (let i = 0; i < MAX_RIPPLES; i++) {
      this.ripples[i]!.set(0, 0, -100, 0);
      this.rippleKinds[i] = 0;
    }
    this.cursor = 0;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
