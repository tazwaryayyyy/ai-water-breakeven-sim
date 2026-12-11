/**
 * Editorial formatting helpers and physical water equivalents.
 *
 * Volumes are millions of cubic meters (M m³). Reference quantities:
 *   Olympic swimming pool (approx.) = 2,500 m³ (assumes nominal 50 m × 25 m × 2 m;
 *     competition pool depths vary)
 *   Lake Mead reference storage     = 28,945,000 acre-feet at elevation 1,221.4 ft
 *     (≈ 35,703.13 M m³ using 1 acre-foot = 1,233.48183754752 m³; USBR Hoover Dam
 *     FAQs, distinct from the high-water line at elevation 1,229 ft)
 *   City of 500,000 benchmark       = 50 M m³ per year (illustrative fixed benchmark,
 *     ≈ 274 L per person per day across 365 days; not a universal municipal figure)
 */

export const OLYMPIC_POOL_M3 = 2500;
export const ACRE_FOOT_M3 = 1233.48183754752;
export const LAKE_MEAD_REFERENCE_ACRE_FEET = 28_945_000;
export const LAKE_MEAD_REFERENCE_ELEVATION_FT = 1221.4;
export const LAKE_MEAD_HIGH_WATER_ELEVATION_FT = 1229;
export const LAKE_MEAD_MILLION_M3 =
  (LAKE_MEAD_REFERENCE_ACRE_FEET * ACRE_FOOT_M3) / 1_000_000;
export const CITY_500K_ANNUAL_MILLION_M3 = 50;

const intFormatter = new Intl.NumberFormat('en-US');
const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const twoDecimals = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Compact volume label in M m³ (e.g. 1,250 or 12.5k). */
export function formatWater(value: number): string {
  const absolute = Math.abs(value);
  if (absolute >= 10_000) return `${oneDecimal.format(value / 1000)}k`;
  if (absolute >= 100) return intFormatter.format(Math.round(value));
  return twoDecimals.format(value);
}

export function formatInt(value: number): string {
  return intFormatter.format(value);
}

export function formatPercent(fraction: number, digits = 0): string {
  const percent = fraction * 100;
  if (Number.isInteger(percent) || digits === 0) {
    return `${Math.round(percent)}%`;
  }
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(percent)}%`;
}

export interface PhysicalEquivalents {
  /** Signed volume expressed in approximate Olympic swimming pools (50×25×2 m ≈ 2,500 m³). */
  pools: number;
  /** Share of Lake Mead storage at elevation 1,221.4 ft (28,945,000 acre-ft ≈ 35,703 M m³). */
  lakeMeadShare: number;
  /** Years of an illustrative fixed 50 M m³/yr benchmark for 500,000 residents (~274 L/person/day). */
  cityYears: number;
  negative: boolean;
}

export function physicalEquivalents(millionM3: number): PhysicalEquivalents {
  const pools = (millionM3 * 1_000_000) / OLYMPIC_POOL_M3;
  return {
    pools,
    lakeMeadShare: Math.abs(millionM3) / LAKE_MEAD_MILLION_M3,
    cityYears: millionM3 / CITY_500K_ANNUAL_MILLION_M3,
    negative: millionM3 < 0,
  };
}

/** "18,400 approx. Olympic pools (~2,500 m³)" short label for inline callouts. */
export function formatPools(pools: number): string {
  const count =
    Math.abs(pools) >= 1000
      ? formatInt(Math.round(pools))
      : Math.abs(pools) >= 10
        ? String(Math.round(pools))
        : oneDecimal.format(pools);
  return `${count} approx. Olympic pools (~2,500 m³)`;
}

/** Share label explicitly tied to Lake Mead's 1,221.4 ft reference elevation. */
export function formatLakeShare(share: number): string {
  const percent = share * 100;
  if (percent < 0.1) return '<0.1% of Lake Mead (1,221.4 ft ref.)';
  if (percent >= 100) return `${Math.round(percent)}% of Lake Mead (1,221.4 ft ref.)`;
  return `${oneDecimal.format(percent)}% of Lake Mead (1,221.4 ft ref.)`;
}

/** "2.6 yr of a 50 M m³/yr city benchmark (500k)". */
export function formatCityYears(cityYears: number): string {
  const absolute = Math.abs(cityYears);
  const magnitude =
    absolute >= 100 ? formatInt(Math.round(absolute)) : oneDecimal.format(absolute);
  return `${magnitude} yr of a 50 M m³/yr city benchmark (500k)`;
}

/**
 * One-sentence editorial reading of the ensemble. Avoids unsupported
 * variance-attribution claims: sensitivity output reflects one-at-a-time
 * low/high perturbations with all other assumptions held fixed.
 */
export function buildNarrative(
  neverProbability: number,
  medianBreakEvenYear: number | null,
  finalMedianBalance: number,
  dominantLabel: string | null,
  horizon: number,
): string {
  const dominant = dominantLabel ? dominantLabel.toLowerCase() : 'the leading parameter';
  if (neverProbability > 0.9) {
    return `Almost no simulated path reached sustained break-even within ${horizon} years; the median final balance was ${formatWater(Math.abs(finalMedianBalance))} M m³ short. Under the selected one-at-a-time perturbations (other assumptions held fixed), ${dominant} produced the largest output response.`;
  }
  if (medianBreakEvenYear === null) {
    return `No path crossed zero and stayed there through year ${horizon}; cumulative simulated burden exceeded credited savings in every ensemble member.`;
  }
  if (neverProbability < 0.15) {
    return `Most simulated paths reached sustained break-even around year ${medianBreakEvenYear} and stayed nonnegative through year ${horizon}; under the selected one-at-a-time perturbations (other assumptions held fixed), ${dominant} produced the largest output response.`;
  }
  return `Under these assumptions, ${Math.round((1 - neverProbability) * 100)}% of simulated paths reach sustained break-even (median crossing year ${medianBreakEvenYear}) while ${Math.round(neverProbability * 100)}% remain below zero at year ${horizon}; under one-at-a-time perturbations with other assumptions fixed, ${dominant} produced the largest output response.`;
}
