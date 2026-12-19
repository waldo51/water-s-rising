import * as THREE from 'three';
import type { RoomLayout } from '../game/State.ts';

export interface SanctumSharedUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uLanternPos: THREE.IUniform<THREE.Vector3>;
  uLanternColor: THREE.IUniform<THREE.Color>;
  uLanternRadius: THREE.IUniform<number>;
  uLanternIntensity: THREE.IUniform<number>;
  uWaterLevel: THREE.IUniform<number>;
  uWaterPressure: THREE.IUniform<number>;
  uFogColor: THREE.IUniform<THREE.Color>;
  uFogNear: THREE.IUniform<number>;
  uFogFar: THREE.IUniform<number>;
  uHeightFogDensity: THREE.IUniform<number>;
  uHoldFlare: THREE.IUniform<number>;
  uSunColor: THREE.IUniform<THREE.Color>;
  uAmbientSky: THREE.IUniform<THREE.Color>;
  uStoneTex: THREE.IUniform<THREE.Texture>;
}

/**
 * Generates a compact, zero-bundle-size hand-painted sandstone & mossy flagstone
 * texture on an offscreen HTMLCanvasElement (Sea of Thieves painterly stonework look).
 */
export function createPainterlyStoneTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Warm sun-baked sandstone base
    ctx.fillStyle = '#a89678';
    ctx.fillRect(0, 0, size, size);

    // Subtle painterly brushwork patches (deterministic PRNG)
    let s = 1337;
    const rand = (): number => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };

    // Draw staggered carved temple masonry blocks
    const rows = 4;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const cols = 4;
      const colW = size / cols;
      const offset = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const bx = c * colW + offset;
        const by = r * rowH;

        // Warm limestone / weathered ochre / subtle sea-salt tint per block
        const warmShift = Math.floor((rand() - 0.5) * 28);
        const coolShift = Math.floor((rand() - 0.5) * 16);
        const rr = Math.max(115, Math.min(220, 178 + warmShift));
        const gg = Math.max(105, Math.min(206, 160 + warmShift + Math.floor(coolShift * 0.4)));
        const bb = Math.max(85, Math.min(182, 128 + coolShift));
        ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
        ctx.fillRect(bx + 3, by + 3, colW - 6, rowH - 6);

        // Top-left sunlit bevel highlight
        ctx.fillStyle = 'rgba(255, 245, 218, 0.22)';
        ctx.fillRect(bx + 3, by + 3, colW - 6, 4);
        ctx.fillRect(bx + 3, by + 3, 4, rowH - 6);

        // Bottom-right carved crevice shadow
        ctx.fillStyle = 'rgba(42, 38, 34, 0.34)';
        ctx.fillRect(bx + 3, by + rowH - 7, colW - 6, 4);
        ctx.fillRect(bx + colW - 7, by + 3, 4, rowH - 6);

        // Subtle stone chip / weather dabs
        for (let k = 0; k < 7; k++) {
          const px = bx + 6 + rand() * (colW - 14);
          const py = by + 6 + rand() * (rowH - 14);
          const rad = 2 + rand() * 5;
          ctx.fillStyle =
            rand() > 0.5 ? 'rgba(255, 244, 214, 0.14)' : 'rgba(54, 62, 58, 0.14)';
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Dark warm-teal mortar seams
    ctx.strokeStyle = 'rgba(34, 52, 56, 0.65)';
    ctx.lineWidth = 3;
    for (let r = 0; r <= rows; r++) {
      const y = r * rowH;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }

    // Lush sea-moss speckles tucked along crevices
    for (let i = 0; i < 42; i++) {
      const mx = rand() * size;
      const my = Math.floor(rand() * rows) * rowH + (rand() - 0.5) * 10;
      const mr = 3 + rand() * 7;
      ctx.fillStyle = `rgba(66, 148, 92, ${0.22 + rand() * 0.24})`;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createSharedUniforms(): SanctumSharedUniforms {
  return {
    uTime: { value: 0 },
    uLanternPos: { value: new THREE.Vector3(0, 1.3, 5) },
    uLanternColor: { value: new THREE.Color('#ffcc66') },
    uLanternRadius: { value: 7.2 },
    uLanternIntensity: { value: 1.0 },
    uWaterLevel: { value: 0.12 },
    uWaterPressure: { value: 0.0 },
    uFogColor: { value: new THREE.Color('#1d566e') },
    uFogNear: { value: 14.0 },
    uFogFar: { value: 38.0 },
    uHeightFogDensity: { value: 0.14 },
    uHoldFlare: { value: 0.0 },
    uSunColor: { value: new THREE.Color('#ffe2a8') },
    uAmbientSky: { value: new THREE.Color('#4c98b5') },
    uStoneTex: { value: createPainterlyStoneTexture() },
  };
}

const SANCTUM_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vColor;

  void main() {
    #ifdef USE_COLOR
      vColor = color;
    #else
      vColor = vec3(0.76, 0.70, 0.58);
    #endif

    vec4 localPos = vec4(position, 1.0);
    vec3 localNormal = normal;

    #ifdef USE_INSTANCING
      localPos = instanceMatrix * localPos;
      localNormal = mat3(instanceMatrix) * localNormal;
    #endif

    vec4 worldPosition = modelMatrix * localPos;
    vWorldPos = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * localNormal);

    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const SANCTUM_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uStoneTex;
  uniform float uUseStoneTex;
  uniform vec3 uLanternPos;
  uniform vec3 uLanternColor;
  uniform float uLanternRadius;
  uniform float uLanternIntensity;
  uniform float uWaterLevel;
  uniform float uWaterPressure;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uHeightFogDensity;
  uniform vec3 uSunColor;
  uniform vec3 uAmbientSky;
  uniform vec3 uRimColor;
  uniform float uRimStrength;
  uniform vec3 uEmissiveColor;
  uniform float uEmissiveStrength;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vColor;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Tri-planar painterly stone texture sampling (zero stretched UVs on any block or pillar!).
    vec3 texSample = vec3(1.0);
    if (uUseStoneTex > 0.5) {
      vec3 blend = abs(N);
      blend = pow(blend, vec3(4.0));
      blend /= max(blend.x + blend.y + blend.z, 0.001);
      vec3 tx = texture2D(uStoneTex, vWorldPos.zy * 0.36).rgb;
      vec3 ty = texture2D(uStoneTex, vWorldPos.xz * 0.36).rgb;
      vec3 tz = texture2D(uStoneTex, vWorldPos.xy * 0.36).rgb;
      texSample = tx * blend.x + ty * blend.y + tz * blend.z;
      // Blend toward painterly stone tint while preserving vertex colors.
      texSample = mix(vec3(1.0), texSample * 1.18, 0.78);
    }

    // Lush sea-grotto moss on upward-facing stone ledges & damp turquoise lichen near waterline.
    vec3 baseColor = vColor * texSample;
    float heightAboveWater = vWorldPos.y - uWaterLevel;
    if (uUseStoneTex > 0.5) {
      float mossNoise = sin(vWorldPos.x * 1.7 + vWorldPos.z * 1.3) * cos(vWorldPos.z * 2.1 - vWorldPos.x * 0.9);
      float mossMask = smoothstep(0.55, 0.88, N.y) * smoothstep(0.18, 0.65, mossNoise * 0.5 + 0.5) * smoothstep(0.12, 0.45, heightAboveWater);
      baseColor = mix(baseColor, vec3(0.24, 0.54, 0.32), mossMask * 0.58);

      // Wet waterline darkening + tropical turquoise tide stain.
      float wetness = 1.0 - smoothstep(-0.04, 0.42, heightAboveWater);
      baseColor = mix(baseColor, baseColor * vec3(0.52, 0.76, 0.78), wetness * 0.65);

      // Subtle white seafoam collar right where water laps against stone.
      float foamBand = exp(-pow((heightAboveWater - 0.03) * 14.0, 2.0));
      baseColor = mix(baseColor, vec3(0.84, 0.97, 0.96), foamBand * 0.42);
    }

    // Sea of Thieves painterly directional sunlight + rich turquoise-cerulean sky hemisphere fill!
    vec3 sunDir = normalize(vec3(-0.42, 0.82, 0.38));
    float sunNdotL = max(dot(N, sunDir), 0.0);
    // Soft stylized 3-band toon shading with warm highlights and luminous teal shadows (never pitch black!).
    float toonSun = smoothstep(0.06, 0.22, sunNdotL) * 0.52 + smoothstep(0.52, 0.70, sunNdotL) * 0.38;
    float hemi = N.y * 0.5 + 0.5;
    vec3 stormDim = mix(vec3(1.0), vec3(0.76, 0.84, 0.92), uWaterPressure * 0.65);
    vec3 ambient = mix(vec3(0.16, 0.32, 0.42), uAmbientSky * 0.82, hemi) * stormDim;
    vec3 sunLight = uSunColor * toonSun * 0.78 * stormDim;

    // Warm dynamic brass lantern pool — feels vibrant golden against teal shadows!
    vec3 toLantern = uLanternPos - vWorldPos;
    float dist = length(toLantern);
    vec3 L = toLantern / max(dist, 0.0001);
    float ndl = max(dot(N, L), 0.0);
    float celLantern = 0.46 + 0.54 * smoothstep(0.08, 0.5, ndl);
    float atten = clamp(1.0 - dist / max(uLanternRadius * 1.25, 0.5), 0.0, 1.0);
    atten = pow(atten, 1.5);
    vec3 lanternLight = uLanternColor * celLantern * atten * uLanternIntensity * 1.65;

    // Stylized Fresnel rim light (warm sunlit gold + cool sea-spray aqua).
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4);
    vec3 rimTint = mix(uRimColor, uLanternColor, clamp(atten * 0.7, 0.0, 1.0));
    vec3 rim = rimTint * fresnel * uRimStrength;

    // Subtle specular sheen on wet stone & metallic trim.
    vec3 H = normalize(sunDir + V);
    float wetSpec = pow(max(dot(N, H), 0.0), 20.0) * (1.0 - smoothstep(0.0, 0.5, heightAboveWater)) * 0.35;

    vec3 lit = baseColor * (ambient + sunLight + lanternLight) + rim + uSunColor * wetSpec;
    lit += uEmissiveColor * uEmissiveStrength;

    // Atmospheric tropical sea-mist fog (bright teal-cerulean haze, never gloomy black!).
    float camDist = length(cameraPosition - vWorldPos);
    float distFog = smoothstep(uFogNear, uFogFar, camDist);
    float heightFog = exp(-max(vWorldPos.y + 0.2, 0.0) * 1.2) * uHeightFogDensity;
    float fogFactor = clamp(distFog * 0.65 + heightFog * (1.0 - atten * 0.5), 0.0, 0.78);

    vec3 finalColor = mix(lit, uFogColor, fogFactor);
    gl_FragColor = vec4(finalColor, 1.0);
  }
