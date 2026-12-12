import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@/domain/model/parameters-catalog';
import { runSimulationSync, sanitizeConfig, unpackQuantiles } from '@/domain/model/simulation-engine';
import type { SimulationSummary } from '@/domain/model/types';
import { buildBalanceChartData, type BalancePoint } from './MainBalanceChart';

const require = createRequire(import.meta.url);
const { getStackedData } = require('recharts/lib/util/ChartUtils') as {
  getStackedData: (
    data: BalancePoint[],
    items: Array<{ props: { dataKey: string } }>,
    offsetType: string,
  ) => number[][][];
};

function makeSummary(horizon = 50): SimulationSummary {
  const config = sanitizeConfig({
    ...DEFAULT_CONFIG,
    simulations: 200,
    nReplicates: 4,
    horizon,
    seed: 271828,
  });
  const raw = runSimulationSync(config);
  return {
    config,
    samplingMethod: config.samplingMethod,
    ciMethod: 'replicate_lhs_t',
    nReplicates: config.nReplicates,
    years: Array.from(raw.summary.years),
    calendarYears: Array.from(raw.summary.years, (y) => config.startYear + y),
    cost: unpackQuantiles(raw.summary.costQuantiles, horizon),
    benefit: unpackQuantiles(raw.summary.benefitQuantiles, horizon),
    balance: unpackQuantiles(raw.summary.balanceQuantiles, horizon),
    breakEvenCounts: Array.from(raw.summary.breakEvenYearCounts),
    neverCount: raw.summary.neverCount,
    milestones: raw.summary.milestones,
    neverProbability: raw.summary.neverProbability,
    neverCiLow: raw.summary.neverCiLow,
    neverCiHigh: raw.summary.neverCiHigh,
    neverSe: raw.summary.neverSe,
    medianBreakEvenYear: raw.summary.medianBreakEvenYear,
    beYearP5: raw.summary.beYearP5,
    beYearP95: raw.summary.beYearP95,
    finalMedianBalance: raw.summary.finalMedianBalance,
    finalMedianCost: raw.summary.finalMedianCost,
    finalMedianBenefit: raw.summary.finalMedianBenefit,
    shareDesalBenefit: raw.summary.shareDesalBenefit,
    shareSolarFoodBenefit: raw.summary.shareSolarFoodBenefit,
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
      expect(Math.abs(p.band90Base + p.band90Span - summary.balance.p95[i])).toBeLessThan(1e-4);
      expect(p.band50Base).toBe(summary.balance.p25[i]);
      expect(Math.abs(p.band50Base + p.band50Span - summary.balance.p75[i])).toBeLessThan(1e-4);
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
      expect(Math.abs(low90 - points[i].netP5)).toBeLessThan(1e-4);
      expect(Math.abs(high90 - points[i].netP95)).toBeLessThan(1e-4);

      const [low50, high50] = stacked50[1][i];
      expect(Math.abs(low50 - points[i].netP25)).toBeLessThan(1e-4);
      expect(Math.abs(high50 - points[i].netP75)).toBeLessThan(1e-4);
    }
  });
});
