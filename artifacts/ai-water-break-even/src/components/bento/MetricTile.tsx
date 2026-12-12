import { AlertTriangle } from 'lucide-react';
import { Tile } from '@/components/ui/Tile';
import {
  buildNarrative,
  formatInt,
  formatKm3,
  formatPercent,
  formatPercentCI,
  formatSignedKm3,
} from '@/lib/format';
import type {
  ConditionalStratumResult,
  MilestoneProbability,
  SimulationResult,
  SimulationSummary,
} from '@/domain/model/types';

interface MetricTileProps {
  result: SimulationResult | null;
  isStale?: boolean;
}

export interface ExecutiveKpi {
  value: string;
  label: string;
  detail: string;
  accent?: boolean;
}

function findMilestone(
  milestones: MilestoneProbability[],
  targetHorizon: number,
): MilestoneProbability | undefined {
  return milestones.find((m) => m.horizon === targetHorizon) ?? milestones[milestones.length - 1];
}

/**
 * Derive three distinct executive KPIs across all supported horizons (10–80 yr),
 * surfacing exact Student-t / Wilson 95% CIs and solar-food conditional odds.
 */
export function buildExecutiveKpis(
  summary: SimulationSummary,
  conditional: ConditionalStratumResult[],
): [ExecutiveKpi, ExecutiveKpi, ExecutiveKpi] {
  const horizon = summary.config.horizon;
  const ciLabel = summary.ciMethod === 'replicate_lhs_t' ? 't 95% CI' : 'Wilson 95% CI';
  const sf = conditional.find((c) => c.pathway === 'solar_food');

  const mLast = summary.milestones[summary.milestones.length - 1];
  const m30 = findMilestone(summary.milestones, 30);

  if (horizon < 50) {
    const kpi1: ExecutiveKpi = mLast
      ? {
          accent: true,
          value: formatPercent(mLast.probability, 1),
          label: `Break-even by year ${mLast.horizon} (${mLast.calendarYear})`,
          detail: `${ciLabel}: ${formatPercentCI(mLast.ciLow, mLast.ciHigh, 1)} across all paths (includes exploratory priors).`,
        }
      : {
          accent: true,
          value: formatPercent(1 - summary.neverProbability, 1),
          label: `Break-even within ${horizon} yr`,
          detail: `${ciLabel} across simulated paths.`,
        };

    const sfLast = sf ? findMilestone(sf.milestones, mLast?.horizon ?? horizon) : undefined;
    const kpi2: ExecutiveKpi =
      sf && sfLast && Number.isFinite(sfLast.probability)
        ? {
            value: formatPercent(sfLast.probability, 1),
            label: `Conditional on solar food (Yr ${sfLast.horizon})`,
            detail: `${ciLabel}: ${formatPercentCI(sfLast.ciLow, sfLast.ciHigh, 1)} · deployed in ${formatPercent(sf.pDeploy, 1)} of runs.`,
          }
        : {
            value: formatPercent(summary.neverProbability, 1),
            label: `Never breaks even (${horizon} yr)`,
            detail: `${ciLabel}: ${formatPercentCI(summary.neverCiLow, summary.neverCiHigh, 1)}.`,
          };

    const kpi3: ExecutiveKpi = {
      value: summary.medianBreakEvenYear !== null ? `Y${summary.medianBreakEvenYear}` : '—',
      label: 'Conditional median crossing year',
      detail:
        summary.beYearP5 !== null && summary.beYearP95 !== null
          ? `p5–p95 among crossing paths: Y${summary.beYearP5}–Y${summary.beYearP95}.`
          : 'No paths reached sustained break-even within the horizon.',
    };

    return [kpi1, kpi2, kpi3];
  }

  const m50 = findMilestone(summary.milestones, 50) ?? mLast;
  const sf50 = sf ? findMilestone(sf.milestones, 50) : undefined;

  return [
    {
      accent: true,
      value: m50 ? formatPercent(m50.probability, 1) : '—',
      label: `Overall break-even by year ${m50?.horizon ?? 50} (${m50?.calendarYear ?? summary.config.startYear + 50})`,
      detail: m50
        ? `${ciLabel}: ${formatPercentCI(m50.ciLow, m50.ciHigh, 1)}${m30 && m30.horizon !== m50.horizon ? ` · Yr ${m30.horizon}: ${formatPercent(m30.probability, 1)}` : ''}.`
        : 'Joint probability across all runs.',
    },
    {
      value:
        sf50 && Number.isFinite(sf50.probability) ? formatPercent(sf50.probability, 1) : '—',
      label: `Conditional on solar food (Yr ${sf50?.horizon ?? 50})`,
      detail:
        sf && sf50 && Number.isFinite(sf50.probability)
          ? `${ciLabel}: ${formatPercentCI(sf50.ciLow, sf50.ciHigh, 1)} · ${formatPercent(sf.pDeploy, 1)} deploy${sf.nEmptyReplicates > 0 ? ` · ${sf.nEmptyReplicates} empty reps` : ''}.`
          : 'Computed across paths with s_solar_food = 1.',
    },
    {
      value: summary.medianBreakEvenYear !== null ? `Y${summary.medianBreakEvenYear}` : '—',
      label: 'Median crossing year (crossing runs)',
      detail:
        summary.beYearP5 !== null && summary.beYearP95 !== null
          ? `p5–p95: Y${summary.beYearP5}–Y${summary.beYearP95} · Yr-${horizon} never: ${formatPercent(summary.neverProbability, 1)}.`
          : `Yr-${horizon} never-cross share: ${formatPercent(summary.neverProbability, 1)}.`,
    },
  ];
}

