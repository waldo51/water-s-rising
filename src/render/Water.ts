import * as THREE from 'three';
import type { RippleKind } from '../game/Events.ts';
import type { SanctumSharedUniforms } from './Assets.ts';

export const MAX_RIPPLES = 16;

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaterLevel;
  uniform vec4 uRipples[${MAX_RIPPLES}];

  varying vec3 vWorldPos;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    float yOffset = uWaterLevel;

    // Gentle ambient cavern swell.
    yOffset += sin(worldPos.x * 0.85 + uTime * 1.15) * 0.015;
    yOffset += cos(worldPos.z * 0.95 - uTime * 0.95) * 0.015;

    // Expanding physical displacement from active ripple ring buffer.
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      vec4 rip = uRipples[i];
      float strength = rip.w;
      if (strength > 0.001) {
        float age = uTime - rip.z;
        if (age > 0.0 && age < 2.6) {
          float dist = length(worldPos.xz - rip.xy);
          float front = age * 3.6;
          float envelope = exp(-abs(dist - front) * 2.2) * exp(-age * 1.25) * strength;
          yOffset += sin((dist - front) * 7.5) * envelope * 0.055;
        }
      }
    }

    worldPos.y = yOffset;
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uLanternPos;
  uniform vec3 uLanternColor;
  uniform float uLanternRadius;
  uniform float uLanternIntensity;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform vec4 uRipples[${MAX_RIPPLES}];
  uniform float uRippleKinds[${MAX_RIPPLES}];

  varying vec3 vWorldPos;

  void main() {
    // Base gentle wave normal.
    vec2 grad = vec2(
      cos(vWorldPos.x * 1.3 + uTime * 1.4) * 0.04 + sin(vWorldPos.z * 2.1 - uTime * 1.9) * 0.025,
      -sin(vWorldPos.z * 1.4 - uTime * 1.2) * 0.04 + cos(vWorldPos.x * 2.0 + uTime * 1.7) * 0.025
    );

    vec3 rippleAccent = vec3(0.0);

    // Analytic concentric normal perturbation from the 16-slot ripple ring buffer.
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      vec4 rip = uRipples[i];
      float strength = rip.w;
      if (strength > 0.001) {
        float age = uTime - rip.z;
        if (age > 0.0 && age < 2.6) {
          vec2 delta = vWorldPos.xz - rip.xy;
          float dist = length(delta);
          float front = age * 3.6;
          float diff = dist - front;
          float band = exp(-diff * diff * 4.8) * exp(-age * 1.18) * strength;

          if (band > 0.004) {
            vec2 dir = delta / max(dist, 0.001);
            float waveDeriv = cos(diff * 9.5) * band * 0.65;
            grad += dir * waveDeriv;

            float crest = smoothstep(0.2, 0.95, sin(diff * 9.5) * 0.5 + 0.5) * band;
            float kind = uRippleKinds[i];
            if (kind > 1.5) {
              // Ominous crimson-violet enemy telegraph/lunge ring.
              rippleAccent += vec3(0.95, 0.22, 0.36) * crest * 0.85;
            } else if (kind > 0.5) {
              // Warm golden-teal lantern/dash/shrine ring.
              rippleAccent += mix(uLanternColor, vec3(0.32, 0.92, 0.85), 0.35) * crest * 0.68;
            } else {
              // Subtle cool moonlit footstep/rain glint.
              rippleAccent += vec3(0.45, 0.68, 0.90) * crest * 0.36;
            }
          }
        }
      }
    }

    vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Lantern reflection & warm specular glints across ripples.
    vec3 toLantern = uLanternPos - vWorldPos;
    float dist = length(toLantern);
    vec3 L = toLantern / max(dist, 0.0001);
    float atten = clamp(1.0 - dist / max(uLanternRadius * 1.45, 0.5), 0.0, 1.0);
    atten = pow(atten, 1.55);

    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 36.0) * atten * uLanternIntensity * 2.8;
    float broadGlow = pow(max(dot(N, H), 0.0), 7.0) * atten * uLanternIntensity * 0.72;

    // Moonlight sky Fresnel reflection.
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);
    vec3 deepWater = vec3(0.04, 0.09, 0.165);
    vec3 skyReflect = vec3(0.18, 0.32, 0.50);

    // Organic dual-warped dark caustics (no grid-like polka dots).
    vec2 w1 = vWorldPos.xz * 1.45 + vec2(uTime * 0.45, -uTime * 0.38);
    vec2 w2 = vec2(vWorldPos.x * 1.9 - vWorldPos.z * 1.1, vWorldPos.x * 0.9 + vWorldPos.z * 1.8) + vec2(-uTime * 0.52, uTime * 0.41);
    float c1 = sin(w1.x + sin(w1.y * 1.3));
    float c2 = cos(w2.y + cos(w2.x * 1.2));
    float caustic = pow(clamp(1.0 - abs(c1 + c2) * 0.65, 0.0, 1.0), 3.0) * (0.08 + atten * 0.28);

    vec3 color = mix(deepWater, skyReflect, fresnel * 0.76);
    color += vec3(0.18, 0.42, 0.60) * caustic;
    color += uLanternColor * (broadGlow + spec + caustic * atten * 0.85);
    color += rippleAccent * 1.25;

    // Distance fog matching sanctum stonework.
    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = clamp(smoothstep(uFogNear, uFogFar, camDist) * 0.82, 0.0, 0.90);
    color = mix(color, uFogColor, fogFactor);

    gl_FragColor = vec4(color, 0.86);
  }
`;

export class InteractiveWater {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly ripples: THREE.Vector4[];
  private readonly rippleKinds: Float32Array;
  private cursor = 0;

  constructor(shared: SanctumSharedUniforms, size = 34) {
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
        uLanternPos: shared.uLanternPos,
        uLanternColor: shared.uLanternColor,
        uLanternRadius: shared.uLanternRadius,
        uLanternIntensity: shared.uLanternIntensity,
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
    slot.set(x, z, timeSec, Math.max(0.05, Math.min(1.2, strength)));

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
