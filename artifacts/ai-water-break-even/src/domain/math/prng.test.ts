import { describe, expect, it } from 'vitest';
import { FastPRNG } from './prng';

describe('FastPRNG', () => {
  it('reproduces the same stream for the same seed', () => {
    const a = new FastPRNG(42);
    const b = new FastPRNG(42);
    for (let i = 0; i < 1000; i++) {
      expect(a.nextUint32()).toBe(b.nextUint32());
    }
  });

  it('produces different streams for different seeds', () => {
    const a = new FastPRNG(1);
    const b = new FastPRNG(2);
    const drawsA = Array.from({ length: 10 }, () => a.nextFloat());
    const drawsB = Array.from({ length: 10 }, () => b.nextFloat());
    expect(drawsA).not.toEqual(drawsB);
  });

  it('produces uniforms in [0, 1)', () => {
    const rng = new FastPRNG(7);
    for (let i = 0; i < 10000; i++) {
      const value = rng.nextFloat();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('generates bounded unbiased-range integers via nextInt', () => {
    const rng = new FastPRNG(123);
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < 5000; i++) {
      const v = rng.nextInt(5);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(5);
      counts[v]++;
    }
    for (const c of counts) {
      expect(c).toBeGreaterThan(800);
    }
  });

  it('derives independent child seeds from master seed + identifiers', () => {
    const s1 = FastPRNG.deriveSeed(42, 0, 0);
    const s2 = FastPRNG.deriveSeed(42, 0, 1);
    const s3 = FastPRNG.deriveSeed(42, 1, 0);
    expect(s1).not.toBe(s2);
    expect(s1).not.toBe(s3);
    expect(s2).not.toBe(s3);
    expect(FastPRNG.deriveSeed(42, 0, 0)).toBe(s1);
  });
});
