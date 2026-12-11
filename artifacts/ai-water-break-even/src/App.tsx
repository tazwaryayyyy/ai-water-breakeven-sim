import { Activity, FileJson, FileSpreadsheet } from 'lucide-react';
import { BentoGrid } from '@/components/bento/BentoGrid';
import { MetricTile } from '@/components/bento/MetricTile';
import { ProbabilityTile } from '@/components/bento/ProbabilityTile';
import { ParameterScrubber, PARAMETER_SPECS } from '@/components/controls/ParameterScrubber';
import { ScenarioSelector } from '@/components/controls/ScenarioSelector';
import { MainBalanceChart } from '@/components/visualization/MainBalanceChart';
import { SensitivityTornado } from '@/components/visualization/SensitivityTornado';
import { ScenarioComparison } from '@/components/visualization/ScenarioComparison';
import { Button } from '@/components/ui/Button';
import { Tile } from '@/components/ui/Tile';
import { useSimulation } from '@/hooks/useSimulation';
import { useExport } from '@/hooks/useExport';
import { formatInt } from '@/lib/format';
import {
  ADOPTION_SATURATION_RATE,
  SAVINGS_GROWTH,
  SCENARIO_DEFINITIONS,
  SCENARIO_PRESETS,
} from '@/domain/model/simulation-engine';
import { PARAMETER_LIMITS } from '@/domain/model/types';

const STAGE_LABELS: Record<'baseline' | 'sensitivity' | 'scenarios', string> = {
  baseline: 'Ensemble',
  sensitivity: 'Sensitivity probes',
  scenarios: 'Scenario comparison',
};

function Masthead({
  isComputing,
  stage,
  fraction,
  exportsDisabled,
  exportDisabledReason,
  onExportCSV,
  onExportJSON,
}: {
  isComputing: boolean;
  stage: 'baseline' | 'sensitivity' | 'scenarios' | null;
  fraction: number | null;
  exportsDisabled: boolean;
  exportDisabledReason?: string;
  onExportCSV: () => void;
  onExportJSON: () => void;
}) {
  const percent = fraction !== null ? Math.round(fraction * 100) : null;
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-paper/95 backdrop-blur-sm">
      <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 md:px-8">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-display text-lg leading-none tracking-tight text-ink">
            AI Water Break-Even
          </span>
          <span className="hidden text-xs font-medium text-muted sm:inline">
            Monte Carlo scenario simulator
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={
              'flex items-center gap-1.5 text-xs font-medium tabular-nums ' +
              (isComputing ? 'text-teal' : 'text-muted')
            }
            aria-live="polite"
            data-testid="computing-indicator"
          >
            {isComputing ? (
              <>
                <Activity size={14} className="animate-pulse motion-reduce:animate-none" aria-hidden="true" />
                {stage ? STAGE_LABELS[stage] : 'Computing'}
                {percent !== null ? ` · ${percent}%` : ''}
              </>
            ) : (
              'Worker idle'
            )}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={exportsDisabled}
            title={exportDisabledReason ?? 'Export ensemble summary tables as CSV'}
            onClick={onExportCSV}
            aria-label="Export ensemble summary as CSV"
          >
            <FileSpreadsheet size={14} aria-hidden="true" /> Summary CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={exportsDisabled}
            title={exportDisabledReason ?? 'Export full reproducibility payload as JSON'}
            onClick={onExportJSON}
            aria-label="Export simulation reproducibility payload as JSON"
          >
            <FileJson size={14} aria-hidden="true" /> JSON
          </Button>
        </div>
      </div>
      <div className="h-[2px] w-full bg-transparent">
        {isComputing && (
          <div
            className="h-full bg-teal transition-[width] duration-200 ease-out"
            style={{ width: `${percent ?? 0}%` }}
          />
        )}
      </div>
    </header>
  );
}

