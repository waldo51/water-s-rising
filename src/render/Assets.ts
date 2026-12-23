import * as THREE from 'three';
import type { RoomLayout } from '../game/State.ts';

export interface StonePBRTextures {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  dispose(): void;
}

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
  uHoldFlare: THREE.IUniform<number>;
  uSunColor: THREE.IUniform<THREE.Color>;
}

export function createSharedUniforms(): SanctumSharedUniforms {
  return {
    uTime: { value: 0 },
    uLanternPos: { value: new THREE.Vector3(0, 1.3, 5) },
    uLanternColor: { value: new THREE.Color('#ffca58') },
    uLanternRadius: { value: 7.5 },
    uLanternIntensity: { value: 1.0 },
    uWaterLevel: { value: 0.12 },
    uWaterPressure: { value: 0.0 },
    uFogColor: { value: new THREE.Color('#28728c') },
    uFogNear: { value: 16.0 },
    uFogFar: { value: 44.0 },
    uHoldFlare: { value: 0.0 },
    uSunColor: { value: new THREE.Color('#ffe5b0') },
  };
}

/**
 * Generates matched 512x512 hand-painted Sea-of-Thieves sandstone PBR maps:
 * - Albedo map (warm sandstone blocks, chipped highlights, moss clusters)
 * - Tangent-space Normal map (Sobel derivative from sculpted block heightfield)
 * - Roughness map (glossy damp mortar & worn rock vs matte limestone)
 */
