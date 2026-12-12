/**
 * Monte Carlo simulation engine implementing the frozen v0.3.0-freeze
 * two-pathway (`desalination` + `solar_food`, `global / consumption`) model.
 *
 * Physics & equations port `model.py`, `sample.py`, and `simulate.py`:
 *   - Cost:    C(t) = (W_direct + k * W_indirect) * (1 + g1)^min(t, G1) * (1 + g2)^max(t - G1, 0)
 *   - Ramp:    step(t > L) if R == 0 else clip((t - L) / R, 0, 1)
 *   - Desal:   B_desal(t) = s_desal * alpha_desal * (D_desal * theta_desal) * ramp * (1 - rho_desal)
 *   - Solar:   B_food(t)  = s_food * alpha_food * (phi * A_food * (1 - r_food)) * ramp * (1 - rho_food)
 *   - Balance: N(t) = sum_{tau=1..t} (B_desal(tau) + B_food(tau) - C(tau))
 *   - Break-even t*: earliest t in 1..T such that N(tau) >= 0 for all tau in [t, T]
 */

import { FastPRNG } from '../math/prng';
import {
  bandOfSorted,
  clamp,
  computePrccMap,
  copyColumn,
  normalInvCDF,
  quantileOfInt32,
  replicateTInterval,
  wilsonInterval,
} from '../math/statistics';
import {
  DEFAULT_CONFIG,
  GLOBAL_CONSUMPTION_PARAMETERS,
  PARAMETER_BY_KEY,
  PARAMETER_KEYS,
  defaultParameterBounds,
} from './parameters-catalog';
import {
  RUN_CONTROL_LIMITS,
  applicableMilestones,
  type CiMethod,
  type ConditionalStratumKey,
  type ConditionalStratumResult,
  type KnockoutOutcome,
  type KnockoutScenarioId,
  type MilestoneProbability,
  type ParameterBounds,
  type ParameterDefinition,
  type ParameterDistribution,
  type ParameterKey,
  type PercentileSeries,
  type PrccDriver,
  type ScenarioConfig,
  type SummaryWire,
  type ThresholdCell,
  type ThresholdMapConfig,
  type ThresholdMapResult,
  type TornadoBar,
} from './types';

export const Z_95 = 1.6448536269514722;
const Z_975 = 1.959963984540054;

export const KNOCKOUT_SCENARIOS: ReadonlyArray<{
  id: KnockoutScenarioId;
  label: string;
  description: string;
}> = [
  { id: 'baseline', label: 'Baseline', description: 'Unmodified active priors.' },
  {
    id: 'ceiling',
    label: 'Theoretical ceiling',
    description: 'p = 1, α = 1, ρ = 0 for both pathways.',
  },
  {
    id: 'success_1',
    label: 'Both pathways deploy (p = 1)',
    description: 'Guaranteed deployment (s_desal = s_solar_food = 1).',
  },
  {
    id: 'alpha_1',
    label: 'Full AI attribution (α = 1)',
    description: '100% of both pathway benefits credited to AI.',
  },
  {
    id: 'flat_cost',
    label: 'Flat AI demand (g₁ = g₂ = 0)',
    description: 'Zero AI compute water growth after 2027.',
  },
  {
    id: 'no_delay',
    label: 'Zero lag & ramp (L = R = 0)',
    description: 'Immediate full-scale pathway deployment at year 1.',
  },
  {
    id: 'no_rebound',
    label: 'Zero rebound (ρ = 0)',
    description: 'No rebound offset eroding water gains.',
  },
  {
    id: 'solar_food_only',
    label: 'Solar-food only (p_desal = 0)',
    description: 'Desalination pathway disabled.',
  },
  {
    id: 'desal_only',
    label: 'Desalination only (p_solar_food = 0)',
    description: 'Solar-food pathway disabled.',
  },
];

const STRATUM_LABELS: Record<ConditionalStratumKey, string> = {
  solar_food: 'Solar food deployed',
  desal: 'Desalination deployed',
  both: 'Both deployed',
  any: 'Any pathway deployed',
};

/* ------------------------------------------------------------------ */
/* Pure Physical & Break-Even Equations (line-for-line model.py)      */
/* ------------------------------------------------------------------ */

export function calcCost(
  wDir: number,
  wInd: number,
  k: number,
  g1: number,
  G1: number,
  g2: number,
  t: number,
): number {
  return (wDir + k * wInd) * Math.pow(1 + g1, Math.min(t, G1)) * Math.pow(1 + g2, Math.max(t - G1, 0));
}

export function calcRamp(t: number, lag: number, ramp: number): number {
  if (ramp === 0) return t > lag ? 1.0 : 0.0;
  return Math.min(1.0, Math.max(0.0, (t - lag) / ramp));
}

export function calcBenefitDesal(
  s: number,
  alpha: number,
  D: number,
  theta: number,
  lag: number,
  ramp: number,
  rho: number,
  t: number,
): number {
  return s * alpha * (D * theta) * calcRamp(t, lag, ramp) * (1.0 - rho);
}

export function calcBenefitSolarFood(
  s: number,
  alpha: number,
  phi: number,
  A: number,
  r: number,
  lag: number,
  ramp: number,
  rho: number,
  t: number,
): number {
  return s * alpha * (phi * A * (1.0 - r)) * calcRamp(t, lag, ramp) * (1.0 - rho);
}

/**
 * Sustained break-even year (1-based) for net balance row at [offset, offset + horizon),
 * or -1 when not sustained through the final year (matches find_sustained_breakeven).
 */
export function classifySustainedBreakEven(
  balance: Float64Array,
  offset: number,
  horizon: number,
): number {
  let lastNegativeIdx = -1;
  for (let idx = offset + horizon - 1; idx >= offset; idx--) {
    if (balance[idx] < 0) {
      lastNegativeIdx = idx - offset;
      break;
    }
  }
  if (lastNegativeIdx === horizon - 1) return -1;
  return lastNegativeIdx + 2;
}

/* ------------------------------------------------------------------ */
/* Inverse CDF & Parameter Bound Helpers                              */
/* ------------------------------------------------------------------ */

export function sampleInverseCdf(
  distribution: ParameterDistribution,
  low: number,
  mode: number,
  high: number,
  u: number,
): number {
  if (distribution === 'fixed' || high === low) return mode;
  if (distribution === 'uniform') return low + u * (high - low);
  if (distribution === 'triangular') {
    const c = clamp((mode - low) / (high - low), 1e-9, 1 - 1e-9);
    if (u <= c) return low + (high - low) * Math.sqrt(u * c);
    return low + (high - low) * (1 - Math.sqrt((1 - u) * (1 - c)));
  }
  if (distribution === 'lognormal') {
    if (low <= 0 || high <= 0) {
      throw new Error(`lognormal requires strictly positive bounds (got ${low}, ${high})`);
    }
    const sigma = (Math.log(high) - Math.log(low)) / (2.0 * Z_95);
    const mu = (Math.log(high) + Math.log(low)) / 2.0;
    const uc = clamp(u, 1e-15, 1 - 1e-15);
    return Math.exp(mu + sigma * normalInvCDF(uc));
  }
  throw new Error(`Unsupported distribution '${distribution}'`);
}

/**
 * Shift a parameter's [low, mode, high] bounds cleanly when the user scrubs its
 * nominal value, snapping back to exact CSV bounds when returned to default mode.
 */
