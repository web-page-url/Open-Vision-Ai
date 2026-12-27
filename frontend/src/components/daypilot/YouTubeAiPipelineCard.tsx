import { useState } from 'react';
import { CalendarPlus, Check, Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type YouTubePipelineResponse } from '../../lib/daypilotApi';

export interface YouTubeAiPipelineCardProps {
  onApplied?: () => void;
}

export function YouTubeAiPipelineCard({ onApplied }: YouTubeAiPipelineCardProps) {
  const [title, setTitle] = useState('');
  const [channelKey, setChannelKey] = useState<'ai' | 'ent'>('ai');
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(false);
  const [result, setResult] = useState<YouTubePipelineResponse | null>(null);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setLoading(true);
    setApplied(false);
    try {
      const res = await daypilotApi.generateYouTubePipeline({
        title: title.trim(),
        channel_key: channelKey,
      });
      setResult(res);
      toast.success('AI Pipeline generated (3 hooks + 3-block schedule)');
      onApplied?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate AI pipeline');
    } finally {
      setLoading(false);
    }
  };

  const handleApplySchedule = async () => {
    if (!result?.action_id) return;
    setApplying(true);
    try {
      await daypilotApi.applyDayPlan({ action_id: result.action_id });
      setApplied(true);
      toast.success('Script, Record & Edit blocks added to your calendar!');
      window.dispatchEvent(new Event('daypilot:refresh'));
      onApplied?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not apply schedule');
    } finally {
      setApplying(false);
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
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles size={15} style={{ color: 'var(--color-accent)' }} />
          <h3 className="text-sm font-semibold">One-Click YouTube AI Pipeline</h3>
        </div>
        <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
          3 Hooks · Outline · Ceiling-Safe Schedule
        </span>
      </div>

      <form onSubmit={(e) => void handleGenerate(e)} className="flex flex-wrap items-center gap-2">
        <select
          value={channelKey}
          onChange={(e) => setChannelKey(e.target.value as 'ai' | 'ent')}
          className="rounded-lg px-2.5 py-1.5 text-xs"
          style={{
            background: 'var(--color-bg-tertiary)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        >
          <option value="ai">AI / Tech Channel</option>
          <option value="ent">Entertainment Channel</option>
        </select>

        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Video idea — e.g. 'Local AI Agent OS on RTX 5070 Ti'"
          className="flex-1 min-w-[200px] rounded-lg px-3 py-1.5 text-xs outline-none"
          style={{
            background: 'var(--color-bg-tertiary)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        />

        <button
          type="submit"
          disabled={loading || !title.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
          style={{ background: 'var(--color-accent)', color: '#fff' }}
        >
          {loading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
          Build Pipeline
        </button>
      </form>

      {result && (
        <div
          className="rounded-lg p-3 space-y-2.5 text-xs"
          style={{
            background: 'var(--color-bg-tertiary)',
            border: '1px solid var(--color-border)',
          }}
        >
          <div>
            <div className="font-semibold mb-1">3 Hook Options</div>
            <ul className="space-y-1 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              {result.hooks.map((h, i) => (
                <li key={i}>• {h}</li>
              ))}
            </ul>
          </div>

          <div>
            <div className="font-semibold mb-1">Outline Beats</div>
            <ul className="space-y-0.5 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              {result.outline_beats.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </div>

          {result.proposed_blocks.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2" style={{ borderTop: '1px solid var(--color-border)' }}>
              <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                {result.proposed_blocks.length} production blocks ready (Script → Record → Edit)
              </span>
              {applied ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold" style={{ color: 'var(--color-accent)' }}>
                  <Check size={12} /> Scheduled
                </span>
              ) : (
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => void handleApplySchedule()}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                  style={{ background: 'var(--color-accent)', color: '#fff' }}
                >
                  {applying ? <Loader2 size={12} className="animate-spin" /> : <CalendarPlus size={12} />}
                  Apply 3-Block Schedule
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
