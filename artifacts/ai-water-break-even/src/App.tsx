import { Activity, FileJson, FileSpreadsheet } from 'lucide-react';
import { BentoGrid } from '@/components/bento/BentoGrid';
import { MetricTile } from '@/components/bento/MetricTile';
import { ProbabilityTile } from '@/components/bento/ProbabilityTile';
import {
  CatalogParameterControl,
  ParameterScrubber,
} from '@/components/controls/ParameterScrubber';
import { ScenarioSelector } from '@/components/controls/ScenarioSelector';
import { MainBalanceChart } from '@/components/visualization/MainBalanceChart';
import { SensitivityTornado } from '@/components/visualization/SensitivityTornado';
import { ScenarioComparison } from '@/components/visualization/ScenarioComparison';
import { ThresholdMapTile } from '@/components/visualization/ThresholdMapTile';
import { Button } from '@/components/ui/Button';
import { Tile } from '@/components/ui/Tile';
import { GLOBAL_CONSUMPTION_PARAMETERS } from '@/domain/model/parameters-catalog';
import { SCENARIO_PRESETS } from '@/domain/model/simulation-engine';
import {
  MODEL_VERSION,
  RUN_CONTROL_LIMITS,
  type ParameterGroup,
  type WorkerStage,
} from '@/domain/model/types';
import { useSimulation } from '@/hooks/useSimulation';
import { useExport } from '@/hooks/useExport';
import { formatInt } from '@/lib/format';

const STAGE_LABELS: Record<WorkerStage, string> = {
  baseline: 'Replicate-LHS ensemble',
  conditional: 'Conditional strata',
  knockouts: 'CRN knockouts',
  sensitivity: 'PRCC & OAT sensitivity',
  threshold: '2D threshold surface',
};

