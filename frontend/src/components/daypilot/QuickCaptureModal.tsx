import { useEffect, useRef, useState } from 'react';
import { X, ShieldAlert, Zap, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  type CommitmentCategory,
  type EnergyLevel,
  type Pillar,
  type PriorityTier,
} from '../../lib/daypilotApi';

type PillarChoice = 'office' | 'ai_yt' | 'ent_yt' | 'life';

const PRESETS: Array<{
  label: string;
  title: string;
  pillar: PillarChoice;
  tier: PriorityTier;
  estMin: number;
  energy: EnergyLevel;
}> = [
  { label: 'Innodata 90m', title: 'Priority office deliverable', pillar: 'office', tier: 'frog', estMin: 90, energy: 'high' },
  { label: 'AI YT 45m', title: '[AI YT] Script & hook sprint', pillar: 'ai_yt', tier: 'core', estMin: 45, energy: 'high' },
  { label: 'Ent YT 60m', title: '[Ent YT] Edit & sound pass', pillar: 'ent_yt', tier: 'core', estMin: 60, energy: 'medium' },
  { label: 'Bills/Admin 15m', title: 'Quick admin & bills check', pillar: 'life', tier: 'normal', estMin: 15, energy: 'low' },
  { label: 'Walk/Reset 30m', title: 'Evening walk & recovery reset', pillar: 'life', tier: 'normal', estMin: 30, energy: 'low' },
];

const DURATIONS = [15, 25, 45, 60, 90];

function addDaysIso(dateStr: string, delta: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + delta);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

interface QuickCaptureModalProps {
  open: boolean;
  todayDate: string;
  onClose: () => void;
  onCaptured: () => void;
}

