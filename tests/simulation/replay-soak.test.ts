import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../src/game/Events.ts';
import {
  FIXED_DT,
  MAX_ENEMIES_PER_CHAMBER,
  createEmptyIntent,
  hashWorldState,
  type InputIntent,
} from '../../src/game/State.ts';
import { createWorld, stepWorld } from '../../src/game/World.ts';

function scriptedIntentForTick(tick: number): InputIntent {
  const intent = createEmptyIntent();
  if (tick === 1) {
    intent.tapIgnite = true;
    return intent;
  }

  const angle = tick * 0.045;
  intent.moveX = Math.cos(angle);
  intent.moveZ = Math.sin(angle);

  if (tick % 95 === 0) {
    intent.dash = true;
    intent.dashDirX = intent.moveX;
    intent.dashDirZ = intent.moveZ;
  }
  if (tick % 65 === 0) {
    intent.pulse = true;
    intent.pulseDirX = 0;
    intent.pulseDirZ = 0;
  }
  if (tick % 180 >= 140 && tick % 180 <= 165) {
    intent.holdLantern = true;
  }
  if (tick % 120 === 10) {
    intent.touchAnchorX = intent.moveX * 2;
    intent.touchAnchorZ = intent.moveZ * 2;
  }
  return intent;
}

describe('Deterministic replay & 10,000-tick headless soak', () => {
  it('produces identical final state hashes across independent deterministic replays', () => {
    const runA = createWorld(20261219, 'title');
    const runB = createWorld(20261219, 'title');

    for (let tick = 1; tick <= 2000; tick++) {
      const intent = scriptedIntentForTick(tick);
      stepWorld(runA, intent, FIXED_DT);
      stepWorld(runB, intent, FIXED_DT);
    }

    expect(hashWorldState(runA)).toBe(hashWorldState(runB));
    expect(runA.player.x).toBe(runB.player.x);
    expect(runA.player.z).toBe(runB.player.z);
    expect(runA.player.fuel).toBe(runB.player.fuel);
  });

  it('survives a 10,000-tick soak with zero NaNs, zero out-of-bounds tunneling, and bounded entities', () => {
    const world = createWorld(9001, 'title');
    const reusableEvents: GameEvent[] = [];

    for (let tick = 1; tick <= 10_000; tick++) {
      const intent = scriptedIntentForTick(tick);
      if (world.phase === 'extinguished' && world.extinguishedTimer >= 0.7) {
        intent.tapIgnite = true;
      }

      stepWorld(world, intent, FIXED_DT, reusableEvents);

      expect(Number.isFinite(world.player.x)).toBe(true);
      expect(Number.isFinite(world.player.z)).toBe(true);
      expect(Number.isFinite(world.player.vx)).toBe(true);
      expect(Number.isFinite(world.player.vz)).toBe(true);
      expect(Number.isFinite(world.player.fuel)).toBe(true);
      expect(Number.isFinite(world.waterLevel)).toBe(true);

      expect(Math.abs(world.player.x)).toBeLessThanOrEqual(world.room.halfWidth);
      expect(Math.abs(world.player.z)).toBeLessThanOrEqual(world.room.halfDepth);
      expect(world.enemies.length).toBeLessThanOrEqual(MAX_ENEMIES_PER_CHAMBER);

      for (let i = 0; i < world.enemies.length; i++) {
        const e = world.enemies[i]!;
        expect(Number.isFinite(e.x)).toBe(true);
        expect(Number.isFinite(e.z)).toBe(true);
        expect(Math.abs(e.x)).toBeLessThanOrEqual(world.room.halfWidth);
        expect(Math.abs(e.z)).toBeLessThanOrEqual(world.room.halfDepth);
      }
    }
  });
});
