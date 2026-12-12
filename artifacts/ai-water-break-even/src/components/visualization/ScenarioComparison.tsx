import { Tile } from '@/components/ui/Tile';
import {
  formatKm3,
  formatPercent,
  formatPercentCI,
  formatSignedPercentPoints,
} from '@/lib/format';
import type { KnockoutOutcome } from '@/domain/model/types';

interface ScenarioComparisonProps {
  knockouts: KnockoutOutcome[];
  horizon: number;
}

/**
 * Paired Common-Random-Numbers (CRN) structural knockout experiments.
 * Quantifies how deployment uncertainty, attribution α, rebound ρ, lag/ramp,
 * AI demand growth, or individual pathways shift sustained break-even odds.
 */
export function ScenarioComparison({ knockouts, horizon }: ScenarioComparisonProps) {
  const evalMilestone = horizon >= 50 ? 50 : horizon >= 30 ? 30 : horizon >= 20 ? 20 : 10;

  return (
    <Tile
      index="06"
      title="Paired CRN structural knockouts"
      note={`Reuses the exact workspace draws per path; Δ = baseline − knockout at year ${evalMilestone}.`}
      className="xl:col-span-6"
      footer="Paired differences report replicate-LHS Student-t 95% intervals (or Wilson/paired normal SE for i.i.d. MC) across the identical Monte Carlo ensemble."
    >
      {knockouts.length === 0 ? (
        <div className="h-[300px] animate-pulse bg-ink/[0.05] motion-reduce:animate-none" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-wide text-muted">
                <th className="py-2 pr-3">Scenario</th>
                <th className="py-2 px-2 text-right tabular-nums">P(BE ≤ Y{evalMilestone})</th>
                <th className="py-2 px-2 text-right tabular-nums">Δ vs base (pp)</th>
                <th className="py-2 px-2 text-right tabular-nums">Med Y*</th>
                <th className="py-2 pl-2 text-right tabular-nums">Med N(T)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {knockouts.map((ko) => {
                const m =
                  ko.milestones.find((ms) => ms.horizon === evalMilestone) ??
                  ko.milestones[ko.milestones.length - 1];
                const diff = m ? ko.pairedDiffs[m.horizon] : undefined;
                const isBaseline = ko.scenario === 'baseline';

                return (
                  <tr key={ko.scenario} className={isBaseline ? 'bg-teal/[0.05]' : ''}>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="font-semibold text-ink">{ko.label}</div>
                      <div className="mt-0.5 text-[11px] leading-snug text-muted">
                        {ko.description}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right align-top tabular-nums">
                      <div className="font-semibold text-ink">
                        {m ? formatPercent(m.probability, 1) : '—'}
                      </div>
                      {m && Number.isFinite(m.ciLow) && (
                        <div className="text-[11px] text-muted">
                          {formatPercentCI(m.ciLow, m.ciHigh, 1)}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right align-top tabular-nums">
                      {isBaseline || !diff ? (
                        <span className="text-muted">ref</span>
                      ) : (
                        <>
                          <div
                            className={
                              'font-semibold ' +
                              (diff.mean < -0.005
                                ? 'text-teal'
                                : diff.mean > 0.005
                                  ? 'text-rust'
                                  : 'text-ink-soft')
                            }
                          >
                            {formatSignedPercentPoints(diff.mean, 1)}
                          </div>
                          <div className="text-[11px] text-muted">
                            [{formatSignedPercentPoints(diff.ciLow, 1)},{' '}
                            {formatSignedPercentPoints(diff.ciHigh, 1)}]
                          </div>
                        </>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right align-top font-medium text-ink tabular-nums">
                      {ko.beYearMedian !== null ? `Y${ko.beYearMedian}` : '—'}
                    </td>
                    <td className="py-2.5 pl-2 text-right align-top font-medium text-ink tabular-nums">
                      {formatKm3(ko.nTP50)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Tile>
  );
}
