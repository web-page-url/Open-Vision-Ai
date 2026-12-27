import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AiOmnibar } from './AiOmnibar';
import {
  CalendarView,
  addDays,
  monthGridRange,
  startOfWeekMon,
} from './CalendarView';

describe('CalendarView date-range helpers', () => {
  it('computes Monday-anchored week start across weekdays and Sunday', () => {
    // 2026-12-21 is a Monday, 2026-12-27 is a Sunday
    expect(startOfWeekMon('2026-12-21')).toBe('2026-12-21');
    expect(startOfWeekMon('2026-12-24')).toBe('2026-12-21');
    expect(startOfWeekMon('2026-12-27')).toBe('2026-12-21');
  });

  it('computes padded Monday-to-Sunday month grid boundaries', () => {
    const dec = monthGridRange('2026-12-15');
    // Dec 1, 2026 is Tuesday -> Monday start is 2026-11-30
    // Dec 31, 2026 is Thursday -> Sunday end is 2027-01-03
    expect(dec.start).toBe('2026-11-30');
    expect(dec.end).toBe('2027-01-03');
  });

  it('adds and subtracts days cleanly across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
  });
});

describe('DayPilot v2 UI components SSR render', () => {
  it('renders AiOmnibar with dp-glass, mode switcher, privacy badge, and prompt chips', () => {
    const html = renderToStaticMarkup(
      <AiOmnibar
        aiMode="offline"
        allowCloudCareer={false}
        onModeChanged={vi.fn()}
        onPlanApplied={vi.fn()}
      />,
    );
    expect(html).toContain('dp-glass');
    expect(html).toContain('dp-hero-glow');
    expect(html).toContain('AI Day Architect');
    expect(html).toContain('Plan my perfect day');
    expect(html).toContain('Yesterday → Tomorrow');
    expect(html).toContain('Offline');
    expect(html).toContain('Local LLM');
    expect(html).toContain('Cloud LLM');
  });

  it('renders CalendarView with authenticated .ics button (no unauthenticated anchor href)', () => {
    const html = renderToStaticMarkup(
      <CalendarView
        todayDate="2026-12-21"
        selectedDate="2026-12-23"
        onDataChanged={vi.fn()}
      />,
    );
    expect(html).toContain('dp-glass');
    expect(html).toContain('Weekday Blueprint');
    expect(html).toContain('Weekend Blueprint');
    expect(html).toContain('Clone Yesterday');
    expect(html).toContain('Office .ics');
    expect(html).not.toContain('href=');
  });
});
