import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCENARIO_DEFINITIONS } from '@/domain/model/simulation-engine';
import { DEFAULT_CONFIG } from '@/domain/model/types';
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
});

describe('WCAG 2.2 AA theme contrast', () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, '../index.css'), 'utf8');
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
    expect(contrastRatio(ink, blendHex(teal, paper, 0.07))).toBeGreaterThanOrEqual(4.5);

    // Scenario chart line strokes on surface must meet >= 3:1 (and >= 4.5:1 here)
    for (const scenario of SCENARIO_DEFINITIONS) {
      expect(contrastRatio(scenario.color, surface)).toBeGreaterThanOrEqual(3);
    }
  });

  it('includes prefers-reduced-motion media query', () => {
    expect(css).toContain('prefers-reduced-motion: reduce');
  });
});
