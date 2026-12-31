import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  type DailyCheckin,
  type MoodLevel,
  type Pillar,
  type Task,
  type TodayPayload,
} from '../../../lib/daypilotApi';
import { JournalCalendarView } from './JournalCalendarView';

interface SanctuaryJournalPageProps {
  todayData: TodayPayload;
  selectedDate: string;
  todayIso: string;
  onSelectDate: (iso: string) => void;
  onRefresh: () => void;
}

const PILLARS: Array<{ key: Pillar; label: string; color: string; bg: string }> = [
  { key: 'office', label: 'Work', color: '#c4b5fd', bg: 'rgba(139, 92, 246, 0.22)' },
  { key: 'youtube', label: 'YouTube', color: '#67e8f9', bg: 'rgba(34, 211, 238, 0.18)' },
  { key: 'life', label: 'Life', color: '#6ee7b7', bg: 'rgba(16, 185, 129, 0.2)' },
];

const MOODS: Array<{ key: MoodLevel; label: string; glyph: string }> = [
  { key: 'rough', label: 'Rough', glyph: '😣' },
  { key: 'low', label: 'Low', glyph: '😕' },
  { key: 'okay', label: 'Okay', glyph: '😐' },
  { key: 'good', label: 'Good', glyph: '🙂' },
  { key: 'great', label: 'Great', glyph: '😄' },
];

function shiftDate(iso: string, delta: number): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setDate(d.getDate() + delta);
  return d.toISOString().slice(0, 10);
}

function formatLongDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d
    .toLocaleDateString(undefined, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    .toUpperCase();
}

function isMustDoTask(task: Task): boolean {
  return task.is_frog || task.priority_tier === 'frog' || task.priority_tier === 'core';
}

