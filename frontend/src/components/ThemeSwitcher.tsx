import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Palette } from 'lucide-react';
import { useAppStore } from '../lib/store';
import {
  THEME_PRESETS,
  applyThemeToDocument,
  getThemePreset,
  syncPresetSelection,
  type ThemePresetId,
} from '../lib/themes';

interface ThemeSwitcherProps {
  variant?: 'compact' | 'grid';
  onSelect?: (presetId: ThemePresetId) => void;
}

export function ThemeSwitcher({ variant = 'compact', onSelect }: ThemeSwitcherProps) {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const currentPreset = getThemePreset(settings.themePreset);

  const restorePersistedTheme = () => {
    applyThemeToDocument(settings.theme, settings.themePreset);
  };

  const selectPreset = (presetId: ThemePresetId) => {
    const next = syncPresetSelection(presetId);
    updateSettings(next);
    applyThemeToDocument(next.theme, next.themePreset);
    setOpen(false);
    onSelect?.(presetId);
  };

  const previewPreset = (presetId: ThemePresetId) => {
    const preview = syncPresetSelection(presetId);
    applyThemeToDocument(preview.theme, preview.themePreset);
  };

  useEffect(() => {
    if (!open) return;
    const idx = THEME_PRESETS.findIndex((p) => p.id === settings.themePreset);
    setActiveIndex(idx >= 0 ? idx : 0);

    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        restorePersistedTheme();
        setOpen(false);
      }
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        restorePersistedTheme();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, settings.theme, settings.themePreset]);

  const handleListboxKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = (activeIndex + 1) % THEME_PRESETS.length;
      setActiveIndex(nextIdx);
      previewPreset(THEME_PRESETS[nextIdx].id);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIdx = (activeIndex - 1 + THEME_PRESETS.length) % THEME_PRESETS.length;
      setActiveIndex(prevIdx);
      previewPreset(THEME_PRESETS[prevIdx].id);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      selectPreset(THEME_PRESETS[activeIndex].id);
    }
  };

  if (variant === 'grid') {
    return (
      <div
        role="radiogroup"
        aria-label="Theme presets"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5"
        onMouseLeave={restorePersistedTheme}
      >
        {THEME_PRESETS.map((preset) => {
          const isSelected = settings.themePreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => selectPreset(preset.id)}
              onMouseEnter={() => previewPreset(preset.id)}
              className="group text-left rounded-xl p-3 transition-all cursor-pointer flex flex-col gap-2"
              style={{
                background: isSelected ? 'var(--color-accent-subtle)' : 'var(--color-bg)',
                border: `1px solid ${isSelected ? 'var(--color-accent)' : 'var(--color-border)'}`,
                boxShadow: isSelected ? 'var(--shadow-sm)' : 'none',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {preset.swatches.map((color, i) => (
                    <span
                      key={i}
                      className="w-3.5 h-3.5 rounded-full shrink-0"
                      style={{
                        background: color,
                        border: '1px solid rgba(128,128,128,0.35)',
                      }}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded font-medium"
                    style={{
                      background: 'var(--color-bg-secondary)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    {preset.polarity}
                  </span>
                  {isSelected && (
                    <Check size={14} style={{ color: 'var(--color-accent)' }} />
                  )}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold" style={{ color: 'var(--color-text)' }}>
                  {preset.name}
                </div>
                <div
                  className="text-[11px] leading-snug mt-0.5"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {preset.tagline}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label="Switch theme"
        onClick={() => {
          if (open) {
            restorePersistedTheme();
          }
          setOpen((prev) => !prev);
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors"
        style={{
          background: 'var(--color-bg-secondary)',
          color: 'var(--color-text)',
          border: '1px solid var(--color-border)',
        }}
      >
        <Palette size={14} style={{ color: 'var(--color-accent)' }} />
        <span className="hidden sm:inline">{currentPreset.name}</span>
        <ChevronDown size={12} style={{ color: 'var(--color-text-secondary)' }} />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          tabIndex={0}
          aria-label="Choose theme preset"
          onKeyDown={handleListboxKeyDown}
          onMouseLeave={restorePersistedTheme}
          className="dp-glass absolute right-0 mt-2 w-72 max-h-[72vh] overflow-y-auto rounded-2xl p-2 z-50 space-y-1 outline-none"
        >
          <div
            className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            Appearance Theme
          </div>
          {THEME_PRESETS.map((preset, idx) => {
            const isSelected = settings.themePreset === preset.id;
            const isHighlighted = idx === activeIndex;
            return (
              <button
                key={preset.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => selectPreset(preset.id)}
                onMouseEnter={() => {
                  setActiveIndex(idx);
                  previewPreset(preset.id);
                }}
                className="w-full text-left px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 cursor-pointer transition-colors"
                style={{
                  background: isSelected
                    ? 'var(--color-accent-subtle)'
                    : isHighlighted
                      ? 'var(--color-bg-secondary)'
                      : 'transparent',
                  border: `1px solid ${isSelected ? 'var(--color-accent)' : 'transparent'}`,
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex items-center -space-x-1 shrink-0">
                    {preset.swatches.map((color, i) => (
                      <span
                        key={i}
                        className="w-3.5 h-3.5 rounded-full"
                        style={{
                          background: color,
                          border: '1px solid rgba(128,128,128,0.4)',
                        }}
                      />
                    ))}
                  </div>
                  <div className="min-w-0">
                    <div
                      className="text-xs font-semibold truncate"
                      style={{ color: 'var(--color-text)' }}
                    >
                      {preset.name}
                    </div>
                    <div
                      className="text-[10px] truncate"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {preset.tagline}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <span
                    className="text-[9px] uppercase px-1.5 py-0.5 rounded font-medium"
                    style={{
                      background: 'var(--color-bg-secondary)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    {preset.polarity}
                  </span>
                  {isSelected && <Check size={13} style={{ color: 'var(--color-accent)' }} />}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
