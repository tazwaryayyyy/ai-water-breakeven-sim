import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle } from 'lucide-react';
import { Tile } from '@/components/ui/Tile';
import { ProvenanceBadge } from '@/components/controls/ParameterScrubber';
import { formatKm3, formatKm3Number } from '@/lib/format';
import type {
  PrccDriver,
  ProvenanceStatus,
  SensitivityViewMode,
  TornadoBar,
} from '@/domain/model/types';

const TEAL = '#12766b';
const RUST = '#a34926';
const GRID = 'rgba(63,56,44,0.10)';
const TEXT = '#645c50';

export const SENSITIVITY_VIEW_LABELS: Record<SensitivityViewMode, string> = {
  prcc_nt: 'PRCC · Terminal N(T)',
  prcc_be_solar: 'PRCC · Break-Even | Solar Food',
  oat_tornado: 'Deterministic OAT Tornado · N(T)',
};

interface TornadoRow {
  label: string;
  offset: number;
  span: number;
  low: number;
  high: number;
  base: number;
}

interface PrccRow {
  parameter: string;
  label: string;
  value: number;
  status: ProvenanceStatus | 'deployment';
  confidence: string;
  dominanceWarning: boolean;
}

function buildOatRows(tornado: TornadoBar[], limit = 12): {
  rows: TornadoRow[];
  axisMin: number;
  axisMax: number;
} {
  const usable = tornado
    .filter(
      (bar) =>
        bar.swing > 0 &&
        Number.isFinite(bar.valLow) &&
        Number.isFinite(bar.valHigh) &&
        Number.isFinite(bar.base),
    )
    .slice(0, limit);
  const values = usable.flatMap((b) => [b.valLow, b.valHigh, b.base]);
  if (!values.length) return { rows: [], axisMin: 0, axisMax: 1e9 };
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const pad = (rawMax - rawMin) * 0.08 || Math.abs(rawMax) * 0.08 || 1e9;
  const axisMin = rawMin - pad;
  const axisMax = rawMax + pad;
  const rows = usable.map((b) => {
    const from = Math.min(b.valLow, b.valHigh);
    const to = Math.max(b.valLow, b.valHigh);
    return {
      label: b.label,
      offset: from - axisMin,
      span: to - from,
      low: b.valLow,
      high: b.valHigh,
      base: b.base,
    };
  });
  return { rows, axisMin, axisMax };
}

function buildPrccRows(prcc: PrccDriver[], mode: 'prcc_nt' | 'prcc_be_solar', limit = 12): PrccRow[] {
  if (mode === 'prcc_nt') {
    return prcc
      .filter((d): d is PrccDriver & { prcc: number } => d.prcc !== null && Number.isFinite(d.prcc))
      .sort((a, b) => Math.abs(b.prcc) - Math.abs(a.prcc))
      .slice(0, limit)
      .map((d) => ({
        parameter: d.parameter,
        label: d.label,
        value: d.prcc,
        status: d.status,
        confidence: d.confidence,
        dominanceWarning: d.dominanceWarning,
      }));
  }
  return prcc
    .filter(
      (d): d is PrccDriver & { absCorrBreakevenGivenSolarFood: number } =>
        d.absCorrBreakevenGivenSolarFood !== null &&
        Number.isFinite(d.absCorrBreakevenGivenSolarFood),
    )
    .sort((a, b) => b.absCorrBreakevenGivenSolarFood - a.absCorrBreakevenGivenSolarFood)
    .slice(0, limit)
    .map((d) => ({
      parameter: d.parameter,
      label: d.label,
      value: d.absCorrBreakevenGivenSolarFood,
      status: d.status,
      confidence: d.confidence,
      dominanceWarning: d.absCorrBreakevenGivenSolarFood > 0.85,
    }));
}

