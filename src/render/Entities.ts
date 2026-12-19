import * as THREE from 'three';
import type { EnemyArchetype, GameEvent } from '../game/Events.ts';
import type { WorldState } from '../game/State.ts';
import {
  applyStoneVertexColors,
  createSanctumMaterial,
  type SanctumSharedUniforms,
} from './Assets.ts';

const PARTICLE_POOL_SIZE = 72;
const RAIN_COUNT = 120;
const MAX_ORBITALS = 8;

interface PooledParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  scale: number;
  color: THREE.Color;
}

interface EnemyVisual {
  id: number;
  archetype: EnemyArchetype;
  group: THREE.Group;
  material: THREE.ShaderMaterial;
  eyeMaterial: THREE.MeshBasicMaterial;
  telegraphRing: THREE.Mesh;
  telegraphRingMat: THREE.MeshBasicMaterial;
}

const HALO_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const HALO_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float center = pow(max(dot(normalize(vNormal), normalize(vViewDir)), 0.0), 2.5);
    gl_FragColor = vec4(uColor, center * uOpacity);
  }
`;

/**
 * Merges multiple non-indexed vertex-colored geometries into a single BufferGeometry
 * so rich stylized multi-part silhouettes cost only 1 draw call!
 */
function mergeVertexColoredGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    totalVerts += nonIndexed[i]!.attributes.position!.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i]!;
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position as THREE.BufferAttribute;
    const norm = g.attributes.normal as THREE.BufferAttribute;
    const col = g.attributes.color as THREE.BufferAttribute | undefined;

    for (let v = 0; v < pos.count; v++) {
      const idx = (offset + v) * 3;
      positions[idx] = pos.getX(v);
      positions[idx + 1] = pos.getY(v);
      positions[idx + 2] = pos.getZ(v);

      normals[idx] = norm.getX(v);
      normals[idx + 1] = norm.getY(v);
      normals[idx + 2] = norm.getZ(v);

      if (col) {
        colors[idx] = col.getX(v);
        colors[idx + 1] = col.getY(v);
        colors[idx + 2] = col.getZ(v);
      } else {
        colors[idx] = 0.8;
        colors[idx + 1] = 0.8;
        colors[idx + 2] = 0.8;
      }
    }
    offset += pos.count;
    if (g !== parts[i]) g.dispose();
  }

  for (let i = 0; i < parts.length; i++) {
    parts[i]!.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return merged;
}

/**
 * Builds a stylized Sea-of-Thieves-inspired Corsair Lantern-Bearer silhouette
 * merged into a single rich vertex-colored mesh (coat, gold sash, leather mantle,
 * head, and jaunty brimmed explorer hat = 1 draw call!).
 */
function buildCorsairCharacterGeometry(): THREE.BufferGeometry {
  // Flared sea-teal & navy adventurer greatcoat
  const coat = applyStoneVertexColors(
    new THREE.CylinderGeometry(0.24, 0.48, 1.05, 10),
    '#1f4f66',
    '#347894',
    0.03,
  );
  coat.translate(0, 0.56, 0);

  // Warm crimson-gold waist sash
  const sash = applyStoneVertexColors(
    new THREE.CylinderGeometry(0.29, 0.31, 0.16, 10),
    '#b53b32',
    '#e35d42',
    0.02,
  );
  sash.translate(0, 0.84, 0);

  // Weathered leather shoulder mantle & collar
  const mantle = applyStoneVertexColors(
    new THREE.CylinderGeometry(0.22, 0.42, 0.34, 10),
    '#6b4428',
    '#a36c42',
    0.03,
  );
  mantle.translate(0, 1.12, 0);

  // Head
  const head = applyStoneVertexColors(
    new THREE.SphereGeometry(0.22, 10, 8),
    '#c79572',
    '#e6b995',
    0.02,
  );
  head.translate(0, 1.44, 0);

  // Broad-brimmed explorer/corsair hat brim
  const hatBrim = applyStoneVertexColors(
    new THREE.CylinderGeometry(0.46, 0.50, 0.06, 9),
    '#3a2a24',
    '#5e4335',
    0.03,
  );
  hatBrim.rotateX(-0.12);
  hatBrim.translate(0, 1.60, -0.02);

  // Hat crown + golden band
  const hatBand = applyStoneVertexColors(
    new THREE.CylinderGeometry(0.24, 0.26, 0.08, 9),
    '#c98f28',
    '#ffd166',
    0.02,
  );
  hatBand.rotateX(-0.12);
  hatBand.translate(0, 1.66, -0.03);

  const hatCrown = applyStoneVertexColors(
    new THREE.CylinderGeometry(0.18, 0.25, 0.24, 9),
    '#423029',
    '#6b4e3e',
    0.03,
  );
  hatCrown.rotateX(-0.12);
  hatCrown.translate(0, 1.78, -0.04);

  // Outstretched right arm holding the brass lantern
  const arm = applyStoneVertexColors(
    new THREE.CylinderGeometry(0.08, 0.10, 0.48, 6),
    '#2a627a',
    '#3d819e',
    0.02,
  );
  arm.rotateZ(-0.65);
  arm.rotateX(0.45);
  arm.translate(0.28, 1.08, -0.18);

  return mergeVertexColoredGeometries([
    coat,
    sash,
    mantle,
    head,
    hatBrim,
    hatBand,
    hatCrown,
    arm,
  ]);
}

/**
 * Builds a stylized Coral-Crusted Reef Stalker (Lurker) in 1 draw call:
 * sculpted carapace, jaw snout, and jagged luminous coral dorsal crest.
 */
function buildReefStalkerGeometry(): THREE.BufferGeometry {
  const torso = applyStoneVertexColors(
    new THREE.DodecahedronGeometry(0.46, 0),
    '#1b4c5e',
    '#328594',
    0.05,
  );
  torso.scale(1.05, 0.68, 1.38);
  torso.translate(0, 0.42, 0);

  // Armored forward brow / snout
  const snout = applyStoneVertexColors(
    new THREE.ConeGeometry(0.32, 0.52, 6),
    '#215a6e',
    '#439fa8',
    0.04,
  );
  snout.rotateX(Math.PI * 0.5);
  snout.translate(0, 0.38, 0.62);

  // Vibrant coral-orange jagged dorsal fin spines (pops against turquoise water!)
  const spineA = applyStoneVertexColors(
    new THREE.ConeGeometry(0.14, 0.42, 5),
    '#d9483b',
    '#ff8855',
    0.04,
  );
  spineA.rotateX(-0.28);
  spineA.translate(0, 0.78, 0.12);

  const spineB = applyStoneVertexColors(
    new THREE.ConeGeometry(0.12, 0.36, 5),
    '#cc3c38',
    '#ff7448',
    0.04,
  );
  spineB.rotateX(-0.42);
  spineB.translate(0, 0.72, -0.25);

  const tailFin = applyStoneVertexColors(
    new THREE.ConeGeometry(0.22, 0.48, 5),
    '#184556',
    '#ff704a',
    0.04,
  );
  tailFin.rotateX(-Math.PI * 0.55);
  tailFin.translate(0, 0.36, -0.68);

  return mergeVertexColoredGeometries([torso, snout, spineA, spineB, tailFin]);
}

/**
 * Builds a Sea-of-Thieves-inspired Cursed Spectral Phantom (Wraith) in 1 draw call:
 * floating tattered sea-emerald coat, ghostly shoulders, and cursed captain crown.
 */
function buildSpectralWraithGeometry(): THREE.BufferGeometry {
  const cloak = applyStoneVertexColors(
    new THREE.ConeGeometry(0.46, 1.48, 8),
    '#155e59',
    '#34c9a8',
    0.05,
  );
  cloak.translate(0, 0.85, 0);

  const shoulders = applyStoneVertexColors(
    new THREE.BoxGeometry(0.86, 0.24, 0.34),
    '#1b786c',
    '#52f0c8',
    0.04,
  );
  shoulders.translate(0, 1.38, 0);

  const skull = applyStoneVertexColors(
    new THREE.DodecahedronGeometry(0.24, 0),
    '#7cfce0',
    '#d8fff5',
    0.03,
  );
  skull.translate(0, 1.66, 0.04);

  // Floating cursed captain tricorn/crown crest
  const crown = applyStoneVertexColors(
    new THREE.CylinderGeometry(0.36, 0.26, 0.22, 5),
    '#1c454a',
    '#4be0c0',
    0.04,
  );
  crown.translate(0, 1.90, 0);

  return mergeVertexColoredGeometries([cloak, shoulders, skull, crown]);
}

/**
 * Renders the Corsair lantern-bearer, brass lantern flame, upgrade orbitals,
 * Reef Stalker & Spectral Wraith enemies, lantern pulse shockwave,
 * camera-safe storm spray/rain, and a zero-allocation splash/ember particle pool.
 */
export class EntityRenderer {
  readonly group = new THREE.Group();
  private readonly shared: SanctumSharedUniforms;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  // Player meshes
  private readonly playerGroup = new THREE.Group();
  private readonly characterMesh: THREE.Mesh;
  private readonly lanternPivot = new THREE.Group();
  private readonly flameCore: THREE.Mesh;
  private readonly flameCoreMat: THREE.MeshBasicMaterial;
  private readonly flameHalo: THREE.Mesh;
  private readonly flameHaloMat: THREE.ShaderMaterial;
  private readonly contactShadow: THREE.Mesh;
  private readonly dashWakeRing: THREE.Mesh;
  private readonly dashWakeMat: THREE.MeshBasicMaterial;
  private dashWakeAge = 10;

  // Diegetic color-coded upgrade orbitals around lantern (instanced = 1 draw call!)
  private readonly orbitalInst: THREE.InstancedMesh;
  private readonly orbitalColors: THREE.Color[] = [];

  // Lantern pulse wave ring
  private readonly pulseWave: THREE.Mesh;
  private readonly pulseWaveMat: THREE.MeshBasicMaterial;

  // Enemies keyed by entity id
  private readonly enemyMap = new Map<number, EnemyVisual>();
  private readonly lurkerGeo: THREE.BufferGeometry;
  private readonly wraithGeo: THREE.BufferGeometry;
  private readonly enemyEyeGeo: THREE.BufferGeometry;
  private readonly enemyRingGeo: THREE.BufferGeometry;
  private readonly shadowDiscGeo: THREE.BufferGeometry;
  private readonly shadowDiscMat: THREE.MeshBasicMaterial;

  // Instanced rain & pooled particles (2 draw calls total!)
  private readonly rainMesh: THREE.InstancedMesh;
  private readonly rainMat: THREE.MeshBasicMaterial;
  private readonly rainSeeds: Float32Array;
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particles: PooledParticle[];
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly warmGold = new THREE.Color('#ffca58');
  private readonly emberRed = new THREE.Color('#ff4522');
  private readonly stunTint = new THREE.Color('#80f4ff');
  private readonly lurkerRim = new THREE.Color('#66f2df');
  private readonly wraithRim = new THREE.Color('#64ffda');
  private readonly telegraphRim = new THREE.Color('#ff3e2e');

  constructor(shared: SanctumSharedUniforms) {
    this.shared = shared;

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.materials.push(m);
      return m;
    };

    // --- Corsair Lantern-Bearer ---
    const characterMat = trackMat(
      createSanctumMaterial(shared, {
        rimColor: '#ffe099',
        rimStrength: 0.55,
        useStoneTexture: false,
      }),
    );

    const charGeo = trackGeo(buildCorsairCharacterGeometry());
    this.characterMesh = new THREE.Mesh(charGeo, characterMat);
    this.playerGroup.add(this.characterMesh);

    // Ornate brass pirate lantern & multi-layered warm flame.
    this.lanternPivot.position.set(0.42, 1.06, -0.38);

    const lanternFrameGeo = trackGeo(
      mergeVertexColoredGeometries([
        (() => {
          const cap = applyStoneVertexColors(
            new THREE.ConeGeometry(0.15, 0.12, 6),
            '#a87624',
            '#ffd266',
            0.03,
          );
          cap.translate(0, 0.16, 0);
          return cap;
        })(),
        (() => {
          const base = applyStoneVertexColors(
            new THREE.CylinderGeometry(0.12, 0.14, 0.08, 6),
            '#8f601d',
            '#e8b146',
            0.03,
          );
          base.translate(0, -0.14, 0);
          return base;
        })(),
      ]),
    );
    const lanternFrame = new THREE.Mesh(lanternFrameGeo, characterMat);
    this.lanternPivot.add(lanternFrame);

    const flameGeo = trackGeo(new THREE.OctahedronGeometry(0.13, 1));
    this.flameCoreMat = trackMat(new THREE.MeshBasicMaterial({ color: '#fff3c4' }));
    this.flameCore = new THREE.Mesh(flameGeo, this.flameCoreMat);
    this.lanternPivot.add(this.flameCore);

    const haloGeo = trackGeo(new THREE.SphereGeometry(0.68, 16, 12));
    this.flameHaloMat = trackMat(
      new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX_SHADER,
        fragmentShader: HALO_FRAGMENT_SHADER,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        uniforms: {
          uColor: { value: new THREE.Color('#ffbe4a') },
          uOpacity: { value: 0.72 },
        },
      }),
    );
    this.flameHalo = new THREE.Mesh(haloGeo, this.flameHaloMat);
    this.lanternPivot.add(this.flameHalo);

    this.playerGroup.add(this.lanternPivot);

    // Diegetic color-coded upgrade orbitals (1 instanced draw call instead of 8!).
    const orbGeo = trackGeo(new THREE.OctahedronGeometry(0.068, 0));
    const orbMat = trackMat(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    this.orbitalInst = new THREE.InstancedMesh(orbGeo, orbMat, MAX_ORBITALS);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < MAX_ORBITALS; i++) {
      this.orbitalInst.setMatrixAt(i, this.dummy.matrix);
      this.orbitalInst.setColorAt(i, this.warmGold);
    }
    this.orbitalInst.instanceMatrix.needsUpdate = true;
    this.orbitalInst.visible = false;
    this.playerGroup.add(this.orbitalInst);

    // Contact shadow blob (warm deep teal shadow, zero shadow-map GPU cost).
    this.shadowDiscGeo = trackGeo(new THREE.CircleGeometry(0.56, 14));
    this.shadowDiscGeo.rotateX(-Math.PI / 2);
    this.shadowDiscMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#082430',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );
    this.contactShadow = new THREE.Mesh(this.shadowDiscGeo, this.shadowDiscMat);
    this.contactShadow.position.y = 0.04;
    this.playerGroup.add(this.contactShadow);

    // Dash recharge wake sheen ring.
    const wakeGeo = trackGeo(new THREE.RingGeometry(0.35, 0.54, 20));
    wakeGeo.rotateX(-Math.PI / 2);
    this.dashWakeMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#fff0b3',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.dashWakeRing = new THREE.Mesh(wakeGeo, this.dashWakeMat);
    this.dashWakeRing.position.y = 0.25;
    this.dashWakeRing.visible = false;
    this.playerGroup.add(this.dashWakeRing);

    this.group.add(this.playerGroup);

    // Lantern pulse expanding shockwave.
    const pulseGeo = trackGeo(new THREE.RingGeometry(0.68, 1.0, 28));
    pulseGeo.rotateX(-Math.PI / 2);
    this.pulseWaveMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffe08a',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.pulseWave = new THREE.Mesh(pulseGeo, this.pulseWaveMat);
    this.pulseWave.visible = false;
    this.group.add(this.pulseWave);

    // Merged stylized enemy geometries (1 body mesh per enemy!).
    this.lurkerGeo = trackGeo(buildReefStalkerGeometry());
    this.wraithGeo = trackGeo(buildSpectralWraithGeometry());
    this.enemyEyeGeo = trackGeo(new THREE.SphereGeometry(0.08, 6, 6));
    this.enemyRingGeo = trackGeo(new THREE.RingGeometry(0.64, 0.84, 24));
    this.enemyRingGeo.rotateX(-Math.PI / 2);

    // Instanced sea-spray / storm rain — strictly kept away from the camera lens!
    const rainGeo = trackGeo(new THREE.CylinderGeometry(0.0055, 0.0055, 0.55, 3));
    this.rainMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#c8f2f6',
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
      }),
    );
    this.rainMesh = new THREE.InstancedMesh(rainGeo, this.rainMat, RAIN_COUNT);
    this.rainSeeds = new Float32Array(RAIN_COUNT * 3);
    for (let i = 0; i < RAIN_COUNT; i++) {
      const h1 = Math.sin((i + 1) * 12.9898) * 43758.5453;
      const h2 = Math.sin((i + 1) * 78.233) * 43758.5453;
      const h3 = Math.sin((i + 1) * 37.719) * 43758.5453;
      // X in [-9, 9], Y in [0, 8], Z in [-9, +3.2] (never near camera at z + 8.2!)
      this.rainSeeds[i * 3] = (h1 - Math.floor(h1)) * 18 - 9;
      this.rainSeeds[i * 3 + 1] = (h2 - Math.floor(h2)) * 8;
      this.rainSeeds[i * 3 + 2] = (h3 - Math.floor(h3)) * 12.2 - 9.0;
    }
    this.group.add(this.rainMesh);

    // Zero-allocation pooled splash & ember particles.
    const partGeo = trackGeo(new THREE.OctahedronGeometry(0.085, 0));
    const partMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.particleMesh = new THREE.InstancedMesh(partGeo, partMat, PARTICLE_POOL_SIZE);
    this.particles = Array.from({ length: PARTICLE_POOL_SIZE }, () => ({
      active: false,
      x: 0,
      y: -10,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      life: 0.5,
      scale: 1,
      color: new THREE.Color('#ffca58'),
    }));
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
      this.particleMesh.setColorAt(i, this.warmGold);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.particleMesh);
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    scale: number,
    hex: string,
  ): void {
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const pt = this.particles[i]!;
      if (!pt.active) {
        pt.active = true;
        pt.x = x;
        pt.y = y;
        pt.z = z;
        pt.vx = vx;
        pt.vy = vy;
        pt.vz = vz;
        pt.age = 0;
        pt.life = life;
        pt.scale = scale;
        pt.color.set(hex);
        return;
      }
    }
  }

  processEvents(events: readonly GameEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i]!;
      if (ev.type === 'DashTriggered') {
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2;
          this.spawnParticle(
            ev.x,
            0.38,
            ev.z,
            Math.cos(a) * 2.2 - ev.dirX * 2.5,
            1.7 + (k % 3) * 0.6,
            Math.sin(a) * 2.2 - ev.dirZ * 2.5,
            0.42,
            1.15,
            k % 2 === 0 ? '#ffd266' : '#a8fff5',
          );
        }
      } else if (ev.type === 'DashRecharged') {
        this.dashWakeAge = 0;
      } else if (
        ev.type === 'LanternIgnited' ||
        ev.type === 'ShrineActivated' ||
        ev.type === 'CrystalResonated' ||
        ev.type === 'ObeliskCharged' ||
        ev.type === 'BrazierClaimed'
      ) {
        const count = ev.type === 'BrazierClaimed' ? 10 : 14;
        const color =
          ev.type === 'LanternIgnited' || ev.type === 'BrazierClaimed' || ev.type === 'ObeliskCharged'
            ? '#ffd966'
            : '#58ffe4';
        for (let k = 0; k < count; k++) {
          const a = (k / count) * Math.PI * 2;
          this.spawnParticle(
            ev.x,
            0.85,
            ev.z,
            Math.cos(a) * 2.4,
            2.1 + (k % 4) * 0.45,
            Math.sin(a) * 2.4,
            0.6,
            1.2,
            color,
          );
        }
      } else if (ev.type === 'EnemyBanished') {
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          this.spawnParticle(
            ev.x,
            0.8,
            ev.z,
            Math.cos(a) * 2.8,
            2.4,
            Math.sin(a) * 2.8,
            0.55,
            1.3,
            '#6effe0',
          );
        }
      } else if (ev.type === 'PlayerDamaged') {
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2;
          this.spawnParticle(
            ev.x,
            0.85,
            ev.z,
            Math.cos(a) * 2.4,
            1.8,
            Math.sin(a) * 2.4,
            0.4,
            1.15,
            '#ff4c30',
          );
        }
      }
    }
  }

  private getOrCreateEnemyVisual(id: number, archetype: EnemyArchetype): EnemyVisual {
    const existing = this.enemyMap.get(id);
    if (existing) return existing;

    const eGroup = new THREE.Group();
    const mat = createSanctumMaterial(this.shared, {
      rimColor: archetype === 'lurker' ? '#66f2df' : '#64ffda',
      rimStrength: archetype === 'lurker' ? 0.72 : 1.15,
      emissiveColor: archetype === 'lurker' ? '#0f2830' : '#125c50',
      emissiveStrength: archetype === 'lurker' ? 0.14 : 0.34,
      useStoneTexture: false,
    });

    const body = new THREE.Mesh(
      archetype === 'lurker' ? this.lurkerGeo : this.wraithGeo,
      mat,
    );
    eGroup.add(body);

    const eyeMat = new THREE.MeshBasicMaterial({
      color: archetype === 'lurker' ? '#ffe066' : '#78ffea',
    });
    const leftEye = new THREE.Mesh(this.enemyEyeGeo, eyeMat);
    const rightEye = new THREE.Mesh(this.enemyEyeGeo, eyeMat);
    const eyeY = archetype === 'lurker' ? 0.52 : 1.68;
    const eyeZ = archetype === 'lurker' ? 0.58 : 0.25;
    leftEye.position.set(-0.14, eyeY, eyeZ);
    rightEye.position.set(0.14, eyeY, eyeZ);
    eGroup.add(leftEye, rightEye);

    const shadow = new THREE.Mesh(this.shadowDiscGeo, this.shadowDiscMat);
    shadow.position.y = 0.05;
    eGroup.add(shadow);

    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ff4233',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const telegraphRing = new THREE.Mesh(this.enemyRingGeo, ringMat);
    telegraphRing.position.y = 0.22;
    telegraphRing.visible = false;
    eGroup.add(telegraphRing);

    this.group.add(eGroup);

    const visual: EnemyVisual = {
      id,
      archetype,
      group: eGroup,
      material: mat,
      eyeMaterial: eyeMat,
      telegraphRing,
      telegraphRingMat: ringMat,
    };
    this.enemyMap.set(id, visual);
    return visual;
  }

  update(state: WorldState, timeSec: number, dt: number, freezeJitter: boolean): void {
    const p = state.player;
    const fuelRatio = Math.max(0, Math.min(1, p.fuel / Math.max(1, p.maxFuel)));

    // --- Update Corsair Player Position, Stride & Diegetic Lantern ---
    this.playerGroup.position.set(p.x, 0, p.z);
    const yaw = Math.atan2(p.facingX, p.facingZ);
    this.playerGroup.rotation.y = yaw;

    const speed = Math.hypot(p.vx, p.vz);
    const strideBob =
      speed > 0.25 ? Math.sin(timeSec * 12) * 0.05 : Math.sin(timeSec * 2.2) * 0.018;
    this.characterMesh.position.y = strideBob;
    this.characterMesh.rotation.x = p.dashTimer > 0 ? 0.26 : Math.min(0.12, speed * 0.02);
    this.characterMesh.rotation.z = speed > 0.25 ? Math.cos(timeSec * 6) * 0.04 : 0;

    // Raise lantern smoothly when Hold-to-Flare is active.
    const targetLanternY = p.holdingLantern ? 1.65 : 1.06;
    const targetLanternZ = p.holdingLantern ? -0.48 : -0.38;
    this.lanternPivot.position.y +=
      (targetLanternY - this.lanternPivot.position.y) * Math.min(1, dt * 12 + 0.2);
    this.lanternPivot.position.z +=
      (targetLanternZ - this.lanternPivot.position.z) * Math.min(1, dt * 12 + 0.2);

    const flicker = freezeJitter
      ? 1.0
      : 0.94 + Math.sin(timeSec * 15.3) * 0.045 + Math.cos(timeSec * 27.1) * 0.025;
    this.tmpColor.lerpColors(this.emberRed, this.warmGold, Math.pow(fuelRatio, 0.72));
    this.shared.uLanternColor.value.copy(this.tmpColor);

    const haloColorUniform = this.flameHaloMat.uniforms.uColor!.value as THREE.Color;
    const haloOpacityUniform = this.flameHaloMat.uniforms.uOpacity!;

    if (state.phase === 'title') {
      const breathe = 0.55 + Math.sin(timeSec * 2.6) * 0.16;
      this.shared.uLanternRadius.value = 4.2;
      this.shared.uLanternIntensity.value = breathe;
      this.flameCore.scale.setScalar(0.6 + Math.sin(timeSec * 2.6) * 0.14);
      this.flameHalo.scale.setScalar(0.95);
      haloColorUniform.set('#ffa842');
      haloOpacityUniform.value = 0.62;
      this.flameCoreMat.color.set('#ffbc5e');
    } else if (state.phase === 'extinguished') {
      const fade = Math.max(0.12, 0.45 - state.extinguishedTimer * 0.3);
      this.shared.uLanternRadius.value = 2.4;
      this.shared.uLanternIntensity.value = fade;
      this.flameCore.scale.setScalar(0.24);
      haloOpacityUniform.value = 0.18;
      this.flameCoreMat.color.set('#ff3e20');
    } else {
      const flameScale = (0.5 + 0.72 * fuelRatio) * (p.holdingLantern ? 1.45 : 1.0) * flicker;
      this.flameCore.scale.set(flameScale, flameScale * 1.35, flameScale);
      this.flameHalo.scale.setScalar(flameScale * (p.holdingLantern ? 1.8 : 1.3));
      this.flameCoreMat.color.copy(this.tmpColor).lerp(new THREE.Color('#fffbe6'), 0.55);
      haloColorUniform.copy(this.tmpColor);
      haloOpacityUniform.value = p.holdingLantern ? 0.88 : 0.62 + fuelRatio * 0.18;

      this.shared.uLanternRadius.value = p.lightRadius * flicker;
      this.shared.uLanternIntensity.value =
        (0.7 + 0.6 * fuelRatio) * (p.holdingLantern ? 1.45 : 1.0) * flicker;
    }

    this.lanternPivot.getWorldPosition(this.shared.uLanternPos.value);
    this.shared.uHoldFlare.value = p.holdingLantern ? 1.0 : 0.0;
    this.contactShadow.position.y = Math.max(0.04, state.waterLevel + 0.02);

    // Dash recharge wake ring animation.
    if (this.dashWakeAge < 0.5) {
      this.dashWakeAge += dt;
      const t = Math.min(1, this.dashWakeAge / 0.5);
      this.dashWakeRing.visible = true;
      this.dashWakeRing.scale.setScalar(0.7 + t * 2.1);
      this.dashWakeMat.opacity = (1 - t) * 0.72;
      this.dashWakeRing.position.y = state.waterLevel + 0.06;
    } else {
      this.dashWakeRing.visible = false;
      this.dashWakeMat.opacity = 0;
    }

    // Diegetic color-coded upgrade orbitals (gold = flame, cyan = dash, yellow = pulse, mint = sight).
    this.orbitalColors.length = 0;
    for (let k = 0; k < state.upgrades.flame_vigor; k++) {
      this.orbitalColors.push(new THREE.Color('#ffbd4a'));
    }
    for (let k = 0; k < state.upgrades.tidal_dash; k++) {
      this.orbitalColors.push(new THREE.Color('#5ceeff'));
    }
    for (let k = 0; k < state.upgrades.solar_pulse; k++) {
      this.orbitalColors.push(new THREE.Color('#fff275'));
    }
    for (let k = 0; k < state.upgrades.deep_sight; k++) {
      this.orbitalColors.push(new THREE.Color('#7dffbe'));
    }
    const totalUpgrades = Math.min(MAX_ORBITALS, this.orbitalColors.length);
    if (totalUpgrades > 0 && state.phase === 'playing') {
      this.orbitalInst.visible = true;
      for (let i = 0; i < MAX_ORBITALS; i++) {
        if (i < totalUpgrades) {
          const a = timeSec * 2.2 + (i / totalUpgrades) * Math.PI * 2;
          this.dummy.position.set(
            Math.cos(a) * 0.72,
            1.28 + Math.sin(a * 2) * 0.1,
            Math.sin(a) * 0.72,
          );
          this.dummy.rotation.set(0, timeSec * 3, 0);
          this.dummy.scale.setScalar(1);
          this.dummy.updateMatrix();
          this.orbitalInst.setMatrixAt(i, this.dummy.matrix);
          this.orbitalInst.setColorAt(i, this.orbitalColors[i]!);
        } else {
          this.dummy.scale.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.orbitalInst.setMatrixAt(i, this.dummy.matrix);
        }
      }
      this.orbitalInst.instanceMatrix.needsUpdate = true;
      if (this.orbitalInst.instanceColor) {
        this.orbitalInst.instanceColor.needsUpdate = true;
      }
    } else {
      this.orbitalInst.visible = false;
    }

    // Lantern pulse shockwave mesh.
    const latestPulse = state.activePulses[state.activePulses.length - 1];
    if (latestPulse) {
      const t = Math.min(1, latestPulse.age / latestPulse.duration);
      this.pulseWave.visible = true;
      this.pulseWave.position.set(latestPulse.x, state.waterLevel + 0.12, latestPulse.z);
      this.pulseWave.scale.setScalar(0.5 + t * latestPulse.radius);
      this.pulseWaveMat.opacity = (1 - t) * 0.9;
    } else {
      this.pulseWave.visible = false;
    }

    // --- Sync Enemies ---
    const activeIds = new Set<number>();
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i]!;
      activeIds.add(e.id);
      const vis = this.getOrCreateEnemyVisual(e.id, e.archetype);

      const hoverY =
        e.archetype === 'wraith' ? Math.sin(timeSec * 3.5 + e.id) * 0.16 + 0.14 : 0;
      vis.group.position.set(e.x, hoverY, e.z);
      const faceX =
        e.aiState === 'telegraph' || e.aiState === 'lunge' ? e.telegraphDirX : p.x - e.x;
      const faceZ =
        e.aiState === 'telegraph' || e.aiState === 'lunge' ? e.telegraphDirZ : p.z - e.z;
      vis.group.rotation.y = Math.atan2(faceX, faceZ);

      const rimColorUniform = vis.material.uniforms.uRimColor!.value as THREE.Color;
      const rimStrengthUniform = vis.material.uniforms.uRimStrength!;
      const emissiveUniform = vis.material.uniforms.uEmissiveStrength!;

      if (e.aiState === 'telegraph') {
        rimColorUniform.copy(this.telegraphRim);
        rimStrengthUniform.value = 1.65;
        emissiveUniform.value = 0.42;
        vis.eyeMaterial.color.set('#ff3d2e');
        vis.telegraphRing.visible = true;
        vis.telegraphRingMat.opacity = 0.8;
        const pulse = 1.0 + Math.sin(timeSec * 18) * 0.22;
        vis.telegraphRing.scale.setScalar(pulse * 1.4);
        vis.telegraphRing.position.y = state.waterLevel + 0.08 - hoverY;
      } else if (e.aiState === 'stunned') {
        rimColorUniform.copy(this.stunTint);
        rimStrengthUniform.value = 1.35;
        emissiveUniform.value = 0.35;
        vis.eyeMaterial.color.set('#96f8ff');
        vis.telegraphRing.visible = false;
        vis.telegraphRingMat.opacity = 0;
      } else if (e.aiState === 'lunge') {
        rimColorUniform.copy(this.telegraphRim);
        rimStrengthUniform.value = 1.85;
        emissiveUniform.value = 0.55;
        vis.eyeMaterial.color.set('#ff8e3c');
        vis.telegraphRing.visible = true;
        vis.telegraphRingMat.opacity = 0.4;
      } else {
        rimColorUniform.copy(e.archetype === 'lurker' ? this.lurkerRim : this.wraithRim);
        rimStrengthUniform.value = e.archetype === 'lurker' ? 0.72 : 1.15;
        emissiveUniform.value = e.hitFlashTimer > 0 ? 0.65 : e.archetype === 'lurker' ? 0.14 : 0.34;
        vis.eyeMaterial.color.set(e.archetype === 'lurker' ? '#ffe066' : '#78ffea');
        vis.telegraphRing.visible = false;
        vis.telegraphRingMat.opacity = 0;
      }
    }

    for (const [id, vis] of this.enemyMap.entries()) {
      if (!activeIds.has(id)) {
        this.group.remove(vis.group);
        vis.material.dispose();
        vis.eyeMaterial.dispose();
        vis.telegraphRingMat.dispose();
        this.enemyMap.delete(id);
      }
    }

    // --- Update Camera-Safe Sea-Spray / Storm Rain ---
    // Calm coastal mist early in chamber; builds into tropical storm squall as waters rise.
    const rainDensity = Math.floor(RAIN_COUNT * (0.25 + state.waterPressure * 0.75));
    this.rainMat.opacity = 0.16 + state.waterPressure * 0.24;
    const fallSpeed = 9.5 + state.waterPressure * 5.0;

    for (let i = 0; i < RAIN_COUNT; i++) {
      if (i >= rainDensity) {
        this.dummy.scale.set(0, 0, 0);
      } else {
        const baseX = this.rainSeeds[i * 3]!;
        const baseY = this.rainSeeds[i * 3 + 1]!;
        const baseZ = this.rainSeeds[i * 3 + 2]!;
        const y = (((baseY - timeSec * fallSpeed) % 8) + 8) % 8;
        this.dummy.position.set(p.x + baseX, y + 0.35, p.z + baseZ);
        this.dummy.rotation.set(0.08, 0, -0.14);
        this.dummy.scale.set(1, 0.85 + state.waterPressure * 0.45, 1);
      }
      this.dummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.rainMesh.instanceMatrix.needsUpdate = true;

    // --- Update Zero-Allocation Splash/Ember Particle Pool ---
    let anyParticleUpdated = false;
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const pt = this.particles[i]!;
      if (!pt.active) continue;
      anyParticleUpdated = true;
      pt.age += dt;
      if (pt.age >= pt.life) {
        pt.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      pt.vy -= 7.8 * dt;
      pt.x += pt.vx * dt;
      pt.y = Math.max(state.waterLevel, pt.y + pt.vy * dt);
      pt.z += pt.vz * dt;
      const remain = 1 - pt.age / pt.life;
      this.dummy.position.set(pt.x, pt.y, pt.z);
      this.dummy.rotation.set(pt.age * 5, pt.age * 4, 0);
      this.dummy.scale.setScalar(pt.scale * remain);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
      this.particleMesh.setColorAt(i, pt.color);
    }
    if (anyParticleUpdated) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) {
        this.particleMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    for (const vis of this.enemyMap.values()) {
      vis.material.dispose();
      vis.eyeMaterial.dispose();
      vis.telegraphRingMat.dispose();
    }
    this.enemyMap.clear();
    for (let i = 0; i < this.geometries.length; i++) this.geometries[i]!.dispose();
    for (let i = 0; i < this.materials.length; i++) this.materials[i]!.dispose();
  }
}
