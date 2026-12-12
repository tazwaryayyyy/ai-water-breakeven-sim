/**
 * Reusable typed-array scratch buffer helpers that reduce inner-loop array
 * allocations during quantile computation, plus Student-t, Wilson, normal
 * inverse CDF, and Spearman PRCC statistical utilities.
 */

export interface QuantileBand {
  p5: number;
  p25: number;
  median: number;
  p75: number;
  p95: number;
}

export interface IntervalEstimate {
  mean: number;
  se: number;
  ciLow: number;
  ciHigh: number;
}

/** Copy one year column (stride = horizon) of a simulation matrix into scratch. */
export function copyColumn(
  matrix: Float64Array,
  simulations: number,
  horizon: number,
  yearIndex: number,
  scratch: Float64Array,
): void {
  for (let sim = 0; sim < simulations; sim++) {
    scratch[sim] = matrix[sim * horizon + yearIndex];
  }
}

/**
 * Linearly interpolated quantile of an already-sorted ascending buffer.
 * `p` is in [0, 1]; uses rank index p * (n - 1) (Hyndman-Fan type 7).
 */
export function sortedQuantile(sorted: Float64Array, length: number, p: number): number {
  if (length === 0) return 0;
  if (length === 1) return sorted[0];
  const index = p * (length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  const weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

/** Read the five summary quantiles off the first `length` elements of a sorted buffer. */
export function bandOfSorted(sorted: Float64Array, length: number): QuantileBand {
  return {
    p5: sortedQuantile(sorted, length, 0.05),
    p25: sortedQuantile(sorted, length, 0.25),
    median: sortedQuantile(sorted, length, 0.5),
    p75: sortedQuantile(sorted, length, 0.75),
    p95: sortedQuantile(sorted, length, 0.95),
  };
}

/**
 * Compute quantiles on the active prefix [0, count) of `values` using
 * `scratch.subarray(0, count).sort()`, never touching trailing scratch slots.
 */
export function bandOfSubset(
  values: Float64Array,
  count: number,
  scratch: Float64Array,
): QuantileBand | null {
  if (count <= 0) return null;
  const view = scratch.subarray(0, count);
  view.set(values.subarray(0, count));
  view.sort();
  return bandOfSorted(view, count);
}

/**
 * Median of an Int32Array using a scratch copy sorted in place over [0, length).
 * Even-length samples return the arithmetic median, which may be fractional.
 */
export function medianOfInt32(values: Int32Array, length: number, scratch: Int32Array): number {
  if (length === 0) return 0;
  const sorted = scratch.subarray(0, length);
  sorted.set(values.subarray(0, length));
  sorted.sort();
  const mid = length >> 1;
  return (length & 1) === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Quantile on an Int32Array subset [0, length), sorting only the active subarray. */
export function quantileOfInt32(
  values: Int32Array,
  length: number,
  p: number,
  scratch: Int32Array,
): number {
  if (length === 0) return 0;
  const sorted = scratch.subarray(0, length);
  sorted.set(values.subarray(0, length));
  sorted.sort();
  if (length === 1) return sorted[0];
  const index = p * (length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  const weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

/* ------------------------------------------------------------------ */
/* Inverse Standard Normal CDF (Acklam + Halley refinement)           */
/* ------------------------------------------------------------------ */

const NORM_A = [
  -3.969683028665376e1,
  2.209460984245205e2,
  -2.759285104469687e2,
  1.38357751867269e2,
  -3.066479806614716e1,
  2.506628277459239,
];
const NORM_B = [
  -5.447609879822406e1,
  1.615858368580409e2,
  -1.556989798598866e2,
  6.680131188771972e1,
  -1.328068155288572e1,
];
const NORM_C = [
  -7.784894002430293e-3,
  -3.223964580411365e-1,
  -2.400758277161838,
  -2.549732539343734,
  4.374664141464968,
  2.938163982698783,
];
const NORM_D = [
  7.784695709041462e-3,
  3.224671290700398e-1,
  2.445134137142996,
  3.754408661907416,
];

/** High-precision standard normal inverse CDF for p in (0, 1). */
export function normalInvCDF(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let q: number;
  let r: number;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((NORM_C[0] * q + NORM_C[1]) * q + NORM_C[2]) * q + NORM_C[3]) * q + NORM_C[4]) * q +
        NORM_C[5]) /
      ((((NORM_D[0] * q + NORM_D[1]) * q + NORM_D[2]) * q + NORM_D[3]) * q + 1)
    );
  }
  if (p <= pHigh) {
    q = p - 0.5;
    r = q * q;
    return (
      ((((((NORM_A[0] * r + NORM_A[1]) * r + NORM_A[2]) * r + NORM_A[3]) * r + NORM_A[4]) * r +
        NORM_A[5]) *
        q) /
      (((((NORM_B[0] * r + NORM_B[1]) * r + NORM_B[2]) * r + NORM_B[3]) * r + NORM_B[4]) * r + 1)
    );
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((NORM_C[0] * q + NORM_C[1]) * q + NORM_C[2]) * q + NORM_C[3]) * q + NORM_C[4]) * q +
      NORM_C[5]) /
    ((((NORM_D[0] * q + NORM_D[1]) * q + NORM_D[2]) * q + NORM_D[3]) * q + 1)
  );
}