export function TornadoTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ dataKey?: string | number; payload?: TornadoRow }>;
}) {
  const row = payload?.find((entry) => entry.dataKey === 'span')?.payload;
  if (!active || !row) return null;
  return (
    <div className="min-w-[230px] border border-line bg-surface px-3 py-2.5 text-xs shadow-sm">
      <div className="mb-2 font-semibold text-ink">{row.label}</div>
      <div className="flex justify-between gap-6 tabular-nums">
        <span className="text-ink-soft">At low bound</span>
        <span className="font-medium text-ink">{formatKm3(row.low)}</span>
      </div>
      <div className="flex justify-between gap-6 tabular-nums">
        <span className="text-ink-soft">At high bound</span>
        <span className="font-medium text-ink">{formatKm3(row.high)}</span>
      </div>
      <div className="mt-1.5 flex justify-between gap-6 border-t border-dashed border-line pt-1.5 tabular-nums">
        <span className="text-muted">Deterministic base</span>
        <span className="text-ink-soft">{formatKm3(row.base)}</span>
      </div>
    </div>
  );
}

function PrccTooltip({
  active,
  payload,
  isSigned,
}: {
  active?: boolean;
  payload?: Array<{ payload?: PrccRow }>;
  isSigned: boolean;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="min-w-[230px] border border-line bg-surface px-3 py-2.5 text-xs shadow-sm">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="font-semibold text-ink">{row.label}</span>
        <ProvenanceBadge status={row.status} confidence={row.confidence} />
      </div>
      <div className="flex justify-between gap-6 tabular-nums">
        <span className="text-ink-soft">{isSigned ? 'Signed PRCC' : '|PRCC| on crossing year'}</span>
        <span className="font-semibold text-ink">
          {isSigned && row.value >= 0 ? '+' : ''}
          {row.value.toFixed(3)}
        </span>
      </div>
      {row.dominanceWarning && (
        <div className="mt-1.5 text-[11px] font-medium text-rust">
          Dominance warning (|PRCC| &gt; 0.85)
        </div>
      )}
    </div>
  );
}

export interface SensitivityTornadoProps {
  prcc: PrccDriver[];
  tornado: TornadoBar[];
  viewMode: SensitivityViewMode;
  resultHorizon: number;
  onViewModeChange: (mode: SensitivityViewMode) => void;
}

/**
 * Sensitivity panel supporting Partial Rank Correlation Coefficients (PRCC)
 * on terminal N(T), conditional PRCC on break-even year given solar-food
 * deployment, and the exact deterministic OAT tornado in km³.
 */
