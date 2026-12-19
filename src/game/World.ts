import {
  resolveCircleRoomAndPillars,
  spawnChamberEnemies,
  updateEnemies,
} from './EnemyAI.ts';
import type { FootstepSurface, GameEvent, UpgradeId } from './Events.ts';
import { createPRNG, deriveSeed, normalizeSeed } from './PRNG.ts';
import { generateRoom } from './RoomGen.ts';
import {
  BASE_FUEL_DRAIN_PER_SEC,
  BASE_LIGHT_RADIUS,
  DASH_COOLDOWN_SEC,
  DASH_DURATION_SEC,
  DASH_IFRAME_SEC,
  DASH_SPEED,
  FIXED_DT,
  HOLD_FLARE_RADIUS,
  HOLD_FUEL_DRAIN_PER_SEC,
  MAX_WATER_FUEL_DRAIN_BONUS,
  PLAYER_BASE_SPEED,
  PLAYER_DEEP_WATER_SPEED_MULT,
  PLAYER_HOLD_SPEED_MULT,
  PLAYER_RADIUS,
  PULSE_BASE_RADIUS,
  PULSE_COOLDOWN_SEC,
  PULSE_DAMAGE,
  PULSE_FUEL_COST,
  PULSE_STUN_SEC,
  STATE_VERSION,
  getWaterDepthAt,
  type GamePhase,
  type InputIntent,
  type UpgradeCounts,
  type WorldState,
} from './State.ts';

const SHRINE_CHARGE_RATE = 0.48; // ~2.1s to light all 4 carved runes
const OBELISK_PASSIVE_CHARGE_RATE = 0.16; // Slow wake if standing close
const OBELISK_HOLD_CHARGE_RATE = 0.62; // Fast solar charge when raising lantern!
const WATER_RISE_DURATION_SEC = 85;
const EXTINGUISHED_RESTART_DELAY_SEC = 0.6;

function computeMaxFuel(upgrades: UpgradeCounts): number {
  return 100 + upgrades.flame_vigor * 20;
}

function computeDashCooldown(upgrades: UpgradeCounts): number {
  return Math.max(0.55, DASH_COOLDOWN_SEC * Math.pow(0.84, upgrades.tidal_dash));
}

function computePulseRadius(upgrades: UpgradeCounts): number {
  return PULSE_BASE_RADIUS + upgrades.solar_pulse * 0.9;
}

function computeLightRadius(
  fuel: number,
  maxFuel: number,
  holdingLantern: boolean,
  upgrades: UpgradeCounts,
): number {
  const ratio = Math.max(0.18, Math.min(1, fuel / Math.max(1, maxFuel)));
  const base = (BASE_LIGHT_RADIUS + upgrades.deep_sight * 1.1) * (0.45 + 0.55 * ratio);
  return holdingLantern ? base * 1.6 : base;
}

function applyUpgrade(state: WorldState, upgrade: UpgradeId): void {
  state.upgrades[upgrade] += 1;
  state.player.maxFuel = computeMaxFuel(state.upgrades);
  if (upgrade === 'flame_vigor') {
    state.player.fuel = Math.min(state.player.maxFuel, state.player.fuel + 30);
  } else {
    state.player.fuel = Math.min(state.player.maxFuel, state.player.fuel + 18);
  }
}

function setupChamber(
  state: WorldState,
  chamberIndex: number,
  events?: GameEvent[],
): void {
  const rng = createPRNG(state.rngState);
  const room = generateRoom(state.runSeed, chamberIndex);
  const spawned = spawnChamberEnemies(room, chamberIndex, rng, state.nextEntityId);

  state.chamberIndex = chamberIndex;
  state.chamberElapsed = 0;
  state.room = room;
  state.enemies = spawned.enemies;
  state.nextEntityId = spawned.nextEntityId;
  state.activePulses.length = 0;
  state.doorUnlocked = false;

  const baseWater = Math.min(0.28, 0.1 + chamberIndex * 0.02);
  state.minWaterLevel = baseWater;
  state.maxWaterLevel = 0.62;
  state.waterLevel = baseWater;
  state.waterPressure = 0;
  state.waterSurgeStage = 0;

  state.player.x = room.spawnX;
  state.player.z = room.spawnZ;
  state.player.vx = 0;
  state.player.vz = 0;
  state.player.facingX = 0;
  state.player.facingZ = -1;
  state.player.dashTimer = 0;
  state.player.iFrameTimer = 0.35;
  state.player.holdingLantern = false;
  state.player.stepAccumulator = 0;

  state.rngState = rng.getState();

  if (events) {
    events.push({
      type: 'ChamberEntered',
      chamberIndex,
      seed: room.seed,
      archetype: room.archetype,
    });
    events.push({
      type: 'RippleSpawned',
      x: room.spawnX,
      z: room.spawnZ,
      strength: 0.75,
      kind: 'footstep',
    });
  }
}

