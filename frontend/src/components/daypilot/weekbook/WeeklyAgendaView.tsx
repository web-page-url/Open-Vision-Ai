import { useState } from 'react';
import { Check, Clock, GripVertical, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  formatMinHHMM,
  type BlockCategory,
  type CalendarDayPayload,
  type Pillar,
  type Task,
  type TimeBlock,
} from '../../../lib/daypilotApi';

const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const PILLAR_COLOR: Record<Pillar, string> = {
  office: '#a78bfa',
  youtube: '#22d3ee',
  life: '#34d399',
};

const BLOCK_CATEGORIES: Array<{ value: BlockCategory; label: string }> = [
  { value: 'office', label: 'Work' },
  { value: 'youtube', label: 'Creative / YT' },
  { value: 'life', label: 'Life / Health' },
  { value: 'anchor', label: 'Anchor' },
  { value: 'commitment', label: 'Commitment' },
  { value: 'buffer', label: 'Buffer' },
];

function hhmmToMin(hhmm: string, fallback: number): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return fallback;
  return Math.max(0, Math.min(23 * 60 + 59, h * 60 + m));
}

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
  // Inline add state
  const [addingTaskFor, setAddingTaskFor] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftPillar, setDraftPillar] = useState<Pillar>('life');

  const [addingBlockFor, setAddingBlockFor] = useState<string | null>(null);
  const [newBlockTitle, setNewBlockTitle] = useState('');
  const [newBlockStart, setNewBlockStart] = useState('10:00');
  const [newBlockEnd, setNewBlockEnd] = useState('11:00');
  const [newBlockCategory, setNewBlockCategory] = useState<BlockCategory>('office');

  // Inline edit block state
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [editBlockTitle, setEditBlockTitle] = useState('');
  const [editBlockStart, setEditBlockStart] = useState('09:00');
  const [editBlockEnd, setEditBlockEnd] = useState('10:00');
  const [editBlockCategory, setEditBlockCategory] = useState<BlockCategory>('office');

  // Inline edit task state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState('');
  const [editTaskPillar, setEditTaskPillar] = useState<Pillar>('life');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const [draggingPayload, setDraggingPayload] = useState<{
    kind: 'block' | 'task';
    id: string;
    title: string;
    sourceDate: string;
  } | null>(null);

  const handleDropOnDay = async (targetDate: string) => {
    const payload = draggingPayload;
    setDragOverDate(null);
    setDraggingPayload(null);
    if (!payload || payload.sourceDate === targetDate) return;

    setBusyId(`drop:${payload.id}`);
    try {
      if (payload.kind === 'block') {
        await daypilotApi.updateBlock(payload.id, { local_date: targetDate });
      } else {
        await daypilotApi.updateTask(payload.id, { scheduled_date: targetDate });
      }
      toast.success(`Moved "${payload.title}" to ${targetDate}`);
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not move item to that day');
    } finally {
      setBusyId(null);
    }
  };

  const handleInlineAddTask = async (iso: string) => {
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
      setAddingTaskFor(null);
      toast.success(`Added "${title}" to ${iso}`);
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add task');
    } finally {
      setBusyId(null);
    }
  };

  const handleInlineAddBlock = async (iso: string) => {
    const title = newBlockTitle.trim();
    if (!title) return;
    const start_min = hhmmToMin(newBlockStart, 10 * 60);
    const end_min = Math.max(start_min + 15, hhmmToMin(newBlockEnd, start_min + 60));
    setBusyId(`add-blk:${iso}`);
    try {
      await daypilotApi.createBlock({
        local_date: iso,
        start_min,
        end_min,
        category: newBlockCategory,
        title,
      });
      setNewBlockTitle('');
      setAddingBlockFor(null);
      toast.success(`Added block "${title}" (${formatMinHHMM(start_min)}–${formatMinHHMM(end_min)})`);
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add block');
    } finally {
      setBusyId(null);
    }
  };

  const startEditBlock = (blk: TimeBlock) => {
    setEditingTaskId(null);
    setEditingBlockId(blk.id);
    setEditBlockTitle(blk.title);
    setEditBlockStart(formatMinHHMM(blk.start_min));
    setEditBlockEnd(formatMinHHMM(blk.end_min));
    setEditBlockCategory(blk.category);
  };

  const handleSaveBlock = async (blk: TimeBlock) => {
    const title = editBlockTitle.trim();
    if (!title) return;
    const start_min = hhmmToMin(editBlockStart, blk.start_min);
    const end_min = Math.max(start_min + 10, hhmmToMin(editBlockEnd, blk.end_min));
    setBusyId(`blk:${blk.id}`);
    try {
      await daypilotApi.updateBlock(blk.id, {
        title,
        start_min,
        end_min,
        category: editBlockCategory,
      });
      setEditingBlockId(null);
      toast.success(`Updated "${title}"`);
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update block');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteBlock = async (blk: TimeBlock) => {
    setBusyId(`blk:${blk.id}`);
    try {
      await daypilotApi.deleteBlock(blk.id);
      if (editingBlockId === blk.id) setEditingBlockId(null);
      toast.success(`Deleted "${blk.title}"`);
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete block');
    } finally {
      setBusyId(null);
    }
  };

  const startEditTask = (task: Task) => {
    setEditingBlockId(null);
    setEditingTaskId(task.id);
    setEditTaskTitle(task.title);
    setEditTaskPillar(task.pillar);
  };

  const handleSaveTask = async (task: Task) => {
    const title = editTaskTitle.trim();
    if (!title) return;
    setBusyId(task.id);
    try {
      await daypilotApi.updateTask(task.id, {
        title,
        pillar: editTaskPillar,
      });
      setEditingTaskId(null);
      toast.success(`Updated "${title}"`);
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update task');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTask = async (task: Task) => {
    setBusyId(task.id);
    try {
      await daypilotApi.deleteTask(task.id);
      if (editingTaskId === task.id) setEditingTaskId(null);
      toast.success(`Deleted "${task.title}"`);
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete task');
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
            onDragOver={(e) => {
              if (!draggingPayload || draggingPayload.sourceDate === day.local_date) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dragOverDate !== day.local_date) setDragOverDate(day.local_date);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                if (dragOverDate === day.local_date) setDragOverDate(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              void handleDropOnDay(day.local_date);
            }}
            className="dp-glass rounded-[20px] p-3 flex flex-col justify-between transition"
            style={{
              border: `1px ${dragOverDate === day.local_date ? 'dashed' : 'solid'} ${
                dragOverDate === day.local_date || isToday || isSelected
                  ? 'var(--color-accent)'
                  : 'var(--dp-glass-border)'
              }`,
              background:
                dragOverDate === day.local_date
                  ? 'color-mix(in srgb, var(--color-accent) 12%, var(--dp-glass-bg))'
                  : undefined,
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
                {day.blocks.map((blk) => {
                  const isEditing = editingBlockId === blk.id;
                  if (isEditing) {
                    return (
                      <form
                        key={blk.id}
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSaveBlock(blk);
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="rounded-xl p-2 text-xs space-y-1.5"
                        style={{
                          background: 'var(--color-bg)',
                          border: '1px solid var(--color-accent)',
                        }}
                      >
                        <input
                          autoFocus
                          value={editBlockTitle}
                          onChange={(e) => setEditBlockTitle(e.target.value)}
                          placeholder="Block title..."
                          aria-label="Edit block title"
                          className="w-full rounded-lg px-2 py-1 text-xs outline-none"
                          style={{
                            background: 'var(--color-input-bg)',
                            color: 'var(--color-text)',
                            border: '1px solid var(--color-border)',
                          }}
                        />
                        <div className="grid grid-cols-2 gap-1">
                          <input
                            type="time"
                            aria-label="Start time"
                            value={editBlockStart}
                            onChange={(e) => setEditBlockStart(e.target.value)}
                            className="rounded-lg px-1.5 py-1 text-[10px] outline-none"
                            style={{
                              background: 'var(--color-input-bg)',
                              color: 'var(--color-text)',
                              border: '1px solid var(--color-border)',
                            }}
                          />
                          <input
                            type="time"
                            aria-label="End time"
                            value={editBlockEnd}
                            onChange={(e) => setEditBlockEnd(e.target.value)}
                            className="rounded-lg px-1.5 py-1 text-[10px] outline-none"
                            style={{
                              background: 'var(--color-input-bg)',
                              color: 'var(--color-text)',
                              border: '1px solid var(--color-border)',
                            }}
                          />
                        </div>
                        <select
                          aria-label="Block category"
                          value={editBlockCategory}
                          onChange={(e) => setEditBlockCategory(e.target.value as BlockCategory)}
                          className="w-full rounded-lg px-1.5 py-1 text-[10px]"
                          style={{
                            background: 'var(--color-bg)',
                            color: 'var(--color-text)',
                            border: '1px solid var(--color-border)',
                          }}
                        >
                          {BLOCK_CATEGORIES.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center justify-end gap-1 pt-0.5">
                          <button
                            type="button"
                            onClick={() => setEditingBlockId(null)}
                            className="rounded-lg px-2 py-1 text-[10px] cursor-pointer"
                            style={{ color: 'var(--color-text-secondary)' }}
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={busyId === `blk:${blk.id}`}
                            className="rounded-lg px-2.5 py-1 text-[10px] font-semibold cursor-pointer"
                            style={{
                              background: 'var(--color-accent)',
                              color: 'var(--color-on-accent)',
                            }}
                          >
                            Save
                          </button>
                        </div>
                      </form>
                    );
                  }

                  return (
                    <div
                      key={blk.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', `block:${blk.id}`);
                        setDraggingPayload({
                          kind: 'block',
                          id: blk.id,
                          title: blk.title,
                          sourceDate: day.local_date,
                        });
                      }}
                      onDragEnd={() => {
                        setDraggingPayload(null);
                        setDragOverDate(null);
                      }}
                      className="group relative rounded-xl px-2.5 py-2 text-xs transition cursor-grab active:cursor-grabbing"
                      style={{
                        background: 'var(--color-accent-subtle)',
                        border: '1px solid var(--color-border)',
                        opacity: draggingPayload?.id === blk.id ? 0.5 : 1,
                      }}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <div
                          className="flex items-center gap-1 text-[10px] font-medium tabular-nums"
                          style={{ color: 'var(--color-text-secondary)' }}
                        >
                          <GripVertical
                            size={10}
                            className="shrink-0 opacity-40 group-hover:opacity-90"
                            aria-hidden
                          />
                          <span>
                            {formatMinHHMM(blk.start_min)}–{formatMinHHMM(blk.end_min)}
                          </span>
                        </div>
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-85 transition">
                          <button
                            type="button"
                            disabled={busyId === `blk:${blk.id}`}
                            aria-label={`Edit ${blk.title}`}
                            title="Edit block"
                            onClick={(e) => {
                              e.stopPropagation();
                              startEditBlock(blk);
                            }}
                            className="flex h-5 w-5 items-center justify-center rounded-md cursor-pointer"
                            style={{ color: 'var(--color-text-secondary)' }}
                          >
                            <Pencil size={10} />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `blk:${blk.id}`}
                            aria-label={`Delete ${blk.title}`}
                            title="Delete block"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteBlock(blk);
                            }}
                            className="flex h-5 w-5 items-center justify-center rounded-md cursor-pointer"
                            style={{ color: 'var(--color-text-secondary)' }}
                          >
                            <Trash2 size={10} />
                          </button>
                        </div>
                      </div>
                      <div
                        className="mt-0.5 font-medium leading-snug line-clamp-2"
                        style={{ color: 'var(--color-text)' }}
                      >
                        {blk.title}
                      </div>
                    </div>
                  );
                })}

                {day.tasks.map((task) => {
                  const done = task.status === 'done';
                  const hasBlock = scheduledTaskIds.has(task.id);
                  const canAutoSlot = !done && !hasBlock && day.free_slots.length > 0;
                  const pColor = PILLAR_COLOR[task.pillar] ?? '#22d3ee';

                  if (editingTaskId === task.id) {
                    return (
                      <form
                        key={task.id}
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSaveTask(task);
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="rounded-xl p-2 text-xs space-y-1.5"
                        style={{
                          background: 'var(--color-bg)',
                          border: '1px solid var(--color-accent)',
                        }}
                      >
                        <input
                          autoFocus
                          value={editTaskTitle}
                          onChange={(e) => setEditTaskTitle(e.target.value)}
                          placeholder="Task title..."
                          aria-label="Edit task title"
                          className="w-full rounded-lg px-2 py-1 text-xs outline-none"
                          style={{
                            background: 'var(--color-input-bg)',
                            color: 'var(--color-text)',
                            border: '1px solid var(--color-border)',
                          }}
                        />
                        <div className="flex items-center gap-1">
                          <select
                            aria-label="Edit task pillar"
                            value={editTaskPillar}
                            onChange={(e) => setEditTaskPillar(e.target.value as Pillar)}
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
                            type="button"
                            onClick={() => setEditingTaskId(null)}
                            className="rounded-lg px-1.5 py-1 text-[10px] cursor-pointer"
                            style={{ color: 'var(--color-text-secondary)' }}
                          >
                            <X size={11} />
                          </button>
                          <button
                            type="submit"
                            disabled={busyId === task.id}
                            className="rounded-lg px-2 py-1 text-[10px] font-semibold cursor-pointer"
                            style={{
                              background: 'var(--color-accent)',
                              color: 'var(--color-on-accent)',
                            }}
                          >
                            Save
                          </button>
                        </div>
                      </form>
                    );
                  }

                  return (
                    <div
                      key={task.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', `task:${task.id}`);
                        setDraggingPayload({
                          kind: 'task',
                          id: task.id,
                          title: task.title,
                          sourceDate: day.local_date,
                        });
                      }}
                      onDragEnd={() => {
                        setDraggingPayload(null);
                        setDragOverDate(null);
                      }}
                      className="group rounded-xl px-2.5 py-2 text-xs space-y-1.5 cursor-grab active:cursor-grabbing"
                      style={{
                        background: 'var(--color-bg)',
                        border: '1px solid var(--color-border)',
                        opacity: draggingPayload?.id === task.id ? 0.5 : 1,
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
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={busyId === task.id}
                            aria-label={`Edit ${task.title}`}
                            title="Edit task"
                            onClick={(e) => {
                              e.stopPropagation();
                              startEditTask(task);
                            }}
                            className="mt-0.5 flex h-4 w-4 items-center justify-center rounded opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer"
                            style={{ color: 'var(--color-text-tertiary)' }}
                          >
                            <Pencil size={10} />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === task.id}
                            aria-label={`Delete ${task.title}`}
                            title="Delete task"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteTask(task);
                            }}
                            className="mt-0.5 flex h-4 w-4 items-center justify-center rounded opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer"
                            style={{ color: 'var(--color-text-tertiary)' }}
                          >
                            <Trash2 size={10} />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === task.id}
                            aria-label={
                              done ? `Mark ${task.title} not done` : `Mark ${task.title} done`
                            }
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
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span
                          className="rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase whitespace-nowrap shrink-0"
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
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition"
                            style={{
                              background: 'var(--color-accent-subtle)',
                              color: 'var(--color-accent)',
                            }}
                            title={`Auto-schedule into ${day.free_slots[0].label}`}
                          >
                            <Sparkles size={10} className="shrink-0" /> Next free slot
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 pt-2" style={{ borderTop: '1px solid var(--color-border-subtle)' }}>
              {addingBlockFor === day.local_date ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleInlineAddBlock(day.local_date);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="space-y-1.5"
                >
                  <input
                    autoFocus
                    value={newBlockTitle}
                    onChange={(e) => setNewBlockTitle(e.target.value)}
                    placeholder="Agenda block title..."
                    aria-label={`New block for ${day.local_date}`}
                    className="w-full rounded-lg px-2 py-1 text-xs outline-none"
                    style={{
                      background: 'var(--color-input-bg)',
                      color: 'var(--color-text)',
                      border: '1px solid var(--color-border)',
                    }}
                  />
                  <div className="grid grid-cols-2 gap-1">
                    <input
                      type="time"
                      aria-label="New block start time"
                      value={newBlockStart}
                      onChange={(e) => setNewBlockStart(e.target.value)}
                      className="rounded-lg px-1.5 py-1 text-[10px] outline-none"
                      style={{
                        background: 'var(--color-input-bg)',
                        color: 'var(--color-text)',
                        border: '1px solid var(--color-border)',
                      }}
                    />
                    <input
                      type="time"
                      aria-label="New block end time"
                      value={newBlockEnd}
                      onChange={(e) => setNewBlockEnd(e.target.value)}
                      className="rounded-lg px-1.5 py-1 text-[10px] outline-none"
                      style={{
                        background: 'var(--color-input-bg)',
                        color: 'var(--color-text)',
                        border: '1px solid var(--color-border)',
                      }}
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <select
                      aria-label="New block category"
                      value={newBlockCategory}
                      onChange={(e) => setNewBlockCategory(e.target.value as BlockCategory)}
                      className="flex-1 min-w-0 rounded-lg px-1.5 py-1 text-[10px]"
                      style={{
                        background: 'var(--color-bg)',
                        color: 'var(--color-text)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      {BLOCK_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setAddingBlockFor(null)}
                      aria-label="Cancel add block"
                      className="rounded-lg p-1 cursor-pointer"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      <X size={11} />
                    </button>
                    <button
                      type="submit"
                      disabled={busyId === `add-blk:${day.local_date}`}
                      className="rounded-lg px-2 py-1 text-[10px] font-semibold cursor-pointer"
                      style={{
                        background: 'var(--color-accent)',
                        color: 'var(--color-on-accent)',
                      }}
                    >
                      Add
                    </button>
                  </div>
                </form>
              ) : addingTaskFor === day.local_date ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleInlineAddTask(day.local_date);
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
                      type="button"
                      onClick={() => setAddingTaskFor(null)}
                      aria-label="Cancel add task"
                      className="rounded-lg p-1 cursor-pointer"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      <X size={11} />
                    </button>
                    <button
                      type="submit"
                      disabled={busyId === `add:${day.local_date}`}
                      className="rounded-lg px-2 py-1 text-[10px] font-semibold cursor-pointer"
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
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAddingTaskFor(null);
                      setAddingBlockFor(day.local_date);
                      setNewBlockTitle('');
                    }}
                    className="flex items-center justify-center gap-1 rounded-xl border border-dashed py-1.5 text-[10px] cursor-pointer transition"
                    style={{
                      borderColor: 'var(--color-border)',
                      color: 'var(--color-accent)',
                    }}
                  >
                    <Clock size={10} /> Add block
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAddingBlockFor(null);
                      setAddingTaskFor(day.local_date);
                      setDraftTitle('');
                    }}
                    className="flex items-center justify-center gap-1 rounded-xl border border-dashed py-1.5 text-[10px] cursor-pointer transition"
                    style={{
                      borderColor: 'var(--color-border)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    <Plus size={10} /> Add task
                  </button>
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
