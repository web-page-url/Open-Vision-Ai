import { useEffect, useState } from 'react';
import {
  Check,
  CheckSquare,
  Cpu,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  formatMinHHMM,
  type AIMode,
  type PendingAction,
  type ProposedDayPlan,
} from '../../lib/daypilotApi';

const PROMPT_CHIPS: Array<{ label: string; prompt: string }> = [
  { label: '✨ Plan my perfect day', prompt: 'Plan my perfect day based on my open tasks, free slots, and protected anchors.' },
  { label: '⏪ Yesterday → Tomorrow', prompt: 'Check what I did yesterday, what carried over, and build my ideal schedule for tomorrow.' },
  { label: '⚡ Light recovery day', prompt: 'I have low energy today. Build a gentle, low-friction recovery schedule.' },
  { label: '🎬 Fit a YouTube sprint', prompt: 'Find the best free slot to fit a 45-minute YouTube sprint without violating my creator ceiling.' },
  { label: '📅 Optimize my week', prompt: 'Review my upcoming 7-day horizon and suggest the highest-leverage priorities.' },
];

interface AiOmnibarProps {
  aiMode: AIMode;
  allowCloudCareer: boolean;
  externalPrompt?: string | null;
  onClearExternalPrompt?: () => void;
  onModeChanged: () => void;
  onPlanApplied: () => void;
}