export function createWorld(seed = 42, initialPhase: GamePhase = 'title'): WorldState {
  const runSeed = normalizeSeed(seed);
  const rng = createPRNG(deriveSeed(runSeed, 1));
  const upgrades: UpgradeCounts = {
    flame_vigor: 0,
    tidal_dash: 0,
    solar_pulse: 0,
    deep_sight: 0,
  };

  const room = generateRoom(runSeed, 0);
  const spawned = spawnChamberEnemies(room, 0, rng, 1);

  const maxFuel = computeMaxFuel(upgrades);
  return {
    version: STATE_VERSION,
    phase: initialPhase,
    runSeed,
    rngState: rng.getState(),
    tick: 0,
    elapsed: 0,
    chamberIndex: 0,
    chamberElapsed: 0,
    extinguishedTimer: 0,
    waterLevel: 0.1,
    minWaterLevel: 0.1,
    maxWaterLevel: 0.62,
    waterPressure: 0,
    waterSurgeStage: 0,
    rainRippleTimer: 0.25,
    doorUnlocked: false,
    upgrades,
    discovered: {
      moved: false,
      dashed: false,
      pulsed: false,
      heldLantern: false,
    },
    player: {
      x: room.spawnX,
      z: room.spawnZ,
      vx: 0,
      vz: 0,
      facingX: 0,
      facingZ: -1,
      radius: PLAYER_RADIUS,
      fuel: maxFuel,
      maxFuel,
      dashTimer: 0,
      dashCooldown: 0,
      dashReady: true,
      iFrameTimer: 0,
      dashDirX: 0,
      dashDirZ: -1,
      holdingLantern: false,
      pulseCooldown: 0,
      stepAccumulator: 0,
      hurtFlashTimer: 0,
      lightRadius: computeLightRadius(maxFuel, maxFuel, false, upgrades),
    },
    room,
    enemies: spawned.enemies,
    activePulses: [],
    nextEntityId: spawned.nextEntityId,
    stats: {
      chambersCleared: 0,
      shrinesLit: 0,
      enemiesBanished: 0,
      dashesUsed: 0,
      pulsesCast: 0,
    },
  };
}

