import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { EveningDebriefModal } from '../daypilot/EveningDebriefModal';
import { WeeklyScorecardCard } from '../daypilot/WeeklyScorecardCard';
import { YouTubeAiPipelineCard } from '../daypilot/YouTubeAiPipelineCard';
import { ExternalSyncCard } from '../daypilot/ExternalSyncCard';
import { VoiceMacrosCard } from '../daypilot/VoiceMacrosCard';
import { CopilotFloatingPill } from '../CopilotFloatingPill';

describe('Plan 18 UI components', () => {
  it('renders EveningDebriefModal with snapshot counts and unfinished tasks', () => {
    const html = renderToStaticMarkup(
      <EveningDebriefModal
        open={true}
        onClose={() => {}}
        initialSnapshot={{
          local_date: '2026-12-27',
          tomorrow_date: '2026-12-28',
          completed_count: 3,
          unfinished_count: 1,
          planned_min: 300,
          active_focus_label: null,
          completed_tasks: [],
          unfinished_tasks: [
            { id: 't1', title: 'Record AI Short', pillar: 'youtube', status: 'todo' },
          ],
          checkin: {
            evening_review_done: false,
            evening_wins: '',
            evening_carry_note: '',
            main_outcome: '',
          },
        }}
      />,
    );
    expect(html).toContain('60-Second Evening Debrief');
    expect(html).toContain('Record AI Short');
    expect(html).toContain('Complete Shutdown');
  });

  it('renders WeeklyScorecardCard with spoken digest and Monday carryover CTA', () => {
    const html = renderToStaticMarkup(
      <WeeklyScorecardCard
        initialData={{
          start_date: '2026-12-21',
          end_date: '2026-12-27',
          next_monday: '2026-12-28',
          deep_work_hours: 24.5,
          office_hours: 18.0,
          youtube_hours: 6.5,
          life_hours: 10.0,
          tasks_completed: 14,
          tasks_postponed: 2,
          completion_rate_pct: 82,
          videos_shipped: 2,
          videos_in_progress: 1,
          habit_completion_pct: 86,
          top_streak_habit: 'Exercise',
          top_bottleneck: 'No major bottleneck',
          monday_carryover_candidates: [
            {
              id: 't9',
              title: 'Edit AI agent walkthrough',
              pillar: 'youtube',
              priority_tier: 'core',
              postpone_count: 1,
            },
          ],
          spoken_summary: 'This week you completed 14 tasks and logged 24.5 deep work hours.',
        }}
      />,
    );
    expect(html).toContain('Weekly Executive Scorecard');
    expect(html).toContain('24.5h');
    expect(html).toContain('Read Aloud');
    expect(html).toContain('Carry Top-1 to Monday');
  });

  it('renders YouTubeAiPipelineCard, ExternalSyncCard, and VoiceMacrosCard cleanly', () => {
    expect(renderToStaticMarkup(<YouTubeAiPipelineCard />)).toContain('One-Click YouTube AI Pipeline');
    expect(renderToStaticMarkup(<ExternalSyncCard />)).toContain('Career-Restricted Masked');
    expect(renderToStaticMarkup(<VoiceMacrosCard />)).toContain('Custom Voice Macros');
  });

  it('renders CopilotFloatingPill with live focus countdown and distraction parking', () => {
    const html = renderToStaticMarkup(
      <CopilotFloatingPill
        personaName="E.D.I.T.H."
        listening={false}
        streaming={false}
        speaking={false}
        paused={false}
        liveVoiceActive={false}
        interimTranscript=""
        statusText=""
        pendingAction={null}
        activeFocus={{
          id: 'f1',
          label: 'Priority office deliverable #1',
          status: 'running',
          remaining_sec: 1505,
        }}
        onTogglePause={() => {}}
        onStopSpeaking={() => {}}
        onOpenDrawer={() => {}}
        onEndLiveVoice={() => {}}
        onApplyAction={() => {}}
        onDismissAction={() => {}}
        onToggleFocus={() => {}}
        onParkDistraction={() => {}}
      />,
    );
    expect(html).toContain('25:05');
    expect(html).toContain('Priority office deliverable #1');
    expect(html).toContain('Park distraction');
  });
});