function Kpi({ value, label, detail, accent = false }: ExecutiveKpi) {
  return (
    <div className={accent ? 'border-t-2 border-teal pt-3' : 'border-t border-line pt-3'}>
      <div className="font-display text-[36px] leading-[1.05] tracking-tight text-ink tabular-nums sm:text-[42px] xl:text-[48px]">
        {value}
      </div>
      <div className="mt-2 text-xs font-semibold text-ink-soft">{label}</div>
      <div className="mt-1 text-xs leading-snug text-muted">{detail}</div>
    </div>
  );
}

/**
 * Executive hero: sustained break-even probabilities (with exact Student-t CIs),
 * conditional solar-food deployment rate, terminal km³ flows, and pathway shares.
 */
export function MetricTile({ result, isStale = false }: MetricTileProps) {
  if (!result) {
    return (
      <Tile
        index="01"
        title="Executive summary · v0.3.0-freeze (global / consumption)"
        note="Waiting for the first Monte Carlo ensemble from the worker."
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

  const { summary, conditional, prcc } = result;
  const horizon = summary.config.horizon;
  const kpis = buildExecutiveKpis(summary, conditional);
  const narrative = buildNarrative(summary, prcc, conditional);

  return (
    <Tile
      index="01"
      title="Executive summary · v0.3.0-freeze (global / consumption)"
      note="Sustained break-even at t* requires cumulative net balance N(τ) ≥ 0 for every τ ∈ [t*, T]."
      className="xl:col-span-8"
      actions={
        isStale ? (
          <span className="border border-teal/40 bg-teal/[0.07] px-2 py-1 text-xs font-medium text-ink">
            Previous run shown
          </span>
        ) : undefined
      }
      footer={
        <span className="tabular-nums">
          {formatInt(summary.config.simulations)} paths ·{' '}
          {summary.samplingMethod === 'replicate_lhs'
            ? `${summary.nReplicates} LHS replicates (df=${(summary.nReplicates ?? 2) - 1} t-CI)`
            : 'i.i.d. MC (Wilson CI)'}{' '}
          · {horizon}-year horizon ({summary.config.startYear + 1}–{summary.config.startYear + horizon}) ·
          seed {formatInt(summary.config.seed)} · computed in {Math.round(result.computeMs)} ms
        </span>
      }
    >
      <div className="grid gap-x-8 gap-y-6 sm:grid-cols-3">
        {kpis.map((kpi) => (
          <Kpi key={kpi.label} {...kpi} />
        ))}
      </div>

      <div className="mt-6 grid gap-4 border-t border-dashed border-line pt-4 sm:grid-cols-3">
        <div>
          <p className="text-xs font-semibold text-muted">Terminal cumulative N(T) median</p>
          <p className="mt-1 font-display text-lg text-ink tabular-nums">
            {formatSignedKm3(summary.finalMedianBalance)}
          </p>
          <p className="mt-0.5 text-xs text-muted tabular-nums">
            1 km³ = 1 billion m³ · p5–p95:{' '}
            {formatKm3(summary.balance.p5[horizon - 1] ?? 0)} to{' '}
            {formatKm3(summary.balance.p95[horizon - 1] ?? 0)}
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold text-muted">Year-{horizon} annual flow medians</p>
          <p className="mt-1 font-display text-lg text-ink tabular-nums">
            {formatKm3(summary.finalMedianBenefit)}/yr vs {formatKm3(summary.finalMedianCost)}/yr
          </p>
          <p className="mt-0.5 text-xs text-muted">Attributed benefit vs AI compute consumption</p>
        </div>
        <div>
          <p className="text-xs font-semibold text-muted">Total attributed benefit share</p>
          <p className="mt-1 font-display text-lg text-ink tabular-nums">
            {formatPercent(summary.shareSolarFoodBenefit, 1)} solar food ·{' '}
            {formatPercent(summary.shareDesalBenefit, 1)} desal
          </p>
          <p className="mt-0.5 text-xs text-muted">Mean cumulative pathway split across runs</p>
        </div>
      </div>

      <div className="mt-4 flex items-start gap-2.5 border border-rust/35 bg-rust/[0.04] px-3 py-2.5 text-xs leading-relaxed text-ink-soft">
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-rust" aria-hidden="true" />
        <p>
          <strong className="font-semibold text-ink">Exploratory placeholder caveat:</strong>{' '}
          Deployment probabilities (p_*), AI attribution shares (α_*), rebound fractions (ρ_*), and
          desalination gains (θ_*) carry <span className="font-semibold text-rust">PLACEHOLDER</span>{' '}
          status. Treat conditional deployment trajectories, knockouts, and threshold surfaces as
          structural findings rather than unconditional real-world forecasts.
        </p>
      </div>

      <p className="mt-4 max-w-prose font-display text-base italic leading-relaxed text-ink-soft">
        {narrative}
      </p>
    </Tile>
  );
}
