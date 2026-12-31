import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Loader2,
} from 'lucide-react';
import {
  daypilotApi,
  type CalendarDayPayload,
  type DailyCheckin,
  type MoodLevel,
  type Task,
} from '../../../lib/daypilotApi';

interface JournalCalendarViewProps {
  selectedDate: string;
  todayIso: string;
  currentCheckin?: DailyCheckin;
  onSelectDate: (iso: string) => void;
  onOpenDateEditor: (iso: string) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const MOOD_GLYPH: Record<MoodLevel, string> = {
  rough: '😣',
  low: '😕',
  okay: '😐',
  good: '🙂',
  great: '😄',
};

function monthKeyFromIso(iso: string): string {
  return iso.slice(0, 7); // YYYY-MM
}

function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, (m - 1) + delta, 1, 12, 0, 0);
  const ny = d.getFullYear();
  const nm = String(d.getMonth() + 1).padStart(2, '0');
  return `${ny}-${nm}`;
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1, 1, 12, 0, 0);
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function buildMonthGrid(monthKey: string): Array<{ iso: string; inMonth: boolean; dayNum: number }> {
  const [y, m] = monthKey.split('-').map(Number);
  const first = new Date(y, m - 1, 1, 12, 0, 0);
  const last = new Date(y, m, 0, 12, 0, 0);
  // Monday = 0 ... Sunday = 6
  const startOffset = (first.getDay() + 6) % 7;
  const totalDays = last.getDate();
  const cells: Array<{ iso: string; inMonth: boolean; dayNum: number }> = [];

  for (let i = startOffset - 1; i >= 0; i--) {
    const d = new Date(y, m - 1, -i, 12, 0, 0);
    cells.push({
      iso: d.toISOString().slice(0, 10),
      inMonth: false,
      dayNum: d.getDate(),
    });
  }
  for (let day = 1; day <= totalDays; day++) {
    const d = new Date(y, m - 1, day, 12, 0, 0);
    cells.push({
      iso: d.toISOString().slice(0, 10),
      inMonth: true,
      dayNum: day,
    });
  }
  while (cells.length % 7 !== 0) {
    const nextIdx = cells.length - startOffset - totalDays + 1;
    const d = new Date(y, m, nextIdx, 12, 0, 0);
    cells.push({
      iso: d.toISOString().slice(0, 10),
      inMonth: false,
      dayNum: d.getDate(),
    });
  }
  return cells;
}

function isMustDo(t: Task): boolean {
  return t.is_frog || t.priority_tier === 'frog' || t.priority_tier === 'core';
}

function hasJournalContent(c?: DailyCheckin): boolean {
  if (!c) return false;
  return Boolean(
    c.main_outcome.trim() ||
      c.why.trim() ||
      c.evening_wins.trim() ||
      c.evening_carry_note.trim() ||
      c.mood,
  );
}

