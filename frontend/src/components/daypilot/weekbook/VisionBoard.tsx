import { useState } from 'react';
import { CalendarPlus, Check, CheckCircle2, Circle, Image as ImageIcon, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type Goal, type GoalArea, type Pillar } from '../../../lib/daypilotApi';

export const VISION_COVERS: Array<{ key: string; label: string; src: string }> = [
  { key: 'film', label: 'Cinema & Storytelling', src: '/weekbook/vision-film.webp' },
  { key: 'studio', label: 'Creative Studio', src: '/weekbook/vision-studio.webp' },
  { key: 'run', label: 'Health & Endurance', src: '/weekbook/vision-run.webp' },
  { key: 'books', label: 'Reading & Learning', src: '/weekbook/vision-books.webp' },
  { key: 'travel', label: 'Travel & Freedom', src: '/weekbook/vision-travel.webp' },
  { key: 'lunch', label: 'Family & Gatherings', src: '/weekbook/vision-lunch.webp' },
];

const AREA_DEFAULT_COVER: Record<GoalArea, string> = {
  youtube_ai: 'studio',
  youtube_ent: 'film',
  health: 'run',
  learning: 'books',
  family: 'lunch',
  career: 'studio',
  finance: 'travel',
};

const AREA_LABELS: Record<GoalArea, string> = {
  career: 'Career',
  youtube_ai: 'YouTube · AI',
  youtube_ent: 'YouTube · Ent',
  health: 'Health',
  family: 'Family',
  finance: 'Finance',
  learning: 'Learning',
};

function pillarForArea(area: GoalArea): Pillar {
  if (area === 'career') return 'office';
  if (area === 'youtube_ai' || area === 'youtube_ent') return 'youtube';
  return 'life';
}

export function coverSrcForGoal(goal: Goal): string {
  const key = goal.cover_image || AREA_DEFAULT_COVER[goal.area] || 'studio';
  return VISION_COVERS.find((c) => c.key === key)?.src ?? '/weekbook/vision-studio.webp';
}

function ProgressRing({ pct, size = 68, stroke = 6 }: { pct: number; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} className="-rotate-90 shrink-0" aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-border)" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c - (Math.min(100, Math.max(0, pct)) / 100) * c}
        style={{ transition: 'stroke-dashoffset 0.5s ease' }}
      />
    </svg>
  );
}

interface VisionBoardProps {
  goals: Goal[];
  onRefresh: () => void;
  onSwitchToList: () => void;
}

function localIsoToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function VisionBoard({ goals, onRefresh, onSwitchToList }: VisionBoardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [plannedIds, setPlannedIds] = useState<Record<string, boolean>>({});
  const [busyMs, setBusyMs] = useState<string | null>(null);

  const selectedGoal = goals.find((g) => g.id === selectedId) ?? null;

  const handlePlanMilestone = async (goal: Goal, msId: string, msTitle: string) => {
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
      toast.success(`Planned "${msTitle}" onto today's DayPilot schedule.`);
      window.dispatchEvent(new Event('daypilot:refresh'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not schedule milestone');
    } finally {
      setBusyMs(null);
    }
  };

  const handleToggleMilestone = async (msId: string, done: boolean) => {
    setBusyMs(msId);
    try {
      await daypilotApi.toggleMilestone(msId, !done);
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update milestone');
    } finally {
      setBusyMs(null);
    }
  };

  const handlePickCover = async (goal: Goal, coverKey: string) => {
    try {
      await daypilotApi.updateGoal(goal.id, { cover_image: coverKey });
      toast.success('Vision card artwork updated');
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update cover');
    }
  };

  if (goals.length === 0) {
    return (
      <div className="dp-glass rounded-[22px] p-8 text-center space-y-3">
        <Sparkles size={24} className="mx-auto" style={{ color: 'var(--color-accent)' }} />
        <h3 className="font-editorial text-2xl italic" style={{ color: 'var(--color-text)' }}>
          Your Vision Board is ready
        </h3>
        <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--color-text-secondary)' }}>
          Add your first milestone-strict goal to turn it into an inspiring full-bleed vision card you can plan into your week with one click.
        </p>
        <button
          type="button"
          onClick={onSwitchToList}
          className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold cursor-pointer"
          style={{ background: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
        >
          Add a Goal
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {goals.map((g, idx) => {
          const isSelected = selectedGoal?.id === g.id;
          return (
            <button
              key={g.id}
              type="button"
              onClick={() => setSelectedId(isSelected ? null : g.id)}
              className="group relative block w-full overflow-hidden rounded-[22px] text-left cursor-pointer transition"
              style={{
                border: `1px solid ${isSelected ? 'var(--color-accent)' : 'var(--color-border)'}`,
                boxShadow: 'var(--dp-glass-shadow)',
              }}
            >
              <img
                src={coverSrcForGoal(g)}
                alt={g.title}
                loading="lazy"
                decoding="async"
                className="h-[240px] w-full object-cover transition duration-500 group-hover:scale-[1.04]"
              />
              <span
                className="absolute inset-0"
                style={{
                  background:
                    'linear-gradient(to top, rgba(2,11,28,0.88) 0%, rgba(2,11,28,0.28) 55%, transparent 100%)',
                }}
              />
              <span className="absolute top-3 right-3 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 backdrop-blur-md">
                {g.progress_pct}%
              </span>
              <span className="absolute inset-x-0 bottom-0 p-4">
                <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-cyan-200">
                  {String(idx + 1).padStart(2, '0')} • {AREA_LABELS[g.area]}
                </span>
                <span className="mt-1 block font-editorial text-2xl italic leading-tight text-white">
                  {g.title}
                </span>
                <span className="mt-2 flex items-center gap-2 text-[11px] text-white/80">
                  {g.target_date && (
                    <span className="rounded-full border border-white/30 px-2 py-0.5">
                      By {g.target_date}
                    </span>
                  )}
                  <span>
                    {g.milestones.filter((m) => m.done).length}/{g.milestones.length} milestones
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {selectedGoal && (
        <section className="dp-glass rounded-[22px] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div
                className="text-[10px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: 'var(--color-accent)' }}
              >
                {AREA_LABELS[selectedGoal.area]}
                {selectedGoal.target_date ? ` • Target ${selectedGoal.target_date}` : ''}
              </div>
              <h3
                className="mt-1 font-editorial text-2xl italic leading-snug"
                style={{ color: 'var(--color-text)' }}
              >
                {selectedGoal.title}
              </h3>
            </div>

            <div className="flex items-center gap-3">
              <div className="relative">
                <ProgressRing pct={selectedGoal.progress_pct} />
                <span
                  className="absolute inset-0 flex items-center justify-center text-xs font-bold"
                  style={{ color: 'var(--color-text)' }}
                >
                  {selectedGoal.progress_pct}%
                </span>
              </div>
              <button
                type="button"
                aria-label="Close goal detail"
                onClick={() => setSelectedId(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full cursor-pointer"
                style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-secondary)' }}
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Cover Artwork Picker */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <ImageIcon size={12} /> Cover:
            </span>
            {VISION_COVERS.map((c) => {
              const active =
                (selectedGoal.cover_image || AREA_DEFAULT_COVER[selectedGoal.area]) === c.key;
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => void handlePickCover(selectedGoal, c.key)}
                  className="rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition"
                  style={{
                    background: active ? 'var(--color-accent)' : 'var(--color-bg)',
                    color: active ? 'var(--color-on-accent)' : 'var(--color-text-secondary)',
                    border: '1px solid var(--color-border)',
                  }}
                >
                  {c.label}
                </button>
              );
            })}
          </div>

          {/* Milestones with one-click Plan to Week */}
          <div className="space-y-2">
            <div
              className="text-[10px] font-semibold uppercase tracking-[0.22em]"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              Milestones · Click “Plan to Week” to drop into Today
            </div>
            {selectedGoal.milestones.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                No milestones yet. Switch to Milestones &amp; Commitments to add steps.
              </p>
            ) : (
              selectedGoal.milestones.map((ms) => {
                const isPlanned = Boolean(plannedIds[ms.id]);
                return (
                  <div
                    key={ms.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5"
                    style={{
                      background: 'var(--color-bg)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    <button
                      type="button"
                      disabled={busyMs === ms.id}
                      onClick={() => void handleToggleMilestone(ms.id, ms.done)}
                      className="flex items-center gap-2 text-left text-xs font-medium cursor-pointer"
                      style={{
                        color: ms.done ? 'var(--color-text-tertiary)' : 'var(--color-text)',
                        textDecoration: ms.done ? 'line-through' : 'none',
                      }}
                    >
                      {ms.done ? (
                        <CheckCircle2 size={15} style={{ color: 'var(--color-accent)' }} />
                      ) : (
                        <Circle size={15} style={{ color: 'var(--color-text-secondary)' }} />
                      )}
                      <span>{ms.title}</span>
                    </button>

                    {!ms.done && (
                      <button
                        type="button"
                        disabled={isPlanned || busyMs === ms.id}
                        onClick={() => void handlePlanMilestone(selectedGoal, ms.id, ms.title)}
                        className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold cursor-pointer transition disabled:opacity-60"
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
                          <>
                            <CalendarPlus size={12} /> Plan to Week
                          </>
                        )}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}
    </div>
  );
}
