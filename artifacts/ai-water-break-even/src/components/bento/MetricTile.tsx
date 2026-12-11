import { Tile } from '@/components/ui/Tile';
import {
  buildNarrative,
  formatInt,
  formatPercent,
  formatWater,
  physicalEquivalents,
  formatPools,
  formatLakeShare,
  formatCityYears,
} from '@/lib/format';
import {
  type SimulationResult,
  type SensitivityResult,
  type SimulationSummary,
} from '@/domain/model/types';

interface MetricTileProps {
  result: SimulationResult | null;
  sensitivity: SensitivityResult[];
  isStale?: boolean;
}

export interface ExecutiveKpi {
  value: string;
  label: string;
  detail: string;
  accent?: boolean;
}

/**
 * Derive three statistically distinct executive KPIs across all supported
 * horizons (10–80 years), avoiding duplicate cumulative probabilities at
 * horizons <= 30 years.
 */
export function buildExecutiveKpis(
  summary: SimulationSummary,
): [ExecutiveKpi, ExecutiveKpi, ExecutiveKpi] {
  const horizon = summary.config.horizon;
  const crossingValue =
    summary.medianBreakEvenYear !== null ? `Y${summary.medianBreakEvenYear}` : '—';
  const crossingKpi: ExecutiveKpi = {
    value: crossingValue,
    label: 'Median crossing year',
    detail: 'Median across paths that reach a sustained crossing.',
  };

  if (horizon <= 30) {
    return [
      {
        accent: true,
        value: formatPercent(1 - summary.neverProbability),
        label: `Reach break-even by year ${horizon}`,
        detail: `Share of paths with a sustained crossing at or before year ${horizon}.`,
      },
      {
        value: formatPercent(summary.neverProbability),
        label: `Never reach break-even (${horizon} yr)`,
        detail: `Share of paths remaining below zero at year ${horizon}.`,
      },
      crossingKpi,
    ];
  }

  if (horizon < 50) {
    return [
      {
        accent: true,
        value: formatPercent(summary.probabilities.y30),
        label: 'Reach break-even by year 30',
        detail: 'Share of paths whose sustained crossing lands at or before year 30.',
      },
      {
        value: formatPercent(summary.neverProbability),
        label: `Never reach break-even (${horizon} yr)`,
        detail: `Reach break-even by year ${horizon}: ${formatPercent(1 - summary.neverProbability)}.`,
      },
      crossingKpi,
    ];
  }

  return [
    {
      accent: true,
      value: formatPercent(summary.probabilities.y30),
      label: 'Reach break-even by year 30',
      detail: 'Share of paths whose sustained crossing lands at or before year 30.',
    },
    {
      value: formatPercent(summary.probabilities.y50),
      label: 'Reach break-even by year 50',
      detail: `Never crosses within ${horizon} yr: ${formatPercent(summary.neverProbability)}.`,
    },
    crossingKpi,
  ];
}

function Kpi({ value, label, detail, accent = false }: ExecutiveKpi) {
  return (
    <div className={accent ? 'border-t-2 border-teal pt-3' : 'border-t border-line pt-3'}>
      <div className="font-display text-[36px] leading-[1.05] tracking-tight text-ink tabular-nums sm:text-[44px] xl:text-[52px]">
        {value}
      </div>
      <div className="mt-2 text-xs font-semibold text-ink-soft">{label}</div>
      <div className="mt-1 text-xs leading-snug text-muted">{detail}</div>
    </div>
  );
}

/**
 * Executive hero: sustained break-even probabilities, median crossing,
 * and the physical, human-scale reading of the median position.
 */
export function MetricTile({ result, sensitivity, isStale = false }: MetricTileProps) {
  if (!result) {
    return (
      <Tile
        index="01"
        title="Executive summary"
        note="Waiting for the first ensemble to arrive from the worker."
        className="xl:col-span-8"
      >
        <div className="grid gap-6 md:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="border-t border-line pt-3">
              <div className="h-14 w-32 animate-pulse bg-ink/[0.06] motion-reduce:animate-none" />
              <div className="mt-3 h-3 w-24 animate-pulse bg-ink/[0.06] motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      </Tile>
    );
  }

  const { summary } = result;
  const horizon = summary.config.horizon;
  const evalYear = Math.min(30, horizon);
  const balanceAtEval = summary.balance.median[evalYear - 1] ?? 0;
  const equivalents = physicalEquivalents(balanceAtEval);
  const dominant = sensitivity[0]?.label ?? null;
  const kpis = buildExecutiveKpis(summary);
  const narrative = buildNarrative(
    summary.neverProbability,
    summary.medianBreakEvenYear,
    summary.finalMedianBalance,
    dominant,
    horizon,
  );

  return (
    <Tile
      index="01"
      title="Executive summary"
      note="A path breaks even at year T only if its net balance stays ≥ 0 from T to the horizon."
      className="xl:col-span-8"
      actions={
        isStale ? (
          <span className="border border-teal/40 bg-teal/[0.07] px-2 py-1 text-xs font-medium text-teal">
            Previous run shown
          </span>
        ) : undefined
      }
      footer={
        <span className="tabular-nums">
          {formatInt(summary.config.simulations)} paths · {horizon}-year horizon · seed{' '}
          {formatInt(summary.config.seed)} · computed in {Math.round(result.computeMs)} ms
        </span>
      }
    >
      <div className="grid gap-x-8 gap-y-6 sm:grid-cols-3">
        {kpis.map((kpi) => (
          <Kpi key={kpi.label} {...kpi} />
        ))}
      </div>

      <div className="mt-6 border-t border-dashed border-line pt-4">
        <p className="text-xs font-semibold text-muted">
          Physical equivalents · median net position at year {evalYear}
        </p>
        <p className="mt-2 font-display text-base leading-relaxed text-ink">
          {formatWater(balanceAtEval)} M m³ {equivalents.negative ? 'deficit' : 'surplus'} —{' '}
          {formatPools(Math.abs(equivalents.pools))} · {formatLakeShare(equivalents.lakeMeadShare)} ·{' '}
          {formatCityYears(Math.abs(equivalents.cityYears))}
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          Comparators: nominal 50×25×2 m pool (~2,500 m³); USBR Lake Mead storage at 1,221.4 ft
          elevation (28,945,000 acre-ft ≈ 35,703 M m³, below the 1,229 ft high-water line);
          illustrative fixed 50 M m³/yr city benchmark (≈ 274 L/person/day for 500,000 residents).
        </p>
      </div>

      <p className="mt-4 max-w-prose font-display text-base italic leading-relaxed text-ink-soft">
        {narrative}
      </p>
    </Tile>
  );
}
