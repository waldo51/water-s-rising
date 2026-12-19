import { FIXED_DT } from '../game/State.ts';

export const MAX_FRAME_DELTA_SEC = 0.1;

export interface FixedLoopCallbacks {
  onFixedUpdate: (dt: number) => void;
  onRender: (alpha: number, frameDeltaSec: number) => void;
}

export interface FixedLoopController {
  start(): void;
  stop(): void;
  tickFrame(nowMs: number): number;
  isRunning(): boolean;
}

/**
 * Fixed 60 Hz simulation accumulator loop with clamped frame delta (100 ms max)
 * and smooth interpolation alpha for 60 Hz and 120 Hz ProMotion displays.
 */
export function createFixedLoop(
  callbacks: FixedLoopCallbacks,
  fixedDt = FIXED_DT,
  maxFrameDeltaSec = MAX_FRAME_DELTA_SEC,
): FixedLoopController {
  let running = false;
  let rafId = 0;
  let lastTimeMs: number | null = null;
  let accumulator = 0;

  function tickFrame(nowMs: number): number {
    if (lastTimeMs === null) {
      lastTimeMs = nowMs;
      callbacks.onRender(0, 0);
      return 0;
    }

    const rawDeltaSec = Math.max(0, (nowMs - lastTimeMs) / 1000);
    lastTimeMs = nowMs;
    const clampedDelta = Math.min(rawDeltaSec, maxFrameDeltaSec);
    accumulator += clampedDelta;

    let steps = 0;
    const maxSteps = 8;
    while (accumulator >= fixedDt && steps < maxSteps) {
      callbacks.onFixedUpdate(fixedDt);
      accumulator -= fixedDt;
      steps += 1;
    }

    const alpha = Math.max(0, Math.min(1, accumulator / fixedDt));
    callbacks.onRender(alpha, clampedDelta);
    return steps;
  }

  function frame(nowMs: number): void {
    if (!running) return;
    tickFrame(nowMs);
    rafId = requestAnimationFrame(frame);
  }

  return {
    start(): void {
      if (running) return;
      running = true;
      lastTimeMs = null;
      accumulator = 0;
      rafId = requestAnimationFrame(frame);
    },
    stop(): void {
      if (!running) return;
      running = false;
      cancelAnimationFrame(rafId);
      lastTimeMs = null;
    },
    tickFrame,
    isRunning(): boolean {
      return running;
    },
  };
}