export function shiftParameterBounds(
  def: ParameterDefinition,
  current: ParameterBounds,
  nextNominal: number,
): ParameterBounds {
  if (def.locked || def.distribution === 'fixed') {
    return { low: def.low, mode: def.mode, high: def.high };
  }
  const clampedNominal = clamp(nextNominal, def.domainMin, def.domainMax);
  if (Math.abs(clampedNominal - def.mode) < 1e-12) {
    return { low: def.low, mode: def.mode, high: def.high };
  }
  const delta = clampedNominal - current.mode;
  const low = clamp(current.low + delta, def.domainMin, clampedNominal);
  const high = clamp(current.high + delta, clampedNominal, def.domainMax);
  return {
    low: Math.min(low, clampedNominal),
    mode: clampedNominal,
    high: Math.max(high, clampedNominal),
  };
}

export function sanitizeParameterBounds(
  def: ParameterDefinition,
  bounds: ParameterBounds | undefined,
): ParameterBounds {
  if (!bounds || def.locked || def.distribution === 'fixed') {
    return { low: def.low, mode: def.mode, high: def.high };
  }
  const low = clamp(Number.isFinite(bounds.low) ? bounds.low : def.low, def.domainMin, def.domainMax);
  const high = clamp(
    Number.isFinite(bounds.high) ? bounds.high : def.high,
    low,
    def.domainMax,
  );
  const mode = clamp(Number.isFinite(bounds.mode) ? bounds.mode : def.mode, low, high);
  return { low, mode, high };
}

export function sanitizeConfig(config: ScenarioConfig): ScenarioConfig {
  const parameters = {} as Record<ParameterKey, ParameterBounds>;
  for (const def of GLOBAL_CONSUMPTION_PARAMETERS) {
    parameters[def.name] = sanitizeParameterBounds(def, config.parameters?.[def.name]);
  }
  const horizon = Math.round(
    clamp(
      Number.isFinite(config.horizon) ? config.horizon : DEFAULT_CONFIG.horizon,
      RUN_CONTROL_LIMITS.horizon.min,
      RUN_CONTROL_LIMITS.horizon.max,
    ),
  );
  const nReplicates = Math.round(
    clamp(
      Number.isFinite(config.nReplicates) ? config.nReplicates : DEFAULT_CONFIG.nReplicates,
      RUN_CONTROL_LIMITS.nReplicates.min,
      RUN_CONTROL_LIMITS.nReplicates.max,
    ),
  );
  const minSim = Math.max(RUN_CONTROL_LIMITS.simulations.min, 2 * nReplicates);
  const simulations = Math.round(
    clamp(
      Number.isFinite(config.simulations) ? config.simulations : DEFAULT_CONFIG.simulations,
      minSim,
      RUN_CONTROL_LIMITS.simulations.max,
    ),
  );
  const seed = Math.round(
    clamp(
      Number.isFinite(config.seed) ? config.seed : DEFAULT_CONFIG.seed,
      RUN_CONTROL_LIMITS.seed.min,
      RUN_CONTROL_LIMITS.seed.max,
    ),
  );
  const samplingMethod = config.samplingMethod === 'iid_mc' ? 'iid_mc' : 'replicate_lhs';
  const threshold = sanitizeThresholdConfig(config.threshold, horizon);

  return {
    parameters,
    horizon,
    startYear: Number.isFinite(config.startYear) ? Math.round(config.startYear) : 2027,
    simulations,
    nReplicates,
    samplingMethod,
    seed,
    kSwitch: clamp(Number.isFinite(config.kSwitch) ? config.kSwitch : 0, 0, 1),
    threshold,
  };
}

function sanitizeThresholdConfig(
  raw: ThresholdMapConfig | undefined,
  maxHorizon: number,
): ThresholdMapConfig {
  const base = DEFAULT_CONFIG.threshold;
  const xKey = raw?.xKey && PARAMETER_BY_KEY[raw.xKey] ? raw.xKey : base.xKey;
  let yKey = raw?.yKey && PARAMETER_BY_KEY[raw.yKey] ? raw.yKey : base.yKey;
  if (yKey === xKey) {
    yKey = xKey === 'g_global' ? 'illustrative_blue_water_displacement_share' : 'g_global';
  }
  const horizon = Math.round(clamp(raw?.horizon ?? base.horizon, 5, maxHorizon));
  const grid = Math.round(clamp(raw?.grid ?? base.grid, 3, 21));
  const nPerCell = Math.round(clamp(raw?.nPerCell ?? base.nPerCell, 100, 5000));
  const conditional =
    raw?.conditional === 'solar_food' ||
    raw?.conditional === 'desal' ||
    raw?.conditional === 'both'
      ? raw.conditional
      : 'none';
  return { xKey, yKey, horizon, grid, nPerCell, conditional };
}

/* ------------------------------------------------------------------ */
/* Replicate-LHS & i.i.d. Sampling                                    */
/* ------------------------------------------------------------------ */

export function validateReplicateCounts(nSamples: number, nReplicates: number): number[] {
  if (nReplicates < 2) {
    throw new Error(`nReplicates must be at least 2 (got ${nReplicates})`);
  }
  if (nSamples < 2 * nReplicates) {
    throw new Error(`simulations (${nSamples}) must be at least 2 * nReplicates (${2 * nReplicates})`);
  }
  const base = Math.floor(nSamples / nReplicates);
  const rem = nSamples % nReplicates;
  return Array.from({ length: nReplicates }, (_, idx) => (idx < rem ? base + 1 : base));
}

export interface SampleWorkspace {
  simulations: number;
  nReplicates: number;
  repSizes: number[];
  repOffsets: number[];
  sampled: Record<ParameterKey, Float64Array>;
  sDesal: Float64Array;
  sSolarFood: Float64Array;
  uDesal: Float64Array;
  uSolarFood: Float64Array;
  replicateIds: Int32Array;
}

export function allocateSampleWorkspace(config: ScenarioConfig): SampleWorkspace {
  const n = config.simulations;
  const repSizes =
    config.samplingMethod === 'replicate_lhs'
      ? validateReplicateCounts(n, config.nReplicates)
      : [n];
  const repOffsets: number[] = [];
  let acc = 0;
  for (const sz of repSizes) {
    repOffsets.push(acc);
    acc += sz;
  }
  const sampled = {} as Record<ParameterKey, Float64Array>;
  for (const key of PARAMETER_KEYS) {
    sampled[key] = new Float64Array(n);
  }
  return {
    simulations: n,
    nReplicates: config.nReplicates,
    repSizes,
    repOffsets,
    sampled,
    sDesal: new Float64Array(n),
    sSolarFood: new Float64Array(n),
    uDesal: new Float64Array(n),
    uSolarFood: new Float64Array(n),
    replicateIds: new Int32Array(n),
  };
}

/**
 * Sample one replicate (or full i.i.d. block) into `workspace` at `[offset, offset + count)`.
 * Stratifies `PARAMETER_KEYS.length + 2` dimensions for randomized LHS.
 */
