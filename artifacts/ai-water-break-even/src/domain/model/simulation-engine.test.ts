import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, PARAMETER_BY_KEY, PARAMETER_KEYS } from './parameters-catalog';
import {
  SCENARIO_PRESETS,
  allocateExtraction,
  allocateMatrices,
  allocateSampleWorkspace,
  calcBenefitDesal,
  calcBenefitSolarFood,
  calcCost,
  calcRamp,
  classifySustainedBreakEven,
  computeConditionalStrata,
  computeDeterministicTornado,
  computeThresholdMapSync,
  evaluateThresholdCell,
  runKnockoutsSync,
  runSimulationSync,
  sampleInverseCdf,
  sampleWorkspaceBlock,
  sanitizeConfig,
  shiftParameterBounds,
  validateReplicateCounts,
  validateThresholdAxes,
} from './simulation-engine';
import type { ScenarioConfig } from './types';

function expectExact(actual: number, expected: number, tol = 1e-10): void {
  expect(
    Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    `expected ${actual} ≈ ${expected}`,
  ).toBe(true);
}

describe('v0.3.0-freeze pure equation parity (1e-10 vs Python model.py)', () => {
  it('matches calcCost two-phase compounding formula', () => {
    // W_dir = 0.49e9, W_ind = 0, k = 1, g1 = 0.20, G1 = 3, g2 = 0.02
    expectExact(calcCost(0.49e9, 0, 1, 0.2, 3, 0.02, 1), 0.49e9 * 1.2);
    expectExact(calcCost(0.49e9, 0, 1, 0.2, 3, 0.02, 3), 0.49e9 * 1.2 ** 3);
    expectExact(calcCost(0.49e9, 0, 1, 0.2, 3, 0.02, 10), 0.49e9 * 1.2 ** 3 * 1.02 ** 7);
    // With nonzero indirect component & kSwitch
    expectExact(calcCost(0.4e9, 0.1e9, 0.5, 0.1, 2, -0.02, 5), 0.45e9 * 1.1 ** 2 * 0.98 ** 3);
  });

  it('matches calcRamp piecewise linear & zero-ramp step functions', () => {
    expectExact(calcRamp(5, 5, 10), 0);
    expectExact(calcRamp(10, 5, 10), 0.5);
    expectExact(calcRamp(15, 5, 10), 1);
    expectExact(calcRamp(25, 5, 10), 1);
    // Zero ramp: step(t > lag)
    expectExact(calcRamp(5, 5, 0), 0);
    expectExact(calcRamp(6, 5, 0), 1);
  });

  it('matches calcBenefitDesal and calcBenefitSolarFood', () => {
    const bd = calcBenefitDesal(1, 0.15, 3.5e10, 0.05, 5, 10, 0.1, 10);
    expectExact(bd, 0.15 * (3.5e10 * 0.05) * 0.5 * 0.9);
    expectExact(calcBenefitDesal(0, 0.15, 3.5e10, 0.05, 5, 10, 0.1, 10), 0);

    const bf = calcBenefitSolarFood(1, 0.25, 0.06, 1.08e12, 0.01, 19, 25, 0.1, 44);
    expectExact(bf, 0.25 * (0.06 * 1.08e12 * 0.99) * 1.0 * 0.9);
  });

  it('matches sustained break-even classification', () => {
    const classify = (xs: number[]) => classifySustainedBreakEven(Float64Array.from(xs), 0, xs.length);
    expect(classify([0, 1, 2])).toBe(1);
    expect(classify([-1, 0, 2])).toBe(2);
    expect(classify([1, 2, -1, 3])).toBe(4);
    expect(classify([1, 2, -1])).toBe(-1);
  });

  it('matches inverse CDF transforms for fixed, uniform, triangular, and lognormal', () => {
    expectExact(sampleInverseCdf('fixed', 0, 3.5, 0, 0.42), 3.5);
    expectExact(sampleInverseCdf('uniform', 0.1, 0.3, 0.6, 0.5), 0.35);
    // Triangular at u = c = (mode - low) / (high - low) must equal mode
    expectExact(sampleInverseCdf('triangular', 7, 19, 30, (19 - 7) / (30 - 7)), 19, 1e-8);
    expectExact(sampleInverseCdf('triangular', 7, 19, 30, 0), 7);
    expectExact(sampleInverseCdf('triangular', 7, 19, 30, 1), 30);
    // Lognormal at u = 0.5 equals geometric midpoint sqrt(low * high)
    expectExact(sampleInverseCdf('lognormal', 2, 4, 8, 0.5), 4, 1e-8);
  });
});

