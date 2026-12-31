import { useCallback, useEffect, useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type HabitsWeekPayload } from '../../../lib/daypilotApi';

interface WeeklyRoutineMatrixProps {
  selectedDate: string;
  refreshNonce?: number;
  onChanged?: () => void;
}

const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export function WeeklyRoutineMatrix({
  selectedDate,
  refreshNonce = 0,
  onChanged,
}: WeeklyRoutineMatrixProps) {
  const [data, setData] = useState<HabitsWeekPayload | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await daypilotApi.getHabitsWeek(selectedDate);
      setData(res);
    } catch {
      // keep silent on transient load issues
    }
  }, [selectedDate]);

  useEffect(() => {
    void load();
  }, [load, refreshNonce]);

  const toggleCell = async (habitId: string, isoDate: string, currentlyDone: boolean) => {
    const key = `${habitId}:${isoDate}`;
    setBusyKey(key);
    try {
      if (currentlyDone) {
        await daypilotApi.deleteHabitLog(habitId, isoDate);
      } else {
        await daypilotApi.logHabit(habitId, isoDate, 'done');
      }
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update routine cell');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteHabit = async (habitId: string, title: string) => {
    setBusyKey(`del:${habitId}`);
    try {
      await daypilotApi.deleteHabit(habitId);
      toast.success(`Removed "${title}"`);
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete routine');
    } finally {
      setBusyKey(null);
    }
  };

  if (!data || data.habits.length === 0) return null;

  let doneTotal = 0;
  for (const h of data.habits) {
    for (const dt of data.dates) {
      if (data.logs[h.id]?.[dt] === 'done') doneTotal += 1;
    }
  }
  const possible = data.habits.length * 7;

  return (
    <section className="dp-glass rounded-[20px] p-4">
      <div className="flex items-center justify-between gap-2">
        <h3
          className="text-[10px] font-semibold uppercase tracking-[0.22em]"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          Weekly routines
        </h3>
        <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
          {doneTotal}/{possible} this week
        </span>
      </div>

      <div className="mt-3 grid grid-cols-[1fr_repeat(7,24px)] items-center gap-x-1 text-center">
        <span />
        {data.dates.map((dt, i) => {
          const isSelected = dt === selectedDate;
          return (
            <span
              key={dt}
              className="text-[10px] font-semibold"
              style={{
                color: isSelected ? 'var(--color-accent)' : 'var(--color-text-tertiary)',
              }}
            >
              {DAY_LETTERS[i]}
            </span>
          );
        })}
      </div>

      <div className="mt-2 space-y-2">
        {data.habits.map((h) => (
          <div key={h.id} className="group grid grid-cols-[1fr_repeat(7,24px)] items-center gap-x-1">
            <div className="flex min-w-0 items-center gap-1 pr-1">
              <span
                className="truncate text-xs font-medium"
                style={{ color: 'var(--color-text)' }}
                title={h.title}
              >
                {h.title}
              </span>
              <button
                type="button"
                disabled={busyKey === `del:${h.id}`}
                aria-label={`Delete ${h.title}`}
                title={`Delete ${h.title}`}
                onClick={() => void handleDeleteHabit(h.id, h.title)}
                className="shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer p-0.5 rounded"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                <Trash2 size={11} />
              </button>
            </div>
            {data.dates.map((dt) => {
              const done = data.logs[h.id]?.[dt] === 'done';
              const key = `${h.id}:${dt}`;
              return (
                <button
                  key={dt}
                  type="button"
                  disabled={busyKey === key}
                  aria-label={`${h.title} on ${dt}: ${done ? 'done' : 'not done'}`}
                  aria-pressed={done}
                  onClick={() => void toggleCell(h.id, dt, done)}
                  className="mx-auto flex h-[20px] w-[20px] items-center justify-center rounded-[6px] transition cursor-pointer"
                  style={{
                    background: done ? 'var(--color-accent)' : 'transparent',
                    color: done ? 'var(--color-on-accent)' : 'transparent',
                    border: `1px solid ${done ? 'var(--color-accent)' : 'var(--color-border)'}`,
                  }}
                >
                  <Check size={11} strokeWidth={3.5} />
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
