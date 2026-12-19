import type { EnemyArchetype, GameEvent } from './Events.ts';
import type { PRNG } from './PRNG.ts';
import {
  MAX_ENEMIES_PER_CHAMBER,
  type EnemyEntity,
  type PillarObstacle,
  type RoomLayout,
  type WorldState,
} from './State.ts';

const LURKER_PROWL_SPEED = 2.15;
const LURKER_LUNGE_SPEED = 8.4;
const LURKER_ENGAGE_DIST = 5.4;
const LURKER_TELEGRAPH_SEC = 0.65;
const LURKER_LUNGE_SEC = 0.34;
const LURKER_RECOVER_SEC = 0.85;
const LURKER_DAMAGE = 22;

const WRAITH_PROWL_SPEED = 1.65;
const WRAITH_ENGAGE_DIST = 6.4;
const WRAITH_TELEGRAPH_SEC = 0.82;
const WRAITH_SURGE_RADIUS = 3.6;
const WRAITH_SURGE_SEC = 0.3;
const WRAITH_RECOVER_SEC = 1.15;
const WRAITH_DAMAGE = 18;

export function resolveCircleRoomAndPillars(
  pos: { x: number; z: number },
  radius: number,
  room: RoomLayout,
): void {
  const minX = -room.halfWidth + radius + 0.35;
  const maxX = room.halfWidth - radius - 0.35;
  const minZ = -room.halfDepth + radius + 0.35;
  const maxZ = room.halfDepth - radius - 0.35;

  if (pos.x < minX) pos.x = minX;
  else if (pos.x > maxX) pos.x = maxX;
  if (pos.z < minZ) pos.z = minZ;
  else if (pos.z > maxZ) pos.z = maxZ;

  const pillars: readonly PillarObstacle[] = room.pillars;
  for (let i = 0; i < pillars.length; i++) {
    const p = pillars[i]!;
    const dx = pos.x - p.x;
    const dz = pos.z - p.z;
    const minDist = radius + p.radius;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist) {
      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = (minDist - dist) / dist;
        pos.x += dx * push;
        pos.z += dz * push;
      } else {
        pos.x += minDist;
      }
    }
  }

  // Final hard clamp so pillar pushes can never push an entity outside walls.
  if (pos.x < minX) pos.x = minX;
  else if (pos.x > maxX) pos.x = maxX;
  if (pos.z < minZ) pos.z = minZ;
  else if (pos.z > maxZ) pos.z = maxZ;
}

export function spawnChamberEnemies(
  room: RoomLayout,
  chamberIndex: number,
  rng: PRNG,
  nextEntityId: number,
): { enemies: EnemyEntity[]; nextEntityId: number } {
  const targetCount = Math.min(MAX_ENEMIES_PER_CHAMBER, Math.max(0, room.enemyBudget));
  const enemies: EnemyEntity[] = [];
  let idCounter = nextEntityId;

  for (let i = 0; i < targetCount; i++) {
    const archetype: EnemyArchetype =
      i === 0 ? 'lurker' : i % 2 === 1 && chamberIndex >= 1 ? 'wraith' : 'lurker';

    let ex = 0;
    let ez = -room.halfDepth + 3.2;
    for (let attempt = 0; attempt < 24; attempt++) {
      const cx = rng.range(-room.halfWidth + 1.8, room.halfWidth - 1.8);
      const cz = rng.range(-room.halfDepth + 2.0, room.halfDepth - 5.2);
      const distToSpawn = Math.hypot(cx - room.spawnX, cz - room.spawnZ);
      if (distToSpawn >= 5.2) {
        ex = cx;
        ez = cz;
        break;
      }
    }

    const pos = { x: ex, z: ez };
    const radius = archetype === 'lurker' ? 0.48 : 0.52;
    resolveCircleRoomAndPillars(pos, radius, room);

    const maxHp = archetype === 'lurker' ? 2 : 3;
    enemies.push({
      id: idCounter++,
      archetype,
      x: pos.x,
      z: pos.z,
      vx: 0,
      vz: 0,
      radius,
      hp: maxHp,
      maxHp,
      aiState: 'prowl',
      stateTimer: rng.range(0.4, 1.2),
      telegraphDirX: 0,
      telegraphDirZ: 1,
      rippleCooldown: rng.range(0.2, 0.9),
      hitFlashTimer: 0,
      orbitSign: rng.chance(0.5) ? 1 : -1,
    });
  }

  return { enemies, nextEntityId: idCounter };
}

