import { useMemo, useState, type ReactElement } from 'react';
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
import { formatKm3, formatKm3Number } from '@/lib/format';
import type { SimulationSummary } from '@/domain/model/types';

const TEAL = '#12766b';
const RUST = '#a34926';
const INK = '#211c15';
const GRID = 'rgba(63,56,44,0.10)';
const TEXT = '#645c50';
const BAND_WIDE = 'rgba(63,56,44,0.08)';
const BAND_MID = 'rgba(63,56,44,0.17)';

export type MainChartMode = 'cumulative_balance' | 'annual_flows';

export interface BalancePoint {
  year: number;
  calendarYear: number;
  cost: number;
  costP25: number;
  costP75: number;
  benefit: number;
  benefitP25: number;
  benefitP75: number;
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
 * Construct stacked-area chart points from pointwise percentiles (stored in m³,
 * formatted as km³ = 1e9 m³ on axes and tooltips).
 */
export function buildBalanceChartData(summary: SimulationSummary): BalancePoint[] {
  const { years, calendarYears, cost, benefit, balance } = summary;
  return years.map((year, i) => {
    const p5 = balance.p5[i];
    const p25 = balance.p25[i];
    const p75 = balance.p75[i];
    const p95 = balance.p95[i];
    return {
      year,
      calendarYear: calendarYears[i] ?? summary.config.startYear + year,
      cost: cost.median[i],
      costP25: cost.p25[i],
      costP75: cost.p75[i],
      benefit: benefit.median[i],
      benefitP25: benefit.p25[i],
      benefitP75: benefit.p75[i],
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

/** First year the median net-balance trajectory is >= 0 and stays >= 0 to the horizon. */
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
  mode,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  mode: MainChartMode;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;

  const row = (color: string, name: string, value: number, suffix: string): ReactElement => (
    <div key={name} className="flex items-center justify-between gap-6">
      <span className="flex items-center gap-2 text-ink-soft">
        <i className="inline-block h-[2px] w-4" style={{ backgroundColor: color }} />
        {name}
      </span>
      <span className="font-medium text-ink tabular-nums">
        {formatKm3Number(value)} {suffix}
      </span>
    </div>
  );

  return (
    <div className="min-w-[260px] border border-line bg-surface px-3 py-2.5 text-xs shadow-sm">
      <div className="mb-2 font-semibold text-ink">
        Year {point.year} ({point.calendarYear}) · pointwise
      </div>
      {mode === 'cumulative_balance' ? (
        <>
          {row(INK, 'Cumulative net N(t) median', point.net, 'km³')}
          <div className="mt-1.5 space-y-0.5 border-t border-dashed border-line pt-1.5 text-muted tabular-nums">
            <div>
              Net p25–p75: {formatKm3(point.netP25)} … {formatKm3(point.netP75)}
            </div>
            <div>
              Net p5–p95: {formatKm3(point.netP5)} … {formatKm3(point.netP95)}
            </div>
          </div>
          <div className="mt-1.5 space-y-0.5 border-t border-dashed border-line pt-1.5 text-ink-soft tabular-nums">
            <div>Annual cost median: {formatKm3(point.cost)}/yr</div>
            <div>Annual benefit median: {formatKm3(point.benefit)}/yr</div>
          </div>
        </>
      ) : (
        <>
          {row(RUST, 'Annual AI demand C(t) median', point.cost, 'km³/yr')}
          {row(TEAL, 'Annual attributed benefit B(t) median', point.benefit, 'km³/yr')}
          <div className="mt-1.5 space-y-0.5 border-t border-dashed border-line pt-1.5 text-muted tabular-nums">
            <div>
              C(t) IQR: {formatKm3Number(point.costP25)} … {formatKm3Number(point.costP75)} km³/yr
            </div>
            <div>
              B(t) IQR: {formatKm3Number(point.benefitP25)} … {formatKm3Number(point.benefitP75)}{' '}
              km³/yr
            </div>
          </div>
        </>
      )}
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
 * Anchor visualization switching cleanly between Cumulative Net Water Balance N(t)
 * (with p5–p95 and p25–p75 bands) and Annual Water Flows C(t) vs B(t) (km³/yr).
 */
export function MainBalanceChart({
  summary,
  onExportPNG,
  exportDisabled = false,
  isStale = false,
}: MainBalanceChartProps) {
  const [mode, setMode] = useState<MainChartMode>('cumulative_balance');
  const data = useMemo(() => (summary ? buildBalanceChartData(summary) : []), [summary]);
  const crossing = useMemo(() => (data.length ? medianCrossing(data) : null), [data]);

  const domain = useMemo<['dataMin' | number, 'dataMax' | number]>(() => {
    if (!data.length) return ['dataMin', 'dataMax'];
    let min = 0;
    let max = 0;
    if (mode === 'cumulative_balance') {
      for (const point of data) {
        min = Math.min(min, point.netP5);
        max = Math.max(max, point.netP95);
      }
    } else {
      for (const point of data) {
        min = Math.min(min, point.cost, point.benefit);
        max = Math.max(max, point.cost, point.benefit);
      }
    }
    const pad = (max - min) * 0.06 || 1e9;
    return [min - pad, max + pad];
  }, [data, mode]);

  const lastPoint = data.length ? data[data.length - 1] : null;
  const pngDisabled = exportDisabled || !summary;

  return (
    <Tile
      index="03"
      title={
        mode === 'cumulative_balance'
          ? 'Cumulative net water balance N(t)'
          : 'Annual AI water demand C(t) vs attributed benefit B(t)'
      }
      note={
        mode === 'cumulative_balance'
          ? 'Pointwise medians with p25–p75 and p5–p95 bands in km³ (1 km³ = 1 billion m³).'
          : 'Pointwise annual flow medians in km³/yr across both AI demand and desalination + solar-food benefits.'
      }
      className="xl:col-span-12"
      data-testid="chart-cumulative-balance"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Balance chart view"
            className="inline-flex border border-line bg-paper p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => setMode('cumulative_balance')}
              aria-pressed={mode === 'cumulative_balance'}
              className={
                'cursor-pointer px-2.5 py-1 font-medium transition-colors ' +
                (mode === 'cumulative_balance'
                  ? 'bg-surface text-teal shadow-xs'
                  : 'text-muted hover:text-ink')
              }
            >
              Cumulative N(t) (km³)
            </button>
            <button
              type="button"
              onClick={() => setMode('annual_flows')}
              aria-pressed={mode === 'annual_flows'}
              className={
                'cursor-pointer px-2.5 py-1 font-medium transition-colors ' +
                (mode === 'annual_flows'
                  ? 'bg-surface text-teal shadow-xs'
                  : 'text-muted hover:text-ink')
              }
            >
              Annual flows (km³/yr)
            </button>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={pngDisabled}
            title={
              isStale
                ? 'Chart export paused while results recompute'
                : 'Export chart as PNG'
            }
            aria-label="Export cumulative balance chart as PNG"
            onClick={() => onExportPNG('[data-testid="chart-cumulative-balance"]')}
          >
            Chart PNG
          </Button>
        </div>
      }
      footer={
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            {mode === 'cumulative_balance' ? (
              <>
                <span className="flex items-center gap-2 text-ink-soft">
                  <i className="inline-block h-[2.5px] w-5" style={{ backgroundColor: INK }} />
                  Cumulative N(t) median
                </span>
                <span className="flex items-center gap-2 text-ink-soft">
                  <i
                    className="inline-block h-3 w-4 border border-line"
                    style={{ backgroundColor: BAND_WIDE }}
                  />
                  N(t) p5–p95
                </span>
                <span className="flex items-center gap-2 text-ink-soft">
                  <i
                    className="inline-block h-3 w-4 border border-line"
                    style={{ backgroundColor: BAND_MID }}
                  />
                  N(t) p25–p75
                </span>
                {crossing !== null ? (
                  <span className="text-ink-soft">
                    Median trajectory sustained crossing: Y{crossing} (
                    {(summary?.config.startYear ?? 2027) + crossing})
                  </span>
                ) : (
                  <span className="text-rust">
                    Median trajectory remains below zero at horizon
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="flex items-center gap-2 text-ink-soft">
                  <i className="inline-block h-[2.5px] w-5" style={{ backgroundColor: RUST }} />
                  Annual AI compute demand C(t) median
                </span>
                <span className="flex items-center gap-2 text-ink-soft">
                  <i className="inline-block h-[2.5px] w-5" style={{ backgroundColor: TEAL }} />
                  Annual attributed benefit B(t) median
                </span>
              </>
            )}
          </div>
          <p className="text-xs text-muted">
            Intervals show year-by-year marginal quantiles across paths, not simultaneous trajectory
            envelopes. Cumulative N(t) = Σ(B_desal + B_solar_food − C).
          </p>
        </div>
      }
    >
      {lastPoint && (
        <p className="sr-only">
          Water trajectory chart over {lastPoint.year} years. At year {lastPoint.year} (
          {lastPoint.calendarYear}), annual AI compute consumption median is{' '}
          {formatKm3(lastPoint.cost)}/yr, annual attributed benefit median is{' '}
          {formatKm3(lastPoint.benefit)}/yr, and cumulative net balance median is{' '}
          {formatKm3(lastPoint.net)} (p5 to p95: {formatKm3(lastPoint.netP5)} to{' '}
          {formatKm3(lastPoint.netP95)}).
        </p>
      )}
      <div className="h-[370px] w-full sm:h-[390px]" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 12, right: 12, left: 4, bottom: 4 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis
              dataKey="year"
              tickLine={false}
              axisLine={false}
              tick={{ fill: TEXT, fontSize: 11 }}
              tickFormatter={(year: number) =>
                `Y${year}`
              }
              minTickGap={22}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tick={{ fill: TEXT, fontSize: 11 }}
              width={64}
              domain={domain}
              tickFormatter={(value: number) => `${formatKm3Number(value)}`}
            />
            <Tooltip
              content={<BalanceTooltip mode={mode} />}
              cursor={{ stroke: 'rgba(63,56,44,0.25)' }}
            />
            <ReferenceLine
              y={0}
              stroke="rgba(63,56,44,0.65)"
              strokeDasharray="4 4"
              label={{
                value: mode === 'cumulative_balance' ? 'Break-even (0 km³)' : '0 km³/yr',
                position: 'insideTopLeft',
                fill: TEXT,
                fontSize: 11,
              }}
            />

            {mode === 'cumulative_balance' ? (
              <>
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
                  dataKey="net"
                  stroke={INK}
                  strokeWidth={2.4}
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
              </>
            ) : (
              <>
                <Line
                  isAnimationActive={false}
                  type="monotone"
                  dataKey="cost"
                  stroke={RUST}
                  strokeWidth={2.5}
                  dot={false}
                />
                <Line
                  isAnimationActive={false}
                  type="monotone"
                  dataKey="benefit"
                  stroke={TEAL}
                  strokeWidth={2.5}
                  dot={false}
                />
              </>
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Tile>
  );
}
