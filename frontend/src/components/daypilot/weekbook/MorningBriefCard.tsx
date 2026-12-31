import { useCallback, useEffect, useState } from 'react';
import { Calendar, Play, RefreshCw, Sparkles, Square, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type UnifiedMorningBrief } from '../../../lib/daypilotApi';

interface MorningBriefCardProps {
  onFocusStarted?: () => void;
  refreshKey?: string;
}

export function MorningBriefCard({ onFocusStarted, refreshKey }: MorningBriefCardProps) {
  const [brief, setBrief] = useState<UnifiedMorningBrief | null>(null);
  const [loading, setLoading] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await daypilotApi.getMorningBrief();
      setBrief(res);
    } catch {
      // stay quiet if offline or unavailable
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const toggleSpeak = () => {
    if (!brief?.spoken) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      toast.info('Browser speech synthesis is unavailable here.');
      return;
    }
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(brief.spoken);
    utt.rate = 1.0;
    utt.onend = () => setSpeaking(false);
    utt.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utt);
  };

  const handleStartTopPriority = async () => {
    if (!brief?.top_action) return;
    setStarting(true);
    try {
      await daypilotApi.startFocus({
        label: brief.top_action,
        target_min: 25,
      });
      toast.success(`Focus sprint started: ${brief.top_action}`);
      onFocusStarted?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not start focus sprint');
    } finally {
      setStarting(false);
    }
  };

  if (!brief) return null;

  return (
    <section
      className="dp-glass rounded-[20px] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
      aria-label="Unified Morning Brief"
    >
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.22em]"
            style={{ color: 'var(--color-accent)' }}
          >
            <Sparkles size={12} /> Morning Brief · {brief.date_label}
          </span>
          {brief.meetings.length > 0 && (
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
              style={{
                background: 'var(--color-accent-subtle)',
                color: 'var(--color-accent)',
              }}
            >
              <Calendar size={10} /> {brief.meetings[0].title} at {brief.meetings[0].time_label}
            </span>
          )}
          <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            {brief.open_tasks_count} open · {brief.completed_tasks_count} done
          </span>
        </div>

        <p
          className="text-sm leading-relaxed"
          style={{ color: 'var(--color-text)' }}
        >
          {brief.spoken}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={toggleSpeak}
          aria-label={speaking ? 'Stop reading morning brief' : 'Read morning brief aloud'}
          className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition"
          style={{
            background: speaking ? 'var(--color-accent-subtle)' : 'var(--color-bg)',
            color: speaking ? 'var(--color-accent)' : 'var(--color-text)',
            border: `1px solid ${speaking ? 'var(--color-accent)' : 'var(--color-border)'}`,
          }}
        >
          {speaking ? <Square size={12} /> : <Volume2 size={13} />}
          {speaking ? 'Stop' : 'Read aloud'}
        </button>

        {brief.top_action && (
          <button
            type="button"
            disabled={starting}
            onClick={() => void handleStartTopPriority()}
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold cursor-pointer transition disabled:opacity-55"
            style={{
              background: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            <Play size={12} /> Start top priority
          </button>
        )}

        <button
          type="button"
          disabled={loading}
          aria-label="Refresh morning brief"
          onClick={() => void load()}
          className="flex h-8 w-8 items-center justify-center rounded-full cursor-pointer transition disabled:opacity-45"
          style={{
            border: '1px solid var(--color-border)',
            color: 'var(--color-text-secondary)',
          }}
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
    </section>
  );
}
