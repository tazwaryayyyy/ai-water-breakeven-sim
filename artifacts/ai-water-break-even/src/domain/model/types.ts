/**
 * Strict domain and worker-protocol types for the AI water break-even
 * simulator, faithfully implementing the frozen v0.3.0-freeze specification
 * (global / consumption scenario).
 *
 * Units: all physical water volumes are stored internally in exact cubic
 * meters (m³ or m³/yr), matching model.py and data/parameters.csv. Display
 * layers format global volumes in billion m³ (km³ = 1e9 m³).
 */

export const MODEL_VERSION = '0.3.0-freeze';

export type ParameterDistribution = 'fixed' | 'uniform' | 'triangular' | 'lognormal';
export type WaterBasis = 'withdrawal' | 'consumption' | 'n/a';
export type ModelRegion = 'global' | 'us';
export type ProvenanceStatus = 'sourced' | 'assumption' | 'PLACEHOLDER' | 'MISSING';
export type ParameterGroup = 'ai_compute' | 'desalination' | 'solar_food';

export type ParameterKey =
  | 'W_direct_global_consumption'
  | 'W_indirect_global_consumption'
  | 'g_global'
  | 'G_global'
  | 'g2_global'
  | 'p_desal'
  | 'alpha_desal'
  | 'rho_desal'
  | 'L_desal'
  | 'R_desal'
  | 'D_desal'
  | 'theta_desal'
  | 'p_solar_food'
  | 'alpha_solar_food'
  | 'rho_solar_food'
  | 'L_solar_food'
  | 'R_solar_food'
  | 'illustrative_blue_water_displacement_share'
  | 'A_solar_food_consumption'
  | 'r_solar_food_consumption';

export type ParameterRole =
  | 'W_direct'
  | 'W_indirect'
  | 'g'
  | 'G'
  | 'g2'
  | 'p_desal'
  | 'alpha_desal'
  | 'rho_desal'
  | 'L_desal'
  | 'R_desal'
  | 'D_desal'
  | 'theta_desal'
  | 'p_solar_food'
  | 'alpha_solar_food'
  | 'rho_solar_food'
  | 'L_solar_food'
  | 'R_solar_food'
  | 'illustrative_blue_water_displacement_share'
  | 'A_solar_food'
  | 'r_solar_food';

export type SamplingMethod = 'replicate_lhs' | 'iid_mc';
export type CiMethod = 'replicate_lhs_t' | 'iid_mc_wilson';

export interface ParameterDefinition {
  name: ParameterKey;
  role: ParameterRole;
  label: string;
  description: string;
  group: ParameterGroup;
  unit: string;
  basis: WaterBasis;
  region: ModelRegion;
  year: number;
  distribution: ParameterDistribution;
  low: number;
  mode: number;
  high: number;
  domainMin: number;
  domainMax: number;
  step: number;
  source: string;
  locator: string;
  confidence: 'A' | 'B' | 'C';
  status: ProvenanceStatus;
  notes: string;
  locked?: boolean;
}

export interface ParameterBounds {
  low: number;
  mode: number;
  high: number;
}

export type ThresholdConditional = 'none' | 'solar_food' | 'desal' | 'both';

export interface ThresholdMapConfig {
  xKey: ParameterKey;
  yKey: ParameterKey;
  horizon: number;
  grid: number;
  nPerCell: number;
  conditional: ThresholdConditional;
}

export interface ScenarioConfig {
  parameters: Record<ParameterKey, ParameterBounds>;
  /** Simulated years per path (10–80, default 50 -> 2028..2077). */
  horizon: number;
  /** Baseline reference year (default 2027). */
  startYear: number;
  /** Total Monte Carlo paths across replicates (default 25,000). */
  simulations: number;
  /** Independent randomized LHS replicates K >= 2 (default 25). */
  nReplicates: number;
  /** Sampling design: replicate_lhs (default) or iid_mc. */
  samplingMethod: SamplingMethod;
  /** Master seed (default 42). */
  seed: number;
  /** Scope 2 indirect water switch k in [0, 1] (0 for global). */
  kSwitch: number;
  /** Interactive 2D threshold map axes & settings. */
  threshold: ThresholdMapConfig;
}

export type RunControlKey = 'horizon' | 'simulations' | 'nReplicates' | 'seed';

export interface ParameterLimit {
  min: number;
  max: number;
  step: number;
}

export const RUN_CONTROL_LIMITS: Record<RunControlKey, ParameterLimit> = {
  horizon: { min: 10, max: 80, step: 1 },
  simulations: { min: 200, max: 50000, step: 500 },
  nReplicates: { min: 2, max: 50, step: 1 },
  seed: { min: 1, max: 999999999, step: 1 },
};

export type SensitivityViewMode = 'prcc_nt' | 'prcc_be_solar' | 'oat_tornado';

/** Five-statistic percentile envelope for one trajectory curve (in m³). */
export interface PercentileSeries {
  p5: number[];
  p25: number[];
  median: number[];
  p75: number[];
  p95: number[];
}

export const PROBABILITY_MILESTONES = [10, 20, 30, 50] as const;
export type ProbabilityMilestone = (typeof PROBABILITY_MILESTONES)[number];

export function applicableMilestones(horizon: number): ProbabilityMilestone[] {
  return PROBABILITY_MILESTONES.filter((m) => m <= horizon);
}

export interface MilestoneProbability {
  horizon: number;
  calendarYear: number;
  probability: number;
  se: number | null;
  ciLow: number;
  ciHigh: number;
  count: number;
}

export type ConditionalStratumKey = 'solar_food' | 'desal' | 'both' | 'any';

