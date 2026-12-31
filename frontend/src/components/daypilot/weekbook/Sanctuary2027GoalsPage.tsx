import { useCallback, useEffect, useState } from 'react';
import { Check, LayoutList, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type Goal, type GoalArea, type Pillar } from '../../../lib/daypilotApi';
import { coverSrcForGoal } from './VisionBoard';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const AREA_LABELS: Record<GoalArea, string> = {
  career: 'Work',
  youtube_ai: 'Creative',
  youtube_ent: 'Creative',
  health: 'Health',
  family: 'Personal',
  finance: 'Personal',
  learning: 'Personal',
};

function pillarForArea(area: GoalArea): Pillar {
  if (area === 'career') return 'office';
  if (area === 'youtube_ai' || area === 'youtube_ent') return 'youtube';
  return 'life';
}

function byMonthLabel(iso: string | null): string {
  if (!iso) return 'By December';
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return `By ${iso}`;
  return `By ${d.toLocaleDateString('en-US', { month: 'long' })}`;
}

function localIsoToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface Sanctuary2027GoalsPageProps {
  initialGoalId?: string | null;
  onOpenClassicGoals: () => void;
  onPlannedTask: () => void;
}

export function Sanctuary2027GoalsPage({
  initialGoalId = null,
  onOpenClassicGoals,
  onPlannedTask,
}: Sanctuary2027GoalsPageProps) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(initialGoalId);
  const [monthIdx, setMonthIdx] = useState<number>(0);
  const [plannedIds, setPlannedIds] = useState<Record<string, boolean>>({});
  const [busyMs, setBusyMs] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await daypilotApi.getGoals();
      setGoals(res.goals);
      if (res.goals.length > 0) {
        setSelectedId((prev) =>
          prev && res.goals.some((g) => g.id === prev) ? prev : res.goals[0].id,
        );
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (initialGoalId) setSelectedId(initialGoalId);
  }, [initialGoalId]);

  const activeGoal = goals.find((g) => g.id === selectedId) ?? goals[0] ?? null;

  const handlePlanWeek = async (goal: Goal, msId: string, msTitle: string) => {
    setBusyMs(msId);
    try {
      await daypilotApi.createTask({
        title: msTitle,
        pillar: pillarForArea(goal.area),
        priority_tier: 'core',
        scheduled_date: localIsoToday(),
        estimated_min: 45,
        goal_id: goal.id,
      });
      setPlannedIds((prev) => ({ ...prev, [msId]: true }));
      toast.success(`Planned "${msTitle}" into your week`);
      onPlannedTask();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not plan milestone');
    } finally {
      setBusyMs(null);
    }
  };

  const pct = activeGoal?.progress_pct ?? 0;
  const r = 28;
  const circ = 2 * Math.PI * r;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pt-1">
        <div>
          <h1
            className="font-editorial text-4xl sm:text-5xl font-normal tracking-tight leading-none"
            style={{ color: 'var(--color-text)' }}
          >
            My{' '}
            <em className="italic" style={{ color: 'var(--color-accent)' }}>
              2027 goals
            </em>
          </h1>
          <div
            className="mt-2 text-[10px] font-semibold uppercase tracking-[0.24em]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            MONTHLY MILESTONES &amp; WEEKLY PLANNING
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenClassicGoals}
          className="dp-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium cursor-pointer"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          <LayoutList size={13} /> Commitments &amp; Learning
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 gap-2 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
          <Loader2 size={15} className="animate-spin" /> Loading 2027 goals...
        </div>
      ) : !activeGoal ? (
        <div className="dp-glass rounded-[22px] p-10 text-center space-y-3">
          <p className="font-editorial text-2xl italic" style={{ color: 'var(--color-text)' }}>
            No 2027 goals yet
          </p>
          <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
            Add goals from the Vision tab or Commitments &amp; Learning view to plan them month by month.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left MY GOALS Sidebar */}
          <aside className="lg:col-span-4 dp-glass rounded-[22px] p-4 space-y-2.5">
            <div
              className="px-1 text-[10px] font-semibold uppercase tracking-[0.22em]"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              My goals
            </div>
            <div className="space-y-1.5">
              {goals.map((g) => {
                const selected = g.id === activeGoal.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedId(g.id)}
                    className="w-full flex items-center gap-3 rounded-2xl p-2 text-left cursor-pointer transition"
                    style={{
                      background: selected ? 'var(--color-accent-subtle)' : 'transparent',
                      border: `1px solid ${selected ? 'var(--color-accent)' : 'transparent'}`,
                    }}
                  >
                    <img
                      src={coverSrcForGoal(g)}
                      alt=""
                      loading="lazy"
                      className="h-11 w-11 shrink-0 rounded-xl object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div
                        className="truncate text-xs font-semibold"
                        style={{ color: 'var(--color-text)' }}
                      >
                        {g.title}
                      </div>
                      <div
                        className="text-[11px] truncate mt-0.5"
                        style={{ color: 'var(--color-text-secondary)' }}
                      >
                        {AREA_LABELS[g.area]} · {byMonthLabel(g.target_date)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right Selected Goal Detail Card */}
          <section className="lg:col-span-8 dp-glass rounded-[22px] p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div
                  className="text-[10px] font-semibold uppercase tracking-[0.22em]"
                  style={{ color: 'var(--color-accent)' }}
                >
                  {AREA_LABELS[activeGoal.area]} · {byMonthLabel(activeGoal.target_date)}
                </div>
                <h2
                  className="mt-1 font-editorial text-3xl sm:text-4xl italic font-normal leading-tight"
                  style={{ color: 'var(--color-text)' }}
                >
                  {activeGoal.title}
                </h2>
                {activeGoal.metric_label && (
                  <p className="mt-1.5 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                    {activeGoal.metric_label}
                  </p>
                )}
              </div>

              {/* Top-Right Progress Ring */}
              <div className="relative h-[70px] w-[70px] shrink-0">
                <svg className="h-[70px] w-[70px] -rotate-90" viewBox="0 0 70 70">
                  <circle
                    cx="35"
                    cy="35"
                    r={r}
                    fill="none"
                    stroke="var(--color-border)"
                    strokeWidth="5"
                  />
                  <circle
                    cx="35"
                    cy="35"
                    r={r}
                    fill="none"
                    stroke="var(--color-accent)"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={circ}
                    strokeDashoffset={circ * (1 - pct / 100)}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center leading-tight">
                  <span className="text-xs font-bold" style={{ color: 'var(--color-text)' }}>
                    {pct}%
                  </span>
                  <span className="text-[8px] uppercase tracking-wider" style={{ color: 'var(--color-text-tertiary)' }}>
                    Planned
                  </span>
                </div>
              </div>
            </div>

            {/* 12-Month Pill Selector */}
            <div className="flex flex-wrap items-center gap-1.5">
              {MONTHS.map((m, i) => {
                const active = i === monthIdx;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMonthIdx(i)}
                    className="rounded-full px-3 py-1 text-[11px] font-medium cursor-pointer transition"
                    style={{
                      background: active ? 'var(--color-accent)' : 'transparent',
                      color: active ? 'var(--color-on-accent)' : 'var(--color-text-secondary)',
                      border: `1px solid ${active ? 'var(--color-accent)' : 'var(--color-border)'}`,
                    }}
                  >
                    {m}
                  </button>
                );
              })}
            </div>

            {/* Monthly Milestones List */}
            <div className="space-y-2.5 pt-1">
              <div
                className="text-[10px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                {FULL_MONTHS[monthIdx]} milestone
              </div>
              <div
                className="font-editorial italic text-xl"
                style={{ color: 'var(--color-text)' }}
              >
                {activeGoal.milestones[0]?.title ?? activeGoal.title}
              </div>

              <div className="space-y-2 pt-1">
                {activeGoal.milestones.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                    No milestones added yet. Open Commitments &amp; Learning to add milestones.
                  </p>
                ) : (
                  activeGoal.milestones.map((ms, idx) => {
                    const isPlanned = Boolean(plannedIds[ms.id]);
                    const datePill = `${5 + idx * 7} ${MONTHS[monthIdx]}`;
                    return (
                      <div
                        key={ms.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3"
                        style={{
                          background: 'rgba(255, 255, 255, 0.03)',
                          border: '1px solid var(--color-border)',
                        }}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <span
                            className="shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              background: 'var(--color-accent-subtle)',
                              color: 'var(--color-accent)',
                            }}
                          >
                            {datePill}
                          </span>
                          <span
                            className={`truncate text-xs font-medium ${ms.done ? 'line-through opacity-55' : ''}`}
                            style={{ color: 'var(--color-text)' }}
                          >
                            {ms.title}
                          </span>
                        </div>

                        <button
                          type="button"
                          disabled={isPlanned || busyMs === ms.id}
                          onClick={() => void handlePlanWeek(activeGoal, ms.id, ms.title)}
                          className="inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-[11px] font-semibold cursor-pointer transition disabled:opacity-60"
                          style={{
                            background: isPlanned ? 'transparent' : 'var(--color-accent)',
                            color: isPlanned ? 'var(--color-text-secondary)' : 'var(--color-on-accent)',
                            border: isPlanned ? '1px solid var(--color-border)' : 'none',
                          }}
                        >
                          {isPlanned ? (
                            <>
                              <Check size={12} /> Planned
                            </>
                          ) : (
                            'Plan week'
                          )}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
