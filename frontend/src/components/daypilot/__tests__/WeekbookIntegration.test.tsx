import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ClockDialWidget } from '../weekbook/ClockDialWidget';
import { HydrationCard } from '../weekbook/HydrationCard';
import { MoodCheckinCard } from '../weekbook/MoodCheckinCard';
import { HabitGardenCard } from '../weekbook/HabitGardenCard';
import { VisionBoard, coverSrcForGoal } from '../weekbook/VisionBoard';
import { VoiceSetupWizard } from '../weekbook/VoiceSetupWizard';
import {
  ScheduledWeekChartView,
  formatMinutesCompact,
} from '../weekbook/ScheduledWeekChart';

describe('Plan 23 Weekbook integration widgets SSR', () => {
  it('renders ClockDialWidget with next and later labels', () => {
    const html = renderToStaticMarkup(
      <ClockDialWidget
        selectedDate="2026-12-31"
        blocks={[
          {
            id: 'b1',
            local_date: '2026-12-31',
            start_min: 23 * 60,
            end_min: 23 * 60 + 45,
            category: 'youtube',
            title: 'Film intro',
            protected: false,
            task_id: null,
            commitment_id: null,
            is_demo: false,
          },
        ]}
        tasks={[]}
      />,
    );
    expect(html).toContain('Film intro');
    expect(html).toContain('Next');
  });

  it('renders HydrationCard, MoodCheckinCard, and blooming HabitGardenCard', () => {
    const hHtml = renderToStaticMarkup(
      <HydrationCard localDate="2026-12-31" initialGlasses={4} />,
    );
    expect(hHtml).toContain('Hydration');
    expect(hHtml).toContain('4');
    expect(hHtml).toContain('glasses');

    const mHtml = renderToStaticMarkup(
      <MoodCheckinCard localDate="2026-12-31" initialMood="great" />,
    );
    expect(mHtml).toContain('Daily check-in');
    expect(mHtml).toContain('Feeling great');

    const gHtml = renderToStaticMarkup(
      <HabitGardenCard
        localDate="2026-12-31"
        habits={[
          {
            id: 'h1',
            title: 'Morning walk',
            target_min: 20,
            grace_days_per_week: 1,
            active: true,
            is_demo: false,
          },
        ]}
        habitLogsToday={[
          { id: 'l1', habit_id: 'h1', local_date: '2026-12-31', status: 'done' },
        ]}
        onChanged={vi.fn()}
      />,
    );
    expect(gHtml).toContain('Habit garden');
    expect(gHtml).toContain('1/1 blooming');
    expect(gHtml).toContain('Morning walk');
  });

  it('renders VisionBoard with lazy-loaded /weekbook/ covers and VoiceSetupWizard', () => {
    const goal = {
      id: 'g1',
      area: 'youtube_ai' as const,
      title: 'Publish 24 AI shorts',
      metric_label: '',
      metric_current: 0,
      metric_target: 1,
      target_date: '2027-12-31',
      status: 'active' as const,
      cover_image: 'film',
      milestones: [{ id: 'm1', goal_id: 'g1', title: 'Draft first hook', done: false, due_date: null }],
      progress_pct: 25,
    };
    expect(coverSrcForGoal(goal)).toBe('/weekbook/vision-film.webp');

    const vHtml = renderToStaticMarkup(
      <VisionBoard goals={[goal]} onRefresh={vi.fn()} onSwitchToList={vi.fn()} />,
    );
    expect(vHtml).toContain('/weekbook/vision-film.webp');
    expect(vHtml).toContain('loading="lazy"');
    expect(vHtml).toContain('Publish 24 AI shorts');

    const wHtml = renderToStaticMarkup(
      <VoiceSetupWizard open initialDisplayName="Anubhav" onClose={vi.fn()} onCompleted={vi.fn()} />,
    );
    expect(wHtml).toContain('Set up by voice');
    expect(wHtml).toContain('Question 1 of 6');
  });

  it('renders ScheduledWeekChartView with weekly area breakdown', () => {
    expect(formatMinutesCompact(150)).toBe('2h 30m');
    const html = renderToStaticMarkup(
      <ScheduledWeekChartView
        days={[
          {
            local_date: '2026-12-28',
            blocks: [
              {
                id: 'b1',
                local_date: '2026-12-28',
                start_min: 9 * 60,
                end_min: 11 * 60,
                category: 'youtube',
                title: 'Edit AI Short',
                protected: false,
                task_id: null,
                commitment_id: null,
                is_demo: false,
              },
            ],
            tasks: [],
            commitments: [],
            video_deadlines: [],
            milestones: [],
            free_slots: [],
            stats: { blocks_count: 1, tasks_total: 0, tasks_done: 0, commitments_pending: 0 },
          },
        ]}
      />,
    );
    expect(html).toContain('Scheduled this week');
    expect(html).toContain('Time by area');
    expect(html).toContain('YouTube &amp; Creative');
    expect(html).toContain('2h');
  });
});
