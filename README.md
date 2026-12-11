# AI Water Break-Even Simulator

An interactive Monte Carlo scenario-analysis tool comparing cumulative AI
operational water burden with water savings credited to AI-enabled
interventions. All computation runs off the main thread in a dedicated Web
Worker.

## What it is

Each run samples uncertain assumptions and estimates the share of simulated
paths that reach **sustained break-even** within the selected horizon. A path
breaks even at year T if and only if its cumulative net balance stays ≥ 0 from
T through the end of the horizon — found by scanning backwards for the last
negative year.

The implementation lives in [artifacts/ai-water-break-even](artifacts/ai-water-break-even).
Its defaults are illustrative assumptions, not measured inputs, empirical
probabilities, or a real-world forecast.

## Accounting boundary and limitations

This is a **global volume-based scenario comparison**, not a location-adjusted
water balance:

- Geographic location, region, and watershed boundaries are not modeled.
- Water sources (freshwater, seawater, reclaimed water, etc.) are not
  distinguished.
- Local water scarcity, timing differences between withdrawals and savings, and
  consumptive use versus gross withdrawals are not modeled.
- A positive simulated net balance does **not** establish a local or ecological
  water offset.
- The model is not empirically validated: no real-world measurements, datasets,
  or observations inform the default values.

## Architecture

```
artifacts/ai-water-break-even/src/
├── domain/
│   ├── math/
│   │   ├── prng.ts                # 32-bit xoshiro128** (SplitMix32 seed, Math.imul, no BigInt)
│   │   └── statistics.ts          # In-place typed-array sorts and quantile extraction
│   ├── model/
│   │   ├── types.ts               # Strict domain + worker wire-protocol types
│   │   └── simulation-engine.ts   # Monte Carlo engine, sensitivity probes, and scenarios
│   └── worker/
│       ├── simulation.worker.ts   # Worker entry: runs, sensitivity, scenarios
│       └── worker-client.ts       # Typed native postMessage bridge, abortable request IDs
├── components/
│   ├── bento/                     # BentoGrid, MetricTile, ProbabilityTile
│   ├── controls/                  # ParameterScrubber, ScenarioSelector
│   ├── visualization/             # MainBalanceChart, SensitivityTornado, DistributionChart, ScenarioComparison
│   └── ui/                        # Button, Tile primitives
├── hooks/
│   ├── useSimulation.ts           # Worker lifecycle, debounced dispatch, stale-state detection
│   └── useExport.ts               # Ensemble Summary CSV / Reproducibility JSON / 3× PNG export
├── App.tsx
└── index.css                      # Tailwind v4 warm editorial theme (WCAG 2.2 AA contrast)
```

### Runtime and responsiveness

- **Off-main-thread execution.** Baseline ensembles, sensitivity probes (all 8
  parameters), and scenario comparisons run inside a Web Worker over flat
  `Float64Array` / `Int32Array` matrices. The worker yields to its message loop
  between chunks, sensitivity probes, and scenarios so a superseding run aborts
  at the next checkpoint.
- **Native worker messaging.** Uses `postMessage` with Transferable buffers,
  incrementing request IDs, and generation-token cancellation.
- **Stale-result protection.** While a new configuration is computing (or if a
  recomputation fails), the UI labels the displayed charts as the previous
  completed run and disables CSV, JSON, and chart PNG exports until outputs
  match the active controls.

## Path equations and fixed structural assumptions

- Burden: `W_b(t) = W₀ · (1 + g_ai)^t · (1 − e_water)^t`
- Savings: `W_s(t) = S₀ · 1.022^t · (adoption · (1 − e^(−0.105 t))) · E_int · R · F_attr`

Both are evaluated by iterative compounding in the inner loop and accumulated
over `t = 1..horizon`. Two structural constants in the savings equation are
**fixed illustrative model assumptions**, not empirical findings:

- **Savings-potential growth multiplier (`1.022`/yr):** compounds the baseline
  savings potential at +2.2% annually.
- **Adoption saturation coefficient (`0.105`/yr):** drives the exponential
  uptake curve `1 − e^(−0.105·t)` (half-life ≈ 6.6 years) toward the configured
  `adoptionRate` ceiling.

## Sampling assumptions

Each path draws its eight parameters once, independently, and holds them
constant for the whole horizon. There are no year-to-year random shocks, and no
correlation between assumptions is modeled.

| Parameter | Distribution | Spread |
|---|---|---|
| Starting water use | Log-normal multiplier | 0.12 log-space SD |
| AI growth | Truncated normal | 0.012 SD |
| Efficiency improvement | Truncated normal | 0.004 SD |
| Savings potential | Log-normal multiplier | 0.16 log-space SD |
| Intervention effectiveness | Truncated normal | 0.09 SD |
| Adoption rate | Truncated normal | 0.10 SD |
| Realization factor | Truncated normal | 0.09 SD |
| Attribution fraction | Truncated normal | 0.10 SD |

Boundary behavior and interpretation:

- A parameter configured exactly at a sampling bound is drawn deterministically
  at that bound (0 draws consumed) — a configured 0 disables that contribution,
  and a share configured at 1 is always sampled as 1.
- For log-normal parameters the configured base value is the **median** of the
  sampled distribution (the multiplier is log-normal with median 1).
- For truncated-normal parameters the configured value is the distribution
  **location**, not necessarily the realized arithmetic mean after truncation.
- Simulated probabilities describe the selected assumptions and distributions,
  not empirically established real-world probabilities.

## Sensitivity method

Parameter sensitivity uses **one-at-a-time low/high perturbations** while
holding the other seven assumptions fixed:

- Volume parameters (`startingWaterUse`, `savingsPotential`): approximately
  `±20%` of the configured base when nonzero. When the base is zero, the engine
  uses a fallback delta equal to `min(max(step, 5% of allowed range), allowed range)`
  — currently `40 M m³/yr` for `startingWaterUse` (`0 → 40`) and `100 M m³/yr`
  for `savingsPotential` (`0 → 100`).
- Rate parameters (`aiGrowthRate`, `efficiencyImprovement`): `±0.02`/yr.
- Share parameters (`interventionEffectiveness`, `adoptionRate`,
  `realizationFactor`, `attributionFraction`): `±0.20`.
- All probes are clamped to legal slider bounds (`PARAMETER_LIMITS`) and capped
  at `1,200` simulated paths. Near lower or upper parameter boundaries, the
  resulting low/high perturbations can be asymmetric.
- Baseline runs at `config.seed`; each parameter's low/high probe pair shares a
  deterministic offset seed `config.seed + (index * 17 + 3)`. Because all eight
  parameters draw sequentially from one `FastPRNG` stream and truncated-normal
  rejection sampling (with zero draws at exact bounds) can consume a variable
  number of draws, paired seeds give approximate variance reduction rather than
  strict Common Random Numbers.
- Tornado bars rank parameters by local output swing `|high − low|`. This does
  **not** estimate variance-based global sensitivity indices or the proportion of
  total uncertainty attributable to each parameter.

## Physical-equivalent comparators

The executive summary translates the median net volume at year `min(30, horizon)`
into three contextual comparators:

- **Olympic-size swimming pool (approx.):** `2,500 m³` assuming nominal
  `50 m × 25 m × 2 m` dimensions (actual competition pool depths vary).
- **Lake Mead reference storage:** `28,945,000 acre-feet` (`≈ 35,703.13 M m³`,
  using `1 acre-ft = 1,233.48183754752 m³`) at elevation `1,221.4 ft`, per the
  U.S. Bureau of Reclamation Hoover Dam FAQs. This is distinct from the
  reservoir's high-water line at elevation `1,229 ft`.
- **City of 500,000 residents:** an illustrative fixed benchmark of
  `50 M m³/yr` (`≈ 274 L/person/day` across 365 days), not a universal municipal
  water-demand figure.

## Run locally

From the repository root:

```bash
npm ci
npm run dev
```

```bash
npm run build
npm run typecheck
npm test
```

The Vite dev server binds `0.0.0.0:3000` with restricted `allowedHosts`
(localhost and loopback defaults only). If a reverse proxy or remote browser
accesses the dev server via an external hostname, pass a comma-separated list of
exact hostnames (no wildcards) via `DEV_ALLOWED_HOSTS`.

## Inputs and outputs

Controls cover all eight model parameters plus horizon (10–80 years), run
count (250–20,000), and seed, with one-click presets (Reference Case, High AI
Burden, Aggressive Conservation, Delayed Adoption).

- **Ensemble Summary CSV (`ai-water-break-even-ensemble-summary.csv`):** tidy
  6-column summary table containing run metadata, configured assumptions,
  year-by-year quantile summaries (`p5`, `p25`, `median`, `p75`, `p95`),
  break-even year counts, never-crosses count, and scenario median summaries. It
  does **not** contain individual path-level Monte Carlo observations.
- **Reproducibility JSON (`ai-water-break-even-simulation.json`):** full
  snapshot including `MODEL_VERSION`, structural constants, sampling
  specifications, sensitivity method metadata, configuration, and summaries.
- **Chart PNG:** 3× resolution rasterization of the cumulative balance chart.

## Interpreting the statistics

- **Sustained break-even year** — a path crosses at year T only if its net
  balance stays ≥ 0 from T through the horizon.
- **Median crossing year** (executive summary and scenario comparison) — the
  median *among paths that actually reach* a sustained crossing; undefined when
  no path crosses.
- **Pointwise percentile intervals** (`p5–p95` and `p25–p75` in the main chart)
  — year-specific marginal quantiles across paths at each year `t`, **not**
  simultaneous confidence bands over entire trajectories.
- **Independent series medians** — burden, savings, and net balance each
  compute their own year-by-year median; median net balance does not generally
  equal median savings minus median burden.
- **Mean capped crossing year** (sensitivity tornado option) — the mean of
  `min(crossing year, horizon)` over *all* paths, capping non-crossing paths at
  the observation horizon.

## License

MIT. See [LICENSE](LICENSE).
