import type { ThemeMode } from './store';

export type ThemePresetId =
  | 'system'
  | 'ultron-obsidian'
  | 'crimson-iron'
  | 'midnight-gold'
  | 'nebula-violet'
  | 'emerald-zen'
  | 'arctic-cobalt'
  | 'solar-ember'
  | 'cyber-rose'
  | 'matrix-lime'
  | 'graphite-mono'
  | 'studio-light'
  | 'warm-sand'
  | 'weekbook-aurora'
  | 'weekbook-sunrise';

export type ThemePolarity = 'dark' | 'light';

export interface ThemePreset {
  id: ThemePresetId;
  name: string;
  tagline: string;
  polarity: ThemePolarity | 'auto';
  swatches: [string, string, string];
  themeColor: string;
}

export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    id: 'system',
    name: 'System Default',
    tagline: 'Follows your OS light/dark preference',
    polarity: 'auto',
    swatches: ['#0a0a0b', '#121214', '#22d3ee'],
    themeColor: '#0a0a0b',
  },
  {
    id: 'ultron-obsidian',
    name: 'Ultron Obsidian',
    tagline: 'Sleek HUD dark with electric cyan glow',
    polarity: 'dark',
    swatches: ['#0a0a0b', '#121214', '#22d3ee'],
    themeColor: '#0a0a0b',
  },
  {
    id: 'crimson-iron',
    name: 'Crimson Reactor',
    tagline: 'Dark onyx with Ultron-red reactor energy',
    polarity: 'dark',
    swatches: ['#0c090b', '#161013', '#f43f5e'],
    themeColor: '#0c090b',
  },
  {
    id: 'midnight-gold',
    name: 'Executive Gold',
    tagline: 'Deep navy-charcoal with champagne gold accents',
    polarity: 'dark',
    swatches: ['#0b0f19', '#111827', '#f59e0b'],
    themeColor: '#0b0f19',
  },
  {
    id: 'nebula-violet',
    name: 'Nebula Violet',
    tagline: 'Cosmos indigo with neon violet highlights',
    polarity: 'dark',
    swatches: ['#0c0a18', '#161229', '#a78bfa'],
    themeColor: '#0c0a18',
  },
  {
    id: 'emerald-zen',
    name: 'Emerald Focus',
    tagline: 'Calm pine-slate for low-eyestrain deep work',
    polarity: 'dark',
    swatches: ['#09110e', '#0f1d18', '#10b981'],
    themeColor: '#09110e',
  },
  {
    id: 'arctic-cobalt',
    name: 'Arctic Cobalt',
    tagline: 'Deep sapphire midnight with royal blue precision',
    polarity: 'dark',
    swatches: ['#080d1a', '#0f172a', '#3b82f6'],
    themeColor: '#080d1a',
  },
  {
    id: 'solar-ember',
    name: 'Solar Ember',
    tagline: 'Volcanic obsidian with glowing sunset orange',
    polarity: 'dark',
    swatches: ['#100c09', '#1c1410', '#f97316'],
    themeColor: '#100c09',
  },
  {
    id: 'cyber-rose',
    name: 'Cyber Sakura',
    tagline: 'Midnight plum with electric neon magenta',
    polarity: 'dark',
    swatches: ['#0e0a12', '#191220', '#ec4899'],
    themeColor: '#0e0a12',
  },
  {
    id: 'matrix-lime',
    name: 'Cyber Lime',
    tagline: 'Carbon terminal dark with razor acid-lime',
    polarity: 'dark',
    swatches: ['#080e0a', '#101b13', '#84cc16'],
    themeColor: '#080e0a',
  },
  {
    id: 'graphite-mono',
    name: 'Stealth Mono',
    tagline: 'Matte titanium black with pure platinum silver',
    polarity: 'dark',
    swatches: ['#09090b', '#141417', '#e4e4e7'],
    themeColor: '#09090b',
  },
  {
    id: 'studio-light',
    name: 'Studio Light',
    tagline: 'Crisp porcelain & cobalt frosted-glass planner',
    polarity: 'light',
    swatches: ['#f8fafc', '#ffffff', '#0284c7'],
    themeColor: '#f8fafc',
  },
  {
    id: 'warm-sand',
    name: 'Warm Paper',
    tagline: 'Zero-glare ivory & terracotta editorial notebook',
    polarity: 'light',
    swatches: ['#faf7f2', '#fffdf9', '#d97706'],
    themeColor: '#faf7f2',
  },
  {
    id: 'weekbook-aurora',
    name: 'Weekbook Aurora',
    tagline: 'Deep alpine night sky, frosted glass & editorial serif',
    polarity: 'dark',
    swatches: ['#020b1c', '#081d36', '#22d3ee'],
    themeColor: '#020b1c',
  },
  {
    id: 'weekbook-sunrise',
    name: 'Weekbook Sunrise',
    tagline: 'Misty alpine dawn, airy glass & ocean teal',
    polarity: 'light',
    swatches: ['#e8f3fb', '#ffffff', '#0891b2'],
    themeColor: '#e8f3fb',
  },
] as const;

