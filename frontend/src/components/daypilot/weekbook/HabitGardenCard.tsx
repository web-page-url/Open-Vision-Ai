import { useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type Habit, type HabitLog } from '../../../lib/daypilotApi';

interface HabitGardenCardProps {
  localDate: string;
  habits: Habit[];
  habitLogsToday: HabitLog[];
  onChanged: () => void;
}

const PETAL_COLORS = ['#facc15', '#c084fc', '#38bdf8', '#34d399', '#fb7185', '#fbbf24'];

function Flower({ color, blooming }: { color: string; blooming: boolean }) {
  const petal = blooming ? color : '#5b7a94';
  return (
    <svg viewBox="0 0 80 96" className="h-16 w-14" aria-hidden>
      <path
        d="M40 92 C40 70 40 58 40 44"
        stroke="#34d399"
        strokeWidth="3"
        fill="none"
        strokeLinecap="round"
        opacity={blooming ? 1 : 0.4}
      />
      <path
        d="M40 74 C28 72 22 64 22 56 C32 58 38 64 40 74Z"
        fill="#34d399"
        opacity={blooming ? 0.9 : 0.35}
      />
      <path
        d="M40 80 C52 78 58 70 58 62 C48 64 42 70 40 80Z"
        fill="#2bb673"
        opacity={blooming ? 0.9 : 0.35}
      />
      <g
        className="wb-flower-head"
        style={{
          transformOrigin: '40px 32px',
          transform: blooming ? 'scale(1)' : 'scale(0.55)',
          transition: 'transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1)',
        }}
      >
        {[0, 60, 120, 180, 240, 300].map((a) => (
          <ellipse
            key={a}
            cx="40"
            cy="17"
            rx="8.5"
            ry="15"
            fill={petal}
            opacity="0.92"
            transform={`rotate(${a} 40 32)`}
          />
        ))}
        <circle cx="40" cy="32" r="8" fill={blooming ? '#fff7cc' : '#8aa5ba'} />
        <circle cx="40" cy="32" r="4" fill={blooming ? '#f59e0b' : '#5b7a94'} />
      </g>
    </svg>
  );
}

export function HabitGardenCard({
  localDate,
  habits,
  habitLogsToday,
  onChanged,
}: HabitGardenCardProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');

  const doneSet = new Set(
    habitLogsToday
      .filter((l) => l.local_date === localDate && l.status === 'done')
      .map((l) => l.habit_id),
  );

  const toggleHabit = async (habit: Habit) => {
    const isBlooming = doneSet.has(habit.id);
    setBusyId(habit.id);
    try {
      if (isBlooming) {
        await daypilotApi.deleteHabitLog(habit.id, localDate);
      } else {
        await daypilotApi.logHabit(habit.id, localDate, 'done');
      }
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update habit');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteHabit = async (habit: Habit) => {
    setBusyId(habit.id);
    try {
      await daypilotApi.deleteHabit(habit.id);
      toast.success(`Removed "${habit.title}"`);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete habit');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    try {
      await daypilotApi.createHabit(newTitle.trim());
      setNewTitle('');
      setAdding(false);
      toast.success('Habit planted in your garden');
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create habit');
    }
  };

  return (
    <section className="dp-glass rounded-[20px] p-4">
      <div className="flex items-center justify-between gap-2">
        <h3
          className="text-[10px] font-semibold uppercase tracking-[0.22em]"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          Habit garden
        </h3>
        <div className="flex items-center gap-2">
          <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            {doneSet.size}/{habits.length} blooming
          </span>
          <button
            type="button"
            aria-label="Add habit"
            onClick={() => setAdding((v) => !v)}
            className="flex h-6 w-6 items-center justify-center rounded-full cursor-pointer transition"
            style={{
              border: '1px solid var(--color-border)',
              color: 'var(--color-accent)',
            }}
          >
            <Plus size={13} />
          </button>
        </div>
      </div>

      {habits.length === 0 ? (
        <p className="mt-3 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
          Plant a daily habit (like Stretch, Walk, or Read) and watch it bloom as you check it off.
        </p>
      ) : (
        <div className="mt-2.5 grid grid-cols-3 gap-2">
          {habits.map((h, idx) => {
            const blooming = doneSet.has(h.id);
            const color = PETAL_COLORS[idx % PETAL_COLORS.length];
            return (
              <div key={h.id} className="group relative">
                <button
                  type="button"
                  disabled={busyId === h.id}
                  aria-pressed={blooming}
                  aria-label={`${h.title}: ${blooming ? 'done' : 'not done'}`}
                  onClick={() => void toggleHabit(h)}
                  className="flex w-full flex-col items-center rounded-2xl px-1.5 py-2 transition cursor-pointer"
                  style={{
                    border: `1px solid ${blooming ? 'var(--color-border)' : 'transparent'}`,
                    background: blooming ? 'var(--color-accent-subtle)' : 'transparent',
                    opacity: blooming ? 1 : 0.72,
                  }}
                >
                  <Flower color={color} blooming={blooming} />
                  <span
                    className="mt-1 flex items-center gap-1 text-[11px] font-medium text-center leading-tight"
                    style={{ color: 'var(--color-text)' }}
                  >
                    <span className="truncate max-w-[78px]">{h.title}</span>
                    <span
                      className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full"
                      style={{
                        background: blooming ? 'var(--color-accent)' : 'transparent',
                        color: blooming ? 'var(--color-on-accent)' : 'transparent',
                        border: blooming ? 'none' : '1px solid var(--color-border)',
                      }}
                    >
                      <Check size={9} strokeWidth={3.5} />
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  disabled={busyId === h.id}
                  aria-label={`Delete ${h.title}`}
                  title={`Delete ${h.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteHabit(h);
                  }}
                  className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-85 transition cursor-pointer"
                  style={{
                    background: 'color-mix(in srgb, var(--color-bg) 82%, transparent)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  <Trash2 size={10} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {adding && (
        <form onSubmit={(e) => void handleAddHabit(e)} className="mt-3 flex gap-1.5">
          <input
            autoFocus
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="e.g. Morning walk"
            className="flex-1 min-w-0 rounded-xl px-2.5 py-1.5 text-xs outline-none"
            style={{
              background: 'var(--color-input-bg)',
              color: 'var(--color-text)',
              border: '1px solid var(--color-border)',
            }}
          />
          <button
            type="submit"
            className="rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer"
            style={{
              background: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            Add
          </button>
        </form>
      )}
    </section>
  );
}
