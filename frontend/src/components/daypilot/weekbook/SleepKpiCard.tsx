import { useCallback, useEffect, useState } from 'react';
import { Check, Moon, X } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type SleepEvaluation } from '../../../lib/daypilotApi';

interface SleepKpiCardProps {
  sleep: SleepEvaluation;
  selectedDate: string;
  onUpdated?: () => void;
}

const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function dayIndexMon0(iso: string): number {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return 0;
  const g = d.getDay();
  return g === 0 ? 6 : g - 1;
}

export function formatSleepMin(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function SleepKpiCard({ sleep, selectedDate, onUpdated }: SleepKpiCardProps) {
  const [weekDates, setWeekDates] = useState<string[]>([]);
  const [weekLogs, setWeekLogs] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState(false);
  const [draftMin, setDraftMin] = useState<number>(sleep.minutes || 450);
  const [saving, setSaving] = useState(false);

  const loadWeek = useCallback(async () => {
    try {
      const res = await daypilotApi.getSleepWeek(selectedDate);
      setWeekDates(res.dates);
      setWeekLogs(res.logs);
      if (typeof res.logs[selectedDate] === 'number') {
        setDraftMin(res.logs[selectedDate]);
      } else {
        setDraftMin(sleep.minutes || 450);
      }
    } catch {
      // keep silent on transient load issues
    }
  }, [selectedDate, sleep.minutes]);

  useEffect(() => {
    void loadWeek();
  }, [loadWeek]);

  const loggedToday = weekLogs[selectedDate];
  const displayMin = typeof loggedToday === 'number' ? loggedToday : sleep.minutes;
  const todayIdx = dayIndexMon0(selectedDate);

  const handleSave = async () => {
    setSaving(true);
    try {
      await daypilotApi.upsertEnergy({
        local_date: selectedDate,
        morning_energy: null,
        evening_energy: null,
        bedtime_hhmm: sleep.bedtime_hhmm,
        wake_hhmm: sleep.wake_hhmm,
        sleep_min_actual: draftMin,
        notes: '',
      });
      setWeekLogs((prev) => ({ ...prev, [selectedDate]: draftMin }));
      setEditing(false);
      toast.success(`Logged ${formatSleepMin(draftMin)} sleep`);
      onUpdated?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save sleep');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="dp-glass rounded-[20px] p-4 flex flex-col justify-between min-h-[138px]">
      <div className="flex items-center justify-between gap-2">
        <h3
          className="text-[10px] font-semibold uppercase tracking-[0.22em]"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          Sleep
        </h3>
        <div className="flex items-center gap-1.5">
          {!editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="rounded-full px-2 py-0.5 text-[10px] font-medium cursor-pointer transition"
              style={{
                border: '1px solid var(--color-border)',
                color: 'var(--color-text-secondary)',
              }}
            >
              {typeof loggedToday === 'number' ? 'Edit' : 'Log'}
            </button>
          )}
          <Moon
            size={15}
            style={{ color: sleep.gentle_flag ? '#f59e0b' : 'var(--color-accent)' }}
          />
        </div>
      </div>

      {editing ? (
        <div className="mt-2 space-y-2.5">
          <div className="flex items-center justify-between">
            <span
              className="font-editorial text-2xl italic leading-none"
              style={{ color: 'var(--color-text)' }}
            >
              {formatSleepMin(draftMin)}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={saving}
                aria-label="Cancel sleep log"
                onClick={() => setEditing(false)}
                className="flex h-6 w-6 items-center justify-center rounded-full cursor-pointer"
                style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-secondary)' }}
              >
                <X size={11} />
              </button>
              <button
                type="button"
                disabled={saving}
                aria-label="Save sleep log"
                onClick={() => void handleSave()}
                className="flex h-6 w-6 items-center justify-center rounded-full cursor-pointer"
                style={{ background: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
              >
                <Check size={11} strokeWidth={3} />
              </button>
            </div>
          </div>
          <input
            type="range"
            min={240}
            max={630}
            step={15}
            value={draftMin}
            aria-label="Sleep duration in minutes"
            onChange={(e) => setDraftMin(Number(e.target.value))}
            className="w-full accent-[var(--color-accent)] cursor-pointer"
          />
        </div>
      ) : (
        <>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span
              className="font-editorial text-3xl italic leading-none"
              style={{ color: 'var(--color-text)' }}
            >
              {formatSleepMin(displayMin)}
            </span>
            <span className="text-[10px]" style={{ color: 'var(--color-text-tertiary)' }}>
              {typeof loggedToday === 'number' ? 'logged' : `${sleep.bedtime_hhmm}–${sleep.wake_hhmm}`}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-7 gap-1.5 items-end" aria-hidden>
            {Array.from({ length: 7 }, (_, i) => {
              const dt = weekDates[i];
              const logged = dt ? weekLogs[dt] : undefined;
              const active = i === todayIdx;
              const mins = logged ?? (active ? displayMin : 0);
              const pct = mins > 0 ? Math.min(100, Math.max(24, Math.round((mins / 540) * 100))) : 28;
              return (
                <div
                  key={i}
                  className="flex flex-col items-center gap-1"
                  title={logged ? `${DAY_LETTERS[i]}: ${formatSleepMin(logged)}` : undefined}
                >
                  <div className="h-7 w-full flex items-end">
                    <div
                      className="w-full rounded-[5px] transition-all"
                      style={{
                        height: `${pct}%`,
                        background:
                          active || typeof logged === 'number'
                            ? 'var(--color-accent)'
                            : 'var(--color-border)',
                        opacity: active ? 0.96 : typeof logged === 'number' ? 0.55 : 0.35,
                      }}
                    />
                  </div>
                  <span
                    className="text-[9px] font-medium"
                    style={{
                      color: active ? 'var(--color-accent)' : 'var(--color-text-tertiary)',
                    }}
                  >
                    {DAY_LETTERS[i]}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
