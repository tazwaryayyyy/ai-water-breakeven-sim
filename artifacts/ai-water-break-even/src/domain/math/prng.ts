/**
 * Fast 32-bit PRNG for Monte Carlo simulation.
 *
 * Seeding uses SplitMix32; the generator is xoshiro128** (Blackman & Vigna,
 * 2018), a 4×32-bit-state PRNG in the xoshiro family (distinct from 2×64-bit
 * xoroshiro128**). Arithmetic uses standard 32-bit integers via `Math.imul`
 * with no BigInt.
 */
export class FastPRNG {
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;

  constructor(seed: number) {
    let s = (seed >>> 0) || 0x9e3779b9;
    const splitmix = (): number => {
      s = (s + 0x9e3779b9) | 0;
      let z = s;
      z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
      z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
      return (z ^ (z >>> 15)) >>> 0;
    };
    // Reject the all-zero state, which is degenerate for xoshiro128**.
    this.s0 = splitmix();
    this.s1 = splitmix();
    this.s2 = splitmix();
    this.s3 = splitmix();
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) this.s0 = 0x9e3779b9;
  }

  /** Derive an independent deterministic seed from a master seed and indices. */
  public static deriveSeed(...parts: number[]): number {
    let h = 0x811c9dc5;
    for (const part of parts) {
      let x = part | 0;
      x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
      x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
      x = x ^ (x >>> 16);
      h ^= x;
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0) || 0x9e3779b9;
  }

  /** Raw 32-bit unsigned integer draw. */
  public nextUint32(): number {
    const s1 = this.s1;
    // xoshiro128** output: rotl(s1 * 5, 7) * 9
    const m = Math.imul(s1, 5);
    const result = Math.imul((m << 7) | (m >>> 25), 9);

    const t = s1 << 9;
    this.s2 ^= this.s0;
    this.s3 ^= s1;
    this.s1 ^= this.s2;
    this.s0 ^= this.s3;
    this.s2 ^= t;
    this.s3 = (this.s3 << 11) | (this.s3 >>> 21);

    return result >>> 0;
  }

  /** Uniform draw in [0, 1). */
  public nextFloat(): number {
    return this.nextUint32() / 4294967296.0;
  }

  /** Random integer in [0, maxExclusive). */
  public nextInt(maxExclusive: number): number {
    if (maxExclusive <= 1) return 0;
    return Math.floor(this.nextFloat() * maxExclusive);
  }

  /** Standard normal draw via the Box–Muller transform. */
  public nextNormal(mean = 0, stdDev = 1): number {
    let u1 = this.nextFloat();
    while (u1 <= 1e-15) u1 = this.nextFloat();
    const u2 = this.nextFloat();
    const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return mean + z0 * stdDev;
  }
}
