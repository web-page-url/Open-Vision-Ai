import { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type FocusSession } from '../../../lib/daypilotApi';

interface FocusKpiCardProps {
  focus: FocusSession | null;
  defaultLabel?: string;
  defaultTaskId?: string | null;
  onChanged: () => void;
}

function formatMMSS(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function FocusKpiCard({
  focus,
  defaultLabel = 'Deep Focus Sprint',
  defaultTaskId = null,
  onChanged,
}: FocusKpiCardProps) {
  const [remaining, setRemaining] = useState<number>(focus?.remaining_sec ?? 25 * 60);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setRemaining(focus?.remaining_sec ?? 25 * 60);
  }, [focus?.id, focus?.remaining_sec, focus?.status]);

  useEffect(() => {
    if (!focus || focus.status !== 'running') return;
    const id = window.setInterval(() => {
      setRemaining((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [focus?.id, focus?.status]);

  const running = focus?.status === 'running';
  const paused = focus?.status === 'paused';

  const handleToggle = async () => {
    setBusy(true);
    try {
      if (!focus) {
        await daypilotApi.startFocus({
          task_id: defaultTaskId ?? undefined,
          label: defaultLabel,
          target_min: 25,
        });
        toast.success('Focus sprint started');
      } else if (running) {
        await daypilotApi.actionFocus('pause', focus.id);
      } else if (paused) {
        await daypilotApi.actionFocus('resume', focus.id);
      }
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Focus action failed');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    try {
      if (focus) {
        await daypilotApi.actionFocus('cancel', focus.id);
        onChanged();
      } else {
        setRemaining(25 * 60);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not reset focus');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="dp-glass rounded-[20px] p-4 flex flex-col justify-between min-h-[138px]">
      <div className="flex items-center justify-between gap-2">
        <h3
          className="text-[10px] font-semibold uppercase tracking-[0.22em]"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          Focus timer
        </h3>
        {focus && (
          <span
            className="text-[10px] truncate max-w-[120px]"
            style={{ color: 'var(--color-accent)' }}
            title={focus.label}
          >
            {focus.label}
          </span>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <span
          className="font-editorial text-3xl italic leading-none tabular-nums"
          style={{ color: 'var(--color-text)' }}
        >
          {formatMMSS(remaining)}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            aria-label="Reset focus timer"
            onClick={() => void handleReset()}
            className="flex h-8 w-8 items-center justify-center rounded-full cursor-pointer transition disabled:opacity-40"
            style={{
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-secondary)',
            }}
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            disabled={busy}
            aria-label={running ? 'Pause focus timer' : 'Start focus timer'}
            onClick={() => void handleToggle()}
            className="flex h-8 w-8 items-center justify-center rounded-full cursor-pointer transition disabled:opacity-40"
            style={{
              background: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            {running ? <Pause size={13} /> : <Play size={13} className="translate-x-[1px]" />}
          </button>
        </div>
      </div>

      {/* Calm Sinusoidal Focus Wave */}
      <div className="mt-3 h-5 w-full overflow-hidden" aria-hidden>
        <svg viewBox="0 0 240 22" className="h-full w-full" preserveAspectRatio="none">
          <g className={running ? 'wb-wave-running' : undefined}>
            <path
              d="M0 11 Q 15 3, 30 11 T 60 11 T 90 11 T 120 11 T 150 11 T 180 11 T 210 11 T 240 11 T 270 11 T 300 11"
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth="1.8"
              opacity={running ? 0.95 : 0.45}
              strokeLinecap="round"
            />
          </g>
        </svg>
      </div>
    </section>
  );
}