export function SanctuaryJournalPage({
  todayData,
  selectedDate,
  todayIso,
  onSelectDate,
  onRefresh,
}: SanctuaryJournalPageProps) {
  const [mustDraft, setMustDraft] = useState('');
  const [mustPillar, setMustPillar] = useState<Pillar>('office');
  const [otherDraft, setOtherDraft] = useState('');
  const [otherPillar, setOtherPillar] = useState<Pillar>('life');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'entry' | 'calendar'>('entry');

  const checkin = todayData.checkin;
  const [mainOutcome, setMainOutcome] = useState(checkin?.main_outcome ?? '');
  const [journalNote, setJournalNote] = useState(checkin?.why ?? '');
  const [eveningWins, setEveningWins] = useState(checkin?.evening_wins ?? '');
  const [carryNote, setCarryNote] = useState(checkin?.evening_carry_note ?? '');
  const [savingJournal, setSavingJournal] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  // Keep journal fields synced when switching dates or reloading todayData
  useEffect(() => {
    setMainOutcome(checkin?.main_outcome ?? '');
    setJournalNote(checkin?.why ?? '');
    setEveningWins(checkin?.evening_wins ?? '');
    setCarryNote(checkin?.evening_carry_note ?? '');
    setSavedNotice(false);
  }, [
    selectedDate,
    checkin?.main_outcome,
    checkin?.why,
    checkin?.evening_wins,
    checkin?.evening_carry_note,
  ]);

  const { mustDoTasks, otherTasks } = useMemo(() => {
    const active = todayData.tasks.filter((t) => t.status !== 'archived');
    const must: Task[] = [];
    const rest: Task[] = [];
    for (const t of active) {
      if (isMustDoTask(t) && must.length < 3) {
        must.push(t);
      } else {
        rest.push(t);
      }
    }
    return { mustDoTasks: must, otherTasks: rest };
  }, [todayData.tasks]);

  const mustDoneCount = mustDoTasks.filter((t) => t.status === 'done').length;
  const otherDoneCount = otherTasks.filter((t) => t.status === 'done').length;
  const allThreeDone = mustDoTasks.length === 3 && mustDoneCount === 3;

  const isJournalDirty =
    mainOutcome !== (checkin?.main_outcome ?? '') ||
    journalNote !== (checkin?.why ?? '') ||
    eveningWins !== (checkin?.evening_wins ?? '') ||
    carryNote !== (checkin?.evening_carry_note ?? '');

  const handleAddMustDo = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = mustDraft.trim();
    if (!title || mustDoTasks.length >= 3) return;
    setBusyId('add:must');
    try {
      await daypilotApi.createTask({
        title,
        pillar: mustPillar,
        priority_tier: mustDoTasks.length === 0 ? 'frog' : 'core',
        is_frog: mustDoTasks.length === 0,
        scheduled_date: selectedDate,
        estimated_min: 30,
      });
      setMustDraft('');
      toast.success(`Added to Top 3: "${title}"`);
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add must-do task');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddOther = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = otherDraft.trim();
    if (!title) return;
    setBusyId('add:other');
    try {
      await daypilotApi.createTask({
        title,
        pillar: otherPillar,
        priority_tier: 'normal',
        scheduled_date: selectedDate,
        estimated_min: 20,
      });
      setOtherDraft('');
      toast.success(`Added "${title}"`);
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add task');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleTask = async (task: Task) => {
    setBusyId(task.id);
    try {
      await daypilotApi.updateTask(task.id, {
        status: task.status === 'done' ? 'todo' : 'done',
      });
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update task');
    } finally {
      setBusyId(null);
    }
  };

  const handlePromoteToTop3 = async (task: Task) => {
    if (mustDoTasks.length >= 3) {
      toast.info('Top 3 is full — demote one first to swap it in.');
      return;
    }
    setBusyId(task.id);
    try {
      await daypilotApi.updateTask(task.id, {
        priority_tier: 'core',
        is_frog: mustDoTasks.length === 0,
      });
      toast.success(`Promoted "${task.title}" to Top 3`);
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not promote task');
    } finally {
      setBusyId(null);
    }
  };

  const handleDemoteFromTop3 = async (task: Task) => {
    setBusyId(task.id);
    try {
      await daypilotApi.updateTask(task.id, {
        priority_tier: 'normal',
        is_frog: false,
      });
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not move task');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTask = async (task: Task) => {
    setBusyId(task.id);
    try {
      await daypilotApi.deleteTask(task.id);
      toast.success(`Deleted "${task.title}"`);
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete task');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveJournal = async (silent = false) => {
    if (savingJournal) return;
    setSavingJournal(true);
    try {
      const payload: DailyCheckin = {
        local_date: selectedDate,
        main_outcome: mainOutcome,
        why: journalNote,
        definition_of_done: checkin?.definition_of_done ?? '',
        likely_obstacle: checkin?.likely_obstacle ?? '',
        if_then_plan: checkin?.if_then_plan ?? '',
        office_shutdown_done: checkin?.office_shutdown_done ?? false,
        evening_review_done: checkin?.evening_review_done ?? false,
        evening_wins: eveningWins,
        evening_carry_note: carryNote,
        hydration_glasses: checkin?.hydration_glasses ?? 0,
        mood: checkin?.mood ?? null,
      };
      await daypilotApi.upsertCheckin(payload);
      setSavedNotice(true);
      if (!silent) toast.success('Daily journal saved');
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save journal');
    } finally {
      setSavingJournal(false);
    }
  };

  const handleMoodSelect = async (mood: MoodLevel) => {
    try {
      const clearing = checkin?.mood === mood;
      await daypilotApi.updateWellness({
        local_date: selectedDate,
        ...(clearing ? { clear_mood: true } : { mood }),
      });
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update mood');
    }
  };

  const pillarMeta = (p: Pillar) => PILLARS.find((x) => x.key === p) ?? PILLARS[2];

  return (
    <div className="space-y-6">
      {/* Editorial Header + Date Stepper */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div
            className="text-[11px] font-medium uppercase tracking-[0.22em]"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {formatLongDate(selectedDate)}
          </div>
          <h1
            className="font-editorial mt-1 text-4xl sm:text-5xl font-normal tracking-tight leading-[1.08]"
            style={{ color: 'var(--color-text)' }}
          >
            Daily{' '}
            <em className="italic" style={{ color: 'var(--color-accent)' }}>
              journal
            </em>
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Entry / Calendar View Switcher */}
          <div className="dp-glass inline-flex items-center gap-1 rounded-full p-1">
            <button
              type="button"
              onClick={() => setViewMode('entry')}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition"
              style={{
                background: viewMode === 'entry' ? 'var(--color-text)' : 'transparent',
                color:
                  viewMode === 'entry' ? 'var(--color-bg)' : 'var(--color-text-secondary)',
              }}
            >
              <BookOpen size={12} /> Entry
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition"
              style={{
                background: viewMode === 'calendar' ? 'var(--color-text)' : 'transparent',
                color:
                  viewMode === 'calendar'
                    ? 'var(--color-bg)'
                    : 'var(--color-text-secondary)',
              }}
            >
              <CalendarDays size={12} /> Calendar
            </button>
          </div>

          <div className="dp-glass inline-flex items-center gap-1 rounded-full p-1">
            <button
              type="button"
              aria-label="Previous day"
              onClick={() => onSelectDate(shiftDate(selectedDate, -1))}
              className="flex h-7 w-7 items-center justify-center rounded-full cursor-pointer transition"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => onSelectDate(todayIso)}
              className="rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition"
              style={{
                background:
                  selectedDate === todayIso ? 'var(--color-accent)' : 'transparent',
                color:
                  selectedDate === todayIso
                    ? 'var(--color-on-accent)'
                    : 'var(--color-text)',
              }}
            >
              {selectedDate === todayIso ? 'Today' : selectedDate}
            </button>
            <button
              type="button"
              aria-label="Next day"
              onClick={() => onSelectDate(shiftDate(selectedDate, 1))}
              className="flex h-7 w-7 items-center justify-center rounded-full cursor-pointer transition"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content: Entry Editor or Month Calendar & All-Dates Archive */}
      {viewMode === 'calendar' ? (
        <JournalCalendarView
          selectedDate={selectedDate}
          todayIso={todayIso}
          currentCheckin={checkin}
          onSelectDate={onSelectDate}
          onOpenDateEditor={(iso) => {
            onSelectDate(iso);
            setViewMode('entry');
          }}
        />
      ) : (
      <div className="grid gap-5 lg:grid-cols-12 items-start">
        {/* LEFT COLUMN: Top 3 Must-Do + Other Tasks */}
        <div className="space-y-4 lg:col-span-6">
          {/* TOP 3 MUST-DO CARD */}
          <section
            className="dp-glass rounded-[24px] p-5 space-y-4"
            style={{
              border: allThreeDone
                ? '1px solid rgba(52, 211, 153, 0.5)'
                : '1px solid var(--dp-glass-border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2
                  className="text-[10px] font-semibold uppercase tracking-[0.22em]"
                  style={{ color: 'var(--color-accent)' }}
                >
                  Top 3 · Must complete today
                </h2>
                <p
                  className="mt-0.5 text-xs"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  Your three non-negotiable outcomes for {selectedDate === todayIso ? 'today' : selectedDate}.
                </p>
              </div>
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold shrink-0"
                style={{
                  background: allThreeDone
                    ? 'rgba(16, 185, 129, 0.2)'
                    : 'var(--color-accent-subtle)',
                  color: allThreeDone ? '#34d399' : 'var(--color-accent)',
                }}
              >
                {allThreeDone && <Sparkles size={11} />}
                {mustDoneCount}/3 done
              </span>
            </div>

            {/* 3 Numbered Slots */}
            <div className="space-y-2.5">
              {[0, 1, 2].map((slotIdx) => {
                const task = mustDoTasks[slotIdx];
                if (!task) {
                  return (
                    <div
                      key={`empty-${slotIdx}`}
                      className="flex items-center gap-3 rounded-2xl border border-dashed px-3.5 py-3"
                      style={{
                        borderColor: 'var(--color-border)',
                        color: 'var(--color-text-tertiary)',
                      }}
                    >
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
                        style={{
                          background: 'var(--color-bg)',
                          border: '1px solid var(--color-border)',
                        }}
                      >
                        {slotIdx + 1}
                      </span>
                      <span className="text-xs italic">
                        Must-do #{slotIdx + 1} — add below or promote from Other tasks
                      </span>
                    </div>
                  );
                }

                const done = task.status === 'done';
                const meta = pillarMeta(task.pillar);

                return (
                  <div
                    key={task.id}
                    className="group flex items-center gap-3 rounded-2xl px-3.5 py-3 transition"
                    style={{
                      background: done
                        ? 'color-mix(in srgb, var(--color-accent) 10%, var(--color-bg))'
                        : 'var(--color-bg)',
                      border: `1px solid ${
                        done ? 'var(--color-accent)' : 'var(--color-border)'
                      }`,
                    }}
                  >
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
                      style={{
                        background: done
                          ? 'var(--color-accent)'
                          : 'var(--color-accent-subtle)',
                        color: done ? 'var(--color-on-accent)' : 'var(--color-accent)',
                      }}
                    >
                      {slotIdx + 1}
                    </span>

                    <button
                      type="button"
                      disabled={busyId === task.id}
                      onClick={() => void handleToggleTask(task)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div
                        className="text-sm font-medium leading-snug"
                        style={{
                          color: done
                            ? 'var(--color-text-tertiary)'
                            : 'var(--color-text)',
                          textDecoration: done ? 'line-through' : 'none',
                        }}
                      >
                        {task.title}
                      </div>
                    </button>

                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-medium shrink-0"
                      style={{ background: meta.bg, color: meta.color }}
                    >
                      {meta.label}
                    </span>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        aria-label={`Move ${task.title} to other tasks`}
                        title="Move to Other tasks"
                        onClick={() => void handleDemoteFromTop3(task)}
                        className="flex h-6 w-6 items-center justify-center rounded-full opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer"
                        style={{ color: 'var(--color-text-tertiary)' }}
                      >
                        <ArrowDown size={12} />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        aria-label={`Delete ${task.title}`}
                        title="Delete task"
                        onClick={() => void handleDeleteTask(task)}
                        className="flex h-6 w-6 items-center justify-center rounded-full opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer"
                        style={{ color: 'var(--color-text-tertiary)' }}
                      >
                        <Trash2 size={12} />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        aria-pressed={done}
                        aria-label={
                          done ? `Mark ${task.title} not done` : `Mark ${task.title} done`
                        }
                        onClick={() => void handleToggleTask(task)}
                        className="flex h-6 w-6 items-center justify-center rounded-full transition cursor-pointer"
                        style={{
                          background: done ? 'var(--color-accent)' : 'transparent',
                          color: done ? 'var(--color-on-accent)' : 'transparent',
                          border: `1.5px solid ${
                            done ? 'var(--color-accent)' : 'var(--color-border)'
                          }`,
                        }}
                      >
                        <Check size={12} strokeWidth={3.5} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Quick-add Must-Do input (shown while < 3 slots filled) */}
            {mustDoTasks.length < 3 && (
              <form onSubmit={(e) => void handleAddMustDo(e)} className="space-y-2 pt-1">
                <div className="flex items-center gap-2">
                  <input
                    value={mustDraft}
                    onChange={(e) => setMustDraft(e.target.value)}
                    placeholder={`Add must-do #${mustDoTasks.length + 1}...`}
                    aria-label="Add must-do task"
                    className="min-w-0 flex-1 rounded-full px-4 py-2 text-xs outline-none"
                    style={{
                      background: 'var(--color-input-bg)',
                      color: 'var(--color-text)',
                      border: '1px solid var(--color-border)',
                    }}
                  />
                  <button
                    type="submit"
                    disabled={!mustDraft.trim() || busyId === 'add:must'}
                    className="inline-flex items-center gap-1 rounded-full px-4 py-2 text-xs font-semibold cursor-pointer transition disabled:opacity-50"
                    style={{
                      background: 'var(--color-accent)',
                      color: 'var(--color-on-accent)',
                    }}
                  >
                    <Plus size={13} /> Add
                  </button>
                </div>
                <div className="flex items-center gap-1.5 pl-1">
                  {PILLARS.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => setMustPillar(p.key)}
                      className="rounded-full px-2.5 py-0.5 text-[10px] font-medium cursor-pointer transition"
                      style={{
                        background: mustPillar === p.key ? p.bg : 'transparent',
                        color:
                          mustPillar === p.key ? p.color : 'var(--color-text-tertiary)',
                        border: `1px solid ${
                          mustPillar === p.key ? p.color : 'var(--color-border)'
                        }`,
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </form>
            )}
          </section>

          {/* OTHER TASKS CARD */}
          <section className="dp-glass rounded-[24px] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2
                className="text-[10px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                Other tasks
              </h2>
              <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                {otherDoneCount}/{otherTasks.length} done
              </span>
            </div>

            {otherTasks.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                No extra tasks yet. Capture quick to-dos below so your head stays clear.
              </p>
            ) : (
              <div className="space-y-2">
                {otherTasks.map((task) => {
                  const done = task.status === 'done';
                  const meta = pillarMeta(task.pillar);
                  return (
                    <div
                      key={task.id}
                      className="group flex items-center gap-2.5 rounded-xl px-3 py-2.5 transition"
                      style={{
                        background: 'var(--color-bg)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        aria-pressed={done}
                        aria-label={
                          done ? `Mark ${task.title} not done` : `Mark ${task.title} done`
                        }
                        onClick={() => void handleToggleTask(task)}
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition cursor-pointer"
                        style={{
                          background: done ? 'var(--color-accent)' : 'transparent',
                          color: done ? 'var(--color-on-accent)' : 'transparent',
                          border: `1.5px solid ${
                            done ? 'var(--color-accent)' : 'var(--color-border)'
                          }`,
                        }}
                      >
                        <Check size={11} strokeWidth={3.5} />
                      </button>

                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() => void handleToggleTask(task)}
                        className="min-w-0 flex-1 text-left text-xs font-medium cursor-pointer"
                        style={{
                          color: done
                            ? 'var(--color-text-tertiary)'
                            : 'var(--color-text)',
                          textDecoration: done ? 'line-through' : 'none',
                        }}
                      >
                        {task.title}
                      </button>

                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-medium shrink-0"
                        style={{ background: meta.bg, color: meta.color }}
                      >
                        {meta.label}
                      </span>

                      {mustDoTasks.length < 3 && (
                        <button
                          type="button"
                          disabled={busyId === task.id}
                          aria-label={`Promote ${task.title} to Top 3`}
                          title="Promote to Top 3"
                          onClick={() => void handlePromoteToTop3(task)}
                          className="flex h-6 w-6 items-center justify-center rounded-full opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer"
                          style={{ color: 'var(--color-accent)' }}
                        >
                          <ArrowUp size={12} />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        aria-label={`Delete ${task.title}`}
                        title="Delete task"
                        onClick={() => void handleDeleteTask(task)}
                        className="flex h-6 w-6 items-center justify-center rounded-full opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer"
                        style={{ color: 'var(--color-text-tertiary)' }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Quick-add Other Task */}
            <form onSubmit={(e) => void handleAddOther(e)} className="space-y-2 pt-1">
              <div className="flex items-center gap-2">
                <input
                  value={otherDraft}
                  onChange={(e) => setOtherDraft(e.target.value)}
                  placeholder="Add another task for today..."
                  aria-label="Add other task"
                  className="min-w-0 flex-1 rounded-full px-4 py-2 text-xs outline-none"
                  style={{
                    background: 'var(--color-input-bg)',
                    color: 'var(--color-text)',
                    border: '1px solid var(--color-border)',
                  }}
                />
                <button
                  type="submit"
                  disabled={!otherDraft.trim() || busyId === 'add:other'}
                  className="inline-flex items-center gap-1 rounded-full px-3.5 py-2 text-xs font-medium cursor-pointer transition disabled:opacity-50"
                  style={{
                    background: 'var(--color-accent-subtle)',
                    color: 'var(--color-accent)',
                    border: '1px solid var(--color-border)',
                  }}
                >
                  <Plus size={13} /> Add
                </button>
              </div>
              <div className="flex items-center gap-1.5 pl-1">
                {PILLARS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setOtherPillar(p.key)}
                    className="rounded-full px-2.5 py-0.5 text-[10px] font-medium cursor-pointer transition"
                    style={{
                      background: otherPillar === p.key ? p.bg : 'transparent',
                      color:
                        otherPillar === p.key ? p.color : 'var(--color-text-tertiary)',
                      border: `1px solid ${
                        otherPillar === p.key ? p.color : 'var(--color-border)'
                      }`,
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </form>
          </section>
        </div>

        {/* RIGHT COLUMN: Quick Editorial Daily Journal */}
        <section className="dp-glass rounded-[24px] p-5 sm:p-6 space-y-5 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen size={14} style={{ color: 'var(--color-accent)' }} />
              <h2
                className="text-[10px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                Journal & reflection
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <span
                className="text-[11px]"
                style={{
                  color: isJournalDirty
                    ? 'var(--color-accent)'
                    : 'var(--color-text-tertiary)',
                }}
              >
                {savingJournal
                  ? 'Saving...'
                  : isJournalDirty
                    ? 'Unsaved'
                    : savedNotice
                      ? 'Saved'
                      : 'Auto-saves on blur'}
              </span>
              <button
                type="button"
                disabled={savingJournal || !isJournalDirty}
                onClick={() => void handleSaveJournal(false)}
                className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold cursor-pointer transition disabled:opacity-45"
                style={{
                  background: 'var(--color-accent)',
                  color: 'var(--color-on-accent)',
                }}
              >
                <Save size={11} /> Save
              </button>
            </div>
          </div>

          {/* Mood Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5" style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
            <span
              className="text-[11px] font-medium"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              How are you feeling?
            </span>
            <div className="flex items-center gap-1">
              {MOODS.map((m) => {
                const active = checkin?.mood === m.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void handleMoodSelect(m.key)}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] cursor-pointer transition"
                    style={{
                      background: active ? 'var(--color-accent-subtle)' : 'transparent',
                      color: active ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                      border: `1px solid ${active ? 'var(--color-accent)' : 'transparent'}`,
                    }}
                  >
                    <span>{m.glyph}</span>
                    <span className="hidden sm:inline">{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* One-Line Intention */}
          <label className="block space-y-1.5">
            <span
              className="text-[10px] font-semibold uppercase tracking-[0.2em]"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              Today&apos;s main focus
            </span>
            <input
              value={mainOutcome}
              onChange={(e) => {
                setMainOutcome(e.target.value);
                setSavedNotice(false);
              }}
              onBlur={() => {
                if (isJournalDirty) void handleSaveJournal(true);
              }}
              placeholder="What one thing would make today a win?"
              className="w-full rounded-2xl px-4 py-2.5 text-sm outline-none"
              style={{
                background: 'var(--color-input-bg)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            />
          </label>

          {/* Freeform Daily Journal */}
          <label className="block space-y-1.5">
            <span
              className="text-[10px] font-semibold uppercase tracking-[0.2em]"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              Daily journal
            </span>
            <textarea
              rows={7}
              value={journalNote}
              onChange={(e) => {
                setJournalNote(e.target.value);
                setSavedNotice(false);
              }}
              onBlur={() => {
                if (isJournalDirty) void handleSaveJournal(true);
              }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && isJournalDirty) {
                  e.preventDefault();
                  void handleSaveJournal(false);
                }
              }}
              placeholder="Write freely — thoughts, gratitude, what's on your mind today..."
              className="w-full resize-y rounded-2xl px-4 py-3 text-sm leading-relaxed outline-none"
              style={{
                background: 'var(--color-input-bg)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            />
          </label>

          {/* Evening Wins & Carry Forward */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span
                className="text-[10px] font-semibold uppercase tracking-[0.2em]"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                Wins &amp; highlights
              </span>
              <textarea
                rows={3}
                value={eveningWins}
                onChange={(e) => {
                  setEveningWins(e.target.value);
                  setSavedNotice(false);
                }}
                onBlur={() => {
                  if (isJournalDirty) void handleSaveJournal(true);
                }}
                placeholder="What went well today?"
                className="w-full resize-none rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed outline-none"
                style={{
                  background: 'var(--color-input-bg)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
              />
            </label>

            <label className="block space-y-1.5">
              <span
                className="text-[10px] font-semibold uppercase tracking-[0.2em]"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                Carry forward to tomorrow
              </span>
              <textarea
                rows={3}
                value={carryNote}
                onChange={(e) => {
                  setCarryNote(e.target.value);
                  setSavedNotice(false);
                }}
                onBlur={() => {
                  if (isJournalDirty) void handleSaveJournal(true);
                }}
                placeholder="Anything to remember tomorrow morning..."
                className="w-full resize-none rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed outline-none"
                style={{
                  background: 'var(--color-input-bg)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
              />
            </label>
          </div>
        </section>
      </div>
      )}
    </div>
  );
}
