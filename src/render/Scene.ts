import * as THREE from 'three';
import type { GameEvent } from '../game/Events.ts';
import type { WorldState } from '../game/State.ts';
import {
  buildChamberVisuals,
  createSharedUniforms,
  type ChamberVisuals,
  type SanctumSharedUniforms,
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
 * Top-level Three.js scene orchestrator:
 * - Caps pixel ratio at 1.5x to prevent 3x fragment overdraw on OLED phones
 * - Smooth spring-damped portrait-friendly elevated camera + 2-frame micro-shake
 * - Manages chamber rebuilds, water ripple buffer, entities, and context-loss recovery
 */
export class SanctumScene {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly shared: SanctumSharedUniforms;
  private readonly water: InteractiveWater;
  private readonly entities: EntityRenderer;

  private chamberVisuals: ChamberVisuals | null = null;
  private builtRoomSeed = -1;
  private builtChamberIndex = -1;

  private readonly camCurrent = new THREE.Vector3(0, 11.5, 12.2);
  private readonly camTarget = new THREE.Vector3(0, 11.5, 12.2);
  private readonly lookCurrent = new THREE.Vector3(0, 0.5, 4.0);
  private readonly lookTarget = new THREE.Vector3(0, 0.5, 4.0);

  private shakeTimer = 0;
  private shakeIntensity = 0;
  private contextLost = false;
  private readonly webGpuSupported: boolean;

  private readonly clearCalmColor = new THREE.Color('#1d566e');
  private readonly clearStormColor = new THREE.Color('#11354a');
  private readonly tmpBgColor = new THREE.Color('#1d566e');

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
    this.renderer.setClearColor('#1d566e', 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;

    this.shared = createSharedUniforms();
    this.scene.background = new THREE.Color('#1d566e');

    const width = Math.max(1, canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, canvas.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.5, 65);

    this.water = new InteractiveWater(this.shared, 36);
    this.scene.add(this.water.mesh);

    this.entities = new EntityRenderer(this.shared);
    this.scene.add(this.entities.group);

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
    this.camera.aspect = width / height;
    // Slightly widen FOV on narrow portrait viewports so the flooded courtyard feels spacious.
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

    this.chamberVisuals = buildChamberVisuals(state.room, this.shared);
    this.scene.add(this.chamberVisuals.group);
    this.builtRoomSeed = state.room.seed;
    this.builtChamberIndex = state.chamberIndex;
    this.water.clearRipples();

    // Snap camera immediately on chamber transition to avoid jarring sweep.
    this.camCurrent.set(state.player.x * 0.65, 11.4, state.player.z + 7.6);
    this.lookCurrent.set(state.player.x * 0.85, 0.4, state.player.z - 0.8);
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

    // Update shared Sea-of-Thieves atmospheric uniforms (bright sea-mist shifts stormier as water rises).
    this.shared.uTime.value = timeSec;
    this.shared.uWaterLevel.value = state.waterLevel;
    this.shared.uWaterPressure.value = state.waterPressure;
    this.shared.uFogNear.value = 14.5 - state.waterPressure * 3.2;
    this.shared.uFogFar.value = 38.0 - state.waterPressure * 8.0;
    this.shared.uHeightFogDensity.value = 0.12 + state.waterPressure * 0.18;

    this.tmpBgColor.lerpColors(this.clearCalmColor, this.clearStormColor, state.waterPressure);
    this.shared.uFogColor.value.copy(this.tmpBgColor);
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.tmpBgColor);
    }
    this.renderer.setClearColor(this.tmpBgColor, 1);

    // Update shrines, braziers, hazards, and sealed archway door.
    if (this.chamberVisuals) {
      const ch = this.chamberVisuals;

      for (let i = 0; i < ch.shrines.length; i++) {
        const sVis = ch.shrines[i]!;
        const sData = state.room.shrines[i];
        if (!sData) continue;

        for (let r = 0; r < sVis.runeMeshes.length; r++) {
          const isLit = r < sData.litRunes || sData.activated;
          const rMat = sVis.runeMaterials[r]!;
          rMat.color.set(isLit ? '#66ffea' : '#2b7a85');
          const shard = sVis.runeMeshes[r]!;
          shard.position.y = (isLit ? 0.72 : 0.6) + Math.sin(timeSec * 3.0 + r) * 0.04;
          shard.rotation.y = timeSec * (isLit ? 2.4 : 0.6) + r;
        }
        sVis.coreMaterial.opacity = sData.activated
          ? 0.78
          : 0.26 + sData.progress * 0.52;
        sVis.leyLineMat.color.set(sData.activated ? '#66ffea' : '#2c8a96');
        sVis.leyLineMat.opacity = sData.activated ? 0.85 : 0.28 + sData.progress * 0.45;
      }

      // Update Resonance Crystals & their ley-lines.
      for (let i = 0; i < ch.crystals.length; i++) {
        const cVis = ch.crystals[i]!;
        const cData = state.room.crystals[i];
        if (!cData) continue;
        const active = cData.locked || cData.lit;
        cVis.prismMesh.position.y = 1.32 + Math.sin(timeSec * (active ? 5.2 : 2.2) + i) * 0.09;
        cVis.prismMesh.rotation.y = timeSec * (active ? 3.4 : 1.0) + i;
        cVis.prismMat.color.set(
          cData.locked ? '#6effe2' : cData.lit ? '#ffe26a' : '#45d4f5',
        );
        const timerRatio =
          cData.locked
            ? 1
            : cData.lit && cData.maxChargeDuration > 0
              ? Math.max(0.25, cData.chargeTimer / cData.maxChargeDuration)
              : 0.85 + Math.sin(timeSec * 3.5 + i) * 0.12;
        cVis.ringMesh.scale.setScalar(timerRatio);
        cVis.ringMat.color.set(cData.locked ? '#6effe2' : cData.lit ? '#ffe26a' : '#62eaff');
        cVis.ringMat.opacity = active ? 0.85 : 0.38;
        cVis.leyLineMat.color.set(cData.locked ? '#6effe2' : cData.lit ? '#ffe26a' : '#2c8a96');
        cVis.leyLineMat.opacity = active ? 0.85 : 0.28;
      }

      // Update Sun Obelisks & their solar rings/ley-lines.
      for (let i = 0; i < ch.obelisks.length; i++) {
        const oVis = ch.obelisks[i]!;
        const oData = state.room.obelisks[i];
        if (!oData) continue;
        oVis.orbMat.color.set(oData.activated ? '#ffe678' : oData.progress > 0.05 ? '#ffbe55' : '#6f8e94');
        const orbScale = oData.activated ? 1.3 : 0.75 + oData.progress * 0.55;
        oVis.orbMesh.scale.setScalar(orbScale);
        oVis.ringMesh.position.y = 0.38 + oData.progress * 1.9;
        oVis.ringMat.opacity = oData.activated ? 0.85 : 0.35 + oData.progress * 0.5;
        oVis.leyLineMat.color.set(oData.activated ? '#ffe278' : '#2c8a96');
        oVis.leyLineMat.opacity = oData.activated ? 0.85 : 0.28 + oData.progress * 0.45;
      }

      // Update Diegetic Carved Floor Onboarding Glyphs (fade away once discovered!).
      for (let i = 0; i < ch.glyphs.length; i++) {
        const g = ch.glyphs[i]!;
        const learned =
          (g.kind === 'move' && state.discovered.moved) ||
          (g.kind === 'pulse' && state.discovered.pulsed) ||
          (g.kind === 'dash' && state.discovered.dashed) ||
          (g.kind === 'hold' && state.discovered.heldLantern);
        g.mesh.visible = state.phase === 'playing' && !learned;
        if (g.mesh.visible) {
          g.material.opacity = 0.52 + Math.sin(timeSec * 3.2 + i) * 0.18;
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

      // Smoothly lower the stone portcullis into the water when the archway unlocks.
      const targetPortcullisY = state.doorUnlocked ? -1.45 : 1.85;
      ch.doorPortcullis.position.y +=
        (targetPortcullisY - ch.doorPortcullis.position.y) * Math.min(1, dt * 4.5 + 0.05);

      for (let i = 0; i < ch.doorRunes.length; i++) {
        ch.doorRunes[i]!.color.set(state.doorUnlocked ? '#66ffea' : '#2b6f7a');
      }
      ch.doorBeaconMaterial.opacity = state.doorUnlocked
        ? 0.24 + Math.sin(timeSec * 3.2) * 0.06
        : 0;
    }

    // Update entities (player, enemies, rain, particles).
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

    this.renderer.render(this.scene, this.camera);
  }

  getDiagnostics(): RendererDiagnostics {
    const isWebGL2 = this.renderer.capabilities.isWebGL2;
    return {
      backend: isWebGL2 ? 'webgl2' : 'webgl',
      webGpuSupported: this.webGpuSupported,
      dpr: this.renderer.getPixelRatio(),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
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
    this.shared.uStoneTex.value.dispose();
    this.renderer.dispose();
  }
}