export function sampleWorkspaceBlock(
  config: ScenarioConfig,
  workspace: SampleWorkspace,
  blockIndex: number,
  scenarioIdx = 0,
): void {
  const count = workspace.repSizes[blockIndex];
  const offset = workspace.repOffsets[blockIndex];
  const rng = new FastPRNG(FastPRNG.deriveSeed(config.seed, scenarioIdx, blockIndex));
  const isLhs = config.samplingMethod === 'replicate_lhs';
  const perm = isLhs ? new Int32Array(count) : null;

  for (const def of GLOBAL_CONSUMPTION_PARAMETERS) {
    const bounds = config.parameters[def.name];
    const target = workspace.sampled[def.name];
    if (def.distribution === 'fixed' || bounds.high === bounds.low) {
      target.fill(bounds.mode, offset, offset + count);
      continue;
    }
    if (isLhs && perm) {
      for (let i = 0; i < count; i++) perm[i] = i;
      for (let i = count - 1; i > 0; i--) {
        const j = rng.nextInt(i + 1);
        const tmp = perm[i];
        perm[i] = perm[j];
        perm[j] = tmp;
      }
      for (let i = 0; i < count; i++) {
        const u = (perm[i] + rng.nextFloat()) / count;
        target[offset + i] = sampleInverseCdf(def.distribution, bounds.low, bounds.mode, bounds.high, u);
      }
    } else {
      for (let i = 0; i < count; i++) {
        const u = rng.nextFloat();
        target[offset + i] = sampleInverseCdf(def.distribution, bounds.low, bounds.mode, bounds.high, u);
      }
    }
  }

  // Two latent deployment uniforms: u_desal and u_solar_food
  const sampleUniformDim = (out: Float64Array): void => {
    if (isLhs && perm) {
      for (let i = 0; i < count; i++) perm[i] = i;
      for (let i = count - 1; i > 0; i--) {
        const j = rng.nextInt(i + 1);
        const tmp = perm[i];
        perm[i] = perm[j];
        perm[j] = tmp;
      }
      for (let i = 0; i < count; i++) {
        out[offset + i] = (perm[i] + rng.nextFloat()) / count;
      }
    } else {
      for (let i = 0; i < count; i++) {
        out[offset + i] = rng.nextFloat();
      }
    }
  };

  sampleUniformDim(workspace.uDesal);
  sampleUniformDim(workspace.uSolarFood);

  const pDesalArr = workspace.sampled.p_desal;
  const pFoodArr = workspace.sampled.p_solar_food;
  for (let i = 0; i < count; i++) {
    const idx = offset + i;
    workspace.sDesal[idx] = workspace.uDesal[idx] < pDesalArr[idx] ? 1 : 0;
    workspace.sSolarFood[idx] = workspace.uSolarFood[idx] < pFoodArr[idx] ? 1 : 0;
    workspace.replicateIds[idx] = blockIndex;
  }
}

/* ------------------------------------------------------------------ */
/* Simulation Matrices & Chunked Evaluation                           */
/* ------------------------------------------------------------------ */

export interface EngineMatrices {
  cost: Float64Array;
  benefit: Float64Array;
  balance: Float64Array;
  breakEvenYears: Int32Array;
  finalBalances: Float64Array;
  totalDesalBenefit: number;
  totalSolarFoodBenefit: number;
  simulations: number;
  horizon: number;
}

export function allocateMatrices(simulations: number, horizon: number): EngineMatrices {
  const cells = simulations * horizon;
  return {
    cost: new Float64Array(cells),
    benefit: new Float64Array(cells),
    balance: new Float64Array(cells),
    breakEvenYears: new Int32Array(simulations),
    finalBalances: new Float64Array(simulations),
    totalDesalBenefit: 0,
    totalSolarFoodBenefit: 0,
    simulations,
    horizon,
  };
}

export function evaluateWorkspaceRange(
  config: ScenarioConfig,
  workspace: SampleWorkspace,
  matrices: EngineMatrices,
  from: number,
  to: number,
): void {
  const { horizon } = matrices;
  const { sampled, sDesal, sSolarFood } = workspace;
  const k = 1.0; // global scenario combines Scope 1+2 in W_direct_global_consumption

  let desalSum = 0;
  let foodSum = 0;

  for (let sim = from; sim < to; sim++) {
    const wDir = sampled.W_direct_global_consumption[sim];
    const wInd = sampled.W_indirect_global_consumption[sim];
    const g1 = sampled.g_global[sim];
    const G1 = sampled.G_global[sim];
    const g2 = sampled.g2_global[sim];

    const sd = sDesal[sim];
    const aD = sampled.alpha_desal[sim];
    const D = sampled.D_desal[sim];
    const theta = sampled.theta_desal[sim];
    const lD = sampled.L_desal[sim];
    const rD = sampled.R_desal[sim];
    const rhoD = sampled.rho_desal[sim];

    const sf = sSolarFood[sim];
    const aF = sampled.alpha_solar_food[sim];
    const phi = sampled.illustrative_blue_water_displacement_share[sim];
    const A = sampled.A_solar_food_consumption[sim];
    const r = sampled.r_solar_food_consumption[sim];
    const lF = sampled.L_solar_food[sim];
    const rF = sampled.R_solar_food[sim];
    const rhoF = sampled.rho_solar_food[sim];

    const desalScale = sd * aD * (D * theta) * (1.0 - rhoD);
    const foodScale = sf * aF * (phi * A * (1.0 - r)) * (1.0 - rhoF);
    const baseCost = wDir + k * wInd;

    let cumNet = 0;
    const offset = sim * horizon;

    for (let year = 1; year <= horizon; year++) {
      const c =
        baseCost *
        Math.pow(1.0 + g1, Math.min(year, G1)) *
        Math.pow(1.0 + g2, Math.max(year - G1, 0));
      const bd = desalScale * calcRamp(year, lD, rD);
      const bf = foodScale * calcRamp(year, lF, rF);
      const totB = bd + bf;
      cumNet += totB - c;

      desalSum += bd;
      foodSum += bf;

      const idx = offset + year - 1;
      matrices.cost[idx] = c;
      matrices.benefit[idx] = totB;
      matrices.balance[idx] = cumNet;
    }

    matrices.finalBalances[sim] = cumNet;
    matrices.breakEvenYears[sim] = classifySustainedBreakEven(matrices.balance, offset, horizon);
  }

  matrices.totalDesalBenefit += desalSum;
  matrices.totalSolarFoodBenefit += foodSum;
}

/* ------------------------------------------------------------------ */
/* Summary, Interval Estimation, & Conditional Strata                 */
/* ------------------------------------------------------------------ */

export interface ExtractionBuffers {
  column: Float64Array;
  intScratch: Int32Array;
}

export function allocateExtraction(simulations: number): ExtractionBuffers {
  return {
    column: new Float64Array(simulations),
    intScratch: new Int32Array(simulations),
  };
}

function intervalForIndicator(
  indicator: Float64Array,
  count: number,
  config: ScenarioConfig,
  replicateIds: Int32Array,
): { probability: number; se: number | null; ciLow: number; ciHigh: number } {
  const n = indicator.length;
  if (config.samplingMethod === 'replicate_lhs') {
    const k = config.nReplicates;
    const repSums = new Float64Array(k);
    const repCounts = new Int32Array(k);
    for (let i = 0; i < n; i++) {
      const r = replicateIds[i];
      repSums[r] += indicator[i];
      repCounts[r]++;
    }
    const repMeans: number[] = [];
    for (let r = 0; r < k; r++) {
      if (repCounts[r] > 0) repMeans.push(repSums[r] / repCounts[r]);
    }
    const est = replicateTInterval(repMeans, 0, 1);
    return {
      probability: est.mean,
      se: count === 0 || count === n ? null : est.se,
      ciLow: est.ciLow,
      ciHigh: est.ciHigh,
    };
  }
  const p = count / n;
  const { ciLow, ciHigh } = wilsonInterval(count, n, config.samplingMethod);
  return {
    probability: p,
    se: count > 0 && count < n ? Math.sqrt((p * (1 - p)) / n) : null,
    ciLow,
    ciHigh,
  };
}

