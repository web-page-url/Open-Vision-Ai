import { useState } from 'react';
import { Check, Plus, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  formatMinHHMM,
  type CalendarDayPayload,
  type Pillar,
  type Task,
} from '../../../lib/daypilotApi';

const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const PILLAR_COLOR: Record<Pillar, string> = {
  office: '#a78bfa',
  youtube: '#22d3ee',
  life: '#34d399',
};

interface WeeklyAgendaViewProps {
  days: CalendarDayPayload[];
  todayDate: string;
  selectedDate: string;
  onSelectDate: (iso: string) => void;
  onDataChanged: () => void;
}

export function WeeklyAgendaView({
  days,
  todayDate,
  selectedDate,
  onSelectDate,
  onDataChanged,
}: WeeklyAgendaViewProps) {
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftPillar, setDraftPillar] = useState<Pillar>('life');
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleInlineAdd = async (iso: string) => {
    const title = draftTitle.trim();
    if (!title) return;
    setBusyId(`add:${iso}`);
    try {
      await daypilotApi.createTask({
        title,
        pillar: draftPillar,
        priority_tier: 'normal',
        scheduled_date: iso,
        estimated_min: 30,
      });
      setDraftTitle('');
      setAddingFor(null);
      toast.success(`Added "${title}" to ${iso}`);
      onDataChanged();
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
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update task');
    } finally {
      setBusyId(null);
    }
  };

  const handleScheduleFreeSlot = async (day: CalendarDayPayload, task: Task) => {
    const slot = day.free_slots[0];
    if (!slot) {
      toast.info('No open free slots detected for this day.');
      return;
    }
    const dur = Math.min(Math.max(15, task.estimated_min || 30), slot.end_min - slot.start_min);
    setBusyId(`slot:${task.id}`);
    try {
      await daypilotApi.createBlock({
        local_date: day.local_date,
        start_min: slot.start_min,
        end_min: slot.start_min + dur,
        category: task.pillar,
        title: task.title,
        task_id: task.id,
      });
      toast.success(
        `Scheduled "${task.title}" at ${formatMinHHMM(slot.start_min)}–${formatMinHHMM(slot.start_min + dur)}`,
      );
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not schedule into free slot');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
      {days.map((day, idx) => {
        const isToday = day.local_date === todayDate;
        const isSelected = day.local_date === selectedDate;
        const dayNum = Number(day.local_date.slice(8, 10));
        const scheduledTaskIds = new Set(
          day.blocks.map((b) => b.task_id).filter(Boolean) as string[],
        );

        return (
          <section
            key={day.local_date}
            onClick={() => onSelectDate(day.local_date)}
            className="dp-glass rounded-[20px] p-3 flex flex-col justify-between transition"
            style={{
              border: `1px solid ${
                isToday || isSelected ? 'var(--color-accent)' : 'var(--dp-glass-border)'
              }`,
            }}
          >
            <div>
              <div className="flex items-baseline justify-between px-1 pb-2.5">
                <span
                  className="text-xs font-semibold uppercase tracking-wider"
                  style={{
                    color: isToday ? 'var(--color-accent)' : 'var(--color-text)',
                  }}
                >
                  {DAY_SHORT[idx % 7]}
                </span>
                <span
                  className="font-editorial text-xl italic leading-none"
                  style={{
                    color: isToday ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                  }}
                >
                  {dayNum}
                </span>
              </div>

              <div className="space-y-2">
                {day.blocks.map((blk) => (
                  <div
                    key={blk.id}
                    className="rounded-xl px-2.5 py-2 text-xs"
                    style={{
                      background: 'var(--color-accent-subtle)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    <div
                      className="text-[10px] font-medium tabular-nums"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {formatMinHHMM(blk.start_min)}–{formatMinHHMM(blk.end_min)}
                    </div>
                    <div
                      className="mt-0.5 font-medium leading-snug line-clamp-2"
                      style={{ color: 'var(--color-text)' }}
                    >
                      {blk.title}
                    </div>
                  </div>
                ))}

                {day.tasks.map((task) => {
                  const done = task.status === 'done';
                  const hasBlock = scheduledTaskIds.has(task.id);
                  const canAutoSlot = !done && !hasBlock && day.free_slots.length > 0;
                  const pColor = PILLAR_COLOR[task.pillar] ?? '#22d3ee';
                  return (
                    <div
                      key={task.id}
                      className="rounded-xl px-2.5 py-2 text-xs space-y-1.5"
                      style={{
                        background: 'var(--color-bg)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <span
                          className="leading-snug font-medium flex-1"
                          style={{
                            color: done ? 'var(--color-text-tertiary)' : 'var(--color-text)',
                            textDecoration: done ? 'line-through' : 'none',
                          }}
                        >
                          {task.title}
                        </span>
                        <button
                          type="button"
                          disabled={busyId === task.id}
                          aria-label={done ? `Mark ${task.title} not done` : `Mark ${task.title} done`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleToggleTask(task);
                          }}
                          className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full cursor-pointer transition"
                          style={{
                            background: done ? 'var(--color-accent)' : 'transparent',
                            color: done ? 'var(--color-on-accent)' : 'transparent',
                            border: `1px solid ${done ? 'var(--color-accent)' : 'var(--color-border)'}`,
                          }}
                        >
                          <Check size={10} strokeWidth={3.5} />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-1">
                        <span
                          className="rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase"
                          style={{ color: pColor, background: `${pColor}22` }}
                        >
                          {task.pillar}
                        </span>
                        {canAutoSlot && (
                          <button
                            type="button"
                            disabled={busyId === `slot:${task.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleScheduleFreeSlot(day, task);
                            }}
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium cursor-pointer transition"
                            style={{
                              background: 'var(--color-accent-subtle)',
                              color: 'var(--color-accent)',
                            }}
                            title={`Auto-schedule into ${day.free_slots[0].label}`}
                          >
                            <Sparkles size={10} /> Next free slot
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 pt-2" style={{ borderTop: '1px solid var(--color-border-subtle)' }}>
              {addingFor === day.local_date ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleInlineAdd(day.local_date);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="space-y-1.5"
                >
                  <input
                    autoFocus
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    placeholder="Task title..."
                    aria-label={`New task for ${day.local_date}`}
                    className="w-full rounded-lg px-2 py-1 text-xs outline-none"
                    style={{
                      background: 'var(--color-input-bg)',
                      color: 'var(--color-text)',
                      border: '1px solid var(--color-border)',
                    }}
                  />
                  <div className="flex items-center gap-1">
                    <select
                      aria-label="Task pillar"
                      value={draftPillar}
                      onChange={(e) => setDraftPillar(e.target.value as Pillar)}
                      className="flex-1 rounded-lg px-1.5 py-1 text-[10px]"
                      style={{
                        background: 'var(--color-bg)',
                        color: 'var(--color-text)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      <option value="life">Life</option>
                      <option value="youtube">YouTube</option>
                      <option value="office">Office</option>
                    </select>
                    <button
                      type="submit"
                      disabled={busyId === `add:${day.local_date}`}
                      className="rounded-lg px-2.5 py-1 text-[10px] font-semibold cursor-pointer"
                      style={{
                        background: 'var(--color-accent)',
                        color: 'var(--color-on-accent)',
                      }}
                    >
                      Add
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAddingFor(day.local_date);
                    setDraftTitle('');
                  }}
                  className="flex w-full items-center justify-center gap-1 rounded-xl border border-dashed py-1.5 text-[11px] cursor-pointer transition"
                  style={{
                    borderColor: 'var(--color-border)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  <Plus size={12} /> Add task
                </button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