export function JournalCalendarView({
  selectedDate,
  todayIso,
  currentCheckin,
  onSelectDate,
  onOpenDateEditor,
}: JournalCalendarViewProps) {
  const [monthKey, setMonthKey] = useState(() => monthKeyFromIso(selectedDate));
  const [daysByDate, setDaysByDate] = useState<Record<string, CalendarDayPayload>>({});
  const [checkinsByDate, setCheckinsByDate] = useState<Record<string, DailyCheckin>>({});
  const [loading, setLoading] = useState(false);

  const cells = useMemo(() => buildMonthGrid(monthKey), [monthKey]);
  const gridStart = cells[0]?.iso ?? `${monthKey}-01`;
  const gridEnd = cells[cells.length - 1]?.iso ?? `${monthKey}-28`;

  const loadMonthData = useCallback(async () => {
    setLoading(true);
    try {
      const [calRes, checkinsRes] = await Promise.all([
        daypilotApi.getCalendar(gridStart, gridEnd).catch(() => null),
        daypilotApi.getCheckins().catch(() => null),
      ]);
      if (calRes?.days) {
        const map: Record<string, CalendarDayPayload> = {};
        for (const d of calRes.days) {
          map[d.local_date] = d;
        }
        setDaysByDate(map);
      }
      const cMap: Record<string, DailyCheckin> = {};
      if (checkinsRes?.checkins) {
        for (const c of checkinsRes.checkins) {
          cMap[c.local_date] = c;
        }
      }
      if (currentCheckin) {
        cMap[currentCheckin.local_date] = currentCheckin;
      }
      setCheckinsByDate(cMap);
    } finally {
      setLoading(false);
    }
  }, [gridStart, gridEnd, currentCheckin]);

  useEffect(() => {
    void loadMonthData();
  }, [loadMonthData]);

  // Keep currentCheckin synced immediately
  useEffect(() => {
    if (!currentCheckin) return;
    setCheckinsByDate((prev) => ({
      ...prev,
      [currentCheckin.local_date]: currentCheckin,
    }));
  }, [currentCheckin]);

  const selectedDayPayload = daysByDate[selectedDate];
  const selectedCheckin = checkinsByDate[selectedDate];
  const selectedTasks = useMemo(
    () => (selectedDayPayload?.tasks ?? []).filter((t) => t.status !== 'archived'),
    [selectedDayPayload],
  );
  const selectedMust = selectedTasks.filter(isMustDo).slice(0, 3);
  const selectedOther = selectedTasks.filter(
    (t) => !selectedMust.some((m) => m.id === t.id),
  );

  // Build chronological list of all dates that have journal content or tasks
  const allDatesWithContent = useMemo(() => {
    const dateSet = new Set<string>();
    for (const [dt, c] of Object.entries(checkinsByDate)) {
      if (hasJournalContent(c)) dateSet.add(dt);
    }
    for (const [dt, d] of Object.entries(daysByDate)) {
      if (d.tasks.length > 0) dateSet.add(dt);
    }
    return Array.from(dateSet).sort((a, b) => b.localeCompare(a));
  }, [checkinsByDate, daysByDate]);

  return (
    <div className="space-y-5">
      {/* Month Calendar Card */}
      <section className="dp-glass rounded-[24px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CalendarIcon size={15} style={{ color: 'var(--color-accent)' }} />
            <h2
              className="font-editorial text-2xl font-normal tracking-tight"
              style={{ color: 'var(--color-text)' }}
            >
              {formatMonthLabel(monthKey)}
            </h2>
            {loading && (
              <Loader2
                size={13}
                className="animate-spin"
                style={{ color: 'var(--color-text-tertiary)' }}
              />
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setMonthKey((m) => shiftMonth(m, -1))}
              className="dp-glass flex h-8 w-8 items-center justify-center rounded-full cursor-pointer"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setMonthKey(monthKeyFromIso(todayIso));
                onSelectDate(todayIso);
              }}
              className="dp-glass rounded-full px-3 py-1.5 text-xs font-medium cursor-pointer"
              style={{ color: 'var(--color-accent)' }}
            >
              This month
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setMonthKey((m) => shiftMonth(m, 1))}
              className="dp-glass flex h-8 w-8 items-center justify-center rounded-full cursor-pointer"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>

        {/* Weekday Headers */}
        <div className="grid grid-cols-7 gap-1.5 text-center">
          {WEEKDAYS.map((w) => (
            <div
              key={w}
              className="text-[10px] font-semibold uppercase tracking-[0.18em] py-1"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              {w}
            </div>
          ))}
        </div>

        {/* 7-Column Calendar Cells */}
        <div className="grid grid-cols-7 gap-1.5">
          {cells.map((cell) => {
            const dayData = daysByDate[cell.iso];
            const checkin = checkinsByDate[cell.iso];
            const tasks = (dayData?.tasks ?? []).filter((t) => t.status !== 'archived');
            const doneCount = tasks.filter((t) => t.status === 'done').length;
            const hasJournal = hasJournalContent(checkin);
            const isSelected = cell.iso === selectedDate;
            const isToday = cell.iso === todayIso;
            const snippet =
              checkin?.main_outcome.trim() ||
              checkin?.why.trim() ||
              tasks[0]?.title ||
              '';

            return (
              <button
                key={cell.iso}
                type="button"
                onClick={() => {
                  onSelectDate(cell.iso);
                  if (!cell.inMonth) setMonthKey(monthKeyFromIso(cell.iso));
                }}
                className="flex min-h-[60px] sm:min-h-[82px] flex-col items-start justify-between rounded-xl sm:rounded-2xl p-1.5 sm:p-2 text-left transition cursor-pointer"
                style={{
                  background: isSelected
                    ? 'color-mix(in srgb, var(--color-accent) 16%, var(--color-bg))'
                    : hasJournal || tasks.length > 0
                      ? 'color-mix(in srgb, var(--color-bg) 82%, transparent)'
                      : 'color-mix(in srgb, var(--color-bg) 42%, transparent)',
                  border: `1px solid ${
                    isSelected
                      ? 'var(--color-accent)'
                      : isToday
                        ? 'color-mix(in srgb, var(--color-accent) 55%, var(--color-border))'
                        : 'var(--color-border)'
                  }`,
                  opacity: cell.inMonth ? 1 : 0.45,
                }}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span
                    className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[11px] font-semibold"
                    style={{
                      background: isToday ? 'var(--color-accent)' : 'transparent',
                      color: isToday
                        ? 'var(--color-on-accent)'
                        : isSelected
                          ? 'var(--color-accent)'
                          : 'var(--color-text)',
                    }}
                  >
                    {cell.dayNum}
                  </span>
                  <div className="flex items-center gap-1">
                    {checkin?.mood && (
                      <span className="text-xs leading-none" title={`Mood: ${checkin.mood}`}>
                        {MOOD_GLYPH[checkin.mood]}
                      </span>
                    )}
                    {tasks.length > 0 && (
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[9px] font-semibold tabular-nums"
                        style={{
                          background:
                            doneCount === tasks.length
                              ? 'rgba(16, 185, 129, 0.2)'
                              : 'var(--color-accent-subtle)',
                          color:
                            doneCount === tasks.length
                              ? '#34d399'
                              : 'var(--color-accent)',
                        }}
                      >
                        {doneCount}/{tasks.length}
                      </span>
                    )}
                  </div>
                </div>

                {snippet ? (
                  <p
                    className="mt-1 w-full text-[10px] leading-snug line-clamp-2"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {snippet}
                  </p>
                ) : (
                  <span className="mt-1 text-[9px]" style={{ color: 'var(--color-text-tertiary)' }}>
                    &nbsp;
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Bottom 2-column detail: Selected Day Content + All Dates Archive */}
      <div className="grid gap-5 lg:grid-cols-12 items-start">
        {/* Selected Date Full Content */}
        <section className="dp-glass rounded-[24px] p-5 space-y-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div
                className="text-[10px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: 'var(--color-accent)' }}
              >
                Selected date
              </div>
              <h3
                className="font-editorial mt-0.5 text-2xl font-normal"
                style={{ color: 'var(--color-text)' }}
              >
                {selectedDate}
                {selectedCheckin?.mood ? ` · ${MOOD_GLYPH[selectedCheckin.mood]}` : ''}
              </h3>
            </div>

            <button
              type="button"
              onClick={() => onOpenDateEditor(selectedDate)}
              className="inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold cursor-pointer transition"
              style={{
                background: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
              }}
            >
              <Edit3 size={12} /> Open &amp; Edit Day
            </button>
          </div>

          {/* Tasks Summary */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div
              className="rounded-2xl p-3.5 space-y-2"
              style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
            >
              <div
                className="text-[10px] font-semibold uppercase tracking-[0.2em]"
                style={{ color: 'var(--color-accent)' }}
              >
                Top 3 Must-Do ({selectedMust.filter((t) => t.status === 'done').length}/3)
              </div>
              {selectedMust.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                  No must-do tasks recorded.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {selectedMust.map((t, i) => (
                    <li key={t.id} className="flex items-center gap-2 text-xs">
                      <span
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold"
                        style={{
                          background:
                            t.status === 'done'
                              ? 'var(--color-accent)'
                              : 'var(--color-accent-subtle)',
                          color:
                            t.status === 'done'
                              ? 'var(--color-on-accent)'
                              : 'var(--color-accent)',
                        }}
                      >
                        {t.status === 'done' ? <Check size={9} strokeWidth={3.5} /> : i + 1}
                      </span>
                      <span
                        className="truncate"
                        style={{
                          color:
                            t.status === 'done'
                              ? 'var(--color-text-tertiary)'
                              : 'var(--color-text)',
                          textDecoration: t.status === 'done' ? 'line-through' : 'none',
                        }}
                      >
                        {t.title}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div
              className="rounded-2xl p-3.5 space-y-2"
              style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
            >
              <div
                className="text-[10px] font-semibold uppercase tracking-[0.2em]"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                Other tasks ({selectedOther.filter((t) => t.status === 'done').length}/
                {selectedOther.length})
              </div>
              {selectedOther.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                  No other tasks for this date.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {selectedOther.map((t) => (
                    <li key={t.id} className="flex items-center gap-2 text-xs">
                      <span
                        className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full"
                        style={{
                          background:
                            t.status === 'done' ? 'var(--color-accent)' : 'transparent',
                          color:
                            t.status === 'done' ? 'var(--color-on-accent)' : 'transparent',
                          border: `1px solid ${
                            t.status === 'done' ? 'var(--color-accent)' : 'var(--color-border)'
                          }`,
                        }}
                      >
                        <Check size={8} strokeWidth={3.5} />
                      </span>
                      <span
                        className="truncate"
                        style={{
                          color:
                            t.status === 'done'
                              ? 'var(--color-text-tertiary)'
                              : 'var(--color-text)',
                          textDecoration: t.status === 'done' ? 'line-through' : 'none',
                        }}
                      >
                        {t.title}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Journal Note Content */}
          <div
            className="rounded-2xl p-4 space-y-3"
            style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
          >
            <div className="flex items-center gap-1.5">
              <BookOpen size={12} style={{ color: 'var(--color-accent)' }} />
              <span
                className="text-[10px] font-semibold uppercase tracking-[0.2em]"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                Journal entry
              </span>
            </div>

            {hasJournalContent(selectedCheckin) ? (
              <div className="space-y-2.5 text-xs">
                {selectedCheckin?.main_outcome.trim() && (
                  <div>
                    <div
                      className="text-[10px] uppercase tracking-wider"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      Main focus
                    </div>
                    <p className="mt-0.5 font-medium" style={{ color: 'var(--color-text)' }}>
                      {selectedCheckin.main_outcome}
                    </p>
                  </div>
                )}
                {selectedCheckin?.why.trim() && (
                  <div>
                    <div
                      className="text-[10px] uppercase tracking-wider"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      Daily journal
                    </div>
                    <p
                      className="mt-0.5 whitespace-pre-wrap leading-relaxed"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {selectedCheckin.why}
                    </p>
                  </div>
                )}
                {selectedCheckin?.evening_wins.trim() && (
                  <div>
                    <div
                      className="text-[10px] uppercase tracking-wider"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      Wins &amp; highlights
                    </div>
                    <p
                      className="mt-0.5 whitespace-pre-wrap"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {selectedCheckin.evening_wins}
                    </p>
                  </div>
                )}
                {selectedCheckin?.evening_carry_note.trim() && (
                  <div>
                    <div
                      className="text-[10px] uppercase tracking-wider"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      Carry forward
                    </div>
                    <p
                      className="mt-0.5 whitespace-pre-wrap"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {selectedCheckin.evening_carry_note}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                No journal entry written for {selectedDate} yet. Click{' '}
                <strong>Open &amp; Edit Day</strong> to write one.
              </p>
            )}
          </div>
        </section>

        {/* All Dates With Entries Archive */}
        <section className="dp-glass rounded-[24px] p-5 space-y-3 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <h3
              className="text-[10px] font-semibold uppercase tracking-[0.22em]"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              All dates with entries
            </h3>
            <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              {allDatesWithContent.length} days
            </span>
          </div>

          {allDatesWithContent.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
              As you add tasks and journal entries across days, every date will appear here for quick browsing.
            </p>
          ) : (
            <div className="max-h-[380px] space-y-2 overflow-y-auto pr-1">
              {allDatesWithContent.map((dt) => {
                const c = checkinsByDate[dt];
                const d = daysByDate[dt];
                const active = dt === selectedDate;
                const taskCount = (d?.tasks ?? []).filter((t) => t.status !== 'archived').length;
                const doneCount = (d?.tasks ?? []).filter((t) => t.status === 'done').length;
                const preview =
                  c?.main_outcome.trim() ||
                  c?.why.trim() ||
                  c?.evening_wins.trim() ||
                  d?.tasks[0]?.title ||
                  'Logged entry';

                return (
                  <button
                    key={dt}
                    type="button"
                    onClick={() => {
                      onSelectDate(dt);
                      setMonthKey(monthKeyFromIso(dt));
                    }}
                    className="w-full rounded-2xl px-3.5 py-2.5 text-left transition cursor-pointer"
                    style={{
                      background: active
                        ? 'color-mix(in srgb, var(--color-accent) 14%, var(--color-bg))'
                        : 'var(--color-bg)',
                      border: `1px solid ${active ? 'var(--color-accent)' : 'var(--color-border)'}`,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-xs font-semibold tabular-nums"
                        style={{ color: active ? 'var(--color-accent)' : 'var(--color-text)' }}
                      >
                        {dt}
                        {c?.mood ? ` ${MOOD_GLYPH[c.mood]}` : ''}
                      </span>
                      {taskCount > 0 && (
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                          style={{
                            background: 'var(--color-accent-subtle)',
                            color: 'var(--color-accent)',
                          }}
                        >
                          {doneCount}/{taskCount} tasks
                        </span>
                      )}
                    </div>
                    <p
                      className="mt-1 truncate text-[11px]"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {preview}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
