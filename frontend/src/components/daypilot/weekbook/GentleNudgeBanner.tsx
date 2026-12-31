import { useCallback, useEffect, useState } from 'react';
import { Bell, Check, Clock, GlassWater, Moon, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type DueBriefingItem } from '../../../lib/daypilotApi';

interface GentleNudgeBannerProps {
  onActionApplied?: () => void;
}

export function GentleNudgeBannerView({
  nudge,
  busy,
  onAck,
  onSnooze,
  onLogWater,
}: {
  nudge: DueBriefingItem;
  busy: boolean;
  onAck: () => void;
  onSnooze: () => void;
  onLogWater: () => void;
}) {
  const Icon =
    nudge.kind === 'hydration'
      ? GlassWater
      : nudge.kind === 'wind_down' || nudge.kind === 'eod'
        ? Moon
        : nudge.kind === 'sprint_end'
          ? Sparkles
          : Bell;

  const titleMap: Record<string, string> = {
    hydration: 'Hydration check',
    wind_down: 'Sleep wind-down',
    sprint_end: 'Focus sprint complete',
    eod: 'Evening wrap-up',
    morning: 'Morning check-in',
  };

  return (
    <div
      role="status"
      className="dp-glass rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
      style={{
        border: '1px solid var(--color-accent)',
      }}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <span
          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
          style={{
            background: 'var(--color-accent-subtle)',
            color: 'var(--color-accent)',
          }}
        >
          <Icon size={14} />
        </span>
        <div className="min-w-0">
          <div
            className="text-[10px] font-semibold uppercase tracking-[0.2em]"
            style={{ color: 'var(--color-accent)' }}
          >
            {titleMap[nudge.kind] ?? 'Gentle nudge'}
          </div>
          <p className="text-xs leading-relaxed mt-0.5" style={{ color: 'var(--color-text)' }}>
            {nudge.spoken_text}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {nudge.kind === 'hydration' && (
          <button
            type="button"
            disabled={busy}
            onClick={onLogWater}
            className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold cursor-pointer transition disabled:opacity-50"
            style={{
              background: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            <GlassWater size={11} /> +1 Glass
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={onSnooze}
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition disabled:opacity-50"
          style={{
            border: '1px solid var(--color-border)',
            color: 'var(--color-text-secondary)',
          }}
        >
          <Clock size={11} /> Snooze 30m
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onAck}
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition disabled:opacity-50"
          style={{
            background: 'var(--color-bg)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        >
          <Check size={11} /> Got it
        </button>
        <button
          type="button"
          disabled={busy}
          aria-label="Dismiss nudge"
          onClick={onAck}
          className="p-1 cursor-pointer"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}

export function GentleNudgeBanner({ onActionApplied }: GentleNudgeBannerProps) {
  const [nudge, setNudge] = useState<DueBriefingItem | null>(null);
  const [busy, setBusy] = useState(false);

  const poll = useCallback(async () => {
    try {
      const res = await daypilotApi.getDueBriefing();
      setNudge(res.briefing);
    } catch {
      // keep quiet on transient errors
    }
  }, []);

  useEffect(() => {
    void poll();
    const id = window.setInterval(() => void poll(), 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [poll]);

  if (!nudge) return null;

  const handleAck = async () => {
    setBusy(true);
    try {
      await daypilotApi.ackBriefing(nudge.id, {
        status: 'dismissed',
        kind: nudge.kind,
        ref_key: nudge.ref_key,
      });
      setNudge(null);
    } catch {
      setNudge(null);
    } finally {
      setBusy(false);
    }
  };

  const handleSnooze = async () => {
    setBusy(true);
    try {
      await daypilotApi.ackBriefing(nudge.id, {
        status: 'snoozed',
        snooze_min: 30,
        kind: nudge.kind,
        ref_key: nudge.ref_key,
      });
      toast.info('Snoozed for 30 minutes');
      setNudge(null);
    } catch {
      setNudge(null);
    } finally {
      setBusy(false);
    }
  };

  const handleLogWater = async () => {
    setBusy(true);
    try {
      await daypilotApi.updateWellness({ hydration_delta: 1 });
      await daypilotApi.ackBriefing(nudge.id, {
        status: 'spoken',
        kind: nudge.kind,
        ref_key: nudge.ref_key,
      });
      toast.success('Logged +1 glass of water');
      setNudge(null);
      onActionApplied?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not log water');
    } finally {
      setBusy(false);
    }
  };

  return (
    <GentleNudgeBannerView
      nudge={nudge}
      busy={busy}
      onAck={() => void handleAck()}
      onSnooze={() => void handleSnooze()}
      onLogWater={() => void handleLogWater()}
    />
  );
}
