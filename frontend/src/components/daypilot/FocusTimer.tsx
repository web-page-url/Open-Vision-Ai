import { useEffect, useState } from 'react';
import { Play, Pause, CheckCircle2, XCircle, Sparkles, Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  computeLiveFocusSeconds,
  daypilotApi,
  formatSecMMSS,
  type Distraction,
  type FocusSession,
} from '../../lib/daypilotApi';

const PRESETS = [
  { label: '2m', min: 2 },
  { label: '10m', min: 10 },
  { label: '25m', min: 25 },
  { label: '45m', min: 45 },
  { label: '50m', min: 50 },
  { label: '10m Break', min: 10, isBreak: true },
];

interface FocusTimerProps {
  focus: FocusSession | null;
  distractions: Distraction[];
  onRefresh: () => void;
}

export function FocusTimer({ focus, distractions, onRefresh }: FocusTimerProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [customLabel, setCustomLabel] = useState('Deep Focus');
  const [distractionText, setDistractionText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!focus || focus.status !== 'running') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    const handlePromoteDistraction = async (distractionId: string) => {
    try {
      await daypilotApi.promoteDistraction(distractionId, 'life');
      toast.success('Promoted to Today task.');
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Promote failed');
    }
  };

  return () => window.clearInterval(id);
  }, [focus]);

  const live = focus ? computeLiveFocusSeconds(focus, nowMs) : null;
  const pct =
    focus && live && focus.target_sec > 0
      ? Math.min(100, Math.round((live.elapsedSec / focus.target_sec) * 100))
      : 0;

  const handleStart = async (min: number, labelOverride?: string) => {
    setBusy(true);
    try {
      await daypilotApi.startFocus({
        label: labelOverride || customLabel.trim() || 'Deep Focus',
        target_min: min,
      });
      setNowMs(Date.now());
      window.dispatchEvent(new Event('daypilot:refresh'));
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to start focus timer');
    } finally {
      setBusy(false);
    }
  };

  const handleAction = async (action: 'pause' | 'resume' | 'complete' | 'cancel') => {
    if (!focus) return;
    setBusy(true);
    try {
      await daypilotApi.actionFocus(action, focus.id);
      if (action === 'complete') toast.success('Focus block completed.');
      window.dispatchEvent(new Event('daypilot:refresh'));
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Timer action failed');
    } finally {
      setBusy(false);
    }
  };

  const handleParkDistraction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!distractionText.trim()) return;
    try {
      await daypilotApi.addDistraction(distractionText.trim(), focus?.id ?? null);
      setDistractionText('');
      toast.success('Parked in Distraction Pad — stay in flow.');
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to park distraction');
    }
  };

  const handlePromoteDistraction = async (distractionId: string) => {
    try {
      await daypilotApi.promoteDistraction(distractionId, 'life');
      toast.success('Promoted to Today task.');
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Promote failed');
    }
  };

  return (
    <div
      className="rounded-xl p-4 space-y-3"
      style={{
        background: 'var(--color-bg-secondary)',
        border: '1px solid var(--color-border)',
      }}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles size={16} style={{ color: 'var(--color-accent)' }} />
          <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
            Timestamp Focus Timer
          </h3>
        </div>
        {focus && (
          <span
            className="text-[11px] px-2 py-0.5 rounded-full uppercase tracking-wider"
            style={{
              background: focus.status === 'running' ? 'rgba(16,185,129,0.15)' : 'rgba(245,158,11,0.15)',
              color: focus.status === 'running' ? '#10b981' : '#f59e0b',
            }}
          >
            {focus.status}
          </span>
        )}
      </div>

      {focus && live ? (
        <div className="space-y-3">
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-3xl font-mono font-bold tracking-tight" style={{ color: 'var(--color-text)' }}>
                {formatSecMMSS(live.remainingSec)}
              </div>
              <div className="text-xs truncate max-w-[220px]" style={{ color: 'var(--color-text-secondary)' }}>
                {focus.label}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {focus.status === 'running' ? (
                <button
                  disabled={busy}
                  onClick={() => handleAction('pause')}
                  className="p-2 rounded-lg cursor-pointer"
                  style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
                  title="Pause"
                >
                  <Pause size={15} />
                </button>
              ) : (
                <button
                  disabled={busy}
                  onClick={() => handleAction('resume')}
                  className="p-2 rounded-lg cursor-pointer"
                  style={{ background: 'var(--color-accent)', color: '#fff' }}
                  title="Resume"
                >
                  <Play size={15} />
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => handleAction('complete')}
                className="p-2 rounded-lg cursor-pointer"
                style={{ background: 'rgba(16,185,129,0.18)', color: '#10b981' }}
                title="Complete"
              >
                <CheckCircle2 size={15} />
              </button>
              <button
                disabled={busy}
                onClick={() => handleAction('cancel')}
                className="p-2 rounded-lg cursor-pointer"
                style={{ background: 'rgba(239,68,68,0.15)', color: '#ef4444' }}
                title="Cancel"
              >
                <XCircle size={15} />
              </button>
            </div>
          </div>
          <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--color-bg-tertiary)' }}>
            <div
              className="h-full transition-all duration-500"
              style={{ width: `${pct}%`, background: 'var(--color-accent)' }}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <input
            type="text"
            value={customLabel}
            onChange={(e) => setCustomLabel(e.target.value)}
            placeholder="Focus block label..."
            className="w-full px-3 py-1.5 rounded-lg text-xs outline-none"
            style={{
              background: 'var(--color-bg)',
              color: 'var(--color-text)',
              border: '1px solid var(--color-border)',
            }}
          />
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                disabled={busy}
                onClick={() => handleStart(p.min, p.isBreak ? 'Recovery Break' : undefined)}
                className="px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors"
                style={{
                  background: 'var(--color-bg-tertiary)',
                  color: 'var(--color-text)',
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Distraction Parking Lot */}
      <div className="pt-2 border-t" style={{ borderColor: 'var(--color-border)' }}>
        <form onSubmit={handleParkDistraction} className="flex gap-1.5">
          <input
            type="text"
            value={distractionText}
            onChange={(e) => setDistractionText(e.target.value)}
            placeholder="Park a distraction & stay in flow..."
            className="flex-1 px-2.5 py-1.5 rounded-lg text-xs outline-none"
            style={{
              background: 'var(--color-bg)',
              color: 'var(--color-text)',
              border: '1px solid var(--color-border)',
            }}
          />
          <button
            type="submit"
            className="px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
            style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
            title="Park distraction"
          >
            <Plus size={14} />
          </button>
        </form>
        {distractions.length > 0 && (
          <ul className="mt-2 space-y-1 max-h-24 overflow-y-auto">
            {distractions.slice(0, 5).map((d) => (
              <li
                key={d.id}
                className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded"
                style={{
                  background: 'var(--color-bg)',
                  color: 'var(--color-text-secondary)',
                }}
              >
                <span className="truncate">• {d.text}</span>
                {d.promoted_task_id ? (
                  <span className="text-[10px] text-emerald-400 shrink-0">Promoted</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handlePromoteDistraction(d.id)}
                    className="text-[10px] px-1.5 py-0.5 rounded cursor-pointer shrink-0"
                    style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
                    title="Promote to Today task"
                  >
                    + Task
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
