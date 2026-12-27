import { describe, expect, it } from 'vitest';

/**
 * Plan 14 §3.3 — E2E Smoke Scenarios for OpenUltron + DayPilot v2.
 */
export const E2E_SMOKE_SCENARIOS = [
  {
    id: 'hud-load-and-palette',
    path: '/ultron',
    steps: [
      'Verify /ultron renders without console errors',
      'Press Ctrl+K to open HUD Command Palette',
      'Verify Custom Persona Studio, Health & Control Center, and Routines appear',
    ],
  },
  {
    id: 'theme-persistence',
    path: '/settings',
    steps: [
      'Switch across dark and light theme presets via ThemeSwitcher',
      'Reload page and verify document.documentElement.dataset.theme persists with zero FOUC',
    ],
  },
  {
    id: 'daypilot-crud-and-focus',
    path: '/daypilot',
    steps: [
      'Verify Today Cockpit loads from /v1/daypilot/today',
      'Create a task, start Focus Timer, pause, and complete cleanly',
    ],
  },
] as const;

describe('E2E_SMOKE_SCENARIOS', () => {
  it('covers /ultron, /settings theme persistence, and /daypilot focus flows', () => {
    expect(E2E_SMOKE_SCENARIOS.map((s) => s.path)).toEqual([
      '/ultron',
      '/settings',
      '/daypilot',
    ]);
    for (const s of E2E_SMOKE_SCENARIOS) {
      expect(s.steps.length).toBeGreaterThanOrEqual(2);
    }
  });
});
