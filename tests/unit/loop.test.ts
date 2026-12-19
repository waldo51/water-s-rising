import { describe, expect, it } from 'vitest';
import { createFixedLoop } from '../../src/engine/Loop.ts';
import { FIXED_DT } from '../../src/game/State.ts';

describe('Fixed 60 Hz simulation loop', () => {
  it('steps exact fixed timesteps and computes interpolation alpha', () => {
    let fixedSteps = 0;
    let lastAlpha = -1;

    const loop = createFixedLoop({
      onFixedUpdate: (dt) => {
        expect(dt).toBeCloseTo(FIXED_DT, 6);
        fixedSteps += 1;
      },
      onRender: (alpha) => {
        lastAlpha = alpha;
      },
    });

    // First frame initializes timestamp.
    expect(loop.tickFrame(1000)).toBe(0);
    // Advance 25 ms (~1.5 fixed steps).
    expect(loop.tickFrame(1025)).toBe(1);
    expect(fixedSteps).toBe(1);
    expect(lastAlpha).toBeGreaterThan(0.4);
    expect(lastAlpha).toBeLessThan(0.6);
  });

  it('clamps huge frame deltas after tab backgrounding to prevent spiral-of-death', () => {
    let fixedSteps = 0;
    const loop = createFixedLoop({
      onFixedUpdate: () => {
        fixedSteps += 1;
      },
      onRender: () => {},
    });

    loop.tickFrame(1000);
    // Simulate 15 seconds backgrounded in iOS Safari.
    const steps = loop.tickFrame(16_000);
    expect(steps).toBeLessThanOrEqual(6);
    expect(fixedSteps).toBe(steps);
  });
});
