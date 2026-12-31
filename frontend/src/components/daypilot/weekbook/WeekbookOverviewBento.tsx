import { useEffect, useMemo, useState } from 'react';
import { Check, Plus, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  type CalendarDayPayload,
  type Task,
  type TodayPayload,
} from '../../../lib/daypilotApi';
import { HabitGardenCard } from './HabitGardenCard';
import { MoodCheckinCard } from './MoodCheckinCard';
import { WeeklyRoutineMatrix } from './WeeklyRoutineMatrix';
import { MorningBriefCard } from './MorningBriefCard';

interface WeekbookOverviewBentoProps {
  data: TodayPayload;
  selectedDate: string;
  todayIso: string;
  onSelectDate: (iso: string) => void;
  onRefresh: () => void;
  onOpenQuickCapture: () => void;
  onOpenDebrief: () => void;
}

const SHORT_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

const CATEGORY_STYLE: Record<string, { label: string; bg: string; color: string }> = {
  office: { label: 'Work', bg: 'rgba(139, 92, 246, 0.22)', color: '#c4b5fd' },
  youtube: { label: 'Creative', bg: 'rgba(34, 211, 238, 0.18)', color: '#67e8f9' },
  life: { label: 'Health', bg: 'rgba(16, 185, 129, 0.2)', color: '#6ee7b7' },
  commitment: { label: 'Personal', bg: 'rgba(245, 158, 11, 0.2)', color: '#fcd34d' },
  anchor: { label: 'Anchor', bg: 'rgba(56, 189, 248, 0.18)', color: '#7dd3fc' },
  buffer: { label: 'Buffer', bg: 'rgba(148, 163, 184, 0.18)', color: '#cbd5e1' },
};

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