export function AiOmnibar({
  aiMode,
  allowCloudCareer,
  externalPrompt,
  onClearExternalPrompt,
  onModeChanged,
  onPlanApplied,
}: AiOmnibarProps) {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  const [fallbackNote, setFallbackNote] = useState<string | null>(null);
  const [planAction, setPlanAction] = useState<PendingAction | null>(null);
  const [plan, setPlan] = useState<ProposedDayPlan | null>(null);
  const [selectedBlocks, setSelectedBlocks] = useState<Set<number>>(new Set());
  const [selectedTasks, setSelectedTasks] = useState<Set<number>>(new Set());
  const [selectedUpdates, setSelectedUpdates] = useState<Set<number>>(new Set());
  const [applying, setApplying] = useState(false);

  const runPrompt = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setBusy(true);
    setFallbackNote(null);
    try {
      const res = await daypilotApi.runCoach({ prompt: trimmed, persona: 'jarvis' });
      setReply(res.message || res.reply || 'Plan ready.');
      if (res.fallback_used) {
        setFallbackNote('Offline planner fallback used (local/cloud LLM unavailable).');
      }
      const actions = res.proposed_actions ?? res.actions ?? [];
      const dayPlanAct = actions.find((a) => a.kind === 'day_plan') ?? null;
      if (dayPlanAct && res.proposed_plan) {
        setPlanAction(dayPlanAct);
        setPlan(res.proposed_plan);
        setSelectedBlocks(new Set(res.proposed_plan.blocks.map((_, i) => i)));
        setSelectedTasks(new Set(res.proposed_plan.new_tasks.map((_, i) => i)));
        setSelectedUpdates(new Set((res.proposed_plan.task_updates ?? []).map((_, i) => i)));
      } else {
        setPlanAction(null);
        setPlan(null);
      }
      setPrompt('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI request failed');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (externalPrompt) {
      setPrompt(externalPrompt);
      void runPrompt(externalPrompt);
      onClearExternalPrompt?.();
    }
  }, [externalPrompt, onClearExternalPrompt]);

  const switchMode = async (next: AIMode) => {
    if (next === aiMode) return;
    try {
      await daypilotApi.patchSettings({ ai_mode: next });
      toast.success(`AI Mode set to ${next.toUpperCase()}`);
      onModeChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change AI mode');
    }
  };

  const toggleBlock = (idx: number) => {
    setSelectedBlocks((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const toggleTask = (idx: number) => {
    setSelectedTasks((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const toggleUpdate = (idx: number) => {
    setSelectedUpdates((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleApplyPlan = async () => {
    if (!planAction) return;
    setApplying(true);
    try {
      const res = await daypilotApi.applyDayPlan({
        action_id: planAction.action_id,
        selected_block_indices: Array.from(selectedBlocks),
        selected_task_indices: Array.from(selectedTasks),
        selected_update_indices: Array.from(selectedUpdates),
      });
      toast.success(
        `Applied plan: ${res.result.created_blocks.length} block(s), ${res.result.created_tasks.length} task(s), ${res.result.updated_tasks.length} update(s)!`,
      );
      setPlanAction(null);
      setPlan(null);
      onPlanApplied();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Apply plan failed');
    } finally {
      setApplying(false);
    }
  };

  const handleDismissPlan = async () => {
    if (planAction) {
      try {
        await daypilotApi.dismissAction(planAction.action_id);
      } catch {
        /* ignore */
      }
    }
    setPlanAction(null);
    setPlan(null);
  };

  return (
    <div className="dp-glass dp-hero-glow rounded-2xl p-4 space-y-3">
      {/* Top Row: AI Omnibar Title + 1-Click Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles size={15} className="text-violet-400" />
          <span className="text-xs font-bold tracking-wide uppercase" style={{ color: 'var(--color-text)' }}>
            AI Day Architect
          </span>
          <span
            className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-medium"
            style={{
              background: aiMode === 'cloud' ? 'rgba(245,158,11,0.15)' : 'rgba(16,185,129,0.15)',
              color: aiMode === 'cloud' ? '#fbbf24' : '#34d399',
            }}
          >
            <ShieldCheck size={11} />
            {aiMode === 'cloud'
              ? allowCloudCareer
                ? 'Cloud · Full Context'
                : 'Cloud · Career Masked'
              : '100% On-Device'}
          </span>
        </div>

        <div className="inline-flex items-center rounded-xl p-0.5 gap-0.5" style={{ background: 'var(--color-bg-tertiary)' }}>
          {(['offline', 'local', 'cloud'] as AIMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => void switchMode(m)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize cursor-pointer transition-transform active:scale-[0.98]"
              style={{
                background: aiMode === m ? 'var(--color-accent)' : 'transparent',
                color: aiMode === m ? '#fff' : 'var(--color-text-secondary)',
              }}
            >
              {m === 'local' && <Cpu size={11} />}
              {m === 'offline' ? 'Offline' : m === 'local' ? 'Local LLM' : 'Cloud LLM'}
            </button>
          ))}
        </div>
      </div>

      {/* Plain-English Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runPrompt(prompt);
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ask AI in plain English — e.g. 'Check what I did yesterday and build my perfect day for tomorrow'..."
          className="flex-1 rounded-xl px-3.5 py-2.5 text-xs outline-none"
          style={{
            background: 'var(--color-bg-secondary)',
            color: 'var(--color-text)',
            border: '1px solid var(--color-border)',
          }}
        />
        <button
          type="submit"
          disabled={busy || !prompt.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-transform active:scale-[0.98] disabled:opacity-50"
          style={{ background: 'var(--color-accent)', color: '#fff' }}
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          Plan
        </button>
      </form>

      {/* 1-Click Prompt Chips */}
      <div className="flex flex-wrap gap-1.5">
        {PROMPT_CHIPS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={busy}
            onClick={() => void runPrompt(chip.prompt)}
            className="text-[11px] px-2.5 py-1 rounded-full cursor-pointer transition-transform active:scale-[0.98]"
            style={{
              background: 'var(--color-bg-secondary)',
              color: 'var(--color-text)',
              border: '1px solid var(--color-border)',
            }}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* AI Reply & Toggleable Plan Preview Card */}
      {reply && (
        <div
          className="rounded-xl p-3.5 space-y-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="text-xs leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--color-text)' }}>
              {reply}
            </div>
            <button
              type="button"
              onClick={() => { setReply(null); setPlan(null); setPlanAction(null); }}
              className="p-1 cursor-pointer shrink-0"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <X size={14} />
            </button>
          </div>

          {fallbackNote && (
            <div className="text-[10px] px-2 py-1 rounded-lg inline-block" style={{ background: 'rgba(245,158,11,0.14)', color: '#fbbf24' }}>
              {fallbackNote}
            </div>
          )}

          {plan && planAction && (
            <div className="pt-2 border-t space-y-2.5" style={{ borderColor: 'var(--color-border)' }}>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-xs font-bold" style={{ color: 'var(--color-text)' }}>
                  Proposed Plan for {plan.local_date}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleDismissPlan()}
                    className="px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                    style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}
                  >
                    Dismiss
                  </button>
                  <button
                    type="button"
                    disabled={
                      applying ||
                      (selectedBlocks.size === 0 &&
                        selectedTasks.size === 0 &&
                        selectedUpdates.size === 0)
                    }
                    onClick={() => void handleApplyPlan()}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                    style={{ background: '#10b981', color: '#fff' }}
                  >
                    {applying ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                    Apply Selected ({selectedBlocks.size + selectedTasks.size + selectedUpdates.size})
                  </button>
                </div>
              </div>

              {plan.blocks.length > 0 && (
                <div className="space-y-1">
                  {plan.blocks.map((b, idx) => {
                    const checked = selectedBlocks.has(idx);
                    return (
                      <button
                        key={`${b.local_date}-${b.start_min}-${idx}`}
                        type="button"
                        onClick={() => toggleBlock(idx)}
                        className="w-full text-left flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
                        style={{
                          background: checked ? 'rgba(16,185,129,0.1)' : 'var(--color-bg-tertiary)',
                          color: 'var(--color-text)',
                        }}
                      >
                        {checked ? <CheckSquare size={14} className="text-emerald-400 shrink-0" /> : <Square size={14} className="shrink-0" />}
                        <span className="tabular-nums font-mono text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                          {formatMinHHMM(b.start_min)}–{formatMinHHMM(b.end_min)}
                        </span>
                        <span className="font-medium truncate">{b.title}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {plan.new_tasks.length > 0 && (
                <div className="space-y-1">
                  {plan.new_tasks.map((t, idx) => {
                    const checked = selectedTasks.has(idx);
                    return (
                      <button
                        key={`${t.title}-${idx}`}
                        type="button"
                        onClick={() => toggleTask(idx)}
                        className="w-full text-left flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
                        style={{
                          background: checked ? 'rgba(59,130,246,0.1)' : 'var(--color-bg-tertiary)',
                          color: 'var(--color-text)',
                        }}
                      >
                        {checked ? <CheckSquare size={14} className="text-blue-400 shrink-0" /> : <Square size={14} className="shrink-0" />}
                        <span className="font-medium truncate">{t.title}</span>
                        <span className="text-[10px] ml-auto" style={{ color: 'var(--color-text-secondary)' }}>
                          {t.pillar} · {t.estimated_min}m
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {(plan.task_updates?.length ?? 0) > 0 && (
                <div className="space-y-1">
                  {plan.task_updates.map((u, idx) => {
                    const checked = selectedUpdates.has(idx);
                    const parts: string[] = [];
                    if (u.scheduled_date) parts.push(`date → ${u.scheduled_date}`);
                    if (u.priority_tier) parts.push(`tier → ${u.priority_tier}`);
                    if (u.is_frog !== undefined && u.is_frog !== null) parts.push(u.is_frog ? 'set Frog' : 'clear Frog');
                    if (u.status) parts.push(`status → ${u.status}`);
                    return (
                      <button
                        key={`${u.task_id}-${idx}`}
                        type="button"
                        onClick={() => toggleUpdate(idx)}
                        className="w-full text-left flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
                        style={{
                          background: checked ? 'rgba(139,92,246,0.12)' : 'var(--color-bg-tertiary)',
                          color: 'var(--color-text)',
                        }}
                      >
                        {checked ? <CheckSquare size={14} className="text-violet-400 shrink-0" /> : <Square size={14} className="shrink-0" />}
                        <span className="font-medium truncate">Update task {u.task_id.slice(0, 8)}</span>
                        <span className="text-[10px] ml-auto" style={{ color: 'var(--color-text-secondary)' }}>
                          {parts.join(' · ') || 'update'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {plan.skipped_conflicts.length > 0 && (
                <div className="text-[10px]" style={{ color: '#fbbf24' }}>
                  Auto-skipped {plan.skipped_conflicts.length} protected/invalid overlap(s).
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