export function createStonePBRTextures(): StonePBRTextures {
  const size = 512;
  const height = new Float32Array(size * size);

  let s = 202612;
  const rand = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Precompute block metadata for a 4x4 staggered temple masonry grid.
  const rows = 4;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;
  const blockTint: { r: number; g: number; b: number; h: number }[] = [];
  for (let i = 0; i < rows * (cols + 2); i++) {
    const warm = (rand() - 0.5) * 34;
    const cool = (rand() - 0.5) * 18;
    blockTint.push({
      r: Math.max(128, Math.min(232, 194 + warm)),
      g: Math.max(115, Math.min(216, 174 + warm * 0.85 + cool * 0.3)),
      b: Math.max(92, Math.min(188, 136 + cool)),
      h: 0.72 + (rand() - 0.5) * 0.18,
    });
  }

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nCtx = normalCanvas.getContext('2d');

  if (aCtx && rCtx && nCtx) {
    const aImg = aCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);
    const nImg = nCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const rIdx = Math.floor(y / rowH);
      const localY = y - rIdx * rowH;
      const stagger = (rIdx % 2) * (colW * 0.5);

      for (let x = 0; x < size; x++) {
        const sx = (x + stagger) % size;
        const cIdx = Math.floor(sx / colW);
        const localX = sx - cIdx * colW;
        const block = blockTint[rIdx * (cols + 2) + cIdx]!;

        // Smoothly sculpted stone bevels & organic surface wobble.
        const wobble =
          Math.sin(x * 0.095 + y * 0.04) * 2.2 + Math.cos(y * 0.11 - x * 0.05) * 1.8;
        const edgeX = Math.min(localX, colW - localX) + wobble * 0.45;
        const edgeY = Math.min(localY, rowH - localY) + wobble * 0.45;
        const edgeDist = Math.min(edgeX, edgeY);

        const mortar = edgeDist < 5.0 ? 0 : Math.min(1, (edgeDist - 5.0) / 11.0);
        const grain =
          (Math.sin(x * 0.23 + y * 0.17) * 0.5 +
            Math.cos(x * 0.41 - y * 0.37) * 0.35 +
            Math.sin(x * 0.87 + y * 0.63) * 0.15) *
          0.08;

        const hVal = Math.max(0, Math.min(1, mortar * block.h + grain));
        height[y * size + x] = hVal;

        // Organic lush moss tucked near mortar seams & crevices.
        const mossWave =
          Math.sin(x * 0.045 + y * 0.032) * Math.cos(y * 0.055 - x * 0.028) * 0.5 + 0.5;
        const mossMask =
          mortar < 0.72 && mossWave > 0.52 ? Math.min(1, (mossWave - 0.52) * 3.2) * (1 - mortar * 0.7) : 0;

        const idx = (y * size + x) * 4;
        let rr = block.r * (0.48 + 0.52 * mortar) + grain * 110;
        let gg = block.g * (0.50 + 0.50 * mortar) + grain * 105;
        let bb = block.b * (0.52 + 0.48 * mortar) + grain * 85;

        // Warm sunlit bevel highlight along upper-left edges of each carved stone.
        if (edgeDist >= 5.0 && edgeDist < 12.0 && (localX < 14 || localY < 14)) {
          rr += 22;
          gg += 20;
          bb += 14;
        }

        // Blend mossy emerald accents into crevices.
        if (mossMask > 0.01) {
          rr = rr * (1 - mossMask) + 64 * mossMask;
          gg = gg * (1 - mossMask) + 148 * mossMask;
          bb = bb * (1 - mossMask) + 84 * mossMask;
        }

        aImg.data[idx] = Math.max(0, Math.min(255, Math.round(rr)));
        aImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(gg)));
        aImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(bb)));
        aImg.data[idx + 3] = 255;

        // Roughness: damp mortar/moss shinier (~110), dry sandstone matte (~205).
        const rough = Math.round(
          Math.max(70, Math.min(235, 115 + mortar * 95 - mossMask * 30 - grain * 80)),
        );
        rImg.data[idx] = rough;
        rImg.data[idx + 1] = rough;
        rImg.data[idx + 2] = rough;
        rImg.data[idx + 3] = 255;
      }
    }

    // Sobel tangent-space normal map from heightfield.
    const strength = 4.2;
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const dx =
          height[ym * size + xp]! +
          2 * height[y * size + xp]! +
          height[yp * size + xp]! -
          (height[ym * size + xm]! + 2 * height[y * size + xm]! + height[yp * size + xm]!);
        const dy =
          height[yp * size + xm]! +
          2 * height[yp * size + x]! +
          height[yp * size + xp]! -
          (height[ym * size + xm]! + 2 * height[ym * size + x]! + height[ym * size + xp]!);

        let nx = -dx * strength;
        let ny = -dy * strength;
        let nz = 1.0;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;

        const idx = (y * size + x) * 4;
        nImg.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        nImg.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        nImg.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        nImg.data[idx + 3] = 255;
      }
    }

    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    nCtx.putImageData(nImg, 0, 0);
  }

  const configureTex = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1.5, 1.5);
    tex.anisotropy = 4;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const map = configureTex(albedoCanvas, true);
  const normalMap = configureTex(normalCanvas, false);
  const roughnessMap = configureTex(roughCanvas, false);

  return {
    map,
    normalMap,
    roughnessMap,
    dispose(): void {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Bakes warm vertical material gradients & organic vertex coloration.
 */
export function applyStoneVertexColors(
  geometry: THREE.BufferGeometry,
  bottomHex: string,
  topHex: string,
  variation = 0.05,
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

/**
 * Creates a BoxGeometry with true world-space UV tiling so stretched walls and platforms
 * never smear or distort the sandstone masonry texture!
 */
function createWorldUVBox(width: number, height: number, depth: number, tileScale = 0.24): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(width, height, depth);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    if (ny > 0.5) {
      uv.setXY(i, x * tileScale, z * tileScale);
    } else if (nx > 0.5) {
      uv.setXY(i, z * tileScale, y * tileScale);
    } else {
      uv.setXY(i, x * tileScale, y * tileScale);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Merges multiple BufferGeometries (positions, normals, uvs, vertex colors) into 1 draw call.
 */
function mergeTexturedGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  for (const g of nonIndexed) totalVerts += g.attributes.position!.count;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i]!;
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const u = g.attributes.uv as THREE.BufferAttribute | undefined;
    const c = g.attributes.color as THREE.BufferAttribute | undefined;
    for (let v = 0; v < p.count; v++) {
      const k3 = (offset + v) * 3;
      const k2 = (offset + v) * 2;
      positions[k3] = p.getX(v);
      positions[k3 + 1] = p.getY(v);
      positions[k3 + 2] = p.getZ(v);
      normals[k3] = n.getX(v);
      normals[k3 + 1] = n.getY(v);
      normals[k3 + 2] = n.getZ(v);
      uvs[k2] = u ? u.getX(v) : 0;
      uvs[k2 + 1] = u ? u.getY(v) : 0;
      colors[k3] = c ? c.getX(v) : 1;
      colors[k3 + 1] = c ? c.getY(v) : 1;
      colors[k3 + 2] = c ? c.getZ(v) : 1;
    }
    offset += p.count;
    if (g !== parts[i]) g.dispose();
  }
  for (const g of parts) g.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return merged;
}

/**
 * Creates a sculpted, weathered rock boulder via deterministic multi-octave vertex displacement.
 */
function createSculptedBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n1 = Math.sin(x * 2.6 + y * 1.9) * Math.cos(z * 2.3 - x * 1.4);
    const n2 = Math.sin(x * 5.2 - z * 4.8 + y * 3.1) * 0.35;
    const scale = 0.86 + n1 * 0.16 + n2 * 0.08;
    // Flatten bottom slightly so boulders sit naturally in the water/sandstone.
    const ySquash = y < 0 ? 0.65 : 0.92;
    pos.setXYZ(i, x * scale, y * scale * ySquash, z * scale);
  }
  geo.computeVertexNormals();
  return applyStoneVertexColors(geo, '#5c665d', '#b8a888', 0.06);
}

