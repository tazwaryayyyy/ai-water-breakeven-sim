# AI Water Break-Even Simulator

Interactive Web Worker Monte Carlo simulator implementing the frozen
`v0.3.0-freeze` two-pathway (`desalination` + `solar_food`, `global/consumption`)
model from [tazwaryayyyy/ai-water-breakeven](https://github.com/tazwaryayyyy/ai-water-breakeven).

## What it models

Each simulation compares cumulative global AI compute water consumption $C(t)$
against cumulative water benefits attributed to AI across two pathways:
AI-enabled desalination gains ($B_{\text{desal}}(t)$) and solar-driven
electro-agriculture displacing crop water use ($B_{\text{solar\_food}}(t)$),
across $t = 1 \dots T$ (default $T = 50$, baseline year $2027 \rightarrow
2028\text{–}2077$).

A simulated path reaches **sustained break-even** at earliest year $t^* \in [1,
T]$ if and only if its cumulative net balance stays nonnegative through the end
of the horizon:

$$N(t) = \sum_{\tau=1}^{t} \left(B_{\text{desal}}(\tau) + B_{\text{solar\_food}}(\tau) - C(\tau)\right), \qquad N(\tau) \ge 0 \ \forall \tau \in [t^*, T]$$

The implementation lives in [artifacts/ai-water-break-even](artifacts/ai-water-break-even).

## Status notice & accounting boundary

- **Exploratory placeholder parameters:** Deployment probabilities (`p_*`), AI
  attribution shares (`alpha_*`), rebound factors (`rho_*`), and desalination
  efficiency gains (`theta_desal`) carry `PLACEHOLDER` status in
  `data/parameters.csv`. Unconditional joint probabilities across all simulation
  runs must **not** be interpreted as empirical forecasts.
- **Land-displacement proxy:** `illustrative_blue_water_displacement_share`
  ($\phi$) is an exploratory cropland-displacement proxy anchored to Pikaar et
  al. (2018), not a measured global agricultural blue-water displacement rate.
- **Spatial aggregation:** Global volumes are tracked internally in cubic
  meters ($\text{m}^3$) and displayed in cubic kilometers ($\text{km}^3 = 10^9\
  \text{m}^3$). Regional watersheds, local scarcity, and seasonal timing are not
  modeled; a positive global balance does not establish a local water offset.

## Equations (`v0.3.0-freeze`, `global/consumption`)

- **AI compute water consumption:**
  `C(t) = (W_direct + k * W_indirect) * (1 + g1)^min(t, G1) * (1 + g2)^max(t - G1, 0)`
  (in the `global/consumption` scenario, `W_direct_global_consumption` combines
  Scope 1 + Scope 2 operational water and `W_indirect_global_consumption = 0`).
- **Piecewise-linear pathway ramp:**
  `ramp(t, L, R) = (t > L ? 1 : 0)` if `R == 0`, else `clip((t - L) / R, 0, 1)`.
- **Desalination supply benefit:**
  `B_desal(t) = s_desal * alpha_desal * (D_desal * theta_desal) * ramp(t, L_desal, R_desal) * (1 - rho_desal)`.
- **Solar-food agricultural displacement benefit:**
  `B_solar_food(t) = s_solar_food * alpha_solar_food * (phi * A_solar_food * (1 - r_solar_food)) * ramp(t, L_solar_food, R_solar_food) * (1 - rho_solar_food)`.

## Sampling design, PRNG, & confidence intervals

- **PRNG:** 32-bit `xoshiro128**` initialized via `SplitMix32` (pure `Math.imul`
  integer arithmetic, no `BigInt`) with independent per-replicate seeds derived via
  seed mixing (`FastPRNG.deriveSeed`).
- **Replicate Latin Hypercube Sampling (`replicate_lhs`, default):** Splits
  `N = 25,000` paths into `K = 25` independently seeded randomized LHS
  replicates (`1,000` draws/replicate), stratifying all 20 model parameter
  dimensions plus 2 latent deployment uniforms (`u_desal`, `u_solar_food`) and
  inverting deterministically via `sampleInverseCdf` (`fixed`, `uniform`,
  `triangular`, `lognormal`). Reports Student-$t$ 95% confidence intervals
  (`df = K - 1`, `replicate_lhs_t`).
- **Optional i.i.d. Monte Carlo (`iid_mc`):** Evaluates independent random
  draws with binomial Wilson 95% intervals (`wilsonInterval` explicitly rejects
  `replicate_lhs` inputs to prevent misapplied intervals).
- **Analytics included in the worker:**
  1. Five-statistic pointwise percentile trajectories (`p5`, `p25`, `median`,
     `p75`, `p95`) for annual cost, annual benefit, and cumulative net balance.
  2. Conditional break-even strata (`solar_food`, `desal`, `both`, `any`) with
     empty-replicate tracking and exact subset subarray quantile sorting.
  3. Paired Common-Random-Numbers (CRN) structural knockouts (`baseline`,
     `ceiling`, `success_1`, `alpha_1`, `flat_cost`, `no_delay`, `no_rebound`,
     `solar_food_only`, `desal_only`) with paired replicate difference CIs.
  4. Partial Rank Correlation Coefficients (PRCC) on terminal $N(T)$ and
     conditional break-even timing given solar-food deployment (flagging drivers
     with $|PRCC| > 0.85$), plus the deterministic one-at-a-time tornado on
     $N(T)$.
  5. Interactive 2D threshold-map probability resampling preserving latent
     deployment uniforms (`u_desal`, `u_solar_food`) and rejecting contradictory
     axis + forced-deployment combinations.

## Architecture

```
artifacts/ai-water-break-even/src/
├── domain/
│   ├── math/
│   │   ├── prng.ts                 # SplitMix32-seeded xoshiro128** PRNG
│   │   └── statistics.ts           # Subarray quantiles, exact Student-t CIs, Wilson guard, PRCC
│   ├── model/
│   │   ├── types.ts                # v0.3.0-freeze domain & worker wire-protocol types
│   │   ├── parameters-catalog.ts   # Exact 20 global/consumption priors & provenance metadata
│   │   └── simulation-engine.ts    # Physical equations, replicate_lhs, knockouts, threshold map
│   └── worker/
│       ├── simulation.worker.ts    # 5-stage chunked Web Worker with cancellation checkpoints
│       └── worker-client.ts        # Typed postMessage client with onerror worker recovery
├── components/
│   ├── bento/                      # BentoGrid, MetricTile, ProbabilityTile
│   ├── controls/                   # ParameterScrubber, CatalogParameterControl, ScenarioSelector
│   ├── visualization/              # MainBalanceChart, DistributionChart, SensitivityTornado,
│   │                               # ScenarioComparison (knockouts), ThresholdMapTile
│   └── ui/                         # Button, Tile
├── hooks/
│   ├── useSimulation.ts            # Debounced worker dispatch, staged progress, stale tracking
│   └── useExport.ts                # Ensemble CSV, Reproducibility JSON, 3x Chart PNG
├── App.tsx
└── index.css                       # Tailwind v4 warm editorial theme
```

## Run locally

Prerequisites: [Bun](https://bun.sh/) (recommended, matches `bun.lock` and CI)
or Node.js >= 20. From the repository root:

```bash
bun install --frozen-lockfile
bun run dev
```

```bash
bun run typecheck
bun run test
bun run build
```

The Vite dev server binds `0.0.0.0:3000` with restricted `allowedHosts`
(localhost and loopback defaults only). If a reverse proxy or remote browser
accesses the dev server via an external hostname, pass a comma-separated list of
exact hostnames (no wildcards) via `DEV_ALLOWED_HOSTS`.

## Credits & License

- Reference research model: [tazwaryayyyy/ai-water-breakeven (`v0.3.0-freeze`)](https://github.com/tazwaryayyyy/ai-water-breakeven)
- Author: [Tazwar](https://tazwaryayyyy.github.io/)
- License: MIT — see [LICENSE](LICENSE).