function triggerLanternPulse(
  state: WorldState,
  intent: InputIntent,
  events: GameEvent[],
): void {
  const p = state.player;
  if (p.pulseCooldown > 0 || p.fuel <= 1) {
    return;
  }

  // Aim toward explicit pulse direction, or auto-lock nearest enemy / unlit resonance crystal.
  let dirX = intent.pulseDirX;
  let dirZ = intent.pulseDirZ;
  const dirLen = Math.hypot(dirX, dirZ);

  if (dirLen < 0.2) {
    let bestDist = Infinity;
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i]!;
      const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d < bestDist) {
        bestDist = d;
        dirX = e.x - p.x;
        dirZ = e.z - p.z;
      }
    }
    for (let i = 0; i < state.room.crystals.length; i++) {
      const c = state.room.crystals[i]!;
      if (c.locked) continue;
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < bestDist) {
        bestDist = d;
        dirX = c.x - p.x;
        dirZ = c.z - p.z;
      }
    }
    const lockLen = Math.hypot(dirX, dirZ);
    if (lockLen > 1e-4) {
      dirX /= lockLen;
      dirZ /= lockLen;
    } else {
      dirX = p.facingX;
      dirZ = p.facingZ;
    }
  } else {
    dirX /= dirLen;
    dirZ /= dirLen;
  }

  p.facingX = dirX;
  p.facingZ = dirZ;
  p.pulseCooldown = PULSE_COOLDOWN_SEC;
  p.fuel = Math.max(1, p.fuel - PULSE_FUEL_COST);
  state.stats.pulsesCast += 1;
  state.discovered.pulsed = true;

  const radius = computePulseRadius(state.upgrades);
  const stunDuration = PULSE_STUN_SEC + state.upgrades.solar_pulse * 0.35;

  state.activePulses.push({
    x: p.x,
    z: p.z,
    dirX,
    dirZ,
    radius,
    age: 0,
    duration: 0.34,
  });

  events.push({
    type: 'LanternPulse',
    x: p.x,
    z: p.z,
    dirX,
    dirZ,
    radius,
  });
  events.push({
    type: 'RippleSpawned',
    x: p.x,
    z: p.z,
    strength: 0.92,
    kind: 'pulse',
  });

  // Ring Resonance Crystals within pulse reach!
  let anyCrystalRung = false;
  for (let i = 0; i < state.room.crystals.length; i++) {
    const c = state.room.crystals[i]!;
    if (c.locked) continue;
    const dist = Math.hypot(c.x - p.x, c.z - p.z);
    if (dist <= radius + c.radius + 0.5) {
      c.lit = true;
      c.chargeTimer = c.maxChargeDuration > 0 ? c.maxChargeDuration : 9999;
      if (c.maxChargeDuration === 0) {
        c.locked = true;
      }
      anyCrystalRung = true;
      p.fuel = Math.min(p.maxFuel, p.fuel + 10);
      const litCount = state.room.crystals.filter((item) => item.lit || item.locked).length;
      events.push({
        type: 'CrystalResonated',
        crystalId: c.id,
        litCount,
        totalCount: state.room.crystals.length,
        x: c.x,
        z: c.z,
      });
      events.push({
        type: 'RippleSpawned',
        x: c.x,
        z: c.z,
        strength: 0.95,
        kind: 'shrine',
      });
    }
  }

  // If all crystals in a timed Prism Puzzle are ringing together, lock them permanently!
  if (
    anyCrystalRung &&
    state.room.crystals.length > 0 &&
    state.room.crystals.every((c) => c.lit || c.locked)
  ) {
    for (let i = 0; i < state.room.crystals.length; i++) {
      state.room.crystals[i]!.locked = true;
      state.room.crystals[i]!.lit = true;
    }
  }

  // Hit enemies inside radial burst or focused forward cone.
  for (let i = state.enemies.length - 1; i >= 0; i--) {
    const enemy = state.enemies[i]!;
    const dx = enemy.x - p.x;
    const dz = enemy.z - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist > radius + enemy.radius) continue;

    const nx = dist > 1e-5 ? dx / dist : dirX;
    const nz = dist > 1e-5 ? dz / dist : dirZ;
    const dot = nx * dirX + nz * dirZ;
    const inCloseBurst = dist <= radius * 0.58;
    const inForwardCone = dot >= 0.25;

    if (!inCloseBurst && !inForwardCone) continue;

    enemy.hp -= PULSE_DAMAGE;
    enemy.hitFlashTimer = 0.25;
    enemy.vx = nx * 6.0;
    enemy.vz = nz * 6.0;

    if (enemy.hp <= 0) {
      state.enemies.splice(i, 1);
      state.stats.enemiesBanished += 1;
      p.fuel = Math.min(p.maxFuel, p.fuel + 8);
      events.push({
        type: 'EnemyBanished',
        enemyId: enemy.id,
        archetype: enemy.archetype,
        x: enemy.x,
        z: enemy.z,
      });
      events.push({
        type: 'RippleSpawned',
        x: enemy.x,
        z: enemy.z,
        strength: 0.85,
        kind: 'pulse',
      });
    } else {
      enemy.aiState = 'stunned';
      enemy.stateTimer = stunDuration;
      events.push({
        type: 'EnemyStunned',
        enemyId: enemy.id,
        x: enemy.x,
        z: enemy.z,
        duration: stunDuration,
      });
    }
  }
}