/**
 * Builds a real sculpted curved stone archway (ExtrudeGeometry with semicircular vault + bevels!).
 */
function createCurvedArchwayGeometry(): THREE.BufferGeometry {
  const outerW = 2.35;
  const innerW = 1.42;
  const wallH = 4.65;
  const archSpringY = 2.25;

  const shape = new THREE.Shape();
  shape.moveTo(-outerW, 0);
  shape.lineTo(-outerW, wallH);
  shape.lineTo(outerW, wallH);
  shape.lineTo(outerW, 0);
  shape.lineTo(innerW, 0);
  shape.lineTo(innerW, archSpringY);
  shape.absarc(0, archSpringY, innerW, 0, Math.PI, false);
  shape.lineTo(-innerW, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.05,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.08,
    bevelSegments: 2,
    curveSegments: 16,
  });
  geo.translate(0, 0, -0.525);
  // Normalize UV scale so stone texture tiles crisply across the extruded arch.
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 0.25, uv.getY(i) * 0.25);
  }
  return applyStoneVertexColors(geo, '#887b64', '#e3d2b0', 0.04);
}

/**
 * Builds a lush stylized cluster of 3 curved tropical coastal fern/moss fronds (1 instanced draw call!).
 */
function createFoliageTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + 0.3;
    const leaf = new THREE.ConeGeometry(0.18, 0.72, 4);
    leaf.scale(1.0, 1.0, 0.32);
    leaf.rotateX(0.62);
    leaf.rotateY(angle);
    leaf.translate(Math.sin(angle) * 0.18, 0.22, Math.cos(angle) * 0.18);
    applyStoneVertexColors(leaf, '#1e6e48', '#5ec962', 0.05);
    parts.push(leaf.index ? leaf.toNonIndexed() : leaf);
  }

  let total = 0;
  for (const p of parts) total += p.attributes.position!.count;
  const posArr = new Float32Array(total * 3);
  const normArr = new Float32Array(total * 3);
  const colArr = new Float32Array(total * 3);
  let off = 0;
  for (const p of parts) {
    if (!p.attributes.normal) p.computeVertexNormals();
    const pa = p.attributes.position as THREE.BufferAttribute;
    const na = p.attributes.normal as THREE.BufferAttribute;
    const ca = p.attributes.color as THREE.BufferAttribute;
    for (let v = 0; v < pa.count; v++) {
      const k = (off + v) * 3;
      posArr[k] = pa.getX(v);
      posArr[k + 1] = pa.getY(v);
      posArr[k + 2] = pa.getZ(v);
      normArr[k] = na.getX(v);
      normArr[k + 1] = na.getY(v);
      normArr[k + 2] = na.getZ(v);
      colArr[k] = ca.getX(v);
      colArr[k + 1] = ca.getY(v);
      colArr[k + 2] = ca.getZ(v);
    }
    off += pa.count;
    p.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  return merged;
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
  prismMat: THREE.MeshStandardMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  leyLineMat: THREE.MeshBasicMaterial;
}

