import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Clock,
  Flame,
  Moon,
  Play,
  Plus,
  Shield,
  Sparkles,
  Trash2,
  AlertTriangle,
  CalendarClock,
  Briefcase,
  Sunset,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  DayPilotApiError,
  formatMinHHMM,
  type BlockCategory,
  type DailyCheckin,
  type HabitLogStatus,
  type OverlapSuggestion,
  type Pillar,
  type Task,
  type TodayPayload,
} from '../../lib/daypilotApi';
import { FocusTimer } from './FocusTimer';
import { HydrationCard } from './weekbook/HydrationCard';
import { MoodCheckinCard } from './weekbook/MoodCheckinCard';
import { HabitGardenCard } from './weekbook/HabitGardenCard';
import { WeeklyRoutineMatrix } from './weekbook/WeeklyRoutineMatrix';

type FilterMode = 'all' | 'office' | 'ai_yt' | 'ent_yt' | 'life' | 'commitments';

const FILTER_LABELS: Record<FilterMode, string> = {
  all: 'All',
  office: 'Office',
  ai_yt: 'AI YT',
  ent_yt: 'Ent YT',
  life: 'Life',
  commitments: 'Commitments',
};

interface TodayCockpitProps {
  data: TodayPayload;
  onRefresh: () => void;
  onOpenQuickCapture: () => void;
  coachDock?: React.ReactNode;
}

const PILLAR_COLORS: Record<Pillar, string> = {
  office: '#3b82f6',
  youtube: '#ec4899',
  life: '#10b981',
};