describe('v0.3.0-freeze baseline parity and statistical outputs (N=25,000, K=25 LHS)', () => {
  const full = runSimulationSync(DEFAULT_CONFIG);

  it('matches frozen Python baseline break-even odds (~32.28% overall yr-50, ~92.06% conditional solar-food yr-50) within MC tolerance', () => {
    const yr50 = full.summary.milestones.find((m) => m.horizon === 50)!;
    expect(yr50.probability).toBeGreaterThan(0.28);
    expect(yr50.probability).toBeLessThan(0.37);
    expect(yr50.ciLow).toBeLessThan(yr50.probability);
    expect(yr50.ciHigh).toBeGreaterThan(yr50.probability);

    const sf = full.conditional.find((c) => c.pathway === 'solar_food')!;
    const sf50 = sf.milestones.find((m) => m.horizon === 50)!;
    expect(sf.pDeploy).toBeGreaterThan(0.28);
    expect(sf.pDeploy).toBeLessThan(0.38);
    expect(sf50.probability).toBeGreaterThan(0.88);
    expect(sf50.probability).toBeLessThan(0.96);
    expect(sf50.ciLow).toBeLessThan(sf50.probability);
    expect(sf50.ciHigh).toBeGreaterThan(sf50.probability);
  });

  it('produces reproducible output for identical seeds and distinct ensembles for different seeds', () => {
    const cfg = sanitizeConfig({ ...DEFAULT_CONFIG, simulations: 400, nReplicates: 4, seed: 101 });
    const a = runSimulationSync(cfg);
    const b = runSimulationSync(cfg);
    const c = runSimulationSync({ ...cfg, seed: 102 });
    expect(a.summary.balanceQuantiles).toEqual(b.summary.balanceQuantiles);
    expect(a.summary.breakEvenYearCounts).toEqual(b.summary.breakEvenYearCounts);
    expect(a.summary.balanceQuantiles).not.toEqual(c.summary.balanceQuantiles);
  });

  it('computes paired CRN knockouts with consistent structural dominance ordering', () => {
    const get50 = (id: string) =>
      full.knockouts.find((k) => k.scenario === id)!.milestones.find((m) => m.horizon === 50)!
        .probability;
    expect(get50('ceiling')).toBeGreaterThanOrEqual(get50('success_1'));
    expect(get50('success_1')).toBeGreaterThanOrEqual(get50('baseline'));
    expect(get50('baseline')).toBeGreaterThanOrEqual(get50('desal_only'));

    const ceiling = full.knockouts.find((k) => k.scenario === 'ceiling')!;
    expect(ceiling.pairedDiffs[50].mean).toBeLessThan(0); // baseline < ceiling
    expect(ceiling.pairedDiffs[50].ciLow).toBeLessThanOrEqual(ceiling.pairedDiffs[50].mean);
    expect(ceiling.pairedDiffs[50].ciHigh).toBeGreaterThanOrEqual(ceiling.pairedDiffs[50].mean);
  });

  it('computes conditional strata without trailing scratch buffer contamination', () => {
    // Use an artificially small stratum (< 20% of buffer size) to verify subarray isolation.
    const cfg = sanitizeConfig({
      ...DEFAULT_CONFIG,
      simulations: 500,
      nReplicates: 5,
      parameters: {
        ...DEFAULT_CONFIG.parameters,
        p_solar_food: { low: 0.05, mode: 0.05, high: 0.05 },
      },
    });
    const sim = runSimulationSync(cfg);
    const sf = sim.conditional.find((c) => c.pathway === 'solar_food')!;
    expect(sf.nDeployed).toBeGreaterThan(0);
    expect(sf.nDeployed).toBeLessThan(100);
    if (sf.beYearMedian !== null && sf.beYearP5 !== null && sf.beYearP95 !== null) {
      expect(sf.beYearP5).toBeLessThanOrEqual(sf.beYearMedian);
      expect(sf.beYearMedian).toBeLessThanOrEqual(sf.beYearP95);
    }
  });

  it('computes deterministic OAT tornado swings ranked descending', () => {
    const tornado = computeDeterministicTornado(DEFAULT_CONFIG);
    expect(tornado).toHaveLength(PARAMETER_KEYS.length);
    for (let i = 1; i < tornado.length; i++) {
      expect(tornado[i - 1].swing).toBeGreaterThanOrEqual(tornado[i].swing);
    }
    expect(tornado[0].swing).toBeGreaterThan(0);
  });
});

