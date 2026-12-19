import { ProceduralAudioEngine } from './engine/Audio.ts';
import { createInputController } from './engine/Input.ts';
import { createFixedLoop } from './engine/Loop.ts';
import { SaveManager } from './engine/Save.ts';
import type { GameEvent } from './game/Events.ts';
import {
  FIXED_DT,
  createEmptyIntent,
  type GamePhase,
  type WorldState,
} from './game/State.ts';
import { createWorld, stepWorld } from './game/World.ts';
import { SanctumScene, type RendererDiagnostics } from './render/Scene.ts';

interface QASnapshot {
  phase: GamePhase;
  runSeed: number;
  tick: number;
  elapsed: number;
  chamberIndex: number;
  waterLevel: number;
  waterPressure: number;
  doorUnlocked: boolean;
  player: {
    x: number;
    z: number;
    fuel: number;
    maxFuel: number;
    dashReady: boolean;
    holdingLantern: boolean;
    iFrameTimer: number;
  };
  enemyCount: number;
  shrineCount: number;
  stats: WorldState['stats'];
  audioUnlocked: boolean;
  renderer: RendererDiagnostics;
}

declare global {
  interface Window {
    __QA_STATE__?: QASnapshot;
  }
}

interface QAConfig {
  enabled: boolean;
  seed: number;
  fixedTime: number | null;
  initialPhase: GamePhase;
}

function parseQAConfig(): QAConfig {
  const params = new URLSearchParams(window.location.search);
  const enabled = params.get('qa') === '1';
  const rawSeed = Number(params.get('seed'));
  const seed = Number.isFinite(rawSeed) && rawSeed > 0 ? Math.floor(rawSeed) : 42;
  const rawFixed = params.get('fixedTime');
  const parsedFixed = rawFixed !== null ? Number(rawFixed) : NaN;
  const fixedTime = Number.isFinite(parsedFixed) ? parsedFixed : null;
  const rawPhase = params.get('phase');
  const initialPhase: GamePhase =
    rawPhase === 'playing' || rawPhase === 'extinguished' ? rawPhase : 'title';

  return { enabled, seed, fixedTime, initialPhase };
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('sanctum-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    throw new Error('Missing #sanctum-canvas element.');
  }

  const qa = parseQAConfig();
  const saveManager = new SaveManager();
  const audio = new ProceduralAudioEngine();
  const scene = new SanctumScene(canvas);

  let state: WorldState;
  if (qa.enabled) {
    state = createWorld(qa.seed, qa.initialPhase);
  } else {
    const saved = await saveManager.loadRun();
    if (saved && saved.phase === 'playing') {
      state = saved;
    } else {
      const randomSeed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
      state = createWorld(randomSeed, 'title');
    }
  }

  const reusableIntent = createEmptyIntent();
  const reusableEvents: GameEvent[] = [];

  const publishQAState = (): void => {
    window.__QA_STATE__ = {
      phase: state.phase,
      runSeed: state.runSeed,
      tick: state.tick,
      elapsed: state.elapsed,
      chamberIndex: state.chamberIndex,
      waterLevel: state.waterLevel,
      waterPressure: state.waterPressure,
      doorUnlocked: state.doorUnlocked,
      player: {
        x: state.player.x,
        z: state.player.z,
        fuel: state.player.fuel,
        maxFuel: state.player.maxFuel,
        dashReady: state.player.dashReady,
        holdingLantern: state.player.holdingLantern,
        iFrameTimer: state.player.iFrameTimer,
      },
      enemyCount: state.enemies.length,
      shrineCount: state.room.shrines.length,
      stats: { ...state.stats },
      audioUnlocked: audio.isUnlocked(),
      renderer: scene.getDiagnostics(),
    };
  };

  const input = createInputController(canvas, () => {
    void audio.unlock();
  });

  const handleLifecycleSave = (): void => {
    if (qa.enabled) return;
    if (state.phase === 'playing') {
      void saveManager.saveRun(state);
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      handleLifecycleSave();
    }
  });
  window.addEventListener('pagehide', handleLifecycleSave);

  // If fixedTime is requested in QA mode, render a frozen deterministic frame immediately
  // while still allowing interactive synthetic touch inputs to step on subsequent frames.
  if (qa.enabled && qa.fixedTime !== null) {
    // Seed deterministic ambient ripples on open water so specular glints appear cleanly in QA shots.
    scene.processEvents(
      [
        {
          type: 'RippleSpawned',
          x: state.player.x - 1.3,
          z: state.player.z - 2.4,
          strength: 0.95,
          kind: 'shrine',
        },
        {
          type: 'RippleSpawned',
          x: state.player.x + 1.8,
          z: state.player.z - 3.6,
          strength: 0.85,
          kind: 'enemy_telegraph',
        },
      ],
      Math.max(0, qa.fixedTime - 0.55),
    );
    scene.render(state, qa.fixedTime, 0, { freezeCamera: true, freezeJitter: true });
    publishQAState();
    return;
  }

  const loop = createFixedLoop(
    {
      onFixedUpdate: (dt) => {
        const nowMs = performance.now();
        input.sampleIntent(nowMs, state.player.x, state.player.z, reusableIntent);
        stepWorld(state, reusableIntent, dt, reusableEvents);

        scene.processEvents(reusableEvents, state.elapsed);
        audio.processEvents(reusableEvents, state);
        audio.updateAtmosphere(state, dt);

        if (!qa.enabled) {
          for (let i = 0; i < reusableEvents.length; i++) {
            const type = reusableEvents[i]!.type;
            if (
              type === 'ShrineActivated' ||
              type === 'CrystalResonated' ||
              type === 'ObeliskCharged' ||
              type === 'DoorUnlocked' ||
              type === 'ChamberEntered'
            ) {
              void saveManager.saveRun(state);
            } else if (type === 'PlayerExtinguished') {
              void saveManager.clearRun();
            }
          }
        }
      },
      onRender: (_alpha, frameDeltaSec) => {
        scene.render(state, state.elapsed, frameDeltaSec, {
          freezeCamera: false,
          freezeJitter: qa.enabled,
        });
        publishQAState();
      },
    },
    FIXED_DT,
  );

  // Initial render before RAF ticks so first paint is immediate.
  scene.render(state, state.elapsed, 0, { freezeCamera: true, freezeJitter: qa.enabled });
  publishQAState();
  loop.start();
}

void bootstrap();
