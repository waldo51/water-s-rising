import type { EnemyArchetype, RoomArchetype, UpgradeId } from './Events.ts';

export const FIXED_DT = 1 / 60;
export const STATE_VERSION = 2;

export const PLAYER_RADIUS = 0.42;
export const PLAYER_BASE_SPEED = 4.6;
export const PLAYER_HOLD_SPEED_MULT = 0.62;
export const PLAYER_DEEP_WATER_SPEED_MULT = 0.78;

export const DASH_SPEED = 14.5;
export const DASH_DURATION_SEC = 0.18;
export const DASH_IFRAME_SEC = 0.25;
export const DASH_COOLDOWN_SEC = 1.25;

export const PULSE_COOLDOWN_SEC = 0.55;
export const PULSE_BASE_RADIUS = 4.2;
export const PULSE_FUEL_COST = 3.5;
export const PULSE_STUN_SEC = 1.45;
export const PULSE_DAMAGE = 1;

export const HOLD_FLARE_RADIUS = 4.8;
export const HOLD_FUEL_DRAIN_PER_SEC = 5.2;
export const BASE_FUEL_DRAIN_PER_SEC = 0.95;
export const MAX_WATER_FUEL_DRAIN_BONUS = 2.6;

export const BASE_LIGHT_RADIUS = 6.2;
export const MAX_ENEMIES_PER_CHAMBER = 12;

export type GamePhase = 'title' | 'playing' | 'extinguished';

export type EnemyAIState = 'prowl' | 'telegraph' | 'lunge' | 'recover' | 'stunned';

export interface InputIntent {
  moveX: number;
  moveZ: number;
  dash: boolean;
  dashDirX: number;
  dashDirZ: number;
  pulse: boolean;
  pulseDirX: number;
  pulseDirZ: number;
  holdLantern: boolean;
  tapIgnite: boolean;
  touchAnchorX?: number;
  touchAnchorZ?: number;
}

export function createEmptyIntent(): InputIntent {
  return {
    moveX: 0,
    moveZ: 0,
    dash: false,
    dashDirX: 0,
    dashDirZ: -1,
    pulse: false,
    pulseDirX: 0,
    pulseDirZ: -1,
    holdLantern: false,
    tapIgnite: false,
  };
}

export interface PlayerState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  facingX: number;
  facingZ: number;
  radius: number;
  fuel: number;
  maxFuel: number;
  dashTimer: number;
  dashCooldown: number;
  dashReady: boolean;
  iFrameTimer: number;
  dashDirX: number;
  dashDirZ: number;
  holdingLantern: boolean;
  pulseCooldown: number;
  stepAccumulator: number;
  hurtFlashTimer: number;
  lightRadius: number;
}

export interface EnemyEntity {
  id: number;
  archetype: EnemyArchetype;
  x: number;
  z: number;
  vx: number;
  vz: number;
  radius: number;
  hp: number;
  maxHp: number;
  aiState: EnemyAIState;
  stateTimer: number;
  telegraphDirX: number;
  telegraphDirZ: number;
  rippleCooldown: number;
  hitFlashTimer: number;
  orbitSign: number;
}

export interface PillarObstacle {
  x: number;
  z: number;
  radius: number;
  height: number;
}

export interface StoneStepPlatform {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  elevation: number;
}

export interface HazardZone {
  id: number;
  x: number;
  z: number;
  radius: number;
  kind: 'whirlpool' | 'abyss';
}

export interface ShrineEntity {
  id: number;
  x: number;
  z: number;
  radius: number;
  progress: number;
  activated: boolean;
  litRunes: number;
  totalRunes: number;
  upgrade: UpgradeId;
}

export interface BrazierEntity {
  id: number;
  x: number;
  z: number;
  radius: number;
  claimed: boolean;
  fuelAmount: number;
}

export interface ActivePulseEffect {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  radius: number;
  age: number;
  duration: number;
}

export interface ResonanceCrystalEntity {
  id: number;
  x: number;
  z: number;
  radius: number;
  /** Remaining resonance seconds when timed (0 when unlit, Infinity-like high value when locked). */
  chargeTimer: number;
  maxChargeDuration: number;
  lit: boolean;
  locked: boolean;
}

export interface SunObeliskEntity {
  id: number;
  x: number;
  z: number;
  radius: number;
  progress: number;
  activated: boolean;
}

export interface AbilityDiscoveryState {
  moved: boolean;
  dashed: boolean;
  pulsed: boolean;
  heldLantern: boolean;
}