/* ------------------------------------------------------------------ */
/* Lanczos Log-Gamma, Regularized Incomplete Beta, & Student-t ppf    */
/* ------------------------------------------------------------------ */

const LANCZOS_G = 7;
const LANCZOS_COEFFS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

export function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm1 = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i] / (zm1 + i);
  }
  const t = zm1 + LANCZOS_G + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

function betaContinuedFraction(x: number, a: number, b: number): number {
  const maxIter = 200;
  const eps = 3e-15;
  const fpMin = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) <= eps) break;
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b) for x in [0, 1], a > 0, b > 0. */
export function regIncBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betaContinuedFraction(x, a, b)) / a;
  }
  return 1 - (bt * betaContinuedFraction(1 - x, b, a)) / b;
}

/**
 * Inverse CDF of Student's t distribution for p in (0, 1) and df >= 1,
 * matching scipy.stats.t.ppf(p, df).
 */
export function studentTQuantile(p: number, df: number): number {
  if (df < 1) throw new Error(`df must be >= 1 (got ${df})`);
  if (p <= 0 || p >= 1) throw new Error(`p must be strictly in (0, 1) (got ${p})`);
  if (p === 0.5) return 0;
  if (p < 0.5) return -studentTQuantile(1 - p, df);
  if (df === 1) return Math.tan(Math.PI * (p - 0.5));
  if (df === 2) {
    const q = 2 * p - 1;
    return Math.sqrt((2 * q * q) / (1 - q * q));
  }

  // Solve 0.5 * I_{df / (df + t^2)}(df / 2, 0.5) = 1 - p for t > 0.
  const targetBeta = 2 * (1 - p);
  const a = df / 2;
  const b = 0.5;

  // Bracket x in (0, 1) where I_x(a, b) = targetBeta (monotone increasing in x).
  let lo = 0;
  let hi = 1;
  let x = df / (df + Math.pow(normalInvCDF(p), 2));
  for (let i = 0; i < 80; i++) {
    const fx = regIncBeta(x, a, b) - targetBeta;
    if (Math.abs(fx) < 1e-14) break;
    if (fx < 0) {
      lo = x;
    } else {
      hi = x;
    }
    const pdf = Math.exp(
      logGamma(a + b) - logGamma(a) - logGamma(b) + (a - 1) * Math.log(x) + (b - 1) * Math.log(1 - x),
    );
    const next = pdf > 0 ? x - fx / pdf : (lo + hi) / 2;
    x = next > lo && next < hi ? next : (lo + hi) / 2;
    if (hi - lo < 1e-15) break;
  }
  return Math.sqrt((df * (1 - x)) / x);
}

/* ------------------------------------------------------------------ */
/* Confidence Intervals (Replicate-LHS Student-t & i.i.d. Wilson)     */
/* ------------------------------------------------------------------ */

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * Compute (mean, se, ciLow, ciHigh) across K independent replicate estimates
 * using Student-t critical value t_{0.975, K-1} and ddof = 1.
 */
export function replicateTInterval(
  values: ArrayLike<number>,
  lowBound = 0,
  highBound = 1,
): IntervalEstimate {
  const valid: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isFinite(v)) valid.push(v);
  }
  const k = valid.length;
  if (k < 2) {
    return {
      mean: k === 1 ? valid[0] : NaN,
      se: NaN,
      ciLow: NaN,
      ciHigh: NaN,
    };
  }
  let sum = 0;
  for (let i = 0; i < k; i++) sum += valid[i];
  const mean = sum / k;

  let ss = 0;
  for (let i = 0; i < k; i++) {
    const d = valid[i] - mean;
    ss += d * d;
  }
  const se = Math.sqrt(ss / (k - 1) / k);
  if (se === 0) {
    const clamped = clamp(mean, lowBound, highBound);
    return { mean, se: 0, ciLow: clamped, ciHigh: clamped };
  }
  const tCrit = studentTQuantile(0.975, k - 1);
  return {
    mean,
    se,
    ciLow: clamp(mean - tCrit * se, lowBound, highBound),
    ciHigh: clamp(mean + tCrit * se, lowBound, highBound),
  };
}

const Z_975 = 1.959963984540054;

/**
 * Binomial 95% Wilson score interval strictly for i.i.d. Monte Carlo draws.
 * Throws if called on stratified LHS draws.
 */
export function wilsonInterval(
  count: number,
  nSamples: number,
  samplingMethod: string,
): { ciLow: number; ciHigh: number } {
  if (samplingMethod !== 'iid_mc') {
    throw new Error(
      'Wilson binomial intervals are invalid for stratified LHS draws; use replicateTInterval or samplingMethod="iid_mc".',
    );
  }
  if (nSamples <= 0) {
    throw new Error('nSamples must be positive');
  }
  const p = count / nSamples;
  const z2 = Z_975 * Z_975;
  const denom = 1 + z2 / nSamples;
  const center = (p + z2 / (2 * nSamples)) / denom;
  const half = (Z_975 * Math.sqrt((p * (1 - p) + z2 / (4 * nSamples)) / nSamples)) / denom;
  return {
    ciLow: clamp(center - half, 0, 1),
    ciHigh: clamp(center + half, 0, 1),
  };
}

