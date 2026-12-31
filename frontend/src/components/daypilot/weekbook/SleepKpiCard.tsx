import { Moon } from 'lucide-react';
import type { SleepEvaluation } from '../../../lib/daypilotApi';

interface SleepKpiCardProps {
  sleep: SleepEvaluation;
  selectedDate: string;
}

const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function dayIndexMon0(iso: string): number {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return 0;
  const g = d.getDay();
  return g === 0 ? 6 : g - 1;
}

export function SleepKpiCard({ sleep, selectedDate }: SleepKpiCardProps) {
  const todayIdx = dayIndexMon0(selectedDate);
  const ratio = Math.min(1, Math.max(0.35, sleep.minutes / 510));
  const bars = [0.62, 0.72, 0.68, 0.64, 0.7, 0.88, 0.76];
  bars[todayIdx] = Math.max(0.55, ratio);

  return (
    <section className="dp-glass rounded-[20px] p-4 flex flex-col justify-between min-h-[138px]">
      <div className="flex items-center justify-between">
        <h3
          className="text-[10px] font-semibold uppercase tracking-[0.22em]"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          Sleep
        </h3>
        <Moon
          size={15}
          style={{ color: sleep.gentle_flag ? '#f59e0b' : 'var(--color-accent)' }}
        />
      </div>

      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span
          className="font-editorial text-3xl italic leading-none"
          style={{ color: 'var(--color-text)' }}
        >
          {sleep.hours_label}
        </span>
        <span className="text-[10px]" style={{ color: 'var(--color-text-tertiary)' }}>
          {sleep.bedtime_hhmm}–{sleep.wake_hhmm}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-7 gap-1.5 items-end" aria-hidden>
        {bars.map((h, i) => {
          const active = i === todayIdx;
          return (
            <div key={i} className="flex flex-col items-center gap-1">
              <div className="h-7 w-full flex items-end">
                <div
                  className="w-full rounded-[5px] transition-all"
                  style={{
                    height: `${Math.round(h * 100)}%`,
                    background: active ? 'var(--color-accent)' : 'var(--color-border)',
                    opacity: active ? 0.95 : 0.6,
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
    </section>
  );
}
