/**
 * Editorial formatting helpers for the frozen v0.3.0-freeze global/consumption
 * AI water break-even simulator.
 *
 * Internal physics run in exact cubic meters (m³ or m³/yr) matching Python
 * `model.py`. Global quantities are presented in cubic kilometers (km³ = 10⁹ m³
 * = 1 billion m³).
 */

import type {
  ConditionalStratumResult,
  ParameterDefinition,
  PrccDriver,
  SimulationSummary,
} from '@/domain/model/types';

export const KM3_IN_M3 = 1e9;

const intFormatter = new Intl.NumberFormat('en-US');
const oneDecimal = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const twoDecimals = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const threeDecimals = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

export function m3ToKm3(m3: number): number {
  return m3 / KM3_IN_M3;
}

export function formatInt(value: number): string {
  return intFormatter.format(Math.round(value));
}

/** Format a volume in m³ as compact km³ (billion m³) without unit suffix. */
export function formatKm3Number(m3: number): string {
  if (!Number.isFinite(m3)) return '—';
  const km3 = m3ToKm3(m3);
  const abs = Math.abs(km3);
  if (abs >= 10_000) return `${oneDecimal.format(km3 / 1000)}k`;
  if (abs >= 100) return intFormatter.format(Math.round(km3));
  if (abs >= 10) return oneDecimal.format(km3);
  if (abs >= 0.01 || abs === 0) return twoDecimals.format(km3);
  return threeDecimals.format(km3);
}

/** Format a volume in m³ with `km³` unit (e.g. `0.49 km³`, `-43.1 km³`). */
export function formatKm3(m3: number): string {
  return `${formatKm3Number(m3)} km³`;
}

/** Explicit signed km³ readout (e.g. `+43.1 km³`, `-12.4 km³`). */
export function formatSignedKm3(m3: number): string {
  if (!Number.isFinite(m3)) return '—';
  const formatted = formatKm3Number(m3);
  if (m3 > 0 && !formatted.startsWith('+')) return `+${formatted} km³`;
  return `${formatted} km³`;
}

export function formatPercent(fraction: number, digits = 1): string {
  if (!Number.isFinite(fraction)) return '—';
  const percent = fraction * 100;
  if (digits === 0) return `${Math.round(percent)}%`;
  return `${new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(percent)}%`;
}

export function formatPercentCI(ciLow: number, ciHigh: number, digits = 1): string {
  if (!Number.isFinite(ciLow) || !Number.isFinite(ciHigh)) return '—';
  return `${formatPercent(ciLow, digits)}–${formatPercent(ciHigh, digits)}`;
}

export function formatSignedPercentPoints(fractionDelta: number, digits = 1): string {
  if (!Number.isFinite(fractionDelta)) return '—';
  const pp = fractionDelta * 100;
  const sign = pp > 0 ? '+' : '';
  return `${sign}${new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(pp)} pp`;
}

/** Format any parameter value from GLOBAL_CONSUMPTION_PARAMETERS using its physical unit. */
export function formatParameterValue(def: ParameterDefinition, value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (def.unit === 'm^3/yr') {
    return `${formatKm3Number(value)} km³/yr`;
  }
  if (def.unit === 'yr') {
    return `${twoDecimals.format(value)} yr`;
  }
  // Growth rates g_global and g2_global can be negative; format rates & fractions as %
  return `${twoDecimals.format(value * 100)}%`;
}

export function formatParameterBoundsSummary(
  def: ParameterDefinition,
  low: number,
  mode: number,
  high: number,
): string {
  if (def.distribution === 'fixed' || Math.abs(high - low) < 1e-12) {
    return formatParameterValue(def, mode);
  }
  if (def.distribution === 'uniform') {
    return `Uniform [${formatParameterValue(def, low)}, ${formatParameterValue(def, high)}]`;
  }
  return `Tri [${formatParameterValue(def, low)}, ${formatParameterValue(def, mode)}, ${formatParameterValue(def, high)}]`;
}

/**
 * Concise, grounded interpretation of the current v0.3.0-freeze ensemble.
 */
export function buildNarrative(
  summary: SimulationSummary,
  prcc: PrccDriver[],
  conditional: ConditionalStratumResult[],
): string {
  const horizon = summary.config.horizon;
  const finalMilestone = summary.milestones[summary.milestones.length - 1];
  const sf = conditional.find((c) => c.pathway === 'solar_food');
  const sfMilestone = sf?.milestones[sf.milestones.length - 1];
  const topDriver = prcc.find((d) => d.absPrcc !== null);

  const reachPct = finalMilestone ? formatPercent(finalMilestone.probability, 1) : formatPercent(1 - summary.neverProbability, 1);
  const sfText =
    sfMilestone && Number.isFinite(sfMilestone.probability)
      ? ` Conditional on solar-food deployment (${formatPercent(sf?.pDeploy ?? 0, 1)} of runs), year-${sfMilestone.horizon} sustained break-even reaches ${formatPercent(sfMilestone.probability, 1)} (${formatPercentCI(sfMilestone.ciLow, sfMilestone.ciHigh, 1)}).`
      : '';
  const driverText = topDriver && topDriver.prcc !== null
    ? ` Leading terminal-balance rank driver (PRCC): ${topDriver.label} (${topDriver.prcc >= 0 ? '+' : ''}${topDriver.prcc.toFixed(2)}).`
    : '';

  if (summary.medianBreakEvenYear !== null) {
    return `Across ${formatInt(summary.config.simulations)} ${summary.samplingMethod === 'replicate_lhs' ? `${summary.nReplicates}-replicate LHS` : 'i.i.d.'} paths over ${horizon} years, ${reachPct} reach sustained break-even by year ${finalMilestone?.horizon ?? horizon} (conditional median crossing year ${summary.medianBreakEvenYear}, terminal median N(T) = ${formatSignedKm3(summary.finalMedianBalance)}).${sfText}${driverText}`;
  }

  return `Across ${formatInt(summary.config.simulations)} paths over ${horizon} years, ${reachPct} reach sustained break-even by year ${finalMilestone?.horizon ?? horizon} (terminal median N(T) = ${formatSignedKm3(summary.finalMedianBalance)}).${sfText}${driverText}`;
}