export function summarizeMatrices(
  matrices: EngineMatrices,
  workspace: SampleWorkspace,
  config: ScenarioConfig,
  buffers: ExtractionBuffers,
): SummaryWire {
  const { simulations, horizon } = matrices;
  const { column, intScratch } = buffers;

  const pack = (matrix: Float64Array): Float64Array => {
    const packed = new Float64Array(5 * horizon);
    const activeColumn = column.subarray(0, simulations);
    for (let year = 0; year < horizon; year++) {
      copyColumn(matrix, simulations, horizon, year, column);
      activeColumn.sort();
      const band = bandOfSorted(activeColumn, simulations);
      packed[year] = band.p5;
      packed[horizon + year] = band.p25;
      packed[2 * horizon + year] = band.median;
      packed[3 * horizon + year] = band.p75;
      packed[4 * horizon + year] = band.p95;
    }
    return packed;
  };

  const breakEvenYearCounts = new Int32Array(horizon);
  let neverCount = 0;
  let reachedCount = 0;
  for (let sim = 0; sim < simulations; sim++) {
    const year = matrices.breakEvenYears[sim];
    if (year <= 0) {
      neverCount++;
    } else {
      breakEvenYearCounts[year - 1]++;
      intScratch[reachedCount++] = year;
    }
  }

  const medianBreakEvenYear =
    reachedCount > 0 ? quantileOfInt32(intScratch, reachedCount, 0.5, intScratch) : null;
  const beYearP5 =
    reachedCount > 0 ? quantileOfInt32(intScratch, reachedCount, 0.05, intScratch) : null;
  const beYearP95 =
    reachedCount > 0 ? quantileOfInt32(intScratch, reachedCount, 0.95, intScratch) : null;

  const indicator = new Float64Array(simulations);
  const milestoneList = applicableMilestones(horizon);
  const milestones: MilestoneProbability[] = milestoneList.map((m) => {
    let count = 0;
    for (let sim = 0; sim < simulations; sim++) {
      const y = matrices.breakEvenYears[sim];
      const hit = y > 0 && y <= m ? 1 : 0;
      indicator[sim] = hit;
      count += hit;
    }
    const stats = intervalForIndicator(indicator, count, config, workspace.replicateIds);
    return {
      horizon: m,
      calendarYear: config.startYear + m,
      probability: stats.probability,
      se: stats.se,
      ciLow: stats.ciLow,
      ciHigh: stats.ciHigh,
      count,
    };
  });

  for (let sim = 0; sim < simulations; sim++) {
    indicator[sim] = matrices.breakEvenYears[sim] <= 0 ? 1 : 0;
  }
  const neverStats = intervalForIndicator(indicator, neverCount, config, workspace.replicateIds);

  const costQuantiles = pack(matrices.cost);
  const benefitQuantiles = pack(matrices.benefit);
  const balanceQuantiles = pack(matrices.balance);
  const last = horizon - 1;
  const sumBenefits = matrices.totalDesalBenefit + matrices.totalSolarFoodBenefit;

  return {
    years: Int32Array.from({ length: horizon }, (_, i) => i + 1),
    costQuantiles,
    benefitQuantiles,
    balanceQuantiles,
    breakEvenYearCounts,
    neverCount,
    milestones,
    neverProbability: neverStats.probability,
    neverCiLow: neverStats.ciLow,
    neverCiHigh: neverStats.ciHigh,
    neverSe: neverStats.se,
    medianBreakEvenYear,
    beYearP5,
    beYearP95,
    finalMedianBalance: balanceQuantiles[2 * horizon + last],
    finalMedianCost: costQuantiles[2 * horizon + last],
    finalMedianBenefit: benefitQuantiles[2 * horizon + last],
    shareDesalBenefit: sumBenefits > 0 ? matrices.totalDesalBenefit / sumBenefits : 0,
    shareSolarFoodBenefit: sumBenefits > 0 ? matrices.totalSolarFoodBenefit / sumBenefits : 0,
  };
}

export function unpackQuantiles(packed: Float64Array, horizon: number): PercentileSeries {
  const slice = (row: number): number[] =>
    Array.from(packed.subarray(row * horizon, (row + 1) * horizon));
  return {
    p5: slice(0),
    p25: slice(1),
    median: slice(2),
    p75: slice(3),
    p95: slice(4),
  };
}

/**
 * Compute break-even statistics restricted to each conditional deployment stratum
 * (`solar_food`, `desal`, `both`, `any`), sorting only active subarray subsets [0, count).
 */