export function TodayCockpit({
  data,
  onRefresh,
  onOpenQuickCapture,
  coachDock,
}: TodayCockpitProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [direction, setDirection] = useState<DailyCheckin>(data.checkin);
  const [savingDir, setSavingDir] = useState(false);

  // Add time block state
  const [blkTitle, setBlkTitle] = useState('');
  const [blkStart, setBlkStart] = useState('18:45');
  const [blkEnd, setBlkEnd] = useState('19:30');
  const [blkCat, setBlkCat] = useState<BlockCategory>('youtube');
  const [overlapConflict, setOverlapConflict] = useState<{
    message: string;
    suggestions: OverlapSuggestion[];
  } | null>(null);

  // Shutdown / Evening modal
  const [modal, setModal] = useState<'office' | 'evening' | null>(null);
  const [wins, setWins] = useState(data.checkin.evening_wins || '');
  const [carryNote, setCarryNote] = useState(data.checkin.evening_carry_note || '');
  const [carryTaskIds, setCarryTaskIds] = useState<Set<string>>(new Set());
  // Inline postpone reason (no blocking window.prompt)
  const [postponeTask, setPostponeTask] = useState<Task | null>(null);
  const [postponeReason, setPostponeReason] = useState('');
  const [routineNonce, setRoutineNonce] = useState(0);

  // Fix C6: keep controlled check-in inputs synced when data.checkin / local_date updates
  useEffect(() => {
    setDirection(data.checkin);
    setWins(data.checkin.evening_wins || '');
    setCarryNote(data.checkin.evening_carry_note || '');
  }, [data.local_date, data.checkin]);

  const officeOnly = data.settings.office_mode_active;
  const effectiveFilter: FilterMode = officeOnly ? 'office' : filter;

  const visibleTasks = data.tasks.filter((t) => {
    if (effectiveFilter === 'office') return t.pillar === 'office';
    if (effectiveFilter === 'ai_yt') {
      return t.pillar === 'youtube' && !/\[ent\b|channel b|superhero|cinematic/i.test(t.title);
    }
    if (effectiveFilter === 'ent_yt') {
      return t.pillar === 'youtube' && /\[ent\b|channel b|superhero|cinematic/i.test(t.title);
    }
    if (effectiveFilter === 'life') return t.pillar === 'life';
    if (effectiveFilter === 'commitments') return false;
    return true;
  });

  const visibleBlocks = officeOnly
    ? data.blocks.filter((b) => b.category === 'office' || b.category === 'anchor')
    : data.blocks;

  const visibleRollover = officeOnly
    ? data.rollover.filter((r) => r.pillar === 'office')
    : data.rollover;

  const nextActionTask = visibleTasks.find((t) => t.status !== 'done' && t.status !== 'archived') ?? null;

  const visibleTop3 = visibleTasks.filter(
    (t) => t.is_frog || t.priority_tier === 'frog' || t.priority_tier === 'core',
  );
  const otherTasks = visibleTasks.filter(
    (t) => !(t.is_frog || t.priority_tier === 'frog' || t.priority_tier === 'core'),
  );

  const toggleSetting = async (key: 'heavy_workday_mode' | 'office_mode_active') => {
    try {
      const next = !data.settings[key];
      await daypilotApi.patchSettings({ [key]: next });
      toast.success(
        key === 'heavy_workday_mode'
          ? next
            ? 'Heavy Workday / Light Evening Mode ON (creator ceiling capped at 90m).'
            : 'Heavy Workday Mode OFF.'
          : next
            ? 'Office Mode ON — hiding non-office items inside DayPilot UI.'
            : 'Office Mode OFF.',
      );
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Setting update failed');
    }
  };

  const handleToggleDone = async (task: Task) => {
    try {
      await daypilotApi.updateTask(task.id, {
        status: task.status === 'done' ? 'todo' : 'done',
      });
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Update failed');
    }
  };

  const handlePostpone = (task: Task) => {
    setPostponeTask(task);
    setPostponeReason('');
  };

  const confirmPostpone = async () => {
    if (!postponeTask) return;
    try {
      await daypilotApi.updateTask(postponeTask.id, {
        postpone: true,
        delay_reason: postponeReason.trim() || undefined,
      });
      toast.info('Postponed & logged for Friction Radar.');
      setPostponeTask(null);
      setPostponeReason('');
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Postpone failed');
    }
  };

  const handleStartTaskFocus = async (task: Task) => {
    try {
      await daypilotApi.startFocus({
        task_id: task.id,
        label: task.title,
        target_min: Math.min(50, Math.max(10, task.estimated_min)),
      });
      toast.success(`Focus started: ${task.title}`);
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not start timer');
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    try {
      await daypilotApi.deleteTask(taskId);
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  const handleRolloverAction = async (
    taskId: string,
    action: 'today' | 'tomorrow' | 'restart' | 'archive',
  ) => {
    try {
      if (action === 'today') {
        await daypilotApi.updateTask(taskId, { scheduled_date: data.local_date, status: 'todo' });
        toast.success('Moved to Today');
      } else if (action === 'tomorrow') {
        const d = new Date(`${data.local_date}T00:00:00`);
        d.setDate(d.getDate() + 1);
        const tomorrow = d.toISOString().slice(0, 10);
        await daypilotApi.updateTask(taskId, { scheduled_date: tomorrow, status: 'todo' });
        toast.success(`Rescheduled to ${tomorrow}`);
      } else if (action === 'restart') {
        await daypilotApi.updateTask(taskId, { scheduled_date: data.local_date, status: 'todo' });
        const item = data.rollover.find((r) => r.task_id === taskId);
        await daypilotApi.startFocus({
          task_id: taskId,
          label: `10m Restart: ${item?.title ?? 'Task'}`,
          target_min: 10,
        });
        toast.success('10-Minute Restart timer started!');
      } else {
        await daypilotApi.updateTask(taskId, { status: 'archived' });
        toast.info('Archived cleanly.');
      }
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Triage action failed');
    }
  };

  const handleSaveDirection = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDir(true);
    try {
      await daypilotApi.upsertCheckin({ ...direction, local_date: data.local_date });
      toast.success('Daily Direction saved');
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingDir(false);
    }
  };

  const parseHHMM = (s: string): number => {
    const [h, m] = s.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };

  const handleAddBlock = async (startMinOverride?: number, endMinOverride?: number) => {
    if (!blkTitle.trim()) {
      toast.error('Enter a block title first');
      return;
    }
    setOverlapConflict(null);
    try {
      await daypilotApi.createBlock({
        local_date: data.local_date,
        start_min: startMinOverride ?? parseHHMM(blkStart),
        end_min: endMinOverride ?? parseHHMM(blkEnd),
        category: blkCat,
        title: blkTitle.trim(),
      });
      setBlkTitle('');
      toast.success('Time block scheduled');
      onRefresh();
    } catch (err) {
      if (err instanceof DayPilotApiError && err.status === 409 && err.detail && typeof err.detail === 'object') {
        const d = err.detail as { message?: string; suggestions?: OverlapSuggestion[] };
        setOverlapConflict({
          message: d.message || err.message,
          suggestions: d.suggestions || [],
        });
      } else {
        toast.error(err instanceof Error ? err.message : 'Failed to create block');
      }
    }
  };

  const handleHabitLog = async (habitId: string, status: HabitLogStatus) => {
    try {
      await daypilotApi.logHabit(habitId, data.local_date, status);
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Habit log failed');
    }
  };

  const openTasksToday = data.tasks.filter((t) => t.status !== 'done' && t.status !== 'archived');

  const handleCompleteModal = async () => {
    try {
      await daypilotApi.upsertCheckin({
        ...direction,
        local_date: data.local_date,
        office_shutdown_done: modal === 'office' ? true : direction.office_shutdown_done,
        evening_review_done: modal === 'evening' ? true : direction.evening_review_done,
        evening_wins: wins,
        evening_carry_note: carryNote,
      });
      if (modal === 'evening' && carryTaskIds.size > 0) {
        const d = new Date(`${data.local_date}T00:00:00`);
        d.setDate(d.getDate() + 1);
        const tomorrow = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        await Promise.all(
          Array.from(carryTaskIds).map((tid) =>
            daypilotApi.updateTask(tid, { scheduled_date: tomorrow, status: 'todo' }),
          ),
        );
      }
      toast.success(
        modal === 'office'
          ? '17:30 Office Shutdown complete!'
          : carryTaskIds.size > 0
            ? `21:00 Evening Review saved & ${carryTaskIds.size} task(s) carried to tomorrow!`
            : '21:00 Evening Review saved!',
      );
      setModal(null);
      setCarryTaskIds(new Set());
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    }
  };

  const habitStatusById = new Map(data.habit_logs_today.map((l) => [l.habit_id, l.status]));

  return (
    <div className="space-y-4">
      {/* Daily Rhythm & Wellness Row (Weekbook Integration) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3">
        <div className="xl:col-span-3">
          <HydrationCard
            localDate={data.local_date}
            initialGlasses={data.checkin.hydration_glasses ?? 0}
          />
        </div>
        <div className="xl:col-span-3">
          <MoodCheckinCard
            localDate={data.local_date}
            initialMood={data.checkin.mood ?? null}
          />
        </div>
        <div className="xl:col-span-3">
          <HabitGardenCard
            localDate={data.local_date}
            habits={data.habits}
            habitLogsToday={data.habit_logs_today}
            onChanged={() => {
              setRoutineNonce((n) => n + 1);
              onRefresh();
            }}
          />
        </div>
        <div className="xl:col-span-3">
          <WeeklyRoutineMatrix
            selectedDate={data.local_date}
            refreshNonce={routineNonce}
            onChanged={onRefresh}
          />
        </div>
      </div>

      {/* Top Status & Mode Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'office', 'ai_yt', 'ent_yt', 'life', 'commitments'] as FilterMode[]).map((m) => (
            <button
              key={m}
              disabled={officeOnly && m !== 'office'}
              onClick={() => setFilter(m)}
              className="px-3 py-1 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
              style={{
                background: effectiveFilter === m ? 'var(--color-accent)' : 'var(--color-bg-secondary)',
                color: effectiveFilter === m ? '#fff' : 'var(--color-text-secondary)',
                border: '1px solid var(--color-border)',
              }}
            >
              {FILTER_LABELS[m]}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs"
            style={{
              background: data.sleep.gentle_flag ? 'rgba(245,158,11,0.14)' : 'var(--color-bg-secondary)',
              color: data.sleep.gentle_flag ? '#f59e0b' : 'var(--color-text-secondary)',
              border: '1px solid var(--color-border)',
            }}
            title={data.sleep.note}
          >
            <Moon size={13} />
            Sleep {data.sleep.hours_label}
          </span>

          <button
            onClick={() => toggleSetting('heavy_workday_mode')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs cursor-pointer"
            style={{
              background: data.settings.heavy_workday_mode ? 'rgba(245,158,11,0.18)' : 'var(--color-bg-secondary)',
              color: data.settings.heavy_workday_mode ? '#f59e0b' : 'var(--color-text-secondary)',
              border: '1px solid var(--color-border)',
            }}
          >
            <Sunset size={13} />
            {data.settings.heavy_workday_mode ? 'Light Evening ON' : 'Heavy Workday?'}
          </button>

          <button
            onClick={() => toggleSetting('office_mode_active')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs cursor-pointer"
            style={{
              background: officeOnly ? 'rgba(59,130,246,0.18)' : 'var(--color-bg-secondary)',
              color: officeOnly ? '#60a5fa' : 'var(--color-text-secondary)',
              border: '1px solid var(--color-border)',
            }}
            title="Hides personal and YouTube tasks inside DayPilot's UI to reduce distraction."
          >
            <Briefcase size={13} />
            {officeOnly ? 'Office Mode ON' : 'Office Mode'}
          </button>

          <button
            onClick={onOpenQuickCapture}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium cursor-pointer"
            style={{ background: 'var(--color-accent)', color: '#fff' }}
          >
            <Plus size={14} /> Quick Capture
          </button>
        </div>
      </div>

      {/* Rollover Triage Banner (Never silent rollover) */}
      {visibleRollover.length > 0 && (
        <div
          className="rounded-xl p-3.5 space-y-2"
          style={{
            background: 'rgba(245,158,11,0.1)',
            border: '1px solid rgba(245,158,11,0.35)',
          }}
        >
          <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: '#f59e0b' }}>
            <AlertTriangle size={15} />
            Morning Rollover Triage ({visibleRollover.length} unfinished from earlier)
          </div>
          <div className="space-y-1.5">
            {visibleRollover.map((item) => (
              <div
                key={item.task_id}
                className="flex flex-wrap items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg"
                style={{ background: 'var(--color-bg-secondary)' }}
              >
                <span style={{ color: 'var(--color-text)' }}>
                  {item.title}{' '}
                  <span style={{ color: 'var(--color-text-secondary)' }}>({item.scheduled_date})</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => handleRolloverAction(item.task_id, 'today')}
                    className="px-2 py-0.5 rounded cursor-pointer"
                    style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
                  >
                    Move to Today
                  </button>
                  <button
                    onClick={() => handleRolloverAction(item.task_id, 'tomorrow')}
                    className="px-2 py-0.5 rounded cursor-pointer"
                    style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}
                  >
                    Tomorrow
                  </button>
                  <button
                    onClick={() => handleRolloverAction(item.task_id, 'restart')}
                    className="px-2 py-0.5 rounded cursor-pointer"
                    style={{ background: 'var(--color-accent)', color: '#fff' }}
                  >
                    10m Restart
                  </button>
                  <button
                    onClick={() => handleRolloverAction(item.task_id, 'archive')}
                    className="px-2 py-0.5 rounded cursor-pointer"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    Archive
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main 2-Column Cockpit Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left/Main Column */}
        <div className="xl:col-span-8 space-y-4">
          {/* Daily Direction Card */}
          <form
            onSubmit={handleSaveDirection}
            className="rounded-xl p-4 space-y-2.5"
            style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                Daily Direction · {data.local_date}
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModal('office')}
                  className="text-[11px] px-2 py-1 rounded cursor-pointer"
                  style={{
                    background: data.checkin.office_shutdown_done ? 'rgba(16,185,129,0.16)' : 'var(--color-bg-tertiary)',
                    color: data.checkin.office_shutdown_done ? '#10b981' : 'var(--color-text-secondary)',
                  }}
                >
                  17:30 Office Shutdown
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCarryTaskIds(new Set(openTasksToday.map((t) => t.id)));
                    setModal('evening');
                  }}
                  className="text-[11px] px-2 py-1 rounded cursor-pointer"
                  style={{
                    background: data.checkin.evening_review_done ? 'rgba(16,185,129,0.16)' : 'var(--color-bg-tertiary)',
                    color: data.checkin.evening_review_done ? '#10b981' : 'var(--color-text-secondary)',
                  }}
                >
                  21:00 Evening Review
                </button>
              </div>
            </div>
            {/* 1-Click Focus Theme Chips */}
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  {
                    label: 'Protect Deep Work',
                    outcome: 'Finish #1 Frog deliverable cleanly before 13:00',
                    why: 'Creates calm momentum for the rest of the day',
                    dod: 'Primary deliverable verified and handed off',
                    ifThen: 'If pulled into ad-hoc chat, park it for the 16:30 admin window',
                  },
                  {
                    label: 'Ship 1 YouTube Step',
                    outcome: 'Complete 1 concrete YouTube milestone without overworking',
                    why: 'Consistent small wins compound both channels',
                    dod: '1 script, voiceover, or edit checkpoint saved',
                    ifThen: 'If tired at 18:45, do a 10-minute micro-beat instead of skipping',
                  },
                  {
                    label: 'Clear Backlog',
                    outcome: 'Zero overdue admin & rollover items by evening',
                    why: 'Removes background mental drag',
                    dod: 'Rollover tray empty and bills/commitments logged',
                    ifThen: 'If a task takes >15m, schedule a dedicated block tomorrow',
                  },
                  {
                    label: 'Recovery Day',
                    outcome: 'Protect energy, hit sleep target, and do essentials only',
                    why: 'Sustainable output requires deliberate recovery',
                    dod: 'In bed by 22:30 with zero guilt',
                    ifThen: 'If tempted to start a late sprint, defer to tomorrow morning',
                  },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    setDirection({
                      ...direction,
                      main_outcome: preset.outcome,
                      why: preset.why,
                      definition_of_done: preset.dod,
                      if_then_plan: preset.ifThen,
                    })
                  }
                  className="px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer"
                  style={{
                    background: 'var(--color-bg)',
                    color: 'var(--color-text-secondary)',
                    border: '1px solid var(--color-border)',
                  }}
                >
                  + {preset.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <input
                value={direction.main_outcome}
                onChange={(e) => setDirection({ ...direction, main_outcome: e.target.value })}
                placeholder="Main Outcome for today..."
                className="px-3 py-1.5 rounded-lg text-xs outline-none"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
              <input
                value={direction.why}
                onChange={(e) => setDirection({ ...direction, why: e.target.value })}
                placeholder="Why it matters today..."
                className="px-3 py-1.5 rounded-lg text-xs outline-none"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
              <input
                value={direction.definition_of_done}
                onChange={(e) => setDirection({ ...direction, definition_of_done: e.target.value })}
                placeholder="Definition of Done..."
                className="px-3 py-1.5 rounded-lg text-xs outline-none"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
              <input
                value={direction.likely_obstacle}
                onChange={(e) => setDirection({ ...direction, likely_obstacle: e.target.value })}
                placeholder="Likely Obstacle..."
                className="px-3 py-1.5 rounded-lg text-xs outline-none"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
              <input
                value={direction.if_then_plan}
                onChange={(e) => setDirection({ ...direction, if_then_plan: e.target.value })}
                placeholder="If-Then Plan (If tired at 18:45, then 10m script beat)..."
                className="md:col-span-2 px-3 py-1.5 rounded-lg text-xs outline-none"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingDir}
                className="px-3 py-1 rounded-lg text-xs font-medium cursor-pointer"
                style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
              >
                {savingDir ? 'Saving...' : 'Save Direction'}
              </button>
            </div>
          </form>

          {/* Top-3 Priorities */}
          {effectiveFilter !== 'commitments' && (
            <div
              className="rounded-xl p-4 space-y-3"
              style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Flame size={16} style={{ color: '#f59e0b' }} />
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                    Top-3 Priorities ({visibleTop3.length}/3)
                  </h3>
                </div>
                <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                  1 Frog + 2 Core cap
                </span>
              </div>

              {nextActionTask && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs"
                  style={{ background: 'rgba(16,185,129,0.09)', border: '1px solid rgba(16,185,129,0.28)' }}
                >
                  <div className="min-w-0">
                    <span className="text-[10px] uppercase font-semibold tracking-wider text-emerald-400 mr-2">
                      Next Action
                    </span>
                    <span className="font-medium" style={{ color: 'var(--color-text)' }}>
                      {nextActionTask.title}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleStartTaskFocus(nextActionTask)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer"
                    style={{ background: 'var(--color-accent)', color: '#fff' }}
                  >
                    <Play size={11} /> Start Focus
                  </button>
                </div>
              )}

              {postponeTask && (
                <div
                  className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg text-xs"
                  style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.35)' }}
                >
                  <span style={{ color: '#f59e0b' }}>Postpone “{postponeTask.title}”:</span>
                  <input
                    value={postponeReason}
                    onChange={(e) => setPostponeReason(e.target.value)}
                    placeholder="Optional delay reason (Friction Radar)..."
                    className="flex-1 min-w-[160px] px-2 py-1 rounded text-xs outline-none"
                    style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                  />
                  <button
                    type="button"
                    onClick={() => void confirmPostpone()}
                    className="px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer"
                    style={{ background: '#f59e0b', color: '#000' }}
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setPostponeTask(null)}
                    className="px-2 py-1 rounded text-[11px] cursor-pointer"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    Cancel
                  </button>
                </div>
              )}

              {visibleTop3.length === 0 ? (
                <p className="text-xs py-2" style={{ color: 'var(--color-text-secondary)' }}>
                  No Top-3 tasks set yet. Press <kbd>Ctrl+Shift+K</kbd> to capture your Frog.
                </p>
              ) : (
                <div className="space-y-2">
                  {visibleTop3.map((t) => (
                    <TaskRow
                      key={t.id}
                      task={t}
                      onToggleDone={handleToggleDone}
                      onStartFocus={handleStartTaskFocus}
                      onPostpone={handlePostpone}
                      onDelete={handleDeleteTask}
                    />
                  ))}
                </div>
              )}

              {otherTasks.length > 0 && (
                <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--color-border)' }}>
                  <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--color-text-secondary)' }}>
                    Additional Today Tasks
                  </div>
                  {otherTasks.map((t) => (
                    <TaskRow
                      key={t.id}
                      task={t}
                      onToggleDone={handleToggleDone}
                      onStartFocus={handleStartTaskFocus}
                      onPostpone={handlePostpone}
                      onDelete={handleDeleteTask}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Capacity-Checked Time Blocks */}
          <div
            className="rounded-xl p-4 space-y-3"
            style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock size={16} style={{ color: 'var(--color-accent)' }} />
                <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                  Time Blocks (06:15–22:30)
                </h3>
              </div>
              <span
                className="text-[11px] px-2 py-0.5 rounded"
                style={{
                  background: data.creator_capacity.over_ceiling ? 'rgba(239,68,68,0.16)' : 'var(--color-bg-tertiary)',
                  color: data.creator_capacity.over_ceiling ? '#ef4444' : 'var(--color-text-secondary)',
                }}
              >
                Creator: {data.creator_capacity.planned_min}m / {data.creator_capacity.ceiling_min}m ceiling
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                value={blkTitle}
                onChange={(e) => setBlkTitle(e.target.value)}
                placeholder="New time block..."
                className="sm:col-span-5 px-2.5 py-1.5 rounded-lg text-xs outline-none"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
              <input
                type="time"
                value={blkStart}
                onChange={(e) => setBlkStart(e.target.value)}
                className="sm:col-span-2 px-2 py-1.5 rounded-lg text-xs"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
              <input
                type="time"
                value={blkEnd}
                onChange={(e) => setBlkEnd(e.target.value)}
                className="sm:col-span-2 px-2 py-1.5 rounded-lg text-xs"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
              <select
                value={blkCat}
                onChange={(e) => setBlkCat(e.target.value as BlockCategory)}
                className="sm:col-span-2 px-2 py-1.5 rounded-lg text-xs"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              >
                <option value="office">Office</option>
                <option value="youtube">YouTube</option>
                <option value="life">Life</option>
                <option value="commitment">Commitment</option>
                <option value="buffer">Buffer</option>
                <option value="anchor">Anchor</option>
              </select>
              <button
                type="button"
                onClick={() => handleAddBlock()}
                className="sm:col-span-1 px-2 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                style={{ background: 'var(--color-accent)', color: '#fff' }}
              >
                Add
              </button>
            </div>

            {overlapConflict && (
              <div
                className="p-2.5 rounded-lg text-xs space-y-1.5"
                style={{ background: 'rgba(239,68,68,0.12)', color: '#f87171' }}
              >
                <div>{overlapConflict.message}</div>
                {overlapConflict.suggestions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span style={{ color: 'var(--color-text-secondary)' }}>Open slots:</span>
                    {overlapConflict.suggestions.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => handleAddBlock(s.start_min, s.end_min)}
                        className="px-2 py-0.5 rounded cursor-pointer"
                        style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)' }}
                      >
                        Use {s.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {visibleBlocks.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between px-3 py-2 rounded-lg text-xs"
                  style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono text-[11px] shrink-0" style={{ color: 'var(--color-text-secondary)' }}>
                      {formatMinHHMM(b.start_min)}–{formatMinHHMM(b.end_min)}
                    </span>
                    <span className="truncate font-medium" style={{ color: 'var(--color-text)' }}>
                      {b.title}
                    </span>
                    {b.protected && (
                      <Shield size={12} style={{ color: '#10b981' }} className="shrink-0" />
                    )}
                  </div>
                  <button
                    onClick={async () => {
                      await daypilotApi.deleteBlock(b.id);
                      onRefresh();
                    }}
                    className="p-1 rounded cursor-pointer opacity-60 hover:opacity-100"
                    style={{ color: 'var(--color-text-secondary)' }}
                    title="Remove block"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: Focus Timer + Habits + Commitments + Coach Dock */}
        <div className="xl:col-span-4 space-y-4">
          <FocusTimer focus={data.focus} distractions={data.distractions} onRefresh={onRefresh} />

          {/* Commitments Due */}
          {!officeOnly && data.commitments.length > 0 && (
            <div
              className="rounded-xl p-4 space-y-2"
              style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
            >
              <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                Personal Commitments Due
              </h3>
              {data.commitments.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 text-xs px-2.5 py-2 rounded-lg"
                  style={{ background: 'var(--color-bg)' }}
                >
                  <div>
                    <div className="font-medium" style={{ color: 'var(--color-text)' }}>
                      {c.title}
                    </div>
                    <div className="text-[11px] capitalize" style={{ color: 'var(--color-text-secondary)' }}>
                      {c.category} {c.due_date ? `· ${c.due_date}` : ''}
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      await daypilotApi.updateCommitment(c.id, { status: 'done' });
                      toast.success('Commitment completed');
                      onRefresh();
                    }}
                    className="px-2 py-1 rounded text-[11px] cursor-pointer"
                    style={{ background: 'rgba(16,185,129,0.16)', color: '#10b981' }}
                  >
                    Done
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Daily Anchors / Habits */}
          {!officeOnly && data.habits.length > 0 && (
            <div
              className="rounded-xl p-4 space-y-2.5"
              style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
            >
              <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                Daily Anchors (1-Day Grace Shield)
              </h3>
              {data.habits.map((h) => {
                const st = habitStatusById.get(h.id);
                return (
                  <div
                    key={h.id}
                    className="flex items-center justify-between gap-2 text-xs px-2.5 py-2 rounded-lg"
                    style={{ background: 'var(--color-bg)' }}
                  >
                    <span style={{ color: 'var(--color-text)' }}>{h.title}</span>
                    <div className="flex gap-1">
                      {(['done', 'rest', 'grace'] as HabitLogStatus[]).map((opt) => (
                        <button
                          key={opt}
                          onClick={() => handleHabitLog(h.id, opt)}
                          className="px-2 py-0.5 rounded capitalize cursor-pointer text-[11px]"
                          style={{
                            background: st === opt ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
                            color: st === opt ? '#fff' : 'var(--color-text-secondary)',
                          }}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {coachDock}
        </div>
      </div>

      {/* Office Shutdown / Evening Review Modal */}
      {modal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center px-4"
          style={{ background: 'rgba(0,0,0,0.55)' }}
          onClick={() => setModal(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl p-5 space-y-3"
            style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2">
              <Sparkles size={16} style={{ color: 'var(--color-accent)' }} />
              <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                {modal === 'office' ? '17:30 Office Shutdown Ritual' : '21:00 Evening Review & Wind-Down'}
              </h3>
            </div>
            <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
              {modal === 'office'
                ? 'Close open office loops (generic summary only), transition cleanly to family at 18:00, and protect your evening.'
                : 'Capture today’s wins and one calm carry-over note so your mind rests before 22:30 bedtime.'}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {['Frog Done', 'Slept on Time', 'YT Progress', 'Zero Overwork'].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() =>
                    setWins((prev) =>
                      prev.includes(chip) ? prev : prev ? `${prev}, ${chip}` : chip,
                    )
                  }
                  className="px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer"
                  style={{
                    background: 'var(--color-bg)',
                    color: 'var(--color-text-secondary)',
                    border: '1px solid var(--color-border)',
                  }}
                >
                  + {chip}
                </button>
              ))}
            </div>
            <textarea
              rows={2}
              value={wins}
              onChange={(e) => setWins(e.target.value)}
              placeholder="Today's wins..."
              className="w-full px-3 py-2 rounded-lg text-xs outline-none"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />
            {modal === 'evening' && openTasksToday.length > 0 && (
              <div
                className="rounded-lg p-2.5 space-y-1.5"
                style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
              >
                <div className="text-[11px] font-semibold" style={{ color: 'var(--color-text)' }}>
                  Carry unfinished tasks to tomorrow ({carryTaskIds.size}/{openTasksToday.length})
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {openTasksToday.map((t) => (
                    <label
                      key={t.id}
                      className="flex items-center gap-2 text-xs cursor-pointer"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      <input
                        type="checkbox"
                        checked={carryTaskIds.has(t.id)}
                        onChange={() =>
                          setCarryTaskIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(t.id)) next.delete(t.id);
                            else next.add(t.id);
                            return next;
                          })
                        }
                      />
                      <span className="truncate">{t.title}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            <textarea
              rows={2}
              value={carryNote}
              onChange={(e) => setCarryNote(e.target.value)}
              placeholder="Tomorrow's clean handoff note..."
              className="w-full px-3 py-2 rounded-lg text-xs outline-none"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setModal(null)}
                className="px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}
              >
                Close
              </button>
              <button
                onClick={handleCompleteModal}
                className="px-4 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                style={{ background: 'var(--color-accent)', color: '#fff' }}
              >
                Complete Ritual
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TaskRow({
  task,
  onToggleDone,
  onStartFocus,
  onPostpone,
  onDelete,
}: {
  task: Task;
  onToggleDone: (t: Task) => void;
  onStartFocus: (t: Task) => void;
  onPostpone: (t: Task) => void;
  onDelete: (id: string) => void;
}) {
  const done = task.status === 'done';
  return (
    <div
      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs"
      style={{
        background: 'var(--color-bg)',
        border: '1px solid var(--color-border)',
        opacity: done ? 0.6 : 1,
      }}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <button onClick={() => onToggleDone(task)} className="cursor-pointer shrink-0">
          {done ? (
            <CheckCircle2 size={16} style={{ color: '#10b981' }} />
          ) : (
            <Circle size={16} style={{ color: 'var(--color-text-secondary)' }} />
          )}
        </button>
        <div className="min-w-0">
          <div className={`font-medium truncate ${done ? 'line-through' : ''}`} style={{ color: 'var(--color-text)' }}>
            {task.is_frog && <span className="mr-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400">FROG</span>}
            {task.title}
          </div>
          <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            <span style={{ color: PILLAR_COLORS[task.pillar] }} className="capitalize font-medium">
              {task.pillar}
            </span>
            <span>· {task.estimated_min}m</span>
            {task.postpone_count >= 2 && (
              <span className="text-amber-400">· Postponed {task.postpone_count}×</span>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {!done && (
          <>
            <button
              onClick={() => onStartFocus(task)}
              className="p-1.5 rounded cursor-pointer"
              style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
              title="Start focus timer"
            >
              <Play size={12} />
            </button>
            <button
              onClick={() => onPostpone(task)}
              className="p-1.5 rounded cursor-pointer"
              style={{ color: 'var(--color-text-secondary)' }}
              title="Postpone"
            >
              <Clock size={12} />
            </button>
          </>
        )}
        <button
          onClick={() => onDelete(task.id)}
          className="p-1.5 rounded cursor-pointer"
          style={{ color: 'var(--color-text-secondary)' }}
          title="Delete task"
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  );
}
