import { useMemo } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Button } from '@/components/ui/Button';
import { Tile } from '@/components/ui/Tile';
import { formatPercent, formatWater } from '@/lib/format';
import type { ScenarioOutcome } from '@/domain/model/types';

const GRID = 'rgba(63,56,44,0.10)';
const TEXT = '#645c50';

interface ScenarioComparisonProps {
  outcomes: ScenarioOutcome[];
  horizon: number;
  onApply: (scenarioName: string) => void;
  /** Disable scenario loading while displayed outcomes are stale or recomputing. */
  loadDisabled?: boolean;
}

function ScenarioTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ dataKey?: string | number; value?: number; color?: string; payload?: Record<string, number> }>;
  label?: number | string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-[200px] border border-line bg-surface px-3 py-2.5 text-xs shadow-sm">
      <div className="mb-2 font-semibold text-ink">Year {label}</div>
      {payload.map((entry) => (
        <div key={String(entry.dataKey)} className="flex items-center justify-between gap-5">
          <span className="flex items-center gap-2 text-ink-soft">
            <i className="inline-block h-[2px] w-4" style={{ backgroundColor: entry.color }} />
            {String(entry.dataKey)}
          </span>
          <span className="font-medium text-ink tabular-nums">
            {formatWater(entry.value ?? 0)} M m³
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * Baseline vs Accelerated Savings vs High Growth: median net-balance
 * trajectories with per-scenario break-even stats. Rows include Load buttons
 * that apply the scenario's assumptions into the controls when results match
 * the active configuration.
 */
export function ScenarioComparison({
  outcomes,
  horizon,
  onApply,
  loadDisabled = false,
}: ScenarioComparisonProps) {
  // The engine clamps probability cutoffs to the horizon; label the actual
  // applicable cutoff so a short horizon is never presented as a Y30 result.
  const cutoff = Math.min(30, horizon);
  const data = useMemo(() => {
    if (!outcomes.length) return [];
    return Array.from({ length: horizon }, (_, index) => {
      const point: Record<string, number> = { year: index + 1 };
      for (const outcome of outcomes) {
        point[outcome.name] = outcome.medianBalance[index] ?? 0;
      }
      return point;
    });
  }, [outcomes, horizon]);

  return (
    <Tile
      index="06"
      title="Scenario comparison"
      note="Same engine, three futures. Load any row into the assumptions above."
      className="xl:col-span-5"
      footer="Scenario passes run at a capped path count (up to 2,500) for responsiveness; the main ensemble stays at full size."
    >
      {loadDisabled && (
        <p
          role="status"
          data-testid="scenario-load-paused-note"
          className="mb-3 border border-teal/40 bg-teal/[0.07] px-3 py-2 text-xs leading-relaxed text-ink"
        >
          Scenario loading is paused while results recompute for updated settings.
        </p>
      )}
      {outcomes.length > 0 && (
        <p className="sr-only">
          Scenario comparison over {horizon} years.{' '}
          {outcomes
            .map(
              (o) =>
                `${o.name}: ${formatPercent(o.probability30)} break-even by year ${cutoff}, final median balance ${formatWater(o.finalMedianBalance)} M m³.`,
            )
            .join(' ')}
        </p>
      )}
      <div className="h-[210px] w-full" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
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
              tickFormatter={(value: number) => formatWater(value)}
            />
            <Tooltip content={<ScenarioTooltip />} cursor={{ stroke: 'rgba(63,56,44,0.25)' }} />
            <ReferenceLine y={0} stroke="rgba(63,56,44,0.65)" strokeDasharray="4 4" />
            {outcomes.map((outcome) => (
              <Line
                key={outcome.name}
                isAnimationActive={false}
                type="monotone"
                dataKey={outcome.name}
                stroke={outcome.color}
                strokeWidth={2}
                dot={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-4 divide-y divide-line border-t border-line">
        {outcomes.map((outcome) => (
          <div
            key={outcome.name}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 sm:flex-nowrap"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <i className="mt-2 h-[3px] w-5 shrink-0" style={{ backgroundColor: outcome.color }} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-ink">{outcome.name}</div>
                <div className="text-xs leading-snug text-muted">{outcome.description}</div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <div className="text-right text-xs leading-snug text-ink-soft tabular-nums">
                <div>
                  {formatPercent(outcome.probability30)} <span className="text-muted">by Y{cutoff}</span>
                </div>
                <div>
                  {outcome.medianBreakEvenYear !== null
                    ? `median cross Y${outcome.medianBreakEvenYear}`
                    : `final ${formatWater(outcome.finalMedianBalance)}`}
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={loadDisabled}
                title={
                  loadDisabled
                    ? 'Scenario loading is paused while results recompute'
                    : `Load ${outcome.name} assumptions`
                }
                aria-label={`Load ${outcome.name} assumptions`}
                onClick={() => onApply(outcome.name)}
              >
                Load
              </Button>
            </div>
          </div>
        ))}
      </div>
    </Tile>
  );
}
