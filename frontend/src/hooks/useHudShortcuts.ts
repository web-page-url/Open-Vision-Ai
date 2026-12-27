import { useEffect } from 'react';

export interface HudShortcutHandlers {
  onTogglePalette: () => void;
  onEscape?: () => void;
}

/**
 * Reusable global keyboard shortcut hook for the Ultron HUD (Ctrl+K / Cmd+K & Escape).
 */
export function useHudShortcuts({ onTogglePalette, onEscape }: HudShortcutHandlers): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onTogglePalette();
      } else if (e.key === 'Escape' && onEscape) {
        onEscape();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onTogglePalette, onEscape]);
}