export function SensitivityTornado({
  prcc,
  tornado,
  viewMode,
  resultHorizon,
  onViewModeChange,
}: SensitivityTornadoProps) {
  const isOat = viewMode === 'oat_tornado';
  const isSignedPrcc = viewMode === 'prcc_nt';

  const prccRows = useMemo(
    () => (isOat ? [] : buildPrccRows(prcc, viewMode)),
    [isOat, prcc, viewMode],
  );
  const oat = useMemo(() => (isOat ? buildOatRows(tornado) : { rows: [], axisMin: 0, axisMax: 1 }), [isOat, tornado]);

  const dominanceDrivers = prccRows.filter((r) => r.dominanceWarning);
  const topPrcc = prccRows[0];
  const topOat = oat.rows[0];

  return (
    <Tile
      index="05"
      title="Sensitivity & dominance diagnostics"
      note={
        isOat
          ? `Deterministic one-at-a-time N(${resultHorizon}) swing (km³) across parameter [low, high] bounds.`
          : isSignedPrcc
            ? `Partial Rank Correlation Coefficients (PRCC) on cumulative terminal balance N(${resultHorizon}).`
            : 'Absolute PRCC on break-even timing among runs where solar food deploys (s_solar_food = 1).'
      }
      className="xl:col-span-6"
      data-testid="chart-sensitivity"
      actions={
        <label className="flex items-center gap-2 text-xs text-muted">
          View
          <select
            aria-label="Sensitivity diagnostic"
            value={viewMode}
            onChange={(event) => onViewModeChange(event.target.value as SensitivityViewMode)}
            className="min-h-8 cursor-pointer border border-line bg-surface px-2.5 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-teal"
          >
            {(Object.keys(SENSITIVITY_VIEW_LABELS) as SensitivityViewMode[]).map((key) => (
              <option key={key} value={key}>
                {SENSITIVITY_VIEW_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
      }
      footer={
        isOat
          ? 'Deterministic base uses uniform midpoints and triangular modes, perturbing one parameter at a time to its [low, high] bounds.'
          : 'PRCC controls for linear correlation of all other active priors on ranks. |PRCC| > 0.85 triggers a dominance warning for sourcing priority.'
      }
    >
      {!isOat && dominanceDrivers.length > 0 && (
        <div
          role="status"
          className="mb-3 flex items-start gap-2 border border-rust/40 bg-rust/[0.05] px-3 py-2 text-xs text-ink"
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-rust" aria-hidden="true" />
          <span>
            <strong className="font-semibold">Dominance flag (|PRCC| &gt; 0.85):</strong>{' '}
            {dominanceDrivers.map((d) => `${d.label} (${d.value.toFixed(2)})`).join(', ')}.
          </span>
        </div>
      )}

      {isOat && topOat && (
        <p className="sr-only" data-testid="sensitivity-sr-summary">
          Deterministic OAT tornado over {resultHorizon} years. Largest swing: {topOat.label} (from{' '}
          {formatKm3(topOat.low)} to {formatKm3(topOat.high)}; base {formatKm3(topOat.base)}).
        </p>
      )}
      {!isOat && topPrcc && (
        <p className="sr-only" data-testid="sensitivity-sr-summary">
          {SENSITIVITY_VIEW_LABELS[viewMode]} over {resultHorizon} years. Top driver:{' '}
          {topPrcc.label} ({topPrcc.value.toFixed(3)}).
        </p>
      )}

      <div className="h-[340px] w-full" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          {isOat ? (
            <BarChart
              data={oat.rows}
              layout="vertical"
              margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
              barCategoryGap="24%"
            >
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis
                type="number"
                domain={[oat.axisMin, oat.axisMax]}
                tickLine={false}
                axisLine={{ stroke: GRID }}
                tick={{ fill: TEXT, fontSize: 11 }}
                tickFormatter={(value: number) => `${formatKm3Number(value)}`}
              />
              <YAxis
                type="category"
                dataKey="label"
                width={175}
                tickLine={false}
                axisLine={false}
                tick={{ fill: '#3f382c', fontSize: 11 }}
              />
              <Tooltip cursor={{ fill: 'rgba(63,56,44,0.04)' }} content={<TornadoTooltip />} />
              <Bar dataKey="offset" stackId="tornado" fill="transparent" isAnimationActive={false} />
              <Bar
                dataKey="span"
                stackId="tornado"
                fill={RUST}
                radius={[1, 1, 1, 1]}
                barSize={12}
                isAnimationActive={false}
              />
              {oat.rows[0] && (
                <ReferenceLine
                  x={oat.rows[0].base}
                  stroke="rgba(63,56,44,0.65)"
                  strokeDasharray="3 3"
                  label={{ value: 'Base', position: 'insideBottomRight', fill: TEXT, fontSize: 11 }}
                />
              )}
            </BarChart>
          ) : (
            <BarChart
              data={prccRows}
              layout="vertical"
              margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
              barCategoryGap="24%"
            >
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis
                type="number"
                domain={isSignedPrcc ? [-1, 1] : [0, 1]}
                tickLine={false}
                axisLine={{ stroke: GRID }}
                tick={{ fill: TEXT, fontSize: 11 }}
                tickFormatter={(v: number) => v.toFixed(1)}
              />
              <YAxis
                type="category"
                dataKey="label"
                width={175}
                tickLine={false}
                axisLine={false}
                tick={{ fill: '#3f382c', fontSize: 11 }}
              />
              <Tooltip
                cursor={{ fill: 'rgba(63,56,44,0.04)' }}
                content={<PrccTooltip isSigned={isSignedPrcc} />}
              />
              {isSignedPrcc && <ReferenceLine x={0} stroke="rgba(63,56,44,0.55)" />}
              <Bar dataKey="value" barSize={12} radius={[1, 1, 1, 1]} isAnimationActive={false}>
                {prccRows.map((row) => (
                  <Cell
                    key={row.parameter}
                    fill={!isSignedPrcc ? TEAL : row.value >= 0 ? TEAL : RUST}
                  />
                ))}
              </Bar>
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </Tile>
  );
}