`;

export function createSanctumMaterial(
  shared: SanctumSharedUniforms,
  options?: {
    rimColor?: string;
    rimStrength?: number;
    emissiveColor?: string;
    emissiveStrength?: number;
    vertexColors?: boolean;
    useStoneTexture?: boolean;
  },
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: SANCTUM_VERTEX_SHADER,
    fragmentShader: SANCTUM_FRAGMENT_SHADER,
    vertexColors: options?.vertexColors ?? true,
    uniforms: {
      uStoneTex: shared.uStoneTex,
      uUseStoneTex: { value: options?.useStoneTexture === false ? 0.0 : 1.0 },
      uLanternPos: shared.uLanternPos,
      uLanternColor: shared.uLanternColor,
      uLanternRadius: shared.uLanternRadius,
      uLanternIntensity: shared.uLanternIntensity,
      uWaterLevel: shared.uWaterLevel,
      uWaterPressure: shared.uWaterPressure,
      uFogColor: shared.uFogColor,
      uFogNear: shared.uFogNear,
      uFogFar: shared.uFogFar,
      uHeightFogDensity: shared.uHeightFogDensity,
      uSunColor: shared.uSunColor,
      uAmbientSky: shared.uAmbientSky,
      uRimColor: { value: new THREE.Color(options?.rimColor ?? '#7be0e8') },
      uRimStrength: { value: options?.rimStrength ?? 0.34 },
      uEmissiveColor: { value: new THREE.Color(options?.emissiveColor ?? '#000000') },
      uEmissiveStrength: { value: options?.emissiveStrength ?? 0.0 },
    },
  });
}

/**
 * Bakes warm vertical sandstone/material gradients and subtle crevice variation into vertex colors.
 */
export function applyStoneVertexColors(
  geometry: THREE.BufferGeometry,
  bottomHex: string,
  topHex: string,
  variation = 0.06,
): THREE.BufferGeometry {
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  geometry.computeBoundingBox();
  const bbox = geometry.boundingBox!;
  const minY = bbox.min.y;
  const spanY = Math.max(0.001, bbox.max.y - minY);

  const bottom = new THREE.Color(bottomHex);
  const top = new THREE.Color(topHex);
  const colors = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (y - minY) / spanY));
    tmp.lerpColors(bottom, top, t);

    const hash = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const grain = (hash - Math.floor(hash) - 0.5) * 2 * variation;
    colors[i * 3] = Math.max(0, Math.min(1, tmp.r + grain));
    colors[i * 3 + 1] = Math.max(0, Math.min(1, tmp.g + grain));
    colors[i * 3 + 2] = Math.max(0, Math.min(1, tmp.b + grain * 0.9));
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

export interface ShrineVisual {
  id: number;
  runeMeshes: THREE.Mesh[];
  runeMaterials: THREE.MeshBasicMaterial[];
  coreGlow: THREE.Mesh;
  coreMaterial: THREE.MeshBasicMaterial;
  leyLineMat: THREE.MeshBasicMaterial;
}

export interface CrystalVisual {
  id: number;
  prismMesh: THREE.Mesh;
  prismMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  leyLineMat: THREE.MeshBasicMaterial;
}

export interface ObeliskVisual {
  id: number;
  orbMesh: THREE.Mesh;
  orbMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  leyLineMat: THREE.MeshBasicMaterial;
}

export type FloorGlyphKind = 'move' | 'pulse' | 'dash' | 'hold';

export interface FloorGlyphVisual {
  kind: FloorGlyphKind;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
}

export interface BrazierVisual {
  id: number;
  flameMesh: THREE.Mesh;
  haloMesh: THREE.Mesh;
}

export interface HazardVisual {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
}

export interface ChamberVisuals {
  group: THREE.Group;
  shrines: ShrineVisual[];
  crystals: CrystalVisual[];
  obelisks: ObeliskVisual[];
  glyphs: FloorGlyphVisual[];
  braziers: BrazierVisual[];
  hazards: HazardVisual[];
  doorPortcullis: THREE.Mesh;
  doorRunes: THREE.MeshBasicMaterial[];
  doorBeacon: THREE.Mesh;
  doorBeaconMaterial: THREE.MeshBasicMaterial;
  dispose(): void;
}

/**
 * Generates diegetic nautical floor-carving glyphs (zero HTML HUD!) so players
 * organically discover Move, Tap-Pulse, Swipe-Dash, and Hold-Raise-Lantern.
 */
function createFloorGlyphTexture(kind: FloorGlyphKind): THREE.CanvasTexture {
  const size = 192;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const c = size * 0.5;
    ctx.strokeStyle = '#d4fff6';
    ctx.fillStyle = '#ffe599';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (kind === 'move') {
      // Compass rose + drag ring
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(c, c, 32, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const x1 = c + Math.cos(a) * 44;
        const y1 = c + Math.sin(a) * 44;
        const x2 = c + Math.cos(a) * 76;
        const y2 = c + Math.sin(a) * 76;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x2, y2, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'pulse') {
      // Radiating starburst tap-ripple icon
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(c, c, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(c, c, 44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([14, 12]);
      ctx.beginPath();
      ctx.arc(c, c, 70, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (kind === 'dash') {
      // Triple forward wind/wave chevrons (quick swipe!)
      ctx.lineWidth = 9;
      for (let i = -1; i <= 1; i++) {
        const oy = c + i * 32;
        ctx.beginPath();
        ctx.moveTo(c - 42, oy + 16);
        ctx.lineTo(c, oy - 16);
        ctx.lineTo(c + 42, oy + 16);
        ctx.stroke();
      }
    } else {
      // Sunburst lantern hold-halo icon
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(c, c, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(c, c, 46, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(c + Math.cos(a) * 56, c + Math.sin(a) * 56);
        ctx.lineTo(c + Math.cos(a) * 80, c + Math.sin(a) * 80);
        ctx.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const LIGHT_SHAFT_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LIGHT_SHAFT_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float verticalFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.22, vUv.y);
    float edgeFade = pow(sin(vUv.x * 3.14159265), 1.6);
    float alpha = verticalFade * edgeFade * uOpacity;
    // Warm sunlit golden-turquoise grotto sunbeam
    gl_FragColor = vec4(0.96, 0.89, 0.68, alpha);
  }
`;