export interface ObeliskVisual {
  id: number;
  orbMesh: THREE.Mesh;
  orbMat: THREE.MeshStandardMaterial;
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

function createFloorGlyphTexture(kind: FloorGlyphKind): THREE.CanvasTexture {
  const size = 192;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const c = size * 0.5;
    ctx.strokeStyle = '#e0fff9';
    ctx.fillStyle = '#ffeb99';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (kind === 'move') {
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(c, c, 32, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(c + Math.cos(a) * 44, c + Math.sin(a) * 44);
        ctx.lineTo(c + Math.cos(a) * 76, c + Math.sin(a) * 76);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(c + Math.cos(a) * 76, c + Math.sin(a) * 76, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'pulse') {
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
    float edgeFade = pow(sin(vUv.x * 3.14159265), 1.8);
    float alpha = verticalFade * edgeFade * uOpacity;
    gl_FragColor = vec4(1.0, 0.93, 0.72, alpha);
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
    float foam = smoothstep(0.58, 0.96, spiral) * ring;
    float alpha = ring * (0.3 + foam * 0.58) * (0.76 + uReveal * 0.4);
    vec3 col = mix(vec3(0.03, 0.24, 0.36), vec3(0.92, 1.0, 0.98), foam * (0.72 + uReveal * 0.28));
    gl_FragColor = vec4(col, alpha);
  }
`;

export function buildChamberVisuals(
  room: RoomLayout,
  shared: SanctumSharedUniforms,
  stonePBR: StonePBRTextures,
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

  // True PBR Sandstone Material (albedo + tangent normal + roughness + IBL sky reflections!).
  const stoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: stonePBR.map,
      normalMap: stonePBR.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: stonePBR.roughnessMap,
      roughness: 0.88,
      metalness: 0.05,
      vertexColors: true,
    }),
  );

  // Polished pirate brass material (gleams with tropical sky IBL!).
  const brassMat = trackMat(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.26,
      metalness: 0.82,
    }),
  );

  // Lush coastal foliage material.
  const foliageMat = trackMat(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.65,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
  );

  // Glowing stone ley-line conduits running from every objective straight to the north archway.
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
        toneMapped: false,
      }),
    );
    const ribbon = new THREE.Mesh(leyLineGeo, mat);
    ribbon.position.set((fromX + room.exitX) * 0.5, 0.35, (fromZ + room.exitZ) * 0.5);
    ribbon.scale.set(1, 1, len);
    ribbon.rotation.y = Math.atan2(dx, dz);
    ribbon.renderOrder = 3;
    group.add(ribbon);
    return mat;
  };

  // Sandy coral seabed basin floor (receives shadows & shines through translucent water).
  const floorGeo = trackGeo(
    applyStoneVertexColors(
      new THREE.BoxGeometry(room.width + 6.0, 0.6, room.depth + 6.0, 4, 1, 4),
      '#246e78',
      '#68b8b0',
      0.05,
    ),
  );
  const floorMesh = new THREE.Mesh(floorGeo, stoneMat);
  floorMesh.position.set(0, -0.34, 0);
  floorMesh.receiveShadow = true;
  group.add(floorMesh);

  // Stepped sandstone courtyard terraces merged with true world-space UVs (zero brick stretching, 1 draw call!).
  if (room.steps.length > 0) {
    const stepParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < room.steps.length; i++) {
      const s = room.steps[i]!;
      const sx = s.maxX - s.minX;
      const sz = s.maxZ - s.minZ;
      const sy = s.elevation + 0.04;
      const g = applyStoneVertexColors(
        createWorldUVBox(sx, sy, sz, 0.25),
        '#75634b',
        '#d6c39c',
        0.04,
      );
      g.translate((s.minX + s.maxX) * 0.5, s.elevation * 0.5 - 0.02, (s.minZ + s.maxZ) * 0.5);
      stepParts.push(g);
    }
    const mergedStepsGeo = trackGeo(mergeTexturedGeometries(stepParts));
    const stepMesh = new THREE.Mesh(mergedStepsGeo, stoneMat);
    stepMesh.castShadow = true;
    stepMesh.receiveShadow = true;
    group.add(stepMesh);
  }

  // Perimeter weathered sandstone temple walls merged with true world-space UVs (1 draw call, zero stretching!).
  const wallHeight = 3.8;
  const wallThickness = 0.9;
  const wallSegments: { x: number; z: number; sx: number; sz: number; h: number }[] = [
    { x: -room.halfWidth - 0.25, z: 0, sx: wallThickness, sz: room.depth + 1.4, h: wallHeight },
    { x: room.halfWidth + 0.25, z: 0, sx: wallThickness, sz: room.depth + 1.4, h: wallHeight },
    { x: 0, z: room.halfDepth + 0.45, sx: room.width + 1.4, sz: wallThickness, h: 0.68 },
    {
      x: -(room.halfWidth + 2.2) * 0.5,
      z: -room.halfDepth - 0.25,
      sx: room.halfWidth - 2.0,
      sz: wallThickness,
      h: wallHeight,
    },
    {
      x: (room.halfWidth + 2.2) * 0.5,
      z: -room.halfDepth - 0.25,
      sx: room.halfWidth - 2.0,
      sz: wallThickness,
      h: wallHeight,
    },
  ];

  const wallParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < wallSegments.length; i++) {
    const seg = wallSegments[i]!;
    const g = applyStoneVertexColors(
      createWorldUVBox(seg.sx, seg.h, seg.sz, 0.24),
      '#615646',
      '#bfa982',
      0.05,
    );
    g.translate(seg.x, seg.h * 0.5 - 0.2, seg.z);
    wallParts.push(g);
  }
  const mergedWallGeo = trackGeo(mergeTexturedGeometries(wallParts));
  const wallMesh = new THREE.Mesh(mergedWallGeo, stoneMat);
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  group.add(wallMesh);

  // Instanced fluted sandstone columns + carved capitals (shadow-casting!).
  if (room.pillars.length > 0) {
    const pillarGeo = trackGeo(
      applyStoneVertexColors(
        new THREE.CylinderGeometry(0.84, 1.0, 1.0, 10),
        '#7d715d',
        '#dfd0ae',
        0.05,
      ),
    );
    const pillarInst = new THREE.InstancedMesh(pillarGeo, stoneMat, room.pillars.length);
    pillarInst.castShadow = true;
    pillarInst.receiveShadow = true;

    const capGeo = trackGeo(
      applyStoneVertexColors(new THREE.BoxGeometry(2.15, 0.36, 2.15), '#8c7e66', '#ebdcb8', 0.04),
    );
    const capInst = new THREE.InstancedMesh(capGeo, stoneMat, room.pillars.length);
    capInst.castShadow = true;
    capInst.receiveShadow = true;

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

  // Sculpted organic sea-grotto boulders nestled along corners & walls (1 instanced draw call!).
  const boulderGeo = trackGeo(createSculptedBoulderGeometry());
  const boulderSpots: [number, number, number, number][] = [
    [-room.halfWidth + 0.55, -room.halfDepth + 0.7, 1.25, 0.9],
    [room.halfWidth - 0.55, -room.halfDepth + 0.7, 1.35, 1.0],
    [-room.halfWidth + 0.45, room.halfDepth - 0.8, 1.1, 0.75],
    [room.halfWidth - 0.45, room.halfDepth - 0.8, 1.2, 0.85],
    [-room.halfWidth + 0.35, 0.8, 0.95, 0.65],
    [room.halfWidth - 0.35, -1.1, 1.05, 0.7],
  ];
  const boulderInst = new THREE.InstancedMesh(boulderGeo, stoneMat, boulderSpots.length);
  boulderInst.castShadow = true;
  boulderInst.receiveShadow = true;
  const bldDummy = new THREE.Object3D();
  for (let i = 0; i < boulderSpots.length; i++) {
    const [bx, bz, sx, sy] = boulderSpots[i]!;
    bldDummy.position.set(bx, sy * 0.35, bz);
    bldDummy.rotation.set(i * 0.4, i * 1.15, i * 0.25);
    bldDummy.scale.set(sx, sy, sx * 0.9);
    bldDummy.updateMatrix();
    boulderInst.setMatrixAt(i, bldDummy.matrix);
  }
  boulderInst.instanceMatrix.needsUpdate = true;
  group.add(boulderInst);

  // Lush coastal sea-fern & moss tufts around boulders, steps, and archway (1 instanced draw call!).
  const foliageGeo = trackGeo(createFoliageTuftGeometry());
  const tuftCoords: [number, number, number][] = [
    [-room.halfWidth + 1.0, 0.45, -room.halfDepth + 1.1],
    [room.halfWidth - 1.0, 0.45, -room.halfDepth + 1.1],
    [-2.4, 0.36, room.halfDepth - 3.3],
    [2.4, 0.36, room.halfDepth - 3.3],
    [-2.5, 0.38, -room.halfDepth + 2.7],
    [2.5, 0.38, -room.halfDepth + 2.7],
    [-room.halfWidth + 0.9, 0.3, 1.1],
    [room.halfWidth - 0.9, 0.3, -0.9],
  ];
  const foliageInst = new THREE.InstancedMesh(foliageGeo, foliageMat, tuftCoords.length);
  foliageInst.castShadow = true;
  const fDummy = new THREE.Object3D();
  for (let i = 0; i < tuftCoords.length; i++) {
    const [fx, fy, fz] = tuftCoords[i]!;
    fDummy.position.set(fx, fy, fz);
    fDummy.rotation.set(0, i * 1.3, 0);
    fDummy.scale.setScalar(0.85 + (i % 3) * 0.22);
    fDummy.updateMatrix();
    foliageInst.setMatrixAt(i, fDummy.matrix);
  }
  foliageInst.instanceMatrix.needsUpdate = true;
  group.add(foliageInst);

  // Real Sculpted Curved Stone Archway at North Exit!
  const curvedArchGeo = trackGeo(createCurvedArchwayGeometry());
  const archMesh = new THREE.Mesh(curvedArchGeo, stoneMat);
  archMesh.position.set(room.exitX, -0.05, room.exitZ - 0.65);
  archMesh.castShadow = true;
  archMesh.receiveShadow = true;
  group.add(archMesh);

  const portcullisGeo = trackGeo(
    applyStoneVertexColors(new THREE.BoxGeometry(2.85, 3.6, 0.34), '#3d5058', '#83918c', 0.05),
  );
  const doorPortcullis = new THREE.Mesh(portcullisGeo, stoneMat);
  doorPortcullis.position.set(room.exitX, 1.8, room.exitZ - 0.65);
  doorPortcullis.castShadow = true;
  doorPortcullis.receiveShadow = true;
  group.add(doorPortcullis);

  // Archway carved sea-runes (HDR toneMapped:false so they bloom brightly when unlocked!).
  const archRuneGeo = trackGeo(new THREE.OctahedronGeometry(0.2, 0));
  const doorRuneMat = trackMat(
    new THREE.MeshBasicMaterial({ color: '#2b7a85', toneMapped: false }),
  );
  const doorRuneInst = new THREE.InstancedMesh(archRuneGeo, doorRuneMat, 4);
  const drDummy = new THREE.Object3D();
  for (let i = 0; i < 4; i++) {
    const side = i < 2 ? -1 : 1;
    const row = i % 2;
    drDummy.position.set(room.exitX + side * 1.85, 1.35 + row * 1.25, room.exitZ - 0.02);
    drDummy.scale.set(0.95, 1.5, 0.55);
    drDummy.updateMatrix();
    doorRuneInst.setMatrixAt(i, drDummy.matrix);
  }
  doorRuneInst.instanceMatrix.needsUpdate = true;
  group.add(doorRuneInst);
  const doorRunes: THREE.MeshBasicMaterial[] = [doorRuneMat];

  const beaconGeo = trackGeo(new THREE.PlaneGeometry(2.7, 3.8));
  const doorBeaconMaterial = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.5, 1.9, 1.65),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const doorBeacon = new THREE.Mesh(beaconGeo, doorBeaconMaterial);
  doorBeacon.position.set(room.exitX, 1.9, room.exitZ - 0.72);
  doorBeacon.visible = false;
  group.add(doorBeacon);

  // Carved Stone Rune Shrines.
  const shrines: ShrineVisual[] = [];
  const plinthGeo = trackGeo(
    applyStoneVertexColors(
      new THREE.CylinderGeometry(1.38, 1.6, 0.38, 8),
      '#7d705c',
      '#e5d5b3',
      0.05,
    ),
  );
  const runeShardGeo = trackGeo(new THREE.OctahedronGeometry(0.18, 0));
  const shrineCoreGeo = trackGeo(new THREE.RingGeometry(0.42, 0.68, 20));
  shrineCoreGeo.rotateX(-Math.PI / 2);

  for (let i = 0; i < room.shrines.length; i++) {
    const s = room.shrines[i]!;
    const plinth = new THREE.Mesh(plinthGeo, stoneMat);
    plinth.position.set(s.x, 0.22, s.z);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);

    const runeMeshes: THREE.Mesh[] = [];
    const runeMaterials: THREE.MeshBasicMaterial[] = [];
    for (let r = 0; r < s.totalRunes; r++) {
      const angle = (r / s.totalRunes) * Math.PI * 2 + Math.PI * 0.25;
      const rMat = trackMat(new THREE.MeshBasicMaterial({ color: '#2b7a85', toneMapped: false }));
      const shard = new THREE.Mesh(runeShardGeo, rMat);
      shard.position.set(s.x + Math.cos(angle) * 1.02, 0.62, s.z + Math.sin(angle) * 1.02);
      group.add(shard);
      runeMeshes.push(shard);
      runeMaterials.push(rMat);
    }

    const coreMaterial = trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.35, 1.6, 1.45),
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const coreGlow = new THREE.Mesh(shrineCoreGeo, coreMaterial);
    coreGlow.position.set(s.x, 0.44, s.z);
    group.add(coreGlow);

    const leyLineMat = createLeyLine(s.x, s.z);
    shrines.push({ id: s.id, runeMeshes, runeMaterials, coreGlow, coreMaterial, leyLineMat });
  }

  // Resonance Crystals (glossy PBR + HDR emissive bloom!).
  const crystals: CrystalVisual[] = [];
  if (room.crystals.length > 0) {
    const pedGeo = trackGeo(
      applyStoneVertexColors(
        new THREE.CylinderGeometry(0.42, 0.6, 0.54, 8),
        '#6e6250',
        '#d9c6a3',
        0.05,
      ),
    );
    const pedInst = new THREE.InstancedMesh(pedGeo, stoneMat, room.crystals.length);
    pedInst.castShadow = true;
    pedInst.receiveShadow = true;
    const cDummy = new THREE.Object3D();

    const prismGeo = trackGeo(new THREE.OctahedronGeometry(0.42, 0));
    const cRingGeo = trackGeo(new THREE.RingGeometry(0.76, 0.96, 20));
    cRingGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < room.crystals.length; i++) {
      const c = room.crystals[i]!;
      cDummy.position.set(c.x, 0.4, c.z);
      cDummy.updateMatrix();
      pedInst.setMatrixAt(i, cDummy.matrix);

      const prismMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: '#52e0ff',
          emissive: '#1fa8cc',
          emissiveIntensity: 0.9,
          roughness: 0.14,
          metalness: 0.2,
          toneMapped: false,
        }),
      );
      const prismMesh = new THREE.Mesh(prismGeo, prismMat);
      prismMesh.position.set(c.x, 1.32, c.z);
      prismMesh.scale.set(0.75, 1.55, 0.75);
      prismMesh.castShadow = true;
      group.add(prismMesh);

      const ringMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: '#62eaff',
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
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

  // Sun Obelisks (carved sandstone spire + glossy sun orb that blooms when charged!).
  const obelisks: ObeliskVisual[] = [];
  if (room.obelisks.length > 0) {
    const obPillarGeo = trackGeo(
      applyStoneVertexColors(
        new THREE.CylinderGeometry(0.28, 0.52, 2.2, 6),
        '#7d6f58',
        '#e5d2a6',
        0.05,
      ),
    );
    const obInst = new THREE.InstancedMesh(obPillarGeo, stoneMat, room.obelisks.length);
    obInst.castShadow = true;
    obInst.receiveShadow = true;
    const oDummy = new THREE.Object3D();

    const orbGeo = trackGeo(new THREE.SphereGeometry(0.36, 14, 12));
    const oRingGeo = trackGeo(new THREE.RingGeometry(1.15, 1.42, 24));
    oRingGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < room.obelisks.length; i++) {
      const o = room.obelisks[i]!;
      oDummy.position.set(o.x, 1.2, o.z);
      oDummy.updateMatrix();
      obInst.setMatrixAt(i, oDummy.matrix);

      const orbMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: '#889fa3',
          emissive: '#38464a',
          emissiveIntensity: 0.5,
          roughness: 0.2,
          metalness: 0.6,
          toneMapped: false,
        }),
      );
      const orbMesh = new THREE.Mesh(orbGeo, orbMat);
      orbMesh.position.set(o.x, 2.55, o.z);
      orbMesh.castShadow = true;
      group.add(orbMesh);

      const ringMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: '#ffcf66',
          transparent: true,
          opacity: 0.35,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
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

  // Diegetic Carved Floor Onboarding Glyphs.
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

  // Ornate Polished-Brass Pirate Fire-Bowl Braziers (HDR flames bloom cleanly!).
  const braziers: BrazierVisual[] = [];
  if (room.braziers.length > 0) {
    const brazierBaseGeo = trackGeo(
      applyStoneVertexColors(
        new THREE.CylinderGeometry(0.48, 0.22, 0.78, 10),
        '#4f3312',
        '#b87d24',
        0.04,
      ),
    );
    const brazierBaseInst = new THREE.InstancedMesh(brazierBaseGeo, brassMat, room.braziers.length);
    brazierBaseInst.castShadow = true;
    brazierBaseInst.receiveShadow = true;
    const bDummy = new THREE.Object3D();

    const brazierFlameGeo = trackGeo(new THREE.ConeGeometry(0.24, 0.56, 7));
    const brazierHaloGeo = trackGeo(new THREE.SphereGeometry(0.38, 10, 8));
    // HDR > 1.0 orange-gold triggers lush soft bloom!
    const brazierFlameMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.2, 1.45, 0.45),
        toneMapped: false,
      }),
    );
    const brazierHaloMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ff9632',
        transparent: true,
        opacity: 0.22,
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

  // Warm golden grotto sunbeams (1 instanced draw call).
  const shaftGeo = trackGeo(new THREE.CylinderGeometry(1.15, 2.75, 10.5, 12, 1, true));
  const shaftMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: LIGHT_SHAFT_VERTEX,
      fragmentShader: LIGHT_SHAFT_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uOpacity: { value: 0.14 },
      },
    }),
  );

  const shaftPositions: [number, number, number][] = [
    [-2.8, 4.4, -2.5],
    [3.1, 4.4, 1.2],
    [0.0, 4.6, room.exitZ + 0.6],
  ];
  const shaftInst = new THREE.InstancedMesh(shaftGeo, shaftMat, shaftPositions.length);
  const shaftDummy = new THREE.Object3D();
  for (let i = 0; i < shaftPositions.length; i++) {
    const [sx, sy, sz] = shaftPositions[i]!;
    shaftDummy.position.set(sx, sy, sz);
    shaftDummy.rotation.set(0.12, 0, -0.22);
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
