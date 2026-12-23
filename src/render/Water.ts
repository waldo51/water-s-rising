import * as THREE from 'three';
import type { RippleKind } from '../game/Events.ts';
import type { RoomLayout } from '../game/State.ts';
import type { SanctumSharedUniforms } from './Assets.ts';

export const MAX_RIPPLES = 16;
const MAX_STEPS = 8;
const MAX_PILLARS = 8;

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaterLevel;
  uniform vec4 uRipples[${MAX_RIPPLES}];

  varying vec3 vWorldPos;
  varying float vWaveCrest;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);

    // Gerstner-inspired multi-directional coastal swell.
    float swellA = sin(worldPos.x * 0.76 + uTime * 1.45) * 0.036;
    float swellB = cos(worldPos.z * 0.88 - uTime * 1.25) * 0.032;
    float swellC = sin((worldPos.x * 0.8 + worldPos.z * 0.6) * 1.45 + uTime * 2.1) * 0.018;
    float waveH = swellA + swellB + swellC;
    float yOffset = uWaterLevel + waveH;

    // Expanding physical displacement from active ripple ring buffer.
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
    vWaveCrest = clamp((waveH + 0.07) / 0.15, 0.0, 1.0);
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
  uniform vec2 uRoomHalfSize;
  uniform int uStepCount;
  uniform vec4 uStepBoxes[${MAX_STEPS}];
  uniform int uPillarCount;
  uniform vec3 uPillarCircles[${MAX_PILLARS}];
  uniform vec4 uRipples[${MAX_RIPPLES}];
  uniform float uRippleKinds[${MAX_RIPPLES}];

  varying vec3 vWorldPos;
  varying float vWaveCrest;

  float sdBox2D(vec2 p, vec2 bMin, vec2 bMax) {
    vec2 center = (bMin + bMax) * 0.5;
    vec2 halfExt = (bMax - bMin) * 0.5;
    vec2 d = abs(p - center) - halfExt;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float smoothNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec2 wp = vWorldPos.xz;

    // Compute exact analytical distance to nearest stone terrace, pillar, or perimeter wall
    // for true Sea-of-Thieves depth-based shallow turquoise absorption & animated shoreline foam!
    float shoreDist = min(uRoomHalfSize.x - abs(wp.x), uRoomHalfSize.y - abs(wp.y));
    shoreDist = max(shoreDist, 0.0);

    for (int i = 0; i < ${MAX_STEPS}; i++) {
      if (i >= uStepCount) break;
      vec4 box = uStepBoxes[i];
      float d = sdBox2D(wp, box.xz, box.yw);
      shoreDist = min(shoreDist, max(d, 0.0));
    }

    for (int i = 0; i < ${MAX_PILLARS}; i++) {
      if (i >= uPillarCount) break;
      vec3 pil = uPillarCircles[i];
      float d = length(wp - pil.xy) - pil.z;
      shoreDist = min(shoreDist, max(d, 0.0));
    }

    // Multi-octave organic wave normal perturbation.
    float nA = smoothNoise(wp * 1.45 + vec2(uTime * 0.55, -uTime * 0.42));
    float nB = smoothNoise(wp * 2.85 + vec2(-uTime * 0.72, uTime * 0.64));
    float nC = smoothNoise(wp * 5.2 + vec2(uTime * 0.9, uTime * 0.8));

    vec2 grad = vec2(
      cos(wp.x * 1.25 + uTime * 1.55) * 0.075 + (nA - 0.5) * 0.16 + (nB - 0.5) * 0.11,
      -sin(wp.y * 1.35 - uTime * 1.35) * 0.075 + (nB - 0.5) * 0.16 + (nC - 0.5) * 0.10
    );

    vec3 rippleAccent = vec3(0.0);
    float rippleFoam = 0.0;

    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      vec4 rip = uRipples[i];
      float strength = rip.w;
      if (strength > 0.001) {
        float age = uTime - rip.z;
        if (age > 0.0 && age < 2.2) {
          vec2 delta = wp - rip.xy;
          float dist = length(delta);
          float front = age * 3.8;
          float diff = dist - front;
          float band = exp(-diff * diff * 12.0) * exp(-age * 1.45) * strength;

          if (band > 0.006) {
            vec2 dir = delta / max(dist, 0.001);
            grad += dir * cos(diff * 11.0) * band * 0.58;

            float crest = smoothstep(0.32, 0.96, sin(diff * 11.0) * 0.5 + 0.5) * band;
            float kind = uRippleKinds[i];
            if (kind > 1.5) {
              rippleAccent += vec3(1.4, 0.3, 0.24) * crest * 0.9;
            } else if (kind > 0.5) {
              rippleAccent += mix(vec3(1.15, 1.25, 1.2), uLanternColor * 1.3, 0.45) * crest * 0.82;
              rippleFoam += crest * 0.6;
            } else {
              rippleAccent += vec3(0.86, 1.05, 1.05) * crest * 0.58;
              rippleFoam += crest * 0.35;
            }
          }
        }
      }
    }

    vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
    vec3 V = normalize(cameraPosition - vWorldPos);

    // True depth-aware Sea-of-Thieves color gradient:
    // Rich sapphire-emerald deep water -> jewel Caribbean turquoise -> clear sunlit aquamarine shallows!
    float shallowFactor = 1.0 - smoothstep(0.04, 1.15, shoreDist);
    vec3 deepSapphire = mix(vec3(0.015, 0.20, 0.38), vec3(0.01, 0.14, 0.28), uWaterPressure * 0.65);
    vec3 midTurquoise = mix(vec3(0.04, 0.44, 0.56), vec3(0.03, 0.32, 0.44), uWaterPressure * 0.55);
    vec3 shallowAqua = vec3(0.14, 0.68, 0.68);

    vec3 bodyColor = mix(deepSapphire, midTurquoise, smoothstep(0.15, 0.85, vWaveCrest));
    bodyColor = mix(bodyColor, shallowAqua, shallowFactor * 0.72);

    // Tropical sky Fresnel reflection (kept rich and jewel-toned, never milky white).
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
    vec3 skyReflect = mix(vec3(0.22, 0.62, 0.78), vec3(0.14, 0.40, 0.54), uWaterPressure * 0.6);
    vec3 color = mix(bodyColor, skyReflect, fresnel * 0.44);

    // Layered shimmering sunlight caustics (brighter in shallow clear turquoise water).
    vec2 w1 = wp * 1.45 + vec2(uTime * 0.52, -uTime * 0.4);
    vec2 w2 = vec2(wp.x * 1.85 - wp.y * 1.15, wp.x * 0.95 + wp.y * 1.7) + vec2(-uTime * 0.58, uTime * 0.45);
    float c1 = sin(w1.x + sin(w1.y * 1.25));
    float c2 = cos(w2.y + cos(w2.x * 1.15));
    float caustic = pow(clamp(1.0 - abs(c1 + c2) * 0.62, 0.0, 1.0), 3.4);
    color += vec3(0.32, 0.84, 0.80) * caustic * (0.18 + shallowFactor * 0.26);

    // Delicate animated shoreline seafoam lapping cleanly against stone ledges & pillars.
    float foamNoise = nA * 0.55 + nB * 0.45;
    float waveLap = sin(shoreDist * 16.0 - uTime * 3.4 + foamNoise * 3.5) * 0.5 + 0.5;
    float edgeFoam = (1.0 - smoothstep(0.02, 0.26, shoreDist)) * smoothstep(0.36, 0.80, foamNoise + 0.22);
    float ringFoam = (1.0 - smoothstep(0.06, 0.44, shoreDist)) * smoothstep(0.74, 0.96, waveLap * foamNoise * 1.55);
    float totalFoam = clamp(edgeFoam * 0.8 + ringFoam * 0.5 + rippleFoam * 0.5, 0.0, 1.0);
    color = mix(color, vec3(0.86, 0.96, 0.96), totalFoam * 0.68);

    // Crisp HDR sunlight diamond sparkles (only sharpest peaks exceed bloom threshold!).
    vec3 sunDir = normalize(vec3(-0.42, 0.82, 0.38));
    vec3 sunH = normalize(sunDir + V);
    float sunSpec = pow(max(dot(N, sunH), 0.0), 120.0) * (1.0 - uWaterPressure * 0.35);
    float sunBroad = pow(max(dot(N, sunH), 0.0), 22.0) * 0.14;
    color += uSunColor * (sunBroad + sunSpec * 1.8);

    // Warm golden brass lantern shimmer reflecting on waves.
    vec3 toLantern = uLanternPos - vWorldPos;
    float dist = length(toLantern);
    vec3 L = toLantern / max(dist, 0.0001);
    float atten = clamp(1.0 - dist / max(uLanternRadius * 1.4, 0.5), 0.0, 1.0);
    atten = pow(atten, 1.55);
    vec3 lanternH = normalize(L + V);
    float lanternSpec = pow(max(dot(N, lanternH), 0.0), 42.0) * atten * uLanternIntensity * 2.2;
    float lanternGlow = pow(max(dot(N, lanternH), 0.0), 7.0) * atten * uLanternIntensity * 0.38;
    color += uLanternColor * (lanternGlow + lanternSpec);

    color += rippleAccent;

    // Bright sea-mist horizon fog.
    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = clamp(smoothstep(uFogNear, uFogFar, camDist) * 0.7, 0.0, 0.8);
    color = mix(color, uFogColor, fogFactor);

    // Shallows are more translucent so submerged sandstone glows beneath; foam is opaque.
    float alpha = clamp(mix(0.86, 0.68, shallowFactor) + totalFoam * 0.25, 0.65, 0.96);
    gl_FragColor = vec4(color, alpha);
  }
