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
import { buildExecutiveKpis } from './MetricTile';

function summaryForHorizon(horizon: number): SimulationSummary {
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

describe('buildExecutiveKpis', () => {
  it.each([10, 20, 30, 40, 50, 80])(
    'produces three distinct, non-duplicated KPIs at horizon %i years',
    (horizon) => {
      const summary = summaryForHorizon(horizon);
      const kpis = buildExecutiveKpis(summary);
      expect(kpis).toHaveLength(3);

      // Labels and statistical definitions must never duplicate across KPI 1 and KPI 2.
      expect(kpis[0].label).not.toBe(kpis[1].label);
      expect(kpis[1].label).not.toBe(kpis[2].label);
      expect(kpis[0].label).not.toBe(kpis[2].label);

      // At horizons <= 30, KPI 1 and KPI 2 are strictly complementary (reach vs never).
      if (horizon <= 30) {
        expect(kpis[0].label).toContain(`year ${horizon}`);
        expect(kpis[1].label).toContain('Never reach break-even');
      }
      if (horizon === 40) {
        expect(kpis[0].label).toContain('year 30');
        expect(kpis[1].label).toContain('Never reach break-even');
      }
      if (horizon >= 50) {
        expect(kpis[0].label).toContain('year 30');
        expect(kpis[1].label).toContain('year 50');
      }
    },
  );
});
