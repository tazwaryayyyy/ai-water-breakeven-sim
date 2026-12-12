import { Tile } from '@/components/ui/Tile';
import { DistributionChart } from '@/components/visualization/DistributionChart';
import { formatInt, formatPercent, formatPercentCI } from '@/lib/format';
import type { ConditionalStratumResult, SimulationSummary } from '@/domain/model/types';

interface ProbabilityTileProps {
  summary: SimulationSummary | null;
  conditional: ConditionalStratumResult[];
}

/**
 * Sustained break-even histogram, overall cumulative milestone probabilities
 * (with exact Student-t / Wilson 95% CIs), and conditional deployment strata.
 */
export function ProbabilityTile({ summary, conditional }: ProbabilityTileProps) {
  if (!summary) {
    return (
      <Tile
        index="02"
        title="Break-even & conditional strata"
        note="First ensemble still computing."
        className="xl:col-span-4"
      >
        <div className="h-[190px] animate-pulse bg-ink/[0.05] motion-reduce:animate-none" />
      </Tile>
    );
  }

  return (
    <Tile
      index="02"
      title="Break-even & conditional strata"
      note="First sustained crossing year t*; the final bar never crosses."
      className="xl:col-span-4"
      footer={
        <span className="tabular-nums">
          Never crosses ({summary.config.horizon} yr): {formatPercent(summary.neverProbability, 1)}{' '}
          ({formatPercentCI(summary.neverCiLow, summary.neverCiHigh, 1)})
        </span>
      }
    >
      <DistributionChart summary={summary} />

      <div className="mt-4 space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
          Overall milestones ({summary.ciMethod === 'replicate_lhs_t' ? 'Replicate-LHS t 95% CI' : 'Wilson 95% CI'})
        </p>
        {summary.milestones.map((m) => (
          <div key={m.horizon} className="flex items-center gap-2.5 text-xs tabular-nums">
            <span className="w-16 shrink-0 font-semibold text-muted">
              Y{m.horizon} ({m.calendarYear})
            </span>
            <div className="h-[6px] flex-1 bg-ink/[0.07]">
              <div
                className="h-full bg-teal transition-[width] duration-300 ease-out"
                style={{ width: `${Math.round(m.probability * 100)}%` }}
              />
            </div>
            <span className="w-32 text-right font-medium text-ink">
              {formatPercent(m.probability, 1)}{' '}
              <span className="text-[11px] text-muted">
                ({formatPercentCI(m.ciLow, m.ciHigh, 1)})
              </span>
            </span>
          </div>
        ))}
      </div>

      {conditional.length > 0 && (
        <div className="mt-5 border-t border-dashed border-line pt-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
            Conditional on pathway deployment (final Yr {summary.milestones[summary.milestones.length - 1]?.horizon ?? summary.config.horizon})
          </p>
          <div className="space-y-1.5 text-xs">
            {conditional.map((stratum) => {
              const lastM = stratum.milestones[stratum.milestones.length - 1];
              return (
                <div
                  key={stratum.pathway}
                  className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line/60 pb-1.5 last:border-b-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-ink">{stratum.label}</span>
                    <span className="ml-1.5 text-[11px] text-muted tabular-nums">
                      ({formatInt(stratum.nDeployed)} · {formatPercent(stratum.pDeploy, 1)}
                      {stratum.nEmptyReplicates > 0 ? ` · ${stratum.nEmptyReplicates} empty` : ''})
                    </span>
                  </div>
                  <div className="text-right tabular-nums">
                    <span className="font-semibold text-ink">
                      {lastM ? formatPercent(lastM.probability, 1) : '—'}
                    </span>
                    {lastM && Number.isFinite(lastM.ciLow) && (
                      <span className="ml-1 text-[11px] text-muted">
                        ({formatPercentCI(lastM.ciLow, lastM.ciHigh, 1)})
                      </span>
                    )}
                    {stratum.beYearMedian !== null && (
                      <span className="ml-1.5 text-[11px] text-teal">
                        med Y{stratum.beYearMedian}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Tile>
  );
}
