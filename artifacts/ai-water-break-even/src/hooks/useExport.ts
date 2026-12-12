/**
 * Ensemble Summary CSV / Reproducibility JSON / high-DPI PNG export for the
 * frozen v0.3.0-freeze two-pathway (`desalination` + `solar_food`) model.
 */

import { useCallback } from 'react';
import { GLOBAL_CONSUMPTION_PARAMETERS } from '@/domain/model/parameters-catalog';
import { MODEL_VERSION, type SimulationResult } from '@/domain/model/types';

const PNG_SCALE = 3;

export const ENSEMBLE_SUMMARY_CSV_FILENAME = 'ai-water-break-even-ensemble-summary.csv';
export const REPRODUCIBILITY_JSON_FILENAME = 'ai-water-break-even-simulation.json';

const CSV_HEADER = ['record', 'series', 'year', 'statistic', 'value', 'unit'];

export function csvEscape(field: string | number): string {
  const text = String(field);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function csvRow(fields: Array<string | number>): string {
  return fields.map(csvEscape).join(',');
}

/** Build the rectangular tidy Ensemble Summary CSV for a completed run. */
export function buildEnsembleCSV(result: SimulationResult): string {
  const { summary } = result;
  const { years, cost, benefit, balance, breakEvenCounts, config } = summary;
  const rows: Array<Array<string | number>> = [CSV_HEADER];

  rows.push(['meta', 'run', '', 'model_version', MODEL_VERSION, '']);
  rows.push(['meta', 'run', '', 'scenario', 'global/consumption', '']);
  rows.push(['meta', 'run', '', 'seed', config.seed, '']);
  rows.push(['meta', 'run', '', 'start_year', config.startYear, 'year']);
  rows.push(['meta', 'run', '', 'horizon', config.horizon, 'years']);
  rows.push(['meta', 'run', '', 'simulations', config.simulations, 'paths']);
  rows.push(['meta', 'run', '', 'sampling_method', summary.samplingMethod, '']);
  rows.push(['meta', 'run', '', 'ci_method', summary.ciMethod, '']);
  rows.push(['meta', 'run', '', 'n_replicates', summary.nReplicates ?? '', 'replicates']);
  rows.push(['meta', 'run', '', 'volumes', 'cubic meters (1 km3 = 1e9 m3)', 'm3']);
  rows.push([
    'meta',
    'run',
    '',
    'summary_scope',
    'Ensemble summary only (quantiles, milestones, conditional strata, CRN knockouts, PRCC/tornado); does not contain individual path-level observations.',
    '',
  ]);

  for (const def of GLOBAL_CONSUMPTION_PARAMETERS) {
    const b = config.parameters[def.name];
    rows.push(['parameter', def.name, '', 'distribution', def.distribution, def.unit]);
    rows.push(['parameter', def.name, '', 'low', b.low, def.unit]);
    rows.push(['parameter', def.name, '', 'mode', b.mode, def.unit]);
    rows.push(['parameter', def.name, '', 'high', b.high, def.unit]);
    rows.push(['parameter', def.name, '', 'status', def.status, '']);
  }

  for (const m of summary.milestones) {
    rows.push(['milestone', `yr_${m.horizon}`, m.horizon, 'probability', m.probability, 'fraction']);
    rows.push(['milestone', `yr_${m.horizon}`, m.horizon, 'ci_low', m.ciLow, 'fraction']);
    rows.push(['milestone', `yr_${m.horizon}`, m.horizon, 'ci_high', m.ciHigh, 'fraction']);
    rows.push(['milestone', `yr_${m.horizon}`, m.horizon, 'count', m.count, 'paths']);
  }
  rows.push(['milestone', 'never', '', 'probability', summary.neverProbability, 'fraction']);
  rows.push(['milestone', 'never', '', 'ci_low', summary.neverCiLow, 'fraction']);
  rows.push(['milestone', 'never', '', 'ci_high', summary.neverCiHigh, 'fraction']);

  const quantileStats = ['p5', 'p25', 'median', 'p75', 'p95'] as const;
  const trajectories: Array<['cost' | 'benefit' | 'balance', typeof cost]> = [
    ['cost', cost],
    ['benefit', benefit],
    ['balance', balance],
  ];
  for (let i = 0; i < years.length; i++) {
    for (const [series, percentiles] of trajectories) {
      for (const statistic of quantileStats) {
        rows.push(['trajectory', series, years[i], statistic, percentiles[statistic][i], 'm3']);
      }
    }
  }

  for (let year = 1; year <= breakEvenCounts.length; year++) {
    rows.push(['break_even', 'crossing_year', year, 'count', breakEvenCounts[year - 1], 'paths']);
  }
  rows.push(['break_even', 'never', '', 'count', summary.neverCount, 'paths']);

  for (const stratum of result.conditional) {
    rows.push(['conditional', stratum.pathway, '', 'n_deployed', stratum.nDeployed, 'paths']);
    rows.push(['conditional', stratum.pathway, '', 'p_deploy', stratum.pDeploy, 'fraction']);
    for (const m of stratum.milestones) {
      rows.push([
        'conditional',
        stratum.pathway,
        m.horizon,
        'p_breakeven',
        Number.isFinite(m.probability) ? m.probability : '',
        'fraction',
      ]);
      rows.push([
        'conditional',
        stratum.pathway,
        m.horizon,
        'ci_low',
        Number.isFinite(m.ciLow) ? m.ciLow : '',
        'fraction',
      ]);
      rows.push([
        'conditional',
        stratum.pathway,
        m.horizon,
        'ci_high',
        Number.isFinite(m.ciHigh) ? m.ciHigh : '',
        'fraction',
      ]);
    }
    rows.push([
      'conditional',
      stratum.pathway,
      '',
      'p_never',
      Number.isFinite(stratum.pNever) ? stratum.pNever : '',
      'fraction',
    ]);
  }

  for (const ko of result.knockouts) {
    for (const m of ko.milestones) {
      rows.push(['knockout', ko.scenario, m.horizon, 'p_breakeven', m.probability, 'fraction']);
      const diff = ko.pairedDiffs[m.horizon];
      if (diff) {
        rows.push(['knockout', ko.scenario, m.horizon, 'diff_vs_baseline_mean', diff.mean, 'fraction']);
        rows.push(['knockout', ko.scenario, m.horizon, 'diff_vs_baseline_ci_low', diff.ciLow, 'fraction']);
        rows.push(['knockout', ko.scenario, m.horizon, 'diff_vs_baseline_ci_high', diff.ciHigh, 'fraction']);
      }
    }
    rows.push(['knockout', ko.scenario, '', 'final_median_balance', ko.nTP50, 'm3']);
  }

  return rows.map(csvRow).join('\n');
}

/** Build the reproducibility JSON payload for v0.3.0-freeze. */
export function buildReproducibilityPayload(result: SimulationResult) {
  return {
    generatedAt: new Date().toISOString(),
    modelVersion: MODEL_VERSION,
    scenario: {
      region: 'global',
      basis: 'consumption',
      startYear: result.summary.config.startYear,
      horizon: result.summary.config.horizon,
    },
    engine: {
      prng: 'xoshiro128** (SplitMix32 seeded, 32-bit Math.imul, no BigInt)',
      samplingMethod: result.summary.samplingMethod,
      ciMethod: result.summary.ciMethod,
      nReplicates: result.summary.nReplicates,
      equations: {
        cost: 'C(t) = (W_direct + k * W_indirect) * (1 + g1)^min(t, G1) * (1 + g2)^max(t - G1, 0)',
        ramp: 'ramp(t, L, R) = step(t > L) if R == 0 else clip((t - L) / R, 0, 1)',
        benefitDesal: 'B_desal(t) = s_desal * alpha_desal * (D_desal * theta_desal) * ramp(t, L_desal, R_desal) * (1 - rho_desal)',
        benefitSolarFood:
          'B_solar_food(t) = s_solar_food * alpha_solar_food * (phi * A_solar_food * (1 - r_solar_food)) * ramp(t, L_solar_food, R_solar_food) * (1 - rho_solar_food)',
        netBalance: 'N(t) = sum_{tau=1..t} (B_desal(tau) + B_solar_food(tau) - C(tau))',
        sustainedBreakEven:
          'earliest t in [1, T] such that N(tau) >= 0 for all tau in [t, T] (reverse cumulative minimum)',
      },
      statusNotice:
        'Deployment probabilities (p_*), AI attribution shares (alpha_*), rebound factors (rho_*), and desalination gains (theta_*) are exploratory PLACEHOLDER priors. illustrative_blue_water_displacement_share is a cropland-displacement proxy, not a measured agricultural blue-water displacement share.',
      parameters: GLOBAL_CONSUMPTION_PARAMETERS.map((def) => ({
        name: def.name,
        role: def.role,
        unit: def.unit,
        distribution: def.distribution,
        bounds: result.summary.config.parameters[def.name],
        status: def.status,
        confidence: def.confidence,
        source: def.source,
      })),
    },
    reproducibility: {
      note: `Same seed, configuration, and parameter bounds reproduce these results under model version ${MODEL_VERSION}.`,
    },
    config: result.summary.config,
    summary: result.summary,
    conditional: result.conditional,
    knockouts: result.knockouts,
    prcc: result.prcc,
    tornado: result.tornado,
    thresholdMap: result.thresholdMap,
    computeMs: result.computeMs,
  };
}

export const BLOB_REVOKE_DELAY_MS = 1000;

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), BLOB_REVOKE_DELAY_MS);
}

