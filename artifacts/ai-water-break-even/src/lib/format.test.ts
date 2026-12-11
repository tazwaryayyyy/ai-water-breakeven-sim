import { describe, expect, it } from 'vitest';
import {
  ACRE_FOOT_M3,
  buildNarrative,
  CITY_500K_ANNUAL_MILLION_M3,
  formatCityYears,
  formatLakeShare,
  formatPools,
  LAKE_MEAD_HIGH_WATER_ELEVATION_FT,
  LAKE_MEAD_MILLION_M3,
  LAKE_MEAD_REFERENCE_ACRE_FEET,
  LAKE_MEAD_REFERENCE_ELEVATION_FT,
  OLYMPIC_POOL_M3,
  physicalEquivalents,
} from './format';

describe('physical equivalents', () => {
  it('derives Lake Mead reference volume from USBR 28,945,000 acre-feet at 1,221.4 ft', () => {
    expect(LAKE_MEAD_REFERENCE_ACRE_FEET).toBe(28_945_000);
    expect(LAKE_MEAD_REFERENCE_ELEVATION_FT).toBe(1221.4);
    expect(LAKE_MEAD_HIGH_WATER_ELEVATION_FT).toBe(1229);
    expect(LAKE_MEAD_MILLION_M3).toBeCloseTo((28_945_000 * ACRE_FOOT_M3) / 1_000_000, 6);
    expect(LAKE_MEAD_MILLION_M3).toBeCloseTo(35703.13, 1);

    const eq = physicalEquivalents(LAKE_MEAD_MILLION_M3);
    expect(eq.lakeMeadShare).toBeCloseTo(1, 10);
    expect(formatLakeShare(eq.lakeMeadShare)).toContain('1,221.4 ft');
  });

  it('marks Olympic swimming pools as approximate 2,500 m³ and 500k city as illustrative benchmark', () => {
    expect(OLYMPIC_POOL_M3).toBe(2500);
    expect(CITY_500K_ANNUAL_MILLION_M3).toBe(50);

    const eq = physicalEquivalents(100);
    expect(eq.pools).toBe(40_000);
    expect(eq.cityYears).toBe(2);
    expect(formatPools(eq.pools)).toContain('approx.');
    expect(formatPools(eq.pools)).toContain('2,500 m³');
    expect(formatCityYears(eq.cityYears)).toContain('benchmark');
    expect(formatCityYears(eq.cityYears)).toContain('50 M m³/yr');
  });
});

describe('buildNarrative', () => {
  it('accurately describes one-at-a-time perturbation output response without unsupported variance claims', () => {
    const cases = [
      buildNarrative(0.95, null, -500, 'AI growth rate', 50),
      buildNarrative(0.05, 18, 2500, 'Savings potential', 50),
      buildNarrative(0.35, 29, 800, 'Adoption rate', 50),
    ];
    for (const text of cases) {
      expect(text).not.toMatch(/most of the spread|residual uncertainty|largely because of/i);
      expect(text).toMatch(/one-at-a-time/i);
      expect(text).toMatch(/fixed/i);
    }
  });
});
