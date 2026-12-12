import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Tile } from '@/components/ui/Tile';
import { GLOBAL_CONSUMPTION_PARAMETERS, PARAMETER_BY_KEY } from '@/domain/model/parameters-catalog';
import { formatParameterValue, formatPercent, formatPercentCI } from '@/lib/format';
import type {
  ParameterKey,
  ThresholdCell,
  ThresholdConditional,
  ThresholdMapConfig,
  ThresholdMapResult,
} from '@/domain/model/types';

interface ThresholdMapTileProps {
  thresholdConfig: ThresholdMapConfig;
  maxHorizon: number;
  thresholdMap: ThresholdMapResult | null;
  onChange: (patch: Partial<ThresholdMapConfig>) => void;
}

const SWEEPABLE_PARAMS = GLOBAL_CONSUMPTION_PARAMETERS.filter(
  (p) => p.distribution !== 'fixed' && p.high > p.low,
);

function cellBackground(p: number): string {
  // Editorial interpolation: low probability warm rust tint -> neutral cream -> high probability deep teal
  if (p >= 0.5) {
    const t = Math.min(1, (p - 0.5) / 0.5);
    const alpha = 0.14 + t * 0.68;
    return `rgba(18, 118, 107, ${alpha.toFixed(2)})`;
  }
  const t = Math.min(1, (0.5 - p) / 0.5);
  const alpha = 0.08 + t * 0.42;
  return `rgba(163, 73, 38, ${alpha.toFixed(2)})`;
}

/**
 * Interactive 2D Threshold-Map Probability Resampling surface.
 * Retains latent deployment uniforms (u_desal, u_solar_food) when p_* is swept
 * and catches contradictory axis + conditional settings cleanly.
 */
