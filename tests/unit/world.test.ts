import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../src/game/Events.ts';
import {
  DASH_IFRAME_SEC,
  FIXED_DT,
  createEmptyIntent,
  getFloorElevationAt,
  getWaterDepthAt,
  hashWorldState,
} from '../../src/game/State.ts';
import { createWorld, stepWorld } from '../../src/game/World.ts';

describe('World headless simulation mechanics', () => {
  it('starts in title state and ignites seamlessly on first tap', () => {
    const world = createWorld(42, 'title');
    expect(world.phase).toBe('title');

    const idleEvents = stepWorld(world, createEmptyIntent(), FIXED_DT);
    expect(world.phase).toBe('title');
    expect(idleEvents.some((e) => e.type === 'LanternIgnited')).toBe(false);

    const tapIntent = { ...createEmptyIntent(), tapIgnite: true };
    const igniteEvents = stepWorld(world, tapIntent, FIXED_DT);
    expect(world.phase).toBe('playing');
    expect(igniteEvents.some((e) => e.type === 'LanternIgnited')).toBe(true);
    expect(
      igniteEvents.some((e) => e.type === 'RippleSpawned' && e.strength === 1.0),
    ).toBe(true);
  });

  it('moves the player smoothly and clamps strictly inside chamber walls', () => {
    const world = createWorld(42, 'playing');
    world.enemies = [];

    const moveNorth = { ...createEmptyIntent(), moveX: 0, moveZ: -1 };
    const startZ = world.player.z;
    for (let i = 0; i < 60; i++) {
      stepWorld(world, moveNorth, FIXED_DT);
    }
    expect(world.player.z).toBeLessThan(startZ);

    // Drive hard into the corner for 5 seconds and assert no out-of-bounds tunneling.
    const driveCorner = { ...createEmptyIntent(), moveX: 2, moveZ: -2 };
    for (let i = 0; i < 300; i++) {
      stepWorld(world, driveCorner, FIXED_DT);
    }
    expect(world.player.x).toBeLessThanOrEqual(world.room.halfWidth);
    expect(world.player.x).toBeGreaterThanOrEqual(-world.room.halfWidth);
    expect(world.player.z).toBeLessThanOrEqual(world.room.halfDepth);
    expect(world.player.z).toBeGreaterThanOrEqual(-world.room.halfDepth);
  });

  it('grants 250ms i-frames, emits RippleSpawned strength 1.0, and recharges dash', () => {
    const world = createWorld(42, 'playing');
    world.enemies = [];

    const dashIntent = {
      ...createEmptyIntent(),
      dash: true,
      dashDirX: 0,
      dashDirZ: -1,
    };
    const events = stepWorld(world, dashIntent, FIXED_DT);

    expect(world.player.iFrameTimer).toBeCloseTo(DASH_IFRAME_SEC, 5);
    expect(world.player.dashReady).toBe(false);
    expect(events.some((e) => e.type === 'DashTriggered')).toBe(true);
    expect(
      events.some(
        (e) => e.type === 'RippleSpawned' && e.kind === 'dash' && e.strength === 1.0,
      ),
    ).toBe(true);

    let recharged = false;
    for (let i = 0; i < 120; i++) {
      const ev = stepWorld(world, createEmptyIntent(), FIXED_DT);
      if (ev.some((e) => e.type === 'DashRecharged')) {
        recharged = true;
        break;
      }
    }
    expect(recharged).toBe(true);
    expect(world.player.dashReady).toBe(true);
  });

  it('stuns and banishes enemies with Lantern Pulse and expands light on Hold', () => {
    const world = createWorld(42, 'playing');
    const enemy = world.enemies[0]!;
    enemy.x = world.player.x;
    enemy.z = world.player.z - 2.0;
    enemy.hp = 2;

    const baseRadius = world.player.lightRadius;
    const holdEvents = stepWorld(
      world,
      { ...createEmptyIntent(), holdLantern: true },
      FIXED_DT,
    );
    expect(world.player.holdingLantern).toBe(true);
    expect(world.player.lightRadius).toBeGreaterThan(baseRadius);
    expect(holdEvents.some((e) => e.type === 'LanternHoldChanged' && e.active)).toBe(true);
    expect(enemy.aiState).toBe('stunned');

    // Release hold and cast two pulses to banish the enemy.
    const pulseEvents1 = stepWorld(
      world,
      { ...createEmptyIntent(), pulse: true, pulseDirX: 0, pulseDirZ: 0 },
      FIXED_DT,
    );
    expect(pulseEvents1.some((e) => e.type === 'LanternPulse')).toBe(true);
    expect(enemy.hp).toBe(1);

    // Wait out pulse cooldown, reposition enemy close, and finish it.
    for (let i = 0; i < 40; i++) {
      stepWorld(world, createEmptyIntent(), FIXED_DT);
    }
    enemy.x = world.player.x;
    enemy.z = world.player.z - 1.5;

    const pulseEvents2 = stepWorld(
      world,
      { ...createEmptyIntent(), pulse: true, pulseDirX: 0, pulseDirZ: -1 },
      FIXED_DT,
    );
    expect(pulseEvents2.some((e) => e.type === 'EnemyBanished')).toBe(true);
    expect(world.stats.enemiesBanished).toBe(1);
  });

  it('telegraphs enemy lunges, damages unprotected players, and respects dash i-frames', () => {
    const world = createWorld(101, 'playing');
    const lurker = world.enemies.find((e) => e.archetype === 'lurker')!;
    lurker.x = world.player.x;
    lurker.z = world.player.z - 2.2;
    lurker.stateTimer = 0;
    world.enemies = [lurker];

    // Step until lurker telegraphs and lunges.
    const allEvents: GameEvent[] = [];
    for (let i = 0; i < 75; i++) {
      allEvents.push(...stepWorld(world, createEmptyIntent(), FIXED_DT));
    }
    expect(allEvents.some((e) => e.type === 'EnemyTelegraph')).toBe(true);
    expect(allEvents.some((e) => e.type === 'EnemyLunge')).toBe(true);
    expect(allEvents.some((e) => e.type === 'PlayerDamaged')).toBe(true);

    // Now test i-frames blocking Wraith surge damage.
    const wraithWorld = createWorld(202, 'playing');
    const wraith = wraithWorld.enemies.find((e) => e.archetype === 'wraith')!;
    wraith.x = wraithWorld.player.x;
    wraith.z = wraithWorld.player.z - 1.8;
    wraith.aiState = 'telegraph';
    wraith.stateTimer = FIXED_DT * 0.5;
    wraithWorld.enemies = [wraith];

    const fuelBefore = wraithWorld.player.fuel;
    const dodgeEvents = stepWorld(
      wraithWorld,
      { ...createEmptyIntent(), dash: true, dashDirX: 1, dashDirZ: 0 },
      FIXED_DT,
    );
    expect(dodgeEvents.some((e) => e.type === 'EnemyLunge')).toBe(true);
    expect(dodgeEvents.some((e) => e.type === 'PlayerDamaged')).toBe(false);
    expect(wraithWorld.player.fuel).toBeGreaterThan(fuelBefore - 1);
  });

  it('lights shrine runes sequentially, unlocks the archway, claims braziers, and advances chambers', () => {
    const world = createWorld(42, 'playing');
    world.enemies = [];

    // Claim a brazier first after spending some fuel.
    const brazier = world.room.braziers[0]!;
    world.player.fuel = 50;
    world.player.x = brazier.x;
    world.player.z = brazier.z;
    const brazierEvents = stepWorld(world, createEmptyIntent(), FIXED_DT);
    expect(brazierEvents.some((e) => e.type === 'BrazierClaimed')).toBe(true);
    expect(world.player.fuel).toBeGreaterThan(60);

    // Stand on the chamber shrine until all 4 runes light and the exit unlocks.
    const shrine = world.room.shrines[0]!;
    world.player.x = shrine.x;
    world.player.z = shrine.z;

    const shrineEvents: GameEvent[] = [];
    for (let i = 0; i < 160; i++) {
      shrineEvents.push(...stepWorld(world, createEmptyIntent(), FIXED_DT));
    }
    expect(shrineEvents.filter((e) => e.type === 'ShrineProgress').length).toBeGreaterThanOrEqual(
      4,
    );
    expect(shrineEvents.some((e) => e.type === 'ShrineActivated')).toBe(true);
    expect(shrineEvents.some((e) => e.type === 'DoorUnlocked')).toBe(true);
    expect(world.doorUnlocked).toBe(true);

    // Step through the unlocked north archway to enter chamber 1.
    world.player.x = world.room.exitX;
    world.player.z = world.room.exitZ;
    const transitionEvents = stepWorld(world, createEmptyIntent(), FIXED_DT);
    expect(
      transitionEvents.some((e) => e.type === 'ChamberEntered' && e.chamberIndex === 1),
    ).toBe(true);
    expect(world.chamberIndex).toBe(1);
    expect(world.stats.chambersCleared).toBe(1);
  });

  it('escalates rising water pressure, handles extinguishment, and seamlessly restarts on tap', () => {
    const world = createWorld(42, 'playing');
    world.enemies = [];
    const initialWater = world.waterLevel;

    let sawSurge = false;
    for (let i = 0; i < 1300; i++) {
      const ev = stepWorld(world, createEmptyIntent(), FIXED_DT);
      if (ev.some((e) => e.type === 'WaterSurge')) sawSurge = true;
    }
    expect(world.waterLevel).toBeGreaterThan(initialWater);
    expect(sawSurge).toBe(true);
    expect(getFloorElevationAt(world.room, world.room.spawnX, world.room.spawnZ)).toBeGreaterThan(
      0,
    );
    expect(getWaterDepthAt(world, 0, 0)).toBeGreaterThanOrEqual(0);

    // Drain lantern completely and verify extinguishment + restart flow.
    world.player.fuel = 0.01;
    const extEvents = stepWorld(world, createEmptyIntent(), FIXED_DT);
    expect(world.phase).toBe('extinguished');
    expect(extEvents.some((e) => e.type === 'PlayerExtinguished')).toBe(true);

    // Advance past brief settle delay, then tap to ignite a fresh run.
    for (let i = 0; i < 45; i++) {
      stepWorld(world, createEmptyIntent(), FIXED_DT);
    }
    const prevHash = hashWorldState(world);
    const restartEvents = stepWorld(
      world,
      { ...createEmptyIntent(), tapIgnite: true },
      FIXED_DT,
    );
    expect(world.phase).toBe('playing');
    expect(world.chamberIndex).toBe(0);
    expect(restartEvents.some((e) => e.type === 'LanternIgnited')).toBe(true);
    expect(hashWorldState(world)).not.toBe(prevHash);
  });
});
