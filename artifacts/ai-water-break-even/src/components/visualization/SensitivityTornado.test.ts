import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ScenarioOutcome, SensitivityResult } from '@/domain/model/types';
import {
  SensitivityTornado,
  TornadoTooltip,
  formatSensitivityValue,
} from './SensitivityTornado';
import { ScenarioComparison } from './ScenarioComparison';

const SAMPLE_RESULTS: SensitivityResult[] = [
  {
    key: 'savingsPotential',
    label: 'Savings potential',
    low: -1200,
    high: 4800,
    influence: 6000,
    baseline: 1500,
    lowValue: 1200,
    highValue: 1800,
  },
];

const SAMPLE_OUTCOMES: ScenarioOutcome[] = [
  {
    name: 'Baseline',
    color: '#12766b',
    description: 'Current slider assumptions, unchanged.',
    medianBalance: [-100, 200, 500],
    probability30: 0.6,
    probability50: 0.8,
    medianBreakEvenYear: 2,
    finalMedianBalance: 500,
    finalMedianBurden: 300,
  },
];

describe('SensitivityTornado stale metric separation', () => {
  it('formats a finalBalance result in M m³ even when selectedMetric changes to meanCappedYear', () => {
    const html = renderToStaticMarkup(
      createElement(SensitivityTornado, {
        results: SAMPLE_RESULTS,
        selectedMetric: 'meanCappedYear',
        resultMetric: 'finalBalance',
        resultHorizon: 50,
        selectedHorizon: 50,
        onMetricChange: () => {},
      }),
    );

    // Dropdown selects the user's chosen selectedMetric
    expect(html).toContain('<option value="meanCappedYear" selected="">Mean capped crossing year</option>');

    // Accessible summary uses resultMetric (Final net balance in M m³), never Y-year formatting
    expect(html).toContain('Final net balance');
    expect(html).toContain('-1,200 M m³');
    expect(html).toContain('4,800 M m³');
    expect(html).not.toContain('Y-1200.0');
    expect(html).not.toContain('Y4800.0');

    // Concise reconciliation notice explains the mismatch
    expect(html).toContain('Showing the previous completed results using');
    expect(html).toContain('Mean capped crossing year will appear after recomputation.');
  });

  it('omits the reconciliation notice when selectedMetric and resultMetric match', () => {
    const html = renderToStaticMarkup(
      createElement(SensitivityTornado, {
        results: SAMPLE_RESULTS,
        selectedMetric: 'finalBalance',
        resultMetric: 'finalBalance',
        resultHorizon: 50,
        selectedHorizon: 50,
        onMetricChange: () => {},
      }),
    );
    expect(html).not.toContain('sensitivity-metric-stale-note');
  });

  it('formats TornadoTooltip with the completed resultMetric', () => {
    const tooltipHtml = renderToStaticMarkup(
      createElement(TornadoTooltip, {
        active: true,
        baseline: 1500,
        metric: 'finalBalance',
        payload: [
          {
            dataKey: 'span',
            payload: {
              label: 'Savings potential',
              offset: 0,
              span: 6000,
              low: -1200,
              high: 4800,
              baseline: 1500,
            },
          },
        ],
      }),
    );
    expect(tooltipHtml).toContain('-1,200 M m³');
    expect(tooltipHtml).toContain('4,800 M m³');
    expect(tooltipHtml).toContain('1,500 M m³');
    expect(formatSensitivityValue('meanCappedYear', 12.34)).toBe('Y12.3');
  });
});

describe('ScenarioComparison stale load protection', () => {
  it('disables Load buttons and shows paused note when results are stale or recomputing', () => {
    const html = renderToStaticMarkup(
      createElement(ScenarioComparison, {
        outcomes: SAMPLE_OUTCOMES,
        horizon: 3,
        onApply: () => {},
        loadDisabled: true,
      }),
    );
    expect(html).toContain('scenario-load-paused-note');
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-label="Load Baseline assumptions"');
  });

  it('enables Load buttons when results match the active configuration', () => {
    const html = renderToStaticMarkup(
      createElement(ScenarioComparison, {
        outcomes: SAMPLE_OUTCOMES,
        horizon: 3,
        onApply: () => {},
        loadDisabled: false,
      }),
    );
    expect(html).not.toContain('scenario-load-paused-note');
    expect(html).not.toContain('disabled=""');
  });
});
