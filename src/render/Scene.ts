import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { GameEvent } from '../game/Events.ts';
import type { WorldState } from '../game/State.ts';
import {
  buildChamberVisuals,
  createSharedUniforms,
  createStonePBRTextures,
  type ChamberVisuals,
  type SanctumSharedUniforms,
  type StonePBRTextures,
} from './Assets.ts';
import { EntityRenderer } from './Entities.ts';
import { InteractiveWater } from './Water.ts';

export const MAX_DPR = 1.5;

export interface RendererDiagnostics {
  backend: 'webgl2' | 'webgl';
  webGpuSupported: boolean;
  dpr: number;
  drawCalls: number;
  triangles: number;
  contextLost: boolean;
}

/**
 * Generates a luminous Sea-of-Thieves tropical golden-hour sky dome baked into
 * a PMREM environment map (zero external HDRI files, realistic brass & wet-stone IBL!).
 */
function createTropicalSkyEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(20, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y * 0.5 + 0.5;
        vec3 oceanBounce = vec3(0.10, 0.52, 0.62);
        vec3 horizon = vec3(0.45, 0.84, 0.90);
        vec3 zenith = vec3(0.24, 0.62, 0.88);
        vec3 col = mix(oceanBounce, horizon, smoothstep(0.32, 0.54, h));
        col = mix(col, zenith, smoothstep(0.54, 0.92, h));

        // Warm golden sun disk in upper-left sky for crisp specular IBL highlights on brass!
        vec3 sunDir = normalize(vec3(-0.42, 0.78, 0.38));
        float sunDot = max(dot(d, sunDir), 0.0);
        col += vec3(1.0, 0.88, 0.62) * pow(sunDot, 12.0) * 1.4;
        col += vec3(1.8, 1.5, 1.0) * pow(sunDot, 96.0) * 2.5;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const target = pmrem.fromScene(envScene, 0.04);
  skyGeo.dispose();
  skyMat.dispose();
  pmrem.dispose();
  return target.texture;
}

/**
 * Top-level Three.js showcase renderer:
 * - Procedural tropical sky PMREM IBL + real PCFSoftShadowMap directional sunlight
 * - HDR EffectComposer + UnrealBloomPass + ACES Filmic OutputPass
 * - Depth-aware shoreline-foam interactive ocean water & multi-map PBR stonework
 * - Capped 1.5x DPR, portrait-tuned spring camera, and context-loss recovery
 */
export class SanctumScene {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly envTexture: THREE.Texture;
  private readonly stonePBR: StonePBRTextures;
  private readonly shared: SanctumSharedUniforms;
  private readonly water: InteractiveWater;
  private readonly entities: EntityRenderer;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly fog: THREE.FogExp2;

  private chamberVisuals: ChamberVisuals | null = null;
  private builtRoomSeed = -1;
  private builtChamberIndex = -1;

  private readonly camCurrent = new THREE.Vector3(0, 9.4, 12.2);
  private readonly camTarget = new THREE.Vector3(0, 9.4, 12.2);
  private readonly lookCurrent = new THREE.Vector3(0, 0.65, 4.0);
  private readonly lookTarget = new THREE.Vector3(0, 0.65, 4.0);

  private shakeTimer = 0;
  private shakeIntensity = 0;
  private contextLost = false;
  private lastSceneDrawCalls = 0;
  private lastSceneTriangles = 0;
  private readonly webGpuSupported: boolean;

  private readonly clearCalmColor = new THREE.Color('#18556e');
  private readonly clearStormColor = new THREE.Color('#0d3042');
  private readonly tmpBgColor = new THREE.Color('#18556e');

