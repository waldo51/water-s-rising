import type { UpgradeId } from './Events.ts';
import { createPRNG, deriveSeed } from './PRNG.ts';
import {
  PLAYER_RADIUS,
  type BrazierEntity,
  type HazardZone,
  type PillarObstacle,
  type RoomLayout,
  type ShrineEntity,
  type StoneStepPlatform,
} from './State.ts';

const UPGRADE_POOL: readonly UpgradeId[] = [
  'flame_vigor',
  'tidal_dash',
  'solar_pulse',
  'deep_sight',
];

const NAV_CELL_SIZE = 0.75;

function circleIntersectsAnyPillar(
  x: number,
  z: number,
  radius: number,
  pillars: readonly PillarObstacle[],
  padding = 0.35,
): boolean {
  for (let i = 0; i < pillars.length; i++) {
    const p = pillars[i]!;
    const dx = x - p.x;
    const dz = z - p.z;
    const minDist = radius + p.radius + padding;
    if (dx * dx + dz * dz < minDist * minDist) {
      return true;
    }
  }
  return false;
}

function pointClearOfTargets(
  x: number,
  z: number,
  minDist: number,
  points: readonly { x: number; z: number }[],
): boolean {
  const minDistSq = minDist * minDist;
  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    const dx = x - pt.x;
    const dz = z - pt.z;
    if (dx * dx + dz * dz < minDistSq) {
      return false;
    }
  }
  return true;
}

/**
 * Grid-based BFS connectivity verifier guaranteeing that spawn can reach every
 * shrine, every brazier, and the north archway exit without intersecting pillars
 * or chamber walls.
 */
export function verifyRoomConnectivity(room: RoomLayout): boolean {
  const cols = Math.max(4, Math.floor((room.width - 1.0) / NAV_CELL_SIZE));
  const rows = Math.max(4, Math.floor((room.depth - 1.0) / NAV_CELL_SIZE));
  const originX = -room.halfWidth + 0.5;
  const originZ = -room.halfDepth + 0.5;

  const toCol = (x: number): number =>
    Math.max(0, Math.min(cols - 1, Math.floor((x - originX) / NAV_CELL_SIZE)));
  const toRow = (z: number): number =>
    Math.max(0, Math.min(rows - 1, Math.floor((z - originZ) / NAV_CELL_SIZE)));
  const cellCenterX = (c: number): number => originX + (c + 0.5) * NAV_CELL_SIZE;
  const cellCenterZ = (r: number): number => originZ + (r + 0.5) * NAV_CELL_SIZE;

  const blocked = new Uint8Array(cols * rows);
  const clearance = PLAYER_RADIUS + 0.12;

  for (let r = 0; r < rows; r++) {
    const cz = cellCenterZ(r);
    for (let c = 0; c < cols; c++) {
      const cx = cellCenterX(c);
      if (circleIntersectsAnyPillar(cx, cz, clearance, room.pillars, 0)) {
        blocked[r * cols + c] = 1;
      }
    }
  }

  const visited = new Uint8Array(cols * rows);
  const queue = new Int32Array(cols * rows);
  let head = 0;
  let tail = 0;

  const startCol = toCol(room.spawnX);
  const startRow = toRow(room.spawnZ);
  const startIdx = startRow * cols + startCol;
  if (blocked[startIdx] === 1) {
    return false;
  }

  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;

  while (head < tail) {
    const idx = queue[head++]!;
    const r = Math.floor(idx / cols);
    const c = idx - r * cols;

    for (let d = 0; d < dirs.length; d++) {
      const nc = c + dirs[d]![0];
      const nr = r + dirs[d]![1];
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      if (visited[nIdx] === 1 || blocked[nIdx] === 1) continue;
      visited[nIdx] = 1;
      queue[tail++] = nIdx;
    }
  }

  const isReachable = (x: number, z: number): boolean => {
    const tc = toCol(x);
    const tr = toRow(z);
    if (visited[tr * cols + tc] === 1) return true;
    // Also accept immediately adjacent walkable cells for perimeter points (e.g. exit door).
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const nr = tr + dr;
        const nc = tc + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && visited[nr * cols + nc] === 1) {
          return true;
        }
      }
    }
    return false;
  };

  if (!isReachable(room.exitX, room.exitZ)) {
    return false;
  }
  for (let i = 0; i < room.shrines.length; i++) {
    const s = room.shrines[i]!;
    if (!isReachable(s.x, s.z)) return false;
  }
  for (let i = 0; i < room.braziers.length; i++) {
    const b = room.braziers[i]!;
    if (!isReachable(b.x, b.z)) return false;
  }
  return true;
}