export function QuickCaptureModal({
  open,
  todayDate,
  onClose,
  onCaptured,
}: QuickCaptureModalProps) {
  const [kind, setKind] = useState<'task' | 'commitment'>('task');
  const [title, setTitle] = useState('');
  const [pillarChoice, setPillarChoice] = useState<PillarChoice>('ai_yt');
  const [tier, setTier] = useState<PriorityTier>('normal');
  const [estMin, setEstMin] = useState(25);
  const [energy, setEnergy] = useState<EnergyLevel>('medium');
  const [targetDate, setTargetDate] = useState(todayDate);
  const [commCategory, setCommCategory] = useState<CommitmentCategory>('family');
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const tomorrowDate = addDaysIso(todayDate, 1);

  useEffect(() => {
    setTargetDate(todayDate);
  }, [todayDate, open]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const actualPillar: Pillar =
    pillarChoice === 'ai_yt' || pillarChoice === 'ent_yt' ? 'youtube' : pillarChoice;

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setKind('task');
    setTitle(p.title);
    setPillarChoice(p.pillar);
    setTier(p.tier);
    setEstMin(p.estMin);
    setEnergy(p.energy);
    inputRef.current?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSubmitting(true);
    try {
      if (kind === 'task') {
        let finalTitle = title.trim();
        if (pillarChoice === 'ai_yt' && !/^\[AI YT\]/i.test(finalTitle)) {
          finalTitle = `[AI YT] ${finalTitle}`;
        } else if (pillarChoice === 'ent_yt' && !/^\[Ent YT\]/i.test(finalTitle)) {
          finalTitle = `[Ent YT] ${finalTitle}`;
        }
        await daypilotApi.createTask({
          title: finalTitle,
          pillar: actualPillar,
          priority_tier: tier,
          is_frog: tier === 'frog',
          estimated_min: estMin,
          energy_required: energy,
          scheduled_date: targetDate,
        });
        toast.success(`Task added for ${targetDate}`);
      } else {
        await daypilotApi.createCommitment({
          title: title.trim(),
          category: commCategory,
          due_date: targetDate,
        });
        toast.success(`Personal commitment added for ${targetDate}`);
      }
      setTitle('');
      onCaptured();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Quick capture failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4"
      style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl p-5 shadow-2xl space-y-4"
        style={{
          background: 'var(--color-bg-secondary)',
          border: '1px solid var(--color-border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Zap size={16} style={{ color: 'var(--color-accent)' }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              DayPilot Quick Capture
            </h2>
            <span
              className="text-[10px] px-1.5 py-0.5 rounded"
              style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}
            >
              Ctrl+Shift+K / Alt+Q
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded cursor-pointer"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <X size={16} />
          </button>
        </div>

        {/* 1-Click Preset Templates Strip */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide" style={{ color: 'var(--color-text-secondary)' }}>
            <Sparkles size={11} style={{ color: 'var(--color-accent)' }} /> 1-Click Presets
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyPreset(p)}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-colors"
                style={{
                  background: 'var(--color-bg)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Kind Switcher */}
        <div className="flex gap-2">
          {(['task', 'commitment'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className="px-3 py-1 rounded-lg text-xs font-medium cursor-pointer"
              style={{
                background: kind === k ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
                color: kind === k ? '#fff' : 'var(--color-text-secondary)',
              }}
            >
              {k === 'task' ? 'Task' : 'Personal Commitment'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <input
            ref={inputRef}
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              kind === 'task'
                ? 'Type task or click a preset above...'
                : 'e.g. Pay broadband bill or Family appointment'
            }
            className="w-full px-3 py-2.5 rounded-xl text-sm outline-none"
            style={{
              background: 'var(--color-bg)',
              color: 'var(--color-text)',
              border: '1px solid var(--color-border)',
            }}
          />

          {kind === 'task' ? (
            <div className="space-y-3">
              {/* Pillar Chips */}
              <div className="space-y-1">
                <span className="text-[10px] font-medium uppercase" style={{ color: 'var(--color-text-secondary)' }}>
                  Pillar
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'office', label: 'Office (Innodata)', color: '#3b82f6' },
                      { id: 'ai_yt', label: 'AI YT', color: '#ec4899' },
                      { id: 'ent_yt', label: 'Ent YT', color: '#a855f7' },
                      { id: 'life', label: 'Life & Recovery', color: '#10b981' },
                    ] as Array<{ id: PillarChoice; label: string; color: string }>
                  ).map((opt) => {
                    const active = pillarChoice === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPillarChoice(opt.id)}
                        className="px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer"
                        style={{
                          background: active ? opt.color : 'var(--color-bg)',
                          color: active ? '#fff' : 'var(--color-text-secondary)',
                          border: `1px solid ${active ? opt.color : 'var(--color-border)'}`,
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Priority & Energy */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="text-[10px] font-medium uppercase" style={{ color: 'var(--color-text-secondary)' }}>
                    Priority
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: 'frog', label: 'Frog #1' },
                        { id: 'core', label: 'Core' },
                        { id: 'normal', label: 'Normal' },
                        { id: 'backlog', label: 'Backlog' },
                      ] as Array<{ id: PriorityTier; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setTier(opt.id)}
                        className="px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                        style={{
                          background: tier === opt.id ? 'var(--color-accent)' : 'var(--color-bg)',
                          color: tier === opt.id ? '#fff' : 'var(--color-text-secondary)',
                          border: '1px solid var(--color-border)',
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-[10px] font-medium uppercase" style={{ color: 'var(--color-text-secondary)' }}>
                    Energy
                  </span>
                  <div className="flex gap-1">
                    {(['high', 'medium', 'low'] as EnergyLevel[]).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setEnergy(lvl)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize cursor-pointer"
                        style={{
                          background: energy === lvl ? 'var(--color-accent)' : 'var(--color-bg)',
                          color: energy === lvl ? '#fff' : 'var(--color-text-secondary)',
                          border: '1px solid var(--color-border)',
                        }}
                      >
                        {lvl === 'medium' ? 'Med' : lvl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Duration Chips + Date Chips */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="text-[10px] font-medium uppercase" style={{ color: 'var(--color-text-secondary)' }}>
                    Duration
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {DURATIONS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setEstMin(m)}
                        className="px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                        style={{
                          background: estMin === m ? 'var(--color-accent)' : 'var(--color-bg)',
                          color: estMin === m ? '#fff' : 'var(--color-text-secondary)',
                          border: '1px solid var(--color-border)',
                        }}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-[10px] font-medium uppercase" style={{ color: 'var(--color-text-secondary)' }}>
                    Date
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setTargetDate(todayDate)}
                      className="px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                      style={{
                        background: targetDate === todayDate ? 'var(--color-accent)' : 'var(--color-bg)',
                        color: targetDate === todayDate ? '#fff' : 'var(--color-text-secondary)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      onClick={() => setTargetDate(tomorrowDate)}
                      className="px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                      style={{
                        background: targetDate === tomorrowDate ? 'var(--color-accent)' : 'var(--color-bg)',
                        color: targetDate === tomorrowDate ? '#fff' : 'var(--color-text-secondary)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      Tomorrow
                    </button>
                    <input
                      type="date"
                      value={targetDate}
                      onChange={(e) => setTargetDate(e.target.value)}
                      className="px-2 py-1 rounded-lg text-[11px] outline-none"
                      style={{
                        background: 'var(--color-bg)',
                        color: 'var(--color-text)',
                        border: '1px solid var(--color-border)',
                      }}
                    />
                  </div>
                </div>
              </div>

              {actualPillar === 'office' && (
                <div
                  className="flex items-start gap-2 p-2.5 rounded-lg text-[11px]"
                  style={{ background: 'rgba(245,158,11,0.12)', color: '#f59e0b' }}
                >
                  <ShieldAlert size={14} className="shrink-0 mt-0.5" />
                  <span>
                    Generic personal tracking only — never paste confidential company/client notes, internal URLs, or ticket IDs. Office tasks are structurally excluded from cloud AI.
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-wrap gap-1.5">
                {(['family', 'bill', 'appointment', 'renewal'] as CommitmentCategory[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCommCategory(c)}
                    className="px-2.5 py-1 rounded-lg text-xs capitalize cursor-pointer"
                    style={{
                      background: commCategory === c ? 'var(--color-accent)' : 'var(--color-bg)',
                      color: commCategory === c ? '#fff' : 'var(--color-text-secondary)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg text-xs outline-none"
                style={{
                  background: 'var(--color-bg)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs cursor-pointer"
              style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !title.trim()}
              className="px-4 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
              style={{ background: 'var(--color-accent)', color: '#fff' }}
            >
              {submitting ? 'Saving...' : `Add (${targetDate === todayDate ? 'Today' : targetDate})`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