const WHIRLPOOL_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WHIRLPOOL_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uReveal;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float a = atan(p.y, p.x);
    float spiral = sin(a * 4.0 + r * 11.0 - uTime * 4.2) * 0.5 + 0.5;
    float ring = smoothstep(1.0, 0.2, r) * smoothstep(0.08, 0.28, r);
    float foam = smoothstep(0.62, 0.96, spiral) * ring;
    float alpha = ring * (0.26 + foam * 0.55) * (0.72 + uReveal * 0.45);
    vec3 col = mix(vec3(0.04, 0.26, 0.36), vec3(0.84, 0.98, 0.96), foam * (0.65 + uReveal * 0.35));
    gl_FragColor = vec4(col, alpha);
  }
`;

export function buildChamberVisuals(
  room: RoomLayout,
  shared: SanctumSharedUniforms,
): ChamberVisuals {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };

  // Helper: creates a glowing stone ley-line channel from an objective straight to the north archway!
  const leyLineGeo = trackGeo(new THREE.PlaneGeometry(0.18, 1));
  leyLineGeo.rotateX(-Math.PI / 2);
  const createLeyLine = (fromX: number, fromZ: number): THREE.MeshBasicMaterial => {
    const dx = room.exitX - fromX;
    const dz = room.exitZ - fromZ;
    const len = Math.max(0.5, Math.hypot(dx, dz));
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#2c8a96',
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const ribbon = new THREE.Mesh(leyLineGeo, mat);
    ribbon.position.set((fromX + room.exitX) * 0.5, 0.34, (fromZ + room.exitZ) * 0.5);
    ribbon.scale.set(1, 1, len);
    ribbon.rotation.y = Math.atan2(dx, dz);
    ribbon.renderOrder = 3;
    group.add(ribbon);
    return mat;
  };

  const stoneMat = trackMat(
    createSanctumMaterial(shared, {
      rimColor: '#88e8e6',
      rimStrength: 0.32,
      useStoneTexture: true,
    }),
  );

  const brassMat = trackMat(
    createSanctumMaterial(shared, {
      rimColor: '#ffe082',
      rimStrength: 0.55,
      useStoneTexture: false,
    }),
  );

  // Sandy coral-tinted seabed basin floor so shallow water glows bright turquoise!
  const floorGeo = trackGeo(
    applyStoneVertexColors(
      new THREE.BoxGeometry(room.width + 2.4, 0.6, room.depth + 2.4, 4, 1, 4),
      '#2c6b75',
      '#6ca39e',
      0.06,
    ),
  );
  const floorMesh = new THREE.Mesh(floorGeo, stoneMat);
  floorMesh.position.set(0, -0.32, 0);
  group.add(floorMesh);

  // Sun-bleached limestone stepped courtyard platforms.
  const stepUnitGeo = trackGeo(
    applyStoneVertexColors(new THREE.BoxGeometry(1, 1, 1), '#756854', '#cbb792', 0.06),
  );
  if (room.steps.length > 0) {
    const stepInstances = new THREE.InstancedMesh(stepUnitGeo, stoneMat, room.steps.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < room.steps.length; i++) {
      const s = room.steps[i]!;
      const sx = s.maxX - s.minX;
      const sz = s.maxZ - s.minZ;
      dummy.position.set(
        (s.minX + s.maxX) * 0.5,
        s.elevation * 0.5 - 0.02,
        (s.minZ + s.maxZ) * 0.5,
      );
      dummy.scale.set(sx, s.elevation + 0.04, sz);
      dummy.updateMatrix();
      stepInstances.setMatrixAt(i, dummy.matrix);
    }
    stepInstances.instanceMatrix.needsUpdate = true;
    group.add(stepInstances);
  }

  // Perimeter weathered sandstone temple walls (instanced).
  const wallHeight = 3.8;
  const wallThickness = 0.85;
  const wallSegments: { x: number; z: number; sx: number; sz: number }[] = [
    { x: -room.halfWidth - 0.2, z: 0, sx: wallThickness, sz: room.depth + 1.2 },
    { x: room.halfWidth + 0.2, z: 0, sx: wallThickness, sz: room.depth + 1.2 },
    { x: 0, z: room.halfDepth + 0.35, sx: room.width + 1.2, sz: wallThickness },
    {
      x: -(room.halfWidth + 1.7) * 0.5,
      z: -room.halfDepth - 0.2,
      sx: room.halfWidth - 1.5,
      sz: wallThickness,
    },
    {
      x: (room.halfWidth + 1.7) * 0.5,
      z: -room.halfDepth - 0.2,
      sx: room.halfWidth - 1.5,
      sz: wallThickness,
    },
  ];

  const wallGeo = trackGeo(
    applyStoneVertexColors(new THREE.BoxGeometry(1, 1, 1), '#5c584e', '#b5a280', 0.07),
  );
  const wallMesh = new THREE.InstancedMesh(wallGeo, stoneMat, wallSegments.length);
  const wallDummy = new THREE.Object3D();
  for (let i = 0; i < wallSegments.length; i++) {
    const seg = wallSegments[i]!;
    const h = i === 2 ? 0.95 : wallHeight;
    wallDummy.position.set(seg.x, h * 0.5 - 0.2, seg.z);
    wallDummy.scale.set(seg.sx, h, seg.sz);
    wallDummy.updateMatrix();
    wallMesh.setMatrixAt(i, wallDummy.matrix);
  }
  wallMesh.instanceMatrix.needsUpdate = true;
  group.add(wallMesh);

  // Instanced fluted sandstone columns + carved capitals (2 instanced draw calls total!).
  if (room.pillars.length > 0) {
    const pillarGeo = trackGeo(
      applyStoneVertexColors(
        new THREE.CylinderGeometry(0.84, 1.0, 1.0, 8),
        '#6a6050',
        '#c8b490',
        0.07,
      ),
    );
    const pillarInst = new THREE.InstancedMesh(pillarGeo, stoneMat, room.pillars.length);

    const capGeo = trackGeo(
      applyStoneVertexColors(new THREE.BoxGeometry(2.15, 0.34, 2.15), '#7a6c56', '#d6c29e', 0.05),
    );
    const capInst = new THREE.InstancedMesh(capGeo, stoneMat, room.pillars.length);

    const pDummy = new THREE.Object3D();
    for (let i = 0; i < room.pillars.length; i++) {
      const p = room.pillars[i]!;
      pDummy.position.set(p.x, p.height * 0.5 - 0.1, p.z);
      pDummy.scale.set(p.radius, p.height, p.radius);
      pDummy.rotation.set(0, i * 0.7, 0);
      pDummy.updateMatrix();
      pillarInst.setMatrixAt(i, pDummy.matrix);

      pDummy.position.set(p.x, p.height - 0.12, p.z);
      pDummy.scale.set(p.radius, 1, p.radius);
      pDummy.rotation.set(0, i * 0.7, 0);
      pDummy.updateMatrix();
      capInst.setMatrixAt(i, pDummy.matrix);
    }
    pillarInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    group.add(pillarInst);
    group.add(capInst);
  }

  // North Exit Sea-Temple Archway (instanced columns + carved lintel).
  const archPartGeo = trackGeo(
    applyStoneVertexColors(new THREE.BoxGeometry(1, 1, 1), '#6b5e4c', '#cbb792', 0.06),
  );
  const archInst = new THREE.InstancedMesh(archPartGeo, stoneMat, 3);
  const archDummy = new THREE.Object3D();
  archDummy.position.set(room.exitX - 1.65, 2.0, room.exitZ - 0.65);
  archDummy.scale.set(0.7, 4.5, 1.15);
  archDummy.updateMatrix();
  archInst.setMatrixAt(0, archDummy.matrix);
  archDummy.position.set(room.exitX + 1.65, 2.0, room.exitZ - 0.65);
  archDummy.scale.set(0.7, 4.5, 1.15);
  archDummy.updateMatrix();
  archInst.setMatrixAt(1, archDummy.matrix);
  archDummy.position.set(room.exitX, 4.35, room.exitZ - 0.65);
  archDummy.scale.set(4.5, 0.9, 1.3);
  archDummy.updateMatrix();
  archInst.setMatrixAt(2, archDummy.matrix);
  archInst.instanceMatrix.needsUpdate = true;
  group.add(archInst);

  const portcullisGeo = trackGeo(
    applyStoneVertexColors(new THREE.BoxGeometry(2.85, 3.6, 0.36), '#3d4c52', '#78847e', 0.06),
  );
  const doorPortcullis = new THREE.Mesh(portcullisGeo, stoneMat);
  doorPortcullis.position.set(room.exitX, 1.85, room.exitZ - 0.65);
  group.add(doorPortcullis);

  const archRuneGeo = trackGeo(new THREE.OctahedronGeometry(0.2, 0));
  const doorRuneMat = trackMat(new THREE.MeshBasicMaterial({ color: '#2b6f7a' }));
  const doorRuneInst = new THREE.InstancedMesh(archRuneGeo, doorRuneMat, 4);
  const drDummy = new THREE.Object3D();
  for (let i = 0; i < 4; i++) {
    const side = i < 2 ? -1 : 1;
    const row = i % 2;
    drDummy.position.set(room.exitX + side * 1.65, 1.45 + row * 1.15, room.exitZ - 0.02);
    drDummy.scale.set(1.0, 1.5, 0.6);
    drDummy.updateMatrix();
    doorRuneInst.setMatrixAt(i, drDummy.matrix);
  }
  doorRuneInst.instanceMatrix.needsUpdate = true;
  group.add(doorRuneInst);
  const doorRunes: THREE.MeshBasicMaterial[] = [doorRuneMat];

  const beaconGeo = trackGeo(new THREE.PlaneGeometry(2.7, 3.8));
  const doorBeaconMaterial = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#52ffe2',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const doorBeacon = new THREE.Mesh(beaconGeo, doorBeaconMaterial);
  doorBeacon.position.set(room.exitX, 1.9, room.exitZ - 0.72);
  group.add(doorBeacon);

  // Carved Stone Rune Shrines (Sea-of-Thieves cursed gold & aquamarine plinths).
  const shrines: ShrineVisual[] = [];
  const plinthGeo = trackGeo(
    applyStoneVertexColors(
      new THREE.CylinderGeometry(1.38, 1.58, 0.38, 8),
      '#6b5f4d',
      '#d2bf9b',
      0.06,
    ),
  );
  const runeShardGeo = trackGeo(new THREE.OctahedronGeometry(0.18, 0));
  const shrineCoreGeo = trackGeo(new THREE.RingGeometry(0.42, 0.68, 20));
  shrineCoreGeo.rotateX(-Math.PI / 2);

  for (let i = 0; i < room.shrines.length; i++) {
    const s = room.shrines[i]!;
    const plinth = new THREE.Mesh(plinthGeo, stoneMat);
    plinth.position.set(s.x, 0.22, s.z);
    group.add(plinth);

    const runeMeshes: THREE.Mesh[] = [];
    const runeMaterials: THREE.MeshBasicMaterial[] = [];
    for (let r = 0; r < s.totalRunes; r++) {
      const angle = (r / s.totalRunes) * Math.PI * 2 + Math.PI * 0.25;
      const rMat = trackMat(new THREE.MeshBasicMaterial({ color: '#2b7a85' }));
      const shard = new THREE.Mesh(runeShardGeo, rMat);
      shard.position.set(
        s.x + Math.cos(angle) * 1.02,
        0.62,
        s.z + Math.sin(angle) * 1.02,
      );
      group.add(shard);
      runeMeshes.push(shard);
      runeMaterials.push(rMat);
    }

    const coreMaterial = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#46ffe0',
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const coreGlow = new THREE.Mesh(shrineCoreGeo, coreMaterial);
    coreGlow.position.set(s.x, 0.44, s.z);
    group.add(coreGlow);

    const leyLineMat = createLeyLine(s.x, s.z);
    shrines.push({ id: s.id, runeMeshes, runeMaterials, coreGlow, coreMaterial, leyLineMat });
  }

  // Resonance Crystals (struck by Tap -> Lantern Pulse!).
  const crystals: CrystalVisual[] = [];
  if (room.crystals.length > 0) {
    const pedGeo = trackGeo(
      applyStoneVertexColors(
        new THREE.CylinderGeometry(0.42, 0.58, 0.52, 6),
        '#5c5244',
        '#c2ae8a',
        0.05,
      ),
    );
    const pedInst = new THREE.InstancedMesh(pedGeo, stoneMat, room.crystals.length);
    const cDummy = new THREE.Object3D();

    const prismGeo = trackGeo(new THREE.OctahedronGeometry(0.42, 0));
    const cRingGeo = trackGeo(new THREE.RingGeometry(0.76, 0.96, 20));
    cRingGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < room.crystals.length; i++) {
      const c = room.crystals[i]!;
      cDummy.position.set(c.x, 0.4, c.z);
      cDummy.updateMatrix();
      pedInst.setMatrixAt(i, cDummy.matrix);

      const prismMat = trackMat(new THREE.MeshBasicMaterial({ color: '#45d4f5' }));
      const prismMesh = new THREE.Mesh(prismGeo, prismMat);
      prismMesh.position.set(c.x, 1.32, c.z);
      prismMesh.scale.set(0.75, 1.55, 0.75);
      group.add(prismMesh);

      const ringMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: '#62eaff',
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      const ringMesh = new THREE.Mesh(cRingGeo, ringMat);
      ringMesh.position.set(c.x, 0.36, c.z);
      group.add(ringMesh);

      const leyLineMat = createLeyLine(c.x, c.z);
      crystals.push({ id: c.id, prismMesh, prismMat, ringMesh, ringMat, leyLineMat });
    }
    pedInst.instanceMatrix.needsUpdate = true;
    group.add(pedInst);
  }

  // Sun Obelisks (charged briskly by Press & Hold -> Raise Lantern!).
  const obelisks: ObeliskVisual[] = [];
  if (room.obelisks.length > 0) {
    const obPillarGeo = trackGeo(
      applyStoneVertexColors(new THREE.CylinderGeometry(0.28, 0.5, 2.2, 6), '#6b5e4b', '#d4bf94', 0.05),
    );
    const obInst = new THREE.InstancedMesh(obPillarGeo, stoneMat, room.obelisks.length);
    const oDummy = new THREE.Object3D();

    const orbGeo = trackGeo(new THREE.SphereGeometry(0.34, 12, 10));
    const oRingGeo = trackGeo(new THREE.RingGeometry(1.15, 1.42, 24));
    oRingGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < room.obelisks.length; i++) {
      const o = room.obelisks[i]!;
      oDummy.position.set(o.x, 1.2, o.z);
      oDummy.updateMatrix();
      obInst.setMatrixAt(i, oDummy.matrix);

      const orbMat = trackMat(new THREE.MeshBasicMaterial({ color: '#82999e' }));
      const orbMesh = new THREE.Mesh(orbGeo, orbMat);
      orbMesh.position.set(o.x, 2.55, o.z);
      group.add(orbMesh);

      const ringMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: '#ffcf66',
          transparent: true,
          opacity: 0.35,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      const ringMesh = new THREE.Mesh(oRingGeo, ringMat);
      ringMesh.position.set(o.x, 0.38, o.z);
      group.add(ringMesh);

      const leyLineMat = createLeyLine(o.x, o.z);
      obelisks.push({ id: o.id, orbMesh, orbMat, ringMesh, ringMat, leyLineMat });
    }
    obInst.instanceMatrix.needsUpdate = true;
    group.add(obInst);
  }

  // Diegetic Carved Floor Onboarding Glyphs (fade once the player tries each gesture!).
  const glyphs: FloorGlyphVisual[] = [];
  const glyphGeo = trackGeo(new THREE.PlaneGeometry(1.65, 1.65));
  glyphGeo.rotateX(-Math.PI / 2);
  const addGlyph = (kind: FloorGlyphKind, gx: number, gz: number, y = 0.38): void => {
    const tex = trackTex(createFloorGlyphTexture(kind));
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const mesh = new THREE.Mesh(glyphGeo, mat);
    mesh.position.set(gx, y, gz);
    mesh.renderOrder = 4;
    group.add(mesh);
    glyphs.push({ kind, mesh, material: mat });
  };

  if (room.chamberIndex === 0) {
    addGlyph('move', room.spawnX, room.spawnZ - 0.35, 0.37);
    if (room.crystals[0]) {
      addGlyph('pulse', room.crystals[0].x, room.crystals[0].z + 1.55, 0.34);
    }
    if (room.hazards[0]) {
      addGlyph('dash', room.hazards[0].x, room.hazards[0].z + 1.65, 0.32);
    }
  } else if (room.archetype === 'prism_puzzle' && room.crystals[0]) {
    addGlyph('pulse', room.crystals[0].x, room.crystals[0].z + 1.35, 0.35);
    addGlyph('dash', 0, 0.8, 0.32);
  } else if (room.archetype === 'sun_dial_puzzle' && room.obelisks[0]) {
    addGlyph('hold', room.obelisks[0].x, room.obelisks[0].z + 1.45, 0.37);
  }

  // Ornate Pirate-Brass Oil Fire-Bowl Braziers (flared cauldron + warm flame).
  const braziers: BrazierVisual[] = [];
  if (room.braziers.length > 0) {
    const brazierBaseGeo = trackGeo(
      applyStoneVertexColors(
        new THREE.CylinderGeometry(0.46, 0.22, 0.78, 8),
        '#6e4d26',
        '#e3ad44',
        0.05,
      ),
    );
    const brazierBaseInst = new THREE.InstancedMesh(brazierBaseGeo, brassMat, room.braziers.length);
    const bDummy = new THREE.Object3D();

    const brazierFlameGeo = trackGeo(new THREE.ConeGeometry(0.26, 0.56, 6));
    const brazierHaloGeo = trackGeo(new THREE.SphereGeometry(0.5, 10, 8));
    const brazierFlameMat = trackMat(new THREE.MeshBasicMaterial({ color: '#ffd864' }));
    const brazierHaloMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ff8a24',
        transparent: true,
        opacity: 0.3,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    for (let i = 0; i < room.braziers.length; i++) {
      const b = room.braziers[i]!;
      bDummy.position.set(b.x, 0.42, b.z);
      bDummy.updateMatrix();
      brazierBaseInst.setMatrixAt(i, bDummy.matrix);

      const flameMesh = new THREE.Mesh(brazierFlameGeo, brazierFlameMat);
      flameMesh.position.set(b.x, 1.02, b.z);
      group.add(flameMesh);

      const haloMesh = new THREE.Mesh(brazierHaloGeo, brazierHaloMat);
      haloMesh.position.set(b.x, 0.98, b.z);
      group.add(haloMesh);

      braziers.push({ id: b.id, flameMesh, haloMesh });
    }
    brazierBaseInst.instanceMatrix.needsUpdate = true;
    group.add(brazierBaseInst);
  }

  // Submerged Sea-Maelstrom Whirlpool Hazards.
  const hazards: HazardVisual[] = [];
  const whirlpoolGeo = trackGeo(new THREE.PlaneGeometry(2, 2));
  whirlpoolGeo.rotateX(-Math.PI / 2);

  for (let i = 0; i < room.hazards.length; i++) {
    const h = room.hazards[i]!;
    const hMat = trackMat(
      new THREE.ShaderMaterial({
        vertexShader: WHIRLPOOL_VERTEX,
        fragmentShader: WHIRLPOOL_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: shared.uTime,
          uReveal: shared.uHoldFlare,
        },
      }),
    );
    const mesh = new THREE.Mesh(whirlpoolGeo, hMat);
    mesh.position.set(h.x, 0.2, h.z);
    mesh.scale.set(h.radius, 1, h.radius);
    group.add(mesh);
    hazards.push({ mesh, material: hMat });
  }

  // Warm golden-turquoise sunbeams streaming into the flooded grotto (1 instanced draw call).
  const shaftGeo = trackGeo(new THREE.CylinderGeometry(1.1, 2.6, 10.0, 12, 1, true));
  const shaftMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: LIGHT_SHAFT_VERTEX,
      fragmentShader: LIGHT_SHAFT_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uOpacity: { value: 0.15 },
      },
    }),
  );

  const shaftPositions: [number, number, number][] = [
    [-2.8, 4.3, -2.5],
    [3.1, 4.3, 1.2],
    [0.0, 4.5, room.exitZ + 0.6],
  ];
  const shaftInst = new THREE.InstancedMesh(shaftGeo, shaftMat, shaftPositions.length);
  const shaftDummy = new THREE.Object3D();
  for (let i = 0; i < shaftPositions.length; i++) {
    const [sx, sy, sz] = shaftPositions[i]!;
    shaftDummy.position.set(sx, sy, sz);
    shaftDummy.rotation.set(0.12, 0, -0.2);
    shaftDummy.updateMatrix();
    shaftInst.setMatrixAt(i, shaftDummy.matrix);
  }
  shaftInst.instanceMatrix.needsUpdate = true;
  group.add(shaftInst);

  return {
    group,
    shrines,
    crystals,
    obelisks,
    glyphs,
    braziers,
    hazards,
    doorPortcullis,
    doorRunes,
    doorBeacon,
    doorBeaconMaterial,
    dispose(): void {
      for (let i = 0; i < geometries.length; i++) geometries[i]!.dispose();
      for (let i = 0; i < materials.length; i++) materials[i]!.dispose();
      for (let i = 0; i < textures.length; i++) textures[i]!.dispose();
    },
  };
}
