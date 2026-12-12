import { describe, expect, it } from 'vitest';
import {
  averageRanks,
  bandOfSorted,
  bandOfSubset,
  computePrccMap,
  copyColumn,
  medianOfInt32,
  quantileOfInt32,
  replicateTInterval,
  sortedQuantile,
  studentTQuantile,
  wilsonInterval,
} from './statistics';

describe('sortedQuantile and subset subarray isolation', () => {
  it('handles empty and single-element buffers', () => {
    expect(sortedQuantile(new Float64Array(0), 0, 0.5)).toBe(0);
    expect(sortedQuantile(Float64Array.from([7]), 1, 0.5)).toBe(7);
  });

  it('returns exact endpoints and Hyndman-Fan type 7 interpolation', () => {
    const sorted = Float64Array.from([1, 2, 3, 4]);
    expect(sortedQuantile(sorted, 4, 0)).toBe(1);
    expect(sortedQuantile(sorted, 4, 1)).toBe(4);
    expect(sortedQuantile(sorted, 4, 0.25)).toBeCloseTo(1.75, 12);
    expect(sortedQuantile(sorted, 4, 0.5)).toBeCloseTo(2.5, 12);
  });

  it('reads the five band statistics', () => {
    const band = bandOfSorted(Float64Array.from([1, 2, 3, 4, 5]), 5);
    expect(band.p5).toBeCloseTo(1.2, 12);
    expect(band.median).toBe(3);
    expect(band.p95).toBeCloseTo(4.8, 12);
  });

  it('bandOfSubset sorts only [0, count) without trailing scratch buffer contamination', () => {
    const buf = Float64Array.from([30, 10, 20, 999999, -999999, 888888]);
    const scratch = Float64Array.from([0, 0, 0, 777777, -777777, 666666]);
    const band = bandOfSubset(buf, 3, scratch)!;
    expect(band).not.toBeNull();
    expect(band.median).toBe(20);
    expect(band.p5).toBeCloseTo(11, 12);
    expect(band.p95).toBeCloseTo(29, 12);
    // Trailing scratch entries were never touched or sorted into [0, 3).
    expect(scratch[3]).toBe(777777);
    expect(scratch[4]).toBe(-777777);
  });

  it('quantileOfInt32 isolates [0, count) from larger scratch arrays', () => {
    const scratch = new Int32Array([50, 10, 30, 999, 999, 999]);
    const copyBuf = new Int32Array(6);
    expect(quantileOfInt32(scratch, 3, 0.5, copyBuf)).toBe(30);
    expect(quantileOfInt32(scratch, 3, 0.05, copyBuf)).toBeCloseTo(12, 12);
    expect(quantileOfInt32(scratch, 3, 0.95, copyBuf)).toBeCloseTo(48, 12);
  });

  it('medianOfInt32 handles empty, odd, and even samples accurately', () => {
    const scratch = new Int32Array(8);
    expect(medianOfInt32(new Int32Array(0), 0, scratch)).toBe(0);
    expect(medianOfInt32(Int32Array.from([7]), 1, scratch)).toBe(7);
    expect(medianOfInt32(Int32Array.from([5, 1, 3]), 3, scratch)).toBe(3);
    expect(medianOfInt32(Int32Array.from([2, 3]), 2, scratch)).toBe(2.5);
    expect(medianOfInt32(Int32Array.from([2, 3, 4, 5]), 4, scratch)).toBe(3.5);
  });
});

describe('studentTQuantile vs scipy.stats.t.ppf(0.975, df)', () => {
  it.each([
    [1, 12.706204736432095],
    [2, 4.302652729911275],
    [5, 2.5705818366147395],
    [10, 2.2281388519649385],
    [24, 2.0638985616280205],
    [50, 2.008559109715206],
  ])('matches two-sided 95%% critical t-value at df = %i to 1e-8', (df, expected) => {
    expect(studentTQuantile(0.975, df)).toBeCloseTo(expected, 8);
  });

  it('computes Student-t replicate confidence intervals accurately', () => {
    const reps = [0.3, 0.32, 0.34, 0.31, 0.33];
    const est = replicateTInterval(reps, 0, 1);
    expect(est.mean).toBeCloseTo(0.32, 12);
    // std(ddof=1) = sqrt(0.001 / 4) = sqrt(0.00025), se = sqrt(0.00005)
    const expectedSe = Math.sqrt(0.00005);
    expect(est.se).toBeCloseTo(expectedSe, 12);
    const tCrit = studentTQuantile(0.975, 4);
    expect(est.ciLow).toBeCloseTo(0.32 - tCrit * expectedSe, 10);
    expect(est.ciHigh).toBeCloseTo(0.32 + tCrit * expectedSe, 10);
  });
});

describe('wilsonInterval sampling guard', () => {
  it('throws an explicit error when called with replicate_lhs sampling', () => {
    expect(() => wilsonInterval(320, 1000, 'replicate_lhs')).toThrow(
      /Wilson binomial intervals.*LHS/i,
    );
  });

  it('computes binomial Wilson 95% intervals cleanly for iid_mc', () => {
    const { ciLow, ciHigh } = wilsonInterval(50, 100, 'iid_mc');
    expect(ciLow).toBeGreaterThan(0.39);
    expect(ciLow).toBeLessThan(0.41);
    expect(ciHigh).toBeGreaterThan(0.59);
    expect(ciHigh).toBeLessThan(0.61);
  });
});

describe('averageRanks and computePrccMap', () => {
  it('assigns exact midranks to tied observations', () => {
    const ranks = averageRanks(Float64Array.from([10, 30, 30, 40]));
    expect(Array.from(ranks)).toEqual([1, 2.5, 2.5, 4]);
  });

  it('detects strong positive and negative partial rank correlations', () => {
    const n = 200;
    const x1 = Float64Array.from({ length: n }, (_, i) => i + 1);
    const x2 = Float64Array.from({ length: n }, (_, i) => ((i * 37) % n) + 1);
    const y = Float64Array.from({ length: n }, (_, i) => 3 * x1[i] - 2 * x2[i]);
    const prcc = computePrccMap(
      [
        { key: 'x1', values: x1 },
        { key: 'x2', values: x2 },
      ],
      y,
    );
    expect(prcc.get('x1')!).toBeGreaterThan(0.9);
    expect(prcc.get('x2')!).toBeLessThan(-0.9);
  });
});

describe('copyColumn', () => {
  it('extracts one year column from the simulation matrix layout', () => {
    const matrix = Float64Array.from([10, 11, 12, 20, 21, 22]);
    const scratch = new Float64Array(2);
    copyColumn(matrix, 2, 3, 1, scratch);
    expect(Array.from(scratch)).toEqual([11, 21]);
  });
});
