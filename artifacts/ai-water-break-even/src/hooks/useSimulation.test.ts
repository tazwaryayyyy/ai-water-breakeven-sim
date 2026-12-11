import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCENARIO_DEFINITIONS } from '@/domain/model/simulation-engine';
import { DEFAULT_CONFIG, type SimulationResult } from '@/domain/model/types';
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

describe('stale simulation detection', () => {
  it('treats identical configs and metrics as fresh', () => {
    expect(
      isResultStale(
        { config: { ...DEFAULT_CONFIG }, metric: 'finalBalance' },
        { ...DEFAULT_CONFIG },
        'finalBalance',
      ),
    ).toBe(false);
    expect(configsMatch(DEFAULT_CONFIG, { ...DEFAULT_CONFIG })).toBe(true);
  });

  it('detects stale results when any parameter, run control, or sensitivity metric changes', () => {
    const completed = { config: { ...DEFAULT_CONFIG }, metric: 'finalBalance' as const };
    expect(
      isResultStale(completed, { ...DEFAULT_CONFIG, startingWaterUse: 200 }, 'finalBalance'),
    ).toBe(true);
    expect(isResultStale(completed, { ...DEFAULT_CONFIG, horizon: 30 }, 'finalBalance')).toBe(true);
    expect(isResultStale(completed, { ...DEFAULT_CONFIG, seed: 42 }, 'finalBalance')).toBe(true);
    expect(isResultStale(completed, { ...DEFAULT_CONFIG }, 'meanCappedYear')).toBe(true);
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
    // Inject mock worker without requiring Web Worker globals in Node.
    (client as unknown as { worker: typeof fakeWorker }).worker = fakeWorker;
    fakeWorker.onmessage = (event: MessageEvent) =>
      (client as unknown as { handleMessage: (msg: unknown) => void }).handleMessage(event.data);

    const p1 = client.execute({ ...DEFAULT_CONFIG, seed: 100 });
    const p2 = client.execute({ ...DEFAULT_CONFIG, seed: 200 });

    await expect(p1).rejects.toBeInstanceOf(RequestCancelledError);

    // Simulate out-of-order stale message arriving for requestId 1 after requestId 2 was issued.
    const makePayload = (seed: number) => ({
      config: { ...DEFAULT_CONFIG, seed, horizon: 2, simulations: 10 },
      summary: {
        years: new Int32Array([1, 2]),
        burdenQuantiles: new Float64Array(10),
        savingsQuantiles: new Float64Array(10),
        balanceQuantiles: new Float64Array(10),
        breakEvenYearCounts: new Int32Array([0, 0]),
        neverCount: 10,
        probabilities: { y10: 0, y20: 0, y30: 0, y50: 0 },
        medianBreakEvenYear: null,
        finalMedianBalance: seed,
        finalMedianBurden: 0,
        finalMedianSavings: 0,
      },
      sensitivity: [],
      scenarioOutcomes: [],
      computeMs: 1,
    });

    listener!({ data: { type: 'result', requestId: 1, payload: makePayload(100) } } as MessageEvent);
    listener!({ data: { type: 'result', requestId: 2, payload: makePayload(200) } } as MessageEvent);

    const resolved: SimulationResult = await p2;
    expect(resolved.summary.config.seed).toBe(200);
    expect(resolved.summary.finalMedianBalance).toBe(200);
    expect(posted.some((m) => m.type === 'cancel' && m.requestId === 1)).toBe(true);
  });
});

describe('WCAG 2.2 AA theme and stale-banner contrast', () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, '../index.css'), 'utf8');
  const appSource = fs.readFileSync(path.resolve(import.meta.dirname, '../App.tsx'), 'utf8');
  const readVar = (name: string): string => {
    const match = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`));
    if (!match) throw new Error(`Missing --color-${name}`);
    return match[1];
  };

  it('meets >= 4.5:1 contrast for every text foreground/background combination', () => {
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

    // Error alert surface (bg-rust/[0.06] on paper) and active preset surface (bg-teal/[0.07] on surface)
    expect(contrastRatio(rust, blendHex(rust, paper, 0.06))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(teal, blendHex(teal, surface, 0.07))).toBeGreaterThanOrEqual(4.5);

    // Scenario chart line strokes on surface must meet >= 3:1
    for (const scenario of SCENARIO_DEFINITIONS) {
      expect(contrastRatio(scenario.color, surface)).toBeGreaterThanOrEqual(3);
    }
  });

  it('verifies the actual stale-result banner foreground on its blended paper background meets >= 4.5:1', () => {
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

    // Parse actual background class (bg-teal/[0.07]) and all text-* classes inside the banner.
    const bgMatch = bannerSection!.match(/bg-teal\/\[(\d+(?:\.\d+)?)\]/);
    expect(bgMatch).not.toBeNull();
    const alpha = Number(bgMatch![1]);
    const blendedBannerBg = blendHex(teal, paper, alpha);

    // Confirm teal text on this blended paper background would indeed fail (< 4.5:1).
    expect(contrastRatio(teal, blendedBannerBg)).toBeLessThan(4.5);

    const textClasses = [...bannerSection!.matchAll(/\btext-(ink-soft|ink|muted|teal|rust)\b/g)].map(
      (m) => m[1],
    );
    expect(textClasses.length).toBeGreaterThan(0);

    for (const token of textClasses) {
      const fgHex = tokenColors[token];
      expect(fgHex).toBeDefined();
      expect(
        contrastRatio(fgHex, blendedBannerBg),
        `Banner text-${token} (${fgHex}) on blended ${blendedBannerBg}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('includes prefers-reduced-motion media query', () => {
    expect(css).toContain('prefers-reduced-motion: reduce');
  });
});