export function computeConditionalStrata(
  breakEvenYears: Int32Array,
  workspace: SampleWorkspace,
  config: ScenarioConfig,
  buffers: ExtractionBuffers,
): ConditionalStratumResult[] {
  const n = workspace.simulations;
  const milestoneHorizons = applicableMilestones(config.horizon);
  const strataKeys: ConditionalStratumKey[] = ['solar_food', 'desal', 'both', 'any'];
  const results: ConditionalStratumResult[] = [];

  for (const pathway of strataKeys) {
    let nDeployed = 0;
    let neverCount = 0;
    let brokeCount = 0;

    for (let sim = 0; sim < n; sim++) {
      const sd = workspace.sDesal[sim] === 1;
      const sf = workspace.sSolarFood[sim] === 1;
      const active =
        pathway === 'solar_food'
          ? sf
          : pathway === 'desal'
            ? sd
            : pathway === 'both'
              ? sd && sf
              : sd || sf;
      if (!active) continue;

      nDeployed++;
      const y = breakEvenYears[sim];
      if (y <= 0) {
        neverCount++;
      } else {
        buffers.intScratch[brokeCount++] = y;
      }
    }

    // Sort only [0, brokeCount) so trailing buffer elements never contaminate percentiles.
    const beYearMedian =
      brokeCount > 0 ? quantileOfInt32(buffers.intScratch, brokeCount, 0.5, buffers.intScratch) : null;
    const beYearP5 =
      brokeCount > 0 ? quantileOfInt32(buffers.intScratch, brokeCount, 0.05, buffers.intScratch) : null;
    const beYearP95 =
      brokeCount > 0 ? quantileOfInt32(buffers.intScratch, brokeCount, 0.95, buffers.intScratch) : null;

    let nEmptyReplicates = 0;
    const milestones: MilestoneProbability[] = [];
    let pNever = NaN;
    let ciLowNever = NaN;
    let ciHighNever = NaN;

    if (config.samplingMethod === 'replicate_lhs') {
      const k = config.nReplicates;
      const repTotal = new Int32Array(k);
      for (let sim = 0; sim < n; sim++) {
        const sd = workspace.sDesal[sim] === 1;
        const sf = workspace.sSolarFood[sim] === 1;
        const active =
          pathway === 'solar_food'
            ? sf
            : pathway === 'desal'
              ? sd
              : pathway === 'both'
                ? sd && sf
                : sd || sf;
        if (active) repTotal[workspace.replicateIds[sim]]++;
      }
      let nonEmptyCount = 0;
      for (let r = 0; r < k; r++) {
        if (repTotal[r] > 0) nonEmptyCount++;
        else nEmptyReplicates++;
      }

      for (const h of milestoneHorizons) {
        const repHits = new Int32Array(k);
        let count = 0;
        for (let sim = 0; sim < n; sim++) {
          const sd = workspace.sDesal[sim] === 1;
          const sf = workspace.sSolarFood[sim] === 1;
          const active =
            pathway === 'solar_food'
              ? sf
              : pathway === 'desal'
                ? sd
                : pathway === 'both'
                  ? sd && sf
                  : sd || sf;
          if (!active) continue;
          const y = breakEvenYears[sim];
          if (y > 0 && y <= h) {
            count++;
            repHits[workspace.replicateIds[sim]]++;
          }
        }
        if (nonEmptyCount >= 2) {
          const pHats: number[] = [];
          for (let r = 0; r < k; r++) {
            if (repTotal[r] > 0) pHats.push(repHits[r] / repTotal[r]);
          }
          const est = replicateTInterval(pHats, 0, 1);
          milestones.push({
            horizon: h,
            calendarYear: config.startYear + h,
            probability: est.mean,
            se: est.se,
            ciLow: est.ciLow,
            ciHigh: est.ciHigh,
            count,
          });
        } else {
          milestones.push({
            horizon: h,
            calendarYear: config.startYear + h,
            probability: nDeployed > 0 ? count / nDeployed : NaN,
            se: null,
            ciLow: NaN,
            ciHigh: NaN,
            count,
          });
        }
      }

      if (nonEmptyCount >= 2) {
        const repNever = new Int32Array(k);
        for (let sim = 0; sim < n; sim++) {
          const sd = workspace.sDesal[sim] === 1;
          const sf = workspace.sSolarFood[sim] === 1;
          const active =
            pathway === 'solar_food'
              ? sf
              : pathway === 'desal'
                ? sd
                : pathway === 'both'
                  ? sd && sf
                  : sd || sf;
          if (active && breakEvenYears[sim] <= 0) {
            repNever[workspace.replicateIds[sim]]++;
          }
        }
        const neverHats: number[] = [];
        for (let r = 0; r < k; r++) {
          if (repTotal[r] > 0) neverHats.push(repNever[r] / repTotal[r]);
        }
        const nEst = replicateTInterval(neverHats, 0, 1);
        pNever = nEst.mean;
        ciLowNever = nEst.ciLow;
        ciHighNever = nEst.ciHigh;
      } else {
        pNever = nDeployed > 0 ? neverCount / nDeployed : NaN;
      }
    } else {
      for (const h of milestoneHorizons) {
        let count = 0;
        for (let sim = 0; sim < n; sim++) {
          const sd = workspace.sDesal[sim] === 1;
          const sf = workspace.sSolarFood[sim] === 1;
          const active =
            pathway === 'solar_food'
              ? sf
              : pathway === 'desal'
                ? sd
                : pathway === 'both'
                  ? sd && sf
                  : sd || sf;
          if (!active) continue;
          const y = breakEvenYears[sim];
          if (y > 0 && y <= h) count++;
        }
        if (nDeployed > 0) {
          const p = count / nDeployed;
          const { ciLow, ciHigh } = wilsonInterval(count, nDeployed, config.samplingMethod);
          milestones.push({
            horizon: h,
            calendarYear: config.startYear + h,
            probability: p,
            se: Math.sqrt((p * (1 - p)) / nDeployed),
            ciLow,
            ciHigh,
            count,
          });
        } else {
          milestones.push({
            horizon: h,
            calendarYear: config.startYear + h,
            probability: NaN,
            se: null,
            ciLow: NaN,
            ciHigh: NaN,
            count: 0,
          });
        }
      }
      if (nDeployed > 0) {
        pNever = neverCount / nDeployed;
        const w = wilsonInterval(neverCount, nDeployed, config.samplingMethod);
        ciLowNever = w.ciLow;
        ciHighNever = w.ciHigh;
      }
    }

    results.push({
      pathway,
      label: STRATUM_LABELS[pathway],
      nDeployed,
      pDeploy: nDeployed / n,
      nEmptyReplicates,
      milestones,
      pNever,
      ciLowNever,
      ciHighNever,
      beYearMedian,
      beYearP5,
      beYearP95,
    });
  }

  return results;
}

/* ------------------------------------------------------------------ */
/* Paired CRN Knockouts                                               */
/* ------------------------------------------------------------------ */

