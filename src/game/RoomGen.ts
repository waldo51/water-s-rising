import type { RoomArchetype, UpgradeId } from './Events.ts';
import { createPRNG, deriveSeed } from './PRNG.ts';
import {
  PLAYER_RADIUS,
  type BrazierEntity,
  type HazardZone,
  type PillarObstacle,
  type ResonanceCrystalEntity,
  type RoomLayout,
  type ShrineEntity,
  type StoneStepPlatform,
  type SunObeliskEntity,
} from './State.ts';

const UPGRADE_POOL: readonly UpgradeId[] = [
  'flame_vigor',
  'tidal_dash',
  'solar_pulse',
  'deep_sight',
];

const ARCHETYPE_ROTATION: readonly RoomArchetype[] = [
  'courtyard_sanctuary',
  'tide_crossing',
  'prism_puzzle',
  'cursed_arena',
  'sun_dial_puzzle',
];

const NAV_CELL_SIZE = 0.75;

function pickArchetype(chamberIndex: number, runSeed: number): RoomArchetype {
  // Hand-paced opening sequence introduces calm discovery, light skirmish,
  // pure pulse/dash puzzle, arena combat, and raise-lantern obelisk puzzle.
  if (chamberIndex < ARCHETYPE_ROTATION.length) {
    return ARCHETYPE_ROTATION[chamberIndex]!;
  }
  const rng = createPRNG(deriveSeed(runSeed, chamberIndex * 53 + 7));
  const prev = pickArchetype(chamberIndex - 1, runSeed);
  const candidates = ARCHETYPE_ROTATION.filter((a) => a !== prev);
  return rng.pick(candidates);
}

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
 * shrine, resonance crystal, sun obelisk, brazier, and the north archway exit.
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

  if (!isReachable(room.exitX, room.exitZ)) return false;
  for (let i = 0; i < room.shrines.length; i++) {
    if (!isReachable(room.shrines[i]!.x, room.shrines[i]!.z)) return false;
  }
  for (let i = 0; i < room.crystals.length; i++) {
    if (!isReachable(room.crystals[i]!.x, room.crystals[i]!.z)) return false;
  }
  for (let i = 0; i < room.obelisks.length; i++) {
    if (!isReachable(room.obelisks[i]!.x, room.obelisks[i]!.z)) return false;
  }
  for (let i = 0; i < room.braziers.length; i++) {
    if (!isReachable(room.braziers[i]!.x, room.braziers[i]!.z)) return false;
  }
  return true;
}

/**
 * Generates a deterministic flooded temple chamber with distinct architectural layouts,
 * puzzle mechanics (Shrines, Timed Resonance Crystals, Sun Obelisks), and paced enemy budgets.
 */
