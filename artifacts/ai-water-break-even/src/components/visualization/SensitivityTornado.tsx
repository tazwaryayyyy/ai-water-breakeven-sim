import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Tile } from '@/components/ui/Tile';
import { formatPercent, formatWater } from '@/lib/format';
import {
  SENSITIVITY_METRIC_LABELS,
  type SensitivityMetric,
  type SensitivityResult,
} from '@/domain/model/types';

const RUST = '#a34926';
const GRID = 'rgba(63,56,44,0.10)';
const TEXT = '#645c50';

export function formatSensitivityValue(metric: SensitivityMetric, value: number): string {
  switch (metric) {
    case 'finalBalance':
      return `${formatWater(value)} M m³`;
    case 'meanCappedYear':
      return `Y${value.toFixed(1)}`;
    default:
      return formatPercent(value, 1);
  }
}

interface TornadoRow {
  label: string;
  offset: number;
  span: number;
  low: number;
  high: number;
}

function buildRows(results: SensitivityResult[]): { rows: TornadoRow[]; axisMin: number; axisMax: number } {
  // Invalid (non-finite) outcomes must not silently become numerical bars.
  const usable = results.filter(
    (result) =>
      Number.isFinite(result.low) && Number.isFinite(result.high) && Number.isFinite(result.baseline),
  );
  const values = usable.flatMap((result) => [result.low, result.high, result.baseline]);
  if (!values.length) return { rows: [], axisMin: 0, axisMax: 1 };
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const pad = (rawMax - rawMin) * 0.06 || Math.abs(rawMax) * 0.06 || 1;
  const axisMin = rawMin - pad;
  const axisMax = rawMax + pad;
  const rows = usable.map((result) => {
    const from = Math.min(result.low, result.high);
    const to = Math.max(result.low, result.high);
    return {
      label: result.label,
      offset: from - axisMin,
      span: to - from,
      low: result.low,
      high: result.high,
    };
  });
  return { rows, axisMin, axisMax };
}

export function TornadoTooltip({
  active,
  payload,
  baseline,
  metric,
}: {
  active?: boolean;
  payload?: Array<{ dataKey?: string | number; payload?: TornadoRow & { baseline: number } }>;
  baseline: number;
  metric: SensitivityMetric;
}) {
  const row = payload?.find((entry) => entry.dataKey === 'span')?.payload;
  if (!active || !row) return null;
  return (
    <div className="min-w-[220px] border border-line bg-surface px-3 py-2.5 text-xs shadow-sm">
      <div className="mb-2 font-semibold text-ink">{row.label}</div>
      <div className="flex justify-between gap-6 tabular-nums">
        <span className="text-ink-soft">Outcome at low setting</span>
        <span className="font-medium text-ink">{formatSensitivityValue(metric, row.low)}</span>
      </div>
      <div className="flex justify-between gap-6 tabular-nums">
        <span className="text-ink-soft">Outcome at high setting</span>
        <span className="font-medium text-ink">{formatSensitivityValue(metric, row.high)}</span>
      </div>
      <div className="mt-1.5 flex justify-between gap-6 border-t border-dashed border-line pt-1.5 tabular-nums">
        <span className="text-muted">Baseline outcome</span>
        <span className="text-ink-soft">{formatSensitivityValue(metric, baseline)}</span>
      </div>
    </div>
  );
}

export interface SensitivityTornadoProps {
  results: SensitivityResult[];
  /** Metric currently selected by the user for the next/in-flight simulation. */
  selectedMetric: SensitivityMetric;
  /** Metric used to compute the currently displayed `results`. */
  resultMetric: SensitivityMetric;
  /** Horizon of the completed result (kept explicit for interpretation). */
  resultHorizon: number;
  /** Active configuration horizon determining selectable metrics. */
  selectedHorizon: number;
  onMetricChange: (metric: SensitivityMetric) => void;
}

/** Metric options whose probability milestone falls within the horizon. */
export function selectableSensitivityMetrics(horizon: number): SensitivityMetric[] {
  return (Object.keys(SENSITIVITY_METRIC_LABELS) as SensitivityMetric[])
    .filter((key) => key !== 'probability30' || horizon >= 30)
    .filter((key) => key !== 'probability50' || horizon >= 50);
}

