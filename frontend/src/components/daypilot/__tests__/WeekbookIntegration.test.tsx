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
import { WeeklyAgendaView } from '../weekbook/WeeklyAgendaView';
import { GentleNudgeBannerView } from '../weekbook/GentleNudgeBanner';
import { SleepKpiCard, formatSleepMin } from '../weekbook/SleepKpiCard';
import { FocusKpiCard } from '../weekbook/FocusKpiCard';
import { ScheduledWeekSparkline } from '../weekbook/WeekbookOverviewBento';
import { SanctuaryVoiceDrawer } from '../weekbook/SanctuaryVoiceDrawer';
import { SanctuaryWeeklyInsightsView } from '../weekbook/SanctuaryWeeklyInsightsPage';
import { SanctuaryJournalPage } from '../weekbook/SanctuaryJournalPage';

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

  it('renders WeeklyAgendaView with 7-day cards, Next free slot, and Add task', () => {
    const html = renderToStaticMarkup(
      <WeeklyAgendaView
        todayDate="2026-12-28"
        selectedDate="2026-12-28"
        onSelectDate={vi.fn()}
        onDataChanged={vi.fn()}
        days={[
          {
            local_date: '2026-12-28',
            blocks: [
              {
                id: 'b1',
                local_date: '2026-12-28',
                start_min: 9 * 60,
                end_min: 10 * 60,
                category: 'office',
                title: 'Standup',
                protected: false,
                task_id: null,
                commitment_id: null,
                is_demo: false,
              },
            ],
            tasks: [
              {
                id: 't1',
                title: 'Record AI demo',
                notes: '',
                pillar: 'youtube',
                career_restricted: false,
                priority_tier: 'frog',
                is_frog: true,
                status: 'todo',
                energy_required: 'high',
                estimated_min: 30,
                actual_min: 0,
                scheduled_date: '2026-12-28',
                due_at: null,
                waiting_on: null,
                postpone_count: 0,
                delay_reason: null,
                video_project_id: null,
                goal_id: null,
                is_demo: false,
                created_at: '2026-12-28T00:00:00Z',
                updated_at: '2026-12-28T00:00:00Z',
              },
            ],
            commitments: [],
            video_deadlines: [],
            milestones: [],
            free_slots: [{ start_min: 11 * 60, end_min: 12 * 60, label: '11:00–12:00' }],
            stats: { blocks_count: 1, tasks_total: 1, tasks_done: 0, commitments_pending: 0 },
          },
        ]}
      />,
    );
    expect(html).toContain('Standup');
    expect(html).toContain('Record AI demo');
    expect(html).toContain('Next free slot');
    expect(html).toContain('Add task');
  });

  it('renders GentleNudgeBannerView for hydration with +1 Glass, Snooze, and Got it', () => {
    const html = renderToStaticMarkup(
      <GentleNudgeBannerView
        nudge={{
          id: 'brief_hydration_2026-12-28',
          kind: 'hydration',
          ref_key: '2026-12-28',
          persona_id: 'jarvis',
          spoken_text: 'Quick hydration check: grab a glass of water.',
          summary_md: '**Hydration Check**',
        }}
        busy={false}
        onAck={vi.fn()}
        onSnooze={vi.fn()}
        onLogWater={vi.fn()}
      />,
    );
    expect(html).toContain('Hydration check');
    expect(html).toContain('+1 Glass');
    expect(html).toContain('Snooze 30m');
    expect(html).toContain('Got it');
  });

  it('renders Plan 24 Sanctuary KPI cards and lightweight ScheduledWeekSparkline', () => {
    const sleepHtml = renderToStaticMarkup(
      <SleepKpiCard
        selectedDate="2026-12-31"
        sleep={{
          bedtime_hhmm: '22:30',
          wake_hhmm: '06:15',
          minutes: 465,
          hours_label: '7h 45m',
          gentle_flag: false,
          note: 'On target',
        }}
      />,
    );
    expect(sleepHtml).toContain('Sleep');
    expect(sleepHtml).toContain('7h 45m');

    const focusHtml = renderToStaticMarkup(
      <FocusKpiCard focus={null} onChanged={vi.fn()} />,
    );
    expect(focusHtml).toContain('Focus timer');
    expect(focusHtml).toContain('25:00');

    const sparkHtml = renderToStaticMarkup(
      <ScheduledWeekSparkline
        days={[
          {
            local_date: '2026-12-28',
            blocks: [
              {
                id: 'b1',
                local_date: '2026-12-28',
                start_min: 9 * 60,
                end_min: 11 * 60 + 30,
                category: 'youtube',
                title: 'Film AI Demo',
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
    expect(sparkHtml).toContain('Scheduled this week');
    expect(sparkHtml).toContain('2h 30m');
  });

  it('renders SanctuaryVoiceDrawer and formatSleepMin cleanly', () => {
    expect(formatSleepMin(450)).toBe('7h 30m');
    expect(formatSleepMin(480)).toBe('8h');

    const html = renderToStaticMarkup(
      <SanctuaryVoiceDrawer
        open
        localDate="2026-12-31"
        onClose={vi.fn()}
        onApplied={vi.fn()}
        onOpenFullHud={vi.fn()}
      />,
    );
    expect(html).toContain('Talk through your week');
    expect(html).toContain('Log 1 glass of water');
    expect(html).toContain('Full Voice HUD');
  });

  it('renders SanctuaryWeeklyInsightsView with 2x2 bento cards', () => {
    const html = renderToStaticMarkup(
      <SanctuaryWeeklyInsightsView
        selectedDate="2026-12-31"
        hydrationGlasses={4}
        goals={[
          {
            id: 'g1',
            area: 'youtube_ai',
            title: 'Publish two reels',
            metric_label: 'weekly',
            metric_current: 1,
            metric_target: 2,
            target_date: '2027-12-31',
            status: 'active',
            cover_image: 'film',
            milestones: [],
            progress_pct: 50,
          },
        ]}
        days={[
          {
            local_date: '2026-12-28',
            blocks: [
              {
                id: 'b1',
                local_date: '2026-12-28',
                start_min: 9 * 60,
                end_min: 12 * 60,
                category: 'youtube',
                title: 'Edit reels',
                protected: false,
                task_id: null,
                commitment_id: null,
                completed: true,
                is_demo: false,
              },
            ],
            tasks: [],
            commitments: [],
            video_deadlines: [],
            milestones: [],
            free_slots: [],
            stats: { blocks_count: 1, tasks_total: 4, tasks_done: 1, commitments_pending: 0 },
          },
        ]}
        onIncrementGoal={vi.fn()}
        onOpenDetailedInsights={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );
    expect(html).toContain('Weekly');
    expect(html).toContain('insights');
    expect(html).toContain('40%');
    expect(html).toContain('Time by area');
    expect(html).toContain('Publish two reels');
  });

  it('renders SanctuaryJournalPage with Top 3 must-dos, Other tasks, and journal fields', () => {
    const html = renderToStaticMarkup(
      <SanctuaryJournalPage
        selectedDate="2026-12-31"
        todayIso="2026-12-31"
        onSelectDate={vi.fn()}
        onRefresh={vi.fn()}
        todayData={{
          local_date: '2026-12-31',
          settings: {} as never,
          top3: [],
          tasks: [
            {
              id: 't-must',
              title: 'Ship Daily Journal',
              notes: '',
              pillar: 'office',
              career_restricted: false,
              priority_tier: 'frog',
              is_frog: true,
              status: 'done',
              energy_required: 'high',
              estimated_min: 30,
              actual_min: 0,
              scheduled_date: '2026-12-31',
              due_at: null,
              waiting_on: null,
              postpone_count: 0,
              delay_reason: null,
              video_project_id: null,
              goal_id: null,
              is_demo: false,
              created_at: '2026-12-31T00:00:00Z',
              updated_at: '2026-12-31T00:00:00Z',
            },
            {
              id: 't-other',
              title: 'Evening walk',
              notes: '',
              pillar: 'life',
              career_restricted: false,
              priority_tier: 'normal',
              is_frog: false,
              status: 'todo',
              energy_required: 'low',
              estimated_min: 20,
              actual_min: 0,
              scheduled_date: '2026-12-31',
              due_at: null,
              waiting_on: null,
              postpone_count: 0,
              delay_reason: null,
              video_project_id: null,
              goal_id: null,
              is_demo: false,
              created_at: '2026-12-31T00:00:00Z',
              updated_at: '2026-12-31T00:00:00Z',
            },
          ],
          backlog: [],
          rollover: [],
          blocks: [],
          commitments: [],
          focus: null,
          distractions: [],
          habits: [],
          habit_logs_today: [],
          friction: [],
          checkin: {
            local_date: '2026-12-31',
            main_outcome: 'Finish year strong',
            why: 'Grateful for steady momentum.',
            definition_of_done: '',
            likely_obstacle: '',
            if_then_plan: '',
            office_shutdown_done: false,
            evening_review_done: false,
            evening_wins: 'Shipped Weekbook Sanctuary',
            evening_carry_note: '',
            hydration_glasses: 4,
            mood: 'good',
          },
          sleep: {
            bedtime_hhmm: '22:30',
            wake_hhmm: '06:15',
            minutes: 465,
            hours_label: '7h 45m',
            gentle_flag: false,
            note: 'On target',
          },
          creator_capacity: {} as never,
        }}
      />,
    );
    expect(html).toContain('Top 3 · Must complete today');
    expect(html).toContain('Ship Daily Journal');
    expect(html).toContain('1/3 done');
    expect(html).toContain('Other tasks');
    expect(html).toContain('Evening walk');
    expect(html).toContain('Finish year strong');
    expect(html).toContain('Grateful for steady momentum.');
  });
});
