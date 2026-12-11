import { useMemo, type ReactElement } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Button } from '@/components/ui/Button';
import { Tile } from '@/components/ui/Tile';
import { formatWater } from '@/lib/format';
import type { SimulationSummary } from '@/domain/model/types';

const TEAL = '#12766b';
const RUST = '#a34926';
const INK = '#3f382c';
const GRID = 'rgba(63,56,44,0.10)';
const TEXT = '#645c50';
/** Neutral uncertainty ink for the pointwise net-balance percentile bands. */
const BAND_WIDE = 'rgba(63,56,44,0.08)';
const BAND_MID = 'rgba(63,56,44,0.16)';

export interface BalancePoint {
  year: number;
  burden: number;
  savings: number;
  net: number;
  band90Base: number;
  band90Span: number;
  band50Base: number;
  band50Span: number;
  netP5: number;
  netP25: number;
  netP75: number;
  netP95: number;
}

/**
 * Construct stacked-area chart points from year-specific pointwise percentiles.
 * With Recharts `stackOffset="none"` (default), stacking `band90Base` (= p5)
 * with `band90Span` (= p95 − p5) renders the exact [p5, p95] interval even
 * when p5 < 0 and p95 > 0. Similarly `band50Base` (= p25) + `band50Span`
 * (= p75 − p25) renders [p25, p75].
 */
export function buildBalanceChartData(summary: SimulationSummary): BalancePoint[] {
  const { years, burden, savings, balance } = summary;
  return years.map((year, i) => {
    const p5 = balance.p5[i];
    const p25 = balance.p25[i];
    const p75 = balance.p75[i];
    const p95 = balance.p95[i];
    return {
      year,
      burden: burden.median[i],
      savings: savings.median[i],
      net: balance.median[i],
      band90Base: p5,
      band90Span: p95 - p5,
      band50Base: p25,
      band50Span: p75 - p25,
      netP5: p5,
      netP25: p25,
      netP75: p75,
      netP95: p95,
    };
  });
}

/** First year the median net-balance trajectory is ≥ 0 and stays ≥ 0 to the horizon. */
export function medianCrossing(data: BalancePoint[]): number | null {
  for (let i = 0; i < data.length; i++) {
    if (data[i].net >= 0 && data.slice(i).every((point) => point.net >= 0)) {
      return data[i].year;
    }
  }
  return null;
}

interface TooltipEntry {
  dataKey?: string | number;
  payload?: BalancePoint;
}

function BalanceTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: number | string;
}) {
  const point = payload?.find((entry) => entry.dataKey === 'net')?.payload;
  if (!active || !point) return null;
  const row = (color: string, name: string, value: number): ReactElement => (
    <div key={name} className="flex items-center justify-between gap-6">
      <span className="flex items-center gap-2 text-ink-soft">
        <i className="inline-block h-[2px] w-4" style={{ backgroundColor: color }} />
        {name}
      </span>
      <span className="font-medium text-ink tabular-nums">{formatWater(value)} M m³</span>
    </div>
  );
  return (
    <div className="min-w-[240px] border border-line bg-surface px-3 py-2.5 text-xs shadow-sm">
      <div className="mb-2 font-semibold text-ink">Year {label} (pointwise)</div>
      {row(RUST, 'Cumulative burden median', point.burden)}
      {row(TEAL, 'Cumulative savings median', point.savings)}
      {row(INK, 'Net balance median', point.net)}
      <div className="mt-1.5 space-y-0.5 border-t border-dashed border-line pt-1.5 text-muted tabular-nums">
        <div>
          Net p25–p75: {formatWater(point.netP25)} … {formatWater(point.netP75)}
        </div>
        <div>
          Net p5–p95: {formatWater(point.netP5)} … {formatWater(point.netP95)}
        </div>
      </div>
    </div>
  );
}

interface MainBalanceChartProps {
  summary: SimulationSummary | null;
  onExportPNG: (selector: string) => void;
  exportDisabled?: boolean;
  isStale?: boolean;
}

/**
 * The anchor visual: pointwise year-specific medians for burden, savings, and
 * net balance with stacked-area pointwise 25th–75th and 5th–95th percentile
 * intervals around net balance, plus the median trajectory's sustained crossing
 * marker. Animations off for smooth scrubbing.
 */