export function stepWorld(
  state: WorldState,
  intent: InputIntent,
  dt = FIXED_DT,
  outEvents?: GameEvent[],
): GameEvent[] {
  const events = outEvents ?? [];
  events.length = 0;

  const rng = createPRNG(state.rngState);
  state.tick += 1;
  state.elapsed += dt;

  // Ambient rain ripples run in all phases.
  state.rainRippleTimer -= dt;
  if (state.rainRippleTimer <= 0) {
    const baseInterval = Math.max(0.14, 0.42 - state.waterPressure * 0.2);
    state.rainRippleTimer = rng.range(baseInterval * 0.7, baseInterval * 1.3);
    events.push({
      type: 'RippleSpawned',
      x: rng.range(-state.room.halfWidth + 0.8, state.room.halfWidth - 0.8),
      z: rng.range(-state.room.halfDepth + 0.8, state.room.halfDepth - 0.8),
      strength: rng.range(0.18, 0.34),
      kind: 'rain',
    });
  }

  if (state.phase === 'title') {
    if (intent.tapIgnite) {
      state.phase = 'playing';
      events.push({
        type: 'LanternIgnited',
        x: state.player.x,
        z: state.player.z,
      });
      events.push({
        type: 'RippleSpawned',
        x: state.player.x,
        z: state.player.z,
        strength: 1.0,
        kind: 'shrine',
      });
    }
    state.rngState = rng.getState();
    return events;
  }

  if (state.phase === 'extinguished') {
    state.extinguishedTimer += dt;
    if (intent.tapIgnite && state.extinguishedTimer >= EXTINGUISHED_RESTART_DELAY_SEC) {
      const nextSeed = deriveSeed(state.runSeed, state.tick + 17);
      const fresh = createWorld(nextSeed, 'playing');
      Object.assign(state, fresh);
      events.push({
        type: 'LanternIgnited',
        x: state.player.x,
        z: state.player.z,
      });
      events.push({
        type: 'RippleSpawned',
        x: state.player.x,
        z: state.player.z,
        strength: 1.0,
        kind: 'shrine',
      });
      return events;
    }
    state.rngState = rng.getState();
    return events;
  }

  // --- Playing phase ---
  const p = state.player;
  state.chamberElapsed += dt;

  if (intent.touchAnchorX !== undefined && intent.touchAnchorZ !== undefined) {
    events.push({
      type: 'RippleSpawned',
      x: intent.touchAnchorX,
      z: intent.touchAnchorZ,
      strength: 0.42,
      kind: 'touch',
    });
  }

  // Rising water escalation (gentler in calm chamber 0 so players can explore comfortably).
  const riseRate = state.chamberIndex === 0 ? 0.55 : 1 + state.chamberIndex * 0.12;
  const nextPressure = Math.min(1, (state.chamberElapsed * riseRate) / WATER_RISE_DURATION_SEC);
  state.waterPressure = nextPressure;
  state.waterLevel =
    state.minWaterLevel + (state.maxWaterLevel - state.minWaterLevel) * nextPressure;

  const surgeStage = Math.floor(nextPressure * 4);
  if (surgeStage > state.waterSurgeStage) {
    state.waterSurgeStage = surgeStage;
    events.push({
      type: 'WaterSurge',
      level: state.waterLevel,
      pressure: state.waterPressure,
    });
  }

  if (p.iFrameTimer > 0) p.iFrameTimer = Math.max(0, p.iFrameTimer - dt);
  if (p.hurtFlashTimer > 0) p.hurtFlashTimer = Math.max(0, p.hurtFlashTimer - dt);
  if (p.pulseCooldown > 0) p.pulseCooldown = Math.max(0, p.pulseCooldown - dt);

  if (p.dashCooldown > 0) {
    p.dashCooldown = Math.max(0, p.dashCooldown - dt);
    if (p.dashCooldown === 0 && !p.dashReady) {
      p.dashReady = true;
      events.push({ type: 'DashRecharged', x: p.x, z: p.z });
    }
  }

  for (let i = state.activePulses.length - 1; i >= 0; i--) {
    const fx = state.activePulses[i]!;
    fx.age += dt;
    if (fx.age >= fx.duration) {
      state.activePulses.splice(i, 1);
    }
  }

  const wantsHold = intent.holdLantern && p.dashTimer <= 0 && p.fuel > 2;
  if (wantsHold !== p.holdingLantern) {
    p.holdingLantern = wantsHold;
    if (wantsHold) {
      state.discovered.heldLantern = true;
    }
    events.push({ type: 'LanternHoldChanged', active: wantsHold });
  }

  if (intent.dash && p.dashReady && p.dashTimer <= 0) {
    let ddx = intent.dashDirX;
    let ddz = intent.dashDirZ;
    const dLen = Math.hypot(ddx, ddz);
    if (dLen > 1e-4) {
      ddx /= dLen;
      ddz /= dLen;
    } else {
      ddx = p.facingX;
      ddz = p.facingZ;
    }

    p.dashDirX = ddx;
    p.dashDirZ = ddz;
    p.facingX = ddx;
    p.facingZ = ddz;
    p.dashTimer = DASH_DURATION_SEC + state.upgrades.tidal_dash * 0.02;
    p.iFrameTimer = Math.max(p.iFrameTimer, DASH_IFRAME_SEC);
    p.dashCooldown = computeDashCooldown(state.upgrades);
    p.dashReady = false;
    p.holdingLantern = false;
    state.stats.dashesUsed += 1;
    state.discovered.dashed = true;

    events.push({
      type: 'DashTriggered',
      x: p.x,
      z: p.z,
      dirX: ddx,
      dirZ: ddz,
    });
    events.push({
      type: 'RippleSpawned',
      x: p.x,
      z: p.z,
      strength: 1.0,
      kind: 'dash',
    });
  }

  if (intent.pulse && p.dashTimer <= 0) {
    triggerLanternPulse(state, intent, events);
  }

  // Movement integration.
  const waterDepth = getWaterDepthAt(state, p.x, p.z);
  const deepWaterMult =
    waterDepth > 0.24 && state.upgrades.deep_sight === 0
      ? PLAYER_DEEP_WATER_SPEED_MULT
      : 1.0;

  if (p.dashTimer > 0) {
    p.dashTimer = Math.max(0, p.dashTimer - dt);
    p.vx = p.dashDirX * DASH_SPEED;
    p.vz = p.dashDirZ * DASH_SPEED;
  } else {
    let mx = intent.moveX;
    let mz = intent.moveZ;
    const mLen = Math.hypot(mx, mz);
    if (mLen > 1) {
      mx /= mLen;
      mz /= mLen;
    }

    const holdMult = p.holdingLantern ? PLAYER_HOLD_SPEED_MULT : 1.0;
    const targetVx = mx * PLAYER_BASE_SPEED * holdMult * deepWaterMult;
    const targetVz = mz * PLAYER_BASE_SPEED * holdMult * deepWaterMult;
    const blend = Math.min(1, 14 * dt);

    p.vx += (targetVx - p.vx) * blend;
    p.vz += (targetVz - p.vz) * blend;

    if (mLen > 0.08) {
      p.facingX = mx / Math.max(mLen, 1e-4);
      p.facingZ = mz / Math.max(mLen, 1e-4);
      state.discovered.moved = true;
    }
  }

  // Whirlpool hazard pull & extra fuel drain.
  let hazardDrainBonus = 0;
  for (let i = 0; i < state.room.hazards.length; i++) {
    const h = state.room.hazards[i]!;
    const dx = h.x - p.x;
    const dz = h.z - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist < h.radius && p.dashTimer <= 0) {
      if (dist > 0.05) {
        p.vx += (dx / dist) * 2.2 * dt;
        p.vz += (dz / dist) * 2.2 * dt;
      }
      hazardDrainBonus += 4.5;
    }
  }

  const prevX = p.x;
  const prevZ = p.z;
  p.x += p.vx * dt;
  p.z += p.vz * dt;
  resolveCircleRoomAndPillars(p, p.radius, state.room);

  const movedDist = Math.hypot(p.x - prevX, p.z - prevZ);
  if (p.dashTimer <= 0 && movedDist > 0.001) {
    p.stepAccumulator += movedDist;
    if (p.stepAccumulator >= 1.15) {
      p.stepAccumulator = 0;
      const surface: FootstepSurface =
        waterDepth <= 0.04 ? 'stone' : waterDepth <= 0.22 ? 'shallow' : 'deep';
      events.push({ type: 'Footstep', x: p.x, z: p.z, surface });
      if (surface !== 'stone') {
        events.push({
          type: 'RippleSpawned',
          x: p.x,
          z: p.z,
          strength: surface === 'deep' ? 0.62 : 0.42,
          kind: 'footstep',
        });
      }
    }
  }

  // Raised Lantern flare aura stuns nearby shadow threats.
  if (p.holdingLantern) {
    const flareRadius = HOLD_FLARE_RADIUS + state.upgrades.deep_sight * 0.7;
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i]!;
      const dx = e.x - p.x;
      const dz = e.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d <= flareRadius && e.aiState !== 'stunned') {
        e.aiState = 'stunned';
        e.stateTimer = 0.85;
        e.hitFlashTimer = 0.15;
        if (d > 1e-4) {
          e.vx = (dx / d) * 3.2;
          e.vz = (dz / d) * 3.2;
        }
        events.push({
          type: 'EnemyStunned',
          enemyId: e.id,
          x: e.x,
          z: e.z,
          duration: 0.85,
        });
      }
    }
  }

  // Lantern fuel decay.
  const vigorMult = Math.pow(0.88, state.upgrades.flame_vigor);
  const waterDrain = state.waterPressure * MAX_WATER_FUEL_DRAIN_BONUS;
  const holdDrain = p.holdingLantern ? HOLD_FUEL_DRAIN_PER_SEC : 0;
  const totalDrain =
    (BASE_FUEL_DRAIN_PER_SEC + waterDrain) * vigorMult + holdDrain + hazardDrainBonus;

  p.fuel = Math.max(0, p.fuel - totalDrain * dt);
  p.lightRadius = computeLightRadius(p.fuel, p.maxFuel, p.holdingLantern, state.upgrades);

  if (p.fuel <= 0) {
    state.phase = 'extinguished';
    state.extinguishedTimer = 0;
    events.push({
      type: 'PlayerExtinguished',
      chamberIndex: state.chamberIndex,
      x: p.x,
      z: p.z,
    });
    state.rngState = rng.getState();
    return events;
  }

  // Fuel fire-bowl braziers.
  for (let i = 0; i < state.room.braziers.length; i++) {
    const b = state.room.braziers[i]!;
    if (b.claimed) continue;
    const dist = Math.hypot(p.x - b.x, p.z - b.z);
    if (dist <= b.radius + p.radius) {
      b.claimed = true;
      p.fuel = Math.min(p.maxFuel, p.fuel + b.fuelAmount);
      events.push({
        type: 'BrazierClaimed',
        brazierId: b.id,
        fuelRestored: b.fuelAmount,
        x: b.x,
        z: b.z,
      });
      events.push({
        type: 'RippleSpawned',
        x: b.x,
        z: b.z,
        strength: 0.72,
        kind: 'shrine',
      });
    }
  }

  // Timed Resonance Crystals decay unless all crystals in the chamber are locked in harmony.
  for (let i = 0; i < state.room.crystals.length; i++) {
    const c = state.room.crystals[i]!;
    if (!c.lit || c.locked || c.maxChargeDuration <= 0) continue;
    c.chargeTimer = Math.max(0, c.chargeTimer - dt);
    if (c.chargeTimer <= 0) {
      c.lit = false;
      events.push({ type: 'CrystalFaded', crystalId: c.id, x: c.x, z: c.z });
    }
  }

  // Sun Obelisks (charged briskly by Press & Hold Raise Lantern, or slowly by close proximity).
  for (let i = 0; i < state.room.obelisks.length; i++) {
    const o = state.room.obelisks[i]!;
    if (o.activated) continue;
    const dist = Math.hypot(p.x - o.x, p.z - o.z);
    const effectiveRange = p.holdingLantern ? o.radius + 1.4 : o.radius;
    if (dist <= effectiveRange) {
      const rate = p.holdingLantern ? OBELISK_HOLD_CHARGE_RATE : OBELISK_PASSIVE_CHARGE_RATE;
      o.progress = Math.min(1, o.progress + rate * dt);
      if (o.progress >= 1) {
        o.activated = true;
        p.fuel = Math.min(p.maxFuel, p.fuel + 22);
        events.push({ type: 'ObeliskCharged', obeliskId: o.id, x: o.x, z: o.z });
        events.push({
          type: 'RippleSpawned',
          x: o.x,
          z: o.z,
          strength: 1.0,
          kind: 'shrine',
        });
      }
    } else if (o.progress > 0) {
      o.progress = Math.max(0, o.progress - 0.08 * dt);
    }
  }

  // Submerged stone rune shrines.
  for (let i = 0; i < state.room.shrines.length; i++) {
    const s = state.room.shrines[i]!;
    if (s.activated) continue;

    const dist = Math.hypot(p.x - s.x, p.z - s.z);
    if (dist <= s.radius) {
      s.progress = Math.min(1, s.progress + SHRINE_CHARGE_RATE * dt);
      const nextLitRunes = Math.min(s.totalRunes, Math.floor(s.progress * s.totalRunes + 1e-6));
      if (nextLitRunes > s.litRunes) {
        s.litRunes = nextLitRunes;
        events.push({
          type: 'ShrineProgress',
          shrineId: s.id,
          litRunes: s.litRunes,
          totalRunes: s.totalRunes,
          x: s.x,
          z: s.z,
        });
        events.push({
          type: 'RippleSpawned',
          x: s.x,
          z: s.z,
          strength: 0.65,
          kind: 'shrine',
        });
      }

      if (s.progress >= 1) {
        s.activated = true;
        s.litRunes = s.totalRunes;
        state.stats.shrinesLit += 1;
        applyUpgrade(state, s.upgrade);
        events.push({
          type: 'ShrineActivated',
          shrineId: s.id,
          upgrade: s.upgrade,
          x: s.x,
          z: s.z,
        });
        events.push({
          type: 'RippleSpawned',
          x: s.x,
          z: s.z,
          strength: 1.0,
          kind: 'shrine',
        });
      }
    } else if (s.progress > 0) {
      s.progress = Math.max(0, s.progress - 0.14 * dt);
      s.litRunes = Math.min(s.totalRunes, Math.floor(s.progress * s.totalRunes + 1e-6));
    }
  }

  // Unlock sealed north archway once ALL chamber objectives (shrines, crystals, obelisks) are complete!
  if (!state.doorUnlocked) {
    const shrinesDone = state.room.shrines.every((s) => s.activated);
    const crystalsDone = state.room.crystals.every((c) => c.locked || c.lit);
    const obelisksDone = state.room.obelisks.every((o) => o.activated);
    if (shrinesDone && crystalsDone && obelisksDone) {
      state.doorUnlocked = true;
      events.push({
        type: 'DoorUnlocked',
        x: state.room.exitX,
        z: state.room.exitZ,
      });
      events.push({
        type: 'RippleSpawned',
        x: state.room.exitX,
        z: state.room.exitZ,
        strength: 1.0,
        kind: 'shrine',
      });
    }
  }

  updateEnemies(state, dt, events);

  if (state.phase === 'playing' && state.doorUnlocked) {
    const distToExit = Math.hypot(p.x - state.room.exitX, p.z - state.room.exitZ);
    if (distToExit <= state.room.exitRadius) {
      state.stats.chambersCleared += 1;
      p.fuel = Math.min(p.maxFuel, p.fuel + 26);
      state.rngState = rng.getState();
      setupChamber(state, state.chamberIndex + 1, events);
      return events;
    }
  }

  state.rngState = rng.getState();
  return events;
}
