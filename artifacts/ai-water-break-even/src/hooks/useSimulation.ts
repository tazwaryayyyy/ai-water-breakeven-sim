/**
 * React 19 hook owning the v0.3.0-freeze simulation lifecycle: parameter bounds
 * & run controls, debounced worker dispatch, staged progress across all five
 * stages, and explicit stale-result detection.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_CONFIG, PARAMETER_BY_KEY, PARAMETER_KEYS } from '@/domain/model/parameters-catalog';
import {
  SCENARIO_PRESETS,
  sanitizeConfig,
  shiftParameterBounds,
  type ScenarioPreset,
} from '@/domain/model/simulation-engine';
import type {
  ParameterBounds,
  ParameterKey,
  RunControlKey,
  SamplingMethod,
  ScenarioConfig,
  SensitivityViewMode,
  SimulationResult,
  ThresholdMapConfig,
} from '@/domain/model/types';
import {
  RequestCancelledError,
  getSimulationClient,
  type SimulationProgress,
} from '@/domain/worker/worker-client';

const DISPATCH_DEBOUNCE_MS = 140;

const STAGE_OFFSETS: Record<SimulationProgress['stage'], number> = {
  baseline: 0,
  conditional: 0.48,
  knockouts: 0.54,
  sensitivity: 0.72,
  threshold: 0.80,
};
const STAGE_WEIGHTS: Record<SimulationProgress['stage'], number> = {
  baseline: 0.48,
  conditional: 0.06,
  knockouts: 0.18,
  sensitivity: 0.08,
  threshold: 0.20,
};

export interface ComputingState {
  isComputing: boolean;
  fraction: number | null;
  stage: SimulationProgress['stage'] | null;
}

export function parameterBoundsMatch(a: ParameterBounds, b: ParameterBounds): boolean {
  return (
    Math.abs(a.low - b.low) < 1e-12 &&
    Math.abs(a.mode - b.mode) < 1e-12 &&
    Math.abs(a.high - b.high) < 1e-12
  );
}

/** Exact structural comparison of two sanitized ScenarioConfig objects. */
export function configsMatch(a: ScenarioConfig, b: ScenarioConfig): boolean {
  for (const key of PARAMETER_KEYS) {
    if (!parameterBoundsMatch(a.parameters[key], b.parameters[key])) return false;
  }
  return (
    a.horizon === b.horizon &&
    a.startYear === b.startYear &&
    a.simulations === b.simulations &&
    a.nReplicates === b.nReplicates &&
    a.samplingMethod === b.samplingMethod &&
    a.seed === b.seed &&
    Math.abs(a.kSwitch - b.kSwitch) < 1e-12 &&
    a.threshold.xKey === b.threshold.xKey &&
    a.threshold.yKey === b.threshold.yKey &&
    a.threshold.horizon === b.threshold.horizon &&
    a.threshold.grid === b.threshold.grid &&
    a.threshold.nPerCell === b.threshold.nPerCell &&
    a.threshold.conditional === b.threshold.conditional
  );
}

export function isResultStale(
  completedConfig: ScenarioConfig | null,
  currentConfig: ScenarioConfig,
): boolean {
  if (!completedConfig) return false;
  return !configsMatch(completedConfig, currentConfig);
}