export function isWeekbookTheme(presetId: ThemePresetId | string | undefined): boolean {
  return presetId === 'weekbook-aurora' || presetId === 'weekbook-sunrise';
}

export const VALID_THEME_PRESETS: ReadonlySet<string> = new Set(
  THEME_PRESETS.map((p) => p.id),
);

export function sanitizeThemePreset(value: unknown): ThemePresetId {
  if (typeof value === 'string' && VALID_THEME_PRESETS.has(value)) {
    return value as ThemePresetId;
  }
  return 'system';
}

export function getThemePreset(id: ThemePresetId): ThemePreset {
  return THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS[0];
}

export interface EffectiveTheme {
  presetId: ThemePresetId;
  polarity: ThemePolarity;
  themeColor: string;
}

export function resolveEffectiveTheme(
  themeMode: ThemeMode,
  presetId: ThemePresetId,
  prefersDark: boolean,
): EffectiveTheme {
  const safePreset = sanitizeThemePreset(presetId);
  if (safePreset !== 'system') {
    const preset = getThemePreset(safePreset);
    const polarity: ThemePolarity = preset.polarity === 'light' ? 'light' : 'dark';
    return {
      presetId: safePreset,
      polarity,
      themeColor: preset.themeColor,
    };
  }
  const polarity: ThemePolarity =
    themeMode === 'dark'
      ? 'dark'
      : themeMode === 'light'
        ? 'light'
        : prefersDark
          ? 'dark'
          : 'light';
  return {
    presetId: 'system',
    polarity,
    themeColor: polarity === 'dark' ? '#0a0a0b' : '#f8fafc',
  };
}

/**
 * Resolve bi-directional sync between the legacy Light/Dark/System toggle and
 * named theme presets so neither control ever creates a dead click.
 */
export function syncThemeModeChange(
  nextMode: ThemeMode,
  currentPreset: ThemePresetId,
): { theme: ThemeMode; themePreset: ThemePresetId } {
  if (nextMode === 'system') {
    return { theme: 'system', themePreset: 'system' };
  }
  const active = getThemePreset(sanitizeThemePreset(currentPreset));
  if (active.id !== 'system' && active.polarity === nextMode) {
    return { theme: nextMode, themePreset: active.id };
  }
  return {
    theme: nextMode,
    themePreset: nextMode === 'dark' ? 'ultron-obsidian' : 'studio-light',
  };
}

export function syncPresetSelection(
  presetId: ThemePresetId,
): { theme: ThemeMode; themePreset: ThemePresetId } {
  const safe = sanitizeThemePreset(presetId);
  if (safe === 'system') {
    return { theme: 'system', themePreset: 'system' };
  }
  const preset = getThemePreset(safe);
  return {
    theme: preset.polarity === 'light' ? 'light' : 'dark',
    themePreset: safe,
  };
}

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyThemeToDocument(
  themeMode: ThemeMode,
  presetId: ThemePresetId,
): EffectiveTheme {
  const effective = resolveEffectiveTheme(themeMode, presetId, getSystemPrefersDark());
  if (typeof document === 'undefined') {
    return effective;
  }

  const root = document.documentElement;
  root.classList.remove('dark', 'light');
  root.classList.add(effective.polarity);

  if (effective.presetId === 'system') {
    delete root.dataset.themePreset;
  } else {
    root.dataset.themePreset = effective.presetId;
  }

  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', effective.themeColor);
  }
  return effective;
}

export function subscribeSystemTheme(
  themeMode: ThemeMode,
  presetId: ThemePresetId,
): () => void {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function' ||
    presetId !== 'system' ||
    themeMode !== 'system'
  ) {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    applyThemeToDocument(themeMode, presetId);
  };
  mq.addEventListener('change', onChange);
  return () => {
    mq.removeEventListener('change', onChange);
  };
}
