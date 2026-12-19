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
  uFogColor: THREE.IUniform<THREE.Color>;
  uFogNear: THREE.IUniform<number>;
  uFogFar: THREE.IUniform<number>;
  uHeightFogDensity: THREE.IUniform<number>;
  uHoldFlare: THREE.IUniform<number>;
}

export function createSharedUniforms(): SanctumSharedUniforms {
  return {
    uTime: { value: 0 },
    uLanternPos: { value: new THREE.Vector3(0, 1.3, 5) },
    uLanternColor: { value: new THREE.Color('#ffba52') },
    uLanternRadius: { value: 6.5 },
    uLanternIntensity: { value: 1.0 },
    uWaterLevel: { value: 0.12 },
    uFogColor: { value: new THREE.Color('#070d18') },
    uFogNear: { value: 9.0 },
    uFogFar: { value: 26.0 },
    uHeightFogDensity: { value: 0.28 },
    uHoldFlare: { value: 0.0 },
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
      vColor = vec3(0.45, 0.50, 0.58);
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
  uniform vec3 uLanternPos;
  uniform vec3 uLanternColor;
  uniform float uLanternRadius;
  uniform float uLanternIntensity;
  uniform float uWaterLevel;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uHeightFogDensity;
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

    // Cold moonlit zenith directional fill for strong silhouette readability on mobile OLEDs.
    vec3 moonDir = normalize(vec3(-0.35, 0.85, 0.4));
    float moonNdotL = max(dot(N, moonDir), 0.0);
    float celMoon = smoothstep(0.08, 0.16, moonNdotL) * 0.55 + smoothstep(0.55, 0.65, moonNdotL) * 0.42;
    vec3 ambient = vec3(0.14, 0.20, 0.30) + vec3(0.15, 0.24, 0.38) * celMoon;

    // Procedural weathered flagstone & carved masonry relief (zero texture memory!).
    vec2 tileUv = vWorldPos.xz * 0.95;
    vec2 tileF = abs(fract(tileUv) - 0.5);
    float mortar = smoothstep(0.455, 0.495, max(tileF.x, tileF.y)) * step(0.65, N.y);
    float blockRow = smoothstep(0.45, 0.495, abs(fract(vWorldPos.y * 1.15) - 0.5)) * (1.0 - step(0.65, N.y));
    float stonework = 1.0 - max(mortar, blockRow) * 0.38;

    // Warm dynamic lantern point light with stylized cel-stepped falloff.
    vec3 toLantern = uLanternPos - vWorldPos;
    float dist = length(toLantern);
    vec3 L = toLantern / max(dist, 0.0001);
    float ndl = max(dot(N, L), 0.0);
    float celLantern = 0.42 + 0.58 * smoothstep(0.08, 0.52, ndl);
    float atten = clamp(1.0 - dist / max(uLanternRadius * 1.25, 0.5), 0.0, 1.0);
    atten = pow(atten, 1.55);
    vec3 lanternLight = uLanternColor * celLantern * atten * uLanternIntensity * 2.45;

    // Fresnel rim lighting (cool moonlight rim + warm lantern rim bleed).
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.5);
    vec3 rimTint = mix(uRimColor, uLanternColor, clamp(atten * 0.85, 0.0, 1.0));
    vec3 rim = rimTint * fresnel * uRimStrength * 1.3;

    // Wet stone darkening & subtle specular sheen near/below water line.
    float heightAboveWater = vWorldPos.y - uWaterLevel;
    float wetness = 1.0 - smoothstep(-0.05, 0.48, heightAboveWater);
    vec3 baseColor = vColor * stonework * mix(1.0, 0.68, wetness);

    vec3 H = normalize(L + V);
    float wetSpec = pow(max(dot(N, H), 0.0), 22.0) * (0.22 + wetness * 0.78) * atten * uLanternIntensity * 0.72;

    vec3 lit = baseColor * (ambient + lanternLight) + rim + uLanternColor * wetSpec;
    lit += uEmissiveColor * uEmissiveStrength;

    // Distance + height fog framing the warm pool of light against slate-indigo abyss.
    float camDist = length(cameraPosition - vWorldPos);
    float distFog = smoothstep(uFogNear, uFogFar, camDist);
    float heightFog = exp(-max(vWorldPos.y + 0.15, 0.0) * 1.15) * uHeightFogDensity;
    float fogFactor = clamp(distFog * 0.78 + heightFog * (1.0 - atten * 0.72), 0.0, 0.90);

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
  },
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: SANCTUM_VERTEX_SHADER,
    fragmentShader: SANCTUM_FRAGMENT_SHADER,
    vertexColors: options?.vertexColors ?? true,
    uniforms: {
      uLanternPos: shared.uLanternPos,
      uLanternColor: shared.uLanternColor,
      uLanternRadius: shared.uLanternRadius,
      uLanternIntensity: shared.uLanternIntensity,
      uWaterLevel: shared.uWaterLevel,
      uFogColor: shared.uFogColor,
      uFogNear: shared.uFogNear,
      uFogFar: shared.uFogFar,
      uHeightFogDensity: shared.uHeightFogDensity,
      uRimColor: { value: new THREE.Color(options?.rimColor ?? '#5b88b8') },
      uRimStrength: { value: options?.rimStrength ?? 0.36 },
      uEmissiveColor: { value: new THREE.Color(options?.emissiveColor ?? '#000000') },
      uEmissiveStrength: { value: options?.emissiveStrength ?? 0.0 },
    },
  });
}