export function evaluateSingleKnockout(
  scenarioId: KnockoutScenarioId,
  label: string,
  description: string,
  config: ScenarioConfig,
  workspace: SampleWorkspace,
  baselineBreakEvenYears: Int32Array,
  buffers: ExtractionBuffers,
): KnockoutOutcome {
  const n = workspace.simulations;
  const horizon = config.horizon;
  const koBeYears = new Int32Array(n);
  const koFinalBalances = buffers.column.subarray(0, n);
  const traj = new Float64Array(horizon);
  const { sampled, sDesal, sSolarFood } = workspace;

  const isAlpha1 = scenarioId === 'alpha_1' || scenarioId === 'ceiling';
  const isSuccess1 = scenarioId === 'success_1' || scenarioId === 'ceiling';
  const isNoRebound = scenarioId === 'no_rebound' || scenarioId === 'ceiling';
  const isNoDelay = scenarioId === 'no_delay';
  const isFlatCost = scenarioId === 'flat_cost';
  const isDesalOnly = scenarioId === 'desal_only';
  const isFoodOnly = scenarioId === 'solar_food_only';

  let reachedCount = 0;
  let neverCount = 0;

  for (let sim = 0; sim < n; sim++) {
    const wDir = sampled.W_direct_global_consumption[sim];
    const wInd = sampled.W_indirect_global_consumption[sim];
    const g1 = isFlatCost ? 0 : sampled.g_global[sim];
    const G1 = sampled.G_global[sim];
    const g2 = isFlatCost ? 0 : sampled.g2_global[sim];

    const sd = isSuccess1 ? 1 : isFoodOnly ? 0 : sDesal[sim];
    const aD = isAlpha1 ? 1 : sampled.alpha_desal[sim];
    const D = sampled.D_desal[sim];
    const theta = sampled.theta_desal[sim];
    const lD = isNoDelay ? 0 : sampled.L_desal[sim];
    const rD = isNoDelay ? 0 : sampled.R_desal[sim];
    const rhoD = isNoRebound ? 0 : sampled.rho_desal[sim];

    const sf = isSuccess1 ? 1 : isDesalOnly ? 0 : sSolarFood[sim];
    const aF = isAlpha1 ? 1 : sampled.alpha_solar_food[sim];
    const phi = sampled.illustrative_blue_water_displacement_share[sim];
    const A = sampled.A_solar_food_consumption[sim];
    const r = sampled.r_solar_food_consumption[sim];
    const lF = isNoDelay ? 0 : sampled.L_solar_food[sim];
    const rF = isNoDelay ? 0 : sampled.R_solar_food[sim];
    const rhoF = isNoRebound ? 0 : sampled.rho_solar_food[sim];

    const desalScale = sd * aD * (D * theta) * (1.0 - rhoD);
    const foodScale = sf * aF * (phi * A * (1.0 - r)) * (1.0 - rhoF);
    const baseCost = wDir + wInd;

    let cumNet = 0;
    for (let year = 1; year <= horizon; year++) {
      const c =
        baseCost *
        Math.pow(1.0 + g1, Math.min(year, G1)) *
        Math.pow(1.0 + g2, Math.max(year - G1, 0));
      const bd = desalScale * calcRamp(year, lD, rD);
      const bf = foodScale * calcRamp(year, lF, rF);
      cumNet += bd + bf - c;
      traj[year - 1] = cumNet;
    }

    koFinalBalances[sim] = cumNet;
    const be = classifySustainedBreakEven(traj, 0, horizon);
    koBeYears[sim] = be;
    if (be <= 0) {
      neverCount++;
    } else {
      buffers.intScratch[reachedCount++] = be;
    }
  }

  const beYearMedian =
    reachedCount > 0 ? quantileOfInt32(buffers.intScratch, reachedCount, 0.5, buffers.intScratch) : null;

  koFinalBalances.sort();
  const nTP50 = bandOfSorted(koFinalBalances, n).median;

  const milestoneHorizons = applicableMilestones(horizon);
  const koInd = new Float64Array(n);
  const milestones: MilestoneProbability[] = [];
  const pairedDiffs: KnockoutOutcome['pairedDiffs'] = {};

  for (const h of milestoneHorizons) {
    let count = 0;
    for (let sim = 0; sim < n; sim++) {
      const hit = koBeYears[sim] > 0 && koBeYears[sim] <= h ? 1 : 0;
      koInd[sim] = hit;
      count += hit;
    }
    const stats = intervalForIndicator(koInd, count, config, workspace.replicateIds);
    milestones.push({
      horizon: h,
      calendarYear: config.startYear + h,
      probability: stats.probability,
      se: stats.se,
      ciLow: stats.ciLow,
      ciHigh: stats.ciHigh,
      count,
    });

    // Paired difference: baseline - knockout
    if (config.samplingMethod === 'replicate_lhs') {
      const k = config.nReplicates;
      const baseHits = new Int32Array(k);
      const koHits = new Int32Array(k);
      const repCounts = new Int32Array(k);
      for (let sim = 0; sim < n; sim++) {
        const rep = workspace.replicateIds[sim];
        repCounts[rep]++;
        if (baselineBreakEvenYears[sim] > 0 && baselineBreakEvenYears[sim] <= h) baseHits[rep]++;
        if (koBeYears[sim] > 0 && koBeYears[sim] <= h) koHits[rep]++;
      }
      const deltas: number[] = [];
      for (let r = 0; r < k; r++) {
        if (repCounts[r] > 0) {
          deltas.push(baseHits[r] / repCounts[r] - koHits[r] / repCounts[r]);
        }
      }
      pairedDiffs[h] = replicateTInterval(deltas, -1, 1);
    } else {
      let sum = 0;
      const diffs = new Float64Array(n);
      for (let sim = 0; sim < n; sim++) {
        const b = baselineBreakEvenYears[sim] > 0 && baselineBreakEvenYears[sim] <= h ? 1 : 0;
        const kHit = koBeYears[sim] > 0 && koBeYears[sim] <= h ? 1 : 0;
        const d = b - kHit;
        diffs[sim] = d;
        sum += d;
      }
      const mean = sum / n;
      let ss = 0;
      for (let sim = 0; sim < n; sim++) {
        const d = diffs[sim] - mean;
        ss += d * d;
      }
      const se = n > 1 ? Math.sqrt(ss / (n - 1) / n) : 0;
      pairedDiffs[h] = {
        mean,
        se,
        ciLow: clamp(mean - Z_975 * se, -1, 1),
        ciHigh: clamp(mean + Z_975 * se, -1, 1),
      };
    }
  }

  for (let sim = 0; sim < n; sim++) {
    koInd[sim] = koBeYears[sim] <= 0 ? 1 : 0;
  }
  const neverStats = intervalForIndicator(koInd, neverCount, config, workspace.replicateIds);

  return {
    scenario: scenarioId,
    label,
    description,
    milestones,
    pairedDiffs,
    pNever: neverStats.probability,
    ciLowNever: neverStats.ciLow,
    ciHighNever: neverStats.ciHigh,
    beYearMedian,
    nTP50,
  };
}

export function runKnockoutsSync(
  config: ScenarioConfig,
  workspace: SampleWorkspace,
  baselineBreakEvenYears: Int32Array,
  buffers: ExtractionBuffers,
): KnockoutOutcome[] {
  return KNOCKOUT_SCENARIOS.map((entry) =>
    evaluateSingleKnockout(
      entry.id,
      entry.label,
      entry.description,
      config,
      workspace,
      baselineBreakEvenYears,
      buffers,
    ),
  );
}

/* ------------------------------------------------------------------ */
/* PRCC Sensitivity Drivers & Deterministic OAT Tornado               */
/* ------------------------------------------------------------------ */

export function computeSensitivityAnalysis(
  workspace: SampleWorkspace,
  breakEvenYears: Int32Array,
  finalBalances: Float64Array,
  config: ScenarioConfig,
): { prcc: PrccDriver[]; tornado: TornadoBar[] } {
  const n = workspace.simulations;
  const horizon = config.horizon;

  const continuousPredictors = PARAMETER_KEYS.map((key) => ({
    key,
    values: workspace.sampled[key],
  }));

  const prccNtMap = computePrccMap(continuousPredictors, finalBalances);

  const beYearsCoded = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    beYearsCoded[i] = breakEvenYears[i] > 0 ? breakEvenYears[i] : horizon + 1;
  }
  const allPredictors = [
    ...continuousPredictors,
    { key: 's_desal', values: workspace.sDesal },
    { key: 's_solar_food', values: workspace.sSolarFood },
  ];
  const prccBeMap = computePrccMap(allPredictors, beYearsCoded);

  // Conditional on solar_food deployment (s_solar_food === 1)
  let sfCount = 0;
  for (let i = 0; i < n; i++) {
    if (workspace.sSolarFood[i] === 1) sfCount++;
  }
  let prccGivenSfMap = new Map<string, number>();
  if (sfCount >= 3) {
    const condPredictors = allPredictors
      .filter((p) => p.key !== 's_solar_food' && p.key !== 'p_solar_food')
      .map((p) => {
        const sub = new Float64Array(sfCount);
        let idx = 0;
        for (let i = 0; i < n; i++) {
          if (workspace.sSolarFood[i] === 1) sub[idx++] = p.values[i];
        }
        return { key: p.key, values: sub };
      });
    const condTarget = new Float64Array(sfCount);
    let idx = 0;
    for (let i = 0; i < n; i++) {
      if (workspace.sSolarFood[i] === 1) condTarget[idx++] = beYearsCoded[i];
    }
    prccGivenSfMap = computePrccMap(condPredictors, condTarget);
  }

  const prcc: PrccDriver[] = [];
  for (const def of GLOBAL_CONSUMPTION_PARAMETERS) {
    const val = prccNtMap.get(def.name);
    if (val === undefined) continue;
    const absPrcc = Number.isFinite(val) ? Math.abs(val) : null;
    const rawBe = prccBeMap.get(def.name);
    const absCorrBe = rawBe !== undefined && Number.isFinite(rawBe) ? Math.abs(rawBe) : null;
    const rawSf = prccGivenSfMap.get(def.name);
    const absCorrSf = rawSf !== undefined && Number.isFinite(rawSf) ? Math.abs(rawSf) : null;

    prcc.push({
      parameter: def.name,
      label: def.label,
      prcc: Number.isFinite(val) ? val : null,
      absPrcc,
      absCorrBreakeven: absCorrBe,
      absCorrBreakevenGivenSolarFood: absCorrSf,
      status: def.status,
      confidence: def.confidence,
      dominanceWarning: absPrcc !== null && absPrcc > 0.85,
      breakevenDominanceWarning: absCorrBe !== null && absCorrBe > 0.85,
    });
  }

  for (const depKey of ['s_desal', 's_solar_food'] as const) {
    const rawBe = prccBeMap.get(depKey);
    const absCorrBe = rawBe !== undefined && Number.isFinite(rawBe) ? Math.abs(rawBe) : null;
    const rawSf = prccGivenSfMap.get(depKey);
    const absCorrSf = rawSf !== undefined && Number.isFinite(rawSf) ? Math.abs(rawSf) : null;
    prcc.push({
      parameter: depKey,
      label: depKey === 's_desal' ? 'Desalination deployed (s_desal)' : 'Solar food deployed (s_solar_food)',
      prcc: null,
      absPrcc: null,
      absCorrBreakeven: absCorrBe,
      absCorrBreakevenGivenSolarFood: absCorrSf,
      status: 'deployment',
      confidence: '',
      dominanceWarning: false,
      breakevenDominanceWarning: absCorrBe !== null && absCorrBe > 0.85,
    });
  }

  prcc.sort((a, b) => (b.absPrcc ?? -1) - (a.absPrcc ?? -1));

  // Deterministic OAT Tornado (matches compute_tornado in simulate.py)
  const tornado = computeDeterministicTornado(config);
  return { prcc, tornado };
}

