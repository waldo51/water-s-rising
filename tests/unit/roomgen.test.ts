import { describe, expect, it } from 'vitest';
import { generateRoom, verifyRoomConnectivity } from '../../src/game/RoomGen.ts';

describe('RoomGen procedural courtyard solver', () => {
  it('generates identical rooms for identical run seed and chamber index', () => {
    const a = generateRoom(42, 0);
    const b = generateRoom(42, 0);
    expect(a).toEqual(b);
    expect(a.width).toBe(15);
    expect(a.depth).toBe(15);
    expect(a.shrines.length).toBe(1);
  });

  it('scales chamber dimensions and shrines in deeper chambers', () => {
    const deep = generateRoom(42, 4);
    expect(deep.width).toBeGreaterThan(15);
    expect(deep.shrines.length).toBe(2);
    expect(deep.braziers.length).toBe(2);
  });

  it('passes a 1,000-seed connectivity fuzz test with 100% solvability', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const chamberIndex = seed % 6;
      const room = generateRoom(seed * 7919, chamberIndex);
      expect(verifyRoomConnectivity(room)).toBe(true);
    }
  });
});