export function MainBalanceChart({
  summary,
  onExportPNG,
  exportDisabled = false,
  isStale = false,
}: MainBalanceChartProps) {
  const data = useMemo(() => (summary ? buildBalanceChartData(summary) : []), [summary]);
  const crossing = useMemo(() => (data.length ? medianCrossing(data) : null), [data]);
  const domain = useMemo<['dataMin' | number, 'dataMax' | number]>(() => {
    if (!data.length) return ['dataMin', 'dataMax'];
    let min = 0;
    let max = 0;
    for (const point of data) {
      min = Math.min(min, point.netP5, point.burden, point.savings);
      max = Math.max(max, point.netP95, point.burden, point.savings);
    }
    const pad = (max - min) * 0.05;
    return [min - pad, max + pad];
  }, [data]);

  const lastPoint = data.length ? data[data.length - 1] : null;
  const pngDisabled = exportDisabled || !summary;

  return (
    <Tile
      index="03"
      title="Cumulative water balance"
      note="Pointwise, year-specific medians with 25th–75th and 5th–95th percentile intervals around net balance (M m³)."
      className="xl:col-span-12"
      data-testid="chart-cumulative-balance"
      actions={
        <Button
          size="sm"
          variant="outline"
          disabled={pngDisabled}
          title={
            isStale
              ? 'Chart export paused while results recompute'
              : 'Export cumulative balance chart as PNG'
          }
          aria-label="Export cumulative balance chart as PNG"
          onClick={() => onExportPNG('[data-testid="chart-cumulative-balance"]')}
        >
          Chart PNG
        </Button>
      }
      footer={
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <span className="flex items-center gap-2 text-ink-soft">
              <i className="inline-block h-[2.5px] w-5" style={{ backgroundColor: RUST }} /> Burden median
            </span>
            <span className="flex items-center gap-2 text-ink-soft">
              <i className="inline-block h-[2.5px] w-5" style={{ backgroundColor: TEAL }} /> Savings median
            </span>
            <span className="flex items-center gap-2 text-ink-soft">
              <i
                className="inline-block h-0 w-5 border-t-2 border-dashed"
                style={{ borderColor: INK }}
              />
              Net median (dashed)
            </span>
            <span className="flex items-center gap-2 text-ink-soft">
              <i className="inline-block h-3 w-4 border border-line" style={{ backgroundColor: BAND_WIDE }} />
              Net p5–p95
            </span>
            <span className="flex items-center gap-2 text-ink-soft">
              <i className="inline-block h-3 w-4 border border-line" style={{ backgroundColor: BAND_MID }} />
              Net p25–p75
            </span>
            {crossing !== null ? (
              <span className="text-ink-soft">Median trajectory&apos;s sustained crossing: year {crossing}</span>
            ) : (
              <span className="text-rust">Median trajectory does not sustain break-even within the horizon</span>
            )}
          </div>
          <p className="text-xs text-muted">
            Intervals are pointwise year-by-year percentile ranges (not simultaneous trajectory bands).
            Each series computes its own median independently, so median net balance does not generally
            equal median savings minus median burden.
          </p>
        </div>
      }
    >
      {lastPoint && (
        <p className="sr-only">
          Cumulative water balance chart over {lastPoint.year} years. At year {lastPoint.year},
          median cumulative burden is {formatWater(lastPoint.burden)} M m³, median cumulative
          savings is {formatWater(lastPoint.savings)} M m³, and median net balance is{' '}
          {formatWater(lastPoint.net)} M m³ (pointwise 5th to 95th percentile range:{' '}
          {formatWater(lastPoint.netP5)} to {formatWater(lastPoint.netP95)} M m³).{' '}
          {crossing !== null
            ? `The median net-balance trajectory sustains break-even starting at year ${crossing}.`
            : 'The median net-balance trajectory does not sustain break-even within the horizon.'}
        </p>
      )}
      <div className="h-[380px] w-full sm:h-[400px]" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 12, right: 10, left: 0, bottom: 4 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis
              dataKey="year"
              tickLine={false}
              axisLine={false}
              tick={{ fill: TEXT, fontSize: 11 }}
              tickFormatter={(year: number) => `Y${year}`}
              minTickGap={20}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tick={{ fill: TEXT, fontSize: 11 }}
              width={56}
              domain={domain}
              tickFormatter={(value: number) => formatWater(value)}
            />
            <Tooltip content={<BalanceTooltip />} cursor={{ stroke: 'rgba(63,56,44,0.25)' }} />
            <ReferenceLine
              y={0}
              stroke="rgba(63,56,44,0.65)"
              strokeDasharray="4 4"
              label={{ value: 'Break-even', position: 'insideTopLeft', fill: TEXT, fontSize: 11 }}
            />
            {/* Pointwise 5th–95th percentile band: transparent p5 base + (p95 - p5) span. */}
            <Area
              isAnimationActive={false}
              dataKey="band90Base"
              stackId="b90"
              stroke="none"
              fill="transparent"
              legendType="none"
            />
            <Area
              isAnimationActive={false}
              dataKey="band90Span"
              stackId="b90"
              stroke="none"
              fill={BAND_WIDE}
              legendType="none"
            />
            {/* Pointwise 25th–75th percentile band on its own stack. */}
            <Area
              isAnimationActive={false}
              dataKey="band50Base"
              stackId="b50"
              stroke="none"
              fill="transparent"
              legendType="none"
            />
            <Area
              isAnimationActive={false}
              dataKey="band50Span"
              stackId="b50"
              stroke="none"
              fill={BAND_MID}
              legendType="none"
            />
            <Line
              isAnimationActive={false}
              type="monotone"
              dataKey="burden"
              stroke={RUST}
              strokeWidth={2.5}
              dot={false}
            />
            <Line
              isAnimationActive={false}
              type="monotone"
              dataKey="savings"
              stroke={TEAL}
              strokeWidth={2.5}
              dot={false}
            />
            <Line
              isAnimationActive={false}
              type="monotone"
              dataKey="net"
              stroke={INK}
              strokeWidth={1.6}
              strokeDasharray="5 4"
              dot={false}
            />
            {crossing !== null && (
              <ReferenceLine
                x={crossing}
                stroke={TEAL}
                strokeDasharray="3 3"
                label={{
                  value: `Median · Y${crossing}`,
                  position: 'insideTopRight',
                  fill: TEAL,
                  fontSize: 11,
                }}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Tile>
  );
}