export function computeDeterministicTornado(config: ScenarioConfig): TornadoBar[] {
  const bVals = {} as Record<ParameterKey, number>;
  for (const def of GLOBAL_CONSUMPTION_PARAMETERS) {
    const b = config.parameters[def.name];
    if (def.distribution === 'uniform') {
      bVals[def.name] = (b.low + b.high) / 2.0;
    } else if (def.distribution === 'lognormal') {
      bVals[def.name] = Math.sqrt(b.low * b.high);
    } else {
      bVals[def.name] = b.mode;
    }
  }

  const evalNetFinal = (vals: Record<ParameterKey, number>): number => {
    let cum = 0;
    for (let t = 1; t <= config.horizon; t++) {
      const c = calcCost(
        vals.W_direct_global_consumption,
        vals.W_indirect_global_consumption,
        1.0,
        vals.g_global,
        vals.G_global,
        vals.g2_global,
        t,
      );
      const bd = calcBenefitDesal(
        vals.p_desal,
        vals.alpha_desal,
        vals.D_desal,
        vals.theta_desal,
        vals.L_desal,
        vals.R_desal,
        vals.rho_desal,
        t,
      );
      const bf = calcBenefitSolarFood(
        vals.p_solar_food,
        vals.alpha_solar_food,
        vals.illustrative_blue_water_displacement_share,
        vals.A_solar_food_consumption,
        vals.r_solar_food_consumption,
        vals.L_solar_food,
        vals.R_solar_food,
        vals.rho_solar_food,
        t,
      );
      cum += bd + bf - c;
    }
    return cum;
  };

  const base = evalNetFinal(bVals);
  const bars: TornadoBar[] = [];
  for (const def of GLOBAL_CONSUMPTION_PARAMETERS) {
    const bounds = config.parameters[def.name];
    const valLow = evalNetFinal({ ...bVals, [def.name]: bounds.low });
    const valHigh = evalNetFinal({ ...bVals, [def.name]: bounds.high });
    bars.push({
      parameter: def.name,
      label: def.label,
      base,
      valLow,
      valHigh,
      swing: Math.abs(valHigh - valLow),
      lowInput: bounds.low,
      highInput: bounds.high,
    });
  }
  bars.sort((a, b) => b.swing - a.swing);
  return bars;
}

/* ------------------------------------------------------------------ */
/* 2D Threshold-Map Probability Resampling (matches compute_threshold_map) */
/* ------------------------------------------------------------------ */

export function validateThresholdAxes(
  xKey: ParameterKey,
  yKey: ParameterKey,
  conditional: ThresholdMapConfig['conditional'],
): void {
  if (
    (xKey === 'p_desal' || yKey === 'p_desal') &&
    (conditional === 'desal' || conditional === 'both')
  ) {
    throw new Error(
      `Contradictory settings: cannot sweep 'p_desal' as a threshold axis while conditional='${conditional}' forces desalination deployment to 1.0.`,
    );
  }
  if (
    (xKey === 'p_solar_food' || yKey === 'p_solar_food') &&
    (conditional === 'solar_food' || conditional === 'both')
  ) {
    throw new Error(
      `Contradictory settings: cannot sweep 'p_solar_food' as a threshold axis while conditional='${conditional}' forces solar_food deployment to 1.0.`,
    );
  }
}

export function evaluateThresholdCell(
  config: ScenarioConfig,
  baseWorkspace: SampleWorkspace,
  xKey: ParameterKey,
  yKey: ParameterKey,
  xVal: number,
  yVal: number,
  horizon: number,
  evalHorizon: number,
  conditional: ThresholdMapConfig['conditional'],
  trajBuffer: Float64Array,
  indicatorBuffer: Float64Array,
): ThresholdCell {
  const n = baseWorkspace.simulations;
  const { sampled, uDesal, uSolarFood } = baseWorkspace;
  const forceDesal = conditional === 'desal' || conditional === 'both';
  const forceFood = conditional === 'solar_food' || conditional === 'both';
  const xIsPDesal = xKey === 'p_desal';
  const yIsPDesal = yKey === 'p_desal';
  const xIsPFood = xKey === 'p_solar_food';
  const yIsPFood = yKey === 'p_solar_food';

  let count = 0;

  for (let sim = 0; sim < n; sim++) {
    const val = (key: ParameterKey): number => {
      if (key === xKey) return xVal;
      if (key === yKey) return yVal;
      return sampled[key][sim];
    };

    const pDesal = forceDesal ? 1.0 : val('p_desal');
    const pFood = forceFood ? 1.0 : val('p_solar_food');

    const sd = forceDesal
      ? 1
      : xIsPDesal || yIsPDesal
        ? uDesal[sim] < pDesal
          ? 1
          : 0
        : baseWorkspace.sDesal[sim];
    const sf = forceFood
      ? 1
      : xIsPFood || yIsPFood
        ? uSolarFood[sim] < pFood
          ? 1
          : 0
        : baseWorkspace.sSolarFood[sim];

    const wDir = val('W_direct_global_consumption');
    const wInd = val('W_indirect_global_consumption');
    const g1 = val('g_global');
    const G1 = val('G_global');
    const g2 = val('g2_global');

    const aD = val('alpha_desal');
    const D = val('D_desal');
    const theta = val('theta_desal');
    const lD = val('L_desal');
    const rD = val('R_desal');
    const rhoD = val('rho_desal');

    const aF = val('alpha_solar_food');
    const phi = val('illustrative_blue_water_displacement_share');
    const A = val('A_solar_food_consumption');
    const r = val('r_solar_food_consumption');
    const lF = val('L_solar_food');
    const rF = val('R_solar_food');
    const rhoF = val('rho_solar_food');

    const desalScale = sd * aD * (D * theta) * (1.0 - rhoD);
    const foodScale = sf * aF * (phi * A * (1.0 - r)) * (1.0 - rhoF);
    const baseCost = wDir + wInd;

    let cumNet = 0;
    for (let year = 1; year <= evalHorizon; year++) {
      const c =
        baseCost *
        Math.pow(1.0 + g1, Math.min(year, G1)) *
        Math.pow(1.0 + g2, Math.max(year - G1, 0));
      const bd = desalScale * calcRamp(year, lD, rD);
      const bf = foodScale * calcRamp(year, lF, rF);
      cumNet += bd + bf - c;
      trajBuffer[year - 1] = cumNet;
    }

    const be = classifySustainedBreakEven(trajBuffer, 0, evalHorizon);
    const hit = be > 0 && be <= horizon ? 1 : 0;
    indicatorBuffer[sim] = hit;
    count += hit;
  }

  const cellConfig: ScenarioConfig = {
    ...config,
    simulations: n,
  };
  const stats = intervalForIndicator(indicatorBuffer, count, cellConfig, baseWorkspace.replicateIds);
  return {
    x: xVal,
    y: yVal,
    p: stats.probability,
    se: stats.se,
    ciLow: stats.ciLow,
    ciHigh: stats.ciHigh,
  };
}