export function applyPlayerDamage(
  state: WorldState,
  amount: number,
  knockX: number,
  knockZ: number,
  events: GameEvent[],
): boolean {
  const p = state.player;
  if (p.iFrameTimer > 0 || state.phase !== 'playing') {
    return false;
  }

  p.fuel = Math.max(0, p.fuel - amount);
  p.iFrameTimer = 0.55;
  p.hurtFlashTimer = 0.32;
  p.vx += knockX * 5.2;
  p.vz += knockZ * 5.2;

  events.push({
    type: 'PlayerDamaged',
    amount,
    remainingFuel: p.fuel,
    x: p.x,
    z: p.z,
  });
  events.push({
    type: 'RippleSpawned',
    x: p.x,
    z: p.z,
    strength: 0.9,
    kind: 'enemy_lunge',
  });

  if (p.fuel <= 0) {
    state.phase = 'extinguished';
    state.extinguishedTimer = 0;
    events.push({
      type: 'PlayerExtinguished',
      chamberIndex: state.chamberIndex,
      x: p.x,
      z: p.z,
    });
  }

  return true;
}

export function updateEnemies(
  state: WorldState,
  dt: number,
  events: GameEvent[],
): void {
  const player = state.player;
  const room = state.room;
  const enemies = state.enemies;

  for (let i = 0; i < enemies.length; i++) {
    const enemy = enemies[i]!;
    if (enemy.hitFlashTimer > 0) {
      enemy.hitFlashTimer = Math.max(0, enemy.hitFlashTimer - dt);
    }

    const toPlayerX = player.x - enemy.x;
    const toPlayerZ = player.z - enemy.z;
    const dist = Math.hypot(toPlayerX, toPlayerZ);
    const dirX = dist > 1e-5 ? toPlayerX / dist : 0;
    const dirZ = dist > 1e-5 ? toPlayerZ / dist : 1;

    enemy.stateTimer = Math.max(0, enemy.stateTimer - dt);
    enemy.rippleCooldown -= dt;

    if (enemy.aiState === 'stunned') {
      enemy.vx *= Math.max(0, 1 - 6.5 * dt);
      enemy.vz *= Math.max(0, 1 - 6.5 * dt);
      if (enemy.stateTimer <= 0) {
        enemy.aiState = 'recover';
        enemy.stateTimer = 0.45;
      }
    } else if (enemy.aiState === 'prowl') {
      const engageDist =
        enemy.archetype === 'lurker' ? LURKER_ENGAGE_DIST : WRAITH_ENGAGE_DIST;
      const prowlSpeed =
        enemy.archetype === 'lurker' ? LURKER_PROWL_SPEED : WRAITH_PROWL_SPEED;
      const pressureBoost = 1 + state.waterPressure * 0.25;

      // Stalk by blending approach with subtle flanking orbit.
      const tangentX = -dirZ * enemy.orbitSign;
      const tangentZ = dirX * enemy.orbitSign;
      const orbitWeight = dist < engageDist * 0.85 ? 0.55 : 0.25;
      const desiredX = dirX * (1 - orbitWeight) + tangentX * orbitWeight;
      const desiredZ = dirZ * (1 - orbitWeight) + tangentZ * orbitWeight;
      const norm = Math.hypot(desiredX, desiredZ) || 1;

      enemy.vx = (desiredX / norm) * prowlSpeed * pressureBoost;
      enemy.vz = (desiredZ / norm) * prowlSpeed * pressureBoost;

      if (enemy.rippleCooldown <= 0) {
        enemy.rippleCooldown = enemy.archetype === 'lurker' ? 0.95 : 1.2;
        events.push({
          type: 'RippleSpawned',
          x: enemy.x,
          z: enemy.z,
          strength: 0.38,
          kind: 'enemy_telegraph',
        });
      }

      if (dist <= engageDist && enemy.stateTimer <= 0) {
        enemy.aiState = 'telegraph';
        enemy.stateTimer =
          enemy.archetype === 'lurker' ? LURKER_TELEGRAPH_SEC : WRAITH_TELEGRAPH_SEC;
        enemy.telegraphDirX = dirX;
        enemy.telegraphDirZ = dirZ;
        enemy.vx = 0;
        enemy.vz = 0;

        events.push({
          type: 'EnemyTelegraph',
          enemyId: enemy.id,
          archetype: enemy.archetype,
          x: enemy.x,
          z: enemy.z,
          targetX: player.x,
          targetZ: player.z,
        });
        events.push({
          type: 'RippleSpawned',
          x: enemy.x,
          z: enemy.z,
          strength: 0.88,
          kind: 'enemy_telegraph',
        });
      }
    } else if (enemy.aiState === 'telegraph') {
      enemy.vx *= Math.max(0, 1 - 10 * dt);
      enemy.vz *= Math.max(0, 1 - 10 * dt);

      if (enemy.rippleCooldown <= 0) {
        enemy.rippleCooldown = 0.28;
        events.push({
          type: 'RippleSpawned',
          x: enemy.x,
          z: enemy.z,
          strength: 0.72,
          kind: 'enemy_telegraph',
        });
      }

      if (enemy.stateTimer <= 0) {
        enemy.aiState = 'lunge';
        if (enemy.archetype === 'lurker') {
          enemy.stateTimer = LURKER_LUNGE_SEC;
          enemy.vx = enemy.telegraphDirX * LURKER_LUNGE_SPEED;
          enemy.vz = enemy.telegraphDirZ * LURKER_LUNGE_SPEED;
        } else {
          enemy.stateTimer = WRAITH_SURGE_SEC;
          enemy.vx = enemy.telegraphDirX * 2.4;
          enemy.vz = enemy.telegraphDirZ * 2.4;
          // Wraith emits an expanding abyssal water surge wave.
          if (dist <= WRAITH_SURGE_RADIUS + player.radius) {
            applyPlayerDamage(state, WRAITH_DAMAGE, dirX, dirZ, events);
          }
        }

        events.push({
          type: 'EnemyLunge',
          enemyId: enemy.id,
          archetype: enemy.archetype,
          x: enemy.x,
          z: enemy.z,
        });
        events.push({
          type: 'RippleSpawned',
          x: enemy.x,
          z: enemy.z,
          strength: 1.0,
          kind: 'enemy_lunge',
        });
      }
    } else if (enemy.aiState === 'lunge') {
      if (enemy.archetype === 'lurker') {
        const hitDist = enemy.radius + player.radius + 0.14;
        if (dist <= hitDist) {
          applyPlayerDamage(
            state,
            LURKER_DAMAGE,
            enemy.telegraphDirX,
            enemy.telegraphDirZ,
            events,
          );
          enemy.aiState = 'recover';
          enemy.stateTimer = LURKER_RECOVER_SEC;
          enemy.vx *= 0.25;
          enemy.vz *= 0.25;
        }
      }

      if (enemy.stateTimer <= 0 && enemy.aiState === 'lunge') {
        enemy.aiState = 'recover';
        enemy.stateTimer =
          enemy.archetype === 'lurker' ? LURKER_RECOVER_SEC : WRAITH_RECOVER_SEC;
      }
    } else {
      // Recover state
      enemy.vx *= Math.max(0, 1 - 7.5 * dt);
      enemy.vz *= Math.max(0, 1 - 7.5 * dt);
      if (enemy.stateTimer <= 0) {
        enemy.aiState = 'prowl';
        enemy.stateTimer = 0.55;
      }
    }

    enemy.x += enemy.vx * dt;
    enemy.z += enemy.vz * dt;
    resolveCircleRoomAndPillars(enemy, enemy.radius, room);
  }

  // Gentle enemy-enemy separation so enemies never stack on the same point.
  for (let i = 0; i < enemies.length; i++) {
    for (let j = i + 1; j < enemies.length; j++) {
      const a = enemies[i]!;
      const b = enemies[j]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const minDist = a.radius + b.radius + 0.25;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist && distSq > 1e-8) {
        const d = Math.sqrt(distSq);
        const halfPush = (minDist - d) * 0.5;
        const nx = dx / d;
        const nz = dz / d;
        a.x -= nx * halfPush;
        a.z -= nz * halfPush;
        b.x += nx * halfPush;
        b.z += nz * halfPush;
        resolveCircleRoomAndPillars(a, a.radius, room);
        resolveCircleRoomAndPillars(b, b.radius, room);
      }
    }
  }
}