/* ------------------------------------------------------------------ */
/* Spearman Average Ranks & Partial Rank Correlation Coefficients     */
/* ------------------------------------------------------------------ */

/** Average ranks (1-based) matching scipy.stats.rankdata(x, method='average'). */
export function averageRanks(values: ArrayLike<number>): Float64Array {
  const n = values.length;
  const indices = new Int32Array(n);
  for (let i = 0; i < n; i++) indices[i] = i;
  indices.sort((a, b) => values[a] - values[b]);

  const ranks = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i + 1;
    const val = values[indices[i]];
    while (j < n && values[indices[j]] === val) j++;
    const avgRank = 0.5 * (i + 1 + j);
    for (let k = i; k < j; k++) {
      ranks[indices[k]] = avgRank;
    }
    i = j;
  }
  return ranks;
}

function sampleStd(values: ArrayLike<number>): number {
  const n = values.length;
  if (n < 2) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i];
  const mean = sum / n;
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    ss += d * d;
  }
  return Math.sqrt(ss / n);
}

/** Invert a symmetric positive-definite matrix using Gauss-Jordan with partial pivoting. */
function invertMatrix(mat: Float64Array, size: number): Float64Array | null {
  const aug = new Float64Array(size * 2 * size);
  const stride = 2 * size;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      aug[r * stride + c] = mat[r * size + c];
    }
    aug[r * stride + size + r] = 1;
  }

  for (let col = 0; col < size; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(aug[col * stride + col]);
    for (let r = col + 1; r < size; r++) {
      const val = Math.abs(aug[r * stride + col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-14) return null;
    if (pivotRow !== col) {
      for (let c = 0; c < stride; c++) {
        const tmp = aug[col * stride + c];
        aug[col * stride + c] = aug[pivotRow * stride + c];
        aug[pivotRow * stride + c] = tmp;
      }
    }
    const pivot = aug[col * stride + col];
    for (let c = 0; c < stride; c++) aug[col * stride + c] /= pivot;
    for (let r = 0; r < size; r++) {
      if (r === col) continue;
      const factor = aug[r * stride + col];
      if (factor === 0) continue;
      for (let c = 0; c < stride; c++) {
        aug[r * stride + c] -= factor * aug[col * stride + c];
      }
    }
  }

  const inv = new Float64Array(size * size);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      inv[r * size + c] = aug[r * stride + size + c];
    }
  }
  return inv;
}

/**
 * Compute Partial Rank Correlation Coefficients (PRCC) via inverted Spearman
 * rank correlation matrix, matching simulate.py's `compute_prcc`.
 */
export function computePrccMap(
  predictors: Array<{ key: string; values: Float64Array }>,
  target: Float64Array,
): Map<string, number> {
  const result = new Map<string, number>();
  const active = predictors.filter((p) => sampleStd(p.values) > 1e-12);
  if (active.length === 0) return result;
  if (sampleStd(target) <= 1e-12) {
    for (const p of active) result.set(p.key, NaN);
    return result;
  }

  const n = target.length;
  const cols = [...active.map((p) => averageRanks(p.values)), averageRanks(target)];
  const m = cols.length;

  const means = new Float64Array(m);
  const stds = new Float64Array(m);
  for (let j = 0; j < m; j++) {
    let sum = 0;
    const col = cols[j];
    for (let i = 0; i < n; i++) sum += col[i];
    const mean = sum / n;
    means[j] = mean;
    let ss = 0;
    for (let i = 0; i < n; i++) {
      const d = col[i] - mean;
      ss += d * d;
    }
    stds[j] = Math.sqrt(ss);
  }

  const corr = new Float64Array(m * m);
  for (let a = 0; a < m; a++) {
    corr[a * m + a] = 1 + 1e-12;
    for (let b = a + 1; b < m; b++) {
      const denom = stds[a] * stds[b];
      let c = 0;
      if (denom > 0) {
        let dot = 0;
        const ca = cols[a];
        const cb = cols[b];
        const ma = means[a];
        const mb = means[b];
        for (let i = 0; i < n; i++) dot += (ca[i] - ma) * (cb[i] - mb);
        c = dot / denom;
      }
      corr[a * m + b] = c;
      corr[b * m + a] = c;
    }
  }

  const prec = invertMatrix(corr, m);
  if (!prec) return result;

  const yIdx = m - 1;
  const pyy = prec[yIdx * m + yIdx];
  for (let i = 0; i < active.length; i++) {
    const pii = prec[i * m + i];
    const piy = prec[i * m + yIdx];
    const denom = Math.sqrt(pii * pyy);
    result.set(active[i].key, denom > 0 ? -piy / denom : NaN);
  }
  return result;
}
