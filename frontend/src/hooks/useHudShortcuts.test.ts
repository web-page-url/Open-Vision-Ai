import { describe, expect, it } from 'vitest';
import { useHudShortcuts } from './useHudShortcuts';

describe('useHudShortcuts', () => {
  it('exports the shortcut hook function', () => {
    expect(typeof useHudShortcuts).toBe('function');
  });
});
