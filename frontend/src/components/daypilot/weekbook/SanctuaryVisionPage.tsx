import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type Goal, type GoalArea } from '../../../lib/daypilotApi';
import { coverSrcForGoal, VISION_COVERS } from './VisionBoard';

interface SanctuaryVisionPageProps {
  onSelectGoal: (goalId: string) => void;
}

const AREA_LABELS: Record<GoalArea, string> = {
  career: 'WORK',
  youtube_ai: 'CREATIVE',
  youtube_ent: 'CREATIVE',
  health: 'HEALTH',
  family: 'PERSONAL',
  finance: 'PERSONAL',
  learning: 'PERSONAL',
};

const SAMPLE_VISIONS: Array<{
  area: GoalArea;
  title: string;
  target_date: string;
  cover_image: string;
  metric_label: string;
  metric_target: number;
  milestones: string[];
}> = [
  {
    area: 'youtube_ai',
    title: 'Publish 24 short films',
    target_date: '2027-12-31',
    cover_image: 'film',
    metric_label: 'Two films a month, all year',
    metric_target: 24,
    milestones: [
      'Shoot a 60-second morning ritual',
      'Edit and publish film one',
      'Shoot a street scene at golden hour',
      'Edit and publish film two',
    ],
  },
  {
    area: 'health',
    title: 'Run a half marathon',
    target_date: '2027-09-30',
    cover_image: 'run',
    metric_label: 'Build to race day, step by step',
    metric_target: 21,
    milestones: ['Complete 5K base week', 'Run first 10K continuous', 'Lock in Sunday long run'],
  },
  {
    area: 'family',
    title: 'Travel the Amalfi Coast',
    target_date: '2027-06-30',
    cover_image: 'travel',
    metric_label: 'Slow days by the sea',
    metric_target: 5,
    milestones: ['Book flights & coastal stays', 'Plan 5-day slow itinerary'],
  },
  {
    area: 'learning',
    title: 'Read 12 books',
    target_date: '2027-12-31',
    cover_image: 'books',
    metric_label: 'One book a month',
    metric_target: 12,
    milestones: ['Pick Q1 reading list', 'Read 20 minutes every evening'],
  },
  {
    area: 'career',
    title: 'Open a creative studio',
    target_date: '2027-10-31',
    cover_image: 'studio',
    metric_label: 'A room of our own to make in',
    metric_target: 6,
    milestones: ['Design studio lighting & desk layout', 'Launch portfolio showcase'],
  },
  {
    area: 'family',
    title: 'Host six long lunches',
    target_date: '2027-12-31',
    cover_image: 'lunch',
    metric_label: 'Good food, longer tables',
    metric_target: 6,
    milestones: ['Host spring Sunday table', 'Host autumn harvest lunch'],
  },
];

function formatByMonth(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return `By ${iso}`;
  return `By ${d.toLocaleDateString('en-US', { month: 'long' })}`;
}