export function useSimulation() {
  const [config, setConfigState] = useState<ScenarioConfig>(DEFAULT_CONFIG);
  const [sensitivityViewMode, setSensitivityViewMode] =
    useState<SensitivityViewMode>('prcc_nt');
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [computing, setComputing] = useState<ComputingState>({
    isComputing: true,
    fraction: null,
    stage: null,
  });

  const dispatchGeneration = useRef(0);

  const setConfig = useCallback(
    (next: ScenarioConfig | ((current: ScenarioConfig) => ScenarioConfig)) => {
      setConfigState((current) =>
        sanitizeConfig(typeof next === 'function' ? next(current) : next),
      );
    },
    [],
  );

  useEffect(() => {
    const client = getSimulationClient();
    const generation = ++dispatchGeneration.current;
    let timer: ReturnType<typeof setTimeout> | undefined;

    setComputing((state) => ({ ...state, isComputing: true }));
    timer = setTimeout(() => {
      client
        .execute(sanitizeConfig(config), {
          includeKnockouts: true,
          includeSensitivity: true,
          includeThreshold: true,
          onProgress: (progress) => {
            if (dispatchGeneration.current !== generation) return;
            setComputing({
              isComputing: true,
              stage: progress.stage,
              fraction:
                STAGE_OFFSETS[progress.stage] +
                STAGE_WEIGHTS[progress.stage] *
                  (progress.total > 0 ? progress.completed / progress.total : 1),
            });
          },
        })
        .then((next) => {
          if (dispatchGeneration.current !== generation) return;
          setResult(next);
          setError(null);
          setComputing({ isComputing: false, fraction: null, stage: null });
        })
        .catch((cause: unknown) => {
          if (dispatchGeneration.current !== generation) return;
          if (cause instanceof RequestCancelledError) return;
          setError(cause instanceof Error ? cause.message : 'The simulation could not complete.');
          setComputing({ isComputing: false, fraction: null, stage: null });
        });
    }, DISPATCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      client.cancelPending();
    };
  }, [config]);

  const updateParameterNominal = useCallback((key: ParameterKey, nextNominal: number) => {
    setConfig((current) => {
      const def = PARAMETER_BY_KEY[key];
      const nextBounds = shiftParameterBounds(def, current.parameters[key], nextNominal);
      return {
        ...current,
        parameters: {
          ...current.parameters,
          [key]: nextBounds,
        },
      };
    });
  }, [setConfig]);

  const updateParameterBounds = useCallback((key: ParameterKey, bounds: ParameterBounds) => {
    setConfig((current) => ({
      ...current,
      parameters: {
        ...current.parameters,
        [key]: bounds,
      },
    }));
  }, [setConfig]);

  const updateRunControl = useCallback((key: RunControlKey, value: number) => {
    setConfig((current) => ({ ...current, [key]: value }));
  }, [setConfig]);

  const updateSamplingMethod = useCallback((samplingMethod: SamplingMethod) => {
    setConfig((current) => ({ ...current, samplingMethod }));
  }, [setConfig]);

  const updateThreshold = useCallback((patch: Partial<ThresholdMapConfig>) => {
    setConfig((current) => ({
      ...current,
      threshold: { ...current.threshold, ...patch },
    }));
  }, [setConfig]);

  const applyPreset = useCallback((preset: ScenarioPreset) => {
    setConfig((current) => preset.apply(current));
  }, [setConfig]);

  const reset = useCallback(() => setConfig(DEFAULT_CONFIG), [setConfig]);

  const newSeed = useCallback(() => {
    setConfig((current) => ({
      ...current,
      seed: Math.floor(Math.random() * 999_999_998) + 1,
    }));
  }, [setConfig]);

  const activePreset = useMemo(() => {
    for (const preset of SCENARIO_PRESETS) {
      const target = sanitizeConfig(preset.apply(DEFAULT_CONFIG));
      if (
        PARAMETER_KEYS.every((key) =>
          parameterBoundsMatch(config.parameters[key], target.parameters[key]),
        )
      ) {
        return preset;
      }
    }
    return null;
  }, [config]);

  const isStale = useMemo(
    () => isResultStale(result?.summary.config ?? null, config),
    [result, config],
  );

  return {
    config,
    setConfig,
    result,
    isStale,
    error,
    computing,
    sensitivityViewMode,
    setSensitivityViewMode,
    activePreset,
    updateParameterNominal,
    updateParameterBounds,
    updateRunControl,
    updateSamplingMethod,
    updateThreshold,
    applyPreset,
    reset,
    newSeed,
  };
}