export interface RoomLayout {
  chamberIndex: number;
  seed: number;
  archetype: RoomArchetype;
  enemyBudget: number;
  width: number;
  depth: number;
  halfWidth: number;
  halfDepth: number;
  spawnX: number;
  spawnZ: number;
  exitX: number;
  exitZ: number;
  exitRadius: number;
  pillars: PillarObstacle[];
  steps: StoneStepPlatform[];
  hazards: HazardZone[];
  shrines: ShrineEntity[];
  crystals: ResonanceCrystalEntity[];
  obelisks: SunObeliskEntity[];
  braziers: BrazierEntity[];
}

export interface UpgradeCounts {
  flame_vigor: number;
  tidal_dash: number;
  solar_pulse: number;
  deep_sight: number;
}

export interface RunStats {
  chambersCleared: number;
  shrinesLit: number;
  enemiesBanished: number;
  dashesUsed: number;
  pulsesCast: number;
}

export interface WorldState {
  version: number;
  phase: GamePhase;
  runSeed: number;
  rngState: number;
  tick: number;
  elapsed: number;
  chamberIndex: number;
  chamberElapsed: number;
  extinguishedTimer: number;
  waterLevel: number;
  minWaterLevel: number;
  maxWaterLevel: number;
  waterPressure: number;
  waterSurgeStage: number;
  rainRippleTimer: number;
  doorUnlocked: boolean;
  upgrades: UpgradeCounts;
  discovered: AbilityDiscoveryState;
  player: PlayerState;
  room: RoomLayout;
  enemies: EnemyEntity[];
  activePulses: ActivePulseEffect[];
  nextEntityId: number;
  stats: RunStats;
}

export function getFloorElevationAt(room: RoomLayout, x: number, z: number): number {
  let elevation = 0;
  for (let i = 0; i < room.steps.length; i++) {
    const step = room.steps[i]!;
    if (x >= step.minX && x <= step.maxX && z >= step.minZ && z <= step.maxZ) {
      if (step.elevation > elevation) {
        elevation = step.elevation;
      }
    }
  }
  return elevation;
}

export function getWaterDepthAt(state: WorldState, x: number, z: number): number {
  const floor = getFloorElevationAt(state.room, x, z);
  return Math.max(0, state.waterLevel - floor);
}

/**
 * Deterministic 32-bit FNV-1a state hash used for replay equivalence tests.
 */
export function hashWorldState(state: WorldState): number {
  let hash = 0x811c9dc5;
  const mixInt = (n: number): void => {
    hash ^= n | 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  };
  const mixFloat = (f: number): void => {
    mixInt(Math.round(f * 1000));
  };

  mixInt(state.version);
  mixInt(state.phase === 'title' ? 1 : state.phase === 'playing' ? 2 : 3);
  mixInt(state.runSeed);
  mixInt(state.rngState);
  mixInt(state.tick);
  mixInt(state.chamberIndex);
  mixInt(state.doorUnlocked ? 1 : 0);
  mixFloat(state.waterLevel);
  mixFloat(state.waterPressure);

  const p = state.player;
  mixFloat(p.x);
  mixFloat(p.z);
  mixFloat(p.vx);
  mixFloat(p.vz);
  mixFloat(p.fuel);
  mixFloat(p.dashTimer);
  mixFloat(p.dashCooldown);
  mixFloat(p.iFrameTimer);
  mixInt(p.holdingLantern ? 1 : 0);

  mixInt(state.upgrades.flame_vigor);
  mixInt(state.upgrades.tidal_dash);
  mixInt(state.upgrades.solar_pulse);
  mixInt(state.upgrades.deep_sight);

  mixInt(state.enemies.length);
  for (let i = 0; i < state.enemies.length; i++) {
    const e = state.enemies[i]!;
    mixInt(e.id);
    mixFloat(e.x);
    mixFloat(e.z);
    mixInt(e.hp);
    mixFloat(e.stateTimer);
  }

  for (let i = 0; i < state.room.shrines.length; i++) {
    const s = state.room.shrines[i]!;
    mixInt(s.id);
    mixFloat(s.progress);
    mixInt(s.activated ? 1 : 0);
  }

  for (let i = 0; i < state.room.crystals.length; i++) {
    const c = state.room.crystals[i]!;
    mixInt(c.id);
    mixFloat(c.chargeTimer);
    mixInt(c.lit ? 1 : 0);
    mixInt(c.locked ? 1 : 0);
  }

  for (let i = 0; i < state.room.obelisks.length; i++) {
    const o = state.room.obelisks[i]!;
    mixInt(o.id);
    mixFloat(o.progress);
    mixInt(o.activated ? 1 : 0);
  }

  return hash >>> 0;
}