export interface ConditionalStratumResult {
  pathway: ConditionalStratumKey;
  label: string;
  nDeployed: number;
  pDeploy: number;
  nEmptyReplicates: number;
  milestones: MilestoneProbability[];
  pNever: number;
  ciLowNever: number;
  ciHighNever: number;
  beYearMedian: number | null;
  beYearP5: number | null;
  beYearP95: number | null;
}

export type KnockoutScenarioId =
  | 'baseline'
  | 'alpha_1'
  | 'success_1'
  | 'no_rebound'
  | 'ceiling'
  | 'no_delay'
  | 'flat_cost'
  | 'desal_only'
  | 'solar_food_only';

export interface KnockoutOutcome {
  scenario: KnockoutScenarioId;
  label: string;
  description: string;
  milestones: MilestoneProbability[];
  /** Paired (baseline - scenario) difference stats keyed by milestone horizon. */
  pairedDiffs: Record<
    number,
    {
      mean: number;
      se: number;
      ciLow: number;
      ciHigh: number;
    }
  >;
  pNever: number;
  ciLowNever: number;
  ciHighNever: number;
  beYearMedian: number | null;
  nTP50: number;
}

export interface PrccDriver {
  parameter: string;
  label: string;
  prcc: number | null;
  absPrcc: number | null;
  absCorrBreakeven: number | null;
  absCorrBreakevenGivenSolarFood: number | null;
  status: ProvenanceStatus | 'deployment';
  confidence: string;
  dominanceWarning: boolean;
  breakevenDominanceWarning: boolean;
}

export interface TornadoBar {
  parameter: ParameterKey;
  label: string;
  base: number;
  valLow: number;
  valHigh: number;
  swing: number;
  lowInput: number;
  highInput: number;
}

export interface ThresholdCell {
  x: number;
  y: number;
  p: number;
  se: number | null;
  ciLow: number;
  ciHigh: number;
}

export interface ThresholdMapResult {
  xKey: ParameterKey;
  yKey: ParameterKey;
  horizon: number;
  evalHorizon: number;
  grid: number;
  nPerCell: number;
  conditional: ThresholdConditional;
  xValues: number[];
  yValues: number[];
  cells: ThresholdCell[];
  error?: string;
}

export interface SimulationSummary {
  config: ScenarioConfig;
  samplingMethod: SamplingMethod;
  ciMethod: CiMethod;
  nReplicates: number | null;
  years: number[];
  calendarYears: number[];
  cost: PercentileSeries;
  benefit: PercentileSeries;
  balance: PercentileSeries;
  /** Count of paths whose sustained break-even year is `year`, for 1..horizon. */
  breakEvenCounts: number[];
  neverCount: number;
  milestones: MilestoneProbability[];
  neverProbability: number;
  neverCiLow: number;
  neverCiHigh: number;
  neverSe: number | null;
  medianBreakEvenYear: number | null;
  beYearP5: number | null;
  beYearP95: number | null;
  finalMedianBalance: number;
  finalMedianCost: number;
  finalMedianBenefit: number;
  shareDesalBenefit: number;
  shareSolarFoodBenefit: number;
}

export interface SimulationResult {
  summary: SimulationSummary;
  conditional: ConditionalStratumResult[];
  knockouts: KnockoutOutcome[];
  prcc: PrccDriver[];
  tornado: TornadoBar[];
  thresholdMap: ThresholdMapResult | null;
  computeMs: number;
}

/* ------------------------------------------------------------------ */
/* Worker wire protocol. Typed-array payloads are transferred, not     */
/* cloned; every message carries the requestId that issued it.         */
/* ------------------------------------------------------------------ */

export type WorkerStage = 'baseline' | 'conditional' | 'knockouts' | 'sensitivity' | 'threshold';

export interface RunRequestMessage {
  type: 'run';
  requestId: number;
  config: ScenarioConfig;
  includeKnockouts: boolean;
  includeSensitivity: boolean;
  includeThreshold: boolean;
}

export interface CancelRequestMessage {
  type: 'cancel';
  requestId: number;
}

export type WorkerInboundMessage = RunRequestMessage | CancelRequestMessage;

export interface SummaryWire {
  years: Int32Array;
  costQuantiles: Float64Array;
  benefitQuantiles: Float64Array;
  balanceQuantiles: Float64Array;
  breakEvenYearCounts: Int32Array;
  neverCount: number;
  milestones: MilestoneProbability[];
  neverProbability: number;
  neverCiLow: number;
  neverCiHigh: number;
  neverSe: number | null;
  medianBreakEvenYear: number | null;
  beYearP5: number | null;
  beYearP95: number | null;
  finalMedianBalance: number;
  finalMedianCost: number;
  finalMedianBenefit: number;
  shareDesalBenefit: number;
  shareSolarFoodBenefit: number;
}

export interface ResultPayload {
  config: ScenarioConfig;
  samplingMethod: SamplingMethod;
  ciMethod: CiMethod;
  nReplicates: number | null;
  summary: SummaryWire;
  conditional: ConditionalStratumResult[];
  knockouts: KnockoutOutcome[];
  prcc: PrccDriver[];
  tornado: TornadoBar[];
  thresholdMap: ThresholdMapResult | null;
  computeMs: number;
}

export interface ProgressMessage {
  type: 'progress';
  requestId: number;
  stage: WorkerStage;
  completed: number;
  total: number;
}

export interface ResultMessage {
  type: 'result';
  requestId: number;
  payload: ResultPayload;
}

export interface ErrorMessage {
  type: 'error';
  requestId: number;
  message: string;
}

export type WorkerOutboundMessage = ProgressMessage | ResultMessage | ErrorMessage;
