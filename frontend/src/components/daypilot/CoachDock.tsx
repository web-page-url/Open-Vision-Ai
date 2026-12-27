import { useEffect, useState } from 'react';
import { Bot, Check, Send, Sparkles, Zap, CalendarRange, Flame, Sunset, ShieldCheck, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type CoachChatMessage, type PendingAction } from '../../lib/daypilotApi';

const PERSONAS = [
  { id: 'jarvis', label: 'J.A.R.V.I.S. · Calm Strategist' },
  { id: 'ultron', label: 'Ultron · Accountability' },
  { id: 'friday', label: 'F.R.I.D.A.Y. · AI Channel' },
  { id: 'edith', label: 'E.D.I.T.H. · Ent Channel' },
  { id: 'jocasta', label: 'Jocasta · Privacy Guard' },
  { id: 'karen', label: 'Karen · Gentle Recovery' },
  { id: 'vision', label: 'Vision · Weekly Analyst' },
];

interface CoachDockProps {
  onApplied: () => void;
}

export function CoachDock({ onApplied }: CoachDockProps) {
  const [persona, setPersona] = useState('jarvis');
  const [prompt, setPrompt] = useState('');
  const [reply, setReply] = useState<{ persona: string; message: string } | null>(null);
  const [actions, setActions] = useState<PendingAction[]>([]);
  const [history, setHistory] = useState<CoachChatMessage[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void daypilotApi
      .getCoachHistory(12)
      .then((res) => setHistory(res.messages))
      .catch(() => {});
  }, []);

  const run = async (opts: { prompt?: string; playbook?: string }) => {
    setBusy(true);
    try {
      const res = await daypilotApi.runCoach({
        persona,
        prompt: opts.prompt ?? '',
        playbook: opts.playbook,
      });
      setReply({ persona: res.persona, message: res.message });
      setActions(res.actions);
      const hist = await daypilotApi.getCoachHistory(12);
      setHistory(hist.messages);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Coach request failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    const text = prompt.trim();
    setPrompt('');
    await run({ prompt: text });
  };

  const handleApprove = async (actionId: string) => {
    try {
      const res = await daypilotApi.applyAction(actionId);
      setActions((prev) =>
        prev.map((a) => (a.action_id === actionId ? res.action : a)),
      );
      toast.success('Approved & applied!');
      window.dispatchEvent(new Event('daypilot:refresh'));
      onApplied();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not apply action');
    }
  };

  const handleDismiss = async (actionId: string) => {
    try {
      const res = await daypilotApi.dismissAction(actionId);
      setActions((prev) =>
        prev.map((a) => (a.action_id === actionId ? res.action : a)),
      );
      toast.info('Action dismissed.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Dismiss failed');
    }
  };

  const handleClearHistory = async () => {
    try {
      await daypilotApi.clearCoachHistory();
      setHistory([]);
      setReply(null);
      setActions([]);
      toast.success('Coach chat cleared.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Clear failed');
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
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bot size={16} style={{ color: 'var(--color-accent)' }} />
          <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
            Offline Coach Dock
          </h3>
        </div>
        <div className="flex items-center gap-1.5">
          <select
            value={persona}
            onChange={(e) => setPersona(e.target.value)}
            className="px-2 py-1 rounded text-[11px]"
            style={{
              background: 'var(--color-bg)',
              color: 'var(--color-text)',
              border: '1px solid var(--color-border)',
            }}
          >
            {PERSONAS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearHistory()}
              className="p-1 rounded cursor-pointer opacity-70 hover:opacity-100"
              style={{ color: 'var(--color-text-secondary)' }}
              title="Clear coach chat"
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Deterministic 1-Click Playbooks */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          disabled={busy}
          onClick={() => void run({ playbook: 'next_action' })}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
          style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
        >
          <Sparkles size={12} /> Next Action
        </button>
        <button
          disabled={busy}
          onClick={() => void run({ playbook: 'restart_10m' })}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
          style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
        >
          <Zap size={12} /> 10-Min Restart
        </button>
        <button
          disabled={busy}
          onClick={() => void run({ playbook: 'weekly_plan' })}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
          style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
        >
          <CalendarRange size={12} /> Weekly Planner
        </button>
        <button
          disabled={busy}
          onClick={() => void run({ playbook: 'friction_radar' })}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
          style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
        >
          <Flame size={12} /> Friction Radar
        </button>
        <button
          disabled={busy}
          onClick={() => void run({ playbook: 'heavy_workday' })}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
          style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}
        >
          <Sunset size={12} /> Light Evening
        </button>
        <button
          disabled={busy}
          onClick={() => void run({ playbook: 'privacy_audit' })}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
          style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}
        >
          <ShieldCheck size={12} /> Privacy Audit
        </button>
      </div>

      {/* Coach Reply + Approval-Gated Action Cards */}
      {reply && (
        <div
          className="rounded-lg p-3 space-y-2 text-xs"
          style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
        >
          <div className="font-semibold text-[11px]" style={{ color: 'var(--color-accent)' }}>
            {reply.persona}
          </div>
          <p style={{ color: 'var(--color-text)' }}>{reply.message}</p>

          {actions.map((act) => (
            <div
              key={act.action_id}
              className="flex items-center justify-between gap-2 p-2 rounded-lg"
              style={{
                background: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
              }}
            >
              <span className="text-[11px]" style={{ color: 'var(--color-text)' }}>
                {act.summary}
              </span>
              {act.status === 'applied' ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 shrink-0">
                  <Check size={12} /> Applied
                </span>
              ) : act.status === 'dismissed' ? (
                <span className="text-[11px] shrink-0" style={{ color: 'var(--color-text-secondary)' }}>
                  Dismissed
                </span>
              ) : (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => void handleApprove(act.action_id)}
                    className="px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer"
                    style={{ background: 'var(--color-accent)', color: '#fff' }}
                  >
                    Approve
                  </button>
                  <button
                    onClick={() => void handleDismiss(act.action_id)}
                    className="p-1 rounded cursor-pointer"
                    style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}
                    title="Dismiss action"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Recent persisted history */}
      {!reply && history.length > 0 && (
        <div
          className="rounded-lg p-2.5 space-y-1.5 max-h-32 overflow-y-auto text-[11px]"
          style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
        >
          {history.slice(-4).map((m) => (
            <div key={m.id} style={{ color: m.role === 'assistant' ? 'var(--color-text)' : 'var(--color-text-secondary)' }}>
              <strong className="uppercase text-[10px] mr-1">{m.role === 'assistant' ? m.persona : 'You'}:</strong>
              {m.content}
            </div>
          ))}
        </div>
      )}

      {/* Natural Language Prompt */}
      <form onSubmit={handleSubmit} className="flex gap-1.5">
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ask coach or 'add task ...' / 'start 25m'..."
          className="flex-1 px-2.5 py-1.5 rounded-lg text-xs outline-none"
          style={{
            background: 'var(--color-bg)',
            color: 'var(--color-text)',
            border: '1px solid var(--color-border)',
          }}
        />
        <button
          type="submit"
          disabled={busy || !prompt.trim()}
          className="px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-40"
          style={{ background: 'var(--color-accent)', color: '#fff' }}
        >
          <Send size={13} />
        </button>
      </form>
    </div>
  );
}