export function buildThresholdAxes(
  config: ScenarioConfig,
  xKey: ParameterKey,
  yKey: ParameterKey,
  grid: number,
): { xValues: number[]; yValues: number[] } {
  const linspace = (lo: number, hi: number, count: number): number[] => {
    if (count === 1) return [lo];
    const step = (hi - lo) / (count - 1);
    return Array.from({ length: count }, (_, i) => (i === count - 1 ? hi : lo + i * step));
  };
  const rangeOf = (key: ParameterKey): [number, number] => {
    const def = PARAMETER_BY_KEY[key];
    const b = config.parameters[key];
    if (def.distribution === 'fixed' || b.high === b.low) return [b.mode, b.mode];
    return [
      sampleInverseCdf(def.distribution, b.low, b.mode, b.high, 0.05),
      sampleInverseCdf(def.distribution, b.low, b.mode, b.high, 0.95),
    ];
  };
  const [xLo, xHi] = rangeOf(xKey);
  const [yLo, yHi] = rangeOf(yKey);
  return {
    xValues: linspace(xLo, xHi, grid),
    yValues: linspace(yLo, yHi, grid),
  };
}

export function computeThresholdMapSync(config: ScenarioConfig): ThresholdMapResult {
  const { xKey, yKey, horizon, grid, nPerCell, conditional } = config.threshold;
  const evalHorizon = Math.max(horizon, config.horizon);
  validateThresholdAxes(xKey, yKey, conditional);

  const cellConfig: ScenarioConfig = {
    ...config,
    simulations: nPerCell,
    nReplicates: Math.min(config.nReplicates, Math.max(2, Math.floor(nPerCell / 2))),
  };
  const baseWorkspace = allocateSampleWorkspace(cellConfig);
  for (let block = 0; block < baseWorkspace.repSizes.length; block++) {
    sampleWorkspaceBlock(cellConfig, baseWorkspace, block, 17);
  }

  const { xValues, yValues } = buildThresholdAxes(config, xKey, yKey, grid);
  const trajBuffer = new Float64Array(evalHorizon);
  const indicatorBuffer = new Float64Array(nPerCell);
  const cells: ThresholdCell[] = [];

  for (const xVal of xValues) {
    for (const yVal of yValues) {
      cells.push(
        evaluateThresholdCell(
          cellConfig,
          baseWorkspace,
          xKey,
          yKey,
          xVal,
          yVal,
          horizon,
          evalHorizon,
          conditional,
          trajBuffer,
          indicatorBuffer,
        ),
      );
    }
  }

  return {
    xKey,
    yKey,
    horizon,
    evalHorizon,
    grid,
    nPerCell,
    conditional,
    xValues,
    yValues,
    cells,
  };
}

/* ------------------------------------------------------------------ */
/* Synchronous Full Run Helper (tests & verification)                 */
/* ------------------------------------------------------------------ */

export function runSimulationSync(rawConfig: ScenarioConfig): {
  config: ScenarioConfig;
  workspace: SampleWorkspace;
  matrices: EngineMatrices;
  summary: SummaryWire;
  conditional: ConditionalStratumResult[];
  knockouts: KnockoutOutcome[];
  prcc: PrccDriver[];
  tornado: TornadoBar[];
} {
  const config = sanitizeConfig(rawConfig);
  const workspace = allocateSampleWorkspace(config);
  const matrices = allocateMatrices(config.simulations, config.horizon);
  const buffers = allocateExtraction(config.simulations);

  for (let block = 0; block < workspace.repSizes.length; block++) {
    sampleWorkspaceBlock(config, workspace, block, 0);
    evaluateWorkspaceRange(
      config,
      workspace,
      matrices,
      workspace.repOffsets[block],
      workspace.repOffsets[block] + workspace.repSizes[block],
    );
  }

  const summary = summarizeMatrices(matrices, workspace, config, buffers);
  const conditional = computeConditionalStrata(matrices.breakEvenYears, workspace, config, buffers);
  const knockouts = runKnockoutsSync(config, workspace, matrices.breakEvenYears, buffers);
  const { prcc, tornado } = computeSensitivityAnalysis(
    workspace,
    matrices.breakEvenYears,
    matrices.finalBalances,
    config,
  );

  return { config, workspace, matrices, summary, conditional, knockouts, prcc, tornado };
}

/* ------------------------------------------------------------------ */
/* Curated Scenario Presets                                           */
/* ------------------------------------------------------------------ */

export interface ScenarioPreset {
  id: string;
  name: string;
  note: string;
  apply: (base: ScenarioConfig) => ScenarioConfig;
}

export const SCENARIO_PRESETS: ScenarioPreset[] = [
  {
    id: 'reference',
    name: 'v0.3.0-freeze Reference',
    note: 'Exact frozen global/consumption priors (N=25,000, K=25 LHS).',
    apply: (base) => ({
      ...base,
      parameters: defaultParameterBounds(),
      horizon: 50,
      simulations: 25000,
      nReplicates: 25,
      samplingMethod: 'replicate_lhs',
      seed: 42,
    }),
  },
  {
    id: 'solar-food-deployed',
    name: 'Solar-Food Certain',
    note: 'Conditions on p_solar_food = 1.0 while holding all other priors at baseline.',
    apply: (base) => ({
      ...base,
      parameters: {
        ...defaultParameterBounds(),
        p_solar_food: { low: 1.0, mode: 1.0, high: 1.0 },
      },
    }),
  },
  {
    id: 'high-ai-growth',
    name: 'High AI Water Growth',
    note: 'Elevated Phase 1 (0.25/yr) and Phase 2 (0.04/yr) AI water compounding.',
    apply: (base) => ({
      ...base,
      parameters: {
        ...defaultParameterBounds(),
        g_global: { low: 0.15, mode: 0.25, high: 0.35 },
        g2_global: { low: 0.0, mode: 0.04, high: 0.07 },
      },
    }),
  },
  {
    id: 'accelerated-transition',
    name: 'Faster Tech Diffusion',
    note: 'Shorter solar-food lag (12 yr) and ramp (16 yr), higher AI attribution.',
    apply: (base) => ({
      ...base,
      parameters: {
        ...defaultParameterBounds(),
        L_solar_food: { low: 5.0, mode: 12.0, high: 20.0 },
        R_solar_food: { low: 8.0, mode: 16.0, high: 28.0 },
        alpha_solar_food: { low: 0.15, mode: 0.35, high: 0.60 },
      },
    }),
  },
];
