/**
 * React 19 hook that owns the simulation lifecycle: config state, a
 * debounced dispatch to the worker (so slider drags coalesce into one run
 * each), staged progress, and explicit stale-result tracking.
 *
 * Config state is always kept sanitized (within PARAMETER_LIMITS), so the
 * values displayed in the controls are exactly the values dispatched to the
 * worker, which sanitizes again as a total-function guard.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sanitizeConfig, SCENARIO_PRESETS, type ScenarioPreset } from '@/domain/model/simulation-engine';
import {
  DEFAULT_CONFIG,
  PARAMETER_KEYS,
  type ParameterKey,
  type RunControlKey,
  type ScenarioConfig,
  type SensitivityMetric,
  type SimulationResult,
} from '@/domain/model/types';
import {
  getSimulationClient,
  RequestCancelledError,
  type SimulationProgress,
} from '@/domain/worker/worker-client';

/** Coalesce slider activity: one worker dispatch per pause in dragging. */
const DISPATCH_DEBOUNCE_MS = 130;

const STAGE_OFFSETS: Record<SimulationProgress['stage'], number> = {
  baseline: 0,
  sensitivity: 0.6,
  scenarios: 0.85,
};
const STAGE_WEIGHTS: Record<SimulationProgress['stage'], number> = {
  baseline: 0.6,
  sensitivity: 0.25,
  scenarios: 0.15,
};

export interface ComputingState {
  isComputing: boolean;
  /** Overall fraction in [0, 1] across all stages; null when idle. */
  fraction: number | null;
  stage: SimulationProgress['stage'] | null;
}

interface CompletedRun {
  result: SimulationResult;
  metric: SensitivityMetric;
}

/** Exact structural comparison of two sanitized ScenarioConfig objects. */
export function configsMatch(a: ScenarioConfig, b: ScenarioConfig): boolean {
  for (const key of PARAMETER_KEYS) {
    if (Math.abs(a[key] - b[key]) >= 1e-12) return false;
  }
  return a.horizon === b.horizon && a.simulations === b.simulations && a.seed === b.seed;
}

/** Determine whether a completed result matches the active UI configuration. */
export function isResultStale(
  completed: { config: ScenarioConfig; metric: SensitivityMetric } | null,
  currentConfig: ScenarioConfig,
  currentMetric: SensitivityMetric,
): boolean {
  if (!completed) return false;
  return !configsMatch(completed.config, currentConfig) || completed.metric !== currentMetric;
}

export function useSimulation() {
  const [config, setConfigState] = useState<ScenarioConfig>(DEFAULT_CONFIG);
  const [sensitivityMetric, setSensitivityMetric] = useState<SensitivityMetric>('finalBalance');
  const [completed, setCompleted] = useState<CompletedRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [computing, setComputing] = useState<ComputingState>({
    isComputing: true,
    fraction: null,
    stage: null,
  });
  /** Generation counter so a slow run can never clobber a newer result. */
  const dispatchGeneration = useRef(0);

  /** Sanitizing setter: scenario and preset values enter state already legal. */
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
          includeSensitivity: true,
          includeScenarios: true,
          sensitivityMetric,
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
          setCompleted({ result: next, metric: sensitivityMetric });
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
  }, [config, sensitivityMetric]);

  /** Keep the selected sensitivity metric simulable under the current horizon. */
  useEffect(() => {
    if (config.horizon < 30 && sensitivityMetric === 'probability30') {
      setSensitivityMetric('finalBalance');
    } else if (config.horizon < 50 && sensitivityMetric === 'probability50') {
      setSensitivityMetric('finalBalance');
    }
  }, [config.horizon, sensitivityMetric]);

  const updateParameter = useCallback(
    (key: ParameterKey | RunControlKey, value: number) => {
      setConfig((current) => ({ ...current, [key]: value }));
    },
    [],
  );

  const applyPreset = useCallback((preset: ScenarioPreset) => {
    setConfig((current) => ({ ...current, ...preset.values }));
  }, []);

  const reset = useCallback(() => setConfig(DEFAULT_CONFIG), []);

  const newSeed = useCallback(() => {
    setConfig((current) => ({
      ...current,
      seed: Math.floor(Math.random() * 999_999_998) + 1,
    }));
  }, []);

  const activePreset = useMemo(() => {
    for (const preset of SCENARIO_PRESETS) {
      const entries = Object.entries(preset.values) as Array<[ParameterKey, number]>;
      if (entries.every(([key, value]) => currentMatches(config, key, value))) return preset;
    }
    return null;
  }, [config]);

  const result = completed?.result ?? null;
  const resultMetric = completed?.metric ?? null;
  const isStale = useMemo(
    () =>
      isResultStale(
        completed ? { config: completed.result.summary.config, metric: completed.metric } : null,
        config,
        sensitivityMetric,
      ),
    [completed, config, sensitivityMetric],
  );

  return {
    config,
    setConfig,
    result,
    resultMetric,
    isStale,
    error,
    computing,
    sensitivityMetric,
    activePreset,
    setSensitivityMetric,
    updateParameter,
    applyPreset,
    reset,
    newSeed,
  };
}

function currentMatches(config: ScenarioConfig, key: ParameterKey, value: number): boolean {
  return Math.abs(config[key] - value) < 1e-9;
}
