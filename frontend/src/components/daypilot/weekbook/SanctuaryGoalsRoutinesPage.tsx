import { useCallback, useEffect, useState } from 'react';
import { Mic, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type Goal, type TodayPayload } from '../../../lib/daypilotApi';
import { WeeklyRoutineMatrix } from './WeeklyRoutineMatrix';

interface SanctuaryGoalsRoutinesPageProps {
  todayData: TodayPayload;
  selectedDate: string;
  onRefresh: () => void;
  onSpeakGoals: () => void;
}

function format12hLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function SanctuaryGoalsRoutinesPage({
  todayData,
  selectedDate,
  onRefresh,
  onSpeakGoals,
}: SanctuaryGoalsRoutinesPageProps) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [wake, setWake] = useState(todayData.settings.wake_hhmm || '07:00');
  const [bed, setBed] = useState(todayData.settings.bedtime_hhmm || '22:00');
  const [addingGoal, setAddingGoal] = useState(false);
  const [goalTitle, setGoalTitle] = useState('');
  const [goalTarget, setGoalTarget] = useState(3);
  const [addingRoutine, setAddingRoutine] = useState(false);
  const [routineTitle, setRoutineTitle] = useState('');
  const [routineNonce, setRoutineNonce] = useState(0);

  const loadGoals = useCallback(async () => {
    try {
      const res = await daypilotApi.getGoals();
      setGoals(res.goals);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadGoals();
  }, [loadGoals]);

  useEffect(() => {
    setWake(todayData.settings.wake_hhmm || '07:00');
    setBed(todayData.settings.bedtime_hhmm || '22:00');
  }, [todayData.settings.wake_hhmm, todayData.settings.bedtime_hhmm]);

  const saveHours = async (nextWake: string, nextBed: string) => {
    setWake(nextWake);
    setBed(nextBed);
    try {
      await daypilotApi.patchSettings({ wake_hhmm: nextWake, bedtime_hhmm: nextBed });
      toast.success(`Available hours updated (${format12hLabel(nextWake)} – ${format12hLabel(nextBed)})`);
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save hours');
    }
  };

  const handleAddWeeklyGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalTitle.trim()) return;
    try {
      await daypilotApi.createGoal({
        area: 'youtube_ai',
        title: goalTitle.trim(),
        metric_label: 'weekly target',
        metric_target: Math.max(1, goalTarget),
      });
      setGoalTitle('');
      setGoalTarget(3);
      setAddingGoal(false);
      toast.success('Weekly goal added');
      await loadGoals();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add weekly goal');
    }
  };

  const handleIncrementGoal = async (g: Goal) => {
    const next = Math.min(Math.max(1, g.metric_target || 1), (g.metric_current || 0) + 1);
    try {
      await daypilotApi.updateGoal(g.id, { metric_current: next });
      await loadGoals();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update progress');
    }
  };

  const handleDeleteGoal = async (id: string) => {
    try {
      await daypilotApi.deleteGoal(id);
      toast.success('Goal removed');
      await loadGoals();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete goal');
    }
  };

  const handleAddRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!routineTitle.trim()) return;
    try {
      await daypilotApi.createHabit(routineTitle.trim());
      setRoutineTitle('');
      setAddingRoutine(false);
      setRoutineNonce((n) => n + 1);
      toast.success('Routine added');
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add routine');
    }
  };

  return (
    <div className="space-y-6">
      <div className="pt-1">
        <h1
          className="font-editorial text-4xl sm:text-5xl font-normal tracking-tight leading-none"
          style={{ color: 'var(--color-text)' }}
        >
          Goals{' '}
          <em className="italic" style={{ color: 'var(--color-accent)' }}>
            &amp; routines
          </em>
        </h1>
        <div
          className="mt-2 text-[10px] font-semibold uppercase tracking-[0.24em]"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          WEEK OF {selectedDate}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: PLAN AROUND YOUR LIFE */}
        <section className="lg:col-span-5 dp-glass rounded-[22px] p-6 space-y-5">
          <div
            className="text-[10px] font-semibold uppercase tracking-[0.22em]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            Plan around your life
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
            <span>Available hours</span>
            <input
              type="time"
              aria-label="Wake time"
              value={wake}
              onChange={(e) => void saveHours(e.target.value, bed)}
              className="rounded-full px-3 py-1.5 text-xs font-semibold outline-none cursor-pointer"
              style={{
                background: 'var(--color-input-bg)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            />
            <span>–</span>
            <input
              type="time"
              aria-label="Bedtime"
              value={bed}
              onChange={(e) => void saveHours(wake, e.target.value)}
              className="rounded-full px-3 py-1.5 text-xs font-semibold outline-none cursor-pointer"
              style={{
                background: 'var(--color-input-bg)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            />
          </div>

          <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
            DayPilot plans inside the hours you actually have — {format12hLabel(wake)} to{' '}
            {format12hLabel(bed)}. Weekly goals and routines sit alongside your 2027 goals, so
            small repeatable steps add up to the big ones. Say a goal out loud and it becomes a
            vision card, a milestone, and tasks in your week.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAddingGoal((v) => !v)}
              className="rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition"
              style={{
                background: 'var(--color-input-bg)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            >
              Add weekly goal
            </button>
            <button
              type="button"
              onClick={() => setAddingRoutine((v) => !v)}
              className="rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition"
              style={{
                background: 'var(--color-input-bg)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            >
              Add routine
            </button>
          </div>

          <button
            type="button"
            onClick={onSpeakGoals}
            className="w-full inline-flex items-center justify-center gap-2 rounded-full py-3 px-4 text-xs font-semibold cursor-pointer transition hover:opacity-95"
            style={{
              background: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            <Mic size={14} /> Speak your 2027 goals
          </button>
        </section>

        {/* Right: WEEKLY GOALS + ROUTINES */}
        <div className="lg:col-span-7 space-y-5">
          {/* WEEKLY GOALS */}
          <section className="dp-glass rounded-[22px] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2
                className="text-[10px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                Weekly goals
              </h2>
              <button
                type="button"
                aria-label="Add weekly goal"
                onClick={() => setAddingGoal((v) => !v)}
                className="flex h-6 w-6 items-center justify-center rounded-full cursor-pointer"
                style={{ border: '1px solid var(--color-border)', color: 'var(--color-accent)' }}
              >
                <Plus size={13} />
              </button>
            </div>

            {addingGoal && (
              <form onSubmit={(e) => void handleAddWeeklyGoal(e)} className="flex flex-wrap gap-2">
                <input
                  autoFocus
                  value={goalTitle}
                  onChange={(e) => setGoalTitle(e.target.value)}
                  placeholder="e.g. Publish two reels"
                  className="flex-1 min-w-[160px] rounded-xl px-3 py-1.5 text-xs outline-none"
                  style={{
                    background: 'var(--color-input-bg)',
                    color: 'var(--color-text)',
                    border: '1px solid var(--color-border)',
                  }}
                />
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={goalTarget}
                  onChange={(e) => setGoalTarget(Number(e.target.value))}
                  aria-label="Target count"
                  className="w-16 rounded-xl px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    background: 'var(--color-input-bg)',
                    color: 'var(--color-text)',
                    border: '1px solid var(--color-border)',
                  }}
                />
                <button
                  type="submit"
                  className="rounded-xl px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                  style={{ background: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                >
                  Save
                </button>
              </form>
            )}

            {goals.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                No weekly goals yet. Click <strong>+</strong> to add a repeatable weekly target.
              </p>
            ) : (
              <div className="space-y-3.5">
                {goals.slice(0, 6).map((g) => {
                  const target = Math.max(1, g.metric_target || 1);
                  const current = Math.min(target, g.metric_current || 0);
                  const pct = Math.round((current / target) * 100);
                  return (
                    <div key={g.id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium truncate" style={{ color: 'var(--color-text)' }}>
                          {g.title}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                            {current}/{target}
                          </span>
                          <button
                            type="button"
                            aria-label={`Increment ${g.title}`}
                            onClick={() => void handleIncrementGoal(g)}
                            className="flex h-5 w-5 items-center justify-center rounded-full cursor-pointer"
                            style={{
                              border: '1px solid var(--color-border)',
                              color: 'var(--color-accent)',
                            }}
                          >
                            <Plus size={11} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${g.title}`}
                            onClick={() => void handleDeleteGoal(g.id)}
                            className="p-0.5 cursor-pointer opacity-60 hover:opacity-100"
                            style={{ color: 'var(--color-text-tertiary)' }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                      <div
                        className="h-1.5 w-full rounded-full overflow-hidden"
                        style={{ background: 'var(--color-border)' }}
                      >
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${pct}%`,
                            background: 'var(--color-accent)',
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* ROUTINES */}
          <div className="space-y-2">
            {addingRoutine && (
              <form
                onSubmit={(e) => void handleAddRoutine(e)}
                className="dp-glass rounded-2xl p-3 flex gap-2"
              >
                <input
                  autoFocus
                  value={routineTitle}
                  onChange={(e) => setRoutineTitle(e.target.value)}
                  placeholder="e.g. Morning walk, Read 10 pages"
                  className="flex-1 rounded-xl px-3 py-1.5 text-xs outline-none"
                  style={{
                    background: 'var(--color-input-bg)',
                    color: 'var(--color-text)',
                    border: '1px solid var(--color-border)',
                  }}
                />
                <button
                  type="submit"
                  className="rounded-xl px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                  style={{ background: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                >
                  Add
                </button>
              </form>
            )}
            <WeeklyRoutineMatrix
              selectedDate={selectedDate}
              refreshNonce={routineNonce}
              onChanged={onRefresh}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