export default function App() {
  const simulation = useSimulation();
  const {
    config,
    setConfig,
    result,
    resultMetric,
    isStale,
    error,
    computing,
    sensitivityMetric,
    activePreset,
    updateParameter,
    applyPreset,
    reset,
    newSeed,
  } = simulation;

  const exportsDisabled = !result || isStale || computing.isComputing;
  const exportDisabledReason = !result
    ? 'Exports are disabled until the initial simulation finishes'
    : isStale || computing.isComputing
      ? 'Exports are paused while results are stale or recomputing'
      : undefined;

  const { exportCSV, exportJSON, exportPNG } = useExport(result, !exportsDisabled);

  const applyScenarioByName = (name: string) => {
    if (isStale || computing.isComputing) return;
    const definition = SCENARIO_DEFINITIONS.find((entry) => entry.name === name);
    if (!definition) return;
    setConfig(definition.derive(config));
  };

  const resultHorizon = result?.summary.config.horizon ?? config.horizon;

  return (
    <div className="min-h-screen bg-paper font-sans text-ink antialiased">
      <Masthead
        isComputing={computing.isComputing}
        stage={computing.stage}
        fraction={computing.fraction}
        exportsDisabled={exportsDisabled}
        exportDisabledReason={exportDisabledReason}
        onExportCSV={exportCSV}
        onExportJSON={exportJSON}
      />

      <main className="mx-auto w-full max-w-[1440px] px-4 pb-8 md:px-8">
        <section className="border-b border-line py-7 md:py-9">
          <p className="text-xs font-semibold text-teal">
            Monte Carlo ensemble · sustained break-even scenario analysis
          </p>
          <h1 className="mt-2.5 max-w-3xl font-display text-[30px] leading-[1.1] tracking-tight text-ink sm:text-[36px] md:text-[44px]">
            AI water use and the savings it could enable
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-soft">
            Every path pairs a compounding AI water burden with AI-enabled savings that ramp in as
            adoption grows. The question is not whether savings cross burden, it is whether they
            cross and <em className="font-display">stay</em> crossed. All {formatInt(config.simulations)}{' '}
            paths run off the main thread in a dedicated Web Worker; sliders re-dispatch a fresh
            ensemble when you pause.
          </p>
        </section>

        <aside
          aria-label="Model accounting boundary"
          className="mt-4 border border-line bg-surface px-4 py-3 text-sm leading-relaxed text-ink-soft sm:text-[15px]"
        >
          <strong className="font-semibold text-ink">Accounting boundary:</strong> This is a global
          volume-based scenario comparison, not a location-adjusted water balance. Water source,
          basin, scarcity, timing and consumptive-use differences are not modelled. A positive
          balance does not establish a local or ecological water offset.
        </aside>

        {error && (
          <div role="alert" className="mt-4 border border-rust/45 bg-rust/[0.06] px-4 py-3 text-sm text-rust">
            {error}
          </div>
        )}

        {isStale && result && (
          <div
            role="status"
            aria-live="polite"
            data-testid="stale-result-banner"
            className="mt-4 border border-teal/50 bg-teal/[0.07] px-4 py-3 text-sm leading-relaxed text-ink"
          >
            <strong className="font-semibold text-ink">
              {error
                ? 'Showing previous completed run (latest run failed):'
                : 'Recomputing for updated settings — showing previous completed run:'}
            </strong>{' '}
            <span className="tabular-nums">
              {formatInt(result.summary.config.simulations)} paths ·{' '}
              {result.summary.config.horizon}-year horizon · seed{' '}
              {formatInt(result.summary.config.seed)} · starting water{' '}
              {formatInt(result.summary.config.startingWaterUse)} M m³/yr · savings potential{' '}
              {formatInt(result.summary.config.savingsPotential)} M m³/yr.
            </span>{' '}
            Exports remain disabled until results match the active controls.
          </div>
        )}

        <div className="mt-4 md:mt-6">
          <BentoGrid>
            <MetricTile result={result} sensitivity={result?.sensitivity ?? []} isStale={isStale} />
            <ProbabilityTile summary={result?.summary ?? null} />
            <MainBalanceChart
              summary={result?.summary ?? null}
              onExportPNG={exportPNG}
              exportDisabled={exportsDisabled}
              isStale={isStale}
            />

            <Tile
              index="04"
              title="Assumptions"
              note="Scrub any value, the ensemble recomputes when you pause."
              className="xl:col-span-12"
              footer={
                <span className="tabular-nums">
                  {formatInt(config.simulations)} paths · {config.horizon}-year horizon · seed{' '}
                  {formatInt(config.seed)}
                  {config.simulations < 1000 ? ' · low path count may look noisy' : ''}
                </span>
              }
            >
              <ScenarioSelector
                presets={SCENARIO_PRESETS}
                activePreset={activePreset}
                onSelect={applyPreset}
                onReset={reset}
                onNewSeed={newSeed}
              />
              <div className="my-6 border-t border-dashed border-line" />
              <div className="grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-4">
                {PARAMETER_SPECS.map((spec) => (
                  <ParameterScrubber
                    key={spec.key}
                    label={spec.label}
                    hint={spec.hint}
                    unit={spec.unit}
                    display={spec.display}
                    value={config[spec.key]}
                    min={PARAMETER_LIMITS[spec.key].min}
                    max={PARAMETER_LIMITS[spec.key].max}
                    step={PARAMETER_LIMITS[spec.key].step}
                    onChange={(value) => updateParameter(spec.key, value)}
                    testId={`input-${spec.key}`}
                  />
                ))}
                <ParameterScrubber
                  label="Time horizon"
                  hint="Years simulated per path"
                  unit="yr"
                  value={config.horizon}
                  min={PARAMETER_LIMITS.horizon.min}
                  max={PARAMETER_LIMITS.horizon.max}
                  step={PARAMETER_LIMITS.horizon.step}
                  display={(v) => `${v} yr`}
                  onChange={(value) => updateParameter('horizon', value)}
                  testId="input-horizon"
                />
                <ParameterScrubber
                  label="Monte Carlo paths"
                  hint="More paths steady the percentiles"
                  unit="paths"
                  value={config.simulations}
                  min={PARAMETER_LIMITS.simulations.min}
                  max={PARAMETER_LIMITS.simulations.max}
                  step={PARAMETER_LIMITS.simulations.step}
                  display={(v) => formatInt(v)}
                  onChange={(value) => updateParameter('simulations', value)}
                  testId="input-simulations"
                />
                <div>
                  <label
                    htmlFor="input-seed"
                    className="text-sm font-semibold text-ink"
                  >
                    Random seed
                  </label>
                  <p id="input-seed-hint" className="mt-0.5 text-xs text-muted">
                    Same seed and assumptions reproduce the ensemble exactly.
                  </p>
                  <input
                    id="input-seed"
                    data-testid="input-seed"
                    aria-describedby="input-seed-hint"
                    type="number"
                    min={PARAMETER_LIMITS.seed.min}
                    max={PARAMETER_LIMITS.seed.max}
                    step={1}
                    value={config.seed}
                    onChange={(event) =>
                      updateParameter('seed', Math.round(Number(event.target.value)) || 1)
                    }
                    className="mt-2 min-h-9 w-full border border-line bg-surface px-3 py-1.5 font-display text-base text-ink tabular-nums focus-visible:border-teal focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal"
                  />
                </div>
              </div>
            </Tile>

            <SensitivityTornado
              results={result?.sensitivity ?? []}
              selectedMetric={sensitivityMetric}
              resultMetric={resultMetric ?? sensitivityMetric}
              resultHorizon={resultHorizon}
              selectedHorizon={config.horizon}
              onMetricChange={simulation.setSensitivityMetric}
            />
            {result && (
              <ScenarioComparison
                outcomes={result.scenarios}
                horizon={resultHorizon}
                onApply={applyScenarioByName}
                loadDisabled={isStale || computing.isComputing}
              />
            )}
          </BentoGrid>
        </div>

        <footer className="mt-8 border-t border-line pt-6">
          <div className="grid gap-8 text-sm leading-relaxed text-ink-soft md:grid-cols-3">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">Method</h3>
              <p>
                Ensembles run in a dedicated Web Worker over flat Float64Arrays. Draws come from a
                xoshiro128** generator (SplitMix32-seeded, 32-bit Math.imul arithmetic, no BigInt)
                with Box–Muller normals, truncated-normal and log-normal parameter sampling. Each
                path draws its eight parameters once, independently, and holds them constant across
                the horizon; quantiles are read from in-place sorted year slices.
              </p>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">Path equations</h3>
              <p className="font-display text-base italic text-ink">
                W<sub>b</sub>(t) = W₀ · (1 + g<sub>ai</sub>)<sup>t</sup> · (1 − e<sub>w</sub>)
                <sup>t</sup>
                <br />
                W<sub>s</sub>(t) = S₀ · {SAVINGS_GROWTH}<sup>t</sup> · a(1 − e<sup>−{ADOPTION_SATURATION_RATE}t</sup>) · E · R · F
              </p>
              <p className="mt-2">
                Fixed structural assumptions: savings-potential growth multiplier ({SAVINGS_GROWTH}
                /yr, +2.2% annually) and adoption saturation rate ({ADOPTION_SATURATION_RATE}/yr,
                half-life ≈ 6.6 yr) are fixed illustrative model constants, not empirical findings. A
                path breaks even at year T only if its net balance stays ≥ 0 from T through the
                horizon.
              </p>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">Reading the model</h3>
              <p>
                Net balance = cumulative AI-enabled savings − cumulative AI water burden; volumes
                are aggregated globally in millions of m³ with no geography, source, scarcity, or
                consumptive-use adjustment. Defaults are illustrative assumptions, not measured
                inputs, empirical probabilities, or a forecast.
              </p>
            </div>
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 text-xs text-muted">
            <span>Interactive Monte Carlo scenario tool · illustrative assumptions</span>
            <span>Made by Tazwar</span>
          </div>
        </footer>
      </main>
    </div>
  );
}
