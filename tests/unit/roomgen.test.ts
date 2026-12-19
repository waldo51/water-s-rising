import { describe, expect, it } from 'vitest';
import { generateRoom, verifyRoomConnectivity } from '../../src/game/RoomGen.ts';

describe('RoomGen procedural courtyard & puzzle solver', () => {
  it('generates identical rooms for identical run seed and chamber index', () => {
    const a = generateRoom(42, 0);
    const b = generateRoom(42, 0);
    expect(a).toEqual(b);
    expect(a.archetype).toBe('courtyard_sanctuary');
    expect(a.enemyBudget).toBe(0);
    expect(a.shrines.length).toBe(1);
    expect(a.crystals.length).toBe(1);
  });

  it('paces 5 distinct puzzle and combat archetypes across chambers', () => {
    const r0 = generateRoom(42, 0);
    const r1 = generateRoom(42, 1);
    const r2 = generateRoom(42, 2);
    const r3 = generateRoom(42, 3);
    const r4 = generateRoom(42, 4);

    expect(r0.archetype).toBe('courtyard_sanctuary');
    expect(r0.enemyBudget).toBe(0);

    expect(r1.archetype).toBe('tide_crossing');
    expect(r1.enemyBudget).toBe(1);

    expect(r2.archetype).toBe('prism_puzzle');
    expect(r2.enemyBudget).toBe(0);
    expect(r2.crystals.length).toBe(3);

    expect(r3.archetype).toBe('cursed_arena');
    expect(r3.enemyBudget).toBeGreaterThanOrEqual(2);
    expect(r3.shrines.length).toBe(2);

    expect(r4.archetype).toBe('sun_dial_puzzle');
    expect(r4.enemyBudget).toBe(0);
    expect(r4.obelisks.length).toBe(2);

    // Deeper chambers never repeat the same archetype twice in a row.
    for (let idx = 5; idx <= 12; idx++) {
      const prev = generateRoom(42, idx - 1);
      const curr = generateRoom(42, idx);
      expect(curr.archetype).not.toBe(prev.archetype);
    }
  });

  it('passes a 1,000-seed connectivity fuzz test across all archetypes with 100% solvability', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const chamberIndex = seed % 8;
      const room = generateRoom(seed * 7919, chamberIndex);
      expect(verifyRoomConnectivity(room)).toBe(true);
    }
  });
});
