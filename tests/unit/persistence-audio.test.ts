import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { ProceduralAudioEngine } from '../../src/engine/Audio.ts';
import { SaveManager, type KeyValAdapter } from '../../src/engine/Save.ts';
import type { GameEvent } from '../../src/game/Events.ts';
import { FIXED_DT, createEmptyIntent, hashWorldState } from '../../src/game/State.ts';
import { createWorld, stepWorld } from '../../src/game/World.ts';

function createMockAudioContext() {
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  });

  const connect = vi.fn();
  const mockCtx = {
    state: 'suspended' as AudioContextState,
    sampleRate: 44100,
    currentTime: 1.0,
    destination: {},
    resume: vi.fn(async () => {
      mockCtx.state = 'running';
    }),
    close: vi.fn(async () => {
      mockCtx.state = 'closed';
    }),
    createGain: vi.fn(() => ({ gain: param(), connect })),
    createBiquadFilter: vi.fn(() => ({
      type: 'lowpass',
      frequency: param(),
      Q: param(),
      connect,
    })),
    createOscillator: vi.fn(() => ({
      type: 'sine',
      frequency: param(),
      connect,
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createBuffer: vi.fn((_ch: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    })),
    createBufferSource: vi.fn(() => ({
      buffer: null,
      loop: false,
      connect,
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createStereoPanner: vi.fn(() => ({
      pan: param(),
      connect,
    })),
  };

  return mockCtx;
}

describe('Tier 3 Integration: SaveManager (IndexedDB) & ProceduralAudioEngine', () => {
  it('round-trips mid-run state through fake-indexeddb and restores exact state hash', async () => {
    const manager = new SaveManager();
    await manager.clearRun();

    const world = createWorld(777, 'playing');
    for (let i = 0; i < 30; i++) {
      stepWorld(world, { ...createEmptyIntent(), moveX: 0.4, moveZ: -0.8 }, FIXED_DT);
    }

    const saved = await manager.saveRun(world);
    expect(saved).toBe(true);

    const loaded = await manager.loadRun();
    expect(loaded).not.toBeNull();
    expect(hashWorldState(loaded!)).toBe(hashWorldState(world));

    await manager.clearRun();
    expect(await manager.loadRun()).toBeNull();
  });

  it('safely falls back to null on corrupted or mismatched schema saves', async () => {
    const backing = new Map<string, unknown>();
    const adapter: KeyValAdapter = {
      get: async <T>(k: string) => backing.get(k) as T | undefined,
      set: async (k: string, v: unknown) => {
        backing.set(k, v);
      },
      del: async (k: string) => {
        backing.delete(k);
      },
    };

    const manager = new SaveManager(adapter, 'test-key');

    // Title-phase states are not saved.
    expect(await manager.saveRun(createWorld(1, 'title'))).toBe(false);

    // Corrupted payload.
    backing.set('test-key', { schemaVersion: 1, state: { bad: true } });
    expect(await manager.loadRun()).toBeNull();

    // Schema mismatch.
    backing.set('test-key', { schemaVersion: 999, state: createWorld(1, 'playing') });
    expect(await manager.loadRun()).toBeNull();
  });

  it('unlocks Web Audio cleanly, modulates atmosphere, and synthesizes all gameplay events', async () => {
    const mockCtx = createMockAudioContext();
    const audio = new ProceduralAudioEngine(() => mockCtx as unknown as AudioContext);

    expect(audio.isUnlocked()).toBe(false);
    const unlocked = await audio.unlock();
    expect(unlocked).toBe(true);
    expect(audio.isUnlocked()).toBe(true);
    expect(mockCtx.resume).toHaveBeenCalledTimes(1);

    const world = createWorld(42, 'playing');
    world.waterPressure = 0.8;
    world.player.fuel = 15; // Critical fuel triggers heartbeat hum.
    audio.updateAtmosphere(world, FIXED_DT);

    const events: GameEvent[] = [
      { type: 'LanternIgnited', x: 0, z: 0 },
      { type: 'Footstep', x: 0, z: 0, surface: 'stone' },
      { type: 'Footstep', x: 0, z: 0, surface: 'shallow' },
      { type: 'Footstep', x: 0, z: 0, surface: 'deep' },
      { type: 'DashTriggered', x: 0, z: 0, dirX: 1, dirZ: 0 },
      { type: 'DashRecharged', x: 0, z: 0 },
      { type: 'LanternPulse', x: 0, z: 0, dirX: 0, dirZ: -1, radius: 4 },
      { type: 'EnemyTelegraph', enemyId: 1, archetype: 'lurker', x: 2, z: -2, targetX: 0, targetZ: 0 },
      { type: 'EnemyLunge', enemyId: 1, archetype: 'lurker', x: 2, z: -2 },
      { type: 'EnemyStunned', enemyId: 1, x: 2, z: -2, duration: 1 },
      { type: 'EnemyBanished', enemyId: 1, archetype: 'wraith', x: 2, z: -2 },
      { type: 'PlayerDamaged', amount: 18, remainingFuel: 40, x: 0, z: 0 },
      { type: 'ShrineProgress', shrineId: 1, litRunes: 2, totalRunes: 4, x: 0, z: 0 },
      { type: 'ShrineActivated', shrineId: 1, upgrade: 'flame_vigor', x: 0, z: 0 },
      { type: 'CrystalResonated', crystalId: 301, litCount: 1, totalCount: 3, x: 2, z: 0 },
      { type: 'CrystalFaded', crystalId: 301, x: 2, z: 0 },
      { type: 'ObeliskCharged', obeliskId: 401, x: -2, z: 0 },
      { type: 'BrazierClaimed', brazierId: 100, fuelRestored: 24, x: 0, z: 0 },
      { type: 'DoorUnlocked', x: 0, z: -6 },
      { type: 'ChamberEntered', chamberIndex: 1, seed: 123, archetype: 'tide_crossing' },
      { type: 'PlayerExtinguished', chamberIndex: 1, x: 0, z: 0 },
    ];

    audio.processEvents(events, world);
    expect(mockCtx.createOscillator.mock.calls.length).toBeGreaterThan(10);
    expect(mockCtx.createBufferSource.mock.calls.length).toBeGreaterThan(5);

    audio.dispose();
    expect(audio.isUnlocked()).toBe(false);
  });
});