export function generateRoom(runSeed: number, chamberIndex: number): RoomLayout {
  const roomSeed = deriveSeed(runSeed, chamberIndex * 97 + 13);
  const rng = createPRNG(roomSeed);
  const archetype = pickArchetype(chamberIndex, runSeed);

  const sizeBump = Math.min(4, Math.floor(chamberIndex / 2) * 1.0);
  const width = archetype === 'cursed_arena' ? 17 + Math.min(2, sizeBump) : 15 + sizeBump;
  const depth = archetype === 'tide_crossing' ? 17 + Math.min(2, sizeBump) : 15 + sizeBump;
  const halfWidth = width / 2;
  const halfDepth = depth / 2;

  const spawnX = 0;
  const spawnZ = halfDepth - 2.2;
  const exitX = 0;
  const exitZ = -halfDepth + 1.15;
  const exitRadius = 1.45;

  const steps: StoneStepPlatform[] = [
    // Southern arrival stone terrace
    {
      minX: -2.6,
      maxX: 2.6,
      minZ: halfDepth - 3.5,
      maxZ: halfDepth - 0.6,
      elevation: 0.34,
    },
    // Northern archway stone terrace
    {
      minX: -2.8,
      maxX: 2.8,
      minZ: -halfDepth + 0.5,
      maxZ: -halfDepth + 2.9,
      elevation: 0.36,
    },
  ];

  const pillars: PillarObstacle[] = [];
  const hazards: HazardZone[] = [];
  const shrines: ShrineEntity[] = [];
  const crystals: ResonanceCrystalEntity[] = [];
  const obelisks: SunObeliskEntity[] = [];
  const braziers: BrazierEntity[] = [];

  const reserved: { x: number; z: number }[] = [
    { x: spawnX, z: spawnZ },
    { x: exitX, z: exitZ },
  ];

  const availableUpgrades: UpgradeId[] = [...UPGRADE_POOL];
  const takeUpgrade = (): UpgradeId => {
    const idx = rng.int(0, availableUpgrades.length - 1);
    return availableUpgrades.splice(idx, 1)[0] ?? 'flame_vigor';
  };

  let enemyBudget = 0;

  if (archetype === 'courtyard_sanctuary') {
    // Calm discovery chamber (0 enemies in chamber 0; 1 guardian if revisited deep in a run).
    enemyBudget = chamberIndex === 0 ? 0 : 1;

    // Central shrine island + flanking crystal dais.
    steps.push(
      { minX: -1.8, maxX: 1.8, minZ: -1.8, maxZ: 1.8, elevation: 0.28 },
      { minX: -halfWidth + 1.2, maxX: -halfWidth + 3.8, minZ: -1.6, maxZ: 1.6, elevation: 0.26 },
      { minX: halfWidth - 3.8, maxX: halfWidth - 1.2, minZ: -1.6, maxZ: 1.6, elevation: 0.26 },
    );

    const sx = 0;
    const sz = -0.2;
    shrines.push({
      id: 1,
      x: sx,
      z: sz,
      radius: 1.55,
      progress: 0,
      activated: false,
      litRunes: 0,
      totalRunes: 4,
      upgrade: takeUpgrade(),
    });
    reserved.push({ x: sx, z: sz });

    // One untimed Resonance Crystal teaching Tap -> Lantern Pulse right in chamber 0!
    const cx = rng.chance(0.5) ? -halfWidth + 2.5 : halfWidth - 2.5;
    const cz = 0.2;
    crystals.push({
      id: 301,
      x: cx,
      z: cz,
      radius: 0.95,
      chargeTimer: 0,
      maxChargeDuration: 0, // Untimed in sanctuary so players can learn calmly
      lit: false,
      locked: false,
    });
    reserved.push({ x: cx, z: cz });

    // Gentle side whirlpool across the optional flank to invite dash practice.
    hazards.push({
      id: 201,
      x: -cx * 0.72,
      z: 2.0,
      radius: 1.2,
      kind: 'whirlpool',
    });
    reserved.push({ x: -cx * 0.72, z: 2.0 });

    // Framing temple columns along the corners.
    const colPositions: [number, number][] = [
      [-halfWidth + 2.6, -halfDepth + 3.8],
      [halfWidth - 2.6, -halfDepth + 3.8],
      [-halfWidth + 2.6, halfDepth - 4.0],
      [halfWidth - 2.6, halfDepth - 4.0],
    ];
    for (const [px, pz] of colPositions) {
      if (pointClearOfTargets(px, pz, 2.2, reserved)) {
        pillars.push({ x: px, z: pz, radius: 0.62, height: rng.range(3.2, 4.8) });
      }
    }
  } else if (archetype === 'prism_puzzle') {
    // Pure harmonic puzzle chamber — 0 enemies! Strike all 3 Resonance Crystals in sequence!
    enemyBudget = 0;

    const triPositions: [number, number][] = [
      [-halfWidth + 3.0, 1.4],
      [halfWidth - 3.0, 1.4],
      [rng.range(-1.2, 1.2), -halfDepth + 4.4],
    ];

    for (let i = 0; i < triPositions.length; i++) {
      const [cx, cz] = triPositions[i]!;
      steps.push({
        minX: cx - 1.55,
        maxX: cx + 1.55,
        minZ: cz - 1.55,
        maxZ: cz + 1.55,
        elevation: 0.3,
      });
      crystals.push({
        id: 301 + i,
        x: cx,
        z: cz,
        radius: 0.95,
        chargeTimer: 0,
        maxChargeDuration: 11.5, // Generous 11.5s harmonic window inviting Pulse + Dash flow
        lit: false,
        locked: false,
      });
      reserved.push({ x: cx, z: cz });
    }

    // Optional central stepping stone & whirlpool ring in the lagoon.
    steps.push({ minX: -1.35, maxX: 1.35, minZ: -0.6, maxZ: 2.1, elevation: 0.22 });
    hazards.push(
      { id: 201, x: -2.6, z: -1.6, radius: 1.25, kind: 'whirlpool' },
      { id: 202, x: 2.6, z: -1.6, radius: 1.25, kind: 'whirlpool' },
    );

    // Decorative outer broken pillars framing the lagoon.
    const corners: [number, number][] = [
      [-halfWidth + 2.0, -halfDepth + 3.2],
      [halfWidth - 2.0, -halfDepth + 3.2],
      [-halfWidth + 2.2, halfDepth - 3.4],
      [halfWidth - 2.2, halfDepth - 3.4],
    ];
    for (const [px, pz] of corners) {
      if (pointClearOfTargets(px, pz, 2.2, reserved)) {
        pillars.push({ x: px, z: pz, radius: 0.58, height: rng.range(2.8, 4.4) });
      }
    }
  } else if (archetype === 'sun_dial_puzzle') {
    // Pure Raise-Lantern puzzle chamber — 0 enemies! Charge 2 Sun Obelisks amidst currents!
    enemyBudget = 0;

    // Cross-shaped sunken sun-temple causeway.
    steps.push(
      { minX: -1.25, maxX: 1.25, minZ: -halfDepth + 2.8, maxZ: halfDepth - 3.4, elevation: 0.22 },
      { minX: -halfWidth + 2.0, maxX: halfWidth - 2.0, minZ: -1.25, maxZ: 1.25, elevation: 0.24 },
    );

    const obeliskCoords: [number, number][] = [
      [-halfWidth + 3.1, rng.range(-0.6, 0.6)],
      [halfWidth - 3.1, rng.range(-0.6, 0.6)],
    ];
    for (let i = 0; i < obeliskCoords.length; i++) {
      const [ox, oz] = obeliskCoords[i]!;
      steps.push({
        minX: ox - 1.6,
        maxX: ox + 1.6,
        minZ: oz - 1.6,
        maxZ: oz + 1.6,
        elevation: 0.32,
      });
      obelisks.push({
        id: 401 + i,
        x: ox,
        z: oz,
        radius: 1.85,
        progress: 0,
        activated: false,
      });
      reserved.push({ x: ox, z: oz });
    }

    // Four quadrant whirlpools between the causeway spokes.
    const whirlCoords: [number, number][] = [
      [-3.1, -3.1],
      [3.1, -3.1],
      [-3.1, 3.1],
      [3.1, 3.1],
    ];
    for (let i = 0; i < whirlCoords.length; i++) {
      const [hx, hz] = whirlCoords[i]!;
      hazards.push({ id: 201 + i, x: hx, z: hz, radius: 1.2, kind: 'whirlpool' });
      reserved.push({ x: hx, z: hz });
    }

    // Four tall sun-dial obelisk pillars on the outer corners.
    const dialPillars: [number, number][] = [
      [-halfWidth + 2.2, -halfDepth + 3.0],
      [halfWidth - 2.2, -halfDepth + 3.0],
      [-halfWidth + 2.2, halfDepth - 3.0],
      [halfWidth - 2.2, halfDepth - 3.0],
    ];
    for (const [px, pz] of dialPillars) {
      pillars.push({ x: px, z: pz, radius: 0.6, height: 4.6 });
    }
  } else if (archetype === 'tide_crossing') {
    // Twin aqueduct causeways with 1 lone Reef Stalker + 1 Shrine + 1 Resonance Crystal.
    enemyBudget = Math.min(2, 1 + Math.floor(chamberIndex / 4));

    // Twin parallel stone walkways flanking a deep flooded central canal.
    steps.push(
      {
        minX: -halfWidth + 1.8,
        maxX: -halfWidth + 4.0,
        minZ: -halfDepth + 3.2,
        maxZ: halfDepth - 3.6,
        elevation: 0.3,
      },
      {
        minX: halfWidth - 4.0,
        maxX: halfWidth - 1.8,
        minZ: -halfDepth + 3.2,
        maxZ: halfDepth - 3.6,
        elevation: 0.3,
      },
      // Mid-canal broken stone bridge stepping island
      { minX: -1.4, maxX: 1.4, minZ: -1.3, maxZ: 1.3, elevation: 0.25 },
    );

    const leftIsShrine = rng.chance(0.5);
    const shrineX = leftIsShrine ? -halfWidth + 2.9 : halfWidth - 2.9;
    const crystalX = -shrineX;
    shrines.push({
      id: 1,
      x: shrineX,
      z: rng.range(-1.4, 1.0),
      radius: 1.55,
      progress: 0,
      activated: false,
      litRunes: 0,
      totalRunes: 4,
      upgrade: takeUpgrade(),
    });
    reserved.push({ x: shrines[0]!.x, z: shrines[0]!.z });

    crystals.push({
      id: 301,
      x: crystalX,
      z: rng.range(-1.8, 0.8),
      radius: 0.95,
      chargeTimer: 0,
      maxChargeDuration: 0,
      lit: false,
      locked: false,
    });
    reserved.push({ x: crystals[0]!.x, z: crystals[0]!.z });

    // Whirlpools swirling in the central canal north and south of the stepping island.
    hazards.push(
      { id: 201, x: 0, z: -3.6, radius: 1.35, kind: 'whirlpool' },
      { id: 202, x: 0, z: 3.4, radius: 1.35, kind: 'whirlpool' },
    );

    const bridgePillars: [number, number][] = [
      [-2.1, -3.5],
      [2.1, -3.5],
      [-2.1, 3.2],
      [2.1, 3.2],
    ];
    for (const [px, pz] of bridgePillars) {
      if (pointClearOfTargets(px, pz, 2.0, reserved)) {
        pillars.push({ x: px, z: pz, radius: 0.56, height: rng.range(3.0, 4.5) });
      }
    }
  } else {
    // 'cursed_arena': Grand circular amphitheater combat room with 2-3 enemies & 2 Shrines.
    enemyBudget = Math.min(4, 2 + Math.floor(chamberIndex / 3));

    // Wide central stone amphitheater plaza.
    steps.push({ minX: -4.2, maxX: 4.2, minZ: -3.6, maxZ: 3.6, elevation: 0.28 });

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const sx = side * 3.0;
      const sz = rng.range(-1.4, 1.2);
      shrines.push({
        id: i + 1,
        x: sx,
        z: sz,
        radius: 1.55,
        progress: 0,
        activated: false,
        litRunes: 0,
        totalRunes: 4,
        upgrade: takeUpgrade(),
      });
      reserved.push({ x: sx, z: sz });
    }

    // Hexagonal broken colonnade ring around the arena perimeter.
    const ringRadius = Math.min(halfWidth, halfDepth) - 2.5;
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const px = Math.cos(angle) * ringRadius;
      const pz = Math.sin(angle) * ringRadius;
      if (pointClearOfTargets(px, pz, 2.3, reserved)) {
        pillars.push({ x: px, z: pz, radius: 0.64, height: rng.range(3.2, 5.2) });
      }
    }

    hazards.push({ id: 201, x: 0, z: -0.2, radius: 1.25, kind: 'whirlpool' });
  }

  // Place 2 warm oil fire-bowl braziers off the main axis to reward exploration & sustain lantern fuel.
  for (let i = 0; i < 2; i++) {
    let bx = (i === 0 ? -1 : 1) * (halfWidth - 2.2);
    let bz = rng.range(-halfDepth + 3.2, halfDepth - 3.6);
    for (let attempt = 0; attempt < 18; attempt++) {
      const candX = rng.range(-halfWidth + 2.0, halfWidth - 2.0);
      const candZ = rng.range(-halfDepth + 3.0, halfDepth - 3.2);
      if (
        pointClearOfTargets(candX, candZ, 2.6, reserved) &&
        !circleIntersectsAnyPillar(candX, candZ, 0.85, pillars, 0.5)
      ) {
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

  const layout: RoomLayout = {
    chamberIndex,
    seed: roomSeed,
    archetype,
    enemyBudget,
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
    crystals,
    obelisks,
    braziers,
  };

  while (!verifyRoomConnectivity(layout) && layout.pillars.length > 0) {
    layout.pillars.pop();
  }

  return layout;
}
