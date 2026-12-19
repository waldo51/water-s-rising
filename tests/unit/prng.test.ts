import { describe, expect, it } from 'vitest';
import { createPRNG, deriveSeed, normalizeSeed } from '../../src/game/PRNG.ts';

describe('PRNG (Mulberry32)', () => {
  it('produces identical sequences for the same seed', () => {
    const a = createPRNG(42);
    const b = createPRNG(42);
    for (let i = 0; i < 100; i++) {
      expect(a.next()).toBe(b.next());
    }
  });

  it('normalizes zero and negative seeds safely', () => {
    expect(normalizeSeed(0)).toBeGreaterThan(0);
    expect(normalizeSeed(-12345)).toBeGreaterThan(0);
    expect(deriveSeed(42, 1)).not.toBe(deriveSeed(42, 2));
  });

  it('supports range, int, chance, pick, and serializable state round-trips', () => {
    const rng = createPRNG(1337);
    for (let i = 0; i < 50; i++) {
      const r = rng.range(-5, 5);
      expect(r).toBeGreaterThanOrEqual(-5);
      expect(r).toBeLessThan(5);

      const n = rng.int(1, 4);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(4);
    }

    const picked = rng.pick(['a', 'b', 'c'] as const);
    expect(['a', 'b', 'c']).toContain(picked);
    expect(() => rng.pick([])).toThrow();
    expect(typeof rng.chance(0.5)).toBe('boolean');

    const snapshot = rng.getState();
    const expected = [rng.next(), rng.next(), rng.next()];
    rng.setState(snapshot);
    expect([rng.next(), rng.next(), rng.next()]).toEqual(expected);
  });
});