  private readonly onResizeBound: () => void;
  private readonly onContextLostBound: (e: Event) => void;
  private readonly onContextRestoredBound: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.webGpuSupported = typeof navigator !== 'undefined' && 'gpu' in navigator;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor('#18556e', 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Bake procedural tropical sky IBL for realistic brass, water & stone reflections.
    this.envTexture = createTropicalSkyEnvironment(this.renderer);
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.58;

    this.scene.background = new THREE.Color('#18556e');
    this.fog = new THREE.FogExp2('#18556e', 0.018);
    this.scene.fog = this.fog;

    // Warm golden-hour directional sun casting crisp, rich grounded shadows across the courtyard.
    this.sunLight = new THREE.DirectionalLight('#ffd89b', 1.85);
    this.sunLight.position.set(-9, 17, 8);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 42;
    const shadowBound = 13.5;
    this.sunLight.shadow.camera.left = -shadowBound;
    this.sunLight.shadow.camera.right = shadowBound;
    this.sunLight.shadow.camera.top = shadowBound;
    this.sunLight.shadow.camera.bottom = -shadowBound;
    this.sunLight.shadow.bias = -0.0006;
    this.sunLight.shadow.normalBias = 0.035;
    this.scene.add(this.sunLight);

    // Rich tropical sky + deep turquoise ocean bounce hemisphere fill.
    this.hemiLight = new THREE.HemisphereLight('#7cd8f5', '#0f4c59', 0.55);
    this.scene.add(this.hemiLight);

    this.shared = createSharedUniforms();
    this.stonePBR = createStonePBRTextures();

    const width = Math.max(1, canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, canvas.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.5, 65);

    this.water = new InteractiveWater(this.shared, 44);
    this.scene.add(this.water.mesh);

    this.entities = new EntityRenderer(this.shared);
    this.scene.add(this.entities.group);

    // Record exact main-scene draw calls right after RenderPass finishes.
    this.scene.onAfterRender = () => {
      this.lastSceneDrawCalls = this.renderer.info.render.calls;
      this.lastSceneTriangles = this.renderer.info.render.triangles;
    };

    // HDR Post-Processing: RenderPass -> tasteful UnrealBloom -> ACES OutputPass.
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.30, 0.45, 1.18);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.onResizeBound = () => this.resize();
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
    };
    this.onContextRestoredBound = () => {
      this.contextLost = false;
      this.resize();
    };

    window.addEventListener('resize', this.onResizeBound);
    canvas.addEventListener('webglcontextlost', this.onContextLostBound);
    canvas.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    this.resize();
  }

  resize(): void {
    const width = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);

    this.camera.aspect = width / height;
    this.camera.fov = width < height ? 50 : 44;
    this.camera.updateProjectionMatrix();
  }

  private ensureChamberGeometry(state: WorldState): void {
    if (
      this.chamberVisuals &&
      this.builtRoomSeed === state.room.seed &&
      this.builtChamberIndex === state.chamberIndex
    ) {
      return;
    }

    if (this.chamberVisuals) {
      this.scene.remove(this.chamberVisuals.group);
      this.chamberVisuals.dispose();
    }

    this.chamberVisuals = buildChamberVisuals(state.room, this.shared, this.stonePBR);
    this.scene.add(this.chamberVisuals.group);
    this.water.syncRoomObstacles(state.room);
    this.builtRoomSeed = state.room.seed;
    this.builtChamberIndex = state.chamberIndex;
    this.water.clearRipples();

    this.camCurrent.set(state.player.x * 0.65, 9.4, state.player.z + 8.2);
    this.lookCurrent.set(state.player.x * 0.85, 0.65, state.player.z - 1.5);
  }

  processEvents(events: readonly GameEvent[], timeSec: number): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i]!;
      if (ev.type === 'RippleSpawned') {
        this.water.pushRipple(ev.x, ev.z, timeSec, ev.strength, ev.kind);
      } else if (ev.type === 'DashTriggered') {
        this.triggerMicroShake(0.14, 0.055);
      } else if (ev.type === 'PlayerDamaged') {
        this.triggerMicroShake(0.28, 0.09);
      } else if (
        ev.type === 'ShrineActivated' ||
        ev.type === 'DoorUnlocked' ||
        ev.type === 'ObeliskCharged'
      ) {
        this.triggerMicroShake(0.18, 0.075);
      } else if (ev.type === 'LanternPulse' || ev.type === 'CrystalResonated') {
        this.triggerMicroShake(0.1, 0.04);
      }
    }
    this.entities.processEvents(events);
  }

  private triggerMicroShake(intensity: number, durationSec: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTimer = Math.max(this.shakeTimer, durationSec);
  }

  render(
    state: WorldState,
    timeSec: number,
    dt: number,
    options?: { freezeCamera?: boolean; freezeJitter?: boolean },
  ): void {
    if (this.contextLost) return;

    this.ensureChamberGeometry(state);

    // Modulate tropical sunlight & sea-mist fog as rising water brings storm squalls.
    this.shared.uTime.value = timeSec;
    this.shared.uWaterLevel.value = state.waterLevel;
    this.shared.uWaterPressure.value = state.waterPressure;
    this.shared.uFogNear.value = 16.0 - state.waterPressure * 4.0;
    this.shared.uFogFar.value = 44.0 - state.waterPressure * 10.0;

    this.tmpBgColor.lerpColors(this.clearCalmColor, this.clearStormColor, state.waterPressure);
    this.shared.uFogColor.value.copy(this.tmpBgColor);
    this.fog.color.copy(this.tmpBgColor);
    this.fog.density = 0.017 + state.waterPressure * 0.012;
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.tmpBgColor);
    }
    this.renderer.setClearColor(this.tmpBgColor, 1);
    this.sunLight.intensity = 1.9 - state.waterPressure * 0.65;
    this.hemiLight.intensity = 0.56 - state.waterPressure * 0.16;

    if (this.chamberVisuals) {
      const ch = this.chamberVisuals;

      for (let i = 0; i < ch.shrines.length; i++) {
        const sVis = ch.shrines[i]!;
        const sData = state.room.shrines[i];
        if (!sData) continue;

        for (let r = 0; r < sVis.runeMeshes.length; r++) {
          const isLit = r < sData.litRunes || sData.activated;
          const rMat = sVis.runeMaterials[r]!;
          if (isLit) {
            rMat.color.setRGB(0.55, 2.0, 1.8);
          } else {
            rMat.color.set('#2b7a85');
          }
          const shard = sVis.runeMeshes[r]!;
          shard.position.y = (isLit ? 0.74 : 0.6) + Math.sin(timeSec * 3.0 + r) * 0.04;
          shard.rotation.y = timeSec * (isLit ? 2.4 : 0.6) + r;
        }
        sVis.coreMaterial.opacity = sData.activated ? 0.85 : 0.28 + sData.progress * 0.54;
        if (sData.activated) {
          sVis.leyLineMat.color.setRGB(0.5, 1.9, 1.7);
          sVis.leyLineMat.opacity = 0.9;
        } else {
          sVis.leyLineMat.color.set('#2c8a96');
          sVis.leyLineMat.opacity = 0.3 + sData.progress * 0.45;
        }
      }

      // Resonance Crystals & ley-lines.
      for (let i = 0; i < ch.crystals.length; i++) {
        const cVis = ch.crystals[i]!;
        const cData = state.room.crystals[i];
        if (!cData) continue;
        const active = cData.locked || cData.lit;
        cVis.prismMesh.position.y = 1.32 + Math.sin(timeSec * (active ? 5.2 : 2.2) + i) * 0.09;
        cVis.prismMesh.rotation.y = timeSec * (active ? 3.4 : 1.0) + i;

        if (cData.locked) {
          cVis.prismMat.color.set('#7affea');
          cVis.prismMat.emissive.set('#46ffe2');
          cVis.prismMat.emissiveIntensity = 1.8;
          cVis.leyLineMat.color.setRGB(0.5, 1.9, 1.7);
        } else if (cData.lit) {
          cVis.prismMat.color.set('#ffe97a');
          cVis.prismMat.emissive.set('#ffc947');
          cVis.prismMat.emissiveIntensity = 1.9;
          cVis.leyLineMat.color.setRGB(1.9, 1.55, 0.55);
        } else {
          cVis.prismMat.color.set('#52e0ff');
          cVis.prismMat.emissive.set('#1fa8cc');
          cVis.prismMat.emissiveIntensity = 0.85;
          cVis.leyLineMat.color.set('#2c8a96');
        }

        const timerRatio = cData.locked
          ? 1
          : cData.lit && cData.maxChargeDuration > 0
            ? Math.max(0.25, cData.chargeTimer / cData.maxChargeDuration)
            : 0.85 + Math.sin(timeSec * 3.5 + i) * 0.12;
        cVis.ringMesh.scale.setScalar(timerRatio);
        cVis.ringMat.color.set(cData.locked ? '#7affea' : cData.lit ? '#ffe26a' : '#62eaff');
        cVis.ringMat.opacity = active ? 0.88 : 0.4;
        cVis.leyLineMat.opacity = active ? 0.9 : 0.3;
      }

      // Sun Obelisks & ley-lines.
      for (let i = 0; i < ch.obelisks.length; i++) {
        const oVis = ch.obelisks[i]!;
        const oData = state.room.obelisks[i];
        if (!oData) continue;
        if (oData.activated) {
          oVis.orbMat.color.set('#fff099');
          oVis.orbMat.emissive.set('#ffcf54');
          oVis.orbMat.emissiveIntensity = 2.0;
          oVis.leyLineMat.color.setRGB(2.0, 1.65, 0.6);
        } else if (oData.progress > 0.05) {
          oVis.orbMat.color.set('#ffd275');
          oVis.orbMat.emissive.set('#ffa838');
          oVis.orbMat.emissiveIntensity = 0.6 + oData.progress * 1.3;
          oVis.leyLineMat.color.set('#e8b84a');
        } else {
          oVis.orbMat.color.set('#829da3');
          oVis.orbMat.emissive.set('#2c444a');
          oVis.orbMat.emissiveIntensity = 0.35;
          oVis.leyLineMat.color.set('#2c8a96');
        }
        const orbScale = oData.activated ? 1.3 : 0.78 + oData.progress * 0.52;
        oVis.orbMesh.scale.setScalar(orbScale);
        oVis.ringMesh.position.y = 0.38 + oData.progress * 1.9;
        oVis.ringMat.opacity = oData.activated ? 0.88 : 0.38 + oData.progress * 0.5;
        oVis.leyLineMat.opacity = oData.activated ? 0.9 : 0.3 + oData.progress * 0.45;
      }

      // Diegetic carved floor onboarding glyphs.
      for (let i = 0; i < ch.glyphs.length; i++) {
        const g = ch.glyphs[i]!;
        const learned =
          (g.kind === 'move' && state.discovered.moved) ||
          (g.kind === 'pulse' && state.discovered.pulsed) ||
          (g.kind === 'dash' && state.discovered.dashed) ||
          (g.kind === 'hold' && state.discovered.heldLantern);
        g.mesh.visible = state.phase === 'playing' && !learned;
        if (g.mesh.visible) {
          g.material.opacity = 0.55 + Math.sin(timeSec * 3.2 + i) * 0.18;
        }
      }

      for (let i = 0; i < ch.braziers.length; i++) {
        const bVis = ch.braziers[i]!;
        const bData = state.room.braziers[i];
        const visible = Boolean(bData && !bData.claimed);
        bVis.flameMesh.visible = visible;
        bVis.haloMesh.visible = visible;
        if (visible) {
          const bob = 1.0 + Math.sin(timeSec * 8 + i) * 0.08;
          bVis.flameMesh.scale.set(bob, bob * 1.35, bob);
          bVis.flameMesh.rotation.y = timeSec * 2.2 + i;
        }
      }

      for (let i = 0; i < ch.hazards.length; i++) {
        const hVis = ch.hazards[i]!;
        hVis.mesh.position.y = state.waterLevel + 0.025;
      }

      const targetPortcullisY = state.doorUnlocked ? -1.45 : 1.8;
      ch.doorPortcullis.position.y +=
        (targetPortcullisY - ch.doorPortcullis.position.y) * Math.min(1, dt * 4.5 + 0.05);

      for (let i = 0; i < ch.doorRunes.length; i++) {
        if (state.doorUnlocked) {
          ch.doorRunes[i]!.color.setRGB(0.55, 2.0, 1.8);
        } else {
          ch.doorRunes[i]!.color.set('#2b7a85');
        }
      }
      ch.doorBeacon.visible = state.doorUnlocked;
      ch.doorBeaconMaterial.opacity = state.doorUnlocked
        ? 0.28 + Math.sin(timeSec * 3.2) * 0.06
        : 0;
    }

    this.entities.update(state, timeSec, dt, Boolean(options?.freezeJitter));

    // Spring-damped mobile-first camera.
    const camHeight = state.phase === 'title' ? 8.2 : 9.4;
    const camBack = state.phase === 'title' ? 7.0 : 8.2;
    this.camTarget.set(state.player.x * 0.72, camHeight, state.player.z + camBack);
    this.lookTarget.set(state.player.x * 0.88, 0.65, state.player.z - 1.5);

    if (options?.freezeCamera) {
      this.camCurrent.copy(this.camTarget);
      this.lookCurrent.copy(this.lookTarget);
    } else {
      const spring = Math.min(1, dt * 6.5);
      this.camCurrent.lerp(this.camTarget, spring);
      this.lookCurrent.lerp(this.lookTarget, spring);
    }

    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTimer > 0 && !options?.freezeJitter) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      const decay = this.shakeTimer > 0 ? this.shakeIntensity : 0;
      shakeX = Math.sin(timeSec * 92) * decay;
      shakeY = Math.cos(timeSec * 114) * decay * 0.65;
      if (this.shakeTimer === 0) this.shakeIntensity = 0;
    }

    this.camera.position.set(
      this.camCurrent.x + shakeX,
      this.camCurrent.y + shakeY,
      this.camCurrent.z,
    );
    this.camera.lookAt(this.lookCurrent);

    this.composer.render();
  }

  getDiagnostics(): RendererDiagnostics {
    const isWebGL2 = this.renderer.capabilities.isWebGL2;
    return {
      backend: isWebGL2 ? 'webgl2' : 'webgl',
      webGpuSupported: this.webGpuSupported,
      dpr: this.renderer.getPixelRatio(),
      drawCalls: this.lastSceneDrawCalls,
      triangles: this.lastSceneTriangles,
      contextLost: this.contextLost,
    };
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResizeBound);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
    if (this.chamberVisuals) {
      this.chamberVisuals.dispose();
    }
    this.water.dispose();
    this.entities.dispose();
    this.stonePBR.dispose();
    this.envTexture.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
