import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  type CalendarDayPayload,
  type Goal,
  type TodayPayload,
} from '../../../lib/daypilotApi';
import { WeeklyRoutineMatrix } from './WeeklyRoutineMatrix';

interface SanctuaryWeeklyInsightsPageProps {
  todayData: TodayPayload;
  selectedDate: string;
  onOpenDetailedInsights: () => void;
  onRefresh: () => void;
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function startOfWeekMon(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d.toISOString().slice(0, 10);
}

function addDays(dateStr: string, delta: number): string {
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + delta);
  return d.toISOString().slice(0, 10);
}

function formatHoursShort(min: number): string {
  if (min <= 0) return '0m';
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function SanctuaryWeeklyInsightsView({
  days,
  goals,
  hydrationGlasses,
  selectedDate,
  onIncrementGoal,
  onOpenDetailedInsights,
  onRefresh,
}: {
  days: CalendarDayPayload[];
  goals: Goal[];
  hydrationGlasses: number;
  selectedDate: string;
  onIncrementGoal: (g: Goal) => void;
  onOpenDetailedInsights: () => void;
  onRefresh: () => void;
}) {
  const minutesPerDay = Array.from({ length: 7 }, (_, i) => {
    const d = days[i];
    if (!d) return 0;
    return d.blocks.reduce((acc, b) => acc + Math.max(0, b.end_min - b.start_min), 0);
  });
  const totalMin = minutesPerDay.reduce((a, b) => a + b, 0);
  const maxMin = Math.max(120, ...minutesPerDay);

  let itemsTotal = 0;
  let itemsDone = 0;
  const areaMin = { Creative: 0, Work: 0, Health: 0, Personal: 0 };

  for (const d of days) {
    itemsTotal += d.stats.tasks_total;
    itemsDone += d.stats.tasks_done;
    for (const b of d.blocks) {
      if (!b.task_id) {
        itemsTotal += 1;
        if (b.completed) itemsDone += 1;
      }
      const dur = Math.max(0, b.end_min - b.start_min);
      if (b.category === 'youtube') areaMin.Creative += dur;
      else if (b.category === 'office') areaMin.Work += dur;
      else if (b.category === 'life' || b.category === 'anchor') areaMin.Health += dur;
      else areaMin.Personal += dur;
    }
  }

  const pct = itemsTotal > 0 ? Math.round((itemsDone / itemsTotal) * 100) : 0;
  const areaRows: Array<{ label: string; min: number; color: string }> = [
    { label: 'Creative', min: areaMin.Creative, color: '#22d3ee' },
    { label: 'Work', min: areaMin.Work, color: '#a78bfa' },
    { label: 'Health', min: areaMin.Health, color: '#34d399' },
    { label: 'Personal', min: areaMin.Personal, color: '#f59e0b' },
  ];
  const topArea = [...areaRows].sort((a, b) => b.min - a.min)[0];

  // SVG area chart points
  const w = 360;
  const h = 110;
  const padX = 20;
  const padY = 14;
  const stepX = (w - padX * 2) / 6;
  const pts = minutesPerDay.map((m, i) => ({
    x: padX + i * stepX,
    y: h - padY - (m / maxMin) * (h - padY * 2),
  }));
  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${h} L ${pts[0].x.toFixed(1)} ${h} Z`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pt-1">
        <div>
          <h1
            className="font-editorial text-4xl sm:text-5xl font-normal tracking-tight leading-none"
            style={{ color: 'var(--color-text)' }}
          >
            Weekly{' '}
            <em className="italic" style={{ color: 'var(--color-accent)' }}>
              insights
            </em>
          </h1>
          <div
            className="mt-2 text-[10px] font-semibold uppercase tracking-[0.24em]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            WEEK OF {selectedDate}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenDetailedInsights}
          className="dp-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium cursor-pointer"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          <BarChart3 size={13} /> Detailed Analytics
        </button>
      </div>

      {/* 2x2 Glass Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Top-Left: THIS WEEK + SCHEDULED TIME BY DAY */}
        <section className="dp-glass rounded-[22px] p-6 space-y-5">
          <div>
            <div
              className="text-[10px] font-semibold uppercase tracking-[0.22em]"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              This week
            </div>
            <div className="mt-2 flex items-baseline gap-3">
              <span
                className="font-editorial italic text-5xl leading-none"
                style={{ color: 'var(--color-text)' }}
              >
                {pct}%
              </span>
              <span className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                {itemsDone} of {itemsTotal} tasks &amp; blocks done
              </span>
            </div>
          </div>

          <div>
            <div
              className="text-[10px] font-semibold uppercase tracking-[0.22em] mb-2"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              Scheduled time by day
            </div>
            <svg viewBox={`0 0 ${w} ${h}`} className="h-[115px] w-full overflow-visible" aria-hidden>
              <defs>
                <linearGradient id="wb-ins-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              <path d={areaPath} fill="url(#wb-ins-fill)" />
              <path
                d={linePath}
                fill="none"
                stroke="var(--color-accent)"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {pts.map((p, i) => (
                <circle
                  key={i}
                  cx={p.x}
                  cy={p.y}
                  r="3.5"
                  fill="var(--color-bg)"
                  stroke="var(--color-accent)"
                  strokeWidth="2"
                />
              ))}
            </svg>
            <div className="mt-2 grid grid-cols-7 text-center">
              {DAY_NAMES.map((name, i) => (
                <div key={name} className="leading-tight">
                  <div className="text-[10px] font-medium" style={{ color: 'var(--color-text-tertiary)' }}>
                    {name}
                  </div>
                  <div className="text-[10px] mt-0.5 tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                    {formatHoursShort(minutesPerDay[i])}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Top-Right: TIME BY AREA */}
        <section className="dp-glass rounded-[22px] p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div
                className="text-[10px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                Time by area
              </div>
              <span className="text-xs font-medium tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                {formatHoursShort(totalMin)} scheduled
              </span>
            </div>

            <div className="space-y-4">
              {areaRows.map((row) => {
                const widthPct = totalMin > 0 ? Math.max(4, Math.round((row.min / totalMin) * 100)) : 4;
                return (
                  <div key={row.label} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium" style={{ color: 'var(--color-text)' }}>
                        {row.label}
                      </span>
                      <span className="tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                        {formatHoursShort(row.min)}
                      </span>
                    </div>
                    <div
                      className="h-2 w-full rounded-full overflow-hidden"
                      style={{ background: 'var(--color-border)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${row.min > 0 ? widthPct : 0}%`,
                          background: row.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
            {topArea && topArea.min > 0
              ? `${topArea.label} is taking the most room this week. Hydration is ${hydrationGlasses}/8 glasses today.`
              : `No time blocks scheduled yet this week. Hydration is ${hydrationGlasses}/8 glasses today.`}
          </p>
        </section>

        {/* Bottom-Left: ROUTINES */}
        <WeeklyRoutineMatrix selectedDate={selectedDate} onChanged={onRefresh} />

        {/* Bottom-Right: WEEKLY GOALS */}
        <section className="dp-glass rounded-[22px] p-5 space-y-3.5">
          <div
            className="text-[10px] font-semibold uppercase tracking-[0.22em]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            Weekly goals
          </div>
          {goals.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
              Add goals in the Goals &amp; routines tab to track weekly momentum here.
            </p>
          ) : (
            <div className="space-y-3.5">
              {goals.slice(0, 5).map((g) => {
                const target = Math.max(1, g.metric_target || 1);
                const current = Math.min(target, g.metric_current || 0);
                const gPct = Math.round((current / target) * 100);
                return (
                  <div key={g.id} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium" style={{ color: 'var(--color-text)' }}>
                        {g.title}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                          {current}/{target}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increment ${g.title}`}
                          onClick={() => onIncrementGoal(g)}
                          className="flex h-5 w-5 items-center justify-center rounded-full cursor-pointer"
                          style={{
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-accent)',
                          }}
                        >
                          <Plus size={11} />
                        </button>
                      </div>
                    </div>
                    <div
                      className="h-1.5 w-full rounded-full overflow-hidden"
                      style={{ background: 'var(--color-border)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${gPct}%`,
                          background: 'var(--color-accent)',
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export function SanctuaryWeeklyInsightsPage({
  todayData,
  selectedDate,
  onOpenDetailedInsights,
  onRefresh,
}: SanctuaryWeeklyInsightsPageProps) {
  const [days, setDays] = useState<CalendarDayPayload[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);

  const weekStart = useMemo(() => startOfWeekMon(selectedDate), [selectedDate]);
  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);

  const load = useCallback(async () => {
    try {
      const [cal, g] = await Promise.all([
        daypilotApi.getCalendar(weekStart, weekEnd),
        daypilotApi.getGoals(),
      ]);
      setDays(cal.days);
      setGoals(g.goals);
    } catch {
      // ignore
    }
  }, [weekStart, weekEnd]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleIncrementGoal = async (g: Goal) => {
    const next = Math.min(Math.max(1, g.metric_target || 1), (g.metric_current || 0) + 1);
    try {
      await daypilotApi.updateGoal(g.id, { metric_current: next });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update goal');
    }
  };

  return (
    <SanctuaryWeeklyInsightsView
      days={days}
      goals={goals}
      hydrationGlasses={todayData.checkin.hydration_glasses ?? 0}
      selectedDate={selectedDate}
      onIncrementGoal={(g) => void handleIncrementGoal(g)}
      onOpenDetailedInsights={onOpenDetailedInsights}
      onRefresh={onRefresh}
    />
  );
}
