import { describe, expect, it } from 'vitest';
import { runSimulationSync } from '@/domain/model/simulation-engine';
import { DEFAULT_CONFIG } from '@/domain/model/parameters-catalog';
import {
  KM3_IN_M3,
  buildNarrative,
  formatKm3,
  formatParameterValue,
  formatPercent,
  formatPercentCI,
  formatSignedKm3,
  m3ToKm3,
} from './format';
import { PARAMETER_BY_KEY } from '@/domain/model/parameters-catalog';

describe('global km³ unit formatting', () => {
  it('converts m³ to km³ (1e9 m³ = 1 km³) cleanly', () => {
    expect(KM3_IN_M3).toBe(1e9);
    expect(m3ToKm3(0.49e9)).toBeCloseTo(0.49, 12);
    expect(formatKm3(0.49e9)).toBe('0.49 km³');
    expect(formatSignedKm3(43.09e9)).toBe('+43.1 km³');
    expect(formatSignedKm3(-12.4e9)).toBe('-12.4 km³');
  });

  it('formats percent intervals and parameter units cleanly', () => {
    expect(formatPercent(0.3228, 1)).toBe('32.3%');
    expect(formatPercentCI(0.305, 0.341, 1)).toBe('30.5%–34.1%');
    expect(formatParameterValue(PARAMETER_BY_KEY.W_direct_global_consumption, 0.49e9)).toBe(
      '0.49 km³/yr',
    );
    expect(formatParameterValue(PARAMETER_BY_KEY.L_solar_food, 19)).toBe('19 yr');
    expect(formatParameterValue(PARAMETER_BY_KEY.g_global, 0.2)).toBe('20%');
  });
});

describe('buildNarrative', () => {
  it('summarizes replicate counts, conditional solar-food odds, and leading PRCC driver', () => {
    const sim = runSimulationSync({
      ...DEFAULT_CONFIG,
      simulations: 500,
      nReplicates: 5,
      horizon: 50,
      seed: 42,
    });
    const text = buildNarrative(
      {
        config: sim.config,
        samplingMethod: sim.config.samplingMethod,
        ciMethod: 'replicate_lhs_t',
        nReplicates: sim.config.nReplicates,
        years: Array.from(sim.summary.years),
        calendarYears: Array.from(sim.summary.years, (y) => sim.config.startYear + y),
        cost: { p5: [], p25: [], median: [], p75: [], p95: [] },
        benefit: { p5: [], p25: [], median: [], p75: [], p95: [] },
        balance: { p5: [], p25: [], median: [], p75: [], p95: [] },
        breakEvenCounts: Array.from(sim.summary.breakEvenYearCounts),
        neverCount: sim.summary.neverCount,
        milestones: sim.summary.milestones,
        neverProbability: sim.summary.neverProbability,
        neverCiLow: sim.summary.neverCiLow,
        neverCiHigh: sim.summary.neverCiHigh,
        neverSe: sim.summary.neverSe,
        medianBreakEvenYear: sim.summary.medianBreakEvenYear,
        beYearP5: sim.summary.beYearP5,
        beYearP95: sim.summary.beYearP95,
        finalMedianBalance: sim.summary.finalMedianBalance,
        finalMedianCost: sim.summary.finalMedianCost,
        finalMedianBenefit: sim.summary.finalMedianBenefit,
        shareDesalBenefit: sim.summary.shareDesalBenefit,
        shareSolarFoodBenefit: sim.summary.shareSolarFoodBenefit,
      },
      sim.prcc,
      sim.conditional,
    );

    expect(text).toContain('5-replicate LHS');
    expect(text).toContain('Conditional on solar-food deployment');
    expect(text).toContain('PRCC');
    expect(text).toContain('km³');
  });
});
