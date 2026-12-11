import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  allocateExtraction,
  allocateMatrices,
  runSync,
  sanitizeConfig,
  summarizeMatrices,
  unpackQuantiles,
} from '@/domain/model/simulation-engine';
import { DEFAULT_CONFIG, type SimulationSummary } from '@/domain/model/types';
import { buildBalanceChartData, type BalancePoint } from './MainBalanceChart';

const require = createRequire(import.meta.url);
const { getStackedData } = require('recharts/lib/util/ChartUtils') as {
  getStackedData: (
    data: BalancePoint[],
    items: Array<{ props: { dataKey: string } }>,
    offsetType: string,
  ) => number[][][];
};

function makeSummary(horizon = 30): SimulationSummary {
  const config = sanitizeConfig({ ...DEFAULT_CONFIG, simulations: 250, horizon, seed: 271828 });
  const matrices = allocateMatrices(config.simulations, config.horizon);
  const buffers = allocateExtraction(config.simulations, config.horizon);
  const wire = summarizeMatrices(runSync(config, matrices, buffers), config, buffers);
  return {
    config,
    years: Array.from(wire.years),
    burden: unpackQuantiles(wire.burdenQuantiles, horizon),
    savings: unpackQuantiles(wire.savingsQuantiles, horizon),
    balance: unpackQuantiles(wire.balanceQuantiles, horizon),
    breakEvenCounts: Array.from(wire.breakEvenYearCounts),
    neverCount: wire.neverCount,
    probabilities: wire.probabilities,
    neverProbability: wire.neverCount / config.simulations,
    medianBreakEvenYear: wire.medianBreakEvenYear,
    finalMedianBalance: wire.finalMedianBalance,
    finalMedianBurden: wire.finalMedianBurden,
    finalMedianSavings: wire.finalMedianSavings,
  };
}

describe('buildBalanceChartData', () => {
  it('constructs outer p5–p95 and inner p25–p75 bands accurately', () => {
    const summary = makeSummary(40);
    const points = buildBalanceChartData(summary);
    expect(points).toHaveLength(40);

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      expect(p.band90Base).toBe(summary.balance.p5[i]);
      expect(p.band90Base + p.band90Span).toBeCloseTo(summary.balance.p95[i], 10);
      expect(p.band50Base).toBe(summary.balance.p25[i]);
      expect(p.band50Base + p.band50Span).toBeCloseTo(summary.balance.p75[i], 10);
      expect(p.band90Span).toBeGreaterThanOrEqual(p.band50Span);
    }
  });

  it('stacks correctly in Recharts even when p5 is negative and p95 is positive', () => {
    const summary = makeSummary(50);
    const points = buildBalanceChartData(summary);
    const mixedYear = points.find((pt) => pt.netP5 < 0 && pt.netP95 > 0);
    expect(mixedYear).toBeDefined();

    const stacked90 = getStackedData(
      points,
      [{ props: { dataKey: 'band90Base' } }, { props: { dataKey: 'band90Span' } }],
      'none',
    ) as number[][][];

    const stacked50 = getStackedData(
      points,
      [{ props: { dataKey: 'band50Base' } }, { props: { dataKey: 'band50Span' } }],
      'none',
    ) as number[][][];

    for (let i = 0; i < points.length; i++) {
      const [low90, high90] = stacked90[1][i];
      expect(low90).toBeCloseTo(points[i].netP5, 10);
      expect(high90).toBeCloseTo(points[i].netP95, 10);

      const [low50, high50] = stacked50[1][i];
      expect(low50).toBeCloseTo(points[i].netP25, 10);
      expect(high50).toBeCloseTo(points[i].netP75, 10);
    }
  });
});
