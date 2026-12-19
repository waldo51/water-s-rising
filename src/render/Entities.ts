import * as THREE from 'three';
import type { EnemyArchetype, GameEvent } from '../game/Events.ts';
import type { WorldState } from '../game/State.ts';
import {
  applyStoneVertexColors,
  createSanctumMaterial,
  type SanctumSharedUniforms,
} from './Assets.ts';

const PARTICLE_POOL_SIZE = 72;
const RAIN_COUNT = 160;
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
    float center = pow(max(dot(normalize(vNormal), normalize(vViewDir)), 0.0), 2.4);
    gl_FragColor = vec4(uColor, center * uOpacity);
  }
`;

/**
 * Renders the hooded lantern-bearer, lantern flame, upgrade orbitals,
 * enemy archetypes (Lurker & Wraith), lantern pulse shockwave, instanced rain,
 * and a zero-allocation splash/ember particle pool.
 */
export class EntityRenderer {
  readonly group = new THREE.Group();
  private readonly shared: SanctumSharedUniforms;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  // Player meshes
  private readonly playerGroup = new THREE.Group();
  private readonly cloakMesh: THREE.Mesh;
  private readonly lanternPivot = new THREE.Group();
  private readonly flameCore: THREE.Mesh;
  private readonly flameCoreMat: THREE.MeshBasicMaterial;
  private readonly flameHalo: THREE.Mesh;
  private readonly flameHaloMat: THREE.ShaderMaterial;
  private readonly contactShadow: THREE.Mesh;
  private readonly dashWakeRing: THREE.Mesh;
  private readonly dashWakeMat: THREE.MeshBasicMaterial;
  private dashWakeAge = 10;

  // Diegetic upgrade orbitals around lantern
  private readonly orbitalMeshes: THREE.Mesh[] = [];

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
  private readonly warmGold = new THREE.Color('#ffbd54');
  private readonly emberRed = new THREE.Color('#ff3e1e');
  private readonly stunTint = new THREE.Color('#84e8ff');
  private readonly lurkerRim = new THREE.Color('#48b5c4');
  private readonly telegraphRim = new THREE.Color('#ff3558');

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

    // --- Hooded Lantern-Bearer ---
    const cloakMat = trackMat(
      createSanctumMaterial(shared, {
        rimColor: '#98b4d8',
        rimStrength: 0.55,
      }),
    );

    const robeGeo = trackGeo(
      applyStoneVertexColors(new THREE.ConeGeometry(0.46, 1.38, 9), '#162030', '#31415a', 0.04),
    );
    this.cloakMesh = new THREE.Mesh(robeGeo, cloakMat);
    this.cloakMesh.position.y = 0.72;
    this.playerGroup.add(this.cloakMesh);

    const hoodGeo = trackGeo(
      applyStoneVertexColors(new THREE.SphereGeometry(0.27, 10, 8), '#1c283b', '#3a4c69', 0.03),
    );
    const hood = new THREE.Mesh(hoodGeo, cloakMat);
    hood.position.set(0, 1.45, 0);
    hood.scale.set(0.95, 1.05, 1.08);
    this.playerGroup.add(hood);

    // Outstretched lantern cage & multi-layered flame.
    this.lanternPivot.position.set(0.36, 1.08, -0.34);
    const cageGeo = trackGeo(new THREE.OctahedronGeometry(0.14, 0));
    const cageMat = trackMat(new THREE.MeshBasicMaterial({ color: '#1b1d24', wireframe: true }));
    this.lanternPivot.add(new THREE.Mesh(cageGeo, cageMat));

    const flameGeo = trackGeo(new THREE.OctahedronGeometry(0.12, 1));
    this.flameCoreMat = trackMat(new THREE.MeshBasicMaterial({ color: '#ffd580' }));
    this.flameCore = new THREE.Mesh(flameGeo, this.flameCoreMat);
    this.lanternPivot.add(this.flameCore);

    const haloGeo = trackGeo(new THREE.SphereGeometry(0.62, 16, 12));
    this.flameHaloMat = trackMat(
      new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX_SHADER,
        fragmentShader: HALO_FRAGMENT_SHADER,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        uniforms: {
          uColor: { value: new THREE.Color('#ffaa42') },
          uOpacity: { value: 0.65 },
        },
      }),
    );
    this.flameHalo = new THREE.Mesh(haloGeo, this.flameHaloMat);
    this.lanternPivot.add(this.flameHalo);

    this.playerGroup.add(this.lanternPivot);

    // Upgrade rune orbitals.
    const orbGeo = trackGeo(new THREE.OctahedronGeometry(0.055, 0));
    const orbMat = trackMat(new THREE.MeshBasicMaterial({ color: '#4cf2dc' }));
    for (let i = 0; i < MAX_ORBITALS; i++) {
      const orb = new THREE.Mesh(orbGeo, orbMat);
      orb.visible = false;
      this.playerGroup.add(orb);
      this.orbitalMeshes.push(orb);
    }

    // Contact shadow blob (zero shadow-map GPU overhead).
    this.shadowDiscGeo = trackGeo(new THREE.CircleGeometry(0.56, 14));
    this.shadowDiscGeo.rotateX(-Math.PI / 2);
    this.shadowDiscMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#03060c',
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    );
    this.contactShadow = new THREE.Mesh(this.shadowDiscGeo, this.shadowDiscMat);
    this.contactShadow.position.y = 0.04;
    this.playerGroup.add(this.contactShadow);

    // Dash recharge wake sheen ring.
    const wakeGeo = trackGeo(new THREE.RingGeometry(0.35, 0.52, 20));
    wakeGeo.rotateX(-Math.PI / 2);
    this.dashWakeMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffe29c',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.dashWakeRing = new THREE.Mesh(wakeGeo, this.dashWakeMat);
    this.dashWakeRing.position.y = 0.25;
    this.playerGroup.add(this.dashWakeRing);

    this.group.add(this.playerGroup);

    // Lantern pulse expanding shockwave.
    const pulseGeo = trackGeo(new THREE.RingGeometry(0.68, 1.0, 28));
    pulseGeo.rotateX(-Math.PI / 2);
    this.pulseWaveMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffd27a',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.pulseWave = new THREE.Mesh(pulseGeo, this.pulseWaveMat);
    this.pulseWave.visible = false;
    this.group.add(this.pulseWave);

    // Shared enemy geometries.
    this.lurkerGeo = trackGeo(
      applyStoneVertexColors(new THREE.DodecahedronGeometry(0.5, 0), '#0d1824', '#22384e', 0.05),
    );
    this.wraithGeo = trackGeo(
      applyStoneVertexColors(new THREE.ConeGeometry(0.46, 1.85, 7), '#101426', '#2c3758', 0.06),
    );
    this.enemyEyeGeo = trackGeo(new THREE.SphereGeometry(0.085, 6, 6));
    this.enemyRingGeo = trackGeo(new THREE.RingGeometry(0.62, 0.78, 20));
    this.enemyRingGeo.rotateX(-Math.PI / 2);

    // Instanced falling rain streaks.
    const rainGeo = trackGeo(new THREE.CylinderGeometry(0.008, 0.008, 0.65, 3));
    this.rainMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#7aa0cc',
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
    );
    this.rainMesh = new THREE.InstancedMesh(rainGeo, this.rainMat, RAIN_COUNT);
    this.rainSeeds = new Float32Array(RAIN_COUNT * 3);
    for (let i = 0; i < RAIN_COUNT; i++) {
      // Deterministic rain distribution for reproducible visual QA.
      const h1 = Math.sin((i + 1) * 12.9898) * 43758.5453;
      const h2 = Math.sin((i + 1) * 78.233) * 43758.5453;
      const h3 = Math.sin((i + 1) * 37.719) * 43758.5453;
      this.rainSeeds[i * 3] = (h1 - Math.floor(h1)) * 20 - 10;
      this.rainSeeds[i * 3 + 1] = (h2 - Math.floor(h2)) * 9;
      this.rainSeeds[i * 3 + 2] = (h3 - Math.floor(h3)) * 20 - 10;
    }
    this.group.add(this.rainMesh);

    // Zero-allocation pooled splash & ember particles.
    const partGeo = trackGeo(new THREE.OctahedronGeometry(0.08, 0));
    const partMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.9,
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
      color: new THREE.Color('#ffbe55'),
    }));
    // Initialize particle scales to 0 so unused slots stay invisible.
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
            1.6 + (k % 3) * 0.6,
            Math.sin(a) * 2.2 - ev.dirZ * 2.5,
            0.42,
            1.1,
            k % 2 === 0 ? '#ffb84d' : '#7ec2eb',
          );
        }
      } else if (ev.type === 'DashRecharged') {
        this.dashWakeAge = 0;
      } else if (ev.type === 'LanternIgnited' || ev.type === 'ShrineActivated') {
        for (let k = 0; k < 14; k++) {
          const a = (k / 14) * Math.PI * 2;
          this.spawnParticle(
            ev.x,
            0.75,
            ev.z,
            Math.cos(a) * 2.6,
            2.1 + (k % 4) * 0.5,
            Math.sin(a) * 2.6,
            0.65,
            1.25,
            ev.type === 'LanternIgnited' ? '#ffca64' : '#40f2dc',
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
            '#6fe8ff',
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
            '#ff4228',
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
      rimColor: archetype === 'lurker' ? '#48b5c4' : '#9676ff',
      rimStrength: 0.85,
      emissiveColor: '#120816',
      emissiveStrength: 0.15,
    });

    const body = new THREE.Mesh(
      archetype === 'lurker' ? this.lurkerGeo : this.wraithGeo,
      mat,
    );
    if (archetype === 'lurker') {
      body.scale.set(1.05, 0.72, 1.35);
      body.position.y = 0.42;
    } else {
      body.position.y = 1.1;
    }
    eGroup.add(body);

    const eyeMat = new THREE.MeshBasicMaterial({ color: '#ff4260' });
    const leftEye = new THREE.Mesh(this.enemyEyeGeo, eyeMat);
    const rightEye = new THREE.Mesh(this.enemyEyeGeo, eyeMat);
    const eyeY = archetype === 'lurker' ? 0.56 : 1.48;
    const eyeZ = archetype === 'lurker' ? 0.48 : 0.25;
    leftEye.position.set(-0.15, eyeY, eyeZ);
    rightEye.position.set(0.15, eyeY, eyeZ);
    eGroup.add(leftEye, rightEye);

    const shadow = new THREE.Mesh(this.shadowDiscGeo, this.shadowDiscMat);
    shadow.position.y = 0.05;
    eGroup.add(shadow);

    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ff3456',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const telegraphRing = new THREE.Mesh(this.enemyRingGeo, ringMat);
    telegraphRing.position.y = 0.22;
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

    // --- Update Player Position, Sway & Diegetic Lantern ---
    this.playerGroup.position.set(p.x, 0, p.z);
    const yaw = Math.atan2(p.facingX, p.facingZ);
    this.playerGroup.rotation.y = yaw;

    const speed = Math.hypot(p.vx, p.vz);
    const strideBob = speed > 0.25 ? Math.sin(timeSec * 12) * 0.045 : Math.sin(timeSec * 2.2) * 0.015;
    this.cloakMesh.position.y = 0.72 + strideBob;
    this.cloakMesh.rotation.x = p.dashTimer > 0 ? 0.26 : Math.min(0.12, speed * 0.02);

    // Raise lantern smoothly when Hold-to-Flare is active.
    const targetLanternY = p.holdingLantern ? 1.62 : 1.08;
    const targetLanternZ = p.holdingLantern ? -0.45 : -0.34;
    this.lanternPivot.position.y += (targetLanternY - this.lanternPivot.position.y) * Math.min(1, dt * 12 + 0.2);
    this.lanternPivot.position.z += (targetLanternZ - this.lanternPivot.position.z) * Math.min(1, dt * 12 + 0.2);

    // Flickering lantern flame shifts from warm gold to pale ember-red at low fuel.
    const flicker = freezeJitter
      ? 1.0
      : 0.94 + Math.sin(timeSec * 15.3) * 0.045 + Math.cos(timeSec * 27.1) * 0.025;
    this.tmpColor.lerpColors(this.emberRed, this.warmGold, Math.pow(fuelRatio, 0.75));
    this.shared.uLanternColor.value.copy(this.tmpColor);

    const haloColorUniform = this.flameHaloMat.uniforms.uColor!.value as THREE.Color;
    const haloOpacityUniform = this.flameHaloMat.uniforms.uOpacity!;

    if (state.phase === 'title') {
      // Unlit floating ember beckoning the player's first tap.
      const breathe = 0.45 + Math.sin(timeSec * 2.6) * 0.14;
      this.shared.uLanternRadius.value = 3.6;
      this.shared.uLanternIntensity.value = breathe;
      this.flameCore.scale.setScalar(0.55 + Math.sin(timeSec * 2.6) * 0.12);
      this.flameHalo.scale.setScalar(0.85);
      haloColorUniform.set('#ff8e3c');
      haloOpacityUniform.value = 0.52;
      this.flameCoreMat.color.set('#ff9e4c');
    } else if (state.phase === 'extinguished') {
      const fade = Math.max(0.08, 0.45 - state.extinguishedTimer * 0.3);
      this.shared.uLanternRadius.value = 2.1;
      this.shared.uLanternIntensity.value = fade;
      this.flameCore.scale.setScalar(0.22);
      haloOpacityUniform.value = 0.16;
      this.flameCoreMat.color.set('#ff3518');
    } else {
      const flameScale = (0.45 + 0.75 * fuelRatio) * (p.holdingLantern ? 1.45 : 1.0) * flicker;
      this.flameCore.scale.set(flameScale, flameScale * 1.35, flameScale);
      this.flameHalo.scale.setScalar(flameScale * (p.holdingLantern ? 1.75 : 1.25));
      this.flameCoreMat.color.copy(this.tmpColor).lerp(new THREE.Color('#fff6dc'), 0.5);
      haloColorUniform.copy(this.tmpColor);
      haloOpacityUniform.value = p.holdingLantern ? 0.85 : 0.58 + fuelRatio * 0.18;

      this.shared.uLanternRadius.value = p.lightRadius * flicker;
      this.shared.uLanternIntensity.value = (0.65 + 0.65 * fuelRatio) * (p.holdingLantern ? 1.45 : 1.0) * flicker;
    }

    // Update world-space lantern uniform position.
    this.lanternPivot.getWorldPosition(this.shared.uLanternPos.value);
    this.shared.uHoldFlare.value = p.holdingLantern ? 1.0 : 0.0;
    this.contactShadow.position.y = Math.max(0.04, state.waterLevel + 0.02);

    // Dash recharge wake ring animation.
    if (this.dashWakeAge < 0.5) {
      this.dashWakeAge += dt;
      const t = Math.min(1, this.dashWakeAge / 0.5);
      this.dashWakeRing.visible = true;
      this.dashWakeRing.scale.setScalar(0.7 + t * 2.1);
      this.dashWakeMat.opacity = (1 - t) * 0.65;
      this.dashWakeRing.position.y = state.waterLevel + 0.06;
    } else {
      this.dashWakeRing.visible = false;
      this.dashWakeMat.opacity = 0;
    }

    // Diegetic upgrade orbitals around player.
    const totalUpgrades = Math.min(
      MAX_ORBITALS,
      state.upgrades.flame_vigor +
        state.upgrades.tidal_dash +
        state.upgrades.solar_pulse +
        state.upgrades.deep_sight,
    );
    for (let i = 0; i < MAX_ORBITALS; i++) {
      const orb = this.orbitalMeshes[i]!;
      if (i < totalUpgrades && state.phase === 'playing') {
        orb.visible = true;
        const a = timeSec * 2.1 + (i / Math.max(1, totalUpgrades)) * Math.PI * 2;
        orb.position.set(Math.cos(a) * 0.68, 1.2 + Math.sin(a * 2) * 0.1, Math.sin(a) * 0.68);
        orb.rotation.y = timeSec * 3;
      } else {
        orb.visible = false;
      }
    }

    // Lantern pulse shockwave mesh.
    const latestPulse = state.activePulses[state.activePulses.length - 1];
    if (latestPulse) {
      const t = Math.min(1, latestPulse.age / latestPulse.duration);
      this.pulseWave.visible = true;
      this.pulseWave.position.set(latestPulse.x, state.waterLevel + 0.12, latestPulse.z);
      this.pulseWave.scale.setScalar(0.5 + t * latestPulse.radius);
      this.pulseWaveMat.opacity = (1 - t) * 0.85;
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
        e.archetype === 'wraith' ? Math.sin(timeSec * 3.5 + e.id) * 0.16 + 0.12 : 0;
      vis.group.position.set(e.x, hoverY, e.z);
      const faceX = e.aiState === 'telegraph' || e.aiState === 'lunge' ? e.telegraphDirX : p.x - e.x;
      const faceZ = e.aiState === 'telegraph' || e.aiState === 'lunge' ? e.telegraphDirZ : p.z - e.z;
      vis.group.rotation.y = Math.atan2(faceX, faceZ);

      const rimColorUniform = vis.material.uniforms.uRimColor!.value as THREE.Color;
      const rimStrengthUniform = vis.material.uniforms.uRimStrength!;
      const emissiveUniform = vis.material.uniforms.uEmissiveStrength!;

      if (e.aiState === 'telegraph') {
        rimColorUniform.copy(this.telegraphRim);
        rimStrengthUniform.value = 1.65;
        emissiveUniform.value = 0.4;
        vis.eyeMaterial.color.set('#ff3558');
        vis.telegraphRing.visible = true;
        vis.telegraphRingMat.opacity = 0.72;
        const pulse = 1.0 + Math.sin(timeSec * 18) * 0.25;
        vis.telegraphRing.scale.setScalar(pulse * 1.45);
        vis.telegraphRing.position.y = state.waterLevel + 0.08 - hoverY;
      } else if (e.aiState === 'stunned') {
        rimColorUniform.copy(this.stunTint);
        rimStrengthUniform.value = 1.3;
        emissiveUniform.value = 0.28;
        vis.eyeMaterial.color.set('#80e8ff');
        vis.telegraphRing.visible = false;
        vis.telegraphRingMat.opacity = 0;
      } else if (e.aiState === 'lunge') {
        rimColorUniform.copy(this.telegraphRim);
        rimStrengthUniform.value = 1.9;
        emissiveUniform.value = 0.55;
        vis.eyeMaterial.color.set('#ff7a3c');
        vis.telegraphRing.visible = true;
        vis.telegraphRingMat.opacity = 0.35;
      } else {
        rimColorUniform.copy(this.lurkerRim);
        rimStrengthUniform.value = 0.75;
        emissiveUniform.value = e.hitFlashTimer > 0 ? 0.6 : 0.1;
        vis.eyeMaterial.color.set(e.archetype === 'lurker' ? '#5ae4f2' : '#d86aff');
        vis.telegraphRing.visible = false;
        vis.telegraphRingMat.opacity = 0;
      }
    }

    // Remove visuals for banished or old-chamber enemies.
    for (const [id, vis] of this.enemyMap.entries()) {
      if (!activeIds.has(id)) {
        this.group.remove(vis.group);
        vis.material.dispose();
        vis.eyeMaterial.dispose();
        vis.telegraphRingMat.dispose();
        this.enemyMap.delete(id);
      }
    }

    // --- Update Instanced Falling Rain ---
    const rainDensity = Math.floor(RAIN_COUNT * (0.55 + state.waterPressure * 0.45));
    this.rainMat.opacity = 0.22 + state.waterPressure * 0.24;
    const fallSpeed = 10.5 + state.waterPressure * 4.5;

    for (let i = 0; i < RAIN_COUNT; i++) {
      if (i >= rainDensity) {
        this.dummy.scale.set(0, 0, 0);
      } else {
        const baseX = this.rainSeeds[i * 3]!;
        const baseY = this.rainSeeds[i * 3 + 1]!;
        const baseZ = this.rainSeeds[i * 3 + 2]!;
        const y = ((baseY - timeSec * fallSpeed) % 9 + 9) % 9;
        this.dummy.position.set(p.x + baseX * 0.85, y + 0.3, p.z + baseZ * 0.85);
        this.dummy.rotation.set(0.08, 0, -0.1);
        this.dummy.scale.set(1, 1 + state.waterPressure * 0.4, 1);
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
