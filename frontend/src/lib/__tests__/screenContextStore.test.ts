import { describe, it, expect, beforeEach } from 'vitest';
import { buildScreenContextPayload, useScreenContextStore } from '../screenContextStore';

describe('screenContextStore', () => {
  beforeEach(() => {
    useScreenContextStore.getState().clearPageContext();
  });

  it('publishes and builds compact DayPilot screen context payload', () => {
    useScreenContextStore.getState().setDayPilotContext({
      selectedDate: '2026-12-27',
      activeTab: 'calendar',
      focusedTask: {
        id: 't1',
        title: 'Priority office deliverable #1',
        pillar: 'office',
        career_restricted: true,
      },
    });

    const payload = buildScreenContextPayload('/daypilot/calendar', 'DayPilot');
    expect(payload.route).toBe('/daypilot/calendar');
    expect(payload.screen).toBe('DayPilot');
    expect(payload.selectedDate).toBe('2026-12-27');
    expect(payload.activeTab).toBe('calendar');
    expect((payload.focusedTask as { career_restricted?: boolean }).career_restricted).toBe(true);
  });
});