export function ThresholdMapTile({
  thresholdConfig,
  maxHorizon,
  thresholdMap,
  onChange,
}: ThresholdMapTileProps) {
  const [hoveredCell, setHoveredCell] = useState<ThresholdCell | null>(null);

  const xDef = PARAMETER_BY_KEY[thresholdMap?.xKey ?? thresholdConfig.xKey];
  const yDef = PARAMETER_BY_KEY[thresholdMap?.yKey ?? thresholdConfig.yKey];

  const gridSize = thresholdMap?.grid ?? thresholdConfig.grid;
  const xValues = thresholdMap?.xValues ?? [];
  const yValues = thresholdMap?.yValues ?? [];

  // Map flat row-major (x outer, y inner) into rendered rows with highest y at top
  const rows: ThresholdCell[][] = [];
  if (thresholdMap && !thresholdMap.error && thresholdMap.cells.length === xValues.length * yValues.length) {
    for (let yi = yValues.length - 1; yi >= 0; yi--) {
      const row: ThresholdCell[] = [];
      for (let xi = 0; xi < xValues.length; xi++) {
        row.push(thresholdMap.cells[xi * yValues.length + yi]);
      }
      rows.push(row);
    }
  }

  return (
    <Tile
      index="07"
      title="Two-parameter break-even threshold surface"
      note={`P(break-even ≤ year ${thresholdConfig.horizon}) across a ${gridSize}×${gridSize} parameter grid (${thresholdConfig.nPerCell} CRN paths/cell).`}
      className="xl:col-span-12"
      data-testid="chart-threshold-map"
      footer="Threshold cells reuse base draws with latent deployment uniforms (u_desal, u_solar_food). Contradictory probability-axis + forced-deployment combinations are rejected."
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-xs text-muted">
          X axis parameter
          <select
            aria-label="Threshold X axis"
            value={thresholdConfig.xKey}
            onChange={(e) => onChange({ xKey: e.target.value as ParameterKey })}
            className="mt-1 min-h-9 w-full cursor-pointer border border-line bg-surface px-2.5 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-teal"
          >
            {SWEEPABLE_PARAMS.map((p) => (
              <option key={p.name} value={p.name} disabled={p.name === thresholdConfig.yKey}>
                {p.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs text-muted">
          Y axis parameter
          <select
            aria-label="Threshold Y axis"
            value={thresholdConfig.yKey}
            onChange={(e) => onChange({ yKey: e.target.value as ParameterKey })}
            className="mt-1 min-h-9 w-full cursor-pointer border border-line bg-surface px-2.5 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-teal"
          >
            {SWEEPABLE_PARAMS.map((p) => (
              <option key={p.name} value={p.name} disabled={p.name === thresholdConfig.xKey}>
                {p.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs text-muted">
          Conditional deployment
          <select
            aria-label="Threshold conditional mode"
            value={thresholdConfig.conditional}
            onChange={(e) => onChange({ conditional: e.target.value as ThresholdConditional })}
            className="mt-1 min-h-9 w-full cursor-pointer border border-line bg-surface px-2.5 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-teal"
          >
            <option value="none">None (use sampled p_*)</option>
            <option value="solar_food">Force solar_food deployed</option>
            <option value="desal">Force desal deployed</option>
            <option value="both">Force both deployed</option>
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs text-muted">
            Target year
            <select
              aria-label="Threshold horizon"
              value={thresholdConfig.horizon}
              onChange={(e) => onChange({ horizon: Number(e.target.value) })}
              className="mt-1 min-h-9 w-full cursor-pointer border border-line bg-surface px-2 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-teal"
            >
              {[10, 20, 30, 50, maxHorizon]
                .filter((v, idx, arr) => v <= maxHorizon && arr.indexOf(v) === idx)
                .sort((a, b) => a - b)
                .map((h) => (
                  <option key={h} value={h}>
                    Year {h}
                  </option>
                ))}
            </select>
          </label>
          <label className="block text-xs text-muted">
            Grid size
            <select
              aria-label="Threshold grid resolution"
              value={thresholdConfig.grid}
              onChange={(e) => onChange({ grid: Number(e.target.value) })}
              className="mt-1 min-h-9 w-full cursor-pointer border border-line bg-surface px-2 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-teal"
            >
              <option value={7}>7×7</option>
              <option value={9}>9×9</option>
              <option value={11}>11×11</option>
              <option value={15}>15×15</option>
            </select>
          </label>
        </div>
      </div>

      {thresholdMap?.error ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 border border-rust/45 bg-rust/[0.06] px-4 py-3 text-xs text-rust"
        >
          <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{thresholdMap.error}</span>
        </div>
      ) : !thresholdMap ? (
        <div className="h-[280px] animate-pulse bg-ink/[0.05] motion-reduce:animate-none" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
          <div className="overflow-x-auto">
            <div className="inline-block min-w-full">
              <div className="flex items-stretch gap-2">
                <div className="flex flex-col justify-between py-1 text-right text-[11px] text-muted tabular-nums">
                  {[...yValues].reverse().map((yv, idx) => (
                    <span key={idx} className="leading-none">
                      {formatParameterValue(yDef, yv)}
                    </span>
                  ))}
                </div>

                <div
                  className="grid flex-1 gap-1"
                  style={{
                    gridTemplateColumns: `repeat(${xValues.length}, minmax(26px, 1fr))`,
                  }}
                >
                  {rows.flat().map((cell, idx) => {
                    const isDark = cell.p >= 0.72 || cell.p <= 0.12;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onMouseEnter={() => setHoveredCell(cell)}
                        onFocus={() => setHoveredCell(cell)}
                        className="flex h-8 cursor-crosshair items-center justify-center border border-line/60 text-[11px] font-medium tabular-nums transition-transform hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-ink"
                        style={{
                          backgroundColor: cellBackground(cell.p),
                          color: isDark ? '#fffdf7' : '#211c15',
                        }}
                        title={`${xDef.label}: ${formatParameterValue(xDef, cell.x)} · ${yDef.label}: ${formatParameterValue(yDef, cell.y)} → ${formatPercent(cell.p, 1)}`}
                      >
                        {Math.round(cell.p * 100)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-2 ml-16 grid gap-1 text-center text-[11px] text-muted tabular-nums"
                style={{
                  gridTemplateColumns: `repeat(${xValues.length}, minmax(26px, 1fr))`,
                }}
              >
                {xValues.map((xv, idx) => (
                  <span key={idx} className="truncate">
                    {idx === 0 || idx === xValues.length - 1 || idx === Math.floor(xValues.length / 2)
                      ? formatParameterValue(xDef, xv)
                      : ''}
                  </span>
                ))}
              </div>
              <div className="mt-1 text-center text-xs font-medium text-ink-soft">
                {xDef.label} → (Y-axis: {yDef.label})
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between border border-line bg-paper/55 p-4 text-xs">
            <div>
              <p className="font-semibold uppercase tracking-wide text-muted">Cell readout</p>
              {hoveredCell ? (
                <div className="mt-3 space-y-2 tabular-nums">
                  <div>
                    <span className="text-muted">{xDef.label}:</span>{' '}
                    <span className="font-semibold text-ink">
                      {formatParameterValue(xDef, hoveredCell.x)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted">{yDef.label}:</span>{' '}
                    <span className="font-semibold text-ink">
                      {formatParameterValue(yDef, hoveredCell.y)}
                    </span>
                  </div>
                  <div className="border-t border-dashed border-line pt-2">
                    <div className="font-display text-2xl text-ink">
                      {formatPercent(hoveredCell.p, 1)}
                    </div>
                    <div className="mt-0.5 text-muted">
                      95% CI: {formatPercentCI(hoveredCell.ciLow, hoveredCell.ciHigh, 1)}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-3 leading-relaxed text-muted">
                  Hover or focus any cell to inspect exact break-even probability and confidence
                  bounds at that parameter coordinate.
                </p>
              )}
            </div>

            <div className="mt-4 border-t border-line pt-3">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span>0% break-even</span>
                <span>50%</span>
                <span>100%</span>
              </div>
              <div className="mt-1 h-2.5 w-full bg-gradient-to-r from-[#a34926]/55 via-[#fffdf7] to-[#12766b]/85 border border-line" />
            </div>
          </div>
        </div>
      )}
    </Tile>
  );
}