/**
 * One-at-a-time low/high tornado ranking all eight parameters by outcome
 * swing |high − low| with the remaining seven assumptions held fixed.
 *
 * Always formats displayed bars, axes, tooltips, and accessible descriptions
 * using `resultMetric` (never `selectedMetric`) so a previous completed run is
 * never mislabeled while a new metric is computing.
 */
export function SensitivityTornado({
  results,
  selectedMetric,
  resultMetric,
  resultHorizon,
  selectedHorizon,
  onMetricChange,
}: SensitivityTornadoProps) {
  const { rows, axisMin, axisMax } = useMemo(() => buildRows(results), [results]);
  const baseline = results[0]?.baseline ?? 0;
  const topResult = results[0];
  const metricPending = results.length > 0 && selectedMetric !== resultMetric;

  return (
    <Tile
      index="05"
      title="One-at-a-time sensitivity"
      note="Outcome response when each assumption moves low ↔ high while all other assumptions are held fixed."
      className="xl:col-span-7"
      data-testid="chart-sensitivity"
      actions={
        <label className="flex items-center gap-2 text-xs text-muted">
          Outcome
          <select
            aria-label="Sensitivity outcome"
            value={selectedMetric}
            onChange={(event) => onMetricChange(event.target.value as SensitivityMetric)}
            className="min-h-8 cursor-pointer border border-line bg-surface px-2.5 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-teal"
          >
            {selectableSensitivityMetrics(selectedHorizon).map((key) => (
              <option key={key} value={key}>
                {SENSITIVITY_METRIC_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
      }
      footer={
        'One-at-a-time low/high probes run up to 1,200 paths with paired deterministic seeds per parameter (others held fixed), ranked by output swing |high − low|. This shows local perturbation response, not variance-based global sensitivity or share of total uncertainty. Mean capped crossing year caps non-crossing paths at the horizon.'
      }
    >
      {metricPending && (
        <p
          role="status"
          data-testid="sensitivity-metric-stale-note"
          className="mb-3 border border-teal/40 bg-teal/[0.07] px-3 py-2 text-xs leading-relaxed text-ink"
        >
          Showing the previous completed results using{' '}
          <strong className="font-semibold">{SENSITIVITY_METRIC_LABELS[resultMetric]}</strong>.{' '}
          {SENSITIVITY_METRIC_LABELS[selectedMetric]} will appear after recomputation.
        </p>
      )}
      {topResult && (
        <p className="sr-only" data-testid="sensitivity-sr-summary">
          One-at-a-time sensitivity tornado for {SENSITIVITY_METRIC_LABELS[resultMetric]} over{' '}
          {resultHorizon} years. Largest output response under the selected perturbations is{' '}
          {topResult.label} (from {formatSensitivityValue(resultMetric, topResult.low)} at low
          setting to {formatSensitivityValue(resultMetric, topResult.high)} at high setting; baseline{' '}
          {formatSensitivityValue(resultMetric, baseline)}).
        </p>
      )}
      <div className="h-[330px] w-full" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={rows}
            layout="vertical"
            margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
            barCategoryGap="28%"
          >
            <CartesianGrid stroke={GRID} horizontal={false} />
            <XAxis
              type="number"
              domain={[axisMin, axisMax]}
              tickLine={false}
              axisLine={{ stroke: GRID }}
              tick={{ fill: TEXT, fontSize: 11 }}
              tickFormatter={(value: number) => formatSensitivityValue(resultMetric, value)}
            />
            <YAxis
              type="category"
              dataKey="label"
              width={136}
              tickLine={false}
              axisLine={false}
              tick={{ fill: '#3f382c', fontSize: 11 }}
            />
            <Tooltip
              cursor={{ fill: 'rgba(63,56,44,0.04)' }}
              content={<TornadoTooltip baseline={baseline} metric={resultMetric} />}
            />
            <Bar dataKey="offset" stackId="tornado" fill="transparent" isAnimationActive={false} />
            <Bar
              dataKey="span"
              stackId="tornado"
              fill={RUST}
              radius={[1, 1, 1, 1]}
              barSize={13}
              isAnimationActive={false}
            />
            <ReferenceLine
              x={baseline}
              stroke="rgba(63,56,44,0.6)"
              strokeDasharray="3 3"
              label={{ value: 'Baseline', position: 'insideBottomRight', fill: TEXT, fontSize: 11 }}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Tile>
  );
}
