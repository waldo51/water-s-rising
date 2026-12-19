import { describe, expect, it } from 'vitest';
import { GestureClassifier } from '../../src/engine/Input.ts';

const VIEWPORT = { width: 390, height: 844 };

describe('GestureClassifier one-thumb controls', () => {
  it('classifies floating drag movement with deadzone and touch anchor ripple', () => {
    const gc = new GestureClassifier();
    gc.onPointerDown(1, 200, 620, 1000, VIEWPORT);

    // Small movement within deadzone -> zero velocity.
    gc.onPointerMove(1, 204, 616, 1040);
    let intent = gc.sampleIntent(1040, 0, 0);
    expect(intent.moveX).toBe(0);
    expect(intent.moveZ).toBe(0);

    // Slow drag past deadzone -> normalized movement + one-shot touch anchor ripple.
    gc.onPointerMove(1, 200, 560, 1250);
    intent = gc.sampleIntent(1250, 1, 2);
    expect(intent.dash).toBe(false);
    expect(intent.moveX).toBeCloseTo(0, 3);
    expect(intent.moveZ).toBeLessThan(-0.7);
    expect(intent.touchAnchorX).toBeDefined();

    // Touch anchor is consumed on next sample.
    const next = gc.sampleIntent(1266, 1, 2);
    expect(next.touchAnchorX).toBeUndefined();

    gc.onPointerUp(1, 200, 560, 1300, VIEWPORT);
    const released = gc.sampleIntent(1316, 1, 2);
    expect(released.moveX).toBe(0);
    expect(released.moveZ).toBe(0);
  });

  it('classifies a quick flick within 80 ms as a directional dash', () => {
    const gc = new GestureClassifier();
    gc.onPointerDown(2, 195, 600, 2000, VIEWPORT);
    gc.onPointerMove(2, 245, 600, 2045);

    const intent = gc.sampleIntent(2050, 0, 0);
    expect(intent.dash).toBe(true);
    expect(intent.dashDirX).toBeCloseTo(1, 3);
    expect(intent.dashDirZ).toBeCloseTo(0, 3);

    // One-shot dash flag resets after sampling.
    const after = gc.sampleIntent(2066, 0, 0);
    expect(after.dash).toBe(false);
  });

  it('classifies a short stationary tap as Lantern Pulse and tapIgnite', () => {
    const gc = new GestureClassifier();
    gc.onPointerDown(3, 300, 422, 3000, VIEWPORT);
    gc.onPointerUp(3, 304, 422, 3110, VIEWPORT);

    const intent = gc.sampleIntent(3120, 0, 0);
    expect(intent.tapIgnite).toBe(true);
    expect(intent.pulse).toBe(true);
    expect(intent.pulseDirX).toBeGreaterThan(0.8);
  });

  it('classifies a stationary press & hold as Raise Lantern until released or cancelled', () => {
    const gc = new GestureClassifier();
    gc.onPointerDown(4, 195, 500, 4000, VIEWPORT);

    let intent = gc.sampleIntent(4150, 0, 0);
    expect(intent.holdLantern).toBe(false);

    intent = gc.sampleIntent(4280, 0, 0);
    expect(intent.holdLantern).toBe(true);
    expect(gc.getActivePointerPosition()).toEqual({ x: 195, y: 500 });

    gc.onPointerCancel(4);
    intent = gc.sampleIntent(4320, 0, 0);
    expect(intent.holdLantern).toBe(false);
    expect(gc.getActivePointerPosition()).toBeNull();
  });
});
