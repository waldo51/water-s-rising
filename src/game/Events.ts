export type RippleKind =
  | 'footstep'
  | 'dash'
  | 'enemy_telegraph'
  | 'enemy_lunge'
  | 'pulse'
  | 'shrine'
  | 'rain'
  | 'touch';

export type FootstepSurface = 'stone' | 'shallow' | 'deep';

export type EnemyArchetype = 'lurker' | 'wraith';

export type UpgradeId = 'flame_vigor' | 'tidal_dash' | 'solar_pulse' | 'deep_sight';

export type RoomArchetype =
  | 'courtyard_sanctuary'
  | 'tide_crossing'
  | 'prism_puzzle'
  | 'cursed_arena'
  | 'sun_dial_puzzle';

export type GameEvent =
  | { type: 'LanternIgnited'; x: number; z: number }
  | { type: 'RippleSpawned'; x: number; z: number; strength: number; kind: RippleKind }
  | { type: 'Footstep'; x: number; z: number; surface: FootstepSurface }
  | { type: 'DashTriggered'; x: number; z: number; dirX: number; dirZ: number }
  | { type: 'DashRecharged'; x: number; z: number }
  | { type: 'LanternPulse'; x: number; z: number; dirX: number; dirZ: number; radius: number }
  | { type: 'LanternHoldChanged'; active: boolean }
  | {
      type: 'EnemyTelegraph';
      enemyId: number;
      archetype: EnemyArchetype;
      x: number;
      z: number;
      targetX: number;
      targetZ: number;
    }
  | { type: 'EnemyLunge'; enemyId: number; archetype: EnemyArchetype; x: number; z: number }
  | { type: 'EnemyStunned'; enemyId: number; x: number; z: number; duration: number }
  | { type: 'EnemyBanished'; enemyId: number; archetype: EnemyArchetype; x: number; z: number }
  | { type: 'PlayerDamaged'; amount: number; remainingFuel: number; x: number; z: number }
  | {
      type: 'ShrineProgress';
      shrineId: number;
      litRunes: number;
      totalRunes: number;
      x: number;
      z: number;
    }
  | { type: 'ShrineActivated'; shrineId: number; upgrade: UpgradeId; x: number; z: number }
  | { type: 'CrystalResonated'; crystalId: number; litCount: number; totalCount: number; x: number; z: number }
  | { type: 'CrystalFaded'; crystalId: number; x: number; z: number }
  | { type: 'ObeliskCharged'; obeliskId: number; x: number; z: number }
  | { type: 'BrazierClaimed'; brazierId: number; fuelRestored: number; x: number; z: number }
  | { type: 'DoorUnlocked'; x: number; z: number }
  | { type: 'ChamberEntered'; chamberIndex: number; seed: number; archetype: RoomArchetype }
  | { type: 'WaterSurge'; level: number; pressure: number }
  | { type: 'PlayerExtinguished'; chamberIndex: number; x: number; z: number };
