import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  GLOBAL_CONSUMPTION_PARAMETERS,
  PARAMETER_BY_KEY,
  PARAMETER_KEYS,
} from './parameters-catalog';
import { MODEL_VERSION, RUN_CONTROL_LIMITS, applicableMilestones } from './types';

describe('applicableMilestones', () => {
  it('only returns milestones within the horizon', () => {
    expect(applicableMilestones(10)).toEqual([10]);
    expect(applicableMilestones(15)).toEqual([10]);
    expect(applicableMilestones(20)).toEqual([10, 20]);
    expect(applicableMilestones(29)).toEqual([10, 20]);
    expect(applicableMilestones(30)).toEqual([10, 20, 30]);
    expect(applicableMilestones(49)).toEqual([10, 20, 30]);
    expect(applicableMilestones(50)).toEqual([10, 20, 30, 50]);
    expect(applicableMilestones(80)).toEqual([10, 20, 30, 50]);
  });

  it('never duplicates milestones under horizon clamping', () => {
    const milestones = applicableMilestones(10);
    expect(new Set(milestones).size).toBe(milestones.length);
  });
});

describe('v0.3.0-freeze parameter catalog and DEFAULT_CONFIG', () => {
  it('matches frozen v0.3.0-freeze global/consumption dimensions (20 parameters)', () => {
    expect(MODEL_VERSION).toBe('0.3.0-freeze');
    expect(GLOBAL_CONSUMPTION_PARAMETERS).toHaveLength(20);
    expect(PARAMETER_KEYS).toHaveLength(20);
    expect(DEFAULT_CONFIG.simulations).toBe(25000);
    expect(DEFAULT_CONFIG.nReplicates).toBe(25);
    expect(DEFAULT_CONFIG.horizon).toBe(50);
    expect(DEFAULT_CONFIG.startYear).toBe(2027);
    expect(DEFAULT_CONFIG.seed).toBe(42);
    expect(DEFAULT_CONFIG.samplingMethod).toBe('replicate_lhs');
  });

  it('keeps every catalog parameter within legal domainMin..domainMax bounds', () => {
    for (const def of GLOBAL_CONSUMPTION_PARAMETERS) {
      expect(def.low).toBeLessThanOrEqual(def.mode);
      expect(def.mode).toBeLessThanOrEqual(def.high);
      expect(def.low).toBeGreaterThanOrEqual(def.domainMin);
      expect(def.high).toBeLessThanOrEqual(def.domainMax);
      expect(PARAMETER_BY_KEY[def.name]).toBe(def);
    }
  });

  it('keeps default run controls inside RUN_CONTROL_LIMITS', () => {
    for (const key of ['horizon', 'simulations', 'nReplicates', 'seed'] as const) {
      const { min, max, step } = RUN_CONTROL_LIMITS[key];
      expect(step).toBeGreaterThan(0);
      expect(DEFAULT_CONFIG[key]).toBeGreaterThanOrEqual(min);
      expect(DEFAULT_CONFIG[key]).toBeLessThanOrEqual(max);
    }
  });
});
