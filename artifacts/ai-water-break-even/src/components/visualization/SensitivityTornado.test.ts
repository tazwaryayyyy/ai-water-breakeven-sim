import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { KnockoutOutcome, PrccDriver, TornadoBar } from '@/domain/model/types';
import { SensitivityTornado, TornadoTooltip } from './SensitivityTornado';
import { ScenarioComparison } from './ScenarioComparison';
import { ThresholdMapTile } from './ThresholdMapTile';
import { DEFAULT_CONFIG } from '@/domain/model/parameters-catalog';

const SAMPLE_PRCC: PrccDriver[] = [
  {
    parameter: 'p_solar_food',
    label: 'Solar-food deployment probability (p_solar_food)',
    prcc: 0.72,
    absPrcc: 0.72,
    absCorrBreakeven: 0.88,
    absCorrBreakevenGivenSolarFood: null,
    status: 'PLACEHOLDER',
    confidence: 'C',
    dominanceWarning: false,
    breakevenDominanceWarning: true,
  },
  {
    parameter: 'L_solar_food',
    label: 'Solar-food deployment lag (L_solar_food)',
    prcc: -0.58,
    absPrcc: 0.58,
    absCorrBreakeven: 0.35,
    absCorrBreakevenGivenSolarFood: 0.64,
    status: 'assumption',
    confidence: 'C',
    dominanceWarning: false,
    breakevenDominanceWarning: false,
  },
];

const SAMPLE_TORNADO: TornadoBar[] = [
  {
    parameter: 'illustrative_blue_water_displacement_share',
    label: 'Land-displacement proxy share (φ)',
    base: 100e9,
    valLow: -40e9,
    valHigh: 350e9,
    swing: 390e9,
    lowInput: 0,
    highInput: 0.13,
  },
];

const SAMPLE_KNOCKOUTS: KnockoutOutcome[] = [
  {
    scenario: 'baseline',
    label: 'Baseline',
    description: 'Unmodified active priors.',
    milestones: [
      {
        horizon: 50,
        calendarYear: 2077,
        probability: 0.323,
        se: 0.01,
        ciLow: 0.303,
        ciHigh: 0.343,
        count: 8075,
      },
    ],
    pairedDiffs: {},
    pNever: 0.677,
    ciLowNever: 0.657,
    ciHighNever: 0.697,
    beYearMedian: 36,
    nTP50: -12e9,
  },
];

describe('SensitivityTornado modes and km³ formatting', () => {
  it('renders PRCC mode and OAT tornado mode cleanly', () => {
    const prccHtml = renderToStaticMarkup(
      createElement(SensitivityTornado, {
        prcc: SAMPLE_PRCC,
        tornado: SAMPLE_TORNADO,
        viewMode: 'prcc_nt',
        resultHorizon: 50,
        onViewModeChange: () => {},
      }),
    );
    expect(prccHtml).toContain('Partial Rank Correlation Coefficients (PRCC)');
    expect(prccHtml).toContain('0.720');

    const oatHtml = renderToStaticMarkup(
      createElement(SensitivityTornado, {
        prcc: SAMPLE_PRCC,
        tornado: SAMPLE_TORNADO,
        viewMode: 'oat_tornado',
        resultHorizon: 50,
        onViewModeChange: () => {},
      }),
    );
    expect(oatHtml).toContain('-40.0 km³');
    expect(oatHtml).toContain('350 km³');
    expect(oatHtml).toContain('100 km³');
  });

  it('formats TornadoTooltip values in km³', () => {
    const tooltipHtml = renderToStaticMarkup(
      createElement(TornadoTooltip, {
        active: true,
        payload: [
          {
            dataKey: 'span',
            payload: {
              label: 'Land-displacement proxy share (φ)',
              offset: 0,
              span: 390e9,
              low: -40e9,
              high: 350e9,
              base: 100e9,
            },
          },
        ],
      }),
    );
    expect(tooltipHtml).toContain('-40.0 km³');
    expect(tooltipHtml).toContain('350 km³');
    expect(tooltipHtml).toContain('100 km³');
  });
});

describe('ScenarioComparison (knockouts) and ThresholdMapTile', () => {
  it('renders paired CRN knockout summary rows', () => {
    const html = renderToStaticMarkup(
      createElement(ScenarioComparison, {
        knockouts: SAMPLE_KNOCKOUTS,
        horizon: 50,
      }),
    );
    expect(html).toContain('Baseline');
    expect(html).toContain('32.3%');
    expect(html).toContain('-12.0 km³');
  });

  it('surfaces contradictory threshold error cleanly', () => {
    const html = renderToStaticMarkup(
      createElement(ThresholdMapTile, {
        thresholdConfig: {
          ...DEFAULT_CONFIG.threshold,
          xKey: 'p_desal',
          conditional: 'desal',
        },
        maxHorizon: 50,
        thresholdMap: {
          xKey: 'p_desal',
          yKey: 'g_global',
          horizon: 30,
          evalHorizon: 50,
          grid: 9,
          nPerCell: 1000,
          conditional: 'desal',
          xValues: [],
          yValues: [],
          cells: [],
          error: 'Contradictory settings: cannot sweep p_desal with conditional=desal',
        },
        onChange: () => {},
      }),
    );
    expect(html).toContain('Contradictory settings');
  });
});
