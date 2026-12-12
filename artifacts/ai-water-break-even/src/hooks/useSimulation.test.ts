import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@/domain/model/parameters-catalog';
import type { ResultPayload, SimulationResult } from '@/domain/model/types';
import { RequestCancelledError, SimulationWorkerClient } from '@/domain/worker/worker-client';
import { configsMatch, isResultStale } from './useSimulation';

function relativeLuminance(hex: string): number {
  const [r, g, b] = hex
    .slice(1)
    .match(/.{2}/g)!
    .map((part) => {
      const c = parseInt(part, 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendHex(fg: string, bg: string, alpha: number): string {
  const f = fg.slice(1).match(/.{2}/g)!.map((x) => parseInt(x, 16));
  const b = bg.slice(1).match(/.{2}/g)!.map((x) => parseInt(x, 16));
  return (
    '#' +
    [0, 1, 2]
      .map((i) => Math.round(f[i] * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0'))
      .join('')
  );
}

function makePayload(seed: number): ResultPayload {
  return {
    config: { ...DEFAULT_CONFIG, seed, horizon: 2, simulations: 10, nReplicates: 2 },
    samplingMethod: 'replicate_lhs',
    ciMethod: 'replicate_lhs_t',
    nReplicates: 2,
    summary: {
      years: new Int32Array([1, 2]),
      costQuantiles: new Float64Array(10),
      benefitQuantiles: new Float64Array(10),
      balanceQuantiles: new Float64Array(10),
      breakEvenYearCounts: new Int32Array([0, 0]),
      neverCount: 10,
      milestones: [],
      neverProbability: 1,
      neverCiLow: 1,
      neverCiHigh: 1,
      neverSe: null,
      medianBreakEvenYear: null,
      beYearP5: null,
      beYearP95: null,
      finalMedianBalance: seed,
      finalMedianCost: 0,
      finalMedianBenefit: 0,
      shareDesalBenefit: 0,
      shareSolarFoodBenefit: 0,
    },
    conditional: [],
    knockouts: [],
    prcc: [],
    tornado: [],
    thresholdMap: null,
    computeMs: 1,
  };
}

describe('stale simulation detection', () => {
  it('treats identical configs as fresh and detects parameter or threshold changes', () => {
    expect(isResultStale({ ...DEFAULT_CONFIG }, { ...DEFAULT_CONFIG })).toBe(false);
    expect(configsMatch(DEFAULT_CONFIG, { ...DEFAULT_CONFIG })).toBe(true);

    expect(
      isResultStale(DEFAULT_CONFIG, {
        ...DEFAULT_CONFIG,
        parameters: {
          ...DEFAULT_CONFIG.parameters,
          g_global: { low: 0.15, mode: 0.25, high: 0.35 },
        },
      }),
    ).toBe(true);
    expect(isResultStale(DEFAULT_CONFIG, { ...DEFAULT_CONFIG, horizon: 30 })).toBe(true);
    expect(isResultStale(DEFAULT_CONFIG, { ...DEFAULT_CONFIG, seed: 43 })).toBe(true);
    expect(
      isResultStale(DEFAULT_CONFIG, {
        ...DEFAULT_CONFIG,
        threshold: { ...DEFAULT_CONFIG.threshold, grid: 11 },
      }),
    ).toBe(true);
  });

  it('prevents an older superseded run from resolving over a newer run', async () => {
    const posted: Array<{ type: string; requestId: number }> = [];
    let listener: ((event: MessageEvent) => void) | null = null;
    const fakeWorker = {
      postMessage(msg: { type: string; requestId: number }) {
        posted.push(msg);
      },
      terminate() {},
      set onmessage(fn: ((event: MessageEvent) => void) | null) {
        listener = fn;
      },
      set onerror(_fn: unknown) {},
    };

    const client = new SimulationWorkerClient();
    (client as unknown as { worker: typeof fakeWorker }).worker = fakeWorker;
    fakeWorker.onmessage = (event: MessageEvent) =>
      (client as unknown as { handleMessage: (msg: unknown) => void }).handleMessage(event.data);

    const p1 = client.execute({ ...DEFAULT_CONFIG, seed: 100 });
    const p2 = client.execute({ ...DEFAULT_CONFIG, seed: 200 });

    await expect(p1).rejects.toBeInstanceOf(RequestCancelledError);

    listener!({ data: { type: 'result', requestId: 1, payload: makePayload(100) } } as MessageEvent);
    listener!({ data: { type: 'result', requestId: 2, payload: makePayload(200) } } as MessageEvent);

    const resolved: SimulationResult = await p2;
    expect(resolved.summary.config.seed).toBe(200);
    expect(resolved.summary.finalMedianBalance).toBe(200);
    expect(posted.some((m) => m.type === 'cancel' && m.requestId === 1)).toBe(true);
  });

  it('terminates and clears a crashed worker on onerror so subsequent runs spawn a fresh Worker', async () => {
    const createdWorkers: Array<{
      terminated: boolean;
      posted: Array<{ type: string; requestId: number }>;
      onmessage: ((event: MessageEvent) => void) | null;
      onerror: ((event: ErrorEvent) => void) | null;
      postMessage: (msg: { type: string; requestId: number }) => void;
      terminate: () => void;
    }> = [];

    const OriginalWorker = globalThis.Worker;
    class MockWorker {
      public terminated = false;
      public posted: Array<{ type: string; requestId: number }> = [];
      public onmessage: ((event: MessageEvent) => void) | null = null;
      public onerror: ((event: ErrorEvent) => void) | null = null;
      constructor() {
        createdWorkers.push(this);
      }
      postMessage(msg: { type: string; requestId: number }) {
        this.posted.push(msg);
      }
      terminate() {
        this.terminated = true;
      }
    }
    globalThis.Worker = MockWorker as unknown as typeof Worker;

    try {
      const client = new SimulationWorkerClient();
      const p1 = client.execute({ ...DEFAULT_CONFIG, seed: 10 });
      expect(createdWorkers).toHaveLength(1);
      const firstWorker = createdWorkers[0];

      // Trigger worker crash
      firstWorker.onerror?.({ message: 'Out of memory' } as ErrorEvent);
      await expect(p1).rejects.toThrow('Out of memory');
      expect(firstWorker.terminated).toBe(true);
      expect((client as unknown as { worker: unknown }).worker).toBeNull();

      // Next request spawns a brand-new worker instance and succeeds
      const p2 = client.execute({ ...DEFAULT_CONFIG, seed: 20 });
      expect(createdWorkers).toHaveLength(2);
      const secondWorker = createdWorkers[1];
      secondWorker.onmessage?.({
        data: { type: 'result', requestId: 2, payload: makePayload(20) },
      } as MessageEvent);
      const res = await p2;
      expect(res.summary.config.seed).toBe(20);
    } finally {
      globalThis.Worker = OriginalWorker;
    }
  });
});

describe('theme contrast calibration and reduced-motion tokens', () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, '../index.css'), 'utf8');
  const appSource = fs.readFileSync(path.resolve(import.meta.dirname, '../App.tsx'), 'utf8');
  const readVar = (name: string): string => {
    const match = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`));
    if (!match) throw new Error(`Missing --color-${name}`);
    return match[1];
  };

  it('maintains >= 4.5:1 contrast across calibrated foreground/background token pairs', () => {
    const paper = readVar('paper');
    const surface = readVar('surface');
    const ink = readVar('ink');
    const inkSoft = readVar('ink-soft');
    const muted = readVar('muted');
    const teal = readVar('teal');
    const rust = readVar('rust');

    for (const fg of [ink, inkSoft, muted, teal, rust]) {
      expect(contrastRatio(fg, paper)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(fg, surface)).toBeGreaterThanOrEqual(4.5);
    }

    expect(contrastRatio(rust, blendHex(rust, paper, 0.06))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(teal, blendHex(teal, surface, 0.07))).toBeGreaterThanOrEqual(4.5);
  });

  it('verifies the stale-result banner text on blended teal/paper meets >= 4.5:1', () => {
    const paper = readVar('paper');
    const teal = readVar('teal');
    const tokenColors: Record<string, string> = {
      ink: readVar('ink'),
      'ink-soft': readVar('ink-soft'),
      muted: readVar('muted'),
      teal,
      rust: readVar('rust'),
    };

    const bannerSection = appSource.match(
      /data-testid="stale-result-banner"[\s\S]*?<\/div>/,
    )?.[0];
    expect(bannerSection).toBeDefined();

    const bgMatch = bannerSection!.match(/bg-teal\/\[(\d+(?:\.\d+)?)\]/);
    expect(bgMatch).not.toBeNull();
    const blendedBannerBg = blendHex(teal, paper, Number(bgMatch![1]));

    const textClasses = [...bannerSection!.matchAll(/\btext-(ink-soft|ink|muted|teal|rust)\b/g)].map(
      (m) => m[1],
    );
    expect(textClasses.length).toBeGreaterThan(0);

    for (const token of textClasses) {
      expect(contrastRatio(tokenColors[token], blendedBannerBg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('includes prefers-reduced-motion media query', () => {
    expect(css).toContain('prefers-reduced-motion: reduce');
  });
});
