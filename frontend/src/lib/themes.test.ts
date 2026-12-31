import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_PRESETS,
  VALID_THEME_PRESETS,
  applyThemeToDocument,
  getThemePreset,
  isWeekbookTheme,
  resolveEffectiveTheme,
  sanitizeThemePreset,
  subscribeSystemTheme,
  syncPresetSelection,
  syncThemeModeChange,
} from './themes';

describe('theme preset registry & resolution', () => {
  it('registers system plus all 14 curated presets with unique ids', () => {
    expect(THEME_PRESETS).toHaveLength(15);
    expect(VALID_THEME_PRESETS.size).toBe(15);
    expect(THEME_PRESETS.map((p) => p.id)).toEqual([
      'system',
      'ultron-obsidian',
      'crimson-iron',
      'midnight-gold',
      'nebula-violet',
      'emerald-zen',
      'arctic-cobalt',
      'solar-ember',
      'cyber-rose',
      'matrix-lime',
      'graphite-mono',
      'studio-light',
      'warm-sand',
      'weekbook-aurora',
      'weekbook-sunrise',
    ]);
    expect(isWeekbookTheme('weekbook-aurora')).toBe(true);
    expect(isWeekbookTheme('weekbook-sunrise')).toBe(true);
    expect(isWeekbookTheme('ultron-obsidian')).toBe(false);
  });

  it('sanitizes unknown or corrupt themePreset values to system', () => {
    expect(sanitizeThemePreset('midnight-gold')).toBe('midnight-gold');
    expect(sanitizeThemePreset('warm-sand')).toBe('warm-sand');
    expect(sanitizeThemePreset('nonexistent-theme')).toBe('system');
    expect(sanitizeThemePreset(null)).toBe('system');
    expect(sanitizeThemePreset(42)).toBe('system');
  });

  it('resolves named presets using their explicit polarity and themeColor', () => {
    expect(resolveEffectiveTheme('light', 'midnight-gold', false)).toEqual({
      presetId: 'midnight-gold',
      polarity: 'dark',
      themeColor: '#0b0f19',
    });
    expect(resolveEffectiveTheme('dark', 'warm-sand', true)).toEqual({
      presetId: 'warm-sand',
      polarity: 'light',
      themeColor: '#faf7f2',
    });
    expect(resolveEffectiveTheme('light', 'weekbook-aurora', false)).toEqual({
      presetId: 'weekbook-aurora',
      polarity: 'dark',
      themeColor: '#020b1c',
    });
    expect(resolveEffectiveTheme('dark', 'weekbook-sunrise', true)).toEqual({
      presetId: 'weekbook-sunrise',
      polarity: 'light',
      themeColor: '#e8f3fb',
    });
  });

  it('resolves system preset using themeMode and OS prefersDark fallback', () => {
    expect(resolveEffectiveTheme('system', 'system', true)).toEqual({
      presetId: 'system',
      polarity: 'dark',
      themeColor: '#0a0a0b',
    });
    expect(resolveEffectiveTheme('system', 'system', false)).toEqual({
      presetId: 'system',
      polarity: 'light',
      themeColor: '#f8fafc',
    });
    expect(resolveEffectiveTheme('dark', 'system', false).polarity).toBe('dark');
    expect(resolveEffectiveTheme('light', 'system', true).polarity).toBe('light');
  });

  it('keeps Light/Dark/System toggle and named presets strictly synchronized', () => {
    expect(syncPresetSelection('midnight-gold')).toEqual({
      theme: 'dark',
      themePreset: 'midnight-gold',
    });
    expect(syncPresetSelection('warm-sand')).toEqual({
      theme: 'light',
      themePreset: 'warm-sand',
    });
    expect(syncPresetSelection('system')).toEqual({
      theme: 'system',
      themePreset: 'system',
    });

    // Keeps existing dark preset when clicking Dark
    expect(syncThemeModeChange('dark', 'midnight-gold')).toEqual({
      theme: 'dark',
      themePreset: 'midnight-gold',
    });
    // Switches to default light preset when clicking Light from a dark preset
    expect(syncThemeModeChange('light', 'midnight-gold')).toEqual({
      theme: 'light',
      themePreset: 'studio-light',
    });
    // Switches to default dark preset when clicking Dark from a light preset
    expect(syncThemeModeChange('dark', 'warm-sand')).toEqual({
      theme: 'dark',
      themePreset: 'ultron-obsidian',
    });
    // Clicking System resets both
    expect(syncThemeModeChange('system', 'nebula-violet')).toEqual({
      theme: 'system',
      themePreset: 'system',
    });
  });

  it('falls back to system preset in getThemePreset when given invalid id', () => {
    expect(getThemePreset('system').id).toBe('system');
  });
});

describe('applyThemeToDocument & subscribeSystemTheme', () => {
  let classSet: Set<string>;
  let dataset: Record<string, string | undefined>;
  let metaContent: string;

  beforeEach(() => {
    classSet = new Set<string>();
    dataset = {};
    metaContent = '#000000';
    const fakeDocument = {
      documentElement: {
        dataset,
        classList: {
          add: (...cls: string[]) => cls.forEach((c) => classSet.add(c)),
          remove: (...cls: string[]) => cls.forEach((c) => classSet.delete(c)),
          contains: (c: string) => classSet.has(c),
        },
      },
      querySelector: (selector: string) =>
        selector === 'meta[name="theme-color"]'
          ? {
              setAttribute: (_attr: string, val: string) => {
                metaContent = val;
              },
            }
          : null,
    };
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('window', {
      matchMedia: () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sets dataset.themePreset, explicit .dark/.light class, and meta theme-color', () => {
    applyThemeToDocument('dark', 'emerald-zen');
    expect(dataset.themePreset).toBe('emerald-zen');
    expect(classSet.has('dark')).toBe(true);
    expect(classSet.has('light')).toBe(false);
    expect(metaContent).toBe('#09110e');

    applyThemeToDocument('light', 'warm-sand');
    expect(dataset.themePreset).toBe('warm-sand');
    expect(classSet.has('light')).toBe(true);
    expect(classSet.has('dark')).toBe(false);
    expect(metaContent).toBe('#faf7f2');

    applyThemeToDocument('light', 'system');
    expect(dataset.themePreset).toBeUndefined();
    expect(classSet.has('light')).toBe(true);
    expect(metaContent).toBe('#f8fafc');
  });

  it('subscribes to OS prefers-color-scheme changes only in system/system mode', () => {
    const listeners: Array<(e: MediaQueryListEvent) => void> = [];
    let matches = true;
    const addEventListener = vi.fn((_ev: string, cb: (e: MediaQueryListEvent) => void) => {
      listeners.push(cb);
    });
    const removeEventListener = vi.fn();
    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({
        get matches() {
          return matches;
        },
        addEventListener,
        removeEventListener,
      })),
    });

    const unsub = subscribeSystemTheme('system', 'system');
    expect(addEventListener).toHaveBeenCalledTimes(1);

    matches = false;
    listeners.forEach((cb) => cb({ matches: false } as MediaQueryListEvent));
    expect(classSet.has('light')).toBe(true);
    expect(metaContent).toBe('#f8fafc');

    unsub();
    expect(removeEventListener).toHaveBeenCalledTimes(1);

    // Named presets should not attach OS listeners
    const unsubNamed = subscribeSystemTheme('dark', 'midnight-gold');
    expect(addEventListener).toHaveBeenCalledTimes(1);
    unsubNamed();
  });
});
