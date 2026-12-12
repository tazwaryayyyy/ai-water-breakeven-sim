import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, GLOBAL_CONSUMPTION_PARAMETERS } from '@/domain/model/parameters-catalog';
import { runSimulationSync, sanitizeConfig, unpackQuantiles } from '@/domain/model/simulation-engine';
import { MODEL_VERSION, type SimulationResult } from '@/domain/model/types';
import {
  BLOB_REVOKE_DELAY_MS,
  ENSEMBLE_SUMMARY_CSV_FILENAME,
  buildEnsembleCSV,
  buildReproducibilityPayload,
  csvEscape,
  useExport,
} from './useExport';

function buildResult(): SimulationResult {
  const config = sanitizeConfig({
    ...DEFAULT_CONFIG,
    simulations: 200,
    nReplicates: 4,
    horizon: 12,
    seed: 1234,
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
      cost: unpackQuantiles(raw.summary.costQuantiles, config.horizon),
      benefit: unpackQuantiles(raw.summary.benefitQuantiles, config.horizon),
      balance: unpackQuantiles(raw.summary.balanceQuantiles, config.horizon),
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
    knockouts: raw.knockouts,
    prcc: raw.prcc,
    tornado: raw.tornado,
    thresholdMap: null,
    computeMs: 1,
  };
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields;
}

describe('csvEscape', () => {
  it('leaves plain values untouched and quotes RFC 4180 special chars', () => {
    expect(csvEscape('Baseline')).toBe('Baseline');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
  });
});

describe('buildEnsembleCSV (v0.3.0-freeze)', () => {
  const result = buildResult();
  const csv = buildEnsembleCSV(result);
  const lines = csv.split('\n');

  it('uses an accurate filename and 6-column rectangular CSV rows', () => {
    expect(ENSEMBLE_SUMMARY_CSV_FILENAME).toBe('ai-water-break-even-ensemble-summary.csv');
    for (const line of lines) {
      expect(parseCsvLine(line)).toHaveLength(6);
    }
    expect(parseCsvLine(lines[0])).toEqual(['record', 'series', 'year', 'statistic', 'value', 'unit']);
  });

  it('includes v0.3.0-freeze metadata, 20 parameters, conditional strata, and CRN knockouts', () => {
    const parsed = lines.map(parseCsvLine);
    const meta = new Map(parsed.filter((f) => f[0] === 'meta').map((f) => [f[3], f[4]]));
    expect(meta.get('model_version')).toBe(MODEL_VERSION);
    expect(meta.get('scenario')).toBe('global/consumption');
    expect(meta.get('sampling_method')).toBe('replicate_lhs');
    expect(meta.get('ci_method')).toBe('replicate_lhs_t');
    expect(meta.get('volumes')).toBe('cubic meters (1 km3 = 1e9 m3)');

    const paramNames = new Set(parsed.filter((f) => f[0] === 'parameter').map((f) => f[1]));
    expect(paramNames.size).toBe(GLOBAL_CONSUMPTION_PARAMETERS.length);

    const trajectory = parsed.filter((f) => f[0] === 'trajectory');
    expect(trajectory).toHaveLength(3 * result.summary.config.horizon * 5);

    expect(parsed.some((f) => f[0] === 'conditional' && f[1] === 'solar_food')).toBe(true);
    expect(parsed.some((f) => f[0] === 'knockout' && f[1] === 'ceiling')).toBe(true);
  });
});

describe('buildReproducibilityPayload (v0.3.0-freeze)', () => {
  const payload = buildReproducibilityPayload(buildResult());

  it('documents exact two-pathway equations, provenance, and sampling methods', () => {
    expect(payload.modelVersion).toBe(MODEL_VERSION);
    expect(payload.scenario.region).toBe('global');
    expect(payload.scenario.basis).toBe('consumption');
    expect(payload.engine.parameters).toHaveLength(20);
    expect(payload.engine.equations.benefitDesal).toContain('D_desal * theta_desal');
    expect(payload.engine.equations.benefitSolarFood).toContain('phi * A_solar_food');
    expect(payload.engine.statusNotice).toContain('PLACEHOLDER');
  });
});

describe('deferred URL.revokeObjectURL on download', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not revoke object URL synchronously upon click and revokes after BLOB_REVOKE_DELAY_MS', () => {
    vi.useFakeTimers();
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-export');
    const clickSpy = vi.fn();
    const fakeDoc = {
      createElement: () => ({ href: '', download: '', click: clickSpy }),
    };
    vi.stubGlobal('document', fakeDoc);

    let triggerCsv: (() => void) | null = null;
    const result = buildResult();
    function Harness() {
      const { exportCSV } = useExport(result, true);
      triggerCsv = exportCSV;
      return null;
    }
    renderToStaticMarkup(createElement(Harness));
    triggerCsv!();

    expect(createSpy).toHaveBeenCalledOnce();
    expect(clickSpy).toHaveBeenCalledOnce();
    // Crucial assertion: browser download has not completed synchronously yet.
    expect(revokeSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(BLOB_REVOKE_DELAY_MS);
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-export');
    vi.unstubAllGlobals();
  });
});
