import { type CSSProperties } from 'react';
import { AlertTriangle, Lock } from 'lucide-react';
import {
  formatParameterBoundsSummary,
  formatParameterValue,
} from '@/lib/format';
import type {
  ParameterBounds,
  ParameterDefinition,
  ProvenanceStatus,
} from '@/domain/model/types';

export function ProvenanceBadge({
  status,
  confidence,
}: {
  status: ProvenanceStatus | 'deployment';
  confidence?: string;
}) {
  if (status === 'deployment') {
    return (
      <span className="border border-ink/25 bg-ink/[0.04] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-soft">
        Bernoulli
      </span>
    );
  }
  if (status === 'sourced') {
    return (
      <span className="border border-teal/40 bg-teal/[0.07] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-teal">
        Sourced{confidence ? ` · ${confidence}` : ''}
      </span>
    );
  }
  if (status === 'assumption') {
    return (
      <span className="border border-ink/25 bg-ink/[0.05] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-soft">
        Assumption{confidence ? ` · ${confidence}` : ''}
      </span>
    );
  }
  return (
    <span className="border border-rust/45 bg-rust/[0.07] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rust">
      PLACEHOLDER
    </span>
  );
}

interface ParameterScrubberProps {
  label: string;
  hint?: string;
  unit?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display?: (value: number) => string;
  onChange: (value: number) => void;
  testId?: string;
  disabled?: boolean;
}

/**
 * Precision slider with tactile feedback and tabular-numeral readout.
 */
export function ParameterScrubber({
  label,
  hint,
  unit,
  value,
  min,
  max,
  step,
  display,
  onChange,
  testId,
  disabled = false,
}: ParameterScrubberProps) {
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
  const shown = display ? display(value) : String(value);
  const hintId = testId && hint ? `${testId}-hint` : undefined;

  return (
    <div className="group min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <label htmlFor={testId} className="text-sm font-semibold text-ink">
          {label}
        </label>
        <span className="flex items-baseline gap-1.5">
          <span className="font-display text-base leading-none text-ink tabular-nums">
            {shown}
          </span>
          {unit && <span className="text-xs text-muted">{unit}</span>}
        </span>
      </div>
      <input
        id={testId}
        data-testid={testId}
        aria-label={label}
        aria-describedby={hintId}
        type="range"
        inputMode="decimal"
        disabled={disabled}
        className="scrubber mt-1.5 w-full disabled:cursor-not-allowed disabled:opacity-50"
        style={{ '--fill': `${fill}%` } as CSSProperties}
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <div className="mt-0.5 flex justify-between text-xs text-muted tabular-nums">
        <span>{display ? display(min) : min}</span>
        <span>{display ? display(max) : max}</span>
      </div>
      {hint && (
        <p id={hintId} className="mt-1 text-xs leading-snug text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

interface CatalogParameterControlProps {
  def: ParameterDefinition;
  bounds: ParameterBounds;
  onChangeNominal: (value: number) => void;
}

/**
 * Parameter scrubber tied to a frozen v0.3.0-freeze catalog entry, showing
 * provenance badge, distribution bounds, and proxy disclaimers.
 */
export function CatalogParameterControl({
  def,
  bounds,
  onChangeNominal,
}: CatalogParameterControlProps) {
  const isLocked = Boolean(def.locked || def.distribution === 'fixed');
  const isDisplacementProxy = def.name === 'illustrative_blue_water_displacement_share';
  const fill =
    def.domainMax > def.domainMin
      ? ((bounds.mode - def.domainMin) / (def.domainMax - def.domainMin)) * 100
      : 0;

  return (
    <div
      className={
        'min-w-0 border p-3 ' +
        (isDisplacementProxy
          ? 'border-rust/40 bg-rust/[0.03]'
          : 'border-line bg-paper/45')
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <label
          htmlFor={`input-${def.name}`}
          className="min-w-0 flex-1 text-sm font-semibold leading-snug text-ink"
        >
          {def.label}
        </label>
        <ProvenanceBadge status={def.status} confidence={def.confidence} />
      </div>

      <div className="mt-1.5 flex items-baseline justify-between gap-2">
        <span className="text-[11px] text-muted tabular-nums">
          {formatParameterBoundsSummary(def, bounds.low, bounds.mode, bounds.high)}
        </span>
        <span className="font-display text-base leading-none text-ink tabular-nums">
          {formatParameterValue(def, bounds.mode)}
        </span>
      </div>

      {isLocked ? (
        <div className="mt-2 flex items-center gap-1.5 border border-line bg-surface px-2.5 py-1.5 text-xs text-muted">
          <Lock size={12} aria-hidden="true" />
          <span>Fixed at 0 (Scope 1+2 combined in global direct baseline)</span>
        </div>
      ) : (
        <>
          <input
            id={`input-${def.name}`}
            data-testid={`input-${def.name}`}
            aria-label={def.label}
            type="range"
            inputMode="decimal"
            className="scrubber mt-1.5 w-full"
            style={{ '--fill': `${fill}%` } as CSSProperties}
            value={bounds.mode}
            min={def.domainMin}
            max={def.domainMax}
            step={def.step}
            onChange={(event) => onChangeNominal(Number(event.target.value))}
          />
          <div className="flex justify-between text-[11px] text-muted tabular-nums">
            <span>{formatParameterValue(def, def.domainMin)}</span>
            <span>{formatParameterValue(def, def.domainMax)}</span>
          </div>
        </>
      )}

      {isDisplacementProxy && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-rust">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Cropland-displacement proxy (Pikaar et al., 2018), NOT a measured global
            agricultural blue-water displacement rate.
          </span>
        </p>
      )}
    </div>
  );
}
