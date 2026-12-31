import { useCallback, useEffect, useState } from 'react';
import { BookOpen, CalendarHeart, CheckCircle2, Circle, Compass, LayoutGrid, ListChecks, Plus, Target, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  type Commitment,
  type CommitmentCategory,
  type Goal,
  type GoalArea,
  type LearningItem,
} from '../../lib/daypilotApi';
import { useAppStore } from '../../lib/store';
import { isWeekbookTheme } from '../../lib/themes';
import { VisionBoard } from './weekbook/VisionBoard';

const AREAS: Array<{ key: GoalArea; label: string }> = [
  { key: 'career', label: 'Career (Generic)' },
  { key: 'youtube_ai', label: 'Channel A · AI & Tech' },
  { key: 'youtube_ent', label: 'Channel B · Entertainment' },
  { key: 'health', label: 'Health & Recovery' },
  { key: 'family', label: 'Family & Relationships' },
  { key: 'finance', label: 'Finance & Bills' },
  { key: 'learning', label: 'Learning & Craft' },
];

export function GoalsCommitments() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [learning, setLearning] = useState<LearningItem[]>([]);
  const [commitments, setCommitments] = useState<Commitment[]>([]);

  // Forms
  const [goalTitle, setGoalTitle] = useState('');
  const [goalArea, setGoalArea] = useState<GoalArea>('youtube_ai');
  const [milestonesCsv, setMilestonesCsv] = useState('');

  const [commTitle, setCommTitle] = useState('');
  const [commCat, setCommCat] = useState<CommitmentCategory>('bill');
  const [commDate, setCommDate] = useState('');
  const [commRecur, setCommRecur] = useState('');
  const [commNotes, setCommNotes] = useState('');

  const [learnTopic, setLearnTopic] = useState('');
  const [learnSource, setLearnSource] = useState('');
  const [showRollout, setShowRollout] = useState(false);
  const themePreset = useAppStore((s) => s.settings.themePreset);
  const [viewMode, setViewMode] = useState<'vision' | 'list'>(() => {
    try {
      const saved = localStorage.getItem('daypilot:goals-view');
      if (saved === 'vision' || saved === 'list') return saved;
    } catch {
      // ignore storage errors
    }
    return isWeekbookTheme(themePreset) ? 'vision' : 'list';
  });

  const switchView = (mode: 'vision' | 'list') => {
    setViewMode(mode);
    try {
      localStorage.setItem('daypilot:goals-view', mode);
    } catch {
      // ignore storage errors
    }
  };

  const load = useCallback(async () => {
    try {
      const [gRes, cRes] = await Promise.all([
        daypilotApi.getGoals(),
        daypilotApi.getCommitments(),
      ]);
      setGoals(gRes.goals);
      setLearning(gRes.learning);
      setCommitments(cRes.commitments);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load goals');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalTitle.trim()) return;
    try {
      const milestones = milestonesCsv
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await daypilotApi.createGoal({
        area: goalArea,
        title: goalTitle.trim(),
        milestones,
      });
      setGoalTitle('');
      setMilestonesCsv('');
      toast.success('Milestone-strict goal added');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create goal');
    }
  };

  const handleAddCommitment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commTitle.trim()) return;
    try {
      await daypilotApi.createCommitment({
        title: commTitle.trim(),
        category: commCat,
        due_date: commDate || null,
        recurrence_rule: commRecur.trim() || null,
        notes: commNotes.trim(),
      });
      setCommTitle('');
      setCommRecur('');
      setCommNotes('');
      toast.success('Personal commitment added');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create commitment');
    }
  };

  const handleAddLearning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!learnTopic.trim()) return;
    try {
      await daypilotApi.createLearning({
        topic: learnTopic.trim(),
        source: learnSource.trim(),
      });
      setLearnTopic('');
      setLearnSource('');
      toast.success('Added to Learning Tracker');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add learning item');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-full p-1"
          style={{
            background: 'var(--color-bg-secondary)',
            border: '1px solid var(--color-border)',
          }}
        >
          <button
            type="button"
            onClick={() => switchView('vision')}
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition"
            style={{
              background: viewMode === 'vision' ? 'var(--color-accent)' : 'transparent',
              color: viewMode === 'vision' ? 'var(--color-on-accent)' : 'var(--color-text-secondary)',
            }}
          >
            <LayoutGrid size={13} /> Vision Board
          </button>
          <button
            type="button"
            onClick={() => switchView('list')}
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition"
            style={{
              background: viewMode === 'list' ? 'var(--color-accent)' : 'transparent',
              color: viewMode === 'list' ? 'var(--color-on-accent)' : 'var(--color-text-secondary)',
            }}
          >
            <ListChecks size={13} /> Milestones &amp; Commitments
          </button>
        </div>
      </div>

      {viewMode === 'vision' ? (
        <VisionBoard
          goals={goals}
          onRefresh={() => void load()}
          onSwitchToList={() => switchView('list')}
        />
      ) : (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left: Milestone-Strict Goals */}
      <div className="xl:col-span-7 space-y-4">
        <div
          className="rounded-xl p-4 space-y-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Target size={16} style={{ color: 'var(--color-accent)' }} />
              <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                7-Area Milestone-Strict Goals
              </h3>
            </div>
            <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              Progress from milestones/metrics only
            </span>
          </div>

          <form onSubmit={(e) => void handleAddGoal(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              value={goalTitle}
              onChange={(e) => setGoalTitle(e.target.value)}
              placeholder="Goal title..."
              className="sm:col-span-5 px-2.5 py-1.5 rounded-lg text-xs outline-none"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />
            <select
              value={goalArea}
              onChange={(e) => setGoalArea(e.target.value as GoalArea)}
              className="sm:col-span-3 px-2 py-1.5 rounded-lg text-xs"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            >
              {AREAS.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.label}
                </option>
              ))}
            </select>
            <input
              value={milestonesCsv}
              onChange={(e) => setMilestonesCsv(e.target.value)}
              placeholder="Milestones (comma-separated)"
              className="sm:col-span-3 px-2.5 py-1.5 rounded-lg text-xs outline-none"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />
            <button
              type="submit"
              className="sm:col-span-1 inline-flex items-center justify-center rounded-lg text-xs cursor-pointer"
              style={{ background: 'var(--color-accent)', color: '#fff' }}
            >
              <Plus size={14} />
            </button>
          </form>

          <div className="space-y-2.5">
            {goals.map((g) => (
              <div
                key={g.id}
                className="rounded-lg p-3 space-y-2"
                style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold" style={{ color: 'var(--color-text)' }}>
                      {g.title}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                      {AREAS.find((a) => a.key === g.area)?.label ?? g.area}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {g.milestones.length === 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await daypilotApi.updateGoal(g.id, {
                              metric_current: Math.min(g.metric_target, g.metric_current + 1),
                            });
                            await load();
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : 'Update failed');
                          }
                        }}
                        className="px-1.5 py-0.5 rounded text-[10px] cursor-pointer"
                        style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
                        title="Increment progress metric"
                      >
                        +1
                      </button>
                    )}
                    <span className="text-xs font-mono font-semibold" style={{ color: 'var(--color-accent)' }}>
                      {g.progress_pct}%
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await daypilotApi.deleteGoal(g.id);
                          await load();
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : 'Delete failed');
                        }
                      }}
                      className="p-1 rounded cursor-pointer opacity-60 hover:opacity-100"
                      style={{ color: 'var(--color-text-secondary)' }}
                      title="Delete goal"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--color-bg-tertiary)' }}>
                  <div className="h-full" style={{ width: `${g.progress_pct}%`, background: 'var(--color-accent)' }} />
                </div>
                {g.milestones.length > 0 && (
                  <div className="space-y-1 pt-1">
                    {g.milestones.map((m) => (
                      <div key={m.id} className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await daypilotApi.toggleMilestone(m.id, !m.done);
                            await load();
                          }}
                          className="flex-1 flex items-center gap-2 text-left text-xs cursor-pointer min-w-0"
                          style={{ color: m.done ? 'var(--color-text-secondary)' : 'var(--color-text)' }}
                        >
                          {m.done ? <CheckCircle2 size={13} className="text-emerald-400 shrink-0" /> : <Circle size={13} className="shrink-0" />}
                          <span className={`truncate ${m.done ? 'line-through' : ''}`}>{m.title}</span>
                        </button>
                        {!m.done && (
                          <button
                            type="button"
                            onClick={async () => {
                              const targetDate = m.due_date || new Date().toISOString().slice(0, 10);
                              try {
                                const cal = await daypilotApi.getCalendar(targetDate, targetDate);
                                const slot = cal.days[0]?.free_slots?.find((s) => s.end_min - s.start_min >= 45);
                                const startMin = slot ? slot.start_min : 18 * 60 + 30;
                                await daypilotApi.createBlock({
                                  local_date: targetDate,
                                  start_min: startMin,
                                  end_min: startMin + 45,
                                  category: g.area === 'youtube_ai' || g.area === 'youtube_ent' ? 'youtube' : 'life',
                                  title: m.title,
                                });
                                toast.success(`Milestone scheduled on Calendar (${targetDate})`);
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : 'Schedule failed');
                              }
                            }}
                            className="px-1.5 py-0.5 rounded text-[10px] shrink-0 cursor-pointer"
                            style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}
                            title="Schedule on Calendar"
                          >
                            Schedule
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right: Canonical Personal Commitments + Learning Tracker */}
      <div className="xl:col-span-5 space-y-4">
        <div
          className="rounded-xl p-4 space-y-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center gap-2">
            <CalendarHeart size={16} style={{ color: '#10b981' }} />
            <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              Personal Commitments (Bills, Family, Renewals)
            </h3>
          </div>
          <form onSubmit={(e) => void handleAddCommitment(e)} className="grid grid-cols-12 gap-1.5">
            <input
              value={commTitle}
              onChange={(e) => setCommTitle(e.target.value)}
              placeholder="Commitment title..."
              className="col-span-5 px-2.5 py-1.5 rounded-lg text-xs outline-none"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />
            <select
              value={commCat}
              onChange={(e) => setCommCat(e.target.value as CommitmentCategory)}
              className="col-span-3 px-2 py-1.5 rounded-lg text-xs"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            >
              <option value="family">Family</option>
              <option value="bill">Bill</option>
              <option value="appointment">Appt</option>
              <option value="renewal">Renewal</option>
            </select>
            <input
              type="date"
              value={commDate}
              onChange={(e) => setCommDate(e.target.value)}
              className="col-span-3 px-2 py-1.5 rounded-lg text-xs"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />
            <button
              type="submit"
              className="col-span-1 inline-flex items-center justify-center rounded-lg cursor-pointer"
              style={{ background: 'var(--color-accent)', color: '#fff' }}
            >
              <Plus size={14} />
            </button>
            <input
              value={commRecur}
              onChange={(e) => setCommRecur(e.target.value)}
              placeholder="Recurrence (e.g. monthly, yearly)"
              className="col-span-6 px-2.5 py-1 rounded-lg text-[11px] outline-none"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />
            <input
              value={commNotes}
              onChange={(e) => setCommNotes(e.target.value)}
              placeholder="Notes (optional)"
              className="col-span-6 px-2.5 py-1 rounded-lg text-[11px] outline-none"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />
          </form>

          <div className="space-y-1.5">
            {commitments.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs"
                style={{ background: 'var(--color-bg)', opacity: c.status === 'done' ? 0.55 : 1 }}
              >
                <div>
                  <div className={c.status === 'done' ? 'line-through font-medium' : 'font-medium'} style={{ color: 'var(--color-text)' }}>
                    {c.title}
                  </div>
                  <div className="text-[11px] capitalize" style={{ color: 'var(--color-text-secondary)' }}>
                    {c.category} {c.due_date ? `· Due ${c.due_date}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {c.status !== 'done' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const targetDate = c.due_date || new Date().toISOString().slice(0, 10);
                        try {
                          const cal = await daypilotApi.getCalendar(targetDate, targetDate);
                          const slot = cal.days[0]?.free_slots?.find((s) => s.end_min - s.start_min >= 30);
                          const startMin = slot ? slot.start_min : 18 * 60;
                          await daypilotApi.createBlock({
                            local_date: targetDate,
                            start_min: startMin,
                            end_min: startMin + 30,
                            category: 'commitment',
                            title: c.title,
                            commitment_id: c.id,
                          });
                          toast.success(`Scheduled on Calendar (${targetDate})`);
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : 'Schedule failed');
                        }
                      }}
                      className="px-2 py-1 rounded text-[11px] cursor-pointer"
                      style={{ background: 'rgba(16,185,129,0.14)', color: '#10b981' }}
                    >
                      Schedule on Calendar
                    </button>
                  )}
                  <button
                    onClick={async () => {
                      await daypilotApi.updateCommitment(c.id, {
                        status: c.status === 'done' ? 'pending' : 'done',
                      });
                      await load();
                    }}
                    className="px-2 py-1 rounded text-[11px] cursor-pointer"
                    style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
                  >
                    {c.status === 'done' ? 'Reopen' : 'Done'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Learning Tracker */}
        <div
          className="rounded-xl p-4 space-y-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center gap-2">
            <BookOpen size={16} style={{ color: '#38bdf8' }} />
            <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              Learning Tracker
            </h3>
          </div>
          <form onSubmit={(e) => void handleAddLearning(e)} className="flex gap-1.5">
            <input
              value={learnTopic}
              onChange={(e) => setLearnTopic(e.target.value)}
              placeholder="Topic (e.g. ComfyUI lighting workflow)..."
              className="flex-1 px-2.5 py-1.5 rounded-lg text-xs outline-none"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />
            <input
              value={learnSource}
              onChange={(e) => setLearnSource(e.target.value)}
              placeholder="Source"
              className="w-28 px-2.5 py-1.5 rounded-lg text-xs outline-none"
              style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />
            <button
              type="submit"
              className="px-2.5 py-1.5 rounded-lg cursor-pointer"
              style={{ background: 'var(--color-accent)', color: '#fff' }}
            >
              <Plus size={14} />
            </button>
          </form>
          <div className="space-y-1.5">
            {learning.map((li) => {
              const nextStatus = li.status === 'queued' ? 'active' : li.status === 'active' ? 'completed' : 'queued';
              return (
                <div
                  key={li.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs"
                  style={{ background: 'var(--color-bg)' }}
                >
                  <div className="min-w-0">
                    <div className={li.status === 'completed' ? 'line-through truncate' : 'truncate'} style={{ color: 'var(--color-text)' }}>
                      {li.topic}
                    </div>
                    {li.source && (
                      <div className="text-[10px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
                        {li.source}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await daypilotApi.updateLearning(li.id, { status: nextStatus });
                          await load();
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : 'Update failed');
                        }
                      }}
                      className="px-2 py-0.5 rounded text-[10px] capitalize cursor-pointer"
                      style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}
                    >
                      {li.status}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await daypilotApi.deleteLearning(li.id);
                          await load();
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : 'Delete failed');
                        }
                      }}
                      className="p-1 rounded cursor-pointer opacity-60 hover:opacity-100"
                      style={{ color: 'var(--color-text-secondary)' }}
                      title="Delete learning item"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Collapsible 90-Day Rollout Guide */}
        <div
          className="rounded-xl p-4 space-y-2"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <button
            type="button"
            onClick={() => setShowRollout((s) => !s)}
            className="w-full flex items-center justify-between text-xs font-semibold cursor-pointer"
            style={{ color: 'var(--color-text)' }}
          >
            <span className="inline-flex items-center gap-2">
              <Compass size={15} style={{ color: 'var(--color-accent)' }} />
              90-Day Sustainable Rollout Guide
            </span>
            <span style={{ color: 'var(--color-text-secondary)' }}>{showRollout ? 'Hide' : 'Show'}</span>
          </button>
          {showRollout && (
            <div className="space-y-1.5 text-[11px] pt-1" style={{ color: 'var(--color-text-secondary)' }}>
              <div><strong style={{ color: 'var(--color-text)' }}>Days 1–30 (Foundation):</strong> Lock 22:30 bedtime, 09:00–18:00 Office Shutdown, Top-3 cap, and Channel A starter cadence (3 Shorts/wk).</div>
              <div><strong style={{ color: 'var(--color-text)' }}>Days 31–60 (Dual Rhythm):</strong> Layer Channel B (1–2 Shorts/wk) with Text-Free Visual QA enforced and WIP ≤ 2 per channel.</div>
              <div><strong style={{ color: 'var(--color-text)' }}>Days 61–90 (Compound):</strong> Run Sunday Council Weekly Reviews on non-career metrics and tune creator ceiling based on 4-week recovery curve.</div>
            </div>
          )}
        </div>
      </div>
    </div>
      )}
    </div>
  );
}