/**
 * Bakes vertical stonework gradient and subtle crevice ambient occlusion into vertex colors.
 */
export function applyStoneVertexColors(
  geometry: THREE.BufferGeometry,
  bottomHex: string,
  topHex: string,
  variation = 0.08,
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

    // Deterministic stone grain perturbation from vertex coordinates.
    const hash = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const grain = ((hash - Math.floor(hash)) - 0.5) * 2 * variation;
    colors[i * 3] = Math.max(0, Math.min(1, tmp.r + grain));
    colors[i * 3 + 1] = Math.max(0, Math.min(1, tmp.g + grain));
    colors[i * 3 + 2] = Math.max(0, Math.min(1, tmp.b + grain * 1.1));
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
  braziers: BrazierVisual[];
  hazards: HazardVisual[];
  doorPortcullis: THREE.Mesh;
  doorRunes: THREE.MeshBasicMaterial[];
  doorBeacon: THREE.Mesh;
  doorBeaconMaterial: THREE.MeshBasicMaterial;
  dispose(): void;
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
    float verticalFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
    float edgeFade = sin(vUv.x * 3.14159265);
    float alpha = verticalFade * edgeFade * uOpacity;
    gl_FragColor = vec4(0.42, 0.62, 0.88, alpha);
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
    float spiral = sin(a * 3.0 + r * 10.0 - uTime * 3.8) * 0.5 + 0.5;
    float ring = smoothstep(1.0, 0.22, r) * smoothstep(0.06, 0.26, r);
    float alpha = ring * (0.18 + spiral * 0.35) * (0.55 + uReveal * 0.65);
    vec3 col = mix(vec3(0.06, 0.16, 0.28), vec3(0.24, 0.72, 0.85), spiral * (0.4 + uReveal * 0.6));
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

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const stoneMat = trackMat(
    createSanctumMaterial(shared, {
      rimColor: '#5680b0',
      rimStrength: 0.28,
    }),
  );

  // Submerged courtyard basin floor.
  const floorGeo = trackGeo(
    applyStoneVertexColors(
      new THREE.BoxGeometry(room.width + 2.4, 0.6, room.depth + 2.4, 4, 1, 4),
      '#151e2c',
      '#243042',
      0.06,
    ),
  );
  const floorMesh = new THREE.Mesh(floorGeo, stoneMat);
  floorMesh.position.set(0, -0.32, 0);
  group.add(floorMesh);

  // Stepped wet stone platforms (visually submerged as water rises).
  const stepUnitGeo = trackGeo(
    applyStoneVertexColors(new THREE.BoxGeometry(1, 1, 1), '#28364b', '#526785', 0.06),
  );
  if (room.steps.length > 0) {
    const stepInstances = new THREE.InstancedMesh(stepUnitGeo, stoneMat, room.steps.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < room.steps.length; i++) {
      const s = room.steps[i]!;
      const sx = s.maxX - s.minX;
      const sz = s.maxZ - s.minZ;
      dummy.position.set((s.minX + s.maxX) * 0.5, s.elevation * 0.5 - 0.02, (s.minZ + s.maxZ) * 0.5);
      dummy.scale.set(sx, s.elevation + 0.04, sz);
      dummy.updateMatrix();
      stepInstances.setMatrixAt(i, dummy.matrix);
    }
    stepInstances.instanceMatrix.needsUpdate = true;
    group.add(stepInstances);
  }

  // Perimeter stone sanctum walls (4 instanced slabs leaving north archway gap).
  const wallHeight = 3.8;
  const wallThickness = 0.8;
  const wallSegments: { x: number; z: number; sx: number; sz: number }[] = [
    // West wall
    { x: -room.halfWidth - 0.2, z: 0, sx: wallThickness, sz: room.depth + 1.2 },
    // East wall
    { x: room.halfWidth + 0.2, z: 0, sx: wallThickness, sz: room.depth + 1.2 },
    // South wall (lower so portrait camera always has unobstructed view)
    { x: 0, z: room.halfDepth + 0.35, sx: room.width + 1.2, sz: wallThickness },
    // North wall left of archway
    {
      x: -(room.halfWidth + 1.7) * 0.5,
      z: -room.halfDepth - 0.2,
      sx: room.halfWidth - 1.5,
      sz: wallThickness,
    },
    // North wall right of archway
    {
      x: (room.halfWidth + 1.7) * 0.5,
      z: -room.halfDepth - 0.2,
      sx: room.halfWidth - 1.5,
      sz: wallThickness,
    },
  ];

  const wallGeo = trackGeo(
    applyStoneVertexColors(new THREE.BoxGeometry(1, 1, 1), '#16202e', '#33445c', 0.06),
  );
  const wallMesh = new THREE.InstancedMesh(wallGeo, stoneMat, wallSegments.length);
  const wallDummy = new THREE.Object3D();
  for (let i = 0; i < wallSegments.length; i++) {
    const seg = wallSegments[i]!;
    const h = i === 2 ? 1.15 : wallHeight;
    wallDummy.position.set(seg.x, h * 0.5 - 0.2, seg.z);
    wallDummy.scale.set(seg.sx, h, seg.sz);
    wallDummy.updateMatrix();
    wallMesh.setMatrixAt(i, wallDummy.matrix);
  }
  wallMesh.instanceMatrix.needsUpdate = true;
  group.add(wallMesh);

  // Instanced ruined fluted columns (1 draw call for all pillars!).
  if (room.pillars.length > 0) {
    const pillarGeo = trackGeo(
      applyStoneVertexColors(new THREE.CylinderGeometry(0.88, 1.0, 1.0, 8), '#26354a', '#5b7294', 0.07),
    );
    const pillarInst = new THREE.InstancedMesh(pillarGeo, stoneMat, room.pillars.length);
    const pDummy = new THREE.Object3D();
    for (let i = 0; i < room.pillars.length; i++) {
      const p = room.pillars[i]!;
      pDummy.position.set(p.x, p.height * 0.5 - 0.1, p.z);
      pDummy.scale.set(p.radius, p.height, p.radius);
      pDummy.rotation.set(0, i * 0.7, 0);
      pDummy.updateMatrix();
      pillarInst.setMatrixAt(i, pDummy.matrix);
    }
    pillarInst.instanceMatrix.needsUpdate = true;
    group.add(pillarInst);
  }

  // North Exit Stone Archway (instanced columns + lintel = 1 draw call!) + portcullis + rune stones.
  const archPartGeo = trackGeo(
    applyStoneVertexColors(new THREE.BoxGeometry(1, 1, 1), '#1e2c3e', '#4c6282', 0.06),
  );
  const archInst = new THREE.InstancedMesh(archPartGeo, stoneMat, 3);
  const archDummy = new THREE.Object3D();
  // Left pillar
  archDummy.position.set(room.exitX - 1.65, 2.0, room.exitZ - 0.65);
  archDummy.scale.set(0.65, 4.5, 1.1);
  archDummy.updateMatrix();
  archInst.setMatrixAt(0, archDummy.matrix);
  // Right pillar
  archDummy.position.set(room.exitX + 1.65, 2.0, room.exitZ - 0.65);
  archDummy.scale.set(0.65, 4.5, 1.1);
  archDummy.updateMatrix();
  archInst.setMatrixAt(1, archDummy.matrix);
  // Top lintel
  archDummy.position.set(room.exitX, 4.35, room.exitZ - 0.65);
  archDummy.scale.set(4.4, 0.85, 1.25);
  archDummy.updateMatrix();
  archInst.setMatrixAt(2, archDummy.matrix);
  archInst.instanceMatrix.needsUpdate = true;
  group.add(archInst);

  const portcullisGeo = trackGeo(
    applyStoneVertexColors(new THREE.BoxGeometry(2.85, 3.6, 0.36), '#141c28', '#2c3a4e', 0.05),
  );
  const doorPortcullis = new THREE.Mesh(portcullisGeo, stoneMat);
  doorPortcullis.position.set(room.exitX, 1.85, room.exitZ - 0.65);
  group.add(doorPortcullis);

  const archRuneGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.42, 0.12));
  const doorRuneMat = trackMat(new THREE.MeshBasicMaterial({ color: '#1d3042' }));
  const doorRuneInst = new THREE.InstancedMesh(archRuneGeo, doorRuneMat, 4);
  const drDummy = new THREE.Object3D();
  for (let i = 0; i < 4; i++) {
    const side = i < 2 ? -1 : 1;
    const row = i % 2;
    drDummy.position.set(room.exitX + side * 1.65, 1.45 + row * 1.15, room.exitZ - 0.05);
    drDummy.updateMatrix();
    doorRuneInst.setMatrixAt(i, drDummy.matrix);
  }
  doorRuneInst.instanceMatrix.needsUpdate = true;
  group.add(doorRuneInst);
  const doorRunes: THREE.MeshBasicMaterial[] = [doorRuneMat];

  const beaconGeo = trackGeo(new THREE.PlaneGeometry(2.7, 3.8));
  const doorBeaconMaterial = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#46f0d2',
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

  // Carved Stone Rune Shrines.
  const shrines: ShrineVisual[] = [];
  const plinthGeo = trackGeo(
    applyStoneVertexColors(new THREE.CylinderGeometry(1.38, 1.56, 0.36, 8), '#283952', '#597499', 0.06),
  );
  const runeShardGeo = trackGeo(new THREE.OctahedronGeometry(0.16, 0));
  const shrineCoreGeo = trackGeo(new THREE.RingGeometry(0.45, 0.62, 16));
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
      const rMat = trackMat(new THREE.MeshBasicMaterial({ color: '#21384f' }));
      const shard = new THREE.Mesh(runeShardGeo, rMat);
      shard.position.set(
        s.x + Math.cos(angle) * 1.02,
        0.58,
        s.z + Math.sin(angle) * 1.02,
      );
      group.add(shard);
      runeMeshes.push(shard);
      runeMaterials.push(rMat);
    }

    const coreMaterial = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#34e8d2',
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const coreGlow = new THREE.Mesh(shrineCoreGeo, coreMaterial);
    coreGlow.position.set(s.x, 0.43, s.z);
    group.add(coreGlow);

    shrines.push({ id: s.id, runeMeshes, runeMaterials, coreGlow, coreMaterial });
  }

  // Oil Braziers (lantern fuel refills).
  const braziers: BrazierVisual[] = [];
  const brazierBaseGeo = trackGeo(
    applyStoneVertexColors(new THREE.CylinderGeometry(0.28, 0.42, 0.85, 7), '#1b2432', '#3d4c63', 0.05),
  );
  const brazierFlameGeo = trackGeo(new THREE.OctahedronGeometry(0.2, 0));
  const brazierHaloGeo = trackGeo(new THREE.SphereGeometry(0.38, 10, 10));
  const brazierFlameMat = trackMat(new THREE.MeshBasicMaterial({ color: '#ffbe55' }));
  const brazierHaloMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#ff9632',
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );

  for (let i = 0; i < room.braziers.length; i++) {
    const b = room.braziers[i]!;
    const base = new THREE.Mesh(brazierBaseGeo, stoneMat);
    base.position.set(b.x, 0.42, b.z);
    group.add(base);

    const flameMesh = new THREE.Mesh(brazierFlameGeo, brazierFlameMat);
    flameMesh.position.set(b.x, 1.02, b.z);
    group.add(flameMesh);

    const haloMesh = new THREE.Mesh(brazierHaloGeo, brazierHaloMat);
    haloMesh.position.set(b.x, 1.02, b.z);
    group.add(haloMesh);

    braziers.push({ id: b.id, flameMesh, haloMesh });
  }

  // Submerged Whirlpool Hazards.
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

  // Static volumetric light shafts streaming through broken ceiling arches.
  const shaftGeo = trackGeo(new THREE.CylinderGeometry(0.9, 2.35, 9.5, 12, 1, true));
  const shaftMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: LIGHT_SHAFT_VERTEX,
      fragmentShader: LIGHT_SHAFT_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uOpacity: { value: 0.13 },
      },
    }),
  );

  const shaftPositions: [number, number, number][] = [
    [-2.8, 4.1, -2.5],
    [3.1, 4.1, 1.2],
    [0.0, 4.4, room.exitZ + 0.6],
  ];
  const shaftInst = new THREE.InstancedMesh(shaftGeo, shaftMat, shaftPositions.length);
  const shaftDummy = new THREE.Object3D();
  for (let i = 0; i < shaftPositions.length; i++) {
    const [sx, sy, sz] = shaftPositions[i]!;
    shaftDummy.position.set(sx, sy, sz);
    shaftDummy.rotation.set(0.12, 0, -0.18);
    shaftDummy.updateMatrix();
    shaftInst.setMatrixAt(i, shaftDummy.matrix);
  }
  shaftInst.instanceMatrix.needsUpdate = true;
  group.add(shaftInst);

  return {
    group,
    shrines,
    braziers,
    hazards,
    doorPortcullis,
    doorRunes,
    doorBeacon,
    doorBeaconMaterial,
    dispose(): void {
      for (let i = 0; i < geometries.length; i++) geometries[i]!.dispose();
      for (let i = 0; i < materials.length; i++) materials[i]!.dispose();
    },
  };
}