describe('threshold map latent-uniform resampling and validation guards', () => {
  it('rejects contradictory probability-axis + forced-deployment settings', () => {
    expect(() => validateThresholdAxes('p_desal', 'g_global', 'desal')).toThrow(/p_desal/);
    expect(() => validateThresholdAxes('g_global', 'p_desal', 'both')).toThrow(/p_desal/);
    expect(() => validateThresholdAxes('p_solar_food', 'g_global', 'solar_food')).toThrow(
      /p_solar_food/,
    );
    expect(() => validateThresholdAxes('g_global', 'p_solar_food', 'both')).toThrow(
      /p_solar_food/,
    );
  });

  it('resamples deployment indicators from latent u_desal / u_solar_food when p_* is swept', () => {
    const cfg = sanitizeConfig({ ...DEFAULT_CONFIG, simulations: 200, nReplicates: 4, horizon: 30 });
    const ws = allocateSampleWorkspace(cfg);
    for (let b = 0; b < ws.repSizes.length; b++) sampleWorkspaceBlock(cfg, ws, b, 17);

    const traj = new Float64Array(cfg.horizon);
    const ind = new Float64Array(cfg.simulations);

    const cellLow = evaluateThresholdCell(
      cfg,
      ws,
      'p_solar_food',
      'g_global',
      0.0,
      0.2,
      30,
      30,
      'none',
      traj,
      ind,
    );
    const cellHigh = evaluateThresholdCell(
      cfg,
      ws,
      'p_solar_food',
      'g_global',
      1.0,
      0.2,
      30,
      30,
      'none',
      traj,
      ind,
    );
    expect(cellHigh.p).toBeGreaterThan(cellLow.p);

    // Also verify p_desal = 0 vs 1 resamples sDesal from latent u_desal (disable solar food & cost growth so desal shifts probability cleanly)
    const desalCfg = sanitizeConfig({
      ...cfg,
      parameters: {
        ...cfg.parameters,
        g_global: { low: 0, mode: 0, high: 0 },
        g2_global: { low: 0, mode: 0, high: 0 },
        p_solar_food: { low: 0, mode: 0, high: 0 },
      },
    });
    const desalWs = allocateSampleWorkspace(desalCfg);
    for (let b = 0; b < desalWs.repSizes.length; b++) sampleWorkspaceBlock(desalCfg, desalWs, b, 17);

    const desalLow = evaluateThresholdCell(
      desalCfg,
      desalWs,
      'p_desal',
      'theta_desal',
      0.0,
      0.15,
      30,
      30,
      'none',
      traj,
      ind,
    );
    const desalHigh = evaluateThresholdCell(
      desalCfg,
      desalWs,
      'p_desal',
      'theta_desal',
      1.0,
      0.15,
      30,
      30,
      'none',
      traj,
      ind,
    );
    expect(desalLow.p).toBe(0);
    expect(desalHigh.p).toBeGreaterThan(desalLow.p);
  });

  it('produces complete grid cells in computeThresholdMapSync', () => {
    const cfg: ScenarioConfig = sanitizeConfig({
      ...DEFAULT_CONFIG,
      simulations: 400,
      nReplicates: 4,
      threshold: {
        xKey: 'g_global',
        yKey: 'illustrative_blue_water_displacement_share',
        horizon: 30,
        grid: 4,
        nPerCell: 120,
        conditional: 'none',
      },
    });
    const map = computeThresholdMapSync(cfg);
    expect(map.cells).toHaveLength(16);
    expect(map.xValues).toHaveLength(4);
    expect(map.yValues).toHaveLength(4);
  });
});

describe('sanitizeConfig, validateReplicateCounts, shiftParameterBounds, and presets', () => {
  it('enforces nReplicates >= 2 and simulations >= 2 * nReplicates', () => {
    expect(() => validateReplicateCounts(10, 1)).toThrow(/nReplicates/);
    expect(() => validateReplicateCounts(9, 5)).toThrow(/2 \* nReplicates/);
    expect(validateReplicateCounts(100, 3)).toEqual([34, 33, 33]);
  });

  it('keeps locked W_indirect_global_consumption fixed at 0 and snaps default mode cleanly', () => {
    const defInd = PARAMETER_BY_KEY.W_indirect_global_consumption;
    expect(shiftParameterBounds(defInd, DEFAULT_CONFIG.parameters.W_indirect_global_consumption, 5)).toEqual({
      low: 0,
      mode: 0,
      high: 0,
    });
    const defG = PARAMETER_BY_KEY.g_global;
    const shifted = shiftParameterBounds(defG, DEFAULT_CONFIG.parameters.g_global, 0.25);
    expect(shifted.mode).toBe(0.25);
    expect(shifted.low).toBeLessThan(shifted.mode);
    expect(shifted.high).toBeGreaterThan(shifted.mode);
    expect(shiftParameterBounds(defG, shifted, defG.mode)).toEqual({
      low: defG.low,
      mode: defG.mode,
      high: defG.high,
    });
  });

  it('keeps all scenario presets valid and idempotent under sanitizeConfig', () => {
    for (const preset of SCENARIO_PRESETS) {
      const derived = preset.apply(DEFAULT_CONFIG);
      const sanitized = sanitizeConfig(derived);
      expect(sanitized).toEqual(derived);
    }
  });
});
