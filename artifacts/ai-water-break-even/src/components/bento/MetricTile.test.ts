import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@/domain/model/parameters-catalog';
import { runSimulationSync, sanitizeConfig, unpackQuantiles } from '@/domain/model/simulation-engine';
import type { ConditionalStratumResult, SimulationSummary } from '@/domain/model/types';
import { buildExecutiveKpis } from './MetricTile';

function buildForHorizon(horizon: number): {
  summary: SimulationSummary;
  conditional: ConditionalStratumResult[];
} {
  const config = sanitizeConfig({
    ...DEFAULT_CONFIG,
    simulations: 200,
    nReplicates: 4,
    horizon,
    seed: 271828,
  });
  const raw = runSimulationSync(config);
  return {
    summary: {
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
    },
    conditional: raw.conditional,
  };
}

describe('buildExecutiveKpis (v0.3.0-freeze)', () => {
  it.each([10, 20, 30, 40, 50, 80])(
    'produces three distinct KPIs with Student-t CIs at horizon %i years',
    (horizon) => {
      const { summary, conditional } = buildForHorizon(horizon);
      const kpis = buildExecutiveKpis(summary, conditional);
      expect(kpis).toHaveLength(3);
      expect(kpis[0].label).not.toBe(kpis[1].label);
      expect(kpis[1].label).not.toBe(kpis[2].label);
      expect(kpis[0].detail).toContain('t 95% CI');

      if (horizon >= 50) {
        expect(kpis[0].label).toContain('year 50');
        expect(kpis[1].label).toContain('Conditional on solar food (Yr 50)');
      }
    },
  );
});