const GROUP_SECTIONS: ReadonlyArray<{
  group: ParameterGroup;
  title: string;
  subtitle: string;
}> = [
  {
    group: 'ai_compute',
    title: 'AI Compute Water Consumption (C)',
    subtitle: '2027 global baseline (scope 1+2 combined) and two-phase annual growth trajectory.',
  },
  {
    group: 'desalination',
    title: 'Pathway 1 · AI-Enabled Desalination (B_desal)',
    subtitle: 'Global desalination inventory credit, cost/energy improvement gain, lag, ramp, attribution, and rebound.',
  },
  {
    group: 'solar_food',
    title: 'Pathway 2 · Solar Food / Electro-Agriculture (B_solar_food)',
    subtitle: 'Agricultural blue-water displacement potential, relative intensity, lag, ramp, attribution, and rebound.',
  },
];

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
  stage: WorkerStage | null;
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
            Monte Carlo scenario simulator · {MODEL_VERSION}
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
                <Activity
                  size={14}
                  className="animate-pulse motion-reduce:animate-none"
                  aria-hidden="true"
                />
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
    result,
    isStale,
    error,
    computing,
    sensitivityViewMode,
    setSensitivityViewMode,
    activePreset,
    updateParameterNominal,
    updateRunControl,
    updateSamplingMethod,
    updateThreshold,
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
            Global consumption basis · {MODEL_VERSION} · two-pathway sustained break-even model
          </p>
          <h1 className="mt-2.5 max-w-3xl font-display text-[30px] leading-[1.1] tracking-tight text-ink sm:text-[36px] md:text-[44px]">
            AI water use versus desalination and solar-food offsets
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-soft">
            Each run pairs a two-phase AI water consumption trajectory with two potential
            water-benefit pathways — desalination efficiency and solar-driven electro-agriculture —
            across {formatInt(config.simulations)} paths (
            {config.samplingMethod === 'replicate_lhs'
              ? `${config.nReplicates} randomized LHS replicates`
              : 'i.i.d. Monte Carlo'}
            ) inside a dedicated Web Worker.
          </p>
        </section>

        <aside
          aria-label="Model accounting boundary"
          className="mt-4 border border-line bg-surface px-4 py-3 text-sm leading-relaxed text-ink-soft sm:text-[15px]"
        >
          <strong className="font-semibold text-ink">Accounting boundary:</strong> This global
          consumption-basis comparison aggregates cubic kilometers (km³ = 10⁹ m³) worldwide without
          watershed, basin scarcity, or seasonal adjustments. Deployment probabilities, attribution
          shares, rebound factors, and desalination gains remain exploratory{' '}
          <span className="font-semibold text-rust">PLACEHOLDER</span> priors; a positive balance
          does not establish a local water offset.
        </aside>

        {error && (
          <div
            role="alert"
            className="mt-4 border border-rust/45 bg-rust/[0.06] px-4 py-3 text-sm text-rust"
          >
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
              {formatInt(result.summary.config.simulations)} paths (
              {result.summary.samplingMethod === 'replicate_lhs'
                ? `${result.summary.nReplicates} LHS replicates`
                : 'i.i.d. MC'}
              ) · {result.summary.config.horizon}-year horizon · seed{' '}
              {formatInt(result.summary.config.seed)}.
            </span>{' '}
            Exports remain disabled until outputs match the active controls.
          </div>
        )}

        <div className="mt-4 md:mt-6">
          <BentoGrid>
            <MetricTile result={result} isStale={isStale} />
            <ProbabilityTile
              summary={result?.summary ?? null}
              conditional={result?.conditional ?? []}
            />
            <MainBalanceChart
              summary={result?.summary ?? null}
              onExportPNG={exportPNG}
              exportDisabled={exportsDisabled}
              isStale={isStale}
            />

            <Tile
              index="04"
              title="Model parameters & sampling controls"
              note="Shifting any nominal parameter slides its [low, mode, high] uncertainty bounds cleanly while keeping provenance tags visible."
              className="xl:col-span-12"
              footer={
                <span className="tabular-nums">
                  {formatInt(config.simulations)} paths ·{' '}
                  {config.samplingMethod === 'replicate_lhs'
                    ? `${config.nReplicates} LHS replicates (${Math.floor(config.simulations / config.nReplicates)} draws/rep)`
                    : 'i.i.d. Monte Carlo'}
                  · {config.horizon}-year horizon ({config.startYear + 1}–
                  {config.startYear + config.horizon}) · seed {formatInt(config.seed)}
                </span>
              }
            >
              <ScenarioSelector
                presets={SCENARIO_PRESETS}
                activePreset={activePreset}
                samplingMethod={config.samplingMethod}
                onSelect={applyPreset}
                onSamplingMethodChange={updateSamplingMethod}
                onReset={reset}
                onNewSeed={newSeed}
              />

              <div className="my-6 border-t border-dashed border-line" />

              <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-4">
                <ParameterScrubber
                  label="Time horizon"
                  hint={`Simulated years (${config.startYear + 1}–${config.startYear + config.horizon})`}
                  unit="yr"
                  value={config.horizon}
                  min={RUN_CONTROL_LIMITS.horizon.min}
                  max={RUN_CONTROL_LIMITS.horizon.max}
                  step={RUN_CONTROL_LIMITS.horizon.step}
                  display={(v) => `${v} yr`}
                  onChange={(value) => updateRunControl('horizon', value)}
                  testId="input-horizon"
                />
                <ParameterScrubber
                  label="Monte Carlo paths"
                  hint="Total paths split across LHS replicates"
                  unit="paths"
                  value={config.simulations}
                  min={Math.max(RUN_CONTROL_LIMITS.simulations.min, 2 * config.nReplicates)}
                  max={RUN_CONTROL_LIMITS.simulations.max}
                  step={RUN_CONTROL_LIMITS.simulations.step}
                  display={(v) => formatInt(v)}
                  onChange={(value) => updateRunControl('simulations', value)}
                  testId="input-simulations"
                />
                <ParameterScrubber
                  label="LHS replicates (K)"
                  hint="Independent replicates for Student-t 95% CIs"
                  unit="reps"
                  value={config.nReplicates}
                  min={RUN_CONTROL_LIMITS.nReplicates.min}
                  max={RUN_CONTROL_LIMITS.nReplicates.max}
                  step={RUN_CONTROL_LIMITS.nReplicates.step}
                  disabled={config.samplingMethod !== 'replicate_lhs'}
                  display={(v) => `${v}`}
                  onChange={(value) => updateRunControl('nReplicates', value)}
                  testId="input-nReplicates"
                />
                <div>
                  <label htmlFor="input-seed" className="text-sm font-semibold text-ink">
                    Random seed
                  </label>
                  <p id="input-seed-hint" className="mt-0.5 text-xs text-muted">
                    Exact seed reproduces every path deterministically.
                  </p>
                  <input
                    id="input-seed"
                    data-testid="input-seed"
                    aria-describedby="input-seed-hint"
                    type="number"
                    min={RUN_CONTROL_LIMITS.seed.min}
                    max={RUN_CONTROL_LIMITS.seed.max}
                    step={1}
                    value={config.seed}
                    onChange={(event) =>
                      updateRunControl('seed', Math.round(Number(event.target.value)) || 1)
                    }
                    className="mt-2 min-h-9 w-full border border-line bg-surface px-3 py-1.5 font-display text-base text-ink tabular-nums focus-visible:border-teal focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal"
                  />
                </div>
              </div>

              <div className="mt-6 space-y-6 border-t border-dashed border-line pt-6">
                {GROUP_SECTIONS.map((section) => {
                  const params = GLOBAL_CONSUMPTION_PARAMETERS.filter(
                    (p) => p.group === section.group,
                  );
                  return (
                    <div key={section.group}>
                      <div className="mb-3">
                        <h3 className="text-sm font-semibold text-ink">{section.title}</h3>
                        <p className="text-xs text-muted">{section.subtitle}</p>
                      </div>
                      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                        {params.map((def) => (
                          <CatalogParameterControl
                            key={def.name}
                            def={def}
                            bounds={config.parameters[def.name]}
                            onChangeNominal={(val) => updateParameterNominal(def.name, val)}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Tile>

            <SensitivityTornado
              prcc={result?.prcc ?? []}
              tornado={result?.tornado ?? []}
              viewMode={sensitivityViewMode}
              resultHorizon={resultHorizon}
              onViewModeChange={setSensitivityViewMode}
            />

            <ScenarioComparison knockouts={result?.knockouts ?? []} horizon={resultHorizon} />

            <ThresholdMapTile
              thresholdConfig={config.threshold}
              maxHorizon={config.horizon}
              thresholdMap={result?.thresholdMap ?? null}
              onChange={updateThreshold}
            />
          </BentoGrid>
        </div>

        <footer className="mt-8 border-t border-line pt-6">
          <div className="grid gap-8 text-sm leading-relaxed text-ink-soft md:grid-cols-3">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">Method &amp; Uncertainty</h3>
              <p>
                Simulations run in a dedicated Web Worker using a SplitMix32-seeded xoshiro128**
                generator (32-bit <code>Math.imul</code> arithmetic, no BigInt). Replicate LHS
                stratifies all uncertain parameters plus two latent deployment uniforms into{' '}
                <em>K</em> independently seeded replicates and computes exact Student-<em>t</em> 95%
                confidence intervals (<code>df = K − 1</code>). Conditional strata, paired CRN
                knockouts, PRCC diagnostics, and 2D threshold surfaces share the same physical kernel.
              </p>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">Frozen Equations ({MODEL_VERSION})</h3>
              <p className="font-display text-sm italic leading-relaxed text-ink">
                C(t) = (W<sub>dir</sub> + k·W<sub>ind</sub>)(1 + g₁)<sup>min(t,G₁)</sup>(1 + g₂)
                <sup>max(t−G₁, 0)</sup>
                <br />
                B<sub>desal</sub>(t) = s<sub>d</sub> α<sub>d</sub> D θ<sub>d</sub> ramp(t, L<sub>d</sub>, R<sub>d</sub>)(1 − ρ<sub>d</sub>)
                <br />
                B<sub>food</sub>(t) = s<sub>f</sub> α<sub>f</sub> φ A(1 − r) ramp(t, L<sub>f</sub>, R<sub>f</sub>)(1 − ρ<sub>f</sub>)
                <br />
                N(t) = Σ<sub>τ=1..t</sub> (B<sub>desal</sub>(τ) + B<sub>food</sub>(τ) − C(τ))
              </p>
              <p className="mt-2 text-xs text-muted">
                Sustained break-even year <em>t*</em> is the earliest year such that{' '}
                <em>N(τ) ≥ 0</em> for all <em>τ ∈ [t*, T]</em>.
              </p>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">Reference Model &amp; Caveats</h3>
              <p>
                Faithfully ports the{' '}
                <a
                  href="https://github.com/tazwaryayyyy/ai-water-breakeven"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-teal underline underline-offset-2 hover:text-ink"
                >
                  ai-water-breakeven ({MODEL_VERSION})
                </a>{' '}
                <code>global/consumption</code> specification. Sourced baselines anchor{' '}
                <code>W_direct</code>, <code>D_desal</code>, and <code>A_solar_food</code>, while{' '}
                <code>illustrative_blue_water_displacement_share</code> (φ) is a cropland-displacement
                proxy and deployment/attribution/rebound/desal-gain parameters are exploratory{' '}
                <code>PLACEHOLDER</code> distributions.
              </p>
            </div>
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 text-xs text-muted">
            <span>
              Interactive Monte Carlo scenario tool ·{' '}
              <a
                href="https://github.com/tazwaryayyyy/ai-water-breakeven"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-ink"
              >
                ai-water-breakeven ({MODEL_VERSION})
              </a>
            </span>
            <span>
              Made by{' '}
              <a
                href="https://tazwaryayyyy.github.io/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-ink underline underline-offset-2 hover:text-teal"
              >
                Tazwar
              </a>
            </span>
          </div>
        </footer>
      </main>
    </div>
  );
}
