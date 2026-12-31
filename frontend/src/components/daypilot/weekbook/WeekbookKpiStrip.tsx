import type { TodayPayload } from '../../../lib/daypilotApi';
import { HydrationCard } from './HydrationCard';
import { SleepKpiCard } from './SleepKpiCard';
import { FocusKpiCard } from './FocusKpiCard';

interface WeekbookKpiStripProps {
  data: TodayPayload;
  selectedDate: string;
  onRefresh: () => void;
}

export function WeekbookKpiStrip({ data, selectedDate, onRefresh }: WeekbookKpiStripProps) {
  const activeTasks = data.tasks.filter((t) => t.status !== 'archived');
  const tasksDone = activeTasks.filter((t) => t.status === 'done').length;
  const tasksTotal = activeTasks.length;

  const activeHabits = data.habits.filter((h) => h.active);
  const habitsDone = new Set(
    data.habit_logs_today
      .filter((l) => l.local_date === selectedDate && l.status === 'done')
      .map((l) => l.habit_id),
  ).size;
  const habitsTotal = activeHabits.length;

  const blocksTotal = data.blocks.length;
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const blocksDone = data.blocks.filter((b) => b.end_min <= nowMin).length;

  const denom = tasksTotal + habitsTotal;
  const pct = denom > 0 ? Math.round(((tasksDone + habitsDone) / denom) * 100) : 0;

  const radius = 26;
  const circ = 2 * Math.PI * radius;
  const offset = circ * (1 - pct / 100);

  const topOpenTask = activeTasks.find((t) => t.status !== 'done') ?? null;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {/* 1. Daily Progress Card */}
      <section className="dp-glass rounded-[20px] p-4 flex items-center gap-4 min-h-[138px]">
        <div className="relative h-16 w-16 shrink-0">
          <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64">
            <circle
              cx="32"
              cy="32"
              r={radius}
              fill="none"
              stroke="var(--color-border)"
              strokeWidth="5.5"
            />
            <circle
              cx="32"
              cy="32"
              r={radius}
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth="5.5"
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={offset}
              className="dp-ring-progress"
            />
          </svg>
          <div
            className="absolute inset-0 flex items-center justify-center text-xs font-bold"
            style={{ color: 'var(--color-text)' }}
          >
            {pct}%
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <h3
            className="text-[10px] font-semibold uppercase tracking-[0.22em]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            Daily progress
          </h3>
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--color-text-secondary)' }}>Tasks</span>
              <span className="font-semibold tabular-nums" style={{ color: 'var(--color-text)' }}>
                {tasksDone}/{tasksTotal}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--color-text-secondary)' }}>Blocks</span>
              <span className="font-semibold tabular-nums" style={{ color: 'var(--color-text)' }}>
                {blocksDone}/{blocksTotal}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--color-text-secondary)' }}>Daily habits</span>
              <span className="font-semibold tabular-nums" style={{ color: 'var(--color-text)' }}>
                {habitsDone}/{habitsTotal}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Hydration */}
      <HydrationCard
        localDate={selectedDate}
        initialGlasses={data.checkin.hydration_glasses ?? 0}
        onUpdated={() => onRefresh()}
      />

      {/* 3. Sleep */}
      <SleepKpiCard sleep={data.sleep} selectedDate={selectedDate} onUpdated={onRefresh} />

      {/* 4. Focus Timer */}
      <FocusKpiCard
        focus={data.focus}
        defaultLabel={topOpenTask?.title ?? 'Deep Focus Sprint'}
        defaultTaskId={topOpenTask?.id ?? null}
        onChanged={onRefresh}
      />
    </div>
  );
}
