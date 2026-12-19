/**
 * Deterministic Mulberry32 PRNG for reproducible simulation, procedural rooms,
 * and replay verification. Strictly pure TypeScript with zero browser globals.
 */
export interface PRNG {
  next(): number;
  range(min: number, max: number): number;
  int(min: number, maxInclusive: number): number;
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
  getState(): number;
  setState(state: number): void;
}

export function normalizeSeed(seed: number): number {
  const normalized = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  return normalized >>> 0;
}

export function deriveSeed(baseSeed: number, salt: number): number {
  let x = (normalizeSeed(baseSeed) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) >>> 0;
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  return normalizeSeed(x);
}

export function createPRNG(seed: number): PRNG {
  let state = normalizeSeed(seed);

  function next(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  return {
    next,
    range(min: number, max: number): number {
      return min + (max - min) * next();
    },
    int(min: number, maxInclusive: number): number {
      const span = maxInclusive - min + 1;
      return min + Math.floor(next() * span);
    },
    chance(probability: number): boolean {
      return next() < probability;
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error('Cannot pick from an empty array.');
      }
      const index = Math.floor(next() * items.length);
      return items[index] as T;
    },
    getState(): number {
      return state;
    },
    setState(nextState: number): void {
      state = normalizeSeed(nextState);
    },
  };
}