/**
 * Generates a deterministic flooded stone courtyard for a given run seed and chamber index.
 * Guarantees 100% path connectivity from spawn to all shrines, braziers, and the sealed archway.
 */
export function generateRoom(runSeed: number, chamberIndex: number): RoomLayout {
  const roomSeed = deriveSeed(runSeed, chamberIndex * 97 + 13);
  const rng = createPRNG(roomSeed);

  // Start with a 15m x 15m courtyard (Milestone 1 spec), expanding gradually up to 19m x 19m.
  const sizeBump = Math.min(4, Math.floor(chamberIndex / 2) * 1.0);
  const width = 15 + sizeBump;
  const depth = 15 + sizeBump;
  const halfWidth = width / 2;
  const halfDepth = depth / 2;

  const spawnX = 0;
  const spawnZ = halfDepth - 2.2;
  const exitX = 0;
  const exitZ = -halfDepth + 1.15;
  const exitRadius = 1.45;

  // Stepped stone platforms: southern entry terrace, northern altar terrace, and central causeway islands.
  const steps: StoneStepPlatform[] = [
    {
      minX: -2.6,
      maxX: 2.6,
      minZ: halfDepth - 3.6,
      maxZ: halfDepth - 0.6,
      elevation: 0.34,
    },
    {
      minX: -2.8,
      maxX: 2.8,
      minZ: -halfDepth + 0.5,
      maxZ: -halfDepth + 3.0,
      elevation: 0.36,
    },
    {
      minX: -1.6,
      maxX: 1.6,
      minZ: -1.6,
      maxZ: 1.6,
      elevation: 0.24,
    },
  ];

  // Add side stone walkways that gradually submerge as water rises.
  const sideY = rng.range(-1.8, 1.8);
  steps.push(
    {
      minX: -halfWidth + 1.0,
      maxX: -halfWidth + 3.4,
      minZ: sideY - 2.4,
      maxZ: sideY + 2.4,
      elevation: 0.26,
    },
    {
      minX: halfWidth - 3.4,
      maxX: halfWidth - 1.0,
      minZ: -sideY - 2.4,
      maxZ: -sideY + 2.4,
      elevation: 0.26,
    },
  );

  // Place 1 shrine in chamber 0 (focused vertical slice) and 2 shrines in deeper chambers.
  const shrineCount = chamberIndex === 0 ? 1 : 2;
  const shrines: ShrineEntity[] = [];
  const reserved: { x: number; z: number }[] = [
    { x: spawnX, z: spawnZ },
    { x: exitX, z: exitZ },
  ];

  const availableUpgrades: UpgradeId[] = [...UPGRADE_POOL];
  for (let i = 0; i < shrineCount; i++) {
    let sx = 0;
    let sz = 0;
    if (shrineCount === 1) {
      sx = rng.range(-2.2, 2.2);
      sz = rng.range(-1.2, 0.8);
    } else {
      const side = i === 0 ? -1 : 1;
      sx = side * rng.range(2.6, halfWidth - 2.5);
      sz = rng.range(-halfDepth + 3.6, halfDepth - 4.0);
    }
    const upgIdx = rng.int(0, availableUpgrades.length - 1);
    const upgrade = availableUpgrades.splice(upgIdx, 1)[0] ?? 'flame_vigor';

    shrines.push({
      id: i + 1,
      x: sx,
      z: sz,
      radius: 1.55,
      progress: 0,
      activated: false,
      litRunes: 0,
      totalRunes: 4,
      upgrade,
    });
    reserved.push({ x: sx, z: sz });

    // Raised stone dais under each shrine.
    steps.push({
      minX: sx - 1.65,
      maxX: sx + 1.65,
      minZ: sz - 1.65,
      maxZ: sz + 1.65,
      elevation: 0.28,
    });
  }

  // Place 2 fuel braziers off the main axis to reward risky exploration.
  const braziers: BrazierEntity[] = [];
  const brazierCount = 2;
  for (let i = 0; i < brazierCount; i++) {
    let bx = (i === 0 ? -1 : 1) * (halfWidth - 2.4);
    let bz = rng.range(-halfDepth + 3.2, halfDepth - 3.6);
    for (let attempt = 0; attempt < 18; attempt++) {
      const candX = rng.range(-halfWidth + 2.0, halfWidth - 2.0);
      const candZ = rng.range(-halfDepth + 3.0, halfDepth - 3.2);
      if (pointClearOfTargets(candX, candZ, 2.8, reserved)) {
        bx = candX;
        bz = candZ;
        break;
      }
    }
    braziers.push({
      id: 100 + i,
      x: bx,
      z: bz,
      radius: 0.85,
      claimed: false,
      fuelAmount: 24,
    });
    reserved.push({ x: bx, z: bz });
  }

  // Place weathered stone pillars in a ruined colonnade + random broken columns.
  const pillars: PillarObstacle[] = [];
  const colonnadeX = halfWidth - 3.1;
  const colonnadeRows = [-halfDepth + 4.0, 0, halfDepth - 4.2];
  for (let r = 0; r < colonnadeRows.length; r++) {
    for (const sign of [-1, 1] as const) {
      if (rng.chance(0.22)) continue; // Ruined missing column for asymmetry.
      const px = sign * colonnadeX + rng.range(-0.35, 0.35);
      const pz = colonnadeRows[r]! + rng.range(-0.4, 0.4);
      const radius = rng.range(0.55, 0.72);
      if (
        pointClearOfTargets(px, pz, 2.35, reserved) &&
        !circleIntersectsAnyPillar(px, pz, radius, pillars, 0.9)
      ) {
        pillars.push({
          x: px,
          z: pz,
          radius,
          height: rng.range(2.8, 5.2),
        });
      }
    }
  }

  // Extra scattered ruined interior pillars in deeper chambers.
  const extraCount = Math.min(4, 1 + chamberIndex);
  for (let i = 0; i < extraCount; i++) {
    for (let attempt = 0; attempt < 16; attempt++) {
      const px = rng.range(-halfWidth + 2.4, halfWidth - 2.4);
      const pz = rng.range(-halfDepth + 3.4, halfDepth - 3.8);
      const radius = rng.range(0.52, 0.68);
      if (
        pointClearOfTargets(px, pz, 2.5, reserved) &&
        !circleIntersectsAnyPillar(px, pz, radius, pillars, 1.15)
      ) {
        pillars.push({
          x: px,
          z: pz,
          radius,
          height: rng.range(2.2, 4.4),
        });
        break;
      }
    }
  }

  // Submerged whirlpool hazards (revealed clearly by raised lantern & water eddies).
  const hazards: HazardZone[] = [];
  const hazardCount = Math.min(4, 1 + Math.floor((chamberIndex + 1) / 2));
  for (let i = 0; i < hazardCount; i++) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const hx = rng.range(-halfWidth + 2.4, halfWidth - 2.4);
      const hz = rng.range(-halfDepth + 3.6, halfDepth - 4.0);
      const radius = rng.range(1.1, 1.45);
      if (
        pointClearOfTargets(hx, hz, 2.9, reserved) &&
        !circleIntersectsAnyPillar(hx, hz, radius, pillars, 0.65)
      ) {
        hazards.push({
          id: 200 + i,
          x: hx,
          z: hz,
          radius,
          kind: 'whirlpool',
        });
        reserved.push({ x: hx, z: hz });
        break;
      }
    }
  }

  const layout: RoomLayout = {
    chamberIndex,
    seed: roomSeed,
    width,
    depth,
    halfWidth,
    halfDepth,
    spawnX,
    spawnZ,
    exitX,
    exitZ,
    exitRadius,
    pillars,
    steps,
    hazards,
    shrines,
    braziers,
  };

  // Enforce guaranteed connectivity: prune obstructing pillars until BFS succeeds.
  while (!verifyRoomConnectivity(layout) && layout.pillars.length > 0) {
    layout.pillars.pop();
  }

  return layout;
}
