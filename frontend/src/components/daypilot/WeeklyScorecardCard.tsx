import { useEffect, useState } from 'react';
import { ArrowRight, Check, Loader2, Square, TrendingUp, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type WeeklyReviewData } from '../../lib/daypilotApi';
import { speakCopilotText, type SpeechPlaybackHandle } from '../../lib/copilotStream';

export interface WeeklyScorecardCardProps {
  /** Optional snapshot override for deterministic SSR render tests. */
  initialData?: WeeklyReviewData | null;
}

export function WeeklyScorecardCard({ initialData }: WeeklyScorecardCardProps = {}) {
  const [data, setData] = useState<WeeklyReviewData | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [speaking, setSpeaking] = useState(false);
  const [speechHandle, setSpeechHandle] = useState<SpeechPlaybackHandle | null>(null);
  const [carriedOver, setCarriedOver] = useState(false);

  useEffect(() => {
    if (initialData) return;
    let alive = true;
    daypilotApi
      .getWeeklyReview()
      .then((res) => {
        if (alive) setData(res);
      })
      .catch(() => {
        // ignore if offline
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [initialData]);

  useEffect(() => {
    return () => {
      speechHandle?.stop();
    };
  }, [speechHandle]);

  if (loading || !data) {
    return null;
  }

  const handleToggleSpeak = () => {
    if (speaking && speechHandle) {
      speechHandle.stop();
      setSpeechHandle(null);
      setSpeaking(false);
      return;
    }
    const handle = speakCopilotText(data.spoken_summary, {
      onStart: () => setSpeaking(true),
      onEnd: () => {
        setSpeaking(false);
        setSpeechHandle(null);
      },
    });
    setSpeechHandle(handle);
  };

  const handleCarryover = async () => {
    const ids = data.monday_carryover_candidates.map((c) => c.id);
    if (!ids.length) return;
    try {
      const res = await daypilotApi.applyMondayCarryover(ids, data.next_monday);
      setCarriedOver(true);
      toast.success(`Scheduled ${res.moved_count} priority task(s) for Monday (${res.target_date})`);
      window.dispatchEvent(new Event('daypilot:refresh'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Carryover failed');
    }
  };

  return (
    <div
      className="rounded-xl p-4 space-y-3"
      style={{
        background: 'var(--color-bg-secondary)',
        border: '1px solid color-mix(in srgb, var(--color-accent) 30%, var(--color-border))',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp size={16} style={{ color: 'var(--color-accent)' }} />
          <div>
            <h3 className="text-sm font-semibold">Weekly Executive Scorecard</h3>
            <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              {data.start_date} → {data.end_date}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleSpeak}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
            style={{
              background: 'var(--color-bg-tertiary)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text)',
            }}
          >
            {speaking ? <Square size={12} style={{ color: 'var(--color-accent)' }} /> : <Volume2 size={13} style={{ color: 'var(--color-accent)' }} />}
            {speaking ? 'Stop Digest' : 'Read Aloud'}
          </button>
          {data.monday_carryover_candidates.length > 0 && (
            <button
              type="button"
              disabled={carriedOver}
              onClick={() => void handleCarryover()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60"
              style={{ background: 'var(--color-accent)', color: '#fff' }}
            >
              {carriedOver ? <Check size={12} /> : <ArrowRight size={12} />}
              {carriedOver ? 'Carried to Monday' : `Carry Top-${data.monday_carryover_candidates.length} to Monday`}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="rounded-lg p-2.5" style={{ background: 'var(--color-bg-tertiary)' }}>
          <div className="text-base font-bold" style={{ color: 'var(--color-accent)' }}>
            {data.deep_work_hours}h
          </div>
          <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            Deep Work ({data.office_hours}h off · {data.youtube_hours}h YT)
          </div>
        </div>
        <div className="rounded-lg p-2.5" style={{ background: 'var(--color-bg-tertiary)' }}>
          <div className="text-base font-bold">
            {data.tasks_completed} ({data.completion_rate_pct}%)
          </div>
          <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            Tasks Completed
          </div>
        </div>
        <div className="rounded-lg p-2.5" style={{ background: 'var(--color-bg-tertiary)' }}>
          <div className="text-base font-bold">
            {data.videos_shipped} shipped · {data.videos_in_progress} active
          </div>
          <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            YouTube Velocity
          </div>
        </div>
        <div className="rounded-lg p-2.5" style={{ background: 'var(--color-bg-tertiary)' }}>
          <div className="text-base font-bold">{data.habit_completion_pct}%</div>
          <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            {data.top_streak_habit ? `Top: ${data.top_streak_habit}` : 'Habit Consistency'}
          </div>
        </div>
      </div>

      <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
        <strong style={{ color: 'var(--color-text)' }}>Digest:</strong> {data.spoken_summary}
      </p>
    </div>
  );
}