`;

export class InteractiveWater {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly ripples: THREE.Vector4[];
  private readonly rippleKinds: Float32Array;
  private readonly stepBoxes: THREE.Vector4[];
  private readonly pillarCircles: THREE.Vector3[];
  private cursor = 0;

  constructor(shared: SanctumSharedUniforms, size = 44) {
    this.ripples = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0));
    this.rippleKinds = new Float32Array(MAX_RIPPLES);
    this.stepBoxes = Array.from({ length: MAX_STEPS }, () => new THREE.Vector4(99, 99, 99, 99));
    this.pillarCircles = Array.from({ length: MAX_PILLARS }, () => new THREE.Vector3(99, 99, 0.1));

    this.geometry = new THREE.PlaneGeometry(size, size, 80, 80);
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
        uRoomHalfSize: { value: new THREE.Vector2(7.5, 7.5) },
        uStepCount: { value: 0 },
        uStepBoxes: { value: this.stepBoxes },
        uPillarCount: { value: 0 },
        uPillarCircles: { value: this.pillarCircles },
        uRipples: { value: this.ripples },
        uRippleKinds: { value: this.rippleKinds },
      },
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.renderOrder = 2;
  }

  /**
   * Syncs chamber terraces & pillars to the water shader so shoreline seafoam
   * and shallow-water turquoise translucency hug every obstacle automatically.
   */
  syncRoomObstacles(room: RoomLayout): void {
    (this.material.uniforms.uRoomHalfSize!.value as THREE.Vector2).set(
      room.halfWidth,
      room.halfDepth,
    );

    const sCount = Math.min(MAX_STEPS, room.steps.length);
    this.material.uniforms.uStepCount!.value = sCount;
    for (let i = 0; i < sCount; i++) {
      const s = room.steps[i]!;
      this.stepBoxes[i]!.set(s.minX, s.maxX, s.minZ, s.maxZ);
    }

    const pCount = Math.min(MAX_PILLARS, room.pillars.length);
    this.material.uniforms.uPillarCount!.value = pCount;
    for (let i = 0; i < pCount; i++) {
      const p = room.pillars[i]!;
      this.pillarCircles[i]!.set(p.x, p.z, p.radius);
    }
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