export function SanctuaryVisionPage({ onSelectGoal }: SanctuaryVisionPageProps) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [area, setArea] = useState<GoalArea>('youtube_ai');
  const [cover, setCover] = useState('film');
  const [targetDate, setTargetDate] = useState('2027-12-31');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await daypilotApi.getGoals();
      setGoals(res.goals);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleLoadSamples = async () => {
    setSeeding(true);
    try {
      for (const s of SAMPLE_VISIONS) {
        await daypilotApi.createGoal({
          area: s.area,
          title: s.title,
          metric_label: s.metric_label,
          metric_target: s.metric_target,
          target_date: s.target_date,
          cover_image: s.cover_image,
          milestones: s.milestones,
        });
      }
      toast.success('Added 6 sample 2027 vision cards');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load samples');
    } finally {
      setSeeding(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      await daypilotApi.createGoal({
        area,
        title: title.trim(),
        metric_label: subtitle.trim(),
        metric_target: 1,
        target_date: targetDate || null,
        cover_image: cover,
        milestones: ['Take the first step this week'],
      });
      setTitle('');
      setSubtitle('');
      setAdding(false);
      toast.success('Vision card added');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add vision');
    }
  };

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
              vision board
            </em>
          </h1>
          <div
            className="mt-2 text-[10px] font-semibold uppercase tracking-[0.24em]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            2027 · {goals.length} {goals.length === 1 ? 'VISION' : 'VISIONS'}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {goals.length === 0 && !loading && (
            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleLoadSamples()}
              className="dp-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium cursor-pointer"
              style={{ color: 'var(--color-accent)' }}
            >
              {seeding ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              Load 6 sample visions
            </button>
          )}
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold cursor-pointer"
            style={{
              background: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            <Plus size={14} /> Add vision
          </button>
        </div>
      </div>

      {adding && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="dp-glass rounded-[22px] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
        >
          <label className="space-y-1 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            <span>Vision title</span>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Publish 24 short films"
              className="w-full rounded-xl px-3 py-2 text-xs outline-none"
              style={{
                background: 'var(--color-input-bg)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            />
          </label>
          <label className="space-y-1 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            <span>Short tagline</span>
            <input
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="Two films a month, all year"
              className="w-full rounded-xl px-3 py-2 text-xs outline-none"
              style={{
                background: 'var(--color-input-bg)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              <span>Area</span>
              <select
                value={area}
                onChange={(e) => setArea(e.target.value as GoalArea)}
                className="w-full rounded-xl px-2.5 py-2 text-xs outline-none"
                style={{
                  background: 'var(--color-input-bg)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <option value="youtube_ai">Creative</option>
                <option value="health">Health</option>
                <option value="career">Work</option>
                <option value="family">Personal</option>
                <option value="learning">Learning</option>
              </select>
            </label>
            <label className="space-y-1 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              <span>Artwork</span>
              <select
                value={cover}
                onChange={(e) => setCover(e.target.value)}
                className="w-full rounded-xl px-2.5 py-2 text-xs outline-none"
                style={{
                  background: 'var(--color-input-bg)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
              >
                {VISION_COVERS.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="flex-1 rounded-xl px-2.5 py-2 text-xs outline-none"
              style={{
                background: 'var(--color-input-bg)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            />
            <button
              type="submit"
              className="rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
              style={{ background: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
            >
              Save
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16 gap-2 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
          <Loader2 size={15} className="animate-spin" /> Loading vision board...
        </div>
      ) : goals.length === 0 ? (
        <div className="dp-glass rounded-[22px] p-10 text-center space-y-3">
          <Sparkles size={26} className="mx-auto" style={{ color: 'var(--color-accent)' }} />
          <h3 className="font-editorial text-2xl italic" style={{ color: 'var(--color-text)' }}>
            Picture your 2027
          </h3>
          <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--color-text-secondary)' }}>
            Load 6 inspiring sample vision cards or create your own — click any card to break it into monthly milestones and one-click weekly plans.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {goals.map((g, idx) => {
            const byLabel = formatByMonth(g.target_date);
            const subtitleText = g.metric_label || g.milestones[0]?.title || '';
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => onSelectGoal(g.id)}
                className="group relative block w-full overflow-hidden rounded-[22px] text-left cursor-pointer transition hover:-translate-y-0.5"
                style={{
                  border: '1px solid var(--dp-glass-border)',
                  boxShadow: 'var(--dp-glass-shadow)',
                }}
              >
                <img
                  src={coverSrcForGoal(g)}
                  alt={g.title}
                  loading="lazy"
                  decoding="async"
                  className="h-[250px] w-full object-cover transition duration-500 group-hover:scale-[1.04]"
                />
                <span
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(to top, rgba(2,11,28,0.92) 0%, rgba(2,11,28,0.34) 52%, transparent 100%)',
                  }}
                />
                <span className="absolute inset-x-0 bottom-0 p-5">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-cyan-200/90">
                    {String(idx + 1).padStart(2, '0')} · {AREA_LABELS[g.area]}
                  </span>
                  <span className="mt-1 block font-editorial text-[26px] italic leading-tight text-white">
                    {g.title}
                  </span>
                  {subtitleText && (
                    <span className="mt-1 block text-xs text-white/75 line-clamp-1">
                      {subtitleText}
                    </span>
                  )}
                  {byLabel && (
                    <span className="mt-2.5 inline-block rounded-full border border-white/25 bg-black/35 px-2.5 py-0.5 text-[10px] font-medium text-white/90 backdrop-blur-md">
                      {byLabel}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