function format12h(min: number): string {
  const h24 = Math.floor(min / 60) % 24;
  const m = min % 60;
  const suffix = h24 >= 12 ? 'pm' : 'am';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function formatCompactHours(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function ScheduledWeekSparkline({
  days,
}: {
  days: CalendarDayPayload[];
}) {
  const minutesPerDay = Array.from({ length: 7 }, (_, i) => {
    const day = days[i];
    if (!day) return 0;
    return day.blocks.reduce((acc, b) => acc + Math.max(0, b.end_min - b.start_min), 0);
  });
  const totalMin = minutesPerDay.reduce((a, b) => a + b, 0);
  const maxMin = Math.max(120, ...minutesPerDay);

  const w = 280;
  const h = 76;
  const padX = 14;
  const padY = 12;
  const stepX = (w - padX * 2) / 6;

  const pts = minutesPerDay.map((m, i) => {
    const x = padX + i * stepX;
    const y = h - padY - (m / maxMin) * (h - padY * 2);
    return { x, y };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${h} L ${pts[0].x.toFixed(1)} ${h} Z`;

  return (
    <section className="dp-glass rounded-[20px] p-4">
      <div className="flex items-center justify-between gap-2">
        <h3
          className="text-[10px] font-semibold uppercase tracking-[0.22em]"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          Scheduled this week
        </h3>
        <span
          className="font-editorial italic text-xl leading-none"
          style={{ color: 'var(--color-text)' }}
        >
          {formatCompactHours(totalMin)}
        </span>
      </div>

      <div className="mt-3">
        <svg viewBox={`0 0 ${w} ${h}`} className="h-[78px] w-full overflow-visible" aria-hidden>
          <defs>
            <linearGradient id="wb-week-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.34" />
              <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <path d={areaPath} fill="url(#wb-week-fill)" />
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
              r="3.2"
              fill="var(--color-bg)"
              stroke="var(--color-accent)"
              strokeWidth="2"
            />
          ))}
        </svg>
        <div className="mt-1 grid grid-cols-7 text-center">
          {DAY_LETTERS.map((l, i) => (
            <span
              key={i}
              className="text-[9px] font-medium"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              {l}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

export function WeekbookOverviewBento({
  data,
  selectedDate,
  todayIso,
  onSelectDate,
  onRefresh,
  onOpenQuickCapture,
  onOpenDebrief,
}: WeekbookOverviewBentoProps) {
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [routineNonce, setRoutineNonce] = useState(0);
  const [showBrief, setShowBrief] = useState(false);
  const [weekDays, setWeekDays] = useState<CalendarDayPayload[]>([]);
  const [optimisticBlocks, setOptimisticBlocks] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setOptimisticBlocks({});
  }, [selectedDate, data.blocks]);

  const weekStart = useMemo(() => startOfWeekMon(selectedDate), [selectedDate]);
  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);

  useEffect(() => {
    let active = true;
    daypilotApi
      .getCalendar(weekStart, weekEnd)
      .then((res) => {
        if (active) setWeekDays(res.days);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [weekStart, weekEnd, data.blocks.length]);

  const weekStrip = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const iso = addDays(weekStart, i);
      return {
        iso,
        label: SHORT_DAYS[i],
        dayNum: Number(iso.slice(8, 10)),
        isSelected: iso === selectedDate,
        isToday: iso === todayIso,
      };
    });
  }, [weekStart, selectedDate, todayIso]);

  const monthYearLabel = useMemo(() => {
    const d = new Date(`${selectedDate}T12:00:00`);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  }, [selectedDate]);

  const selectedDayHeading = useMemo(() => {
    const d = new Date(`${selectedDate}T12:00:00`);
    if (Number.isNaN(d.getTime())) return selectedDate;
    return `${d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase()} ${d.getDate()}`;
  }, [selectedDate]);

  const taskById = useMemo(() => {
    const map = new Map<string, Task>();
    for (const t of data.tasks) map.set(t.id, t);
    return map;
  }, [data.tasks]);

  const habitByTitle = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of data.habits) map.set(h.title.trim().toLowerCase(), h.id);
    return map;
  }, [data.habits]);

  const doneHabitIds = useMemo(
    () =>
      new Set(
        data.habit_logs_today
          .filter((l) => l.local_date === selectedDate && l.status === 'done')
          .map((l) => l.habit_id),
      ),
    [data.habit_logs_today, selectedDate],
  );

  const planRows = useMemo(() => {
    const linkedTaskIds = new Set<string>();
    const rows: Array<{
      id: string;
      blockId: string | null;
      habitId: string | null;
      timeLabel: string;
      title: string;
      category: string;
      done: boolean;
      task: Task | null;
    }> = [];

    const sortedBlocks = [...data.blocks].sort((a, b) => a.start_min - b.start_min);
    for (const b of sortedBlocks) {
      const linked = b.task_id ? (taskById.get(b.task_id) ?? null) : null;
      if (linked) linkedTaskIds.add(linked.id);
      const matchedHabitId = habitByTitle.get(b.title.trim().toLowerCase()) ?? null;
      const isDone = linked
        ? linked.status === 'done'
        : matchedHabitId
          ? doneHabitIds.has(matchedHabitId)
          : b.id in optimisticBlocks
            ? optimisticBlocks[b.id]
            : Boolean(b.completed);
      rows.push({
        id: `blk:${b.id}`,
        blockId: b.id,
        habitId: matchedHabitId,
        timeLabel: format12h(b.start_min),
        title: b.title,
        category: b.category,
        done: isDone,
        task: linked,
      });
    }

    for (const t of data.tasks) {
      if (t.status === 'archived' || linkedTaskIds.has(t.id)) continue;
      rows.push({
        id: `tsk:${t.id}`,
        blockId: null,
        habitId: null,
        timeLabel: t.priority_tier === 'frog' ? 'Top' : 'Task',
        title: t.title,
        category: t.pillar,
        done: t.status === 'done',
        task: t,
      });
    }
    return rows;
  }, [data.blocks, data.tasks, taskById, habitByTitle, doneHabitIds, optimisticBlocks]);

  const toggleRow = async (row: (typeof planRows)[number]) => {
    if (row.task) {
      setBusyTaskId(row.id);
      try {
        await daypilotApi.updateTask(row.task.id, {
          status: row.task.status === 'done' ? 'todo' : 'done',
        });
        onRefresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not update task');
      } finally {
        setBusyTaskId(null);
      }
      return;
    }

    if (row.habitId) {
      setBusyTaskId(row.id);
      try {
        if (row.done) {
          await daypilotApi.deleteHabitLog(row.habitId, selectedDate);
        } else {
          await daypilotApi.logHabit(row.habitId, selectedDate, 'done');
        }
        if (row.blockId) {
          await daypilotApi.updateBlock(row.blockId, { completed: !row.done }).catch(() => undefined);
        }
        setRoutineNonce((n) => n + 1);
        onRefresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not update habit');
      } finally {
        setBusyTaskId(null);
      }
      return;
    }

    if (row.blockId) {
      const nextDone = !row.done;
      setBusyTaskId(row.id);
      setOptimisticBlocks((prev) => ({ ...prev, [row.blockId!]: nextDone }));
      try {
        await daypilotApi.updateBlock(row.blockId, { completed: nextDone });
        onRefresh();
      } catch (err) {
        setOptimisticBlocks((prev) => {
          const copy = { ...prev };
          delete copy[row.blockId!];
          return copy;
        });
        toast.error(err instanceof Error ? err.message : 'Could not update block');
      } finally {
        setBusyTaskId(null);
      }
    }
  };

  return (
    <div className="space-y-4">
      {showBrief && (
        <MorningBriefCard
          refreshKey={`${selectedDate}:${data.tasks.length}:${data.blocks.length}`}
          onFocusStarted={onRefresh}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column: TODAY'S PLAN */}
        <section className="lg:col-span-4 dp-glass rounded-[20px] p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3
              className="text-[10px] font-semibold uppercase tracking-[0.22em]"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              Today&apos;s plan
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowBrief((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium cursor-pointer transition"
                style={{
                  background: showBrief ? 'var(--color-accent-subtle)' : 'transparent',
                  border: '1px solid var(--color-border)',
                  color: showBrief ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                }}
              >
                <Sparkles size={10} /> Brief
              </button>
              <button
                type="button"
                onClick={onOpenQuickCapture}
                aria-label="Add task or block"
                className="flex h-6 w-6 items-center justify-center rounded-full cursor-pointer"
                style={{
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-accent)',
                }}
              >
                <Plus size={13} />
              </button>
            </div>
          </div>

          {/* 7-Day Mini Pill Strip */}
          <div className="flex items-center justify-between gap-1">
            {weekStrip.map((d) => (
              <button
                key={d.iso}
                type="button"
                onClick={() => onSelectDate(d.iso)}
                className="flex flex-1 flex-col items-center rounded-xl py-1.5 px-0.5 transition cursor-pointer"
                style={{
                  background: d.isSelected
                    ? 'var(--color-accent)'
                    : d.isToday
                      ? 'var(--color-accent-subtle)'
                      : 'transparent',
                  color: d.isSelected ? 'var(--color-on-accent)' : 'var(--color-text)',
                }}
              >
                <span
                  className="text-[9px] font-semibold tracking-wider"
                  style={{
                    color: d.isSelected
                      ? 'var(--color-on-accent)'
                      : 'var(--color-text-tertiary)',
                  }}
                >
                  {d.label}
                </span>
                <span className="text-xs font-bold mt-0.5 tabular-nums">{d.dayNum}</span>
              </button>
            ))}
            <span
              className="hidden sm:block pl-1 text-[10px] leading-tight text-right shrink-0"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              {monthYearLabel}
            </span>
          </div>

          <div
            className="text-[10px] font-semibold uppercase tracking-[0.2em] pt-0.5"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            {selectedDayHeading}
          </div>

          {/* Chronological Checklist */}
          {planRows.length === 0 ? (
            <div className="py-6 text-center space-y-2">
              <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                Your day is wide open. Press <strong>+</strong> or ask DayPilot above to plan it.
              </p>
            </div>
          ) : (
            <ul className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
              {planRows.map((row) => {
                const badge = CATEGORY_STYLE[row.category] ?? CATEGORY_STYLE.life;
                return (
                  <li
                    key={row.id}
                    className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition hover:bg-white/[0.03]"
                  >
                    <span
                      className="w-14 shrink-0 text-[11px] tabular-nums"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      {row.timeLabel}
                    </span>
                    <span
                      className={`min-w-0 flex-1 truncate text-xs font-medium ${row.done ? 'line-through opacity-55' : ''}`}
                      style={{ color: 'var(--color-text)' }}
                      title={row.title}
                    >
                      {row.title}
                    </span>
                    <span
                      className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
                      style={{ background: badge.bg, color: badge.color }}
                    >
                      {badge.label}
                    </span>
                    <button
                      type="button"
                      disabled={busyTaskId === row.id}
                      aria-pressed={row.done}
                      aria-label={`Mark ${row.title} ${row.done ? 'incomplete' : 'done'}`}
                      onClick={() => void toggleRow(row)}
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full cursor-pointer transition hover:scale-110"
                      style={{
                        background: row.done ? 'var(--color-accent)' : 'transparent',
                        color: row.done ? 'var(--color-on-accent)' : 'transparent',
                        border: `1.5px solid ${row.done ? 'var(--color-accent)' : 'var(--color-border)'}`,
                      }}
                    >
                      <Check size={11} strokeWidth={3.2} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {data.rollover.length > 0 && (
            <div
              className="pt-2 flex items-center justify-between text-[11px]"
              style={{
                borderTop: '1px solid var(--color-border)',
                color: 'var(--color-text-secondary)',
              }}
            >
              <span>{data.rollover.length} rollover task(s) from earlier</span>
              <button
                type="button"
                onClick={onOpenDebrief}
                className="font-medium cursor-pointer"
                style={{ color: 'var(--color-accent)' }}
              >
                Review
              </button>
            </div>
          )}
        </section>

        {/* Center Column: HABIT GARDEN + DAILY CHECK-IN */}
        <div className="lg:col-span-4 space-y-4">
          <HabitGardenCard
            localDate={selectedDate}
            habits={data.habits}
            habitLogsToday={data.habit_logs_today}
            onChanged={() => {
              setRoutineNonce((n) => n + 1);
              onRefresh();
            }}
          />
          <MoodCheckinCard
            localDate={selectedDate}
            initialMood={data.checkin.mood ?? null}
            onUpdated={() => onRefresh()}
          />
        </div>

        {/* Right Column: ROUTINES + SCHEDULED THIS WEEK */}
        <div className="lg:col-span-4 space-y-4">
          <WeeklyRoutineMatrix
            selectedDate={selectedDate}
            refreshNonce={routineNonce}
            onChanged={onRefresh}
          />
          <ScheduledWeekSparkline days={weekDays} />
        </div>
      </div>
    </div>
  );
}
