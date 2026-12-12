import { Dices, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { ScenarioPreset } from '@/domain/model/simulation-engine';
import type { SamplingMethod } from '@/domain/model/types';

interface ScenarioSelectorProps {
  presets: ScenarioPreset[];
  activePreset: ScenarioPreset | null;
  samplingMethod: SamplingMethod;
  onSelect: (preset: ScenarioPreset) => void;
  onSamplingMethodChange: (method: SamplingMethod) => void;
  onReset: () => void;
  onNewSeed: () => void;
}

/**
 * One-click scenario presets plus sampling-design toggle (`replicate_lhs` vs `iid_mc`),
 * reset, and new-seed actions.
 */
export function ScenarioSelector({
  presets,
  activePreset,
  samplingMethod,
  onSelect,
  onSamplingMethodChange,
  onReset,
  onNewSeed,
}: ScenarioSelectorProps) {
  return (
    <div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {presets.map((preset) => {
          const active = activePreset?.id === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`button-preset-${preset.id}`}
              aria-pressed={active}
              onClick={() => onSelect(preset)}
              className={
                'min-w-0 cursor-pointer border p-3 text-left transition-colors duration-100 ' +
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal ' +
                (active
                  ? 'border-teal bg-teal/[0.07]'
                  : 'border-line bg-surface hover:border-ink/40 hover:bg-ink/[0.02]')
              }
            >
              <span
                className={
                  'block text-sm font-semibold leading-tight ' +
                  (active ? 'text-teal' : 'text-ink')
                }
              >
                {preset.name}
              </span>
              <span className="mt-1 block text-xs leading-snug text-muted">{preset.note}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-muted">
          {activePreset ? `Loaded: ${activePreset.name}` : 'Custom parameter bounds'}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Sampling design"
            className="inline-flex border border-line bg-paper p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => onSamplingMethodChange('replicate_lhs')}
              aria-pressed={samplingMethod === 'replicate_lhs'}
              className={
                'cursor-pointer px-2.5 py-1 font-medium transition-colors ' +
                (samplingMethod === 'replicate_lhs'
                  ? 'bg-surface text-teal shadow-xs'
                  : 'text-muted hover:text-ink')
              }
            >
              Replicate LHS + t-CI
            </button>
            <button
              type="button"
              onClick={() => onSamplingMethodChange('iid_mc')}
              aria-pressed={samplingMethod === 'iid_mc'}
              className={
                'cursor-pointer px-2.5 py-1 font-medium transition-colors ' +
                (samplingMethod === 'iid_mc'
                  ? 'bg-surface text-teal shadow-xs'
                  : 'text-muted hover:text-ink')
              }
            >
              i.i.d. MC + Wilson
            </button>
          </div>
          <Button size="sm" variant="ghost" onClick={onReset}>
            <RotateCcw size={14} aria-hidden="true" /> Reset
          </Button>
          <Button size="sm" variant="ghost" onClick={onNewSeed}>
            <Dices size={14} aria-hidden="true" /> New seed
          </Button>
        </div>
      </div>
    </div>
  );
}