export function useExport(result: SimulationResult | null, canExport = Boolean(result)) {
  const exportCSV = useCallback(() => {
    if (!result || !canExport) return;
    downloadBlob(
      new Blob([buildEnsembleCSV(result)], { type: 'text/csv;charset=utf-8' }),
      ENSEMBLE_SUMMARY_CSV_FILENAME,
    );
  }, [result, canExport]);

  const exportJSON = useCallback(() => {
    if (!result || !canExport) return;
    downloadBlob(
      new Blob([JSON.stringify(buildReproducibilityPayload(result), null, 2)], {
        type: 'application/json',
      }),
      REPRODUCIBILITY_JSON_FILENAME,
    );
  }, [result, canExport]);

  const exportPNG = useCallback(
    (selector: string, filename = 'ai-water-break-even-chart.png') => {
      if (!result || !canExport) return;
      const svg = document.querySelector<SVGSVGElement>(`${selector} svg`);
      if (!svg) return;
      const width = svg.clientWidth || 1200;
      const height = svg.clientHeight || 640;
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(width));
      clone.setAttribute('height', String(height));
      const serialized = new XMLSerializer().serializeToString(clone);
      const svgUrl = URL.createObjectURL(
        new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' }),
      );
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = width * PNG_SCALE;
        canvas.height = height * PNG_SCALE;
        const context = canvas.getContext('2d');
        if (context) {
          context.scale(PNG_SCALE, PNG_SCALE);
          context.fillStyle = '#fffdf7';
          context.fillRect(0, 0, width, height);
          context.drawImage(image, 0, 0, width, height);
          canvas.toBlob((blob) => {
            if (blob) downloadBlob(blob, filename);
          }, 'image/png');
        }
        URL.revokeObjectURL(svgUrl);
      };
      image.onerror = () => URL.revokeObjectURL(svgUrl);
      image.src = svgUrl;
    },
    [result, canExport],
  );

  return { exportCSV, exportJSON, exportPNG };
}
